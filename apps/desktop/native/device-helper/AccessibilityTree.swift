import Darwin
import Foundation

/// Why the helper could not read the Simulator's accessibility tree.
enum AccessibilityRefusal: Error {
    case unavailable(String)
    case timedOut
}

/// Reads the booted Simulator's live accessibility tree through macOS's
/// `AccessibilityPlatformTranslation` framework and CoreSimulator's
/// `SimDevice.sendAccessibilityRequestAsync:completionQueue:completionHandler:`.
///
/// The private framework is loaded dynamically with `dlopen` rather than linked
/// so hosts without it fail closed with `accessibility-unavailable` instead of
/// failing to launch the helper. Because requests travel directly over
/// CoreSimulator's per-device accessibility channel, reading works without
/// Simulator.app open and without macOS Accessibility permission.
final class AccessibilityTreeInspector {
    private static let frameworkPath =
        "/System/Library/PrivateFrameworks/AccessibilityPlatformTranslation.framework/AccessibilityPlatformTranslation"
    private static let maxDepth = 48
    private static let maxVisitedNodes = 2_500
    /// Keeps the serialized JSON frame comfortably under `maximumFrameBytes` (256 KiB).
    private static let maxElementsPayloadBytes = 196_608
    private static let maxFieldCharacters = 1_024
    private static let perCallTimeoutSeconds: TimeInterval = 2.0
    private static let queriedAttributes: NSArray = [
        "AXRole",
        "AXSubrole",
        "AXIdentifier",
        "AXDescription",
        "AXTitle",
        "AXValue",
        "AXFrame",
        "AXEnabled",
    ]
    private static let interactiveRoles: Set<String> = [
        "AXButton",
        "AXCheckBox",
        "AXIncrementor",
        "AXLink",
        "AXMenuButton",
        "AXMenuItem",
        "AXPopUpButton",
        "AXRadioButton",
        "AXSegmentedControl",
        "AXSlider",
        "AXSwitch",
        "AXTab",
        "AXTextArea",
        "AXTextField",
        "AXToggle",
    ]

    private let translator: AnyObject
    private let responseClass: AnyObject
    private let delegate: BridgeDelegate

    init(simulator: SimulatorBridge) throws {
        guard dlopen(Self.frameworkPath, RTLD_NOW) != nil else {
            let reason = dlerror().map { String(cString: $0) }
                ?? "AccessibilityPlatformTranslation could not be loaded"
            throw AccessibilityRefusal.unavailable(reason)
        }
        guard let translatorClass = NSClassFromString("AXPTranslator"),
            let responseClass = NSClassFromString("AXPTranslatorResponse")
        else {
            throw AccessibilityRefusal.unavailable(
                "AccessibilityPlatformTranslation is missing AXPTranslator")
        }
        typealias SharedInstance = @convention(c) (AnyObject, Selector) -> AnyObject?
        let sharedSelector = NSSelectorFromString("sharedInstance")
        guard (translatorClass as AnyObject).responds(to: sharedSelector),
            let translator = try SimulatorBridge.messageSend(SharedInstance.self)(
                translatorClass, sharedSelector
            )
        else {
            throw AccessibilityRefusal.unavailable("AXPTranslator.sharedInstance is unavailable")
        }
        let supportsSelector = NSSelectorFromString("setSupportsDelegateTokens:")
        let delegateSelector = NSSelectorFromString("setBridgeTokenDelegate:")
        let frontmostSelector = NSSelectorFromString("frontmostApplicationWithDisplayId:bridgeDelegateToken:")
        let platformSelector = NSSelectorFromString("macPlatformElementFromTranslation:")
        guard translator.responds(to: supportsSelector),
            translator.responds(to: delegateSelector),
            translator.responds(to: frontmostSelector),
            translator.responds(to: platformSelector)
        else {
            throw AccessibilityRefusal.unavailable(
                "this macOS AccessibilityPlatformTranslation lacks Simulator bridge selectors")
        }
        self.translator = translator
        self.responseClass = responseClass
        self.delegate = BridgeDelegate(simulator: simulator, responseClass: responseClass)
    }

