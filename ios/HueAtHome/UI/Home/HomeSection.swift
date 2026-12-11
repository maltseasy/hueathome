import SwiftUI

/// A titled part of Home below the rooms: the lights in no room.
struct HomeSection<Content: View>: View {
    var title: String
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: SectionSize.titleGap) {
            Text(title)
                .font(Theme.roomName)
                .foregroundStyle(Theme.text.color)
                .lineLimit(1)
                .accessibilityAddTraits(.isHeader)
            content
        }
        .padding(.top, Theme.sectionGap)
    }
}

private enum SectionSize {
    /// Between a section's title and what it holds (`.tiles`).
    static let titleGap: CGFloat = 12
}
