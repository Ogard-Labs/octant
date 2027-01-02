# Server Projects

This topic specification owns checkout and folder Projects bound to a folder on one
of the person's registered servers, reached over SSH. Architecture owns the boundary
([One thread and its bindings](../architecture.md#one-thread-and-its-bindings),
[Octant Shield: servers over SSH](shield.md#octant-shield-1), and the
[Current Release Boundary](../architecture.md#current-release-boundary)).

**Delivery state.** Built: the server Project catalog, its journal and replay,
the SSH connection, and the folder check at binding (`/api/server-projects`);
checkout threads there on the Octant Harness, or on Codex or Claude Code running on
the server, with file tools, commands, and Git
on the server at every level; thread terminals there; the Project terminal;
the Git tab and the dock's Review tool, whose Git runs on the server; the
Files panel and file editor, and the Tests panel, which read, write and run
on the server; a thread's own worktree on the server and its pull request
([Worktrees and pull requests](#worktrees-and-pull-requests)); and the checkout
sidebar, composer, and thread view that open them; and folder Projects there,
whose folder threads run on the Octant Harness with file tools and commands on
the server, with the folder sidebar, composer, and thread view that open them
([folder Projects](#work-projects)); routines that target a server Project,
chosen in Automation Center's editor or confirmed from a thread there and
run by this host's scheduler ([Routines](#routines)); person-operated
loopback dev-server previews ([Previews](#person-operated-dev-server-previews))
and raw TCP port forwards ([Port forwards](#person-operated-port-forwards));
and the seam, host lifecycle, host-key pinning, suspended refusal and
Settings screen for machines in the person's own Boat.dev account
([Machines in the person's cloud account](#machines-in-the-persons-cloud-account)).
Remaining items are under [Not built yet](#not-built-yet).

## Outcome

A person who keeps code on their own server binds a checkout Project to a folder
there. A checkout thread in that Project reads and edits files, runs commands, uses
Git, and opens terminals on the server, under the same guardrail levels,
approvals, and journal as a Project on this computer. Inference, approvals,
every authority check, and the journal stay on this host; only the thread's
hands are on the server.

A person can also run Claude Code or Codex itself on the server, signed in
there, with Octant's window on their own computer
([Providers running on the server](#providers-running-on-the-server)). And a
person who wants the server to be a full Octant computer adds it over SSH, without visiting it
([Linked computers, decision H26](hub-and-spokes.md#decisions)).

## Setup entry

Until something is paired, Settings › Computers & devices offers three explicit
journeys: control an Octant host, run a command on a registered server, or work
in a server folder. A link to the guide always shows it. Selecting
one shows execution/data locations, prerequisites and a read-only first task;
Continue opens the existing pairing, server registry or server-Project binding
controls. Continuing to local listener setup focuses its real form. A client
without local administration instead directs the person to Settings on the
Octant host; it offers no inert pairing continuation. Selection starts no
connection, command, key creation or listener.
Registration alone proves no connectivity. The folder journey uses the existing
SSH folder check and focuses its binding form; missing folders, SSH keys and
unverified host identities require correction through their existing owners.
The entry explains unsupported server-Project capabilities and uncertain-result
recovery without implying parity or retrying a command.

**Private network guides.** Below the journeys, searchable guides explain
Tailscale and Cloudflare private routing, each with a button that opens the
provider's own page in the person's browser. Sign-in and network enrollment
happen with the network provider, never in Octant. A guide only explains: it
grants no device or server access, starts no connection, and changes no
listener. A client without local administration names Settings on the host
for the listener step.

**Read-only checks.** Each server journey can check a registered alias and user
without binding a Project or starting a task. Only an authenticated local window
may call `/api/remote-setup-check`; paired clients, agents and routines cannot
borrow that authority. Strict input names only a registered server, an optional
absolute folder and the runtime choice. No script, credential or SSH setting is
accepted. At most four checks run concurrently, each with a twelve-second SSH
deadline, 2 KiB response bound and owned-process cleanup. Stop cancels the check;
changing the journey or inputs discards its result. Recheck is explicit and runs
only this fixed read-only probe, never an earlier uncertain command.

The probe uses the host's SSH agent for `ssh-agent` servers (or the credential
broker's scoped `IdentityAgent` socket for `octant-key` servers when the broker
is available) and uses the existing connection encoder
with `ControlMaster=no`, `ControlPath=none` and `ControlPersist=no`, so a cached
login cannot stand in for fresh identity/authentication. Strict host checking,
BatchMode and forwarding refusals remain in force. A fixed POSIX `sh` probe reads
`pwd -P`, optionally after `cd` to the folder argument. It writes nothing. A
changed registration invalidates even a successful response. Success proves this
connection and directory at check time, not future connectivity or task authority.

Unknown and changed/revoked identity, unavailable host, authentication refusal,
missing agent, unavailable directory, unsupported runtime and incomplete probe
have separate remedies. Bounded OpenSSH error text selects advisory copy only;
it is never returned, journaled, accepted as trust or used to edit known hosts.
The person verifies an unknown fingerprint through their own SSH connection;
changed identity requires independent administrator verification. A check never
creates a key: when no kept-key signer is wired on this host, `octant-key`
servers refuse with `kept-key-unsupported` and point to the existing key
controls; when the broker holds no key for the server, the check refuses
authentication without falling back to the person's SSH agent. Server-Project
runtime checks report Octant Harness support versus the native-provider refusal;
they do not claim a provider binary is installed or run a provider request.

Host control can reread the existing private-listener status without enabling or
restarting it. This reports only host readiness; pairing and a request from the
other device still establish actual device reachability. A missing host bridge,
older client/host or failed host request shows unavailable with the appropriate
host-window/network/awake-state remedy. Pending, reconnecting, connected for the
check, disconnected and stopped states remain distinct. Results are transient;
checks never change registry/configuration or journal state.

## Terms

- **Registered server.** A server in the person's Octant Shield registry
  (Settings › Computers & devices › Your servers): a host alias from their SSH config and a user
  ([Octant Shield](shield.md#octant-shield-1)).
- **Server Project.** A checkout Project whose folder is an absolute path on one
  registered server. It has no folder on this host.
- **Hands.** The file tools, shell, and terminals a thread acts through.

## Rules

### Binding

- Only a person, at a local window or a device the host's own person paired,
  binds, renames, or removes a server Project; an unproved or restricted
  device, a routine, and an agent are refused `needs-person` (maintainer
  decision, 2026-11-12; built under [Paired devices](#paired-devices)).
- A binding names a registered server and an absolute folder path. Before it
  is journaled, the host connects and resolves the folder on the server to its
  real path (`cd` then `pwd -P`); a folder that does not exist, is not a
  folder, or cannot be reached is refused, and nothing is journaled. The
  resolved path is the one stored.
- Server Projects live in their own catalog: the `server-projects` aggregate,
  with `server-projects.bound@1`, `server-projects.renamed@1`,
  `server-projects.actions-replaced@1`, and `server-projects.removed@1`, each
  journaled whole and journal first, and
  rebuilt at startup. They are never in the local Project catalog, so no
  service that reads a local Project's folder can be handed a server path.
  _Rationale:_ a Project binding's folder is read as a path on this host in
  well over a hundred places; a separate catalog keeps every one of them
  unable to reach a server Project, instead of auditing each for a path that
  is not local.
- A binding names its kind: checkout (the default, and the only kind a binding
  journaled before folder Projects names) or folder (`mode: "work"` on the bound
  Project). A checkout Project's record carries no mode at all, so it is exactly
  what an older build journaled and reads. A folder Project's record names its
  mode, so an older build cannot decode it and binds nothing for it rather
  than reading it as a checkout Project. A Project's mode never changes.
- **A bound server stays that host.** While a Project is bound to a server, the
  server's alias and user cannot change: the edit is refused with a message
  naming the Projects. Its profile and deploy commands stay editable, since they
  describe the same host. A bind whose server is pointed elsewhere during the
  folder check binds nothing. _Rationale:_ a Project's folder was checked on the
  host the alias named, so renaming it would send the next turn, Git command, or
  terminal to another host at the same path, with the folder unchecked there.
  Refusing is the narrower fix: a fresh check before every use would add a state
  every surface must honor, and removing the Project or registering a new server
  already says what the person means.
- A server Project whose server was removed from the registry stays in the
  catalog and refuses every connection (`server-not-registered`) until the
  person removes the Project or registers the server again.
- These event names are new. The retired names of the earlier SSH target
  build (`ssh-target.*`, `ssh-remote-*`, `provider-runtime-egress.*`) stay
  retired, and a thread left on a retired `remote-root` checkout still refuses
  every operation, because its Project is in neither catalog.

### Connection

- Octant connects with this host's own `ssh`, as the registered user, to the
  registered alias, so the person's SSH config, known hosts, and SSH agent
  decide how the server is reached and how the login is signed. A server
  registered with `octant-key` (including a cloud machine whose per-machine key
  Octant minted) signs in instead through a short-lived scoped `IdentityAgent`
  socket backed by the credential broker (`IdentitiesOnly=no`,
  `IdentityFile=none`), never writing a raw private key to disk or environment
  and never falling back to the person's SSH agent; when no kept-key signer is
  wired on the host, binding and setup checks fail closed with
  `kept-key-unsupported`.
- **Keys stay with the host.** Octant names no key file, reads no key, writes
  no SSH config, and forwards no agent to the server. Each connection runs
  with `BatchMode=yes` (no password or passphrase prompt),
  `StrictHostKeyChecking=yes` (an unknown or changed host key refuses; the
  person accepts a new server's key by running `ssh` to it once themselves,
  except for a cloud machine whose provider-reported key the host pinned:
  [Machines in the person's cloud account](#machines-in-the-persons-cloud-account)),
  `ForwardAgent=no`, `ForwardX11=no`, `ClearAllForwardings=yes`,
  `PermitLocalCommand=no`, a ten-second connect timeout, and keepalives that
  end a silent connection after about thirty seconds.
- **One shared connection per server.** Calls to one server and user (file
  tools, commands, folder checks, and Git) share one connection through an
  OpenSSH control socket, which stays open for sixty seconds after its last
  call. The socket lives in a folder under `/tmp` that only this host's user
  can open (`0700`), named by a digest of the server and user. Every Seatbelt
  profile Octant builds ends by denying a socket there and the folder's files,
  so a confined launch can neither open the socket nor move or link it out,
  network or not, and a
  Linux capsule has a `/tmp` of its own; a confined command's SSH config keeps
  `ControlMaster no`. A dropped shared connection fails the calls on it, and
  the next call logs in again. An interactive terminal keeps a connection of
  its own (`ControlMaster=no`). _Rationale:_ one login per call made every Git
  command a fresh login. The socket runs commands with no Shield decision, so
  a confined launch must not reach it; denying the folder's reads is not
  enough (measured on macOS 27, a launch with network reached a socket in a
  read-denied folder, and one that could write `/tmp` renamed the socket out
  and connected), so the profiles deny the socket and its folder. An unconfined
  process already runs as the person and can reach their SSH agent, so the
  socket gives it nothing new.
- **No login shell parses a call.** ssh hands its remote command to the
  person's login shell, so each call sends one fixed `sh -c` decoder and then
  the script and every argument encoded: single-quoted words of plain bytes and
  octal escapes that `sh` turns back with `printf %b`. A file path, grep pattern,
  branch name, or command never reaches the login shell as text it could read.
  A thread terminal's startup goes the same way, then `sh` replaces itself with
  the person's own shell. `sh`, `bash`, `dash`, `zsh`, `fish`, `tcsh`, and `csh`
  all work; a server needs a POSIX `sh`. An argument holding a NUL byte, and a
  call past about 120 KiB on the wire, are refused here and nothing runs.
  _Rationale:_ every shell quotes differently. Measured on fish 3.6, `\'` inside
  single quotes ended the word and ran what followed, before any level or
  approval saw it; on csh and tcsh a backtick ran and a newline was an error.
  A rule per shell would have to be right for every shell, including ones not
  yet tried, so no shell is given anything to interpret. Octal rather than
  base64 needs no program beyond `sh`'s own `printf`. A value is split into
  several words because csh refuses one past about 8 KiB.
- The script's own exit status 255 is reported as 254, so 255 always means
  ssh itself failed.
- **A stream to a long-running program.** A program that speaks over its
  standard streams for as long as it runs, such as a provider's app server,
  is started through the same
  shared connection, pinned host key, options and encoded `sh` call, with no
  terminal so bytes pass through unchanged. Its script ends by `exec`-ing the
  program, so the program reads standard input directly; stopping the stream
  closes standard input and ends the connection if it is still open two
  seconds later; output still unread when the stream has not closed by four
  seconds after the stop is discarded, so the stream's end never waits on a caller that stopped
  reading. As with a command, a mark goes out before the program
  starts, so a login shell's greeting never reaches the caller, and the call
  sets `StdinNull=no` so a person's ssh config cannot hand the program EOF.
  Because the program replaces the shell, its exit status is reported as it
  is: a stream's 255 may be the program's own or ssh's, and the status alone
  cannot tell them apart, even after the program has answered. Nothing is forwarded, and no secret goes in the command line,
  which the server's process list shows. Built; Codex's app-server and Claude
  Code run over it ([Providers running on the server](#providers-running-on-the-server)).
- **Fail closed.** When a call cannot reach the server (the connection drops,
  times out, is refused, or the host key does not match), that call is refused
  with `server-unreachable` and nothing runs anywhere else. There is no local
  fallback: a server Project has no folder on this host, and no code path
  resolves one for it.

### Threads

- A server Project's thread is an ordinary checkout thread on this host's journal.
  Its checkout is a `remote-root` checkout whose ids are digests of the
  Project, server, and folder under labels of their own, so it can never name a
  retired checkout, and every host-side Git, file, test, checkpoint, and
  worktree path keeps refusing it as it refuses every `remote-root` checkout.
  The Git, Files, and Tests panels reach it only through the server
  ([Panels](#panels)), and a thread's own worktree is made there
  ([Worktrees and pull requests](#worktrees-and-pull-requests)).
- **Octant Harness, or a provider on the server.** A thread there runs on the
  Octant Harness, whose inference stays on this host and whose hands are on
  the server, or in a checkout Project on a provider runtime that runs on the
  server itself ([Providers running on the server](#providers-running-on-the-server)).
  Every other runtime is refused before it launches, naming why: its own tools
  act on this host's files. Delegation, Browser, Computer, and forks are not
  offered there, since each acts on this host. The routine tools are offered,
  since they act only on this host's routine records ([Routines](#routines)).
- **Connectors on a server.** A thread there may use connectors reached over
  an address (hosted MCP servers): named with `@` or pinned to the Project,
  on the Octant Harness and on Claude Code or Codex running on the server
  (maintainer decision, 2026-12-14). The call runs from this computer, through
  the same supervised session, sign-in, approvals and Agent access as a
  thread on this computer; nothing of this host runs on the server and no
  secret goes there. The tool's answer goes to the runtime on the server, which
  may keep it in its own session history there. Connectors that run a program
  on this computer, skills, and other plugin parts stay refused: a named one
  refuses the turn, saying which kinds are refused and why, and a pinned one
  is skipped, as is one the thread was created with because the person marked
  it **Offer in every new thread** ([Connectors](connectors.md)): a mark never
  makes a server turn fail. The host decides, from the installed server entry (an address,
  not a command); the composer's `@` list only mirrors it, showing the others
  as unavailable. _Rationale:_ a hosted service is the same service from
  either machine, so the old reason, that it acts on this host, does not hold
  for it. A command connector's program and the files it reads are on this
  computer, not where the thread works, so offering it would claim a
  capability the thread does not have; the refusal holds the hard line that
  providers report capabilities honestly and fail closed
  ([Hard lines](../architecture.md#hard-lines)).
- **Providers running on the server.** A provider runtime that reports
  `serverPlacement: "supported"` runs a checkout turn on the server with no Octant
  installed there (maintainer decisions, 2026-11-19 and 2026-11-20). Built for
  Codex and Claude Code. OpenCode, Pi and the ACP agents report it
  unsupported, because their Octant tools reach this host's loopback, and
  they are not run on a server.
  - The runtime's program starts in the Project's folder on the server through
    the Project's connection as a stream to a long-running program (`codex
    app-server --listen stdio://` after `codex --version` there; for Claude Code,
    the Agent SDK's own launch of `claude` after `claude --version` there), and
    speaks its protocol over that stream. Octant's own tools travel inside that
    protocol (Claude Code's in-process MCP server, `canUseTool` and the SDK's
    hooks ride its stream-json control channel), so nothing on the server
    reaches this host. The provider SDK hands the runtime a placement
    (`ProviderServerPlacement`) that names only the program and its arguments;
    the host owns the connection, its pinned host key and its quoting, and no
    secret goes on the command line. Claude Code's launch passes on only the
    SDK's fixed switches (`env CLAUDE_CODE_ENTRYPOINT=… claude …`), none of
    this host's environment.
  - It uses the server login's own sign-in; no credential of this host goes
    there, including a Claude API-key or gateway account's key: on a server
    Claude Code signs in as that login. It keeps the thread's level, which maps
    to its own sandbox and approval policy as on this host; at Full access it
    runs on that server with no sandbox, as it would there on its own. Plan runs
    in the provider's own read-only plan mode; Claude Code's Plan there has no
    shell, since the sandbox that keeps Plan's commands read-only on this host
    cannot run there. Codex's Plan there is refused (see below).
  - At Guarded and Accept edits, Codex's own workspace sandbox on the server
    refuses the other providers' sign-ins there, as Octant refuses them on this
    host: before the program starts, the host reads the login's home (`$HOME`,
    `uname -s`, and `$CODEX_HOME`) on the server and resolves the secret
    guard's Provider sign-ins group for it (Claude's `~/.claude` credentials,
    other providers' auth files, after the person's Protected files choice),
    leaving out Codex's own entry (`~/.codex/auth.json`) and anything of this
    host. No other entry is ever dropped for lying under `CODEX_HOME`: when
    Codex's home (trailing slashes ignored) holds a denied path or lies inside
    one, Codex would have to reach a protected sign-in to run, so the launch
    is refused at the sandboxed levels, naming the overlap. Full
    access runs no sandbox there, so no list is read for it. Those paths go to
    Codex as `deny` entries in the thread's permissions profile. A Codex there
    older than the first release that takes a profile (0.169.0) is refused at
    those levels, naming the server and the release, rather than run with the
    sign-ins readable. A home that cannot be read (empty, relative, or one
    for which the group yields no path while the person has not removed it)
    refuses the launch; a trailing slash on `$HOME` is ignored.
    _Rationale:_ Codex's built-in workspace sandbox limits writes but has no
    deny field, so under the same login it could read another provider's
    sign-in. Full access carries no such list, as Full access is no sandbox.
    Plan refuses Codex on a server whenever the list is not empty, saying why
    and pointing to Guarded, and the composer's first notice for Codex on a
    server says Plan isn't available while those sign-ins are protected: Codex's built-in read-only sandbox has no deny
    field, and the only profile Octant has measured Codex taking extends
    `:workspace`, which can write the folder, so nothing read-only can carry
    the list.
  - Before a turn starts the program, the host runs the provider's own status
    command on the server as that login (`codex login status`, whose exit
    status answers; `claude auth status --json`, whose `loggedIn` answers) and
    keeps nothing else it prints. A login that is not signed in refuses the
    turn before anything starts, naming the server and telling the person to
    sign in there, for example in the Project terminal; an answer it cannot
    read refuses too, saying so, and an unreachable server keeps the
    unreachable refusal. A signed-in answer is held for five minutes per
    server and provider, so the command does not run before every turn; any
    other answer is never held, so signing in there counts at the next turn.
    A Codex app-server already running for the thread is reused without a
    new check.
  - Every program a placed runtime starts is recorded on the server, so one
    a dropped connection leaves running is stopped. Its start runs behind a
    shell that writes the shell's PID and start identity (on Linux the boot id
    and `/proc/<pid>/stat` field 22, elsewhere `ps -o lstart=`) to
    `~/.octant/server-runtimes/<host tag>.<run>.<sequence>` under umask 077,
    then `exec`s the program, which keeps both; a program that cannot be
    recorded does not start. The host tag is a digest of this host's id, the
    run names this run of the host, and the host keeps in memory, per server
    login, which of this run's programs it still holds open. When a stream
    ends without the program's own exit (the connection dropped, or the host
    ended a connection whose program ignored the end of its input), and at the
    next provider call to that login (a program a runtime starts or runs
    there; Files and Git calls do not sweep), the host runs a sweep there that takes every
    record of its tag from an earlier run and every record of this run whose
    stream has ended. A recorded PID that is alive, not a zombie, and still
    has its recorded start identity gets TERM, then KILL if it is still that
    process after five seconds; then the record is removed. A PID whose start
    identity differs belongs to another program and is left running, and a
    record of another host's tag, or of a program this host still holds open,
    is never touched. A sweep that cannot reach the server keeps every record
    for the next call. Only the recorded program itself is stopped: a child it
    started and left behind is not recorded.
  - Strict refuses it, naming why: Octant's own sandbox cannot run on a
    server, and Octant claims no sandbox there. A Claude Code thread that keeps
    Octant's sandbox at Full access, and Codex at Full access with its opt-in
    sandbox, are refused the same way rather than run unconfined.
  - Claude Code there reads nothing of this host's Claude account: not its
    environment or account folder, not its instruction files (Claude Code
    reads the server's own; where a setting source is off, such as a Project
    whose code is not trusted, Octant reads that source's `CLAUDE.md` and
    rules files on the server as text, skipping links and leaving imports as
    written, and trusts nothing by reading them), not its stored task list (the panel starts empty
    and follows the task tools), not its Git identity, sign-in check or egress
    proxy, and it gets no Artifact tool, since a publish snapshots a file on
    this host.
  - Claude Code resumes its own session on the server: before each turn the
    host asks the server whether the session's transcript is in the login's
    `${CLAUDE_CONFIG_DIR:-~/.claude}/projects/<folder>/`, where `<folder>` comes
    from the folder's canonical path there. A folder that does not open
    there leaves the session as it was, like a server that does not answer.
    A missing transcript ends the
    resume as a stale one, so the thread carries on with the text handoff a
    missing session gets on this host; a server that does not answer leaves
    the session as it was. A rewind sends the text handoff, as for any server
    thread: no session is copied on this host.
  - Its gate judges the server's paths by name: inside the Project means
    beneath its folder as written, since this host cannot resolve a link
    there; the secret guard's list (outside Strict, the provider sign-ins) is
    matched by name, and below Full access a search rooted outside the
    Project's folders is refused whole, since the server's folders cannot be
    walked from here for a protected file. A worktree Claude Code makes is held
    only when its call names its path, or when it lands inside the Project's
    folder.
  - The thread gets none of this host's checkout tools, skills, command
    connectors, attachments folder, Browser, Computer or forks. It gets the
    routine tools that act on this host's records, the hosted connectors the
    turn selected or the Project pins ([Connectors on a server](#threads)),
    and, where managed tools are supported, `octant_ask_user`; each rides the
    protocol as Octant's other tools do. Files a person submits with a written answer travel in
    the waiting tool reply over the existing connection. The runtime can
    retain them in its own history on the server. Checkpoints and change
    observation stay off, as for any server thread.
  - The composer offers such a runtime in a checkout Project on a server, and the
    first time a person picks it for a server, says once what it means: the
    provider runs there as itself with its own sandbox and plan mode; its
    model requests leave from the server, so this computer's network limits
    don't cover them; approvals, Stop and the thread's history stay on this
    computer. Details keeps it one click away after that. The provider is
    listed only once this host has probed it; its models come from this
    host's catalog for it.
  - Not built yet: a Claude Code account this host has not signed in (its
    model list is this host's probe, so the turn is refused until it is),
    stopping what a recorded program started and left behind, and folder
    Projects, which stay on the Octant Harness.
- **Attached files.** A file the turn names by path rather than sends (any
  file but an image or a file the model takes natively) is copied before the
  turn is accepted, over the Project's own SSH connection, into the thread's
  attachments folder on the server,
  `<home>/.octant/thread-attachments/<thread>/<attachment>/<name>`, outside
  every Project folder. The copy is made read-only, its SHA-256 is checked
  against the journaled digest, and the turn names its path there. The thread's
  file tools read that folder and write nowhere in it; another thread's do not
  read it, even through a Project folder that holds the login's home. The copy
  is made before the turn's start is journaled, so a failed copy leaves no turn.
  A copy that fails refuses the turn with a sentence saying so. When the thread
  is deleted or purged, or marked Leave no trace, Octant removes
  `~/.octant/thread-attachments/<thread>/` over the Project's SSH connection,
  refusing any unsafe thread identifier or symlink outside that folder before
  touching the server. If the server cannot be reached, local deletion, purge,
  or Leave no trace is never held up: a pending removal is journaled under
  `server-attachment-cleanup` (`server-attachment-cleanup.pending@1`, retained
  across thread purge and host restart) and retried automatically on the next
  regular SSH connection to that exact server alias and login, retiring the
  mark with `server-attachment-cleanup.settled@1` once removed. Read-only setup
  probes never trigger cleanup. Removing a whole server Project deletes its
  threads' attachment folders when the server is reachable; when the server is
  unreachable or no longer registered, Project removal still succeeds and
  returns a notice naming the folder left on the server
  (`~/.octant/thread-attachments/` or the specific thread folder(s)) so the
  person knows what to clean up. The same holds for a folder thread there
  ([Plan and text tool parity](approvals.md#approval-policies)).
- **The same levels.** The thread's guardrail level is resolved as it is for
  any checkout thread (thread, then the account default), and decides each call as
  it does locally for Octant's own tools: Plan is read-only, Guarded asks for
  every command and edit, Accept edits waives edits inside the folder, Reviewed
  hands each request to the chosen reviewer, and Full access asks nobody. A
  provider running on the server (Codex, Claude Code) maps the level to its own
  sandbox and approval policy instead, and decides its own prompts inside that
  sandbox ([Providers running on the server](#providers-running-on-the-server)).
- **Reviewed on a server.** Shield judges a server Project's call by that
  server's action profile, as it judges a command that names the server over
  ssh. A command is placed in the same tiers: one the profile includes passes,
  one it does not goes to the person, and a lock-out, or anything naming a
  protected path or a server's own secret, goes to the person at every profile.
  A command no tier names goes to the model at Operate and Admin, which is told
  the server and its profile, and to the person at Read-only, so a Read-only
  server stays read-only. A file edit counts as a configuration change, as an
  upload does, so it needs Admin; a read inside the folder passes. This host's
  safe places, protected paths, and Project commands judge nothing there. A
  Project whose server left the registry goes to the person.
- **Outside content on a server.** The Watcher reads every result that comes
  back from a server and marks the thread when it finds injection-shaped text.
  Shield treats a server thread as having read outside content from its first
  call, and sends commands that change the server, and reach-out commands, to
  the person. A plain read does not by itself put the thread's outside-content
  mark on. _Rationale:_ a file on a server can carry an injection, but the mark
  makes every later edit and command ask afresh at every level below Full access,
  so marking each read would turn Accept edits and Reviewed into Guarded on a
  server after the first file. The Watcher's finding, which does set it, and
  Shield's standing assumption keep the gate where the risk shows.
- **No sandbox on the server.** Octant has no OS confinement and no egress
  rules on the server at any level, so below Full access the approval is the
  only guard on a command there. A remembered approval therefore does not
  cover a command on a server; each one asks the level's approver again.
  _Rationale:_ a remembered approval was given for commands that run inside
  this host's sandbox, and carrying it to a server with none would widen what
  the person agreed to. Full access is no sandbox and no prompts, as locally.
- **Files.** The file tools resolve every path on the server to its real path
  and refuse one outside the folder, judged on this host. A search uses the
  server's `find` and `grep -E`, so its pattern is a POSIX extended expression
  there.
- **Protected paths.** The Files panel and file editor, `@` path mentions, and
  search refuse the secret guard's list at every level. A thread's file tools
  refuse it below Full access, and at Full access only the Provider sign-ins
  group, as Octant's own file tools do locally (maintainer decision,
  2026-11-15): the level is read on every call, and the server's script and
  this host's check both use that level's form of the pattern, the list with
  every other group and every added path left out. It is one list
  (`serverProtectedPathPattern` in the secret guard policy), so the two cannot
  drift, and the person's own changes in Settings › Permissions › Protected
  files apply: an added `~/x` or absolute path, and a removed group. The server
  applies it to the real path before printing a byte, this host applies it again
  to what comes back, and search and listing pass over a protected file without
  naming it or sending its lines here. How it reads on a server:
  - A home entry matches below any folder, since the server's home is not known
    here and `/root/.aws/credentials` is as secret as the login user's. Both
    platforms' entries apply, since a server may be either.
  - A group also refuses its whole folder, and key files by name anywhere:
    `.ssh`, `.aws`, `.kube`, `.docker`, `.config/gh`, `.gnupg`, and `*.pem`,
    `*.key`, `*.p12`, `*.pfx`, `*.ppk`. _Rationale:_ the local list leaves SSH
    `config` and similar readable because local programs need them; these are
    Octant's file tools, and a server already refused the folders.
  - Entries under Octant's data and runtime folders are left out, since they
    name this host's folders. An entry's exception is not kept (no regular
    expression `grep -E` reads can say it). An added absolute path means that
    path on the server.
- **What a command can still read.** The list binds Octant's own tools only.
  Octant has no sandbox on a server, so a shell command run there can read
  anything the login user can, and its output comes back to this host. What
  stands in front of one is the level: Plan runs no command, Guarded and Accept
  edits ask the person for each one, Reviewed hands each to its reviewer (Shield
  sends a command naming a protected path or a server's own secret to the
  person, but reads only the command's words, so a path built at run time is not
  seen), and Full access asks nobody. A person's terminal is their own login.
  The Git tab and Review show the contents of tracked files, so a credential
  committed to the repository is visible there, and Tests run the folder's own
  commands.
- **Commands and Git.** A command runs with `sh -c` in the folder on the
  server, with the thread's timeout and output bound. Git runs there as a
  command. Every command is journaled on the thread as
  `shield-remote-commands.ran@1` with the server, the redacted command, and
  how it ended, at every level.
- **Terminals.** A thread terminal in a server Project is an SSH login shell
  in the folder, through the same connection rules, started on a
  pseudo-terminal here that runs only `ssh`. It carries no credential, Browser
  grant, or other folder from this host, and Plan starts none. When the
  connection drops the terminal ends; it is never restarted on this host.
- **Project terminal.** A server Project's own terminal (the one with
  no thread) is the same SSH
  login shell in the folder, owned by the local window that opened it and
  journaled as a local Project terminal is. It has no extra folder and no
  browser beside it. A server removed from the registry refuses the next
  start; removing the Project ends its shells. Its posture is recorded as
  Full access. _Rationale:_ the posture says what holds the shell, and on a
  server nothing does: Octant has no sandbox there, and the person opening
  their own shell is the approval, as it is for a local Project terminal.
  A checkout Project opens it in Zen. A folder Project opens
  **Open terminal** in its Settings → Computers & devices → Your servers row, only while this
  live local window holds that folder Project. Outside Strict it is offered
  whatever the default-off **Developer tools** choice says; under Strict
  (the default for folder threads in Settings, since a server Project has no Strict choice of
  its own) it waits for that choice to be on (maintainer decision,
  2026-12-08). Another folder Project offers its existing explicit
  **Open Project** transition first. The login user, alias, canonical folder
  and Full remote access are shown before launch. No folder override or folder
  task context is accepted: this person's shell starts at the Project root,
  and grants no task, provider, credential or Browser authority.
  The host checks the window, that folder threads are on, Project binding, registry
  login/profile, and under Strict Developer tools, before dispatch and after
  acquisition. Switching/closing the window, hiding tools under Strict,
  turning Strict on while tools are hidden, disabling folder threads or removing or
  changing that binding/registry retires its owned local SSH session. Stop
  during a pending start cancels only that window's exact Project/session
  and closes any late acquisition. Closing or unmounting the panel does the
  same. The terminal reuses ordinary input, resize, Stop and exit rendering.
  A dropped session is never restarted; closing SSH cannot prove every
  program on the server ended. Unknown replies never replay a start or input.
- **Saved Project actions.** Settings → Computers & devices → Your servers edits up to
  twelve saved commands on the server Project's own catalog record. Action
  saves have an optimistic revision and a journaled `server-projects.actions-replaced@1`
  event; old records remain valid. Root package scripts and Makefile targets
  are suggestions from the existing bounded remote file reader, never from
  this host. Reading or adding a suggestion does not save or run it.
  The Project header, command palette and Settings open the existing action
  review. In Settings, a different or unbound checkout Project offers an explicit
  Open Project transition through the existing server-task draft flow; its
  action editor stays usable, but reads no suggestions and offers no Run until
  this window holds that Project. Before launch the review shows the exact server login and action profile,
  canonical folder, branch, current task policy and the absence of OS confinement
  on the server. A checkout task defaults to its actual remote checkout; choosing
  the server Project folder is explicit. There is no similarly named local
  folder fallback. Plan and paired-device launches refuse.

  The reviewed placement binds the saved-action revision, registered server
  identity and profile, Project binding, canonical directory device/inode,
  Git head/branch and current task/checkout authority. Launch resolves these
  again and the remote command checks its held working directory before
  executing. A removed server, changed profile, replaced checkout, changed
  action or revoked task refuses stale launch. Each accepted run journals its
  identity before starting a dedicated encoded SSH command, never writes into
  an existing terminal, and carries no copied host credentials. Its posture is
  Full access because SSH provides no OS confinement; the explicit local-person
  Run approves that command without granting an agent more access. Automatic
  worktree preparation recipes are unavailable here.

  Output and exit status use the existing bounded terminal transcript. An
  action's exit255 is reported as254, reserving SSH255 for connection loss.
  Connection loss is interrupted with uncertain remote completion; Stop and
  revocation stop the owned connection but cannot prove arbitrary remote
  descendants stopped. An unconfirmed start is recorded distinctly. Closing
  the review retains its run identity. Lost replies, repeated identities and
  host restart never replay a command; preparing another run is a fresh person
  decision after checking the server.

  Folder server Projects use the same dedicated saved-action runs, with their
  own real folder binding rather than a checkout or local Project. A folder
  task's current access, provider/model/options, binding and relative working
  directory bind the review; changing them, completing the task, disabling folder threads,
  closing its window or switching that window to another folder Project retires
  its admitted action authority. A mixed-mode or stale task is refused before
  remote reads or effects. Project-level runs still require that live window's
  persisted folder Project. An explicit local-person Run approves only its saved
  SSH command; it grants no additional agent, terminal or credential authority.
  Settings uses this window's folder binding for its suggestions and Run controls;
  a different or unbound folder Project offers the same explicit Open Project
  transition as a checkout Project, while manual action edits remain available.

  The folder server Project's **Show developer tools** switch is off by default
  in its existing Settings → Computers & devices → Your servers row. A
  `set-server-work-developer-tools` command, from a local window or a paired
  device (maintainer decision, 2026-11-12; built), journals who and when as
  `server-projects.work-developer-tools-changed@1`. It reveals the action editor,
  saved-action buttons, under Strict the person's Project terminal in this
  Settings row, and active folder header/palette entries. It changes no task authority and
  enables no general Developer tools pane or other absent surfaces of a server folder Project.
  Hiding it under Strict closes the person's SSH session; a person may turn it off while an
  already admitted command keeps its separate execution authority. Folder actions
  have closed standard input, refuse interactive terminal writes, and keep their
  output in the action dialog without a terminal handoff. This is an input/UI
  boundary, not confinement of the saved command's SSH-user authority.
  They
  retain the same honest no-confinement review and uncertain remote completion
  after connection loss or Stop as checkout threads.

- **Fail closed in a turn.** A file call that cannot reach the server is
  refused `target-unavailable` and a command reports the shell unavailable;
  the next call tries the server again. Nothing a server thread asks for runs
  on this host.
- **Windows.** A window binds a server Project with no folder of this host
  (`boundRoot: null`), so Files, Browser, and every root-backed surface fail
  closed, and a server thread opens only its own view. A server Project's
  thread can also sit in its own pane beside a local Project's, under the same
  rule: its pane's context has no bound root, and its terminal is reached only
  while a visible pane shows it.
- **Checkpoints.** A turn on a server takes no checkpoint, so restoring
  files is not offered there and Rewind to here rewinds the conversation
  only, saying why; Git on the server is the way back for files.

### Providers running on the server

Decided 2026-11-19 (maintainer): a person who does not want Octant installed
on a server can still run Claude Code or Codex there, as the real CLI, with
Octant's window on their own computer. This placement is available in checkout Projects.

- **How it runs.** Octant starts the provider's own process on the server
  over the Project's SSH connection, through a long-lived pipe with no
  terminal, and speaks the provider's protocol over it exactly as it does
  with a local process. The connection gains that pipe beside its
  request-and-answer commands; it keeps the pinned host key, the private
  control socket and the encoded `sh` call, and carries no secret in the
  command line.
- **Which providers.** Codex first, then Claude Code, whose protocols run
  over standard input and output, and whose Octant tools travel inside that
  protocol. OpenCode, Pi and the ACP agents reach Octant's tools over this
  host's loopback, which would need forwarding the connection refuses, so
  they stay refused on a server until a later decision. A provider reports
  whether it can run on a server as a capability, and Octant refuses a launch
  the provider does not report, naming why.
- **Sign-in.** The provider uses its own sign-in on the server. Octant checks
  it over SSH with the provider's own status command and never copies a
  subscription sign-in there; the person signs in once on the server, for
  example in the Project terminal. An API key reaches the server only when
  the person sends it there, as [Shared sign-ins](hub-and-spokes.md#shared-sign-ins)
  requires for another computer.
- **Confinement.** Octant has no sandbox on the server, as above. The
  provider's own sandbox, permission modes and plan mode apply there, Plan
  runs in the provider's own read-only plan mode, and Strict refuses a
  provider on a server because it needs Octant's own confinement. The
  thread's level, approvals and journal stay on this host.
- **Network.** The provider's requests to its model leave from the server,
  not from this host, so this host's network limits and egress rules do not
  cover them, and the Project's settings say so.
- **Lifetime.** A provider process on the server ends when its pipe closes;
  Octant records the remote process so a lost connection leaves no orphan it
  cannot find and stop at the next connection.
- **Files Octant reads.** Instruction files, session lists and trust records
  the driver reads are read on the server, with the same protected-path rules
  judged on the server's real paths. Checkpoints and forks of such a thread
  are not offered until their own design.

<a id="work-projects"></a>

### Folder Projects

- **A folder Project on a server** is bound as a checkout one is (same command,
  same folder check, same person-only rule, same catalog) with `mode: "work"`.
  Its threads are folder threads; no checkout thread, checkout, Git service, or
  terminal resolves it, and a checkout Project there holds no folder thread.
- **Threads.** A folder thread there is an ordinary folder thread on this host's
  journal, created against a binding revision derived from the Project alone
  under a label of its own (`octant.server-work-project-binding.v1`), which
  the catalog shows as the Project's `workBindingRevisionId`. It starts in the
  Project's folder at the account's default folder access (a server Project
  has no access override of its own) and stays there: moving it to another
  Project or folder is refused. It takes no GitHub or Linear issue and no
  terminal session at creation. _Rationale:_ the issue readers and the session
  reader read this host's accounts and folders on the thread's behalf; the
  narrower choice keeps the thread's sources on the server it works on.
- **Turns.** A turn runs on the Octant Harness only (a checkout Project may also
  run a provider on the server; a folder thread stays on the Harness), with the same file tools
  and shell on the server as a checkout thread there ([Threads](#threads)): the
  same access levels and approvals, every command asking again below Full
  access, every command journaled as `shield-remote-commands.ran@1`, and no
  delegation. No tool of this host is offered: no Browser, Computer, side
  task, Canvas, skill, or connector that runs a program here, and a turn that
  names one is refused. The routine tools are an exception, since they act
  only on this host's routine records ([Routines](#routines)), and so are
  connectors reached over an address, named or pinned, which run from this
  computer as on a checkout thread there ([Threads](#threads)). Nothing watches the folder for written files, and the Project's
  status file and extra folders are not read, since each is a folder of this
  host. A turn that cannot bind (a removed server, a runtime other than the
  Octant Harness) is refused before it starts, and a call that cannot reach
  the server runs nothing anywhere.
- **Windows.** A window binds a server folder Project, and its threads, with no
  folder of this host (`boundRoot: null`). Its Files panel reads only server
  metadata through the bound server connection; Browser and other surfaces
  that need a folder of this host stay unavailable.
- **Files.** The local window admitted to an active folder thread can list names
  and byte sizes in that thread's exact server Project folder. Refresh reads
  again; there is no watcher, preview, download, reveal, editing, or attribution
  of files to folder output. Rows stay inert. The listing uses the same resolved
  root and protected-path checks as server checkout files, skips links and hidden
  entries, and is capped at 1,000 entries and eight levels below the requested
  folder, with an incomplete notice when bounded output is truncated. Sizes
  come from the server's GNU or BSD `stat`, without reading file contents.
  Missing metadata makes the list incomplete. Cancellation, loss of the
  connection, removal of the server or Project, rebinding, or loss of the
  window's access withholds the result; no local folder is tried instead. The
  binding, registry and window authority are checked again after the remote
  read. Paired-device callers are refused.
- **Views.** Settings › Computers & devices › Your servers binds one with **Project kind: Folder threads**.
  While [Octant Harness is off](native-harness.md#the-switch), the form for
  either kind says what that means for the Project's threads and has the switch
  beside it: a folder Project's run on it and need it on, and a checkout Project's
  need an agent that runs on the server itself. Binding the Project does not
  turn it on.
  The folder sidebar lists it under **On your servers** with its threads; the
  folder composer offers it, with only Octant Harness models choosable and no
  issue or terminal session to start from; and its thread view names its
  server and folder and offers no Browser, image generation, or file mention.
  Both composers list only hosted connectors in `@`, the others shown as
  unavailable. Its dock keeps only Side chat, Document,
  Canvas, Plan, Agents, and Files. Files names the server location and explains
  that it shows names and sizes only. The person's server Project terminal opens
  only from the bound Settings row above; the general dock tools still have no
  server folder form.

### Routines

A checkout or folder routine may target a server Project (maintainer decision,
2026-11-14). This host's scheduler runs it, and its turn runs in the Project
exactly as a person-started turn there would: on the Octant Harness, over the
Project's connection, under the same levels, approvals, and journal.

- **Revalidation.** Every occurrence revalidates the routine against the server
  catalog, as a local routine's revalidates against the local one. A server
  Project's binding has no revisions: it is the one the Project derives from
  its id, server, and folder (a checkout routine binds the Project's own folder
  checkout, a folder routine its derived folder binding), so a folder bound again
  is a new Project and never matches. The occurrence is refused, and the
  routine paused, with a reason naming the cause when the person removed the
  Project (`project-mismatch`), when its server left the registry
  (`binding-mismatch`), or when its mode or binding no longer matches; host,
  profile, provider, model, and authority are revalidated as for any routine.
- **Reaching the server.** A run's first act is on the server, before any
  thread is created: a checkout run reads the branch the Project's folder has
  checked out there, which its own worktree starts from; a folder run checks the
  folder answers. A server that cannot be reached, or a folder that is gone,
  fails that run with a reason naming the server, creates no thread, and runs
  nothing anywhere; the routine stays enabled for its next occurrence.
- **Threads.** A checkout run makes its own worktree on the server
  ([Worktrees and pull requests](#worktrees-and-pull-requests)); a folder run's
  thread works in the Project's folder ([folder Projects](#work-projects)). The
  run's level is chosen as for a local routine; with no Project level on a
  server Project, an opted-in routine takes the account default.
- **Routine tools.** A server Project's turns are offered the routine tools a
  local turn has, under the same rules (see "Proposed from a thread" and
  "Routine tools in a thread" in
  [Routines](routines.md#routines-and-the-automation-center)), since they act
  only on this host's routine records. A proposal confirmed from a server
  thread binds the Project, never the thread's worktree.
- **Who sees them.** Automation lists and changes a server Project's routines
  for the host's own person, the principals that may read the server catalog;
  a restricted device reaches none.
- **The editor.** Automation Center's routine editor lists the server
  Projects of the chosen mode beside local ones, named with their
  `alias:folder`, from the server catalog the window already reads, so a
  restricted device, whose read is refused, lists none. A chosen server
  Project binds the binding its host derives (the catalog reports a checkout
  Project's own folder checkout and a folder Project's binding revision, at
  version 1), its execution profile is offered Octant Harness models only,
  and the routine is saved and edited through the same Automation route as
  any other, so every occurrence revalidates it as above.
- **File triggers** watch a folder of this host, so a file routine cannot
  target a server Project: the editor offers no file trigger for one, naming
  why, the Automation route refuses one at save with the same reason, and
  revalidation refuses one at every occurrence.

### Panels

- **Git tab.** A server thread's Git tab is the Git tab of any checkout thread:
  status, diff, stage, unstage, discard, commit, and push. This host's own Git service runs it, and every command that
  service runs goes to the server as `git` in the folder, through the same
  connection rules; nothing is read from or written to this host's disk. **Git on
  the server** in the thread's Environment opens it, and on a paired device, which
  has no Environment, in the message box's plus menu. The approvals, refusals, and
  push rules are the ones a local Git tab has.
- **Git's setup on the server is the server's.** Git there reads the server's
  own system and global config, so the person's identity, signing, and
  credential helper on the server apply. The host suppresses prompts and
  optional index locks. When the server has no identity,
  the commit falls back to the person's profile here, as a local commit does.
  _Rationale:_ locally the global config is hidden because the sandbox hides
  it; the server has no sandbox, and the person's own `git` there would read
  it, so hiding it would be stricter than the server itself.
- **Automatic Git reads.** Opening a panel or checking a worktree must never
  grant permission to run a program chosen by that checkout, even with Strict
  off. Status and history disable file monitors, hooks, signature display and
  external diff or text conversion. Status and diffs report submodule commit
  changes without inspecting changes inside submodules. Before inspecting the
  checkout or creating a managed worktree, Git checks the source of filter
  commands. A local or worktree command, or a failed settings read, makes the
  operation unavailable. Server-wide and user filters still apply. An explicit
  commit, push or checkout keeps its own hooks and filters.
- **Review tool.** The dock's Review tool opens for a server thread. Its
  working tree is the Git tab's diff, and its local commits and history are
  read by Git on the server in the folder, read-only, through the same
  connection rules; nothing is read on this host. A server that cannot be
  reached or left the registry shows them unavailable. Reading is allowed at
  every level, Plan included, as locally.
- **Plan changes nothing.** At Plan every Git change from the tab is refused
  on a server. _Rationale:_ locally Plan's read-only rule is a confinement
  around Git; Octant has none on the server, so refusing is the only way to
  keep Plan read-only there.
- **Fail closed.** A Git command that cannot reach the server runs nothing and
  the tab says Git is unavailable; a server removed from the registry refuses
  the next command. Its commands share the server's one connection, so only
  the first after a quiet minute pays for a login.
- **One queue per Project.** Git changes on one server Project run one after
  another, as they do on one local checkout. A change the tab stops waiting
  for may still finish on the server; the next look at the tab shows it.
- **Files.** A server thread's Files panel, file editor, and `@` path
  mentions list, open, and save the thread's folder on the server: the
  Project's own, or the thread's own worktree. The Tests panel runs there
  too. Each path is
  resolved to its real path on the server and refused there before any byte
  travels when it is outside the folder or protected
  ([Threads](#threads)). A listing names only real folders and files, never
  a link, skips `.git` and `node_modules` as a local listing does (the server's
  `@` listing is not yet built from Git's own view over SSH, as a local
  Git checkout's is), and leaves out protected paths; it keeps the local listing's entry and depth
  bounds. A file's identity is its real path on the server, and a save is
  refused as a conflict when the file's content changed since it was opened,
  compared by digest. Saving is the person's own action, so it asks no
  approval below Full access, as a local save does, and Plan refuses it. The
  file references are journaled as a local file's are. _Rationale:_ file
  times and inode numbers mean nothing from one server to the next, so the
  digest is the only change check that holds everywhere; the check and the
  write are two calls, so a change made on the server between them is
  overwritten, and the write replaces the file whole so no reader there sees
  half of it.
- **No live updates.** The folder is not watched: the panel lists it when it
  opens and again on **Refresh**, and a search across the folder is not
  offered there. _Rationale:_ watching would keep a connection and a process
  open on the server for as long as the panel is; a refresh costs one call.
- **Tests.** The Tests panel offers what the folder's `package.json` and
  `.octant/tests.json` define, read on the server through the Files rules.
  A run is the discovered command, run on a terminal on the server in the
  folder, with no environment of this host's; cancelling or timing out hangs
  it up. The levels and approvals are a local run's: Plan refuses, and below
  Full access the level's approver is asked. Each run is journaled as
  `shield-remote-commands.ran@1`. A run needs a Git repository on the server
  (its commit is the run's revision, read there with `git rev-parse`), and a
  server that cannot be reached runs nothing anywhere.
- Run review and merge (mergeability needs a scratch object store on this
  host), checkpoints, and a drafted commit message stay refused for a server
  thread. _Rationale:_ the draft's model session is opened with the checkout
  as its folder, which would name a server path as a folder of this host.

### Worktrees and pull requests

- **A thread's own worktree is on the server.** The composer's **Workspace**
  menu offers **Managed worktree** for a server Project, and its branch list
  is read with Git on the server (`git for-each-ref`). Creating the thread
  runs `git worktree add` on the server, on a new branch (the thread's
  delivery branch) from the chosen source, at
  `<parent of the folder>/.octant-worktrees/<repository id>/<thread id>`
  (`.octant-nightly-worktrees` for [Nightly's own host](nightly-app.md#importing-from-octant)):
  beside the folder, where a local managed worktree sits beside its
  repository, at a path derived from the Project and the thread alone. Start from origin
  fetches only that branch there. Nothing is created, read, or fetched on
  this host.
- A worktree is made only when the Project's folder is its repository's top
  folder, only on a branch that does not exist yet, and only where nothing
  exists at its path; otherwise nothing is made. A fork is not offered, since
  its files live in this host's checkpoints. A server that cannot be reached
  makes nothing anywhere.
- **Its identity.** The thread's checkout is a `remote-root` like the
  Project's, with an id that is a digest of the Project and the thread under
  a label of its own, journaled as `checkout.observed@1` before the
  thread. The thread's file tools, commands, terminals, and Git act in the
  worktree's folder; the folder is derived again from the Project and thread
  on each use, never read back from a record, and a thread holding another
  thread's worktree checkout is not that thread.
- **Plan makes none.** A Plan thread is not started in a new worktree on a
  server, since the worktree is a Git change there and Octant has no
  confinement on the server to hold Plan read-only. It starts in Current
  checkout instead.
- **Removing it is the person's.** If binding the new thread fails, the
  worktree and branch this creation just made are removed again. Otherwise
  Octant never removes a worktree on a server: a thread purge on this host
  leaves it, and the person removes it there (`git worktree remove`).
  _Rationale:_ a purge runs without a connection to the server and cannot
  confirm what it would delete there, so it deletes nothing.
- **A remembered habit stays local.** A Project's remembered workspace choice
  is this host's; a server thread starts in Current checkout unless the
  person picks a worktree in the composer.
- **Pull requests.** A server thread creates, updates, comments on, observes,
  and merges its pull request as a local thread does, through this host's
  `gh`, by repository and branch name alone: the branch is pushed from the
  server first (**Git** › push, or the agent's `create`, which pushes before
  it opens), and no server path is handed to a process of this host. The check that the checkout has a GitHub remote reads the remote
  with Git on the server. **Create pull request** stands where **Git on the server** does.
  The same approvals, levels, and merge rules as a local thread apply.
- **Its repository.** When the thread's Git binding names the
  composer's `local/…` placeholder (a composer reads no remote of a server),
  the pull request's repository is the GitHub repository of the delivery
  remote on the server, read when the pull request is made. A repository the
  person named stays. A server that cannot be reached leaves the
  placeholder, and no pull request is opened. _Rationale:_ the remote the
  thread pushes to is the repository its branch is on; reading it at that
  moment needs no new record of a server's remotes on this host.

## Paired devices

Built (maintainer request, 2026-11-18). A device the host's own person paired
reads the catalog and a server's load and does what a local window does with a
server Project: bind, rename and remove one, edit and run its saved actions,
switch a folder Project's Developer tools, run the read-only setup check, open
the Project's own terminal, open a dev-server preview, and act on machines in
the person's cloud account.

- **Who.** A `person-paired-device` principal over its signed session. An unproved device, an agent grant's session, a routine, an
  agent and a caller with no session are refused `needs-person` before any
  connection is made or event journaled; the refusal `needs-local-window` is
  retired for a person-paired device.
- **The actor in the records.** `server-projects.bound@2`, `renamed@2`,
  `removed@2`, `actions-replaced@2` and `work-developer-tools-changed@2`, and
  the `cloud-machines` events' version 2, widen `principal` from
  `{ kind: "local-window" }` to that or
  `{ kind: "person-paired-device", credentialGeneration }`; the device's id is
  on the envelope actor (`remote-device`), resolved once from the
  authenticated principal and never from the request, as Safe networks
  records it. The device's id with its credential generation names the
  pairing that acted, so a record survives the device re-pairing under a new
  key without being confused with it.
- **Journal compatibility.** Version 1 events keep decoding and are read as a
  local window's. A local window's act keeps writing version 1; only a
  device's act writes version 2, so a journal no device changed stays
  readable by an older build, and an older build cannot decode a device's
  record rather than reading it as a window's. The catalog rebuilds from both;
  replay never connects to a server.
- **An SSH session the device owns.** Every connection is this host's `ssh`
  through the shared per-server control socket, as now; what changes is the
  owner of each operation that holds one. A setup check, the Project terminal,
  a saved-action run and a preview are owned by the device's session in place
  of a window, and end when the device is revoked, its session ends, or it
  sends nothing for a minute (the rule a device's local Project terminal
  already follows). Closing a window never ends a device's operation, and a
  device's loss never ends a window's.
- **Prompts at the Mac.** The connection keeps `BatchMode=yes`. A server
  whose key needs a confirmation or a touch at this computer (an agent added
  with confirmation, a hardware key) cannot be answered from a phone; the
  operation fails with "This server's key needs a confirmation at this
  computer." instead of waiting, and nothing is journaled for a bind that did
  not check its folder.
- **Binding, renaming and removing.** The same folder check, refusals and
  journal-first order as a window's. Removing a Project ends every operation
  on it, a window's and a device's alike.
- **Saved actions.** A device edits actions with the same optimistic revision,
  and runs one after the same review on the device (server login, action
  profile, canonical folder, branch, task policy and the absence of OS
  confinement). The reviewed placement binds the device's id, session and
  credential generation in place of the window; the checkout task or folder binding
  it names must be one the device reaches. Plan still refuses. Output follows
  the existing bounded terminal transcript stream.
- **Developer tools.** `set-server-work-developer-tools` from a device is
  journaled as above. The terminal and saved-action buttons it reveals are the
  device's to use while it holds that folder Project open in its own view; no
  window binding is required of a device.
- **Setup check.** `/api/remote-setup-check` admits a person-paired device
  with the same strict input, the four-check limit, the twelve-second deadline
  and the 2 KiB bound; it changes nothing and journals nothing, as for a
  window.
- **Previews.** A device cannot reach this host's loopback, so its preview is
  not a local listener: the host serves it through the private listener's
  existing relay route to the device, with a dedicated SSH stdio stream as the
  upstream in place of a local port, under the relay's grant, budgets and
  WebSocket rules. The preview's limits stay (eight streams, an hour, the
  one-second sweep, `ClearAllForwardings=yes`), and its outcome is journaled
  as `server-projects.preview-outcome@2`, naming the device as owner. A
  device cannot forward a server Project's port
  ([Port forwards](#person-operated-port-forwards)).
- **Cloud machines.** Creating, binding, refreshing, suspending, resuming and
  destroying from a device follow the same rules, the destroy confirmation
  included: the host issues it to that device's session, and a confirmation
  issued to one principal is refused from another.
- Rationale: the records already say who acted, so naming the device is a
  widening of one field; versioning it keeps an older build from crediting a
  device's act to a window. The SSH connection is the host's, not the
  window's, so only the ownership of what holds it needs a device form, and
  the one-minute quiet rule is the one a device's shell already has. Serving a
  device's preview through the relay reuses the one route the private listener
  already upgrades, instead of exposing a loopback port.
- Rejected: opening a second SSH connection per device (the control socket
  shares one login per server on purpose, and the person's agent is on this
  host either way); recording a device's act as the system's (the journal
  must say which device bound a Project to a server); and an optional device
  field on version 1 (an older build would read it as a window's act).

## Not built yet

- Folder file previews and editing, research sources, the status file and due
  dates for a folder Project on a server; its threads and person-operated Project
  terminal are built. A local folder Project shows its terminal whatever its
  Developer tools switch says, and a server folder Project's terminal needs it
  only under Strict. A server folder Project uses the
  Settings row above, which also offers a saved-action presentation switch; a
  general Developer tools pane remains absent.
- Extra folders in a server Project.
- A port forward from a server Project to a paired device's own computer, and
  more than one forward per Project at a time
  ([Port forwards](#person-operated-port-forwards)).
- A Project-level guardrail level or reviewer for a server Project; the
  thread and account levels apply.
- Real servers are untested: the connection, folder check, file tools,
  commands, terminals, the Git tab, the Review tool's history, Files, Tests
  and worktrees were exercised against a throwaway local `sshd` only, and
  pull requests against a stand-in for `gh`, never GitHub. Routines there were
  exercised against fakes of the connection only. The connection and
  file tools also ran against a throwaway Linux container's `sshd` with bash,
  dash, zsh, fish 3.6, tcsh, and csh as login shells. Linux hosts are likewise
  untested; the connection uses only `ssh` options both platforms share.

## Machines in the person's cloud account

Partly built (maintainer decision, 2026-11-14). Octant may create a machine in
the person's own cloud account and bind it as a server Project, as a
[delivery target the person owns](thread-lifecycle.md#delivery-and-cloud-account-scope).
Octant operates no hosted machines of its own; an Octant-operated hosted
service stays out of scope
([Current Release Boundary](../architecture.md#current-release-boundary)).

- **Create cloud machines** in Settings › Experimental starts off on each
  host. Creating a machine can start billing the person's cloud account. The
  host checks the switch before storing a new cloud account key or creating a
  machine, including on requests from paired devices. It checks again after
  credential and SSH key preparation, before recording and sending a creation
  request. A creation already sent to the provider finishes normally. Turning
  provisioning off leaves the plugin, credentials, Projects and existing
  machines in place. They still support binding, refresh, suspend, resume,
  wake on open and confirmed destruction, so the person can still stop charges.
- **Bundled target.** A cloud machine target is a first-party contribution
  (component kind `cloud-machine-target`, `@octant/plugin-api/cloud-machine-target`)
  that creates a machine from a recipe (the provider's image, size and region
  names, and an optional setup script of at most 16 KiB), describes it,
  suspends, resumes and destroys it, and reports the SSH endpoint (a host name
  or address and a login, port 22) the server Project connection uses. The
  plugin host offers a target only once its plugin is installed, trusted and
  enabled, read again at every act, and withholds every target that shares an
  id (`@octant/plugin-host/cloud-machine-targets`). A target is never offered
  to any thread. The host loads no external cloud machine packages.
- **Credentials stay in the broker.** The cloud credential lives in its own
  credential broker namespace (`cloud-machine-credential`, served on
  `/v1/cloud-machine-credentials/*` under its own OS keyring service/attribute,
  isolated from model providers, desktop providers, and every other secret). A
  person can paste an API key into the Create form
  (`store-cloud-machine-credential`), which stores it in the broker and returns
  an opaque reference, or reuse an existing reference. For each act the host
  resolves that reference to a purpose-scoped handle (`CloudCredentialHandle`)
  valid only for that target and act and revokes it as soon as the act
  finishes; the target reaches its provider only through the host's
  capability-scoped HTTPS port (`CloudMachineHttpsPort`), which checks the
  target's declared hosts before reading any handle, attaches the secret
  header, refuses redirects, and bounds time and bytes. The target never sees
  the secret value, and the journal records only the reference.
- **Every act is the person's.** Creating, binding, refreshing, suspending,
  resuming and destroying are the person's acts at a local window or a device
  the host's own person paired (`/api/cloud-machines`; built under
  [Paired devices](#paired-devices)). An unproved or restricted device, an
  agent, and a routine are refused `needs-person` before any target or broker
  is asked.
- **Destroy asks once.** Destroying is irreversible and ends what the
  person's account pays for, so it needs a confirmation the host issues for
  exactly that machine (`request-cloud-machine-destroy`). The confirmation is
  single-use, expires after five minutes, and is spent by any attempt that
  carries it; a confirmation for one machine never destroys another.
- **Journal.** Each machine is its own `cloud-machines` aggregate:
  `creation-requested@1` is journaled before the provider is asked, so a
  machine the person pays for always has a record; then `created@1` with the
  provider's decoded answer, or `creation-ended@1` as `refused` (the target
  asserts nothing was created) or `uncertain` (no answer, or one that did not
  decode: a machine may exist, and the person is told to check their
  account). `project-bound@1`, `state-changed@1` (suspend, resume, a destroy
  the provider is still finishing, or a refresh) and `destroyed@1` follow.
  The machines are rebuilt from the journal at startup.
- **A lost creation can be found again.** The machine's journaled id goes to
  the target as `requestId`, which the target puts on the machine in the same
  request that creates it. When the provider's answer is lost, cannot be read,
  or the machine never became ready to connect, the host asks the target to
  `find` that request once before it ends the creation as `uncertain`. A
  machine found is journaled `created@1` with its provider id, so the person
  can always destroy it; its endpoint is recorded, and its Project bound, only
  once it is ready to connect, and **Bind Project** looks for it again. An
  uncertain creation, and one the host stopped in the middle of, shows **Check
  again** (`refresh-cloud-machine`), which looks the same way. `find` creates
  nothing and is the person's act like every other. A target that cannot tell
  whether a listed machine is this one refuses, and never answers with another
  machine. A provider that lists none ends the creation as `refused` only ten
  minutes after the request, since a late creation can show up after its
  answer was lost.
- **Account secrets stay off the machine unless named.** A recipe may name the
  provider's own `environment`, its bundle of account secrets, repository
  access and sign-ins. Without one, the target creates the machine with
  nothing from the account, whatever the provider does by default. The form
  says that anything running on the machine can read what a named environment
  holds, and the machine's row names it.
  _Rationale:_ agents run code on the machine, so an account's default bundle
  must be the person's choice, not a side effect of leaving a field out.
  Signing in on the machine itself is the default instead.
- **In-between states are reconciled, never gated on.** A provider may accept
  an act and finish it later, answering `suspending`, `resuming` or
  `destroying` (or `provisioning`, `unknown`). Before a suspend or resume on a
  machine journaled in such a state, the host asks the target to describe it
  and journals the answer, then decides; the person may also refresh a
  machine (`refresh-cloud-machine`). A machine is recorded destroyed only when
  its provider reports it destroyed or no longer has it; one still
  `destroying` stays live, counts against the limit of 32 live machines, and
  is refreshed until it is gone.
- **The list is bounded.** The view lists every live machine (at most 32)
  and only the 16 most recent destroyed machines and refused creations; older
  settled ones stay in the journal.
- **Binding and per-machine SSH keys.** When the credential broker's `ssh-key`
  namespace is available, Octant mints a dedicated `octant-key` Ed25519 key
  pair for the machine before creation, passes its public line (`sshPublicKey`)
  to the target on `create` (and again on `resume`), registers the server under
  that key (`signIn: "octant-key"`), and deletes the key if creation is refused
  or once the machine is confirmed destroyed. Otherwise, or when reusing an
  existing registration at the same address and login, the person's SSH agent
  signs the login. The Project is bound through the catalog's own folder check.
  A refused binding leaves the machine created and on record; the person binds
  again (`bind-cloud-machine-project`) or destroys it. Destroying leaves the
  Project and server registration for the person to remove.
- **State on the Project.** The server Project catalog shows the machine
  behind a Project and the state its provider last reported (`cloudMachine`
  on the catalog entry). Octant never claims a state or a cost it did not
  read.
- **Host keys are pinned at creation.** A target reports the machine's SSH
  host public keys with its endpoint (`hostKeys`, at most eight, OpenSSH
  key types only, read from the provider's own record of the machine, never
  by connecting to it). They are journaled in `created@1`, and from then on
  every connection to that server (calls, terminals, previews, setup checks,
  and the binding's own folder check) checks the host key against those keys
  alone: the host writes them to a known hosts file in the private folder
  its shared connections use and adds `UserKnownHostsFile` (that file),
  `GlobalKnownHostsFile=none`, `KnownHostsCommand=none`,
  `VerifyHostKeyDNS=no`, `CheckHostIP=no` and a fixed `HostKeyAlias`, with
  `StrictHostKeyChecking=yes` and `UpdateHostKeys=no` unchanged, so no
  setting of the person's (DNS SSHFP records included) can vouch for another
  key. The pinned keys are part of the shared connection's identity, so a
  connection opened before a pin was installed or changed is never reused
  under it. So a
  brand-new machine is accepted without a manual first login, and a machine
  that answers with any other key is refused as `server-unreachable`. The
  pin never changes after creation, whatever a later describe reports, and a
  destroyed machine pins nothing, so an address the provider reuses is not
  held to an old key. A target that reports no keys leaves the person's
  known hosts to decide, as for any registered server. This is the one file
  Octant writes for SSH; it holds only public keys the person's own
  provider reported.
- **A suspended machine wakes when opened, and refuses calls until awake.**
  While a machine's last reported state is `suspended`, a turn in its Project
  is refused before it launches, and every call, terminal and preview stream
  to its server is refused before ssh starts, with "This machine is suspended;
  resume it first in Settings › Computers & devices › Your servers." instead of failing as
  an unreachable server. Opening that server Project (a new draft, an existing
  checkout or folder thread, a thread's Terminal/Git/Files/Tests tab, or Project
  tools) at a local window or a person-paired device sends
  `wake-cloud-machine-for-project` once per observed suspension, shows a live
  waking notice inline (in the composer's pill, inside the tab, or in Project
  tools, with Check status while the provider finishes resuming, or Try again
  on refusal), and refreshes the catalog and active surface once awake;
  concurrent opens of the same Project (and an in-flight Settings resume)
  share one provider call, and agents, routines, and restricted or read-only
  devices are refused `needs-person`. The Project's row in Settings ›
  Computers & devices › Your servers also says so and offers Resume there.
- **Reported cost only.** A target may report the provider's own hourly
  cost (`costPerHour`: the amount as the provider wrote it, an ISO 4217
  currency, and the provider record it came from), with creation or any
  later answer. The host journals it with the answer and shows it as
  reported, with its source and when it was read; it never estimates,
  converts or totals a cost, and shows none when the provider reports none.
- **Screen.** Settings › Computers & devices › Your servers lists the machines (state,
  target, when the provider last answered, reported cost, endpoint and
  whether its key is pinned) with Refresh, Suspend, Resume, Bind Project and
  Destroy. Destroy asks for the host's one-time confirmation in a dialog.
  When provisioning is on and a target is available, Create a machine opens
  a form for the name, Project kind, folder, image, size, region, a cloud
  account API key or saved credential reference, and an optional setup script.
  The section stays hidden when it has neither a creation option nor a live
  machine, or when the host refuses the list for a restricted device.

_Rationale:_ creation is journaled first because the failure that matters is
a paid machine nobody knows about; a refused or uncertain creation still
lists the machine. Destroy's confirmation is host-issued and bound to one
machine, rather than a flag in the request, so a replayed or forged request
cannot stand in for the person's answer.

- **Bundled Boat.dev target (`octant.boat/cloud-machine`).** Octant ships a
  switchable first-party `cloud-machine-target` plugin for Boat.dev
  (`boat-cloud-machine`, switched in Settings › Experimental, on by default on macOS,
  Linux, and Windows when the credential broker is available, withheld
  immediately when switched off). It creates a Boat.dev Ubuntu cloud computer
  with `snapshots: true` (sizes `small`, `default`, `large`, `xlarge`; stock
  `ubuntu-24.04`/`default` or a saved snapshot `snapshot:<name>` / `bsh_...`;
  region `auto`/`default`; optional `setupScript`; automatic fallback from
  `ttlSeconds: null` to `7200` on 7-day trial accounts), sends `noEnv: true`
  unless the recipe names an `environment`, labels the sandbox with the
  request id and uses that id as its `Idempotency-Key`, waits for `ready`,
  authorizes the machine's `octant-key` via `POST /sandboxes/{id}/sshkey`
  (re-authorizing on resume), pins Boat's API-reported SSH host key, and
  deletes with `X-Ascii-Confirm-Delete` plus deletion-operation polling. Because
  Boat's API does not report an hourly rate per sandbox, `costPerHour` stays
  absent. Once bound as a checkout or folder Server Project (typically `/home/user`),
  Octant Harness, Codex, or Claude Code runs directly on the Boat VM over the
  pinned `octant-key` SSH connection. Boat.dev wake-on-open for suspended cloud
  machines is built: opening a bound Boat.dev Server Project wakes a suspended
  sandbox and re-authorizes its `octant-key` over the pinned API flow. Live
  account verification (create, run an agent turn, suspend/resume, destroy)
  stays separate from the recorded-API unit tests.

## Person-operated dev-server previews

A local person can open **Dev server preview** under a bound Project in Settings
› Computers & devices › Your servers. Choose the port of an already running HTTP dev server on
that server's literal `127.0.0.1`, and a local port, or `0` to choose a free one.
The effective local URL and remote port are visible. Where a paired Octant
host already owns the dev server, use its existing paired-host preview. An SSH
alias is not evidence of a paired-host identity.

The preview and port-forward panels read status only while open in a visible
window. Each reads on opening or returning and every two seconds while visible.
At most one status read runs per panel. A command takes precedence over earlier
reads, and a reply for a previous Project cannot change the new Project's panel.
Hiding or folding the panel leaves the actual listener running.

The panel lists what the SSH login serves from the Project's folder: the
login's own listening TCP sockets, read on the server with `lsof` or `ss` over
the pinned connection, kept when the process works inside the folder, with only
the port, the bound address and the process's short name returned (never a
command line or another login's process; under a privileged login each process
must also be owned by the login, since `ss` shows every account's). **Preview**
on a row starts the preview for that port, offered only when the socket answers
on `127.0.0.1` (IPv4 loopback or a wildcard bind), where the forward connects; a
socket bound only to `[::1]`, a LAN address, or an IPv6-only wildcard (which
`ss` writes as `[::]`, keeping `*` for a dual-stack one) is listed without it.
`lsof` writes every wildcard as `*`, so an IPv6-only one it reports keeps
Preview. Only a local
window reads the list, under the same rule as starting a preview; a paired
device is not offered it and sees no local-address guidance, since its preview
is relayed. A server with neither tool says so.

The forward is raw TCP, so any service works, not only web pages: a database on
the server is reached at the local address with its own client. The local
address is `127.0.0.1` on this computer, and the panel says who can reach it
(maintainer decision, 2026-11-20): agents' guarded tool commands can't, since
Octant's egress proxy refuses loopback unless the person adds a `localServices`
grant for that port and thread; a Full access thread, and a provider runtime not
routed through the proxy, can, as they can reach any local service.

The plain SSH path owns a private loopback TCP listener and at most eight
concurrent, dedicated `ssh -W` stdio streams. This carries HTTP and WebSocket
upgrades unchanged. It uses no shared command socket, starts no remote program,
forwards no agent, and retains `BatchMode=yes`, strict known-host checking and
`ClearAllForwardings=yes`. Stdio forwarding does not enable configured local,
remote or dynamic listeners. Ordinary command connections are unchanged.

Only an authenticated local window can start, stop or reconnect its preview.
Before listening and before each stream, the host checks the current Project,
registered server, binding identity and owner. A one-second sweep closes the
listener and its streams after removal or owner revocation, and after one hour,
including a lost preview whose owner is gone. A revoked preview releases its
ownership: any current local window may start a new preview for that Project.
Stopping a preview leaves the remote program running. A port collision refuses
without choosing another address. A failed SSH stream marks the preview lost
and closes the listener. **Reconnect same endpoint** makes one explicit attempt
with the same local port, remote port and current binding, without retrying a
remote command or accepting a changed host key. Reusing the local port may fail
if another process has taken it. Listening locally is not proof the remote app
has answered; SSH connects when the preview is opened.

Stop, restart, reconnect and host shutdown await the retained receipt for the
actual listener and SSH child cleanup. A second stop joins the existing cleanup;
a status change alone is not proof that the owned processes have exited.
Shutdown also waits for a listen attempt that has not yet published its preview.
Reconnect keeps the old ownership until cleanup settles, then rechecks the
original binding and owner before reopening the same endpoint. Stop can cancel
that pending reconnect.

Cleanup sends SIGTERM and escalates to SIGKILL after one second. If settlement
cannot be confirmed within three seconds, stop or reopen is refused as
`cleanup-unsettled`, and host shutdown reports a failure while completing its
other cleanup. The actual receipt stays retained after that deadline; a later
attempt must still await it and cannot replace a live owned process. A completed
stop outcome is journaled only after cleanup settles.

The journal records Project, owner window, selected ports, effective local URL
and lifecycle outcomes as `server-projects.preview-outcome@1`. It records no
credentials, stderr, HTTP bodies or page contents. Active listeners are not
restored on restart. Opening a new preview requires another person action.

## Person-operated port forwards

A local person can open **Forward a port** under a bound Project in Settings ›
Computers & devices › Your servers, beside the dev-server preview, and type a port on that
server's literal `127.0.0.1`, such as `5432` for a database. The forward carries
raw TCP to this computer's `127.0.0.1`, on the same port number when this
computer has it free and another free port otherwise, so a database client, a
debugger or any other TCP tool reaches the server's port. Nothing checks that an
HTTP server answers, and no page opens.

A forward is the preview's raw relay without its link: the same dedicated
`ssh -W` stdio stream per connection, at most eight at once, the same SSH
options, and the same checks of the current Project, registered server, binding
identity and owner window before listening and before each stream. A Project
holds one forward and one preview at a time, apart from each other. A forward
ends after one hour, when its window closes, when the Project's binding changes,
when an SSH stream fails (shown as lost; the person stops it and forwards again),
when the person stops it, and when the host stops. Stopping a forward leaves the
server's program running.

Only an authenticated window on this computer may start, read or stop a forward
(`/api/server-project-forward`, not on the remote route list). The host refuses
every device, a person-paired one too: a device's preview goes through the
private listener's relay instead of a loopback listener, and no relay carries a
server Project's raw TCP to a device yet.

The forward listens on `127.0.0.1` alone, which any process on this computer can
reach. A guarded tool command reaches it only with a `localServices` grant, but
a Full access turn and a runtime not routed through Octant's proxy reach it
without one. The row says so with the sentence a forward from another Octant
computer shows (maintainer decision, 2026-11-20).

Opening and closing are journaled as `server-projects.port-forward-opened@1` and
`server-projects.port-forward-closed@1` with the Project, the server's port and
the local port, never the server's address, an endpoint or what travels. A
closing names its reason (`stopped`, `expired`, `revoked`, `lost`,
`host-stopped`), and a starting host records closed (`host-stopped`) every
forward the journal still shows open, since no forward outlives its run.

<a id="binding-a-code-project-to-a-server-folder"></a>

## Binding a checkout Project to a server folder

A checkout Project may be bound to a folder on one of the person's registered
servers over SSH (maintainer decision, 2026-10-31, replacing the 2026-10-29
removal; [Server Projects](#server-projects) owns the detail).
Inference, approvals, every authority check, and the journal stay on this
host; a thread's files, shell, Git, and terminals are on the server. A person
may instead run Claude Code or Codex itself on the server, signed in there, so
its model requests leave from the server while approvals, authority checks and
the journal stay on this host (maintainer decision, 2026-11-19; built;
[Server Projects: Providers running on the server](#providers-running-on-the-server)).
Server Projects are a catalog of their own, never the local Project catalog, so no
service that reads a local Project's folder can be handed a server path.
Octant connects with this host's own `ssh`, the person's SSH config, and their
agent: keys stay with the host, nothing is forwarded, an unknown host key is
refused, and a call that cannot reach the server fails with nothing run on
this host instead. Built: the catalog, the connection, and the folder check
at binding (Settings › Computers & devices › Your servers); checkout threads there, on the
Octant Harness or on Codex or Claude Code running on the server, with file tools, commands, and Git on the server under
the same levels, approvals, and journal as a local Project; thread
terminals that are logins on the server; the Git tab, whose Git runs on
the server; the dock's Review tool; the Files panel, file editor, and Tests
panel, which read, write, and run on the server; the Project terminal; one
shared SSH connection per server; and a thread's own worktree, made with Git on the server, and its
pull request, opened by repository and branch name. A folder Project may be
bound there too, in the same catalog: its folder threads run on the Octant
Harness with file tools and commands on the server under the same rules, opened from the
folder sidebar and composer. A local window's folder-thread Files panel lists names and
sizes on the server with explicit Refresh and inert rows, without previews,
editing, watching, or output attribution. Not built: Folder file previews and
editing, research sources, the status
file and due dates for a folder Project on a server;
extra folders; a Project-level guardrail level or
reviewer. It is tested only against a throwaway local `sshd`, never a real
server. Octant has no sandbox on the server,
so below Full access a remembered approval does not cover a command there. An agent in a local Project still
reaches a remote machine with `ssh` through its shell (above), and Octant on
another computer is a [linked computer](hub-and-spokes.md). The earlier SSH target binding
was removed, and its records are handled as follows. A journal written by a build that
could bind a Project to an SSH target still replays: its thirteen event names
(`ssh-target.*`, `ssh-remote-*`, `provider-runtime-egress.*`) are retired, and
a thread left on a `remote-root` checkout keeps its history but refuses every
operation, because its Project is no longer in the catalog and no window opens
it. A restart interrupts such a thread's turn that was still running and
withdraws the approvals and questions it left pending. A migration drops the
five `ssh_*` projection tables, which nothing fills any more. The
`<data>/ssh-targets/` folder of host-key pin files is left in place and
listed in the host data map as an unused leftover; Octant never deletes it. An
export written before the removal still assembles: its `ssh-targets` page is
read and dropped.

Each authorized repository test has a single owner from revision lookup through
discovery, execution and cleanup. Cancellation during lookup or discovery prevents
launch. Only the matching thread and checkout may cancel a run. Shutdown stops
new runs, cancels local and server tests and waits for cleanup. Only a local
pass for the requested revision can notify a local delivery check.
