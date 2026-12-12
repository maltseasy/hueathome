import SwiftUI

/// The bar every brightness, warmth and speed is set with, as Carbon draws its slider: a thin track, filled
/// up to a square thumb. A finger can land anywhere on it, drag sideways, or tap to jump (see
/// `TouchRecognizer`).
struct TouchSlider: View {
    enum Look: Equatable {
        /// Filled from the left edge to the thumb.
        case fill
        /// The warmth track, warm to cool, with no fill.
        case warmth
    }

    /// Nil while there is nothing to show: the thumb then rests mid-way.
    var value: Int?
    var range: ClosedRange<Int>
    var step = 1
    var look = Look.fill
    var enabled = true
    /// Spoken name, such as "Desk lamp brightness".
    var label: String
    /// Spoken value, such as "40%".
    var valueText: String
    var onChange: (Int) -> Void

    /// How far one swipe up or down moves the value with VoiceOver, as a share of the range.
    private static let spokenStep = 0.05
    private static let disabledOpacity = 0.5
    /// Carbon's thumb is 14 across, and its track 2 thick, in a slider 48 tall.
    private static let thumb: CGFloat = 14
    private static let trackHeight: CGFloat = 2
    private static let warmthHeight: CGFloat = 8

    var body: some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            let centre = SliderMath.thumbCentre(
                ratio: SliderMath.ratio(of: value, in: range), width: width, thumb: Self.thumb)
            ZStack(alignment: .leading) {
                track
                if look == .fill {
                    Rectangle().fill(Theme.layerSelectedInverse.color)
                        .frame(width: centre, height: Self.trackHeight)
                }
                Rectangle()
                    .fill(Theme.layerSelectedInverse.color)
                    .frame(width: Self.thumb, height: Self.thumb)
                    .offset(x: centre - Self.thumb / 2)
            }
            .frame(height: Theme.large, alignment: .leading)
            .contentShape(Rectangle())
            .gesture(TouchGesture(mode: .bar) { point in set(at: point.x, width: width) })
        }
        .frame(height: Theme.large)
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
                .frame(height: Self.warmthHeight)
                .overlay(Rectangle().strokeBorder(Theme.borderSubtle.color, lineWidth: 1))
        } else {
            Theme.borderSubtle.color.frame(height: Self.trackHeight)
        }
    }

    private func set(at x: CGFloat, width: CGFloat) {
        let ratio = SliderMath.ratio(x: x, width: width, thumb: Self.thumb)
        send(SliderMath.value(at: ratio, in: range, step: step))
    }

    private func send(_ next: Int) {
        if next != value { onChange(next) }
    }
}
