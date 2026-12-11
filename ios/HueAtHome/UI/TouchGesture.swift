import SwiftUI
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// One finger on a bar or on the colour wheel, built for fingers first:
/// - nothing happens on touch-down, because that is also how a scroll starts;
/// - a bar is dragged once the finger has gone sideways, and a touch that goes up or down
///   instead is given to the page to scroll;
/// - the wheel is dragged in any direction;
/// - a touch that lifts without travelling is a tap, reported where it lifted.
final class TouchRecognizer: UIGestureRecognizer {
    enum Mode {
        case bar, wheel
    }

    var mode = Mode.bar
    private var landed: CGPoint?

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        guard landed == nil, let touch = touches.first, touches.count == 1 else {
            // A second finger takes no part.
            for touch in touches { ignore(touch, for: event) }
            return
        }
        // A touch that stops a moving page is not meant for the control under it.
        if Self.pageIsMoving(among: touch.gestureRecognizers ?? []) {
            state = .failed
            return
        }
        landed = touch.location(in: nil)
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let landed, let touch = touches.first else { return }
        guard state == .possible else {
            state = .changed
            return
        }
        let now = touch.location(in: nil)
        let (dx, dy) = (now.x - landed.x, now.y - landed.y)
        switch mode == .bar ? SliderMath.barIntent(dx: dx, dy: dy) : SliderMath.wheelIntent(dx: dx, dy: dy) {
        case .drag: state = .began
        case .scroll: state = .failed
        case .undecided: break
        }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        guard landed != nil else { return }
        // From `possible` this is a tap; after a drag it is the finger lifting.
        state = .ended
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        state = state == .possible ? .failed : .cancelled
    }

    override func reset() {
        super.reset()
        landed = nil
    }

    /// The page's scroll and the sheet's drag wait for this to give the touch up, which a bar
    /// does as soon as the finger heads up or down. Otherwise both would move at once.
    override func shouldBeRequiredToFail(by otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        otherGestureRecognizer is UIPanGestureRecognizer
    }

    /// Whether one of the recognizers a touch was given to is the pan of a scroll view on the
    /// move. The page is found through its pan, which is given the same touch: this
    /// recognizer's own `view` is SwiftUI's hosting view, which the scroll view sits inside.
    static func pageIsMoving(among recognizers: [UIGestureRecognizer]) -> Bool {
        recognizers.contains { other in
            guard other is UIPanGestureRecognizer, let scroll = other.view as? UIScrollView else { return false }
            return scroll.isDragging || scroll.isDecelerating
        }
    }
}

/// `TouchRecognizer` for a SwiftUI view: `.gesture(TouchGesture(mode: .bar) { point in … })`.
struct TouchGesture: UIGestureRecognizerRepresentable {
    var mode: TouchRecognizer.Mode
    /// Where the finger is, in the view's own coordinates: on every move of a drag, and where
    /// it lifts. Never on touch-down, and never for a touch that became a scroll.
    var onTouch: (CGPoint) -> Void

    func makeUIGestureRecognizer(context: Context) -> TouchRecognizer {
        let recognizer = TouchRecognizer()
        recognizer.mode = mode
        return recognizer
    }

    func updateUIGestureRecognizer(_ recognizer: TouchRecognizer, context: Context) {
        recognizer.mode = mode
    }

    func handleUIGestureRecognizerAction(_ recognizer: TouchRecognizer, context: Context) {
        switch recognizer.state {
        case .began, .changed, .ended: onTouch(context.converter.localLocation)
        default: break
        }
    }
}
