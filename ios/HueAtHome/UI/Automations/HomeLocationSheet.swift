import MapKit
import SwiftUI

/// Where home is: a point on a map and how far round it still counts, set from where the phone is now or by a tap on
/// the map, in a sheet like the automation editor. What is saved stays on this phone.
struct HomeLocationSheet: View {
    var onDone: () -> Void

    /// A point as the map and the saved place hold it.
    private struct Spot: Equatable {
        var latitude: Double
        var longitude: Double

        var coordinate: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: latitude, longitude: longitude) }
    }

    @Environment(HomeWatch.self) private var watch
    @State private var spot: Spot?
    @State private var radius: Int
    @State private var position: MapCameraPosition
    @State private var finding = false
    @State private var lost = false

    init(home: HomeFence?, onDone: @escaping () -> Void) {
        self.onDone = onDone
        let spot = home.map { Spot(latitude: $0.latitude, longitude: $0.longitude) }
        _spot = State(initialValue: spot)
        _radius = State(initialValue: home?.radius ?? HomeFence.defaultRadius)
        _position = State(initialValue: spot.map { Self.camera($0, radius: home?.radius ?? HomeFence.defaultRadius) } ?? .userLocation(fallback: .automatic))
    }

    private static func camera(_ spot: Spot, radius: Int) -> MapCameraPosition {
        let span = max(Double(radius) * 6, 800)
        return .region(MKCoordinateRegion(center: spot.coordinate, latitudinalMeters: span, longitudinalMeters: span))
    }

    private var fence: HomeFence? {
        spot.flatMap { HomeFence(latitude: $0.latitude, longitude: $0.longitude, radius: radius) }
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            map
            ScrollView {
                PanelBody {
                    PanelSection {
                        Button {
                            findMe()
                        } label: {
                            Text(finding ? "Finding where you are…" : "Use where I am now")
                        }
                        .buttonStyle(.carbon(.secondary, fill: true))
                        .disabled(finding)
                        .accessibilityIdentifier("use-here")
                        Text(
                            lost
                                ? "Could not find where you are. Tap the map to put the point there instead."
                                : "Or tap the map to put the point there."
                        )
                        .type(.label01)
                        .foregroundStyle(lost ? Theme.textError.color : Theme.textSecondary.color)
                    }
                    PanelSection {
                        Choice(
                            label: "Round it", hint: HomeFence.text(radius),
                            options: HomeFence.radii.map { ChoiceOption(value: String($0), label: HomeFence.text($0)) },
                            value: String(radius)
                        ) { radius = Int($0) ?? radius }
                        .accessibilityIdentifier("home-radius")
                    }
                    PanelSection {
                        Text(
                            "Lights tells your server when you leave and when you come back, also while the app is closed. For that iOS has to let it know where you are, always, and precisely. Where home is stays on this phone: only the word left or arrived is sent."
                        )
                        .type(.bodyCompact01)
                        .foregroundStyle(Theme.textSecondary.color)
                        Text("One phone only: the server keeps a single answer to whether you are home, so set this on the phone you carry and on no other.")
                            .type(.label01)
                            .foregroundStyle(Theme.textSecondary.color)
                        if let missing = watch.access.missing {
                            MissingNotice(missing: missing)
                        }
                    }
                    if watch.home != nil {
                        PanelSection {
                            ConfirmButton(title: "Remove home location", fill: true) {
                                watch.removeHome()
                                onDone()
                            }
                            .accessibilityIdentifier("remove-home")
                        }
                    }
                }
                .padding(.horizontal, Theme.s05)
                .padding(.top, Theme.s05)
                .padding(.bottom, Theme.s07)
            }
            .scrollIndicators(.hidden)
            footer
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("home-location-sheet")
        .background(Theme.layer.color)
        .presentationDetents([.fraction(0.88)])
        .presentationDragIndicator(.hidden)  // the system draws it as a round pill
        .presentationBackground(Theme.layer.color)
        .presentationCornerRadius(0)
    }

    private var header: some View {
        HStack(alignment: .top, spacing: Theme.s03) {
            Text("Home location")
                .type(.heading03)
                .foregroundStyle(Theme.textPrimary.color)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            Button {
                onDone()
            } label: {
                CarbonIcon(name: .close)
                    .foregroundStyle(Theme.iconPrimary.color)
                    .frame(width: Theme.touchTarget, height: Theme.touchTarget)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close")
            .accessibilityIdentifier("close-home")
        }
        .padding(EdgeInsets(top: Theme.s06, leading: Theme.s05, bottom: Theme.s05, trailing: Theme.s02))
    }

    /// The point, the circle round it, and the phone itself where it is allowed to be shown.
    private var map: some View {
        MapReader { proxy in
            Map(position: $position, interactionModes: [.pan, .zoom]) {
                UserAnnotation()
                if let spot {
                    MapCircle(center: spot.coordinate, radius: CLLocationDistance(radius))
                        .foregroundStyle(Theme.linkPrimary.color.opacity(0.2))
                        .stroke(Theme.linkPrimary.color, lineWidth: 2)
                    Annotation("Home", coordinate: spot.coordinate, anchor: .center) {
                        CarbonIcon(name: .home, size: 16)
                            .foregroundStyle(Color.white)
                            .frame(width: 28, height: 28)
                            .background(Theme.linkPrimary.color)
                    }
                }
            }
            .mapControls {}
            .onTapGesture(coordinateSpace: .local) { point in
                if let place = proxy.convert(point, from: .local) {
                    spot = Spot(latitude: place.latitude, longitude: place.longitude)
                }
            }
        }
        .frame(height: 280)
        .accessibilityIdentifier("home-map")
    }

    private var footer: some View {
        Button(watch.home == nil ? "Save home location" : "Save changes") { save() }
            .buttonStyle(.carbon(.primary, size: .large, fill: true))
            .disabled(fence == nil)
            .accessibilityIdentifier("save-home")
            .padding(Theme.s05)
            .background(Theme.layer.color)
            .overlay(alignment: .top) { Rectangle().fill(Theme.borderSubtle.color).frame(height: 1) }
    }

    private func findMe() {
        finding = true
        lost = false
        Task {
            if let here = await watch.here() {
                let found = Spot(latitude: here.latitude, longitude: here.longitude)
                spot = found
                withAnimation { position = Self.camera(found, radius: radius) }
            } else {
                lost = true
            }
            finding = false
        }
    }

    /// Keeps the place, and asks iOS for what watching it needs if that is still to be asked.
    private func save() {
        guard let fence else { return }
        watch.save(fence)
        if let step = watch.access.missing?.step, step == .allow || step == .allowAlways { watch.ask() }
        onDone()
    }
}
