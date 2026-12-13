import SwiftUI

/// The latest things that happened anywhere at home, and by whom (`Recent` in web/Settings.jsx): asked for each
/// time Settings is opened, ten of them, or with "Show more" fifty, and again once a lost server is back.
struct RecentActivity: View {
    let store: LiveStore
    /// Whether Settings is the page in view: every page of the app stays alive.
    var visible: Bool

    @Environment(\.dynamicTypeSize) private var textSize
    /// What was last fetched, and how many of it to list.
    @State private var past: (rows: Int, entries: [HistoryEntry])?
    /// The row VoiceOver is on, by its place in the list.
    @AccessibilityFocusState private var focused: Int?

    var body: some View {
        // A stack, not a group: with nothing fetched yet there must still be something to run the task on.
        VStack(alignment: .leading, spacing: 0) {
            if let past, let shown = store.shown {
                let list = HistoryLayout.activity(past.entries, rows: past.rows, in: shown)
                ListBlock {
                    ForEach(list.rows.indices, id: \.self) { index in
                        line(list.rows[index]).accessibilityFocused($focused, equals: index)
                    }
                    if list.rows.isEmpty {
                        Text("Nothing yet")
                            .type(.bodyCompact01)
                            .foregroundStyle(Theme.textSecondary.color)
                            .listRow()
                    }
                }
                if list.more {
                    Button("Show more") { Task { await load(HistoryLayout.more) } }
                        .buttonStyle(.carbon(.tertiary))
                        .disabled(!store.canSend)
                        .padding(Theme.s05)
                        .accessibilityIdentifier("show-more")
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.layer.color)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("recent-activity")
        .task(id: visible) {
            if visible { await load(HistoryLayout.recent) }
        }
        // "Show more" goes once it has brought more: VoiceOver goes on to the first of the new rows.
        .onChange(of: past?.rows) { _, rows in
            if rows == HistoryLayout.more { focused = HistoryLayout.recent }
        }
        .onChange(of: store.canSend) { _, back in
            if back && visible { Task { await load(past?.rows ?? HistoryLayout.recent) } }
        }
    }

    private func load(_ rows: Int) async {
        if let entries = await store.activity(rows: rows) { past = (rows, entries) }
    }

    /// The device, what happened under it, and when at the right.
    private func line(_ row: HistoryLayout.ActivityRow) -> some View {
        // At the largest sizes the time goes under, or the words would be left no width.
        let sides =
            textSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Theme.s02))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Theme.s05))
        return sides {
            VStack(alignment: .leading, spacing: Theme.s01) {
                Text(row.name)
                    .type(.bodyCompact01)
                    .foregroundStyle(Theme.textPrimary.color)
                HStack(spacing: Theme.s03) {
                    Swatch(entry: row.entry)
                    Text(row.words)
                        .type(.label01)
                        .foregroundStyle(Theme.textSecondary.color)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Text(HistoryLayout.when(row.entry.at))
                .type(.bodyCompact01)
                .monospacedDigit()
                .foregroundStyle(Theme.textSecondary.color)
                .fixedSize()
        }
        .listRow()
        .accessibilityElement(children: .combine)
    }
}
