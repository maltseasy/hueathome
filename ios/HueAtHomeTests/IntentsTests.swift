import Foundation
import Testing
@testable import HueAtHome

/// What Siri and Shortcuts offer, send and say, against a stand-in server with the demo home.
struct IntentsTests {
    // Ids of the demo home (Fixtures/state.json): the Office is lit, its Ceiling light is off, Fan is a plug.
    private let office = LightTarget(id: "f19ec9d2bde3", name: "Office", isRoom: true)
    private let ceiling = LightTarget(id: "7af8955042da", name: "Ceiling")
    private let fan = LightTarget(id: "74b69d3e4b22", name: "Fan")

    private let server = StubServer()
    private var home: SiriHome { SiriHome(client: server.client) }

    /// What the server answers to one command: its state first, then that the command went through.
    private func answerStateThenOk() {
        server.answer(Fixtures.text("state", "json"))
        server.answer(#"{"results":[]}"#)
    }

    private func action(_ kind: String, _ id: String, _ change: Change) -> JSONValue {
        .object([kind: .string(id), "set": .object(change)])
    }

    // ---- what can be named ----

    @Test func roomsAndLightsAreOfferedButNoSensorHumidifierOrLampPart() {
        let snapshot = Snapshot(
            devices: [
                .light("a", name: "Desk"), .plug("p", name: "Kettle"), .sensor("s"), .humidifier("h"),
                .part("r", of: "a", name: "Ring"),
            ],
            groups: [
                .room("g", "Study", ["a", "s", "h"]), .room("e", "Den", []), .room("x", "Bathroom", ["s", "h"]),
                .room("k", "Kitchen", ["p"]),
            ])
        let targets = SiriHome.targets(in: snapshot)
        #expect(targets.map(\.name) == ["Kitchen", "Study", "Desk", "Kettle"])
        #expect(targets.map(\.isRoom) == [true, true, false, false])
    }

    @Test func theNamesAreReadFromTheServersState() async throws {
        server.answer(Fixtures.text("state", "json"))
        let targets = try await home.targets()
        #expect(server.paths == ["GET /api/v1/state"])
        #expect(targets.filter(\.isRoom).map(\.name) == ["Bedroom", "Hallway", "Kitchen", "Office"])
        #expect(targets.contains(fan) && !targets.contains { $0.name == "Bedroom humidifier" })
    }

    /// Siri has only the name to go by.
    @Test func aLightNamedAsARoomOrAsAnotherLightIsCalledApart() {
        let snapshot = Snapshot(
            devices: [
                .light("a", name: "Hallway"), .light("b", name: "Ceiling"), .light("c", name: "Ceiling"),
                .plug("p", name: "Study"),
            ],
            groups: [.room("h", "Hallway", ["a", "b"]), .room("s", "Study", ["c", "p"])])
        #expect(
            SiriHome.targets(in: snapshot).map(\.name)
                == ["Hallway", "Study", "Hallway Ceiling", "Study Ceiling", "Hallway light", "Study plug"])
    }

    // ---- what each intent sends ----

    @Test func allLightsOffIsOneActionForEveryLight() async throws {
        let said = try await AllLightsOffIntent().run(in: home)
        #expect(server.paths == ["POST /api/v1/actions"])
        #expect(server.actions == [action("group", "all", ["on": false])])
        #expect(said == "All lights are off.")
    }

    @Test func turningOnOrOffSendsOnlyPowerToTheRoomOrTheLight() async throws {
        answerStateThenOk()
        answerStateThenOk()
        let on = TurnOnIntent()
        on.target = office
        let off = TurnOffIntent()
        off.target = ceiling
        #expect(try await on.run(in: home) == "Office is on.")
        #expect(try await off.run(in: home) == "Ceiling is off.")
        #expect(server.actions == [action("group", office.id, ["on": true]), action("device", ceiling.id, ["on": false])])
    }

    /// A lit room takes a brightness as a drag on its tile gives it: what is off in it stays off.
    @Test func aBrightnessSwitchesOnOnlyWhatShowsOff() async throws {
        answerStateThenOk()
        answerStateThenOk()
        let dim = SetBrightnessIntent()
        dim.percent = 40
        dim.target = office
        #expect(try await dim.run(in: home) == "Office is at 40%.")
        dim.target = ceiling
        _ = try await dim.run(in: home)
        #expect(
            server.actions == [
                action("group", office.id, ["brightness": 40]),
                action("device", ceiling.id, ["brightness": 40, "on": true]),
            ])
    }

    @Test func aPlugIsNotSwitchedOnByAskingForABrightness() async {
        server.answer(Fixtures.text("state", "json"))
        let dim = SetBrightnessIntent()
        dim.target = fan
        dim.percent = 40
        await #expect(throws: ServerError(code: "cannot_dim", message: "Fan can't be dimmed.")) {
            _ = try await dim.run(in: home)
        }
        #expect(server.actions.isEmpty)
    }

    @Test func aBrightnessForADarkRoomLeavesItsPlugsOff() async throws {
        server.answer(
            """
            {"devices":[
              {"id":"l","name":"Pendant","kind":"light","reachable":true,"state":{"on":false},
               "capabilities":{"on":{"type":"boolean"},"brightness":{"type":"number","min":1,"max":100}}},
              {"id":"p","name":"Kettle","kind":"plug","reachable":true,"state":{"on":false},
               "capabilities":{"on":{"type":"boolean"}}}],
             "groups":[{"id":"k","name":"Kitchen","type":"room","deviceIds":["l","p"]}]}
            """)
        _ = try await home.brightness(LightTarget(id: "k", name: "Kitchen", isRoom: true), 40)
        #expect(server.bodies == [.object(["actions": .array([action("device", "l", ["brightness": 40, "on": true])])])])
    }

    // ---- failures ----

    /// Siri has no tile to show a light that did not answer on, so it says which.
    @Test func aLightThatDidNotAnswerIsNamedAfterWhatWasDone() async throws {
        server.answer(
            """
            {"results":[{"action":0,"device":"14d99c422a5b","ok":true},
              {"action":0,"device":"7af8955042da","ok":false,
               "error":{"code":"device_unreachable","message":"Ceiling did not answer"}}]}
            """)
        server.answer(Fixtures.text("state", "json"))
        #expect(try await home.allOff() == "All lights are off. Ceiling did not answer.")
    }

    /// The system reads a thrown error's words through this conformance, to put them in the dialog.
    @Test func aFailureIsSaidInItsOwnWords() async {
        server.unreachable = true
        do {
            _ = try await AllLightsOffIntent().run(in: home)
            Issue.record("Expected it to fail")
        } catch {
            let spoken = error as? any CustomLocalizedStringResourceConvertible
            let said = spoken.map { String(localized: $0.localizedStringResource) }
            #expect(said == "Can't reach the server. Check this device is online.")
        }
    }
}
