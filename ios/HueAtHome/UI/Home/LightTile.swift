import SwiftUI

/// One light or plug on Home. The top of the tile is the power button, the bar sets the
/// brightness, and "…" opens everything else in the sheet.
struct LightTile: View {
    let store: LiveStore
    var tile: TileModel
    var onMore: (TargetRef) -> Void

    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var textSize

    // The page's tile on a phone (`.tile`, `.tile-head`): 12 around and between head and bar.
    private static let padding: CGFloat = 12
    private static let rowGap: CGFloat = 8
    private static let columnGap: CGFloat = 12
    /// Between the name and "…" (`.tile-text`).
    private static let textGap: CGFloat = 4
    /// Between the name and its play mark (`.tile-title`).
    private static let markGap: CGFloat = 6
    /// "…" hangs into the tile's padding, so it lines up under the switch, and over the rows
    /// around it, so it adds no height to the name and status.
    private static let moreOverhang = EdgeInsets(top: -6, leading: 0, bottom: -6, trailing: -10)
    private static let unreachableOpacity = 0.55
    /// How long the tile and its swatch take to turn to a new colour, as on the page.
    private static let tintChange = Animation.easeInOut(duration: 0.25)

    var body: some View {
        let paint = TilePaint(tile, scheme: scheme)
        let animation = reduceMotion ? nil : Self.tintChange
        VStack(alignment: .leading, spacing: Self.padding) {
            head(paint, animation)
            if let bar = tile.bar {
                TouchSlider(
                    value: bar.value, range: bar.range, look: paint.bar, enabled: tile.reachable,
                    label: "\(tile.name) brightness", valueText: "\(bar.value)%"
                ) { level in
                    store.set(["brightness": .number(Double(level))], on: tile.ref)
                }
            }
        }
        .padding(Self.padding)
        .background(
            CardBackground(fill: paint.background.color, border: paint.border.color, animation: animation)
        )
        .opacity(tile.reachable ? 1 : Self.unreachableOpacity)
    }

    private func head(_ paint: TilePaint, _ animation: Animation?) -> some View {
        VStack(alignment: .leading, spacing: Self.rowGap) {
            HStack(spacing: Self.columnGap) {
                TileSwatch(paint: paint, animation: animation)
                Spacer(minLength: 0)
                PowerSwitch(isOn: tile.isOn, enabled: tile.reachable, label: "\(tile.name) power") { on in
                    store.set(["on": .bool(on)], on: tile.ref)
                }
            }
            HStack(spacing: Self.textGap) {
                nameAndStatus
                MoreButton(name: tile.name) { onMore(tile.ref) }
                    .padding(Self.moreOverhang)
            }
        }
        .background { powerArea }
    }

    private var nameAndStatus: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: Self.markGap) {
                Text(tile.name)
                    .font(Theme.tileName)
                    .foregroundStyle(Theme.text.color)
                    // At the accessibility text sizes one line holds too little of a name.
                    .lineLimit(textSize.isAccessibilitySize ? 2 : 1)
                if tile.looping { PlayMark() }
            }
            Text(tile.status)
                .font(Theme.status)
                .foregroundStyle(Theme.muted.color)
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // A touch on the words belongs to the power area behind them.
        .allowsHitTesting(false)
    }

    /// The whole head switches the light. It lies behind the switch and "…", so each of those
    /// keeps its own touches, and a light out of reach takes none.
    private var powerArea: some View {
        Color.clear
            .contentShape(Rectangle())
            .onTapGesture { store.set(["on": .bool(!tile.isOn)], on: tile.ref) }
            .allowsHitTesting(tile.reachable)
            .accessibilityHidden(true)
    }
}
