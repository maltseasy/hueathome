import XCTest

/// Home against the demo server.
final class HomeUITests: DemoTestCase {
    // ---- what shows ----

    @MainActor
    func testHomeShowsEachRoomWithItsLightsItsSensorAndTheLightsThatDoNotAnswer() {
        let app = DemoHome.launch()
        let summary = app.element(id: "home-summary").label
        XCTAssertNotNil(
            summary.range(
                of: #"^(\d+ of \d+ lights on|All \d+ lights on|1 light on|No lights on)$"#, options: .regularExpression),
            "Unexpected summary \"\(summary)\"")
        XCTAssertFalse(app.element(id: "connecting").exists)
        XCTAssertFalse(app.element(id: "offline-pill").exists)

        // A room is a tile of its own, and then a tile for each of its lights.
        XCTAssertTrue(app.tile("Office").exists)
        XCTAssertTrue(app.tile("Desk lamp").exists)
        XCTAssertTrue(app.tile("Ceiling").exists)

        // Further down: the Bedroom with its sensor, a room with one light, the light that is away.
        let sensor = app.text("Bedroom sensor, Someone there", beginsWith: true)
        app.reveal(sensor)
        XCTAssertTrue(sensor.exists)
        // The humidifier has a tile in its room, says what it is doing, and is no light: the room counts three.
        let humidifier = app.tile("Bedroom humidifier")
        app.reveal(humidifier)
        XCTAssertEqual(humidifier.label, "Bedroom humidifier, 44% · Auto to 50%")
        XCTAssertTrue(app.tile("Bedroom").label.contains("All 3 on"), app.tile("Bedroom").label)
        // A room with one light is that light: one tile, which carries the room's name and the light's.
        XCTAssertTrue(app.tile("Kitchen").waitForExistence(timeout: DemoHome.patience))
        XCTAssertFalse(app.tile("Pendant").exists)
        XCTAssertTrue(app.tile("Kitchen").label.contains("Pendant"))
        let landing = app.control("Landing")
        app.reveal(landing)
        XCTAssertTrue(app.text("Not answering").exists)
        XCTAssertTrue(landing.isHittable)
        XCTAssertFalse(app.text("Garage").exists, "An empty room has no block")
    }

    @MainActor
    func testAnAddressNothingAnswersAtSaysSoAndKeepsTrying() {
        let app = XCUIApplication()
        // Port 9 is the discard port: nothing serves HTTP there.
        app.launchArguments = ["-serverAddress", "http://localhost:9"]
        app.launch()
        XCTAssertTrue(app.text("Can't reach the server").waitForExistence(timeout: DemoHome.patience))
        XCTAssertFalse(app.element(id: "home-summary").exists)

        // A second tap back to the question, with the address still there to be mended, or gone back to.
        app.buttons["Use another server"].tap()
        XCTAssertFalse(app.textFields["Server address"].exists, "One tap went")
        app.buttons["Tap again to confirm"].tap()
        let field = app.textFields["Server address"]
        XCTAssertTrue(field.waitForExistence(timeout: DemoHome.patience))
        XCTAssertEqual(field.value as? String, "http://localhost:9")
        app.buttons["Back to localhost:9"].tap()
        XCTAssertTrue(app.text("Can't reach the server").waitForExistence(timeout: DemoHome.patience))
    }

    // ---- power ----

    @MainActor
    func testThePowerButtonOnATileTurnsItsLightOffAndOnAgain() {
        let app = DemoHome.launch()
        let power = app.power("Desk lamp")
        let before = power.spokenValue

        power.tap()
        power.waitForValue("flipped") { $0 != before }
        // Past the three seconds the app shows its own value: now it is the server's word.
        RunLoop.current.run(until: Date().addingTimeInterval(3.5))
        XCTAssertNotEqual(power.spokenValue, before, "The server did not take the change")

        power.tap()
        power.waitForValue("back as it was") { $0 == before }
    }

    @MainActor
    func testTheHumidifierSwitchesOnItsOwnAndItsRoomAndAllLightsLeaveItAlone() {
        let app = DemoHome.launch()
        let power = app.power("Bedroom humidifier")
        app.reveal(power)
        XCTAssertEqual(power.spokenValue, "On")

        power.tap()
        power.waitForValue("off") { $0 == "Off" }
        DemoHome.waitUntil("the humidifier off") { DemoHome.state(of: "Bedroom humidifier")?["on"] as? Bool == false }
        let tile = app.tile("Bedroom humidifier")
        XCTAssertEqual(tile.label, "Bedroom humidifier, Humidity 44%")

        // The room's button and All lights switch lights only: switching the room off and on leaves it off.
        let room = app.power("Bedroom")
        room.tap()
        room.waitForValue("off") { $0 == "Off" }
        room.tap()
        room.waitForValue("on") { $0 == "On" }
        XCTAssertEqual(power.spokenValue, "Off")

        power.tap()
        power.waitForValue("on again") { $0 == "On" }
        XCTAssertEqual(app.tile("Bedroom humidifier").label, "Bedroom humidifier, 44% · Auto to 50%")
    }

    @MainActor
    func testAllLightsOffSwitchesEveryLightOffAndOnAgain() {
        let app = DemoHome.launch()
        let all = app.power("All lights")
        if all.spokenValue == "Off" {
            all.tap()
            all.waitForValue("on") { $0 == "On" }
        }

        all.tap()
        let summary = app.element(id: "home-summary")
        let off = NSPredicate(format: "label == %@", "No lights on")
        wait(for: [expectation(for: off, evaluatedWith: summary)], timeout: DemoHome.patience)
        XCTAssertEqual(app.power("Desk lamp").spokenValue, "Off")

        // Leave the demo lit for whoever looks at it next.
        all.tap()
        all.waitForValue("on") { $0 == "On" }
        XCTAssertEqual(app.power("Desk lamp").spokenValue, "On")
    }

    // ---- dimming across a tile ----

    @MainActor
    func testDraggingAcrossATileDimsItAndATapOnItOpensIt() throws {
        let app = DemoHome.launch()
        let tile = app.tile("Desk lamp")
        app.reveal(tile)
        XCTAssertEqual(app.power("Desk lamp").spokenValue, "On")

        tile.drag(from: CGVector(dx: 0.15, dy: 0.7), to: CGVector(dx: 0.95, dy: 0.7))
        tile.waitForValue("bright") { ($0.percent ?? 0) >= 95 }

        tile.drag(from: CGVector(dx: 0.9, dy: 0.7), to: CGVector(dx: 0.4, dy: 0.7))
        tile.waitForValue("about half") { (35...65).contains($0.percent ?? 0) }

        // Still there once the app stops showing its own value: the server took it.
        RunLoop.current.run(until: Date().addingTimeInterval(3.5))
        XCTAssertTrue((35...65).contains(try XCTUnwrap(tile.spokenValue.percent)), "Now \(tile.spokenValue)")
        XCTAssertEqual(app.element(id: "close-sheet").exists, false, "A drag opened the tile")

        // Back to where the demo starts it.
        tile.drag(from: CGVector(dx: 0.4, dy: 0.7), to: CGVector(dx: 0.7, dy: 0.7))
        tile.waitForValue("high") { ($0.percent ?? 0) >= 70 }

        tile.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.7)).tap()
        XCTAssertTrue(app.element(id: "close-sheet").waitForExistence(timeout: DemoHome.patience), "A tap did not open it")
        app.closeSheet()
    }

    @MainActor
    func testASwipeUpThatStartsOnATileScrollsThePageAndChangesNothing() {
        let app = DemoHome.launch()
        let tile = app.tile("Desk lamp")
        XCTAssertTrue(tile.waitForExistence(timeout: DemoHome.patience))
        let before = tile.spokenValue
        let top = tile.frame.minY

        let start = tile.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        start.press(
            forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 4, dy: -220)), withVelocity: .slow,
            thenHoldForDuration: 0.2)

        XCTAssertTrue(!tile.exists || tile.frame.minY < top - 100, "The page did not scroll")
        XCTAssertFalse(app.element(id: "close-sheet").exists, "A scroll opened the tile")
        if !tile.exists || !tile.isHittable { app.swipeDown() }
        XCTAssertTrue(tile.waitForExistence(timeout: DemoHome.patience))
        XCTAssertEqual(tile.spokenValue, before, "A scroll changed the brightness")
    }
}
