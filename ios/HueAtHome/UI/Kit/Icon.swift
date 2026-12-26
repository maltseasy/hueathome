import SwiftUI

/// One of Carbon's icons, at the size the page draws it (20 by default), in the colour of the text around it.
/// They are the page's own (`@carbon/icons-react`), as vector images in the asset catalog.
struct CarbonIcon: View {
    enum Name: String {
        case power, home, time, settings, add, close, checkmark, sensor, pedestrian, humidity, edit
        case arrowLeft = "arrow-left"
        case arrowUp = "arrow-up"
        case arrowDown = "arrow-down"
        case radioButtonChecked = "radio-button-checked"
        case chevronRight = "chevron-right"
        case chevronDown = "chevron-down"
        case checkmarkFilled = "checkmark-filled"
        case warningFilled = "warning-filled"
        case warningAltFilled = "warning-alt-filled"
        case errorFilled = "error-filled"
        case informationFilled = "information-filled"
        case playFilledAlt = "play-filled-alt"
        case stopFilledAlt = "stop-filled-alt"
        case magicWandFilled = "magic-wand-filled"
    }

    var name: Name
    var size: CGFloat = 20

    var body: some View {
        Image("carbon-" + name.rawValue)
            .renderingMode(.template)
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}
