import Foundation
import Testing
@testable import HueAtHome

struct ServerAddressTests {
    @Test(arguments: [
        ("mac-mini", "http://mac-mini:8787"),
        ("  mac-mini:8787 \n", "http://mac-mini:8787"),
        ("100.101.102.103", "http://100.101.102.103:8787"),
        ("100.101.102.103:9000", "http://100.101.102.103:9000"),
        ("Mac-Mini.Example-Tailnet.ts.net", "http://mac-mini.example-tailnet.ts.net:8787"),
        ("http://mac-mini:8787/", "http://mac-mini:8787"),
        ("http://mac-mini:8787/#settings", "http://mac-mini:8787"),
        ("http://mac-mini/api/v1/state?x=1", "http://mac-mini:8787"),
        ("localhost:8788", "http://localhost:8788"),
    ])
    func whatIsTypedBecomesAPlainHttpAddressOnTheServersPort(typed: String, expected: String) {
        #expect(ServerAddress(typed: typed)?.text == expected)
    }

    @Test(arguments: [
        ("lights.example.com", ["https://lights.example.com", "http://lights.example.com:8787"]),
        ("lights.example.com:8443", ["https://lights.example.com:8443", "http://lights.example.com:8443"]),
        ("mac-mini", ["http://mac-mini:8787"]),
        ("mac-mini.local", ["http://mac-mini.local:8787"]),
        ("mac-mini.example-tailnet.ts.net", ["http://mac-mini.example-tailnet.ts.net:8787"]),
        ("100.101.102.103", ["http://100.101.102.103:8787"]),
        ("[fd7a:115c:a1e0::1]", ["http://[fd7a:115c:a1e0::1]:8787"]),
        ("http://lights.example.com", ["http://lights.example.com:8787"]),
        ("mac mini", []),
    ])
    func aPublicNameIsTriedOverHttpsFirst(typed: String, expected: [String]) {
        #expect(ServerAddress.candidates(typed: typed).map(\.text) == expected)
    }

    @Test func anHttpsAddressKeepsItsOwnPort() {
        #expect(ServerAddress(typed: "https://mac-mini.example-tailnet.ts.net")?.text == "https://mac-mini.example-tailnet.ts.net")
        #expect(ServerAddress(typed: "https://mac-mini.example-tailnet.ts.net:8443/")?.text == "https://mac-mini.example-tailnet.ts.net:8443")
    }

    @Test func anIPv6AddressKeepsItsBrackets() {
        #expect(ServerAddress(typed: "[fd7a:115c:a1e0::1]:8787")?.text == "http://[fd7a:115c:a1e0::1]:8787")
    }

    @Test(arguments: ["", "   ", "ftp://mac-mini", "http://", "://nope", "mac mini"])
    func textWithoutAUsableAddressIsRefused(typed: String) {
        #expect(ServerAddress(typed: typed) == nil)
    }

    @Test func apiAddressesAreBuiltFromTheBase() throws {
        let address = try #require(ServerAddress(typed: "mac-mini"))
        #expect(address.api("/events").absoluteString == "http://mac-mini:8787/api/v1/events")
        #expect(address.api("/actions").absoluteString == "http://mac-mini:8787/api/v1/actions")
    }
}
