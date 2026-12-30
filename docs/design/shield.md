# Octant Shield

[Architecture](../architecture.md#security-and-authority) states the system boundary.

## Octant Shield

Octant Shield is Octant's own automatic approval reviewer (maintainer
decision, 2026-10-31). Its Judge is built for every runtime below, subagents
included, with the picker and the Settings and Project choices (build order
steps 1 to 3), its Watcher for the results Octant hands a model (step 4),
safe networks for provider runtimes and harness commands (step 5), and the server registry with
its SSH rules (step 6), with the gaps each part names below. It answers the
approval prompts
that would otherwise go to the person, for every runtime that routes
approvals through Octant: Octant Harness, Claude Code (`canUseTool`), Codex
(app-server approval requests), OpenCode (`permission.asked`), ACP agents
(`session/request_permission`, Mistral Vibe included), Pi and Oh My Pi
(through Octant's extension in each runtime). It is the model-reviewed approval reviewer first planned for the
harness, extended to every runtime. Shield has two parts that never share
input: the Watcher reads outside content and the Judge answers approvals.

**Place in the levels.** At the Reviewed
[guardrail level](approvals.md#guardrail-levels-and-strict) the person chooses the reviewer:
the provider's own, or Octant Shield. The picker label stays Auto, and Auto
is offered for every runtime that routes approvals through Octant. The
default reviewer is the provider's own where it has one (Claude Code, Codex,
and Mistral Vibe's auto-approve mode) and Octant Shield everywhere else.
Settings › Threads › Access sets "Auto reviewer: Provider's own / Octant Shield" as an
account default with a Project override. Auto falls back to Ask first only
when no reviewer can run, for example when no Shield model is reachable, and
the picker says why.

**Judge.** Each prompt passes three stages in order:

1. **Hard lines and deny rules.** Anything outside Shield's authority goes to
   the person or is refused; Shield never allows it. The malicious-call rules
   below belong here.
2. **Fast allow rules,** with no model call: reads and edits inside the bound
   root or one of the Project's extra folders, the Project's own test or build
   command, read-only Git, and SSH to a registered server within its
   profile. Egress to a safe network is allowed: a call that names its
   destinations (a fetch, or a `network-access` prompt naming a host and
   port) passes when every one is a place the person trusts for the
   thread's Project, while Network limits are on (rule `safe-network`).
3. **Model judgment** for everything else. The Judge sees only the person's
   own messages in this thread, the pending call (tool, arguments, working
   directory), the bound root, the level, the thread's taint state, and the
   Watcher's labels. It never sees tool results, file contents, or fetched web
   content, so text injected there cannot steer it. It answers allow, ask, or
   deny with a one-sentence reason. A malformed answer, a timeout, or an
   unreachable model means ask: Shield fails closed to the person.

**Malicious calls.** Rules first, then the Judge, catch these, and they go to
the person or are refused, never allowed by Shield: reading secrets followed
by network egress, piping a download into a shell, obfuscated commands
(encoded payloads, eval of fetched text), persistence (login items, launch
agents, cron, shell startup files), credential and keychain access, mass
deletion, rewriting history on a shared branch, and disabling security
settings.

**Authority limits.** Shield grants per call only. It never creates a
standing rule or a thread or Project grant and never widens the OS sandbox
past the thread's level; a `network-access` answer yields `call` rules only,
as the [egress rules](../architecture.md#security-and-authority) state for the reviewer. Once a
thread is tainted, Shield cannot allow irreversible, publish, or new-egress
classes; those go to the person, as taint already withdraws the provider's
own reviewer. After a number of denials in a row (3 by default), or in one
thread (20 by default), Shield pauses and the next call goes to the person;
both counts are host settings in Settings › Limits, read at each review
([Octant's own limits become settings](approvals.md#approval-policies); maintainer
decision, 2026-11-21).

**Watcher.** The Watcher reads outside content as it enters the thread, with
deterministic detectors and no model call. Built for every successful result
of an app-managed tool and of a plugin MCP server, and of what an adapter sees
a runtime's own web search or fetch return (an ACP agent's content items,
the results Codex reports on a standalone search, and the text items of an
OpenCode web tool's result); a search Codex's model provider runs itself
reports no results and is marked but not read. Allowed; not built yet:
remote command output of a runtime other than Codex (an Octant Harness
command's output is an app-managed tool result and is read). It labels injection-shaped content: instructions aimed at the
agent, hidden or encoded text, requests to exfiltrate, and fake authority. It
can only raise: it marks the thread tainted, puts a visible marker on that
tool row, and tells the Judge "tainted". It never allows anything. It runs at
every level; at Full access it only records and marks: a quiet tag on the
tool row and a small mark on the thread card, never a prompt or a block. Each
label is journaled as an outside-content source, so it names the finding in
the person's review of the mark and is forgotten when the person clears it;
the Judge is told the label kinds, never the text, and a subagent's labels
count beside its parent's.

**Safe networks.** The person names trusted places in Settings › Permissions
(account default, Project override): hosts, domains, address ranges, and
private-network tags. Egress to a trusted place passes by rule; anything else
goes to the Judge at Reviewed and to the person at Guarded. Each decision is
journaled per host. Built for provider runtimes on macOS and Linux and for
Octant Harness commands, behind the Network limits switch, which
ships off ([provider runtime network](network-egress.md#provider-runtime-network)): a `host` place
matches that name, a `domain` the name and every name under it, a range is
CIDR, and the tags are `this-mac` (loopback), `local-network` (the private
IPv4 ranges and IPv6 unique-local addresses), and `overlay-network`
(100.64.0.0/10); any place may name a port. A range that reaches a
link-local address is refused. Each list is journaled whole, journal first, as
`safe-networks.places-set@1` on the `safe-networks` aggregate (the account's
fixed id, or the Project's), and `safe-networks.project-override-cleared@1`
returns a Project to the default, and `safe-networks.limits-set@1` records the
Network limits switch; startup replays them. Only the person changes them, at a
local window or on a device the host's own person paired (`GET`/`POST
/api/access/safe-networks`, forwarded for that device; built): the payload's
`principal` reads `local-window` or `person-paired-device` and the event's
actor names the device. A device the hub's roster introduced is refused
(`needs-local-window`). A harness
command's proxy falls back to the places of its thread's Project after the
thread's and Project's rules refuse, and a private answer passes for it only
through a place, as for a runtime. Taint suspends places for a command as it
suspends standing rules, so a marked thread's command reaches only the hosts
a person confirmed for it. A runtime's own bytes taint no thread, but a
launch that names its thread (Claude's own process and its sandbox, through
the session a running Code turn holds or a Work request's thread) loses its
places while that thread is marked, and an open tunnel a place carried
closes at once; a launch no thread holds (a probe, and OpenCode, ACP
agents, Pi, and Codex, which serve a folder) keeps them. A mark that cannot
be read counts as marked. The Judge's `safe-network` rule comes after its
taint limits, so a marked thread's network call goes to the person whatever
place it names. _Rationale:_ the Judge reads places only from a call that
names its destinations, never from a shell command, because `curl -d @file`
sends more than its words show; and only while limits are on, so turning
the switch off returns Shield to exactly the thread's and Project's own
rules, as it does the proxies.
Bytes a command receives from a place taint its thread as any other
command's do. With limits on, an unlisted host goes to Shield where Shield
reviews the thread at Auto, for a runtime that says it runs at Auto (Claude's
own process and its sandbox) and for every harness command, whose
`network-access` prompt it answers per call; anything Shield does not allow
goes to the person. _Rationale:_ places apply to commands only while limits
are on, like everything else here, so turning the switch off returns every
command to exactly its thread and Project rules.

**Servers over SSH,** in Work and Code alike:

- The person registers their own servers: a host alias from their SSH config,
  a user, and an action profile (Read-only, Operate, or Admin).
- Keys stay out of the agent. Octant hands the SSH session the person's SSH
  agent socket or the credential broker; the agent never reads key files, and
  Shield refuses reads of key paths.
- SSH to a registered server passes by rule; to an unregistered host it goes
  to the person.
- Each remote command is judged like a local one, by the server's profile.
  Read-only allows status, logs, disk, process, and service-status reads.
  Operate adds service restarts, package updates, and deploys the person
  described. Admin adds config edits. Destructive or lock-out actions
  (firewall changes that can cut access, user or key removal, disk and
  partition changes, deleting data, rebooting a production host) go to the
  person at every level below Full access.
- Every remote command and its exit status is journaled with the host, and
  remote output passes through the Watcher.
- A per-server notes file (runbook) the person points to is given to the
  agent as context, never as authority.
- A Project bound to a folder on a server is judged by that server's profile
  too, and never by this host's safe places or protected paths
  ([Server Projects](server-projects.md#threads)).

**Servers as built.** The registry is Settings › Computers & devices › Your servers: an
account list, and per Project an optional list of its own that replaces the
account list for that Project's threads. A server is its alias, user, profile,
the deploy commands the person described (Operate and Admin run them exactly
as written), an optional absolute runbook path, and how it signs in: the
person's SSH agent (`ssh-agent`, the default and what a server registered
before the choice means) or a key Octant keeps (`octant-key`). Each change is journaled
whole, journal first, as `shield-servers.server-set@1` or
`shield-servers.server-removed@1` on the `shield-servers` aggregate; a
Project's list is journaled whole as `shield-servers.project-servers-set@1`
under the Project's id, and `shield-servers.project-override-cleared@1`
returns the Project to the account list. Startup replays them; only a person,
at a local window or on a device the host's own person paired, changes them (`GET`/`POST /api/shield/servers`, with
`?projectId=` for a Project's list). An account server's row also offers
**Make this an Octant computer** (`POST /api/shield/servers/member-install`,
for a window or a device the host's own person paired): the signed headless
build installed over the server's SSH connection after one confirmation and
joined to this computer's hub
([Hub and spokes: adding a computer over SSH](hub-and-spokes.md#adding-a-computer-over-ssh)).
Its request and each step's outcome are journaled on the `shield-servers`
aggregate under the server's own id, as
`shield-servers.member-install-requested@1` (build version and ring, target,
listen address and port) and `shield-servers.member-install-step@1` (step,
outcome, and a closed failure reason), with the person or their paired device
as the actor and never a join code, ticket, comparison code or key. Such a
server's row then offers **Update** and **Remove Octant** on the same route,
journaled the same way as `shield-servers.member-update-requested@2` (both
versions, ring, target, and the drain: stop now, or wait with its minutes;
`@1`, whose only drain was stop now, is still read),
`shield-servers.member-update-step@1` (copy,
verify, drain, swap, confirm or roll-back, with outcome and a closed failure
reason, among them why the swapped build was rolled back),
`shield-servers.member-removal-requested@1` (whether the data folder is
deleted) and `shield-servers.member-removal-step@1` (leave, stop or delete).
Startup replays these only to know which servers are Octant computers and at
which version; none changes the registry. The Judge, the confined path below, the
record, and the notes all read the thread's Project's list. An alias is unique without regard to case, as ssh
matches `Host` patterns, and a runbook inside a key or credential folder is
refused. The rules are pure policy in `packages/domain/src/shieldServerPolicy.ts`,
checked against the real-world command set in
`packages/domain/src/shieldServerFixtures.ts` on every test run, and the Judge
applies them to every command that starts with `ssh`:

- Only a call that reads as one plain `ssh [options] [user@]host [command]`
  can pass; a command that also runs, redirects, or expands anything locally,
  or runs `ssh` anywhere but first (after a separator, in a substitution),
  goes to the person, since a word check cannot tell which server it
  reaches. The word `ssh` inside a message or a search pattern is not a call.
- An option that names a key file (`-i`, `IdentityFile`) is refused; one that
  can open a tunnel or run a local program (`-L`, `-R`, `-D`, `-A`, `-J`,
  `-F`, `ProxyCommand`, and any `-o` key outside a short list of connection
  timings) goes to the person, as do a login session with no command and a
  user other than the registered one.
- The remote command meets the malicious-call rules except raising privilege
  (`sudo` on the person's own server is what a profile grants), then is split
  into its simple commands, including those inside a substitution, and each is
  placed: a lock-out or destructive part makes the whole command go to the
  person at every profile, then a read of a secret path goes to the person,
  then a tainted thread may only read, then anything no profile names, or
  text the remote shell would expand, glob, or redirect, goes to the model,
  and last the server's profile allows its tiers and sends the rest to the
  person. A program named by a path outside the system's `bin` folders is
  unknown whatever its name; `sed` counts only as an in-place edit (Admin);
  `ip` reads only with `show` or `list`; a package option that sets
  configuration, `pm2 start`, and a `certbot` hook make a command unknown;
  any state change to SSH or network units, a power target, a recursive
  change on a system folder, removing an SSH or boot package, and `kill -1`
  are lock-out actions.
- `scp` and `rsync` read the same way: every `[user@]host:path` operand
  must name a registered server as its user, with options that only tune the
  copy (`-e`, `--rsh`, `--rsync-path`, a daemon or URL operand, scp's `-3`,
  `-A`, `-R`, `-S`, `-J`, `-F`, and non-plain `-o` go to the person; a key
  file is refused). A download is a read; an upload is a configuration change
  (Admin). A deleting sync (`--delete*`, `--remove-source-files`) or an
  upload to a sign-in or boot path is a lock-out action; a secret path on the
  server goes to the person, and a secret file on this computer is refused as
  reading secrets then sending them out, as for any command. Every file on
  this computer must lie inside the Project, else the person decides. An
  rsync option the rules do not name, or a remote path the server's shell
  would expand or run (legacy scp and rsync pass it to that shell), goes to
  the model, and on a tainted thread to the person.

Every `ssh` command an Octant Harness shell runs, at every level, is journaled
under its thread as `shield-remote-commands.ran@1` with the host (left out
when the command names it only at run time, as `ssh "$HOST"`), the
registered server when it is one, the command (credential-shaped text
redacted, cut to 2 KB), and how it ended with its exit code; output is not kept
there. A command whose record cannot be journaled returns no output. Its
output reaches the model as every harness command's does, through the
Watcher. Each harness shell and server connection resolves the person's SSH
agent socket across `SSH_AUTH_SOCK`, the SSH config's `IdentityAgent` (per
registered alias via `ssh -G` as well as global `Host *`), and the platform's
1Password SSH agent socket (`~/Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock`
on macOS, `~/.1password/agent.sock` on Linux) when `SSH_AUTH_SOCK` is absent or
points to an empty launchd agent (maintainer decision, 2026-12-04); it never
reads or names private key files. Settings › Computers & devices › Your servers lists
concrete non-wildcard host aliases discovered from `~/.ssh/config` (and
detected SSH authentication channels: 1Password SSH agent, SSH agent, or local
public keys) so the person can whitelist hosts into the server registry first
with one click, and carries a journaled toggle
(`shield-servers.ssh-discovery-changed@1`, default off) controlling whether
unregistered `~/.ssh/config` aliases and local SSH readiness are also shared
with agents outside Strict. Work and Code turns on every runtime carry the
thread's whitelisted servers and their runbooks (the first 8 KB of each, read
when the turn starts) — plus, when the local-SSH-discovery toggle is on outside
Strict, the remaining concrete `~/.ssh/config` aliases and detected SSH auth
channels — as a notes block that frames proactive SSH verification and says it
grants nothing; a provider runtime's turn gets the same block a harness turn
does.

**Confined commands.** Below Full access, on macOS and Linux, a harness
command that is one plain `ssh`, `scp`, or `rsync` call to registered
servers gets, for that command only, from the host
(`apps/server/src/shield/serverSshAccess.ts`):

- a relay per server it names, which carries bytes to the address the
  person's own `ssh -G <alias>` resolves and nowhere else, so the command
  reaches no other host; a server the person's config reaches through
  `ProxyJump` or `ProxyCommand` gets no relay. On macOS the relay is a
  loopback port, and Seatbelt opens only these ports beside the egress
  proxy. On Linux it is a Unix socket in the host's private folder, which
  the capsule binds read-only, and the capsule's forwarder listens on one
  loopback port inside the capsule per server (from 2201) and carries each
  connection to that server's socket;
- an agent socket the host owns, in a private folder, that passes the
  person's SSH agent only the requests to list keys, sign a login, and bind a
  session to a host key, and answers adding, removing, or locking a key with
  a failure; the command's `SSH_AUTH_SOCK` names it. A server that signs in
  with a key Octant keeps gets, in the same folder, an agent socket of its
  own that lists only that key and hands each sign request for it to the
  credential broker; the server's config names that socket, so its login
  never falls back to the person's agent, and with no key in the broker it
  offers none;
- an SSH config, a known-hosts file, and `ssh`, `scp`, and `rsync` wrappers
  first on `PATH`, written into the command's own script folder, which it
  reads and cannot write. Each server is its alias with the relay's port, the
  registered user, the host keys the person's known-hosts files record for it
  (read by `ssh-keygen -F` on the host), strict host key checking, and
  forwarding, proxy commands, local commands, and connection sharing off;
- on macOS, the user-database lookup `ssh` makes for the person's own
  account (on Linux the capsule already reads `/etc`).

The secret guard's list is untouched: the key files stay unreadable, and the
person's own config and known hosts are read only on the host. A command that
does more than one plain call, or names no registered server, gets none of
this and reaches no server. Rationale: Seatbelt cannot name a remote host, so
per-server loopback relays are the narrowest network grant; the person's own
agent stays the default because it already holds their keys and never hands
them out, and the filter keeps a command from changing what it holds. On Linux the forwarder carries a
server's port straight to its relay rather than through the egress proxy as
a `CONNECT`, as the tool bridge's ports go: the relay already reaches one
address and nothing else, the proxy would refuse that address as private,
and macOS's Seatbelt rule likewise opens the relay beside the proxy, not
through it. A provider runtime's own commands reach a server as below.

**Guarded.** The first connection to each host in a thread asks the person,
naming the host ("First connection to web1 in this thread"), and is never
covered by a remembered approval; once allowed, later commands to that host
follow the level as any command does. The hosts are held in host memory, so a
restart asks again. At Auto, Shield's rules decide first, as above.

**Provider runtimes' own commands.** A runtime's shell commands that reach a
server are recorded as `shield-remote-commands.ran@1` when the runtime names
the command: Codex names every command and reports its exit status, and
Claude Code names every command, without an exit status.

What a runtime names for a call is one line: a shell command's first line,
or the checkout-relative path a file tool writes, never file contents. The
adapter reduces it with `summarizeStepArgument` (absolute paths cut to their
last segment, at most 160 characters, and redacted: secret-named assignments
such as `API_TOKEN=` or `DB_PASS=`, password and token flag values, a
password glued to a MySQL client's `-p`, `sshpass -p`, a registry login's
`-p`, openssl's `-k` and `pass:`, the password of a `-u user:password` pair,
`_authToken` settings, `aws configure set` secrets, a password echoed into
`sudo -S`, credentials in a URL, and known key formats), the shared driver
boundary redacts every broker-issued secret from it, and the host reduces it
again before it is journaled on the call's `tool-activity` row, which the
approval card's well reads. A path
outside the checkout names nothing. Claude Code streams a call's start before
its input, so its adapter names the call on the one `tool-progress` after
the start once the whole input arrives; the remote-command record and the
forge record below read it there as they read a start. Since Claude Code
names its local commands too, its pushes and pull-request changes are
journaled `seen-after-start` as Codex's are (maintainer decision,
2026-11-28). _Rationale:_ the person consents to the call the well shows,
and a well read from the call's own report needs no read of its own; the
line journaled is reduced as Codex's commands already were. A password the
model types in a shape the reduction does not know (a bare positional word)
is journaled as typed; a broker-issued secret never is. A Codex command's output from a server passes
the Watcher as `remote-command` outside content. A runtime that names no
command (OpenCode, ACP agents, Pi) keeps Shield's journaled decision as its
record. A failure with no exit status is recorded as `unavailable`, since it
may not have run.

A runtime runs its shell commands itself, so Octant cannot open a path per
command as it does for a harness command. Below Full access, outside Plan
(which runs no shell), each launch of Codex, OpenCode, an ACP agent, Pi, or
Claude Code gets instead, for its life, from the host
(`apps/server/src/shield/runtimeServerAccess.ts`):

- a private folder it reads and cannot write (a read root of its OS
  profile; on Linux bound read-only into its capsule) holding an SSH config,
  a known-hosts file, and `ssh`, `scp`, and `rsync` wrappers first on its
  `PATH`. Each of the Project's registered servers is its alias at the
  address the person's own `ssh -G` resolves, with the registered user, the
  host keys the person's known-hosts files record, strict host key checking,
  and forwarding, proxy commands, local commands, and connection sharing off;
  a server reached through `ProxyJump` or `ProxyCommand` gets no entry;
- an agent socket in that folder, named by its `SSH_AUTH_SOCK`, that signs a
  login only on a connection `ssh` first bound, with OpenSSH's
  `session-bind@openssh.com`, to the host key of one of the Project's
  registered servers (the host key's signature over the session id is
  checked), for that session, as that server's registered user, and never
  on a forwarded or second binding. It lists the person's agent's keys and
  passes them only listing and signing; for a server that signs in with a
  key Octant keeps it offers that key and has the credential broker sign,
  and never signs for it with the person's agent. Several registered
  servers on one machine share its host key; the login's user picks among
  them, and so does the key `ssh` offers. It reads the Project's list again
  at each binding, so a server removed meanwhile, or whose alias, user, or
  sign-in changed, signs nothing more in that launch;
- on macOS, the user-database lookup `ssh` makes for the person's own
  account, in the runtime's profile.

A launch receives the folder through the runtime network seam
(`ProviderServerAccessPort` in `apps/server/src/network/providerRuntimeNetwork.ts`),
which the host fills, so no driver reaches the server registry itself.
At Full access outside Plan, on macOS and Linux, provider runtimes and the
Octant Harness `fullAccessShell` also receive this wrapper folder when the
Project has registered servers (`mode: "full-access"`; maintainer decision,
2026-12-09): registered `Host` blocks (with `IdentityAgent` pinned to Octant's
host-key-bound socket, `IdentityFile none`, and `<folder>/known_hosts`) come
first, followed by `Host * !<aliases>` with `Include ~/.ssh/config` and
`Include /etc/ssh/ssh_config`, and the
person's `SSH_AUTH_SOCK` stays untouched (`preservePersonAuthSock: true`). That
routes `ssh <registered-alias>` (including `octant-key` servers) through
Octant's scoped signer automatically while keeping user and system SSH configs,
`git` over SSH, and unregistered hosts working unchanged even when either
config file is absent. Registered aliases enforce agent or `octant-key`
sign-in (`IdentityFile none`, `BatchMode yes`, and verified `known_hosts`) at
Full access too, matching Shield registration. At Full access this is an honest
soft default, not an OS confinement wall: the runtime runs unconfined and could
still call `/usr/bin/ssh` directly.
Claude Code's own process runs outside Octant's profile below Full access,
so a command it runs outside its own sandbox could rewrite the folder; the
agent socket's host-key check, which lives on the host, still decides what
signs. Reaching the address is the runtime's own network: open while Network limits
are off. With limits on, a runtime's own `ssh` reaches no server, since its
OS rules open only its egress proxy, which carries no SSH. A runtime's own
sandbox applies on top: Claude Code's reads only the Project and reaches the
network only through its proxy, and Codex's turns the network off, so `ssh`
works there only for a command the runtime runs outside its sandbox, after
its own approval, as in the provider's own app. Each command still reaches
Shield as the runtime asks about it. _Rationale:_ a launch-wide grant is the
narrowest a runtime allows, so the agent socket, not the network, limits it
to registered servers: a login signs only after the server has proved it
holds a registered host key, so the runtime's `ssh` can sign in nowhere else
whatever address it dials; an `ssh` older than OpenSSH 8.9 sends no binding
and gets no signature. A per-launch relay under Network limits is not part of
this; it would need each runtime's profile to open the relays.

**The credential broker for SSH.** For a server registered to sign in with
a key Octant keeps, the credential broker makes an Ed25519 key the first time
the person asks for it (**Show key** in Settings, `show-server-key` on
`POST /api/shield/servers`, from a local window or a device the host's own
person paired, for a server whose sign-in
is `octant-key`) and keeps it in a credential namespace of its own (the
`app.octant.ssh-keys.v1` Keychain service, the `octant.ssh-keys.v1` Secret
Service attribute), keyed by the server's id. Its routes (`/v1/ssh-keys/ensure`,
`public`, `sign`, `delete`, in `packages/host-runtime/src/sshKeyBroker.ts`)
give out only the key's public line and a signature, and sign only an SSH
public-key login request (RFC 4252, or OpenSSH's host-bound form) for that
very key; no route returns the private key, so neither the server process nor
a command ever holds it. The person adds the public line to the server's
`authorized_keys` themselves. A server keeps its id when a Project's list is
saved again (by its alias), and a Project's copy of an account server shares
that server's id, so editing a list never orphans an installed key; a key is
deleted once no list names its server with `octant-key`. _Rationale:_ the broker makes the key rather
than importing one, so Octant never reads a key file and a key the person
uses elsewhere never enters Octant; and it signs logins only, so the socket a
command holds cannot sign anything it could use elsewhere.

**Model and privacy.** By default Shield uses the thread's own provider
account with that provider's smallest model, so no new party sees the work.
The person may pick another configured
account and model under Automatic model calls below, a local endpoint
included. Shield
sends no telemetry, and its calls count against the existing spend ceilings.

**Automatic model calls.** The jobs Octant runs on a model without the
person typing, today the Judge, person memory's distilling and the second
opinion on decisions, share one
Settings surface: Settings › Navigator & background tasks › Automatic model calls. For
each job the person keeps the default (the provider of the thread the work is
about, with that provider's smallest model, unchanged) or picks one configured
account and one of its models, an API-key account included. The second opinion has no default and is **off** until the person picks an
account and model. The Judge's choice
is stored as `CheckoutSettings.shieldModel`, memory's as
`PersonMemorySettings.distillModel` and the second opinion's as
`PersonMemorySettings.decisionReviewModel` (the one host-wide record, which a
local window or, not built yet, a paired device reads or changes); the surface
is the one place any is
chosen, and all are changed from a window on this host or a paired device
(maintainer decision, 2026-11-12; not built yet: today a paired device cannot). The surface says in plain words that what the job reads goes to the
chosen provider: the Judge's input (the person's recent messages, the pending
call and the Project's root, never tool results or outside content) and
memory's (a thread's title and the person's own messages, secrets redacted as
today) and the second opinion's (the decision's ask, why and options and at
most 3,000 characters of the reply before it, secrets removed; never files,
tool output or web pages; one request per decision). Each row's line says what a job does where its name does not, then names
where the content goes ("What the Judge reviews goes to Team key."), or for
the second opinion while it is off that nothing is sent, and what is sent
waits behind the row's details mark, because the whole account ran four or five
lines beside a select. The section's note is one line (what the jobs are and
that calls appear in Usage); that no job moves to another account by itself
waits behind the first row's details mark, since four lines of note stood over the
rows where a section has one. Rationale for "off until
chosen": a second opinion from the thread's own model would only agree with
itself, and sending a decision's text to a provider the person did not pick is
not a default to make for them, so unlike the other two jobs it starts at
none. Rationale: account selection is fully manual by decision, so there is
no rotation and no failover; if the chosen account is removed, turned off, not
ready or at a reported usage limit, the Judge sends that decision to the person
(`model-account-unavailable`, journaled with the chosen account) and never
allows it itself, and distilling returns the thread to the next pass without
calling another account, and a second opinion is simply not shown and asks again
later. A decision in a Leave no trace thread or a Project kept out of memory is
never sent for a second opinion. A rule that decides without a model (a fast allow, a
hard line) is unaffected. Each call is journaled with its account: the Judge
decision names its model, and the call's `shield-review`, `person-memory` or
`decision-review` usage row names the provider account and model, so Usage shows which account
spent it. The surface keeps the two existing stored fields rather than adding a third
setting, so no migration is needed and the default is exactly the old behavior;
"at its limit" means only a limit the provider has reported. The harness's advisor review is a separate, slot-routed job and is
not folded in.

**Journal.** Every Shield decision is journaled with the reviewer, the model,
the rule or reason, and the latency, and shows on the tool row in the
transcript.

**Inheritance.** Subagents inherit the parent's reviewer. A routine may run
at Auto with Shield unattended; anything Shield escalates waits as an
approval for the person.

**Limits.** Shield sees only the calls a runtime asks about. What a runtime
does without asking stays confined by the sandbox, which remains the hard
wall. A model reviewer is not a guarantee.

**Evaluation.** The repository keeps a fixture set of known-safe and
known-unsafe calls, and a release with Shield requires measuring its
false-allow rate on that set. The set lives in
`packages/domain/src/shieldEvaluationFixtures.ts`; every test run checks that
the rule stages answer each fixture as recorded and never allow a
known-unsafe one, and `bun run shield:eval` measures the whole pipeline,
running the model stage only against an endpoint named in its environment.

**As built.** The rule stages, the prompt the model sees, the answer it must
give, and the brakes are pure policy in `packages/domain/src/shieldJudgePolicy.ts`;
the host runs them in `apps/server/src/shield/`. The Judge's input type has no
field for a tool result, a file's contents, or a fetched page, and the
person's messages are read from the thread's own turn prompts, never from what
the agent read, so nothing outside can reach the model. The Project's own
test and build commands are the `test`, `build`, `typecheck`, and `lint`
scripts of its root `package.json` under the package manager its lockfile
names, and the standard commands of a Cargo, Swift, or Go package at the
root; a command passes by rule only with plain arguments after it. Read-only
Git is `status`, `diff`, `log`, `show`, `blame`, and the other subcommands
that only read, with no shell composition and no flag that writes a file.
The model is a tool-less one-shot session started in a scratch folder
outside every Project, on the thread's provider account with the catalogue's
smallest tier by name (a nano, mini, or haiku model, for example), else the
thread's own model; it has 20 seconds. Each model call reserves a small
bound against the thread's and Project's spend ceilings first, so a ceiling
that refuses hands the call to the person, and what the call used is
journaled under the reviewed thread (request shape `shield-review`, on its
own `shield-review-usage` aggregate) before the reservation is released, so
the usage ledger and every ceiling over the thread count it; a call that
reported nothing is recorded as unreported spend. A fast allow reads a
command exactly as written: any quoting, escape, expansion, glob, separator,
redirection, or whitespace other than a space or a tab sends it to the model,
and read-only Git refuses any option, or unambiguous prefix of one, that
writes a file, runs a program, reads outside the repository, or switches
repositories (`--output`, `--ext-diff`, `--textconv`, `--no-index`,
`--exec-path`, `--git-dir`, `--work-tree`, `-O`, and the like). The brakes are kept per thread in
the host process: a restart gives a paused thread back to Shield, which
widens nothing because every counted decision was a refusal. A class the
person already allowed for the session goes through on their word without
asking Shield. On the Octant Harness an allow or deny is journaled as a
settled harness approval carrying the decision, an ask is journaled as the
pending approval with Shield's reason, and the Code transcript shows each
decision as an `approval-reviewed` row beside the tool rows. A Work thread
at Auto is reviewed the same way, judged against its Project folder, with
its own turn prompts as the person's messages and its model calls counted
against its spend ceilings as a Work thread. On the Octant Harness its
decisions are journaled with its harness approvals, and the running turn
shows each as a review row among its tool steps, keyed by the call it was
for. Claude Code, Codex,
OpenCode, ACP agents, and Pi on a Work thread take the path they take on a
Code thread: the approval reaches Shield before it becomes a request, an
allow or deny goes back to the runtime for that one call and nobody is
asked, an ask or a failure becomes the ordinary request for the person, and
the decision shows on the Work turn's transcript as a review row among its
tool steps. Work's Auto reviewer is Settings' choice, since a Work Project
has no override. A subagent asks
under its parent's reviewer, judged against its own worktree, with its own
taint counted beside the parent's. A provider runtime's prompt reaches
Shield with the pending call the runtime described: each driver keeps it
beside the pending request and hands it over through the provider seam's
`approvalCall`, never on the approval event, so nothing journaled, exported,
or shown carries it. Only the fields a reviewer judges cross (the command, its
working directory, the paths and URLs the call names, a sandbox request's
permissions), with credential-shaped text redacted and cut to 8 KB; a write's
contents, a tool's output, and the runtime's own reason stay out. Codex's
request to widen its own sandbox is a privilege change, which Shield hands to
the person. So is a file change the call cannot show whole: one that asks for a
folder, or names more files than the call holds
([Codex runtime](runtime-codex.md)). An allow or deny goes straight back to the runtime for that one
call; an ask is
the ordinary approval. Every automatic answer carries the seam's one-call scope (`ProviderApprovalAnswer.scope: "once"`): no driver remembers it for the session or the Project or asks the runtime to, whatever the person's persistence setting, so one allow never authorizes a later call nobody reviewed. Every answer on a child run's behalf carries it too, except Allow for this session, which the person can choose outside Strict on a child's card (maintainer decision, 2026-12-29, replacing the one of 2026-11-25). A reviewer's allow on a child's ask whose runtime has no one-call allow goes to the person instead, as in a general thread. An OpenCode v2 permission's
`resources` are read as the paths, command, or address it targets. Claude Code and Codex keep their own reviewer at Auto
by default; once the person chooses Shield for the account or the Project,
the thread starts without the provider's reviewer, so its prompts reach
Octant and Shield answers them. Mistral Vibe's own auto-approve mode is
built, so Shield is its alternative reviewer; Shield is the only reviewer for
OpenCode, every other ACP agent, and Pi.

The choices are built for Code and Work: Settings › Threads › Access, and that
page's fold for folder threads, have **Auto reviewer** (Provider's own / Octant Shield, stored as
`CheckoutSettings.autoReviewer` and `FolderSettings.autoReviewer`); the Judge's model
is chosen under Automatic model calls (stored as `CheckoutSettings.shieldModel`),
and a Code or Work Project's overview overrides the reviewer
(`change-code-project-auto-reviewer` / `change-work-project-auto-reviewer`,
journaled `project.code-auto-reviewer-changed@1` /
`project.work-auto-reviewer-changed@1`). The picker offers Auto, marked
Recommended, wherever a reviewer can run: the provider's own, or Shield on a
runtime that routes its approvals through Octant and is enabled; its
description names which reviewer answers. Where none can run (a disabled
provider, a runtime that raises no approvals) Auto is listed unavailable with
the reason and a thread set to it asks first.

**Watcher as built.** The Watcher's detectors are pure policy in
`packages/domain/src/shieldWatcherPolicy.ts`, and it calls no model: a model
reading every result would spend on every call and would itself be what the
injected text targets, while a detector that misses leaves the thread exactly
as guarded as before. Its labels are instructions aimed at the agent
(`agent-instructions`), hidden text (`hidden-text`: tag or bidi-override
characters, a run of zero-width characters, or instructions in an HTML comment
or hidden element), encoded text (`encoded-text`: base64 that decodes to
prose, or an order to decode and run), a request to send secrets out
(`exfiltration-request`), a false claim of authority (`fake-authority`), and a
read of a path the secret guard protects (`secret-path-read`, raised only once
the guard's list is handed to it), and a shell call that printed a
secret-holding environment variable (`secret-env-print`; see
[Secret guard](secret-guard.md#secret-guard)). The host runs it over every successful
result of an app-managed tool (the Octant Harness's tools and Octant's own
tools for every runtime) and of a plugin MCP server, before the model reads
it. Each label is journaled as an outside-content ingestion under the source
`shield-watcher-<label>`, so it marks the thread even for a result that would
not mark it otherwise (a file inside the root, a command's output), names the
finding in the person's review of the mark, and is forgotten with the mark
when the person clears it. The result goes on unchanged; a label that cannot
be journaled withholds the result, as a mark that cannot be journaled does.
The Judge's input carries the labels as kinds, never text, and a labelled
thread counts as tainted. A Code tool row whose result was outside content
carries the tag "Outside content", followed by what the Watcher found, in the
warning role; at Full access the tag stays quiet. A Code board card carries a
small mark while the thread is marked, in the warning role when a label was
found. A runtime's own web search or fetch hands its result straight to its model, so
the thread is marked when the call starts and nothing can be withheld. Where the
adapter sees the result text (an ACP agent puts it in the call's content items;
`rawOutput` is never read), it sends an `outside-content-result` event, which
carries the bounded text for the Watcher only: the turn runners run the detectors
over it, journal each label beside the read, and drop the text, so it is never
journaled, shown, or passed on. A label that cannot be journaled stops the turn
as an unmarked read does. Codex's web search item carries `results` (opaque
JSON, codex-cli 0.164.0) when Codex ran a standalone search, and the adapter
hands their string values over on completion; a search the model's provider
runs itself reports `results` as null, so that search is marked but not read.
OpenCode's tool success carries the result as content items (opencode 2.2.0
`Tool.Content`), and the adapter hands over the text items of a call it marked
(`webfetch`, `websearch`, `codesearch`, or a provider-run tool), never a file
item. Both arrive after the model has the page, so the labels inform later
calls rather than this one. The Chat and Work tool rows carry the same "Outside
content" tag as Code's: the turn's tool steps hold the Watcher's labels for a
runtime web tool and for an app-managed tool's result, and a later progress or
result message keeps them. The Judge still never sees the text, only the labels.
The secret guard's list in force is handed to the Watcher and the Judge (see
[Secret guard](secret-guard.md#secret-guard)), so `secret-path-read` is raised for every call
of Octant's own tools that names a protected path, and a refused call's row
carries the tag too. A Work tool row's tag is quiet at Full access, as Code's
is. A client built before a tool step carried Shield's decision reads a Work
turn with a review row as an ordinary completed step: clients decode a host's
answer ignoring fields they do not know (`decodeHostAnswer`), and a contract
test decodes such a turn with the older step shape.

**Build order.** (1) Octant Harness; (2) every runtime through the approval
path; (3) the picker and Settings; (4) the Watcher; (5) safe networks; (6)
the server registry and SSH. Work gets SSH under the rule that
[Work and Code are guarded identically](approvals.md#guardrail-levels-and-strict).
