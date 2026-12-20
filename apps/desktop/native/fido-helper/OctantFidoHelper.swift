import CoreFoundation
import Foundation
import IOKit.hid

/// Minimal FIDO USB HID (`0xF1D0` / `0x01`) frame relay for Octant on macOS.
///
/// Matches strictly the FIDO Alliance HID usage page (`0xF1D0`, usage `0x01`)
/// with `kIOHIDOptionsTypeNone` so keyboards and mice are never touched and
/// macOS Input Monitoring permission is not requested. Speaks NDJSON on stdin
/// and stdout and never interprets PINs, relying parties, or WebAuthn payloads.

private let fidoUsagePage = 0xF1D0
private let fidoUsage = 0x01
private let defaultReportSize = 64

private final class OpenDeviceState {
    let id: String
    let device: IOHIDDevice
    let inputBuffer: UnsafeMutablePointer<UInt8>
    let inputBufferLength: Int
    let outputReportSize: Int
    weak var relay: FidoHidRelay?

    init(id: String, device: IOHIDDevice, inputSize: Int, outputSize: Int, relay: FidoHidRelay) {
        self.id = id
        self.device = device
        self.inputBufferLength = max(defaultReportSize, inputSize)
        self.outputReportSize = max(defaultReportSize, outputSize)
        self.inputBuffer = UnsafeMutablePointer<UInt8>.allocate(capacity: self.inputBufferLength)
        self.inputBuffer.initialize(repeating: 0, count: self.inputBufferLength)
        self.relay = relay
    }

    deinit {
        inputBuffer.deallocate()
    }
}

private final class FidoHidRelay: @unchecked Sendable {
    private let runLoop: CFRunLoop
    private let stdoutQueue = DispatchQueue(label: "app.octant.fido-helper.stdout")
    private var manager: IOHIDManager?
    private var nextDeviceNumber = 1
    private var deviceToId: [ObjectIdentifier: String] = [:]
    private var idToDevice: [String: IOHIDDevice] = [:]
    private var openDevices: [String: OpenDeviceState] = [:]
    private var stopped = false

    init(runLoop: CFRunLoop) {
        self.runLoop = runLoop
    }

    func start() -> Bool {
        let mgr = IOHIDManagerCreate(kCFAllocatorDefault, IOOptionBits(kIOHIDOptionsTypeNone))
        let matching: [String: Any] = [
            kIOHIDDeviceUsagePageKey as String: fidoUsagePage,
            kIOHIDDeviceUsageKey as String: fidoUsage,
        ]
        IOHIDManagerSetDeviceMatching(mgr, matching as CFDictionary)

        let context = Unmanaged.passUnretained(self).toOpaque()
        IOHIDManagerRegisterDeviceMatchingCallback(mgr, { ctx, _, _, device in
            guard let ctx else { return }
            let relay = Unmanaged<FidoHidRelay>.fromOpaque(ctx).takeUnretainedValue()
            relay.handleDeviceAttached(device)
        }, context)

        IOHIDManagerRegisterDeviceRemovalCallback(mgr, { ctx, _, _, device in
            guard let ctx else { return }
            let relay = Unmanaged<FidoHidRelay>.fromOpaque(ctx).takeUnretainedValue()
            relay.handleDeviceDetached(device)
        }, context)

        IOHIDManagerScheduleWithRunLoop(mgr, runLoop, CFRunLoopMode.defaultMode.rawValue)
        let status = IOHIDManagerOpen(mgr, IOOptionBits(kIOHIDOptionsTypeNone))
        if status != kIOReturnSuccess {
            emit([
                "type": "error",
                "code": Int(status),
                "message": "IOHIDManagerOpen failed (\(status))",
            ])
            stdoutQueue.sync {}
            IOHIDManagerUnscheduleFromRunLoop(mgr, runLoop, CFRunLoopMode.defaultMode.rawValue)
            return false
        }
        self.manager = mgr

        // Report devices already connected before emitting `ready`.
        if let existing = IOHIDManagerCopyDevices(mgr) as? Set<IOHIDDevice> {
            for device in existing {
                handleDeviceAttached(device)
            }
        }
        emit(["type": "ready"])
        return true
    }

