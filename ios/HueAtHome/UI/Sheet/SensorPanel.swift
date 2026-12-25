import Charts
import SwiftUI

/// What a sensor sees, and while its room counts down to switching its lights off, how long is left. It
/// counts every second, but only while it counts.
struct SeenText: View {
    var sensor: Device
    var offAfterMs: Int?
    /// Its room's rule, given while the room is off (`SensorLayout.says`).
    var off: Presence?

    var body: some View {
        if let end = SensorLayout.countdownEnd(sensor, offAfterMs: offAfterMs), end > .now {
            TimelineView(.periodic(from: .now, by: 1)) { context in
                Text(SensorLayout.seen(sensor, offAfterMs: offAfterMs, now: context.date))
            }
        } else {
            Text(SensorLayout.says(sensor, off: off))
        }
    }
}

/// A sensor's panel: what it sees now and since when, what it measures, its last hour, then what is set
/// for it (`between`), and what it reported (`SensorLive` in web/Sensor.jsx).
struct SensorPanel<Between: View>: View {
    let store: LiveStore
    var model: SensorModel
    @ViewBuilder var between: Between

    /// What the sensor said over the last hour: from the server, then as it changes here.
    @State private var list: [HourPoint] = []

    private var sensor: Device { model.device }

    var body: some View {
        PanelBody {
            now
            lastHour
            between
            reported
        }
        .task(id: sensor.id) {
            let id = sensor.id
            let fetched = await store.hour(of: id)
            let now = store.snapshot?.devices.first { $0.id == id } ?? sensor
            list = SensorLayout.adding(now, to: fetched ?? list)
        }
        .onChange(of: sensor) { list = SensorLayout.adding(sensor, to: list) }
    }

    // ---- now ----

    private var now: some View {
        PanelSection {
            VStack(alignment: .leading, spacing: Theme.s02) {
                SeenText(sensor: sensor, offAfterMs: model.offAfterMs, off: model.off)
                    .type(.heading04)
                    .monospacedDigit()
                    .foregroundStyle(Theme.textPrimary.color)
                if sensor.reachable, let since = sensor.since.flatMap(Moments.parse) {
                    Text("Since \(Moments.clock(since))")
                        .type(.label01)
                        .foregroundStyle(Theme.textSecondary.color)
                }
            }
            let readings = sensor.reachable ? SensorLayout.listed(of: sensor) : []
            if !readings.isEmpty {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 128), spacing: Theme.s06, alignment: .leading)], alignment: .leading, spacing: Theme.s05) {
                    ForEach(readings) { reading in
                        VStack(alignment: .leading, spacing: Theme.s02) {
                            Text(reading.label)
                                .type(.label01)
                                .foregroundStyle(Theme.textSecondary.color)
                            Text(reading.value)
                                .type(.heading03)
                                .monospacedDigit()
                                .foregroundStyle(Theme.textPrimary.color)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            }
        }
    }

    // ---- its last hour ----

    private var lastHour: some View {
        PanelSection(heading: "Last hour") {
            // The chart's own clock: the hour moves on as it is looked at.
            TimelineView(.periodic(from: .now, by: 10)) { context in
                HourChart(
                    points: SensorLayout.chart(list, key: SensorLayout.mainKey(of: sensor), now: context.date),
                    now: context.date, presence: sensor.isPresence, band: SensorLayout.band(of: sensor),
                    line: SensorLayout.chartLabel(of: sensor),
                    summary: SensorLayout.headline(sensor))
            }
        }
    }

    // ---- what it reported ----

    private var reported: some View {
        PanelSection(heading: "What it reported") {
            Feed(rows: SensorLayout.feed(sensor, list))
        }
    }
}

