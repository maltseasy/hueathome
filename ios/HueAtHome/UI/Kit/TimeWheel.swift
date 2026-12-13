import SwiftUI
import UIKit

/// A time of day as a wheel in view, not a pop-up (the page's time field, which a phone shows as a wheel too). It reports a change after the wheel has rested,
/// since a time is wheeled one part at a time, and never reports the time it was given. While nothing can be sent
/// (`ready` false) it keeps what was wheeled, and reports it once something can.
struct TimeWheel: View {
    var label: String
    /// "07:00".
    var time: String?
    /// How long the wheel rests before a change is reported.
    var delay: Duration = .milliseconds(600)
    var ready = true
    var onChange: (String) -> Void

    @State private var date: Date
    /// A time wheeled that has not been reported yet.
    @State private var unsent: String?

    init(
        label: String, time: String?, delay: Duration = .milliseconds(600), ready: Bool = true,
        onChange: @escaping (String) -> Void
    ) {
        self.label = label
        self.time = time
        self.delay = delay
        self.ready = ready
        self.onChange = onChange
        _date = State(initialValue: AutomationsLayout.date(clock: time))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.s02) {
            FieldLabel(text: label)
                .accessibilityHidden(true)
            SquareWheel(label: label, date: $date)
                .frame(maxWidth: .infinity)
                .frame(height: 140)
                .clipped()
                .background(Theme.field.color)
                .overlay(alignment: .bottom) { Rectangle().fill(Theme.borderStrong.color).frame(height: 1) }
        }
        .task(id: Wheeled(date: date, ready: ready)) {
            let now = AutomationsLayout.clock(date)
            guard now != time else {
                unsent = nil
                return
            }
            unsent = now
            guard ready else { return }
            try? await Task.sleep(for: delay)
            if !Task.isCancelled {
                unsent = nil
                onChange(now)
            }
        }
        .onDisappear {
            // The sheet closed before the wheel rested.
            if ready, let unsent { onChange(unsent) }
        }
        .onChange(of: time) { _, new in
            // Set somewhere else: the wheel follows.
            if let new, new != AutomationsLayout.clock(date) { date = AutomationsLayout.date(clock: new) }
        }
    }

    private struct Wheeled: Equatable {
        var date: Date
        var ready: Bool
    }
}

/// The system's time wheel with its selection band squared: SwiftUI's wheel draws the band with round ends
/// and offers no way to change it. The band is a plain view inside the picker; were that to change in a
/// later iOS, the band would only be round again.
private struct SquareWheel: UIViewRepresentable {
    var label: String
    @Binding var date: Date

    func makeUIView(context: Context) -> Picker {
        let picker = Picker()
        picker.datePickerMode = .time
        picker.preferredDatePickerStyle = .wheels
        picker.accessibilityLabel = label
        picker.addTarget(context.coordinator, action: #selector(Coordinator.changed(_:)), for: .valueChanged)
        return picker
    }

    func updateUIView(_ picker: Picker, context: Context) {
        context.coordinator.date = $date
        if picker.date != date { picker.setDate(date, animated: false) }
    }

    func makeCoordinator() -> Coordinator { Coordinator(date: $date) }

    final class Coordinator: NSObject {
        var date: Binding<Date>
        init(date: Binding<Date>) { self.date = date }
        @objc func changed(_ picker: UIDatePicker) { date.wrappedValue = picker.date }
    }

    final class Picker: UIDatePicker {
        override func layoutSubviews() {
            super.layoutSubviews()
            square(self)
            // The band is made as the picker's own views lay out, which is after this has: once more, then.
            DispatchQueue.main.async { [weak self] in
                if let self { self.square(self) }
            }
        }

        private func square(_ view: UIView) {
            for each in view.subviews {
                // The band is a capsule, whose radius reads as not a number: hence `!= 0`, not `> 0`.
                if each.layer.cornerRadius != 0 { each.layer.cornerRadius = 0 }
                square(each)
            }
        }
    }
}