    func describe(
        simulator: SimulatorBridge,
        litScreen: CGSize? = nil,
        maxElements: Int,
        timeoutSeconds: TimeInterval
    ) throws -> [String: Any] {
        guard simulator.isBooted else {
            throw BridgeRefusal.notBooted(simulator.stateDescription)
        }
        guard let token = simulator.accessibilityPlatformTranslationToken, !token.isEmpty else {
            throw AccessibilityRefusal.unavailable(
                "CoreSimulator did not provide an accessibility translation token")
        }
        // A Simulator that folds lights a screen its device type does not call
        // the main one, so the caller names it.
        guard let builtSize = litScreen ?? simulator.screenPixelSize else {
            throw AccessibilityRefusal.unavailable("the Simulator did not report a screen size")
        }
        // Elements are placed on the screen as it is shown. Measured against the
        // size the device is built with, a turned one lost its right-hand half.
        let shown = simulator.screen(measuring: litScreen)
        let turned = shown?.facing?.isLandscape ?? false
        let pixelSize =
            turned ? CGSize(width: builtSize.height, height: builtSize.width) : builtSize

        let startedAt = Date()
        let deadline = startedAt.addingTimeInterval(timeoutSeconds)
        delegate.begin(simulator: simulator, deadline: deadline)
        defer { delegate.end() }

        typealias SetBool = @convention(c) (AnyObject, Selector, Bool) -> Void
        typealias SetObject = @convention(c) (AnyObject, Selector, AnyObject?) -> Void
        try SimulatorBridge.messageSend(SetBool.self)(
            translator, NSSelectorFromString("setSupportsDelegateTokens:"), true
        )
        try SimulatorBridge.messageSend(SetObject.self)(
            translator, NSSelectorFromString("setBridgeTokenDelegate:"), delegate
        )

        typealias FrontmostApplication = @convention(c) (AnyObject, Selector, UInt32, NSString) -> AnyObject?
        typealias PlatformElement = @convention(c) (AnyObject, Selector, AnyObject) -> AnyObject?
        let appTranslation = try SimulatorBridge.messageSend(FrontmostApplication.self)(
            translator,
            NSSelectorFromString("frontmostApplicationWithDisplayId:bridgeDelegateToken:"),
            0,
            token as NSString
        )
        try delegate.throwIfAborted()
        guard let appTranslation else {
            throw AccessibilityRefusal.unavailable(
                "no frontmost application responded to Simulator accessibility inspection")
        }
        guard let rootElement = try SimulatorBridge.messageSend(PlatformElement.self)(
            translator,
            NSSelectorFromString("macPlatformElementFromTranslation:"),
            appTranslation
        ) else {
            throw AccessibilityRefusal.unavailable(
                "Simulator accessibility root element could not be translated")
        }

        typealias AttributeValue = @convention(c) (AnyObject, Selector, NSString) -> AnyObject?
        typealias MultipleAttributes = @convention(c) (AnyObject, Selector, NSArray) -> AnyObject?
        let getAttribute = try SimulatorBridge.messageSend(AttributeValue.self)
        let getMultiple = try SimulatorBridge.messageSend(MultipleAttributes.self)
        let attrSelector = NSSelectorFromString("accessibilityAttributeValue:")
        let multiSelector = NSSelectorFromString("accessibilityMultipleAttributes:")

        let rootFrame = (getAttribute(rootElement, attrSelector, "AXFrame" as NSString) as? NSValue)?.rectValue
        try delegate.throwIfAborted()
        let scale: Double
        if litScreen == nil, let reportedScale = simulator.screenScale {
            scale = reportedScale
        } else if let statedScale = shown?.scale {
            scale = statedScale
        } else if let rootFrame, rootFrame.width.isFinite, rootFrame.width > 0, rootFrame.height > 0 {
            // The app's own frame stays as the device is built while its
            // elements turn, so only the short sides can be compared.
            scale = Double(
                min(pixelSize.width, pixelSize.height) / min(rootFrame.width, rootFrame.height))
        } else {
            scale = 1.0
        }

        var elements: [[String: Any]] = []
        var payloadBytes = 0
        var total = 0
        var truncated = false
        var visited = Set<VisitedNode>()
        var visitedCount = 0
        let countDeadline = startedAt.addingTimeInterval(timeoutSeconds * 0.5)

        func walk(_ element: AnyObject, depth: Int) throws {
            try delegate.throwIfAborted()
            if Date() >= deadline {
                throw AccessibilityRefusal.timedOut
            }
            guard depth <= Self.maxDepth else {
                truncated = true
                return
            }
            guard visitedCount < Self.maxVisitedNodes else {
                truncated = true
                return
            }
            // Once the element cap is reached, avoid burning the second half of
            // the timeout merely counting off-cap elements.
            if truncated && Date() >= countDeadline {
                return
            }
            let identity = Self.nodeIdentity(for: element)
            guard visited.insert(identity).inserted else { return }
            visitedCount += 1

            let children: [AnyObject] = try autoreleasepool {
                let rawAttributes =
                    getMultiple(element, multiSelector, Self.queriedAttributes) as? [String: Any] ?? [:]
                try delegate.throwIfAborted()

                let rawRole = rawAttributes["AXRole"] as? String ?? ""
                let rawSubrole = rawAttributes["AXSubrole"] as? String ?? ""

                if rawRole != "AXApplication",
                    let rect = (rawAttributes["AXFrame"] as? NSValue)?.rectValue,
                    rect.origin.x.isFinite, rect.origin.y.isFinite,
                    rect.size.width.isFinite, rect.size.height.isFinite,
                    rect.size.width > 0, rect.size.height > 0
                {
                    let px = Double(rect.origin.x) * scale
                    let py = Double(rect.origin.y) * scale
                    let pw = Double(rect.size.width) * scale
                    let ph = Double(rect.size.height) * scale
                    let left = max(0.0, px)
                    let top = max(0.0, py)
                    let right = min(Double(pixelSize.width), px + pw)
                    let bottom = min(Double(pixelSize.height), py + ph)

                    if right > left && bottom > top {
                        let identifier = Self.cleanString(rawAttributes["AXIdentifier"])
                        let label = Self.cleanString(rawAttributes["AXDescription"])
                        let title = Self.cleanString(rawAttributes["AXTitle"])
                        // Never expose secure text field contents from accessibilityValue.
                        let value = rawSubrole == "AXSecureTextField"
                            ? ""
                            : Self.cleanValue(rawAttributes["AXValue"])
                        let enabled = (rawAttributes["AXEnabled"] as? NSNumber)?.boolValue ?? true
                        let interactive = Self.interactiveRoles.contains(rawRole)

                        if !identifier.isEmpty || !label.isEmpty || !title.isEmpty || !value.isEmpty || interactive {
                            total += 1
                            if elements.count < maxElements {
                                let centerX = min(
                                    max(0, Int(((left + right) / 2.0).rounded())),
                                    Int(pixelSize.width)
                                )
                                let centerY = min(
                                    max(0, Int(((top + bottom) / 2.0).rounded())),
                                    Int(pixelSize.height)
                                )
                                let entry: [String: Any] = [
                                    "role": Self.normalizedRole(role: rawRole, subrole: rawSubrole),
                                    "identifier": identifier,
                                    "label": label,
                                    "title": title,
                                    "value": value,
                                    "enabled": enabled,
                                    "frame": [
                                        "x": Int(px.rounded()),
                                        "y": Int(py.rounded()),
                                        "width": max(0, Int(pw.rounded())),
                                        "height": max(0, Int(ph.rounded())),
                                    ],
                                    "center": [
                                        "x": centerX,
                                        "y": centerY,
                                    ],
                                ]
                                let encodedSize =
                                    (try? JSONSerialization.data(withJSONObject: entry).count) ?? 256
                                if payloadBytes + encodedSize + 1 <= Self.maxElementsPayloadBytes {
                                    elements.append(entry)
                                    payloadBytes += encodedSize + 1
                                } else {
                                    truncated = true
                                }
                            } else {
                                truncated = true
                            }
                        }
                    }
                }

                let foundChildren =
                    getAttribute(element, attrSelector, "AXChildren" as NSString) as? [AnyObject] ?? []
                try delegate.throwIfAborted()
                return foundChildren
            }

            for child in children {
                try walk(child, depth: depth + 1)
            }
        }

        try walk(rootElement, depth: 0)
        return [
            "elements": elements,
            "total": total,
            "truncated": truncated,
        ]
    }

