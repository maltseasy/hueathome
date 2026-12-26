import Foundation

/// A number a slider sets: brightness, warmth, speed.
struct NumberField: Equatable {
    var name: String
    var range: ClosedRange<Int>
    var step = 1
    /// Nil while the device shows something else (a warmth while a colour shows).
    var value: Int?
    var unit: String?

    /// "70%", "2,700 K", "40"; nothing while there is no value.
    var text: String { value.map { Words.measure(Words.whole($0), unit) } ?? "" }
}

/// A control for each thing a light, a part of a lamp or a room can do (`Controls` in
/// web/LightSheet.jsx).
struct ControlsModel: Identifiable, Equatable {
    var ref: TargetRef
    /// Who these controls are for, to speak them: "Floor lamp ring brightness".
    var subject: String
    /// Nil for the target itself; a part, or a sensor's night light, has one, and its own switch.
    var name: String?
    var isOn: Bool
    var glow: Glow
    var brightness: NumberField?
    /// A white to pick, in steps of 50 K.
    var warmth: NumberField?
    /// The preset the light shows now, among those a white offers; nil while it shows none.
    var preset: String?
    var canColor: Bool
    /// Which pane shows first: White when the light shows a white, or can show nothing else.
    var opensOnWhite: Bool
    /// What the colour field and the swatches show.
    var color: String
    /// How many segments a ring has, and their colours; zero for a light that is not a ring.
    var segments: [String]
    var effects: [ChoiceOption]
    var effect: String
    var speed: NumberField?
    /// False for a lamp's effects, listed by themselves after its parts.
    var showsPower = true
    /// The room (or `all`) whose scenes are shown under the brightness: a room's panel and the whole home's.
    var scenes: String?

    var id: String { ref.kind.rawValue + ":" + ref.id + (showsPower ? "" : ":effects") }
    var hasRing: Bool { !segments.isEmpty }
    /// What the closed Effect row says it runs: "Effect · Rainbow" (`Effect` in web/LightSheet.jsx).
    var effectTitle: String { "Effect · \(Words.capitalised(effect))" }
    /// White and Colour are both offered.
    var picksMode: Bool { warmth != nil && canColor }
}

/// "Switch off in", in the panel of a light, a room or every light while it is on (`SwitchOff` in
/// web/LightSheet.jsx): a timer of the server's.
struct SwitchOffModel: Equatable {
    /// Its timer's name: "Desk lamp off".
    var name: String
    /// The timers that will switch it off, the next to ring first.
    var timers: [Automation]

    /// "Switches off at 23:45" while there is a timer, else "Switch off in".
    func title(locale: Locale = .current, calendar: Calendar = .current) -> String {
        guard let rings = timers.first?.when.at.flatMap(Moments.parse) else { return "Switch off in" }
        return "Switches off at \(Moments.clock(rings, locale: locale, calendar: calendar))"
    }
}

/// Everything the sheet shows for a light, a sensor, a humidifier, a room or every light (`LightSheet` in
/// web/LightSheet.jsx).
struct SheetModel: Equatable {
    var ref: TargetRef
    var title: String
    /// Under the title: the model, or how many of a room are on.
    var about: String
    var isSensor: Bool
    var reachable: Bool
    var isOn: Bool
    var glow: Glow
    /// The panel of a sensor: what it sees and measures, its last hour and what it reported.
    var sensor: SensorModel?
    /// The panel of a button: what it says, and what each press of it runs.
    var button: ButtonModel?
    /// The panel of a humidifier that answers: the humidity, its mode and that mode's level.
    var humidifier: HumidifierModel?
    /// While what the panel is about is on: never a sensor's or a humidifier's.
    var switchOff: SwitchOffModel?
    /// A device that does not answer, with what its connection says about why, when it says anything.
    var notAnswering: Bool
    var trouble: String?
    /// The target's own controls first, then one block for each part of a lamp, then a light's or room's effects.
    /// "Switch off in" comes after the first.
    var controls: [ControlsModel]
    /// The room whose presence rule this panel holds: a sensor's, or a room's that has a sensor.
    var presence: LightGroup?
    /// The room whose members to choose, when the panel is a room's.
    var room: LightGroup?
    /// "In this room", in a room's panel: a tile for each thing in it, which opens that.
    var inside: TilesModel?
    /// The room a device's panel goes back to: the one it is in, where it is not alone.
    var back: LightGroup?
    /// A device's own settings: the room it is in.
    var device: Device?
    /// The room a device is in now, if any.
    var inRoom: String?
    var aboutRows: [AboutRow]
    var removal: String?
    /// What the armed button says where removing takes automations with it.
    var removalCost: String?

