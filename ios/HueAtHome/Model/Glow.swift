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

    /// Whether dark ink reads better on it than white does: the page's pick (`chroma.contrast` against
    /// #161616 and white), the same colours' contrast ratios compared.
    var prefersDarkInk: Bool {
        let dark = RGBA(0x161616).luminance
        return (luminance + 0.05) / (dark + 0.05) >= 1.05 / (luminance + 0.05)
    }
}

/// What a tile, a power button or a panel shows of the lights, and humidifiers, that are on (web/look.jsx, `glow`).
struct Glow: Equatable {
    /// A light that has no colour of its own.
    static let warm = "#ffc37a"
    /// A cold white, which as it is would not show on a pale page.
    static let cool = "#cbdcff"
    /// A humidifier that is on.
    static let mist = "#9fd9f5"
    /// Whites above this show as `cool`.
    static let coolAbove = 5000
    /// At most this many colours, in the order of the lights.
    static let most = 4

    /// The colours of the lights that are on, each once; empty when none is.
    var colors: [String]

    init(_ lights: [Device]) {
        var seen: [String] = []
        for light in lights where light.isLit {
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
    /// Dark text and icons go on `solid` when they read better there than white ones.
    var inkIsDark: Bool { solid.flatMap(RGBA.init(hex:))?.prefersDarkInk ?? true }
}

/// How the server's words and readings are put to a person.
enum Words {
    /// `candle` becomes "Candle", `slow_fade` becomes "Slow fade" (`titled` in web/LightSheet.jsx).
    static func capitalised(_ word: String) -> String {
        let spaced = word.replacingOccurrences(of: "_", with: " ")
        return spaced.prefix(1).uppercased() + spaced.dropFirst()
    }

    /// A number as the page prints it: 41, never 41.0.
    static func number(_ value: Double) -> String {
        Int(exactly: value).map(String.init) ?? String(value)
    }

    /// What a presence sensor sees (`sees` in web/api.js).
    static func sees(_ sensor: Device) -> String { sees(reachable: sensor.reachable, state: sensor.state) }

    /// The same from what it last said: a sensor, or one point of its last hour.
    static func sees(reachable: Bool, state: Values) -> String {
        if !reachable { return "Sensor not answering" }
        guard let occupied = state.occupied else { return "No reading yet" }
        return occupied ? "Someone there" : "No one there"
    }
}
