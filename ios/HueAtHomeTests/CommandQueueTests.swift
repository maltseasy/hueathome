import Foundation
import Testing
@testable import HueAtHome

struct CommandQueueTests {
    private let lamp = TargetRef.device("desk")
    private let room = TargetRef.group("bedroom")

    /// Records what a queue sends, and lets a test decide when each request and each gap ends.
    private final class Wire {
        var sent: [(target: TargetRef, change: Change)] = []
        var slept: [Duration] = []
        var errors: [String] = []
        var idle: [TargetRef] = []
        var failing = false
        private var gates: [CheckedContinuation<Void, Never>] = []

        struct Failed: LocalizedError {
            var errorDescription: String? { "send failed" }
        }

        func queue(holdRequests: Bool = false, overlaps: @escaping (TargetRef, TargetRef) -> Bool = { _, _ in false })
            -> CommandQueue
        {
            CommandQueue(
                send: { [self] target, change in
                    sent.append((target, change))
                    if holdRequests { await withCheckedContinuation { gates.append($0) } }
                    if failing { throw Failed() }
                },
                sleep: { [self] gap in slept.append(gap) },
                onError: { [self] error, _ in errors.append(error.localizedDescription) },
                onIdle: { [self] target in idle.append(target) },
                overlaps: overlaps)
        }

        /// Lets the oldest request that is waiting finish.
        func finishRequest() {
            gates.removeFirst().resume()
        }

        var waiting: Bool { !gates.isEmpty }

        var changes: [Change] { sent.map(\.change) }
    }

    /// Lets the queue's own task run until it has nothing more to do right now.
    private func settle() async {
        for _ in 0..<20 { await Task.yield() }
    }

    @Test func aSingleChangeIsSent() async {
        let wire = Wire()
        wire.queue().push(["on": true], to: lamp)
        await settle()
        #expect(wire.changes == [["on": true]])
        #expect(wire.sent.first?.target == lamp)
    }

    @Test func changesMadeWhileARequestIsInFlightAreMergedIntoOneFollowUp() async {
        let wire = Wire()
        let queue = wire.queue(holdRequests: true)
        queue.push(["brightness": 10], to: lamp)
        await settle()
        queue.push(["brightness": 20], to: lamp)
        queue.push(["on": true], to: lamp)
        queue.push(["brightness": 30], to: lamp)
        await settle()
        #expect(wire.changes == [["brightness": 10]])

        wire.finishRequest()
        await settle()
        #expect(wire.changes == [["brightness": 10], ["brightness": 30, "on": true]])
    }

    @Test func aNewerColourSourceReplacesAnOlderOneBeforeEitherIsSent() async {
        let wire = Wire()
        let queue = wire.queue(holdRequests: true)
        queue.push(["on": true], to: lamp)
        await settle()
        queue.push(["kelvin": 2700], to: lamp)
        queue.push(["color": "#ff0000"], to: lamp)
        wire.finishRequest()
        await settle()
        #expect(wire.changes.last == ["color": "#ff0000"])
    }

    @Test func differentTargetsDoNotWaitForEachOther() async {
        let wire = Wire()
        let queue = wire.queue(holdRequests: true)
        queue.push(["on": true], to: lamp)
        queue.push(["on": true], to: room)
        await settle()
        #expect(Set(wire.sent.map(\.target)) == [lamp, room])
    }

    @Test func roomsArePacedMoreSlowlyThanLights() async {
        let wire = Wire()
        let queue = wire.queue()
        queue.push(["brightness": 1], to: lamp)
        await settle()
        queue.push(["brightness": 1], to: room)
        await settle()
        #expect(wire.slept == [.milliseconds(100), .milliseconds(500)])
    }

    @Test func aFailedSendIsReportedAndDoesNotBlockLaterChanges() async {
        let wire = Wire()
        wire.failing = true
        let queue = wire.queue()
        queue.push(["on": true], to: lamp)
        await settle()
        queue.push(["on": false], to: lamp)
        await settle()
        #expect(wire.errors == ["send failed", "send failed"])
        #expect(wire.changes == [["on": true], ["on": false]])
    }

