import SwiftUI

/// A room, collapsed: one big tile for the room, and under it a line for each of its sensors and humidifiers
/// (`Room` in web/Home.jsx), a button excepted, which says nothing; its lights and buttons have their tiles in its
/// panel. A room with no light, and the devices in no room, are a heading over a tile for each.
struct RoomBlock: View {
    let store: LiveStore
    var model: RoomModel
    /// What the open panel is about, if one is open.
    var picked: TargetRef?
    var open: (TargetRef) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.s01) {
            if let tile = model.tile {
                GlowTile(store: store, tile: tile, picked: model.holds(picked), onOpen: open)
                ForEach(model.news) { device in
                    NewsLine(device: device, offAfterMs: model.inside.offAfterMs, off: model.inside.off) {
                        if let room = model.room { open(.group(room)) }
                    }
                }
            } else {
                Text(model.name)
                    .type(.heading03)
                    .foregroundStyle(Theme.textPrimary.color)
                    .padding(.bottom, Theme.s03)
                    .accessibilityAddTraits(.isHeader)
                TileGrid(store: store, model: model.inside, open: open)
            }
        }
    }
}

/// A tile for each thing in a room: its sensors first, each the whole width, then its lights and humidifiers
/// (`Tiles` in web/Tile.jsx). In a room's panel, and on Home for what has no room tile to be under.
struct TileGrid: View {
    let store: LiveStore
    var model: TilesModel
    var open: (TargetRef) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.s01) {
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
        }
    }
}

/// A room's news in a line, on Home under its tile: what a sensor sees with its readings, what a humidifier is
/// doing (`News` in web/Tile.jsx). A tap opens the room, where each has a tile of its own.
struct NewsLine: View {
    var device: Device
    var offAfterMs: Int?
    var off: Presence?
    var onOpen: () -> Void

    var body: some View {
        let someone = device.reachable && device.state.occupied == true
        let more = HomeLayout.news(device)
        Button(action: onOpen) {
            HStack(spacing: Theme.s04) {
                // A door is no walking person: Carbon has no door, so it has the sensor's sign.
                CarbonIcon(name: !device.isSensor ? .humidity : device.isPresence && !device.isDoor ? .pedestrian : .sensor)
                    .foregroundStyle(someone ? Theme.supportSuccess.color : Theme.iconSecondary.color)
                VStack(alignment: .leading, spacing: Theme.s01) {
                    Group {
                        if device.isSensor {
                            SeenText(sensor: device, offAfterMs: offAfterMs, off: off)
                        } else {
                            Text(device.name)
                        }
                    }
                    .type(.headingCompact01)
                    .foregroundStyle(Theme.textPrimary.color)
                    if !more.isEmpty {
                        Text(more)
                            .type(.bodyCompact01)
                            .foregroundStyle(Theme.textSecondary.color)
                    }
                }
                .monospacedDigit()
                .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .padding(.vertical, Theme.s03)
            .padding(.horizontal, Theme.s05)
            .frame(maxWidth: .infinity, minHeight: Theme.s09, alignment: .leading)
            // Someone there: a green line down its side, and its sign green.
            .overlay(alignment: .leading) {
                if someone { Rectangle().fill(Theme.supportSuccess.color).frame(width: Theme.s02) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(SensorTileStyle())
        .accessibilityLabel(device.isSensor ? SensorLayout.spoken(device, off: off) : "\(device.name), \(more)")
        .accessibilityHint("Opens its room")
        .accessibilityIdentifier("news-\(device.name)")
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
                    // A door has the sensor's sign too.
                    CarbonIcon(
                        name: sensor.isButton
                            ? .radioButtonChecked : sensor.isPresence && !sensor.isDoor ? .pedestrian : .sensor)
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
    @Environment(\.tileGround) private var ground

    func makeBody(configuration: Configuration) -> some View {
        configuration.label.background(configuration.isPressed ? Theme.layerActive.color : ground.color)
    }
}

extension EnvironmentValues {
    /// What a tile that is not lit stands on: Carbon's layer on the page, a step lighter in a panel, which is
    /// that layer itself.
    @Entry var tileGround = Theme.layer
}
