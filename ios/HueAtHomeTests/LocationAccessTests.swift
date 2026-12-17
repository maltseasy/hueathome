import Foundation
import Testing
@testable import HueAtHome

/// What the phone still lets the app do, and what is said and done about each state. The settings of the phone are
/// the system's; these are the words and the next step.
struct LocationAccessTests {
    @Test func untouchedItIsAskedForWhileUsingFirst() {
        let missing = LocationAccess(permission: .notDetermined).missing
        #expect(missing?.step == .allow && missing?.button == "Allow location")
        #expect(missing?.text.contains("Always") == true)
    }

    @Test func whileUsingAsksOnceForAlwaysAndThenSendsToSettings() {
        let fresh = LocationAccess(permission: .whileUsing, askedAlways: false).missing
        #expect(fresh?.step == .allowAlways && fresh?.button == "Allow always")
        let spent = LocationAccess(permission: .whileUsing, askedAlways: true).missing
        #expect(spent?.step == .openSettings && spent?.button == "Open Settings")
        #expect(spent?.title == fresh?.title)
    }

    @Test func deniedGoesToSettingsAndRestrictedCanDoNothing() {
        let denied = LocationAccess(permission: .denied).missing
        #expect(denied?.step == .openSettings && denied?.button == "Open Settings")
        let restricted = LocationAccess(permission: .restricted).missing
        #expect(restricted?.step == nil && restricted?.button == nil)
    }

    @Test func alwaysWithoutPreciseLocationIsMissingItAndSaysSo() {
        let missing = LocationAccess(permission: .always, precise: false).missing
        #expect(missing?.title == "Precise Location is off" && missing?.step == .openSettings)
    }

    @Test func alwaysWithoutBackgroundRefreshIsMissingThat() {
        let missing = LocationAccess(permission: .always, backgroundRefresh: false).missing
        #expect(missing?.title == "Background App Refresh is off" && missing?.step == .openSettings)
    }

    @Test func alwaysPreciseAndRefreshedIsReady() {
        let access = LocationAccess(permission: .always)
        #expect(access.missing == nil && access.ready && access.canWatch)
    }

    @Test func onlyWhileUsingOrAlwaysCanWatchAtAll() {
        let states: [LocationAccess.Permission] = [.notDetermined, .restricted, .denied, .whileUsing, .always]
        #expect(states.map { LocationAccess(permission: $0).canWatch } == [false, false, false, true, true])
    }

    @Test func aHomeFenceTakesOnlyARealPlaceAndOneOfTheRadii() {
        #expect(HomeFence(latitude: 10, longitude: 20, radius: 1000) != nil)
        #expect(HomeFence(latitude: 10, longitude: 20, radius: 100) == nil, "Smaller than a boundary can be told")
        #expect(HomeFence(latitude: 10, longitude: 20, radius: 300) == nil)
        #expect(HomeFence(latitude: 91, longitude: 20) == nil)
        #expect(HomeFence(latitude: 10, longitude: -181) == nil)
        #expect(HomeFence(latitude: .nan, longitude: 20) == nil)
        #expect(HomeFence.radii == [250, 500, 1000] && HomeFence.defaultRadius == 250)
        #expect(HomeFence.radii.map(HomeFence.text) == ["250 m", "500 m", "1 km"])
    }

    @Test func insideIsArrivedAndOutsideIsLeft() {
        #expect(Crossing(.inside) == .arrive && Crossing(.outside) == .leave)
    }

    @Test func theHomeLocationIsKeptOnThePhoneAndComesBackAndGoes() throws {
        let defaults = try #require(UserDefaults(suiteName: "HomeFenceTests-\(UUID().uuidString)"))
        let settings = AppSettings(defaults: defaults)
        #expect(settings.home == nil)
        settings.setHome(HomeFence(latitude: 10, longitude: 20, radius: 250))
        #expect(AppSettings(defaults: defaults).home == HomeFence(latitude: 10, longitude: 20, radius: 250))
        settings.setHome(nil)
        #expect(AppSettings(defaults: defaults).home == nil)
    }

    @Test func theServerToTellIsTheOneInUseOrTheOneLeftWhileAnotherIsAsked() throws {
        let defaults = try #require(UserDefaults(suiteName: "HomeFenceTests-\(UUID().uuidString)"))
        let settings = AppSettings(defaults: defaults)
        #expect(settings.reachable == nil)
        let address = try #require(ServerAddress(typed: "mac-mini"))
        settings.use(address)
        #expect(settings.reachable == address)
        settings.askAgain()
        #expect(settings.address == nil && settings.reachable == address)
    }
}
