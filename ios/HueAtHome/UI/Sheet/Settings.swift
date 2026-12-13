import SwiftUI

/// A room's name and what is in it (`RoomSettings` in web/LightSheet.jsx).
struct RoomSettings: View {
    let store: LiveStore
    var room: LightGroup
    var shown: Snapshot

    @State private var held = Held<[String]>()
    /// The order of the choices as the panel opened.
    @State private var order: [String]

    init(store: LiveStore, room: LightGroup, shown: Snapshot) {
        self.store = store
        self.room = room
        self.shown = shown
        _order = State(initialValue: SheetLayout.roomOrder(room, in: shown))
    }

    var body: some View {
        let chosen = Set(held.value ?? room.deviceIds)
        PanelSection(heading: "Details") {
            NameField(name: room.name, ready: store.canSend) { name in
                Task { await store.updateRoom(room.id, ["name": .string(name)]) }
            }
            Choice(
                label: "In this room", wide: true,
                options: SheetLayout.roomChoices(room, chosen: chosen, order: order, in: shown),
                values: chosen
            ) { ids in
                $held.hold(ids) { await store.updateRoom(room.id, ["deviceIds": .array(ids.map(JSONValue.string))]) }
            }
            // None while nothing can be sent: it would move and move back. The name above keeps what is typed.
            .allowsHitTesting(store.canSend)
        }
    }
}

/// A light's or sensor's name, and the room it is in: every room is in view, one tap moves it.
struct DeviceSettings: View {
    let store: LiveStore
    var device: Device
    var rooms: [LightGroup]
    var inRoom: String?

    /// The room just tapped, shown until the request for it has returned.
    @State private var held = Held<String>()

    private static let none = "none"

    var body: some View {
        PanelSection(heading: "Details") {
            NameField(name: device.name, ready: store.canSend) { name in
                Task { await store.rename(device: device.id, to: name) }
            }
            Choice(
                label: device.isPresence ? "Room it watches" : "Room",
                options: rooms.map { ChoiceOption(value: $0.id, label: $0.name) } + [ChoiceOption(value: Self.none, label: "None")],
                value: held.value ?? inRoom ?? Self.none
            ) { id in
                $held.hold(id) { await store.move(device: device.id, to: id == Self.none ? nil : id) }
            }
            .allowsHitTesting(store.canSend)
        }
    }
}

/// Rows of two cells, as Carbon's condensed structured list: a rule over and under each, flush with the panel.
struct StructuredRows<First: View, Second: View>: View {
    var count: Int
    /// The second cell at the right (the page's `when` and `value`), or next to the first.
    var secondTrailing = true
    @ViewBuilder var first: (Int) -> First
    @ViewBuilder var second: (Int) -> Second

    var body: some View {
        VStack(spacing: 0) {
            ForEach(0..<count, id: \.self) { index in
                Rectangle().fill(Theme.borderSubtle.color).frame(height: 1)
                HStack(alignment: .firstTextBaseline, spacing: Theme.s05) {
                    first(index)
                    if secondTrailing { Spacer(minLength: Theme.s03) }
                    second(index)
                    if !secondTrailing { Spacer(minLength: 0) }
                }
                .type(.bodyCompact01)
                .padding(.vertical, Theme.s03)
                .accessibilityElement(children: .combine)
            }
            Rectangle().fill(Theme.borderSubtle.color).frame(height: 1)
        }
    }
}

/// Which bulb this is. Two of the same model differ only in their hardware address (`About`).
struct AboutRows: View {
    var rows: [AboutRow]

    var body: some View {
        PanelSection(heading: "About") {
            StructuredRows(count: rows.count) { index in
                Text(rows[index].label).foregroundStyle(Theme.textSecondary.color)
            } second: { index in
                Text(rows[index].value)
                    .foregroundStyle(Theme.textPrimary.color)
                    .multilineTextAlignment(.trailing)
            }
        }
    }
}
