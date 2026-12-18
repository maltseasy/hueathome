import Foundation

/// What a room or `all` shows, since groups have no state of their own.
struct GroupState: Equatable {
    /// On when any member is lit.
    var on = false
    /// The mean brightness of the members that are lit (one without a brightness counts as 100, as on its
    /// tile), or of every member while none is: what switching the group on brings back.
    var brightness: Int?
    /// The colour or white of the first member that is lit.
    var color: String?
    var kelvin: Int?
    /// What the members run: an effect one of them runs, else "none" where one says so. The Effect row
    /// shows it chosen, and while it shows None a tap on None cannot end an effect that is running.
    var effect: String?
}

/// What a sheet edits, resolved from a snapshot: a device, a group, or every light.
struct ResolvedTarget: Equatable {
    var ref: TargetRef
    var name: String
    /// A group's are the union of its members'.
    var capabilities: [String: Capability]
    var state: Values
    var lit: Bool
    var reachable: Bool
    /// A group's devices, in name order.
    var members: [Device] = []
    /// A device's parts, in the order the server lists them (ripple, ring, lower light).
    var parts: [Device] = []
    var device: Device?
    var group: LightGroup?
}

enum Targets {
    static let allLightsName = "Whole home"

    /// Documents in the order a person reads them, as the page sorts them.
    static func byName<Document: Identifiable>(_ items: [Document], name: (Document) -> String) -> [Document]
    where Document.ID == String {
        items.sorted { a, b in
            switch name(a).localizedCompare(name(b)) {
            case .orderedAscending: true
            case .orderedDescending: false
            case .orderedSame: a.id < b.id
            }
        }
    }

    /// The devices without a parent that a room's power reaches, in name order: no part of a lamp (it is
    /// reached through its lamp), no sensor and no humidifier (`Device.isLight`).
    static func topDevices(_ snapshot: Snapshot) -> [Device] {
        byName(snapshot.devices.filter { $0.parent == nil && $0.isLight }, name: \.name)
    }

    /// The devices `all` reaches: every one of kind `light` without a parent, never a plug
    /// (`members('all')` in src/home.js).
    static func allLights(_ snapshot: Snapshot) -> [Device] {
        topDevices(snapshot).filter { $0.kind == "light" }
    }

    /// A room's members that the snapshot has, in name order: what its power reaches, and what makes it lit.
    static func members(of group: LightGroup, in snapshot: Snapshot) -> [Device] {
        topDevices(snapshot).filter { group.deviceIds.contains($0.id) }
    }

    static func groupState(_ members: [Device]) -> GroupState {
        let lit = members.filter(\.isLit)
        let source = lit.isEmpty ? members : lit
        let first = source.first { $0.state.color != nil || $0.state.kelvin != nil } ?? source.first
        let levels = mean(lit.isEmpty ? members.compactMap(\.state.brightness) : lit.map { $0.state.brightness ?? 100 })
        let effects = source.compactMap(\.state.effect)
        return GroupState(
            on: !lit.isEmpty,
            brightness: levels,
            color: first?.state.color,
            kelvin: first?.state.kelvin,
            effect: effects.first { $0 != "none" } ?? effects.first
        )
    }

    static func mean(_ levels: [Int]) -> Int? {
        guard !levels.isEmpty else { return nil }
        return Int((Double(levels.reduce(0, +)) / Double(levels.count)).rounded())
    }

    /// The capabilities of a group: every name any member has. A number spans the widest range,
    /// an enum offers every member's values, and a value is writable when any member can take it
    /// (the server sends each member the keys it has, clamped to its range).
    static func union(_ maps: [[String: Capability]]) -> [String: Capability] {
        var merged: [String: Capability] = [:]
        for map in maps {
            for (name, descriptor) in map {
                guard var seen = merged[name] else {
                    merged[name] = descriptor
                    continue
                }
                if descriptor.isWritable { seen.access = nil }
                if descriptor.assumed == true { seen.assumed = true }
                if let min = descriptor.min { seen.min = Swift.min(seen.min ?? min, min) }
                if let max = descriptor.max { seen.max = Swift.max(seen.max ?? max, max) }
                for value in descriptor.values ?? [] where !(seen.values ?? []).contains(value) {
                    seen.values = (seen.values ?? []) + [value]
                }
                merged[name] = seen
            }
        }
        return merged
    }

    /// Resolves a target against a snapshot, or nil when it is gone. A part counts as lit only
    /// while its lamp is too.
    static func resolve(_ ref: TargetRef, in snapshot: Snapshot) -> ResolvedTarget? {
        switch ref.kind {
        case .device: resolveDevice(ref, in: snapshot)
        case .group: resolveGroup(ref, in: snapshot)
        }
    }

    /// Whether commands to the two reach a light in common: a room and one of its lights, the whole home and
    /// anything in it, a lamp and its parts. On that light the one sent last wins.
    static func share(_ a: TargetRef, _ b: TargetRef, in snapshot: Snapshot) -> Bool {
        func lamps(_ ref: TargetRef) -> Set<String> {
            let target = resolve(ref, in: snapshot)
            return Set((target?.device.map { [$0] } ?? target?.members ?? []).map { $0.parent ?? $0.id })
        }
        return !lamps(a).isDisjoint(with: lamps(b))
    }

    private static func resolveDevice(_ ref: TargetRef, in snapshot: Snapshot) -> ResolvedTarget? {
        guard let device = snapshot.devices.first(where: { $0.id == ref.id }) else { return nil }
        let parent = device.parent.flatMap { id in snapshot.devices.first { $0.id == id } }
        return ResolvedTarget(
            ref: ref,
            name: device.name,
            capabilities: device.capabilities,
            state: device.state,
            lit: device.isLit && (parent?.isLit ?? true),
            reachable: device.reachable,
            parts: snapshot.devices.filter { $0.parent == ref.id },
            device: device
        )
    }

    private static func resolveGroup(_ ref: TargetRef, in snapshot: Snapshot) -> ResolvedTarget? {
        let group = snapshot.groups.first { $0.id == ref.id }
        if group == nil && !ref.isAll { return nil }
        let members = group.map { self.members(of: $0, in: snapshot) } ?? allLights(snapshot)
        let state = groupState(members)
        var values: Values = ["on": .bool(state.on)]
        if let brightness = state.brightness { values["brightness"] = .number(Double(brightness)) }
        if let color = state.color { values["color"] = .string(color) }
        if let kelvin = state.kelvin { values["kelvin"] = .number(Double(kelvin)) }
        if let effect = state.effect { values["effect"] = .string(effect) }
        // What the sheet offers is what a light that answers can take; a colour field no answering light
        // could use would do nothing. With none answering it shows what the members could do.
        let answering = members.filter(\.reachable)
        return ResolvedTarget(
            ref: ref,
            name: group?.name ?? allLightsName,
            capabilities: union((answering.isEmpty ? members : answering).map(\.capabilities)),
            state: values,
            lit: state.on,
            reachable: members.contains(where: \.reachable),
            members: members,
            group: group
        )
    }
}
