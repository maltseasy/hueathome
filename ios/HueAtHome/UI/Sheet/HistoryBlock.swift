import SwiftUI

/// What happened to a light lately and who did it, the latest first: the server's history
/// (`History` in web/LightSheet.jsx). The sheet fetches it and shows this only when there is some.
struct HistoryBlock: View {
    var rows: [(entry: HistoryEntry, words: String)]

    var body: some View {
        PanelSection(heading: "History") {
            StructuredRows(count: rows.count) { index in
                let entry = rows[index].entry
                HStack(spacing: Theme.s03) {
                    if let swatch = HistoryLayout.swatch(entry).flatMap(Color.init(hex:)) {
                        Rectangle().fill(swatch).frame(width: 12, height: 12)
                            .overlay(Rectangle().strokeBorder(Theme.borderSubtle.color))
                    }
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
