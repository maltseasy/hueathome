import SwiftUI

/// The server's own page in a browser inside the app, for what the app does not draw itself
/// (automations, rooms, bridges). It brings its own bar, because the page has no way back.
struct WebPageScreen: View {
    let url: URL

    @Environment(\.dismiss) private var dismiss
    @State private var page = WebPageState()

    /// The bar names the app, not a screen: the page's own tabs move between its screens, and
    /// its title is "Home" on every one of them.
    private static let title = "hueathome"
    private static let hairline: CGFloat = 1

    var body: some View {
        VStack(spacing: 0) {
            bar
            content
        }
        .background(Theme.background.color)
    }

    private var bar: some View {
        HStack(spacing: Theme.tileGap) {
            // An unseen twin of "Done" on the left keeps the title in the middle of the screen.
            done.hidden().accessibilityHidden(true)
            Text(Self.title)
                .font(Theme.sheetTitle)
                .foregroundStyle(Theme.text.color)
                .lineLimit(1)
                .frame(maxWidth: .infinity)
                .accessibilityAddTraits(.isHeader)
            done
        }
        .padding(.horizontal, Theme.pagePadding)
        .background(Theme.surface.color)
        .overlay(alignment: .bottom) { Theme.border.color.frame(height: Self.hairline) }
    }

    private var done: some View {
        Button {
            dismiss()
        } label: {
            Text("Done")
                .font(Theme.button)
                .foregroundStyle(Theme.accent.color)
                .frame(minWidth: Theme.touchTarget, minHeight: Theme.touchTarget)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder private var content: some View {
        if page.phase == .failed {
            failure
        } else {
            ZStack {
                // The page lays out its own safe areas and keeps its tabs at the bottom edge, so
                // the view reaches that edge. It loads unseen, so no half-built page ever shows.
                WebView(url: url, page: page)
                    .ignoresSafeArea(edges: .bottom)
                    .opacity(page.phase == .loading ? 0 : 1)
                if page.phase == .loading {
                    ProgressView().tint(Theme.muted.color)
                }
            }
        }
    }

    private var failure: some View {
        VStack(spacing: Theme.sectionGap) {
            Text(ServerError.noAnswer.message)
                .foregroundStyle(Theme.muted.color)
                .multilineTextAlignment(.center)
            // Leaving the failed phase puts a new web view on screen, which loads the page afresh.
            Button("Try again") { page.phase = .loading }
                .buttonStyle(FullWidthButtonStyle())
        }
        .padding(Theme.pagePadding)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
