# Device workbench

This topic specification owns the iOS Simulator and Android emulator device
panes: pane states, discovery, screen capture, input delivery, keyboard layouts,
when a device action asks, the agent's screen and log inspection, and the managed streaming tools. Architecture owns the device authority rules,
including how `octant_apple` and `octant_android` follow the thread's turn
posture and what **Allow input** grants
([Architecture: device transport and evidence](#device-transport-and-evidence)).

## Device pane

The iOS Simulator dock tab
is a device pane: the Simulator's screen streamed through the
host as it changes, authorized like a screenshot and never stored,
or the latest host-held screenshot evidence when there is no live view — with
honest setup, unavailable, booting, live, interrupted, and stale-after-restart
states; closing the tab does not shut down the destination. The setup,
choose-a-device and desktop setup states of the iOS Simulator, Android
emulator and Desktop panes are one shared card (title and marks in its head,
the checklist or choices in its body, its buttons in its foot) centred in the
pane, with **Check again** a secondary button with the retry glyph, as every
tool's state draws it. A setup checklist's card is centred like every other
tool's state (its mark, title and **Check again** on the pane's centre line);
only the checks keep their start edge so their marks line up. Why: a
start-aligned card was a third empty-state layout among the side panel's tools. Until a device is starting,
running or chosen (while the pane checks or offers the picker) its bar
names the tool and its state alone: Back, Home, Screenshot, Lock and More beside
"Not set up" offered nothing to press. While nothing is set up, and while no
desktop is started, the bar is not drawn at all: the card already says so, and
a full row holding a dot and "Not set up" or "Not started" pushed nothing
useful above it. When Apple
discovery fails, the failure may carry an optional, additive `step` (`xcode`,
`licence`, `runtime`, or `project`) naming the probe that failed — Xcode
selection, `xcodebuild -license check`, Simulator listing, or project listing —
so the setup checklist marks that row and treats earlier rows as passed; a host
that omits it leaves every row unchecked. The tab appears only for a checkout
with an `.xcodeproj` or `.xcworkspace` at its root, and a project added while the
thread is open appears without reloading. Discovery lists and watches only
the checkout's immediate children with `rootOnly=1` on
`/api/code/files/listing` and `/api/code/files/watch`. Readers of the same
checkout share a watch at the same depth. The file explorer keeps its own
recursive watch. The same checkout and file access rules apply to local and
server Projects. When an older host rejects the option with HTTP 400,
Octant retries that read once without the option. Hiding the window or covering the
thread with another page releases the discovery watch. Returning to the
thread refreshes the listing and resumes the watch.

`xcodebuild` has no option for a bare
Swift package, so an `octant_apple` request naming `Package.swift` fails at the
`project` step saying an Xcode project or workspace is needed. A Simulator
created after discovery is found by reading the device list again when a request
names it, and an open pane picks it up too: a host snapshot read re-reads the
device list in the background at most every 15 seconds, and the pane reads the
snapshot every 15 seconds while visible (every 3 seconds while a tool runs), so
a Simulator made elsewhere appears without closing the pane. One that Xcode, a
test run or a shell started or stopped since is read the same way: before a
request is refused because its Simulator is off, or because it is already on,
the device list is read once more. `octant_apple`'s
`projectPath` is relative to the checkout root; an absolute path is accepted when
it lies inside the checkout (it is converted to the relative form) and refused,
saying it is outside the checkout, when it does not. An agent's
`octant_apple` `boot`, `run`, or `open` raises that pane once per request
instead of launching Simulator.app. That request lives only in server memory,
keyed by thread and served only to the same thread and checkout; it is never
journaled and dies with the process.
The host chooses the live view's size, quality and frame rate. Frames are
dropped under pressure, every viewer of a Simulator shares one stream, and
frames are never journaled or put in model context.
A paired browser opens the same pane beside a Code thread, and the phone
opens it as a thread surface, for a device the host's person paired at Full
or at Approve and steer (maintainer request, 2026-11-30). It opens the live
view over its session without a desktop's vouching; the host answers with
frames, or says the Mac needs the Octant desktop app. For a device paired at
Full, what the person does in the pane just runs, as it does in a window
([When a device action asks](#when-a-device-action-asks)). For one at Approve
and steer, and for both under Strict, input just runs in a
Full-access thread or on a live input grant; an action the desktop would
confirm natively, such as Allow input, the device confirms on its own
screen (the page's dialog, the phone's system alert), and the host mints a
one-use approval for that device and that action
([Architecture: Remote clients](remote-client-authority.md#remote-client-authority-and-pairing)).
The fifteen-minute grant that Allow input opens is the person's: allowed from
the desktop, a paired browser or the phone, it holds on their other windows
and devices for that thread and destination, so they are not asked again when
they pick up another device. A device at Approve and steer holds a grant of
its own (maintainer decision, 2026-11-30;
[Architecture: device transport and evidence](#device-transport-and-evidence)).
Apple artifact and restart-receipt reads validate regular-file identity and size
on an open handle before allocation. Reads reject linked files and size changes,
with a 16 MiB artifact limit and 1 MiB receipt limit; existing records are not
rewritten.

## Screen captures

A screenshot's raw capture lands in a host-private directory under the data root
(`<data>/apple-runtime/captures`, created `0700`) that the confinement profile
denies outright to every launch except the one taking the capture — the deny is
emitted after the broad launch-root grants, so a checkout bound to an ancestor
of the directory cannot read another thread's screen either, and only the
capture launch re-allows it through its own write root. A subtree grant is
acceptable here because the directory holds only host-minted, per-attempt UUID
names, re-read with no-follow, single-link, size-bound, and PNG-signature checks
before becoming an artifact. Redirecting the whole Apple temporary directory
instead was measured and reverted: `xcrun` and the Simulator services need the
host's real temporary and cache roots.

## Android

An Android emulator is a separate dock destination and `octant_android` tool,
not an iOS helper feature.
`octant_android` installs only a checkout-relative APK; an absolute path or
one that resolves outside the checkout is refused (`invalid-destination`).
Android commands are one-shot `adb` clients. The shared `adb` server that a
client forks puts itself in its own session, so Octant's group cleanup of a
finished command never reaches it, and Octant never stops a server. Each
client runs with `ADB_MDNS=0`: a server started with mDNS discovery on aborts
within seconds on macOS 27, and every later command then restarts it while the
emulator reconnects as `offline`. An input whose client exits 255 with
neither a client nor a device message lost its server after handing the
command over. It is reported `interrupted` (delivery unknown), not `failed`,
so a retry cannot type the same text twice. With no `ANDROID_HOME` or
`ANDROID_SDK_ROOT`, SDK discovery tries the Android Studio home location and
then the Homebrew `android-commandlinetools` prefixes, taking the first that
has both `adb` and `emulator`.

## When a device action asks

Outside Strict these rules decide whether a tap, a build, an app run, an
address or any other device effect waits for an answer (maintainer request,
2026-12-27). Plan refuses every effect before they are read, and a turn at Full
access runs them all.

- **A person's own click is the decision.** What the person does in a device
  pane, in one of their windows or on a device they paired at Full, runs with
  no Allow input, no confirmation and no card. The host knows a pane's request
  by the route it came in on, never by the `requestedBy` in its body. A device
  held to less (Approve and steer, or one only the hub introduced) keeps
  asking as under Strict, because what it does is not the person's own act.
- **Auto runs the agent's device actions with no card,** builds, installs, app
  runs, addresses and input included. No reviewer reads them: Octant's own
  device tool is not a provider call, so it never reaches the reviewer Auto
  uses. The one
  action Auto still asks for is `uninstall`. It protects a hard line: the
  app's data goes with the app and nothing brings it back.
  A thread set to Auto that has no reviewer runs as Ask first, here as
  everywhere, so its device actions ask.
- **Ask first and Accept edits ask, and one answer can cover the thread.** The
  card carries **Allow for this session** beside the one-call answer, and says
  on the card what it covers: every Simulator and emulator action on this
  thread while it stays at this access level, `uninstall` included. It is
  offered only when the card has room to say so whole.
- **What such an answer is worth.** It is kept in host memory, for one thread
  and at the level it was given at. At another level, in Plan or under Strict
  it counts for nothing, and archiving the thread or restarting the host ends
  it. Given by the person, it covers every turn they or the host start on the
  thread; given by a device held to less, it covers that device's own turns
  alone.
- **A helper follows its parent thread.** It is asked no more than the
  thread's own agent would be, and a person's session answer there covers it.
- **The pane learns it from the host.** The runtime snapshot carries
  `capabilities.actsWithoutAsking` for a reader whose own actions run without
  asking, and only then does the pane drop its Allow input line. The host
  decides every request again, so a pane that is wrong is refused.

Booting, shutting down, recording, turning, folding and restyling a device ask
at no level but Plan's refusal, as before. **Under Strict nothing above
applies:** every action asks as the sections below describe, Auto included,
and no card offers a wider answer. Rationale: an agent testing an app builds,
opens and taps dozens of times, and each is the same decision; a question
before a person's own click asked them to confirm what they had just done.

Where a section below says that an action raises its own confirmation, or that
Allow input covers it or never does, it describes the threads and clients that
still ask.

## Input channel

Tap, typed text,
and hardware-key input ride the same Apple workbench control channel as boot
and screenshot, with XCTest-less host injection behind that channel only,
computer-use-style actor attribution, and the same remote/headless fail-closed
attach gate.

Evidence for each action keeps `requestedBy`, and the pane's Diagnostics
"Recent" list shows it on every line that has one: "Agent" for an agent's
request, "You" for a person's, "Remote device" for a paired device and "Octant"
for the host. Both panes draw the same row, so an agent's swipe is never read as
a person's tap. Evidence is not journaled as separate input events; it lives in
the host's bounded recent-evidence list.

Typed text and secure-field values never enter durable evidence verbatim, only
redacted length or class markers, and a post-input screenshot masks those
regions. A finished input action id returns its recorded evidence without
repeating the effect; one left interrupted or unknown by a restart refuses
with a distinct status.

## Native device helper and typed text

Under the desktop app that injection is the native device helper: a
tap is a point on the captured screen, and every refusal names the helper's own
reason. Typed text is letters, digits, spaces and new lines, and on a US keyboard
its symbols and accents too. It is
sent only when the guest keyboard is a QWERTY software layout with an
Automatic hardware layout in English, Norwegian (`nb`, `nn`, `no`), Danish,
Swedish, Finnish, Dutch, Spanish, or Portuguese
(`apps/desktop/native/device-helper/KeyUsages.swift`). The list was derived
from Apple's QWERTY hardware layouts, where A–Z and the unshifted digit row sit
on US key positions; AZERTY (French), QWERTZ (German), Turkish, and every other
or unreadable layout refuse the whole string rather than type the wrong text.
Symbols move between those layouts, so only a Simulator whose keyboard region is
exactly `en_US` gets the rest of a US keyboard: punctuation with and without
Shift, characters under Option such as æ, ø, å, «, », € and …, and accented
vowels as Option with the accent's key and then the letter. Text with one
character outside that is refused whole. Evidence for a failed typing keeps
only the helper's refusal code, never a message that could quote the text. A
point outside the screen is refused (`point-off-screen`), never clamped.
Without that
helper every input kind is unavailable; Octant does not script Simulator.app
to inject a tap, swipe, typed text, or key. A swipe is a
fourth input kind on the same channel, for the pane and for `octant_apple`
alike, and the live screen is driven directly: a press and release is a tap, a
drag is one swipe sent when it ends, keys typed on the focused screen go to
the device as one text per pause, Home and Lock are buttons, and what a person
does while an action runs is kept and sent in order.

The desktop starts one native helper per Simulator on first use and owns it
while it is in use; the helper never outlives the desktop, and a Mac without
the developer tools gets a refusal instead of a helper. Optional screen
feedback skips a busy helper. If that read times out or is cancelled, the
desktop forgets its reply by ID so a pending input or viewer stays connected.
Other request cancellations and timeouts, idle expiry and desktop shutdown
close stdin and send SIGTERM, then SIGKILL after two seconds if needed.
Shutdown waits up to two more seconds for observed exit and returns an explicit
failure if exit cannot be confirmed. Repeated shutdown shares that completion. A stopping
child stays owned and refuses new requests or replacement until it exits.
Pending requests and viewers settle once when stopping begins; late replies
and frames are ignored. Reply and frame listeners are removed after exit,
while stream error guards remain until channel close to absorb late EPIPE.
The broker closes its HTTP listener even when shutdown fails and preserves
the native completion through the managed-stream adapter. This guarantee is
for native helper children; managed serve-sim process teardown has its own
lifecycle.

## Swipes

A swipe reaches the device as a finger that moves: it goes down at the start,
moves in even steps of about 16 ms along the straight line to the end over the
swipe's duration, and lifts there. The native helper paces the steps itself;
on the managed `serve-sim` stream the desktop sends them through one held
connection to the stream's input socket, because that tool's command line
starts too slowly to send a path one touch at a time. A swipe that starts
within 2% of a screen edge is flagged as an edge touch on that stream, which
is what lets a drag from the bottom go Home or unlock. Only straight
swipes exist. A swipe lasts 50 to 5,000 ms and carries the same
authority, approval, attribution, booted-destination rule and Plan refusal as a
tap. A sent swipe records both ends whether delivered or not; one that never
ran records why.

## Holds and pinches

A **hold** (`long-press`) puts one finger down at a point, keeps it there and
lifts it: 800 ms when nobody says how long, 300 ms to 10 s when they do. The
agent names a point, or a `target` matched as a named tap's is. A **pinch**
puts two fingers down on either side of a point and moves them apart (`scale`
above 1) or together (below 1), from 0.1 to 10, over 400 ms by default. The
fingers lie along the direction with more room around the point and stay on
the screen; a point too near a corner for that change is refused
(`no-room-to-pinch`) rather than pinched elsewhere or by less. Both are input in every respect: they
follow the tap's authority, attribution, booted-destination rule, Plan refusal
and screen feedback, and evidence names the point, the target, how long it was
held and the scale.

Both ride the paths a swipe does. On the managed `serve-sim` stream each touch
goes at its own time through the one held connection, two fingers as its
paired-touch message. Without the stream, or once Device Hub has taken input,
the native helper sends them. A gesture that is cancelled or fails part-way
lifts its fingers where they are, so the device is never left with one down.

In the pane, a press that rests for 500 ms within 10 px is a hold, sent while
the finger is still down so the device answers when a person expects it to; the
release that follows sends nothing. A trackpad pinch over the screen is one
pinch on the device, sent once the fingers have rested for 160 ms, and never
zooms Octant's own page. On the phone a resting finger is a hold in the same
way. The host says it takes them in `capabilities.longPress` and
`capabilities.pinch`; without the flag a long press is a tap and a trackpad
pinch scrolls. The Android pane sends a hold as a swipe that goes nowhere for
800 ms, which is how Android's own input command holds a finger, and sends no
pinch.

## Device Hub input and Repair input

Touch and buttons sent through the managed `serve-sim` stream are reported
delivered only while the Simulator's legacy input services still receive them.
Xcode 27's Device Hub can take those services over: its guest input daemon
starts on demand (the native helper's first connection starts it), raises the
guest notification `com.apple.coredevice.dtuhidd.active` to `1`, and from then
on `serve-sim` exits successfully while the device drops every tap, swipe, and
Home. Before each tap, swipe, button, or finger-down on that stream the desktop
reads the notification; at `1` it sends nothing through `serve-sim` and hands
the input to the native device helper, which speaks to Device Hub's daemon and
proves it answers before sending (a finger that went down that way stays on
it until it lifts). When the helper cannot deliver either, the input is
refused with the reason `input-disconnected` ("Simulator input is
disconnected. Repair input restarts the Simulator's home screen."). When the
guest does not answer the question within 1.5 seconds the input is sent
through `serve-sim` as before. **Repair input** is a fifth input kind,
offered by the device pane only after that refusal: it runs
`serve-sim repair-input` (which restarts the guest's `backboardd`, so the home
screen restarts and running apps close) and drops the stream so the next input
reconnects it. It rides the same Allow input grant as a tap, whoever asks: a live
grant or a one-shot approval covers it, and without either it is refused as
approval-required (maintainer decision, 2026-11-12). It never runs
automatically. `octant_apple` offers it as its `repair-input` operation, which
takes the Simulator's id and goes through the same authority check as the
pane's (maintainer decision, 2026-11-13): Plan refuses it, a turn running at
Full access sends it unasked, and below Full access a live grant covers it
and a thread without one follows
[When a device action asks](#when-a-device-action-asks), refusing it when
nobody can answer. Its usage, behind the tool's `help`, tells the agent to send it only
after an input was refused as `input-disconnected`.

## Open URL

The device pane's More menu offers **Open URL…** only when the host's runtime
snapshot lists `capabilities.openUrl`; a host that predates the flag omits it
and the item is left out, never shown disabled. Unknown capability flags are
ignored rather than refused, so a host can report the next item without
breaking an older pane. Both the Simulator and emulator hosts report it.

The address is a credential-free `http` or `https` URL of at most 2,048
characters, in exactly the form the URL parser writes it back
(`DeviceOpenUrl`). The pane reads a bare host as `https://` and sends the
parsed form. `javascript:`, `file:`, `data:`, `content:`, `intent:`, and app
deep-link schemes are refused at the contract, before authority is resolved.
Requiring the parsed form means the address the confirmation shows is the
address the device receives, byte for byte. Custom app schemes are
deliberately out until a rule says which ones may be opened; universal links
over `https` still reach an app that claims them.

On the Simulator the host runs `xcrun simctl openurl <udid> <url>` with the
address as one argv entry. On the emulator it runs `adb shell am start -a
android.intent.action.VIEW -d <url>`; `adb` joins its argv into one line the
device shell parses again, so the address is passed single-quoted, as typed
text is. `am start` can exit 0 after printing `Error: Activity not started`,
so such a line makes the action `failed`.

Open URL is an effect, not input. A person (`local-user` or
`remote-device` in `requestedBy`) or an agent may ask for it; the host is
refused (maintainer request, 2026-11-12).
Plan refuses it; Full access sends it unasked. Where it asks
([When a device action asks](#when-a-device-action-asks)),
every address raises its own confirmation, which names the whole address and
is bound to it, and Allow input never covers it. Evidence and its log keep only
`open-url completed (<origin>; path and query not recorded)`: the tool's own
output can quote the address, so none of it is kept, for the same reason typed
text is redacted. Both agent tools offer it as `open-url`: the tool sends the
address in the parsed form, so an agent's `https://example.com` reaches the
confirmation and the device as `https://example.com/`, and an address the
contract would refuse is refused in the tool.

## Volume

The More menu offers **Volume up** and **Volume down** (after Lock) only when
the host's runtime snapshot lists `capabilities.volume`; a host that predates
the flag omits it and the items are left out, never shown disabled. Like Lock,
they appear only while input is allowed. The Simulator host reports it only
when the desktop's native device helper is wired in, because every Simulator
hardware key rides that helper; the emulator host always reports it.

Volume is not a new action kind: it is a `key-press` with the key
`volume-up` or `volume-down`, so it is input in every respect. It needs a
person's or agent's input authority exactly as Home and Lock do, Allow input
covers it, Plan refuses it, and evidence keeps the key name like any other
key. On the Simulator the desktop sends it as a hardware button (consumer-page
usages `0xE9` and `0xEA`, the same codes the managed `serve-sim` stream uses)
through the native helper, or through the stream while the legacy input
services still receive. On the emulator it is `serve-avd`'s `volume-up` and
`volume-down` buttons, or `adb shell input keyevent KEYCODE_VOLUME_UP` and
`KEYCODE_VOLUME_DOWN`.

## Rotate

The device pane's More menu offers **Rotate** only when the host's runtime
snapshot lists `capabilities.rotate`; a host that predates the flag omits it
and the item is left out, never shown disabled. Both the Simulator and
emulator hosts report it.

The Android request names the orientation to set, `portrait` or `landscape`
(`DeviceOrientation`), not a turn, so a repeated request is idempotent. The
pane names the one the emulator is not showing: it reads the streamed picture,
and with no picture it asks for `landscape`. The Apple request names none
(`orientation` is optional): the Simulator keeps streaming portrait-sized
frames after it turns, so the picture cannot say which way it sits, and the
desktop reads which way the lit screen faces and turns it
the other way, so every Rotate alternates however the pane was opened. A request that does name one still sets it. There is no
upside-down or reverse-landscape choice.

On the Simulator, `simctl` has no rotate command and Octant does not script
Simulator.app, so the host hands the request to the desktop's device broker
like input, and the desktop runs `serve-sim rotate` against the managed
stream, starting it when needed (`landscape` is `landscape_left`). Without the
desktop app the action is `unavailable`; without the managed `serve-sim` tool
(dev builds do not vendor it) the desktop refuses with `rotate-unavailable`
and the pane says the device tool is not installed. On
the emulator the host turns auto-rotate off and sets the rotation through adb
(`settings put system accelerometer_rotation 0`, then `user_rotation` to `0`
for portrait or `1` for landscape), so the sensor cannot undo it.

**The Simulator's picture follows the turn.** serve-sim keeps sending
portrait-sized frames, and takes touches in the portrait frame's own space,
after the Simulator turns (measured on serve-sim 0.1.46 and 0.1.48: in
landscape the content sits sideways in the frame, and a touch at frame
fraction `(x, y)` lands at `x` of the way down the landscape screen and `y`
from its right edge). The desktop's answer to a Rotate carries the orientation
it left the Simulator in, the host keeps it per Simulator until shutdown, and
the runtime snapshot lists it as `orientations`; a Simulator not listed is
taken to sit in portrait. When that says `landscape` and the frames are
portrait-sized, the pane draws each frame a quarter turn clockwise (`landscape`
is `landscape_left`), so the picture, its bezel and the side keys sit the way
the device does, and a pointer or touch on it is turned back a quarter
counter-clockwise into the frame's pixel space before it is sent. Frames that
arrive already wide are drawn as they are. The host learns the orientation when
it rotates and once when a Simulator's stream starts: the desktop reads the lit
screen's direction (the same read Rotate uses, never one per frame), names
it in the watch response, the host records it like a rotate does, and the
stream's own response carries it to the pane (the snapshot is not polled while
no action runs), so a
Simulator already in landscape when the pane opens, or turned from outside
Octant, is drawn upright. The orientation follows the foreground app, not the last
Rotate: after a rotate the Home screen stays portrait while apps turn, so the
host re-reads the lit screen's direction (the same read, asked of the
desktop as a `read-orientation` input that changes nothing) and records it like
a rotate does. It reads shortly after a Home or app-switch key press or a tap
(which may bring another app forward), and on a slow interval (every 5 seconds
at most) while a live view is open. No Simulator is read more than once every 2
seconds, and never per frame; the pane picks the change up with its next
snapshot. The Android emulator streams rotated frames and needs none of this.

**The direction comes from the Simulator's display adapter.** The native helper
reads it there in a few milliseconds and knows all four ways. Where the adapter
does not say, a screenshot's shape does: a capture in the host-private directory,
deleted at once, also when the read is given up on, with a wide one read as
`landscape_left`.

**An agent's point is on the screen as it is shown.** Its captures and
`describe-ui` come upright, so in landscape they are wider than they are high,
while the device takes a touch in the space it was built in. A point an agent
names, and the centre of an element found for a tap, is therefore marked
`upright` on its way to the desktop, checked against the turned size, and turned
into the device's space there. A pinch and a swipe are turned with all their
points. The direction is read for every such action, because another app or a turn
from anywhere changes it. When it cannot be read, nothing is sent. A
person's point on the live picture is already in the device's space and carries
no mark. So every point Octant hands to `serve-sim` is a device point, and its
one-shot commands are told so, since they otherwise turn a point themselves.

Rotate is an effect, not input. A person (`local-user` or
`remote-device` in `requestedBy`) or an agent may ask for it; the host is
refused (maintainer request, 2026-11-12). Plan refuses it; Full access sends it unasked; where it asks,
each Rotate raises its own confirmation, and Allow input never covers
it. Evidence and its log record `rotate to <orientation> completed` (`rotate completed` when the host chose) and
nothing from the device. Both agent tools offer it as `rotate`; the emulator
needs an `orientation`, and a Simulator without one turns the other way.

## Fold

A Simulator with a hinge has two screens: below 90 degrees its outer screen is
lit, and from 90 to 180 its inner one. The host tells one by its device type
(`com.apple.CoreSimulator.SimDeviceType.iPhone-Duo` and its variants) in the
device list, never by its name, which anyone may change, and lists its
identifier in `capabilities.foldable`. Only then does the pane's More menu
offer **Fold shut** (0 degrees), **Fold half open** (130) and **Open flat**
(180), and `octant_apple` takes `fold` with `degrees` from 0 to 180. A fold
asked of any other Simulator is refused `no-hinge` before the desktop is
reached.

The desktop runs `serve-sim fold` against the managed stream, starting it when
needed, then reads the stream's own report of the hinge until it is within a
degree of the angle asked for, and answers with the angle it read. When no
reading made after the fold says so within 2.5 s, the action is refused
`fold-unconfirmed` and names where the hinge stands, so evidence never records a
fold that did not happen. An angle read earlier confirms nothing. Without the
managed tool it is refused `fold-unavailable`. Fold is an effect like Rotate:
it names who asked, Plan refuses it, the host never starts one on its own, and
outside Strict it asks at no level.

**Every screen size is read again after a fold.** A tap is measured by the
size of the lit screen, and the two differ in size and proportion. The desktop
forgets the size it knew when a fold is sent, and never keeps the size of a
Simulator that may fold, since a person can fold it from Simulator.app too.
The pane, a paired browser's page and the phone compare each frame with the
first one of the view: a frame of another screen's proportions ends the view,
and it is asked for again 300 ms later with the new size. The same screen
turned is not another screen. A new stream on such a Simulator starts on the
outer screen whichever is lit, and names the hinge and then the inner one within
half a second, so the desktop uses it only when the two agree, or after 3 s. A
screenshot and a recording read the hinge first
and name the lit display to `simctl`, which refuses to choose between two;
`describe-ui` measures its elements against the lit one, turned as it is shown and
at the scale the Simulator states for it. A hinge that cannot be
read within 3 s leaves both at the outer screen, which is lit when the device
boots. A recording stays with the screen that was lit as it started.
A touch names its screen too. The guest drops one on the dark screen and
reports nothing, and the native helper cannot tell which is lit, so the desktop
gives it the lit screen's size and the helper finds that screen's own number. A
size the Simulator does not list is refused rather than tapped.

**The two screens sit a quarter turn apart** (measured on an iPhone Duo, iOS
27.2): while the device stands upright its outer screen is tall and its inner one
is wide. Rotate therefore asks for the way the lit screen should look, not for a
direction of the device: on the inner screen `landscape` is the device's
`portrait`, and `portrait` is its `landscape_right`. A device that was turned can
light the other screen upside down when it folds. After a fold the desktop stands
such a screen the right way up and keeps its shape, because a pane draws only
those two ways. One folded by hand in Simulator.app is not turned.

Rotate and Fold answer when the lit screen is drawn the new way and has come to
rest, because a point named before that is measured on a screen still turning. An
app that stays one way up never turns, so the wait ends after 1.5 s.

## Apps and settings

`octant_apple` manages an app on a booted Simulator, and the Simulator's own
settings, through `xcrun simctl`, with every value as one argv entry:

- `install` takes `appPath`, a built `.app` inside the checkout. A path or a
  link that leads outside it is refused `app-not-found`. `launch`, `terminate` and
  `uninstall` take a `bundleIdentifier`; `launch` also shows the pane.
- `list-apps` is a read at every level. It returns up to 300 bundle identifiers
  and names, the installed apps before those that are part of iOS, and says
  when it cut the list.
- `push` delivers a notification from a JSON `payload` of at most 4,096 bytes
  with an `aps` dictionary. The payload is written to the private capture
  directory for that one launch and removed afterwards.
- `set-permission` grants, revokes or resets one of the permissions
  `simctl privacy` knows. `set-appearance` sets light or dark, the text size,
  or both. `set-location` sets a place, or clears the override when it names
  none.

They are effects a person or an agent may ask for and the host never starts on
its own; Plan refuses them. `set-appearance` counts with Rotate and Fold, and
the rest follow [When a device action asks](#when-a-device-action-asks). A card
names the app, the permission, the place or the notification's text. Evidence
names the app and what changed, but never a payload or a place, and a failed
`push` or `set-location` keeps none of the tool's own words, which can quote
them. A paired device is not sent the newer action kinds in the snapshot's
lists, because an app released before them refuses a snapshot that names one.
The pane has no controls for these actions, and `octant_android` keeps to its
own `install` and `launch`.

## Record screen

The More menu offers **Record screen** only when the host's runtime snapshot
lists `capabilities.recordScreen`; a host that predates the flag omits it and
the item is left out, never shown disabled. While the snapshot's `recordings`
lists this device the same item reads **Stop recording**. Both the Simulator
and emulator hosts report it; the Simulator host does not wait on the desktop's
device helper, because `simctl` alone records.

Recording is two actions, `start-recording` and `stop-recording`. Starting
launches the recorder and returns once it is running; the recorder outlives
the action, and the host holds it until a stop, the time limit
(`DEVICE_RECORDING_LIMIT_SECONDS`, 60 seconds), the device shutting down, or
the host closing. On the Simulator the recorder is `xcrun simctl io <udid>
recordVideo --codec=h264 --force <file>`, writing into the same host-private
`0700` capture directory a screenshot uses, with that directory granted to
this launch alone. Stopping sends the recorder SIGINT and waits for it to exit, because `simctl` writes the file only then (SIGTERM leaves it empty and the device refusing any new recorder); only after a bounded wait does it escalate to SIGTERM and SIGKILL, and a recorder that cannot be confirmed gone reports `failed`. On the emulator it is `adb shell screenrecord` with a time
limit and a 1.5 Mbit/s bit rate, so a full-length recording stays under the
artifact store's 16 MiB bound; stopping sends it SIGINT (`pkill -2`) so the
device finishes the file, then reads it with `exec-out cat` and deletes the
device copy. A recorder that ends within the first moments never started and
reports `failed`.

Stopping stores the video as a `recording` evidence artifact beside the log,
under the same rules as a screenshot: the same artifact store and size bound,
a file that is not an ordinary single-link media file, empty, or too large is
refused as `failed` with a reason, and the raw file is removed whatever the
outcome. A recording left by a host that stopped is swept with stale captures.

Authority follows Open URL: a person (`local-user` or `remote-device`) or an
agent may ask for either action, the host is refused, and the contract
requires `requestedBy` (maintainer request, 2026-11-12). Both agent tools
offer them as `start-recording` and `stop-recording`. Starting is an
effect: Plan refuses it, Full access starts it unasked, and where it asks the
thread confirms it ("Record this Simulator's screen?"); Allow input never
covers it. Stopping ends what was already approved or started unasked, so it
never asks again. Serving a saved recording back to the pane is not specified yet; the
pane reports a stopped recording as saved evidence only.

## Agent device ownership

One Code thread at a time may use a particular Simulator or emulator through
Octant's agent tools. This rule applies outside Strict too. Two workflows
acting on one screen could type into each other's apps, read the wrong
evidence or shut down a device during a test. The host keys claims by
Simulator ID or Android virtual device name, separately for each platform.
`status` and `discover` stay available to everyone and never reserve a
device. An operation without a device, such as a generic build, needs no
claim. A destination-specific read, opening a running device, input and
lifecycle actions all require the claim.

The host checks the resolved destination before asking for approval and
reserves it after approval, before opening a pane or running the action.
Waiting for an answer holds nothing. Another thread gets `device-in-use`
with the holding thread's ID and, within the same Project, its title.
Overlapping calls on the same claim get `device-busy`. Choosing a device
never skips an occupied one to make an ambiguous choice appear unique.
The claim grants no permissions. All existing access, approval and checkout
checks still apply.

A successful operation keeps the claim for ten idle minutes. An action
in flight keeps its place through completion. A refusal or failed first
operation leaves no claim, and a failed retry does not renew one. Shutdown,
a device disappearing or being found off, thread completion, archival,
deletion, loss of the Project or checkout binding, and host exit release
ownership. An incomplete device list or an unidentified offline emulator
cannot prove a shutdown. Claims live in host memory. Expiring a claim never
shuts down a device.

A person can still use the pane from this computer or a paired device.
After their input, rotation or Open URL, each agent must get a new
`describe-ui` listing or screenshot before its next tap, swipe, key, text or
Repair input. A stale call gets `device-observation-stale` with instructions
to look again. No hand-back step is required. A read already under way when
the person acted, a missing result, logs, live frames and automatic input
feedback cannot clear the requirement. A call crossed by person input
carries a note. Input already delivered stays delivered. This rule covers
actions Octant observes through the workbench.

An attended Code child shares its parent's claim and takes its turn on the
device. Its checkout, evidence, approvals, observations and input authority
remain its own. Ending a child releases only its share. Cleanup can shut
down a device the child booted while it still owns that boot. When another
run successfully uses it or a person interacts with it, the child gives up
that cleanup and the host retires its restart record. A cleanup probe
excludes new agent use and checks again before shutdown. The device tools
remain unavailable to Bots.

## Agent destination and input feedback

When an agent omits `simulatorId` or `emulatorId` for a device operation,
the host uses the sole booted destination in the thread's snapshot (on Apple,
the requested platform, iOS by default). With several running it returns their
names, IDs and states. With none running it lists known choices and their
states, excluding unavailable devices. It shows at most 20 choices and marks
a longer list truncated. Boot always needs an explicit ID and offers stopped
devices. An omitted ID never starts a device. Simulator tests require an
explicit ID because the test runner can boot its destination. A build without
a destination and a macOS test need no Simulator. Selection happens before
approval. An inferred run checks that the same Simulator is still the sole
running choice after approval and again on the host's live device list before
building. A live check ends input grants for Simulators it finds outside the
booted state. An inferred run skips all boot commands. A change never
redirects the approved request.

For an agent's tap, hold, swipe, pinch, typed text, hardware key or Repair input, the host
reads the screen before delivery, reusing the fresh lookup for a named tap.
After successful delivery it waits 300 ms for the screen to settle and reads
it once more. The two optional reads have a four-second budget each. They use
the same destination and the same compact text as `describe-ui`. A slow
Android dump cleanup can finish after that budget expires. Immediately
before injection, including after a named lookup or stream attachment, the
host rechecks thread identity, access posture, any required input grant and
cancellation. Only the tool result carries this extra `screen` field. These
reads create no separate actions, evidence, log artifacts or screenshots.
A pane interaction incurs no extra read, and replaying an action reads nothing
and injects nothing.

- `changes` lists removed lines with `-` and added lines with `+`, counting
  duplicates. `unchanged` means the two complete listings agree.
- `full` gives the current listing when more than half its lines are new or
  more than half the old lines disappeared. It also applies if the first read
  failed, only the order changed, either listing was truncated or the diff
  would exceed 300 lines or 32 KiB. The current listing keeps its own
  `truncated` flag.
- `unavailable` means there is no fresh observation to return. Delivery
  still succeeded. Inspect again with `describe-ui` if needed. Never repeat
  the input on account of a missing observation.

Secure fields stay redacted. Both listings for typed input hide all display
text because a platform can transform or clip an echo. Element IDs, roles,
states and coordinates remain visible. A failed lookup for a named tap
still stops the tap before delivery.

## Screen and log inspection

An agent reads a device as text as well as a picture. Every read below is a
read under every posture, Plan included, and needs a booted destination. The
text comes back in the tool result and is kept as the action's log artifact,
owned by the thread and checkout like a screenshot; the evidence itself keeps
only a one-line note and a `truncated` flag, so durable evidence never holds
screen text or log lines.

**Describe UI (Android).** `octant_android` `describe-ui` runs
`uiautomator dump` into `/data/local/tmp/octant-ui-<actionId>.xml` (one file per
explicit action), reads it back with `exec-out cat`, and removes it with
`rm -f` whatever happened to the read. Each optional feedback read uses
a fresh UUID in place of the action ID so a late dump cannot replace the next.
uiautomator waits for the screen to settle and gives up with "could not get
idle state" while an animation or a busy app keeps changing it; that is
reported as `failed` with `ui-not-idle` and the advice to try again, since it
passes on its own. The dump becomes a flat list in document order: an element is
kept when some part of it lies inside the screen (the extent of the dump's
top-level windows) and it carries text, a content description or a click.
An edit field with an ID is kept too. The listing omits containers with only
an ID, and drops text and content descriptions from password nodes. Each
line gives the class, `text`, `desc`, `id` without the `package:id/` prefix,
`center`, `clickable` and `disabled` where applicable. Only the centre of the
visible part is shown, in the current rotation's tap pixels. The list
stops at 300 elements or 32 KiB, a label is cut at 256 characters in the
listing, and a cut list is marked `truncated`.

**Tap by element (Android).** A `tap` takes either a point or a `target`,
never both. A target is matched exactly against the elements of a fresh dump:
first resource-id, then content-desc, then text, and the first of those any
element carries decides. A short ID matches every package with that ID, so
a collision is ambiguous. A full resource-id still selects its own package.
A partial dump is refused because it could hide a duplicate. Matching
includes IDs hidden from the listing. One match taps that element's centre through the
ordinary tap path (serve-avd when attached, `adb shell input tap` otherwise),
under the same approval and Allow input grant as any tap. No match is refused
`target-not-found` and several `target-ambiguous`, each naming the count, and
nothing is tapped. The evidence note names the target and the point it landed on.

**Logs (Android).** `logs` takes a `packageName`, an optional `sinceSeconds`
(1 to 600), and an optional `includeCrashes`. It finds the app's process with
`adb shell pidof -s <package>` and reads `adb logcat -d -v threadtime` with
`--pid=<pid>`, the newest 500 lines (`-t 500`), or with `sinceSeconds` the lines
since that many seconds before the emulator's own clock (`adb shell date +%s`,
since the device's clock need not match the host's). `includeCrashes` adds the
crash buffer, `adb logcat -d -b crash -v threadtime -t 200`, which also answers
for an app that is no longer running; without it, an app with no process is
refused `app-not-running`.

**Logs (iOS Simulator).** `octant_apple` `logs` takes a `bundleIdentifier`,
`sinceSeconds`, and `includeCrashes` the same way. The unified log's `process`
is the executable's name, not the bundle identifier, so the host first reads
`CFBundleExecutable` from `xcrun simctl appinfo <udid> <bundleId>` and then runs
`simctl spawn <udid> log show --style compact --last <minutes>m` with the
predicate `process == "<executable>" OR subsystem == "<bundleId>"`; an app whose
executable cannot be read is matched by subsystem alone, and the note says so.
The window is five minutes by default, `sinceSeconds` rounded up to whole
minutes otherwise. Checkout and artifact paths in the output are replaced with
`[PROJECT]` and `[ARTIFACT]`. `includeCrashes` adds the app's newest three
crash reports: the server reads `~/Library/Logs/DiagnosticReports/*.ips`
itself, giving no confined launch that folder. It looks at the 200 newest
files by modification time, opens each without following a link and refuses
anything that is not a regular file or is over 16 MiB, and keeps a report only
when the JSON header on its first line names the app's `bundleID`; each kept
report is its first 8 KiB.

**Bounds.** A log is cut from its newest end: 500 lines or 32 KiB, with each
line cut at 2,048 characters. With crashes asked for, the app's log keeps 250
lines or 16 KiB, and the Android crash buffer 200 lines or 16 KiB; any cut marks
the result `truncated`.

**Describe UI (iOS Simulator).** `octant_apple` `describe-ui` asks the desktop's
native device helper for the booted Simulator's live accessibility tree through
macOS's `AccessibilityPlatformTranslation` framework (`AXPTranslator`) and
CoreSimulator's `SimDevice.sendAccessibilityRequestAsync` channel. Both private
frameworks are loaded dynamically with `dlopen` so a Mac without them fails
closed with `accessibility-unavailable` rather than failing to start; requests
travel over CoreSimulator's per-device channel without Simulator.app open or
macOS Accessibility permission. Frames are converted from iOS points into live
Simulator screen pixels using the device's backing scale, clipped to the screen,
and filtered to on-screen elements that carry an accessibility identifier,
label, title, value, or interactive role (excluding the root `AXApplication`
container and omitting secure text-field values). The host omits containers
with only an ID from the listing while retaining their identifiers for match
counts. Unlabelled interactive controls remain. Each line gives the role,
`id`, `label`, `title`, `value`, `center` in tap pixels and `disabled` when
disabled. Frames stay internal. The listing stops at 300 elements or 32 KiB with each
field cut at 256 characters, and any cut marks the result `truncated`. Without
the desktop's native device helper, `describe-ui` fails closed as `unavailable`.

**Tap by element (iOS Simulator).** `octant_apple` `tap` takes either a point
`(x, y)` or a `target`, never both. A target is matched exactly against a fresh
`describe-ui` read in priority order: `identifier`, then `label`, then `title`,
then `value`, and the first tier any element matches decides. One match taps
that element's pixel centre through the existing Simulator tap path, under the
same approval and Allow input grant as any tap. No match is refused `target-not-found`, several `target-ambiguous` (each naming
the match count), and a truncated accessibility hierarchy `target-truncated`,
and nothing is tapped. The evidence note names the target and the point it
landed on.

## Managed device tools

The iOS Simulator and Android emulator panes ride
upstream streaming tools (`serve-sim`, `serve-avd`) that Octant vendors like
the Computer-use driver: each release is a pinned npm tarball the packager
verifies against the registry's published `dist.integrity` (sha512) and lands
in `Resources/managed-tools/<tool>` with its license. **Repair input** needs
`serve-sim` 0.1.47 or later. The macOS app includes the launcher and the
separate CLI module it loads. A release build re-signs
every Mach-O file found there with Octant's Developer ID, hardened runtime, and a
secure timestamp, and none of Octant's entitlements, before sealing the app,
because notarization rejects the upstream ad-hoc signatures. Camera passthrough
from the bundled helper is unsupported in a packaged app: it would need a camera
entitlement and a camera usage description, and Octant declares neither, so the
app never asks for the camera. Electron main owns the
per-tool instances; packaged macOS tools launch under the separately identified
bundled `Octant Runtime.app` in Node mode, never a system Node or trusted desktop
main. Its version matches the desktop's Electron version. See the
[fixed-entry boundary](nightly-app.md#fixed-packaged-entry). The desktop wraps
the pinned tool and its staged smoke in a device-scoped native sandbox:
Seatbelt on macOS and rootless Bubblewrap on Linux. No supported sandbox means
no npm-tool launch; the pane retains its existing native capture/input fallback.
The tool reads its runtime and package tree, system binaries/frameworks and the
selected SDK. It may read and write its own device service state
(`~/Library/Developer/CoreSimulator` for Simulator, the Android user directory
for adb authentication) and a private transient state directory. The Android
profile also reads the exact `~/.emulator_console_auth_token` file, which
`adb emu` needs to identify a running emulator; the emulator keeps ownership of
writing it. It receives no
Project, provider-account, login-Keychain or whole-home grant. SDK/runtime paths
that resolve to the home or its ancestors are refused. The service passes the
selected Android SDK before preparing the profile, and sets the process's cwd
and temporary directory to its private state; helper commands reuse that same
state for the lifetime of the desktop service. Cleanup removes it after the
tracked tools exit. A live stream retains its state until its owner stops it.
On macOS the tool gets the person's search path without the folders the profile
refuses: a lookup that reaches one through a link stops there with "not
permitted", so a linked `~/.bun` in the path kept the tool from finding `xcrun`.
The Simulator profile also admits the IOSurface client, because a Simulator hands
its screen over as one, and `serve-sim` stops at the first picture without it.
Each stream gets a loopback port that was free when it started. On the tool's
own default port, any other program that held it kept every picture away.
A tool that starts a worker of its own is stopped with it: it runs in a process
group, and the group is signalled when the tool ends, when the stream is dropped
and when Octant quits. A stream whose reader is cancelled ends quietly.
Octant sets `SERVE_SIM_CONTROL=0` for every Simulator tool launch, including
the staged `--help` check. Short commands then run in their own sandbox
without starting or reusing a background pool that could outlive Octant.

On macOS the profile admits CoreSimulator's named services and runtime mount;
the OS still applies the runtime's privacy (TCC) identity. The Simulator profile
also reads what `xcrun` needs to find `simctl`: Xcode's licence record
(`/Library/Preferences/com.apple.dt.Xcode.plist`), the name of `/Library`
without its contents, and the person's `xcrun_db` cache. None is writable; a
writable cache could name the program the person's own `xcrun` runs next. It may
ask whether a process exists (signal 0), which each input command does to find
its stream, and may signal only its own children. Networking permits
only loopback listeners and connections, for the stream, input and shared adb
server. On Linux the capsule has its own user, PID, IPC and UTS namespaces,
drops all capabilities, mounts the named system/SDK/package roots read-only and
only device/private state writable. Android SDK and device-state environment
paths name those canonical mounted locations, so a selected SDK symlink stays
usable without granting its parent folder. On both platforms the Android grant
follows `~/.android/avd` and `ANDROID_AVD_HOME` to the folder they link to. It shares the host network so the existing
adb server and browser can reach it; Bubblewrap does not enforce macOS's
loopback-only egress. A confined tool still controls the permitted device
services: confinement does not make the guest's content trusted or approve
device input. Native device launch, display, input, capture and authentication
remain platform-specific acceptance checks; synthetic OS refusal checks alone
do not establish their compatibility.

Each
launch receives only an allowlisted environment (`PATH`, `HOME`, user and
locale variables, `TMPDIR`, `DEVELOPER_DIR`, and the Android SDK and `adb`
variables), never provider keys, tokens, broker credentials, or other `OCTANT_*`
values. The same updater state machine as the driver checks
`registry.npmjs.org` daily only when the person turns automatic updates on in
Settings › Computer use › Tool updates; it is off by default, a saved choice is kept, and a
manual check or Update still works. A newer release stages with its dependency closure resolved
in-app (no npm or Bun is available inside the packaged app), each package
integrity-verified, and activates only while idle and after its entrypoint
survives a smoke launch. A staged tree that cannot start keeps the previous
release. On startup a newer bundled tool takes precedence over a previously
installed update. A valid installed copy remains active if the bundle has
the same or an older version, or no executable. Turning automatic updates off
withdraws a release the daily check staged. A manual update still installs.
Extraction accepts only allowlisted tar entries (no absolute path, no
`..`, no `:`) and never runs an upstream installer or lifecycle script. The
in-app resolver handles only `^`, `~`, and exact ranges. For example,
`serve-sim` requests `inspect-webkit` at `^0.0.5`, which allows only
`0.0.5`. The resolver nests a conflicting
version under its owner and stops at 64 packages. An upstream release that
needs anything else fails honestly and keeps the previous version. Settings
shows each tool's channel, version, and update state.
Verification is the registry's package-level integrity hash — npm publishes
no per-package signature — so the design pins URL plus hash and reports
honestly when they disagree. OpenCode is a descriptor on this same channel,
not a second updater. Version checks use the `@opencode/cli` registry
package; the staged bytes are the host's platform package at that version.
Its wrapper lifecycle script is never run. The CLI reference version in the
release list does not count as an installed copy. Update stages the platform
binary into the managed location on demand.
Settings › Providers & Models shows the installed and available versions, an Update
action, and the reason when a check or activation fails. A release that fails
verification or does not start keeps the previous managed copy. Update never
replaces a binary outside that managed location. Choosing Octant's copy
switches the provider's configured path to the managed executable; it does
not overwrite an OpenCode the person installed elsewhere. The switch waits for
the person's agreement: a checkbox in the row unlocks the button, which is
named for the provider it changes.

## Streaming attach and fallbacks

The Simulator pane attaches `serve-sim` for an already booted Simulator and
keeps the desktop device helper when that stream is missing or produces no
frame. When `serve-sim` does not start for a Simulator, taps, swipes and buttons
go straight to the device helper for the next minute instead of each waiting for
another start. Opening the pane, Rotate and a finished Repair input try the
stream again at once. The Android pane attaches `serve-avd` for an already booted
`emulator-<port>` serial and keeps `adb` screencap and `adb shell input`
otherwise. Boot still uses the emulator binary. The tools run in Electron
main. The server reaches Android streaming through a loopback broker
(`OCTANT_SERVE_AVD_BROKER_URL`, `OCTANT_SERVE_AVD_BROKER_TOKEN`) the same way
it reaches the Simulator device helper. Each attach request carries the SDK
root the server discovered. The broker accepts only an absolute root that,
once normalized, holds `platform-tools/adb`, and runs `serve-avd` with that root as
`ANDROID_HOME` and with `ADB_MDNS=0`, so the tool uses the server's `adb` and
any shared `adb` server it starts stays up. `serve-avd` prints its ready state
as indented JSON over several lines, and the broker reads the whole object. Its
`stream.mjpeg` carries JPEG parts, or PNG parts when the emulator image cannot
encode `screencap -j`; the server cuts parts by `Content-Length` and passes
either image type to the pane.
The broker waits up to 30 s for `serve-avd` to print its ready state, because
the bundled tool needed 5 to 17 s to attach on a Mac under heavy load; a launch
still starting when a request ends keeps going and the next request joins it.
The server then allows 20 s for the stream's response and for its first
picture. A stream that still misses those limits leaves the pane on snapshots
with the reason `timed-out` or `no-frames`, and the pane asks for the stream
again after 4 s and after a further 8 s, keeping the last snapshot on screen,
and stops after that. A person sees "Live stream" without reloading when the
tool only needed more time.
When the tool is missing, exits, or does not attach in time, the broker
answers with that reason. Every Android screen stream names its transport in
`x-octant-android-transport`: `stream`, or `screencap` with the reason the
stream is not used (no desktop, not an emulator, tool missing, tool exited,
timed out, desktop unreachable, or no frames). The pane shows it as a quiet
"Live stream" or "Snapshots, live stream unavailable: …" line, and an input
sent through `serve-avd` says so in its evidence. An agent must not launch
Simulator.app, `serve-sim`, or `serve-avd`.

### Boot from the Android pane

Snapshot boot is a setting, off by default (maintainer request, 2026-11-12):
**Android snapshot boot** in Settings > Computer use > Devices, stored as
`androidEmulatorSnapshotBoot` in the journaled Code settings and read at each
boot, so a change needs no restart. With it off,
Octant starts the emulator as `emulator -avd <name> -no-window -no-audio
-no-snapshot`: every boot is cold, and the emulator neither loads nor saves a
quickboot snapshot. A snapshot written at power-off loaded "successfully" on the
next boot and then left `adb` showing the emulator offline for minutes, so the
boot timed out; a cold boot reached the first frame in about a minute, and the
saved state is not worth that risk by default. With the setting on, Octant
leaves `-no-snapshot` out and the emulator loads and saves its quickboot
snapshot. The rule covers emulators Octant launches;
one the person starts themselves keeps its own snapshot behavior.

The emulator runs as the leader of its own process group, because the launcher
starts the emulator proper as a child. A boot that does not come online in time,
or is cancelled, ends that group (a polite stop, then a kill after 5 s, each
bounded) and nothing else. The group id is the process's pid, which the system
may reuse once the process is gone, so nothing is signalled after the process
Octant started has exited. Its evidence says `cleanup: "complete"` only when no
running member is left (a member that exited but was never reaped does not
count); if the group will not stop, or cannot be proven gone, the outcome is
`interrupted` with `cleanup: "uncertain"`.

### Shut down from the Android pane

Shut down asks like Boot, where it asks: the pane raises the in-app
approval card for the whole request and, until the person answers, says on one
line that it is waiting for that approval, so a pane that is only waiting never
looks stuck. A declined or lapsed card runs nothing and says so; an approved one
sends the power-off through `adb` and the server records evidence for it,
including `timed-out` or `failed` when the emulator does not power off. No
native dialog is involved.

`reboot -p` returns once the power-off is accepted, and the emulator keeps
running while it saves its state: 10 s to about 80 s after, measured. Adb is no
witness of that wait: it lists the emulator as a device, then drops it for about
5 s while its transport restarts, then lists it as `offline` for the rest of the
save. Accepting is not stopping. From the moment the action starts the host
reports the emulator as `shutting-down` and the pane says "Shutting down" instead
of "No device running" or a live view; the pane applies that at once for a
shutdown it started rather than waiting for the next poll. The action ends only
when the serial has stayed off adb for 15 s, within a wait of up to 180 s polled
every second, and only then records `succeeded` and reports the emulator as shut
down. An emulator still listed or flapping at the end of the wait returns to
running with a `timed-out` outcome. Until the action ends, discovery keeps the
emulator as `shutting-down` whatever adb says, so a refresh cannot bring it back
as running or call it shut down. A `shutting-down` emulator is not streamed: the
host refuses a screen watch for it and the pane does not attach or reconnect the
live view, so "Live view lost" does not appear between "Shutting down" and "No
device running". A shutdown an agent (or another window) starts reaches a pane
the same way: while any emulator is not shut down the pane keeps reading the
host's runtime state every 3 s (only while visible), and it stops reading once
none runs.

`serve-avd` is keyed by serial and does not exit when its emulator does. When the
host records an emulator as stopped, by a shutdown or because discovery no longer
finds its serial on adb, it asks the desktop broker to release that serial (the
same loopback request with `release: true`), which stops the tool and drops its
session. The next emulator to take the serial then gets a fresh tool, and none
outlives its emulator.

## Accepted input limits

These limits are accepted, not pending work. They follow from the input channel
recording one request and one evidence record per input, from the host running
one device action at a time, and from what the native helper can send. Each
statement below is what the code shows today.
Anything the code does not settle is marked not verified.

**What works on the iOS Simulator's live screen.** A press and release less
than 10 px apart is a tap at the point where the press began, and one that rests for
500 ms is a hold ([Holds and pinches](#holds-and-pinches)). A longer drag is
one straight swipe, sent when the finger lifts, replayed over the drag's
duration and clamped to 80 ms through 2 s. Keys typed while the screen has
focus are sent as one text after a 350 ms pause. Return, Delete, Escape, and
the arrow keys are hardware keys, and Space types a space. Command and Control
shortcuts, and Tab, stay with the app. Home, Lock, and (where the host reports
them) Volume up and down are buttons.

**Typed text has two routes on the Simulator.** Text the guest keyboard has keys
for is typed as key positions by the native helper: ASCII letters, digits, spaces
and new lines on every layout listed under
[Native device helper and typed text](#native-device-helper-and-typed-text), and
on a US keyboard its punctuation, æ, ø, å and accented vowels as well. A field
with smart punctuation curls a typed quote, as it does under a person's fingers.
A keyboard the helper cannot read or does not accept takes the second route
rather than being typed wrong.

Any other text, such as an emoji, another script, or punctuation on a keyboard
that is not a US one, is pasted whole. Keys come first because iOS asks a person
before it lets an app read text from another device. On iOS 27.2 a Simulator with
no window dropped that paste and showed no question. The desktop puts the text on
that Simulator's own
pasteboard with `xcrun simctl pbcopy`, the text on the command's input and never
in its arguments, reads the pasteboard back, and sends Command-V only when it
holds exactly that text (one trailing new line aside). When it does not, the same
is tried once with `xcrun devicectl device pasteboard`; after that the text is
refused `paste-failed` and nothing is typed. `simctl` comes first because it
answers in well under a second, while `devicectl` waits on a service that was
seen never to start. On Xcode 27.0 `simctl pbcopy` exited 0 and set nothing;
reading the pasteboard back is what tells
the two apart. No host can see whether a field took the paste, so the action
says that it pasted, that the text is still on the Simulator's pasteboard, that
iOS may have dropped it, and to check the screen, and the agent's screen feedback shows what changed. The
text is in neither the evidence nor a log. Characters typed on the focused
screen go to the device as typed text, so an Option-modified key arrives as the
character it produces; only Command and Control shortcuts are kept by the app.

**A pinch is the only two-finger gesture.** It is sent as one, with its centre and
scale; rotating with two fingers, two-finger drags and three fingers are
non-goals. The pane acts only on the primary pointer: a second finger on a
touch screen neither starts nor ends a gesture, and a secondary button does
nothing on the screen. A pinch on the phone's own screen is therefore not
sent.

**A hold does not turn into a drag.** The finger lifts where it went down, so
lifting an icon and moving it takes a slow swipe instead.

**Follow-the-finger drag is not sent.** Nothing reaches the device while the
finger moves. When it lifts, the whole drag is one swipe from where the press
began to where it ended, or to the screen edge where it left the screen, drawn
as a straight line. Its steps are about 16 ms apart over the drag's duration,
so a drag longer than 2 s is replayed in 2 s, and a curved path arrives as a
straight one. A slow drag that holds still for less than 500 ms before it moves
is the same swipe.
The Android pane sends the same straight swipe with `input swipe` (or
`serve-avd`'s swipe). The reason: a stream of
move events would be dozens of journaled actions per drag, or an unjournaled
side path, which the input channel rejects, and gestures that depend on the path need touch
phases on the channel, which is a separate decision about what an input session
records.

**The still-image fallback** takes a click as a tap at the same place. It sends
no swipe and no keys from the picture itself. The toolbar's Type text still
applies.

**Android typing has no character check in the host.** Text goes through
`adb shell input text`, with spaces sent as `%s` and the whole word quoted for
the device shell, or through `serve-avd`'s text action. A tap focuses a field
before its input method is ready and typing straight after it loses the first
characters, so typing waits until 700 ms after the emulator's last tap or swipe.
The emulator never reports what the field received, so the evidence note tells
the agent to check the screen. The Simulator's
character rule does not apply. What the emulator types for punctuation,
non-Latin letters, or a new line is not verified.

**Not yet verified on a device.** The packaged run on Xcode 27 that exercises
these limits end to end, and any Android emulator run, are manual device checks
still open (see Verification). The same holds for screen and log inspection:
`uiautomator dump` and `logcat` on a running emulator, and the crash-report read
on a Mac.

## Verification

- Server: `apps/server/src/apple/appleToolchainService.test.ts`,
  `apps/server/src/android/androidToolchainService.test.ts`, and
  `apps/server/src/android/serveAvdBrokerClient.test.ts`.
- Desktop: `apps/desktop/src/simulatorDeviceHelper.test.ts`,
  `apps/desktop/src/serveAvdBroker.test.ts`, `managedToolRelease.test.ts`, and
  `managedToolService.test.ts`.
- Inspection: `describe-ui`, tap by element, and `logs` reads for both iOS
  Simulator and Android emulator are covered by those two service suites,
  `apps/desktop/src/simulatorDeviceHelper.test.ts`, and
  `apps/desktop/src/simulatorDeviceBroker.test.ts`, the bounds and policy by
  `packages/domain/src/appleToolchainPolicy.test.ts`, and posture and parsing by
  `apps/server/src/checkout/codeAppManagedTools.test.ts`.
- Agent claims, handoff, idle expiry, child cleanup and stale input have
  fake-backend coverage in `apps/server/src/deviceOwnership.test.ts`,
  `apps/server/src/checkout/codeAppManagedTools.test.ts` and
  `apps/server/src/agentRun/agentRunChildDevices.test.ts`. On a live device,
  check refusal from a second thread, pane input from a person, a fresh read
  before typing and reuse following shutdown.
- When a device action asks is decided in
  `packages/domain/src/appleToolchainPolicy.test.ts` and driven through a turn
  in `apps/server/src/checkout/codeOperationRuntime.test.ts`; who counts as the
  person is in `apps/server/src/wiring/authority.test.ts`.
- Holds, pinches, folds and pasted text are covered by
  `apps/desktop/src/managedSimulatorHelpers.test.ts`,
  `apps/desktop/src/pinchPath.test.ts` and
  `apps/web/src/device/DevicePane.test.tsx`, and the app and settings actions by
  `apps/server/src/apple/simulatorAppManagement.test.ts` and the Apple service
  suite. On a real folding Simulator, check a tap at the edges of both screens,
  a screenshot of each and a fold made from Simulator.app.
- Input feedback and screen bounds have fixtures in
  `apps/server/src/deviceScreen.test.ts` and both server service suites.
  Check a small change, a screen transition, a secure field and an unavailable
  follow-up read on a real Simulator and emulator alongside rendered input
  and inspection reads.

## Device transport and evidence

The iOS Simulator and Android emulator are dock device panes: the screen is
streamed through the host, authorized like a screenshot, and never stored, and
closing a tab does not shut the destination down. An agent's request to raise
the pane lives only in server memory for the same thread and checkout. A raw
screen capture lands in a host-private directory only its own capture launch
may read or write. `octant_android` installs only a checkout-relative APK.
Input (tap, hold, swipe, pinch, typed text, and hardware keys) rides the workbench control
channel with actor attribution and the remote/headless fail-closed attach gate;
an input whose delivery is unknown is reported `interrupted`, not `failed`, and an off-screen point is refused,
never clamped or guessed. Octant does not script Simulator.app, and an agent
must not launch Simulator.app, `serve-sim`, or `serve-avd`. **Repair input**
is input like a tap: a live Allow input grant or a one-shot approval covers
it, whoever asks, and the agent's `octant_apple` tool offers it as
`repair-input` (maintainer decision, 2026-11-13). **Record screen** starts and stops a time-limited recording a person asked for;
the video is stored as evidence under the screenshot rules. **Open URL** opens a credential-free
`http`/`https` address a person asked for, and evidence keeps only the origin.
**Rotate** turns the device between portrait and landscape, and **Fold** sets
the hinge of one that has it. All three are effects; where one asks, it raises
its own confirmation and Allow input never covers it. An agent may request
these device effects too, and manage the apps on a Simulator, through
`octant_apple` and `octant_android`. Outside Strict booting, shutting down,
recording, turning, folding and restyling a device
show no card at any level but Plan, as a provider's own device tool boots one
with no card (maintainer decisions, 2026-12-07 and 2026-12-08), and building,
installing, running and input ask only at Ask first and Accept edits, where one
answer may cover the thread
([When a device action asks](#when-a-device-action-asks); maintainer request,
2026-12-27); the
host asking on its own is refused (maintainer request, 2026-11-12). An agent can also read a device without a
picture: `octant_apple` and `octant_android` `describe-ui` list the labelled
elements on screen with centres in tap pixels (bounded to 300 elements or
32 KiB, with `truncated` when cut), and `tap` and `long-press` take either a point or an
element `target` matched exactly in deterministic priority order (`identifier`,
then `label`, then `title`, then `value` on iOS Simulator; `resource-id`, then
`content-desc`, then `text` on Android), refusing none (`target-not-found`) or
several (`target-ambiguous`) matches with the count. Delivered agent input
also returns [screen feedback](#agent-destination-and-input-feedback).
Both tools' `logs` return a bounded tail of an app's own log, with the crash
buffer or the app's newest crash reports when asked. Explicit `describe-ui`
and `logs` text comes back in the tool result and is kept as
a log artifact under the screenshot rules; durable evidence records only a
one-line note. On iOS Simulator, `describe-ui` rides the desktop's native
device helper over CoreSimulator's accessibility channel and fails closed as
`unavailable` without it. Pane states, discovery, capture, input delivery,
keyboard layouts, inspection, and the managed streaming tools are specified in
[Device workbench](#device-workbench). Octant drives the iOS
Simulator only. Physical iPhones and iPads, and App Store Connect upload,
submission, and release, are out of scope (maintainer decision, 2026-10-29):
the host runs `devicectl` only for a Simulator's pasteboard, signs nothing for a device, and serves no
`/api/apple/devices`, `/api/apple/device-*`, or `/api/apple/distribution*`
route, and `octant_apple` offers no device or distribution operation. An agent
that needs a device or the store uses its own provider tools under the thread's
ordinary sandbox and approvals. Journals that hold `validation.*` events with
`apple-device-*` or `apple-distribution-*` step ids from earlier releases
still replay unchanged: those events are generic validation records.
Files the removed feature wrote stay in place and nothing reads them:
`device-identities.json`, `signing/`, `devicectl/`, `device-captures/`, and
`distribution-keys/` under the data directory's `apple-runtime/` folder. Every
Apple launch is still denied `signing/`, `devicectl/`, `device-captures/`, and
`distribution-keys/`, because they may hold device listings, entitlements, or
a key file; a person can delete them. The macOS Keychain item
`app.octant.app-store-connect-keys.v1`, where a person may have saved an App
Store Connect key, is likewise left in place: nothing reads or writes it, the
host data map no longer lists it, and the Keychain helper still enumerates it
so a full data purge removes it. The broker has no
`/v1/app-store-connect-keys/*` routes and `octant apple key` is gone; a key
saved in 1Password was only ever a reference and is untouched.

Apple discovery is derived from the checkout; Octant never rewrites projects,
schemes, build settings, or manifests to make it pass. A test run keeps its
result bundle and logs as evidence and reports a structured verdict, or the raw
artifact and an incomplete verdict when parsing fails. A build's derived data
is private to its action and removed when it ends, after a test's result bundle
is kept, and the host clears leftovers at start (maintainer request,
2026-11-10). After a restart, ambiguous device work is waiting or
inconclusive, never verified. A destination has a stable host-local identity
and [one agent owner](#agent-device-ownership). No other thread may reset, erase, shut down,
or take over a destination another workflow owns. Erase, content reset, or
runtime installation is never an implicit recovery step, and Octant stops only
a process it owns, never by broad name. Device activity, evidence, and
cancellation are scoped to the requesting task, checkout, and authority; an
action id alone grants no access. Replaying a completed input needs current
authorization and an exact request fingerprint, reusing an action id with
changed input or while it runs is refused, and device artifacts keep task and
checkout ownership on disk. An explicit screenshot may deliver one PNG through
the provider image channel under thread and checkout authority; anything else
is refused, never resized, and no other operation sends screen images.

Where a person's own clicks still ask, under Strict and on a device held to
less than the person, **Allow input** is the confirmation that opens
that destination; clicks, typing, Home, and Lock never raise it. It opens the
destination for fifteen minutes for that thread and destination, and
only a delivered input renews it. The grant is the person's: allowed from one
of their windows or devices, it holds on the others (maintainer decision,
2026-11-30). A device held to less than the person (Approve and steer, or one
only the hub introduced) holds a grant of its own, which no other client rides
and which ends with that device's authority. The grant lives in host memory,
ends with a shutdown or the destination no longer booted, and never
covers boot, shutdown, Open URL, Rotate, Fold, or managing an app.
The agent's `octant_apple` and `octant_android` tools follow the thread's
turn posture per operation, not a Full-access gate on the whole tool:
`discover`, `status`, `screenshot`, `describe-ui`, `logs`, and `list-apps` are
reads and run under every posture, Plan included, as is `open` of a destination
already booted or booting: it only
shows the pane, changes nothing on the device, and has no host action an
approval could bind to. Every other operation is an effect, including `open` of
a shut-down destination, which boots it. Plan refuses it; Full access
sends it with no approval; under approval-gated and auto-accept-edits an effect
that [asks](#when-a-device-action-asks) is asked by the server in the thread (an `approval-requested` turn event, answered like a
Browser session ask) before the pane opens or the host is called, and an
approval mints the host's one-use, five-minute approval bound to exactly that
request and its checkout context — the same receipt a workbench confirmation
yields, validated by the same Apple or Android policy. A denial, expiry, or
thread that went stale or into Plan while waiting refuses the call. Input to a
destination the turn's window, or its person, already holds open under Allow input rides that
grant without asking; an approved agent input opens or renews it as a pane
input does. `octant_terminal` follows the thread's level, outside Strict too,
as a provider's own shell does (maintainer decision, 2026-12-08): Plan refuses it,
Full access runs it, and below Full access each command the agent types into
it (`run` or `write`) asks the person in the thread with the command shown
first; an approval for a command that starts the terminal also mints the
host's one-use approval for that start. Reading and stopping it ask nothing.
A host that cannot ask refuses it below Full access. The ask shows all the agent
would type. Only the one Return that sends it is left out; any other key stands
in its place by name ("rm -rf bui[Tab]", "y[Return][Return]"), since it can
change what runs or answer the next question, and so does a space at either end
("my-app[Return][Space]"). A Return between two lines breaks them. Input that
types no text is named by its keys ("Press Return", "Press Ctrl-L"), and what
nobody could see is written out. A blank command, and one too long to show whole
(over 8,192 characters, or about 2,000 in a Code thread), are refused unasked
(2026-12-29). `run`
waits up to 30 seconds for its command to finish; one still running then,
such as a dev server started in the foreground, is left running, and `run`
returns its output so far with `commandCompleted: false`, in Code, Work and a
helper's terminal alike (maintainer decision, 2026-11-26). While that command
still owns the terminal, a new `run` is refused as busy rather than typed into
it, and `read`, `write` and `stop` still work; the next `read` after it ends
reports its exit code. It stops holding the terminal only when it ends, when
it is stopped, or when the agent has sent it Ctrl-C through `write` and its
shell is back in the foreground with no completion; then `read` says it ended
with its exit code unknown. A shell in the foreground alone frees nothing,
since it may be in its own `read` rather than at its prompt, and Windows
cannot report the foreground at all. The completion is typed in the same
input the shell parses with the command, so a program reading its input
cannot take it, and it follows the shell the terminal started in, which the
terminal keeps, with that command, across turns. A clean PowerShell `return`
reports zero. When the final PowerShell pipeline fails on a native command,
its exit code can be reported even if an earlier cmdlet wrote an error.
`$LASTEXITCODE` remains available to later input. In Work it is one shell per
thread in the thread's folder, at the thread's level and confined as its own
commands are; on macOS and Linux it is confined at that level below Full
access even outside Strict, and runs natively only at Full access outside
Strict. Windows has no Octant sandbox, so there it runs unconfined outside
Strict at every level, and below Full access every command and every input
typed into a running program asks, with no answer remembered (maintainer
decision, 2026-11-26); under Strict it is refused. A routine's run is offered
none. It outlives the turn that started
it, under Strict too, and ends when the agent stops it or as soon as the
thread is archived or deleted, its Project unbound, its folder changed, or
its ceiling narrowed: Plan, a narrower level, Strict turned on, or its
sandbox scope or chosen policy no longer current.

## Managed device tools

**Managed device tools.** The iOS Simulator and Android emulator panes ride
upstream streaming tools (`serve-sim`, `serve-avd`) that Octant vendors as
pinned, integrity-verified npm releases. Electron main runs them under the
desktop runtime, never a system Node, and each launch receives only an
allowlisted environment, never provider keys, tokens, broker credentials, or
other `OCTANT_*` values. The desktop applies the device-scoped sandbox described
[above](#managed-device-tools) before launching either streaming tool.
Automatic updates check the npm registry only when the person turns them on in
Settings › Computer use › Tool updates (off by default), and never run an upstream installer
or lifecycle script. OpenCode's managed copy rides the same channel. Packaging,
signing, staging, resolution, and the streaming attach and fallbacks are
specified in [Device workbench](#managed-device-tools).
