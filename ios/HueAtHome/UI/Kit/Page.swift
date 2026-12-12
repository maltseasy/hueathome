import SwiftUI

extension View {
    /// For a screen that scrolls: what goes up goes under the page's colour, not behind the clock.
    func underStatusBar() -> some View {
        safeAreaInset(edge: .top, spacing: 0) {
            Color.clear.frame(height: 0).background(Theme.background.color)
        }
    }

    /// Lets go of a value a finger just set after a moment, so what the server says shows again
    /// (`useHeld` in web/controls.jsx). Hold with `held = value`; nil means nothing is held. For
    /// what the store does not hold itself: a light's state it does (see `HoldBook`).
    func releasing<Value: Equatable>(_ held: Binding<Value?>, after delay: Duration = .seconds(2)) -> some View {
        task(id: held.wrappedValue) {
            guard held.wrappedValue != nil else { return }
            try? await Task.sleep(for: delay)
            if !Task.isCancelled { held.wrappedValue = nil }
        }
    }
}
