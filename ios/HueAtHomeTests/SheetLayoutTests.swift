import Foundation
import Testing
@testable import HueAtHome

struct SheetLayoutTests {
    /// The sheet for a target of the demo home, with nothing picked from its chips.
    private func sheet(_ ref: TargetRef, in snapshot: Snapshot) throws -> SheetModel {
        let target = try #require(Targets.resolve(ref, in: snapshot))
        return SheetLayout.sheet(for: target, edited: target)
    }

    private func demo(_ name: String) throws -> SheetModel {
        let snapshot = try Fixtures.snapshot()
        let device = try #require(snapshot.devices.first { $0.name == name })
        return try sheet(.device(device.id), in: snapshot)
    }

    // ---- what each kind of light gets ----

    @Test func aColourLightGetsBrightnessTheWheelAndWhite() throws {
        let model = try demo("Desk lamp")
        #expect(model.title == "Desk lamp" && model.enabled && model.chips.isEmpty)
        #expect(model.brightness?.value == 80 && model.brightness?.range == 1...100)
        #expect(model.brightness?.valueText == "80%")
        #expect(model.canSetColor && model.color == "#5000ff")
        #expect(model.white?.range == 2000...6535 && model.white?.step == 50)
        #expect(model.others.isEmpty)
    }

    @Test func aLightShowingAColourOpensOnColourWithNoTemperatureToShow() throws {
        let model = try demo("Desk lamp")
        #expect(!model.opensOnWhite)
        #expect(model.white?.value == nil && model.white?.valueText == "")
    }

    @Test func aColourLightShowingAWhiteOpensOnWhite() throws {
        let lamp = Device.light("a", color: "#fdae66", kelvin: 2222)
        let model = try sheet(.device("a"), in: Snapshot(devices: [lamp]))
        #expect(model.canSetColor && model.opensOnWhite)
        #expect(model.white?.valueText == "2200 K")
    }

    @Test func aWhiteOnlyLightGetsTheTemperatureAloneSnappedToAStep() throws {
        let model = try demo("Ceiling")
        #expect(!model.canSetColor && model.color == nil)
        #expect(model.opensOnWhite)
        #expect(model.white?.value == 2700 && model.white?.valueText == "2700 K")
    }

    @Test func aLightThatOnlyDimsGetsBrightnessAlone() throws {
        let model = try demo("Landing")
        #expect(model.brightness?.value == 60)
        #expect(!model.canSetColor && model.white == nil && model.others.isEmpty)
    }

    @Test func aPlugGetsNoControls() throws {
        let model = try demo("Coffee machine")
        #expect(model.brightness == nil && !model.canSetColor && model.white == nil && model.others.isEmpty)
    }

    @Test func aLightWithEffectsGetsAChoiceAndGradientsAreLeftToThePage() throws {
        let reading = try demo("Reading light")
        guard case .choice(let effect)? = reading.others.first, reading.others.count == 1 else {
            Issue.record("Expected one choice, got \(reading.others)")
            return
        }
        #expect(effect.name == "effect" && effect.label == "Effect" && effect.value == "candle")
        #expect(effect.options.first == "none" && effect.options.contains("candle"))

        #expect(try demo("Shelf strip").others.map(\.id) == ["effect"])
    }

    @Test func anUnreachableLightsControlsAreOff() throws {
        #expect(try demo("Hallway").enabled == false)
    }

    // ---- a room ----

    @Test func aRoomHasAChipPerLightAndEditsTheWholeRoom() throws {
        let snapshot = try Fixtures.snapshot()
        let bedroom = try #require(snapshot.groups.first { $0.name == "Bedroom" })
        let model = try sheet(.group(bedroom.id), in: snapshot)
        #expect(model.title == "Bedroom" && model.ref == .group(bedroom.id))
        #expect(model.chips.map(\.name) == ["Bedside left", "Bedside right", "Reading light"])
        #expect(model.chips.allSatisfy { $0.lit && $0.color != nil })
        #expect(model.brightness?.value == 47)
        #expect(model.canSetColor && model.white?.range == 2000...6535)
        guard case .choice(let effect)? = model.others.first else {
            Issue.record("Expected the room to offer its lights' effects")
            return
        }
        #expect(effect.value == "candle")
    }

