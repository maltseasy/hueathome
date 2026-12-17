import Foundation
import Testing
@testable import HueAtHome

/// What the phone tells the server of home, and when: every change of side, in order, kept until the server has it.
/// The places in these tests are made up.
struct ReportBookTests {
    private let place = HomeFence(latitude: 10, longitude: 20, radius: 250)!
    private let elsewhere = HomeFence(latitude: 11, longitude: 21, radius: 250)!
    private func moment(_ seconds: TimeInterval) -> Date { Date(timeIntervalSince1970: 1_800_000_000 + seconds) }

    private func watching(_ place: HomeFence? = nil) -> ReportBook {
        var book = ReportBook()
        book.watch(place ?? self.place)
        return book
    }

    @Test func theFirstReadingAfterWatchingStartsIsToldWhicheverSideItIsOn() {
        var inside = watching()
        let arrived = inside.read(.inside, at: moment(0))
        #expect(arrived && inside.next?.event == .arrive)
        var outside = watching()
        let left = outside.read(.outside, at: moment(0))
        #expect(left && outside.next?.event == .leave)
    }

    @Test func theSameSideTwiceIsToldOnce() {
        var book = watching()
        let first = book.read(.inside, at: moment(0))
        let again = book.read(.inside, at: moment(5))
        #expect(first && !again)
        #expect(book.pending.count == 1)
    }

    @Test func eachChangeOfSideIsToldInTheOrderItHappened() {
        var book = watching()
        book.read(.inside, at: moment(0))
        book.read(.outside, at: moment(60))
        book.read(.inside, at: moment(120))
        #expect(book.pending.map(\.event) == [.arrive, .leave, .arrive])
        #expect(book.pending.map(\.at) == [moment(0), moment(60), moment(120)])
    }

    @Test func nothingIsToldWhileNoPlaceIsWatched() {
        var book = ReportBook()
        let news = book.read(.outside, at: moment(0))
        #expect(!news && book.pending.isEmpty)
    }

    @Test func aNewPlaceStartsFromNothingSoItsFirstReadingIsTold() {
        var book = watching()
        book.read(.inside, at: moment(0))
        let moved = book.watch(elsewhere)
        #expect(moved && book.last == nil)
        let news = book.read(.inside, at: moment(30))
        #expect(news)
        // What waited stays: it was true when it happened.
        #expect(book.pending.count == 2)
    }

    @Test func theSamePlaceAgainChangesNothing() {
        var book = watching()
        book.read(.outside, at: moment(0))
        let moved = book.watch(place)
        let again = book.read(.outside, at: moment(9))
        #expect(!moved && !again)
    }

    @Test func pausingTheWatchKeepsWhatWaitsAndForgetsTheLastReading() {
        var book = watching()
        book.read(.outside, at: moment(0))
        let moved = book.watch(nil)
        #expect(moved)
        #expect(book.pending.count == 1 && book.last == nil && book.fence == nil)
        // Taken up again, the first reading is told again, whichever side it is.
        book.watch(place)
        let news = book.read(.outside, at: moment(30))
        #expect(news && book.pending.count == 2)
    }

    @Test func forgettingHomeIsToldLastAfterWhatWaitsAndOnlyOnce() {
        var book = watching()
        book.read(.outside, at: moment(0))
        book.forget(at: moment(10))
        book.forget(at: moment(11))
        #expect(book.pending.map(\.event) == [.leave, nil])
        #expect(book.fence == nil && book.last == nil)
        let news = book.read(.inside, at: moment(12))
        #expect(!news, "Nothing is watched, so nothing is a reading")
        // A new home after that is told after the forgetting.
        book.watch(elsewhere)
        book.read(.inside, at: moment(20))
        #expect(book.pending.map(\.event) == [.leave, nil, .arrive])
    }

    @Test func forgettingHomeWithNothingWaitingStillTellsTheServer() {
        var book = ReportBook()
        book.forget(at: moment(0))
        #expect(book.pending.count == 1 && book.next?.event == nil)
    }

    @Test func aReportIsDoneWithOnlyAtTheHeadAndThenTheNextGoes() {
        var book = watching()
        book.read(.inside, at: moment(0))
        book.read(.outside, at: moment(60))
        let (first, second) = (book.pending[0], book.pending[1])
        book.finish(second.id)
        #expect(book.pending.count == 2)
        book.finish(first.id)
        #expect(book.next == second)
    }

    @Test func aFailureWaitsLongerEachTimeUpToALimitAndStartsOverOnceDelivered() {
        var book = watching()
        book.read(.outside, at: moment(0))
        let id = book.pending[0].id
        let waits = (0..<8).map { _ in book.fail(id) }
        #expect(waits == [30, 60, 120, 300, 600, 900, 900, 900])
        book.finish(id)
        book.read(.inside, at: moment(100))
        #expect(book.fail(book.pending[0].id) == 30)
    }

    // A try made at once besides the queued upload: what its answer does to the book and to that upload.

