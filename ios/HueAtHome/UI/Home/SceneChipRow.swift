import SwiftUI

/// The scenes of a room, a zone or the whole home: one line of chips that scrolls sideways, so
/// many scenes never push the controls under it down. "Stop" leads while a light plays a loop,
/// and "Save scene" ends the row.
struct SceneChipRow: View {
    let store: LiveStore
    var row: SceneRowModel
    /// What a scene's chip is filled with: the surface on the page, the page's colour on a card.
    var chipFill = Theme.surface
    /// How far the row runs past its own sides, to the screen's edges or its card's.
    var bleed = Theme.pagePadding

    /// Between chips (`.chip-row`).
    private static let gap: CGFloat = 8
    /// Above and below the chips, so the scroll does not cut their shadow off.
    private static let shadowRoom: CGFloat = 2
    /// The page's stop mark: a 10 pt square with its corners taken off.
    private static let stopMarkSize: CGFloat = 10
    private static let stopMarkRadius: CGFloat = 2

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: Self.gap) {
                if row.showsStop { stopChip }
                ForEach(row.scenes) { scene in
                    sceneChip(scene)
                }
                SaveSceneChip(store: store, ref: row.ref)
            }
            .padding(.horizontal, bleed)
            .padding(.vertical, Self.shadowRoom)
        }
        .scrollIndicators(.hidden)
        .padding(.horizontal, -bleed)
    }

    /// Drawn the other way round (text colour as background), so it stands out from the scenes.
    private var stopChip: some View {
        Button {
            store.stopLoops(in: row.ref)
        } label: {
            ChipCapsule(fill: Theme.text.color) {
                RoundedRectangle(cornerRadius: Self.stopMarkRadius)
                    .frame(width: Self.stopMarkSize, height: Self.stopMarkSize)
                Text("Stop")
            }
            .foregroundStyle(Theme.background.color)
        }
        .buttonStyle(QuietButtonStyle())
        .accessibilityLabel("Stop the moving colours")
    }

    private func sceneChip(_ scene: LightScene) -> some View {
        Button {
            Task { await store.recall(scene) }
        } label: {
            ChipCapsule(fill: chipFill.color, border: Theme.border.color, shadow: true) {
                Text(scene.name).foregroundStyle(Theme.text.color)
                if scene.isDynamic { PlayMark() }
            }
        }
        .buttonStyle(QuietButtonStyle())
        .accessibilityLabel(spokenLabel(of: scene))
    }

    private func spokenLabel(of scene: LightScene) -> String {
        scene.isDynamic ? "\(scene.name), moving colours" : scene.name
    }
}
