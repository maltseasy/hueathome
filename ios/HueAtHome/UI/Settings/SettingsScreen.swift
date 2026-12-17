import SwiftUI

/// Each connection with every device it has and what that device is doing, the rooms with Remove, what
/// this server is, this phone's own server, and what happened lately (`Settings` in web/Settings.jsx).
struct SettingsScreen: View {
    let settings: AppSettings
    let store: LiveStore
    /// Whether this is the page in view.
    var visible: Bool

    @Environment(\.openSheet) private var open
    @State private var newRoom = ""
    /// The room just added, whose panel opens once the server has told of it.
    @State private var made: String?

    var body: some View {
        let snapshot = store.shown
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                PageTitle(text: "Settings")
                    .padding(.bottom, Theme.s07)
                SectionHeading("Connections", first: true)
                VStack(spacing: Theme.s05) {
                    ForEach(snapshot?.integrations ?? []) { integration in
                        if let snapshot {
                            ConnectionList(store: store, model: SettingsLayout.connection(integration, in: snapshot), open: open)
                        }
                    }
                }
                SectionHeading("Rooms")
                rooms(snapshot)
                if let snapshot {
                    SectionHeading("This server")
                    ListBlock {
                        ForEach(SettingsLayout.facts(snapshot), id: \.label) { row in
                            fact(row.label, row.value)
                        }
                    }
                }
                SectionHeading("This phone")
                thisPhone
                SectionHeading("Recent activity")
                RecentActivity(store: store, visible: visible)
            }
            .padding(.horizontal, Theme.pageMargin)
            .padding(.top, Theme.s06)
            .padding(.bottom, Theme.s10)
        }
        .background(Theme.background.color, ignoresSafeAreaEdges: .all)
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .underStatusBar()
        .onChange(of: snapshot?.groups.contains { $0.id == made } == true) { _, there in
            guard there, let id = made else { return }
            made = nil
            open(.group(id))
        }
    }

    /// A fact to a line: what it is, and its value at the right.
    private func fact(_ label: String, _ value: String) -> some View {
        HStack(spacing: Theme.s05) {
            Text(label).foregroundStyle(Theme.textSecondary.color)
            Spacer(minLength: 0)
            Text(value).monospacedDigit().foregroundStyle(Theme.textPrimary.color)
        }
        .type(.bodyCompact01)
        .listRow()
        .accessibilityElement(children: .combine)
    }

    // ---- rooms ----

    private func rooms(_ snapshot: Snapshot?) -> some View {
        VStack(spacing: 0) {
            ListBlock {
                ForEach(snapshot?.groups ?? []) { room in
                    if let snapshot {
                        RoomRowView(
                            store: store, line: SettingsLayout.roomLine(room, in: snapshot),
                            cost: SheetLayout.removalCost(removing: .group(room.id), in: snapshot), open: open)
                    }
                }
            }
            HStack(alignment: .bottom, spacing: Theme.s05) {
                CarbonTextField(label: "New room", text: $newRoom)
                    .submitLabel(.done)
                    .onSubmit(add)
                    .onChange(of: newRoom) { _, now in
                        let kept = NameField.limited(now)
                        if kept != now { newRoom = kept }
                    }
                    .accessibilityIdentifier("new-room")
                Button("Add room", action: add)
                    .buttonStyle(.carbon(.primary, icon: .add))
                    .fixedSize()
                    .disabled(newRoom.trimmingCharacters(in: .whitespaces).isEmpty)
                    .accessibilityIdentifier("add-room")
            }
            .padding(Theme.s05)
            .overlay(alignment: .top) { Rectangle().fill(Theme.borderSubtle.color).frame(height: 1) }
        }
        .background(Theme.layer.color)
    }

    private func add() {
        let name = newRoom.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        Task {
            guard let id = await store.addRoom(named: name) else { return }
            (newRoom, made) = ("", id)
        }
    }

    // ---- this phone ----

    /// Which server this phone talks to and how that is going, and the way to another one.
    private var thisPhone: some View {
        VStack(spacing: 0) {
            ListBlock {
                fact("Server", store.address.text)
                fact("Status", store.snapshot == nil || store.offline ? "Not connected" : store.stale ? "Updating…" : "Connected")
                fact(
                    "App version",
                    Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "—")
                if let expiry = Install.expiry { fact("Stops opening on", Install.day(expiry)) }
            }
            VStack(alignment: .leading, spacing: Theme.s05) {
                ConfirmButton(title: "Use another server") { settings.askAgain() }
                    .accessibilityIdentifier("forget-server")
                Text("Installed with a free Apple Account, the app stops opening after 7 days. Reinstall it from the Mac to renew it.")
                    .type(.label01)
                    .foregroundStyle(Theme.textSecondary.color)
            }
            .padding(Theme.s05)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .top) { Rectangle().fill(Theme.borderSubtle.color).frame(height: 1) }
        }
        .background(Theme.layer.color)
    }
}

