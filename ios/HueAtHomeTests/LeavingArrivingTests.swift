import Foundation
import Testing
@testable import HueAtHome

/// The block "Coming and going", what the phone still needs, and what a location automation sends. The places and
/// the server in these tests are made up.
struct LeavingArrivingTests {
    private var utc: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }
    private let british = Locale(identifier: "en_GB")
    private let now = Moments.parse("2026-12-16T20:00:00.000Z")!
    private let place = HomeFence(latitude: 10, longitude: 20, radius: 250)!

    private func rule(_ kind: Crossing, _ id: String, enabled: Bool = true, ran: String? = nil, on: Bool? = nil) -> Automation {
        Automation(
            id: id, name: LeavingArrivingLayout.name(kind), enabled: enabled, when: .init(location: kind.rawValue),
            actions: [.object(["group": "all", "set": .object(["on": .bool(on ?? (kind == .arrive))])])], nextRunAt: nil,
            lastRunAt: ran)
    }

    private func make(_ snapshot: Snapshot, home: HomeFence? = nil, access: LocationAccess = .init(permission: .always)) -> LeavingArriving {
        LeavingArrivingLayout.make(snapshot, home: home, access: access, now: now, calendar: utc, locale: british)
    }

    private func snapshot(_ automations: [Automation] = [], location: LocationReading? = nil) -> Snapshot {
        var snapshot = Snapshot()
        snapshot.automations = automations
        snapshot.home = Home(location: location)
        return snapshot
    }

    // ---- the rows ----

    @Test func leavingComesBeforeArrivingAndNeitherExistsAtFirst() {
        let block = make(snapshot())
        #expect(block.rules.map(\.word) == ["Leaving", "Arriving"])
        #expect(block.rules.map(\.enabled) == [false, false])
        #expect(block.rules.map(\.does) == ["\(Targets.allLightsName) off", "\(Targets.allLightsName) on"])
        #expect(block.rules.map(\.status) == ["Switch on to run it", "Switch on to run it"])
        #expect(block.rules.allSatisfy { $0.automation == nil })
    }

    @Test func aRowSaysWhatTheAutomationDoesAndWhetherAndWhenItRan() {
        let block = make(
            snapshot([
                rule(.leave, "l", ran: "2026-12-16T14:02:00.000Z"),
                rule(.arrive, "a", enabled: false, ran: "2026-12-14T09:30:00.000Z"),
            ]))
        #expect(block.rules[0].automation == "l" && block.rules[0].enabled)
        #expect(block.rules[0].status == "Last ran 14:02")
        #expect(block.rules[1].status == "Paused" && !block.rules[1].enabled)
    }

    @Test func aRuleThatHasNotRunSaysSo() {
        #expect(make(snapshot([rule(.leave, "l")])).rules[0].status == "Has not run yet")
    }

    @Test func whatItDoesIsWhatTheServerHasNotTheDefault() {
        let block = make(snapshot([rule(.leave, "l", on: true)]))
        #expect(block.rules[0].does == "\(Targets.allLightsName) on")
    }

    @Test func anEarlierDayIsNamedAsThePageNamesIt() {
        func past(_ iso: String) -> String {
            LeavingArrivingLayout.past(Moments.parse(iso)!, now: now, calendar: utc, locale: british)
        }
        #expect(past("2026-12-16T06:17:00.000Z") == "06:17")
        #expect(past("2026-12-15T23:59:00.000Z") == "Yesterday 23:59")
        #expect(past("2026-12-09T18:30:00.000Z") == "9 Dec 18:30")
    }

    @Test func theTimedListLeavesOutWhatTheBlockHas() {
        let timed = Automation(id: "t", name: "Night", enabled: true, when: .init(time: "23:30"), actions: nil, nextRunAt: nil)
        #expect(AutomationsLayout.timed([rule(.leave, "l"), timed, rule(.arrive, "a")]).map(\.id) == ["t"])
    }

    // ---- where the phone is ----

    @Test func theServersLastWordIsHomeSinceOrAwaySince() {
        func said(_ event: String, _ at: String) -> (String, Bool) {
            let spot = LeavingArrivingLayout.whereabouts(
                LocationReading(event: event, at: at), now: now, calendar: utc, locale: british)
            return (spot.text, spot.athome)
        }
        #expect(said("arrive", "2026-12-16T18:17:00.000Z") == ("Home since 18:17", true))
        #expect(said("leave", "2026-12-15T07:30:00.000Z") == ("Away since Yesterday 07:30", false))
        let silent = LeavingArrivingLayout.whereabouts(nil, now: now, calendar: utc, locale: british)
        #expect(silent.text == "This phone has not said yet" && !silent.athome)
        #expect(LeavingArrivingLayout.whereabouts(LocationReading(event: "x", at: "?"), now: now).text == silent.text)
    }

    @Test func theBlockReadsTheServersLastWordFromTheSnapshot() {
        let block = make(snapshot(location: LocationReading(event: "leave", at: "2026-12-16T14:02:00.000Z")))
        #expect(block.whereabouts == "Away since 14:02" && !block.athome)
    }

    // ---- the home location ----

    @Test func withoutAHomeLocationItIsAskedForAndNothingElseIsSaid() {
        let block = make(snapshot(), home: nil, access: .init(permission: .notDetermined))
        #expect(block.homeButton == "Set home location")
        #expect(block.home.hasPrefix("Not set"))
        #expect(block.missing == nil)
    }

    @Test func withOneItIsSaidAndCanBeChangedAndWhatIsMissingIsSaid() {
        let block = make(snapshot(), home: place, access: .init(permission: .whileUsing))
        #expect(block.homeButton == "Change")
        #expect(block.home == "250 m round the place saved on this phone")
        #expect(block.missing?.title == "Only while the app is open")
    }

    @Test func reportsThatHaveNotGotThereAreCountedWithSinceWhen() {
        func block(_ unsent: [LocationReport]) -> LeavingArriving {
            LeavingArrivingLayout.make(
                snapshot(), home: place, access: .init(permission: .always), unsent: unsent, now: now, calendar: utc,
                locale: british)
        }
        let early = Moments.parse("2026-12-16T08:14:00.000Z")!
        let later = Moments.parse("2026-12-16T09:30:00.000Z")!
        #expect(block([]).waiting == nil)
        #expect(block([LocationReport(event: .leave, at: early)]).waiting == "1 report not sent yet, since 08:14")
        #expect(
            block([LocationReport(event: .leave, at: early), LocationReport(event: .arrive, at: later)]).waiting
                == "2 reports not sent yet, since 08:14")
        #expect(block([LocationReport(event: nil, at: later)]).waiting == "1 report not sent yet, since 09:30")
    }

    @Test func nothingIsMissingWhenTheAppIsToldWhileClosed() {
        #expect(make(snapshot(), home: place, access: .init(permission: .always)).missing == nil)
    }

    @Test func noCoordinateIsEverPutInWords() {
        let block = make(snapshot(), home: place)
        #expect(!block.home.contains("10") && !block.home.contains("20"))
    }

    // ---- what is sent to make a rule ----

    @Test func leavingSwitchesEverythingOffAndArrivingOn() {
        #expect(
            LeavingArrivingLayout.newRule(.leave)
                == .object([
                    "name": "Leaving home", "when": .object(["location": "leave"]),
                    "actions": [.object(["group": "all", "set": .object(["on": false])])],
                ]))
        #expect(
            LeavingArrivingLayout.newRule(.arrive)
                == .object([
                    "name": "Arriving home", "when": .object(["location": "arrive"]),
                    "actions": [.object(["group": "all", "set": .object(["on": true])])],
                ]))
    }

    @Test func theEditorOfARuleKeepsItsWhenAndNeedsNoDays() throws {
        let saved = rule(.leave, "l")
        let snap = snapshot([saved])
        let places = AutomationForm.places(snap)
        var form = AutomationForm(saved, places: places)
        #expect(AutomationsLayout.isSimple(saved) && form.location == .leave)
        form.days = []
        #expect(form.canSave(places))
        let body = try #require(form.body(places)).objectValue
        #expect(body?["when"] == .object(["location": "leave"]))
        #expect(body?["name"] == "Leaving home")
    }

    @Test func aNewRuleFromTheEditorStartsAsTheDefaultDoes() throws {
        let places = AutomationForm.places(snapshot())
        let form = AutomationForm(location: .arrive)
        #expect(form.on && form.name == "Arriving home" && form.target == AutomationForm.allLights)
        #expect(form.canSave(places))
        let body = try #require(form.body(places)).objectValue
        #expect(body?["when"] == .object(["location": "arrive"]))
    }

    /// "Whole home on" brings each light back as it was: saving it from the editor must not add a brightness, and
    /// one made there is the same rule its switch makes. A finger on the slider gives it one.
    @Test func aSwitchOnWithoutBrightnessIsSavedWithoutOneUntilOneIsChosen() throws {
        let places = AutomationForm.places(snapshot())
        func set(_ form: AutomationForm) throws -> JSONValue? {
            try #require(form.body(places)?.objectValue?["actions"]?.arrayValue?.first?.objectValue?["set"])
        }
        var saved = AutomationForm(rule(.arrive, "a"))
        #expect(saved.brightness == nil)
        #expect(try set(saved) == .object(["on": true]))
        let made = AutomationForm(location: .arrive)
        #expect(made.brightness == nil)
        #expect(try set(made) == LeavingArrivingLayout.newRule(.arrive).objectValue?["actions"]?.arrayValue?.first?.objectValue?["set"])
        saved.brightness = 40
        #expect(try set(saved) == .object(["on": true, "brightness": 40]))
    }

    @Test func aTimerAReadsAsATimerATimeAsATimeAndALocationOneAsNeither() throws {
        let step: JSONValue = .array([.object(["group": "all", "set": .object(["on": false])])])
        func form(_ when: Automation.When) -> AutomationForm {
            AutomationForm(Automation(id: "x", name: "X", enabled: true, when: when, actions: step, nextRunAt: nil))
        }
        let timer = form(.init(at: "2026-12-17T10:00:00.000Z"))
        #expect(timer.kind == .timer && timer.timer && timer.location == nil && timer.kept)
        let time = form(.init(time: "23:30", days: ["mon", "tue"]))
        #expect(time.kind == .time && !time.timer && time.location == nil && time.time == "23:30")
        #expect(time.days == ["mon", "tue"])
        let place = form(.init(location: "arrive"))
        #expect(place.kind == .location && !place.timer && place.location == .arrive)
        #expect(AutomationForm().kind == .time && AutomationForm(location: .leave).kind == .location)
        // Each keeps its own `when` when it is saved.
        let places = AutomationForm.places(Snapshot())
        let timerBody = try #require(timer.body(places, calendar: utc)?.objectValue)
        #expect(timerBody["when"] == nil, "A timer that keeps its time sends none")
        let timeBody = try #require(time.body(places, calendar: utc)?.objectValue)
        #expect(timeBody["when"] == .object(["time": "23:30", "days": ["mon", "tue"]]))
        let placeBody = try #require(place.body(places, calendar: utc)?.objectValue)
        #expect(placeBody["when"] == .object(["location": "arrive"]))
    }

    @Test func eachKindOfWhenIsShownWholeByTheEditorAndOnlyTimedOnesAreInTheTimedList() {
        let step: JSONValue = .array([.object(["group": "all", "set": .object(["on": false])])])
        func made(_ id: String, _ when: Automation.When) -> Automation {
            Automation(id: id, name: id, enabled: true, when: when, actions: step, nextRunAt: nil)
        }
        let all = [
            made("timer", .init(at: "2026-12-17T10:00:00.000Z")), made("time", .init(time: "23:30")),
            made("place", .init(location: "leave")),
        ]
        #expect(all.allSatisfy(AutomationsLayout.isSimple))
        #expect(Set(AutomationsLayout.timed(all).map(\.id)) == ["timer", "time"])
    }

    @Test func aNameLeftEmptyFollowsWhatItDoesAsThePageDoes() {
        var form = AutomationForm(location: .leave)
        form.name = ""
        #expect(form.suggestedName(AutomationForm.places(snapshot())) == "\(Targets.allLightsName) off")
        form.on = true
        #expect(form.suggestedName(AutomationForm.places(snapshot())) == "\(Targets.allLightsName) on")
    }
}

