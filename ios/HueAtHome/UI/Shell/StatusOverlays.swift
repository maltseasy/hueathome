import SwiftUI

extension View {
    /// Lays the "can't reach the server" notice and the error toast over the foot of a screen: at the top they
    /// covered its title. Both float: nothing under a finger moves when one of them comes or goes.
    func statusOverlays(_ store: LiveStore) -> some View {
        overlay(alignment: .bottom) {
            VStack(spacing: Theme.s03) {
                OfflineNotice(store: store)
                Toast(store: store)
            }
            .padding(.bottom, Theme.s05)
        }
    }
}

/// Says the event stream is down and being retried, in Carbon's inline notification. What was last known
/// stays on screen under it.
private struct OfflineNotice: View {
    let store: LiveStore

    var body: some View {
        // Before the first answer the screen itself says so.
        if store.offline && store.snapshot != nil {
            Notice(kind: .error, text: "Can't reach the server. Retrying…")
                .accessibilityIdentifier("offline-pill")
                .padding(.horizontal, Theme.pageMargin)
                // It only tells: whatever is under it stays usable.
                .allowsHitTesting(false)
        }
    }
}

/// The last error, near the bottom, as Carbon's toast: inverse colours with the error's rule at its left. The
/// store takes it away after a few seconds; a tap does at once.
private struct Toast: View {
    let store: LiveStore

    /// Wider than this, a line of text is hard to take in at a glance.
    private static let widest: CGFloat = 440

    var body: some View {
        if let toast = store.toast {
            HStack(alignment: .top, spacing: Theme.s03) {
                CarbonIcon(name: .errorFilled, size: 16)
                    .foregroundStyle(Theme.supportErrorInverse.color)
                    .padding(.top, 1)
                Text(toast.text)
                    .type(.headingCompact01)
                    .foregroundStyle(Theme.textInverse.color)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            .padding(EdgeInsets(top: 14, leading: Theme.s05, bottom: 14, trailing: Theme.s05))
            .frame(maxWidth: Self.widest, minHeight: Theme.large, alignment: .leading)
            .background(Theme.backgroundInverse.color)
            .overlay(alignment: .leading) { Rectangle().fill(Theme.supportErrorInverse.color).frame(width: 3) }
            .contentShape(Rectangle())
            .onTapGesture { store.dismissToast() }
            .accessibilityIdentifier("toast")
            .padding(.horizontal, Theme.pageMargin)
            // Read out when it appears, and again when a new error replaces the text.
            .onChange(of: toast.id, initial: true) {
                AccessibilityNotification.Announcement(toast.text).post()
            }
        }
    }
}
