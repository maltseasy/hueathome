import XCTest

/// The app in the simulator against the demo server (`npm run demo`, port 8788, or the port in DEMO_PORT,
/// which `xcodebuild` passes on as `TEST_RUNNER_DEMO_PORT=<port>`), which never touches real lights. These
/// tests are skipped when the demo server is not running.
///
/// The demo's rooms, in the order the server has them: Office (Ceiling, Desk lamp, Shelf strip and the
/// Floor lamp with its parts), Bedroom (Bedside left, Bedside right, Reading light, a sensor with a
/// presence rule, and the Bedroom humidifier, on in Auto at 50 % with 3 mist), Kitchen (Pendant), Hallway
/// (Hallway, Landing, which does not answer, and the Hall door, a contact that stands open and has no rule) and
/// an empty Garage; and one automation, "Bedroom off at night". Home shows each room as one tile; what is in it has its tile in the room's panel (`openRoom`). The
/// tests leave it as they found it.
enum DemoHome {
    static let port = UInt16(ProcessInfo.processInfo.environment["DEMO_PORT"] ?? "") ?? 8788
    static let address = "http://localhost:\(port)"

    /// How long to wait for something that needs the server to answer.
    static let patience: TimeInterval = 10

    /// Whether something is listening where the demo server runs. A plain socket: `setUp` cannot
    /// wait for an answer, and a refused connection says no at once.
    static var isRunning: Bool {
        let descriptor = socket(AF_INET, SOCK_STREAM, 0)
        guard descriptor >= 0 else { return false }
        defer { close(descriptor) }
        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = port.bigEndian
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        return withUnsafePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(descriptor, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) == 0
            }
        }
    }

    /// The app, started on the demo home and showing it.
    @MainActor
    static func launch(file: StaticString = #filePath, line: UInt = #line) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-serverAddress", address]
        app.launch()
        XCTAssertTrue(
            app.element(id: "home-summary").waitForExistence(timeout: patience), "The home never appeared", file: file,
            line: line)
        return app
    }
}

/// A test against the demo: skipped while it is not running, and afterwards the demo is put back as the
/// test found it, also when it failed half way.
class DemoTestCase: XCTestCase {
    private var before: DemoHome.Saved?

    override func setUpWithError() throws {
        continueAfterFailure = false
        try XCTSkipUnless(DemoHome.isRunning, "Start the demo server first: npm run demo")
        before = DemoHome.saved()
    }

    override func tearDown() {
        if let before { DemoHome.putBack(before) }
        super.tearDown()
    }
}

extension XCUIElement {
    /// What the element says its value is, such as "On" or "70%".
    var spokenValue: String { value as? String ?? "" }

    /// Waits until the element's value is what a change should lead to.
    @MainActor
    func waitForValue(
        _ what: String, timeout: TimeInterval = DemoHome.patience, file: StaticString = #filePath, line: UInt = #line,
        _ matches: (String) -> Bool
    ) {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if exists, matches(spokenValue) { return }
            RunLoop.current.run(until: Date().addingTimeInterval(0.1))
        }
        XCTFail("\(label) never became \(what); it says \"\(spokenValue)\"", file: file, line: line)
    }

    /// Waits until the element's label says what a change should lead to.
    @MainActor
    func waitForLabel(
        _ what: String, timeout: TimeInterval = DemoHome.patience, file: StaticString = #filePath, line: UInt = #line,
        _ matches: (String) -> Bool
    ) {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if exists, matches(label) { return }
            RunLoop.current.run(until: Date().addingTimeInterval(0.1))
        }
        XCTFail("\(identifier) never said \(what); it says \"\(label)\"", file: file, line: line)
    }

    /// Drags from one point of the element to another, both given as shares of its size. A finger that
    /// `rests` first is one the colour field takes in any direction.
    @MainActor
    func drag(from start: CGVector, to end: CGVector, rests: Bool = false) {
        coordinate(withNormalizedOffset: start).press(
            forDuration: rests ? 0.4 : 0.05, thenDragTo: coordinate(withNormalizedOffset: end), withVelocity: .slow,
            thenHoldForDuration: 0.1)
    }
}

extension XCUIApplication {
    /// An element by its accessibility identifier, whatever kind it is.
    @MainActor
    func element(id: String) -> XCUIElement {
        descendants(matching: .any).matching(identifier: id).firstMatch
    }

