import Foundation
import Testing
@testable import HueAtHome

/// The words of the Automations tab and what a new automation sends (web/Automations.jsx).
struct AutomationsLayoutTests {
    // ---- the words ----

    @Test func aSpanIsInMinutesAndThenHours() {
        #expect(AutomationsLayout.span(minutes: 5) == "5 min")
        #expect(AutomationsLayout.span(minutes: 60) == "1 hour")
        #expect(AutomationsLayout.span(minutes: 120) == "2 hours")
        #expect(AutomationsLayout.span(minutes: 90) == "1.5 hours")
        #expect(AutomationsLayout.waitLabel(nil) == "Never" && AutomationsLayout.waitLabel(15) == "15 min")
        #expect(AutomationsLayout.fadeLabel(0) == "Instant" && AutomationsLayout.fadeLabel(30) == "30 min")
    }

    @Test func aTimeSaysWhichDaysOnlyWhenItIsNotEveryDay() {
        let every = Automation.When(time: "07:00", days: nil)
        #expect(AutomationsLayout.whenText(every) == "07:00")
        #expect(AutomationsLayout.whenText(Automation.When(time: "07:00", days: AutomationsLayout.days)) == "07:00")
        #expect(AutomationsLayout.whenText(Automation.When(time: "07:00", days: ["mon", "tue"])) == "07:00 on mon, tue")
    }

    @Test func aOneOffSaysOnceAndOneForSomethingTheServerNoLongerDoesSaysSo() {
        #expect(AutomationsLayout.whenText(Automation.When(at: "2026-12-14T07:00:00.000Z")).hasPrefix("Once at "))
        #expect(AutomationsLayout.whenText(Automation.When()) == "No longer runs")
    }

    @Test func theNextRunIsNamedOnlyWhileThereIsOne() {
        #expect(AutomationsLayout.nextText("2026-12-14T07:00:00.000Z")?.hasPrefix("Next: ") == true)
        #expect(AutomationsLayout.nextText(nil) == nil && AutomationsLayout.nextText("") == nil)
    }

