import Foundation

/// What the scene panel is about: a saved scene, or one yet to be made for a room or for the whole home
/// (`{scene: id}` and `{scene: 'new', group}` of web/App.jsx).
struct SceneTarget: Hashable {
    /// The saved scene's id; nil for a new one.
    var scene: String?
    /// Its room's id, or `all`: where a new scene is made, and where the way back goes.
    var group: String

    static func new(in group: String) -> SceneTarget { SceneTarget(scene: nil, group: group) }
}

/// A scene as a tile in its colours (`SceneTile` in web/Scenes.jsx).
struct SceneTileModel: Identifiable, Equatable {
    var id: String
    var name: String
    /// Under the name: that it moves, and the words it was made from: "Moves · A slow sunset".
    var about: String
    /// Beside the square button while its colours move; nothing else says it.
    var level: String
    var playing: Bool
    var glow: Glow
    /// What a tap on the tile opens.
    var opens: SceneTarget
}

/// Where a light stands in a scene: lit with a look, off, or left as it is (the scene says nothing of it).
enum ScenePlace: String, CaseIterable, Equatable {
    case lit, off, left

    /// What the three-way switch says.
    var label: String {
        switch self {
        case .lit: "Lit"
        case .off: "Off"
        case .left: "Left as it is"
        }
    }
}

/// One light a scene may set, as the builder shows it: its name and what the scene will do to it.
struct SceneLook: Identifiable, Equatable {
    /// The light's id.
    var id: String
    var name: String
    /// "Colour · 80%", "2,700 K · 40%", "Off", or "Left as it is".
    var about: String
    var place: ScenePlace
    var glow: Glow
}

/// What the panel of a scene shows above all: its name (or "New scene") and the room it is of.
struct SceneSubject: Equatable {
    /// Nil for a scene yet to be made.
    var scene: LightScene?
    var group: String
    var title: String
    /// The room's name, or "Whole home": under the title, and on the way back.
    var about: String
}

/// Which request of the builder is on its way: one at a time.
enum SceneBusy: Equatable {
    case write, take, tryOut, save

    /// What is being waited for, said next to the button that asked (`waits` in web/Scenes.jsx).
    var words: String {
        switch self {
        case .write: "Working out a look for each light…"
        case .take: "Reading the lights…"
        case .tryOut: "Setting the lights…"
        case .save: "Saving…"
        }
    }
}

/// What the scenes say and offer, as the page works it out (web/Scenes.jsx). Pure, so every word has a test.
enum SceneLayout {
    /// The colours a scene is made of: up to five.
    static let mostColors = 5
    /// What each new colour of the palette starts as (`add` in `Palette`).
    static let startColors = ["#ff7a3d", "#ffc37a", "#b06bff", "#2f6bff", "#19c37d"]
    /// The server's limit on the words a scene was made from, counted in code points.
    static let longestAbout = 500
    /// How fast colours move when moving is first switched on.
    static let startSpeed = 50
    /// What the whole home is called, where a scene says whose it is.
    static let wholeHome = "Whole home"
    /// The connection that writes scenes.
    static let writerID = "claude"

    // ---- the tiles ----

    /// The scenes of a room, or of the whole home (`all`), by name.
    static func scenes(of group: String, in snapshot: Snapshot) -> [LightScene] {
        snapshot.scenes.filter { $0.group == group }.sorted { a, b in
            switch a.name.compare(b.name, options: .numeric, locale: .current) {
            case .orderedAscending: true
            case .orderedDescending: false
            case .orderedSame: a.id < b.id
            }
        }
    }

    static func tiles(of group: String, in snapshot: Snapshot) -> [SceneTileModel] {
        scenes(of: group, in: snapshot).map(tile)
    }

    static func tile(_ scene: LightScene) -> SceneTileModel {
        SceneTileModel(
            id: scene.id, name: scene.name,
            about: [scene.dynamic == nil ? nil : "Moves", scene.about.nonEmpty].compactMap { $0 }.joined(separator: " · "),
            level: scene.playing ? "Moving" : "", playing: scene.playing, glow: glow(of: scene),
            opens: SceneTarget(scene: scene.id, group: scene.group))
    }

    /// What the square button says (the page's label).
    static func button(_ scene: String, moving: Bool) -> String {
        "\(scene): \(moving ? "stop" : "show on the lights")"
    }

    // ---- colours ----

