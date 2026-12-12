import SwiftUI

/// The app for one server: three tabs, as the page has them, and the one sheet over them. It owns
/// that server's store and keeps the event stream open exactly while the app is in front:
/// reopening it is how the app catches up after being away.
struct ConnectedView: View {
    let settings: AppSettings

    @State private var store: LiveStore
    /// What the sheet is open for. Kept here, above everything a live update redraws, so an update
    /// never takes an open sheet down.
    @State private var sheet: TargetRef?
    @Environment(\.scenePhase) private var scenePhase

    init(address: ServerAddress, settings: AppSettings) {
        self.settings = settings
        _store = State(initialValue: LiveStore(address: address))
    }

    var body: some View {
        TabView {
            Tab("Home", systemImage: "house") { HomeScreen(store: store, onForget: settings.forget) }
            Tab("Automations", systemImage: "clock") { AutomationsScreen(store: store) }
            Tab("Settings", systemImage: "slider.horizontal.3") { SettingsScreen(settings: settings, store: store) }
        }
        .environment(\.openSheet, OpenSheet { sheet = $0 })
        .statusOverlays(store, overTabs: true)
        .sheet(item: $sheet) { ref in
            LightSheet(store: store, ref: ref)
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
