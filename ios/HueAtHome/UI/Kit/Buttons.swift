import SwiftUI

/// Carbon's button kinds, as the page uses them.
enum ButtonKind {
    case primary, secondary, tertiary, ghost, danger, dangerTertiary, dangerGhost
}

/// A button's height: large, the default, small.
enum ButtonSize {
    case large, medium, small

    var height: CGFloat {
        switch self {
        case .large: Theme.large
        case .medium: Theme.medium
        case .small: Theme.small
        }
    }
}

/// Carbon's button: its label at the left, and a space to the right where its icon sits (`.cds--btn`: 16 in,
/// 63 out). A ghost button without an icon has the same 16 on both sides.
struct CarbonButtonStyle: ButtonStyle {
    var kind = ButtonKind.primary
    var size = ButtonSize.medium
    var icon: CarbonIcon.Name?
    /// Across the whole width it is given.
    var fill = false

    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        let pressed = configuration.isPressed
        let plain = kind == .ghost || kind == .dangerGhost
        configuration.label
            .type(.bodyCompact01)
            .lineLimit(1)
            .frame(maxWidth: fill ? .infinity : nil, alignment: .leading)
            .padding(.leading, Theme.s05)
            .padding(.trailing, plain && icon == nil ? Theme.s05 : 64)
            .overlay(alignment: .trailing) {
                if let icon { CarbonIcon(name: icon, size: 16).padding(.trailing, Theme.s05) }
            }
            .frame(minHeight: size.height)
            .foregroundStyle(foreground(pressed))
            .background(background(pressed))
            .overlay(Rectangle().strokeBorder(border, lineWidth: 1))
            .frame(minHeight: Theme.hit)
            .contentShape(Rectangle())
    }

    private func foreground(_ pressed: Bool) -> Color {
        guard enabled else { return filled ? Theme.textOnColorDisabled.color : Theme.textDisabled.color }
        switch kind {
        case .primary, .secondary, .danger: return Theme.textOnColor.color
        case .tertiary: return pressed ? Theme.textInverse.color : Theme.buttonTertiary.color
        case .ghost: return Theme.linkPrimary.color
        case .dangerTertiary, .dangerGhost: return pressed ? Theme.textOnColor.color : Theme.buttonDangerSecondary.color
        }
    }

    private func background(_ pressed: Bool) -> Color {
        guard enabled else { return filled ? Theme.buttonDisabled.color : .clear }
        switch kind {
        case .primary: return (pressed ? Theme.buttonPrimaryActive : Theme.buttonPrimary).color
        case .secondary: return (pressed ? Theme.buttonSecondaryActive : Theme.buttonSecondary).color
        case .danger: return (pressed ? Theme.buttonDangerActive : Theme.buttonDanger).color
        case .tertiary: return pressed ? Theme.buttonTertiary.color : .clear
        case .ghost: return pressed ? Theme.backgroundSelected.color : .clear
        case .dangerTertiary, .dangerGhost: return pressed ? Theme.buttonDangerActive.color : .clear
        }
    }

    private var border: Color {
        guard enabled else { return kind == .tertiary || kind == .dangerTertiary ? Theme.buttonDisabled.color : .clear }
        switch kind {
        case .tertiary: return Theme.buttonTertiary.color
        case .dangerTertiary: return Theme.buttonDangerSecondary.color
        default: return .clear
        }
    }

    private var filled: Bool { kind == .primary || kind == .secondary || kind == .danger }
}

extension ButtonStyle where Self == CarbonButtonStyle {
    static func carbon(
        _ kind: ButtonKind = .primary, size: ButtonSize = .medium, icon: CarbonIcon.Name? = nil, fill: Bool = false
    ) -> CarbonButtonStyle {
        CarbonButtonStyle(kind: kind, size: size, icon: icon, fill: fill)
    }
}

/// A button that asks once more before it acts (`Confirm` in web/controls.jsx): the first tap arms it, red, for
/// three seconds, and only a second tap acts. For anything that removes or undoes.
struct ConfirmButton: View {
    var title: String
    /// What the armed button says where there is more to tell than that it asks again: what else goes.
    var armedTitle: String?
    var kind = ButtonKind.dangerTertiary
    var size = ButtonSize.medium
    /// Across the whole width it is given.
    var fill = false
    var action: () -> Void

    @State private var armed = false

    var body: some View {
        Button {
            if armed {
                armed = false
                action()
            } else {
                armed = true
                AccessibilityNotification.Announcement(armedTitle ?? "Tap again to confirm").post()
            }
        } label: {
            // Armed it may say much, which has to be read whole: it takes a second line where it needs one.
            Text(armed ? armedTitle ?? "Tap again to confirm" : title)
                .lineLimit(nil)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.vertical, Theme.s02)
        }
        .buttonStyle(.carbon(armed ? .danger : kind, size: size, fill: fill))
        // Armed is felt, as it is seen: the next tap does it.
        .sensoryFeedback(.warning, trigger: armed) { _, armed in armed }
        .task(id: armed) {
            guard armed else { return }
            try? await Task.sleep(for: .seconds(3))
            if !Task.isCancelled { armed = false }
        }
    }
}

