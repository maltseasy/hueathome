import SwiftUI

/// The top of the app: Home once it knows where the server is, the question until then.
struct RootView: View {
    let settings: AppSettings

    var body: some View {
        if let address = settings.address {
            ConnectedView(address: address, settings: settings)
                // Another address is another home: a new store, with nothing carried over.
                .id(address.text)
        } else {
            SetupScreen(settings: settings)
        }
    }
}
