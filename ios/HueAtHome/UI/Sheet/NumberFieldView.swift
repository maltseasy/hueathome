import SwiftUI

/// A number set with a bar, its name and value over it: brightness, temperature, and any other
/// number a device takes.
struct NumberFieldView: View {
    var field: NumberField
    /// The sheet's bars are the accent whatever the light shows, so they read as controls, not
    /// as the light. Temperature passes its own track.
    var look = TouchSlider.Look.fill(Theme.accent.color)
    var enabled: Bool
    /// Spoken name of the bar, such as "Desk lamp brightness".
    var spokenLabel: String
    var onChange: (Int) -> Void

    /// The least room between the name and the value when both are long (the page's `.field-head`).
    private static let headGap: CGFloat = 12
    /// The bar sits this far under its name (the page's `.sheet-field`).
    private static let barGap: CGFloat = 6

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: Self.headGap) {
                Text(field.label)
                    .font(Theme.label)
                Spacer(minLength: 0)
                Text(field.valueText)
                    .font(Theme.value)
            }
            .foregroundStyle(Theme.muted.color)
            TouchSlider(
                value: field.value, range: field.range, step: field.step, look: look, enabled: enabled,
                label: spokenLabel, valueText: field.valueText, onChange: onChange
            )
            .padding(.top, Self.barGap)
            if field.assumed {
                AssumedCaption()
                    .padding(.top, AssumedCaption.gap)
            }
        }
    }
}
