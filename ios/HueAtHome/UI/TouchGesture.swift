import SwiftUI
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// One finger on a bar, a tile or the colour field, built for fingers first:
/// - nothing happens on touch-down, because that is also how a scroll starts;
/// - a bar is dragged once the finger has gone sideways, and a touch that goes up or down
///   instead is given to the page to scroll;
/// - the colour field is dragged in any direction once the finger has rested on it, and before
///   that as a bar is;
/// - a touch that lifts without travelling is a tap, reported where it lifted.
final class TouchRecognizer: UIGestureRecognizer {
    enum Mode {
        case bar, field
    }

    var mode = Mode.bar
    /// Told when a finger is down and may yet tap, and when it no longer is: what a press looks like.
    var onPress: (Bool) -> Void = { _ in }
    private var landed: CGPoint?
    private var landedAt: TimeInterval = 0
    /// Moved off where it landed before it had been down long enough to rest there.
    private var strayed = false
    /// Whether this touch travelled far enough to be a drag, rather than a tap.
    private(set) var dragged = false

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
        landedAt = touch.timestamp
        onPress(true)
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let landed, let touch = touches.first else { return }
        guard state == .possible else {
            state = .changed
            return
        }
        let now = touch.location(in: nil)
        let (dx, dy) = (now.x - landed.x, now.y - landed.y)
        let after = touch.timestamp - landedAt
        if SliderMath.strays(dx: dx, dy: dy, after: after) { strayed = true }
        let rested = after >= SliderMath.rest && !strayed
        switch mode == .bar ? SliderMath.barIntent(dx: dx, dy: dy) : SliderMath.fieldIntent(dx: dx, dy: dy, rested: rested) {
        case .drag:
            dragged = true
            onPress(false)
            state = .began
        case .scroll:
            onPress(false)
            state = .failed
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
        if landed != nil { onPress(false) }
        landed = nil
        strayed = false
        dragged = false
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

/// What a finger on a `TouchGesture` is doing.
enum TouchPhase: Equatable {
    /// Travelling: the touch is a drag.
    case moved
    /// Lifted. `dragged` is false for a touch that never travelled: a tap.
    case ended(dragged: Bool)
    /// Taken away by the system after it became a drag: nothing is set and nothing opens.
    case cancelled
}

/// `TouchRecognizer` for a SwiftUI view: `.gesture(TouchGesture(mode: .bar) { point, phase in … })`.
struct TouchGesture: UIGestureRecognizerRepresentable {
    var mode: TouchRecognizer.Mode
    /// Where the finger is, in the view's own coordinates: on every move of a drag, and where
    /// it lifts. Never on touch-down, and never for a touch that became a scroll.
    var onTouch: (CGPoint, TouchPhase) -> Void
    /// Only for how it looks: nothing is set or opened by a finger coming down.
    var onPress: (Bool) -> Void = { _ in }

    /// For a control that treats a tap and a drag alike, as a slider does: only where the finger is.
    init(mode: TouchRecognizer.Mode, onTouch: @escaping (CGPoint) -> Void) {
        self.mode = mode
        self.onTouch = { point, phase in if phase != .cancelled { onTouch(point) } }
    }

    /// For a control that tells a tap from a drag.
    init(mode: TouchRecognizer.Mode, onPress: @escaping (Bool) -> Void = { _ in }, onPhase: @escaping (CGPoint, TouchPhase) -> Void) {
        self.mode = mode
        self.onPress = onPress
        onTouch = onPhase
    }

    func makeUIGestureRecognizer(context: Context) -> TouchRecognizer {
        let recognizer = TouchRecognizer()
        recognizer.mode = mode
        recognizer.onPress = onPress
        return recognizer
    }

    func updateUIGestureRecognizer(_ recognizer: TouchRecognizer, context: Context) {
        recognizer.mode = mode
        recognizer.onPress = onPress
    }

    func handleUIGestureRecognizerAction(_ recognizer: TouchRecognizer, context: Context) {
        let point = context.converter.localLocation
        switch recognizer.state {
        case .began, .changed: onTouch(point, .moved)
        case .ended: onTouch(point, .ended(dragged: recognizer.dragged))
        case .cancelled: onTouch(point, .cancelled)
        default: break
        }
    }
}