    func scheduleCommand(_ json: [String: Any]) {
        let rawType = json["type"] as? String ?? ""
        let requestId = json["id"] as? Int
        let deviceId = json["deviceId"] as? String
        let dataBase64 = json["data"] as? String

        CFRunLoopPerformBlock(runLoop, CFRunLoopMode.defaultMode.rawValue) { [weak self] in
            guard let self, !self.stopped else { return }
            switch rawType {
            case "open":
                self.handleOpen(requestId: requestId, deviceId: deviceId)
            case "write":
                self.handleWrite(requestId: requestId, deviceId: deviceId, dataBase64: dataBase64)
            case "close":
                self.handleClose(requestId: requestId, deviceId: deviceId)
            case "quit":
                self.stop()
            default:
                if let requestId {
                    self.emit([
                        "type": "result",
                        "id": requestId,
                        "ok": false,
                        "error": "Unknown command",
                    ])
                }
            }
        }
        CFRunLoopWakeUp(runLoop)
    }

    func scheduleStop() {
        CFRunLoopPerformBlock(runLoop, CFRunLoopMode.defaultMode.rawValue) { [weak self] in
            self?.stop()
        }
        CFRunLoopWakeUp(runLoop)
    }

    private func stop() {
        if stopped { return }
        stopped = true
        for id in Array(openDevices.keys) {
            closeDeviceInternal(id)
        }
        if let mgr = manager {
            IOHIDManagerUnscheduleFromRunLoop(mgr, runLoop, CFRunLoopMode.defaultMode.rawValue)
            IOHIDManagerClose(mgr, IOOptionBits(kIOHIDOptionsTypeNone))
            manager = nil
        }
        stdoutQueue.sync {}
        CFRunLoopStop(runLoop)
    }

    private func handleDeviceAttached(_ device: IOHIDDevice) {
        let key = ObjectIdentifier(device)
        if deviceToId[key] != nil { return }
        let id = String(nextDeviceNumber)
        nextDeviceNumber += 1
        deviceToId[key] = id
        idToDevice[id] = device

        let product = stringProperty(device, kIOHIDProductKey) ?? "Security key"
        let vendorId = intProperty(device, kIOHIDVendorIDKey) ?? 0
        let productId = intProperty(device, kIOHIDProductIDKey) ?? 0
        let maxIn = max(defaultReportSize, intProperty(device, kIOHIDMaxInputReportSizeKey) ?? defaultReportSize)
        let maxOut = max(defaultReportSize, intProperty(device, kIOHIDMaxOutputReportSizeKey) ?? defaultReportSize)

        emit([
            "type": "attached",
            "deviceId": id,
            "product": product,
            "vendorId": vendorId,
            "productId": productId,
            "maxInputReportSize": maxIn,
            "maxOutputReportSize": maxOut,
        ])
    }

    private func handleDeviceDetached(_ device: IOHIDDevice) {
        let key = ObjectIdentifier(device)
        guard let id = deviceToId.removeValue(forKey: key) else { return }
        closeDeviceInternal(id)
        idToDevice.removeValue(forKey: id)
        emit([
            "type": "detached",
            "deviceId": id,
        ])
    }

    private func handleOpen(requestId: Int?, deviceId: String?) {
        guard let deviceId, let device = idToDevice[deviceId] else {
            replyResult(requestId, ok: false, error: "device-not-found")
            return
        }
        if openDevices[deviceId] != nil {
            replyResult(requestId, ok: true, error: nil)
            return
        }
        let openStatus = IOHIDDeviceOpen(device, IOOptionBits(kIOHIDOptionsTypeNone))
        if openStatus != kIOReturnSuccess {
            replyResult(requestId, ok: false, error: "open-failed:\(openStatus)")
            return
        }
        IOHIDDeviceScheduleWithRunLoop(device, runLoop, CFRunLoopMode.defaultMode.rawValue)
        let maxIn = max(defaultReportSize, intProperty(device, kIOHIDMaxInputReportSizeKey) ?? defaultReportSize)
        let maxOut = max(defaultReportSize, intProperty(device, kIOHIDMaxOutputReportSizeKey) ?? defaultReportSize)
        let state = OpenDeviceState(
            id: deviceId,
            device: device,
            inputSize: maxIn,
            outputSize: maxOut,
            relay: self
        )
        openDevices[deviceId] = state

        let ctx = Unmanaged.passUnretained(state).toOpaque()
        IOHIDDeviceRegisterInputReportCallback(
            device,
            state.inputBuffer,
            state.inputBufferLength,
            { context, result, _, _, _, report, reportLength in
                guard result == kIOReturnSuccess, let context, reportLength > 0 else { return }
                let devState = Unmanaged<OpenDeviceState>.fromOpaque(context).takeUnretainedValue()
                guard let relay = devState.relay else { return }
                let bytes = Data(bytes: report, count: reportLength)
                relay.emit([
                    "type": "report",
                    "deviceId": devState.id,
                    "data": bytes.base64EncodedString(),
                ])
            },
            ctx
        )
        replyResult(requestId, ok: true, error: nil)
    }

