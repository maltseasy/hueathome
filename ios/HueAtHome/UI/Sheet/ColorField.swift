import SwiftUI

/// Colour as swatches and a field to put a finger in: hue across, pale at the bottom, vivid at the
/// top (`Colour` in web/LightSheet.jsx). How bright a light is has its own slider, so there are no
/// dark colours here.
struct ColorField: View {
    /// Who it colours, to speak it: "Reading light".
    var subject: String
    var color: String
    var enabled = true
    var onPick: (String) -> Void

    private static let fieldHeight: CGFloat = 192
    private static let pin = Theme.s07

    var body: some View {
        VStack(spacing: Theme.s06) {
            // No gap between the buttons: each swatch stands in from its own edges, so all the row answers.
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: SheetLayout.swatches.count), spacing: 0) {
                ForEach(SheetLayout.swatches, id: \.hex) { name, hex in
                    let chosen = hex.lowercased() == color.lowercased()
                    Button {
                        onPick(hex)
                    } label: {
                        Rectangle()
                            .fill(Color(hex: hex) ?? .clear)
                            .overlay(Rectangle().strokeBorder(Theme.borderSubtle.color))
                            .frame(height: Theme.medium)
                            .overlay {
                                if chosen {
                                    Rectangle().strokeBorder(Theme.borderInverse.color, lineWidth: 2).padding(-4)
                                }
                            }
                            .padding(.vertical, 2)
                            .padding(.horizontal, Theme.s02)
                            .frame(minHeight: Theme.touchTarget)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(name)
                    .accessibilityAddTraits(chosen ? .isSelected : [])
                }
            }
            field
        }
        .opacity(enabled ? 1 : 0.5)
        .allowsHitTesting(enabled)
    }

    /// "Hue 60°, saturation 80%": what a colour sounds like.
    private var spoken: String {
        guard let now = ColorMath.hueSaturation(color) else { return color }
        return "Hue \(now.hue)°, saturation \(Int((now.saturation * 100).rounded()))%"
    }

    private var field: some View {
        GeometryReader { geometry in
            let size = geometry.size
            let place = ColorMath.hueSaturation(color).map(ColorMath.place) ?? (x: 0, y: 1)
            ZStack(alignment: .topLeading) {
                ZStack {
                    LinearGradient(
                        colors: ["#ff0000", "#ffff00", "#00ff00", "#00ffff", "#0000ff", "#ff00ff", "#ff0000"].compactMap(Color.init(hex:)),
                        startPoint: .leading, endPoint: .trailing)
                    LinearGradient(colors: [.white.opacity(0), .white], startPoint: .top, endPoint: .bottom)
                }
                .overlay(Rectangle().strokeBorder(Theme.borderSubtle.color))
                Rectangle()
                    .fill(Color(hex: color) ?? .white)
                    .overlay(Rectangle().strokeBorder(Theme.textOnColor.color, lineWidth: 3))
                    .overlay(Rectangle().strokeBorder(Color.black.opacity(0.3), lineWidth: 1).padding(-1))
                    .frame(width: Self.pin, height: Self.pin)
                    // Never over the field's edge: its centre travels the field less half the pin on each side.
                    .offset(x: (size.width - Self.pin) * place.x, y: (size.height - Self.pin) * place.y)
                    .allowsHitTesting(false)
            }
            .contentShape(Rectangle())
            .gesture(
                TouchGesture(mode: .field) { point in
                    guard size.width > 0, size.height > 0 else { return }
                    onPick(ColorMath.hex(ColorMath.field(x: Double(point.x / size.width), y: Double(point.y / size.height))))
                })
        }
        .frame(height: Self.fieldHeight)
        .accessibilityElement()
        .accessibilityLabel("\(subject) colour")
        .accessibilityValue(spoken)
        .accessibilityAdjustableAction { direction in
            // A swipe moves the hue along; the field itself is for a finger.
            guard var now = ColorMath.hueSaturation(color) else { return }
            now.hue = (now.hue + (direction == .increment ? 15 : 345)) % 360
            onPick(ColorMath.hex(now))
        }
    }
}

/// The ring seen from above, the room below it: a square per segment as it shows, tapped to choose it
/// (`Segments` in web/LightSheet.jsx).
struct SegmentRing: View {
    var colors: [String]
    var chosen: Set<Int>
    var onFlip: (Int) -> Void

    private static let size: CGFloat = 224
    private static let dot = Theme.medium
    private static let radius: CGFloat = 84

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.s02) {
            Text("Segments")
                .type(.label01)
                .foregroundStyle(Theme.textSecondary.color)
            Text(chosen.isEmpty ? "Tap the ones to colour" : "\(chosen.count) chosen: pick a colour")
                .type(.label01)
                .foregroundStyle(Theme.textSecondary.color)
            ZStack {
                Text("Seen from above, the room below")
                    .type(.label01)
                    .foregroundStyle(Theme.textSecondary.color)
                    .multilineTextAlignment(.center)
                    .frame(width: 120)
                ForEach(Array(colors.enumerated()), id: \.offset) { index, hex in
                    // The first segment is at the bottom, towards the room; the rest run round clockwise.
                    let turn = (90 + 360 / Double(colors.count) * Double(index)) * .pi / 180
                    Button {
                        onFlip(index)
                    } label: {
                        Rectangle()
                            .fill(Color(hex: hex) ?? .clear)
                            .overlay(Rectangle().strokeBorder(Theme.borderSubtle.color))
                            .overlay {
                                if chosen.contains(index) {
                                    Rectangle().strokeBorder(Theme.borderInverse.color, lineWidth: 2).padding(-4)
                                }
                            }
                            .frame(width: Self.dot, height: Self.dot)
                            .frame(width: Theme.hit, height: Theme.hit)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .offset(x: cos(turn) * Self.radius, y: sin(turn) * Self.radius)
                    .accessibilityLabel("Segment \(index + 1)")
                    .accessibilityAddTraits(chosen.contains(index) ? .isSelected : [])
                }
            }
            .frame(width: Self.size, height: Self.size)
            .frame(maxWidth: .infinity)
        }
    }
}
