import SwiftUI

/// The tiles of a room, or of the lights in no room, two to a row.
struct TileGrid: View {
    let store: LiveStore
    var tiles: [TileModel]
    var onMore: (TargetRef) -> Void

    @Environment(\.dynamicTypeSize) private var textSize

    /// Two equal columns at every phone width, and one at the accessibility text sizes, where
    /// half a screen holds only the first letters of a light's name. Each tile keeps to the top
    /// of its row, so a plug's tile, which has no bar, is shorter than its neighbour and not
    /// stretched.
    private static func columns(_ count: Int) -> [GridItem] {
        Array(repeating: GridItem(.flexible(), spacing: Theme.tileGap, alignment: .top), count: count)
    }

    var body: some View {
        LazyVGrid(columns: Self.columns(textSize.isAccessibilitySize ? 1 : 2), spacing: Theme.tileGap) {
            ForEach(tiles) { tile in
                LightTile(store: store, tile: tile, onMore: onMore)
            }
        }
    }
}
