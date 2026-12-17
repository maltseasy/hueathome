import SwiftUI

/// The square power button, lit in the colour of what it switches (`Power` in web/controls.jsx; `GlowSquare`). It
/// takes its own taps, so one on it never also opens the tile it sits on.
struct PowerButton: View {
    /// Whose it is, spoken as "Office power".
    var name: String
    var isOn: Bool
    /// The colours of what it switches; while lit it takes the one most of it shows.
    var glow = Glow([])
    var enabled = true
    var onSend: (Bool) -> Void

    var body: some View {
        Button {
            onSend(!isOn)
        } label: {
            GlowSquare(glow: glow, isOn: isOn) { CarbonIcon(name: .power, size: 20) }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.5)
        .animation(.easeInOut(duration: 0.11), value: isOn)
        .accessibilityLabel("\(name) power")
        .accessibilityIdentifier("power-\(name)")
        .accessibilityValue(isOn ? "On" : "Off")
        .accessibilityAddTraits(.isToggle)
    }
}
