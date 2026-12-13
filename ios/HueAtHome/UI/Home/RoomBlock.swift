import SwiftUI

/// A room: the room as a big tile, then a tile for each of its sensors, lights and humidifiers, and on a line at
/// the end the ones that are not answering (`Room` in web/Home.jsx). Without a room it is the devices that are
/// in none, under their heading.
struct RoomBlock: View {
    let store: LiveStore
    var model: RoomModel
    var open: (TargetRef) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.s01) {
            if let tile = model.tile {
                GlowTile(store: store, tile: tile, onOpen: open)
            } else {
                Text(model.name)
                    .type(.heading03)
                    .foregroundStyle(Theme.textPrimary.color)
                    .padding(.bottom, Theme.s03)
                    .accessibilityAddTraits(.isHeader)
            }
            // A sensor first, under its room: what it sees is the room's news. It takes the whole width.
            ForEach(model.sensors) { sensor in
                SensorTile(sensor: sensor, offAfterMs: model.offAfterMs, off: model.off) { open(.device(sensor.id)) }
            }
            if !model.tiles.isEmpty {
                // At the largest text sizes one tile to a line: on half of one, names break mid-word.
                LazyVGrid(
                    columns: typeSize.isAccessibilitySize
                        ? [GridItem(.flexible(), alignment: .top)]
                        : [GridItem(.adaptive(minimum: Theme.tileMinWidth), spacing: Theme.s01, alignment: .top)],
                    spacing: Theme.s01
                ) {
                    ForEach(model.tiles) { tile in
                        GlowTile(store: store, tile: tile, onOpen: open)
                    }
                }
            }
            if !model.away.isEmpty { away }
        }
    }

    /// Lights that do not answer: named here, nowhere else, and they open like any light.
    private var away: some View {
        FlowLayout(spacing: Theme.s03) {
            Text("Not answering")
                .type(.label01)
                .foregroundStyle(Theme.textSecondary.color)
                .padding(.trailing, Theme.s03)
            ForEach(model.away) { light in
                Button(light.name) { open(.device(light.id)) }
                    .buttonStyle(.carbon(.ghost, size: .small))
            }
        }
        .padding(.top, Theme.s03)
    }
}

/// A sensor as a tile of its own: its sign, and beside it what it sees (or, measuring the air, its main reading)
/// large with its other readings under that, then its name and when that last changed (`SensorTile` in
/// web/Tile.jsx). A tap opens its panel.
struct SensorTile: View {
    var sensor: Device
    /// Its room's wait, given while a light in the room is on.
    var offAfterMs: Int?
    /// Its room's rule, given while the room is off.
    var off: Presence?
    var onOpen: () -> Void

    var body: some View {
        let someone = sensor.reachable && sensor.state.occupied == true
        let more = sensor.reachable ? SensorLayout.listed(of: sensor) : []
        Button(action: onOpen) {
            VStack(alignment: .leading, spacing: Theme.s03) {
                HStack(alignment: .top, spacing: Theme.s05) {
                    CarbonIcon(name: sensor.isPresence ? .pedestrian : .sensor)
                        .foregroundStyle(someone ? Theme.iconInverse.color : Theme.iconPrimary.color)
                        .frame(width: Theme.square, height: Theme.square)
                        .background(someone ? Theme.supportSuccess.color : Theme.layerAccent.color)
                    VStack(alignment: .leading, spacing: Theme.s02) {
                        SeenText(sensor: sensor, offAfterMs: offAfterMs, off: off)
                            .type(.heading03)
                            .monospacedDigit()
                            .foregroundStyle(sensor.reachable ? Theme.textPrimary.color : Theme.textSecondary.color)
                            .multilineTextAlignment(.leading)
                        if !more.isEmpty {
                            FlowLayout(spacing: Theme.s02) {
                                ForEach(Array(more.enumerated()), id: \.element.id) { index, reading in
                                    Text("\(reading.label) \(reading.value)\(index < more.count - 1 ? " ·" : "")")
                                        .type(.bodyCompact01)
                                        .monospacedDigit()
                                        .foregroundStyle(Theme.textSecondary.color)
                                        .lineLimit(1)
                                }
                            }
                        }
                    }
                    .padding(.top, Theme.s02)
                    Spacer(minLength: 0)
                }
                Spacer(minLength: 0)
                HStack(alignment: .bottom, spacing: Theme.s05) {
                    VStack(alignment: .leading, spacing: Theme.s01) {
                        Text(sensor.name)
                            .type(.headingCompact02)
                            .foregroundStyle(Theme.textPrimary.color)
                            .lineLimit(2)
                        if let model = sensor.model, !model.isEmpty {
                            Text(model)
                                .type(.label01)
                                .foregroundStyle(Theme.textSecondary.color)
                                .lineLimit(1)
                        }
                    }
                    Spacer(minLength: 0)
                    if sensor.reachable, let since = sensor.since.flatMap(Moments.parse) {
                        Text("Since \(Moments.clock(since))")
                            .type(.label01)
                            .monospacedDigit()
                            .foregroundStyle(Theme.textSecondary.color)
                            .fixedSize()
                    }
                }
            }
            .padding(Theme.s05)
            .frame(maxWidth: .infinity, minHeight: Theme.tileHeight, alignment: .topLeading)
            .overlay(alignment: .top) {
                if someone { Rectangle().fill(Theme.supportSuccess.color).frame(height: Theme.s02) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(SensorTileStyle())
        .accessibilityLabel(SensorLayout.spoken(sensor, off: off))
    }
}

private struct SensorTileStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.background(configuration.isPressed ? Theme.layerActive.color : Theme.layer.color)
    }
}
