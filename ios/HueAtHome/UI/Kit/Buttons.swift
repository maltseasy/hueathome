import SwiftUI

/// A button that asks once more before it acts (`Confirm` in web/controls.jsx): the first tap
/// arms it for three seconds, and only a second tap acts. For anything that removes or undoes.
struct ConfirmButton: View {
    var title: String
    /// The small kind, under an automation; else it spans the block.
    var small = false
    var action: () -> Void

    @State private var armed = false

    var body: some View {
        Button {
            if armed {
                armed = false
                action()
            } else {
                armed = true
            }
        } label: {
            Text(armed ? "Tap again to confirm" : title)
                .font(small ? Theme.chip : Theme.button)
                .foregroundStyle(armed ? Color.white : Theme.danger.color)
                .padding(.horizontal, small ? 14 : 18)
                .frame(maxWidth: small ? nil : .infinity, minHeight: small ? 30 : Theme.touchTarget)
                .background(armed ? Theme.danger.color : Theme.block.color, in: Capsule())
                .overlay(Capsule().strokeBorder(armed ? Color.clear : Theme.edge.color))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .task(id: armed) {
            guard armed else { return }
            try? await Task.sleep(for: .seconds(3))
            if !Task.isCancelled { armed = false }
        }
    }
}

/// The page's buttons: the accent one that does the main thing, and the plain one.
struct PageButtonStyle: ButtonStyle {
    var prominent = false
    var danger = false

    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(Theme.button)
            .foregroundStyle(
                !enabled ? Theme.dimmed.color : prominent ? Theme.onAccent.color : danger ? Theme.danger.color : Theme.text.color
            )
            .padding(.horizontal, 18)
            .frame(maxWidth: prominent ? .infinity : nil, minHeight: Theme.touchTarget)
            .background(background, in: Capsule())
            .overlay(Capsule().strokeBorder(prominent ? Color.clear : Theme.edge.color))
            .opacity(configuration.isPressed ? 0.7 : 1)
            .contentShape(Capsule())
    }

    private var background: Color {
        if prominent { return enabled ? Theme.accent.color : Theme.edge.color }
        return Theme.block.color
    }
}

/// The page's text field: rounded, on the field colour, with a hairline.
struct PageFieldStyle: TextFieldStyle {
    func _body(configuration: TextField<_Label>) -> some View {
        configuration
            .font(Theme.body)
            .foregroundStyle(Theme.text.color)
            .padding(.horizontal, 14)
            .frame(minHeight: Theme.touchTarget)
            .background(Theme.field.color, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
            .overlay(RoundedRectangle(cornerRadius: Theme.controlRadius).strokeBorder(Theme.edge.color))
    }
}

/// A name that is saved when the field is left or Return is pressed (`NameField` in
/// web/controls.jsx). An empty name is never saved: the old one comes back.
struct NameField: View {
    var label = "Name"
    var name: String
    var onSave: (String) -> Void

    /// The server's limit, counted in code points as its schema counts (a flag is two, a family four or more),
    /// not in the characters a person sees.
    static let longest = 32

    /// The name cut to the limit, whole characters only.
    static func limited(_ name: String) -> String {
        var kept = ""
        var points = 0
        for character in name {
            points += character.unicodeScalars.count
            if points > longest { break }
            kept.append(character)
        }
        return kept
    }

    @State private var typed: String
    @FocusState private var focused: Bool

    init(label: String = "Name", name: String, onSave: @escaping (String) -> Void) {
        self.label = label
        self.name = name
        self.onSave = onSave
        _typed = State(initialValue: name)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            FieldLabel(text: label)
                .accessibilityHidden(true)
            TextField(label, text: $typed)
                .textFieldStyle(PageFieldStyle())
                .focused($focused)
                .submitLabel(.done)
                .autocorrectionDisabled()
                .onSubmit(save)
                .accessibilityLabel(label)
        }
        .onChange(of: focused) { _, now in
            if !now { save() }
        }
        .onChange(of: typed) { _, now in
            let kept = Self.limited(now)
            if kept != now { typed = kept }
        }
        .onChange(of: name) { _, now in
            // Renamed elsewhere: show it, unless a name is being typed here.
            if !focused { typed = now }
        }
    }

    private func save() {
        let trimmed = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            typed = name
        } else if trimmed != name {
            onSave(trimmed)
        }
    }
}
