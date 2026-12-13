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
    /// name order. No sensor, humidifier or part of a lamp.
    static func targets(in snapshot: Snapshot) -> [LightTarget] {
        let rooms = Targets.byName(snapshot.groups, name: \.name).filter { !Targets.members(of: $0, in: snapshot).isEmpty }
        return rooms.map { LightTarget(id: $0.id, name: $0.name, isRoom: true) }
            + Targets.topDevices(snapshot).map { LightTarget(id: $0.id, name: $0.name) }
    }

    func targets() async throws -> [LightTarget] {
        Self.targets(in: try await snapshot())
    }

    // ---- commands, each answering what to say ----

    func allOff() async throws -> String {
        try await send(["on": false], to: .all)
        return "All lights are off."
    }

    func power(_ target: LightTarget, on: Bool) async throws -> String {
        let found = try await find(target)
        try await send(["on": .bool(on)], to: found.ref)
        return "\(found.name) is \(on ? "on" : "off")."
    }

    func brightness(_ target: LightTarget, _ percent: Int) async throws -> String {
        let found = try await find(target)
        // A room drops what a light cannot take: with no light to dim, its plugs would only be switched on.
        guard found.capabilities["brightness"].isWritable else {
            throw ServerError(code: "cannot_dim", message: "\(found.name) can't be dimmed.")
        }
        let change: Change = ["brightness": .number(Double(percent))]
        try await send(ChangeRules.withPower(change, isOn: ChangeRules.reaches(change, found)), to: found.ref)
        return "\(found.name) is at \(percent)%."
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
        guard let found = Targets.resolve(ref, in: snapshot) else {
            throw ServerError(code: "not_found", message: "\(target.name) is no longer there.")
        }
        return found
    }

    /// As `LiveStore` sends: a light that does not answer is no failure while others took the change. When
    /// none did, the server answers with an error, which the client throws.
    private func send(_ change: Change, to ref: TargetRef) async throws {
        let results = try await client.send(change, to: ref)
        guard let failed = results.first(where: { !$0.ok && $0.error?.code != "device_unreachable" }) else { return }
        throw ServerError(
            code: failed.error?.code ?? "failed", message: failed.error?.message ?? "A light did not take the change.")
    }
}

/// So that Siri and Shortcuts put a failure's own words in their dialog.
extension ServerError: CustomLocalizedStringResourceConvertible {
    var localizedStringResource: LocalizedStringResource { "\(message)" }
}
