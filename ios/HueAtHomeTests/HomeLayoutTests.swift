import Foundation
import Testing
@testable import HueAtHome

struct HomeLayoutTests {
    private func room(_ name: String, _ ids: [String], id: String? = nil) -> LightGroup {
        LightGroup(id: id ?? name.lowercased(), name: name, type: "room", deviceIds: ids)
    }

    private func integration(_ status: String, message: String? = nil) -> Integration {
        Integration(id: "hue", name: "Philips Hue", status: status, message: message)
    }

    private func home(_ devices: [Device], groups: [LightGroup] = [], integrations: [Integration] = [])
        -> HomeModel
    {
        var snapshot = Snapshot(devices: devices, groups: groups)
        snapshot.integrations = integrations
        return HomeLayout.home(snapshot)
    }

    // ---- the summary and the header ----

    @Test func theSummaryCountsTheLightsThatAreOn() {
        #expect(home([]).summary == "")
        #expect(home([.light("a", on: false), .light("b", on: false)]).summary == "All lights off")
        #expect(home([.light("a")]).summary == "1 of 1 light on")
        #expect(home([.light("a"), .light("b", on: false), .light("c")]).summary == "2 of 3 lights on")
        #expect(home([.light("a"), .light("b"), .light("c")]).summary == "3 of 3 lights on")
    }

    @Test func plugsAndUnreachableLightsNeverCountAsOn() {
        let model = home([.light("a", on: false), .plug("p", on: true), .light("gone", on: true, reachable: false)])
        #expect(model.summary == "All lights off")
    }

    @Test func allOffShowsOnlyWhileThereAreLights() {
        #expect(!home([.plug("p", on: true)]).showsAllOff)
        #expect(home([.light("a")]).showsAllOff)
    }

    @Test func theButtonForEveryLightShowsWhenALightCanDoMoreThanSwitch() {
        #expect(!home([.light("a", brightness: nil)]).showsAllMore)
        #expect(home([.light("a", brightness: nil), .light("b")]).showsAllMore)
    }

    // ---- nothing to show yet ----

    @Test func aHomeWithNoDevicesAndNothingToFixSaysNoLightsYet() {
        #expect(home([]).showsNoLights)
        let paired = home([], integrations: [integration("ok")])
        #expect(paired.showsNoLights)
        #expect(paired.notices.map(\.status) == ["Connected"])
    }

    @Test func anIntegrationThatNeedsAPersonIsShownFirstInPlaceOfTheNotice() {
        let model = home([], integrations: [integration("setup", message: "Type the bridge's IP address below.")])
        #expect(!model.showsNoLights)
        #expect(model.notices.map(\.status) == ["Not set up"])
        #expect(model.notices.first?.message == "Type the bridge's IP address below.")
        #expect(model.notices.first?.isProblem == false)
    }

    @Test func aBridgeThatStoppedAnsweringIsShownAboveTheLights() {
        let model = home([.light("a")], integrations: [integration("unreachable", message: "")])
        #expect(model.notices.map(\.status) == ["Not responding"])
        #expect(model.notices.first?.isProblem == true)
        #expect(model.notices.first?.message == nil)
    }

    @Test func aConnectedIntegrationWithLightsHasNoNoticeAndAnUnknownStatusShowsAsItIs() {
        #expect(home([.light("a")], integrations: [integration("ok")]).notices.isEmpty)
        #expect(home([.light("a")], integrations: [integration("updating")]).notices.map(\.status) == ["updating"])
    }

    // ---- rooms and loose lights ----

    @Test func roomsAndTheirLightsAreInNameOrderAndEachLightAppearsOnce() {
        let model = home(
            [.light("z", name: "Zed"), .light("a", name: "alpha"), .light("m", name: "Mid"), .plug("p", name: "Kettle")],
            groups: [room("Study", ["z", "a", "gone"]), room("Attic", ["m"])])
        #expect(model.rooms.map(\.name) == ["Attic", "Study"])
        #expect(model.rooms[1].tiles.map(\.name) == ["alpha", "Zed"])
        #expect(model.loose.map(\.name) == ["Kettle"])
        #expect(model.looseTitle == "Other lights")
    }

