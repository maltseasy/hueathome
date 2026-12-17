import SwiftUI

/// Opens the scene builder for a scene, or for a new one, from wherever the person is: in a panel it takes the
/// place of what the panel shows, and from Home the panel of the scene's room opens at it.
struct OpenScene {
    var action: (SceneTarget) -> Void = { _ in }

    func callAsFunction(_ target: SceneTarget) { action(target) }
}

extension EnvironmentValues {
    @Entry var openScene = OpenScene()
}

/// The scenes of a room, or of the whole home (`group` is `all`): a tile each, in its colours (`Scenes` in
/// web/Scenes.jsx). With `add`, as in a panel, they stand under the label "Scenes" with a dashed tile to make
/// another; without it, as on Home, they are tiles alone, and nothing at all while there are none.
struct ScenesBlock: View {
    let store: LiveStore
    /// A room's id, or `all`.
    var group: String
    var add = false

    @Environment(\.openScene) private var open
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let tiles = store.snapshot.map { SceneLayout.tiles(of: group, in: $0) } ?? []
        if add || !tiles.isEmpty {
            VStack(alignment: .leading, spacing: Theme.s03) {
                if add { FieldLabel(text: "Scenes") }
                LazyVGrid(
                    columns: typeSize.isAccessibilitySize
                        ? [GridItem(.flexible(), alignment: .top)]
                        : [GridItem(.adaptive(minimum: Theme.tileMinWidth), spacing: Theme.s01, alignment: .top)],
                    spacing: Theme.s01
                ) {
                    ForEach(tiles) { tile in
                        SceneTile(store: store, model: tile) { open(tile.opens) }
                    }
                    if add { NewSceneTile { open(.new(in: group)) } }
                }
            }
        }
    }
}

/// A scene as a tile filled with its colours, as a room's is by its lights: flat in the one most of it is, with its
/// square button and a bar of its palette. The button shows it on the lights (or, while its colours move, stops them), and a tap
/// anywhere else opens it to change (`SceneTile` in web/Scenes.jsx).
struct SceneTile: View {
    let store: LiveStore
    var model: SceneTileModel
    var onOpen: () -> Void

    @Environment(\.tileGround) private var ground
    /// What the finger set, shown until the request for it has returned: the button turns at once.
    @State private var held = Held<Bool>()
    @State private var presses = 0

    private var moving: Bool { held.value ?? model.playing }

    var body: some View {
        let glow = model.glow
        let ink = glow.ink(Theme.textPrimary.color)
        ZStack(alignment: .topLeading) {
            glow.ground(ground.color)
            Button(action: onOpen) {
                Color.clear.contentShape(Rectangle())
            }
            .buttonStyle(PressedTileStyle(lit: glow.isLit))
            .accessibilityLabel([model.name, model.about].filter { !$0.isEmpty }.joined(separator: ", "))
            .accessibilityHint("Opens it")
            .accessibilityIdentifier("scene-\(model.name)")
            VStack(alignment: .leading, spacing: Theme.s03) {
                HStack(alignment: .top) {
                    playButton(glow)
                    Spacer(minLength: 0)
                    Text(model.level)
                        .type(.headingCompact02)
                        .foregroundStyle(ink)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
                Spacer(minLength: 0)
                TileWords(name: model.name, about: model.about, ink: ink, lit: glow.isLit)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
                if glow.isLit { GlowBar(glow: glow, level: 100) }
            }
            .padding(Theme.s05)
        }
        .frame(maxWidth: .infinity, minHeight: Theme.tileHeight, alignment: .topLeading)
        .clipShape(Rectangle())
        .accessibilityElement(children: .contain)
        .sensoryFeedback(.impact(weight: .medium), trigger: presses)
    }

    /// Square, in the colour most of the scene is, as the power button of a tile that is on.
    private func playButton(_ glow: Glow) -> some View {
        Button {
            presses += 1
            let stopping = moving
            let id = model.id
            $held.hold(!stopping) { stopping ? await store.stopScene(id) : await store.showScene(id) }
        } label: {
            GlowSquare(glow: glow, isOn: true) {
                CarbonIcon(name: moving ? .stopFilledAlt : .playFilledAlt, size: 20)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!store.canSend)
        .opacity(store.canSend ? 1 : 0.5)
        .accessibilityLabel(SceneLayout.button(model.name, moving: moving))
        .accessibilityIdentifier("scene-play-\(model.name)")
        .accessibilityValue(model.level)
    }
}

/// The dashed tile that makes another scene (`.scene-new` in web/sheet.scss).
struct NewSceneTile: View {
    var onOpen: () -> Void

    @Environment(\.tileGround) private var ground

    var body: some View {
        Button(action: onOpen) {
            VStack(alignment: .leading, spacing: 0) {
                CarbonIcon(name: .add, size: 24)
                Spacer(minLength: 0)
                Text("New scene")
                    .type(.headingCompact02)
            }
            .foregroundStyle(Theme.textPrimary.color)
            .padding(Theme.s05)
            .frame(maxWidth: .infinity, minHeight: Theme.tileHeight, alignment: .topLeading)
            .overlay(
                Rectangle().strokeBorder(Theme.borderStrong.color, style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(PressedTileStyle())
        .accessibilityIdentifier("new-scene")
    }
}

/// A tile's name, and under it what it is: in the tile's ink, a little fainter, while the tile is filled with a colour.
struct TileWords: View {
    var name: String
    var about: String
    var ink: Color
    var lit = false

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.s01) {
            Text(name)
                .type(.headingCompact02)
                .foregroundStyle(ink)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
            if !about.isEmpty {
                Text(about)
                    .type(.label01)
                    .foregroundStyle(lit ? ink.opacity(0.78) : Theme.textSecondary.color)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A tile answers a finger by taking the colour of what is chosen; one filled with a colour, by darkening.
struct PressedTileStyle: ButtonStyle {
    var lit = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label.overlay {
            if configuration.isPressed { lit ? Color.black.opacity(0.08) : Theme.backgroundSelected.color }
        }
    }
}
