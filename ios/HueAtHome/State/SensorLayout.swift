import Foundation

/// What a sensor's panel says, as the page works it out (web/Sensor.jsx): what it sees and since when,
/// what else it measures, its last hour and the changes it reported. Pure, so every word has a test.
enum SensorLayout {
    struct Reading: Equatable, Identifiable {
        var key: String
        var label: String
        var value: String
        var id: String { key }
    }

    /// One line of what the sensor reported.
    struct FeedRow: Equatable {
        var at: Date
        var words: String
        /// Someone coming or going, or the sensor going quiet, stands out from its readings.
        var big: Bool
    }

    /// One moment of the last hour as the chart draws it.
    struct ChartPoint: Equatable {
        var at: Date
        /// 1 while someone was there.
        var someone: Double
        /// The sensor's main reading, when there was one to read.
        var value: Double?
    }

    static let hour: TimeInterval = 3600

    /// Short names for the readings a sensor here has; any other keeps the name its driver gives it.
    private static let short = ["illuminance": "Light", "total_volatile_organic_compounds": "Air (VOCs)"]

    /// The order readings go in. The page keeps the server's, which is the order a sensor reports them in
    /// (an Aranet4: CO₂, temperature, humidity, pressure, battery); a dictionary has none, so these come
    /// first, in this order, and the rest by name. Light and CO₂ lead: a sensor is charted by the first.
    private static let order = ["illuminance", "co2", "temperature", "humidity", "pressure", "battery"]

    private static func label(_ key: String, _ capability: Capability) -> String {
        short[key] ?? capability.label ?? Words.capitalised(key)
    }

    private static func precedes(_ a: (key: String, label: String), _ b: (key: String, label: String)) -> Bool {
        func rank(_ key: String) -> Int { order.firstIndex(of: key) ?? order.count }
        return (rank(a.key), a.label, a.key) < (rank(b.key), b.label, b.key)
    }

    /// The reading a sensor is charted by, and named by when it sees no one: its light, its CO₂, or else the
    /// first it measures.
    static func mainKey(of sensor: Device) -> String? {
        sensor.capabilities
            .filter { $0.value.type == "number" && $0.value.access == "r" }
            .map { (key: $0.key, label: label($0.key, $0.value)) }
            .min(by: precedes)?.key
    }

    /// What a sensor says first: whether it sees someone, or else its main reading ("CO₂ 520 ppm"). A button says
    /// its battery, and until it has told that, what it is ("Button", or "Knob" where it is turned too).
    static func headline(_ sensor: Device) -> String {
        guard !sensor.isPresence, sensor.reachable, let key = mainKey(of: sensor),
            let reading = readings(of: sensor).first(where: { $0.key == key })
        else { return sensor.isButton && sensor.reachable ? (sensor.isKnob ? "Knob" : "Button") : Words.sees(sensor) }
        return "\(reading.label) \(reading.value)"
    }

    /// The readings the panel lists under what the sensor says first: all, less the one it leads with.
    static func listed(of sensor: Device) -> [Reading] {
        let lead = sensor.isPresence ? nil : mainKey(of: sensor)
        return readings(of: sensor).filter { $0.key != lead }
    }

    /// The main reading's name with its unit, as the chart's legend says it: "Light (lx)".
    static func chartLabel(of sensor: Device) -> String? {
        guard let key = mainKey(of: sensor), let capability = sensor.capabilities[key] else { return nil }
        let name = label(key, capability)
        return capability.unit.map { "\(name) (\($0))" } ?? name
    }

    // ---- what it sees ----

    /// When the room will switch off, while it counts down to that: the sensor sees no one, a wait is set
    /// and a light is on. The time is the server's own (`offAt`). Nil otherwise. A wait of none is a wait too:
    /// one changed to it while the room counts down lets that count run out (`Seen`).
    static func countdownEnd(_ sensor: Device, offAfterMs: Int?) -> Date? {
        guard sensor.reachable, sensor.state.occupied == false, offAfterMs != nil else { return nil }
        return sensor.offAt.flatMap(Moments.parse)
    }

    /// What a sensor says, and where someone coming switched nothing on because it is light enough, that too:
    /// "Someone there · too light to switch on (80 lx)". The server's own conditions (`sensed` in
    /// src/automations.js). `off`: its room's rule, given only while a light in it answers and none is on.
    static func says(
        _ sensor: Device, off: Presence?, now: Date = .now, calendar: Calendar = .current, locale: Locale = .current
    ) -> String {
        guard sensor.reachable, sensor.state.occupied == true, let rule = off, rule.on,
            within(rule.from, rule.to, at: AutomationsLayout.clock(now, calendar: calendar)),
            let limit = rule.darkBelowLx, let lux = sensor.state.illuminance, lux >= limit
        else { return headline(sensor) }
        // Rounded as the readings are.
        let level = Words.whole(Int((lux + 0.5).rounded(.down)), locale: locale)
        return "\(headline(sensor)) · too light to switch on (\(level) lx)"
    }

    /// Whether a time of day is between two "HH:MM" times, also across midnight. Without both it always is.
    static func within(_ from: String?, _ to: String?, at time: String) -> Bool {
        guard let from, let to, !from.isEmpty, !to.isEmpty else { return true }
        return from <= to ? from <= time && time < to : time >= from || time < to
    }

    /// "Someone there", "No one there · off in 4:32", "CO₂ 520 ppm".
    static func seen(_ sensor: Device, offAfterMs: Int?, off: Presence? = nil, now: Date) -> String {
        var text = says(sensor, off: off, now: now)
        if let end = countdownEnd(sensor, offAfterMs: offAfterMs), end > now {
            text += " · off in " + minutes(end.timeIntervalSince(now) * 1000)
        }
        return text
    }

