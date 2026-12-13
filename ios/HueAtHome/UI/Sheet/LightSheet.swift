import SwiftUI

/// The one panel over everything: whatever a light, a sensor, a humidifier, a room or every light can do beyond its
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
        .background(Theme.layer.color)
        .statusOverlays(store)
        .presentationDetents([.fraction(0.88)])
        .presentationDragIndicator(.hidden) // the system draws it as a round pill
        .presentationBackground(Theme.layer.color)
        .presentationCornerRadius(0)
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

    /// Its name and under it what it is, with the way to close it at the right: Carbon's side panel head.
    private func header(_ model: SheetModel?) -> some View {
        HStack(alignment: .top, spacing: Theme.s03) {
            VStack(alignment: .leading, spacing: Theme.s02) {
                Text(model?.title ?? "")
                    .type(.heading03)
                    .foregroundStyle(Theme.textPrimary.color)
                    .lineLimit(2)
                    .accessibilityAddTraits(.isHeader)
                Text(model?.about ?? "")
                    .type(.bodyCompact01)
                    .foregroundStyle(Theme.textSecondary.color)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
            Button {
                dismiss()
            } label: {
                CarbonIcon(name: .close)
                    .foregroundStyle(Theme.iconPrimary.color)
                    .frame(width: Theme.touchTarget, height: Theme.touchTarget)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close")
            .accessibilityIdentifier("close-sheet")
        }
        .padding(EdgeInsets(top: Theme.s06, leading: Theme.s05, bottom: Theme.s05, trailing: Theme.s02))
    }

    // ---- the sections ----

    private func content(_ model: SheetModel, _ shown: Snapshot) -> some View {
        VStack(alignment: .leading, spacing: Theme.s07) {
            if model.notAnswering {
                Notice(kind: .warning, title: "Not answering", text: model.trouble)
            }
            PanelBody {
                if let sensor = model.sensor {
                    SensorPanel(store: store, model: sensor)
                }
                if let humidifier = model.humidifier {
                    PanelSection {
                        CarbonToggle(label: "Power", isOn: model.isOn) { on in
                            store.set(["on": .bool(on)], on: model.ref)
                        }
                        .accessibilityIdentifier("sheet-power")
                    }
                    HumidifierBlock(store: store, model: humidifier)
                }
                ForEach(model.controls) { controls in
                    ControlsBlock(store: store, model: controls)
                }
                if let room = model.presence {
                    PanelSection(heading: "When someone comes in") {
                        PresenceBlock(store: store, room: room).id(room.id)
                    }
                }
                if let room = model.room {
                    RoomSettings(store: store, room: room, devices: roomDevices(shown))
                }
                if let device = model.device {
                    DeviceSettings(store: store, device: device, rooms: shown.groups, inRoom: model.inRoom)
                    if !past.isEmpty { HistoryBlock(entries: past) }
                    if !model.aboutRows.isEmpty { AboutRows(rows: model.aboutRows) }
                }
                if let removal = model.removal {
                    PanelSection {
                        ConfirmButton(title: removal, fill: true) { remove(model) }
                            .accessibilityIdentifier("remove")
                    }
                }
            }
        }
        .padding(.horizontal, Theme.s05)
        .padding(.top, Theme.s03)
        .padding(.bottom, Theme.s09)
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
