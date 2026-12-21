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

    // ---- the whole home ----

    /// One tile like a room's: the lights that answer, their count, how many do not answer, and the panel of `all`.
    @Test func theWholeHomeIsOneTileOfEveryLightThatAnswers() throws {
        let model = home([.light("a"), .light("b", on: false), .light("c", reachable: false), .sensor("s"), .plug("p")])
        let whole = try #require(model.whole)
        #expect(whole.name == "Whole home" && whole.big && whole.id == "all")
        #expect(whole.ref == .all && whole.opens == .all)
        #expect(whole.lights.map(\.id) == ["a", "b"])
        #expect(whole.about == "1 of 2 on · 1 unreachable" && !whole.timed)
        #expect(whole.level == 50 && whole.levelText == "50%" && whole.isOn && whole.dims)
    }

    @Test func theWholeHomeCountsInTheWordsOfARoom() throws {
        func about(_ lights: [Device]) -> String? { home(lights).whole?.about }
        #expect(about([.light("a"), .light("b")]) == "All 2 on")
        #expect(about([.light("a")]) == "On")
        #expect(about([.light("a", on: false), .light("b", on: false)]) == "Off")
        #expect(about([.light("a"), .light("b", on: false)]) == "1 of 2 on")
        // A light that does not answer is no part of the count, and is said once.
        #expect(about([.light("a"), .light("b", reachable: false)]) == "On · 1 unreachable")
        #expect(about([.light("a"), .light("b", reachable: false), .light("c", reachable: false)]) == "On · 2 unreachable")
        // With none answering there is no count to speak of: it is all that is said.
        #expect(about([.light("a", reachable: false)]) == "Unreachable")
        let none = try #require(home([.light("a", reachable: false)]).whole)
        #expect(none.lights.isEmpty && !none.isOn && !none.dims && none.levelText == "Off")
    }

    /// A plug is switched by a room and not by All lights; a sensor or a humidifier by neither.
    @Test func theWholeHomeLeavesOutWhatAllLightsDoesNotSwitch() throws {
        let model = home([.light("a", on: false), .humidifier("h", on: true), .plug("p", on: true), .sensor("s")])
        let whole = try #require(model.whole)
        #expect(whole.lights.map(\.id) == ["a"] && !whole.isOn && whole.about == "Off")
        #expect(home([.humidifier("h"), .plug("p")]).whole == nil)
        #expect(home([]).whole == nil)
    }

    @Test func theWholeHomeDimsOnlyWhileALightCanBeDimmed() throws {
        #expect(try #require(home([.light("a", brightness: nil), .light("b", brightness: nil)]).whole).dims == false)
        #expect(try #require(home([.light("a", brightness: nil), .light("b")]).whole).dims)
        // The level is the lit lights' average, as a room's is.
        let whole = try #require(home([.light("a", brightness: 40), .light("b", brightness: 71), .light("c", on: false, brightness: 100)]).whole)
        #expect(whole.level == 56)
    }

    @Test func theWholeHomeGlowsInTheColoursOfItsLitLights() throws {
        let whole = try #require(home([.light("a", color: "#5000ff"), .light("b", on: false, color: "#00ff00")]).whole)
        #expect(whole.glow.colors == ["#5000ff"])
    }

    // ---- a room ----

    @Test func aRoomIsOneTileThatOpensItAndItsLightsHaveTheirTilesInside() throws {
        let model = home(
            [.light("a", name: "Desk"), .light("b", name: "Ceiling", on: false), .light("c", name: "Shelf")],
            [.room("r", "Office", ["a", "b", "c"])])
        let office = try #require(model.rooms.first)
        #expect(model.rooms.count == 1 && office.name == "Office" && office.room == "r")
        #expect(office.tile?.name == "Office" && office.tile?.big == true)
        #expect(office.tile?.about == "2 of 3 on")
        #expect(office.tile?.ref == .group("r") && office.tile?.opens == .group("r"))
        #expect(office.news.isEmpty)
        #expect(office.inside.tiles.map(\.name) == ["Ceiling", "Desk", "Shelf"])
        #expect(office.inside.tiles.map(\.ref) == [.device("b"), .device("a"), .device("c")])
    }

    /// The room's tile opens its one light only where there is nothing else to open the room for.
    @Test func aRoomThatIsOneLightAndNothingElseOpensThatLight() throws {
        func kitchen(_ more: [Device]) throws -> TileModel {
            let devices = [.light("p", name: "Pendant")] + more
            return try #require(home(devices, [.room("k", "Kitchen", devices.map(\.id))]).rooms.first?.tile)
        }
        #expect(try kitchen([]).about == "Pendant · On")
        #expect(try kitchen([]).ref == .group("k") && kitchen([]).opens == .device("p"))
        #expect(try kitchen([.sensor("s")]).opens == .group("k"))
        #expect(try kitchen([.humidifier("h")]).opens == .group("k"))
        #expect(try kitchen([.button("b")]).opens == .group("k")) // no line on Home, but a tile in the room
        #expect(try kitchen([.light("q", reachable: false)]).opens == .group("k"))
    }

    @Test func aLightThatDoesNotAnswerKeepsItsTileGreyedAndTheRoomSaysHowMany() throws {
        let hall = try #require(
            home(
                [.light("a", name: "Hallway"), .light("b", name: "Landing", reachable: false)],
                [.room("h", "Hallway", ["a", "b"])]
            ).rooms.first)
        #expect(hall.tile?.about == "Hallway · On · 1 unreachable" && hall.tile?.opens == .group("h"))
        #expect(hall.tile?.ref == .group("h") && hall.tile?.lights.map(\.id) == ["a"])
        #expect(hall.inside.tiles.map(\.name) == ["Hallway", "Landing"])
        let landing = try #require(hall.inside.tiles.last)
        #expect(landing.away && landing.about == "Unreachable" && landing.levelText == "" && !landing.dims && !landing.isOn)
        #expect(landing.opens == .device("b"))
        #expect(hall.inside.tiles.first?.away == false)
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
        #expect(room.tile?.about == "Unreachable")
        #expect(room.inside.tiles.count == 2 && room.inside.tiles.allSatisfy(\.away))
    }

    @Test func aSensorIsALineUnderItsRoomAndNeverInItsCount() throws {
        let model = home(
            [.light("a", name: "Bedside"), .light("b", name: "Reading"), .sensor("s", name: "Bedroom sensor", occupied: true)],
            [.room("r", "Bedroom", ["a", "b", "s"])])
        let bedroom = try #require(model.rooms.first)
        #expect(bedroom.news.map(\.name) == ["Bedroom sensor"])
        #expect(bedroom.inside.sensors.map(\.name) == ["Bedroom sensor"])
        #expect(bedroom.inside.tiles.map(\.name) == ["Bedside", "Reading"])
        #expect(bedroom.tile?.about == "All 2 on")
        #expect(bedroom.tile?.lights.count == 2)
    }

    @Test func aButtonSaysNothingUnderItsRoomButKeepsItsTileInside() throws {
        let model = home(
            [.light("a"), .light("c"), .button("b", name: "Bedside button"), .sensor("s", name: "Sensor")],
            [.room("r", "Bedroom", ["a", "c", "b", "s"])])
        let bedroom = try #require(model.rooms.first)
        #expect(bedroom.news.map(\.name) == ["Sensor"])
        #expect(bedroom.inside.sensors.map(\.name) == ["Bedside button", "Sensor"])
        #expect(bedroom.tile?.about == "All 2 on")
    }

    /// Sensors first, then humidifiers, each by name; under what a sensor sees its other readings, and under a
    /// humidifier's name what it is doing.
    @Test func aRoomsNewsIsItsSensorsThenItsHumidifiersEachWithWhatItSays() throws {
        var hall = Device.sensor("s2", name: "Hall sensor", occupied: true)
        hall.capabilities["illuminance"] = Capability(type: "number", unit: "lx", access: "r")
        hall.capabilities["temperature"] = Capability(type: "number", unit: "°C", access: "r", label: "Temperature")
        hall.state["illuminance"] = 12
        hall.state["temperature"] = 20.4
        let devices: [Device] = [
            .humidifier("h2", name: "Mist B", reachable: false), .light("a"), .airSensor("s1", name: "Air"), hall,
            .humidifier("h1", name: "Mist A"),
        ]
        let room = try #require(home(devices, [.room("r", "Hall", devices.map(\.id))]).rooms.first)
        #expect(room.news.map(\.name) == ["Air", "Hall sensor", "Mist A", "Mist B"])
        #expect(room.news.map(HomeLayout.news) == ["Temperature 22 °C", "Light 12 lx · Temperature 20 °C", "44% · Auto to 50%", "Unreachable"])
        var silent = hall
        silent.reachable = false
        #expect(HomeLayout.news(silent) == "" && HomeLayout.news(.sensor("s")) == "")
    }

    @Test func aRoomsTileIsPickedWhileThePanelIsItsOwnOrOfSomethingInIt() throws {
        let rooms = home(
            [.light("a"), .light("b"), .sensor("s"), .humidifier("h"), .light("c"), .light("loose")],
            [.room("r", "Bedroom", ["a", "b", "s", "h"]), .room("o", "Office", ["c"])]
        ).rooms
        let bedroom = try #require(rooms.first)
        for ref in [TargetRef.group("r"), .device("a"), .device("s"), .device("h")] { #expect(bedroom.holds(ref)) }
        #expect(!bedroom.holds(nil) && !bedroom.holds(.device("c")) && !bedroom.holds(.group("o")) && !bedroom.holds(.all))
        #expect(rooms[1].holds(.device("c")) && !(rooms.last?.holds(.device("loose")) ?? true))
    }

    @Test func aRoomCountsDownForItsSensorsOnlyWhileALightThatAnswersIsOn() {
        let rule = Presence(on: true, offAfterMs: 300_000)
        func wait(_ lights: [Device]) -> Int? {
            home(lights + [.sensor("s")], [.room("r", "Bedroom", lights.map(\.id) + ["s"], presence: rule)]).rooms.first?.inside.offAfterMs
        }
        #expect(wait([.light("a")]) == 300_000)
        #expect(wait([.light("a", on: false)]) == nil)
        #expect(wait([.light("a"), .light("b", reachable: false)]) == 300_000)
        #expect(wait([.light("a", on: false), .light("b", reachable: false)]) == nil)
        // Its rule is handed on only while it is off, and has a light that could be switched on.
        func off(_ lights: [Device]) -> Presence? {
            home(lights + [.sensor("s")], [.room("r", "Bedroom", lights.map(\.id) + ["s"], presence: rule)]).rooms.first?.inside.off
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
        #expect(bedroom.news.map(\.name) == ["Humidifier"])
        #expect(bedroom.inside.tiles.map(\.name) == ["Bedside", "Reading", "Humidifier"])
        let tile = try #require(bedroom.inside.tiles.last)
        #expect(tile.about == "45% · Auto to 50%" && !tile.dims && tile.levelText == "On")
        #expect(tile.glow.colors == [Glow.mist])
        #expect(HomeLayout.tile(.humidifier("h", on: false)).levelText == "Off")
    }

    /// "Off" is said once: one that is off and has measured nothing says which it is instead.
    @Test func anOffHumidifierWithNoHumiditySaysWhichItIsAndNotOffAgain() {
        let tile = HomeLayout.tile(.humidifier("h", on: false, humidity: nil))
        #expect(tile.levelText == "Off" && tile.about == "Dreo DR-HHM001S")
        #expect(HomeLayout.tile(.humidifier("h", on: false)).about == "Humidity 44%")
    }

    @Test func aHumidifierThatDoesNotAnswerKeepsItsTileGreyedAndIsNotInTheRoomsCount() throws {
        let room = try #require(
            home(
                [
                    .light("a", name: "Lamp"), .light("b", name: "Landing", reachable: false),
                    .humidifier("h", name: "Dreo", reachable: false),
                ],
                [.room("r", "Hall", ["a", "b", "h"])]
            ).rooms.first)
        #expect(room.tile?.about == "Lamp · On · 1 unreachable")
        #expect(room.inside.tiles.map(\.name) == ["Lamp", "Landing", "Dreo"])
        #expect(room.inside.tiles.map(\.away) == [false, true, true] && room.inside.tiles.last?.about == "Unreachable")
        let one = try #require(
            home(
                [.light("p", name: "Pendant", reachable: false), .humidifier("h", name: "Dreo", reachable: false)],
                [.room("k", "Kitchen", ["p", "h"])]
            ).rooms.first)
        #expect(one.tile?.about == "Pendant · Unreachable")
    }

    @Test func aRoomWithOnlyASensorHasNoLightsNoTilesAndNoBigTileButStillShows() throws {
        let room = try #require(home([.sensor("s")], [.room("r", "Porch", ["s"])]).rooms.first)
        #expect(room.inside.sensors.count == 1 && room.inside.tiles.isEmpty && room.tile == nil && room.news.isEmpty)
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
        #expect(room.inside.tiles.map(\.name) == ["Ceiling", "Desk", "Humidifier"])
        let tile = try #require(room.inside.tiles.last)
        #expect(tile.about == "44% · Auto to 50%" && tile.isOn && !tile.dims)
        #expect(tile.glow.solid == "#9fd9f5")
    }

    @Test func aRoomWithOnlyAHumidifierHasNoBigTileButATileForIt() throws {
        let only = try #require(home([.humidifier("h")], [.room("r", "Bedroom", ["h"])]).rooms.first)
        #expect(only.tile == nil && only.news.isEmpty && only.inside.tiles.map(\.name) == ["h"])
    }

    @Test func aRoomWithNothingInItIsNotShown() {
        #expect(home([.light("a")], [.room("r", "Garage", []), .room("s", "Office", ["a"])]).rooms.map(\.name) == ["Office"])
    }

    @Test func partsOfALampNeverGetATile() throws {
        let lamp = Device.light("lamp", name: "Floor lamp")
        let ring = Device.part("ring", of: "lamp", name: "Floor lamp ring")
        let room = try #require(home([lamp, ring], [.room("r", "Office", ["lamp"])]).rooms.first)
        #expect(room.tile?.opens == .device("lamp"))
        #expect(room.inside.tiles.map(\.name) == ["Floor lamp"])
        #expect(HomeLayout.home(Snapshot(devices: [lamp, ring])).rooms.first?.inside.tiles.map(\.name) == ["Floor lamp"])
    }

    // ---- what is in no room ----

    @Test func lightsInNoRoomAreABlockWithoutARoomTileAndAllTheirTiles() throws {
        let model = home(
            [.light("a", name: "Lamp"), .light("b", name: "Strip"), .sensor("s", name: "Hall sensor")],
            [.room("r", "Office", ["a"])])
        #expect(model.rooms.map(\.name) == ["Office", "Not in a room"])
        let loose = try #require(model.rooms.last)
        #expect(loose.tile == nil && loose.room == nil)
        #expect(loose.inside.tiles.map(\.name) == ["Strip"])
        #expect(loose.inside.sensors.map(\.name) == ["Hall sensor"])
    }

    @Test func aHomeWithNothingToSwitchSaysWhereToConnectSomething() {
        #expect(home([]).empty == "No rooms yet. Connect a bridge or a lamp in Settings.")
        #expect(home([], [.room("r", "Den", [])]).empty == "No lights yet. Connect a bridge or a lamp in Settings.")
        #expect(home([]).whole == nil && home([.light("a")]).whole != nil)
        #expect(home([.light("a")]).empty == nil && home([.plug("p")]).empty == nil)
    }

    // ---- order ----

    @Test func roomsAreInTheOrderTheServerHasThemAndLightsInNameOrderWithNumbersCountedAsNumbers() throws {
        let model = home(
            [.light("1", name: "Lamp 10"), .light("2", name: "Lamp 2"), .light("3", name: "Lamp 1"), .light("4", name: "Attic lamp")],
            [.room("b", "Bedroom", ["1", "2", "3"]), .room("a", "Attic", ["4"])])
        #expect(model.rooms.map(\.name) == ["Bedroom", "Attic"])
        #expect(try #require(model.rooms.first).inside.tiles.map(\.name) == ["Lamp 1", "Lamp 2", "Lamp 10"])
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

    @Test func aDragTowardsDimmerLeavesATileThatIsOffOffAndOneTowardsBrighterSwitchesItOn() {
        let off = HomeLayout.tile(.light("a", on: false))
        #expect(off.dragged(from: off.level, by: -20) == nil)
        #expect(off.dragged(from: off.level, by: 0.4) == nil)
        #expect(off.dragged(from: off.level, by: 12) == 12)
        // One that is on goes no lower than 1 and no higher than 100.
        let on = HomeLayout.tile(.light("a", brightness: 40))
        #expect(on.dragged(from: on.level, by: -60) == 1)
        #expect(on.dragged(from: on.level, by: 80) == 100)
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
        #expect(office.inside.tiles.map(\.about) == ["Off at 23:50", ""])
    }

    /// The one light's timer is the room tile's, which then needs no "On" beside it; a light in no room says its own.
    @Test func aOneLightRoomAndALooseLightSayTheirTimerToo() throws {
        let model = try home(
            [.light("p", name: "Pendant"), .light("l", name: "Loose")], [.room("k", "Kitchen", ["p"])],
            timers: [off("device", "p", at: "2026-12-14T07:05:00.000Z"), off("device", "l", at: "2026-12-14T07:10:00.000Z")])
        #expect(model.rooms.first?.tile?.about == "Pendant · Off at 07:05")
        #expect(model.rooms.last?.inside.tiles.map(\.about) == ["Off at 07:10"])
    }

    /// A timer for all lights has no tile of its own: the whole home's says it, where its panel opens.
    @Test func theWholeHomeSaysWhenATimerWillSwitchEveryLightOff() throws {
        let timers = [off("group", "all", at: "2026-12-14T23:30:00.000Z"), off("group", "r", at: "2026-12-14T23:45:00.000Z")]
        let whole = try #require(
            home([.light("a"), .light("b")], [.room("r", "Office", ["a", "b"])], timers: timers).whole)
        #expect(whole.about == "All 2 on · Off at 23:30" && whole.timed)
        let silent = try #require(
            home([.light("a"), .light("b", reachable: false)], [], timers: timers).whole)
        #expect(silent.about == "On · 1 unreachable · Off at 23:30")
        // None, while no timer is for all of them.
        #expect(try #require(home([.light("a")], [], timers: []).whole).about == "On")
    }
}
