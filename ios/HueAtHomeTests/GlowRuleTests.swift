import Foundation
import Testing
@testable import HueAtHome

/// How the lights that are on light a tile, against what the page's own code gives for the same lights
/// (web/look.jsx at fdfa540, run in Node with chroma-js 3.3.0 on made-up homes: Fixtures/glow.json). The page
/// is the rule; these tests keep this one the same.
struct GlowRuleTests {
    private struct Light: Decodable {
        var kind: String?
        var on: Bool?
        var reachable: Bool?
        var tankEmpty: Bool?
        var kelvin: Int?
        var color: String?
        var brightness: Int?

        func device(_ n: Int) -> Device {
            var state: Values = ["on": .bool(on ?? true)]
            if let kelvin { state["kelvin"] = .number(Double(kelvin)) }
            if let color { state["color"] = .string(color) }
            if let brightness { state["brightness"] = .number(Double(brightness)) }
            if let tankEmpty { state["tankEmpty"] = .bool(tankEmpty) }
            return Device(id: "d\(n)", name: "d\(n)", kind: kind ?? "light", reachable: reachable ?? true, state: state)
        }
    }

    private struct Part: Decodable {
        var lab: [Double]
        var weight: Double
        var hex: String
        var day: String
        var night: String
        var from: Double
        var to: Double
    }

    private struct Stretch: Decodable {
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
        var pool: [String]?
        var poolNight: [String]?
        var band: [Stretch]?
    }

    private struct White: Decodable {
        var kelvin: Int
        var hex: String
        var lab: [Double]
    }

    private struct Contrast: Decodable {
        var hex: String
        var dark: Double
        var white: Double
    }

    private struct Fixture: Decodable {
        var cases: [Case]
        var whites: [White]
        var contrasts: [Contrast]
    }

    private static let fixture = try! JSONDecoder().decode(Fixture.self, from: Fixtures.data("glow", "json"))

    /// How far two `#rrggbb` are apart: the most one channel differs, in 256ths.
    private func apart(_ one: String, _ other: String) -> Int {
        guard let a = RGBA(hex: one), let b = RGBA(hex: other) else { return .max }
        return [(a.red, b.red), (a.green, b.green), (a.blue, b.blue)].map { abs(Int(($0 * 255).rounded()) - Int(($1 * 255).rounded())) }.max() ?? 0
    }

    /// A day colour of the page's, and ours: the same, or a step of chroma (0.004, with the rounding to a byte) apart. A colour right on the edge of
    /// what a screen shows (a pale blue at 255 in one channel) goes round the maths and back a hair over or under
    /// it, and the page then lightens it one step less or more: not a difference worth a screen's notice.
    private func sameByDay(_ one: String, _ other: String) -> Bool {
        guard let a = RGBA(hex: one), let b = RGBA(hex: other) else { return false }
        return OKLab(a).distance(to: OKLab(b)) <= 0.006
    }

    private func close(_ lab: OKLab, _ expected: [Double]) -> Bool {
        abs(lab.l - expected[0]) < 1e-5 && abs(lab.a - expected[1]) < 1e-5 && abs(lab.b - expected[2]) < 1e-5
    }

    // ---- the page's own answers ----

