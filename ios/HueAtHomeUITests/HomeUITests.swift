import XCTest

/// Home against the demo server. The Bedroom is the first room on the screen, so its lights
/// are the ones touched: "Bedside left" (white only) and "Reading light" (colour).
final class HomeUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
        try XCTSkipUnless(DemoHome.isRunning, "Start the demo server first: npm run demo")
    }

    // ---- what shows ----

    @MainActor
    func testTheHomeShowsItsLightsAndHowManyAreOn() {
        let app = DemoHome.launch()
        let summary = app.staticTexts["home-summary"].label
        XCTAssertNotNil(
            summary.range(of: #"^(\d+ of \d+ lights? on|All lights off)$"#, options: .regularExpression),
            "Unexpected summary \"\(summary)\"")
        XCTAssertTrue(app.switches["Bedside left power"].exists)
        XCTAssertTrue(app.control("Bedside left brightness").exists)
        XCTAssertTrue(app.buttons["Bedside left: more controls"].exists)
        XCTAssertTrue(app.buttons["All off"].exists)
        XCTAssertFalse(app.staticTexts["connecting"].exists)
        XCTAssertFalse(app.staticTexts["offline-pill"].exists)
    }

    @MainActor
    func testAnAddressNothingAnswersAtSaysSoAndKeepsTrying() {
        let app = XCUIApplication()
        // Port 9 is the discard port: nothing serves HTTP there.
        app.launchArguments = ["-serverAddress", "http://localhost:9"]
        app.launch()
        XCTAssertTrue(app.staticTexts["offline-pill"].waitForExistence(timeout: DemoHome.patience))
        XCTAssertTrue(app.staticTexts["connecting"].exists)
        XCTAssertFalse(app.buttons["All off"].exists)
    }

    // ---- power ----

    @MainActor
    func testTheSwitchOnATileTurnsItsLightOffAndOnAgain() {
        let app = DemoHome.launch()
        let power = app.switches["Bedside left power"]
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
    func testAllOffSwitchesEveryLightOff() {
        let app = DemoHome.launch()
        let power = app.switches["Bedside left power"]
        if power.spokenValue == "0" {
            power.tap()
            power.waitForValue("on") { $0 == "1" }
        }

        app.buttons["All off"].tap()
        let summary = app.staticTexts["home-summary"]
        let off = NSPredicate(format: "label == %@", "All lights off")
        wait(for: [expectation(for: off, evaluatedWith: summary)], timeout: DemoHome.patience)
        XCTAssertEqual(power.spokenValue, "0")

        // Leave the room lit for whoever looks at the demo next.
        power.tap()
        power.waitForValue("on") { $0 == "1" }
    }

    // ---- the brightness bar, built for fingers ----

    @MainActor
    func testDraggingABarSidewaysSetsTheBrightness() throws {
        let app = DemoHome.launch()
        let bar = app.control("Bedside left brightness")

        bar.drag(from: CGVector(dx: 0.2, dy: 0.5), to: CGVector(dx: 0.97, dy: 0.5))
        bar.waitForValue("bright") { ($0.percent ?? 0) >= 90 }

        bar.drag(from: CGVector(dx: 0.9, dy: 0.5), to: CGVector(dx: 0.5, dy: 0.5))
        bar.waitForValue("about half") { (40...60).contains($0.percent ?? 0) }

        // Still there once the app stops showing its own value: the server took it.
        RunLoop.current.run(until: Date().addingTimeInterval(3.5))
        XCTAssertTrue((40...60).contains(try XCTUnwrap(bar.spokenValue.percent)), "Now \(bar.spokenValue)")
        XCTAssertEqual(app.switches["Bedside left power"].spokenValue, "1")
    }

    @MainActor
    func testATapOnABarSetsTheBrightnessWhereItLands() {
        let app = DemoHome.launch()
        let bar = app.control("Bedside left brightness")
        bar.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.5)).tap()
        bar.waitForValue("high") { (75...100).contains($0.percent ?? 0) }
        bar.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.5)).tap()
        bar.waitForValue("low") { (10...40).contains($0.percent ?? 0) }
    }

    @MainActor
    func testASwipeUpThatStartsOnABarScrollsThePageAndChangesNothing() {
        let app = DemoHome.launch()
        let bar = app.control("Bedside left brightness")
        let before = bar.spokenValue
        let top = bar.frame.minY

        let start = bar.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        start.press(
            forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 4, dy: -220)), withVelocity: .slow,
            thenHoldForDuration: 0.2)

        XCTAssertTrue(!bar.exists || bar.frame.minY < top - 100, "The page did not scroll")
        if !bar.exists || !bar.isHittable { app.swipeDown() }
        XCTAssertTrue(bar.waitForExistence(timeout: DemoHome.patience))
        XCTAssertEqual(bar.spokenValue, before, "A scroll changed the brightness")
    }
}

extension XCUIApplication {
    /// A control by its spoken name, whatever kind of element it is.
    @MainActor
    func control(_ label: String) -> XCUIElement {
        descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
    }
}

extension String {
    /// "70%" as 70.
    var percent: Int? { Int(trimmingCharacters(in: CharacterSet(charactersIn: "% "))) }
}
