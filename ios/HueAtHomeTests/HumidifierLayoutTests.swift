import Foundation
import Testing
@testable import HueAtHome

/// What a humidifier says on its tile and offers in its panel (web/Humidifier.jsx).
struct HumidifierLayoutTests {
    @Test func itsTileSaysTheHumidityAndWhatItIsDoingAboutIt() {
        #expect(HumidifierLayout.doing(.humidifier("h")) == "41% · Auto to 50%")
        #expect(HumidifierLayout.doing(.humidifier("h", mode: "sleep", targetHumidity: 55)) == "41% · Sleep to 55%")
        #expect(HumidifierLayout.doing(.humidifier("h", mode: "manual", mist: 2)) == "41% · Mist 2")
        #expect(HumidifierLayout.doing(.humidifier("h", on: false)) == "Humidity 41%")
        #expect(HumidifierLayout.doing(.humidifier("h", humidity: 40.5)) == "40.5% · Auto to 50%")
    }

    @Test func anEmptyTankIsAskedForWaterFirstAndAnOffOneWithNoReadingIsJustOff() {
        #expect(HumidifierLayout.doing(.humidifier("h", tankEmpty: true)) == "Add water · 41%")
        var silent = Device.humidifier("h", on: false)
        silent.state["humidity"] = nil
        #expect(HumidifierLayout.doing(silent) == "Off")
    }

    @Test func aModeItDoesNotKnowIsTakenForAuto() {
        var odd = Device.humidifier("h")
        odd.state["mode"] = "turbo"
        #expect(HumidifierLayout.doing(odd) == "41% · Auto to 50%")
        odd.state["mode"] = nil
        #expect(HumidifierModel(odd).mode == "auto")
    }

    @Test func manualTakesMistAndTheOtherModesTheHumidityToKeep() {
        let manual = HumidifierLayout.level(mode: "manual", mist: 3, targetHumidity: 50)
        #expect(manual.key == "mist" && manual.label == "Mist" && manual.range == 1...6 && manual.text == "3 of 6")
        for mode in ["auto", "sleep"] {
            let level = HumidifierLayout.level(mode: mode, mist: 3, targetHumidity: 50)
            #expect(level.key == "targetHumidity" && level.label == "Keep the room at" && level.range == 30...90)
            #expect(level.text == "50%")
        }
        #expect(HumidifierLayout.level(mode: "auto", mist: nil, targetHumidity: nil).text == nil)
    }

    @Test func itsPanelHoldsTheHumidityTheTankAndTheModesLevel() {
        let model = HumidifierModel(.humidifier("h", name: "Humidifier", mode: "manual", mist: 4, tankEmpty: true))
        #expect(model.ref == .device("h") && model.subject == "Humidifier" && model.humidity == "41%")
        #expect(model.tankEmpty && model.mode == "manual" && model.level.value == 4)
        #expect(HumidifierModel.tankSentence == "The tank is empty. It starts again once it is filled.")
        #expect(HumidifierLayout.modes.map(\.label) == ["Manual", "Auto", "Sleep"])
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
}
