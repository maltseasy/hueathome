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
        VStack(alignment: .leading, spacing: 10) {
            now.block(text: true)
            lastHour.block(text: true)
            reported.block(text: true)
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
        VStack(alignment: .leading, spacing: 4) {
            SeenText(sensor: sensor, offAfterMs: model.offAfterMs)
                .font(.title3.weight(.semibold))
                .foregroundStyle(Theme.text.color)
            if sensor.reachable, let since = sensor.since.flatMap(Moments.parse) {
                Text("Since \(Moments.clock(since))")
                    .font(Theme.small)
                    .foregroundStyle(Theme.dimmed.color)
            }
            let readings = sensor.reachable ? SensorLayout.readings(of: sensor) : []
            if !readings.isEmpty {
                LazyVGrid(columns: [GridItem(.flexible(), alignment: .leading), GridItem(.flexible(), alignment: .leading)], spacing: 10) {
                    ForEach(readings) { reading in
                        VStack(alignment: .leading, spacing: 0) {
                            Text(reading.label)
                                .font(.caption)
                                .foregroundStyle(Theme.dimmed.color)
                            Text(reading.value)
                                .font(Theme.body.weight(.semibold))
                                .foregroundStyle(Theme.text.color)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
                .padding(.top, 8)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // ---- its last hour ----

    private var lastHour: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Last hour")
                .font(Theme.blockTitle)
                .foregroundStyle(Theme.text.color)
            // The chart's own clock: the hour moves on as it is looked at.
            TimelineView(.periodic(from: .now, by: 10)) { context in
                HourChart(
                    points: SensorLayout.chart(list, key: SensorLayout.mainKey(of: sensor), now: context.date),
                    now: context.date, presence: sensor.isPresence, line: SensorLayout.chartLabel(of: sensor) ?? "",
                    summary: SensorLayout.headline(sensor))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // ---- what it reported ----

    private var reported: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("What it reported")
                .font(Theme.blockTitle)
                .foregroundStyle(Theme.text.color)
            Feed(rows: SensorLayout.feed(sensor, list))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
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

    private static let someone = "Someone here"
    /// `amber.4` and `gray.6` of the page.
    private static let amber = Color(hex: "#ffbc38") ?? .orange
    private static let gray = Color(hex: "#868e96") ?? .gray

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
            domain: presence ? [Self.someone, line] : [line], range: presence ? [Self.amber, Self.gray] : [Self.gray])
        .chartXScale(domain: now.addingTimeInterval(-SensorLayout.hour)...now)
        .chartYScale(domain: 0...1)
        .chartXAxis {
            AxisMarks(values: SensorLayout.ticks(now: now)) { value in
                AxisValueLabel {
                    if let date = value.as(Date.self) { Text(Moments.clock(date)) }
                }
                .font(.caption2)
            }
        }
        .chartYAxis {
            AxisMarks(position: .trailing, values: [0, 0.5, 1]) { value in
                AxisValueLabel {
                    if let share = value.as(Double.self) { Text(String(Int((share * top).rounded()))) }
                }
                .font(.caption2)
            }
        }
        .chartLegend(position: .bottom, alignment: .center, spacing: 8)
        .frame(height: 150)
        .accessibilityLabel("Last hour")
        .accessibilityValue(
            presence ? points.last.map { $0.someone == 1 ? "Someone here" : "Empty" } ?? "No reports yet" : summary)
    }
}

/// Each change the sensor reported, newest first, saying only what changed: as tall as it is, up to a
/// few rows, then it scrolls.
private struct Feed: View {
    var rows: [SensorLayout.FeedRow]

    @State private var height: CGFloat = 0
    private static let tallest: CGFloat = 220

    var body: some View {
        if rows.isEmpty {
            Text("Nothing yet.")
                .font(Theme.small)
                .foregroundStyle(Theme.dimmed.color)
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(rows.indices, id: \.self) { index in
                        let row = rows[index]
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            Text(Moments.clock(row.at, seconds: true))
                                .font(Theme.small.monospacedDigit())
                                .foregroundStyle(Theme.dimmed.color)
                                .frame(minWidth: 88, alignment: .leading)
                            Text(row.words)
                                .font(row.big ? Theme.small.weight(.semibold) : Theme.small)
                                .foregroundStyle(Theme.text.color)
                            Spacer(minLength: 0)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
            }
            .frame(height: min(height, Self.tallest))
            .scrollIndicators(.hidden)
        }
    }
}