/// One connection: whether it works and what it has, each device with its state, and what it can do
/// (`Integration` in web/Settings.jsx).
private struct ConnectionList: View {
    let store: LiveStore
    var model: ConnectionModel
    var open: OpenSheet

    @Environment(\.dynamicTypeSize) private var textSize
    /// What is typed for the fields of its actions, by the field's name; cleared once an action has worked.
    @State private var fields: [String: String] = [:]
    /// The action whose request is out, and then, for a while, that one has worked.
    @State private var running: String?
    @State private var ran = false

    private var integration: Integration { model.integration }
    private var large: Bool { textSize.isAccessibilitySize }

    var body: some View {
        VStack(spacing: 0) {
            head
            if let message = integration.message, !message.isEmpty {
                Rectangle().fill(Theme.borderSubtle.color).frame(height: 1)
                Notice(kind: noticeKind, text: message)
            }
            ForEach(model.devices) { line in
                Rectangle().fill(Theme.borderSubtle.color).frame(height: 1)
                Button {
                    open(.device(line.id))
                } label: {
                    // At the largest sizes what it is doing goes under the name, which would else have no room left.
                    let sides =
                        large
                        ? AnyLayout(VStackLayout(alignment: .leading, spacing: Theme.s03))
                        : AnyLayout(HStackLayout(spacing: Theme.s05))
                    HStack(spacing: Theme.s05) {
                        sides {
                            VStack(alignment: .leading, spacing: Theme.s01) {
                                Text(line.name)
                                    .type(.bodyCompact01)
                                    .foregroundStyle(Theme.textPrimary.color)
                                    .lineLimit(large ? nil : 2)
                                    .multilineTextAlignment(.leading)
                                Text(line.detail)
                                    .type(.label01)
                                    .foregroundStyle(Theme.textSecondary.color)
                                    .lineLimit(large ? nil : 2)
                                    .multilineTextAlignment(.leading)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            StateLabel(text: line.state, mark: line.mark)
                        }
                        CarbonIcon(name: .chevronRight, size: 16)
                            .foregroundStyle(Theme.iconSecondary.color)
                    }
                    .listRow()
                }
                .buttonStyle(RowButtonStyle())
                .accessibilityIdentifier("device-\(line.name)")
            }
            if !integration.actions.isEmpty || ran { actions }
        }
        .background(Theme.layer.color)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("integration-\(integration.id)")
    }

    /// What its message is: a note for a connection that works, a warning for one that needs setting up.
    private var noticeKind: Notice.Kind {
        switch model.mark {
        case .warn: .warning
        case .error: .error
        default: .info
        }
    }

    /// Its name over what it has, and its status at the right.
    private var head: some View {
        // At the largest sizes the state goes under the counts: beside them it would break up the name.
        let sides =
            large
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Theme.s03))
            : AnyLayout(HStackLayout(alignment: .top, spacing: Theme.s05))
        return sides {
            VStack(alignment: .leading, spacing: Theme.s02) {
                Text(integration.name)
                    .type(.headingCompact02)
                    .foregroundStyle(Theme.textPrimary.color)
                Text(model.counts)
                    .type(.bodyCompact01)
                    .foregroundStyle(Theme.textSecondary.color)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            StateLabel(text: model.word, mark: model.mark, edged: false)
                .padding(.top, Theme.s01)
        }
        .padding(Theme.s05)
    }

