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
        XCTAssertTrue(app.text("Dreo").exists)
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
    func testEachConnectionListsItsDevicesWithTheirStateAndOpensThem() {
        let app = DemoHome.launch()
        app.openTab("Settings")
        let lamp = app.element(id: "device-Desk lamp")
        XCTAssertTrue(lamp.waitForExistence(timeout: DemoHome.patience))
        XCTAssertTrue(lamp.label.contains("Desk lamp, Office · Hue color lamp"), lamp.label)
        XCTAssertNotNil(lamp.label.firstMatch(of: /On · \d+ %/), lamp.label)
        let humidifier = app.element(id: "device-Bedroom humidifier")
        app.reveal(humidifier)
        XCTAssertTrue(humidifier.label.contains("44% · Auto to 50%"), humidifier.label)

        humidifier.tap()
        XCTAssertTrue(app.text("Humidity now", beginsWith: true).waitForExistence(timeout: DemoHome.patience))
        app.closeSheet()
    }

    @MainActor
    func testARoomIsAddedOpenedAndRemovedBehindASecondTap() {
        let app = DemoHome.launch()
        app.openTab("Settings")
        let field = app.element(id: "new-room")
        app.reveal(field)
        field.tap()
        field.typeText("Study")
        app.element(id: "add-room").tap()

        let study = app.element(id: "room-Study")
        XCTAssertTrue(study.waitForExistence(timeout: DemoHome.patience), "The new room never appeared")
        XCTAssertNotNil(DemoHome.room("Study"))
        XCTAssertNotEqual(field.spokenValue, "Study", "The field kept what was typed")

        // A row opens the room's sheet, where it can also be deleted.
        study.tap()
        let sheetRemove = app.element(id: "remove")
        XCTAssertTrue(sheetRemove.waitForExistence(timeout: DemoHome.patience))
        XCTAssertEqual(sheetRemove.label, "Delete this room")
        app.closeSheet()

        let remove = app.element(id: "remove-room-Study")
        app.reveal(remove)
        // The first tap only arms it, for three seconds: the second comes at once.
        remove.tap()
        XCTAssertNotNil(DemoHome.room("Study"), "One tap removed it")
        remove.tap()
        XCTAssertTrue(study.waitForNonExistence(timeout: DemoHome.patience))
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
