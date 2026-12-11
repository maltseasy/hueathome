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
        #expect(ChangeRules.merge(["kelvin": 3000, "gradientStyle": "blend"], ["color": "#00ff00"]) == ["color": "#00ff00"])
    }

    @Test func aNewerGradientDropsTheOlderColourEffectAndGradientStyle() {
        let gradient: JSONValue = .array(["#ff0000", "#0000ff"])
        let older: Change = ["color": red, "effect": "candle", "gradientStyle": "mirror"]
        #expect(ChangeRules.merge(older, ["gradient": gradient]) == ["gradient": gradient])
    }

    @Test func aChangeWithoutAColourSourceKeepsTheOlderOne() {
        #expect(ChangeRules.merge(["color": red], ["brightness": 50]) == ["color": red, "brightness": 50])
    }

    @Test func endingAnEffectOrALoopIsNotAColourSource() {
        #expect(ChangeRules.merge(["color": red], ["effect": "none"]) == ["color": red, "effect": "none"])
        #expect(ChangeRules.merge(["color": red], ["loop": .null]) == ["color": red, "loop": .null])
    }

    @Test func startingAnEffectDropsARunningLoop() {
        let loop: JSONValue = .object(["colors": .array([])])
        #expect(ChangeRules.merge(["loop": loop], ["effect": "candle"]) == ["effect": "candle"])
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

    @Test func anUnreachableLightThatReportsOnDoesNotCount() throws {
        let den = try room(.light("gone", reachable: false), .light("off", on: false))
        #expect(!ChangeRules.reaches(["brightness": 40], den))
    }
}
