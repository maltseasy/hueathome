import Foundation

/// A brightness bar: where it stands and the range it moves in.
struct BarModel: Equatable {
    var value: Int
    var range: ClosedRange<Int>

    /// Where a bar rests when its light has never reported a level.
    static let restingValue = 50
}

/// One light or plug as Home draws it.
struct TileModel: Identifiable, Equatable {
    /// The device id with its capability names: a light whose abilities change is a new tile.
    let id: String
    var ref: TargetRef
    var name: String
    var status: String
    /// Looks on: reachable and switched on.
    var isOn: Bool
    var reachable: Bool
    /// Nil when the device cannot be dimmed: then the tile has no bar.
    var bar: BarModel?
    /// What the swatch and the tint show: nothing (the accent), one colour, or a gradient's stops.
    var colors: [String]
    /// The play mark beside the name.
    var looping: Bool
}

/// A row of scene chips for a room, a zone or the whole home.
struct SceneRowModel: Equatable {
    var ref: TargetRef
    /// "Stop" shows while a light of the group plays a loop.
    var showsStop: Bool
    var scenes: [LightScene]
}

/// A room (with its tiles) or a zone (without) as Home draws it.
struct PanelModel: Identifiable, Equatable {
    let id: String
    var ref: TargetRef
    var name: String
    var status: String
    var isOn: Bool
    /// False while no member can be reached: the switch and bar then do nothing.
    var enabled: Bool
    /// Nil when no member can be dimmed.
    var bar: BarModel?
    var sceneRow: SceneRowModel?
    var tiles: [TileModel]
}

/// An integration that needs a person, shown at the top of Home.
struct NoticeModel: Identifiable, Equatable {
    let id: String
    var name: String
    var status: String
    var message: String?
    /// Drawn in the danger colour.
    var isProblem: Bool
}

/// The whole Home screen, worked out from one snapshot.
struct HomeModel: Equatable {
    var summary: String
    var showsAllOff: Bool
    /// The "…" beside "All off", which opens every light in the sheet.
    var showsAllMore: Bool
    var notices: [NoticeModel]
    var sceneRow: SceneRowModel?
    /// "No lights yet."
    var showsNoLights: Bool
    var rooms: [PanelModel]
    var looseTitle: String
    var loose: [TileModel]
    var zones: [PanelModel]
}

/// What Home shows, as the page works it out (public/js/home-view.js, room-panel.js,
/// light-tile.js). Pure, so every text and state on the screen has a test.
enum HomeLayout {
    static let groupBarRange = 1...100

    static func home(_ shown: Snapshot) -> HomeModel {
        let top = Targets.topDevices(shown)
        let lights = top.filter(\.isLight)
        let parts = Dictionary(grouping: shown.devices.filter { $0.parent != nil }, by: { $0.parent ?? "" })
        let groups = Targets.byName(shown.groups, name: \.name)
        let rooms = groups.filter(\.isRoom)
        let scenes = Targets.byName(shown.scenes, name: \.name)
        let inARoom = Set(rooms.flatMap(\.deviceIds))
        let needsAPerson = shown.integrations.contains(where: \.needsAttention)

        func panel(_ group: LightGroup) -> PanelModel {
            let members = top.filter { group.deviceIds.contains($0.id) }
            return self.panel(
                group, members: members, scenes: scenes.filter { $0.groupId == group.id },
                tiles: group.isRoom ? members.map { tile($0, parts: parts[$0.id] ?? []) } : [])
        }

        return HomeModel(
            summary: summary(lights),
            showsAllOff: !lights.isEmpty,
            showsAllMore: lights.contains { $0.capabilities.count > 1 },
            notices: shown.integrations.filter { $0.needsAttention || top.isEmpty }.map(notice),
            sceneRow: lights.isEmpty
                ? nil
                : SceneRowModel(
                    ref: .all, showsStop: lights.contains { $0.state.loop != nil },
                    scenes: scenes.filter { $0.groupId == TargetRef.allID }),
            showsNoLights: top.isEmpty && !needsAPerson,
            rooms: rooms.map(panel),
            looseTitle: rooms.isEmpty ? "Lights" : "Other lights",
            loose: top.filter { !inARoom.contains($0.id) }.map { tile($0, parts: parts[$0.id] ?? []) },
            zones: groups.filter { !$0.isRoom }.map(panel)
        )
    }

