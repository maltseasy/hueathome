import SwiftUI

// What a tile that is lit looks like (`.home-tile.on` in web/home.scss): it is filled flat with the colour most of
// its lights show, and written in the ink that reads on it. Its square button (`GlowSquare`) is that ink with the
// colour in it, and the bar under its name (`GlowBar`) has each colour by its share. A scene's tile is made of the
// same, from `Glow(palette:)`. Nothing on it blends into anything: no gradient, no glow.

extension Glow {
    /// What a tile is filled with: the colour most of its light is, or the ground it lies on while none is lit.
    func ground(_ unlit: Color) -> Color { solid.flatMap(Color.init(hex:)) ?? unlit }

    /// What is written on that: the ink that reads on the colour, or `unlit` while none is lit.
    func ink(_ unlit: Color) -> Color { ink.flatMap(Color.init(hex:)) ?? unlit }
}

/// A tile's square button: while lit, the ink that reads on the tile with the colour most of its lights show in it.
/// Off it is Carbon's accent layer; on where there is no light to take a colour from it is the primary button's blue.
struct GlowSquare<Mark: View>: View {
    var glow: Glow
    var isOn: Bool
    @ViewBuilder var mark: () -> Mark

    var body: some View {
        let lit = isOn && glow.isLit
        mark()
            .foregroundStyle(lit ? glow.ground(.clear) : isOn ? Theme.textOnColor.color : Theme.iconPrimary.color)
            .frame(width: Theme.square, height: Theme.square)
            .background(lit ? glow.ink(.clear) : isOn ? Theme.buttonPrimary.color : Theme.layerAccent.color)
    }
}

/// How bright it is, under a tile's name: a track, and its lit part. On a lit tile the track is a faint stretch of
/// the ink and the lit part is the ink, or where the lights show several colours each its share of it, with a line
/// of the ink between two and about the whole. While no light is on (a finger bringing an off tile up) the lit part
/// is Carbon's blue. `level` 100 is the whole width: a scene's bar.
struct GlowBar: View {
    var glow: Glow
    /// 0 to 100: how much of the track is lit.
    var level: Int
    /// The lit part follows a change of level, unless it is a finger that makes it.
    var animated = true

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let ink = glow.ink(.clear)
        let several = glow.parts.count > 1
        GeometryReader { geometry in
            let width = geometry.size.width * CGFloat(level) / 100
            ZStack(alignment: .topLeading) {
                Rectangle().fill(glow.isLit ? ink.opacity(0.22) : Theme.borderSubtle.color)
                if several {
                    // The ink under the stretches shows between two of them; the line about them is drawn over
                    // them, inside the bar, so that nothing has to reach out of it.
                    Rectangle().fill(ink).frame(width: width)
                    ForEach(Array(glow.band(width: Double(width)).enumerated()), id: \.offset) { _, stretch in
                        Rectangle().fill(Color(hex: stretch.color) ?? .clear)
                            .frame(width: stretch.end - stretch.start)
                            .offset(x: stretch.start)
                    }
                    Rectangle().strokeBorder(ink, lineWidth: 1).frame(width: width)
                } else {
                    Rectangle().fill(glow.isLit ? ink : Theme.borderInteractive.color).frame(width: width)
                }
            }
            .animation(animated && !reduceMotion ? .easeInOut(duration: 0.2) : nil, value: level)
        }
        .frame(height: several ? Theme.litBarHeight : Theme.barHeight)
        .padding(.top, Theme.s02)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
