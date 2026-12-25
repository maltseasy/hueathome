import Foundation
import Testing
@testable import HueAtHome

/// How the lights that are on fill a tile, against what the page's own code gives for the same lights
/// (web/look.jsx at d1e36ed, run in Node with chroma-js 3.3.0 on made-up homes: Fixtures/glow.json). The page
/// is the rule; these tests keep this one the same.
struct GlowRuleTests {
    private struct Light: Decodable {
        var kind: String?
        var on: Bool?
        var reachable: Bool?
        var tankEmpty: Bool?
        var kelvin: Int?
        var color: String?
        /// The `access` of its colour, where it says one: "r" for a colour it only reports.
        var colorAccess: String?
        var brightness: Int?

        func device(_ n: Int) -> Device {
            var state: Values = ["on": .bool(on ?? true)]
            if let kelvin { state["kelvin"] = .number(Double(kelvin)) }
            if let color { state["color"] = .string(color) }
            if let brightness { state["brightness"] = .number(Double(brightness)) }
            if let tankEmpty { state["tankEmpty"] = .bool(tankEmpty) }
            let capabilities = colorAccess.map { ["color": Capability(type: "color", access: $0)] } ?? [:]
            return Device(
                id: "d\(n)", name: "d\(n)", kind: kind ?? "light", reachable: reachable ?? true, capabilities: capabilities,
                state: state)
        }
    }

    private struct Part: Decodable {
        var lab: [Double]
        var weight: Double
        var hex: String
        var from: Double
        var to: Double
    }

    private struct Case: Decodable {
        var name: String
        var lights: [Light]
        var lit: Bool
        var parts: [Part]?
        var solid: String?
        var ink: String?
        /// The bar's height, given where the lights show several colours.
        var bar: String?
    }

    private struct White: Decodable {
        var kelvin: Int
        var hex: String
        var lab: [Double]
    }

    private struct Tint: Decodable {
        var kelvin: Int
        var brightness: Int?
        var solid: String
        var ink: String

        enum CodingKeys: String, CodingKey {
            case kelvin, brightness, solid = "--solid", ink = "--ink"
        }
    }

    private struct Contrast: Decodable {
        var hex: String
        var dark: Double
        var white: Double
    }

    private struct Fixture: Decodable {
        var cases: [Case]
        var whites: [White]
        var tints: [Tint]
        var contrasts: [Contrast]
    }

    private static let fixture = try! JSONDecoder().decode(Fixture.self, from: Fixtures.data("glow", "json"))

    /// How far two `#rrggbb` are apart: the most one channel differs, in 256ths.
    private func apart(_ one: String, _ other: String) -> Int {
        guard let a = RGBA(hex: one), let b = RGBA(hex: other) else { return .max }
        return [(a.red, b.red), (a.green, b.green), (a.blue, b.blue)].map { abs(Int(($0 * 255).rounded()) - Int(($1 * 255).rounded())) }.max() ?? 0
    }

    private func close(_ lab: OKLab, _ expected: [Double]) -> Bool {
        abs(lab.l - expected[0]) < 1e-5 && abs(lab.a - expected[1]) < 1e-5 && abs(lab.b - expected[2]) < 1e-5
    }

    // ---- the page's own answers ----

    @Test func theColoursTheirOrderAndTheirSharesAreThePages() {
        #expect(Self.fixture.cases.count > 90)
        for expected in Self.fixture.cases {
            let glow = Glow(expected.lights.enumerated().map { $1.device($0) })
            let name = expected.name
            #expect(glow.isLit == expected.lit, "\(name)")
            guard let parts = expected.parts else {
                #expect(glow.parts.isEmpty && glow.solid == nil && glow.ink == nil, "\(name)")
                continue
            }
            #expect(glow.parts.count == parts.count, "\(name)")
            for (part, page) in zip(glow.parts, parts) {
                #expect(close(part.lab, page.lab), "\(name): \(part.lab) against \(page.lab)")
                #expect(part.weight == page.weight, "\(name)")
                #expect(abs(part.from * 100 - page.from) < 1e-7 && abs(part.to * 100 - page.to) < 1e-7, "\(name)")
                #expect(apart(part.hex, page.hex) <= 1, "\(name): \(part.hex) against \(page.hex)")
            }
            #expect(glow.solid.map { apart($0, expected.solid ?? "") <= 1 } == true, "\(name)")
            #expect(glow.ink == expected.ink, "\(name)")
            // Several colours are a bar of stretches; one is flat, and the bar is the ink.
            #expect((glow.parts.count > 1) == (expected.bar != nil), "\(name)")
        }
    }

    @Test func aWhiteIsAsThePageHasItForItsTemperature() {
        #expect(Self.fixture.whites.count > 20)
        for white in Self.fixture.whites {
            let glow = Glow(sources: [.init(kelvin: white.kelvin)])
            #expect(close(glow.parts[0].lab, white.lab), "\(white.kelvin) K")
            #expect(glow.parts[0].hex == white.hex, "\(white.kelvin) K: \(glow.parts[0].hex) against \(white.hex)")
        }
    }

