import Foundation

/// Opens the server's event stream. The stream ends by throwing when the connection drops or
/// goes quiet, and stops when whoever reads it stops. Tests pass their own.
typealias EventSource = (ServerAddress) -> AsyncThrowingStream<ServerSentEvent, Error>

/// `GET /api/v1/events` over URLSession, read and split into events off the main actor so a
/// long snapshot never holds up a finger on a slider.
enum LiveEventSource {
    /// A stream with nothing on it for this long is taken as dropped. The server writes a ping
    /// every 15 s, so a healthy stream never goes two pings without data.
    nonisolated static let idleTimeout: TimeInterval = 40

    static func make() -> EventSource {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = idleTimeout
        // Fail at once when the server cannot be reached: the store shows that and tries again.
        configuration.waitsForConnectivity = false
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.urlCache = nil
        let session = URLSession(configuration: configuration)
        return { address in events(from: address.api("/events"), session: session) }
    }

    nonisolated static func events(from url: URL, session: URLSession) -> AsyncThrowingStream<ServerSentEvent, Error> {
        AsyncThrowingStream { continuation in
            let reading = Task {
                do {
                    var request = URLRequest(url: url)
                    request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
                    request.timeoutInterval = idleTimeout
                    let (bytes, response) = try await session.bytes(for: request)
                    guard (response as? HTTPURLResponse)?.statusCode == 200 else {
                        throw URLError(.badServerResponse)
                    }
                    var parser = ServerSentEventParser()
                    for try await byte in bytes {
                        if let event = parser.feed(byte) { continuation.yield(event) }
                    }
                    // The server never ends the stream itself: an end is a drop.
                    continuation.finish(throwing: URLError(.networkConnectionLost))
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in reading.cancel() }
        }
    }
}