    @Test func withNoRoomsTheLightsSectionIsCalledLights() {
        let model = home([.light("a")])
        #expect(model.looseTitle == "Lights")
        #expect(model.loose.count == 1)
    }

    @Test func aSensorIsNeverATileAndNeverCountsInItsRoom() {
        let model = home(
            [.light("a"), .sensor("s", name: "Motion", occupied: true)], groups: [room("Den", ["a", "s"])])
        #expect(model.rooms[0].tiles.map(\.name) == ["a"])
        #expect(model.rooms[0].status == "All 1 on")
        #expect(model.loose.isEmpty)
    }

    @Test func aPartOfALampIsNeverListed() {
        var ring = Device.light("ring", name: "Ring")
        ring.parent = "lamp"
        let model = home([.light("lamp", name: "Lamp"), ring], groups: [room("Den", ["lamp", "ring"])])
        #expect(model.rooms[0].tiles.map(\.name) == ["Lamp"])
        #expect(model.loose.isEmpty)
        #expect(model.summary == "1 of 1 light on")
    }

    // ---- a room ----

    @Test func aRoomSaysHowManyOfItsLightsAreOn() {
        let lights: [Device] = [.light("a"), .light("b", on: false), .light("c", reachable: false), .plug("p", on: true)]
        func status(_ ids: [String]) -> String { home(lights, groups: [room("Den", ids)]).rooms[0].status }
        #expect(status([]) == "No lights")
        #expect(status(["b"]) == "All off")
        #expect(status(["a"]) == "All 1 on")
        #expect(status(["a", "p"]) == "All 2 on")
        #expect(status(["a", "b", "c"]) == "1 of 3 on")
    }

    @Test func aRoomsBarIsTheMeanOfItsLitLightsOrOfAllWhenNoneIsLit() {
        let lit = home(
            [.light("a", brightness: 35), .light("b", brightness: 70), .light("c", on: false, brightness: 100)],
            groups: [room("Den", ["a", "b", "c"])]
        ).rooms[0]
        #expect(lit.isOn && lit.bar == BarModel(value: 53, range: 1...100))

        let dark = home(
            [.light("a", on: false, brightness: 20), .light("b", on: false, brightness: 61)], groups: [room("Den", ["a", "b"])]
        ).rooms[0]
        #expect(!dark.isOn && dark.bar?.value == 41)
    }

    @Test func aRoomWhoseLightsCannotDimHasNoBar() {
        let model = home([.light("a", brightness: nil), .plug("p")], groups: [room("Den", ["a", "p"])])
        #expect(model.rooms[0].bar == nil)
    }

    @Test func aRoomWithNothingReachableCannotBeSwitched() {
        let model = home([.light("a", reachable: false)], groups: [room("Den", ["a"]), room("Empty", [])])
        #expect(!model.rooms[0].enabled && !model.rooms[0].isOn)
        #expect(!model.rooms[1].enabled)
    }

    // ---- a tile ----

    @Test func aTileSaysWhatItsLightIsDoing() {
        #expect(HomeLayout.tile(.light("a", brightness: 40)).status == "40%")
        #expect(HomeLayout.tile(.light("a", on: false, brightness: 40)).status == "Off")
        #expect(HomeLayout.tile(.light("a", reachable: false)).status == "Unreachable")
        #expect(HomeLayout.tile(.light("a", brightness: 70, extra: ["effect": "candle"])).status == "70% · Candle")
        #expect(HomeLayout.tile(.light("a", brightness: 70, extra: ["effect": "none"])).status == "70%")
        #expect(HomeLayout.tile(.plug("p", on: true)).status == "On")
        #expect(HomeLayout.tile(.plug("p")).status == "Off")
    }

