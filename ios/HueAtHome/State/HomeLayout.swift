import Foundation

/// A light, a humidifier or a room, as one tile that glows in its lights' colours (web/Tile.jsx).
struct TileModel: Identifiable, Equatable {
    /// The target with what it can do: a light whose abilities change is a new tile.
    let id: String
    /// What a power button and a drag send to.
    var ref: TargetRef
    /// What a tap opens: a room with one light is that light.
    var opens: TargetRef
    var name: String
    /// Under the name: the bulb, or how many are on.
    var about: String
    /// `about` says when a timer switches it off.
    var timed = false
    /// The lights it shows, that answer.
    var lights: [Device]
    /// False for a tile whose lights cannot be dimmed: no bar, and a drag does nothing.
    var dims: Bool
    /// A room's tile is the big one.
    var big: Bool

    var lit: [Device] { lights.filter(\.isLit) }
    var isOn: Bool { !lit.isEmpty }
    var glow: Glow { Glow(lights) }

    /// How bright the lit lights are on average, as the bar shows it; 0 while none is on.
    var level: Int {
        let lit = lit
        guard !lit.isEmpty else { return 0 }
        let total = lit.reduce(0) { $0 + ($1.state.brightness ?? 100) }
        return Int((Double(total) / Double(lit.count)).rounded())
    }

    /// "Off", "70%", or "On" for a light that cannot be dimmed; a humidifier that is on with an empty tank says
    /// "Add water" instead.
    var levelText: String {
        level == 0 ? "Off" : lit.contains(where: \.state.tankEmpty) ? "Add water" : dims ? "\(level)%" : "On"
    }
}

/// A room's block on Home (`Room` in web/Home.jsx), or the lights that are in no room.
struct RoomModel: Identifiable, Equatable {
    /// The room's id; nil for the block of lights in no room.
    var room: String?
    var name: String
    /// The room as one tile. Nil for the devices in no room, and for a room with no light in it.
    var tile: TileModel?
    /// One tile for each light that answers: none for a room with one light, which is that light. Then one
    /// for each humidifier that answers.
    var tiles: [TileModel]
    /// Lights and humidifiers that do not answer, named on a line below.
    var away: [Device]
    /// Every sensor, each as a tile of its own, first under the room's.
    var sensors: [Device]
    /// How long the room waits with no one in it before switching off, while a light in it is on: what its
    /// sensors count down.
    var offAfterMs: Int?
    /// Its rule, while a light in it answers and none is on: why its sensors may say it is too light.
    var off: Presence?

    var id: String { room ?? "none" }
}

/// The whole of Home, worked out from one snapshot.
struct HomeModel: Equatable {
    /// "8 of 9 lights on", "All 9 lights on", "1 light on", "No lights on".
    var summary: String
    var allOn: Bool
    var rooms: [RoomModel]
    /// Whether there is a light for the header to speak of and to switch.
    var hasLights: Bool
    /// What Home says while there is nothing to switch on.
    var empty: String?
}

/// What Home shows, as the page works it out (web/Home.jsx and Tile.jsx). Pure, so every word and
/// state on the screen has a test.
enum HomeLayout {
    /// The page's names sort by number inside words ("Lamp 2" before "Lamp 10").
    static func byName(_ a: Device, _ b: Device) -> Bool {
        switch a.name.compare(b.name, options: .numeric, locale: .current) {
        case .orderedAscending: true
        case .orderedDescending: false
        case .orderedSame: a.id < b.id
        }
    }

    /// "Off", "On", "All 3 on" or "2 of 5 on" (`count` in web/Home.jsx).
    static func count(_ lights: [Device]) -> String {
        let on = lights.filter(\.isLit).count
        if on == 0 { return "Off" }
        if on < lights.count { return "\(on) of \(lights.count) on" }
        return on == 1 ? "On" : "All \(on) on"
    }

    /// A room's or a group's lights, told the same way wherever they are: the count of those that answer.
    static func said(_ lights: [Device]) -> String {
        if lights.isEmpty { return "No lights yet" }
        let here = lights.filter(\.reachable)
        return here.isEmpty ? "Not answering" : count(here)
    }

    /// The light a room's tile stands for, if it is one: its one light that answers, or its one light at all
    /// (`onlyLight` in web/api.js).
    static func onlyLight(_ lights: [Device]) -> Device? {
        let here = lights.filter(\.reachable)
        return here.count == 1 ? here[0] : lights.count == 1 ? lights[0] : nil
    }

    /// The whole home in a few words (`summary` in web/Home.jsx).
    static func summary(_ lights: [Device]) -> String {
        let on = lights.filter(\.isLit).count
        if on == 0 { return "No lights on" }
        if on < lights.count { return "\(on) of \(lights.count) lights on" }
        return on == 1 ? "1 light on" : "All \(on) lights on"
    }

