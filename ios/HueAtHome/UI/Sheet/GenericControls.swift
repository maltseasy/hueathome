import SwiftUI

/// The controls made from a descriptor's type alone, for what has no control of its own in the
/// sheet: a bar for a number, a menu for a choice, a switch for on or off.
struct GenericControls: View {
    var controls: [GenericControl]
    /// Whose controls these are: every spoken name starts with it.
    var title: String
    var enabled: Bool
    var onChange: (Change) -> Void

    /// Controls of one block stand closer together than blocks do (the page's `.sheet-group`).
    private static let gap: CGFloat = 14

    var body: some View {
        VStack(alignment: .leading, spacing: Self.gap) {
            ForEach(controls) { control in
                switch control {
                case .number(let field):
                    NumberFieldView(field: field, enabled: enabled, spokenLabel: spoken(field.label)) { value in
                        onChange([field.name: .number(Double(value))])
                    }
                case .choice(let field):
                    ChoiceRow(field: field, enabled: enabled, spokenLabel: spoken(field.label)) { option in
                        onChange([field.name: .string(option)])
                    }
                case .toggle(let field):
                    SwitchRow(field: field, enabled: enabled, spokenLabel: spoken(field.label)) { isOn in
                        onChange([field.name: .bool(isOn)])
                    }
                }
            }
        }
    }

    /// "Desk lamp effect", in the pattern of "Desk lamp brightness".
    private func spoken(_ label: String) -> String {
        "\(title) \(label.lowercased())"
    }
}

/// One of a few named options, such as an effect: the current one shows, a tap lists them all.
private struct ChoiceRow: View {
    var field: ChoiceField
    var enabled: Bool
    var spokenLabel: String
    var onPick: (String) -> Void

    /// The least room between the name and the menu.
    private static let rowGap: CGFloat = 12
    // The page's `.select`.
    private static let sidePadding: CGFloat = 13
    private static let markGap: CGFloat = 8
    private static let disabledOpacity = 0.6

    /// The current option as the menu shows it; a dash while the device reports none.
    private var current: String {
        field.value.map(Words.capitalised) ?? "—"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: AssumedCaption.gap) {
            HStack(spacing: Self.rowGap) {
                Text(field.label)
                    .font(Theme.label)
                    .foregroundStyle(Theme.muted.color)
                Spacer(minLength: 0)
                Menu {
                    ForEach(field.options, id: \.self) { option in
                        Button {
                            onPick(option)
                        } label: {
                            if option == field.value {
                                Label(Words.capitalised(option), systemImage: "checkmark")
                            } else {
                                Text(Words.capitalised(option))
                            }
                        }
                    }
                } label: {
                    menuLabel
                }
                .disabled(!enabled)
                .opacity(enabled ? 1 : Self.disabledOpacity)
                .accessibilityLabel(spokenLabel)
                .accessibilityValue(current)
            }
            if field.assumed { AssumedCaption() }
        }
    }

    private var menuLabel: some View {
        HStack(spacing: Self.markGap) {
            Text(current)
                .font(Theme.chip)
                .foregroundStyle(Theme.text.color)
                .lineLimit(1)
            Image(systemName: "chevron.up.chevron.down")
                .font(Theme.status)
                .foregroundStyle(Theme.muted.color)
        }
        .padding(.horizontal, Self.sidePadding)
        .frame(minWidth: Theme.touchTarget, minHeight: Theme.touchTarget)
        .background(Theme.background.color, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
        .overlay(RoundedRectangle(cornerRadius: Theme.controlRadius).strokeBorder(Theme.border.color, lineWidth: 1))
        .contentShape(Rectangle())
    }
}

/// A capability that is on or off.
private struct SwitchRow: View {
    var field: SwitchField
    var enabled: Bool
    var spokenLabel: String
    var onChange: (Bool) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: AssumedCaption.gap) {
            Toggle(isOn: Binding(get: { field.value }, set: { onChange($0) })) {
                Text(field.label)
                    .font(Theme.label)
                    .foregroundStyle(Theme.muted.color)
            }
            .tint(Theme.accent.color)
            .frame(minHeight: Theme.touchTarget)
            .disabled(!enabled)
            .accessibilityLabel(spokenLabel)
            if field.assumed { AssumedCaption() }
        }
    }
}
