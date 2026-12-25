import Foundation

/// What a capability accepts, as the server describes it (docs/api.md, "Devices"). A `type` the app
/// does not know is kept and simply gets no control.
struct Capability: Decodable, Equatable {
    var type: String
    var min: Double?
    var max: Double?
    var unit: String?
    var values: [String]?
    /// `"r"` marks a value the server reports but a client may not set.
    var access: String?
    /// The device cannot report this value: what shows is what was last set here.
    var assumed: Bool?
    /// How many colours a `colors` capability takes: a ring's segments.
    var count: Int?
    /// What a reading is called in the words of whatever reports it ("Temperature").
    var label: String?
    /// An `occupied` that is a door's contact: the door open is someone there, said as a door's.
    var door: Bool?

    var isWritable: Bool { access != "r" }
}

extension Optional where Wrapped == Capability {
    /// True when the capability exists and a client may set it.
    var isWritable: Bool { self?.isWritable ?? false }
}

/// A capability name mapped to its value: a device's `state`, and what a Change sets.
typealias Values = [String: JSONValue]

extension Dictionary where Key == String, Value == JSONValue {
    var on: Bool { self["on"]?.boolValue ?? false }
    var brightness: Int? { self["brightness"]?.intValue }
    var kelvin: Int? { self["kelvin"]?.intValue }
    /// `"#rrggbb"`: the swatch of whatever the light shows, white included. Never computed here.
    var color: String? { self["color"]?.stringValue }
    var effect: String? { self["effect"]?.stringValue }
    var speed: Int? { self["speed"]?.intValue }
    /// A ring's colours, one per segment, in order.
    var segments: [String]? { self["segments"]?.arrayValue?.compactMap(\.stringValue) }
    /// What a presence sensor reports: nil before its first reading.
    var occupied: Bool? { self["occupied"]?.boolValue }
    var illuminance: Double? { self["illuminance"]?.doubleValue }
    /// A humidifier's mode: `manual`, `auto` or `sleep`; nil when it says none.
    var mode: String? { self["mode"]?.stringValue }
    /// The humidity a humidifier keeps in the mode it is in (Auto or Sleep), in percent.
    var targetHumidity: Int? { self["targetHumidity"]?.intValue }
    /// How much mist a humidifier makes in Manual, 1 to 6.
    var mist: Int? { self["mist"]?.intValue }
    /// The room's humidity as a humidifier measures it, in percent.
    var humidity: Double? { self["humidity"]?.doubleValue }
    /// A humidifier whose tank is empty: it stops until it is filled.
    var tankEmpty: Bool { self["tankEmpty"]?.boolValue ?? false }
}

/// A light, a plug, a sensor, a humidifier or part of a lamp (the API's `devices`).
struct Device: Decodable, Equatable, Identifiable {
    let id: String
    var name: String
    /// `light`, `plug`, `sensor` or `humidifier`; a kind this build does not know is taken as a light.
    var kind: String
    /// The lamp this is a part of. Parts are reached through their lamp, never listed alone.
    var parent: String?
    /// The integration (driver) that reaches it: `hue`, `govee`, `zigbee`, `esphome`.
    var integration: String?
    /// What the device is, in its maker's words ("Hue color lamp · LCT015"), when it says.
    var model: String?
    /// Its hardware address, such as `zigbee:0017880100000003`: two of one model differ only here.
    var address: String?
    /// A sensor only: when it last began or stopped seeing someone (ISO 8601); nil before it has.
    var since: String?
    /// A sensor only: when the server will switch its room off (ISO 8601); nil while nothing counts down.
    var offAt: String?
    var reachable: Bool
    var capabilities: [String: Capability]
    var state: Values

    private enum CodingKeys: String, CodingKey {
        case id, name, kind, parent, integration, model, address, since, offAt, reachable, capabilities, state
    }

