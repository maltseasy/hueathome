import SwiftUI
import UIKit

/// The page's look (web/look.css and the Mantine theme in web/main.jsx), so the app and the page
/// are one thing. Views take colours and sizes from here, never raw values.
enum Theme {
    // ---- colours, light and dark ----

    /// Behind everything (`--page`).
    static let page = Token(light: RGBA(0xF2F2F5), dark: RGBA(0x0B0B0D))
    /// A room, or anything else that belongs together (`--block`).
    static let block = Token(light: RGBA(0xFFFFFF), dark: RGBA(0x16161A))
    /// A tile that is off, a chip that is not chosen (`--tile`).
    static let tile = Token(light: RGBA(0xF1F1F4), dark: RGBA(0x232329))
    /// Hairlines, a power button that is off, a plain chip: a tint over whatever is behind (`--edge`).
    static let edge = Token(light: RGBA(0x000000, alpha: 0.07), dark: RGBA(0xFFFFFF, alpha: 0.08))
    static let text = Token(light: RGBA(0x000000), dark: RGBA(0xECECF0))
    /// Second lines and hints (Mantine's `dimmed`).
    static let dimmed = Token(light: RGBA(0x868E96), dark: RGBA(0x85858D))
    /// Buttons, chosen chips, switches: the page's amber.
    static let accent = Token(light: RGBA(0xF5A300), dark: RGBA(0xFFB01C))
    /// Text and icons on the accent.
    static let onAccent = Token(light: RGBA(0x17171B), dark: RGBA(0x17171B))
    static let danger = Token(light: RGBA(0xFA5252), dark: RGBA(0xFF6B6B))
    /// A slider's empty part.
    static let sliderTrack = Token(light: RGBA(0xE9ECEF), dark: RGBA(0x3F3F46))
    /// An error: the toast and the offline pill.
    static let dangerSurface = Token(light: RGBA(0xFDE8EA), dark: RGBA(0x3A1D21))
    /// A text field.
    static let field = Token(light: RGBA(0xFFFFFF), dark: RGBA(0x26262B))

    // The same in both themes.
    /// Dark ink on a pale light colour (`--ink`).
    static let darkInk = Color(red: 0x17 / 255, green: 0x17 / 255, blue: 0x1B / 255)
    static let thumb = Color.white
    /// An integration's status dot: working, needs setting up, not answering.
    static let working = RGBA(0x34C759)
    static let needsSetup = RGBA(0xFFB01C)
    static let notAnswering = RGBA(0xFF453A)
    /// The warmth slider shows what it sets: warm on the left (`.warmth`).
    static let warmthTrack = Gradient(colors: [RGBA(0xFF9F46).color, RGBA(0xFFE2C2).color, RGBA(0xDBE8FF).color])
    /// How strongly a tile glows (`--shine`): its lights' colours over the tile.
    static func shine(_ scheme: ColorScheme) -> Double { scheme == .dark ? 0.75 : 0.85 }

    // ---- sizes ----

    static let pagePadding: CGFloat = 12
    /// Between the parts of a screen that is not tiles: the setup question.
    static let sectionGap: CGFloat = 24
    static let blockRadius: CGFloat = 28
    static let blockPadding: CGFloat = 10
    /// A block of text and controls rather than tiles (`.block.text`).
    static let textBlockPadding: CGFloat = 16
    static let blockGap: CGFloat = 14
    static let tileRadius: CGFloat = 18
    static let tilePadding: CGFloat = 12
    static let tileGap: CGFloat = 8
    static let tileMinHeight: CGFloat = 124
    /// Two tiles side by side on a phone; one each on a phone too narrow for two of these.
    static let tileMinWidth: CGFloat = 150
    /// The bar along a tile's foot that says how bright it is.
    static let tileBarHeight: CGFloat = 6
    static let power: CGFloat = 40
    static let bigPower: CGFloat = 48
    /// A slider is a bar to grab anywhere.
    static let sliderHeight: CGFloat = 34
    static let sliderRadius: CGFloat = 12
    static let thumbWidth: CGFloat = 6
    static let thumbHeight: CGFloat = 20
    /// A slider also takes touches this far above and below itself.
    static let sliderReach: CGFloat = 6
    static let chipHeight: CGFloat = 36
    static let controlRadius: CGFloat = 12
    static let sheetRadius: CGFloat = 28
    /// The least a finger needs.
    static let touchTarget: CGFloat = 44

    // ---- text ----
    // Text follows the system text size; each style is the nearest to the page's.

    /// "Home", "Automations", "Settings".
    static let title = Font.largeTitle.weight(.bold)
    /// A room's name on its big tile, and the panel's title.
    static let bigName = Font.title2.weight(.bold)
    static let tileName = Font.subheadline.weight(.semibold)
    /// What a tile says under its name: the bulb, or how many are on.
    static let about = Font.caption
    static let bigAbout = Font.footnote
    /// "70%" at a tile's top.
    static let level = Font.footnote.weight(.semibold).monospacedDigit()
    /// A block's own heading: an integration, "Rooms", a lamp's part.
    static let blockTitle = Font.headline
    /// Above a control: "Brightness", "Effect".
    static let label = Font.subheadline.weight(.semibold)
    static let hint = Font.subheadline.monospacedDigit()
    static let body = Font.body
    static let chip = Font.caption.weight(.semibold)
    static let choice = Font.subheadline
    static let button = Font.body.weight(.semibold)
    static let small = Font.footnote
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