    /// What a target was sent stays on screen until it is idle: after the last request, not between two.
    @Test func aTargetIsIdleOnceItsRequestHasReturnedAndNothingWaits() async {
        let wire = Wire()
        let queue = wire.queue(holdRequests: true)
        queue.push(["brightness": 10], to: lamp)
        await settle()
        queue.push(["brightness": 20], to: lamp)
        await settle()
        #expect(wire.idle.isEmpty)

        wire.finishRequest()
        await settle()
        #expect(wire.idle.isEmpty)
        wire.finishRequest()
        await settle()
        #expect(wire.idle == [lamp])
    }

    /// A drag on a light that is off: the first step switches it on, the rest only dim.
    @Test func whatWaitsBehindAFailedSwitchOnStillSwitchesOn() async {
        let wire = Wire()
        let queue = wire.queue(holdRequests: true)
        queue.push(["on": true, "brightness": 20], to: lamp)
        await settle()
        queue.push(["brightness": 40], to: lamp)
        wire.failing = true
        wire.finishRequest()
        await settle()
        #expect(wire.changes.last == ["on": true, "brightness": 40])
        wire.finishRequest()
    }

    @Test func aTargetThatWentQuietStartsAgainOnTheNextChange() async {
        let wire = Wire()
        let queue = wire.queue()
        queue.push(["brightness": 5], to: lamp)
        await settle()
        queue.push(["brightness": 6], to: lamp)
        await settle()
        #expect(wire.changes == [["brightness": 5], ["brightness": 6]])
    }

    /// A room dragged, then one of its lights set before the room's last value went: that value goes first, or
    /// it lands after the light's and undoes it.
    @Test func whatWaitsForARoomIsSentBeforeALaterChangeToOneOfItsLights() async {
        let wire = Wire()
        let queue = wire.queue(holdRequests: true) { a, b in a == room || b == room }
        queue.push(["brightness": 60], to: room)
        await settle()
        queue.push(["brightness": 40], to: room)
        queue.push(["brightness": 90], to: lamp)
        await settle()
        while wire.waiting {
            wire.finishRequest()
            await settle()
        }
        #expect(wire.sent.map(\.target) == [room, room, lamp])
        #expect(wire.changes == [["brightness": 60], ["brightness": 40], ["brightness": 90]])
        #expect(Set(wire.idle) == [room, lamp])
    }

    /// A room dragged up from off, then one of its lights set while the switch-on is still out: the room's last
    /// value waits for it, since the server leaves a light it does not yet see on out of a change without `on`.
    @Test func whatWaitsForARoomGoesOnlyOnceItsSwitchOnHasReturned() async {
        let wire = Wire()
        let queue = wire.queue(holdRequests: true) { a, b in a == room || b == room }
        queue.push(["on": true, "brightness": 5], to: room)
        await settle()
        queue.push(["brightness": 50], to: room)
        queue.push(["brightness": 90], to: lamp)
        await settle()
        #expect(wire.changes == [["on": true, "brightness": 5]])

        wire.failing = true
        wire.finishRequest()
        await settle()
        while wire.waiting {
            wire.finishRequest()
            await settle()
        }
        #expect(wire.sent.map(\.target) == [room, room, lamp])
        #expect(wire.changes == [["on": true, "brightness": 5], ["on": true, "brightness": 50], ["brightness": 90]])
    }

    /// A light's last value set before the room's: the room's, being newer, waits its own turn and lands last.
    @Test func aNewerValueForARoomIsNotSentAheadOfAnOlderOneForOneOfItsLights() async {
        let wire = Wire()
        let queue = wire.queue(holdRequests: true) { a, b in a == room || b == room }
        queue.push(["brightness": 10], to: lamp)
        await settle()
        queue.push(["on": true], to: room)
        await settle()
        queue.push(["brightness": 15], to: lamp)
        queue.push(["on": false], to: room)
        while wire.waiting {
            wire.finishRequest()
            await settle()
        }
        #expect(wire.changes == [["brightness": 10], ["on": true], ["brightness": 15], ["on": false]])
    }
}
