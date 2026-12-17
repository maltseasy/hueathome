import SwiftUI

/// The scene builder, in the sheet in place of what it shows: a name; a few words and colours from which the scene
/// writer makes a look for every light of the room, each as its light can show it; or the lights as they are
/// now. A tap on a light sets its look by hand: lit, off, or left as it is, and what it shows, seen on the light
/// as it is set. What the builder holds is tried on the lights, and kept once saved (`SceneBody` in
/// web/Scenes.jsx).
struct SceneBuilder: View {
    let store: LiveStore
    var subject: SceneSubject
    /// The way back to the room, after Save or Delete.
    var back: () -> Void

    @State private var draft: SceneDraft
    /// The scene as it opened: with anything changed since, a swipe does not throw the builder away.
    @State private var opened: SceneDraft
    /// Which request is on its way.
    @State private var busy: SceneBusy?
    /// The light whose look is being set by hand.
    @State private var editing: String?
    /// Shows each look set by hand on its light, a few a second at most.
    @State private var trial: SceneTrial

    init(store: LiveStore, subject: SceneSubject, back: @escaping () -> Void) {
        self.store = store
        self.subject = subject
        self.back = back
        let draft = subject.scene.map(SceneDraft.init) ?? SceneDraft()
        _draft = State(initialValue: draft)
        _opened = State(initialValue: draft)
        _trial = State(initialValue: SceneTrial { await store.tryScene($0) })
    }

    var body: some View {
        let shown = store.snapshot
        let writer = shown.flatMap { SceneLayout.writer(in: $0) }
        let all = shown.map { SceneLayout.settable(in: subject.group, of: $0) } ?? []
        let kept = draft.kept(among: all)
        let edited = all.first { $0.id == editing }
        ScrollViewReader { proxy in
            VStack(alignment: .leading, spacing: Theme.s07) {
                backButton
                PanelBody {
                    PanelSection {
                        CarbonTextField(label: "Name", text: $draft.name)
                            .autocorrectionDisabled()
                            .onChange(of: draft.name) { _, now in
                                let cut = NameField.limited(now)
                                if cut != now { draft.name = cut }
                            }
                            .accessibilityIdentifier("scene-name")
                    }
                    if let writer {
                        PanelSection(heading: "Describe it") { describe(writer) }
                    }
                    PanelSection(heading: "Lights") { lights(all, kept: kept.count, hasWriter: writer != nil) }
                    if let edited {
                        editor(edited, among: all).id("editor")
                    }
                    PanelSection { motion }
                    PanelSection { footer(kept) }
                }
            }
            .padding(.horizontal, Theme.s05)
            .padding(.top, Theme.s03)
            .padding(.bottom, Theme.s09)
            .environment(\.tileGround, Theme.layer2)
            .interactiveDismissDisabled(draft != opened)
            .onChange(of: editing) { _, now in
                guard now != nil else { return }
                withAnimation { proxy.scrollTo("editor", anchor: .center) }
            }
        }
    }

    // ---- the way back ----

    private var backButton: some View {
        Button(action: back) {
            HStack(spacing: Theme.s03) {
                CarbonIcon(name: .arrowLeft, size: 16)
                Text(subject.about)
            }
        }
        .buttonStyle(.carbon(.ghost, size: .small))
        .padding(.leading, -Theme.s05)
        .padding(.bottom, -Theme.s05)
        .accessibilityIdentifier("scene-back")
    }

    // ---- describe it ----

    @ViewBuilder private func describe(_ writer: Integration) -> some View {
        CarbonTextArea(
            label: "What should it look like?", text: $draft.about,
            prompt: "A slow sunset: warm and low by the sofa, the ceiling off", limit: SceneLayout.longestAbout
        )
        .accessibilityIdentifier("scene-about")
        ScenePalette(draft: $draft)
        if writer.status == "ok" {
            FlowLayout(spacing: Theme.s05) {
                Button("Write the scene") {
                    run(.write) {
                        if let looks = await store.writeScene(draft.wish(group: subject.group)) { draft.apply(looks) }
                    }
                }
                .buttonStyle(.carbon(.primary, icon: .magicWandFilled))
                .disabled(!draft.canWrite || busy != nil || !store.canSend)
                .accessibilityIdentifier("scene-write")
                waits(.write)
            }
        } else {
            Notice(kind: .info, text: SceneLayout.notSetUp(writer))
                .accessibilityIdentifier("scene-writer-notice")
        }
    }

    // ---- the lights ----

