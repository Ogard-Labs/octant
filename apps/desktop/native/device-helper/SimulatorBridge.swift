import Darwin
import Foundation

/// Why the helper could not reach a Simulator. Each case is a refusal the
/// desktop reports as-is; none of them is retried inside the helper.
enum BridgeRefusal: Error {
    case toolchainUnavailable(String)
    case noSuchDevice
    case notBooted(String)
    case inputServiceUnavailable(String)
}

/// One of a Simulator's screens, as its display adapter lists them.
struct SimulatorScreen {
    /// Which way the screen's content is drawn. The device names its sides the
    /// way a person holding it does: in `landscape-left` its top edge is on the left.
    enum Facing: UInt32 {
        case portrait = 1
        case upsideDown = 2
        case landscapeLeft = 3
        case landscapeRight = 4

        var name: String {
            switch self {
            case .portrait: return "portrait"
            case .upsideDown: return "upside-down"
            case .landscapeLeft: return "landscape-left"
            case .landscapeRight: return "landscape-right"
            }
        }

        var isLandscape: Bool { self == .landscapeLeft || self == .landscapeRight }
    }

    let id: UInt32
    /// The screen in pixels as the device is built, whichever way it is turned.
    let size: CGSize
    let facing: Facing?
    /// Pixels to a point, when the screen's mode says.
    let scale: Double?

    func measures(_ other: CGSize) -> Bool {
        (size.width == other.width && size.height == other.height)
            || (size.width == other.height && size.height == other.width)
    }
}

/// The slice of CoreSimulator this helper needs: find one device by UDID and
/// ask its launchd for a guest service port.
///
/// CoreSimulator is a private framework, so nothing here links against it. It
/// is loaded at run time from the path Xcode installs it to, and every call
/// goes through `objc_msgSend` with the selector's real C signature. A Mac
/// without Xcode therefore gets `toolchainUnavailable`, not a launch failure.
struct SimulatorBridge {
    private static let coreSimulatorPath =
        "/Library/Developer/PrivateFrameworks/CoreSimulator.framework/CoreSimulator"
    private static let bootedState = 3
    /// The adapter answers in a few milliseconds; longer than this is no answer.
    private static let screenListTimeout = DispatchTimeInterval.seconds(1)

    let device: NSObject

    var name: String { device.value(forKey: "name") as? String ?? "Simulator" }

    var stateDescription: String {
        (device.value(forKey: "stateString") as? String) ?? "unknown"
    }

    var isBooted: Bool {
        (device.value(forKey: "state") as? NSNumber)?.intValue == Self.bootedState
    }

    /// The Simulator's first keyboard, as the guest records it — for example
    /// `nb_NO@sw=QWERTY-Norwegian;hw=Automatic` — or its first language when no
    /// keyboard has been shown yet. Read from the device's own preference files;
    /// nil when neither is there.
    var keyboardIdentifier: String? {
        // CoreSimulator has vended this as a path string and as a file URL in
        // different releases; either names the same directory.
        let vended = device.value(forKey: "dataPath")
        guard let dataPath = (vended as? String) ?? (vended as? URL)?.path else { return nil }
        let preferences = (dataPath as NSString).appendingPathComponent("Library/Preferences")
        let keyboard = NSDictionary(
            contentsOfFile: (preferences as NSString).appendingPathComponent(
                "com.apple.keyboard.preferences.plist"))
        if let first = (keyboard?["KeyboardsCurrentAndNext"] as? [String])?.first { return first }
        let global = NSDictionary(
            contentsOfFile: (preferences as NSString).appendingPathComponent(".GlobalPreferences.plist"))
        if let first = (global?["AppleKeyboards"] as? [String])?.first { return first }
        return (global?["AppleLanguages"] as? [String])?.first
    }

    /// The main screen in pixels — the space a captured screenshot is in — so a
    /// caller can turn a point on a capture into a fraction of the screen.
    var screenPixelSize: CGSize? {
        guard let deviceType = device.value(forKey: "deviceType") as? NSObject,
            let size = (deviceType.value(forKey: "mainScreenSize") as? NSValue)?.sizeValue,
            size.width > 0, size.height > 0
        else { return nil }
        return size
    }

