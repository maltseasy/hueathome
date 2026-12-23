import Foundation
import Testing
@testable import HueAtHome

/// What the sheet offers a light, a sensor, a room or every light (web/LightSheet.jsx).
struct SheetLayoutTests {
    private func sheet(_ ref: TargetRef, _ devices: [Device], _ groups: [LightGroup] = [], integrations: [Integration] = [])
        throws -> SheetModel
    {
        var snapshot = Snapshot(devices: devices, groups: groups)
        snapshot.integrations = integrations
        return SheetLayout.sheet(for: try #require(Targets.resolve(ref, in: snapshot)), in: snapshot)
    }

    private let kelvin = Capability(type: "number", min: 2000, max: 6500, unit: "K")

    // ---- a light ----

    @Test func aLightGetsBrightnessWarmthAndColourFromWhatItCanDo() throws {
        let lamp = Device.light("a", name: "Desk", brightness: 70, color: "#5000ff")
        let model = try sheet(.device("a"), [lamp])
        let controls = try #require(model.controls.first)
        #expect(controls.name == nil && model.controls.count == 1)
        #expect(controls.brightness?.range == 1...100 && controls.brightness?.value == 70)
        #expect(controls.brightness?.text == "70%")
        #expect(controls.canColor && controls.color == "#5000ff")
        #expect(controls.warmth == nil)
        #expect(!controls.picksMode)
    }

    @Test func aLightWithBothWhiteAndColourOffersTheChoiceAndOpensOnWhatItShows() throws {
        let both = Device.light("a", color: "#ffd9a8", kelvin: 2700)
        let white = try #require(try sheet(.device("a"), [both]).controls.first)
        #expect(white.picksMode && white.opensOnWhite)
        #expect(white.warmth?.range == 2000...6500 && white.warmth?.step == 50 && white.warmth?.value == 2700)
        #expect(white.warmth?.text == "\(Words.whole(2700)) K")

        let colour = try #require(try sheet(.device("a"), [.light("a", color: "#ff0000").withKelvinCapability(kelvin)]).controls.first)
        #expect(colour.picksMode && !colour.opensOnWhite)
    }

    @Test func aWhiteOnlyLightOpensOnWhiteWithNoChoice() throws {
        let ceiling = Device.light("a", kelvin: 3000, colorWritable: false)
        let controls = try #require(try sheet(.device("a"), [ceiling]).controls.first)
        #expect(controls.opensOnWhite && !controls.canColor && !controls.picksMode)
    }

    // ---- white presets ----

    /// The page's names and values (`PRESETS` in web/LightSheet.jsx): what each tap sends.
    @Test func thePresetsAreThePagesInThePagesOrder() {
        #expect(
            SheetLayout.presets.map { "\($0.name) \($0.kelvin) \($0.brightness)" } == [
                "Daylight 6500 100", "Cool bright 4000 100", "Bright 2700 100", "Concentrate 4300 100", "Read 2900 100",
                "Relax 2200 56", "Dimmed 2700 30", "Nightlight 2000 1",
            ])
    }

    @Test func aPresetIsShownWhileTheLightShowsItsBrightnessAndTheNearestWhiteItCanShow() {
        let range = 2000...6500
        #expect(SheetLayout.shownPreset(brightness: 56, kelvin: 2200, in: range) == "Relax")
        // A white a lamp rounds to is as good: within 60 K.
        #expect(SheetLayout.shownPreset(brightness: 56, kelvin: 2250, in: range) == "Relax")
        #expect(SheetLayout.shownPreset(brightness: 56, kelvin: 2300, in: range) == nil)
        // The same white, another brightness: another preset, or none.
        #expect(SheetLayout.shownPreset(brightness: 100, kelvin: 2700, in: range) == "Bright")
        #expect(SheetLayout.shownPreset(brightness: 30, kelvin: 2700, in: range) == "Dimmed")
        #expect(SheetLayout.shownPreset(brightness: 70, kelvin: 2700, in: range) == nil)
        // A light that shows a colour, or cannot dim, shows none.
        #expect(SheetLayout.shownPreset(brightness: 100, kelvin: nil, in: range) == nil)
        #expect(SheetLayout.shownPreset(brightness: nil, kelvin: 2700, in: range) == nil)
    }

