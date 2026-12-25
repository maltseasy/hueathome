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
        #expect(snapshot.devices.count == 12)
        #expect(snapshot.groups.map(\.name).sorted() == ["Bedroom", "Garage", "Hallway", "Kitchen", "Office"])
        #expect(snapshot.integrations.map(\.status) == ["ok", "ok"])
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
    }

    @Test func aWhiteOnlyLightHasAColourItCannotBeSet() throws {
        let ceiling = try #require(try Fixtures.snapshot().devices.first { $0.name == "Ceiling" })
        #expect(ceiling.capabilities["color"] != nil)
        #expect(!ceiling.capabilities["color"].isWritable)
        #expect(ceiling.capabilities["kelvin"].isWritable)
    }

    @Test func anUnreachableLightThatReportsOnIsNotLit() throws {
        let hallway = try #require(try Fixtures.snapshot().devices.first { $0.name == "Hallway" })
        #expect(hallway.state.on)
        #expect(!hallway.isLit)
    }

    // ---- what this build has never seen ----

    @Test func unknownFieldsTypesAndDescriptorShapesAreCarriedOrSkipped() throws {
        let snapshot: Snapshot = try decode(
            """
            {"home":{"version":"9.9.9","somethingNew":[1,2]},"future":{"a":1},
             "devices":[{"id":"a","name":"Fan","kind":"fan","parent":null,"reachable":true,"newField":true,
               "capabilities":{"on":{"type":"boolean"},"speed":{"type":"dial","detents":[1,2,3]},"broken":"nope"},
               "state":{"on":true,"speed":{"level":2}}}],
             "groups":[],"automations":[{"id":"x"}]}
            """)
        let fan = try #require(snapshot.devices.first)
        // A kind this build does not know is switched with its room, as the page has it.
        #expect(fan.kind == "fan" && fan.isLight)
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
        #expect(snapshot.devices.isEmpty && snapshot.groups.isEmpty)
    }

    // ---- change events ----

    @Test func aChangeReplacesAddsAndRemovesDocuments() throws {
        var snapshot = Snapshot(devices: [.light("a", on: false)], groups: [LightGroup(id: "g", name: "Room", type: "room", deviceIds: ["a"])])

        snapshot.apply(try decode(#"{"type":"devices","id":"a","value":{"id":"a","name":"Lamp","kind":"light","reachable":true,"capabilities":{},"state":{"on":true}}}"#))
        #expect(snapshot.devices.first?.state.on == true)
        #expect(snapshot.devices.first?.name == "Lamp")

        snapshot.apply(try decode(#"{"type":"devices","id":"b","value":{"id":"b","name":"New","kind":"sensor","reachable":true,"capabilities":{},"state":{}}}"#))
        #expect(snapshot.devices.map(\.id) == ["a", "b"])

        snapshot.apply(try decode(#"{"type":"groups","id":"g","value":null}"#))
        #expect(snapshot.groups.isEmpty)

    }

    @Test func theHomeDocumentIsReplacedWhole() throws {
        var snapshot = Snapshot(devices: [])
        snapshot.apply(try decode(#"{"type":"home","value":{"version":"0.2.0","timeZone":"Europe/London"}}"#))
        #expect(snapshot.home.version == "0.2.0")
    }

    @Test func aChangeOfATypeTheAppDoesNotKnowIsIgnored() throws {
        var snapshot = Snapshot(devices: [.light("a")])
        let before = snapshot
        snapshot.apply(try decode(#"{"type":"somethingNew","value":{"a":1}}"#))
        #expect(snapshot == before)
    }

    @Test func anAutomationIsKeptAsItComesAndGoneWhenTheServerSaysNull() throws {
        var snapshot = Snapshot()
        let made = #"{"id":"x","name":"Wake","enabled":true,"when":{"time":"07:00","days":["mon"]},"actions":[],"nextRunAt":"2026-12-14T07:00:00.000Z","lastRunAt":null}"#
        snapshot.apply(try decode(#"{"type":"automations","id":"x","value":\#(made)}"#))
        #expect(snapshot.automations.map(\.name) == ["Wake"])
        #expect(snapshot.automations.first?.when.days == ["mon"])
        #expect(snapshot.automations.first?.nextRunAt == "2026-12-14T07:00:00.000Z")
        snapshot.apply(try decode(#"{"type":"automations","id":"x","value":null}"#))
        #expect(snapshot.automations.isEmpty)
    }

    @Test func aButtonAndTheAutomationThatWaitsForItsPressAreDecoded() throws {
        let made: Automation = try decode(
            #"{"id":"p","name":"Bedroom on and off","enabled":true,"when":{"button":"b","press":"single"},"actions":[{"group":"r","set":{"on":true},"toggle":true}],"nextRunAt":null,"lastRunAt":null}"#)
        #expect(made.when.button == "b" && made.when.press == "single" && made.when.time == nil)
        #expect(AutomationsLayout.steps(made).first?.toggle == true)
        let button: Device = try decode(
            #"{"id":"b","name":"Bedside button","kind":"sensor","reachable":true,"capabilities":{"battery":{"type":"number","unit":"%","access":"r"},"press":{"type":"event","values":["single","double","hold"],"access":"r"}},"state":{"battery":100}}"#)
        #expect(button.isButton && button.presses == ["single", "double", "hold"] && !button.isPresence)
    }

    @Test func aContactOnADoorIsAPresenceSensorSaidAsADoor() throws {
        let door: Device = try decode(
            #"{"id":"d","name":"Hall door","kind":"sensor","reachable":true,"capabilities":{"battery":{"type":"number","unit":"%","access":"r"},"occupied":{"type":"boolean","access":"r","door":true}},"state":{"battery":100,"occupied":true}}"#)
        #expect(door.isDoor && door.isPresence && door.isSensor && !door.isButton)
        #expect(Words.sees(door) == "Door open")
    }

    @Test func aTimerAndAOneOffAreAutomationsToo() throws {
        let once: Automation = try decode(#"{"id":"a","name":"Once","enabled":true,"when":{"at":"2026-12-14T07:00:00.000Z"},"actions":[]}"#)
        let timer: Automation = try decode(#"{"id":"b","name":"Timer","enabled":false,"when":{"inMs":600000},"actions":[]}"#)
        #expect(once.when.at != nil && once.when.time == nil)
        #expect(timer.when.inMs == 600_000 && !timer.enabled)
    }

    @Test func aRoomCarriesItsPresenceRuleAndNullsMeanNone() throws {
        let room: LightGroup = try decode(
            #"{"id":"r","name":"Bedroom","type":"room","deviceIds":["a","s"],"presence":{"on":true,"from":null,"to":null,"offAfterMs":300000}}"#)
        #expect(room.presence == Presence(on: true, from: nil, to: nil, offAfterMs: 300_000))
        let dark: LightGroup = try decode(
            #"{"id":"r","name":"Bedroom","type":"room","deviceIds":[],"presence":{"on":true,"from":null,"to":null,"offAfterMs":null,"darkBelowLx":10}}"#)
        #expect(dark.presence?.darkBelowLx == 10)
        let bare: LightGroup = try decode(#"{"id":"r","name":"Hall","type":"room","deviceIds":[]}"#)
        #expect(bare.presence == nil)
    }

    @Test func aPresenceRuleIsSentWholeWithItsNulls() {
        let rule = Presence(on: true, from: "22:00", to: nil, offAfterMs: nil)
        #expect(rule.json() == .object(["on": true, "from": "22:00", "to": .null, "offAfterMs": .null]))
        // A limit goes with it. Without one the key is left out, and the server keeps what the room had; "Any
        // brightness" takes that away with a null.
        #expect(
            Presence(on: true, darkBelowLx: 50).json()
                == .object(["on": true, "from": .null, "to": .null, "offAfterMs": .null, "darkBelowLx": .number(50)]))
        #expect(
            Presence(on: true).json(removingDark: true)
                == .object(["on": true, "from": .null, "to": .null, "offAfterMs": .null, "darkBelowLx": .null]))
    }

    @Test func aDeviceSaysWhichBulbItIsAndAnIntegrationWhatItCanDo() throws {
        let lamp: Device = try decode(
            ##"{"id":"d","name":"Lamp","kind":"light","integration":"hue","model":"Hue color lamp · LCT015","address":"zigbee:0017880100000003","parent":null,"reachable":true,"capabilities":{"segments":{"type":"colors","count":8,"access":"w"}},"state":{"segments":["#ff0000","#00ff00"]}}"##)
        #expect(lamp.model == "Hue color lamp · LCT015" && lamp.address == "zigbee:0017880100000003" && lamp.integration == "hue")
        #expect(lamp.capabilities["segments"]?.count == 8)
        #expect(lamp.state.segments == ["#ff0000", "#00ff00"])
        let hue: Integration = try decode(
            #"{"id":"hue","name":"Philips Hue","status":"setup","message":"Pair it","actions":[{"name":"pair","label":"Pair","fields":[{"name":"ip","label":"Bridge IP address"}]},{"name":"unpair","label":"Unpair","confirm":"Unpair the Hue bridge?"}]}"#)
        #expect(hue.actions.map(\.name) == ["pair", "unpair"])
        #expect(hue.actions[0].fields?.first?.name == "ip")
        #expect(hue.actions[1].confirm != nil && hue.actions[1].fields == nil)
        #expect(hue.actions[0].fields?.first?.isSecret == false)
    }

    @Test func aSignInsPasswordFieldIsSecretAndItsEmailIsNot() throws {
        let action: IntegrationAction = try decode(
            #"{"name":"signIn","label":"Sign in","fields":[{"name":"email","label":"Dreo email"},{"name":"password","label":"Dreo password","secret":true}]}"#)
        #expect(action.fields?.map(\.isSecret) == [false, true])
        #expect(action == Integration.dreoSignIn.actions[0])
    }

    /// What a room's power and its count take, and what "All lights" takes, as the page and the server have it.
    @Test func whatARoomSwitchesIsAnythingButASensorOrAHumidifier() {
        let kinds: [(Device, light: Bool, humidifier: Bool)] = [
            (.light("l"), true, false), (.plug("p"), true, false), (Device(id: "f", name: "Fan", kind: "fan"), true, false),
            (.sensor("s"), false, false), (.humidifier("h"), false, true),
        ]
        for (device, light, humidifier) in kinds {
            #expect(device.isLight == light && device.isHumidifier == humidifier, "\(device.kind)")
        }
        #expect(Device.humidifier("h").isLit && !Device.humidifier("h", on: false).isLit)
        #expect(!Device.humidifier("h", reachable: false).isLit)
    }

    @Test func aSensorReportsWhetherSomeoneIsThereAndHowLightItIs() {
        let sensor = Device(
            id: "s", name: "S", kind: "sensor", state: ["occupied": true, "illuminance": .number(12.4)])
        #expect(sensor.state.occupied == true && sensor.state.illuminance == 12.4 && sensor.isSensor)
        #expect(Words.sees(sensor) == "Someone there")
        #expect(Words.sees(Device(id: "s", name: "S", kind: "sensor")) == "No reading yet")
        #expect(Words.sees(Device(id: "s", name: "S", kind: "sensor", reachable: false)) == "Sensor unreachable")
    }

    @Test func removingADocumentThatIsNotThereChangesNothing() throws {
        var snapshot = Snapshot(devices: [.light("a")])
        snapshot.apply(try decode(#"{"type":"devices","id":"zzz","value":null}"#))
        #expect(snapshot.devices.map(\.id) == ["a"])
    }

    // ---- what is sent ----

    @Test func wholeNumbersAreSentWithoutADecimalPoint() throws {
        let change: Change = ["brightness": 40, "on": true, "color": "#ff7a3d"]
        let json = String(decoding: try JSONEncoder().encode(change), as: UTF8.self)
        #expect(json.contains(#""brightness":40"#) && !json.contains("40.0"))
        #expect(json.contains(#""on":true"#))
        #expect(json.contains("#ff7a3d"))
    }

    // ---- what a sensor adds ----

    @Test func aSensorsSinceAndAReadingsLabelAreKept() throws {
        let json = ##"""
            {"id":"s","name":"Bedroom sensor","kind":"sensor","since":"2026-12-11T10:15:30.000Z","reachable":true,
             "offAt":"2026-12-11T10:20:30.000Z","capabilities":{"temperature":{"type":"number","unit":"°C","label":"Temperature","access":"r"}},
             "state":{"temperature":20.4}}
            """##
        let sensor = try JSONDecoder().decode(Device.self, from: Data(json.utf8))
        #expect(sensor.since == "2026-12-11T10:15:30.000Z")
        #expect(sensor.offAt == "2026-12-11T10:20:30.000Z")
        #expect(sensor.capabilities["temperature"]?.label == "Temperature")
        #expect(sensor.state["temperature"]?.doubleValue == 20.4)
    }

    @Test func aSensorThatHasNeverChangedHasNoSince() throws {
        let json = ##"{"id":"s","name":"Sensor","kind":"sensor","since":null,"reachable":true,"capabilities":{},"state":{}}"##
        #expect(try JSONDecoder().decode(Device.self, from: Data(json.utf8)).since == nil)
        let light = ##"{"id":"l","name":"Lamp","kind":"light","reachable":true,"capabilities":{},"state":{}}"##
        #expect(try JSONDecoder().decode(Device.self, from: Data(light.utf8)).since == nil)
    }
}
