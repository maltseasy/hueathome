import Foundation

/// Where a bar's thumb sits and what a touch on it means (public/js/touch-slider.js). The thumb
/// travels between half its width from each end, so it never hangs over the bar.
enum SliderMath {
    /// How far a finger travels before a touch counts as a drag (`DRAG_START_PX`). Below this a
    /// touch is a tap or the start of a scroll, and nothing changes yet.
    static let dragStart: CGFloat = 8

    /// From 0 to 1: how far along the thumb's travel a touch at `x` is.
    static func ratio(x: CGFloat, width: CGFloat, thumb: CGFloat) -> Double {
        let travel = width - thumb
        guard travel > 0 else { return 0 }
        return Double(min(max((x - thumb / 2) / travel, 0), 1))
    }

    /// The value a place stands for: whole steps up from the lowest, with the highest as the
    /// last stop even when it is not on a step.
    static func value(at ratio: Double, in range: ClosedRange<Int>, step: Int = 1) -> Int {
        let span = Double(range.upperBound - range.lowerBound)
        let steps = (min(max(ratio, 0), 1) * span / Double(max(step, 1))).rounded()
        return min(range.upperBound, range.lowerBound + Int(steps) * max(step, 1))
    }

    /// From 0 to 1: where a value sits. Mid-way while there is no value to show.
    static func ratio(of value: Int?, in range: ClosedRange<Int>) -> Double {
        guard let value, range.upperBound > range.lowerBound else { return 0.5 }
        let clamped = min(max(value, range.lowerBound), range.upperBound)
        return Double(clamped - range.lowerBound) / Double(range.upperBound - range.lowerBound)
    }

    /// Whether a brightness going from one level to another passes a tenth, which a finger feels.
    static func passesTenth(_ from: Int, _ to: Int) -> Bool { from / 10 != to / 10 }

    /// The x of the thumb's centre, which is also where the fill ends.
    static func thumbCentre(ratio: Double, width: CGFloat, thumb: CGFloat) -> CGFloat {
        thumb / 2 + max(0, width - thumb) * CGFloat(ratio)
    }

    /// Whether a finger that has moved this far from where it landed is dragging the bar, is
    /// scrolling the page, or has not decided yet.
    enum Intent: Equatable {
        case undecided, drag, scroll
    }

    /// A bar is dragged sideways; anything that is more up-and-down than sideways is a scroll.
    static func barIntent(dx: CGFloat, dy: CGFloat) -> Intent {
        if abs(dx) >= dragStart && abs(dx) > abs(dy) { return .drag }
        if abs(dy) >= dragStart { return .scroll }
        return .undecided
    }

    /// How long a finger stays put on the colour field before it is taken to mean the field, and how far it
    /// may shift meanwhile: a finger is never quite still.
    static let rest: TimeInterval = 0.15
    static let shift: CGFloat = 4

    /// Whether a move shows that the finger did not stay put: further than a resting one goes, before the time
    /// it takes to rest.
    static func strays(dx: CGFloat, dy: CGFloat, after: TimeInterval) -> Bool {
        after < rest && hypot(dx, dy) > shift
    }

    /// The colour field is dragged in any direction once the finger has rested on it; before that it is a
    /// bar, so a finger that heads up or down at once scrolls the panel rather than changing the colour.
    static func fieldIntent(dx: CGFloat, dy: CGFloat, rested: Bool) -> Intent {
        guard rested else { return barIntent(dx: dx, dy: dy) }
        return hypot(dx, dy) >= dragStart ? .drag : .undecided
    }
}
