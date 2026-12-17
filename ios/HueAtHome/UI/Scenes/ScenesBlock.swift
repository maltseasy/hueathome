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

/// A scene as a tile in its colours: its square button shows it on the lights (or, while its colours move, stops
/// them), and a tap anywhere else opens it to change (`SceneTile` in web/Scenes.jsx).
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
        let ink = glow.isLit ? (glow.inkIsDark ? Theme.darkInk : Color.white) : Theme.textPrimary.color
        ZStack(alignment: .topLeading) {
            GlowGround(glow: glow, ground: ground)
            Button(action: onOpen) {
                Color.clear.contentShape(Rectangle())
            }
            .buttonStyle(PressedTileStyle())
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
            }
            .padding(Theme.s05)
        }
        .frame(maxWidth: .infinity, minHeight: Theme.tileHeight, alignment: .topLeading)
        .clipShape(Rectangle())
        .accessibilityElement(children: .contain)
        .sensoryFeedback(.impact(weight: .medium), trigger: presses)
    }

    /// Square, lit in the colour of the scene with the ink that reads on it, as the power button of a tile is.
    private func playButton(_ glow: Glow) -> some View {
        let solid = glow.solid.flatMap(Color.init(hex:))
        let ink = glow.inkIsDark ? Theme.darkInk : Color.white
        let fill: Color = glow.isLit ? ink : Theme.buttonPrimary.color
        let mark: Color = glow.isLit ? solid ?? .white : Theme.textOnColor.color
        return Button {
            presses += 1
            let stopping = moving
            let id = model.id
            $held.hold(!stopping) { stopping ? await store.stopScene(id) : await store.showScene(id) }
        } label: {
            CarbonIcon(name: moving ? .stopFilledAlt : .playFilledAlt, size: 20)
                .foregroundStyle(mark)
                .frame(width: Theme.square, height: Theme.square)
                .background(fill)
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

/// What a tile stands on: the gradient of its colours while it shows some, else the layer it is on. How several
/// colours are drawn is `Glow.gradient`'s to say.
struct GlowGround: View {
    var glow: Glow
    var ground: Token

    var body: some View {
        let colors = glow.gradient.compactMap(Color.init(hex:))
        if colors.isEmpty {
            ground.color
        } else {
            // Mixed in the eye's own space, as the page's `in oklab` does.
            Rectangle()
                .fill(
                    .linearGradient(
                        Gradient(colors: colors).colorSpace(.perceptual),
                        startPoint: UnitPoint(x: 0, y: 0.4), endPoint: UnitPoint(x: 1, y: 0.6))
                )
                .accessibilityHidden(true)
        }
    }
}

/// A tile's name, and under it what it is, in the ink that reads on its colours.
struct TileWords: View {
    var name: String
    var about: String
    var ink: Color
    var lit: Bool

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

/// A tile answers a finger by taking the colour of what is chosen.
struct PressedTileStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.overlay {
            if configuration.isPressed { Theme.backgroundSelected.color }
        }
    }
}
