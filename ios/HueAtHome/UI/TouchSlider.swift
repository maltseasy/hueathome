import SwiftUI

/// The bar every brightness, warmth and speed is set with, as the page draws its sliders: a bar to
/// grab anywhere, filled in the colour of its light. A finger can land anywhere on it, drag
/// sideways, or tap to jump (see `TouchRecognizer`).
struct TouchSlider: View {
    enum Look: Equatable {
        /// Filled from the left edge to the thumb.
        case fill(Color)
        /// The warmth track, warm to cool, with no fill.
        case warmth
    }

    /// Nil while there is nothing to show: the thumb then rests mid-way.
    var value: Int?
    var range: ClosedRange<Int>
    var step = 1
    var look = Look.fill(Theme.accent.color)
    var enabled = true
    /// Spoken name, such as "Desk lamp brightness".
    var label: String
    /// Spoken value, such as "40%".
    var valueText: String
    var onChange: (Int) -> Void

    /// How far one swipe up or down moves the value with VoiceOver, as a share of the range.
    private static let spokenStep = 0.05
    private static let disabledOpacity = 0.5
    /// The thumb's centre stays this far inside each end.
    private static let travelInset: CGFloat = 18

    var body: some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            let centre = SliderMath.thumbCentre(
                ratio: SliderMath.ratio(of: value, in: range), width: width, thumb: Self.travelInset)
            ZStack(alignment: .leading) {
                track
                fill.frame(width: centre + Theme.thumbWidth)
                RoundedRectangle(cornerRadius: Theme.thumbWidth / 2)
                    .fill(Theme.thumb)
                    .shadow(color: .black.opacity(0.55), radius: 2)
                    .frame(width: Theme.thumbWidth, height: Theme.thumbHeight)
                    .offset(x: centre - Theme.thumbWidth / 2)
            }
            .frame(height: Theme.sliderHeight)
            .clipShape(RoundedRectangle(cornerRadius: Theme.sliderRadius))
            .overlay(RoundedRectangle(cornerRadius: Theme.sliderRadius).strokeBorder(Theme.edge.color, lineWidth: 1))
            // A little above and below the bar counts too, without the bar taking more room.
            .padding(.vertical, Theme.sliderReach)
            .contentShape(Rectangle())
            .gesture(TouchGesture(mode: .bar) { point in set(at: point.x, width: width) })
            .padding(.vertical, -Theme.sliderReach)
        }
        .frame(height: Theme.sliderHeight)
        .opacity(enabled ? 1 : Self.disabledOpacity)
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
        if look == .warmth {
            LinearGradient(gradient: Theme.warmthTrack, startPoint: .leading, endPoint: .trailing)
        } else {
            Theme.sliderTrack.color
        }
    }

    @ViewBuilder private var fill: some View {
        switch look {
        case .fill(let color): color
        case .warmth: Color.clear
        }
    }

    private func set(at x: CGFloat, width: CGFloat) {
        let ratio = SliderMath.ratio(x: x, width: width, thumb: Self.travelInset)
        send(SliderMath.value(at: ratio, in: range, step: step))
    }

    private func send(_ next: Int) {
        if next != value { onChange(next) }
    }
}
