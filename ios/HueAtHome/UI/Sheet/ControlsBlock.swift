import SwiftUI

/// A control for each thing a light, a part of a lamp or a room can do (`Controls` in
/// web/LightSheet.jsx). A part has its own switch on a line, and its controls only while it is on.
struct ControlsBlock: View {
    let store: LiveStore
    var model: ControlsModel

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
    private var fill: Color { model.glow.solid.flatMap(Color.init(hex:)) ?? Theme.accent.color }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if let part = model.name {
                HStack {
                    Text(part)
                        .font(Theme.blockTitle)
                        .foregroundStyle(Theme.text.color)
                        .accessibilityAddTraits(.isHeader)
                    Spacer(minLength: 8)
                    PowerButton(name: part, isOn: model.isOn) { on in
                        store.set(["on": .bool(on)], on: model.ref)
                    }
                }
            }
            if model.name == nil || model.isOn { controls }
        }
        .releasing($pin)
    }

    @ViewBuilder private var controls: some View {
        if let field = model.brightness {
            level("Brightness", field, look: .fill(fill))
        }
        if model.picksMode {
            Picker("Light", selection: Binding(get: { pane }, set: { chosenPane = $0 })) {
                ForEach(Pane.allCases) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.segmented)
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
            Choice(label: "Effect", options: model.effects, value: model.effect) { effect in
                store.set(["effect": .string(effect)], on: model.ref)
            }
        }
        if let field = model.speed {
            level("Speed", field, look: .fill(fill))
        }
    }

    private func level(_ title: String, _ field: NumberField, look: TouchSlider.Look) -> some View {
        Level(
            label: title, hint: field.text.isEmpty ? nil : field.text, value: field.value, range: field.range,
            step: field.step, look: look, spokenName: "\(model.subject) \(title.lowercased())"
        ) { value in
            store.set([field.name: .number(Double(value))], on: model.ref)
        }
    }

    /// A colour picked: for the segments chosen, if any, and else for the light.
    private func pick(_ hex: String) {
        pin = hex
        if model.hasRing, !chosen.isEmpty {
            let painted = model.segments.enumerated().map { chosen.contains($0.offset) ? hex : $0.element }
            store.set(["segments": .array(painted.map(JSONValue.string))], on: model.ref)
        } else {
            store.set(["color": .string(hex)], on: model.ref)
        }
    }
}
