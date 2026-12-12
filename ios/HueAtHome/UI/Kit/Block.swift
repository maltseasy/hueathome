import SwiftUI

extension View {
    /// A room, or anything else that belongs together: a rounded block on the page (`.block`).
    /// A block of words and controls has more room inside (`.block.text`).
    func block(text: Bool = false) -> some View {
        padding(text ? Theme.textBlockPadding : Theme.blockPadding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.block.color, in: RoundedRectangle(cornerRadius: Theme.blockRadius))
            .overlay(RoundedRectangle(cornerRadius: Theme.blockRadius).strokeBorder(Theme.edge.color))
    }

    /// For a screen that scrolls: what goes up goes under the page's colour, not behind the clock.
    func underStatusBar() -> some View {
        safeAreaInset(edge: .top, spacing: 0) {
            Color.clear.frame(height: 0).background(Theme.page.color)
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

/// A screen's big title: "Home", "Automations", "Settings".
struct PageTitle: View {
    var text: String

    var body: some View {
        Text(text)
            .font(Theme.title)
            .foregroundStyle(Theme.text.color)
            .accessibilityAddTraits(.isHeader)
    }
}

/// The words above a control, with what it is set to at the right: "Brightness" … "70%".
struct FieldLabel: View {
    var text: String
    var hint: String?

    var body: some View {
        HStack {
            Text(text)
                .font(Theme.label)
                .foregroundStyle(Theme.text.color)
            Spacer(minLength: 8)
            if let hint {
                Text(hint)
                    .font(Theme.hint)
                    .foregroundStyle(Theme.dimmed.color)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// A small rounded label: what a sensor sees, a light that is not answering (`.chip`).
struct Chip<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        HStack(spacing: 4) { content }
            .font(Theme.chip)
            .foregroundStyle(Theme.text.color)
            .padding(.horizontal, 11)
            .padding(.vertical, 5)
            .background(Theme.edge.color, in: Capsule())
    }
}
