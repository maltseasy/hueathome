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

/// How a tile shows the lights that are on, as the page works it out (web/look.jsx, `glow`): their colours as a
/// few, weighed by how bright each is. Whites that hardly differ are one colour, and none of them is drawn as
/// the strong orange a bridge reports. The tile itself stays Carbon's layer: the colours fall into its top right
/// corner as a pool of light, colour the power square and make the bar under its name.
struct Glow: Equatable {
    /// What one light, or one colour of a scene's palette, shows: a white by its temperature, else a colour,
    /// else a plain warm white (`shown`). `brightness` weighs it against the others.
    struct Source: Equatable {
        var kelvin: Int?
        var color: String?
        var brightness: Int?
        /// A humidifier that is on.
        var mist = false

        init(kelvin: Int? = nil, color: String? = nil, brightness: Int? = nil, mist: Bool = false) {
            self.kelvin = kelvin
            self.color = color
            self.brightness = brightness
            self.mist = mist
        }

        init(_ device: Device) {
            self.init(
                kelvin: device.state.kelvin, color: device.state.color, brightness: device.state.brightness,
                mist: device.isHumidifier)
        }
    }

    /// A colour that stands for one or more lights, made of them by their weight.
    struct Part: Equatable {
        /// What it is, in OKLab.
        var lab: OKLab
        /// How much it counts: the brightness of its lights, together.
        var weight: Double
        /// Where its share of the bar starts and ends, from 0 to 1.
        var from: Double
        var to: Double
        /// As it is: the power square, the bar and the dot are this colour.
        var hex: String
        /// As it lights a pale tile by day, and a dark one by night.
        var day: String
        var night: String
    }

    /// A humidifier that is on.
    static let mist = "#9fd9f5"
    /// The two inks a lit power square can be written in: Carbon's darkest grey, or white.
    static let darkInk = "#161616"
    static let lightInk = "#ffffff"
    /// A light that says nothing of its colour: a plain warm bulb, in kelvin.
    static let plain = 2700
    /// Colours nearer than this (a distance in OKLab) are one colour.
    static let near = 0.07
    /// Colours shown for one tile, at most.
    static let most = 5
    /// The least share of the bar a colour is given, however few lights show it.
    static let least = 0.12
    /// By day the light on a tile is a wash: no darker than this (OKLCH lightness), no stronger than this chroma.
    static let dayLightness = 0.8
    static let dayChroma = 0.14
    /// By night it is no lighter than this, so that Carbon's light text reads on it.
    static let nightLightness = 0.52

    /// A white by its temperature as the eye has it in a room: pale, warm below 5,700 K, plain white there,
    /// cool above. Mixed in OKLab between these stops (`WHITES`).
    private static let whites: [(kelvin: Double, lab: OKLab)] = {
        let stops: [(Double, UInt32)] = [
            (2000, 0xFFB46B), (2700, 0xFFCE97), (4000, 0xFFE5C1), (5000, 0xFFF5E3), (5700, 0xFFFFFF), (6500, 0xD8E9FF),
            (9000, 0xBAD6FF),
        ]
        return stops.map { (kelvin: $0.0, lab: OKLab(RGBA($0.1))) }
    }()

    /// The colours of the lights, each once and weighed; empty while none is on. Only a light that is on and
    /// answers counts, and a humidifier with an empty tank is on and makes no light.
    var parts: [Part]

    init(_ lights: [Device]) {
        self.init(sources: lights.filter { $0.isLit && !$0.state.tankEmpty }.map(Source.init))
    }

    /// A scene's palette: every colour as bright as any other.
    init(palette: [String]) {
        self.init(sources: palette.map { Source(color: $0) })
    }

    /// Lights that are on, as they show.
    init(sources: [Source]) {
        let line = Self.ordered(Self.gather(sources))
        let total = line.reduce(0) { $0 + $1.weight }
        let shares = line.map { max($0.weight / total, Self.least) }
        let whole = shares.reduce(0, +)
        var from = 0.0
        parts = zip(line, shares).map { group, share in
            let to = from + share / whole
            defer { from = to }
            return Part(
                lab: group.lab, weight: group.weight, from: from, to: to, hex: group.lab.hex,
                day: Self.byDay(group.lab), night: Self.byNight(group.lab))
        }
    }

    var isLit: Bool { !parts.isEmpty }
    /// The colours, each as it is, in the order round the colour circle that the pool and the bar have them.
    var colors: [String] { parts.map(\.hex) }
    /// The colour most of the light is: the power square's. Of two as heavy, the first. Nil while nothing is lit.
    var solid: String? { heaviest?.hex }
    /// What is written on `solid`: whichever of the two inks stands out more against it (`--ink`); nil while
    /// nothing is lit.
    var ink: String? {
        guard let solid else { return nil }
        guard let color = RGBA(hex: solid) else { return Self.darkInk }
        return color.contrast(with: RGBA(0x161616)) >= color.contrast(with: RGBA(0xFFFFFF)) ? Self.darkInk : Self.lightInk
    }
    /// The ink is dark, as it is while nothing is lit.
    var inkIsDark: Bool { ink != Self.lightInk }

    private var heaviest: Part? {
        parts.reduce(nil) { best, part in best.map { part.weight > $0.weight ? part : $0 } ?? part }
    }

    // ---- the pool ----

    /// The colours of the pool by day or by night: one, or several that lie in rings about the corner.
    func pool(night: Bool) -> [String] { parts.map { night ? $0.night : $0.day } }

    /// How far a pool reaches, as a share of the tile's height: it grows with the level.
    static func reach(level: Int) -> Double { 0.55 + 0.007 * Double(level) }

