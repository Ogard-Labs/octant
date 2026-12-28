import Darwin
import Foundation

// Octant device helper: delivers touch, keyboard and hardware-button input to
// one booted Simulator, and streams its screen. It speaks length-prefixed JSON
// on stdin/stdout (a 4-byte big-endian length, then one JSON object), answers
// every request with exactly one response, and exits when stdin closes so it
// never outlives the desktop process that owns it. Screen frames leave on file
// descriptor 3, each a 4-byte big-endian length and one JPEG, so a slow viewer
// can never hold up an answer on stdout.

private let protocolVersion = 1
private let maximumFrameBytes = 262_144
private let tapHold: TimeInterval = 0.06
/// The longest a long press may hold the helper, which answers nothing meanwhile.
private let longestHoldMs: Double = 10_000
private let swipeStep: TimeInterval = 0.016
private let frameDescriptor: Int32 = 3

/// Whether the owner opened a frame channel. Read once, before this process
/// opens anything itself: descriptor numbers are reused, so asking later would
/// find whatever file or socket happened to land on 3 and write frames into it.
private let frameChannelIsOpen: Bool = {
    var status = stat()
    guard fstat(frameDescriptor, &status) == 0 else { return false }
    let kind = status.st_mode & S_IFMT
    return kind == S_IFIFO || kind == S_IFSOCK
}()

private struct Refusal: Error {
    let code: String
    let message: String
}

private func readExactly(_ count: Int) -> Data? {
    var data = Data(capacity: count)
    var buffer = [UInt8](repeating: 0, count: count)
    while data.count < count {
        let received = read(STDIN_FILENO, &buffer, count - data.count)
        if received < 0 && errno == EINTR { continue }
        if received <= 0 { return nil }
        data.append(buffer, count: received)
    }
    return data
}

private func readRequest() throws -> [String: Any]? {
    guard let header = readExactly(4) else { return nil }
    let length = header.reduce(0) { ($0 << 8) | Int($1) }
    guard length > 0, length <= maximumFrameBytes else {
        throw Refusal(code: "malformed", message: "frame length \(length) is out of range")
    }
    guard let payload = readExactly(length) else { return nil }
    guard let request = try? JSONSerialization.jsonObject(with: payload) as? [String: Any] else {
        throw Refusal(code: "malformed", message: "the frame is not a JSON object")
    }
    return request
}

private func writeResponse(_ response: [String: Any]) {
    guard let payload = try? JSONSerialization.data(withJSONObject: response) else { return }
    var frame = Data()
    withUnsafeBytes(of: UInt32(payload.count).bigEndian) { frame.append(contentsOf: $0) }
    frame.append(payload)
    frame.withUnsafeBytes { bytes in
        var offset = 0
        while offset < bytes.count {
            let written = write(STDOUT_FILENO, bytes.baseAddress! + offset, bytes.count - offset)
            if written < 0 && errno == EINTR { continue }
            if written <= 0 { exit(0) }
            offset += written
        }
    }
}

/// One writer at a time on the frame channel. A record is far larger than a
/// pipe's atomic write, so two streams' encoders writing together — one still
/// finishing as the next begins — would interleave their bytes and the reader
/// would lose its place in the stream.
private let frameWriting = NSLock()

/// One frame to the viewer. False once the reader has gone away.
private func writeFrame(_ jpeg: Data) -> Bool {
    var frame = Data(capacity: jpeg.count + 4)
    withUnsafeBytes(of: UInt32(jpeg.count).bigEndian) { frame.append(contentsOf: $0) }
    frame.append(jpeg)
    frameWriting.lock()
    defer { frameWriting.unlock() }
    return frame.withUnsafeBytes { bytes -> Bool in
        var offset = 0
        while offset < bytes.count {
            let written = write(frameDescriptor, bytes.baseAddress! + offset, bytes.count - offset)
            if written < 0 && errno == EINTR { continue }
            if written <= 0 { return false }
            offset += written
        }
        return true
    }
}

/// A JSON number, and not a JSON boolean: `JSONSerialization` hands both back
/// as `NSNumber`, so `true` would otherwise pass for 1.
private func number(_ value: Any?) -> NSNumber? {
    guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else {
        return nil
    }
    return number
}

/// A whole number in `range`; a fraction is refused rather than truncated.
private func whole(_ value: Any?, in range: ClosedRange<Double>) -> UInt64? {
    guard let raw = number(value)?.doubleValue, raw.isFinite, raw == raw.rounded(), range.contains(raw)
    else { return nil }
    return UInt64(raw)
}

