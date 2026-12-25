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

    /// A presence sensor: in a room's `deviceIds`, never switched with it.
    static func sensor(_ id: String, name: String? = nil, occupied: Bool = false) -> Device {
        Device(
            id: id, name: name ?? id, kind: "sensor", capabilities: ["occupied": Capability(type: "boolean", access: "r")],
            state: ["occupied": .bool(occupied)])
    }

    /// A contact on a door, as the server reports one: the door open is someone there, said as a door's.
    static func door(_ id: String, name: String? = nil, open: Bool = false) -> Device {
        Device(
            id: id, name: name ?? id, kind: "sensor",
            capabilities: ["occupied": Capability(type: "boolean", access: "r", door: true)], state: ["occupied": .bool(open)])
    }

    /// A sensor that only measures the air, as an Aranet4 does: a tile of its own, and no presence rule.
    static func airSensor(_ id: String, name: String? = nil, co2: Double = 520) -> Device {
        Device(
            id: id, name: name ?? id, kind: "sensor",
            capabilities: [
                "temperature": Capability(type: "number", unit: "°C", access: "r", label: "Temperature"),
                "co2": Capability(type: "number", unit: "ppm", access: "r", label: "CO₂"),
            ],
            state: ["co2": .number(co2), "temperature": 22.4])
    }

    /// A button as Zigbee2MQTT lists one: each press is an event, never in its state, which has only its battery.
    static func button(_ id: String, name: String? = nil, battery: Double? = 100, presses: [String] = ["single", "double", "hold"])
        -> Device
    {
        Device(
            id: id, name: name ?? id, kind: "sensor", integration: "zigbee", model: "Smart button",
            capabilities: [
                "battery": Capability(type: "number", unit: "%", access: "r", label: "Battery"),
                "press": Capability(type: "event", values: presses, access: "r"),
            ],
            state: battery.map { ["battery": .number($0)] } ?? [:])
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

    /// A Dreo humidifier as src/drivers/dreo.js reports one: no room's power switches it.
    static func humidifier(
        _ id: String, name: String? = nil, on: Bool = true, mode: String? = "auto", targetHumidity: Int = 50, mist: Int = 3,
        humidity: Double? = 44, tankEmpty: Bool = false, reachable: Bool = true
    ) -> Device {
        var state: Values = [
            "on": .bool(on), "mode": mode.map(JSONValue.string) ?? .null, "targetHumidity": .number(Double(targetHumidity)),
            "mist": .number(Double(mist)), "tankEmpty": .bool(tankEmpty),
        ]
        if let humidity { state["humidity"] = .number(humidity) }
        return Device(
            id: id, name: name ?? id, kind: "humidifier", integration: "dreo", model: "Dreo DR-HHM001S", reachable: reachable,
            capabilities: [
                "on": Capability(type: "boolean"),
                "mode": Capability(type: "enum", values: ["manual", "auto", "sleep"]),
                "targetHumidity": Capability(type: "number", min: 30, max: 90, unit: "%"),
                "mist": Capability(type: "number", min: 1, max: 6),
                "humidity": Capability(type: "number", unit: "%", access: "r", label: "Humidity"),
                "tankEmpty": Capability(type: "boolean", access: "r", label: "Tank empty"),
            ],
            state: state)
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

extension Integration {
    /// Dreo before anyone has signed in: its action asks for an email and a password.
    static let dreoSignIn = Integration(
        id: "dreo", name: "Dreo", status: "setup",
        message: "Sign in with the email and password of the Dreo app to add its humidifiers.",
        actions: [
            IntegrationAction(
                name: "signIn", label: "Sign in",
                fields: [.init(name: "email", label: "Dreo email"), .init(name: "password", label: "Dreo password", secret: true)])
        ])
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
