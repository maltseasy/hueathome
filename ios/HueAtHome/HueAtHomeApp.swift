import SwiftUI

@main
struct HueAtHomeApp: App {
    /// One for the whole app: where the server is, kept between launches.
    @State private var settings: AppSettings
    /// Watches home and tells the server when the phone leaves and arrives. It starts with the app, also when iOS
    /// starts the app only to tell it of that.
    @State private var watch: HomeWatch
    @Environment(\.scenePhase) private var scenePhase

    init() {
        let settings = AppSettings()
        _settings = State(initialValue: settings)
        _watch = State(initialValue: HomeWatch(settings: settings))
    }

    var body: some Scene {
        WindowGroup {
            RootView(settings: settings)
                .tint(Theme.linkPrimary.color)
                .environment(watch)
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active { watch.refresh() }
                }
                .onChange(of: settings.reachable) { watch.refresh() }
        }
        // The system started the app for what the report's upload came to.
        .backgroundTask(.urlSession(LocationReporter.identifier)) { await watch.finishReports() }
    }
}
