import XCTest

/// The app in the simulator against the demo server (`npm run demo`, port 8788), which never
/// touches real lights. These tests are skipped when the demo server is not running.
enum DemoHome {
    static let address = "http://localhost:8788"
    private static let port: UInt16 = 8788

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

    /// Takes the scenes of one name out of the demo home, through its API. A test that saves a
    /// scene calls this before and after, so the demo server looks the same however often the
    /// tests run against it: left alone, the chips would push "Save scene" off the screen.
    static func removeScenes(named name: String) async throws {
        struct Scenes: Decodable {
            struct Scene: Decodable {
                let id: String
                let name: String
            }
            let scenes: [Scene]
        }
        let scenes = try XCTUnwrap(URL(string: "\(address)/api/v1/scenes"))
        let (listed, _) = try await URLSession.shared.data(from: scenes)
        for scene in try JSONDecoder().decode(Scenes.self, from: listed).scenes where scene.name == name {
            var request = URLRequest(url: scenes.appending(path: scene.id))
            request.httpMethod = "DELETE"
            _ = try await URLSession.shared.data(for: request)
        }
    }

    /// The app, started on the demo home and showing it.
    @MainActor
    static func launch(file: StaticString = #filePath, line: UInt = #line) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-serverAddress", address]
        app.launch()
        XCTAssertTrue(
            app.staticTexts["home-summary"].waitForExistence(timeout: patience), "The home never appeared", file: file,
            line: line)
        return app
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

    /// Drags from one point of the element to another, both given as shares of its size.
    @MainActor
    func drag(from start: CGVector, to end: CGVector) {
        coordinate(withNormalizedOffset: start).press(
            forDuration: 0.05, thenDragTo: coordinate(withNormalizedOffset: end), withVelocity: .slow,
            thenHoldForDuration: 0.1)
    }
}
