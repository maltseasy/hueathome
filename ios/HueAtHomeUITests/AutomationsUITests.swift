import XCTest

/// The Automations tab against the demo server: a room that follows its sensor, an automation at a
/// time, and a new one made and taken away again.
final class AutomationsUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
        try XCTSkipUnless(DemoHome.isRunning, "Start the demo server first: npm run demo")
    }

    @MainActor
    func testAutomationsListsTheRoomThatFollowsItsSensorAndWhatRunsAtATime() {
        let app = DemoHome.launch()
        app.openTab("Automations")
        let presence = app.element(id: "presence-Bedroom")
        XCTAssertTrue(presence.waitForExistence(timeout: DemoHome.patience))
        XCTAssertTrue(presence.label.contains("On when someone comes in"), presence.label)
        XCTAssertTrue(presence.label.contains("off after 5 min with no one"), presence.label)
        XCTAssertTrue(app.text("Bedroom off at night").exists)
        XCTAssertTrue(app.text("23:30").exists)

        // A room opens its sheet, where the rule is set.
        presence.tap()
        XCTAssertTrue(app.switches["Switch Bedroom on when someone comes in"].waitForExistence(timeout: DemoHome.patience))
        app.closeSheet()
    }

    @MainActor
    func testAnAutomationCanBeSwitchedOffAndOn() {
        let app = DemoHome.launch()
        app.openTab("Automations")
        let toggle = app.switches["Run Bedroom off at night"]
        XCTAssertTrue(toggle.waitForExistence(timeout: DemoHome.patience))
        let before = toggle.spokenValue

        toggle.tap()
        toggle.waitForValue("flipped") { $0 != before }
        RunLoop.current.run(until: Date().addingTimeInterval(3.5))
        XCTAssertNotEqual(toggle.spokenValue, before, "The server did not take the change")

        toggle.tap()
        toggle.waitForValue("back as it was") { $0 == before }
    }

    @MainActor
    func testANewAutomationIsSavedAndThenDeletedBehindASecondTap() {
        let app = DemoHome.launch()
        app.openTab("Automations")
        app.element(id: "new-automation").tap()
        let save = app.element(id: "save-automation")
        XCTAssertTrue(save.waitForExistence(timeout: DemoHome.patience))
        XCTAssertTrue(save.isEnabled, "The form starts with something that can be saved")

        // A timer to switch the bedroom off in ten minutes.
        app.buttons["Timer"].tap()
        app.buttons["10 min"].tap()
        app.buttons["Switch off"].tap()
        let bedroom = app.buttons["Bedroom"]
        app.reveal(bedroom)
        bedroom.tap()
        app.reveal(save)
        save.tap()

        let row = app.text("Bedroom off in 10 min")
        XCTAssertTrue(row.waitForExistence(timeout: DemoHome.patience), "The new automation never appeared")
        XCTAssertFalse(save.exists, "Saving closes the form")

        let delete = app.element(id: "delete-Bedroom off in 10 min")
        app.reveal(delete)
        delete.tap()
        XCTAssertEqual(delete.label, "Tap again to confirm")
        XCTAssertTrue(row.exists, "One tap deleted it")

        delete.tap()
        XCTAssertTrue(row.waitForNonExistence(timeout: DemoHome.patience), "A second tap did not delete it")
        XCTAssertTrue(app.text("Bedroom off at night").exists, "Another automation went with it")
    }
}
