import Foundation
import Observation

/// What the app remembers between launches: where the server is, and where home is.
@Observable
final class AppSettings {
    /// Also settable at launch for a simulator run: `-serverAddress http://localhost:8788`.
    static let addressKey = "serverAddress"
    static let homeKey = "homeLocation"

    private(set) var address: ServerAddress?
    /// The server left by "Use another server": it stays saved, and can be gone back to, until another one has
    /// answered. The question starts from it, so a slip is mended rather than retyped.
    private(set) var previous: ServerAddress?
    /// Where home is, for the phone to tell the server when it leaves and arrives. It stays on this phone: the
    /// server never gets a coordinate.
    private(set) var home: HomeFence?
    @ObservationIgnored private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        address = defaults.string(forKey: Self.addressKey).flatMap(ServerAddress.init(typed:))
        home = defaults.data(forKey: Self.homeKey).flatMap { try? JSONDecoder().decode(HomeFence.self, from: $0) }
    }

    /// The server to tell: the one in use, or the one left while another is being asked for.
    var reachable: ServerAddress? { address ?? previous }

    func setHome(_ fence: HomeFence?) {
        home = fence
        if let fence, let data = try? JSONEncoder().encode(fence) {
            defaults.set(data, forKey: Self.homeKey)
        } else {
            defaults.removeObject(forKey: Self.homeKey)
        }
    }

    func use(_ address: ServerAddress) {
        self.address = address
        previous = nil
        defaults.set(address.text, forKey: Self.addressKey)
    }

    /// Asks where the server is, without forgetting the one in use: only an address that answers replaces it.
    func askAgain() {
        previous = address
        address = nil
    }

    /// Back to the server that was left, without asking it first: it was the one in use.
    func goBack() {
        if let previous { use(previous) }
    }
}

/// Checks an address a person typed before it is kept.
enum AddressCheck {
    /// A wrong address should say so quickly, not after the usual wait for a slow light.
    static let timeout: TimeInterval = 5

    /// The address when a hueathome server answers there: each thing the text may mean is tried in turn
    /// (`ServerAddress.candidates`). Throws with text that says what to do.
    static func find(_ typed: String, transport: @escaping Transport = APIClient.urlSession()) async throws -> ServerAddress {
        let candidates = ServerAddress.candidates(typed: typed)
        guard let first = candidates.first else {
            throw ServerError(
                code: "bad_address", message: "That is not an address. Type the Mac's Tailscale name, such as mac-mini.")
        }
        // What something that did answer said, which tells more than silence does.
        var refused: Error?
        for address in candidates {
            do {
                _ = try await APIClient(address: address, transport: transport).home(timeout: timeout)
                return address
            } catch let error as ServerError where error == .noAnswer {
                continue
            } catch let error as ServerError {
                refused = refused ?? error
            }
        }
        if let refused { throw refused }
        let tried = candidates.count == 1 ? first.text : typed.trimmingCharacters(in: .whitespacesAndNewlines)
        throw ServerError(
            code: ServerError.noAnswer.code,
            message: "No answer from \(tried). Check that Tailscale is on and the server is running.")
    }
}
