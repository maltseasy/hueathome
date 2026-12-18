import Foundation

/// Everything the page does with scenes (web/Scenes.jsx): each is one request, and a failure shows as the
/// toast, as the page's `call` does. What a scene changes comes back on the event stream.
extension LiveStore {
    /// How long the scene writer may take: Claude is asked once, which the server gives a minute and one more try.
    static let writing: TimeInterval = 130

    /// What `POST /scenes/:id/play` and `/scenes/try` answer, as `/actions` does.
    private struct Acted: Decodable {
        var results: LossyList<ActionResult>?
    }

    /// Shows a scene on its lights, and starts its colours moving if it is one that moves. Returns whether it
    /// worked: a light that does not answer is no failure while it already reads as away, as on a tap on power.
    @discardableResult
    func showScene(_ id: String) async -> Bool {
        await sendWaiting()
        return acted(await answer("POST", "/scenes/\(id)/play", timeout: APIClient.slow))
    }

    /// Stops a scene whose colours move.
    @discardableResult
    func stopScene(_ id: String) async -> Bool {
        await call("POST", "/scenes/\(id)/stop")
    }

    /// Shows lights as the builder holds them, unsaved: `{lights, brightness}`.
    @discardableResult
    func tryScene(_ trial: JSONValue) async -> Bool {
        await sendWaiting()
        return acted(await answer("POST", "/scenes/try", trial, timeout: APIClient.slow))
    }

    /// Has the scene writer make a look for each light of a room from some words and colours (`/scenes/draft`).
    /// Nothing is saved or shown; nil when it did not work.
    func writeScene(_ wish: JSONValue) async -> SceneLooks? {
        looks(await answer("POST", "/scenes/draft", wish, timeout: Self.writing))
    }

    /// The lights of a room as they are now, as looks (`/scenes/capture`); nil when it did not work.
    func captureScene(of group: String) async -> SceneLooks? {
        looks(await answer("POST", "/scenes/capture", .object(["group": .string(group)]), timeout: APIClient.slow))
    }

    /// Makes a scene, or with an id changes one: the body is `SceneDraft.body`.
    @discardableResult
    func saveScene(_ body: JSONValue, id: String?) async -> Bool {
        await call(id == nil ? "POST" : "PATCH", id.map { "/scenes/\($0)" } ?? "/scenes", body)
    }

    @discardableResult
    func removeScene(_ id: String) async -> Bool {
        await call("DELETE", "/scenes/\(id)")
    }

    private func looks(_ data: Data?) -> SceneLooks? {
        data.flatMap { try? JSONDecoder().decode(SceneLooks.self, from: $0) }
    }

    /// Whether the lights took what they were sent. One that already reads as not answering says so where it
    /// is, nowhere else (`act` in web/api.js): any other that failed is said here.
    private func acted(_ data: Data?) -> Bool {
        guard let data else { return false }
        let results = (try? JSONDecoder().decode(Acted.self, from: data))?.results?.items ?? []
        let away = Set((snapshot?.devices ?? []).filter { !$0.reachable }.map(\.id))
        guard
            let failed = results.first(where: {
                !$0.ok && !($0.error?.code == "device_unreachable" && away.contains($0.device ?? ""))
            })
        else { return true }
        show(failed.error?.message ?? "A light did not take the change.")
        return false
    }
}