    /// Every light: it has no Details and nothing to rename, and no tabs.
    var isWholeHome: Bool { device == nil && room == nil }
    /// The panel's two tabs: what is used, and behind the other what is only looked up or set once (where it is,
    /// what happened to it, what it is, and taking it away). A sensor's first is its readings, a button's its presses.
    var tabs: [ChoiceOption]? {
        isWholeHome
            ? nil
            : [
                ChoiceOption(value: "main", label: button != nil ? "Presses" : isSensor ? "Readings" : "Controls"),
                ChoiceOption(value: "details", label: "Details"),
            ]
    }
    /// A room with nothing in it yet opens on Details, where it is filled: there is nothing to control.
    var startsOnDetails: Bool { device == nil && room?.deviceIds.isEmpty == true }
}

/// A sensor, and how long its room waits before switching off while a light in it is on.
struct SensorModel: Equatable {
    var device: Device
    var offAfterMs: Int?
    /// Its room's rule, while a light in it answers and none is on.
    var off: Presence?
}

/// A button: what it says (its battery), and a line for each press (`Presses` in web/Automations.jsx).
struct ButtonModel: Equatable {
    var device: Device
    /// "Battery 100%", or "Button" ("Knob") until it has told one.
    var says: String
    var presses: [PressRow]

    /// Over its rows: a knob is turned as well.
    var heading: String { device.isKnob ? "When it is turned or pressed" : "When it is pressed" }
}

struct AboutRow: Equatable, Identifiable {
    var label: String
    var value: String
    var id: String { label }
}

/// A white for a purpose, one tap each, by the names Hue gives them: a white and how bright (`PRESETS` in
/// web/LightSheet.jsx).
struct WhitePreset: Equatable {
    var name: String
    var kelvin: Int
    var brightness: Int
}

enum SheetLayout {
    /// A white is picked in steps a finger can hit (`step` in web/LightSheet.jsx).
    static let kelvinStep = 50
    /// What a white's panel offers under its brightness, in the page's order (`PRESETS` in web/LightSheet.jsx).
    static let presets = [
        WhitePreset(name: "Daylight", kelvin: 6500, brightness: 100),
        WhitePreset(name: "Cool bright", kelvin: 4000, brightness: 100),
        WhitePreset(name: "Bright", kelvin: 2700, brightness: 100),
        WhitePreset(name: "Concentrate", kelvin: 4300, brightness: 100),
        WhitePreset(name: "Read", kelvin: 2900, brightness: 100),
        WhitePreset(name: "Relax", kelvin: 2200, brightness: 56),
        WhitePreset(name: "Dimmed", kelvin: 2700, brightness: 30),
        WhitePreset(name: "Nightlight", kelvin: 2000, brightness: 1),
    ]

    /// The preset the light shows now: its brightness, and the white nearest it can show (`Presets` in
    /// web/LightSheet.jsx). Both whites are held to what the light can show, so that a preset asked for beyond its
    /// range shows as chosen while the light is still being told, too.
    static func shownPreset(brightness: Int?, kelvin: Int?, in range: ClosedRange<Int>) -> String? {
        guard let brightness, let kelvin else { return nil }
        let held = { (white: Int) in min(range.upperBound, max(range.lowerBound, white)) }
        return presets.first { $0.brightness == brightness && abs(held(kelvin) - held($0.kelvin)) <= 60 }?.name
    }