    /// "Off at 23:45" while a timer will switch one of `ids` off (`offAt` in web/Home.jsx).
    static func offAt(
        _ automations: [Automation], of ids: [String], locale: Locale = .current, calendar: Calendar = .current
    ) -> String? {
        AutomationsLayout.offTimers(automations, of: ids).first?.when.at.flatMap(Moments.parse)
            .map { "Off at \(Moments.clock($0, locale: locale, calendar: calendar))" }
    }

    static func home(_ shown: Snapshot, locale: Locale = .current, calendar: Calendar = .current) -> HomeModel {
        let tops = shown.devices.filter { $0.parent == nil }
        let every = Targets.allLights(shown)
        let all = every.filter(\.reachable)
        let inARoom = Set(shown.groups.flatMap(\.deviceIds))
        let until = { offAt(shown.automations, of: $0, locale: locale, calendar: calendar) }
        // In the server's order, as the page has them: the order rooms were made in.
        var rooms = shown.groups
            .map { group in (group, tops.filter { group.deviceIds.contains($0.id) }) }
            .filter { !$0.1.isEmpty }
            .map { room($0.0, devices: $0.1, until: until) }
        let loose = tops.filter { !inARoom.contains($0.id) }
        if !loose.isEmpty { rooms.append(self.room(nil, devices: loose, until: until)) }
        var empty: String?
        if !tops.contains(where: \.isLight) && (shown.groups.isEmpty || rooms.isEmpty) {
            let what = shown.groups.isEmpty ? "rooms" : "lights"
            empty = "No \(what) yet. Connect a bridge or a lamp in Settings."
        }
        return HomeModel(
            // A timer for all lights has no tile: it is said here, where their panel opens.
            summary: [summary(all), until(["all"])].compactMap { $0 }.joined(separator: " · "),
            allOn: all.contains(where: \.isLit),
            rooms: rooms,
            hasLights: !every.isEmpty,
            empty: empty)
    }

    /// A room in one block: the room as a tile, its lights and humidifiers as theirs, and on a line at the
    /// end the ones that are not answering. A room with one light, or with one that answers, is that light. A
    /// room with no light has no tile of its own: its name stands in for it. `until` says when a timer switches
    /// one of those ids off.
    private static func room(_ group: LightGroup?, devices: [Device], until: ([String]) -> String?) -> RoomModel {
        let lights = devices.filter(\.isLight).sorted(by: byName)
        let humidifiers = devices.filter(\.isHumidifier).sorted(by: byName)
        let here = lights.filter(\.reachable)
        let only = group == nil ? nil : onlyLight(lights)
        let away = (lights + humidifiers).filter { !$0.reachable && $0.id != only?.id }
        var tile: TileModel?
        if let group, !lights.isEmpty {
            // A timer for the room, or for its one light, is said on the room's tile.
            let ends = until([group.id] + (only.map { [$0.id] } ?? []))
            // "Off" is said once, by the level: under the name stands how many lights, or which one, and so it
            // does for one light that is on, which needs no "On" beside when it goes off.
            var about = said(lights)
            if about == "Off" || (about == "On" && ends != nil) { about = only?.name ?? Words.plural(here.count, "light") }
            else if let only { about = "\(only.name) · \(about)" }
            about = [about, ends].compactMap { $0 }.joined(separator: " · ")
            tile = TileModel(
                id: "room:" + group.id, ref: .group(group.id), opens: only.map { .device($0.id) } ?? .group(group.id),
                name: group.name, about: about, timed: ends != nil, lights: here,
                dims: here.contains { $0.capabilities["brightness"] != nil }, big: true)
        }
        return RoomModel(
            room: group?.id,
            name: group?.name ?? "Not in a room",
            tile: tile,
            tiles: (only != nil ? [] : here.map { self.tile($0, until: until([$0.id])) })
                + humidifiers.filter(\.reachable).map { self.tile($0) },
            away: away,
            sensors: devices.filter(\.isSensor).sorted(by: byName),
            offAfterMs: here.contains(where: \.isLit) ? group?.presence?.offAfterMs : nil,
            off: !here.isEmpty && !here.contains(where: \.isLit) ? group?.presence : nil)
    }

    /// A light or a humidifier as a tile of its own: a humidifier says what it is doing where a light says
    /// which bulb it is, unless that is "Off", which its level says already (`about` in web/Home.jsx); on with an
    /// empty tank the level says "Add water", which leaves the humidity. A light a timer will switch off says when
    /// (`until`).
    static func tile(_ device: Device, until: String? = nil) -> TileModel {
        var doing = device.isHumidifier ? Humidifier.doing(device) : "Off"
        if device.isHumidifier && device.isLit && device.state.tankEmpty { doing = Humidifier.humidity(device) ?? "Off" }
        return TileModel(
            id: device.id + ":" + device.capabilities.keys.sorted().joined(separator: ","), ref: .device(device.id),
            opens: .device(device.id), name: device.name,
            about: until ?? (doing == "Off" ? device.model ?? "" : doing), timed: until != nil, lights: [device],
            dims: device.capabilities["brightness"] != nil, big: false)
    }
}
