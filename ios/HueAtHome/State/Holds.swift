import Foundation

/// Values a person has just set, shown in place of what the server reports until the request that carries
/// them has returned (the server's echo comes first), so that a slow or older echo never snaps a slider back
/// under the finger (the page's `HeldInput` does the same for its controls). A value whose request never
/// returns runs out after `duration`.
struct HoldBook: Equatable {
    /// The longest a value is shown against the server's word, should its request never return.
    static let duration: TimeInterval = 30
    /// The echo is on its way when a request returns, but on another connection: this much is left for it.
    static let echo: TimeInterval = 0.5

    private struct Held: Equatable {
        var value: JSONValue
        var until: Date
        /// The target whose request carries it.
        var line: TargetRef
    }

    private var entries: [TargetRef: [String: Held]] = [:]

    var isEmpty: Bool { entries.isEmpty }

    /// Holds every value of a Change for a target, carried by the requests of `line` (the target's own
    /// unless a room's command shows on its lights). `transitionMs` is how to get there, not a value.
    mutating func hold(_ change: Change, for target: TargetRef, until: Date, line: TargetRef? = nil) {
        for (name, value) in change where name != "transitionMs" {
            entries[target, default: [:]][name] = Held(value: value, until: until, line: line ?? target)
        }
    }

    /// The values still held for a target at a time.
    func values(for target: TargetRef, at now: Date) -> Values {
        (entries[target] ?? [:]).filter { $0.value.until > now }.mapValues(\.value)
    }

    /// The server has answered what `line` sent: nothing it carried stays longer than until `end`. What
    /// another target's requests carry stays as it is.
    mutating func end(_ line: TargetRef, at end: Date) {
        for (target, held) in entries {
            for (name, value) in held where value.line == line && value.until > end {
                entries[target]?[name]?.until = end
            }
        }
    }

    /// Drops what has run out. Returns whether anything was dropped.
    @discardableResult
    mutating func prune(at now: Date) -> Bool {
        let before = self
        for (target, held) in entries {
            let live = held.filter { $0.value.until > now }
            entries[target] = live.isEmpty ? nil : live
        }
        return self != before
    }

    /// When the next hold runs out, if any is left.
    var nextExpiry: Date? {
        entries.values.flatMap(\.values).map(\.until).min()
    }
}

/// The same for what the store does not hold, a room's rule or what is in it (`useHeld` in web/controls.jsx):
/// what a finger set is shown until the request for it has returned, unless the finger has moved since.
struct Held<Value> {
    private(set) var value: Value?
    private var moves = 0

    /// Shows `next`; answers which move this is, to let it go by.
    mutating func hold(_ next: Value) -> Int {
        moves += 1
        value = next
        return moves
    }

    /// The request of `move` has returned: what a later one holds stays.
    mutating func release(_ move: Int) {
        if move == moves { value = nil }
    }
}

/// What the screen shows: the server's snapshot with held values laid over it.
enum Display {
    /// The snapshot as the screen shows it: each device's state with that device's holds on top.
    static func snapshot(_ snapshot: Snapshot, holds: HoldBook, at now: Date) -> Snapshot {
        guard !holds.isEmpty else { return snapshot }
        var shown = snapshot
        for index in shown.devices.indices {
            let held = holds.values(for: .device(shown.devices[index].id), at: now)
            guard !held.isEmpty else { continue }
            shown.devices[index].state.merge(held) { _, held in held }
        }
        return shown
    }

    /// A target resolved against what the screen shows; a group's own holds (a colour or white
    /// picked for the whole room) lie over what its members add up to.
    static func target(_ ref: TargetRef, in shown: Snapshot, holds: HoldBook, at now: Date) -> ResolvedTarget? {
        guard var target = Targets.resolve(ref, in: shown) else { return nil }
        if ref.kind == .group {
            target.state.merge(holds.values(for: ref, at: now)) { _, held in held }
        }
        return target
    }

    /// The holds one command creates. A device holds everything it was sent. A group command
    /// reaches every reachable member when it names `on`, and only the members that are on
    /// otherwise (the server skips the rest), so exactly those tiles show the new power and
    /// brightness straight away.
    static func holds(for change: Change, to ref: TargetRef, in shown: Snapshot) -> [TargetRef: Change] {
        var holds: [TargetRef: Change] = [ref: change]
        guard ref.kind == .group, let target = Targets.resolve(ref, in: shown) else { return holds }
        for member in target.members where member.reachable && (change["on"] != nil || member.state.on) {
            var shownOnTile: Change = [:]
            if let on = change["on"] { shownOnTile["on"] = on }
            if let brightness = change["brightness"], member.capabilities["brightness"].isWritable {
                shownOnTile["brightness"] = brightness
            }
            if !shownOnTile.isEmpty { holds[.device(member.id)] = shownOnTile }
        }
        return holds
    }
}
