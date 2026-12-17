import CoreLocation
import Observation
import UIKit
import os

/// Where the phone is, in the place saved as home or out of it, and the telling of the server.
///
/// It uses `CLMonitor` with a circular geographic condition, held with `CLServiceSession(.always)`: iOS watches the
/// condition while the app is not running and starts the app for a change, which must then take the monitor up at
/// once under the same name and read its events. Each change of side is a report, kept in a `ReportBook` and sent
/// by `LocationReporter` in the order it happened, and taking home away is told last, after those. Nothing is
/// watched without an address to tell, a place that is home, and the phone's leave to know where it is. Nothing here
/// logs or sends a coordinate.
@Observable
final class HomeWatch {
    /// What the system keeps the condition under, and the monitor's name.
    private static let name = "home"
    private static let askedKey = "askedAlwaysLocation"
    private static let bookKey = "locationReports"

    /// What this phone lets the app know, and still lacks.
    private(set) var access = LocationAccess(permission: .notDetermined)
    /// What the server has not been told yet, the oldest first: with no network or no way to the server, nothing
    /// arrives, and the person is shown that.
    private(set) var unsent: [LocationReport] = []

    @ObservationIgnored private let settings: AppSettings
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let log = Logger(subsystem: "hueathome", category: "location")
    @ObservationIgnored private let manager = CLLocationManager()
    @ObservationIgnored private let listener = AccessListener()
    @ObservationIgnored private let reporter = LocationReporter()
    @ObservationIgnored private var book: ReportBook
    @ObservationIgnored private var monitor: CLMonitor?
    @ObservationIgnored private var listening: Task<Void, Never>?
    @ObservationIgnored private var arranging: Task<Void, Never>?
    @ObservationIgnored private var session: CLServiceSession?
    @ObservationIgnored private var submitting = false
    /// A flush was asked for while one ran: it runs once more at its end.
    @ObservationIgnored private var again = false
    /// The report being tried at once, so it is not tried twice at the same time.
    @ObservationIgnored private var trying: String?
    /// Set while the person is setting this up: once iOS has given While Using, Always is asked for next.
    @ObservationIgnored private var setup = false

    init(settings: AppSettings, defaults: UserDefaults = .standard) {
        self.settings = settings
        self.defaults = defaults
        book = defaults.data(forKey: Self.bookKey).flatMap { try? JSONDecoder().decode(ReportBook.self, from: $0) } ?? ReportBook()
        unsent = book.pending
        manager.delegate = listener
        listener.changed = { [weak self] in self?.refresh() }
        reporter.finished = { [weak self] id, delivery in self?.sent(id, delivery) }
        reporter.start()
        NotificationCenter.default.addObserver(
            forName: UIApplication.backgroundRefreshStatusDidChangeNotification, object: nil, queue: .main
        ) { [weak self] _ in MainActor.assumeIsolated { self?.refresh() } }
        refresh()
        #if DEBUG
            // The simulator does not walk out of the door: `-simulatedSide inside|outside` is a reading at launch.
            if let said = defaults.string(forKey: "simulatedSide"), let side = Side(rawValue: said) { read(side, at: Date()) }
        #endif
    }

    /// Where home is, if it is saved.
    var home: HomeFence? { settings.home }

    // ---- setting up ----

    /// Saves where home is and starts watching it, if the phone lets.
    func save(_ fence: HomeFence) {
        settings.setHome(fence)
        refresh()
    }

    /// Forgets where home is: nothing is watched, and the server is told to say no more of where the phone was,
    /// once what waits has been sent.
    func removeHome() {
        settings.setHome(nil)
        book.forget(at: Date())
        save()
        refresh()
    }

    /// The next step toward the phone letting Lights know where it is, which what is missing says.
    func ask() {
        switch access.missing?.step {
        case .allow:
            setup = true
            manager.requestWhenInUseAuthorization()
        case .allowAlways:
            asked = true
            manager.requestAlwaysAuthorization()
        case .openSettings, nil:
            break
        }
    }

