import Foundation

/// What this phone lets the app know of where it is, and what is still wanted for it to tell when the phone
/// leaves and comes home with the app closed: Always, Precise Location, and Background App Refresh. Pure: the
/// words and the next step for each state, whatever the system says.
struct LocationAccess: Equatable {
    enum Permission: Equatable {
        case notDetermined
        /// Parental limits or a profile: the person cannot change it here.
        case restricted
        case denied
        case whileUsing
        case always
    }

    /// What can be done about what is missing.
    enum Step: Equatable {
        /// Ask: Location, While Using the app (the first prompt iOS gives).
        case allow
        /// Ask once more, for Always: iOS lets an app ask only once.
        case allowAlways
        /// The Settings page of this app: nothing else can change it now.
        case openSettings
    }

    /// What is missing, in a title and a sentence, and what to do about it.
    struct Missing: Equatable {
        var title: String
        var text: String
        /// The button's words; nil where there is nothing to do.
        var button: String?
        var step: Step?
    }

    var permission: Permission
    /// Precise Location is on (not just an area).
    var precise = true
    /// Background App Refresh is on, which iOS needs to start an app that is not running.
    var backgroundRefresh = true
    /// The one ask for Always has been spent.
    var askedAlways = false

    /// Whether the phone can be told apart from where home is, in the foreground at least.
    var canWatch: Bool { permission == .whileUsing || permission == .always }

    /// Whether the app is told with it closed too.
    var ready: Bool { missing == nil }

    /// Nil when nothing is missing.
    var missing: Missing? {
        switch permission {
        case .notDetermined:
            return Missing(
                title: "Location is not allowed yet",
                text:
                    "Lights has to know where this phone is, also when the app is closed, to tell your server when you leave and come home. Choose Always when iOS asks.",
                button: "Allow location", step: .allow)
        case .restricted:
            return Missing(
                title: "Location is restricted",
                text: "This phone does not let Lights use Location. It cannot be changed here.", button: nil, step: nil)
        case .denied:
            return Missing(
                title: "Location is off",
                text: "Turn Location on for Lights in Settings and choose Always, to tell when you leave and come home.",
                button: "Open Settings", step: .openSettings)
        case .whileUsing:
            return Missing(
                title: "Only while the app is open",
                text: askedAlways
                    ? "To tell when you leave with the app closed, set Location to Always for Lights in Settings."
                    : "To tell when you leave with the app closed, Lights needs Location set to Always.",
                button: askedAlways ? "Open Settings" : "Allow always", step: askedAlways ? .openSettings : .allowAlways)
        case .always:
            if !precise {
                return Missing(
                    title: "Precise Location is off",
                    text: "The edge of home cannot be told from an area. Turn Precise Location on for Lights in Settings.",
                    button: "Open Settings", step: .openSettings)
            }
            if !backgroundRefresh {
                return Missing(
                    title: "Background App Refresh is off",
                    text: "iOS does not start Lights when it is closed, so nothing is told. Turn it on for Lights in Settings.",
                    button: "Open Settings", step: .openSettings)
            }
            return nil
        }
    }
}
