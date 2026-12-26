import Foundation

/// Every change to the home that is not a light's state, as the page makes it (web/LightSheet.jsx,
/// Automations.jsx, Settings.jsx). Each is one request; a failure shows as the toast.
extension LiveStore {
    // ---- what happened ----

    private struct Past: Decodable { var history: LossyList<HistoryEntry> }
    private struct Hour: Decodable { var hour: LossyList<HourPoint> }

    /// What happened to a device lately, the latest first, as much as the server gives unasked, which is what
    /// the page gets: the panel shows the latest of it (`HistoryLayout.rows`), its notice looks through it all.
    /// Nil when the server did not say.
    func history(of device: String) async -> [HistoryEntry]? {
        guard let data = await read("/history?device=\(device)") else { return nil }
        return (try? JSONDecoder().decode(Past.self, from: data))?.history.items
    }

    /// The latest that happened anywhere at home, newest first, enough for `rows` of them as Settings lists them
    /// (`HistoryLayout.activity`); nil when the server did not say.
    func activity(rows: Int) async -> [HistoryEntry]? {
        guard let data = await read("/history?limit=\(rows * HistoryLayout.askedPerRow)") else { return nil }
        return (try? JSONDecoder().decode(Past.self, from: data))?.history.items
    }

    /// What a sensor said over its last hour, oldest first; nil when the server did not say.
    func hour(of sensor: String) async -> [HourPoint]? {
        guard let data = await read("/devices/\(sensor)/hour") else { return nil }
        return (try? JSONDecoder().decode(Hour.self, from: data))?.hour.items
    }

    // ---- devices ----

    @discardableResult
    func rename(device id: String, to name: String) async -> Bool {
        await call("PATCH", "/devices/\(id)", .object(["name": .string(name)]))
    }

    /// Moves a light or sensor into a room, or with nil out of the one it is in. The server keeps
    /// a device in one room at most, so adding it to another takes it out of the first.
    @discardableResult
    func move(device id: String, to room: String?) async -> Bool {
        guard let snapshot else { return false }
        if let room, let group = snapshot.groups.first(where: { $0.id == room }) {
            return await updateRoom(room, ["deviceIds": ids(group.deviceIds + [id])])
        }
        guard let now = snapshot.groups.first(where: { $0.deviceIds.contains(id) }) else { return true }
        return await updateRoom(now.id, ["deviceIds": ids(now.deviceIds.filter { $0 != id })])
    }

    /// Forgets a device; a driver that still sees it reports it again.
    @discardableResult
    func remove(device id: String) async -> Bool {
        await call("DELETE", "/devices/\(id)", timeout: APIClient.slow)
    }

    // ---- rooms ----

    /// The new room's id, for its panel to be opened; nil when no room was made.
    @discardableResult
    func addRoom(named name: String) async -> String? {
        struct Made: Decodable { var id: String }
        guard let data = await answer("POST", "/groups", .object(["name": .string(name)])) else { return nil }
        return (try? JSONDecoder().decode(Made.self, from: data))?.id
    }

    /// Changes a room's `name`, `deviceIds` or `presence` (see `Presence.json()`).
    @discardableResult
    func updateRoom(_ id: String, _ fields: [String: JSONValue]) async -> Bool {
        await call("PATCH", "/groups/\(id)", .object(fields))
    }

    @discardableResult
    func removeRoom(_ id: String) async -> Bool {
        await call("DELETE", "/groups/\(id)")
    }

    // ---- automations ----

    /// A new automation: `{name, when, actions}` as `POST /automations` takes it.
    @discardableResult
    func addAutomation(_ body: JSONValue) async -> Bool {
        await call("POST", "/automations", body)
    }

    /// Changes a saved automation: the same body as a new one. Without a `when` it keeps its time.
    @discardableResult
    func updateAutomation(_ id: String, _ body: JSONValue) async -> Bool {
        await call("PATCH", "/automations/\(id)", body)
    }

    @discardableResult
    func setAutomation(_ id: String, enabled: Bool) async -> Bool {
        await call("PATCH", "/automations/\(id)", .object(["enabled": .bool(enabled)]))
    }

    @discardableResult
    func removeAutomation(_ id: String) async -> Bool {
        await call("DELETE", "/automations/\(id)")
    }

    /// Switches `ref` off in so many minutes, by a timer of the server's (`SwitchOff` in web/LightSheet.jsx):
    /// the first of `timers`, if any, becomes it, and the others go.
    @discardableResult
    func switchOff(_ ref: TargetRef, in minutes: Int, named name: String, replacing timers: [Automation]) async -> Bool {
        let body = AutomationsLayout.offTimer(ref, named: name, minutes: minutes)
        guard let first = timers.first else { return await addAutomation(body) }
        let changed = await updateAutomation(first.id, body)
        let dropped = await remove(Array(timers.dropFirst()))
        return changed && dropped
    }

    /// Takes these automations away, one after another; whether all went.
    @discardableResult
    func remove(_ automations: [Automation]) async -> Bool {
        var done = true
        for automation in automations where !(await removeAutomation(automation.id)) { done = false }
        return done
    }

    // ---- scene collections ----

    /// A new scene collection: `{name, groups, along, scenes}` as `POST /collections` takes it.
    @discardableResult
    func addCollection(_ body: JSONValue) async -> Bool {
        await call("POST", "/collections", body)
    }

    @discardableResult
    func updateCollection(_ id: String, _ body: JSONValue) async -> Bool {
        await call("PATCH", "/collections/\(id)", body)
    }

    /// Takes a collection away, and the automations for it with it.
    @discardableResult
    func removeCollection(_ id: String) async -> Bool {
        await call("DELETE", "/collections/\(id)")
    }

    // ---- integrations ----

    /// Asks an integration to do something: pair a bridge, look for lamps, sign in to Dreo. Only the fields
    /// the action names are sent, a password among them; a body is never logged. Returns whether it worked,
    /// so a form can clear what was typed.
    @discardableResult
    func run(_ action: IntegrationAction, of integration: String, fields: [String: String] = [:]) async -> Bool {
        var body: [String: JSONValue] = [:]
        for field in action.fields ?? [] { body[field.name] = .string(fields[field.name] ?? "") }
        return await call("POST", "/integrations/\(integration)/\(action.name)", .object(body), timeout: APIClient.slow)
    }

    private func ids(_ list: [String]) -> JSONValue { .array(list.map(JSONValue.string)) }
}