    /// Where the phone is, to the nearest few metres, for "Use where I am now"; nil when it could not be found in time.
    func here() async -> (latitude: Double, longitude: Double)? {
        if access.permission == .notDetermined { setup = true }
        return await withTaskGroup(of: Fix?.self) { group in
            group.addTask { await Self.fix() }
            group.addTask {
                try? await Task.sleep(for: .seconds(20))
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first.map { ($0.latitude, $0.longitude) }
        }
    }

    private struct Fix: Sendable {
        var latitude: Double
        var longitude: Double
    }

    private nonisolated static func fix() async -> Fix? {
        do {
            for try await update in CLLocationUpdate.liveUpdates() {
                if update.authorizationDenied || update.authorizationDeniedGlobally || update.authorizationRestricted {
                    return nil
                }
                if let location = update.location, location.horizontalAccuracy >= 0, location.horizontalAccuracy <= 100 {
                    return Fix(latitude: location.coordinate.latitude, longitude: location.coordinate.longitude)
                }
            }
        } catch {}
        return nil
    }

    // ---- what is watched ----

    /// Looks at what the phone allows, where home is and where the server is, and makes the watching so. Safe to
    /// call at any time: at launch, when the app comes to the front, when the person has answered iOS.
    func refresh() {
        access = LocationAccess(
            permission: Self.permission(manager.authorizationStatus),
            precise: manager.accuracyAuthorization == .fullAccuracy,
            backgroundRefresh: UIApplication.shared.backgroundRefreshStatus == .available, askedAlways: asked)
        if setup, access.permission == .whileUsing {
            setup = false
            if !asked {
                asked = true
                manager.requestAlwaysAuthorization()
            }
        } else if setup, access.permission != .notDetermined {
            setup = false
        }

        // Always only counts while a session for it is held, taken in front or at once when iOS starts the app.
        if access.permission == .always {
            session = session ?? CLServiceSession(authorization: .always)
        } else {
            session?.invalidate()
            session = nil
        }

        let place = access.canWatch && settings.reachable != nil ? settings.home : nil
        let changed = book.watch(place)
        if changed { save() }
        arrange(place, registering: changed)
        flush()
    }

    private static func permission(_ status: CLAuthorizationStatus) -> LocationAccess.Permission {
        switch status {
        case .notDetermined: .notDetermined
        case .restricted: .restricted
        case .denied: .denied
        case .authorizedWhenInUse: .whileUsing
        case .authorizedAlways: .always
        @unknown default: .denied
        }
    }

    /// One at a time: the monitor is made once, and its condition is put right after the one before.
    private func arrange(_ place: HomeFence?, registering: Bool) {
        let before = arranging
        arranging = Task {
            await before?.value
            await put(place, registering: registering)
        }
    }

    private func put(_ place: HomeFence?, registering: Bool) async {
        // Opened also to take home away: a circle of a home that is no more stays registered with the system, and keeps
        // waking the app, until it is removed, and only an open monitor can say whether there is one. One monitor of a
        // name at a time, for as long as the app runs.
        if monitor == nil { monitor = await CLMonitor(Self.name) }
        guard let monitor else { return }
        if listening == nil { listen(to: monitor) }
        let known = await monitor.record(for: Self.name) != nil
        if let place {
            guard registering || !known else { return }
            let centre = CLLocationCoordinate2D(latitude: place.latitude, longitude: place.longitude)
            await monitor.add(
                CLMonitor.CircularGeographicCondition(center: centre, radius: Double(place.radius)), identifier: Self.name)
            log.info("Watching home")
        } else if known {
            await monitor.remove(Self.name)
            log.info("Not watching home")
        }
    }

    /// Reads what the monitor says, for as long as the app lives: iOS holds an event for an app that is not
    /// reading, and tells it of the rest once it is.
    private func listen(to monitor: CLMonitor) {
        listening = Task { [weak self] in
            self?.log.info("Reading what the monitor says")
            do {
                for try await event in await monitor.events { self?.take(event) }
            } catch {
                self?.log.error("The monitor stopped")
            }
            self?.listening = nil
        }
    }

    private func take(_ event: CLMonitor.Event) {
        guard event.identifier == Self.name else { return }
        let side: Side
        switch event.state {
        case .satisfied: side = .inside
        case .unsatisfied: side = .outside
        default:
            // Unknown until it is told, or it cannot be told: not a reading.
            log.info("The monitor could not tell where the phone is yet")
            if event.accuracyLimited || event.authorizationDenied { refresh() }
            return
        }
        if side == .inside {
            log.info("The monitor says the phone is in home")
        } else {
            log.info("The monitor says the phone is out of home")
        }
        read(side, at: event.date)
    }

    /// The phone is on this side of home at this moment: news if it is not the side it was.
    private func read(_ side: Side, at date: Date) {
        if book.read(side, at: date) {
            save()
            flush()
        }
    }

    // ---- telling the server ----

    /// Sends the oldest report that waits. It is queued for the system's background session first, so there is never
    /// a moment with nothing durable queued unless it is there already, and then it is tried at once besides.
    ///
    /// A report the session holds stays with the server it was queued for; one that fails is sent again to the one
    /// in use now, and a try at once always goes to that.
    ///
    /// One at a time, and asked again when asked while one ran: the session answers late, and by then the report
    /// that was oldest may be done with, and the next must go, which nothing else would start.
    private func flush() {
        guard !submitting else {
            again = true
            return
        }
        submitting = true
        Task {
            repeat {
                again = false
                let queued = await reporter.queued()
                // The book as it is now, not as it was when asked.
                if let address = settings.reachable {
                    if let report = book.toQueue(given: queued) { reporter.send(report, to: address) }
                    if let report = book.next { attempt(report, address) }
                }
            } while again
            submitting = false
        }
    }

    /// Tries the first report at once, on a plain session: an app woken in the background has the system start its
    /// uploads when it pleases, which may be many minutes on, and an app opened has reports that waited to say.
    /// An answer ends the report and the queued upload with it; none leaves that upload, with its own retries.
    private func attempt(_ report: LocationReport, _ address: ServerAddress) {
        guard trying != report.id else { return }
        trying = report.id
        Task {
            let delivery = await reporter.attempt(report, to: address)
            trying = nil
            guard book.settle(report.id, delivery) else { return }
            save()
            await reporter.cancel(report.id)
            flush()
        }
    }

    private func sent(_ id: String, _ delivery: Delivery) {
        if delivery.finished {
            book.finish(id)
            save()
            flush()
        } else if let report = book.next, report.id == id, let address = settings.reachable {
            let delay = book.fail(id)
            save()
            reporter.send(report, to: address, after: delay)
        }
    }

    /// For the system's background task for the session: returns once what it started the app for is handled.
    func finishReports() async {
        await reporter.drained()
    }

    private func save() {
        defaults.set(try? JSONEncoder().encode(book), forKey: Self.bookKey)
        unsent = book.pending
    }

    private var asked: Bool {
        get { defaults.bool(forKey: Self.askedKey) }
        set { defaults.set(newValue, forKey: Self.askedKey) }
    }
}

/// Tells when the person answers iOS or changes the app's Location in Settings.
private final class AccessListener: NSObject, CLLocationManagerDelegate {
    var changed: () -> Void = {}

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor in self.changed() }
    }
}
