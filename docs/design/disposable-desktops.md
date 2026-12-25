# Disposable desktops

## Paired Mac display

In an active Code thread, a device paired by the host's person can open the
logged-in Mac's primary display from Desktop when Computer use is enabled.
Opening starts in watch mode. Take control drains agent input before enabling
pointer and keyboard input. Hand back returns control to the agent, whose
existing application grants and protected-field restrictions still apply.
Closing the view, locking the Mac, or disabling Computer use ends access.
Frames and typed text are transient. This view does not acquire a desktop
lease. On headless Linux hosts, the Desktop pane uses the configured desktop
lease provider.

This topic specification owns disposable desktops: throwaway Linux desktops a
thread leases so that an agent and the person can launch, drive, and look at
what the thread built, on a host that has no screen of its own. Architecture
owns the boundaries it applies: computer use is destination-shaped and
app-managed ([Architecture: extensions and skills](../architecture.md#extensions-and-skills)),
launches go through the shared confinement port, and authority is checked on the
server ([Architecture: security and authority](../architecture.md#security-and-authority)).

**Delivery state.** Accepted 2026-10-26 and brought into the first preview on
2026-11-06, with the [maintainer decisions](#maintainer-decisions) accepted on
2026-10-26 (E2B and Cua Spaces named 2026-10-27), the
[Cua Spaces local-daemon design](disposable-desktops-cua.md) accepted
on 2026-10-27, billed cloud placements behind a monthly spend cap (C5) accepted
on 2026-10-28, and macOS Cua loading + plain "Get Cua Spaces" Settings link
approved on 2026-11-28. The lease contract, `desktop-provider` seam and
conformance suite, host lease service, host-local Linux provider (with optional
per-recipe filtered outbound egress via `hostLocalDesktopEgress.ts` and hosted
Linux CI enforcing `OCTANT_REQUIRE_HOST_LOCAL_DESKTOP=1`), artifact transfer
(including macOS `openConfinedPath` / `O_NOFOLLOW_ANY`), agent
`octant_computer` lease binding, Desktop pane, Code and Work composer per-send
destination picker (`ComposerDesktopDestination.tsx`), Work-mode leasing,
Project recipe storage and key entry (preserving existing network posture),
paired browser and mobile spend-cap and Project recipe controls for Full
host-person paired devices, HTTPS port and E2B and Boat.dev drivers
(`boatDesktopProvider.ts`, creating isolated `noEnv: true`, `snapshots: false`,
`monitoring: false` Boat sandboxes with `Idempotency-Key`, host/lease labels,
explicit network policy refusal on gated plans, `archiveAfter` verification,
and async `202` deletion confirmation via `X-Ascii-Confirm-Delete`),
local-daemon port,
recipe placements, Cua driver (this computer, other computer, and AWS/GCP/Modal
cloud placements behind the monthly spend cap), and cloud smoke crash-recovery
checks are built; E2B, Boat.dev, and Cua are offered for leasing ahead of
maintainer live smokes (asked 2026-10-31). Real-provider agent smoke, E2B live
smoke, Boat.dev live smoke (`bun run desktop:cloud:smoke boat run|kill|restart`),
and Cua local/other-machine/billed live smokes remain maintainer gates.

**Name.** The product calls it a _disposable desktop_. "Computer" already names
the Mac computer-use destination and the paired-host Computers card, and a
third meaning would blur which one a refusal or approval is about.

## Outcome

A Code thread on a headless host builds a Linux GUI app or a web app. It leases
a disposable desktop, sends one named build artifact across, launches it, and
the agent drives it while the person watches in a Desktop tab and can take the
mouse at any time. When the lease ends (released, expired, thread ended, host
restarted) the desktop is destroyed and Octant verifies it is gone.

The host keeps its checkout and its credentials. The thing under test runs
somewhere that holds neither.

## What exists today

- **Destination reporting.** `apps/server/src/computerUse/computerUseDestination.ts`
  reports `available`/`macos-host` on a Mac with a screen,
  `leasable`/`disposable-desktop` with the effective desktop providers on a host
  whose only option is a lease, and otherwise `unavailable` with
  `no-destination` (a Mac without a screen) or `no-provider-configured`. A Mac
  with a screen also lists any leasable providers. `refuseComputerUseDestination`
  turns that into a refusal value; the Mac runtime refuses `leasable` as
  `no-destination`, because a provider is not a screen until a send binds a
  lease.
- **Runtime seam.** `apps/server/src/computerUse/computerUseRuntime.ts` owns
  policy, approvals, sensitive-field protection, session expiry
  (`ComputerUsePolicy.maxSessionDurationMs`, at most one hour), and evidence
  above a native adapter with `observe`, `execute`, and `cleanup`. Lifecycle
  evidence is written by `computerUseValidationEvidence.ts`.
- **The live agent path.** The bundled plugin
  (`apps/server/src/plugins/computerUse/computerUsePlugin.ts`) offers
  `octant_computer` and receives only a task-bound `ComputerUseHostPort`
  (`packages/plugin-api/src/computerUse.ts`). The host binds that port to a
  `ComputerUseOwner` at turn admission (`packages/contracts/src/computerUsePlugin.ts`)
  and runs it through `computerUseToolService.ts`, which reserves and releases
  the owner on a loopback broker (`desktopComputerUsePort.ts`) served by
  Electron main (`apps/desktop/src/computerUseBroker.ts`,
  `computerUseControlHost.ts`). That driver is supported only on Apple Silicon
  macOS (`apps/desktop/src/computerUseDesktopService.ts`). A headless host has
  no broker. On Linux, `apps/server/src/wiring/computerUse.ts` still builds the
  tool service, for sends bound to one of the thread's leases
  ([Agent control and Desktop pane](#agent-control-and-desktop-pane)); elsewhere it builds none. Either way
  the host reports the lease service's destination: `leasable` on a Linux host
  whose host-local provider is ready, `no-destination` on a Mac without a
  screen, `no-provider-configured` elsewhere. A leasable provider is not a
  screen: only a send that names a lease binds one.
- **Command set.** `ComputerControlCommand` has `apps`, `launch`, `windows`,
  `observe`, `click` (by element index, or by `x`/`y` on a screenshot for an
  image-capable model), `type`, `press` (by element index, or to keyboard
  focus, which only a disposable desktop accepts), `scroll`, and `stop`. The older
  `ComputerUseActionKind` in `packages/contracts/src/computerUse.ts` also names
  `drag` and `move-cursor`, which the live command set does not carry.
- **Actors.** `EventActor` (`packages/contracts/src/events.ts`) already
  separates `agent`, `local-user`, `remote-device`, and `system`.
- **Confinement.** Linux launches go through `ProcessConfinementPort` as
  Bubblewrap capsules (`apps/server/src/process/linuxConfinement.ts`):
  `--unshare-all`, private `/tmp`, a read-only synthetic root, bound roots
  only, and no unconfined fallback. Owned process groups leave receipts that
  the host reconciles after a restart (`apps/server/src/process/nodeOwnedProcessReceipt.ts`).
- **Streamed screens.** Simulator and emulator panes stream a screen through the
  host, authorized like a screenshot and never stored, with actor-attributed
  input ([Device workbench](device-workbench.md)).
- **A vendor seam with a credential.** The image seam is the precedent for a
  bundled driver that calls a paid service on the person's own key: the driver
  imports only contracts and the seam, declares its hosts in code, and the host
  attaches the key from its credential store
  ([Architecture: providers](../architecture.md#providers)).

The former plan to build this on Linux Station execution capsules is gone: that
design was cancelled and its capsule model was never built. Per-thread Station
isolation is not built either ([roadmap](../roadmap.md)). This design uses only
the confinement the host has now.

## Settled by current specifications

- Computer use is a provider-neutral core capability; a host with no destination
  reports it absent and refuses as a value, never a throw or a hang.
- New providers are plugin-shaped: they reach the host through published seams
  and take no shortcut a third-party plugin could not. Lifecycle and security
  stay app-managed; only the provider adapter and the pane's presentation are
  extraction candidates ([plugin boundaries](plugin-boundaries.md#plugin-boundaries-and-remaining-extraction)).
- Plan refuses computer-use control. Application content is untrusted, results
  taint the thread (`apps/server/src/providers/appManagedToolTaint.ts`), and a
  tainted thread gets no standing approvals.
- Octant operates no cloud. A cloud resource runs only on the person's own
  account, with their key held in the host credential store, as for replica
  stores and image providers.
- Octant detects binaries and readiness but never installs them.
- A live screen streams through the host and never stores frames; a capture is
  host-held evidence under the screenshot rules.

## Model

- **Recipe.** A Project owns at most one desktop recipe: the provider, the
  provider's own settings (an image or template for a cloud provider; screen
  size), the credential reference when the provider needs one, the network
  posture, and the lease time limits. A person configures it in Project
  settings; an agent cannot create or edit it.
- **Lease.** A thread leases a desktop from its Project's recipe. The lease is
  the unit of ownership: it belongs to exactly one thread and is never
  transferred. A thread may hold at most two leases by default; the host caps
  live leases across all threads ([decision 4](#maintainer-decisions)).
  Work and Code threads may lease; Chat cannot (a Chat
  Project has no root to send an artifact from, and Chat never offers
  Browser). Code is delivered first.
- **Tab.** A Desktop tab is a view onto one lease. Two leases are two tabs.
  Closing a tab does not end the lease.

### Lease states

`requested` → `provisioning` → `ready` → `releasing` → `released`, with
`release-failed` (still billing or still running; retried) and `refused` or
`failed` at acquisition. `released` is written only after the provider confirms
the resource is gone; a destroy call that returned is not proof. Each transition
is a journal event carrying the lease id, thread, provider, and the acting
`EventActor`. Projections of leases are rebuildable from those events.

The events are `desktop.lease-requested@1`, `desktop.lease-transitioned@1`,
and `desktop.lease-extended@1` on the `desktop-lease` aggregate. Acquisition
events carry the caller as actor; teardown transitions carry `system`, with
the person or agent who asked in `requestedBy` and the cause in `endReason`.
`provisioning` is journaled immediately before the provider call and `ready`
once the driver returns a handle. A retry of a `release-failed` lease records
only its outcome (`release-failed` → `released`), so a desktop a provider keeps
refusing to destroy does not grow the journal per attempt. The driver's handle
is never journaled: after a restart the host finds a desktop by its tag. Detail
text in the journal is Octant-authored, never a driver's reason. Idle time and
open tabs are host memory, not journal state, because a restart destroys every
lease anyway.

## Rules

### Authority

- The server checks every lease command except teardown against the thread's
  current authority before any provider call: the thread is active, the caller
  may open it, the mode is Work or Code, the Project has a recipe, and the
  provider's plugin is installed, trusted, enabled, and effective. Each failure
  is a named refusal (`no-provider-configured`, `provider-disabled`,
  `not-leasable-mode`, `lease-limit`, `leased-by-another-thread`,
  `lease-ended`). The rest of the closed set: `thread-not-active` (archived,
  completed, or deleted), `not-permitted` (the caller may not open the thread,
  an agent names another thread, or the actor is `system`), `computer-use-off`,
  `plan-mode`, `declined` (a confirmation was refused, or authority changed
  while a person decided), `provider-unavailable` (the driver's `status` is not
  ready), `release-pending` (see verified release), and for extension
  `agent-cannot-extend` (an agent's extension of a lease that bills or runs
  off this machine), `beyond-maximum`, and `extension-unconfirmed`. A lease
  id the host does not know answers `lease-ended`.
- An operating command (extend, screen, control, deliver) re-resolves the
  driver through the plugin host on every call and requires it effective; it
  never uses the driver a lease retained for teardown. A recipe whose provider
  or credential reference changed counts as removed. Extensions on one lease
  run one at a time, provider call included, so the journal records the
  expiry the provider was last asked for; the provider call is bounded like a
  teardown call.
- **Teardown** is the one path those revocations do not close. Release and
  verification of an existing lease run on a host-owned path, as `system`,
  that needs only the lease id; it stays authorized after the thread is
  archived or deleted, the recipe or its credential is removed, or the
  provider's plugin is disabled or loses trust, because those are exactly the
  events that end a lease. It can call only `release`, `verifyGone`, and
  `listOwned`; it never acquires, extends, transfers, reads the screen, or
  sends input. A person's Release or Retry, and an agent's release of its own
  thread's lease, ask the host to run it. (Refusing teardown when authority is
  revoked would leave a billed desktop running with no way to stop it.) A
  release from a thread names that thread and is refused for another thread's
  lease. Retry is a person's action only and may name any lease on the host
  whose release is not yet verified (`releasing` or `release-failed`), because
  it can only stop spending; it refuses `not-permitted` for a running lease,
  which only its own thread may release. An agent cannot Retry.
- **Acquiring** is an effect. Plan refuses it. Approval-gated and
  auto-accept-edits ask in the thread. Full access proceeds for a host-local
  provider. For a provider that bills the person, the monthly cap is
  mandatory, and inside it a person confirms each billed lease in every
  posture, Full access included, while the setting "Confirm each billed
  desktop" is on, which is the default. Only a person changes that setting, at a
  local window or a device the host's own person paired (maintainer decision,
  2026-11-13; built); a device the hub introduced is refused. With it off, a billed lease
  inside
  the cap follows the thread's level as a host-local one does
  ([decision 2](#maintainer-decisions); exception 6 of
  [the Full access rule](approvals.md#guardrail-levels-and-strict);
  maintainer request, 2026-11-12). A lease whose desktop runs off this machine (a placement whose locality is
  not host-local) follows the same setting, their own Start included: it runs
  where they should know of before it starts, and it can outlive this host
  ([C5](disposable-desktops-cua.md#expiry-and-teardown-when-the-daemons-host-may-die)). A person who
  acquires a host-local desktop has already decided and is not asked again;
  Plan still refuses them, and a billed or off-machine lease still asks while
  the setting is on. The
  host re-checks authority after the answer, and an answer given for one
  provider, placement, machine, posture, or spend estimate never covers
  another; a start that asked nobody is declined if the person turns the
  setting back on before it is journaled. The setting, with the per-thread
  and per-host lease counts, is journaled as
  `desktop.lease-settings-changed@1` on the host's spend aggregate with the
  person as actor ([Lease settings](#lease-settings)).
- **Spending** on a billed desktop is capped per month
  ([C5](disposable-desktops-cua.md#expiry-and-teardown-when-the-daemons-host-may-die)). Billed desktops
  are off until a person sets a monthly cap in Settings › Computer use › Disposable desktops. Before
  any billed lease is journaled, the host estimates it and refuses it if the
  month's spend plus the estimate would pass the cap; reaching the cap ends no
  running lease, refuses new ones, and tells the person why. Only a person reads
  or changes the cap, at a local window or a Full host-person paired device
  (maintainer decision, 2026-11-12); an agent, restricted device, or
  hub-introduced device is refused before anything is journaled, so no turn can
  raise what it may spend.
- **Reading** the screen (a frame, a screenshot, a window list) needs no
  approval. **Agent input** follows the existing computer-use rules unchanged:
  the tool offered on every eligible turn, per-application approval,
  sensitive-field protection, the session cap, and the taint rule.
- **The person's input** from a Desktop tab is not an agent action and asks for
  nothing. It is journaled as `local-user` or `remote-device`; agent input is
  journaled as `agent`. Either operator may act at any time; the agent's next
  observation is fresh, so it never acts on a frame the person changed.
- One destination per send. A send's destination names where Computer acts
  (one of the thread's leases; absent, this Mac); the host binds the plugin's
  port to it at admission and never chooses between two.
- No lease command reaches another thread's lease, and a restored tab never
  rebinds to a different lease.

### Isolation

- A desktop holds no host credential and no checkout. No host user directory
  is mounted, bound, or synced into it. It receives the recipe's own contents,
  artifacts sent by an explicit transfer, input, and the application traffic
  of a separately approved [lease-bound preview](#lease-bound-dev-server-preview).
- A host-local desktop runs as a dedicated Bubblewrap launch through
  `ProcessConfinementPort` with no checkout, no home directory, no Secret
  Service or session bus, no SSH agent, an allowlisted environment with no
  `OCTANT_*` value, a private writable home and inbox under a host-private lease
  directory, and its own network namespace. It cannot reach the host's loopback,
  so it can never reach the Octant server. Its network is a filtered egress
  proxy that refuses loopback, private, and host addresses
  ([decision 5](#maintainer-decisions); maintainer request, 2026-11-12). Not
  built yet: today a host-local desktop has no network. Standard streams carry the launch's
  screen and control protocol. A separately approved
  [lease-bound preview](#lease-bound-dev-server-preview) may expose only its
  exact owned socket inode in that desktop's existing private home.
- A cloud desktop's API key stays in the host credential store. The host
  attaches it to calls the driver makes, only over HTTPS and only to hosts the
  driver declares in code. It never enters the desktop, a provider runtime, a
  plugin's state, a renderer, or the journal. Any stream URL or token the cloud
  provider returns stays in host memory; the host terminates that stream and
  re-serves frames on its own authorized channel.
- Everything coming back from a desktop is untrusted: frames are bounded in
  bytes and dimensions before decoding, window titles and element labels are
  length-bounded, and agent-visible results taint the thread.

### Artifact transfer

- Only an explicit, journaled transfer (`desktop.artifact-sent@1` on
  `desktop-lease`, carrying path, base name, size, and SHA-256—never contents—written
  before delivery, bounded at 60 seconds) moves bytes in. A transfer names one
  checkout-relative regular file (Work: Project-root-relative) from an active
  thread's current checkout/root (`no-root` otherwise). Closed path refusal set
  (`DesktopArtifactRefusalReason`): `no-root`, `path-invalid`, `path-absolute`,
  `path-escapes-root`, `path-in-git`, `path-symlink`, `not-found`, `not-a-file`,
  `too-large`, `changed-while-read`, `path-unverifiable`, and
  `transfer-in-progress`. Any symlink component, `..`, case-insensitive `.git`,
  file over 128 MiB, second concurrent transfer on the same lease, or file that
  changes during read refuses; hard links are accepted (Cargo links build
  outputs). The host reads and hashes the file once before asking (authority is
  re-checked after the answer). On Linux it verifies the open handle's kernel
  path via `/proc/self/fd`, and on macOS it opens with `O_NOFOLLOW_ANY` via
  `openConfinedPath` so no ancestor symlink can redirect the read; any mismatch
  refuses `changed-while-read`, and any platform without a confined open check
  refuses `path-unverifiable`.
- The file is staged beside `home`/`inbox`, made read-only (`0444`), and
  atomically renamed into the lease's inbox under its base name (no execute
  bit; later transfers replace the earlier file). Nothing is copied back out
  except screenshots and recordings as host-held evidence; bringing a file back
  from a desktop is not in scope.
- A transfer is an effect: Plan refuses; outside Strict an agent's transfer
  proceeds with no card at every level unless the billed/off-machine
  confirmation asks (maintainer decision, 2026-12-07). Under Strict below Full
  access an agent's transfer to a desktop on this machine asks in the thread
  (including auto-accept-edits) with path, size, hash, and destination; the
  person's yes journals `thread.standing-answer-recorded@1`
  (`desktop-file-transfer`) for that thread (withdrawn on outside content under
  Strict, kept outside Strict; maintainer decision, 2026-11-22) and offers
  **Allow once** and **Remember for this Project**. A remembered Project answer
  (`rememberedDesktopFileTransfers` in shell settings, Settings › Computer use
  › Remembered desktop files with **Forget**) covers host-local desktops only
  (never cloud desktops, even with "Confirm each billed desktop" off), is
  withheld on tainted threads under Strict, and travels on the strict Code
  approval as `canRememberForProject` (minimum compatible client: first release
  built with this field, after `0.1.0-preview.20261122.11`). At Full access an
  agent's transfer to a host-local desktop does not ask, on a tainted thread
  too (maintainer decision, 2026-11-13). A transfer to a cloud desktop asks
  every time (`off-machine`) while "Confirm each billed desktop" is on
  ([Lease settings](#lease-settings); exception 6 of
  [the Full access rule](approvals.md#guardrail-levels-and-strict);
  maintainer request, 2026-11-12); with it off it follows the thread's level.

### Lifecycle and teardown

- A lease ends when the person or agent releases it, when it expires, when it
  is idle too long, when its thread is archived, completed, or deleted, when the
  recipe or its credential is removed, when the provider plugin is disabled, or
  when computer use is turned off. Ending always destroys the desktop.
- Every lease has a hard expiry. A person may extend it up to the recipe
  maximum. An agent may extend a host-local lease of its own thread up to that
  maximum: Plan refuses, Full access proceeds, outside Strict any other level
  proceeds too, and under Strict anything below Full access asks in the
  thread (Octant's own tools show no card outside Strict; maintainer
  decision, 2026-12-07); an agent cannot extend a
  billed lease, nor one that runs off this machine (maintainer request,
  2026-11-12). The host asks the driver to move the
  provider-side expiry first and accepts the extension only when the driver
  confirms the new expiry; otherwise the extension is refused, the original
  expiry stands, and the lease ends on time. Idle release applies when no tab
  is open and neither operator has acted.
- The host checks every running lease against these causes after each journal
  commit and every 30 seconds; a commit that lands while a check is running
  starts one more check after it. A lease ended while its provider is still
  creating it cancels the acquisition, and the desktop is destroyed as soon as
  a handle arrives. A graceful host stop does not release leases; restart
  reconciliation and the provider-side expiry cover them.
- **Journal before create.** The host journals `requested` with a host-minted
  lease id before calling the provider, and the driver tags the resource with
  that id and the host's identity. A crash between the provider call and the
  `provisioning` event therefore leaves a tagged resource the host can find.
  The host identity is a random tag minted once and kept in the host's data
  directory, never derived from a path, because two machines sharing one
  provider account can have the same data-directory path.
- **A failed acquisition leaves nothing.** When the driver refuses, fails, or
  is cancelled, the host lists the provider's tagged desktops for that lease id
  and destroys any it finds. One it cannot verify gone blocks the provider as a
  `release-failed` lease does.
- **Provider-side expiry is mandatory for a billed provider.** The driver sets
  the provider's own timeout to the lease expiry plus a short margin, so a host
  that never comes back still stops paying. A billed provider that cannot set
  one is refused by the seam's conformance suite, and the host itself refuses
  to keep a billed desktop whose reported provider-side expiry is missing or
  earlier than the lease expiry: the lease is `failed` and the desktop is
  destroyed. The one exception is a billed placement that declares how long
  its provider keeps billing once the host stops (`billedIfHostStopsMinutes`,
  a day at most): the person is told that worst case before it starts, and
  the spend estimate reserves it
  ([C5](disposable-desktops-cua.md#expiry-and-teardown-when-the-daemons-host-may-die)).
- **Teardown outlives revocation.** The `requested` event records the
  provider and the recipe's credential reference, never the material. When a
  lease is not yet `released`, removing its recipe or credential, or disabling
  the provider plugin, ends the lease and keeps the driver loaded and the
  credential held in the host store for the teardown path only: neither can
  serve an acquire or any operating command, and neither contributes anything
  to a thread. The host drops the driver binding and deletes the credential
  only after verified release; until then Settings shows the removal as waiting
  on release.
- **Restart.** On start, before admitting any new lease, the host destroys every
  lease the journal does not show as `released`, and every tagged resource its
  driver lists that has no live lease. Host-local desktops are reaped through
  their process-group receipts and their lease directories are deleted. Tabs for
  those leases restore as unavailable and never reconnect. An acquire waits for
  this reconciliation to finish. A provider listing that answers without a
  lease's desktop is the provider confirming it is absent; a lease whose driver
  is not loaded, or whose provider cannot list, stays `release-failed`.
- **Verified release.** Release succeeds only when the driver confirms the
  resource is absent. Otherwise the lease is `release-failed`: the host retries
  with backoff, the Desktop tab and Settings show "still running" with the
  provider and a Retry, and new leases on that provider are refused until it
  clears. Octant shows elapsed time and expiry, never a cost estimate it cannot
  verify. Each teardown call is bounded at 60 seconds and a call that times out
  counts as failed, never as gone. Retries back off from 30 seconds, doubling
  to at most 15 minutes; a person's Retry ignores the backoff.

## Provider seam

A desktop provider is a bundled or third-party plugin contribution, kind
`desktop-provider`, declared in `@octant/plugin-api` beside the replica-store
and Computer use ports (`@octant/plugin-api/desktop-provider`). The component
kind is executable, so a manifest must name its entry point, and it is
mode-safe in Work and Code only. A driver also declares its `id`,
`displayName`, `locality` (`host-local` or `cloud`), and whether it is
`billed`. A driver imports only `@octant/contracts` and that seam; a test
fails on any other import, as for image drivers. Every operation
returns a discriminated result (`status`: `ready`, `refused`, `failed`,
`not-connected`, and the operation's own success), never a throw for an expected
outcome. The host owns leases, journaling, authority, approvals, teardown,
reconciliation, the stream proxy, and evidence; the driver owns only the
translation to its provider.

| Operation                                              | Driver contract                                                                                                                            |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `status`                                               | Whether the provider can be used on this host now (binaries present, credential readable); performs no work                                |
| `acquire(leaseId, hostTag, recipe, expiresAt, signal)` | Creates one desktop tagged with the lease id and host tag, with provider-side expiry when billed; returns an opaque handle, or `cancelled` |
| `extend(handle, expiresAt)`                            | Moves the provider-side expiry; succeeds only with the expiry the provider now reports                                                     |
| `screen(handle)`                                       | A bounded frame source and an input sink (pointer, key, text, scroll) for the host's stream                                                |
| `control(handle, command)`                             | The `octant_computer` commands it supports; unsupported ones refuse `unsupported`                                                          |
| `deliver(handle, name, bytes)`                         | Writes one read-only file to the inbox                                                                                                     |
| `release(handle)` / `verifyGone(handle)`               | Destroy, then confirm absence                                                                                                              |
| `listOwned(hostTag)`                                   | Tagged resources for restart reconciliation                                                                                                |

The host gives the driver capability-scoped ports, never raw handles: a confined
launch port for a host-local provider, and an authenticated HTTPS call port for a
cloud provider. Each port is added to the seam with the slice whose driver
needs it (2 and 6). The HTTPS port, `DesktopHttpsPort`, reaches only the hosts
a driver declares in its code (`hosts`), attaches the person's key itself, and
answers every call as a value ([Cloud providers and E2B](#cloud-providers-and-e2b)). The
local-daemon port, `DesktopDaemonPort`, reaches only the Unix socket and the
methods a driver declares (`daemon`), and a provider may declare the
placements a recipe chooses among (`placements`)
([Cua Spaces through the local daemon](disposable-desktops-cua.md)). A cloud
desktop's handle names the credential reference of the account it lives in,
and `listOwned(hostTag, credentialRef)` lists one account; a provider that
needs a credential answers `failed` without one, because `listed` is the
provider confirming every other desktop is absent. The confined launch port, `DesktopLaunchPort`, launches one
named program only for a lease the host is provisioning and only once per
lease, always as the host's dedicated desktop launch; the driver chooses the
program and its arguments and nothing about the capsule. A driver the host keeps only for
teardown is held as `DesktopTeardownPort` (`id`, `release`, `verifyGone`,
`listOwned`), so it cannot be asked to do anything else. A conformance suite
(`@octant/plugin-api/desktop-provider-conformance`), modelled on
`packages/provider-sdk/src/imageGenerationConformance.ts`, proves that a driver
stops when cancelled, tags what it creates, sets provider-side expiry when it
bills, reports an extension only when the provider confirms the new expiry,
reports absence only when absent, refuses rather than degrades an
unsupported command, and, given a second driver over the same provider, lets
a restarted host find by its tag and destroy what a killed one left; a billed
driver must prove the last. Its fixture maps two scenarios onto whatever backs the
driver, a provider that declines an extension and a desktop that outlives its
destroy, so a recorded transport can drive the same checks. The in-memory
driver tests use (`packages/plugin-api/src/fakeDesktopProvider.ts`) is test
scaffolding, imported by path, and not part of the published seam. The
desktop's agent-facing commands are the existing
`octant_computer` set; a host-local desktop without an accessibility tree
returns observations with a screenshot and no elements, so it is usable only by
image-capable models and refuses `needs-image-model` otherwise. Adding `drag`
and `move-cursor` to the command set is its own contract change.

## Lease-bound dev-server preview

A person at a window on this host may share one healthy, Octant-owned HTTP(S)
dev server from a Code task's own worktree with that task's ready host-local
desktop. The Desktop pane asks for a port from 1024 through 65535, prepares a
review naming the process, port and lease expiry, and requires **Share preview**.
Preparation opens no relay. Plan, foreign threads, leftovers and unsupported
providers refuse. The first adapter is the Linux host-local provider with an
available Node runtime; E2B and Cua have no preview adapter. Ordinary desktop
readiness does not depend on Node.

The permission binds this host's live lease and provider, exact Code thread,
checkout/binding/access, reviewing window and observed listener identity. A
review expires after two minutes. The grant ends at the original lease expiry;
extending a desktop does not extend this permission. Every new HTTP request or
WebSocket handshake re-observes the exact owned listener after checking current
lease and task authority. Request targets cannot choose an address, port or
absolute URL; host and forwarding headers do not select an upstream. The host
reuses the ordinary dev-server HTTP/WebSocket relay and its header filters.

**Scoped IPC exception.** The desktop retains its separate network namespace
and no route to host loopback. For one approved preview, the host creates a
mode-0700 private directory outside the desktop's mounts, binds a mode-0600 Unix
socket there, and hard-links only that socket inode into the desktop's already
bound private home. A fresh invocation-only nonce authenticates the bridge;
it lives only in memory and never enters an address, log, journal or upstream
request. Held, no-follow directory descriptors keep long socket addresses short
and must not be inherited by children. A trusted proxy runs inside the existing
capsule, exposes only its own loopback port, and streams through that socket.
No extra host directory, general socket port, network permission or credential
is given to the guest or provider.

Rationale: the existing sequential screen protocol remains unchanged. Binding
outside the guest prevents Node's automatic socket unlink from deleting a
guest replacement during shutdown. The exposed alias is removed only while
its inode still matches; a replacement remains until normal owned-lease
teardown. Removing or replacing the alias can break only that lease's preview.

The bridge permits at most eight connections and eight active HTTP/WebSocket
operations across them, 16 KiB of headers, 64 header fields and an 8 MiB request
body. Admission precedes controller allocation, body reading and relay work;
a saturated socket closes and cancels its operations instead of queuing
rejection responses behind held pipelined requests. WebSocket messages are at most 1 MiB; writes
use backpressure and bounded message queues. Header/request setup has finite
deadlines; the grant's hard expiry bounds open streams and the guest proxy.
The provider startup is bounded, and late results after cancellation are closed.
An unavailable start that cannot confirm its guest stopped retains a cleanup
handle; reporting unavailable alone never erases that ownership.
**Stop sharing**, listener stop, window or permission loss, task/binding change,
provider disablement and lease end cut requests and sockets. An already sent
request may have effects; nothing is automatically replayed. Unconfirmed guest
cleanup keeps access revoked, blocks another grant and asks the person to
release the desktop. Grants and live relay handles never restore on restart.

Grant and close audit events contain only the grant, lease, thread, provider,
port and expiry plus the actual person actor; no page, header, body or nonce is
journaled. Native enablement requires the real production-launch Bubblewrap
proof, including HTTP/WebSocket delivery, denied unrelated host ports/data and
other leases, descriptor non-inheritance, alias replacement and teardown. A
host-process Unix fixture is integration evidence, not namespace evidence.

## Threat model

| Risk                                                     | Mitigation                                                                                                                                                                                                                                      |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A leaked cloud desktop bills silently                    | Journal-before-create, tagged resources, mandatory provider-side expiry, restart reconciliation, verified release, visible failure; a teardown-only path with its retained driver and credential survives thread, recipe, and plugin revocation |
| A person-extended lease dies at the old provider timeout | An extension is accepted only after the driver confirms the new provider-side expiry; otherwise it is refused and the original expiry stands                                                                                                    |
| The app under test or an injected agent reads secrets    | No checkout, home, keyring, session bus, SSH agent, or `OCTANT_*` in the desktop; cloud key never leaves the host                                                                                                                               |
| The desktop reaches the host                             | Own network namespace with no host loopback; standard streams and an explicitly approved lease-bound preview socket only; bounded parsing of everything returned                                                                                |
| Kernel escape from a host-local desktop                  | Same Bubblewrap boundary Code tool launches already rely on; a VM-backed provider is the stronger boundary                                                                                                                                      |
| Transfer used to exfiltrate                              | One named file, refused outside the root or under `.git`, hash journaled, the person sees it; cloud transfers ask while "Confirm each billed desktop" is on                                                                                     |
| Desktop content steers the agent                         | Results taint the thread; standing approvals stop; sensitive-field protection and per-app approval unchanged                                                                                                                                    |
| Another thread or a stale tab takes over a screen        | Leases are thread-bound; a restored tab shows unavailable and never rebinds                                                                                                                                                                     |
| A stream token or provider URL leaks to a client         | The host terminates the provider stream; renderers get only the host's authorized channel                                                                                                                                                       |
| A host-local desktop exhausts the host                   | Host-wide lease cap, per-thread cap of two, hard expiry, idle release                                                                                                                                                                           |

## Maintainer decisions

The maintainer accepted these on 2026-10-26. Each states the rule; the
alternatives considered and the reason for the choice follow it.

1. **First provider.** The first provider is a host-local virtual display in a
   Bubblewrap launch: no new runtime, no account, no cost, Linux hosts only,
   contents are the host's installed apps, kernel-shared isolation. The cloud
   providers, on the person's own account, are **E2B** and **Cua Spaces**
   (named 2026-10-27): VM isolation and image templates, but an account,
   billing, and data leaving the machine. Each is its own bundled driver
   through the same `desktop-provider` seam, so neither gets a shortcut the
   other, or a third-party plugin, could not take. E2B is delivered first. The host-local
   provider exercises the whole seam, teardown, transfer, and pane in a Linux
   container with no account, so the risky host-owned parts are proven before
   money is involved. Not planned: a host-local OCI container provider
   (rootless Podman), which offers real per-Project images but needs a
   container runtime the person installs and a second confinement mechanism
   Octant must verify; it is reconsidered only if per-Project images prove
   necessary locally. _Why two cloud providers:_ offering two keeps the seam
   honest about what is provider-specific, and a person can use the account
   they already have. Rejected: one cloud provider only, which would let the
   seam quietly take one vendor's shape.
2. **Who may acquire a billed lease.** The monthly cap is mandatory. Inside it
   a person confirms each billed lease in every posture while the setting
   "Confirm each billed desktop" is on, which is the default (exception 6 of
   [the Full access rule](approvals.md#guardrail-levels-and-strict);
   maintainer request, 2026-11-12). Rejected: ordinary posture rules with no
   cap and no setting, as for any effect. Spending
   the person's money is not a code effect Full access covers.
3. **Paired devices.** Any client that may open the thread may view and operate
   its desktop. Rejected: view only from paired devices, and local windows
   only. The desktop holds nothing of the host's, and a headless host is mostly
   used remotely. Acquiring a billed lease still needs decision 2's
   confirmation.
4. **Lease limits.** A lease expires after 30 minutes and a person may extend
   it to a recipe maximum of 4 hours; an idle lease is released after
   15 minutes; a thread holds at most two leases; a host runs at most two live
   host-local leases. These are defaults a person can change: lease length,
   maximum, and idle release in the recipe, and the per-thread and per-host
   counts in Settings › Computer use, each from one to eight (Unattended
   work, beside
   [the Full access rule](approvals.md#guardrail-levels-and-strict);
   maintainer request, 2026-11-12). A billed lease always keeps a hard expiry.
5. **Host-local network.** A desktop retains its isolated network namespace.
   A host-local desktop gets network through a filtered egress proxy that
   refuses loopback, private, and host addresses, never by sharing the host's
   namespace (maintainer request, 2026-11-12). Built in
   `hostLocalDesktopEgress.ts` and `hostLocalDesktopLaunch.ts`: offline
   (`network: "none"`) remains the default, and `network: "allow"` attaches a
   per-lease host egress proxy over a Unix socket (`NO_PROXY` keeps the
   capsule's own private loopback intact for explicit dev-server previews while
   refusing host loopback, private ranges, and host interface addresses). The
   later accepted
   [lease-bound preview](#lease-bound-dev-server-preview) is one explicitly
   approved local HTTP/WebSocket port through a private authenticated bridge,
   not a recipe network grant or access to other host ports.

## Lease settings

`DesktopLeaseSettings` (`packages/contracts/src/desktopLease.ts`) holds
`confirmBilledDesktops` (default on), `leasesPerThread` (default 2), and
`hostLocalLeasesPerHost` (default 2), each count bounded from 1 to
`DESKTOP_LEASE_COUNT_MAXIMUM` (8), journaled as
`desktop.lease-settings-changed@1` on the `desktop-spend` aggregate and edited
in Settings › Computer use › Disposable desktops.

- **Person-only.** Only a local window or a device the host's own person paired
  reads or changes lease settings (journaled as that device; maintainer
  decision, 2026-11-13); hub-introduced devices and agents refuse
  `not-permitted` before anything is journaled.
- **Spend cap checked first.** A billed lease is estimated and checked against
  the monthly cap before `confirmBilledDesktops` is read, so turning
  confirmation off never starts a lease that exceeds the cap.
- **Lowering a count ends nothing.** A lower limit refuses only the next lease.
- **Agent extension.** `octant_computer` exposes `extend` (host-local leases
  only; off-machine non-billed and billed leases refuse `agent-cannot-extend`).
  An agent's extension prompt is asked outside the lease's lock so release
  never blocks behind it; if the lease's expiry moved meanwhile, the extension
  refuses `declined`. Agents have no tool that acquires a lease.

## Recipe storage, keys, and offered providers

- **Code Project recipe.** A Code Project stores an optional `desktopRecipe`
  (`change-code-project-desktop-recipe`, `project.code-desktop-recipe-changed@1`),
  edited under Project settings › **Disposable desktop** (local windows and
  Full host-person paired devices; restricted, hub-introduced, and agent
  sessions are refused, and Chat Projects never hold one; Work waits for Work
  leasing). The host validates every save against `DesktopRecipe` (screen,
  four-hour limit, offered provider, network rules, credential or placement
  rules, and hourly cost when billed); no-ops and archived Projects refuse,
  while Remove always succeeds (asking confirmation because it ends running
  desktops).
- **Read afresh on every command.** Running desktop frames remain bounded by
  the screen size acquired with. Removing a recipe, changing its provider,
  credential reference, placement, or machine, or archiving the Project ends
  its running desktops at the next sweep as `recipe-removed`.
- **Cloud API keys.** A cloud recipe's API key travels via `DesktopRecipeKeyChange`
  (`enter` or `remove`) on the Project route and is stored solely in
  `/v1/desktop-provider-credentials/*` under a host-minted reference (never in
  the journal, Project summary, logs, diagnostics, or exports; a window never
  names a reference). Replacing a key mints a new reference and ends existing
  desktops while retaining the old key for teardown until verified release,
  after which sweeps delete retired references (retried across restarts without
  listing the store). Removing a key keeps the recipe on its provider in an
  unstartable state (`no-provider-configured`). `recipe-key` reports honest
  states (`not-saved`, `saved`, `missing`, `rejected` from
  `DESKTOP_CREDENTIAL_REJECTED` on HTTP 401/403, `releasing`, or
  `no-credential-store`) without exposing the secret.
- **Offered providers and setup.** `bundledDesktopProviders` lists `host-local`
  on Linux when ready, `e2b` on every host, and `cua` on Linux and macOS from
  first start. Offering is not enabling: a Project uses a provider only after
  saving a recipe. `needsSetup` (`no-credential-store` or
  `daemon-not-connected`, checked every 30 seconds without connecting) fails
  closed (`needs-setup`) before any provider call and disables selecting that
  provider in the recipe editor. When Cua has no daemon connected, Settings and
  the recipe editor show a plain "Get Cua Spaces" link to `https://cua.ai`
  without bundling, installing, starting, updating, or signing it in
  (maintainer decision, 2026-11-28). The Computer tool service is created
  whenever any desktop provider is offered.

## Host-local provider

The bundled `host-local` driver (`apps/server/src/plugins/hostLocalDesktop/`)
uses `DesktopLaunchPort` (`readiness`, `launch`, `stop`, `inspect`,
`listOwned`, `deliver`) on Linux hosts through `ProcessConfinementPort`
(Bubblewrap).

- **Readiness and loading.** Loaded on every Linux host so teardown and restart
  reconciliation always reap existing desktops; offered for leasing only when
  `sh`, `Xvfb`, `xdotool`, `import`, `base64`, `mkdir`, `rm`, `cp`, and
  `chmod` reported ready at host start. Off Linux, nothing is loaded.
- **Network `allow` currently refused.** Bubblewrap enables network only by
  sharing the host's network namespace, which would reach host loopback against
  [Isolation](#isolation), so `host-local` refuses `network: "allow"`
  (`network-allow-unsupported`) until a filtered egress proxy keeps its own
  namespace.
- **Verified `gone`.** `inspect` reports `gone` only when the process group,
  every process in the desktop's PID namespace (verified by init PID, start time,
  and boot id to prevent namespace-number reuse hazards), its `desktop-lease`
  receipt, and its lease directory are all absent. Metadata lives beside
  `home`/`inbox`, never inside them; `stop` restores directory write bits
  before deletion.
- **Bounded protocol and no provider clock.** Standard-stream frames validate
  PNG headers against the recipe screen, cap reply lines at 64 bytes and
  requests at 10 seconds, accept only a closed keysym map, and carry typed text
  as base64. Host-local leases do not bill and end with the host's lease clock
  or `--die-with-parent`; cancelled acquisitions record their cause and actor.

## Agent control and Desktop pane

- **Send destination binding.** `ComputerUseDestinationSelection`
  (`desktop-lease` + lease id) binds `octant_computer` to a thread's `ready`
  lease at turn admission (`computerUseDestination` takes precedence over
  legacy `computerUseSelection`). On a headless host reporting `leasable`, an
  unspecified destination auto-binds the thread's sole `ready` lease and binds
  none when two exist (never guessing); with no live desktop, Computer refuses
  `no-destination` and points to the Desktop tab. Both Code and Work turns carry
  a destination when their Project has a ready desktop lease. Agents neither
  acquire nor release through `octant_computer`.
- **Apps, screenshots, and approvals.** An app is a file delivered to the
  lease's inbox (`appId` = file name); `launch` copies it into private home,
  marks it executable, and starts it detached with one full-screen window
  (`windowId` 1). Observations are PNG screenshots without accessibility
  elements: `click` takes `x`/`y`, keyboard-focus `type`/`press` work only on
  disposable desktops (refused `unsupported` on This Mac), non-image models
  refuse `needs-image-model` for every command except `stop`, resending a file
  ends existing app grants for that name, and `stop` ends the tool session
  without releasing the lease. Approvals ask in the thread (first answer
  between thread and local card wins; turn posture wins over thread posture);
  outside Strict, app and host-local transfer calls show no card (maintainer
  decision, 2026-12-07). `desktop.operated@1` journals input kind and actor
  before dispatch, never typed text or keys.
- **Desktop pane.** Served at `/api/code/desktops` and
  `/api/code/desktops/frame` under `code.desktop.operate` (Code threads only;
  states: `setup`, `acquiring`, `live`, `interrupted`, `releasing`,
  `release-failed`, `ended`, `not-shown`). Views (`DesktopViewId`) live in
  host memory only—never journaled or reconnected on reload or restart—expire
  after 30 seconds unread (holding idle release while read), and cap at four
  per lease (`view-limit`). Frames poll one authorized request at a time (~4/s
  visible, 0.1/s hidden), validate PNG/JPEG headers against the recipe screen
  (`no-frame` otherwise), and never persist. Person input (`local-user` /
  `remote-device`, batching typed text and wheel scroll) journals without
  approval and resets idle time. The pane offers Start only when acquire would
  not immediately refuse; when the refusal is one the Project's Disposable
  desktop settings resolve (no recipe, setup needed, no cost per hour), it
  offers **Open Project settings** instead, which opens the Project's page,
  since the sentence alone named a place with no way to get there. It confirms
  Release, extends up to 30 minutes at a time
  within recipe maximum, and offers no file transfer. A directly paired laptop
  opens **Desktop** from the selected remote Code thread and closes its view
  when switching threads or closing the pane.

## Cloud providers and E2B

- **HTTPS port (`DesktopHttpsPort`).** Reaches HTTPS on the default port only,
  with no URL credentials, only to hosts the driver declares in code
  (`*.example.com` matches subdomains only), with no redirects, refusing
  transport/identity headers (`Host`, `Content-Length`, `Cookie`, etc.), and
  bounded at 45 seconds, 129 MiB out, and one uncompressed frame in. The host
  validates the URL before reading any key and attaches a key from
  `/v1/desktop-provider-credentials/*` only when a journaled lease of that
  provider recorded that reference. Shared `ScreenshotDesktopControl`
  (`packages/plugin-api/src/desktopScreenshotControl.ts`) handles screen-only
  agent control for both host-local and cloud drivers.
- **Account-scoped reconciliation and confirmation.** Restart reconciliation
  lists each provider account by account (each recorded credential reference);
  a failed account listing skips only that account's orphans while still
  destroying unreleased leases. A cloud recipe must name a credential or a
  daemon placement (C4). A person confirms a billed provider in their tab
  (`confirmedProvider`); billed providers are never on by default.
- **E2B driver (`apps/server/src/plugins/e2bDesktop/`).** Loaded on every host
  for teardown and listed for leasing. Uses `api.e2b.app` (`X-API-Key`) and
  `POST /v2/sandboxes` (default `desktop` template, `Idempotency-Key` = lease
  id, `octantLease` and `octantHost` metadata, timeout = lease expiry + 2 min,
  `autoPause` off, `network: "allow"` permitted because the VM has its own
  network, no public ports). Extensions succeed only when E2B's returned
  `endAt` reaches the requested expiry; release uses `DELETE` and verifies
  absence with `GET` 404 (a paused sandbox counts as present); listings filter
  by `octantHost` up to 20 pages. Screen, input, and files use the sandbox's
  daemon at `sandbox.e2b.app` with an in-memory sandbox token (`Xvfb`, `scrot`,
  `xdotool` argument lists, `/home/user/inbox`); a sandbox reported on another
  domain is destroyed and fails acquire.

## Cua Spaces through the local daemon

The Cua Spaces desktop provider driver—including `DesktopDaemonPort`, recipe
placements, monthly spend-cap rules (decision C5), QEMU isolation (C7), and
route verification—lives in
[Cua Spaces desktop provider](disposable-desktops-cua.md).

## Rationale

The original plan leaned on execution capsules for isolation and a cloud
provider first. Capsules were cancelled, and the host's real boundary is the
Bubblewrap launch every confined process already uses. Starting with a
host-local provider keeps the first consequential code (leases, teardown,
transfer, attribution) testable without spending money, and makes the cloud
driver a translation layer rather than the place where lifecycle bugs are
found.

## Verification

Source entry points: `apps/server/src/computerUse/desktopLeaseService.ts` and
`computerUseDestination.ts` (lease service, destination reporting),
`apps/server/src/computerUse/bundledDesktopProviders.ts` (which drivers a host
lists and what each needs set up),
`packages/contracts/src/desktopLease.ts`, `packages/domain/src/desktopLeasePolicy.ts`,
`packages/plugin-api/src/desktopProvider.ts` and `desktopProviderConformance.ts`
(the seam), `apps/server/src/computerUse/hostLocalDesktopLaunch.ts` (the
host-local launch through `apps/server/src/process/linuxConfinement.ts`),
`apps/server/src/computerUse/desktopArtifactRead.ts` (the transfer's read),
`apps/server/src/plugins/hostLocalDesktop/` (the host-local driver),
`packages/plugin-api/src/desktopScreenshotControl.ts` (agent control of a
screen-only desktop), `apps/server/src/computerUse/desktopHttpsPort.ts` and
`apps/server/src/plugins/e2bDesktop/` (the cloud port and the E2B driver),
`apps/server/src/computerUse/desktopRecipeKeys.ts` (a recipe's key in the
credential store),
`apps/server/src/computerUse/desktopDaemonPort.ts` and
`packages/plugin-api/src/protobufWire.ts` (the local-daemon port and the
seam's protobuf wire helper), `apps/server/src/plugins/cuaDesktop/` (the Cua
driver),
`apps/server/src/computerUse/computerUseToolService.ts` (a send's binding to
a lease), `apps/server/src/desktopPaneRoutes.ts`, and the web Desktop pane
(`apps/web/src/desktop/`). Each slice above lists its
evidence. Lease negatives, restart reconciliation, and real-`bwrap` permission
negatives are the load-bearing checks; a cloud smoke is maintainer-run
(`cloudDesktop.smoke.ts`).
