import Foundation

/// A light, a humidifier or a room, as one tile that glows in its lights' colours (web/Tile.jsx).
struct TileModel: Identifiable, Equatable {
    /// The target with what it can do: a light whose abilities change is a new tile.
    let id: String
    /// What a power button and a drag send to.
    var ref: TargetRef
    /// What a tap opens: a room that is one light and nothing else is that light.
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
    /// It does not answer: the same tile, greyed, with nothing on it to press but the tile itself.
    var away = false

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
    /// "Add water" instead. One that does not answer says nothing here.
    var levelText: String {
        away ? "" : level == 0 ? "Off" : lit.contains(where: \.state.tankEmpty) ? "Add water" : dims ? "\(level)%" : "On"
    }

    /// The level a drag across it asks for, from the level it started at and how far it went, in hundredths of the
    /// tile's width (`useDrag` in web/Tile.jsx). Nil while one that is off is dragged towards dimmer: it stays off.
    func dragged(from start: Int, by travelled: Double) -> Int? {
        let to = Int((Double(start) + travelled).rounded())
        if !isOn && to < 1 { return nil }
        return min(100, max(1, to))
    }
}

/// A tile for each thing in a room: its sensors first, then its lights and humidifiers by name (`Tiles` in
/// web/Tile.jsx). In a room's panel, and on Home for what has no room tile to be under.
struct TilesModel: Equatable {
    /// Every sensor, each as a tile of its own.
    var sensors: [Device] = []
    /// One tile for each light, then one for each humidifier: one that does not answer keeps its tile, greyed.
    var tiles: [TileModel] = []
    /// How long the room waits with no one in it before switching off, while a light in it is on: what its
    /// sensors count down.
    var offAfterMs: Int?
    /// Its rule, while a light in it answers and none is on: why its sensors may say it is too light.
    var off: Presence?

    var isEmpty: Bool { sensors.isEmpty && tiles.isEmpty }
}

/// A room's block on Home (`Room` in web/Home.jsx), or the devices that are in no room.
struct RoomModel: Identifiable, Equatable {
    /// The room's id; nil for the block of devices in no room.
    var room: String?
    var name: String
    /// The room, collapsed to one tile. Nil for the devices in no room, and for a room with no light in it:
    /// those have their name as a heading over `inside`.
    var tile: TileModel?
    /// Under the room's tile, a line each: its sensors, then its humidifiers. None without a room tile.
    var news: [Device] = []
    /// A tile for each thing in it: on Home only where there is no room tile.
    var inside: TilesModel

    var id: String { room ?? "none" }

    /// Whether the open panel is this room's or of something in it: its tile is then marked.
    func holds(_ ref: TargetRef?) -> Bool {
        guard let ref, let room else { return false }
        return ref == .group(room) || inside.tiles.contains { $0.ref == ref } || inside.sensors.contains { TargetRef.device($0.id) == ref }
    }
}

