import Foundation
import Testing
@testable import HueAtHome

/// The small rules of the sheet and of the page inside the app that are not layout: where the
/// wheel's handle stands, which of Colour and White shows, and which links leave the server.
struct SheetRulesTests {
    private func sheet(of device: Device) throws -> SheetModel {
        let target = try #require(Targets.resolve(.device(device.id), in: Snapshot(devices: [device])))
        return SheetLayout.sheet(for: target, edited: target)
    }

    /// The sheet of a light of the demo home.
    private func demo(_ name: String) throws -> SheetModel {
        let snapshot = try Fixtures.snapshot()
        let device = try #require(snapshot.devices.first { $0.name == name })
        let target = try #require(Targets.resolve(.device(device.id), in: snapshot))
        return SheetLayout.sheet(for: target, edited: target)
    }

    // ---- the wheel's handle ----

    @Test func theHandleStandsOnTheLightsColourAndInTheMiddleWithoutOne() {
        let pick = WheelPick()
        #expect(pick.shown(for: "#ff0000") == ColorMath.hueSaturation("#ff0000"))
        #expect(pick.shown(for: nil) == WheelPick.centre)
        #expect(pick.shown(for: "not a colour") == WheelPick.centre)
    }

    @Test func aFingerSendsTheColourItLandsOnAndTheHandleStaysUnderIt() {
        var pick = WheelPick()
        let finger = HueSaturation(hue: 200, saturation: 0.61)
        let sent = pick.move(to: finger, showing: "#ff0000")
        #expect(sent == ColorMath.hex(finger))
        // The store shows the colour that was sent: the handle is where the finger was, not
        // where that colour works back to.
        #expect(pick.shown(for: sent) == finger)
    }

    @Test func aFingerThatStaysOnOneColourSendsItOnce() {
        var pick = WheelPick()
        let finger = HueSaturation(hue: 120, saturation: 1)
        #expect(pick.move(to: finger, showing: "#ff0000") != nil)
        // The store still shows the colour from before the touch.
        #expect(pick.move(to: finger, showing: "#ff0000") == nil)
    }

    @Test func aFingerOnTheColourTheLightAlreadyShowsSendsNothing() throws {
        var pick = WheelPick()
        let green = try #require(ColorMath.hueSaturation("#00ff00"))
        #expect(pick.move(to: green, showing: "#00ff00") == nil)
    }

    @Test func aColourSetElsewhereTakesTheHandleFromTheFinger() {
        var pick = WheelPick()
        let finger = HueSaturation(hue: 200, saturation: 0.61)
        let sent = pick.move(to: finger, showing: nil)
        pick.follow(sent)
        #expect(pick.place == finger)
        pick.follow("#ff0000")
        #expect(pick.place == nil)
        #expect(pick.shown(for: "#ff0000") == ColorMath.hueSaturation("#ff0000"))
    }

    // ---- Colour or White ----

    @Test func aLightWithBothOpensOnWhatItShowsAndThenFollowsThePerson() throws {
        let showingColour = try demo("Desk lamp")
        #expect(ColorPanel.shownPane(chosen: nil, for: showingColour) == .color)
        #expect(ColorPanel.shownPane(chosen: .white, for: showingColour) == .white)

        let showingWhite = try sheet(of: .light("a", color: "#fdae66", kelvin: 2222))
        #expect(ColorPanel.shownPane(chosen: nil, for: showingWhite) == .white)
        #expect(ColorPanel.shownPane(chosen: .color, for: showingWhite) == .color)
    }

    @Test func aLightWithOnePaneShowsItWhateverWasChosenBefore() throws {
        let whiteOnly = try demo("Ceiling")
        #expect(!whiteOnly.canSetColor)
        #expect(ColorPanel.shownPane(chosen: .color, for: whiteOnly) == .white)

        let colourOnly = try sheet(of: .light("a", color: "#5000ff"))
        #expect(colourOnly.white == nil)
        #expect(ColorPanel.shownPane(chosen: .white, for: colourOnly) == .color)
    }

    // ---- links in the page inside the app ----

    @Test func linksWithinTheServerStayInTheApp() throws {
        let server = try #require(URL(string: "http://mac-mini:8787/"))
        for inside in ["http://mac-mini:8787/#automations", "http://MAC-MINI:8787/api/v1/home", "about:blank"] {
            let link = try #require(URL(string: inside))
            #expect(!WebView.leavesServer(link, from: server), "\(inside)")
        }
    }

    @Test func linksToAnotherHostOrPortLeaveForTheBrowser() throws {
        let server = try #require(URL(string: "http://mac-mini:8787/"))
        for outside in ["https://example.com/", "http://mac-mini/", "http://mac-mini:8788/", "https://mac-mini:8787/x"] {
            let link = try #require(URL(string: outside))
            // The last one keeps host and port: it is the same server, reached another way.
            #expect(WebView.leavesServer(link, from: server) == (outside != "https://mac-mini:8787/x"), "\(outside)")
        }
    }

    @Test func aServerOnTheUsualPortIsTheSameWithAndWithoutIt() throws {
        let server = try #require(URL(string: "http://mac-mini/"))
        let withPort = try #require(URL(string: "http://mac-mini:80/#settings"))
        #expect(!WebView.leavesServer(withPort, from: server))
    }
}
