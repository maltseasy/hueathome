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

    /// `"#rrggbb"`, ignoring opacity: for tests and descriptions.
    var hex: String {
        func byte(_ unit: Double) -> String {
            let value = Int((min(max(unit, 0), 1) * 255).rounded())
            return (value < 16 ? "0" : "") + String(value, radix: 16)
        }
        return "#" + byte(red) + byte(green) + byte(blue)
    }

    /// The relative luminance of WCAG, from 0 (black) to 1 (white).
    var luminance: Double {
        func linear(_ channel: Double) -> Double {
            channel <= 0.03928 ? channel / 12.92 : pow((channel + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
    }

    /// How much one colour stands out against another, from 1 to 21 (WCAG; `chroma.contrast`, which the
    /// page uses).
    func contrast(with other: RGBA) -> Double {
        let (one, two) = (luminance, other.luminance)
        return (max(one, two) + 0.05) / (min(one, two) + 0.05)
    }
}

/// What a tile, a power button or a panel shows of the lights that are on, and of a humidifier that is
/// (web/look.jsx, `glow`).
struct Glow: Equatable {
    /// A light that has no colour of its own.
    static let warm = "#ffc37a"
    /// A cold white, which as it is would not show on a pale page.
    static let cool = "#cbdcff"
    /// A humidifier that is on.
    static let mist = "#9fd9f5"
    /// The two inks a lit tile can write in: Carbon's darkest grey, or white.
    static let darkInk = "#161616"
    static let lightInk = "#ffffff"
    /// Whites above this show as `cool`.
    static let coolAbove = 5000
    /// At most this many colours, in the order of the lights.
    static let most = 4

    /// The colours of the lights that are on, each once; empty when none is. A humidifier with an empty tank is on
    /// and makes nothing: it gives none.
    var colors: [String]

    init(_ lights: [Device]) {
        var seen: [String] = []
        for light in lights where light.isLit && !light.state.tankEmpty {
            let color =
                light.isHumidifier
                ? Self.mist : (light.state.kelvin ?? 0) > Self.coolAbove ? Self.cool : (light.state.color ?? Self.warm)
            if !seen.contains(color) { seen.append(color) }
        }
        colors = Array(seen.prefix(Self.most))
    }

    var isLit: Bool { !colors.isEmpty }
    /// The colour a lit power button and a slider fill take: the first light's.
    var solid: String? { colors.first }
    /// What text and icons are written in on `solid`: whichever of the two inks stands out more against it
    /// (`--ink`); nil while nothing is lit.
    var ink: String? {
        guard let solid else { return nil }
        guard let color = RGBA(hex: solid) else { return Self.darkInk }
        return color.contrast(with: RGBA(0x161616)) >= color.contrast(with: RGBA(0xFFFFFF)) ? Self.darkInk : Self.lightInk
    }
    /// The ink is dark, as it is while nothing is lit.
    var inkIsDark: Bool { ink != Self.lightInk }
    /// The colours a lit tile's gradient runs through (`--glow`: 100°, mixed in OKLab), the last one twice so
    /// that it holds to the far edge; none while nothing is lit.
    var gradient: [String] { colors.last.map { colors + [$0] } ?? [] }
}