    /// A control by its spoken name, whatever kind of element it is.
    @MainActor
    func control(_ label: String) -> XCUIElement {
        descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    /// Something that says this, whatever kind of element it is; or starts with it.
    @MainActor
    func text(_ label: String, beginsWith: Bool = false) -> XCUIElement {
        guard beginsWith else { return control(label) }
        return descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", label)).firstMatch
    }

    /// A tile on Home or in a room's panel by the name it carries: its label is "Desk lamp, Hue color lamp · LCT015".
    /// Never a line of news on Home, which says the same of a sensor or a humidifier and stays under an open panel.
    @MainActor
    func tile(_ name: String) -> XCUIElement {
        descendants(matching: .any)
            .matching(NSPredicate(format: "label BEGINSWITH %@ AND NOT identifier BEGINSWITH 'news-'", "\(name), ")).firstMatch
    }

    /// A room's line of news on Home, for a sensor or a humidifier in it.
    @MainActor
    func news(_ name: String) -> XCUIElement { element(id: "news-\(name)") }

    /// Opens a room from its tile on Home: its lights, sensors and humidifiers have their tiles in its panel.
    @MainActor
    func openRoom(_ name: String, file: StaticString = #filePath, line: UInt = #line) {
        let room = tile(name)
        reveal(room, file: file, line: line)
        room.tap()
        XCTAssertTrue(text("In this room").waitForExistence(timeout: DemoHome.patience), "\(name) did not open", file: file, line: line)
    }

    /// The round power button of a tile, the sheet or a part.
    @MainActor
    func power(_ name: String) -> XCUIElement { element(id: "power-\(name)") }

    /// One of the three tabs.
    @MainActor
    func openTab(_ name: String) {
        element(id: "tab-\(name)").tap()
    }

    /// Scrolls the page until the element can be touched, clear of the tab bar under the page: a tile that
    /// has not been drawn yet does not exist until it is scrolled near, and one whose middle is under the bar
    /// would be tapped through to the bar.
    @MainActor
    func reveal(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        _ = element.waitForExistence(timeout: 2)
        let bar = self.element(id: "tab-Home")
        var tries = 0
        var last = CGRect.null
        while tries < 16 {
            let clear = element.exists && element.isHittable && !(bar.exists && element.frame.maxY > bar.frame.minY)
            if clear { break }
            // A third of the screen, held at its end so nothing coasts: a swipe can carry the element past.
            coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.7)).press(
                forDuration: 0.05, thenDragTo: coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35)),
                withVelocity: .slow, thenHoldForDuration: 0.1)
            // The page keeps moving after the swipe; a touch on a moving page is meant to stop it, not to act.
            RunLoop.current.run(until: Date().addingTimeInterval(0.8))
            tries += 1
            // The end of the page: there is no more to scroll, so this is as clear as it gets.
            if element.exists, element.frame == last, element.isHittable { break }
            last = element.exists ? element.frame : .null
        }
        XCTAssertTrue(element.exists, "\(element) never appeared", file: file, line: line)
    }

    /// Closes the sheet over the page.
    @MainActor
    func closeSheet(file: StaticString = #filePath, line: UInt = #line) {
        let close = element(id: "close-sheet")
        XCTAssertTrue(close.waitForExistence(timeout: DemoHome.patience), "No sheet to close", file: file, line: line)
        close.tap()
        XCTAssertTrue(close.waitForNonExistence(timeout: DemoHome.patience), "The sheet stayed", file: file, line: line)
    }
}

extension String {
    /// "70%" as 70.
    var percent: Int? { Int(trimmingCharacters(in: CharacterSet(charactersIn: "% "))) }

    /// "Hue 60°, saturation 80%" as 60.
    var hue: Int? {
        guard let match = firstMatch(of: /Hue (\d+)/) else { return nil }
        return Int(match.1)
    }

    /// "Hue 60°, saturation 80%" as 80.
    var saturation: Int? {
        guard let match = firstMatch(of: /saturation (\d+)/) else { return nil }
        return Int(match.1)
    }

    /// "2,700 K" as 2700, however the device groups thousands.
    var kelvin: Int? {
        guard let match = firstMatch(of: /([\d.,\u{a0}\u{202f} ]+) K/) else { return nil }
        return Int(match.1.filter(\.isWholeNumber))
    }
}

