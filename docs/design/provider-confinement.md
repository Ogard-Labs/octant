# Provider process confinement

[Architecture](../architecture.md#security-and-authority) states the system boundary.

## Sandbox and confinement matrix

- **Escape probes run where the sandbox ships.** The macOS CI job runs the
  darwin-gated Seatbelt suites against the real `sandbox-exec`: the
  confinement profile's write, Keychain, home and egress denials; a confined
  child that starts its own session; a wrapped runtime's network; the secret
  guard and a credential command.
  The Linux client-trust job installs Bubblewrap and proves a provider
  runtime's capsule cannot read the person's credentials beside its Project
  or inside a home opened as one. The packaged folder confinement gate (App
  Sandbox, its XPC broker and a security-scoped folder) runs as
  `bun run smoke:packaged-work-confinement` in its own macOS workflow, on the
  hosted macOS runner for branch pushes that touch the gate, its workflow
  or its three scripts. Temporary merge queue branches skip this repeat run.
  It can also run by hand on any arm64 Mac that already allows UI scripting.
  The escape suite's `README.md` describes each layer beside its fixtures.
- **Sandbox.** Git, terminals, test runners, extension executables, and every
  provider `--version` read launch through one shared confinement port
  (`ProcessConfinementPort`), and so do provider runtimes except where the
  confinement matrix below says a runtime is unwrapped. Version reads preserve
  the configured program's invocation path, including a launcher's name and
  sibling-asset lookup, while retaining their existing install-tree read roots,
  private scratch home, and network denial. A version read may exec and fork,
  because launchers start the real program, and the child inherits the
  profile; a computed read root that is the home folder or one of its
  ancestors is dropped. A script's interpreter reads its own install tree,
  two levels above where its link leads (a uv tool's virtualenv `python3`
  is a link into uv's managed Python, whose standard library sits there),
  for a version read and an ACP agent's launch alike. On Linux, an executable symlink
  already exposed by its nearest bind mount needs no redundant bind over the
  link; its canonical target remains granted separately. On macOS that is
  `sandbox-exec` with deny-default Seatbelt profiles; on Linux it is Bubblewrap
  (`bwrap`) with private `/tmp`, bound roots, and no unconfined fallback.
  A Plan launch's temporary directory is its own, removed when it exits or is
  refused, never the shared temp root, and a temp root inside the checkout is
  refused. Where Octant does not wrap a Claude launch, its `TMPDIR` is
  unchanged and only the runtime's own scratch (`CLAUDE_CODE_TMPDIR`) moves:
  to the thread's folder in the data directory, or for a Leave no trace thread
  to a per-launch folder removed at exit
  ([runtime scratch](runtime-claude.md#runtime-scratch)). This adds no grant.
  Octant's sandbox settings still name only the Project's folders and the
  policy's write roots. The Strict lifetime scope adds no filesystem wall on
  macOS, and on Linux it binds the root filesystem writable (maintainer
  request, 2026-12-13). A terminal launch may read metadata, never data, on
  each exact ancestor of its own shell-state directory, so other threads'
  histories stay unreadable. On macOS it may also read the two xcode-select
  links, literally, or `/usr/bin/git`, `make` and `cc` say no developer tools
  are installed. A macOS launch whose egress is `allow` may reach the system
  trust daemon and the system keychain roots so TLS verifies; user keychains
  and offline launches stay denied.
  The child runs `--unshare-all`, regains the network only when egress
  resolves to `allow`, dies with its parent, and gets a new session except for
  interactive terminals. Its own PID namespace ends with the capsule, so a
  descendant that called `setsid()` still ends when a terminal or a
  `repo-tooling` language server stops. When a turn ends and revokes a
  confined launch that is still running, the revoke waits for that namespace
  to end, not only for the outer Bubblewrap process: the kernel ends the
  namespace after that process has exited, and on a loaded Linux runner a
  detached writer inside kept appending for milliseconds after the exit. The
  revoke reads which child of the outer process starts the namespace, kills
  that child as well as the outer process, waits until it has exited, and
  fails after 30 s, so the turn reports its cleanup incomplete rather than
  done. Killing the child directly matters because Bubblewrap arranges for it
  to die with the outer process only partway through its setup: on a loaded
  Linux host, a revoke right after launch killed the outer process before
  then, and the namespace kept running. A launch that has
  already exited, on its own or stopped by its provider, is not waited for:
  its namespace ends milliseconds after it, still confined, and by then its
  first process has moved to another parent where the host cannot find it.
  Seatbelt has no PID namespace: on
  macOS the profile of a language server and a debug adapter refuses
  `setsid()`; a terminal allows it so `tmux` and `script` work, and such a
  child outlives the terminal but keeps its confinement. Closing a terminal
  also ends every process on its controlling terminal; a `posix_spawn` child with its own session remains a
  residual. The rule, its measurement, and its reason are under
  [Repository tooling](language-services.md#repository-tooling). Every confined launch passes `--cap-drop ALL`, so the
  capsule's effective capability set is empty whether or not the server runs
  as root. Bubblewrap started by uid 0 otherwise keeps every capability:
  measured on bwrap 0.9.0, a root capsule remounted a read-only bind writable
  and wrote the host file through it, and unmounted a deny overlay to read
  what it hid, so read-only binds of `/etc` and `/usr` bounded nothing.
  Unprivileged Bubblewrap already drops them. A root host's confined command
  therefore cannot write what only root's privileges would allow, such as
  another user's file in the bound root. `--cap-drop` arrived in bubblewrap
  0.2.0; an older one exits on the unknown option before starting the
  command, so the launch fails closed rather than running with capabilities.
  Dropping capabilities does not stop uid 0 writing sysctls by their owner
  bits, and Bubblewrap's own `/proc/sys` cover never applies, so the capsule
  binds `/proc/sys` read-only: measured on bwrap 0.9.0, a root capsule without
  capabilities still wrote `kernel.core_pattern`, which runs a program as host
  root on the next crash. A capsule cannot regain capabilities through a
  nested user namespace: its inherited mounts stay locked, and mapping the
  host's uid 0 needs a capability it no longer has.
  Full access's deny-only host-root bind keeps the host's own authority and
  does not drop them. It shares the host's process namespace, so its
  extension and host-auth denials hold only while the runtime sits in a user
  namespace of its own, which is how Bubblewrap runs for an ordinary user:
  reading another process's `/proc/<pid>/root` needs `CAP_SYS_PTRACE` over
  that process's user namespace, and the capsule never holds it over the
  host's, so the same uid is not enough. Measured on bwrap 0.9.0 as an
  ordinary user, the runtime was refused the `/proc/<pid>/root` and
  `/proc/<pid>/cwd` of both its Bubblewrap parent and another of that user's
  processes. On a root host the denials are therefore not a boundary:
  Bubblewrap started by uid 0 makes no user namespace, so the runtime is host
  root in the host's namespaces and can read a denied file through another
  process's `/proc/<pid>/root`. Measured on bwrap 0.9.0, that worked with no
  capabilities at all, and dropping `CAP_SYS_ADMIN` stopped only `umount`.
  A setuid-root Bubblewrap makes no user namespace for an ordinary user
  either; measured on bwrap 0.9.0 installed setuid, the runtime read the
  denied file through both processes. Octant therefore refuses a setuid
  Bubblewrap for this bind: before the launch the server reads the setuid
  bit and owner from the `bwrap` file the kernel would run
  (`bubblewrapPrivilege`), and a setuid one, whatever its owner, refuses
  Full access as `incompatible` with a sentence telling the person to enable
  unprivileged user namespaces and install a Bubblewrap that is not setuid,
  or to choose a narrower permission. A Full-access launch that is not
  wrapped is unaffected, since it has no denials to keep. Hiding host
  processes would take away what Full access grants. The restricted capsule
  does not depend on the user namespace for this and is not refused for a
  setuid Bubblewrap: `--unshare-all` gives it a PID namespace and its own
  `/proc`, so the only `/proc/<pid>/root` it can open is one of its own
  processes, under the same covers. Measured on bwrap 0.9.0 installed setuid
  with no user namespace, a covered file read empty through every visible
  `/proc/<pid>/root` and a same-user host process was not visible. The Plan
  forwarder's nested capsule starts its own Bubblewrap unprivileged
  (Bubblewrap sets `no_new_privs` and mounts the bound program `nosuid`) with
  `--unshare-user`, so it gets a user namespace or fails closed; host-local
  desktops use the restricted capsule.
  The capsule binds `/etc` and `/sys` read-only because
  workloads read them: resolver and `nsswitch` files, TLS roots, `passwd`,
  the dynamic linker cache, `alternatives` links, and login shell startup
  files from `/etc`; cgroup limits and CPU topology from `/sys`, which
  runtimes use to size themselves. A root capsule could still read
  credentials under `/etc` through their owner bits, so `/etc/shadow`,
  `/etc/gshadow`, their `-` backups, `/etc/security/opasswd`,
  `/etc/ssl/private`, and `/etc/ssh/ssh_host_*_key` are covered like read
  denials when they exist, a symlinked one at its target. `/sys` still shows the host's interface names;
  narrowing it to the cgroup and CPU trees needs measurement against real
  runtimes first. The synthetic root is read-only, denied folders are
  covered by empty read-only tmpfs mounts and denied files by an empty
  read-only file, and a launch carrying Seatbelt `extraRules` is refused as
  `incompatible`. A deny path that passes through a link inside bound content
  is covered at its target, both where the capsule reaches by following the
  link inside the capsule and at the file the host resolves it to, under
  every name a bind gives that target, and skipped when no bind exposes it:
  Bubblewrap follows an absolute link at a mount point from outside the new
  root, and measured on bwrap 0.9.0 a linked deny path refused the whole
  launch. Bound roots keep the path the launch names, so a file under a root
  named through a link is still denied under that name. A link to a missing
  path is denied where a writable bind would hold its target, like any
  missing deny path, so the capsule cannot write the file through the link;
  elsewhere the capsule cannot create the target, and the link is skipped.
  The empty file lives under the host temp directory, where a cleaner such as
  systemd-tmpfiles may remove it, so each launch checks it and makes another
  when it is gone or when anyone but the server could change it; a launch
  that cannot cover a denied file is refused.
  Plan and text threads also load a seccomp filter that denies process-creating
  fork/clone (while allowing `clone` with `CLONE_THREAD` for pthreads) and
  `execveat` after start, because Bubblewrap cannot block the first `execve`,
  except a launch whose text threads and Plan capsule admits processes, which keeps
  the read-only binds and leaves the filter off
  ([Plan and text tool parity](approvals.md#approval-policies)).
  A launch that needs that filter fails closed as `incompatible` on a CPU
  other than x64 or arm64 or without an executable `/bin/sh`.
  Sensitive system roots remain denied even where runtime compatibility
  requires a broad file-read rule; each launch's exact roots are re-allowed
  after those denials. On macOS every launch, in both egress modes, can read
  the public TLS files under the `/private` denial: `openssl.cnf`,
  `x509v3.cnf`, `cert.pem`, and `certs/` in `/private/etc/ssl`. Without them,
  LibreSSL in `/usr/bin/curl` and `/usr/bin/openssl` exits before opening a
  socket. The directory itself is not granted, so OpenSSL's default key
  directory `/etc/ssl/private` stays denied. An offline launch still fails
  at the socket. Path checks alone are never the boundary. Confined
  reads open a handle and verify identity against what containment resolved.
  Missing the platform-selected backend (`sandbox-exec` on macOS, `bwrap` on
  Linux) fails closed. A provider runtime that makes its own API call resolves
  provider-endpoints-only on every posture below Full access, Plan included, a
  scoped exception to the deny-default network rule:
  the process producing a plan still has to ask the model for it, while the
  tools that thread reaches keep `none`. Seatbelt and Bubblewrap cannot express
  a host allowlist, so on macOS the runtime runs on `proxied` under the
  [provider runtime network](network-egress.md#provider-runtime-network): its OS rules reach
  only its own listener, which allows the provider's endpoints, the Project's
  rules, and the person's safe networks, while Network limits are on (they
  ship off). On Linux, while the limits are off, and wherever the host
  does not route runtimes, `provider-endpoints-only` still materializes as plain OS
  network `allow` (`materializeOsNetworkEgress`). Native-harness commands run
  on `proxied` under the [harness tool egress rules](network-egress.md#harness-tool-egress-rules)
  (`materializeHarnessToolNetwork`). The persisted value keeps its name for
  journal compatibility.
  A provider runtime launch is wrapped when the process carries exactly one
  thread's authority. The state below, which `providerProcessConfinement.test.ts`
  pins against this table, is the accepted one today: Claude keeps its own sandbox
  outside Plan, and closing that gap is not an open goal. Octant says so rather than promising a boundary it
  does not draw. Full access gets no wrapper at all: every
  runtime and every command it runs launches as the program itself, with no
  profile, no Bubblewrap bind, and no credential-file or extension denials
  (maintainer decision, 2026-10-31: "softer guard — full access is full
  access"). Programs that apply a sandbox of their own, such as `swift package`
  and headless Chromium, therefore run without extra flags. The table and the
  per-runtime notes after it describe the build as it ships; below Full access
  they change per provider as the next rule says.

  **Providers run in their own sandbox** (maintainer decision, 2026-11-15;
  built for Claude Code, Codex, ACP agents, OpenCode and Pi). Octant's sandbox becomes the opt-in and the fallback:
  - **Outside Strict the provider holds the level** (maintainer decision,
    2026-11-21). A folder or checkout launch outside Strict and outside Plan, with
    no sandbox kept at Full access, no chosen sandbox policy, and not a
    readiness check, starts with no Octant sandbox at every level, as it does
    on Windows: the provider's own sandbox and permission modes enforce the
    thread's level, and Octant's approval gate answers what they ask. Text threads
    and Plan keep Octant's sandbox, which there enforces the mode itself, and
    Strict changes nothing. One shared rule decides it for every driver
    (`providerHoldsLevelWithoutSandbox`). Built for Codex (its own
    workspace-write sandbox and approval policy, below), Claude Code (its own
    permission modes and Octant's gate, below), OpenCode (its permission
    rules), Pi (its approval bridge) and ACP agents (their own modes asking
    Octant before each side effect; the notes after the table name the ACP
    agents that keep Octant's sandbox).
  - **The provider's own sandbox by default.** Below Full access, every
    provider that has a sandbox of its own runs in it, as it does on its own.
    Octant configures that sandbox, Claude Code excepted (below), rather
    than wrapping it in Octant's Seatbelt or Bubblewrap profile: its writable roots are the Project's
    folders, its network follows Network limits
    ([provider runtime network](network-egress.md#provider-runtime-network)), and Octant's
    protected paths ([secret guard](secret-guard.md#secret-guard)) become its deny rules
    wherever the provider supports them.
  - **Native escalation is an Octant approval.** When the provider asks to
    run one command outside its sandbox, the ask reaches the person as an
    Octant approval at Guarded and Accept edits and Reviewed's reviewer at
    Reviewed. Approved runs that one command; denied or unanswered stays
    refused, and nothing is remembered for a later command.
  - **Strict: Octant's sandbox as an opt-in.** Strict is set in the same
    places as the [opt-in sandbox at Full access](approvals.md#guardrail-levels-and-strict):
    per thread, as a Project's default, and as the default in Settings, a
    thread's request taking its Project's choice, else Settings', else off.
    It runs the provider inside Octant's profile instead of its own sandbox
    (for Codex, the profile the table below shows). Strict keeps provider
    sign-ins, `~/.ssh` and cloud keys unreadable. A provider inside
    Octant's profile has no native escalation, so a command that needs to
    leave fails; Claude Code keeps its own request to leave its sandbox,
    asked every time (below). The setting is built: a thread's choice
    (`Thread.strict`, changed with the access level), a
    Project's default (`defaultStrict`, changed with the Project's default
    mode) and the checkout and folder defaults in Settings (`defaultStrict`; a
    text thread, which has neither, is Strict when either Settings default
    is), each shown with the trade-off it makes. The host reads it at each
    launch and each call through one resolver (`createStrictResolver`),
    never stamping it on the thread, so a thread that never chose follows
    its Project and Settings as they are now; a launch that does not carry
    the resolved value is Strict. A device the host's own person paired
    turns it on or off as a local window does; an unproved device and
    an agent grant may turn it on, never off. Built for Codex (the
    provider's own sandbox outside Strict, per runtime, below) and for Claude
    Code (outside Strict Claude's own sandbox runs as the person's settings
    configure it). Outside Strict OpenCode, Pi and the ACP agents run in
    folder and checkout threads below Full access with no Octant sandbox, on their own
    approvals (`providerHoldsLevelWithoutSandbox`), apart from the ACP
    agents the notes after the table name; under Strict they run in
    the sandbox the table below shows. Not built yet: Octant configuring the
    native sandbox of a provider other than Codex.
  - **Octant's sandbox stays the default** for providers with no sandbox of
    their own: OpenCode, Mistral Vibe and Pi. That default holds only in
    text threads, Plan and under Strict: in folder and checkout threads outside Strict their own
    approvals hold the level with no Octant sandbox (maintainer decision,
    2026-11-21; Mistral Vibe as an ACP agent; below).
  - **Per provider.** Codex runs its native workspace-write sandbox and its
    own escalation; macOS refuses a Seatbelt profile inside another, so the
    native sandbox replaces Octant's profile rather than running in it.
    Claude Code is the exception to Octant configuring the native sandbox:
    Octant leaves Claude's sandbox alone. It runs exactly as the person's own
    Claude Code settings configure it, as in Claude Code on its own, and
    Octant passes it no sandbox settings at all: no writable roots, no
    network, no read or deny rules, and no change to when sandboxed commands
    run unasked. Claude's own request to run a command outside its sandbox
    becomes the Octant approval above. Plan keeps its read-only confinement.
    Under Strict, Octant cannot wrap Claude's sandbox in its own profile,
    since macOS refuses nested Seatbelt, so Strict for Claude Code is
    today's configuration of Claude's own sandbox: reads and writes held to
    the Project's folders, network per Network limits, and
    `autoAllowBashIfSandboxed: false`, and Claude's own request to run one
    command outside it still asks every time, as today (maintainer decision,
    2026-11-16). Built for Claude Code (`claudeOctantConfiguresSandbox`):
    outside Strict a folder or checkout launch outside Plan carries no `sandbox`
    option: one that reads the person's own Claude settings runs as those
    settings decide, and one that reads none runs with no sandbox on Claude's
    own permission mode and Octant's gate, which keeps every per-call rule
    (protected paths, folders the session holds, the asks for a command, a
    publish or a level change) (maintainer decision, 2026-11-21). Text threads, Plan
    and a legacy chosen sandbox policy in a launch that reads none of the
    person's settings keep Octant's configuration, and a Full access thread
    that kept its sandbox keeps Octant's configuration. A provider's own sandbox
    replaces Octant's profile
    only where it can keep other providers' sign-ins unreadable, since one
    provider never reads another's stored sign-in, Strict or not. Checked, and
    not switched to their own sandbox for that reason or the ones
    [Provider runtimes](runtime-acp.md#own-sandboxes-checked-and-not-switched)
    records: Gemini CLI, Qwen Code, Copilot CLI, Cursor and Grok Build. Each
    runs in Octant's profile wherever a launch below Full access keeps one.
  - **Unchanged.** Server-side approval authority and journaling; Plan's
    read-only enforcement and no shell in text threads; the paired-device and
    routine rules; signing a provider in as the account chosen for it in
    Octant, never with a key the host's environment holds for it;
    marking and showing outside content; and Full access, which keeps no
    sandbox unless the thread keeps one. The rest of what Octant adds
    moves into Strict under
    [Octant adds no restrictions of its own unless Strict is on](approvals.md#approval-policies).
  - **Not built, and not part of this rule:** a host-side command executor
    that runs a provider's commands for it, and restarting a session at wider
    authority.

  Rationale: a provider's own sandbox carries its native escalation, so a
  command that needs to leave asks the person instead of failing at Octant's
  wall (Codex cannot raise that ask under an external sandbox, as the Codex
  notes below record), and the provider then behaves as its own
  documentation says; Claude Code is left wholly to the person's own Claude
  Code settings for the same reason. Octant's profile cannot hold a native sandbox inside
  it on macOS, which refuses nested Seatbelt, so keeping the wall means
  giving the native sandbox up. The accepted trade-off: below Full access a
  provider's native sandbox may allow reads outside the Project, the
  person's other credentials included, as the provider on its own does; a
  person who wants those reads closed turns Strict on. Where Octant configures
  the native sandbox, another provider's sign-in is never among them: a native
  sandbox that cannot refuse those keeps Octant's profile (not built for Codex
  before 0.169.0, which keeps its own workspace-write policy without deny
  rules; [Codex](runtime-codex.md)). A launch with no
  Octant sandbox, on the provider's own approvals, carries the cost the notes
  after the table state.

  | Runtime (module)                                                          | Plan                                                                        | Approval-gated, auto-accept-edits                                                                                                                | OS egress below Full access                          | Plan's read-only enforced by                                                                                                                                                                                                               |
  | ------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
  | ACP, OpenCode, Pi (`acpProcess.ts`, `openCodeProcess.ts`, `piProcess.ts`) | Wrapped                                                                     | Wrapped under Strict; folder and checkout threads outside Strict unwrapped on the provider's own approvals                                       | `proxied` on macOS; `allow` on Linux; none unwrapped | Octant sandbox: no root write, no exec or fork (except Grok Build 2.0+ on macOS, noted below)                                                                                                                                              |
  | Claude Agent SDK (`claudeProcess.ts`)                                     | Wrapped; text children run here                                             | Unwrapped; under Strict the runtime's own sandbox, project root only; outside Strict no Octant-configured sandbox in folder and checkout threads | `allow` on Plan; commands `proxied` on macOS         | Octant sandbox: project and checkout read-only; write only `sessions/` and this session's own transcript and folder; on macOS exec only zsh and listed read-only tools, which get no network and write only the launch temporary directory |
  | Codex app-server (`codexProcess.ts`)                                      | Wrapped                                                                     | Wrapped under Strict; outside Strict unwrapped in Codex's own workspace-write sandbox                                                            | `proxied` on macOS; `allow` on Linux                 | Octant sandbox: root read-only; writes only the account home (not its configuration) and a private temporary directory; Codex's own sandbox set to external                                                                                |
  | Oh My Pi (`piProcess.ts`, `ohMyPiLaunch.ts`)                              | Wrapped                                                                     | Wrapped under Strict. Folder and checkout threads outside Strict use the thread’s approvals.                                                     | As for Pi                                            | Read-only tools and the Octant sandbox                                                                                                                                                                                                     |
  | Codex on a server Project's server (`codexServerProcess.ts`)              | Codex's own read-only sandbox on the server; Strict refuses it              | Codex's own workspace-write sandbox on the server; Strict refuses it                                                                             | The server's own network; nothing of this host's     | Spawns nothing on this host; Octant claims no sandbox on the server                                                                                                                                                                        |
  | Claude Code on a server Project's server (`claudeServerProcess.ts`)       | Claude Code's own plan mode on the server, with no shell; Strict refuses it | Claude Code's own permission modes and sandbox settings on the server; Strict refuses it                                                         | The server's own network; nothing of this host's     | Spawns nothing on this host; Octant claims no sandbox on the server                                                                                                                                                                        |

  Wherever a row names the root or the checkout, a Project's extra folders
  get the same rule ([Projects with several folders](workspace.md#projects-with-several-folders)).

  The columns are today's postures. On the
  [guardrail levels](approvals.md#guardrail-levels-and-strict): Guarded and Reviewed run
  the Plan and approval-gated columns unchanged, because a reviewer
  changes who answers, not the sandbox. At Full access no runtime keeps its
  own sandbox: Claude Code runs `bypassPermissions` and Codex
  `danger-full-access` (built), and OpenCode, ACP agents, Pi, and the Octant
  Harness run without Octant's OS sandbox, unwrapped (built), unless the
  thread keeps the sandbox ([Opt-in sandbox at Full access](approvals.md#guardrail-levels-and-strict)). Nothing nests,
  so a program that applies a Seatbelt profile of its own works. Plan's read-only enforcement is the same at every level.

  A folder thread launches exactly as a checkout thread at the same level would
  ([One thread](../architecture.md#one-thread-and-its-bindings)); the launch builders read the mode only
  to tell text apart, and each runtime's process tests pin that by comparing
  a folder launch with a checkout launch at every level. Per runtime:

  - **ACP, OpenCode, Pi:** wrapped at Guarded and Reviewed, with
    process exec and fork allowed and writes held to the Project root, so the
    shell runs confined; unwrapped at Full access, with no sandbox, except
    Pi, OpenCode and an ACP agent for a thread that keeps the sandbox, which takes the Accept edits wall. Egress at Guarded and Reviewed is
    the provider's endpoints, the Project's egress rules, and the person's
    safe networks rather than a blanket `allow` (built on macOS, behind the
    Network limits switch, which ships off;
    [provider runtime network](network-egress.md#provider-runtime-network)).
    - **Grok Build 2.0+ bundled daemon exception (macOS):** Grok Build 2.0's
      Rust entrypoint spawns its bundled Node service
      (`<GROK_HOME>/runtime/<sha256>/node/bin/node`) via `/bin/sh` on every
      session (including probes, folderless threads, Plan, and `grok usage --json`).
      Before launching, Octant unpacks any missing runtime inside an offline,
      fork-free, exec-free Seatbelt step (walking the executable's symlink
      chain so `~/.local/bin/grok` -> `~/.grok/bin/grok` -> `~/.grok/downloads/...`
      unpacks cleanly into empty isolated homes); the session profile then
      locks `<GROK_HOME>/runtime`, `<GROK_HOME>/bin`, and `<GROK_HOME>/downloads`
      read-only (`deny file-write*`), denies renaming `<GROK_HOME>` or
      `<GROK_HOME>/agent-host` (`deny file-write-unlink`), denies pre-existing
      peer `agent-host/daemon-*.sock*` and `leader*.sock*` sockets, scopes
      Unix sockets under proxied network to `<GROK_HOME>/agent-host`, and
      narrows `process-exec` in probes, folderless threads, and Plan to exact
      literal rules for `/bin/sh`, `/bin/bash`, `/bin/dash`, and the verified
      immutable `node` path(s). Accepted trade-off: `/bin/sh` and `node` can
      run builtins or scripts if Grok's own `ask`/`plan` mode fails, and a
      sibling Grok daemon started after launch under the same shared `~/.grok`
      creates a new socket under `agent-host/` that literal pre-existing rules
      do not name; bound-root writes, secret-guard files, runtime/binary
      writes, pre-existing peer sockets, and arbitrary host binaries remain
      Seatbelt-denied. Legacy Grok 1.x keeps fork and exec fully denied. Linux
      Bubblewrap retains its fork/exec denials; Grok Build 2.0 unified startup
      under Bubblewrap is not yet live-verified.
  - **ACP agents, OpenCode and Pi outside Strict** (maintainer decision, 2026-11-21;
    built): a folder or checkout launch below Full access starts unwrapped, as on
    Windows, and the provider's own approvals hold the thread's level
    (`providerHoldsLevelWithoutSandbox` in the domain's `guardrailPolicy.ts`):
    an ACP agent asks through its `session/request_permission` (one whose
    shell never asks keeps the sandbox, an untrusted added agent starts
    under Strict, and a session whose person turned the agent's own setup
    off keeps the sandbox wherever its profile holds setup back, since the
    sandbox's deny rules are that hold-back: unwrapped, Kimi Code started a
    trusted Project's `.mcp.json` server with no approval asked; Windows,
    with no sandbox to hold it back, refuses that launch instead, as
    [Windows launches](provider-runtimes.md#windows-launches) says);
    OpenCode's permission rules ask Octant, as the level says, before an edit, shell command
    or outside folder below Full access, and Pi's approval bridge asks
    before every `bash`, `edit` and `write` call. Such a launch takes no egress
    proxy and no registered-server folder, as Full access does. Text threads, Plan,
    Strict, a kept sandbox, a chosen sandbox policy and readiness checks stay
    wrapped as above. Cost: the process may read anything the person can.
    OpenCode's rules still refuse other providers' sign-ins for its own
    tools; Pi's `read`, `grep`, `find` and `ls`, which ask nothing inside the
    launch's folders, ask before any path outside them, links resolved, so
    another provider's sign-in is never read unasked ([detail](provider-runtimes.md#opencode-and-pi-without-octants-sandbox)).
  - **Claude Agent SDK:** unwrapped as in a checkout thread's approval-gated posture; under
    Strict, in text threads, and for a chosen sandbox policy the runtime's own sandbox
    holds commands to the Project root, and outside Strict a folder or checkout
    thread runs with none Octant configures; either way its permission
    prompts carry each command to the person at Guarded.
  - **Codex app-server:** outside Strict, unwrapped at Guarded and Reviewed in
    Codex's own workspace-write sandbox (below); under Strict, for a chosen
    sandbox policy, and in Plan and text threads at every Strict value, wrapped as in
    checkout threads, with the lease keyed by
    root, mode, posture and Strict (below); a wrapped shell runs inside
    Octant's profile, so `~/.ssh` is reachable only through the person's SSH
    agent or a server registered with Octant Shield. At Full access unwrapped.
  - **Octant Harness:** gives the folder thread the shell port a checkout harness
    thread has, under the same harness authority, which still asks before
    every command whatever a window's session grant says.

  Codex is wrapped because each app-server lease carries one thread's
  authority: `providerRuntimeRegistry` keys a Codex lease by the thread's root,
  mode, and posture, as an OpenCode connection is, and the driver leases the
  process when a connection's first session names its posture. A second
  session on that connection must name the same posture. Account and model
  reads use a catalog lease bound to an empty private directory. Leases on one
  root and posture are shared, an idle lease closes after 30 seconds, and an
  instance keeps at most three idle leases. Measured with codex-cli 0.164.0 on
  macOS 27.0.1: a lease (npm launcher plus app-server) holds about 100 MB
  resident and starts under the profile in 130 to 260 ms. macOS refuses a
  Seatbelt profile inside another (`sandbox_apply: Operation not permitted`),
  so Codex's own sandbox cannot run inside Octant's. Each turn tells Codex the
  sandbox is external (`externalSandbox`, network `restricted`). Under an
  external sandbox `on-request` runs every command Codex does not flag as
  dangerous without asking, so Auto runs `on-request` with Codex's reviewer,
  as Codex's own Auto does, and its commands run unasked inside Octant's
  wall; Ask first and Accept edits run `untrusted` and keep asking. Codex
  cannot ask to leave Octant's wall under an external sandbox, so a command
  that needs to fails there (not built yet: carrying that ask; see
  [Provider runtimes: Codex](runtime-codex.md)). Under
  [Providers run in their own sandbox](#sandbox-and-confinement-matrix) (built for
  Codex) a folder or checkout thread outside Strict, with no chosen sandbox policy,
  leaves Octant's profile below Full access for Codex's native workspace-write
  sandbox (`codexRunsNativeSandbox`, on the shared
  `providerHoldsLevelWithoutSandbox`), whose escalation
  carries that ask: the process runs unwrapped, each turn sends
  `sandboxPolicy: { type: "workspaceWrite" }` with the Project's folders as
  `writableRoots` and `networkAccess` true unless the launch took the egress
  proxy (Network limits on), which the runtime's own traffic keeps, and an
  approved command is answered `accept` for one call, or `acceptForSession`
  when the person keeps the approval for the session (maintainer decision,
  2026-11-25; never for a reviewer's answer, an ask outside the Project's
  folders, or under Strict). The thread starts
  `workspace-write`, with the approval policies above except Accept edits,
  which runs `on-request` in Codex's own sandbox (maintainer decision,
  2026-11-21): Codex decides when to ask, as in its own CLI, and its sandbox
  refuses what leaves the Project's folders. Under Octant's external sandbox
  Accept edits keeps `untrusted`, since `on-request` there would run every
  command unasked. That lease is keyed on
  Strict as well as root, mode and posture, so it never serves a Strict
  session. Plan and text threads stay in Octant's read-only profile at every Strict
  value, and Strict keeps Octant's profile as described here. From Codex
  0.169.0, outside Windows, that sandbox runs as a named Codex permissions
  profile carrying other providers' sign-ins as Codex deny rules, since the
  built-in workspace-write policy has no deny field
  ([Provider runtimes: Codex](runtime-codex.md)). Inside Octant's profile approving a
  command no longer lifts any sandbox: it runs inside Octant's profile. Under that
  profile a Codex command cannot read `HOME` outside the root and the account
  home, and cannot write the account home's configuration, `.env`, rules,
  skills, hooks, plugins, prompts, or instructions. The runtime's own reach is
  shared with its commands, so a command can still read the account's
  sign-in, as it could before, and reaches the network on the same `allow`.
  On macOS the profile also opens the preferences daemon, its shared memory,
  and `com.apple.SecurityServer`, which Codex's managed-configuration read and
  TLS client need (`CODEX_SEATBELT_SERVICE_RULES`). Linux uses the same
  mapping under Bubblewrap and is not yet measured.
  Claude's unwrapped postures rest on the runtime's own sandbox because its
  sign-in and tools need reach that a deny-default profile would have to
  re-grant. A command may leave that sandbox as Claude Code lets it
  (`allowUnsandboxedCommands` with `dangerouslyDisableSandbox` on `Bash`),
  only after it asks at Guarded and Accept edits or passes the reviewer at
  Reviewed, and never in Plan (maintainer decision, 2026-11-14;
  [detail](runtime-claude.md#full-built-in-tool-set)). Octant sets
  that sandbox's folders and network, and keeps sandboxed commands asking,
  under Strict, in Plan and text threads, for a Full access thread that kept its
  sandbox, and for a legacy chosen sandbox policy in a launch that reads none
  of the person's settings; every other launch passes Claude's sandbox no
  settings at all (`claudeOctantConfiguresSandbox`).
  At Full access a Codex command reaches the whole disk. Under Strict Octant
  therefore gives the Codex runtime no reusable cloud credential the person
  did not configure for that account. The environment a Strict
  launch carries has no AWS profile, shared-config location, or
  IAM key unless the person let its name through (Codex still loads the
  account home's own `.env`, which is that
  account's configuration), and an Amazon Bedrock sign-in is traced in
  Codex's own order (`auth_source` in codex-rs
  `model-provider/src/amazon_bedrock/auth.rs`, rust-v0.162.1): the provider's
  `auth` command, `aws.credential_export`, `aws.profile`, a key or access
  keys stored in the account's Codex home, `AWS_BEARER_TOKEN_BEDROCK`, then
  the AWS SDK default chain. A credential export, a profile, and the default
  chain are refused: each reads the AWS shared config or hands the runtime
  general-purpose AWS keys, whether or not a profile variable names them.
  Acquiring a Strict session then fails as `incompatible` with the reason and
  the recovery (turn Strict off for the thread, or use a Bedrock API key),
  and the account's probe stays ready for every other thread. A token
  command, a sign-in stored in the account's Codex home, and the bearer token
  are the person's configuration for that account and are admitted. Codex
  reports the stored sign-in only as `usesCodexManagedCredentials`, and Octant
  never reads Codex's credential store, so stored access keys count as that
  account's own sign-in just as a stored Bedrock key does. The wrapped
  postures deny `~/.aws`, but Full access does not, so under Strict the
  refusal stands at every level. Outside Strict Codex receives the host's AWS
  variables and signs in to Bedrock as on its own
  ([Codex sign-ins](approvals.md#approval-policies)).
  `providerProcessConfinement.test.ts` refuses a new module that launches
  without the shared builder unless it is named here. The ACP/OpenCode/Pi row has one
  carve-out from "no exec or fork". On macOS, an OpenCode 2 text threads, Plan or folder
  launch may fork and may exec exactly `/usr/bin/false`, which is its Git
  stand-in (described below). On Linux, where one exec cannot be granted
  alone, an OpenCode 2 text threads or Plan launch may start processes inside its
  read-only capsule, with the same stand-in first on its `PATH`
  ([Plan and text tool parity](approvals.md#approval-policies)). The
  [Oh My Pi](provider-runtimes.md#oh-my-pi) readiness probe is separate
  from its turn launch. Octant-owned tools those threads reach stay confined either
  way. A runtime's own built-in tools run under the sandbox its row names:
  Codex's shell under Octant's, Claude's Bash on the postures that write under
  Claude's own.
  A runtime's own built-in web search or page fetch appends
  `thread.external-content-ingested@1` where its adapter can observe it
  ([Persistence](../architecture.md#persistence), Provider runtimes' own web tools, lists which
  calls are observable), but the gate that mark applies to Octant's computer-use,
  MCP, and native-harness calls does not cover a tool the runtime executes
  itself. That boundary is accepted: the mark gates Octant's own tools only,
  and Claude's and Codex's built-in tools run under their row's sandbox and
  the runtime's approvals.
  A Claude launch sets no `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`
  umbrella: blanket-blocking every non-essential channel of the runtime's
  was stricter than Octant needs, so each channel that matters is kept off
  by its own switch on every launch, the version read included
  (`ISOLATED_CLAUDE_LAUNCH_GUARDS`; maintainer decision, 2026-10-20): usage
  metrics (`DISABLE_TELEMETRY`), error reports (`DISABLE_ERROR_REPORTING`),
  the runtime's self-update (`DISABLE_AUTOUPDATER`), `/bug` and `/feedback`,
  which upload the conversation (`DISABLE_BUG_COMMAND`,
  `DISABLE_FEEDBACK_COMMAND`; the second is not in the public reference, but
  both installed binaries carry it beside the first), the session-quality
  survey (`CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY`), auto-memory, the SDK's
  built-in agents (lifted whenever the person's own subagents are on, the
  default, since they are Claude Code's own general-purpose and Explore
  subagents), and marketplace auto-install. The provider's own memory
  alone has a setting per key provider account, on by default, that the
  person turns off (maintainer decision, 2026-11-14; built for folder and checkout
  launches outside Plan, [One thread](../architecture.md#one-thread-and-its-bindings)): such a launch goes
  without `CLAUDE_CODE_DISABLE_AUTO_MEMORY` alone, which the bundled runtime
  (Agent SDK 0.3.211) reads on no other path; its memory then lives under the
  account's configuration directory, in `projects/<session folder>/memory/`.
  The version read keeps the guard. A Plan or text launch goes without it on
  the same setting, its memory read-only
  ([Plan and text tool parity](approvals.md#approval-policies)).
  Under Strict telemetry and self-update stay off; outside it they follow the
  person's provider switches (below). The runtime's release-note,
  PR-badge, and availability checks are therefore its own traffic to
  Anthropic under the person's account; they carry no Project content.
  Feature-flag fetching stays off: Anthropic's environment-variable reference
  says `DISABLE_TELEMETRY` also disables it, so the runtime evaluates its
  flags from the defaults it ships with. The one exception is a thread whose
  person chose Claude artifacts, below: its launches go without
  `DISABLE_TELEMETRY` and so send the runtime's usage telemetry. A channel with no switch of its own is closed by the
  launch shape instead: `/share`, like any slash command, runs only when the
  person sends it from a composer, as in the runtime's own terminal, under
  the level's tool rules (the model cannot invoke one, and Octant itself
  sends none but `/compact`); a plugin's background `command`
  runs only where the person's own setup loads it: with that setup off the
  query is opened with no setting sources, plugins, skills, agents, or MCP
  servers, so no plugin is loaded (with it on, under
  [Key providers run as themselves](provider-registry.md#driver-policy-catalog-and-accounts), the account's home settings
  load with the plugins the person installed and enabled, which run as they
  would outside Octant; text threads and Plan read them with every hook off, and the
  channel switches above stay set), and
  `strictMcpConfig` keeps the account's claude.ai connectors out (2.1.304
  lists them without it, setting sources or not) while the account's tool
  servers are off; with them on (every level but Plan, maintainer decision,
  2026-11-14) the person's own servers and connectors start in every
  Project, and a Project's own servers only in a Project trusted for Claude
  Code; Remote Control starts only
  on a flag or command Octant never passes; and the advisor, like every other
  tool the runtime might add, stays out because the port holds the
  initialized tool list to the requested set. The runtime's `Artifact` tool
  is not a reason either way: an Agent SDK launch lists it only when
  `CLAUDE_CODE_ARTIFACT` opts in, which Octant sets only under the exception
  below, so every other launch is without it, umbrella or not. A
  host that exports `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` itself keeps
  the umbrella on every launch, and one that exports a truthy
  `DISABLE_TELEMETRY` or `DO_NOT_TRACK` keeps `DO_NOT_TRACK=1` on every
  launch; only those disabling values cross (the runtime then withholds
  `Artifact` as well). Everything in this paragraph is the launch under
  Strict. Outside Strict (built, under
  [Octant adds no restrictions of its own unless Strict is on](approvals.md#approval-policies))
  a Claude launch gets the host's environment less Octant's own variables
  (`OCTANT_*`) and every other model provider's credential
  (`providerHostEnvironment`, under the Environment rule above), with the
  person's `MCP_TOOL_TIMEOUT` kept where the host sets one and 660000
  otherwise; the account's own sign-in still decides
  which account a turn runs as, so no host Anthropic key or token crosses,
  Octant's account directory is applied, an API-key account gets its
  broker key, and a gateway account gets its own address and broker token
  in place of any host `ANTHROPIC_BASE_URL`. It sets the auto-memory and
  built-in-agents switches, the self-update switch unless the person lets
  providers update themselves, and the telemetry, error-report, `/bug`,
  `/feedback` and survey switches unless the person turns provider telemetry
  on (`openClaudeLaunchGuards`; off by default). With provider telemetry off,
  the default, the Claude artifacts switch below lifts only
  `DISABLE_TELEMETRY`, as under Strict, and the host's own opt-out is kept as
  `DO_NOT_TRACK=1`. With it on, those switches follow the person's own Claude
  Code settings, as marketplace auto-install always does, and the Claude
  artifacts switch lifts nothing, because nothing of Octant's sits on
  telemetry there. Pi's telemetry and the ACP agents' telemetry
  guards (`channelGuards`, and the arguments Google Antigravity and GitHub
  Copilot take) follow the same switch, their self-update guards
  (`selfUpdateGuards`, Pi's release check) the other, and those launches get
  the host's environment on the same terms. Codex's app-server takes one
  analytics override on the same switch. OpenCode has no telemetry guard to
  set; its updater guard follows the self-update switch. Which guard each
  provider takes, and which providers have none, is in
  [Provider runtimes](provider-runtimes.md#provider-channel-switches).
  **Claude artifacts (a person-authorized external publish and an opt-in
  telemetry exception).** The one place a Claude launch sends Project content
  to Anthropic other than as inference, and the one place it sends the
  runtime's usage telemetry, is a folder or checkout thread whose person chose
  Claude artifacts, on a claude.ai account whose person enabled them
  (maintainer decisions, 2026-10-27 and 2026-10-28;
  [Providers and model endpoints](model-endpoints.md#claude-artifacts)).
  Two choices, both off by default, from a window on this host or a Full
  person-paired device (maintainer decision, 2026-11-12; built on both host
  routes and paired browser UI, refusing restricted, read-only, unproved,
  and agent-grant sessions):
  **Enable Claude artifacts** on the account (the server refuses the provider
  command from anyone else) makes the choice available, and each thread then
  chooses artifacts instead of Canvas for itself, journaled on the thread
  (`documentDelivery`, by `change-work-thread-document-delivery` or
  `change-code-thread-document-delivery`; the folder and checkout thread routes refuse
  `native-artifacts` from restricted, read-only, unproved, and agent-grant
  sessions, which may still choose Canvas where they may write).
  Canvas stays the default, and every other thread of the account keeps it.
  Only such a thread's session outside Plan, on a host that does not export
  the umbrella, is launched with `CLAUDE_CODE_ARTIFACT=1`, `Artifact` in its
  tool list, and every guard but `DISABLE_TELEMETRY`: the bundled 2.1.211
  reads claude.ai's switch for the tool through its feature-flag service, and
  that service runs only with telemetry on (measured from the binary,
  [Provider runtimes](runtime-claude.md)). The
  exception is the minimum that measurement allows: error reports, the
  self-update, `/bug` and `/feedback`, the survey, auto-memory, built-in
  agents, and marketplace auto-install stay off on that launch too, and a
  host that exports its own opt-out (`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`,
  or a truthy `DISABLE_TELEMETRY` or `DO_NOT_TRACK`) keeps it and every guard
  on every launch, so the account reports artifacts unavailable there: the
  person's own opt-out always wins (maintainer decision, 2026-10-28). The rationale for allowing it at all: without the flag service the
  person's setting does nothing, and the alternative (waiting for a runtime
  that reads the switch without telemetry) leaves the feature inert; the
  person accepts the telemetry knowingly, because the setting's warning and
  the thread's offer and confirmation say so before either is turned on.
  Turning either off stops it promptly: Octant launches the runtime once per
  turn (start or resume, then stop when the turn ends), and every launch
  reads the account setting and the thread's choice again, so the next turn
  after either goes off launches with the full guard set, while the turn
  already running keeps its launch until it ends and its next publish is
  refused at once. The model may then ask to publish one `.html` or `.md`
  file to the person's claude.ai account, where Anthropic stores it under
  that account and it is no longer on this computer alone. The driver's gate
  holds every call, in both the `PreToolUse` hook and `canUseTool`, before
  the runtime runs it: the account setting is read again at each call; only
  a publish is admitted (`list`, which reads titles other people chose into
  the conversation, is refused); and the file must be inside the bound
  Project and outside the login keychain folder, in Full access too. Above
  that gate every publish asks, under approval-gated and auto-accepting-edits:
  the approval says the file goes to claude.ai and
  leaves this computer and, when the call names a `url`, which existing page
  it replaces. At Full access nothing asks, publishing included, and the host
  keeps the page's snapshot from the call itself. The person's answer can come long after the gate first ran,
  so an approved publish passes the gate again before the runtime is told to
  go on: a setting turned off, or a folder swapped for a link out of the
  Project, while they decided refuses it. Creating a checkout thread that already
  carries `native-artifacts` is refused, so the choice is made only through
  the change command. An answer is never reused for a later publish, even with
  session approvals remembered, because the same call republishes the file
  as it is then. Full access asks nobody: the person who picked it takes the
  provider's own no-prompt behavior, and the publish stays journaled and
  marks the thread with outside content, which at Full access is recorded and
  never asks ([Guardrail levels](approvals.md#guardrail-levels-and-strict)). The approval is
  answered like the thread's other provider approvals, a paired device
  included for the turns it may already answer. Plan, whose read-only rule
  refuses an outward side effect, never offers the tool (a text thread runs in Plan,
  so a text thread never publishes), and agent-run child sessions are never offered
  it, since no thread chose it for them. claude.ai's answer (the page's
  address, title, and warnings) reaches the model, so each call is reported
  as outside content (`hosted-tool`). Octant keeps the `https` claude.ai
  address and title as the call's `published` page and, as host-held
  evidence, a snapshot of the file the person approved publishing (read from
  the Project when they approve, `.html` or `.md` only, at most 256 KiB, the
  Canvas HTML import bound, valid UTF-8, never through a link). It never
  fetches, frames, or signs in to claude.ai: the transcript shows the link,
  which opens in the person's browser, and draws the snapshot through the
  Canvas HTML importer and design policy (a static frame; a page with script
  waits for Run, whose page the host builds from the thread's own journal
  under the window's read check). Every other provider, every thread that
  has not chosen artifacts, and every Claude account without the setting
  keeps the Canvas delivery rule and every guard and sends nothing to
  claude.ai.
  A confined Claude Plan launch reads the assigned leaf of that account's
  state directory (`~/.claude` or `~/.claude-accounts/<instanceId>`) and
  writes only `sessions/` and its own session in `projects/`: the
  transcript `projects/<checkout>/<session>.jsonl` and the session's folder
  `projects/<checkout>/<session>/` (subagent transcripts, saved tool
  results), plus the launch temporary directory. `<session>` is the UUID
  Octant opens the session under (`--session-id`) or resumes
  (`--resume`); a launch whose arguments name neither gets no transcript.
  `<checkout>` is the runtime's own name for the canonical working
  directory: every character outside `[a-zA-Z0-9]` becomes `-`, and a name
  over 200 characters is cut there and gains a hash of the full path (read
  from Claude Code 2.1.300). That name is not unique (`/tmp/team-project`
  and `/tmp/team/project` share one), so the grant is the session and not
  the folder: other sessions' transcripts, in this folder or another, and
  every `memory/` folder, which a later session reads as instructions, stay
  read-only. Octant creates `sessions/` and the session's folder before the
  launch, but not the transcript, because the runtime refuses a new
  session id whose transcript already exists. Seatbelt grants the
  transcript path before it exists. Bubblewrap binds only what exists, so
  on Linux a new session's transcript is refused and a resumed one's is
  written. Measured unconfined with Claude Code 2.1.300 and a refused API
  key (no model call), a new session wrote only its transcript in that
  folder, and a resume appended to the same file in place. Measured on macOS 27 with Claude Code 2.1.299, one Plan turn
  wrote session records in `sessions/`, its transcript as
  `projects/<checkout>/<session>.jsonl`, and
  `.claude.json` (with a lock, a temporary file and a copy in `backups/`)
  and `.last-cleanup` at the top of the leaf. The top-level writes are
  refused, and the runtime carries on without them: a second measured
  Plan turn under the earlier grant of all of `projects/` answered and
  completed while its
  `.claude.json` lock and temporary file and its `.last-cleanup` were
  denied, its transcript landed in `projects/`, and the sandbox refused
  nothing else that the first turn had been allowed. No real turn has run
  yet under the narrower session grant. That keeps a Plan
  launch from writing what a later session outside this sandbox would
  load: `settings.json` and its hooks, `.claude.json` and its per-project
  MCP servers, `skills/`, `plugins/`, `agents/`, `commands/`, and any
  `memory/` folder. An
  earlier smoke test planted a `SessionStart` hook in `settings.json` from a
  Plan launch that was allowed to run Git. A subscription login kept in a
  file rather than the macOS Keychain, as on Linux, is the one file also
  writable, `.credentials.json` in the secure-storage directory, so the
  runtime can save a refreshed login (maintainer decision, 2026-10-14).
  The cost is that a Plan launch there could replace the stored login. An
  API-key launch and a macOS launch get no such file.
  The checkout must not be the leaf or a granted folder, sit inside
  one, or be an ancestor of one, so Plan cannot reopen the project
  through the account grant.
  A confined Claude launch on a subscription account signs in with the
  unmodified CLI, which on macOS reads its login by running
  `/usr/bin/security` against the login keychain. Measured on macOS 27.0.1
  with Claude Code 2.1.296, that read needs four things and nothing else:
  exec of exactly `/usr/bin/security`, `process-fork`, read of the one file
  `~/Library/Keychains/login.keychain-db`, and the two security-server
  lookups. With any one missing the runtime is signed out, so the launch
  takes all four, as Seatbelt `extraRules` and the fork switch, the same
  way an OpenCode launch may exec `/usr/bin/false`. No Keychain write and
  no other file in that folder is granted, and `/bin/sh` stays refused,
  which keeps hooks out. The cost: the confined runtime may fork, may run
  `security`, which returns any keychain item that trusts that tool, and
  may read the encrypted login keychain file. The driver refuses a file
  tool that names that folder, and the profile refuses both `security` and
  that file to every process but the runtime (and the file to `security`),
  so the grant serves the runtime's sign-in read and not the model. A
  launch on an API key takes none of it. Google Antigravity's ACP launch
  takes the same four when it is sandboxed, to read its own keychain sign-in
  (maintainer decision, 2026-11-20), but commands the agent runs in-process
  share that launch's sandbox, so they may run `security` too. An
  Antigravity instance signed in to Agent Platform may also read exactly one
  protected file when sandboxed, the Application Default Credentials file
  `~/.config/gcloud/application_default_credentials.json`, outside Strict and
  in its readiness check only; Strict refuses that launch by name (maintainer
  decision, 2026-11-22). In folder and checkout threads outside Strict it starts with no sandbox at all, as Windows starts ACP
  agents below Full access; see
  [Provider runtimes: Google Antigravity](runtime-acp.md#google-antigravity).
  Linux keeps the login in
  a file inside the account directory, which the launch already holds, and
  Seatbelt rules do not apply there.
  A folder or checkout Plan turn on macOS may run read-only commands through the
  Bash tool (`claudePlanRunsCommands`, `planCommandRules`). Only a launch
  that offers the Bash tool gets the grants below; a text launch and the
  readiness probes keep no fork and no exec but their own. The
  launch may fork,
  and may exec exactly these programs, by literal and resolved path:
  `/bin/zsh` (pinned as the tool's shell through `CLAUDE_CODE_SHELL`;
  without bash or zsh the tool refuses to start), `cat`, `ls`, `realpath`,
  `awk`, `basename`, `cut`, `diff`, `dirname`, `file`, `find`, `grep`,
  `head`, `sed`, `sort`, `stat`, `tail`, `tr`, `uniq`, `wc` and `xargs`
  from `/bin` and `/usr/bin`, and the first `git` and `rg` on the launch's
  `PATH`. A program on `PATH` that resolves into the checkout or a folder
  the launch may write is not listed. `/usr/bin/git` is a developer-tools
  shim that, measured on macOS 27.0.1 under this profile, failed every call
  (it reads `/var/select/developer_dir` under the `/private` denial and
  then starts `xcodebuild`), so the shim is not listed: the real Git of the
  active developer folder is, and a `git` link to it in the launch's
  temporary directory goes first on `PATH`. Everything else stays refused,
  `/bin/sh` and `/bin/bash` included, so a Git command a repository
  configures with arguments (`core.fsmonitor`, `core.pager`, a textconv, a
  `!` alias), which Git starts through `/bin/sh -c`, cannot start, and a
  configured program in the checkout cannot either. The shell also starts
  with Git's system and global files skipped, the fsmonitor off, the
  per-user ignore and attributes files at `/dev/null`, no optional index
  lock, `cat` as pager and no credential prompt; the model can set that
  environment aside, and the profile still holds. A Seatbelt rule's
  `process-path` names the program asking (measured on macOS 27.0.1), and
  the profile uses that to keep the runtime's reach with the runtime:
  only the runtime's own program has network, so the shell and what it
  starts reach no host (`git ls-remote git://…` and zsh's `ztcp` are
  refused); only `sandbox-exec` and the runtime may start the runtime's
  program, so a shell cannot start a second runtime with that network and
  an endpoint of its choosing. Writes are the runtime's too: a
  command writes only the launch's temporary directory, where the Bash
  tool keeps its output. `git log --output=` into the account's
  `settings.json`, `.claude.json`, `skills/`, `plugins/`, any `memory/`
  folder, another session's transcript or another checkout's folder, or
  into the checkout and its `.git/hooks`, is refused, and so is the same
  command into this session's own transcript or `sessions/`: those grants
  serve the runtime, and a command that rewrote the transcript could put
  words in the person's mouth for a later turn that resumes it with
  write access. Measured on
  macOS 27.0.1 with Claude Code 2.1.300, the real runtime under this
  profile, driven by a local scripted Messages endpoint with a fake
  key, ran `git log`, `git diff`, `git status`, `rg`, `ls`, `cat`, `grep`
  and `find` in the checkout, and every refusal above held. A Plan turn
  has no approvals, so a Plan command runs unasked: the profile, not a
  person, keeps it read-only. The account's state directories, which hold
  every session's transcript from every checkout, are the runtime's to read
  and refused to a command. What a command can still do: read whatever
  else the launch may read, checkout secrets and files outside the home
  folder included, into the model's context (which goes only to the
  provider), and write the launch's temporary
  directory, which is removed when the runtime exits. On Linux each Plan
  command runs in a Bubblewrap capsule nested inside the runtime's, which
  holds it from the runtime's network, account state and sign-in as the
  macOS rules do; a host that cannot nest a capsule offers Plan no Bash
  tool ([Plan and text tool parity](approvals.md#approval-policies)). Before a confined launch starts, the
  `claude auth status` check that readiness uses runs inside that launch's
  sandbox: a sign-in the sandbox cannot read refuses the turn with the step
  that fixes it, instead of failing after the turn has started. Octant
  never reads, stores, or injects Claude OAuth tokens; a leftover
  helper-token envelope is deleted on upgrade, and the account form says
  to revoke it with Anthropic. A
  bound root a launch may not write is denied in the profile, so a checkout under that launch's own temporary directory is not
  writable through it. The `--version` read every family and the discovery
  scan perform before a runtime starts is wrapped too, with no root, no home, no network and one
  throwaway scratch directory it may write.
  Its environment is an allowlist (path, locale, user, terminal, time zone,
  its scratch directory, and the family's guards), so provider credentials
  and config-home variables are dropped; its process group is killed when the
  read settles. Credential-reading readiness probes have their own narrow
  boundary through the same builder. Discovery's Codex `login status` may
  read the selected account's `auth.json` and `config.toml`; Claude's
  standalone `auth status --json` reads its `.credentials.json`,
  `settings.json` and global `.claude.json`. On macOS the status probe may
  also read the one login Keychain file and reach the two security services,
  preserving native Keychain interaction without a whole-home grant. These
  probes may exec and fork for installed launchers and `security`, but their
  descendants inherit the same file boundary and no network. Oh My Pi uses its
  confined text launch for the RPC check with no native tools, no extensions,
  no skills and no saved session. The provider's SQLite account database and
  its journal files remain writable for sign-in, and the model catalog is
  read-only. For the standalone status checks above, only
  the private scratch directory is writable. Scratch outlives the owned
  process and is released on completion or cancellation. A missing sandbox
  refuses the probe rather than running it unconfined; a discovery timeout,
  locked store or failed process reports unknown instead of guessing signed
  out. A Claude check immediately before a confined turn still attests that
  turn's own profile, so a successful standalone status does not promise
  that a particular turn can reach its sign-in. A turn outside Plan reuses a
  "signed in" from the standalone status check for up to 5 minutes
  ([Claude Code runtime](runtime-claude.md)); Plan still checks inside its own
  sandbox every turn.
  OpenCode 2 runs `git rev-parse` at startup to resolve its project, and the text, Plan, and folder jail denies fork and exec outright. Rather than widen
  the jail to a real Git binary, a macOS 2.x launch gets a private stand-in: a
  `<TMPDIR>/git-standin-*/bin/git` symlink to `/usr/bin/false` placed first on
  the child's PATH, with `allowProcessFork` and exactly one exec grant,
  `(allow process-exec (literal "/usr/bin/false"))`. The spawn succeeds and
  git exits non-zero, which OpenCode reads as "not a git project" and serves
  the directory anyway. No real git, no shell, and no other exec becomes
  possible; checkout threads are unchanged. The readiness probe
  attests at a directory with a `.git` marker under the text thread/Plan
  confinement and fails closed — listing-only, no turns — if a future
  OpenCode treats the failing git as fatal. Linux confinement cannot express
  that one exec without also allowing fork, so a Linux text thread or Plan launch
  runs in the read-only capsule that admits processes, with the same stand-in
  first on its `PATH`, and the Linux probe attests that capsule (maintainer
  decision, 2026-11-16, replacing the 2026-11-14 refusal;
  [Plan and text tool parity](approvals.md#approval-policies)). On Windows it runs
  unconfined outside Strict in every thread, text threads and Plan included
  ([Windows below Full access](windows-confinement.md#windows-below-full-access)). On a host that is
  neither macOS, Linux, nor Windows, a 2.x runtime runs turns only where a
  shell is already allowed, folder and checkout threads outside Plan; a text thread or Plan launch
  is refused before it starts, naming that reason, and the capability report
  says so per binding (`turnModes`: Text threads and Plan unsupported,
  `host-confinement`). App-managed tools are offered on macOS, Linux and
  Windows and stay pinned to the measured releases.
  Discovery re-allowances — a runtime asking whether a path exists and what it
  resolves to, not to read it — follow one rule. Each names an exact literal
  node, never a subpath, so entries inside it stay denied; a subpath grant is
  admissible only for a system-owned tree with no user content (the Simulator
  cryptex mount under `/private/var/run`). The verb is the weakest measured to
  work: `file-read-metadata` by default, `file-read-data` on a directory node
  only where metadata was measured insufficient, never on a file whose contents
  are not needed. The set is closed: only nodes the runtime actually probes and
  that exist are granted. Each rides the launch that needs it (`extraRules` or
  an explicit input flag), never the shared profile default, and is emitted
  after the denials because Seatbelt applies the last matching rule. OpenCode
  2's tool-home probe (`openCodeDiscoveryRules`) is the shape: literal
  metadata and read-data on `~/.claude` and `~/.agents`, metadata on
  `~/.claude.json`, while `~/.claude/settings.json` stays unreadable and
  unprobed homes such as `~/.codex` stay denied. Reading a person's
  configuration content or reaching outside the bound root is not discovery.
  A denial in this class usually surfaces as an empty result with exit 0, not
  an error, so a fix is proven from the runtime's own output, not its exit code.
  Confined Git reads no configuration from the person's home: every launch sets
  `GIT_CONFIG_GLOBAL=/dev/null` and `GIT_CONFIG_NOSYSTEM=1`, and a commit takes
  its author from the host's recorded identity when the checkout names none. In a
  linked worktree it may read the metadata its own worktree names — the
  `gitdir` the bound root's `.git` file points at and that directory's
  `commondir` — and nothing else outside the bound root
  (`gitLinkedWorktreeMetadataPaths`). Because the `.git` file is writable by
  anyone who can write the checkout, the grant requires Git's reciprocal
  record: the `gitdir` sits in a `worktrees` directory, its `gitdir` file
  points back at this marker, and its `commondir` resolves to the main
  repository's `.git`. The host reads every pointer through an open that must
  land on its canonical path (as for host reads of a bound root) and compares
  the backlink with the canonical marker path rather than resolving the marker
  again: a marker that passed a first look and was then swapped for a link to
  another linked worktree's marker made the pointer read and `realpath(marker)`
  both follow it, so that repository's metadata was granted, writable for a
  mutation. The `gitdir` and `commondir` files sit outside the bound root and
  their contents are untrusted by design; each path they name is resolved and
  checked structurally, so a link there yields nothing their writer could not
  write directly. On macOS each ancestor of the two paths gets literal
  `file-read-metadata` only, for Git's component-by-component walk, plus
  literal reads of the two xcode-select links the `/usr/bin/git` shim needs;
  on Linux the same paths are bound, and only when they exist. Write on that
  metadata is off by default and requested per launch (`writable`), only by a
  mutation launch whose policy in force is not Plan: the rules are appended
  last and would otherwise outrank the launch's own read-only posture.
  Observation stays read-only for every caller; mergeability runs
  `merge-tree --write-tree` against a quarantined object directory that reads
  the real objects through an alternate. A launch names every directory it
  writes outside the bound root, since on Linux an unnamed one under the
  private tmpfs does not exist for the confined process.
  Toolchain commands the Android workbench issues keep their own deliberate
  carve-out: `~/.android` — the AVD store, adb keys, and emulator lock files —
  plus a non-empty `ANDROID_AVD_HOME` when configured are bound read-write even
  under the private-home deny, because `emulator -list-avds` exits 0 with an
  empty list when it cannot reach the store and the pane would report no
  devices forever. When `~/.android/avd` links to another disk, the folder it
  names is bound too, unless that folder is the home or holds it. An empty `ANDROID_AVD_HOME` is treated as unset rather than
  forwarded, since a non-absolute grant path would make the confinement
  builder refuse every Android command.
  The Apple `test` action stays confined too, and splits so the extra reach
  touches only the phase that needs it: `build-for-testing` runs under the
  ordinary profile, which keeps the project's Run Script phases away from the
  widened reach, while `test-without-building` carries a closed set of
  per-launch grants through `extraRules`, never the shared profile default:
  literal `file-read*` on `~/Library/Developer/Xcode/SDKToSimulatorIndexMapping.plist`;
  literal `file-read-metadata` on `/private`, `/private/var`, and
  `/private/var/tmp`; `file-read* file-write*` over
  `^/private/var/tmp/com\.apple\.launchd\.[^/]+(/.*)?$`, the per-boot launchd
  session socket family; `mach-lookup` on `com.apple.PowerManagement.control`,
  `com.apple.testmanagerd.control`, `com.apple.dt.instruments.dtarbiter.xpc`,
  and `com.apple.dt.instruments.dtsecurity.xpc`; `pseudo-tty` with
  `file-write*`/`file-ioctl` on `/dev/ptmx` and `/dev/ttys<N>`;
  `job-creation`; and untargeted `signal`. No other Apple launch receives any
  of them. Xcode's `IDETestProgressNotification` post stays denied: it is
  cosmetic to a CLI run.
  _Rationale:_ each grant is the weakest spelling that cleared a measured,
  fatal refusal — an empty destination list, an aborted power assertion, an
  unreachable session socket, "Pseudo Terminal Setup Error", a runner that
  could not launch, and hangs at `testmanagerd`, the DT arbiter, and "Testing
  started" — and no single grant unblocks the run alone. `signal` is the
  broadest: the session kills a stale app copy it did not fork, and denying it
  hangs every later session; the launch still cannot read user files, open the
  network, or leave its root. A future xcodebuild refusal is measured and added
  to this list, never to the shared profile.
  Apple builds prepare a private derived-data directory per action and grant
  writes to that directory only for its `xcodebuild` phases. Run installation
  reads its product from the same directory without write access; XCTest
  results also land inside it. The action removes that directory however it
  ends: a run's app is already installed in the Simulator and every action
  builds into its own directory, so nothing reads it again and keeping it would
  leave a full build tree per action. A test run's result bundle first moves out
  to the action's `apple-xcresult-<action>` artifact, and only a real directory
  moves, never a link a build script planted. At start, before it serves
  requests, the host removes any derived-data directory a stopped host or an
  outlived build process left. Simulator captures remain isolated in their own
  private directory and are writable only by the capture launch.
