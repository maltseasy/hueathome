import Foundation

/// What happened to a light lately and who did it, in a few words (`History` in web/LightSheet.jsx).
enum HistoryLayout {
    private static let who = ["page": "from the page", "iPhone app": "from the iPhone app", "API": "by the API"]

    /// What a step set, in a few words: "On, 80%", "Off", "2700 K", "colour".
    static func said(_ set: Values?) -> String {
        guard let set else { return "Changed" }
        var words: [String] = []
        if let on = set["on"]?.boolValue { words.append(on ? "On" : "Off") }
        if let brightness = set["brightness"] { words.append("\(number(brightness))%") }
        if let kelvin = set["kelvin"], kelvin.doubleValue != nil, kelvin.doubleValue != 0 {
            words.append("\(number(kelvin)) K")
        } else if let color = set["color"], color.stringValue?.isEmpty == false {
            words.append("colour")
        }
        if let effect = set.effect, !effect.isEmpty { words.append(effect == "none" ? "no effect" : Words.capitalised(effect)) }
        if set["segments"] != nil, set["segments"] != .null { words.append("segment colours") }
        if let speed = set["speed"] { words.append("speed \(number(speed))") }
        if let occupied = set["occupied"]?.boolValue { words.append(occupied ? "Someone there" : "No one there") }
        if let mode = set.mode, !mode.isEmpty { words.append(HumidifierLayout.label(of: mode) ?? mode) }
        if let target = set["targetHumidity"] { words.append("to \(number(target))%") }
        if let mist = set["mist"] { words.append("mist \(number(mist))") }
        if let empty = set["tankEmpty"]?.boolValue { words.append(empty ? "Tank empty" : "Tank filled") }
        return words.isEmpty ? "Changed" : words.joined(separator: ", ")
    }

    private static func number(_ value: JSONValue) -> String {
        if let whole = value.intValue { return String(whole) }
        return value.doubleValue.map { String($0) } ?? ""
    }

    /// One line of the history: "On, 80% from the page", "Stopped answering".
    static func told(_ entry: HistoryEntry) -> String {
        switch entry.what {
        case "away": return "Stopped answering"
        case "back": return "Answering again"
        case "changed": return "\(said(entry.set)), changed elsewhere"
        default:
            let by = entry.by.map { who[$0] ?? "by \($0)" } ?? "by nobody"
            return "\(said(entry.set)) \(by)\(entry.error != nil ? ": failed" : "")"
        }
    }

    /// The colour a step set, to show beside it, unless it set a white.
    static func swatch(_ entry: HistoryEntry) -> String? {
        guard let color = entry.set?.color, entry.set?["kelvin"]?.doubleValue ?? 0 == 0 else { return nil }
        return color
    }

    /// "09:05", "Yesterday 09:05", "8 Dec 09:05".
    static func when(
        _ iso: String, now: Date = .now, calendar: Calendar = .current, locale: Locale = .current
    ) -> String {
        guard let date = Moments.parse(iso) else { return "" }
        let time = Moments.clock(date, locale: locale, calendar: calendar)
        let days = calendar.dateComponents(
            [.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)
        ).day ?? 0
        if days == 0 { return time }
        if days == 1 { return "Yesterday \(time)" }
        let day = date.formatted(
            Date.FormatStyle(date: .omitted, time: .omitted, locale: locale, calendar: calendar, timeZone: calendar.timeZone)
                .day().month(.abbreviated))
        return "\(day) \(time)"
    }
}
