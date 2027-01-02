# Desktop and host lifecycle

[Architecture](../architecture.md#process-topology) states the system boundary.

## Process topology

The **Local environment** switch applies on the next normal Stable desktop
launch. It defaults to on. With it off, a sandboxed window opens the list of
directly paired computers and accepts new pairing codes even when all saved
computers are offline. It starts or attaches to no local host and creates no
private listener. Explicit host-only launches and independently running
services keep their own lifetime.

Only the window's trusted main frame can manage its pairings, change the
next-launch preference, update the desktop app and answer its own
unsaved file checks. The paired
window receives no local server address, Project capability, administrative
bridge or automatic introductions. Its selected computer owns the session
and checks every operation. Changing computers or quitting still checks for
unsaved file edits.

An unexpected shell renderer exit retires its authority and opens a replacement,
with at most two automatic recoveries per minute. The desktop retains its
lifetime across retirement and replacement preparation, so last-window closure
cannot race recovery into quitting. Explicit Quit and intentional window closure
remain authoritative and do not trigger recovery.

The desktop's single native Browser owner may explicitly retain host-owned
execution pages after its last renderer closes, using the same native profile
store. These pages carry native execution leases rather than renderer window
authority; restart rotates their generation and accepted Quit closes them.
The default-off preference, fresh local review and exact grant/task scope are
owned by [Background native ownership](browser-profiles.md#background-native-ownership).

## Process diagram and desktop ownership

```mermaid
flowchart LR
  subgraph mac["Host Mac"]
    desktop["apps/desktop<br/>Electron main process<br/>windows · Keychain · credential broker · browser broker"]
    server["apps/server<br/>HTTP server<br/>Bun in dev · bundled Node in app<br/>routes · services · journal · projections · providers"]
    storeworker["Store worker thread<br/>own SQLite connection<br/>WAL checkpoints"]
    renderer["apps/web<br/>React renderer<br/>(BrowserWindow, Vite in dev)"]
    tools["Sandboxed children<br/>provider CLIs · git · terminals · tests · extension executables"]
    keychain[("macOS Keychain")]
    db[("SQLite<br/>event journal + projections")]
  end
  subgraph remote["User's network (LAN / Tailscale)"]
    browser["Paired browser<br/>(same apps/web bundle)"]
    mobile["apps/mobile<br/>Expo iOS/Android"]
  end

  desktop -- "attaches or starts" --> server
  desktop -- "loads with native client context" --> renderer
  renderer -- "HTTP + streaming<br/>127.0.0.1" --> server
  server -- "loopback broker<br/>indirect refs only" --> desktop
  desktop --- keychain
  server --- db
  server -- "worker thread (not on Windows)" --> storeworker
  storeworker --- db
  server -- "sandbox-exec" --> tools
  browser -- "HTTPS, device key" --> server
  mobile -- "HTTPS, device key" --> server
```

**Desktop (`apps/desktop`).** The Electron main process owns native windows,
menus, the macOS Keychain, Project, checkout package, skill folder and runtime-binary
pickers, and the in-app updater. A picker hands the server the chosen path
under the desktop bridge secret and gives the renderer only a single-use
receipt bound to its window, so a renderer can act on a path only the person
picked. It attaches to the canonical host at
`http://127.0.0.1:13773`, or starts that independently runnable host when it is
absent, then probes storage readiness. The launch window loads and shows while
the host starts; it is held, with every renderer request refused or waiting,
until its window authority is registered with the ready host (see
[Renderer startup and read budgets](workspace.md#renderer-startup-and-read-budgets)).
It passes
native broker coordinates and the desktop bridge secret that native-only
operations require. A packaged launch also passes the app's version in
`OCTANT_ARTIFACT_VERSION`; a development launch does not. It also runs loopback-only
brokers the server talks back to: the credential broker (Keychain access by
opaque reference), the browser runtime broker, and on macOS the Simulator
device broker, behind which one native device helper per Simulator delivers
workbench input.
It starts the prototype host, a second process of its own executable with no
network route and no resolver, where running Canvas prototypes are drawn
(see [Canvas documents, designs, and prototypes](canvas.md#canvas-documents-designs-and-prototypes)).

**Host (`apps/server`).** The packaged app runs the bundled host under
Electron's own Node (`ELECTRON_RUN_AS_NODE=1`, `dist/main.mjs`) with
`better-sqlite3`; development and the `octant` CLI run it under Bun with
`bun:sqlite`. Beside its event loop the host runs one store worker thread
with a second connection to the same store, which keeps WAL checkpoints off
the host thread (see [Persistence](journal-and-replay.md#persistence)).
Windows runs no store worker. Every launcher starts the host with the
`--use-system-ca` runtime flag: the packaged app starts Electron's Node with
`--use-system-ca dist/main.mjs`, development runs `bun --use-system-ca
src/main.ts`, and the `octant` CLI (`octant server run`, the per-user service
and the Windows logon entry that call it) passes it before the installed
artifact's `lib/server/main.mjs` or a checkout's `run --cwd apps/server
src/main.ts`. So a self-managed GitLab behind a private certificate authority
works when that authority is in the operating system's store. It is a runtime
flag and not `NODE_USE_SYSTEM_CA`, which the `gh` and `glab` child processes
would inherit.

**The window's size.** On first launch, or when the saved window state is
unreadable, Octant opens a resizable window filling the primary display's work
area. The window uses those bounds from its first frame, leaving room for system
controls without entering full screen or requesting maximization. On later
launches Octant restores the saved size, position and maximized state on the
display that best matches the saved bounds.

Resetting the window bounds or recovering a window that is off every display
centres it on the first display at 80% of the work area's width and 85% of its
height, at least 1440 by 900 where space permits. Additional Project windows
start from that same size and cascade from the active window.

## Desktop-owned process lifetime

One desktop-owned launch keeps a fixed inventory of the server child, native
brokers, constructed services, and managed-tool service as each is acquired.
Until the Computer or Simulator broker returns, the launch owns cleanup of
its constructed Computer service or Simulator helper wrapper.
Startup rollback, losing a competing-host race, and normal stop share one
close completion. They attempt every acquired stage in dependency order even
when another stage fails, report only fixed cleanup stage names, and retain
failed ownership for the existing quit deadline. Credential setup and
synchronous server-spawn failures remain sanitized; readiness failures keep
their classification for restart policy. An independently managed host is
never added to this inventory or stopped with it.

A [Nightly worktree preview](nightly-app.md#preview-a-worktree-frontend)
changes the renderer of an existing logical window. Desktop main first
prepares the replacement, then asks the same desktop-owned Nightly host to
rotate the window capability, renderer identity, expected origin and profile
at the expected generation. An exact retry is idempotent. If a response is
lost, verify the proposed identity on the same host before using it, retrying
a switch or closing. A stale close cannot revoke the new generation.
A host restart must register the live page with its existing profile and
origin, including a restricted preview.

Retirement cuts off old requests, streams and desktop callbacks. It leaves
the logical window, Project binding, journal and accepted turns alive.
A dispatched Tools off reply stays with that window across rotation. The
old page cannot start another dispatch. Real window closure still revokes
the window. An interactive quit during a transfer asks the surviving
windows, and an accepted or forced quit blocks further navigation.

## Quit and host startup

After preparing its runtime directories, the desktop briefly reserves the
managed host's loopback port. The temporary listener closes incoming
connections immediately, including early health checks. It releases the port
before the host starts. Only the running host can report readiness.

Accepted quit is terminal for host start and restart admission, including
queued work. A start already in progress must close a late desktop-owned
result; a late borrowed attachment is left alone. Confirmation remains
cancellable before that admission closes. The quit deadline reads the current
launch, including resources acquired after acceptance, and retains the one
successfully closed quit-owned launch until app exit: closing updater and
broker APIs does not itself prove every tracked managed-tool process exited.
This preserves the existing emergency termination path and its deadline;
it does not add a process-exit guarantee for managed tools.

The desktop waits for the host it spawned to open its store while the host
shows start-up progress (maintainer decision, 2026-12-13): it stops the host
after 60 seconds without progress, and in any case after 15 minutes. The host
writes the progress record (`octant-start-progress.json`: phase `backing-up`,
`migrating`, `verifying`, `catching-up` or `rebuilding`, done of total, time)
beside its host-info receipt at most twice a second, from inside the
synchronous scans, and removes it once the store is open or the start is
refused. It moves between migrations, between projection batches and during a
rebuild; a single migration, one `VACUUM INTO` backup or one very large batch
still reports nothing until it ends, so the 60 seconds apply to each of those; the desktop watches the same directory as the
receipt, so no polling is added. Without a record (an older host, or a
Windows host) the plain 60 seconds apply. A host that exits first ends the
wait at once with its last error output. The host migrates (taking a verified
backup first, only when a migration is pending), checks and catches up its
journal, and only then starts its store worker, before it listens. Nothing
after that start restores, rebuilds or imports into the open store: those run
during startup, before the worker, or in maintenance commands, which refuse a
store a host has open. Stopping the host flushes the batched derived views
([journal](journal-and-replay.md#code-cache-journal-writes-and-projections)),
closes the host connection at once, then tells the worker to close and waits up to 2 s for its thread to exit,
ending it after that. A worker inside a statement then ends only once that
statement returns (a backup's `VACUUM INTO` took 2.3–3.1 s on a 206 MB
store); the desktop's 5 s grace before it ends the host bounds the whole stop.
The host connection closes without waiting so that work a stopping host
abandoned cannot commit after the stop, and it closes before the worker is
told to stop because the worker's last step closes its handle on the `-shm`
file, which drops every lock the process holds on that file. The worker's
connection, closing last, checkpoints what is left. On a
loaded machine (load average above 60) a large journal outlasted the former 15
seconds, so each launch stopped the host mid-start and showed a failure. A
start-up that cannot proceed writes its reason to stderr and releases the
launch (bounded by the quit stop bounds) before anything is shown. The failure
is then shown in a small window of its own, never a native alert: it states
that Octant could not start, the reason in a bounded scrolling block (the
heading and the Quit button stay in view however long the reason is), and one
Quit button. It names no log, because the reason is written only to stderr and
a person who opened the app from the Dock cannot read that; the reason is
selectable text in the window. The window stands in front and takes focus:
it is owned by the launch window, whether that window is on screen already or
opens after it, so the launch window's own "Octant could not start" never
covers the reason (a packaged launch opened the reason behind it, 2026-12-17,
and a start refused before the launch window's first paint still did on
2026-12-18). A refused data folder is named with its path
and what to change, never by the check's code: until 2026-11-29 a data folder
made with the system's default permissions (0755) read "Octant host path
validation failed (unsafe-mode)" with only Quit (maintainer request). For that
one refusal, a folder that is the person's own and only too open, the window
adds **Make it private**: the one solid button, after an ordinary Quit at the
trailing edge, as a dialog puts its way out before its primary, both 28px as
the app's buttons are (at 31px they matched none). The reason says
only what is wrong; the command a person can run themselves (`chmod 700` on the
quoted path) sits under a folded **Fix it by hand** line between the reason and
the buttons, in the mono face, because a shell command in running text read as
the main instruction. The fold's line is in the reason's ink and size, and
opening it moves the buttons down with the window's foot: a grey 12px line
under the buttons read as a footnote, not as another way out. The fold is marked with the app's chevron, drawn in the window's
own document, which turns down when open; the native disclosure triangle read
as another program's control. The window is as tall as its page, between 120 and
480px: it measures the page after each load and when the fold opens or closes,
in an isolated world of its own (the page's script stays off), so nothing
stands empty under the closed fold and opening it grows the window. At a fixed
260px a short reason left an 80px band. A focused button or fold line shows the app's one focus edge
(2px of the ink at 62%, the solid button's in the page colour) in both schemes,
where the system ring was orange in light and blue in dark, once a key has been
pressed: as in the app, the edge follows the keyboard, and on the window's
first focus Quit drew it before anyone touched a key. A window that shows this
page and runs nothing in it (moving the data folder) hears no key, so it draws
the edge from its first focus. The running text writes a folder in the home
folder from `~`, because the whole absolute path filled its first lines, and
the command under the fold writes it the same way, with `~/` left outside the
quotes so the shell expands it: the whole path there and `~` a few lines above
read as two folders. Every other button in these windows (Quit alone, a notice's
Close, the data move's Cancel) is the ordinary quiet one, and the data move's Open Octant is
solid after Quit. It re-checks the folder on the opened
directory itself (a real directory, no symbolic link on its path, owned by the
person) and only then sets it to 0700, relaunches, and lets the unchanged
start-up check run again; a folder owned by another account or reached
through a symbolic link keeps only the instructions and Quit. A data path with
a symbolic link anywhere on it is named with the link and what to change: point
`OCTANT_DATA_DIR` at the real folder, or move the data to a path without links.
On macOS and Linux the entry resolves the host paths before it loads the
host-owning desktop, which resolves them while it is still being evaluated and
so cannot show anything about a refusal; before this the app quit with an
uncaught exception and no window (packaged app, 2026-11-29). Nothing has been
started or claimed at that point, and Octant keeps that window's browser files
in a temporary folder, never in the refused folder or the default one. The
startup check itself is never loosened. The page is a static document loaded as a data URL into a sandboxed,
context-isolated window with no preload and no script, so it needs no renderer
or host, loads nothing from the network, and refuses every navigation but its
Quit link. SIGTERM, SIGINT, a logout or shutdown request, the Quit menu item,
the Quit button and closing the window all end the app once with the cleanup
already run (a person's quit after a failed start goes straight to that
start's own quit, because the ordinary quit's already-quitting check dropped
the Quit menu item without a word: packaged app, 2026-12-16); a quit requested during the release ends the app without showing
the window; a quit requested while the app is still becoming ready creates no
window, and a quit while it is still loading removes it at once (a graceful close of a
window whose renderer is still starting held the quit until the close-grace deadline
in a packaged run) and is not reported as a failure to show. Every platform takes this one path. An alert with no parent window
(`dialog.showErrorBox`, the synchronous message box, and the asynchronous
message box without a window) runs a nested modal loop (`-[NSAlert runModal]`)
on macOS, and a packaged launch was observed to stay in it for twenty seconds
after a SIGTERM; other failures raised outside a live window, such as a failed
host restart or a failed tray action, go first to the notice stack of the
window chosen as below when it is visible and not minimised, as a notice with
its own title and a warning or danger tone (maintainer request, 2026-12-10);
the window acknowledges over the same window question channels within 2 seconds
and a notice nobody acknowledged falls through, so a failure is never lost.
A host notice stays in the stack until the person dismisses it (at most three
are held, the oldest dropped), and one the desktop gave up on and showed
natively is taken back by its request id so it never shows twice.
Otherwise they go to a sheet when the main window is
visible and not minimised (Electron attaches an async sheet to any parent with
no visibility check, so a hidden window would hold it back) and otherwise to a
small notice window with a Close button that closes only itself; at most one
notice window exists, and a newer notice replaces its text. Nightly's
reconnect failure shows one failure window and stops a Dock click from starting
another reconnect beside it. A box shown from a live window as the answer to a person's
action keeps its parent window and is unchanged. A question that belongs to
the app rather than to one thread, the quit confirmation, is not a sheet while
a window can show it: the desktop sends the window its finished copy over the
window question channels (`octant:window-ask:request` and `:reply`, one question
per window), the window acknowledges within 2
seconds that the dialog is on screen and then answers with the chosen button's
index, and the person may take as long as they need. The window asked is the focused Octant window, else the main window, else the
first ready one, and it must be visible, un-minimised and enabled (a window a
native sheet holds disabled is not); a focused window that is not ready sends
the question native rather than to another. A quit asks only while the app is
active, while a notice is also drawn when it is not.
The native dialog is the fallback, with the same copy, when no such window
exists, the acknowledgement does not come, the send fails, or the renderer
stops responding; a late or unacknowledged answer never counts, and a dialog
or notice the desktop gives up on is taken back so the person never sees two.
A window that closes, loses its render process or navigates while the quit
question is open, shown or not, answers Cancel, because those paths also drop
the quit's holds; a notice's window going only sends it native. The dialog
stands in an element outside the page's `body`, so the page, and any overlay it
opens meanwhile, stays inert, and no window keyboard shortcut runs while it is open (only the dialog's own keys, Escape, Tab, Enter, Space and the arrows, pass); if the renderer's host unmounts with the question
open it answers Cancel; no native dialog opens while an update restart or the system is
quitting, since a window-less box would block that exit. The Nightly client has no such
channel and keeps the native dialog.

Every app window confines top-level navigation, redirects, and opened windows to
the exact packaged renderer asset or configured Vite development origin. Native
IPC also requires that trusted renderer URL, and the packaged renderer ships a
strict Content Security Policy; external pages are opened through explicit
server- or host-authorized flows instead of replacing the app window.

For [SSH-only sessions](hub-and-spokes.md#ssh-only-devbox-sessions), **Open Octant**
opens a separate sandboxed browser for the reviewed remote OS user. Only the
local desktop's owning app window can request it. Each launch gets a fresh
in-memory session with no preload, saved browser profile, native bridge,
downloads, permission grants or external browser fallback. This prevents a
previous listener's cookies or service worker from intercepting the handoff.
The desktop builds the exact forwarded loopback origin and confines navigation,
requests and sockets to that endpoint.

To keep failed loads from logging a credential, the browser first loads the
bare root. After a successful response it supplies the one-use token in the
fragment before the web app scripts run. The app removes the fragment before
exchange. The window stays hidden until the exchange succeeds with the
fragment gone. Disconnecting closes every browser for that attachment in
that app window. Closing, reloading or losing the owning renderer also ends
its pending launches and clears their private sessions.

**Server (`apps/server`).** A Bun HTTP server bound to the stable canonical
loopback endpoint `127.0.0.1:13773`. It registers route modules per feature (`folderlessThreadRoutes`,
`folderThreadRoutes`, `checkoutThreadRoutes`, `projectRoutes`, `extensionRoutes`,
`remote/*`, …), resolves a **client principal** for every request — a
process-local client context on the loopback listener (internally still named
`local-window` while that contract is migrated), or a `remote-device` principal
carrying authenticated remote identity — and runs all mutations through
services that append to the journal. Providers, tools, Git, terminals,
subagents, extensions, and recovery live here. A headless host runs the same
server through `@octant/cli` (`octant server run`, `octant web`). The
installable headless artifact (`scripts/package-headless.ts`) is self-contained:
it carries the bundled CLI (`bin/octant.mjs`), the bundled server (`lib/server`),
the web assets, a top-level `node_modules` holding the third-party and native
dependencies both bundles leave external, built on the target platform itself,
the target's bundled TypeScript language server with its license notice, and
the Bun runtime the repository pins (`lib/runtime/bun`, with Bun's license in
`share/NOTICES.txt`), so the computer needs no Bun of its own. The build
carries the Bun that runs the packaging script and refuses any other version;
its digest is in the manifest like every file's. `bin/octant` is a `sh`
launcher that runs the CLI bundle under that runtime. It follows a link to
itself but not the directory it sits in, and the service an installed CLI
writes runs that launcher through the install's `current` link, so the next
start after an upgrade runs the new version's Bun.
A published build also carries `octant-artifact.sig` beside its manifest: the
release key of its ring (the feed keys, stable or preview) over the manifest's
canonical bytes, which name every file's digest. Each target is built on its
own runner with no key, and a separate job that holds only the ring's key and
runs only the workflow's own scripts checks every file against the manifest,
signs it and attaches the build to the release
(`.github/workflows/release-headless.yml`), then signs the build's listing in
the ring's feed with the same key and publishes it to the ring's mailbox.
`octant server install` and `upgrade` refuse a build whose
signature is missing, unreadable, or not made by a key trusted for the ring it
names, before anything is staged, and check the staged copy again;
`--self-built` installs a build the person made themselves without one,
because an unsigned build proves nothing about who produced it. The server's
own start-up check and the build's self-inspection need no signature. A host
can install a build on one of the person's registered servers over SSH
([Linked computers: adding a computer over SSH](hub-and-spokes.md#adding-a-computer-over-ssh)):
it checks the signed release build in its data folder's `headless-builds`
folder with the same code, copies it with its digest checked, and runs that
build's own `octant server install` into the login's state folder, which
checks the signature again; it never passes `--self-built` and never runs
sudo. When no suitable build is there, the host downloads the build for the
server's target from the ring it follows, trusted only by the ring's signed
listing (see the feed rules under [Security and
authority](../architecture.md#security-and-authority)); the server itself contacts no release
host.
It updates such a computer the same way, through the installed copy's
`octant server upgrade`, then reads its signed hello and restores
the previous `current` link when the hello does not confirm the build; and it
removes Octant with `octant server disable --remove-service` and `octant server uninstall`, keeping the data folder
unless the person ticks it.
An installed CLI starts that server under the same runtime with
`OCTANT_ARTIFACT_ROOT` and `OCTANT_ARTIFACT_VERSION` set. The server verifies
every listed file before it opens the store, and reports that version on
`/health`, in a diagnostics export, and on the owner receipt. When the stamped
version is missing or unusable, the CLI still sets `OCTANT_ARTIFACT_VERSION`
to empty so a value inherited from the parent process cannot replace it. The
host treats an empty or over-long value as unset and reports the package
version a development script exports, or `0.0.0-dev` when that is absent. For checkout threads,
verified remote requests carry their principal through an async request scope:
the paired device may reach existing active checkout Projects without a desktop
workspace, while services retain thread, checkout, provider, and approval checks.
This admission ends on cancellation or dispatch completion. Local windows retain
their selected-Project restriction. A killed start can leave the
control secret with no receipt and no socket; the next acquire quarantines
that file and continues, and it checks the socket is still absent before the
move so a peer that bound in the meantime keeps the secret it just wrote. A start
takes over from a recorded owner only when its control socket does not answer
and its process is gone: the pid no longer exists, is an unreaped zombie (an
aborted owner whose parent has not collected it yet), or belongs to a process
with a different start time (a recycled pid, including one now held by another
user). If the process cannot be inspected, the owner counts as live and the
start refuses. An ownership failure names the code, the artifact path, and the
next step. The stale receipt is atomically quarantined beside its own data
files; socket and secret quarantine stay on the runtime filesystem. A separate
data mount must not turn verified stale-owner recovery into a cross-device
rename failure. Receipt identity checks and the receipt-first claim still
precede exposing the stale socket pathname.

**Memory pressure.** The server samples its own resident size and the
system's memory-pressure signal every 15 seconds (every 5 while pressure
lasts): the kernel's pressure level on macOS, and the available share of
`/proc/meminfo` on Linux, where under 10% reads as low and under 5% as very
low. A reading the platform cannot give is "unknown", which counts as no
signal, never as normal pressure. The host process counts as pressure on its
own once it holds its **memory limits**: low at the first, very low at the
second. The setting is Automatic by default, which is 2 GiB (4 GiB for very
low), or a quarter (a half) of a machine smaller than 8 GiB. Custom replaces
the pair with two sizes in GB of 1024³ bytes, the same unit as the default
(0.5 to 64, very low above low) that apply as
given on any machine, without the small-machine scaling: the person chose them
knowing what else the machine runs. The limits are a host setting in Settings ›
This computer, changed by a local window or a device the host's own person paired
(maintainer decision, 2026-11-12): `POST /api/host-control/memory-limits`
sits on the host-control surface, behind the `host.service.memory-limits`
action, which an unproved device and an agent grant are denied. The
private listener forwards host control (status, data map, service lifecycle,
backup, memory limits, retention and purge) for the product dispatch to judge,
and keeps the whole host's export on the host, which has no bound for a remote
caller. Each change is one journaled event
(`host-memory-limits.changed@1`) naming who made it, when, and the values
before and after; the `host_memory_limits_projection` row is rebuilt from those
events, and saving the values already in force records nothing. A pair that is
out of bounds or not ordered comes back as a refused outcome with a plain
message, never as a stored value. The guard reads the saved limits at every
sample, and a change takes a reading at once, so a new limit applies without a
restart; a limits read that fails falls back to Automatic and is logged, since
the built-in pair is the safe reading. The limits only move when the host eases
itself; they never touch a running turn or the system's own signal. On the
first low reading, when pressure rises, and
then at most once a minute while it lasts, the host eases itself in a fixed
order: it logs the reading, stops provider runtimes whose last lease ended and
sessions parked for reuse (the next turn starts them again), then trims caches
it rebuilds on demand (SQLite's page cache and, under Bun, the heap). A running
turn is never stopped; the report only counts how many were left running. The
host-control status carries a `memory` report (level, the host's size in
megabytes, the limits in force as set and as resolved for this machine, the last
relief as counts, and any unclean stop) and nothing named:
no provider, thread, or path. The renderer shows it as one dismissible, quiet
notice, only when the host stopped something, when
memory was very low, or after an unclean stop, and on Settings › Diagnostics in
the Health line and among the readings for support. The Memory limits control sits in its own Memory section on
Settings › This computer whenever the host reports memory: a select at the row's end
whose Automatic applies as it is chosen, and whose Custom opens two rows, Low
at and Very low at (the shared number field in GB), with an Apply custom
limits row holding Save, since a pair is saved together (a Save after the
select pushed it off the content edge). Dismissal is local to the
renderer. Nothing leaves the machine. The same status carries `lastBackup`, the
newest finished backup's time and size, read from the data directory when the
status is asked for and absent while there is none, with no name and no path, so
Settings › Data & storage can say how old the last copy is.

The host keeps `host-memory.json` in its data directory (owner-only: the last
pressure level, size, and time seen). Only a clean shutdown marks it clean, so
the next start that finds it unmarked reports the previous process as stopped
unexpectedly together with that last reading, without claiming a cause: a
crash from memory looks like an unmarked file with a high last reading, and
nothing more is inferred. The per-user service restarts a crashed host: the
launchd job keeps the host alive after any exit but a successful one (30
seconds apart), and the systemd unit restarts it on failure, which includes a
kill by signal. The Windows logon entry does not restart a crashed host
([Windows CLI](windows-platform.md#windows-cli)). A start that failed on configuration does not loop. No telemetry
is involved at any step.

**Background host and recovery screen.** In the installed Octant desktop app,
Settings > General > “Keep Octant running in the background” starts the host at
sign-in with no ordinary window. Its Octant icon appears in the macOS menu bar,
Windows notification area or Linux system tray. Closing the last window keeps
the host serving work and its already paired devices. Open Octant shows the
window on the running host, and Quit Octant uses the usual quit checks.
On macOS, “Open Octant at login” separately requests a visible window. Both
switches default to off and report the operating system's state. Only Octant's
own local windows offer them.

The desktop registers its installed executable with `--octant-host-only
--octant-background-service`. This launch skips the first-Nightly-window grace.
macOS uses the per-user LaunchAgent, Linux uses the installed AppImage or
executable in a systemd user unit wanted by the graphical session, and Windows
uses the current user's Octant logon entry. Launchd and systemd restart the
desktop host after an unexpected exit. Windows starts it at the next sign-in.
Turning off desktop startup takes effect at the next login.

Headless installations use `octant server enable` and `octant server disable`.
The Linux headless unit starts with the user's default target, including at
boot when the account has lingering enabled. On macOS the headless host
starts at sign-in through the user's LaunchAgent. After a restart, the host is unavailable until sign-in. Headless
services run without a desktop window or tray. Startup reuses the host's
existing listener, pairing and thread recovery rules.

For a [new permanent installation over SSH](hub-and-spokes.md#ssh-only-devbox-sessions),
`octant server start --create-service` on macOS and Linux requires no prior
service or runtime owner. Publish a complete, private descriptor exclusively.
If another descriptor wins, leave it alone. Enable and start only the
unchanged job. A loaded launch agent or an existing systemd unit in another
directory still owns the name, even when inactive. Verify systemd loaded the
new unit without unit-specific overrides. On macOS the launch agent starts
at bootstrap. Wait for the same authenticated service instance to finish
opening storage. Require an active, enabled manager and verify its supervisor
is the parent of the authenticated host process. Pending diagnostics are
never proof of readiness. This command does not pair a device. Ordinary
start and enable keep their existing behavior.

Linux headless units use `KillMode=mixed`. On stop, systemd sends SIGTERM
to the `octant server run` supervisor, which forwards it to the host and
waits for shutdown. An upgrade can retain a previous user unit that sends
SIGTERM to both processes. On intentional shutdown the Linux service keeps
its SIGTERM handler through process exit. Releasing host ownership lets the
updater stop the supervisor while the child is still exiting. The supervisor
also keeps its stop handler while closing the credential broker. A late stop
must not interrupt either cleanup step. Systemd can still kill processes in the
control group after the supervisor exits or the stop times out. Unexpected
failures retain their exit status and the existing restart policy.

The CLI waits up to 95 seconds for `systemctl --user stop` or
`disable --now`. This covers the default 90-second stop window and allows
time for systemd to return the result. The five-second limit on other
manager commands can interrupt a healthy stop if applied during an upgrade,
leaving the new version selected with its service offline. A failed stop
still blocks the next start.

When the managed host refuses to start and prints its refusal record, the
desktop opens a recovery window
instead of an error dialog and quit. The window is a static page with no
script that explains the refusal in plain words and offers only the actions
that refusal allows: for a damaged store, rebuilding from the journal and
restoring the last verified backup (after a separate native confirmation,
because a restore replaces what was recorded after the backup); otherwise
starting again or quitting. Both repairs run the server's own offline store
maintenance (`apps/server/dist/dbMaintenance.mjs` in the packaged app, the same
code as the `db:*` scripts) under exclusive ownership, so the authority and
integrity rules are the store's own. An unfinished local data removal offers
neither repair. Starting again relaunches the app. Every recovery screen also
offers "Save support bundle…": the host's bundle route is unreachable while the
host is down, so the desktop builds the same bundle layout itself from the two
sources that live in files, the local crash records and the host's service log,
marks every other section not available, and writes it owner-only to the place
the person picks in the native save dialog. Nothing is journaled for that save,
because the journal is what may have refused to open; nothing is sent.

<a id="putting-a-backup-back-from-settings"></a>
**Putting a backup back from Settings.** Settings › Data & storage › **Restore**
offers the same repair while Octant works. The window only asks, and names no
backup: the desktop main process stops the host it runs, holds every start,
runs the recovery screen's offline `restore --confirm`, starts the host again
whatever that answered, and reloads every window once the backup is back, since
all of them show the store that was replaced. A refusal changed nothing, and its
message is shown in the row. It is offered only where the desktop app owns the
host: never on a client of another host, in a browser, on native Windows (whose
store the maintenance command does not open), or while the background service
runs the host, which this app may not stop. Every restore, from here, the
recovery screen or the command line, puts back the newest finished backup,
whichever name it was given: the one the status and Settings speak of. The
backup taken before a migration is not one of them.

**Local crash records.** When the desktop-managed host exits without being
asked to (the supervisor's unexpected exit, or an exit before it was ready),
the desktop writes one owner-only JSON file to `crash-records/` in the host's
data directory: the time, the process (`host` or `desktop`), how it ended
(`exit code N`, `signal NAME`, the unhandled error event kind, or the host's
refusal category), and its last output lines from the redacted stderr tail.
Every string is redacted again on write and the home folder becomes `~`; the
newest 20 records are kept. The desktop writes the record for a desktop-managed
host because a host that crashed cannot be trusted to. Records never leave the
machine except inside a support bundle the person saves. Native crash dumps are
not collected: they carry process memory no redaction can sweep. A host that no
desktop watched (a background-service host, or the native Windows host, whose
owned profile the desktop does not write into) keeps its own record at its next
start: when `host-memory.json` shows the previous process ended without a clean
stop and no `host` record exists at or after that process's last reading, the
host writes one with `stopped without a clean exit` and the last memory reading,
through the same code on every platform. A record a watching desktop or the
unwatched host's process error net already wrote for that exit is reused, not
doubled. The next start's "Octant stopped unexpectedly" notice names the record
kept for that exit (how it ended and when) and says Save diagnostics includes
it; host-control status carries it as `memory.previousStop.crashRecord`, with no
path or output line. See [Persistence: startup repair](journal-and-replay.md#diagnostics-recovery-and-reads).

**Last-resort process error net.** Both the server (`host`) and the desktop main
process (`desktop`) install one shared process error net at startup
(`@octant/host-runtime/process-error-net`). Any `uncaughtException` or
`unhandledRejection` logs a bounded, secret-redacted cause (replacing the home
folder with `~` and keeping the summary plus top stack frames inside the
desktop's 5-line / 1,000-character stderr tail) synchronously to stderr, guards
against re-entrant crashes, and exits non-zero (`1`) so the supervisor (desktop,
launchd, or systemd) restarts the process cleanly instead of leaving in-memory
state undefined or opening Electron's blocking error dialog. A desktop-managed
host relies on the watching desktop to write the host crash record from stderr
on exit so records are not doubled; an unwatched POSIX host and the desktop main
process itself also write a best-effort synchronous redacted record to
`crash-records/` before exiting. Outside an explicit shutdown, every unhandled
error event exits non-zero. Only a closed, reviewed list of benign teardown
errors (`ERR_IPC_CHANNEL_CLOSED` and Electron's `"Object has been destroyed"` /
`"Render frame was disposed"` wrapper races) is absorbed, and only while the
process is already shutting down (logged as a redacted teardown diagnostic).
Closed parent stdio pipes (`EPIPE` on `process.stdout` or `process.stderr`) are
absorbed directly on those streams so logging cannot crash the process, while
child-process stream errors (`stdin` `EPIPE` on a dead child in providers,
terminals, MCP servers, file/device helpers, and CLI ports) route to their
owner's cleanup rather than relying on the global net. `bun run style:check`
refuses any other `uncaughtException` or `unhandledRejection` listener
registration in shipped code outside that single module.

## Troubleshooting without the desktop

The startup and recovery screens name `octant diagnostics triage` on
macOS and Linux. Nightly names `octant-nightly diagnostics triage` only
on macOS, where it ships that CLI.
Run it in a terminal outside Octant. It prints the [same brief](settings.md#save-diagnostics)
for the person to edit before sharing. `--report` prints a bug report.
`--include builds,system,providers,crashes` selects any subset of the four
groups, all by default. `--include none` leaves just the guide. A live local
host answers a short-lived CLI window through its authenticated diagnostics
preview. With no usable host, only the platform, architecture and counts
from readable local crash records are available. Report unavailable sections
explicitly. Never start a host, create a missing profile, open the journal,
repair, export, contact a model or send a report.

Identify the desktop from its local update state and the host from its own
reported version. The terminal cannot attest to the desktop version. A
release bundle can carry a source stamp when the release job's explicit
source commit, or the release event SHA in its absence, exactly matches
the clean build checkout. A rollback must match the source it rebuilds.
When a release version was supplied at compilation, it must match the
component's reported version. A headless binary compiled before packaging
can attest only to its own source, independently of the launcher's version.
Never infer a commit from a version, another component or a runtime
checkout. Show the immutable source address as text and fetch nothing.

## Data folder location

Octant's host keeps its data in one folder: `~/Library/Application
Support/Octant` on macOS and `$XDG_DATA_HOME/octant` (by default
`~/.local/share/octant`) on Linux, unless another is chosen. Settings › Data &
storage › **Data folder** moves it to another folder or disk (maintainer
request, 2026-12-16: the data had filled an internal SSD that an external disk
could relieve), and first run offers the same move under Optional setup
([Start screen](start-screen.md#first-run-data-folder)). It is offered in
Octant's desktop app on macOS and Linux;
Windows keeps its data in the native profile folder and shows no Data folder
row, and Nightly's own test data is not affected.

On a Mac the row also shows the folder in Finder. That request carries no
path: the main process reveals the data folder it opened, so a renderer can
never ask it to reveal another folder, and Nightly, which never shows the
row, has no such request.

- **Where the choice lives.** `~/.octant/data-location.json`, outside every
  data folder, so the desktop, the `octant` command and the background service
  read the same choice before any of them opens a folder.
  `@octant/host-runtime/paths` reads it whenever no `OCTANT_DATA_DIR` names a
  folder; `OCTANT_DATA_DIR` still wins for its own process, and while it names
  the folder Settings shows it and moves nothing. A chosen folder is laid out
  like one `OCTANT_DATA_DIR` names (`config` and `state` inside it), which is
  how the desktop's own host already sees every folder.
- **Choosing.** **Move…** opens the system folder picker. The data goes into
  the picked folder when it is empty, otherwise into an `Octant Data` folder
  inside it (not `Octant`: `~/Octant` is the host's default folder, so picking
  the home folder would put folder and checkout threads without a Project inside the data).
  The top of a disk always gets that folder, because on Linux the empty folder
  a disk mounts on stays when the disk is gone. The desktop refuses a folder
  inside the current data folder or holding it, one that already holds files,
  one reached through a symbolic link, one owned by another account, one on a
  disk that cannot keep a folder private (owner-only 0700: exFAT, FAT and many
  network shares cannot; the desktop sets two modes on a probe folder and reads
  both back, because macOS 27 reports every folder on a FAT32 disk as 0700
  whatever it is set to), and one
  whose disk lacks room for the data plus 1 GB. It also refuses while a
  service set up with `octant server install` names the current folder with
  `OCTANT_DATA_DIR`: that service would go on starting a host on the old
  folder, so the person removes it, moves, and sets it up again. The desktop's
  own background service names no folder and follows the move. The
  confirmation names the size, the destination and the free space, and says
  the old folder stays. The window never sends a path: the desktop main
  process runs the picker and moves to the last folder it accepted. On a disk
  set to ignore ownership, as macOS sets external disks by default, every
  account sees the folder as its own; Settings says so.
- **Moving.** Settings only records the destination and relaunches through
  the usual quit checks, as a launch with a window even when the background
  service started the Octant that asked (on Linux, from the AppImage file). The next launch with a window makes
  the move before the host or any window opens the data; a host the
  background service starts never makes it. The move first takes Octant's
  single-instance lock in the old folder's window storage, so an Octant that
  is still open, or a second launch, cannot run beside it: the open one shows
  its window and the move waits for the next launch. It waits up to 15
  seconds for a host that still owns the old folder (by its owner receipt) and
  otherwise refuses. It then claims the destination by writing a marker into
  it first: a folder it makes is new, and a folder that already exists must
  still hold nothing but an earlier move's marked leftover, or the move
  refuses and leaves it alone. It copies every file with its permissions and
  times (links as links; sockets, Chromium's process-lock links, the marker
  and the old host's owner receipt stay behind: the receipt names the old
  folder's host id and socket, so a host on the new folder could not verify it
  and would refuse to start), compares each copied file's size with its original, and only
  then stores the new folder, with the old one recorded as the previous
  folder, and relaunches on it. Its window shows the bytes copied and
  **Cancel**, which takes effect up to that switch and relaunches on the old
  folder. A refusal, a failure or Cancel removes what the move put into the
  claimed destination (making read-only folders, such as installed extension
  packages, writable first; a file the person saved there meanwhile stays) and
  forgets the pending move, so no launch keeps retrying it; nothing in the old
  folder changes. A partial copy Octant cannot remove is named in
  the window rather than reported as gone. That launch keeps its browser files
  in a temporary folder and leaves the compiled-code cache off, so nothing
  writes into the folder being copied. Processes a stopped host left behind
  are not waited for, and the owner receipt is read only before and after the
  copy, so a host that starts and stops again during it goes unnoticed; what
  they write stays in the old folder.
- **The old folder** stays where it was. Settings lists it as **Previous data
  folder** with **Move to Trash…**, after a confirmation and refused while a host
  owns it. Only the recorded folder is ever moved there, never the one in use.
- **A missing folder.** A chosen folder is never made at start-up. When its
  disk is not connected the start is refused with its path and "connect that
  disk", instead of opening an empty folder in its place that would look like
  lost data. A location file that is not a small regular file holding only the
  known fields, each an absolute path, refuses the start the same way and
  names the file.
- **What stays.** Worktrees (they have [their own
  location](code-worktrees.md#repository-identity)), files in Projects, the
  default folder (`~/Octant`), Keychain and Secret Service items, and the
  service logs in `~/Library/Logs/Octant` stay where they are. Scratch folders
  made after a move go to `<data folder>/scratch-folders`, as for any data
  folder that is not the usual one; earlier ones stay in `~/.octant/scratch`.
  On Linux the usual layout keeps `octant` command settings and state in
  `$XDG_CONFIG_HOME/octant` and `$XDG_STATE_HOME/octant`; a chosen folder keeps
  them in its own `config` and `state`, so a policy set with `octant server
  disable` must be set again after a move.
  Nightly reads Octant's chosen folder for its overlap check and its import.

## Host-owned folders outside the data directory

The host makes one folder tree of its own outside its data directory:
`~/.octant/scratch`, the [scratch folders](workspace.md#scratch-folders) of
threads started with No Project, while the data directory is the platform's
usual one; a host with another data directory keeps them in
`<data directory>/scratch-folders`. `@octant/host-runtime/paths` resolves it
(`resolveScratchRoot`) and checks it before each use (`prepareScratchRoot`):
no symbolic link on the path below the person's home folder (resolved first,
since on some Linux systems `/home` is a link), each folder it makes 0700, and
the root, its parent and each new folder owned by the person and the first
two not writable by others. It is made on first
use, not at host start. Beside it, `~/.octant/data-location.json` holds the
[data folder location](#data-folder-location) when one was chosen.

Inside the data directory the host keeps one more private tree, made and
checked the same way: `runtime-scratch/<thread id>`, a thread's
[provider runtime scratch](runtime-claude.md#runtime-scratch).
`prepareScratchRoot` makes and checks each thread's folder before the turn that
uses it: no symbolic link below the home folder, the folder and
`runtime-scratch` 0700, owned by the person and not writable by others. The
name must be a thread id (a UUID). The host data map lists the tree as Provider
runtime scratch (maintainer request, 2026-12-13).

## Host resources

**Host resources.** `GET /api/host/resources` is a read-only snapshot of this
host's load: CPU use averaged over a short sample of the process's CPU times,
used and total memory, the core count, and used and free space on the volume
that holds the data directory. Memory counts as used only when a program could
not be given it, so cache the system can take back is not: Linux leaves
`MemAvailable`, macOS counts app, wired and compressed memory as used (from
`vm_stat`), and other platforms report their own available figure. When the host can read them it also reports
network and block-device throughput (bytes per second between its last two
samples, so absent on the first), the busiest GPU's utilisation, and battery
level with charging state; each is omitted when unreadable. Linux reads
`/proc`, `/sys/class/drm` (AMD `gpu_busy_percent`), `nvidia-smi` for NVIDIA, and `/sys/class/power_supply`;
macOS reads `netstat`, `ioreg`, and `pmset`; other platforms and GPUs report
none. The disk figures are omitted when that volume cannot be read. The snapshot names no path, no user, and no process. The server
keeps one snapshot for about five seconds. The local owner always receives it.
A paired remote device with an active session receives it under the same
`project.overview.read` action as the Project overview reads; an
unauthenticated caller is refused, with no figures in the refusal. The route
also compares the device's host identity with this host's, but every paired
device row on a host carries that host's own identity, so the comparison does
not separate one paired device from another. A server Project's server is read by
`GET /api/server-projects/resources?projectId=`, which runs one fixed
read-only script over that Project's SSH connection and answers the same
snapshot, for a local window or a paired device (maintainer decision, 2026-11-12;
built for a device the host's own person paired, which shows it in its own
Vitals), and Linux servers only.
The Computers card
reads the route only while the card is on screen and the window is visible,
about every ten seconds, at most one read per host at a time and each abandoned
after five seconds, and does not poll in the background.

## Local work resource limits

Settings › This computer › Computer resources controls admission of new local work
on this host, and Settings › Limits holds how many agents run at once. It is separate from the host-process Memory limits relief setting.
Automatic is the default; Manual uses the person's ceilings without load-based
adjustment; Pause holds new managed commands and helper agents. Running processes
are not suspended or killed. Existing per-operation Stop controls remain available.
Turning Automatic limits on or off applies at once to work that has not started
and never stops running work. Numbers that are not saved yet are not sent with
it, or with Pause, Resume or the keep-awake choice. Saving numbers while new work
is paused leaves it paused: only Resume starts it again (2026-12-29). Pause
and Resume are one button, held while its press is saved. A press within half a
second of the label turning does nothing, however long the answer took, and
neither does Enter held down, so a double click never undoes itself; every later
press counts (2026-12-29).

The host journals the policy with its managed-agent settings aggregate and checks
its version on writes. Only the host's own person changes it or reads
`/api/agent-run-settings/resources`: at an authenticated local window, or on a
device that person paired, whose change is journaled with the device as the
actor (maintainer decision, 2026-11-16; built). An unproved device is refused. Old journals without a policy use Automatic.
The panel shows hardware, last sampled load, effective ceilings and waiting/running
command counts, with an explicit Refresh; it does not poll while closed.

Automatic uses available CPU cores, system-wide CPU time deltas, one-minute load
and system memory capacity. Linux uses `MemAvailable` (including reclaimable cache);
macOS uses kernel memory pressure, never free-page counts. The initial ceilings are four command groups, four total
worker slots and four managed helper agents, with a 60% CPU admission target and
20% RAM reserve (at least 1 GiB). The person may choose 1–16 for each ceiling,
20–90% for CPU and 10–50% for RAM. Each estimated unit needs a core and 1 GiB
above the memory reserve where available bytes are measured. On macOS, normal
pressure permits the hardware estimate (total RAM minus reserve); warning or critical
pressure holds new work. The smallest of CPU headroom, runnable-load headroom,
and memory headroom reduces the ceilings. Fewer than one memory unit, CPU at or
above its target, or runnable load at or above the target core count holds new
work. Missing readings admit only one command/worker/helper, except that known pressure
stays held until valid healthy readings return. A recovered host
must remain healthy for five seconds before admission resumes. Readings are
cached for two seconds. Memory reuses the existing host memory guard sample
(5–15 seconds, stale after 30 seconds), including its bounded macOS sysctl;
the resource budget launches no additional monitoring subprocesses;
queue retries run only while work waits. These are conservative heuristics, not
hard CPU/memory quotas, thermal measurements or predictions of a tool's peak RAM.

Repository tests, local worktree preparation, scaffolds and the Octant Harness's
shell ports share one host budget. They reserve worker slots atomically before
launch, bound each wait by the operation deadline alone, retain cancellation
(the queue's earlier 30-minute refusal went under
[Octant adds no restrictions of its own unless Strict is on](approvals.md#approval-policies); built),
and recheck ordinary authority after waiting. The queue has at most
128 entries. Worker slots are divided across the allowed command concurrency,
so separate Projects do not each get a full worker pool. A confirmed exit releases
the reservation; uncertain cleanup retains it until host restart/reconciliation.
A repository test a person started says that it waits and why, waits until it is
cancelled, and takes nothing of that wait from its own time limit, which counts
from when its command starts. Queue expiry or saturation reports an unavailable launch, never successful work.
Managed helpers also obey the adaptive host ceiling in addition to their existing
per-thread/host limits; a resource waiter is retried without requiring another
helper to finish. Settings changes affect subsequent admission, not already
reserved work. Closing the host cancels pending resource waits and timers.

Managed commands receive `VITEST_MAX_WORKERS`, the older thread-pool maximum/minimum
variables, and `CMAKE_BUILD_PARALLEL_LEVEL`. Claude and Codex runtime launches
receive conservative worker defaults divided across the configured helper ceiling.
These are cooperative settings: supported Vitest versions honor them; other
runners, shell scripts overriding their environment, native CLI delegation,
terminal sessions, arbitrary grandchildren and externally launched processes are
not hard-limited. Native runtime/session admission and OS-enforced descendant
quotas are not built. The panel states this boundary rather than claiming control
of all Node processes. Existing host memory relief still stops idle reusable
provider runtimes and trims caches under pressure.

## Keeping the computer awake while agents work

While agent work runs, something keeps the computer from sleeping so idle
system sleep does not cut off in-flight work. A host the desktop app owns relies
on the desktop's hold: the desktop app (`apps/desktop`) holds a single
`prevent-app-suspension` power-save assertion (`powerSaveBlocker.start('prevent-app-suspension')`),
and the renderer holds none (maintainer decision, 2026-11-19; built). A host
that runs without the desktop app (`octant server run`, a background service or
a web host) holds its own inhibitor (maintainer decision, 2026-12-07; built). An
attached desktop app may hold its own too; both follow one policy. Neither ever
prevents display sleep, and neither needs a privileged helper: no `sudo`,
polkit, sudoers change, UAC elevation or Windows service.

- **Signal:** The local host serves `GET /api/desktop/agent-work` on loopback
  for the desktop bridge principal alone (`x-octant-desktop-secret`, no `Origin`,
  no forwarded remote principal, no Nightly native-main token). The response
  carries only the effective keep-awake setting, running counts by kind (active
  turns, running child runs, and running coordinator
  workers), the earliest enabled routine `nextDueAt` (or `null`), and the host's
  observation timestamp — never thread titles, routine names, or paths. The
  desktop polls it every 5 seconds while attached to a running host. The host's
  own hold reads the same counts in process every 5 seconds.
- **When held and released:** The hold is taken as soon as any turn, child
  run, or coordinator worker is running, or an enabled routine is due within the
  next 5 minutes. It is released 60 seconds after the last work ends so a gap
  between turns does not drop and re-take it, with no setting for the delay, and
  released immediately when the desktop quits or the host stops or the setting
  becomes Never. Under While on power, the desktop's hold is released as soon
  as the computer switches to battery; the host's own hold within 30 seconds
  (see below).
- **Setting and authority:** The choice (`Always` default, `While on power`,
  `Never`) lives in the host resource policy inside the journaled
  `agent-run-settings` aggregate (Settings › This computer › Computer resources ›
  **Keep the computer awake while agents work**). Changes are journaled with who,
  when, and the old and new values, and are admitted only from a local window or
  a device the host's own person paired (`actsAsHostPerson`); an unproved
  or restricted device is refused. Journals without a choice read `Always`; a
  saved choice is kept.
- **The host's own inhibitor:** On macOS the host runs
  `/usr/bin/caffeinate -i -w <host pid>`, which ends with the host. On Linux it
  runs `systemd-inhibit --what=sleep --mode=block` around a `cat` that reads a
  pipe, and release closes the pipe. It passes no `--no-ask-password`, which
  systemd 252 and 255 (Debian 12, Ubuntu 24.04) refuse. It runs with no
  terminal and no polkit agent, so nothing can prompt; if logind refuses the
  lock, `systemd-inhibit` exits and the holder reads `unavailable` and backs
  off. The inhibitor's stderr, and any stdout it printed before holding, is
  kept (at most 2 KB each) and written to the host's log when a hold fails or
  ends on its own. Inside WSL (a kernel release naming
  Microsoft, read from `/proc/sys/kernel/osrelease`, not the environment, since
  a systemd unit lacks the WSL variables) logind cannot keep Windows awake, so
  the host runs the Windows hold through `powershell.exe` by WSL interop on
  `PATH`. On Windows the host runs Windows' own PowerShell by absolute path from
  `SystemRoot`, with Windows' own system variables (as the full-access shell
  gets them) and none of Octant's secrets, which calls `SetThreadExecutionState(ES_CONTINUOUS |
  ES_SYSTEM_REQUIRED)` (never `ES_DISPLAY_REQUIRED`), says it holds, and waits
  for the host's process to exit; release ends that PowerShell, and Windows
  drops the hold when it exits, so a host that dies releases it too. Under WSL
  the host's process id is a Linux one, so the hold reads its stdin until
  release or the host's death closes it. PowerShell runs with
  `-InputFormat None`, because Windows PowerShell 5.1 otherwise reads a
  redirected stdin as input before running the command and never says it
  holds. Other platforms report `unavailable`.
- **Battery and platform limits:** On the desktop, `While on power` reads
  Electron's `powerMonitor.isOnBatteryPower()` and watches `on-ac` and
  `on-battery` events. The host's own hold reads battery state only under
  `While on power` while work runs, at most every 30 seconds, so a switch to
  battery releases it within 30 seconds: `pmset -g batt` on macOS; on Linux
  and WSL, a `/sys/class/power_supply` battery of the computer itself (type
  `Battery`, scope not `Device`, so a wireless mouse's does not count)
  reading `Discharging` while no mains supply is online; and Windows'
  `SystemInformation.PowerStatus.PowerLineStatus` on Windows (`Offline` is
  battery), read from a shipped assembly so no C# compiler runs. Inside WSL,
  `/sys/class/power_supply` usually lists no battery, so a WSL host counts as on
  power. When battery state cannot be read, the computer counts as on power. A hold that does not
  start (on the desktop, `powerSaveBlocker.isStarted(id)` is `false` after
  `start`, or `start` throws; on the host, the inhibitor does not start, or
  ends while held) reports `unavailable`, never `active`, and is tried again
  while work continues: after 5 seconds, then with a doubling wait of at most 10
  minutes. A hold that lasts 30 seconds resets the wait; one that ends sooner,
  as `systemd-inhibit` does when logind refuses the lock, keeps it growing. Live status lines in Settings are
  built strictly from work counts (for example, `Kept awake: 2 turns running` or
  `Kept awake: routine due soon`) and never include thread titles. A window
  with no desktop bridge shows the host's own status from the resource snapshot
  (`GET /api/agent-run-settings/resources`, answered only to the host's own
  person), as of the last load or Refresh load.
- **Out of scope:** Closed-lid operation, Low Power Mode switching, privileged
  helpers or sudoers changes, Wi-Fi recovery, and pausing other apps.

## Draining before an update

An update Octant runs on another computer over SSH can ask it to drain first
([Linked computers: adding a computer over SSH](hub-and-spokes.md#adding-a-computer-over-ssh)).
`octant server drain --wait <minutes>` (1 to 60) asks that computer's own host,
through the CLI's local control session and `POST /api/host-control/drain`,
to refuse new turns and let running ones go on. The host decides admission,
never the client:

- **New turns.** The turn admission every text thread send, folder turn and checkout turn
  asks before it starts, the one a paused harness session answers, refuses
  with "This computer is about to update. Try again in a few minutes." A
  subagent's result delivered to its parent is refused the same way.
- **Routine runs.** The dispatcher starts none: a due run waits as dispatching
  with no thread, and the scheduler's lease recovery offers it again once the
  drain lifts or the updated host starts.
- **Running turns** go on, with what they started. Nothing in the drain
  cancels a turn; only the update's stop does, after the wait or at once when
  the person chose Stop now.

The host counts running turns from the start and end every thread reports for a
turn, one per thread. A prepared turn counts from its final acceptance; one
that ends before its provider starts (a spend ceiling refusal, a failed
journal write) releases that acceptance, which forgets only its own
registration, never a later turn's on the same thread. A drain that begins
while a due folder wake-up prepares its turn refuses it as busy, so the wake-up
is offered again once the drain lifts. The CLI reads the drain once a second and prints
`drained` once no turn runs, or `timed-out` with the count still running once
the wait passes. The drain keeps refusing until the host stops, `octant server
drain --lift` lifts it (an update that fails before its swap does), or five
minutes after its wait ended, which lifts a drain whose update never came
back. It lives in the host process and journals nothing: a restart admits
turns again, and restart continuation resumes the turns a stop cut off. Only
the host's own person drains (`host.service.drain`, beside
`host.service.stop`: a local window, or a device that person paired), and the
private listener does not forward the route, so in practice that computer's own CLI is the caller. A text thread Retry or resumed attempt, a context compaction, and
helper-agent starts, follow-ups, retries, and resumes are also refused while
draining, and queued helpers wait until the drain lifts.

## Development loop

Use Node 24 or later with the Bun version pinned in `package.json`. The
`.node-version` selects Node 24 for local development and CI test jobs. The
merge queue and manual CI runs repeat the web and server unit suites on
a pinned Node 26 release. A pull request leaves that to the queue, which
runs it on the commit that lands.

CI, its shared scope check and the visual checks give checkout one minute.
A failed or timed-out checkout gets one more attempt with the same inputs
and a two-minute limit. The retry must succeed before the job can use the
source. A skipped checkout or a cancelled job gets no retry. These limits
cover the whole checkout because a slow fetch can keep making progress
without reaching Git's low-speed threshold. They leave test budgets alone.

The Ubuntu sandbox and desktop jobs [install their packages](../../scripts/ci-install-ubuntu-packages.sh)
using the runner image's APT indexes first. This avoids downloading fresh
indexes on every run and can select an older package version. If installation
fails, the job refreshes the indexes without translations and retries the same
packages once. A failed refresh or retry fails the job.

The long suites are split into shares across machines so that no job takes
much longer than the others, since the slowest one decides how long a merge
takes. The web, server unit and serial server process jobs assign the slowest
files first, using
[recent file timings](../../scripts/ci-test-shards.ts) and a setup estimate
for each test environment. Vitest still discovers every file, including new
ones without timings. Each runner computes the same assignment from the
checkout. Each Node version has one dedicated App runner. It runs the two
App files in separate workers so each has its own DOM and mocks. When a
suite outgrows its shares, count extra shares against the machines the
account may run at once.

On a ready pull request, [CI](../../.github/workflows/ci.yml) always runs
the static checks, typechecks and build. It checks commit identities in a
separate required job on the PR and again on the queued squash.
[Test selection](../../scripts/ci-scope.ts) verifies that the checkout
matches the event's merge SHA and its second parent matches the PR head.
GitHub can merge against a newer base than the event names. Compare the
merge tree with its actual first parent to exclude unrelated changes on
`main`. Count both sides of a move and follow workspace dependencies to
consumers. Keep direct file reads across workspaces and tests of specification
text in the selector alongside their tests. Ordinary documentation and
changes to the renderer and prompt budgets or the module wiring check
are covered by the static job. Shared tooling, dependency manifests, unknown
paths and uncertain diffs select the full suite. The required check accepts
a skipped suite only when the plan omitted it. Merge queue and manual CI
runs always select all suites. The isolated download permission fixture
uses a synthetic client and runs on changes to its renderer, styles,
shared packages and tooling.

[Packaged macOS](../../.github/workflows/packaged-macos.yml) builds one
fresh unsigned app for the selected Browser and Canvas checks. Each uses its
own copy, data and evidence. A change to shared packaging or the smoke
launcher runs both checks. A change to the Canvas seed, or to the Canvas and
Settings screens the check walks through, runs Canvas alone.
Canvas always drives Settings through the native controller. Manual runs
can select either check or both. Folder confinement retains its own workflow.

The macOS checks run on up to three Macs. The first runs tab recording
and desktop tests. The second runs the Nightly client alongside the native
file helper checks, then the scripts suite. The third runs desktop typecheck,
native Browser and export checks, then Canvas containment alongside the
macOS server probes. Before timing the full nine-second observation, the
Canvas containment check allows up to 30 seconds for the page to send a
heartbeat and paint a frame. Missing either signal or closing during
observation fails the check. The required check compares all three with the plan.
Nightly and the scripts suite run whenever macOS checks run. Desktop changes
add typecheck, desktop tests and native Browser checks. Server changes add
the upload, file helper, export and macOS server probes. Either runs Canvas
containment. Changes under `apps/desktop/native/` run both groups because
the server uses desktop helpers for confinement. These Macs and the native
sandbox Mac install dependencies directly from the frozen lockfile. Restoring
the full Bun cache took longer than installing directly. The pinned Electron
binary retains its own cache.

```sh
bun install --frozen-lockfile
bun run dev        # Vite renderer + Electron with hot reload; server spawned from source
bun run verify     # paths:check, wiring:check, ui:check, style:check, decisions:check, fmt:check, lint, typecheck, test, build
```

- Native CI checks first use Electron's unchanged installer. If its upstream
  release download fails, the CI-only recovery fetches the same installed
  version, platform and architecture through the official GitHub release API,
  verifies its archive against the installed package's checksums, and populates
  the ordinary public Electron download cache, including the checksum manifest.
  The normal installer then verifies and installs it. Its bounded installer
  process control uses an owned process group on macOS and Linux, and the held
  Node child process on Windows. The pinned Windows installer and native
  extractor do not spawn helper processes; cancellation joins that process
  after bounded termination, without selecting a numeric PID or process group.
  Unsupported hosts refuse before spawning. Windows CI checks real cancellation,
  the shared recovery boundaries and the installed pinned Electron runtime in
  an isolated runner dependency folder. Recovery refuses custom
  targets or mirrors, forwards API authorization to GitHub's API only, and
  changes no runtime trust, packaging or release behavior.
- Two stalls are logged once per occurrence so the next one is visible: a
  SQLite statement slower than `OCTANT_SLOW_STATEMENT_MS` (default 20) logs
  its SQL shape and duration, never bound values, and an event-loop lag over
  `OCTANT_EVENT_LOOP_LAG_MS` (default 100) logs the lag. Both log lines are off
  under tests unless the variable is set. The diagnostics export carries
  `hostHealth` counters (a version 2 or 3 packet) since process start: slow statement count and worst
  duration, lag event count and worst lag, in milliseconds, with no SQL text or
  route names.
- `bun run dev` starts Vite for `apps/web` and launches Electron against it.
  Renderer edits hot-reload; server edits apply on the next relaunch. On
  startup the dev script rebuilds `apps/desktop/dist/entry.mjs` whenever
  `apps/desktop/src` is newer, so `apps/desktop/src` edits need only a
  restart of `bun run dev` rather than a manual
  `bun run --cwd apps/desktop build`. It rebuilds the Canvas preview page
  (`apps/web/dist/canvas-preview/`) the same way whenever `apps/web` or the contracts, domain or theme packages
  are newer,
  and hands the host it starts `OCTANT_WEB_DIST_PATH=apps/web/dist`, so an
  agent's Canvas preview returns a picture on a development host; `octant web
  --dev` does both as well.
- The server is composed by a root in `apps/server/src/server.ts` that calls
  the per-area wiring modules under `apps/server/src/wiring/` in a fixed
  order, and every module declares the reach it has as a `Pick` of the
  upstream modules' wiring types. The order is the dependency order: a value
  that depends on persistence and options alone is built first
  (`foundations`, `harnessState`, `workRequestState`), an area that holds
  per-window state registers its revocation with the authority, and an area
  that reacts to another's change subscribes to it (GitHub sign-in, pull
  request refreshes, harness questions, a person's harness pause stopping a
  folder goal loop, a text thread's attachment purge and tools) instead of holding it.
  A value written at runtime has one owned holder with a read-only accessor:
  the access each running folder turn holds is recorded in `workRequestState`,
  written by the folder turn service and read by the native harness, and the
  checkout runtime's running turns are kept in a registry the authority area
  builds and reads a running turn's posture from. The gateway and listener
  the remote area rebuilds at runtime live in that area behind `remoteHost`.
  The checkout runtime is built from the checkout thread and device areas, which also need
  it: the checkout area hands over a builder for the checkout service, which asks the
  runtime for fork points and merge-backs, and the device area hands over a
  binder for its context resolvers and routes, which ask the runtime to check
  a device action's approval. The runtime's area calls both once the runtime
  exists, so every approval and fork answer still comes from the runtime. Canvas is built right after
  the checkout area, from the folder artifact projection (a foundation) and the
  image jobs the providers area owns, so text and folder threads, and the checkout runtime
  take its agent tool port as a value. Agent runs come before it: Canvas adds
  a managed child's Canvas tools through the agent-run area's tool
  contributions, and the agent-run routes are built where they are
  dispatched, with the Canvas snapshot. Thread hand-off, which writes a
  Canvas from a thread export, is built with thread export in folder threads. The
  native harness is built right after the providers area and before checkout threads:
  its lead fallback lives in the providers area, beside the driver options it
  builds drivers from and whose lead hook asks it; the harness owns the
  per-turn hooks every binding's turns pass through; it adds a managed child's
  harness tools through the agent-run tool contributions, ahead of Canvas;
  it reads a running checkout turn's posture the way the authority does; and the
  checkout runtime subscribes to a session leaving recovery. An agent run reads
  its text parent through the same persistence-only read `FolderlessThreadService.read`
  uses.
- No module assigns a value after another has captured it (the composition
  root has no late cells). One forward reference remains, and
  `bun run wiring:check` pins its number so one can be removed but not added:
  dependency getters marked "Wired by wireX; read only after startup", which
  read a value a later module creates per use. Each marks a cycle between
  areas that needs a seam of its own to remove (text threads and the checkout runtime
  against folder and text threads' thread-mention and Side Chat reads, and agent runs
  against the provider driver options); lower the ceiling in
  `scripts/check-module-wiring.ts` in the change that removes one.
- A headless Linux station: `octant server run`, then `octant web` (or
  `octant web --dev` for Vite), run as the OS user that started the host so
  it can read the bridge secret and mint the browser's launch link. Linux requires `bubblewrap` and Git 2.36 or
  newer; without `bubblewrap`, folder and checkout fail closed. Stored provider
  credentials also need an unlocked freedesktop Secret Service session and
  the `secret-tool` client; without them the host still runs text, folder and checkout threads but reports its secret store unavailable. ADE and other boot-managed hosts should run
  `scripts/ade/start-secret-service-session.sh` on each start so the session
  bus and keyring are live (never a snapshotted socket path alone). The start
  script writes `~/.config/octant-host/session.env`; when `start` and
  `server run` are separate processes, source that file in the server-launch
  shell before the host — start-script exports do not cross the subprocess
  boundary. Until a Cloud Agent Saved environment executes the `start` hook,
  run the script manually and source `session.env` the same way. Provider
  CLIs are ordinary host binaries: install one to a user-writable path such
  as `~/.local/bin` and point the provider instance at that absolute path.
- `octant web --dev` changes only the renderer: it starts Vite and attaches it
  to the canonical Machine host. Browser QA and Electron share the same store,
  Projects, threads, and live journal. Destructive tests use an explicit
  `OCTANT_DATA_DIR`; development mode never creates an implicit profile. The
  Vite page is not the host, so the tab remembers the `serverUrl` it was
  launched with (per renderer origin, in tab session storage, judged again like
  a typed address); a reload or in-tab navigation that loses the query keeps
  its Machine instead of reading the Vite origin as one.
- `bun run package:desktop` packages the peer Machine for the build host:
  `out/Octant.app` on Apple Silicon macOS, or an unsigned
  `out/Octant-<version>-linux-x64.AppImage` on x64 Linux (with
  `out/Octant-linux-x64/` kept for inspection). Linux packages skip Darwin
  helpers. The macOS Keychain, Code-file, and device Swift helpers explicitly
  target `arm64-apple-macos14.0`, so a newer compiler host cannot raise their
  deployment target. The Code-file, device, and speech helpers share a module
  cache under the physical temporary directory so Swift always sees one path
  to each compiled module. A dogfood AppImage is not code-signed. Its launcher preserves
  Chromium's sandbox and lets Chromium refuse when the host cannot establish
  it; it never adds `--no-sandbox`. A separate `unshare` executable has a
  different AppArmor identity and is not a prerequisite probe for Octant.
  On restricted Ubuntu hosts, direct packaged acceptance requires an
  administrator-reviewed profile for the installed executable and a real
  sandboxed launch. An existing isolated environment that already supports
  Chromium's sandbox may be used without relaxing host policy; the
  [Linux host guide](https://github.com/Ogard-Labs/octant-site/blob/main/docs/guide/linux-host.md#isolated-desktop-installation)
  records the tested rootless Space installation and its evidence boundary.
  The Linux ADE remains available while desktop prerequisites are unmet.
  An AppImage launch checks
  the signed `<base>/<ring>/linux-x64.json` feed, verifies the signature and
  hash before use, replaces the image atomically (write beside, fsync,
  rename), and relaunches; the new build starts after the old one has stopped.
  A bad signature, a non-writable location, or a
  launch that is not that image fails closed, and the reason is shown in
  Settings. A packaged Windows copy updates only through its signed installer
  ([Windows installer and signing](windows-platform.md#windows-installer-and-signing)).
  Override with
  `OCTANT_PACKAGE_TARGET=darwin-arm64|linux-x64|win32-x64` on a matching host only;
  Windows emits only the QA archive described above. Windows PE resource versions
  use the numeric core; the staged application manifest and archive retain
  the full preview/candidate version and flavor.
- On shared Linux development machines, installing an executable
  `~/.local/bin/devbox-verify` opts into a per-user verification queue.
  Root and workspace `typecheck`, `test`, `build` and `verify` scripts pass
  their command and arguments to it. The runner holds the lock until the
  command exits and sets `DEVBOX_VERIFY_ACTIVE=1` for its children. Turbo
  forwards that marker so nested scripts share the lock. Other machines
  run the same tasks directly. Invoking compilers or test tools directly
  skips this queue.
- Focused checks: `bun run --filter <package> test|typecheck`; the store can be
  inspected with `bun run --cwd apps/server db:verify`.
- Formatting is `oxfmt`, linting is `oxlint`; Turbo runs the per-package
  scripts. Always run `git diff --check` before opening a PR.

## Executable search path

Packaged macOS hosts use a restricted executable search path containing system
utilities and standard package-manager locations. `/usr/sbin` is included so
local-server discovery can invoke the system `lsof`; arbitrary inherited PATH
entries are excluded.

## Headless installation ownership, readiness, and updates

A standalone headless installation lives under an explicit install root (default
`<stateDirectory>/install`) with `versions/<version>/`, an atomic `current`
symlink, and an owner-only (`0600`) `installation.json` marker recording its
owner (`self-managed`, `self-built`, `desktop`, `package-manager`, `container`,
`temporary-ssh`), origin, ring, and `lastHealthyVersion`. One shared ownership
policy governs install, upgrade, self-update, unattended update, remote update,
SSH upkeep, rollback, repair, policy writes, and uninstall:

- Externally managed roots (`package-manager`, `container`, `desktop`,
  `temporary-ssh`) fail closed with actionable guidance naming their owning tool
  or workflow.
- Unrecognized legacy roots refuse unattended updates and rollback until adopted
  explicitly (signed legacy installs can be adopted via `octant doctor --fix` or
  `octant update`).
- `octant --version` reads the installed artifact manifest when packaged so CLI
  and `/health` versions match before and after swaps.
- Service definitions allowlist only non-secret path/port/feed variables
  (validating `OCTANT_UPDATE_FEED_BASE_URL` as HTTPS) and add
  `Wants=network-online.target` / `After=network-online.target` on Linux.
  Before an upgrade or rollback asks the owner to stop, the Linux runner
  checks any existing systemd user unit it will replace. The unit must be
  a regular file owned by the user with no group or other access. A symlink
  or unsafe file leaves the running version in place. Installation repeats
  the check because the unit can change while the owner stops.
- Linux readiness (`octant up`, `octant doctor`) checks OS, arch, glibc vs musl,
  `systemd --user`, user D-Bus, `systemd-run --user`, `loginctl` linger
  (`bootReady` is true only when both unit enablement and linger are confirmed),
  `bwrap`/`lsof`/`git`, provider visibility in shell vs service `PATH`, and
  Secret Service availability (`ready`, `locked`, `absent`, `unavailable`). The
  CLI never invokes `sudo` itself and never opens a network listener or pairing
  from `--yes` alone. For `octant up --json`, stdout carries one setup result
  even when the installed CLI under `current` enables and starts the service.
  Human service reports and pairing codes stay out of the JSON stream.
- Service start and restart use a 30-second polling window for cold startup.
  Success requires an authenticated owner and diagnostics from the same
  instance showing a current store with integrity OK. An explicit unauthorized
  or incompatible control response ends polling immediately. This also applies
  to the service start performed by `octant up` on Linux.

### Authoritative host update management and automatic policy

The target host remains authoritative for all updates through
`POST /api/host-control/update` (gated by `host.service.update`: local window or
directly person-paired Full device only). Alongside `prepare`, `start`, and
`status`, the endpoint exposes `capabilities`, `inspect` (redacted history from
`event_journal`, rollback candidate, policy, active work/approval counts),
`set-policy`, `clear-quarantine`, and `rollback`.

- **Default policy:** `manual` (zero background network traffic until opted in),
  stored in `<configDirectory>/host-update-policy.json` (`0600`). Supported
  modes: `manual`, `notify`, `download`, `install-when-idle`, `scheduled`
  (IANA time zone with DST and overnight support), and `pinned`.
  The headless host checks the current pin before accepting an update and
  again before handing off installation after the work drain. An explicit
  version must respect the pin. A pin without a named version holds the
  running version. If the policy cannot be read, the host refuses installation.
  A stopped host also checks the persisted pin before fetching an update and
  before installing it. An explicit check remains available while pinned.
- **Unattended safety:** `HostAutoUpdateScheduler` runs on the host without
  requiring connected clients. Before handing off to the out-of-service runner,
  the host rechecks the installation owner, quarantine, policy, channel,
  maintenance window, drain, active turns and pending approvals. A missed
  window waits for the next one. A drain timeout or new work lifts the drain
  and defers the update. Disposal mid-drain always aborts before swapping.
  The initial check and re-staging a missing archive share the same persisted
  retry backoff. Between checks the host can use the last verified offer.
  At the next check it refreshes the signed listing and reuses a cached
  archive only if its digest matches. A successful download leaves the
  installation failure count for that version intact across restarts.
  Rollback, a required recovery or three consecutive installation failures
  quarantine the version until someone explicitly clears it.
- **Channel transitions and rollback:** Switching to a slower channel never
  silently downgrades and refuses older store schemas; it waits until a newer
  compatible release publishes. On a stopped host, use
  `octant update --channel <c> --allow-downgrade` to request an older signed
  build. A running host requires an explicit `--version <v>` instead. Both
  paths require the same `storeVersion` for an older release. Explicit `octant rollback` / remote `rollback`
  re-verifies the retained target under `versions/<version>` and requires an
  exact `storeVersion` match (otherwise an offline backup restore is required).
  When a later upgrade targets a non-active version already retained under
  `versions/<version>` (for example, re-updating after an explicit rollback),
  Octant re-verifies that the retained directory is a confined, owned plain
  directory with byte-identical manifest and signature files and valid component
  digests, then switches atomically without overwriting or deleting it (still
  requiring a verified backup when `storeVersion` increases and refusing
  tampered, mismatched, or symlinked directories). To stay on an explicitly
  rolled-back version while automatic updates are enabled, pin it
  (`octant update --pin`) or switch policy to `manual`.
- **Local update review:** Before installation, `octant update` shows the
  running or selected version, the intended version, the channel and the
  restart. A terminal accepts `y` or `yes` to continue. Any other reply or
  end of input cancels with exit 2. Scripts and JSON installs require
  `--yes`. A live host may prepare and verify a download before this review.
  The CLI rejects unknown, repeated and conflicting options. Use `--check`
  to preview an update. Run `--pin [<v>]` or `--unpin` separately from
  installation so cancellation leaves the policy unchanged.
- **Stopped hosts and recovery:** Only a missing local endpoint and confirmed
  absence of a host owner permit an offline update. Windows authenticates the
  owner through its native pipe and matches the owner and endpoint to the
  local receipt before opening a command session. Refused registration ends
  the command. An offline update checks the signed listing before
  review, downloads afterwards and rechecks owner absence before switching.
  A changed source, missing download or changed archive needs a fresh review.
  The runner verifies the source before staging and again under the
  maintenance lock. Every installer holds the installation lock before
  making a private copy in `staging/.install-<version>-<nonce>`. A version
  must be a single safe path component so a copy cannot leave staging.
  The installer copies the manifest before the payload, then verifies the
  staged bytes before promotion. Doctor skips these private directories.
  If the update stopped a running service, it can resume the original after a
  promotion conflict or a failed switch with an intact selection. After a
  failed switch it checks the original manifest and components under the
  original installation's signature policy. A changed selection requires
  verification and the same store schema before restart.
  After a health failure, the runner confirms that its candidate is still
  selected before stopping the service and again under the maintenance lock
  before restoring a backup or switching back. A later selection takes
  precedence and its files and store stay intact.
- **Installation lock:** Install, upgrade, rollback and cleanup share a
  nonblocking lock for the canonical install root. Resolve the root once
  for both locking and file operations so a redirected alias cannot move
  cleanup to another installation. Capture the directory identity at
  acquisition. Verify it again before pruning, discarding private copies
  or deleting an unhealthy candidate. Never discard a directory selected
  through `current`, even if it was a private copy when the upgrade began.
  The runner holds the lock through
  service startup, health observation, recovery, ownership recording and
  automatic cleanup. The shorter host maintenance lock still releases before
  service startup. A competing operation must retry after the first finishes.
  The installation's parent directory must allow Octant to create a private
  `.octant-install-<root-hash>.lock` file. SQLite takes an exclusive OS lock
  on that empty file without writing any tables or history. Closing the
  connection or exiting the process releases ownership. The empty file stays
  beside the installation across cleanup and uninstall so every process locks
  the same file. Octant refuses linked, nonregular or nonempty lock files.
- **Storage retention (maintainer decision, 2026-12-18):** After a confirmed
  healthy upgrade (`octant server upgrade` or offline `octant update`), Octant
  automatically prunes `versions/`, `staging/`, and `headless-builds/` keeping
  the active version, **1** previous healthy fallback, and any pinned version
  (preserving in-flight files, `backups/`, and user data). `octant update cleanup`
  runs the same confined planner on demand with `--dry-run`. Explicit cleanup
  binds the ownership check, preview and removal to one canonical directory
  and limits deletion to reviewed entries that remain eligible. If the active
  version or the versions directory cannot be established, every installed
  version and cached archive stays in place.
  After an interrupted install, both cleanup paths can reclaim a private
  copy while holding the installation lock. A preview only checks an
  existing lock and skips private copies if the lock is missing or busy.
  Require the matching version and manifest, owned plain directories and
  files, and no entries beyond the manifest inventory and signature.
  Missing or partial components are expected. Preserve unrecognized
  directories, linked staging paths, copies selected by `current` and
  copies replaced after review. A pin or the last healthy version on
  record protects matching private copies and archives even when that
  version is absent from `versions/`. Both upgrade paths record the version
  they upgraded from before automatic cleanup. If recording fails, the
  healthy upgrade stands and Octant skips cleanup.
  After scanning, cleanup takes the policy lock, rereads the pin and protects
  both that version and its archive through deletion. An unreadable policy
  prevents cleanup. The private empty `.host-update-policy.lock` file stays
  in the configuration directory and follows the same release rules as the
  installation lock. CLI and server policy writers take only the policy lock
  while saving. Pins can change during health checks or a cleanup scan.
  A writer that races deletion gets a retry response.
- **Interactive onboarding & uninstall safety:** Default automatic update mode
  remains `manual` (zero background traffic until opted in); interactive
  `octant up --pair` (never `--yes`, `--local-only`, `--json`, or non-TTY) may
  offer a one-step opt-in to `install-when-idle` after pairing. Before
  `octant uninstall` stops or removes the user service or launcher symlink, it
  verifies installation ownership and desktop-service conflicts so externally
  managed and desktop installations are never disturbed. The scheduler also
  re-reads policy, ownership, window, work counts, and `nowMs` after download
  completes before calling `startUnattended`.
- **Container operation (maintainer decision, 2026-12-18):** A dedicated
  multi-arch container image (`ghcr.io/ogard-labs/octant-headless`,
  `linux/amd64` and `linux/arm64`, built from `deploy/headless/Dockerfile` on
  `debian:bookworm-slim`) runs as unprivileged UID/GID `10001:10001` with
  `installation.json` `owner: "container"` (root-owned, read-only to the host
  process), `VOLUME ["/data", "/config", "/state"]`, `STOPSIGNAL SIGTERM`,
  and a `/health` probe on `127.0.0.1:${OCTANT_SERVER_PORT:-4096}`. Because
  the local HTTP server remains strictly loopback-only (`127.0.0.1`, never
  `0.0.0.0`), Docker bridge `-p 127.0.0.1:4096:4096` cannot forward into it;
  Linux container deployments use `--network host` so local HTTP stays on host
  loopback and the authenticated HTTPS remote listener (`EXPOSE 8443`, enabled
  via `octant listener enable --hostname <private-or-tailscale-ip> --port 8443`
  followed by `octant pair`) binds the real private/Tailscale interface directly. When
  the per-user service manager is unavailable (such as inside a container),
  `octant server status`, `octant server logs`, and `octant server stop` still
  report and stop a live authenticated foreground owner over the local control
  socket, and `octant status` honors `OCTANT_SERVER_PORT`. `octant doctor`
  detects container execution and probes `bwrap --unshare-user`; when
  unprivileged user namespaces are blocked by the container runtime, confined
  sandboxes stay closed and Octant never requests `--privileged` or falls back
  to unconfined execution.
- **Container ownership.** Separate containers can see the same journal and
  owner receipt while each sees only its own PID namespace and control socket.
  To prevent two writers, the image entrypoint takes a nonblocking exclusive
  Linux `flock` on the mounted data directory before launching `server run`
  or `web`, which can start a host of its own.
  Contention exits with code 75 before the CLI can recover the existing
  receipt. Other lock failures also prevent startup. The foreground supervisor
  holds the descriptor across child restarts and receives SIGTERM directly.
  Exit releases the lock, including after a forced stop. Control commands
  still use the authenticated socket. Use a volume that supports shared
  advisory locks and stop the old container before replacement. Older images
  and custom entrypoints may not participate in the lock.
- **Compatibility recovery.** Work and update management have separate
  version ranges. Only an authenticated session with existing update authority
  may use the host update route. Check the management range in `capabilities`
  or `inspect` even when work connects. A newer minimum work or management
  version calls for updating this client first. Never downgrade the host to
  accommodate a client. Missing or contradictory version information calls for
  checking both versions. Neither case offers an update or reuses a previous
  offer. A rejected check withdraws its offer, even if a saved request or
  an earlier check later reports an available update.
  - Match the selected computer to the authenticated host identity before
    sending a request. Recheck Full access, management support and the reviewed
    offer before installing. A new session cannot reuse the old session's offer.
  - An older work version can still use the signed, host-owned updater when
    management versions overlap and the host can check and install updates.
    Folder endpoints remain closed. A failed handshake grants no management
    session. Report the failed step and which side needs updating when known.
  - For an older headless host without a compatible update route, run
    `octant update` locally on that computer or through an already verified SSH
    connection, then reconnect. Never add a route or trust a different identity
    for recovery. Follow the owning installer for managed installations.
  - In fleet recovery, keep observing the original request across a restart.
    An old session can return 401 after restart. Reauthenticate once to read
    status without replaying the update. Stop on revocation or denied access.
    Report rollback or persistent incompatibility. Confirm success only after
    the same paired computer reconnects with a compatible work protocol and
    the reviewed version in its verified hello.
- **Remote CLI:** `octant host` targets paired hosts only by explicit exact
  `--id <host-id>` or `--fleet` (never display names), reads non-secret
  descriptors from an owner-only (`0600`) file, rejects credentials on CLI
  flags, resumes in-flight updates by `--request-id`, authenticates through the
  paired-device session transport (`createRemoteSessionBridge` +
  `authenticatedFetch` with per-request device proofs loaded from the OS
  keyring, failing closed with exit code `4` when unpaired or locked and never
  storing private keys in plaintext files), and uses exit codes
  `0` (ok), `1` (failed/refused/incompatible), `2` (usage/target/confirmation),
  `3` (partial fleet failure), and `4` (unauthorized/revoked).
  The selected ID must match the authenticated host. A new update, rollback,
  policy change or restart requires `--yes` for scripts and JSON output.
  With terminal input and output, the CLI otherwise inspects the selection
  first. It shows eligible hosts and refusals, running and last known available
  versions, channel, policy, active work, pending approvals, the requested
  change and its restart impact. Without an exact version, a headless host
  can use an eligible signed release already verified in its cache.
  One `y` or `yes` confirms the eligible hosts
  together. Any other answer or end of input cancels with exit 2 before any
  download, installation, policy change or restart. Reads, checks and update
  observation need no confirmation. Repeated selectors, options for a
  different action and ambiguous IDs (including duplicate fleet entries)
  fail before any connection. Both check and update require
  check support. A pinned host can still check for updates. Installing on
  it requires an explicit version matching its pin. Desktop hosts choose
  their own offer, so checks and updates with a version or channel selector
  are unavailable there. Rollback requires a compatible work protocol.
  `octant host restart` requires a compatible host that advertises restart
  support. Before confirmation it also checks the running service's restart
  control at `GET /api/host-control/status`. Foreground owners must be
  relaunched in their own terminal with `octant server run`. The paired
  CLI sends the restart action with `requireSupervisedRestart: true`
  to `POST /api/host-control/lifecycle` over the paired session. Older hosts
  reject the extra field before dispatch. The client never retries without
  it, because an older service could shut down and stay stopped. The host
  enforces `host.service.restart` and requires a service started by the
  restart-aware `octant server run` supervisor. After graceful shutdown
  and ownership release, a dedicated exit code asks that supervisor for a
  fresh child, separate from a clean stop or crash backoff. Success means
  the host accepted the request. It does not establish that it has returned.
  After a lost reply, check `octant host status` before retrying.
  For `octant host check`, `octant host update` and a live local
  `octant update`, the CLI polls the same request once a second for up to
  15 minutes while the host downloads and verifies the release. The
  `--wait` option governs the subsequent work drain. A preparation timeout
  reports the last state and leaves installation unrequested. A lost response
  or revoked access during an update or rollback preserves the request ID
  and last observed state when available. Resuming with
  `--request-id` only reads status, even if the host has no record of the ID.
