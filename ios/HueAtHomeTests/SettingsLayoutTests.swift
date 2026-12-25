import Foundation
import Testing
@testable import HueAtHome

/// What Settings says of each connection, device and room (web/Settings.jsx).
struct SettingsLayoutTests {
    private func hue(_ status: String) -> Integration { Integration(id: "hue", name: "Philips Hue", status: status) }

    @Test func aConnectionsStatusIsAWordAndAMark() {
        #expect(SettingsLayout.status(hue("ok")).word == "Working" && SettingsLayout.status(hue("ok")).mark == .ok)
        #expect(SettingsLayout.status(hue("setup")).word == "Needs setting up" && SettingsLayout.status(hue("setup")).mark == .warn)
        #expect(SettingsLayout.status(hue("unreachable")).word == "Unreachable" && SettingsLayout.status(hue("unreachable")).mark == .error)
    }

    @Test func aDeviceSaysWhatItIsDoing() {
        #expect(SettingsLayout.now(.light("a", on: false)).state == "Off")
        #expect(SettingsLayout.now(.light("a", on: true, brightness: 80, color: "#ff0000")).state == "On · 80%")
        #expect(SettingsLayout.now(.light("a", on: true, brightness: nil)).state == "On")
        #expect(SettingsLayout.now(.light("a", reachable: false)).state == "Unreachable")
        #expect(SettingsLayout.now(.light("a", reachable: false)).mark == .error)
        #expect(SettingsLayout.now(.humidifier("h")).state == "44% · Auto to 50%")
        #expect(SettingsLayout.now(.humidifier("h")).mark == .glow("#9fd9f5"))
        let seen = SettingsLayout.now(.sensor("s", occupied: true))
        #expect(seen.state == "Someone there" && seen.mark == .ok)
        #expect(SettingsLayout.now(.sensor("s")).mark == .quiet || SettingsLayout.now(.sensor("s")).mark == .none)
    }

    @Test func aConnectionCountsWhatItHasAndHowMuchAnswers() {
        let snapshot = Snapshot(
            devices: [
                .light("a").made(by: "hue"), .light("b", on: false, reachable: false).made(by: "hue"),
                .part("p", of: "a", name: "Ring").made(by: "hue"), .sensor("s").made(by: "hue"),
                .humidifier("h").made(by: "dreo"), .light("z").made(by: "govee"),
            ])
        let counts = SettingsLayout.connection(hue("ok"), in: snapshot).counts
        #expect(counts == "2 lights · 1 sensor · 2 answering · 1 on")
        let dreo = SettingsLayout.connection(Integration(id: "dreo", name: "Dreo", status: "ok"), in: snapshot)
        #expect(dreo.counts == "1 humidifier · all answering" && dreo.devices.map(\.name) == ["h"])
        #expect(SettingsLayout.connection(Integration(id: "esphome", name: "ESPHome", status: "ok"), in: snapshot).counts == "No devices yet")
    }

    @Test func aRoomSaysItsLightsHowManyAreOnAndWhatItsSensorDoes() {
        let snapshot = Snapshot(
            devices: [.light("a", name: "Desk"), .light("b", name: "Lamp", on: false), .sensor("s"), .humidifier("h")],
            groups: [
                .room("r", "Bedroom", ["a", "b", "s", "h"], presence: Presence(on: true, offAfterMs: 300_000)),
                .room("e", "Garage", []), .room("o", "Hall", ["b"]),
            ])
        let bedroom = SettingsLayout.roomLine(snapshot.groups[0], in: snapshot)
        #expect(bedroom.lights == "Desk, Lamp" && bedroom.state == "1 of 2 on")
        #expect(bedroom.sensor == "Sensor: On when someone comes in, off after 5 min with no one")
        let garage = SettingsLayout.roomLine(snapshot.groups[1], in: snapshot)
        #expect(garage.lights == "No lights yet" && garage.state == "" && garage.sensor == nil)
        #expect(SettingsLayout.roomLine(snapshot.groups[2], in: snapshot).state == "Off")
    }

    @Test func aRoomOnlyADoorWatchesSaysWhatItsDoorDoes() {
        let snapshot = Snapshot(
            devices: [.light("a", name: "Strip"), .door("d", open: true)],
            groups: [.room("c", "Storage closet", ["a", "d"], presence: Presence(on: true, offAfterMs: 0))])
        #expect(SettingsLayout.roomLine(snapshot.groups[0], in: snapshot).sensor == "Sensor: On when the door opens, off as it closes")
        let seen = SettingsLayout.now(.door("d", open: true))
        #expect(seen.state == "Door open" && seen.mark == .ok)
    }

    @Test func theServerFactsCountDevicesRoomsAndAutomationsAndWhatDoesNotAnswer() {
        var snapshot = Snapshot(
            devices: [.light("a"), .light("b", reachable: false), .part("p", of: "a", name: "Ring")],
            groups: [.room("r", "Den", ["a"])])
        func facts() -> [String] { SettingsLayout.facts(snapshot).map { "\($0.label) \($0.value)" } }
        #expect(facts() == ["Version —", "Devices 2", "Rooms 1", "Automations 0", "Unreachable 1"])
        snapshot.devices[1].reachable = true
        snapshot.home.version = "0.1.0"
        #expect(facts() == ["Version 0.1.0", "Devices 2", "Rooms 1", "Automations 0", "Unreachable None"])
    }
}
