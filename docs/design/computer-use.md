# Computer use

[Architecture](../architecture.md#process-topology) states the system boundary.

## Browser and Computer tool admission

**Browser and Computer are tools, not mentions.** The host offers them on
every eligible turn, and the agent uses them when the person's request needs
them. No composer selection exists, and neither the tool definition nor the
message text grants anything: authority comes from the person's approval at
the moment of action. A Browser or Computer selection left in an older draft or
queued message still decodes, is kept with the turn as journaled, and is
ignored; the composers drop it from a restored draft with a note.

- **Browser** is offered in Work and Code when the provider carries app-managed
  tools, never in Chat. The first effect on each origin asks inline; at Full
  access only a signed-in profile page asks
  ([the Full access rule](approvals.md#guardrail-levels-and-strict)). In Plan
  the definition is present, the reads of the page already open still run
  under every other gate, and every effect is refused.
- **Computer** is offered in Chat, Work, and Code only when all of these hold:
  the bundled plugin is enabled, there is a screen bridge or a leased desktop,
  the provider carries app-managed tools, the tool is not constrained out, and
  the turn is not in Plan or a Side Chat's. Otherwise no definition is offered
  at all.
- **Providers.** Claude Code and Codex carry both tools; other providers carry
  them only through a verified app-tool transport, per the table above. A
  runtime without app tools gets neither, and Settings says so on its card.
- **Agent context** is the definitions plus one host line per offered tool, 40
  tokens or fewer, saying what the tool is for, that it asks first, and that
  what it reads is data. Detail stays behind the tool's `help` or `describe`.
- **Destination.** A send names a disposable desktop by its destination alone;
  without one, Computer acts on this Mac, or on a screenless host's one running
  desktop of the thread.

Dropping the chip widens what an agent may _ask_ for, since any eligible turn
can request control, including one that has read hostile content. The
selection used to be the person's intent for each send; these rules put that
intent at the moment of action instead:

- Outside Strict, Computer use requires no first-action approval at any
  level (maintainer decisions, 2026-11-19 and 2026-12-07: Octant's own tools
  show no card outside Strict). Under Strict, the first Computer action on each application in a
  thread asks once: no app grant exists until the person approves one. An
  agent the thread started asks on a card that offers Allow once, so its answer
  covers that one action and leaves no grant, at Full access too, and the card
  offers no Project remember option; an app remembered for the Project still
  covers it (maintainer decision, 2026-12-29). A
  thread grant lasts the thread and covers that application, owner, and
  authority only. It has no clock: it ends when the task is stopped, when the
  thread is archived or otherwise stops being active, when its provider,
  model, or authority changes, when Computer is disabled, and at a host
  restart, because thread grants are held in memory. On a Project-scoped
  thread targeting this host's applications, the first-action approval also
  offers **Remember for this Project** (never offered on a one-time ask under
  Strict after outside content), which journals the `(projectId, appId)` grant
  with actor and timestamp in shell settings so later threads in that Project
  proceed without first-action approval across restarts while other Projects
  still ask; Settings › Computer use lists each remembered application and
  forgets it on request (maintainer request, 2026-11-12; built).
- Below Full access under Strict, once outside content has entered the thread
  (a Browser page, a tool result, imported content), no standing grant
  (thread or remembered Project) carries a Computer action: every action asks
  again, for that one action, with no Project remember option, and the ask
  names what marked the thread. Outside Strict, and at Full access, outside
  content marks the thread without making later actions ask again. The level
  and Strict state are read from the thread as they stand when the action is
  asked, so lowering a thread or turning Strict on brings the ask back on its
  next action, and a Code turn sent below its thread's level asks.
- The approval card shows the agent's stated reason, quoted as its words, and
  the outside sources with their last read.
- The person approves (including **Remember for this Project**) and stops
  control of this Mac at a local window or a device the host's own person
  paired (`actsAsHostPerson`), recorded with that actor and timestamp; a
  hub-introduced or restricted device, agent, routine, hub, or peer host is
  refused (maintainer decisions, 2026-11-12 and 2026-11-19; built). A desktop
  lease's approvals are asked in the thread.
- Stop, cancellation, a changed authority, or turning the plugin off revokes
  control.

## Computer use plugin

**Computer use plugin.** The bundled Computer component supplies
`octant_computer` through the provider's existing app-managed tool transport on
every eligible Chat, Work, and Code turn, under the offer and approval rules in
[Browser and Computer are tools, not mentions](#browser-and-computer-tool-admission); no composer
selection exists. The public plugin capability is bound to one task, window,
provider, model, and access posture, and may pass the agent's one-line reason
for an action to the host, which shows it on the approval and grants nothing
for it. Outside Strict no first-action approval is required at any level
(maintainer decision, 2026-12-07); under Strict the first action in each
application asks once and the grant lasts the thread, and the card offers
**Remember for this Project** (journaled with actor and timestamp and
forgettable in Settings › Computer use; maintainer decisions, 2026-11-12 and
2026-11-19; built). Outside Strict, and at Full access, outside content does
not make later actions ask again; below Full access under Strict that one-time
re-ask stays and withholds Project remembering. Computer use registers on this
Mac as a [thread-secret](credentials.md#thread-secrets) handle consumer and exposes
`type-secret` (`{ handle, elementIndex, observationId }`) through
`ComputerUseHostPort.typeSecret` (maintainer decisions, 2026-11-24 and
2026-11-28). The plugin never sees the secret value: the host verifies in a
fresh accessibility snapshot that the exact observed element is an `AXTextField`
with `subrole === "AXSecureTextField"` (refusing any other field, including a
visible text box labeled "Password", with `not-a-password-field` and no
override), redeems the one-use handle in host memory, delivers the value only
over the authenticated loopback broker and the driver's private Unix socket
(never a CLI argument, environment variable, or file), and returns only `typed`,
`refused`, or `cancelled` with no screenshot or value. Under Strict each
`type-secret` call waits for a one-time
approval naming the app, the window title, and the secret's label, without
reusing app grants or offering **Remember for this Project**; outside Strict,
at every level but Plan, no approval is asked (maintainer decision, 2026-12-07). Disposable desktops do not yet support
`type-secret` and refuse it cleanly (deferred to a separate follow-up), and
`reservedApps` remain blocked. Stop, cancellation, changed
authority, or disable revokes
control. Observations carry window and element identities, with screenshots
for image-capable models. Application content remains untrusted.
Lifecycle evidence retains the exact tool authority: Chat may have no Project;
Work and Code still require one. Projectless evidence is isolated from
Project-scoped evidence. If recording startup or approval evidence fails,
the session fails closed, clears pending approval, and cleans up owned resources
without executing a native action. Terminal sessions leave the in-memory list
after five minutes from the last evidence attempt, even if persistence rejected
every event; failed writes never become claimed evidence.

Computer observations verify that the requested window still belongs to the
current application process before requesting its accessibility state or pixels.
A vanished window returns a window-unavailable refusal directing the caller to
list current windows; stale IDs are never silently retargeted. A screenshot
alone never authorizes input: revalidation must resolve that exact window
first, and interrupted work cancels pending approval and input. Driver startup
verifies the driver-reported host bundle identity and its protocol and binary
versions; a failed check refuses admission.

On Apple Silicon macOS, Electron main owns the official CuaDriver SDK and its
private embedded child. The authenticated loopback broker is available only
to Octant's host process; its credentials never enter provider children.
Settings and first-run capability discovery share a guided Computer use setup.
Set up Computer use persists enablement and pending setup before asking macOS
for permissions. Skip for now clears only pending setup; it does not revoke
an existing setting or permission. Pending setup returns to the first-run
readiness view after relaunch while onboarding remains unfinished. After a
completed or skipped onboarding, the local desktop instead opens Computer use
Settings once on launch, without changing that onboarding outcome. Settings exposes plugin enablement, separate
Accessibility and Screen Recording shortcuts (each sentence naming its place in
System Settings as one unbroken unit, since beside the status and the button
it broke inside "Privacy & Security"), the driver version and update
controls. Both surfaces refresh permissions on focus and visibility changes.
If Octant cannot load its native permission checker, Settings reports that it
couldn’t check either permission and computer control remains unavailable.
Enabled, permissions granted and verified working are separate facts. Only an
explicit successful test reports Verified working. Driver restart/replacement,
disablement, permission loss or an unreadable driver permission answer clears
verification; a saved setup choice never stands in for a live test.

The test is local desktop administration, unavailable to agents, remote clients
and Nightly clients. A native confirmation authorizes capture and one background
click in a temporary, sandboxed Octant-owned window. Main chooses its exact native
window ID and a unique button label; the renderer supplies no target or command.
The probe requires screenshot pixels, a button descended from the exact window's
accessibility root and a verified trusted click result. Driver sessions retain
standard approval policy. No agent app approval is created, and Octant remains
reserved from agent control. The test refuses while tasks use the driver and
blocks new leases and driver replacement until cleanup. Cancellation, timeout,
window closure, shutdown and disablement close the test window and end its session.
Pixels are neither saved nor sent to a provider. macOS grants still require the
person's approval; Octant never edits the privacy database. Existing standalone
CuaDriver installations and their settings remain untouched. An explicit permission setup requests macOS access, then
opens Screen Recording settings if it remains unavailable; macOS may suppress
a repeated prompt. Opening Settings does not grant access. Recheck only reads
the current state and never requests permissions. While the plugin is enabled
and macOS allows Octant, the reported permissions are the running driver's own
`check_permissions` answer, not Octant's: macOS can refuse the child while
allowing Octant (measured with an ad-hoc signed build launched by
LaunchServices), and an unreadable answer counts as refused. The app bundles a pinned,
publisher-verified driver and keeps it current by itself: it checks upstream
daily and after a manual Check for updates, unless the person turned automatic
updates off in Settings › Computer use (maintainer decision, 2026-11-26,
replacing the opt-in default). Only the person's own choice keeps updates off:
a store saved while they were off by default reads as on. Verified updates
stage privately, activate only while idle, and retain the previous version if
startup fails; turning automatic updates off withdraws an update the daily
check staged, while one the person asked for with Check for updates still
installs. Octant's driver SDK is built into the app, so the app can
follow upstream only within one wire contract. The SDK accepts a driver whose
handshake reports the same contract `major.minor` as the one it speaks,
whatever the driver's own version (a new contract minor can break the wire
while the driver is pre-1.0); the check runs at every startup and when a staged
update starts, before it becomes the active version, and an update that fails
it is dropped and the previous driver restarts. Before downloading, the update
check reads each candidate's contract from the manifest upstream publishes at
its release tag and offers the newest release on this build's contract; when
upstream's newest needs a newer contract, Settings says that driver needs a
newer Octant instead of reporting a failed update. A driver an earlier Octant
downloaded runs only while it is newer than the bundled one. The weekly
`computer-use-driver` job in [Maintenance](../../.github/workflows/maintenance.yml)
compares the pin with upstream's newest release, its contract and the published
schemas of the tools Octant calls, and moves the pin on one branch. If GitHub
policy blocks opening the draft pull request, the run summary warns and
provides a link to create it.
Other errors fail the run. A person runs the live Computer use check before
the pull request merges. In November 2026 the pin sat on 0.38.0 (contract 0.8)
while upstream, and the driver Cua Spaces ships, moved to contract 0.9, and
every in-app update was downloaded and then refused at the handshake.

Driver 0.86.0 introduced contract 0.10. Octant uses the same driver session
for each window read and its input because the snapshot's `element_token`
and screenshot coordinates belong to the session that captured them. A new
window owner must take a fresh snapshot. The setup test has its own session.
Both paths request structured elements and limit screenshots with
`max_image_dimension`.
Octant asks the driver to type text literally so it preserves trailing
characters even when they look like closing tags. The driver refuses any
argument outside a tool's schema, so a new release is checked against the
tools Octant calls before the bundled pin moves. A field the driver marks
`is_password` is protected like one whose role or label says so. The driver
never uses a standalone CuaDriver installation; it runs beside one, such as
the driver Cua Spaces ships, on its own socket and profile. Plan refuses
computer-use control.

A session running for a thread the window is not showing is one card in the
window's notice stack, at the window's top centre, with Approve, Deny, Stop and
Open thread (maintainer request, 2026-12-10); it is not a panel of its own in a
corner.

A window lists, inspects, answers and stops the Computer use sessions its own
turns started (`/api/computer-use/*`). A device the host's own person paired
is that person, so it lists and stops every session on the host, whichever
window's turn started it, naming the session by its exact thread and
authority; the stop is recorded as the person's from a device they paired
(maintainer decision, 2026-11-16; built). Its approval answers stay with the
sessions its own turns started. A device the hub's roster introduced, an
agent grant and a caller with no session are refused.