    /// "4:32", from milliseconds.
    static func minutes(_ ms: Double) -> String {
        "\(Int((ms / 60_000).rounded(.down))):" + String(format: "%02d", Int((ms / 1000).rounded(.down)) % 60)
    }

    /// A sensor's Home tile as VoiceOver reads it: its name, what it says first, its other readings and since
    /// when (`SensorTile` in web/Tile.jsx). The countdown, which changes each second, is left out.
    static func spoken(_ sensor: Device, off: Presence? = nil) -> String {
        var words = [sensor.name, says(sensor, off: off)]
        if sensor.reachable {
            words += listed(of: sensor).map { "\($0.label) \($0.value)" }
            if let since = sensor.since.flatMap(Moments.parse) { words.append("since \(Moments.clock(since))") }
        }
        return words.joined(separator: ", ")
    }

    // ---- what it measures ----

    /// Every number the sensor only measures, with the words it is given, in `order`: "Pressure", "1,004 hPa".
    static func readings(of sensor: Device, state: Values? = nil, locale: Locale = .current) -> [Reading] {
        let state = state ?? sensor.state
        return sensor.capabilities
            .compactMap { key, capability -> Reading? in
                guard capability.type == "number", capability.access == "r", let number = state[key]?.doubleValue
                else { return nil }
                // Rounded as the page rounds, halves up also below zero; then grouped as the phone groups.
                let value = Words.whole(Int((number + 0.5).rounded(.down)), locale: locale)
                return Reading(key: key, label: label(key, capability), value: Words.measure(value, capability.unit))
            }
            .sorted { precedes(($0.key, $0.label), ($1.key, $1.label)) }
    }

    // ---- its last hour ----

    /// What the chart's band is called: who was there, or when a door stood open.
    static func band(of sensor: Device) -> String { sensor.isDoor ? "Open" : "Someone there" }

    /// The list with what the sensor says now added, unless that is what its last point says already.
    static func adding(_ sensor: Device, to list: [HourPoint], at now: Date = .now) -> [HourPoint] {
        if let last = list.last, last.reachable == sensor.reachable, last.state == sensor.state { return list }
        return list + [HourPoint(at: Moments.text(now), reachable: sensor.reachable, state: sensor.state)]
    }

    /// The hour as points to draw, with the reading `key` as the line: what was so when the hour began, drawn
    /// from its start, then each change, and the last one held up to now.
    static func chart(_ list: [HourPoint], key: String?, now: Date) -> [ChartPoint] {
        let start = now.addingTimeInterval(-hour)
        var points: [ChartPoint] = []
        for entry in list {
            guard let at = Moments.parse(entry.at) else { continue }
            // Of what came before the hour only the last is drawn: more at its start would pile up there.
            if at <= start { points.removeAll() }
            points.append(
                ChartPoint(
                    at: max(at, start), someone: entry.reachable && entry.state.occupied == true ? 1 : 0,
                    value: entry.reachable ? key.flatMap { entry.state[$0]?.doubleValue } : nil))
        }
        if let last = points.last { points.append(ChartPoint(at: now, someone: last.someone, value: last.value)) }
        return points
    }

    /// A tick every quarter of an hour, the last one now.
    static func ticks(now: Date) -> [Date] {
        [3, 2, 1, 0].map { now.addingTimeInterval(-hour * Double($0) / 4) }
    }

    // ---- what it reported ----

    /// Each change it reported, newest first, saying only what changed. A sensor that sees people lists their
    /// comings and goings and its own silences, with what it read then: its readings change every half minute
    /// and would bury those. One that only measures lists a reading when what is written of it changes.
    static func feed(_ sensor: Device, _ list: [HourPoint]) -> [FeedRow] {
        var rows: [FeedRow] = []
        for (index, entry) in list.enumerated() {
            if let row = said(sensor, before: index > 0 ? list[index - 1] : nil, entry) { rows.append(row) }
        }
        return rows.reversed()
    }

    private static func said(_ sensor: Device, before: HourPoint?, _ entry: HourPoint) -> FeedRow? {
        guard let at = Moments.parse(entry.at) else { return nil }
        if !entry.reachable {
            return before?.reachable != false ? FeedRow(at: at, words: "Unreachable", big: true) : nil
        }
        let was = before?.reachable == true ? before?.state ?? [:] : [:]
        // Someone coming or going, or the sensor going quiet, stands out from its readings.
        // A value that was missing is not one that was null, as in the page.
        let big = was["occupied"] != entry.state["occupied"]
        if sensor.isPresence && !big { return nil }
        let old = written(sensor, was)
        var words = big ? [Words.sees(reachable: true, state: entry.state, door: sensor.isDoor)] : []
        for reading in readings(of: sensor, state: entry.state) where old[reading.key] != written(reading) {
            words.append(written(reading))
        }
        return words.isEmpty ? nil : FeedRow(at: at, words: words.joined(separator: " · "), big: big)
    }

    /// What is written of a reading ("Light 11 lx"): the feed lists a reading when this changes, not when the
    /// number behind it does.
    private static func written(_ reading: Reading) -> String { "\(reading.label) \(reading.value)" }

    /// What is written of each reading in a state, by its key.
    private static func written(_ sensor: Device, _ state: Values) -> [String: String] {
        Dictionary(uniqueKeysWithValues: readings(of: sensor, state: state).map { ($0.key, written($0)) })
    }
}
