import SwiftUI

/// What a room does when its sensor sees someone come, and when it has seen no one for a while
/// (`Presence` in web/Sensor.jsx). The server runs it; this only sets it. In a room's panel, a sensor's,
/// and in Automations. Where only doors watch the room, the same in a door's words.
struct PresenceBlock: View {
    let store: LiveStore
    var room: LightGroup

    /// What the finger just set, shown until the request for it has returned: a second change starts from
    /// the first, also before the server has answered.
    @State private var held = Held<Presence>()

    private var rule: Presence { held.value ?? room.presence ?? Presence() }
    private var hasHours: Bool { rule.hasHours }
    private var measuresLight: Bool { store.snapshot.map { AutomationsLayout.measuresLight(room, in: $0) } ?? false }
    private var door: Bool { store.snapshot.map { AutomationsLayout.byDoor(room, in: $0) } ?? false }

    private static let anyHour = "At any hour"
    private static let between = "Between two times"

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.s06) {
            CarbonToggle(
                label: door ? "Switch on when the door opens" : "Switch on when someone comes in", isOn: rule.on
            ) { on in save { $0.on = on } }
            .accessibilityIdentifier("presence-on-\(room.name)")
            if rule.on {
                ContentSwitcher(
                    options: [Self.anyHour, Self.between].map { ChoiceOption(value: $0, label: $0) },
                    value: hasHours ? Self.between : Self.anyHour, onPick: hours)
            }
            if rule.on && hasHours {
                // One above the other: a wheel is as wide as iOS makes it, and two of them are wider than a phone.
                // Wheels that go away because the hours were cleared must not bring them back.
                let ready = store.canSend
                TimeWheel(label: "From", time: rule.from, ready: ready) { time in if hasHours { save { $0.from = time } } }
                TimeWheel(label: "Until", time: rule.to, ready: ready) { time in if hasHours { save { $0.to = time } } }
            }
            if rule.on && measuresLight {
                Choice(
                    label: "When the room is", wide: true, options: AutomationsLayout.darkness,
                    value: AutomationsLayout.darkChoice(of: rule)
                ) { value in
                    // "any" is no number: the limit is taken away.
                    save(removingDark: value == "any") { $0.darkBelowLx = Double(value) }
                }
            }
            Choice(
                label: door ? "Switch off after the door closes" : "Switch off after no one for",
                options: AutomationsLayout.waits.map { ChoiceOption(value: Self.wait($0), label: AutomationsLayout.waitLabel($0)) },
                value: Self.wait(rule.offAfterMs)
            ) { value in
                // The waits are in milliseconds, as the rule keeps them; Never is no number, and null on the server.
                save { $0.offAfterMs = Int(value) }
            }
        }
        // None while nothing can be sent: it would move and move back.
        .allowsHitTesting(store.canSend)
    }

    /// A wait as its choice's value: 0 is at once, so Never is a word.
    private static func wait(_ ms: Int?) -> String { ms.map(String.init) ?? "never" }

    private func hours(_ value: String) {
        save {
            if value == Self.anyHour {
                $0.from = nil
                $0.to = nil
            } else {
                $0.from = "07:00"
                $0.to = "23:00"
            }
        }
    }

    private func save(removingDark: Bool = false, _ change: (inout Presence) -> Void) {
        var next = rule
        change(&next)
        $held.hold(next) { await store.updateRoom(room.id, ["presence": next.json(removingDark: removingDark)]) }
    }
}
