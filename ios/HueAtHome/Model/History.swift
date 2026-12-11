import Foundation

/// One thing that happened to a device, as `GET /history` lists it, the latest first.
struct HistoryEntry: Decodable, Equatable {
    /// When, as the server wrote it (ISO 8601).
    var at: String
    var device: String
    /// `command` (sent from somewhere), `changed` (by something no command here made), `away` or `back`.
    var what: String
    /// Who sent a command: `page`, `iPhone app`, `API`, or a rule's own words such as `presence in Bedroom`.
    /// Nil for what a device did by itself.
    var by: String?
    /// What the command set, or what changed.
    var set: Values?
    /// Why a command failed.
    var error: String?
}

/// What a sensor said at one moment of its last hour, as `GET /devices/:id/hour` lists it, oldest first.
struct HourPoint: Decodable, Equatable {
    var at: String
    var reachable: Bool
    var state: Values
}

/// The server writes a moment as ISO 8601 with milliseconds ("2026-12-11T10:15:30.123Z").
enum Moments {
    static func parse(_ text: String) -> Date? {
        (try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
            ?? (try? Date(text, strategy: .iso8601))
    }

    static func text(_ date: Date) -> String {
        date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))
    }

    /// "9:05 AM" or "09:05", with seconds when asked: the hour and minute as the phone writes them.
    static func clock(_ date: Date, seconds: Bool = false, locale: Locale = .current, calendar: Calendar = .current) -> String {
        var style = Date.FormatStyle(
            date: .omitted, time: .omitted, locale: locale, calendar: calendar, timeZone: calendar.timeZone
        )
        .hour().minute()
        if seconds { style = style.second() }
        return date.formatted(style)
    }
}
