import XCTest

final class OfflineDemoTests: XCTestCase {
    @MainActor
    private var app: XCUIApplication { XCUIApplication(bundleIdentifier: "app.octant.mobile") }

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    @MainActor
    private func element(_ identifier: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    @MainActor
    private func tap(_ control: XCUIElement) {
        XCTAssertTrue(control.waitForExistence(timeout: 15))
        XCTAssertTrue(control.isEnabled)
        XCTAssertTrue(control.isHittable)
        XCTAssertGreaterThan(control.frame.width, 0)
        XCTAssertTrue(app.windows.firstMatch.frame.contains(control.frame))
        control.tap()
    }

    /// One bounded line of what is on screen, so a gesture that had no effect
    /// says whether it opened something else, lost focus, or met an alert.
    @MainActor
    private func screenFacts() -> String {
        let places = ["mobile-entry", "mobile-threads", "mobile-inbox", "mobile-settings", "mobile-thread-screen"]
            .filter { element($0).exists }
        let focused = app.descendants(matching: .any)
            .matching(NSPredicate(format: "hasKeyboardFocus == true")).firstMatch
        let focus = focused.exists ? (focused.identifier.isEmpty ? focused.label : focused.identifier) : "none"
        let buttons = app.buttons.allElementsBoundByIndex.prefix(12).map(\.label).filter { !$0.isEmpty }
        let facts = "places=\(places) keyboard=\(app.keyboards.firstMatch.exists) focus=\(focus) " +
            "alerts=\(app.alerts.count) buttons=\(buttons)"
        return String(facts.prefix(400))
    }

    /// Repeats a gesture once when its effect does not appear, and records the
    /// repeat in the log with a picture: on a hosted Simulator a tap on the
    /// thread's composer once reached a hittable, enabled field and left it
    /// unfocused. A product change that needs two taps shows as a recorded
    /// repeat on every run rather than as a pass.
    @MainActor
    private func gesture(_ name: String, until effect: XCUIElement, _ perform: @MainActor () -> Void) {
        perform()
        if effect.waitForExistence(timeout: 5) { return }
        noteRepeat(name)
        perform()
        XCTAssertTrue(
            effect.waitForExistence(timeout: 15),
            "OCTANT_GESTURE \(name): no effect after 2 attempts; \(screenFacts())"
        )
    }

    /// The picture and log line for a gesture about to be made a second time.
    @MainActor
    private func noteRepeat(_ name: String, _ outcome: String = "had no effect") {
        let before = screenFacts()
        let evidence = XCTAttachment(screenshot: app.screenshot())
        evidence.name = "Gesture \(name) \(outcome)"
        evidence.lifetime = .keepAlways
        add(evidence)
        XCTContext.runActivity(named: "OCTANT_GESTURE_REPEATED \(name) attempt 2; \(before)") { _ in }
        print("OCTANT_GESTURE_REPEATED \(name) attempt 2; \(before)")
    }

    /// A swipe made only to scroll the place in view. On a hosted Simulator a
    /// swipe down the scrolled Threads list landed as a tap on the row under
    /// its start: that thread opened, and the swipes meant to bring back New
    /// thread scrolled its transcript instead. These tests make the swipe
    /// rather than check it, so a row it opens is recorded with a picture and
    /// closed, and the swipe is made once more.
    @MainActor
    private func scrollPlace(_ name: String, _ swipe: @MainActor () -> Void) {
        let place = ["mobile-inbox", "mobile-settings", "mobile-threads"]
            .map { element($0) }
            .first { $0.exists }
        swipe()
        guard let place, !place.exists else { return }
        noteRepeat(name, "opened a row")
        tap(app.navigationBars.buttons["BackButton"].firstMatch)
        XCTAssertTrue(
            place.waitForExistence(timeout: 15),
            "OCTANT_GESTURE \(name): the place did not come back; \(screenFacts())"
        )
        swipe()
        XCTAssertTrue(place.exists, "OCTANT_GESTURE \(name): opened a row after 2 attempts; \(screenFacts())")
    }

    /// At large text sizes a single swipe back can leave the bar collapsed,
    /// hiding both the other places and the New thread action.
    @MainActor
    private func revealedBarButton(_ button: XCUIElement) -> XCUIElement {
        var tries = 0
        while !(button.exists && button.isHittable) && tries < 5 {
            scrollPlace("bar-reveal-swipe") { app.swipeDown() }
            tries += 1
        }
        return button
    }

    @MainActor
    private func placeTab(_ name: String) -> XCUIElement {
        revealedBarButton(app.tabBars.buttons[name])
    }

    @MainActor
    private func enterDemo() {
        let demo = element("mobile-entry-demo")
        XCTAssertTrue(demo.waitForExistence(timeout: 15))
        let entry = element("mobile-entry")
        for _ in 0..<8 {
            if demo.isHittable && app.windows.firstMatch.frame.contains(demo.frame) { break }
            XCTAssertTrue(entry.isHittable)
            entry.swipeUp()
        }
        tap(demo)
        let banner = element("mobile-mock-banner")
        // A cold demo took 10 seconds to open, so only a welcome still there
        // after 15 counts as a dropped tap. On a hosted Simulator the button
        // once drew pressed and the demo never opened, just after the demo was
        // left with the keyboard up. A demo that needs two taps shows as this
        // recorded repeat on every run.
        if !banner.waitForExistence(timeout: 15) && demo.exists {
            noteRepeat("entry-demo")
            tap(demo)
        }
        XCTAssertTrue(
            banner.waitForExistence(timeout: 15),
            "OCTANT_GESTURE entry-demo: no demo after the tap; \(screenFacts())"
        )
        // The place mounts after the banner on a slow runner.
        XCTAssertTrue(element("mobile-threads").waitForExistence(timeout: 15))
    }

    /// Every place in the system's bar, photographed and left on Threads again.
    @MainActor
    private func visitPlaces() {
        for (tab, screen) in [
            ("Inbox", "mobile-inbox"),
            ("Settings", "mobile-settings"),
            ("Threads", "mobile-threads"),
        ] {
            // By the name VoiceOver says: the system bar's items carry no identifier.
            tap(placeTab(tab))
            XCTAssertTrue(element(screen).waitForExistence(timeout: 15))
            let evidence = XCTAttachment(screenshot: app.screenshot())
            evidence.name = "Place \(screen)"
            evidence.lifetime = .keepAlways
            add(evidence)
            // Rows pass under the place's bar, which has to keep its name readable.
            scrollPlace("\(screen)-swipe-up") { app.swipeUp() }
            let scrolled = XCTAttachment(screenshot: app.screenshot())
            scrolled.name = "Place \(screen) scrolled"
            scrolled.lifetime = .keepAlways
            add(scrolled)
            scrollPlace("\(screen)-swipe-down") { app.swipeDown() }
        }
    }

    /// The filter's and a row's own menus, photographed open.
    @MainActor
    private func openMenus() {
        tap(placeTab("Threads"))
        let filter = element("mobile-threads-filter-host")
        tap(filter)
        let host = app.buttons["Studio Mac"].firstMatch
        let opened = host.waitForExistence(timeout: 15)
        let evidence = XCTAttachment(screenshot: app.screenshot())
        evidence.name = "Filter menu"
        evidence.lifetime = .keepAlways
        add(evidence)
        XCTAssertTrue(opened)
        tap(host)
        let row = app.descendants(matching: .any).matching(
            NSPredicate(format: "identifier BEGINSWITH %@", "mobile-home-thread-row-code")
        ).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 15))
        row.press(forDuration: 1.2)
        let settle = app.buttons["Settle"].firstMatch
        let offered = settle.waitForExistence(timeout: 15)
        let menu = XCTAttachment(screenshot: app.screenshot())
        menu.name = "Row menu"
        menu.lifetime = .keepAlways
        add(menu)
        // No repeat here: the press once opened the menu and then the thread
        // under it, which the row now refuses; a miss is the app's to answer.
        XCTAssertTrue(offered, "OCTANT_GESTURE row-long-press: no menu after 1 attempt; \(screenFacts())")
        // Outside the menu, the lifted row, and the Dynamic Island, which closes it and changes nothing.
        app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.90, dy: 0.12)).tap()
        XCTAssertTrue(settle.waitForNonExistence(timeout: 15))
    }

    @MainActor
    private func createReply(_ prompt: String) {
        // New beside the bar starts a thread from every place.
        // In the system bar where it has a place for New, else a button over the list.
        tap(revealedBarButton(app.buttons["New thread"].firstMatch))
        let input = element("mobile-composer-input")
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(keyboard.waitForExistence(timeout: 15))
        tap(input)
        XCTAssertLessThanOrEqual(input.frame.maxY, keyboard.frame.minY)
        XCTAssertLessThanOrEqual(element("mobile-composer-send").frame.maxY, keyboard.frame.minY)
        let context = element("mobile-home-composer-context")
        let project = element("mobile-home-composer-project-label")
        let host = element("mobile-home-composer-host-label")
        XCTAssertTrue(context.exists)
        XCTAssertTrue(project.exists)
        XCTAssertTrue(host.exists)
        XCTAssertEqual(project.label, "No working folder")
        // The computer is a menu here, which says what it chooses before the choice.
        XCTAssertTrue(host.label.hasSuffix("Studio Mac"), host.label)
        XCTAssertGreaterThan(project.frame.width, 0)
        XCTAssertGreaterThan(host.frame.width, 0)
        XCTAssertTrue(context.frame.contains(project.frame))
        let contextBounds = context.frame
        let hostBounds = host.frame
        let contextEdges = [Double(contextBounds.minX), Double(contextBounds.minY), Double(contextBounds.maxX), Double(contextBounds.maxY)]
        let hostEdges = [Double(hostBounds.minX), Double(hostBounds.minY), Double(hostBounds.maxX), Double(hostBounds.maxY)]
        // The shared bottom edge differed by 0.000019 points, one adjacent
        // Float32 value after native origin/size rounding; other edges stay exact.
        let hostContained = !contextBounds.isEmpty && !hostBounds.isEmpty &&
            contextEdges.allSatisfy(\.isFinite) && hostEdges.allSatisfy(\.isFinite) &&
            Float(contextBounds.maxY).isFinite && Float(hostBounds.maxY).isFinite &&
            contextBounds.minX <= hostBounds.minX && contextBounds.minY <= hostBounds.minY &&
            contextBounds.maxX >= hostBounds.maxX &&
            Float(hostBounds.maxY) <= Float(contextBounds.maxY).nextUp
        if !hostContained {
            let evidence = XCTAttachment(screenshot: app.screenshot())
            evidence.name = "Context host containment failure"
            evidence.lifetime = .keepAlways
            add(evidence)
        }
        XCTAssertTrue(hostContained, "Edges [minX, minY, maxX, maxY]: context \(contextEdges) must contain host \(hostEdges)")
        XCTAssertTrue(app.windows.firstMatch.frame.contains(context.frame))
        XCTAssertFalse(project.frame.intersects(host.frame))
        XCTAssertLessThanOrEqual(context.frame.maxY, input.frame.minY)
        input.typeText(prompt)
        XCTAssertLessThanOrEqual(input.frame.maxY, keyboard.frame.minY)
        XCTAssertLessThanOrEqual(element("mobile-composer-send").frame.maxY, keyboard.frame.minY)
        let composer = XCTAttachment(screenshot: app.screenshot())
        composer.name = "Typed composer and context above the system keyboard"
        composer.lifetime = .keepAlways
        add(composer)
        tap(element("mobile-composer-send"))
        XCTAssertTrue(element("mobile-thread-screen").waitForExistence(timeout: 15))
        let reply = app.descendants(matching: .any).matching(
            NSPredicate(format: "label CONTAINS %@", "This is a sample reply to \"" + prompt + "\"")
        ).firstMatch
        XCTAssertTrue(reply.waitForExistence(timeout: 15))
        let transcript = element("mobile-thread-transcript")
        let followUpComposer = element("mobile-thread-composer")
        XCTAssertTrue(transcript.exists)
        XCTAssertTrue(followUpComposer.exists)
        XCTAssertGreaterThan(transcript.frame.height, 0)
        // The shared edge arrived 0.000019 points apart from separately
        // rounded native origins/sizes; compare at their Float32 precision.
        XCTAssertLessThanOrEqual(Float(transcript.frame.maxY), Float(followUpComposer.frame.minY))
        // A long paragraph may exceed the viewport. Prove its beginning and
        // end can each be reached rather than requiring both at once.
        for _ in 0..<8 {
            if reply.frame.minY >= transcript.frame.minY && reply.frame.minY < transcript.frame.maxY { break }
            XCTAssertTrue(transcript.isHittable)
            if reply.frame.minY >= transcript.frame.maxY { transcript.swipeUp() }
            else { transcript.swipeDown() }
        }
        XCTAssertGreaterThanOrEqual(reply.frame.minY, transcript.frame.minY)
        XCTAssertLessThan(reply.frame.minY, transcript.frame.maxY)
        let beginning = XCTAttachment(screenshot: app.screenshot())
        beginning.name = "Native sample reply beginning"
        beginning.lifetime = .keepAlways
        add(beginning)
        for _ in 0..<8 {
            if reply.frame.maxY <= transcript.frame.maxY && reply.frame.maxY > transcript.frame.minY { break }
            XCTAssertTrue(transcript.isHittable)
            if reply.frame.maxY > transcript.frame.maxY { transcript.swipeUp() }
            else { transcript.swipeDown() }
        }
        XCTAssertLessThanOrEqual(reply.frame.maxY, transcript.frame.maxY)
        XCTAssertGreaterThan(reply.frame.maxY, transcript.frame.minY)
        let replied = XCTAttachment(screenshot: app.screenshot())
        replied.name = "Native sample reply"
        replied.lifetime = .keepAlways
        add(replied)
        // Answering stays in view too: the thread's composer rides on the keyboard.
        let followUp = element("mobile-composer-input")
        gesture("thread-composer-tap", until: keyboard) { tap(followUp) }
        XCTAssertTrue(followUp.isHittable)
        XCTAssertLessThanOrEqual(followUp.frame.maxY, keyboard.frame.minY)
        let answering = XCTAttachment(screenshot: app.screenshot())
        answering.name = "Thread composer above the system keyboard"
        answering.lifetime = .keepAlways
        add(answering)
    }

    @MainActor
    func testColdDemoReplyForegroundAndReset() {
        app.launch()
        enterDemo()
        visitPlaces()
        createReply("Native iOS sample reply")
        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(element("mobile-thread-screen").waitForExistence(timeout: 15))
        XCTAssertTrue(element("mobile-mock-banner").exists)
        tap(element("mobile-demo-leave"))
        enterDemo()
        XCTAssertFalse(app.descendants(matching: .any).matching(
            NSPredicate(format: "label CONTAINS %@", "Native iOS sample reply")
        ).firstMatch.exists)
        app.terminate()
        app.launch()
        XCTAssertTrue(element("mobile-entry-demo").waitForExistence(timeout: 15))
        app.terminate()
    }

    @MainActor
    func testDarkPlacesAndMenus() {
        app.launch()
        enterDemo()
        visitPlaces()
        openMenus()
        createReply("Native iOS dark reply")
        app.terminate()
    }

    @MainActor
    func testLargeTextEntryAndReply() {
        app.launch()
        enterDemo()
        visitPlaces()
        createReply("Native iOS large text reply")
        tap(element("mobile-demo-leave"))
        XCTAssertTrue(element("mobile-entry-demo").waitForExistence(timeout: 15))
        app.terminate()
    }

    /// Drives the app through steps a person writes, for looking at a screen by
    /// hand on another Mac. The acceptance run gives none, and skips it.
    @MainActor
    func testDriveByHand() throws {
        let steps = ProcessInfo.processInfo.environment["OCTANT_DRIVE_STEPS"] ?? ""
        try XCTSkipIf(steps.isEmpty, "No steps were given.")
        app.launch()
        for step in steps.components(separatedBy: ";") {
            let parts = step.split(separator: ":", maxSplits: 1).map(String.init)
            let target = parts.count > 1 ? parts[1] : ""
            // By identifier, else by the words VoiceOver says.
            let named = element(target)
            let control = named.exists ? named : app.descendants(matching: .any).matching(
                NSPredicate(format: "label BEGINSWITH %@", target)
            ).firstMatch
            switch parts.first ?? "" {
            case "demo":
                // A cold iPad Simulator can drop the first tap on the entry
                // screen, so a drive by hand asks again before giving up.
                let demo = element("mobile-entry-demo")
                for _ in 0..<3 where !element("mobile-mock-banner").exists {
                    if demo.waitForExistence(timeout: 30) && demo.isHittable { demo.tap() }
                    _ = element("mobile-mock-banner").waitForExistence(timeout: 30)
                }
                XCTAssertTrue(
                    element("mobile-threads").waitForExistence(timeout: 30)
                        || element("mobile-place-columns").waitForExistence(timeout: 5)
                )
            case "tap": _ = control.waitForExistence(timeout: 10); control.tap()
            case "tab": tap(placeTab(target))
            case "press": _ = control.waitForExistence(timeout: 10); control.press(forDuration: 1.2)
            case "left": control.swipeLeft()
            case "drag":
                // A slow drag across most of the row, as a full swipe is made:
                // a flick only opens the row's actions.
                _ = control.waitForExistence(timeout: 10)
                let from = control.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5))
                let to = control.coordinate(withNormalizedOffset: CGVector(dx: 0.08, dy: 0.5))
                from.press(forDuration: 0.05, thenDragTo: to, withVelocity: .slow, thenHoldForDuration: 0.2)
            case "right": control.swipeRight()
            case "up": app.swipeUp()
            case "down": app.swipeDown()
            case "type": app.typeText(target)
            case "wait": Thread.sleep(forTimeInterval: Double(target) ?? 1)
            case "rotate":
                XCUIDevice.shared.orientation =
                    target == "left" ? .landscapeLeft : target == "right" ? .landscapeRight : .portrait
            case "shot":
                // The whole screen: an iPad turned to landscape gave the
                // app's picture in a portrait frame, cutting off its right side.
                let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
                picture.name = target
                picture.lifetime = .keepAlways
                add(picture)
            default: XCTFail("Unknown step \(step)")
            }
        }
    }
}
