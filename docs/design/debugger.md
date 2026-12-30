# Code debugger

This specification owns Octant's Code debugger: the `debug-adapter` component
kind, launch configuration import and confirmation, confined Debug Adapter
Protocol (DAP) sessions, child-process debugging, the Run and debug panel, and
the `octant_debug` agent tool. Language servers and shared companion rules live
in [Language services](language-services.md); process topology and confinement
boundaries live in [Architecture](../architecture.md#process-topology).

Accepted by the maintainer on 2026-10-27 (decisions DB1–DB8), with
child-process debugging (`debugpyAttach`, decision DB9) accepted on 2026-10-28.
The seam and policy, session host, Run and debug panel, child processes, and
`octant_debug` are built; the macOS Seatbelt confined-program smoke remains a
maintainer gate.

## Debugger outcome

A person working in a Code thread at a local window, or on a device they
paired, picks a debug configuration, presses Start, and the program stops at their breakpoints in
the Monaco editor. They see the call stack and variables, step, continue,
evaluate an expression they type, and stop. The adapter and the program run in
one confined process tree that writes only the checkout and its own state,
reaches the network only as the thread's posture allows, and ends when the
session, the thread's authority, or the adapter's approval ends. A
configuration found in the repository is a proposal. It runs only after the
person confirms it.

## Adapter discovery and configuration

- **Host PATH presets and custom adapters.** Extension packages for debug
  adapters (`octant-debug-adapter.json`) are retired; historical journal
  records remain decodable and resolve as `host-prohibited`. Instead,
  `apps/server/src/checkout/codeToolchainRegistry.ts` detects built-in host PATH
  presets (`debugpy-adapter`, `js-debug-adapter`/`vscode-js-debug`, `dlv dap`,
  `lldb-dap`/`lldb-vscode`/`codelldb`) without auto-installing anything, and
  loads host-owner custom debug adapters from `CheckoutSettings.codeToolchains`,
  configured in **Settings › Editor & terminal** from a local window only
  (paired devices, hub-introduced devices, and agent sessions receive 403).
- **Declaration.** Each preset or custom adapter carries an
  `ExtensionDebugAdapterDeclaration` (`{ runtimes, launchArguments, importTypes, debugPorts, childSessions?, childAnnouncement?, attach? }`).
  Unknown fields are refused on decode.
  - `runtimes`: 1 to 8 Octant runtime identifiers
    (`^[a-z][a-z0-9-]{0,31}$`, such as `node`, `python`, `native`). They label
    the adapter in the configuration picker and choose nothing.
  - `launchArguments`: a JSON object of at most 8 KiB, the body of the DAP
    `launch` request this adapter needs. A string value is either a literal or
    exactly one whole placeholder: `{{program}}`, `{{args}}`, `{{cwd}}`,
    `{{env}}`, `{{stopOnEntry}}`, or `{{debugPort}}`. A placeholder inside a
    longer string is refused. Reason: Octant fills only values it has
    checked, and a whole-value placeholder cannot splice a configuration's text
    into another key.
  - `importTypes`: 0 to 8 strings matched against the `type` of an entry in an
    imported repository file (below). They are matching labels only.
  - `debugPorts`: `0` or `1`, whether the adapter needs one loopback port to
    reach the program it launched (below).
  - `childSessions` (`0` or `1`, default `0`) and `childAnnouncement`
    (`{ kind: "start-debugging" }` or `{ kind: "event", event }`, present
    exactly when `childSessions` is `1`): whether the adapter also debugs the
    program's child processes, and how it announces one
    ([Child processes](#child-processes)).
- **Verified at every start.** Every resolved binary is canonicalized with
  `realpath` and hashed with SHA-256. The digest and `CheckoutSettings.version`
  form the `packageState` a debug-configuration confirmation covers, so any
  binary change or toolchain setting edit invalidates prior confirmations and
  forces re-confirmation. Right before launch, `executable()` re-hashes the
  file and aborts launch if the digest changed on disk. Disabling or changing
  an adapter in `CheckoutSettings` immediately sweeps and stops active sessions.

**Supersedes Decision DB1 (no extension-package wrapper required):** Built-in
presets are still never bundled or auto-installed by Octant; they detect
standard adapters already installed on host `PATH`, and users may configure
custom absolute binary paths directly in **Settings › Editor & terminal**
without authoring an extension package. The known adapters that were not found
on the host's `PATH` are named together in one **Not found** row there, with
**Check again**, which looks there once more and starts nothing. One installed
outside that `PATH` is not found, so the row points to the custom entry, which
takes its full path.

## Debug configurations

A debug configuration is Octant's own record of what a session runs. It is not
another product's launch file and is never written back to the repository.

- **Shape.** `{ name, adapter, program, args, cwd, env, stopOnEntry }`.
  `name` is at most 128 characters. `adapter` names an installed
  `debug-adapter` component. `program` and `cwd` are checkout-relative paths,
  contained by `codePathConfinement.ts` with symlinks resolved when the
  configuration is confirmed and again at every start; `program` must be a
  regular file. `args` holds at most 64 strings of at most 1 KiB. `env` holds
  at most 32 entries whose keys match `^[A-Za-z_][A-Za-z0-9_]{0,127}$` and whose
  values are at most 1 KiB. A key starting `OCTANT_`, or naming a variable the
  host's credential environment rules strip from children, is refused. `request`
  is always `launch`.
- **Where they come from.** The person writes one in the Run and debug panel,
  or confirms one the panel proposes from a repository file. Both end in the
  same confirmation (below).
- **Stored on the host.** A confirmed configuration is journaled with its
  approval (below), not kept in the checkout. Reason: a repository file can
  change under the person after they confirmed it; the record of what they
  approved must not.

**Decision DB2: read `.vscode/launch.json`
as proposals only.** When the person opens the Run and debug panel, the host
reads that one file in the checkout, if present, as JSON with comments,
bounded at 256 KiB, and maps each entry to a proposed Octant configuration. The
host never runs, writes, or watches it, and reads no other launch, task, or
workspace file.

- An entry maps only when its `request` is `launch`, its `type` matches one
  effective adapter's `importTypes`, and every value it uses resolves. Mapped
  fields are `name`, `program`, `args`, `cwd`, `env`, and `stopOnEntry`.
- Variables resolve from a closed set: `${workspaceFolder}`,
  `${workspaceFolderBasename}`, and, from the editor's current file,
  `${file}`, `${relativeFile}`, and `${fileDirname}`. Any other variable,
  including `${env:…}`, `${command:…}`, `${input:…}`, and `${config:…}`, makes
  the entry unmappable, because each reads host state or runs an editor
  command. A path that resolves outside the checkout makes it unmappable.
- Every other field (`preLaunchTask`, `postDebugTask`, `runtimeExecutable`,
  `envFile`, `console`, adapter-specific options) is not used. The proposal
  lists each by name as "Octant does not use this", so the person sees what the
  file asked for and Octant will not do. Octant runs no tasks.
- Originality: Octant reads this file as data the person's repository already
  holds, as the connector import reads other tools' MCP configuration. Octant's
  stored schema, its names, and its copy are its own, and it never writes the
  file.

Recommended because many repositories already describe how to start their
program there, and a proposal the person confirms keeps the repository from
choosing what runs. Rejected: reading no repository file (every person retypes
what the repository already says); passing an entry's adapter-specific fields
through to the adapter (the person could no longer see what they confirm, and
fields such as a runtime executable or a pre-launch task choose what runs); an
Octant-owned repository file (it would still only be a proposal, and adds a
format nobody has).

## Approval and starting

- **Confirming is the shell-command approval.** The person, at a local window or on a device they paired, confirms a configuration on a card that shows
  the adapter, the program, its
  arguments, its working folder, each environment entry, and, for an imported
  one, the ignored fields. Confirming appends
  `checkout.debug-configuration-approved@1` on the Project's
  `code-debug-configuration` aggregate, in the `shell-commands` approval class,
  scoped to one checkout or to the Project. It covers one configuration digest
  and one adapter package state (extension, component, package digest,
  lifecycle version), as slice 6's approval does. One that cannot be appended
  is not in force.
- **Starting.** A person starts a session at a local window or on a device
  they paired, and an agent may start one under
  [Debugger authority](#debugger-authority). Below Full
  access a start succeeds only while an approval covers the configuration's
  current digest and the adapter's current package state. Any edit of the
  configuration, or any change to the package (update, switch, trust,
  uninstall), needs a new confirmation. At Full access a start needs no
  confirmation; Plan refuses it
  ([the Full access rule](approvals.md#guardrail-levels-and-strict);
  maintainer request, 2026-11-12). Built on the host: the start decision
  launches an unconfirmed configuration at Full access, for a person at a
  local window and for an agent, and a session there keeps running with no
  approval on record until the thread leaves Full access, which ends it as
  `network-changed`. An agent starts through `octant_debug`, and below
  Full access its start needs no approval on record: the person's answer to
  that session's ask, on a card that shows the configuration, stands in for
  one for that session only (maintainer decision, 2026-11-13;
  [Agent debug tool rules](#agent-debug-tool-rules)). The Run and debug panel
  offers Start directly on an unconfirmed repository configuration when the
  thread is at Full access outside Strict, while keeping confirmation required
  below Full access.
- **Launch decision.** A pure `decideDebugSessionStart` takes the host
  platform, the thread's mode, posture and Strict value, who caused the
  start, the approval, and whether the configuration's paths still resolve.
  It returns a launch shape (confinement `none` and the open network on
  Windows outside Strict) or the first refusal in this order:
  `unsupported-platform` (Strict on Windows among it),
  `mode-prohibited`, `plan-read-only`, `local-host-required` (a paired
  device), `approval-required` (below Full access only),
  `configuration-invalid`. The read-side checks of the companion (`no-reach`,
  `thread-inactive`, `checkout-mismatch`, `checkout-unavailable`) run first,
  and `confinement-unavailable` last; nothing launches until all pass.
- **One session per thread.** A thread holds at most one debug session, and a
  host at most four. A second Start on a thread asks to stop the first.

**Decision DB3: approve per
configuration.** Recommended because what runs is the program and its
arguments, not only the adapter. Rejected: one approval per adapter and
checkout, as slice 6 does for a language server (it would let any later
configuration, repository-proposed included, run unasked); a prompt at every
Start (the confirmation already records the same act, and a second prompt
trains people to click through).

## Session process model

- **One capsule.** The server launches the adapter through
  `ProcessConfinementPort`, and the adapter launches the program as its own
  child inside the same capsule. Both are confined as the thread's terminal is:
  the checkout writable, programs and child processes allowed, reads as a
  terminal's launch reads, the adapter's stored version a read root, and a
  per-session state folder, made fresh at every start and removed at the end,
  as `HOME` and `TMPDIR`. The environment holds those, a minimal `PATH`, the
  locale, and the configuration's `env`; no provider key, token, broker
  credential, or other `OCTANT_*` value. Plan refuses before anything launches.
- **Network.** Below; it is the only part that follows the posture beyond Plan.
- **Receipts and stops.** The capsule's process group is recorded before the
  adapter is used, under its own supervisor name, and the host reaps last run's
  sessions at startup. A session ends, with `disconnect`
  (`terminateDebuggee: true`) and then the process group stopped after five
  seconds, when the person stops it, the program exits, the thread stops being
  active, the thread moves to Plan, its posture changes the session's network
  level, the checkout becomes unavailable, no approval covers the
  configuration and package state any more, the Project is erased, or the host
  shuts down. Committed `thread.checkout`, `code-checkout`, extension, and approval
  events run that check at once.
- **No restart on its own.** A crashed adapter is not restarted. Restarting
  would run the program again, which only the person may cause.

**Decision DB4: adapter and program share
one capsule; DAP on stdio; no `runInTerminal`, no `attach`.** Recommended
because debugging needs the adapter and the program in one process tree (on
Linux a separate PID namespace hides one from the other; on macOS crossing
sandboxes needs task-port rights Octant should not grant), and stdio needs no
listener. Rejected: honouring `runInTerminal` to start the program in a
second capsule (the adapter would choose the argv, environment, and folder of a
process the host launches); an adapter reached as a TCP debug server (a
listener another local process could reach); `attach` to a process by id or
address (the process sits outside the session's confinement, and attaching
reads its memory). [DB9](#child-processes) adds `attach` for a program's
child processes, which stay inside the capsule. Attach to a process that
already runs is decided for the agent's tool at Full access only, outside the
capsule, and not built
([Attach to a running process](#attach-to-a-running-process)).

## Session network

**Decision DB5: the program's network
follows the thread's posture as its commands do.** Approval-gated and
auto-accept-edits run on `proxied`, decided exactly as that thread's harness
commands are (`decideToolEgress`, the thread's and the Project's rules, taint
suspending standing rules); Full access runs on `allow`. Each session gets its
own proxy listener and launch records on a `code-debug-egress` aggregate,
journaled the way a `proxied` command's launch is, naming the Project, thread,
and configuration. A refused connection becomes a proposal on the thread's
Network access list. Nothing the program receives reaches a model, so it
taints no thread. A host with no proxy refuses as `confinement-unavailable`
below Full access, never runs on `allow` or `none` instead.

Recommended because the program is often code the thread's agent wrote, the
adapter is third-party code, and the thread's rules already say which hosts
that thread's work may reach. Residual: `proxied` refuses loopback and private
destinations, so below Full access a program that needs a local database or
service cannot reach it; the person debugs it under Full access or from a
terminal. Rejected: `allow` in every posture, as a person's terminal has (it
gives third-party adapter code an open network for every session); `none`
(most real programs fail at their first connection); the Project's rules alone,
as a `repo-tooling` server uses (a session belongs to one thread, so that
thread's rules and taint apply).

**Decision DB6: the debug port.** On
Linux the capsule's private network namespace keeps loopback between the
adapter and the program inside the capsule, under every level. On macOS
Seatbelt's `none` and `proxied` deny loopback, so an adapter that declares
`debugPorts: 1` gets one host-chosen port, filled into `{{debugPort}}`, and the
profile allows binding, inbound, and outbound on `localhost:<port>` only.
Residual: on macOS another process of the same user can connect to that port
while the session runs, as it could to a program started with a debug flag in
a terminal; most runtime debug protocols are unauthenticated. Native debugging
on macOS (an adapter that needs the program's task port) is refused as
`unsupported-platform` until a Mac measurement shows which Seatbelt rights it
needs and the maintainer approves them. Rejected: allowing all of
`localhost` (it reaches every local service, Octant's own listener included);
refusing port-using adapters on macOS (it rules out most interpreted-language
adapters).

**Python on macOS.** The built-in preset recognizes a `debugpy-adapter`
console script with an absolute Python shebang. Discovery reads the script
without running it. Approval covers the script and the interpreter's path,
resolved target and digest. Start verifies both again and invokes Python
through the original path so a virtual environment stays selected.

The stdio adapter chooses ephemeral ports even with `debugServer` set.
For launch only, an isolated Python bootstrap runs the verified script with
debugpy's socket helper bound to the session's three assigned ports.
`Launcher` uses `{{debugPort}}`. `Client` and `Server` use the two child ports
from DB9. This depends on an internal debugpy interface tested with 1.8.22.
An incompatible listener cannot request extra access. The bootstrap changes
only that process. Attach, custom adapters and other platforms retain their
normal commands.

The interpreter must sit where the session's profile can read it, such as a
venv inside the checkout (`<checkout>/.venv`) or a system or Homebrew install.
The profile denies reading `/private` and the home folder and re-allows only
the checkout and the install folder, so an interpreter under the home folder
(uv, pyenv, `~/.local`) or under `/private` (a venv in `/private/tmp`) is
refused as `adapter-refused`: `sandbox-exec` fails with `Operation not
permitted` and exits 71.

## Protocol

The Debug Adapter Protocol wire is JSON with a `Content-Length` header on
stdio. Frames are capped at 4 MiB; a frame over the cap or one that is not a
frame ends the session. Each request has a 10-second deadline and reports
`timed-out`. The renderer never sees protocol payloads, only Octant contracts.

- **What Octant sends** (closed list): `initialize`, `launch` (the adapter's
  `launchArguments` with its placeholders filled; on the session's own
  connection only), `attach` (once, on a child connection only, per
  [Child processes](#child-processes)), `configurationDone`,
  `setBreakpoints`, `setExceptionBreakpoints` (only filters the adapter
  advertised), `threads`, `stackTrace`, `scopes`, `variables`, `source` (by
  source reference only), `exceptionInfo`, `continue`, `next`, `stepIn`,
  `stepOut`, `pause`, `evaluate`, `terminate`, `disconnect`, and `cancel`.
  `evaluate` carries only an expression the person typed or a watch they
  added, in the `repl`, `watch`, or `hover` context. Each later request is
  added on purpose with its own contract. Not sent: `attach` on the session's
  own connection, `restart`
  (Octant stops and starts), `setVariable`, `setExpression`, `goto`,
  `stepBack`, `reverseContinue`, `readMemory`, `writeMemory`, `disassemble`,
  and data or instruction breakpoints.
- **What an adapter may ask.** `runInTerminal` and `startDebugging` get an
  error and have no effect. Measured in 8b with debugpy 1.8.22: it never asks
  for `startDebugging`. It announces a child process with its own
  `debugpyAttach` event, which is not on the accepted list, so Octant drops it
  and does not debug the child; with debugpy's `subProcess` on, a Python child
  then waits for a client that never comes, so a debugpy package sets
  `subProcess: false` in its `launch` body. Debugging child processes needs
  its own rule, under [Child processes](#child-processes): an adapter that
  declares children has its declared announcement taken, and any other
  adapter's is dropped as above.
- **Events accepted.** `initialized`, `stopped`, `continued`, `exited`,
  `terminated`, `thread`, `output` (`console`, `stdout`, `stderr`,
  `important`), `breakpoint`, `capabilities`, `invalidated`, `process`, and
  the progress events. `telemetry` output and every other event are dropped.
- **Contracts.** A stack frame is a bounded name (256 characters) and a source
  location that is checkout-relative or `outside-checkout` with a label, as a
  definition is; host paths in frame names and output are rewritten as
  diagnostic messages are. A variable is a name (256), a value truncated at
  4 KiB with a `truncated` flag, a type (256), and an expansion reference;
  pages hold at most 200. Stack traces hold at most 200 frames. A source
  fetched by reference is shown read-only, at most 1 MiB. Octant opens no file
  outside the checkout.

## Debugger authority

- **The person.** A person starts, controls (breakpoints, stepping, `evaluate`),
  and stops a session from a local window whose Project binding holds the
  thread, or from a device the host's own person paired that reaches it
  (decision DB7 below), checked on every request as a terminal's input is.
  Another local window, or such a device, holding the thread may control the
  session.
- **Agents.** An agent in the thread may start, control, and read that
  thread's session through one tool, `octant_debug`: unasked at Full access,
  approval-gated below it, and refused in Plan
  ([the Full access rule](approvals.md#guardrail-levels-and-strict);
  maintainer decision, 2026-11-12). Below Full access the gate is one ask
  per session (maintainer decision, 2026-11-13). The person is asked in the
  thread before the session starts, on a card that shows the configuration:
  its program, arguments, working directory, and the names of its
  environment variables, never their values. That answer is the only
  confirmation the agent's start needs, so a configuration nobody confirmed
  in the Run and debug panel starts on it, and it covers controlling,
  reading, and stopping that session and every expression evaluated in it,
  after the thread has read outside content too. Nothing more is asked while
  the session runs. The person's own Start in the panel is unchanged and
  still needs its confirmation below Full access. A routine's turn is an
  agent's and follows its thread's level the same way. The level is the one
  the turn runs at. An agent never confirms a configuration, so its answer
  records no approval and the next session asks again, and it never starts a
  configuration the Project does not already hold. What
  a session shows enters a prompt only as that tool's bounded, redacted
  result, marked as outside content. No subagent, hook, or other tool
  reaches a session. Built
  ([Agent debug tool rules](#agent-debug-tool-rules)).
- **Code only, macOS and Linux, and Windows outside Strict.** As the
  companion: on Windows the adapter and program run with confinement `none`
  on the open network after the level's confirmation, a child connecting on
  loopback, and a session ends when Strict turns on.

**Decision DB7: a device the host's own person paired debugs as a local
window does; no other device session starts, controls, or observes.** A
person-paired device is the person (maintainer decision, 2026-11-12, which
replaces the first choice, that paired devices do none of the three), so the
start policy, the four debug routes and the service judge it as a local
window, and what it confirms is journaled as the device's (maintainer
decision, 2026-11-13; built on the server). For every other device session
the debug routes have no remote action, so the remote gate denies them and
the routes answer 403 to one that reached them anyway: stepping and
`evaluate` run the program on the host, and a stopped program's variables
often hold secrets. Variable values stay unjournaled and unexported and reach
a device only over its authenticated session. Rejected: keeping debugging
with the person at the machine, the earlier choice; holding a person-paired device to the
restricted rule, which stops nobody but the person; remote observe for a
restricted device (a `code.debug.observe` read of the stopped state without
`evaluate` can still be proposed). Not built yet: the Run and debug panel is
not checked on a paired browser.

**Decision DB8: the agent debug tool follows the thread's level,** outside
Strict too, as a provider's own shell does (maintainer decision, 2026-12-08,
under the rule that Octant's own tools otherwise show no card outside
Strict). An agent
starts, controls, reads, and stops a debug session through the plugin-shaped
`octant_debug` tool: unasked at Full access, approval-gated below it (one
answer in the thread per session, on a card that shows the configuration;
maintainer decision, 2026-11-13, which replaces a confirmed configuration
followed by that answer), and refused in Plan (maintainer decision,
2026-11-12). A paired
device drives a session as a local window does (DB7); the delivery notes and
evidence below that still refuse one (`local-host-required`, `403`) record
what is built today. Recommended because at Full access the same agent
already runs the program from an unwrapped shell and reads what it prints, so
refusing the debugger there protects nothing. Rejected: no agent debug tools,
the earlier rule; a read-only agent tool for the stopped state only; a start
that takes a command line or a configuration the agent wrote (the agent
would choose the program, where today it only picks one the Project holds);
an ask at every step (the session's program is what the answer named, and a
prompt per step trains people to click through); a confirmation in the Run
and debug panel before the ask, the first build (the person was shown the
same program twice, in two places, and the second showed less than the
first); asking afresh for each expression once the thread has read outside
content, the first build (every read of a session marks the thread, so it
asked at nearly every expression, for code that runs in the program the
answer named and inside the same capsule). Built. Attach to a running
process is built
([Attach to a running process](#attach-to-a-running-process)).

## Debugger data and privacy

- **Never journaled or exported:** variable values, `evaluate` expressions and
  results, stack frames, program output, session breakpoint responses, and fetched sources. They
  live in the host's memory for the session (output in a 1 MiB ring, as a
  Project terminal's transcript is) and are gone when it ends. Diagnostics
  exports carry session counts and end reasons only.
- **Journaled:** the configuration approval (its configuration, because it is
  the record of what the person allowed to run, so the confirmation card says
  the arguments and environment values are kept in this Project's record), and
  session lifecycle as `checkout.debug-session-started@1` and
  `checkout.debug-session-ended@1` on a `code-debug-session` aggregate, naming the
  Project, thread, configuration digest, and end reason. A start or a Stop
  the thread's agent caused through its tool names that agent as its actor,
  not the person. A thread purge removes
  the session records; a Project erase removes those, the approvals, and the
  egress records, and ends running sessions at once.
- **Breakpoint configuration** is saved only in this device's renderer storage,
  separately from session state, under the canonical server origin, launch
  window ID, thread and checkout. It stores selected paths and lines plus the
  Project/file identity and content digest needed to check them; never source
  text, variables, output, expressions, stopped frames or a session ID. It is
  not journaled, backed up, exported or replicated by the host. The host receives
  verified locations at Start and keeps none after the session. A successful person-triggered thread
  purge result received by this browser clears that origin's exact Code thread configuration across its window
  and checkout namespaces; another mode with the same ID is unaffected. A local
  storage failure is reported and cleanup can be retried without another host
  purge. A renderer that was offline during the purge cannot claim remote device
  erasure. Browser storage may be cleared independently.
- **No memory views.** Memory, disassembly, and register views are not offered.

## Debugger threat model

| Threat                                                                            | Mitigation                                                                                                                                                     | Residual                                                                                   |
| --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| A repository file starts a program                                                | Repository files are only proposals. Nothing starts without a configuration the person confirmed at a local window and a Start they pressed                    | The person can confirm a hostile program; it then runs confined as a terminal command does |
| A launch file hides what runs (tasks, runtime executables, command variables)     | Only six fields map; every other field is listed as unused; `${command:}`, `${env:}`, `${input:}`, `${config:}` make an entry unmappable; Octant runs no tasks | None beyond what the card shows                                                            |
| A confirmed configuration changes later                                           | The approval covers one configuration digest and one adapter package state; any change asks again                                                              | None                                                                                       |
| The program or adapter writes outside the checkout                                | One capsule confined as a terminal: checkout and session state writable only                                                                                   | It can change the checkout, as a terminal command can                                      |
| Source or secrets leave the machine                                               | Below Full access, `proxied` under the thread's rules with taint suspending standing rules; Full access is the person's choice of `allow`                      | Allowed hosts can receive data, as for the thread's commands                               |
| The adapter asks the host to run or open something                                | `runInTerminal` and `startDebugging` refused; no request outside the closed list is honoured                                                                   | None                                                                                       |
| The session reads or controls a process outside its confinement                   | No `attach`; no memory requests; Linux PID namespace; native debugging on macOS refused until measured                                                         | Same-user processes on macOS stay visible to the capsule's broad read, as to a terminal    |
| Another local process drives the program's debug port                             | Linux: the port lives in the capsule's private namespace. macOS: one host-chosen port per session, nothing else on loopback                                    | On macOS a same-user process can connect to that port during the session                   |
| Variable values or output leak to the journal, exports, a paired device, or agent | Never journaled or exported; no remote action; no agent tool; output never enters a prompt                                                                     | Values on the local screen                                                                 |
| Authority drifts: Plan, archive, rebound window, package change, Project erase    | Every request is checked when it runs; each of these ends the session at once                                                                                  | A step already taken stays taken                                                           |
| Credentials reach the program                                                     | Allow-listed environment; `OCTANT_*` and stripped credential keys refused in a configuration                                                                   | A value the person typed into `env` is theirs to choose                                    |
| Resource exhaustion                                                               | Frame cap, request deadline, bounded output, frames, variables, and sources; one session per thread and four per host; receipts reaped after a restart         | No OS memory cap on macOS; the person stops a runaway program                              |

## Debugger seam rules

Sub-slice 8a settled these details, taking the more restrictive option where
the addendum left a choice open.

- **Launch body.** Any `{{` or `}}` in a string that is not exactly one whole
  placeholder is refused, an unknown `{{name}}` included, and an object key
  holds neither. The body must contain `{{program}}`, so the program the
  person confirmed is the one that runs. `{{debugPort}}` appears exactly when
  `debugPorts` is `1`: a declared port the adapter never receives is a grant
  nothing uses. The body is plain JSON (finite numbers, no `__proto__` key,
  nested at most 16 deep), and the 8 KiB bound is its UTF-8 JSON text.
  `importTypes` entries match `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`; plugin-host
  normalization sorts and de-duplicates them and `runtimes`.
- **Updates.** Two launch bodies are compared with their keys sorted, so key
  order alone is not a change.
- **Package.** `octant-debug-adapter.json` is read by
  `@octant/plugin-api/debug-adapter-package`, sharing the language server
  package's authored-manifest rules. A folder holding it is read as a debug
  adapter and nothing else (8b; until then the host refused it), and a folder
  holding two Octant package documents is refused.
- **Configuration.** An absent `cwd` is the checkout's root. `env` is a list
  of `{ key, value }` entries with unique keys, so no key can become an
  object's prototype. Argument and value bounds are UTF-8 bytes, and a NUL is
  refused. `OCTANT_` is refused in any letter case, and the credential names
  the host keeps from children are the closed list
  `HOST_CREDENTIAL_ENVIRONMENT_KEYS` in `@octant/contracts/code-debug`
  (provider keys and tokens, and the GitHub CLI's `GH_TOKEN`, `GITHUB_TOKEN`,
  `GH_ENTERPRISE_TOKEN`, and `GITHUB_ENTERPRISE_TOKEN`).
- **Start decision.** `decideDebugSessionStart` refuses a thread that is not
  a Code thread as `mode-prohibited`, after `unsupported-platform` and before
  `plan-read-only`, because the kind is Code only. As built today, a start from anything but a local window or a device the host's own person paired (DB7), an agent included, is `local-host-required` (DB8 admits an agent and is not built yet). The
  policy decides coverage itself: an approval covers a start only for the
  same configuration digest, extension, component, package digest, and
  lifecycle version, in its checkout or its Project. The launch shape names
  one capsule for adapter and program, `proxied-under-thread-rules` below Full
  access and `allow` under it, and the debug port: none, inside the capsule's
  namespace on Linux, or one host-chosen `localhost` port on macOS. The
  contract's start refusals list the read-side checks first, then the
  decision's reasons, then `confinement-unavailable`.
- **Import mapping.** The host passes the parsed file, the checkout's
  folder, the editor's current file, and the effective adapters. A file with
  no `configurations` list is unreadable, and at most 64 entries are proposed,
  with `truncated` set past that. An entry whose `type` more than one
  effective adapter imports is unmappable (`adapter-ambiguous`) rather than
  given to one. A variable outside the closed set anywhere in an entry,
  unused fields included, makes it unmappable, because the entry asked the
  editor to read host state or run a command. A current-file variable with no
  file open is `needs-open-file`. A relative program or folder is taken from
  the checkout's root, and an absolute one maps only inside the checkout;
  these checks are lexical, and the host contains the result again with
  symlinks resolved. Path variables in arguments and environment values
  resolve to host paths, as the file meant. A missing or mistyped value, a
  value out of the configuration's bounds, more than 64 unused fields, or a
  field name over 128 characters is `invalid`.

## Debugger session rules

Sub-slice 8b settled these details, taking the more restrictive option where
the addendum left a choice open.

- **Configuration digest.** `sha256:` over the canonical text
  `canonicalDebugConfigurationText` builds in `@octant/domain`: a versioned
  JSON array of the name, adapter, program, arguments, folder (`null` when
  absent), environment entries sorted by name, and `stopOnEntry`. Only the
  environment's order is not an edit; a renamed configuration is a new one,
  since the record is of what the person confirmed.
- **Package and review.** An adapter's folder is read as a language server's
  is: a local folder only, the host states the identity under its own
  namespace, the binary is the package's only executable file, and the
  review names the binary, its own digest, the runtimes, the `launch` body,
  and the debug port, with the grant in words (Settings shows it). An
  installed adapter is offered only while the activation ladder makes it
  effective in Code.
- **Refusal order.** The read-side checks, then `no-debug-adapter` (a
  configuration naming an adapter that is not effective, reading the same as
  none so a refusal never says which disabled adapters exist), then the
  start decision, then `confinement-unavailable`. As built today, listing configurations, confirming, and every request on a session refuse anything but a local window, a device the host's own person paired (DB7), or, except confirming, the thread's agent through its tool first (`local-host-required`), before
  reading anything; a start
  follows the decision's order. The routes answer `403` to a paired device
  before reading its body, and the remote gate classifies every path under
  `/api/code/debug/` as having no action, whatever its method.
- **Native code on macOS.** An adapter that declares the runtime `native` is
  refused as `unsupported-platform` on macOS. The declaration has no other
  field that says so; an adapter that needs the task port without declaring
  it is refused by Seatbelt itself, which grants no task-port rights.
- **Confirming.** `checkout.debug-configuration-approved@1` holds the approval id,
  Project, `shell-commands` class, digest, the configuration, the adapter's
  package state, and the scope. Every check a start makes runs first with the
  confirmation taken as given, so Plan refuses and nothing is recorded for a
  configuration the thread could not start; the paths are contained with links
  followed, the program a regular file and the folder a directory. A
  confirmation not appended answers `not-recorded`.
- **Limits.** A second Start on a thread with a session answers `busy`
  (`thread-has-session`) and the panel asks to stop the first; a fifth
  session on a host answers `busy` (`host-limit`). A Start counts toward both
  from the moment its checks pass, so two at once cannot both run.
- **Start.** The start record is appended before anything launches; one that
  cannot be appended means nothing runs (`launch-failed`). A stored binary
  that no longer matches the reviewed digest runs nothing
  (`adapter-unverified`). Then `initialize`, `launch` with the body filled,
  the window's breakpoints once the adapter is `initialized`, the adapter's
  default exception filters, and `configurationDone`; `launch` is awaited
  last because adapters (debugpy among them) answer it only after
  `configurationDone`. An error or a missed deadline anywhere ends the
  session as `start-failed` and answers `adapter-refused`.
- **Capsule.** The configuration's environment comes first, so the person may
  set `PATH` or the locale; `HOME`, `TMPDIR`, and the proxy variables are the
  host's and come last. Without the person's entries the environment is
  `PATH=/usr/bin:/bin` and the host's `LANG`. Sibling sessions' state folders
  are denied, and the state root is cleared at host start, so a crashed run's
  folder does not outlive it. A debug port on Linux is a free port the host
  picks (never the egress forwarder's) inside the capsule's namespace; on
  macOS the profile allows binding, inbound, and outbound on
  `localhost:<port>` only. Those Seatbelt rules are unmeasured: no Mac has
  run an adapter with a debug port yet, and 8d measures whether they work.
- **Network.** The session's egress launch id is its session id, so its
  records on `code-debug-egress` and its journaled start (which names the
  configuration digest) are one launch. Decisions use the thread's and its
  Project's rules with the thread's taint, through the same egress rules a
  command uses, so a revocation or a taint change rechecks its open tunnels;
  refusals are proposed on the thread when the session ends. Full access
  runs on `allow` with no proxy.
- **Ending.** A session ends once: `disconnect` with `terminateDebuggee`, the
  capsule's group stopped after five seconds, the end journaled, the output
  ring cleared. End reasons are `stopped`, `program-exited`,
  `adapter-exited`, `protocol-violation`, `start-failed`, `thread-inactive`,
  `plan-read-only`, `network-changed` (the posture crossed Full access),
  `checkout-unavailable`, `approval-ended` (no confirmation covers the
  configuration and the adapter as it stands, or the adapter's package
  changed since the session started, even if confirmed again), `project-erased`,
  `host-shutdown`, and `host-restarted`, which a host appends at its next
  start for every session a previous run left open. That start also answers
  a panel still following such a session with its `host-restarted` end, and
  the panel offers **Restart** beside the confirmed configuration of the same
  name: an ordinary Start, checked against the confirmation and the thread as
  they stand then, so nothing the ended session held carries over. Every request re-checks
  these before it runs, and committed `thread.checkout`, `code-checkout`,
  extension, and confirmation events run the check once the call that
  committed them has finished, because a window leaving its own session grant
  of Full access commits the thread's event before it drops the grant. A
  thread purge ends the thread's session before it removes anything, and a
  Start the host's shutdown overtakes launches nothing. A window reading a
  session that ended learns why
  (the last 64 endings are remembered, never their values). The posture is
  the thread's as the window that pressed Start holds it, because Full access
  can be that window's own session grant; a grant that lapses without a
  journal event (the window closed) is noticed at the next request or the
  minute's sweep.
- **Answers.** Lines and columns are one-based, as the editor numbers them. A
  frame's source is placed by its resolved path; one outside the checkout is
  `elsewhere`, or `adapter-source` with its reference. Host paths are
  rewritten in frame, thread, and scope names, messages, and output, not in
  variable values, which are the program's own data. Output entries are cut
  at 64 KiB, kept in a 1 MiB ring, and answered at most 512 at a time after
  the window's last sequence, with `outputDropped` when some were lost. The
  adapter's own stderr is drained and never shown. Only exception filters the
  adapter advertised are sent. An adapter's error answer reaches the window
  as one bounded, path-rewritten message.
- **Launch file.** `POST /api/code/debug/configurations` reads
  `.vscode/launch.json` through the checkout's containment (a missing file or
  one that leads out of the checkout is `absent`), as UTF-8 JSON with line
  and block comments and trailing commas, and maps it with the import
  policy. A comment between a trailing comma and its bracket reads as
  `unreadable` rather than guessed at.
- **Diagnostics.** A diagnostics export carries `debugSessions`: over the
  journal growth window, how many sessions started and how many ended for
  each end reason, read by one grouped query on the journal's time index. It
  names no session, configuration, thread, or Project, the contract admits
  only the closed end reasons, and a packet that carries it is version 3. A
  host where no session started or ended in the window exports no section,
  so its packets stay version 2. A purged thread's or erased Project's
  sessions are no longer counted, since their records are gone.

## Agent debug tool rules

- **Tool.** One app-managed tool, `octant_debug`, with a closed `operation`:
  `configurations`, `start`, `attach`, `breakpoints`, `continue`, `step-over`,
  `step-in`, `step-out`, `pause`, `state`, `threads`, `stack`, `scopes`,
  `variables`, `evaluate`, and `stop`. Its input is decoded against a strict
  schema, at most 16 KiB; an unknown operation or argument is refused before
  anything is read or asked. `attach` follows
  [Attach to a running process](#attach-to-a-running-process); the tool offers
  no source fetch, no memory view, and no exception-filter change. It acts on
  the thread's one session and never names a session id.
- **Where it is offered.** On a Code turn whose provider carries Octant's
  tools, outside Plan, on a macOS or Linux host where at least one
  `debug-adapter` is effective in Code, and where the thread's profile does
  not leave `octant_debug` out. Otherwise it is absent, not shown disabled.
  It is built as the language tool is: contributed to the turn's tool set,
  reaching the session host only through the calls the window's routes make.
- **What it starts.** `configurations` lists what this turn may start, at
  most 32, each with its digest, name, program, arguments, folder, and the
  names (never the values) of its environment entries, and names the running
  session. The listing is redacted as tool output is, so a key typed as an
  argument does not reach the provider. The listing also keeps to the
  48 KiB list budget: each entry's arguments are kept to a quarter of it
  (marked `argsCut` when shortened), an entry that still does not fit is
  skipped and later ones are still listed, and `truncated` with the number
  `omitted` reports what was left out, so every entry shown carries its
  digest.
  `start` takes one of those digests and optional breakpoints (at
  most 16 files of 64 lines). At every level outside Plan the list holds
  the configurations an approval covers as they stand and the readable
  proposals of the repository's launch file, each marked `confirmed` or
  `launch-file` (maintainer decision, 2026-11-13: below Full access the
  start's card shows the person what would run, so a proposal needs no
  confirmation first). A digest not on the list is `unknown-configuration`.
  The agent never supplies a program, an argument, or an environment entry.
- **Authority.** Each call is authorized at the tool-call choke point under
  the posture the turn runs at, then by the session host as a window's
  request is, with the agent as the starter. The catalog entries are
  `code-debug` (every operation but `evaluate`) and `code-debug-evaluate`,
  both `shell-commands`, so Plan refuses every operation, the listing
  included. At Full access nothing asks. Below it:
  - `start` asks the person in the thread, once. The card names the
    configuration and shows its program, its arguments (redacted as the
    listing is, so a key typed as an argument is not shown), its working
    directory, the names of its environment variables and never their
    values, and whether a person confirmed it or it comes from the
    repository's launch file. Each part is bounded (256 characters for a
    path, 512 for the arguments, 384 for the names) and marked when cut, so
    what runs is never pushed off a card. A denied, expired, or abandoned
    ask launches nothing.
  - That answer is the start's only gate (maintainer decision, 2026-11-13):
    the session host starts an agent's session below Full access on it with
    no approval on record (`answeredInThread` in the start decision, which
    only the agent's tool sets and only an agent's start reads), records no
    approval, and keeps the session running without one. It still ends the
    session for every other reason, a change to the adapter's package
    included.
  - The answer covers that session: every later operation on it runs
    without asking, in later turns too, until it ends. The host holds the
    answer in memory only.
  - A session nobody answered for (one the person started, or one a Full
    access turn started unasked) is asked for once, before the first
    operation on it from a turn below Full access.
  - `evaluate` is covered by the session's answer, after the thread has
    read outside content too (maintainer decision, 2026-11-13). Its catalog
    entry no longer asks afresh under a mark. The expression runs in the
    program the answer named, inside that session's capsule and on its
    network, so it reaches nothing the answered session does not.
  - `configurations` runs nothing and asks nothing.
    A turn narrowed below its thread's level asks and lists as the narrower
    level does. The session's network follows the thread's level, as for a
    person's Start.
- **Limits.** One session per thread and four per host, as for a person. A
  `start` on a thread that holds a session is `thread-has-session`, unasked.
- **After it ends.** Once the session is gone, `state` answers how the
  thread's last session ended: its end reason and, when the program exited,
  its exit code, and nothing the program held or printed. It answers a turn
  at Full access, and below it only for a session the person answered for;
  otherwise, and for every other operation, the answer is `no-session`. The
  host remembers the last 64 endings in memory, and a new session on the
  thread replaces the answer.
- **Waiting.** `start`, `continue`, the steps, and `pause` answer the
  session's state once the program stops or ends, or after five seconds as
  it stands. `state` takes `waitSeconds`, at most 30.
- **Bounds.** Tighter than the panel's, so a result fits a turn's result
  budget: 50 threads, 20 frames, 20 scopes, 50 variables a call (a `next`
  index continues the list), one level a call (a nested value is a
  reference for another `variables` call), values cut at 1,024 characters
  with `truncated`, 64 output entries a call each cut at 2,048 characters,
  and 48 KiB for any one list.
- **What it returns.** Every result that carries what the program holds or
  printed (state and output, threads, stack, scopes, variables, an
  expression's value, an adapter's own error text) is redacted as tool
  output is (known key formats and every value the credential broker handed
  out) before any bound cuts it, so a cut cannot split a key out of the
  shape the redactor recognizes, journaled as outside content by its digest only, and passed by
  Octant Shield's Watcher; one that cannot be journaled is withheld. Frames
  outside the checkout carry a label and no path.
- **The person sees it.** The session is the thread's own. The Run and debug
  panel lists it and can stop it, and it ends for every reason a person's
  session does.

## Attach to a running process

Built (maintainer decision, 2026-11-13): `octant_debug` supports `attach`
under the rules below.

- **Operation.** `attach` takes a process id (`processId`), or a loopback
  `port` (with optional loopback `host`, defaulting to `127.0.0.1`) for an
  adapter whose package declares port attach. In `octant-debug-adapter.json`,
  `debugAdapter.attach` sits beside `launchArguments` with optional
  `processArguments` (requiring `{{processId}}`, allowing `{{program}}` and
  `{{cwd}}`) and/or `portArguments` (requiring `{{port}}`, allowing `{{host}}`,
  `{{processId}}`, `{{program}}`, and `{{cwd}}`), following the same plain-JSON
  and whole-placeholder rules as `launchArguments`. The package review shows
  both bodies, adding or editing `attach` on update triggers re-review
  (ignoring object key order), and an adapter that declares none is never used
  to attach.
- **What confinement means for attach.** A launch is confined by
  containment: the adapter starts the program as its own child inside one
  capsule, so the program never runs anywhere else. A process that already
  runs was not started there, and nothing puts it there afterwards. On Linux
  the capsule has its own process and network namespaces, so an adapter
  inside it can neither see the host's process ids nor reach the host's
  loopback. On macOS attaching needs the target's task port, which no
  Seatbelt profile Octant writes grants. An adapter that attaches therefore
  runs outside the capsule on macOS and Linux, in its own detached process
  group with its own `debug-attach-session` ownership receipt and per-session
  state folder, reaped on Stop, disconnect, thread end, host shutdown, and
  host restart without signalling the attached target process.
- **Levels.** At Full access attach runs unasked, as every other operation
  does there: the same agent already holds an unwrapped shell that could
  attach a debugger itself. Below Full access attach is refused
  (`full-access-required`), not asked. Plan refuses it (`plan-read-only`). The
  decision allowed either an ask whose card says the session is unconfined or
  a refusal, and asked for the safer; the refusal is the safer. Below Full
  access everything else the agent starts stays in a capsule, and one click on
  a card would hand a thread that may have read outside content the only
  unconfined program it has, with another process's memory in reach. A card
  cannot make that safe; it can only say so. Leaving Full access while an
  attach session runs ends it at once (`network-changed`).
- **What is never attached, at any level.** Octant's own processes (the
  server, the desktop app, their children and descendants, provider runtimes,
  the credential broker, and another debug or sandbox session's capsule); a
  process of another user (both effective and real UID must match the current
  user); and a process outside what a launch could have started: its program
  must resolve (with symlinks followed) to a regular file in the thread's
  checkout or extra folders, as a configuration's program must. A port is
  attached only on loopback (`127.0.0.1`, `::1`, or `localhost`), only when
  every matching listener belongs to a single eligible process owned by the
  current user, and never when it is a port Octant itself listens on.
- **Everything else is a session's.** One session per thread and four per
  host, the journaled start (`checkout.debug-session-started@1` naming
  `attach: { pid, program, port? }` with the person or agent as actor) and
  end, the bounds, redaction, the outside-content mark, the local-window
  `/api/code/debug/attach` route, the Run and debug panel's Attach control and
  Detach/Stop view, and every reason a session ends. Stop sends DAP
  `disconnect` with `terminateDebuggee: false`, detaching and leaving the
  target process running.
- **Host notes.** On real hosts, OS attach prerequisites still apply (Linux
  hosts with `ptrace_scope` 1 refuse attaching to a non-descendant process,
  and macOS native debugging requires debugger entitlements); when the OS
  refuses the adapter, the session ends cleanly as `start-failed` /
  `adapter-refused`.

## Debugger panel rules

Sub-slice 8c settled these details, taking the more restrictive option where
the addendum left a choice open.

- **Where it lives.** Run and debug is a Code dock tool drawn on the side
  panel's own ground, like the other tools, never a white sheet. It reads the
  thread and checkout the dock follows and calls the five local-window
  routes through `@octant/client-runtime/code-debug-client`; it decides no
  refusal itself. The listing names the thread's running session, so a
  session this window did not start (the thread's agent's, or another
  window's) is shown, and can be stopped, when the panel opens or is
  refreshed; the panel does not poll for one. An answer of `403`, which the remote gate and the routes
  give a device session the host's own person did not pair, shows that
  debugging stays on this computer and offers nothing to start or confirm.
  With no adapter switched on, the panel says **No debugger switched on**, says
  in one plain line what one is for, and offers **Open Editor & terminal**, which
  opens Debug adapters there, beside **Check again**, each a button: a link in
  the sentence hid the second step, and naming the settings page in the sentence
  and on the button said it twice.
- **What it draws.** The panel is a tool that is read
  ([DESIGN.md](../../DESIGN.md)). With nothing running its parts are the
  configurations, each with **Start**, the running processes a person can
  attach to (only while an adapter that is switched on can attach, 2026-12-29),
  what a launch file proposes, and the breakpoints. A session's head is the configuration's name over what the program does now, "Paused at
  total.ts, line 14" in the warning ink while it waits on the person. The
  controls stand in one bar under it, continue, pause and the three steps
  first and **Stop** apart at the end in the danger ink, each with its name in
  its tooltip. Then the variables, the call stack, the breakpoints and the
  debug console, in the order a person asks for them at a stop.
- **Breakpoints.** A line breakpoint is set from the editor's glyph gutter
  or with F9 on the cursor's line, so the pointer is never the only way.
  They are shared by the editor and panel and saved as configuration only.
  Reload or host restart never starts or attaches a debug session. Restored
  entries begin unresolved until ordinary authorized reads confirm the current
  Project, checkout, file ID, device/inode and digest. The content client verifies
  length and SHA-256 for the host's immutable content reference; a metadata
  digest by itself is not proof of returned bytes. Reads are bounded to selected
  files, four at once, 5 MiB each and an absolute 15-second validation deadline.
  Missing, unreadable, changed, dirty or out-of-range locations remain listed and
  are not sent to the adapter; line numbers are never silently moved or clamped.
  A fresh clean read allows explicit **Use current locations** to accept a changed
  file. The person's unsaved draft, including a draft retained across pane
  remounts, blocks acceptance until saved or discarded; an unrelated clean
  reader cannot clear it. A toggle past 256 lines in a file or 64 files takes
  none and says which bound it reached. The list can remove a location without
  opening its file. Start rechecks every selected file and refuses to start while
  any remains unresolved. While a session runs, only verified lines are sent by
  `set-breakpoints`; invalidation clears that file's active lines.
  The canonical origin identifies an endpoint, not physical-host continuity:
  moving to another origin does not migrate settings, and reusing an origin for
  another host still requires the exact authorized file match. No new host ID or
  debug authority is introduced. Storage failures warn that changes may be held
  only in memory, and corrupt records are refused rather than silently replaced. The panel offers no conditions, exception filters,
  watches, or hover evaluation yet: the adapter's default exception filters
  apply, as the host sends them.
- **The current file.** A launch file's current-file variables are filled
  from the editor file the person last opened or focused for the thread,
  and the panel lists again when it changes.
- **Confirming.** A proposal or a written configuration opens the same card:
  the adapter with the package and version it came from (the host lists
  both, as Settings names the package), program, each argument, the
  working folder, each environment entry, whether it pauses at the first line, every field Octant does not
  use, and that the values are kept in the Project's record. A written
  configuration is checked against the contract's shape before the card;
  the host checks paths and everything else when it is confirmed. Where two
  effective adapters share a name, the list and the adapter picker name each
  one's package and version too, and its id when even those match.
- **One session per thread.** While a session runs, the panel shows it in
  place of the configuration list, so a person stops it before starting
  another. A `busy` answer for a session the panel does not hold (another
  window's, or one from before a reload) says so and offers nothing: no
  route names a thread's running session, so the panel cannot stop it.
- **Reading a session.** The panel asks for the state every 400 ms while
  the program runs and every second while it is paused, one request at a
  time. At each new revision while paused it reads the stack, the top
  frame's scopes, and the first scope that is not marked expensive; an
  expensive scope is read when opened, and nested values open on demand to a
  depth of eight. What it read is dropped when the program runs again or
  the session ends; the console keeps its last 1,000 lines in the
  renderer's memory for the session only. A notice that the host could not
  be reached clears at the host's next answer, so a recovered poll leaves
  no stale warning.
- **The stopped place.** At each stop the top frame's checkout file opens
  through the ordinary file-open path at its line, and the editor marks the
  line until the program runs, the session ends, or the Run and debug tool
  closes. With the tool closed nothing polls the session, so a kept mark
  could name a line the program has left; the session keeps running, and
  reopening the tool reads the stop and marks it again. A frame outside the
  checkout opens nothing; an `adapter-source` frame's text is fetched by
  reference and shown read-only in the panel.
- **Evaluate.** The console sends what the person typed as `repl` in the
  selected frame; the adapter's error answer is a console line.

## Child processes

**Status: accepted on 2026-10-28 as decision DB9; built.** An adapter that
declares nothing keeps the [Protocol](#protocol) rule: its child announcement
is dropped, and the child runs undebugged.

The outcome: a program that starts another program (Python's `subprocess` or
`multiprocessing`, a test runner's workers) stops at the person's breakpoints
in the child too, and the panel lists each child under the session.

**Why the accepted rules do not cover it.** Measured in 8b with debugpy
1.8.22, debugpy announces a child with its `debugpyAttach` event. The event's
body is the configuration for a second DAP connection: an `attach` request
naming the child, and a `connect` host and port where the adapter listens for
that connection. Answering it needs three things the addendum refuses: the host
opening a connection to a listener the adapter holds (DB4 rejects an adapter
reached over TCP), the `attach` request (DB4), and on macOS loopback ports
beyond the session's one debug port (DB6). DB4 left this open: a later slice
may add `attach` to a process the session itself started, with its own
decision.

The rule:

- **Declared, not assumed.** An adapter that debugs children declares
  `childSessions: 1` (default `0`) in `debugAdapter` and names how it
  announces a child: the standard DAP `startDebugging` request, or one event
  name of its own (`debugpyAttach` for debugpy). Raising `childSessions` or
  changing the announcement is a capability expansion: quarantine, trust, and
  switches cleared. The review card says the adapter also debugs the child
  processes of the program it starts. An adapter that declares nothing keeps
  today's behaviour.
- **Discovery is the announcement, on the session's own connection.** The
  host never scans processes, reads another process's state, or attaches by
  process id. An announcement counts only while its parent session runs and
  is not ending. A session holds at most 8 children at once and 32 over its
  life; past either bound the announcement is dropped and the panel says a
  child ran undebugged.
- **The host chooses the port.** A session whose adapter declares children
  gets one host-chosen child port, set by the host as
  `OCTANT_DEBUG_CHILD_PORT` in the capsule's environment after the person's
  entries, as `HOME` and `TMPDIR` are. The adapter's package makes its child
  listener use that port. An announcement whose host is not loopback, or whose
  port is not the session's child port, is refused, and the host connects
  nowhere. Reason: under Full access on Linux the capsule shares the host's
  network, so a port the adapter named could be any local service, Octant's
  own listener included.
- **Reaching the child port.** On Linux under `proxied`, the capsule's private
  namespace hides its loopback from the host, so a relay started inside the
  capsule beside the egress forwarder listens on a Unix socket in the
  session's state folder and connects only to the child port inside the
  namespace. The program can write that folder, so the host never connects
  by its path: the forwarder starts the adapter only after the host's first
  connection, and before it the host refuses anything but a socket at that
  path and hard links the socket into a folder beside the state folder that
  no capsule can see. Every child connection uses that link. Reason: a review
  on 2026-10-28 reproduced a program swapping the socket for a link
  to a socket outside the capsule, which a host connecting by path follows.
  On Linux under Full access the
  host connects to the child port on loopback. On macOS the profile allows
  binding, inbound, and outbound on `localhost:<child port>`, as DB6 allows
  the debug port.
- **The child reaching the adapter.** Before it is announced, a debugpy child
  connects back to the adapter on a second listener. On Linux that connection
  stays inside the capsule's namespace, or on the open loopback under Full
  access. On macOS Seatbelt denies it unless that listener also uses a
  host-chosen port, so an adapter that declares children gets a second one,
  `OCTANT_DEBUG_CHILD_SERVER_PORT`, on the same terms. The host sets both
  ports on every platform, so one package serves both. _Measured on
  2026-10-28_ with debugpy 1.8.22 on CPython 3.14 on macOS: no supported flag
  or `launch` field pins either listener (the stdio adapter refuses `--port`,
  and its listener for the program's processes takes a free port). The Mac
  Python preset's wrapper around `debugpy.common.sockets.serve`
  binds the `Client` listener to `OCTANT_DEBUG_CHILD_PORT` and the `Server`
  listener to `OCTANT_DEBUG_CHILD_SERVER_PORT`. With it, the announcement
  named the child port, and under `sandbox-exec` with loopback denied except
  the session's ports, a child stopped at its breakpoint; with the child
  server port left closed the child never connected back. So children are
  not refused on macOS. The parent also opens a `Launcher` listener, which
  the preset binds to the declared debug port (see DB6). A process test on 2026-10-29 measured the
  parent session stopping at its breakpoint under Seatbelt.
- **What the host sends on a child connection.** The closed list is
  unchanged, except that `attach` takes the place of `launch`, sent once. Its
  body is the announced configuration, bounded at 8 KiB, with `connect`
  removed; the host adds nothing. The `attach` reaches the same adapter in the
  same capsule, so it reaches only processes the capsule already reaches: on
  Linux the PID namespace hides every other process, and on macOS Seatbelt
  grants no task port. A parent session still refuses `attach`.
- **Approval.** The configuration's approval covers the children of the
  program it starts, with no prompt per child. Reason: the child is code the
  confirmed program chose to run, in the same capsule and network, and it can
  already run undebugged. A child session is not a Start: it counts toward
  neither the per-thread nor the per-host session limit.
- **Same confinement.** A child runs in its parent's capsule, with the same
  filesystem, environment, network level, egress proxy and rules, and
  receipt. The host launches nothing for a child; the Linux relay is one per
  session.
- **Ending.** A child session ends when its process exits, when the adapter
  closes the child connection, or when the person stops that child, with
  `disconnect` and `terminateDebuggee: true`. An announcement the host drops
  is not answered further: an adapter whose child waits for its debugger
  (debugpy's does) leaves that child waiting until the session ends. Every end of the parent ends its
  children first; a child's end never ends the parent. The parent's
  `checkout.debug-session-ended@1` record adds how many children were attached,
  as a count only.
- **Authority and data.** As the parent: a local window or a device the host's own person paired (DB7), and no agent (DB8 is not built yet), and nothing from a child
  journaled or exported. The panel
  lists children under the session; the window's breakpoints apply to the
  parent and every child.

**Decision DB9: debug a program's children under the rule above.** Accepted
by the maintainer on 2026-10-28. The host may open a connection into a running
session's capsule, only to the session's own child port (the Linux relay and
the macOS child listener); `attach` may be sent, only on a child connection;
and macOS gets up to two more host-chosen loopback ports per session.
Rejected alternatives:

1. Leave children undebugged, as before. Nothing new is granted, a debugpy
   package keeps `subProcess: false`, and a program that does its work in a
   child cannot be debugged in Octant.
2. The rule above on Linux only, with children refused on macOS until 8d has
   measured the one debug port's Seatbelt rules. Grants no new loopback on
   macOS now.
3. The rule above with a prompt at each child. It repeats the confirmation's
   act, a worker pool would prompt many times, and repeated prompts train
   people to accept them unread.
4. The standard `startDebugging` request only, never an adapter's own event.
   Provider-neutral, but it does nothing for debugpy, the one adapter
   measured.

| Threat                                               | Mitigation                                                                                                                          | Residual                                                                                                                               |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| The adapter points the host at another local service | The host connects only to the session's own host-chosen child port; any other host or port is refused before a connection is opened | None                                                                                                                                   |
| `attach` reaches a process outside the session       | Sent only on a child connection to the same adapter in the same capsule; Linux PID namespace; no task port on macOS                 | As for the parent: same-user processes on macOS stay visible to the capsule's broad read                                               |
| A child escapes the parent's confinement or network  | The child runs in the parent's capsule; the host launches nothing for it                                                            | None beyond the parent's                                                                                                               |
| Another local process drives a child port on macOS   | Host-chosen ports, held only while the session runs                                                                                 | A same-user process can connect to them during the session, as to the debug port                                                       |
| A program floods the host with children              | At most 8 at once and 32 per session; the rest run undebugged                                                                       | None                                                                                                                                   |
| The program swaps the relay socket for a link out    | The host links the forwarder's socket before the adapter runs, where no capsule sees it, and connects only through that link        | None                                                                                                                                   |
| A child outlives its session                         | Every end of the parent ends its children, then the capsule's group as today                                                        | As for the parent: on macOS a `posix_spawn` child with its own session ([Repository tooling](language-services.md#repository-tooling)) |

_Verify:_ a fixture adapter that announces a child by event and
by `startDebugging`, under Bubblewrap in an approval-gated thread: the child
stops at a breakpoint and answers its stack; an announcement naming another
port is refused and nothing connects; an announcement after the parent ended,
past the bounds, or from an adapter that declared nothing is dropped; a
parent's Stop ends its children; the child cannot write outside the checkout
and its connection to a host no rule allows is refused by the session's
proxy. Then real debugpy under Bubblewrap, and on a Mac with 8d.

_State:_ built. With the fixture adapter (`codeDebugServiceProcess.test.ts`):
a child announced by the declared event and one announced by `startDebugging`
attach, stop at the window's breakpoint, and answer their stack; the host's
`attach` carries the announced configuration without `connect`; stopping a
child leaves the session running, and the ended child reads as no session; a
session's Stop ends its child first, and the end record counts it; an
announcement naming another port or a host off loopback is refused and
nothing connects; ten at once leave eight attached and two undebugged; forty
in turn attach thirty-two; an adapter that declared nothing, and an
announcement made while the session ends, are dropped; nothing of a child is
journaled. Under Seatbelt on macOS and under Bubblewrap on Linux, in an
approval-gated thread, the child runs in the session's capsule, stops at a
breakpoint, cannot write outside the checkout, and its `CONNECT` to
`example.com:443` is refused `403` by the session's proxy. Under
Bubblewrap, a program that swaps the relay socket for a link to a socket
outside the capsule reaches nothing: the child still attaches through the
host's own link. The connection
refuses `attach` on the session's own connection and `launch` on a child's
(`debugAdapterConnection.test.ts`); the review names the announcement, and
adding children or changing the announcement quarantines the update
(`extensionLifecycleService.test.ts`); the panel lists children under the
session, shows a selected child's stop, and goes back to the program when the
child is stopped (`RunDebugPanel.test.tsx`). Real debugpy 1.8.22 on CPython
3.14 ran through the session host on macOS under Seatbelt (approval-gated
thread, 2026-10-29): the program stopped at its breakpoint, a child it started
was announced and stopped at its breakpoint, variables were read, and the
session ended cleanly. That was a process test, not the packaged app. Still
to run: the Mac smoke with 8d.

## Verification

Automated suites verify the seam and start policy
(`debugSessionStartPolicy.test.ts`, `debugLaunchFileImport.test.ts`,
`extensions.test.ts`, `codeDebug.test.ts`, `extensionLifecycleService.test.ts`),
the confined DAP session host and child-process relay under Bubblewrap and
macOS Seatbelt CI (`codeDebugServiceProcess.test.ts`,
`debugAdapterConnection.test.ts`, `checkoutThreadRoutes.test.ts`,
`diagnosticsExportService.test.ts`), and the Run and debug panel and editor
gutter breakpoints (`RunDebugPanel.test.tsx`, `MonacoEditorPane.test.tsx`,
`codeDebugClient.test.ts`). Real `debugpy` 1.8.22 verified breakpoints, stack,
locals, `evaluate`, step, continue, exit, and child-process attachment under
both Linux Bubblewrap and macOS Seatbelt process tests.

Remaining maintainer gate (macOS confined-program smoke on Apple Silicon):
under Seatbelt, confirm a session's adapter and program are refused writes
outside the checkout and session state, connections outside thread rules, and
loopback ports other than the session's own; confirm the session's own debug
port works and quitting the host ends the session's process group.
