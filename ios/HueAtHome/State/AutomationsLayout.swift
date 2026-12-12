import Foundation

/// The words and the form of the Automations tab (web/Automations.jsx), and the presence rule's
/// choices (web/Sensor.jsx). Pure, so what is said and what is sent are tested.
enum AutomationsLayout {
    static let days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
    /// A timer's lengths, in minutes.
    static let timers = [5, 10, 15, 30, 60, 120]
    /// How long a lamp takes to get there, in minutes; none is instant.
    static let fades = [0, 1, 5, 15, 30]
    /// How long a room waits with no one in it before switching off, in milliseconds as a rule keeps
    /// `offAfterMs`; none is never (`AFTER` in web/Sensor.jsx).
    static let waits: [Int?] = [nil, 10_000, 30_000, 60_000, 120_000, 300_000, 600_000, 900_000, 1_800_000, 3_600_000]

    /// The label of a wait: "Never", "10 s", "5 min", "1 hour".
    static func waitLabel(_ ms: Int?) -> String {
        ms.map { Words.duration(ms: $0) } ?? "Never"
    }

    /// The label of a fade: "Instant", "5 min".
    static func fadeLabel(_ minutes: Int) -> String {
        minutes == 0 ? "Instant" : Words.duration(ms: minutes * 60_000)
    }

    /// "07:00 on mon, tue", "Once at …", or "No longer runs" for one saved for something the server no
    /// longer does.
    static func whenText(_ when: Automation.When, calendar: Calendar = .current) -> String {
        if let at = when.at {
            guard let date = Moments.parse(at) else { return "No longer runs" }
            let style = DateFormatter()
            style.dateStyle = .medium
            style.timeStyle = .short
            return "Once at \(style.string(from: date))"
        }
        guard let time = when.time else { return "No longer runs" }
        let some = (when.days?.isEmpty == false && (when.days?.count ?? 7) < 7) ? " on \(when.days?.joined(separator: ", ") ?? "")" : ""
        return time + some
    }

    /// "Next: Fri 11:30 PM", or nothing for one that will not run again.
    static func nextText(_ iso: String?) -> String? {
        guard let iso, let date = iso.isEmpty ? nil : Moments.parse(iso) else { return nil }
        let style = DateFormatter()
        style.setLocalizedDateFormatFromTemplate("EEE jmm")
        return "Next: \(style.string(from: date))"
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
}

/// A new automation as the form holds it, with every choice in view: when, on or off, which lights,
/// how bright, how slowly.
struct AutomationForm: Equatable {
    static let allLights = "group:all"

    var name = ""
    var timer = false
    var time = "07:00"
    var days: Set<String> = Set(AutomationsLayout.days)
    var minutes = 30
    /// `group:<id>` or `device:<id>`.
    var target = Self.allLights
    var on = true
    var brightness = 100
    var fade = 0

    /// A place the automation can go: all lights, a room, or one light.
    struct Place: Equatable, Identifiable {
        var value: String
        var label: String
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

    /// Named after what it does, unless a name is typed: "Bedroom on at 07:00". Nil when the target
    /// was removed meanwhile.
    func suggestedName(_ places: [Place]) -> String? {
        guard let label = places.first(where: { $0.value == target })?.label else { return nil }
        let when = timer ? "in \(Words.duration(ms: minutes * 60_000))" : "at \(time)"
        return "\(label) \(on ? "on" : "off") \(when)"
    }

    /// Whether Save does anything.
    func canSave(_ places: [Place]) -> Bool {
        suggestedName(places) != nil && (timer || !days.isEmpty)
    }

    /// The body `POST /automations` takes, or nil when the target is gone.
    func body(_ places: [Place]) -> JSONValue? {
        guard let named = suggestedName(places) else { return nil }
        let typed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let chosen = NameField.limited(typed.isEmpty ? named : typed)
        let when: JSONValue
        if timer {
            when = .object(["inMs": .number(Double(minutes * 60000))])
        } else {
            var object: [String: JSONValue] = ["time": .string(time)]
            if days.count < 7 {
                object["days"] = .array(AutomationsLayout.days.filter(days.contains).map(JSONValue.string))
            }
            when = .object(object)
        }
        var set: [String: JSONValue] = ["on": .bool(on)]
        if on { set["brightness"] = .number(Double(brightness)) }
        if fade > 0 { set["transitionMs"] = .number(Double(fade * 60000)) }
        let parts = target.split(separator: ":", maxSplits: 1).map(String.init)
        guard parts.count == 2 else { return nil }
        return .object([
            "name": .string(chosen),
            "when": when,
            "actions": .array([.object([parts[0]: .string(parts[1]), "set": .object(set)])]),
        ])
    }
}
