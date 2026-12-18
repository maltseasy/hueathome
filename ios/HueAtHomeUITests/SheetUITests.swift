import XCTest

/// The sheet over Home, against the demo server: a colour light, a white one, the floor lamp with its
/// parts, the bedroom with its sensor, and what can be changed about a light itself.
final class SheetUITests: DemoTestCase {
    /// Opens a room's sheet with a tap on its tile, or the sheet of something in `room` with a tap on its tile
    /// in that room's.
    @MainActor
    private func open(
        _ name: String, room: String? = nil, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line
    ) {
        if let room { app.openRoom(room, file: file, line: line) }
        let tile = app.tile(name)
        app.reveal(tile, file: file, line: line)
        tile.tap()
        XCTAssertTrue(
            app.element(id: room == nil ? "close-sheet" : "sheet-back").waitForExistence(timeout: DemoHome.patience),
            "\(name) did not open", file: file, line: line)
    }

    // ---- colour ----

    @MainActor
    func testDraggingOnTheColourFieldSetsTheColourAndNeverMovesTheSheet() {
        let app = DemoHome.launch()
        open("Desk lamp", room: "Office", in: app)
        if app.buttons["Colour"].exists { app.buttons["Colour"].tap() }
        let field = app.control("Desk lamp colour")
        XCTAssertTrue(field.waitForExistence(timeout: DemoHome.patience))
        // Under the presets now: scrolled into full view, where a drag across it lands.
        app.reveal(field)

        // Across to the right and up: yellow, vivid.
        field.drag(from: CGVector(dx: 0.5, dy: 0.5), to: CGVector(dx: 0.17, dy: 0.2))
        field.waitForValue("yellow") { (55...68).contains($0.hue ?? -1) && ($0.saturation ?? 0) >= 75 }

        // Rested on and then straight down, which would pull any other part of the sheet shut: cyan and pale,
        // sheet still open.
        field.drag(from: CGVector(dx: 0.5, dy: 0.3), to: CGVector(dx: 0.5, dy: 0.9), rests: true)
        field.waitForValue("pale cyan") { (175...185).contains($0.hue ?? -1) && ($0.saturation ?? 100) <= 15 }
        XCTAssertTrue(app.element(id: "close-sheet").exists, "Dragging on the field closed the sheet")

        // Still there once the app stops showing its own value: the server took it.
        RunLoop.current.run(until: Date().addingTimeInterval(3.5))
        XCTAssertTrue((175...185).contains(field.spokenValue.hue ?? -1), "Now \(field.spokenValue)")

        // Back to the violet the demo starts it in.
        field.drag(from: CGVector(dx: 0.5, dy: 0.5), to: CGVector(dx: 0.72, dy: 0.02), rests: true)
        field.waitForValue("violet") { (250...265).contains($0.hue ?? -1) }

        // A finger that goes straight up is scrolling past: the panel moves and the colour stays.
        let violet = field.spokenValue
        let top = field.frame.minY
        field.drag(from: CGVector(dx: 0.3, dy: 0.9), to: CGVector(dx: 0.3, dy: 0.1))
        XCTAssertLessThan(field.frame.minY, top - 40, "The panel did not scroll")
        XCTAssertEqual(field.spokenValue, violet, "A scroll changed the colour")
    }

    // ---- white ----

    @MainActor
    func testTheWarmthBarSetsAWhite() {
        let app = DemoHome.launch()
        open("Bedside left", room: "Bedroom", in: app)
        let bar = app.control("Bedside left warmth")
        XCTAssertTrue(bar.waitForExistence(timeout: DemoHome.patience))

        bar.drag(from: CGVector(dx: 0.3, dy: 0.5), to: CGVector(dx: 0.97, dy: 0.5))
        bar.waitForValue("cool") { ($0.kelvin ?? 0) >= 6000 }

        bar.drag(from: CGVector(dx: 0.7, dy: 0.5), to: CGVector(dx: 0.03, dy: 0.5))
        bar.waitForValue("warm") { (2000...2400).contains($0.kelvin ?? 0) }
    }

