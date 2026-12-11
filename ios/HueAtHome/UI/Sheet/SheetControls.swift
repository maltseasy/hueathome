import SwiftUI

/// What scrolls under the sheet's header: one block for each thing the edited light can be
/// told, top to bottom as on the page, then the way to the page for the rest.
struct SheetControls: View {
    var model: SheetModel
    /// The sheet's width: the colour wheel takes a share of it.
    var sheetWidth: CGFloat
    @Binding var pane: ColorPane?
    /// Opens the server's page, for "More in the web page".
    var onOpenPage: () -> Void
    /// Told the id of the light picked from the chips, or nil for "All".
    var onSelect: (String?) -> Void
    /// Sends a change to what the model says is being edited.
    var onChange: (Change) -> Void

    /// Blocks stand as far apart as the sheet's side padding, as on the page.
    private static let blockGap = Theme.sheetPadding
    /// Under the header: the page's 4 pt, then the gap every block keeps above itself.
    private static let topPadding = 4 + blockGap
    private static let bottomPadding: CGFloat = 24

    var body: some View {
        VStack(alignment: .leading, spacing: Self.blockGap) {
            if !model.chips.isEmpty {
                // The chips run to the sheet's edges, so they take no side padding.
                MemberChipRow(
                    chips: model.chips, selected: model.ref.kind == .device ? model.ref.id : nil, onSelect: onSelect)
            }
            Group {
                if let brightness = model.brightness {
                    NumberFieldView(
                        field: brightness, enabled: model.enabled, spokenLabel: "\(model.editedName) brightness"
                    ) { value in
                        onChange([brightness.name: .number(Double(value))])
                    }
                }
                if model.canSetColor || model.white != nil {
                    ColorPanel(model: model, sheetWidth: sheetWidth, pane: $pane, onChange: onChange)
                }
                if !model.others.isEmpty {
                    GenericControls(
                        controls: model.others, title: model.editedName, enabled: model.enabled, onChange: onChange)
                }
                WebPageRow(onOpen: onOpenPage)
            }
            .padding(.horizontal, Theme.sheetPadding)
        }
        .padding(.top, Self.topPadding)
        .padding(.bottom, Self.bottomPadding)
    }
}
