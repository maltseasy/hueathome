import Foundation

/// One step of an automation: what it sends, and to whom (`{group|device, set}` in `actions`). With `toggle` it
/// switches what it reaches off instead where any of that is on: a button's "on and off". With `scene` (`scene:
/// "random"` beside its `set`) what it switches on gets colours picked anew each time.
struct AutomationStep: Equatable {
    var group: String?
    var device: String?
    var set: Values
    var toggle = false
    var scene = false
}

/// One press of one button: what an automation waits for (`when: {button, press}`).
struct ButtonPress: Equatable, Hashable {
    var button: String
    /// `single`, `double`, `hold`, or whatever else the button's driver names.
    var press: String
}

/// One line of a button's presses: a press, and an automation that runs at it, or none yet (`Presses` in
/// web/Automations.jsx). A press with several automations has a line for each.
struct PressRow: Equatable, Identifiable {
    var press: String
    /// After "Press": "once", "twice", "and hold".
    var word: String
    var automation: Automation?

    var id: String { automation?.id ?? "press:" + press }
}

/// A button with its presses, under Buttons in Automations: headed "Bedside button · Bedroom".
struct ButtonBlock: Equatable, Identifiable {
    var button: Device
    var title: String
    var presses: [PressRow]

    var id: String { button.id }
}

/// A room that follows its presence sensor, as Automations shows it (`Watched` in web/Automations.jsx).
struct WatchedRoom: Equatable, Identifiable {
    var room: LightGroup
    var sensor: Device
    /// "Bedside left, Bedside right · All 2 on", "Bedside left · Off", "No lights yet".
    var detail: String
    /// How long the room waits before switching off, while a light in it is on: what the sensor counts down.
    var offAfterMs: Int?
    /// Its rule, while a light in it answers and none is on: why the sensor may say it is too light.
    var off: Presence?

    var id: String { room.id }
}

/// One automation on a line: its time, its days, what it does and when next (`Row` in web/Automations.jsx).
struct ScheduleRow: Equatable, Identifiable {
    struct Day: Equatable, Identifiable {
        var name: String
        var set: Bool
        var id: String { name }
        /// "M", "T", "W".
        var letter: String { String(name.prefix(1)).uppercased() }
    }

    var id: String
    /// "23:30", or "11:30 PM" where the phone tells time so; a timer's is when it rings.
    var clock: String
    /// Which days it runs on; nil for one that runs once.
    var days: [Day]?
    var daysText: String
    /// What stands under the clock where there are no days: "Once", or for a press how it is pressed.
    var once = "Once"
    var name: String
    /// What it does, or nothing where that is its name already: said once.
    var does: String
    var enabled: Bool
    /// "Next: today 23:30", "In 9 min", "Time passed", "Paused", "No longer runs".
    var status: String?
}

/// The words and the form of the Automations tab (web/Automations.jsx), and the presence rule's
/// choices (web/Sensor.jsx). Pure, so what is said and what is sent are tested.
enum AutomationsLayout {
    static let days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
    /// A timer's lengths, in minutes.
    static let timers = [5, 10, 15, 30, 60, 120]
    /// How long a lamp takes to get there, in minutes; none is at once.
    static let fades = [0, 1, 5, 15, 30]
    /// How long a room waits with no one in it before switching off, in milliseconds as a rule keeps
    /// `offAfterMs`; none is never (`AFTER` in web/Sensor.jsx).
    static let waits: [Int?] = [nil, 10_000, 30_000, 60_000, 120_000, 300_000, 600_000, 900_000, 1_800_000, 3_600_000]
    /// How dark the sensor must find a room for its presence to switch it on, by the rule's `darkBelowLx`: "any" is
    /// no limit (`DARK` in web/Sensor.jsx).
    static let darkness = [
        ChoiceOption(value: "any", label: "Any brightness"), ChoiceOption(value: "50", label: "Dim (under 50 lx)"),
        ChoiceOption(value: "10", label: "Dark (under 10 lx)"),
    ]
    /// Which of `darkness` a rule holds.
    static func darkChoice(of rule: Presence) -> String {
        rule.darkBelowLx.map { Words.plain(.number($0)) } ?? "any"
    }
    /// How long "Switch off in" offers, in minutes (`OFF_IN` in web/LightSheet.jsx).
    static let offIn = [15, 30, 60, 120]
    /// What the form can show of a step; an automation with more is left to its API (`SIMPLE`).
    static let simpleKeys: Set<String> = ["on", "brightness", "transitionMs", "mode", "targetHumidity", "mist"]

