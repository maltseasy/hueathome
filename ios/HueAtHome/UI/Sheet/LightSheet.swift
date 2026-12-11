import SwiftUI

/// The sheet behind every "…": brightness, colour, white and the other simple controls of a
/// light, a room, a zone or every light. It has no power switch on purpose: power stays on the
/// tile and the room, and the store switches on whatever is edited while it is off.
struct LightSheet: View {
    let store: LiveStore
    let ref: TargetRef

    @Environment(\.dismiss) private var dismiss
    /// The light picked from a room's chips; nil means every light of the room.
    @State private var selectedMember: String?
    /// The Colour or White pane the person chose; forgotten whenever a chip is picked.
    @State private var pane: ColorPane?
    @State private var detent: PresentationDetent
    /// The server's page is open over the sheet. Kept here, above what a live update takes away.
    @State private var showsPage = false

    init(store: LiveStore, ref: TargetRef) {
        self.store = store
        self.ref = ref
        // Decided once, as the sheet opens: a wheel needs the height, a bar or two do not.
        let hasWheel = store.target(ref).map { SheetLayout.sheet(for: $0, edited: $0).canSetColor } ?? false
        _detent = State(initialValue: hasWheel ? .large : .medium)
    }

    var body: some View {
        let target = store.target(ref)
        let member = target.flatMap(pickedMember)
        let model = target.map { SheetLayout.sheet(for: $0, edited: member ?? $0) }
        // One tree for the life of the sheet: a live update changes what the controls show,
        // never which views a finger is on.
        GeometryReader { geometry in
            VStack(spacing: 0) {
                SheetHeader(title: model?.title ?? "") { dismiss() }
                ScrollView {
                    if let model {
                        SheetControls(
                            model: model, sheetWidth: geometry.size.width, pane: $pane,
                            onOpenPage: { showsPage = true }, onSelect: select
                        ) { change in
                            store.set(change, on: model.ref)
                        }
                    }
                }
            }
        }
        .statusOverlays(store)
        .fullScreenCover(isPresented: $showsPage, onDismiss: closeIfGone) {
            WebPageScreen(url: store.address.page())
        }
        .presentationDetents([.medium, .large], selection: $detent)
        .presentationDragIndicator(.visible)
        .presentationBackground(Theme.surface.color)
        .presentationCornerRadius(Theme.sheetRadius)
        .onChange(of: target == nil, initial: true) { _, gone in
            // The light or room was removed: there is nothing left to edit. If that was done on
            // the page open over the sheet, the sheet waits until the page is closed, or the
            // page would go with it under the person's hands.
            if gone && !showsPage { dismiss() }
        }
        .onChange(of: selectedMember != nil && member == nil) { _, left in
            // The picked light left the room: back to the whole room, as if "All" were tapped.
            if left { select(nil) }
        }
    }

    /// The light picked from the chips, for as long as it is in the room.
    private func pickedMember(of target: ResolvedTarget) -> ResolvedTarget? {
        guard let id = selectedMember, target.members.contains(where: { $0.id == id }) else { return nil }
        return store.target(.device(id))
    }

    /// The page has closed: if what the sheet edits was removed there, the sheet goes too.
    private func closeIfGone() {
        if store.target(ref) == nil { dismiss() }
    }

    /// Points the controls at one light of the room, or at all of them. Sends nothing.
    private func select(_ member: String?) {
        selectedMember = member
        pane = nil
    }
}
