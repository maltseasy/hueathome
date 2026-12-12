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
        #expect(Humidifier.shown([:]) == "auto")
        #expect(Humidifier.shown(["mode": .null]) == "auto")
        #expect(Humidifier.shown(["mode": "manual"]) == "manual")
    }

    /// What a level sets is what the server takes in that mode: a mist sent in Auto is refused.
    @Test func manualSetsTheMistAndAutoAndSleepTheHumidityToKeep() {
        let mist = Humidifier.level(mode: "manual", state: ["mist": 3, "targetHumidity": 50])
        #expect(mist.key == "mist" && mist.range == 1...6 && mist.value == 3)
        #expect(mist.text == "Mist · 3 of 6" && mist.hint(5) == "5 of 6")
        let auto = Humidifier.level(mode: "auto", state: ["mist": 3, "targetHumidity": 50])
        #expect(auto.key == "targetHumidity" && auto.range == 30...90 && auto.value == 50)
        #expect(auto.text == "Keep the room at · 50%" && auto.hint(65) == "65%")
        let sleep = Humidifier.level(mode: "sleep", state: [:])
        #expect(sleep.key == "targetHumidity" && sleep.value == nil && sleep.text == "Keep the room at · 30%")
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
