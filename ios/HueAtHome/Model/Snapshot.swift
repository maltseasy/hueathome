import Foundation

/// A room (docs/api.md, "Collections").
struct LightGroup: Decodable, Equatable, Identifiable {
    let id: String
    var name: String
    var type: String
    /// Its lights, and the presence sensor that watches it.
    var deviceIds: [String]
    /// What the room does when its sensor sees someone come, or no one for a while.
    var presence: Presence?
}

/// How a room follows its presence sensor: on when someone comes (between `from` and `to`, when both are set, and
/// while the sensor's light is under `darkBelowLx`, when that is), and off after no one for `offAfterMs`. Run by the
/// server, never by this app.
struct Presence: Decodable, Equatable {
    var on = false
    /// "07:00".
    var from: String?
    var to: String?
    var offAfterMs: Int?
    /// How dark the sensor must find it, in lux; nil for any brightness.
    var darkBelowLx: Double?

    /// Whether it switches on only between two times: both are set, and neither is empty (`from && to`).
    var hasHours: Bool { from?.isEmpty == false && to?.isEmpty == false }

    /// The server takes a presence rule only whole: the four keys, nulls included, and `darkBelowLx` where there is
    /// a limit. A rule without it keeps the room's: taking the limit away (`removingDark`) is said with a null.
    func json(removingDark: Bool = false) -> JSONValue {
        func text(_ value: String?) -> JSONValue { value.map(JSONValue.string) ?? .null }
        var rule: [String: JSONValue] = [
            "on": .bool(on), "from": text(from), "to": text(to),
            "offAfterMs": offAfterMs.map { .number(Double($0)) } ?? .null,
        ]
        if let darkBelowLx {
            rule["darkBelowLx"] = .number(darkBelowLx)
        } else if removingDark {
            rule["darkBelowLx"] = .null
        }
        return .object(rule)
    }
}

/// One driver, and whether a person has to do something about it (docs/api.md, "Integrations").
struct Integration: Decodable, Equatable, Identifiable {
    let id: String
    var name: String
    /// `setup`, `ok` or `unreachable`.
    var status: String
    var message: String?
    /// What a person can ask of it right now: pair a bridge, look for lamps, add a device.
    var actions: [IntegrationAction] = []

    var needsAttention: Bool { status != "ok" }

    private enum CodingKeys: String, CodingKey {
        case id, name, status, message, actions
    }

    init(id: String, name: String, status: String, message: String? = nil, actions: [IntegrationAction] = []) {
        self.id = id
        self.name = name
        self.status = status
        self.message = message
        self.actions = actions
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        name = try container.decode(String.self, forKey: .name)
        status = try container.decode(String.self, forKey: .status)
        message = try container.decodeIfPresent(String.self, forKey: .message)
        actions = try container.decodeIfPresent(LossyList<IntegrationAction>.self, forKey: .actions)?.items ?? []
    }
}

/// Something an integration can do when asked: `POST /integrations/{id}/{name}` with its fields.
struct IntegrationAction: Decodable, Equatable, Identifiable {
    struct Field: Decodable, Equatable, Identifiable {
        var name: String
        var label: String
        /// Set on a password, such as Dreo's.
        var secret: Bool?
        var id: String { name }
        /// A password: typed out of sight, and never kept by this app.
        var isSecret: Bool { secret == true }
    }

    var name: String
    /// The button's words.
    var label: String
    /// What has to be typed first, such as a bridge's address.
    var fields: [Field]?
    /// Set when the action undoes something: it then asks for a second tap.
    var confirm: String?

    var id: String { name }
}

/// Something that runs by itself: at a time, once, or after a while (docs/api.md, "Automations").
struct Automation: Decodable, Equatable, Identifiable {
    struct When: Decodable, Equatable {
        /// "07:00", every day or on `days`.
        var time: String?
        /// `mon` to `sun`; nil means every day.
        var days: [String]?
        /// Once, at this ISO 8601 time.
        var at: String?
        /// Once, this long after it was made: a timer.
        var inMs: Int?
        /// Each time the phone leaves home (`leave`) or comes back (`arrive`).
        var location: String?
        /// Each time this button (a device id) is pressed so (`press`: `single`, `double`, `hold`).
        var button: String?
        var press: String?
    }

    let id: String
    var name: String
    var enabled: Bool
    var when: When
    /// The actions it sends, as the server has them.
    var actions: JSONValue?
    /// ISO 8601, or nil when it will not run again.
    var nextRunAt: String?
    /// ISO 8601, or nil while it has not run.
    var lastRunAt: String?
}

/// The last thing the phone told the server about home: it left (`leave`) or arrived (`arrive`), at this
/// moment (ISO 8601). The server only takes what the phone says: no place goes to it.
struct LocationReading: Decodable, Equatable {
    var event: String
    var at: String
}