    private func handleWrite(requestId: Int?, deviceId: String?, dataBase64: String?) {
        guard let deviceId, let state = openDevices[deviceId] else {
            replyResult(requestId, ok: false, error: "device-not-open")
            return
        }
        guard let dataBase64, let raw = Data(base64Encoded: dataBase64), raw.count <= state.outputReportSize else {
            replyResult(requestId, ok: false, error: "invalid-report")
            return
        }
        var packet = Data(count: state.outputReportSize)
        packet.replaceSubrange(0..<raw.count, with: raw)
        let status: IOReturn = packet.withUnsafeBytes { rawBuffer in
            guard let ptr = rawBuffer.bindMemory(to: UInt8.self).baseAddress else {
                return kIOReturnBadArgument
            }
            return IOHIDDeviceSetReport(state.device, kIOHIDReportTypeOutput, 0, ptr, packet.count)
        }
        if status != kIOReturnSuccess {
            replyResult(requestId, ok: false, error: "write-failed:\(status)")
            return
        }
        replyResult(requestId, ok: true, error: nil)
    }

    private func handleClose(requestId: Int?, deviceId: String?) {
        if let deviceId {
            closeDeviceInternal(deviceId)
        }
        replyResult(requestId, ok: true, error: nil)
    }

    private func closeDeviceInternal(_ deviceId: String) {
        guard let state = openDevices.removeValue(forKey: deviceId) else { return }
        IOHIDDeviceRegisterInputReportCallback(
            state.device,
            state.inputBuffer,
            state.inputBufferLength,
            nil,
            nil
        )
        IOHIDDeviceUnscheduleFromRunLoop(state.device, runLoop, CFRunLoopMode.defaultMode.rawValue)
        IOHIDDeviceClose(state.device, IOOptionBits(kIOHIDOptionsTypeNone))
    }

    private func replyResult(_ requestId: Int?, ok: Bool, error: String?) {
        guard let requestId else { return }
        var payload: [String: Any] = ["type": "result", "id": requestId, "ok": ok]
        if let error {
            payload["error"] = error
        }
        emit(payload)
    }

    private func emit(_ payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload, options: []) else {
            return
        }
        var line = data
        line.append(0x0A)
        stdoutQueue.async {
            FileHandle.standardOutput.write(line)
        }
    }

    private func stringProperty(_ device: IOHIDDevice, _ key: String) -> String? {
        guard let value = IOHIDDeviceGetProperty(device, key as CFString) else { return nil }
        return value as? String
    }

    private func intProperty(_ device: IOHIDDevice, _ key: String) -> Int? {
        guard let value = IOHIDDeviceGetProperty(device, key as CFString) else { return nil }
        return (value as? NSNumber)?.intValue
    }
}

private let mainRunLoop = CFRunLoopGetCurrent()!
private let relay = FidoHidRelay(runLoop: mainRunLoop)
guard relay.start() else {
    exit(1)
}

DispatchQueue.global(qos: .userInitiated).async {
    while let line = readLine(strippingNewline: true) {
        if line.isEmpty { continue }
        guard let data = line.data(using: .utf8),
              let parsed = try? JSONSerialization.jsonObject(with: data, options: []),
              let dict = parsed as? [String: Any]
        else {
            continue
        }
        relay.scheduleCommand(dict)
    }
    relay.scheduleStop()
}

CFRunLoopRun()
exit(0)
