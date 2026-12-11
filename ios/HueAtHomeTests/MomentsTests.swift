import Foundation
import Testing
@testable import HueAtHome

struct MomentsTests {
    @Test func theServersMomentsParseWithAndWithoutMilliseconds() throws {
        let with = try #require(Moments.parse("2026-12-11T10:15:30.250Z"))
        let without = try #require(Moments.parse("2026-12-11T10:15:30Z"))
        #expect(abs(with.timeIntervalSince(without) - 0.25) < 0.001)
        #expect(Moments.parse("yesterday") == nil && Moments.parse("") == nil)
    }

    @Test func aMomentIsWrittenTheWayTheServerReadsIt() throws {
        let date = Date(timeIntervalSince1970: 1_797_000_000.5)
        let text = Moments.text(date)
        #expect(text.hasSuffix("Z") && text.contains("."))
        #expect(Moments.parse(text) == date)
    }

    @Test func aClockIsWrittenInThePhonesWayWithSecondsWhenAsked() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        let uk = Locale(identifier: "en_GB")
        // A day in December at 09:05:07 UTC.
        let date = Date(timeIntervalSince1970: 1_796_947_200 + 9 * 3600 + 5 * 60 + 7)
        #expect(Moments.clock(date, locale: uk, calendar: calendar) == "09:05")
        #expect(Moments.clock(date, seconds: true, locale: uk, calendar: calendar) == "09:05:07")
    }
}
