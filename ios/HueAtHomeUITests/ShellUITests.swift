import XCTest

/// Finding the server, Settings and the page inside the app, against the demo server.
final class ShellUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
        try XCTSkipUnless(DemoHome.isRunning, "Start the demo server first: npm run demo")
    }

    @MainActor
    func testANewInstallAsksWhereTheServerIsAndKeepsOnlyAnAddressThatAnswers() {
        let app = XCUIApplication()
        // An empty address is no address: the app starts as it does the first time.
        app.launchArguments = ["-serverAddress", ""]
        app.launch()

        let field = app.textFields["Server address"]
        XCTAssertTrue(field.waitForExistence(timeout: DemoHome.patience))
        field.tap()
        // Nothing listens on port 87.
        field.typeText("localhost:87")
        app.buttons["Connect"].tap()
        let problem = app.staticTexts[
            "No answer from http://localhost:87. Check that Tailscale is on and the server is running."]
        XCTAssertTrue(problem.waitForExistence(timeout: DemoHome.patience))
        XCTAssertFalse(app.staticTexts["home-summary"].exists)

        // The field kept what was typed and the keyboard: two more digits make the demo's port.
        field.typeText("88")
        app.buttons["Connect"].tap()
        XCTAssertTrue(app.staticTexts["home-summary"].waitForExistence(timeout: DemoHome.patience))
    }

    @MainActor
    func testSettingsShowsTheServerAndOpensItsPageInsideTheApp() {
        let app = DemoHome.launch()
        app.buttons["Settings"].tap()
        XCTAssertTrue(app.staticTexts[DemoHome.address].waitForExistence(timeout: DemoHome.patience))
        XCTAssertTrue(app.staticTexts["Connected"].exists)

        app.buttons["Automations"].tap()
        // The page's own content, served over plain HTTP and opened on its Automations screen.
        XCTAssertTrue(app.webViews.buttons["New automation"].waitForExistence(timeout: DemoHome.patience))
        app.tapDone()

        app.buttons["Rooms, lights and bridges"].tap()
        XCTAssertTrue(app.webViews.staticTexts["Rooms and zones"].waitForExistence(timeout: DemoHome.patience))
        app.tapDone()

        app.tapDone()
        XCTAssertTrue(app.buttons["All off"].waitForExistence(timeout: DemoHome.patience))
        XCTAssertTrue(app.buttons["All off"].isHittable)
    }

    @MainActor
    func testUseAnotherServerGoesBackToTheQuestion() {
        let app = DemoHome.launch()
        app.buttons["Settings"].tap()
        app.buttons["Use another server…"].tap()
        app.buttons["Use another server"].tap()
        XCTAssertTrue(app.textFields["Server address"].waitForExistence(timeout: DemoHome.patience))
        XCTAssertFalse(app.staticTexts["home-summary"].exists)
    }
}

extension XCUIApplication {
    /// Taps the "Done" on top: a screen under a cover keeps its own in the tree.
    @MainActor
    func tapDone(file: StaticString = #filePath, line: UInt = #line) {
        let deadline = Date().addingTimeInterval(DemoHome.patience)
        while Date() < deadline {
            let all = buttons.matching(identifier: "Done").allElementsBoundByIndex
            if let top = all.last(where: { $0.isHittable }) {
                top.tap()
                return
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        }
        XCTFail("No Done button to tap", file: file, line: line)
    }
}
