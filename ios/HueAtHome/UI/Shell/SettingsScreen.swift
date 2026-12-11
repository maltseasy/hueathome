import SwiftUI

/// Which server this phone talks to and how that is going, plus the way to everything the app
/// leaves to the server's own page.
struct SettingsScreen: View {
    let settings: AppSettings
    let store: LiveStore

    @Environment(\.dismiss) private var dismiss
    @State private var asksToForget = false
    @State private var opened: ServerPage?

    /// Stands in for a version nobody has told the app yet.
    private static let unknown = "—"

    var body: some View {
        NavigationStack {
            Form {
                server
                onTheServer
                about
            }
            // The app's own colours in place of the system's greys, so this looks like Home.
            .scrollContentBackground(.hidden)
            .background(Theme.background.color)
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                        .font(Theme.button)
                }
            }
            .confirmationDialog(
                "Use another server? This phone forgets the current one.", isPresented: $asksToForget,
                titleVisibility: .visible
            ) {
                Button("Use another server", role: .destructive) {
                    // Closed first, so the sheet never lingers over the screen that asks for an address.
                    dismiss()
                    settings.forget()
                }
                Button("Cancel", role: .cancel) {}
            }
        }
        .fullScreenCover(item: $opened) { page in
            WebPageScreen(url: store.address.page(screen: page.rawValue))
        }
    }

    private var server: some View {
        Section("Server") {
            Text(store.address.text)
                .foregroundStyle(Theme.text.color)
                .textSelection(.enabled)
            row("Status", store.snapshot == nil || store.offline ? "Not connected" : "Connected")
            row("Server version", store.snapshot?.home.version ?? Self.unknown)
            Button("Use another server…") { asksToForget = true }
        }
        .listRowBackground(Theme.surface.color)
    }

    private var onTheServer: some View {
        Section {
            ForEach(ServerPage.allCases) { page in
                Button {
                    opened = page
                } label: {
                    HStack {
                        Text(page.title)
                            .foregroundStyle(Theme.text.color)
                        Spacer()
                        Image(systemName: "chevron.right")
                            .font(Theme.label)
                            .foregroundStyle(Theme.muted.color)
                            .accessibilityHidden(true)
                    }
                    .contentShape(Rectangle())
                }
            }
        } header: {
            Text("On the server")
        } footer: {
            Text("These open the server's own page.")
        }
        .listRowBackground(Theme.surface.color)
    }

    private var about: some View {
        Section {
            row("App version", Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? Self.unknown)
        } header: {
            Text("About")
        } footer: {
            Text("Installed with a free Apple Account, the app stops opening after 7 days. Run it from Xcode again to renew it.")
        }
        .listRowBackground(Theme.surface.color)
    }

    private func row(_ name: String, _ value: String) -> some View {
        LabeledContent {
            Text(value).foregroundStyle(Theme.muted.color)
        } label: {
            Text(name).foregroundStyle(Theme.text.color)
        }
    }
}

/// A screen of the server's own page that Settings opens. The raw value is the page's name for it.
private enum ServerPage: String, CaseIterable, Identifiable {
    case automations, settings

    var id: String { rawValue }

    var title: String {
        switch self {
        case .automations: "Automations"
        case .settings: "Rooms, lights and bridges"
        }
    }
}
