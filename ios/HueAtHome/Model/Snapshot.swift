import Foundation

/// A room or zone (docs/api.md, "Groups").
struct LightGroup: Decodable, Equatable, Identifiable {
    let id: String
    var name: String
    /// `room` or `zone`. Anything that is not a room is shown with the zones.
    var type: String
    var deviceIds: [String]

    var isRoom: Bool { type == "room" }
}

/// How the lights of a room, a zone or `all` looked when it was saved (docs/api.md, "Scenes").
struct LightScene: Decodable, Equatable, Identifiable {
    let id: String
    var name: String
    var groupId: String
    var states: [String: Values]?

    /// A scene that holds a loop moves: its chip carries the play mark.
    var isDynamic: Bool { (states ?? [:]).values.contains { $0.loop != nil } }
}

/// One driver, and whether a person has to do something about it (docs/api.md, "Integrations").
struct Integration: Decodable, Equatable, Identifiable {
    let id: String
    var name: String
    /// `setup`, `ok` or `unreachable`.
    var status: String
    var message: String?

    var needsAttention: Bool { status != "ok" }
}

/// The part of the home document this app reads.
struct Home: Decodable, Equatable {
    var version: String?
}

/// Everything the server knows, as its event stream sends it first on every connection.
struct Snapshot: Decodable, Equatable {
    var home = Home()
    var integrations: [Integration] = []
    var devices: [Device] = []
    var groups: [LightGroup] = []
    var scenes: [LightScene] = []

    private enum CodingKeys: String, CodingKey {
        case home, integrations, devices, groups, scenes
    }

    init() {}

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        home = (try? container.decode(Home.self, forKey: .home)) ?? Home()
        integrations = try container.decodeIfPresent(LossyList<Integration>.self, forKey: .integrations)?.items ?? []
        devices = try container.decodeIfPresent(LossyList<Device>.self, forKey: .devices)?.items ?? []
        groups = try container.decodeIfPresent(LossyList<LightGroup>.self, forKey: .groups)?.items ?? []
        scenes = try container.decodeIfPresent(LossyList<LightScene>.self, forKey: .scenes)?.items ?? []
    }

    /// Folds one `change` event in (docs/api.md, "Live updates"): a whole document, or its removal.
    /// A type this app does not keep (automations, people, one added later) is ignored.
    mutating func apply(_ change: DocumentChange) {
        switch change {
        case .home(let value): home = value
        case .integration(let id, let value): Self.fold(&integrations, id: id, value: value)
        case .device(let id, let value): Self.fold(&devices, id: id, value: value)
        case .group(let id, let value): Self.fold(&groups, id: id, value: value)
        case .scene(let id, let value): Self.fold(&scenes, id: id, value: value)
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
    case scene(id: String, LightScene?)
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
        case "scenes": self = .scene(id: id, try value(LightScene.self))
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
