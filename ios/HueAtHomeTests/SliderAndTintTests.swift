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

/// Colours: read from the server's text, and the theme's on the drawing thread. How lights light a tile is `GlowRuleTests`.
struct GlowTests {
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
