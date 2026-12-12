import SwiftUI

/// A room in one block: the room as a tile, its lights as theirs, and on a line at the end the ones
/// that are not answering (`Room` in web/Home.jsx). Without a room it is the lights that are in none.
struct RoomBlock: View {
    let store: LiveStore
    var model: RoomModel
    var open: (TargetRef) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.tileGap) {
            if let tile = model.tile {
                GlowTile(store: store, tile: tile, onOpen: open) { sensors }
            } else {
                HStack(spacing: 8) {
                    Text(model.name)
                        .font(Theme.label)
                        .foregroundStyle(Theme.text.color)
                        .accessibilityAddTraits(.isHeader)
                    sensors
                }
                .padding(6)
            }
            if !model.tiles.isEmpty {
                LazyVGrid(
                    columns: [GridItem(.adaptive(minimum: Theme.tileMinWidth), spacing: Theme.tileGap, alignment: .top)],
                    spacing: Theme.tileGap
                ) {
                    ForEach(model.tiles) { tile in
                        GlowTile(store: store, tile: tile, onOpen: open)
                    }
                }
            }
            if !model.away.isEmpty { away }
        }
        .block()
    }

    /// What each sensor sees, or measures, as a chip that opens the sensor.
    private var sensors: some View {
        ForEach(model.sensors) { sensor in
            Button {
                open(.device(sensor.id))
            } label: {
                Chip {
                    Image(systemName: sensor.isPresence ? "person" : "gauge.medium")
                        .font(.caption2.weight(.bold))
                    SeenText(sensor: sensor, offAfterMs: model.offAfterMs)
                }
            }
            .buttonStyle(.plain)
            .padding(.top, 8)
            .accessibilityLabel("\(sensor.name): \(SensorLayout.headline(sensor))")
        }
    }

    /// Lights that do not answer: named here, nowhere else, and they open like any light.
    private var away: some View {
        FlowLayout(spacing: 6) {
            Text("Not answering")
                .font(Theme.small)
                .foregroundStyle(Theme.dimmed.color)
            ForEach(model.away) { light in
                Button {
                    open(.device(light.id))
                } label: {
                    Chip { Text(light.name).foregroundStyle(Theme.dimmed.color) }
                }
                .buttonStyle(.plain)
            }
        }
        .padding(EdgeInsets(top: 10, leading: 6, bottom: 2, trailing: 6))
    }
}
