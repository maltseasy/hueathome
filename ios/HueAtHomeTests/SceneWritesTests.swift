import Foundation
import Testing
@testable import HueAtHome

/// What the scene panel asks the server for (web/Scenes.jsx): showing a scene, stopping one that moves, trying
/// looks, having them written or taken, saving and deleting.
struct SceneWritesTests {
    private struct Rig {
        let store: LiveStore
        let server: StubServer
    }

    /// A store given a home with one light that answers ("a") and one that does not ("away").
    private func rig(gap: Duration = .milliseconds(1)) async -> Rig {
        let server = StubServer()
        let stream = ScriptedStream()
        let store = LiveStore(
            address: server.address, client: server.client, source: stream.source, retryDelay: .milliseconds(20),
            gaps: CommandQueue.Gaps(device: gap, group: gap))
        store.start()
        await until("the stream opens") { stream.opened == 1 }
        stream.send(
            "state",
            #"{"home":{"version":"1"},"integrations":[],"devices":["#
                + #"{"id":"a","name":"A","kind":"light","reachable":true,"capabilities":{"on":{"type":"boolean"}},"state":{"on":true}},"#
                + #"{"id":"away","name":"Away","kind":"light","reachable":false,"capabilities":{"on":{"type":"boolean"}},"state":{"on":false}}],"#
                + #""groups":[],"automations":[],"scenes":[]}"#)
        await until("the snapshot arrives") { store.snapshot != nil }
        return Rig(store: store, server: server)
    }

    @Test func showingASceneAsksTheServerToPlayItAndWorks() async {
        let rig = await rig()
        rig.server.answer(#"{"results":[{"device":"a","ok":true}]}"#)
        let worked = await rig.store.showScene("s1")
        #expect(worked && rig.store.toast == nil)
        #expect(rig.server.paths == ["POST /api/v1/scenes/s1/play"])
    }

    /// A light set a moment before: what still waits for it goes before the scene, never after it.
    @Test func whatWaitsForALightIsSentBeforeASceneIsShownOrTried() async {
        let rig = await rig(gap: .seconds(60))
        rig.store.set(["on": false], on: .device("a"))
        await until("the first is sent") { rig.server.requests.count == 1 }
        rig.store.set(["on": true], on: .device("a"))
        #expect(await rig.store.showScene("s1"))
        rig.store.set(["on": false], on: .device("a"))
        #expect(await rig.store.tryScene(.object(["lights": [], "brightness": 60])))
        #expect(
            rig.server.paths == [
                "POST /api/v1/actions", "POST /api/v1/actions", "POST /api/v1/scenes/s1/play", "POST /api/v1/actions",
                "POST /api/v1/scenes/try",
            ])
    }

    @Test func aLightThatTookNoPartSaysSoButOneAlreadyAwayDoesNotSayItTwice() async {
        let rig = await rig()
        rig.server.answer(#"{"results":[{"device":"away","ok":false,"error":{"code":"device_unreachable","message":"Away does not answer."}},{"device":"a","ok":true}]}"#)
        #expect(await rig.store.showScene("s1"))
        #expect(rig.store.toast == nil)

        rig.server.answer(#"{"results":[{"device":"a","ok":false,"error":{"code":"device_unreachable","message":"A does not answer."}}]}"#)
        #expect(await rig.store.showScene("s1") == false)
        #expect(rig.store.toast?.text == "A does not answer.")
    }

    @Test func aRefusedRequestSaysWhyAndDidNotWork() async {
        let rig = await rig()
        rig.server.answer(#"{"error":{"code":"not_found","message":"Nothing in scenes has the id s1"}}"#, status: 404)
        #expect(await rig.store.showScene("s1") == false)
        #expect(rig.store.toast?.text == "Nothing in scenes has the id s1")
    }

    @Test func stoppingASceneAsksTheServerToStopIt() async {
        let rig = await rig()
        #expect(await rig.store.stopScene("s1"))
        #expect(rig.server.paths == ["POST /api/v1/scenes/s1/stop"])
    }

    @Test func tryingLooksSendsThemWithTheScenesBrightness() async {
        let rig = await rig()
        let trial: JSONValue = .object(["lights": [.object(["device": "a", "set": .object(["color": "#ff0000"])])], "brightness": 60])
        #expect(await rig.store.tryScene(trial))
        #expect(rig.server.paths == ["POST /api/v1/scenes/try"])
        #expect(rig.server.bodies.last == trial)
    }

    @Test func aSceneIsWrittenFromWordsAndColoursAndTheLooksComeBack() async {
        let rig = await rig()
        rig.server.answer(##"{"colors":["#ff7a3d"],"lights":[{"device":"a","set":{"color":"#ff7a3d","brightness":40}},{"device":"b","set":{"on":false}}]}"##)
        var draft = SceneDraft()
        draft.about = "A slow sunset"
        draft.colors = ["#ff7a3d"]
        let looks = await rig.store.writeScene(draft.wish(group: "r"))
        #expect(rig.server.paths == ["POST /api/v1/scenes/draft"])
        #expect(rig.server.bodies.last == .object(["group": "r", "about": "A slow sunset", "colors": ["#ff7a3d"]]))
        #expect(looks?.colors == ["#ff7a3d"] && looks?.lights?.map(\.device) == ["a", "b"] && looks?.lights?.first?.set.brightness == 40)
    }

    @Test func aWriterThatFailsSaysWhyAndGivesNothing() async {
        let rig = await rig()
        rig.server.answer(#"{"error":{"code":"conflict","message":"Add a Claude API key first."}}"#, status: 409)
        #expect(await rig.store.writeScene(.object(["group": "r", "about": "x", "colors": []])) == nil)
        #expect(rig.store.toast?.text == "Add a Claude API key first.")
    }

    @Test func theLightsAreTakenAsTheyAreNow() async {
        let rig = await rig()
        rig.server.answer(#"{"lights":[{"device":"a","set":{"kelvin":2700,"brightness":50}}]}"#)
        let looks = await rig.store.captureScene(of: "r")
        #expect(rig.server.paths == ["POST /api/v1/scenes/capture"])
        #expect(rig.server.bodies.last == .object(["group": "r"]))
        #expect(looks?.colors == nil && looks?.lights?.first?.set.kelvin == 2700)
    }

    @Test func aNewSceneIsPostedAndAChangedOneIsPatched() async {
        let rig = await rig()
        let body: JSONValue = .object(["name": "Dusk", "group": "r"])
        #expect(await rig.store.saveScene(body, id: nil))
        #expect(await rig.store.saveScene(body, id: "s1"))
        #expect(rig.server.paths == ["POST /api/v1/scenes", "PATCH /api/v1/scenes/s1"])
        #expect(rig.server.bodies == [body, body])
    }

    @Test func aSceneIsDeleted() async {
        let rig = await rig()
        #expect(await rig.store.removeScene("s1"))
        #expect(rig.server.paths == ["DELETE /api/v1/scenes/s1"])
    }

    @Test func nothingIsSentWhileTheServerIsLost() async {
        let rig = await rig()
        rig.server.unreachable = true
        #expect(await rig.store.saveScene(.object([:]), id: nil) == false)
        #expect(rig.store.toast?.text == ServerError.noAnswer.message)
    }

    // ---- each look set by hand is shown on its light, not too often ----

    @Test func aLookSetByHandIsShownAtOnceAndAMovingSlidersValuesAreCollapsedToTheNewest() async {
        let server = StubServer()
        server.holding = true
        let shown = Box()
        let trial = SceneTrial(gap: .milliseconds(1)) { body in
            await server.send(body)
            shown.sent.append(body)
        }
        trial.push(.string("first"), for: "a")
        await until("the first goes") { server.requests.count == 1 }
        // While it is on its way, three more for the same light and one for another.
        trial.push(.string("second"), for: "a")
        trial.push(.string("third"), for: "a")
        trial.push(.string("fourth"), for: "a")
        trial.push(.string("other"), for: "b")
        server.release()
        await until("everything has been shown") { shown.sent.count == 3 }
        #expect(shown.sent == [.string("first"), .string("fourth"), .string("other")])
    }

    private final class Box {
        var sent: [JSONValue] = []
    }
}

extension StubServer {
    /// Sends one body the way the builder's trial does, to see how many requests a burst becomes.
    fileprivate func send(_ body: JSONValue) async {
        var request = URLRequest(url: URL(string: "http://mac-mini/api/v1/scenes/try")!)
        request.httpMethod = "POST"
        request.httpBody = try? JSONEncoder().encode(body)
        _ = try? await transport(request)
    }
}
