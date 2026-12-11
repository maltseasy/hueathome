import SwiftUI

/// Home: every room, light and zone the server knows, with power and brightness in reach and
/// everything else one "…" away in the sheet.
struct HomeScreen: View {
    let store: LiveStore
    var onOpenSettings: () -> Void

    /// What the sheet is open for. Kept here, above everything a live update redraws, so an
    /// update never takes an open sheet down.
    @State private var sheet: TargetRef?
    /// The server's own page is open, for what has no screen here (pairing a bridge). Kept here
    /// for the same reason: the notice that opened it leaves Home as soon as pairing works.
    @State private var showsSetup = false

    // The page's frame on a phone (`.app`, `.integrations`, `.chip-row`, `.zones`).
    private static let topPadding: CGFloat = 20
    private static let bottomPadding: CGFloat = 48
    private static let noticesTop: CGFloat = 20
    private static let noticeGap: CGFloat = 16
    private static let sceneRowTop: CGFloat = 18
    private static let zoneGap: CGFloat = 10

    var body: some View {
        // Worked out once per draw: the snapshot with what was just set laid over it.
        let model = store.shown.map { HomeLayout.home($0) }
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                HomeHeader(
                    model: model, onAllOff: { store.allOff() }, onAllMore: { sheet = .all },
                    onOpenSettings: onOpenSettings)
                if let model {
                    content(model)
                } else {
                    CentredNotice(text: "Connecting…")
                        .accessibilityIdentifier("connecting")
                }
            }
            .padding(.horizontal, Theme.pagePadding)
            .padding(.top, Self.topPadding)
            .padding(.bottom, Self.bottomPadding)
        }
        .background(Theme.background.color, ignoresSafeAreaEdges: .all)
        .overlay(alignment: .top) { statusBarCover }
        .sheet(item: $sheet) { ref in
            LightSheet(store: store, ref: ref)
        }
        .fullScreenCover(isPresented: $showsSetup) {
            WebPageScreen(url: store.address.page(screen: "settings"))
        }
    }

    @ViewBuilder private func content(_ model: HomeModel) -> some View {
        if !model.notices.isEmpty {
            VStack(spacing: Self.noticeGap) {
                ForEach(model.notices) { notice in
                    NoticeCard(notice: notice) { showsSetup = true }
                }
            }
            .padding(.top, Self.noticesTop)
        }
        if let row = model.sceneRow {
            SceneChipRow(store: store, row: row)
                .padding(.top, Self.sceneRowTop)
        }
        if model.showsNoLights {
            CentredNotice(text: "No lights yet.")
        }
        ForEach(model.rooms) { panel in
            RoomPanel(store: store, panel: panel) { sheet = $0 }
                .padding(.top, Theme.sectionGap)
        }
        if !model.loose.isEmpty {
            HomeSection(title: model.looseTitle) {
                TileGrid(store: store, tiles: model.loose) { sheet = $0 }
            }
        }
        if !model.zones.isEmpty {
            HomeSection(title: "Zones") {
                VStack(spacing: Self.zoneGap) {
                    ForEach(model.zones) { panel in
                        ZoneCard(store: store, panel: panel) { sheet = $0 }
                    }
                }
            }
        }
    }

    /// The page's colour over the status bar, so the lights scroll away under it and not
    /// through the clock. It has no height of its own: only its background reaches up.
    private var statusBarCover: some View {
        Color.clear
            .frame(height: 0)
            .background(Theme.background.color, ignoresSafeAreaEdges: .top)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}
