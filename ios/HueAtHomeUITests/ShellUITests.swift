import XCTest

/// Finding the server, and leaving it, against the demo server.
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
        XCTAssertFalse(app.element(id: "home-summary").exists)

        // The field kept what was typed and the keyboard: two more digits make the demo's port.
        field.typeText("88")
        app.buttons["Connect"].tap()
        XCTAssertTrue(app.element(id: "home-summary").waitForExistence(timeout: DemoHome.patience))
    }

    @MainActor
    func testUseAnotherServerNeedsASecondTapAndThenGoesBackToTheQuestion() {
        let app = DemoHome.launch()
        app.openTab("Settings")
        let forget = app.element(id: "forget-server")
        app.reveal(forget)
        forget.tap()
        XCTAssertEqual(forget.label, "Tap again to confirm")
        XCTAssertFalse(app.textFields["Server address"].exists, "One tap went")

        forget.tap()
        XCTAssertTrue(app.textFields["Server address"].waitForExistence(timeout: DemoHome.patience))
        XCTAssertFalse(app.element(id: "home-summary").exists)
    }
}
