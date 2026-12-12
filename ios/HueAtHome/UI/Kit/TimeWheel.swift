import SwiftUI

/// A time of day as a wheel in view, not a pop-up (the page's time field, which a phone shows as a wheel too). It reports a change after the wheel has rested,
/// since a time is wheeled one part at a time, and never reports the time it was given.
struct TimeWheel: View {
    var label: String
    /// "07:00".
    var time: String?
    /// How long the wheel rests before a change is reported.
    var delay: Duration = .milliseconds(600)
    var onChange: (String) -> Void

    @State private var date: Date
    /// A time wheeled that has not been reported yet.
    @State private var unsent: String?

    init(label: String, time: String?, delay: Duration = .milliseconds(600), onChange: @escaping (String) -> Void) {
        self.label = label
        self.time = time
        self.delay = delay
        self.onChange = onChange
        _date = State(initialValue: AutomationsLayout.date(clock: time))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.s02) {
            FieldLabel(text: label)
                .accessibilityHidden(true)
            DatePicker(label, selection: $date, displayedComponents: .hourAndMinute)
                .datePickerStyle(.wheel)
                .labelsHidden()
                .frame(maxWidth: .infinity)
                .frame(height: 140)
                .clipped()
                .background(Theme.field.color)
                .overlay(alignment: .bottom) { Rectangle().fill(Theme.borderStrong.color).frame(height: 1) }
        }
        .task(id: date) {
            let now = AutomationsLayout.clock(date)
            guard now != time else {
                unsent = nil
                return
            }
            unsent = now
            try? await Task.sleep(for: delay)
            if !Task.isCancelled {
                unsent = nil
                onChange(now)
            }
        }
        .onDisappear {
            // The sheet closed before the wheel rested.
            if let unsent { onChange(unsent) }
        }
        .onChange(of: time) { _, new in
            // Set somewhere else: the wheel follows.
            if let new, new != AutomationsLayout.clock(date) { date = AutomationsLayout.date(clock: new) }
        }
    }
}