    // ---- the words ----

    /// The label of a timer's length: "5 min", "2 hours".
    static func timerLabel(_ minutes: Int) -> String { Words.duration(ms: minutes * 60_000) }

    /// The label of a wait: "Never", "10 s", "5 min", "1 hour".
    static func waitLabel(_ ms: Int?) -> String {
        ms.map { Words.duration(ms: $0) } ?? "Never"
    }

    /// The label of a fade: "At once", "5 min".
    static func fadeLabel(_ minutes: Int) -> String {
        minutes == 0 ? "At once" : Words.duration(ms: minutes * 60_000)
    }

    /// "Every day", "Weekdays", "Weekends" or "Mon, Thu"; "none" for no day at all.
    static func daysText(_ chosen: [String]?) -> String {
        let set = days.filter { (chosen ?? days).contains($0) }
        if set == days { return "Every day" }
        if set == ["mon", "tue", "wed", "thu", "fri"] { return "Weekdays" }
        if set == ["sat", "sun"] { return "Weekends" }
        return set.isEmpty ? "none" : set.map(Words.capitalised).joined(separator: ", ")
    }

    /// "today 23:30", "tomorrow 07:00", "Mon 07:00".
    static func whenNext(_ iso: String, now: Date = .now, calendar: Calendar = .current, locale: Locale = .current)
        -> String
    {
        guard let at = Moments.parse(iso) else { return "" }
        let time = Moments.clock(at, locale: locale, calendar: calendar)
        let apart =
            calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: at)).day ?? 0
        if apart == 0 { return "today \(time)" }
        if apart == 1 { return "tomorrow \(time)" }
        let style = DateFormatter()
        style.locale = locale
        style.calendar = calendar
        style.timeZone = calendar.timeZone
        style.setLocalizedDateFormatFromTemplate("EEE")
        return "\(style.string(from: at)) \(time)"
    }

    /// A time of day the server keeps as "23:30", written as the phone writes times.
    static func time(_ clock: String, locale: Locale = .current, calendar: Calendar = .current) -> String {
        Moments.clock(date(clock: clock, calendar: calendar), locale: locale, calendar: calendar)
    }

    /// "07:00" from a time of day, and back: as the server keeps one.
    static func clock(_ date: Date, calendar: Calendar = .current) -> String {
        let parts = calendar.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
    }

    static func date(clock: String?, calendar: Calendar = .current) -> Date {
        let parts = (clock ?? "07:00").split(separator: ":").compactMap { Int($0) }
        let hour = parts.first ?? 7
        let minute = parts.count > 1 ? parts[1] : 0
        return calendar.date(bySettingHour: hour, minute: minute, second: 0, of: Date(timeIntervalSince1970: 86400 * 365)) ?? Date()
    }

    // ---- what an automation does ----

    /// The steps an automation sends, as the server has them.
    static func steps(_ automation: Automation) -> [AutomationStep] {
        (automation.actions?.arrayValue ?? []).compactMap { action in
            guard let object = action.objectValue else { return nil }
            return AutomationStep(
                group: object["group"]?.stringValue, device: object["device"]?.stringValue,
                set: object["set"]?.objectValue ?? [:], toggle: object["toggle"]?.boolValue == true,
                scene: object["scene"]?.stringValue == "random")
        }
    }

    /// What one step does: "Office on · 60% · fades over 15 min", "Humidifier on · Auto to 50%", "Bedroom on and off",
    /// "Bedroom on · random scene".
    static func doesText(_ step: AutomationStep, in snapshot: Snapshot) -> String {
        let name: String?
        if step.group == "all" {
            name = Targets.allLightsName
        } else if let group = step.group {
            name = snapshot.groups.first { $0.id == group }?.name
        } else {
            name = snapshot.devices.first { $0.id == step.device }?.name
        }
        let set = step.set
        let on = set["on"]?.boolValue != false
        var words = ["\(name ?? "A removed light") \(step.toggle ? "on and off" : on ? "on" : "off")"]
        if on, let brightness = set.brightness, brightness != 0 { words.append("\(brightness)%") }
        if on, step.scene { words.append("random scene") }
        if let label = Humidifier.name(of: set.mode) {
            if let mist = set.mist, mist != 0 {
                words.append("\(label) · mist \(mist)")
            } else {
                words.append(set.targetHumidity.map { "\(label) to \($0)%" } ?? label)
            }
        }
        if let fade = set["transitionMs"]?.intValue, fade != 0 { words.append("fades over \(Words.duration(ms: fade))") }
        if !Set(set.keys).isSubset(of: simpleKeys) { words.append("and more") }
        return words.joined(separator: " · ")
    }

    /// Whether the form can show an automation whole: one step that switches, dims, fades or sets a
    /// humidifier, at a time, after a timer, on leaving or arriving or at a press (`simple`).
    static func isSimple(_ automation: Automation) -> Bool {
        let when = automation.when
        guard when.time?.isEmpty == false || when.at?.isEmpty == false || when.location != nil || when.button != nil
        else { return false }
        guard automation.actions?.arrayValue?.count == 1, let step = steps(automation).first else { return false }
        return Set(step.set.keys).isSubset(of: simpleKeys)
    }

    // ---- switching off after a while ----

    /// The timers that will switch off just one of `ids` (a light, a room or `all`), the next to ring first
    /// (`offTimers` in web/api.js).
    static func offTimers(_ automations: [Automation], of ids: [String]) -> [Automation] {
        automations
            .filter { automation in
                guard automation.enabled, automation.when.at?.isEmpty == false,
                    automation.actions?.arrayValue?.count == 1, let step = steps(automation).first
                else { return false }
                return step.set["on"] == .bool(false) && ids.contains(step.device ?? step.group ?? "")
            }
            .sorted { ($0.when.at ?? "") < ($1.when.at ?? "") }
    }

    /// Whose timers a panel is about (`timedIds` in web/api.js): a room shown as its one light and that light share
    /// theirs, as the room's tile does.
    static func timedIds(_ ref: TargetRef, in snapshot: Snapshot) -> [String] {
        let room = snapshot.groups.first { ref.kind == .device ? $0.deviceIds.contains(ref.id) : $0.id == ref.id }
        guard let room, let only = HomeLayout.onlyLight(Targets.members(of: room, in: snapshot)),
            ref.kind == .group || ref.id == only.id
        else { return [ref.id] }
        return [room.id, only.id]
    }

    /// The timer that switches `ref` off in so many minutes, as `POST` and `PATCH /automations` take it.
    static func offTimer(_ ref: TargetRef, named name: String, minutes: Int) -> JSONValue {
        .object([
            "name": .string(name),
            "when": .object(["inMs": .number(Double(minutes * 60_000))]),
            "actions": .array([.object([ref.kind.rawValue: .string(ref.id), "set": .object(["on": false])])]),
        ])
    }

    // ---- the lists ----

    /// Whether the sensor a room follows says how light it is: only then can its rule wait for the dark.
    static func measuresLight(_ room: LightGroup, in snapshot: Snapshot) -> Bool {
        snapshot.devices.contains {
            room.deviceIds.contains($0.id) && $0.isPresence && $0.capabilities["illuminance"] != nil
        }
    }

    /// The rooms that follow a presence sensor, each with what is in it and what its sensor says.
    static func watched(_ snapshot: Snapshot) -> [WatchedRoom] {
        snapshot.groups.compactMap { room in
            let inside = snapshot.devices.filter { room.deviceIds.contains($0.id) }
            guard let sensor = inside.first(where: \.isPresence) else { return nil }
            let lights = inside.filter(\.isLight)
            let here = lights.filter(\.reachable)
            let names = lights.map(\.name).joined(separator: ", ")
            return WatchedRoom(
                room: room, sensor: sensor,
                detail: lights.isEmpty ? HomeLayout.said(lights) : "\(names) · \(HomeLayout.said(lights))",
                offAfterMs: here.contains(where: \.isLit) ? room.presence?.offAfterMs : nil,
                off: !here.isEmpty && !here.contains(where: \.isLit) ? room.presence : nil)
        }
    }

    /// The automations that run at a time or after a timer: the ones the phone starts when it leaves or arrives
    /// are not among them, they have their block (`LeavingArrivingLayout`), nor are those a button's presses start,
    /// which are under their button.
    static func timed(_ automations: [Automation]) -> [Automation] {
        automations.filter { $0.when.location == nil && $0.when.button == nil }
    }

    /// Where a name already says what is done, it is said once (`Row` in web/Automations.jsx).
    static func saying(_ does: String, named name: String) -> String { does == name ? "" : does }

    /// The presses of a button, each with the automations that run at it, or alone while it runs none, in the order
    /// the button names them (`Presses`).
    static func presses(of button: Device, in snapshot: Snapshot) -> [PressRow] {
        button.presses.flatMap { press -> [PressRow] in
            let runs = snapshot.automations.filter { $0.when.button == button.id && $0.when.press == press }
            let word = Words.pressed(press)
            return runs.isEmpty
                ? [PressRow(press: press, word: word)] : runs.map { PressRow(press: press, word: word, automation: $0) }
        }
    }

    /// Under "Colours" once a random scene is chosen (`helper` in web/Automations.jsx).
    static let randomSceneHelp = "New colours each time it runs, on the lights that take colour."

    /// What a press that runs nothing says, and what to do about it.
    static let pressesNothing = "Does nothing yet"
    static let pressesNothingHint = "Tap to choose what it does"

    /// Each button with its presses, under Buttons: a button is headed by its name and its room.
    static func buttons(_ snapshot: Snapshot) -> [ButtonBlock] {
        snapshot.devices.filter(\.isButton).map { button in
            let room = snapshot.groups.first { $0.deviceIds.contains(button.id) }?.name
            return ButtonBlock(
                button: button, title: [button.name, room].compactMap { $0 }.joined(separator: " · "),
                presses: presses(of: button, in: snapshot))
        }
    }

    /// The automations in the order they are listed (`order` in web/Automations.jsx): by the time of day each
    /// row shows (a timer's is when it rings), a timer for a later day after all of today's, and one that no
    /// longer runs last. Those alike stay in the server's order.
    static func ordered(_ automations: [Automation], now: Date = .now, calendar: Calendar = .current) -> [Automation] {
        func place(_ automation: Automation) -> (Int, String) {
            if let at = automation.when.at.flatMap(Moments.parse) {
                let later = calendar.startOfDay(for: at) > calendar.startOfDay(for: now)
                return later ? (1, Moments.text(at)) : (0, clock(at, calendar: calendar))
            }
            return automation.when.time.map { (0, $0) } ?? (2, "")
        }
        return automations.enumerated()
            .sorted { a, b in
                let (one, other) = (place(a.element), place(b.element))
                return one == other ? a.offset < b.offset : one < other
            }
            .map(\.element)
    }

    /// One automation as a row.
    static func row(
        _ automation: Automation, in snapshot: Snapshot, now: Date = .now, calendar: Calendar = .current,
        locale: Locale = .current
    ) -> ScheduleRow {
        let when = automation.when
        let at = when.at.flatMap(Moments.parse)
        let runs = when.time != nil || when.at != nil || when.location != nil || when.button != nil
        var status: String?
        if when.button != nil || when.location != nil {
            // It runs when something happens: it says whether it has.
            let ran = automation.lastRunAt.flatMap(Moments.parse)
            status =
                !automation.enabled
                ? "Paused"
                : ran.map { "Last ran \(LeavingArrivingLayout.past($0, now: now, calendar: calendar, locale: locale))" }
                    ?? "Has not run yet"
        } else if !runs {
            status = "No longer runs"
        } else if let at, at <= now {
            status = "Time passed"
        } else if !automation.enabled {
            status = "Paused"
        } else if let at {
            status = "In \(Words.duration(ms: max(Int(at.timeIntervalSince(now) * 1000), 60_000)))"
        } else if let next = automation.nextRunAt, !next.isEmpty {
            status = "Next: \(whenNext(next, now: now, calendar: calendar, locale: locale))"
        }
        return ScheduleRow(
            id: automation.id,
            clock: when.button != nil
                ? "Press"
                : at.map { Moments.clock($0, locale: locale, calendar: calendar) }
                    ?? when.time.map { time($0, locale: locale, calendar: calendar) } ?? "–",
            days: when.at == nil && when.button == nil
                ? days.map { ScheduleRow.Day(name: $0, set: (when.days ?? days).contains($0)) } : nil,
            daysText: daysText(when.days),
            once: when.press.map(Words.pressed) ?? "Once",
            name: automation.name,
            does: saying(steps(automation).map { doesText($0, in: snapshot) }.joined(separator: "; "), named: automation.name),
            enabled: automation.enabled,
            status: status)
    }
}

