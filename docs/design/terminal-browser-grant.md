# Terminal Browser grant

This topic specification owns how a provider CLI that a person types into a checkout
thread's terminal can drive that thread's Browser. Architecture owns the
boundary: the grant is one more transport for the Browser family, with no new
authority ([Architecture: app-managed tool transport](provider-runtimes.md#managed-runtime-tool-transport)
and [Architecture: security and authority](../architecture.md#security-and-authority)).

**Delivery state.** Built: the grant, its loopback endpoint, its lifecycle, and
its refusals; the `octant mcp` command that a CLI is pointed at; the launcher the
macOS app puts on a granted terminal's `PATH`; the switch in a local window, the
approval card that names the terminal, and the user guide
([terminal Browser guide](https://github.com/Ogard-Labs/octant-site/blob/main/docs/advanced/terminal-browser.md)). The Linux desktop package ships no
launcher, so there the command comes from a headless install.

## The problem

A CLI the person starts by hand in a thread terminal is not started by Octant, so
it receives none of Octant's tools, the thread's Browser included. The grant lends
it exactly that one tool family, as that thread, and nothing wider.

## Current behavior

- **Off by default, switched on per terminal.** A thread terminal starts with a
  grant only when the start command says `browserGrant: "on"`. Only the person
  can ask, at a local window or a Full person-paired device (maintainer decision,
  2026-11-12; server policy admits a local window or Full person-paired device,
  journaling the device as actor, and refuses restricted, read-only,
  unproved, and agent-grant sessions): any other caller (a routine, an agent) is refused `not-local-window` and
  **no terminal is started**, so a shell never
  looks as if it has what it lacks. A running shell cannot be given the variables,
  so the grant applies to a terminal session started with it on.
- **Checkout threads only.** The thread must be an active checkout thread this window can
  open under the rule a checkout thread already uses (`not-a-code-thread` covers an unknown id
  and a folder or text thread alike; `thread-not-active` an archived or completed
  one; `window-cannot-open-thread` a window that does not hold the Project). The
  grant is built for checkout terminals only; a folder thread is refused even though it has a shell. The thread-less Project terminal has no way to ask: its command
  schema refuses the field and its launch carries no credentials.
- **Browser only.** The endpoint serves the Browser tool and its `help` operation,
  built by the same factory a managed turn uses, for this thread. It offers no
  Computer, terminal, Apple, Android, planner, or any other family. A host that
  lends no Browser, or a thread whose tool constraints exclude it, is refused
  `browser-unavailable` when the grant is asked for; a constraint that changes
  later makes each call answer `tool-unavailable`.
- **Two variables, nothing else.** The terminal starts with
  `OCTANT_BROWSER_MCP_URL` (the loopback address of this terminal's own
  endpoint, whose path is unguessable) and `OCTANT_BROWSER_MCP_TOKEN` (the
  matching bearer token). They enter through the terminal's existing brokered
  credential path, one named variable each, so the inherited-environment
  allowlist is unchanged for every other terminal and the terminal's transcript
  redacts both values if the shell prints them. Octant never writes a provider's
  MCP or hook configuration, and the CLI never receives the desktop bridge secret,
  which is owner authority.
- **The endpoint** is the session-scoped, loopback-only HTTP MCP endpoint ACP
  runtimes already use (`127.0.0.1` only, a random path, a matching bearer token,
  a `Host` check, no browser `Origin`), one per grant. It is reused rather than
  copied, because it serves a second caller without any change to a published
  seam. Its ACP-specific attestation promise is unused here.
- **Calls run as the thread.** Each call re-reads the thread, then builds the
  Browser tool set for that thread and the window that switched the grant on. So
  the per-action Browser policy, the origin allowlist, the credential-field
  protection, authority staleness, and Plan refusal are the existing code paths,
  not copies. The first effect on an origin asks the person through the host's
  Browser approval service, bound to that window and thread; an origin the person
  chose to always allow is not asked again. A context a managed turn approved is
  asked about again, because the grant keeps its own approval bindings. A
  Private page needs no site approval at any level and may navigate across
  origins, for the grant as for a managed turn, so these asks are a profile
  page's only (maintainer decision, 2026-11-17; built). A grant's call does
  not take a page back from the person's Take over; it waits for Hand back. A page
  read marks the thread `thread.external-content-ingested@1`, because the Browser
  service records that on every observation whoever asked. In Plan a call may
  read the page already open and nothing else
  ([Browser for agents: Plan access](browser-agent-tool.md#plan-access)). An
  approval answered after the thread moved into Plan is treated as cancelled;
  one asked in Plan, which can only be for a read, is the person's answer.
- **Stored profiles need a separate permission.** The transport switch lends
  only the existing Private-page workflow. A local person may separately review
  one running terminal grant, task/model/authority, profile, exact HTTPS origins
  and bounded expiry in Settings › Browser › Browser session permissions.
  That grant opens an independent native context, not the managed turn's profile
  page. It ends with this terminal session, including switch-off, task/window
  revocation and host stop; a replacement terminal inherits nothing. Changed
  model, binding, posture or tool constraints invalidates it. A stale read
  refuses instead of falling back to Private. An explicit navigate selecting
  Private closes the profile context and returns to the existing private route.
  Cleanup transitions admit no concurrent replacement context. The stored-profile
  grant authorizes no transfers, scripts, sign-in or credential fill, and never
  changes the terminal process's ambient authority. The shared
  [delegated-session rules](browser-profiles.md#delegated-sessions) own review,
  expiry and native-owner requirements.
- **No captures.** A screenshot through the endpoint is not kept as a thread
  Browser capture: no journal actor describes a hand-typed CLI, so `capturedBy`
  is never named and the service keeps nothing ([Browser captures](browser-captures.md)).
- **Fail closed.** A revoked, ended, or unknown grant answers every call
  `unauthorized`, and the endpoint stops listening. A call that finds the grant
  over (a lifecycle notice was missed) is answered `unauthorized` first, then the
  listener closes after a short grace so the answer is delivered. No call throws
  into its caller; an unexpected failure is `tool-unavailable`.

## The `octant mcp` command

`octant mcp` is a stdio MCP server inside the existing `octant` command, and
nothing more than a pipe to the grant's endpoint. A provider CLI that the person
typed into the terminal is pointed at it (`octant mcp` as the CLI's stdio MCP
server) and so reaches the thread's Browser tool. The command holds no policy:
which tools exist, approvals, Plan, and revocation are the host's, and the
command never reads, remembers, or filters a tool result except to notice that
the grant is over.

- **Inputs.** Only `OCTANT_BROWSER_MCP_URL` and `OCTANT_BROWSER_MCP_TOKEN` from
  its own environment. It never opens a data directory, reads the desktop bridge
  secret, looks for a host, or reads or writes a provider's configuration. It
  writes nothing to disk. It takes no arguments beyond `--help`.
- **Framing.** The calling CLI speaks one JSON-RPC message per line on stdin and
  stdout. Each message is sent to the endpoint as one HTTP POST carrying the
  bearer token, the session id and protocol version the endpoint chose in its
  `initialize` answer, and no `Origin`; the `Host` header is the loopback address
  and port. The endpoint's answer, a JSON body or a stream of events, is written
  back one message per line as it arrives, so progress notices pass through.
  Calls run side by side, so a cancellation can overtake a call that is waiting
  on a person's approval; only `initialize` holds later messages until it is
  answered. When the caller closes its input the command lets the calls it made
  finish, releases the endpoint's session (the endpoint serves a few sessions at
  once), and exits `0`. It opens no stream for notices the host starts, because
  the Browser endpoint sends none.
- **Loopback only.** The address must be `http://127.0.0.1:<port>/<path>`: no
  other host (a name that resolves to loopback included), scheme, credential,
  missing port, or bare `/`. The variables are settable by anything in a shell,
  so anything else is treated as having no grant, and the token is never sent. The
  command connects with Node's HTTP client directly: no proxy, no redirect
  following.
- **Fail closed without a grant.** With either variable missing or empty, or an
  address that is refused above, the command makes no host call at all. It still
  answers the handshake so the calling CLI neither hangs nor crashes, lists no
  tools, answers a tool call as an error, and says why in the place MCP gives for
  it (the `instructions` of the `initialize` answer) and once on stderr: this
  terminal has no Browser grant; it is switched on for one thread terminal at a
  time from the Octant window. It exits `1` when the caller closes its input.
- **The grant ends.** When the host answers a call `unauthorized` (the endpoint
  does so for a revoked or unknown grant, an ended terminal, an archived or
  completed thread, and a window that lost the Project), the answer reaches the
  calling CLI unchanged, any other call it was still waiting on is answered the
  same way, one line goes to stderr, and the command exits `1` without retrying.
  The calling CLI therefore sees a refused `unauthorized` and a server that has
  gone, not a hang. Every `unauthorized` ends the command, including the one a
  window that lost its Project gets while the grant itself is still alive: the
  command cannot tell the two apart and does not guess, so that case also needs
  the CLI started again.
- **A host that does not answer is the same.** The grant lives only in host
  memory, and the endpoint stops listening the moment it ends, so a refused
  connection, a connection cut mid-call, or an HTTP 401, 403, or 404 means the
  grant is over. The pending call is answered refused `unauthorized` (a JSON-RPC
  error with that text for anything but a tool call), one line goes to stderr
  that names neither the address nor the cause, and the command exits `1`. Waiting
  for a host that may come back would only keep a CLI believing it still has a
  Browser. Any other failure of one request (a malformed reply, a 5xx, a full
  session table) answers that request alone with a JSON-RPC internal error and
  the session continues.
- **Nothing secret is printed.** No message, error, or help text names the token,
  the address, or its path. A line on stdin that is not a message is answered
  with a JSON-RPC parse error and does not reach the host. stdout carries
  protocol frames only; everything a person should read goes to stderr.

## The launcher in the desktop app

The packaged macOS app carries its own `octant`, so a person who installed only
the app can point a CLI at `octant mcp`.

- **What ships.** Stable's `Contents/Resources/terminal-launcher/` holds only
  `octant`, a `/bin/sh` launcher, and `octant.mjs`, the standalone scoped CLI
  bundle including its dependencies. The outer app's resource signature seals
  both files. It runs `octant mcp` and help, and refuses other commands. The full
  command's other verbs reach the data directory and desktop bridge secret, so
  they are not lent to a terminal.
- **The runtime.** The script starts the separate `Octant Runtime.app` in Node
  mode with the fixed neighboring `octant.mjs` entry. It finds both relative to
  itself so moving or translocating the app preserves the command. It never
  imports the trusted GUI entry and cannot be admitted as a desktop peer. The
  sealed GUI role aborts under the real checkout profile during GUI registration;
  using the Node command preserves the profile without new Mach permissions.
  Nightly's existing fixed app role is a development foundation, not proof of
  confined-terminal parity. See the owning
  [fixed-entry rules](nightly-app.md#fixed-packaged-entry).

- **Only a granted terminal gets it.** The desktop tells its packaged host where
  the folder is; a development run and a headless host are given none. When the
  host mints a grant it adds, for that terminal session only, the folder first
  on `PATH` (the person's own rc files run after and can still put another
  `octant` ahead of it) and read-only grants to the terminal's
  confinement: the launcher folder, the nested Node runtime's executable,
  and that runtime's `Contents/Frameworks`.
  The host's actual nested worker path determines the primary app; the
  supplied launcher cannot nominate another bundle. All these paths sit inside the
  app bundle and hold nothing private, and nothing becomes writable. Under
  `/Applications` the profile could read them already; the grant is what lets a
  terminal start the launcher from an app in the home folder or one macOS
  translocated beneath `/private`. A terminal without a grant gets neither
  `PATH` entry nor read grant, so `octant` is not found there; that is the
  fail-closed answer, and a CLI reports its `octant` server as not started.
- **A folder path that cannot be a `PATH` entry** (one holding `:`) gives no
  launcher rather than a broken `PATH`.

## The window

- **The switch.** A checkout thread terminal's actions menu (the floating button
  and the right-click menu) offers **Let this terminal use the Browser…** when
  the terminal belongs to a checkout thread this window can restart and the thread
  is not in Plan. A running shell cannot be given the variables, so a confirmation
  says first that the terminal restarts and anything running in it stops, and
  that the CLI reaches the Browser through `octant mcp` (the macOS app adds
  `octant` to the terminal's `PATH`; a headless install's own works too).
  Confirming stops the shell and starts
  the same terminal with `browserGrant: "on"`. A refusal shows the host's reason
  and the terminal stays stopped, so a shell never looks as if it has what it
  lacks; the menu's **Restart terminal** goes on without it. The Zen terminal
  card, which cannot restart its shell, shows the state and **Switch off** but
  offers no switch-on.
- **State comes from the host.** The window shows **Browser on** only when the
  host's latest answer about that running shell carries a live grant: the start
  that minted it, or an attach. An attach to a running terminal reports the
  terminal's live grant for that thread, so a reload, a second window, or a
  return from another thread reads the grant as it is; a shell that stopped took
  its grant with it. The on notice carries **Switch off** and says that a
  Project change in this window means starting the CLI again.
- **Switch off** sends `revoke-terminal-browser-grant` and leaves the shell
  running. The notice that follows says a CLI that used the Browser stops at its
  next call and has to be started again after the Browser is switched back on.
- **A Full person-paired browser.** In a paired browser acting as the host's
  own person (Full, not read-only), a checkout thread's **Terminal** tool mounts
  the same terminal pane with **Let this terminal use the Browser…** and
  **Switch off**, backed by the host's live grant state and journaled under the
  device actor. Restricted, read-only, unproved, and agent-grant sessions
  are offered no Terminal tool and are refused both `start-terminal` with
  `browserGrant: "on"` (`not-local-window`, before any terminal starts) and
  `revoke-terminal-browser-grant` (`403`).
- **The approval card.** The checkout thread lists the host's Browser approvals
  for that thread (mode `code`) and shows the first as a Permission card in the
  stack above its composer, labelled **Browser request from a terminal**: it
  asks whether to let the terminal open the origin in the Browser, and says a
  program in a terminal of the named thread asked, not the thread's agent. In checkout threads only a terminal grant asks through the host's Browser approval
  service, because a managed checkout turn asks through its own operation approval,
  so every checkout entry there came from a terminal. If that ever changes, the
  approval view must carry who asked before this card may keep its wording. The
  card answers, in a dialog's order, **Deny** with an edge, **Always allow**
  quiet (the host's remembered origin, the same one a folder thread offers), and **Approve
  once** last in the ink; an answer the host no longer accepts is reported as an
  ended request, never as a silent no-op.

## Lifecycle

A grant is bound to one host run, one thread, one terminal session, and one
window. It lives only in host memory; a restarted host mints nothing by itself.
It ends when:

| Reason                 | Cause                                                                                                                                                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `switched-off`         | The person switches it off (`revoke-terminal-browser-grant`), any window that can open the thread, in any posture and whether or not the thread's checkout is still available, since it only narrows authority |
| `terminal-closed`      | The terminal stops, exits, or is replaced; also found by any call that sees the shell not running                                                                                                              |
| `terminal-not-started` | The terminal's launch failed, or returned a shell that had already exited, after the grant was minted; the start result reports the grant revoked, never granted                                               |
| `thread-completed`     | The thread is completed                                                                                                                                                                                        |
| `thread-archived`      | The thread is archived                                                                                                                                                                                         |
| `thread-deleted`       | The thread is purged                                                                                                                                                                                           |
| `window-revoked`       | The window that switched it on loses host authority                                                                                                                                                            |
| `host-stopped`         | The host shuts down cleanly                                                                                                                                                                                    |

## Persistence

Issue and end are journaled on a `terminal-browser-grant` aggregate
(`checkout.terminal-browser-grant-issued@1`, `checkout.terminal-browser-grant-revoked@1`):
ids, thread, terminal, window, time, and reason. Issue and a person's switch-off
are the `local-user` actor; every other end is the host's `system` actor. The
token and the endpoint address are never journaled, logged, or returned in a
response; the only copy leaves the host in the terminal's environment. Every
payload names `threadId`, so a thread purge erases a grant's records with the
rest of the thread.

## Constraints and known gaps

- The confined terminal must be able to reach `127.0.0.1` for a CLI to use the
  endpoint. On macOS the thread terminal's Seatbelt profile allows network
  (`networkEgress` is `allow` for every terminal launch), and a shell started
  under it reached a loopback listener and the pipe completed an `initialize`
  through it (checked on macOS 27 with the real terminal port, 2026-10-13). On
  Linux, read but not run: the same launch passes `--unshare-all --share-net` to
  `bwrap`, so the terminal shares the host's network namespace and `127.0.0.1` is
  the host's loopback, which the endpoint listens on. A launch with
  `networkEgress` `none` would unshare the network and could not reach the
  endpoint; the terminal never uses it. Confinement is unchanged here.
- On Linux the desktop package ships no launcher. Electron there loads its
  libraries from the install folder beside the executable, so a read grant for
  it would be the whole install; that and a run under `bwrap` are unmeasured.
- A call is bound to the window that switched the grant on. If that window's
  Project changes, calls answer `unauthorized` until it returns.

## Verification

`apps/server/src/checkout/terminalBrowserGrantService.test.ts` covers the grant, the
endpoint, the hostile requests (wrong token, wrong path, foreign `Host`, browser
`Origin`, after switch-off, after the terminal closed, after the thread was
archived or completed, another thread's context, Plan), and that the token and
address stay out of the journal, logs, and responses. Its last suite drives the
real `octant mcp` module against a real grant: handshake, the Browser tool
listed, an approved call, and a call refused `unauthorized` after switch-off and
after the thread was archived.
`packages/cli/src/mcpCommand.test.ts` covers the command against a stand-in
loopback endpoint: no grant (missing, empty, and every refused address, with no
host call), relaying with the bearer token and session, the `unauthorized`,
unreachable, and unexpected-failure endings, and that neither the token nor the
address reaches stdout or stderr.
`scripts/package-desktop.test.ts` covers the launcher's mode and that a moved
app runs its fixed scoped terminal script through the separate runtime; `packages/cli/src/terminalLauncher.test.ts`
that the shipped `octant` runs `octant mcp` and nothing else;
`apps/server/src/checkout/terminalService.test.ts`,
`apps/server/src/checkout/terminalProcessPort.test.ts`, and
`apps/server/src/serverConfig.test.ts` that only a launch carrying the launcher
gets the `PATH` entry and the read-only grants, and which grants those are.
Native validation must exercise the current scoped command under the real checkout
terminal profile, including read-only launcher, nested worker executable and
Frameworks access derived from the actual host runtime path. A mismatched
launcher cannot nominate another app. The earlier primary-app Node-mode launcher result does not
establish this separate-runtime path. A terminal with a Browser grant must list
its granted tools; one without a grant gets no launcher.
`apps/server/src/checkout/codeOperationService.test.ts` covers the start and switch-off
commands, the launcher given only to a granted terminal, and the live grant an attach reports, `apps/server/src/checkoutThreadRoutes.test.ts`
that a paired device's start with a grant reaches the host as an agent (which the
host refuses), and `apps/server/src/persistence/threadPurge.test.ts` the purge.
`apps/web/src/checkout/CodeTerminalPane.test.tsx` covers the switch (confirmation,
restart with the grant, the on state from the host's answer, switch-off without a
restart, a refusal, and no switch in Plan or on a terminal the window cannot
restart), and `apps/web/src/checkout/TerminalBrowserApprovalPrompt.test.tsx` the
approval card's wording and scope.

## Terminal Browser grant

- **Terminal Browser grant.** A person may start a checkout thread
  terminal with a Browser grant, so a provider CLI they type there can drive
  that thread's Browser and nothing else. It is off by default, asked for per
  terminal, and honored only from the person, at a local window or a paired
  device: a routine, an agent, or a restricted, read-only, or unproved
  device is refused and no terminal starts (maintainer decision, 2026-11-12;
  built for local windows and Full person-paired browsers, journaled under the
  calling actor). Only an active checkout thread has
  one; a folder thread has no thread terminal, and the Project terminal cannot ask. The host mints a
  grant bound to one host run, thread, terminal session, and window, holds it in
  memory only, and starts the terminal with two variables through its brokered
  credential path: the address of a loopback endpoint of that grant's own
  (unguessable path, bearer token, `Host` check) and the token. Calls run as the
  thread through the same Browser tool set a managed turn gets, so the per-action
  policy, origin approval, taint, and Plan refusal are unchanged, no screenshot is
  kept as a thread capture, and the desktop bridge secret is never involved.
  The grant ends when the terminal closes, the person switches it off, the
  thread is completed, archived, or purged, its window loses authority, or the
  host stops; a revoked or unknown grant answers every call `unauthorized`. Issue
  and end are journaled without the token or address. The window switches a
  terminal on with a restart the person confirms, shows the state the host
  reports, and shows the first effect on an origin as a request from the
  terminal, not from the thread's agent. The packaged macOS app ships an
  `octant` that runs only `octant mcp`, with the app's own executable in Node
  mode; a granted terminal, and no other, starts with its folder first on
  `PATH` and may read that folder and the app runtime it starts with, nothing
  more. Detail is in
  [Terminal Browser grant](#terminal-browser-grant).