    init(
        id: String, name: String, kind: String = "light", parent: String? = nil, integration: String? = nil,
        model: String? = nil, address: String? = nil, since: String? = nil, offAt: String? = nil, reachable: Bool = true,
        capabilities: [String: Capability] = [:], state: Values = [:]
    ) {
        self.id = id
        self.name = name
        self.kind = kind
        self.parent = parent
        self.integration = integration
        self.model = model
        self.address = address
        self.since = since
        self.offAt = offAt
        self.reachable = reachable
        self.capabilities = capabilities
        self.state = state
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        name = try container.decodeIfPresent(String.self, forKey: .name) ?? ""
        kind = try container.decodeIfPresent(String.self, forKey: .kind) ?? "other"
        parent = try container.decodeIfPresent(String.self, forKey: .parent)
        integration = try container.decodeIfPresent(String.self, forKey: .integration)
        model = try container.decodeIfPresent(String.self, forKey: .model)
        address = try container.decodeIfPresent(String.self, forKey: .address)
        since = try container.decodeIfPresent(String.self, forKey: .since)
        offAt = try container.decodeIfPresent(String.self, forKey: .offAt)
        reachable = try container.decodeIfPresent(Bool.self, forKey: .reachable) ?? false
        capabilities = try container.decodeIfPresent(Lossy<Capability>.self, forKey: .capabilities)?.values ?? [:]
        state = try container.decodeIfPresent(Values.self, forKey: .state) ?? [:]
    }

    /// What a room's power switches, and what its tile shows, counts and is lit by: anything but a sensor
    /// or a humidifier, so a plug and a kind this build does not know count (`isLight` in web/api.js,
    /// `switchedWithRoom` in src/home.js). "All lights" takes only kind `light` (`Targets.allLights`).
    var isLight: Bool { kind != "sensor" && kind != "humidifier" }

    /// A sensor: a tile of its own in its room, never switched with it.
    var isSensor: Bool { kind == "sensor" }

    /// A humidifier: a tile of its own in its room, which no room's power, "All lights" or presence switches.
    var isHumidifier: Bool { kind == "humidifier" }

    /// A presence sensor: one that sees people, where another sensor only measures (the air, say). A room
    /// follows only this kind (`isPresence` in web/api.js). A contact on a door is one too: while the door is
    /// open, someone is there.
    var isPresence: Bool { capabilities["occupied"] != nil }

    /// A door (or a window) with a contact on it: what it sees is said as a door's, "Door open" and "Door closed"
    /// (`isDoor` in web/api.js).
    var isDoor: Bool { capabilities["occupied"]?.door == true }

    /// A button: a sensor that is only pressed. A press is an event, never in `state`; each of its `presses` runs
    /// the automations that wait for it (`isButton` in web/api.js).
    var isButton: Bool { capabilities["press"] != nil }

    /// A knob: a button that is also turned (`isKnob` in web/api.js).
    var isKnob: Bool { capabilities["press"]?.values?.contains { $0.hasPrefix("rotate") } == true }

    /// The presses a button's rows are for: those there are words for, in that order (a knob lists many more, for a
    /// way of working it is not in), or every one where it has none of those, a remote's keys one after another
    /// (`presses` in web/api.js).
    var presses: [String] {
        let all = capabilities["press"]?.values ?? []
        let known = Words.words(for: self).map(\.press).filter(all.contains)
        if !known.isEmpty { return known }
        // A press of no key keeps its place after them.
        let rank = { (press: String) in Words.keyed(press).map { $0.key * 10 + $0.done } ?? Int.max }
        return all.enumerated()
            .sorted { (rank($0.element), $0.offset) < (rank($1.element), $1.offset) }
            .map(\.element)
    }

    /// A device counts as on only while it is reachable: an unreachable one may still report on.
    var isLit: Bool { reachable && state.on }
}

/// A map whose entries are decoded one by one, dropping those that do not fit: the API may add a
/// descriptor shape this build has never seen.
struct Lossy<Element: Decodable>: Decodable {
    var values: [String: Element] = [:]

    private struct Key: CodingKey {
        var stringValue: String
        var intValue: Int? { nil }
        init?(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { nil }
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: Key.self)
        for key in container.allKeys {
            if let value = try? container.decode(Element.self, forKey: key) { values[key.stringValue] = value }
        }
    }
}