extension DemoHome {
    /// The server's own word on what the home is, read straight from the demo: what a screen shows can
    /// only be what it was told, and these tests ask whether the server was told right.
    static func state() throws -> [String: Any] {
        let data = try Data(contentsOf: URL(string: "\(address)/api/v1/state")!)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    /// A device by its name, or nil when there is none (or the demo does not answer).
    static func device(_ name: String) -> [String: Any]? {
        let all = (try? state())?["devices"] as? [[String: Any]]
        return all?.first { $0["name"] as? String == name }
    }

    /// A device's state as the server holds it.
    static func state(of name: String) -> [String: Any]? { device(name)?["state"] as? [String: Any] }

    /// The demo's automations, as the server has them.
    static func automations() -> [[String: Any]] { (try? state())?["automations"] as? [[String: Any]] ?? [] }

    /// The demo's humidifier, by its name.
    static let humidifier = "Bedroom humidifier"

    /// Puts the humidifier back as the demo starts it, whatever a test did to it. One mode at a time, as
    /// Dreo takes them: a mist only in Manual, and a target for Sleep and one for Auto, each in its mode.
    static func restoreHumidifier() {
        guard let id = device(humidifier)?["id"] as? String else { return }
        let steps: [[String: Any]] = [
            ["mode": "manual", "mist": 3], ["mode": "sleep", "targetHumidity": 45],
            ["on": true, "mode": "auto", "targetHumidity": 50],
        ]
        for set in steps { send("POST", "actions", ["actions": [["device": id, "set": set]]]) }
    }

    /// Asks the demo straight, and waits for its answer.
    static func send(_ method: String, _ path: String, _ body: [String: Any]? = nil) {
        var request = URLRequest(url: URL(string: "\(address)/api/v1/\(path)")!)
        request.httpMethod = method
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        let done = DispatchSemaphore(value: 0)
        URLSession.shared.dataTask(with: request) { _, _, _ in done.signal() }.resume()
        done.wait()
    }

    /// What a test can change and must put back: what each device is set to, and which rooms and
    /// automations there are.
    struct Saved {
        var devices: [String: [String: Any]]
        var rooms: Set<String>
        var automations: Set<String>
    }

    /// What a person sets on a light or a part, or on the humidifier.
    private static let settable = ["on", "brightness", "kelvin", "color", "segments", "speed", "mode", "targetHumidity", "mist"]

    static func saved() -> Saved {
        let all = (try? state()) ?? [:]
        var devices: [String: [String: Any]] = [:]
        for device in all["devices"] as? [[String: Any]] ?? [] {
            guard let id = device["id"] as? String, let state = device["state"] as? [String: Any] else { continue }
            devices[id] = state.filter { settable.contains($0.key) }
        }
        func ids(_ key: String) -> Set<String> {
            Set((all[key] as? [[String: Any]] ?? []).compactMap { $0["id"] as? String })
        }
        return Saved(devices: devices, rooms: ids("groups"), automations: ids("automations"))
    }

    /// Sets back each device a test changed (its power, brightness, and its white or its colour, which
    /// also makes a ring one colour again), and takes away a room or an automation it left. What goes
    /// off goes first: a lamp lights only two of its parts at once.
    static func putBack(_ before: Saved) {
        let now = saved()
        var offs: [[String: Any]] = []
        var ons: [[String: Any]] = []
        for (id, was) in before.devices where !NSDictionary(dictionary: was).isEqual(to: now.devices[id] ?? [:]) {
            if was["mode"] != nil {
                restoreHumidifier()
                continue
            }
            var set: [String: Any] = [:]
            for key in ["on", "brightness", "speed"] { if let value = was[key], !(value is NSNull) { set[key] = value } }
            if let kelvin = was["kelvin"] as? Int {
                set["kelvin"] = kelvin
            } else if let color = was["color"] as? String {
                set["color"] = color
            }
            let action: [String: Any] = ["device": id, "set": set]
            if set["on"] as? Bool == false { offs.append(action) } else { ons.append(action) }
        }
        for actions in [offs, ons] where !actions.isEmpty { send("POST", "actions", ["actions": actions]) }
        for id in now.rooms.subtracting(before.rooms) { send("DELETE", "groups/\(id)") }
        for id in now.automations.subtracting(before.automations) { send("DELETE", "automations/\(id)") }
    }

    /// A room by its name, or nil when there is none.
    static func room(_ name: String) -> [String: Any]? {
        let all = (try? state())?["groups"] as? [[String: Any]]
        return all?.first { $0["name"] as? String == name }
    }

    /// The names of the devices a room holds, sorted; nil when there is no such room.
    static func members(of room: String) -> [String]? {
        guard let ids = Self.room(room)?["deviceIds"] as? [String],
            let all = (try? state())?["devices"] as? [[String: Any]]
        else { return nil }
        return ids.compactMap { id in all.first { $0["id"] as? String == id }?["name"] as? String }.sorted()
    }

    /// Waits until the server says so: a change goes through the app, the queue and the network.
    @MainActor
    static func waitUntil(
        _ what: String, timeout: TimeInterval = patience, file: StaticString = #filePath, line: UInt = #line,
        _ holds: () throws -> Bool
    ) {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if (try? holds()) == true { return }
            RunLoop.current.run(until: Date().addingTimeInterval(0.15))
        }
        XCTFail("The server never said \(what)", file: file, line: line)
    }
}
