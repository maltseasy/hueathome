import SwiftUI

/// The two ways to set what a light shows: a colour from the wheel, or a white by its temperature.
enum ColorPane: Equatable {
    case color, white
}

/// "Colour" and "White" side by side, for a light that can do both. Switching sends nothing.
struct PaneSwitch: View {
    var shown: ColorPane
    var onPick: (ColorPane) -> Void

    /// The segments stand this far inside their container and apart (the page's `.tabs`).
    private static let inset: CGFloat = 3
    /// A segment's corners plus the inset, so the two curves run side by side.
    private static let radius = Theme.controlRadius + inset
    /// The page's segment height. It is less than a finger needs, so a segment also takes
    /// touches on the inset above and below it.
    private static let segmentHeight: CGFloat = 40
    /// The page's `0 1px 2px` shadow under the selected segment: a native radius is about half
    /// a CSS blur.
    private static let shadowRadius: CGFloat = 1
    private static let shadowDrop: CGFloat = 1

    var body: some View {
        HStack(spacing: Self.inset) {
            segment("Colour", .color)
            segment("White", .white)
        }
        .padding(.horizontal, Self.inset)
        .background(Theme.track.color, in: RoundedRectangle(cornerRadius: Self.radius))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Colour or white")
    }

    private func segment(_ title: String, _ pane: ColorPane) -> some View {
        let selected = pane == shown
        return Button {
            onPick(pane)
        } label: {
            Text(title)
                .font(Theme.chip)
                .foregroundStyle(selected ? Theme.text.color : Theme.muted.color)
                .frame(maxWidth: .infinity, minHeight: Self.segmentHeight)
                .background {
                    if selected {
                        RoundedRectangle(cornerRadius: Theme.controlRadius)
                            .fill(Theme.surface.color)
                            .shadow(color: Theme.shadow.color, radius: Self.shadowRadius, y: Self.shadowDrop)
                    }
                }
                .padding(.vertical, Self.inset)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
