/// What the phone taps back for what a hand does to a light (`.sensoryFeedback`).
enum Haptic: Equatable {
    /// Switched on or off.
    case power
    /// A brightness passed another tenth.
    case tenth

    /// What sending `change` to `target`, as it shows now, feels like; nil for nothing.
    init?(_ change: Change, on target: ResolvedTarget) {
        if let on = change["on"]?.boolValue, on != target.lit {
            self = .power
        } else if let to = change.brightness, let from = target.state.brightness, SliderMath.passesTenth(from, to) {
            self = .tenth
        } else {
            return nil
        }
    }
}
