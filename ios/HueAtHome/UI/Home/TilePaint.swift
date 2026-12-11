import SwiftUI

/// The colours of one tile in one appearance. A light that is on tints its tile with its own
/// colour; off or out of reach the tile is plain (the page's `.tile` and `.tile.is-on`).
struct TilePaint: Equatable {
    var background: RGBA
    var border: RGBA
    /// The swatch's colours from the top left to the bottom right; one is a plain fill.
    var swatch: [RGBA]
    /// The line just inside the swatch's edge, which keeps a pale colour apart from the tile.
    var ring: RGBA
    /// Around the swatch; see-through while the light is off.
    var glow: RGBA
    var bar: TouchSlider.Look

    /// The page's ring: black at 10%, only while the light is on.
    private static let ringStrength = 0.10

    init(_ tile: TileModel, scheme: ColorScheme) {
        let surface = Theme.surface.rgba(scheme)
        let colors = tile.colors.compactMap(RGBA.init(hex:))
        // A light that reports no colour (a plug) shows the accent.
        let light = colors.first ?? Theme.accent.rgba(scheme)

        guard tile.isOn else {
            background = surface
            border = Theme.border.rgba(scheme)
            swatch = [Theme.track.rgba(scheme)]
            ring = RGBA(0x000000, alpha: 0)
            glow = Self.faded(light, to: 0)
            bar = .off
            return
        }
        background = Tint.background(light, surface: surface)
        border = Tint.border(light, border: Theme.border.rgba(scheme))
        swatch = colors.isEmpty ? [light] : colors
        ring = RGBA(0x000000, alpha: Self.ringStrength)
        glow = Self.faded(light, to: Tint.glow)
        bar = .fill(Tint.barFill(light, surface: surface).color)
    }

    private static func faded(_ color: RGBA, to alpha: Double) -> RGBA {
        RGBA(red: color.red, green: color.green, blue: color.blue, alpha: alpha)
    }
}
