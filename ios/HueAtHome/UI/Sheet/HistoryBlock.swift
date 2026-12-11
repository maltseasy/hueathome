import SwiftUI

/// What happened to a light lately and who did it, the latest first: the server's history
/// (`History` in web/LightSheet.jsx). The sheet fetches it and shows this only when there is some.
struct HistoryBlock: View {
    var entries: [HistoryEntry]

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("History")
                .font(Theme.small.weight(.semibold))
                .foregroundStyle(Theme.text.color)
            ForEach(entries.indices, id: \.self) { index in
                row(entries[index])
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func row(_ entry: HistoryEntry) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            HStack(spacing: 6) {
                if let swatch = HistoryLayout.swatch(entry).flatMap(Color.init(hex:)) {
                    Circle().fill(swatch).frame(width: 12, height: 12)
                        .overlay(Circle().strokeBorder(Theme.edge.color))
                }
                Text(HistoryLayout.told(entry))
                    .font(Theme.small)
                    .foregroundStyle(Theme.text.color)
            }
            Spacer(minLength: 8)
            Text(HistoryLayout.when(entry.at))
                .font(Theme.small)
                .foregroundStyle(Theme.dimmed.color)
                .fixedSize()
        }
        .padding(.vertical, 3)
        .accessibilityElement(children: .combine)
    }
}
