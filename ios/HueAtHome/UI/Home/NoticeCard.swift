import SwiftUI

/// An integration that needs a person, at the top of Home. The app has no pairing forms of its
/// own: the button opens the server's page, which has them.
struct NoticeCard: View {
    var notice: NoticeModel
    var onSetUp: () -> Void

    // The page's integration card (`.card`, `.integration-head`).
    private static let radius: CGFloat = 22
    private static let padding = EdgeInsets(top: 22, leading: 20, bottom: 22, trailing: 20)
    private static let gap: CGFloat = 14
    private static let headGap: CGFloat = 12

    var body: some View {
        VStack(alignment: .leading, spacing: Self.gap) {
            HStack(alignment: .firstTextBaseline, spacing: Self.headGap) {
                Text(notice.name)
                    .font(Theme.roomName)
                    .foregroundStyle(Theme.text.color)
                    .accessibilityAddTraits(.isHeader)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text(notice.status)
                    .font(Theme.label)
                    .foregroundStyle(notice.isProblem ? Theme.danger.color : Theme.muted.color)
            }
            if let message = notice.message {
                Text(message)
                    .font(Theme.summary)
                    .foregroundStyle(Theme.muted.color)
            }
            Button(action: onSetUp) {
                Text("Set up in the web page")
                    .font(Theme.button)
                    .foregroundStyle(Theme.onAccent.color)
                    .frame(maxWidth: .infinity, minHeight: Theme.touchTarget)
                    .background(Theme.accent.color, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
            }
            .buttonStyle(QuietButtonStyle())
        }
        .padding(Self.padding)
        .background(CardBackground(fill: Theme.surface.color, border: Theme.border.color, radius: Self.radius))
    }
}
