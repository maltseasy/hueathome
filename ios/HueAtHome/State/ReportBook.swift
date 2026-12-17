import Foundation

/// One thing the server is to be told: where the phone is against home, and when that was so; or, with no event,
/// that home is no more, so the server stops saying where the phone is.
struct LocationReport: Codable, Equatable, Identifiable {
    var event: Crossing?
    var at: Date

    /// Names it for as long as it waits: its file and its upload carry it.
    var id: String { "\(Int((at.timeIntervalSince1970 * 1000).rounded()))-\(event?.rawValue ?? "forget")" }

    /// `POST /api/v1/location` with `{event, at}`: only these two words go, never a place. The server counts `at`,
    /// not the time it arrives, so a report that waited for the network is still right. Forgetting home is
    /// `DELETE /api/v1/location`, with nothing to say.
    func request(to address: ServerAddress) -> (request: URLRequest, body: Data) {
        var request = URLRequest(url: address.api("/location"))
        request.cachePolicy = .reloadIgnoringLocalCacheData
        guard let event else {
            request.httpMethod = "DELETE"
            return (request, Data())
        }
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        let body = (try? encoder.encode(["event": event.rawValue, "at": Moments.text(at)])) ?? Data()
        return (request, body)
    }
}

/// What came of sending one report.
enum Delivery: Equatable {
    /// The server took it (it may have run nothing: that is its own say).
    case delivered
    /// The server refused it for what it is, and will each time: waiting does not mend that.
    case refused
    /// It did not get there, or the server could not take it now.
    case retry

    /// From what the server answered; nil for no answer at all.
    init(status: Int?) {
        switch status {
        case let status? where (200..<300).contains(status): self = .delivered
        case let status? where (400..<500).contains(status) && status != 408 && status != 429: self = .refused
        default: self = .retry
        }
    }

    /// Whether the report is done with, one way or the other.
    var finished: Bool { self != .retry }
}

/// What the phone has seen of its place and what the server has not yet been told: kept between launches, since
/// the phone may be woken for one reading and be gone again the next moment.
///
/// Every change of side is a report, the first reading after watching starts included, so that the server always
/// has the last state to compare the next with. Reports go one at a time and in the order they happened.
struct ReportBook: Codable, Equatable {
    /// The most waiting at once: the server only needs the latest to be right, the rest is history.
    static let capacity = 50
    /// How long to leave a report that did not get there before the next try, by how many tries failed so far.
    static let backoff: [TimeInterval] = [30, 60, 120, 300, 600, 900]

    /// The place being watched, as the system was told of it.
    private(set) var fence: HomeFence?
    /// The side of the last reading: what the next is compared with, so the same state is not told twice.
    private(set) var last: Side?
    /// Not yet delivered, the oldest first.
    private(set) var pending: [LocationReport] = []
    /// Tries that failed for the first of them.
    private(set) var failures = 0

    /// What is to be sent now.
    var next: LocationReport? { pending.first }

    /// Watching this place from now on (nil for none, as while the phone does not allow it). A new place has no
    /// last reading, so the first one in it is told. What waits stays, and is still sent. Returns whether the place
    /// changed.
    @discardableResult
    mutating func watch(_ place: HomeFence?) -> Bool {
        guard place != fence else { return false }
        fence = place
        last = nil
        return true
    }

    /// Home is taken away for good: nothing is watched, and the server is told to forget where the phone was, after
    /// everything that waits, so that no report of before can set it again.
    mutating func forget(at: Date) {
        fence = nil
        last = nil
        if pending.last.map({ $0.event != nil }) ?? true {
            pending.append(LocationReport(event: nil, at: at))
        }
    }

    /// The phone is on this side of the boundary at this moment. Returns whether it is news.
    @discardableResult
    mutating func read(_ side: Side, at: Date) -> Bool {
        guard fence != nil, side != last else { return false }
        last = side
        pending.append(LocationReport(event: Crossing(side), at: at))
        if pending.count > Self.capacity {
            pending.removeFirst(pending.count - Self.capacity)
            failures = 0
        }
        return true
    }

    /// The first report is done with: delivered, or refused for good.
    mutating func finish(_ id: String) {
        guard pending.first?.id == id else { return }
        pending.removeFirst()
        failures = 0
    }

    /// What to hand to the upload session now: the oldest report that waits, unless the session holds it already.
    /// Asked of the book as it is at that moment, after the session has said what it holds: what was oldest while
    /// it was being asked may be done with by now, and then it is the next that goes.
    func toQueue(given queued: [String]) -> LocationReport? {
        next.flatMap { queued.contains($0.id) ? nil : $0 }
    }

    /// A try made at once, besides the upload the system holds, has ended. Returns whether that upload is to be
    /// cancelled: the server answered, so the report is done with, delivered or refused. A try that got no answer
    /// changes nothing and leaves the upload to its own retries.
    ///
    /// Both may get through (the upload at the same moment as the try): the server takes a report twice and answers
    /// "old" or "same" and changes nothing, so nothing here keeps them apart.
    mutating func settle(_ id: String, _ delivery: Delivery) -> Bool {
        guard delivery.finished else { return false }
        finish(id)
        return true
    }

    /// The first report did not get there: how long to leave it before trying again.
    mutating func fail(_ id: String) -> TimeInterval {
        guard pending.first?.id == id else { return Self.backoff[0] }
        defer { failures += 1 }
        return Self.backoff[min(failures, Self.backoff.count - 1)]
    }
}
