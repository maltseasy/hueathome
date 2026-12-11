import Foundation

/// Values a person has just set, shown in place of what the server reports until the server has
/// had time to catch up. Without this a slow echo of the old state would snap a slider back under
/// the finger (the page's `HeldInput` does the same for its controls).
struct HoldBook: Equatable {
    /// How long a control ignores live values after being touched (`HOLD_MS` in public/js/app.js).
    static let duration: TimeInterval = 3

    private struct Held: Equatable {
        var value: JSONValue
        var until: Date
    }

    private var entries: [TargetRef: [String: Held]] = [:]

    var isEmpty: Bool { entries.isEmpty }

    /// Holds every value of a Change for a target. `transitionMs` is how to get there, not a value.
    mutating func hold(_ change: Change, for target: TargetRef, until: Date) {
        for (name, value) in change where name != "transitionMs" {
            entries[target, default: [:]][name] = Held(value: value, until: until)
        }
    }

    /// The values still held for a target at a time.
    func values(for target: TargetRef, at now: Date) -> Values {
        (entries[target] ?? [:]).filter { $0.value.until > now }.mapValues(\.value)
    }

    /// Stops protecting recent changes, as after a command failed, so the truth shows.
    mutating func releaseAll() {
        entries.removeAll()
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