/// An automation as the form holds it, with every choice in view: when, on or off, which lights or
/// humidifier, how bright or in which mode, how slowly.
struct AutomationForm: Equatable {
    static let allLights = "group:all"

    var name = ""
    var timer = false
    var time = "07:00"
    var days: Set<String> = Set(AutomationsLayout.days)
    /// A timer's length in minutes; nil while none is chosen, as for a saved timer, which then keeps its time.
    var minutes: Int? = 30
    /// `group:<id>` or `device:<id>`.
    var target = Self.allLights
    var on = true
    /// It switches what it reaches off instead where any of that is on ("On and off"): a button's.
    var toggle = false
    /// Nil for "Keep brightness": each light comes on as bright as it was, as a step saved without one does.
    var brightness: Int? = 100
    /// The lights it switches on get a random scene, colours picked anew each time ("Colours" in the editor).
    var scene = false
    var fadeMs = 0
    /// A humidifier's: its mode, and the level that mode takes.
    var mode = "sleep"
    var targetHumidity = 50
    var mist = 3
    /// When the saved timer being changed rings (ISO 8601).
    var rings: String?
    /// Set when it runs as the phone leaves or arrives: that is fixed, and no time or days apply.
    var location: Crossing?
    /// Set when it runs at a press of a button: that is fixed too (`trigger` in web/Automations.jsx).
    var trigger: ButtonPress?

