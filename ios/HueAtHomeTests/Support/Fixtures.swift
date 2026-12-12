import Foundation
@testable import HueAtHome

/// What the demo server (`npm run demo`) sent on 2026-12-07, saved under Fixtures/.
enum Fixtures {
    private final class Anchor {}

    static func data(_ name: String, _ ext: String) -> Data {
        guard let url = Bundle(for: Anchor.self).url(forResource: name, withExtension: ext),
            let data = try? Data(contentsOf: url)
        else { fatalError("Missing fixture \(name).\(ext)") }
        return data
    }

    /// `GET /api/v1/state`: the demo home’s devices and rooms.
    static func snapshot() throws -> Snapshot {
        try JSONDecoder().decode(Snapshot.self, from: data("state", "json"))
    }

    /// The first bytes of `GET /api/v1/events`: a snapshot, then three device changes.
    static func eventStream() -> Data { data("events", "txt") }
}

/// Short ways to make documents for tests.
extension Device {
    static func light(
        _ id: String, name: String? = nil, on: Bool = true, brightness: Int? = 50, color: String? = nil,
        kelvin: Int? = nil, reachable: Bool = true, colorWritable: Bool = true, extra: Values = [:]
    ) -> Device {
        var capabilities: [String: Capability] = ["on": Capability(type: "boolean")]
        var state: Values = ["on": .bool(on)]
        if let brightness {
            capabilities["brightness"] = Capability(type: "number", min: 1, max: 100, unit: "%")
            state["brightness"] = .number(Double(brightness))
        }
        if let color {
            capabilities["color"] = Capability(type: "color", access: colorWritable ? nil : "r")
            state["color"] = .string(color)
        }
        if let kelvin {
            capabilities["kelvin"] = Capability(type: "number", min: 2000, max: 6500, unit: "K")
            state["kelvin"] = .number(Double(kelvin))
        }
        state.merge(extra) { _, new in new }
        return Device(id: id, name: name ?? id, reachable: reachable, capabilities: capabilities, state: state)
    }

    /// A presence sensor: in a room's `deviceIds`, never a tile.
    static func sensor(_ id: String, name: String? = nil, occupied: Bool = false) -> Device {
        Device(
            id: id, name: name ?? id, kind: "sensor", capabilities: ["occupied": Capability(type: "boolean", access: "r")],
            state: ["occupied": .bool(occupied)])
    }

    /// A sensor that only measures the air, as an Aranet4 does: a chip on its room, and no presence rule.
    static func airSensor(_ id: String, name: String? = nil, co2: Double = 520) -> Device {
        Device(
            id: id, name: name ?? id, kind: "sensor",
            capabilities: [
                "temperature": Capability(type: "number", unit: "°C", access: "r", label: "Temperature"),
                "co2": Capability(type: "number", unit: "ppm", access: "r", label: "CO₂"),
            ],
            state: ["co2": .number(co2), "temperature": 22.4])
    }

    /// A lamp's part: reached through its lamp.
    static func part(
        _ id: String, of lamp: String, name: String, on: Bool = true, capabilities: [String: Capability] = [:],
        state: Values = [:]
    ) -> Device {
        var capabilities = capabilities
        capabilities["on"] = Capability(type: "boolean")
        return Device(
            id: id, name: name, parent: lamp, capabilities: capabilities,
            state: state.merging(["on": .bool(on)]) { current, _ in current })
    }

    func named(_ name: String) -> Device {
        var copy = self
        copy.name = name
        return copy
    }

    func made(by integration: String, model: String? = nil, address: String? = nil) -> Device {
        var copy = self
        copy.integration = integration
        copy.model = model
        copy.address = address
        return copy
    }

    /// A Dreo humidifier: no light, but in a room. `mist` is Manual's, `targetHumidity` the other modes'.
    static func humidifier(
        _ id: String, name: String? = nil, on: Bool = true, mode: String = "auto", targetHumidity: Int = 50, mist: Int = 2,
        humidity: Double = 41, tankEmpty: Bool = false, reachable: Bool = true
    ) -> Device {
        Device(
            id: id, name: name ?? id, kind: "humidifier", reachable: reachable,
            capabilities: [
                "on": Capability(type: "boolean"), "mode": Capability(type: "enum"),
                "targetHumidity": Capability(type: "number", min: 30, max: 90, unit: "%"),
                "mist": Capability(type: "number", min: 1, max: 6),
                "humidity": Capability(type: "number", unit: "%", access: "r"),
                "tankEmpty": Capability(type: "boolean", access: "r"),
            ],
            state: [
                "on": .bool(on), "mode": .string(mode), "targetHumidity": .number(Double(targetHumidity)),
                "mist": .number(Double(mist)), "humidity": .number(humidity), "tankEmpty": .bool(tankEmpty),
            ])
    }

    static func plug(_ id: String, name: String? = nil, on: Bool = false) -> Device {
        Device(
            id: id, name: name ?? id, kind: "plug", capabilities: ["on": Capability(type: "boolean")],
            state: ["on": .bool(on)])
    }
}

extension Snapshot {
    init(devices: [Device], groups: [LightGroup] = []) {
        self.init()
        self.devices = devices
        self.groups = groups
    }
}

extension LightGroup {
    static func room(_ id: String, _ name: String, _ deviceIds: [String], presence: Presence? = nil) -> LightGroup {
        LightGroup(id: id, name: name, type: "room", deviceIds: deviceIds, presence: presence)
    }
}

/// A list of values written as a list, in what a test expects the server to be sent.
extension JSONValue: ExpressibleByArrayLiteral {
    public init(arrayLiteral elements: JSONValue...) { self = .array(elements) }
}

/// A decimal written as one, in what a test gives a sensor to say.
extension JSONValue: ExpressibleByFloatLiteral {
    public init(floatLiteral value: Double) { self = .number(value) }
}
