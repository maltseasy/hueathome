import Foundation
import Observation
import os

/// What a hand did that the phone should be felt to answer, counted so that the same twice is felt twice.
struct Felt: Equatable {
    var haptic: Haptic
    var count: Int
}

/// An error shown at the bottom of the screen for a few seconds.
struct ToastMessage: Equatable, Identifiable {
    let id: Int
    var text: String
}

/// The live state of one server and the only way the screens change it. State comes from the
/// event stream alone; a command is shown at once, held against the server's slower echo, and
/// sent through the queue.
@Observable
final class LiveStore {
    /// How long to wait before opening a dropped stream again (`RETRY_MS` in public/js/live-state.js).
    static let retryDelay: Duration = .seconds(5)
    /// How long an error stays up unless tapped away (Carbon's toast on the page, `timeout={8000}`).
    static let toastDuration: Duration = .seconds(8)
    /// How long a new connection may say nothing before the person is told. Without Tailscale a
    /// connection to its address hangs rather than failing, and what shows may be long out of date.
    static let patience: Duration = .seconds(6)

    let address: ServerAddress
    /// What the server last sent. Nil until the first snapshot: then only "Connecting…" shows.
    private(set) var snapshot: Snapshot?
    /// The stream dropped and is being retried. What was last known stays on screen.
    private(set) var offline = false
    /// What is on screen is from before the app was away: until the server speaks again it is shown as out of
    /// date.
    private(set) var stale = false
    /// The server sent a snapshot this build cannot read: the app and the server are of different versions.
    private(set) var unreadable = false
    private(set) var toast: ToastMessage?
    private(set) var felt: Felt?

    private var holds = HoldBook()

    @ObservationIgnored private let client: APIClient
    @ObservationIgnored private let source: EventSource
    @ObservationIgnored private let retryDelay: Duration
    @ObservationIgnored private let gaps: CommandQueue.Gaps
    @ObservationIgnored private let patience: Duration
    @ObservationIgnored private let log = Logger(subsystem: "hueathome", category: "store")
    @ObservationIgnored private var listening: Task<Void, Never>?
    @ObservationIgnored private var silence: Task<Void, Never>?
    @ObservationIgnored private var expiry: Task<Void, Never>?
    @ObservationIgnored private var toastTimer: Task<Void, Never>?
    @ObservationIgnored private var toastCount = 0
    @ObservationIgnored private lazy var queue = CommandQueue(
        send: { [weak self] target, change in try await self?.send(change, to: target) },
        gaps: gaps,
        onError: { [weak self] error, target in self?.fail(error, of: target) },
        onIdle: { [weak self] target in self?.release(target, after: HoldBook.echo) },
        overlaps: { [weak self] a, b in self?.snapshot.map { Targets.share(a, b, in: $0) } ?? false })

    init(
        address: ServerAddress, client: APIClient? = nil, source: EventSource? = nil,
        retryDelay: Duration = LiveStore.retryDelay, gaps: CommandQueue.Gaps = CommandQueue.Gaps(),
        patience: Duration = LiveStore.patience
    ) {
        self.address = address
        self.client = client ?? APIClient(address: address)
        self.source = source ?? LiveEventSource.make()
        self.retryDelay = retryDelay
        self.gaps = gaps
        self.patience = patience
    }

    // ---- what the screens draw ----

    /// Whether a command goes anywhere: nothing is sent while the server is away, or while what is on screen
    /// may be out of date and a tap would mean the opposite of what it shows.
    var canSend: Bool { !offline && !stale }

    /// The snapshot with what the person just set laid over it.
    var shown: Snapshot? {
        guard let snapshot else { return nil }
        return Display.snapshot(snapshot, holds: holds, at: Date())
    }

    /// A light, room or `all` as the screen shows it, or nil when it is gone.
    func target(_ ref: TargetRef) -> ResolvedTarget? {
        guard let shown else { return nil }
        return Display.target(ref, in: shown, holds: holds, at: Date())
    }

    // ---- the stream ----

    /// Opens the stream and keeps it open, trying again after a drop. Each connection starts
    /// with a snapshot, so opening it is also how the app catches up after being away.
    func start() {
        guard listening == nil else { return }
        if snapshot != nil {
            stale = true
            offline = false
        }
        listening = Task { [weak self, source, address, retryDelay] in
            while !Task.isCancelled {
                self?.awaitWord()
                do {
                    for try await event in source(address) {
                        self?.silence?.cancel()
                        self?.take(event)
                    }
                } catch {}
                self?.silence?.cancel()
                if Task.isCancelled { return }
                self?.lost()
                try? await Task.sleep(for: retryDelay)
            }
        }
    }

    /// Opens the stream again now, for someone who will not wait for the next try.
    func retry() {
        guard listening != nil else { return }
        stop()
        start()
    }

    /// Closes the stream, as when the app leaves the screen.
    func stop() {
        listening?.cancel()
        listening = nil
        silence?.cancel()
    }

    /// Says the server cannot be reached if a connection stays quiet, while it goes on waiting.
    private func awaitWord() {
        silence?.cancel()
        silence = Task { [weak self, patience] in
            try? await Task.sleep(for: patience)
            if !Task.isCancelled { self?.lost() }
        }
    }