/// The part of the home document this app reads.
struct Home: Decodable, Equatable {
    var version: String?
    var location: LocationReading?

    private enum CodingKeys: String, CodingKey {
        case version, location
    }

    init(version: String? = nil, location: LocationReading? = nil) {
        self.version = version
        self.location = location
    }

    /// What the server says of where the phone was does not cost the rest of the document if it cannot be read.
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        version = try container.decodeIfPresent(String.self, forKey: .version)
        location = try? container.decodeIfPresent(LocationReading.self, forKey: .location)
    }
}

/// Everything the server knows, as its event stream sends it first on every connection.
struct Snapshot: Decodable, Equatable {
    var home = Home()
    var integrations: [Integration] = []
    var devices: [Device] = []
    var groups: [LightGroup] = []
    var automations: [Automation] = []
    var scenes: [LightScene] = []
    var collections: [SceneCollection] = []

    private enum CodingKeys: String, CodingKey {
        case home, integrations, devices, groups, automations, scenes, collections
    }

    init() {}

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        home = (try? container.decode(Home.self, forKey: .home)) ?? Home()
        integrations = try container.decodeIfPresent(LossyList<Integration>.self, forKey: .integrations)?.items ?? []
        devices = try container.decodeIfPresent(LossyList<Device>.self, forKey: .devices)?.items ?? []
        groups = try container.decodeIfPresent(LossyList<LightGroup>.self, forKey: .groups)?.items ?? []
        automations = try container.decodeIfPresent(LossyList<Automation>.self, forKey: .automations)?.items ?? []
        scenes = try container.decodeIfPresent(LossyList<LightScene>.self, forKey: .scenes)?.items ?? []
        collections = try container.decodeIfPresent(LossyList<SceneCollection>.self, forKey: .collections)?.items ?? []
    }

    /// Folds one `change` event in (docs/api.md, "Live updates"): a whole document, or its removal.
    /// A type this app does not keep (one added later) is ignored.
    mutating func apply(_ change: DocumentChange) {
        switch change {
        case .home(let value): home = value
        case .integration(let id, let value): Self.fold(&integrations, id: id, value: value)
        case .device(let id, let value): Self.fold(&devices, id: id, value: value)
        case .group(let id, let value): Self.fold(&groups, id: id, value: value)
        case .automation(let id, let value): Self.fold(&automations, id: id, value: value)
        case .scene(let id, let value): Self.fold(&scenes, id: id, value: value)
        case .collection(let id, let value): Self.fold(&collections, id: id, value: value)
        case .unknown: break
        }
    }

    private static func fold<Document: Identifiable>(_ list: inout [Document], id: String, value: Document?)
    where Document.ID == String {
        let index = list.firstIndex { $0.id == id }
        switch (index, value) {
        case (let index?, let value?): list[index] = value
        case (let index?, nil): list.remove(at: index)
        case (nil, let value?): list.append(value)
        case (nil, nil): break
        }
    }
}

/// The `data` of a `change` event: `{"type", "id"?, "value"}`, where a null value means gone.
enum DocumentChange: Decodable, Equatable {
    case home(Home)
    case integration(id: String, Integration?)
    case device(id: String, Device?)
    case group(id: String, LightGroup?)
    case automation(id: String, Automation?)
    case scene(id: String, LightScene?)
    case collection(id: String, SceneCollection?)
    case unknown

    private enum CodingKeys: String, CodingKey {
        case type, id, value
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let type = try container.decode(String.self, forKey: .type)
        let id = try container.decodeIfPresent(String.self, forKey: .id) ?? ""
        func value<Document: Decodable>(_: Document.Type) throws -> Document? {
            try container.decodeIfPresent(Document.self, forKey: .value)
        }
        switch type {
        case "home": self = try value(Home.self).map(DocumentChange.home) ?? .unknown
        case "integrations": self = .integration(id: id, try value(Integration.self))
        case "devices": self = .device(id: id, try value(Device.self))
        case "groups": self = .group(id: id, try value(LightGroup.self))
        case "automations": self = .automation(id: id, try value(Automation.self))
        case "scenes": self = .scene(id: id, try value(LightScene.self))
        case "collections": self = .collection(id: id, try value(SceneCollection.self))
        default: self = .unknown
        }
    }
}

/// A list whose items are decoded one by one, dropping those that do not fit, so one document
/// this build cannot read never costs the whole snapshot.
struct LossyList<Element: Decodable>: Decodable {
    var items: [Element] = []

    private struct Anything: Decodable {}

    init(from decoder: Decoder) throws {
        var container = try decoder.unkeyedContainer()
        while !container.isAtEnd {
            if let item = try? container.decode(Element.self) {
                items.append(item)
            } else {
                // A failed decode does not advance the container: step over the item.
                _ = try? container.decode(Anything.self)
            }
        }
    }
}
