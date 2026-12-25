import Foundation
import Testing
@testable import HueAtHome

/// The words of the Automations tab and what a new automation sends (web/Automations.jsx).
struct AutomationsLayoutTests {
    // ---- the words ----

    @Test func aFadeIsAtOnceOrInMinutesAndHoursAndSoIsATimer() {
        #expect(AutomationsLayout.fadeLabel(0) == "At once" && AutomationsLayout.fadeLabel(30) == "30 min")
        #expect(
            AutomationsLayout.timers.map(AutomationsLayout.timerLabel)
                == ["5 min", "10 min", "15 min", "30 min", "1 hour", "2 hours"])
    }

    /// A wait is offered and saved in milliseconds, as the rule keeps it: 10 s must never go as 10 000 000.
    @Test func thePresenceWaitsAreThePagesInMilliseconds() {
        #expect(
            AutomationsLayout.waits.map(AutomationsLayout.waitLabel)
                == ["Never", "At once", "10 s", "30 s", "1 min", "2 min", "5 min", "10 min", "15 min", "30 min", "1 hour"])
        // Never is no wait at all, and at once a wait of none: the two must not be one choice.
        #expect(AutomationsLayout.waits[0] == nil && AutomationsLayout.waits[1] == 0)
        #expect(AutomationsLayout.waits[6] == 300_000)
        // Every wait a rule could have been given before is still a choice.
        for minutes in [1, 2, 5, 10, 15, 30, 60] { #expect(AutomationsLayout.waits.contains(minutes * 60_000)) }
    }

    @Test func theDaysAreEveryDayWeekdaysWeekendsOrNamed() {
        #expect(AutomationsLayout.daysText(nil) == "Every day")
        #expect(AutomationsLayout.daysText(AutomationsLayout.days) == "Every day")
        #expect(AutomationsLayout.daysText(["fri", "mon", "tue", "wed", "thu"]) == "Weekdays")
        #expect(AutomationsLayout.daysText(["sun", "sat"]) == "Weekends")
        #expect(AutomationsLayout.daysText(["thu", "mon"]) == "Mon, Thu")
        #expect(AutomationsLayout.daysText([]) == "none")
    }

    private var utc: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }

    @Test func theNextRunIsNamedByDayAnd24HourTime() {
        let now = Moments.parse("2026-12-14T10:00:00.000Z")!  // a Monday
        let next = { AutomationsLayout.whenNext($0, now: now, calendar: utc, locale: Locale(identifier: "en_GB")) }
        #expect(next("2026-12-14T23:30:00.000Z") == "today 23:30")
        #expect(next("2026-12-15T07:05:00.000Z") == "tomorrow 07:05")
        #expect(next("2026-12-17T19:00:00.000Z") == "Thu 19:00")
    }

    private let british = Locale(identifier: "en_GB")

    @Test func aRowSaysItsTimeItsDaysWhatItDoesAndWhenNext() {
        let snapshot = Snapshot(devices: [.light("a", name: "Desk")], groups: [.room("r", "Bedroom", ["a"])])
        let now = Moments.parse("2026-12-14T10:00:00.000Z")!
        func row(_ automation: Automation) -> ScheduleRow {
            AutomationsLayout.row(automation, in: snapshot, now: now, calendar: utc, locale: british)
        }
        let set: JSONValue = .object(["on": false])
        let nightly = Automation(
            id: "n", name: "Bedroom off at night", enabled: true, when: .init(time: "23:30"),
            actions: [.object(["group": "r", "set": set])], nextRunAt: "2026-12-14T23:30:00.000Z")
        #expect(row(nightly).clock == "23:30" && row(nightly).does == "Bedroom off")
        #expect(row(nightly).status == "Next: today 23:30" && row(nightly).days?.count == 7)
        var paused = nightly
        paused.enabled = false
        #expect(row(paused).status == "Paused")
        var gone = nightly
        gone.when = .init()
        #expect(row(gone).status == "No longer runs")
        // A timer counts down, never below a minute; it has no days.
        let timer = Automation(
            id: "t", name: "Later", enabled: true, when: .init(at: "2026-12-14T10:09:00.000Z"),
            actions: [.object(["device": "a", "set": set])])
        #expect(row(timer).status == "In 9 min" && row(timer).days == nil && row(timer).clock == "10:09")
        var soon = timer
        soon.when = .init(at: "2026-12-14T10:00:30.000Z")
        #expect(row(soon).status == "In 1 min")
        var late = timer
        late.when = .init(at: "2026-12-14T09:00:00.000Z")
        #expect(row(late).status == "Time passed")
        late.enabled = false
        #expect(row(late).status == "Time passed")
    }

    @Test func rowsAreInTheOrderOfTheirTimesWithALaterDaysTimerAfterTodays() {
        func at(_ name: String, _ when: Automation.When) -> Automation {
            Automation(id: name, name: name, enabled: true, when: when)
        }
        let listed = AutomationsLayout.ordered(
            [
                at("Gone", .init()), at("Night", .init(time: "23:30")), at("Tomorrow", .init(at: "2026-12-15T06:00:00.000Z")),
                at("Timer", .init(at: "2026-12-14T10:09:00.000Z")), at("Wake", .init(time: "07:00")), at("Alarm", .init(time: "07:00")),
            ], now: Moments.parse("2026-12-14T09:00:00.000Z")!, calendar: utc)
        #expect(listed.map(\.name) == ["Wake", "Alarm", "Timer", "Night", "Tomorrow", "Gone"])
    }

    @Test func whatAStepDoesIsPutInWords() {
        let snapshot = Snapshot(
            devices: [.light("a", name: "Desk"), .humidifier("h", name: "Humidifier")],
            groups: [.room("r", "Office", ["a"])])
        func does(_ target: [String: JSONValue], _ set: [String: JSONValue]) -> String {
            AutomationsLayout.doesText(
                AutomationStep(group: target["group"]?.stringValue, device: target["device"]?.stringValue, set: set),
                in: snapshot)
        }
        #expect(does(["group": "r"], ["on": true, "brightness": 60, "transitionMs": 900_000]) == "Office on · 60% · fades over 15 min")
        #expect(does(["group": "all"], ["on": false]) == "Whole home off")
        #expect(does(["group": "gone"], ["on": true]) == "A removed light on")
        #expect(does(["device": "h"], ["on": true, "mode": "auto", "targetHumidity": 55]) == "Humidifier on · Auto to 55%")
        #expect(does(["device": "h"], ["on": true, "mode": "manual", "mist": 4]) == "Humidifier on · Manual · mist 4")
        #expect(does(["device": "a"], ["on": true, "color": "#ff0000"]) == "Desk on · and more")
    }

    @Test func aFormCanShowOnlyOneStepWithKeysItKnows() {
        let one: JSONValue = .array([.object(["group": "r", "set": .object(["on": true, "mode": "auto"])])])
        func make(_ actions: JSONValue?, _ when: Automation.When = .init(time: "07:00")) -> Automation {
            Automation(id: "x", name: "x", enabled: true, when: when, actions: actions)
        }
        #expect(AutomationsLayout.isSimple(make(one)))
        #expect(AutomationsLayout.isSimple(make(one, .init(at: "2026-12-14T07:00:00.000Z"))))
        #expect(!AutomationsLayout.isSimple(make(one, .init())))
        #expect(!AutomationsLayout.isSimple(make([.object(["group": "r", "set": .object(["on": true, "color": "#fff"])])])))
        #expect(!AutomationsLayout.isSimple(make(.array([.object(["group": "r", "set": .object([:])]), .object(["group": "r", "set": .object([:])])]))))
        #expect(!AutomationsLayout.isSimple(make(nil)))
    }

    @Test func aRoomWithASensorIsWatchedAndItsOffTimeShowsOnlyWhileALightIsOn() {
        func watched(lit: Bool) -> [WatchedRoom] {
            AutomationsLayout.watched(
                Snapshot(
                    devices: [.light("a", name: "Bedside", on: lit), .sensor("s", name: "Sensor"), .humidifier("h")],
                    groups: [
                        .room("r", "Bedroom", ["a", "s", "h"], presence: Presence(on: true, offAfterMs: 300_000)),
                        .room("o", "Office", ["a"]),
                    ]))
        }
        #expect(watched(lit: true).map(\.room.name) == ["Bedroom"])
        #expect(watched(lit: true).first?.detail == "Bedside · On" && watched(lit: true).first?.offAfterMs == 300_000)
        #expect(watched(lit: false).first?.detail == "Bedside · Off" && watched(lit: false).first?.offAfterMs == nil)
    }

    @Test func aWatchedRoomWithNoLightSaysSoAndNothingElse() {
        let watched = AutomationsLayout.watched(
            Snapshot(
                devices: [.sensor("s", name: "Sensor"), .humidifier("h")],
                groups: [.room("r", "Bath", ["s", "h"], presence: Presence(on: true, offAfterMs: 300_000))]))
        #expect(watched.first?.detail == "No lights yet" && watched.first?.offAfterMs == nil)
    }

    @Test func aRoomWithTwoSensorsIsSpokenForByTheOneThatSeesSomeone() {
        func speaks(door: Bool, sofa: Bool) -> String? {
            AutomationsLayout.watched(
                Snapshot(
                    devices: [.sensor("d", name: "Door", occupied: door), .sensor("s", name: "Sofa", occupied: sofa)],
                    groups: [.room("r", "Living", ["d", "s"], presence: Presence(on: true, offAfterMs: 300_000))])
            ).first?.sensor.name
        }
        #expect(speaks(door: false, sofa: true) == "Sofa")
        #expect(speaks(door: true, sofa: true) == "Door")
        #expect(speaks(door: false, sofa: false) == "Door")
    }

    @Test func ofARoomsSensorsOneThatSeesPeopleSpeaksBeforeADoor() {
        func speaks(door: Bool, sofa: Bool, sofaAnswers: Bool = true) -> String? {
            var sensor = Device.sensor("s", name: "Sofa", occupied: sofa)
            sensor.reachable = sofaAnswers
            return AutomationsLayout.watched(
                Snapshot(
                    // The door comes first in the server's order.
                    devices: [.door("d", name: "Door", open: door), sensor, .door("w", name: "Window")],
                    groups: [.room("r", "Living", ["d", "s", "w"], presence: Presence(on: true, offAfterMs: 300_000))])
            ).first?.sensor.name
        }
        #expect(speaks(door: true, sofa: true) == "Sofa")
        #expect(speaks(door: false, sofa: false) == "Sofa")
        // One that sees someone still speaks before one that sees no one, a door too.
        #expect(speaks(door: true, sofa: false) == "Door")
        // Of doors alone, and of what answers, the server's order.
        #expect(speaks(door: false, sofa: false, sofaAnswers: false) == "Door")
        #expect(speaks(door: true, sofa: true, sofaAnswers: false) == "Door")
    }

    @Test func aRoomIsByDoorOnlyWhereDoorsAloneWatchIt() {
        let snapshot = Snapshot(
            devices: [.light("a"), .door("d"), .door("w"), .sensor("s")],
            groups: [
                .room("c", "Closet", ["a", "d"]), .room("p", "Porch", ["d", "w"]), .room("l", "Living", ["a", "d", "s"]),
                .room("b", "Bedroom", ["a", "s"]), .room("g", "Garage", ["a"]),
            ])
        #expect(snapshot.groups.map { AutomationsLayout.byDoor($0, in: snapshot) } == [true, true, false, false, false])
    }

    @Test func aTimeOfDayRoundTripsThroughTheWheel() {
        for time in ["00:00", "07:05", "12:30", "23:59"] {
            #expect(AutomationsLayout.clock(AutomationsLayout.date(clock: time)) == time)
        }
        #expect(AutomationsLayout.clock(AutomationsLayout.date(clock: nil)) == "07:00")
    }

    // ---- a button's presses ----

    private let bedside = Device.button("b", name: "Bedside button")

    /// What the button's own room does at a press, made as the page makes it: its lights on or, where one is on, off.
    private func pressing(_ press: String, _ name: String = "Bedroom on and off", enabled: Bool = true, ran: String? = nil)
        -> Automation
    {
        Automation(
            id: press + name, name: name, enabled: enabled, when: .init(button: "b", press: press),
            actions: [.object(["group": "r", "set": .object(["on": true]), "toggle": true])], lastRunAt: ran)
    }

    private var bedroom: Snapshot {
        Snapshot(devices: [.light("a", name: "Desk"), bedside], groups: [.room("r", "Bedroom", ["a", "b"])])
    }

    @Test func aPressRowSaysHowItIsPressedWhatItDoesOnceAndWhetherItRan() {
        let now = Moments.parse("2026-12-14T14:30:00.000Z")!
        func row(_ automation: Automation) -> ScheduleRow {
            AutomationsLayout.row(automation, in: bedroom, now: now, calendar: utc, locale: british)
        }
        let fresh = row(pressing("single"))
        #expect(fresh.clock == "Press" && fresh.once == "once" && fresh.days == nil)
        // Named for what it does, it says that once.
        #expect(fresh.does == "" && fresh.status == "Has not run yet")
        #expect(row(pressing("hold", "Lights out")).does == "Bedroom on and off" && row(pressing("hold")).once == "and hold")
        #expect(row(pressing("double", ran: "2026-12-14T14:02:00.000Z")).status == "Last ran 14:02")
        #expect(row(pressing("double", enabled: false)).status == "Paused")
        // A press has no place among what runs at a time.
        #expect(AutomationsLayout.timed([pressing("single"), pressing("hold")]).isEmpty)
        #expect(AutomationsLayout.isSimple(pressing("single")))
    }

    @Test func aStepThatTogglesIsOnAndOffAndStillSaysItsBrightness() throws {
        var step = try #require(AutomationsLayout.steps(pressing("single")).first)
        #expect(step.toggle && AutomationsLayout.doesText(step, in: bedroom) == "Bedroom on and off")
        step.set["brightness"] = 40
        #expect(AutomationsLayout.doesText(step, in: bedroom) == "Bedroom on and off · 40%")
        #expect(AutomationsLayout.steps(pressing("single")).first?.set == ["on": true])
    }

    @Test func aButtonHasALineForEachPressAndOneForEachAutomationAtIt() throws {
        var snapshot = bedroom
        snapshot.automations = [pressing("hold", "Lights out"), pressing("single"), pressing("single", "Reading")]
        let block = try #require(AutomationsLayout.buttons(snapshot).first)
        #expect(block.title == "Bedside button · Bedroom" && AutomationsLayout.buttons(snapshot).count == 1)
        #expect(block.presses.map(\.phrase) == ["Press once", "Press once", "Press twice", "Press and hold"])
        #expect(block.presses.map(\.automation?.name) == ["Bedroom on and off", "Reading", nil, "Lights out"])
        // In no room it is headed by its name alone; with no button there is no block.
        #expect(AutomationsLayout.buttons(Snapshot(devices: [bedside])).first?.title == "Bedside button")
        #expect(AutomationsLayout.buttons(Snapshot(devices: [.light("a")])).isEmpty)
    }

    @Test func aPressStartsAsOnAndOffForTheButtonsRoomAndSendsItsPressAndToggle() throws {
        let all = AutomationForm.places(bedroom)
        let press = ButtonPress(button: "b", press: "double")
        var form = AutomationForm(press: press, in: bedroom)
        #expect(form.way == .toggle && form.ways.count == 5 && form.target == "group:r" && form.brightness == nil)
        #expect(form.suggestedName(all) == "Bedroom on and off" && form.canSave(all))
        let body = try fields(form.body(all))
        #expect(body["name"] == "Bedroom on and off" && body["when"] == .object(["button": "b", "press": "double"]))
        #expect(body["actions"] == .array([.object(["group": "r", "set": .object(["on": true]), "toggle": true])]))
        // Without a room it is the whole home's, and "Switch off" is no toggle.
        #expect(AutomationForm(press: press, in: Snapshot(devices: [bedside])).target == "group:all")
        form.way = .off
        #expect(!form.toggle && !form.on && form.suggestedName(all) == "Bedroom off")
        #expect(try fields(form.body(all))["actions"] == .array([.object(["group": "r", "set": .object(["on": false])])]))
        // One saved comes back as it was made, named as it would be anyway; only a press or a toggle offers "On and off".
        let again = AutomationForm(pressing("double"), places: all)
        #expect(again.trigger == press && again.way == .toggle && again.name == "" && again.target == "group:r")
        #expect(AutomationForm().ways == [.on, .off])
    }

    /// A knob as the driver reports one.
    private let knob = Device.button(
        "k", name: "Hallway knob",
        presses: [
            "single", "rotate_right", "rotate_left", "color_temperature_step_up", "color_temperature_step_down",
            "saturation_move", "hold", "hue_stop", "double",
        ])

    private var hallway: Snapshot {
        Snapshot(devices: [.light("a", name: "Landing"), knob], groups: [.room("h", "Hallway", ["a", "k"])])
    }

    private func turning(_ press: String, _ dim: Int, _ name: String = "Whole home dimmer") -> Automation {
        Automation(
            id: press, name: name, enabled: true, when: .init(button: "k", press: press),
            actions: [.object(["group": "all", "set": .object([:]), "dim": .number(Double(dim))])])
    }

    @Test func aKnobHasARowForEachPressThereAreWordsForAndEveryPressAnAutomationWaitsFor() throws {
        #expect(knob.isKnob && !bedside.isKnob)
        // Those there are words for, in the order of the words: pushed in and turned after the rest, left before right.
        // The rest of what it lists (a saturation, a hue) has none.
        let known = [
            "rotate_left", "rotate_right", "single", "double", "hold", "color_temperature_step_down", "color_temperature_step_up",
        ]
        #expect(knob.presses == known)
        // Where none has words, every press it has; whatever an automation waits for has its row too.
        #expect(Device.button("x", presses: ["a", "b"]).presses == ["a", "b"])
        var snapshot = hallway
        snapshot.automations = [turning("rotate_left", -10), turning("toggle", 10, "Toggle")]
        let block = try #require(AutomationsLayout.buttons(snapshot).first)
        #expect(block.presses.map(\.press) == known + ["toggle"])
        #expect(block.presses.map(\.phrase).first == "Turn left" && block.presses.last?.phrase == "Press toggle")
        #expect(block.presses.map(\.phrase).dropFirst(5).prefix(2) == ["Push and turn left", "Push and turn right"])
        // A remote that is no knob has no such words: each of its presses is a row, in the plain name.
        let remote = Device.button("r", name: "Remote", presses: ["on", "off", "brightness_step_up", "color_temperature_step_up"])
        #expect(remote.presses == ["on", "off", "brightness_step_up", "color_temperature_step_up"])
        let rows = try #require(AutomationsLayout.buttons(Snapshot(devices: [remote])).first).presses
        #expect(rows.count == 4 && rows.last?.phrase == "Press color temperature step up")
        // A turn leads with "Turn", and a step that moves the brightness says by how much.
        let row = AutomationsLayout.row(snapshot.automations[0], in: snapshot, now: .now, calendar: utc, locale: british)
        #expect(row.clock == "Turn" && row.once == "left" && row.does == "Whole home dimmer by 10%")
        #expect(AutomationsLayout.isSimple(snapshot.automations[0]))
        // One that fades as well, or sets anything else, opens read-only: saving it from the form would change it.
        let fading = Automation(
            id: "f", name: "Fade", enabled: true, when: .init(button: "k", press: "rotate_left"),
            actions: [.object(["group": "all", "set": .object(["transitionMs": 60000]), "dim": -10])])
        #expect(!AutomationsLayout.isSimple(fading))
    }

    @Test func aRemoteWithSeveralKeysHasEveryPressOneKeyAfterAnother() throws {
        let listed = [
            "release_button_1", "hold_button_2", "single_button_2", "triple_button_1", "double_button_1", "long_button_1",
            "single_button_1", "double_button_2",
        ]
        let pad = Device.button("p", name: "Pad", presses: listed)
        let ordered = [
            "single_button_1", "double_button_1", "triple_button_1", "long_button_1", "single_button_2", "double_button_2",
            "hold_button_2", "release_button_1",
        ]
        #expect(pad.presses == ordered)
        let rows = try #require(AutomationsLayout.buttons(Snapshot(devices: [pad])).first).presses
        #expect(rows.first?.phrase == "Key 1, press once" && rows.count == 8)
        let press = Automation(id: "a", name: "A", enabled: true, when: .init(button: "p", press: "double_button_2"), actions: [])
        let row = AutomationsLayout.row(press, in: Snapshot(devices: [pad]), now: .now, calendar: utc, locale: british)
        #expect(row.clock == "Key 2" && row.once == "Press twice")
        // With a press there are words for, only those have rows.
        #expect(Device.button("m", presses: ["single_button_1", "single"]).presses == ["single"])
    }

    @Test func aStepThatShowsOrKeepsASavedSceneIsSaidAndOpensReadOnly() throws {
        var snapshot = bedroom
        snapshot.scenes = [LightScene(id: "e", name: "Evening", group: "r")]
        func make(_ key: String, _ id: String) -> Automation {
            Automation(
                id: key + id, name: "x", enabled: true, when: .init(button: "b", press: "single"),
                actions: [.object(["group": "r", "set": .object([:]), key: .string(id)])])
        }
        let said = [make("scene", "e"), make("keep", "e"), make("scene", "gone"), make("keep", "gone")].map {
            AutomationsLayout.row($0, in: snapshot, now: .now, calendar: utc, locale: british).does
        }
        #expect(
            said == [
                "Shows Evening", "Keeps the lights in Evening", "Shows a deleted scene", "Keeps the lights in a deleted scene",
            ])
        for saved in [make("scene", "e"), make("keep", "e")] {
            #expect(!AutomationsLayout.isSimple(saved) && !AutomationForm(saved).scene)
            #expect(
                AutomationsLayout.readOnlyHelp(saved)
                    == "The scene itself is changed under its room’s scenes. This can be paused or deleted here.")
        }
        // A random scene is no saved one: the form shows it.
        let random = make("scene", "random")
        let step = try #require(AutomationsLayout.steps(random).first)
        #expect(step.scene && step.shows == nil && AutomationsLayout.isSimple(random) && AutomationForm(random).scene)
        #expect(AutomationsLayout.readOnlyHelp(make("color", "x")).hasPrefix("Made through the API"))
    }

    @Test func aTurnStartsAsBrighterOrDimmerForTheKnobsRoomAndSendsHowMuch() throws {
        let all = AutomationForm.places(hallway)
        var form = AutomationForm(press: ButtonPress(button: "k", press: "rotate_right"), in: hallway)
        #expect(form.way == .brighter && form.target == "group:h" && form.by == 10 && form.ways.count == 5)
        #expect(form.suggestedName(all) == "Hallway brighter")
        #expect(try fields(form.body(all))["actions"] == .array([.object(["group": "h", "set": .object([:]), "dim": 10])]))
        form.by = 25
        form.way = .dimmer
        #expect(form.suggestedName(all) == "Hallway dimmer" && !form.switchesOn)
        #expect(try fields(form.body(all))["actions"] == .array([.object(["group": "h", "set": .object([:]), "dim": -25])]))
        // Any other press starts as "On and off"; a saved turn comes back as it was, named as it would be anyway.
        #expect(AutomationForm(press: ButtonPress(button: "k", press: "single"), in: hallway).way == .toggle)
        let saved = AutomationForm(turning("rotate_left", -10), places: all)
        #expect(saved.way == .dimmer && saved.by == 10 && saved.name == "" && saved.target == "group:all")
        // A humidifier has no brightness to move: turning to "Brighter" aims it at the whole home.
        let withHumidifier = AutomationForm.places(hallway) + AutomationForm.humidifiers(Snapshot(devices: [.humidifier("h")]))
        var aimed = AutomationForm(press: ButtonPress(button: "k", press: "single"), in: hallway)
        aimed.target = "device:h"
        aimed.choose(.on, among: withHumidifier)
        #expect(aimed.target == "device:h")
        aimed.choose(.dimmer, among: withHumidifier)
        #expect(aimed.way == .dimmer && aimed.target == "group:all")
        // At a time, only on and off, and whatever else a saved one does.
        var atATime = AutomationForm()
        atATime.way = .brighter
        #expect(AutomationForm().ways == [.on, .off] && atATime.ways == [.on, .off, .brighter])
    }

    @Test func aWhiteIsSetByAPresetNamedForItAndSaidWithItsBrightness() throws {
        let all = AutomationForm.places(bedroom)
        // At a press its names have no time in them; it starts as "On and off", its lights as bright as they were.
        var form = AutomationForm(press: ButtonPress(button: "b", press: "single"), in: bedroom)
        form.choose(.white)
        #expect(form.look == .white && form.kelvin == 2700 && form.brightness == 100 && form.preset == "Bright")
        #expect(form.suggestedName(all) == "Bedroom bright or off")
        let lit: JSONValue = .object(["on": true, "brightness": 100, "kelvin": 2700])
        #expect(try fields(form.body(all))["actions"] == .array([.object(["group": "r", "set": lit, "toggle": true])]))
        form.way = .on
        form.choose(preset: "Relax")
        #expect(form.kelvin == 2200 && form.brightness == 56 && form.preset == "Relax" && form.suggestedName(all) == "Bedroom relax")
        // Another brightness is no preset: it is only "white".
        form.brightness = 60
        #expect(form.preset == nil && form.suggestedName(all) == "Bedroom white")
        // A random scene and a white shut each other out; "Switch off" has no white.
        form.choose(.random)
        #expect(form.scene && form.kelvin == nil && form.look == .random)
        form.choose(.white)
        #expect(!form.scene && form.kelvin == 2700)
        form.way = .off
        #expect(!form.white(all))
        #expect(try fields(form.body(all))["actions"] == .array([.object(["group": "r", "set": .object(["on": false])])]))
        // A step says a preset by name, else its brightness and its white.
        let step = { (set: Values) in AutomationStep(group: "r", set: set) }
        #expect(AutomationsLayout.doesText(step(["on": true, "brightness": 100, "kelvin": 2700]), in: bedroom) == "Bedroom on · Bright")
        #expect(AutomationsLayout.doesText(step(["on": true, "brightness": 60, "kelvin": 2700]), in: bedroom) == "Bedroom on · 60% · 2700 K")
        // One saved comes back as a white, named as it would be anyway.
        let saved = Automation(
            id: "w", name: "Bedroom bright", enabled: true, when: .init(button: "b", press: "single"),
            actions: [.object(["group": "r", "set": lit])])
        let again = AutomationForm(saved, places: all)
        #expect(AutomationsLayout.isSimple(saved) && again.look == .white && again.name == "")
        // A white opens in the form only where it switches on, and with no random scene.
        func white(_ set: [String: JSONValue], scene: String? = nil) -> Automation {
            var step: [String: JSONValue] = ["group": "r", "set": .object(set)]
            if let scene { step["scene"] = .string(scene) }
            return Automation(id: "x", name: "x", enabled: true, when: .init(button: "b", press: "single"), actions: [.object(step)])
        }
        #expect(!AutomationsLayout.isSimple(white(["on": false, "kelvin": 2700])))
        #expect(!AutomationsLayout.isSimple(white(["kelvin": 2700])))
        #expect(!AutomationsLayout.isSimple(white(["on": true, "kelvin": 2700], scene: "random")))
        #expect(AutomationsLayout.isSimple(white(["on": true, "kelvin": 2700])))
    }

    @Test func aRandomSceneIsSaidKeptThroughAnEditAndWrittenOnlyWhereLightsComeOn() throws {
        let all = AutomationForm.places(bedroom) + AutomationForm.humidifiers(Snapshot(devices: [.humidifier("h", name: "Humidifier")]))
        var step = AutomationStep(group: "r", set: ["on": true, "brightness": 40], toggle: true, scene: true)
        #expect(AutomationsLayout.doesText(step, in: bedroom) == "Bedroom on and off · 40% · random scene")
        step.set["on"] = false
        #expect(AutomationsLayout.doesText(step, in: bedroom) == "Bedroom on and off")
        // A saved step carries it through an edit that does not touch it, and is named for it.
        let saved = Automation(
            id: "s", name: "Bedroom random scene or off", enabled: true, when: .init(button: "b", press: "single"),
            actions: [.object(["group": "r", "set": .object(["on": true]), "toggle": true, "scene": "random"])])
        var form = AutomationForm(saved, places: all)
        #expect(AutomationsLayout.isSimple(saved) && form.scene && form.dressed(all) && form.name == "")
        let written = JSONValue.array([.object(["group": "r", "set": .object(["on": true]), "toggle": true, "scene": "random"])])
        #expect(try fields(form.body(all))["actions"] == written)
        // "Switch on" is named for it too; off, a humidifier and "Keep colours" leave the key out.
        form.way = .on
        #expect(form.suggestedName(all) == "Bedroom random scene")
        form.way = .off
        #expect(!form.dressed(all) && form.suggestedName(all) == "Bedroom off")
        form.way = .on
        form.target = "device:h"
        #expect(!form.dressed(all) && form.suggestedName(all) == "Humidifier on")
        form.target = "group:r"
        form.scene = false
        #expect(try fields(form.body(all))["actions"] == .array([.object(["group": "r", "set": .object(["on": true])])]))
    }

    // ---- switching off after a while ----

    /// Cancel and a new choice delete what this finds: never a nightly one, one that does more, one that is off or
    /// another light's.
    @Test func aTargetsOffTimersAreThoseThatOnlySwitchItOffTheNextFirst() {
        func step(_ key: String, _ id: String, on: Bool = false) -> JSONValue {
            .object([key: .string(id), "set": .object(["on": .bool(on)])])
        }
        func timer(_ id: String, _ hour: Int, _ steps: [JSONValue], enabled: Bool = true) -> Automation {
            Automation(
                id: id, name: id, enabled: enabled, when: .init(at: "2026-12-14T\(hour):00:00.000Z"), actions: .array(steps))
        }
        let later = timer("later", 11, [step("group", "r")])
        let sooner = timer("sooner", 10, [step("device", "a")])
        let others = [
            Automation(id: "nightly", name: "n", enabled: true, when: .init(time: "23:30"), actions: [step("device", "a")]),
            timer("switchesOn", 10, [step("device", "a", on: true)]),
            timer("andAnother", 10, [step("device", "a"), step("device", "b")]),
            timer("isOff", 10, [step("device", "a")], enabled: false),
            timer("anotherLight", 10, [step("device", "b")]),
        ]
        #expect(AutomationsLayout.offTimers([later] + others + [sooner], of: ["r", "a"]).map(\.id) == ["sooner", "later"])
        #expect(AutomationsLayout.offTimers([sooner], of: ["r"]).isEmpty)
    }

    /// Else a timer on a room's tile could not be cancelled in the panel that tile opens.
    @Test func aRoomShownAsItsOneLightAndThatLightShareTheirTimers() {
        let snapshot = Snapshot(
            devices: [.light("a"), .light("b", reachable: false), .light("c"), .light("d")],
            groups: [.room("h", "Hall", ["a", "b"]), .room("o", "Office", ["c", "d"])])
        #expect(AutomationsLayout.timedIds(.group("h"), in: snapshot) == ["h", "a"])
        #expect(AutomationsLayout.timedIds(.device("a"), in: snapshot) == ["h", "a"])
        // The other light of that room, a room of two and every light have only their own.
        #expect(AutomationsLayout.timedIds(.device("b"), in: snapshot) == ["b"])
        #expect(AutomationsLayout.timedIds(.group("o"), in: snapshot) == ["o"])
        #expect(AutomationsLayout.timedIds(.device("c"), in: snapshot) == ["c"])
        #expect(AutomationsLayout.timedIds(.all, in: snapshot) == ["all"])
    }

    @Test func anOffTimerIsOneStepInMilliseconds() {
        #expect(AutomationsLayout.offIn == [15, 30, 60, 120])
        #expect(
            AutomationsLayout.offTimer(.group("r"), named: "Bedroom off", minutes: 30)
                == .object([
                    "name": "Bedroom off", "when": .object(["inMs": .number(1_800_000)]),
                    "actions": .array([.object(["group": "r", "set": .object(["on": false])])]),
                ]))
    }

    // ---- the dark ----

    @Test func theDarknessMarkedIsTheRulesLimit() {
        #expect(AutomationsLayout.darkness.map(\.value) == ["any", "50", "10"])
        #expect(AutomationsLayout.darkChoice(of: Presence(on: true)) == "any")
        #expect(AutomationsLayout.darkChoice(of: Presence(on: true, darkBelowLx: 50)) == "50")
        #expect(AutomationsLayout.darkChoice(of: Presence(on: true, darkBelowLx: 10)) == "10")
    }

    @Test func aRoomCanWaitForTheDarkOnlyWhenItsPresenceSensorMeasuresLight() {
        let lux = Capability(type: "number", unit: "lx", access: "r")
        var sensor = Device.sensor("s"), air = Device.airSensor("s")
        sensor.capabilities["illuminance"] = lux
        air.capabilities["illuminance"] = lux
        let room = LightGroup.room("r", "Bedroom", ["s"])
        func measures(_ device: Device) -> Bool {
            AutomationsLayout.measuresLight(room, in: Snapshot(devices: [device], groups: [room]))
        }
        #expect(measures(sensor))
        #expect(!measures(.sensor("s")) && !measures(air))
    }

    // ---- the form ----

    private let places = [
        AutomationForm.Place(value: "group:all", label: "Whole home"),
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
        #expect(form.suggestedName(places, locale: british) == "Whole home on at 07:00")
        form.target = "group:r"
        form.on = false
        form.timer = true
        form.minutes = 60
        // No countdown in a timer's name: it would be wrong a minute later.
        #expect(form.suggestedName(places, locale: british) == "Bedroom off")
    }

    @Test func aTimeEveryDaySendsNoDays() throws {
        let body = try fields(AutomationForm().body(places, locale: british))
        #expect(body["name"] == "Whole home on at 07:00")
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
        form.fadeMs = 300_000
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
        #expect(try fields(form.body(places, locale: british))["name"] == "Whole home on at 07:00")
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

    /// A refused name stays to be put right: coming back to the app must not send it again by itself.
    @Test func aNameIsSentOnceAndOneLeftWhileNothingCouldBeSentWaits() {
        var refused = NameField.Draft(typed: "Kitchen")
        #expect(refused.leave(saved: "Office", ready: true) == "Kitchen")
        // Refused, it is still what the field says while the server comes and goes.
        #expect(refused.resume(saved: "Office") == nil)
        // Left again, it is sent again.
        #expect(refused.leave(saved: "Office", ready: true) == "Kitchen")

        var offline = NameField.Draft(typed: "  Den ")
        #expect(offline.leave(saved: "Office", ready: false) == nil)
        #expect(offline.resume(saved: "Office") == "Den")
        #expect(offline.resume(saved: "Office") == nil)

        var empty = NameField.Draft(typed: "   ")
        #expect(empty.leave(saved: "Office", ready: false) == nil && empty.typed == "Office")
        #expect(empty.resume(saved: "Office") == nil)
    }

    @Test func aHumidifierSendsItsModeAndTheLevelThatModeTakes() throws {
        let all = places + [AutomationForm.Place(value: "device:h", label: "Humidifier", humidifier: true)]
        var form = AutomationForm()
        form.target = "device:h"
        #expect(form.isHumidifier(all) && form.suggestedName(all, locale: british) == "Humidifier on at 07:00")
        // Sleep, the default, keeps a humidity; no brightness or fade goes with it.
        form.fadeMs = 300_000
        #expect(
            try fields(form.body(all))["actions"]
                == .array([.object(["device": "h", "set": .object(["on": true, "mode": "sleep", "targetHumidity": 50])])]))
        form.mode = "manual"
        form.mist = 5
        #expect(
            try fields(form.body(all))["actions"]
                == .array([.object(["device": "h", "set": .object(["on": true, "mode": "manual", "mist": 5])])]))
        form.on = false
        #expect(
            try fields(form.body(all))["actions"] == .array([.object(["device": "h", "set": .object(["on": false])])]))
    }

    @Test func aSavedAutomationFillsTheFormAndASavedTimerKeepsItsTimeUntilALengthIsPicked() throws {
        let saved = Automation(
            id: "t", name: "Dim later", enabled: true, when: .init(at: "2026-12-14T10:09:00.000Z"),
            actions: [.object(["group": "r", "set": .object(["on": true, "brightness": 30, "transitionMs": 60_000])])])
        var form = AutomationForm(saved)
        #expect(form.timer && form.minutes == nil && form.kept && form.rings == "2026-12-14T10:09:00.000Z")
        #expect(form.target == "group:r" && form.on && form.brightness == 30 && form.fadeMs == 60_000)
        #expect(form.suggestedName([]) == nil)
        let rooms = places + [AutomationForm.Place(value: "group:r", label: "Bedroom")]
        let before = Moments.parse("2026-12-14T10:00:00.000Z")!
        #expect(form.suggestedName(rooms) == "Bedroom on" && form.canSave(rooms, now: before))
        // The server refuses a time that has passed, so it has to be given a new one.
        #expect(!form.canSave(rooms, now: before.addingTimeInterval(3600)))
        // Kept: no `when` is sent, so the server's time stays; a typed name is still sent.
        form.name = "Dim later"
        let body = try fields(form.body(rooms))
        #expect(body["when"] == nil && body["name"] == "Dim later")
        // A length picked sends the new timer.
        form.minutes = 30
        #expect(try fields(form.body(rooms))["when"] == .object(["inMs": 1_800_000]))
        #expect(!form.kept)
    }

    @Test func aSavedTimeOfDayFillsTheFormWithItsDays() {
        let saved = Automation(
            id: "n", name: "Off", enabled: true, when: .init(time: "23:30", days: ["mon", "fri"]),
            actions: [.object(["device": "d", "set": .object(["on": false])])])
        let form = AutomationForm(saved)
        #expect(!form.timer && form.time == "23:30" && form.days == ["mon", "fri"] && form.minutes == 30)
        #expect(form.target == "device:d" && !form.on)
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
            devices: [
                .light("b", name: "Bedside"), .light("a", name: "Desk"), .sensor("s"), .part("p", of: "a", name: "Desk part"),
                .humidifier("h"),
            ],
            groups: [.room("full", "Office", ["a"]), .room("empty", "Garage", []), .room("other", "Bedroom", ["b"])])
        #expect(AutomationForm.places(snapshot).map(\.label) == ["Whole home", "Office", "Bedroom"])
        #expect(AutomationForm.places(snapshot).map(\.value) == ["group:all", "group:full", "group:other"])
        // A humidifier is no light: it would be sent a brightness.
        #expect(AutomationForm.lights(snapshot).map(\.label) == ["Bedside", "Desk"])
    }

    @Test func aHumidifierIsItsOwnChoiceAndNotOneOfTheLights() {
        let snapshot = Snapshot(
            devices: [.light("a", name: "Desk"), .humidifier("h", name: "Humidifier")],
            groups: [.room("r", "Office", ["a", "h"])])
        #expect(AutomationForm.lights(snapshot).map(\.label) == ["Desk"])
        #expect(AutomationForm.humidifiers(snapshot) == [.init(value: "device:h", label: "Humidifier", humidifier: true)])
    }
}