/// One finger's straight path, as fractions of the screen.
private struct FingerPath {
    let from: DigitizerPoint
    let to: DigitizerPoint

    func at(_ progress: Double) -> DigitizerPoint {
        DigitizerPoint(
            x: from.x + (to.x - from.x) * progress,
            y: from.y + (to.y - from.y) * progress)
    }
}

private func fingerPath(_ request: [String: Any], _ key: String) throws -> FingerPath {
    guard let path = request[key] as? [String: Any],
        let from = path["from"] as? [String: Any],
        let to = path["to"] as? [String: Any]
    else { throw Refusal(code: "malformed", message: "\(key) must name where a finger goes from and to") }
    return FingerPath(
        from: DigitizerPoint(x: try unit(from, "x"), y: try unit(from, "y")),
        to: DigitizerPoint(x: try unit(to, "x"), y: try unit(to, "y")))
}

private func unit(_ request: [String: Any], _ key: String) throws -> Double {
    guard let value = number(request[key])?.doubleValue, value.isFinite, (0...1).contains(value)
    else { throw Refusal(code: "malformed", message: "\(key) must be a number from 0 to 1") }
    return value
}

private final class Session {
    private let udid: String
    private let developerDirectory: String
    private var simulator: SimulatorBridge?
    private var input: GuestInputConnection?
    private var display: DisplayStream?
    private var accessibility: AccessibilityTreeInspector?
    private var fingerTarget: UInt64 = 0

    init(udid: String, developerDirectory: String) {
        self.udid = udid
        self.developerDirectory = developerDirectory
    }

    private func bridge() throws -> SimulatorBridge {
        if let simulator { return simulator }
        let found = try SimulatorBridge.device(udid: udid, developerDirectory: developerDirectory)
        simulator = found
        return found
    }

    /// The open connection, or a fresh one when the last was invalidated — a
    /// Simulator that rebooted takes its input port with it.
    private func connection() throws -> GuestInputConnection {
        if let input, input.isUsable { return input }
        input?.close()
        let opened = try GuestInputConnection.open(to: try bridge())
        input = opened
        return opened
    }

    /// The screen a caller names as the lit one, by its size in pixels.
    private func litScreen(_ request: [String: Any]) throws -> CGSize? {
        guard let given = request["screen"] else { return nil }
        guard let size = given as? [String: Any],
            let width = whole(size["width"], in: 1...20_000),
            let height = whole(size["height"], in: 1...20_000)
        else { throw Refusal(code: "malformed", message: "screen must name a width and a height in pixels") }
        return CGSize(width: Double(width), height: Double(height))
    }

    /// Which screen a touch goes to: the lit one a caller names, or the main
    /// one. A named screen the Simulator does not list is refused, because a
    /// touch on another screen is dropped without a word.
    private func target(_ request: [String: Any]) throws -> UInt64 {
        guard let lit = try litScreen(request) else { return 0 }
        let simulator = try bridge()
        let main = simulator.screenPixelSize
        if let main, main == lit { return 0 }
        guard let screen = simulator.screen(measuring: lit) else {
            throw Refusal(code: "screen-unknown", message: "the Simulator has no screen of that size")
        }
        if let main, screen.measures(main) { return 0 }
        return UInt64(screen.id)
    }

