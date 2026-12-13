import Foundation

/// What Siri and Shortcuts do: one look at the server's state as it is now, then one command. An intent runs
/// whether or not the app is on screen, so none of this needs the event stream.
struct SiriHome {
    var client: APIClient

    /// The server the app was given.
    static func saved() throws -> SiriHome {
        guard let address = AppSettings().address else {
            throw ServerError(code: "no_server", message: "Open Lights and enter your server's address first.")
        }
        return SiriHome(client: APIClient(address: address))
    }

    /// What can be asked for by name: the rooms with something to switch, then the lights and plugs, each in
    /// name order. No sensor, humidifier or part of a lamp. A voice has only the name to go by, so a light
    /// named as a room is "Hallway light", which leaves the name to the room, and lights that share a name are
    /// each called with their room ("Office Ceiling").
    static func targets(in snapshot: Snapshot) -> [LightTarget] {
        let rooms = Targets.byName(snapshot.groups, name: \.name).filter { !Targets.members(of: $0, in: snapshot).isEmpty }
        let devices = Targets.topDevices(snapshot)
        func same(_ one: String, _ other: String) -> Bool { one.localizedCaseInsensitiveCompare(other) == .orderedSame }
        let lights = devices.map { device in
            let room = snapshot.groups.first { $0.deviceIds.contains(device.id) }?.name
            var name = device.name
            if let room, devices.count(where: { same($0.name, device.name) }) > 1 {
                name = "\(room) \(name)"
            } else if rooms.contains(where: { same($0.name, device.name) }) {
                name += device.kind == "plug" ? " plug" : " light"
            }
            return LightTarget(id: device.id, name: name, room: room)
        }
        return rooms.map { LightTarget(id: $0.id, name: $0.name, isRoom: true) } + lights
    }

    func targets() async throws -> [LightTarget] {
        Self.targets(in: try await snapshot())
    }

    // ---- commands, each answering what to say ----

    func allOff() async throws -> String {
        try await send(["on": false], to: [.all], saying: "All lights are off.")
    }

    func power(_ target: LightTarget, on: Bool) async throws -> String {
        let found = try await find(target)
        return try await send(["on": .bool(on)], to: [found.ref], saying: "\(found.name) is \(on ? "on" : "off").")
    }

    func brightness(_ target: LightTarget, _ percent: Int) async throws -> String {
        let found = try await find(target)
        // A room drops what a light cannot take: with no light to dim, its plugs would only be switched on.
        guard found.capabilities["brightness"].isWritable else {
            throw ServerError(code: "cannot_dim", message: "\(found.name) can't be dimmed.")
        }
        let change = ChangeRules.withPower(["brightness": .number(Double(percent))], for: found)
        // Nor may a dark room's switch-on reach its plugs: where it has one, its lights are told one by one.
        let lights = found.members.filter { $0.kind != "plug" }
        let apart = change["on"] != nil && lights.count < found.members.count
        let refs = apart ? lights.map { TargetRef.device($0.id) } : [found.ref]
        return try await send(change, to: refs, saying: "\(found.name) is at \(percent)%.")
    }

    // ---- the server ----

    private func snapshot() async throws -> Snapshot {
        // Away from the server a request hangs rather than fails, and Siri does not wait long.
        let data = try await client.call("GET", "/state", timeout: AddressCheck.timeout)
        guard let snapshot = try? JSONDecoder().decode(Snapshot.self, from: data) else {
            throw ServerError(code: "not_hueathome", message: "The server's answer could not be read.")
        }
        return snapshot
    }

    private func find(_ target: LightTarget) async throws -> ResolvedTarget {
        let snapshot = try await snapshot()
        let ref: TargetRef = snapshot.groups.contains { $0.id == target.id } ? .group(target.id) : .device(target.id)
        guard var found = Targets.resolve(ref, in: snapshot) else {
            throw ServerError(code: "not_found", message: "\(target.name) is no longer there.")
        }
        // Said as it is offered.
        found.name = Self.targets(in: snapshot).first { $0.id == target.id }?.name ?? found.name
        return found
    }

    /// Sends one command and answers `said`, followed by the lights that did not answer it: the app shows
    /// those on their tiles, and Siri has no tile.
    private func send(_ change: Change, to refs: [TargetRef], saying said: String) async throws -> String {
        let missed = try await client.send(change, to: refs).filter { !$0.ok }.compactMap(\.device)
        guard !missed.isEmpty else { return said }
        // Read only now that names are needed. Without them the person still hears that not all answered.
        let offered = (try? await snapshot()).map(Self.targets(in:)) ?? []
        let names = offered.filter { missed.contains($0.id) }.map(\.name)
        return "\(said) \(names.isEmpty ? "Some lights" : names.formatted(.list(type: .and))) did not answer."
    }
}

/// So that Siri and Shortcuts put a failure's own words in their dialog.
extension ServerError: CustomLocalizedStringResourceConvertible {
    var localizedStringResource: LocalizedStringResource { "\(message)" }
}
