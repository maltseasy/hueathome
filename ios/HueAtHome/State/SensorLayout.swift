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

    /// The readings a sensor is charted by, and named by when it sees no one, in this order: its light, its CO₂.
    private static let main = ["illuminance", "co2"]

    /// The reading a sensor is charted by. Without light or CO₂ the page takes the first the server lists;
    /// a dictionary has no order, so here it is the first by key.
    static func mainKey(of sensor: Device) -> String? {
        let keys = sensor.capabilities.filter { $0.value.type == "number" && $0.value.access == "r" }.keys.sorted()
        return main.first(where: keys.contains) ?? keys.first
    }

    /// What a sensor says first: whether it sees someone, or else its main reading ("CO₂ 520 ppm").
    static func headline(_ sensor: Device) -> String {
        guard !sensor.isPresence, sensor.reachable, let key = mainKey(of: sensor),
            let reading = readings(of: sensor).first(where: { $0.key == key })
        else { return Words.sees(sensor) }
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
        let name = short[key] ?? capability.label ?? Words.capitalised(key)
        return capability.unit.map { "\(name) (\($0))" } ?? name
    }

    // ---- what it sees ----

    /// When the room will switch off, while it counts down to that: the sensor sees no one, a wait is
    /// set and a light is on. Nil otherwise.
    static func countdownEnd(_ sensor: Device, offAfterMs: Int?) -> Date? {
        guard sensor.reachable, sensor.state.occupied == false, let wait = offAfterMs, wait > 0,
            let since = sensor.since.flatMap(Moments.parse)
        else { return nil }
        return since.addingTimeInterval(Double(wait) / 1000)
    }

    /// "Someone here", "Empty · off in 4:32", "CO₂ 520 ppm".
    static func seen(_ sensor: Device, offAfterMs: Int?, now: Date) -> String {
        var text = headline(sensor)
        if let end = countdownEnd(sensor, offAfterMs: offAfterMs), end > now {
            text += " · off in " + minutes(end.timeIntervalSince(now) * 1000)
        }
        return text
    }

    /// "4:32", from milliseconds.
    static func minutes(_ ms: Double) -> String {
        "\(Int((ms / 60_000).rounded(.down))):" + String(format: "%02d", Int((ms / 1000).rounded(.down)) % 60)
    }

    // ---- what it measures ----

    /// Every number the sensor only measures, with the words it is given. The page lists them in the order
    /// the server wrote them; a dictionary has none, so the main ones come first and the rest by name.
    static func readings(of sensor: Device, state: Values? = nil) -> [Reading] {
        let state = state ?? sensor.state
        return sensor.capabilities
            .compactMap { key, capability -> Reading? in
                guard capability.type == "number", capability.access == "r", let number = state[key]?.doubleValue
                else { return nil }
                let label = short[key] ?? capability.label ?? Words.capitalised(key)
                // Rounded as the page rounds: halves go up, also below zero.
                let rounded = Int((number + 0.5).rounded(.down))
                return Reading(key: key, label: label, value: capability.unit.map { "\(rounded) \($0)" } ?? "\(rounded)")
            }
            .sorted { (rank($0.key), $0.label) < (rank($1.key), $1.label) }
    }

    private static func rank(_ key: String) -> Int { main.firstIndex(of: key) ?? main.count
    }

    // ---- its last hour ----

    /// The list with what the sensor says now added, unless that is what its last point says already.
    static func adding(_ sensor: Device, to list: [HourPoint], at now: Date = .now) -> [HourPoint] {
        if let last = list.last, last.reachable == sensor.reachable, last.state == sensor.state { return list }
        return list + [HourPoint(at: Moments.text(now), reachable: sensor.reachable, state: sensor.state)]
    }

    /// The hour as points to draw, with the reading `key` as the line: nothing before the hour began, and
    /// the last one held up to now.
    static func chart(_ list: [HourPoint], key: String?, now: Date) -> [ChartPoint] {
        let start = now.addingTimeInterval(-hour)
        var points = list.compactMap { entry -> ChartPoint? in
            guard let at = Moments.parse(entry.at) else { return nil }
            return ChartPoint(
                at: max(at, start), someone: entry.reachable && entry.state.occupied == true ? 1 : 0,
                value: entry.reachable ? key.flatMap { entry.state[$0]?.doubleValue } : nil)
        }
        if let last = points.last { points.append(ChartPoint(at: now, someone: last.someone, value: last.value)) }
        return points
    }

    /// A tick every quarter of an hour, the last one now.
    static func ticks(now: Date) -> [Date] {
        [3, 2, 1, 0].map { now.addingTimeInterval(-hour * Double($0) / 4) }
    }

    // ---- what it reported ----

    /// Each change it reported, newest first, saying only what changed.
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
            return before?.reachable != false ? FeedRow(at: at, words: "Not answering", big: true) : nil
        }
        let was = before?.reachable == true ? before?.state ?? [:] : [:]
        // A value that was missing is not one that was null, as in the page.
        let big = was["occupied"] != entry.state["occupied"]
        var words = big ? [Words.sees(reachable: true, state: entry.state)] : []
        for reading in readings(of: sensor, state: entry.state) where was[reading.key] != entry.state[reading.key] {
            words.append("\(reading.label) \(reading.value)")
        }
        return words.isEmpty ? nil : FeedRow(at: at, words: words.joined(separator: " · "), big: big)
    }
}
