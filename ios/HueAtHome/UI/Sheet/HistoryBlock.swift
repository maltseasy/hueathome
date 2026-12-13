import SwiftUI

/// A small square of the colour a step of the history set (`.dot` on the page).
struct Swatch: View {
    var entry: HistoryEntry

    var body: some View {
        if let color = HistoryLayout.swatch(entry).flatMap(Color.init(hex:)) {
            Rectangle().fill(color).frame(width: 12, height: 12)
                .overlay(Rectangle().strokeBorder(Theme.borderSubtle.color))
        }
    }
}

/// What happened to a light lately and who did it, the latest first: the server's history
/// (`History` in web/LightSheet.jsx). The sheet fetches it and shows this only when there is some.
struct HistoryBlock: View {
    var rows: [(entry: HistoryEntry, words: String)]

    var body: some View {
        PanelSection(heading: "History") {
            StructuredRows(count: rows.count) { index in
                HStack(spacing: Theme.s03) {
                    Swatch(entry: rows[index].entry)
                    Text(rows[index].words).foregroundStyle(Theme.textPrimary.color)
                }
            } second: { index in
                Text(HistoryLayout.when(rows[index].entry.at))
                    .monospacedDigit()
                    .foregroundStyle(Theme.textSecondary.color)
                    .fixedSize()
            }
        }
    }
}
