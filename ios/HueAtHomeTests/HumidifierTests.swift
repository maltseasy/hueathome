import Foundation
import Testing
@testable import HueAtHome

/// A humidifier as the page has it (web/Humidifier.jsx) and as the server reports one (src/drivers/dreo.js).
struct HumidifierTests {
    // ---- what it is doing ----

    @Test func itSaysTheHumidityAndWhatItsModeDoes() {
        #expect(Humidifier.doing(.humidifier("h")) == "44% · Auto to 50%")
        #expect(Humidifier.doing(.humidifier("h", mode: "sleep", targetHumidity: 55)) == "44% · Sleep to 55%")
        #expect(Humidifier.doing(.humidifier("h", mode: "manual")) == "44% · Mist 3")
        #expect(Humidifier.doing(.humidifier("h", mode: "manual", humidity: nil)) == "Mist 3")
        #expect(Humidifier.doing(.humidifier("h", humidity: 44.5)) == "44.5% · Auto to 50%")
        // A mode it does not say, or one this app does not know, is Auto, as the page has it.
        #expect(Humidifier.doing(.humidifier("h", mode: nil)) == "44% · Auto to 50%")
        #expect(Humidifier.doing(.humidifier("h", mode: "turbo")) == "44% · Auto to 50%")
    }

    @Test func offItSaysOnlyTheHumidityAndAnEmptyTankComesFirst() {
        #expect(Humidifier.doing(.humidifier("h", on: false)) == "Humidity 44%")
        #expect(Humidifier.doing(.humidifier("h", on: false, humidity: nil)) == "Off")
        #expect(Humidifier.doing(.humidifier("h", tankEmpty: true)) == "Add water · 44%")
        #expect(Humidifier.doing(.humidifier("h", on: false, humidity: nil, tankEmpty: true)) == "Add water")
    }

    @Test func onWithAnEmptyTankItsTileAsksForWaterAndDoesNotGlow() {
        let dry = HomeLayout.tile(.humidifier("h", tankEmpty: true))
        #expect(dry.isOn && dry.levelText == "Add water" && dry.about == "Humidity 44%" && !dry.glow.isLit)
        #expect(HomeLayout.tile(.humidifier("h", humidity: nil, tankEmpty: true)).about == "Dreo DR-HHM001S")
        // Off, its level says so and the line under its name asks for the water.
        let off = HomeLayout.tile(.humidifier("h", on: false, tankEmpty: true))
        #expect(off.levelText == "Off" && off.about == "Add water · 44%")
        let filled = HomeLayout.tile(.humidifier("h"))
        #expect(filled.levelText == "On" && filled.about == "44% · Auto to 50%" && filled.glow.solid == Glow.mist)
    }

    @Test func aMissingLevelLeavesTheModesName() {
        var device = Device.humidifier("h", humidity: nil)
        device.state["targetHumidity"] = nil
        #expect(Humidifier.doing(device) == "Auto")
        device.state["mode"] = "manual"
        device.state["mist"] = nil
        #expect(Humidifier.doing(device) == "Manual")
    }

    // ---- its modes and levels ----

    @Test func theModesAreManualAutoAndSleepAndANewOneIsShownAsAuto() {
        #expect(Humidifier.modes.map(\.label) == ["Manual", "Auto", "Sleep"])
        #expect(Humidifier.modes.map(\.value) == ["manual", "auto", "sleep"])
        #expect(Humidifier.label("sleep") == "Sleep")
        #expect(Humidifier.label(nil) == "Auto" && Humidifier.label("turbo") == "Auto")
        #expect(Humidifier.name(of: "manual") == "Manual" && Humidifier.name(of: "turbo") == nil && Humidifier.name(of: nil) == nil)
        #expect(Humidifier.shown([:]) == "auto")
        #expect(Humidifier.shown(["mode": .null]) == "auto")
        #expect(Humidifier.shown(["mode": "manual"]) == "manual")
    }

