import SwiftUI

/// A room's name and what is in it.
struct RoomSettings: View {
    let store: LiveStore
    var room: LightGroup
    /// Every light and sensor a room can hold.
    var devices: [Device]

    @State private var held: [String]?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            NameField(name: room.name) { name in
                Task { await store.updateRoom(room.id, ["name": .string(name)]) }
            }
            Choice(
                label: "In this room",
                options: devices.map { ChoiceOption(value: $0.id, label: $0.name) },
                values: Set(held ?? room.deviceIds)
            ) { ids in
                held = ids
                Task { await store.updateRoom(room.id, ["deviceIds": .array(ids.map(JSONValue.string))]) }
            }
        }
        .releasing($held)
    }
}

/// A light's or sensor's name, and the room it is in: every room is in view, one tap moves it.
struct DeviceSettings: View {
    let store: LiveStore
    var device: Device
    var rooms: [LightGroup]
    var inRoom: String?

    private static let none = "none"

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            NameField(name: device.name) { name in
                Task { await store.rename(device: device.id, to: name) }
            }
            Choice(
                label: device.isPresence ? "Room it watches" : "Room",
                options: rooms.map { ChoiceOption(value: $0.id, label: $0.name) } + [ChoiceOption(value: Self.none, label: "None")],
                value: inRoom ?? Self.none
            ) { id in
                Task { await store.move(device: device.id, to: id == Self.none ? nil : id) }
            }
        }
    }
}

/// Which bulb this is. Two of the same model differ only in their hardware address.
struct AboutRows: View {
    var rows: [AboutRow]

    var body: some View {
        VStack(spacing: 0) {
            ForEach(rows) { row in
                HStack(alignment: .firstTextBaseline) {
                    Text(row.label)
                        .foregroundStyle(Theme.dimmed.color)
                    Spacer(minLength: 12)
                    Text(row.value)
                        .foregroundStyle(Theme.text.color)
                        .multilineTextAlignment(.trailing)
                }
                .font(Theme.small)
                .padding(.vertical, 3)
                .accessibilityElement(children: .combine)
            }
        }
    }
}