    init() {}

    /// A new automation for when the phone leaves or arrives: it switches all lights off, or on as they were, the
    /// same rule its switch makes.
    init(location kind: Crossing) {
        let set = LeavingArrivingLayout.step(kind).set
        location = kind
        name = LeavingArrivingLayout.name(kind)
        on = set["on"]?.boolValue != false
        brightness = set.brightness
    }

    /// A new automation for a press of a button: it switches the button's own room on and off, else every light, and
    /// its lights come on as bright as they were (`Form` in web/Automations.jsx).
    init(press: ButtonPress, in snapshot: Snapshot?) {
        let room = snapshot?.groups.first { $0.deviceIds.contains(press.button) }?.id
        trigger = press
        toggle = true
        brightness = nil
        target = room.map { "group:\($0)" } ?? Self.allLights
    }

    /// A saved automation as the form holds it (`formOf`): a timer keeps its time unless a length is picked,
    /// and a name it would have been given anyway was never typed, so it goes on following what is chosen.
    init(_ automation: Automation, places: [Place] = [], locale: Locale = .current, calendar: Calendar = .current) {
        let step = AutomationsLayout.steps(automation).first
        let set = step?.set ?? [:]
        name = automation.name
        location = automation.when.location.flatMap(Crossing.init(rawValue:))
        trigger = automation.when.button.flatMap { button in
            automation.when.press.map { ButtonPress(button: button, press: $0) }
        }
        toggle = step?.toggle ?? false
        scene = step?.scene ?? false
        timer = automation.when.at != nil
        time = automation.when.time ?? "07:00"
        days = Set(automation.when.days ?? AutomationsLayout.days)
        minutes = timer ? nil : 30
        rings = automation.when.at
        target = step?.group.map { "group:\($0)" } ?? "device:\(step?.device ?? "")"
        on = set["on"]?.boolValue != false
        brightness = set.brightness
        fadeMs = set["transitionMs"]?.intValue ?? 0
        mode = set.mode ?? mode
        targetHumidity = set.targetHumidity ?? targetHumidity
        mist = set.mist ?? mist
        guard let does = does(places) else { return }
        // The time in such a name is as this phone writes one, or as the server does.
        let saved = automation.when.time
        let written = saved.map { AutomationsLayout.time($0, locale: locale, calendar: calendar) }
        if [nil, written, saved].map({ Self.defaultName(does, at: $0) }).contains(name) { name = "" }
    }

