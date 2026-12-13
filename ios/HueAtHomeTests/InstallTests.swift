import Foundation
import Testing
@testable import HueAtHome

/// When a copy installed with a free Apple Account stops opening, which the Simulator's build cannot show.
struct InstallTests {
    private let british = Locale(identifier: "en_GB")
    private var utc: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }
    private func date(_ iso: String) -> Date { Moments.parse(iso)! }

    /// As a provisioning profile is: a property list in the clear inside a signature.
    @Test func theExpiryIsReadFromTheProfile() {
        let list = #"<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>"#
            + "<key>ExpirationDate</key><date>2026-12-19T03:28:00Z</date></dict></plist>"
        let profile = Data([0x30, 0x82, 0xFF, 0x00]) + Data(list.utf8) + Data([0x00, 0xA1, 0xFF])
        #expect(Install.expiry(in: profile) == date("2026-12-19T03:28:00.000Z"))
        #expect(Install.expiry(in: Data("not a profile".utf8)) == nil)
        #expect(Install.expiry(in: Data("<?xml with no end".utf8)) == nil)
    }

    @Test func theDayIsWrittenOut() {
        #expect(Install.day(date("2026-12-19T03:28:00.000Z"), locale: british, calendar: utc) == "Saturday 19 December")
    }

    @Test func homeSaysSoOnlyInTheLastDayAndAHalf() {
        func notice(_ expiry: String, at now: String = "2026-12-18T10:00:00.000Z") -> String? {
            Install.notice(date(expiry), now: date(now), locale: british, calendar: utc)
        }
        #expect(notice("2026-12-19T22:00:00.000Z") == nil)  // 36 hours exactly
        #expect(notice("2026-12-19T21:59:00.000Z") == "This app stops opening tomorrow. Reinstall it from the Mac.")
        #expect(notice("2026-12-18T23:00:00.000Z") == "This app stops opening today. Reinstall it from the Mac.")
        // Late in the evening 36 hours reach the day after tomorrow, which is then named.
        #expect(
            notice("2026-12-20T06:00:00.000Z", at: "2026-12-18T23:00:00.000Z")
                == "This app stops opening on Sunday. Reinstall it from the Mac.")
    }
}