    /// A white beyond what a light can show is the nearest it can: Daylight on a lamp that stops at 6000 K.
    @Test func aPresetBeyondALightsRangeIsTheNearestWhiteItCanShow() {
        #expect(SheetLayout.shownPreset(brightness: 100, kelvin: 6000, in: 2700...6000) == "Daylight")
        #expect(SheetLayout.shownPreset(brightness: 1, kelvin: 2700, in: 2700...6500) == "Nightlight")
        // Asked for and not yet taken: the white it was asked for, held to the same range, is the same preset.
        #expect(SheetLayout.shownPreset(brightness: 100, kelvin: 6500, in: 2700...6000) == "Daylight")
    }

    @Test func presetsAreOfferedWhereAWhiteCanBeSetAndTheOneShownIsMarked() throws {
        let relaxed = Device.light("a", brightness: 56, kelvin: 2200)
        let controls = try #require(try sheet(.device("a"), [relaxed]).controls.first)
        #expect(controls.warmth != nil && controls.preset == "Relax")
        let other = try #require(try sheet(.device("a"), [.light("a", brightness: 70, kelvin: 2200)]).controls.first)
        #expect(other.warmth != nil && other.preset == nil)
        // Nothing to set a white on: no presets.
        let colourOnly = try #require(try sheet(.device("a"), [.light("a", brightness: 100, color: "#ff0000")]).controls.first)
        #expect(colourOnly.warmth == nil && colourOnly.preset == nil)
        var readOnly = Device.light("b", brightness: 100, kelvin: 2700)
        readOnly.capabilities["kelvin"] = Capability(type: "number", min: 2000, max: 6500, unit: "K", access: "r")
        #expect(try sheet(.device("b"), [readOnly]).controls.first?.warmth == nil)
    }

