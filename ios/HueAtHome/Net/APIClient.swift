import Foundation

/// A failure with text fit to show as it is: the server's own message, or why there was none.
struct ServerError: LocalizedError, Equatable {
    /// The server's stable code (`device_off`, `forbidden`…), or one of this app's own.
    var code: String
    var message: String

    var errorDescription: String? { message }

    static let noAnswer = ServerError(code: "no_answer", message: "Can't reach the server. Check this phone is online.")
}

/// One entry of what `POST /actions` answers: whether one device took the change.
struct ActionResult: Decodable, Equatable {
    var device: String?
    var ok: Bool
    var error: Failure?

    struct Failure: Decodable, Equatable {
        var code: String
        var message: String
    }
}

/// Sends one request and returns the body with its status. Tests pass their own.
typealias Transport = (URLRequest) async throws -> (Data, HTTPURLResponse)

/// The requests this app makes to `/api/v1` (docs/api.md). State never comes from here: it
/// comes from the event stream alone.
struct APIClient {
    /// How long a command may take before the person is told it did not arrive. The server
    /// answers a light that does not respond within a few seconds itself.
    static let timeout: TimeInterval = 10
    /// For what the server answers only once something slow is done: removing a Zigbee device waits for it to
    /// leave the network (up to 15 s, and once more with force, src/drivers/zigbee.js), and an integration's
    /// action such as a Dreo sign-in signs in to Dreo's cloud and then asks it about each humidifier.
    static let slow: TimeInterval = 40

    var address: ServerAddress
    var transport: Transport = APIClient.urlSession()

    /// The home document, which every server answers: used to check a typed address.
    func home(timeout: TimeInterval = APIClient.timeout) async throws -> Home {
        let data = try await request("GET", "/home", timeout: timeout)
        guard let home = try? JSONDecoder().decode(Home.self, from: data) else {
            throw ServerError(code: "not_hueathome", message: "Something answered at that address, but it is not hueathome.")
        }
        return home
    }

    /// One Change for one light, room or `all`.
    func send(_ change: Change, to target: TargetRef) async throws -> [ActionResult] {
        try await send(change, to: [target])
    }

    /// The same Change for each of these, in one request, and what each device said to it. A light that does
    /// not answer is no failure while others took the change: it stays among the results. Any other failure is
    /// thrown, as is a change that nothing took (the server then answers with an error).
    func send(_ change: Change, to targets: [TargetRef]) async throws -> [ActionResult] {
        let actions = targets.map { JSONValue.object([$0.kind.rawValue: .string($0.id), "set": .object(change)]) }
        // The server runs them one after another, so the waits for lights that do not answer add up.
        let data = try await request(
            "POST", "/actions", body: .object(["actions": .array(actions)]),
            timeout: targets.count > 1 ? Self.slow : Self.timeout)
        let results = (try? JSONDecoder().decode(Answer.self, from: data))?.results?.items ?? []
        guard let failed = results.first(where: { !$0.ok && $0.error?.code != "device_unreachable" }) else { return results }
        throw ServerError(
            code: failed.error?.code ?? "failed", message: failed.error?.message ?? "A light did not take the change.")
    }

    private struct Answer: Decodable {
        var results: LossyList<ActionResult>?
        var error: ActionResult.Failure?
    }

    /// Any other request to `/api/v1`: a rename, a room, an automation, an integration's action.
    /// Returns the answer's body (empty for 204); throws a `ServerError` fit to show.
    @discardableResult
    func call(_ method: String, _ path: String, _ body: JSONValue? = nil, timeout: TimeInterval = APIClient.timeout)
        async throws -> Data
    {
        try await request(method, path, body: body, timeout: timeout)
    }

    private func request(_ method: String, _ path: String, body: JSONValue? = nil, timeout: TimeInterval = APIClient.timeout)
        async throws -> Data
    {
        var request = URLRequest(url: address.api(path))
        request.httpMethod = method
        request.timeoutInterval = timeout
        request.cachePolicy = .reloadIgnoringLocalCacheData
        if let body {
            // The server refuses a POST without this (415).
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }

        let data: Data
        let response: HTTPURLResponse
        do {
            (data, response) = try await transport(request)
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as URLError where error.code == .cancelled {
            throw CancellationError()
        } catch {
            throw ServerError.noAnswer
        }
        guard (200..<300).contains(response.statusCode) else {
            // What is already gone is what was asked for: a second tap, or a timer that rang just then, says
            // nothing (`call` in web/api.js).
            if method == "DELETE" && response.statusCode == 404 { return Data() }
            let failure = (try? JSONDecoder().decode(Answer.self, from: data))?.error
            throw ServerError(
                code: failure?.code ?? "http_\(response.statusCode)",
                message: failure?.message ?? "Request failed (\(response.statusCode))")
        }
        return data
    }

    static func urlSession(_ session: URLSession = .shared) -> Transport {
        { request in
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
            return (data, http)
        }
    }
}
