import SwiftUI

/// What each driver is doing, and what to do about it; the rooms; and this phone's own server
/// (`Settings` in web/Settings.jsx).
struct SettingsScreen: View {
    let settings: AppSettings
    let store: LiveStore

    @Environment(\.openSheet) private var open
    @State private var newRoom = ""
    @State private var forgetting = false

    var body: some View {
        let snapshot = store.shown
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                PageTitle(text: "Settings")
                    .padding(.top, 4)
                ForEach(snapshot?.integrations ?? []) { integration in
                    IntegrationBlock(store: store, integration: integration)
                }
                rooms(snapshot?.groups ?? [])
                thisPhone
                Text("hueathome \(snapshot?.home.version ?? "—")")
                    .font(.caption)
                    .foregroundStyle(Theme.dimmed.color)
                    .padding(.horizontal, 6)
            }
            .padding(.horizontal, Theme.pagePadding)
            .padding(.bottom, 24)
        }
        .background(Theme.page.color, ignoresSafeAreaEdges: .all)
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .underStatusBar()
    }

    private func rooms(_ groups: [LightGroup]) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Rooms")
                .font(Theme.blockTitle)
                .foregroundStyle(Theme.text.color)
            FlowLayout(spacing: 8) {
                ForEach(groups) { room in
                    Button(room.name) { open(.group(room.id)) }
                        .buttonStyle(PageButtonStyle())
                }
            }
            HStack(spacing: 8) {
                TextField("New room", text: $newRoom)
                    .textFieldStyle(PageFieldStyle())
                    .submitLabel(.done)
                    .onSubmit(add)
                    .onChange(of: newRoom) { _, now in
                        let kept = NameField.limited(now)
                        if kept != now { newRoom = kept }
                    }
                    .accessibilityIdentifier("new-room")
                Button("Add", action: add)
                    .buttonStyle(PageButtonStyle(prominent: true))
                    .fixedSize()
                    .disabled(newRoom.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .block(text: true)
    }

    private func add() {
        let name = newRoom.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        Task { if await store.addRoom(named: name) { newRoom = "" } }
    }

    /// Which server this phone talks to and how that is going, and the way to another one.
    private var thisPhone: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("This phone")
                .font(Theme.blockTitle)
                .foregroundStyle(Theme.text.color)
            AboutRows(rows: [
                AboutRow(label: "Server", value: store.address.text),
                AboutRow(label: "Status", value: store.snapshot == nil || store.offline ? "Not connected" : "Connected"),
                AboutRow(
                    label: "App version",
                    value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "—"),
            ])
            ConfirmButton(title: "Use another server") { settings.forget() }
                .accessibilityIdentifier("forget-server")
            Text("Installed with a free Apple Account, the app stops opening after 7 days. Run it from Xcode again to renew it.")
                .font(.caption)
                .foregroundStyle(Theme.dimmed.color)
        }
        .block(text: true)
    }
}

/// One driver: whether it works, what to do if not, and the things it can do right now.
private struct IntegrationBlock: View {
    let store: LiveStore
    var integration: Integration

    @State private var fields: [String: String] = [:]

    private var status: (color: Color, words: String) {
        switch integration.status {
        case "ok": (Theme.working.color, "Working")
        case "setup": (Theme.needsSetup.color, "Needs setting up")
        default: (Theme.notAnswering.color, "Not answering")
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(integration.name)
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(Theme.text.color)
                Spacer(minLength: 8)
                Chip {
                    Circle().fill(status.color).frame(width: 8, height: 8)
                    Text(status.words)
                }
                .accessibilityElement(children: .combine)
            }
            if let message = integration.message, !message.isEmpty {
                Text(message)
                    .font(.subheadline)
                    .foregroundStyle(Theme.text.color)
            }
            ForEach(integration.actions) { action in
                actionRow(action)
            }
        }
        .block(text: true)
        .accessibilityIdentifier("integration-\(integration.id)")
    }

    private func actionRow(_ action: IntegrationAction) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(action.fields ?? []) { field in
                VStack(alignment: .leading, spacing: 4) {
                    FieldLabel(text: field.label)
                        .accessibilityHidden(true)
                    TextField(
                        field.label,
                        text: Binding(get: { fields[field.name] ?? "" }, set: { fields[field.name] = $0 })
                    )
                    .textFieldStyle(PageFieldStyle())
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                }
            }
            if action.confirm != nil {
                ConfirmButton(title: action.label) { run(action) }
            } else {
                Button(action.label) { run(action) }
                    .buttonStyle(PageButtonStyle())
            }
        }
    }

    private func run(_ action: IntegrationAction) {
        Task { await store.run(action, of: integration.id, fields: fields) }
    }
}
