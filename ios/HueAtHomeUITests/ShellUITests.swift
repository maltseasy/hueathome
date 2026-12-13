import XCTest

/// Finding the server, and leaving it, against the demo server.
final class ShellUITests: DemoTestCase {
    @MainActor
    func testANewInstallAsksWhereTheServerIsAndKeepsOnlyAnAddressThatAnswers() {
        let app = XCUIApplication()
        // An empty address is no address: the app starts as it does the first time.
        app.launchArguments = ["-serverAddress", ""]
        app.launch()

        let field = app.textFields["Server address"]
        XCTAssertTrue(field.waitForExistence(timeout: DemoHome.patience))
        field.tap()
        // Nothing listens on the first two digits of the demo's port.
        let port = String(DemoHome.port)
        field.typeText("localhost:\(port.prefix(2))")
        app.buttons["Connect"].tap()
        let problem = app.staticTexts[
            "No answer from http://localhost:\(port.prefix(2)). Check that Tailscale is on and the server is running."]
        XCTAssertTrue(problem.waitForExistence(timeout: DemoHome.patience))
        XCTAssertFalse(app.element(id: "home-summary").exists)

        // The field kept what was typed and the keyboard: the other digits make the demo's port.
        field.typeText(String(port.dropFirst(2)))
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

        // The server left is not forgotten: it is one tap back.
        app.element(id: "back-to-server").tap()
        XCTAssertTrue(app.element(id: "home-summary").waitForExistence(timeout: DemoHome.patience))
    }
}
