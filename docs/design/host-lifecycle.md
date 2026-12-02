# Desktop and host lifecycle

[Architecture](../architecture.md#process-topology) states the system boundary.

## Process topology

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
  server -- "sandbox-exec" --> tools
  browser -- "HTTPS, device key" --> server
  mobile -- "HTTPS, device key" --> server
```

**Desktop (`apps/desktop`).** The Electron main process owns native windows,
menus, the macOS Keychain, project-root, plugin-folder, and runtime-binary
pickers, and the in-app updater. A picker hands the server the chosen path
under the desktop bridge secret and gives the renderer only a single-use
receipt bound to its window, so a renderer can act on a path only the person
picked. It attaches to the canonical host at
`http://127.0.0.1:13773`, or starts that independently runnable host when it is
absent, then probes storage readiness before showing a window. It passes
native broker coordinates and the desktop bridge secret that native-only
operations require. A packaged launch also passes the app's version in
`OCTANT_ARTIFACT_VERSION`; a development launch does not. It also runs loopback-only
brokers the server talks back to: the credential broker (Keychain access by
opaque reference), the browser runtime broker, and on macOS the Simulator
device broker, behind which one native device helper per Simulator delivers
workbench input.
It starts the prototype host, a second process of its own executable with no
network route and no resolver, where running Canvas prototypes are drawn
(see [Canvas documents, designs, and prototypes](../architecture.md#canvas-documents-designs-and-prototypes)).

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

## Quit and host startup

Accepted quit is terminal for host start and restart admission, including
queued work. A start already in progress must close a late desktop-owned
result; a late borrowed attachment is left alone. Confirmation remains
cancellable before that admission closes. The quit deadline reads the current
launch, including resources acquired after acceptance, and retains the one
successfully closed quit-owned launch until app exit: closing updater and
broker APIs does not itself prove every tracked managed-tool process exited.
This preserves the existing emergency termination path and its deadline;
it does not add a process-exit guarantee for managed tools.

The desktop waits up to 60 seconds for the host it spawned to open its store;
a host that exits first ends the wait at once with its last error output. The
host backs up and replays its journal before it listens, and on a loaded
machine (load average above 60) a large journal outlasted the former 15
seconds, so each launch stopped the host mid-start and showed a failure. A
start-up that cannot proceed writes its reason to stderr and releases the
launch (bounded by the quit stop bounds) before anything is shown. The failure
is then shown in a small window of its own, never a native alert: it states
that Octant could not start, the reason in a bounded scrolling block (the
heading and the Quit button stay in view however long the reason is), and one
Quit button. It names no log, because the reason is written only to stderr and
a person who opened the app from the Dock cannot read that; the reason is
selectable text in the window. A refused data folder is named with its path
and what to change, never by the check's code: until 2026-11-29 a data folder
made with the system's default permissions (0755) read "Octant host path
validation failed (unsafe-mode)" with only Quit (maintainer request). For that
one refusal, a folder that is the person's own and only too open, the window
adds **Make it private** before Quit. It re-checks the folder on the opened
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
already run; a quit requested during the release ends the app without showing
the window; a quit requested while the app is still becoming ready creates no
window, and a quit while it is still loading removes it at once (a graceful close of a
window whose renderer is still starting held the quit until the close-grace deadline
in a packaged run) and is not reported as a failure to show. Every platform takes this one path. An alert with no parent window
(`dialog.showErrorBox`, the synchronous message box, and the asynchronous
message box without a window) runs a nested modal loop (`-[NSAlert runModal]`)
on macOS, and a packaged launch was observed to stay in it for twenty seconds
after a SIGTERM; other failures raised outside a live window, such as a failed
host restart or a failed tray action, go to a sheet when the main window is
visible and not minimised (Electron attaches an async sheet to any parent with
no visibility check, so a hidden window would hold it back) and otherwise to a
small notice window with a Close button that closes only itself; at most one
notice window exists, and a newer notice replaces its text. Nightly's
reconnect failure shows one failure window and stops a Dock click from starting
another reconnect beside it. A box shown from a live window as the answer to a person's
action keeps its parent window and is unchanged.

Every app window confines top-level navigation, redirects, and opened windows to
the exact packaged renderer asset or configured Vite development origin. Native
IPC also requires that trusted renderer URL, and the packaged renderer ships a
strict Content Security Policy; external pages are opened through explicit
server- or host-authorized flows instead of replacing the app window.

**Server (`apps/server`).** A Bun HTTP server bound to the stable canonical
loopback endpoint `127.0.0.1:13773`. It registers route modules per feature (`chatRoutes`,
`workThreadRoutes`, `codeRoutes`, `projectRoutes`, `extensionRoutes`,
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
the ring's feed with the same key and publishes it to the ring's mailbox. Octant Nightly releases carry no
headless build. `octant server install` and `upgrade` refuse a build whose
signature is missing, unreadable, or not made by a key trusted for the ring it
names, before anything is staged, and check the staged copy again;
`--self-built` installs a build the person made themselves without one,
because an unsigned build proves nothing about who produced it. The server's
own start-up check and the build's self-inspection need no signature. A host
can install a build on one of the person's registered servers over SSH
([Hub and spokes: adding a computer over SSH](hub-and-spokes.md#adding-a-computer-over-ssh)):
it checks the signed release build in its data folder's `headless-builds`
folder with the same code, copies it with its digest checked, and runs that
build's own `octant server install` into the login's state folder, which
checks the signature again; it never passes `--self-built` and never runs
sudo. When no suitable build is there, the host downloads the build for the
server's target from the ring it follows, trusted only by the ring's signed
listing (see the feed rules under [Security and
authority](../architecture.md#security-and-authority)); the server itself contacts no release
host.
It updates such a member the same way, through the installed copy's
`octant server upgrade`, then reads the member's signed hello and restores
the previous `current` link when the hello does not confirm the build; and it
removes Octant with `octant hub leave`, `octant server disable
--remove-service` and `octant server uninstall`, keeping the data folder
unless the person ticks it.
An installed CLI starts that server under the same runtime with
`OCTANT_ARTIFACT_ROOT` and `OCTANT_ARTIFACT_VERSION` set. The server verifies
every listed file before it opens the store, and reports that version on
`/health`, in a diagnostics export, and on the owner receipt. When the stamped
version is missing or unusable, the CLI still sets `OCTANT_ARTIFACT_VERSION`
to empty so a value inherited from the parent process cannot replace it. The
host treats an empty or over-long value as unset and reports the package
version a development script exports, or `0.0.0-dev` when that is absent. For Code,
verified remote requests carry their principal through an async request scope:
the paired device may reach existing active Code Projects without a desktop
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
knowing what else the machine runs. The limits are a host setting in Settings >
Host, changed by a local window or a device the host's own person paired
(maintainer decision, 2026-11-12): `POST /api/host-control/memory-limits`
sits on the host-control surface, behind the `host.service.memory-limits`
action, which a hub-introduced device and an agent grant are denied. The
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
notice and as rows in Settings > Host, only when the host stopped something, when
memory was very low, or after an unclean stop. The Memory limits control (an
Automatic or Custom choice with two fields) sits in its own Memory section on
the same page whenever the host reports memory. Dismissal is local to the
renderer. Nothing leaves the machine.

The host keeps `host-memory.json` in its data directory (owner-only: the last
pressure level, size, and time seen). Only a clean shutdown marks it clean, so
the next start that finds it unmarked reports the previous process as stopped
unexpectedly together with that last reading, without claiming a cause: a
crash from memory looks like an unmarked file with a high last reading, and
nothing more is inferred. The per-user service restarts a crashed host: the
launchd job keeps the host alive after any exit but a successful one (30
seconds apart), and the systemd unit restarts it on failure, which includes a
kill by signal. The Windows logon entry does not restart a crashed host
([Windows CLI](../architecture.md#current-release-boundary)). A start that failed on configuration does not loop. No telemetry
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
boot when the account has lingering enabled. A macOS headless login agent
starts at login and the hub's launch daemon can start before login. Headless
services run without a desktop window or tray. Startup reuses the host's
existing listener, pairing and thread recovery rules.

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
path or output line. See [Persistence: startup repair](../architecture.md#persistence).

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

## Host resources

**Host resources.** `GET /api/host/resources` is a read-only snapshot of this
host's load: CPU use averaged over a short sample of the process's CPU times,
used and total memory, the core count, and used and free space on the volume
that holds the data directory. When the host can read them it also reports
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
the route answers a paired device; that device's own Vitals view is not built yet), and Linux servers only.
The Computers card
reads the route only while the card is on screen and the window is visible,
about every ten seconds, at most one read per host at a time and each abandoned
after five seconds, and does not poll in the background.

## Local work resource limits

Settings > Host > Computer resources controls admission of new local work
on this host. It is separate from the host-process Memory limits relief setting.
Automatic is the default; Manual uses the person's ceilings without load-based
adjustment; Pause holds new managed commands and helper agents. Running processes
are not suspended or killed. Existing per-operation Stop controls remain available.

The host journals the policy with its managed-agent settings aggregate and checks
its version on writes. Only the host's own person changes it or reads
`/api/agent-run-settings/resources`: at an authenticated local window, or on a
device that person paired, whose change is journaled with the device as the
actor (maintainer decision, 2026-11-16; built). A device the hub's roster
introduced is refused. Old journals without a policy use Automatic.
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
[Octant adds no restrictions of its own unless Strict is on](../architecture.md#security-and-authority); built),
and recheck ordinary authority after waiting. The queue has at most
128 entries. Worker slots are divided across the allowed command concurrency,
so separate Projects do not each get a full worker pool. A confirmed exit releases
the reservation; uncertain cleanup retains it until host restart/reconciliation.
Queue expiry or saturation reports an unavailable launch, never successful work.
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

While agent work runs, the desktop app (`apps/desktop`) holds a single
`prevent-app-suspension` power-save assertion (`powerSaveBlocker.start('prevent-app-suspension')`)
so idle system sleep does not cut off in-flight work. It never prevents display
sleep, and the renderer holds no assertion of its own (maintainer decision,
2026-11-19; built).

- **Signal:** The local host serves `GET /api/desktop/agent-work` on loopback
  for the desktop bridge principal alone (`x-octant-desktop-secret`, no `Origin`,
  no forwarded remote principal, no Nightly native-main token). The response
  carries only the effective keep-awake setting, running counts by kind (active
  Chat, Work, and Code turns, running child runs, and running coordinator
  workers), the earliest enabled routine `nextDueAt` (or `null`), and the host's
  observation timestamp — never thread titles, routine names, or paths. The
  desktop polls it every 5 seconds while attached to a running host.
- **When held and released:** The assertion is taken as soon as any turn, child
  run, or coordinator worker is running, or an enabled routine is due within the
  next 5 minutes. It is released 10 seconds after the last work ends so a brief
  gap between turns does not drop and re-take it, and released immediately when
  the desktop quits, the host stops, the setting becomes Never, or the computer
  switches to battery power under While on power.
- **Setting and authority:** The choice (`While on power` default, `Always`,
  `Never`) lives in the host resource policy inside the journaled
  `agent-run-settings` aggregate (`Settings > Host > Computer resources >
Keep the computer awake while agents work`). Changes are journaled with who,
  when, and the old and new values, and are admitted only from a local window or
  a device the host's own person paired (`actsAsHostPerson`); a hub-introduced
  or restricted device is refused. Old journals without a choice default to
  `While on power`.
- **Battery and platform limits:** `While on power` reads Electron's
  `powerMonitor.isOnBatteryPower()` and watches `on-ac` and `on-battery` events;
  when battery state cannot be read, the computer counts as on power. Linux and
  Windows use the same Electron `powerSaveBlocker` API where supported. If
  `powerSaveBlocker.isStarted(id)` is `false` immediately after `start` (or
  `start` throws), the desktop reports `unavailable`, never `active`, and does
  not try again until work next starts. Live status lines in Settings are built
  strictly from work counts (for example, `Kept awake: 2 turns running` or
  `Kept awake: routine due soon`) and never include thread titles.
- **Out of scope:** Closed-lid operation, Low Power Mode switching, privileged
  helpers or sudoers changes, Wi-Fi recovery, and pausing other apps.

## Draining before an update

An update Octant runs on a member over SSH can ask the member to drain first
([Hub and spokes: adding a computer over SSH](hub-and-spokes.md#adding-a-computer-over-ssh)).
`octant server drain --wait <minutes>` (1 to 60) asks the member's own host,
through the CLI's local control session and `POST /api/host-control/drain`,
to refuse new turns and let running ones go on. The host decides admission,
never the client:

- **New turns.** The turn admission every Chat send, Work turn and Code turn
  asks before it starts, the one a paused harness session answers, refuses
  with "This computer is about to update. Try again in a few minutes." A
  subagent's result delivered to its parent is refused the same way.
- **Routine runs.** The dispatcher starts none: a due run waits as dispatching
  with no thread, and the scheduler's lease recovery offers it again once the
  drain lifts or the updated host starts.
- **Running turns** go on, with what they started. Nothing in the drain
  cancels a turn; only the update's stop does, after the wait or at once when
  the person chose Stop now.

The host counts running turns from the start and end every mode reports for a
turn, one per thread. A prepared turn counts from its final acceptance; one
that ends before its provider starts (a spend ceiling refusal, a failed
journal write) releases that acceptance, which forgets only its own
registration, never a later turn's on the same thread. A drain that begins
while a due Work wake-up prepares its turn refuses it as busy, so the wake-up
is offered again once the drain lifts. The CLI reads the drain once a second and prints
`drained` once no turn runs, or `timed-out` with the count still running once
the wait passes. The drain keeps refusing until the host stops, `octant server
drain --lift` lifts it (an update that fails before its swap does), or five
minutes after its wait ended, which lifts a drain whose update never came
back. It lives in the host process and journals nothing: a restart admits
turns again, and restart continuation resumes the turns a stop cut off. Only
the host's own person drains (`host.service.drain`, beside
`host.service.stop`: a local window, or a device that person paired), and the
private listener does not forward the route, so in practice the member's own
CLI is the caller. A Chat Retry or resumed attempt, a context compaction, and
helper-agent starts, follow-ups, retries, and resumes are also refused while
draining, and queued helpers wait until the drain lifts.