    /// The page's swatches, by name (`SWATCHES` in web/LightSheet.jsx).
    static let swatches: [(name: String, hex: String)] = [
        ("Red", "#ff3b30"), ("Orange", "#ff9500"), ("Yellow", "#ffcc00"), ("Green", "#34c759"),
        ("Teal", "#00c7be"), ("Blue", "#0a84ff"), ("Indigo", "#5e5ce6"), ("Pink", "#ff2d92"),
    ]

    static func sheet(for target: ResolvedTarget, in snapshot: Snapshot) -> SheetModel {
        let device = target.device
        let sensor = device?.isSensor == true
        let room = snapshot.groups.first { group in
            group.id == target.ref.id && target.ref.kind == .group || group.deviceIds.contains(target.ref.id)
        }
        let watched = room.map { room in
            snapshot.devices.contains { $0.isPresence && room.deviceIds.contains($0.id) }
        } ?? false
        // A light of the room that is on, as the page has it: never a sensor's night light, nor a humidifier.
        let here = room.map { room in snapshot.devices.filter { room.deviceIds.contains($0.id) && $0.isLight && $0.reachable } } ?? []
        let lit = here.contains(where: \.isLit)
        let tops = room.map { room in snapshot.devices.filter { $0.parent == nil && room.deviceIds.contains($0.id) } } ?? []
        let inside = HomeLayout.tiles(tops, presence: room?.presence) { HomeLayout.offAt(snapshot.automations, of: $0) }
        let integration = snapshot.integrations.first { $0.id == device?.integration }
        let via = integration?.name
        let own = controls(for: target, name: sensor ? "Night light" : nil)
        // Whatever can be set has at least its switch (`Body` in web/LightSheet.jsx); a humidifier has its own.
        let settable = device?.isHumidifier != true && target.capabilities.values.contains(where: \.isWritable)
        let parts = target.reachable ? target.parts.map { part in
            controls(for: resolvedPart(part, lamp: target), name: Words.partName(part, of: target.name, among: target.parts))
        } : []
        // Effects come after "Switch off in" and a lamp's parts, which would else be screens down under them; a
        // sensor's night light keeps its own.
        var main = own
        main.scenes = target.ref.kind == .group ? target.ref.id : nil
        var after: [ControlsModel] = []
        if !sensor && !own.effects.isEmpty {
            var effects = own
            effects.showsPower = false
            effects.brightness = nil
            effects.warmth = nil
            effects.canColor = false
            effects.segments = []
            effects.speed = nil
            after = [effects]
            main.effects = []
        }
        return SheetModel(
            ref: target.ref,
            title: target.name,
            about: device.map { $0.model ?? via ?? "" } ?? HomeLayout.said(target.members),
            isSensor: sensor,
            reachable: target.reachable,
            isOn: target.state.on,
            glow: Glow(device.map { [$0] } ?? target.members),
            sensor: device.flatMap {
                $0.isSensor && !$0.isButton
                    ? SensorModel(
                        device: $0, offAfterMs: lit ? room?.presence?.offAfterMs : nil,
                        off: !here.isEmpty && !lit ? room?.presence : nil)
                    : nil
            },
            button: device.flatMap {
                $0.isButton ? ButtonModel(device: $0, says: SensorLayout.headline($0), presses: AutomationsLayout.presses(of: $0, in: snapshot)) : nil
            },
            humidifier: device.flatMap { $0.isHumidifier && $0.reachable ? HumidifierModel($0) : nil },
            switchOff: target.reachable && target.state.on && !sensor && device?.isHumidifier != true
                ? SwitchOffModel(
                    name: NameField.limited("\(target.name) off"),
                    timers: AutomationsLayout.offTimers(
                        snapshot.automations, of: AutomationsLayout.timedIds(target.ref, in: snapshot)))
                : nil,
            notAnswering: device != nil && !target.reachable,
            // Only what a connection that is not working says: else its note is about something else.
            trouble: device != nil && !target.reachable && integration?.status != "ok"
                ? integration?.message.flatMap { $0.isEmpty ? nil : $0 } : nil,
            controls: target.reachable && settable ? [main] + parts + after : parts,
            presence: (device?.isPresence == true || target.group != nil) && watched ? room : nil,
            room: target.group,
            inside: target.group != nil && !inside.isEmpty ? inside : nil,
            back: device != nil && tops.count > 1 ? room : nil,
            device: device,
            inRoom: device.flatMap { device in snapshot.groups.first { $0.deviceIds.contains(device.id) }?.id },
            aboutRows: device.map { about($0, via: via) } ?? [],
            removal: removal(for: target),
            removalCost: removalCost(removing: target.ref, in: snapshot))
    }