    private enum VisitedNode: Hashable {
        case translation(pid: Int32, objectID: UInt64)
        case object(ObjectIdentifier)
    }

    private static func nodeIdentity(for element: AnyObject) -> VisitedNode {
        let selector = NSSelectorFromString("translation")
        if element.responds(to: selector),
            let getTranslation = try? SimulatorBridge.messageSend(
                (@convention(c) (AnyObject, Selector) -> AnyObject?).self
            ),
            let translation = getTranslation(element, selector) as? NSObject,
            let objectID = (translation.value(forKey: "objectID") as? NSNumber)?.uint64Value,
            objectID != 0
        {
            let pid = (translation.value(forKey: "pid") as? NSNumber)?.int32Value ?? 0
            return .translation(pid: pid, objectID: objectID)
        }
        return .object(ObjectIdentifier(element))
    }

    private static func normalizedRole(role: String, subrole: String) -> String {
        switch subrole {
        case "AXSearchField": return "SearchField"
        case "AXSecureTextField": return "SecureTextField"
        case "AXSwitch": return "Switch"
        case "AXToggle": return "Toggle"
        default: break
        }
        if role == "AXGenericElement" || role.isEmpty { return "Element" }
        if role.hasPrefix("AX"), role.count > 2 {
            return String(role.dropFirst(2))
        }
        return role
    }

