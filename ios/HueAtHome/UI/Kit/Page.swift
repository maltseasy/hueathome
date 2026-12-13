import SwiftUI

extension View {
    /// For a screen that scrolls: what goes up goes under the page's colour, not behind the clock.
    func underStatusBar() -> some View {
        safeAreaInset(edge: .top, spacing: 0) {
            Color.clear.frame(height: 0).background(Theme.background.color)
        }
    }

    /// Lets go of a value a finger just set after a moment, so what the server says shows again. Hold with
    /// `held = value`; nil means nothing is held. For what no request of its own carries: what one does is held
    /// until it returns (`Binding.hold`).
    func releasing<Value: Equatable>(_ held: Binding<Value?>, after delay: Duration = .seconds(2)) -> some View {
        task(id: held.wrappedValue) {
            guard held.wrappedValue != nil else { return }
            try? await Task.sleep(for: delay)
            if !Task.isCancelled { held.wrappedValue = nil }
        }
    }
}

extension Binding {
    /// Shows `next` until `request` has returned (see `Held`). The server's echo comes on the other connection,
    /// so what worked is given a moment more for it; a refusal shows at once.
    func hold<Held1>(_ next: Held1, until request: @escaping () async -> Bool) where Value == Held<Held1> {
        let move = wrappedValue.hold(next)
        Task {
            if await request() { try? await Task.sleep(for: .seconds(HoldBook.echo)) }
            wrappedValue.release(move)
        }
    }
}
