import SwiftUI

/// The disc a colour is picked from: the angle is the hue (red at the top, clockwise) and the
/// distance from the centre the saturation. How bright the light is belongs to the bar above,
/// never to the wheel.
struct ColorWheel: View {
    /// What the edited light shows, as `"#rrggbb"`; nil when there is no one colour to show.
    var color: String?
    var diameter: CGFloat
    var enabled: Bool
    /// Spoken name, such as "Desk lamp colour".
    var label: String
    /// Told each newly picked colour as `"#rrggbb"`.
    var onPick: (String) -> Void

    /// Where the finger put the handle: the one value the sheet keeps for itself, and only
    /// while the store shows the colour it stands for.
    @State private var pick = WheelPick()

    private static let disabledOpacity = 0.45
    /// One step with VoiceOver, as one arrow key on the page (`KEY_STEP` in
    /// public/js/color-wheel.js): five degrees of hue, or five percent of saturation.
    private static let spokenHueStep = 5
    private static let spokenSaturationStep = 5.0

    var body: some View {
        let shown = pick.shown(for: color)
        WheelDisc(diameter: diameter)
            .contentShape(Circle())
            .gesture(
                TouchGesture(mode: .wheel) { point in
                    move(to: ColorMath.pick(at: point, diameter: diameter))
                }
            )
            // Not clipped: at full saturation half of the handle hangs over the rim. Touches are
            // the disc's, so the handle never takes one.
            .overlay {
                WheelHandle(color: shown)
                    .position(ColorMath.position(of: shown, diameter: diameter))
                    .allowsHitTesting(false)
            }
            .opacity(enabled ? 1 : Self.disabledOpacity)
            .allowsHitTesting(enabled)
            .accessibilityElement()
            .accessibilityLabel(label)
            .accessibilityValue("Hue \(shown.hue)°, saturation \(Self.percent(shown.saturation))%")
            // An activation nothing handles is sent on as a tap at the centre, which is white.
            // Having an action must not make the wheel a button to VoiceOver.
            .accessibilityAction {}
            .accessibilityRemoveTraits(.isButton)
            .accessibilityAdjustableAction { direction in
                let turn = direction == .increment ? Self.spokenHueStep : -Self.spokenHueStep
                speak(HueSaturation(hue: (shown.hue + turn + 360) % 360, saturation: shown.saturation))
            }
            // Turning the hue alone can never leave white, nor reach a pale colour.
            .accessibilityAction(named: "More saturated") { saturate(by: Self.spokenSaturationStep) }
            .accessibilityAction(named: "Less saturated") { saturate(by: -Self.spokenSaturationStep) }
            .frame(maxWidth: .infinity)
            .onChange(of: color) { _, now in pick.follow(now) }
    }

    /// Puts the handle on a colour and sends it, unless it is the colour the wheel already shows.
    private func move(to next: HueSaturation) {
        if let hex = pick.move(to: next, showing: color) { onPick(hex) }
    }

    /// VoiceOver still reaches a wheel that takes no touches, so its steps check for themselves.
    private func speak(_ next: HueSaturation) {
        if enabled { move(to: next) }
    }

    private func saturate(by percent: Double) {
        let shown = pick.shown(for: color)
        let next = min(max(Double(Self.percent(shown.saturation)) + percent, 0), 100)
        speak(HueSaturation(hue: shown.hue, saturation: next / 100))
    }

    private static func percent(_ saturation: Double) -> Int {
        Int((saturation * 100).rounded())
    }
}

/// The painted disc. A view of its own with one input, so moving the handle never repaints it.
private struct WheelDisc: View {
    var diameter: CGFloat

    /// Degrees between two hue stops. SwiftUI does not blend stops the way the page's CSS does:
    /// with the six primaries alone, a point at hue 90° that sends `#88ff11` was painted
    /// `#b3fe11`. Ten degrees apart, the blend has no room to stray from the colour sent.
    private static let stopEvery = 10

    /// Each stop is the colour `ColorMath` sends for that hue, so the paint cannot drift from the maths.
    private static let hues = Gradient(
        stops: stride(from: 0, through: 360, by: stopEvery).compactMap { degrees in
            Color(hex: ColorMath.hex(HueSaturation(hue: degrees % 360, saturation: 1)))
                .map { Gradient.Stop(color: $0, location: CGFloat(degrees) / 360) }
        })

    var body: some View {
        Circle()
            // An angular gradient starts at 3 o'clock: a quarter turn back puts red at the top.
            .fill(AngularGradient(gradient: Self.hues, center: .center, angle: .degrees(-90)))
            .overlay(
                // White at the centre thinning to nothing at the rim: saturation.
                Circle().fill(
                    RadialGradient(
                        colors: [.white, .white.opacity(0)], center: .center, startRadius: 0, endRadius: diameter / 2))
            )
            .overlay(Circle().strokeBorder(Theme.ring, lineWidth: 1))
            .frame(width: diameter, height: diameter)
    }
}

/// The handle: filled with the colour it stands on, ringed so it shows on any colour.
private struct WheelHandle: View {
    var color: HueSaturation

    private static let whiteRing: CGFloat = 3
    /// Outside the white ring, for a pale colour on the pale middle of the disc.
    private static let darkRing: CGFloat = 1
    /// The page's `0 3px 10px` shadow: a native radius is about half a CSS blur.
    private static let shadowRadius: CGFloat = 5
    private static let shadowDrop: CGFloat = 3

    var body: some View {
        Circle()
            .fill(Color(hex: ColorMath.hex(color)) ?? Theme.thumb)
            .frame(width: Theme.handleSize, height: Theme.handleSize)
            // Each ring is a larger disc behind the last, so no seam shows between them.
            .padding(Self.whiteRing)
            .background(.white, in: Circle())
            .padding(Self.darkRing)
            .background(.black.opacity(0.45), in: Circle())
            // One shadow for the whole handle, not one for each disc.
            .compositingGroup()
            .shadow(color: .black.opacity(0.35), radius: Self.shadowRadius, y: Self.shadowDrop)
    }
}