    /// What it runs by: a time of day, a timer, or the phone leaving or arriving. A timer is told by its `at`, a
    /// time by its `time`, and neither has a location.
    enum Kind: Equatable {
        case time, timer, location, press
    }

    var kind: Kind { trigger != nil ? .press : location != nil ? .location : timer ? .timer : .time }

    /// What it does with what it reaches: "On and off" is offered for a press, or where the saved step already has it.
    enum Way: String, Equatable {
        case toggle, on, off
    }

    var way: Way {
        get { toggle ? .toggle : on ? .on : .off }
        set {
            toggle = newValue == .toggle
            on = newValue != .off
        }
    }

    /// Whether "On and off" is among the choices.
    var offersToggle: Bool { trigger != nil || toggle }

    /// Whether it dresses the lights it switches on in a random scene: not what is switched off, not a humidifier
    /// (`dressed`).
    func dressed(_ places: [Place]) -> Bool { on && !isHumidifier(places) && scene }

    /// A timer whose time stays: saved, and no new length picked.
    var kept: Bool { timer && minutes == nil && rings != nil }

    /// A kept time that has passed: the server refuses to save it, so a length has to be picked.
    func passed(now: Date = .now) -> Bool {
        kept && rings.flatMap(Moments.parse).map { $0 <= now } == true
    }

