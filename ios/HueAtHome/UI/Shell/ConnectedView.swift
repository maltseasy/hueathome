import SwiftUI

/// The app for one server: three places, as the page has them, and the one sheet over them. It owns
/// that server's store and keeps the event stream open exactly while the app is in front:
/// reopening it is how the app catches up after being away.
struct ConnectedView: View {
    let settings: AppSettings

    @State private var store: LiveStore
    /// What the sheet is open for. Kept here, above everything a live update redraws, so an update
    /// never takes an open sheet down.
    @State private var sheet: TargetRef?
    /// A scene to open the sheet at, when it was a scene's tile that was tapped.
    @State private var sceneAtOpen: SceneTarget?
    @State private var tab = AppTab.home
    @Environment(\.scenePhase) private var scenePhase

    init(address: ServerAddress, settings: AppSettings) {
        self.settings = settings
        _store = State(initialValue: LiveStore(address: address))
    }

    var body: some View {
        VStack(spacing: 0) {
            // All three stay alive, so a tab is as it was left: its scroll, what is half typed.
            ZStack {
                screen(.home) {
                    HomeScreen(store: store, onForget: settings.askAgain, onSettings: { tab = .settings }, picked: sheet)
                }
                screen(.automations) { AutomationsScreen(store: store) }
                screen(.settings) { SettingsScreen(settings: settings, store: store, visible: tab == .settings) }
            }
            .statusOverlays(store)
            TabBar(selection: $tab)
        }
        .environment(\.openSheet, OpenSheet { sheet = $0 })
        .environment(\.openScene, OpenScene { target in
            sceneAtOpen = target
            sheet = .group(target.group)
        })
        .sheet(item: $sheet, onDismiss: { sceneAtOpen = nil }) { ref in
            LightSheet(store: store, ref: ref, scene: sceneAtOpen)
        }
        .modifier(SiriNames(store: store))
        .haptics(store, front: sheet == nil)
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

    private func screen<Content: View>(_ which: AppTab, @ViewBuilder content: () -> Content) -> some View {
        content().hidden(which != tab)
    }
}

private extension View {
    /// Out of sight, out of reach and out of what VoiceOver reads, but still there.
    func hidden(_ away: Bool) -> some View {
        opacity(away ? 0 : 1).allowsHitTesting(!away).accessibilityHidden(away)
    }
}

enum AppTab: CaseIterable, Identifiable {
    case home, automations, settings

    var id: Self { self }
    var title: String {
        switch self {
        case .home: "Home"
        case .automations: "Automations"
        case .settings: "Settings"
        }
    }
    var icon: CarbonIcon.Name {
        switch self {
        case .home: .home
        case .automations: .time
        case .settings: .settings
        }
    }
}

/// The page's three places (its side navigation) as a bar along the foot, the way a phone has them: a Carbon
/// icon over its name, the chosen one on Carbon's selected ground with the line of its side navigation over it.
private struct TabBar: View {
    @Binding var selection: AppTab

    var body: some View {
        HStack(spacing: 0) {
            ForEach(AppTab.allCases) { tab in
                let chosen = selection == tab
                Button {
                    selection = tab
                } label: {
                    VStack(spacing: Theme.s01) {
                        CarbonIcon(name: tab.icon)
                        Text(tab.title).type(.label01)
                    }
                    .foregroundStyle(chosen ? Theme.textPrimary.color : Theme.textSecondary.color)
                    .frame(maxWidth: .infinity)
                    .padding(.top, Theme.s03)
                    .padding(.bottom, Theme.s02)
                    .background(chosen ? Theme.backgroundSelected.color : Color.clear)
                    .overlay(alignment: .top) {
                        if chosen { Rectangle().fill(Theme.borderInteractive.color).frame(height: 3) }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(tab.title)
                .accessibilityIdentifier("tab-\(tab.title)")
                .accessibilityAddTraits(chosen ? [.isButton, .isSelected] : .isButton)
            }
        }
        .background(Theme.layer.color, ignoresSafeAreaEdges: .bottom)
        .overlay(alignment: .top) { Rectangle().fill(Theme.borderSubtle.color).frame(height: 1) }
        // Like the system's own bar it stops growing: at the largest sizes a name would break in two.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }
}
