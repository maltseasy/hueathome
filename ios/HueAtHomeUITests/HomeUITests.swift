import XCTest

/// Home against the demo server.
final class HomeUITests: DemoTestCase {
    // ---- what shows ----

    @MainActor
    func testHomeShowsEachRoomAsOneTileWithItsNewsAndItsLightsAreInItsPanel() {
        let app = DemoHome.launch()
        // The whole home is one tile like a room's, above the rooms, where a line and a button were.
        let whole = app.element(id: "home-summary")
        XCTAssertNotNil(
            whole.label.range(
                of: #"^Whole home, (\d+ of \d+ on|All \d+ on|On|Off)( · \d+ unreachable)?( · Off at .+)?$"#,
                options: .regularExpression),
            "Unexpected whole home \"\(whole.label)\"")
        XCTAssertLessThan(whole.frame.minY, app.tile("Office").frame.minY, "The whole home comes before the rooms")
        XCTAssertFalse(app.buttons["All off"].exists || app.buttons["All on"].exists, "The button went with the line")
        XCTAssertFalse(app.element(id: "connecting").exists)
        XCTAssertFalse(app.element(id: "offline-pill").exists)

        // A room is one tile: its lights have none on Home.
        XCTAssertTrue(app.tile("Office").exists)
        XCTAssertFalse(app.tile("Desk lamp").exists)
        XCTAssertFalse(app.tile("Ceiling").exists)

        // Further down: the Bedroom with a line for its sensor and one for its humidifier, which is no light: the
        // room counts three.
        let sensor = app.news("Bedroom sensor")
        app.reveal(sensor)
        XCTAssertTrue(sensor.label.hasPrefix("Bedroom sensor, Someone there"), sensor.label)
        let humidifier = app.news("Bedroom humidifier")
        app.reveal(humidifier)
        XCTAssertEqual(humidifier.label, "Bedroom humidifier, 44% · Auto to 50%")
        XCTAssertTrue(app.tile("Bedroom").label.contains("All 3 on"), app.tile("Bedroom").label)
        XCTAssertFalse(app.tile("Reading light").exists)
        // A room that is one light carries the room's name and the light's.
        XCTAssertTrue(app.tile("Kitchen").waitForExistence(timeout: DemoHome.patience))
        XCTAssertFalse(app.tile("Pendant").exists)
        XCTAssertTrue(app.tile("Kitchen").label.contains("Pendant"))
        // A light that does not answer is counted on its room's tile, and named nowhere on Home.
        let hallway = app.tile("Hallway")
        app.reveal(hallway)
        XCTAssertTrue(hallway.label.contains("1 unreachable"), hallway.label)
        XCTAssertFalse(app.control("Landing").exists)
        XCTAssertFalse(app.text("Garage").exists, "An empty room has no block")

        // A line of news opens its room, not the sensor: there each thing has its tile.
        app.reveal(sensor)
        sensor.tap()
        XCTAssertTrue(app.text("In this room").waitForExistence(timeout: DemoHome.patience))
        app.reveal(app.tile("Reading light"))
        app.closeSheet()

        // The light that does not answer keeps its tile there, greyed: it opens, and switches nothing.
        app.openRoom("Hallway")
        let landing = app.tile("Landing")
        app.reveal(landing)
        XCTAssertEqual(landing.label, "Landing, Unreachable")
        XCTAssertFalse(app.power("Landing").isEnabled)
        landing.tap()
        XCTAssertTrue(app.text("Unreachable").waitForExistence(timeout: DemoHome.patience), "Its panel did not open")
        // And back to its room.
        app.element(id: "sheet-back").tap()
        XCTAssertTrue(app.text("In this room").waitForExistence(timeout: DemoHome.patience))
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
        app.openRoom("Office")
        let power = app.power("Desk lamp")
        app.reveal(power)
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
        app.openRoom("Bedroom")
        let power = app.power("Bedroom humidifier")
        app.reveal(power)
        XCTAssertEqual(power.spokenValue, "On")

        power.tap()
        power.waitForValue("off") { $0 == "Off" }
        DemoHome.waitUntil("the humidifier off") { DemoHome.state(of: "Bedroom humidifier")?["on"] as? Bool == false }
        XCTAssertEqual(app.tile("Bedroom humidifier").label, "Bedroom humidifier, Humidity 44%")
        app.closeSheet()

        // The room's button and the whole home's switch lights only: switching the room off and on leaves it off, as
        // its line under the room says.
        let room = app.power("Bedroom")
        app.reveal(room)
        room.tap()
        room.waitForValue("off") { $0 == "Off" }
        room.tap()
        room.waitForValue("on") { $0 == "On" }
        XCTAssertEqual(app.news("Bedroom humidifier").label, "Bedroom humidifier, Humidity 44%")

        app.openRoom("Bedroom")
        app.reveal(power)
        XCTAssertEqual(power.spokenValue, "Off")
        power.tap()
        power.waitForValue("on again") { $0 == "On" }
        XCTAssertEqual(app.tile("Bedroom humidifier").label, "Bedroom humidifier, 44% · Auto to 50%")
    }

    @MainActor
    func testTheWholeHomesButtonSwitchesEveryLightOffAndOnAgain() {
        let app = DemoHome.launch()
        let all = app.power("Whole home")
        if all.spokenValue == "Off" {
            all.tap()
            all.waitForValue("on") { $0 == "On" }
        }

        all.tap()
        let whole = app.element(id: "home-summary")
        whole.waitForLabel("off") { $0.hasPrefix("Whole home, Off") }
        XCTAssertEqual(whole.spokenValue, "Off")
        XCTAssertEqual(app.power("Office").spokenValue, "Off")

        // Leave the demo lit for whoever looks at it next.
        all.tap()
        all.waitForValue("on") { $0 == "On" }
        XCTAssertEqual(app.power("Office").spokenValue, "On")
        XCTAssertFalse(whole.label.hasPrefix("Whole home, Off"), whole.label)
    }

    // ---- dimming across a tile ----

    @MainActor
    func testDraggingAcrossATileDimsItAndATapOnItOpensIt() throws {
        let app = DemoHome.launch()
        let tile = app.tile("Office")
        app.reveal(tile)
        XCTAssertEqual(app.power("Office").spokenValue, "On")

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
        let tile = app.tile("Office")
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