    func handle(_ request: [String: Any]) throws -> [String: Any] {
        guard let operation = request["op"] as? String else {
            throw Refusal(code: "malformed", message: "op is required")
        }
        switch operation {
        case "hello":
            let simulator = try bridge()
            var device: [String: Any] = ["name": simulator.name, "state": simulator.stateDescription]
            if let screen = simulator.screenPixelSize {
                device["screen"] = ["width": Int(screen.width), "height": Int(screen.height)]
            }
            if simulator.folds { device["folds"] = true }
            return ["protocol": protocolVersion, "device": device]
        case "stream-start":
            guard frameChannelIsOpen else {
                throw Refusal(code: "stream-unavailable", message: "no frame channel was opened for this helper")
            }
            let height = min(max(number(request["maxHeight"])?.intValue ?? 1_100, 240), 4_096)
            let quality = min(max(number(request["quality"])?.doubleValue ?? 0.7, 0.3), 0.95)
            let rate = min(max(number(request["framesPerSecond"])?.intValue ?? 30, 1), 60)
            let simulator = try bridge()
            guard simulator.isBooted else {
                // A display found before a shutdown belongs to a render server
                // that is gone; it is dropped so the next boot finds its own.
                display?.stop()
                display = nil
                throw BridgeRefusal.notBooted(simulator.stateDescription)
            }
            let stream = try display ?? DisplayStream(simulator: simulator)
            display = stream
            try stream.start(maximumHeight: height, quality: quality, framesPerSecond: rate, write: writeFrame)
            return [:]
        case "stream-stop":
            // The display descriptor is tied to the boot it was found in, and a
            // device can be shut down and booted again while this process
            // lives. Each stream therefore finds the display afresh.
            display?.stop()
            display = nil
            return [:]
        case "touch":
            guard let phaseName = request["phase"] as? String,
                let phase = ["down": DigitizerEventType.start, "move": .position, "up": .end][phaseName]
            else { throw Refusal(code: "malformed", message: "phase must be down, move or up") }
            let x = try unit(request, "x")
            let y = try unit(request, "y")
            // A finger stays on the screen it went down on.
            if phase == .start { fingerTarget = try target(request) }
            try connection().touch(phase: phase, x: x, y: y, target: fingerTarget)
            return [:]
        case "tap":
            let x = try unit(request, "x")
            let y = try unit(request, "y")
            var hold = tapHold
            if let given = request["holdMs"] {
                guard let ms = whole(given, in: 1...longestHoldMs) else {
                    throw Refusal(code: "malformed", message: "holdMs must be a whole number from 1 to 10000")
                }
                hold = Double(ms) / 1_000
            }
            let screen = try target(request)
            let input = try connection()
            try input.touch(phase: .start, x: x, y: y, target: screen)
            Thread.sleep(forTimeInterval: hold)
            try input.touch(phase: .end, x: x, y: y, target: screen)
            input.settle()
            return [:]
        case "pinch":
            let first = try fingerPath(request, "first")
            let second = try fingerPath(request, "second")
            let duration = min(max(number(request["durationMs"])?.doubleValue ?? 400, 50), 5_000)
            let steps = max(Int((duration / 1_000) / swipeStep), 2)
            let screen = try target(request)
            let input = try connection()
            try input.touch(phase: .start, first: first.from, second: second.from, target: screen)
            for step in 1...steps {
                Thread.sleep(forTimeInterval: swipeStep)
                let progress = Double(step) / Double(steps)
                try input.touch(
                    phase: .position,
                    first: first.at(progress),
                    second: second.at(progress),
                    target: screen)
            }
            try input.touch(phase: .end, first: first.to, second: second.to, target: screen)
            input.settle()
            return [:]
        case "swipe":
            let fromX = try unit(request, "fromX")
            let fromY = try unit(request, "fromY")
            let toX = try unit(request, "toX")
            let toY = try unit(request, "toY")
            let duration = min(max(number(request["durationMs"])?.doubleValue ?? 250, 50), 5_000)
            let steps = max(Int((duration / 1_000) / swipeStep), 2)
            let screen = try target(request)
            let input = try connection()
            try input.touch(phase: .start, x: fromX, y: fromY, target: screen)
            for step in 1...steps {
                Thread.sleep(forTimeInterval: swipeStep)
                let progress = Double(step) / Double(steps)
                try input.touch(
                    phase: .position,
                    x: fromX + (toX - fromX) * progress,
                    y: fromY + (toY - fromY) * progress,
                    target: screen)
            }
            try input.touch(phase: .end, x: toX, y: toY, target: screen)
            input.settle()
            return [:]
        case "key":
            let usage: UInt64
            if let name = request["key"] as? String {
                guard let named = KeyUsages.named[name.lowercased()] else {
                    throw Refusal(code: "unsupported-key", message: "no key is named \(name)")
                }
                usage = named
            } else if let raw = whole(request["usage"], in: 1...255) {
                usage = raw
            } else {
                throw Refusal(code: "malformed", message: "key, or a whole usage from 1 to 255, is required")
            }
            // Absent means none. Present but not a list of whole usages is a
            // mistake, not a request for no modifiers.
            var modifiers: [UInt64] = []
            if let given = request["modifiers"] {
                guard let list = given as? [Any] else {
                    throw Refusal(code: "malformed", message: "modifiers must be a list")
                }
                for item in list {
                    guard let usage = whole(item, in: 224...231) else {
                        throw Refusal(code: "malformed", message: "modifiers must be whole usages 224 to 231")
                    }
                    modifiers.append(usage)
                }
            }
            let input = try connection()
            for modifier in modifiers { try input.key(usage: modifier, state: .down) }
            try input.key(usage: usage, state: .down)
            try input.key(usage: usage, state: .up)
            for modifier in modifiers.reversed() { try input.key(usage: modifier, state: .up) }
            input.settle()
            return [:]
        case "text":
            guard let text = request["text"] as? String, !text.isEmpty else {
                throw Refusal(code: "malformed", message: "text is required")
            }
            // Resolved before anything is sent, so a refused string types nothing.
            // Text no keyboard has keys for costs the device nothing either.
            guard KeyUsages.strokes(for: text, usKeyboard: true) != nil else {
                throw unsupportedCharacter()
            }
            // Key positions are only letters on a keyboard laid out like a US
            // one. On any other layout the same keys type other characters, and
            // nothing would report it, so the layout is checked before a key goes.
            guard let keyboard = try bridge().keyboardIdentifier else {
                throw Refusal(
                    code: "keyboard-layout-unknown",
                    message: "the Simulator's keyboard layout could not be read; show its keyboard once, then retry")
            }
            guard KeyUsages.typesAsUSPositions(keyboardIdentifier: keyboard) else {
                throw Refusal(
                    code: "keyboard-layout-unsupported",
                    message: "typing needs a QWERTY Simulator keyboard; this one would type other characters")
            }
            guard let strokes = KeyUsages.strokes(
                for: text, usKeyboard: KeyUsages.typesAsUSKeyboard(keyboardIdentifier: keyboard))
            else { throw unsupportedCharacter() }
            let input = try connection()
            for stroke in strokes {
                for modifier in stroke.modifiers { try input.key(usage: modifier, state: .down) }
                try input.key(usage: stroke.usage, state: .down)
                try input.key(usage: stroke.usage, state: .up)
                for modifier in stroke.modifiers.reversed() { try input.key(usage: modifier, state: .up) }
            }
            input.settle()
            return ["keys": strokes.count]
        case "keyboard":
            // Whether text would be typed on a Simulator whose keyboard is
            // recorded as `identifier`. Asks nothing of any device.
            guard let identifier = request["identifier"] as? String, !identifier.isEmpty else {
                throw Refusal(code: "malformed", message: "identifier is required")
            }
            let answer: [String: Any] = ["typed": KeyUsages.typesAsUSPositions(keyboardIdentifier: identifier)]
            // With a text, also how many keys it takes there; none when it has no keys.
            guard let text = request["text"] as? String,
                let strokes = KeyUsages.strokes(
                    for: text, usKeyboard: KeyUsages.typesAsUSKeyboard(keyboardIdentifier: identifier))
            else { return answer }
            return answer.merging(["keys": strokes.count]) { $1 }
        case "button":
            guard let name = request["button"] as? String, let button = HardwareButton(rawValue: name)
            else { throw Refusal(code: "unsupported-key", message: "button must be home, lock, volume-up or volume-down") }
            let input = try connection()
            try input.button(page: button.usage.page, code: button.usage.code, state: .down)
            Thread.sleep(forTimeInterval: tapHold)
            try input.button(page: button.usage.page, code: button.usage.code, state: .up)
            input.settle()
            return [:]
        case "facing":
            // Which way the screen's content is drawn, so a caller can turn a
            // point on a capture into one on the device. Changes nothing.
            let lit = try litScreen(request)
            let simulator = try bridge()
            guard simulator.isBooted else { throw BridgeRefusal.notBooted(simulator.stateDescription) }
            guard let facing = simulator.screen(measuring: lit)?.facing else {
                throw Refusal(
                    code: "facing-unknown", message: "the Simulator did not say which way its screen faces")
            }
            return ["facing": facing.name]
        case "describe-ui":
            let maxElements: Int
            if let rawMax = request["maxElements"] {
                guard let parsed = whole(rawMax, in: 1...300) else {
                    throw Refusal(code: "malformed", message: "maxElements must be a whole number from 1 to 300")
                }
                maxElements = Int(parsed)
            } else {
                maxElements = 300
            }
            let timeoutMs: Int
            if let rawTimeout = request["timeoutMs"] {
                guard let parsed = whole(rawTimeout, in: 1_000...60_000) else {
                    throw Refusal(code: "malformed", message: "timeoutMs must be a whole number from 1000 to 60000")
                }
                timeoutMs = Int(parsed)
            } else {
                timeoutMs = 8_000
            }
            let litScreen = try litScreen(request)
            let simulator = try bridge()
            let inspector = try accessibility ?? AccessibilityTreeInspector(simulator: simulator)
            accessibility = inspector
            return try inspector.describe(
                simulator: simulator,
                litScreen: litScreen,
                maxElements: maxElements,
                timeoutSeconds: Double(timeoutMs) / 1_000.0
            )
        default:
            throw Refusal(code: "malformed", message: "unknown op \(operation)")
        }
    }
}

