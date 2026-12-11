import SwiftUI

/// The "…" on a tile, a room or a zone. It opens everything beyond power and brightness in the
/// sheet and never sends anything itself, so a stray tap costs nothing.
struct MoreButton: View {
    /// What it belongs to, as spoken: "Desk lamp: more controls".
    var name: String
    var action: () -> Void

    /// The page's dots are 22 pt bold; this is the nearest style that follows the text size.
    private static let dots = Font.title3.weight(.bold)

    var body: some View {
        Button(action: action) {
            Image(systemName: "ellipsis")
                .font(Self.dots)
                .foregroundStyle(Theme.muted.color)
                .frame(minWidth: Theme.touchTarget, minHeight: Theme.touchTarget)
        }
        .buttonStyle(QuietButtonStyle())
        .accessibilityLabel(spokenLabel)
    }

    private var spokenLabel: String { "\(name): more controls" }
}