    /// What a level sets is what the server takes in that mode: a mist sent in Auto is refused.
    @Test func manualSetsTheMistAndAutoAndSleepTheHumidityToKeep() {
        let mist = Humidifier.level(mode: "manual", mist: 3, targetHumidity: 50)
        #expect(mist.key == "mist" && mist.label == "Mist" && mist.range == 1...6 && mist.value == 3)
        #expect(mist.shown == "3 of 6" && mist.hint(5) == "5 of 6")
        for mode in ["auto", "sleep"] {
            let level = Humidifier.level(mode: mode, mist: 3, targetHumidity: 50)
            #expect(level.key == "targetHumidity" && level.label == "Keep the room at" && level.range == 30...90)
            #expect(level.value == 50 && level.shown == "50%" && level.hint(65) == "65%")
        }
        // Without a value its slider starts at its lowest, and says so (`Level` in web/controls.jsx).
        let none = Humidifier.level(mode: "sleep", mist: nil, targetHumidity: nil)
        #expect(none.value == nil && none.shown == "30%")
    }

    // ---- its panel ----

    @Test func itsPanelHoldsTheHumidityTheTankAndTheModesLevel() {
        let model = HumidifierModel(.humidifier("h", name: "Humidifier", mode: "manual", tankEmpty: true))
        #expect(model.ref == .device("h") && model.subject == "Humidifier" && model.humidity == "44%")
        #expect(model.tankEmpty && model.mode == "manual" && model.level.key == "mist" && model.level.value == 3)
        #expect(HumidifierModel(.humidifier("h", mode: nil)).mode == "auto")
        #expect(HumidifierModel(.humidifier("h", humidity: 44.5)).humidity == "44.5%")
        #expect(HumidifierModel(.humidifier("h", humidity: nil)).humidity == "–%")
        #expect(HumidifierModel.tankTitle == "The tank is empty." && HumidifierModel.tankDetail == "It starts again once it is filled.")
    }

    @Test func aSheetForOneOffersItsPanelAndNoRemoveAndAnAbsentOneOffersNone() throws {
        let snapshot = Snapshot(devices: [.humidifier("h"), .humidifier("gone", reachable: false)])
        let sheet = SheetLayout.sheet(for: try #require(Targets.resolve(.device("h"), in: snapshot)), in: snapshot)
        #expect(sheet.humidifier?.mode == "auto" && sheet.controls.isEmpty)
        #expect(sheet.removal == nil)
        let away = SheetLayout.sheet(for: try #require(Targets.resolve(.device("gone"), in: snapshot)), in: snapshot)
        #expect(away.humidifier == nil)
    }

    @Test func aChangeToOneThatIsOffSwitchesItOnToo() throws {
        func sent(_ device: Device) throws -> Change {
            let target = try #require(Targets.resolve(.device("h"), in: Snapshot(devices: [device])))
            let change: Change = ["mode": .string("sleep")]
            return ChangeRules.withPower(change, isOn: ChangeRules.reaches(change, target))
        }
        #expect(try sent(.humidifier("h", on: false)) == ["mode": "sleep", "on": true])
        #expect(try sent(.humidifier("h", on: true)) == ["mode": "sleep"])
    }

    // ---- as the server sends it ----

    @Test func theDemosHumidifierDecodesWithItsModeTargetMistAndTank() throws {
        let snapshot = try Fixtures.snapshot()
        let humidifier = try #require(snapshot.devices.first { $0.name == "Bedroom humidifier" })
        #expect(humidifier.isHumidifier && !humidifier.isLight && !humidifier.isSensor && humidifier.isLit)
        let state = humidifier.state
        #expect(state.mode == "auto" && state.targetHumidity == 50 && state.mist == 3)
        #expect(state.humidity == 44 && !state.tankEmpty)
        #expect(humidifier.capabilities["mode"]?.values == ["manual", "auto", "sleep"])
        #expect(humidifier.capabilities["mist"]?.max == 6)
        #expect(!humidifier.capabilities["humidity"].isWritable && !humidifier.capabilities["tankEmpty"].isWritable)
        let none: Values = ["mode": .null], empty: Values = ["tankEmpty": true]
        #expect(none.mode == nil && empty.tankEmpty)
    }
}
