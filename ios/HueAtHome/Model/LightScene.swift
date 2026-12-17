import Foundation

/// A scene: a look for each light of a room (or of `all`), saved under a name and shown with one tap (README,
/// "API"; `Scene` in src/api.js). Named `LightScene` because SwiftUI has a `Scene` of its own.
struct LightScene: Decodable, Equatable, Identifiable {
    /// What one light of the scene is given: its `set`, as the server keeps it (on unless it says `on: false`).
    struct Light: Decodable, Equatable {
        var device: String
        var set: Values

        /// As a scene is sent.
        var json: JSONValue { .object(["device": .string(device), "set": .object(set)]) }
    }

    /// How its colours move from light to light: `speed` from 0 (a step a minute) to 100 (one every three seconds).
    struct Dynamic: Decodable, Equatable {
        var speed: Int
    }

    let id: String
    var name: String
    /// A room's id, or `all`.
    var group: String
    var lights: [Light]
    /// The percent of each light's own brightness it is shown at.
    var brightness: Int
    /// The palette it was made from, up to five.
    var colors: [String]
    /// The words it was made from.
    var about: String
    var dynamic: Dynamic?
    /// True only while its colours are moving.
    var playing: Bool

    private enum CodingKeys: String, CodingKey {
        case id, name, group, lights, brightness, colors, about, dynamic, playing
    }

    init(
        id: String, name: String, group: String, lights: [Light] = [], brightness: Int = 100, colors: [String] = [],
        about: String = "", dynamic: Dynamic? = nil, playing: Bool = false
    ) {
        self.id = id
        self.name = name
        self.group = group
        self.lights = lights
        self.brightness = brightness
        self.colors = colors
        self.about = about
        self.dynamic = dynamic
        self.playing = playing
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        name = try container.decodeIfPresent(String.self, forKey: .name) ?? ""
        group = try container.decode(String.self, forKey: .group)
        lights = try container.decodeIfPresent(LossyList<Light>.self, forKey: .lights)?.items ?? []
        brightness = try container.decodeIfPresent(Int.self, forKey: .brightness) ?? 100
        colors = try container.decodeIfPresent([String].self, forKey: .colors) ?? []
        about = try container.decodeIfPresent(String.self, forKey: .about) ?? ""
        dynamic = try container.decodeIfPresent(Dynamic.self, forKey: .dynamic)
        playing = try container.decodeIfPresent(Bool.self, forKey: .playing) ?? false
    }
}

/// What `POST /scenes/draft` and `/scenes/capture` answer: the looks for the lights, and for a written scene its
/// palette. Either may be missing.
struct SceneLooks: Decodable, Equatable {
    var colors: [String]?
    var lights: [LightScene.Light]?

    private enum CodingKeys: String, CodingKey {
        case colors, lights
    }

    init(colors: [String]? = nil, lights: [LightScene.Light]? = nil) {
        self.colors = colors
        self.lights = lights
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        colors = try container.decodeIfPresent([String].self, forKey: .colors)
        lights = try container.decodeIfPresent(LossyList<LightScene.Light>.self, forKey: .lights)?.items
    }
}
