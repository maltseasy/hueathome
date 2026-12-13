import Foundation
import SwiftUI
import Testing
@testable import HueAtHome

struct HoldsTests {
    private let start = Date(timeIntervalSince1970: 1_000)
    private var later: Date { start.addingTimeInterval(HoldBook.duration) }

    private func home() -> Snapshot {
        Snapshot(
            devices: [
                .light("a", on: true, brightness: 20), .light("b", on: false, brightness: 80),
                .light("c", on: true, brightness: 60, reachable: false), .plug("p", on: true),
                .light("elsewhere", on: true, brightness: 10),
            ],
            groups: [LightGroup(id: "g", name: "Room", type: "room", deviceIds: ["a", "b", "c", "p"])])
    }

    // ---- holding ----

    @Test func aHeldValueShowsInPlaceOfTheServersUntilItRunsOut() {
        var holds = HoldBook()
        holds.hold(["brightness": 90, "transitionMs": 400], for: .device("a"), until: later)

        let shown = Display.snapshot(home(), holds: holds, at: start)
        #expect(shown.devices.first { $0.id == "a" }?.state.brightness == 90)
        #expect(shown.devices.first { $0.id == "a" }?.state["transitionMs"] == nil)
        #expect(shown.devices.first { $0.id == "b" }?.state.brightness == 80)

        let after = Display.snapshot(home(), holds: holds, at: later)
        #expect(after.devices.first { $0.id == "a" }?.state.brightness == 20)
    }

    @Test func aNewerHoldReplacesAnOlderOneForTheSameValue() {
        var holds = HoldBook()
        holds.hold(["brightness": 30], for: .device("a"), until: start.addingTimeInterval(1))
        holds.hold(["brightness": 70], for: .device("a"), until: later)
        #expect(holds.values(for: .device("a"), at: start.addingTimeInterval(2)) == ["brightness": 70])
    }

    @Test func endingWhatATargetSentShowsTheTruthAtOnce() {
        var holds = HoldBook()
        holds.hold(["on": false], for: .device("a"), until: later)
        holds.end(.device("a"), at: start)
        #expect(Display.snapshot(home(), holds: holds, at: start) == home())
        holds.prune(at: start)
        #expect(holds.isEmpty)
    }

    /// A room's command holds its lights: one of them may have a command of its own out meanwhile.
    @Test func endingOneRequestLetsGoOnlyOfWhatItCarried() {
        var holds = HoldBook()
        holds.hold(["on": true], for: .group("g"), until: later, line: .group("g"))
        holds.hold(["on": true], for: .device("a"), until: later, line: .group("g"))
        holds.hold(["on": true], for: .device("b"), until: later, line: .group("g"))
        holds.hold(["brightness": 70], for: .device("a"), until: later)
        holds.end(.group("g"), at: start)
        #expect(holds.values(for: .group("g"), at: start) == [:])
        #expect(holds.values(for: .device("a"), at: start) == ["brightness": 70])
        #expect(holds.values(for: .device("b"), at: start) == [:])
    }

    @Test func pruningDropsOnlyWhatHasRunOutAndSaysWhenTheNextOneDoes() {
        var holds = HoldBook()
        holds.hold(["on": true], for: .device("a"), until: start.addingTimeInterval(1))
        holds.hold(["on": true], for: .device("b"), until: start.addingTimeInterval(2))
        #expect(holds.nextExpiry == start.addingTimeInterval(1))
        // Each result is taken first: #expect cannot call a mutating method itself.
        let droppedFirst = holds.prune(at: start.addingTimeInterval(1))
        #expect(droppedFirst)
        #expect(holds.nextExpiry == start.addingTimeInterval(2))
        let droppedEarly = holds.prune(at: start.addingTimeInterval(1.5))
        #expect(!droppedEarly)
        let droppedSecond = holds.prune(at: start.addingTimeInterval(2))
        #expect(droppedSecond)
        #expect(holds.isEmpty && holds.nextExpiry == nil)
    }

    // ---- what one command shows straight away ----

