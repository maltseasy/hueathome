import SwiftUI

/// What a tile, a zone and a notice sit on: a filled, rounded shape with a hairline around it.
struct CardBackground: View {
    var fill: Color
    var border: Color
    var radius = Theme.cardRadius
    var shadow = true
    /// How a change of colour is shown: nil means at once.
    var animation: Animation?

    /// The page's hairline (`border: 1px solid`).
    private static let borderWidth: CGFloat = 1

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: radius)
        shape
            .fill(fill)
            .surfaceShadow(shadow)
            // Drawn inside the shape and over the fill, so a see-through border takes the fill's colour.
            .overlay(shape.strokeBorder(border, lineWidth: Self.borderWidth))
            .animation(animation, value: fill)
            .animation(animation, value: border)
    }
}

extension View {
    /// The one soft shadow under a raised surface: a tile, a notice, a scene's chip.
    func surfaceShadow(_ shown: Bool = true) -> some View {
        shadow(color: shown ? Theme.shadow.color : .clear, radius: SurfaceShadow.radius, y: SurfaceShadow.drop)
    }
}

/// The page's `--shadow`: 1 pt down with 2 pt of blur. A native radius is about half a CSS blur.
private enum SurfaceShadow {
    static let radius: CGFloat = 1
    static let drop: CGFloat = 1
}
