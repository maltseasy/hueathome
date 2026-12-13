import Foundation
import Testing
@testable import HueAtHome

/// The store against a stand-in server and a scripted event stream, on the demo home.
struct LiveStoreTests {
    // Ids of the demo home (Fixtures/state.json).
    private let desk = TargetRef.device("14d99c422a5b")
    private let ceiling = TargetRef.device("7af8955042da")
    private let office = TargetRef.group("f19ec9d2bde3")
    private let hallRoom = TargetRef.group("52f7f897b8a8")
    private let hallway = TargetRef.device("6e6311281fe3")
    private let landing = TargetRef.device("6558f77cab47")
    private let fan = TargetRef.device("74b69d3e4b22")
    private let humidifier = TargetRef.device("d5e0a1b2c3d4")

    private struct Rig {
        let store: LiveStore
        let server: StubServer
        let stream: ScriptedStream
    }

    private func rig(patience: Duration = LiveStore.patience, retryDelay: Duration = .milliseconds(20)) -> Rig {
        let server = StubServer()
        let stream = ScriptedStream()
        let store = LiveStore(
            address: server.address, client: server.client, source: stream.source, retryDelay: retryDelay,
            gaps: CommandQueue.Gaps(device: .milliseconds(1), group: .milliseconds(1)), patience: patience)
        return Rig(store: store, server: server, stream: stream)
    }

    /// A store that has received the demo home.
    private func connected(_ snapshot: String? = nil) async -> Rig {
        let rig = rig()
        rig.store.start()
        await until("the stream opens") { rig.stream.opened == 1 }
        rig.stream.send("state", snapshot ?? Fixtures.text("state", "json"))
        await until("the snapshot arrives") { rig.store.snapshot != nil }
        return rig
    }

    private func action(_ ref: TargetRef, _ change: Change) -> JSONValue {
        .object([ref.kind.rawValue: .string(ref.id), "set": .object(change)])
    }

    // ---- the stream ----

    @Test func nothingShowsUntilTheFirstSnapshot() async {
        let rig = rig()
        rig.store.start()
        await until("the stream opens") { rig.stream.opened == 1 }
        #expect(rig.store.shown == nil && !rig.store.offline)

        rig.stream.send("state", Fixtures.text("state", "json"))
        await until("the snapshot arrives") { rig.store.shown != nil }
        #expect(rig.store.shown?.devices.count == 12)
        #expect(rig.server.requests.isEmpty)
    }

    /// Without Tailscale a connection hangs instead of failing: the person is told all the same.
    @Test func aConnectionThatStaysQuietIsReportedUntilItSpeaks() async {
        let rig = rig(patience: .milliseconds(30))
        rig.store.start()
        await until("the store says it cannot reach the server") { rig.store.offline }
        #expect(rig.stream.opened == 1)

        rig.stream.send("state", Fixtures.text("state", "json"))
        await until("the snapshot arrives") { rig.store.snapshot != nil }
        #expect(!rig.store.offline)
        try? await Task.sleep(for: .milliseconds(80))
        #expect(!rig.store.offline)
    }

    @Test func aChangeBeforeTheSnapshotIsIgnoredAndOneAfterItIsFoldedIn() async throws {
        let events = Fixtures.events()
        let rig = rig()
        rig.store.start()
        await until("the stream opens") { rig.stream.opened == 1 }

        rig.stream.send("change", events[1].data)
        rig.stream.send("state", events[0].data)
        await until("the snapshot arrives") { rig.store.snapshot != nil }
        #expect(rig.store.target(ceiling)?.lit == false)

        rig.stream.send("change", events[1].data)
        await until("the change arrives") { rig.store.target(ceiling)?.lit == true }
        #expect(rig.store.target(ceiling)?.state.brightness == 42)
        #expect(rig.store.shown?.devices.count == 11)
    }

