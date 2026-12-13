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
        #expect(Words.sees(reachable: false, state: ["occupied": true]) == "Sensor not answering")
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
        #expect(Words.presenceText(Presence(offAfterMs: 0)) == nothing)
        #expect(Words.presenceText(Presence(on: true)) == "On when someone comes in")
        #expect(Words.presenceText(Presence(on: true, offAfterMs: 0)) == "On when someone comes in")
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

    @Test func aRuleHasHoursOnlyWhenBothTimesAreSetAndNotEmpty() {
        #expect(Presence(on: true, from: "07:00", to: "23:00").hasHours)
        #expect(!Presence(on: true).hasHours)
        #expect(!Presence(on: true, from: "07:00").hasHours)
        #expect(!Presence(on: true, to: "23:00").hasHours)
        #expect(!Presence(on: true, from: "", to: "23:00").hasHours)
        #expect(!Presence(on: true, from: "07:00", to: "").hasHours)
    }
}