    /// What an eye half used to the light sees: a warm bulb cream, 5,000 K white, a cold one faintly blue. Not an
    /// orange, and no one fixed blue for every cold white.
    @Test func aWhiteIsAsItLooksInTheRoomItLights() {
        func white(_ kelvin: Int) -> String { Glow.white(Double(kelvin)).hex }
        #expect(
            [2000, 2200, 2700, 2900, 4000, 4300, 5000, 6500].map(white)
                == ["#ffc750", "#ffce75", "#ffdca6", "#ffe1b4", "#fff4e4", "#fff7ed", "#ffffff", "#e5f0ff"])
        // Colder is bluer, all the way.
        #expect(white(5700) == "#f1f6ff" && white(9000) == "#d1e3ff" && white(12000) == "#c6dcff")
        #expect(Glow(sources: [.init(kelvin: 6500)]).colors == ["#e5f0ff"])
    }

    @Test func thePresetsAreInTheColoursThePageGivesThem() {
        let tints = SheetLayout.presets.map { Glow.tint(kelvin: $0.kelvin, brightness: $0.brightness) }
        #expect(SheetLayout.presets.map(\.name) == ["Daylight", "Cool bright", "Bright", "Concentrate", "Read", "Relax", "Dimmed", "Nightlight"])
        #expect(tints.map(\.solid) == ["#e5f0ff", "#fff4e4", "#ffdca6", "#fff7ed", "#ffe1b4", "#d7af66", "#b8a07b", "#776135"])
        #expect(tints.map(\.ink) == Array(repeating: Glow.darkInk, count: 7) + [Glow.lightInk])
    }

    @Test func aPresetsTintIsTheWhitesColourDarkerTheDimmerItIsAsThePageDrawsIt() {
        #expect(Self.fixture.tints.count > 40)
        for page in Self.fixture.tints {
            let tint = Glow.tint(kelvin: page.kelvin, brightness: page.brightness ?? 100)
            #expect(apart(tint.solid, page.solid) <= 1, "\(page.kelvin) K at \(page.brightness ?? 100): \(tint.solid) against \(page.solid)")
            #expect(tint.ink == page.ink, "\(page.kelvin) K at \(page.brightness ?? 100)")
        }
        // Dimmer is darker, and what is written on it follows.
        let (bright, dim) = (Glow.tint(kelvin: 2700, brightness: 100), Glow.tint(kelvin: 2700, brightness: 1))
        #expect(bright.ink == Glow.darkInk && dim.ink == Glow.lightInk)
        #expect(RGBA(hex: dim.solid)!.luminance < RGBA(hex: bright.solid)!.luminance)
    }

    @Test func contrastIsChromaJsOwn() {
        for page in Self.fixture.contrasts {
            let color = RGBA(hex: page.hex)!
            #expect(abs(color.contrast(with: RGBA(0x161616)) - page.dark) < 1e-9, "\(page.hex)")
            #expect(abs(color.contrast(with: RGBA(0xFFFFFF)) - page.white) < 1e-9, "\(page.hex)")
        }
    }

    // ---- what the rule says ----

    @Test func onlyLightsThatAreOnAndAnswerLightAnything() {
        #expect(!Glow([Device.light("a", on: false)]).isLit)
        #expect(!Glow([Device.light("a", reachable: false)]).isLit)
        #expect(!Glow([.humidifier("h", on: false)]).isLit)
        #expect(!Glow([.humidifier("h", reachable: false)]).isLit)
        #expect(!Glow([.humidifier("h", tankEmpty: true)]).isLit)
        #expect(!Glow([]).isLit)
        let none = Glow([Device.light("a", on: false)])
        #expect(none.solid == nil && none.ink == nil && none.colors.isEmpty && none.band(width: 100).isEmpty)
    }

    @Test func whitesThatHardlyDifferAreOneColourAndNoMoreThanFiveAreShown() {
        let warm = Glow([
            Device.light("a", kelvin: 2700), Device.light("b", kelvin: 2650), Device.light("c", kelvin: 2750),
            Device.light("d", color: "#ffe0b5"),
        ])
        // The page's own answer: the three 2,700 K-ish whites are one, and the cream #ffe0b5, which a warm white
        // now is itself, one with them. A cold white beside a warm one stays a second stretch.
        #expect(warm.parts.count == 1)
        #expect(Glow([Device.light("a", kelvin: 2700), Device.light("b", kelvin: 6500)]).parts.count == 2)
        let many = ["#ff2020", "#ff9020", "#20d040", "#20e0e0", "#2050ff", "#c020ff", "#ff20a0"]
        #expect(Glow(palette: many).parts.count == Glow.most)
        #expect(Glow(palette: many).parts.reduce(0) { $0 + $1.weight } == 700)
    }

    @Test func aLightWithNothingToSayOfItsColourIsAPlainWarmWhite() {
        #expect(Glow([Device.light("a")]).colors == ["#ffdca6"])
        #expect(Glow([Device.light("a")]).colors == [Glow.white(2700).hex])
    }

    /// The server gives a light in a white the colour of that white's glow, an orange: the white is what shows.
    @Test func aLightInAWhiteIsDrawnByItsTemperatureAndNotByTheColourTheServerGivesForIt() {
        #expect(Glow([Device.light("a", color: "#ff0000", kelvin: 6500)]).colors == ["#e5f0ff"])
        #expect(Glow([Device.light("a", color: "#ffaa57", kelvin: 2700)]).colors == ["#ffdca6"])
        // Set to a colour it has no temperature, and shows the colour.
        #expect(Glow([Device.light("a", color: "#ff0000")]).colors == ["#ff0000"])
    }

    /// A bulb that only reports a colour and cannot be given one is a plain warm bulb.
    @Test func aColourThatIsOnlyReadIsNotShown() {
        #expect(Glow([Device.light("a", color: "#ff0000", colorWritable: false)]).colors == ["#ffdca6"])
        #expect(Glow([Device.light("a", color: "#ff0000", kelvin: 4000, colorWritable: false)]).colors == ["#fff4e4"])
    }

    @Test func aHumidifierThatIsOnIsMist() {
        #expect(Glow([.humidifier("h")]).colors == [Glow.mist])
        #expect(Glow([.humidifier("h")]).solid == Glow.mist)
        #expect(Glow([.humidifier("h"), Device.light("a", color: "#ff0000")]).parts.count == 2)
    }

    @Test func aColourIsWeighedByHowBrightItsLightsAre() {
        let glow = Glow([Device.light("a", brightness: 20, color: "#ff0000"), Device.light("b", brightness: 80, color: "#0000ff")])
        #expect(glow.parts.map(\.weight).sorted() == [20, 80])
        // The square is the heavier, and the bar gives each its share.
        #expect(glow.solid == "#0000ff")
        #expect(abs(glow.parts[0].to - glow.parts[0].from - (glow.parts[0].weight == 20 ? 0.2 : 0.8)) < 1e-9)
        // Of two as heavy, the first round the circle.
        let level = Glow(palette: ["#ff0000", "#0000ff"])
        #expect(level.solid == level.parts[0].hex)
        // However few lights show a colour, it has its least share of the bar.
        let faint = Glow([Device.light("a", brightness: 1, color: "#ff0000"), Device.light("b", brightness: 100, color: "#0000ff")])
        let share = faint.parts.first { $0.hex == "#ff0000" }.map { $0.to - $0.from }
        #expect(abs((share ?? 0) - 0.12 / (0.12 + 100.0 / 101)) < 1e-9)
    }

    @Test func inkIsChosenByContrastAsThePageChoosesIt() {
        func ink(_ color: String) -> String? { Glow([Device.light("a", color: color)]).ink }
        for color in ["#ffdca6", "#e5f0ff", Glow.mist, "#7b7b7b", "#ff0000", "#0a84ff"] {
            #expect(ink(color) == Glow.darkInk, "\(color)")
        }
        for color in ["#5000ff", "#a437ff", "#777777", "#787878", "#7a7a7a"] {
            #expect(ink(color) == Glow.lightInk, "\(color)")
        }
        #expect(abs(RGBA(0x777777).contrast(with: RGBA(0xFFFFFF)) - 4.48) < 0.01)
        #expect(abs(RGBA(0x000000).contrast(with: RGBA(0xFFFFFF)) - 21) < 0.001)
    }

    // ---- the bar ----

    @Test func eachColourHasItsShareOfTheBarWithAnInkLineBetweenTwo() {
        let five = Glow(palette: ["#ff2020", "#20d040", "#2050ff", "#ffe020", "#20e0e0"])
        let stretches = five.band(width: 200)
        #expect(stretches.count == 5 && stretches.first?.start == 0 && abs((stretches.last?.end ?? 0) - 200) < 1e-9)
        for (one, next) in zip(stretches, stretches.dropFirst()) {
            #expect(abs(next.start - one.end - 2) < 1e-9, "a line of two points between two colours")
        }
        #expect(stretches.map(\.color) == five.colors)
        let one = Glow([Device.light("a", color: "#a437ff")]).band(width: 120)
        #expect(one == [Glow.Stretch(color: "#a437ff", start: 0, end: 120)])
        // A bar too short to show every colour never has one that ends before it starts.
        #expect(five.band(width: 3).allSatisfy { $0.end >= $0.start })
    }

    // ---- the colour maths ----

    @Test func everyColourOnAGridSurvivesTheRoundTripThroughOKLab() {
        for r in stride(from: 0, through: 255, by: 17) {
            for g in stride(from: 0, through: 255, by: 17) {
                for b in stride(from: 0, through: 255, by: 17) {
                    let color = RGBA(red: Double(r) / 255, green: Double(g) / 255, blue: Double(b) / 255)
                    #expect(OKLab(color).hex == color.hex, "\(color.hex)")
                }
            }
        }
    }
}
