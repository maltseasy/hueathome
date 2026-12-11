import SwiftUI

/// The small triangle that says "these colours move": beside the name of a light that plays a
/// loop, and on a scene that holds one.
struct PlayMark: View {
    /// The page's mark (`.play-mark`): 8 wide, 10 tall, pointing right.
    private static let size = CGSize(width: 8, height: 10)

    var body: some View {
        Path { path in
            path.move(to: .zero)
            path.addLine(to: CGPoint(x: Self.size.width, y: Self.size.height / 2))
            path.addLine(to: CGPoint(x: 0, y: Self.size.height))
            path.closeSubpath()
        }
        .fill(Theme.accent.color)
        .frame(width: Self.size.width, height: Self.size.height)
        // The status line and the chip's spoken label already say it.
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}
