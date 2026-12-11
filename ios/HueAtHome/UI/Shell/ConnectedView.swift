import SwiftUI

/// Home for one server. It owns that server's store and keeps the event stream open exactly
/// while the app is in front: reopening it is how the app catches up after being away.
struct ConnectedView: View {
    let settings: AppSettings

    @State private var store: LiveStore
    @State private var showsSettings = false
    @Environment(\.scenePhase) private var scenePhase

    init(address: ServerAddress, settings: AppSettings) {
        self.settings = settings
        _store = State(initialValue: LiveStore(address: address))
    }

    var body: some View {
        HomeScreen(store: store) { showsSettings = true }
            .statusOverlays(store)
            .sheet(isPresented: $showsSettings) {
                SettingsScreen(settings: settings, store: store)
            }
            .onAppear {
                if scenePhase == .active { store.start() }
            }
            .onDisappear { store.stop() }
            .onChange(of: scenePhase) { _, phase in
                switch phase {
                case .active: store.start()
                case .background: store.stop()
                // Inactive is a notification pulled down or the app switcher: the stream stays.
                default: break
                }
            }
    }
}
