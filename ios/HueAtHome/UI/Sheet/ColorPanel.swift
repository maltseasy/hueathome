import SwiftUI

/// What a light shows: a colour picked from the wheel or the presets, or a white picked by its
/// temperature. A light that can do both gets a switch between the two.
struct ColorPanel: View {
    var model: SheetModel
    /// The sheet's width: the wheel takes a share of it.
    var sheetWidth: CGFloat
    /// The pane the person chose. While nil the panel opens on what the light shows now.
    @Binding var pane: ColorPane?
    var onChange: (Change) -> Void

    /// Above the wheel, with or without the switch: the handle hangs over the rim at full
    /// saturation and needs this much clear of whatever is above (the page's `.wheel`).
    private static let wheelGap: CGFloat = 22
    /// Between the switch and Temperature (the page's `.tab-pane`).
    private static let whiteGap: CGFloat = 16
    /// The presets' circles sit 18 pt under the disc, as on the page; their touch areas start
    /// higher by the margin a touch area has around its circle.
    private static let presetGap = 18 - (Theme.touchTarget - Theme.presetSize) / 2

    var body: some View {
        let hasSwitch = model.canSetColor && model.white != nil
        let shown = Self.shownPane(chosen: pane, for: model)
        VStack(spacing: 0) {
            if hasSwitch {
                PaneSwitch(shown: shown) { pane = $0 }
            }
            switch shown {
            case .color:
                colorPane
                    .padding(.top, Self.wheelGap)
            case .white:
                whitePane
                    .padding(.top, hasSwitch ? Self.whiteGap : 0)
            }
        }
    }

    /// With one pane there is nothing to choose. With two, the person's choice wins over what
    /// the light shows.
    static func shownPane(chosen: ColorPane?, for model: SheetModel) -> ColorPane {
        let opening: ColorPane = model.opensOnWhite ? .white : .color
        guard model.canSetColor, model.white != nil else { return opening }
        return chosen ?? opening
    }

    private var colorPane: some View {
        VStack(alignment: .leading, spacing: 0) {
            ColorWheel(
                color: model.color, diameter: min(Theme.wheelLargest, Theme.wheelShare * sheetWidth),
                enabled: model.enabled, label: "\(model.editedName) colour"
            ) { hex in
                send(["color": .string(hex)], from: .color)
            }
            PresetRow(enabled: model.enabled) { hex in
                send(["color": .string(hex)], from: .color)
            }
            .padding(.top, Self.presetGap)
            if model.colorAssumed {
                AssumedCaption()
                    .padding(.top, AssumedCaption.gap)
            }
        }
    }

    @ViewBuilder private var whitePane: some View {
        if let white = model.white {
            NumberFieldView(
                field: white, look: .white, enabled: model.enabled, spokenLabel: "\(model.editedName) temperature"
            ) { kelvin in
                send(["kelvin": .number(Double(kelvin))], from: .white)
            }
        }
    }

    /// Using a pane is choosing it: after that a live update can no longer swap the pane away
    /// from under a finger (a white set from somewhere else while the wheel is being dragged).
    private func send(_ change: Change, from shown: ColorPane) {
        if pane == nil { pane = shown }
        onChange(change)
    }
}
