import SwiftUI

/// A room on Home: its switch, bar and scenes over a tile for each of its lights. A room has no
/// card of its own; it sits straight on the page.
struct RoomPanel: View {
    let store: LiveStore
    var panel: PanelModel
    var onMore: (TargetRef) -> Void

    /// Between the room's controls and its tiles (`.tiles`).
    private static let gridGap: CGFloat = 12

    var body: some View {
        VStack(alignment: .leading, spacing: Self.gridGap) {
            PanelControls(store: store, panel: panel, nameFont: Theme.roomName, onMore: onMore)
            if !panel.tiles.isEmpty {
                TileGrid(store: store, tiles: panel.tiles, onMore: onMore)
            }
        }
    }
}

/// A zone on Home: the same switch, bar and scenes on a card. It has no tiles, since each of its
/// lights already has one in its room or under "Other lights".
struct ZoneCard: View {
    let store: LiveStore
    var panel: PanelModel
    var onMore: (TargetRef) -> Void

    /// The page's zone card (`.zone`).
    private static let padding: CGFloat = 16

    var body: some View {
        PanelControls(
            store: store, panel: panel, nameFont: Theme.zoneName, chipFill: Theme.background,
            bleed: Self.padding, onMore: onMore
        )
        .padding(Self.padding)
        .background(CardBackground(fill: Theme.surface.color, border: Theme.border.color, shadow: false))
    }
}

/// What a room and a zone share: the name and status with "…" and the switch, then the
/// brightness bar, then the scenes.
private struct PanelControls: View {
    let store: LiveStore
    var panel: PanelModel
    var nameFont: Font
    var chipFill = Theme.surface
    var bleed = Theme.pagePadding
    var onMore: (TargetRef) -> Void

    /// Between the header, the bar and the scenes, as the page spaces them on a phone.
    private static let blockGap: CGFloat = 18
    /// Between the name, "…" and the switch (`.room-head`).
    private static let headerGap: CGFloat = 12

    var body: some View {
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
            if let row = panel.sceneRow {
                SceneChipRow(store: store, row: row, chipFill: chipFill, bleed: bleed)
            }
        }
    }

    private var header: some View {
        HStack(spacing: Self.headerGap) {
            VStack(alignment: .leading, spacing: 0) {
                Text(panel.name)
                    .font(nameFont)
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
