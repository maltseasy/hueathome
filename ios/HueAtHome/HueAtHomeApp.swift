import SwiftUI

@main
struct HueAtHomeApp: App {
    /// One for the whole app: where the server is, kept between launches.
    @State private var settings = AppSettings()

    var body: some Scene {
        WindowGroup {
            RootView(settings: settings)
                .tint(Theme.linkPrimary.color)
        }
    }
}