/// The last hour: who was there (or when a door stood open) as bands, and the sensor's main reading as a line.
private struct HourChart: View {
    var points: [SensorLayout.ChartPoint]
    var now: Date
    /// Whether it sees people: a sensor that only measures has no bands.
    var presence: Bool
    /// The bands' name in the legend: "Someone there", or a door's "Open".
    var band: String
    /// The line's name in the legend: "Light (lx)"; nil for a sensor that measures no number.
    var line: String?
    /// What it says now: what it sees, or for a sensor that only measures, its main reading.
    var summary: String

    /// The colours of Carbon's charts on its dark theme, as the page's chart has them: a band and a line
    /// in the first two of its palette, one series alone in its pale purple.
    private static let purple = Color(hex: "#8a3ffc") ?? .purple
    private static let teal = Color(hex: "#08bdba") ?? .teal
    private static let alone = Color(hex: "#d4bbff") ?? .purple

    var body: some View {
        // Swift Charts has one scale up the side: the reading is drawn as a share of its highest, and the
        // right axis says what the shares are.
        let top = max(points.compactMap(\.value).max() ?? 1, 1)
        Chart {
            ForEach(presence ? Array(points.indices) : [], id: \.self) { index in
                AreaMark(
                    x: .value("Time", points[index].at), y: .value("Someone", points[index].someone),
                    // Two points of one moment lie over each other, never one on top of the other.
                    series: .value("Series", band), stacking: .unstacked
                )
                .interpolationMethod(.stepEnd)
                .foregroundStyle(by: .value("Series", band))
                .opacity(0.5)
            }
            if let line {
                ForEach(points.indices.filter { points[$0].value != nil }, id: \.self) { index in
                    LineMark(
                        x: .value("Time", points[index].at), y: .value("Reading", (points[index].value ?? 0) / top),
                        series: .value("Series", line)
                    )
                    .interpolationMethod(.stepEnd)
                    .foregroundStyle(by: .value("Series", line))
                }
            }
        }
        .chartForegroundStyleScale(
            domain: (presence ? [band] : []) + (line.map { [$0] } ?? []),
            range: presence && line != nil ? [Self.purple, Self.teal] : [Self.alone])
        .chartXScale(domain: now.addingTimeInterval(-SensorLayout.hour)...now)
        .chartYScale(domain: 0...1)
        .chartXAxis {
            AxisMarks(values: SensorLayout.ticks(now: now)) { value in
                AxisValueLabel {
                    if let date = value.as(Date.self) { Text(Moments.clock(date)) }
                }
                .font(TypeStyle.label01.font)
            }
        }
        .chartYAxis {
            AxisMarks(position: .trailing, values: line == nil ? [] : [0, 0.5, 1]) { value in
                AxisValueLabel {
                    if let share = value.as(Double.self) { Text(String(Int((share * top).rounded()))) }
                }
                .font(TypeStyle.label01.font)
            }
        }
        .chartLegend(position: .bottom, alignment: .center, spacing: 8)
        .frame(height: 150)
        .accessibilityLabel("Last hour")
        .accessibilityValue(summary)
    }
}

/// Each change the sensor reported, newest first, saying only what changed: the last few, in the panel's own
/// scroll.
private struct Feed: View {
    var rows: [SensorLayout.FeedRow]

    private static let most = 8

    var body: some View {
        if rows.isEmpty {
            Text("Nothing yet.")
                .type(.bodyCompact01)
                .foregroundStyle(Theme.textSecondary.color)
        } else {
            StructuredRows(count: min(rows.count, Self.most), secondTrailing: false) { index in
                Text(Moments.clock(rows[index].at, seconds: true))
                    .monospacedDigit()
                    .foregroundStyle(Theme.textSecondary.color)
                    .frame(minWidth: 88, alignment: .leading)
            } second: { index in
                Text(rows[index].words)
                    .font(rows[index].big ? TypeStyle.headingCompact01.font : TypeStyle.bodyCompact01.font)
                    .foregroundStyle(Theme.textPrimary.color)
                    .multilineTextAlignment(.leading)
            }
        }
    }
}