    /// One tap sets a white and how bright it is, and marks the preset the light then shows.
    @MainActor
    func testAPresetSetsAWhiteAndHowBrightAndTheWholeHomesPanelOffersThemToo() {
        let app = DemoHome.launch()
        open("Bedside left", room: "Bedroom", in: app)
        let relax = app.buttons["Relax"]
        app.reveal(relax)
        relax.tap()
        DemoHome.waitUntil("a Relax white at 56 %") {
            let state = DemoHome.state(of: "Bedside left")
            return state?["brightness"] as? Int == 56 && abs((state?["kelvin"] as? Int ?? 0) - 2200) <= 60
        }
        XCTAssertTrue(relax.isSelected, "The preset it shows is marked")
        XCTAssertFalse(app.buttons["Daylight"].isSelected)
        app.closeSheet()

        // The whole home's panel has them too, under its brightness.
        let whole = app.tile("Whole home")
        app.reveal(whole)
        whole.tap()
        XCTAssertTrue(app.element(id: "close-sheet").waitForExistence(timeout: DemoHome.patience), "The whole home did not open")
        XCTAssertTrue(app.text("Whole home").exists, "The panel of `all` is titled as the page has it")
        XCTAssertTrue(app.text("Preset").waitForExistence(timeout: DemoHome.patience))
        XCTAssertTrue(app.buttons["Nightlight"].exists)
        app.closeSheet()
    }

    // ---- a lamp with parts ----

    /// The switch of a part of a lamp in its sheet: spoken as a switch, "1" while on.
    @MainActor
    private func part(_ name: String, in app: XCUIApplication) -> XCUIElement { app.element(id: "sheet-power-\(name)") }

    /// Switches a part on, if it is not.
    @MainActor
    private func switchOn(_ name: String, in app: XCUIApplication) {
        let power = part(name, in: app)
        app.reveal(power)
        if power.spokenValue == "0" {
            power.tap()
            power.waitForValue("on") { $0 == "1" }
        }
    }

    @MainActor
    func testAFloorLampShowsItsPartsEachWithItsOwnSwitchAndControlsOnlyWhileItIsOn() {
        let app = DemoHome.launch()
        open("Floor lamp", room: "Office", in: app)
        for name in ["Ripple", "Ring", "Lower light"] {
            XCTAssertTrue(part(name, in: app).waitForExistence(timeout: DemoHome.patience), "No \(name)")
        }

        let ripple = part("Ripple", in: app)
        let speed = app.control("Floor lamp ripple speed")
        switchOn("Ripple", in: app)
        XCTAssertTrue(speed.waitForExistence(timeout: DemoHome.patience), "A part that is on shows its controls")
        DemoHome.waitUntil("the ripple on") { DemoHome.state(of: "Floor lamp ripple")?["on"] as? Bool == true }

        ripple.tap()
        ripple.waitForValue("off") { $0 == "0" }
        XCTAssertTrue(speed.waitForNonExistence(timeout: DemoHome.patience), "A part that is off hides them")
        DemoHome.waitUntil("the ripple off") { DemoHome.state(of: "Floor lamp ripple")?["on"] as? Bool == false }

        ripple.tap()
        ripple.waitForValue("on again") { $0 == "1" }
        XCTAssertTrue(speed.waitForExistence(timeout: DemoHome.patience))
    }

