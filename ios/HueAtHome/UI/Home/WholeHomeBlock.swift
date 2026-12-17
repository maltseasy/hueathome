import SwiftUI

/// The whole home as one tile above the rooms, like a room's (`home-whole` in web/Home.jsx): every light's power,
/// level and colours, and a tap opens the panel of `all`.
struct WholeHomeBlock: View {
    let store: LiveStore
    var tile: TileModel
    /// The open panel is the whole home's: its tile is marked.
    var picked: Bool
    var open: (TargetRef) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.s01) {
            // The tile Home waits for before it says it has appeared.
            GlowTile(store: store, tile: tile, picked: picked, identifier: "home-summary", onOpen: open)
            // The whole home's scenes, under its tile; nothing while it has none.
            ScenesBlock(store: store, group: TargetRef.allID)
        }
    }
}
