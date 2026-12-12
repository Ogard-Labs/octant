# Windows provider confinement

[Architecture](../architecture.md#current-release-boundary) states the system boundary.

## Windows below Full access

**Windows below Full access** (maintainer decisions, 2026-11-16 and
2026-12-11). On Windows, the levels below Full access run with each provider's
own approvals and, where it has one, its own sandbox, with no Octant sandbox
claimed: the mode picker and the thread say that Octant's sandbox does not run
there. Under the **pragmatic Windows confinement model** (2026-12-11), Windows
ships Full access with Job Object process-tree reaping, packaged signed
installer update handoff, AppContainer confinement for Octant's confined MCP
servers, outside provider drivers, Canvas export workers, third-party
`cloud-machine-target` workers, and Strict Codex catalog reads, and
[Windows Strict, phase 1](#windows-strict-phase-1) for Codex Work and Code at
Full access. AppContainer-boxing arbitrary Windows shells and non-Codex CLIs
below Full access is **dropped**; those Strict combinations stay refused by
name rather than chasing brittle containerization over third-party Windows
CLIs. Project actions run in the configured Windows shell, Plan stays read-only
through the provider's own plan mode, and Octant's own tools keep their
refusals. Rationale: a person on Windows gets the same provider behavior the
provider's own CLI gives there without Octant claiming a sandbox it cannot
cleanly enforce.

Built (2026-11-16, updated 2026-11-21 for [Windows Strict, phase 1](#windows-strict-phase-1)):
a Work or Code provider turn on Windows below Full access starts outside Strict
with the provider's own approvals, every ask still answered and journaled on the
server (`hostProviderTurnRefusal` in the domain's `guardrailPolicy.ts`). Under
[Windows Strict, phase 1](#windows-strict-phase-1) (**Partly built** —
implemented and verified in hosted Windows CI, pending Gate 5 real standard-user
Windows 11 desktop smoke), the shared Strict control is accepted on Windows for
Work and Code at Full access on a verified native Codex runtime through the
packaged AppContainer and Job Object launcher (`octant-windows-confine.exe`).
Every other Windows Strict case — Chat, Plan, levels below Full access, every
other provider family, provider shims, and Octant-operated tools — keeps
refusing by name before anything is journaled or started, and so does the legacy
Full-access-only sandbox choice without Strict.
The mode picker offers those levels with the line "On Windows the provider's
own approvals decide; Octant's sandbox does not run here", and shows them
unavailable on a Strict thread. Each provider launch decides again from its
own mode, level and Strict value (`windowsProviderLaunch`), so no earlier
launch or cached read admits another: Claude, Codex, OpenCode, Pi and the ACP
agents start unconfined there, read their version unconfined, and are stopped
with their whole process tree, each launch keeping its ownership receipt. A
launch that does not carry its Strict value is Strict. Below Full access an ACP
launch whose person turned the agent's own setup off is refused, with a reason,
wherever the profile holds setup back, since no sandbox can hold that setup back
there (maintainer decision, 2026-11-22;
[Windows launches](provider-runtimes.md#windows-launches)). Codex below Full access
is told to keep its own sandbox (`workspace-write`, `read-only` in Plan) with
its own approvals rather than an external one; a Codex or OpenCode process
started outside Strict is never reused by a Strict session at the same level.
Project actions run there in the terminal shell Settings › Code names.

Built (2026-11-18, maintainer request: providers and Octant's tools on
Windows work as on macOS and Linux, restricted no more than in other agent
workspaces there):

- **Chat.** A Chat thread keeps no folder and no shell. On Windows outside
  Strict it starts unconfined on every provider family (maintainer decision,
  2026-11-19: outside Strict, the provider's own rules apply and Octant adds
  none of its own), except an ACP agent whose own setup is turned off while it
  holds back setup in the home folder, which is refused with a reason
  (maintainer decision, 2026-11-22): Codex, whose Chat threads get no execution environment and
  start with the shell, image, plugin and app features off on every platform;
  Pi, which starts in Chat with no built-in tool, no extension and none of the
  person's resources; Claude, whose Chat session on Windows holds no file or
  shell tool at all (`Read`, `Grep`, `Glob`, `LS`, `Edit`, `Write`,
  `NotebookEdit`, `Bash` and its task tools are left out of the session's tool
  list), where elsewhere those tools ask and are declined inside Octant's
  sandbox; OpenCode, which launches unconfined with a deny-everything Chat
  permission ruleset of its own (`*` denied, keeping only Octant's session tool
  bridge and 2.x `question` open) and no Octant isolation; and ACP agents,
  which launch unconfined on their own permission handling with no Octant
  isolation. Provider cards and Settings capability copy state honestly that on
  Windows outside Strict OpenCode's own permission rules, not Octant, keep its
  file and shell tools off in Chat (and its command templates and plugins run
  as they do in OpenCode itself), and that an ACP agent's own permission
  handling, not Octant confinement, applies in Chat. Chat under Strict is
  refused on Windows like every Strict launch there ("Strict needs a sandbox
  Windows doesn't have yet").
- **Octant's own terminals and harness shell.** Outside Strict they run on
  Windows unconfined at every level: a thread or Project terminal, which the
  person types into, opens the configured shell at every level but Plan, and
  the harness shell runs each command in that shell, still asking the person
  below Full access as it does elsewhere (`resolveThreadElevation`). Under Strict, or with the sandbox kept at Full
  access, they refuse before anything is journaled or started
  (`hostSandboxRefusal`, read with the thread's resolved Strict value; work
  that names no thread counts as Strict), and a harness command is refused
  at the moment it runs, so Strict turned on mid-turn holds the next one. A
  Windows command has no Octant egress rules or registered-server relays,
  having no sandbox to hold them to, and a child run without network
  authority runs no command there. The Code thread terminal elsewhere keeps
  the confinement it has at every setting.
- **App-managed tools for OpenCode and the ACP agents.** A Windows launch
  has no Octant sandbox, so it reaches the host's loopback tool bridge (an
  HTTP endpoint opened only with its per-bridge bearer token) directly, and
  the tools are reported and offered there as on macOS and Linux
  (`appToolBridgeReachesLaunchOn`); no named pipe or relay is needed.

## Windows confinement design

**Windows confinement design** (step 2; maintainer decision, 2026-11-15:
write it now, knowing it cannot yet run on a person's Windows machine). A
confined launch on Windows starts through a fixed native launcher,
`octant-windows-confine.exe` (source in `apps/desktop/native/windows-confine`),
the counterpart of `sandbox-exec` and `bwrap`. The shared confinement port
builds its arguments from the same `ProcessConfinementPrepareInput`
(`process/windowsConfinement.ts`, with the pure plan in the domain's
`windowsConfinementPolicy.ts`); the launcher runs unconfined as the broker,
starts the command, and removes what it added when the command ends.

- **Process.** Each launch gets a fresh AppContainer profile,
  `Octant.Confined.<32 hex>`, created at start and deleted at exit, and a job
  object with kill-on-close, die-on-unhandled-exception, no breakaway and the
  desktop, clipboard, global-atom and system-setting UI limits. The job is
  attached at creation (`PROC_THREAD_ATTRIBUTE_JOB_LIST`), so the command runs
  no instruction outside it and no child escapes it. Ending or losing the
  launcher closes the job and ends the whole tree: the Windows stop that
  process groups give elsewhere, so `refuseNewSession` needs no rule. A launch
  that may neither fork nor exec (Plan, Chat) gets an active-process limit of
  one, since on Windows both are one call. When the command exits, the rest
  of its job ends with it, as a capsule's PID namespace does on Linux.
- **Files.** An AppContainer is deny-by-default: its SID reaches only objects
  whose DACL names it or ALL APPLICATION PACKAGES, which system folders carry
  and the person's profile does not. The launcher adds one inheritable allow
  entry for the container's SID per grant: the bound root and extra folders
  (modify, or read when the launch may not write them), the temporary
  directory and extra write roots (modify), read roots and the program's own
  folder (read, which also lists and runs). A grant ALL APPLICATION PACKAGES
  already holds, as on System32 and Program Files, writes nothing, so Octant
  never edits a folder it does not own. A grant whose path passes through a
  junction or link anywhere, not only at its last name, is refused, because
  an entry set through it lands on what it points at (`C:\alias\.aws`, with
  `C:\alias` a junction to the home folder, would grant the real `.aws`).
  The launcher opens every component from the drive root down as itself and
  without delete sharing, holds them while it edits, and requires the held
  object's final path to be the path asked for.
  A file is not carved out of a grant: on Windows Server 2025 the launcher
  wrote an explicit access-denied entry (all file rights) for the container's
  SID on a file beneath its grant, `icacls` listed it first, and the
  container still read the file. Why is not established (the read ran in the
  confined process, which opened the file after the entry was written), so
  no design relies on a deny entry. So a carve-out the launch
  asks for inside a grant (isolated roots and extra denials) refuses the
  launch; one outside every grant needs nothing, since the container already
  misses it. The other direction keeps the shared port's meaning: an isolated
  root denies its whole subtree and an extra write denial the writes beneath
  it, and only the launch's own write roots are allowed past them (a
  capture's one writer carries its directory as both), so any other grant
  beneath an isolated root, and any other writable grant beneath a write
  denial, refuses the launch. For the same reason a read-only bound root
  beneath a folder the launch may write (a checkout under its temporary
  directory) refuses the launch: the writable folder's inheritable entry
  would reach the checkout, and nothing on Windows takes it back. A write
  root inside a read-only checkout is its own explicit grant and is allowed,
  as the other platforms re-allow it. At exit the launcher removes its
  entries by rewriting the object's explicit entries itself, because the
  standard revoke mode leaves deny entries behind. Every grant and removal
  reads a DACL and writes it back whole, so launchers in one session take a
  shared lock (`Local\octant-windows-confine-acl`) from the read through the
  write: two launches on one checkout would otherwise drop each other's
  entry, or one's cleanup erase the other's live grant. Removal takes out
  only entries naming its own container's SID. A lock not had within a
  minute refuses the edit.
- **Secret guard as an OS rule.** No grant is made at, inside or above a
  protected location; the plan refuses such a launch, so every protected file
  stays outside every grant and the container's default denial refuses it. A
  runtime's own account home is the one exception, from inside it, as on the
  other platforms. A pattern entry (browser stores under `AppData`) refuses a
  grant at or above its folder, and a grant that is itself a match or sits
  inside one (a read root naming a `Cookies` file); a grant inside it with
  levels of the pattern left is walked at launch, and a match, a walk past
  4,096 entries, or a folder the host cannot list refuses the launch. A file
  grant (`~/.ssh/config`) has nothing beneath it to walk, so the check of the
  file itself is all it gets. Its entry names the file alone; the parent folder
  gets none, so the file's siblings stay unreachable. Measured on Windows
  Server 2025: a program that opens the file by its path reads it (curl did),
  and one that first lists the parent folder is refused (cmd's `type` was). A path the guard cannot spell is
  refused: a share, device or drive-relative path, a rewritten name (`.`,
  `..`, a trailing dot or space, a stream) and an 8.3 short name, which opens
  the same folder under a spelling no entry names. A whole drive is never
  granted.
- **Network.** `none` gives the container no capability, so no socket
  reaches anything. `allow` gives the `internetClient` and
  `privateNetworkClientServer` capabilities; the host's own loopback stays
  unreachable, stricter than Linux `allow`. `proxied` is refused: an
  AppContainer reaches the host's loopback, where the egress proxy listens,
  only after an administrator exempts it, so the proxy-only boundary has no
  Windows form yet and a launch is never widened to open network instead. The
  inbound, loopback and server relays are refused for the same reason.
- **Refused, not dropped.** A read-everywhere grant (it would take an
  inheritable entry on every drive), Seatbelt `extraRules`, simulator
  control, a pinned credential recipient (it needs `proxied`), and a program
  that is not a `.exe` (a `.cmd` shim or script needs an interpreter chosen
  on purpose, which step 3 decides). Each refusal is `incompatible`, so a
  launch never runs with less confinement than it asked for.
- **Full access** is full access here too: no AppContainer, no grants, no
  network rule. The launcher's form of it is the job object alone
  (`--full-access`), so a stop ends every process the launch started. Step 3
  does not use it yet: until the launcher is packaged, a Full access launch on
  Windows starts directly and stops through the tree stop described there.
- **Not confined or not yet known.** The registry and named objects are what
  an AppContainer gives by default (its own hive view and object namespace;
  no per-launch rule is added). Writing an inheritable entry walks every
  existing file under the grant, and that cost on a large checkout is not
  measured. A pattern match created inside a grant after the launch starts
  is reachable: it can arise only in a grant inside a pattern entry's folder,
  and a read grant cannot create one. A launcher killed outright leaves its entries and
  profile behind, naming a SID no later launch receives. The child inherits
  the launcher's environment, so its caller must point `TEMP` and `TMP` into
  the granted temporary directory. Interactive terminals (ConPTY) under the
  container are not measured.
- **Off by default.** `makeProcessConfinementLive` refuses `win32` exactly as
  before unless its caller passes `unverifiedWindowsConfinement` with the
  launcher's path, and no production caller does, and the launcher is not
  packaged. Step 3 lifted only Full access with the sandbox off; every
  confined launch, and so every guarded level, stays refused until the
  launcher has run a real provider on a person's Windows machine.
- **Evidence.** The plan, argument building, refusals and the off-by-default
  gate are pure tests that run on Linux CI, and the plan's also on the hosted
  Windows package job. The `launcher` job of the Windows native confinement
  workflow builds the launcher on `windows-2025` and drives it through the
  server's own port against owned fixtures: exit-code relay, reads and writes
  inside the bound root, a read root that refuses writes, refusal of an
  ungranted folder and of a file in the home folder (each by Windows'
  access-denied answer), a file granted on its own being readable by its
  path while its parent folder gets no entry, the port
  refusing a folder that holds a browser store, the launcher refusing a grant through a junction and leaving the
  junction's target untouched, a child refused by the job's quota under the process limit and
  allowed without it, curl failing to resolve a host without a capability
  and fetching the same page with one, the container's entry present while
  it runs and gone after, two launches on one checkout at once keeping both
  entries and removing both, and the whole tree ending when the launcher is
  killed. That runner
  is an administrator account on Windows Server; an ordinary account, a
  desktop Windows release and a real provider remain unverified.

## Windows Strict, phase 1

**Scope (maintainer decisions, 2026-11-21 and 2026-12-11).** Windows Strict
covers Work and Code at Full access on a verified native Codex runtime (using
Codex's own elevated Windows sandbox with the thread's folders as writable
roots and protected stores denied; see
[Codex's own sandbox](#codexs-own-sandbox-on-windows) below), while Octant's
packaged AppContainer and kill-on-close Job Object launcher
(`octant-windows-confine.exe`, with durable pre-ACL lease recovery) confines
Strict Codex catalog reads as well as Octant's own confined MCP servers,
outside provider drivers, Canvas export workers, and third-party
`cloud-machine-target` workers. AppContainer-boxing arbitrary Windows shells and
non-Codex CLIs below Full access is dropped (2026-12-11); those Strict paths
stay refused by name. Hosted Windows CI covers the launcher, ACL/profile
recovery, and native Codex smoke; Gate 5 real standard-user Windows 11 desktop
verification remains a maintainer check.

### Codex's own sandbox on Windows

**Rule (maintainer decision, 2026-11-22).** Under Windows Strict, Octant no
longer confines the Codex process. The process runs with its own home, sign-in
and history, and is started with Codex's elevated Windows sandbox selected
(`windows.sandbox = "elevated"`). Every thread hands that sandbox a named
permissions profile: the thread's bound folder, extra folders and a chosen
policy's writable folders as its only writable roots, and every store the
secret guard protects denied to its commands, the account's own `auth.json`
included (the process reads it outside the sandbox; no command needs it).
Turns run with no approvals inside it, and a command it refuses fails rather
than leaving it. Before a thread starts, the server asks Codex
`windowsSandbox/readiness`; anything but `ready`, an older Codex without that
request, a Codex before permission profiles, or a protected store Codex's
globs cannot name refuses the thread by name before it starts. The two version
checks guard different things. Permission profiles have a measured floor:
0.169.0 is the first release that took a named profile from a thread's config
and refused its `deny` paths (the same floor as the guarded levels outside
Strict, `CODEX_PERMISSION_PROFILES_RELEASE`), and without a profile the deny
list cannot reach Codex at all. The elevated sandbox's own floor is not pinned,
so it is never inferred from a version: the readiness request is the check, and
a Codex that cannot answer it is refused. Nothing
retries without the sandbox, and Codex still works with Strict off. A writable
folder that overlaps `CODEX_HOME` and a profile-root `CODEX_HOME` keep
refusing: Codex leaves its home out of its commands' writable roots
(`filter_sensitive_write_roots`) only when the home is not itself granted. A read-only
folder beneath a writable one refuses too: the profile carries writable roots
and denials only, so it could not stay read-only. So does a writable folder
whose name holds a character Codex reads as a pattern (`*?[]{}`), which Codex
cannot take literally, and a `CODEX_HOME` at or inside a location Strict
denies to everyone (a runtime's own sign-in folder excepted), which cannot be
carved around without also denying the helpers Codex's commands start from.
Codex's `/review` runs in the same profile, so the reviewer reads no protected
file either.

**Limit: Git metadata.** The profile extends Codex's built-in workspace
profile, which keeps each writable root's `.git` read-only. Commands can edit
the checkout but cannot stage or commit, and with no approvals that fails
rather than asking. This is kept on purpose: a writable `.git` would let a
confined command plant hooks that the person's own unconfined Git later runs.
Git operations stay with the person, or with Strict off. Gate 5 confirms the
behavior on a real machine.

**Exception to the no-administrator rule.** The elevated backend runs commands
as Codex's own local sandbox accounts, created by Codex's one-time setup, which
asks an administrator to approve it. That approval is Codex's own setup and is
never requested by Octant. A person who has not done it, or cannot, gets the
refusal "Windows Strict runs Codex's commands in Codex's own Windows sandbox,
and its one-time setup has not been done" with the way forward.

**Rationale.** Confining the whole Codex process forced shared `CODEX_HOME`
writes: Codex writes rollouts into date folders every thread shares, takes
thread writer locks in one shared folder, and compresses other threads' old
rollouts. Anything the process could write, its commands could write too, so a
confined command could change or delete another thread's history (a finding on
the phase 1 build). Confining only the commands matches how Codex itself
confines them, and how other apps that run Codex pass its sandbox settings
through. The unelevated backend is not used: its restricted token cannot make
deny-read entries take part in read checks, and it refuses a profile with
deny-read paths, so protected stores would stay readable.

**Two postures, one control.** Outside Strict the provider holds the level with
no Octant sandbox, on Windows as on macOS and Linux
([Octant adds no restrictions of its own unless Strict is on](approvals.md#approval-policies)).
Strict is Octant's confinement at every level. Phase 1 adds no Windows-only
label, switch or preference: the person turns on the same Strict control at
thread, Project and Settings scopes, with its existing resolution (the thread's
choice, else its Project's, else Settings', else off), explicit Off, replay
rules and the protections Strict adds beyond the sandbox on every platform.
The legacy Full-access-only sandbox preference is not reused and never returns
as a Windows control. On Windows a saved or inherited Full-access-only choice
without Strict keeps refusing by name, as today; it is never read as Strict,
reinterpreted or migrated into it. With Strict off nothing changes: open Full
access, the levels below it with the provider's own approvals, warnings, and
other platforms behave as they do today.

**What phase 1 accepts.** Each Windows Strict case below is decided on the
server before anything is journaled or started, and again at each launch from
that launch's own mode, level, provider and Strict value. The mode picker and
the Strict control show the server's answer: on a Windows Strict thread they
offer Full access only for a verified Codex runtime and show every other level,
and Strict on another provider, unavailable with the refusal.

| Windows Strict case                                                                                     | Phase 1 result                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Work or Code at Full access on a verified native Codex app-server executable and version                | Accepted. Native shell commands and edits run inside Codex's own elevated sandbox ([rule](#codexs-own-sandbox-on-windows)). Missing sandbox setup, an incompatible build, account layout or policy refuses by name before a thread starts. |
| Chat, Plan and every level below Full access, on any provider                                           | Keeps refusing by name ("Strict needs a sandbox Windows doesn't have yet").                                                                                                                                                                |
| Claude Code, OpenCode, Pi, ACP agents, Octant Harness, other runtimes or provider shims, at every level | Keeps refusing by name before probe or spawn. Admission is per runtime and version, not per family of executable files.                                                                                                                    |
| Octant-operated file reads and writes, terminals, checks, Project actions, language and debug processes | Keep today's refusal under Strict, unadvertised and enforced on direct tool and command routes before host-side I/O or spawn: "This operation cannot run inside the Windows sandbox yet."                                                  |
| The legacy Full-access-only sandbox choice without Strict                                               | Keeps refusing by name. It never returns as a Windows control.                                                                                                                                                                             |

Under the 2026-12-11 pragmatic Windows confinement decision, Octant does not
pursue AppContainer-boxing arbitrary Windows shells or non-Codex CLIs below
Full access; the table above is the intended Windows Strict boundary, and any
future widening to another runtime or Octant operation requires an explicit
design decision and OS-enforced confinement proof.

**Executable extensions on Windows.** Supervised stdio plugin MCP servers,
outside provider drivers, Canvas export workers, and third-party
`cloud-machine-target` workers run on Windows only through
`octant-windows-confine.exe` (fresh AppContainer SID, minimal read-only ACL
grants for the plugin bundle and runtime directory, writable grants only for
`PLUGIN_DATA` and a fresh private temporary folder for MCP servers or strictly
the fresh private temporary folder for outside drivers and workers, stripped
environment with no ambient host secrets or broker coordinates, durable pre-ACL
lease cleanup, and a kill-on-close Job Object). Outside provider drivers,
Canvas export workers, and third-party `cloud-machine-target` workers run on
the server's own `.exe` runtime (`bun.exe` in dev, Electron run as Node in
packaged builds, with `--preserve-symlinks` and `--preserve-symlinks-main` on
Node/Electron), run with `--active-process-limit 1` (no child processes) and
zero network capabilities, keep their package root read-only, stage host
worker bootstraps inside their private temporary folder (for Canvas export and
cloud-machine workers), and are admitted on Windows only when
`octant-windows-confine.exe` is present (staying `host-prohibited` when
absent). Stdio plugin MCP servers default to zero network capabilities, refuse
host loopback egress proxies fail-closed rather than widening network access,
and refuse `.cmd` or non-`.exe` binaries. Every confined Windows extension
launch fails closed when `octant-windows-confine.exe` is unavailable and never
falls back to an unwrapped spawn. Language servers and debug adapters keep
their existing Windows rules above.

**Boundary.** For a Codex thread, [Codex's own sandbox](#codexs-own-sandbox-on-windows)
replaces the launcher described in this paragraph and the next; the launcher
rules still govern Strict catalog reads and any later runtime admitted through
it. The server resolves the effective turn, bound checkout or Work
folder, explicit grants, protected locations, network policy and provider before
starting a thread runtime or accepting an executable tool operation. A window,
catalog probe or saved preference cannot grant launch authority. The existing
fixed native launcher, supplied by the Windows package and selected only by the
host, starts the runtime with a fresh AppContainer SID and a non-breakaway,
kill-on-close Job Object attached at process creation. The AppContainer and
filesystem ACLs enforce file access; the Job Object contains the process tree and
owns stop, not file permissions. Require both for the runtime and its descendants,
with no inherited host authority or handles beyond the admitted I/O. Strict at
Full access on Windows is therefore the container and grants, never the job
object alone that today's launcher applies to Full access. If the launcher,
policy, token or job cannot be verified, refuse before workload code runs. Never
substitute a provider sandbox, an unrestricted process or an unrestricted probe
for this admission, and never retry unconfined after failure.

Use only the bound folder, explicitly authorized grants and the smallest
declared support paths (read-only runtime/toolchain, launch-private scratch and
provider state). The OS must deny writes outside that set and reads of protected
personal files and other accounts; a narrow provider-owned account grant, if
needed, follows the existing credential broker rules. Verify the effective ACLs,
including ambient package access, rather than assuming an AppContainer excludes
every host file. Accept only supported local path and filesystem forms. Require
native object identity and reparse-aware checks for the executable and every
grant component at admission, and hold the admitted objects through setup. For
the lifetime of the run, access through a link, junction or changed path must
still be checked by the OS against the actual destination object's rights. A
string comparison or a one-time scan is not proof of that invariant. Refuse a
root or layout if inherited ACLs, aliases or concurrent changes cannot preserve
it. Do not solve this by granting a broader parent directory.

**Codex admission.** For a Codex thread this paragraph is superseded by
[Codex's own sandbox](#codexs-own-sandbox-on-windows): the app-server starts
directly, and its commands, not the process, are confined by Codex's sandbox.
What follows still governs the confined catalog read and any later runtime
admitted through the launcher. Admit only an explicitly verified native Codex app-server
executable and version, told the sandbox is external as Strict tells it on other
platforms, with no routine approvals inside the boundary beyond the asks Strict
keeps everywhere. The admitted program must start and use shell and edit from
inside the container with the exact supported package, account and toolchain
layout; no command shim, alternate Windows launcher or guessed interpreter.
Use its existing stdio channel. When effective policy allows direct network,
give the launcher only the capabilities for that mode, with host loopback still
unavailable. A no-network launch never gets network to make a provider work; if
the runtime cannot operate in the requested mode, refuse it. No ambient keys,
loopback exemptions or new relay in phase 1. Do not expose any provider
configuration or integration that can dispatch the turn's work to an
unconfined host process or another service in place of this boundary.

Report named reasons before dispatch, with actionable choices and no sensitive
paths or credentials in receipts. Handshake or start failure must clean up the
attempt and say the confined runtime did not start successfully; never claim
that no process started if setup had progressed past process creation. Keep
independently authorized person actions separate from runtime authority.

**Lifecycle.** Use a new launch for each admitted provider session; never adopt an
open provider session or share with catalog, another thread, a session outside
Strict, or a different policy. Resume uses a fresh confined process, even when
reusing conversation history. Bind active work to an immutable receipt for the
owning thread/session, provider identity, Strict value, verified grant
identities and policy. A permission change cannot widen an active job; stop on
revocation, and apply the new policy only after verified teardown and fresh
admission. On Stop, cancellation, completion, initialization failure, or loss of
the host owner, revoke the lease and stop the whole job; require verified
descendant exit before normal cleanup. Do not use a PID-only tree walk as the
confined path's authority.

Record the private, durable launch identity, profile and verified grant
identities before changing ACLs. Clean up owned SID entries (including inherited
effects) and profile on normal exit. After an abrupt loss, recover under the
same serialization used for grants, before any affected new admission. Prove
the old launch is dead, remove only the recorded SID's entries on verified
objects, preserve unrelated ACL changes and live launches, and verify profile
removal. Recovery is bounded and idempotent; refuse affected launches and report
cleanup pending if identity, termination or restoration cannot be verified.
The runtime cannot write the ownership record. A stale entry or a killed
launcher is not evidence of successful cleanup.

**Limits in phase 1.** These are limits or prerequisites, not changes to the
existing Windows launcher or a commitment to fix all Windows workflows.

| Known gap                            | Proposed disposition                                                                                                                                                                                                                                                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Protected store inside a grant       | Keep whole-launch refusal and identify the conflicting grant category. Suggest a narrower clean grant or another host, not weakening the protected list. Do not rely on deny entries or runtime exceptions to carve out protected content. Refuse writable layouts where a later protected match cannot remain denied. |
| Lone file and parent enumeration     | Direct access only when the file grant is supported; never add parent listing or sibling access implicitly. An adapter requiring enumeration of an ungranted parent is not admitted.                                                                                                                                   |
| Read roots under a write grant       | No change to existing overlap semantics elsewhere. In phase 1, refuse an effective requirement for read-only access that the proposed write grant cannot represent; do not change generic read-root precedence.                                                                                                        |
| ConPTY and large checkouts           | Interactive Octant terminals stay unavailable under Strict until native containment and stop are proven. Measure grant, stop and cleanup cost on a representative large checkout; bound setup and refuse partial or timed-out grants. Do not claim a performance floor from hosted fixtures.                           |
| Launcher killed outright             | Whole-job stop and verified ACL/profile recovery are separate requirements; recovery is a prerequisite for phase 1, not a separate approved repair to other routes.                                                                                                                                                    |
| Proxied network and host relays      | Refuse by name when required: "The requested network limits are not supported by the Windows sandbox." Never replace proxy-only access with direct access or turn off the person's Network limits.                                                                                                                     |
| Other providers and real Codex turns | Existing native Windows paths outside Strict are unchanged. Fake-provider launch, version and stop evidence does not establish a whole confined turn; the real-provider gate below is required.                                                                                                                        |

**Verification for the build phase (not run by this proposal).** Use disposable
folders and synthetic protected-file fixtures for denials. Capture exact source
and package identity, Windows version, account privilege, provider version,
case and outcome; an administrator-hosted runner is not a standard-user smoke.

| Gate                       | Evidence required before accepting Strict on Windows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Admission and defaults  | Windows server CI tests Code and Work at Full access with Strict on and off, inherited On, explicit Off and old journal absent, and asserts that Strict below Full access, in Chat and Plan, on every other provider, and the legacy Full-access-only choice without Strict still refuse by name. With Strict off, existing Full access and the levels below it launch and ask as before. Provider tests cover a supported executable fixture and unsupported runtime, executable, policy and missing-launcher cases; refusal reaches the caller and no unrestricted probe, spawn or retry occurs.                                                                                                                                    |
| 2. Native boundary         | Windows launcher CI proves in-root and explicit-grant effects succeed, read-only paths stay read-only, ungranted sibling writes and synthetic protected-file reads are denied, and access remains denied for child processes and junction destinations. Check unsafe or changed grant identities, unsupported policy overlaps and network modes, and no partial grants on setup failure.                                                                                                                                                                                                                                                                                                                                              |
| 3. Octant operations       | Windows server tests assert terminal, file and other tool requests stay unavailable in advertised capabilities under Strict and fail before host-side I/O or spawn when sent directly. Compare the corresponding behavior with Strict off.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 4. Lifecycle and recovery  | Windows CI switches Strict off, on and off again, changes grant authority, and interrupts both initialization and a live turn. Verify new process identity, whole-job exit on Stop and owner loss, normal cleanup, interrupted recovery on restart, and preservation of unrelated ACLs and another live launch. Include a bounded failure when cleanup cannot be proved.                                                                                                                                                                                                                                                                                                                                                              |
| 5. Windows 11 release gate | On an ordinary Windows 11 account with the candidate package and real supported Codex, after Codex's one-time elevated sandbox setup, run a complete Strict turn at Full access in Code and Work, and check the named refusal on an account where that setup was not done: command and edits in the checkout and an explicit grant without routine prompts; verify synthetic sibling/protected denials, stop and descendant/ACL/profile cleanup, the refusals for other levels and providers, and Full access and Codex's native Auto with Strict off. Record bounded grant/cleanup timings for a large checkout. Track this smoke once in the maintainer acceptance list. No support claim until this and the Windows CI gates pass. |

Stop and ask the maintainer if this would require administrator rights, a
driver or privileged helper; change behavior with Strict off; weaken the
boundary to admit a runtime; add a Windows-only control or label; or read the
legacy Full-access-only preference as anything but a refused previous choice.
Do not proceed from proposal to build without explicit approval.
