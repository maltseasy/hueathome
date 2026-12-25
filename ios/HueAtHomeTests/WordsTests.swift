import Foundation
import Testing
@testable import HueAtHome

/// The words every screen shares, as the page says them (web/api.js, Sensor.jsx).
struct WordsTests {
    private let uk = Locale(identifier: "en_GB")

    @Test func aSensorSaysWhetherItSeesSomeone() {
        #expect(Words.sees(reachable: true, state: ["occupied": true]) == "Someone there")
        #expect(Words.sees(reachable: true, state: ["occupied": false]) == "No one there")
        #expect(Words.sees(reachable: true, state: [:]) == "No reading yet")
        #expect(Words.sees(reachable: true, state: ["occupied": .null]) == "No reading yet")
        #expect(Words.sees(reachable: false, state: ["occupied": true]) == "Sensor unreachable")
    }

    @Test func aDoorSaysWhetherItIsOpen() {
        #expect(Words.sees(.door("d", open: true)) == "Door open")
        #expect(Words.sees(.door("d")) == "Door closed")
        #expect(Words.sees(reachable: true, state: ["occupied": true], door: true) == "Door open")
        #expect(Words.sees(reachable: true, state: [:], door: true) == "No reading yet")
        #expect(Words.sees(reachable: false, state: ["occupied": true], door: true) == "Sensor unreachable")
        #expect(Device.door("d").isDoor && Device.door("d").isPresence && !Device.sensor("s").isDoor)
    }

