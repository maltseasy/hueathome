import SwiftUI

/// Everything that runs by itself: rooms that follow their sensor, each with its rule to change right
/// there, the scene collections, each button's presses, then what runs at a time as rows that open to edit
/// (`Automations` in web/Automations.jsx).
struct AutomationsScreen: View {
    let store: LiveStore

    /// What the editor is open for: a new automation, or a saved one by its id.
    private enum Editing: Identifiable, Equatable {
        case new
        case saved(String)
        /// One that runs as the phone leaves or arrives, made here: it has no automation yet.
        case located(Crossing)

        var id: String {
            switch self {
            case .new: "new"
            case .saved(let id): id
            case .located(let kind): "located-\(kind.rawValue)"
            }
        }
    }

    @State private var editing: Editing?
    @State private var settingHome = false
    @Environment(HomeWatch.self) private var watch

    var body: some View {
        let snapshot = store.shown
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                // On a phone the page's button spans the width under its title.
                PageTitle(text: "Automations")
                newButton(.primary)
                    .padding(.top, Theme.s05)
                    .padding(.bottom, Theme.s07)
                if let snapshot {
                    let watched = AutomationsLayout.watched(snapshot)
                    let buttons = AutomationsLayout.buttons(snapshot)
                    if !watched.isEmpty {
                        SectionHeading("Rooms that follow a sensor", first: true)
                        VStack(spacing: Theme.s05) {
                            ForEach(watched) { room in
                                WatchedBlock(store: store, watched: room)
                            }
                        }
                    }
                    // What a pad's keys pick and step through: listed once there is a button, or one of them.
                    let collected = !buttons.isEmpty || !snapshot.collections.isEmpty
                    if collected { CollectionsBlock(store: store, snapshot: snapshot, first: watched.isEmpty) }
                    if !buttons.isEmpty {
                        SectionHeading("Buttons")
                        VStack(alignment: .leading, spacing: Theme.s06) {
                            ForEach(buttons) { block in
                                VStack(alignment: .leading, spacing: Theme.s03) {
                                    Text(block.title)
                                        .type(.headingCompact02)
                                        .foregroundStyle(Theme.textPrimary.color)
                                    PressList(store: store, snapshot: snapshot, button: block.button.id, presses: block.presses)
                                }
                                .accessibilityElement(children: .contain)
                                .accessibilityIdentifier("button-\(block.button.name)")
                            }
                        }
                    }
                    LeavingArrivingBlock(
                        store: store, snapshot: snapshot, first: watched.isEmpty && !collected,
                        onEdit: { rule in editing = rule.automation.map(Editing.saved) ?? .located(rule.kind) },
                        onHome: { settingHome = true })
                    let timed = AutomationsLayout.timed(snapshot.automations)
                    SectionHeading("At a time")
                    if timed.isEmpty {
                        VStack(alignment: .leading, spacing: Theme.s05) {
                            Text("Nothing runs at a set time yet. Switch lights on or off at a time of day, or after a timer.")
                                .type(.body01)
                                .foregroundStyle(Theme.textPrimary.color)
                            newButton(.tertiary, fill: false)
                        }
                        .tile(padding: EdgeInsets(top: Theme.s06, leading: Theme.s05, bottom: Theme.s06, trailing: Theme.s05))
                    } else {
                        ListBlock {
                            ForEach(AutomationsLayout.ordered(timed)) { automation in
                                ScheduleRowView(store: store, snapshot: snapshot, automation: automation) {
                                    editing = .saved(automation.id)
                                }
                            }
                        }
                    }
                } else {
                    Text("Not connected to the server yet.")
                        .type(.bodyCompact02)
                        .foregroundStyle(Theme.textSecondary.color)
                        .padding(.top, Theme.s06)
                }
            }
            .padding(.horizontal, Theme.pageMargin)
            .padding(.top, Theme.s06)
            .padding(.bottom, Theme.s10)
        }
        .background(Theme.background.color, ignoresSafeAreaEdges: .all)
        .scrollIndicators(.hidden)
        .underStatusBar()
        .sheet(item: $editing) { editing in
            switch editing {
            case .new: AutomationSheet(store: store, automation: nil) { self.editing = nil }
            case .saved(let id): AutomationSheet(store: store, automation: id) { self.editing = nil }
            case .located(let kind): AutomationSheet(store: store, automation: nil, location: kind) { self.editing = nil }
            }
        }
        .sheet(isPresented: $settingHome) {
            HomeLocationSheet(home: watch.home) { settingHome = false }
        }
    }

    private func newButton(_ kind: ButtonKind, fill: Bool = true) -> some View {
        Button("New automation") { editing = .new }
            .buttonStyle(.carbon(kind, icon: .add, fill: fill))
            .accessibilityIdentifier("new-automation")
    }
}

/// A room that follows its sensor: its name and what the sensor sees on one line, its lights under them, and
/// its rule, changed right here, under a rule (`Watched`).
private struct WatchedBlock: View {
    let store: LiveStore
    var watched: WatchedRoom

