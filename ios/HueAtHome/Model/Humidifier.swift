import Foundation

/// A humidifier as the page has it (web/Humidifier.jsx): its modes, what it is doing in a line, and the one
/// level its mode takes. One copy for its tile, its panel, its row in Settings, its history and an automation.
/// A change to it goes through `LiveStore.set`, which switches one that is off on as well, as the page's panel
/// does.
enum Humidifier {
    /// Every mode, in the order its switch shows them (`MODES`).
    static let modes = [
        ChoiceOption(value: "manual", label: "Manual"), ChoiceOption(value: "auto", label: "Auto"),
        ChoiceOption(value: "sleep", label: "Sleep"),
    ]

    /// A mode's name, or nil for none or one this app does not know (`MODES.find`).
    static func name(of mode: String?) -> String? { modes.first { $0.value == mode }?.label }

    /// A mode's name; none, or one this app does not know, is named Auto (`named`).
    static func label(_ mode: String?) -> String { name(of: mode) ?? "Auto" }

    /// The mode its switch shows: the one it reports, else Auto.
    static func shown(_ state: Values) -> String { state.mode ?? "auto" }

    /// "Humidity 45%", once it has said.
    static func humidity(_ device: Device) -> String? {
        device.state.humidity.map { "Humidity " + Words.plain(.number($0)) + "%" }
    }

    /// What it is doing, in a line for its tile and its row in Settings (`doing`): "45% · Auto to 50%",
    /// "45% · Mist 3", "Add water · 45%", "Humidity 45%" or "Off".
    static func doing(_ device: Device) -> String {
        let state = device.state
        let now = state.humidity.map { Words.plain(.number($0)) + "%" }
        if state.tankEmpty { return (["Add water"] + [now].compactMap { $0 }).joined(separator: " · ") }
        guard state.on else { return humidity(device) ?? "Off" }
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
        /// What its title says after its label; without a value its lowest, where its slider starts.
        var shown: String { hint(value ?? range.lowerBound) }
    }

    static func level(mode: String, mist: Int?, targetHumidity: Int?) -> Level {
        mode == "manual"
            ? Level(key: "mist", label: "Mist", range: 1...6, value: mist)
            : Level(key: "targetHumidity", label: "Keep the room at", range: 30...90, value: targetHumidity)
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
    var level: Humidifier.Level

    /// As the page's notification says it: its title, then what follows.
    static let tankTitle = "The tank is empty."
    static let tankDetail = "It starts again once it is filled."

    init(_ device: Device) {
        ref = .device(device.id)
        subject = device.name
        humidity = (device.state.humidity.map { Words.plain(.number($0)) } ?? "–") + "%"
        tankEmpty = device.state.tankEmpty
        mode = Humidifier.shown(device.state)
        level = Humidifier.level(mode: mode, mist: device.state.mist, targetHumidity: device.state.targetHumidity)
    }
}
