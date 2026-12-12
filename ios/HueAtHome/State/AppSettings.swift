import Foundation
import Observation

/// What the app remembers between launches: where the server is.
@Observable
final class AppSettings {
    /// Also settable at launch for a simulator run: `-serverAddress http://localhost:8788`.
    static let addressKey = "serverAddress"

    private(set) var address: ServerAddress?
    /// The one just forgotten: the question starts from it, so a slip is mended rather than retyped.
    private(set) var previous: ServerAddress?
    @ObservationIgnored private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        address = defaults.string(forKey: Self.addressKey).flatMap(ServerAddress.init(typed:))
    }

    func use(_ address: ServerAddress) {
        self.address = address
        defaults.set(address.text, forKey: Self.addressKey)
    }

    func forget() {
        previous = address
        address = nil
        defaults.removeObject(forKey: Self.addressKey)
    }
}

/// Checks an address a person typed before it is kept.
enum AddressCheck {
    /// A wrong address should say so quickly, not after the usual wait for a slow light.
    static let timeout: TimeInterval = 5

    /// The address when a hueathome server answers there. Throws with text that says what to do.
    static func find(_ typed: String, transport: @escaping Transport = APIClient.urlSession()) async throws -> ServerAddress {
        guard let address = ServerAddress(typed: typed) else {
            throw ServerError(
                code: "bad_address", message: "That is not an address. Type the Mac's Tailscale name, such as mac-mini.")
        }
        do {
            _ = try await APIClient(address: address, transport: transport).home(timeout: timeout)
        } catch let error as ServerError where error == .noAnswer {
            throw ServerError(
                code: error.code,
                message: "No answer from \(address.text). Check that Tailscale is on and the server is running.")
        }
        return address
    }
}