    /// Whether the device has a hinge, told by its type: its name is anyone's to change.
    var folds: Bool {
        guard let deviceType = device.value(forKey: "deviceType") as? NSObject,
            let identifier = deviceType.value(forKey: "identifier") as? String
        else { return false }
        let duo = "com.apple.CoreSimulator.SimDeviceType.iPhone-Duo"
        return identifier == duo || identifier.hasPrefix(duo + "-")
    }

    /// Backing scale factor of the main screen (pixels per point), used to
    /// convert Simulator accessibility frames from points into tap pixels.
    var screenScale: Double? {
        guard let deviceType = device.value(forKey: "deviceType") as? NSObject,
            let scale = (deviceType.value(forKey: "mainScreenScale") as? NSNumber)?.doubleValue,
            scale.isFinite, scale > 0
        else { return nil }
        return scale
    }

    /// The screens the Simulator has now, read from its display adapter. Empty
    /// when this CoreSimulator does not list them. A Simulator that folds has
    /// two, and the list does not say which one is lit.
    func screens() -> [SimulatorScreen] {
        typealias Get = @convention(c) (AnyObject, Selector) -> AnyObject?
        typealias GetNumber = @convention(c) (AnyObject, Selector) -> UInt32
        typealias GetReal = @convention(c) (AnyObject, Selector) -> Double
        typealias GetSize = @convention(c) (AnyObject, Selector) -> CGSize
        typealias Enumerate = @convention(c) (
            AnyObject, Selector, DispatchQueue, @escaping @convention(block) (AnyObject?, AnyObject?) -> Void
        ) -> Void
        let enumerate = NSSelectorFromString("enumerateScreensWithCompletionQueue:completionHandler:")
        let properties = NSSelectorFromString("screenProperties")
        let mode = NSSelectorFromString("currentMode")
        let uiScale = NSSelectorFromString("preferredUIScale")
        let needed = ["screenID", "pixelSize", "uiOrientation"].map(NSSelectorFromString)
        // The adapter and its screens live in another process and are reached
        // through proxies that answer selectors, not key paths.
        guard let get = try? Self.messageSend(Get.self),
            let number = try? Self.messageSend(GetNumber.self),
            let real = try? Self.messageSend(GetReal.self),
            let extent = try? Self.messageSend(GetSize.self),
            let list = try? Self.messageSend(Enumerate.self),
            let io = device.value(forKey: "io") as? NSObject,
            io.responds(to: NSSelectorFromString("ioPorts")),
            let ports = get(io, NSSelectorFromString("ioPorts")) as? [NSObject]
        else { return [] }
        for port in ports where port.responds(to: NSSelectorFromString("descriptor")) {
            guard let adapter = get(port, NSSelectorFromString("descriptor")),
                adapter.responds(to: enumerate)
            else { continue }
            let answered = DispatchSemaphore(value: 0)
            let found = FoundScreens()
            list(adapter, enumerate, DispatchQueue.global(qos: .userInitiated)) { listed, _ in
                defer { answered.signal() }
                for screen in listed as? [AnyObject] ?? [] {
                    guard screen.responds(to: properties), let described = get(screen, properties),
                        needed.allSatisfy({ described.responds(to: $0) })
                    else { continue }
                    let size = extent(described, needed[1])
                    guard size.width > 0, size.height > 0 else { continue }
                    var scale: Double?
                    if screen.responds(to: mode), let current = get(screen, mode), current.responds(to: uiScale) {
                        let stated = real(current, uiScale)
                        scale = stated.isFinite && stated > 0 ? stated : nil
                    }
                    found.append(
                        SimulatorScreen(
                            id: number(described, needed[0]),
                            size: size,
                            facing: SimulatorScreen.Facing(rawValue: number(described, needed[2])),
                            scale: scale))
                }
            }
            guard answered.wait(timeout: .now() + Self.screenListTimeout) == .success else { return [] }
            return found.all
        }
        return []
    }

    /// The screen of that size, or the device's main one when none is named.
    func screen(measuring lit: CGSize?) -> SimulatorScreen? {
        guard let size = lit ?? screenPixelSize else { return nil }
        return screens().first { $0.measures(size) }
    }

    /// Token CoreSimulator binds to accessibility translation requests for this Simulator.
    var accessibilityPlatformTranslationToken: String? {
        device.value(forKey: "accessibilityPlatformTranslationToken") as? String
    }

