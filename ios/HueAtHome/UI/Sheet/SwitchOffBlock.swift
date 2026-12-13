import SwiftUI

/// Switches what the panel is about off after a while (`SwitchOff` in web/LightSheet.jsx): a timer of the server's,
/// which Automations lists too. A new choice replaces the timer there is.
struct SwitchOffBlock: View {
    let store: LiveStore
    var ref: TargetRef
    var model: SwitchOffModel

    /// The length just tapped, or the cancelling, until the request for it has returned: one thing at a time.
    @State private var held = Held<String>()
    @AccessibilityFocusState private var onHeading: Bool

    var body: some View {
        let title = model.title()
        PanelSection(heading: title, headingFocus: $onHeading) {
            Choice(
                wide: true,
                options: AutomationsLayout.offIn.map { ChoiceOption(value: String($0), label: AutomationsLayout.timerLabel($0)) },
                value: held.value
            ) { value in
                guard held.value == nil, let minutes = Int(value) else { return }
                $held.hold(value) { await store.switchOff(ref, in: minutes, named: model.name, replacing: model.timers) }
            }
            // Under the choices, which then stay where the finger is.
            if !model.timers.isEmpty {
                Button("Cancel timer") {
                    guard held.value == nil else { return }
                    onHeading = true // the button is about to go
                    $held.hold("cancel") { await store.remove(model.timers) }
                }
                .buttonStyle(.carbon(.tertiary))
            }
        }
        .allowsHitTesting(store.canSend)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("switch-off")
        .onChange(of: title) { AccessibilityNotification.Announcement(title).post() }
    }
}
