import SwiftUI

/// The bar every brightness and temperature is set with. The bar is the track: a finger can
/// land anywhere on it, drag sideways, or tap to jump (see `TouchRecognizer`).
struct TouchSlider: View {
    enum Look: Equatable {
        /// Filled from the left edge to the thumb.
        case fill(Color)
        /// What it controls is off: a muted fill, and the whole bar faded.
        case off
        /// The Temperature track, warm to cool, with no fill.
        case white
    }

    /// Nil while there is nothing to show: the thumb then rests mid-way.
    var value: Int?
    var range: ClosedRange<Int>
    var step = 1
    var look = Look.fill(Theme.accent.color)
    var enabled = true
    /// Spoken name, such as "Desk lamp brightness".
    var label: String
    /// Spoken and visible value, such as "40%".
    var valueText: String
    var onChange: (Int) -> Void

    /// How far one swipe up or down moves the value with VoiceOver, as a share of the range.
    private static let spokenStep = 0.05
    private static let offOpacity = 0.6
    private static let disabledOpacity = 0.5

    var body: some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            let centre = SliderMath.thumbCentre(
                ratio: SliderMath.ratio(of: value, in: range), width: width, thumb: Theme.thumbSize)
            ZStack(alignment: .leading) {
                track
                fill.frame(width: centre)
                Circle()
                    .fill(Theme.thumb)
                    .overlay(Circle().strokeBorder(Theme.ring, lineWidth: 1))
                    .shadow(color: .black.opacity(0.35), radius: 2, y: 1)
                    .frame(width: Theme.thumbSize, height: Theme.thumbSize)
                    .offset(x: centre - Theme.thumbSize / 2)
            }
            .frame(height: Theme.barHeight)
            .clipShape(RoundedRectangle(cornerRadius: Theme.barRadius))
            // A little above and below the bar counts too, without the bar taking more room.
            .padding(.vertical, Theme.barReach)
            .contentShape(Rectangle())
            .gesture(TouchGesture(mode: .bar) { point in set(at: point.x, width: width) })
            .padding(.vertical, -Theme.barReach)
        }
        .frame(height: Theme.barHeight)
        .opacity(enabled ? (look == .off ? Self.offOpacity : 1) : Self.disabledOpacity)
        .allowsHitTesting(enabled)
        .accessibilityElement()
        .accessibilityLabel(label)
        .accessibilityValue(valueText)
        // An activation nothing handles is sent on as a tap at the bar's middle, which would
        // set it to half. Handled here, a VoiceOver double-tap does nothing: a swipe adjusts.
        // Having an action must not make the bar a button to VoiceOver.
        .accessibilityAction {}
        .accessibilityRemoveTraits(.isButton)
        .accessibilityAdjustableAction { direction in
            guard enabled else { return }
            let jump = max(step, Int((Double(range.upperBound - range.lowerBound) * Self.spokenStep).rounded()))
            let from = value ?? SliderMath.value(at: 0.5, in: range, step: step)
            let to = direction == .increment ? from + jump : from - jump
            send(min(max(to, range.lowerBound), range.upperBound))
        }
    }

    @ViewBuilder private var track: some View {
        if look == .white {
            LinearGradient(gradient: Theme.whiteTrack, startPoint: .leading, endPoint: .trailing)
        } else {
            Theme.track.color
        }
    }

    @ViewBuilder private var fill: some View {
        switch look {
        case .fill(let color): color
        case .off: Theme.muted.color
        case .white: Color.clear
        }
    }

    private func set(at x: CGFloat, width: CGFloat) {
        let ratio = SliderMath.ratio(x: x, width: width, thumb: Theme.thumbSize)
        send(SliderMath.value(at: ratio, in: range, step: step))
    }

    private func send(_ next: Int) {
        if next != value { onChange(next) }
    }
}
