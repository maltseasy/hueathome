import SwiftUI

/// "Lights to change" in a room's or a zone's sheet: every light together, or one of them. One
/// line that scrolls sideways, so a room of many lights never pushes the controls down.
struct MemberChipRow: View {
    var chips: [MemberChip]
    /// The picked light's id; nil while "All" is picked.
    var selected: String?
    /// Told the light's id, or nil for "All".
    var onSelect: (String?) -> Void

    /// Between two chips (the page's `.chip-row`).
    private static let gap: CGFloat = 8

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Self.gap) {
                Chip(name: "All", dot: nil, lit: true, selected: selected == nil) { onSelect(nil) }
                ForEach(chips) { chip in
                    Chip(
                        name: chip.name, dot: chip.color.flatMap(Color.init(hex:)), lit: chip.lit,
                        selected: chip.id == selected
                    ) { onSelect(chip.id) }
                }
            }
            // The row runs to the sheet's edges; its first chip still starts at the side padding.
            .padding(.horizontal, Theme.sheetPadding)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Lights to change")
    }
}

/// One pill of the row. Picking it only says what the controls below edit: it sends nothing.
private struct Chip: View {
    var name: String
    /// The light's colour, when it reports one.
    var dot: Color?
    var lit: Bool
    var selected: Bool
    var onTap: () -> Void

    // The page's `.chip` and `.chip-dot`.
    private static let sidePadding: CGFloat = 14
    private static let contentGap: CGFloat = 8
    private static let borderWidth: CGFloat = 2
    private static let dotSize: CGFloat = 18
    /// The dot sits this far into the side padding, so it follows the pill's round end.
    private static let dotPull: CGFloat = 4
    /// A light that is off keeps its colour, dimmed.
    private static let unlitOpacity = 0.35

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: Self.contentGap) {
                if let dot {
                    Circle()
                        .fill(dot)
                        .overlay(Circle().strokeBorder(.black.opacity(0.18), lineWidth: 1))
                        .frame(width: Self.dotSize, height: Self.dotSize)
                        .opacity(lit ? 1 : Self.unlitOpacity)
                        .padding(.leading, -Self.dotPull)
                }
                Text(name)
                    .font(Theme.chip)
                    .foregroundStyle(Theme.text.color)
                    .lineLimit(1)
            }
            .padding(.horizontal, Self.sidePadding)
            .frame(minWidth: Theme.touchTarget, minHeight: Theme.touchTarget)
            .background(selected ? Theme.selectedChip.color : Theme.track.color, in: Capsule())
            .overlay(Capsule().strokeBorder(selected ? Theme.accent.color : .clear, lineWidth: Self.borderWidth))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