    /// What removing costs besides: the server takes along every automation with a step for what goes or, for a
    /// button, that waits for its presses, and a lamp goes with its parts.
    static func removalCost(removing ref: TargetRef, in snapshot: Snapshot) -> String? {
        let parts = ref.kind == .device ? snapshot.devices.filter { $0.parent == ref.id }.map(\.id) : []
        return alsoDeletes(snapshot.automations, Set([ref.id] + parts))
    }

    /// What deleting a room, a scene or a scene collection, or removing a device and its parts, takes along: what the
    /// armed button says (`alsoDeletes` in web/api.js). A scene goes with the automations that show it or keep the
    /// lights in it.
    static func alsoDeletes(_ automations: [Automation], _ ids: Set<String>) -> String? {
        let lost = automations.count { automation in
            ids.contains(automation.when.button ?? "")
                || AutomationsLayout.steps(automation).contains { step in
                    [step.device ?? step.group ?? step.collection, step.shows, step.keeps].contains { $0.map(ids.contains) == true }
                }
        }
        return lost == 0 ? nil : "Tap again: also deletes \(Words.plural(lost, "automation"))"
    }

    // ---- a device that does not answer ----

    /// What the notice says of a device that does not answer (`Silent` in web/LightSheet.jsx): since when, if the
    /// history says, and what to look at: what its connection says is wrong, else where the trouble with a light
    /// or humidifier usually is. A sensor gets no such hint.
    static func awayText(
        _ device: Device, trouble: String?, past: [HistoryEntry], now: Date = .now, calendar: Calendar = .current,
        locale: Locale = .current
    ) -> String? {
        // The latest word on whether it answers: an `away` before a `back` was another absence.
        let last = past.first { $0.device == device.id && ($0.what == "away" || $0.what == "back") }
        var since: String?
        if let last, last.what == "away" {
            var when = HistoryLayout.when(last.at, now: now, calendar: calendar, locale: locale)
            if when.hasPrefix("Yesterday") { when = "y" + when.dropFirst() }
            since = "Since \(when)."
        }
        let wired = ["hue", "zigbee"].contains(device.integration)
        let check = wired ? "Check its wall switch is on." : "Check it has power and is on the Wi-Fi."
        let words = [since, trouble ?? (device.isSensor ? nil : check)].compactMap { $0 }.joined(separator: " ")
        return words.isEmpty ? nil : words
    }

    // ---- what a room holds ----

    /// The order the choices of what is in a room are shown in: what is in it, what is in no room, what is in
    /// another. Taken once, as the panel opens, so a tap moves no choice from under the finger.
    static func roomOrder(_ room: LightGroup, in snapshot: Snapshot) -> [String] {
        let elsewhere = Set(snapshot.groups.filter { $0.id != room.id }.flatMap(\.deviceIds))
        func rank(_ device: Device) -> Int {
            room.deviceIds.contains(device.id) ? 0 : elsewhere.contains(device.id) ? 2 : 1
        }
        return snapshot.devices.filter { $0.parent == nil }
            .sorted { rank($0) != rank($1) ? rank($0) < rank($1) : HomeLayout.byName($0, $1) }
            .map(\.id)
    }

    /// Every light and sensor a room can hold, in `order` (anything new after it), one in another room saying
    /// which: a tap takes it out of there.
    static func roomChoices(_ room: LightGroup, chosen: Set<String>, order: [String], in snapshot: Snapshot) -> [ChoiceOption] {
        let devices = snapshot.devices.filter { $0.parent == nil }
        let listed =
            order.compactMap { id in devices.first { $0.id == id } }
            + devices.filter { !order.contains($0.id) }.sorted(by: HomeLayout.byName)
        return listed.map { device in
            let other = snapshot.groups.first { $0.id != room.id && $0.deviceIds.contains(device.id) }
            let label = chosen.contains(device.id) ? device.name : [device.name, other?.name].compactMap { $0 }.joined(separator: " · ")
            return ChoiceOption(value: device.id, label: label)
        }
    }

