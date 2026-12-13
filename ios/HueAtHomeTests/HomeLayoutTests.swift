import Foundation
import Testing
@testable import HueAtHome

/// What Home shows, as the page works it out (web/Home.jsx, Tile.jsx).
struct HomeLayoutTests {
    private func home(_ devices: [Device], _ groups: [LightGroup] = []) -> HomeModel {
        HomeLayout.home(Snapshot(devices: devices, groups: groups))
    }

    // ---- the words ----

    @Test func countSaysOffOnAllOrHowManyOfThem() {
        let on = Device.light("a"), off = Device.light("b", on: false), away = Device.light("c", reachable: false)
        #expect(HomeLayout.count([off, away]) == "Off")
        #expect(HomeLayout.count([]) == "Off")
        #expect(HomeLayout.count([on]) == "On")
        #expect(HomeLayout.count([on, .light("d")]) == "All 2 on")
        #expect(HomeLayout.count([on, off]) == "1 of 2 on")
    }

    @Test func theSummaryNamesTheLightsItCounts() {
        let on = Device.light("a"), off = Device.light("b", on: false)
        #expect(HomeLayout.summary([off]) == "No lights on")
        #expect(HomeLayout.summary([on]) == "1 light on")
        #expect(HomeLayout.summary([on, .light("c")]) == "All 2 lights on")
        #expect(HomeLayout.summary([on, off]) == "1 of 2 lights on")
    }

    @Test func theSummaryCountsLightsThatAnswerAndNothingElse() {
        let model = home([.light("a"), .light("b", on: false), .light("c", reachable: false), .sensor("s"), .plug("p")])
        #expect(model.summary == "1 of 2 lights on")
        #expect(model.allOn)
        let none = home([.light("a", on: false), .light("c", reachable: false)])
        #expect(none.summary == "No lights on" && !none.allOn)
        let damp = home([.humidifier("h")])
        #expect(damp.summary == "No lights on" && !damp.allOn && !damp.hasLights)
    }

    // ---- a room ----

    @Test func aRoomIsOneBlockWithATileForItselfAndOneForEachLightThatAnswers() throws {
        let model = home(
            [.light("a", name: "Desk"), .light("b", name: "Ceiling", on: false), .light("c", name: "Shelf")],
            [.room("r", "Office", ["a", "b", "c"])])
        let office = try #require(model.rooms.first)
        #expect(model.rooms.count == 1 && office.name == "Office" && office.room == "r")
        #expect(office.tile?.name == "Office" && office.tile?.big == true)
        #expect(office.tile?.about == "2 of 3 on")
        #expect(office.tile?.ref == .group("r") && office.tile?.opens == .group("r"))
        #expect(office.tiles.map(\.name) == ["Ceiling", "Desk", "Shelf"])
        #expect(office.tiles.map(\.ref) == [.device("b"), .device("a"), .device("c")])
    }

