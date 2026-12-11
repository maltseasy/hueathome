import Foundation
import Testing
@testable import HueAtHome

struct SnapshotTests {
    private func decode<Document: Decodable>(_ json: String, as _: Document.Type = Document.self) throws -> Document {
        try JSONDecoder().decode(Document.self, from: Data(json.utf8))
    }

    // ---- reading what the server sends ----

    @Test func theDemoSnapshotDecodesWithEveryDeviceAndGroup() throws {
        let snapshot = try Fixtures.snapshot()
        #expect(snapshot.devices.count == 11)
        #expect(snapshot.groups.filter(\.isRoom).map(\.name).sorted() == ["Bedroom", "Garage", "Hallway", "Kitchen", "Office"])
        #expect(snapshot.groups.filter { !$0.isRoom }.count == 2)
        #expect(snapshot.integrations.map(\.status) == ["ok"])
        #expect(snapshot.home.version == "0.1.0")
    }

    @Test func aDeviceCarriesItsDescriptorsAndState() throws {
        let desk = try #require(try Fixtures.snapshot().devices.first { $0.name == "Desk lamp" })
        #expect(desk.isLight && desk.reachable && desk.parent == nil)
        #expect(desk.capabilities["brightness"] == Capability(type: "number", min: 1, max: 100, unit: "%"))
        #expect(desk.capabilities["color"].isWritable)
        #expect(desk.state.on)
        #expect(desk.state.brightness == 80)
        #expect(desk.state.color == "#5000ff")
        #expect(desk.state.kelvin == nil)
        #expect(desk.state.loop == nil)
    }

    @Test func aWhiteOnlyLightHasAColourItCannotBeSet() throws {
        let ceiling = try #require(try Fixtures.snapshot().devices.first { $0.name == "Ceiling" })
        #expect(ceiling.capabilities["color"] != nil)
        #expect(!ceiling.capabilities["color"].isWritable)
        #expect(ceiling.capabilities["kelvin"].isWritable)
        #expect(!ceiling.capabilities["gradient"].isWritable)
    }

    @Test func anUnreachableLightThatReportsOnIsNotLit() throws {
        let hallway = try #require(try Fixtures.snapshot().devices.first { $0.name == "Hallway" })
        #expect(hallway.state.on)
        #expect(!hallway.isLit)
    }

    @Test func aGradientAndARunningLoopAreRead() throws {
        let strip: Device = try decode(
            """
            {"id":"a","name":"Strip","kind":"light","parent":null,"reachable":true,"capabilities":{},
             "state":{"on":true,"gradient":["#ff0000","#0000ff"],"loop":{"colors":["#ff0000","#00ff00"],"periodMs":60000}}}
            """)
        #expect(strip.state.gradient == ["#ff0000", "#0000ff"])
        #expect(strip.state.loop != nil)
    }

    // ---- what this build has never seen ----

    @Test func unknownFieldsTypesAndDescriptorShapesAreCarriedOrSkipped() throws {
        let snapshot: Snapshot = try decode(
            """
            {"home":{"version":"9.9.9","somethingNew":[1,2]},"future":{"a":1},
             "devices":[{"id":"a","name":"Fan","kind":"fan","parent":null,"reachable":true,"newField":true,
               "capabilities":{"on":{"type":"boolean"},"speed":{"type":"dial","detents":[1,2,3]},"broken":"nope"},
               "state":{"on":true,"speed":{"level":2}}}],
             "groups":[],"scenes":[],"automations":[{"id":"x"}],"people":[]}
            """)
        let fan = try #require(snapshot.devices.first)
        #expect(fan.kind == "fan" && !fan.isLight)
        #expect(fan.capabilities["speed"]?.type == "dial")
        #expect(fan.capabilities["broken"] == nil)
        #expect(fan.state.on)
        #expect(snapshot.home.version == "9.9.9")
    }

