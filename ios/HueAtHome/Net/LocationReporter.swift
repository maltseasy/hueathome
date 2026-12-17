import Foundation
import os

/// Sends the reports of `ReportBook` to the server in a background URL session, which the system carries on when
/// the app is suspended again moments after it was woken, and starts the app for when an upload is done. A
/// report waits there for the network, the Tailscale VPN included, for as long as it takes (the session allows 7
/// days); one that fails is left to the caller to send again.
///
/// A background session takes uploads from a file, so each report's body is written to one and removed when its
/// upload ends. The reports carry no place. Forgetting home has no body, and a body of any kind would make the
/// server refuse it, so that one goes as a download whose answer is thrown away.
@MainActor
final class LocationReporter: NSObject, @preconcurrency URLSessionDownloadDelegate {
    /// The session's name: the system hands it back when it starts the app for the session's events.
    static var identifier: String { (Bundle.main.bundleIdentifier ?? "hueathome") + ".location" }

    /// An upload ended: the report it was for, and how.
    var finished: (String, Delivery) -> Void = { _, _ in }

    private let log = Logger(subsystem: "hueathome", category: "location")
    private lazy var session: URLSession = {
        let configuration = URLSessionConfiguration.background(withIdentifier: Self.identifier)
        configuration.sessionSendsLaunchEvents = true
        // A report is a few bytes and what it says goes stale: it is sent when the network allows, not when it suits.
        configuration.isDiscretionary = false
        return URLSession(configuration: configuration, delegate: self, delegateQueue: .main)
    }()
    /// What the system said of the events it started the app for.
    private var eventsDone = false
    private var waiting: CheckedContinuation<Void, Never>?

    /// Opens the session: the system's events for uploads that ended while the app was away arrive only once it is.
    func start() { _ = session }

    private static var folder: URL { URL.cachesDirectory.appending(path: "location-reports", directoryHint: .isDirectory) }
    private static func file(_ id: String) -> URL { folder.appending(path: id + ".json", directoryHint: .notDirectory) }

    /// The reports that are being uploaded, or waiting to be.
    func queued() async -> [String] {
        await session.allTasks.compactMap(\.taskDescription)
    }

    /// Starts the upload of one report, the first try after `delay`.
    func send(_ report: LocationReport, to address: ServerAddress, after delay: TimeInterval = 0) {
        let (request, body) = report.request(to: address)
        let task: URLSessionTask
        if report.event == nil {
            task = session.downloadTask(with: request)
        } else {
            do {
                try FileManager.default.createDirectory(at: Self.folder, withIntermediateDirectories: true)
                try body.write(to: Self.file(report.id), options: .atomic)
            } catch {
                // It stays in the book, and goes the next time the app looks.
                log.error("A report could not be written for upload")
                return
            }
            task = session.uploadTask(with: request, fromFile: Self.file(report.id))
        }
        eventsDone = false
        task.taskDescription = report.id
        // The system waits for it with the app asleep.
        if delay > 0 { task.earliestBeginDate = Date(timeIntervalSinceNow: delay) }
        task.resume()
    }

    /// Returns once the system has handed over all it started the app for: the caller of a background task holds
    /// the app awake until then.
    func drained() async {
        if eventsDone {
            eventsDone = false
            return
        }
        await withCheckedContinuation { waiting = $0 }
    }

    // ---- URLSessionDownloadDelegate ----

    /// What the server answers to forgetting home is nothing: the system deletes the file.
    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {}

    // ---- URLSessionTaskDelegate ----

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
        guard let id = task.taskDescription else { return }
        try? FileManager.default.removeItem(at: Self.file(id))
        if (error as? URLError)?.code == .cancelled { return }
        let status = (task.response as? HTTPURLResponse)?.statusCode
        let delivery = error == nil ? Delivery(status: status) : .retry
        log.info("A report ended: \(String(describing: delivery), privacy: .public), \(id, privacy: .public)")
        finished(id, delivery)
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        if let waiting {
            self.waiting = nil
            waiting.resume()
        } else {
            eventsDone = true
        }
    }
}
