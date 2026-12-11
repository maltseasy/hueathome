import SwiftUI

/// "Save scene", the last chip of a scene row: asks for a name, then saves how the lights of the
/// room, the zone or the whole home look now. The new chip arrives with the server's next update.
struct SaveSceneChip: View {
    let store: LiveStore
    /// The room, the zone or every light whose look is saved.
    var ref: TargetRef

    /// The longest name the server takes (`MAX_NAME_LENGTH` in public/js/scene-chips.js).
    private static let longestName = 32
    /// A browser's dashed 2 pt outline, near enough.
    private static let dash: [CGFloat] = [6, 4]

    @State private var isAsking = false
    /// Kept after a save that failed, so the next try starts with what was typed.
    @State private var name = ""

    var body: some View {
        Button {
            isAsking = true
        } label: {
            ChipCapsule(border: Theme.track.color, dash: Self.dash) {
                Text("Save scene").foregroundStyle(Theme.muted.color)
            }
        }
        .buttonStyle(QuietButtonStyle())
        .alert("Name the scene", isPresented: $isAsking) {
            TextField("For example Reading", text: $name)
            Button("Cancel", role: .cancel) { name = "" }
            // A scene needs a name, so there is nothing to save until one is typed.
            Button("Save", action: save)
                .disabled(name.allSatisfy(\.isWhitespace))
        }
        .onChange(of: name) { _, typed in
            if typed.count > Self.longestName { name = String(typed.prefix(Self.longestName)) }
        }
    }

    /// The question has closed by now. A save that fails says so where every failed command
    /// does, rather than opening the question again under the person's finger.
    private func save() {
        let typed = name
        Task {
            do {
                try await store.saveScene(named: typed, for: ref)
                name = ""
            } catch {
                store.show(error.localizedDescription)
            }
        }
    }
}
