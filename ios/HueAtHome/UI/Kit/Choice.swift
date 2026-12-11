import SwiftUI

/// One of the choices `Choice` shows: what is sent, and what is shown.
struct ChoiceOption: Identifiable, Equatable {
    var value: String
    var label: String
    var id: String { value }
}

/// A few choices, all in view and one tap each: chips that wrap (`Choice` in web/controls.jsx).
/// With one chosen value it is a pick; with a set, any number can be chosen.
struct Choice: View {
    var label: String?
    var options: [ChoiceOption]
    var chosen: Set<String>
    var multiple: Bool
    var onChange: ([String]) -> Void

    /// One of them: `onPick` is told the one tapped. Tapping the chosen one again does nothing.
    init(label: String? = nil, options: [ChoiceOption], value: String?, onPick: @escaping (String) -> Void) {
        self.label = label
        self.options = options
        chosen = value.map { [$0] } ?? []
        multiple = false
        onChange = { values in values.first.map(onPick) }
    }

    /// Any number of them: `onChange` is told all that are now chosen, in the order shown.
    init(label: String? = nil, options: [ChoiceOption], values: Set<String>, onChange: @escaping ([String]) -> Void) {
        self.label = label
        self.options = options
        chosen = values
        multiple = true
        self.onChange = onChange
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let label { FieldLabel(text: label) }
            FlowLayout(spacing: 8) {
                ForEach(options) { option in
                    chip(option)
                }
            }
        }
    }

    private func chip(_ option: ChoiceOption) -> some View {
        let on = chosen.contains(option.value)
        return Button {
            tap(option.value)
        } label: {
            HStack(spacing: 6) {
                if on {
                    Image(systemName: "checkmark")
                        .font(.footnote.weight(.bold))
                }
                Text(option.label)
                    .font(Theme.choice)
                    .lineLimit(1)
            }
            .foregroundStyle(on ? Theme.onAccent.color : Theme.text.color)
            .padding(.horizontal, 14)
            .frame(minHeight: Theme.chipHeight)
            .background(on ? Theme.accent.color : Theme.tile.color, in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func tap(_ value: String) {
        if !multiple {
            if !chosen.contains(value) { onChange([value]) }
            return
        }
        var next = chosen
        if next.contains(value) { next.remove(value) } else { next.insert(value) }
        onChange(options.map(\.value).filter(next.contains))
    }
}

/// Lays its children out in rows, starting a new row when the next one would not fit.
struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = rows(subviews, width: proposal.width ?? .infinity)
        let height = rows.map(\.height).reduce(0, +) + spacing * CGFloat(max(rows.count - 1, 0))
        let width = rows.map(\.width).max() ?? 0
        return CGSize(width: proposal.width ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in rows(subviews, width: bounds.width) {
            var x = bounds.minX
            for index in row.items {
                let size = subviews[index].sizeThatFits(.unspecified)
                subviews[index].place(
                    at: CGPoint(x: x, y: y + (row.height - size.height) / 2), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private struct Row {
        var items: [Int] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    private func rows(_ subviews: Subviews, width: CGFloat) -> [Row] {
        var rows: [Row] = []
        var row = Row()
        for index in subviews.indices {
            let size = subviews[index].sizeThatFits(.unspecified)
            let needed = row.items.isEmpty ? size.width : row.width + spacing + size.width
            if !row.items.isEmpty && needed > width {
                rows.append(row)
                row = Row()
            }
            row.width = row.items.isEmpty ? size.width : row.width + spacing + size.width
            row.height = max(row.height, size.height)
            row.items.append(index)
        }
        if !row.items.isEmpty { rows.append(row) }
        return rows
    }
}
