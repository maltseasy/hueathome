import SwiftUI

/// A new automation or a saved one, every choice in view, with Save (and Delete) always at hand
/// (`Editor` and `Automations` in web/Automations.jsx). One the form cannot show whole, made through the
/// API, can only be read and deleted.
struct AutomationSheet: View {
    let store: LiveStore
    /// The saved automation's id; nil for a new one.
    var automation: String?
    /// For a new one that runs as the phone leaves or arrives.
    var location: Crossing?
    var onDone: () -> Void

    @State private var form: AutomationForm
    /// The form as it opened: with anything changed since, a swipe does not throw the sheet away.
    @State private var opened: AutomationForm
    @State private var saving = false

    init(store: LiveStore, automation: String?, location: Crossing? = nil, onDone: @escaping () -> Void) {
        self.store = store
        self.automation = automation
        self.location = location
        self.onDone = onDone
        let shown = store.shown
        let saved = automation.flatMap { id in shown?.automations.first { $0.id == id } }
        let places = shown.map { AutomationForm.places($0) + AutomationForm.lights($0) + AutomationForm.humidifiers($0) } ?? []
        let form = saved.map { AutomationForm($0, places: places) } ?? location.map(AutomationForm.init(location:)) ?? AutomationForm()
        _form = State(initialValue: form)
        _opened = State(initialValue: form)
    }

    var body: some View {
        let shown = store.shown
        let saved = automation.flatMap { id in shown?.automations.first { $0.id == id } }
        VStack(spacing: 0) {
            header(saved)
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

    /// The name, and the way to close it at the right: Carbon's side panel head.
    private func header(_ saved: Automation?) -> some View {
        HStack(alignment: .top, spacing: Theme.s03) {
            Text(saved?.name ?? location.map(LeavingArrivingLayout.name) ?? "New automation")
                .type(.heading03)
                .foregroundStyle(Theme.textPrimary.color)
                .lineLimit(2)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            Button {
                onDone()
            } label: {
                CarbonIcon(name: .close)
                    .foregroundStyle(Theme.iconPrimary.color)
                    .frame(width: Theme.touchTarget, height: Theme.touchTarget)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close")
            .accessibilityIdentifier("close-automation")
        }
        .padding(EdgeInsets(top: Theme.s06, leading: Theme.s05, bottom: Theme.s05, trailing: Theme.s02))
    }

    // ---- made through the API ----

    private func api(_ saved: Automation, _ shown: Snapshot) -> some View {
        ScrollView {
            PanelBody {
                PanelSection {
                    Text(AutomationsLayout.steps(saved).map { AutomationsLayout.doesText($0, in: shown) }.joined(separator: "; "))
                        .type(.body01)
                        .foregroundStyle(Theme.textPrimary.color)
                    Text("Made through the API, with more than this page can change. It can be paused or deleted here.")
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
        let all = places + lights + humidifiers
        let humid = form.isHumidifier(all)
        return VStack(spacing: 0) {
            ScrollView {
                PanelBody {
                    PanelSection {
                        if let kind = form.location {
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
                        ContentSwitcher(
                            options: [ChoiceOption(value: "on", label: "Switch on"), ChoiceOption(value: "off", label: "Switch off")],
                            value: form.on ? "on" : "off"
                        ) { form.on = $0 == "on" }
                        choice("Rooms", places, wide: false)
                        choice("Or one light", lights, wide: true)
                        if !humidifiers.isEmpty { choice("Or a humidifier", humidifiers, wide: true) }
                        if form.on && humid { humidifier }
                        if form.on && !humid {
                            Level(
                                label: "Brightness", hint: "\(form.brightness)%", value: form.brightness, range: 1...100,
                                spokenName: "Brightness"
                            ) { form.brightness = $0 }
                        }
                        if !humid {
                            Choice(
                                label: "Fade",
                                options: AutomationsLayout.fades.map {
                                    ChoiceOption(value: String($0), label: AutomationsLayout.fadeLabel($0))
                                },
                                value: AutomationsLayout.fades.first { $0 * 60_000 == form.fadeMs }.map(String.init)
                            ) { form.fadeMs = (Int($0) ?? 0) * 60_000 }
                        }
                    }
                    PanelSection {
                        CarbonTextField(label: "Name", text: $form.name, prompt: form.suggestedName(all) ?? "")
                            .autocorrectionDisabled()
                            .onChange(of: form.name) { _, now in
                                let kept = NameField.limited(now)
                                if kept != now { form.name = kept }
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
        ) { form.target = $0 }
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
