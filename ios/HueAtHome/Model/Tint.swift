import Foundation

/// A colour as red, green and blue from 0 to 1, with how opaque it is.
struct RGBA: Equatable {
    var red: Double
    var green: Double
    var blue: Double
    var alpha: Double = 1

    init(red: Double, green: Double, blue: Double, alpha: Double = 1) {
        self.red = red
        self.green = green
        self.blue = blue
        self.alpha = alpha
    }

    /// From `0xrrggbb`.
    init(_ hex: UInt32, alpha: Double = 1) {
        self.init(
            red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255,
            alpha: alpha)
    }

    /// From the server's `"#rrggbb"`, or nil when the text is not a colour.
    init?(hex: String) {
        guard let (red, green, blue) = ColorMath.rgb(hex) else { return nil }
        self.init(red: red, green: green, blue: blue)
    }

    /// A straight blend of the two, channel by channel, as CSS `color-mix(in srgb, …)` does:
    /// `amount` of this colour and the rest of the other. Each side's opacity weighs its colour.
    func mixed(_ amount: Double, with other: RGBA) -> RGBA {
        let mine = amount * alpha
        let theirs = (1 - amount) * other.alpha
        let total = mine + theirs
        guard total > 0 else { return RGBA(red: 0, green: 0, blue: 0, alpha: 0) }
        return RGBA(
            red: (red * mine + other.red * theirs) / total,
            green: (green * mine + other.green * theirs) / total,
            blue: (blue * mine + other.blue * theirs) / total,
            alpha: total)
    }

    /// `"#rrggbb"`, ignoring opacity: for tests and descriptions.
    var hex: String {
        func byte(_ unit: Double) -> String {
            let value = Int((min(max(unit, 0), 1) * 255).rounded())
            return (value < 16 ? "0" : "") + String(value, radix: 16)
        }
        return "#" + byte(red) + byte(green) + byte(blue)
    }
}

/// How a light's colour tints its tile while it is on (public/styles.css, `.tile.is-on`). The
/// amounts are the page's, so a tile looks the same in both.
enum Tint {
    static let background = 0.11
    static let border = 0.28
    static let barFill = 0.80
    /// The swatch's glow is the light's colour at half strength.
    static let glow = 0.5

    static func background(_ light: RGBA, surface: RGBA) -> RGBA { light.mixed(background, with: surface) }
    static func border(_ light: RGBA, border edge: RGBA) -> RGBA { light.mixed(border, with: edge) }
    static func barFill(_ light: RGBA, surface: RGBA) -> RGBA { light.mixed(barFill, with: surface) }
}
