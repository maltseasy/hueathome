import SwiftUI

/// The power switch of a light, a room or a zone: the system switch in the accent colour. It
/// keeps no value of its own; flipping it reports the new one and the store shows it at once.
struct PowerSwitch: View {
    var isOn: Bool
    /// False for something out of reach: the switch then does nothing and is dimmed.
    var enabled = true
    /// Spoken name, such as "Desk lamp power".
    var label: String
    var onChange: (Bool) -> Void

    /// A finger that lands this close still flips the switch, as on the page (`.switch::before`).
    /// The system switch is 31 pt high, so this makes its target taller than the least a finger needs.
    private static let reach: CGFloat = 10

    var body: some View {
        Toggle(label, isOn: Binding(get: { isOn }, set: { flip(to: $0) }))
            .labelsHidden()
            .fixedSize()
            .tint(Theme.accent.color)
            .disabled(!enabled)
            .padding(Self.reach)
            // Behind the switch, not around it, so a touch on the switch itself is the switch's alone.
            .background {
                Color.clear
                    .contentShape(Rectangle())
                    .onTapGesture { flip(to: !isOn) }
                    .allowsHitTesting(enabled)
                    .accessibilityHidden(true)
            }
            // The reach takes touches without the switch taking more room.
            .padding(-Self.reach)
    }

    private func flip(to on: Bool) {
        if enabled { onChange(on) }
    }
}
