import SwiftUI

/// What a room does when its sensor sees someone come, and when it has seen no one for a while
/// (`Presence` in web/LightSheet.jsx). The server runs it; this only sets it.
struct PresenceBlock: View {
    let store: LiveStore
    var room: LightGroup

    /// What the finger just set, shown until the server says it back: a second change starts from the
    /// first, also before the server has answered.
    @State private var held: Presence?

    private var rule: Presence { held ?? room.presence ?? Presence() }
    private var hasHours: Bool { rule.from != nil && rule.to != nil }

    private static let anyHour = "At any hour"
    private static let between = "Between two times"

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) {
                Text("Switch \(room.name) on when someone comes in")
                    .font(Theme.blockTitle)
                    .foregroundStyle(Theme.text.color)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                Toggle("Switch \(room.name) on when someone comes in", isOn: Binding(get: { rule.on }, set: { on in save { $0.on = on } }))
                    .labelsHidden()
                    .tint(Theme.accent.color)
            }
            if rule.on {
                Picker("Hours", selection: Binding(get: { hasHours ? Self.between : Self.anyHour }, set: hours)) {
                    Text(Self.anyHour).tag(Self.anyHour)
                    Text(Self.between).tag(Self.between)
                }
                .pickerStyle(.segmented)
            }
            if rule.on && hasHours {
                // One above the other: a wheel is as wide as iOS makes it, and two of them are wider than a phone.
                // Wheels that go away because the hours were cleared must not bring them back.
                TimeWheel(label: "From", time: rule.from) { time in if hasHours { save { $0.from = time } } }
                TimeWheel(label: "Until", time: rule.to) { time in if hasHours { save { $0.to = time } } }
            }
            Choice(
                label: "Switch \(room.name) off after no one for",
                options: AutomationsLayout.waits.map { ChoiceOption(value: String($0 ?? 0), label: AutomationsLayout.waitLabel($0)) },
                value: String(rule.offAfterMs ?? 0)
            ) { value in
                // The waits are in milliseconds, as the rule keeps them; Never is 0 here and null on the server.
                save { $0.offAfterMs = (Int(value) ?? 0) == 0 ? nil : Int(value) }
            }
        }
        .releasing($held)
    }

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

    private func save(_ change: (inout Presence) -> Void) {
        var next = rule
        change(&next)
        held = next
        Task { await store.updateRoom(room.id, ["presence": next.json]) }
    }
}
