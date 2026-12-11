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

    /// The address as text, to show and to store.
    var text: String { base.absoluteString }

    /// A path under `/api/v1`, such as `/events`.
    func api(_ path: String) -> URL {
        URL(string: "/api/v1" + path, relativeTo: base)?.absoluteURL ?? base
    }

    /// The server's own page, opened on one of its screens (`automations`, `settings`) when named.
    func page(screen: String? = nil) -> URL {
        URL(string: "/" + (screen.map { "#" + $0 } ?? ""), relativeTo: base)?.absoluteURL ?? base
    }
}
