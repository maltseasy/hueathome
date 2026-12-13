import SwiftUI

/// The square power button, lit in the colour of what it switches (`Power` in web/controls.jsx). It takes
/// its own taps, so one on it never also opens the tile it sits on. Off, it is Carbon's accent layer; on, the
/// colour of its light with the ink that reads on it, or the primary button's blue where it has no light.
struct PowerButton: View {
    /// Whose it is, spoken as "Office power".
    var name: String
    var isOn: Bool
    /// The colours of what it switches; while lit it takes the first.
    var glow = Glow([])
    /// On a tile that glows, the button turns the tile's ink and the tile's colour round.
    var onGlow = false
    var enabled = true
    var onSend: (Bool) -> Void

    var body: some View {
        let solid = glow.solid.flatMap(Color.init(hex:))
        let ink = glow.inkIsDark ? Theme.darkInk : Color.white
        let fill: Color = onGlow ? ink : solid ?? Theme.buttonPrimary.color
        let mark: Color = onGlow ? solid ?? .white : solid == nil ? Theme.textOnColor.color : ink
        Button {
            onSend(!isOn)
        } label: {
            CarbonIcon(name: .power, size: 20)
                .foregroundStyle(isOn ? mark : Theme.iconPrimary.color)
                .frame(width: Theme.square, height: Theme.square)
                .background(isOn ? fill : Theme.layerAccent.color)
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
