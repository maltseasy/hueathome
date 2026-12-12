import SwiftUI

extension View {
    /// Lays the "can't reach the server" pill and the error toast over the foot of a screen: at the top
    /// they covered its title. Both float: nothing under a finger moves when one of them comes or goes.
    /// `overTabs` keeps them clear of the tab bar.
    func statusOverlays(_ store: LiveStore, overTabs: Bool = false) -> some View {
        overlay(alignment: .bottom) {
            VStack(spacing: 8) {
                OfflinePill(store: store)
                Toast(store: store)
            }
            .padding(.bottom, overTabs ? 64 : 20)
        }
    }
}

/// The edge both overlays share: the danger colour at about a third (public/styles.css, `.offline`).
private enum DangerEdge {
    static let opacity = 0.35
    static let width: CGFloat = 1

    static var color: Color { Theme.danger.color.opacity(opacity) }
}

/// Says the event stream is down and being retried. What was last known stays on screen under it.
private struct OfflinePill: View {
    let store: LiveStore

    /// The page's `padding: 6px 14px`.
    private static let padding = EdgeInsets(top: 6, leading: 14, bottom: 6, trailing: 14)

    var body: some View {
        // Before the first answer the screen itself says so.
        if store.offline && store.snapshot != nil {
            Text("Can't reach the server. Retrying…")
                // The page's 13 / 600, which is also its field label.
                .font(Theme.label)
                .foregroundStyle(Theme.danger.color)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .padding(Self.padding)
                .background(Theme.dangerSurface.color, in: Capsule())
                .overlay { Capsule().strokeBorder(DangerEdge.color, lineWidth: DangerEdge.width) }
                .accessibilityIdentifier("offline-pill")
                .padding(.horizontal, Theme.pagePadding)
                // It only tells: whatever is under it stays usable.
                .allowsHitTesting(false)
        }
    }
}

/// The last error, near the bottom. The store takes it away after a few seconds; a tap does at once.
private struct Toast: View {
    let store: LiveStore

    /// The page's `padding: 12px 18px`.
    private static let padding = EdgeInsets(top: 12, leading: 18, bottom: 12, trailing: 18)
    private static let radius: CGFloat = 14
    /// Wider than this, a line of text is hard to take in at a glance.
    private static let widest: CGFloat = 440
    // The page's `0 8px 30px` at 35% black. A native shadow's radius is about half a CSS blur.
    private static let shadowOpacity = 0.35
    private static let shadowRadius: CGFloat = 15
    private static let shadowDrop: CGFloat = 8

    var body: some View {
        if let toast = store.toast {
            let shape = RoundedRectangle(cornerRadius: Self.radius)
            Text(toast.text)
                // The page's 14 / 600, the same style as a chip.
                .font(Theme.label)
                .foregroundStyle(Theme.danger.color)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .padding(Self.padding)
                .background {
                    shape.fill(Theme.dangerSurface.color)
                        .shadow(color: .black.opacity(Self.shadowOpacity), radius: Self.shadowRadius, y: Self.shadowDrop)
                }
                .overlay { shape.strokeBorder(DangerEdge.color, lineWidth: DangerEdge.width) }
                .contentShape(shape)
                .onTapGesture { store.dismissToast() }
                .accessibilityIdentifier("toast")
                .frame(maxWidth: Self.widest)
                .padding(.horizontal, Theme.pagePadding)
                // Read out when it appears, and again when a new error replaces the text.
                .onChange(of: toast.id, initial: true) {
                    AccessibilityNotification.Announcement(toast.text).post()
                }
        }
    }
}
