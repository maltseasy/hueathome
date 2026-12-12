import Foundation

/// One step of an automation: what it sends, and to whom (`{group|device, set}` in `actions`).
struct AutomationStep: Equatable {
    var group: String?
    var device: String?
    var set: Values
}

/// A room that follows its presence sensor, as Automations shows it (`Watched` in web/Automations.jsx).
struct WatchedRoom: Equatable, Identifiable {
    var room: LightGroup
    var sensor: Device
    /// "Bedside left, Bedside right · 3 on", "No lights · off".
    var detail: String
    /// How long the room waits before switching off, while a light in it is on: what the sensor counts down.
    var offAfterMs: Int?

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
    /// "23:30"; a timer's is when it rings.
    var clock: String
    /// Which days it runs on; nil for one that runs once.
    var days: [Day]?
    var daysText: String
    var name: String
    var does: String
    var enabled: Bool
    /// "Next today 23:30", "In 9 min", "Paused", "No longer runs".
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
    /// How long a room waits with no one in it before switching off, in seconds; none is never.
    static let waits: [Int?] = [nil, 10, 30, 60, 120, 300, 600, 900, 1800, 3600]
    /// What the form can show of a step; an automation with more is left to its API (`SIMPLE`).
    static let simpleKeys: Set<String> = ["on", "brightness", "transitionMs", "mode", "targetHumidity", "mist"]

    // ---- the words ----

    /// A wait in words: "10 s", "5 min", "1 hour", "1 h 30 min" (`duration` in web/api.js).
    static func duration(ms: Int) -> String {
        let seconds = Int((Double(ms) / 1000).rounded())
        if seconds < 60 { return "\(seconds) s" }
        let minutes = Int((Double(seconds) / 60).rounded())
        if minutes < 60 { return "\(minutes) min" }
        let (hours, rest) = (minutes / 60, minutes % 60)
        if rest > 0 { return "\(hours) h \(rest) min" }
        return hours == 1 ? "1 hour" : "\(hours) hours"
    }

    static func timerLabel(_ minutes: Int) -> String { duration(ms: minutes * 60_000) }

    /// The label of a wait: "Never", "10 s", "5 min", "1 hour".
    static func waitLabel(_ seconds: Int?) -> String {
        seconds.map { duration(ms: $0 * 1000) } ?? "Never"
    }

