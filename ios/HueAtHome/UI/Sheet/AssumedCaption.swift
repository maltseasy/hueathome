import SwiftUI

/// Goes under a control whose device cannot report the value: what shows is what was last set
/// from here, which someone may have changed at the wall since.
struct AssumedCaption: View {
    /// How far under its control the caption sits (the page's `.assumed`).
    static let gap: CGFloat = 6

    var body: some View {
        Text("As last set here")
            .font(Theme.caption)
            .foregroundStyle(Theme.muted.color)
    }
}
