import Foundation
import Testing
@testable import HueAtHome

/// What the screens ask the server for when a person renames, moves, adds, switches or removes
/// something that is not a light's state (web/LightSheet.jsx, Automations.jsx, Settings.jsx).
struct WritesTests {
    private struct Rig {
        let store: LiveStore
        let server: StubServer
    }

    /// A store that has been given a home to work on.
    private func rig(devices: [Device], groups: [LightGroup] = []) async -> Rig {
        let server = StubServer()
        let stream = ScriptedStream()
        let store = LiveStore(
            address: server.address, client: server.client, source: stream.source, retryDelay: .milliseconds(20),
            gaps: CommandQueue.Gaps(device: .milliseconds(1), group: .milliseconds(1)))
        store.start()
        await until("the stream opens") { stream.opened == 1 }
        let snapshot = Snapshot(devices: devices, groups: groups)
        stream.send("state", Self.json(snapshot))
        await until("the snapshot arrives") { store.snapshot != nil }
        return Rig(store: store, server: server)
    }

    /// The snapshot as the server would send it, built from the documents themselves.
    private static func json(_ snapshot: Snapshot) -> String {
        func devices() -> String {
            snapshot.devices.map { device in
                let state = (try? JSONEncoder().encode(device.state)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
                let capabilities = device.capabilities.keys.map { #""\#($0)":{"type":"boolean"}"# }.joined(separator: ",")
                return #"{"id":"\#(device.id)","name":"\#(device.name)","kind":"\#(device.kind)","reachable":true,"capabilities":{\#(capabilities)},"state":\#(state)}"#
            }.joined(separator: ",")
        }
        func groups() -> String {
            snapshot.groups.map { group in
                let ids = group.deviceIds.map { "\"\($0)\"" }.joined(separator: ",")
                return #"{"id":"\#(group.id)","name":"\#(group.name)","type":"room","deviceIds":[\#(ids)]}"#
            }.joined(separator: ",")
        }
        return #"{"home":{"version":"1"},"integrations":[],"devices":[\#(devices())],"groups":[\#(groups())],"automations":[]}"#
    }

    private func body(_ server: StubServer) -> JSONValue? { server.bodies.last }

    // ---- what happened ----

    /// With no limit of its own, as the page asks: an absence older than what the panel shows is still found.
    @Test func theHistoryOfADeviceIsAskedForAsThePageAsksForIt() async {
        let rig = await rig(devices: [.light("a")])
        rig.server.answer(
            #"{"history":[{"at":"2026-12-11T10:15:30.000Z","device":"a","what":"command","by":"iPhone app","set":{"on":true}},"#
                + #"{"at":"2026-12-11T10:10:00.000Z","device":"a","what":"away","by":null}]}"#)
        let past = await rig.store.history(of: "a")
        #expect(rig.server.paths == ["GET /api/v1/history"])
        #expect(rig.server.requests.last?.url?.query == "device=a")
        #expect(past?.map(\.what) == ["command", "away"])
        #expect(past?.first?.by == "iPhone app" && past?.first?.set?.on == true && past?.last?.by == nil)
    }

    @Test func aSensorsLastHourIsReadFromItsOwnAddress() async {
        let rig = await rig(devices: [.sensor("s")])
        rig.server.answer(
            #"{"hour":[{"at":"2026-12-11T10:00:00.000Z","reachable":true,"state":{"occupied":false,"illuminance":9}},"#
                + #"{"at":"2026-12-11T10:05:00.000Z","reachable":true,"state":{"occupied":true,"illuminance":9}}]}"#)
        let hour = await rig.store.hour(of: "s")
        #expect(rig.server.paths == ["GET /api/v1/devices/s/hour"])
        #expect(hour?.map { $0.state.occupied } == [false, true])
    }

    @Test func aHistoryTheServerDoesNotGiveIsNilAndSaysNothingToThePerson() async {
        let rig = await rig(devices: [.light("a")])
        rig.server.unreachable = true
        #expect(await rig.store.history(of: "a") == nil)
        #expect(await rig.store.hour(of: "a") == nil)
        #expect(rig.store.toast == nil)
        rig.server.unreachable = false
        rig.server.answer("not json")
        #expect(await rig.store.history(of: "a") == nil)
    }

    @Test func anEntryThisBuildCannotReadCostsOnlyThatEntry() async {
        let rig = await rig(devices: [.light("a")])
        rig.server.answer(#"{"history":[{"nonsense":1},{"at":"2026-12-11T10:15:30.000Z","device":"a","what":"back"}]}"#)
        #expect(await rig.store.history(of: "a")?.map(\.what) == ["back"])
    }

    // ---- devices ----

    @Test func aRenameIsOnePatchWithTheNewName() async {
        let rig = await rig(devices: [.light("a")])
        let worked = await rig.store.rename(device: "a", to: "Desk lamp")
        #expect(worked)
        #expect(rig.server.paths == ["PATCH /api/v1/devices/a"])
        #expect(body(rig.server) == .object(["name": "Desk lamp"]))
    }

    @Test func movingALightIntoARoomAddsItToThatRoomsLights() async {
        let rig = await rig(devices: [.light("a"), .light("b")], groups: [.room("r", "Office", ["a"]), .room("s", "Bedroom", [])])
        await rig.store.move(device: "b", to: "r")
        #expect(rig.server.paths == ["PATCH /api/v1/groups/r"])
        #expect(body(rig.server) == .object(["deviceIds": ["a", "b"]]))
    }

    @Test func movingALightToNoRoomTakesItOutOfTheRoomItIsIn() async {
        let rig = await rig(devices: [.light("a"), .light("b")], groups: [.room("r", "Office", ["a", "b"])])
        await rig.store.move(device: "a", to: nil)
        #expect(rig.server.paths == ["PATCH /api/v1/groups/r"])
        #expect(body(rig.server) == .object(["deviceIds": ["b"]]))
    }

    @Test func movingALightThatIsInNoRoomToNoRoomAsksNothing() async {
        let rig = await rig(devices: [.light("a")])
        let worked = await rig.store.move(device: "a", to: nil)
        #expect(worked && rig.server.requests.isEmpty)
    }

    @Test func removingADeviceIsADelete() async {
        let rig = await rig(devices: [.light("a")])
        await rig.store.remove(device: "a")
        #expect(rig.server.paths == ["DELETE /api/v1/devices/a"])
    }

    @Test func aRemovalIsGivenAsLongAsTheServerTakesAndOtherCallsTheUsualTime() async {
        let rig = await rig(devices: [.light("a")])
        await rig.store.remove(device: "a")
        #expect(rig.server.requests.last?.timeoutInterval == APIClient.slow)
        // The server waits up to 15 s, and once more with force.
        #expect(APIClient.slow >= 30)
        await rig.store.rename(device: "a", to: "Desk")
        #expect(rig.server.requests.last?.timeoutInterval == APIClient.timeout)
    }

    // ---- rooms ----

    @Test func aNewRoomIsPostedWithOnlyItsName() async {
        let rig = await rig(devices: [])
        await rig.store.addRoom(named: "Study")
        #expect(rig.server.paths == ["POST /api/v1/groups"])
        #expect(body(rig.server) == .object(["name": "Study"]))
    }

    @Test func aPresenceRuleIsPatchedWholeWithItsNulls() async {
        let rig = await rig(devices: [.light("a"), .sensor("s")], groups: [.room("r", "Bedroom", ["a", "s"])])
        let rule = Presence(on: true, from: "22:00", to: "06:00", offAfterMs: 300_000)
        await rig.store.updateRoom("r", ["presence": rule.json()])
        #expect(rig.server.paths == ["PATCH /api/v1/groups/r"])
        #expect(
            body(rig.server)
                == .object(["presence": .object(["on": true, "from": "22:00", "to": "06:00", "offAfterMs": 300_000])]))
    }

    @Test func aRoomIsRenamedAndDeleted() async {
        let rig = await rig(devices: [], groups: [.room("r", "Office", [])])
        await rig.store.updateRoom("r", ["name": "Study"])
        await rig.store.removeRoom("r")
        #expect(rig.server.paths == ["PATCH /api/v1/groups/r", "DELETE /api/v1/groups/r"])
    }

    // ---- automations ----

    @Test func anAutomationIsPostedAsTheFormBuiltItAndSwitchedAndDeletedByItsId() async throws {
        let rig = await rig(devices: [.light("a")])
        let made = try #require(AutomationForm().body(AutomationForm.places(Snapshot(devices: [.light("a")]))))
        await rig.store.addAutomation(made)
        await rig.store.setAutomation("x", enabled: false)
        await rig.store.removeAutomation("x")
        #expect(
            rig.server.paths == ["POST /api/v1/automations", "PATCH /api/v1/automations/x", "DELETE /api/v1/automations/x"])
        #expect(rig.server.bodies.first == made)
        #expect(rig.server.bodies.last == .object(["enabled": false]))
    }

    @Test func aSavedAutomationIsPatchedWithTheWholeFormAndAKeptTimerSendsNoTime() async throws {
        let rig = await rig(devices: [.light("a")])
        let saved = Automation(
            id: "t", name: "Later", enabled: true, when: .init(at: "2026-12-14T10:09:00.000Z"),
            actions: [.object(["device": "a", "set": .object(["on": true, "brightness": 30])])])
        var form = AutomationForm(saved)
        form.brightness = 20
        let places = AutomationForm.places(Snapshot(devices: [.light("a")])) + AutomationForm.lights(Snapshot(devices: [.light("a")]))
        let body = try #require(form.body(places))
        await rig.store.updateAutomation("t", body)
        #expect(rig.server.paths == ["PATCH /api/v1/automations/t"])
        #expect(
            rig.server.bodies.last
                == .object([
                    "name": "Later",
                    "actions": [.object(["device": "a", "set": .object(["on": true, "brightness": 20])])],
                ]))
    }

    // ---- switch off in ----

    @Test func aNewOffTimerIsPosted() async {
        let rig = await rig(devices: [.light("a")])
        let worked = await rig.store.switchOff(.device("a"), in: 15, named: "a off", replacing: [])
        #expect(worked && rig.server.paths == ["POST /api/v1/automations"])
        #expect(rig.server.bodies == [AutomationsLayout.offTimer(.device("a"), named: "a off", minutes: 15)])
    }

    /// A second choice must not leave the first timer to switch the light off early.
    @Test func aChangedOffTimerReplacesEveryOneThereWasAndCancellingDeletesThemAll() async {
        let rig = await rig(devices: [.light("a")])
        let timers = ["x", "y"].map {
            Automation(id: $0, name: "a off", enabled: true, when: .init(at: "2026-12-14T10:00:00.000Z"), actions: [])
        }
        await rig.store.switchOff(.device("a"), in: 60, named: "a off", replacing: timers)
        #expect(rig.server.paths == ["PATCH /api/v1/automations/x", "DELETE /api/v1/automations/y"])
        #expect(rig.server.bodies == [AutomationsLayout.offTimer(.device("a"), named: "a off", minutes: 60)])
        await rig.store.remove(timers)
        #expect(Array(rig.server.paths.suffix(2)) == ["DELETE /api/v1/automations/x", "DELETE /api/v1/automations/y"])
    }

    @Test func recentActivityAsksForMoreThanItLists() async {
        let rig = await rig(devices: [.light("a")])
        rig.server.answer(#"{"history":[{"at":"2026-12-11T10:15:30.000Z","device":"a","what":"back"}]}"#)
        #expect(await rig.store.activity(rows: 10)?.map(\.what) == ["back"])
        #expect(rig.server.paths == ["GET /api/v1/history"])
        #expect(rig.server.requests.last?.url?.query == "limit=40")
    }

    // ---- integrations ----

    @Test func anActionSendsOnlyTheFieldsItAsksFor() async {
        let rig = await rig(devices: [])
        let pair = IntegrationAction(name: "pair", label: "Pair", fields: [.init(name: "ip", label: "Bridge IP address")], confirm: nil)
        await rig.store.run(pair, of: "hue", fields: ["ip": "192.0.2.10", "other": "ignored"])
        #expect(rig.server.paths == ["POST /api/v1/integrations/hue/pair"])
        #expect(body(rig.server) == .object(["ip": "192.0.2.10"]))
    }

    /// Dreo's sign-in waits for Dreo's cloud, and its password goes like any other field.
    @Test func aSignInIsGivenAsLongAsASlowCallAndSendsItsSecretFieldLikeAnyOther() async {
        let rig = await rig(devices: [])
        let signIn = Integration.dreoSignIn.actions[0]
        let worked = await rig.store.run(signIn, of: "dreo", fields: ["email": "a@example.com", "password": "pw", "other": "x"])
        #expect(worked)
        #expect(rig.server.paths == ["POST /api/v1/integrations/dreo/signIn"])
        #expect(body(rig.server) == .object(["email": "a@example.com", "password": "pw"]))
        #expect(rig.server.requests.last?.timeoutInterval == APIClient.slow)
    }

    @Test func anActionWithNoFieldsSendsAnEmptyObject() async {
        let rig = await rig(devices: [])
        await rig.store.run(IntegrationAction(name: "scan", label: "Look for lamps"), of: "govee")
        #expect(body(rig.server) == .object([:]))
    }

    // ---- when it goes wrong ----

    @Test func aRefusedRequestSaysWhyAsTheToastAndReportsItDidNotWork() async {
        let rig = await rig(devices: [.light("a")])
        rig.server.answer(#"{"error":{"code":"conflict","message":"Philips Hue cannot do that right now."}}"#, status: 409)
        let worked = await rig.store.run(IntegrationAction(name: "search", label: "Search"), of: "hue")
        #expect(!worked)
        #expect(rig.store.toast?.text == "Philips Hue cannot do that right now.")
    }

    /// A timer that rang as "Cancel timer" was tapped is cancelled enough.
    @Test func deletingWhatIsAlreadyGoneIsDoneWithoutAWord() async {
        let rig = await rig(devices: [.light("a")])
        rig.server.answer(#"{"error":{"code":"not_found","message":"Nothing in automations has the id x"}}"#, status: 404)
        let worked = await rig.store.removeAutomation("x")
        #expect(worked && rig.store.toast == nil)
    }

    @Test func aServerThatDoesNotAnswerSaysSoAndNothingIsLeftHalfDone() async {
        let rig = await rig(devices: [.light("a")])
        rig.server.unreachable = true
        let worked = await rig.store.rename(device: "a", to: "Desk")
        #expect(!worked && rig.store.toast?.text == ServerError.noAnswer.message)
    }
}
