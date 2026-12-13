import Foundation

/// What a command is aimed at: one device, or a group (a room, or `all`).
struct TargetRef: Hashable, Identifiable {
    enum Kind: String {
        case device, group
    }

    var kind: Kind
    var id: String

    /// The group id that means every light without a parent, never a plug (docs/api.md).
    static let allID = "all"
    static let all = TargetRef(kind: .group, id: allID)

    static func device(_ id: String) -> TargetRef { TargetRef(kind: .device, id: id) }
    static func group(_ id: String) -> TargetRef { TargetRef(kind: .group, id: id) }

    var isAll: Bool { kind == .group && id == Self.allID }
}

/// Writable capability values to set, plus an optional `transitionMs` (docs/api.md, "Changes").
typealias Change = Values

enum ChangeRules {
    /// Keys that are, or belong to, the one colour source a Change may name (`LOOKS` in src/home.js).
    static let colorKeys = ["color", "kelvin", "effect", "segments"]

    static func namesColorSource(_ change: Change) -> Bool {
        if change["color"] != nil || change["kelvin"] != nil || change["segments"] != nil { return true }
        if let effect = change["effect"], effect != .string("none") { return true }
        return false
    }

    /// Merges two Changes for one target that meet before either is sent: the newer keys win, and
    /// when the newer one names a colour source the older one's colour keys go, so a merged Change
    /// never holds two colour sources. `transitionMs` is the newer one's or absent. The page's
    /// `mergeChange` (public/js/command-queue.js) is the same rule.
    static func merge(_ older: Change, _ newer: Change) -> Change {
        var merged = older
        merged.removeValue(forKey: "transitionMs")
        if namesColorSource(newer) {
            for key in colorKeys { merged.removeValue(forKey: key) }
        }
        return merged.merging(newer) { _, new in new }
    }

    /// The server never implies `on`: a Change sent to something that is off gets `"on": true`,
    /// unless it already says what `on` should be.
    static func withPower(_ change: Change, isOn: Bool) -> Change {
        if isOn || change["on"] != nil { return change }
        return change.merging(["on": true]) { current, _ in current }
    }

    /// A Change as it is sent to what the person aimed it at: with "on" where alone it would change nothing.
    static func withPower(_ change: Change, for target: ResolvedTarget) -> Change {
        withPower(change, isOn: reaches(change, target))
    }

    /// Whether a Change sent as it is would change anything. A light takes it while it is on.
    /// For a room the server skips the members that are off and drops the keys a member lacks,
    /// so the room is on for this Change only if a lit member can take it: a room lit only by
    /// a plug is off as far as a brightness goes.
    static func reaches(_ change: Change, _ target: ResolvedTarget) -> Bool {
        guard target.ref.kind != .device else { return target.lit }
        return target.members.contains { member in
            member.isLit && change.keys.contains { member.capabilities[$0].isWritable }
        }
    }
}
