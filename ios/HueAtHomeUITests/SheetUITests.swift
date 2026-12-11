import XCTest

/// The sheet behind "…" and the scene chips, against the demo server.
final class SheetUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
        try XCTSkipUnless(DemoHome.isRunning, "Start the demo server first: npm run demo")
    }

    // ---- colour ----

    @MainActor
    func testDraggingOnTheWheelSetsTheColourAndNeverMovesTheSheet() {
        let app = DemoHome.launch()
        app.buttons["Reading light: more controls"].tap()
        let wheel = app.control("Reading light colour")
        XCTAssertTrue(wheel.waitForExistence(timeout: DemoHome.patience))

        // From the middle towards two o'clock: yellow.
        wheel.drag(from: CGVector(dx: 0.5, dy: 0.5), to: CGVector(dx: 0.85, dy: 0.3))
        wheel.waitForValue("yellow") { (50...70).contains($0.hue ?? -1) }

        // Straight down, which would pull any other part of the sheet shut: cyan, sheet still open.
        wheel.drag(from: CGVector(dx: 0.5, dy: 0.3), to: CGVector(dx: 0.5, dy: 0.95))
        wheel.waitForValue("cyan") { (170...190).contains($0.hue ?? -1) }
        XCTAssertTrue(app.buttons["Done"].exists, "Dragging on the wheel closed the sheet")

        // Still there once the app stops showing its own value: the server took it.
        RunLoop.current.run(until: Date().addingTimeInterval(3.5))
        XCTAssertTrue((170...190).contains(wheel.spokenValue.hue ?? -1), "Now \(wheel.spokenValue)")
    }

    @MainActor
    func testAPresetSetsItsColourAndDoneClosesTheSheet() {
        let app = DemoHome.launch()
        app.buttons["Reading light: more controls"].tap()
        let wheel = app.control("Reading light colour")
        XCTAssertTrue(wheel.waitForExistence(timeout: DemoHome.patience))

        app.buttons["Blue"].tap()
        wheel.waitForValue("blue") { (215...235).contains($0.hue ?? -1) }

        app.buttons["Done"].tap()
        XCTAssertTrue(wheel.waitForNonExistence(timeout: DemoHome.patience))
        XCTAssertTrue(app.buttons["All off"].isHittable)
    }

    // ---- white ----

    @MainActor
    func testTheTemperatureBarSetsAWhite() {
        let app = DemoHome.launch()
        app.buttons["Bedside left: more controls"].tap()
        let bar = app.control("Bedside left temperature")
        XCTAssertTrue(bar.waitForExistence(timeout: DemoHome.patience))

        bar.drag(from: CGVector(dx: 0.3, dy: 0.5), to: CGVector(dx: 0.97, dy: 0.5))
        bar.waitForValue("cool") { ($0.kelvin ?? 0) >= 6000 }

        bar.drag(from: CGVector(dx: 0.7, dy: 0.5), to: CGVector(dx: 0.03, dy: 0.5))
        bar.waitForValue("warm") { (2000...2400).contains($0.kelvin ?? 0) }
    }

    // ---- a room ----

    @MainActor
    func testARoomsSheetPointsItsControlsAtOneLight() {
        let app = DemoHome.launch()
        app.buttons["Bedroom: more controls"].tap()
        XCTAssertTrue(app.control("Bedroom brightness").waitForExistence(timeout: DemoHome.patience))

        app.buttons["Reading light"].tap()
        // The controls are now that light's: it has a wheel, and the bars are spoken by its name.
        XCTAssertTrue(app.control("Reading light colour").waitForExistence(timeout: DemoHome.patience))

        app.buttons["All"].tap()
        XCTAssertTrue(app.control("Bedroom brightness").waitForExistence(timeout: DemoHome.patience))
    }

    // ---- the rest, on the page ----

    @MainActor
    func testMoreInTheWebPageOpensThePageOverTheSheetAndComesBackToIt() {
        let app = DemoHome.launch()
        app.buttons["Bedside left: more controls"].tap()
        let bar = app.control("Bedside left temperature")
        XCTAssertTrue(bar.waitForExistence(timeout: DemoHome.patience))

        app.buttons["More in the web page"].tap()
        // The page's own Home, with its tab bar.
        XCTAssertTrue(app.webViews.buttons["Automations"].waitForExistence(timeout: DemoHome.patience))

        app.tapDone()
        XCTAssertTrue(app.webViews.firstMatch.waitForNonExistence(timeout: DemoHome.patience))
        XCTAssertTrue(bar.isHittable, "Closing the page closed the sheet too")
    }

    // ---- scenes ----

    @MainActor
    func testASavedSceneBringsTheLightsBack() async throws {
        try await DemoHome.removeScenes(named: "Bright")
        addTeardownBlock { try? await DemoHome.removeScenes(named: "Bright") }
        let app = DemoHome.launch()
        let bar = app.control("Bedside left brightness")
        bar.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.5)).tap()
        bar.waitForValue("bright") { ($0.percent ?? 0) >= 75 }
        // Let the lights report before they are saved.
        try await Task.sleep(for: .seconds(1))

        app.buttons["Save scene"].firstMatch.tap()
        let name = app.textFields.firstMatch
        XCTAssertTrue(name.waitForExistence(timeout: DemoHome.patience))
        name.typeText("Bright")
        app.buttons["Save"].tap()
        let chip = app.buttons["Bright"].firstMatch
        XCTAssertTrue(chip.waitForExistence(timeout: DemoHome.patience))

        bar.coordinate(withNormalizedOffset: CGVector(dx: 0.25, dy: 0.5)).tap()
        bar.waitForValue("dim") { ($0.percent ?? 100) <= 40 }

        chip.tap()
        bar.waitForValue("bright again") { ($0.percent ?? 0) >= 75 }
        XCTAssertFalse(app.staticTexts["toast"].exists)
    }

    @MainActor
    func testASceneCannotBeSavedUntilItHasAName() {
        let app = DemoHome.launch()
        app.buttons["Save scene"].firstMatch.tap()
        let name = app.textFields.firstMatch
        XCTAssertTrue(name.waitForExistence(timeout: DemoHome.patience))
        XCTAssertFalse(app.buttons["Save"].isEnabled)

        name.typeText("  ")
        XCTAssertFalse(app.buttons["Save"].isEnabled, "Spaces are not a name")
        name.typeText("Evening")
        XCTAssertTrue(app.buttons["Save"].isEnabled)

        app.buttons["Cancel"].tap()
        XCTAssertFalse(app.buttons["Evening"].waitForExistence(timeout: 1), "Cancel saved the scene")
    }
}

extension String {
    /// "Hue 60°, saturation 80%" as 60.
    var hue: Int? {
        guard let match = firstMatch(of: /Hue (\d+)/) else { return nil }
        return Int(match.1)
    }

    /// "2700 K" as 2700.
    var kelvin: Int? {
        guard let match = firstMatch(of: /(\d+) K/) else { return nil }
        return Int(match.1)
    }
}
