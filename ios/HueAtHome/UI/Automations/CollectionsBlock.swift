import SwiftUI

/// The scene collections as rows under Automations: how many scenes, its rooms, which pad has it picked; a tap opens
/// one (`Collections` in web/Collections.jsx).
struct CollectionsBlock: View {
    let store: LiveStore
    var snapshot: Snapshot
    var first = false

    private enum Editing: Identifiable {
        case new
        case saved(String)

        var id: String {
            switch self {
            case .new: "new"
            case .saved(let id): id
            }
        }
    }

    @State private var editing: Editing?

    var body: some View {
        let rows = CollectionsLayout.rows(snapshot)
        VStack(alignment: .leading, spacing: 0) {
            SectionHeading("Scene collections", first: first)
            if rows.isEmpty {
                VStack(alignment: .leading, spacing: Theme.s05) {
                    Text(CollectionsLayout.none)
                        .type(.body01)
                        .foregroundStyle(Theme.textPrimary.color)
                    newButton(.tertiary)
                }
                .tile(padding: EdgeInsets(top: Theme.s06, leading: Theme.s05, bottom: Theme.s06, trailing: Theme.s05))
            } else {
                ListBlock {
                    ForEach(rows) { row in
                        CollectionRowView(row: row) { editing = .saved(row.id) }
                    }
                }
                // Under the list: beside the heading it has no room on a phone.
                newButton(.ghost).padding(.top, Theme.s03)
            }
        }
        .sheet(item: $editing) { editing in
            switch editing {
            case .new: CollectionSheet(store: store, collection: nil) { self.editing = nil }
            case .saved(let id): CollectionSheet(store: store, collection: id) { self.editing = nil }
            }
        }
    }

    private func newButton(_ kind: ButtonKind) -> some View {
        Button("New collection") { editing = .new }
            .buttonStyle(.carbon(kind, icon: .add))
            .accessibilityIdentifier("new-collection")
    }
}

/// One collection on a line: its number of scenes large, as a row's time is, then its name, its rooms and its scenes.
private struct CollectionRowView: View {
    var row: CollectionRow
    var onOpen: () -> Void

    @Environment(\.dynamicTypeSize) private var textSize
    @ScaledMetric(relativeTo: .title2) private var timeWidth: CGFloat = 112

