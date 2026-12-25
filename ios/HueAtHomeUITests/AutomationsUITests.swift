import XCTest

/// The Automations tab against the demo server: a room that follows its sensor, an automation at a
/// time, and a new one made and taken away again.
final class AutomationsUITests: DemoTestCase {
    /// How the demo's own automation is told of, up to when next: the time as the phone writes it.
    private let nightly = #"^(23:30|11:30.PM), Every day, "#
    @MainActor
    func testAutomationsListsTheRoomThatFollowsItsSensorAndWhatRunsAtATime() {
        let app = DemoHome.launch()
        app.openTab("Automations")
        // The room's rule is changed right here, in its own block.
        let presence = app.element(id: "presence-Bedroom")
        XCTAssertTrue(presence.waitForExistence(timeout: DemoHome.patience))
        XCTAssertEqual(app.element(id: "presence-on-Bedroom").spokenValue, "1")
        XCTAssertTrue(app.buttons["Between two times"].exists)
        // A row further down since "At once" came before it: under the fold until the page is moved.
        let wait = app.buttons["5 min"].firstMatch
        app.reveal(wait)
        XCTAssertTrue(wait.exists, "The wait it switches off after is in view")

        // What runs at a time: its time, days, name, what it does and when next.
        let row = app.element(id: "automation-Bedroom off at night")
        app.reveal(row)
        XCTAssertNotNil(
            row.label.range(of: nightly + "Bedroom off at night, Bedroom off, Next: ", options: .regularExpression), row.label)
    }

    @MainActor
    func testAnAutomationCanBeSwitchedOffAndOn() {
        let app = DemoHome.launch()
        app.openTab("Automations")
        let toggle = app.switches["Run Bedroom off at night"]
        XCTAssertTrue(toggle.waitForExistence(timeout: DemoHome.patience))
        app.reveal(toggle)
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

        // A timer to switch the bedroom off in ten minutes. The page under the form has choices of its own.
        let editor = app.element(id: "automation-editor")
        editor.buttons["Timer"].tap()
        editor.buttons["10 min"].tap()
        editor.buttons["Switch off"].tap()
        let bedroom = editor.buttons["Bedroom"]
        app.reveal(bedroom)
        bedroom.tap()
        // Its title says what it does until it is named, at the title, which keeps the name until Save.
        XCTAssertTrue(app.text("Bedroom off").exists)
        app.element(id: "rename-sheet").tap()
        let name = app.textFields["Name"]
        XCTAssertTrue(name.waitForExistence(timeout: DemoHome.patience))
        name.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: "Bedroom off".count) + "Lights out\n")
        XCTAssertTrue(app.text("Lights out").waitForExistence(timeout: DemoHome.patience))
        XCTAssertNil(DemoHome.automations().first { $0["name"] as? String == "Lights out" }, "The name was saved before Save")
        save.tap()

        // A timer has no days, and says how long is left.
        let row = app.element(id: "automation-Lights out")
        app.reveal(row)
        XCTAssertTrue(row.waitForExistence(timeout: DemoHome.patience), "The new automation never appeared")
        XCTAssertFalse(save.exists, "Saving closes the form")
        XCTAssertTrue(row.label.contains("Once"), row.label)
        XCTAssertTrue(row.label.contains("In "), row.label)

        // It opens to be deleted, behind a second tap.
        row.tap()
        let delete = app.element(id: "delete-automation")
        XCTAssertTrue(delete.waitForExistence(timeout: DemoHome.patience))
        delete.tap()
        XCTAssertEqual(delete.label, "Tap again to confirm")
        XCTAssertTrue(delete.exists, "One tap deleted it")

        delete.tap()
        XCTAssertTrue(row.waitForNonExistence(timeout: DemoHome.patience), "A second tap did not delete it")
        XCTAssertTrue(app.element(id: "automation-Bedroom off at night").exists, "Another automation went with it")
    }

    @MainActor
    func testASavedAutomationOpensToBeChangedAndKeepsWhatWasNotChanged() throws {
        let app = DemoHome.launch()
        app.openTab("Automations")
        let count = DemoHome.automations().count
        let row = app.element(id: "automation-Bedroom off at night")
        app.reveal(row)
        row.tap()

        // It opens as it was saved: the name in the title, its days all chosen, a way to delete it.
        let save = app.element(id: "save-automation")
        XCTAssertTrue(save.waitForExistence(timeout: DemoHome.patience))
        XCTAssertEqual(save.label, "Save changes")
        XCTAssertTrue(app.element(id: "delete-automation").exists)
        XCTAssertTrue(app.text("Bedroom off at night").exists)

        // Weekdays only.
        let editor = app.element(id: "automation-editor")
        editor.buttons["Sat"].tap()
        editor.buttons["Sun"].tap()
        XCTAssertTrue(editor.staticTexts["Days · Weekdays"].waitForExistence(timeout: DemoHome.patience))
        save.tap()
        XCTAssertTrue(save.waitForNonExistence(timeout: DemoHome.patience), "Saving closes the form")
        DemoHome.waitUntil("the automation on weekdays") {
            let when = DemoHome.automations().first { $0["name"] as? String == "Bedroom off at night" }?["when"] as? [String: Any]
            return when?["days"] as? [String] == ["mon", "tue", "wed", "thu", "fri"] && when?["time"] as? String == "23:30"
        }
        XCTAssertEqual(DemoHome.automations().count, count, "Saving made another automation")
        row.waitForLabel("weekdays") { $0.contains(", Weekdays, ") }

        // Back to every day, as the demo starts it.
        row.tap()
        XCTAssertTrue(save.waitForExistence(timeout: DemoHome.patience))
        editor.buttons["Sat"].tap()
        editor.buttons["Sun"].tap()
        save.tap()
        XCTAssertTrue(save.waitForNonExistence(timeout: DemoHome.patience))
        DemoHome.waitUntil("the automation every day") {
            let when = DemoHome.automations().first { $0["name"] as? String == "Bedroom off at night" }?["when"] as? [String: Any]
            return when?["days"] == nil || when?["days"] is NSNull
        }
        row.waitForLabel("every day") { $0.range(of: self.nightly, options: .regularExpression) != nil }
    }
}