    private static func cleanString(_ raw: Any?) -> String {
        guard let text = raw as? String else { return "" }
        if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "" }
        return text.count > maxFieldCharacters ? String(text.prefix(maxFieldCharacters)) : text
    }

    private static func cleanValue(_ raw: Any?) -> String {
        if let text = raw as? String {
            return cleanString(text)
        }
        if let attributed = raw as? NSAttributedString {
            return cleanString(attributed.string)
        }
        if let number = raw as? NSNumber {
            if CFGetTypeID(number) == CFBooleanGetTypeID() {
                return number.boolValue ? "true" : "false"
            }
            return cleanString(number.stringValue)
        }
        return ""
    }

    /// Bridges `AXPTranslator` requests onto `SimDevice.sendAccessibilityRequestAsync`
    /// while returning platform frames untouched in iOS points so the inspector
    /// scales them directly into Simulator screen pixels.
    private final class BridgeDelegate: NSObject {
        private let queue = DispatchQueue(
            label: "app.octant.device-helper.accessibility",
            qos: .userInitiated
        )
        private let lock = NSLock()
        private let responseClass: AnyObject
        private var simulator: SimulatorBridge
        private var deadline = Date.distantPast
        private var timedOut = false
        private var sendError: Error?

        init(simulator: SimulatorBridge, responseClass: AnyObject) {
            self.simulator = simulator
            self.responseClass = responseClass
        }

        func begin(simulator: SimulatorBridge, deadline: Date) {
            lock.withLock {
                self.simulator = simulator
                self.deadline = deadline
                self.timedOut = false
                self.sendError = nil
            }
        }

        func end() {
            lock.withLock {
                self.deadline = Date.distantPast
            }
        }

        func throwIfAborted() throws {
            let state: (Bool, Error?) = lock.withLock { (timedOut, sendError) }
            if let error = state.1 { throw error }
            if state.0 { throw AccessibilityRefusal.timedOut }
        }

        @objc(accessibilityTranslationConvertPlatformFrameToSystem:withToken:)
        func convertPlatformFrameToSystem(_ rect: CGRect, withToken _token: NSString?) -> CGRect {
            rect
        }

        @objc(accessibilityTranslationRootParentWithToken:)
        func rootParent(withToken _token: NSString?) -> AnyObject? {
            nil
        }

        @objc(accessibilityTranslationDelegateBridgeCallbackWithToken:)
        func delegateBridgeCallback(withToken _token: NSString?) -> AnyObject {
            let block: @convention(block) (AnyObject) -> AnyObject = { [weak self] request in
                guard let self else { return NSObject() }
                return self.dispatch(request: request)
            }
            return unsafeBitCast(block, to: AnyObject.self)
        }

        private func dispatch(request: AnyObject) -> AnyObject {
            let snapshot: (SimulatorBridge, Date, Bool, Error?) = lock.withLock {
                (simulator, deadline, timedOut, sendError)
            }
            if snapshot.2 || snapshot.3 != nil {
                return emptyResponse()
            }
            let remaining = snapshot.1.timeIntervalSinceNow
            guard remaining > 0 else {
                lock.withLock { timedOut = true }
                return emptyResponse()
            }

            let waitSeconds = min(AccessibilityTreeInspector.perCallTimeoutSeconds, remaining)
            let semaphore = DispatchSemaphore(value: 0)
            let resultLock = NSLock()
            var received: AnyObject?
            do {
                try snapshot.0.sendAccessibilityRequest(request, queue: queue) { response in
                    resultLock.withLock { received = response }
                    semaphore.signal()
                }
            } catch {
                lock.withLock {
                    if self.sendError == nil { self.sendError = error }
                }
                return emptyResponse()
            }

            let waitResult = semaphore.wait(timeout: .now() + waitSeconds)
            if waitResult == .timedOut {
                lock.withLock { timedOut = true }
                return emptyResponse()
            }
            let response = resultLock.withLock { received }
            return response ?? emptyResponse()
        }

        private func emptyResponse() -> AnyObject {
            typealias EmptyResponse = @convention(c) (AnyObject, Selector) -> AnyObject?
            if let send = try? SimulatorBridge.messageSend(EmptyResponse.self),
                let empty = send(responseClass, NSSelectorFromString("emptyResponse"))
            {
                return empty
            }
            return NSObject()
        }
    }
}