    /// A room's and the whole home's brightness is their lit lights' average, and the white the first lit one shows.
    @Test func aRoomAndTheWholeHomeShowThePresetTheirLightsShow() throws {
        let lights = [
            Device.light("a", name: "Left", brightness: 30, kelvin: 2700), .light("b", name: "Right", brightness: 30, kelvin: 2700),
            .light("c", name: "Off", on: false, brightness: 100, kelvin: 4000),
        ]
        let room = try #require(
            try sheet(.group("r"), lights, [.room("r", "Den", ["a", "b", "c"])]).controls.first)
        #expect(room.warmth != nil && room.preset == "Dimmed")
        let all = try #require(try sheet(.all, lights).controls.first)
        #expect(all.warmth != nil && all.preset == "Dimmed")
        // Lights that differ share no preset: their average is no light's brightness.
        let mixed = try #require(try sheet(.all, [.light("a", brightness: 100, kelvin: 2700), .light("b", brightness: 30, kelvin: 2700)]).controls.first)
        #expect(mixed.preset == nil)
    }

    /// A plug, a switch or a board that does not dim has nothing but its switch: the panel must hold it.
    @Test func aLightThatOnlySwitchesHasItsSwitchInItsPanel() throws {
        let plug = try sheet(.device("p"), [.plug("p")])
        #expect(plug.controls.map(\.name) == [nil] && plug.controls.first?.showsPower == true)
        let room = try sheet(.group("r"), [.plug("p", on: true)], [.room("r", "Utility", ["p"])])
        #expect(room.controls.map(\.name) == [nil] && room.controls.first?.isOn == true)
    }

    @Test func aValueTheServerOnlyReportsIsNoControl() throws {
        let readOnly = Device.light("a", color: "#ff0000", colorWritable: false)
        let controls = try #require(try sheet(.device("a"), [readOnly]).controls.first)
        #expect(!controls.canColor)
        var sensorLike = Device.light("b", brightness: nil)
        sensorLike.capabilities["brightness"] = Capability(type: "number", access: "r")
        #expect(try sheet(.device("b"), [sensorLike]).controls.first?.brightness == nil)
    }

    @Test func aRoomsEffectRowShowsTheEffectItsLightsRunSoNoneCanEndIt() throws {
        let effects = Capability(type: "enum", values: ["none", "candle"])
        var running = Device.light("a", name: "Left", extra: ["effect": "candle"])
        running.capabilities["effect"] = effects
        var quiet = Device.light("b", name: "Right", extra: ["effect": "none"])
        quiet.capabilities["effect"] = effects
        let room = LightGroup(id: "g", name: "Den", type: "room", deviceIds: ["a", "b"])
        #expect(try sheet(.group("g"), [running, quiet], [room]).controls.last?.effect == "candle")
    }

    @Test func effectsAndSpeedAreOfferedWithTheirWordsCapitalised() throws {
        var lamp = Device.light("a")
        lamp.capabilities["effect"] = Capability(type: "enum", values: ["none", "slow_fade", "candle"])
        lamp.capabilities["speed"] = Capability(type: "number", min: 0, max: 100, unit: "%")
        lamp.state["effect"] = "candle"
        lamp.state["speed"] = 30
        // Effects are a block of their own, the last: "Switch off in" comes between it and the first.
        let blocks = try sheet(.device("a"), [lamp]).controls
        #expect(blocks.map(\.id) == ["device:a", "device:a:effects"])
        #expect(blocks.first?.speed?.value == 30 && blocks.first?.effects.isEmpty == true)
        let effects = try #require(blocks.last)
        #expect(effects.effects.map(\.label) == ["None", "Slow fade", "Candle"])
        #expect(effects.effects.map(\.value) == ["none", "slow_fade", "candle"])
        #expect(effects.effect == "candle")
        // The row that is closed says which one runs.
        #expect(effects.effectTitle == "Effect · Candle")
        // None is what a light says when it has no effect on.
        lamp.state["effect"] = nil
        #expect(try sheet(.device("a"), [lamp]).controls.last?.effect == "none")
        #expect(try sheet(.device("a"), [lamp]).controls.last?.effectTitle == "Effect · None")
    }

    @Test func theTitleSaysWhichBulbItIsOrWhatReachesIt() throws {
        let lamp = Device.light("a", name: "Desk").made(by: "hue", model: "Hue color lamp · LCT015", address: "zigbee:0017880100000003")
        let hue = Integration(id: "hue", name: "Philips Hue", status: "ok")
        #expect(try sheet(.device("a"), [lamp], integrations: [hue]).about == "Hue color lamp · LCT015")
        #expect(try sheet(.device("a"), [Device.light("a").made(by: "hue")], integrations: [hue]).about == "Philips Hue")
    }

    @Test func theBulbIsDescribedByModelMakerAddressAndWhatItCan() throws {
        let lamp = Device.light("a", color: "#ffd9a8", kelvin: 2700)
            .made(by: "zigbee", model: "A19 RGBW", address: "zigbee:0017880100000003")
        let zigbee = Integration(id: "zigbee", name: "Zigbee", status: "ok")
        let rows: [AboutRow] = try sheet(.device("a"), [lamp], integrations: [zigbee]).aboutRows
        #expect(rows.map(\.label) == ["Model", "Connected by", "Address", "Whites", "Colour"])
        #expect(rows.map(\.value) == ["A19 RGBW", "Zigbee", "0017880100000003", "\(Words.whole(2000)) to \(Words.whole(6500)) K", "Yes"])
    }

    @Test func aLightThatDoesNotAnswerSaysWhyAndHasNoControlsOrPower() throws {
        let away = Device.light("a", reachable: false).made(by: "hue")
        let hue = Integration(id: "hue", name: "Philips Hue", status: "unreachable", message: "The bridge is not answering.")
        let model = try sheet(.device("a"), [away], integrations: [hue])
        #expect(model.trouble == "The bridge is not answering.")
        #expect(model.controls.isEmpty && model.notAnswering)
        let silent = try sheet(.device("a"), [away])
        #expect(silent.trouble == nil && silent.notAnswering)
    }

    @Test func aDeviceCanBeRenamedMovedAndRemoved() throws {
        let model = try sheet(.device("a"), [.light("a")], [.room("r", "Office", ["a"])])
        #expect(model.device?.id == "a" && model.inRoom == "r")
        #expect(model.removal == "Remove this light")
        #expect(model.room == nil && model.presence == nil)
        #expect(try sheet(.device("a"), [.light("a")]).inRoom == nil)
    }

    @Test func aDevicesAndARoomsPanelHaveTwoTabsAndASensorsFirstIsItsReadings() throws {
        let room = LightGroup.room("r", "Office", ["a", "s"])
        let devices: [Device] = [.light("a"), .sensor("s"), .humidifier("h")]
        #expect(try sheet(.device("a"), devices, [room]).tabs?.map(\.label) == ["Controls", "Details"])
        #expect(try sheet(.device("h"), devices, [room]).tabs?.map(\.label) == ["Controls", "Details"])
        #expect(try sheet(.device("s"), devices, [room]).tabs?.map(\.label) == ["Readings", "Details"])
        #expect(try sheet(.group("r"), devices, [room]).tabs?.map(\.value) == ["main", "details"])
    }

    @Test func theWholeHomeHasNoTabsAndNothingToRename() throws {
        let model = try sheet(.all, [.light("a")], [.room("r", "Office", ["a"])])
        #expect(model.tabs == nil && model.isWholeHome)
    }

    // ---- switch off in ----

    @Test func switchOffInIsOfferedForALightARoomAndAllLightsOnlyWhileTheyAreOn() throws {
        let lamp = Device.light("a", name: "Desk")
        #expect(try sheet(.device("a"), [lamp]).switchOff?.name == "Desk off")
        #expect(try sheet(.group("r"), [lamp], [.room("r", "Office", ["a"])]).switchOff?.name == "Office off")
        #expect(try sheet(.all, [lamp]).switchOff?.name == "Whole home off")
        #expect(try sheet(.device("a"), [.light("a", on: false)]).switchOff == nil)
        #expect(try sheet(.device("a"), [.light("a", reachable: false)]).switchOff == nil)
        var nightLight = Device.sensor("s")
        nightLight.capabilities["on"] = Capability(type: "boolean")
        nightLight.state["on"] = true
        #expect(try sheet(.device("s"), [nightLight]).switchOff == nil)
        #expect(try sheet(.device("h"), [.humidifier("h")]).switchOff == nil)
    }

    @Test func switchOffInSaysWhenItsTimerRings() throws {
        var snapshot = Snapshot(devices: [.light("a")])
        let timer = Automation(
            id: "t", name: "a off", enabled: true, when: .init(at: "2026-12-14T23:45:00.000Z"),
            actions: [.object(["device": "a", "set": .object(["on": false])])])
        snapshot.automations = [timer]
        let target = try #require(Targets.resolve(.device("a"), in: snapshot))
        let model = try #require(SheetLayout.sheet(for: target, in: snapshot).switchOff)
        #expect(model.timers == [timer])
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = try #require(TimeZone(identifier: "UTC"))
        #expect(model.title(locale: Locale(identifier: "en_GB"), calendar: utc) == "Switches off at 23:45")
        #expect(SwitchOffModel(name: "a off", timers: []).title() == "Switch off in")
    }

    // ---- a lamp with parts ----

    /// The lamp was renamed after its parts were first seen, so its name is not in theirs.
    @Test func aLampsPartsEachGetABlockNamedByWhatTheyDoNotShareWithTheOthers() throws {
        let lamp = Device.light("lamp", name: "Govee ripple lamp")
        let ripple = Device.part(
            "p1", of: "lamp", name: "Floor lamp ripple",
            capabilities: ["speed": Capability(type: "number", min: 0, max: 100, unit: "%")], state: ["speed": 50])
        let ring = Device.part(
            "p2", of: "lamp", name: "Floor lamp ring",
            capabilities: ["color": Capability(type: "color"), "segments": Capability(type: "colors", count: 8)],
            state: ["color": "#ff0000", "segments": .array((0..<8).map { _ in .string("#ff0000") })])
        let lower = Device.part("p3", of: "lamp", name: "Floor lamp lower light")
        let model = try sheet(.device("lamp"), [lamp, ripple, ring, lower])
        #expect(model.controls.map(\.name) == [nil, "Ripple", "Ring", "Lower light"])
        #expect(model.controls[1].speed?.value == 50)
        #expect(model.controls[2].segments.count == 8 && model.controls[2].hasRing)
        #expect(model.controls[1].ref == .device("p1"))
    }

    @Test func aRingWithNoSegmentColoursYetShowsItsOneColourOnEach() throws {
        let ring = Device.part(
            "p", of: "lamp", name: "Floor lamp ring",
            capabilities: ["color": Capability(type: "color"), "segments": Capability(type: "colors", count: 4)],
            state: ["color": "#00ff00"])
        let model = try sheet(.device("lamp"), [.light("lamp", name: "Floor lamp"), ring])
        #expect(model.controls.last?.segments == Array(repeating: "#00ff00", count: 4))
    }

    @Test func aPartIsNotLitWhileItsLampIsOff() throws {
        let lamp = Device.light("lamp", name: "Floor lamp", on: false)
        let ring = Device.part("p", of: "lamp", name: "Floor lamp ring", on: true)
        let model = try sheet(.device("lamp"), [lamp, ring])
        #expect(model.controls.last?.isOn == false)
    }

    // ---- a sensor ----

    @Test func aSensorHasItsPanelAndItsNightLightIsNamedForWhatItIs() throws {
        var sensor = Device.sensor("s", name: "Bedroom sensor", occupied: true)
        sensor.capabilities["on"] = Capability(type: "boolean")
        sensor.capabilities["brightness"] = Capability(type: "number", min: 1, max: 100, unit: "%")
        sensor.capabilities["illuminance"] = Capability(type: "number", unit: "lx", access: "r")
        sensor.state["on"] = false
        sensor.state["brightness"] = 30
        sensor.state["illuminance"] = .number(12.4)
        let model = try sheet(.device("s"), [sensor], [.room("r", "Bedroom", ["s"])])
        #expect(model.isSensor)
        #expect(model.sensor?.device.id == "s")
        #expect(model.controls.map(\.name) == ["Night light"])
        #expect(model.removal == "Remove this sensor")
        #expect(model.presence?.id == "r")
    }

    @Test func aButtonHasPressesNotReadingsAndRemovingItTakesTheAutomationsThatWaitForItAlong() throws {
        var snapshot = Snapshot(
            devices: [.light("a"), .button("b", name: "Bedside button")], groups: [.room("r", "Bedroom", ["a", "b"])])
        snapshot.automations = [
            Automation(
                id: "x", name: "Bedroom on and off", enabled: true, when: .init(button: "b", press: "single"),
                actions: [.object(["group": "r", "set": .object(["on": true]), "toggle": true])])
        ]
        let model = SheetLayout.sheet(for: try #require(Targets.resolve(.device("b"), in: snapshot)), in: snapshot)
        #expect(model.sensor == nil && model.controls.isEmpty && model.presence == nil)
        #expect(model.button?.says == "Battery 100%" && model.button?.presses.count == 3)
        #expect(model.button?.heading == "When it is pressed")
        #expect(model.tabs?.first?.label == "Presses" && model.removal == "Remove this button")
        // It both waits for the button and acts on its room: one automation, once.
        #expect(model.removalCost == "Tap again: also deletes 1 automation")
    }

    @Test func aNightLightThatOnlySwitchesStillHasItsSwitch() throws {
        var sensor = Device.sensor("s")
        sensor.capabilities["on"] = Capability(type: "boolean")
        sensor.state["on"] = false
        #expect(try sheet(.device("s"), [sensor]).controls.map(\.name) == ["Night light"])
    }

    @Test func aSensorWithNothingToSetHasNoControls() throws {
        let model = try sheet(.device("s"), [.sensor("s")])
        #expect(model.controls.isEmpty && model.sensor?.device.id == "s")
        #expect(model.presence == nil)
    }

    @Test func aSensorKnowsHowLongItsRoomWaitsOnlyWhileALightInTheRoomIsOn() throws {
        let rule = Presence(on: true, offAfterMs: 300_000)
        let room = LightGroup.room("r", "Bedroom", ["a", "s"], presence: rule)
        #expect(try sheet(.device("s"), [.light("a"), .sensor("s")], [room]).sensor?.offAfterMs == 300_000)
        #expect(try sheet(.device("s"), [.light("a", on: false), .sensor("s")], [room]).sensor?.offAfterMs == nil)

        // Only a light of the room counts: not the sensor's own night light, nor a humidifier.
        var nightLight = Device.sensor("s")
        nightLight.state["on"] = true
        #expect(try sheet(.device("s"), [.light("a", on: false), nightLight], [room]).sensor?.offAfterMs == nil)
        let damp = LightGroup.room("r", "Bedroom", ["a", "s", "h"], presence: rule)
        #expect(try sheet(.device("s"), [.light("a", on: false), .sensor("s"), .humidifier("h")], [damp]).sensor?.offAfterMs == nil)

        // A room with no wait set counts down nothing.
        let none = LightGroup.room("r", "Bedroom", ["a", "s"], presence: Presence(on: true))
        #expect(try sheet(.device("s"), [.light("a"), .sensor("s")], [none]).sensor?.offAfterMs == nil)
    }

    @Test func onlyASensorHasAPanel() throws {
        #expect(try sheet(.device("a"), [.light("a")]).sensor == nil)
        #expect(try sheet(.group("r"), [.sensor("s")], [.room("r", "Bedroom", ["s"])]).sensor == nil)
    }

    // ---- a room, and every light ----

    @Test func aRoomWithASensorHoldsThePresenceRuleAndOneWithoutDoesNot() throws {
        let withSensor = try sheet(
            .group("r"), [.light("a"), .sensor("s")], [.room("r", "Bedroom", ["a", "s"])])
        #expect(withSensor.presence?.id == "r" && withSensor.room?.id == "r")
        let without = try sheet(.group("r"), [.light("a")], [.room("r", "Office", ["a"])])
        #expect(without.presence == nil && without.room?.id == "r")
        #expect(without.removal == "Delete room" && without.device == nil)
    }

    @Test func aSensorThatOnlyMeasuresHoldsNoPresenceRuleAndMakesNoRoomFollowIt() throws {
        let measured = try sheet(.group("r"), [.light("a"), .airSensor("m")], [.room("r", "Bedroom", ["a", "m"])])
        #expect(measured.presence == nil)
        // In a room with a presence sensor too, the rule is the room's and the presence sensor's, not its own.
        let devices: [Device] = [.light("a"), .airSensor("m"), .sensor("s")]
        let room = LightGroup.room("r", "Bathroom", ["m", "a", "s"])
        #expect(try sheet(.device("m"), devices, [room]).presence == nil)
        #expect(try sheet(.device("m"), devices, [room]).sensor != nil)
        #expect(try sheet(.device("s"), devices, [room]).presence?.id == "r")
        #expect(try sheet(.group("r"), devices, [room]).presence?.id == "r")
    }

    @Test func aRoomOffersWhatItsLightsCanDoTogetherAndSaysHowManyAreOn() throws {
        let model = try sheet(
            .group("r"),
            [.light("a", brightness: 60, color: "#ff0000"), .light("b", on: false, kelvin: 3000), .light("c", reachable: false)],
            [.room("r", "Office", ["a", "b", "c"])])
        let controls = try #require(model.controls.first)
        #expect(controls.brightness != nil && controls.canColor && controls.warmth != nil)
        #expect(model.about == "1 of 2 on")
        #expect(model.isOn)
    }

    @Test func aRoomWhoseLightsAllAreAwayIsOfferedNothing() throws {
        let model = try sheet(.group("r"), [.light("a", reachable: false)], [.room("r", "Office", ["a"])])
        #expect(model.about == "Unreachable" && !model.reachable && model.controls.isEmpty)
    }

    /// "In this room": its sensors first, then its lights and humidifiers by name, never a lamp's part; one that
    /// does not answer keeps its tile, greyed. Only a room's panel has it.
    @Test func aRoomsPanelHasATileForEachThingInIt() throws {
        let devices: [Device] = [
            .light("b", name: "Shelf", reachable: false), .light("a", name: "Desk"), .part("p", of: "a", name: "Desk ring"),
            .humidifier("h", name: "Mist"), .sensor("s", name: "Sensor"),
        ]
        let rule = Presence(on: true, offAfterMs: 300_000)
        let rooms = [LightGroup.room("r", "Office", ["b", "a", "h", "s"], presence: rule), .room("e", "Empty", [])]
        let inside = try #require(try sheet(.group("r"), devices, rooms).inside)
        #expect(inside.sensors.map(\.name) == ["Sensor"] && inside.tiles.map(\.name) == ["Desk", "Shelf", "Mist"])
        #expect(inside.tiles.map(\.away) == [false, true, false] && inside.tiles.map(\.opens) == [.device("a"), .device("b"), .device("h")])
        #expect(inside.offAfterMs == 300_000 && inside.off == nil)
        #expect(try sheet(.device("a"), devices, rooms).inside == nil && sheet(.all, devices, rooms).inside == nil)
        #expect(try sheet(.group("e"), devices, rooms).inside == nil)
    }

    /// A device's panel goes back to its room, where the room holds more than it.
    @Test func aDevicesPanelGoesBackToItsRoomWhereItIsNotAlone() throws {
        let devices: [Device] = [.light("a"), .part("p", of: "a", name: "Ring"), .sensor("s"), .light("k"), .light("loose")]
        let rooms = [LightGroup.room("r", "Office", ["a", "s"]), .room("k", "Kitchen", ["k"])]
        #expect(try sheet(.device("a"), devices, rooms).back?.id == "r" && sheet(.device("s"), devices, rooms).back?.name == "Office")
        #expect(try sheet(.device("k"), devices, rooms).back == nil && sheet(.device("loose"), devices, rooms).back == nil)
        #expect(try sheet(.group("r"), devices, rooms).back == nil)
    }

    /// Deleting takes automations along, which is said before it happens.
    @Test func removingSaysHowManyAutomationsGoWithIt() {
        func runs(_ id: String, _ key: String) -> Automation {
            Automation(
                id: id + key, name: id, enabled: true, when: .init(time: "07:00"),
                actions: .array([.object([key: .string(id), "set": .object(["on": true])])]))
        }
        var snapshot = Snapshot(
            devices: [.light("a"), .part("p", of: "a", name: "Ring"), .light("b")], groups: [.room("r", "Office", ["a"])])
        snapshot.automations = [runs("a", "device"), runs("p", "device"), runs("r", "group")]
        #expect(SheetLayout.removalCost(removing: .device("a"), in: snapshot) == "Tap again: also deletes 2 automations")
        #expect(SheetLayout.removalCost(removing: .group("r"), in: snapshot) == "Tap again: also deletes 1 automation")
        #expect(SheetLayout.removalCost(removing: .device("b"), in: snapshot) == nil)
    }

    @Test func deletingASceneSaysHowManyAutomationsShowItOrKeepTheLightsInIt() {
        func uses(_ key: String, _ id: String) -> Automation {
            Automation(
                id: key + id, name: id, enabled: true, when: .init(time: "07:00"),
                actions: .array([.object(["group": "r", "set": .object([:]), key: .string(id)])]))
        }
        let automations = [uses("scene", "e"), uses("keep", "e"), uses("scene", "random"), uses("keep", "other")]
        #expect(SheetLayout.alsoDeletes(automations, ["e"]) == "Tap again: also deletes 2 automations")
        #expect(SheetLayout.alsoDeletes(automations, ["other"]) == "Tap again: also deletes 1 automation")
        #expect(SheetLayout.alsoDeletes(automations, ["none"]) == nil)
    }

    /// Every one must be there: what a tap sends is the whole list of what is in the room.
    @Test func aRoomsChoicesAreWhatIsInItThenWhatIsLooseThenWhatIsElsewhereAndSayWhere() {
        let office = LightGroup.room("o", "Office", ["c"])
        let snapshot = Snapshot(
            devices: [.light("a", name: "Ann"), .light("b", name: "Bo"), .light("c", name: "Cy"), .part("p", of: "c", name: "Ring")],
            groups: [office, .room("k", "Kitchen", ["a"])])
        let order = SheetLayout.roomOrder(office, in: snapshot)
        #expect(order == ["c", "b", "a"])
        let choices = SheetLayout.roomChoices(office, chosen: ["c"], order: order, in: snapshot)
        #expect(choices.map(\.label) == ["Cy", "Bo", "Ann · Kitchen"])
        // Chosen, it is in this room now; one that turned up since the panel opened is still offered.
        let taken = SheetLayout.roomChoices(office, chosen: ["c", "a"], order: ["c"], in: snapshot)
        #expect(taken.map(\.label) == ["Cy", "Ann", "Bo"])
    }

    @Test func everyLightHasNoRoomSettingsNoPresenceAndNothingToRemove() throws {
        let model = try sheet(.all, [.light("a"), .light("b", on: false), .sensor("s")], [.room("r", "Office", ["a", "s"])])
        #expect(model.title == "Whole home" && model.about == "1 of 2 on")
        #expect(model.room == nil && model.presence == nil && model.removal == nil && model.device == nil)
    }
}

private extension Device {
    func withKelvinCapability(_ capability: Capability) -> Device {
        var copy = self
        copy.capabilities["kelvin"] = capability
        return copy
    }
}
