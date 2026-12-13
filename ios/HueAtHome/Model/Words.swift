import Foundation

/// How the server's words, numbers and rules are put to a person, as the page puts them (web/api.js,
/// Sensor.jsx): one copy for every screen.
enum Words {
    /// `candle` becomes "Candle", `slow_fade` becomes "Slow fade" (`titled` in web/LightSheet.jsx).
    static func capitalised(_ word: String) -> String {
        let spaced = word.replacingOccurrences(of: "_", with: " ")
        return spaced.prefix(1).uppercased() + spaced.dropFirst()
    }

    /// What a presence sensor sees (`sees` in web/api.js).
    static func sees(_ sensor: Device) -> String { sees(reachable: sensor.reachable, state: sensor.state) }

    /// The same from what it last said: a sensor, or one point of its last hour.
    static func sees(reachable: Bool, state: Values) -> String {
        if !reachable { return "Sensor not answering" }
        guard let occupied = state.occupied else { return "No reading yet" }
        return occupied ? "Someone there" : "No one there"
    }

    /// What a part of a lamp is called beside its lamp: "Floor lamp ring" is "Ring".
    static func partName(_ part: Device, of lamp: String) -> String {
        capitalised(part.name.replacingOccurrences(of: lamp + " ", with: ""))
    }

    /// A value with its unit: "70%", "2700 K".
    static func measure(_ value: String, _ unit: String?) -> String {
        guard let unit else { return value }
        return unit == "%" ? value + unit : "\(value) \(unit)"
    }

    /// "1 light", "3 lights".
    static func plural(_ count: Int, _ word: String) -> String { "\(count) \(word)\(count == 1 ? "" : "s")" }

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

    /// A whole number as the phone writes it, grouped: "2,700" (`toLocaleString` on the page).
    static func whole(_ value: Int, locale: Locale = .current) -> String {
        value.formatted(.number.locale(locale))
    }

    /// A number the server sent, as the page prints it: "44", "44.5"; anything else is "".
    static func plain(_ value: JSONValue) -> String {
        guard let number = value.doubleValue else { return "" }
        return Int(exactly: number).map(String.init) ?? String(number)
    }

    /// What a room does when its sensor sees someone come, and no one for a while, in a line
    /// (`presenceText` in web/Sensor.jsx).
    static func presenceText(_ rule: Presence?, locale: Locale = .current, calendar: Calendar = .current) -> String {
        let rule = rule ?? Presence()
        var does: [String] = []
        if rule.on {
            func time(_ clock: String?) -> String { AutomationsLayout.time(clock ?? "", locale: locale, calendar: calendar) }
            let hours = rule.hasHours ? " between \(time(rule.from)) and \(time(rule.to))" : ""
            let dark = rule.darkBelowLx.map { " and it is under \(plain(.number($0))) lx" } ?? ""
            does.append("On when someone comes in" + hours + dark)
        }
        if let wait = rule.offAfterMs, wait > 0 {
            does.append("\(rule.on ? "off" : "Off") after \(duration(ms: wait)) with no one")
        }
        return does.isEmpty ? "Does nothing when someone comes or goes" : does.joined(separator: ", ")
    }
}
