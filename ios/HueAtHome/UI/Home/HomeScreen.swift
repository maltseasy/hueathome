import SwiftUI

/// Home: a block per room, and in it one tile for the room with a line for each of its sensors and humidifiers
/// (web/Home.jsx).
struct HomeScreen: View {
    let store: LiveStore
    /// The way back to the question of where the server is, while it has never answered.
    var onForget: () -> Void
    /// Where lights are connected, offered while there are none.
    var onSettings: () -> Void
    /// What the open panel is about: its room's tile is marked.
    var picked: TargetRef?

    @Environment(\.openSheet) private var open

    var body: some View {
        // Worked out once per draw: the snapshot with what was just set laid over it.
        let model = store.shown.map { HomeLayout.home($0) }
        ScrollView {
            VStack(alignment: .leading, spacing: Theme.s07) {
                VStack(alignment: .leading, spacing: 0) {
                    header(model)
                    installNotice
                }
                if let model {
                    content(model)
                } else {
                    waiting
                }
            }
            .padding(.horizontal, Theme.pageMargin)
            .padding(.top, Theme.s06)
            .padding(.bottom, Theme.s10)
        }
        .background(Theme.background.color, ignoresSafeAreaEdges: .all)
        .scrollIndicators(.hidden)
        .underStatusBar()
    }

    /// In the last day and a half before the app stops opening: how long it has, and what to do.
    @ViewBuilder private var installNotice: some View {
        if let expiry = Install.expiry {
            // By its own clock: it comes while the app stays open.
            TimelineView(.everyMinute) { context in
                if let text = Install.notice(expiry, now: context.date) {
                    Notice(kind: .warning, text: text)
                        .padding(.top, Theme.s05)
                        .accessibilityIdentifier("install-notice")
                }
            }
        }
    }

    /// Until the server has answered once: where it is being looked for, and what to do if it is not there.
    private var waiting: some View {
        let (icon, colour, title, detail): (CarbonIcon.Name, Token, String, String) =
            if store.unreadable {
                (
                    .warningAltFilled, Theme.supportWarning, "This server's version is not understood",
                    "\(store.address.text) answers, but not with anything this app can read. Update the app or the server.")
            } else if store.offline {
                (
                    .errorFilled, Theme.supportError, "Can't reach the server",
                    "\(store.address.text) does not answer. Check that Tailscale is on and the server is running. Still trying.")
            } else {
                (.informationFilled, Theme.supportInfo, "Connecting…", store.address.text)
            }
        return VStack(spacing: Theme.s05) {
            CarbonIcon(name: icon, size: 32)
                .foregroundStyle(colour.color)
            VStack(spacing: Theme.s03) {
                Text(title)
                    .type(.heading03)
                    .foregroundStyle(Theme.textPrimary.color)
                    .accessibilityAddTraits(.isHeader)
                Text(detail)
                    .type(.bodyCompact01)
                    .foregroundStyle(Theme.textSecondary.color)
            }
            .multilineTextAlignment(.center)
            ConfirmButton(title: "Use another server", kind: .tertiary, action: onForget)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("connecting")
        .padding(.top, Theme.s09)
    }

    /// The title, and at its right what acts on the whole home: the summary, which opens every light, and the
    /// button that switches them all.
    private func header(_ model: HomeModel?) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: Theme.s05) {
                PageTitle(text: "Home")
                Spacer(minLength: 0)
                actions(model)
            }
            VStack(alignment: .leading, spacing: Theme.s05) {
                PageTitle(text: "Home")
                actions(model)
            }
        }
    }

    @ViewBuilder private func actions(_ model: HomeModel?) -> some View {
        if let model, model.hasLights {
            HStack(spacing: Theme.s03) {
                Button(model.summary) { open(.all) }
                    .buttonStyle(.carbon(.ghost))
                    .accessibilityIdentifier("home-summary")
                    .accessibilityHint("Opens every light")
                Button(model.allOn ? "All off" : "All on") {
                    store.set(["on": .bool(!model.allOn)], on: .all)
                }
                .buttonStyle(.carbon(model.allOn ? .secondary : .primary, icon: .power))
                .disabled(!store.canSend)
                .accessibilityLabel("All lights power")
                .accessibilityValue(model.allOn ? "On" : "Off")
                .accessibilityIdentifier("power-All lights")
            }
        }
    }

    @ViewBuilder private func content(_ model: HomeModel) -> some View {
        if let empty = model.empty {
            VStack(spacing: Theme.s05) {
                Text(empty)
                    .type(.bodyCompact02)
                    .foregroundStyle(Theme.textSecondary.color)
                    .multilineTextAlignment(.center)
                Button("Open Settings", action: onSettings)
                    .buttonStyle(.carbon(.tertiary))
            }
            .frame(maxWidth: .infinity)
            .padding(.top, Theme.s09)
        }
        // Dimmed while a tap would send nothing: what is shown may be out of date.
        ForEach(model.rooms) { room in
            RoomBlock(store: store, model: room, picked: picked, open: open.callAsFunction)
                .opacity(store.canSend ? 1 : 0.5)
        }
    }
}

/// Opens the sheet for a light, a room or every light, from wherever the person is.
struct OpenSheet {
    var action: (TargetRef) -> Void = { _ in }

    func callAsFunction(_ ref: TargetRef) { action(ref) }
}

extension EnvironmentValues {
    @Entry var openSheet = OpenSheet()
}