    /// A place the automation can go: all lights, a room, one light or a humidifier.
    struct Place: Equatable, Identifiable {
        var value: String
        var label: String
        var humidifier = false
        var id: String { value }
    }

    /// All lights, and the rooms that have something in them, in the order the server has them.
    static func places(_ snapshot: Snapshot) -> [Place] {
        [Place(value: allLights, label: Targets.allLightsName)]
            + snapshot.groups.filter { !$0.deviceIds.isEmpty }.map { Place(value: "group:\($0.id)", label: $0.name) }
    }

    /// The lights one at a time: no sensor, no humidifier, no part of a lamp.
    static func lights(_ snapshot: Snapshot) -> [Place] {
        snapshot.devices.filter { $0.parent == nil && $0.isLight }.map { Place(value: "device:\($0.id)", label: $0.name) }
    }

    /// The humidifiers, which take a mode and its level where a light takes a brightness.
    static func humidifiers(_ snapshot: Snapshot) -> [Place] {
        snapshot.devices.filter { $0.parent == nil && $0.isHumidifier }
            .map { Place(value: "device:\($0.id)", label: $0.name, humidifier: true) }
    }

    /// Whether the target is a humidifier among these places.
    func isHumidifier(_ places: [Place]) -> Bool {
        places.contains { $0.value == target && $0.humidifier }
    }

