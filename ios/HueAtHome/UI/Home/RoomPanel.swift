import SwiftUI

/// A room on Home: its switch and bar over a tile for each of its lights. A room has no card of
/// its own; it sits straight on the page.
struct RoomPanel: View {
    let store: LiveStore
    var panel: PanelModel
    var onMore: (TargetRef) -> Void

    /// Between the room's controls and its tiles (`.tiles`).
    private static let gridGap: CGFloat = 12

    var body: some View {
        VStack(alignment: .leading, spacing: Self.gridGap) {
            controls
            if !panel.tiles.isEmpty {
                TileGrid(store: store, tiles: panel.tiles, onMore: onMore)
            }
        }
    }

    /// The name and status with "…" and the switch, then the brightness bar.
    private var controls: some View {
        VStack(alignment: .leading, spacing: Self.blockGap) {
            header
            if let bar = panel.bar {
                // Always the accent: a room's bar is never tinted by its lights.
                TouchSlider(
                    value: bar.value, range: bar.range, look: panel.isOn ? .fill(Theme.accent.color) : .off,
                    enabled: panel.enabled, label: "\(panel.name) brightness", valueText: "\(bar.value)%"
                ) { level in
                    store.set(["brightness": .number(Double(level))], on: panel.ref)
                }
            }
        }
    }

    /// Between the header and the bar, as the page spaces them on a phone.
    private static let blockGap: CGFloat = 18
    /// Between the name, "…" and the switch (`.room-head`).
    private static let headerGap: CGFloat = 12

    private var header: some View {
        HStack(spacing: Self.headerGap) {
            VStack(alignment: .leading, spacing: 0) {
                Text(panel.name)
                    .font(Theme.roomName)
                    .foregroundStyle(Theme.text.color)
                    .lineLimit(1)
                    .accessibilityAddTraits(.isHeader)
                Text(panel.status)
                    .font(Theme.status)
                    .foregroundStyle(Theme.muted.color)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            MoreButton(name: panel.name) { onMore(panel.ref) }
            PowerSwitch(isOn: panel.isOn, enabled: panel.enabled, label: "\(panel.name) power") { on in
                store.set(["on": .bool(on)], on: panel.ref)
            }
        }
    }
}
