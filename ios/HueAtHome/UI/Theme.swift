import SwiftUI
import UIKit

/// IBM Carbon as the page uses it (web/styles.scss and the Carbon themes under it): its dark g100 theme at every
/// hour, IBM Plex Sans, its spacing and type. Views take colours, type and spacing from here, never raw values.
/// Three things are the owner's, as on the page: every corner is square, a tile that is on is filled flat with its
/// lights' colour, and the app is dark whatever the phone's appearance is set to (a light's colour, a pale white
/// too, stands out on it): `UIUserInterfaceStyle` in Info.plist says so for every window, sheet and keyboard.
enum Theme {
    // ---- colours: each token's g10 value, which nothing shows any more, then its g100 (Carbon's token names) ----

    /// Behind everything.
    static let background = Token(0xF4F4F4, 0x161616)
    /// Pressed, hovered and chosen on the page itself: a ghost button, a picked row.
    static let backgroundHover = Token(RGBA(0x8D8D8D, alpha: 0.12), RGBA(0x8D8D8D, alpha: 0.16))
    static let backgroundSelected = Token(RGBA(0x8D8D8D, alpha: 0.2), RGBA(0x8D8D8D, alpha: 0.24))
    /// A tile, a block, a panel: the first layer on the page, and what rests on it.
    static let layer = Token(0xFFFFFF, 0x262626)
    static let layerHover = Token(0xE8E8E8, 0x333333)
    static let layerActive = Token(0xC6C6C6, 0x525252)
    /// What sits on a layer: the choices in a panel, a field in a block.
    static let layer2 = Token(0xF4F4F4, 0x393939)
    static let layerHover2 = Token(0xE8E8E8, 0x474747)
    /// A power button that is off, a sensor's sign.
    static let layerAccent = Token(0xE0E0E0, 0x393939)
    /// The chosen part of a content switcher, a slider's filled track.
    static let layerSelectedInverse = Token(0x161616, 0xF4F4F4)
    /// A toast's ground, and the error rule on it.
    static let backgroundInverse = Token(0x393939, 0xF4F4F4)
    static let supportErrorInverse = Token(0xFA4D56, 0xDA1E28)
    /// A text field on a layer.
    static let field = Token(0xF4F4F4, 0x393939)
    static let borderSubtle = Token(0xE0E0E0, 0x525252)
    static let borderStrong = Token(0x8D8D8D, 0x6F6F6F)
    static let borderInteractive = Token(0x0F62FE, 0x4589FF)
    static let borderInverse = Token(0x161616, 0xF4F4F4)

    static let textPrimary = Token(0x161616, 0xF4F4F4)
    static let textSecondary = Token(0x525252, 0xC6C6C6)
    static let textPlaceholder = Token(RGBA(0x161616, alpha: 0.4), RGBA(0xF4F4F4, alpha: 0.4))
    static let textOnColor = Token(0xFFFFFF, 0xFFFFFF)
    static let textInverse = Token(0xFFFFFF, 0x161616)
    static let textError = Token(0xDA1E28, 0xFF8389)
    static let textDisabled = Token(RGBA(0x161616, alpha: 0.25), RGBA(0xF4F4F4, alpha: 0.25))
    static let linkPrimary = Token(0x0F62FE, 0x78A9FF)
    static let iconPrimary = Token(0x161616, 0xF4F4F4)
    static let iconSecondary = Token(0x525252, 0xC6C6C6)
    static let iconInverse = Token(0xFFFFFF, 0x161616)
    static let supportError = Token(0xDA1E28, 0xFA4D56)
    static let supportSuccess = Token(0x24A148, 0x42BE65)
    static let supportWarning = Token(0xF1C21B, 0xF1C21B)
    static let supportInfo = Token(0x0043CE, 0x4589FF)
    static let focus = Token(0x0F62FE, 0xFFFFFF)
    static let toggleOff = Token(0x8D8D8D, 0x6F6F6F)
    static let overlay = Color.black.opacity(0.6)

    // Carbon's buttons: rest, pressed.
    static let buttonPrimary = Token(0x0F62FE, 0x0F62FE)
    static let buttonPrimaryActive = Token(0x002D9C, 0x002D9C)
    static let buttonSecondary = Token(0x393939, 0x6F6F6F)
    static let buttonSecondaryActive = Token(0x6F6F6F, 0x393939)
    static let buttonTertiary = Token(0x0F62FE, 0xFFFFFF)
    static let buttonTertiaryActive = Token(0x002D9C, 0xC6C6C6)
    static let buttonDanger = Token(0xDA1E28, 0xDA1E28)
    static let buttonDangerSecondary = Token(0xDA1E28, 0xFA4D56)
    static let buttonDangerActive = Token(0x750E13, 0x750E13)
    static let buttonDisabled = Token(light: RGBA(0xC6C6C6), dark: RGBA(0x8D8D8D, alpha: 0.3))
    static let textOnColorDisabled = Token(light: RGBA(0x8D8D8D), dark: RGBA(0xFFFFFF, alpha: 0.25))