    /// The fields its actions take, then a button for each (a second tap for one that undoes something).
    private var actions: some View {
        VStack(alignment: .leading, spacing: Theme.s05) {
            ForEach(integration.actions.flatMap { $0.fields ?? [] }, id: \.name) { field in
                input(field)
            }
            FlowLayout(spacing: Theme.s05) {
                ForEach(integration.actions) { action in
                    let title = running == action.name ? "Working…" : action.label
                    Group {
                        if action.confirm != nil {
                            ConfirmButton(title: title, armedTitle: action.confirm) { run(action) }
                        } else {
                            Button(title) { run(action) }
                                .buttonStyle(.carbon(.tertiary))
                        }
                    }
                    // One thing at a time: a search or a sign-in takes a while.
                    .disabled(running != nil || !store.canSend)
                }
            }
            // How it went, here by the button: done, unless the connection has a message, which stands above.
            if ran && integration.message.flatMap(\.nonEmpty) == nil {
                Text("Done")
                    .type(.bodyCompact01)
                    .foregroundStyle(Theme.textSecondary.color)
                    .accessibilityIdentifier("outcome-\(integration.id)")
            }
        }
        // VoiceOver is told either way.
        .onChange(of: ran, initial: true) {
            if ran { AccessibilityNotification.Announcement(integration.message.flatMap(\.nonEmpty) ?? "Done").post() }
        }
        .padding(Theme.s05)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .top) { Rectangle().fill(Theme.borderSubtle.color).frame(height: 1) }
        .task(id: ran) {
            guard ran else { return }
            try? await Task.sleep(for: .seconds(10))
            if !Task.isCancelled { ran = false }
        }
    }

    private func input(_ field: IntegrationAction.Field) -> some View {
        CarbonTextField(
            label: field.label, text: Binding(get: { fields[field.name] ?? "" }, set: { fields[field.name] = $0 }),
            secure: field.isSecret
        )
        // A password has every key; an address has its dots at hand. Only a password is offered to AutoFill: a key
        // for the scene writer is none of the keychain's.
        .keyboardType(field.isSecret ? .default : field.name == "email" ? .emailAddress : field.name == "ip" ? .numbersAndPunctuation : .URL)
        .textContentType(field.name == "password" ? .password : field.name == "email" ? .username : nil)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .accessibilityIdentifier("field-\(field.name)")
    }

    private func run(_ action: IntegrationAction) {
        (running, ran) = (action.name, false)
        Task {
            let done = await store.run(action, of: integration.id, fields: fields)
            (running, ran) = (nil, done)
            if done && action.fields != nil { fields = [:] }
        }
    }
}

/// A room: its lights and how many are on, its presence rule; open it, or delete it (`RoomItem`). The button is
/// on a line of its own, where armed it has room to say what else goes.
private struct RoomRowView: View {
    let store: LiveStore
    var line: RoomLine
    var cost: String?
    var open: OpenSheet

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.s03) {
            Button {
                open(.group(line.room.id))
            } label: {
                VStack(alignment: .leading, spacing: Theme.s03) {
                    VStack(alignment: .leading, spacing: Theme.s01) {
                        Text(line.room.name)
                            .type(.bodyCompact01)
                            .foregroundStyle(Theme.textPrimary.color)
                            .lineLimit(1)
                        Text(line.lights)
                            .type(.label01)
                            .foregroundStyle(Theme.textSecondary.color)
                            .lineLimit(2)
                            .multilineTextAlignment(.leading)
                        if let sensor = line.sensor {
                            Text(sensor)
                                .type(.label01)
                                .foregroundStyle(Theme.textSecondary.color)
                                .multilineTextAlignment(.leading)
                        }
                    }
                    if !line.state.isEmpty { StateLabel(text: line.state, mark: line.mark) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("room-\(line.room.name)")
            ConfirmButton(title: "Delete room", armedTitle: cost, kind: .dangerGhost, size: .small) {
                Task { await store.removeRoom(line.room.id) }
            }
            .accessibilityIdentifier("remove-room-\(line.room.name)")
            // The text of a ghost button stands in from its edge: line it up with the room's.
            .padding(.leading, -Theme.s05)
        }
        .padding(EdgeInsets(top: Theme.s05, leading: Theme.s05, bottom: Theme.s03, trailing: Theme.s05))
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