    /// How strong it is, from 0 to 1.
    static func strength(level: Int) -> Double { 0.6 + 0.004 * Double(level) }

    /// Where the rings lie, each as a share of the reach from the corner: the first at 8%, the last at 70%.
    static func rings(_ count: Int) -> [Double] {
        count < 2 ? [0] : (0..<count).map { (8 + Double($0) * 62 / Double(count - 1)).rounded() / 100 }
    }

    /// How the pool fades from the corner to its reach, as a share of it: exp(-4.6 t²) by tenths of the way.
    static let fade: [(at: Double, strength: Double)] = [
        (0, 1), (0.1, 0.955), (0.2, 0.832), (0.3, 0.661), (0.4, 0.479), (0.5, 0.317), (0.6, 0.191), (0.7, 0.105),
        (0.8, 0.053), (0.9, 0.024), (1, 0),
    ]

    // ---- the bar ----

    /// A colour's stretch of the lit part of a bar, in points from its left end.
    struct Stretch: Equatable {
        var color: String
        var start: Double
        var end: Double
    }

    /// Each colour its share of a lit part `width` points long, with a line of the dark, two points wide,
    /// between two colours.
    func band(width: Double) -> [Stretch] {
        parts.enumerated().map { n, part in
            let start = part.from * width + (n == 0 ? 0 : 1)
            let end = part.to * width - (n == parts.count - 1 ? 0 : 1)
            return Stretch(color: part.hex, start: start, end: max(start, end))
        }
    }

    // ---- the colours ----

    /// The colour a light shows: a white by its temperature, else its colour, else a plain warm white.
    private static func shown(_ source: Source) -> OKLab {
        if source.mist { return OKLab(RGBA(hex: mist) ?? RGBA(0xFFFFFF)) }
        if let kelvin = source.kelvin, kelvin != 0 { return white(Double(kelvin)) }
        if let color = source.color.flatMap(RGBA.init(hex:)) { return OKLab(color) }
        return white(Double(plain))
    }

    private static func white(_ kelvin: Double) -> OKLab {
        let (first, last) = (whites[0], whites[whites.count - 1])
        let t = min(max((kelvin - first.kelvin) / (last.kelvin - first.kelvin), 0), 1)
        let position = { (n: Int) in (whites[n].kelvin - first.kelvin) / (last.kelvin - first.kelvin) }
        for n in whites.indices {
            if t <= position(n) || n == whites.count - 1 { return whites[n].lab }
            if t < position(n + 1) {
                // As chroma.js has it, from what a screen shows of the mixture: a white that mixes past what a
                // screen can show is held to it.
                let mixture = whites[n].lab.mixed(with: whites[n + 1].lab, by: (t - position(n)) / (position(n + 1) - position(n)))
                return OKLab(mixture.color)
            }
        }
        return last.lab
    }

    /// The lights as a few colours, each weighed by how many show it and how bright: the two nearest are made
    /// one, at their weighed middle, until none are near and there are no more than five.
    private static func gather(_ sources: [Source]) -> [(lab: OKLab, weight: Double)] {
        var groups = sources.map { (lab: shown($0), weight: Double(max(1, $0.brightness ?? 100))) }
        while true {
            var nearest: (apart: Double, i: Int, j: Int)?
            for i in groups.indices {
                for j in groups.indices where j > i {
                    let apart = groups[i].lab.distance(to: groups[j].lab)
                    if nearest == nil || apart < nearest!.apart { nearest = (apart, i, j) }
                }
            }
            guard let (apart, i, j) = nearest, apart < near || groups.count > most else { return groups }
            let (a, b) = (groups[i], groups[j])
            let weight = a.weight + b.weight
            groups[i] = (a.lab.mixed(with: b.lab, by: b.weight / weight), weight)
            groups.remove(at: j)
        }
    }

    /// Round the hues, beginning after their widest gap, so that neighbours are alike.
    private static func ordered(_ groups: [(lab: OKLab, weight: Double)]) -> [(lab: OKLab, weight: Double)] {
        let round = groups.enumerated().sorted {
            ($0.element.lab.hue, $0.offset) < ($1.element.lab.hue, $1.offset)
        }.map(\.element)
        func gap(_ n: Int) -> Double {
            (round[n].lab.hue - round[(n + round.count - 1) % round.count].lab.hue + 360).truncatingRemainder(dividingBy: 360)
        }
        let first = round.indices.reduce(0) { best, n in gap(n) > gap(best) ? n : best }
        return Array(round[first...] + round[..<first])
    }

    /// By day a wash on a white layer: lightened and calmed, then brought to what a screen shows.
    private static func byDay(_ lab: OKLab) -> String {
        // As chroma.js does it, from what a screen shows of the colour: with its channels held to their range.
        let (lightness, strong, hue) = OKLab(lab.color).lch
        let l = max(lightness, dayLightness)
        var chroma = min(strong, dayChroma)
        var colour = OKLab(l: l, chroma: chroma, hue: hue)
        while colour.isClipped && chroma > 0 {
            chroma = max(0, chroma - 0.004)
            colour = OKLab(l: l, chroma: chroma, hue: hue)
        }
        return colour.hex
    }

    /// By night the light itself, dimmed as a dimmer does (lightness and chroma together).
    private static func byNight(_ lab: OKLab) -> String {
        let dimmed = lab.l <= nightLightness
            ? lab : OKLab(l: nightLightness, a: lab.a * nightLightness / lab.l, b: lab.b * nightLightness / lab.l)
        return dimmed.hex
    }
}
