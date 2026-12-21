import SwiftUI

/// A page's title: "Home", "Automations", "Settings" (`.page-head h1`).
struct PageTitle: View {
    var text: String

    var body: some View {
        Text(text)
            .type(.heading05)
            .foregroundStyle(Theme.textPrimary.color)
            .accessibilityAddTraits(.isHeader)
    }
}

/// A section of a page: its heading, with an action at its right (`.section-head`).
struct SectionHeading<Trailing: View>: View {
    var text: String
    /// The first under the page's title, which has no room above it.
    var first = false
    @ViewBuilder var trailing: Trailing

    var body: some View {
        HStack(spacing: Theme.s05) {
            Text(text)
                .type(.heading03)
                .foregroundStyle(Theme.textPrimary.color)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            trailing
        }
        .padding(EdgeInsets(top: first ? 0 : Theme.s09, leading: 0, bottom: Theme.s05, trailing: 0))
    }
}

extension SectionHeading where Trailing == EmptyView {
    init(_ text: String, first: Bool = false) {
        self.init(text: text, first: first) { EmptyView() }
    }
}

/// A block on the first layer, which holds what belongs together: Carbon's tile.
extension View {
    func tile(padding: EdgeInsets = EdgeInsets(top: Theme.s05, leading: Theme.s05, bottom: Theme.s05, trailing: Theme.s05)) -> some View {
        self.padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.layer.color)
    }
}

/// A list of rows on the first layer (a step lighter in a panel, as a tile is), each a line with a rule under it:
/// Carbon's contained list.
struct ListBlock<Content: View>: View {
    @ViewBuilder var content: Content
    @Environment(\.tileGround) private var ground

    var body: some View {
        VStack(spacing: 0) {
            Group(subviews: content) { rows in
                ForEach(rows.indices, id: \.self) { index in
                    rows[index]
                    if index < rows.count - 1 { Rectangle().fill(Theme.borderSubtle.color).frame(height: 1) }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(ground.color)
    }
}

/// What a row that can be tapped does when it is pressed: it takes the hover colour of its layer.
struct RowButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(configuration.isPressed ? Theme.layerHover.color : Color.clear)
            .contentShape(Rectangle())
    }
}

extension View {
    /// A line of a list: padded as Carbon's contained list items are (14 above and below), at least 48 tall.
    func listRow(minHeight: CGFloat = Theme.large) -> some View {
        padding(.horizontal, Theme.s05)
            .padding(.vertical, 14)
            .frame(maxWidth: .infinity, minHeight: minHeight, alignment: .leading)
    }
}

/// What a device or a connection is doing: a small square of its colour and the words (`.status`), or the
/// words alone in the quieter colour. A device's square has a faint line about it, since its light may be a pale
/// white on a white page (`.doing.status` on the page).
struct StateLabel: View {
    var text: String
    var mark: Mark
    /// A connection's square has none.
    var edged = true

    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        // At the largest sizes it wraps: held to one line it would take the room of what it stands beside.
        let large = textSize.isAccessibilitySize
        HStack(spacing: Theme.s03) {
            if let dot {
                Rectangle().fill(dot).frame(width: 8, height: 8)
                    .overlay { if edged { Rectangle().strokeBorder(Theme.darkInk.opacity(0.35), lineWidth: 1) } }
                    .accessibilityHidden(true)
            }
            Text(text)
                .type(.bodyCompact01)
                .monospacedDigit()
                .foregroundStyle(mark == .quiet ? Theme.textSecondary.color : mark == .error ? Theme.textError.color : Theme.textPrimary.color)
                .lineLimit(large ? nil : 1)
        }
        .fixedSize(horizontal: !large, vertical: true)
        .accessibilityElement(children: .combine)
    }

    private var dot: Color? {
        switch mark {
        case .none, .quiet: nil
        case .plain: Theme.iconSecondary.color
        case .ok: Theme.supportSuccess.color
        case .warn: Theme.supportWarning.color
        case .error: Theme.supportError.color
        case .glow(let hex): Color(hex: hex)
        }
    }
}

/// Something to do about what a notice says.
struct NoticeAction {
    var title: String
    var run: () -> Void
}

/// What the app says in a line, in Carbon's inline notification: a rule at its left in the colour of its kind, a
/// round-cornered-nowhere icon, a title and what it has to say.
struct Notice: View {
    enum Kind { case info, warning, error }

    var kind: Kind
    var title: String?
    var text: String?
    var action: NoticeAction?

    var body: some View {
        HStack(alignment: .top, spacing: Theme.s03) {
            CarbonIcon(name: icon, size: 16)
                .foregroundStyle(colour)
                .padding(.top, 1)
            VStack(alignment: .leading, spacing: 0) {
                if let title {
                    Text(title).type(.headingCompact01).foregroundStyle(Theme.textPrimary.color)
                }
                if let text {
                    Text(text).type(.bodyCompact01).foregroundStyle(Theme.textPrimary.color)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityElement(children: .combine)
            Spacer(minLength: 0)
            if let action {
                Button(action.title, action: action.run)
                    .buttonStyle(.carbon(.ghost, size: .small))
                    .fixedSize()
                    .padding(.vertical, -Theme.s03)
            }
        }
        .padding(EdgeInsets(top: 14, leading: Theme.s05, bottom: 14, trailing: action == nil ? Theme.s05 : Theme.s02))
        .frame(maxWidth: .infinity, minHeight: Theme.large, alignment: .leading)
        .background(ground.color)
        .overlay(alignment: .leading) { Rectangle().fill(colour).frame(width: 3) }
        .accessibilityElement(children: action == nil ? .combine : .contain)
    }

    private var colour: Color {
        switch kind {
        case .info: Theme.supportInfo.color
        case .warning: Theme.supportWarning.color
        case .error: Theme.supportError.color
        }
    }

    private var ground: Token {
        switch kind {
        case .info: Theme.notificationInfo
        case .warning: Theme.notificationWarning
        case .error: Theme.notificationError
        }
    }

    private var icon: CarbonIcon.Name {
        switch kind {
        case .info: .informationFilled
        case .warning: .warningAltFilled
        case .error: .errorFilled
        }
    }
}

/// Lays its children out in rows, starting a new row when the next one would not fit.
struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = rows(subviews, width: proposal.width ?? .infinity)
        let height = rows.map(\.height).reduce(0, +) + spacing * CGFloat(max(rows.count - 1, 0))
        let width = rows.map(\.width).max() ?? 0
        return CGSize(width: proposal.width ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in rows(subviews, width: bounds.width) {
            var x = bounds.minX
            for index in row.items {
                let size = subviews[index].sizeThatFits(.unspecified)
                subviews[index].place(
                    at: CGPoint(x: x, y: y + (row.height - size.height) / 2), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private struct Row {
        var items: [Int] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    private func rows(_ subviews: Subviews, width: CGFloat) -> [Row] {
        var rows: [Row] = []
        var row = Row()
        for index in subviews.indices {
            let size = subviews[index].sizeThatFits(.unspecified)
            let needed = row.items.isEmpty ? size.width : row.width + spacing + size.width
            if !row.items.isEmpty && needed > width {
                rows.append(row)
                row = Row()
            }
            row.width = row.items.isEmpty ? size.width : row.width + spacing + size.width
            row.height = max(row.height, size.height)
            row.items.append(index)
        }
        if !row.items.isEmpty { rows.append(row) }
        return rows
    }
}