    @MainActor
    func testAColourPickedWithOneRingSegmentChosenPaintsOnlyThatSegment() throws {
        let app = DemoHome.launch()
        open("Floor lamp", room: "Office", in: app)
        switchOn("Ring", in: app)
        let segment = app.control("Segment 1")
        app.reveal(segment)
        let before = ringColours()

        segment.tap()
        XCTAssertTrue(segment.isSelected, "A tap on a segment chooses it")
        let field = app.control("Floor lamp ring colour")
        app.reveal(field)
        // The swipes that brought the segment up may have taken the field, which is over the ring, under the
        // sheet's header: back down until the low part of it shows.
        let head = app.element(id: "close-sheet").frame.maxY
        var tries = 0
        while field.frame.minY + field.frame.height * 0.7 < head, tries < 8 {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45)).press(
                forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6)),
                withVelocity: .slow, thenHoldForDuration: 0.1)
            RunLoop.current.run(until: Date().addingTimeInterval(0.8))
            tries += 1
        }
        // From low on the field: scrolled down to the ring, its top is under the sheet's header.
        field.drag(from: CGVector(dx: 0.5, dy: 0.85), to: CGVector(dx: 0.0, dy: 0.0), rests: true)

        DemoHome.waitUntil("the first segment is red and the other seven are alike") {
            let now = ringColours()
            return now.count == 8 && now.first == "#ff0000" && Set(now.dropFirst()).count == 1
                && (before.isEmpty || Array(now.dropFirst()) == Array(before.dropFirst()))
        }

        // Chosen again, it is let go: the next colour is for the whole ring.
        segment.tap()
        XCTAssertFalse(segment.isSelected)
    }

    /// The colours the server has for the ring, or none while it has never been given any.
    private func ringColours() -> [String] {
        let state = DemoHome.device("Floor lamp ring")?["state"] as? [String: Any]
        return state?["segments"] as? [String] ?? []
    }

    // ---- a room, and its sensor ----

    @MainActor
    func testARoomWithASensorHoldsItsPresenceRule() {
        let app = DemoHome.launch()
        open("Bedroom", in: app)
        let switchOn = app.element(id: "presence-on-Bedroom")
        XCTAssertTrue(switchOn.waitForExistence(timeout: DemoHome.patience))
        XCTAssertEqual(switchOn.spokenValue, "1")
        XCTAssertFalse(app.datePickers["From"].exists, "Hours only show once they are asked for")

        app.buttons["Between two times"].tap()
        XCTAssertTrue(app.datePickers["From"].waitForExistence(timeout: DemoHome.patience))
        XCTAssertTrue(app.datePickers["Until"].exists)
        DemoHome.waitUntil("the rule has hours") {
            let rule = DemoHome.room("Bedroom")?["presence"] as? [String: Any]
            return rule?["from"] as? String == "07:00" && rule?["to"] as? String == "23:00" && rule?["on"] as? Bool == true
        }

        app.buttons["At any hour"].tap()
        XCTAssertTrue(app.datePickers["From"].waitForNonExistence(timeout: DemoHome.patience))
        DemoHome.waitUntil("the rule is for any hour, still switching off after five minutes") {
            let rule = DemoHome.room("Bedroom")?["presence"] as? [String: Any]
            return rule?["from"] is NSNull && rule?["to"] is NSNull && rule?["offAfterMs"] as? Int == 300_000
        }
    }

    // ---- a humidifier ----

    @MainActor
    func testAHumidifierSetsItsModeAndTheLevelThatModeTakesAndCannotBeRemoved() {
        let app = DemoHome.launch()
        open("Bedroom humidifier", room: "Bedroom", in: app)
        XCTAssertTrue(app.text("Humidity now, 44%").waitForExistence(timeout: DemoHome.patience))

        // In Auto it keeps a humidity.
        let target = app.control("Bedroom humidifier humidity target")
        XCTAssertTrue(target.waitForExistence(timeout: DemoHome.patience))
        XCTAssertEqual(target.spokenValue, "50%")
        target.drag(from: CGVector(dx: 0.3, dy: 0.5), to: CGVector(dx: 0.97, dy: 0.5))
        target.waitForValue("high") { ($0.percent ?? 0) >= 80 }
        DemoHome.waitUntil("a high target") { (DemoHome.state(of: "Bedroom humidifier")?["targetHumidity"] as? Int ?? 0) >= 80 }

        // Manual takes mist instead, and the humidity it keeps is gone from the panel.
        app.buttons["Manual"].tap()
        let mist = app.control("Bedroom humidifier mist")
        XCTAssertTrue(mist.waitForExistence(timeout: DemoHome.patience))
        XCTAssertTrue(target.waitForNonExistence(timeout: DemoHome.patience))
        mist.drag(from: CGVector(dx: 0.5, dy: 0.5), to: CGVector(dx: 0.99, dy: 0.5))
        mist.waitForValue("full mist") { $0 == "6 of 6" }
        DemoHome.waitUntil("manual, with full mist") {
            let state = DemoHome.state(of: "Bedroom humidifier")
            return state?["mode"] as? String == "manual" && state?["mist"] as? Int == 6
        }

        // Sleep has a target of its own.
        app.buttons["Sleep"].tap()
        XCTAssertTrue(target.waitForExistence(timeout: DemoHome.patience))
        DemoHome.waitUntil("sleep") { DemoHome.state(of: "Bedroom humidifier")?["mode"] as? String == "sleep" }

        // It is no light to be removed from the home here: its Details have no button for it.
        app.buttons["Details"].tap()
        XCTAssertTrue(app.text("Room").waitForExistence(timeout: DemoHome.patience))
        XCTAssertFalse(app.element(id: "remove").exists)
        app.closeSheet()
    }

    @MainActor
    func testASensorOpensFromItsTileInItsRoomAndShowsWhatItSeesMeasuresAndReported() {
        let app = DemoHome.launch()
        open("Bedroom sensor", room: "Bedroom", in: app)

        // The sensor's own panel, not its room's: its name, and what it sees and measures with the words the
        // sensor gives each (a reading is its name and its value, read as one).
        XCTAssertTrue(app.text("Bedroom sensor").waitForExistence(timeout: DemoHome.patience), "That is not the sensor's panel")
        XCTAssertTrue(app.text("Since", beginsWith: true).waitForExistence(timeout: DemoHome.patience))
        XCTAssertTrue(app.text("Light, ", beginsWith: true).exists)
        XCTAssertTrue(app.text("Temperature, 20 °C").exists)
        // The last hour as a chart, and every change it reported, newest first.
        XCTAssertTrue(app.text("Last hour").exists)
        XCTAssertTrue(app.text("What it reported").exists)
        let first = app.staticTexts.matching(NSPredicate(format: "label == %@", "Someone there")).count
        XCTAssertGreaterThanOrEqual(first, 1)
        XCTAssertTrue(app.text("Night light").exists)
        // Its first tab is its readings; taking it away is behind the other.
        XCTAssertTrue(app.buttons["Readings"].exists && !app.element(id: "remove").exists)
        app.buttons["Details"].tap()
        let remove = app.element(id: "remove")
        XCTAssertTrue(remove.waitForExistence(timeout: DemoHome.patience))
        XCTAssertEqual(remove.label, "Remove this sensor")
    }

    // ---- what happened ----

    @MainActor
    func testTheHistoryTellsWhoSwitchedALightAndWhen() {
        let app = DemoHome.launch()
        app.openRoom("Office")
        let power = app.power("Shelf strip")
        app.reveal(power)
        let before = power.spokenValue
        power.tap()
        power.waitForValue("flipped") { $0 != before }
        let said = before == "On" ? "Off from the iPhone app" : "On from the iPhone app"

        // The server wrote down that this phone did it.
        app.tile("Shelf strip").tap()
        XCTAssertTrue(app.element(id: "sheet-back").waitForExistence(timeout: DemoHome.patience))
        // What happened to it is under Details.
        app.buttons["Details"].tap()
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", said)).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: DemoHome.patience), "The history never said \"\(said)\"")
        XCTAssertTrue(app.text("History").exists)

        // Back to its room, to put it back, which is one more line.
        app.element(id: "sheet-back").tap()
        app.reveal(power)
        power.tap()
        power.waitForValue("back as it was") { $0 == before }
    }

    // ---- what can be changed about a light ----

    @MainActor
    func testALightIsRenamedAtItsTitleAndMovedToAnotherRoomAndBack() {
        let app = DemoHome.launch()
        // The kitchen has one light, so its tile is that light: it opens the light.
        open("Kitchen", in: app)
        XCTAssertFalse(app.textFields["Name"].exists, "The name is in a field only once the pencil is tapped")

        // The pencil by the title puts the name in a field right under it, which closes once it is saved.
        app.element(id: "rename-sheet").tap()
        let name = app.textFields["Name"]
        XCTAssertTrue(name.waitForExistence(timeout: DemoHome.patience))
        name.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: "Pendant".count) + "Lantern\n")
        DemoHome.waitUntil("the light is called Lantern") { DemoHome.device("Lantern") != nil }
        XCTAssertTrue(app.text("Lantern").waitForExistence(timeout: DemoHome.patience), "The sheet did not follow the new name")
        XCTAssertTrue(name.waitForNonExistence(timeout: DemoHome.patience), "The field stayed open after the name was saved")

        // Where it is, is under Details.
        app.buttons["Details"].tap()
        let hallway = app.buttons["Hallway"]
        XCTAssertTrue(hallway.waitForExistence(timeout: DemoHome.patience))
        hallway.tap()
        DemoHome.waitUntil("Lantern is in the hallway") { DemoHome.members(of: "Hallway")?.contains("Lantern") == true }
        XCTAssertEqual(DemoHome.members(of: "Kitchen"), [])

        app.buttons["Kitchen"].tap()
        DemoHome.waitUntil("Lantern is back in the kitchen") { DemoHome.members(of: "Kitchen") == ["Lantern"] }

        app.element(id: "rename-sheet").tap()
        XCTAssertTrue(name.waitForExistence(timeout: DemoHome.patience))
        name.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: "Lantern".count) + "Pendant\n")
        DemoHome.waitUntil("the light is called Pendant again") { DemoHome.device("Pendant") != nil }
    }

    /// A name half typed in one panel stays with it: the hallway's light is called Hallway too, and going back to the
    /// room must not take the field along, where Return would rename the room.
    @MainActor
    func testANameHalfTypedStaysWithItsPanelWhenTheNextHasTheSameTitle() {
        addTeardownBlock {
            // Whatever is called Corridor is called Hallway again.
            if let id = DemoHome.device("Corridor")?["id"] as? String {
                DemoHome.send("PATCH", "devices/\(id)", ["name": "Hallway"])
            }
            if let id = DemoHome.room("Corridor")?["id"] as? String {
                DemoHome.send("PATCH", "groups/\(id)", ["name": "Hallway"])
            }
        }
        let app = DemoHome.launch()
        app.openRoom("Hallway")
        // The light's tile in the room, not the room's own on Home under the panel, which counts the one away.
        let light = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label BEGINSWITH 'Hallway, ' AND NOT label CONTAINS 'unreachable'")).firstMatch
        app.reveal(light)
        light.tap()
        let back = app.element(id: "sheet-back")
        XCTAssertTrue(back.waitForExistence(timeout: DemoHome.patience))

        app.element(id: "rename-sheet").tap()
        let name = app.textFields["Name"]
        XCTAssertTrue(name.waitForExistence(timeout: DemoHome.patience))
        name.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: "Hallway".count) + "Corridor")
        back.tap()
        XCTAssertTrue(app.text("In this room").waitForExistence(timeout: DemoHome.patience))
        XCTAssertFalse(name.exists, "The light's name field went along to its room")
    }

    /// The presets are one row, each in a colour; the effects are put away until asked for.
    @MainActor
    func testEffectsAreClosedUntilAskedForAndPresetsAreOneRow() {
        let app = DemoHome.launch()
        open("Floor lamp", room: "Office", in: app)
        let effects = app.element(id: "effects")
        app.reveal(effects)
        XCTAssertEqual(effects.label, "Effect · None")
        XCTAssertEqual(effects.spokenValue, "Collapsed")
        XCTAssertFalse(app.buttons["Rainbow"].exists, "The effects are in view before they are asked for")
        effects.tap()
        XCTAssertTrue(app.buttons["Rainbow"].waitForExistence(timeout: DemoHome.patience))
        XCTAssertEqual(effects.spokenValue, "Expanded")
        effects.tap()
        XCTAssertTrue(app.buttons["Rainbow"].waitForNonExistence(timeout: DemoHome.patience))

        // Bedside left has whites: its presets stand side by side, not one under another.
        app.closeSheet()
        open("Bedside left", room: "Bedroom", in: app)
        let (bright, daylight) = (app.buttons["Bright"], app.buttons["Daylight"])
        XCTAssertTrue(bright.waitForExistence(timeout: DemoHome.patience))
        XCTAssertEqual(bright.frame.minY, daylight.frame.minY, accuracy: 1, "The presets are not in one row")
    }

    @MainActor
    func testRemovingALightNeedsASecondTapAndTheFirstOnlyArmsIt() {
        let app = DemoHome.launch()
        open("Kitchen", in: app)
        // Taking a light away is behind Details.
        XCTAssertFalse(app.element(id: "remove").exists)
        app.buttons["Details"].tap()
        let remove = app.element(id: "remove")
        app.reveal(remove)
        XCTAssertEqual(remove.label, "Remove this light")

        remove.tap()
        XCTAssertEqual(remove.label, "Tap again to confirm")
        XCTAssertNotNil(DemoHome.device("Pendant"), "One tap removed it")

        // Left alone for a few seconds, it disarms.
        RunLoop.current.run(until: Date().addingTimeInterval(3.6))
        XCTAssertEqual(remove.label, "Remove this light")
        XCTAssertNotNil(DemoHome.device("Pendant"))
    }
}
