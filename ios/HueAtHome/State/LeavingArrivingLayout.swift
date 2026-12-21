import Foundation

/// One of the two things the phone starts by itself: what runs when it leaves home or comes back, as a row of
/// Automations ("Coming and going" in web/Automations.jsx: "Leaving" with "home" beside it).
struct LocationRule: Equatable, Identifiable {
    var kind: Crossing
    /// The server's automation for it; nil while there is none.
    var automation: String?
    /// "Leaving", "Arriving": large, with "home" beside it.
    var word: String
    /// "Leaving home": its name, as the server has it.
    var name: String
    /// What it does, as the Automations rows say it: the whole home's name, then "off" or "on"; none where its name
    /// says that already.
    var does: String
    var enabled: Bool
    /// "Last ran 14:02", "Has not run yet", "Paused", or what to do while there is none.
    var status: String

    var id: String { kind.rawValue }
}

/// The block "Coming and going" of the Automations screen, with what only the phone has: where home is, and what
/// it still needs to tell when it leaves and arrives. Pure, so what is said and what is sent are tested.
struct LeavingArriving: Equatable {
    /// "Not set. …", or "150 m round the place saved on this phone".
    var home: String
    /// "Set home location", or "Change".
    var homeButton: String
    /// What the phone lacks to tell when it leaves and arrives; only said once home is set.
    var missing: LocationAccess.Missing?
    /// "2 reports not sent yet, since 08:14": what the server has not been told, which nothing else would show.
    var waiting: String?
    var rules: [LocationRule]
    /// "Home since 18:17", "Away since Yesterday 07:30": where the server last heard the phone was.
    var whereabouts: String
    /// Whether that is home.
    var athome: Bool
}

enum LeavingArrivingLayout {
    /// "Leaving", "Arriving".
    static func word(_ kind: Crossing) -> String {
        kind == .leave ? "Leaving" : "Arriving"
    }

    /// The name the automation is given: "Leaving home", "Arriving home".
    static func name(_ kind: Crossing) -> String {
        "\(word(kind)) home"
    }

    /// What each does at first: leaving switches every light off, arriving switches every light on.
    static func step(_ kind: Crossing) -> AutomationStep {
        AutomationStep(group: "all", device: nil, set: ["on": .bool(kind == .arrive)])
    }

    /// The automation for it as `POST /automations` takes it.
    static func newRule(_ kind: Crossing) -> JSONValue {
        .object([
            "name": .string(name(kind)),
            "when": .object(["location": .string(kind.rawValue)]),
            "actions": .array([.object(["group": .string("all"), "set": .object(["on": .bool(kind == .arrive)])])]),
        ])
    }

    /// The automations of one kind: the server may hold more than one, and the first is the row.
    static func automations(_ automations: [Automation], _ kind: Crossing) -> [Automation] {
        automations.filter { $0.when.location == kind.rawValue }
    }

    /// When that was, as the page says it (`when` in web/LightSheet.jsx): the time today, "Yesterday 18:30", and
    /// "9 Dec 18:30" for an earlier day.
    static func past(_ date: Date, now: Date = .now, calendar: Calendar = .current, locale: Locale = .current) -> String {
        let time = Moments.clock(date, locale: locale, calendar: calendar)
        let apart =
            calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day ?? 0
        if apart <= 0 { return time }
        if apart == 1 { return "Yesterday \(time)" }
        let style = DateFormatter()
        style.locale = locale
        style.calendar = calendar
        style.timeZone = calendar.timeZone
        style.setLocalizedDateFormatFromTemplate("dMMM")
        return "\(style.string(from: date)) \(time)"
    }

    /// Where the server last heard the phone was: "Home since 18:17", "Away since Yesterday 07:30"; "This phone has not
    /// said yet" before it has (the page says "The iPhone app has not said yet").
    static func whereabouts(
        _ reading: LocationReading?, now: Date = .now, calendar: Calendar = .current, locale: Locale = .current
    ) -> (text: String, athome: Bool) {
        guard let reading, let at = Moments.parse(reading.at), let kind = Crossing(rawValue: reading.event) else {
            return ("This phone has not said yet", false)
        }
        let since = past(at, now: now, calendar: calendar, locale: locale)
        return ("\(kind == .leave ? "Away" : "Home") since \(since)", kind == .arrive)
    }

    static func make(
        _ snapshot: Snapshot, home: HomeFence?, access: LocationAccess, unsent: [LocationReport] = [], now: Date = .now,
        calendar: Calendar = .current, locale: Locale = .current
    ) -> LeavingArriving {
        let rules = Crossing.allCases.map { kind -> LocationRule in
            let saved = automations(snapshot.automations, kind).first
            let steps = saved.map(AutomationsLayout.steps) ?? [step(kind)]
            let ran = saved?.lastRunAt.flatMap(Moments.parse)
            let status =
                saved == nil
                ? "Switch on to run it"
                : saved?.enabled != true
                    ? "Paused"
                    : ran.map { "Last ran \(past($0, now: now, calendar: calendar, locale: locale))" } ?? "Has not run yet"
            return LocationRule(
                kind: kind, automation: saved?.id, word: word(kind), name: saved?.name ?? name(kind),
                does: AutomationsLayout.saying(
                    steps.map { AutomationsLayout.doesText($0, in: snapshot) }.joined(separator: "; "),
                    named: saved?.name ?? name(kind)),
                enabled: saved?.enabled ?? false, status: status)
        }
        let spot = whereabouts(snapshot.home.location, now: now, calendar: calendar, locale: locale)
        return LeavingArriving(
            home: home.map { "\(HomeFence.text($0.radius)) round the place saved on this phone" }
                ?? "Not set. Leaving and arriving do nothing until it is.",
            homeButton: home == nil ? "Set home location" : "Change",
            missing: home == nil ? nil : access.missing,
            waiting: unsent.first.map {
                let count = unsent.count
                return "\(count) report\(count == 1 ? "" : "s") not sent yet, since "
                    + past($0.at, now: now, calendar: calendar, locale: locale)
            },
            rules: rules, whereabouts: spot.text, athome: spot.athome)
    }
}
