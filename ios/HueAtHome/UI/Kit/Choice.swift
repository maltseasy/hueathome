import SwiftUI

/// One of the choices `Choice` shows: what is sent, and what is shown.
struct ChoiceOption: Identifiable, Equatable {
    var value: String
    var label: String
    var id: String { value }
}

/// The words above a control: Carbon's label, with what it is set to after it ("Brightness · 70%").
struct FieldLabel: View {
    var text: String
    var hint: String?

    var body: some View {
        Text(hint.map { "\(text) · \($0)" } ?? text)
            .type(.label01)
            .foregroundStyle(Theme.textSecondary.color)
            .accessibilityElement(children: .combine)
    }
}

/// A few choices, all in view and one tap each: Carbon's tiles in a grid, a check on the chosen one
/// (`Choice` in web/controls.jsx). With one chosen value it is a pick; with a set, any number can be chosen.
/// `wide` gives each tile more room, for long names. At the largest text sizes they go one to a line.
struct Choice: View {
    @Environment(\.dynamicTypeSize) private var textSize

    var label: String?
    /// What it is set to, after the label: "Days · Weekdays".
    var hint: String?
    var options: [ChoiceOption]
    var chosen: Set<String>
    var multiple: Bool
    var wide = false
    var onChange: ([String]) -> Void

    /// One of them: `onPick` is told the one tapped. Tapping the chosen one again does nothing.
    init(
        label: String? = nil, hint: String? = nil, wide: Bool = false, options: [ChoiceOption], value: String?,
        onPick: @escaping (String) -> Void
    ) {
        self.label = label
        self.hint = hint
        self.wide = wide
        self.options = options
        chosen = value.map { [$0] } ?? []
        multiple = false
        onChange = { values in values.first.map(onPick) }
    }

    /// Any number of them: `onChange` is told all that are now chosen, in the order shown.
    init(
        label: String? = nil, hint: String? = nil, wide: Bool = false, options: [ChoiceOption], values: Set<String>,
        onChange: @escaping ([String]) -> Void
    ) {
        self.label = label
        self.hint = hint
        self.wide = wide
        self.options = options
        chosen = values
        multiple = true
        self.onChange = onChange
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.s03) {
            if let label { FieldLabel(text: label, hint: hint) }
            LazyVGrid(columns: columns, spacing: Theme.s02) {
                ForEach(options) { option in
                    tile(option)
                }
            }
        }
    }

    /// Two or more to a line would break the words in them at the largest sizes.
    private var columns: [GridItem] {
        textSize.isAccessibilitySize
            ? [GridItem(.flexible())]
            : [GridItem(.adaptive(minimum: wide ? 160 : 104), spacing: Theme.s02, alignment: .top)]
    }

    private func tile(_ option: ChoiceOption) -> some View {
        let on = chosen.contains(option.value)
        return Button {
            tap(option.value)
        } label: {
            Text(option.label)
                .type(.bodyCompact01)
                .foregroundStyle(Theme.textPrimary.color)
                .multilineTextAlignment(.leading)
                .padding(EdgeInsets(top: Theme.s03, leading: Theme.s04, bottom: Theme.s03, trailing: Theme.s07))
                .frame(maxWidth: .infinity, minHeight: Theme.large, alignment: .leading)
                .overlay(alignment: .topTrailing) {
                    if on {
                        CarbonIcon(name: .checkmarkFilled, size: 16)
                            .foregroundStyle(Theme.iconPrimary.color)
                            .padding(Theme.s05)
                    }
                }
                .overlay { if on { Rectangle().strokeBorder(Theme.borderInverse.color, lineWidth: 1) } }
                .contentShape(Rectangle())
        }
        .buttonStyle(TileButtonStyle())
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

/// A tile on a layer, which answers a finger by taking the hover colour.
private struct TileButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.background(configuration.isPressed ? Theme.layerHover2.color : Theme.layer2.color)
    }
}
