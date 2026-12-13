import Foundation
import Testing
@testable import HueAtHome

/// Stands in for the server's HTTP side: records each request and answers from a list.
final class StubServer {
    struct Answer {
        var status = 200
        var body = #"{"results":[]}"#
    }

    private(set) var requests: [URLRequest] = []
    /// Answers in the order they are given; when none is left every request is accepted.
    var answers: [Answer] = []
    /// No answer at all, as when the phone is off the tailnet.
    var unreachable = false
    /// When set, each request waits here until `release()`.
    var holding = false
    private var waiting: [CheckedContinuation<Void, Never>] = []

    let address: ServerAddress

    init(_ typed: String = "mac-mini") {
        guard let address = ServerAddress(typed: typed) else { fatalError("Bad test address \(typed)") }
        self.address = address
    }

    var client: APIClient { APIClient(address: address, transport: transport) }

    var transport: Transport {
        { [self] request in
            requests.append(request)
            if holding { await withCheckedContinuation { waiting.append($0) } }
            if unreachable { throw URLError(.notConnectedToInternet) }
            let answer = answers.isEmpty ? Answer() : answers.removeFirst()
            guard let url = request.url,
                let response = HTTPURLResponse(url: url, statusCode: answer.status, httpVersion: nil, headerFields: nil)
            else { throw URLError(.badURL) }
            return (Data(answer.body.utf8), response)
        }
    }

    func answer(_ body: String, status: Int = 200) {
        answers.append(Answer(status: status, body: body))
    }

    /// Lets the oldest request that is waiting finish, and keeps the rest.
    func releaseFirst() {
        guard !waiting.isEmpty else { return }
        waiting.removeFirst().resume()
    }

    /// Lets every request that is waiting finish.
    func release() {
        holding = false
        waiting.forEach { $0.resume() }
        waiting = []
    }

    /// What each request carried, as JSON.
    var bodies: [JSONValue] {
        requests.compactMap { request in
            request.httpBody.flatMap { try? JSONDecoder().decode(JSONValue.self, from: $0) }
        }
    }

    /// The one action of each `POST /actions`.
    var actions: [JSONValue] {
        bodies.compactMap { body in
            guard case .object(let fields) = body, let actions = fields["actions"]?.arrayValue else { return nil }
            return actions.first
        }
    }

    var paths: [String] { requests.map { ($0.httpMethod ?? "") + " " + ($0.url?.path ?? "") } }
}

/// Waits for something a task does a moment later, without sleeping longer than needed.
func until(_ what: String, sourceLocation: SourceLocation = #_sourceLocation, _ condition: () -> Bool) async {
    for _ in 0..<400 {
        if condition() { return }
        try? await Task.sleep(for: .milliseconds(5))
    }
    Issue.record("Timed out waiting until \(what)", sourceLocation: sourceLocation)
}
