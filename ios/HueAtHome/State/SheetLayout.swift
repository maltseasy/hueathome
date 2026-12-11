import Foundation

/// A slider in the sheet: brightness, temperature, or any other number a device takes.
struct NumberField: Equatable {
    /// The capability's name, which is also the key a change is sent under.
    var name: String
    var label: String
    /// Nil while the device shows something else (a temperature while a colour shows).
    var value: Int?
    var range: ClosedRange<Int>
    var step: Int
    var unit: String?
    /// The device cannot report this value: the caption "As last set here" goes under it.
    var assumed: Bool

    /// "40%", "3000 K", "5", or nothing while there is no value.
    var valueText: String {
        guard let value else { return "" }
        guard let unit else { return "\(value)" }
        return unit == "%" ? "\(value)%" : "\(value) \(unit)"
    }
}

/// A choice in the sheet, such as an effect.
struct ChoiceField: Equatable {
    var name: String
    var label: String
    var value: String?
    var options: [String]
    var assumed: Bool
}

/// A switch in the sheet for a capability that is on or off.
struct SwitchField: Equatable {
    var name: String
    var label: String
    var value: Bool
    var assumed: Bool
}

/// A control built from a descriptor's type alone, for capabilities with no screen of their own.
enum GenericControl: Equatable, Identifiable {
    case number(NumberField)
    case choice(ChoiceField)
    case toggle(SwitchField)

    var id: String {
        switch self {
        case .number(let field): field.name
        case .choice(let field): field.name
        case .toggle(let field): field.name
        }
    }
}

/// One light of a room in the "Lights to change" row.
struct MemberChip: Identifiable, Equatable {
    let id: String
    var name: String
    /// The dot before the name; none when the light reports no colour.
    var color: String?
    var lit: Bool
}

/// Everything the sheet shows for a light, a room, a zone or every light.
struct SheetModel: Equatable {
    var title: String
    /// What the controls show and send to: the target itself, or the member picked from the chips.
    var ref: TargetRef
    /// Whose controls these are, for speaking them: "Reading light brightness" once that light
    /// is picked from the Bedroom's chips, though the sheet is still titled "Bedroom".
    var editedName: String
    /// False while what is edited cannot be reached: its controls then do nothing.
    var enabled: Bool
    /// "All" is implied; empty unless the sheet is a room's or a zone's.
    var chips: [MemberChip]
    var brightness: NumberField?
    /// The colour the wheel's handle sits on, when a colour can be set.
    var canSetColor: Bool
    var color: String?
    var colorAssumed: Bool
    /// The Temperature slider, when a white can be set.
    var white: NumberField?
    /// Which pane shows first: White when the light shows a white, or can show nothing else.
    var opensOnWhite: Bool
    var others: [GenericControl]
}

/// What the sheet shows, following the page's light sheet (public/js/light-sheet.js,
/// color-panel.js, controls.js) for the controls this app draws itself.
enum SheetLayout {
    /// Capabilities with their own control here, or left to the web page (gradients, loops).
    static let notGeneric: Set<String> = ["on", "brightness", "kelvin", "color", "gradient", "gradientStyle", "loop"]
    /// Every light together is offered only what any light understands.
    static let offeredToAll: Set<String> = ["brightness", "kelvin", "color"]
    /// A white is picked in steps a finger can hit (`step` in public/js/controls.js).
    static let kelvinStep = 50

    static let labels = [
        "on": "Power", "brightness": "Brightness", "kelvin": "Temperature", "color": "Colour",
        "effect": "Effect", "speed": "Speed",
    ]

    /// - Parameters:
    ///   - target: what the sheet was opened for.
    ///   - edited: the same, or the member picked from its chips.
    static func sheet(for target: ResolvedTarget, edited: ResolvedTarget) -> SheetModel {
        var capabilities = edited.capabilities.filter { $0.value.isWritable }
        if edited.ref.isAll { capabilities = capabilities.filter { offeredToAll.contains($0.key) } }
        let canSetColor = capabilities["color"] != nil
        let white = capabilities["kelvin"].map { number("kelvin", $0, value: edited.state.kelvin, step: kelvinStep) }

        return SheetModel(
            title: target.name,
            ref: edited.ref,
            editedName: edited.name,
            enabled: edited.reachable,
            chips: target.group == nil
                ? []
                : target.members.map { MemberChip(id: $0.id, name: $0.name, color: $0.state.color, lit: $0.isLit) },
            brightness: capabilities["brightness"].map { number("brightness", $0, value: edited.state.brightness) },
            canSetColor: canSetColor,
            color: canSetColor ? edited.state.color : nil,
            colorAssumed: capabilities["color"]?.assumed == true,
            white: white,
            opensOnWhite: white != nil && (!canSetColor || edited.state.kelvin != nil),
            others: capabilities.keys.filter { !notGeneric.contains($0) }.sorted().compactMap { name in
                capabilities[name].flatMap { generic(name, $0, value: value(of: name, in: edited)) }
            }
        )
    }

    /// "Fan mode" for `fanMode`, unless the name has a label of its own.
    static func label(for name: String) -> String {
        if let label = labels[name] { return label }
        let spaced = name.reduce(into: "") { text, letter in
            if letter.isUppercase { text.append(" ") }
            text.append(contentsOf: letter.lowercased())
        }
        return Words.capitalised(spaced)
    }

    private static func number(_ name: String, _ capability: Capability, value: Int?, step: Int = 1) -> NumberField {
        let low = Int(capability.min ?? 0)
        let range = low...max(low, Int(capability.max ?? 100))
        return NumberField(
            name: name, label: label(for: name), value: value.map { snap($0, to: step, in: range) }, range: range,
            step: step, unit: capability.unit, assumed: capability.assumed == true)
    }

    /// A reported 2703 K shows as 2700 K: the nearest place the slider can stand.
    private static func snap(_ value: Int, to step: Int, in range: ClosedRange<Int>) -> Int {
        let clamped = min(max(value, range.lowerBound), range.upperBound)
        if clamped == range.upperBound { return clamped }
        let steps = (Double(clamped - range.lowerBound) / Double(step)).rounded()
        return min(range.upperBound, range.lowerBound + Int(steps) * step)
    }

    private static func generic(_ name: String, _ capability: Capability, value: JSONValue?) -> GenericControl? {
        let assumed = capability.assumed == true
        switch capability.type {
        case "number":
            return .number(number(name, capability, value: value?.intValue))
        case "enum":
            let options = capability.values ?? []
            if options.isEmpty { return nil }
            return .choice(ChoiceField(name: name, label: label(for: name), value: value?.stringValue, options: options, assumed: assumed))
        case "boolean":
            return .toggle(SwitchField(name: name, label: label(for: name), value: value?.boolValue ?? false, assumed: assumed))
        default:
            // A type this build does not know gets no control.
            return nil
        }
    }

    /// A device's own value, or for a group the value of its first lit member that has one.
    private static func value(of name: String, in edited: ResolvedTarget) -> JSONValue? {
        func set(_ value: JSONValue?) -> JSONValue? { value.flatMap { $0.isNull ? nil : $0 } }
        if let value = set(edited.state[name]) { return value }
        let lit = edited.members.filter(\.isLit)
        return (lit + edited.members).lazy.compactMap { set($0.state[name]) }.first
    }
}
