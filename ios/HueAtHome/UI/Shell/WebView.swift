import SwiftUI
import WebKit
import os

/// The server's own page in a web view. The page is left alone: nothing is injected into it and
/// nothing is read from it. Its storage is the default, lasting one, so what the page keeps for
/// itself is still there on the next visit.
struct WebView: UIViewRepresentable {
    let url: URL
    let page: WebPageState

    func makeCoordinator() -> Coordinator {
        Coordinator(server: url, page: page)
    }

    func makeUIView(context: Context) -> WKWebView {
        let webView = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
        webView.navigationDelegate = context.coordinator
        // An edge swipe would walk the page's history, and a long press would open a preview
        // of a link: neither belongs to a page that is one screen of this app.
        webView.allowsBackForwardNavigationGestures = false
        webView.allowsLinkPreview = false
        // A web view is white until its page has drawn. Clear, over the app's own background,
        // it never flashes in the dark.
        webView.isOpaque = false
        webView.backgroundColor = Theme.background.uiColor
        webView.scrollView.backgroundColor = Theme.background.uiColor
        #if DEBUG
            webView.isInspectable = true
        #endif
        // A server that is not there should be reported as soon as a command to it would be,
        // not after the minute a web view waits by itself.
        webView.load(URLRequest(url: url, timeoutInterval: APIClient.timeout))
        return webView
    }

    /// The page is loaded once, when the view is made: nothing in it follows SwiftUI state.
    func updateUIView(_ webView: WKWebView, context: Context) {}

    /// Whether a link leads away from the server the page came from: a web address on another
    /// host or port. Those open in the browser, so this view only ever shows the server's page.
    static func leavesServer(_ link: URL, from server: URL) -> Bool {
        guard let scheme = link.scheme?.lowercased(), ["http", "https"].contains(scheme) else { return false }
        return link.host()?.lowercased() != server.host()?.lowercased() || port(of: link) != port(of: server)
    }

    /// An address without a port means the usual one of its scheme.
    private static func port(of url: URL) -> Int {
        url.port ?? (url.scheme?.lowercased() == "https" ? 443 : 80)
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        // WebKit's "Frame load interrupted", which has no name in its Swift interface.
        private static let webKitErrors = "WebKitErrorDomain"
        private static let stoppedByPolicy = 102

        private let server: URL
        private let page: WebPageState
        private let log = Logger(subsystem: "hueathome", category: "web")

        init(server: URL, page: WebPageState) {
            self.server = server
            self.page = page
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async
            -> WKNavigationActionPolicy
        {
            guard let link = navigationAction.request.url, WebView.leavesServer(link, from: server) else {
                return .allow
            }
            await UIApplication.shared.open(link)
            return .cancel
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            page.phase = .shown
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            failed(error)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            failed(error)
        }

        /// iOS may end the page's process while the app is away, which leaves the view blank.
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            log.warning("Page process ended; loading it again")
            webView.reload()
        }

        private func failed(_ error: Error) {
            // A load that was stopped, to make way for another or because its link was handed
            // to the browser, did not fail.
            if (error as? URLError)?.code == .cancelled { return }
            let reason = error as NSError
            if reason.domain == Self.webKitErrors && reason.code == Self.stoppedByPolicy { return }
            log.warning("Page did not load: \(error.localizedDescription, privacy: .public)")
            page.phase = .failed
        }
    }
}
