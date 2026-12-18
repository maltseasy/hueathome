import Foundation

/// Sends changes without flooding the server while a slider is dragged. Per light or room: one
/// request at a time, a short gap between requests, and what arrives meanwhile is merged so only
/// the latest is sent. The page's `CommandQueue` (public/js/command-queue.js) is the same. Lines that reach a light in
/// common are kept in order: what waits on one is sent before what the other is given after it.
final class CommandQueue {
    /// Pause after each request. A Hue bridge handles about 10 light commands or 1 room command a second.
    struct Gaps {
        var device: Duration = .milliseconds(100)
        var group: Duration = .milliseconds(500)
    }

    private struct Line {
        var pending: Change?
        var busy = false
    }

    private var lines: [TargetRef: Line] = [:]
    private let send: (TargetRef, Change) async throws -> Void
    private let gaps: Gaps
    private let sleep: (Duration) async -> Void
    private let onError: (Error, TargetRef) -> Void
    private let onIdle: (TargetRef) -> Void
    private let overlaps: (TargetRef, TargetRef) -> Bool

    /// - Parameters:
    ///   - send: sends one Change to one target; throws an error whose description is fit to show.
    ///   - sleep: waits between requests (tests pass their own).
    ///   - onError: told about each request that failed, and whose it was.
    ///   - onIdle: told when a request has returned and nothing waits behind it, also after a failure.
    ///   - overlaps: whether two targets reach a light in common (a room and one of its lights).
    init(
        send: @escaping (TargetRef, Change) async throws -> Void,
        gaps: Gaps = Gaps(),
        sleep: @escaping (Duration) async -> Void = { try? await Task.sleep(for: $0) },
        onError: @escaping (Error, TargetRef) -> Void,
        onIdle: @escaping (TargetRef) -> Void = { _ in },
        overlaps: @escaping (TargetRef, TargetRef) -> Bool = { _, _ in false }
    ) {
        self.send = send
        self.gaps = gaps
        self.sleep = sleep
        self.onError = onError
        self.onIdle = onIdle
        self.overlaps = overlaps
    }

    func push(_ change: Change, to target: TargetRef) {
        var line = lines[target] ?? Line()
        line.pending = line.pending.map { ChangeRules.merge($0, change) } ?? change
        let idle = !line.busy
        line.busy = true
        lines[target] = line
        if idle { Task { await drain(target) } }
    }

    /// Sends at once, without waiting out its gap, what waits on each line `shares` picks. On the server a light's
    /// last command wins, so a room's last value must not land after, and undo, what one of its lights or a scene
    /// was given since. A request already out reached the server first anyway.
    func flush(where shares: (TargetRef) -> Bool) async {
        for (target, line) in lines where line.pending != nil && shares(target) {
            guard let change = lines[target]?.pending else { continue }
            lines[target]?.pending = nil
            await deliver(change, to: target)
        }
    }

    private func drain(_ target: TargetRef) async {
        while lines[target]?.pending != nil {
            await flush { $0 != target && overlaps($0, target) }
            guard let change = lines[target]?.pending else { break }
            lines[target]?.pending = nil
            await deliver(change, to: target)
            await sleep(target.kind == .device ? gaps.device : gaps.group)
        }
        lines[target] = nil
    }

    private func deliver(_ change: Change, to target: TargetRef) async {
        do {
            try await send(target, change)
        } catch {
            // What waits behind a switch-on that failed still needs it: alone it is refused as "off",
            // and that would take the place of why the first one failed.
            if change["on"] == true, let waiting = lines[target]?.pending {
                lines[target]?.pending = ChangeRules.withPower(waiting, isOn: false)
            }
            onError(error, target)
        }
        if lines[target]?.pending == nil { onIdle(target) }
    }
}