    /// What a scene looks like: its palette, or without one what its lights show (`looks` in web/Scenes.jsx).
    static func glow(of scene: LightScene) -> Glow {
        if !scene.colors.isEmpty { return Glow(scene.colors.flatMap { showing(color: $0, kelvin: nil, segments: nil) }) }
        return Glow(
            scene.lights.filter { $0.set["on"]?.boolValue != false }
                .flatMap { showing(color: $0.set.color, kelvin: $0.set.kelvin, segments: $0.set.segments) })
    }

    /// What one light of a scene shows: nothing while it is to be off.
    static func glow(showing set: Values) -> Glow {
        set["on"]?.boolValue == false ? Glow([]) : Glow(showing(color: set.color, kelvin: set.kelvin, segments: set.segments))
    }

    /// A look as lights that show it, for `Glow`: one for each colour of a ring (`showing` in web/Scenes.jsx).
    private static func showing(color: String?, kelvin: Int?, segments: [String]?) -> [Device] {
        let colors = segments.map { $0.map(Optional.some) } ?? [color]
        return colors.enumerated().map { index, hex in
            var state: Values = ["on": .bool(true)]
            if let kelvin { state["kelvin"] = .number(Double(kelvin)) }
            if let hex { state["color"] = .string(hex) }
            return Device(id: "look-\(index)", name: "", state: state)
        }
    }

    /// A look in a few words: "Colour · 80%", "2,700 K · 40%", "Candle", "Off" (`said` in web/Scenes.jsx).
    static func said(_ set: Values, locale: Locale = .current) -> String {
        if set["on"]?.boolValue == false { return "Off" }
        let look: String? =
            if lively(set), let effect = set.effect {
                Words.capitalised(effect)
            } else if let segments = set.segments {
                // A ring that is all the one colour reads as one colour does (`several`).
                Set(segments).count > 1 ? "\(Set(segments).count) colours" : "Colour"
            } else if let kelvin = set.kelvin, kelvin != 0 {
                "\(Words.whole(kelvin, locale: locale)) K"
            } else if set.color != nil {
                "Colour"
            } else {
                nil
            }
        let line = [look, set.brightness.map { "\($0)%" }].compactMap { $0 }.joined(separator: " · ")
        return line.isEmpty ? "On" : line
    }

    /// How fast the colours move, in a word.
    static func speedWord(_ speed: Int) -> String {
        speed < 34 ? "slow" : speed < 67 ? "steady" : "quick"
    }

    // ---- what the panel is about ----

    /// The room a scene is of, as the panel names it; nil when it is gone.
    static func roomName(_ group: String, in snapshot: Snapshot) -> String? {
        group == TargetRef.allID ? wholeHome : snapshot.groups.first { $0.id == group }?.name
    }

    /// The scene the panel is about, with its room; nil when either is gone, which leaves the panel.
    static func subject(_ target: SceneTarget, in snapshot: Snapshot) -> SceneSubject? {
        let scene = target.scene.flatMap { id in snapshot.scenes.first { $0.id == id } }
        if target.scene != nil && scene == nil { return nil }
        let group = scene?.group ?? target.group
        guard let room = roomName(group, in: snapshot) else { return nil }
        return SceneSubject(scene: scene, group: group, title: scene?.name ?? "New scene", about: room)
    }

    /// The scene writer, among the connections, if the server has one.
    static func writer(in snapshot: Snapshot) -> Integration? {
        snapshot.integrations.first { $0.id == writerID }
    }

    /// In place of "Write the scene" while the writer is not set up (`writer.message` and where to put it right).
    static func notSetUp(_ writer: Integration) -> String {
        [writer.message?.nonEmpty, "It is under Claude in Settings."].compactMap { $0 }.joined(separator: " ")
    }

    /// Under "Lights": what can be done with them (`helper` of web/Scenes.jsx).
    static func lightsHelp(kept: Int, hasWriter: Bool) -> String {
        (kept == 0 ? "Nothing yet. " : "") + (hasWriter ? "Have the scene written, take" : "Take")
            + " the lights as they are, or tap a light to set it."
    }

    // ---- setting a light by hand ----

    /// What a light shows is one of these, as the server keeps it (`LOOKS`).
    static let looks = ["segments", "effect", "color", "kelvin"]

    /// Every light a scene of this room (or of the whole home) may set, a lamp before its parts (`all` in
    /// web/Scenes.jsx): the room's lights, never its sensors or humidifiers; for `all` the lights without a parent.
    static func settable(in group: String, of snapshot: Snapshot) -> [Device] {
        let room = snapshot.groups.first { $0.id == group }
        let tops = snapshot.devices.filter { device in
            guard device.parent == nil else { return false }
            return group == TargetRef.allID ? device.kind == "light" : device.isLight && room?.deviceIds.contains(device.id) == true
        }.sorted(by: HomeLayout.byName)
        return tops.flatMap { top in [top] + snapshot.devices.filter { $0.parent == top.id } }
    }

