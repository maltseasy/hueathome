import SwiftUI

/// The page's main button (`.button` in public/styles.css): the accent, as wide as its place
/// allows. It has no pressed look, as on the page: what it starts shows at once instead.
struct FullWidthButtonStyle: ButtonStyle {
    /// The page's `padding: 10px 16px`.
    private static let padding = EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 16)
    /// How far a button that cannot be pressed now is faded, as on the page.
    private static let disabledOpacity = 0.6

    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(Theme.button)
            .foregroundStyle(Theme.onAccent.color)
            .multilineTextAlignment(.center)
            .padding(Self.padding)
            .frame(maxWidth: .infinity, minHeight: Theme.touchTarget)
            .background(Theme.accent.color, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
            .opacity(isEnabled ? 1 : Self.disabledOpacity)
    }
}