    @Test func theColoursTheirOrderAndTheirSharesAreThePages() {
        #expect(Self.fixture.cases.count > 80)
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
                #expect(abs(part.from - page.from / 100) < 1e-9 && abs(part.to - page.to / 100) < 1e-9, "\(name)")
                #expect(apart(part.hex, page.hex) <= 1, "\(name): \(part.hex) against \(page.hex)")
                #expect(sameByDay(part.day, page.day), "\(name) by day: \(part.day) against \(page.day)")
                #expect(apart(part.night, page.night) <= 1, "\(name) by night: \(part.night) against \(page.night)")
            }
            #expect(glow.solid.map { apart($0, expected.solid ?? "") <= 1 } == true, "\(name)")
            #expect(glow.ink == expected.ink, "\(name)")
            #expect(glow.pool(night: false).count == expected.pool?.count, "\(name)")
            #expect(zip(glow.pool(night: false), expected.pool ?? []).allSatisfy { sameByDay($0, $1) }, "\(name) by day")
            #expect(zip(glow.pool(night: true), expected.poolNight ?? []).allSatisfy { apart($0, $1) <= 1 }, "\(name) by night")
            // The bar: each colour from where its share starts to where it ends, to a tenth of a percent as the page writes it.
            for (part, page) in zip(glow.parts, expected.band ?? []) {
                #expect(abs(part.from * 100 - page.from) <= 0.05 + 1e-9 && abs(part.to * 100 - page.to) <= 0.05 + 1e-9, "\(name) bar")
                #expect(apart(part.hex, page.hex) <= 1, "\(name) bar")
            }
        }
    }

    @Test func aWhiteIsPaleByItsTemperatureAsThePageDrawsIt() {
        for white in Self.fixture.whites {
            let glow = Glow(sources: [.init(kelvin: white.kelvin)])
            #expect(close(glow.parts[0].lab, white.lab), "\(white.kelvin) K")
            #expect(apart(glow.parts[0].hex, white.hex) <= 1, "\(white.kelvin) K: \(glow.parts[0].hex) against \(white.hex)")
        }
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
        #expect(none.solid == nil && none.ink == nil && none.inkIsDark && none.colors.isEmpty)
        #expect(none.pool(night: false).isEmpty && none.band(width: 100).isEmpty)
    }

    @Test func whitesThatHardlyDifferAreOneColourAndNoMoreThanFiveAreShown() {
        let warm = Glow([
            Device.light("a", kelvin: 2700), Device.light("b", kelvin: 2650), Device.light("c", kelvin: 2750),
            Device.light("d", color: "#ffe0b5"),
        ])
        #expect(warm.parts.count == 1)
        let many = ["#ff2020", "#ff9020", "#20d040", "#20e0e0", "#2050ff", "#c020ff", "#ff20a0"]
        #expect(Glow(palette: many).parts.count == Glow.most)
        #expect(Glow(palette: many).parts.reduce(0) { $0 + $1.weight } == 700)
    }

    @Test func aLightWithNothingToSayOfItsColourIsAPlainWarmWhite() {
        #expect(Glow([Device.light("a")]).colors == ["#ffce97"])
        #expect(Glow([Device.light("a")]).colors == Glow(sources: [.init(kelvin: Glow.plain)]).colors)
    }

    @Test func aWhiteByItsTemperatureWinsOverItsColour() {
        let both = Glow([Device.light("a", color: "#ff0000", kelvin: 3000)])
        #expect(both.colors == Glow(sources: [.init(kelvin: 3000)]).colors)
        #expect(both.colors != ["#ff0000"])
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
        for color in ["#ffc37a", "#cbdcff", "#9fd9f5", "#7b7b7b", "#ff0000", "#0a84ff"] {
            #expect(ink(color) == Glow.darkInk, "\(color)")
        }
        for color in ["#5000ff", "#a437ff", "#777777", "#787878", "#7a7a7a"] {
            #expect(ink(color) == Glow.lightInk, "\(color)")
        }
        #expect(Glow([Device.light("a", color: "#ffc37a")]).inkIsDark && !Glow([Device.light("a", color: "#5000ff")]).inkIsDark)
        #expect(abs(RGBA(0x777777).contrast(with: RGBA(0xFFFFFF)) - 4.48) < 0.01)
        #expect(abs(RGBA(0x000000).contrast(with: RGBA(0xFFFFFF)) - 21) < 0.001)
    }

    @Test func byDayEveryColourIsLightAndCalmAndByNightNoneIsLight() {
        let colours = ["#ff0000", "#0000ff", "#00ff00", "#a437ff", "#000000", "#ffffff", "#808080", "#ff7a1a"]
        for color in colours {
            let part = Glow(palette: [color]).parts[0]
            let day = OKLab(RGBA(hex: part.day)!).lch
            let night = OKLab(RGBA(hex: part.night)!).lch
            // A hex is whole bytes, so a little under.
            #expect(day.l >= Glow.dayLightness - 0.01 && day.chroma <= Glow.dayChroma + 0.01, "\(color) by day")
            #expect(night.l <= Glow.nightLightness + 0.01, "\(color) by night")
        }
    }

    // ---- the pool and the bar ----

    @Test func aPoolGrowsAndStrengthensWithTheLevel() {
        #expect(abs(Glow.reach(level: 100) - 1.25) < 1e-12 && abs(Glow.reach(level: 1) - 0.557) < 1e-12)
        #expect(abs(Glow.strength(level: 100) - 1) < 1e-12 && abs(Glow.strength(level: 50) - 0.8) < 1e-12)
    }

    @Test func ringsLieFromEightToSeventyPercentOfTheReach() {
        #expect(Glow.rings(1) == [0])
        #expect(Glow.rings(2) == [0.08, 0.7])
        #expect(Glow.rings(3) == [0.08, 0.39, 0.7])
        #expect(Glow.rings(5) == [0.08, 0.24, 0.39, 0.55, 0.7])
        #expect(Glow.rings(4) == [0.08, 0.29, 0.49, 0.7])
    }

    @Test func thePoolFadesAsAGaussianFromTheCorner() {
        #expect(Glow.fade.count == 11 && Glow.fade.first?.strength == 1 && Glow.fade.last?.strength == 0)
        for (at, strength) in Glow.fade.dropLast() {
            #expect(abs(strength - exp(-4.6 * at * at)) < 0.001, "at \(at)")
        }
    }

    @Test func eachColourHasItsShareOfTheBarWithTheDarkBetweenTwo() {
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

    @Test func aColourAScreenCannotShowIsClippedAndAGreyHasNoHue() {
        #expect(OKLab(l: 0.8, chroma: 0.3, hue: 264).isClipped)
        #expect(!OKLab(l: 0.8, chroma: 0.05, hue: 264).isClipped)
        #expect(OKLab(RGBA(0x808080)).lch.hue == 0)
    }
}
