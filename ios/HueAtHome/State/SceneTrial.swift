import Foundation

/// Shows each look the builder sets on its light as it is set, without flooding the lights while a slider moves
/// (the page's sliders send about five values a second): one request at a time, a short gap after each, and of
/// what comes meanwhile for one light only the newest is sent.
final class SceneTrial {
    private var waiting: [String: JSONValue] = [:]
    /// The lights that wait, in the order they asked.
    private var queue: [String] = []
    private var running = false
    private let gap: Duration
    private let send: (JSONValue) async -> Void

    /// - Parameter send: shows one `POST /scenes/try` body, and returns when the server has answered.
    init(gap: Duration = .milliseconds(200), send: @escaping (JSONValue) async -> Void) {
        self.gap = gap
        self.send = send
    }

    /// Shows `trial` on `light` when its turn comes; a look that has not been shown yet is replaced by this one.
    func push(_ trial: JSONValue, for light: String) {
        if waiting.updateValue(trial, forKey: light) == nil { queue.append(light) }
        guard !running else { return }
        running = true
        Task { await drain() }
    }

    private func drain() async {
        while !queue.isEmpty {
            let light = queue.removeFirst()
            if let trial = waiting.removeValue(forKey: light) { await send(trial) }
            try? await Task.sleep(for: gap)
        }
        running = false
    }
}
