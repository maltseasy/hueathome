import AppIntents
import SwiftUI

/// A room, or a light or plug, as Siri and Shortcuts name it.
struct LightTarget: AppEntity, Equatable {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Room or light"
    static let defaultQuery = LightTargetQuery()

    /// The server's id of the room or the device.
    let id: String
    var name: String
    var isRoom = false
    /// The room a light or plug is in: on a screen it tells apart two of one name.
    var room: String?

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)", subtitle: isRoom ? "Room" : room.map { LocalizedStringResource("\($0)") })
    }
}

struct LightTargetQuery: EnumerableEntityQuery {
    @MainActor
    func allEntities() async throws -> [LightTarget] {
        try await SiriHome.saved().targets()
    }

    /// A saved shortcut or a spoken name arrives as an id. When the server cannot be asked, the id still
    /// stands, so that the intent runs and says why; a failed lookup would only say it did not work. An id the
    /// server no longer has is left out, as `EntityQuery` asks.
    @MainActor
    func entities(for identifiers: [String]) async throws -> [LightTarget] {
        guard let all = try? await allEntities() else {
            return identifiers.map { LightTarget(id: $0, name: "That room or light") }
        }
        return all.filter { identifiers.contains($0.id) }
    }
}

struct AllLightsOffIntent: AppIntent {
    static let title: LocalizedStringResource = "All lights off"

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let said = try await run(in: .saved())
        return .result(dialog: "\(said)")
    }

    @MainActor
    func run(in home: SiriHome) async throws -> String {
        try await home.allOff()
    }
}

struct TurnOnIntent: AppIntent {
    static let title: LocalizedStringResource = "Turn on"
    static var parameterSummary: some ParameterSummary { Summary("Turn on \(\.$target)") }

    @Parameter(title: "Room or light", requestValueDialog: "Which room or light?")
    var target: LightTarget

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let said = try await run(in: .saved())
        return .result(dialog: "\(said)")
    }

    @MainActor
    func run(in home: SiriHome) async throws -> String {
        try await home.power(target, on: true)
    }
}

struct TurnOffIntent: AppIntent {
    static let title: LocalizedStringResource = "Turn off"
    static var parameterSummary: some ParameterSummary { Summary("Turn off \(\.$target)") }

    @Parameter(title: "Room or light", requestValueDialog: "Which room or light?")
    var target: LightTarget

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let said = try await run(in: .saved())
        return .result(dialog: "\(said)")
    }

    @MainActor
    func run(in home: SiriHome) async throws -> String {
        try await home.power(target, on: false)
    }
}

struct SetBrightnessIntent: AppIntent {
    static let title: LocalizedStringResource = "Set brightness"
    static var parameterSummary: some ParameterSummary { Summary("Set \(\.$target) to \(\.$percent) percent") }

    @Parameter(title: "Room or light", requestValueDialog: "Which room or light?")
    var target: LightTarget

    @Parameter(title: "Percent", inclusiveRange: (1, 100), requestValueDialog: "How bright, in percent?")
    var percent: Int

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let said = try await run(in: .saved())
        return .result(dialog: "\(said)")
    }

    @MainActor
    func run(in home: SiriHome) async throws -> String {
        try await home.brightness(target, percent)
    }
}

/// The phrases Siri knows without any set-up. Each has the app's name in it, and names at most a room or
/// light: a number cannot be part of a phrase, so Siri asks for the percentage.
struct HueShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: AllLightsOffIntent(),
            phrases: [
                "All lights off with \(.applicationName)",
                "Turn off all lights with \(.applicationName)",
            ],
            shortTitle: "All lights off", systemImageName: "lightbulb.slash")
        AppShortcut(
            intent: TurnOnIntent(),
            phrases: [
                "Turn on \(\.$target) with \(.applicationName)",
                "Turn \(\.$target) on with \(.applicationName)",
                "Turn on a light with \(.applicationName)",
            ],
            shortTitle: "Turn on", systemImageName: "lightbulb.fill")
        AppShortcut(
            intent: TurnOffIntent(),
            phrases: [
                "Turn off \(\.$target) with \(.applicationName)",
                "Turn \(\.$target) off with \(.applicationName)",
                "Turn off a light with \(.applicationName)",
            ],
            shortTitle: "Turn off", systemImageName: "lightbulb")
        AppShortcut(
            intent: SetBrightnessIntent(),
            phrases: [
                "Set \(\.$target) with \(.applicationName)",
                "Dim \(\.$target) with \(.applicationName)",
                "Set the brightness with \(.applicationName)",
            ],
            shortTitle: "Set brightness", systemImageName: "sun.max")
    }
}

/// Tells Siri the names whenever they change: a phrase can only name a room or light it has been told of.
struct SiriNames: ViewModifier {
    let store: LiveStore

    func body(content: Content) -> some View {
        content.onChange(of: store.snapshot.map(SiriHome.targets(in:))) {
            HueShortcuts.updateAppShortcutParameters()
        }
    }
}