    @ViewBuilder private func lights(_ all: [Device], kept: Int, hasWriter: Bool) -> some View {
        Text(SceneLayout.lightsHelp(kept: kept, hasWriter: hasWriter))
            .type(.label01)
            .foregroundStyle(Theme.textSecondary.color)
        LazyVGrid(
            columns: [GridItem(.adaptive(minimum: Theme.tileMinWidth), spacing: Theme.s01, alignment: .top)],
            spacing: Theme.s01
        ) {
            ForEach(draft.looks(among: all)) { look in
                SceneLookTile(look: look, picked: editing == look.id) {
                    editing = editing == look.id ? nil : look.id
                }
            }
        }
        FlowLayout(spacing: Theme.s05) {
            Button("Take the lights as they are now") {
                run(.take) {
                    if let looks = await store.captureScene(of: subject.group) { draft.apply(looks) }
                }
            }
            .buttonStyle(.carbon(.tertiary))
            .disabled(busy != nil || !store.canSend)
            .accessibilityIdentifier("scene-take")
            Button("Try it on the lights") {
                let trial = draft.trial(of: draft.kept(among: all))
                run(.tryOut) { await store.tryScene(trial) }
            }
            .buttonStyle(.carbon(.tertiary))
            .disabled(kept == 0 || busy != nil || !store.canSend)
            .accessibilityIdentifier("scene-try")
            waits(.take)
            waits(.tryOut)
        }
    }

    /// What the scene does with the light tapped: lit, off or left as it is, and while lit that light's own
    /// controls, working on the look the builder holds.
    @ViewBuilder private func editor(_ light: Device, among all: [Device]) -> some View {
        let set = draft.look(of: light, among: all)
        let title = "\(SceneLayout.title(of: light, among: all)) in this scene"
        let place = SceneLayout.place(of: set)
        let lead = ContentSwitcher(
            options: ScenePlace.allCases.map { ChoiceOption(value: $0.rawValue, label: $0.label) }, value: place.rawValue
        ) { chosen in
            guard let next = ScenePlace(rawValue: chosen) else { return }
            show(draft.place(next, of: light, among: all), on: light)
        }
        // The group has the name, and each of its buttons keeps its own words.
        .accessibilityElement(children: .contain)
        .accessibilityLabel(title)
        .accessibilityIdentifier("scene-place")
        if let set, place == .lit {
            let model = SheetLayout.controls(for: SceneLayout.target(light, set: set), name: title)
            ControlsBlock(
                store: store, model: model,
                send: { change in show(draft.relook(light, change, among: all), on: light) },
                lead: AnyView(lead)
            )
            .id(light.id)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("scene-light-controls")
        } else {
            PanelSection(heading: title) { lead }
        }
    }

    /// Shows what was just set on its light, if it was set to anything.
    private func show(_ trial: JSONValue?, on light: Device) {
        guard let trial else { return }
        self.trial.push(trial, for: light.id)
    }

    // ---- how it moves ----

    @ViewBuilder private var motion: some View {
        Level(
            label: "Scene brightness", hint: "\(draft.brightness)%", value: draft.brightness, range: 1...100,
            spokenName: "Scene brightness"
        ) { draft.brightness = $0 }
        CarbonToggle(label: "Move the colours from light to light", isOn: draft.moves, words: (off: "Still", on: "Moving")) {
            draft.move($0)
        }
        .accessibilityIdentifier("scene-moves")
        if let speed = draft.speed {
            Level(
                label: "Speed", hint: SceneLayout.speedWord(speed), value: speed, range: 0...100, spokenName: "Speed"
            ) { draft.speed = $0 }
        }
    }

    // ---- save and delete ----

    @ViewBuilder private func footer(_ kept: [LightScene.Light]) -> some View {
        FlowLayout(spacing: Theme.s05) {
            Button("Save") {
                let body = draft.body(group: subject.group, kept: kept)
                run(.save) { if await store.saveScene(body, id: subject.scene?.id) { back() } }
            }
            .buttonStyle(.carbon(.primary))
            .disabled(!draft.canSave(kept: kept.count) || busy != nil || !store.canSend)
            .accessibilityIdentifier("scene-save")
            waits(.save)
            if let help = draft.saveHelp(kept: kept.count) {
                Text(help)
                    .type(.label01)
                    .foregroundStyle(Theme.textSecondary.color)
            }
        }
        if let scene = subject.scene {
            ConfirmButton(title: "Delete scene") {
                Task { if await store.removeScene(scene.id) { back() } }
            }
            .disabled(!store.canSend)
            .accessibilityIdentifier("scene-delete")
        }
    }

    // ---- one request at a time ----

