# Connectors and MCP

[Architecture](../architecture.md#extensions-and-skills) states the system boundary.

## MCP session policy

- External plugin and skill marketplaces (`skills.sh`, npm Agent Plugins, and
  curated static plugin catalogs) are retired. Curated Connectors install
  pinned server packages only on explicit user action, verifying tarball
  integrity before unpacking. Opening Settings does not fetch external catalogs.
- A structured mention cannot install, trust, enable, or elevate anything.
- A curated workspace preset may name skills, and naming is all it does: the
  host reports each named skill's state (in use, installed but not enabled,
  not installed) and installs, trusts or enables nothing.
- A selected MCP server component reaches text, folder and checkout turns through
  the provider's app-managed tool transport. The host resolves the selection
  against the thread's own binding scope, connects the supervised session for
  that scope, offers only the selected tools, and refuses the turn when the
  provider or model cannot carry Octant's tools. A turn starts only the
  sessions of the servers it places (named with `@`, pinned or marked, after
  the effectiveness, Agent access Off and server-thread filters); a session
  the scope already holds is kept, not stopped, so one used last turn is not
  restarted. _Rationale:_ starting every enabled server in the scope made each
  new thread launch every command connector's program once one was marked,
  and a server thread's turn launch programs it could never use.

  **Deferred startup for local stdio servers.** After one cold discovery of an
  eligible local `stdio` MCP server succeeds, `AgentPluginMcpSessionManager`
  keeps a bounded in-memory cache of its complete, validated tool definitions
  (bounded by entry count and TTL, never storing raw secrets, approvals, call
  results, live processes, or thread-qualified tool names). Cache keys bind
  the host, mode, Project, checkout context, server identity (extension,
  package, component, version, digest, configuration entry, server name),
  authentication generation and connector account source, confinement and
  network policy (`strict`, `allowNetwork`, egress hosts, ask-every-call,
  exclusive), and a keyed digest of the resolved launch inputs (`command`,
  `args`, effective `cwd`, and resolved `env`). When equivalence is unknown
  (such as an unreadable checkout context or account lookup), the host runs
  normal discovery. Subsequent eligible threads reuse the cached catalog during
  reconciliation without spawning a process, rebuilding scope-qualified tool
  names, schema validators, and `model`/`app` visibility for the requesting
  scope while the connection view never claims a cached-only server is
  connected. A thread's first actual tool call rechecks eligibility, policy,
  and input equivalence before starting a supervised session (coalescing
  concurrent first calls within that single session and aborting startup if
  every waiting caller cancels), then verifies that the live server's tool
  visibility, schema, and definition digest still match before asking approval
  or dispatching; any mismatch retires the stale cache and closes the session
  without issuing the stale call. Hosted HTTP servers, provider-managed
  servers, explicit reconnect/sign-in flows, Strict confinement, Plan
  approvals, server Projects, and unselected servers stay unchanged, and
  lifecycle loss of trust, authentication invalidation, reconnect, or
  unexpected transport close immediately evict affected cached listings. Below Full access the first
  call to any tool of a server waits for an approval, shown in the open
  thread; that one answer covers all of that server's tools, bound to the
  server's signing key, and a Plan turn is still asked for every call
  (maintainer decision, 2026-11-12; next item). At Full access a tool of a
  trusted and enabled server runs without asking, on a thread marked by
  outside content too
  ([the Full access rule](approvals.md#guardrail-levels-and-strict); maintainer request,
  2026-11-12); a Plan turn on such a thread still asks. Built: the Full access
  rule, and below Full access a server asks once and that answer covers all
  of its tools (next item). The answer is bound to the server's signing key
  for a signed package, and for an unsigned one to its version and digest
  and to the run of updates the host takes from the source the person
  trusted (next item). Who may answer: a local window or a device the host's
  own person paired, alike, for any prompt on a thread it may drive, with the
  same answers, remembering included (maintainer decision, 2026-11-12).
  Built: such a device answers any prompt whose thread still stands in the
  Project the prompt recorded, whichever window, device or host turn raised
  it, and its answer is kept as a local window's is, journaled as the device.
  The three rules below hold for a local window and for every other device
  session (an unproved device, an agent grant):
  - A local window answers its own turns' prompts, and any prompt raised by
    a host-owned turn or by a paired device's turn on a thread that window
    may drive (bound to the Project the prompt recorded; no window binding
    holds a text thread, so every local window may drive one while it is
    still active and in the memory Project the prompt recorded, or in none).
  - Such another device session answers only the prompts its own turns raised, approve
    once or deny, and only while the thread is still active and bound in
    that Project (a text thread: still active and in the same memory Project,
    or still in none). It never sees or answers a local window's, another
    device's, or the host's prompt. `/api/extensions/tool-approvals` is
    forwarded to paired devices as `extension.tool-call.answer-once`; the
    approval service, not the route policy, applies these rules.
  - A prompt raised by a device that is no longer paired (revoked, or past
    its registration's deadline even before the expiry is reconciled) goes
    to nobody else and runs out.

  Any number of those approvals may wait across the host (maintainer
  decision, 2026-11-21; before, a host-wide cap of 32 denied the next call at
  once): a call waits for its answer before its turn can make another, so
  the turns running bound how many wait. An unanswered approval does not expire: it waits in Needs you until a
  person answers it, and a host-run turn with no window (a routine, a goal
  loop) waits there too instead of being refused (maintainer request,
  2026-11-12). Built: an approval has no expiry and holds no timer; it is
  denied only by an answer, its turn stopping, its thread's archive or
  deletion, or its window's authority being revoked, so a prompt whose device
  is no longer paired waits until one of those. It waits as the prompt in
  its thread (`/api/extensions/tool-approvals`), and the pending-requests
  read (Needs you) lists it to everyone this paragraph lets answer it: the
  raising window or device, and, for a prompt a turn raised under the host's
  own scope (a routine's run, a usage-limit resume) or a paired device's
  turn, every local window that may drive the thread (maintainer decision,
  2026-11-13). Each new prompt is also told to the paired phones as an
  approval-needed notification. No MCP tool call runs without a scope: a
  text turn the host sends with no window (a usage-limit retry replaying
  the turn's selections) runs its tool calls under the host's own scope, so
  its prompts wait and are listed the same way; before, such a call reached
  no window and was refused.
  An MCP
  server's launch command starts the server, not a shell the model holds, so
  a stdio server is declared `mcp`, not `shell`. Under **Strict** (and for
  catalog/non-hand-added servers), the deny-default sandbox grants reads around
  the file it launches, not around the interpreter a `#!` line names, so a
  stdio server whose command is a `#!` script is refused before it starts and
  is never reported ready. A script inside the package is refused on any host.
  On macOS a launcher found on the host path or outside the package (`npx` and
  `npm` measured, which fail at exec under the profile) is refused as well,
  with the form to declare instead: `node` as the command and a script from a
  package installed inside the package's own folder
  (`${PLUGIN_ROOT}/node_modules/...`) as an argument; the profile reads that
  folder and not a global install. `uvx`, and `uv` run as `tool` or `run`, are
  native binaries that fail under the profile for a different reason (they read
  `uv` beside them through a Homebrew link), so they are refused by name; the
  working form is a virtual environment inside the package with its
  `.venv/bin/python` as the command. On Linux, Strict stdio MCP servers run
  under Bubblewrap (`--unshare-all`, read-only system and package roots,
  writable plugin data folder, private `/tmp`, and no network or a host
  allow-list CONNECT proxy bridged over a private Unix socket); on Windows they
  run under AppContainer and Job Object confinement (`octant-windows-confine.exe`).

  **Outside Strict (trusted hand-added `stdio` servers).** When a thread or
  host runs outside **Strict**, an explicitly trusted and enabled hand-added
  `stdio` MCP server runs through `ExtensionSupervisor` (`trusted-host-stdio`)
  with host `PATH` lookup and a clean host-toolchain environment (inheriting
  `PATH`, `HOME`, `TMPDIR`, locale, and the server's declared/broker-resolved
  environment without leaking unrelated host shell secrets), so real-world
  launchers (`npx`, `bunx`, `uvx`, `uv tool run`, `node`, `python`, `python3`,
  and `#!` scripts) work without hand-vendoring packages. Outbound network
  stays blocked by default on macOS (Seatbelt `(deny network*)`) and Linux
  (Bubblewrap `--unshare-net`) unless the person explicitly opted that server
  into **Allow outbound network access outside Strict** (`allowNetwork: true`,
  persisted beside the host's generated package directory, never read from
  `mcp.json` or external packages). On Windows, because no network-only wrapper
  exists for arbitrary host-`PATH` launchers, hand-added `stdio` servers with
  `allowNetwork` off remain in offline Windows AppContainer confinement (`.exe`
  only, `reach: "confined-stdio"`), and `nodeExtensionProcessPort` fails closed
  if asked to launch `trusted-host-stdio` on Windows with `allowNetwork: false`;
  opting into `allowNetwork: true` outside Strict runs host-`PATH` launchers
  with `reach: "network"`. Enabling `allowNetwork` marks the server's reach as
  `network`, so outside-content tainting and Octant Shield's Watcher apply, and
  Plan access still asks on every call. Switching Strict back on immediately
  closes any relaxed session and enforces full Strict confinement
  (ignoring `allowNetwork`).

  Under **Strict**, a stdio server has no network unless the bundled catalog entry for its
  reserved `connector-<id>` package lists hosts (`egress` on
  `ConnectorCatalogEntry`). The host looks the hosts up from the catalog by the
  folder its own store wrote; a package never names its own, so a third-party
  or hand-added server never gets any. Seatbelt cannot name a host, so the
  process is granted one loopback port (`allowLoopbackPorts`) and the host runs
  a CONNECT-only proxy there for that session (`hostAllowListProxy`): it
  tunnels port 443 to the listed names (`*.example.com` covers names below
  example.com, not example.com), refuses plain requests, other ports, and any
  name that resolves to this computer or a local network, and stops with the
  process. `HTTPS_PROXY` and `NODE_USE_ENV_PROXY=1` point the server at it.
  Such a server is `proxied-stdio` for grants: it can carry what a thread has
  read out in a call's arguments, so on a tainted thread every call asks and the
  answer is single use, exactly as for a network server. Rationale: the
  alternatives were a global network grant (any host) or no network (the
  connector cannot work); a host list the host enforces keeps the confinement
  and the writes limit while allowing the one service the person connected.

- **MCP HTTP session recovery.** A successful initialize and tool listing is a
  connection observation, not permanent service or document readiness. An
  unknown-session HTTP 404, failed network request or unreadable response
  retires that transport and removes its tools immediately. The existing
  transport-close path records the component unavailable without guessing a
  vendor-specific cause. Every Streamable HTTP POST and session cleanup DELETE
  goes only to the configured address and refuses redirects, so a server cannot
  forward a request body, configured header, or session id to another address.
  A normal JSON-RPC application refusal keeps the healthy session, and so does
  a request the host stopped on purpose: it sends `notifications/cancelled`
  for that request id and drops its response. Cleanup is
  best effort, bounded and idempotent; a late call from the old transport cannot
  evict a replacement session.

  The failed call is never replayed: a response can disappear after the server
  committed a write, so its outcome may be unknown. Only a later authoritative
  task selection/reconciliation may initialize and list a replacement under
  the current mode, Project, thread, trust and enablement; another explicit
  invocation is needed to call a tool. Sibling sessions remain independent.
  Reconnecting the same tool catalog changes no task, transcript, draft or
  provider session. When a provider fixes tools at session start, the driver
  compares current external, connector, and non-built-in tool definitions with
  its persisted starting fingerprints before resume. Withdrawing tools keeps
  the native session and host refusal policy, and changes or additions confined
  to first-party built-in Octant tools keep the native session on the tools
  it started with (omitting host lines for uncarried tools and enforcing current
  host policy on every call) so routine Octant updates and posture changes do
  not block saved Codex threads (maintainer decision, 2026-12-09). Adding or
  changing a connector or other non-built-in tool refuses
  continuation. A thread copies the connectors marked **Offer in every new
  thread** when it is created, so marking or unmarking one later never changes
  a saved thread's tool set and never asks for this choice by itself. Text and folder threads refuse before accepting the draft. A checkout thread parks the
  recorded, unsent turn and restores the draft. **Continue with updated tools**
  stands in the composer's pill and explicitly
  sends that draft in a fresh session through the existing bounded, journaled
  conversation text handoff. The previous native session and full task history
  remain preserved; hidden reasoning and tool activity do not transfer, and
  omissions are disclosed. The choice grants no tools or authority, never
  replays a failed call, and is not made by routine dispatch. Drivers report
  this through the provider SDK rather than vendor checks in the host. Legacy
  fixed-tool cursors without definition fingerprints require the same choice
  before offering external or non-built-in tools.

- **Remembered MCP tool approvals.** Below Full access a server asks once
  (maintainer decision, 2026-11-12): the first approval of any tool of an MCP
  or connector server is kept for every tool of that server in that Project,
  so a server asks once and not once per tool. The approval journals a grant
  with no tool name and no listing digest
  (`extension.tool-grant-recorded@1` on the Project's `extension-tool-grant`
  aggregate): it binds the Project, extension, package, component, and
  the package version and digest, so it covers every tool the server lists,
  including one added later under the same digest. The person may narrow the
  answer to the one tool from the card ("Allow only this tool"), which
  journals a grant for that tool in place of the server's. A tool's grant
  binds the Project, extension, package, component, and MCP tool name, the
  package version and digest, and a SHA-256 of the tool's name, description,
  and input schema as its server listed them at connect; the provider-facing
  tool name is not part of it, because that name embeds the thread. A later
  call in any thread of the Project that a grant covers runs unasked,
  under the calling turn's own authority and only while the component is
  effective and selected on that send. Any mismatch asks again, so a changed
  listing is a new question for a tool's grant, and a package update is a new
  question for both kinds except under the same-key rule below
  (`decideExtensionToolGrant` in `@octant/domain`). Both kinds are revoked,
  listed, and forgotten the same way, and the Plan and outside-content rules
  below apply to both. The approval view states what an approval covers
  (`answerCovers`: `server`, `server-on-thread`, or `call`), and the web
  card's choices and copy follow it: "Allow all tools of this server", "Allow
  this server in this thread", or "Approve once". The phone's approval card
  follows the same field with the same three choices and the same sentence
  on what allowing covers, and offers "Allow only this tool" where the host
  keeps the answer (maintainer decision, 2026-11-13; built). The card never
  decides what is kept: for a turn whose answer the host does not keep it
  receives `call` and shows Allow and Deny. The payloads hold
  identifiers and digests, never a call's arguments or result. The host
  compiles that same bounded input schema when the tool is listed; an invalid
  schema, a schema unsafe for bounded synchronous validation, or a duplicated
  tool name omits the affected tool. Each call's JSON must satisfy it before an
  approval is requested, a remembered grant is consulted, credentials are
  resolved, or the server receives the call. Validation never coerces or
  rewrites arguments. An advertised draft-07, 2019-09, or 2020-12 dialect
  selects the matching validator; an absent dialect uses 2020-12, and any
  unsupported dialect omits the tool. A saved catalog Agent access choice
  takes precedence over ordinary remembered approvals and the Full access
  shortcut for that managed component.
  - A grant grows only through that answer from a person, at a local window or a device the host's own person paired (maintainer decision, 2026-11-12). No route, command,
    manifest field, structured reference, tool call, model output, or
    host-owned turn (a routine, a goal loop, a usage-limit resume, a child-run
    delivery) can create one. A host-owned turn in the Project may use one,
    but the prompt it raises covers that one call and records nothing, even
    when a person answers it: nobody chose to send that turn. An answer is
    kept from the local window whose own turn raised the prompt, and from a
    device the host's own person paired, which is that person: it lists and
    answers any prompt whose thread still stands in the recorded Project,
    whichever window's turn raised it, and its answer is journaled as the
    device (maintainer decision, 2026-11-16; built). An unproved device's
    turn may use a grant, and its prompt covers one call and records nothing,
    whoever answers; that device answers only its own turn's prompts, once.
  - When an update signed by the pinned publisher key stays within the
    reviewed capabilities, the host journals the existing trust and switch
    after the update. A remembered grant can carry across versions signed by
    the same verified key. A changed tool listing still asks again. A new
    or missing key or wider authority requires fresh review.
    For local language servers and debug adapters, the host verifies any
    `octant-signature.json` against the received files, name and version.
    An invalid signature or an author-supplied publisher key in the manifest
    refuses the package. Unsigned packages are allowed. The first trust of
    a signed version pins its verified key. A different or absent signature
    clears trust and the switch until the person trusts the new publisher or
    forgets the old one. Only a retained version matching the pin counts as
    verified. The host generates its own MCP server packages without a
    publisher signature.
  - An unsigned package's update keeps the package's trust and its
    remembered tool approvals when the host took it from the source the
    person trusted. The host compares the recorded source
    (`sameExtensionSource`), independently of the version. Such an update of a
    trusted package that may do no more than the reviewed version is
    journaled as `update-kept-from-source` in the same journal append as its
    commit, so a stop cannot keep the update without its notice
    (`unsignedUpdateKeepsApprovals`), and the versions of one unbroken run of
    such updates share an update line: a whole-server grant, a tool's grant
    (its listing still compared), and a marked thread's answer given to one
    version of the run hold for the later ones (`readUpdateLine`). The
    installed card then shows an **Updated** notice with the previous and the
    new version, both digests and the date, and **Roll back to v…**, one
    press that selects the previous version again and journals its trust and
    the switches it had (`rollback-package` with `restoreTrust`, honoured
    only for the version the notice names; the previous version's files are
    the retained copy every update keeps, verified before use). A roll back
    ends every remembered approval of the package, as any roll back does,
    so the server asks once more afterwards. It asks again, as before: when
    the package was not trusted, when the update may do more, when the
    source differs (every install path derives a package's identity from
    its source, so a different source is a different package and a new
    install), and wherever a key exists or existed, where the key rule above
    decides. The first signed update of a package the person trusted
    unsigned is such a case (`updateAwaitsPublisherTrust`): no key is pinned,
    so the key on it is one nobody accepted. That version loses the
    package's trust and its switch and does not run; the installed card
    shows the key's fingerprint and says that trusting the source pins it,
    and **Trust source** is the person's one confirmation, journaled with
    the pin in the same append. From then on a same-key update keeps trust
    and approvals, and another key or a removed signature is held for its
    publisher. It is not lighter than a changed key because a first
    signature proves nothing about who made it; the unsigned version's
    approvals do not carry to it, so its server asks once more.
    Accepted risk: whoever controls the trusted source, or the path to it,
    can publish an update that runs under approvals already given. What
    bounds it: the notice, the one-press roll back, the ask a server still
    gets once per source and per marked thread, the asks no grant spares
    (Plan, a tool the catalog marks ask-every-call), the capability check
    that holds a wider update, and the confined launch
    ([threat model, AC7](../security/security-architecture-threat-model.md)).
  - A Plan turn is asked for every call, and the answer covers that call
    alone. A text thread outside a Project remembers a grant for the
    account (maintainer request, 2026-11-12): the same events with no
    Project, on one fixed account aggregate
    (`EXTENSION_TOOL_GRANT_ACCOUNT_AGGREGATE_ID`). Only a thread outside a
    Project uses an account grant; a Project's thread keeps to its own
    Project's grants, so an answer given in text threads never spares a prompt where
    a Project's files and shell are in reach. An answer that asks to be
    remembered where it cannot be is refused and the call keeps waiting.
  - Below Full access, on a thread that has taken in outside content, a grant holds for a
    stdio server, which Octant launches with no network and writes limited to
    its plugin data (a stdio server a catalog entry gives listed hosts is not
    one: it asks like a network server). A network (HTTP) server's tool asks once per thread and
    server after the mark, then runs for the rest of that thread, because its
    arguments can carry out what the thread has read and one answer says the
    person accepts that for this server (maintainer decision, 2026-11-12).
    That ask is Strict's: outside Strict the mark adds no question and the
    remembered grants decide as before it (built).
    A Project's or the account's grant does not spare that question, and
    every MCP result marks its thread, so a network server asks once more
    after that thread's first tool result. The answer covers no other
    thread: it is journaled as a recorded approval that names the thread
    (`threadId` on `extension.tool-grant-recorded@1`, on the Project's or the
    account's aggregate), for that server and that package version and
    digest, so another marked thread is asked for itself and a host restart
    does not ask this one again (maintainer decision, 2026-11-13; built). It
    binds the package as a whole-server grant does, so it holds across an
    update the same key signed or the same source supplied, and any other
    update asks the thread again. Uninstall, rollback, and withdrawn trust
    end it along with the stored grants, by the same revocation and the same
    journal-order rule, so trusting or installing the same version again
    does not revive it. Settings does not list it among remembered
    approvals, because it spares no prompt anywhere else.
    A server's JSON-RPC application error is a result for this boundary too: its
    bounded message is marked, watched, and framed as outside content before the
    provider reads it. Host validation, transport, authentication, cancellation,
    and timeout errors remain host-authored and do not taint the thread.
  - Disabling the plugin or component, archiving the Project, or switching a
    mode off leaves grants stored and unused. Uninstall, withdrawn source
    trust, and rollback revoke them (`extension.tool-grant-revoked@1`), so
    installing or trusting the package again restores nothing. The
    revocation is a second append after the lifecycle commit, so a grant also
    stops standing when its extension's latest uninstall, rollback, or trust
    withdrawal is later in the journal than the grant, whether or not the
    host stopped before appending the revocation; Settings does not list it
    and a call asks again. A person
    revokes one through `/api/extensions/tool-grants`, which
    lists and revokes and has no request that adds a grant. Settings ›
    Permissions lists them by Project with Revoke, a whole server's grant as
    "All tools of" that server and the account's under "Text conversations outside a
    Project", and the prompt offers "Allow only this tool" to a local window
    and a device the host's own person paired (maintainer decision,
    2026-11-12; no other device session is offered it).
  - This covers only the tools Octant itself calls. An MCP server that a
    provider runtime starts from the person's own configuration (for example
    a Codex folder or checkout thread using `~/.codex/config.toml`) is called
    inside that runtime, is never seen by Octant, and stays under the
    runtime's own approvals.
- Core capabilities (browser/computer use, tests, Apple validation, approvals,
  memory, subagents) are app-managed and provider-neutral; no core capability
  depends on an optional extension. Computer use is destination-shaped: the
  host reports whether a screen exists, and an adapter performs
  observe/execute/cleanup. A host with no destination reports the capability
  absent and refuses actions as a value rather than throwing.
  Thread-leased disposable Linux desktops, their provider seam, artifact
  transfer, and verified lease teardown are in scope for the first preview
  (design accepted on 2026-10-26), in
  [Disposable desktops](disposable-desktops.md). The lease contract,
  the `desktop-provider` seam with its conformance suite, the host lease
  service, the host-local provider (a virtual X display in a dedicated
  Bubblewrap launch, Linux only), artifact transfer, a checkout send's binding
  of `octant_computer` to one of its thread's leases, the folder and checkout dock's
  Desktop tool, a folder or checkout Project's stored desktop recipe with its settings
  editor (where a local window or a device the host's own person paired enters
  the key a cloud recipe's provider reads, kept only in the host credential
  store's desktop-provider namespace), and E2B, the first of the two named cloud
  providers (E2B and Cua
  Spaces), are built; Cua Spaces, reached through the person's local Cua daemon, is
  designed (accepted on 2026-10-27), and its local-daemon port and its driver
  for a Space on this computer or on another of the person's computers that
  the recipe names are built and
  offered, with the maintainer's live smokes still owed; see
  [Cua Spaces desktop provider](disposable-desktops-cua.md).
  A driver whose provider runs a daemon on this machine reaches it only
  through the host's daemon port: one Unix socket under the home of Octant's
  user that the host checks for symlinks and other owners before connecting,
  only the methods the driver declares, and no header the driver supplies.
  Octant stores no credential for such a provider: its daemon holds the
  person's sign-in, a recipe names one of the driver's placements instead,
  and a lease records the daemon it used so teardown goes through that same
  daemon. A cloud driver reaches its provider only through the host's
  HTTPS port, which sends nothing outside the hosts the driver declares and
  attaches the person's key from the credential broker's
  `/v1/desktop-provider-credentials/*` namespace itself; a person confirms
  every desktop that bills or runs off this machine while the setting
  "Confirm each billed desktop" is on, which it is by default (maintainer
  request, 2026-11-12). Billed desktops
  are off until a person, at a local window or a device they paired at Full,
  sets a monthly spend cap; each
  billed lease is estimated from the recipe's hourly cost before it starts
  and refused if it would pass the cap, and no agent can change the cap
  ([Cua Spaces: C5](disposable-desktops-cua.md#expiry-and-teardown-when-the-daemons-host-may-die)).
  A host lists E2B, and Cua on Linux and macOS, from its first start; a recipe
  can name either, and a provider whose setup is missing (no credential store,
  or no Cua daemon running) is listed as needing setup and refuses every start
  ([Disposable desktops: offered providers](disposable-desktops.md#recipe-storage-keys-and-offered-providers)).

### Connector apps

A connector's tool may name an interactive app: a page of the MCP Apps
extension the same server serves at a `ui://` address. Octant keeps the app
with the call and draws it under the tool row
([Tool-call records](thread-data.md#tool-call-records) holds the store).

- **Address and audience.** The MCP client keeps, for each listed tool, the
  app address its `_meta.ui.resourceUri` names when that is a `ui://` address
  of at most 4,096 bytes, and the audience its `_meta.ui.visibility` lists
  (`model`, `app`, or both; a tool that names none is offered to both). A tool
  is read-only only when it marks itself `annotations.readOnlyHint: true`. A
  tool offered to apps alone is left out of the model's tool definitions, and
  a model call of it is refused as unavailable.
- **Page read.** After a call of such a tool succeeds, the host reads the page
  with one `resources/read` on the same session, inside the call's timeout,
  and never connects or signs in for it. Only an address a listed tool named
  is read. The page must be content of type `text/html;profile=mcp-app` and
  at most 5 MiB of UTF-8, checked on the text's length or the base64 blob's
  length before it is decoded. A page over the bound, of another type, or that
  cannot be read keeps no app; the call's result stands either way.
- **Page kind.** An app page is its own page kind. It is never passed through
  the HTML import (`importCanvasHtmlPage`) or held to the import bounds
  (maintainer decision, 2026-12-07).
- **Declared domains and permissions.** The client keeps the connect,
  resource and frame domains the page's `_meta.ui.csp` declares, at most 32
  of at most 256 characters each, and the subset of `camera`, `microphone`,
  `geolocation` and `clipboardWrite` its `_meta.ui.permissions` names.
- **Outside content.** Reading the page records an ingestion
  (`sourceLabel: "mcp-app"`, `contentReference: "mcp-app-<digest>"`) and so
  marks the thread, although the model never reads the page. A refused
  ingestion keeps no app.

- **Capability.** The client declares the MCP Apps extension
  (`io.modelcontextprotocol/ui`, `text/html;profile=mcp-app`) when it
  initializes a session, so a server that offers its app only to such a
  client names it.
- **Who sees it.** `POST /api/canvas/connector-app-run`
  `{ mode, threadId, turnId, toolCallId, run, platform, scheme?, pairedPage? }` answers a
  local window or a paired device that may read the thread, checked as the
  thread's transcript read is, and only where the call's step carries the
  stored page's digest. It answers the row's facts (server, address, size,
  left-out parts, Strict, permissions, declared hosts) and, with `run`, a
  single-use ticket for the page on the `design-page` path the gateway already
  forwards. The request names a step; it never carries a page. Only a remote
  device's session may ask with `platform: "mobile"`. A local window or an
  agent grant asking that way is answered unavailable. Only a paired phone
  can request `pairedPage: true`. Outside Strict, an app whose connect,
  resource and frame domains name more than 32 distinct hosts is answered
  unavailable on every platform, since the desktop routes at most 32 and a
  policy that named more would run the page everywhere but there.
- **Drawing.** The page is served as stored with the bridge, a host-written
  adapter that answers `ui/initialize` with the theme, the inline and
  full-screen display modes, the frame's width, the platform and the locale.
  The adapter reports changes in theme and display mode through
  `ui/notifications/host-context-changed`, including when a pending request
  returns the app inline. Send only the changed fields. Keep the page and
  outstanding approvals alive, without reissuing calls or results. An inert
  data island holds the call's input and result.
  The adapter delivers them once, omitting any part left out, passes
  `tools/call` to the host and rejects unsupported requests. The sandbox is
  `allow-scripts allow-forms`; the policy adds the declared domains and
  nothing else, and in Strict no network
  ([Canvas HTML frames threat model](../security/canvas-html-frames-threat-model.md#frame-tiers)).
  A `*.` wildcard domain is not named: the desktop routes exact names only,
  so a subdomain is not declared on any platform.
  The frame's `allow` attribute names exactly the declared permissions.
- **Gate.** The app runs as soon as its page loads (maintainer decision,
  2026-12-07). In Strict it waits behind **Run** and its policy names no
  domain. A browser frame is not network-contained, as for a running design
  (a page that navigates itself or opens a WebRTC peer is not held by its
  policy), and the Strict note says so; the desktop app's prototype host is.
  **Stop**
  sits outside the frame. The row names the server and says the app is
  outside content.
- **Retry.** If the connection drops while reading a saved app, requesting
  its page ticket or fetching its paired document, the row offers **Retry**. This reads the saved app again
  under the current permissions and checks Strict before opening a new page.
  If Strict turns on while the ticket is in flight, wait for **Run**.
  Closing the row discards pending answers. A refusal from the host keeps
  its explanation. Retry never repeats the original tool call or a request
  the app made.
- **Desktop app.** The page runs in the prototype host, never in a frame of
  the app's renderer, and is asked for with `platform: "desktop"`. A page with
  no declared host, and every page in Strict, runs in the no-route host; one
  with declared hosts runs in a prototype host process started for those
  hosts, once the main process has judged that each resolves only to public
  addresses (a host that leads to this machine or the local network refuses
  the app); the host's resolver pins each to one judged address and answers
  nothing else, and its proxy is direct for them alone. The host grants only
  the declared permissions
  ([Canvas: design block](canvas.md#design-block)).
- **Phone.** Opening a tool call in a text, folder or checkout thread starts its app in a private
  WebView under the same gate. Folded calls start no WebView. With
  `pairedPage: true` the phone redeems a single-use ticket through
  `GET /api/canvas/design-page-document` on the authenticated device
  connection, including a pinned connection or relay. Only the device that
  requested it can fetch the page. A browser navigation, the public page
  route and a second fetch all fail. A paired ticket never falls back to an
  unauthenticated load. An older host can still serve its original ticket
  directly when reachable and trusted by the WebView.
  The local shell loads at `about:blank`, without an address or ticket. It
  embeds the app as an opaque `srcdoc` frame with scripts and forms. The
  host puts the same content policy before any app markup. The iframe
  enforces the sandbox and delegates only declared features. The shell
  relays calls from that frame with a per-mount identifier kept outside the
  app. This distinguishes shell messages when Android reports the same
  address for child frames. The shell returns answers and display changes. On a second load it removes the frame and the phone stops the app.
  The WebView shares no cookies, has no file access and opens no windows.
  Native camera and microphone prompts and location remain subject to
  platform permissions. Inline, the page scrolls within 360 points. Full
  screen keeps the same WebView alive. **Stop** stays outside that view.

- **An app's tool calls.** The adapter turns the app's `tools/call` into an
  `app-call` message `{ id, payload }` (payload at most 512 KiB) and the
  surface answers it with `app-result` `{ id, payload }` (at most 2 MiB). A
  page may have at most 16 calls waiting; the 17th is answered
  `too-many-at-once`. The browser takes a call only from its app frame, the
  desktop's preload forwards it only from a page opened as a connector app,
  and the phone as above. The surface asks
  `POST /api/extensions/app-tool-calls`
  `{ mode, threadId, turnId, toolCallId, name, inputJson }`, which the remote
  gateway forwards as it forwards `connector-app-run`. Unlike that read, the
  call can change things through its connector, so it carries no catalogued
  remote action: a device paired at Approve and steer or Read only, an unproved device and an agent grant are refused before the route runs.
  The host checks, in order, and refuses with the first that fails:
  `not-allowed` (a local window or a device the host's own person paired at
  Full, that may read the thread; never an agent grant), `app-unavailable`
  (the step carries no kept app), `connector-not-connected` (no live session
  of the same package version and digest), `tool-not-offered-to-apps`,
  `input-invalid` (the tool's input schema), `declined`, `timed-out`,
  `failed`, and `result-too-large` (a result over 2 MiB less room for its
  wrapping).
- **Approval.** Outside Plan, a tool that declares itself read-only runs without
  a prompt. Every other app call needs **Allow once** or **Decline**, including at
  Full access. In Plan every app call asks, because the declaration is the
  server's own claim and Plan is read-only. A Google connection that can write is
  refused in Plan, as it is for the agent, also when the thread moved to Plan
  while the card waited. The level is the thread's own as it stands, not that of
  a turn still running. A card holds at most 64 KiB of input, so a longer call
  that has to ask is refused as `declined` with no card. A script can initiate a call without a person's gesture. To check
  authority on the host before any side effect, no thread or connector grant
  substitutes for the person's decision on this call.
- **Stopping.** When the app's caller stops waiting (Stop, the view closing,
  the request withdrawn), the host sends the server MCP
  `notifications/cancelled` for that request id alone and keeps the thread's
  connector session for the model's calls. Over stdio the request's waiter is
  dropped, so a reply that still comes is read and discarded; over HTTP the
  request's own response is dropped, and every other request keeps its own.
  No transport needs closing for it. A call the server leaves unanswered past
  the tool timeout still retires the session, as a model's call does.
- **Record.** Each call runs under a fresh turn id in the tool effect ledger,
  as a model call does. Its result is outside content: it records an
  ingestion (`sourceLabel: "mcp-app-call"`) and the Watcher reads it; a
  refused ingestion answers `failed` although the call ran.
- **An app's other requests.** The adapter turns the app's `resources/read`,
  `ui/message`, `ui/update-model-context`, `ui/download-file`, `ui/open-link`
  and `ui/request-display-mode` into an `app-call` whose payload is
  `{ request }`, a read, message, note, save, link or display-mode request,
  under the same 512 KiB, 2 MiB and 16-waiting bounds. The page is told it may
  read its server's resources, open links, save files, post a message and
  leave a note. The surface answers a link and a display mode itself and asks
  the host for the rest with `POST /api/extensions/app-requests`
  `{ mode, threadId, turnId, toolCallId, request }`, which the gateway
  forwards as it forwards an app's tool call and which, like it, carries no
  catalogued remote action, so only a device paired at Full reaches it. The
  host first checks the caller and the kept app as it does for a tool call
  (`not-allowed`, `app-unavailable`). Every host request, even after a turn
  finishes, requires a live authorized connector session for this thread,
  mode, Project, scope and package version and digest. The stored result
  stays viewable after disconnection. An app cannot connect, sign in or
  reach another server. Navigating away from its page stops the app.
  - **Read a resource.** Any address on the app's own server, through a live
    session of the same package version and digest
    (`connector-not-connected` otherwise), inside the tool call timeout, at
    most 2 MiB (`result-too-large`). It never asks: it reads what the server
    already serves the app. The result goes back to the page, never to the
    model, and records an ingestion (`sourceLabel: "mcp-app-resource"`) the
    Watcher reads, so the thread is marked as holding outside content. A
    stopped read is cancelled as a stopped tool call is, keeping the session.
  - **Post a message.** Asks every time on a card that shows the whole text
    and offers only **Allow once** and **Decline**; on allow the host sends it
    as the person's message to the thread, as the composer does. Text only, at
    most 16 KiB (`too-large`); empty is `input-invalid`, and a send the thread
    refuses, as it would refuse the composer's, answers `not-now`. The ask and
    its bound protect "Authority is checked on the host before any side
    effect": the page's script can click for itself, a message starts a turn,
    and the card shows the whole text, so the person allows exactly what is
    sent.
  - **Leave a note for the model.** Never asks; it reaches the model only as
    outside content, which the person's own guardrails already govern. Text
    only (structured content is kept as its JSON text), at most 16 KiB
    (`too-large`). Each call keeps one note: the next replaces it and an empty
    one removes it. As for a message or a save, a note from an app whose
    connector session is no longer active for the thread is refused
    (`connector-not-connected`), under "Authority is checked on the host
    before any side effect": a connector the person disabled or removed
    writes nothing into the thread. The note is kept in the host's store
    ([Thread data: connector apps](thread-data.md#connector-apps)), records an
    ingestion (`sourceLabel: "mcp-app-note"`) under the connection it came
    from, as the app's call results and reads do, before it is kept, and every
    later turn of the thread, on a text branch or checkout fork too, sends the
    thread's notes as one context block framed as outside content, the apps'
    words and not the person's, newest first and at most 64 KiB of them
    together: past that the oldest notes are left out of the turn, though
    they stay kept. A note from a connection whose agent access the person
    turned Off, or whose connector is disabled or uninstalled, is not sent
    while it stays so. Both bounds keep what every later turn sends
    unseen small, under "a spend ceiling the person set holds at every
    level"; the total holds four of the largest notes.
  - **Save files.** Asks every time on a card naming each file and the
    server, with only **Allow once** and **Decline**, under "Authority is
    checked on the host before any side effect": saving writes to the
    person's disk. At most 8 files, so the card names every file the person
    allows, under the same hard line. Each is either bytes the page sent (so
    at most the 512 KiB call) or a resource on the app's own server, read
    only after the person allows it and at most 25 MiB. That bound is the
    maintainer's, set with this save rule; it keeps each file whole in the
    host's memory and protects no hard line. A file's name keeps only its
    last path part, without control or text-direction characters, leading
    dots and spaces, or trailing dots and spaces, at most 255 UTF-16 units
    without splitting a character, and a Windows device name (`CON`, `LPT1`,
    with or without an extension) gets a leading `_`; a name left empty is
    `download`. So the card names the file as it is saved. The host returns the bytes; nothing is journaled. The browser and the desktop save through the
    platform's own download in the app's window; an iPhone hands each file
    to the share sheet from a cache file it deletes afterwards, and Android
    asks for a folder in the system's own picker and writes the files
    there. One save holds at most 25 MiB across all its files: the host
    holds every file of a save at once, base64-encoded in one answer, and
    without a total eight files of 25 MiB would be buffered together. Like
    the per-file bound it is a memory bound on the host and protects no hard
    line; it equals one largest file, so any file the per-file bound allows
    still saves alone. A paired device receives at most the gateway's 32 MiB answer, so over the gateway a save is bounded by its own per-file and total bounds, up to about 24 MiB as base64 (maintainer decision, 2026-12-13).
    Both are refused with `too-large`: before the ask when the page sent the
    bytes, and for a server's file after it is read and before the answer is
    built, each read bounded by what is left of the save.
  - **Open a link.** Only `http:` and `https:` addresses without credentials
    (`input-invalid` otherwise), and only while a click in the app is current
    (within 5 seconds, with the frame focused in a browser; a touch within 5
    seconds on the phone), else `not-now`, under "nothing leaves unless the
    person sent it": the app cannot send the person to an address on its own.
    One click or touch opens at most one link: the browser's `window.open`
    uses up the click's activation, and the desktop and the phone spend the
    click or touch when they grant a link. On the phone a touch that moves
    more than a tap's 10 points is a scroll and opens nothing; a scroll the
    system takes over before the view sees the finger move still counts as
    one touch.
    The desktop opens it in the default browser, the browser in a new tab with
    `noopener,noreferrer`, the phone with the system's link handling. The phone shows the address and asks
    **Cancel** or **Open link** before leaving the app.
  - **Full screen.** On desktop, web and phone the person can expand a running app
    from its own toolbar and return to the same page without reloading.
    A request from the app itself requires a recent click inside the frame.
    Both paths leave the app inline while an approval waits or another app
    fills the screen.
    Any card that appears, **Escape** (in a browser the app's page holds the
    keyboard, so the host's adapter in the page asks to return inline), focus
    leaving the app, **Stop** or the **Exit full screen** control returns it
    inline, so an app can never cover
    a card that asks, under "Authority is checked on the host before any side
    effect". Android Back also returns the same app inline.
    Picture-in-picture is answered inline. The page is not told when it
    returns inline.

## Connectors and user-added MCP servers

**Connectors and user-added MCP servers.** A person connects an MCP server
from **Settings › MCP servers** without writing a package: Add MCP server
takes a command Octant starts (with arguments, environment, and optional
outbound network opt-in outside Strict) or an address
it connects to over Streamable HTTP (with headers). Environment values
belong only to a command and headers only to an address: the dialog keeps the
two lists apart and submits only the selected transport's, and the request
contract refuses a command carrying headers or an address carrying
environment before anything is written, so a value meant for a local process
never reaches a remote server. `UserAddedMcpServerStore` writes the server's
`mcp.json` in a host-owned folder under the data directory and registers it
as `user-added`. The host continues to read existing servers and connectors
from that store. This internal format grants no general package import.
The activation ladder, per-call approvals, remembered grants, outside-content
rules and confined launches still apply. By default the route sends
`install-package` with `trust` and `enable` and journals the install, trust
and each switch separately. **Add only** in the dialog sends
`installOnly`, which installs the server and leaves Trust and Turn on as the
person's own steps (maintainer decision, 2026-11-13; built). Only a local
window or a device the host's own person paired may add one
(`/api/extensions/user-servers`; maintainer decision, 2026-11-12); an unproved device and an agent grant cannot. A value the person
marks secret never enters the package: the host stores it in the credential
broker's own namespace for these secrets (`/v1/mcp-server-credentials/*`, the
`mcp-server-credential` Keychain service or Secret Service attribute) and the
package carries `${OCTANT_SECRET:<id>}` in its place. The session manager
fills references in at launch, only for a package the host's own store of
generated folders vouches for by source reference (the installed manifest's
source kind is rewritten to `plugin-package`, so it cannot be the authority),
so a third-party package can never name a secret; a reference the broker
cannot answer fails the launch rather than starting the server with a blank.
Uninstalling the package removes its folder and every secret it referenced,
and an add that fails before the package is installed removes them too, so a
retry with the same name is not blocked. Refusals travel as typed results
(HTTP 200) like every other extension command, so the dialog shows the host's
own sentence.
On a host without a broker the add is refused when it carries a secret, with
the Octant app named as the way to do it. One sign-in in Octant reaches every
agent that can carry Octant's tools, and no token is written into those agents'
own files. **Found on this computer** ("Found
on this Mac" on a macOS host). The same [page](#mcp-servers-page) lists MCP servers
other agent tools on the host already know, read-only, from the documented
files those tools write: Claude Code (`~/.claude.json`, a Project's `.mcp.json`),
Codex (`~/.codex/config.toml` `[mcp_servers.*]`), OpenCode
(`~/.config/opencode/opencode.json(c)`, `mcp.servers` or OpenCode 1's `mcp.<name>`),
Grok Build (`~/.grok/config.toml` `[mcp_servers.<name>]`), Gemini CLI
(`~/.gemini/settings.json` `mcpServers`, `httpUrl` for Streamable HTTP; `url` is
SSE and is left out), Google Antigravity (`~/.gemini/config/mcp_config.json`,
`serverUrl` or `url`), Kiro CLI (`~/.kiro/settings/mcp.json`), Mistral Vibe
(`~/.vibe/config.toml` `[[mcp_servers]]`), GitHub Copilot
(`~/.copilot/mcp-config.json`), Devin (`~/.config/devin/mcp_config.json`),
Qwen Code (`~/.qwen/settings.json`, same `httpUrl`/`url` split as Gemini CLI),
Kilo (`~/.config/kilo/kilo.json(c)`, OpenCode-shaped `mcp`), Kimi Code
(`~/.kimi-code/mcp.json`), Cline (`~/.cline/data/settings/cline_mcp_settings.json`,
`type: streamableHttp`; an omitted type on a URL is SSE and is left out), and
Pi (`~/.pi/agent/mcp.json`). Project copies of those files are read for
Projects Octant knows. A server several tools already know, with the same
command or address and the same environment and headers, is one row that names
every source. Distinct connections that share a name stay separate. The
listing is read-only. The person adds each server explicitly. Octant never
writes to the other tools' files itself
(the one way it changes an account's own tools is below). Claude Code's file is
read for the person's own folder and for the folder of each Claude account
Octant runs. A configuration
larger than 256KiB is left unread, except Claude Code's, which also keeps its
history there and is read up to 8 MiB. The listing names each item
by an opaque id and shows a command line or address, never a path or a
value. Adding a found server is the same act as Add MCP server: `${VAR}`,
`{env:VAR}`, and the tools' token variables are filled from the host environment
only in a value the broker can hold (an environment value or a header), and that
value is marked secret so it goes to the broker. A variable in the command,
an argument or the address is never expanded, so no host value reaches the
listing or the saved package; the row names it (`unsupportedPlaceholders`).
A variable the environment lacks is named on the row rather than invented
(`needsValues`). The server refuses to add either kind before writing
anything, and the row's switch is held with the reason beside it; the person adds such
a server by hand. Active local folder and checkout Projects' root `.mcp.json` files
are read the same way (`origin: "project-mcp-json"`, carrying the Project's
name, symlink-confined inside the Project root, bounded at 256 KiB): listing
starts nothing and grants no authority, and turning its switch on imports
the server through the normal user-added server path (secrets in the credential
broker, refusing unresolved placeholders in command/args/url and refusing
silent overwrite). Legacy `.codex-plugin` and `.claude-plugin` folder package
importing is retired; Claude Code and Codex run their own native plugins when
_Run as itself_ is on. **Tools on a Claude Code or Codex account.**
**Settings › Claude and Codex** lets the person add or remove an MCP server, a plugin marketplace, or a plugin
on one Claude Code or Codex account by running that program's own commands
against the account's own folder (`claude mcp add|remove`, `claude plugin
marketplace add|remove`, `claude plugin install|uninstall`; `codex mcp
add|remove`, `codex plugin marketplace add|remove`, `codex plugin add|remove`;
the lists come from `claude mcp list`, `claude plugin list --json`,
`claude plugin marketplace list --json`, `codex mcp list --json`, `codex plugin
list --json`, and `codex plugin marketplace list --json`, read from the
installed Claude Code 2.1.314 and Codex 0.164.0). This is the single exception
to "Octant never writes to the other tools' files": the file is still written
only by the provider, never by Octant, and the rule that follows holds. **The
person reads the exact command first**, as the shell-quoted command line with
the account's folder variable and a `<secret>` placeholder, plus a plain
sentence on what it adds, and chooses Run this command once; `plan` returns a
plan id and a random confirmation token, `apply` runs only that plan with its token, once,
within the time set in Settings › Limits (`toolingCommandConfirmMinutes`,
ten minutes by default, up to a day; maintainer decision, 2026-11-21), in the
window that asked, and refuses when the account or
its folder changed since (`changed-plan`), comparing the command written out as text when its turn comes, not a hash. **The person only**: every step
needs a local window's capability or a paired device's session (maintainer
decision, 2026-11-12; a request forwarded from a device the host's own person
paired is taken, and one from any other device is refused,
`not-a-local-window`), and no agent tool or route reaches
it, since an agent holds neither. **No shell**: the program is started with
an argument list, every value is validated first (names are
`[A-Za-z0-9][A-Za-z0-9._-]{0,63}`, a web address must parse as http or https
without credentials, a marketplace is `owner/repo`, an https address, or an
absolute folder path, nothing may start with a dash where a name or source is
expected, length is bounded, and no control character passes), a value after
`--` is one argument whatever it contains, and the scope is named (`user`) on
every Claude Code command so the account changes and not the folder Octant
happens to run in. These commands are the program's own management commands, run once after the person confirmed the exact command, not a provider runtime turn, so they sit outside the runtime confinement matrix and its gate; the runner module is named for that (`providerToolingRunner`) rather than as a provider process. The child gets a minimal environment (the account's folder
variable and the same pass-through list the account's launch uses, no inherited
provider keys), no input, a 45 second limit for a list and 120 seconds for a
change, and 64 KiB of output, scrubbed of the secret before it is returned or
logged. A successful list reads only standard output so a warning on standard
error cannot corrupt a valid provider response. Failed lists and change
commands retain diagnostics from both streams.

For an enabled Codex HTTP server that reports `not_logged_in`, the person can
review `codex mcp login <name>` in that same account and choose **Continue in
browser**. Codex opens the browser on the computer running Octant and handles
the callback and credentials. The same 120 second limit applies. Octant
withholds command output even on failure because it can include a private
sign-in link. Refresh the server list to see the current sign-in state.

**Secrets**: neither program takes a secret on its command line safely
(`-e`, `--env`, `-H`, `--oauth-client-secret` are arguments other programs can
read), so Octant passes no secret that way. A plain environment setting or
address is checked on a best-effort basis: a name that says secret, token,
password, credential, key or authorization, a value or query parameter that
looks like a key, or an address with a user name is refused, but a value that
carries no such sign cannot be told from an ordinary one. The one exception is Claude Code's
OAuth client secret, which its `--client-secret` option reads from the
`MCP_CLIENT_SECRET` environment variable: the value is held in the credential
broker's namespace for MCP servers under the plan id until the person runs the
command, given to the child through that variable only, and removed after the
run, when the person cancels, or when the plan expires (a timer deletes it even
if the window is gone; a host that stops in that window leaves the entry until
the plan id is deleted, because the broker does not list its namespace). For Codex only the name of the variable it reads
a bearer token from is accepted, never the token; a plain setting that looks
like a key is refused. **Journal**: `provider.tooling-applied@1`, its own
single-event aggregate, names the provider, the account, the command kind, the
name the person gave, whether it succeeded, and whether a secret was used;
it carries no address, argument, value, or secret. **What stays forbidden**:
hand-editing a provider's config files, running a command the person was not
shown, doing it from an agent or from a device that does not act as the host's
person, passing a
secret on a command line, showing a command whose text can differ from what runs (control,
format and line-separator characters are refused in every value), accepting a marketplace's own install command for
the person (the program's `--yes` is never passed), and any command the
installed version lacks (the section says so and offers nothing). A tool added
this way lives in the provider's own folder, so it reaches an Octant thread only
while that account runs as itself ([Key providers run as
themselves](provider-registry.md#driver-policy-catalog-and-accounts)) or at Full access; the panel says so and links to
that switch, with the account opened. A plugin that comes with Claude Code
(its marketplace is `builtin`) is listed without **Remove…**, and the host
refuses to plan its removal; a command that fails says which change did not
happen and what to do next. Rationale: the maintainer asked for a GUI to add tools to Claude
Code and Codex per account; the provider's own commands are the supported way
to change those files and keep them valid across versions, a shown command
with a one-time confirmation keeps the person's authority over what runs, and
an argument list with validation closes the shell-injection and
option-injection routes that a free-text command would open. Listing runs `claude mcp list`, which asks Claude Code to health-check each
configured server, so a list can take several seconds and starts the person's
own servers.

### Project overrides (Default · Always offer · Only with @)

Each active folder or checkout Project can override how an installed non-bundled
connector or plugin is offered, from one shared 3-way control (**Default** ·
**Always offer** · **Only with @**) rendered under **Use in a Project** on both
its MCP server row in **Settings › MCP servers** and its installed Connector
detail in **Settings › Connectors** (directly below **Offer in every new
thread**). Older hosts whose listing omits
`overrides` keep **Default** and **Always offer** working through the legacy pin
command and disable **Only with @** with an explanation.

- **Default (`inherit`)**: uses each thread's original offer (captured in
  `offeredExtensionIds` when the thread was created).
- **Always offer (`pin`)**: offers the package on every folder or checkout turn in
  that Project without typing `@`. Whole-package semantics still apply (if any
  component in the package is ineffective, the package is skipped), and a model
  that cannot carry Octant's tools skips Project pins just like inherited offers
  (explicit `@` still refuses).
- **Only with @ (`suppress`)**: hides inherited `offeredExtensionIds` in that
  Project so automatic offers stay out of the turn's tool catalog, while
  explicit `@` still places the exact named component(s) once under normal
  permission, trust, Agent-access, model, server-Project, Strict, Plan, and
  approval checks.

Overrides are journaled on the per-Project `extension-project-pin` aggregate
using `extension.project-offer-changed@1` (`mode: "inherit" | "pin" | "suppress"`),
while `extension.project-pin-changed@1` stays frozen (`pinned: true -> pin`,
`pinned: false -> inherit`). On the wire, `/api/extensions/project-pins` keeps
`pins` pin-only and adds optional `overrides` (`pin` and `suppress`); a legacy
`{ kind: "set", pinned: false }` unpins `"pin" -> "inherit"` and preserves
`"suppress"`. Only a local window or a device the host's own person paired at
Full sets an override; memory and archived Projects are refused. Archiving a
Project preserves its overrides; purging a Project erases its
`extension-project-pin` journal events and projection rows in the same
transaction. Uninstalling a package clears both `"pin"` and `"suppress"` rows
everywhere.

Placement precedence on every folder or checkout turn (and in composer sign-in
notices, thread diagnostics, and `octant_connectors`) is computed by one shared
passive read-only planner: (1) explicit `@` selections, (2) Project `"pin"`
overrides, (3) `thread.offeredExtensionIds` minus explicit, pinned, Project
`"suppress"`, and offers invalidated by a reinstall. Uninstalling a connector
and reinstalling a different package or account under the same deterministic
extension id increments its installation generation so older threads' historical
`offeredExtensionIds` are not silently reactivated without renewed intent (a
Project pin or explicit `@`). A Project override grants nothing: Agent access,
remembered approvals, server-Project transport checks, and Strict still govern
every call. A text thread has no Project and no Project overrides.

**Thread connector visibility and `octant_connectors`.** Every thread carries an on-demand **Connectors** popover inside **Thread info**,
backed by passive read-only `POST /api/extensions/thread-diagnostics`. Reading
diagnostics never starts, probes, connects, polls OAuth, opens an approval,
writes the journal, or prunes session caches; runtime state is inspected strictly
for the thread's own authority scope, current package identity, desired target,
and auth generation so sibling threads never bleed in. While a turn is running,
the popover separates **Active turn** (an immutable snapshot frozen when the
turn began, plus live runtime status if the connection drifted mid-turn) from
**Next turn** (source, eligibility, host-authored block reasons, fixed-tool
continuation note when relevant, cached tool names, or _"Eligible · tools known
after first connection"_ when the cache is cold). The popover links directly to
**Settings › Connectors**, offers inline 3-way Project overrides only when
`canEditProjectOverride` is true, and mounts sign-in controls strictly on click
(never eagerly when opening the popover) only when `canSignIn` is true. Both
capabilities are true only when the caller acts as the host's person; restricted
and read-only devices inspect threads they can reach with edit and sign-in
controls withheld, and outside agent grant sessions are refused.

Attended text, folder and checkout lead turns (never child runs, host-owned/routine
turns, or restricted devices) also receive the narrowed `octant_connectors`
platform tool. `inspect` returns only thread-relevant, host-redacted connector
eligibility and reasons (never unrelated disabled, untrusted, or
Agent-access-Off installations, other Projects, sibling threads, raw commands,
paths, URLs, headers, secrets, or unfiltered stderr). In attended folder and checkout
turns, Plan-safe `suggest` accepts either 1 Project override change or a strict
1-for-1 substitution (1 effective removal plus 1 effective addition), records an
ephemeral expiring window-scoped proposal with zero config mutations, and surfaces a
proposal card above the composer (`POST /api/extensions/project-offer-proposals`).
Confirmation checks caller authority and scope revocation before consuming,
revalidates active thread/Project binding, extension existence, installation
generation, package identity, signed-in account binding, and exact aggregate
revision via a conditional batch append (no blind retry on conflict). Proposals
expire automatically and clear on window revocation, Project archive, or host
restart.

**Offer in every new thread.** The connector detail carries one
switch under Agent access, off by default (maintainer decision, 2026-12-14).
The MCP servers page carries the same switch in the details of every server
Octant itself runs, a connector or one the person added, and offers the choice,
off, in the question that turns on a found server and in Add an MCP server.
A server added by hand has no Agent access or earlier connector data to set, so
the Agent access route answers it for the mark alone and refuses the rest; its
tools ask as they did.
When it is on, every thread created afterwards, including
a text branch or a folder or checkout fork, starts with that connector or server as if the
person had named it with `@`. The mark is journaled as its own aggregate per
connector (`extension.new-thread-offer-changed@1`) and projected like pins.
The creating service copies the marked ids into the thread
(`offeredExtensionIds`, inside the thread's own `thread-created` event), and
every later turn reads that copy rather than the marks, so turning the switch
on or off never changes a thread that already started; a thread journaled
before marks existed has none. Each turn places the copied ids as pins are
placed, against the same catalog and only while every component is effective,
so a disabled, removed or signed-out connector is skipped rather than failing
the turn; a connector pinned and marked is offered once, and one named with
`@` keeps exactly the components chosen. A folder or checkout thread whose model
cannot carry Octant's tools starts without its marked connectors rather than
refusing every turn because of them, and so does a text turn on such a model.
A moved text thread starts with none.
The mark grants nothing: Agent access and approvals decide every call as they
do for `@`, and a connector whose Agent access is Off is not offered at all
(nor is a pin of it). Only a local window or a device the host's own person
paired changes the mark, through the Agent access route; every device that
reads the extension snapshot sees the marked ids (`newThreadOffers`) and shows
the switch disabled. Uninstalling the connector forgets its mark, so a
reinstall starts unmarked; disabling it, withdrawing trust, signing out or
setting Agent access Off keeps the mark, and turns skip it until it is usable
again. _Rationale:_ the choice is captured at creation so a running thread's
tools stay what its provider session started with, which is what keeps a saved
Codex thread from asking to continue with updated tools; a connector that was
not usable at creation and becomes usable later joins at that later turn, as a
pin or catalog change does.

**Connectors on a server.** A folder or checkout thread in a Project on a server
may use connectors reached over an address (hosted MCP servers), named with
`@` or pinned (maintainer decision, 2026-12-14). The host tells them apart by
the installed server entry: an address (`url`) counts, a command does not, and
an entry it cannot read counts as a command. The call runs from this computer
through the same supervised session, with this computer's sign-in, the same
approvals and the same Agent access choice; nothing runs on the server and no
secret reaches it. The tool's answer goes to the runtime on the server, which
may keep it in its own session history there. A named skill, command
connector, or other plugin part refuses the turn, saying that those run a
program on this computer; the composer's `@` list mirrors the rule. The
rationale and the hard line the refusal holds are in
[Server Projects](server-projects.md#threads). Only a local window or a device the host's own
person paired sets a pin; any other paired device
may read the list. Uninstalling a package forgets its pins everywhere.

**Where a package works, in its details.** Each installed server's details say in words where it works, derived from the same data and rules the host applies
at activation: the manifest's modes, narrowed per binding to the components that
`isExtensionComponentModeSafe` allows there, and the provider families it
names, or every provider when it names none; a package with MCP servers adds
that a provider which cannot carry Octant's tools refuses a turn that selects
them. The sentence never claims more than the activation ladder would grant.

**Connectors view.** **Settings › Connectors** lists and searches bundled Connectors, connected MCP servers, and
read-only local discovery from Project `.mcp.json` files and other agent tools
on this computer. It adds no external network fetch when opened. Each item shows its source, provider and one next step: a connector that is not installed shows
Connect (Add key… when the vendor issues a key), a found server
shows Review or Add to Octant, and an installed item shows its state only when the state tells
something (needs trust, off, blocked, on). The authority level, taken from the
capabilities its components declare (instructions low; tool servers, network,
browser, apps and agents medium; files, commands, screen control,
credentials, hooks, other apps and Apple tooling high; a connector is medium
and says which host receives requests), is stated in full in the detail. The
list names a high level in words, and gives every other level to assistive
technology. The page offers a small hand-picked set of Featured connectors from
the bundled list (`featuredConnectors`), so it shows offline. The set is fixed.
A connected connector stays in it and shows its state (it also stays under
Installed); narrowing to not installed shows only the featured ones that are
not connected. The page then groups what is installed, the available connectors
by category and the tools found on this computer. Search shows a single list,
and an item's name opens its detail. Everything installed is always shown, and
items awaiting a decision (blocked, awaiting trust, not connecting) lead.

Connectors and the MCP servers page open the same detail for a catalog connector.
GitHub and Linear also stand on **Settings › Integrations**, where Octant itself reads
their issues and pull requests; a connector gives the same service's tools to agents. Each
place says so and opens the other. The detail states its reach before the person confirms Connect and
collects the key or starts the sign-in the entry requires. Select another
credential option for GitHub or Airtable from that service’s detail. An
installed connector offers sign-in and connection recovery there. Connecting
installs, trusts and turns on the package as one act, from the Octant window
of the host or a device the host's own person paired (maintainer decision,
2026-11-12).
The detail keeps the authority statement in view before the person connects.
The steps Install, Trust and Turn on are offered
only for a server where each is still a press of its own, since Connect does all three.
Found tools and blocked items open the MCP servers page, which keeps their flows.
A connector with a bundled mark shows it (`connectorLogos.ts`; each is a
CC0 Simple Icons path with its source recorded beside it and noticed in
`PROVIDER-LOGOS-LICENSE.txt`); one without a clear source and licence shows no
logo. Rationale: install belongs where the person decided to.

**Connectors catalog.** **Settings › Connectors** shows a
bundled, first-party list of hosted MCP servers (`connectorCatalog` in
`@octant/domain`), each with a name, one line, a category, search keywords,
the vendor's own address and setup page, and how it is reached: sign-in
through the MCP authorization flow, a key the vendor issues sent in one
header, or nothing. The `connector-catalog` job in
[Maintenance](../../.github/workflows/maintenance.yml) runs
`bun run connectors:probe` weekly and on demand to check every address and
setup page. The probe stays out of pull-request checks and the app. Fix or
remove a failing entry in the catalog.
For the six Google Workspace services, the probe checks public
`server/discover` and `tools/list` responses without a credential.
Discovery never grants permission to call a tool. Nothing is fetched
to show the list. A remote browser's disabled
Connect action names the local-host requirement, describes the
service's sign-in/app-registration/key requirement, and links to the concrete
host-window setup steps. It never implies that a browser can complete that flow. Connect makes an
ordinary user-added server for the entry's address and then starts the
sign-in, or takes the key (kept in the broker like any user-added secret),
or just connects. The add request carries the entry's id; the host accepts it
only for an id in the bundled catalog at that entry's own address, and names
the package `connector-<id>`, a name it refuses to a hand-added server.
A generated package's installed source reads `plugin-package`, so the
extension API marks each
package its store of generated folders vouches for (`addedInSettings` on the
package state); the mark comes only from that store, never from the
package. The view recognizes a connected entry by that package name on a
marked package, never by a display name or the name alone, so neither a
server a person happened to call "Linear" nor an old unverified package
named `connector-linear` shows as Connected or receives its sign-in. An installed
card for a marked package is titled with its one server's name, the name the
person typed or the connector's own, and says "Added by you" or "Connector"
instead of the generated slug and "Plugin package". The add's answer names the package it
created (`addedPackage`), and the sign-in starts on that package rather than
on whichever one a snapshot diff shows. An entry is listed only after a probe showed the address
behaving as its kind claims (a sign-in server: 401 with resource metadata,
an authorization server with PKCE S256 and either dynamic registration or
a verified registered-client setup); a vendor without a supported client
setup is listed as a key entry or not at all. The shared registered-client
foundation does not itself add vendor entries or promise their eligibility. Hide keeps an entry out of
sight on this computer and Show hidden brings every entry back; that
preference lives in the renderer's storage, since it changes nothing on the
host. Connecting works from the Octant window on the host or from a device the host's own person paired, like Add MCP server (maintainer decision, 2026-11-12).

**Agent access for a catalog connection.** The connector detail holds one choice for the installed route.
**Allow** covers supported tool calls in eligible interactive tasks, limited
by the connection's credential and scopes and the task's own authority.
**Ask** requests approval per call, including at Full access. **Off** removes
the connector from managed tool discovery, closes its sessions and withdraws
pending approval; a connector set to Off is never offered by a Project pin or
by **Offer in every new thread**. An in-flight write may have completed and needs checking
before any retry. Plan, Strict, Project bounds, and service approval still
apply. A device the person paired at Full access is that person, so its turns
use Allow as a window's do. A routine, another turn the host runs as itself, a
device paired below Full access and a device whose approval is not proved
cannot, and ask each time. Unsaved choices use the existing tool approval policy.

The host journals the connection's extension and component IDs, the saved
choice, a binding digest and the actor. The digest binds the catalog route
and package to the verified account and scopes or to the opaque consent
grant when account identity is unavailable. Reconnecting with the same
binding keeps Allow. Changed consent, scope, package, stored key or an
uninstall, rollback or trust withdrawal holds a stale Allow until the person
chooses again. The Settings route validates the binding and revision and
admits only the host's person. Credential values and connector content stay
out of these events.

The same detail lets the person choose Allow, Ask, or Off for each
destination provider account. Off is the initial choice. The host records
the binding behind each managed connector result before a model receives
it. Before sending text, summaries or context to another provider, the host
checks the conversation's bindings, including history through the selected
turn of a branch, fork, or checkout merge-back. A thread mention checks the
destination before sharing its source snapshot across provider accounts.
The receiving thread retains the snapshot's connector binding digests for
later handoffs, even when the source changes or its outside-content warning
is cleared. A Side Chat checks the source
snapshot before sharing it across provider accounts. It identifies the
source account from the transcript's recorded answers, and retains the
source receipt for later handoffs. A continued session can refer to its
unchanged snapshot without transferring it again. Allow
authorizes future transfers on the same binding. When at least one binding
requires Ask and all others permit sharing, a message the person sends can
wait for one approval from a local window or a person-paired device. The
answer covers the pending transfer and expires if the relevant history,
destination or policy changes. It grants no standing access. An automated
send can use standing Allow. With Off, the person can review their choice
or start a fresh conversation. When earlier MCP data has no provable
connection, a fresh conversation is required. Clearing the
outside-content warning preserves the recorded binding. This check
protects the [authority boundary](../architecture.md#overview-and-principles) for data
leaving the host.
An entry that needs an app the person registers also carries numbered
`setupSteps`, shown beside Client setup before sign-in: the vendor's part,
worded only from what the entry and its linked guide already say, then
Octant's part (the callback address, the client ID, an optional client secret
linked from a password manager, Save, Sign in). The steps never name a vendor
screen the catalog cannot vouch for; the guide link stays the authority for
those.

**Composio.** The catalog lists Composio's hosted MCP server
(`https://connect.composio.dev/mcp`, probed 2026-11-12: 401 with resource
metadata, an authorization server with PKCE S256 and public dynamic
registration) as one sign-in entry. It is how a person reaches Gmail, Google
Drive and other apps whose vendors offer Octant no client of its own: the
person signs in to Composio, and Composio holds the vendor sign-ins. That is a
different custody from every other entry: Composio stores those credentials
encrypted on its servers, and the content the agent reads or writes passes
through them, so the vendor's own authorization never reaches the broker.
Composio documents its standard cloud as US hosted and determines its
retention. The entry discloses that path before sign-in. The sign-in grant to
Composio itself lives in the credential broker like any other. Zapier likewise
discloses that requests and results pass through Zapier and that the
configured apps and actions determine reach. The saved connection choice and
the task's authority apply to these gateway routes. No Composio API key
entry exists: the sign-in covers personal and organization accounts alike,
chosen on Composio's side.

**Local command connectors (Jottacloud).** A catalog entry may be a program Octant
runs instead of a hosted address (`auth.kind: "command"`). It names one npm
package by exact version and registry integrity, the entry file inside it, fixed
non-secret environment, one secret value, the hosts it may reach (`egress`, see
the stdio paragraph under extensions), and tools that ask on every call. The
person's Connect sends the entry id and the secret only; the host rebuilds the
command from the catalog and refuses a request whose command, arguments or
environment differ, so a renderer or paired device cannot make Octant run
anything the catalog does not name. Connect works from the Octant window on the
host or from a device the host's own person paired, as for any other connector.

- **Install.** With **Package downloads** off, the host refuses the download
  before contacting npm. Otherwise it downloads that exact tarball from the
  registry and checks it against the pinned integrity. Only on a match does
  the bounded tar reader unpack it into the generated `connector-<id>` folder's
  `node_modules`. The host runs `node` on the entry file there. No `npx`, no install scripts, no
  dependency resolution at run time: the package ships one bundled file, so the
  pin covers everything that runs. The pin is exact; a new version is a catalog
  change, reviewed like any other. `bun run connectors:probe` checks the pin
  still exists on the registry. The host needs `node` on its path; when it is
  missing the launch fails with the usual component reason.
- **Secret.** The one-time login token the person pastes goes to the credential
  broker as `${OCTANT_SECRET:<id>}` like any user-added secret. Jottacloud's
  server reads it only while its token store is empty, so after the first
  start it is never used again; Octant leaves it in the broker (removed on
  uninstall) rather than rewriting the package.
- **State.** The server's token store is `${PLUGIN_DATA}/tokens.json`: inside
  the plugin data folder the sandbox already confines writes to. Uninstalling
  stops the package's processes and then removes that folder
  (`removePluginData`), so a reinstall starts with no login. A second process on
  the same store would refresh the same token and revoke the session, and the
  host starts one process per thread scope, so this connector is `exclusive`:
  while one thread's process runs, another thread's start is refused with a
  message that it frees up when that connection closes. Sharing one process
  across scopes is a later change.
- **Approvals.** The server starts read-only (`JOTTACLOUD_READ_ONLY=1`); the
  catalog does not turn write tools on. `delete_file` and `create_share_link`
  are listed as ask-every-call: they publish or remove data, so no remembered
  approval covers them even in a Project, and the answer approves one call.
  Every other tool follows the ordinary `proxied-stdio` rules.

Rationale: a registry-pinned bundle was chosen over `npx` (a launcher the
sandbox refuses, resolving dependencies at run time) and over a GitHub source
(no committed build output to pin). Residual risk: the pin trusts the package
publisher's account at the time of pinning, and the server can read and change
the roots it is given (`/Sync` by default); the egress list and per-call
approvals limit where data can go and what is deleted or published.

**Asana setup.** The catalog uses Asana’s `https://mcp.asana.com/v2/mcp`
endpoint. The person creates an MCP app in Asana, registers Octant’s callback
and links its client secret in Client setup. The connected account's access
determines which tasks and projects the server can reach. A saved catalog
connection at the older address is marked blocked and offers removal in
the same detail before setup for v2. See
[Asana’s setup guide](https://developers.asana.com/docs/integrating-with-asanas-mcp-server).

**Atlassian and Airtable setup.** Both non-featured entries use the existing
MCP PKCE sign-in, generated-package activation and credential broker. Atlassian
uses `https://mcp.atlassian.com/v2/mcp`; its path-scoped issuer, published DCR and
S256 metadata were checked on 2026-11-06. A Cloud account and organization
permission for the client are required; site restrictions and IP allowlists
still apply. Do not switch a failed connection to a legacy SSE endpoint.
Airtable uses `https://mcp.airtable.com/mcp`, with the exact origin resource
`https://mcp.airtable.com` advertised by its protected-resource metadata. Only
that exact transport has this resource alias; arbitrary sibling paths and
queries retain exact resource matching. Its issuer advertises S256, public DCR
and metadata-document identities. Shared Client setup also supports a manually
registered public client and retained exact callback before separate consent.

A separate Airtable personal-token entry sends a broker-held Bearer token at the
same vendor endpoint. The person limits scopes and selected bases/workspaces in
Airtable; OAuth selection and the vendor's third-party integrations page control
OAuth base access. The catalog and the Connectors page do not invent a list of accessible
bases from a credential: authorized task tools report accessible resources, and
permission errors remain visible. Read-only tokens omit write scopes. Revoked
OAuth credentials follow normal refresh/reconnect without tool replay; a missing
or revoked PAT is replaced explicitly through the existing key flow. An admin
may need to allowlist the integration. No vendor CLI or extra authority is
required for either HTTP connector.
Sources: [Atlassian setup](https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/)
and [Airtable setup](https://airtable.com/developers/agents/mcp/getting-started).

**HubSpot setup.** The non-featured HubSpot entry uses the vendor's Streamable
HTTP address `https://mcp.hubspot.com/` and opens the shared registered-client
setup before separate account consent. A person creates a HubSpot MCP connector,
registers the exact retained callback, and links its client secret through the
existing broker. The public discovery checked on 2026-11-06 advertised resource
and issuer `https://mcp.hubspot.com`, PKCE S256, `client_secret_post`, empty scope
lists and no dynamic registration. No fixed scope list is invented: permissions
are chosen in HubSpot consent and depend on the person's account. Consent can
permit reads and writes; task activation and tool approvals still apply.
Subscription, user permissions and Sensitive Data settings affect tool and object
availability. Setup does not prove authenticated tool readiness. After consent,
use `get_user_details` in an authorized task to inspect the reported access;
expired or revoked grants follow existing refresh/reconnect without replaying a
failed tool. No HubSpot-hosted registration service or shared app secret is added.
Source: [HubSpot MCP setup](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-the-remote-hubspot-mcp-server).

**Local Paper setup.** Paper is a local MCP server, separate from the hosted
connector catalog. The Connectors page includes one bundled setup entry that adds an
ordinary generated user-added package at `http://127.0.0.1:29979/mcp`, with
no headers or OAuth. The add request carries `localSetupId: paper`; the host
accepts only that exact loopback address without credentials and reserves the
`local-paper` slug. The host computes its `localSetupId` only from its generated-package registry
and the exact stored MCP configuration, and strips every package-supplied
claim. An older hand-added package with that name and a different address
therefore never impersonates it. The local
window confirms adding, trusting and enabling through the existing Add MCP
server flow. Project/task selection, effective activation, provider capability
and ordinary MCP approvals remain authoritative; discovery or setup grants no
extra authority. Opening the page does not start Paper, run a command,
contact its local server or read a document.

Paper's official setup documentation, reviewed 2026-11-02, recommends its
Desktop-installed CLI: copy the absolute executable path from Paper's MCP
panel and pass `mcp` as the argument. That CLI can list tools while Desktop is
closed, but reads and writes require Desktop running with a file open. Under
Strict, Octant's app-managed stdio runtime has no network/Desktop grant, changes
HOME to plugin data, and refuses launcher scripts, so it does not run that CLI.
Outside Strict a trusted server the person adds by hand runs with the host's
`PATH` and `HOME`, and may be given network, as [Connectors and user-added MCP
servers](#connectors-and-user-added-mcp-servers) says. The Connectors page
selects Paper's still-supported local HTTP path, which Paper serves while a file
is open. A person configuring a provider's own native MCP setup may use the
vendor-recommended CLI under that provider's existing authority instead. If the
CLI is unavailable, the local HTTP setup does not need it. No hosted OAuth
endpoint or client registration is a prerequisite.

Installation is not a readiness check: the page says the connection is
unchecked and guides the person to open Desktop and a file, then retry in their
task, restarting the agent session when the provider needs to reload tools.
An unavailable component keeps its actual activation/policy reason; the view
never guesses whether Desktop is closed or a file is missing. The vendor does
not document distinct protocol errors for those states, so this setup performs
no document-reading tool call or invented CLI status probe. Actual native
Desktop/file recovery and a representative tool read/write require the native
environment and remain separate acceptance evidence. Source:
[Paper MCP documentation](https://paper.design/docs/mcp).

**Sign-in to a hosted server.** A user-added server reached over Streamable
HTTP shows Sign in under its component in Settings. One sign-in in Octant
reaches every agent that can carry Octant's tools; no token is written into
those agents' own files. The host decides which
components those are: the installed package's source reads `plugin-package`
like any other, so the host recognizes its own package by the source
reference its store of generated folders holds, and Settings asks the host's
sign-in status for each MCP server component (`not-applicable` shows
nothing) rather than reading a source kind. A host without the credential
broker still answers `not-applicable` for every other component and names
the missing broker only for a server that could sign in. The host runs the MCP
authorization flow as the protocol lays it out: a bare request to the server
answers 401 and names its protected resource metadata (RFC 9728, or the
well-known path when the header names none), whose `resource` must be the
server's own canonical address, or a server could obtain a bearer meant for
another API and receive it on connect; that names the authorization server;
its metadata (RFC 8414, or the OpenID discovery document) must name that
same issuer, names the endpoints and must allow PKCE with S256; Octant
uses the locally configured application registration when one exists for
that exact resource and issuer. Setup is a `configure-client` request from a
local window or a device the host's own person paired (maintainer decision, 2026-11-12) on the existing `/api/extensions/sign-in` route;
it accepts only a generated hosted MCP server at that resource, and does not
begin consent or alter an existing account grant. Safe registration metadata
lives separately from account grants in the existing MCP sign-in state file,
so sign-out and ordinary restarts retain the registration. The shared component
control offers **Client setup** independently of **Sign in**. Only that explicit
setup action discovers the issuer and available authentication methods and
prepares a retained, copyable exact callback; it neither dynamically registers
an app nor starts consent. **Save client setup** rechecks the discovered resource,
issuer and token endpoint and the prepared callback and refuses changed bindings.
While the button is unavailable the dialog says why beside its answers, and a
missing entry is named under its field on saving. It accepts a registered public
ID or an advertised HTTPS metadata-document identity. A
confidential client chooses an item reference in an already linked secret store,
using the same broker pointer validation and MCP credential namespace as a
server's secret header; the host creates the opaque reference, and no raw
secret or caller-created reference is entered in this form. An unavailable,
locked or missing item refuses the save. Saving an unchanged identity can keep
its existing secret reference; replacing the registration does not rewrite an
existing account grant or replay consent. Setup is refused during a pending
sign-in. Setup and consent mutations are ordered per resource; ordinary bearer
reads and other resources do not wait on interactive discovery or secret lookup.
A broker Begin holds that per-resource order for at most twenty seconds; a later
answer naming an attempt is cancelled, so an unanswered Begin cannot block
sign-out, setup or removal of the server.
Shared-state mutations and rollback use one short commit queue and owner-only
atomic file replacement. Broker deletion never holds that global queue. Before
linking, a fresh client-secret UUID is reserved durably in the same state file;
committing the registration consumes the reservation atomically, and removing
the last owner transfers its UUID to a retirement reservation in that same
commit. No setup changes while any component using that resource awaits
consent. Terminal consent removal also checks the last pointer owner.

At most 256 distinct owned or reserved client-secret UUIDs may be tracked;
existing owners remain usable at the limit, and another secret is refused
before provisioning. Both pointing and deletion wait at most ten seconds.
A lost or uncertain point reply may precede a late broker set: no clear or
absence reply can settle it, so its UUID remains reserved. A definitive original
point completion after timeout may only retire the pointer, never configure an
app or start consent; another explicit Save uses a fresh UUID. Only a definitive
reply from the original clear releases its reservation; an uncertain outcome
is retained across restart and is never silently evicted, replayed or accepted
as a new setup reference. Relinking an external item always creates a fresh
UUID. The bounded operator recovery procedure in the Plugins and skills guide
requires stopping host and broker, proving each retired pointer has no owner,
and deleting that exact scoped broker item before removing its reservation;
sign-out does not promise to repair uncertain cleanup. A superseded pointer
stays while any registration, retained grant or pending attempt references it.
Late bearer replies cannot mark or attach a replaced grant. A pre-registered
client supplies its public client ID and an exact callback
`http://127.0.0.1:<configured-port>/oauth/callback`. A metadata-document client
uses an HTTPS document URL as its public client ID only when issuer metadata
advertises `client_id_metadata_document_supported: true`. If no setup exists,
Octant registers itself as a public client (RFC 7591,
`token_endpoint_auth_method: none`) naming a loopback callback whose port it
chose first. Then the host OAuth runner runs
its ordinary PKCE flow under the `mcp-authorization` dialect, which sends the
server's canonical address as `resource` (RFC 8707) on authorize, exchange and
refresh, binds the chosen port, and accepts an empty scope list.

The closed `slack-mcp-user` wire dialect is one explicit exception to transport
and OAuth-resource equality: only `https://mcp.slack.com/mcp` maps to resource
`https://mcp.slack.com`. Its issuer is exactly `https://mcp.slack.com`, its
authorization endpoint is `https://slack.com/oauth/v2_user/authorize`, and its
token endpoint is `https://slack.com/api/oauth.v2.user.access`. Configuration,
discovery, broker descriptors and persisted grants retain and check the
transport/issuer/resource/endpoints independently; the origin is never a
wildcard for bearer delivery. The dedicated endpoints cannot fall back to a
generic dialect for another transport or resource. Apart from the exact Airtable
transport-to-origin alias described above, other MCP servers keep exact
transport/resource equality.

The observed dedicated metadata advertises `client_secret_post`, not public
`none`, Basic or dynamic registration. A supplied registered app therefore uses
its broker-held secret with that advertised method; general public-PKCE docs
do not establish public-client compatibility for this metadata. Only
`search:read.public` is selected, and it must be advertised: no read/write scope
union or implicit write grant is requested. The broker independently checks
that selected request scope. The dedicated response's `token_type: user`
describes the grant identity; this dialect interprets it as the HTTP Bearer
scheme. It checks `ok`, refuses malformed/non-user success, keeps only bounded
error categories, and retains the closed dialect and its binding across
refresh and ordinary restart. Documented revoked/expired/invalid-refresh
errors ask for sign-in again, while rate limits and service outages retain the
grant for a later attempt. Ordinary MCP token interpretation is unchanged.

A registered Slack app must explicitly retain `redirectHostname: localhost`
with its fixed callback port before Begin. The exact URI is
`http://localhost:<port>/oauth/callback`; an older registration without that
choice retains its `127.0.0.1` meaning and must be updated explicitly, never
silently rewritten. The broker binds both `127.0.0.1` and IPv6-only `::1` at
that same port without DNS or a wildcard listener. Either bind failing refuses
the attempt and closes any partial listener; it never picks another port or
claims that one family suffices. The callback must arrive from loopback with
the exact localhost Host authority, method and path. State, PKCE and any
reported issuer remain bound to the attempt. Success, denial, timeout and host
close release both listeners, including a bind completing after host close.
Every other dialect keeps its existing loopback callback policy.

A broker status read has a ten-second bound at the HTTP client and service
boundary. Timeout or transport failure is unknown status, not proof that the
consent/exchange ended; its owner must be retained for a later explicit status
check or cancellation. A late response to the expired read does not become a
new sign-in result. The renderer's MCP sign-in fetch/body has its own
thirty-second caller bound, aborting where possible and ignoring a late answer
even if an adapter ignores abort. This does not assert that a host operation
stopped or that a setup save failed; an unknown save is checked by reopening
setup. Other extension RPCs keep their existing policy.

Completed MCP grant sign-out first retains an unusable cleanup owner in the
existing sign-in state. A broker failure or ten-second cleanup-stage timeout
keeps that reference and offers Finish signing out; it cannot begin replacement
consent or attach a bearer meanwhile. Only confirmed broker deletion and a
persisted local removal complete sign-out. Application registration remains.
A late response to an expired cleanup wait cannot silently complete the action.
If writing the intent fails, the running host refuses use and retains the
original owner rather than deleting its broker grant; a failed disk write does
not claim durable intent across restart.
An owned generated package cannot be removed while a completed sign-out owner
awaits cleanup: finish signing out first, so its existing retry control remains
reachable. During an admitted removal, new explicit sign-out is refused by the
same package gate; internal post-removal cleanup keeps its existing order.
This does not revoke an established grant early or change uninstall ordering.

Grant replacement, sign-out intent and a proven revoked/expired grant retire
the existing session manager's authentication generation for only that
extension/component, across its task scopes. Tool indexing and desired sessions
are removed before transport cleanup, whose wait is bounded to ten seconds.
An already resolved task-tool closure and a held approval recheck the current
record before dispatch. Old initialization, transport-close callbacks and late
call completion cannot reinstall or retire a replacement session. Calls already
dispatched may have completed and are never replayed; their late result is not
adopted as current authenticated content. Unrelated components stay usable.
Only later authoritative task reconciliation initializes and lists again with
the current broker grant; Settings does not probe tools.

### MCP servers page

**Settings › MCP servers** is one list of every MCP server an agent in Octant can
reach. Each says where it runs and where it comes from, its state in one word and what it
needs, if anything, and has a switch. The name opens the details: the command or address, the names of the
tools an open connection listed, when the host last saw it connect, sign-in, Use in a
Project, Remembered tool approvals, Revoke trust and Remove. A connector's details open the
connector's own dialog for sign-in and access.

- **Groups.** **On**, what needs a person first; **Off**; **Started by** the programs that
  bring servers of their own; **Found on this computer**. **Add MCP server…** adds one by
  hand, and the page says so when none is installed. The page reads the states again every five
  seconds while it is in view.
- **Off** sends the same `set-plugin-desired` command as before, or
  `set-component-desired` for one server of a package that holds several. The host stops
  the server, and its tools are gone from every thread from the next tool call. Its settings,
  sign-in and remembered approvals stay.
- **On** sends the switches back. A server that is not trusted is off whatever was asked
  for it, and turning it on asks for trust first, naming the command or address. Turning on
  a found server is the same act as Add to Octant and asks the same way. A server that
  cannot run holds its switch, with the reason on the row, unless all that is wrong is
  that it failed to start.
- **How a thread gets one.** On alone puts a server in no thread. The On group and each
  server's details say it in one sentence: a thread gets it when the person names it with
  `@`, uses it in the thread's Project, or offers it in every new thread. The last is a
  switch in the details, described under **Offer in every new thread** above.
- **Remove** takes the server out of Octant with its settings, stored keys, sign-in, Project
  choices and remembered approvals, so the same name can be added again. A removal that
  still waits for the server to stop keeps them for the next try.
- **A failed start** is the person's to try again. When a server's command did not start,
  took too long or ended by itself, the host holds it so that no turn keeps starting it. The row
  says Not connecting, what happened, and offers **Try again**. That button, or switching
  the server off and on, lifts the hold and the next use starts it once more, through every
  launch check again. It is the same `reconnect` request as Reconnect, or the switch's own
  command, so only the Octant window on the host or a device its own person paired can do it,
  and the journal records who did (`failed-start-cleared`). The host knows such a hold by its
  recorded reason: the launch check had passed and the process then failed, or a time limit ran
  out. A launch the check refused is recorded apart (`runtime-startup-failed`) and is never
  lifted this way, and any other hold on the same package makes the whole hold stay. A block
  recorded before the two were told apart reads as a refused launch and also stays.
- **Blocked** says what helps. One the host holds back for changed files, a refused launch,
  its trust, a review or a process left from before a restart stays held until it is removed
  and added again, or until its own review is done, and its details name the problem in a
  few words.
- **Reading starts nothing** and grants nothing: no server is started, contacted or signed
  in to for the list.
- **Who may switch.** Only a window or device that may change the server today: the
  Octant window on the host, or a device its own person paired. Any other sees the states
  and a line saying where they are changed, with no switch, command, address or found server.
- **Servers Claude Code, Codex and OpenCode bring themselves** are listed where an account
  runs as itself, from the same files as the found ones. Octant does not know how they are
  connecting, so their word is only On or Off. The switch leaves the server out of the
  sessions Octant starts with Claude Code or Codex, from the next start, and writes none of
  that program's files ([Approvals](approvals.md)). OpenCode's are shown with the switch
  held, since Octant cannot leave one out. Servers a program gets from its own plugins or
  account are not in those files and are not listed, and the page says so for plugins.
  A server in a Project's own file (`.mcp.json` for Claude Code, `.codex/config.toml` for
  Codex) stands here too, with the Project on its line, because the program starts it in that
  Project's threads. One that is installed in Octant as well says so and offers no second copy.
  One turned off that the files no longer name says that only after they were all read.
- **Files that cannot be read.** A tool's file that is there but is damaged or too large is
  named under Found on this computer, with the servers in it said not to be listed. The host
  reads TOML files with its own reader, because it runs where no built-in one exists.

Skill folders live on **Settings › Skills**. The listing (`/api/extensions/connections`, `list`) is composed on the host from
retained facts only: the lifecycle snapshot's switches and blocks, the stored
sign-in record's status read as a reader (a pending attempt reports its last
view and is never polled, so a listing cannot finish a sign-in), the session
manager's memory of open sessions, in-flight connects, failures and the last
successful connect (kept after an idle close), and the installed `mcp.json`
read from disk for the transport. Reading it never connects, signs in,
discovers endpoints or lists tools, so a server no task has used yet reads
Ready rather than Connected. States, most decisive first: Off (package or
server switched off), Needs sign-in (sign-in-again, consent pending, an attempt
whose status or cancellation is not confirmed, client
setup required for a registered-client connector, or a
catalog connector that signs in and has no sign-in while not connected, or a
signed-out server the person typed in by hand, not a catalog connector or
local setup, whose last `initialize` was refused with a Bearer challenge naming
its resource metadata (RFC 9728) at an address discovery reads (https without
credentials, or http on this computer), read by the same parser sign-in discovery
uses on its own `initialize` probe; cancelling a first sign-in keeps that
refusal, since no grant changed; signed out alone is only an offer, since a
hosted server that takes a key or nothing reports it too, and a bare 401, or a
refusal only of the tool list, stays Not connecting), Connecting, Not connecting (the newest fact is a
failed attempt or closed transport, with its reason, or the host holds the server only
for its own failed start), Connected, Blocked (a
lifecycle block such as quarantine for changed files, or a sign-in connector on a host whose
sign-in is refused, such as one without the credential broker), Ready. A server with sessions in several
task scopes shows its newest fact. The connector's row and detail flag a connected server that needs attention with the same
state and reason. A row that needs sign-in offers the existing sign-in
control; a failed row offers **Reconnect** (`reconnect`), which retires that
component's authentication generation, sessions, desired state and failures
in every task scope through the same path a sign-in change uses, so the next
authoritative task reconciliation connects fresh; a task using it elsewhere
connects again on its next turn. A server that runs a command says **Try again** there, and
the same request lifts the hold of a failed start. Reconnect connects nothing itself and never
replays a failed call; it is the person's act, at a local window or a device the host's own person paired (maintainer decision, 2026-11-12; any other device session may read the listing only). Rationale: connecting from
Settings would discover tools outside a task's authority, so the person's
action only clears what blocks the next authorized connect.

A thread says so itself when its next turn would get a server that reads Needs
sign-in, and carries the same sign-in control
([Thread view](thread-view.md#server-sign-in)). The host decides which
servers those are (`/api/extensions/connections`, `thread-sign-in`) from the
thread's binding and id, the selections the next turn would carry, and the `@` names
its draft could not select: the Project's pins (folder and checkout threads), the connectors
the thread was created with because they were marked for every new thread, those
selections and those names, each put through the checks the turn itself makes against the
thread's own activation. It reads the listing of those servers alone, and
says, for each one it names, which of the draft's refused names are that
server's, so the composer selects only those again once it is signed in. It does
not ask the sessions, because a turn drops a
server whose connection failed, the composer refuses it, and a missing sign-in is
what makes it fail. A thread whose turns carry no extension tools (Strict on
Windows, or in folder and checkout threads a model known not to carry Octant's tools) names
none, and a thread in a Project on a server names only servers reached over an
address. The answer is told only to a principal the sign-in routes admit, a local
window or a device the host's own person paired; every other device session is
refused, so it is never shown a sign-in it cannot do. The read writes nothing,
and no address, code or token passes through it: the sign-in and its one-time
relay are the routes below, unchanged.

For an existing host-owned HTTP OAuth session, an approved explicit invocation
checks the exact retained grant owner again before dispatch. Credential access
and refresh each have a ten-second stage bound. A known expired token or a
grant marked after an actual HTTP401 uses the existing broker refresh profile,
then reads access again; an unavailable or still-expired result never falls
back to the session's captured bearer. The owner, descriptor and authentication
generation are checked after awaits. A changed authorization digest retires the
session and tools before sending that invocation, requiring normal subsequent
authoritative task reconciliation. It does not replace headers in place or
probe from Settings. Missing account identity is not guessed from a token or
client registration.

An actual HTTP401 retires the current session and marks only its captured grant
for refresh on a later connection; it never replays the failed tool call.
Ordinary MCP application errors retain their existing behavior. A late old
credential check or401 cannot mark, refresh or retire a replacement. Editing
application setup does not replace the account grant's retained client identity,
issuer, resource or secret binding during refresh.

Completed MCP cleanup uses the broker runtime's existing exact-grant retirement
path, with no invented issuer revocation endpoint. It refuses new access and
refresh for that grant, joins its captured in-flight refresh and any issued
store write, and only then deletes. Unavailable deletion retains retirement and
the local sign-out owner for explicit retry; a caller timeout cannot claim
success while a late write may resurrect a grant. Siblings remain usable.
Runtime retirement is in memory; native failures and process loss do not imply
a durable recovery engine. Changed fixed-tool catalogues use the explicit
conversation continuation described under MCP HTTP session recovery; transport
retirement itself never replaces a provider session.

The authenticated broker also accepts cancellation of a retained MCP PKCE
attempt only under the actor and descriptor recorded at Begin. It takes no
caller-selected grant reference. Cancellation closes that attempt's listeners,
prevents a late token response from creating a grant, and waits for any
already-issued grant write before deleting that exact generated reference.
The network caller and broker cleanup wait each have a ten-second bound;
unavailable cleanup is not confirmed cancellation. Its retained attempt keeps
ownership for an explicit retry rather than replaying an exchange or deleting
before an original write finishes. This ownership is in broker memory, not a
new durable recovery system: broker/process loss and native store failures
still need honest recovery handling. Pending Sign out and the explicit Cancel sign-in control use this result
before dropping their pending owner. An unavailable cancellation stays visible
with a retry action and blocks replacement consent or setup for that resource.
An unavailable/unknown status also retains the pending owner and its secret;
only a confirmed terminal broker result retires it. Check sign-in can explicitly
collect a later confirmed result, or Cancel sign-in can clean up that same
attempt, without starting consent again. Background polling never disables
Cancel, and an operation generation prevents an older poll from restoring a
signed-in or awaiting state after cancellation. A lost host reply retains the
appropriate Check/Cancel recovery actions rather than keeping the control busy
forever. These mutations reuse the existing application-setup resource queue; unrelated
resources and ordinary bearer/status reads stay usable. A host-owned generated
server's uninstall prepares cancellation before its lifecycle removes local
retry access, blocks new Begin during that request, and releases the gate in
finally. Pending cancellation failure leaves the package installed with an
actionable retry; folders/secrets and already-established grants are not removed
until lifecycle removal actually succeeds.

The non-featured Slack catalog entry uses this protected registration route.
An explicit Connect opens the shared app-setup view before account consent;
ordinary Connectors list and status reads do not discover endpoints or
probe MCP tools. Only the exact host-owned catalog URL is accepted, without
inline authorization headers. The reusable app-setup view selects and displays this host-owned callback,
then Save retains the same hostname only after rechecking the shown binding.
A secret-only issuer selects its advertised confidential method rather than
pretending public authentication is available. Save remains separate from
account consent, and cancellation/sign-out retain the application identity. Eligible app registration, consent and a permitted tool read
require separate live verification. This catalog entry is a registration-first
setup path, not proof of live service eligibility or tool readiness. No app is
registered or shared secret shipped by this dialect.

The closed Slack token profile may retain bounded endpoint-reported workspace
and user IDs and granted permissions from `team.id`, `authed_user.id` and
`authed_user.scope` in the existing broker grant and sign-in record. It does not
decode identity tokens or infer account names. Missing values are Not reported;
omission during refresh retains prior values only as last-reported facts.
A newly reported change to a known ID, or an explicitly reported permission set
missing `search:read.public`, refuses the token and durably requires explicit
reconnection without an old-bearer fallback. Malformed present metadata also
fails closed. A bounded broker read after consent first persists grant ownership;
ordinary Settings status reads only retained facts. Actual tools and capabilities
are discovered and approved through the normal authorized task lifecycle, never
a Settings probe.

The separate GitHub OAuth App catalog entry keeps the existing GitHub PAT
entry and its generated package and credential ownership unchanged, even at the
same server address. It uses only the reviewed GitHub.com transport/resource
`https://api.githubcopilot.com/mcp/`, issuer `https://github.com/login/oauth`,
GitHub's exact authorize/access-token endpoints, S256 and a retained exact
127.0.0.1 loopback callback. The callback must include the advertised issuer.
This read profile requires a person-owned registered confidential OAuth App,
with its linked-store secret sent by the broker as `client_secret_post`.
Current GitHub metadata omits token authentication methods; this closed dialect
uses the documented form-body method and refuses contradictory metadata.
Generic method defaults and existing DCR remain unchanged. Resource metadata
must advertise `read:user`; issuer metadata must advertise `offline_access`.
These two selected values never expand to the advertised permission union.
Private repositories, private email, writes, GitHub App installation permissions
and device authorization are outside this profile.

GitHub tokens must include positive bounded access expiry and replacement refresh
material. After every code exchange or rotation, the broker makes one bounded,
redirect-refusing GET to the fixed `https://api.github.com/user` endpoint, with
the newly issued bearer, the required application User-Agent and a documented
REST API version. Only a positive safe integer user ID and bounded reported
permissions survive; login, email, repository and organization data are discarded.
A changed known ID, missing `read:user`, broader reported permissions or failed
post-rotation identity verification requires explicit reconnection without the
old bearer. GitHub's `bad_refresh_token` answer to a refresh also ends the grant
and asks for sign-in again rather than retrying. Omitted refresh permission
fields retain only last-reported facts.
This identity read is part of the authentication transaction, never a Settings
tool probe. The same captured-grant refresh/retirement and task approval fences
apply. OAuth profile success does not prove the MCP server offers useful tools
under these scopes: actual GitHub eligibility, rotation and an approved MCP read
remain separate live acceptance gates, and unsupported tools retain normal
permission/reconnect errors. No application is registered by this entry.

The separate GitHub repositories preset deliberately requests `repo`,
`read:user` and `offline_access` for public/private repository read and write.
Before Save and Sign in, the shared controls disclose that `repo` is broad
repository and related organization-resource authority, not a selection of
individual repositories or an OAuth private-read-only permission. PAT and the
original profile-read entry keep distinct generated packages and local grants.
A host-owned catalog receipt derives this broader profile only from the
registered generated folder's reserved canonical path and verified configuration,
with installed package/version/digest checks. A matching URL, plugin-supplied
label or renderer field cannot select it. Discovery and secret linking retain
the captured owner through their waits and the short serialized state commit;
replaced ownership or a changed displayed profile refuses Save/Begin.

The closed permission profile travels through the existing descriptor, both
broker request/response projections, persisted grant, refresh and sign-in record.
Absent legacy profile always means profile-read on hydration. Selected descriptor
and returned grant profiles must match before a bearer can be attached; known
extra/missing scopes refuse. New repository consent cannot upgrade an old read
grant. Reusing one OAuth App may couple GitHub's vendor-side authorization:
if an old read connection refreshes into broader permissions it requires
reconnection instead of using them. Separate local entries are not a promise
of independent vendor consent. A new connection/permission choice requires an
explicit sign-in and normal task/tool approval, never a replay. No advertised
scope union, silent installation migration, optional `public_repo` substitution
or GitHub App installation engine is introduced. Tool/account/org eligibility
and actual approved private reads/writes remain live acceptance gates; fine-grained
GitHub Apps are an optional separately selected capability.

The registered GitHub repository connection also has a host-private Actions
metadata reader for later routine-source integration. Its factory captures the
host-verified generated component, consented grant/registration, numeric account
and prepared repository numeric/node IDs; a displayed name or caller reference
cannot select a grant. Source reads additionally require the host's current
effective activation witness for that exact MCP component; a missing witness or
an already disabled/untrusted source refuses before broker/API reads, and late
reads cannot publish after activation is retired. Application configuration and
account consent keep their separate registration policy. The broker constructs only fixed GitHub API GETs for
`/user`, repository identity and completed workflow-run pages, under that exact
repository-profile grant, with existing User-Agent/API version and strict redirect
refusal. No gh/PAT fallback, broader profile or arbitrary URL/header is accepted.
Expiry joins the existing refresh owner and retirement waits out an issued refresh
write before deletion. Original ownership/generation is checked across reads;
a known account/repository or permission change invalidates the source. Malformed
identity/body or unknown access does not prove account change. A rate-limited 403
or 429 preserves the source with bounded advertised/reset delay, distinct from
actual permission denial. Broker/transport reads have a 20-second stage bound,
and the host source caller retains its separate 10-second stage bound.

Metadata is bounded to 100 runs per page, at most 5 selectable pages and 2 MiB raw
body per response, with closed same-endpoint next-page validation. Only normalized
run ID, positive attempt, workflow/repository IDs, head/branch, conclusion,
timestamps and same-repository URL leave the broker; no token, logs or arbitrary
response body does. It reports the **latest observed completed attempt**, not all
unseen reruns. This reader does not yet create routine occurrences or start a
provider. Durable scheduler/catch-up/gap/loop integration and actual live-account
Actions eligibility remain separate acceptance: a first-seen attempt above 1 or
attempt-number gap must be held/disclosed unless bounded attempt history proves
coverage. Existing manual CI-follow-up markers remain manual obligations.

Scopes
follow the RFC 6749 scope-token grammar, so a URL-shaped scope survives. An
issuer may grant an access token without a refresh token; such a grant lasts
as long as the access token and then asks for a new sign-in. Every issuer
endpoint must be https. The grant lives in the credential broker like a
provider sign-in; the host keeps only its reference, the descriptor that made
it and the issuer's host name, in its own state file, and attaches the bearer
to the launch each time the server connects, refreshed through the broker. A
grant the broker reports gone (revoked, expired, reused) leaves the launch
bare, the server answers 401, and Settings shows Sign in again from the
next status read; a broker that is merely unavailable changes nothing. Sign
out revokes the grant
where the issuer allows and forgets it either way; uninstalling the package
does the same for every sign-in it had. An issuer that offers no client
registration is refused in plain words, since Octant cannot invent a client
id; setup must supply one before consent. A configured callback port is never
replaced with a random port: if busy, sign-in refuses as unavailable. Stop the
conflicting listener and retry; changing a registered callback requires
updating the vendor registration and local setup together. This foundation
supports vendors accepting that exact loopback callback; other callback
strategies and vendor-specific setup journeys require their own verified slice.

A user/admin-owned confidential registration may reference a client secret in
the broker's existing MCP credential namespace, including an existing linked
secret-store pointer. Setup and persisted descriptors carry only that reference,
the advertised `client_secret_post` or `client_secret_basic` method and the
configured token endpoint. Discovery must still name the configured issuer,
and its token endpoint must exactly match the secret's endpoint binding before
consent. Only the broker resolves the secret at token exchange and refresh;
refresh retains the reference and endpoint binding across restart and concurrent
refresh remains coalesced. A missing or locked secret fails without sending a
token request or deleting a healthy grant; restore the configured secret before
retrying. No shared confidential secret ships in the app, and no hosted Octant
confidential-client service is introduced. GitHub's PAT path remains available.
A server that never asks for a sign-in is reported as such. The
person's click on Sign in is the acknowledgment: there is no vendor terms
text for a server they added themselves. A paired device starts, finishes and removes a sign-in as a local window does;
the grant is still stored only in the host's credential broker (maintainer
decision, 2026-11-12; built under **Finishing a connector sign-in from a paired
device** below). A restricted or unproved device is refused sign-in
state altogether: the route's dispatch admits only the host's own person, local
or paired, so no read of the last known state is offered to it.

**Connecting on your other computers** (maintainer decision, 2026-12-14). In
the local window's Settings, a catalog connector's detail lists each computer
the window holds a session to under **Your other computers**. Each row reads
that computer's own state through that computer's session alone: its extension
snapshot always, and its connection listing only when the session is the
computer's own person (a device paired at Full). **Connect there** posts the
catalog entry to that computer's own `/api/extensions/user-servers`, which adds,
trusts and enables it there in one act under the same person check as a local
add. A key the person types goes only to that computer's request and its
credential broker. Sign-in then runs through that computer's own sign-in
routes, which choose a device code or the one-time relay; the window's paired
device is the binding, and a pasted callback address goes to the computer that
began the attempt and to no other. A view-only session (no person standing)
shows the snapshot's added or not added state and sends nothing else. Standing
is asked on every read, and a computer that does not answer is shown as not
reachable rather than as view only. A row says "Update Octant on {name} to
connect it there." only when the session is incompatible or one of the routes
the row uses (the snapshot, the listing, Connect, sign-in or the relay) answers
HTTP 404; refusal text is never matched. A refusal the computer gives inside its
answer is shown in its words, and a failed request says that it failed. Agent
access is not set from the row; it stays set on the computer that
owns the connector. The section appears only in the window's own Settings: not
in a paired browser's Settings, not in a window that is itself only a client,
and not when no other computer is linked. No setup offer, copied grant, copied key or copied approval is involved, and each computer keeps its
own sign-in. Rationale: offering the grant and copying it between
computers were rejected because each would move a credential or a decision off
the computer that owns it.

**Finishing a connector sign-in from a paired device** (built;
maintainer request, 2026-11-18). The authorization server redirects to the
exact loopback callback this host registered, which a phone's browser cannot
reach: on the phone, `127.0.0.1` is the phone. A device the host's own person
paired finishes the sign-in by one of two flows, chosen by the host when the
device presses **Sign in**; tokens, the code verifier and any device code
never leave the host's credential broker either way.

- **Who.** Only a `person-paired-device` principal begins or finishes a
  sign-in this way, over its signed session on the private listener. An unproved device, an agent grant, a routine and a caller with no
  session are refused before the broker is asked, as today. The device
  that begins an attempt is recorded on it (its id, session and credential
  generation), and only that device may complete it remotely; a local window
  may still finish any attempt at the loopback callback as it does now.
- **Device authorization first.** Where the issuer's metadata advertises a
  `device_authorization_endpoint` and the grant type
  `urn:ietf:params:oauth:grant-type:device_code` (RFC 8628), and the
  connector's dialect allows it, the host asks for a device code and the
  device is shown only the `verification_uri` (or `verification_uri_complete`)
  and the `user_code`, with the issuer's host name. The verification address
  must be `https` on the issuer's host or a host its metadata names; anything
  else falls back to the relay. The broker polls the token endpoint at the
  issuer's interval, slowing on `slow_down`, until the code's own expiry or 15
  minutes, whichever is sooner; the `device_code` stays in the broker. The
  closed dialects keep their profiles: the GitHub OAuth App profile and
  Google's Desktop app profile exclude device authorization, and Slack's
  dedicated endpoints offer none, so those three use the relay. A dialect
  opts in only by its own reviewed change.
- **Otherwise a one-time relay.** The host begins the ordinary PKCE attempt
  with its loopback listener and marks it relay-completable for that device.
  The device opens the authorization address in its own browser; when the
  browser lands on the unreachable loopback callback, the person copies that
  address, or shares it to the Octant app, and the device sends it to
  `POST /api/extensions/mcp-sign-in/relay` with the attempt id. The host
  accepts it only when:
  - the attempt is pending, relay-completable, and was begun by this same
    device, session and credential generation;
  - the address is exactly the attempt's registered callback (scheme,
    `127.0.0.1` or the `localhost` the dialect retained, port and path), with
    no fragment and no user information;
  - `state` equals the attempt's state (compared in constant time), and the
    `iss` parameter matches where the dialect requires it;
  - it arrives within ten minutes of Begin and before the attempt's own
    consent timeout.

  The broker then takes the code through the same callback acceptor its
  loopback listener uses, which exchanges it with the verifier it alone holds,
  stores the grant and closes the listener. The relay is single use: the first
  accepted callback, at the loopback or by relay, settles the attempt and every
  later one is refused `sign-in-settled`. A callback that fails a check is
  refused without settling, at most three times per attempt; the third ends
  the attempt as failed. An `error` callback (the person declined) is relayed
  the same way and settles it as denied.

- **What travels and what is kept.** The device sends the callback address
  once, inside its signed TLS session; the host never logs or journals the
  address, the code or the state, and the gateway records the route and body
  size only. The device receives the attempt's status and, for device
  authorization, the verification address and user code; it never receives a
  token, a verifier, a device code or a client secret. The journal records
  the attempt's start, completion, denial, failure and cancellation with the
  device as the actor and the flow (`device-code` or `relay`), never a code or
  token. Cancelling a waiting attempt from a device names the device.
- Rationale: device authorization is preferred because the phone never
  handles a code at all; the relay exists because most catalog issuers offer
  no device grant and their registered callback cannot change without the
  person re-registering the app. Handing the code to the broker's callback
  acceptor keeps one place that validates a callback, and the PKCE verifier
  that never leaves the broker makes a code copied from the phone's history
  useless to anyone else; binding the relay to the device that began the
  attempt stops another paired device from finishing a sign-in it never
  started.
- Rejected: registering the private listener's address as a second callback
  (it is a LAN or tailnet address with a host-owned certificate the vendor
  cannot verify, and would need every vendor registration changed); having
  the host make an HTTP request to its own loopback listener with the relayed
  code (the listener would then accept a callback whose real source is a
  phone, blurring its loopback-only rule and the Slack dialect's exact Host
  check); an embedded web view in the phone app that watches for the redirect
  (issuers such as Google refuse embedded views, and it would let the app read
  the person's vendor password); and sending the token to the device for it
  to hand back (a token never leaves the broker).
- Residual: the failed callback address, code included, stays in the phone
  browser's history until the person clears it; it is single use and useless
  without the verifier. A device-code phishing page could imitate the
  verification step, so the device always shows the issuer's host name beside
  the user code.

**Google Workspace connectors.** Gmail, Drive, Calendar, Docs, Sheets and Slides are separate
connections at Google's documented `/mcp/v1` endpoints. Each service has its
own account consent and offers read-only or read and write permissions. Gmail
adds drafts and sending through `gmail.compose`. Drive adds changes to files
authorized for the app through `drive.file`. Calendar adds event changes
through `calendar.events`. Docs, Sheets and Slides offer separate read or edit
access for each service across the account. The host requests and checks the exact selected
scope set whether Google advertises fewer, the same or more scopes. Earlier
read-only grants retain their scope and adding write scope requires fresh
consent. Plan requires a read-only Google grant.

Google evaluates each requested action. When its server requires confirmation,
the host shows the vendor's action details and offered choices, including
persistent choices when the service permits them. One response carries the
same tool and arguments and the original opaque state, after the host checks
the session, account and access again. The state stays in memory on the host.
Session retirement withdraws the request. A lost or interrupted response can
leave an uncertain outcome, so the host never retries it automatically.
See [Google Workspace tool confirmations](https://developers.google.com/workspace/guides/mcp-elicitation).

Google's documented native contract is an agentic **Desktop app** public
client, PKCE S256, system-browser account selection and a local loopback
callback. The existing registered-client setup retains that callback and
stores the client identity separately from account grants. When every saved
Google Desktop registration names the same compatible client, Client setup
offers its ID for another Google service. The person saves the setup for that
service and approves its own account consent. No client secret, hosted Octant
service or second token store is introduced. The closed
Google wire adapter within `mcp-authorization` verifies the exact Google resource,
issuer and authorization/token endpoints, requests `access_type=offline`, and
refuses broader response scopes or missing scopes at initial consent. A refresh
may omit an unchanged scope under RFC 6749; a present invalid refresh scope is
refused. A new interactive sign-in obtains
the missing refresh grant with account selection and consent; ordinary
reconnect and restart reuse the broker grant and refresh without opening
consent. Missing, expired or revoked refresh grants require sign-in again and
never erase a task or draft. User-added servers and connectors naming
those endpoints share the same wire adapter, discovery and broker contract.

Google lists Gmail, Drive and Calendar as generally available (checked
2026-12-01). Setup requires a Cloud project, the product and MCP APIs, the
agentic-client setting, consent-screen audience eligibility and any required
administrator approval. Sensitive and restricted scope verification and any
required data security review remain separate from endpoint discovery or an
OAuth exchange. See the [Workspace setup guide](https://developers.google.com/workspace/guides/configure-mcp-servers),
[native client rules](https://developers.google.com/identity/protocols/oauth2/native-app),
and the
[user setup and workflow guide](https://github.com/Ogard-Labs/octant-site/blob/main/docs/integrations/google-workspace.md).

## Storage locations

In **Settings → Storage** or the file picker, choose a folder or connect an
account. A location belongs to the person on this host. It gives no thread,
agent, Project, connector or automatic export permission. Choosing a file or
enabling a destination rule is a separate decision. Keep existing cloud
document and MCP grants separate. A folder on disk stays local even if
its name resembles an online service. Use a mounted folder or an existing
sync folder without installing a client or registering a developer app.

The [host adapters](../../apps/server/src/storage/providers/index.ts) browse
on demand. Search filters the current location as pages arrive. Accept only
host-issued file references and folder-bound, single-use cursors. Recents
and pins use bounded references for that window session. Each use checks
the location and identity again. Approval choices expire independently. Each
listing is bounded to 16 pages of 100 items, cursors expire in two minutes
and interactive files are limited to 8 MiB or a lower format or transfer
limit. Skip unsupported child names without hiding other files. Refuse
traversal and results outside the requested folder. Keep the 30-second I/O
deadline. A disconnect invalidates references
and outstanding work. Never follow a supplied discovery address or redirect.
The existing validated Graph download handoff remains available.

- **Jottacloud.** Disclose the unofficial interface and broader reach of
  the one-time login token. Exchange it at the fixed Jottacloud issuer
  and verify the username through the customer API before building a
  JFS address. Read only the chosen Sync or Archive subtree on the Jotta
  device. For edits or automatic saves, explicitly select the file or
  destination inside **Jottacloud Sync** on disk. Never infer the matching
  file from an online name. **Saved locally** confirms the file on this
  computer. The sync client determines when it reaches other devices.
- **Google Drive.** Start with the Google picker. Disclose that
  `drive.file` grants writes to app-authorized files even when Octant
  restricts itself to reading. Listing My Drive needs explicit
  `drive.readonly` consent. Present supported Docs paragraphs and Slides
  shapes as separate text selections. Only a matching `requiredRevisionId`
  permits an update. The Sheets A1 selection and ordinary binary files
  are read-only. New ordinary files need a writable destination and an
  ID generated by Drive. A matching name alone never proves identity.
- **OneDrive and SharePoint.** Bind the selected tenant, drive or library
  and item. Allow reads and exclusive Office copies using Graph's fail-on-
  conflict operation. Disable replacement because a condition at upload
  session creation cannot guarantee a conditional final commit.
- **Dropbox.** Bind the account and namespace. Check the file ID and path.
  Use strict revision updates for originals and exclusive addition for
  copies. Disable automatic renaming. A moved or replaced file needs a new
  selection. Verify the returned ID, revision and content.
- **WebDAV, Nextcloud and kDrive.** Pin the HTTPS root. Browse a single
  level and refuse off-root results. Writes need explicit consent and
  stable identity. Require a strong ETag for conditional replacement and
  `If-None-Match: *` for new files. Where the service cannot establish
  those conditions, use a mounted folder.
- **S3-compatible archives.** A separate HTTPS endpoint, region, bucket,
  prefix and scoped key pair enable versioned artifact output only. Require
  a readable bucket policy containing only Deny statements, an owner-only
  access list, a signed conditional create and read-back. A missing policy
  leaves the audience unverified.
  Never reuse replica keys, probe objects, retries or a HEAD-then-PUT fallback.

For automatic uploads require current audience evidence before dispatch and
afterward. Missing or changed evidence stops that destination. Verify each
write by reading the same item and revision before reporting success. An
ambiguous result permits read-only reconciliation. See
[account custody](credentials.md#storage-account-credentials) for sign-in,
refresh and withdrawal.

## Cloud document access

Choose **Settings → Connectors → Cloud documents**
in an active local folder or checkout thread. The page says when a sign-in is waiting, refused or
cancelled, and offers **Cancel sign-in** while it waits. The connect dialog asks for the account type, the access and the client ID;
**Where to get this ID** gives the steps to that ID.
Choose the account in **Document** to browse, search or open an
item. The host checks the active thread and the physical Project or checkout
binding for each request. Keep a route
unavailable when service terms, identity or operation guarantees cannot
be established. This protects account isolation and prevents unintended
external changes even with Strict off.

In folder and checkout threads the person chooses an account and an existing item. The
provider owns the document and its history. Opening, previewing, editing,
saving and recovery create no Canvas, artifact record, mirror, replica or
share link. Import and artifact export are separate actions. Keep these
operations out of text threads and leave Bots off.

### Google transport and tool references

[The HTTP client](../../apps/server/src/extensions/agentPluginMcpClient.ts)
uses the [Google profile](../../apps/server/src/extensions/googleMcpProtocol.ts)
only at the exact [catalog resources](../../packages/domain/src/googleWorkspaceConnectors.ts)
for Gmail, Drive, Calendar, Docs, Sheets and Slides. It refuses altered
addresses at those hosts and configured overrides of reserved MCP headers,
regardless of case. Each POST carries the client identity, form capability
and protocol version `2026-07-28` in `params._meta`. The client derives
`Mcp-Protocol-Version`, `Mcp-Method` and any `Mcp-Name` from that message.
Discovery must advertise this version and tool support before listing.
The client checks each JSON-RPC reply against its request ID and refuses
redirects, downgrade and endpoint changes.

| POST             | `Mcp-Method`              | Additional checks                                                                            |
| ---------------- | ------------------------- | -------------------------------------------------------------------------------------------- |
| Discover         | `server/discover`         | Exact resource, matching reply ID and compatible capabilities                                |
| List and page    | `tools/list`              | Keep metadata on every page, reject repeated cursors, retain the 16-page and 256-tool limits |
| Call or continue | `tools/call`              | `Mcp-Name` equals the listed wire name in `params.name`, never the model's alias             |
| Cancel           | `notifications/cancelled` | Identify only the outstanding request by `requestId`, omit the notification ID and tool name |

Google's [stateless protocol](https://developers.google.com/workspace/guides/mcp-elicitation)
does not use a session header. Aborting the request closes its
[HTTP response stream](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http#cancellation).
The additional cancellation notification is bounded and best effort.
Neither proves a write was stopped. Other servers retain the existing
`initialize`, negotiated version and `notifications/initialized` exchange.

Run `bun run connectors:probe --google-discovery` for credential-free public
discovery and listing only. The [catalog probe](../../scripts/check-connector-catalog.ts)
uses the same client, blocks other methods and requires a nonempty listing.
The full probe also checks setup metadata and documentation. Neither probe
calls a tool or proves that an account can open or edit a file.

Keep the [session manager's](../../apps/server/src/extensions/agentPluginMcpSessionManager.ts)
2,048-character model description ceiling. Compute the existing per-tool
approval digest from the full original name, description and input schema.
Offer original text on demand only for a model-visible tool selected and
authorized on this turn. Read the original listing in memory without a
network call. Bind an opaque cursor to the turn, connection generation,
session, tool, digest and offset. Return up to 4,096 Unicode code points
per page with a next cursor or explicit end. Never present a truncated
listing as complete. Recheck on every page. Reject stale, cross-turn,
hidden and revoked lookups without returning text. Keep editing guidance
on demand and check the [prompt budget](agent-tools.md#how-tools-reach-a-model).

### Choosing Google access

Show the active account, route and [access](credentials.md#cloud-document-grants)
for each connected service. Distinguish provider reach from Octant's allowed
items. Offer selected files first. Even if the app can reach previously
authorized files, use only the current selection. Choosing an item never
grants its siblings, children or containing drive. Require a separate choice
for any supported folder or drive access.

- **Composio.** Before sign-in disclose third-party credential custody,
  content processing and retention as above. Octant holds only its Composio
  grant. Resolve the actual vendor account, connected app, available tools,
  item limits and supported operations through that route. Do not assume
  access to a direct Google or Graph grant. Offer Microsoft services through
  Composio only where the same checks are possible. The current gateway
  cannot prove vendor identity and selection for a document operation.
  Its ordinary agent connection remains separate.
- **Personal or existing client.** Guide a single user through a creator-only
  Personal setup or reuse a compatible Internal or External registration,
  respecting organization policy. Require an agentic Desktop client for MCP.
  Keep human operations separate where the service requires another client.
- **Octant Google experiment.** Hide the option without an approved official
  build configuration. Default it off. Use an isolated public client. Explain
  possible warnings and user caps for unapproved sensitive or restricted
  scopes. Denying or disabling the experiment leaves user-owned grants alone.

**Choose files…** uses the system-browser desktop Picker with
`drive.file` alone, `prompt=consent`, `trigger_onepick=true` and the broker
callback. Treat returned IDs as candidates. Verify account, scope, metadata,
service eligibility and effective file permissions before opening. Selection
never moves credentials between resources. Never widen after refusal or
silently change route or account.

Prefer `drive.file` for native operations where supported. A Drive listing
proves no editor capability. Wider access needs an explicit service and
access choice. Preserve both existing Drive profiles below. Its write
profile includes broad read access and cannot implement **Choose files…**.

| Service | Resource host              | Read                     | Write                              |
| ------- | -------------------------- | ------------------------ | ---------------------------------- |
| Drive   | `drivemcp.googleapis.com`  | `drive.readonly`         | `drive.readonly` plus `drive.file` |
| Docs    | `docsmcp.googleapis.com`   | `documents.readonly`     | `documents`                        |
| Sheets  | `sheetsmcp.googleapis.com` | `spreadsheets.readonly`  | `spreadsheets`                     |
| Slides  | `slidesmcp.googleapis.com` | `presentations.readonly` | `presentations`                    |

Use only the exact HTTPS `/mcp/v1` resource and the scope prefix
`https://www.googleapis.com/auth/` for these agent connections.
Verify each resource, scope and tool independently before offering it. Keep
the [contract resource list](../../packages/contracts/src/hostOAuth.ts),
catalog, sign-in discovery and broker validation in agreement.

For direct personal access use a separate ordinary Desktop registration
and the Drive REST grant. Check the Drive account permission ID, then
reopen the selected file by ID. Use the native Docs, Sheets or Slides
API only within that grant. A standalone editor scope cannot verify the
Drive account. Never add identity or Drive permissions to fill that gap.

### OneDrive and Outlook

Offer **Files** and **Mail** independently with their own connect, switch,
reconnect and disconnect controls. Resolve each direct operation against
`https://graph.microsoft.com/v1.0` using its own delegated grant. Denial by
a tenant, unsupported mailbox or cancelled consent affects only that choice.
Use separate application IDs for Files and Mail to keep their delegated
consent and refresh authority independent.

- **Files.** Request `Files.Read` for browse, search, metadata and content.
  Request `Files.ReadWrite` only for an explicit write connection. Offer
  **Save a copy…** with exclusive creation. The current upload path cannot
  enforce a final version condition, so never replace the original. Explain that the provider permission can cover the user's
  files beyond the chosen item. Resolve the account's drive through
  `/me/drive`, then address items by drive and item ID. Limit use to the
  selected personal or work/school drive and explicitly authorized libraries.
  Omit SharePoint locations the grant cannot reach.
  **Open from link** accepts only a recognized provider or verified tenant
  link as a candidate. Resolve through the authorized service and verify
  drive, item and account without redeeming access or fetching the pasted URL.
  For an Office copy, compare the opened source version with the authorized
  baseline before claiming the operation. Check the same drive, item and
  strong ETag again through the source grant before the exclusive upload.
  A changed ETag stops the copy even when the bytes match. An unverifiable
  source also prevents upload. These checks cannot lock the source during
  the upload. Use the destination grant and fail on a name collision at
  creation. Never apply the source ETag to the destination, overwrite,
  rename automatically or retry. On a conflict, keep the proposed bytes
  and [compare the versions](workspace.md#panes-and-content-navigation)
  on an authorized reopen. Return only whether the source version changed
  alongside the draft. Keep provider versions on the host.
- **Mail.** Request `Mail.Read` for folder navigation, paged search, message
  and attachment reads in the selected primary Outlook.com or Exchange
  Online mailbox. Restrict requests to `/me/mailFolders`, `/me/messages`
  and their relevant children. Render inert content with remote loads off.
  A file attachment opens read-only. Editing requires an explicit copy to an
  authorized destination. A reference attachment needs independent Files
  resolution. Refuse unsupported attachment kinds. No send, draft or
  read-state changes, shared mailboxes, on-premises Exchange or bulk import.

Bind page cursors to service, account, query and location. Check continuation
origin and operation path, reject loops and cap pages, bytes and elapsed time.
Refuse redirects by default. For an authorized content read only, accept a
single temporary HTTPS download location from Graph if its public origin is
approved for that provider and tenant. Use a fresh bounded request without
authorization or cookies and refuse further redirects. Apply the same origin
and credential checks to any temporary upload destination. Keep temporary
URLs in host memory only. An unrecognized destination fails closed.
Discard late Graph replies before acting on their status. A 401 on a live
Graph request retires that grant. A 401 after timeout or loss of authority
cannot disconnect a still-active account. Recheck both grants throughout
a copy, including the first destination lookup, the source read before
upload and the destination read-back.

### Operation authority and handoff

The host resolves each operation (browse, read, edit, create or copy) to a
fixed service action and bounded inputs. Neither a plugin nor an agent can
supply an arbitrary request, endpoint or credential. Keep vendor payloads at
the adapter. The optional `octant_document` tool uses the selected-document
[platform tool port](../../packages/plugin-host/src/ports/platformTools.ts).
It can read the selected native region or propose an edit against its
observed revision. The document's other text, which the person's window shows
beside the selection, is never part of its answer. Require a separate, verified agent grant for that
account, file and operation. An open pane or MCP connection alone cannot
supply this proof. The current Workspace tool listings lack a stable
account binding for the selection, so keep the tool absent on that route.
Do not expose unrestricted MCP calls under a document grant.

- [Document](workspace.md#panes-and-content-navigation) owns panes and
  selection. Exchange a host-issued `opaqueRef`, opaque `revision`, bounded
  selection anchor and supported operations. Bind the reference to host,
  principal, Project, thread and applicable checkout. Keep the connection
  generation, provider, tenant/account, drive or library, stable item ID and
  actual version on the host. Mail also binds mailbox, message and attachment.
  A title, path, link or view position is never proof of identity.
- Check the live principal, folder or checkout thread, Project, active thread, Done,
  applicable folder or checkout binding, turn and tool constraints, effective
  connector, account, item selection and operation permission before dispatch,
  after waits and before returning content. Refuse a stale pane selection
  or changed binding. Clear previews on access loss and ignore late replies.
- For agents also enforce Agent access Off, Ask and Allow, ordinary
  [approval policy](approvals.md#guardrail-levels-and-strict), Strict and
  transfer consent. A person's Save grants no agent access. Plan allows only
  proven reads under an already eligible read-only grant with per-call MCP
  approval. Even `drive.file` alone is write-capable. No consent expansion,
  creation, copy, edit or write continuation in Plan. Full access and Strict
  off cannot supply missing authority or make an unsafe replacement reliable.
  For both Ask and Allow, verify the selected grant against the connector's
  live account. For a replacement, finish provider preparation before
  the baseline read. Recheck the connector's live account after preparation,
  after the baseline read, at dispatch, after the write and after read-back.
  A timed-out account check invalidates the approval. The lookup deadline
  does not limit how long the person may take to answer.
  If the final host check fails after the journal claim, record a refusal
  and release the claim without sending. Otherwise dispatch immediately.
  Write permission expires when that call settles. A later approval cannot
  revive it. If access changes, withhold the result from the agent. A write
  that may have reached the provider stays unconfirmed until independently
  verified, even after access returns.
- Apply outside-content provenance and [Shield](shield.md) to tool references,
  retrieved content, results and errors before model use. Preserve the
  connector binding for later transfers. Fetch only on demand. No background
  indexing or telemetry.

### One Save and its outcome

1. Bind the proposed change to the observed revision and target. Use native
   operations for a Doc paragraph, Sheet formula or range, or Slide shape.
   Never drive an editor DOM or convert through Office. OneDrive and mail
   supply bounded working bytes. Editing Office packages belongs to the
   preserving Office editor. The connector alone owns remote commit.
2. Establish **before editing** whether this route and item support a
   provider-enforced condition at the final commit. Test each service,
   account class and upload method separately. Send `requiredRevisionId`
   for supported Docs paragraphs and Slides shapes. OneDrive replacement
   would require a final `If-Match` on the item ETag. A condition only at upload-session creation, a fresh read or a
   successful read-back cannot prevent overwriting a collaborator. Default
   Sheets and any other unproven route to comparison and explicit copy only.
3. One **Save** authorizes one supported change to that item at that revision,
   without a second Octant prompt. Apply the same checks to a granted agent
   edit. Serialize by source, recheck authority, identity, permission and
   baseline, then send the conditional operation. If Google asks, show its
   offered choices and continue once with the same tool, arguments and
   host-only state after rechecking. A denial never authorizes a mutation.
4. Require a matching receipt and authorized read-back of the same item,
   resulting version and affected region or bytes before reporting **Saved**.
   Refresh only that view. A definitive stale revision (including HTTP 412)
   is a conflict. Say that the original changed, keep the proposed edit, fetch
   current content only if still authorized and offer comparison or
   **Save a copy…**. Never silently rebase. Native creation and
   **Save a copy…** require an explicit request, destination, account, format
   and name. Check source access for a copy and require independent
   destination authority and exclusive creation for both.
   When the copied Docs paragraph or Slides shape already has the requested
   text, preserve its formatting by skipping the text update. Recheck the
   source and verify the copy at its observed revision, even for empty text.
5. Refusal or cancellation before dispatch sends no mutation. After possible
   dispatch, interruption, disconnect, an ambiguous response or failed
   read-back means **Unconfirmed**. Keep unsaved edits in a bounded host
   draft tied to the original account and source. After revocation hide it
   until that same source is authorized again. When the person reopens the
   file without specifying a region, read the region of their unconfirmed
   edit while that draft is available in the same window and thread.
   If that region is gone, recheck the same grant and open the file's
   default region so **Check result** stays available. Never move a draft
   to another region or substitute an explicit selection.
   **Check result** waits for the matching save, including its baseline
   read, and uses the latest evidence for that operation. Return a known
   conflict even if the original response was lost. For creation, recover
   that status from the journal only under the original thread binding and
   destination grant. A refused status check gives no evidence about the
   write. Say that the earlier save was refused only after recording a
   definitive refusal for that operation and verifying the original scope and
   live grants.
   For a copy, verify both the original and the destination, including
   for journaled conflicts after restart. Require an authorized read and
   provider evidence to confirm success. Block further writes until the
   outcome is known.
   Never replay a write.
   After **Back**, reopening **New document…** at the same authorized
   destination restores **Check result**. Return only a pending creation ID
   for that grant and thread. Keep unsent form text separate by destination
   and discard it when the form closes or that grant retires.
   For a copy, require both the original and the destination. If they use
   separate grants, hide the pending operation ID and its in-memory draft
   while either grant is unavailable. Keep both writes blocked. After reconnect,
   use only uniquely matching, independently authorized selections in this
   window under the same accounts, app registrations and permissions. Bind
   the verified receipt to the current selections so either side can recover
   a lost confirmation.

   On a grant refresh, hide a pending Office preview if the chosen
   destination disappears. A reopened pending copy does not name its
   destination. In that case, losing any Office destination present when
   the read began hides the preview until the person chooses **Try again**.
   Retry with the destinations available at that moment.
   A grant refresh alone must never fetch the document or repeat a write.

   If a copy loses its reply and a check is refused, a missing draft
   cannot rule out success. While both grants remain available, keep
   **Check result** on the same operation and block another copy until
   the host establishes the outcome. For Office, keep the check separate
   from the old file contents. Only the host may restore those bytes.
   If the source no longer has an Office format, a reopen after a refused
   check can name the copy operation. Restore the check only for a saved
   receipt matching that source, scope and both live grants. An older
   conflict in a different format cannot replace that check. This creates
   no write claim.
   For a native Google edit, keep the text and original revision on the
   same authorized selection. A refused check cannot accept a newer version
   or turn a copy into a replacement.

Journal the actor, operation ID, opaque source binding, expected revision
reference and decision before dispatch, then the outcome and verified version
reference. Deduplicate by operation ID. Replay rebuilds status only. Treat a
dispatch without a recorded outcome as unconfirmed on restart. Keep tokens,
temporary URLs, provider state, document content and mail bodies out of these
records and diagnostics.

### Offline examples

Run the [synthetic exchanges](fixtures/cloud-document-access.json) for
Drive discovery and listing, OneDrive replacement and Outlook mail from
the repository root.

```sh
bun run --cwd apps/server test -- src/extensions/agentPluginMcpClient.test.ts src/extensions/googleDriveDiscovery.test.ts src/extensions/oneDriveSave.test.ts src/extensions/outlookMail.test.ts
```

The [Drive discovery tests](../../apps/server/src/extensions/googleDriveDiscovery.test.ts)
exercise the HTTP client against synthetic responses. They check reserved
headers, compatible versions and capabilities, reply IDs, invalid pages and
paging limits. The [client test](../../apps/server/src/extensions/agentPluginMcpClient.test.ts)
compares the entire exchange with the fixture, including the tool call,
confirmation and cancellation. Neither test contacts Google.

Each JSON-RPC 2.0 message uses the fixture's `method`, optional `id` and
`params`, with the shared `metadata` in `params._meta` and its version in
`Mcp-Protocol-Version`. The second page supplies the tool. The first call
requests input. Cancelling the pending continuation leaves the edit
unconfirmed. Revoking access before the answer prevents the continuation
entirely, as covered by the [broker tests](../../apps/server/src/extensions/mcpServerSignIn.google.test.ts).

The [OneDrive tests](../../apps/server/src/extensions/oneDriveSave.test.ts)
use a local Graph model. The same item ID in two drives exercises identity
separation. A stale baseline prevents dispatch. If a collaborator changes
the item after that check, the conditional replacement returns HTTP 412.
Both edits survive. With a session-start condition alone, the model
offers a copy and sends no upload. A lost reply or mismatched read-back
leaves the edit unconfirmed without a retry. Final condition support is an
input to the model. These checks establish no live provider capability.

The [Office copy tests](../../apps/server/src/documents/oneDriveCopy.test.ts)
change the source before the baseline and between the baseline and upload.
Neither case sends bytes. A destination collision sends one exclusive
request. Checking either endpoint after restart requires both grants and
never repeats an upload. The same tests switch either account during an
upload and deliver a late success. Restoring both grants reveals the draft
only while the host still holds it. After restart only the unconfirmed
status remains. The journal contains only the copy claims and outcome.

The [Mail tests](../../apps/server/src/extensions/outlookMail.test.ts)
use the same two-page search in synthetic primary Outlook.com and Exchange
Online mailboxes. They check folder and query binding, reject redirects
and discard late content after a grant changes. Denying Mail leaves the
separate Files read available. Denying Files still allows Mail to read an
attached file. Shared and on-premises mailboxes stay unavailable.

The model reduces the selected message to text without loading its remote
images. Two attachments share a name. Only the file ID permits a read of
the attached bytes. The reference stops at **Files required** even with
Files connected. Independent link resolution is outside this example.
Unknown and item attachments are refused. The tests supply the grants and
responses in memory and perform no sign-in, network request or write.

The [copy recovery tests](../../apps/server/src/documents/cloudDocumentJournal.test.ts)
simulate a successful OneDrive upload followed by a failed read of the
copied Outlook attachment. **Check result** needs both live selections,
including when the host replays a journaled result. A retained receipt
allows another read of the copy. After a restart, a pending operation
without that receipt stays unconfirmed. Reopening the attachment hides
the pending ID until both selections are available and keeps further
writes blocked. Neither path repeats the upload.
