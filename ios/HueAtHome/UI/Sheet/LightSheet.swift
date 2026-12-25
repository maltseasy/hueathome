import SwiftUI

/// The one panel over everything: whatever a light, a sensor, a humidifier, a room or every light can do beyond its
/// switch and brightness (`LightSheet` in web/LightSheet.jsx), from the bottom.
struct LightSheet: View {
    let store: LiveStore
    /// What it is about: what it was opened for, then a light of that room, or the room of that light.
    @State private var ref: TargetRef
    /// A scene being made or changed here, in place of what the panel shows of its room.
    @State private var scene: SceneTarget?
    /// The name a scene is given at the panel's title: kept here while it is in the builder, and saved with the rest
    /// of it.
    @State private var sceneName: String?
    /// The panel shows Details, not what is used.
    @State private var details = false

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
        let drafted = building.map { sceneName ?? $0.scene?.name ?? "" }
        VStack(spacing: 0) {
            SheetHeader(
                title: drafted.flatMap { $0.isEmpty ? nil : $0 } ?? building?.title ?? model?.title ?? "",
                about: building?.about ?? model?.about,
                // A light, a sensor, a humidifier and a room are renamed at once; the whole home has no name to change.
                onRename: drafted != nil ? { name in sceneName = name; return true } : model.flatMap(rename),
                unnamed: drafted == "", ready: store.canSend, closeIdentifier: "close-sheet"
            ) { dismiss() }
            // Keyed as the content is: a name half typed for a light is never saved to the room the panel goes back to,
            // which may have the same name, and so the same title.
            .id(Place(ref: ref, scene: scene))
            ScrollView {
                if let building {
                    SceneBuilder(store: store, subject: building, name: drafted ?? "") { scene = nil }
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
        .onChange(of: scene) { sceneName = nil }
        .onChange(of: ref) { details = model?.startsOnDetails ?? false }
        .onChange(of: model?.startsOnDetails ?? false, initial: true) { _, empty in
            // A new room, which may arrive a moment after its panel: never back from Details once it is filled.
            if empty { details = true }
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

    /// What renames what the panel is about, once it is saved; nil for the whole home.
    private func rename(_ model: SheetModel) -> ((String) async -> Bool)? {
        if model.isWholeHome { return nil }
        let (id, kind) = (model.ref.id, model.ref.kind)
        return { name in
            switch kind {
            case .device: await store.rename(device: id, to: name)
            case .group: await store.updateRoom(id, ["name": .string(name)])
            }
        }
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
            if let tabs = model.tabs {
                // Over the tabs, whichever is shown.
                ContentSwitcher(options: tabs, value: details ? "details" : "main") { details = $0 == "details" }
                    .accessibilityIdentifier("sheet-tabs")
            }
            if details && model.tabs != nil {
                detailsBody(model, shown, parts: parts)
            } else {
                mainBody(model, shown, parts: parts)
            }
        }
        .padding(.horizontal, Theme.s05)
        .padding(.top, Theme.s03)
        .padding(.bottom, Theme.s09)
    }

    /// What is used: the controls, or a sensor's readings, or a button's presses.
    private func mainBody(_ model: SheetModel, _ shown: Snapshot, parts: [Device]) -> some View {
        VStack(alignment: .leading, spacing: Theme.s07) {
            if model.notAnswering, let device = model.device {
                Notice(kind: .warning, title: "Unreachable", text: SheetLayout.awayText(device, trouble: model.trouble, past: past))
            }
            PanelBody {
                if let button = model.button {
                    presses(button, shown)
                } else if let sensor = model.sensor {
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
            }
        }
    }

    /// What is only looked up or set once: where it is, what happened to it, what it is, and taking it away; a
    /// room's members and deleting it.
    private func detailsBody(_ model: SheetModel, _ shown: Snapshot, parts: [Device]) -> some View {
        PanelBody {
            if let device = model.device {
                DeviceSettings(store: store, device: device, rooms: shown.groups, inRoom: model.inRoom)
                history(of: device, parts: parts)
                if !model.aboutRows.isEmpty { AboutRows(rows: model.aboutRows) }
            }
            if let room = model.room {
                RoomSettings(store: store, room: room, shown: shown)
            }
            if let removal = model.removal {
                PanelSection {
                    ConfirmButton(title: removal, armedTitle: model.removalCost, fill: true) { remove(model) }
                        .accessibilityIdentifier("remove")
                }
            }
        }
    }

    /// A button measures nothing to chart: it says its battery, and what each press of it runs (`Body` in
    /// web/LightSheet.jsx).
    @ViewBuilder private func presses(_ button: ButtonModel, _ shown: Snapshot) -> some View {
        PanelSection {
            Text(button.says)
                .type(.heading04)
                .monospacedDigit()
                .foregroundStyle(Theme.textPrimary.color)
        }
        PanelSection(heading: button.heading) {
            PressList(store: store, snapshot: shown, button: button.device.id, presses: button.presses)
                .environment(\.tileGround, Theme.layer2)
        }
    }

    private func controls(_ blocks: ArraySlice<ControlsModel>) -> some View {
        ForEach(blocks) { controls in
            ControlsBlock(store: store, model: controls)
        }
    }

    @ViewBuilder private func presence(_ model: SheetModel) -> some View {
        if let room = model.presence {
            let door = store.snapshot.map { AutomationsLayout.byDoor(room, in: $0) } ?? false
            PanelSection(heading: door ? "When the door opens" : "When someone comes in") {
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