    @Test func pickingALightOfARoomEditsThatLightWithItsOwnRanges() throws {
        let wide = Device.light("wide", name: "Wide", brightness: 40, kelvin: 3000)
        var narrow = Device.light("narrow", name: "Narrow", on: false, brightness: 90, kelvin: 2700)
        narrow.capabilities["kelvin"] = Capability(type: "number", min: 2700, max: 4000, unit: "K")
        let snapshot = Snapshot(devices: [wide, narrow], groups: [LightGroup(id: "g", name: "Den", type: "room", deviceIds: ["wide", "narrow"])])
        let room = try #require(Targets.resolve(.group("g"), in: snapshot))
        let member = try #require(Targets.resolve(.device("narrow"), in: snapshot))

        let whole = SheetLayout.sheet(for: room, edited: room)
        #expect(whole.white?.range == 2000...6500)
        #expect(whole.chips.map(\.lit) == [false, true])
        #expect(whole.editedName == "Den")

        let picked = SheetLayout.sheet(for: room, edited: member)
        #expect(picked.title == "Den" && picked.ref == .device("narrow"))
        // The sheet keeps the room's name; its controls are spoken by the light's.
        #expect(picked.editedName == "Narrow")
        #expect(picked.white?.range == 2700...4000)
        #expect(picked.brightness?.value == 90)
        #expect(picked.chips.count == 2)
    }

    @Test func everyLightTogetherIsOfferedOnlyBrightnessColourAndWhite() throws {
        let model = try sheet(.all, in: try Fixtures.snapshot())
        #expect(model.title == "All lights" && model.ref == .all)
        #expect(model.chips.isEmpty && model.others.isEmpty)
        #expect(model.brightness != nil && model.canSetColor && model.white != nil)
    }

    // ---- controls from descriptors ----

    @Test func anyOtherCapabilityGetsAControlFromItsTypeAndUnknownTypesGetNone() throws {
        var fan = Device.plug("fan", name: "Fan", on: true)
        fan.capabilities["speed"] = Capability(type: "number", min: 1, max: 5)
        fan.capabilities["fanMode"] = Capability(type: "enum", values: ["low_noise", "turbo"], assumed: true)
        fan.capabilities["swing"] = Capability(type: "boolean")
        fan.capabilities["dial"] = Capability(type: "knob")
        fan.capabilities["rpm"] = Capability(type: "number", min: 0, max: 900, access: "r")
        fan.state["speed"] = 3
        fan.state["swing"] = true
        let model = try sheet(.device("fan"), in: Snapshot(devices: [fan]))

        #expect(model.others.map(\.id) == ["fanMode", "speed", "swing"])
        guard case .choice(let mode) = model.others[0], case .number(let speed) = model.others[1],
            case .toggle(let swing) = model.others[2]
        else {
            Issue.record("Unexpected controls \(model.others)")
            return
        }
        #expect(mode.label == "Fan mode" && mode.value == nil && mode.assumed)
        #expect(mode.options == ["low_noise", "turbo"])
        #expect(speed.label == "Speed" && speed.value == 3 && speed.range == 1...5 && speed.valueText == "3")
        #expect(swing.label == "Swing" && swing.value)
    }

    @Test func aValueTheDeviceCannotReportIsMarked() throws {
        var lamp = Device.light("a", color: "#ff0000", kelvin: 3000)
        lamp.capabilities["brightness"]?.assumed = true
        lamp.capabilities["color"]?.assumed = true
        let model = try sheet(.device("a"), in: Snapshot(devices: [lamp]))
        #expect(model.brightness?.assumed == true && model.colorAssumed)
        #expect(model.white?.assumed == false)
    }

    @Test func aTemperatureAtTheTopOfTheRangeStaysThere() throws {
        var lamp = Device.light("a", kelvin: 6535)
        lamp.capabilities["kelvin"] = Capability(type: "number", min: 2000, max: 6535, unit: "K")
        #expect(try sheet(.device("a"), in: Snapshot(devices: [lamp])).white?.valueText == "6535 K")
    }

    @Test func wordsAreShownAsAPersonWritesThem() {
        #expect(Words.capitalised("none") == "None")
        #expect(Words.capitalised("slow_fade") == "Slow fade")
        #expect(SheetLayout.label(for: "kelvin") == "Temperature")
        #expect(SheetLayout.label(for: "fanMode") == "Fan mode")
    }
}
