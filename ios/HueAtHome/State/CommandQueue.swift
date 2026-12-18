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
        /// The push `pending` last took: lines that share a light send theirs in that order.
        var stamp = 0
        /// The request out, while one is: whoever sends a line's value waits for it, so one goes at a time.
        var out: Task<Void, Never>?
    }

    private var lines: [TargetRef: Line] = [:]
    private var pushes = 0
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
        pushes += 1
        line.stamp = pushes
        let idle = !line.busy
        line.busy = true
        lines[target] = line
        if idle { Task { await drain(target) } }
    }

    /// Sends, without waiting out its gap, what waits on each line `shares` picks. On the server a light's last
    /// command wins, so a room's last value must not land after, and undo, what one of its lights or a scene was
    /// given since.
    func flush(where shares: (TargetRef) -> Bool) async {
        for target in lines.keys where lines[target]?.pending != nil && shares(target) {
            _ = await sendWaiting(on: target)
        }
    }

    private func drain(_ target: TargetRef) async {
        while true {
            // What waits on a line sharing a light with this one, set before this line's last value, goes first.
            let stamp = lines[target]?.stamp ?? 0
            await flush { $0 != target && (lines[$0]?.stamp ?? .max) < stamp && overlaps($0, target) }
            guard await sendWaiting(on: target) else { break }
            await sleep(target.kind == .device ? gaps.device : gaps.group)
        }
        lines[target] = nil
    }

    /// Sends what waits on a line once the request it has out has returned: a value without `on` sent beside the
    /// switch-on it follows would find the light still off. Whether there was anything to send.
    private func sendWaiting(on target: TargetRef) async -> Bool {
        while let out = lines[target]?.out { await out.value }
        guard let change = lines[target]?.pending else { return false }
        lines[target]?.pending = nil
        let request = Task {
            await deliver(change, to: target)
            lines[target]?.out = nil
        }
        lines[target]?.out = request
        await request.value
        return true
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
