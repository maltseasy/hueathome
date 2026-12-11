import Foundation

/// One event of a Server-Sent Events stream: `event: state` then `data: {...}`.
nonisolated struct ServerSentEvent: Equatable, Sendable {
    var name: String
    var data: String
}

/// Reads an event stream a byte at a time. Lines are split here rather than with `lines`, which
/// drops the empty lines that end each event. Comment lines (the server's `: ping`) and fields
/// this app does not use are skipped. Not tied to the main actor: the stream is read off it.
nonisolated struct ServerSentEventParser {
    private var line: [UInt8] = []
    private var name = ""
    private var data: [String] = []

    /// Takes the next byte of the stream, and returns an event when that byte completes one.
    mutating func feed(_ byte: UInt8) -> ServerSentEvent? {
        guard byte == UInt8(ascii: "\n") else {
            line.append(byte)
            return nil
        }
        if line.last == UInt8(ascii: "\r") { line.removeLast() }
        defer { line.removeAll(keepingCapacity: true) }
        return take(String(decoding: line, as: UTF8.self))
    }

    private mutating func take(_ line: String) -> ServerSentEvent? {
        if line.isEmpty {
            defer {
                name = ""
                data = []
            }
            // An event without data is not dispatched (the standard's rule).
            return data.isEmpty ? nil : ServerSentEvent(name: name.isEmpty ? "message" : name, data: data.joined(separator: "\n"))
        }
        if line.hasPrefix(":") { return nil }
        let parts = line.split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false)
        var value = parts.count > 1 ? parts[1] : ""
        if value.hasPrefix(" ") { value = value.dropFirst() }
        switch parts[0] {
        case "event": name = String(value)
        case "data": data.append(String(value))
        default: break
        }
        return nil
    }
}
