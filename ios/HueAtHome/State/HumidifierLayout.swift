import Foundation

/// What the humidifier says and offers (web/Humidifier.jsx): the line on its tile, its three modes, and the
/// level each mode takes. Pure, so every word has a test.
enum HumidifierLayout {
    static let modes = [
        ChoiceOption(value: "manual", label: "Manual"),
        ChoiceOption(value: "auto", label: "Auto"),
        ChoiceOption(value: "sleep", label: "Sleep"),
    ]

    /// The word for a mode, or nil for one this build does not know.
    static func label(of mode: String) -> String? {
        modes.first { $0.value == mode }?.label
    }

    /// A humidifier that has said nothing of its mode is taken to be in Auto.
    static func shownMode(_ state: Values) -> String { state.mode ?? "auto" }

    /// What a humidifier is doing, for its tile: "41% · Auto to 50%", "41% · Mist 2", "Add water · 41%",
    /// "Humidity 41%".
    static func doing(_ device: Device) -> String {
        let state = device.state
        let now = state.humidity.map { "\(Words.number($0))%" }
        if state.tankEmpty { return (["Add water"] + [now].compactMap { $0 }).joined(separator: " · ") }
        if !state.on { return now.map { "Humidity \($0)" } ?? "Off" }
        let how: String?
        if state.mode == "manual" {
            how = state.mist.map { "Mist \($0)" }
        } else {
            let name = label(of: shownMode(state)) ?? "Auto"
            how = state.targetHumidity.map { "\(name) to \($0)%" }
        }
        return [now, how].compactMap { $0 }.joined(separator: " · ")
    }

    /// The level a mode takes: how much mist in Manual, the humidity to keep in Auto and Sleep. Auto and
    /// Sleep keep a target each.
    struct ModeLevel: Equatable {
        /// What it sets: `mist` or `targetHumidity`.
        var key: String
        var label: String
        var range: ClosedRange<Int>
        var value: Int?

        /// "3 of 6", "50%".
        func hint(_ value: Int) -> String { key == "mist" ? "\(value) of 6" : "\(value)%" }
        var text: String? { value.map(hint) }
    }

    static func level(mode: String, mist: Int?, targetHumidity: Int?) -> ModeLevel {
        mode == "manual"
            ? ModeLevel(key: "mist", label: "Mist", range: 1...6, value: mist)
            : ModeLevel(key: "targetHumidity", label: "Keep the room at", range: 30...90, value: targetHumidity)
    }
}

/// A humidifier's panel: the room's humidity, the tank, its mode and that mode's level (`HumidifierControls`).
struct HumidifierModel: Equatable {
    var ref: TargetRef
    /// To speak the controls: "Humidifier mist".
    var subject: String
    /// "41%", or "–%" while it has not said.
    var humidity: String
    var tankEmpty: Bool
    var mode: String
    var level: HumidifierLayout.ModeLevel

    /// As the page's notification says it: its title, then what follows.
    static let tankTitle = "The tank is empty."
    static let tankDetail = "It starts again once it is filled."
    static let tankSentence = tankTitle + " " + tankDetail

    init(_ device: Device) {
        ref = .device(device.id)
        subject = device.name
        humidity = "\(device.state.humidity.map(Words.number) ?? "–")%"
        tankEmpty = device.state.tankEmpty
        mode = HumidifierLayout.shownMode(device.state)
        level = HumidifierLayout.level(mode: mode, mist: device.state.mist, targetHumidity: device.state.targetHumidity)
    }
}
