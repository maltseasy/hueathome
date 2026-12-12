import Foundation

/// A number a slider sets: brightness, warmth, speed.
struct NumberField: Equatable {
    var name: String
    var range: ClosedRange<Int>
    var step = 1
    /// Nil while the device shows something else (a warmth while a colour shows).
    var value: Int?
    var unit: String?

    /// "70%", "2700 K", "40"; nothing while there is no value.
    var text: String {
        guard let value else { return "" }
        guard let unit else { return "\(value)" }
        return unit == "%" ? "\(value)%" : "\(value) \(unit)"
    }
}

/// A control for each thing a light, a part of a lamp or a room can do (`Controls` in
/// web/LightSheet.jsx).
struct ControlsModel: Identifiable, Equatable {
    var ref: TargetRef
    /// Who these controls are for, to speak them: "Floor lamp ring brightness".
    var subject: String
    /// Nil for the target itself; a part, or a sensor's night light, has one, and its own switch.
    var name: String?
    var isOn: Bool
    var glow: Glow
    var brightness: NumberField?
    /// A white to pick, in steps of 50 K.
    var warmth: NumberField?
    var canColor: Bool
    /// Which pane shows first: White when the light shows a white, or can show nothing else.
    var opensOnWhite: Bool
    /// What the colour field and the swatches show.
    var color: String
    /// How many segments a ring has, and their colours; zero for a light that is not a ring.
    var segments: [String]
    var effects: [ChoiceOption]
    var effect: String
    var speed: NumberField?

    var id: String { ref.kind.rawValue + ":" + ref.id }
    var hasRing: Bool { !segments.isEmpty }
    /// White and Colour are both offered.
    var picksMode: Bool { warmth != nil && canColor }
    /// Whether anything is there to set at all.
    var isEmpty: Bool { brightness == nil && warmth == nil && !canColor && effects.isEmpty && speed == nil }
}

/// Everything the sheet shows for a light, a sensor, a humidifier, a room or every light (`LightSheet` in
/// web/LightSheet.jsx).
struct SheetModel: Equatable {
    var ref: TargetRef
    var title: String
    /// Under the title: the model, or how many of a room are on.
    var about: String
    var isSensor: Bool
    var reachable: Bool
    var isOn: Bool
    var glow: Glow
    /// The panel of a sensor: what it sees and measures, its last hour and what it reported.
    var sensor: SensorModel?
    /// The panel of a humidifier that answers: the humidity, its mode and that mode's level.
    var humidifier: HumidifierModel?
    /// A device that does not answer, with what its connection says about why, when it says anything.
    var notAnswering: Bool
    var trouble: String?
    /// The target's own controls first, then one block for each part of a lamp.
    var controls: [ControlsModel]
    /// The room whose presence rule this panel holds: a sensor's, or a room's that has a sensor.
    var presence: LightGroup?
    /// The room to rename and fill, when the panel is a room's.
    var room: LightGroup?
    /// A device's own settings: its name, the room it is in.
    var device: Device?
    /// The room a device is in now, if any.
    var inRoom: String?
    var aboutRows: [AboutRow]
    var removal: String?

}

/// A sensor, and how long its room waits before switching off while a light in it is on.
struct SensorModel: Equatable {
    var device: Device
    var offAfterMs: Int?
}

struct AboutRow: Equatable, Identifiable {
    var label: String
    var value: String
    var id: String { label }
}

enum SheetLayout {
    /// A white is picked in steps a finger can hit (`step` in web/LightSheet.jsx).
    static let kelvinStep = 50
    static let swatches = ["#ff3b30", "#ff9500", "#ffcc00", "#34c759", "#00c7be", "#0a84ff", "#5e5ce6", "#ff2d92"]

    static func sheet(for target: ResolvedTarget, in snapshot: Snapshot) -> SheetModel {
        let device = target.device
        let sensor = device?.isSensor == true
        let room = snapshot.groups.first { group in
            group.id == target.ref.id && target.ref.kind == .group || group.deviceIds.contains(target.ref.id)
        }
        let watched = room.map { room in
            snapshot.devices.contains { $0.isPresence && room.deviceIds.contains($0.id) }
        } ?? false
        // A light of the room that is on, as the page has it: never a sensor's night light, nor a humidifier.
        let lit =
            room.map { room in snapshot.devices.contains { room.deviceIds.contains($0.id) && $0.isLight && $0.isLit } } ?? false
        let integration = snapshot.integrations.first { $0.id == device?.integration }
        let via = integration?.name
        let own = controls(for: target, name: sensor ? "Night light" : nil)
        // A night light that only switches still has its switch (`Controls` in web/LightSheet.jsx).
        let switches = own.name != nil && target.capabilities["on"].isWritable
        let parts = target.reachable ? target.parts.map { part in
            controls(
                for: resolvedPart(part, lamp: target),
                name: Words.capitalised(part.name.replacingOccurrences(of: target.name + " ", with: "")))
        } : []
        return SheetModel(
            ref: target.ref,
            title: target.name,
            about: device.map { $0.model ?? via ?? "" } ?? groupAbout(target),
            isSensor: sensor,
            reachable: target.reachable,
            isOn: target.state.on,
            glow: Glow(device.map { [$0] } ?? target.members),
            sensor: device.flatMap { $0.isSensor ? SensorModel(device: $0, offAfterMs: lit ? room?.presence?.offAfterMs : nil) : nil },
            humidifier: device.flatMap { $0.isHumidifier && $0.reachable ? HumidifierModel($0) : nil },
            notAnswering: device != nil && !target.reachable,
            trouble: device != nil && !target.reachable ? integration?.message.flatMap { $0.isEmpty ? nil : $0 } : nil,
            controls: target.reachable && (!own.isEmpty || switches) ? [own] + parts : parts,
            presence: (device?.isPresence == true || target.group != nil) && watched ? room : nil,
            room: target.group,
            device: device,
            inRoom: device.flatMap { device in snapshot.groups.first { $0.deviceIds.contains(device.id) }?.id },
            aboutRows: device.map { about($0, via: via) } ?? [],
            removal: removal(for: target))
    }

