import SwiftUI

/// The head of a panel: its name, and under it what it is, the pencil that renames it and the way to close it at the
/// right (Carbon's side panel head; `Sheet` in web/controls.jsx). A tap on the pencil puts the one name field right
/// under the title, until the name is saved or the field is left. A panel that is `unnamed` (a new scene) has it open
/// from the start, empty, and keeps it open until it has a name. Without `onRename` there is no pencil.
struct SheetHeader: View {
    var title: String
    var about: String?
    /// Saves the name; false when it was refused.
    var onRename: ((String) async -> Bool)?
    var unnamed = false
    /// Nothing can be sent while the server is lost: the pencil is off.
    var ready = true
    var closeIdentifier: String
    var onClose: () -> Void

    @State private var renaming = false

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.s05) {
            HStack(alignment: .top, spacing: 0) {
                VStack(alignment: .leading, spacing: Theme.s02) {
                    Text(title)
                        .type(.heading03)
                        .foregroundStyle(Theme.textPrimary.color)
                        .lineLimit(2)
                        .accessibilityAddTraits(.isHeader)
                    if let about {
                        Text(about)
                            .type(.bodyCompact01)
                            .foregroundStyle(Theme.textSecondary.color)
                            .lineLimit(1)
                    }
                }
                .padding(.trailing, Theme.s03)
                Spacer(minLength: 0)
                if onRename != nil {
                    iconButton(.edit, "Rename", id: "rename-sheet") { renaming.toggle() }
                        .disabled(!ready)
                        .opacity(ready ? 1 : 0.5)
                }
                iconButton(.close, "Close", id: closeIdentifier, action: onClose)
            }
            if let onRename, renaming {
                NameField(name: unnamed ? "" : title, ready: ready, autofocus: true, onSave: onRename) {
                    // A panel still without a name keeps its field; it closes when the name arrives (`onChange` below).
                    if !unnamed { renaming = false }
                }
                    .padding(.trailing, Theme.s03)
            }
        }
        .padding(EdgeInsets(top: Theme.s06, leading: Theme.s05, bottom: Theme.s05, trailing: Theme.s02))
        .onChange(of: title) { renaming = unnamed }
        .onChange(of: unnamed, initial: true) { _, now in renaming = now }
    }

    private func iconButton(_ icon: CarbonIcon.Name, _ label: String, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            CarbonIcon(name: icon)
                .foregroundStyle(Theme.iconPrimary.color)
                .frame(width: Theme.touchTarget, height: Theme.touchTarget)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier(id)
    }
}