    /// The label of a fade: "At once", "5 min".
    static func fadeLabel(_ minutes: Int) -> String {
        minutes == 0 ? "At once" : duration(ms: minutes * 60_000)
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
        let time = clock(at, calendar: calendar)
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

    /// What a room does when its sensor sees someone come, and no one for a while, in a line
    /// (`presenceText` in web/Sensor.jsx).
    static func presenceText(_ presence: Presence?) -> String {
        var does: [String] = []
        if let presence, presence.on {
            let hours = presence.from != nil && presence.to != nil ? " between \(presence.from ?? "") and \(presence.to ?? "")" : ""
            does.append("On when someone comes in\(hours)")
        }
        if let after = presence?.offAfterMs, after > 0 {
            does.append("\(presence?.on == true ? "off" : "Off") after \(duration(ms: after)) with no one")
        }
        return does.isEmpty ? "Does nothing when someone comes or goes" : does.joined(separator: ", ")
    }

    /// "07:00" from a time of day, and back.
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
                set: object["set"]?.objectValue ?? [:])
        }
    }

    /// What one step does: "Office on · 60 % · fades over 15 min", "Humidifier on · Auto to 50%".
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
        var words = ["\(name ?? "A removed light") \(on ? "on" : "off")"]
        if on, let brightness = set.brightness, brightness != 0 { words.append("\(brightness) %") }
        if let mode = set.mode, let label = HumidifierLayout.label(of: mode) {
            if let mist = set.mist, mist != 0 {
                words.append("\(label) · mist \(mist)")
            } else {
                words.append(set.targetHumidity.map { "\(label) to \($0)%" } ?? label)
            }
        }
        if let fade = set["transitionMs"]?.intValue, fade != 0 { words.append("fades over \(duration(ms: fade))") }
        if !Set(set.keys).isSubset(of: simpleKeys) { words.append("and more") }
        return words.joined(separator: " · ")
    }

    /// Whether the form can show an automation whole: one step that switches, dims, fades or sets a
    /// humidifier, at a time or after a timer (`simple`).
    static func isSimple(_ automation: Automation) -> Bool {
        let when = automation.when
        guard when.time?.isEmpty == false || when.at?.isEmpty == false else { return false }
        guard automation.actions?.arrayValue?.count == 1, let step = steps(automation).first else { return false }
        return Set(step.set.keys).isSubset(of: simpleKeys)
    }

    // ---- the lists ----

    /// The rooms that follow a presence sensor, each with what is in it and what its sensor says.
    static func watched(_ snapshot: Snapshot) -> [WatchedRoom] {
        snapshot.groups.compactMap { room in
            let inside = snapshot.devices.filter { room.deviceIds.contains($0.id) }
            guard let sensor = inside.first(where: \.isPresence) else { return nil }
            let lights = inside.filter(\.switchesWithRoom)
            let on = lights.filter(\.isLit).count
            let names = lights.map(\.name).joined(separator: ", ")
            return WatchedRoom(
                room: room, sensor: sensor, detail: "\(names.isEmpty ? "No lights" : names) · \(on > 0 ? "\(on) on" : "off")",
                offAfterMs: on > 0 ? room.presence?.offAfterMs : nil)
        }
    }

    /// One automation as a row, in the server's order.
    static func row(
        _ automation: Automation, in snapshot: Snapshot, now: Date = .now, calendar: Calendar = .current
    ) -> ScheduleRow {
        let when = automation.when
        let at = when.at.flatMap(Moments.parse)
        let runs = when.time != nil || when.at != nil
        var status: String?
        if !runs {
            status = "No longer runs"
        } else if !automation.enabled {
            status = "Paused"
        } else if let at {
            status = "In \(duration(ms: max(Int(at.timeIntervalSince(now) * 1000), 60_000)))"
        } else if let next = automation.nextRunAt, !next.isEmpty {
            status = "Next \(whenNext(next, now: now, calendar: calendar))"
        }
        return ScheduleRow(
            id: automation.id,
            clock: at.map { clock($0, calendar: calendar) } ?? when.time ?? "–",
            days: when.at == nil ? days.map { ScheduleRow.Day(name: $0, set: (when.days ?? days).contains($0)) } : nil,
            daysText: daysText(when.days),
            name: automation.name,
            does: steps(automation).map { doesText($0, in: snapshot) }.joined(separator: "; "),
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
    var brightness = 100
    var fadeMs = 0
    /// A humidifier's: its mode, and the level that mode takes.
    var mode = "sleep"
    var targetHumidity = 50
    var mist = 3
    /// When the saved timer being changed rings (ISO 8601).
    var rings: String?

    init() {}

    /// A saved automation as the form holds it (`formOf`): a timer keeps its time unless a length is picked.
    init(_ automation: Automation) {
        let step = AutomationsLayout.steps(automation).first
        let set = step?.set ?? [:]
        name = automation.name
        timer = automation.when.at != nil
        time = automation.when.time ?? "07:00"
        days = Set(automation.when.days ?? AutomationsLayout.days)
        minutes = timer ? nil : 30
        rings = automation.when.at
        target = step?.group.map { "group:\($0)" } ?? "device:\(step?.device ?? "")"
        on = set["on"]?.boolValue != false
        brightness = set.brightness ?? 100
        fadeMs = set["transitionMs"]?.intValue ?? 0
        mode = set.mode ?? mode
        targetHumidity = set.targetHumidity ?? targetHumidity
        mist = set.mist ?? mist
    }

    /// A timer whose time stays: saved, and no new length picked.
    var kept: Bool { timer && minutes == nil && rings != nil }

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

    /// The lights one at a time: no sensors, humidifiers or parts of a lamp.
    static func lights(_ snapshot: Snapshot) -> [Place] {
        snapshot.devices.filter { $0.parent == nil && $0.switchesWithRoom }.map { Place(value: "device:\($0.id)", label: $0.name) }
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

    /// Named after what it does, unless a name is typed: "Bedroom on at 07:00". Nil when the target
    /// was removed meanwhile, or a timer has neither a length nor a time to keep.
    func suggestedName(_ places: [Place]) -> String? {
        guard let label = places.first(where: { $0.value == target })?.label else { return nil }
        let when: String
        if !timer {
            when = "at \(time)"
        } else if let minutes {
            when = "in \(AutomationsLayout.timerLabel(minutes))"
        } else if kept {
            when = "later"
        } else {
            return nil
        }
        return "\(label) \(on ? "on" : "off") \(when)"
    }

    /// Whether Save does anything.
    func canSave(_ places: [Place]) -> Bool {
        suggestedName(places) != nil && (timer || !days.isEmpty)
    }

    /// The body `POST /automations` and `PATCH /automations/{id}` take, or nil when the target is gone. A
    /// timer that keeps its time sends none, so the saved one stays.
    func body(_ places: [Place]) -> JSONValue? {
        guard let named = suggestedName(places) else { return nil }
        let typed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let chosen = NameField.limited(typed.isEmpty ? named : typed)
        var set: [String: JSONValue] = ["on": .bool(on)]
        if isHumidifier(places) {
            if on {
                set["mode"] = .string(mode)
                set[mode == "manual" ? "mist" : "targetHumidity"] = .number(Double(mode == "manual" ? mist : targetHumidity))
            }
        } else {
            if on { set["brightness"] = .number(Double(brightness)) }
            if fadeMs > 0 { set["transitionMs"] = .number(Double(fadeMs)) }
        }
        let parts = target.split(separator: ":", maxSplits: 1).map(String.init)
        guard parts.count == 2 else { return nil }
        var body: [String: JSONValue] = [
            "name": .string(chosen),
            "actions": .array([.object([parts[0]: .string(parts[1]), "set": .object(set)])]),
        ]
        if timer {
            if let minutes { body["when"] = .object(["inMs": .number(Double(minutes * 60000))]) }
        } else {
            var when: [String: JSONValue] = ["time": .string(time)]
            if days.count < 7 { when["days"] = .array(AutomationsLayout.days.filter(days.contains).map(JSONValue.string)) }
            body["when"] = .object(when)
        }
        return .object(body)
    }
}