    /// A look without what a light shows: its brightness and the like stay (`unlooked`).
    static func unlooked(_ set: Values) -> Values {
        set.filter { !looks.contains($0.key) }
    }

    /// Whether a look runs an effect: `none` is kept in a look to end one that runs, and is none (`lively`).
    static func lively(_ set: Values) -> Bool {
        guard let effect = set.effect else { return false }
        return !effect.isEmpty && effect != "none"
    }

    /// Whether a set gives its light a look of its own: a white, a colour, a ring or an effect, and not "off"
    /// (`looked`).
    static func looked(_ set: Values) -> Bool {
        guard set["on"]?.boolValue != false else { return false }
        return looks.contains { key in set[key].map { $0 != .string("none") && truthy($0) } ?? false }
    }

    /// A look with a change to it: a new white, colour, ring or effect takes the place of the one there was; it is
    /// never off. An effect set to none stays in the look, so that it ends the effect on the light (`relook`).
    static func relook(_ set: Values, with change: Change) -> Values {
        var next = (looked(change) ? unlooked(set) : set).merging(change) { _, new in new }
        next["on"] = nil
        return next
    }

    /// What JavaScript calls a value that is there: not null, false, 0 or "".
    private static func truthy(_ value: JSONValue) -> Bool {
        switch value {
        case .null: false
        case .bool(let flag): flag
        case .number(let number): number != 0
        case .string(let text): !text.isEmpty
        default: true
        }
    }

    /// A look as its light can take it: without what it cannot be sent (what it lacks, or only reports), a white
    /// within its range (`suited`).
    static func suited(_ light: Device, _ set: Values) -> Values {
        var next = set.filter { $0.key == "on" || light.capabilities[$0.key].isWritable }
        if let kelvin = next.kelvin, kelvin != 0 {
            let range = light.capabilities["kelvin"]
            let fitted = min(max(Double(kelvin), range?.min ?? Double(kelvin)), range?.max ?? Double(kelvin))
            next["kelvin"] = .number(fitted)
        }
        return next
    }

    /// A light as it is now, as a look (`asItIs`): its brightness, and what it shows, as the light can be set.
    static func asItIs(_ device: Device) -> Values {
        let state = device.state
        var look: Values = [:]
        if lively(state), let effect = state.effect {
            look["effect"] = .string(effect)
        } else if let segments = state["segments"], let colors = segments.arrayValue, !colors.isEmpty {
            look["segments"] = segments
        } else if let kelvin = state.kelvin, kelvin != 0 {
            look["kelvin"] = .number(Double(kelvin))
        } else if let color = state.color, !color.isEmpty {
            look["color"] = .string(color)
        }
        if let brightness = state.brightness, brightness != 0 { look["brightness"] = .number(Double(brightness)) }
        return suited(device, look)
    }

    /// A look as the state the light's controls show (`asState`): lit, whatever is not said at its start. A white,
    /// or a ring, is a colour too: the colour field and a ring's untouched segments start from it.
    static func asState(_ set: Values) -> Values {
        var state: Values = [
            "on": .bool(true), "brightness": .number(Double(set.brightness ?? 100)),
            "effect": .string(set.effect ?? "none"), "speed": .number(Double(set.speed ?? 50)),
        ]
        for key in ["kelvin", "color", "segments"] { state[key] = set[key] }
        let ofWhite = set.kelvin.flatMap { $0 != 0 ? white(kelvin: $0) : nil }
        if let color = set.color ?? ofWhite ?? set.segments?.first { state["color"] = .string(color) }
        return state
    }

    /// The colour of a white of this temperature: what chroma-js gives the page for it, to the digit, so that
    /// the page and the app start the colour field from the same place.
    static func white(kelvin: Int) -> String {
        let temp = Double(kelvin) / 100
        let red: Double
        let green: Double
        let blue: Double
        if temp < 66 {
            red = 255
            green = temp < 6 ? 0 : -155.25485562709179 - 0.44596950469579133 * (temp - 2) + 104.49216199393888 * log(temp - 2)
            blue = temp < 20 ? 0 : -254.76935184120902 + 0.8274096064007395 * (temp - 10) + 115.67994401066147 * log(temp - 10)
        } else {
            red = 351.97690566805693 + 0.114206453784165 * (temp - 55) - 40.25366309332127 * log(temp - 55)
            green = 325.4494125711974 + 0.07943456536662342 * (temp - 50) - 28.0852963507957 * log(temp - 50)
            blue = 255
        }
        func channel(_ value: Double) -> String {
            let byte = Int(min(max(value, 0), 255).rounded())
            return (byte < 16 ? "0" : "") + String(byte, radix: 16)
        }
        return "#" + channel(red) + channel(green) + channel(blue)
    }

