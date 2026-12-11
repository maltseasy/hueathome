import Observation

/// How far the page in a web view has come. The web view writes here and the screen around it
/// reads, so nothing of the page itself ever leaves it.
@Observable
final class WebPageState {
    enum Phase {
        /// The first load is running: nothing of the page shows yet.
        case loading
        case shown
        /// A load did not arrive. Leaving this phase makes a new web view, which loads afresh.
        case failed
    }

    var phase = Phase.loading
}
