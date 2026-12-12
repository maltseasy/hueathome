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
    /// What a humidifier reports and takes: `manual`, `auto` or `sleep`; the humidity it keeps in the last
    /// two; how much mist it makes in Manual (1 to 6).
    var mode: String? { self["mode"]?.stringValue }
    var targetHumidity: Int? { self["targetHumidity"]?.intValue }
    var mist: Int? { self["mist"]?.intValue }
    /// What a humidifier only reports: the room's humidity, and whether its tank has run dry.
    var humidity: Double? { self["humidity"]?.doubleValue }
    var tankEmpty: Bool { self["tankEmpty"]?.boolValue ?? false }
}

/// A light, a presence sensor, a humidifier or part of a lamp (the API's `devices`).
struct Device: Decodable, Equatable, Identifiable {
    let id: String
    var name: String
    /// `light`, `sensor` or `humidifier`.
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
    var reachable: Bool
    var capabilities: [String: Capability]
    var state: Values

    private enum CodingKeys: String, CodingKey {
        case id, name, kind, parent, integration, model, address, since, reachable, capabilities, state
    }

    init(
        id: String, name: String, kind: String = "light", parent: String? = nil, integration: String? = nil,
        model: String? = nil, address: String? = nil, since: String? = nil, reachable: Bool = true,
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
        reachable = try container.decodeIfPresent(Bool.self, forKey: .reachable) ?? false
        capabilities = try container.decodeIfPresent(Lossy<Capability>.self, forKey: .capabilities)?.values ?? [:]
        state = try container.decodeIfPresent(Values.self, forKey: .state) ?? [:]
    }

    var isLight: Bool { kind == "light" }

    /// A sensor: a chip on its room, never a tile, and skipped by a room's commands.
    var isSensor: Bool { kind == "sensor" }

    /// A humidifier: a tile in its room that glows mist blue while it is on, but no light.
    var isHumidifier: Bool { kind == "humidifier" }

    /// What a room's power, "All lights" and presence switch: not a sensor, nor a humidifier in the room
    /// (`isLight` in web/api.js, `switchedWithRoom` in src/home.js).
    var switchesWithRoom: Bool { !isSensor && !isHumidifier }

    /// A presence sensor: one that sees people, where another sensor only measures (the air, say). A room
    /// follows only this kind (`isPresence` in web/api.js).
    var isPresence: Bool { capabilities["occupied"] != nil }

    /// A light counts as on only while it is reachable: an unreachable one may still report on.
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
