import SwiftUI

/// A control for each thing a light, a part of a lamp or a room can do (`Controls` in web/LightSheet.jsx): its
/// power, and while it is on its brightness, white or colour, effect and speed. A part, or a sensor's night
/// light, is a section of its own under its name, with its controls only while it is on.
struct ControlsBlock: View {
    let store: LiveStore
    var model: ControlsModel
    /// Where a change goes when it is not the light's own state: the scene builder sets the look it holds. Nil
    /// sends it to the light (`store.set`).
    var send: ((Change) -> Void)?
    /// In place of the power switch, which a look in a scene has none of: lit, off or left as it is.
    var lead: AnyView?

    private enum Pane: String, CaseIterable, Identifiable {
        case white = "White", colour = "Colour"
        var id: String { rawValue }
    }

    /// The pane the person chose; until then it follows what the light shows.
    @State private var chosenPane: Pane?
    /// The colour just picked, held for a moment so the pin stays under the finger.
    @State private var pin: String?
    /// The segments a colour goes to; none means all of it.
    @State private var chosen: Set<Int> = []

    private var pane: Pane { chosenPane ?? (model.opensOnWhite ? .white : .colour) }

    var body: some View {
        PanelSection(heading: model.name) {
            if let lead {
                lead
            } else if model.showsPower {
                CarbonToggle(label: "Power", isOn: model.isOn) { on in
                    go(["on": .bool(on)])
                }
                .accessibilityLabel(model.name.map { "\($0) power" } ?? "Power")
                .accessibilityIdentifier("sheet-power" + (model.name.map { "-" + $0 } ?? ""))
            }
            if model.name == nil || model.isOn { controls }
        }
        .releasing($pin)
    }

    @ViewBuilder private var controls: some View {
        if let field = model.brightness {
            level("Brightness", field, look: .fill)
        }
        // A room's scenes, and the whole home's: one tap each, before the whites and colours set by hand.
        if let group = model.scenes {
            ScenesBlock(store: store, group: group, add: true)
                .environment(\.tileGround, Theme.layer2)
        }
        if model.warmth != nil {
            // Two to a line: "Concentrate" breaks in three columns.
            Choice(
                label: "Preset", wide: true,
                options: SheetLayout.presets.map { ChoiceOption(value: $0.name, label: $0.name) },
                value: model.preset, onPick: choosePreset)
        }
        if model.picksMode {
            ContentSwitcher(
                options: Pane.allCases.map { ChoiceOption(value: $0.rawValue, label: $0.rawValue) }, value: pane.rawValue
            ) {
                chosenPane = Pane(rawValue: $0)
            }
        }
        if let field = model.warmth, pane == .white {
            level("Warmth", field, look: .warmth)
        }
        if model.canColor, pane == .colour {
            ColorField(subject: model.subject, color: pin ?? model.color, onPick: pick)
        }
        if model.hasRing, pane == .colour {
            SegmentRing(colors: model.segments, chosen: chosen) { index in
                if chosen.contains(index) { chosen.remove(index) } else { chosen.insert(index) }
            }
        }
        if !model.effects.isEmpty {
            Choice(label: "Effect", wide: true, options: model.effects, value: model.effect) { effect in
                go(["effect": .string(effect)])
            }
        }
        if let field = model.speed {
            level("Speed", field, look: .fill)
        }
    }

    private func level(_ title: String, _ field: NumberField, look: TouchSlider.Look) -> some View {
        Level(
            label: title, hint: field.text.isEmpty ? nil : field.text, value: field.value, range: field.range,
            step: field.step, look: look, spokenName: "\(model.subject) \(title.lowercased())"
        ) { value in
            go([field.name: .number(Double(value))])
        }
    }

    /// A preset is a white and how bright, in one request; the white pane shows what it set.
    private func choosePreset(_ name: String) {
        guard let preset = SheetLayout.presets.first(where: { $0.name == name }) else { return }
        chosenPane = .white
        go(["kelvin": .number(Double(preset.kelvin)), "brightness": .number(Double(preset.brightness))])
    }

    private func go(_ change: Change) {
        if let send { send(change) } else { store.set(change, on: model.ref) }
    }

    /// A colour picked: for the segments chosen, if any, and else for the light.
    private func pick(_ hex: String) {
        // While nothing can be sent the pin stays where it is: it would move and move back.
        guard store.canSend else { return }
        pin = hex
        if model.hasRing, !chosen.isEmpty {
            let painted = model.segments.enumerated().map { chosen.contains($0.offset) ? hex : $0.element }
            go(["segments": .array(painted.map(JSONValue.string))])
        } else {
            go(["color": .string(hex)])
        }
    }
}
