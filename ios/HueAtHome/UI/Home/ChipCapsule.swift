import SwiftUI

/// The capsule every chip of a scene row is drawn in: at least a finger wide and high, and
/// taller when the text is larger.
struct ChipCapsule<Label: View>: View {
    var fill = Color.clear
    var border = Color.clear
    /// The lengths of the border's dashes and gaps; empty for a solid line.
    var dash: [CGFloat] = []
    var shadow = false
    @ViewBuilder var label: Label

    var body: some View {
        HStack(spacing: ChipSize.gap) { label }
            .font(Theme.chip)
            .lineLimit(1)
            .padding(.horizontal, ChipSize.sidePadding)
            .frame(minWidth: Theme.touchTarget, minHeight: Theme.touchTarget)
            .background(Capsule().fill(fill).surfaceShadow(shadow))
            .overlay(Capsule().strokeBorder(border, style: StrokeStyle(lineWidth: ChipSize.borderWidth, dash: dash)))
    }
}

/// The page's chip (`.chip`).
private enum ChipSize {
    static let gap: CGFloat = 8
    static let sidePadding: CGFloat = 14
    static let borderWidth: CGFloat = 2
}