/// A text field as Carbon draws it: its label over it, the field on a layer with a line under it, and a ring
/// round it while it has focus. Also for a password.
struct CarbonTextField: View {
    var label: String
    @Binding var text: String
    var prompt: String?
    var secure = false
    /// 48 high where the page asks for large, else 40.
    var large = false
    /// Where there is one thing to do on the screen, the keyboard is up for it.
    var autofocus = false
    /// A ring in the error colour, for an address that was not kept.
    var invalid = false
    var onFocusChange: (Bool) -> Void = { _ in }

    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.s03) {
            Text(label)
                .type(.label01)
                .foregroundStyle(Theme.textSecondary.color)
                .accessibilityHidden(true)
            Group {
                if secure {
                    SecureField(label, text: $text, prompt: placeholder)
                } else {
                    TextField(label, text: $text, prompt: placeholder)
                }
            }
            .type(.bodyCompact01)
            .foregroundStyle(Theme.textPrimary.color)
            .focused($focused)
            .padding(.horizontal, Theme.s05)
            .frame(minHeight: large ? Theme.large : Theme.medium)
            .background(Theme.field.color)
            .overlay(alignment: .bottom) { Rectangle().fill(Theme.borderStrong.color).frame(height: 1) }
            .overlay {
                if invalid {
                    Rectangle().strokeBorder(Theme.supportError.color, lineWidth: 2)
                } else if focused {
                    Rectangle().strokeBorder(Theme.focus.color, lineWidth: 2)
                }
            }
            .frame(minHeight: Theme.hit)
            .contentShape(Rectangle())
            .onTapGesture { focused = true }
            .accessibilityLabel(label)
        }
        .onChange(of: focused) { _, now in onFocusChange(now) }
        .onAppear { if autofocus { focused = true } }
    }

    private var placeholder: Text? {
        prompt.map { Text($0).foregroundStyle(Theme.textPlaceholder.color) }
    }
}

/// A name that is saved when the field is left or Return is pressed (`NameField` in
/// web/controls.jsx). An empty name is never saved: the old one comes back. One left while nothing can be sent
/// (`ready` false) stays in the field, and is saved once something can. One the server refused (`onSave` says
/// false) stays too, to be put right, and is sent again only when the field is left again. `onDone` is told when
/// the name is saved or the field is left with nothing to save.
struct NameField: View {
    var label = "Name"
    var name: String
    var ready = true
    var autofocus = false
    var onSave: (String) async -> Bool
    var onDone: () -> Void = {}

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

    /// What is in the field, and whether it still has to be sent.
    struct Draft: Equatable {
        var typed: String
        /// Left while nothing could be sent.
        private(set) var waiting = false

        init(typed: String) { self.typed = typed }

        /// The field is left: the name to send now, if any.
        mutating func leave(saved: String, ready: Bool) -> String? {
            let trimmed = typed.trimmingCharacters(in: .whitespacesAndNewlines)
            waiting = false
            if trimmed.isEmpty { typed = saved }
            if trimmed.isEmpty || trimmed == saved { return nil }
            waiting = !ready
            return ready ? trimmed : nil
        }

        /// Something can be sent again: only what could not be when the field was left is.
        mutating func resume(saved: String) -> String? {
            waiting ? leave(saved: saved, ready: true) : nil
        }
    }

    @State private var draft: Draft
    @State private var focused = false

    init(
        label: String = "Name", name: String, ready: Bool = true, autofocus: Bool = false,
        onSave: @escaping (String) async -> Bool, onDone: @escaping () -> Void = {}
    ) {
        self.label = label
        self.name = name
        self.ready = ready
        self.autofocus = autofocus
        self.onSave = onSave
        self.onDone = onDone
        _draft = State(initialValue: Draft(typed: name))
    }

    var body: some View {
        CarbonTextField(label: label, text: $draft.typed, autofocus: autofocus) { now in
            focused = now
            if !now { save() }
        }
        .submitLabel(.done)
        .autocorrectionDisabled()
        .onSubmit(save)
        .onChange(of: draft.typed) { _, now in
            let kept = Self.limited(now)
            if kept != now { draft.typed = kept }
        }
        .onChange(of: name) { _, now in
            // Renamed elsewhere: show it, unless a name is being typed here.
            if !focused { draft.typed = now }
        }
        .onChange(of: ready) { _, now in
            if now && !focused, let next = draft.resume(saved: name) { send(next) }
        }
    }

    private func save() {
        guard let next = draft.leave(saved: name, ready: ready) else {
            if !draft.waiting { onDone() }
            return
        }
        send(next)
    }

    private func send(_ next: String) {
        Task { if await onSave(next) { onDone() } }
    }
}
