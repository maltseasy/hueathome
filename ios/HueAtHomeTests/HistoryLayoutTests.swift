import Foundation
import Testing
@testable import HueAtHome

/// What the history of a light says (`History` in web/LightSheet.jsx).
struct HistoryLayoutTests {
    private func entry(_ what: String, by: String? = nil, _ set: Values? = nil, error: String? = nil) -> HistoryEntry {
        HistoryEntry(at: "2026-12-11T10:15:30.000Z", device: "d", what: what, by: by, set: set, error: error)
    }

    // ---- what a step set ----

    @Test func aStepIsSaidInAFewWordsInTheOrderOfTheKeys() {
        #expect(HistoryLayout.said(["on": true]) == "On")
        #expect(HistoryLayout.said(["on": false]) == "Off")
        #expect(HistoryLayout.said(["on": true, "brightness": 80]) == "On, 80%")
        #expect(HistoryLayout.said(["kelvin": 2700], locale: Locale(identifier: "en_GB")) == "2,700 K")
        #expect(HistoryLayout.said(["color": "#ff0000"]) == "colour")
        #expect(HistoryLayout.said(["effect": "none"]) == "no effect")
        #expect(HistoryLayout.said(["effect": "slow_fade"]) == "Slow fade")
        #expect(HistoryLayout.said(["segments": ["#ff0000", "#00ff00"]]) == "segment colours")
        #expect(HistoryLayout.said(["speed": 30]) == "speed 30")
        #expect(HistoryLayout.said(["occupied": true]) == "Someone there")
        #expect(HistoryLayout.said(["occupied": false]) == "No one there")
        #expect(HistoryLayout.said(["occupied": .null]) == "No one there")
        #expect(HistoryLayout.said(["on": true, "brightness": 40, "color": "#00ff00", "speed": 5]) == "On, 40%, colour, speed 5")
    }

    @Test func whatADoorSawIsSaidAsADoors() {
        #expect(HistoryLayout.said(["occupied": true], door: true) == "Opened")
        #expect(HistoryLayout.said(["occupied": false], door: true) == "Closed")
        // Only the door itself can say it: nobody changed it elsewhere.
        #expect(HistoryLayout.told(entry("changed", ["occupied": true]), of: .door("d")) == "Opened")
        #expect(HistoryLayout.told(entry("changed", ["occupied": false]), of: .door("d")) == "Closed")
        #expect(HistoryLayout.told(entry("changed", ["occupied": true]), of: .sensor("s")) == "Someone there")
    }

    @Test func aWhiteSaysItsWarmthAndNotItsColour() {
        #expect(HistoryLayout.said(["kelvin": 3000, "color": "#ffd9a8"], locale: Locale(identifier: "en_GB")) == "3,000 K")
    }

    @Test func aHumidifiersStepSaysItsModeLevelAndTank() {
        #expect(HistoryLayout.said(["mode": "sleep"]) == "Sleep")
        #expect(HistoryLayout.said(["mode": "turbo"]) == "turbo")
        #expect(HistoryLayout.said(["targetHumidity": 50]) == "to 50%")
        #expect(HistoryLayout.said(["mist": 3]) == "mist 3")
        #expect(HistoryLayout.said(["tankEmpty": true]) == "Tank empty")
        #expect(HistoryLayout.said(["tankEmpty": false]) == "Tank filled")
        #expect(HistoryLayout.said(["on": true, "mode": "auto", "targetHumidity": 55]) == "On, Auto, to 55%")
        #expect(HistoryLayout.said(["mode": "manual", "mist": 4]) == "Manual, mist 4")
        #expect(HistoryLayout.told(entry("changed", ["tankEmpty": true])) == "Tank empty, changed elsewhere")
        #expect(HistoryLayout.told(entry("command", by: "page", ["mist": 2])) == "Mist 2 from the page")
    }

    @Test func aStepThatSetNothingSaidIsJustChanged() {
        #expect(HistoryLayout.said(nil) == "Changed")
        #expect(HistoryLayout.said([:]) == "Changed")
        #expect(HistoryLayout.said(["something": "else"]) == "Changed")
    }

    // ---- who did it ----

    @Test func aCommandSaysWhoSentIt() {
        #expect(HistoryLayout.told(entry("command", by: "page", ["on": true])) == "On from the page")
        #expect(HistoryLayout.told(entry("command", by: "iPhone app", ["brightness": 50])) == "50% from the iPhone app")
        #expect(HistoryLayout.told(entry("command", by: "API", ["on": false])) == "Off by the API")
    }

