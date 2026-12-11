import XCTest

/// The Settings tab against the demo server: what each bridge is doing, the rooms, and this phone.
final class SettingsUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
        try XCTSkipUnless(DemoHome.isRunning, "Start the demo server first: npm run demo")
    }

    @MainActor
    func testSettingsShowsWhatEachDriverIsDoingAndWhatItCanDoNow() {
        let app = DemoHome.launch()
        app.openTab("Settings")
        XCTAssertTrue(app.text("Philips Hue").waitForExistence(timeout: DemoHome.patience))
        XCTAssertTrue(app.text("Govee").exists)
        XCTAssertTrue(app.text("Zigbee").exists)
        XCTAssertTrue(app.text("Working").exists)
        XCTAssertTrue(app.buttons["Search for lights"].exists)
        XCTAssertTrue(app.buttons["Look for lamps"].exists)
        XCTAssertTrue(app.buttons["Add a device"].exists)
        // Unpairing is for the second tap.
        XCTAssertTrue(app.buttons["Unpair"].exists)
        app.buttons["Unpair"].tap()
        XCTAssertTrue(app.buttons["Tap again to confirm"].exists)
        XCTAssertNotNil(DemoHome.device("Desk lamp"), "One tap unpaired the bridge")
    }

    @MainActor
    func testARoomIsAddedOpenedAndDeleted() {
        let app = DemoHome.launch()
        app.openTab("Settings")
        let field = app.element(id: "new-room")
        app.reveal(field)
        field.tap()
        field.typeText("Study")
        app.buttons["Add"].tap()

        let study = app.buttons["Study"]
        XCTAssertTrue(study.waitForExistence(timeout: DemoHome.patience), "The new room never appeared")
        XCTAssertNotNil(DemoHome.room("Study"))
        study.tap()

        let remove = app.element(id: "remove")
        XCTAssertTrue(remove.waitForExistence(timeout: DemoHome.patience))
        XCTAssertEqual(remove.label, "Delete this room")
        app.reveal(remove)
        remove.tap()
        remove.tap()
        XCTAssertTrue(remove.waitForNonExistence(timeout: DemoHome.patience), "The sheet stayed over a room that is gone")
        XCTAssertTrue(app.buttons["Study"].waitForNonExistence(timeout: DemoHome.patience))
        XCTAssertNil(DemoHome.room("Study"))
    }

    @MainActor
    func testThisPhoneShowsTheServerAndHowItIsGoing() {
        let app = DemoHome.launch()
        app.openTab("Settings")
        let server = app.text(DemoHome.address)
        app.reveal(server)
        XCTAssertTrue(server.exists)
        XCTAssertTrue(app.text("Connected").exists)
    }
}
