import SwiftUI

/// The round power button, lit in the colour of what it switches (`Power` in web/controls.jsx).
/// It takes its own taps, so one on it never also opens the tile it sits on.
struct PowerButton: View {
    /// Spoken: "Office", "Desk lamp", "All lights".
    var name: String
    var isOn: Bool
    /// The colours of what it switches; while lit it takes the first, else the accent.
    var glow = Glow([])
    var big = false
    var enabled = true
    var onSend: (Bool) -> Void

    var body: some View {
        let size = big ? Theme.bigPower : Theme.power
        let fill = glow.solid.flatMap(Color.init(hex:)) ?? Theme.accent.color
        let ink = glow.inkIsDark ? Theme.darkInk : Color.white
        Button {
            onSend(!isOn)
        } label: {
            Image(systemName: "power")
                .font(.system(size: big ? 22 : 18, weight: .semibold))
                .foregroundStyle(isOn ? ink : Theme.text.color)
                .frame(width: size, height: size)
                .background(Circle().fill(isOn ? fill : Theme.edge.color))
                .shadow(color: .black.opacity(isOn ? 0.22 : 0), radius: 2, y: 1)
                // A finger needs more than the small button.
                .frame(minWidth: Theme.touchTarget, minHeight: Theme.touchTarget)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.5)
        .animation(.easeInOut(duration: 0.2), value: isOn)
        .accessibilityLabel(name)
        .accessibilityIdentifier("power-\(name)")
        .accessibilityValue(isOn ? "On" : "Off")
        .accessibilityAddTraits(.isToggle)
    }
}
