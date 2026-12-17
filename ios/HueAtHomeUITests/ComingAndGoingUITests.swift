import XCTest

/// The block "Coming and going" of the Automations tab against the demo server: where home is, and the two
/// rules the phone starts. What the phone would tell the server is not here: no real or simulated location is used.
final class ComingAndGoingUITests: DemoTestCase {
    @MainActor
    func testTheBlockShowsTheHomeLocationAndBothRules() {
        let app = DemoHome.launch()
        app.openTab("Automations")
        let heading = app.element(id: "coming-and-going")
        app.reveal(heading)
        XCTAssertTrue(heading.exists)

        // Home is set, or asked for: either way there is one thing to do with it.
        let set = app.element(id: "set-home")
        XCTAssertTrue(["Set home location", "Change"].contains(set.label), set.label)

        // Leaving comes first, as the page has it; the demo has its rule, and arriving has none yet.
        let leaving = app.element(id: "automation-Leaving home")
        app.reveal(leaving)
        // What it does names the whole home as the page does; only that it switches off is said here.
        XCTAssertTrue(leaving.label.hasPrefix("Leaving home, Leaving home, "), leaving.label)
        XCTAssertTrue(leaving.label.contains(" off, "), leaving.label)
        let arriving = app.element(id: "automation-Arriving home")
        app.reveal(arriving)
        XCTAssertTrue(arriving.label.hasPrefix("Arriving home, Arriving home, "), arriving.label)
        XCTAssertTrue(arriving.label.hasSuffix(" on, Switch on to run it"), arriving.label)
        XCTAssertLessThan(leaving.frame.minY, arriving.frame.minY)

        // What runs at a time has not taken them in.
        XCTAssertTrue(app.element(id: "automation-Bedroom off at night").exists)
    }

    @MainActor
    func testSwitchingArrivingOnMakesItAndItsWhenCannotBeChanged() {
        let app = DemoHome.launch()
        app.openTab("Automations")
        let toggle = app.switches["Run Arriving home"]
        XCTAssertTrue(toggle.waitForExistence(timeout: DemoHome.patience))
        app.reveal(toggle)
        toggle.tap()
        DemoHome.waitUntil("an automation for arriving") {
            DemoHome.automations().contains { ($0["when"] as? [String: Any])?["location"] as? String == "arrive" }
        }
        let made = DemoHome.automations().first { ($0["when"] as? [String: Any])?["location"] as? String == "arrive" }
        XCTAssertEqual(made?["name"] as? String, "Arriving home")
        XCTAssertEqual(made?["enabled"] as? Bool, true)

        // It opens to be changed: its when is told and fixed, its name is in the title, and it can be deleted.
        let row = app.element(id: "automation-Arriving home")
        row.waitForLabel("it has not run") { $0.hasSuffix("Has not run yet") }
        row.tap()
        let save = app.element(id: "save-automation")
        XCTAssertTrue(save.waitForExistence(timeout: DemoHome.patience))
        let editor = app.element(id: "automation-editor")
        XCTAssertTrue(editor.staticTexts["When it runs"].exists)
        XCTAssertFalse(editor.buttons["Timer"].exists, "The when of a rule for arriving is not a time")
        XCTAssertFalse(editor.buttons["Mon"].exists)
        let delete = app.element(id: "delete-automation")
        delete.tap()
        delete.tap()
        DemoHome.waitUntil("no automation for arriving") {
            !DemoHome.automations().contains { ($0["when"] as? [String: Any])?["location"] as? String == "arrive" }
        }
        XCTAssertTrue(save.waitForNonExistence(timeout: DemoHome.patience))
        row.waitForLabel("none made") { $0.hasSuffix("Switch on to run it") }
    }

    @MainActor
    func testTheHomeLocationSheetOpensWithItsMapRadiusAndSave() {
        let app = DemoHome.launch()
        app.openTab("Automations")
        let set = app.element(id: "set-home")
        app.reveal(set)
        set.tap()
        XCTAssertTrue(app.element(id: "home-location-sheet").waitForExistence(timeout: DemoHome.patience))
        XCTAssertTrue(app.element(id: "home-map").exists)
        XCTAssertTrue(app.element(id: "use-here").exists)
        for radius in ["250 m", "500 m", "1 km"] { XCTAssertTrue(app.buttons[radius].exists, radius) }
        app.element(id: "close-home").tap()
        XCTAssertTrue(app.element(id: "home-location-sheet").waitForNonExistence(timeout: DemoHome.patience))
    }
}
