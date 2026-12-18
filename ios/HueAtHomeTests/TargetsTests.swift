import Foundation
import Testing
@testable import HueAtHome

struct TargetsTests {
    private func room(_ ids: [String], id: String = "g", type: String = "room") -> LightGroup {
        LightGroup(id: id, name: "Room", type: type, deviceIds: ids)
    }

    // ---- what a group shows ----

    @Test func aGroupIsOnWhenAnyMemberIsLit() {
        #expect(Targets.groupState([.light("a", on: false), .light("b", on: true)]).on)
        #expect(!Targets.groupState([.light("a", on: false), .light("b", on: false)]).on)
    }

    @Test func anUnreachableMemberThatReportsOnDoesNotLightTheGroup() {
        #expect(!Targets.groupState([.light("a", on: true, reachable: false)]).on)
    }

    @Test func aGroupShowsTheMeanBrightnessOfItsLitMembers() {
        let state = Targets.groupState([.light("a", brightness: 35), .light("b", brightness: 70), .light("c", on: false, brightness: 100)])
        #expect(state.brightness == 53)
    }

    @Test func withNothingLitAGroupShowsTheMeanOfEveryMember() {
        let state = Targets.groupState([.light("a", on: false, brightness: 20), .light("b", on: false, brightness: 61)])
        #expect(state.brightness == 41)
    }

    /// As the room's tile has it, so the two never differ.
    @Test func aLitMemberWithoutABrightnessCountsAsFull() {
        let state = Targets.groupState([.light("a", brightness: 30), .plug("p", on: true)])
        #expect(state.on && state.brightness == 65)
        // While nothing is lit there is nothing to count it for.
        #expect(Targets.groupState([.light("a", on: false, brightness: 30), .plug("p", on: false)]).brightness == 30)
    }

    @Test func aGroupShowsTheColourOfItsFirstLitMemberThatHasOne() {
        let members: [Device] = [
            .light("a", on: false, color: "#111111"), .plug("p", on: true), .light("b", color: "#ff0000"),
            .light("c", color: "#00ff00"),
        ]
        #expect(Targets.groupState(members).color == "#ff0000")
    }

    @Test func aGroupShowsTheEffectItsLitMembersRunSoNoneCanEndIt() throws {
        let members: [Device] = [
            .light("a", extra: ["effect": "none"]), .light("b", extra: ["effect": "candle"]),
            .light("c", on: false, extra: ["effect": "fire"]),
        ]
        #expect(Targets.groupState(members).effect == "candle")
        #expect(Targets.groupState([.light("a", extra: ["effect": "none"]), .light("b")]).effect == "none")
        #expect(Targets.groupState([.light("a"), .plug("p", on: true)]).effect == nil)
        // And in the state a room's sheet is built from.
        let snapshot = Snapshot(devices: Array(members.prefix(2)), groups: [room(["a", "b"])])
        #expect(try #require(Targets.resolve(.group("g"), in: snapshot)).state.effect == "candle")
    }

    /// The server never switches a sensor or a humidifier with its room or with every light.
    @Test func aSensorOrAHumidifierIsNeitherAMemberOfARoomNorOfAll() {
        let snapshot = Snapshot(
            devices: [.light("a"), .sensor("s", occupied: true), .humidifier("h")],
            groups: [LightGroup(id: "g", name: "Den", type: "room", deviceIds: ["a", "s", "h"])])
        #expect(Targets.topDevices(snapshot).map(\.id) == ["a"])
        #expect(Targets.allLights(snapshot).map(\.id) == ["a"])
        #expect(Targets.resolve(.group("g"), in: snapshot)?.members.map(\.id) == ["a"])
    }

    @Test func aRoomLitOnlyByItsHumidifierIsOff() throws {
        let snapshot = Snapshot(
            devices: [.light("a", on: false), .humidifier("h")],
            groups: [LightGroup(id: "g", name: "Den", type: "room", deviceIds: ["a", "h"])])
        let room = try #require(Targets.resolve(.group("g"), in: snapshot))
        #expect(!room.lit && room.state.on == false)
        #expect(room.capabilities["mist"] == nil && room.capabilities["mode"] == nil)
        // Asked for itself, it is its own target, lit while it runs.
        #expect(Targets.resolve(.device("h"), in: snapshot)?.lit == true)
    }

    @Test func anEmptyGroupIsOffWithNoBrightness() {
        #expect(Targets.groupState([]) == GroupState())
    }

    // ---- resolving a target ----

    @Test func aGroupResolvesToItsMembersInNameOrder() throws {
        let snapshot = Snapshot(
            devices: [.light("z", name: "Zed"), .light("a", name: "alpha"), .light("m", name: "Mid"), .light("x", name: "Elsewhere")],
            groups: [room(["z", "a", "m", "gone"])])
        let target = try #require(Targets.resolve(.group("g"), in: snapshot))
        #expect(target.members.map(\.name) == ["alpha", "Mid", "Zed"])
        #expect(target.name == "Room" && target.lit && target.reachable)
    }

    @Test func allIsEveryLightWithoutAParentAndNeverAPlug() throws {
        var part = Device.light("part", name: "Ring")
        part.parent = "lamp"
        let snapshot = Snapshot(devices: [.light("lamp", name: "Lamp"), part, .plug("p", on: true), .light("b", name: "Bulb")])
        let target = try #require(Targets.resolve(.all, in: snapshot))
        #expect(target.members.map(\.id) == ["b", "lamp"])
        #expect(target.name == "Whole home")
    }