    var body: some View {
        let someone = watched.sensor.reachable && watched.sensor.state.occupied == true
        VStack(alignment: .leading, spacing: Theme.s06) {
            VStack(alignment: .leading, spacing: Theme.s02) {
                HStack(alignment: .firstTextBaseline, spacing: Theme.s05) {
                    Text(watched.room.name)
                        .type(.headingCompact02)
                        .foregroundStyle(Theme.textPrimary.color)
                    Spacer(minLength: 0)
                    HStack(spacing: Theme.s03) {
                        if watched.sensor.reachable || someone {
                            Rectangle()
                                .fill(someone ? Theme.supportSuccess.color : Theme.iconSecondary.color)
                                .frame(width: 8, height: 8)
                        } else {
                            Rectangle().fill(Theme.supportError.color).frame(width: 8, height: 8)
                        }
                        SeenText(sensor: watched.sensor, offAfterMs: watched.offAfterMs, off: watched.off)
                            .type(.bodyCompact01)
                            .foregroundStyle(Theme.textPrimary.color)
                            .multilineTextAlignment(.trailing)
                    }
                }
                Text(watched.detail)
                    .type(.bodyCompact01)
                    .foregroundStyle(Theme.textSecondary.color)
            }
            VStack(alignment: .leading, spacing: Theme.s06) {
                PresenceBlock(store: store, room: watched.room)
                    .id(watched.room.id)
            }
            .padding(.top, Theme.s06)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .top) { Rectangle().fill(Theme.borderSubtle.color).frame(height: 1) }
        }
        .padding(EdgeInsets(top: Theme.s05, leading: Theme.s05, bottom: Theme.s06, trailing: Theme.s05))
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.layer.color)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("presence-\(watched.room.name)")
    }
}

/// One automation on a line: when (large), on which days (or "once", or how a button is pressed), what it does, when
/// next, and its toggle.
struct ScheduleRowView: View {
    let store: LiveStore
    var snapshot: Snapshot
    var automation: Automation
    var onOpen: () -> Void

    @Environment(\.dynamicTypeSize) private var textSize
    /// What the switch was just put to: it moves at once, and shows the server's word when that is in.
    @State private var asked: Bool?
    /// The time's column and a day's letter in it grow with the type.
    @ScaledMetric(relativeTo: .title2) private var timeWidth: CGFloat = 112
    @ScaledMetric private var dayWidth: CGFloat = 12

    /// The automation with what the switch was just put to, which its words follow too.
    private var held: Automation {
        var held = automation
        if let asked { held.enabled = asked }
        return held
    }

    var body: some View {
        // "today" moves on every 30 seconds; a timer counts by the second, so that its row says at once that its
        // time has passed.
        TimelineView(.periodic(from: .now, by: automation.when.at == nil ? 30 : 1)) { context in
            let row = AutomationsLayout.row(held, in: snapshot, now: context.date)
            let enabled = row.enabled
            // At the largest sizes the time stands over the words, which would else have no width left.
            let large = textSize.isAccessibilitySize
            let sides =
                large
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: Theme.s05))
                : AnyLayout(HStackLayout(alignment: .top, spacing: Theme.s05))
            HStack(alignment: .top, spacing: Theme.s03) {
                Button(action: onOpen) {
                    sides {
                        VStack(alignment: .leading, spacing: Theme.s03) {
                            Text(row.clock)
                                .type(.heading04)
                                .monospacedDigit()
                                .lineLimit(1)
                                .minimumScaleFactor(0.7)
                                .foregroundStyle(enabled ? Theme.textPrimary.color : Theme.textSecondary.color)
                            if let days = row.days {
                                HStack(spacing: Theme.s02) {
                                    ForEach(days) { day in
                                        Text(day.letter)
                                            .type(.label01)
                                            .fontWeight(day.set ? .semibold : .regular)
                                            .frame(width: dayWidth)
                                            .foregroundStyle(
                                                day.set
                                                    ? (enabled ? Theme.textPrimary.color : Theme.textSecondary.color)
                                                    : Theme.textDisabled.color)
                                    }
                                }
                            } else {
                                Text(row.once)
                                    .type(.label01)
                                    .foregroundStyle(Theme.textSecondary.color)
                            }
                        }
                        .frame(width: large ? nil : timeWidth, alignment: .leading)
                        VStack(alignment: .leading, spacing: Theme.s02) {
                            Text(row.name)
                                .type(.headingCompact02)
                                .foregroundStyle(enabled ? Theme.textPrimary.color : Theme.textSecondary.color)
                                .lineLimit(large ? nil : 2)
                            if !row.does.isEmpty {
                                Text(row.does)
                                    .type(.bodyCompact01)
                                    .foregroundStyle(Theme.textSecondary.color)
                                    .lineLimit(large ? nil : 3)
                            }
                            if let status = row.status {
                                Text(status)
                                    .type(.label01)
                                    .foregroundStyle(Theme.textSecondary.color)
                                    .padding(.top, Theme.s01)
                            }
                        }
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .padding(EdgeInsets(top: Theme.s05, leading: Theme.s05, bottom: Theme.s05, trailing: 0))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(RowButtonStyle())
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(
                    ([row.clock, row.days == nil ? row.once : row.daysText, row.name, row.does] + [row.status].compactMap { $0 })
                        .filter { !$0.isEmpty }.joined(separator: ", ")
                )
                .accessibilityIdentifier("automation-\(row.name)")
                .accessibilityAddTraits(.isButton)
                CarbonToggle(label: "Run \(row.name)", isOn: enabled, small: true) { on in
                    asked = on
                    Task {
                        // Its echo comes on the other connection, so it is given a moment; a refusal shows at once.
                        if await store.setAutomation(automation.id, enabled: on) {
                            try? await Task.sleep(for: .seconds(HoldBook.echo))
                        }
                        asked = nil
                    }
                }
                // One at a time, and none while nothing can be sent: it would move and move back.
                .allowsHitTesting(asked == nil && store.canSend)
                .padding(.top, Theme.s05)
                .padding(.trailing, Theme.s05)
                .accessibilityIdentifier("run-\(row.name)")
            }
        }
    }
}
