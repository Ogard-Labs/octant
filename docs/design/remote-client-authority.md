# Remote client authority

[Architecture](../architecture.md#security-and-authority) states the system boundary.

## Remote client authority and pairing

- **Remote clients.** Pairing issues a revocable device key; the private
  listener is HTTPS on a LAN or Tailscale address with a host-owned identity.
  Remote requests are classified fail-closed by an admission policy and route
  classifier. A remote principal can never exceed host, mode, provider, Project,
  or thread authority, cannot mint local receipts, and every remote mutation is
  journaled with its principal. An authenticated paired device the host's own
  person paired is the person: full by default, narrower if the person chooses
  (maintainer decisions, 2026-11-12 and 2026-11-22). At Full it holds what a
  local window holds on every route the private listener forwards: the
  split of actions into ones a device may approve and ones that need the host
  no longer holds it. Each rule that held a paired device to less now names
  the new rule beside what is built today; the delivery notes, test evidence,
  and tables of existing controls that still name only a local window record
  what is built, and the rule there too is a local window or a device the
  host's own person paired. What does not change: a new
  device is paired only with the approval of a party the host already trusts
  (a local window or an already paired device), every session is signed by the
  device's key against the pinned host identity over TLS, the pairing and
  sign-in rate limits hold, secrets are redacted and never journaled or
  logged, credentials are stored only in the credential broker, and authority
  is checked on the host.
  - **Listener and request hard lines.** The listener serves HTTPS only on
    every private LAN and Tailscale address the host has, on one explicit
    port, all on one TLS key and pin; the person selects the primary
    address. Wildcard, public, link-local and ambiguous binds are rejected,
    and certificate validation is never bypassed. While enabled, the host
    rereads its addresses every 30 seconds and on a routes request (at
    most once every 5 seconds), serves an address that appears and stops
    serving one that goes, with no cap and no confirmation per address
    (maintainer decision, 2026-12-07). Every private address counts,
    including a bridge a container or virtual machine tool made (Docker's
    `172.17.0.1`, for example); only peers on that bridge can reach it, and
    they meet the same pin, hello and device proof. The self-made
    certificates share one key, so the pin does not change, and each
    address shows a certificate naming that address alone, so a peer that
    reaches one address before signing in never reads the host's others;
    the routes answer lists them only to a signed-in device. With a pasted
    certificate the host serves only the addresses it names, and status
    lists the rest as not named. The pairing code, device registration and
    a key transition's signature stay on the primary. Each address answers
    only for its own origin, the hello signs the origin a request arrived
    on, and a session answers only on the origin it was made on (an agent
    grant's session is made on no address, so it is not bound to one). A
    device registered on the primary signs in and makes requests on any
    origin the host serves at that moment; one no longer served refuses
    the session made there. All addresses share one set of admission and
    rate limits. A key transition, signed for the primary,
    is announced on every address's hello and staged from any of them. Enabling or retargeting it needs the person's
    confirmation, which shows the address, port, origin, certificate
    identity and exposure class, lists the other private addresses found at
    that moment, and says that private addresses found later are served
    too. Every state-changing remote request carries a device-key proof, a
    replay nonce, a CSRF value and an exact-origin check; a cookie alone
    authorizes nothing. Revoking a device drops its sessions and streams
    before the response completes. Approvals are remote-approvable or
    local-host-required: a Full device passes the local-host-required class
    but never becomes a local window, and an action that needs a native
    control of the host is unavailable where that control is absent
    (maintainer decision, 2026-11-12). Remote clients never queue
    authority-bearing mutations offline; disconnected data is stale and
    read-only.
  - **Thread surfaces on a companion.** Each thread surface (conversation,
    host browser, terminal output, simulator screenshot, canvas, file
    preview) names one catalog action that reads it and a separate one that
    acts on it. A companion derives each surface's reach (unavailable,
    read-only or interactive) from the host's catalog and the session's
    standing, never declares it (`remoteSurfaceMatrix.ts` in the client
    runtime), says when its picture is stale, and offers only surfaces it can
    fill. The paired browser covers full host-owned work and administration
    (Canvas creation/editing/public links, downloads, Server Project vitals,
    session handoff, outside-content taint review and clear, tool-call records,
    Project memory and one-use credential cards, and host administration). The
    mobile app is a focused first-class companion (threads, diffs, Canvas,
    approvals, Browser, Simulator, quick terminal sheet, saved Project actions,
    and No-project scratch threads), while host administration (packages,
    providers and keys, replica rings, Shield routing, listener controls) lives
    on desktop and paired browser (maintainer decision, 2026-12-11).
  - **Next-message previews.** A directly paired device can read
    `GET /api/thread-next-messages?mode=…&threadId=…` under
    `project.overview.read`. Check the transcript's Open authority and
    require a matching mode, thread and Project. Return only the current
    prediction's turn identifier and one to three ranked messages, or
    no prediction when spent, dismissed or disabled for the mode. The
    response is non-cacheable. This grants no access to the suggestion
    set, its actions or lineage, and invokes no provider.
  - **Continue on desktop.** A directly paired Full device acting as this host’s
    person can offer a location to [one desktop window](workspace.md#navigation-and-projects)
    on this computer. Only `POST /api/threads/continue-on-desktop` is forwarded.
    It takes the mode and thread id, optionally a turn id (a Code operation id)
    or a Code checkout id and relative diff path. The location accepts no URL,
    prompt, window, host or permission. The host checks the sender’s Open
    access, thread and turn membership or current checkout, and signals a
    change notice without putting the location on the Machine feed. One local window takes
    the offer through the loopback-only `/window` subroute. The host repeats
    the checks for that window, supplies the title, and acknowledges receipt to
    the phone. If no window takes it in five seconds, it expires unanswered.
    The latest offer stays usable for one minute, only by that window, once.
    Choosing Open checks the location again and resolves the Project on the
    host. This is transient navigation. Nothing is written to the thread,
    queued for later delivery or sent to a provider.
  - **Continue on phone.** A local desktop window can offer the same exact
    location from Thread info, a message’s actions or a working-tree file in
    Review. The window lists phones and chooses one through the loopback-only
    `/api/threads/continue-on-desktop/window` route. Pairing has no device-type
    field, so only registrations that have checked for mobile offers since
    this host started appear. That check grants no authority. The host requires
    an active, unexpired direct pairing at Full, with remote access enabled.
    Bind the offer to this host, device and credential generation. The latest
    offer per phone lives in memory for one minute, including time locked.
    After unlock, the foreground app checks each connected computer with
    `GET /api/threads/continue-on-phone`. It shows only the computer, host-supplied
    thread title, kind of location and whether a draft is available. Only an
    explicit choice posts the one-use request id back to that computer.
    Dismiss leaves the screen alone. Open rechecks the pairing and location
    before navigating. At both offer and
    Open, verify thread access, turn membership and, for a file, a current
    change on that thread’s own checkout. The phone displays only the matching
    file from its normal Review read.
  - **A design to a phone.** Design Studio’s Continue on phone offers a design
    the same way: the location adds only a Canvas id and a design block id to
    a thread, with no turn or file. A window alone sends one; a phone’s offer to
    the computer that names a design is refused when decoded. At offer and at
    Open the host checks that the Canvas came from that exact thread, that
    its current version holds a design with that block, and, as the phone's
    own Canvas read requires, that the thread is still filed in the Canvas's
    Project and that Project is active and of the Canvas's mode (a Chat
    Canvas made outside every Project stays its thread's). The offer carries no
    page, picture or draft, and one that names a draft is refused when
    decoded. The phone opens the Canvas at that design in its Canvases sheet
    through its own Canvas read, and runs a running design only through its
    own single-use ticket, so a sent design grants nothing the phone could not
    already open from the thread. A phone too old to know a design cannot
    decode the offer and shows nothing.
  - **Exact locations in either direction.** A message names the user or
    assistant in its turn, plus the content id in Chat to distinguish replies.
    Check that it belongs to the requested turn. A selected changed line names
    the original or modified side, positive line number and checkout state
    token. Recheck the token and the removed or added line in the current
    diff on offer and Open. No message body or patch travels with a location.
  - **Optional draft.** Choosing Include draft adds only text to that one
    offer, within the existing 16 KiB request limit. Keep the source draft.
    Hold the text in host memory only until the offer expires, is dismissed,
    superseded or consumed. The notice carries only a flag. Only Open with
    draft releases the text to the chosen receiver, once, after rechecking
    access and the original pairing generation. Ordinary Open discards the
    copy. Fill an empty composer only. An existing draft wins and the normal
    local draft policy applies to accepted text. Never send it, log it or put
    it in a link, feed, journal, notification, push or offline queue.
  - **Remember Project and view.** The desktop under Continue on phone and
    each direct Full phone in Thread details opt in separately. Before a
    background visit, ask only whether this device opted in. On this host,
    keep the most recent conversation or Code Review view per participating
    device and thread in memory. Exclude Leave no trace threads. Turning off
    forgets that device’s visits. Restarting the host clears all visits and
    choices. Bind phones to the active pairing generation. The desktop can
    see participating phones, each phone only this desktop. Show the last
    other participating device to open the thread and offer to resume the
    latest view from the other screen. Use host registration labels. Resolve the thread,
    current Project and title on the host and recheck access and both
    choices on Resume. Never record a draft or change a view automatically.
  - **What a Full device holds today.** Each journaled as the device, its
    pairing re-read on the host where a window's capability would be: shell
    settings; Browser session, upload and download permissions for every
    active Work or Code Project; skills; design systems; usage history and
    ledger; a server-hosted Work thread's files and a server's catalog and
    load; provider command scan; server Projects and cloud jobs; file and
    event routines; extensions; Full access; person
    memory on its turns; stopping any Computer use session; Project switches
    (memory writes, default-branch push, pull request comments, toolchain,
    image generation); wake-ups; Safe networks and Network limits; resource
    limits and Agents settings; growing an MCP grant; its own Project
    terminal, ended on revoke or a quiet minute; a Private page; agent
    grants; a coordinator's proposed worker; Canvas HTML import; Settings ›
    Computers & devices › Your servers, worktree and Xcode cleanup, leftover servers,
    desktop spend cap, recipe machines, disposable desktop previews, routine
    notifications; Canvas controls (Allow network, answers,
    boards, comments, design systems, refresh, actions, share, export, public
    links, export notices); Artifact library, tags, Claude page copy, mirror
    and synced routes; thread export with captures; Preview text editing; the
    Browser's profiles, extensions, flows, captures, downloads, Take over and
    signed-in pages; provider OAuth, organization device-code sign-in
    (`/api/providers/device-sign-in/{begin,poll}`), Cloud IAM, tooling and
    integration sign-in; live tasks and session adoption; memory proposals;
    replica store and membership (`/api/replica-store/*`,
    `/api/replica-membership/*`); structured Chat/Work tool-call records
    (`/api/threads/tool-call-records`); connector sign-in; diagnostics export,
    journal growth and the support bundle. The paired browser shows these to a
    Full host-person session only (`actsAsHostPerson === true && !readOnly`):
    Computer settings › **Sync** (replica store, replica membership, and
    artifact mirror), **Providers** (agent runtimes plus model endpoints with
    organization PKCE and device-code sign-in), **Threads**, **Compaction**,
    **Orchestration**, **Navigator & background tasks**, **Permissions**, and
    **Diagnostics**; Claude and Codex tool setup; a Canvas's Allow network,
    public link review, export approval, comments and design-system switch; a
    thread's outside-content mark and Review/Clear dialog across Chat, Work and
    Code; a thread's Browser captures, downloads, and prompts, answered with no
    live pane; Project memory confirmation cards and one-use credential cards;
    expandable structured tool-call records on Chat and Work tool rows (Code
    threads already carry structured tool-activity rows); each Project's
    switches beside its default mode (no default-branch push switch, as in a
    window). Work and Code's **Project tools** lists a terminal, the Project's
    running terminals to pick up (each with where it was opened), saved Project
    terminal actions (for Code Projects and Work Projects with Developer tools
    enabled, local and Server Projects, through the host-resolved review
    dialog), the device's Private page (a profile choice there is refused with
    the host's sentence), and **Vitals** for a bound server Project (also
    offered in Thread tools on any thread in a bound server Project); Work and
    Code thread start also offers **From session…** to start a thread with a
    labeled text handoff from a Claude Code or Codex session in the Project's
    folder; a Chat thread's Canvas tools hold both Create Canvas and **Import
    HTML…**.
    The phone offers the companion subset in Views and panes (a **Terminal**
    that lists the Project's running terminals first when there are any, beside
    **New terminal**; a terminal keeps running when the sheet closes, opened
    there or picked up, and has **Stop terminal**; saved Project actions;
    Canvas; Browser and Simulator; a **Private page** with address, picture,
    title, Refresh and Close page; **Import HTML…** in Chat; No-project scratch
    threads; and every Work/Code approval request the host exposes to
    companions, including the Plan block, **Provider approval**, questions, and
    questionnaires with **Dismiss**), each answered with the version read; a
    tool or plan approval asks for the phone's own confirmation (maintainer
    request, 2026-11-18). On the phone, Read only keeps existing threads
    openable and disables starting threads. In the Active work read, a device
    only the hub introduced is not told of Code Projects outside the Act item,
    and an agent grant's session is refused.
  - **How a device qualifies.** The approval record journaled with a device's
    registration says who let it on: `user-approved` when the host's person
    approved the pairing at a local window, or when a device that already acts
    as that person approved it, and `hub-introduced` when the hub's roster
    brought it. The gateway reads that record on each request and marks the
    principal. For a device the roster brought it also asks, at each request,
    whether the host honors it as an owner device acting as its person: on the
    host's own owner list with the key the host registered, still in the
    roster, Owners ticked on a spoke, and no unlock required of it (maintainer
    decision, 2026-11-30). A desktop window whose admission carried its owner
    computer's signed note is asked the same of the computer that signed, with
    that computer's key, while its device still holds the window key the note
    named and the roster still lists the window (maintainer decision,
    2026-12-01). `authorizePrincipalAction` judges a device so marked as
    `person-paired-device`, which passes the local-host-required actions, and
    the product dispatch hands it every forwarded route. Any other roster member
    (a guest, and an owner device the person requires an unlock of), a principal built without that mark,
    and an agent grant's session stay `remote-device`, held to the remote
    action catalogue, and each opened route refuses them itself. No device
    becomes a local window or mints a native or local receipt. The host tells
    a client which it holds: `GET /api/remote/auth/device` answers
    `actsAsHostPerson`, true only for a person-paired device; the field is
    optional, and a client reads anything but a plain yes (an older host, a
    refusal, an unreachable host) as restricted and hides what the host would
    refuse. The answer shapes only what a client shows; the host decides every
    request from its own record. Read state is shared only with the host's local
    windows and devices its person admitted (`principalIsDirectlyPaired`): the
    route refuses every other device session with `not-shared`, and list reads
    give them no read fields (maintainer decision, 2026-12-13).
  - **A device's access level.** The person picks one of three levels when
    approving a pairing (at a window or from a Full device) and can change it
    later in Settings › Computers & devices › Paired devices: **Full** (the default),
    **Approve and steer**, or **Read only**. The level reuses the remote action
    catalogue rather than adding a permission system of its own: Approve and
    steer is the catalogue a hub-introduced device is held to, without the
    hub's Act item, since a device the person paired directly is not the hub's
    (`principalIsHubIntroduced` reads the admission, not the level; its port
    forwards reach a thread's running server only), and Read only is the
    catalogue's reads alone, which clients show as watching only
    (`project.overview.read`,
    `code.language.read`, `browser.observe`, `simulator.observe`,
    `terminal.read`, `preview.open-authorized`, `settings.read-non-secret`,
    `provider.list-models`, `usage.spend-ceiling.read`) and may move its own
    person's read position (`thread.read-position.move`,
    `POST /api/threads/read-positions`), which records only what the person has
    looked at and changes no thread, turn or authority (maintainer decision,
    2026-12-13). The level is the
    host's record, never the client's: the `device-approved` audit record
    carries it (absent on older records, which read as Full) and
    `remote.device-access-level-changed@1` records each change with its actor
    and the level before and after. The gateway marks a level below Full on
    the principal beside its admission on every request, from a cache it
    updates when the level changes, and ends that device's open requests so
    its next one meets the new level. `principalAuthorityKind` judges such a
    device `remote-device`, so every check of the host's person refuses it and
    the product dispatch holds it to the catalogue, and at Read only to the
    reads, before any route runs; a narrowed device can never raise itself.
    Read only keeps eligible pending Work, harness and MCP tool requests
    visible on the phone. The cards omit decisions and editable answers.
    On the phone, Read only disables **New thread** with an explanation.
    Existing threads remain openable. When the person chooses another
    computer, creation waits for that computer to confirm access.
    The phone refreshes standing while its start or thread screen is in the
    foreground and when it returns, so host-side changes reach open screens; a
    refresh that meets a read still running is owed once that read settles. A
    paired browser refreshes it the same way while its page is visible, when
    the page becomes visible, and when the network returns. The open This
    browser device panel shows that level and its explanation, and names none
    until the host has confirmed one.
    Routes that change something but rode a read action before (revising or
    refreshing a Canvas, a connector's sign-in and operations) carry their own
    write actions, and the local-servers commands route and the server proxy
    are outside Read only. A connector app's own tool calls and other requests
    (`/api/extensions/app-tool-calls`, `/api/extensions/app-requests`) carry
    no catalogued action, so only a device paired at Full reaches them, as the
    routes themselves require. A device's own sign-out, key rotation and
    self-revoke keep working at every level. Hub-introduced devices and agent
    grants have no level and keep their own limits. The own-device answer
    (`/api/remote/auth/device`) reports a device's own `accessLevel` beside
    `actsAsHostPerson`, for a device the host's person paired only, so a client
    can say why a control is missing; like `actsAsHostPerson` it grants
    nothing.
  - **A device confirms its own actions** (maintainer request, 2026-11-30).
    Where a window confirms a Code action natively (staging, unstaging or
    reversing hunks in Review, a Simulator action such as Allow input), a
    device its person paired at Full or at Approve and steer confirms it on
    its own screen: the paired browser's page, the phone's system alert.
    `/api/code/operation-approvals/{challenges,confirmations,cancellations}`
    run the same challenge and confirmation as the desktop's native prompt,
    under the catalogue action `code.approve-own-action`, and mint a one-use
    approval for the device's own scope, so it authorizes only that device's
    next request for that exact effect and context. Read only, a device only
    the hub introduced and an agent grant confirm nothing, and raising a
    thread to Full access keeps its own path. Script in the device's page
    could answer such a question, which is no more than the device's level
    already lets it do: the native prompt protected no hard line for a
    device, so it is not required of one (principle 6). In a Full-access
    thread nothing asks, and outside Strict nothing asks a device paired at
    Full about its person's own clicks in a device pane
    ([When a device action asks](device-workbench.md#when-a-device-action-asks)). A thread's Apple Simulator and Android Emulator share the same catalogue
    actions, `simulator.operate` (`POST /api/apple/toolchain`,
    `POST /api/android/toolchain`) beside `simulator.observe` (the live screen
    and recorded screenshots on `/api/apple/screen-stream`,
    `/api/apple/artifacts`, `/api/android/screen-stream`, and
    `/api/android/artifacts`), with `androidActionActingAs` rewriting the
    actor to the device just as `appleActionActingAs` does, so Approve and
    steer drives both under the thread's access and confirms `open-input`
    through `code.approve-own-action`.
  - **Pause remote access and signing out other devices.** Pausing is a host
    setting journaled as `remote.access-pause-changed@1` with its actor. While
    it is on, the private listener refuses every paired device's session
    request and authenticated request (product, self-service and server proxy)
    with `403` and reason `remote-access-paused`, ends their open requests and
    proxy sessions, and keeps every device record, key and session row; a
    client keeps its pairing and says remote access is paused. A window turns it
    on or off; a Full device may turn it on, which takes its own access too,
    and never off. The pause is kept through a restart, so a host with no window
    reads and changes it from its own shell with `octant auth status`,
    `octant auth pause` and `octant auth resume`, over the same authenticated
    local channel `octant listener` and `octant pair` use; the listener must be
    on for the host to answer. A pause and a level change are read again once a
    request's body has arrived and the request is registered, so neither
    misses an upload still in flight, and the request that made the change is
    the only one of the asking device's left to finish its reply. Pausing means nothing remote reaches the host except the
    person's own computers, so an outside agent's key claim, MCP calls and
    OAuth sign-in (`/api/agent-access/claim`, `/api/agent-access/mcp`, and the
    sign-in routes below) get the same refusal.
    Pausing ends their in-flight calls and milestone streams, and keeps their
    grants for when access resumes. Only the hub's
    member-to-member routes between this person's own computers, which each
    member signs with its identity key, keep working. **Sign out all
    other devices** (`/api/remote/devices/sign-out-others`) revokes every other
    paired device's key and sessions and keeps the asking device; a window has
    no device of its own and uses Revoke all.
  - **Access activity and change notices** (maintainer decision, 2026-11-22).
    Both are read from the journal on each request, so no projection holds
    them and a rebuild neither loses nor invents one. `GET
    /api/access-activity` answers the newest 200 devices added (the
    `device-approved` record, with its level), removed (a revoke, a sign-out
    of other devices, a self-revoke, an expiry) and re-levelled
    (`remote.device-access-level-changed@1`, old and new), each with its time,
    the device's label and who did it: the person at a window (a host record
    for a change only a person makes), a device by label, an agent grant by
    name, or the host itself for an expiry. A change notice is derived when a
    paired device or an agent grant's session (a `remote-device` actor; an
    agent grant acts under its scope id) raised a thread's level strictly up
    the level order (`guardrail.access-raised@1` at thread scope, beside the
    lowering `guardrail.level-lowered@1`, and every other direction under
    `guardrail.level-changed@1`; a move between Auto and Accept edits is not
    one) or added or replaced a provider key (a `provider-key`
    request that records `keyChange`, `added` with the key's random pool id
    or `replaced`, completed as `stored`; never the key). A window's own
    change raises none. `GET /api/change-notices` shows the undismissed ones
    to a window and to a device paired at Full, other than the device that
    made the change; every other principal is refused on both reads. Dismiss,
    Undo and Revoke (`POST /api/change-notices/{dismiss,undo,revoke}`) act
    only on a notice the caller sees and journal
    `access-notice.dismissed@1` with the outcome and who acted, so it stays
    gone across a restart and on every client. Undo runs the change's own
    command as whoever pressed it: the thread's level command back to the
    level before, refused unless the thread is still at the raised level; or
    the key pool's journaled remove of exactly the added key, refused once the
    provider's keys changed again. A replaced key has no Undo, since the
    earlier key is not kept. Revoke uses the device revoke or the agent
    grant's revoke. A key's Undo and Revoke stand in for routes that take a
    window only with the desktop bridge secret, so from a window the notice
    routes need it too and refuse a window capability alone. A desktop window
    runs a key's Undo through the notice route the desktop sends with the
    secret, and the revoke through its own device and grant controls, after a
    fresh read shows the notice still current (the read names the added key's
    pool id only while Undo can still remove exactly it). A device paired at
    Full uses the notice routes on its own session. The change feed's
    `access-activity` and `change-notices` topics refresh both without a
    reload. Notices stay in the app: none is sent to a phone's push path or
    by email. The phone app reads both over its own device session while it
    is in front of the person and shows them in each paired computer's
    Settings panel to a session the host says acts as its own person, with
    Undo, Revoke or End access, and Dismiss as the host offers them (a revoke
    asks first and is confirmed on the phone), and shows nothing to any other
    session.
  - **Follows and reads the host's lists.** A person-paired device follows the host's Machine change feed while a list or a thread is in front (`GET /api/machine/changes`), and reads its bounded thread list with older settled and archived pages on request (`GET /api/thread-list`) (maintainer decision, 2026-12-13); a device paired below Full, a hub-introduced device and an agent grant are refused both.
  - **Private folders on a paired device.** A writable device acting as
    the host's person can request **No Project** or **Turn into Project**
    through the [scratch folder commands](workspace.md#scratch-folders).
    The host rechecks the device and records it as the actor. A restricted
    session, a hub introduction alone or an agent grant cannot create or
    promote a scratch folder. Even a fully paired device cannot create
    or send a [Tools off](thread-lifecycle.md#tools-off-for-a-folderless-conversation)
    conversation.
  - **What a person-paired device does.** As at a local window, a person
    can set a thread, a Project or the default to Full access and start
    a Work or Code thread there without an owner unlock. The same device
    changes a Project's access, actions, Work Developer tools, desktop
    recipe, provider trust, "Agents may merge",
    coordinator and wake switches, and Shield model; remembers a tool approval
    and reads and revokes remembered ones; installs, updates, trusts, enables,
    and removes a package, adds a server, pins a plugin, and signs in to or reconnects a server; sets up a file-arrival or event routine and lists the event sources, journaled as the device (`/api/automations`; maintainer decision, 2026-11-13); lists the files of a Work thread whose Project lives on a server, held to the device session's lifetime where a window's listing is held to its native request (`/api/work/files/listing`; maintainer decision, 2026-11-13); scans the host for installed provider commands and connects what the scan found, the provider journaled as the device (`/api/providers/discovery/scan`, `connect`; maintainer decision, 2026-11-13); reads the catalog of Projects on a server and a server's load (`/api/server-projects`, `/api/server-projects/resources`; maintainer decision, 2026-11-13), and binds, renames, and removes a server Project and changes its saved actions and Developer tools switch, in records that name the device, runs its setup check (`/api/remote-setup-check`), and opens its preview through the relay (`/api/server-project-preview`); submits, reads, and cancels provider cloud jobs, journaled as the device (`/api/provider-cloud`); scans and removes the host's worktrees and Xcode build data (`/api/code/host-worktrees`, `/api/apple/xcode-build-data`); switches a Canvas to another design system or to none (`/api/canvas/design-system-apply`); reads the local provider usage history and resets or trims the host's usage ledger, whose audit row names the device (`/api/usage/local-history`, `reset`, `retain`; maintainer decision, 2026-11-13); lists, reads, creates, and saves a Project's design systems (`/api/design-systems`; maintainer decision, 2026-11-13); reviews and enables discovered skills and reconciles the skill folders (`/api/extensions/skills`; maintainer decision, 2026-11-13); adds, changes, and removes a provider, starts a
    provider sign-in, and stores, replaces, or removes a provider key
    ([Provider credentials](credentials.md#provider-keys-and-the-credential-broker)); navigates and types in the host's agent Browser and reviews its session, upload, and download permissions, for every active Work or Code Project, since no workspace on the host is bound for a device; takes a Browser page over from the agent and hands it back (`/api/browser/contexts/take-over`, `hand-back`, `/api/browser/remote-control/`), watches a headless page live without holding it (`/api/browser/remote-control/watch`; a device below Full, a hub-introduced device, an agent grant and a caller with no session are refused `remote-control-not-person`), reads a signed-in profile's page, reads and takes captures, chooses a task profile, manages Browser profiles and extensions, and lists, runs, and deletes flows, an agent saving one on its turn; writes to a thread terminal and lists, reads, and starts a
    thread from a terminal session; stages, commits and pushes in a Code
    thread's checkout, makes a branch there and switches and pulls it
    (`/api/code/commands`; maintainer request, 2026-12-26); merges a pull request or a stack, acts on
    a pull request, and switches Merge when ready, Auto-fix and Babysit.
    Making, switching and pulling a branch are the person's alone: a device
    below Full, a hub-introduced device and an agent grant are refused all
    three. A device at Approve and steer stages, commits and pushes as an
    agent does, so its push reaches only the thread's own branch. Staging,
    discarding, committing, pushing and bringing a run home can wait behind
    other work in the checkout. A dropped connection stops none of them. A device that was
    revoked, moved to another level or paused meanwhile has nothing started:
    the host asks again as each one starts.
    These actions include supported GitLab merge requests under the same
    [host checks](pull-requests.md#git-and-pull-requests).
    `GET /api/code/forge-accounts` returns only forge, host and login for
    review matching. A device below Full, a hub-introduced device and an
    agent grant cannot read that account list. GitLab sign-in and its
    connection diagnostics stay local. It answers GitHub and Linear issues
    with the accounts signed in on the host, each answer journaled as the
    device (`/api/issues/actions`, at most 40 KiB, and the read its controls
    choose from, `/api/issues/action-context`; both exact, `POST` only and
    uncatalogued, so a device below Full, a hub-introduced device and an agent
    grant are refused both; maintainer request, 2026-12-26;
    [The person's issue answers](pull-requests.md#git-and-pull-requests)). The person also approves or
    declines a coordinator's proposed worker; reads a coordinator's playbook
    runs and its Project's playbooks, answers, withdraws and stops them,
    deletes a playbook and changes the three playbook limits, journaled as the
    device (`/api/playbooks`; reported to the maintainer for veto, 2026-12-09;
    [Coordinator threads: Playbooks](coordinator-threads.md#playbooks)); reads a
    Project's workflow files and runs and enables, disables, validates, starts,
    continues, retries, reauthorizes and cancels them, each journaled as the
    device (`/api/workflows`, exact entries answering at most 2 MiB; a device
    below Full, a hub-introduced device and an agent grant are refused every
    one, Validate included; [Workflows: Routes](workflows.md#routes)); opens its own Project terminal
    and a Private Project browser page; makes, changes, and revokes agent
    grants, issues their connection codes and confirms their keys
    (`/api/agent-grants/commands`); imports an HTML page into a new Canvas in
    the Project its request names; sets a
    routine's level and agent merge; changes, resumes, runs now, or moves a
    routine whose runs take Full access, or sets one up in a Full access
    thread, and reads a webhook routine's endpoint when the routine's runs
    take Full access (maintainer decision, 2026-12-08;
    [Routines](routines.md#routines-and-the-automation-center)); answers native harness approvals and
    questions and a thread's network access proposals, a Project rule included;
    approves a language server or debug start; reviews and clears a thread's
    outside-content mark; edits person memory and spend ceilings; reads and
    changes the host's [review flows](review-flows.md), journaled as the device
    (`/api/review-flows`, uncatalogued so Full host-person and local windows
    only; a device below Full, a hub-introduced device and an agent grant are
    refused both); changes
    Canvas public links; asks for a compaction; sets Continue after restart;
    reads and replaces the host's shell settings through `GET` and `POST /api/shell/settings`, a thread's Reply detail included, journaled as the device (maintainer decision, 2026-11-13; a device has no window on the host, so a window's bootstrap and workspace commands stay a window's); confirms or declines Project memory confirmation cards for its own turns (`/api/projects/memory/proposals`, `/api/projects/memory/proposals/decide`, journaled with the device actor); answers one-use credential cards for its own Code turns (`/api/credential-requests`, transient with no secret echoed back or journaled); reviews, approves, denies, and cancels saved-command credential runs for its own Code turns (`/api/secret-stores/command-bindings`, journaled with the device actor, while saving or removing bindings stays local-window only); reads a thread's active Plan (`GET /api/plans`, catalogued as `project.overview.read`, agent grants refused) and approves, withdraws, or updates a Plan's step status (`POST /api/plans/commands`, uncatalogued so Full host-person and local windows only, agent grants refused); reads and changes a thread's goal and its goal loop, and opens and answers from its Side Chat ([Goals and Side Chat from a device](#goals-and-side-chat-from-a-device)); searches pull requests and tracker issues read-only for `#` composer mentions (`POST /api/thread-mentions/trackers`, catalogued as `project.overview.read`, agent grants refused, while `/api/thread-mentions/commands` remains local-window only); reads connected hub spokes' provider plan limits on an acting hub (`GET /api/usage/hub-members`, uncatalogued so Full host-person and local windows only, agent grants refused); reads the pending requests it can answer, fleet activity, provider limits
    (and asks for a refresh), and the protected files list, which it also
    changes; controls the host (status, data map, service lifecycle, backup,
    restore guidance, memory limits, retention, purge); and lists, renames,
    and revokes paired devices, makes a pairing code, and approves or denies a
    new device's request. Ship (`/api/ship/*`) stays deferred and local-window
    only for now. It never approves a request made with its own key,
    and revoking every device takes the asking one with the rest. The paired
    browser offers these where its shell has a control: the thread access
    picker, Default access (including "Ask again" for retained Project image and
    video generation choices, and Chat mode generation choices when retained),
    starting a Work or Code thread, tool prompts, Project memory confirmation
    cards, one-use credential cards and saved-command run approvals, a
    coordinator's proposed workers, Code thread Terminal with the Browser grant
    switch, Browser downloads view and direct "Let agents download files"
    toggle in the thread Browser panel, Computer settings › Extensions,
    Providers (key entry and Claude artifacts switch included), Threads,
    Compaction, Orchestration, Navigator & background tasks, Permissions
    (including Browser uploads and downloads and Recurring downloads), Agent
    access, and Paired devices; the phone offers Project memory confirmation
    cards, one-use credential cards, saved-command run approvals, and a
    coordinator's proposed workers too. The phone offers the thread, Project, and default modes and
    Always allow in this Project on a rememberable tool prompt.
  - **Agent choices in the composer.** A local window or a browser or phone
    paired by the host's person at Full can read `POST /api/thread-mentions/agents`.
    The host checks the mode, active parent, authority, tool access and Project
    before listing choices. The parent must belong to the asking window's
    layout. For a device the host resolves the parent from its own records,
    without requiring a desktop window. Drafts use a Plan ceiling. The route
    accepts no caller-selected access level. It grants no actions to an agent
    or a device introduced by a hub. See [linked computers](hub-and-spokes.md)
    for the checks at the destination.
  - <a id="goals-and-side-chat-from-a-device"></a>**Goals and Side Chat from a
    device** (maintainer request, 2026-12-26). A device paired by the host's
    person at Full reads and changes a thread's goal (`GET /api/goals`,
    `POST /api/goals/commands`) and its loop (`GET /api/goal-loops`,
    `POST /api/goal-loops/commands`), on a thread it can open whose Project
    is active. Changes are journaled as the device. All four routes are
    uncatalogued and check the principal themselves, reads included: a device
    below Full, one paired by someone else, one a hub introduced and an agent
    grant are refused. A loop still runs under the thread's own access and the
    ceiling the person set, so starting one from a device widens nothing.
    `POST /api/side-chats/commands` takes the same callers and exactly two
    commands: `open-side-chat`, and `prepare-side-chat-return`, which prepares
    a chosen reply for the source's draft and sends nothing.
    `/api/thread-mentions/commands`, which holds the other mention commands,
    stays a local window's.
  - **Paired setup.** A Full device acting as the host's person can start,
    cancel or finish supported CLI sign-ins, change accounts and sign out.
    The CLI and its credentials stay on the destination. Codex uses device
    authentication remotely. The host also advertises [supported separate
    ACP accounts](runtime-acp.md#separate-acp-account-sign-in). Grok Build,
    Kimi Code and Kilo use device codes. Claude Code, Devin and both Google
    sign-in choices for Antigravity can accept a provider code. Changing a
    separate login affects only that profile. The host refuses standalone
    logout for it to protect the shared personal login. It can
    adopt a runtime from its own latest scan for the matching driver. A paired client
    cannot author a picker receipt or select an arbitrary executable.
    The client-only desktop offers Providers, Threads, Compaction,
    Orchestration, Navigator & background tasks, Sync and Updates. Computer-specific settings use only the selected
    host's session and recheck access while visible. The host enforces access
    on every request. Connect profile and thread settings opt-in remain local.
  - **What stays on the host (settled 2026-12-11).** The private listener
    intentionally keeps these controls host-local — they are not open remote
    gaps: the listener's own administration and the rest of the desktop bridge,
    whose routes answer only the bridge secret a local window holds and whose
    native controls (folder/file pickers, external editor) exist only on the
    host; a window's own shell (its bootstrap, workspace commands and local
    sessions); Browser profile management pages and Keychain cookie import;
    worktree setup; linking a secret store, pointing a key at it
    (`/api/secret-stores/settings`, `/api/secret-stores/commands`), and saving
    or removing command credential bindings; choosing a new executable or a local
    skill or Code package folder through native pickers;
    a server Project's host-loopback port forward and listener discovery
    (`/api/server-project-listeners`); and whole-host export (unbounded bulk
    host data). Granting a site login permission in the Browser
    (`/api/browser/credential-use`) is open to a person-paired device for the
    page it holds; linking or unlocking the store it reads stays at the
    machine. Removing a provider together with its key is done as two actions
    from a device (remove the provider, then remove the key).
  - **The journal names the device.** A person-paired device's change is
    journaled with the device as its actor (`remote-device`, its id), resolved
    once from the authenticated principal and never from the request; a local
    window's change stays the local person's, and what the host does on its
    own keeps the host's actor. A server test refuses a module that judges a
    device as the person without resolving that actor, with no module still
    exempt as an open gap. The same holds for the rest of what a device does
    (maintainer decision, 2026-11-13): pausing, resuming and steering a
    harness run; signing out of a provider, a connector or a cloud sign-in; a
    memory-limits change, whose payload says a device made it; and a sign-in
    the host completes after a restart, attributed to the device that began it
    from the journal's own start record. The Browser routes hand the same
    actor to the profile, extension, flow and capture services, so each
    journals a person-paired device's change as the device's. A sign-in begun by a paired device
    retains that device as actor through completion. A sign-in begun at the
    host's terminal or in a local window is the local person's. A device
    is named by its own id in every record, a restricted device's included;
    a second test refuses a module that writes a device's actor under any
    other id. A Code operation's own events name whoever started it, a local
    window or a paired device: what the request journals names its caller,
    and what the operation journals after answering (a turn's streamed
    output, a terminal's) names whoever its first event names. A person's
    action that lands on a turn another principal started names the person
    who acted: a Stop's marker and an approval's answer on the turn that
    asked name the window or device that sent them. An operation
    the host starts by itself (a routine, a recovery) and what the host
    settles by itself after a restart (a turn the restart cut off) are the
    system's. Cancelling a connector sign-in that is still waiting, by
    signing out or by removing the server, names whoever cancelled it, never
    whoever began the attempt. Adopting a session started outside Octant
    journals the adoption, the imported earlier conversation and (in Code)
    the thread's session-ready record as whoever adopted it, the local person
    or the paired device that asked; the payloads are unchanged.

  A directly linked computer acting on a peer's threads is such a remote
  principal on the receiving host, held to that host's direct grant.
  Group membership alone authorizes no thread operations. A peer can
  never approve, read credentials, or loosen confinement on it
  ([Hub and spokes](hub-and-spokes.md), built). An outside agent on
  another machine on the person's own network is a third such principal, held
  to an agent grant the person creates over the loopback administration
  channel (`/api/desktop/agent-access`, `octant agent-access`): named Projects,
  modes, a highest level (Full access included when the person chooses it for
  the grant; maintainer decision, 2026-11-12; the grant's guard holds the agent
  to that level and to its closed list), tools, models, limits, and expiry.
  Picking Full access for a grant shows the one-time Full access warning
  first, and `start_work` then accepts an explicit Full access for that grant
  alone (maintainer decision, 2026-11-13).
  It reaches only `POST /api/agent-access/claim` and `POST
  /api/agent-access/mcp` on the listener's pre-auth surface, LAN-private and
  Tailscale sources only, authenticated by a signed bridge proof, a bearer
  agent key, or an OAuth token (`oat_`) an app received by signing in. The
  sign-in routes sit on the same pre-auth surface, each judged by its own
  handler: `GET /.well-known/oauth-protected-resource/api/agent-access/mcp`
  (and its root form) and `GET /.well-known/oauth-authorization-server`,
  `POST /oauth/agent-access/register`, `GET` and `POST
  /oauth/agent-access/authorize` (the sign-in page, the only one that takes a
  query, under a policy only the page itself writes), and `POST
  /oauth/agent-access/token` and `/oauth/agent-access/revoke`. They answer only
  on the listener's Tailscale name with the Tailscale certificate and on the
  loopback server; a LAN address with the listener's own certificate refuses
  them. A sign-in finishes only with a sign-in code the person made for a
  grant or an approval from a device the host's own person paired at Full
  (`/api/agent-grants/sign-in-requests/approve`; any such device may read and
  deny one) ([Agent access: OAuth sign-in](agent-access.md#oauth-sign-in)); each tool runs in process as a paired-device principal whose
  device id is the grant's own scope id, after a guard that admits only the
  routes the tools use inside the grant, so every device clamp applies too.
  An MCP client on the host's own computer may hold such a grant too, joined
  and confirmed the same way: the loopback server serves it the same `mcp`
  route alone, with the same signed proof, through
  `octant agent mcp --connection <file> --local` (maintainer decision,
  2026-11-14); loopback adds nothing to the grant.
  It never answers approvals or adds Projects, its threads are journaled as its
  own and marked as outside content, and revoking the grant ends its sessions.
  Settings › Computers & devices › Agent access administers grants from a local
  window or a paired device (not built yet: today a paired device may list
  them and revoke one through `/api/agent-grants`, never make or widen one)
  ([Agent access from other machines](agent-access.md)). The listener, pairing tickets, pairing
  decisions, and device inventory are administered by a local window over the
  host's loopback administration channel (the desktop bridge secret plus a
  registered window capability, which both Settings → Computers & devices and the
  `octant listener` / `octant pair` / `octant auth` commands use). Pairing
  tickets, pairing decisions, and the device inventory are also administered
  by a device the host's own person paired, over its own session under
  `/api/remote/`, so a new device is always
  approved by a party the host already trusts (maintainer decision,
  2026-11-12); the listener itself is administered only over the loopback
  channel, and the private listener forwards none of its routes. A listener enabled there is
  remembered owner-only under the data directory (the boundary that holds the
  host identity key), with a pasted certificate's TLS key or, for a self-made
  certificate, only that it is self-made, and re-enabled when the server
  starts; a server shutdown keeps it and only a local disable forgets it.
  A paired client the host's own person paired uses the host's agent Browser
  as a local window does (maintainer decision, 2026-11-12): it navigates,
  types, chooses a list option, drags, uploads, saves a download, opens,
  switches, and closes tabs, takes the page over from the agent and hands it
  back, writes to a thread terminal, answers profile site approvals, and
  raises a thread to Full access or starts one there. The host's navigation
  guards and site approvals apply to it as they do to a window, with one
  difference: only an address typed at a local window or by a device the
  host's own person paired at Full follows a redirect to a site outside the
  approved origins, as that person's own view
  ([Refusal and expiry recovery](browser-agent-tool.md#refusal-and-expiry-recovery);
  maintainer decision, 2026-11-26); a restricted or hub-introduced device's
  navigation refuses it. Each
  action is journaled with the device as its actor. Built: it navigates,
  types, and sends every page action the route takes, writes to a thread
  terminal, and sets Full access. A
  paired client the hub's roster introduced may click, hover, scroll, and
  press keys in the host's agent
  browser, and list its tabs, but may not navigate it, type into it, choose a
  list option, drag, upload, save a download, or open, switch, or close a tab. Those clicks
  and keys can still follow a link or submit a form within the context's
  approved origins; the host's navigation guards refuse any page outside them,
  so such a client cannot take the host browser to a new origin.
  Not built yet: no paired client takes the page over from the agent or hands it
  back; that hold is the person's at a window of this computer, checked by the
  route
  ([Person and agent together](browser-agent-tool.md#person-and-agent-together)).
  An owner device on a host's own owner list acts on the product routes as the
  person, with no unlock (maintainer decision, 2026-11-30), and so does that
  owner computer's desktop window (maintainer decision, 2026-12-01). While the person
  requires an unlock of it, it is held there as a roster member, with no
  per-action unlock on the product routes (removed by maintainer decision,
  2026-11-13), and acts through the hub's own owner routes, where it raises a
  thread's or Project's level and its runtime approval answers ride the
  five-minute unlock session by default, an unlock for each answer being a
  setting
  ([Hub and spokes: owner devices](hub-and-spokes.md#owner-devices)).
  - **Pairing budgets.** Hello and claim share ten requests per source per
    minute and sixty per host. A window waiting for approval polls its ticket's
    status once a second for up to the ticket's five minutes, which that budget
    cannot carry, so a status read for a ticket that exists, is still waited on
    (undecided and unexpired, or approved and still readable, below), and
    arrives with that ticket's own proof draws on a bucket of its own: 120
    reads per ticket per minute (the window's 60 with room for a retry), at
    most 600 over the ticket's life, under a ceiling of 240 such reads per
    source per minute so a source holding many tickets cannot multiply the
    rate. None of it counts against the per-source or per-host hello and claim
    budget, so other addresses filling the host budget cannot starve a window
    out of learning it was approved. Every other status read (an unknown,
    expired, denied, or wrongly proved ticket, an unreadable body, or a request
    the host cannot check) stays on the per-source budget, so the route cannot
    be used to probe for tickets or to flood. Once a source is over budget its
    wrong guesses are refused before the handler and record no failed attempt;
    that is no opening against a 256-bit proof. The check reads the ticket
    without recording a failed attempt. Because it reads the body before any
    budget is charged, a source over its ticket allowance is refused before the
    read, and a source may have at most four such reads open at once (a
    second's bound each); its surplus is refused without a read.
    The hello of an already paired browser shares that budget, and a reload
    spends several hellos, so a few reloads in a minute can draw a 429. A client
    treats that 429 as the host asking it to wait, never as a rejection: the
    pairing and device key stay, the person sees a "Too many requests" notice
    instead of "Pairing failed", and the resume runs again once the
    `Retry-After` the host named has passed (a minute when it names none, at
    most five). The budget itself is unchanged.
    A person who approves after the window has failed, closed, or never
    reached the key step leaves an approved device that no client holds a key
    for, so the host removes it: an approved device that has not signed in once
    (no session) by the time its ticket would have expired, or 30 seconds after
    the approval if that is later, is revoked with reason `pairing-abandoned`,
    journaled as any revoke is, by the gateway's one-minute sweep. Until that
    deadline an approved ticket's status stays readable, so an approval made in
    the ticket's last poll interval still reaches the window. A device that has
    signed in, or whose credential has rotated, is never removed this way, and
    a restart forgets the deadline rather than risk removing a device whose
    client still holds its key.
  - **How long a pairing lasts.** A paired device's registration has one
    deadline: its pairing time plus the length the person chose under
    Settings › Computers & devices, Keep devices paired for: 7 days, 30 days (the
    default, the deadline every registration recorded before the setting
    existed), 90 days, 1 year, or Never expires (maintainer decision,
    2026-11-13). Using a device does not move the deadline. Sign-in (the
    challenge and the session it mints) and every signed request read the
    deadline itself, so a device past it is refused as expired before the
    expiry is reconciled into its state, and it must pair again. Never
    expires records the latest instant a timestamp can state, so only Revoke
    ends such a pairing; Revoke ends any pairing at any time whatever the
    setting. The setting is a shell setting, so a local window or a device
    the host's own person paired changes it (`/api/shell/settings`; any
    other device session is refused). Changing it moves every still-current
    pairing to its own pairing time plus the new length, one
    `remote.device-registration-deadline-changed@1` per device journaled as
    the person who changed it, whether or not the listener is on, in the same
    journal transaction as the setting: a failure or a stop part way keeps
    neither, so the chosen length is never in force with older deadlines. A
    shorter length can expire some devices at once (their sessions and streams
    end when the listener is on), and a longer one or Never lifts the deadline.
    While the listener is on, its once-a-minute sweep expires every active
    device past its deadline the way reconciling expired devices does, ending
    its sessions and any product stream it opened before the deadline, which
    no later request check would otherwise reach.
    A pairing already past its deadline, expired, or revoked is never
    revived. Rationale: counting from pairing makes the outcome of a change
    predictable from the device list alone, and refusing to revive a lapsed
    pairing keeps a longer setting from silently restoring a device the
    person may have stopped trusting. The session lifetimes (15 minutes idle,
    12 hours absolute, with rotation) are separate and unchanged; a session
    never outlives its device's deadline.
  - **Host identity on every connection.** Every hello request a client
    makes names a fresh client nonce, 32 random bytes in unpadded base64url:
    `GET /api/remote/hello?clientNonce=…`. The host hello carries the host
    identity public key (DER SubjectPublicKeyInfo, base64url), its fingerprint
    (SHA-256 of those bytes, lowercase hex), that client nonce, an expiry, and
    a signature over the hello. Every client (phone, desktop window reaching
    another host, and the paired browser page) checks that the key hashes to
    the stated fingerprint, that the hello echoes the nonce it just sent, that
    the signature verifies, and that the hello has not expired (allowing two
    minutes of clock skew) before it sends a pairing claim or a challenge
    request. At pairing it records the proven fingerprint with the device
    registration; on every later hello it also requires the proven host id
    and fingerprint to equal that record. The paired browser page claims a
    ticket only through a hello answering a nonce it sent itself.
    - **Signed payload.** A hello answering a client nonce is signed as
      `octant.host-hello.v2`, a newline, then one JSON array of the hello's
      fields in a fixed order (product id, host id, display name, key
      fingerprint, build version, protocol range minimum and maximum, the
      authentication versions as a nested array, security floor, remote
      origin, host nonce, client nonce, expiry). Version 1 joined the fields
      with newlines, and a display name or build version may itself hold a
      newline, so two hellos could join to the same text; the JSON array
      decodes to exactly one hello.
    - **Hello route.** The route accepts no query or exactly one
      `clientNonce` of 22 to 128 base64url characters and refuses anything
      else with 400. A request without a nonce, from a client built before
      client nonces, gets the version 1 hello it verifies, without the field.
      Outcomes:
    - A hello that states the paired fingerprint without proving the key,
      relabels another host's signed hello, or answers another request's
      nonce (a recorded hello replayed) is refused with "This host could not
      prove its identity". An expired hello is refused the same way.
    - A proven hello from a different host id or key is "host identity
      changed".
    - A hello with no key or no client nonce, or a 404 for the hello request
      (a host built before client nonces treats a query on that route as an
      unknown route), comes from a host built before these checks. The client
      refuses it as incompatible and asks to update the host. It never asks
      again without a nonce.
    - No refusal deletes the device key, and neither does a 401 naming the
      device revoked or expired: those answers arrive before the client has
      authenticated the live peer. The key goes only when the person pairs
      again (the new approval replaces the origin's other registrations),
      signs out, or removes the host from the desktop's federated hosts.

    What this does not stop: the client nonce proves the key holder answered
    this hello request, but nothing after the hello is bound to that answer,
    and the client does not check the negotiation record's `hostSignature`.
    Something that can reach the real host while it answers at the paired
    address (a relay that terminates TLS for the listener's name with a
    certificate the client trusts) can pass the live hello through and
    answer or forward the rest. Pinning the listener certificate, in the
    client trust rule and one-step pairing below, is what closes that.
    Anything that answers at the address can still refuse service, for
    example by signing a hello with its own key, answering 404, or answering 401. First contact is trust on first use over TLS.

    Rollout. The client nonce ships with hello verification, in one release.
    Clients built before hello verification send no nonce and keep getting
    version 1 hellos, so updating a host first never locks them out (apart
    from the strict-decode limit below). An updated client refuses a host
    built before client nonces as needing an update and keeps the pairing,
    so the host should be updated with or before its clients.

    Records written before hellos were checked need no migration: the host has
    always stated the SHA-256 of the key's SubjectPublicKeyInfo, so those
    fingerprints already pin the key. Clients that decode the host hello
    strictly (built before host answers ignored unknown fields) refuse a hello
    carrying the key, so a host with this check ships only after paired
    clients run a release that ignores unknown hello fields. The listener's
    `certificateFingerprint` is likewise the SHA-256 of the leaf
    certificate's SubjectPublicKeyInfo, not of its PEM text. It is shown in
    Settings and by `octant listener` for the person to compare, and no
    client pins it.

- **Desktop identity controls.** The desktop-owned native signing service is
  separate from the listener/member P-256 identity above, the roster signer,
  owner-presence unlock and the profile/control UUID. It keeps a random
  32-byte secret in the native store and returns only SHA-256 of those raw
  bytes as a lowercase fingerprint, or a base64 HMAC-SHA256 over the exact
  caller payload. Its production API has ensure, sign, explicit rotation and
  recovery state; it never exports or imports the key. Local owned-window
  status/rotation/recovery IPC uses this service. A failed store/helper leaves
  this identity recovery-only while the local desktop remains usable. The
  expected fingerprint parameter proves only a former Mac singleton's legacy
  migration; it does not pin the currently scoped key or authorize adopting a
  Windows legacy target. macOS uses the Keychain helper; the existing Linux
  desktop path has no native implementation of this separate service.
  Windows' internal prerequisite and its admission limits are specified in the
  [Current Release Boundary](../architecture.md#current-release-boundary).
- **Listener certificate.** The listener serves a certificate and key the
  person pastes exactly as given, or, when enabled with neither (the
  administration route without PEMs, or `octant listener enable` without
  `--cert` and `--key`), a certificate the host makes itself. A pasted
  certificate always wins, and the self-made key then stays unused on disk.
  A bare `octant listener enable` reuses the host's saved listener settings —
  address, port, and the certificate and key already stored, pasted or
  self-made — and refuses, naming `--hostname` and `--port`, when no
  listener settings have been saved; explicit flags still replace the
  saved values for this run and the next.
  - **Key and certificate.** The self-made key is its own ECDSA P-256 key, not
    the host identity key, which signs the remote hello and whose rotation
    revokes every device. The certificate is a self-signed X.509 v3 leaf for
    it: SHA-256 signature, a random 128-bit serial, basic constraints not a
    certificate authority, extended key usage server authentication, one
    subject alternative name for the listener's address (an IP entry for an
    address, a DNS entry for a name), valid for one year. An in-tree DER
    writer encodes that one shape, because the platform crypto API makes keys
    but not certificates; its tests read the result with the platform X.509
    reader and complete a TLS handshake against it.
  - **Storage.** The key is `remote/private-listener-tls-key.pem` and the
    certificate `remote/private-listener-tls-cert.pem` under the data
    directory. The directory is narrowed to `0700`. Each file is written to a
    staging file created exclusively, `0600`, without following a link, then
    flushed, renamed over the target, and the directory flushed, so a crash
    leaves the old file or the whole new one. Both files are opened without
    following a link and without blocking, and anything but a regular file is
    refused. The listener's bind and origin are checked before either file is
    touched, so a public or malformed address never makes a key, and a name
    the certificate cannot carry (an IPv6 zone, or a DNS name that is not
    lowercase ASCII labels of 1 to 63 characters) is refused.
  - **Key refusals.** The host refuses a key file that another OS user owns
    or that other users can open: the listener reports failed with
    `tls-key-exposed` and serves nothing, and the file is left as it is. That
    check reads the owner and mode bits only; an access control list that
    lets another user read the file is not detected. A key file reached
    through a link, that is not a regular file, or that is not a P-256 key
    fails as `invalid-tls` and is never overwritten, because a new key would
    silently change the pin. The one exception is an empty, owner-only key
    file, which holds nothing that could have leaked and is what a crash
    before the contents reached the disk can leave: the host makes a new key
    in its place.
  - **Keeping and removing.** Disabling the listener keeps the key. Complete
    data removal deletes the key, the certificate, the remembered listener
    setting, and any staging file a stopped write left beside them, with the
    store, so the listener stays off afterwards; a link in place of one of
    those files is removed as the link, and its target is left alone. The key
    never appears in a route response, the status projection, a log line,
    the journal, a diagnostics read or export, or an error message.
  - **Renewal.** Every enable, restart, and server start checks the
    certificate. One that is missing, unreadable, made for another key or
    address, not yet valid, or within 30 days of its end is replaced by a new
    one for the same key, so renewal and a moved address never change the
    pin. Nothing renews a certificate while the listener keeps running.
  - **Pin and status.** The listener status carries `certificateSource`
    (`self-made` or `pasted`) and, for a self-made certificate, `tlsPin`:
    `sha256-` followed by the unpadded base64url SHA-256 of the certificate's
    DER SubjectPublicKeyInfo. The existing `certificateFingerprint` is the
    lowercase hex of the same hash, shown for comparison, and no client reads
    it as a pin. Only the loopback administration status
    carries the pin; `octant listener status` prints it.
  - **Which apps pin.** The desktop app and the phone app pair with another
    computer from its app pairing code and pin it (below). The phone app's
    web build has no native module that can check a pin, so it refuses a
    code before sending anything. Settings → Computers & devices starts the
    listener form on **Certificate: Made by Octant**, which sends no
    PEMs, and offers **My own certificate** for pasting a certificate and
    key. Moving a listener that serves a pasted certificate starts on **My
    own certificate** instead, because a self-made replacement would cut off
    every browser paired with it. This is how a build without the full `octant` command turns on a
    listener the phone app can pair with.
  - **No browser link.** A browser decides whether to trust the listener
    before any Octant page loads and cannot check a certificate the host made
    itself, so Settings offers no browser pairing link for a self-made
    listener and says why; a browser pairs only with a pasted certificate.
  - **Pairing code.** For a self-made listener that is up, Settings → Computers & devices and `octant pair` offer an app pairing code instead:
    `octant-pair-1.` followed by the unpadded base64url of the JSON object
    `{"origin","ticketId","ticketProof","pin"}`, in that key order with no
    whitespace, holding the listener's origin, a pairing ticket's id and
    proof, and its `tlsPin`. It carries no key material, and it has no URL
    scheme, so no operating system hands it to an app that registered one.
    The ticket is an ordinary pairing ticket — five minutes, single use,
    approved on the host — minted for the listener's own network class,
    because the device claims it over the listener; `octant pair --source`
    naming another class is refused, and a pasted-certificate listener keeps
    the browser link and `octant pair`'s bare ticket. A listener whose origin
    or pin no code can carry is refused before a ticket is minted. Settings
    keeps a code only while its ticket is live and the listener it names is
    unchanged: it drops the code when the ticket expires, when the listener
    moves or turns off there, and when a status it re-reads on window focus
    and every five seconds names another origin or pin, as after an
    `octant listener` change.
    Both show the same text as a QR code, dark on light with a four-module
    quiet zone, drawn by `lean-qr` (MIT, no dependencies), the one QR encoder
    Settings and the CLI share: an in-tree encoder would be more code than
    the rest of one-step pairing. Settings shows the code in the host's own
    window or on a device the host's own person paired (maintainer decision, 2026-11-12).
    While a code is shown, Settings re-reads the listener and the waiting
    pairing requests every five seconds and when its window gains focus, and
    goes on re-reading the requests while one waits, so a phone's request
    appears without leaving the page.
  - **Reading a code.** A reader accepts only the exact text the builder
    makes, so one ticket has one code. A later code version or a pin
    algorithm other than `sha256` is refused as needing a newer Octant,
    never skipped. A missing, extra, or repeated field, a malformed id,
    proof, or pin, a non-canonical base64url spelling, or an origin that is
    not exactly an HTTPS origin is refused as damaged. The origin's shape is
    matched by pattern before `URL` reads it, and its host is taken from
    that match, because the phone's JavaScript engine ships a `URL` that
    only matches patterns: its `origin` keeps credentials and a second port. An origin the listener
    address classifier does not call private LAN or Tailscale is refused as
    not private: for an address literal that means `10/8`, `172.16/12`,
    `192.168/16`, `100.64/10`, `fc00::/7`, and `fe80::/10`, judged on the
    parsed address, never its text prefix. A name is judged by its spelling
    only, so the reader cannot prove a named origin is private: any
    `*.ts.net` name passes, and public Tailscale Funnel names are `*.ts.net`
    too. The client trust rule below closes that before a client sends
    anything. The builder refuses the same contents, so the host never shows
    a code a client would refuse.
  - **Client trust rule.** The client runtime holds one rule every client
    that reaches another host as a paired device applies; each platform's TLS
    layer gathers the facts and sends no request bytes until the rule
    accepts. One request has no stored trust to pass, the hello of
    [Finding computers](#finding-computers-on-tailscale).
    - **What a client keeps.** Each origin's pairing record (the device key's
      metadata and the client host registry) holds that origin's trust:
      `platform`, or `pinned` with a `sha256-` pin taken from a pairing
      code or an old-key-signed listener transition. A record from before pins, or for a pasted certificate, holds
      `platform`. A stored trust that cannot be read is never read as a
      weaker one: the device-key record stops resolving, so the device pairs
      again, and the host registry refuses to load. Replacing the device key
      keeps the origin's trust. The desktop's pinned records and the phone's
      host records also keep the host's routes: every private origin it
      answered `GET /api/remote/routes` with, primary first, replaced by each
      answer and learned after each sign-in. A record without routes has its
      one origin as its only route. One trust, device key and host id cover
      every route, still kept under the primary origin. A paired browser
      keeps one origin.
    - **Routes.** On each new direct connection the desktop tries LAN first.
      Within each class, try paths that failed the previous hello last.
      Prefer the shortest recent round trip from the existing signed-in
      route refresh, then the last successful hello and saved order. Keep
      one sample per path in memory for five minutes. A failed refresh or
      a relay reply supplies no timing. A changed pairing or address list
      drops the samples. No extra requests run to compare paths.
      A manual order takes priority over all automatic choices. The main
      process accepts only a permutation of this computer's known routes.
      Drop retired addresses and append newly learned ones. Show the active
      path, failed paths and standby paths in Settings. Restoring automatic
      order or reordering paths applies on the next connection. An active
      session stays on its own origin. Phones try the last working route
      first. Any enabled relay remains a fallback. The hello, which carries no authority, is dialled
      on the next route 300 ms after the one before or as soon as it fails;
      the first answer wins and the others are aborted, so dead addresses do
      not each spend a full dial timeout. When the relay can follow, the
      direct routes have 3 seconds together, leaving the relay most of the
      15-second handshake. While requests go through the relay, the hello does
      too, unless a look found the computer on another of its private
      addresses. It moves to the next direct route only when the
      attempt sent nothing: the address did not answer,
      was not private, or served another pin. A pin mismatch never leads to
      the relay, and the relay is tried only when every direct route was
      unreachable; a request that may have left is never sent again. Every
      route passes the address rule, the pin and a signed hello, and a hello
      must name the route it was dialled on. A hello from another host stops
      the attempt on every route. Only the hello moves between routes:
      sign-in and every later request stay on the route the hello came from,
      and any other request to the primary origin goes to the primary or the
      relay. A route two paired hosts both name belongs to neither; the host
      that last named it keeps it. Pairing and forgetting read only the host
      paired at an address, so another host's stale route never blocks
      pairing the one there now, and a hub roster refresh keeps a member's
      routes while its key and host id stay the same. When every route fails, the report lists
      each route's kind, address class and stop.
    - **Certificate.** A pinned origin passes only when the served leaf
      certificate's SubjectPublicKeyInfo hashes to the pin. That check
      replaces platform chain, name, and date validation and never falls back
      to it, so a certificate a public authority issued for the same name
      does not pass, and the certificate's dates are not checked: anyone
      holding the key can make a fresh certificate, and a device with a wrong
      clock would be locked out. An origin with no pin passes only on
      platform validation, so it never accepts a self-made certificate. A pin
      naming another hash is refused as needing a newer Octant.
    - **Address.** Before connecting, a client resolves the origin's name and
      refuses unless every address it resolves to is an IP address the
      listener address classifier calls private LAN or Tailscale; one public
      answer refuses the whole name. It connects to the judged address, not
      the name, and judges the connected peer address the same way before the
      TLS handshake starts. An IPv4-mapped IPv6 form or a zone is refused, not
      unwrapped, and so is a zero-padded IPv4 address such as `010.0.0.1`,
      which a URL parser and the system resolver read as octal; the listener
      address classifier refuses it everywhere for the same reason.
    - **Staged trust.** An origin's trust may carry a staged next trust and
      the end of its window. Until then either trust passes, and the first
      connection that passes only the staged one makes it current and drops
      the old; after it, only the current trust passes. A window ending more
      than seven days after the client's now is ignored. Preparation fixes
      the absolute deadline; activation never extends it. A device that has
      promoted the new pin keeps it after that deadline. A device that missed
      the announcement or failed to promote before expiry refuses the new
      pin and needs explicit re-pairing from the host; there is no fallback or
      trust on first use.
    - **Explicit key transition.** For an enabled self-made listener,
      `octant listener prepare-key` generates a new P-256 key without changing
      the serving key. The old TLS key signs a domain-separated payload
      containing the host id, exact HTTPS origin, old and new SPKI pins, old
      public key, preparation time and an expiry exactly seven days later.
      The private stage is written atomically, owner-only under `remote/`,
      before it is announced. Only the public signed envelope appears in local
      status and the `x-octant-listener-transition` header of a successful
      `GET /api/remote/hello`. The CLI displays both pins and the window.
      Reconnect each paired app during preparation so it durably records the
      signed stage under its old pinned TLS connection. Clients validate the
      old public key against the recorded pin, the signature, origin, known
      host id and seven-day interval; response headers from proxied product
      routes cannot introduce or withdraw a stage.
      Before a phone request under staged trust, a handshake-only exchange sends
      zero HTTP bytes, rechecks expiry and persists promotion. The request's
      separate handshake accepts only that proved key, so a storage failure,
      expired stage or key change between handshakes cannot release HTTP bytes.
      `octant listener activate-key --pin <prepared-new-pin>` rechecks that
      exact prepared key and deadline, durably replaces the TLS key, then uses
      the normal listener restart and session invalidation. A lost response
      is checked with `octant listener status`, never followed by a new
      preparation or automatic retry. A failed restart can be recovered by
      explicitly enabling the same listener again; certificate renewal uses
      the already selected key. Host identity and device registrations do not
      change. Desktop main and phone secure storage persist staging and
      promotion without allowing an in-flight response to resurrect a
      forgotten pairing or replace newer registration facts.
      `octant listener cancel-key` withdraws an unactivated stage while keeping
      the old key. Connected apps remove it on their next trusted hello;
      offline copies cannot be recalled and expire at the original deadline.
      Cancellation cannot revert an activated key. No command silently rotates
      a live key on startup, renewal or ordinary reconnect.
      Activation is refused while this computer is an enabled hub or joined
      spoke: signed roster pins retain their separate authority. Disable the
      hub role and leave the hub before activation. Pair affected computers
      directly with the new key. Existing peers cannot fetch a new roster
      through an unknown pin. Roster trust migration is retired (maintainer decision,
      2026-12-11) under the simpler one-person linked-machine model.
    - **Copy.** A pin mismatch says "This isn't the computer you paired with:
      its security key has changed. Octant stopped before sending anything.
      If its key was replaced on purpose, pair again from that computer."; a
      certificate platform validation refuses says "Octant couldn't verify
      this computer's certificate. Pair with the full pairing code or QR code
      from that computer."; an address outside the private network says
      "This computer's address isn't on a private network or Tailscale, so
      Octant stopped before sending anything."
    - **Connection diagnosis.** A failed connection names the step that
      stopped it. The client runtime orders the steps as address (resolving
      and judging the name), reach (dialling), relay (only on a route through
      the hub), certificate, identity (the signed hello) and session (signing
      in), and marks each passed, failed, not reached or unknown. The
      transports tag each failure with its step, and the tag survives every
      wrapper, so the desktop window, the paired browser and the phone show
      the same "Stopped at:" line, up to three fixed next steps for that step,
      and a **Copy connection report** action. A session keeps only the
      failure; the view that shows it reads the step from it, so the step
      names, next steps and report load with that view, not with every
      window. The desktop's main process
      passes only the step and a short reason word across the bridge, never
      the error text. A browser whose platform `fetch` failed cannot see which
      transport step failed, so it says so rather than guessing; so does a
      request that timed out or a host that is busy, since neither names a
      step. A hello the host refused stops at identity. When the hub's relay
      carried the request, the report names the relay route, so the direct
      dial that failed first never reads as passed. The report
      holds the time, app version, route, address class, each step's outcome
      and a redacted error detail: origins, host names and addresses are
      replaced, and it names neither the host nor this device. Rationale:
      "Remote host is unavailable" gave no way to tell an address outside the
      private network from a computer that was asleep.
    - **Node.** The Node implementation, a module the client runtime's
      barrel does not export so browser and phone bundles never load it,
      resolves and judges the address, dials it, judges the peer, and runs
      the handshake with Node's own refusal off, so the rule decides; it
      hands over the socket only when the rule accepts. It requires TLS 1.3,
      because TLS 1.2 renegotiation could present a second certificate after
      the judged one, offers the shared hybrid key-exchange group list
      (`OCTANT_TLS_KEY_EXCHANGE_GROUPS = "X25519MLKEM768:X25519:P-256"` in
      `@octant/contracts`, matching every Octant TLS server and client so
      post-quantum hybrid ML-KEM-768 + X25519 is negotiated whenever both
      sides support it while classical `X25519` and `P-256` peers keep
      connecting; maintainer decision, 2026-12-12), gives a handshake 10
      seconds, and closes the connection when the judgement itself fails.
      Rationale: offering hybrid key exchange first defends captured TLS
      sessions against harvest-now-decrypt-later without breaking older or
      classical-only peers; certificates, SPKI pins, signing keys, and the
      TLS 1.3 minimum stay unchanged. For platform trust it also checks the
      certificate names the origin's host or address itself, since an IP
      origin carries no server name. A name that does not resolve, an
      address that does not answer, and a failed handshake come back as a
      failure value, not a refusal, and nothing was sent. Only its tests can replace name
      resolution, dialling, or trust roots. No other client runtime or CLI
      source turns platform validation off or accepts every server name, and
      a test refuses any that does. Its `fetch` sends each request over its
      own judged connection, refuses a URL on any other origin, never follows
      a redirect, and throws the refusal before any request byte. The desktop
      app's main process uses it; no `octant` command connects to another
      host yet.
    - **Pairing from a code.** The client runtime holds the one flow every
      app follows: read the code, ask the platform for a transport held to
      the code's pin (a client without one refuses with "This version of the
      app can't check that computer's own certificate yet…" and sends
      nothing), request a hello with a fresh client nonce over it and verify
      it, then claim the ticket through that hello. The approved device
      records the pinned trust with its key.
    - **Desktop.** The renderer hands main the pasted text and nothing else.
      Main runs the flow above over the Node transport, then stages the
      origin's pin in memory (ten minutes) and hands the code's ticket and the
      pin back to the window that pasted it. The pin is written to an owner-only
      file under the app's data (`paired-computer-pins.json`, written whole and
      renamed into place) only when the window reports the other computer
      approved, through `octant:paired-computers:settle`. A staged pin is
      reachable only on the three pairing routes (hello, pairing, pairing
      status) of a computer not yet recorded. A computer already recorded stays
      on its recorded pin for every request, since its hello is a live session's
      first call as much as a pairing's, and a code carrying a different key for
      it is refused until the computer is forgotten. Abandoning the pairing,
      forgetting the computer, or letting it lapse drops what was staged and never
      touches a computer already paired.
      Main pins only an origin the listener address classifier calls private
      LAN or Tailscale, and a pin file it cannot read holds no pins. The
      window claims the ticket itself, through the client runtime's pairing
      client, with its device key made and kept in that window's own storage
      (non-extractable, as for any browser). It shows the comparison code, and
      on approval records the computer in its own host registry with the pinned
      trust. The federation lifecycle then connects it like any other host, so
      it appears in the Computer filter and the start screen, and its
      Running services card offers Open (below). There is no per-computer
      window and no session partition for one: an earlier version opened the
      other computer's own pairing page in a window of its own, which left the
      key where no other window could use it.
      The main window's page policy stays loopback-only (`connect-src` names no
      remote origin), so it never connects to a paired computer itself. Every
      request goes through one main-process channel,
      `octant:paired-computers:request`, which sends it over the Node
      transport held to the recorded pin and returns the answer as data. Main
      signs nothing and returns no key material; the window signs its own
      requests. Main refuses a request unless the origin is exactly a listed
      paired computer (an unlisted, forgotten, or re-paired origin is refused,
      and an answer that arrives after the computer was forgotten is dropped),
      the method and path are exactly one of these pairs, the path and query
      being already in canonical form (no scheme, authority, second slash, dot
      segment, backslash, control character, or fragment): `GET
      /api/remote/hello`; `POST` `/api/remote/pairing`,
      `/api/remote/pairing/status`, `/api/remote/negotiate`,
      `/api/remote/auth/challenge`, `/api/remote/auth/session`,
      `/api/remote/auth/server-proxy-session`, `/api/remote/auth/sign-out`,
      `/api/remote/auth/rotate-key`, `/api/remote/auth/revoke-self`;
      `GET /api/remote/auth/device`; `POST /api/server-proxy/grants`;
      `GET /api/server-proxy/forwards`, `POST /api/server-proxy/forwards`,
      `POST /api/server-proxy/forwards/close`;
      `GET /api/host/resources`; `POST /api/code/local-servers/commands`;
      `GET /api/todos` and `POST /api/todos/commands`;
      `GET /api/thread-folders` and `POST /api/thread-folders/commands`, which
      answer only a host-person device
      ([thread groups](workspace.md#thread-groups)); and the Code routes a
      window needs to start a thread on that computer and follow it there:
      `GET /api/code/bootstrap`, `/api/code/navigation`,
      `/api/code/threads/:id`, `.../conversation`, `.../conversation/window`,
      `.../operations/:id/events`, `.../operations/:id/steps`,
      `.../operations/:id/evidence/:id`, and
      `.../events` only with `wait=0`;
      `POST /api/code/commands` and `/api/code/evidence/batch`;
      `PUT /api/code/evidence`;
      `GET /api/projects/bootstrap`, `/api/providers/bootstrap`,
      `/api/provider-usage-limits` and `/api/pending-requests`; `POST /api/providers/commands`
      (including `probe-provider`, since `POST /api/providers/:id/probe` stays local-only, and with a 150-second timeout for CLI updates), `/api/providers/oauth`,
      `/api/providers/device-sign-in/begin`, `/api/providers/device-sign-in/poll`,
      `/api/providers/credentials/{status,set,remove}`,
      `/api/providers/credentials/keys/{list,add,rename,replace,remove,set-active,move}`,
      `/api/providers/discovery/{scan,connect,use-scanned-binary}` (60-second timeout), and
      `/api/provider-cloud`, so Settings in a desktop window can scan, add, check,
      sign in, and store write-only API keys for providers on a paired computer
      (the receiving host admits only a Full host-person paired device and keeps
      `/api/providers/credentials/remove-provider`, `/api/providers/discovery/locate-binary`,
      and `/api/providers/discovery/binary-receipts` refused);
      `GET` and `POST /api/shell/settings`, `GET` and `PUT` on
      `/api/native-harness/routing`, `/api/agent-run-settings` and
      `/api/review-flows`,
      `GET /api/person-memory` and `POST /api/person-memory/commands` for
      Full host-person settings, automatic model choices and
      [review flows](review-flows.md);
      `POST /api/extensions/tool-approvals`, so a
      thread's MCP tool approval that Needs you opens there can be answered
      (the computer answers only its own person's device); `POST /api/extensions/snapshot`, `/connections`,
      `/user-servers`, `/sign-in` and `/mcp-sign-in/relay`, so Settings can read a
      connector's state on that computer and connect it there (each answers by
      the computer's own rules; a view-only session reads the snapshot only); `POST /api/folders/browse`,
      `/api/folders/select` and `/api/projects/commands`, so the window can
      choose a folder on that computer and make it a Code Project there; and,
      only to a member of this host's hub (below), `POST /api/hub/guest`. An
      `:id` segment matches only a lowercase UUID.
      A paired desktop Code thread also carries the Browser client's named
      `POST` operations for scope, contexts, page reopening offers, actions,
      task profiles, credential use, permissions, session grants, profiles,
      extensions, approvals, flows, steps, downloads, captures and remote
      control. The desktop lists each exact path in
      `PAIRED_COMPUTER_ALLOWED_REQUESTS`. The receiving host
      applies the same device and page checks as for a paired web client.
      Only a chooser upload to `/api/browser/remote-control/file` accepts the
      Browser lease, chooser and file name headers and up to 10 MiB.
      Thread events are carried only with `wait=0` because without it the
      computer holds the read open until the next change, past this channel's
      time limit; with it the computer answers once it has caught up, and the
      window reads again on a timer (750 ms after frames, backing off to 3
      seconds), the pace the phone follows a thread at (maintainer request,
      2026-11-19; [Hub and spokes: the hub coordinates](hub-and-spokes.md#the-hub-coordinates-each-member-runs-its-own-work)).
      Anything else, including the relay under
      `/api/server-proxy/<grant>/` and a forward's connections at
      `/api/server-proxy/<forward>`, which the desktop's and the phone's
      forwarder and the desktop's forward listener drive with their own
      signing, is refused. A request carries only the headers a signed
      request has (`accept`, `content-type`, `cookie` naming only the
      computer's Octant session cookies, `origin` equal to the computer's
      origin, `sec-fetch-site: same-origin`, `x-octant-device-proof`,
      `x-octant-csrf`, `x-octant-command-id`, `x-octant-code-thread-id`
      for a thread's first prompt, and `x-octant-hub-link` for a guest
      admission the window signs with its guest key); any other header refuses
      the request. Ordinary bodies carry at most 8 MiB of text or bytes. A `GET` carries none. A
      redirect is returned and never followed. A reply's cookies and any header
      whose name reads as a credential (`authorization`, `credential`,
      `secret`, `token`, `key`) are removed, a reply over 16 MiB or slower than
      30 seconds fails, and ordinary replies arrive whole. The two exceptions
      are successful NDJSON responses on `/api/browser/remote-control/watch`
      and `/api/browser/remote-control/stream`. The opening window pulls one
      bounded chunk at a time. Main checks the pairing before and after each read
      and cancels on viewer cancellation, window reload or destruction, a changed
      pin or 30 seconds without progress. Settings → Computers & devices lists
      paired computers with a Forget action and says which are not connected in
      this window (a pin with no record here, as the earlier version left, which
      must be forgotten and paired again).
      The desktop's forwarder takes no trust from the window either: Open names
      only the listener origin, which must be a recorded paired computer, and
      every relayed request and upgrade is held to the pin read from the pin file
      at that moment, so forgetting the computer stops its open pages at once
      (every page served from its listener, and its WebSockets, ends with it, in
      either browser).
      Forget asks first, then removes the window's host record and device key
      through the federation lifecycle, whose clearing step asks main to drop
      the pin (so nothing can reach that computer) and to close the pages of its
      servers Octant's browser opened; removing the host anywhere else in the
      lifecycle does the same. Forget ends only this app's side: the other
      computer keeps listing the device until it is revoked there. The shared
      helper `clearRemotePageStorage` stays the one way a remote page's data is
      cleared.
      When this host is a hub member or the hub, the window also lists the
      hub and its other members as computers, as a guest of the hub
      ([Hub and spokes: what a hub-introduced device may do](hub-and-spokes.md#the-hub-coordinates-each-member-runs-its-own-work)).
      Through `octant:paired-computers:introduce-to-hub` the window hands main
      only its own guest public key, the member id it chose, and a label; main
      sends them to the host's loopback hub route under that window's
      capability, and the host answers with the hub, spokes and standbys of
      the roster it holds other than itself, each with a private origin and
      the listener pin the roster names, the hub marked `role: hub`. Main
      replaces its hub members'
      pins whole with those, marked as through the hub, never over a computer
      paired directly, and never from anything the window names; a member the
      host stops naming is no longer reachable. The window then asks each
      member directly, over this same channel, to admit its guest key
      (`POST /api/hub/guest`, carried only to such a member), records the
      device that member issued with that member's pin and identity key
      fingerprint, and opens a session there as for any paired computer.
      Before each ask the window gets a fresh note from its own host through
      the loopback hub route `window-note`, which answers only that host's
      window: the host signs, with its identity key, the hub, itself, the
      window's member id and key fingerprint, and a five-minute life, and adds
      its identity public key. It signs only for the window the hub confirmed
      it introduced, never for another guest on the roster. The window forwards it unread in the
      `x-octant-hub-window-note` header, which main carries only with the
      signed request's other headers; the hub's own host and a standby sign
      none. The member reads the note at admission against its own owner list
      and keeps which computer signed for the window beside the device, which
      then acts there as the person by the owner-device rule for that
      computer ([Hub and spokes: an owner computer's desktop window](hub-and-spokes.md#an-owner-computers-desktop-window)).
      A member on an older build ignores the header. The
      hub admits on `POST /api/hub/guest` only a window guest a spoke or
      standby asked it to list, and holds that device to the hub's own Act
      list as each member holds it to its Act item, unless the window's note
      makes it the person there by the same rule; the session is between
      the window and the hub alone. The registry marks such a host
      `through: hub` (and the hub `role: hub`, which Settings shows as
      "hub"), and the window takes it off when the host stops naming it or
      the member refuses the window.
    - **Phone.** The pairing screen reads a code from the app's own QR
      scanner or its paste field; typing the origin and ticket stays for a
      listener with a pasted certificate. Once a claim is pending the
      screen checks its status every two seconds while the app is active (five
      after the host rate-limits the check), and keeps the claim through a
      transient failure. The scanner takes only text that
      starts `octant-pair-1.` and ignores any other QR code; the camera
      permission names both its uses, this scan and a photo attached to a
      thread. Every request to an origin whose
      pairing record holds a pin, the pairing flow's included, goes through
      the client runtime's exchange fetch over an in-tree native module
      (`apps/mobile/modules/octant-pinned-tls`), never the platform `fetch`;
      a record the phone cannot read refuses the request rather than falling
      back, and an origin without a pin keeps the platform `fetch`, which
      never accepts a self-made certificate. The exchange fetch applies the
      rule in JavaScript: it refuses a URL on another origin, a trust with
      no pin it may accept, and a name with any non-private address before
      the module is called, hands the module only the judged address, the
      server name for a named origin, the accepted pins, and the whole
      HTTP/1.1 request, and frames and reads the reply itself, so native code
      parses nothing the listener sends. The module dials that address,
      requires TLS 1.3, decides the handshake only by whether the leaf's
      SubjectPublicKeyInfo hashes to one of the pins (on iOS in
      Network.framework's verify block, which the platform's transport
      security rules do not govern, so the app needs no arbitrary-loads
      exception; on Android in its own trust manager after checking the
      connected peer is the dialled address), writes the request only after
      the handshake passed, and then hands the reply back one read at a time.
      Neither platform exposes a public cross-version API to force a
      post-quantum TLS key-exchange group without replacing the platform TLS
      stack or calling private APIs, so both native modules keep platform TLS
      1.3 defaults: on Apple platforms, Network.framework offers
      `X25519MLKEM768` by default on macOS 26+ / iOS 26+ (verified directly
      and through the relay stream on macOS 27.2.1 against an
      `X25519MLKEM768`-only listener, while older OS versions fall back to
      classical `X25519`); on Android, `PinnedTlsExchange.kt` and
      `PinnedTlsStream.kt` use `SSLContext.getInstance("TLSv1.3")` over
      Conscrypt/BoringSSL defaults (desktop JVM harness runs exercise desktop
      JDK JSSE rather than Android Conscrypt, so physical iPhone and Android
      device smokes confirm on-device group negotiation).
      The reply's body is a stream that delivers bytes as they arrive, so the
      phone's Chat event subscription, an NDJSON stream, streams over a
      pinned connection as it does over the platform `fetch`; aborting the
      request closes the connection. The phone uses
      no WebSocket or other upgraded connection. A head over 64 KiB, or a
      length or chunking that does not add up, fails the response or its
      stream, so a truncated reply never reads as complete. The phone loads
      no image from a paired computer by URL (a browser screenshot arrives as
      a data URL inside a response), so no native image loader reaches a
      pinned host. iOS asks once before the app reaches a private LAN
      address, with the reason "Octant connects to computers you pair with on
      your local network."; no Bonjour service is declared. While it asks,
      iOS holds the connection back, so the module waits up to 15 seconds for
      it to become ready before it calls the computer unreachable, and the
      phone's unreachable pairing message says to allow local network access
      and try again. Android needs no
      permission beyond network access for a private address.
- **Adding a computer in one step.** Built: the host certificate,
  pairing code, client trust rule, desktop and phone pinning above, the
  one-line start, and atomic one-step device key rotation (`POST /api/remote/auth/rotate-key`
  authenticates the live session, verifies fresh-key possession, rejects
  same-key rotation, advances `credentialGeneration` in one journaled transition
  attributed to the `remote-device` actor, invalidates the superseded key and
  active relay sessions immediately, and lets the client persist the new key
  and resume with one click).
  - **One-line start.** `octant server install --artifact <path> --pair` and
    `octant server start --pair` install and start the service as without
    the flag, then make only the loopback administration calls
    `octant listener` and `octant pair` make, so they add no authority.
    `--hostname`, `--port`, `--cert`, and `--key` are accepted only with
    `--pair`. The address is an up interface's non-loopback, non-link-local
    address the classifier calls Tailscale, else the one private LAN address
    (an interface's IPv4 address names it over its IPv6 one); none, or more
    than one of that kind, is refused with what was found, a public address
    is never chosen, and `--hostname` must itself classify as Tailscale or
    private LAN. The listener is enabled on port 8443 unless `--port` says
    otherwise, with the host's own certificate unless `--cert` and `--key`
    name one, in which case the command prints the browser link instead of a
    pairing code. It then prints the code and QR code, polls the pending
    claims until the ticket's five minutes end, shows the device label, key
    fingerprint, and comparison code, and approves only on a typed `y`
    (`y` or `yes`); any other answer denies the request, and an input that
    ends without an answer leaves it pending for `octant pair approve`. It
    changes no firewall rule and runs no Tailscale command.
- **Finding computers.** The desktop app lists the person's own computers on
  Tailscale that run Octant, so pairing starts from a name; see
  [Finding computers on Tailscale](#finding-computers-on-tailscale). It
  changes nothing about how a computer is paired.
- **Reach beyond the private network.** Whatever
  carries a connection, the listener and client trust rules above stay the whole
  of who gets in. A person has three ways of their own. They may run a private
  network overlay or an SSH tunnel in front of the listener; the user guide
  documents that setup, and the listener's address rules, certificate pinning and
  device-key proofs apply unchanged through it. They may sign in to
  [Octant Connect](octant-connect.md), one they run or Ogard Labs' own (maintainer
  decisions, 2026-12-22 and 2026-12-27): the computer dials out to it, and it joins a paired device to the
  listener as ciphertext, after the computer itself checked the device's key. A
  device the person [accepted](octant-connect.md#accept-once) on one of their
  computers is added by the others without a code. The host records it as
  approved by the person, with the reason `connect-accepted`, and raises the
  same new-device alert and phone push as for one paired with a code, unless the
  device was accepted before that computer was. The person's own computer may
  also act as their relay (maintainer decision, 2026-11-26; partly built and run
  only on loopback; desktop and phone apps use the device relay, with no WebSocket
  routes inside a relay or relay through a standby yet): its
  [public entrance](hub-and-spokes.md#public-entrance) is a separate
  listener, bound to loopback or to the hub's Tailscale address for one named
  front, with a closed route table (visitor page and stream,
  webhook receipt, device relay, health) that never reaches the private
  listener, pairing, administration, or a member-to-member route. A device
  relayed through it runs its ordinary pinned TLS to the host inside, so the
  hub and the front see only ciphertext, and pairing stays on the private
  network. A device tries its direct routes, then Connect, then the entrance, by
  itself. Webhook payloads are outside content, a run a
  webhook starts runs at its routine's level as any routine does, and Pause remote access closes
  the entrance.

## Finding computers on Tailscale

The desktop app can look for the person's other computers on their tailnet
(maintainer decision, 2026-12-21). It answers "which of my computers can I
pair with", and grants nothing: a found computer is a name and an address on
screen until it is paired with its own code, claimed and approved as above.

- **Only when asked.** One look runs when the person presses **Find
  computers**, or **Add computer** over the connections map. Nothing looks at
  start-up, on a timer or when Settings opens. A look already running is
  shared, so asking again asks no computer twice.
- **Which computers.** Main runs the installed Tailscale command
  (`status --json`) from its known install locations, never from the `PATH`,
  with a short list of environment variables. Of the peers it names,
  `readTailnetComputers` keeps those online now that are signed in as the same
  person, or tagged and named on this tailnet, since a server often joins
  without a person. It leaves out other people's computers, computers shared in
  from another tailnet, phones and this computer. It asks at most 64, the
  person's own first, and says how many it left out. A computer this app
  already paired with is counted and not asked.
- **What is sent.** Each computer is tried on the two ports a listener starts
  on, `13774` (Settings) and `8443` (`octant server install --pair`); one on
  another port is paired by its code. The first connection passes the address
  rule, completes a TLS handshake to read the served key and closes without a
  request byte. The second is held to that key and carries only
  `GET /api/remote/hello` with a fresh nonce, the request any peer on the
  private network may make before sign-in. No name, key or version of this app
  or its person goes with it. This is the one place a client takes the key a
  listener happens to serve: nothing else is known yet, and the answer is
  public.
- **What counts.** A hello counts only when it verifies against the key it
  names, answers that nonce and names the address asked. It is read up to
  16 KiB. Dialling and a handshake have four seconds each, the second
  connection and its answer four together, and 16 computers are asked at once.
- **What is kept.** Nothing. The served key is dropped with the answer: no pin
  is staged or recorded, and the pairing code still brings the pin, so a
  computer that lies about its name gains only a line on screen. The window
  receives names and addresses alone, on an Octant-only channel. The host
  journals nothing and lists nothing to approve, since a hello was always
  answered this way.
- **Pairing one that was found.** Its code names the address its listener was
  turned on at. A computer found on Tailscale whose listener was turned on at
  a LAN address therefore pairs only while this computer reaches that LAN
  address; afterwards it is reached on both.
- **Who can look.** The full desktop app and the app without a local host. A
  paired browser and the phone have no local Tailscale command to ask, and
  Octant Nightly's client manages pairing in Octant.

Rationale: a person with several computers on one tailnet had to go to each,
and then could not tell which had remote access on. A sweep of the local
network was not chosen: it would send traffic to devices that are not the
person's, where Tailscale already knows whose each computer is.

## Host trust and platform identity

- **Hosts never trust each other.** Multi-host views merge read models
  client-side without transferring authority. Federation shares no
  credentials; the explicit
  [Shared sign-ins](hub-and-spokes.md#shared-sign-ins) API-key copy
  requires a fresh own-unlock on each host and a one-use receiving ticket.
  Subscription sign-ins refuse copying. Completing
  all-hosts honesty, pairing at scale, and conflict presentation is client
  registry work, not a new trust boundary. Conflicting facts stay under their owning host;
  create and mutation routing name one destination and refuse when that host is
  not routable — they never queue offline work or convert one host's read model
  into authority on another. An agent's thread action on another hub
  member is no exception: it goes at once or returns `unreachable`, nothing
  waits on either side, and the receiver decides it under the grant it gave
  the sender
  ([Hub and spokes: messaging between members](hub-and-spokes.md#messaging-between-members)). An all-hosts list keeps every registered host;
  an unreachable host's cached items stay listed as stale and read-only, and
  an authority-bearing mutation is allowed only on a host whose read model is
  ready. A list's filter calls each host a computer, under the person's name for it, and
  the window's own host is always "Local"; a row names its computer only
  when it is not this one, filtering and ordering by computer are client
  view state, and "All computers" includes hosts that connect later. The
  hub-and-spoke design keeps this rule: a hub introduces hosts and
  devices to each other, an introduction grants only what the receiving host's
  person allowed when it joined the hub (by default full membership, which
  starts at Ask first, and an agent from another member never answers
  an approval), each host
  stays the only authority over its own threads and journal, and what one host
  may do on another is only the grant the receiving host keeps
  ([Hub and spokes](hub-and-spokes.md#journal-and-authority-boundaries)).
- **Host platform in copy.** The host's identity report (`GET /api/hosts`)
  carries the host's `platform`, set from `process.platform`; it is optional
  in the contract because an older host does not send it. Only the loopback
  listener answers that route, so only a window on the host itself learns the
  host's OS. The private listener refuses `/api/hosts` before and after
  sign-in and never hands it to product dispatch, so a paired device or
  remote browser learns no platform and its copy stays neutral. The renderer
  reads it from the window's own host's answer, not from federation registry
  entries, which are the client's records and carry no platform, and copy
  that names the host's computer or credential store follows it. Before the
  answer arrives, or from a host that sends none, copy uses the neutral "this
  computer" rather than the window's platform, which is wrong exactly for a
  remote window. Copy the server writes itself never follows
  `process.platform`, because a signed-in paired device can read it:
  destination labels such as the folder export's, refusal reasons such as the
  gist destination's, and refusals that name the host's window say "this
  computer" on every host. Only copy for a macOS-only capability, such as
  Computer use or the Apple workbench, names the Mac, which tells a reader
  nothing the capability does not.

## Requesting a move from mobile

A phone that acts as the source's person moves the thread itself
([below](#moving-and-sharing-a-thread-from-a-phone)). **Request a move…** stays
for a source that does not know that command, or that refuses it to this
device: the move sheet says why and offers the suggestion instead. It puts a
suggestion on the source computer. Only a current, directly paired Full device
can ask.
The host matches mode and thread against its own records and checks any
Project is active. A phone has no desktop layout. Opening the thread at
the source reveals **Review move** and **Keep here**. This request sends
no destination, input, permission or instruction. All approval and release
checks remain with the source and destination.

## Move confirmation on a paired phone

A full device paired directly by the receiving host's person may read and
answer only the [incoming moves](hub-and-spokes.md#moving-a-personal-conversation)
assigned to its registration. The route checks its current authenticated
session and matches the selected device, key and credential generation.
No introduced device, agent, restricted session or local window can answer
this second confirmation. This protects the device boundary even with
Strict off. The approval admits only the reviewed content for preparation.
Authority over release and continuation stays with the source's person, at
its window or on a device that moves the thread there as that person.

## Moving and sharing a thread from a phone

A device the host's own person paired directly at Full may move a thread and
share it with a visitor (maintainer request, 2026-12-26). Each route is an exact
entry in the remote route policy with its own method and body budget, and each
handler checks the caller itself:

| Route                                      | Method | A device may                                        |
| ------------------------------------------ | ------ | --------------------------------------------------- |
| `/api/thread-move-requests/transfer`       | POST   | inspect, preview, confirm, retry or cancel one move |
| `/api/thread-visitor-links`                | GET    | read one thread's visitor links and the setup state |
| `/api/thread-visitor-links/share`, `/stop` | POST   | make or stop a link of that thread                  |

The host admits the device as itself and records it as the actor. It never
stands in for a window: commands that need one are refused. The device must be
active, unexpired, at Full, not paused and paired by the host's own person at
every check, including after a network wait. A device paired at a lower level
or by someone else, one known only through a hub's roster, an owner device
included, and an agent session are refused, as they were before these routes.
The desktop's own `/api/desktop/hub/visitors` routes stay on the computer.
[Hub and spokes](hub-and-spokes.md#moving-from-a-phone) owns the behavior.
**Share as link…** uses the snapshot route a Full device already had
([Canvas public links](canvas-public-links.md)).

## Remote clients and owner devices

- **Remote clients never exceed what the host granted.** Remote clients never
  exceed host, mode, provider, Project, or thread authority. A hub or peer host
  acting on another host is a remote client there, held to the grant that
  host's person chose. A person's own paired device, once authenticated, is
  the person: a device the host's own person paired may do on the host what a
  local window may, on every route the private listener forwards, with no
  owner-device requirement and no extra unlock (maintainer decision,
  2026-11-12). So is an owner device: one the host's person confirmed onto
  that host's own owner list acts there as the person, with no unlock, unless
  the person requires an unlock of that device (maintainer decision,
  2026-11-30). So is an owner computer's desktop window, which presents a note
  its computer signed and is judged by that same rule for the computer
  (maintainer decision, 2026-12-01). Agents, routines, and peer hosts never
  gain that, and any other device the host knows only through the hub's
  roster keeps the hub grant
  ([Hub and spokes: owner devices](hub-and-spokes.md#owner-devices)).

## Hosted browser feasibility

The approved direction is a free static client at `https://app.octant.sh`.
Keep the full paired workspace at that address in the same tab. **Add a host**
works independently of Connect. One person can pair many browsers with many
computers without a desktop installation, account, hub, roster or primary
computer. The browser talks directly to the selected computer, which runs
the work and keeps its data. No redirect or Octant-operated workspace proxy.

**Feasibility finding.** The shared renderer builds as static files. Serving
those files elsewhere cannot connect it to a different host today. The
[current release boundary](../architecture.md#current-release-boundary) and
[traffic inventory](host-protocol.md#local-first-traffic-inventory) still
apply. Before implementation, prove the routes with synthetic data, obtain
maintainer approval to change the hosting boundary and trust the publisher,
and complete privacy review of the actual data flows. Public ingress and
deployment each need a separate decision.

### What the existing client and host establish

- [App](../../apps/web/src/App.tsx) passes the page origin to
  [RemotePairingView](../../apps/web/src/remote/RemotePairingView.tsx).
  [useRemotePairing](../../apps/web/src/remote/useRemotePairing.ts) resumes
  against that address. Parsing a pairing link extracts a ticket, discarding
  its address. A hosted entry point must select the endpoint explicitly and
  check any supplied link against it before sending a ticket.
- The [page policy](../../apps/web/index.html) limits `connect-src` to self,
  specific loopback destinations and HTTPS under `*.ts.net`. Arbitrary LAN
  and custom HTTPS endpoints fall outside it.
- The [route policy](../../apps/server/src/remoteRoutePolicy.ts) checks
  destination, Host, Origin and fetch metadata. Its cross-origin exception
  covers only three hub requests. In synthetic checks, a different site
  got 403 before authentication for hello, device metadata and preflights
  for pairing, challenge, device metadata, Browser streaming and file saves.
  Synthetic same-origin preflights also rejected the proposed session
  header. Ordinary same-origin requests carrying it passed route inspection
  and still needed the session cookie for authentication.
  See the [offline checks](#offline-checks).
- [RemoteConnection](../../packages/client-runtime/src/remoteConnection.ts)
  signs requests and uses a session cookie. [HTTP authentication](../../apps/server/src/remote/remoteHttpAuthentication.ts)
  reads a `Secure`, `HttpOnly`, `SameSite=Strict` cookie and requires same-origin
  metadata on writes. A browser controls `Cookie`, `Origin` and `Sec-Fetch-Site`.
  The headers supplied to a test transport cannot make a hosted request
  same-origin.
- [Protocol negotiation](../../apps/server/src/remote/remoteProtocolService.ts)
  accepts loopback, private LAN and Tailscale source classes. Registration
  names the listener's primary origin. A later session stays on the served
  origin it negotiated. A secondary address can answer hello yet refuse first
  pairing. A browser needs a trusted certificate naming the address. It cannot
  use the native app's pin for a self-made certificate.

### Direct pairing and return

1. Accept a hostname or IP with port and show the canonical HTTPS endpoint.
   Reject URL credentials, redirects and HTTP. Check reachability and protocol
   compatibility before asking for approval. Verify the fresh signed
   [hello](../../packages/client-runtime/src/remotePairingClient.ts), including
   its nonce, expiry and selected origin. Show the name and key fingerprint
   for comparison on the computer. Identify the requesting browser, access
   level and publisher and offer to remember the pairing. A signed hello
   alone cannot identify the intended computer. Today's
   [hello](../../packages/contracts/src/remoteAccess.ts) names only the
   listener origin. Before sending the ticket, test a signed answer naming
   both origins and the supported hosted protocol. Stop if it is missing.
2. Require a separate host opt-in for the exact app origin. Retain the
   host-served client's existing checks. Limit hosted CORS preflight and
   actual requests by route, method and header. Refuse wildcard, missing or
   null origins on this path. Use a single-use ticket and ask the host to
   approve each browser profile once. Both sides must check the app origin,
   endpoint, verified host id and key, device key and current grant generation
   through negotiation and session use. The claim consumes the hello nonce.
   After approval get a fresh hello for challenge and negotiation, as on
   return. Verify the host's signed negotiation against the selected pair
   and challenge before signing the session request. Today the client
   decodes that answer without checking its signature. The capability digest
   covers authentication only. The host can change the device's access level
   without rotating its key.
3. Reuse single-use challenges and short-lived sessions. Keep the hosted
   session in memory. Test a dedicated header for its identifier and require
   a signed device proof on each workspace request, including reads, streams
   and transfers. No cross-site Octant cookie is needed. Retain nonce replay
   checks, method, path, query and body binding, CSRF protection and command
   ids on writes. Use authenticated streaming fetch where a browser API
   cannot supply proofs. Never put credentials in URLs. Recheck admission
   on stream open and reconnect, and cancel on loss of authority.
4. List saved computers and show the active one, connection and access level.
   On refresh, restart or network return, resume the selected saved pairing
   automatically. Verify host identity, establish a fresh session and check
   [standing](../../packages/client-runtime/src/remoteSurfaceMatrix.ts) and
   the action catalog before showing work. Respect narrower grants immediately.
   [The gateway](../../apps/server/src/remote/remoteGateway.ts) checks the
   level on each request and cancels work on changes. Keep host checks for
   mode, Project, thread, Done and approvals before effects. Never queue
   disconnected writes or retry a possibly delivered action on another route.
5. On switch or sign-out, cancel pending requests and streams, clear the old
   views and reject late replies even after switching back. Isolate drafts,
   caches and actions by pairing and session.

### What a browser remembers

The [registry shared with Settings](../../apps/web/src/host/browserHostRegistryStorage.ts)
can miss a local storage write. The [session bridge](../../packages/client-runtime/src/remoteSessionBridge.ts)
can still resume by origin from a different store. Removing a row from
Settings therefore cannot implement **Forget**. Test one authoritative
IndexedDB record per remembered pairing in the hosted profile.

- Persist only the descriptor, registration metadata including permission
  to resume, and non-exportable key. Commit them together and read them back
  before promising automatic return. Match the endpoint, host id and
  fingerprint. Use a separate memory store from the start for a temporary
  pairing. Approving it must never replace a saved key for the same origin.
- [Sign out](../../packages/client-runtime/src/remoteDeviceSelfService.ts)
  ends the current session and keeps the registration today. For hosted use,
  also suspend automatic return durably until explicit resume. **Forget**
  deletes the record and key. Invalidate the pairing's open views in every
  tab on either action. On wake, check the stored state and host grant before
  displaying work. If storage fails or the host is offline, say which step
  remains unconfirmed. Neither action revokes the device on the host.
- Host revocation ends every session and stream for that device. Stop on
  pairing expiry, revocation, lost key or changed identity. Explain the
  failure and require reauthorization.
  An ambiguous refusal cannot prove revocation or justify erasing a key.
  Test revocation with two tabs, one asleep, and another profile still active.
- **Parity decision.** [Saved drafts](thread-data.md#drafts-and-accepted-messages)
  can include [attachment bytes in IndexedDB](../../apps/web/src/composer/composerStashStore.ts).
  Keep workspace content and session material out of persistent browser
  caches. Exercise the shared composer with memory-only drafts and report
  the loss of recovery after reload as an unmet workflow. Persisting that content
  needs a separate privacy and scope decision.

### Choosing a computer through self-hosted Connect

**Sign in with Octant Connect** needs a browser contract even when the person
already runs Connect. Its [account page](../../apps/connect/src/page/page.js)
keeps a device key at the service's own origin. The hosted app cannot read
that [origin's IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API).
The [account response](../../packages/contracts/src/octantConnect.ts) lists
host ids, fingerprints and availability without addresses. The
[device role](../../packages/domain/src/octantConnectPolicy.ts) can also sign
other devices out once it is accepted, which a directory picker does not need. A
sign-in that [waits to be accepted](octant-connect.md#what-a-sign-in-that-waits-may-do)
is shown no names, so a browser would have to be accepted before it can choose.

The [native introduction](../../apps/server/src/connect/connectIntroductions.ts)
checks [acceptance](octant-connect.md#accept-once) and admits a device before
returning its sealed address and pin. It refuses a pasted certificate with
`own-certificate`. Without a saved listener configuration,
[Connect](../../apps/server/src/connect/connectListener.ts) starts with a
self-made certificate, for which Octant offers no browser pairing link. The
[relay](octant-connect.md#reaching-a-computer-when-away) also requires pin
verification unavailable to the paired browser.

**Decision for first contact.** Test a directory-only selection at the
person's chosen Connect service. Show name and availability as hints. Match
a saved pairing by host id and fingerprint, then verify its endpoint directly.
For a new computer, ask the person to paste its browser pairing link locally.
Check the signed hello against both the selection and the computer the person
can verify. Send the ticket only to that computer. If selecting a new
computer must supply its endpoint automatically, require a separately
approved host-authenticated address exchange that registers nobody and keeps
addresses private from Connect. Manual entry alone cannot prove that flow.

Sign-in grants no workspace rights. Keep browser keys separate from native
membership so directory logout or outage leaves direct access intact. Apply
the same per-host approval, return and revocation rules on both paths. Never
silently switch routes or carry workspace traffic through the directory.
Keep direct entry available without Connect. Offer Connect only after
approval of the sign-in, discovery and first-contact contract.

### Publisher trust and privacy review

Explain once before approval that the publisher supplies code able to read
the workspace and exercise the browser's grant even with a non-exportable
key. Its code can use keys for **every computer remembered at that origin
in this profile**, even if automatic return is off. Require reviewed immutable
versioned builds, signed release provenance checked before publication,
controlled rollback, restrictive content policy and no third-party scripts
or analytics. A compromised publisher can replace the entry page itself.
A build identifier supplied by that page cannot prove which code is running.
Test that disabling hosted access on a computer blocks new claims and saved
pairings, cancels pending hosted approvals and ends live hosted sessions
without affecting the host-served client.

**Static design to test.** Serve identical assets for every choice. Keep the
hosted document's `connect-src` at `'self'`. Test one dedicated worker per
selection, loaded from a fixed same-origin asset with its own
[response policy](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers#content_security_policy).
Only that worker would need HTTPS access to arbitrary names and ports.
Fix its destination once, accept only known operations, refuse redirects,
omit cookies on direct requests and terminate it on switch. Trace requests
to prove no destination goes to the publisher and no workspace data crosses
selections. This puts the destination check in published code. That tradeoff
needs explicit trust review. Keep existing clients' policies intact.

- **Publisher and CDN.** Asset requests reveal IP, time and client metadata.
  Keep addresses of selected computers, tickets and workspace data out of
  site URLs, referrers and logs. The proposed limits are no persistent access
  logs and at most seven days for justified security logs, subject to review.
- **Intermediaries.** A chosen TLS terminator can read plaintext. Optional
  Connect sees only approved sign-in and directory data on this path. Review
  each operator's actual processing, including identity providers, CDN logs
  and backups, against the [privacy boundary](../legal/README.md). The GDPR
  review covers purposes, roles, lawful bases, regions, transfers, subprocessors,
  retention, export, deletion, notices, incident response and how customers
  obtain, execute and retrieve a DPA where required.

### Offline checks

Run the [compatibility harness](../../scripts/hosted-browser-compatibility.test.ts)
and [signed request control](../../apps/server/src/remote/remoteHttpAuthentication.test.ts)
from the repository root after the normal workspace install. They use in-process
requests, synthetic keys and disposable storage. They start no browser or
listener and need no address, account, certificate or running service.

```sh
export OCTANT_DATA_DIR="$(mktemp -d)"
bun run --cwd scripts test hosted-browser-compatibility --reporter=verbose
bun run --cwd apps/server test src/remote/remoteHttpAuthentication.test.ts -t "hosted browser"
```

Each command exits nonzero on a failed assertion. A pass confirms the
**current boundaries** held, including the expected refusals. No live
browser result follows from these checks.

- The [route policy](../../apps/server/src/remoteRoutePolicy.ts) admits
  same-origin hello and device reads and refuses the cross-site versions
  with 403. For pairing, status, challenge, negotiation, session, device,
  Browser streaming, attachment upload and download and Code file save, the
  harness inspects synthetic `OPTIONS` requests. The control must name the
  listener origin, method and requested headers in its answer. Changing
  the caller to `https://app.example` and `cross-site` must give 403.
  Independently, adding `x-octant-hosted-session` to the same-origin
  preflight must give 403. These are policy inputs. Browser code cannot
  choose Host, Origin or fetch metadata.
- With a test session, a signed same-origin read carrying its id in
  that candidate header passes route inspection but gets 401 before
  dispatch. The same proof with the session cookie succeeds once. Replay
  gets 401.
- The [Connect API](../../apps/connect/src/api.ts) has no handler for
  `OPTIONS /v1/account` requesting GET with `octant-connect-proof`. The
  unsigned GET itself gets 401.
- The pairing client claims a ticket on each of two fake hosts
  with separate non-exportable keys. The session bridge switches between
  them, reads the selected device's level again after narrowing, stops on
  refusal and can still resume the other pairing. The fake transport accepts
  the client's cookie header. This checks the current session logic only.

For the certificate split and more host-served controls, run the following
suites. They cover the native pin and browser link, saved pairing, wrong
identity, older hosts, lost keys, stale connections and restricted actions.

```sh
bun run --cwd apps/server test src/connect/connectCircleKeeper.test.ts src/remoteRoutePolicy.test.ts src/remote/remoteHttpAuthentication.test.ts --maxWorkers=1
bun run --cwd packages/client-runtime test src/remotePairingClient.test.ts src/remoteSessionBridge.test.ts src/remoteSurfaceMatrix.test.ts --maxWorkers=1
bun run --cwd apps/web test src/host/ComputersSettings.test.tsx src/remote/useRemotePairing.test.tsx --maxWorkers=1
```

### Synthetic browser and route matrix

Generate a fresh [tab-separated evidence sheet](../../scripts/hosted-browser-matrix.ts)
outside the checkout. The command writes a blank template to stdout.

```sh
evidence="$(mktemp -d)"
bun --no-install scripts/hosted-browser-matrix.ts > "$evidence/browser-routes.tsv"
```

All 36 combinations start `unverified`. Keep that status for unrun checks.
Use `blocked` with the prerequisite for a route awaiting approval or setup.
Use `unmet` for an observed failure, giving the last confirmed step and
recovery tried. Record `pass` only with redacted evidence for all applicable
checks below, including host-served controls at every access level. Duplicate
the Connect row for each endpoint class tested through discovery. Record
endpoint classes and synthetic labels only. Omit addresses, URL queries,
header values, keys, tickets, user data and raw network captures.

Before implementing hosted behavior, add failing tests for the intended
changes beside [useRemotePairing](../../apps/web/src/remote/useRemotePairing.test.tsx),
[route policy](../../apps/server/src/remoteRoutePolicy.test.ts) and
[session authentication](../../apps/server/src/remote/remoteHttpAuthentication.test.ts).
Run every row separately in current desktop Chrome, Edge, Firefox and Safari,
Android Chrome and iOS Safari. Record browser and OS versions, both builds,
route, trust and permission setup, observed result and redacted evidence per
combination. All six clients remain unverified on every hosted route. Keep
separate results for direct and Connect selection of the same endpoint.

| Route                         | Additional checks and recovery                                                                                                         |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| IP and port                   | Match the certificate to the IP. Check port and local-network permission. On denial, show where to allow access.                       |
| LAN hostname                  | Check local name resolution, certificate name and OS permission. Rejoin the network or correct the name.                               |
| Tailscale name or IP          | Verify route and matching certificate. Restore the VPN, then test resume after backgrounding.                                          |
| Cloudflare Tunnel with Access | Requires an ingress decision. Test interactive sign-in, preflight, blocked cross-site cookies, expiry and renewal during streams.      |
| Custom HTTPS                  | Check proxy trust, header handling, buffering, transfers and redirects. Ask for the final approved endpoint.                           |
| Optional Connect              | Requires a service contract. Exercise offline, denied and revoked computers, expired sign-in and directory outage. Offer direct entry. |

Test [local-network permission](https://developer.chrome.com/blog/local-network-access)
from the actual worker on a fresh profile. Check response headers visible to
the app, including `Retry-After` on throttling and the length and digest used
by [Code](../../packages/client-runtime/src/checkoutThreadClient.ts). Verify the first
stream frame arrives before completion and that revocation stops delivery.
An [Access session](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/cors/)
requires its own cookie on the actual request, while the preflight carries
none. The direct cookie-free design cannot use that session. Review this
proxy path separately. Prompt for Access renewal without replaying a write.
If browser policy prevents it, report the combination as unmet.

Public proxies require separately approved, authenticated ingress bound to
the external origin and browser identity. A forwarded header or a local
proxy hop cannot establish private-client trust. Never expose the private
listener, expand device authority, bypass TLS or browser controls, or
downgrade for an older host.
Ask for the primary pairing address, a trusted certificate or a host update
as appropriate. If the browser conceals the cause, report the last confirmed
step and checks to try.

For every combination, compare [RemoteShellView](../../apps/web/src/remote/RemoteShellView.tsx)
with the host-served build at **Full**, **Approve and steer** and **Read only**.
Check the live catalog, rendered controls and host decisions for threads, streaming,
Projects, files, diffs, terminal, Browser, Canvas, uploads, downloads,
approvals, providers, Settings and supported administration. Include running
Canvas frames and [owner merge unlock](../../apps/web/src/host/browserHubGuest.ts),
which depend on the page origin. A frame cannot send the signed headers.
The [authenticated Canvas document](../../apps/server/src/canvasRoutes.ts)
checks the requesting principal but still takes a URL ticket. Prove ticket
redemption outside the URL and equivalent sandboxing before counting a
running design. Keep native-only actions such as opening the host's external
editor local.

Pair two isolated profiles with two computers. Capture preflights and request
destinations. Confirm direct access works without Connect and only the chosen
computer receives workspace calls. Verify one approval per pair across reload,
restart and network loss. Take one offline, work on the other and check stale
views, late replies and blocked writes. Exercise narrower grants, wrong origins,
replay, identity changes, expiry, revocation during streams, temporary sessions,
sign-out, forgetting and the host disable switch. Repeat host-served pairing
with the site unavailable. Record each missing route or action as unmet and
seek a scope decision before narrowing support.
