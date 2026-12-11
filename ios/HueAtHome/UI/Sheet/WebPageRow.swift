import SwiftUI

/// The last row of the sheet: the way to what this app leaves to the server's own page.
struct WebPageRow: View {
    /// Opens the server's page. The sheet holds the page up, not this row: the row leaves the
    /// sheet when what it edits is removed, and that is done on the very page it opened.
    var onOpen: () -> Void

    // The page's `.row-button`.
    private static let minHeight: CGFloat = 52
    private static let verticalPadding: CGFloat = 10
    private static let sidePadding: CGFloat = 16
    private static let markGap: CGFloat = 12
    /// The line that says what the row is for sits close under it.
    private static let captionGap: CGFloat = 8

    var body: some View {
        VStack(alignment: .leading, spacing: Self.captionGap) {
            Button(action: onOpen) {
                HStack(spacing: Self.markGap) {
                    Text("More in the web page")
                        .font(Theme.button)
                        .foregroundStyle(Theme.text.color)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: "chevron.right")
                        .font(Theme.label)
                        .foregroundStyle(Theme.muted.color)
                        .accessibilityHidden(true)
                }
                .padding(.vertical, Self.verticalPadding)
                .padding(.horizontal, Self.sidePadding)
                .frame(minHeight: Self.minHeight)
                .background(Theme.background.color, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
                .overlay(
                    RoundedRectangle(cornerRadius: Theme.controlRadius).strokeBorder(Theme.border.color, lineWidth: 1)
                )
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Text("Names, rooms, scenes, loops and gradients are edited there.")
                .font(Theme.status)
                .foregroundStyle(Theme.muted.color)
        }
    }
}