/// The whole of Home, worked out from one snapshot.
struct HomeModel: Equatable {
    /// Every light as one tile above the rooms, like a room's; nil while there is no light to switch.
    var whole: TileModel?
    var rooms: [RoomModel]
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
        return here.isEmpty ? "Unreachable" : count(here)
    }

    /// The light a room's tile stands for, if it is one: its one light that answers, or its one light at all
    /// (`onlyLight` in web/api.js).
    static func onlyLight(_ lights: [Device]) -> Device? {
        let here = lights.filter(\.reachable)
        return here.count == 1 ? here[0] : lights.count == 1 ? lights[0] : nil
    }

    /// The whole home as one tile, like a room's (`home-whole` in web/Home.jsx): the lights that answer, which its
    /// power button and a drag across it switch and dim, and a tap opens the panel of `all`. It says how many are
    /// on, how many do not answer (while some do) and when a timer switches them all off (`until`). Nil with no
    /// light at all.
    static func whole(_ lamps: [Device], until: String?) -> TileModel? {
        if lamps.isEmpty { return nil }
        let here = lamps.filter(\.reachable)
        let away = lamps.count - here.count
        let silent = away > 0 && !here.isEmpty ? "\(away) unreachable" : nil
        return TileModel(
            id: "all", ref: .all, opens: .all, name: "Whole home",
            about: [said(lamps), silent, until].compactMap { $0 }.joined(separator: " · "), timed: until != nil,
            lights: here, dims: here.contains { $0.capabilities["brightness"] != nil }, big: true)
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
        return HomeModel(whole: whole(every, until: until(["all"])), rooms: rooms, empty: empty)
    }

    /// A room, collapsed: one big tile in its lights' colours, which switches and dims them all and opens the
    /// room, and under it a line for each sensor and humidifier. A room that is one light and nothing else opens
    /// that light. A room with no light, and what is in no room, has no such tile: its name stands over a tile
    /// for each thing in it. `until` says when a timer switches one of those ids off.
    private static func room(_ group: LightGroup?, devices: [Device], until: ([String]) -> String?) -> RoomModel {
        let lights = devices.filter(\.isLight).sorted(by: byName)
        let inside = tiles(devices, presence: group?.presence, until: until)
        guard let group, !lights.isEmpty else {
            return RoomModel(room: group?.id, name: group?.name ?? "Not in a room", inside: inside)
        }
        // A sensor first: what it sees is the room's news. A button says nothing: it has its tile in the room.
        let news = inside.sensors.filter { !$0.isButton } + devices.filter(\.isHumidifier).sorted(by: byName)
        let here = lights.filter(\.reachable)
        let only = onlyLight(lights)
        // A timer for the room, or for its one light, is said on the room's tile.
        let ends = until([group.id] + (only.map { [$0.id] } ?? []))
        // "Off" is said once, by the level: under the name stands how many lights, or which one, and so it
        // does for one light that is on, which needs no "On" beside when it goes off.
        var about = said(lights)
        if about == "Off" || (about == "On" && ends != nil) { about = only?.name ?? Words.plural(here.count, "light") }
        else if let only { about = "\(only.name) · \(about)" }
        let away = lights.count - here.count
        let silent = away > 0 && !here.isEmpty ? "\(away) unreachable" : nil
        // Nothing else: a button is no news, but it is in the room, and its tile is reached through the room.
        let alone = devices.count == 1 ? only : nil
        let tile = TileModel(
            id: "room:" + group.id, ref: .group(group.id), opens: alone.map { .device($0.id) } ?? .group(group.id),
            name: group.name, about: [about, silent, ends].compactMap { $0 }.joined(separator: " · "), timed: ends != nil,
            lights: here, dims: here.contains { $0.capabilities["brightness"] != nil }, big: true)
        return RoomModel(room: group.id, name: group.name, tile: tile, news: news, inside: inside)
    }

    /// A tile for each of `devices` (`Tiles` in web/Tile.jsx), with their room's rule for its sensors.
    static func tiles(_ devices: [Device], presence: Presence?, until: ([String]) -> String? = { _ in nil }) -> TilesModel {
        let lights = devices.filter(\.isLight).sorted(by: byName)
        let here = lights.filter(\.reachable)
        let lit = here.contains(where: \.isLit)
        return TilesModel(
            sensors: devices.filter(\.isSensor).sorted(by: byName),
            // A light that is on says when a timer switches it off.
            tiles: lights.map { tile($0, until: $0.isLit ? until([$0.id]) : nil) }
                + devices.filter(\.isHumidifier).sorted(by: byName).map { tile($0) },
            offAfterMs: lit ? presence?.offAfterMs : nil,
            off: !here.isEmpty && !lit ? presence : nil)
    }

    /// What a line of news says under its headline: a sensor's other readings, or what a humidifier is doing
    /// (`News` in web/Tile.jsx). Its headline is what the sensor sees, or the humidifier's name.
    static func news(_ device: Device) -> String {
        if device.isSensor {
            return device.reachable ? SensorLayout.listed(of: device).map { "\($0.label) \($0.value)" }.joined(separator: " · ") : ""
        }
        return device.reachable ? Humidifier.doing(device) : "Unreachable"
    }

    /// A light or a humidifier as a tile of its own: a humidifier says what it is doing where a light says
    /// which bulb it is, unless that is "Off", which its level says already (`about` in web/Tile.jsx); on with an
    /// empty tank the level says "Add water", which leaves the humidity. A light a timer will switch off says when
    /// (`until`). One that does not answer says so, and neither dims nor switches.
    static func tile(_ device: Device, until: String? = nil) -> TileModel {
        var doing = device.isHumidifier ? Humidifier.doing(device) : "Off"
        if device.isHumidifier && device.isLit && device.state.tankEmpty { doing = Humidifier.humidity(device) ?? "Off" }
        let about = device.reachable ? until ?? (doing == "Off" ? device.model ?? "" : doing) : "Unreachable"
        return TileModel(
            id: device.id + ":" + device.capabilities.keys.sorted().joined(separator: ","), ref: .device(device.id),
            opens: .device(device.id), name: device.name, about: about, timed: device.reachable && until != nil,
            lights: [device], dims: device.reachable && device.capabilities["brightness"] != nil, big: false,
            away: !device.reachable)
    }
}
