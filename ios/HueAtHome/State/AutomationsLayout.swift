import Foundation

/// One step of an automation: what it sends, and to whom (`{group|device, set}` in `actions`). With `toggle` it
/// switches what it reaches off instead where any of that is on: a button's "on and off". With `scene` (`scene:
/// "random"` beside its `set`) what it switches on gets colours picked anew each time. With `dim` (percent of full,
/// up or down, never 0, and an empty `set`) the lights that are on move that much from where each is: a knob's turn.
/// With `scene` a saved scene's id it shows that scene; with `keep` it keeps the lights of that scene's room as they
/// are then in that scene. One for a scene collection (`collection`: its id, or `picked`, the one the pressing button
/// picked last) that asks for nothing else picks it; with `scene` `next` or `previous` it goes a scene on or back in
/// it, and with `keep` `new` its lights become a new scene at its end.
struct AutomationStep: Equatable {
    var group: String?
    var device: String?
    var set: Values
    var toggle = false
    /// `scene: "random"`; a saved scene's id is `shows`.
    var scene = false
    var dim: Int?
    var shows: String?
    var keeps: String?
    var collection: String?

    /// It asks for nothing: for a scene collection, that picks it (`bare` in web/Automations.jsx).
    var isBare: Bool { !toggle && !scene && dim == nil && shows == nil && keeps == nil && set.isEmpty }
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
    /// How it is done: "Turn left", "Press once", "Press and hold".
    var phrase: String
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
    /// What stands under the clock where there are no days: "Once", or for a press the rest of its phrase ("left",
    /// "once"), its first word being the clock ("Turn", "Press").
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
    /// `offAfterMs`; none is never, and 0 at once (`AFTER` in web/Sensor.jsx).
    static let waits: [Int?] = [nil, 0, 10_000, 30_000, 60_000, 120_000, 300_000, 600_000, 900_000, 1_800_000, 3_600_000]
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
    static let simpleKeys: Set<String> = ["on", "brightness", "kelvin", "transitionMs", "mode", "targetHumidity", "mist"]

    // ---- the words ----

    /// The label of a timer's length: "5 min", "2 hours".
    static func timerLabel(_ minutes: Int) -> String { Words.duration(ms: minutes * 60_000) }

