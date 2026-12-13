import Foundation
import Testing
@testable import HueAtHome

struct APIClientTests {
    // ---- what is sent ----

    @Test func aChangeForALightIsOneActionPostedAsJson() async throws {
        let server = StubServer()
        _ = try await server.client.send(["on": true, "brightness": 40], to: .device("desk"))

        let request = try #require(server.requests.first)
        #expect(request.httpMethod == "POST")
        #expect(request.url?.absoluteString == "http://mac-mini:8787/api/v1/actions")
        #expect(request.value(forHTTPHeaderField: "Content-Type") == "application/json")
        #expect(request.value(forHTTPHeaderField: "Origin") == nil)
        #expect(
            server.bodies == [
                .object(["actions": .array([.object(["device": "desk", "set": .object(["on": true, "brightness": 40])])])])
            ])
    }

    @Test func aChangeForARoomOrEveryLightNamesAGroup() async throws {
        let server = StubServer()
        _ = try await server.client.send(["on": false], to: .group("bedroom"))
        _ = try await server.client.send(["on": false], to: .all)
        #expect(
            server.actions == [
                .object(["group": "bedroom", "set": .object(["on": false])]),
                .object(["group": "all", "set": .object(["on": false])]),
            ])
    }

    // ---- what comes back ----

    @Test func theAnswerSaysWhichDevicesTookTheChange() async throws {
        let server = StubServer()
        server.answer(
            #"{"results":[{"action":0,"device":"a","ok":true},{"action":0,"device":"b","ok":false,"error":{"code":"device_unreachable","message":"Hallway did not respond. Check that it has power."}}]}"#
        )
        let results = try await server.client.send(["on": true], to: .group("hall"))
        #expect(results.map(\.ok) == [true, false])
        #expect(results[1].device == "b")
        #expect(results[1].error?.code == "device_unreachable")
        #expect(results[1].error?.message == "Hallway did not respond. Check that it has power.")
    }

    @Test func anAnswerWithoutResultsIsASuccess() async throws {
        let server = StubServer()
        server.answer("{}")
        #expect(try await server.client.send(["on": true], to: .device("a")).isEmpty)
    }

    @Test func theServersOwnMessageIsWhatAnErrorSays() async {
        let server = StubServer()
        server.answer(
            #"{"error":{"code":"device_off","message":"Desk lamp is off. Switch it on first."},"results":[{"action":0,"device":"a","ok":false}]}"#,
            status: 409)
        await #expect(throws: ServerError(code: "device_off", message: "Desk lamp is off. Switch it on first.")) {
            _ = try await server.client.send(["brightness": 40], to: .device("a"))
        }
    }

    @Test func anErrorWithNoReadableBodySaysItsStatus() async {
        let server = StubServer()
        server.answer("<html>oops</html>", status: 500)
        await #expect(throws: ServerError(code: "http_500", message: "Request failed (500)")) {
            _ = try await server.client.send(["on": true], to: .all)
        }
    }

    @Test func noAnswerAtAllSaysToCheckThePhoneIsOnline() async {
        let server = StubServer()
        server.unreachable = true
        await #expect(throws: ServerError.noAnswer) {
            _ = try await server.client.send(["on": true], to: .device("a"))
        }
        #expect(ServerError.noAnswer.localizedDescription == "Can't reach the server. Check this phone is online.")
    }

    // ---- checking an address ----

    @Test func theHomeDocumentTellsTheServersVersion() async throws {
        let server = StubServer()
        server.answer(#"{"version":"0.1.0","timeZone":"Europe/London"}"#)
        #expect(try await server.client.home().version == "0.1.0")
        #expect(server.paths == ["GET /api/v1/home"])
        #expect(server.requests.first?.httpBody == nil)
    }

    @Test func somethingElseAnsweringAtTheAddressIsNotTakenForTheServer() async {
        let server = StubServer()
        server.answer("<html>router</html>")
        await #expect(throws: ServerError.self) { _ = try await server.client.home() }
    }
}

