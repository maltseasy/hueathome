import SwiftUI

/// A slider with its name above it and what it is set to at the right (`Level` in
/// web/controls.jsx). It sends as the finger moves; the store merges what it cannot send yet.
struct Level: View {
    var label: String
    /// "70%", "2700 K"; nothing while there is no value.
    var hint: String?
    var value: Int?
    var range: ClosedRange<Int>
    var step = 1
    var look = TouchSlider.Look.fill(Theme.accent.color)
    /// Spoken name, such as "Desk lamp brightness".
    var spokenName: String
    var enabled = true
    var onSend: (Int) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            FieldLabel(text: label, hint: hint)
                .accessibilityHidden(true)
            TouchSlider(
                value: value, range: range, step: step, look: look, enabled: enabled, label: spokenName,
                valueText: hint ?? "", onChange: onSend)
        }
    }
}