    /// A humidifier has none: it comes back with the next word from Dreo, and leaves by leaving the account.
    private static func removal(for target: ResolvedTarget) -> String? {
        if let device = target.device {
            return device.isHumidifier ? nil : "Remove this \(device.isButton ? "button" : device.isSensor ? "sensor" : "light")"
        }
        return target.group != nil ? "Delete room" : nil
    }

    /// A part counts as lit only while its lamp is too (`Targets.resolve` does the same).
    private static func resolvedPart(_ part: Device, lamp: ResolvedTarget) -> ResolvedTarget {
        ResolvedTarget(
            ref: .device(part.id), name: part.name, capabilities: part.capabilities, state: part.state,
            lit: part.isLit && lamp.lit, reachable: part.reachable, device: part)
    }

    /// A control for each thing the target can do. A target with a `name` is one part of something
    /// bigger: its own switch on a line, and its controls only while it is on.
    static func controls(for target: ResolvedTarget, name: String? = nil) -> ControlsModel {
        let capabilities = target.capabilities
        let state = target.state
        let canColor = capabilities["color"].isWritable
        let kelvin = capabilities["kelvin"]
        let colors = state.segments ?? []
        let warmth = kelvin.isWritable
            ? number("kelvin", kelvin, value: state.kelvin, step: kelvinStep, fallback: 2000...6500) : nil
        let count = capabilities["segments"].isWritable ? Int(capabilities["segments"]?.count ?? 0) : 0
        let ring = count == 0 ? [] : colors.count == count ? colors : Array(repeating: state.color ?? "#ffffff", count: count)
        return ControlsModel(
            ref: target.ref,
            subject: target.name,
            name: name,
            isOn: target.lit,
            glow: Glow(target.device.map { [$0] } ?? target.members),
            brightness: capabilities["brightness"].isWritable
                ? number("brightness", capabilities["brightness"], value: state.brightness, fallback: 1...100) : nil,
            warmth: warmth,
            preset: warmth.flatMap { shownPreset(brightness: state.brightness, kelvin: state.kelvin, in: $0.range) },
            canColor: canColor,
            opensOnWhite: state.kelvin != nil || !canColor,
            color: state.color ?? "#ffffff",
            segments: ring,
            effects: capabilities["effect"].isWritable
                ? (capabilities["effect"]?.values ?? []).map { ChoiceOption(value: $0, label: Words.capitalised($0)) } : [],
            effect: state.effect ?? "none",
            speed: capabilities["speed"].isWritable
                ? number("speed", capabilities["speed"], value: state.speed, fallback: 0...100) : nil)
    }

    private static func number(
        _ name: String, _ capability: Capability?, value: Int?, step: Int = 1, fallback: ClosedRange<Int>
    ) -> NumberField {
        let low = Int(capability?.min ?? Double(fallback.lowerBound))
        let high = max(low, Int(capability?.max ?? Double(fallback.upperBound)))
        return NumberField(name: name, range: low...high, step: step, value: value, unit: capability?.unit)
    }

    private static func about(_ device: Device, via: String?) -> [AboutRow] {
        var rows: [AboutRow] = []
        func add(_ label: String, _ value: String?) {
            if let value, !value.isEmpty { rows.append(AboutRow(label: label, value: value)) }
        }
        add("Model", device.model)
        add("Connected by", via)
        // `zigbee:0017880100000003`: only what follows the brand is the address.
        add("Address", device.address.map { $0.drop { $0 != ":" }.dropFirst().uppercased() })
        if let kelvin = device.capabilities["kelvin"] {
            add("Whites", "\(Words.whole(Int(kelvin.min ?? 0))) to \(Words.whole(Int(kelvin.max ?? 0))) K")
        }
        if device.capabilities["color"].isWritable { add("Colour", "Yes") }
        return rows
    }
}
