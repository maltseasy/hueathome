import Foundation

/// Sends changes without flooding the server while a slider is dragged. Per light or room: one
/// request at a time, a short gap between requests, and what arrives meanwhile is merged so only
/// the latest is sent. The page's `CommandQueue` (public/js/command-queue.js) is the same.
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

    /// - Parameters:
    ///   - send: sends one Change to one target; throws an error whose description is fit to show.
    ///   - sleep: waits between requests (tests pass their own).
    ///   - onError: told about each request that failed, and whose it was.
    ///   - onIdle: told when a request has returned and nothing waits behind it, also after a failure.
    init(
        send: @escaping (TargetRef, Change) async throws -> Void,
        gaps: Gaps = Gaps(),
        sleep: @escaping (Duration) async -> Void = { try? await Task.sleep(for: $0) },
        onError: @escaping (Error, TargetRef) -> Void,
        onIdle: @escaping (TargetRef) -> Void = { _ in }
    ) {
        self.send = send
        self.gaps = gaps
        self.sleep = sleep
        self.onError = onError
        self.onIdle = onIdle
    }

    func push(_ change: Change, to target: TargetRef) {
        var line = lines[target] ?? Line()
        line.pending = line.pending.map { ChangeRules.merge($0, change) } ?? change
        let idle = !line.busy
        line.busy = true
        lines[target] = line
        if idle { Task { await drain(target) } }
    }

    private func drain(_ target: TargetRef) async {
        while let change = lines[target]?.pending {
            lines[target]?.pending = nil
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
            await sleep(target.kind == .device ? gaps.device : gaps.group)
        }
        lines[target] = nil
    }
}
