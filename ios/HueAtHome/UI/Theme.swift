import SwiftUI
import UIKit

/// The design tokens of the page (the top of public/styles.css), so the app and the page look
/// like one thing. Views take colours and sizes from here, never raw values.
enum Theme {
    // ---- colours, light and dark ----

    static let background = Token(light: RGBA(0xF4F5F7), dark: RGBA(0x0E0F13))
    static let surface = Token(light: RGBA(0xFFFFFF), dark: RGBA(0x181A20))
    /// Hairlines: a tint over whatever is behind.
    static let border = Token(light: RGBA(0x000000, alpha: 0.09), dark: RGBA(0xFFFFFF, alpha: 0.08))
    static let text = Token(light: RGBA(0x15171C), dark: RGBA(0xF2F3F5))
    static let muted = Token(light: RGBA(0x666C7C), dark: RGBA(0x9096A6))
    /// Slider tracks, pills, chips, a switch that is off.
    static let track = Token(light: RGBA(0xE2E4EA), dark: RGBA(0x2B2E38))
    static let accent = Token(light: RGBA(0xF59A23), dark: RGBA(0xFFB454))
    static let onAccent = Token(light: RGBA(0x231704), dark: RGBA(0x231704))
    static let danger = Token(light: RGBA(0xC62F3B), dark: RGBA(0xFF7A7A))
    static let dangerSurface = Token(light: RGBA(0xFDE8EA), dark: RGBA(0x3A1D21))
    /// A selected chip: a little accent over the surface.
    static let selectedChip = Token(light: RGBA(0xFDEFDC), dark: RGBA(0x3D3328))

    // The same in both themes, as on the page: they show light itself, or are black tints.
    static let thumb = Color.white
    static let ring = Color.black.opacity(0.12)
    static let shadow = Token(light: RGBA(0x000000, alpha: 0.08), dark: RGBA(0x000000, alpha: 0.30))
    /// The Temperature track, warm on the left.
    static let whiteTrack = Gradient(stops: [
        .init(color: RGBA(0xFFAB5E).color, location: 0),
        .init(color: RGBA(0xFFE3C2).color, location: 0.55),
        .init(color: RGBA(0xDFEAFF).color, location: 1),
    ])

    // ---- sizes ----

    static let cardRadius: CGFloat = 18
    static let controlRadius: CGFloat = 10
    static let sheetRadius: CGFloat = 22
    /// The least a finger needs.
    static let touchTarget: CGFloat = 44
    static let pagePadding: CGFloat = 16
    static let sheetPadding: CGFloat = 18
    static let barHeight: CGFloat = 40
    static let barRadius: CGFloat = 12
    static let thumbSize: CGFloat = 30
    /// A bar also takes touches this far above and below itself.
    static let barReach: CGFloat = 6
    static let tileGap: CGFloat = 10
    static let sectionGap: CGFloat = 24
    static let swatchSize: CGFloat = 28
    static let wheelLargest: CGFloat = 280
    /// The wheel is never wider than this share of the screen.
    static let wheelShare: CGFloat = 0.72
    static let handleSize: CGFloat = 44
    static let presetSize: CGFloat = 32

    // ---- text ----
    // Text follows the system text size; each style is the nearest to the page's fixed size.

    static let title = Font.largeTitle.weight(.bold)
    static let roomName = Font.title3.weight(.semibold)
    static let zoneName = Font.body.weight(.semibold)
    static let tileName = Font.subheadline.weight(.semibold)
    static let status = Font.footnote
    static let summary = Font.subheadline
    static let chip = Font.subheadline.weight(.semibold)
    static let label = Font.footnote.weight(.semibold)
    static let value = Font.footnote.monospacedDigit()
    static let caption = Font.caption.italic()
    static let button = Font.body.weight(.semibold)
    static let sheetTitle = Font.headline
}

/// A colour with a light and a dark value.
struct Token {
    let light: RGBA
    let dark: RGBA

    func rgba(_ scheme: ColorScheme) -> RGBA { scheme == .dark ? dark : light }

    /// Follows the system appearance by itself.
    var color: Color { Color(uiColor) }

    /// The same, for a UIKit view. SwiftUI works a colour out on whichever thread draws the
    /// frame, and a closure that belongs to the main actor stops the app when it is called off
    /// it. So both colours are made here and the closure is `@Sendable`: it belongs to no actor.
    var uiColor: UIColor {
        let light = light.uiColor
        let dark = dark.uiColor
        return UIColor { @Sendable traits in traits.userInterfaceStyle == .dark ? dark : light }
    }
}

extension RGBA {
    var color: Color { Color(.sRGB, red: red, green: green, blue: blue, opacity: alpha) }
    var uiColor: UIColor { UIColor(red: red, green: green, blue: blue, alpha: alpha) }
}

extension Color {
    /// The server's `"#rrggbb"`, or nil when the text is not a colour.
    init?(hex: String) {
        guard let rgba = RGBA(hex: hex) else { return nil }
        self = rgba.color
    }
}
