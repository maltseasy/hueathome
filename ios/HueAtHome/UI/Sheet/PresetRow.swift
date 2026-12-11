import SwiftUI

/// Eight colours one tap away, under the wheel.
struct PresetRow: View {
    var enabled: Bool
    /// Told the preset's own `"#rrggbb"`, which is sent exactly as written here.
    var onPick: (String) -> Void

    private struct Preset: Identifiable {
        /// Spoken only: the swatch shows the colour.
        let name: String
        let hex: String
        var id: String { hex }
    }

    /// The page's presets in its order (`PRESET_COLORS` in public/js/color-wheel.js).
    private static let presets = [
        Preset(name: "Red", hex: "#ff5a4d"),
        Preset(name: "Orange", hex: "#ff9a3c"),
        Preset(name: "Yellow", hex: "#ffd23c"),
        Preset(name: "Green", hex: "#5bd66b"),
        Preset(name: "Cyan", hex: "#3cc8d8"),
        Preset(name: "Blue", hex: "#4d7cff"),
        Preset(name: "Purple", hex: "#9b5cff"),
        Preset(name: "Pink", hex: "#ff5cb8"),
    ]
    private static let disabledOpacity = 0.5
    /// A swatch's touch area is wider than its circle by this much on each side. The row may
    /// reach that far into the sheet's side padding: the outer circles still line up with the
    /// padding, and the touch areas stay as wide as the phone allows.
    private static let reach = (Theme.touchTarget - Theme.presetSize) / 2

    var body: some View {
        // Each swatch takes an equal share of the width, up to a finger's: the row never wraps,
        // and with room to spare the circles stand as far apart as on the page.
        HStack(spacing: 0) {
            ForEach(Self.presets) { preset in
                Button {
                    onPick(preset.hex)
                } label: {
                    Circle()
                        .fill(Color(hex: preset.hex) ?? .clear)
                        .overlay(Circle().strokeBorder(.black.opacity(0.15), lineWidth: 1))
                        .frame(width: Theme.presetSize, height: Theme.presetSize)
                        .frame(minWidth: Theme.presetSize, maxWidth: Theme.touchTarget, minHeight: Theme.touchTarget)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(preset.name)
            }
        }
        .padding(.horizontal, -Self.reach)
        .frame(maxWidth: .infinity)
        .opacity(enabled ? 1 : Self.disabledOpacity)
        .disabled(!enabled)
    }
}
