import SwiftUI

/// A button's presses, a line for each: what it runs, or that it does nothing yet. A tap opens that automation, or
/// a new one for that press (`Presses` in web/Automations.jsx). Under Buttons in Automations and in the button's own
/// panel (where it stands on the panel's lighter layer, as a tile does); its editor opens over either.
struct PressList: View {
    let store: LiveStore
    var snapshot: Snapshot
    /// The button's device id.
    var button: String
    var presses: [PressRow]

    private enum Editing: Identifiable {
        case new(ButtonPress)
        case saved(String)

        var id: String {
            switch self {
            case .new(let press): "new-\(press.press)"
            case .saved(let id): id
            }
        }
    }

    @State private var editing: Editing?

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.s03) {
            // The scene collection it has picked: where its presses for "where picked" are done now.
            if let picked = AutomationsLayout.picked(by: button, in: snapshot) {
                Text(picked)
                    .type(.label01)
                    .foregroundStyle(Theme.textSecondary.color)
                    .accessibilityIdentifier("picked-collection")
            }
            list
        }
        .sheet(item: $editing) { editing in
            switch editing {
            case .new(let press): AutomationSheet(store: store, automation: nil, press: press) { self.editing = nil }
            case .saved(let id): AutomationSheet(store: store, automation: id) { self.editing = nil }
            }
        }
    }

    private var list: some View {
        ListBlock {
            ForEach(presses) { item in
                if let automation = item.automation {
                    ScheduleRowView(store: store, snapshot: snapshot, automation: automation) { editing = .saved(automation.id) }
                } else {
                    NoPressRow(
                        press: item.press, phrase: item.phrase,
                        words: Words.pressedParts(item.press, by: snapshot.devices.first { $0.id == button })
                    ) { editing = .new(ButtonPress(button: button, press: item.press)) }
                }
            }
        }
    }
}

/// A press that runs nothing yet: its first word ("Press", "Turn", or "Key 1") with the rest of it under, and what to do about it.
private struct NoPressRow: View {
    var press: String
    /// How it is done: "Turn left", "Press once", "Key 1, press once".
    var phrase: String
    /// That as the row leads with it, the first large.
    var words: (verb: String, how: String)
    var onOpen: () -> Void

    @Environment(\.dynamicTypeSize) private var textSize
    @ScaledMetric(relativeTo: .title2) private var timeWidth: CGFloat = 112

    var body: some View {
        let large = textSize.isAccessibilitySize
        let sides =
            large
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Theme.s05))
            : AnyLayout(HStackLayout(alignment: .top, spacing: Theme.s05))
        Button(action: onOpen) {
            sides {
                VStack(alignment: .leading, spacing: Theme.s03) {
                    Text(words.verb)
                        .type(.heading04)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .foregroundStyle(Theme.textSecondary.color)
                    Text(words.how)
                        .type(.label01)
                        .foregroundStyle(Theme.textSecondary.color)
                }
                .frame(width: large ? nil : timeWidth, alignment: .leading)
                VStack(alignment: .leading, spacing: Theme.s02) {
                    Text(AutomationsLayout.pressesNothing)
                        .type(.headingCompact02)
                        .foregroundStyle(Theme.textSecondary.color)
                    Text(AutomationsLayout.pressesNothingHint)
                        .type(.label01)
                        .foregroundStyle(Theme.textSecondary.color)
                        .padding(.top, Theme.s01)
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(Theme.s05)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(RowButtonStyle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(phrase), \(AutomationsLayout.pressesNothing), \(AutomationsLayout.pressesNothingHint)")
        .accessibilityIdentifier("press-\(press)")
        .accessibilityAddTraits(.isButton)
    }
}
