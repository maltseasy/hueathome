import SwiftUI

/// The one panel over everything: whatever a light, a sensor, a room or every light can do beyond its
/// switch and brightness (`LightSheet` in web/LightSheet.jsx), from the bottom.
struct LightSheet: View {
    let store: LiveStore
    let ref: TargetRef

    @Environment(\.dismiss) private var dismiss
    /// What happened to the device lately: fetched here, not by the block, which is there only when it has some.
    @State private var past: [HistoryEntry] = []

    /// What changes a device's history: it says something new, or stops or starts answering.
    private struct HistoryKey: Equatable {
        var id: String?
        var reachable: Bool
        var state: Values
    }

    var body: some View {
        let shown = store.shown
        let target = store.target(ref)
        let model = target.flatMap { target in shown.map { SheetLayout.sheet(for: target, in: $0) } }
        VStack(spacing: 0) {
            header(model)
            ScrollView {
                if let model, let shown {
                    // Keyed: the panel can go from one light straight to the next, and nothing half-done goes along.
                    content(model, shown).id(model.ref)
                }
            }
            .scrollIndicators(.hidden)
        }
        .background(Theme.page.color)
        .statusOverlays(store)
        .presentationDetents([.fraction(0.88)])
        .presentationDragIndicator(.visible)
        .presentationBackground(Theme.page.color)
        .presentationCornerRadius(Theme.sheetRadius)
        .onChange(of: target == nil, initial: true) { _, gone in
            // Removed, here or by someone else: there is nothing left to show.
            if gone { dismiss() }
        }
        .task(id: HistoryKey(id: model?.device?.id, reachable: model?.device?.reachable ?? false, state: model?.device?.state ?? [:])) {
            await loadHistory(of: model?.device?.id)
        }
    }

    private func loadHistory(of id: String?) async {
        guard let id else { return past = [] }
        // Another device's past is not this one's while this one's is on its way.
        if past.first?.device != id { past = [] }
        // After a drag has settled.
        try? await Task.sleep(for: .milliseconds(600))
        guard !Task.isCancelled else { return }
        if let fetched = await store.history(of: id) { past = fetched }
    }

    // ---- the title ----

    private func header(_ model: SheetModel?) -> some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(model?.title ?? "")
                    .font(.title2.weight(.bold))
                    .foregroundStyle(Theme.text.color)
                    .lineLimit(1)
                    .accessibilityAddTraits(.isHeader)
                Text(model?.about ?? "")
                    .font(.subheadline)
                    .foregroundStyle(Theme.dimmed.color)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            if let model, model.showsPower {
                PowerButton(name: model.title, isOn: model.isOn, glow: model.glow, big: true) { on in
                    store.set(["on": .bool(on)], on: model.ref)
                }
            }
            Button {
                dismiss()
            } label: {
                Image(systemName: "xmark")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Theme.dimmed.color)
                    .frame(width: Theme.touchTarget, height: Theme.touchTarget)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close")
            .accessibilityIdentifier("close-sheet")
        }
        .padding(.leading, 18)
        .padding(.trailing, 6)
        .padding(.top, 22)
        .padding(.bottom, 8)
    }

    // ---- the blocks ----

    private func content(_ model: SheetModel, _ shown: Snapshot) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if let sensor = model.sensor {
                SensorPanel(store: store, model: sensor)
            }
            if let trouble = model.trouble {
                Text(trouble)
                    .font(Theme.body)
                    .foregroundStyle(Theme.text.color)
                    .block(text: true)
            }
            ForEach(model.controls) { controls in
                ControlsBlock(store: store, model: controls)
                    .block(text: true)
            }
            if let room = model.presence {
                PresenceBlock(store: store, room: room)
                    .id(room.id)
                    .block(text: true)
            }
            if let room = model.room {
                RoomSettings(store: store, room: room, devices: roomDevices(shown))
                    .block(text: true)
            }
            if let device = model.device {
                DeviceSettings(
                    store: store, device: device, rooms: shown.groups, inRoom: model.inRoom
                )
                .block(text: true)
                if !past.isEmpty {
                    HistoryBlock(entries: past)
                        .block(text: true)
                }
                if !model.aboutRows.isEmpty {
                    AboutRows(rows: model.aboutRows)
                        .block(text: true)
                }
            }
            if let removal = model.removal {
                ConfirmButton(title: removal) { remove(model) }
                    .accessibilityIdentifier("remove")
            }
        }
        .padding(.horizontal, Theme.pagePadding)
        .padding(.bottom, 32)
    }

    /// What a room can hold: every light and sensor that is not part of a lamp.
    private func roomDevices(_ shown: Snapshot) -> [Device] {
        shown.devices.filter { $0.parent == nil }.sorted(by: HomeLayout.byName)
    }

    private func remove(_ model: SheetModel) {
        Task {
            switch model.ref.kind {
            case .device: await store.remove(device: model.ref.id)
            case .group: await store.removeRoom(model.ref.id)
            }
        }
    }
}
