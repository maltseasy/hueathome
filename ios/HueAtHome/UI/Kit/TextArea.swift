import SwiftUI

/// A text area as Carbon draws it: its label over it with how much of `limit` is used at the right, the field on
/// a layer with a line under it, and a ring round it while it has focus.
struct CarbonTextArea: View {
    var label: String
    @Binding var text: String
    var prompt: String?
    /// The most it holds, counted in code points as the server counts them.
    var limit: Int?

    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.s03) {
            HStack(alignment: .firstTextBaseline) {
                Text(label)
                    .type(.label01)
                    .foregroundStyle(Theme.textSecondary.color)
                    .accessibilityHidden(true)
                Spacer(minLength: Theme.s03)
                if let limit {
                    Text("\(text.unicodeScalars.count)/\(limit)")
                        .type(.label01)
                        .monospacedDigit()
                        .foregroundStyle(Theme.textSecondary.color)
                        .accessibilityHidden(true)
                }
            }
            TextField(label, text: $text, prompt: placeholder, axis: .vertical)
                .lineLimit(3...8)
                .type(.bodyCompact01)
                .foregroundStyle(Theme.textPrimary.color)
                .focused($focused)
                .padding(.horizontal, Theme.s05)
                .padding(.vertical, Theme.s04)
                .frame(maxWidth: .infinity, minHeight: Theme.large * 2, alignment: .topLeading)
                .background(Theme.field.color)
                .overlay(alignment: .bottom) { Rectangle().fill(Theme.borderStrong.color).frame(height: 1) }
                .overlay {
                    if focused { Rectangle().strokeBorder(Theme.focus.color, lineWidth: 2) }
                }
                .contentShape(Rectangle())
                .onTapGesture { focused = true }
                .accessibilityLabel(label)
        }
        .onChange(of: text) { _, now in
            if let limit {
                let kept = SceneLayout.limited(now, to: limit)
                if kept != now { text = kept }
            }
        }
    }

    private var placeholder: Text? {
        prompt.map { Text($0).foregroundStyle(Theme.textPlaceholder.color) }
    }
}
