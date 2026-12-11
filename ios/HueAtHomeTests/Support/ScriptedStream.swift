import Foundation
@testable import HueAtHome

/// Stands in for the server's event stream: a test decides what arrives and when it drops.
final class ScriptedStream {
    private var connections: [AsyncThrowingStream<ServerSentEvent, Error>.Continuation] = []

    /// How many times the stream has been opened.
    var opened: Int { connections.count }
    /// How many connections the reader gave up, as the store does when the app leaves the screen.
    private(set) var closed = 0

    var source: EventSource {
        { [self] _ in
            AsyncThrowingStream { continuation in
                // Called on whichever thread ends the stream, so the count hops back here. A
                // connection that drops finishes instead, and is not counted.
                continuation.onTermination = { [weak self] termination in
                    guard case .cancelled = termination else { return }
                    Task { @MainActor [weak self] in self?.closed += 1 }
                }
                connections.append(continuation)
            }
        }
    }

    /// Delivers one event on the newest connection.
    func send(_ name: String, _ data: String) {
        connections.last?.yield(ServerSentEvent(name: name, data: data))
    }

    /// Breaks the newest connection, as when the phone leaves the tailnet.
    func drop() {
        connections.last?.finish(throwing: URLError(.networkConnectionLost))
    }
}

extension Fixtures {
    static func text(_ name: String, _ ext: String) -> String {
        String(decoding: data(name, ext), as: UTF8.self)
    }

    /// The events of the recorded demo stream: a snapshot, then three device changes.
    static func events() -> [ServerSentEvent] {
        var parser = ServerSentEventParser()
        return eventStream().compactMap { parser.feed($0) }
    }
}