    @Test func aPressIsWhatAHandDoesAndAnotherKeepsItsOwnName() {
        #expect(
            ["rotate_left", "rotate_right", "single", "double", "hold", "long_press"].map { Words.pressed($0, by: nil) }
                == ["Turn left", "Turn right", "Press once", "Press twice", "Press and hold", "Press long press"])
        // Pushed in and turned is a knob's words only: on a remote that is no knob they are keys of their own.
        let knob = Device.button("k", presses: ["single", "rotate_left", "color_temperature_step_up"])
        let remote = Device.button("r", presses: ["on", "color_temperature_step_up"])
        #expect(knob.isKnob && !remote.isKnob)
        #expect(
            ["color_temperature_step_down", "color_temperature_step_up"].map { Words.pressed($0, by: knob) }
                == ["Push and turn left", "Push and turn right"])
        #expect(Words.pressed("color_temperature_step_up", by: remote) == "Press color temperature step up")
        #expect(Words.pressed("color_temperature_step_up", by: nil) == "Press color temperature step up")
        // A row leads with the first word, large, and the rest small.
        #expect(Words.pressedParts("rotate_left", by: nil) == ("Turn", "left"))
        #expect(Words.pressedParts("hold", by: nil) == ("Press", "and hold"))
        #expect(Words.pressedParts("color_temperature_step_down", by: knob) == ("Push", "and turn left"))
        #expect(Words.pressedParts("color_temperature_step_up", by: remote) == ("Press", "color temperature step up"))
        #expect(Words.pressedParts("long_press", by: nil) == ("Press", "long press"))
    }

    @Test func aKeyOfARemoteWithSeveralIsSaidByItsNumberAndWhatWasDone() {
        let said = ["single_button_1", "double_button_2", "triple_button_3", "long_button_4", "2_double", "button_2_double", "hold_3"]
        #expect(
            said.map { Words.pressed($0, by: nil) } == [
                "Key 1, press once", "Key 2, press twice", "Key 3, press three times", "Key 4, press and hold",
                "Key 2, press twice", "Key 2, press twice", "Key 3, press and hold",
            ])
        #expect(Words.pressedParts("single_button_1", by: nil) == ("Key 1", "Press once"))
        #expect(Words.pressedParts("long_button_4", by: nil) == ("Key 4", "Press and hold"))
        // What names no key keeps its own name.
        #expect(Words.pressed("single_button", by: nil) == "Press single button")
        #expect(Words.pressedParts("release_button_1", by: nil) == ("Press", "release button 1"))
    }

    /// A part keeps the name its lamp had when it was first seen, so the lamp's name now is not in it
    /// (`partName` in web/LightSheet.jsx).
    @Test func aPartIsNamedByTheWordsItDoesNotShareWithTheLampsOtherParts() {
        let parts = [
            Device.part("p1", of: "lamp", name: "Floor lamp ripple"),
            .part("p2", of: "lamp", name: "Floor lamp ring"),
            .part("p3", of: "lamp", name: "Floor lamp lower light"),
        ]
        // The lamp is called something else now; its parts still carry the old name.
        #expect(parts.map { Words.partName($0, of: "Govee ripple lamp", among: parts) } == ["Ripple", "Ring", "Lower light"])
        #expect(parts.map { Words.partName($0, of: "Floor lamp", among: parts) } == ["Ripple", "Ring", "Lower light"])
    }

    @Test func eachPartKeepsAtLeastOneWordAndAWordIsSharedOnlyFromTheFront() {
        // "Floor lamp" is all of one name: only "Floor" is shared by all.
        let uneven = [Device.part("a", of: "l", name: "Floor lamp"), .part("b", of: "l", name: "Floor lamp ring")]
        #expect(uneven.map { Words.partName($0, of: "Lamp", among: uneven) } == ["Lamp", "Lamp ring"])
        // A word that is the same further in, not at every part's front, is kept.
        let apart = [Device.part("a", of: "l", name: "Left ring"), .part("b", of: "l", name: "Right ring")]
        #expect(apart.map { Words.partName($0, of: "Lamp", among: apart) } == ["Left ring", "Right ring"])
        // Words are told apart by case: nothing is shared here, so each is as it is.
        let cased = [Device.part("a", of: "l", name: "Floor ring"), .part("b", of: "l", name: "floor lamp")]
        #expect(cased.map { Words.partName($0, of: "Lamp", among: cased) } == ["Floor ring", "Floor lamp"])
    }

    @Test func aLampWithOnePartTakesItsOwnNameOffTheFrontOfIt() {
        let ring = Device.part("p", of: "lamp", name: "Floor lamp ring")
        #expect(Words.partName(ring, of: "Floor lamp", among: [ring]) == "Ring")
        // Renamed since, there is no lamp name in it to take off.
        #expect(Words.partName(ring, of: "Govee ripple lamp", among: [ring]) == "Floor lamp ring")
        // Only the first of the lamp's name is taken, as the page's `replace` does; with no parts to compare, too.
        let twice = Device.part("p", of: "lamp", name: "ring a ring b")
        #expect(Words.partName(twice, of: "ring", among: [twice]) == "A ring b")
        #expect(Words.partName(twice, of: "ring", among: []) == "A ring b")
    }

    @Test func aWaitIsInSecondsMinutesOrHoursRoundedAsThePageRounds() {
        let cases: [(Int, String)] = [
            (0, "0 s"), (499, "0 s"), (500, "1 s"), (10_000, "10 s"), (59_499, "59 s"), (59_500, "1 min"),
            (90_000, "2 min"), (300_000, "5 min"), (3_570_000, "1 hour"), (3_600_000, "1 hour"),
            (5_400_000, "1 h 30 min"), (7_200_000, "2 hours"), (9_000_000, "2 h 30 min"),
        ]
        for (ms, words) in cases { #expect(Words.duration(ms: ms) == words, "\(ms) ms") }
    }

    @Test func aWholeNumberIsGroupedAsThePhoneGroupsIt() {
        #expect(Words.whole(2700, locale: uk) == "2,700")
        #expect(Words.whole(1004, locale: uk) == "1,004")
        #expect(Words.whole(999, locale: uk) == "999")
        #expect(Words.whole(-2, locale: uk) == "-2")
    }

    @Test func aNumberTheServerSentIsPrintedAsThePagePrintsIt() {
        #expect(Words.plain(44) == "44")
        #expect(Words.plain(44.5) == "44.5")
        #expect(Words.plain("x") == "")
        #expect(Words.plain(.null) == "")
    }

    @Test func aWordFromTheServerIsCapitalisedWithSpaces() {
        #expect(Words.capitalised("candle") == "Candle")
        #expect(Words.capitalised("slow_fade") == "Slow fade")
    }

    @Test func aRoomsPresenceRuleIsPutInTheWordsOfThePage() {
        let nothing = "Does nothing when someone comes or goes"
        #expect(Words.presenceText(nil) == nothing)
        #expect(Words.presenceText(Presence()) == nothing)
        #expect(Words.presenceText(Presence(on: true)) == "On when someone comes in")
        // A wait of none is off at once.
        #expect(Words.presenceText(Presence(offAfterMs: 0)) == "Off once no one is there")
        #expect(Words.presenceText(Presence(on: true, offAfterMs: 0)) == "On when someone comes in, off once no one is there")
        // Hours only when both are set, and neither is empty.
        #expect(Words.presenceText(Presence(on: true, from: "22:00")) == "On when someone comes in")
        #expect(Words.presenceText(Presence(on: true, from: "22:00", to: "")) == "On when someone comes in")
        let hours = Presence(on: true, from: "22:00", to: "06:00", offAfterMs: 300_000)
        #expect(
            Words.presenceText(hours, locale: Locale(identifier: "en_GB"))
                == "On when someone comes in between 22:00 and 06:00, off after 5 min with no one")
        // Times are written as the phone writes them.
        #expect(Words.presenceText(hours, locale: Locale(identifier: "en_US")).contains("between 10:00"))
        #expect(Words.presenceText(Presence(on: true, offAfterMs: 10_000)) == "On when someone comes in, off after 10 s with no one")
        #expect(Words.presenceText(Presence(offAfterMs: 3_600_000)) == "Off after 1 hour with no one")
        #expect(Words.presenceText(Presence(offAfterMs: 5_400_000)) == "Off after 1 h 30 min with no one")
        var dark = hours
        dark.darkBelowLx = 10
        #expect(
            Words.presenceText(dark, locale: Locale(identifier: "en_GB"))
                == "On when someone comes in between 22:00 and 06:00 and it is under 10 lx, off after 5 min with no one")
        // A limit says nothing while the rule switches nothing on.
        #expect(Words.presenceText(Presence(offAfterMs: 3_600_000, darkBelowLx: 10)) == "Off after 1 hour with no one")
    }

    @Test func aRoomOnlyDoorsWatchHasItsRuleInADoorsWords() {
        #expect(Words.presenceText(nil, door: true) == "Does nothing when the door opens or closes")
        #expect(Words.presenceText(Presence(on: true), door: true) == "On when the door opens")
        #expect(Words.presenceText(Presence(on: true, offAfterMs: 0), door: true) == "On when the door opens, off as it closes")
        #expect(
            Words.presenceText(Presence(on: true, offAfterMs: 300_000), door: true)
                == "On when the door opens, off 5 min after it closes")
        // A rule that only switches off names the door: nothing before it has.
        #expect(Words.presenceText(Presence(offAfterMs: 0), door: true) == "Off as the door closes")
        #expect(Words.presenceText(Presence(offAfterMs: 10_000), door: true) == "Off 10 s after the door closes")
        #expect(Words.presenceText(Presence(offAfterMs: 300_000), door: true) == "Off 5 min after the door closes")
        let hours = Presence(on: true, from: "22:00", to: "06:00", offAfterMs: 0, darkBelowLx: 10)
        #expect(
            Words.presenceText(hours, door: true, locale: Locale(identifier: "en_GB"))
                == "On when the door opens between 22:00 and 06:00 and it is under 10 lx, off as it closes")
    }

    @Test func aRuleHasHoursOnlyWhenBothTimesAreSetAndNotEmpty() {
        #expect(Presence(on: true, from: "07:00", to: "23:00").hasHours)
        #expect(!Presence(on: true).hasHours)
        #expect(!Presence(on: true, from: "07:00").hasHours)
        #expect(!Presence(on: true, to: "23:00").hasHours)
        #expect(!Presence(on: true, from: "", to: "23:00").hasHours)
        #expect(!Presence(on: true, from: "07:00", to: "").hasHours)
    }
}
