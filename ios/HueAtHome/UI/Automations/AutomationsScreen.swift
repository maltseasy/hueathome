import SwiftUI

/// Everything that runs by itself: rooms that follow their sensor, then what runs at a time
/// (`Automations` in web/Automations.jsx).
struct AutomationsScreen: View {
    let store: LiveStore

    @Environment(\.openSheet) private var open
    @State private var adding = false

    var body: some View {
        let snapshot = store.shown
        let sensors = snapshot?.devices.filter(\.isPresence) ?? []
        let watched = (snapshot?.groups ?? []).filter { room in
            sensors.contains { room.deviceIds.contains($0.id) }
        }
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                PageTitle(text: "Automations")
                    .padding(.top, 4)
                ForEach(watched) { room in
                    Button {
                        open(.group(room.id))
                    } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(room.name)
                                    .font(.title3.weight(.semibold))
                                    .foregroundStyle(Theme.text.color)
                                Text(AutomationsLayout.presenceText(room.presence))
                                    .font(.subheadline)
                                    .foregroundStyle(Theme.dimmed.color)
                                    .multilineTextAlignment(.leading)
                            }
                            Spacer(minLength: 8)
                            Image(systemName: "chevron.right")
                                .font(.body.weight(.semibold))
                                .foregroundStyle(Theme.text.color)
                        }
                        .block(text: true)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("presence-\(room.name)")
                }
                ForEach(snapshot?.automations ?? []) { automation in
                    AutomationRow(store: store, automation: automation)
                }
                if snapshot == nil {
                    note("Not connected to the server yet.")
                } else {
                    if snapshot?.automations.isEmpty == true { note("Nothing runs at a set time yet.") }
                    Button("New automation") { adding = true }
                        .buttonStyle(PageButtonStyle(prominent: true))
                        .accessibilityIdentifier("new-automation")
                }
            }
            .padding(.horizontal, Theme.pagePadding)
            .padding(.bottom, 24)
        }
        .background(Theme.page.color, ignoresSafeAreaEdges: .all)
        .scrollIndicators(.hidden)
        .underStatusBar()
        .sheet(isPresented: $adding) {
            if let snapshot {
                NewAutomationSheet(store: store, snapshot: snapshot) { adding = false }
            }
        }
    }

    private func note(_ text: LocalizedStringKey) -> some View {
        Text(text)
            .font(Theme.body)
            .foregroundStyle(Theme.dimmed.color)
            .padding(.horizontal, 6)
    }
}

/// One automation: what it is called, when it runs, whether it does, and a second-tap delete.
private struct AutomationRow: View {
    let store: LiveStore
    var automation: Automation

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(automation.name)
                        .font(.title3.weight(.semibold))
                        .foregroundStyle(Theme.text.color)
                    Text(AutomationsLayout.whenText(automation.when))
                        .font(.subheadline)
                        .foregroundStyle(Theme.text.color)
                    if let next = AutomationsLayout.nextText(automation.nextRunAt) {
                        Text(next)
                            .font(.caption)
                            .foregroundStyle(Theme.dimmed.color)
                    }
                }
                Spacer(minLength: 8)
                Toggle("Run \(automation.name)", isOn: Binding(
                    get: { automation.enabled },
                    set: { on in Task { await store.setAutomation(automation.id, enabled: on) } }
                ))
                .labelsHidden()
                .tint(Theme.accent.color)
            }
            ConfirmButton(title: "Delete", small: true) {
                Task { await store.removeAutomation(automation.id) }
            }
            .accessibilityIdentifier("delete-\(automation.name)")
        }
        .block(text: true)
        .accessibilityElement(children: .contain)
    }
}