    var body: some View {
        let large = textSize.isAccessibilitySize
        let sides =
            large
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Theme.s05))
            : AnyLayout(HStackLayout(alignment: .top, spacing: Theme.s05))
        Button(action: onOpen) {
            sides {
                VStack(alignment: .leading, spacing: Theme.s03) {
                    Text(row.count)
                        .type(.heading04)
                        .monospacedDigit()
                        .foregroundStyle(Theme.textPrimary.color)
                    Text(row.unit)
                        .type(.label01)
                        .foregroundStyle(Theme.textSecondary.color)
                }
                .frame(width: large ? nil : timeWidth, alignment: .leading)
                VStack(alignment: .leading, spacing: Theme.s02) {
                    Text(row.name)
                        .type(.headingCompact02)
                        .foregroundStyle(Theme.textPrimary.color)
                    Text(row.rooms)
                        .type(.bodyCompact01)
                        .foregroundStyle(Theme.textSecondary.color)
                    if !row.detail.isEmpty {
                        Text(row.detail)
                            .type(.label01)
                            .foregroundStyle(Theme.textSecondary.color)
                            .lineLimit(large ? nil : 3)
                            .padding(.top, Theme.s01)
                    }
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(Theme.s05)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(RowButtonStyle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(
            ["\(row.count) \(row.unit)", row.name, row.rooms, row.detail].filter { !$0.isEmpty }.joined(separator: ", ")
        )
        .accessibilityIdentifier("collection-\(row.name)")
        .accessibilityAddTraits(.isButton)
    }
}

/// A scene collection in a panel: its rooms, those that only follow along, and its scenes in the order a pad goes
/// through them, each moved earlier or later or taken out, with what can be added under them (`Editor` in
/// web/Collections.jsx).
struct CollectionSheet: View {
    let store: LiveStore
    /// The saved collection's id; nil for a new one.
    var collection: String?
    var onDone: () -> Void

    @State private var form: CollectionForm
    /// The form as it opened: with anything changed since, a swipe does not throw the sheet away.
    @State private var opened: CollectionForm
    @State private var saving = false
    @Environment(\.dynamicTypeSize) private var typeSize

    init(store: LiveStore, collection: String?, onDone: @escaping () -> Void) {
        self.store = store
        self.collection = collection
        self.onDone = onDone
        let saved = collection.flatMap { id in store.shown?.collections.first { $0.id == id } }
        let form = saved.map(CollectionForm.init) ?? CollectionForm()
        _form = State(initialValue: form)
        _opened = State(initialValue: form)
    }

    var body: some View {
        let shown = store.shown
        let saved = collection.flatMap { id in shown?.collections.first { $0.id == id } }
        VStack(spacing: 0) {
            SheetHeader(
                title: form.name.isEmpty ? "New collection" : form.name,
                about: shown.flatMap { shown in saved.flatMap { CollectionsLayout.pickedOn($0, in: shown) } },
                onRename: { name in
                    form.name = name
                    return true
                },
                unnamed: collection == nil && form.name.isEmpty, ready: store.canSend,
                closeIdentifier: "close-collection", onClose: onDone)
            if let shown, collection == nil || saved != nil { editor(shown, saved) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("collection-editor")
        .background(Theme.layer.color)
        .presentationDetents([.fraction(0.88)])
        .presentationDragIndicator(.hidden) // the system draws it as a round pill
        .presentationBackground(Theme.layer.color)
        .presentationCornerRadius(0)
        .interactiveDismissDisabled(form != opened)
        // Removed, here or by someone else: there is nothing left to edit.
        .onChange(of: collection != nil && saved == nil && shown != nil, initial: true) { _, gone in
            if gone { onDone() }
        }
    }

    private func editor(_ shown: Snapshot, _ saved: SceneCollection?) -> some View {
        let followers = form.followers(shown)
        let more = form.more(in: shown).map { CollectionsLayout.look($0, in: shown) }
        let scenes = form.scenes.map { CollectionsLayout.look($0, in: shown) }
        return VStack(spacing: 0) {
            ScrollView {
                PanelBody {
                    PanelSection {
                        Choice(label: "Rooms it switches", options: CollectionsLayout.rooms(shown), values: Set(form.groups)) {
                            form.choose(rooms: $0, in: shown)
                        }
                        .accessibilityIdentifier("collection-rooms")
                        if !followers.isEmpty {
                            Choice(label: "Rooms that follow along", options: followers, values: Set(form.along)) {
                                form.along = $0
                            }
                            .accessibilityIdentifier("collection-along")
                        }
                        helper(CollectionsLayout.followsHelp)
                    }
                    PanelSection(heading: "Scenes, in the order they are gone through") {
                        if scenes.isEmpty {
                            helper("None yet. Add some from below.")
                        } else {
                            VStack(spacing: Theme.s01) {
                                ForEach(Array(scenes.enumerated()), id: \.element.id) { index, look in
                                    CollectionSceneRow(
                                        look: look, place: index + 1, isFirst: index == 0, isLast: index == scenes.count - 1,
                                        onMove: { form.move(index, by: $0) },
                                        onRemove: { form.scenes.removeAll { $0.id == look.id } })
                                }
                            }
                        }
                        if !more.isEmpty {
                            VStack(alignment: .leading, spacing: Theme.s03) {
                                FieldLabel(text: "Add")
                                LazyVGrid(
                                    columns: typeSize.isAccessibilitySize
                                        ? [GridItem(.flexible())] : [GridItem(.adaptive(minimum: 140), spacing: Theme.s01)],
                                    spacing: Theme.s01
                                ) {
                                    ForEach(more) { look in
                                        CollectionAddTile(look: look) { form.scenes.append(look.entry) }
                                    }
                                }
                            }
                        }
                        helper(CollectionsLayout.scenesHelp)
                    }
                    if let saved {
                        PanelSection {
                            ConfirmButton(
                                title: "Delete collection",
                                armedTitle: SheetLayout.alsoDeletes(shown.automations, [saved.id]), fill: true
                            ) {
                                Task { if await store.removeCollection(saved.id) { onDone() } }
                            }
                            .accessibilityIdentifier("delete-collection")
                        }
                    }
                }
                .padding(.horizontal, Theme.s05)
                .padding(.top, Theme.s03)
                .padding(.bottom, Theme.s07)
            }
            .scrollDismissesKeyboard(.interactively)
            .scrollIndicators(.hidden)
            // An error floats over the form, not over Save.
            .statusOverlays(store)
            Button(saved == nil ? "Add collection" : "Save changes") { save(saved) }
                .buttonStyle(.carbon(.primary, size: .large, fill: true))
                .disabled(!form.canSave || saving || !store.canSend)
                .accessibilityIdentifier("save-collection")
                .padding(Theme.s05)
                .background(Theme.layer.color)
                .overlay(alignment: .top) { Rectangle().fill(Theme.borderSubtle.color).frame(height: 1) }
        }
        .environment(\.tileGround, Theme.layer2)
    }

    private func helper(_ text: String) -> some View {
        Text(text)
            .type(.label01)
            .foregroundStyle(Theme.textSecondary.color)
    }

    private func save(_ saved: SceneCollection?) {
        saving = true
        Task {
            var done = false
            if let saved {
                done = await store.updateCollection(saved.id, form.body)
            } else {
                done = await store.addCollection(form.body)
            }
            saving = false
            if done { onDone() }
        }
    }
}

/// One of a collection's scenes on a line, filled flat with its colour: its place, its name, and the three ways to
/// move it earlier, later or out (`.collection-scene`).
private struct CollectionSceneRow: View {
    var look: CollectionSceneLook
    var place: Int
    var isFirst: Bool
    var isLast: Bool
    var onMove: (Int) -> Void
    var onRemove: () -> Void

    @Environment(\.tileGround) private var ground

    var body: some View {
        let ink = look.ink.flatMap(Color.init(hex:)) ?? Theme.textPrimary.color
        HStack(spacing: 0) {
            Text(String(place))
                .type(.label01)
                .monospacedDigit()
                .frame(width: Theme.s06, alignment: .leading)
            VStack(alignment: .leading, spacing: 0) {
                Text(look.name)
                    .type(.bodyCompact01)
                    .lineLimit(2)
                if let glow = look.glow, glow.parts.count > 1 { GlowBar(glow: glow, level: 100) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.trailing, Theme.s03)
            button(.arrowUp, "earlier", off: isFirst) { onMove(-1) }
            button(.arrowDown, "later", off: isLast) { onMove(1) }
            button(.close, "take out", off: false, action: onRemove)
        }
        .foregroundStyle(ink)
        .padding(.leading, Theme.s05)
        .frame(maxWidth: .infinity, minHeight: Theme.large, alignment: .leading)
        .background(look.solid.flatMap(Color.init(hex:)) ?? ground.color)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("collection-scene-\(look.name)")
    }

    private func button(_ icon: CarbonIcon.Name, _ does: String, off: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            CarbonIcon(name: icon, size: 16)
                .frame(width: Theme.touchTarget, height: Theme.touchTarget)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressedTileStyle(lit: look.solid != nil))
        .disabled(off)
        .opacity(off ? 0.3 : 1)
        .accessibilityLabel("\(look.name): \(does)")
    }
}

/// A scene that can be added, in its colour: a tap puts it at the end (`.collection-add`).
private struct CollectionAddTile: View {
    var look: CollectionSceneLook
    var onAdd: () -> Void

    @Environment(\.tileGround) private var ground

    var body: some View {
        Button(action: onAdd) {
            HStack(spacing: Theme.s03) {
                CarbonIcon(name: .add, size: 16)
                Text(look.name)
                    .type(.bodyCompact01)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .foregroundStyle(look.ink.flatMap(Color.init(hex:)) ?? Theme.textPrimary.color)
            .padding(.horizontal, Theme.s04)
            .frame(maxWidth: .infinity, minHeight: Theme.large, alignment: .leading)
            .background(look.solid.flatMap(Color.init(hex:)) ?? ground.color)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressedTileStyle(lit: look.solid != nil))
        .accessibilityLabel("Add \(look.name)")
        .accessibilityIdentifier("add-scene-\(look.name)")
    }
}