    @Test func aRoomsPresenceRuleIsPutInWords() {
        let none = "Nothing happens when someone comes or goes"
        #expect(AutomationsLayout.presenceText(nil) == none)
        #expect(AutomationsLayout.presenceText(Presence()) == none)
        #expect(AutomationsLayout.presenceText(Presence(on: true)) == "On when someone comes in")
        #expect(
            AutomationsLayout.presenceText(Presence(on: true, from: "22:00", to: "06:00", offAfterMs: 300_000))
                == "On when someone comes in between 22:00 and 06:00, off after no one for 5 min")
        #expect(AutomationsLayout.presenceText(Presence(offAfterMs: 3_600_000)) == "off after no one for 1 hour")
        #expect(AutomationsLayout.presenceText(Presence(on: true, from: "22:00")) == "On when someone comes in")
    }

    @Test func aTimeOfDayRoundTripsThroughTheWheel() {
        for time in ["00:00", "07:05", "12:30", "23:59"] {
            #expect(AutomationsLayout.clock(AutomationsLayout.date(clock: time)) == time)
        }
        #expect(AutomationsLayout.clock(AutomationsLayout.date(clock: nil)) == "07:00")
    }

    // ---- the form ----

    private let places = [
        AutomationForm.Place(value: "group:all", label: "All lights"),
        AutomationForm.Place(value: "group:r", label: "Bedroom"),
        AutomationForm.Place(value: "device:d", label: "Desk lamp"),
    ]

    private func fields(_ body: JSONValue?) throws -> [String: JSONValue] {
        guard case .object(let fields)? = body else { throw Failure("no body") }
        return fields
    }

    private struct Failure: Error { init(_ text: String) {} }

    @Test func aNewAutomationIsNamedAfterWhatItDoesUnlessANameIsTyped() {
        var form = AutomationForm()
        #expect(form.suggestedName(places) == "All lights on at 07:00")
        form.target = "group:r"
        form.on = false
        form.timer = true
        form.minutes = 60
        #expect(form.suggestedName(places) == "Bedroom off in 1 hour")
    }

    @Test func aTimeEveryDaySendsNoDays() throws {
        let body = try fields(AutomationForm().body(places))
        #expect(body["name"] == "All lights on at 07:00")
        #expect(body["when"] == .object(["time": "07:00"]))
        #expect(body["actions"] == .array([.object(["group": "all", "set": .object(["on": true, "brightness": 100])])]))
    }

    @Test func someDaysAreSentInTheOrderOfTheWeek() throws {
        var form = AutomationForm()
        form.days = ["sun", "mon", "wed"]
        form.time = "22:30"
        #expect(try fields(form.body(places))["when"] == .object(["time": "22:30", "days": ["mon", "wed", "sun"]]))
    }

    @Test func aTimerSendsItsLengthInMilliseconds() throws {
        var form = AutomationForm()
        form.timer = true
        form.minutes = 15
        form.days = []
        #expect(try fields(form.body(places))["when"] == .object(["inMs": 900_000]))
        #expect(form.canSave(places))
    }

    @Test func switchingOffSendsNoBrightnessAndAFadeSendsItsLength() throws {
        var form = AutomationForm()
        form.on = false
        form.target = "device:d"
        form.fade = 5
        form.brightness = 40
        let actions = try fields(form.body(places))["actions"]
        #expect(actions == .array([.object(["device": "d", "set": .object(["on": false, "transitionMs": 300_000])])]))
    }

    @Test func aTypedNameWinsAndIsTrimmedAndCutToTheServersLimit() throws {
        var form = AutomationForm()
        let typed = "Wake the house up gently every morning"
        form.name = "  \(typed)  "
        let sent = try fields(form.body(places))["name"]
        #expect(sent == .string(String(typed.prefix(NameField.longest))))
        #expect(NameField.longest == 32 && typed.count > 32)
        form.name = "   "
        #expect(try fields(form.body(places))["name"] == "All lights on at 07:00")
    }

    @Test func aNameIsCutToTheServersLimitCountedInCodePointsNotInCharacters() throws {
        let flag = "\u{1F1EC}\u{1F1E7}"  // one character, two code points
        let heart = "\u{2764}\u{FE0F}"  // one character, two code points
        let family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}\u{200D}\u{1F466}"  // one character, seven
        func points(_ name: String) -> Int { name.unicodeScalars.count }
        // 32 flags are 32 characters but 64 code points, which the server refuses.
        #expect(NameField.limited(String(repeating: flag, count: 32)) == String(repeating: flag, count: 16))
        #expect(NameField.limited(String(repeating: "a", count: 31) + heart) == String(repeating: "a", count: 31))
        // A character is kept whole or not at all.
        #expect(NameField.limited(String(repeating: family, count: 5)) == String(repeating: family, count: 4))
        #expect(points(NameField.limited(String(repeating: family, count: 5))) <= NameField.longest)
        #expect(NameField.limited("Reading light") == "Reading light")
        var form = AutomationForm()
        form.name = String(repeating: flag, count: 32)
        #expect(try fields(form.body(places))["name"] == .string(String(repeating: flag, count: 16)))
    }

    @Test func nothingIsSavedWithoutADayOrForALightThatWasRemoved() {
        var form = AutomationForm()
        form.days = []
        #expect(!form.canSave(places))
        var gone = AutomationForm()
        gone.target = "device:removed"
        #expect(!gone.canSave(places) && gone.body(places) == nil)
    }

    @Test func theChoicesAreAllLightsTheRoomsWithSomethingInThemAndEachLightInTheServersOrder() {
        let snapshot = Snapshot(
            devices: [.light("b", name: "Bedside"), .light("a", name: "Desk"), .sensor("s"), .part("p", of: "a", name: "Desk part")],
            groups: [.room("full", "Office", ["a"]), .room("empty", "Garage", []), .room("other", "Bedroom", ["b"])])
        #expect(AutomationForm.places(snapshot).map(\.label) == ["All lights", "Office", "Bedroom"])
        #expect(AutomationForm.places(snapshot).map(\.value) == ["group:all", "group:full", "group:other"])
        #expect(AutomationForm.lights(snapshot).map(\.label) == ["Bedside", "Desk"])
    }
}
