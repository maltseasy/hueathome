import SwiftUI

/// The top of the sheet, which stays put while the controls scroll: what the sheet is for, and
/// the way out.
struct SheetHeader: View {
    var title: String
    var onDone: () -> Void

    @Environment(\.dynamicTypeSize) private var textSize

    // The page's `.sheet-header`. The top padding also keeps the title clear of the drag indicator.
    private static let topPadding: CGFloat = 6
    private static let sidePadding: CGFloat = 8
    private static let bottomPadding: CGFloat = 4
    private static let gap: CGFloat = 8
    /// Room beside the word "Done", so more than the word takes the tap.
    private static let buttonPadding: CGFloat = 12

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: Self.gap) {
                // As wide as the button on the other side, so the title sits mid-sheet. At the
                // accessibility text sizes the title needs that room itself, and a second line.
                if !textSize.isAccessibilitySize {
                    done
                        .hidden()
                        .accessibilityHidden(true)
                }
                Text(title)
                    .font(Theme.sheetTitle)
                    .foregroundStyle(Theme.text.color)
                    .lineLimit(textSize.isAccessibilitySize ? 2 : 1)
                    .truncationMode(.tail)
                    .frame(maxWidth: .infinity)
                    .accessibilityAddTraits(.isHeader)
                Button(action: onDone) { done }
                    .buttonStyle(.plain)
            }
            .padding(.top, Self.topPadding)
            .padding(.horizontal, Self.sidePadding)
            .padding(.bottom, Self.bottomPadding)
            Rectangle()
                .fill(Theme.border.color)
                .frame(height: 1)
        }
    }

    private var done: some View {
        Text("Done")
            .font(Theme.button)
            .foregroundStyle(Theme.accent.color)
            .padding(.horizontal, Self.buttonPadding)
            .frame(minWidth: Theme.touchTarget, minHeight: Theme.touchTarget)
            .contentShape(Rectangle())
    }
}
