import Foundation

/// How the server's words, numbers and rules are put to a person, as the page puts them (web/api.js,
/// Sensor.jsx): one copy for every screen.
enum Words {
    /// `candle` becomes "Candle", `slow_fade` becomes "Slow fade" (`titled` in web/LightSheet.jsx).
    static func capitalised(_ word: String) -> String {
        let spaced = word.replacingOccurrences(of: "_", with: " ")
        return spaced.prefix(1).uppercased() + spaced.dropFirst()
    }

    /// What a hand does to a button or a knob, in the order a button's rows are in: only these have words
    /// (`PRESSES` in web/api.js).
    static let phrases: [(press: String, phrase: String)] = [
        ("rotate_left", "Turn left"), ("rotate_right", "Turn right"), ("single", "Press once"), ("double", "Press twice"),
        ("hold", "Press and hold"),
    ]

    /// A knob pushed in and turned says so, as a step of the white. On another remote these are keys of its own
    /// (`PUSHED` in web/api.js).
    static let pushed: [(press: String, phrase: String)] = [
        ("color_temperature_step_down", "Push and turn left"), ("color_temperature_step_up", "Push and turn right"),
    ]

    /// The words there are for `button`: the five, and for a knob the two more after them (`wordsOf`).
    static func words(for button: Device?) -> [(press: String, phrase: String)] {
        button?.isKnob == true ? phrases + pushed : phrases
    }

    /// What is done to a key of a remote with several, by the names Zigbee2MQTT gives it, in the order a key's rows
    /// are in (`DONE` in web/api.js).
    static let done: [(gesture: String, phrase: String)] = [
        ("single", "Press once"), ("double", "Press twice"), ("triple", "Press three times"), ("long", "Press and hold"),
        ("hold", "Press and hold"),
    ]

    /// The key of a remote with several that a press is of (`single_button_1`, `2_double`), and what was done to it:
    /// its place in `done`. Nil for any other press (`keyOf` in web/api.js).
    static func keyed(_ press: String) -> (key: Int, done: Int)? {
        let form = /(?:(single|double|triple|long|hold)_(?:button_)?(\d+)|(?:button_)?(\d+)_(single|double|triple|long|hold))/
        guard let match = press.wholeMatch(of: form),
            let key = (match.output.2 ?? match.output.3).flatMap({ Int($0) }),
            let gesture = match.output.1 ?? match.output.4,
            let place = done.firstIndex(where: { $0.gesture == gesture })
        else { return nil }
        return (key, place)
    }

    /// A press in one phrase: "Turn left", "Press once", for a knob "Push and turn left", for a key of several "Key 1,
    /// press once". Another model's own presses keep the names they come with, the underscores as spaces, after
    /// "Press". Said of the button it is a press of (`pressed` in web/api.js).
    static func pressed(_ press: String, by button: Device?) -> String {
        let (first, rest) = pressedParts(press, by: button)
        if keyed(press) != nil { return "\(first), \(rest.lowercased())" }
        return rest.isEmpty ? first : "\(first) \(rest)"
    }

    /// A press as its row leads with it, in two parts, the first large: "Turn" and "left"; of a key of several, the
    /// key and what was done to it, "Key 1" and "Press once" (`pressedParts` in web/api.js).
    static func pressedParts(_ press: String, by button: Device?) -> (verb: String, how: String) {
        if let keyed = keyed(press) { return ("Key \(keyed.key)", done[keyed.done].phrase) }
        let phrase =
            words(for: button).first { $0.press == press }?.phrase ?? "Press " + press.replacingOccurrences(of: "_", with: " ")
        let words = phrase.split(separator: " ", omittingEmptySubsequences: false)
        return (String(words[0]), words.dropFirst().joined(separator: " "))
    }

    /// What a presence sensor sees; a door, whether it is open: on Home its line has no name beside it
    /// (`sees` in web/api.js).
    static func sees(_ sensor: Device) -> String {
        sees(reachable: sensor.reachable, state: sensor.state, door: sensor.isDoor)
    }

    /// The same from what it last said: a sensor, or one point of its last hour.
    static func sees(reachable: Bool, state: Values, door: Bool = false) -> String {
        if !reachable { return "Sensor unreachable" }
        guard let occupied = state.occupied else { return "No reading yet" }
        if door { return occupied ? "Door open" : "Door closed" }
        return occupied ? "Someone there" : "No one there"
    }

    /// What a part of a lamp is called beside its lamp: its name without the words it shares with the lamp's
    /// parts (`siblings`, the part among them): "Floor lamp ring" is "Ring". A part keeps the name its lamp had
    /// when it was first seen, so the name the lamp has now may not be in it. Each part keeps at least one
    /// word; with no words shared (one part), the lamp's own name is taken off (`partName` in web/LightSheet.jsx).
    static func partName(_ part: Device, of lamp: String, among siblings: [Device]) -> String {
        let names = siblings.map { $0.name.components(separatedBy: " ") }
        func sharing(_ place: Int) -> Bool { names.allSatisfy { $0.count > place + 1 && $0[place] == names[0][place] } }
        var shared = 0
        while names.count > 1 && sharing(shared) { shared += 1 }
        if shared > 0 { return capitalised(part.name.components(separatedBy: " ").dropFirst(shared).joined(separator: " ")) }
        // Only the first time it is there, as the page's `replace` does.
        guard let found = part.name.range(of: lamp + " ") else { return capitalised(part.name) }
        return capitalised(part.name.replacingCharacters(in: found, with: ""))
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

    /// What a room does when its sensor sees someone come, and no one for a while, in a line; with `door`, one
    /// that only doors watch, when its door opens and closes (`presenceText` in web/Sensor.jsx).
    static func presenceText(
        _ rule: Presence?, door: Bool = false, locale: Locale = .current, calendar: Calendar = .current
    ) -> String {
        let rule = rule ?? Presence()
        var does: [String] = []
        if rule.on {
            func time(_ clock: String?) -> String { AutomationsLayout.time(clock ?? "", locale: locale, calendar: calendar) }
            let hours = rule.hasHours ? " between \(time(rule.from)) and \(time(rule.to))" : ""
            let dark = rule.darkBelowLx.map { " and it is under \(plain(.number($0))) lx" } ?? ""
            does.append("On when \(door ? "the door opens" : "someone comes in")" + hours + dark)
        }
        // A wait of none is one too: off at once.
        if let wait = rule.offAfterMs {
            // A rule that only switches off has named no door yet.
            let it = rule.on ? "it" : "the door"
            let after =
                wait > 0
                ? (door ? "\(duration(ms: wait)) after \(it) closes" : "after \(duration(ms: wait)) with no one")
                : (door ? "as \(it) closes" : "once no one is there")
            does.append("\(rule.on ? "off" : "Off") \(after)")
        }
        if !does.isEmpty { return does.joined(separator: ", ") }
        return door ? "Does nothing when the door opens or closes" : "Does nothing when someone comes or goes"
    }
}
