import Foundation

/// How a state shows beside its words: nothing, quieter words, or a small square of a colour (`status` on the
/// page): a connection's own, or the colour of the light that is on.
enum Mark: Equatable {
    case none, quiet, plain, ok, warn, error
    case glow(String)
}

/// A device on one line of Settings: its name, room and model, and what it is doing (`DeviceRow` in
/// web/Settings.jsx).
struct DeviceLine: Equatable, Identifiable {
    var id: String
    var name: String
    /// "Office · Hue color lamp · LCT015".
    var detail: String
    /// "On · 80%", "Off", "Unreachable", "41% · Auto to 50%".
    var state: String
    var mark: Mark
}

/// One connection: whether it works and what it has, each device with its state (`Integration`).
struct ConnectionModel: Equatable, Identifiable {
    var integration: Integration
    /// "9 lights · 8 answering · 7 on".
    var counts: String
    var devices: [DeviceLine]
    /// The word for its status, and how it shows.
    var word: String
    var mark: Mark

    var id: String { integration.id }
}

/// A room on one line (`RoomRow`).
struct RoomLine: Equatable, Identifiable {
    var room: LightGroup
    /// The lights in it, or "No lights yet".
    var lights: String
    /// "Sensor: On when someone comes in": for a room with a presence sensor.
    var sensor: String?
    /// "2 of 5 on", "Off"; nothing for a room with no light.
    var state: String
    /// The colour of its lights while some are on.
    var mark: Mark

    var id: String { room.id }
}

/// What Settings says: each connection with its devices, the rooms, and the server (web/Settings.jsx).
/// Pure, so every word has a test.
enum SettingsLayout {
    /// A connection's status as a word and how it shows (`STATUS`).
    static func status(_ integration: Integration) -> (word: String, mark: Mark) {
        switch integration.status {
        case "ok": ("Working", .ok)
        case "setup": ("Needs setting up", .warn)
        default: ("Unreachable", .error)
        }
    }

    /// What a device is doing now, and how that shows, with the colour of its light while it is on (`now`).
    static func now(_ device: Device) -> (state: String, mark: Mark) {
        if !device.reachable { return ("Unreachable", .error) }
        if device.isSensor {
            return (SensorLayout.headline(device), device.state.occupied == true ? .ok : device.isPresence ? .quiet : .none)
        }
        if device.isHumidifier {
            return (Humidifier.doing(device), Glow([device]).solid.map(Mark.glow) ?? (device.isLit ? .plain : .quiet))
        }
        if !device.isLit { return ("Off", .quiet) }
        let on = device.state.brightness.map { "On · \($0)%" } ?? "On"
        return (on, Glow([device]).solid.map(Mark.glow) ?? .plain)
    }

    static func line(_ device: Device, in snapshot: Snapshot) -> DeviceLine {
        let room = snapshot.groups.first { $0.deviceIds.contains(device.id) }
        let (state, mark) = now(device)
        return DeviceLine(
            id: device.id, name: device.name,
            detail: [room?.name ?? "In no room", device.model].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "),
            state: state, mark: mark)
    }

    static func connection(_ integration: Integration, in snapshot: Snapshot) -> ConnectionModel {
        let devices = snapshot.devices.filter { $0.integration == integration.id && $0.parent == nil }
        let lights = devices.filter(\.isLight)
        let sensors = devices.filter(\.isSensor).count
        let humidifiers = devices.filter(\.isHumidifier).count
        let answering = devices.filter(\.reachable).count
        var counts: [String] = []
        if !lights.isEmpty { counts.append(Words.plural(lights.count, "light")) }
        if sensors > 0 { counts.append(Words.plural(sensors, "sensor")) }
        if humidifiers > 0 { counts.append(Words.plural(humidifiers, "humidifier")) }
        if !devices.isEmpty { counts.append(answering == devices.count ? "all answering" : "\(answering) answering") }
        if !lights.isEmpty { counts.append("\(lights.filter(\.isLit).count) on") }
        let (word, mark) = status(integration)
        return ConnectionModel(
            integration: integration, counts: counts.isEmpty
                ? (integration.id == SceneLayout.writerID ? "Writes scenes" : "No devices yet")
                : counts.joined(separator: " · "),
            devices: devices.map { line($0, in: snapshot) }, word: word, mark: mark)
    }

    static func roomLine(_ room: LightGroup, in snapshot: Snapshot) -> RoomLine {
        let inside = snapshot.devices.filter { room.deviceIds.contains($0.id) }
        let lights = inside.filter(\.isLight)
        let on = lights.filter(\.isLit).count
        return RoomLine(
            room: room,
            lights: lights.map(\.name).joined(separator: ", ").nonEmpty ?? "No lights yet",
            sensor: inside.contains(where: \.isPresence)
                ? "Sensor: \(Words.presenceText(room.presence, door: AutomationsLayout.byDoor(room, in: snapshot)))" : nil,
            state: lights.isEmpty ? "" : HomeLayout.said(lights),
            mark: on > 0 ? Glow(lights).solid.map(Mark.glow) ?? .plain : .quiet)
    }

    /// What this server is, a fact to a line: its version, what it holds, and what does not answer.
    static func facts(_ snapshot: Snapshot) -> [(label: String, value: String)] {
        let devices = snapshot.devices.filter { $0.parent == nil }
        let away = devices.filter { !$0.reachable }.count
        return [
            ("Version", snapshot.home.version ?? "—"),
            ("Devices", String(devices.count)),
            ("Rooms", String(snapshot.groups.count)),
            ("Automations", String(snapshot.automations.count)),
            ("Unreachable", away == 0 ? "None" : String(away)),
        ]
    }
}

extension String {
    var nonEmpty: String? { isEmpty ? nil : self }
}
