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
/// few, weighed by how bright each is. Whites that hardly differ are one colour. A tile that is on is filled flat
/// with the one most of its light is, written in the ink that reads on it, and where the lights show several the
/// bar under its name has each by its share. Nothing blends into anything.
struct Glow: Equatable {
    /// What one light, or one colour of a scene's palette, shows: a white by its temperature, else its colour, else
    /// a plain warm white (`shown`). `brightness` weighs it against the others.
    struct Source: Equatable {
        var kelvin: Int?
        /// Its own colour: none for a light that only says one and cannot be given one.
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
                kelvin: device.state.kelvin,
                color: device.capabilities["color"]?.isWritable == false ? nil : device.state.color,
                brightness: device.state.brightness, mist: device.isHumidifier)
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
        /// As it is: a stretch of the bar and the dot are this colour.
        var hex: String
    }

    /// A humidifier that is on.
    static let mist = "#9fd9f5"
    /// A light that says nothing of its colour is a plain warm bulb: a white of this temperature, in kelvin.
    static let plain = 2700.0
    /// The white an eye in a lit room takes for white, in kelvin (`NEUTRAL`).
    static let neutral = 5000.0
    /// How far the eye gets used to a light: none, and a warm bulb is orange; wholly, and all are white (`USED`).
    static let used = 0.5
    /// The two inks a tile can be written in: Carbon's darkest grey, or white.
    static let darkInk = "#161616"
    static let lightInk = "#ffffff"
    /// Colours nearer than this (a distance in OKLab) are one colour.
    static let near = 0.07
    /// Colours shown for one tile, at most.
    static let most = 5
    /// The least share of the bar a colour is given, however few lights show it.
    static let least = 0.12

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
            return Part(lab: group.lab, weight: group.weight, from: from, to: to, hex: group.lab.hex)
        }
    }

    var isLit: Bool { !parts.isEmpty }
    /// The colours, each as it is, in the order round the colour circle that the bar has them.
    var colors: [String] { parts.map(\.hex) }
    /// The colour most of the light is: the tile is filled with it. Of two as heavy, the first. Nil while
    /// nothing is lit.
    var solid: String? { heaviest?.hex }
    /// What is written on `solid`: whichever of the two inks stands out more against it (`--ink`); nil while
    /// nothing is lit.
    var ink: String? { solid.map(Self.ink(on:)) }

    /// Whichever of the two inks stands out more against a colour (`inkOn`).
    static func ink(on hex: String) -> String {
        guard let color = RGBA(hex: hex) else { return darkInk }
        return color.contrast(with: RGBA(0x161616)) >= color.contrast(with: RGBA(0xFFFFFF)) ? darkInk : lightInk
    }

    private var heaviest: Part? {
        parts.reduce(nil) { best, part in best.map { part.weight > $0.weight ? part : $0 } ?? part }
    }

    // ---- the bar ----

    /// A colour's stretch of the lit part of a bar, in points from its left end.
    struct Stretch: Equatable {
        var color: String
        var start: Double
        var end: Double
    }

    /// Each colour its share of a lit part `width` points long, with a line two points wide between two colours
    /// (of the ink: the bar draws it).
    func band(width: Double) -> [Stretch] {
        parts.enumerated().map { n, part in
            let start = part.from * width + (n == 0 ? 0 : 1)
            let end = part.to * width - (n == parts.count - 1 ? 0 : 1)
            return Stretch(color: part.hex, start: start, end: max(start, end))
        }
    }

    // ---- the colours ----

    /// What a white at a brightness looks like, for something that sets it (a preset): the white's colour, darker
    /// the dimmer it is, and the ink that reads on it (`tint` in web/look.jsx).
    static func tint(kelvin: Int, brightness: Int = 100) -> (solid: String, ink: String) {
        let dark = OKLab(RGBA(0x161616))
        let solid = dark.mixed(with: OKLab(white(Double(kelvin))), by: 0.4 + 0.6 * (Double(brightness) / 100).squareRoot()).hex
        return (solid, ink(on: solid))
    }

    /// The colour a light shows: a white by its temperature (one that says nothing of its colour is a plain warm
    /// bulb), else its own (`shown`).
    private static func shown(_ source: Source) -> OKLab {
        if source.mist { return OKLab(RGBA(hex: mist) ?? RGBA(0xFFFFFF)) }
        if let kelvin = source.kelvin, kelvin != 0 { return OKLab(white(Double(kelvin))) }
        return OKLab(source.color.flatMap(RGBA.init(hex:)) ?? white(plain))
    }

    /// A white of this temperature as it looks in the room it lights: a warm bulb cream, a cold one faintly blue
    /// (`white` in web/look.jsx). Not the colour of its glow beside daylight (`temperature`, what the server says
    /// of it: 2,700 K as a strong orange), which no one sees: an eye gets used to the light it is in, here by half
    /// (von Kries).
    static func white(_ kelvin: Double) -> RGBA {
        let seen = zip(bytes(kelvin), bytes(neutral)).map { pow(max($0, 1) / $1, used) }
        let most = seen.max() ?? 1
        return RGBA(red: seen[0] / most, green: seen[1] / most, blue: seen[2] / most)
    }

    /// A blackbody's colour as the page reads it for a white: each channel a whole number from 0 to 255
    /// (`chroma.temperature(kelvin).rgb()`).
    private static func bytes(_ kelvin: Double) -> [Double] {
        let glow = temperature(kelvin)
        return [glow.red, glow.green, glow.blue].map { ($0 * 255).rounded() }
    }

    /// `chroma.temperature`: a blackbody's colour (Neil Bartlett's fit), each channel held to its range.
    static func temperature(_ kelvin: Double) -> RGBA {
        let temp = kelvin / 100
        var red = 255.0, green = 0.0, blue = 255.0
        if temp < 66 {
            if temp >= 6 { green = -155.25485562709179 - 0.44596950469579133 * (temp - 2) + 104.49216199393888 * log(temp - 2) }
            blue = temp < 20 ? 0 : -254.76935184120902 + 0.8274096064007395 * (temp - 10) + 115.67994401066147 * log(temp - 10)
        } else {
            red = 351.97690566805693 + 0.114206453784165 * (temp - 55) - 40.25366309332127 * log(temp - 55)
            green = 325.4494125711974 + 0.07943456536662342 * (temp - 50) - 28.0852963507957 * log(temp - 50)
        }
        func held(_ channel: Double) -> Double { min(max(channel, 0), 255) / 255 }
        return RGBA(red: held(red), green: held(green), blue: held(blue))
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
}
