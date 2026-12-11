import SwiftUI

/// A light, or a room, as one tile that glows in its lights' colours with a bar for how bright it is
/// (`Tile` in web/Tile.jsx). Its round button is power, a drag sideways across it dims it (up and
/// down still scrolls), and a tap anywhere else opens it.
struct GlowTile<Extra: View>: View {
    let store: LiveStore
    var tile: TileModel
    var onOpen: (TargetRef) -> Void
    /// Under the name: a room's sensors.
    @ViewBuilder var extra: Extra

    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The level where the finger came down, and where it was, while it drags.
    @State private var dragFrom: Int?
    @State private var anchor: CGFloat?
    @State private var tileWidth: CGFloat = 0

    private static var minimumHeight: CGFloat { Theme.tileMinHeight }

    var body: some View {
        let glow = tile.glow
        let level = tile.level
        ZStack(alignment: .topLeading) {
            Theme.tile.color
            glowLayer(glow, level: level)
            touchArea
            VStack(alignment: .leading, spacing: 10) {
                top(glow, level: level)
                label
                if tile.dims { bar(glow, level: level) }
            }
            .padding(Theme.tilePadding)
        }
        .frame(maxWidth: .infinity, minHeight: Self.minimumHeight, alignment: .topLeading)
        .background(GeometryReader { geometry in Color.clear.onChange(of: geometry.size.width, initial: true) { _, width in tileWidth = width } })
        .clipShape(RoundedRectangle(cornerRadius: Theme.tileRadius))
        .accessibilityElement(children: .contain)
    }

    // ---- what it is made of ----

    /// The glow of what is on, stronger the brighter it is, fading towards the name.
    private func glowLayer(_ glow: Glow, level: Int) -> some View {
        let colors = glow.colors.compactMap(Color.init(hex:))
        return LinearGradient(
            colors: colors + (colors.last.map { [$0] } ?? []), startPoint: UnitPoint(x: 0, y: 0.4),
            endPoint: UnitPoint(x: 1, y: 0.6)
        )
        .opacity(colors.isEmpty ? 0 : Theme.shine(scheme) * (0.4 + 0.006 * Double(level)))
        .mask(
            LinearGradient(
                stops: [.init(color: .black, location: 0.1), .init(color: .clear, location: 0.95)],
                startPoint: UnitPoint(x: 0.4, y: 0), endPoint: UnitPoint(x: 0.6, y: 1))
        )
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.3), value: level)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func top(_ glow: Glow, level: Int) -> some View {
        HStack(alignment: .top) {
            PowerButton(name: tile.name, isOn: tile.isOn, glow: glow, big: tile.big) { on in
                store.set(["on": .bool(on)], on: tile.ref)
            }
            Spacer(minLength: 0)
            Text(tile.levelText)
                .font(Theme.level)
                .foregroundStyle(Theme.text.color)
                .allowsHitTesting(false)
        }
        // The button's touch target reaches past its circle: it does not add to the tile's height.
        .padding(EdgeInsets(top: -4, leading: -4, bottom: -4, trailing: 0))
    }

    private var label: some View {
        VStack(alignment: .leading, spacing: 0) {
            // Words only: a touch on them is the tile's, which is behind.
            VStack(alignment: .leading, spacing: 0) {
                Text(tile.name)
                    .font(tile.big ? Theme.bigName : Theme.tileName)
                    .foregroundStyle(Theme.text.color)
                    .lineLimit(tile.big ? 1 : 2)
                    .multilineTextAlignment(.leading)
                    .accessibilityAddTraits(.isHeader)
                if !tile.about.isEmpty {
                    Text(tile.about)
                        .font(tile.big ? Theme.bigAbout : Theme.about)
                        .foregroundStyle(Theme.text.color.opacity(0.65))
                        .lineLimit(1)
                }
            }
            .allowsHitTesting(false)
            // What was put under the name keeps its own touches: a sensor's chip opens the sensor.
            extra
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
    }

    /// How bright it is.
    private func bar(_ glow: Glow, level: Int) -> some View {
        let colors = glow.colors.compactMap(Color.init(hex:))
        return GeometryReader { geometry in
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.edge.color)
                Capsule()
                    .fill(LinearGradient(colors: colors + (colors.last.map { [$0] } ?? [.clear]), startPoint: .leading, endPoint: .trailing))
                    .frame(width: geometry.size.width * CGFloat(level) / 100)
                    .animation(dragFrom == nil && !reduceMotion ? .easeInOut(duration: 0.3) : nil, value: level)
            }
        }
        .frame(height: Theme.tileBarHeight)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    // ---- touch ----

    /// Behind everything, so the power button and the sensor chips keep their own touches.
    private var touchArea: some View {
        Color.clear
            .contentShape(Rectangle())
            .gesture(TouchGesture(mode: .bar) { point, phase in touched(point, phase) })
            .accessibilityElement()
            .accessibilityLabel("\(tile.name), \(tile.about)")
            .accessibilityValue(tile.levelText)
            .accessibilityHint("Opens it")
            .accessibilityAddTraits(.isButton)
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
            dim(to: min(100, max(1, Int((Double(dragFrom ?? 0) + Double(travelled)).rounded()))))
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
    /// Adjustable (VoiceOver's swipe up and down) only where there is something to adjust.
    @ViewBuilder
    fileprivate func adjustable(_ enabled: Bool, _ action: @escaping (AccessibilityAdjustmentDirection) -> Void) -> some View {
        if enabled { accessibilityAdjustableAction(action) } else { self }
    }
}

extension GlowTile where Extra == EmptyView {
    init(store: LiveStore, tile: TileModel, onOpen: @escaping (TargetRef) -> Void) {
        self.init(store: store, tile: tile, onOpen: onOpen) { EmptyView() }
    }
}
