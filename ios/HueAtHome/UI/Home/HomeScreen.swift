import SwiftUI

/// Home: a block per room, and in it a tile for the room and one for each of its lights (web/Home.jsx).
struct HomeScreen: View {
    let store: LiveStore
    /// The way back to the question of where the server is, while it has never answered.
    var onForget: () -> Void

    @Environment(\.openSheet) private var open

    var body: some View {
        // Worked out once per draw: the snapshot with what was just set laid over it.
        let model = store.shown.map { HomeLayout.home($0) }
        ScrollView {
            VStack(alignment: .leading, spacing: Theme.blockGap) {
                header(model)
                if let model {
                    content(model)
                } else {
                    waiting
                }
            }
            .padding(.horizontal, Theme.pagePadding)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
        .background(Theme.page.color, ignoresSafeAreaEdges: .all)
        .scrollIndicators(.hidden)
        .underStatusBar()
    }

    /// Until the server has answered once: where it is being looked for, and what to do if it is not there.
    private var waiting: some View {
        ContentUnavailableView {
            Label(
                store.offline ? "Can't reach the server" : "Connecting…",
                systemImage: store.offline ? "wifi.slash" : "lightbulb")
        } description: {
            Text(
                store.offline
                    ? "\(store.address.text) does not answer. Check that Tailscale is on and the server is running. Still trying."
                    : store.address.text)
        } actions: {
            Button("Use another server", action: onForget)
                .buttonStyle(PageButtonStyle())
        }
        .accessibilityIdentifier("connecting")
        .padding(.top, 40)
    }

    private func header(_ model: HomeModel?) -> some View {
        HStack {
            PageTitle(text: "Home")
            Spacer(minLength: 8)
            if let model {
                Button {
                    open(.all)
                } label: {
                    Text(model.summary)
                        .font(Theme.label)
                        .foregroundStyle(Theme.dimmed.color)
                        .frame(minHeight: Theme.touchTarget)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("home-summary")
                .accessibilityHint("Opens every light")
                PowerButton(name: "All lights", isOn: model.allOn, big: true) { on in
                    store.set(["on": .bool(on)], on: .all)
                }
            }
        }
        .padding(.top, 4)
    }

    @ViewBuilder private func content(_ model: HomeModel) -> some View {
        if model.hasNoLights {
            Text("No lights yet. Add a bridge or a device in Settings.")
                .font(Theme.body)
                .foregroundStyle(Theme.dimmed.color)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .padding(.top, 40)
        }
        ForEach(model.rooms) { room in
            RoomBlock(store: store, model: room, open: open.callAsFunction)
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