    private func run(_ what: SceneBusy, _ request: @escaping () async -> Void) {
        guard busy == nil else { return }
        busy = what
        Task {
            await request()
            busy = nil
        }
    }

    /// What is being waited for, beside the button that asked: Carbon's inline loading.
    @ViewBuilder private func waits(_ what: SceneBusy) -> some View {
        if busy == what {
            HStack(spacing: Theme.s03) {
                ProgressView().controlSize(.small)
                Text(what.words)
                    .type(.bodyCompact01)
                    .foregroundStyle(Theme.textSecondary.color)
            }
            .accessibilityElement(children: .combine)
        }
    }
}

/// A light a scene may set, as a tile: in the colours the scene gives it, pale while the scene leaves it as it is.
/// A tap sets it by hand (`.scene-looks .home-tile`).
struct SceneLookTile: View {
    var look: SceneLook
    var picked: Bool
    var onTap: () -> Void

    @Environment(\.tileGround) private var ground

    var body: some View {
        let glow = look.glow
        let ink =
            glow.isLit ? (glow.inkIsDark ? Theme.darkInk : Color.white)
            : look.place == .left ? Theme.textSecondary.color : Theme.textPrimary.color
        Button(action: onTap) {
            ZStack(alignment: .topLeading) {
                GlowGround(glow: glow, ground: ground)
                TileWords(name: look.name, about: look.about, ink: ink, lit: glow.isLit)
                    .padding(Theme.s05)
                if picked {
                    Rectangle().strokeBorder(Theme.borderInteractive.color, lineWidth: 2)
                        .allowsHitTesting(false).accessibilityHidden(true)
                }
            }
            .frame(maxWidth: .infinity, minHeight: Theme.tileHeight / 1.8, alignment: .topLeading)
            .clipShape(Rectangle())
            .contentShape(Rectangle())
        }
        .buttonStyle(PressedTileStyle())
        .accessibilityLabel("\(look.name), \(look.about)")
        .accessibilityAddTraits(picked ? .isSelected : [])
        .accessibilityHint(picked ? "Closes its controls" : "Sets what the scene does with it")
        .accessibilityIdentifier("look-\(look.name)")
    }
}

/// The colours a scene is to be made of: up to five, each changed in the colour field once tapped (`Palette`).
private struct ScenePalette: View {
    @Binding var draft: SceneDraft
    /// The colour being changed.
    @State private var at: Int?

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.s03) {
            Text("Colours")
                .type(.label01)
                .foregroundStyle(Theme.textSecondary.color)
            Text("Up to five. With none, they are chosen to suit what you wrote.")
                .type(.label01)
                .foregroundStyle(Theme.textSecondary.color)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: Theme.hit, maximum: 64), spacing: Theme.s03)], spacing: Theme.s03) {
                ForEach(Array(draft.colors.enumerated()), id: \.offset) { index, hex in
                    Button {
                        at = at == index ? nil : index
                    } label: {
                        Rectangle()
                            .fill(Color(hex: hex) ?? .clear)
                            .overlay(Rectangle().strokeBorder(Theme.borderSubtle.color))
                            .overlay {
                                if at == index {
                                    Rectangle().strokeBorder(Theme.borderInverse.color, lineWidth: 2).padding(-4)
                                }
                            }
                            .frame(height: Theme.medium)
                            .padding(.vertical, 2)
                            .frame(minHeight: Theme.hit)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Colour \(index + 1)")
                    .accessibilityAddTraits(at == index ? .isSelected : [])
                    .accessibilityIdentifier("scene-colour-\(index + 1)")
                }
                if draft.colors.count < SceneLayout.mostColors {
                    Button {
                        at = draft.addColor()
                    } label: {
                        CarbonIcon(name: .add)
                            .foregroundStyle(Theme.iconPrimary.color)
                            .frame(maxWidth: .infinity, minHeight: Theme.medium)
                            .overlay(Rectangle().strokeBorder(Theme.borderStrong.color))
                            .padding(.vertical, 2)
                            .frame(minHeight: Theme.hit)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Add a colour")
                    .accessibilityIdentifier("scene-add-colour")
                }
            }
            if let index = at, draft.colors.indices.contains(index) {
                ColorField(subject: "Colour \(index + 1)", color: draft.colors[index]) { hex in
                    draft.setColor(hex, at: index)
                }
                .padding(.top, Theme.s03)
                Button("Remove this colour") {
                    draft.removeColor(at: index)
                    at = nil
                }
                .buttonStyle(.carbon(.ghost, size: .small))
                .padding(.leading, -Theme.s05)
                .accessibilityIdentifier("scene-remove-colour")
            }
        }
    }
}
