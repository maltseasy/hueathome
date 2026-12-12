import Foundation
import Testing
@testable import HueAtHome

/// The cases of test/support/merge-cases.js, which the server's and the page's merge both pass.
struct ChangeRulesTests {
    private let red: JSONValue = "#ff0000"

    @Test func theNewerValueOfAKeyWins() {
        #expect(ChangeRules.merge(["brightness": 20], ["brightness": 80]) == ["brightness": 80])
    }

    @Test func keysOnlyTheOlderOneNamesAreKept() {
        #expect(ChangeRules.merge(["on": true, "brightness": 20], ["brightness": 80]) == ["on": true, "brightness": 80])
    }

    @Test func aNewerColourSourceDropsTheOlderOne() {
        #expect(ChangeRules.merge(["on": true, "kelvin": 2700], ["color": red]) == ["on": true, "color": red])
        #expect(ChangeRules.merge(["color": red, "brightness": 50], ["kelvin": 3000]) == ["brightness": 50, "kelvin": 3000])
        #expect(ChangeRules.merge(["kelvin": 3000, "effect": "candle"], ["color": "#00ff00"]) == ["color": "#00ff00"])
    }

    @Test func aChangeWithoutAColourSourceKeepsTheOlderOne() {
        #expect(ChangeRules.merge(["color": red], ["brightness": 50]) == ["color": red, "brightness": 50])
    }

    @Test func aRingsSegmentsAreAColourSourceToo() {
        let segments: JSONValue = .array(["#ff0000", "#00ff00"])
        #expect(ChangeRules.merge(["on": true, "color": red], ["segments": segments]) == ["on": true, "segments": segments])
        #expect(ChangeRules.merge(["segments": segments, "brightness": 50], ["color": red]) == ["brightness": 50, "color": red])
        #expect(ChangeRules.merge(["segments": segments], ["brightness": 50]) == ["segments": segments, "brightness": 50])
    }

    @Test func endingAnEffectIsNotAColourSource() {
        #expect(ChangeRules.merge(["color": red], ["effect": "none"]) == ["color": red, "effect": "none"])
    }

    @Test func transitionMsIsTheNewerOneOrAbsent() {
        #expect(ChangeRules.merge(["brightness": 20, "transitionMs": 2000], ["brightness": 80]) == ["brightness": 80])
        #expect(
            ChangeRules.merge(["brightness": 20, "transitionMs": 2000], ["on": false, "transitionMs": 500])
                == ["brightness": 20, "on": false, "transitionMs": 500])
    }

    // ---- "on" is never implied ----

    @Test func aChangeToSomethingThatIsOffSwitchesItOnToo() {
        #expect(ChangeRules.withPower(["brightness": 40], isOn: false) == ["on": true, "brightness": 40])
    }

    @Test func aChangeToSomethingThatIsOnIsSentAsItIs() {
        #expect(ChangeRules.withPower(["brightness": 40], isOn: true) == ["brightness": 40])
    }

    @Test func switchingOffIsNeverTurnedIntoSwitchingOn() {
        #expect(ChangeRules.withPower(["on": false], isOn: false) == ["on": false])
    }

    // ---- whether a change sent as it is would do anything ----

    private func room(_ devices: Device...) throws -> ResolvedTarget {
        let group = LightGroup(id: "g", name: "Den", type: "room", deviceIds: devices.map(\.id))
        return try #require(Targets.resolve(.group("g"), in: Snapshot(devices: devices, groups: [group])))
    }

    @Test func aLightTakesAChangeWhileItIsOn() throws {
        let lit = try #require(Targets.resolve(.device("a"), in: Snapshot(devices: [.light("a")])))
        let dark = try #require(Targets.resolve(.device("a"), in: Snapshot(devices: [.light("a", on: false)])))
        #expect(ChangeRules.reaches(["brightness": 40], lit))
        #expect(!ChangeRules.reaches(["brightness": 40], dark))
    }

    @Test func aRoomTakesAChangeWhenALitMemberCanTakeIt() throws {
        let den = try room(.light("lamp"), .light("other", on: false))
        #expect(ChangeRules.reaches(["brightness": 40], den))
    }

    @Test func aRoomLitOnlyByAPlugDoesNotTakeABrightness() throws {
        let den = try room(.light("lamp", on: false), .plug("plug", on: true))
        #expect(den.lit)
        #expect(!ChangeRules.reaches(["brightness": 40], den))
    }

    @Test func aRoomWhoseLitLightsCannotShowAColourDoesNotTakeOne() throws {
        let den = try room(.light("white"), .light("colour", on: false, color: "#ff0000"))
        #expect(!ChangeRules.reaches(["color": "#00ff00"], den))
        #expect(ChangeRules.reaches(["brightness": 40], den))
    }

    /// A brightness for a room whose humidifier alone is on switches its lights on, and only them.
    @Test func aRoomLitOnlyByItsHumidifierTakesNoBrightnessAndIsSwitchedOn() throws {
        let den = try room(.light("lamp", on: false), .humidifier("h"))
        #expect(!den.lit && !ChangeRules.reaches(["brightness": 40], den))
        #expect(ChangeRules.withPower(["brightness": 40], isOn: false) == ["brightness": 40, "on": true])
    }

    @Test func aChangeToAHumidifierThatIsOffSwitchesItOnAndOneThatSaysOnGoesAsItIs() {
        #expect(ChangeRules.withPower(["mode": "sleep"], isOn: false) == ["mode": "sleep", "on": true])
        #expect(ChangeRules.withPower(["on": false], isOn: true) == ["on": false])
        #expect(ChangeRules.withPower(["mist": 2], isOn: true) == ["mist": 2])
    }

    @Test func anUnreachableLightThatReportsOnDoesNotCount() throws {
        let den = try room(.light("gone", reachable: false), .light("off", on: false))
        #expect(!ChangeRules.reaches(["brightness": 40], den))
    }
}
