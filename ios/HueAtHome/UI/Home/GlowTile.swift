import SwiftUI

/// A light, a humidifier or a room as one tile, with a bar for how bright it is (`Tile` in web/Tile.jsx). While it
/// is on it is filled flat with the colour most of its lights show, and written in the ink that reads on it: its
/// power square is that ink and the bar under its name has each colour by its share (`GlowSquare`, `GlowBar`).
/// Its square button is power, a drag sideways across it dims it (up and down still scrolls), and a
/// tap anywhere else opens it.
struct GlowTile: View {
    let store: LiveStore
    var tile: TileModel
    /// The open panel is about it, or about something in it.
    var picked = false
    /// How a test finds the tile, when it has to find just one.
    var identifier: String?
    var onOpen: (TargetRef) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.tileGround) private var ground
    /// The level where the finger came down, and where it was, while it drags.
    @State private var dragFrom: Int?
    @State private var anchor: CGFloat?
    @State private var tileWidth: CGFloat = 0
    /// A finger is down on it, and may yet open it.
    @State private var pressed = false

    var body: some View {
        let glow = tile.glow
        let level = tile.level
        // One that does not answer is the same tile, greyed.
        let ink = glow.ink(tile.away ? Theme.textDisabled.color : Theme.textPrimary.color)
        ZStack(alignment: .topLeading) {
            glow.ground(ground.color)
            touchArea
            VStack(alignment: .leading, spacing: Theme.s03) {
                top(glow, ink: ink)
                Spacer(minLength: 0)
                words(ink: ink, lit: glow.isLit)
                if tile.dims { GlowBar(glow: glow, level: level, animated: dragFrom == nil) }
            }
            .padding(Theme.s05)
            if pressed {
                (glow.isLit ? Color.black.opacity(0.08) : Theme.backgroundSelected.color)
                    .allowsHitTesting(false).accessibilityHidden(true)
            }
            if picked {
                Rectangle().strokeBorder(Theme.borderInteractive.color, lineWidth: 2)
                    .allowsHitTesting(false).accessibilityHidden(true)
            }
        }
        .frame(maxWidth: .infinity, minHeight: tile.big ? Theme.bigTileHeight : Theme.tileHeight, alignment: .topLeading)
        .background(GeometryReader { geometry in Color.clear.onChange(of: geometry.size.width, initial: true) { _, width in tileWidth = width } })
        .clipShape(Rectangle())
        .accessibilityElement(children: .contain)
    }

    // ---- what it shows ----

    private func top(_ glow: Glow, ink: Color) -> some View {
        HStack(alignment: .top) {
            PowerButton(name: tile.name, isOn: tile.isOn, glow: glow, enabled: !tile.away) { on in
                store.set(["on": .bool(on)], on: tile.ref)
            }
            Spacer(minLength: 0)
            Text(tile.levelText)
                .type(tile.big ? .heading03 : .headingCompact02)
                .monospacedDigit()
                .foregroundStyle(ink)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }

    /// Words only: a touch on them is the tile's, which is behind, and so is what is spoken of them.
    private func words(ink: Color, lit: Bool) -> some View {
        VStack(alignment: .leading, spacing: Theme.s01) {
            Text(tile.name)
                .type(tile.big ? .heading03 : .headingCompact02)
                .foregroundStyle(ink)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
            if !tile.about.isEmpty {
                // A timer's time ends the line and must never be cut off: that line wraps. On a narrow tile it is
                // all the line says, and shrinks a little before the time would break in two.
                Text(tile.about)
                    .type(tile.big ? .bodyCompact01 : .label01)
                    .foregroundStyle(tile.away ? ink : lit ? ink.opacity(0.78) : Theme.textSecondary.color)
                    .lineLimit(tile.timed ? (tile.big ? nil : 2) : 1)
                    .minimumScaleFactor(tile.timed && !tile.big ? 0.7 : 1)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    // ---- touch ----

    /// Behind everything, so the power button keeps its own touches.
    private var touchArea: some View {
        Color.clear
            .contentShape(Rectangle())
            .gesture(TouchGesture(mode: .bar, onPress: { pressed = $0 }) { point, phase in touched(point, phase) })
            .accessibilityElement()
            .accessibilityLabel("\(tile.name), \(tile.about)")
            .accessibilityValue(tile.levelText)
            .accessibilityHint("Opens it")
            // A room's tile is its heading, to jump from room to room by.
            .accessibilityAddTraits(tile.big ? [.isButton, .isHeader] : .isButton)
            .identified(identifier)
            .accessibilityAction { onOpen(tile.opens) }
            .adjustable(tile.dims) { direction in
                // Lower on a light that is off leaves it off.
                if direction == .decrement && !tile.isOn { return }
                dim(to: min(100, max(1, tile.level + (direction == .increment ? 10 : -10))))
            }
    }

    private func touched(_ point: CGPoint, _ phase: TouchPhase) {
        switch phase {
        case .moved:
            guard tile.dims, tileWidth > 0 else { return }
            if dragFrom == nil {
                dragFrom = tile.level
                anchor = point.x
            }
            let travelled = (point.x - (anchor ?? point.x)) / tileWidth * 100
            if let level = tile.dragged(from: dragFrom ?? 0, by: Double(travelled)) { dim(to: level) }
        case .ended(let dragged):
            dragFrom = nil
            anchor = nil
            if !dragged { onOpen(tile.opens) }
        case .cancelled:
            // A drag the system took away: the next one starts from where the light is then.
            dragFrom = nil
            anchor = nil
        }
    }

    /// Dims, and on a tile that is off switches it on at that level.
    private func dim(to level: Int) {
        if level == tile.level && tile.isOn { return }
        store.set(tile.isOn ? ["brightness": .number(Double(level))] : ["on": true, "brightness": .number(Double(level))], on: tile.ref)
    }
}

extension View {
    /// An identifier, where there is one to give.
    @ViewBuilder
    fileprivate func identified(_ identifier: String?) -> some View {
        if let identifier { accessibilityIdentifier(identifier) } else { self }
    }

    /// Adjustable (VoiceOver's swipe up and down) only where there is something to adjust.
    @ViewBuilder
    fileprivate func adjustable(_ enabled: Bool, _ action: @escaping (AccessibilityAdjustmentDirection) -> Void) -> some View {
        if enabled { accessibilityAdjustableAction(action) } else { self }
    }
}