    @Test func eventsThisBuildDoesNotKnowAreSkipped() async {
        let rig = await connected()
        let before = rig.store.snapshot
        rig.stream.send("future", #"{"anything":1}"#)
        rig.stream.send("state", "not json")
        rig.stream.send("change", #"{"type":"automations","id":"x","value":{"id":"x"}}"#)
        rig.stream.send("change", #"{"type":"devices","id":"gone","value":null}"#)
        try? await Task.sleep(for: .milliseconds(30))
        #expect(rig.store.snapshot == before && !rig.store.offline)
    }

    @Test func aDroppedStreamSaysSoKeepsWhatWasKnownAndComesBack() async {
        let rig = await connected()
        rig.stream.drop()
        await until("the drop is noticed") { rig.store.offline }
        #expect(rig.store.shown?.devices.count == 12)

        await until("the stream is opened again") { rig.stream.opened == 2 }
        #expect(rig.store.offline)
        rig.stream.send("state", Fixtures.text("state", "json"))
        await until("the next snapshot arrives") { !rig.store.offline }
    }

    @Test func aStreamThatNeverConnectsShowsOfflineWithNothingElse() async {
        let rig = rig()
        rig.store.start()
        await until("the stream opens") { rig.stream.opened == 1 }
        rig.stream.drop()
        await until("the drop is noticed") { rig.store.offline }
        #expect(rig.store.shown == nil)
    }

    @Test func leavingTheScreenClosesTheStreamAndComingBackOpensANewOne() async {
        let rig = await connected()
        rig.store.stop()
        await until("the stream is closed") { rig.stream.closed == 1 }
        // Three retry delays: a stopped store neither reopens the stream nor reports a drop.
        try? await Task.sleep(for: .milliseconds(60))
        #expect(rig.stream.opened == 1 && !rig.store.offline)

        rig.store.start()
        await until("a new stream opens") { rig.stream.opened == 2 }
        #expect(rig.store.shown != nil)
    }

    /// What was on screen when the app was left may no longer be so: a tap on it would do the wrong thing.
    @Test func comingBackSendsNothingUntilTheServerHasSaidHowThingsAre() async {
        let rig = await connected()
        rig.store.stop()
        rig.store.start()
        await until("a new stream opens") { rig.stream.opened == 2 }
        #expect(rig.store.stale && !rig.store.canSend)
        rig.store.set(["on": false], on: desk)
        #expect(rig.store.target(desk)?.lit == true)
        let worked = await rig.store.call("POST", "/groups", .object(["name": .string("Study")]))
        #expect(!worked && rig.server.requests.isEmpty && rig.store.toast == nil)

        rig.stream.send("state", Fixtures.text("state", "json"))
        await until("the server has spoken") { !rig.store.stale }
        rig.store.set(["on": false], on: desk)
        await until("it is sent") { rig.server.actions.count == 1 }
    }

    @Test func nothingIsSentWhileTheServerCannotBeReached() async {
        let rig = await connected()
        rig.stream.drop()
        await until("the drop is noticed") { rig.store.offline }
        rig.store.set(["on": false], on: desk)
        #expect(rig.store.target(desk)?.lit == true)
        try? await Task.sleep(for: .milliseconds(30))
        #expect(rig.server.requests.isEmpty && rig.store.toast == nil)
    }

    @Test func tryingNowOpensTheStreamAtOnce() async {
        let rig = rig(retryDelay: .seconds(60))
        rig.store.start()
        await until("the stream opens") { rig.stream.opened == 1 }
        rig.stream.drop()
        await until("the drop is noticed") { rig.store.offline }
        rig.store.retry()
        await until("a new stream opens") { rig.stream.opened == 2 }
    }

    @Test func aSnapshotThisBuildCannotReadIsSaidUntilOneItCanComes() async {
        let rig = rig()
        rig.store.start()
        await until("the stream opens") { rig.stream.opened == 1 }
        rig.stream.send("state", #"{"devices":"not a list"}"#)
        await until("it is noticed") { rig.store.unreadable }
        #expect(rig.store.shown == nil)
        rig.stream.send("state", Fixtures.text("state", "json"))
        await until("the next one is read") { !rig.store.unreadable && rig.store.shown != nil }
    }

    // ---- changing lights ----

    @Test func aChangeToALightThatIsOffSwitchesItOnAndShowsAtOnce() async {
        let rig = await connected()
        rig.store.set(["brightness": 30], on: ceiling)
        #expect(rig.store.target(ceiling)?.lit == true)
        #expect(rig.store.target(ceiling)?.state.brightness == 30)
        await until("it is sent") { rig.server.actions.count == 1 }
        #expect(rig.server.actions == [action(ceiling, ["on": true, "brightness": 30])])

        rig.store.set(["brightness": 35], on: ceiling)
        await until("the next one is sent") { rig.server.actions.count == 2 }
        #expect(rig.server.actions.last == action(ceiling, ["brightness": 35]))
    }

    /// What the phone taps back: a switch, and each tenth a brightness passes, not every step of a drag.
    @Test func aSwitchAndEachTenthOfADragAreFelt() async {
        let rig = await connected()
        rig.store.set(["brightness": 84], on: desk)  // from 80
        #expect(rig.store.felt == nil)
        rig.store.set(["brightness": 92], on: desk)
        #expect(rig.store.felt == Felt(haptic: .tenth, count: 1))
        rig.store.set(["brightness": 71], on: desk)
        #expect(rig.store.felt == Felt(haptic: .tenth, count: 2))
        rig.store.set(["on": false], on: desk)
        #expect(rig.store.felt == Felt(haptic: .power, count: 3))
        rig.store.set(["on": true, "brightness": 40], on: desk)
        #expect(rig.store.felt == Felt(haptic: .power, count: 4))
    }

    @Test func aChangeToALightThatIsOnIsSentAsItIs() async {
        let rig = await connected()
        rig.store.set(["color": "#ff0000"], on: desk)
        await until("it is sent") { rig.server.actions.count == 1 }
        #expect(rig.server.actions == [action(desk, ["color": "#ff0000"])])
        #expect(rig.store.target(desk)?.state.color == "#ff0000")
    }

    @Test func whatWasJustSetIsKeptAgainstAnOlderEchoFromTheServer() async {
        let rig = await connected()
        rig.store.set(["brightness": 30], on: ceiling)
        rig.stream.send("change", Fixtures.events()[1].data)
        await until("the echo arrives") { rig.store.snapshot?.devices.first { $0.id == ceiling.id }?.state.brightness == 42 }
        #expect(rig.store.target(ceiling)?.state.brightness == 30)
    }

    @Test func changesMadeWhileOneIsOnItsWayGoAsOne() async {
        let rig = await connected()
        rig.server.holding = true
        rig.store.set(["brightness": 10], on: desk)
        await until("the first is on its way") { rig.server.requests.count == 1 }
        for level in [20, 30, 40] { rig.store.set(["brightness": .number(Double(level))], on: desk) }
        rig.server.release()
        await until("the rest follow") { rig.server.actions.count == 2 }
        #expect(rig.server.actions == [action(desk, ["brightness": 10]), action(desk, ["brightness": 40])])
    }

    @Test func switchingARoomOffShowsOnItsLightsAtOnce() async {
        let rig = await connected()
        rig.store.set(["on": false], on: office)
        #expect(rig.store.target(desk)?.lit == false)
        #expect(rig.store.target(office)?.lit == false)
        await until("it is sent") { rig.server.actions.count == 1 }
        #expect(rig.server.actions == [action(office, ["on": false])])
    }

    @Test func dimmingARoomReachesOnlyItsLightsThatAreOn() async {
        let rig = await connected()
        rig.store.set(["brightness": 20], on: office)
        #expect(rig.store.target(desk)?.state.brightness == 20)
        #expect(rig.store.target(ceiling)?.lit == false)
        #expect(rig.store.target(ceiling)?.state.brightness == 100)
        await until("it is sent") { rig.server.actions.count == 1 }
        #expect(rig.server.actions == [action(office, ["brightness": 20])])
    }

    @Test func dimmingARoomThatIsOnOnlyThroughAPlugSwitchesItsLightsOn() async throws {
        // The demo's Kitchen: the Pendant is off, the Coffee machine is switched on first.
        let rig = await connected()
        let shown = try #require(rig.store.shown)
        let kitchen = try #require(shown.groups.first { $0.name == "Kitchen" })
        let pendant = try #require(shown.devices.first { $0.name == "Pendant" })
        let machine = try #require(shown.devices.first { $0.name == "Coffee machine" })
        rig.store.set(["on": false], on: .device(pendant.id))
        rig.store.set(["on": true], on: .device(machine.id))
        await until("both are sent") { rig.server.actions.count == 2 }
        #expect(rig.store.target(.group(kitchen.id))?.lit == true)

        // Sent as it is, the server would skip the Pendant for being off and the plug for
        // having no brightness, and answer that all is well.
        rig.store.set(["brightness": 30], on: .group(kitchen.id))
        #expect(rig.store.target(.device(pendant.id))?.lit == true)
        #expect(rig.store.target(.device(pendant.id))?.state.brightness == 30)
        await until("it is sent") { rig.server.actions.count == 3 }
        #expect(rig.server.actions.last == action(.group(kitchen.id), ["on": true, "brightness": 30]))
    }

    @Test func allOffIsOneActionForEveryLightAndLeavesPlugsAlone() async throws {
        let rig = await connected()
        rig.store.allOff()
        let shown = try #require(rig.store.shown)
        #expect(Targets.allLights(shown).allSatisfy { !$0.isLit })
        #expect(rig.store.target(fan)?.lit == true)
        #expect(rig.store.target(humidifier)?.lit == true)
        await until("it is sent") { rig.server.actions.count == 1 }
        #expect(rig.server.actions == [action(.all, ["on": false])])
    }

    /// The page's panel switches a humidifier that is off on with a new mode; one that is on is sent the mode alone.
    @Test func aChangeToAHumidifierThatIsOffSwitchesItOn() async {
        let rig = await connected()
        rig.store.set(["mode": "sleep"], on: humidifier)
        await until("it is sent") { rig.server.actions.count == 1 }
        #expect(rig.server.actions.last == action(humidifier, ["mode": "sleep"]))

        rig.store.set(["on": false], on: humidifier)
        await until("it is switched off") { rig.server.actions.count == 2 }
        try? await Task.sleep(for: .milliseconds(20))
        rig.store.set(["mist": 2], on: humidifier)
        await until("the mist is sent") { rig.server.actions.count == 3 }
        #expect(rig.server.actions.last == action(humidifier, ["mist": 2, "on": true]))
    }

    /// A slow light can take longer than any timer: what was set stays until its request has returned.
    @Test func whatWasSetStaysUntilItsRequestReturnsAndThenTheServersWordShows() async {
        let rig = await connected()
        rig.server.holding = true
        rig.store.set(["brightness": 30], on: ceiling)
        await until("it is on its way") { rig.server.requests.count == 1 }
        rig.stream.send("change", Fixtures.events()[1].data)
        await until("the echo arrives") { rig.store.snapshot?.devices.first { $0.id == ceiling.id }?.state.brightness == 42 }
        #expect(rig.store.target(ceiling)?.state.brightness == 30)

        rig.server.release()
        await until("the server's word shows") { rig.store.target(ceiling)?.state.brightness == 42 }
    }

    @Test func oneFailedCommandLetsGoOnlyOfWhatItsOwnTargetWasSent() async {
        let rig = await connected()
        rig.server.holding = true
        rig.store.set(["brightness": 30], on: ceiling)
        rig.store.set(["on": false], on: desk)
        await until("both are on their way") { rig.server.requests.count == 2 }
        #expect(rig.server.actions.first == action(ceiling, ["on": true, "brightness": 30]))
        rig.server.answer(#"{"error":{"code":"device_refused","message":"Refused."}}"#, status: 502)
        rig.server.releaseFirst()
        await until("the ceiling's failure shows") { rig.store.toast != nil }
        #expect(rig.store.target(ceiling)?.lit == false)
        #expect(rig.store.target(desk)?.lit == false, "The desk lamp's own request is still out")

        rig.server.release()
        await until("the desk lamp shows the server's word") { rig.store.target(desk)?.lit == true }
    }

    // ---- when it goes wrong ----

    @Test func aRefusedChangeSaysWhyAndShowsTheTruthAgain() async {
        let rig = await connected()
        rig.server.answer(#"{"error":{"code":"device_refused","message":"Desk lamp refused the change."}}"#, status: 502)
        rig.store.set(["on": false], on: desk)
        #expect(rig.store.target(desk)?.lit == false)

        await until("the error shows") { rig.store.toast != nil }
        #expect(rig.store.toast?.text == "Desk lamp refused the change.")
        #expect(rig.store.target(desk)?.lit == true)
    }

    @Test func aLightThatDidNotTakeTheChangeIsSaidEvenWhenTheRequestWentThrough() async {
        let rig = await connected()
        rig.server.answer(
            #"{"results":[{"action":0,"device":"14d99c422a5b","ok":false,"error":{"code":"device_off","message":"Desk lamp is off. Switch it on first."}}]}"#
        )
        rig.store.set(["brightness": 30], on: desk)
        await until("the error shows") { rig.store.toast != nil }
        #expect(rig.store.toast?.text == "Desk lamp is off. Switch it on first.")

        rig.server.answer(#"{"results":[{"action":0,"device":"14d99c422a5b","ok":false}]}"#)
        rig.store.set(["brightness": 31], on: desk)
        await until("the second error shows") { rig.store.toast?.text == "A light did not take the change." }
    }

    @Test func aRoomsLightThatAlreadyShowsUnreachableNotAnsweringIsNoError() async {
        let rig = await connected()
        rig.server.answer(
            """
            {"results":[{"action":0,"device":"\(landing.id)","ok":true},
              {"action":0,"device":"\(hallway.id)","ok":false,
               "error":{"code":"device_unreachable","message":"Hallway did not respond. Check that it has power."}}]}
            """)
        rig.store.set(["brightness": 20], on: hallRoom)
        await until("it is answered") { rig.server.requests.count == 1 }
        try? await Task.sleep(for: .milliseconds(30))
        #expect(rig.store.toast == nil)
        #expect(rig.store.target(landing)?.state.brightness == 20)
    }

    /// One the app still shows as there is said, though the others took the change: nothing on screen says it yet.
    @Test func aRoomsLightThatJustStoppedAnsweringSaysSo() async {
        let rig = await connected()
        rig.server.answer(
            """
            {"results":[{"action":0,"device":"\(hallway.id)","ok":true},
              {"action":0,"device":"\(landing.id)","ok":false,
               "error":{"code":"device_unreachable","message":"Landing did not respond. Check that it has power."}}]}
            """)
        rig.store.set(["on": true], on: hallRoom)
        await until("the error shows") { rig.store.toast != nil }
        #expect(rig.store.toast?.text == "Landing did not respond. Check that it has power.")
    }

    /// When nothing took the change the server answers 502, and why is said.
    @Test func aCommandNothingTookSaysWhy() async {
        let rig = await connected()
        rig.server.answer(
            """
            {"error":{"code":"device_unreachable","message":"Landing did not answer"},
             "results":[{"action":0,"device":"\(landing.id)","ok":false,
               "error":{"code":"device_unreachable","message":"Landing did not answer"}}]}
            """, status: 502)
        rig.store.set(["on": true], on: landing)
        await until("the error shows") { rig.store.toast != nil }
        #expect(rig.store.toast?.text == "Landing did not answer")
    }

    @Test func noAnswerFromTheServerSaysToCheckThePhone() async {
        let rig = await connected()
        rig.server.unreachable = true
        rig.store.set(["on": false], on: desk)
        await until("the error shows") { rig.store.toast != nil }
        #expect(rig.store.toast?.text == "Can't reach the server. Check this phone is online.")
        #expect(!rig.store.offline)
    }

    @Test func anErrorCanBeTappedAwayAndANewOneReplacesTheOld() async {
        let rig = rig()
        rig.store.show("First")
        let first = rig.store.toast
        rig.store.show("Second")
        #expect(rig.store.toast?.text == "Second" && rig.store.toast?.id != first?.id)
        rig.store.dismissToast()
        #expect(rig.store.toast == nil)
    }
}
