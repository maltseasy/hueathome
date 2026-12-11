import SwiftUI

/// One quiet line in the middle of a Home with nothing to show yet: "Connecting…" before the
/// server's first answer, "No lights yet." when it has none.
struct CentredNotice: View {
    var text: String

    /// The page's notice is plain body text; the theme's other styles are all smaller or bolder.
    private static let font = Font.body
    /// The page leaves 18% of the screen's height above the line; this is that on a common phone.
    private static let gapAbove: CGFloat = 150

    var body: some View {
        Text(text)
            .font(Self.font)
            .foregroundStyle(Theme.muted.color)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.top, Self.gapAbove)
    }
}
