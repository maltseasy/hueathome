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
        /// The light level, when there was one to read.
        var light: Double?
    }

    static let hour: TimeInterval = 3600

    /// Short names for the readings a sensor here has; any other keeps the name Zigbee2MQTT gives it.
    private static let short = ["illuminance": "Light", "total_volatile_organic_compounds": "Air (VOCs)"]

    // ---- what it sees ----

    /// When the room will switch off, while it counts down to that: the sensor sees no one, a wait is
    /// set and a light is on. Nil otherwise.
    static func countdownEnd(_ sensor: Device, offAfterMs: Int?) -> Date? {
        guard sensor.reachable, sensor.state.occupied == false, let wait = offAfterMs, wait > 0,
            let since = sensor.since.flatMap(Moments.parse)
        else { return nil }
        return since.addingTimeInterval(Double(wait) / 1000)
    }

    /// "Someone here", "Empty · off in 4:32".
    static func seen(_ sensor: Device, offAfterMs: Int?, now: Date) -> String {
        var text = Words.sees(sensor)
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
    /// the server wrote them; a dictionary has none, so the light comes first and the rest by name.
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
            .sorted { ($0.key == "illuminance" ? 0 : 1, $0.label) < ($1.key == "illuminance" ? 0 : 1, $1.label) }
    }

    // ---- its last hour ----

    /// The list with what the sensor says now added, unless that is what its last point says already.
    static func adding(_ sensor: Device, to list: [HourPoint], at now: Date = .now) -> [HourPoint] {
        if let last = list.last, last.reachable == sensor.reachable, last.state == sensor.state { return list }
        return list + [HourPoint(at: Moments.text(now), reachable: sensor.reachable, state: sensor.state)]
    }

    /// The hour as points to draw: nothing before the hour began, and the last one held up to now.
    static func chart(_ list: [HourPoint], now: Date) -> [ChartPoint] {
        let start = now.addingTimeInterval(-hour)
        var points = list.compactMap { entry -> ChartPoint? in
            guard let at = Moments.parse(entry.at) else { return nil }
            return ChartPoint(
                at: max(at, start), someone: entry.reachable && entry.state.occupied == true ? 1 : 0,
                light: entry.reachable ? entry.state.illuminance : nil)
        }
        if let last = points.last { points.append(ChartPoint(at: now, someone: last.someone, light: last.light)) }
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
