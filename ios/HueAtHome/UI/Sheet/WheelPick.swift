import Foundation

/// Where a finger last put the wheel's handle, and when that still counts. A colour worked back
/// from its hex can land a point away from the finger, so the finger's own place is what shows
/// for as long as the store shows the colour it stands for. Pure, so the rules have tests.
struct WheelPick: Equatable {
    /// White, where the handle rests when the light has no one colour to show.
    static let centre = HueSaturation(hue: 0, saturation: 0)

    private(set) var place: HueSaturation?

    /// What the handle stands on: the finger's place while the store shows that colour, else the
    /// light's colour, else the centre.
    func shown(for color: String?) -> HueSaturation {
        if let place, ColorMath.hex(place) == color { return place }
        return color.flatMap(ColorMath.hueSaturation) ?? Self.centre
    }

    /// Puts the handle on a colour. Returns the `"#rrggbb"` to send, or nil when it is the
    /// colour the wheel already shows (as the page's wheel emits only a colour that differs).
    mutating func move(to next: HueSaturation, showing color: String?) -> String? {
        // The finger's place comes first: between a touch and the store's answer to it, that
        // place is what the wheel last sent, and `color` is still the one before.
        let before = ColorMath.hex(place ?? shown(for: color))
        place = next
        let hex = ColorMath.hex(next)
        return hex == before ? nil : hex
    }

    /// The store shows `color` now. When that is not the finger's colour (another one was set,
    /// or a command failed and the truth is back), the finger's place stands for nothing.
    mutating func follow(_ color: String?) {
        if let place, ColorMath.hex(place) != color { self.place = nil }
    }
}