    private func take(_ event: ServerSentEvent) {
        let data = Data(event.data.utf8)
        switch event.name {
        case "state":
            guard let fresh = try? JSONDecoder().decode(Snapshot.self, from: data) else {
                log.error("Could not read the snapshot")
                unreadable = true
                return
            }
            if !canSend || snapshot == nil { log.info("Event stream connected") }
            snapshot = fresh
            offline = false
            stale = false
            unreadable = false
        case "change":
            // A change means nothing without the snapshot it changes.
            guard snapshot != nil, let change = try? JSONDecoder().decode(DocumentChange.self, from: data) else { return }
            snapshot?.apply(change)
        default:
            break
        }
    }

    private func lost() {
        if !offline { log.warning("Event stream lost") }
        offline = true
    }

    // ---- commands ----

    /// Sets values on a light, a room or every light. `on` is never implied by the
    /// server, so a change to something that shows off switches it on as well.
    func set(_ change: Change, on ref: TargetRef) {
        guard canSend, let shown, let target = Display.target(ref, in: shown, holds: holds, at: Date()) else { return }
        if let haptic = Haptic(change, on: target) { felt = Felt(haptic: haptic, count: (felt?.count ?? 0) + 1) }
        let full = ChangeRules.withPower(change, for: target)
        hold(Display.holds(for: full, to: ref, in: shown), sentTo: ref)
        queue.push(full, to: ref)
    }

    func allOff() {
        set(["on": false], on: .all)
    }

    /// Sends now what still waits for any light, before a request that goes around the queue (a scene), which it
    /// would otherwise undo when it lands after.
    func sendWaiting() async {
        await queue.flush { _ in true }
    }

    private func send(_ change: Change, to ref: TargetRef) async throws {
        let results = try await client.send(change, to: ref)
        // One that already reads as not answering says so where it is, nowhere else (`act` in web/api.js): the
        // others still changed. When nothing took the change the server answers 502, and the client throws.
        let away = Set((snapshot?.devices ?? []).filter { !$0.reachable }.map(\.id))
        guard
            let failed = results.first(where: {
                !$0.ok && !($0.error?.code == "device_unreachable" && away.contains($0.device ?? ""))
            })
        else { return }
        throw ServerError(
            code: failed.error?.code ?? "failed", message: failed.error?.message ?? "A light did not take the change.")
    }

    /// After a failure the truth shows at once: nothing that target was sent is kept on screen. What the
    /// others were sent stays, as their requests are still out.
    private func fail(_ error: Error, of target: TargetRef) {
        if error is CancellationError { return }
        log.warning("Command failed: \(error.localizedDescription, privacy: .public)")
        release(target)
        complain(error)
    }

    /// Says why a request failed, unless the notice that the server is away already says it.
    private func complain(_ error: Error) {
        if offline, error as? ServerError == .noAnswer { return }
        show(error.localizedDescription)
    }

    // ---- everything else: names, rooms, automations, integrations ----

    /// Sends one request that is not a light's state (see `Writes.swift`). A failure is shown as
    /// the toast, as the page's `call` does; what it changed comes back on the event stream.
    /// Returns whether it worked; while nothing can be sent, it does not.
    @discardableResult
    func call(_ method: String, _ path: String, _ body: JSONValue? = nil, timeout: TimeInterval = APIClient.timeout) async -> Bool {
        await answer(method, path, body, timeout: timeout) != nil
    }

    /// The same, with what the server answered; nil when it did not work.
    func answer(_ method: String, _ path: String, _ body: JSONValue? = nil, timeout: TimeInterval = APIClient.timeout) async -> Data? {
        guard canSend else { return nil }
        do {
            return try await client.call(method, path, body, timeout: timeout)
        } catch is CancellationError {
            return nil
        } catch {
            log.warning("Request failed: \(error.localizedDescription, privacy: .public)")
            complain(error)
            return nil
        }
    }

    /// A read that is for showing, not for state: nothing is said when it fails, as the page says nothing,
    /// and nil lets a screen keep what it has.
    func read(_ path: String) async -> Data? {
        try? await client.call("GET", path)
    }

    // ---- holds ----

    private func hold(_ changes: [TargetRef: Change], sentTo line: TargetRef) {
        let until = Date().addingTimeInterval(HoldBook.duration)
        for (target, change) in changes { holds.hold(change, for: target, until: until, line: line) }
        scheduleExpiry()
    }

    /// Lets go of what a target's requests carried, once its echo has had `delay` to arrive.
    private func release(_ line: TargetRef, after delay: TimeInterval = 0) {
        holds.end(line, at: Date().addingTimeInterval(delay))
        scheduleExpiry()
    }

    /// Wakes when the next hold runs out, so the screen goes back to what the server says.
    private func scheduleExpiry() {
        expiry?.cancel()
        guard let next = holds.nextExpiry else { return }
        let wait = max(0, next.timeIntervalSinceNow) + 0.001
        expiry = Task { [weak self] in
            try? await Task.sleep(for: .seconds(wait))
            guard !Task.isCancelled, let self else { return }
            self.holds.prune(at: Date())
            self.scheduleExpiry()
        }
    }

    // ---- the toast ----

    func show(_ text: String) {
        toastCount += 1
        toast = ToastMessage(id: toastCount, text: text)
        toastTimer?.cancel()
        toastTimer = Task { [weak self] in
            try? await Task.sleep(for: Self.toastDuration)
            guard !Task.isCancelled else { return }
            self?.toast = nil
        }
    }

    func dismissToast() {
        toastTimer?.cancel()
        toast = nil
    }
}
