import Foundation
import Testing
import UIKit
@testable import HueAtHome

struct SliderMathTests {
    private let thumb: CGFloat = 30

    // ---- where a touch lands ----

    @Test func theThumbTravelsBetweenHalfItsWidthFromEachEnd() {
        #expect(SliderMath.ratio(x: 15, width: 230, thumb: thumb) == 0)
        #expect(SliderMath.ratio(x: 215, width: 230, thumb: thumb) == 1)
        #expect(SliderMath.ratio(x: 115, width: 230, thumb: thumb) == 0.5)
        #expect(SliderMath.thumbCentre(ratio: 0, width: 230, thumb: thumb) == 15)
        #expect(SliderMath.thumbCentre(ratio: 1, width: 230, thumb: thumb) == 215)
    }

    @Test func aTouchPastEitherEndCountsAsTheEnd() {
        #expect(SliderMath.ratio(x: -40, width: 230, thumb: thumb) == 0)
        #expect(SliderMath.ratio(x: 2, width: 230, thumb: thumb) == 0)
        #expect(SliderMath.ratio(x: 400, width: 230, thumb: thumb) == 1)
    }

    @Test func aBarTooNarrowToTravelStaysAtItsStart() {
        #expect(SliderMath.ratio(x: 10, width: 30, thumb: thumb) == 0)
    }

    // ---- values ----

    @Test func brightnessRunsFromOneToAHundredInWholeNumbers() {
        #expect(SliderMath.value(at: 0, in: 1...100) == 1)
        #expect(SliderMath.value(at: 1, in: 1...100) == 100)
        #expect(SliderMath.value(at: 0.5, in: 1...100) == 51)
        #expect(SliderMath.value(at: 1.7, in: 1...100) == 100)
    }

    @Test func aTemperatureMovesInStepsWithTheTopOfTheRangeAsItsLastStop() {
        #expect(SliderMath.value(at: 0, in: 2000...6535, step: 50) == 2000)
        #expect(SliderMath.value(at: 0.5, in: 2000...6535, step: 50) == 4250)
        #expect(SliderMath.value(at: 1, in: 2000...6535, step: 50) == 6535)
        #expect(SliderMath.value(at: 1, in: 2200...6500, step: 50) == 6500)
    }

    @Test func aValueSitsWhereItWasPickedAndNoValueSitsMidWay() {
        #expect(SliderMath.ratio(of: 1, in: 1...100) == 0)
        #expect(SliderMath.ratio(of: 100, in: 1...100) == 1)
        #expect(SliderMath.ratio(of: 500, in: 1...100) == 1)
        #expect(SliderMath.ratio(of: nil, in: 1...100) == 0.5)
        for value in [1, 17, 50, 83, 100] {
            #expect(SliderMath.value(at: SliderMath.ratio(of: value, in: 1...100), in: 1...100) == value)
        }
    }

    // ---- a drag, a scroll, or neither yet ----

    @Test func aBarIsDraggedOnlyAfterEightPointsSideways() {
        #expect(SliderMath.barIntent(dx: 7.9, dy: 0) == .undecided)
        #expect(SliderMath.barIntent(dx: 8, dy: 0) == .drag)
        #expect(SliderMath.barIntent(dx: -12, dy: 5) == .drag)
    }

    @Test func aTouchThatGoesUpOrDownIsGivenToThePage() {
        #expect(SliderMath.barIntent(dx: 3, dy: 8) == .scroll)
        #expect(SliderMath.barIntent(dx: 9, dy: -9) == .scroll)
        #expect(SliderMath.barIntent(dx: 5, dy: 5) == .undecided)
    }

    @Test func aFingerRestedOnTheColourFieldDragsItInAnyDirection() {
        #expect(SliderMath.fieldIntent(dx: 0, dy: 8, rested: true) == .drag)
        #expect(SliderMath.fieldIntent(dx: -6, dy: 6, rested: true) == .drag)
        #expect(SliderMath.fieldIntent(dx: 5, dy: 5, rested: true) == .undecided)
    }

    /// Else scrolling the panel past the field would change the light's colour.
    @Test func aFingerThatHeadsOffAtOnceUpOrDownScrollsPastTheColourField() {
        #expect(SliderMath.fieldIntent(dx: 0, dy: 8, rested: false) == .scroll)
        #expect(SliderMath.fieldIntent(dx: -6, dy: 9, rested: false) == .scroll)
        #expect(SliderMath.fieldIntent(dx: 9, dy: 3, rested: false) == .drag)
    }

    /// A slow scroll that starts on the field is under way before the finger could have rested there.
    @Test func aFingerThatMovesWhileItShouldBeStillHasNotRested() {
        #expect(SliderMath.strays(dx: 1, dy: -6, after: 0.1))
        #expect(!SliderMath.strays(dx: 2, dy: 2, after: 0.1))
        // Later it is a drag or a scroll by where it heads, not a finger that failed to rest.
        #expect(!SliderMath.strays(dx: 0, dy: -30, after: 0.2))
    }

    // ---- a touch that stops a moving page ----

    private final class GlidingPage: UIScrollView {
        override var isDecelerating: Bool { true }
    }

    /// A touch is given to the pan of the scroll view it lands in as well as to the control
    /// under it; that pan is how the control learns the page was still moving.
    @Test func aTouchOnAPageThatIsStillGlidingIsNotForTheControlUnderIt() {
        let page = GlidingPage()
        #expect(TouchRecognizer.pageIsMoving(among: [UITapGestureRecognizer(), page.panGestureRecognizer]))
    }