    @Test(arguments: [Delivery.delivered, Delivery.refused])
    func aTryAtOnceThatTheServerAnsweredEndsTheReportAndTheQueuedUpload(answer: Delivery) {
        var book = watching()
        book.read(.outside, at: moment(0))
        book.read(.inside, at: moment(60))
        let (first, second) = (book.pending[0], book.pending[1])
        let cancel = book.settle(first.id, answer)
        #expect(cancel)
        #expect(book.next == second)
    }

    @Test func aTryAtOnceThatGotNoAnswerLeavesTheBookAndTheQueuedUploadAlone() {
        var book = watching()
        book.read(.outside, at: moment(0))
        let before = book
        let cancel = book.settle(book.pending[0].id, .retry)
        #expect(!cancel)
        #expect(book == before)
    }

    @Test func aTryAtOnceThatEndsAfterTheUploadDidTakesNothingMoreOffTheBook() {
        var book = watching()
        book.read(.outside, at: moment(0))
        book.read(.inside, at: moment(60))
        let (first, second) = (book.pending[0], book.pending[1])
        // The queued upload got through first, and the next report is the head.
        book.finish(first.id)
        let cancel = book.settle(first.id, .delivered)
        #expect(cancel, "Cancelling an upload that has ended is harmless")
        #expect(book.next == second)
        #expect(book.pending.count == 1)
    }

    // What goes to the upload session, asked of the book after the session has said what it holds.

    @Test func theOldestReportGoesToTheSessionUnlessItHoldsItAlready() {
        var book = watching()
        book.read(.outside, at: moment(0))
        let first = book.pending[0]
        #expect(book.toQueue(given: []) == first)
        #expect(book.toQueue(given: [first.id]) == nil)
        #expect(book.toQueue(given: ["another"]) == first)
        #expect(ReportBook().toQueue(given: []) == nil)
    }

    @Test func aReportDeliveredWhileTheSessionWasBeingAskedIsNotSentAgainAndTheNextGoes() {
        var book = watching()
        book.read(.outside, at: moment(0))
        book.read(.inside, at: moment(60))
        let (first, second) = (book.pending[0], book.pending[1])
        // The session said it holds the first; while it answered, the first was delivered.
        let said = [first.id]
        book.finish(first.id)
        #expect(book.toQueue(given: said) == second)
    }

    @Test func theMostThatWaitIsBoundedAndTheOldestGoFirst() {
        var book = watching()
        for step in 0..<(ReportBook.capacity + 5) {
            book.read(step.isMultiple(of: 2) ? .inside : .outside, at: moment(TimeInterval(step)))
        }
        #expect(book.pending.count == ReportBook.capacity)
        #expect(book.pending.first?.at == moment(5))
    }

    @Test func aBookKeptBetweenLaunchesIsTheBookThatWasKept() throws {
        var book = watching()
        book.read(.outside, at: moment(0))
        let again = try JSONDecoder().decode(ReportBook.self, from: JSONEncoder().encode(book))
        #expect(again == book)
        #expect(again.last == .outside && again.fence == place)
    }

    // ---- what is sent, and what came of it ----

    @Test func theRequestIsAPostOfTheEventAndWhenAndNothingElse() throws {
        let report = LocationReport(event: .leave, at: Date(timeIntervalSince1970: 1_800_000_000.25))
        let address = try #require(ServerAddress(typed: "mac-mini"))
        let (request, body) = report.request(to: address)
        #expect(request.httpMethod == "POST")
        #expect(request.url?.absoluteString == "http://mac-mini:8787/api/v1/location")
        #expect(request.value(forHTTPHeaderField: "Content-Type") == "application/json")
        #expect(String(decoding: body, as: UTF8.self) == #"{"at":"2027-01-15T08:00:00.250Z","event":"leave"}"#)
    }

    @Test func forgettingHomeIsADeleteWithNothingInIt() throws {
        let address = try #require(ServerAddress(typed: "mac-mini"))
        let (request, body) = LocationReport(event: nil, at: Date(timeIntervalSince1970: 1_800_000_000)).request(to: address)
        #expect(request.httpMethod == "DELETE")
        #expect(request.url?.absoluteString == "http://mac-mini:8787/api/v1/location")
        #expect(body.isEmpty)
    }

    @Test func aReportIsNamedByWhenAndWhichWayAndNoTwoAreAlike() {
        let one = LocationReport(event: .leave, at: Date(timeIntervalSince1970: 1_800_000_000))
        let other = LocationReport(event: .arrive, at: Date(timeIntervalSince1970: 1_800_000_000))
        let forget = LocationReport(event: nil, at: Date(timeIntervalSince1970: 1_800_000_000))
        #expect(one.id == "1800000000000-leave" && one.id != other.id)
        #expect(forget.id == "1800000000000-forget")
    }

    @Test(arguments: [
        (200, Delivery.delivered), (204, .delivered), (400, .refused), (403, .refused), (404, .refused),
        (408, .retry), (429, .retry), (500, .retry), (503, .retry),
    ])
    func theServersAnswerSaysWhetherToWaitOrToLetGo(status: Int, delivery: Delivery) {
        #expect(Delivery(status: status) == delivery)
    }

    @Test func noAnswerIsToBeTriedAgain() {
        #expect(Delivery(status: nil) == .retry)
        #expect(Delivery.retry.finished == false && Delivery.refused.finished && Delivery.delivered.finished)
    }
}
