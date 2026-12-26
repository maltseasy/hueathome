import SwiftUI

/// A new automation or a saved one, every choice in view, with Save (and Delete) always at hand
/// (`Editor` and `Automations` in web/Automations.jsx). One the form cannot show whole (made through the API,
/// or one that shows a saved scene or keeps the lights in one) can only be read and deleted.
struct AutomationSheet: View {
    let store: LiveStore
    /// The saved automation's id; nil for a new one.
    var automation: String?
    /// For a new one that runs as the phone leaves or arrives.
    var location: Crossing?
    /// For a new one that runs at a press of a button.
    var press: ButtonPress?
    var onDone: () -> Void

    @State private var form: AutomationForm
    /// The form as it opened: with anything changed since, a swipe does not throw the sheet away.
    @State private var opened: AutomationForm
    @State private var saving = false

    init(
        store: LiveStore, automation: String?, location: Crossing? = nil, press: ButtonPress? = nil,
        onDone: @escaping () -> Void
    ) {
        self.store = store
        self.automation = automation
        self.location = location
        self.press = press
        self.onDone = onDone
        let shown = store.shown
        let saved = automation.flatMap { id in shown?.automations.first { $0.id == id } }
        let places = shown.map(AutomationForm.everywhere) ?? []
        let form =
            saved.map { AutomationForm($0, places: places) } ?? location.map(AutomationForm.init(location:))
            ?? press.map { AutomationForm(press: $0, in: shown) } ?? AutomationForm()
        _form = State(initialValue: form)
        _opened = State(initialValue: form)
    }