    /// The label of a wait: "Never", "At once", "10 s", "5 min", "1 hour".
    static func waitLabel(_ ms: Int?) -> String {
        guard let ms else { return "Never" }
        return ms == 0 ? "At once" : Words.duration(ms: ms)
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
            let scene = object["scene"]?.stringValue
            return AutomationStep(
                group: object["group"]?.stringValue, device: object["device"]?.stringValue,
                set: object["set"]?.objectValue ?? [:], toggle: object["toggle"]?.boolValue == true,
                scene: scene == "random", dim: object["dim"]?.intValue, shows: scene == "random" ? nil : scene,
                keeps: object["keep"]?.stringValue, collection: object["collection"]?.stringValue)
        }
    }

    /// The preset a white and a brightness are exactly, if they are one (`presetOf` in web/Automations.jsx).
    static func presetOf(brightness: Int?, kelvin: Int?) -> WhitePreset? {
        guard let brightness, let kelvin else { return nil }
        return SheetLayout.presets.first { $0.kelvin == kelvin && $0.brightness == brightness }
    }

    /// What one step does: "Office on · 60% · fades over 15 min", "Humidifier on · Auto to 50%", "Bedroom on and off",
    /// "Bedroom on · random scene", "Bedroom on · Bright", "Bedroom on · 60% · 2700 K", "Whole home dimmer by 10%",
    /// "Shows Evening", "Keeps the lights in Evening"; for a scene collection "Picks Upstairs", "Upstairs next scene",
    /// "Where picked kept as a scene", "Where picked dimmer by 20%".
    static func doesText(_ step: AutomationStep, in snapshot: Snapshot) -> String {
        func saved(_ id: String) -> String { snapshot.scenes.first { $0.id == id }?.name ?? "a deleted scene" }
        let name: String?
        if let collection = step.collection {
            let known = collection == "picked" ? wherePicked : snapshot.collections.first { $0.id == collection }?.name
            let named = known ?? "A deleted collection"
            if step.isBare { return "Picks \(named)" }
            if step.keeps != nil { return "\(named) kept as a scene" }
            if let shows = step.shows { return "\(named) \(shows) scene" }
            name = named
        } else if let keeps = step.keeps {
            return "Keeps the lights in \(saved(keeps))"
        } else if let shows = step.shows {
            return "Shows \(saved(shows))"
        } else if step.group == "all" {
            name = Targets.allLightsName
        } else if let group = step.group {
            name = snapshot.groups.first { $0.id == group }?.name
        } else {
            name = snapshot.devices.first { $0.id == step.device }?.name
        }
        let set = step.set
        let on = set["on"]?.boolValue != false
        let how =
            step.dim.map { "\($0 > 0 ? "brighter" : "dimmer") by \(abs($0))%" } ?? (step.toggle ? "on and off" : on ? "on" : "off")
        var words = ["\(name ?? "A removed light") \(how)"]
        // A preset says its brightness too: "Bright", else "60% · 2700 K".
        let preset = on ? presetOf(brightness: set.brightness, kelvin: set.kelvin)?.name : nil
        if let preset { words.append(preset) }
        if on, preset == nil, let brightness = set.brightness, brightness != 0 { words.append("\(brightness)%") }
        if on, preset == nil, let kelvin = set.kelvin, kelvin != 0 { words.append("\(kelvin) K") }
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

    /// Whether the form can show an automation whole, so that saving it unchanged changes nothing: one step that
    /// switches, dims, fades or sets a humidifier, at a time, after a timer, on leaving or arriving or at a press;
    /// with a white only where it switches on and is no random scene; or one that moves the brightness and sets
    /// nothing; or one of a scene collection's own (`simple`). One that shows a saved scene, or keeps the lights in
    /// one, it cannot.
    static func isSimple(_ automation: Automation) -> Bool {
        let when = automation.when
        guard when.time?.isEmpty == false || when.at?.isEmpty == false || when.location != nil || when.button != nil
        else { return false }
        guard automation.actions?.arrayValue?.count == 1, let step = steps(automation).first else { return false }
        let keys = Set(step.set.keys)
        // What a collection's step asks for in ways this build has no words for is left as it is.
        let own = step.collection != nil && ["next", "previous", nil].contains(step.shows) && ["new", nil].contains(step.keeps)
        return (own || (step.shows == nil && step.keeps == nil)) && keys.isSubset(of: simpleKeys)
            && (step.dim == nil || keys.isEmpty)
            && (step.set["kelvin"] == nil || (step.set["on"]?.boolValue == true && !step.scene))
    }

    /// Under what an automation the form cannot show does: why it can only be paused or deleted (`Editor` in
    /// web/Automations.jsx).
    static func readOnlyHelp(_ automation: Automation) -> String {
        steps(automation).contains { $0.collection == nil && ($0.shows != nil || $0.keeps != nil) }
            ? "The scene itself is changed under its room’s scenes. This can be paused or deleted here."
            : "Made through the API, with more than this page can change. It can be paused or deleted here."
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

    /// Whether doors alone watch a room: its rule is then worded for a door (`byDoor` in web/api.js).
    static func byDoor(_ room: LightGroup, in snapshot: Snapshot) -> Bool {
        let watching = snapshot.devices.filter { room.deviceIds.contains($0.id) && $0.isPresence }
        return !watching.isEmpty && watching.allSatisfy(\.isDoor)
    }

    /// The rooms that follow a presence sensor, each with what is in it and what its sensor says. Of several
    /// sensors, the one that sees someone speaks for the room, else one that says no one, else the first; one
    /// that sees people before a door, whose words are a door's (`Watched`).
    static func watched(_ snapshot: Snapshot) -> [WatchedRoom] {
        snapshot.groups.compactMap { room in
            let inside = snapshot.devices.filter { room.deviceIds.contains($0.id) }
            let watching = inside.filter(\.isPresence)
            let sensors = watching.filter { !$0.isDoor } + watching.filter(\.isDoor)
            let seeing = sensors.first { $0.reachable && $0.state.occupied == true }
            let saying = sensors.first { $0.reachable && $0.state.occupied != nil }
            guard let sensor = seeing ?? saying ?? sensors.first else { return nil }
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

    /// The presses of a button, each with the automations that run at it, or alone while it runs none: the ones
    /// there are words for in their order, or all where there are none, and any other press an automation of it waits
    /// for, so that none is left without a row (`Presses`).
    static func presses(of button: Device, in snapshot: Snapshot) -> [PressRow] {
        let own = snapshot.automations.filter { $0.when.button == button.id }
        var rows: [String] = []
        for press in button.presses + own.compactMap(\.when.press) where !rows.contains(press) { rows.append(press) }
        return rows.flatMap { press -> [PressRow] in
            let runs = own.filter { $0.when.press == press }
            let phrase = Words.pressed(press, by: button)
            return runs.isEmpty
                ? [PressRow(press: press, phrase: phrase)] : runs.map { PressRow(press: press, phrase: phrase, automation: $0) }
        }
    }

    /// What stands for the collection a press's button picked last.
    static let wherePicked = "Where picked"

    /// The scene collection a button has picked: where its presses for "where picked" are done now (`Presses`).
    static func picked(by button: String, in snapshot: Snapshot) -> String? {
        snapshot.collections.first { $0.pickedBy.contains(button) }.map { "Picked: \($0.name)" }
    }

    /// Under what only a scene collection's step does (`Form` in web/Automations.jsx).
    static func ownHelp(_ way: AutomationForm.Way) -> String? {
        switch way {
        case .pick:
            "Its lights that are on dip and come back, twice. What this button’s other presses do “where picked” is then done there."
        case .keep: "The lights it switches, as they are now, become a new scene at its end. They dip to say so."
        case .next, .previous:
            "One scene on or back in the collection. The first step starts from the lights as they are: back from the first scene is that look again, and back from it is off."
        default: nil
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
        // A press is said in its button's words.
        let button = snapshot.devices.first { $0.id == when.button }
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
            clock: when.press.map { Words.pressedParts($0, by: button).verb }
                ?? at.map { Moments.clock($0, locale: locale, calendar: calendar) }
                    ?? when.time.map { time($0, locale: locale, calendar: calendar) } ?? "–",
            days: when.at == nil && when.button == nil
                ? days.map { ScheduleRow.Day(name: $0, set: (when.days ?? days).contains($0)) } : nil,
            daysText: daysText(when.days),
            once: when.press.map { Words.pressedParts($0, by: button).how } ?? "Once",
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
    /// The scene collection the pressing button picked last.
    static let picked = "collection:picked"

    var name = ""
    var timer = false
    var time = "07:00"
    var days: Set<String> = Set(AutomationsLayout.days)
    /// A timer's length in minutes; nil while none is chosen, as for a saved timer, which then keeps its time.
    var minutes: Int? = 30
    /// `group:<id>`, `device:<id>` or `collection:<id>`.
    var target = Self.allLights
    /// What only a scene collection's step does, where it does that: pick it, go a scene on or back, keep its lights
    /// as a new scene. It then sets nothing.
    var own: Way?
    var on = true
    /// It switches what it reaches off instead where any of that is on ("On and off"): a button's.
    var toggle = false
    /// 1 or -1 where it moves the brightness of what is on, up or down ("Brighter", "Dimmer"): a knob's turn, which
    /// switches nothing; else 0.
    var moves = 0
    /// How much each time, in percent of full.
    var by = 10
    /// Nil for "Keep brightness": each light comes on as bright as it was, as a step saved without one does.
    var brightness: Int? = 100
    /// The lights it switches on get a random scene, colours picked anew each time ("Colours" in the editor).
    var scene = false
    /// Or this white, in kelvin, which a preset sets with its brightness.
    var kelvin: Int?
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
    /// its lights come on as bright as they were; a knob's turn makes that room brighter or dimmer (`Form` in
    /// web/Automations.jsx).
    init(press: ButtonPress, in snapshot: Snapshot?) {
        let room = snapshot?.groups.first { $0.deviceIds.contains(press.button) }?.id
        trigger = press
        switch press.press {
        case "rotate_right": moves = 1
        case "rotate_left": moves = -1
        default: toggle = true
        }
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
        if let step, step.collection != nil {
            let stepped = [Way.next, .previous].first { $0.rawValue == step.shows }
            own = step.keeps != nil ? .keep : stepped ?? (step.isBare ? .pick : nil)
        }
        moves = (step?.dim ?? 0).signum()
        by = step?.dim.map(abs) ?? by
        scene = step?.scene ?? false
        kelvin = set.kelvin
        timer = automation.when.at != nil
        time = automation.when.time ?? "07:00"
        days = Set(automation.when.days ?? AutomationsLayout.days)
        minutes = timer ? nil : 30
        rings = automation.when.at
        target =
            step?.collection.map { "collection:\($0)" } ?? step?.group.map { "group:\($0)" } ?? "device:\(step?.device ?? "")"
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

    /// What it does with what it reaches (`what` in web/Automations.jsx).
    enum Way: String, Equatable {
        case toggle, on, off, brighter, dimmer
        /// A scene collection's own.
        case pick, next, previous, keep

        static let own: [Way] = [.pick, .next, .previous, .keep]

        var label: String {
            switch self {
            case .pick: "Pick it"
            case .next: "Next scene"
            case .previous: "Previous scene"
            case .keep: "Keep as a scene"
            case .toggle: "On and off"
            case .on: "Switch on"
            case .off: "Switch off"
            case .brighter: "Brighter"
            case .dimmer: "Dimmer"
            }
        }
    }

    var way: Way {
        get { own ?? (moves > 0 ? .brighter : moves < 0 ? .dimmer : toggle ? .toggle : on ? .on : .off) }
        set {
            own = Way.own.contains(newValue) ? newValue : nil
            moves = newValue == .brighter ? 1 : newValue == .dimmer ? -1 : 0
            toggle = newValue == .toggle
            on = newValue != .off
        }
    }

    /// Chooses what it does. A humidifier has no brightness to move: what was aimed at one is aimed at the whole home
    /// (`choose` in `Form`).
    mutating func choose(_ way: Way, among places: [Place]) {
        self.way = way
        if moves != 0 && isHumidifier(places) { target = Self.allLights }
    }

    /// What can be done with anything: every way for a press; at a time, on and off, and whatever else a saved one
    /// does (`plain`).
    private var plain: [Way] {
        let all: [Way] = [.toggle, .on, .off, .brighter, .dimmer]
        return trigger != nil ? all : all.filter { [.on, .off, way].contains($0) }
    }

    /// Whether a way can be done at a target: a collection's own only at a collection, and the one a button has
    /// picked is not picked again (`fits`).
    static func fits(_ way: Way, _ target: String) -> Bool {
        !Way.own.contains(way) || (target.hasPrefix("collection:") && !(way == .pick && target == picked))
    }

    /// The ways to choose from, and for a scene collection what only it does.
    var ways: [Way] { (plain + Way.own).filter { Self.fits($0, target) } }

    /// Aims it elsewhere: it keeps what it does where that can be done there (`aim`).
    mutating func aim(_ target: String) {
        let first = plain.first
        self.target = target
        if !Self.fits(way, target), let first { way = first }
    }

    /// Whether it switches something on: not off, not a move of the brightness and not a collection's own (`on` in
    /// `Form`).
    var switchesOn: Bool { moves == 0 && own == nil && on }

    /// Whether it dresses the lights it switches on in a random scene: not what is switched off, not a humidifier
    /// (`dressed`).
    func dressed(_ places: [Place]) -> Bool { switchesOn && !isHumidifier(places) && scene }

    /// Whether it sets a white on the lights it switches on, not in a random scene (`white`).
    func white(_ places: [Place]) -> Bool { switchesOn && !isHumidifier(places) && !scene && kelvin != nil }

    /// What the colours are: kept, a random scene, or a white (`LOOKS`).
    enum Look: String, Equatable, CaseIterable {
        case keep, random, white

        var label: String {
            switch self {
            case .keep: "Keep colours"
            case .random: "Random scene"
            case .white: "White"
            }
        }
    }

    var look: Look { scene ? .random : kelvin != nil ? .white : .keep }

    /// A random scene and a white shut each other out. A white starts as Bright, brightness and all.
    mutating func choose(_ look: Look) {
        scene = look == .random
        kelvin = nil
        if look == .white { choose(preset: "Bright") }
    }

    /// A preset sets its white and its brightness.
    mutating func choose(preset name: String) {
        guard let preset = SheetLayout.presets.first(where: { $0.name == name }) else { return }
        kelvin = preset.kelvin
        brightness = preset.brightness
    }

    /// The preset the white and the brightness are exactly, if any is.
    var preset: String? { AutomationsLayout.presetOf(brightness: brightness, kelvin: kelvin)?.name }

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

    /// The scene collections; a press may also be for the one its button has picked.
    static func collections(_ snapshot: Snapshot, pressed: Bool = true) -> [Place] {
        (pressed && !snapshot.collections.isEmpty ? [Place(value: picked, label: AutomationsLayout.wherePicked)] : [])
            + snapshot.collections.map { Place(value: "collection:\($0.id)", label: $0.name) }
    }

    /// Everything a step can be for: what a target is named by.
    static func everywhere(_ snapshot: Snapshot) -> [Place] {
        places(snapshot) + collections(snapshot) + lights(snapshot) + humidifiers(snapshot)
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

    /// "Bedroom on", "Bedroom on and off", "Bedroom brighter"; for a random scene "Bedroom random scene" or "Bedroom
    /// random scene or off", for a white "Bedroom bright" or "Bedroom white or off"; for a scene collection "Picks
    /// Upstairs", "Upstairs next scene"; nil when the target is not among these places.
    private func does(_ places: [Place]) -> String? {
        guard let label = places.first(where: { $0.value == target })?.label else { return nil }
        if way == .pick { return "Picks \(label)" }
        let looks = dressed(places) ? "random scene" : white(places) ? (preset?.lowercased() ?? "white") : nil
        let how: String
        switch (looks, way) {
        case (let looks?, .toggle): how = "\(looks) or off"
        case (let looks?, _): how = looks
        case (nil, .toggle): how = "on and off"
        case (nil, .on): how = "on"
        case (nil, .off): how = "off"
        case (nil, .brighter): how = "brighter"
        case (nil, .dimmer): how = "dimmer"
        case (nil, .next): how = "next scene"
        case (nil, .previous): how = "previous scene"
        case (nil, .keep), (nil, .pick): how = "kept as a scene"
        }
        return "\(label) \(how)"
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
        if moves != 0 || own != nil {
            set = [:]
        } else if isHumidifier(places) {
            if on {
                set["mode"] = .string(mode)
                set[mode == "manual" ? "mist" : "targetHumidity"] = .number(Double(mode == "manual" ? mist : targetHumidity))
            }
        } else {
            if on, let brightness { set["brightness"] = .number(Double(brightness)) }
            if white(places), let kelvin { set["kelvin"] = .number(Double(kelvin)) }
            if fadeMs > 0 { set["transitionMs"] = .number(Double(fadeMs)) }
        }
        let parts = target.split(separator: ":", maxSplits: 1).map(String.init)
        guard parts.count == 2 else { return nil }
        var step: [String: JSONValue] = [parts[0]: .string(parts[1]), "set": .object(set)]
        if way == .toggle { step["toggle"] = .bool(true) }
        if way == .next || way == .previous { step["scene"] = .string(way.rawValue) }
        if way == .keep { step["keep"] = .string("new") }
        if moves != 0 { step["dim"] = .number(Double(moves * by)) }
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
