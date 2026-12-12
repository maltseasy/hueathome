import SwiftUI

/// A new automation, every choice in view: when, on or off, which lights, how bright, how slowly.
/// (`Form` in web/Automations.jsx.)
struct NewAutomationSheet: View {
    let store: LiveStore
    var snapshot: Snapshot
    var onDone: () -> Void

    @State private var form = AutomationForm()
    @State private var saving = false

    var body: some View {
        let places = AutomationForm.places(snapshot)
        let lights = AutomationForm.lights(snapshot)
        VStack(spacing: 0) {
            HStack {
                Text("New automation")
                    .font(.title2.weight(.bold))
                    .foregroundStyle(Theme.text.color)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Button {
                    onDone()
                } label: {
                    Image(systemName: "xmark")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(Theme.dimmed.color)
                        .frame(width: Theme.touchTarget, height: Theme.touchTarget)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Close")
            }
            .padding(.leading, 18)
            .padding(.trailing, 6)
            .padding(.top, 22)
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Picker("When", selection: $form.timer) {
                        Text("At a time").tag(false)
                        Text("Timer").tag(true)
                    }
                    .pickerStyle(.segmented)
                    if form.timer {
                        Choice(
                            options: AutomationsLayout.timers.map {
                                ChoiceOption(value: String($0), label: AutomationsLayout.span(minutes: Double($0)))
                            },
                            value: String(form.minutes)
                        ) { form.minutes = Int($0) ?? form.minutes }
                    } else {
                        TimeWheel(label: "Time", time: form.time, delay: .zero) { form.time = $0 }
                        Choice(
                            options: AutomationsLayout.days.map { ChoiceOption(value: $0, label: Words.capitalised($0)) },
                            values: form.days
                        ) { form.days = Set($0) }
                    }
                    Picker("What", selection: $form.on) {
                        Text("Switch on").tag(true)
                        Text("Switch off").tag(false)
                    }
                    .pickerStyle(.segmented)
                    Choice(
                        label: "Which lights", options: places.map { ChoiceOption(value: $0.value, label: $0.label) },
                        value: form.target
                    ) { form.target = $0 }
                    Choice(
                        label: "Or one light", options: lights.map { ChoiceOption(value: $0.value, label: $0.label) },
                        value: form.target
                    ) { form.target = $0 }
                    if form.on {
                        Level(
                            label: "Brightness", hint: "\(form.brightness)%", value: form.brightness, range: 1...100,
                            spokenName: "Brightness"
                        ) { form.brightness = $0 }
                    }
                    Choice(
                        label: "Fade",
                        options: AutomationsLayout.fades.map { ChoiceOption(value: String($0), label: AutomationsLayout.fadeLabel($0)) },
                        value: String(form.fade)
                    ) { form.fade = Int($0) ?? 0 }
                    VStack(alignment: .leading, spacing: 6) {
                        FieldLabel(text: "Name")
                            .accessibilityHidden(true)
                        TextField(
                            "Name", text: $form.name,
                            prompt: Text(form.suggestedName(places + lights) ?? "").foregroundStyle(Theme.dimmed.color)
                        )
                        .textFieldStyle(PageFieldStyle())
                        .autocorrectionDisabled()
                        .onChange(of: form.name) { _, now in
                            let kept = NameField.limited(now)
                            if kept != now { form.name = kept }
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 12)
                .padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.interactively)
            .scrollIndicators(.hidden)
            // An error floats over the form, not over Save.
            .statusOverlays(store)
            // Under the form, not at the end of it: the form is some screens long.
            Button("Save", action: save)
                .buttonStyle(PageButtonStyle(prominent: true))
                .disabled(!form.canSave(places + lights) || saving)
                .accessibilityIdentifier("save-automation")
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
        }
        // A block's colour, as the page's modal has: the chips that are not chosen are made for it.
        .background(Theme.block.color)
        .presentationDetents([.fraction(0.88)])
        .presentationDragIndicator(.visible)
        .presentationBackground(Theme.block.color)
        .presentationCornerRadius(Theme.sheetRadius)
    }

    private func save() {
        guard let body = form.body(AutomationForm.places(snapshot) + AutomationForm.lights(snapshot)) else { return }
        saving = true
        Task {
            if await store.addAutomation(body) { onDone() }
            saving = false
        }
    }
}
