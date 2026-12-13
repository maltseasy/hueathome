import Foundation

/// When this copy of the app stops opening, as the provisioning profile it was installed with says: one signed with
/// a free Apple Account lasts 7 days. The Simulator has none.
enum Install {
    static let expiry: Date? = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision")
        .flatMap { try? Data(contentsOf: $0) }
        .flatMap { expiry(in: $0) }

    /// How long before it stops that Home says so.
    static let warning: TimeInterval = 36 * 3600

    /// A profile's `ExpirationDate`. The file is a signed envelope with a property list in the clear inside it.
    static func expiry(in profile: Data) -> Date? {
        guard let start = profile.range(of: Data("<?xml".utf8)),
            let end = profile.range(of: Data("</plist>".utf8), in: start.lowerBound..<profile.endIndex),
            let list = try? PropertyListSerialization.propertyList(
                from: profile[start.lowerBound..<end.upperBound], format: nil)
        else { return nil }
        return (list as? [String: Any])?["ExpirationDate"] as? Date
    }

    /// The day it stops, as Settings says it: "Saturday 19 December".
    static func day(_ expiry: Date, locale: Locale = .current, calendar: Calendar = .current) -> String {
        expiry.formatted(style(locale, calendar).weekday(.wide).day().month(.wide))
    }

    /// What Home says in the last day and a half: "This app stops opening tomorrow. Reinstall it from the Mac." Nil
    /// before that. 36 hours can reach past tomorrow: the day is then named.
    static func notice(_ expiry: Date, now: Date, locale: Locale = .current, calendar: Calendar = .current) -> String? {
        guard expiry.timeIntervalSince(now) < warning else { return nil }
        let days = calendar.dateComponents(
            [.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: expiry)
        ).day ?? 0
        let day =
            days <= 0 ? "today" : days == 1 ? "tomorrow" : "on \(expiry.formatted(style(locale, calendar).weekday(.wide)))"
        return "This app stops opening \(day). Reinstall it from the Mac."
    }

    private static func style(_ locale: Locale, _ calendar: Calendar) -> Date.FormatStyle {
        Date.FormatStyle(date: .omitted, time: .omitted, locale: locale, calendar: calendar, timeZone: calendar.timeZone)
    }
}