    @Test func aDeviceCommandHoldsWhatWasSentToThatDevice() {
        let holds = Display.holds(for: ["on": true, "brightness": 40], to: .device("b"), in: home())
        #expect(holds == [.device("b"): ["on": true, "brightness": 40]])
    }

    @Test func aGroupCommandWithoutPowerShowsOnlyOnTheMembersThatAreOn() {
        let holds = Display.holds(for: ["brightness": 40], to: .group("g"), in: home())
        #expect(holds[.group("g")] == ["brightness": 40])
        #expect(holds[.device("a")] == ["brightness": 40])
        #expect(holds[.device("b")] == nil)
        #expect(holds[.device("c")] == nil)
        #expect(holds[.device("p")] == nil)
        #expect(holds[.device("elsewhere")] == nil)
    }

    @Test func aGroupCommandThatNamesPowerShowsOnEveryReachableMember() {
        let holds = Display.holds(for: ["on": true, "brightness": 40], to: .group("g"), in: home())
        #expect(holds[.device("a")] == ["on": true, "brightness": 40])
        #expect(holds[.device("b")] == ["on": true, "brightness": 40])
        #expect(holds[.device("c")] == nil)
        #expect(holds[.device("p")] == ["on": true])
    }

    @Test func allOffShowsOnEveryReachableLightAndNoPlug() {
        let holds = Display.holds(for: ["on": false], to: .all, in: home())
        #expect(Set(holds.keys) == [.all, .device("a"), .device("b"), .device("elsewhere")])
        #expect(holds[.device("a")] == ["on": false])
    }

    /// Its tile would show it off for a moment, though the server never switches it with the room.
    @Test func aRoomCommandOrAllOffNeverShowsOnTheRoomsHumidifier() {
        var home = home()
        home.devices.append(.humidifier("h"))
        home.groups[0].deviceIds.append("h")
        #expect(Display.holds(for: ["on": false], to: .group("g"), in: home)[.device("h")] == nil)
        #expect(Display.holds(for: ["on": false], to: .all, in: home)[.device("h")] == nil)
    }

    @Test func aColourForARoomIsHeldForTheRoomNotPaintedOnItsTiles() {
        let holds = Display.holds(for: ["color": "#ff0000"], to: .group("g"), in: home())
        #expect(holds == [.group("g"): ["color": "#ff0000"]])
    }

    // ---- what the store does not hold ----

    @Test func whatWasTappedStaysUntilItsOwnRequestHasReturned() {
        var held = Held<Int>()
        let first = held.hold(1)
        let second = held.hold(2)
        held.release(first)
        #expect(held.value == 2)
        held.release(second)
        #expect(held.value == nil)
    }

    private final class Box {
        var held = Held<Int>()
        var answer: CheckedContinuation<Bool, Never>?
    }

    @Test func aChoiceIsHeldForAsLongAsItsRequestIsOut() async {
        let box = Box()
        Binding(get: { box.held }, set: { box.held = $0 }).hold(1) {
            await withCheckedContinuation { box.answer = $0 }
        }
        await until("the request is out") { box.answer != nil }
        try? await Task.sleep(for: .milliseconds(50))
        #expect(box.held.value == 1)
        box.answer?.resume(returning: false)
        await until("it lets go") { box.held.value == nil }
    }

    // ---- a group on screen ----

    @Test func aRoomFollowsItsTilesAndKeepsItsOwnHeldColour() throws {
        var holds = HoldBook()
        for (target, change) in Display.holds(for: ["on": true, "brightness": 40], to: .group("g"), in: home()) {
            holds.hold(change, for: target, until: later)
        }
        holds.hold(["color": "#00ff00"], for: .group("g"), until: later)

        let shown = Display.snapshot(home(), holds: holds, at: start)
        let room = try #require(Display.target(.group("g"), in: shown, holds: holds, at: start))
        #expect(room.lit)
        #expect(room.state.brightness == 40)
        #expect(room.state.color == "#00ff00")
        #expect(room.members.filter(\.isLit).map(\.id) == ["a", "b", "p"])
    }
}