    /// Lights only: a plug or an unreachable light never counts as on.
    static func summary(_ lights: [Device]) -> String {
        if lights.isEmpty { return "" }
        let lit = lights.filter(\.isLit).count
        if lit == 0 { return "All lights off" }
        return "\(lit) of \(lights.count) \(lights.count == 1 ? "light" : "lights") on"
    }

    static func tile(_ device: Device, parts: [Device] = []) -> TileModel {
        let bar = bar(of: device)
        return TileModel(
            id: device.id + ":" + device.capabilities.keys.sorted().joined(separator: ","),
            ref: .device(device.id),
            name: device.name,
            status: status(of: device, bar: bar),
            isOn: device.isLit,
            reachable: device.reachable,
            bar: bar,
            colors: colors(of: device, parts: parts),
            looping: device.isLit && device.state.loop != nil
        )
    }

    private static func bar(of device: Device) -> BarModel? {
        guard let brightness = device.capabilities["brightness"], brightness.isWritable else { return nil }
        let low = Int(brightness.min ?? 1)
        let range = low...max(low, Int(brightness.max ?? 100))
        let value = device.state.brightness ?? BarModel.restingValue
        return BarModel(value: min(max(value, range.lowerBound), range.upperBound), range: range)
    }

    private static func status(of device: Device, bar: BarModel?) -> String {
        if !device.reachable { return "Unreachable" }
        if !device.state.on { return "Off" }
        var words = [bar.map { "\($0.value)%" } ?? "On"]
        if device.state.loop != nil { words.append("Loop") }
        if let effect = device.state.effect, effect != "none" { words.append(Words.capitalised(effect)) }
        return words.joined(separator: " · ")
    }

    /// The gradient, else the colour, else the colours of the parts that are on. Never worked
    /// out from a temperature: the server's `color` is already the swatch of whatever shows.
    private static func colors(of device: Device, parts: [Device]) -> [String] {
        if let gradient = device.state.gradient, !gradient.isEmpty { return gradient }
        if let color = device.state.color { return [color] }
        return parts.filter(\.state.on).compactMap(\.state.color)
    }

    private static func panel(_ group: LightGroup, members: [Device], scenes: [LightScene], tiles: [TileModel]) -> PanelModel {
        let lit = members.filter(\.isLit)
        let canDim = members.contains { $0.capabilities["brightness"].isWritable }
        let level = Targets.groupState(members).brightness ?? BarModel.restingValue
        return PanelModel(
            id: group.id,
            ref: .group(group.id),
            name: group.name,
            status: status(of: group, lit: lit.count, total: members.count),
            isOn: !lit.isEmpty,
            enabled: members.contains(where: \.reachable),
            bar: canDim ? BarModel(value: level, range: groupBarRange) : nil,
            sceneRow: members.isEmpty && scenes.isEmpty
                ? nil
                : SceneRowModel(ref: .group(group.id), showsStop: members.contains { $0.state.loop != nil }, scenes: scenes),
            tiles: tiles
        )
    }

    /// Every member counts in the total, plugs too; an unreachable one never counts as on.
    private static func status(of group: LightGroup, lit: Int, total: Int) -> String {
        guard group.isRoom else { return "\(lit > 0 ? "On" : "Off") · \(total) \(total == 1 ? "light" : "lights")" }
        if total == 0 { return "No lights" }
        if lit == 0 { return "All off" }
        return lit == total ? "All \(total) on" : "\(lit) of \(total) on"
    }

    private static func notice(_ integration: Integration) -> NoticeModel {
        let words = ["setup": "Not set up", "ok": "Connected", "unreachable": "Not responding"]
        return NoticeModel(
            id: integration.id,
            name: integration.name,
            status: words[integration.status] ?? integration.status,
            message: integration.message.flatMap { $0.isEmpty ? nil : $0 },
            isProblem: integration.status == "unreachable"
        )
    }
}

/// How the server's lower-case words are shown.
enum Words {
    /// `candle` becomes "Candle", `slow_fade` becomes "Slow fade".
    static func capitalised(_ word: String) -> String {
        let spaced = word.replacingOccurrences(of: "_", with: " ")
        return spaced.prefix(1).uppercased() + spaced.dropFirst()
    }
}