    @Test func aTileHasABarOnlyWhenItsLightCanBeDimmedAndKeepsTheLastLevelWhileOff() {
        #expect(HomeLayout.tile(.plug("p", on: true)).bar == nil)
        #expect(HomeLayout.tile(.light("a", on: false, brightness: 64)).bar == BarModel(value: 64, range: 1...100))

        var readOnly = Device.light("a", brightness: 64)
        readOnly.capabilities["brightness"]?.access = "r"
        #expect(HomeLayout.tile(readOnly).bar == nil)
        #expect(HomeLayout.tile(readOnly).status == "On")
    }

    @Test func aLightThatHasNeverReportedShowsOffWithItsBarMidWay() {
        var fresh = Device.light("a")
        fresh.state = [:]
        let tile = HomeLayout.tile(fresh)
        #expect(tile.status == "Off" && !tile.isOn)
        #expect(tile.bar?.value == 50)
    }

    @Test func anUnreachableLightThatReportsOnDoesNotLookOn() {
        let tile = HomeLayout.tile(.light("a", on: true, reachable: false))
        #expect(!tile.isOn && !tile.reachable)
    }

    @Test func aTileIsTintedByItsColourElseItsLitParts() {
        #expect(HomeLayout.tile(.light("a", color: "#00ff00")).colors == ["#00ff00"])
        #expect(HomeLayout.tile(.plug("p", on: true)).colors.isEmpty)

        var ring = Device.light("ring", color: "#ff0000")
        ring.parent = "lamp"
        var beam = Device.light("beam", on: false, color: "#0000ff")
        beam.parent = "lamp"
        var glow = Device.light("glow", color: "#00ff00")
        glow.parent = "lamp"
        #expect(HomeLayout.tile(.light("lamp"), parts: [ring, beam, glow]).colors == ["#ff0000", "#00ff00"])
    }

    @Test func aLightWhoseAbilitiesChangeBecomesANewTile() {
        let before = HomeLayout.tile(.light("a"))
        let after = HomeLayout.tile(.light("a", color: "#ff0000"))
        #expect(before.id != after.id)
        #expect(before.id == HomeLayout.tile(.light("a", brightness: 9)).id)
        #expect(before.ref == .device("a"))
    }

    // ---- the demo home ----

    @Test func theDemoHomeReadsAsThePageShowsIt() throws {
        let model = HomeLayout.home(try Fixtures.snapshot())
        #expect(model.summary == "7 of 9 lights on")
        #expect(model.showsAllOff && model.showsAllMore && !model.showsNoLights)
        #expect(model.notices.isEmpty)

        #expect(model.rooms.map(\.name) == ["Bedroom", "Garage", "Hallway", "Kitchen", "Office"])
        #expect(model.rooms.map(\.status) == ["All 3 on", "No lights", "1 of 2 on", "1 of 2 on", "2 of 3 on"])
        #expect(model.rooms.map { $0.bar?.value } == [47, nil, 60, 90, 68])
        #expect(!model.rooms[1].enabled)

        let office = model.rooms[4].tiles
        #expect(office.map(\.name) == ["Ceiling", "Desk lamp", "Shelf strip"])
        #expect(office.map(\.status) == ["Off", "80%", "55%"])
        #expect(office[1].colors == ["#5000ff"])
        #expect(office[2].colors == ["#a437ff"])

        #expect(model.rooms[0].tiles.map(\.status) == ["35%", "35%", "70% · Candle"])
        #expect(model.rooms[2].tiles.map(\.status) == ["Unreachable", "60%"])
        #expect(model.rooms[3].tiles.map(\.status) == ["Off", "90%"])

        #expect(model.looseTitle == "Other lights")
        #expect(model.loose.map(\.name) == ["Fan"])
        #expect(model.loose[0].status == "On" && model.loose[0].bar == nil)

    }
}
