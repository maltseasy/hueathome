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

    private static let fieldHeight: CGFloat = 190
    private static let pin: CGFloat = 30

    var body: some View {
        VStack(spacing: 12) {
            HStack(spacing: 0) {
                ForEach(SheetLayout.swatches, id: \.self) { hex in
                    Button {
                        onPick(hex)
                    } label: {
                        Circle()
                            .fill(Color(hex: hex) ?? .clear)
                            .overlay(Circle().strokeBorder(Theme.edge.color))
                            .frame(width: 34, height: 34)
                            .frame(minWidth: 38, minHeight: Theme.touchTarget)
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Colour \(hex)")
                    if hex != SheetLayout.swatches.last { Spacer(minLength: 0) }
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
                // Only the field has rounded corners to keep inside: the pin reaches past its edges.
                ZStack {
                    LinearGradient(
                        colors: ["#ff0000", "#ffff00", "#00ff00", "#00ffff", "#0000ff", "#ff00ff", "#ff0000"].compactMap(Color.init(hex:)),
                        startPoint: .leading, endPoint: .trailing)
                    LinearGradient(colors: [.white.opacity(0), .white], startPoint: .top, endPoint: .bottom)
                }
                .clipShape(RoundedRectangle(cornerRadius: Theme.tileRadius))
                .overlay(RoundedRectangle(cornerRadius: Theme.tileRadius).strokeBorder(Theme.edge.color))
                Circle()
                    .fill(Color(hex: color) ?? .white)
                    .overlay(Circle().strokeBorder(.white, lineWidth: 3))
                    .shadow(color: .black.opacity(0.45), radius: 3, y: 1)
                    .frame(width: Self.pin, height: Self.pin)
                    .offset(x: size.width * place.x - Self.pin / 2, y: size.height * place.y - Self.pin / 2)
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

/// The ring seen from above, the room below it: a dot per segment as it shows, tapped to choose it
/// (`Segments` in web/LightSheet.jsx).
struct SegmentRing: View {
    var colors: [String]
    var chosen: Set<Int>
    var onFlip: (Int) -> Void

    private static let size: CGFloat = 190
    private static let dot: CGFloat = 38
    private static let radius: CGFloat = 72

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            FieldLabel(
                text: "Segments",
                hint: chosen.isEmpty ? "Tap the ones to colour" : "\(chosen.count) chosen: pick a colour")
            ZStack {
                Text("Seen from above, the room below")
                    .font(.caption2)
                    .foregroundStyle(Theme.dimmed.color)
                    .multilineTextAlignment(.center)
                    .frame(width: 90)
                ForEach(Array(colors.enumerated()), id: \.offset) { index, hex in
                    // The first segment is at the bottom, towards the room; the rest run round clockwise.
                    let turn = (90 + 360 / Double(colors.count) * Double(index)) * .pi / 180
                    Button {
                        onFlip(index)
                    } label: {
                        Circle()
                            .fill(Color(hex: hex) ?? .clear)
                            .overlay(Circle().strokeBorder(Theme.edge.color))
                            .overlay {
                                if chosen.contains(index) {
                                    Circle().strokeBorder(Theme.text.color, lineWidth: 3).padding(-6)
                                }
                            }
                            .frame(width: Self.dot, height: Self.dot)
                            .contentShape(Circle())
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