    private static func groupAbout(_ target: ResolvedTarget) -> String {
        let answering = target.members.filter(\.reachable)
        guard !answering.isEmpty else { return "No light answers here" }
        return "\(answering.filter(\.isLit).count) of \(answering.count) on"
    }

    /// A humidifier has none: it comes back with the next word from Dreo, and leaves by leaving the account.
    private static func removal(for target: ResolvedTarget) -> String? {
        if let device = target.device { return device.isHumidifier ? nil : "Remove this \(device.isSensor ? "sensor" : "light")" }
        return target.group != nil ? "Delete this room" : nil
    }

    /// A part counts as lit only while its lamp is too (`Targets.resolve` does the same).
    private static func resolvedPart(_ part: Device, lamp: ResolvedTarget) -> ResolvedTarget {
        ResolvedTarget(
            ref: .device(part.id), name: part.name, capabilities: part.capabilities, state: part.state,
            lit: part.isLit && lamp.lit, reachable: part.reachable, device: part)
    }

    /// A control for each thing the target can do. A target with a `name` is one part of something
    /// bigger: its own switch on a line, and its controls only while it is on.
    static func controls(for target: ResolvedTarget, name: String? = nil) -> ControlsModel {
        let capabilities = target.capabilities
        let state = target.state
        let canColor = capabilities["color"].isWritable
        let kelvin = capabilities["kelvin"]
        let colors = state.segments ?? []
        let count = capabilities["segments"].isWritable ? Int(capabilities["segments"]?.count ?? 0) : 0
        let ring = count == 0 ? [] : colors.count == count ? colors : Array(repeating: state.color ?? "#ffffff", count: count)
        return ControlsModel(
            ref: target.ref,
            subject: target.name,
            name: name,
            isOn: target.lit,
            glow: Glow(target.device.map { [$0] } ?? target.members),
            brightness: capabilities["brightness"].isWritable
                ? number("brightness", capabilities["brightness"], value: state.brightness, fallback: 1...100) : nil,
            warmth: kelvin.isWritable
                ? number("kelvin", kelvin, value: state.kelvin, step: kelvinStep, fallback: 2000...6500) : nil,
            canColor: canColor,
            opensOnWhite: state.kelvin != nil || !canColor,
            color: state.color ?? "#ffffff",
            segments: ring,
            effects: capabilities["effect"].isWritable
                ? (capabilities["effect"]?.values ?? []).map { ChoiceOption(value: $0, label: Words.capitalised($0)) } : [],
            effect: state.effect ?? "none",
            speed: capabilities["speed"].isWritable
                ? number("speed", capabilities["speed"], value: state.speed, fallback: 0...100) : nil)
    }

    private static func number(
        _ name: String, _ capability: Capability?, value: Int?, step: Int = 1, fallback: ClosedRange<Int>
    ) -> NumberField {
        let low = Int(capability?.min ?? Double(fallback.lowerBound))
        let high = max(low, Int(capability?.max ?? Double(fallback.upperBound)))
        return NumberField(name: name, range: low...high, step: step, value: value, unit: capability?.unit)
    }

    private static func about(_ device: Device, via: String?) -> [AboutRow] {
        var rows: [AboutRow] = []
        func add(_ label: String, _ value: String?) {
            if let value, !value.isEmpty { rows.append(AboutRow(label: label, value: value)) }
        }
        add("Model", device.model)
        add("Connected by", via)
        // `zigbee:0017880100000003`: only what follows the brand is the address.
        add("Address", device.address.map { $0.drop { $0 != ":" }.dropFirst().uppercased() })
        if let kelvin = device.capabilities["kelvin"] {
            add("Whites", "\(Int(kelvin.min ?? 0)) to \(Int(kelvin.max ?? 0)) K")
        }
        if device.capabilities["color"].isWritable { add("Colour", "Yes") }
        return rows
    }
}
