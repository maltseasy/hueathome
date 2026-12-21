import SwiftUI
import UIKit

/// "Coming and going": what runs when the phone leaves home or comes back, as the page has it (web/Automations.jsx),
/// and what only the phone has: where home is, and what it still needs to tell. The two rows are automations like
/// the rest, and a tap on one opens its editor.
struct LeavingArrivingBlock: View {
    let store: LiveStore
    var snapshot: Snapshot
    /// The first section under the page's title, which has no room above it.
    var first = false
    var onEdit: (LocationRule) -> Void
    var onHome: () -> Void

    @Environment(HomeWatch.self) private var watch

    var body: some View {
        let block = LeavingArrivingLayout.make(snapshot, home: watch.home, access: watch.access, unsent: watch.unsent)
        VStack(alignment: .leading, spacing: 0) {
            SectionHeading(text: "Coming and going", first: first) {
                StateLabel(text: block.whereabouts, mark: block.athome ? .ok : .quiet)
                    .accessibilityIdentifier("whereabouts")
            }
            VStack(spacing: Theme.s05) {
                homeTile(block)
                ListBlock {
                    ForEach(block.rules) { rule in
                        RuleRow(store: store, rule: rule) { onEdit(rule) }
                    }
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("coming-and-going")
    }

    /// Where home is, and what is missing to tell when the phone leaves it.
    private func homeTile(_ block: LeavingArriving) -> some View {
        VStack(alignment: .leading, spacing: Theme.s05) {
            VStack(alignment: .leading, spacing: Theme.s02) {
                Text("Home location")
                    .type(.headingCompact02)
                    .foregroundStyle(Theme.textPrimary.color)
                Text(block.home)
                    .type(.bodyCompact01)
                    .foregroundStyle(Theme.textSecondary.color)
                    .accessibilityIdentifier("home-state")
            }
            if let missing = block.missing {
                MissingNotice(missing: missing)
            }
            if let waiting = block.waiting {
                Notice(kind: .info, title: waiting, text: "This phone keeps trying, in order, until the server answers.")
                    .accessibilityIdentifier("reports-waiting")
            }
            Button(block.homeButton, action: onHome)
                .buttonStyle(.carbon(watch.home == nil ? .tertiary : .ghost, icon: watch.home == nil ? .add : nil))
                .accessibilityIdentifier("set-home")
        }
        .tile(padding: EdgeInsets(top: Theme.s05, leading: Theme.s05, bottom: Theme.s05, trailing: Theme.s05))
    }
}

/// One of the two on a line: "Leaving" with "home" beside it, what it does, and whether and when it ran, as the
/// page's rows say it, and its switch.
private struct RuleRow: View {
    let store: LiveStore
    var rule: LocationRule
    var onOpen: () -> Void

    @Environment(\.dynamicTypeSize) private var textSize
    /// What the switch was just put to: it moves at once, and shows the server's word when that is in.
    @State private var asked: Bool?
    @ScaledMetric(relativeTo: .title2) private var wordWidth: CGFloat = 112

    var body: some View {
        let enabled = asked ?? rule.enabled
        let large = textSize.isAccessibilitySize
        let sides =
            large
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Theme.s05))
            : AnyLayout(HStackLayout(alignment: .top, spacing: Theme.s05))
        HStack(alignment: .top, spacing: Theme.s03) {
            Button(action: onOpen) {
                sides {
                    VStack(alignment: .leading, spacing: Theme.s03) {
                        Text(rule.word)
                            .type(.heading04)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                            .foregroundStyle(enabled ? Theme.textPrimary.color : Theme.textSecondary.color)
                        Text("home")
                            .type(.label01)
                            .foregroundStyle(Theme.textSecondary.color)
                    }
                    .frame(width: large ? nil : wordWidth, alignment: .leading)
                    VStack(alignment: .leading, spacing: Theme.s02) {
                        Text(rule.name)
                            .type(.headingCompact02)
                            .foregroundStyle(enabled ? Theme.textPrimary.color : Theme.textSecondary.color)
                            .lineLimit(large ? nil : 2)
                        if !rule.does.isEmpty {
                            Text(rule.does)
                                .type(.bodyCompact01)
                                .foregroundStyle(Theme.textSecondary.color)
                                .lineLimit(large ? nil : 3)
                        }
                        Text(rule.status)
                            .type(.label01)
                            .foregroundStyle(Theme.textSecondary.color)
                            .padding(.top, Theme.s01)
                    }
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(EdgeInsets(top: Theme.s05, leading: Theme.s05, bottom: Theme.s05, trailing: 0))
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(RowButtonStyle())
            .accessibilityElement(children: .ignore)
            .accessibilityLabel([rule.word + " home", rule.name, rule.does, rule.status].filter { !$0.isEmpty }.joined(separator: ", "))
            .accessibilityIdentifier("automation-\(rule.name)")
            .accessibilityAddTraits(.isButton)
            CarbonToggle(label: "Run \(rule.name)", isOn: enabled, small: true) { on in
                asked = on
                Task {
                    // Its echo comes on the other connection, so it is given a moment; a refusal shows at once.
                    let done: Bool
                    if let id = rule.automation {
                        done = await store.setAutomation(id, enabled: on)
                    } else if on {
                        done = await store.addAutomation(LeavingArrivingLayout.newRule(rule.kind))
                    } else {
                        done = true
                    }
                    if done { try? await Task.sleep(for: .seconds(HoldBook.echo)) }
                    asked = nil
                }
            }
            .allowsHitTesting(asked == nil && store.canSend)
            .padding(.top, Theme.s05)
            .padding(.trailing, Theme.s05)
            .accessibilityIdentifier("run-\(rule.name)")
        }
    }
}

/// What the phone still lacks, in a notice, and the one thing to do about it under it: the words are long, so they
/// have the whole width, and the button is not squeezed beside them.
struct MissingNotice: View {
    var missing: LocationAccess.Missing

    @Environment(HomeWatch.self) private var watch
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.s03) {
            Notice(kind: .warning, title: missing.title, text: missing.text)
            if let button = missing.button {
                Button(button) {
                    if missing.step == .openSettings {
                        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                    } else {
                        watch.ask()
                    }
                }
                .buttonStyle(.carbon(.tertiary, size: .small))
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("location-missing")
    }
}