/// The character is not named: a refusal can reach a log, and typed text never does.
private func unsupportedCharacter() -> Refusal {
    Refusal(
        code: "unsupported-character",
        message: "this Simulator's keyboard has no key for one of the characters")
}

private func refusal(for error: Error) -> Refusal {
    switch error {
    case let refusal as Refusal: return refusal
    case BridgeRefusal.toolchainUnavailable(let detail):
        return Refusal(code: "toolchain-unavailable", message: detail)
    case BridgeRefusal.noSuchDevice:
        return Refusal(code: "no-such-device", message: "no Simulator has that identifier")
    case BridgeRefusal.notBooted(let state):
        return Refusal(code: "not-booted", message: "the Simulator is \(state)")
    case BridgeRefusal.inputServiceUnavailable(let detail):
        return Refusal(code: "input-service-unavailable", message: detail)
    case DisplayRefusal.noDisplay(let detail):
        return Refusal(code: "stream-unavailable", message: detail)
    case AccessibilityRefusal.unavailable(let detail):
        return Refusal(code: "accessibility-unavailable", message: detail)
    case AccessibilityRefusal.timedOut:
        return Refusal(
            code: "accessibility-timed-out",
            message: "reading the Simulator's accessibility tree timed out")
    case InputRefusal.xpcSymbolsUnavailable:
        return Refusal(code: "input-service-unavailable", message: "this macOS has no Simulator XPC bridge")
    case InputRefusal.connectionFailed:
        return Refusal(code: "input-service-unavailable", message: "the input connection could not be built")
    case InputRefusal.daemonUnresponsive(let detail):
        return Refusal(code: "daemon-unresponsive", message: detail)
    case InputRefusal.sendStalled:
        return Refusal(
            code: "send-stalled",
            message: "the input was not seen leaving within 2 seconds; whether it arrived is unknown")
    default:
        return Refusal(code: "failed", message: String(describing: error))
    }
}