    /// Where a light stands, from its look in the scene.
    static func place(of set: Values?) -> ScenePlace {
        guard let set else { return .left }
        return set["on"]?.boolValue == false ? .off : .lit
    }

    /// A light's name in the builder: a lamp's part by what it is ("Ring"), since it comes right after its lamp
    /// (`nameOf` in web/Scenes.jsx).
    static func name(of light: Device, among all: [Device]) -> String {
        guard let lamp = all.first(where: { $0.id == light.parent }) else { return light.name }
        return Words.partName(light, of: lamp.name, among: all.filter { $0.parent == lamp.id })
    }

    /// What one light's editor is headed with: a part's lamp before what the part is (`title`).
    static func title(of light: Device, among all: [Device]) -> String {
        let lamp = all.first { $0.id == light.parent }?.name
        return [lamp, name(of: light, among: all)].compactMap { $0 }.joined(separator: " · ")
    }

    /// What a lit light's controls are about: the light as the scene would have it, in the controls' words.
    static func target(_ light: Device, set: Values) -> ResolvedTarget {
        ResolvedTarget(
            ref: .device(light.id), name: light.name, capabilities: light.capabilities, state: asState(set), lit: true,
            reachable: true, device: light)
    }

    /// Cut to the server's limit, whole characters only.
    static func limited(_ text: String, to longest: Int) -> String {
        var kept = ""
        var points = 0
        for character in text {
            points += character.unicodeScalars.count
            if points > longest { break }
            kept.append(character)
        }
        return kept
    }
}

/// A scene as the builder holds it while it is made or changed (`draft` in `SceneBody`, web/Scenes.jsx).
struct SceneDraft: Equatable {
    var name = ""
    /// The words the scene writer is given.
    var about = ""
    var colors: [String] = []
    var lights: [LightScene.Light] = []
    var brightness = 100
    /// How fast its colours move; nil while it stays still.
    var speed: Int?

    init() {}

    init(_ scene: LightScene) {
        name = scene.name
        about = scene.about
        colors = scene.colors
        lights = scene.lights
        brightness = scene.brightness
        speed = scene.dynamic?.speed
    }

    var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    var trimmedAbout: String { about.trimmingCharacters(in: .whitespacesAndNewlines) }

    // ---- the palette ----

    /// Adds the next colour of the page's five, and says which it is, to be edited. Nil while there are five.
    mutating func addColor() -> Int? {
        guard colors.count < SceneLayout.mostColors else { return nil }
        colors.append(SceneLayout.startColors[colors.count])
        return colors.count - 1
    }

    mutating func setColor(_ hex: String, at index: Int) {
        guard colors.indices.contains(index) else { return }
        colors[index] = hex
    }

    mutating func removeColor(at index: Int) {
        guard colors.indices.contains(index) else { return }
        colors.remove(at: index)
    }

    // ---- what it moves like ----

    var moves: Bool { speed != nil }

    /// Switched on it starts at a steady speed, as the page has it.
    mutating func move(_ on: Bool) {
        speed = on ? speed ?? SceneLayout.startSpeed : nil
    }

    // ---- the lights ----

    /// The looks of lights a scene of this room may still set (`kept`): the others are let go.
    func kept(among all: [Device]) -> [LightScene.Light] {
        lights.filter { light in all.contains { $0.id == light.device } }
    }

    /// The look a light has in the scene; nil while it is left as it is.
    func look(of light: Device, among all: [Device]) -> Values? {
        kept(among: all).first { $0.device == light.id }?.set
    }

    /// Every light the scene may set, and what the scene will do to it.
    func looks(among all: [Device]) -> [SceneLook] {
        let kept = kept(among: all)
        return all.map { light in
            let set = kept.first { $0.device == light.id }?.set
            return SceneLook(
                id: light.id, name: SceneLayout.name(of: light, among: all),
                about: set.map { SceneLayout.said($0) } ?? "Left as it is",
                place: SceneLayout.place(of: set), glow: set.map(SceneLayout.glow(showing:)) ?? Glow([]))
        }
    }