    @Test func aGroupOrDeviceThatIsGoneResolvesToNothing() {
        let snapshot = Snapshot(devices: [.light("a")])
        #expect(Targets.resolve(.group("nope"), in: snapshot) == nil)
        #expect(Targets.resolve(.device("nope"), in: snapshot) == nil)
    }

    @Test func aGroupIsUnreachableOnlyWhenEveryMemberIs() throws {
        let snapshot = Snapshot(
            devices: [.light("a", reachable: false), .light("b", reachable: false), .light("c")],
            groups: [room(["a", "b"]), room(["a", "c"], id: "h")])
        #expect(try #require(Targets.resolve(.group("g"), in: snapshot)).reachable == false)
        #expect(try #require(Targets.resolve(.group("h"), in: snapshot)).reachable)
    }

    @Test func aDeviceResolvesWithItsPartsInTheServersOrderAndAPartIsLitOnlyWhileItsLampIs() throws {
        var ring = Device.light("ring", name: "Ring")
        ring.parent = "lamp"
        var beam = Device.light("beam", name: "Beam")
        beam.parent = "lamp"
        let snapshot = Snapshot(devices: [.light("lamp", name: "Lamp", on: false), ring, beam])
        let lamp = try #require(Targets.resolve(.device("lamp"), in: snapshot))
        // The order the server lists them in, not the alphabet: a lamp's parts have an order of their own.
        #expect(lamp.parts.map(\.name) == ["Ring", "Beam"])
        #expect(try #require(Targets.resolve(.device("ring"), in: snapshot)).lit == false)
    }

    // ---- a group's capabilities ----

    @Test func aGroupCanDoWhateverAnyMemberCan() {
        let union = Targets.union([
            ["on": Capability(type: "boolean"), "kelvin": Capability(type: "number", min: 2200, max: 6500, unit: "K")],
            [
                "on": Capability(type: "boolean"), "kelvin": Capability(type: "number", min: 2000, max: 4000, unit: "K"),
                "color": Capability(type: "color", access: "r"), "effect": Capability(type: "enum", values: ["none", "candle"]),
            ],
            ["color": Capability(type: "color"), "effect": Capability(type: "enum", values: ["none", "fire"], assumed: true)],
        ])
        #expect(union["kelvin"]?.min == 2000 && union["kelvin"]?.max == 6500)
        #expect(union["color"].isWritable)
        #expect(union["effect"]?.values == ["none", "candle", "fire"])
        #expect(union["effect"]?.assumed == true)
        #expect(union["brightness"] == nil)
    }

    @Test func aRoomOffersOnlyWhatTheLightsThatAnswerCanDo() throws {
        let snapshot = Snapshot(
            devices: [.light("a", color: "#ff0000", reachable: false), .light("b", kelvin: 3000)],
            groups: [room(["a", "b"])])
        let offered = try #require(Targets.resolve(.group("g"), in: snapshot)).capabilities
        #expect(offered["color"] == nil && offered["kelvin"] != nil)
        // With none answering it shows what its lights could do.
        let away = Snapshot(devices: [.light("a", color: "#ff0000", reachable: false)], groups: [room(["a"])])
        #expect(try #require(Targets.resolve(.group("g"), in: away)).capabilities["color"] != nil)
    }

    @Test func aColourNoMemberCanSetStaysReadOnlyForTheGroup() {
        let union = Targets.union([["color": Capability(type: "color", access: "r")], ["color": Capability(type: "color", access: "r")]])
        #expect(!union["color"].isWritable)
    }

    // ---- the demo home ----

    @Test func theDemoBedroomShowsAllThreeLightsOn() throws {
        let snapshot = try Fixtures.snapshot()
        let bedroom = try #require(snapshot.groups.first { $0.name == "Bedroom" })
        let target = try #require(Targets.resolve(.group(bedroom.id), in: snapshot))
        #expect(target.members.map(\.name) == ["Bedside left", "Bedside right", "Reading light"])
        #expect(target.lit)
        #expect(target.state.brightness == 47)
        #expect(target.capabilities["effect"]?.values?.contains("candle") == true)
    }

    // ---- which commands reach the same light ----

    @Test func aRoomSharesItsLightsAndTheWholeHomeSharesEveryLightButTwoRoomsShareNone() throws {
        let snapshot = Snapshot(
            devices: [.light("a"), .light("b"), .part("ring", of: "b", name: "Ring"), .light("c")],
            groups: [.room("r", "Office", ["a", "b"]), .room("s", "Hall", ["c"])])
        func share(_ x: TargetRef, _ y: TargetRef) -> Bool { Targets.share(x, y, in: snapshot) }
        #expect(share(.group("r"), .device("a")) && share(.device("a"), .group("r")))
        #expect(share(.group("r"), .device("ring")), "A lamp's part is in its lamp's room")
        #expect(share(.device("b"), .device("ring")))
        #expect(share(.all, .group("s")) && share(.all, .device("c")))
        #expect(!share(.group("r"), .group("s")) && !share(.group("r"), .device("c")) && !share(.device("a"), .device("b")))
    }
}
