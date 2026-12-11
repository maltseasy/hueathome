import Foundation

/// A colour as the field holds it: hue in whole degrees (0 is red), saturation 0 to 1, at full
/// value. Brightness is a separate control, as the server stores it separately.
struct HueSaturation: Equatable {
    var hue: Int
    var saturation: Double
}

/// The colour maths of the field, the same as the page's (web/LightSheet.jsx), so that a
/// colour picked in either lands on the same `"#rrggbb"`.
enum ColorMath {
    /// `"#rrggbb"` at full value: its largest channel is 255, as the server stores a colour.
    static func hex(_ color: HueSaturation) -> String {
        func channel(_ n: Double) -> Double {
            let k = (n + Double(color.hue) / 60).truncatingRemainder(dividingBy: 6)
            return 1 - color.saturation * max(0, min(k, 4 - k, 1))
        }
        func hex2(_ unit: Double) -> String {
            let byte = Int((unit * 255).rounded())
            return (byte < 16 ? "0" : "") + String(byte, radix: 16)
        }
        return "#" + hex2(channel(5)) + hex2(channel(3)) + hex2(channel(1))
    }

    /// Red, green and blue from 0 to 1, or nil when the text is not `#rrggbb`.
    static func rgb(_ hex: String) -> (red: Double, green: Double, blue: Double)? {
        let digits = hex.dropFirst()
        guard hex.hasPrefix("#"), digits.count == 6, let value = Int(digits, radix: 16) else { return nil }
        return (Double(value >> 16 & 0xFF) / 255, Double(value >> 8 & 0xFF) / 255, Double(value & 0xFF) / 255)
    }

    /// The inverse of `hex`; how bright the colour is gets ignored, as the server ignores it.
    static func hueSaturation(_ hex: String) -> HueSaturation? {
        guard let (red, green, blue) = rgb(hex) else { return nil }
        let top = max(red, green, blue)
        let delta = top - min(red, green, blue)
        if top == 0 || delta == 0 { return HueSaturation(hue: 0, saturation: 0) }
        let sixth: Double
        if top == red {
            sixth = ((green - blue) / delta + 6).truncatingRemainder(dividingBy: 6)
        } else if top == green {
            sixth = (blue - red) / delta + 2
        } else {
            sixth = (red - green) / delta + 4
        }
        return HueSaturation(hue: Int((sixth * 60).rounded()) % 360, saturation: delta / top)
    }

    /// The palest a colour on the field gets: the bottom edge is not white, which no colour is.
    static let palest = 0.08

    /// The colour under a point of the field, given as shares of its width and height (0 to 1,
    /// from the left and from the top): hue across, pale at the bottom, vivid at the top
    /// (`Colour` in web/LightSheet.jsx). How bright a light is has its own slider.
    static func field(x: Double, y: Double) -> HueSaturation {
        let across = min(max(x, 0), 1)
        let down = min(max(y, 0), 1)
        return HueSaturation(hue: Int((across * 359).rounded()), saturation: (max(palest, 1 - down) * 100).rounded() / 100)
    }

    /// Where the pin sits for a colour, as shares of the field's width and height.
    static func place(of color: HueSaturation) -> (x: Double, y: Double) {
        (Double(color.hue) / 359, 1 - color.saturation)
    }
}
