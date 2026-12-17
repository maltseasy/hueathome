import SwiftUI

/// The one panel over everything: whatever a light, a sensor, a humidifier, a room or every light can do beyond its
/// switch and brightness (`LightSheet` in web/LightSheet.jsx), from the bottom.
struct LightSheet: View {
    let store: LiveStore
    /// What it is about: what it was opened for, then a light of that room, or the room of that light.
    @State private var ref: TargetRef
    /// A scene being made or changed here, in place of what the panel shows of its room.
    @State private var scene: SceneTarget?

    @Environment(\.dismiss) private var dismiss
    /// What happened to the device lately: fetched here, not by the block, which is there only when it has some.
    @State private var past: [HistoryEntry] = []
    /// Whose it is: a lamp's holds its parts' entries too.
    @State private var pastOf: String?

    /// What changes a device's history: it or a part of it says something new, or stops or starts answering.
    private struct HistoryKey: Equatable {
        var id: String?
        var reachable: Bool
        var states: [Values]
    }

    /// Where the panel is open to: the scene builder, from a scene tile on Home.
    private struct Place: Hashable {
        var ref: TargetRef
        var scene: SceneTarget?
    }

    init(store: LiveStore, ref: TargetRef, scene: SceneTarget? = nil) {
        self.store = store
        _ref = State(initialValue: ref)
        _scene = State(initialValue: scene)
    }

    var body: some View {
        let shown = store.shown
        let target = store.target(ref)
        let model = target.flatMap { target in shown.map { SheetLayout.sheet(for: target, in: $0) } }
        let states = model?.device.map { device in [device.state] + (target?.parts.map(\.state) ?? []) } ?? []
        let building = scene.flatMap { scene in shown.flatMap { SceneLayout.subject(scene, in: $0) } }
        VStack(spacing: 0) {
            header(title: building?.title ?? model?.title, about: building?.about ?? model?.about)
            ScrollView {
                if let building {
                    SceneBuilder(store: store, subject: building) { scene = nil }
                } else if let model, let shown {
                    // Keyed: the panel can go from one light straight to the next, and nothing half-done goes along.
                    content(model, shown, parts: target?.parts ?? []).id(model.ref)
                }
            }
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)
            // From a room to one of its lights, or back, or to a scene: the panel starts at its top again.
            .id(Place(ref: ref, scene: scene))
        }
        .environment(\.openScene, OpenScene { scene = $0 })
        .background(Theme.layer.color)
        .statusOverlays(store)
        .haptics(store)
        .presentationDetents([.fraction(0.88)])
        .presentationDragIndicator(.hidden) // the system draws it as a round pill
        .presentationBackground(Theme.layer.color)
        .presentationCornerRadius(0)
        .onChange(of: target == nil, initial: true) { _, gone in
            // Removed, here or by someone else: there is nothing left to show.
            if gone { dismiss() }
        }
        .onChange(of: building == nil) { _, gone in
            // The scene was deleted by someone else, or its room went: back to what the panel shows of the room.
            if gone { scene = nil }
        }
        .task(id: HistoryKey(id: model?.device?.id, reachable: model?.device?.reachable ?? false, states: states)) {
            await loadHistory(of: model?.device?.id)
        }
    }

    private func loadHistory(of id: String?) async {
        // Another device's past is not this one's while this one's is on its way.
        if pastOf != id { (past, pastOf) = ([], id) }
        guard let id else { return }
        // After a drag has settled.
        try? await Task.sleep(for: .milliseconds(600))
        guard !Task.isCancelled else { return }
        if let fetched = await store.history(of: id) { past = fetched }
    }

    // ---- the title ----

    /// Its name and under it what it is, with the way to close it at the right: Carbon's side panel head.
    private func header(title: String?, about: String?) -> some View {
        HStack(alignment: .top, spacing: Theme.s03) {
            VStack(alignment: .leading, spacing: Theme.s02) {
                Text(title ?? "")
                    .type(.heading03)
                    .foregroundStyle(Theme.textPrimary.color)
                    .lineLimit(2)
                    .accessibilityAddTraits(.isHeader)
                Text(about ?? "")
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

    private func content(_ model: SheetModel, _ shown: Snapshot, parts: [Device]) -> some View {
        VStack(alignment: .leading, spacing: Theme.s07) {
            // From a light back to its room, where the others are.
            if let back = model.back {
                Button {
                    ref = .group(back.id)
                } label: {
                    HStack(spacing: Theme.s03) {
                        CarbonIcon(name: .arrowLeft, size: 16)
                        Text(back.name)
                    }
                }
                .buttonStyle(.carbon(.ghost, size: .small))
                .padding(.leading, -Theme.s05)
                .padding(.bottom, -Theme.s05)
                .accessibilityIdentifier("sheet-back")
            }
            if model.notAnswering, let device = model.device {
                Notice(kind: .warning, title: "Unreachable", text: SheetLayout.awayText(device, trouble: model.trouble, past: past))
            }
            PanelBody {
                if let sensor = model.sensor {
                    // Its rule and night light come between what it sees now and what it has reported.
                    SensorPanel(store: store, model: sensor) {
                        presence(model)
                        controls(model.controls[...])
                    }
                } else {
                    if let humidifier = model.humidifier {
                        PanelSection {
                            CarbonToggle(label: "Power", isOn: model.isOn) { on in
                                store.set(["on": .bool(on)], on: model.ref)
                            }
                            .accessibilityIdentifier("sheet-power")
                        }
                        HumidifierBlock(store: store, model: humidifier)
                    }
                    // The target's own controls, then "Switch off in", then a lamp's parts and the effects.
                    controls(model.controls.prefix(1))
                    if let switchOff = model.switchOff {
                        SwitchOffBlock(store: store, ref: model.ref, model: switchOff)
                    }
                    controls(model.controls.dropFirst())
                    if let inside = model.inside {
                        PanelSection(heading: "In this room") {
                            TileGrid(store: store, model: inside) { ref = $0 }
                                .environment(\.tileGround, Theme.layer2)
                        }
                    }
                    presence(model)
                }
                if let room = model.room {
                    RoomSettings(store: store, room: room, shown: shown)
                }
                if let device = model.device {
                    // A sensor's history is more of what it reported; a light's comes under what can be set.
                    if model.isSensor { history(of: device, parts: parts) }
                    DeviceSettings(store: store, device: device, rooms: shown.groups, inRoom: model.inRoom)
                    if !model.isSensor { history(of: device, parts: parts) }
                    if !model.aboutRows.isEmpty { AboutRows(rows: model.aboutRows) }
                }
                if let removal = model.removal {
                    PanelSection {
                        ConfirmButton(title: removal, armedTitle: model.removalCost, fill: true) { remove(model) }
                            .accessibilityIdentifier("remove")
                    }
                }
            }
        }
        .padding(.horizontal, Theme.s05)
        .padding(.top, Theme.s03)
        .padding(.bottom, Theme.s09)
    }

    private func controls(_ blocks: ArraySlice<ControlsModel>) -> some View {
        ForEach(blocks) { controls in
            ControlsBlock(store: store, model: controls)
        }
    }

    @ViewBuilder private func presence(_ model: SheetModel) -> some View {
        if let room = model.presence {
            PanelSection(heading: "When someone comes in") {
                PresenceBlock(store: store, room: room).id(room.id)
            }
        }
    }

    @ViewBuilder private func history(of device: Device, parts: [Device]) -> some View {
        let rows = HistoryLayout.rows(past, of: device, parts: parts)
        if !rows.isEmpty { HistoryBlock(rows: rows) }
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
