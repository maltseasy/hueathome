import SwiftUI

/// The level a humidifier's mode takes: how much mist in Manual, the humidity to keep in Auto and
/// Sleep (`ModeLevel` in web/Humidifier.jsx).
struct ModeLevelControl: View {
    var level: HumidifierLayout.ModeLevel
    /// Spoken: "Humidifier mist".
    var subject: String
    var onSend: (Int) -> Void

    var body: some View {
        Level(
            label: level.label, hint: level.text, value: level.value, range: level.range,
            spokenName: level.key == "mist" ? "\(subject) mist" : "\(subject) humidity target", onSend: onSend)
    }
}

/// A humidifier's section: the room's humidity, the tank, its mode and that mode's level
/// (`HumidifierControls` in web/Humidifier.jsx). A change to one that is off switches it on too.
struct HumidifierBlock: View {
    let store: LiveStore
    var model: HumidifierModel

    var body: some View {
        PanelSection {
            VStack(alignment: .leading, spacing: Theme.s02) {
                Text("Humidity now")
                    .type(.label01)
                    .foregroundStyle(Theme.textSecondary.color)
                Text(model.humidity)
                    .type(.heading03)
                    .monospacedDigit()
                    .foregroundStyle(Theme.textPrimary.color)
            }
            .accessibilityElement(children: .combine)
            if model.tankEmpty {
                Notice(kind: .warning, title: HumidifierModel.tankTitle, text: HumidifierModel.tankDetail)
            }
            ContentSwitcher(options: HumidifierLayout.modes, value: model.mode) { mode in
                store.set(["mode": .string(mode)], on: model.ref)
            }
            ModeLevelControl(level: model.level, subject: model.subject) { value in
                store.set([model.level.key: .number(Double(value))], on: model.ref)
            }
        }
    }
}
