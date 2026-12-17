import SwiftUI

/// A few words side by side, one chosen, every one in view: Carbon's content switcher. A line round all of it, the
/// chosen one filled in the inverse colours, a short divider between the others.
struct ContentSwitcher: View {
    var options: [ChoiceOption]
    var value: String
    var onPick: (String) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // At the largest text sizes one under the other: side by side, the words are cut.
        let large = typeSize.isAccessibilitySize
        let layout = large ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 0))
        layout {
            ForEach(Array(options.enumerated()), id: \.element.id) { index, option in
                let chosen = option.value == value
                Button {
                    if !chosen { onPick(option.value) }
                } label: {
                    Text(option.label)
                        .type(.bodyCompact01)
                        .lineLimit(large ? nil : 1)
                        .minimumScaleFactor(0.8)
                        .frame(maxWidth: .infinity, minHeight: Theme.large, alignment: .leading)
                        .padding(.horizontal, Theme.s05)
                        .foregroundStyle(chosen ? Theme.textInverse.color : Theme.textSecondary.color)
                        .background(chosen ? Theme.layerSelectedInverse.color : Color.clear)
                        .overlay(alignment: .leading) {
                            if !large && index > 0 && !chosen && options[index - 1].value != value {
                                Rectangle().fill(Theme.borderSubtle.color).frame(width: 1, height: Theme.s05)
                            }
                        }
                        .contentShape(Rectangle())
                }
                .buttonStyle(SwitcherButtonStyle())
                .accessibilityAddTraits(chosen ? .isSelected : [])
            }
        }
        .overlay(Rectangle().strokeBorder(Theme.borderInverse.color, lineWidth: 1))
    }
}

private struct SwitcherButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.overlay {
            if configuration.isPressed { Theme.backgroundSelected.color }
        }
    }
}

/// Carbon's toggle: its label over a square track that is green and carries a check when it is on, and
/// "Off" or "On" beside it. Spoken as a switch: its value is "1" or "0".
struct CarbonToggle: View {
    /// What it switches, over it and spoken.
    var label: String
    var isOn: Bool
    /// The small one that sits in a row, with no words beside it.
    var small = false
    /// What it says beside the track while off and on.
    var words = (off: "Off", on: "On")
    var onChange: (Bool) -> Void

    var body: some View {
        let track = small ? CGSize(width: 32, height: 16) : CGSize(width: 48, height: 24)
        let knob: CGFloat = small ? 10 : 18
        Button {
            onChange(!isOn)
        } label: {
            VStack(alignment: .leading, spacing: Theme.s05) {
                if !small {
                    Text(label)
                        .type(.label01)
                        .foregroundStyle(Theme.textSecondary.color)
                }
                HStack(spacing: Theme.s03) {
                    ZStack(alignment: isOn ? .trailing : .leading) {
                        Rectangle().fill(isOn ? Theme.supportSuccess.color : Theme.toggleOff.color)
                        Rectangle()
                            .fill(Color.white)
                            .frame(width: knob, height: knob)
                            .overlay {
                                if isOn {
                                    CarbonIcon(name: .checkmark, size: small ? 8 : 12)
                                        .foregroundStyle(Theme.supportSuccess.color)
                                }
                            }
                            .padding(3)
                    }
                    .frame(width: track.width, height: track.height)
                    .animation(.easeInOut(duration: 0.11), value: isOn)
                    if !small {
                        Text(isOn ? words.on : words.off)
                            .type(.bodyCompact01)
                            .foregroundStyle(Theme.textPrimary.color)
                    }
                }
            }
            .padding(.vertical, small ? 0 : Theme.s02)
            .frame(minWidth: Theme.large, minHeight: Theme.large, alignment: small ? .center : .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityValue(isOn ? "1" : "0")
        .accessibilityAddTraits(.isToggle)
    }
}