    static func device(udid: String, developerDirectory: String) throws -> SimulatorBridge {
        guard dlopen(coreSimulatorPath, RTLD_NOW) != nil else {
            throw BridgeRefusal.toolchainUnavailable(String(cString: dlerror()))
        }
        guard let contextClass = NSClassFromString("SimServiceContext") else {
            throw BridgeRefusal.toolchainUnavailable("SimServiceContext is missing")
        }
        typealias ContextFor = @convention(c) (
            AnyObject, Selector, NSString, AutoreleasingUnsafeMutablePointer<NSError?>?
        ) -> AnyObject?
        typealias DeviceSetOf = @convention(c) (
            AnyObject, Selector, AutoreleasingUnsafeMutablePointer<NSError?>?
        ) -> AnyObject?
        var failure: NSError?
        let context = try messageSend(ContextFor.self)(
            contextClass,
            NSSelectorFromString("sharedServiceContextForDeveloperDir:error:"),
            developerDirectory as NSString,
            &failure
        )
        guard let context else {
            throw BridgeRefusal.toolchainUnavailable(failure?.localizedDescription ?? "no service context")
        }
        let deviceSet = try messageSend(DeviceSetOf.self)(
            context, NSSelectorFromString("defaultDeviceSetWithError:"), &failure
        )
        guard let deviceSet = deviceSet as? NSObject,
            let devices = deviceSet.value(forKey: "devices") as? [NSObject]
        else {
            throw BridgeRefusal.toolchainUnavailable(failure?.localizedDescription ?? "no device set")
        }
        let wanted = udid.uppercased()
        guard
            let match = devices.first(where: {
                ($0.value(forKey: "UDID") as? UUID)?.uuidString == wanted
            })
        else { throw BridgeRefusal.noSuchDevice }
        return SimulatorBridge(device: match)
    }

    /// The Mach port of a service registered in the guest's launchd, or a
    /// refusal naming why the guest does not vend it.
    func guestServicePort(named service: String) throws -> mach_port_t {
        guard isBooted else { throw BridgeRefusal.notBooted(stateDescription) }
        typealias Lookup = @convention(c) (
            AnyObject, Selector, NSString, AutoreleasingUnsafeMutablePointer<NSError?>?
        ) -> mach_port_t
        var failure: NSError?
        let port = try Self.messageSend(Lookup.self)(
            device, NSSelectorFromString("lookup:error:"), service as NSString, &failure
        )
        guard port != 0 else {
            throw BridgeRefusal.inputServiceUnavailable(
                failure?.localizedDescription ?? "the guest does not vend \(service)")
        }
        return port
    }

    /// Sends one AccessibilityPlatformTranslation request to the booted Simulator.
    func sendAccessibilityRequest(
        _ request: AnyObject,
        queue: DispatchQueue,
        completion: @escaping @convention(block) (AnyObject?) -> Void
    ) throws {
        guard isBooted else { throw BridgeRefusal.notBooted(stateDescription) }
        let selector = NSSelectorFromString(
            "sendAccessibilityRequestAsync:completionQueue:completionHandler:"
        )
        guard device.responds(to: selector) else {
            throw AccessibilityRefusal.unavailable(
                "this CoreSimulator does not expose Simulator accessibility requests")
        }
        typealias SendAccessibilityRequest = @convention(c) (
            AnyObject, Selector, AnyObject, DispatchQueue,
            @escaping @convention(block) (AnyObject?) -> Void
        ) -> Void
        try Self.messageSend(SendAccessibilityRequest.self)(
            device, selector, request, queue, completion
        )
    }

    static func messageSend<Signature>(_ signature: Signature.Type) throws -> Signature {
        // RTLD_DEFAULT: search every image already loaded into the process.
        guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "objc_msgSend") else {
            throw BridgeRefusal.toolchainUnavailable("objc_msgSend is missing")
        }
        return unsafeBitCast(symbol, to: signature)
    }
}

/// Filled on the adapter's queue and read on the caller's. An answer that comes
/// after its wait ended writes here and nowhere else.
private final class FoundScreens: @unchecked Sendable {
    private let lock = NSLock()
    private var screens: [SimulatorScreen] = []

    var all: [SimulatorScreen] { lock.withLock { screens } }

    func append(_ screen: SimulatorScreen) { lock.withLock { screens.append(screen) } }
}
