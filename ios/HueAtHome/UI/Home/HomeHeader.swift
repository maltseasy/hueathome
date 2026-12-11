import SwiftUI

/// The top of Home: the title over the summary line and, at the right, "All off", "…" for
/// every light together, and Settings.
struct HomeHeader: View {
    /// Nil before the server's first answer: then only the title and Settings show.
    var model: HomeModel?
    var onAllOff: () -> Void
    var onAllMore: () -> Void
    var onOpenSettings: () -> Void

    @Environment(\.dynamicTypeSize) private var textSize

    // The page's header (`.topbar`, `.topbar-actions`, `.pill-button`).
    private static let minHeight: CGFloat = 64
    private static let gap: CGFloat = 16
    private static let actionGap: CGFloat = 8
    private static let pillPadding: CGFloat = 18
    /// The page's 20 pt dots, and the gear beside them, following the text size.
    private static let symbol = Font.title3.weight(.semibold)

    var body: some View {
        // Side by side; the buttons go under the title once the text is too large for one row.
        // The same views either way, so changing the text size rebuilds nothing.
        let layout =
            textSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Self.actionGap))
            : AnyLayout(HStackLayout(alignment: .top, spacing: Self.gap))
        layout {
            titles
            actions
        }
        .frame(minHeight: Self.minHeight, alignment: .top)
    }

    private var titles: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Home")
                .font(Theme.title)
                .foregroundStyle(Theme.text.color)
                .lineLimit(1)
                .accessibilityAddTraits(.isHeader)
            ZStack(alignment: .leading) {
                // Holds the line while there is nothing to say, so the header never changes height.
                Text(verbatim: " ").hidden()
                Text(model?.summary ?? "")
                    .foregroundStyle(Theme.muted.color)
                    .lineLimit(1)
                    .accessibilityIdentifier("home-summary")
            }
            .font(Theme.summary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var actions: some View {
        HStack(spacing: Self.actionGap) {
            if model?.showsAllOff == true {
                Button(action: onAllOff) {
                    Text("All off")
                        .font(Theme.chip)
                        .lineLimit(1)
                        .padding(.horizontal, Self.pillPadding)
                        .frame(minHeight: Theme.touchTarget)
                        .background(Theme.track.color, in: Capsule())
                }
            }
            if model?.showsAllMore == true {
                Button(action: onAllMore) {
                    // The symbol, not the character, whose dots would sit low in the pill.
                    Image(systemName: "ellipsis")
                        .font(Self.symbol)
                        .frame(minWidth: Theme.touchTarget, minHeight: Theme.touchTarget)
                        .background(Theme.track.color, in: Capsule())
                }
                .accessibilityLabel("All lights: brightness and colour")
            }
            Button(action: onOpenSettings) {
                Image(systemName: "gearshape")
                    .font(Self.symbol)
                    .foregroundStyle(Theme.muted.color)
                    .frame(minWidth: Theme.touchTarget, minHeight: Theme.touchTarget)
            }
            .accessibilityLabel("Settings")
        }
        .foregroundStyle(Theme.text.color)
        .buttonStyle(QuietButtonStyle())
        // The buttons keep their size; a long summary gives way instead.
        .fixedSize()
    }
}