struct AppSettingsTests {
    private func emptyDefaults() throws -> UserDefaults {
        let name = "hueathome.tests." + UUID().uuidString
        let defaults = try #require(UserDefaults(suiteName: name))
        defaults.removePersistentDomain(forName: name)
        return defaults
    }

    @Test func theAddressIsKeptBetweenLaunches() throws {
        let defaults = try emptyDefaults()
        #expect(AppSettings(defaults: defaults).address == nil)

        let address = try #require(ServerAddress(typed: "mac-mini"))
        AppSettings(defaults: defaults).use(address)
        #expect(AppSettings(defaults: defaults).address?.text == "http://mac-mini:8787")
    }

    /// Asking for another server must not leave the phone with none: away from home the new one may not answer.
    @Test func askingForAnotherServerKeepsTheOneInUseUntilAnotherHasAnswered() throws {
        let defaults = try emptyDefaults()
        let address = try #require(ServerAddress(typed: "mac-mini"))
        let settings = AppSettings(defaults: defaults)
        settings.use(address)

        settings.askAgain()
        #expect(settings.address == nil && settings.previous == address)
        #expect(AppSettings(defaults: defaults).address == address)

        settings.goBack()
        #expect(settings.address == address && settings.previous == nil)

        settings.askAgain()
        settings.use(try #require(ServerAddress(typed: "bigrig")))
        #expect(AppSettings(defaults: defaults).address?.text == "http://bigrig:8787")
        #expect(settings.previous == nil)
    }

    @Test func aStoredAddressThatNoLongerReadsIsTreatedAsNone() throws {
        let defaults = try emptyDefaults()
        defaults.set("not an address", forKey: AppSettings.addressKey)
        #expect(AppSettings(defaults: defaults).address == nil)
    }

    @Test func aTypedAddressIsKeptOnlyWhenTheServerAnswersThere() async throws {
        let server = StubServer()
        server.answer(#"{"version":"0.1.0"}"#)
        let found = try await AddressCheck.find(" mac-mini ", transport: server.transport)
        #expect(found.text == "http://mac-mini:8787")
        #expect(server.paths == ["GET /api/v1/home"])
    }

    @Test func aPublicNameIsAskedOverHttpsFirstAndThenPlainly() async throws {
        let server = StubServer()
        server.answer(#"{"version":"0.1.0"}"#)
        #expect(try await AddressCheck.find("lights.example.com", transport: server.transport).text == "https://lights.example.com")

        server.answer("Not found", status: 404)
        server.answer(#"{"version":"0.1.0"}"#)
        let plain = try await AddressCheck.find("lights.example.com", transport: server.transport)
        #expect(plain.text == "http://lights.example.com:8787")
    }

    @Test func textThatIsNotAnAddressIsRefusedWithoutAsking() async {
        let server = StubServer()
        await #expect(throws: ServerError.self) { _ = try await AddressCheck.find("mac mini", transport: server.transport) }
        #expect(server.requests.isEmpty)
    }

    @Test func anAddressNothingAnswersAtSaysWhatToCheck() async {
        let server = StubServer()
        server.unreachable = true
        do {
            _ = try await AddressCheck.find("mac-mini", transport: server.transport)
            Issue.record("Expected the check to fail")
        } catch {
            #expect(
                error.localizedDescription
                    == "No answer from http://mac-mini:8787. Check that Tailscale is on and the server is running.")
        }
    }

    @Test func theServersRefusalOfAnAddressIsShownAsItIs() async {
        let server = StubServer()
        // Asked over HTTPS and then plainly, as the name has a dot: refused both times.
        for _ in 0..<2 {
            server.answer(
                #"{"error":{"code":"forbidden","message":"This address is not allowed. Use the Mac's name or IP address."}}"#,
                status: 403)
        }
        do {
            _ = try await AddressCheck.find("mac-mini.example.com", transport: server.transport)
            Issue.record("Expected the check to fail")
        } catch {
            #expect(error.localizedDescription == "This address is not allowed. Use the Mac's name or IP address.")
        }
    }
}