/// What the server sends of the phone's place and of the automations that wait for it.
struct LocationSnapshotTests {
    private func decode<Document: Decodable>(_ json: String, as _: Document.Type = Document.self) throws -> Document {
        try JSONDecoder().decode(Document.self, from: Data(json.utf8))
    }

    @Test func aLocationAutomationHasNoNextRunAndSaysWhenItLastRan() throws {
        let automation = try decode(
            """
            {"id":"a","name":"Leaving home","enabled":true,"when":{"location":"leave"},
             "actions":[{"group":"all","set":{"on":false}}],"nextRunAt":null,"lastRunAt":"2026-12-16T14:02:00.000Z"}
            """, as: Automation.self)
        #expect(automation.when.location == "leave" && automation.nextRunAt == nil)
        #expect(automation.lastRunAt == "2026-12-16T14:02:00.000Z")
        #expect(AutomationsLayout.isSimple(automation))
    }

    @Test func theHomeDocumentCarriesWhereThePhoneWasLastHeardFrom() throws {
        let home = try decode(#"{"version":"0.1.0","location":{"event":"arrive","at":"2026-12-16T18:17:00.000Z"}}"#, as: Home.self)
        #expect(home.location == LocationReading(event: "arrive", at: "2026-12-16T18:17:00.000Z"))
        #expect(try decode(#"{"version":"0.1.0","location":null}"#, as: Home.self).location == nil)
        #expect(try decode(#"{"version":"0.1.0"}"#, as: Home.self).location == nil)
    }

    @Test func aLocationThisBuildCannotReadCostsTheRestOfTheHomeNothing() throws {
        let home = try decode(#"{"version":"0.1.0","location":{"event":7}}"#, as: Home.self)
        #expect(home.version == "0.1.0" && home.location == nil)
    }

    @Test func aChangeOfTheHomeDocumentReachesTheSnapshot() throws {
        var snapshot = Snapshot()
        let change = try decode(
            #"{"type":"home","value":{"version":"0.1.0","location":{"event":"leave","at":"2026-12-16T14:02:00.000Z"}}}"#,
            as: DocumentChange.self)
        snapshot.apply(change)
        #expect(snapshot.home.location?.event == "leave")
    }
}
