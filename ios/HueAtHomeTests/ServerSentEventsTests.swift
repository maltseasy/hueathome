import Foundation
import Testing
@testable import HueAtHome

struct ServerSentEventsTests {
    private func events(in text: String) -> [ServerSentEvent] {
        events(in: Data(text.utf8))
    }

    private func events(in data: Data) -> [ServerSentEvent] {
        var parser = ServerSentEventParser()
        return data.compactMap { parser.feed($0) }
    }

    @Test func anEventIsItsNameAndItsData() {
        #expect(events(in: "event: state\ndata: {\"devices\":[]}\n\n") == [ServerSentEvent(name: "state", data: #"{"devices":[]}"#)])
    }

    @Test func eventsArriveInOrderAndEachStartsClean() {
        let stream = "event: state\ndata: 1\n\nevent: change\ndata: 2\n\ndata: 3\n\n"
        #expect(events(in: stream).map(\.name) == ["state", "change", "message"])
        #expect(events(in: stream).map(\.data) == ["1", "2", "3"])
    }

    @Test func theServersPingsAreSkipped() {
        #expect(events(in: ": ping\n\n: ping\n\nevent: change\ndata: x\n\n: ping\n\n") == [ServerSentEvent(name: "change", data: "x")])
    }

    @Test func nothingIsDeliveredUntilTheBlankLineThatEndsAnEvent() {
        #expect(events(in: "event: state\ndata: {}\n").isEmpty)
    }

    @Test func windowsLineEndingsAndMissingSpacesAreRead() {
        #expect(events(in: "event:state\r\ndata:{}\r\n\r\n") == [ServerSentEvent(name: "state", data: "{}")])
    }

    @Test func dataOverSeveralLinesIsJoined() {
        #expect(events(in: "data: a\ndata: b\n\n") == [ServerSentEvent(name: "message", data: "a\nb")])
    }

    @Test func fieldsTheAppDoesNotUseAreSkipped() {
        #expect(events(in: "id: 7\nretry: 1000\nevent: change\ndata: x\n\n") == [ServerSentEvent(name: "change", data: "x")])
    }

    @Test func aColonInsideTheDataIsKept() {
        #expect(events(in: "data: {\"a\":\"b:c\"}\n\n").first?.data == #"{"a":"b:c"}"#)
    }

    @Test func textOutsideAsciiSurvivesBeingSplitAcrossBytes() {
        #expect(events(in: "data: Küche ☀️\n\n").first?.data == "Küche ☀️")
    }

    // ---- the real thing ----

    @Test func theDemoStreamIsASnapshotThenWholeDocuments() throws {
        let events = events(in: Fixtures.eventStream())
        #expect(events.map(\.name) == ["state", "change", "change", "change"])

        var snapshot = try JSONDecoder().decode(Snapshot.self, from: Data(events[0].data.utf8))
        #expect(snapshot.devices.count == 11)
        let ceiling = try #require(snapshot.devices.first { $0.name == "Ceiling" })
        #expect(!ceiling.state.on)

        snapshot.apply(try JSONDecoder().decode(DocumentChange.self, from: Data(events[1].data.utf8)))
        let changed = try #require(snapshot.devices.first { $0.id == ceiling.id })
        #expect(changed.state.on && changed.state.brightness == 42)
        #expect(snapshot.devices.count == 11)
    }
}
