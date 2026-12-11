import SwiftUI

/// A button that looks the same while it is pressed, as every button on the page does: nothing
/// flashes under a finger that is about to scroll, and nothing moves that the look does not list.
struct QuietButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        // The whole frame takes the tap, the see-through parts of a label included.
        configuration.label.contentShape(Rectangle())
    }
}
