import Foundation

/// Where home is: a point and how far round it still counts as home. It is kept on this phone alone; the server is
/// only ever told that the phone left or arrived.
struct HomeFence: Codable, Equatable {
    /// What the radius can be, in metres: each is one tap. Apple's own guide puts the least a boundary can be told
    /// from at about 200 m when the phone is moving, so nothing smaller is offered: a smaller circle is noticed
    /// late, or leaves while the phone is still inside.
    static let radii = [250, 500, 1000]
    static let defaultRadius = 250

    var latitude: Double
    var longitude: Double
    /// In metres, one of `radii`.
    var radius: Int

    /// Nil for a point that is no place on Earth, or a radius that is not one of the choices.
    init?(latitude: Double, longitude: Double, radius: Int = HomeFence.defaultRadius) {
        guard latitude.isFinite, longitude.isFinite, (-90...90).contains(latitude), (-180...180).contains(longitude),
            Self.radii.contains(radius)
        else { return nil }
        self.latitude = latitude
        self.longitude = longitude
        self.radius = radius
    }

    /// How it is said: "250 m", "1 km".
    static func text(_ radius: Int) -> String { radius >= 1000 ? "\(radius / 1000) km" : "\(radius) m" }
}

/// Which side of the boundary the phone is on.
enum Side: String, Codable {
    case inside, outside
}

/// What the server is told of the phone: it left home, or arrived there (`POST /location`, `when.location`).
enum Crossing: String, Codable, CaseIterable {
    case leave, arrive

    /// What a reading of the phone's side says: inside is arrived, outside is left.
    init(_ side: Side) {
        self = side == .inside ? .arrive : .leave
    }
}