    @Test func aRoomWithOneLightIsThatLight() throws {
        let kitchen = try #require(
            home([.light("p", name: "Pendant")], [.room("k", "Kitchen", ["p"])]).rooms.first)
        #expect(kitchen.tile?.about == "Pendant · On")
        #expect(kitchen.tile?.ref == .group("k") && kitchen.tile?.opens == .device("p"))
        #expect(kitchen.tiles.isEmpty)
    }

    @Test func aLightThatDoesNotAnswerIsNamedOnALineAndGetsNoTile() throws {
        let hall = try #require(
            home(
                [.light("a", name: "Hallway"), .light("b", name: "Landing", reachable: false)],
                [.room("h", "Hallway", ["a", "b"])]
            ).rooms.first)
        // The one that answers is the room, so it gets no tile of its own beside the room's.
        #expect(hall.tiles.isEmpty)
        #expect(hall.away.map(\.name) == ["Landing"])
        #expect(hall.tile?.about == "Hallway · On" && hall.tile?.opens == .device("a"))
        #expect(hall.tile?.ref == .group("h") && hall.tile?.lights.map(\.id) == ["a"])
    }

    /// "Off" is said once, by the level: under the name stands how many lights, or which one.
    @Test func anOffTileSaysWhatIsInItAndNotOffAgain() throws {
        let room = try #require(
            home([.light("a", on: false), .light("b", on: false)], [.room("r", "Den", ["a", "b"])]).rooms.first)
        #expect(room.tile?.about == "2 lights" && room.tile?.levelText == "Off")
        let one = try #require(home([.light("p", name: "Pendant", on: false)], [.room("k", "Kitchen", ["p"])]).rooms.first)
        #expect(one.tile?.about == "Pendant" && one.tile?.levelText == "Off")
    }

    @Test func aRoomWhoseLightsAllAreAwayIsNotAnswering() throws {
        let room = try #require(
            home([.light("a", reachable: false), .light("b", reachable: false)], [.room("r", "Garage", ["a", "b"])])
                .rooms.first)
        #expect(room.tile?.about == "Not answering")
        #expect(room.tiles.isEmpty && room.away.count == 2)
    }

    @Test func aSensorIsAChipOnItsRoomAndNeverATileOrACount() throws {
        let model = home(
            [.light("a", name: "Bedside"), .light("b", name: "Reading"), .sensor("s", name: "Bedroom sensor", occupied: true)],
            [.room("r", "Bedroom", ["a", "b", "s"])])
        let bedroom = try #require(model.rooms.first)
        #expect(bedroom.sensors.map(\.name) == ["Bedroom sensor"])
        #expect(bedroom.tiles.map(\.name) == ["Bedside", "Reading"])
        #expect(bedroom.tile?.about == "All 2 on")
        #expect(bedroom.tile?.lights.count == 2)
    }

    @Test func aRoomCountsDownForItsSensorsOnlyWhileALightThatAnswersIsOn() {
        let rule = Presence(on: true, offAfterMs: 300_000)
        func wait(_ lights: [Device]) -> Int? {
            home(lights + [.sensor("s")], [.room("r", "Bedroom", lights.map(\.id) + ["s"], presence: rule)]).rooms.first?.offAfterMs
        }
        #expect(wait([.light("a")]) == 300_000)
        #expect(wait([.light("a", on: false)]) == nil)
        #expect(wait([.light("a"), .light("b", reachable: false)]) == 300_000)
        #expect(wait([.light("a", on: false), .light("b", reachable: false)]) == nil)
        // Its rule is handed on only while it is off, and has a light that could be switched on.
        func off(_ lights: [Device]) -> Presence? {
            home(lights + [.sensor("s")], [.room("r", "Bedroom", lights.map(\.id) + ["s"], presence: rule)]).rooms.first?.off
        }
        #expect(off([.light("a", on: false)]) == rule)
        #expect(off([.light("a")]) == nil)
        #expect(off([.light("a", reachable: false)]) == nil)
        #expect(wait([.light("a", on: false), .humidifier("h")]) == nil)
    }

    /// A humidifier has a tile like a light's, saying what it is doing, but no room's power, count or
    /// countdown takes it.
    @Test func aHumidifierIsATileOfItsOwnAndNeverInTheRoomsCount() throws {
        let bedroom = try #require(
            home(
                [.light("a", name: "Bedside"), .light("b", name: "Reading"), .humidifier("h", name: "Humidifier", humidity: 45)],
                [.room("r", "Bedroom", ["a", "b", "h"])]
            ).rooms.first)
        #expect(bedroom.tile?.about == "All 2 on" && bedroom.tile?.lights.map(\.id) == ["a", "b"])
        #expect(bedroom.tiles.map(\.name) == ["Bedside", "Reading", "Humidifier"])
        let tile = try #require(bedroom.tiles.last)
        #expect(tile.about == "45% · Auto to 50%" && !tile.dims && tile.levelText == "On")
        #expect(tile.glow.colors == [Glow.mist])
        #expect(HomeLayout.tile(.humidifier("h", on: false)).levelText == "Off")
        // A room with one light is that light, and its humidifier still has its tile.
        let kitchen = try #require(
            home([.light("p", name: "Pendant"), .humidifier("h")], [.room("k", "Kitchen", ["p", "h"])]).rooms.first)
        #expect(kitchen.tile?.about == "Pendant · On" && kitchen.tiles.map(\.ref) == [.device("h")])
    }

    /// "Off" is said once: one that is off and has measured nothing says which it is instead.
    @Test func anOffHumidifierWithNoHumiditySaysWhichItIsAndNotOffAgain() {
        let tile = HomeLayout.tile(.humidifier("h", on: false, humidity: nil))
        #expect(tile.levelText == "Off" && tile.about == "Dreo DR-HHM001S")
        #expect(HomeLayout.tile(.humidifier("h", on: false)).about == "Humidity 44%")
    }

    @Test func aHumidifierThatDoesNotAnswerIsNamedWithTheLightsThatDoNot() throws {
        let room = try #require(
            home(
                [
                    .light("a", name: "Lamp"), .light("b", name: "Landing", reachable: false),
                    .humidifier("h", name: "Dreo", reachable: false),
                ],
                [.room("r", "Hall", ["a", "b", "h"])]
            ).rooms.first)
        #expect(room.away.map(\.name) == ["Landing", "Dreo"])
        #expect(room.tiles.isEmpty && room.tile?.about == "Lamp · On")
        let one = try #require(
            home(
                [.light("p", name: "Pendant", reachable: false), .humidifier("h", name: "Dreo", reachable: false)],
                [.room("k", "Kitchen", ["p", "h"])]
            ).rooms.first)
        #expect(one.away.map(\.name) == ["Dreo"] && one.tile?.about == "Pendant · Not answering")
    }

    @Test func aRoomWithOnlyASensorHasNoLightsNoTilesAndNoBigTileButStillShows() throws {
        let room = try #require(home([.sensor("s")], [.room("r", "Porch", ["s"])]).rooms.first)
        #expect(room.sensors.count == 1 && room.tiles.isEmpty && room.tile == nil)
    }

    @Test func aHumidifierGetsATileInItsRoomAfterTheLightsAndIsNoLight() throws {
        let rooms = home(
            [.light("a", name: "Desk"), .humidifier("h", name: "Humidifier"), .light("b", name: "Ceiling", on: false)],
            [.room("r", "Office", ["h", "a", "b"])]
        ).rooms
        let room = try #require(rooms.first)
        // The room says only what its lights are doing: the humidifier is not counted, and no wave of
        // "All lights" or the room's power button ever reaches it.
        #expect(room.tile?.about == "1 of 2 on")
        #expect(room.tiles.map(\.name) == ["Ceiling", "Desk", "Humidifier"])
        let tile = try #require(room.tiles.last)
        #expect(tile.about == "44% · Auto to 50%" && tile.isOn && !tile.dims)
        #expect(tile.glow.solid == "#9fd9f5")
    }

    @Test func aRoomWithOnlyAHumidifierHasNoBigTileAndAHumidifierThatDoesNotAnswerIsOnTheAwayLine() throws {
        let only = try #require(home([.humidifier("h")], [.room("r", "Bedroom", ["h"])]).rooms.first)
        #expect(only.tile == nil && only.tiles.map(\.name) == ["h"])
        let away = try #require(
            home([.light("a"), .light("b"), .humidifier("h", reachable: false)], [.room("r", "Bedroom", ["a", "b", "h"])])
                .rooms.first)
        #expect(away.tiles.map(\.name) == ["a", "b"] && away.away.map(\.name) == ["h"])
    }

    @Test func theSwitchForEveryLightDoesNotCountAHumidifier() {
        let model = home([.light("a", on: false), .humidifier("h", on: true)], [.room("r", "Office", ["a", "h"])])
        #expect(model.summary == "No lights on")
    }

    @Test func aRoomWithNothingInItIsNotShown() {
        #expect(home([.light("a")], [.room("r", "Garage", []), .room("s", "Office", ["a"])]).rooms.map(\.name) == ["Office"])
    }

    @Test func partsOfALampNeverGetATile() throws {
        let lamp = Device.light("lamp", name: "Floor lamp")
        let ring = Device.part("ring", of: "lamp", name: "Floor lamp ring")
        let room = try #require(home([lamp, ring], [.room("r", "Office", ["lamp"])]).rooms.first)
        #expect(room.tile?.opens == .device("lamp"))
        #expect(room.tiles.isEmpty)
        #expect(HomeLayout.home(Snapshot(devices: [lamp, ring])).rooms.first?.tiles.map(\.name) == ["Floor lamp"])
    }

    // ---- what is in no room ----

    @Test func lightsInNoRoomAreABlockWithoutARoomTileAndAllTheirTiles() throws {
        let model = home(
            [.light("a", name: "Lamp"), .light("b", name: "Strip"), .sensor("s", name: "Hall sensor")],
            [.room("r", "Office", ["a"])])
        #expect(model.rooms.map(\.name) == ["Office", "Not in a room"])
        let loose = try #require(model.rooms.last)
        #expect(loose.tile == nil && loose.room == nil)
        #expect(loose.tiles.map(\.name) == ["Strip"])
        #expect(loose.sensors.map(\.name) == ["Hall sensor"])
    }

    @Test func aHomeWithNothingToSwitchSaysWhereToConnectSomething() {
        #expect(home([]).empty == "No rooms yet. Connect a bridge or a lamp in Settings.")
        #expect(home([], [.room("r", "Den", [])]).empty == "No lights yet. Connect a bridge or a lamp in Settings.")
        #expect(!home([]).hasLights && home([.light("a")]).hasLights)
        #expect(home([.light("a")]).empty == nil && home([.plug("p")]).empty == nil)
    }

    // ---- order ----

    @Test func roomsAreInTheOrderTheServerHasThemAndLightsInNameOrderWithNumbersCountedAsNumbers() throws {
        let model = home(
            [.light("1", name: "Lamp 10"), .light("2", name: "Lamp 2"), .light("3", name: "Lamp 1"), .light("4", name: "Attic lamp")],
            [.room("b", "Bedroom", ["1", "2", "3"]), .room("a", "Attic", ["4"])])
        #expect(model.rooms.map(\.name) == ["Bedroom", "Attic"])
        #expect(try #require(model.rooms.first).tiles.map(\.name) == ["Lamp 1", "Lamp 2", "Lamp 10"])
    }

    // ---- a tile ----

    @Test func theLevelIsTheAverageOfTheLitLightsAndOffWhenNoneIsOn() {
        let tile = HomeLayout.tile(.light("a", brightness: 40))
        #expect(tile.level == 40 && tile.levelText == "40%" && tile.isOn)
        let room = TileModel(
            id: "r", ref: .group("r"), opens: .group("r"), name: "R", about: "", lights: [
                .light("a", brightness: 40), .light("b", brightness: 71), .light("c", on: false, brightness: 100),
            ], dims: true, big: true)
        #expect(room.level == 56)
        let off = HomeLayout.tile(.light("a", on: false))
        #expect(off.level == 0 && off.levelText == "Off" && !off.isOn)
    }

    @Test func aLightThatCannotBeDimmedHasNoBarAndSaysOn() {
        let tile = HomeLayout.tile(.light("a", brightness: nil))
        #expect(!tile.dims && tile.levelText == "On")
        #expect(HomeLayout.tile(.light("b")).dims)
    }

    @Test func aTileSaysWhichBulbItIsAndAGlowTakesTheColoursOfItsLitLights() {
        let tile = HomeLayout.tile(Device.light("a", color: "#5000ff").made(by: "hue", model: "Hue color lamp · LCT015"))
        #expect(tile.about == "Hue color lamp · LCT015")
        #expect(tile.glow.colors == ["#5000ff"])
        #expect(HomeLayout.tile(.light("b", on: false, color: "#5000ff")).glow.isLit == false)
    }

    @Test func aLightThatChangesWhatItCanDoIsANewTile() {
        let before = HomeLayout.tile(.light("a"))
        let after = HomeLayout.tile(.light("a", color: "#ff0000"))
        #expect(before.id != after.id)
    }

    // ---- a timer ----

    private func off(_ key: String, _ id: String, at: String) -> Automation {
        Automation(
            id: id, name: id, enabled: true, when: .init(at: at),
            actions: [.object([key: .string(id), "set": .object(["on": false])])])
    }

    private func home(_ devices: [Device], _ groups: [LightGroup], timers: [Automation]) throws -> HomeModel {
        var snapshot = Snapshot(devices: devices, groups: groups)
        snapshot.automations = timers
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = try #require(TimeZone(identifier: "UTC"))
        return HomeLayout.home(snapshot, locale: Locale(identifier: "en_GB"), calendar: utc)
    }

    @Test func theTileOfWhatATimerWillSwitchOffSaysWhen() throws {
        let office = try #require(
            home(
                [.light("a", name: "Desk"), .light("b", name: "Floor")], [.room("r", "Office", ["a", "b"])],
                timers: [off("group", "r", at: "2026-12-14T23:45:00.000Z"), off("device", "a", at: "2026-12-14T23:50:00.000Z")]
            ).rooms.first)
        #expect(office.tile?.about == "All 2 on · Off at 23:45")
        #expect(office.tiles.map(\.about) == ["Off at 23:50", ""])
    }

    /// The one light's timer is the room tile's, which then needs no "On" beside it; a light in no room says its own.
    @Test func aOneLightRoomAndALooseLightSayTheirTimerToo() throws {
        let model = try home(
            [.light("p", name: "Pendant"), .light("l", name: "Loose")], [.room("k", "Kitchen", ["p"])],
            timers: [off("device", "p", at: "2026-12-14T07:05:00.000Z"), off("device", "l", at: "2026-12-14T07:10:00.000Z")])
        #expect(model.rooms.first?.tile?.about == "Pendant · Off at 07:05")
        #expect(model.rooms.last?.tiles.map(\.about) == ["Off at 07:10"])
    }
}