/// The developer directory the workbench's own commands use. Those run with an
/// environment that does not carry `DEVELOPER_DIR`, so `simctl` and discovery
/// follow `xcode-select`; honouring the variable here would open a different
/// toolchain's device set and answer "no such device" for a Simulator the
/// workbench had just listed. Xcode is often installed beside a beta or under
/// another name, so a fixed path would be wrong too.
private func selectedDeveloperDirectory() -> String {
    let select = Process()
    select.executableURL = URL(fileURLWithPath: "/usr/bin/xcode-select")
    select.arguments = ["-p"]
    var environment = ProcessInfo.processInfo.environment
    environment.removeValue(forKey: "DEVELOPER_DIR")
    select.environment = environment
    let output = Pipe()
    select.standardOutput = output
    select.standardError = FileHandle.nullDevice
    if (try? select.run()) != nil {
        let data = output.fileHandleForReading.readDataToEndOfFile()
        select.waitUntilExit()
        let path = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        if select.terminationStatus == 0, !path.isEmpty { return path }
    }
    return "/Applications/Xcode.app/Contents/Developer"
}

private func run() -> Int32 {
    if CommandLine.arguments == [CommandLine.arguments[0], "--host-display"] { runHostDisplayCommand() }
    _ = frameChannelIsOpen
    let arguments = CommandLine.arguments
    guard arguments.count == 2, UUID(uuidString: arguments[1]) != nil else {
        FileHandle.standardError.write(Data("usage: octant-device-helper <simulator-udid>\n".utf8))
        return 64
    }
    let session = Session(udid: arguments[1], developerDirectory: selectedDeveloperDirectory())
    signal(SIGPIPE, SIG_IGN)
    while true {
        var identifier: Any = NSNull()
        do {
            guard let request = try readRequest() else { return 0 }
            identifier = request["id"] ?? NSNull()
            var response = try session.handle(request)
            response["id"] = identifier
            response["ok"] = true
            writeResponse(response)
        } catch {
            let refused = refusal(for: error)
            writeResponse(["id": identifier, "ok": false, "code": refused.code, "message": refused.message])
            // A frame that cannot be parsed leaves the stream position unknown.
            if refused.code == "malformed", identifier is NSNull { return 65 }
        }
    }
}

exit(run())