    @Test func oneDocumentThatCannotBeReadDoesNotCostTheRest() throws {
        let snapshot: Snapshot = try decode(
            """
            {"devices":[{"name":"No id"},{"id":"b","name":"Lamp","kind":"light","reachable":true,"capabilities":{},"state":{}}],
             "groups":[{"id":"g","name":"Room","type":"room","deviceIds":["b"]},42]}
            """)
        #expect(snapshot.devices.map(\.id) == ["b"])
        #expect(snapshot.groups.map(\.id) == ["g"])
    }

    @Test func aSnapshotWithNothingInItIsEmptyNotAnError() throws {
        let snapshot: Snapshot = try decode("{}")
        #expect(snapshot.devices.isEmpty && snapshot.groups.isEmpty && snapshot.scenes.isEmpty)
    }

    // ---- change events ----

    @Test func aChangeReplacesAddsAndRemovesDocuments() throws {
        var snapshot = Snapshot(devices: [.light("a", on: false)], groups: [LightGroup(id: "g", name: "Room", type: "room", deviceIds: ["a"])])

        snapshot.apply(try decode(#"{"type":"devices","id":"a","value":{"id":"a","name":"Lamp","kind":"light","reachable":true,"capabilities":{},"state":{"on":true}}}"#))
        #expect(snapshot.devices.first?.state.on == true)
        #expect(snapshot.devices.first?.name == "Lamp")

        snapshot.apply(try decode(#"{"type":"devices","id":"b","value":{"id":"b","name":"New","kind":"plug","reachable":true,"capabilities":{},"state":{}}}"#))
        #expect(snapshot.devices.map(\.id) == ["a", "b"])

        snapshot.apply(try decode(#"{"type":"groups","id":"g","value":null}"#))
        #expect(snapshot.groups.isEmpty)

        snapshot.apply(try decode(#"{"type":"scenes","id":"s","value":{"id":"s","name":"Evening","groupId":"all","states":{"a":{"on":false}}}}"#))
        #expect(snapshot.scenes.map(\.name) == ["Evening"])
    }

    @Test func theHomeDocumentIsReplacedWhole() throws {
        var snapshot = Snapshot(devices: [])
        snapshot.apply(try decode(#"{"type":"home","value":{"version":"0.2.0","timeZone":"Europe/London"}}"#))
        #expect(snapshot.home.version == "0.2.0")
    }

    @Test func aChangeOfATypeTheAppDoesNotKeepIsIgnored() throws {
        var snapshot = Snapshot(devices: [.light("a")])
        let before = snapshot
        snapshot.apply(try decode(#"{"type":"automations","id":"x","value":{"id":"x","name":"Wake"}}"#))
        snapshot.apply(try decode(#"{"type":"somethingNew","value":{"a":1}}"#))
        #expect(snapshot == before)
    }

    @Test func removingADocumentThatIsNotThereChangesNothing() throws {
        var snapshot = Snapshot(devices: [.light("a")])
        snapshot.apply(try decode(#"{"type":"devices","id":"zzz","value":null}"#))
        #expect(snapshot.devices.map(\.id) == ["a"])
    }

    @Test func aSceneWithALoopInItIsDynamic() throws {
        // Two hashes, because a colour's `"#` would end a one-hash raw string.
        let still: LightScene = try decode(##"{"id":"s","name":"Evening","groupId":"all","states":{"a":{"on":true,"color":"#ff0000"}}}"##)
        let moving: LightScene = try decode(
            ##"{"id":"t","name":"Party","groupId":"all","states":{"a":{"on":true,"loop":{"colors":["#ff0000","#00ff00"],"periodMs":5000}}}}"##)
        #expect(!still.isDynamic)
        #expect(moving.isDynamic)
    }

    // ---- what is sent ----

    @Test func wholeNumbersAreSentWithoutADecimalPoint() throws {
        let change: Change = ["brightness": 40, "on": true, "color": "#ff7a3d"]
        let json = String(decoding: try JSONEncoder().encode(change), as: UTF8.self)
        #expect(json.contains(#""brightness":40"#) && !json.contains("40.0"))
        #expect(json.contains(#""on":true"#))
        #expect(json.contains("#ff7a3d"))
    }
}
