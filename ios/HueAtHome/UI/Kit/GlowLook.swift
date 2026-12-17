import SwiftUI

// What a tile that is lit looks like (`.home-tile.on` in web/home.scss): it stays Carbon's layer with Carbon's text,
// and its lights show in three places: a pool of light in its top right corner (`GlowPool`), its square button
// (`GlowSquare`) and the bar under its name (`GlowBar`). A scene's tile is made of the same three, from
// `Glow(palette:)`.

/// A pool of the lights' colours that falls into the top right corner of what it is laid over, and fades with the
/// distance from the corner. It reaches further, and is stronger, the brighter they are. By day each colour is
/// lightened, by night it is the light itself dimmed. Lay it over the tile's ground, under its content; the tile
/// clips what spills over its edge.
struct GlowPool: View {
    var glow: Glow
    /// How bright, 1 to 100: how far it reaches and how strong it is.
    var level: Int

    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GeometryReader { geometry in
            // Drawn at its largest and scaled down from the corner, which animates without drawing it again.
            let largest = Glow.reach(level: 100) * geometry.size.height
            pool(radius: largest)
                .frame(width: largest, height: largest)
                .scaleEffect(Glow.reach(level: level) / Glow.reach(level: 100), anchor: .topTrailing)
                .opacity(Glow.strength(level: level))
                .animation(reduceMotion ? nil : .easeInOut(duration: 0.15), value: level)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    /// One colour, or the colours in rings about the corner, each blending into the next in the eye's own space
    /// (OKLab), the first at the corner and the last where the light thins out.
    @ViewBuilder private func pool(radius: CGFloat) -> some View {
        let colours = glow.pool(night: scheme == .dark).compactMap(Color.init(hex:))
        let fade = Gradient(stops: Glow.fade.map { .init(color: Color.black.opacity($0.strength), location: $0.at) })
        Group {
            if colours.count < 2 {
                Rectangle().fill(colours.first ?? .clear)
            } else {
                let rings = zip(colours, Glow.rings(colours.count)).map { Gradient.Stop(color: $0, location: $1) }
                let stops = [Gradient.Stop(color: colours[0], location: 0)] + rings
                    + [Gradient.Stop(color: colours[colours.count - 1], location: 1)]
                Rectangle().fill(
                    .radialGradient(
                        Gradient(stops: stops).colorSpace(.perceptual), center: .topTrailing, startRadius: 0,
                        endRadius: radius))
            }
        }
        .mask(RadialGradient(gradient: fade, center: .topTrailing, startRadius: 0, endRadius: radius))
    }
}

/// A tile's square button: the colour most of its lights show, with the ink that reads on it and a dark line
/// inside its edge, so that a pale white still has one on a white tile. Off it is Carbon's accent layer; on
/// where there is no light to take a colour from it is the primary button's blue.
struct GlowSquare<Mark: View>: View {
    var glow: Glow
    var isOn: Bool
    @ViewBuilder var mark: () -> Mark

    var body: some View {
        let solid = glow.solid.flatMap(Color.init(hex:))
        let ink = solid == nil ? Theme.textOnColor.color : glow.inkIsDark ? Theme.darkInk : Color.white
        mark()
            .foregroundStyle(isOn ? ink : Theme.iconPrimary.color)
            .frame(width: Theme.square, height: Theme.square)
            .background(isOn ? solid ?? Theme.buttonPrimary.color : Theme.layerAccent.color)
            .overlay {
                if isOn && solid != nil { Rectangle().strokeBorder(Theme.darkInk, lineWidth: 1) }
            }
    }
}

/// How bright it is, under a tile's name: a track, and its lit part drawn in the lights' colours, each its share
/// of it with a line of the dark between two and about the whole, so that a white reads as a white. While no light
/// is on (a finger bringing an off tile up) the lit part is Carbon's blue. `level` 100 is the whole width: a scene's
/// bar.
struct GlowBar: View {
    var glow: Glow
    /// 0 to 100: how much of the track is lit.
    var level: Int
    /// The lit part follows a change of level, unless it is a finger that makes it.
    var animated = true

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GeometryReader { geometry in
            let width = geometry.size.width * CGFloat(level) / 100
            ZStack(alignment: .topLeading) {
                Rectangle().fill(Theme.borderSubtle.color)
                if glow.isLit {
                    Rectangle().fill(Theme.darkInk)
                        .frame(width: width + 2, height: geometry.size.height + 2)
                        .offset(x: -1, y: -1)
                    ForEach(Array(glow.band(width: Double(width)).enumerated()), id: \.offset) { _, stretch in
                        Rectangle().fill(Color(hex: stretch.color) ?? .clear)
                            .frame(width: stretch.end - stretch.start)
                            .offset(x: stretch.start)
                    }
                } else {
                    Rectangle().fill(Theme.borderInteractive.color).frame(width: width)
                }
            }
            .animation(animated && !reduceMotion ? .easeInOut(duration: 0.2) : nil, value: level)
        }
        .frame(height: glow.isLit ? Theme.litBarHeight : Theme.barHeight)
        .padding(.top, Theme.s02)
        // Room for the line about what is lit.
        .padding(.bottom, glow.isLit ? 1 : 0)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
