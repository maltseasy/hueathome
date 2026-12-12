import Charts
import SwiftUI

/// What a sensor sees, and while its room counts down to switching its lights off, how long is left. It
/// counts every second, but only while it counts.
struct SeenText: View {
    var sensor: Device
    var offAfterMs: Int?

    var body: some View {
        if let end = SensorLayout.countdownEnd(sensor, offAfterMs: offAfterMs), end > .now {
            TimelineView(.periodic(from: .now, by: 1)) { context in
                Text(SensorLayout.seen(sensor, offAfterMs: offAfterMs, now: context.date))
            }
        } else {
            Text(SensorLayout.headline(sensor))
        }
    }
}

/// A sensor's panel: what it sees now and since when, what it measures, its last hour, and what it
/// reported (`SensorLive` in web/Sensor.jsx).
struct SensorPanel: View {
    let store: LiveStore
    var model: SensorModel

    /// What the sensor said over the last hour: from the server, then as it changes here.
    @State private var list: [HourPoint] = []

    private var sensor: Device { model.device }

    var body: some View {
        PanelBody {
            now
            lastHour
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
                SeenText(sensor: sensor, offAfterMs: model.offAfterMs)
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
                    now: context.date, presence: sensor.isPresence, line: SensorLayout.chartLabel(of: sensor) ?? "",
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

/// The last hour: who was there as bands, and the sensor's main reading as a line.
private struct HourChart: View {
    var points: [SensorLayout.ChartPoint]
    var now: Date
    /// Whether it sees people: a sensor that only measures has no bands.
    var presence: Bool
    /// The line's name in the legend: "Light (lx)".
    var line: String
    /// What it says now, for a sensor that only measures.
    var summary: String

    private static let someone = "Someone there"
    /// The first two colours of Carbon's chart palette, which the page's chart takes in this order.
    private static let purple = Color(hex: "#6929c4") ?? .purple
    private static let cyan = Color(hex: "#1192e8") ?? .cyan

    var body: some View {
        // Swift Charts has one scale up the side: the reading is drawn as a share of its highest, and the
        // right axis says what the shares are.
        let top = max(points.compactMap(\.value).max() ?? 1, 1)
        Chart {
            ForEach(presence ? Array(points.indices) : [], id: \.self) { index in
                AreaMark(
                    x: .value("Time", points[index].at), y: .value("Someone", points[index].someone),
                    series: .value("Series", Self.someone)
                )
                .interpolationMethod(.stepEnd)
                .foregroundStyle(by: .value("Series", Self.someone))
                .opacity(0.5)
            }
            ForEach(points.indices.filter { points[$0].value != nil }, id: \.self) { index in
                LineMark(
                    x: .value("Time", points[index].at), y: .value("Reading", (points[index].value ?? 0) / top),
                    series: .value("Series", line)
                )
                .interpolationMethod(.stepEnd)
                .foregroundStyle(by: .value("Series", line))
            }
        }
        .chartForegroundStyleScale(
            domain: presence ? [Self.someone, line] : [line], range: presence ? [Self.purple, Self.cyan] : [Self.purple])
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
            AxisMarks(position: .trailing, values: [0, 0.5, 1]) { value in
                AxisValueLabel {
                    if let share = value.as(Double.self) { Text(String(Int((share * top).rounded()))) }
                }
                .font(TypeStyle.label01.font)
            }
        }
        .chartLegend(position: .bottom, alignment: .center, spacing: 8)
        .frame(height: 150)
        .accessibilityLabel("Last hour")
        .accessibilityValue(
            presence ? points.last.map { $0.someone == 1 ? "Someone there" : "No one there" } ?? "No reports yet" : summary)
    }
}

/// Each change the sensor reported, newest first, saying only what changed: as tall as it is, up to a
/// few rows, then it scrolls.
private struct Feed: View {
    var rows: [SensorLayout.FeedRow]

    @State private var height: CGFloat = 0
    private static let tallest: CGFloat = 240

    var body: some View {
        if rows.isEmpty {
            Text("Nothing yet.")
                .type(.bodyCompact01)
                .foregroundStyle(Theme.textSecondary.color)
        } else {
            ScrollView {
                StructuredRows(count: rows.count, secondTrailing: false) { index in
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
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
            }
            .frame(height: min(height, Self.tallest))
            .scrollIndicators(.hidden)
        }
    }
}
