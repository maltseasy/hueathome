import Foundation

/// What happened to a light lately and who did it, in a few words (`History` in web/LightSheet.jsx).
enum HistoryLayout {
    private static let who = ["page": "from the page", "iPhone app": "from the iPhone app", "API": "by the API"]

    /// What a step set, in a few words and in this order: "On, 80%", "Off", "2,700 K", "colour", "Sleep, to 50%",
    /// "Tank empty"; what a `door` saw as a door's, "Opened" and "Closed" (`said`).
    static func said(_ set: Values?, door: Bool = false, locale: Locale = .current) -> String {
        guard let set else { return "Changed" }
        var words: [String] = []
        if let on = set["on"] { words.append(on == .bool(true) ? "On" : "Off") }
        if let brightness = set["brightness"] { words.append("\(Words.plain(brightness))%") }
        if let kelvin = set["kelvin"]?.doubleValue, kelvin != 0 {
            words.append("\(Words.whole(Int(kelvin.rounded()), locale: locale)) K")
        } else if let color = set.color, !color.isEmpty {
            words.append("colour")
        }
        if let effect = set.effect, !effect.isEmpty { words.append(effect == "none" ? "no effect" : Words.capitalised(effect)) }
        if set["segments"] != nil, set["segments"] != .null { words.append("segment colours") }
        if let speed = set["speed"] { words.append("speed \(Words.plain(speed))") }
        if let occupied = set["occupied"] {
            let seen = door ? ["Opened", "Closed"] : ["Someone there", "No one there"]
            words.append(seen[occupied == .bool(true) ? 0 : 1])
        }
        // A humidifier's: a mode this app does not know is said as it is.
        if let mode = set.mode, !mode.isEmpty { words.append(Humidifier.name(of: mode) ?? mode) }
        if let target = set["targetHumidity"] { words.append("to \(Words.plain(target))%") }
        if let mist = set["mist"] { words.append("mist \(Words.plain(mist))") }
        if let tank = set["tankEmpty"] { words.append(tank == .bool(true) ? "Tank empty" : "Tank filled") }
        return words.isEmpty ? "Changed" : words.joined(separator: ", ")
    }

    /// How many rows the panel shows.
    static let latest = 8

    /// The latest rows of a device's history: what happened to it, and to a lamp's parts, each starting with
    /// the part's name.
    static func rows(_ entries: [HistoryEntry], of device: Device, parts: [Device]) -> [(entry: HistoryEntry, words: String)] {
        entries.prefix(latest).map { entry in
            guard let part = parts.first(where: { $0.id == entry.device }) else {
                return (entry, told(entry, of: device))
            }
            return (entry, "\(Words.partName(part, of: device.name, among: parts)): \(told(entry, of: part))")
        }
    }

    // ---- the whole home's ----

    /// How many things Settings lists under "Recent activity", and how many after "Show more".
    static let recent = 10
    static let more = 50
    /// A lamp that stops answering is an entry for it and one for each part, which are not listed: this many are
    /// asked for each one that is.
    static let askedPerRow = 4

    struct ActivityRow: Equatable {
        var entry: HistoryEntry
        var name: String
        var words: String
    }

    /// What Settings lists of what happened anywhere at home, and whether to offer "Show more" (`Recent` in
    /// web/Settings.jsx): the latest `rows`, less a lamp's parts stopping and starting to answer, which its own
    /// entry says once.
    static func activity(_ entries: [HistoryEntry], rows: Int, in snapshot: Snapshot, locale: Locale = .current)
        -> (rows: [ActivityRow], more: Bool)
    {
        let devices = Dictionary(snapshot.devices.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let listed = entries.filter { !(($0.what == "away" || $0.what == "back") && devices[$0.device]?.parent != nil) }
        let shown = listed.prefix(rows).map { entry in
            let device = devices[entry.device]
            return ActivityRow(
                entry: entry, name: device?.name ?? "A removed device", words: told(entry, of: device, locale: locale))
        }
        // More were fetched than are shown, or the fetch came back full: there may be older ones.
        return (shown, rows == recent && (listed.count > recent || entries.count == askedPerRow * rows))
    }

    // ---- one line ----

    /// One line of the history: "On, 80% from the page", "Stopped answering". What only the device itself can
    /// say (someone there, an empty tank) was not changed from elsewhere.
    static func told(_ entry: HistoryEntry, of device: Device? = nil, locale: Locale = .current) -> String {
        switch entry.what {
        case "away": return "Stopped answering"
        case "back": return "Answering again"
        case "changed":
            let own = (entry.set.map { Array($0.keys) } ?? []).allSatisfy { device?.capabilities[$0]?.access == "r" }
            let words = said(entry.set, door: device?.isDoor == true, locale: locale)
            return sentence(words + (own ? "" : ", changed elsewhere"))
        default:
            let by = entry.by.map { who[$0] ?? "by \($0)" } ?? "by nobody"
            return sentence("\(said(entry.set, locale: locale)) \(by)\(entry.error != nil ? ": failed" : "")")
        }
    }

    /// A step's words may begin with any of what it set ("colour", "mist 2"): a line starts with a capital.
    private static func sentence(_ words: String) -> String { words.prefix(1).uppercased() + words.dropFirst() }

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