    @Test func aRuleSaysItselfInItsOwnWords() {
        #expect(HistoryLayout.told(entry("command", by: "presence in Bedroom", ["on": true])) == "On by presence in Bedroom")
        #expect(HistoryLayout.told(entry("command", by: "automation \"Wake up\"", ["on": true, "brightness": 20]))
            == "On, 20% by automation \"Wake up\"")
    }

    @Test func aCommandThatFailedSaysSo() {
        #expect(HistoryLayout.told(entry("command", by: "page", ["on": true], error: "Desk lamp did not answer")) == "On from the page: failed")
    }

    @Test func whatHappenedByItselfIsSaidAsSuch() {
        #expect(HistoryLayout.told(entry("away")) == "Stopped answering")
        #expect(HistoryLayout.told(entry("back")) == "Answering again")
        #expect(HistoryLayout.told(entry("changed", ["on": true])) == "On, changed elsewhere")
    }

    @Test func aColourIsShownBesideAStepThatSetOneAndNotBesideAWhite() {
        #expect(HistoryLayout.swatch(entry("command", by: "page", ["color": "#ff0000"])) == "#ff0000")
        #expect(HistoryLayout.swatch(entry("command", by: "page", ["color": "#ffd9a8", "kelvin": 3000])) == nil)
        #expect(HistoryLayout.swatch(entry("command", by: "page", ["on": true])) == nil)
    }

    /// The panel shows the latest of what was fetched; the notice over it looks through all of it.
    @Test func thePanelShowsTheLatestEight() {
        let entries = (0..<20).map { HistoryEntry(at: "2026-12-11T10:\(59 - $0):00.000Z", device: "a", what: "back") }
        #expect(HistoryLayout.rows(entries, of: .light("a"), parts: []).map(\.entry) == Array(entries.prefix(8)))
    }

    /// A part's rows start with its name, by what it does not share with the lamp's other parts.
    @Test func aPartsRowsStartWithItsNameWhateverItsLampIsCalledNow() {
        let lamp = Device.light("lamp", name: "Govee ripple lamp")
        let parts = [
            Device.part("p1", of: "lamp", name: "Floor lamp ripple"), .part("p2", of: "lamp", name: "Floor lamp ring"),
            .part("p3", of: "lamp", name: "Floor lamp lower light"),
        ]
        let entries = [
            HistoryEntry(at: "2026-12-11T10:15:30.000Z", device: "p2", what: "command", by: "page", set: ["on": false]),
            HistoryEntry(at: "2026-12-11T10:15:20.000Z", device: "p3", what: "away"),
            HistoryEntry(at: "2026-12-11T10:15:10.000Z", device: "lamp", what: "back"),
        ]
        #expect(
            HistoryLayout.rows(entries, of: lamp, parts: parts).map(\.words)
                == ["Ring: Off from the page", "Lower light: Stopped answering", "Answering again"])
    }

    // ---- when ----

    @Test func aTimeIsTheClockTodayYesterdayAndThenTheDate() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try #require(TimeZone(identifier: "UTC"))
        let uk = Locale(identifier: "en_GB")
        let now = try #require(Moments.parse("2026-12-11T18:00:00.000Z"))
        func when(_ at: String) -> String { HistoryLayout.when(at, now: now, calendar: calendar, locale: uk) }
        #expect(when("2026-12-11T09:05:00.000Z") == "09:05")
        #expect(when("2026-12-11T00:00:00.000Z") == "00:00")
        #expect(when("2026-12-10T23:59:00.000Z") == "Yesterday 23:59")
        #expect(when("2026-12-08T09:05:00.000Z") == "8 Dec 09:05")
        #expect(when("not a time") == "")
    }

    // ---- the whole home's ----

    @Test func recentActivityNamesEachDeviceAndLeavesOutAPartsComingAndGoing() {
        let snapshot = Snapshot(devices: [.light("lamp", name: "Floor lamp"), .part("p", of: "lamp", name: "Floor lamp ring")])
        let entries = [("p", "away"), ("lamp", "away"), ("p", "on"), ("gone", "back")].map {
            HistoryEntry(at: "2026-12-11T10:00:00.000Z", device: $0.0, what: $0.1)
        }
        let list = HistoryLayout.activity(entries, rows: HistoryLayout.recent, in: snapshot)
        #expect(list.rows.map(\.name) == ["Floor lamp", "Floor lamp ring", "A removed device"])
        #expect(list.rows.map(\.entry.what) == ["away", "on", "back"])
        #expect(!list.more)
    }

    @Test func showMoreIsOfferedOnlyWhileThereMayBeOlderThings() {
        let snapshot = Snapshot(devices: [.light("a")])
        func list(_ count: Int, rows: Int) -> (rows: Int, more: Bool) {
            let entries = (0..<count).map { HistoryEntry(at: "\($0)", device: "a", what: "back") }
            let list = HistoryLayout.activity(entries, rows: rows, in: snapshot)
            return (list.rows.count, list.more)
        }
        #expect(list(10, rows: 10) == (10, false))
        #expect(list(11, rows: 10) == (10, true))
        // As many as were asked for: there may be older ones.
        #expect(list(40, rows: 10) == (10, true))
        #expect(list(200, rows: 50) == (50, false))
    }
}