    // The notifications' grounds: a quiet colour for what each kind says.
    static let notificationError = Token(0xFFF1F1, 0x262626)
    static let notificationWarning = Token(0xFCF4D6, 0x262626)
    static let notificationInfo = Token(0xEDF5FF, 0x262626)

    // The same in both themes.
    /// Ink on a pale light colour (`--ink` on the page).
    static let darkInk = Color(red: 0x16 / 255, green: 0x16 / 255, blue: 0x16 / 255)
    /// The warmth slider shows what it sets: warm on the left (`.warmth`; the whites as `Glow.white` has them).
    static let warmthTrack = Gradient(colors: [RGBA(0xFFC750).color, RGBA(0xFFF6EA).color, RGBA(0xE5F0FF).color])

    // ---- spacing: Carbon's scale ----

    static let s01: CGFloat = 2
    static let s02: CGFloat = 4
    static let s03: CGFloat = 8
    static let s04: CGFloat = 12
    static let s05: CGFloat = 16
    static let s06: CGFloat = 24
    static let s07: CGFloat = 32
    static let s08: CGFloat = 40
    static let s09: CGFloat = 48
    static let s10: CGFloat = 64

    /// The page's side margins on a phone, and the room under its last block.
    static let pageMargin = s05
    /// A tile's least height, and the room's own tile's.
    static let tileHeight: CGFloat = 144
    static let bigTileHeight: CGFloat = 160
    /// Two tiles side by side on a phone; one each on a phone too narrow for two of these.
    static let tileMinWidth: CGFloat = 150
    /// The square power button and a sensor's sign.
    static let square = s09
    /// The bar along a tile's foot that says how bright it is.
    static let barHeight = s02
    /// The same bar while it is lit in colours: six points of colour, and the line about them inside it.
    static let litBarHeight: CGFloat = 8
    /// A button, a field and a choice's tile: large (48), the default (40), small (32).
    static let large = s09
    /// The least a finger needs: Carbon's large size.
    static let touchTarget = s09
    static let medium = s08
    static let small: CGFloat = 32
    /// The least a finger needs: what looks smaller still answers over this.
    static let hit: CGFloat = 44
}

/// Carbon's type styles, in IBM Plex Sans (`type-style` in the page's styles). They follow the system text
/// size, each from its own size.
enum TypeStyle {
    case label01, bodyCompact01, bodyCompact02, body01, headingCompact01, headingCompact02
    case heading03, heading04, heading05

    private var semibold: Bool {
        switch self {
        case .headingCompact01, .headingCompact02: true
        default: false
        }
    }

    var size: CGFloat {
        switch self {
        case .label01: 12
        case .bodyCompact01, .body01, .headingCompact01: 14
        case .bodyCompact02, .headingCompact02: 16
        case .heading03: 20
        case .heading04: 28
        case .heading05: 32
        }
    }

    /// Letter spacing in points: Carbon's small sizes are set a little open.
    var tracking: CGFloat {
        switch self {
        case .label01: 0.32
        case .bodyCompact01, .body01, .headingCompact01: 0.16
        default: 0
        }
    }

    /// What Carbon's line height adds beyond Plex's own (1.3 times the size): only the roomy body style does.
    var lineSpacing: CGFloat { self == .body01 ? 2 : 0 }

    var font: Font {
        .custom(semibold ? Theme.semiboldName : Theme.regularName, size: size, relativeTo: relative)
    }

    private var relative: Font.TextStyle {
        switch self {
        case .label01: .caption
        case .heading03: .title3
        case .heading04: .title2
        case .heading05: .title
        default: .body
        }
    }
}

extension Theme {
    /// The PostScript names of the two weights the page uses: 400 and 600.
    static let regularName = "IBMPlexSans"
    static let semiboldName = "IBMPlexSans-SmBld"
}

extension View {
    /// Carbon's type style, with the letter spacing it asks for.
    func type(_ style: TypeStyle) -> some View {
        font(style.font).tracking(style.tracking).lineSpacing(style.lineSpacing)
    }
}

/// A colour with a light and a dark value. The app is dark throughout (`UIUserInterfaceStyle` in Info.plist), so
/// the dark one is what shows.
struct Token {
    let light: RGBA
    let dark: RGBA

    init(light: RGBA, dark: RGBA) {
        self.light = light
        self.dark = dark
    }

    init(_ light: RGBA, _ dark: RGBA) { self.init(light: light, dark: dark) }

    /// From `0xrrggbb`.
    init(_ light: UInt32, _ dark: UInt32) { self.init(light: RGBA(light), dark: RGBA(dark)) }

    func rgba(_ scheme: ColorScheme) -> RGBA { scheme == .dark ? dark : light }

    /// Follows the appearance it is drawn in, which is the app's and never the phone's: dark.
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
