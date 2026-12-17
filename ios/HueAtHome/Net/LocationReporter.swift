import Foundation
import UIKit
import os

/// Sends the reports of `ReportBook` to the server in a background URL session, which the system carries on when
/// the app is suspended again moments after it was woken, and starts the app for when an upload is done. A
/// report waits there for the network, the Tailscale VPN included, for as long as it takes (the session allows 7
/// days); one that fails is left to the caller to send again.
///
/// A background session takes uploads from a file, so each report's body is written to one and removed when its
/// upload ends. The reports carry no place. Forgetting home has no body, and a body of any kind would make the
/// server refuse it, so that one goes as a download whose answer is thrown away.
///
/// The system starts what the app gives a background session at its own discretion when the app is in the
/// background, whatever `isDiscretionary` says: Apple's page for it reads "For transfers started while your app is
/// in the background, the system always starts transfers at its discretion—in other words, the system assumes this
/// property is `true` and ignores any value you specified." A report is made just there, when iOS wakes the app for
/// a crossing, so it is also tried at once on a plain session (`attempt`), and the upload is the one that stands
/// when that gets no answer.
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
    /// For a try at once: no background, no waiting for a network, and the whole request within ten seconds, which
    /// is about what an app woken for a crossing has before it sleeps again.
    private let immediate: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.waitsForConnectivity = false
        configuration.timeoutIntervalForRequest = 10
        configuration.timeoutIntervalForResource = 10
        return URLSession(configuration: configuration)
    }()
    /// What the system said of the events it started the app for: done before anyone asked, or who is asking.
    private var eventsDone = false
    private var waiters: [UUID: CheckedContinuation<Void, Never>] = [:]
    /// The reports with an upload that has not ended: one report is one upload at a time.
    private var live: Set<String> = []

    /// Opens the session: the system's events for uploads that ended while the app was away arrive only once it is.
    func start() { _ = session }

    private static var folder: URL { URL.cachesDirectory.appending(path: "location-reports", directoryHint: .isDirectory) }
    private static func file(_ id: String) -> URL { folder.appending(path: id + ".json", directoryHint: .notDirectory) }

    /// The reports that are being uploaded, or waiting to be: a cancelled upload that has not yet said so is not.
    func queued() async -> [String] {
        await session.allTasks.filter { $0.state == .running || $0.state == .suspended }.compactMap(\.taskDescription)
    }

    /// Starts the upload of one report, the first try after `delay`.
    func send(_ report: LocationReport, to address: ServerAddress, after delay: TimeInterval = 0) {
        guard !live.contains(report.id) else { return }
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
        live.insert(report.id)
        task.taskDescription = report.id
        // The system waits for it with the app asleep.
        if delay > 0 { task.earliestBeginDate = Date(timeIntervalSinceNow: delay) }
        task.resume()
    }

    /// Sends one report now on a plain session, holding the app awake for it if it is going to sleep, and says what
    /// came of it: `.retry` for no answer, which leaves it to the upload the system holds.
    func attempt(_ report: LocationReport, to address: ServerAddress) async -> Delivery {
        let (request, body) = report.request(to: address)
        let claim = Claim()
        defer { claim.end() }
        do {
            let response =
                report.event == nil
                ? try await immediate.data(for: request).1
                : try await immediate.upload(for: request, from: body).1
            let delivery = Delivery(status: (response as? HTTPURLResponse)?.statusCode)
            log.info("A report was sent at once: \(String(describing: delivery), privacy: .public), \(report.id, privacy: .public)")
            return delivery
        } catch {
            log.info("A report could not be sent at once: \(report.id, privacy: .public)")
            return .retry
        }
    }

    /// Stops the upload the system holds for a report that has been delivered another way, and removes its file.
    func cancel(_ id: String) async {
        for task in await session.allTasks where task.taskDescription == id { task.cancel() }
        try? FileManager.default.removeItem(at: Self.file(id))
    }

    /// Returns once the system has handed over all it started the app for: the caller of a background task holds
    /// the app awake until then. Any number may ask at once; each is let go when the system is done, or when its
    /// task is cancelled.
    func drained() async {
        if eventsDone {
            eventsDone = false
            return
        }
        let id = UUID()
        await withTaskCancellationHandler {
            await withCheckedContinuation { waiters[id] = $0 }
        } onCancel: {
            Task { @MainActor in self.release(id) }
        }
    }

    private func release(_ id: UUID) {
        waiters.removeValue(forKey: id)?.resume()
    }

    // ---- URLSessionDownloadDelegate ----

    /// What the server answers to forgetting home is nothing: the system deletes the file.
    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {}

    // ---- URLSessionTaskDelegate ----

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
        guard let id = task.taskDescription else { return }
        live.remove(id)
        try? FileManager.default.removeItem(at: Self.file(id))
        if (error as? URLError)?.code == .cancelled { return }
        let status = (task.response as? HTTPURLResponse)?.statusCode
        let delivery = error == nil ? Delivery(status: status) : .retry
        log.info("A report ended: \(String(describing: delivery), privacy: .public), \(id, privacy: .public)")
        finished(id, delivery)
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        if waiters.isEmpty {
            eventsDone = true
        } else {
            for id in Array(waiters.keys) { release(id) }
        }
    }
}

/// The time iOS gives an app that is going to sleep to finish what it began: taken before a request, ended after
/// it, and ended too when iOS says the time is up. Ending twice is harmless here.
@MainActor
private final class Claim {
    private var identifier = UIBackgroundTaskIdentifier.invalid

    init() {
        identifier = UIApplication.shared.beginBackgroundTask(withName: "Tell the server where the phone is") { [self] in
            end()
        }
    }

    func end() {
        guard identifier != .invalid else { return }
        UIApplication.shared.endBackgroundTask(identifier)
        identifier = .invalid
    }
}