    @Test func aTouchOnAPageAtRestIsForTheControl() {
        let page = UIScrollView()
        // The sheet's own drag is a pan too, but not a scroll view's.
        let sheetDrag = UIPanGestureRecognizer()
        let card = UIView()
        card.addGestureRecognizer(sheetDrag)
        #expect(!TouchRecognizer.pageIsMoving(among: [page.panGestureRecognizer, sheetDrag]))
        #expect(!TouchRecognizer.pageIsMoving(among: []))
    }
}

/// What a tile and a power button show of the lights that are on (web/look.jsx, `glow`).
struct GlowTests {
    @Test func onlyLitLightsGlowEachColourOnceAndAtMostFour() {
        let lights = [
            Device.light("a", color: "#ff0000"), Device.light("b", color: "#ff0000"), Device.light("c", on: false, color: "#00ff00"),
            Device.light("d", color: "#0000ff", reachable: false), Device.light("e", color: "#111111"),
            Device.light("f", color: "#222222"), Device.light("g", color: "#333333"), Device.light("h", color: "#444444"),
        ]
        #expect(Glow(lights).colors == ["#ff0000", "#111111", "#222222", "#333333"])
        #expect(Glow([Device.light("x", on: false)]).isLit == false)
    }

    @Test func aLightWithoutAColourIsWarmAndACoolWhiteShowsPaleBlue() {
        #expect(Glow([Device.light("a")]).colors == [Glow.warm])
        #expect(Glow([Device.light("a", color: "#fff6ec", kelvin: 6500)]).colors == [Glow.cool])
        #expect(Glow([Device.light("a", color: "#ffd9a8", kelvin: 2700)]).colors == ["#ffd9a8"])
    }

    @Test func aWhiteAtFiveThousandKelvinKeepsItsColourAndAWarmerOneToo() {
        #expect(Glow([Device.light("a", color: "#ffe4c4", kelvin: 5000)]).colors == ["#ffe4c4"])
        #expect(Glow([Device.light("a", color: "#fff6ec", kelvin: 5001)]).colors == [Glow.cool])
    }

    @Test func aHumidifierThatIsOnGlowsAsMistAndOneOffOrAwayDoesNot() {
        #expect(Glow([.humidifier("h")]).colors == [Glow.mist])
        #expect(!Glow([.humidifier("h", on: false)]).isLit)
        #expect(!Glow([.humidifier("h", reachable: false)]).isLit)
        #expect(Glow([Device.light("a", color: "#ff0000"), .humidifier("h")]).colors == ["#ff0000", "#9fd9f5"])
    }

    /// The page writes on a colour in whichever of its two inks stands out more (chroma.js `contrast`).
    @Test func inkIsChosenByContrastAsThePageChoosesIt() {
        func ink(_ color: String) -> String? { Glow([Device.light("a", color: color)]).ink }
        for color in ["#ffc37a", "#cbdcff", "#9fd9f5", "#7b7b7b", "#ff0000", "#0a84ff"] {
            #expect(ink(color) == Glow.darkInk, "\(color)")
        }
        // #777777 and #787878 had dark ink by the luminance threshold this app used before; the page writes white.
        for color in ["#5000ff", "#a437ff", "#777777", "#787878", "#7a7a7a"] {
            #expect(ink(color) == Glow.lightInk, "\(color)")
        }
        #expect(Glow([Device.light("a", color: "#ffc37a")]).inkIsDark && !Glow([Device.light("a", color: "#5000ff")]).inkIsDark)
        let none = Glow([Device.light("a", on: false)])
        #expect(none.ink == nil && none.inkIsDark)
        #expect(abs(RGBA(0x777777).contrast(with: RGBA(0xFFFFFF)) - 4.48) < 0.01)
        #expect(abs(RGBA(0x000000).contrast(with: RGBA(0xFFFFFF)) - 21) < 0.001)
    }

    @Test func theGradientHoldsItsLastColourToTheFarEdge() {
        #expect(Glow([Device.light("a", on: false)]).gradient == [])
        #expect(Glow([Device.light("a", color: "#5000ff")]).gradient == ["#5000ff", "#5000ff"])
        #expect(Glow([Device.light("a", color: "#ff0000"), .humidifier("h")]).gradient == ["#ff0000", "#9fd9f5", "#9fd9f5"])
    }

    @Test func aColourIsReadFromTheServersTextAndWrittenBack() {
        #expect(RGBA(hex: "#fdae66")?.hex == "#fdae66")
        #expect(RGBA(hex: "fdae66") == nil)
        #expect(RGBA(0xFFB454).hex == "#ffb454")
    }

    // ---- theme colours ----

    /// SwiftUI works colours out on its drawing thread while something animates. A theme colour
    /// tied to the main actor stopped the app there.
    @Test func aThemeColourCanBeWorkedOutOffTheMainThread() async {
        let token = Token(light: RGBA(0xFFFFFF), dark: RGBA(0x181A20))
        let color = token.uiColor
        let (light, dark) = await Task.detached {
            (
                color.resolvedColor(with: UITraitCollection(userInterfaceStyle: .light)),
                color.resolvedColor(with: UITraitCollection(userInterfaceStyle: .dark))
            )
        }.value
        #expect(light == token.light.uiColor && dark == token.dark.uiColor)
    }

    /// A font that is not found is replaced by the system's without a word, and the app would no longer
    /// look like the page: both weights of IBM Plex Sans must load from the bundle.
    @Test func thePlexFontsAreBundledInBothWeights() {
        #expect(UIFont(name: Theme.regularName, size: 14) != nil)
        #expect(UIFont(name: Theme.semiboldName, size: 14) != nil)
    }
}
