import Foundation

/// One scene collection on a line under Automations: how many scenes, its rooms, which pad has it picked
/// (`Collections` in web/Collections.jsx).
struct CollectionRow: Equatable, Identifiable {
    var id: String
    /// "8", with "scenes" under it.
    var count: String
    var unit: String
    var name: String
    /// "Bedroom · Bathroom follows along".
    var rooms: String
    /// "Picked on Pad · Evening, Bright, Relax".
    var detail: String
}

/// What is drawn of one of a collection's scenes: its name and its colours, a white's as a preset's (`drawn`).
struct CollectionSceneLook: Equatable, Identifiable {
    var entry: SceneCollection.Entry
    var name: String
    /// What it is filled with and the ink that reads on that; none for a scene that is gone.
    var solid: String?
    var ink: String?
    /// A saved scene's colours: the bar under its name has each where there are several.
    var glow: Glow?

    var id: String { entry.id }
}

/// The words and the form of scene collections (web/Collections.jsx). Pure, so what is said and what is sent are
/// tested.
enum CollectionsLayout {
    static let all = "all"
    static let followsHelp =
        "A room that follows along blinks with the others, and takes a white or a dimming while its lights are on. Nothing here switches it on or off: its sensor does."
    static let scenesHelp =
        "A scene is made under its room’s scenes, on Home. The first step is always the lights as they were, and back from that is off."
    static let none =
        "No scene collection yet. A collection is some rooms and the scenes to go through there: a pad’s keys pick one and step through it."

    /// A collection's rooms in words: "Bedroom, Foyer · Bathroom follows along" (`roomsOf`).
    static func roomsText(groups: [String], along: [String], in snapshot: Snapshot) -> String {
        func named(_ ids: [String]) -> String {
            ids.map { id in id == all ? Targets.allLightsName : snapshot.groups.first { $0.id == id }?.name ?? "" }
                .joined(separator: ", ")
        }
        let follows = along.isEmpty ? nil : "\(named(along)) follow\(along.count == 1 ? "s" : "") along"
        return [named(groups), follows].compactMap { $0 }.joined(separator: " · ")
    }

    static func look(_ entry: SceneCollection.Entry, in snapshot: Snapshot) -> CollectionSceneLook {
        if let scene = snapshot.scenes.first(where: { $0.id == entry.scene }) {
            let glow = SceneLayout.glow(of: scene)
            return CollectionSceneLook(entry: entry, name: scene.name, solid: glow.solid, ink: glow.ink, glow: glow)
        }
        guard let kelvin = entry.set?.kelvin else {
            return CollectionSceneLook(entry: entry, name: entry.name ?? "A deleted scene")
        }
        let tint = Glow.tint(kelvin: kelvin, brightness: entry.set?.brightness ?? 100)
        return CollectionSceneLook(entry: entry, name: entry.name ?? "", solid: tint.solid, ink: tint.ink)
    }

    /// "Picked on Pad", where a button has it picked.
    static func pickedOn(_ collection: SceneCollection, in snapshot: Snapshot) -> String? {
        let pads = snapshot.devices.filter { collection.pickedBy.contains($0.id) }.map(\.name)
        return pads.isEmpty ? nil : "Picked on \(pads.joined(separator: ", "))"
    }

    static func rows(_ snapshot: Snapshot) -> [CollectionRow] {
        snapshot.collections.map { each in
            let names = each.scenes.map { look($0, in: snapshot).name }.joined(separator: ", ")
            return CollectionRow(
                id: each.id, count: String(each.scenes.count), unit: each.scenes.count == 1 ? "scene" : "scenes",
                name: each.name, rooms: roomsText(groups: each.groups, along: each.along, in: snapshot),
                detail: [pickedOn(each, in: snapshot), names.nonEmpty].compactMap { $0 }.joined(separator: " · "))
        }
    }

    /// The rooms a collection can switch: the whole home, and each room with something in it.
    static func rooms(_ snapshot: Snapshot) -> [ChoiceOption] {
        [ChoiceOption(value: all, label: Targets.allLightsName)]
            + snapshot.groups.filter { !$0.deviceIds.isEmpty }.map { ChoiceOption(value: $0.id, label: $0.name) }
    }
}

/// A scene collection as its panel holds it (`Editor` in web/Collections.jsx).
struct CollectionForm: Equatable {
    var name = ""
    var groups: [String] = []
    var along: [String] = []
    var scenes: [SceneCollection.Entry] = []

    init() {}

    init(_ collection: SceneCollection) {
        name = collection.name
        groups = collection.groups
        along = collection.along
        scenes = collection.scenes
    }

    var whole: Bool { groups.contains(CollectionsLayout.all) }

    /// The rooms that can follow along: those it does not switch.
    func followers(_ snapshot: Snapshot) -> [ChoiceOption] {
        CollectionsLayout.rooms(snapshot).filter { $0.value != CollectionsLayout.all && !groups.contains($0.value) }
    }

    /// Chooses the rooms it switches. The whole home is every room: chosen, it stands alone, and a room chosen after
    /// it takes its place. A room it switches no longer follows along, and a scene of a room that went goes too; a
    /// scene of the whole home that it holds is one it kept itself, and stays (`within`).
    mutating func choose(rooms chosen: [String], in snapshot: Snapshot) {
        let all = CollectionsLayout.all
        let next = chosen.contains(all) && !whole ? [all] : chosen.filter { $0 != all }
        along = along.filter { !next.contains($0) }
        scenes = scenes.filter { entry in
            guard let scene = entry.scene else { return true }
            guard let room = snapshot.scenes.first(where: { $0.id == scene })?.group else { return next.contains(all) }
            return next.contains(all) || room == all || next.contains(room)
        }
        groups = next
    }

    /// What can be added: the saved scenes of its rooms by name, then the whites, less what it has already.
    func more(in snapshot: Snapshot) -> [SceneCollection.Entry] {
        let saved = snapshot.scenes.filter { whole || groups.contains($0.group) }
            .sorted { a, b in
                let order = a.name.compare(b.name, options: .numeric, locale: .current)
                return order == .orderedSame ? a.id < b.id : order == .orderedAscending
            }
            .map { SceneCollection.Entry(scene: $0.id) }
        let whites = SheetLayout.presets.map { preset in
            SceneCollection.Entry(
                name: preset.name,
                set: ["kelvin": .number(Double(preset.kelvin)), "brightness": .number(Double(preset.brightness))])
        }
        return (saved + whites).filter { entry in !scenes.contains { $0.id == entry.id } }
    }

    /// Moves a scene one place earlier (-1) or later (1).
    mutating func move(_ index: Int, by step: Int) {
        guard scenes.indices.contains(index), scenes.indices.contains(index + step) else { return }
        scenes.swapAt(index, index + step)
    }

    var canSave: Bool { !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !groups.isEmpty }

    /// The body `POST /collections` and `PATCH /collections/{id}` take.
    var body: JSONValue {
        .object([
            "name": .string(NameField.limited(name.trimmingCharacters(in: .whitespacesAndNewlines))),
            "groups": .array(groups.map(JSONValue.string)), "along": .array(along.map(JSONValue.string)),
            "scenes": .array(scenes.map(\.json)),
        ])
    }
}
