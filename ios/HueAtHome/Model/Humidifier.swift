import Foundation

/// A humidifier as the page has it (web/Humidifier.jsx): its modes, what it is doing in a line, and the one
/// level its mode takes. One copy for its tile, its panel, its row in Settings and an automation. A change
/// to it goes through `LiveStore.set`, which switches one that is off on as well, as the page's panel does.
enum Humidifier {
    struct Mode: Equatable, Identifiable {
        var value: String
        var label: String
        var id: String { value }
    }

    /// Every mode, in the order its switch shows them (`MODES`).
    static let modes = [
        Mode(value: "manual", label: "Manual"), Mode(value: "auto", label: "Auto"), Mode(value: "sleep", label: "Sleep"),
    ]

    /// A mode's name; none, or one this app does not know, is named Auto.
    static func label(_ mode: String?) -> String { modes.first { $0.value == mode }?.label ?? "Auto" }

    /// The mode its switch shows: the one it reports, else Auto.
    static func shown(_ state: Values) -> String { state.mode ?? "auto" }

    /// What it is doing, in a line for its tile and its row in Settings (`doing`): "45% · Auto to 50%",
    /// "45% · Mist 3", "Add water · 45%", "Humidity 45%" or "Off".
    static func doing(_ device: Device) -> String {
        let state = device.state
        let now = state.humidity.map { Words.plain(.number($0)) + "%" }
        if state.tankEmpty { return (["Add water"] + [now].compactMap { $0 }).joined(separator: " · ") }
        guard state.on else { return now.map { "Humidity \($0)" } ?? "Off" }
        let how =
            state.mode == "manual"
            ? state.mist.map { "Mist \($0)" } ?? label(state.mode)
            : state.targetHumidity.map { "\(label(state.mode)) to \($0)%" } ?? label(state.mode)
        return [now, how].compactMap { $0 }.joined(separator: " · ")
    }

    /// The one level a mode takes, as its slider shows it (`ModeLevel`): how much mist in Manual, the humidity
    /// to keep in Auto and Sleep (each keeps a target of its own).
    struct Level: Equatable {
        /// What a change to it sets: `mist` or `targetHumidity`.
        var key: String
        var label: String
        var range: ClosedRange<Int>
        var value: Int?

        /// "3 of 6", "50%": what it is set to, also while a finger moves it.
        func hint(_ value: Int) -> String { key == "mist" ? "\(value) of 6" : "\(value)%" }
        /// "Mist · 3 of 6", "Keep the room at · 50%": its title. Without a value it starts at its lowest.
        var text: String { "\(label) · \(hint(value ?? range.lowerBound))" }
    }

    static func level(mode: String, state: Values) -> Level {
        mode == "manual"
            ? Level(key: "mist", label: "Mist", range: 1...6, value: state.mist)
            : Level(key: "targetHumidity", label: "Keep the room at", range: 30...90, value: state.targetHumidity)
    }
}
