import SwiftUI

/// The round patch on a tile that shows the light's colour, or a gradient's colours together.
struct TileSwatch: View {
    var paint: TilePaint
    /// How a change of colour is shown: nil means at once.
    var animation: Animation?

    /// The page's glow is an 18 pt blur; a native radius is about half a CSS blur.
    private static let glowRadius: CGFloat = 9
    private static let ringWidth: CGFloat = 1

    var body: some View {
        Circle()
            .fill(paint.swatch.first?.color ?? .clear)
            .overlay {
                // Several colours lie over the first one, which a plain fill turns to smoothly.
                if paint.swatch.count > 1 {
                    Circle().fill(
                        LinearGradient(
                            colors: paint.swatch.map(\.color), startPoint: .topLeading, endPoint: .bottomTrailing))
                }
            }
            .overlay(Circle().strokeBorder(paint.ring.color, lineWidth: Self.ringWidth))
            .shadow(color: paint.glow.color, radius: Self.glowRadius)
            .frame(width: Theme.swatchSize, height: Theme.swatchSize)
            .animation(animation, value: paint)
            .accessibilityHidden(true)
            // A touch here belongs to the tile's power area behind it.
            .allowsHitTesting(false)
    }
}
