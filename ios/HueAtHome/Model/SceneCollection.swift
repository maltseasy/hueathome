import Foundation

/// A scene collection: some rooms and the scenes a pad goes through there (`Collection` in src/api.js). A button
/// picks one, its lights blink, and the button's other presses step through its scenes.
struct SceneCollection: Decodable, Equatable, Identifiable {
    /// One of its scenes: a saved scene by its id, or a white for all its lights under a name.
    struct Entry: Decodable, Equatable, Identifiable {
        var scene: String?
        var name: String?
        /// A white's `kelvin` and, where it sets one, `brightness`.
        var set: Values?

        /// What tells two of a collection apart: a saved scene's id, a white's name.
        var id: String { scene ?? "white:\(name ?? "")" }

        /// As a collection is sent.
        var json: JSONValue {
            if let scene { return .object(["scene": .string(scene)]) }
            return .object(["name": .string(name ?? ""), "set": .object(set ?? [:])])
        }
    }

    let id: String
    var name: String
    /// The rooms whose lights it switches: their ids, or `all`.
    var groups: [String]
    /// The rooms whose lights only follow along: they blink and take a white or a dimming while they are on.
    var along: [String]
    /// In the order they are gone through.
    var scenes: [Entry]
    /// The buttons that picked it last.
    var pickedBy: [String]

    private enum CodingKeys: String, CodingKey {
        case id, name, groups, along, scenes, pickedBy
    }

    init(
        id: String, name: String, groups: [String], along: [String] = [], scenes: [Entry] = [], pickedBy: [String] = []
    ) {
        self.id = id
        self.name = name
        self.groups = groups
        self.along = along
        self.scenes = scenes
        self.pickedBy = pickedBy
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        name = try container.decodeIfPresent(String.self, forKey: .name) ?? ""
        groups = try container.decodeIfPresent([String].self, forKey: .groups) ?? []
        along = try container.decodeIfPresent([String].self, forKey: .along) ?? []
        scenes = try container.decodeIfPresent(LossyList<Entry>.self, forKey: .scenes)?.items ?? []
        pickedBy = try container.decodeIfPresent([String].self, forKey: .pickedBy) ?? []
    }
}