    /// Named after what it does, unless a name is typed: "Bedroom on at 07:00", and for a timer just
    /// "Bedroom on", as a countdown in a name is soon wrong. Nil when the target was removed meanwhile, or a
    /// timer has neither a length nor a time to keep.
    func suggestedName(_ places: [Place], locale: Locale = .current, calendar: Calendar = .current) -> String? {
        guard let does = does(places) else { return nil }
        if location != nil || trigger != nil { return Self.defaultName(does) }
        if !timer { return Self.defaultName(does, at: AutomationsLayout.time(time, locale: locale, calendar: calendar)) }
        return minutes != nil || kept ? Self.defaultName(does) : nil
    }

    /// "Bedroom on", "Bedroom on and off", and for a random scene "Bedroom random scene" or "Bedroom random scene or
    /// off"; nil when the target is not among these places.
    private func does(_ places: [Place]) -> String? {
        let how = dressed(places) ? (toggle ? "random scene or off" : "random scene") : toggle ? "on and off" : on ? "on" : "off"
        return places.first { $0.value == target }.map { "\($0.label) \(how)" }
    }

    /// The time is left out where it would not fit in a name: the row shows it anyway (`nameFor`).
    private static func defaultName(_ does: String, at time: String? = nil) -> String {
        let full = time.map { "\(does) at \($0)" } ?? does
        return NameField.limited(full.unicodeScalars.count > NameField.longest ? does : full)
    }

    /// Whether Save does anything.
    func canSave(_ places: [Place], now: Date = .now) -> Bool {
        suggestedName(places) != nil && (location != nil || trigger != nil || (timer ? !passed(now: now) : !days.isEmpty))
    }

    /// The body `POST /automations` and `PATCH /automations/{id}` take, or nil when the target is gone. A
    /// timer that keeps its time sends none, so the saved one stays.
    func body(_ places: [Place], locale: Locale = .current, calendar: Calendar = .current) -> JSONValue? {
        guard let named = suggestedName(places, locale: locale, calendar: calendar) else { return nil }
        let typed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let chosen = NameField.limited(typed.isEmpty ? named : typed)
        var set: [String: JSONValue] = ["on": .bool(on)]
        if isHumidifier(places) {
            if on {
                set["mode"] = .string(mode)
                set[mode == "manual" ? "mist" : "targetHumidity"] = .number(Double(mode == "manual" ? mist : targetHumidity))
            }
        } else {
            if on, let brightness { set["brightness"] = .number(Double(brightness)) }
            if fadeMs > 0 { set["transitionMs"] = .number(Double(fadeMs)) }
        }
        let parts = target.split(separator: ":", maxSplits: 1).map(String.init)
        guard parts.count == 2 else { return nil }
        var step: [String: JSONValue] = [parts[0]: .string(parts[1]), "set": .object(set)]
        if toggle { step["toggle"] = .bool(true) }
        if dressed(places) { step["scene"] = .string("random") }
        var body: [String: JSONValue] = ["name": .string(chosen), "actions": .array([.object(step)])]
        if let trigger {
            body["when"] = .object(["button": .string(trigger.button), "press": .string(trigger.press)])
        } else if let location {
            body["when"] = .object(["location": .string(location.rawValue)])
        } else if timer {
            if let minutes { body["when"] = .object(["inMs": .number(Double(minutes * 60000))]) }
        } else {
            var when: [String: JSONValue] = ["time": .string(time)]
            if days.count < 7 { when["days"] = .array(AutomationsLayout.days.filter(days.contains).map(JSONValue.string)) }
            body["when"] = .object(when)
        }
        return .object(body)
    }
}
