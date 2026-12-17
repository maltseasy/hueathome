import Foundation

/// A colour in OKLab, worked out as chroma.js does for the page (web/look.jsx): the same matrices, so that a
/// colour is the same here as there. `l` is lightness from 0 to 1, `a` and `b` the two colour axes.
struct OKLab: Equatable {
    var l: Double
    var a: Double
    var b: Double

    init(l: Double, a: Double, b: Double) {
        self.l = l
        self.a = a
        self.b = b
    }

    /// From a colour on a screen.
    init(_ color: RGBA) {
        func linear(_ channel: Double) -> Double {
            let size = abs(channel)
            return (size <= 0.04045 ? size / 12.92 : pow((size + 0.055) / 1.055, 2.4)) * (channel < 0 ? -1 : 1)
        }
        let (r, g, b) = (linear(color.red), linear(color.green), linear(color.blue))
        let x = 0.4124564390896922 * r + 0.357576077643909 * g + 0.18043748326639894 * b
        let y = 0.21267285140562253 * r + 0.715152155287818 * g + 0.07217499330655958 * b
        let z = 0.0193338955823293 * r + 0.11919202588130297 * g + 0.9503040785363679 * b
        let long = cbrt(0.819022437996703 * x + 0.3619062600528904 * y - 0.1288737815209879 * z)
        let medium = cbrt(0.0329836539323885 * x + 0.9292868615863434 * y + 0.0361446663506424 * z)
        let short = cbrt(0.0481771893596242 * x + 0.2642395317527308 * y + 0.6335478284694309 * z)
        self.init(
            l: 0.210454268309314 * long + 0.7936177747023054 * medium - 0.0040720430116193 * short,
            a: 1.9779985324311684 * long - 2.4285922420485799 * medium + 0.450593709617411 * short,
            b: 0.0259040424655478 * long + 0.7827717124575296 * medium - 0.8086757549230774 * short)
    }

    /// From lightness, chroma and hue (degrees), the polar form of the same space.
    init(l: Double, chroma: Double, hue: Double) {
        let angle = hue * .pi / 180
        self.init(l: l, a: cos(angle) * chroma, b: sin(angle) * chroma)
    }

    /// Red, green and blue from 0 to 255 as the maths gives them: below 0 or over 255 where a screen cannot
    /// show the colour.
    var channels: (red: Double, green: Double, blue: Double) {
        func compand(_ linear: Double) -> Double {
            let size = abs(linear)
            return (size <= 0.0031308 ? size * 12.92 : 1.055 * pow(size, 1 / 2.4) - 0.055) * (linear < 0 ? -1 : 1)
        }
        let long = pow(l + 0.3963377773761749 * a + 0.2158037573099136 * b, 3)
        let medium = pow(l - 0.1055613458156586 * a - 0.0638541728258133 * b, 3)
        let short = pow(l - 0.0894841775298119 * a - 1.2914855480194092 * b, 3)
        let x = 1.2268798758459243 * long - 0.5578149944602171 * medium + 0.2813910456659647 * short
        let y = -0.0405757452148008 * long + 1.112286803280317 * medium - 0.0717110580655164 * short
        let z = -0.0763729366746601 * long - 0.4214933324022432 * medium + 1.5869240198367816 * short
        return (
            compand(3.2404541621141045 * x - 1.5371385127977166 * y - 0.498531409556016 * z) * 255,
            compand(-0.9692660305051868 * x + 1.8760108454466942 * y + 0.041556017530349834 * z) * 255,
            compand(0.055643430959114726 * x - 0.2040259135167538 * y + 1.0572251882231791 * z) * 255
        )
    }

    /// A screen cannot show it (`clipped()` in chroma.js). A colour on the edge of what a screen shows, that has
    /// been round the maths and back, is a hair over it: that is not clipped.
    var isClipped: Bool {
        let (red, green, blue) = channels
        return [red, green, blue].contains { $0 < -1e-6 || $0 > 255 + 1e-6 }
    }

    /// What a screen shows of it: each channel held to its range.
    var color: RGBA {
        let (red, green, blue) = channels
        func held(_ channel: Double) -> Double { min(max(channel / 255, 0), 1) }
        return RGBA(red: held(red), green: held(green), blue: held(blue))
    }

    /// `"#rrggbb"`, as chroma.js writes it.
    var hex: String { color.hex }

    /// Lightness, chroma and hue in degrees; a colour with no chroma has the hue 0.
    var lch: (l: Double, chroma: Double, hue: Double) {
        let chroma = (a * a + b * b).squareRoot()
        return (l, chroma, (chroma * 10000).rounded() == 0 ? 0 : hue)
    }

    /// The angle round the colour circle, from 0 to 360.
    var hue: Double { (atan2(b, a) * 180 / .pi + 360).truncatingRemainder(dividingBy: 360) }

    /// How far apart two colours look: the straight distance between them.
    func distance(to other: OKLab) -> Double {
        let (dl, da, db) = (l - other.l, a - other.a, b - other.b)
        return (dl * dl + da * da + db * db).squareRoot()
    }

    /// Part of the way to another colour, 0 being this one and 1 the other.
    func mixed(with other: OKLab, by fraction: Double) -> OKLab {
        OKLab(l: l + fraction * (other.l - l), a: a + fraction * (other.a - a), b: b + fraction * (other.b - b))
    }
}