    var body: some View {
        let shown = store.shown
        let saved = automation.flatMap { id in shown?.automations.first { $0.id == id } }
        VStack(spacing: 0) {
            header(saved, shown)
            if let shown {
                if let saved, !AutomationsLayout.isSimple(saved) {
                    api(saved, shown)
                } else if automation == nil || saved != nil {
                    editor(shown, saved)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("automation-editor")
        .background(Theme.layer.color)
        .presentationDetents([.fraction(0.88)])
        .presentationDragIndicator(.hidden) // the system draws it as a round pill
        .presentationBackground(Theme.layer.color)
        .presentationCornerRadius(0)
        .interactiveDismissDisabled(form != opened)
        // Removed, here or by someone else: there is nothing left to edit.
        .onChange(of: automation != nil && saved == nil && shown != nil, initial: true) { _, gone in
            if gone { onDone() }
        }
    }

    /// The name (the one typed, else what the automation does) with the pencil that changes it, and the way to close
    /// at the right: Carbon's side panel head. The form keeps a new name until Save; one made through the API, which
    /// the form cannot show, is renamed at once.
    private func header(_ saved: Automation?, _ shown: Snapshot?) -> some View {
        let places = shown.map(AutomationForm.everywhere) ?? []
        let typed = form.name.trimmingCharacters(in: .whitespacesAndNewlines)
        let named = [typed, form.suggestedName(places), location.map(LeavingArrivingLayout.name)].compactMap { $0 }.first { !$0.isEmpty }
        let made = saved.flatMap { AutomationsLayout.isSimple($0) ? nil : $0 }
        return SheetHeader(
            title: made?.name ?? named ?? "New automation",
            onRename: { name in
                if let made { return await store.updateAutomation(made.id, .object(["name": .string(name)])) }
                form.name = name
                return true
            },
            ready: store.canSend, closeIdentifier: "close-automation", onClose: onDone)
    }

    // ---- more than the form can show ----

    private func api(_ saved: Automation, _ shown: Snapshot) -> some View {
        ScrollView {
            PanelBody {
                PanelSection {
                    Text(AutomationsLayout.steps(saved).map { AutomationsLayout.doesText($0, in: shown) }.joined(separator: "; "))
                        .type(.body01)
                        .foregroundStyle(Theme.textPrimary.color)
                    Text(AutomationsLayout.readOnlyHelp(saved))
                        .type(.label01)
                        .foregroundStyle(Theme.textSecondary.color)
                }
                PanelSection {
                    ConfirmButton(title: "Delete", fill: true) {
                        Task { if await store.removeAutomation(saved.id) { onDone() } }
                    }
                    .accessibilityIdentifier("delete-automation")
                }
            }
            .padding(.horizontal, Theme.s05)
            .padding(.top, Theme.s03)
        }
        .scrollIndicators(.hidden)
    }

    // ---- the form ----

    private func editor(_ shown: Snapshot, _ saved: Automation?) -> some View {
        let places = AutomationForm.places(shown)
        let lights = AutomationForm.lights(shown)
        let humidifiers = AutomationForm.humidifiers(shown)
        let collections = AutomationForm.collections(shown, pressed: form.trigger != nil)
        let all = AutomationForm.everywhere(shown)
        let humid = form.isHumidifier(all)
        return VStack(spacing: 0) {
            ScrollView {
                PanelBody {
                    PanelSection {
                        if let trigger = form.trigger {
                            fixed(trigger, in: shown)
                        } else if let kind = form.location {
                            fixed(kind)
                        } else {
                            ContentSwitcher(
                                options: [
                                    ChoiceOption(value: "time", label: "At a time"), ChoiceOption(value: "timer", label: "Timer"),
                                ],
                                value: form.timer ? "timer" : "time"
                            ) { form.timer = $0 == "timer" }
                            when(saved)
                        }
                    }
                    PanelSection {
                        ways(among: all)
                        if form.moves != 0 {
                            Level(
                                label: "How much", hint: "\(form.by)% each time", value: form.by, range: 1...50,
                                spokenName: "How much"
                            ) { form.by = $0 }
                        }
                        if let help = AutomationsLayout.ownHelp(form.way) {
                            Text(help)
                                .type(.label01)
                                .foregroundStyle(Theme.textSecondary.color)
                        }
                        choice("Rooms", places, wide: false)
                        if !collections.isEmpty {
                            choice("Or a scene collection", collections, wide: false)
                                .accessibilityIdentifier("automation-collections")
                        }
                        choice("Or one light", lights, wide: true)
                        if !humidifiers.isEmpty && form.moves == 0 { choice("Or a humidifier", humidifiers, wide: true) }
                        if form.switchesOn && humid { humidifier }
                        if form.switchesOn && !humid {
                            ContentSwitcher(
                                options: [
                                    ChoiceOption(value: "keep", label: "Keep brightness"),
                                    ChoiceOption(value: "set", label: "Set brightness"),
                                ],
                                value: form.brightness == nil ? "keep" : "set"
                            ) { form.brightness = $0 == "keep" ? nil : 100 }
                            if let brightness = form.brightness {
                                Level(
                                    label: "Brightness", hint: "\(brightness)%", value: brightness, range: 1...100,
                                    spokenName: "Brightness"
                                ) { form.brightness = $0 }
                            }
                            Choice(
                                label: "Colours",
                                options: AutomationForm.Look.allCases.map { ChoiceOption(value: $0.rawValue, label: $0.label) },
                                value: form.look.rawValue
                            ) { form.choose(AutomationForm.Look(rawValue: $0) ?? .keep) }
                            .accessibilityIdentifier("automation-colours")
                            if form.scene {
                                Text(AutomationsLayout.randomSceneHelp)
                                    .type(.label01)
                                    .foregroundStyle(Theme.textSecondary.color)
                            }
                            if form.white(all) { PresetRow(chosen: form.preset) { form.choose(preset: $0) } }
                        }
                        if !humid && form.moves == 0 && form.own == nil {
                            Choice(
                                label: "Fade",
                                options: AutomationsLayout.fades.map {
                                    ChoiceOption(value: String($0), label: AutomationsLayout.fadeLabel($0))
                                },
                                value: AutomationsLayout.fades.first { $0 * 60_000 == form.fadeMs }.map(String.init)
                            ) { form.fadeMs = (Int($0) ?? 0) * 60_000 }
                        }
                    }
                    if let saved {
                        PanelSection {
                            ConfirmButton(title: "Delete", fill: true) {
                                Task { if await store.removeAutomation(saved.id) { onDone() } }
                            }
                            .accessibilityIdentifier("delete-automation")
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
            footer(all, saved)
        }
    }

    /// What it does with what it reaches: tiles for a press or a scene collection, where a switch of two or three
    /// would cut them short.
    @ViewBuilder private func ways(among places: [AutomationForm.Place]) -> some View {
        let chosen = form.ways
        let options = chosen.map { ChoiceOption(value: $0.rawValue, label: $0.label) }
        if chosen.count > 3 {
            Choice(label: "What it does", options: options, value: form.way.rawValue) {
                form.choose(AutomationForm.Way(rawValue: $0) ?? .on, among: places)
            }
            .accessibilityIdentifier("automation-ways")
        } else {
            ContentSwitcher(options: options, value: form.way.rawValue) {
                form.choose(AutomationForm.Way(rawValue: $0) ?? .on, among: places)
            }
        }
    }

    /// At a press of a button: that is what it is, and cannot be changed here.
    private func fixed(_ trigger: ButtonPress, in shown: Snapshot) -> some View {
        VStack(alignment: .leading, spacing: Theme.s03) {
            FieldLabel(text: "When it runs")
            Text("\(shown.devices.first { $0.id == trigger.button }?.name ?? "A removed button") · \(Words.pressed(trigger.press, by: shown.devices.first { $0.id == trigger.button }))")
                .type(.body01)
                .foregroundStyle(Theme.textPrimary.color)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("press-trigger")
    }

    /// When the phone leaves or arrives: that is what it is, and cannot be changed here.
    private func fixed(_ kind: Crossing) -> some View {
        VStack(alignment: .leading, spacing: Theme.s03) {
            FieldLabel(text: "When it runs")
            Text(LeavingArrivingLayout.name(kind))
                .type(.body01)
                .foregroundStyle(Theme.textPrimary.color)
            Text(
                "Runs when this app says you \(kind == .leave ? "have left home" : "are back home"). Home is the place saved in this app."
            )
            .type(.label01)
            .foregroundStyle(Theme.textSecondary.color)
        }
    }

    /// At a time: its time and days. Timer: how long, or for a saved one the time it rings at.
    @ViewBuilder private func when(_ saved: Automation?) -> some View {
        if form.timer {
            Choice(
                label: form.passed() ? "Time passed. Ring in"
                    : form.kept ? "Rings at \(AutomationsLayout.whenNext(form.rings ?? "")), or in" : "In",
                options: AutomationsLayout.timers.map {
                    ChoiceOption(value: String($0), label: AutomationsLayout.timerLabel($0))
                },
                value: form.minutes.map(String.init)
            ) { form.minutes = Int($0) }
        } else {
            TimeWheel(label: "Time", time: form.time, delay: .zero) { form.time = $0 }
            Choice(
                label: "Days", hint: AutomationsLayout.daysText(AutomationsLayout.days.filter(form.days.contains)),
                options: AutomationsLayout.days.map { ChoiceOption(value: $0, label: Words.capitalised($0)) },
                values: form.days
            ) { form.days = Set($0) }
        }
    }

    private func choice(_ label: String, _ places: [AutomationForm.Place], wide: Bool) -> some View {
        Choice(
            label: label, wide: wide, options: places.map { ChoiceOption(value: $0.value, label: $0.label) }, value: form.target
        ) { form.aim($0) }
    }

    /// A humidifier's mode, and the level that mode takes.
    @ViewBuilder private var humidifier: some View {
        ContentSwitcher(options: Humidifier.modes, value: form.mode) { form.mode = $0 }
        ModeLevelControl(
            level: Humidifier.level(mode: form.mode, mist: form.mist, targetHumidity: form.targetHumidity),
            subject: "Humidifier"
        ) { value in
            if form.mode == "manual" { form.mist = value } else { form.targetHumidity = value }
        }
    }

    /// Under the form, not at the end of it: the form is some screens long.
    private func footer(_ all: [AutomationForm.Place], _ saved: Automation?) -> some View {
        Button(saved == nil ? "Add automation" : "Save changes") { save(all, saved) }
            .buttonStyle(.carbon(.primary, size: .large, fill: true))
            .disabled(!form.canSave(all) || saving || !store.canSend)
            .accessibilityIdentifier("save-automation")
            .padding(Theme.s05)
            .background(Theme.layer.color)
            .overlay(alignment: .top) { Rectangle().fill(Theme.borderSubtle.color).frame(height: 1) }
    }

    private func save(_ all: [AutomationForm.Place], _ saved: Automation?) {
        guard let body = form.body(all) else { return }
        saving = true
        Task {
            var done = false
            if let saved {
                done = await store.updateAutomation(saved.id, body)
            } else {
                done = await store.addAutomation(body)
            }
            saving = false
            if done { onDone() }
        }
    }
}
