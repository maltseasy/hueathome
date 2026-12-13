import SwiftUI

extension View {
    /// Lays the notice about the connection and the error toast over the foot of a screen: at the top they
    /// covered its title. Both float: nothing under a finger moves when one of them comes or goes.
    func statusOverlays(_ store: LiveStore) -> some View {
        overlay(alignment: .bottom) {
            VStack(spacing: Theme.s03) {
                ConnectionNotice(store: store)
                Toast(store: store)
            }
            .padding(.bottom, Theme.s05)
        }
    }

    /// What a hand does is felt: a switch, a brightness passing a tenth, and a failure. On the screens and on the
    /// sheet over them; only the one in front plays it.
    func haptics(_ store: LiveStore, front: Bool = true) -> some View {
        sensoryFeedback(trigger: store.felt) { _, felt in
            front ? felt.map { $0.haptic == .power ? .impact(weight: .medium) : .selection } : nil
        }
        .sensoryFeedback(.error, trigger: store.toast?.id) { _, toast in front && toast != nil }
    }
}

/// What stands between this phone and the server, in Carbon's inline notification: the server is away, what
/// shows is from before and being brought up to date, or the server says things this app cannot read. What was
/// last known stays on screen under it, and nothing is sent meanwhile.
private struct ConnectionNotice: View {
    let store: LiveStore

    var body: some View {
        // Before the first answer the screen itself says so.
        if store.snapshot != nil, let (kind, text, id) = state {
            Notice(kind: kind, text: text, action: store.offline ? NoticeAction(title: "Try now", run: store.retry) : nil)
                .accessibilityIdentifier(id)
                .padding(.horizontal, Theme.pageMargin)
                // It takes a touch only where it has a button: otherwise whatever is under it stays usable.
                .allowsHitTesting(store.offline)
                .onChange(of: text, initial: true) { AccessibilityNotification.Announcement(text).post() }
        }
    }

    private var state: (Notice.Kind, String, String)? {
        if store.unreadable { return (.error, "This server's version is not understood", "version-notice") }
        if store.offline { return (.error, "Can't reach the server. Trying again…", "offline-pill") }
        if store.stale { return (.info, "Updating…", "updating-notice") }
        return nil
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
