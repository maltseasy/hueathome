import SwiftUI

/// The first screen of a new install, and where "Use another server" leads: it asks where the
/// server is, and keeps an address only once a hueathome server has answered there.
struct SetupScreen: View {
    let settings: AppSettings

    @State private var typed: String
    @State private var checking = false
    /// Why the last address was not kept, in words to show under the field.
    @State private var problem: String?
    @FocusState private var typing: Bool

    /// The inside of the field, as the page's text boxes have it (`.text-input` in public/styles.css).
    private static let fieldPadding = EdgeInsets(top: 10, leading: 13, bottom: 10, trailing: 13)
    /// The page's placeholders are the muted colour, fainter still.
    private static let placeholderOpacity = 0.7
    private static let hairline: CGFloat = 1
    /// Room above the name, so the screen does not start hard against the status bar.
    private static let topSpace: CGFloat = 48
    /// What to type, and what is filled in when the port is left out.
    private static let hint =
        "The address you open the lights page at, or the name of the Mac that runs it, as Tailscale shows it."

    init(settings: AppSettings) {
        self.settings = settings
        _typed = State(initialValue: settings.previous?.text ?? "")
    }

    var body: some View {
        GeometryReader { screen in
            ScrollView {
                VStack(alignment: .leading, spacing: Theme.sectionGap) {
                    heading
                    question
                    Button(checking ? "Connecting…" : "Connect", action: connect)
                        .buttonStyle(PageButtonStyle(prominent: true))
                        .disabled(checking)
                }
                .padding(.horizontal, Theme.pagePadding)
                .padding(.top, Self.topSpace)
                .padding(.bottom, Theme.sectionGap)
                // At least as tall as the screen, so a tap anywhere outside the field lands on
                // the layer behind and puts the keyboard away.
                .frame(maxWidth: .infinity, minHeight: screen.size.height, alignment: .topLeading)
                .background {
                    Color.clear
                        .contentShape(Rectangle())
                        .onTapGesture { typing = false }
                        .accessibilityHidden(true)
                }
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .background(Theme.page.color)
        // There is one thing to do here: the keyboard is up for it.
        .onAppear { typing = true }
    }

    private var heading: some View {
        VStack(alignment: .leading, spacing: Theme.tileGap) {
            Text("Lights")
                .font(Theme.title)
                .accessibilityAddTraits(.isHeader)
            Text("Where is your server?")
                .font(Theme.blockTitle)
        }
        .foregroundStyle(Theme.text.color)
    }

    private var question: some View {
        VStack(alignment: .leading, spacing: Theme.tileGap) {
            field
            if let problem {
                Text(problem)
                    .font(Theme.choice)
                    .foregroundStyle(Theme.danger.color)
            }
            Text(Self.hint)
                .font(Theme.small)
                .foregroundStyle(Theme.dimmed.color)
        }
    }

    private var field: some View {
        let shape = RoundedRectangle(cornerRadius: Theme.controlRadius)
        let placeholder = Text("lights.example.com or mac-mini")
            .foregroundStyle(Theme.dimmed.color.opacity(Self.placeholderOpacity))
        return TextField("Server address", text: $typed, prompt: placeholder)
            .keyboardType(.URL)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.go)
            .focused($typing)
            .onSubmit(connect)
            // A field with a prompt is otherwise spoken by the prompt alone.
            .accessibilityLabel("Server address")
            .foregroundStyle(Theme.text.color)
            .padding(Self.fieldPadding)
            .frame(minHeight: Theme.touchTarget)
            .background(Theme.field.color, in: shape)
            .overlay {
                shape.strokeBorder(problem == nil ? Theme.edge.color : Theme.danger.color, lineWidth: Self.hairline)
            }
            // The whole box takes the tap, not only the line of text inside it.
            .contentShape(shape)
            .onTapGesture { typing = true }
    }

    /// Asks the address whether a hueathome server is there. The keyboard's "go" and the button
    /// both come here, and only one check runs at a time. The last problem stays up meanwhile,
    /// so nothing shifts under the finger that just pressed.
    private func connect() {
        guard !checking else { return }
        checking = true
        Task {
            do {
                settings.use(try await AddressCheck.find(typed))
            } catch {
                problem = error.localizedDescription
                AccessibilityNotification.Announcement(error.localizedDescription).post()
            }
            checking = false
        }
    }
}
