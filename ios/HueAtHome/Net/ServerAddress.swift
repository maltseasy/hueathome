import Foundation

/// Where the server is, as a person types it once: `mac-mini`, `100.101.102.103:8787`, a
/// `.ts.net` name, or a whole `https://` address when Tailscale serves it over HTTPS.
struct ServerAddress: Equatable {
    /// The port the server listens on unless told otherwise (`PORT` in src/config.js).
    static let defaultPort = 8787

    /// Scheme, host and port only, with no trailing slash: `http://mac-mini:8787`.
    let base: URL

    /// Nil when the text holds no usable address.
    init?(typed text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        // Without a scheme, "mac-mini:8787" would parse as the scheme "mac-mini".
        let withScheme = trimmed.contains("://") ? trimmed : "http://" + trimmed
        // Strict, so a space or other stray character is refused rather than percent-encoded.
        guard let typed = URLComponents(string: withScheme, encodingInvalidCharacters: false),
            let scheme = typed.scheme?.lowercased(), ["http", "https"].contains(scheme),
            let host = typed.encodedHost?.lowercased(), !host.isEmpty
        else { return nil }

        var components = URLComponents()
        components.scheme = scheme
        components.encodedHost = host
        components.port = typed.port ?? (scheme == "http" ? Self.defaultPort : nil)
        guard let base = components.url else { return nil }
        self.base = base
    }

    /// The addresses a typed text may mean, in the order to try them. A name with a dot that is not an IP
    /// address, `.local` or `.ts.net` may be a public one served over HTTPS, as the page is then opened: HTTPS
    /// is tried first, then what it would otherwise mean.
    static func candidates(typed text: String) -> [ServerAddress] {
        guard let plain = ServerAddress(typed: text) else { return [] }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.contains("://"), let host = plain.base.host(), isPublicName(host),
            let secure = ServerAddress(typed: "https://" + trimmed)
        else { return [plain] }
        return [secure, plain]
    }

    private static func isPublicName(_ host: String) -> Bool {
        let name = host.trimmingCharacters(in: CharacterSet(charactersIn: "."))
        return name.contains(".") && !name.hasSuffix(".local") && !name.hasSuffix(".ts.net")
            && name.range(of: #"^\d+(\.\d+){3}$"#, options: .regularExpression) == nil
    }

    /// The address as text, to show and to store.
    var text: String { base.absoluteString }

    /// Short, for a button: the name, and the port where it is not the usual one.
    var short: String {
        let host = base.host() ?? text
        guard let port = base.port, port != Self.defaultPort else { return host }
        return "\(host):\(port)"
    }

    /// A path under `/api/v1`, such as `/events`.
    func api(_ path: String) -> URL {
        URL(string: "/api/v1" + path, relativeTo: base)?.absoluteURL ?? base
    }
}
