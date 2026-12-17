import XCTest

/// The scenes of a room, against the demo server: show one and stop it, build one with the demo's stand-in
/// writer, set a light by hand, save and delete it. The demo has "Sunset" in the Office, which moves, and
/// "Evening" for the whole home. Whatever a test saves it deletes, and it stops what it plays.
final class ScenesUITests: DemoTestCase {
    private var scenesBefore: Set<String> = []

    override func setUpWithError() throws {
        try super.setUpWithError()
        scenesBefore = Set(DemoHome.scenes().compactMap { $0["id"] as? String })
    }

    override func tearDown() {
        for scene in DemoHome.scenes() {
            guard let id = scene["id"] as? String else { continue }
            if scenesBefore.contains(id) {
                if scene["playing"] as? Bool == true { DemoHome.send("POST", "scenes/\(id)/stop") }
            } else {
                DemoHome.send("DELETE", "scenes/\(id)")
            }
        }
        super.tearDown()
    }

    @MainActor
    func testASceneIsShownOnTheLightsAndStoppedWhileItsColoursMove() {
        let app = DemoHome.launch()
        app.openRoom("Office")
        let play = app.element(id: "scene-play-Sunset")
        app.reveal(play)
        XCTAssertEqual(play.label, "Sunset: show on the lights")
        // Its tile says what it is, and nothing has made it move yet.
        XCTAssertTrue(app.element(id: "scene-Sunset").label.hasSuffix("Moves · A slow sunset"), app.element(id: "scene-Sunset").label)
        XCTAssertEqual(DemoHome.scene("Sunset")?["playing"] as? Bool, false)

        play.tap()
        DemoHome.waitUntil("Sunset moves") { DemoHome.scene("Sunset")?["playing"] as? Bool == true }
        play.waitForLabel("Stop") { $0 == "Sunset: stop" }
        XCTAssertEqual(play.spokenValue, "Moving")

        play.tap()
        DemoHome.waitUntil("Sunset stands still") { DemoHome.scene("Sunset")?["playing"] as? Bool == false }
        play.waitForLabel("Show") { $0 == "Sunset: show on the lights" }
    }

    @MainActor
    func testASceneIsWrittenSetByHandSavedAndDeleted() {
        let app = DemoHome.launch()
        app.openRoom("Office")
        let new = app.element(id: "new-scene")
        app.reveal(new)
        new.tap()
        // A new scene has its name field open at the title from the start.
        let name = app.textFields["Name"]
        XCTAssertTrue(name.waitForExistence(timeout: DemoHome.patience), "The builder did not open")

        // Nothing can be saved yet.
        XCTAssertFalse(app.element(id: "scene-save").isEnabled)
        let about = app.element(id: "scene-about")
        about.tap()
        about.typeText("Warm and low")
        // Return in the name is what puts the keyboard away, and the field closes: the name is the title now.
        name.tap()
        name.typeText("Test dusk\n")
        XCTAssertTrue(app.text("Test dusk").waitForExistence(timeout: DemoHome.patience), "The title did not take the name")
        XCTAssertTrue(name.waitForNonExistence(timeout: DemoHome.patience))
        app.element(id: "scene-write").tap()

        // The stand-in writer gives every light of the room a look.
        let ceiling = app.element(id: "look-Ceiling")
        app.reveal(ceiling)
        waitForLabel(of: ceiling, in: app, "a look") { !$0.hasSuffix("Left as it is") }

        // Tapping a light opens it to set by hand: off, then left as it is, then lit again.
        ceiling.tap()
        XCTAssertTrue(app.element(id: "scene-place").waitForExistence(timeout: DemoHome.patience))
        app.buttons["Off"].tap()
        waitForLabel(of: ceiling, in: app, "off") { $0.hasSuffix("Off") }
        app.buttons["Left as it is"].tap()
        waitForLabel(of: ceiling, in: app, "left as it is") { $0.hasSuffix("Left as it is") }
        app.buttons["Lit"].tap()
        waitForLabel(of: ceiling, in: app, "lit again") { !$0.hasSuffix("Left as it is") && !$0.hasSuffix("Off") }
        bringBack(ceiling, in: app)
        ceiling.tap()

        // Saved, it is a scene of the Office and the way back is the room.
        app.reveal(app.element(id: "scene-save"))
        app.element(id: "scene-save").tap()
        DemoHome.waitUntil("the scene is saved") { DemoHome.scene("Test dusk") != nil }
        XCTAssertEqual(DemoHome.scene("Test dusk")?["group"] as? String, DemoHome.room("Office")?["id"] as? String)
        let tile = app.element(id: "scene-Test dusk")
        XCTAssertTrue(tile.waitForExistence(timeout: DemoHome.patience), "It did not go back to the room")

        // A tap on its tile opens it again, and Delete asks once more.
        tile.tap()
        let delete = app.element(id: "scene-delete")
        app.reveal(delete)
        delete.tap()
        XCTAssertNotNil(DemoHome.scene("Test dusk"), "One tap deleted it")
        delete.tap()
        DemoHome.waitUntil("the scene is gone") { DemoHome.scene("Test dusk") == nil }
        XCTAssertTrue(app.element(id: "new-scene").waitForExistence(timeout: DemoHome.patience), "It did not go back to the room")
    }

    /// One step back up the panel. The panel scrolls to the light that was tapped, and a tile that is far off is
    /// not drawn at all, so it does not exist until it is scrolled near again.
    @MainActor
    private func scrollBack(_ app: XCUIApplication) {
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35)).press(
            forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.7)),
            withVelocity: .slow, thenHoldForDuration: 0.1)
        RunLoop.current.run(until: Date().addingTimeInterval(0.8))
    }

    /// Scrolls back up until the tile is there to be tapped.
    @MainActor
    private func bringBack(_ element: XCUIElement, in app: XCUIApplication) {
        var tries = 0
        while tries < 8, !(element.exists && element.isHittable) {
            scrollBack(app)
            tries += 1
        }
    }

    /// Waits until a tile says what a tap should lead to.
    @MainActor
    private func waitForLabel(
        of element: XCUIElement, in app: XCUIApplication, _ what: String, file: StaticString = #filePath,
        line: UInt = #line, _ matches: (String) -> Bool
    ) {
        let deadline = Date().addingTimeInterval(DemoHome.patience)
        var last = ""
        var scrolled = 0
        while Date() < deadline {
            if element.exists {
                last = element.label
                if matches(last) { return }
            } else if scrolled < 8 {
                scrolled += 1
                scrollBack(app)
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.1))
        }
        XCTFail("\(element.identifier) never said \(what); it says \"\(last)\"", file: file, line: line)
    }

    @MainActor
    func testTheWriterIsALineOfSettingsThatSaysWhatItDoes() {
        let app = DemoHome.launch()
        app.openTab("Settings")
        let writer = app.element(id: "integration-claude")
        XCTAssertTrue(writer.waitForExistence(timeout: DemoHome.patience), "Claude is not among the connections")
        // It has no devices, and says what it does where the others say how many they have.
        XCTAssertTrue(app.text("Writes scenes", beginsWith: true).exists)
    }
}

extension DemoHome {
    /// The demo's scenes, as the server has them.
    static func scenes() -> [[String: Any]] { (try? state())?["scenes"] as? [[String: Any]] ?? [] }

    /// A scene by its name, or nil when there is none.
    static func scene(_ name: String) -> [String: Any]? { scenes().first { $0["name"] as? String == name } }
}
