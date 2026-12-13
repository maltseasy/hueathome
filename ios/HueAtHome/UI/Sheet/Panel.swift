import SwiftUI

/// The panel's sections, one after another, each with a rule above it (`.panel-body` on the page).
struct PanelBody<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Group(subviews: content) { sections in
                ForEach(sections.indices, id: \.self) { index in
                    if index > 0 {
                        Rectangle().fill(Theme.borderSubtle.color).frame(height: 1)
                            .padding(.vertical, Theme.s07)
                    }
                    sections[index]
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A section's heading, a little closer to what it heads than the controls are to each other (`h3.label`).
struct PanelHeading: View {
    var text: String

    var body: some View {
        Text(text)
            .type(.headingCompact01)
            .foregroundStyle(Theme.textPrimary.color)
            .accessibilityAddTraits(.isHeader)
    }
}

/// A section: its controls 24 apart, under its heading if it has one.
struct PanelSection<Content: View>: View {
    var heading: String?
    /// To send VoiceOver to the heading from a control that is about to go.
    var headingFocus: AccessibilityFocusState<Bool>.Binding?
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.s05) {
            if let heading {
                if let headingFocus {
                    PanelHeading(text: heading).accessibilityFocused(headingFocus)
                } else {
                    PanelHeading(text: heading)
                }
            }
            VStack(alignment: .leading, spacing: Theme.s06) { content }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
