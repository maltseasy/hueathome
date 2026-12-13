import SwiftUI

/// The first screen of a new install, and where "Use another server" leads: it asks where the
/// server is, and keeps an address only once a hueathome server has answered there.
struct SetupScreen: View {
    let settings: AppSettings

    @State private var typed: String
    @State private var checking = false
    /// Why the last address was not kept, in words to show under the field.
    @State private var problem: String?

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
                VStack(alignment: .leading, spacing: Theme.s06) {
                    heading
                    question
                    Button(checking ? "Connecting…" : "Connect", action: connect)
                        .buttonStyle(.carbon(.primary, size: .large, fill: true))
                        .disabled(checking)
                    // Nothing was forgotten: the server left is one tap away.
                    if let previous = settings.previous {
                        Button("Back to \(previous.short)") { settings.goBack() }
                            .buttonStyle(.carbon(.ghost, fill: true))
                            .disabled(checking)
                            .accessibilityIdentifier("back-to-server")
                    }
                }
                .padding(.horizontal, Theme.pageMargin)
                .padding(.top, Self.topSpace)
                .padding(.bottom, Theme.s06)
                // At least as tall as the screen, so a tap anywhere outside the field lands on
                // the layer behind and puts the keyboard away.
                .frame(maxWidth: .infinity, minHeight: screen.size.height, alignment: .topLeading)
                .background {
                    Color.clear
                        .contentShape(Rectangle())
                        .onTapGesture { UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil) }
                        .accessibilityHidden(true)
                }
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .background(Theme.background.color)
    }

    private var heading: some View {
        VStack(alignment: .leading, spacing: Theme.s03) {
            Text("Lights")
                .type(.heading05)
                .accessibilityAddTraits(.isHeader)
            Text("Where is your server?")
                .type(.headingCompact02)
        }
        .foregroundStyle(Theme.textPrimary.color)
    }

    private var question: some View {
        VStack(alignment: .leading, spacing: Theme.s03) {
            CarbonTextField(
                label: "Server address", text: $typed, prompt: "lights.example.com or mac-mini", large: true,
                autofocus: true, invalid: problem != nil
            )
            .keyboardType(.URL)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.go)
            .onSubmit(connect)
            if let problem {
                Text(problem)
                    .type(.bodyCompact01)
                    .foregroundStyle(Theme.textError.color)
            }
            Text(Self.hint)
                .type(.label01)
                .foregroundStyle(Theme.textSecondary.color)
        }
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