    /// Gives one light its look (nil: it is left as it is), fitted to the light, and answers what to show on that
    /// light now, if anything. `edit` is what was changed about it. A lamp and its parts are one thing: a lamp that
    /// goes off takes its parts' looks along, a new look of its own covers theirs (one a part has switched off stays
    /// off), a part that is given a look takes the lamp's own away, and a part that is lit lights its lamp (`put`).
    @discardableResult
    mutating func put(_ light: Device, _ set: Values?, edit: Values? = nil, among all: [Device]) -> JSONValue? {
        let next = set.map { SceneLayout.suited(light, $0) }
        let off = next?["on"]?.boolValue == false
        let fresh = SceneLayout.looked(edit ?? set ?? [:])
        let parts = all.filter { $0.parent == light.id }.map(\.id)
        var others: [LightScene.Light] = []
        for each in kept(among: all) where each.device != light.id {
            let isOff = each.set["on"]?.boolValue == false
            if parts.contains(each.device), off || (fresh && !isOff) { continue }
            if each.device == light.parent, next != nil, !off {
                if isOff { continue }
                if fresh {
                    others.append(LightScene.Light(device: each.device, set: SceneLayout.unlooked(each.set)))
                    continue
                }
            }
            others.append(each)
        }
        lights = others + (next.map { [LightScene.Light(device: light.id, set: $0)] } ?? [])
        return next.map { trial(of: LightScene.Light(device: light.id, set: $0)) }
    }

    /// A light is set lit, off or left as it is (`place`). One switched off keeps its look for when it is lit
    /// again; with no look at all, lit takes the light as it is now.
    @discardableResult
    mutating func place(_ place: ScenePlace, of light: Device, among all: [Device]) -> JSONValue? {
        let held = look(of: light, among: all)
        var own = held ?? [:]
        own["on"] = nil
        switch place {
        case .left: return put(light, nil, among: all)
        case .off: return put(light, own.merging(["on": .bool(false)]) { _, new in new }, among: all)
        case .lit: return put(light, held == nil ? SceneLayout.asItIs(light) : own, among: all)
        }
    }

    /// A lit light's controls changed something of its look.
    @discardableResult
    mutating func relook(_ light: Device, _ change: Change, among all: [Device]) -> JSONValue? {
        put(light, SceneLayout.relook(look(of: light, among: all) ?? [:], with: change), edit: change, among: all)
    }

    /// What the scene writer or the lights as they are now gave: the palette where it came with one, and the
    /// looks for the lights.
    mutating func apply(_ looks: SceneLooks) {
        if let colors = looks.colors { self.colors = colors }
        if let lights = looks.lights { self.lights = lights }
    }

    // ---- what can be done ----

    /// "Write the scene" needs some words to write from.
    var canWrite: Bool { !trimmedAbout.isEmpty }

    /// Save needs a name and at least one look of a light that is still there.
    func canSave(kept: Int) -> Bool { !trimmedName.isEmpty && kept > 0 }

    /// Beside Save while it cannot be pressed.
    func saveHelp(kept: Int) -> String? {
        if trimmedName.isEmpty { return "Give it a name." }
        return kept == 0 ? "It has no lights yet." : nil
    }

    // ---- what is sent ----

    /// `POST /scenes` or `PATCH /scenes/:id`: the whole scene, with the looks of the lights it may still set.
    func body(group: String, kept: [LightScene.Light]) -> JSONValue {
        .object([
            "name": .string(trimmedName), "group": .string(group), "about": .string(trimmedAbout),
            "colors": .array(colors.map(JSONValue.string)), "lights": .array(kept.map(\.json)),
            "brightness": .number(Double(brightness)),
            "dynamic": speed.map { .object(["speed": .number(Double($0))]) } ?? .null,
        ])
    }

    /// `POST /scenes/draft`: have the writer make the looks from the words and colours. Nothing is saved or shown.
    func wish(group: String) -> JSONValue {
        .object(["group": .string(group), "about": .string(trimmedAbout), "colors": .array(colors.map(JSONValue.string))])
    }

    /// `POST /scenes/try`: show these looks as the scene would, unsaved.
    func trial(of lights: [LightScene.Light]) -> JSONValue {
        .object(["lights": .array(lights.map(\.json)), "brightness": .number(Double(brightness))])
    }

    func trial(of light: LightScene.Light) -> JSONValue { trial(of: [light]) }
}
