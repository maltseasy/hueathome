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

    @Test func theWheelIsDraggedInAnyDirectionAndNeverScrolls() {
        #expect(SliderMath.wheelIntent(dx: 0, dy: 8) == .drag)
        #expect(SliderMath.wheelIntent(dx: -6, dy: 6) == .drag)
        #expect(SliderMath.wheelIntent(dx: 5, dy: 5) == .undecided)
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

/// The worked examples of the page's own colours for a light of `#5000ff`.
struct TintTests {
    private let light = RGBA(0x5000FF)
    private let darkSurface = RGBA(0x181A20)
    private let lightSurface = RGBA(0xFFFFFF)

    @Test func aTileThatIsOnTakesALittleOfItsLightsColour() {
        #expect(Tint.background(light, surface: darkSurface).hex == "#1e1739")
        #expect(Tint.background(light, surface: lightSurface).hex == "#ece3ff")
    }

    @Test func itsBarIsMostlyTheLightsColour() {
        #expect(Tint.barFill(light, surface: darkSurface).hex == "#4505d2")
        #expect(Tint.barFill(light, surface: lightSurface).hex == "#7333ff")
    }

    @Test func itsBorderBlendsTheColourWithTheHairline() {
        let dark = Tint.border(light, border: RGBA(0xFFFFFF, alpha: 0.08))
        #expect(dark.hex == "#6e2cff")
        #expect(abs(dark.alpha - 0.3376) < 0.0001)

        let bright = Tint.border(light, border: RGBA(0x000000, alpha: 0.09))
        #expect(bright.hex == "#4100cf")
        #expect(abs(bright.alpha - 0.3448) < 0.0001)
    }

    @Test func aColourIsReadFromTheServersTextAndWrittenBack() {
        #expect(RGBA(hex: "#fdae66")?.hex == "#fdae66")
        #expect(RGBA(hex: "fdae66") == nil)
        #expect(RGBA(0xFFB454).hex == "#ffb454")
    }

    @Test func mixingTwoClearColoursGivesNothing() {
        let clear = RGBA(0xFFFFFF, alpha: 0)
        #expect(clear.mixed(0.5, with: clear).alpha == 0)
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
}
