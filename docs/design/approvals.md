# Guardrail levels, Strict, and approvals

[Architecture](../architecture.md#security-and-authority) states the system boundary.

## Decided

- The Access menu's names are the only names a level has (2026-12-23).

## Security and authority

The full threat model lives in the security documentation; the load-bearing
mechanisms are:

- **Local authority needs the bridge secret.** Nothing reachable on loopback
  grants window authority by itself. Electron and the CLI present the desktop
  bridge secret, which only the host's OS user can read from the owner-only
  runtime directory; a browser presents a one-time launch token minted with
  that secret and bound to its origin. Another OS user, an `ssh -L` forward,
  or a proxy that rewrites `Host` reaches the listener but gets no capability
  (the local client context under [Process topology](../architecture.md#process-topology) has
  the flow).
  A paired remote client keeps its own device-session path (device key,
  pinned host identity, session) and never holds the bridge secret; an
  authenticated session on that path carries what a local window's capability
  carries (maintainer decision, 2026-11-12). Built for a device the host's own person paired, on every route the private listener forwards ([Remote clients](remote-client-authority.md#remote-client-authority-and-pairing)); for an unproved device, the owner-device path above is the only one that gives a device window authority.
  **A native Nightly main is admitted per window.** Octant Nightly never holds
  the bridge secret. Its window registration adds a main-only token, distinct
  from the window capability and renderer identity, that Stable's main hands
  only to the registered Nightly main and to the host. With that window's
  capability and token, the Nightly main may call a closed list of brokered
  routes in place of the secret, for that window alone: Project, checkout package, skill
  and runtime-binary picker receipts, the checkout external editor and checkout
  open targets, preview handoff, support bundle save, checkout operation approval
  prepare, confirm and cancel, provider key status, set and clear, and the
  API key pool's list, add, rename, replace, remove, set active and move. The
  host keeps the list in one place and advertises its features in the window
  bootstrap. The token is valid only while that window's native lease lives:
  expiry, revocation and lease loss end it. A request with a renderer origin,
  a forwarded remote principal, an ordinary local window's capability, or
  another window's capability or window ID is refused. Administrative routes
  (public entrance and linked computers, private listener, remote devices and pairing,
  launch sessions, host identity, window registration, provider sign-in and provider
  removal) stay secret-only. Ordinary renderer requests have the token header
  stripped, and the Nightly main keeps the token in memory only
  ([Octant Nightly](nightly-app.md)). On Linux the window registration
  that carries the token is admitted by kernel peer checks on a private path
  socket instead of code signatures, and any same-user unconfined process can
  pass them, the same reach it already has to the bridge secret
  ([Linux client trust](nightly-app.md#linux-client-trust)).
- **Server-side tool-call policy.** A tool call from a model is a petition, not
  a grant. Every call resolves through the closed tool catalog, the mode's
  capability matrix, the thread's elevation state, and the actor's authority
  before anything executes. Tool results and external content are data with
  provenance, never instructions.
  Every Project check inside a checkout turn's tool call is judged on the turn's
  window as it stands when the call runs (the Projects its persisted
  workspace shows, and only while the window is still live), never on the
  admission of the request that started the turn, whether that request has
  ended or is still open. The call reaches only the turn's own Project: a
  window that shows threads of several Projects side by side never lets one
  pane's turn read or drive another pane's Project
  ([Workspace: Panes and content navigation](workspace.md#panes-and-content-navigation)).
  **A window reaches the Projects it shows.** A window's reach in a mode is
  its lead Project plus the Project of every visible pane that holds another
  one and, while the window's Zen desk is in front, the Project of every
  thread standing on that desk. Every host check that judges a named Project
  asks that set (`windowAdmitsProject`). A pane's Project is resolved by the
  host from the surface it shows, and a desk thread's from the thread's own
  record, never taken from the renderer; a pane showing the welcome, and every
  stowed layout, reaches nothing; closing a pane, removing a card and leaving
  the desk each end that reach. The rule for the desk is in
  [Workspace presentation: Zen](workspace-presentation.md#zen). Mode and host
  still never mix in one layout. A closed window's turn keeps running but its tool calls reach no
  Project until the same window registers again, as a reopened primary
  window does; a renderer reload keeps the window live. A paired device's
  scope holds no binding, so its wider in-request reach never carries into
  those checks, and the routine host scope passes for any active checkout Project
  as before.
  **A turn keeps its checkout.** A checkout turn acts on the checkout it was
  started on until the turn ends. Starting the turn checks the window's
  Project binding once; the turn then captures the checkout root, the
  checkout's and Project's identity, and the confinement it runs under (the
  terminal sandbox and its writable roots). Every tool that acts on that
  captured checkout runs on the capture and does not look at the window's
  binding again: the ACP client's file read and write and terminal tools, the
  native harness's file tools, and the provider's own built-in tools. A window
  moved to another Project, a window that closes, and a turn a paired device
  started therefore do not cut a running turn off from its own checkout, and
  a call never lands on the window's new binding. Two reasons: a provider
  runtime's built-in tools cannot be cut mid-turn and act on the checkout
  anyway, so the same rule for Octant's tools keeps one behavior whichever
  tool the provider reaches for; and a turn started from a phone has no
  window binding to hold it against and must keep working. Stopping the turn
  is how the person ends its reach.
  What still applies to every call of Octant's own tools: the thread's live
  execution policy (the turn's requested ceiling, clamped by the thread's
  current grant, so a thread moved to Plan access mid-turn refuses writes and
  process launches on the next call, and a Plan turn is read-only throughout),
  the turn's confinement, path containment inside the captured root, and the
  approvals the posture requires. An approval can wait minutes for a person,
  so when the person allows one of Octant's own native harness tools the call
  is authorized again against the thread's authority, posture, and taint as
  they are then, and runs only if that still allows it and asks no more than
  the person answered: a thread switched to Plan, narrowed from Full access,
  moved off its Project, or archived while the approval waited refuses the
  call with its reason, and one that now needs a different approval class or
  a fresh confirmation refuses it as `approval-stale`. Answering a provider's
  own approval request (`answer-provider-approval`) stays a read that does not
  reread the grant: it answers a built-in tool, which the next sentence
  covers. A provider's own built-in tools run under
  the posture and sandbox the turn was launched with and do not reread the
  thread's grant mid-turn, so lowering it takes effect on them with the next
  turn or when the person stops the turn. The next turn on the thread checks the window's binding again, so
  after a rebind or a window close it starts on the new binding or is refused,
  as any new turn is.
  The two rules fit because they judge different things. The captured checkout
  covers what the turn does to its own checkout. The window's standing
  authority covers an app-managed tool that reaches a Project-scoped service
  on the window's behalf, such as reading, writing to, or stopping a terminal
  the window holds, the planner board, a device-effect approval, or a sibling
  thread's transcript: those hold nothing the turn captured, so they follow
  the window's binding and liveness when the call runs, as above. A rebind
  or a closed window can therefore stop a turn's window-held terminal or board
  calls while its file and process tools on the checkout keep working until
  the turn ends.
  Other work a request defers still loses that request's admission when
  dispatch completes.

## Guardrail levels and Strict

- **Guardrail levels.** One setting says how much a thread's tool calls are
  guarded. Any level, Full access included, can be set globally, per Project,
  and per thread; the narrowest scope that sets one wins (a thread over its
  Project, a Project over the global default), unless the person overrides it
  on the spot for one action, because a narrower setting is the person's
  exception to the wider one. A Project's
  [highest level](#a-projects-highest-level) is the one exception: it holds
  every narrower choice under it. Full access shows a one-time warning the first
  time a machine or a Project picks it.

  | Level                                    | Who approves tool calls                                                                                                           | Prompt-injection gate                                                                                          | Sandbox                                                                                                                                                                                                                                                     | Git and pull requests                                                                                                                                                                                                    | Default for                                                               |
  | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
  | Guarded (Ask first)                      | The person, for anything with effects                                                                                             | On: fresh confirmation after reading outside content; with Strict off, only for the Octant Harness's own tools | Under Strict, Octant's OS confinement plus the provider's; with Strict off, the provider's own where it has one and otherwise none ([matrix](provider-confinement.md#sandbox-and-confinement-matrix)), while the Octant Harness's commands stay in Octant's | Octant's own tool opens and updates pull requests without a card, and asks under Strict; a provider's own command follows the provider's asks; merges unless the person turned the Project's Agents may merge switch off | Ask first in the first-run picker; the fallback where no reviewer can run |
  | Guarded with edits waived (Accept edits) | The person, except file edits inside the folder                                                                                   | As Guarded                                                                                                     | As Guarded                                                                                                                                                                                                                                                  | As Guarded                                                                                                                                                                                                               | Accept edits in the first-run picker                                      |
  | Reviewed (Auto)                          | A reviewer the person chooses: the provider's own or [Octant Shield](shield.md#octant-shield-1); the person for what it escalates | As Guarded                                                                                                     | As Guarded                                                                                                                                                                                                                                                  | As Guarded, with the reviewer standing in for the person's click                                                                                                                                                         | Auto in the first-run picker, pre-selected                                |
  | Full access                              | Nobody: no prompts, every approval answered allow                                                                                 | Off: outside content is recorded and marked, never a prompt                                                    | None: no Octant sandbox and no provider sandbox; protected files are guarded by redaction, and Octant's own tools refuse only provider sign-ins                                                                                                             | Opens and updates the pull requests the person asked for, merges unless the person turned Agents may merge off, and force-pushes only as the person asked, or allows on one card or with the Project's own-branch switch | Full access in the first-run picker, never pre-selected                   |
  - **Full access means no sandbox and no prompts,** as in the providers'
    own apps (maintainer decision, 2026-10-31). Per runtime: Claude Code
    runs `permissionMode: "bypassPermissions"`; Codex runs
    `danger-full-access` with approval policy `never`; OpenCode, ACP agents
    (Mistral Vibe included), Pi, Oh My Pi and the Octant Harness run without Octant's
    OS sandbox, and Octant answers each of their approval requests allow.
    The network is open. No class still prompts at this level, irreversible
    actions and publishing to an outside target included, apart from the
    closed list in the Full access rule below. An agent acts on pull
    requests, merge requests and pushes because the person asked in the
    thread. The Project's Agents may merge switch applies to GitHub and
    GitLab alike. The host journals the choice.
  - **The Full access rule.** At Full access, in folder and checkout threads, nothing
    prompts, nothing expires into a refusal, and nothing is refused because
    the thread read outside content, except the closed list below (maintainer
    request, 2026-11-12). The list is the whole of it: a rule anywhere in the
    specifications that asks at Full access and is not on the list is wrong,
    and the list wins. Adding an ask at Full access means adding it here in
    the same change, with its reason. A step a playbook's author wrote as an ask is that
    author's question to the person, not a host ask, and is not on the list
    ([Coordinator threads: Playbooks](coordinator-threads.md#playbooks)).
    1. Every hard line: no telemetry, secrets never journaled, signed
       updates, authority checked on the host, the journal, Plan read-only,
       spend ceilings, and an agent settling a thread only under the checks a
       person's own Settle passes.
    2. A force-push and a push to the default branch through Octant's own
       pull-request tool or Octant Harness, and a merge there while the
       Project's "Agents may merge" switch is off. An agent that replaces its
       own branch after a rebase force-pushes, also with a lease, and so does
       one that asks GitHub or GitLab to rebase a branch outside a merge the
       person allowed (maintainer decisions, 2027-01-01). The Project's
       "Agents may replace their own branch" switch, off by default, lets
       Octant's tool replace a branch the thread itself put on the remote
       with no card ([Pull requests](pull-requests.md)). The merge switch is on by default,
       and with it on an agent merges with no card (maintainer decision,
       2026-12-07). A GitHub or GitLab connector merge follows that switch
       too. Octant's own tool transport refuses the call when the switch
       is off. A provider runtime's own connector call is journaled and
       flagged as its shell merge is. A `gh` alias or extension counts as a
       merge too, since it can run `pr merge` under another name
       ([Pull requests](pull-requests.md#local-actions)). An agent's merge,
       auto-merge or stack merge on a stored choice is refused when the host,
       reading that choice again, finds it no longer allows it. A provider's own commands are not on the
       list outside Strict ([Octant adds no restrictions of its own unless Strict is on](#approval-policies);
       built for Octant Shield's forge hard lines).
    3. Computer use under Strict: outside Strict, Full access needs no
       first-action approval (maintainer decision, 2026-11-19; built). Under
       Strict, the first action in each application still asks once per thread
       unless remembered for the Project.
    4. The Browser on a signed-in profile: a site approval per origin and
       profile, which the person can remember or widen to "Allow all sites
       in this profile". A Private page needs none.
    5. Paying, buying, or sending a message as the person through the
       Browser or Computer (an email, a chat, a social post, a form that
       sends a message). A pull-request comment or review reply is not such
       a send: it follows the pull-request rules, which do not ask at this
       level.
    6. Billed or off-machine desktops: the spend cap is mandatory, and
       inside it the confirmation of each billed or off-machine lease and
       each transfer to a cloud desktop is a setting, on by default.
    7. The one-time warning when a machine or a Project first picks it.
    8. [Connector apps](connectors.md#connector-apps) need a one-time
       decision to call a tool without a read-only declaration, send a
       message or save a file. The page can run script on its own, so
       agent access cannot establish the person's intent. A phone also
       asks before opening an external link.
    9. A [visual preview](canvas.md#preview-and-publication) can load a
       list of public files only after the person approves the addresses
       for that preview. Previewing a reply otherwise stays offline.
    10. A picture or a video clip an agent makes from reference images, or a
        clip from a first or last frame: the
        call sends those pictures to an outside provider, and a kept
        provider and model is no permission to share them.
    11. An agent's ask to enter Plan
        ([Plan mode as level changes](runtime-claude.md#plan-mode-as-level-changes)):
        only the person moves the thread's level.
    12. An agent setting up a routine that an outside event or a webhook
        starts, or changing what starts it
        ([Routines](routines.md#routines-and-the-automation-center)):
        something outside Octant starts these runs, so only the person sets
        up what may.
    13. A Codex connector's own question about access to an app
        ([Codex](runtime-codex.md)): the answer can outlast the call, so Full
        access never gives it. This item and the four after it are a maintainer
        decision of 2027-01-01.
    14. A connector whose [Agent access](connectors.md#connectors-and-user-added-mcp-servers) the
        person set to **Ask**, and one set to **Allow** when a routine, or
        another turn the host runs as itself, uses it: the first ask is the
        person's own choice, and their Allow covers only the tasks they take
        part in.
    15. An agent's wait that would start a routine in another Project, or one
        that runs above the turn's own level (at Full access, only one whose
        level the host cannot read, which counts as above)
        ([Routines](routines.md#routines-and-the-automation-center)): the wait
        would reach further than the turn that sets it up.
    16. An ask the person turned on themselves, such as **Ask again** for
        pictures and clips, **Ask before using** on a model role, or **Confirm
        automations an agent repeats in its own thread**.
    17. A picture or clip whose kept provider and model can no longer run,
        because its profile was turned off or the model was removed: the person
        named that model, so Octant drops the choice and asks for another
        instead of picking one. In a turn nobody attends, the call is refused.
    18. A managed 1Password read-only vault lookup
        ([Managed 1Password Service Account](credentials.md#provider-keys-and-the-credential-broker)):
        every managed lookup requires fresh in-thread approval (`Allow once` /
        `Decline`) before the broker reads a field, in every thread including
        bots and scheduled work; Full access, a schedule, or an earlier login
        grant never substitutes for consent (maintainer decision, 2026-12-30).

    A connector set to **Allow**, and a wait an agent sets up, ask nothing in a
    turn that a device the person paired at Full access sent, answered or
    steered: that device is the person (maintainer decision, 2027-01-01). A
    device paired below Full access, or one whose approval is not proved, is
    not. A turn it sent keeps both cards, and a turn it answered keeps the
    wait's card.

    Who is asking is not on the list. A device the host's own person paired
    sets a thread, a Project, or the default to Full access and starts a
    thread there exactly as a local window does, with no
    extra unlock, and an agent grant runs at Full access
    when the person chose that level for the grant (maintainer decision,
    2026-11-12). An agent creating,
    confirming, resuming, editing or deleting a routine, or running one now, is
    not on the list either, apart from what items 12, 15 and 16 name: at this
    level, outside Strict, a new routine is
    created, active unless the person's Settings keep it paused, and shown in
    the thread, and the other changes run without a card, which is behavior,
    not an ask. Built: the server takes the thread, Project, and default
    commands from such a device in folder and checkout threads and journals the device as
    their actor; the paired browser's shell and the phone show the thread
    mode, the Project default, and the default for new threads, with the
    one-time warning (once per host on the phone). A device whose approval the host's
    journal does not prove is still refused.

    Rationale: the same agent already holds an unwrapped shell and an open
    network at this level, so an ask on a download, a site, a Model Context
    Protocol tool, or a device effect costs the person's attention and
    protects nothing the shell does not already reach. The list keeps the
    asks whose effect is irreversible, visible to other people, spends
    money, or acts on what only the person holds. An authenticated paired
    device is the person, so holding it to less than a local window adds
    friction for the person and stops nobody else. What protects the host is
    unchanged: the device's own key, the pinned host identity, bounded
    sessions, the journal recording every action with the device as its
    actor, and revocation, which ends the device's reach at once. The earlier
    2026-11-12 Full-access scope hold is retired (maintainer decision,
    2026-12-11). An unproved device is refused Full access.
    On Windows, Strict confinement covers Codex Strict phase 1 and AppContainer
    extension workers; AppContainer-boxing arbitrary Windows shells and
    non-Codex CLIs below Full access is dropped (maintainer decision,
    2026-12-11; [Windows confinement](windows-confinement.md#windows-below-full-access)).

  - **Reviewed workflow commands.** The person chooses Auto or Full access
    for each workflow when enabling it. This sets the ceiling for the
    [reviewed commands](workflows.md#reviewing-commands) independently of
    interactive defaults. Auto can run unattended until the run takes in
    outside content. From then on, even with Strict off, each command waits
    for the host's person to choose **Run** or **Skip** in Needs you, because
    outside content can steer a run nobody is watching. The person lifts the wait by enabling the
    workflow at Full access. An automated reviewer, an agent and
    a script's own question cannot supply the answer. Full access adds no
    command prompt. Scripted questions still wait for their own answers.

    The host journals the answer without an expiry. Run authorizes only the
    displayed launch, bound to the reviewed entry, operation, canonical
    folder and checkout, environment, timeout, effective policy and permitted
    destinations. The launch claim spends that approval once. A change before
    spawn invalidates it. Skip declines the step. Cancellation before spawn
    prevents the launch, and cancellation afterward stops its process group.
    A restart without proof of refusal or a recorded end requires the person
    to choose **Run again** before another attempt can begin.

  - **Unattended work.** At every level a wait is the safe state, so an ask
    never turns into a refusal by timing out: an unanswered approval or
    question waits in Needs you until a person answers it. A time, count, or
    size limit is a default the person can change in Settings unless it
    protects a hard line or the integrity of stored data; a fixed constant
    needs its reason stated beside it (maintainer request, 2026-11-12).
    Built: Octant Harness approvals and questions, MCP tool approvals,
    Project memory proposals, routine proposals, a routine's pause or archive
    ask, the image generation offer, and the Browser sign-in card have no
    expiry. Each ends with the person's answer, its turn stopping, its
    thread's archive or deletion (heard from the journal, since a thread may
    be archived while its turn is parked on the ask), its window's authority
    being revoked where a window owns it, or the host stopping. At most 32 may
    wait across the host of each of these: Browser asks; image, video and audio
    offers together; routine proposals; and Project memory proposals. One more is
    refused at once, with Strict on or off. One checkout turn holds at most four of
    its own asks in the thread, and a fifth is cancelled at once. The
    Octant Harness's approvals and questions are capped only under Strict, and
    MCP tool approvals have no cap ([Approval policies](#approval-policies)). A Browser site, upload, download and script approval, and a checkout
    thread's own tool asks (a Browser session, a device effect, a terminal
    command, a pull-request change or watch), wait the same way (maintainer
    decision, 2026-11-13): none holds a timer, and each ends with an answer,
    its call or turn stopping, its thread's archive, its window's revocation
    where a window owns it, or the host stopping. What an ask holds is
    released by every one of those ends: an upload's staged copies and a
    download's held file are deleted on any outcome but approval. An ask
    about an open page (its site approval, a script, a sign-in, an upload or
    a download) also ends when that page closes or is stopped, and the page
    lives, without an idle deadline, for as long as the ask waits; the first
    navigate's site approval has no page yet and ends only with its call. The pending-requests read (Needs you) lists every one of these
    asks, and each new one is told to the paired phones
    ([Pending requests across threads](#pending-requests-and-turn-decisions)). Expiry stays
    where a live secret or the host's own authority is at stake, each stated
    by its owner: a pairing ticket, a sign-in or device-code flow, a one-use
    credential request (ten minutes), and the desktop authority confirmation.
    Which limits are settings stands under [Approval policies](#approval-policies).
  - **Legacy opt-in sandbox at Full access.** The retained compatibility
    choice described here predates the shared Strict preference below. New
    controls use Strict; existing `fullAccessSandbox` records keep this meaning
    until the person explicitly replaces them. A checkout or folder thread may set
    `fullAccessSandbox`. Prompts stay off exactly as at Full access, and the
    thread keeps the confinement the guarded levels have:
    - **Which runtimes.** Codex, whose app-server stays inside Octant's
      deny-default profile (writes held to the Project root, the rest of
      `HOME` denied) and is told the sandbox is external (thread `read-only`,
      each turn `externalSandbox`, approval `never`), because macOS refuses a
      second Seatbelt inside the first; and the Octant Harness, whose
      commands run on the confined shell. Claude Code keeps its own command
      sandbox with `failIfUnavailable` and no unsandboxed-command retry;
      Octant checks file tools against the Project and extra folders before
      answering allow. Its permission mode stays `bypassPermissions`, and
      both its process and command sandbox resolve guarded egress when Network
      limits are on. The admitted session keeps this choice until it ends,
      including when resumed. Plan and credential confirmation are unchanged.
      Pi and Oh My Pi launch inside the wall Accept edits has (writes held to the
      Project and its extra folders, shell allowed, guarded network and
      server access) with approvals still off and their Full access tools,
      so nothing prompts (`piWallPolicy`); a runtime started open never
      serves a sandboxed session, nor the reverse. Verified by a process test
      that the sandboxed launch is wrapped and the open one is not; a real
      Seatbelt run and a live Pi turn are maintainer checks.
      OpenCode's server launches inside the wall Accept edits has (writes
      held to the Project and its extra folders, shell allowed, guarded
      network and server access) under Full access's permission rules, so
      nothing prompts (`openCodeWallPolicy`); the sandbox choice is part of
      the connection's process authority, so a server started open never
      serves a sandboxed session, nor the reverse. Verified by process and
      driver tests; a real Seatbelt run and a live OpenCode turn are
      maintainer checks.
      An ACP agent launches inside the wall Accept edits has (writes held
      to the Project and its extra folders, shell allowed, the profile's
      credential-file and extension denials, guarded network and server
      access) while its own session mode and managed files stay Full
      access's, so it asks nothing and Octant answers anything it does ask
      allow (`acpWallPolicy`). Each profile's guards against handing the
      session to a process outside the sandbox (Grok's leader, Cline's hub
      daemon) hold at every level. The sandbox choice is part of the key for
      reusing a running agent, so one started open never serves a sandboxed
      session, nor the reverse. Verified by a process test that the
      sandboxed launch is wrapped and the open one is not; a real Seatbelt
      run and a live turn on an ACP agent are maintainer checks; an agent
      whose own Full access mode starts a sandbox of its own would fail
      inside Octant's rather than run open.
      Any other runtime launches unwrapped at Full access, so a sandboxed thread on one of
      them refuses to start with a plain message
      (`refusesFullAccessSandbox`, checked before each checkout and folder turn)
      rather than running open.
    - **Network.** The thread resolves the egress the guarded levels resolve
      (`provider-endpoints-only`). Commands are held to the provider
      endpoints and approved hosts where the host routes them through its
      egress proxy: Codex's app-server, Claude Code, Pi, OpenCode and ACP
      agents ask for the runtime proxy with the Accept edits posture, and Harness commands run
      on their own proxy. The runtime's proxy follows the Network limits switch, which ships
      off ([provider runtime network](network-egress.md#provider-runtime-network)); with
      the switch off the OS rule is `allow`, as at the guarded levels.
    - **Helpers.** A helper run carries a posture, not the parent's sandbox
      choice, so a helper of a sandboxed Full access checkout thread runs at
      Accept edits: inside the same wall, its commands asking.
    - **Lifecycle.** The access-change commands carry the choice; absent
      keeps the thread's choice, and it is dropped below Full access so a
      later raise never inherits a stale one. It is set from the terminal
      with `octant agent --access full-access --sandbox` (refused without
      Full access) and replays as off on journals written before it existed.
    - **Defaults and where it is set.** A new thread at Full access whose
      request does not say takes its Project's choice
      (`defaultFullAccessSandbox`, set with the Project's mode through the
      `change-*-project-permission-mode` commands), else Settings'
      (`defaultFullAccessSandbox` on checkout and folder settings), else off
      (`defaultFullAccessSandboxFor`). The app now shows this retained value
      as **Legacy sandbox** or **Full access only (previous choice)** in the
      shared Strict control. Explicit Strict preferences take precedence and
      new threads do not rematerialize the old default after Strict is chosen.
      In the terminal: `octant
      settings sandbox on|off [--work]`. Only a window on this host or a device
      its person paired can turn
      it off for a Full access thread, because that change names Full access,
      which a device the host's own person did not pair cannot.
      Verified with the real Seatbelt profile on macOS: writes inside the
      Project root succeed, and writes outside it and reads of `HOME` files are
      denied. A live Codex turn under the external-sandbox mapping is a
      maintainer check.
  - **Configurable protections within Strict (opt-in maintainer preview).**
    Protection is independent of autonomy. The shared **Strict** preference
    resolves thread → Project → Settings → off. Configure protections edits the
    supported policy within Strict; saving never enables Strict. With Strict
    off, saved configuration stays inactive and adds no approval asks. The
    provider-native behavior and the migration of other Octant limits remain
    governed by **Octant adds no restrictions of its own unless Strict is on**.
    Plan remains read-only and a text thread has no folder or command escape.

    Strict restores the standard bundle at every access level. A turn with no
    custom configuration receives the standard policy rather than bypassing
    backend admission. Full access · Strict still permits routine work without
    redundant prompts, but mandatory asks remain. In particular, Claude's
    native command escape asks the person for each command, including at Full
    access. Its question discloses that the command leaves the command sandbox
    and can access personal files and host services. A reviewer cannot answer
    it and no remembered answer authorizes another escape. Denied or unanswered
    requests remain refused. No host executor, unsandboxed retry or wider-session
    restart implements that exception.

    Previous `fullAccessSandbox` choices retain their Full-access-only meaning
    until explicitly replaced by Strict or Off. Previous custom-policy records
    retain their opt-in protection. New explicit preferences take precedence;
    replay and rollback do not silently drop a saved boundary. Full-access
    Strict choices retain the legacy compatibility bit; Settings and Project
    defaults dual-write it so an older reader retains that Full-access wall.
    Explicit Off clears the compatibility choice. The picker marks
    retained protection **Legacy sandbox**, rather than claiming the full Strict
    bundle. Settings and Project controls show the previous choice alongside
    On/Off; Project also offers inheritance. Access level changes do not change
    the independent Strict preference. Recorded Network limits are never reset,
    and new Strict configuration cannot bypass them with unrestricted network.

    The host journals typed versioned Settings and Project policies outside
    agent-writable roots; session grants remain in memory. Canonical machine,
    Project, checkout, extra-folder and inode identities bind saved grants.
    Every turn receives an immutable policy/network snapshot and a new session
    identity before acquisition. Every launch and host-brokered call revalidates
    its authority. Helpers intersect their parent's grants and cannot move to a
    broader workspace. Process, provider and language/debug reuse keys include
    the policy and scope. Changed settings are requested values, not changes to
    a running OS wall. The panel and picker report the running policy separately;
    stop the turn and begin a new run to apply pending changes. Tightening and
    relaxation both use that safe boundary.

    Cleanup revokes host-broker authority, closes scoped proxies, terminates
    owned descendants and verifies cleanup. Uncertainty retains receipts and
    blocks new admission. Temporary grants expire at scope end/restart, not just
    when an ordinary child exits. Brokers never retry without confinement.
    Kernel-owned scopes cover detached descendants, not only a process group.

    Personal Project terminals own an admitted policy and broker lifetime;
    folder terminals also inherit their thread's current protection ceiling.
    A person's own folder-task terminal ends with the turn running when it
    started. A folder thread's agent terminal takes that ceiling at start,
    outlives the turn, and ends once the thread's ceiling narrows instead.
    Configured folder grants and network policy reach the actual PTY launcher,
    including at Full access under Strict. Their proxy grants no inference
    endpoints, and closing the terminal revokes it and verifies the native
    scope. Failed cleanup remains retryable and blocks replacement admission.
    An explicit Strict-off terminal runs natively; Plan cannot start a terminal.

    Settings › Permissions › **Protections**, thread pickers and
    Project defaults open the same panel, and a link that names a Project or a
    thread opens it there. It shows actual Strict/legacy state,
    provenance, active versus pending policy, full folder paths and supported
    read/write grants. Expanded details separate toolchain reads, private scratch,
    cache and account exceptions. An inline grouped denial describes its exact
    resource, operation and session/Project impact before a trusted grant. Stable
    codes and rule IDs return to the model; repeated denials do not end a turn.
    Only a local person or an authenticated device paired by that person may
    change custom policies or grants, or turn Strict off. The shared activation
    rules allow an authenticated restricted device to turn Strict on; an agent
    grant cannot change protection. Agents, model output, repository manifests and
    unproved devices cannot grant it. Journals preserve the actor; bounded audit records
    omit commands, raw paths, contents and secrets.

    Direct file tools use handle-bound operations. Launch planners cover shell,
    package scripts, builds/tests, Git, terminals and supported provider tools.
    A route without the required enforcement refuses before effects; this does
    not claim that remote connector or provider-cloud effects are locally
    confined. Withheld tools and approval rules are disclosed separately from
    OS enforcement. Protected-path denials take precedence over folder grants.

    Network policy reuses recorded Safe networks, or blocks tool networking with
    an explicit separately brokered provider/control channel. Narrow exceptions
    identify the destination and port. DNS pinning, redirects, IPv4/IPv6,
    private/local endpoints, authentication and scope expiry remain enforced by
    the proxy. Blocking host services also denies ambient Unix sockets and
    io_uring routes on Linux. Private fixed-purpose runtime control relays are
    separate authorities, not general proxies. Proxy loss never opens a direct
    route. Authentication exceptions retain their existing account scope.

    Explicit local-service exceptions name `127.0.0.1` or `::1` and one port.
    They require ambient host-service blocking and use the authenticated scoped
    proxy. Names, ranges, Unix sockets and neighboring ports are not grants;
    literal connections do not consult DNS. Helpers inherit only an exact
    parent endpoint. Each redirect is independently authorized, and scope
    expiry closes live proxy tunnels and host-owned HTTP requests. The panel
    and denial card disclose that the service's effects are a separate authority;
    access to a service does not promise that its downstream effects are
    confined to Project files. No raw Docker socket or host executor is granted.

    | Backend/route                     | Supported boundary and required proof                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
    | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
    | Linux Bubblewrap                  | PID/network namespaces, capability isolation, configured writable roots, separate-filesystem read-only mounts, enforced proxy and descendant revocation. A static launch helper pins mount sources by object identity using `openat2`, then closes inherited mount descriptors before loading workload code; changed paths refuse. Requires the installed helper and a kernel supporting `openat2`/`close_range`.                                                                                                                                                                                                       |
    | macOS Seatbelt                    | Installed native scope helper and an active GUI session required for enrollment. Unique launchd resource coalitions own detached descendants; durable per-boot receipts support normal exit, client/host failure and restart recovery. Scoped process and PTY launches retain stdio, cwd and terminal semantics. The helper is its own launchd job, so macOS asks about `octant-sandbox-scope` apart from Octant when a run opens a folder macOS guards, such as one on an external drive, and holds the run until the person answers. A helper that does not start within 10 seconds stops the launch, which says why. |
    | Claude Strict                     | Configured provider-native command sandbox and Octant file-tool gate. The trusted CLI has a lifetime scope, without an incompatible outer filesystem sandbox; approved one-command native escape is the disclosed exception. Plan retains its outer read-only wall.                                                                                                                                                                                                                                                                                                                                                     |
    | Codex, Pi, ACP and Octant Harness | Carry selection through their supported provider/shell and direct-tool routes. Required unsupported protections refuse by name. Live account acceptance is recorded separately from native launch evidence.                                                                                                                                                                                                                                                                                                                                                                                                             |
    | OpenCode Linux                    | An authenticated fixed-port control relay uses a pinned private Unix socket; ownership admission precedes workload release. Revocation closes the relay and the owned namespace.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
    | Windows                           | Custom Strict confinement remains unavailable. Ordinary Strict-off provider execution and native approvals follow their owning Windows/provider-native implementation; a successful unrestricted probe never admits Strict.                                                                                                                                                                                                                                                                                                                                                                                             |

    | Provider / level                                      | Explicit Strict off                                                                                                                                 | Strict on, supported macOS/Linux backend                                                               | Windows                                                   |
    | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
    | Codex, Ask first / Accept edits / Auto                | Native workspace-write and its approval policy/reviewer                                                                                             | External Octant profile, policy-bound lease                                                            | Native guarded launches allowed; Strict refused           |
    | Codex, Plan                                           | Native read-only, restated on every turn/resume                                                                                                     | Read-only Octant profile                                                                               | Native Plan allowed; Strict refused                       |
    | Claude, Ask first / Accept edits / Auto / Full access | Person's native sandbox settings; no custom policy activation                                                                                       | Configured native command sandbox, file-tool gate and owned CLI lifetime; every escape asks the person | Ordinary native launch allowed; Strict refused            |
    | Claude, Plan                                          | Read-only Plan boundary, provider-native on Windows                                                                                                 | Outer read-only wall; no escape                                                                        | Native Plan allowed; Strict refused                       |
    | OpenCode / Pi / Oh My Pi / ACP                        | Folder and checkout threads: the provider's own approvals, no Octant sandbox, as on Windows; text threads and Plan: Octant's sandbox on macOS/Linux | Supported outer wall and inherited descendant scope; named route refusals                              | Ordinary guarded/native approvals allowed; Strict refused |
    | Full access, other providers                          | No added custom enforcement or asks                                                                                                                 | Supported Strict boundary and its required asks                                                        | Native Full access allowed; Strict refused                |
    | Text threads                                          | No filesystem or shell                                                                                                                              | No filesystem or shell                                                                                 | Same tool boundary                                        |

    Claude Strict withholds native startup hooks, MCP servers and Project startup
    code outside its command sandbox. Native web tools are withheld when tool
    networking is filtered. A standalone native CLI outside writable roots is
    required; interpreted launchers cannot claim the protected startup path.
    In-process REPL/Workflow scripts, native worktree creation and future
    unreviewed native execution routes are also withheld through an explicit
    supported tool list. The panel distinguishes these withheld features from enforced command
    confinement. This integration does not claim completion of the separate
    migration of every application limit or provider feature into Strict.

    Read-only folders on the same filesystem as writable roots remain unavailable
    until access-time alias mediation exists: a read-only mount or named-path
    rule does not protect a writable hard-link alias. Overlapping grants refuse.
    Selected protected paths and general credential isolation are
    explicitly unsupported capabilities, not delivered effects or silently
    ignored configuration. Linux late-created-name protection retains its
    production access-time mediation dependency; enumeration and watchers are
    not proof. These capability gaps must remain visible without blocking
    unrelated native provider features.

    Claude Strict refuses a command-read folder that overlaps a required
    protected-file rule its native sandbox cannot carry. This includes selected
    names that do not exist yet: a direct-file hook is not shell confinement.
    The rule stays selected and the refusal names the missing support.

    Claude's native command read boundary includes the disclosed public system
    toolchains and loader/resolver files, without adding home/account folders
    or system writes. Linux lifetime setup materializes top-level directory
    aliases for merged-`/usr` compatibility, then pins selected folders by
    their immutable admitted identities before native CLI code starts. Native
    command rules, not that lifetime root, enforce effects. Real vendor-runtime
    probes pair a successful Project write with an outside-write denial and
    an unrestricted positive control.

    Desktop and headless artifacts carry the native launch helper as a verified
    native executable. The Linux server snapshots its installed helper image
    before workloads run and stages a private hash-checked copy; the headless
    manifest preserves its executable role. macOS headless scope lookup uses
    the artifact's server-native directory and still requires a GUI session.

    `OCTANT_SANDBOX_RESTRICTIONS_PREVIEW=1` permits new custom enrollment on
    supported hosts. Disabling preview stops new enrollment, not enforcement of
    saved restrictions. If a selected boundary becomes unavailable, its launch
    refuses with the missing prerequisite. Native tests exercise denied and
    successful effects, object replacement, loader injection, descriptors,
    networking, control bridges and descendant cleanup. Real-provider accounts
    and signed-package acceptance remain explicit maintainer checks; native
    fixture success alone does not establish those results.

  - **Full access is full access for secret files too** (maintainer
    decision, 2026-10-31: "softer guard — full access is full access").
    No runtime or command runs under an OS wall at this level, and a shell
    command can read a protected file. The [secret guard](secret-guard.md#secret-guard) is
    soft there. Claude Code's own file tools are Claude's, not Octant's: at
    Full access its gate allows any path, outside the Project's folders and
    protected files included, as Claude Code does on its own (maintainer
    decision, 2026-11-14). Octant's own file tools (the Octant Harness's and
    the ACP client's host-side file operations) follow the same rule
    (maintainer decision, 2026-11-15): at Full access they read and write a
    protected path, and refuse only the protected provider-account
    credentials, the Provider sign-ins group (each provider's stored sign-in
    and Octant's managed account homes), with the same plain message, as the
    account's sign-in stays out of the instruction files Octant reads for
    Claude at every level, and the folder of the
    [secrets a person gave a thread](credentials.md#thread-secrets) (maintainer decision,
    2026-11-24). Below Full access they refuse every protected path.
    OpenCode's own file tools are held to the same narrowing: at Full access
    its read and list refusals name only the Provider
    sign-ins group ([detail](provider-runtimes.md#key-providers)).
    A server Project's file tools follow it too: the list they match on the
    server in a shell script, and again on this host, names only that group
    at Full access ([detail](server-projects.md#threads)). Below Full
    access it keeps every
    secret-path refusal, and a path outside the Project's folders asks
    through the gate (Reviewed's reviewer decides it) rather than being
    refused; Plan refuses it (maintainer decision, 2026-11-14;
    [detail](runtime-claude.md#full-built-in-tool-set)).
    [Octant Shield](shield.md#octant-shield-1)'s Watcher flags a call that names a
    protected path and the Octant Harness's secret-then-network commands are
    tagged, both journaled and never blocking (the
    [secret guard](secret-guard.md#secret-guard) states the rules), and secret redaction
    stays on at every level: Octant never journals a secret value. Below Full
    access the list is
    an OS rule on every confined launch.
  - **Outside content is recorded only** at Full access: the tool row and the thread card say so, and the journal
    and export carry the taint. It never prompts and never blocks
    ([Octant Shield's Watcher](shield.md#octant-shield-1) does this tagging).
  - **The one-time warning** reads: agents can change any file and run any
    command without asking, with no sandbox, and can read protected files such
    as SSH and cloud keys. Secret values are redacted from what Octant records.
  - **Every level keeps the hard lines** in
    [Overview and principles](../architecture.md#overview-and-principles): no telemetry and the
    provider telemetry guards, the journal of every tool call and level
    change, the secret guard's refusal of provider sign-ins in Octant's own
    file tools and its redaction in tool
    output, transcripts, logs, the journal, and exports, spend
    ceilings, remote clients never exceeding the host, an agent settling a
    thread only under the checks a person's own Settle passes, credentials
    reaching providers only through the credential broker, Plan read-only, and an agent never force-pushing on its
    own initiative. A level changes who answers and
    what Octant confines, never those.
  - **First run asks.** The first run asks once which access new threads start
    with. The picker offers Auto (Recommended; Reviewed, with the
    provider's own reviewer or Octant Shield), Ask first
    (Guarded), Accept edits (file edits inside the folder go through,
    commands ask), Plan (read-only), and Full access (no sandbox, no
    prompts). Auto is pre-selected
    and marked Recommended, and is offered for every runtime that routes
    approvals through Octant, so new threads default to Auto. The person
    can pick any other level instead, and Full access is never the default.
    Where no reviewer can run for a thread (for example, no reachable Shield
    model), that thread falls back to Ask first and the picker says why.
    There is no separate switch below Full access. The answer becomes the
    default for every new folder or checkout thread; Settings › Threads changes it, a folder or checkout Project may override it, and any thread can switch access at any time from the composer in one
    click (maintainer decision, 2026-10-31). A Plan answer starts new folder
    threads in Plan too (maintainer decision, 2026-11-21; before, it left
    them at Ask first). A new folder thread takes its Project's mode, else
    a folder thread's default. Its start screen shows that level and starts the thread at
    it ([Access](start-screen.md#access)), and the person may pick
    another there for that one thread; where nothing names one, the host decides
    by the same rule. A level picked for a checkout start is that one draft's too,
    never the next one's. A Project override
    can be Auto, Ask first, Accept edits, Plan, or Full access, and a device the
    host's own person did not pair cannot pick Full access for it. A routine in
    a Project whose start mode is Plan asks first. A folder thread moves to Plan
    from its own access picker, as a checkout thread does.
  - **A Project can hold its threads to a highest level,** which wins over
    every narrower choice: [A Project's highest level](#a-projects-highest-level).
  - **How the picker shows them.** The composer's Access menu says with each level
    what happens next: at Auto who reviews, at Ask first that the person
    approves commands and edits, and at Accept edits that edits go through and
    some commands ask (with Strict off
    the provider's own rules can decide which; at both levels a command known
    only to read runs unasked, and so does a command or a file change the
    person's own provider settings allow, with Strict on as well, 2026-12-29),
    at Plan that it only reads, with no commands or edits, and at Full access
    that nothing is asked, there is no sandbox and calls are still recorded.
    First run uses the same words. A level that cannot run says
    why, and an Auto without a reviewer offers **Choose a
    reviewer for Auto…**. The same menu holds the Strict switch, which says
    where the thread's value comes from, as the host resolves it (Set for this thread, From this Project, From Settings, and nothing where nothing set it), or that the other value takes over from the next message while a
    running turn keeps the one it started with. The menu offers the same levels,
    with the same ones enabled as the thread allows, and
    Strict still writes on, off, or the Project's preference (`inherit`); the
    host decides each, never the menu
    ([Thread view: Access menu](thread-view.md#access-menu)).
  - **Octant's own tools ask only under Strict.** Outside Strict, below Full
    access, Octant's own agent tools act as at Full access, with no card: the
    pull-request tool's `update`, `comment`, `ci-rerun`, `guide-write` and a
    watch's resume prompt; tracker writes; Project, environment and theme
    writes; an agent's routine suggestion, follow-up and finish wait; Project
    memory writes; the Browser's site, upload, download, page script and
    `type-secret` asks; Computer's first action in each app, `type-secret`, and
    a transfer to a desktop on this computer or an extension of one; images, clips, narration and
    transcripts (a request with reference images keeps its card at every
    level); and booting, shutting down, recording, rotating, folding or
    restyling a Simulator or emulator, and the media tools' create-only saves (maintainer decision, 2026-12-07);
    and an agent's move of its checkout thread into a worktree of its own
    (maintainer decision, 2026-12-07, applied to this tool on 2026-12-09; before, it asked at every level by a decision of 2026-11-26; [checkouts and worktrees](code-worktrees.md)). Plan
    refuses writes, Strict asks as before, a call whose Strict cannot be read
    asks as under Strict, and the Full access rule's closed list asks at every
    level. Commands (`octant_terminal`, `octant_debug`,
    `octant_report_finished` checks and `octant_credential` runs) follow the
    thread's level, as a provider's own shell does. The other `octant_apple`
    and `octant_android` effects ask at Ask first and Accept edits, where one
    answer may cover the thread for the session, and run on Auto with no card
    and no reviewer, except that Auto asks before an app and its data are
    removed. A person's own click in a device pane asks nothing
    (maintainer request, 2026-12-27;
    [When a device action asks](device-workbench.md#when-a-device-action-asks)). A helper run and an
    automation run read the Strict of the thread they work for, and so does
    a terminal's Browser grant on a signed-in page lent to it: a helper's
    Browser, pictures and Simulator or emulator lifecycle, and an
    automation's Browser and worktree move, ask nothing outside that thread's
    Strict; an automation's move is refused under Strict below Full access,
    where nobody attends to answer. On a
    Private page a terminal grant has no page tools, uploads, downloads or
    secrets at any level, so nothing there asks. Remembered grants stay for
    Strict. One change reaches Strict too: "Agents may comment on pull
    requests", "Agents may create and update issues" and "Agents may write Project
    memory without asking" read as on until the person turns them off, as
    "Agents may merge" does, so under Strict a Project that never set them no
    longer asks for a pull-request comment, a linked-issue update or a Project
    memory write (maintainer decision, 2026-12-08). Under Strict the
    outside-content rule still asks for comments and issue updates; a memory
    write has no such rule, and is marked agent-written and shown in the
    thread. Turning a switch off brings its ask back, and an unlinked or new
    issue still asks under Strict below Full access. Rationale: an ask that does not show at Full access outside Strict
    protects no hard line, so below it it only adds friction a provider's own
    app does not. Built.
  - **Computer asks only under Strict:** outside Strict, no level requires
    first-action approval (maintainer decisions, 2026-11-19 and 2026-12-07).
    Under Strict, it asks at the first action in each application, once per thread, and offers
    **Remember for this Project** (journaled per Project and application,
    visible and forgettable in Settings › Computer use). The Browser asks only
    on a signed-in profile, at every level; a Private page asks nothing at any
    level (maintainer decision, 2026-11-17; before, only at Full access). Built.
  - **Plan is an overlay,** not a level: a mode of a thread at any level,
    always read-only.
  - **Lowering is journaled and shown.** Each change records who lowered it,
    when, from which level, and at which scope. The thread header shows the
    level in force and the scope it came from.
    - **What counts as lowering** is a move to any level but Ask first or
      Plan, at the global, Project, or thread scope, in folder or checkout threads. The
      record is `guardrail.level-lowered@1`, its own single-event aggregate,
      written with the change; it carries the surface, scope, ids, and the
      two levels, and the envelope carries the local user and the time. A
      Project override records no earlier level when it replaced the default
      it followed, because the Project keeps no copy of Settings. Auto and
      Accept edits each waive something different, so a move between them
      counts too: the narrower reading keeps more of the person's changes on
      record.
    - **The header's scope is read from the settings as they stand,** not
      stored on the thread: a level equal to its Project's override reads as
      the Project's, else one equal to the global default as the global one,
      else it reads as set on the thread. A thread keeps the level it started
      with, so a default changed later can make an older thread read as set on
      the thread.
  - **Access details is a host report, not authority.** The existing folder and checkout level indicator opens a read of the task's selected and effective
    posture, any narrower running-turn or window-session ceiling, current
    default, reviewer route and reported account/model, and the selected
    runtime's observed readiness and capabilities. The read uses the existing
    authenticated Context inspect path and the same subject-read authority;
    it needs no context plan and adds no remote rights. The host rechecks
    current Project standing and the original request's live authority after
    awaited admission. A server-backed folder thread uses the existing server
    Project catalog's exact derived binding, not a manufactured local Project;
    its current default is a folder thread's global setting. Catalog removal or a changed
    binding refuses private facts. Known turn refusals and Done remain readable
    where ordinary thread reads allow them, without an executable-level claim.
    It never probes a provider or makes a model call to paint the report, and includes no credentials or private diagnostics.
    A current default match is stated as a match, never proof of a historical
    origin. Unreported facts remain unknown, and an inactive or Done task is
    not presented as executable. The chosen unavailable Shield account stays
    named: the Judge asks the person rather than substituting another account.
    Disabled accounts, unsupported capabilities, temporarily unavailable
    runtimes and required person review have different wording. Recovery uses
    existing provider/reviewer/protected-file Settings or asks the host owner;
    it never elevates a level or suggests bypassing a protected-file refusal.
    Reports are replaced on a task/client/version change and can be refreshed;
    an old account report cannot survive a failed refresh as a current fact.
    Every actual action still passes its own host admission. Routine-created
    folder and checkout tasks read these same host inputs and running ceilings.
    The Outside content row in Environment qualifies its warning to levels
    below Full access; review/clear remains a separate person act.
  - **Older recorded levels replay as Full access.** A level journaled by
    the earlier design, which kept a sandboxed no-prompt level and a
    separate switch, replays as Full access; nothing recorded is dropped.
  - **Subagents start at their parent's level** and go lower only when the
    person says so; a child run never exceeds its parent. A routine runs at
    the level it was given, Full access included and held to its Project's
    [highest level](#a-projects-highest-level), in a thread or in new
    threads: the level the person picked, or for a folder or checkout routine an
    agent created, the level of the turn that created it; a person's routine
    in a thread with none follows the thread's level. An agent's repeating
    routine in its own thread is created with no card outside Plan and
    Strict; the host setting **Confirm automations an agent repeats in its own
    thread**, off by default, adds the card
    ([Routines](routines.md#routines-and-the-automation-center)).
  - **Folder and checkout threads are guarded identically.** A level means the same in
    both: who approves each command, write, Git operation, and native
    tool, and what confines it. A folder thread's focus hides developer surfaces, never
    capability ([One thread](../architecture.md#one-thread-and-its-bindings)).

  Today's postures map onto the levels. Approval-gated is Guarded, and
  auto-accept-edits is Guarded with project file writes waived (Accept
  edits). A checkout thread's `autoApprove` flag on a provider reporting
  `harnessAutoReview` is Reviewed (below). Built: Guarded, Accept edits,
  Reviewed (the provider's own reviewer, or Octant Shield), and Full access
  in checkout and folder threads, with the first-run question, a global default, a Project
  override in checkout and folder threads, the level row of the thread's info panel, the journaled record of
  who lowered a level and from where, and the one-time warning. Full access
  runs Claude Code at `bypassPermissions` and Codex at `danger-full-access`
  with approval policy `never`, with no Octant wrapping for any provider
  runtime, and nothing asks there, a publish of a Project file to a
  provider's hosted service included. A review reply posted under the
  person's name asks only below Full access and only where the Project's
  "Agents may comment on pull requests" switch (on by default; maintainer
  decision, 2026-12-07) is off or, under Strict, the thread has read
  outside content
  ([One thread](../architecture.md#one-thread-and-its-bindings)).
  Built in checkout threads for Mistral Vibe's auto-approve mode, the one ACP profile that
  declares its own reviewer. Every other ACP agent reports
  `harnessAutoReview` `unsupported`, and Settings › Providers & Models › Capabilities
  says "Own reviewer: None. Octant Shield reviews at Auto." A profile gains a
  reviewer by declaring `ownReviewer` and the mode that answers its prompts;
  none is declared without that mode being confirmed on the agent.
  _Rationale:_ the other profiles' modes either ask for every call or approve
  every call without review (`auto-edit`, `yolo`, `bypass`), and Goose's
  `smart_approve` is already the mode its Guarded level uses, so offering it as
  a reviewer would make Reviewed and Guarded the same thing. Naming a mode as a
  reviewer without evidence would claim a review that does not happen.

- **Reviewed.** A reviewer answers the prompts that would otherwise go to
  the person: the provider's own, where it has one, or
  [Octant Shield](shield.md#octant-shield-1) for any runtime that routes approvals
  through Octant. The person chooses in Settings › Threads › Access (with per-Project overrides); the provider's own is the default
  where it exists, Shield everywhere else. Claude Code's automatic mode
  (`permissionMode: "auto"`, its model reviewing each call) and Codex's own
  approval review (`approvalsReviewer: "auto_review"`) are built for folder and checkout threads through `autoApprove`, and so is Mistral Vibe's auto-approve mode: a
  folder or checkout thread at Reviewed opens its Vibe session in the `auto-approve`
  mode, inside the same confined launch as Guarded, and under Strict the host
  withdraws it on a thread marked by outside content as it does the others'.
  - **The provider is the recorded approver.** A verdict the provider reports
    is journaled with the provider as approver ("Approved by the provider's
    review") and shown in the transcript like a person's approval, with the
    call it covered. Built for checkout threads: Codex reports each finished review
    (`item/autoApprovalReview/completed`), approved or denied, with the
    reviewed item, a risk grade, and its reason, so both verdicts are
    journaled; a review that timed out, was aborted, or is still running said
    nothing about the call and journals nothing. Claude Code reports only a
    refusal (a `permission_denied` notice whose reason is `classifier`) and
    nothing for a call its automatic mode approved, so only denials are
    journaled and an approval stays unrecorded; the capability report says so
    (`reviewVerdicts`: Codex `allow` and `deny` supported, Claude Code `deny`
    only). An ACP agent's own reviewer (Mistral Vibe's `auto-approve`) reports
    no per-call verdict over ACP, so its calls show as tool activity and the
    report reads `Not reported`. A provider's verdict is journaled as the
    provider's and is never presented as Shield's or the person's, and the
    host never infers an approval from a call that ran. Rationale: a verdict
    the host made up would claim a review that did not happen, and the
    product stance is honest capability reports over a uniform-looking row.
  - **Hard lines apply after the provider says yes.** A provider's approval
    never stands in for the person's request to force-push or for the person's
    approval of a merge where the Project's Agents may merge switch is off,
    never reaches another thread's branch, and never writes in Plan; the host
    refuses those whatever the review answered.
  - **What it escalates goes to the person,** through the ordinary approval
    path. Under Strict the injection gate stays on at this level: on a thread
    marked by outside content the provider's own reviewer is withdrawn, as
    described under Approvals below. Outside Strict the provider's reviewer
    stays and the thread is only marked. On a marked thread Shield cannot
    allow irreversible, publish, or new-egress classes.
  - **No emulation.** `harnessAutoReview` reports only a provider's own
    review; a provider without one reports it `unsupported`. Shield is
    Octant's reviewer under its own name, journaled as Shield, never
    presented as the provider's.

## A Project's highest level

The person may set the most any thread in a folder or checkout Project may do
(maintainer decision, 2026-12-26). It is off until they set it, so a Project
without one behaves as every Project did before, and it is theirs to lift, with
Strict on or off. Built.

It has three steps, named by the levels themselves: **Any level**, **Auto or
Accept edits** (everything but Full access) and **Ask first**. Auto and Accept
edits share a step because neither holds the other. Plan is always allowed. What
is above the limit runs at Ask first, never at the next level down, so nothing
is granted in place of what was taken away.

- **Held where turns start.** The host reads the limit as each turn starts and
  holds the turn's level to it, whatever gave the level: the thread, a routine's
  own level, a coordinator's fixed worker level, a continuation, or a start
  recovered after a restart. The turn's record names the level it ran at, except
  that a recovered start keeps the record made before the restart, which can name
  a higher level than the turn then ran at.
- **Setting it lowers what is above it.** The threads above it, the level a
  thread returns to from Plan, and the Project's own start level move to Ask
  first at once. Each thread's move is journaled as a level change by the person
  who set the limit, and no thread moves in a list for it. A checkout turn already
  running answers its next ask at the thread's new level. A running folder turn,
  and a turn that runs at a level of its own, keeps the level it started with.
  Raising or lifting the limit gives no thread its earlier level back.
- **Refused or held.** A person or an agent that asks for a level above it (a
  new thread, a level change, the Project's start level) is
  refused with a sentence that names the limit and where to change it. A start
  nobody is at hand to choose again (a routine, a coordinator's worker) goes on
  at Ask first instead. A thread moved into the Project is lowered with the
  move. The limit is read again as a new or moved thread is written, so one set
  while the request waited holds that thread too.
- **Workflows are refused, never held.** A run keeps the one level its person
  reviewed, and its commands need Auto or Full access, so it has no lower level
  to go on at. Enable and Reauthorize refuse a level above the limit, and
  setting a limit stops the Project's runs at their next step, as any change to
  the Project does, until they are reauthorized.
- **Who sets it.** Only the host's own person: at a local window, or on a device
  they paired. A restricted or unproved device and an agent's session are
  refused, and no agent tool sets it. `change-project-access-limit` is a command
  of its own, so an older window that changes the start level cannot drop the
  limit; it is journaled as `project.access-limit-changed@1`.
- **What it does not reach.** A terminal the person types in, a Project on a
  server, whose own host decides, and text threads, which has no levels.
- **Where it shows.** The Project's page has a **Highest access** setting.
  Every thread's Access menu in the Project keeps the levels above it
  listed and disabled, with that reason, and the
  Project's own Default access leaves them out. A thread it holds at Ask first
  reads as set by the Project. The phone offers no start level above it and
  quotes the host's refusal, but does not set it.

## Approval policies

- **Approvals.** Independent categories — project file writes, shell commands,
  network access, external application observation or control, destructive
  actions, credential access, access outside the bound root, privilege or
  sandbox changes. Grants are scoped and journaled; a remembered approval of
  one MCP tool in one Project follows the rules in
  [Extensions and skills](../architecture.md#extensions-and-skills). Folder and checkout threads
  start in the mode the person picked at first run (Auto
  pre-selected, else Ask first where no reviewer can run), changeable
  per thread from the composer, per Project, or in Settings › Threads › Access;
  Plan access is read-only; auto-accept-edits waives only project file writes;
  a folder thread takes its level from its Project's override, else from
  Settings › Threads or the first-run answer, when it is created (Auto, Ask
  first, the default, Accept edits, or Full access) and changes it
  from its composer; the host sets it, not the renderer, and a goal-loop round
  runs at it only up to the loop's own ceiling, which today allows at most
  auto-accept-edits. A goal-loop round runs as the host,
  under the same per-process host scope a
  [routine](routines.md#routines-and-the-automation-center) runs under, never through a window: it
  runs with no window open, an open window lends it neither identity nor
  Project binding, its turn is journaled as the host's `system` actor, and the
  ordinary folder turn path still rechecks the thread, its active folder Project,
  and the round's authority. A loop pauses while folder threads are turned off, since no
  window stands in for the visibility switch, and a round's turn rechecks the switch
  at admission, so turning folder threads off while a round is being prepared refuses
  it. An approval a round raises is
  offered the way a routine's is, to the local windows bound to its Project and
  to a device the host's own person paired.
  A goal-loop round marks a checkpoint before it starts when its thread has
  one to mark; a folder thread's folder has none, because a checkpoint anchors a text
  turn or a checkout operation, a folder turn's record of what changed in its folder
  names paths without their contents, and Octant keeps no Git checkpoint for
  a folder thread's folder. A round without
  a checkpoint runs only when its effective authority is approval-gated, so a
  person approves every write, and its recorded round carries no checkpoint
  id. Under auto-accept-edits, and under Plan (a folder round has no read-only
  path, so it would still write what a person approves), the loop pauses as
  `checkpoint-unavailable` and says so in its panel. A checkpoint that fails to mark reads as none.
  Nothing else about a folder turn widens. Its access is set by the host,
  never the renderer: the Project's folders are open by default, access
  outside them (access outside the bound root, an approval category above)
  asks below Full access and is allowed at Full access, Plan refuses it
  (maintainer decision, 2026-11-14), and providers without an auto-accept
  path keep asking;
  checkout threads run in one of five modes, picked in one click from the
  composer of any thread: Auto,
  Ask first, Accept edits, Plan, and Full access. Each mode is a thread
  posture the host stores (`executionPolicy` and `autoApprove`), and the
  guardrail level is derived from that posture by `resolveGuardrail` in
  `packages/domain/src/guardrailPolicy.ts`, never stored beside it, so
  journals from before the levels replay onto them unchanged. Every
  client, card, summary and refusal takes a level's name from `accessLevelName` in
  `packages/domain/src/accessLevelNames.ts`, which reads the approval-gated
  posture as Ask first, or as Auto where the thread keeps its reviewer. A
  receipt of what a run was granted adds what Plan allows ("Plan · read-only"),
  a provider's own option keeps the label it was sent with, and
  `bun run style:check` refuses a retired name in shipped code. This document
  groups them as Guarded (Ask first, Accept edits), Reviewed
  (Auto), and Full access; Plan is a read-only overlay:

  | Mode         | Stored posture                   | Level              | Claude Code                                             | Codex                                                               |
  | ------------ | -------------------------------- | ------------------ | ------------------------------------------------------- | ------------------------------------------------------------------- |
  | Auto         | `approval-gated` + `autoApprove` | Reviewed           | `permissionMode: "auto"`, its sandbox                   | `on-request` + external sandbox, `approvalsReviewer: "auto_review"` |
  | Ask first    | `approval-gated`                 | Guarded            | `default`, its sandbox; Octant's gate decides each call | `untrusted` + external sandbox, reviewer `user`                     |
  | Accept edits | `auto-accept-edits`              | Guarded            | `default`, its sandbox; in-root edits waived            | `untrusted` + external sandbox, in-root patch edits accepted        |
  | Plan         | `plan`                           | Guarded, read-only | `plan`                                                  | `read-only` + `never`                                               |
  | Full access  | `full-access`                    | Full access        | `bypassPermissions`, no sandbox                         | `danger-full-access` + `never`                                      |

  The Codex column is Strict's. Outside Strict, Codex's Auto, Ask first and
  Accept edits in folder and checkout threads run its own `workspace-write` sandbox in place
  of the external one, with the same approval policies except Accept edits,
  which runs `on-request` there so Codex decides when to ask, as in its own
  CLI (maintainer decision, 2026-11-21; built;
  [Providers run in their own sandbox](provider-confinement.md#sandbox-and-confinement-matrix)). The Claude
  Code column is Strict's, and Plan's and a text thread's at every setting; outside
  Strict a folder or checkout thread outside Plan runs Claude Code's own modes and
  sandbox (below). Under Strict Claude Code's Accept edits runs Claude's
  `default` mode and Octant waives in-root edits itself, and Octant's gate
  judges each call before Claude's own rules see the ones it would ask about
  ([Provider runtimes: Full built-in tool set](runtime-claude.md#full-built-in-tool-set)).

  **The provider's own permission system decides, as on its own**
  (maintainer decision, 2026-11-15; built for Claude Code outside Strict and
  for OpenCode's `task`):
  - **Claude Code's own permission modes.** Octant maps its levels onto
    Claude Code's native modes: Ask first to `default`, Accept edits to
    `acceptEdits`, Auto to `auto`, Full access to `bypassPermissions`, and
    Plan to `plan`. Claude Code's own permission engine and the person's
    Claude Code rules decide each tool call, and Octant no longer
    second-guesses a call Claude's rules allow. When Claude Code asks, the
    ask reaches the person as an Octant approval, decided and journaled on
    the server as today. Plan stays read-only and a text thread has no shell. Built
    outside Strict in folder and checkout threads outside Plan (`claudeOwnPermissions`):
    the `PreToolUse` hook answers no decision for a call Octant does not
    keep, so Claude's engine and the person's rules decide and `canUseTool`
    sees only Claude's asks. Octant keeps its own ask for a command leaving
    Claude's sandbox and for a path outside the session's folders, answers
    questions, wake-ups and level changes itself, and refuses a mode switch
    or wake-up the host does not answer. Strict keeps Octant's gate.
  - **Claude Code's full tool preset.** Outside Plan and text threads, Octant offers
    Claude Code's full built-in tool preset with no Octant deny list. Built
    outside Strict; a feature the person turned off in their own Claude
    setup (subagents, web tools, skills) stays out as their choice.
  - **OpenCode's `task` subagents** are always allowed outside Plan, instead
    of following the level; Plan still denies them. Built: `task` and 2.x
    `subagent` start unasked at every level outside Plan, a child session's
    requests still reach the person through the parent's approval path, and a
    person's own OpenCode rule denying `task` still wins.

  Rationale: each provider then behaves as its own documentation says, and
  Octant's server still answers every ask the provider raises and journals
  it, so no approval leaves the server's authority.

  **Octant adds no restrictions of its own unless Strict is on**
  (maintainer decision, 2026-11-16; built: the Strict setting and every
  item below, the opt-in extras included). A
  person who moves
  from a provider's own CLI to Octant keeps every workflow that worked
  there, and Octant restricts a provider no more than any other agent
  workspace does. Outside Strict, the provider's own sandbox, permission
  modes, settings and tools decide; Octant shows the provider's asks,
  answers them on the server and journals them. At Full access Octant adds
  nothing. Strict, set per thread, per Project or in Settings as above,
  restores each of these protections:
  - **Environment.** Outside Strict a provider receives the host's
    environment as the person's shell has it (maintainer decision,
    2026-11-25, replacing the 2026-11-22 rule that also kept unrelated
    credentials out): proxies, custom certificate authorities,
    `ANTHROPIC_BASE_URL`, Bedrock and Vertex routing, and the credentials the
    person's own tools sign in with, such as `GH_TOKEN`, `GITHUB_TOKEN`,
    `GITLAB_TOKEN`, `NPM_TOKEN`, `NODE_AUTH_TOKEN`, AWS keys and their own
    services' `*_API_KEY`, so `gh`,
    `npm publish` and `aws` work inside an agent's commands. Another model
    provider's key crosses too (`OPENAI_API_KEY` to Claude Code,
    `GEMINI_API_KEY` to Codex, the Bedrock bearer token
    `AWS_BEARER_TOKEN_BEDROCK` to all of them; maintainer decision,
    2026-11-26, replacing the 2026-11-25 rule that kept other providers'
    named keys out): a script or a test the agent runs calls those services
    as it does from the person's shell. A saved
    [Project GitHub login](pull-requests.md) takes precedence in new local
    checkout provider sessions that inherit the host environment, including
    delegated sessions, and in new local Project and thread terminals.
    Verify the login again before reusing a provider process. Native checkout
    agents verify the login for each unconfined local shell command. Replace
    inherited GitHub host, repository, configuration and token overrides with the verified
    `GH_HOST` and a temporary token-free `GH_CONFIG_DIR`. Release the
    directory with the process or on failed launch. A different login
    requires a new session. A launch that needs the selector stops if it
    cannot verify the login, so a command cannot act as another person.
    Existing processes keep their environment. This adds no credential,
    filesystem or network grants to a sandbox, leaves Strict provider
    filtering intact and sends nothing to a server terminal or remote
    provider. Two kinds of variable never cross
    (`providerHostEnvironment`). Octant's own (`OCTANT_*`) name the host's
    bridges, ports and switches. And where the person chose an account for
    the provider in Octant, the variables that would sign the provider
    itself in as a different account stay out; this protects the hard line
    that a provider's credentials reach it through the account chosen in
    Octant, so the host decides which account a turn spends from. For Claude
    Code these are `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`,
    `ANTHROPIC_OAUTH_TOKEN` and `CLAUDE_CODE_OAUTH_TOKEN`
    (`CLAUDE_ACCOUNT_CREDENTIALS`): a host `ANTHROPIC_API_KEY` would
    otherwise move a subscription thread to metered API billing without a
    word in the thread. For an ACP agent it is the variable its Octant
    account's key is passed in (`MISTRAL_API_KEY` for Mistral Vibe,
    `GEMINI_API_KEY` for Gemini CLI, `acpAccountCredentials`); other names
    the agent may also read for its own sign-in cross as in the person's
    shell. An extra Codex account does not get `OPENAI_API_KEY`,
    `CODEX_API_KEY`, `CODEX_ACCESS_TOKEN` or the Bedrock bearer token from
    the host; the first Codex account, Pi and OpenCode take their sign-in
    from the host's variables as they do on their own, so nothing is kept
    from them. An account's own key is applied by Octant after the filter.
    A consequence: a command Claude Code runs cannot read the host's
    `ANTHROPIC_API_KEY`. Under Strict Claude Code,
    Codex, OpenCode, Pi and the ACP agents each keep a fixed list. Settings › Providers &
    Models › Advanced › Let through under Strict keeps a per-provider list of names (such as `GH_TOKEN` for an
    agent that runs `gh`), at most 64 per provider, names only and never
    values. Outside Strict the list is not read. Under Strict a name on it
    is added to that provider's fixed list for its turns and its provider
    terminal (`strictLetThroughNames`). Settings refuses, with its reason, a
    name that can never be added: an `OCTANT_*` variable, a model provider's
    key or a 65th name (`hostCredentialPassThroughRefusal`), and a stored
    name of either kind is dropped at launch. A running process cannot drop
    a variable it started with, so under Strict a changed list starts a new
    process: a Codex lease is keyed on the list, and a Strict checkout or folder
    session kept past its turn for background work is not reused by the
    next turn once its provider's list changed, and is stopped when idle
    (`OutlivingSessions.launchCredentials`). A session outside Strict is
    left running, since the list changes nothing it receives. A provider
    terminal runs the person's shell as a login shell outside Strict, so the
    shell's own startup files run and may export a credential again; Octant
    does not read or change them. Built for Claude Code, Codex, Pi, the ACP
    agents and OpenCode, outside Strict and under it, read at each launch.
    Not built yet: the list is not read by an ACP or Pi launch that keeps or
    chose a sandbox outside Strict, by a version read, by a provider's tooling commands, or
    by a runtime placed on a server; each of those launches builds its
    fixed environment on a path the list was not wired into.
  - **Outside content.** Reading outside content still marks the thread
    and shows it, but no longer withdraws the provider's own web search or
    turns off Claude's `auto` or Codex's `auto_review` reviewer. Strict
    keeps today's withdrawal, and only under Strict is a running checkout turn
    under the provider's reviewer stopped at the mark. Built: A checkout thread's Auto
    keeps the provider's
    reviewer (`harnessAutoReviewEffective`), and an Octant Harness turn
    keeps its provider's own search for the whole turn
    (`decideHarnessProviderSearch`).
  - **Protected files.** A provider's own tools may read and write the
    files Octant protects (`~/.aws`, kube, docker, npm and `gh`
    configuration, `.netrc`) at every level, as on its own, so `aws`,
    `kubectl`, `docker push`, private registries and `gh` work. Octant's own
    file tools keep refusing them below Full access, and at Full access the
    provider sign-ins and the folder of thread secrets. Strict refuses them for every tool. Built for Claude
    Code's own file tools (its gate refuses only another provider's sign-in
    outside Strict) and for the confinement of Pi and the ACP agents
    (`protectedFiles: "provider-sign-ins"`), read at each launch. Built for
    Codex: outside Strict a folder or checkout thread below Full access runs in
    Codex's own sandbox, which reads them as Codex on its own does, and a
    Plan or text lease keeps Octant's profile with only other providers'
    sign-ins refused. Built for OpenCode, whose shared process is keyed on
    Strict: outside Strict its wall and its permission rules refuse only
    other providers' sign-ins, and a process started under one Strict value
    refuses a session asking for the other. Until
    [Providers run in their own sandbox](provider-confinement.md#sandbox-and-confinement-matrix) is built for
    a runtime, its wall still keeps files outside the Project's folders
    unreadable, so outside Strict the narrowing reaches the protected files
    inside them (a home folder opened as a Project).
  - **Denials.** A denied request goes back to the model, which adjusts, as
    on its own; no count of denials ends a checkout turn, in Strict too (built:
    the runtime answers every Deny and the turn keeps running).
  - **Git and pull requests.** A provider's own `git push`, `gh` and `glab`
    writes, merges, force-pushes and pushes to the default branch follow its own
    permission mode, and at Full access run unasked; the journal still
    records each one with the hard line it crossed. Octant's own
    pull-request tool and Octant Harness keep the merge rules and the
    Project's "Agents may merge" switch. Strict asks for the provider's
    commands too, as today. Built: Octant Shield's forge hard lines judge a
    provider runtime's call only under Strict, and at Full access a
    provider's command runs unasked and is journaled
    with any hard line it crossed. A possible merge through GitLab quick
    actions, push options or an unreadable `glab` alias follows the same
    [merge authority and journal rules](pull-requests.md#local-actions).
    `shield-forge-changes.observed@2` records merges, auto-merges and
    force-pushes on both forges, with `allowedBy` where authority is known.
    This is `agents-may-merge` for a checkout merge at Full access, `full-access`
    for a folder merge or other change there, and `runtime-ask` with the call
    id below Full access. A refusal or crossed line names no grant. Other
    records remain `@1`.
  - **Provider channels.** Each provider's own settings govern installs
    from its marketplaces. Wherever a provider has a per-launch switch Octant can
    set, telemetry, error reports, `/bug` and `/feedback` stay off unless the
    person turns provider telemetry on, and self-update stays off unless the
    person lets providers update themselves, because Octant installs and
    updates provider CLIs itself (below). Strict keeps every such guard set.
    Octant itself still sends nothing. Some providers have no such switch, so
    Octant cannot turn their telemetry off; the per-provider table, with what
    each may send and what Octant cannot stop, is in
    [Provider runtimes](provider-runtimes.md#provider-channel-switches).
  - **Provider telemetry and self-update switches.** Two host switches in
    Settings › Providers & Models replace the hard line that kept both off
    (maintainer decision, 2026-11-21): **Let providers send their own
    telemetry** and **Let providers update themselves**, both off by default,
    including for a store saved before the switches existed. Off sets the
    guard wherever the provider has a documented per-launch switch; it does
    not mean telemetry is off for every provider (maintainer decision,
    2026-11-25). Telemetry off keeps the provider's telemetry guards on every launch
    outside Strict, as every launch carried them before the switch, in line
    with Octant's local-first stance; on, its telemetry guards are left out
    and the provider's own settings decide. Self-update on leaves its
    self-update guards out. Strict keeps both kinds set whatever the switches
    say, the version read always keeps them, a host's own opt-out always
    wins, and Octant's own **Update CLI** is unaffected. Each switch is read
    at every session start and resume. Which guard each runtime takes is in
    [Provider runtimes](provider-runtimes.md#provider-channel-switches).
  - **Codex sign-ins.** Codex may use Amazon Bedrock through an AWS profile
    or exported credentials. Strict refuses them, as today (built: only a
    Strict session's lease refuses such a sign-in, with a sentence naming
    Strict, and the account's probe stays ready for every other thread).
  - **Slash commands.** A provider's own slash commands run in every thread
    and level, text threads and Plan included; the level's tool rules decide what a
    command may then do, so Plan stays read-only. Built: the host and the
    drivers refuse no `/name` for the mode, and every composer lists the
    provider's commands without a refusal row.
  - **Claude artifacts and Claude Design.** With the account's switch on,
    Claude's `Artifact` tool works as in Claude Code: every action (`publish`,
    `quickstart`, `read`, `list`, updates and publishing from a type), so
    `/design` and `/slides` work. The thread's Canvas or artifacts choice
    decides only where Octant's own delivery instructions point, never
    whether the tool is offered. A publish naming a local file follows the
    thread's file rules (a file outside the Project asks below Full access).
    Text threads and Plan offer the read-only actions; publishing needs folder or checkout threads. Each thread publishes as its own Claude account; see
    [Provider runtimes: Claude artifacts](runtime-claude.md).
  - **Project trust.** Adding a Project, or adding an extra folder to a
    thread or Project, in Octant is the person's trust decision for every
    agent on that Project's threads (maintainer decision, 2026-11-18,
    replacing Octant's own trust card and the reading of each provider CLI's
    trust record). Each provider is told the folder is trusted its own way at
    launch, by a per-launch override rather than a write to the person's
    provider configuration. No Project folder is ever marked untrusted for
    any provider, and a Project's instruction files (`AGENTS.md`,
    `CLAUDE.md`, `GEMINI.md` and the like) are read in every thread, Strict and
    Plan included; the host reads them for Octant Harness, which has no runtime
    of its own to ([Repository instruction
    files](native-harness.md#repository-instruction-files)). Outside Strict nothing asks. Strict keeps the Project's
    own configuration that can run code (settings, hooks, MCP servers,
    plugins, tools defined in the Project) out until the person allows it
    once per Project, and Plan stays read-only through the level. Folders
    outside any Project are unchanged and still ask below Full access.
    Built: `projectTrustsProvider` trusts every folder or checkout Project outside
    Strict, and under Strict one that lists the provider; Codex gets the
    Project and each extra folder as `trust_level = "trusted"` in the
    thread's own config outside Plan, so it reads `AGENTS.md` and its Project
    configuration and never records a trust of its own in the account's
    `config.toml`, Plan records none (its read-only thread never trusts a
    folder by itself and still reads `AGENTS.md`), and Strict refuses a
    thread whose Project holds `.codex/config.toml` until it is allowed;
    Claude Code runs headless, where its folder-trust dialog is skipped, so
    Octant's setting sources decide what of the Project loads and its
    `CLAUDE.md` files are read either way; Gemini CLI and Qwen Code count
    every folder as trusted unless the person turned their own folder trust
    on; fx and Mistral Vibe no longer hold back the Project's `AGENTS.md` or
    project context. Not built: Grok Build, Mistral Vibe, GitHub Copilot,
    Devin, and Kimi Code keep their own folder-trust lists, which Octant does
    not set at launch, so their own list still decides what of the Project
    they load; Grok Build reads a Project's instructions only in a folder its
    list trusts.
  - **Default level.** A new thread starts at the access the person picked at
    first run, where Auto is pre-selected and Full access never is, and a person
    may choose Full access as their default level in
    Settings (built: the default access for general threads and for folder threads on Settings › Threads, behind the one-time warning).
  - **Plan in folder threads.** Folder threads get the Plan level, so the provider's
    own plan mode, `EnterPlanMode` and `ExitPlanMode` work there as in checkout threads.
    Built: Plan is a folder thread's level (`access: "plan"`, and since
    2026-11-21 also a Settings › Threads default and a folder Project's start
    mode, `FolderDefaultAccess` and `WorkProjectPermissionMode`), journaled through `change-work-thread-access` like
    any level change and offered by the web and phone access pickers, the
    owner posture card and `octant agent --access plan`. In Plan, a folder thread is
    read-only on the host as a checkout thread's Plan is: the provider launches with
    checkout Plan's read-only profile and tool set (Claude's Plan tool list,
    Codex's Plan collaboration mode), Octant Harness writes and commands are
    refused, and every folder tool family refuses what changes something
    (Browser effects past reading the open page, every Computer action,
    Project memory writes, image generation and saves, sibling messages)
    while helpers it starts run in Plan, and the artifact mirror and replica
    sync refuse its Canvases. It may still propose a side task or a routine
    and write its own Canvas. The agent's ask to plan first or to leave Plan
    is a level-change request (a structured `levelChange` on the folder
    approval, carrying the plan whole with paths and secrets redacted) that
    Octant Shield and a provider's reviewer never answer; approving it moves
    the thread as the person who answered and ends the turn, and an approved
    plan returns the thread to the guarded level it left (its
    `planReturnAccess`), never to Full access.
  - **Project terminal.** The person's own Project terminal runs unconfined
    by default, as the person's shell does outside Octant, and a folder
    Project's terminal no longer runs at the approval-gated posture. Octant's
    sandbox applies to it only under Strict, where it runs under a checkout
    thread terminal's confinement as before (built;
    [Project terminals](workspace.md#project-and-provider-terminals)).
  - **After outside content.** Below Full access a thread that has read
    outside content is still marked, but the mark no longer makes a network
    MCP server ask again, every Computer action ask again, delegation ask
    once, or a pull-request comment or review reply ask whatever the Project's
    "Agents may comment on pull requests" switch says; the remembered grants,
    the switch and the level decide as they did before the mark. Strict keeps
    each of those asks, as today. Built for all four, each read at the call
    from the effective Strict value. The Octant Harness's own commands, edits
    and web fetches are not among them: below Full access they ask afresh on a
    marked thread, with Strict on or off (2026-12-29,
    [Untrusted content](thread-data.md#untrusted-content-taint)).
  - **Image generation.** At Full access, with several image profiles ready
    and no kept choice, the card is skipped and the image is made on a default
    profile (the one the person names in Settings, else the first ready one)
    on its default model. "Ask again" in Project Overview still brings the
    card back. Strict keeps today's card. Outside Strict below Full access no
    card shows either (maintainer decision, 2026-12-07). At every level outside
    Strict, Full access included, one order picks the profile: the Project's
    kept choice, the Settings default, a ready profile the agent names (its
    model when that profile allows it, else the default), then the first
    ready one; there is no refusal for several ready (maintainer decision,
    2026-12-08). At Full access the agent's name replaces an arbitrary first
    pick, the one change there. Reference images keep the card at every
    level. Built: Settings › Voice, images & video › Used without asking names the
    profile.
  - **Resource queue.** A launch waiting on the host's
    [local work resource limits](host-lifecycle.md#local-work-resource-limits) keeps waiting,
    cancellable and shown as waiting, instead of being refused after 30
    minutes; the operation's own deadline and the queue's 128 entries stay
    (built).
  - **Browser page scripts in folder threads.** Below Full access a folder thread outside
    Strict runs a page script with no card (maintainer decision, 2026-12-07); where its Strict
    cannot be read it gets a checkout thread's one-use, exact-source script permission
    under the same rules
    ([Browser for agents: Bounded page scripts](browser-agent-tool.md#bounded-page-scripts));
    built: both tools ask through one shared function
    (`browserPageScriptPermission.ts`), and under the thread's Strict, read at the call, a folder thread below Full access is refused as before.
  - **Local CLI at Full access.** `octant agent` takes an explicit per-run
    Full access flag the person sets on the command line: that run's thread
    starts at Full access alone, journaled with the flag, never saving Full
    access on the Project. A tool call another agent makes through
    `octant agent mcp` still cannot choose it, outside an agent grant the
    person set to Full access. Built as `octant agent --full-access`
    ([Native harness: scripted callers](native-harness.md#native-harness)). Strict refuses
    the flag with a sentence naming Strict (built: a new checkout thread and a
    folder thread's level change read Strict as the thread would resolve it,
    its own choice, else its Project's default, else Settings, before
    anything is journaled).
  - **Home folder as an extra folder.** A Project's extra folder may be the
    home folder, behind a warning naming what it opens; the credential
    folders inside it (`.ssh`, `.aws`, `.gnupg`, `Library/Keychains` and the
    rest) stay protected, a folder above home and the system folders stay
    refused ([Projects with several folders](workspace.md#projects-with-several-folders));
    built: the host answers the home folder with its warning and a fresh
    single-use receipt, and a confirmed resend adds it. Under the Project's
    Strict, read as the folder is added, the host refuses the home folder
    without the warning, confirmed or not (built).
  - **Stalled-turn limit.** At Full access the stalled-turn limit defaults
    to Off; below Full access it stays 30 minutes, and the person may set
    either. Outside Strict, reaching the stalled-turn limit never stops the
    turn: it journals `turn-stall-noticed` (`thread.text.turn-stall-noticed@1`,
    `thread.folder.turn-stall-noticed@1`, or a checkout thread's `turn-stall-noticed` operation
    event) and shows one quiet line in the thread with a **Stop** button
    ([Thread view: Loop and stall notices](thread-view.md#loop-and-stall-notices)).
    Strict keeps 30 minutes at every level and stops the turn as before
    (built: Settings › Orchestration › Stalled turns › Stalled-turn limit at Full access,
    `fullAccessStalledTurnLimitMinutes`, Off by default; a Full access turn
    under Strict, and every turn below Full access, takes the stalled-turn
    limit, noticing outside Strict and stopping only under Strict).
  - **Loop detection.** Six consecutive identical tool calls in one turn —
    same tool name and same canonical sorted-key JSON input, with no other
    tool call in between — on providers whose runtime events carry tool inputs
    ([Provider runtimes: Loop detection and provider tool inputs](runtime-claude.md#loop-detection-and-provider-tool-inputs))
    are handled without stopping outside Strict: at every level outside Strict,
    Octant journals `turn-loop-noticed` (`thread.text.turn-loop-noticed@1`,
    `thread.folder.turn-loop-noticed@1`, or a checkout thread's `turn-loop-noticed`) with the tool
    name and count and shows one quiet line in the thread with a **Stop**
    button; under Strict, Octant stops the turn, journals `turn-loop-stopped`,
    and leaves the thread ready to accept a new message straight away. On
    Octant's own tools, the 3rd identical consecutive call still runs and adds
    one informational sentence to its real result noting the repetition (never
    a refusal, no setting). Built.
  - **Opt-in extras.** A per-person list of provider tools to block, and in
    Strict a notice saying what Strict withheld. Built: Settings ›
    Permissions › Blocked tools holds the list, empty by default, per
    provider (Claude Code, Codex, OpenCode, Pi, Oh My Pi and Octant Harness: the providers with a way to
    keep a named tool from their runtime) and per tool, by the runtime's own
    name or `server__tool` for a tool of the provider's own MCP server. Each
    change is journaled (`blocked-tools.tool-set@1`) and is the person's act
    at a window or on a device the host's own person paired; an agent grant
    or an unproved device is refused. The host hands the list to every
    session start and resume of that provider (`blockedTools` on
    `ProviderSessionStart`), read at that launch, at every level and with or
    without Strict. Claude Code gets it as `disallowedTools` and its gate
    refuses a call to one, and a runtime that still lists one is refused as
    widened; OpenCode denies each one last, after every allow, in its
    session rules and its 2.x process configuration; Codex switches off its
    shell, image view or web search, or names the tool in that MCP server's
    `disabled_tools`; Pi leaves it out of its tool list and its approval
    bridge refuses it before any other rule. Oh My Pi omits blocked native and host tools and verifies the live list.
    Octant Harness has one list for all its endpoints, and leaves the tool out of each request and
    refuses it ([Tools the person blocks](native-harness.md#tools-the-person-blocks)). Codex has no switch for its
    other built-ins, so Settings refuses those names and a launch that
    carries one fails rather than run it. Each Strict launch journals what
    Strict kept for it (`strictKept` on a checkout turn's
    `provider-session-ready` and on a folder turn's update), computed from the
    launch's Strict value, runtime family and whether it ran in Octant's
    sandbox, and the thread shows it as a note ([Thread view: Strict
    notice](thread-view.md#strict-notice)).

    The same record holds the **MCP servers of Claude Code's and Codex's own**
    that the person turned off for Octant (`blocked-tools.server-set@1`,
    `serversOff` beside `tools`), under the same authority, and the host hands
    their names to every session start and resume (`ownServersOff`). Claude Code
    gets them as `deniedMcpServers` in the settings of that launch, which it
    merges with the person's own list, so the server never starts; a runtime
    that still reports one is refused as widened, and the gate refuses a call to
    one. Codex gets `enabled = false` for the server in that thread's own
    configuration, only where its configuration names the server. Neither
    program's files are written, and the server keeps working outside Octant. A
    change reaches a thread the next time the program starts in it. The
    name of Octant's own tools (`octant`) is refused. The switch is on
    [Settings › MCP servers](connectors.md#mcp-servers-page).

  Kept as product rules, since no provider feature depends on them: Plan is
  read-only, a text thread has no folder or shell (it is an extra mode, not a limit
  on folder or checkout threads), folders outside the Project ask below Full access as in
  the providers, secrets are never recorded (a Codex question asking for one
  is shown outside Strict, masked, in a thread or a
  subagent of one, with its answer kept out of the record, maintainer
  decisions, 2026-11-21; Strict refuses it),
  an account with Run as itself off keeps its own web tools
  off, and a provider signs in as the account chosen for it in Octant, never
  with a key the host's environment happens to hold for it.

  Rationale: people choose Octant for what it adds beside the provider, not
  to lose what the provider already does. Protection stays available to
  anyone who turns Strict on, and the server keeps answering and
  journaling every ask either way.

  **Octant's own limits become settings** (maintainer decision, 2026-11-16;
  built: each limit below but the routine window is a host setting on
  Settings › Limits or beside what it bounds (coordinators and waits on Agents &
  coordinators, picked elements and recordings on Browser), journaled with the
  host's other settings, changed
  at a local window or a device the host's own person paired, and read by the
  server where it applies; the routine window is set per routine and
  journaled with it). Under the
  [unattended-work rule](#guardrail-levels-and-strict) a fixed constant needs a
  reason beside it; these have none that protects a hard line, so each
  becomes a setting with today's value as its default, and each owner keeps
  today's text with a pointer here:
  - **Agent wake-ups.** A recurring wake-up may fire as often as every
    minute, as cron does, instead of every 5 minutes; the cap of 8 waiting a
    thread and what happens to a missed run (run once on return by default;
    with the setting off, journaled as missed and run only by the person's
    **Run now**) become settings ([Scheduled wake-ups](routines.md#wake-ups-a-threads-agent-schedules)).
  - **Message wakes.** The wake bounds a thread outside a coordinator takes
    (one wake turn at a time, 30 an hour, a hop count of ten) become settings
    for every thread, as they already are per coordinator.
  - **Coordinators.** How many coordinators a checkout Project may hold becomes a
    setting, default 4, and outside Strict a coordinator's own file, shell
    and Git actions follow its thread's level
    ([Coordinator threads](coordinator-threads.md)). The one place
    that decides a coordinator turn's posture, `coordinatorTurnPosture` in
    `@octant/domain`, keeps Plan's gate at every level under the thread's
    Strict, read as each turn starts (built).
  - **Pull requests.** A pull-request watch's end after ten started wakes or
    three days, and Auto-fix's three attempts per failure.
  - **Agent messages and children.** A turn's three thread messages
    (`octant_ask_thread`), eight sibling-thread reads, and four sibling-thread
    waits apply under Strict only (no limit outside Strict; under Strict they
    are host settings with defaults 3, 8, and 4; maintainer decision,
    2026-11-19; built), and a child run's `wait` limit and a sibling-thread
    `wait` limit (each 120 seconds by default, up to an hour).
  - **Browser.** A wait's 10 minutes applies under Strict only (no limit
    outside Strict; under Strict it is a host setting with default 10 minutes,
    up to an hour, and the host refuses a wait past the setting; a Claude Code
    thread still ends one tool call at eleven minutes; maintainer decision,
    2026-11-19; built).
  - **Element picker.** How many objects a pick lists to name a component
    (32, up to 1,024) and how deep it follows them from the node (8, up to 64) are host settings with those defaults; past either, the pick adds the
    element without its component
    ([Picking an element](browser-captures.md#picking-an-element);
    maintainer decision, 2026-12-07; built).
  - **Harness asks.** The native harness's 32 waiting approvals and 32
    waiting questions across the host apply under Strict only; outside
    Strict an ask waits until answered or its turn stops (maintainer
    decision, 2026-11-26; built; [Native harness](native-harness.md#native-harness)).
  - **Octant Shield, follow-ups and shown commands** (maintainer decision,
    2026-11-21; built). Shield's brakes (3 denials in a row, 20 in a thread),
    how late a follow-up may still run (24 hours, up to 720) and how long a
    shown provider command may still be run (ten minutes, up to a day) are
    host settings with those defaults. Removed instead of made settings: the
    host-wide cap of 32 waiting MCP tool approvals, and the 24-hour deadline
    on a newly queued thread message; neither protected anything a person
    would tune, and each refused or lost real work.
  - **Routines.** A file routine's 64-run activity window can be cleared or
    raised, and a setting, on by default (maintainer decision, 2026-11-25),
    **Start agent-created automations active at Full access** starts a routine
    an agent suggests at Full access enabled; off, it starts paused. The window is raised (up to 1,024 runs)
    or cleared on the routine's detail and journaled with the routine, so
    replay rebuilds the same overflow.

  Rationale: a limit the person cannot change stops the workflow it was
  meant to bound; the journal, spend ceilings and the person's Stop still
  bound what an agent does.

  **Paired devices act as the person** (maintainer decision, 2026-11-16;
  partly built). "An authenticated paired device is the person" (the
  [Full access rule](#guardrail-levels-and-strict)) is to be built for each place
  that still refuses a device the host's own person paired, stopping computer
  use first. Built: stopping computer use, which such a device does for every
  session on the host
  ([Computer use plugin](computer-use.md#computer-use-plugin)); the Project switches for
  agents writing Project memory, pushing to the default branch, commenting
  on pull requests, Project own toolchain, and Project image generation; a
  thread's wake-ups ([wake-ups](routines.md#wake-ups-a-threads-agent-schedules)); Safe networks and
  Network limits; local work resource limits; growing an MCP grant by
  answering any prompt whose thread still stands in its Project; a Project
  terminal, which such a device opens and picks up as a window does and
  which ends when the device that opened it is revoked, not when it goes
  quiet ([Project terminals](workspace.md#project-and-provider-terminals)); a Private Project
  browser page; saving a checkout file from a paired
  browser's Files, and a file a checkout thread's reply cites from outside the
  thread's folder, opened read-only in Files and refused by the person's
  protected-files list (maintainer request, 2026-11-30);
  making and changing agent grants,
  over the forwarded `/api/agent-grants/commands` route and the paired
  browser's Agent access settings; approving or declining a coordinator's
  proposed worker from the paired browser and phone, as the coordinator asked
  for it; Canvas HTML import, whose request names its Project in its workspace
  scope; Full access and extension install; and server policy parity across
  Settings › Computers & devices › Your servers (including displaying an `octant-key`
  public key, journaled as that device), Settings › Worktrees, and Data & storage › Xcode
  cleanup, local leftover server confirmation and stop, billed desktop spend
  cap, recipe machine listing, and disposable desktop preview grants, routine
  notification settings, Canvas Allow network, answers,
  boards, comments, design-system switches, refresh/action/share/export/public-link
  controls, and unconfirmed export notice dismissal, Artifact library/tags/Claude
  page copy/mirror/synced routes, thread export with captures and tool-call
  records, Preview text editing, Browser task-profile, profile list/account-create/clear,
  extensions, saved flows, captures/steps, download-save, take-over/hand-back,
  and signed-in page snapshots, Provider OAuth/Cloud IAM/tooling/integration
  authentication routes, checkout and folder live tasks and native session adoption,
  Project memory proposals, and replica store settings and membership
  (maintainer decision, 2026-11-19), and a site login permission and fill on
  the Browser page the device holds (`/api/browser/credential-use`;
  maintainer decision, 2026-12-01). Each is journaled with the device as the
  actor. Native-only hardware acts stay local-window-only (`/api/desktop/*`,
  `/api/secret-stores/*`, Keychain browser cookie import,
  Finder/external-editor Preview handoff,
  native file-picker receipts, and desktop Browser
  pane mouse input). The paired browser offers the Project terminal and
  Private page under **Project tools** in folder and checkout threads, with the Project's running terminals to pick up, and
  both Create artifact and **Import HTML…** in a text thread's Artifact
  tools; paired web/phone UI screens for the remaining newly admitted surfaces
  are UI follow-ups. The phone offers the same three from a thread's Views and
  panes (the terminal as plain lines of output and a line to run), and answers
  every folder request a window can: the Plan block, a provider's tool
  approval, its questions and questionnaires, each with the version read and
  a tool or plan approval behind the phone's own confirmation. Built too:
  finishing a connector sign-in from a paired browser or phone, by device
  authorization where the issuer offers it and otherwise a one-time relay
  bound to the device that began it
  ([Finishing a connector sign-in from a paired device](connectors.md#connectors-and-user-added-mcp-servers));
  the Browser's dedicated streaming lease and UI for Take over, Hand back,
  `sign-in`, profile pages and saved flows
  ([A paired device holds the page](browser-agent-tool.md#a-paired-device-holds-the-page),
  [what a device sees of a signed-in page](browser-profiles.md#what-a-paired-device-sees-of-a-signed-in-page));
  and provider cloud sessions and server Projects beyond reading, whose
  records carry a versioned device principal
  ([Paired devices and cloud jobs](provider-runtimes.md#provider-cloud-jobs),
  [Server Projects: Paired devices](server-projects.md#paired-devices)).
  Each is covered under
  [Remote client authority](remote-client-authority.md#remote-client-authority-and-pairing).
  An unproved device is unchanged.

  **Provider reach Octant no longer narrows** (maintainer decision,
  2026-11-16; partly built: Ollama off loopback, Bedrock's AWS profile and
  access keys, and provider release ranges are built, as each item says):
  - **Ollama off loopback.** An Ollama address on the local network or a
    hosted Ollama is allowed, and plain HTTP to a private-network address is
    allowed with a warning; a public address still needs HTTPS
    ([Native harness](native-harness.md#native-harness)).
  - **Bedrock request signing.** The designed "Use my AWS profile" is built,
    and long-lived access keys are allowed with a warning (built, a profile
    that assumes a role included)
    ([Providers and model endpoints: Amazon Bedrock](model-endpoints.md#organization-sign-in-amazon-bedrock)).
  - **Unreviewed releases.** A provider's compatibility is a range that
    refuses only known-broken releases (maintainer decision, 2026-11-21,
    replacing the 2026-11-16 Full access rule; built). A release at or
    above the earliest one a feature was reviewed on keeps that feature at
    every level, unverified when it is not a reviewed release, and the
    runtime card names what it keeps that way; an older release does not.
    This covers an ACP profile's usage, forms, compaction, file review, warm
    reuse and unadvertised HTTP tools, and Pi's Octant tools and warm reuse
    from 0.85.1 on. Kimi Code's reviewed command inventory no longer
    refuses a release: any command its session lists runs at every level. A
    profile's `brokenVersions` (empty today) refuses a launch on a listed
    release by name, and nothing else refuses a release at or above its
    floor. OpenCode's Octant tools were already offered at Full access on any
    release that accepts them (`mixed`); its isolation attestation is a
    launch-confinement proof and keeps its exact releases
    ([Provider runtimes: Probe before a profile ships](runtime-acp.md#probe-before-a-profile-ships)).
  - **Linux parity.** Octant's tools reach OpenCode and ACP agents on Linux
    as on macOS (built: the launch reaches the tool bridge on the shared host
    network, or through the egress forwarder's loopback relay for the
    bridge's port alone when Network limits proxy it;
    [Provider runtimes](provider-runtimes.md)).

  **Plan and text tool parity** (maintainer decision, 2026-11-16; partly
  built). Plan and text threads keep their rules (Plan writes nothing, a text thread has no
  folder), and inside those rules a provider keeps what it offers on its own:
  - **Read-only MCP servers in Plan** (built for Claude Code, Codex and
    OpenCode). A server's own `readOnlyHint` is the server's claim and is
    never trusted. The person may mark one of a provider's own MCP servers
    "Read-only — allowed with Plan access", per server and per host, from Settings › Claude and Codex (the page lists each account's
    servers with the switch, and any of the three providers' servers can be
    marked by name), at a window on this computer or on a device the person
    paired; any other caller is refused (`/api/mcp-plan-read-only`). Each
    mark and unmark is journaled with who made it
    (`mcp-plan-read-only.server-set@1`). A Plan session starts the marked
    servers and no other, and only where the account loads its own setup at
    all (`planReadOnlyToolServers`): Claude Code reads them from its home
    settings under a flag `allowedMcpServers` list that also names Octant's
    own server and keeps claude.ai connectors off, and its gate puts each
    marked call to the person and refuses any other server's; Codex switches
    every unmarked server in its effective config off by name; OpenCode
    starts only the marked servers and asks about their tools, and in Plan
    the person may answer exactly those calls, once each. A hosted (HTTP)
    server works in Plan; one that runs on this computer may not start where
    Plan's sandbox starts no program (OpenCode on macOS), which the Settings
    page says. Using a tool's `readOnlyHint` to pre-suggest the mark is retired
    (maintainer decision, 2026-12-11): Octant never connects to a provider's
    own servers to read annotations, and servers Octant connects to (installed
    MCP extensions and connectors) carry no mark because in Plan each of their
    calls is put to the person.
  - **Provider memory, read-only** (built for Claude Code and Codex). Claude
    Code loads its memory in Plan and text threads with the account's memory setting
    on: the account's `CLAUDE.md` (in text threads the only instruction file, since
    a text thread has no Project) and its auto-memory under
    `projects/<folder>/memory/`. Plan holds no write tool and its sandbox
    binds the account folder read-only; Claude Code's own permission check
    allows a Markdown write into its memory folder without asking, so in text threads
    and Plan Octant's gate refuses every file write into the account's
    `CLAUDE.md` or a memory folder, links resolved, before any level's allow,
    with a sentence saying memory is read-only there. A shell command in text threads
    stays held by Claude's own command sandbox. Outside Strict Codex keeps its
    memory in Plan and text threads on the account's memory setting, as in Codex itself
    (maintainer decision, 2026-11-21); under Strict it keeps it off there at
    every setting, because Codex writes memories by itself after a turn into
    `~/.codex/memories`, outside any tool call Octant's gate could refuse.
    OpenCode, Mistral Vibe and the other providers keep no
    memory behind a switch Octant sets, so nothing changes for them.
  - **Linux Plan and text confinement admits processes** (built). A Linux text thread or
    Plan launch that needs to start processes runs in the same Bubblewrap
    capsule with the process-denying seccomp filter left off: every bound
    folder read-only, a private writable temp and the runtime's own state
    folders the only writable roots, the launch's existing network rule, all
    capabilities dropped, and Bubblewrap's no-new-privileges. Every other
    rule of the capsule stays, and a capsule that cannot be built is refused
    as today; a launch that needs no process (Pi, ACP agents)
    keeps the filter. OpenCode therefore runs text threads and Plan on Linux,
    with its permission rules still denying its shell and delegation and the
    always-failing `git` stand-in first on its `PATH`, as on macOS, so a
    repository's own Git configuration never runs there. Claude Code's Bash
    in Plan runs on Linux under macOS's rules. On macOS the profile keeps the
    command from the runtime's network, its account state and writes into its
    transcript, judged by the program asking; one Bubblewrap capsule cannot
    tell the shell from the runtime, so on Linux the runtime's capsule (which
    then starts processes, `startsNestedCapsules`) runs each command through
    `CLAUDE_CODE_SHELL_PREFIX` in a capsule nested inside it: the system and
    Project folders and the thread's attachments folder read-only, no network
    namespace but loopback, no home folder and so no account folder or
    sign-in file (`.credentials.json`), an environment cleared of everything
    but a fixed list (no API key, no proxy), the launch's private temp the
    only writable folder, all capabilities dropped and no new privileges.
    The prefix program sits in a folder of its own that the runtime's capsule
    binds read-only. A host that cannot nest a capsule (Octant run as root,
    nested user namespaces off) offers Plan no Bash tool, and a capsule that
    fails to build fails its command; nothing runs in the runtime's capsule
    instead.
  - **Files of any kind as attachments** (built in every thread). A person may
    attach any file in every thread, from the web composers and a paired
    phone, under the existing size and count limits.
    - **Folder and checkout threads.** Octant keeps the file in an Octant-owned
      attachments folder per thread under the host's data directory
      (`code-threads/<thread>`, `work-threads/<thread>`), never inside the
      Project, journaled like an image attachment, and grants the session
      read access to that one folder at every level, Plan included,
      read-only: Claude Code's command sandbox, its Plan confinement and the
      Linux Plan shell capsule bind it read-only and its gate reads it
      unasked and refuses every file write into it; Codex's, OpenCode's,
      Pi's and every ACP agent's launch confinement bind it read-only and
      OpenCode's rules allow reading it and deny edits there. At Full access
      nothing is sandboxed, so only the gate's refusal of file tools holds
      there. An image goes to a model that reads images as before; a provider
      that takes the file natively gets it natively (a PDF to OpenCode where
      its model reads documents; a document to an ACP agent that advertised
      embedded context, as an embedded `resource` block); any other file is
      named in the message by a path in that folder, a second name for the
      verified file under its own name, and the agent reads it with its own
      tools. The folder is made before the runtime launches, so a runtime
      started for a turn with no file, which a later turn may reuse, already
      binds it.
    - **Server Projects.** A folder or checkout thread in a server Project works
      with the server's own file tools, so a file it would name by path is
      first copied over the Project's own SSH connection into the thread's
      attachments folder on the server,
      `<home>/.octant/thread-attachments/<thread>/<attachment>/<name>`,
      outside every Project folder, made read-only there, and checked by its
      SHA-256 against the journaled digest; the turn names that path. The
      thread's server file tools read that one folder and write nowhere in
      it, and another thread's tools do not read it, even through a Project
      folder that holds the login's home. The copy is made before the turn's
      start is journaled, and a copy that fails refuses the turn before it is
      accepted, with a sentence saying so; images and natively taken files go
      as before. Deleting or purging the thread, or marking it Leave no trace,
      removes `~/.octant/thread-attachments/<thread>/` over the Project's SSH
      connection with safe-path guards; an unreachable server never holds up
      local deletion, instead journaling a pending removal that retries and
      settles on the next regular SSH connection to that server, and removing a
      whole server Project while its server is unreachable succeeds with a
      notice naming the remote attachment folder left behind
      ([Server Projects](server-projects.md#threads)).
    - **Text threads.** A text thread has no folder, so no file is named by a path. A file the
      provider and model take natively goes natively; an image goes to a
      model that reads images or to Sees images as before; any other file
      Octant recognizes as a Word, PowerPoint or Excel file or a PDF goes in
      as the text Octant's own read takes out of it, under the read's limits
      (a PDF whose bytes happen to be UTF-8 is still read out, never sent as
      its raw syntax); any other file whose bytes are UTF-8 text, whatever its
      type, goes in the turn as its text, fenced and marked as the file's
      content rather than the person's words. The
      attached text a turn carries is bounded (400,000 characters), and a turn
      over it is refused rather than cut short. Any other file (an archive,
      a binary) is refused before the turn is accepted, naming a folder or checkout
      thread as where it can go, and the composer refuses it when it is
      chosen. The file stays on the turn for the record; its text reaches
      later turns both where the provider keeps its own session and when
      Octant rebuilds the conversation history itself. On a host-built history
      rebuild, Octant reads finalized non-image attachments owned by the thread
      back through its confined, digest-verified attachment store, extracts
      document or UTF-8 text under the same rules, and frames each file ahead
      of its turn's message while keeping the journaled context manifest label
      limited to the person's message. Attached text across the rebuilt history
      and the current turn shares the 400,000-character limit, prioritizing
      newer turns first, truncating cleanly on a UTF-16 boundary with an honest
      limit notice when the budget runs out, and skipping older files once
      exhausted. Missing, purged, tampered, binary, or unreadable attachments
      are skipped without blocking later turns; already-compacted turns and
      attachments delivered natively or explicitly excluded by a `text-only`
      continuation receipt are not re-inlined. Requested compaction receives
      the same bounded, policy-filtered attachment text when generating its
      summary so summarized turns retain their attached file content.
      Rationale: a read-only tool scoped to the one attachment was the other
      design. It changes the session's tool catalog on the turn a file
      arrives, which a resumed native session refuses, it needs app-managed
      tools that many text providers lack, and for a binary it would hand the
      model bytes it cannot use without the shell text withholds; text and
      document extraction cover what a model can read, and the rest belongs
      where the agent has a folder.
      The composers accept any file by choosing or dropping it and show it as
      an attachment chip; a paired device's upload of any `type/subtype` is
      admitted on every binding's route. A text thread serves an attachment back as its own
      type only for the types a model takes natively, and as bytes otherwise.
      Each binding also answers a smaller picture of an image attachment, made
      from its pixels without its metadata and behind the attachment's own
      read, which is what a phone's transcript draws; the phone never fetches
      the original for it
      ([capture rules](mobile-maturity.md#capture-rules)).

  Rationale: Plan's and a text thread's limits are what the person relies on, not
  the absence of a tool; each of these keeps the limit at the boundary that
  enforces it (the sandbox, the gate, or the person's own mark) instead of
  withholding the tool.

  Option names were read from the installed Agent SDK (0.3.211
  `PermissionMode`) and the Codex app-server schema (codex-cli 0.164.0
  `SandboxMode`, `AskForApproval`, `ApprovalsReviewer`). Auto is offered
  only where the provider reports `harnessAutoReview: "supported"`; elsewhere
  the picker lists it disabled with the reason and a thread set to Auto runs
  as Ask first, because Octant never emulates a reviewer. Both prompting
  postures delegate to the reviewer when `autoApprove` is set (maintainer
  decision, 2026-10-31, ending the earlier approval-gated-only exception for
  Codex): Codex's reviewer is thread-wide, so on auto-accept-edits it also
  answers, and may deny, an in-root patch edit the posture would waive.
  Delegation is clamped off by taint and by capability (`harnessAutoReviewEffective`).
  Full access means what it means in the providers' own apps: no sandbox and
  no prompts (maintainer decision, 2026-10-31, which folded the earlier
  sandboxed no-prompt level and the separate switch into it). OpenCode, Pi
  and the Octant harness launch outside Octant's OS sandbox with the network
  open, and Octant answers every approval allow; an ACP agent also launches
  unconfined with no sandbox denials, because Full access means what it means
  in the provider's own app; Octant's own file tools read protected paths
  there and still refuse provider sign-ins. No call asks at Full access in checkout threads, irreversible actions and
  publish-to-target included (`resolveToolCall`): the agent pushes, merges or
  publishes because the person asked in the thread, and the journal records
  the call. Outside content is recorded only: the thread keeps its taint for
  the tool row tag, the thread card mark, the journal and export, and it
  never prompts or blocks, the tainted web-search refusal included, in folder threads
  as in checkout threads. A journal that
  carries the retired `sandboxOff` thread stamp or `fullAccessSandboxOff`
  Settings switch decodes and drops it, so both old forms of Full access
  replay as Full access. The first time this machine (its Settings default
  or first run) or a Project (its default or one of its threads) picks Full
  access, the window shows one warning: agents can change any file and run
  any command without asking, with no sandbox, so they can read the whole
  home folder, including SSH and cloud keys. A device the host's own person paired that picks Full access first shows the same warning (maintainer decision, 2026-11-12; built in the paired browser's shell, and once per host on the phone). What
  still holds at Full access is privacy and the record, not prompts: no
  telemetry and the provider telemetry guards, the journal of every tool
  call and level change, secret redaction in logs, journal and exports,
  spend ceilings, remote clients never exceeding the host, an agent settling
  a thread only under the checks a person's own Settle passes, and credentials
  only through the broker.

  The default access for new threads is first run's question (Auto
  pre-selected and marked Recommended where the chosen provider has a
  reviewer, else Ask first; Full access is never pre-selected), stored as
  `CheckoutSettings.defaultExecutionPolicy` with `defaultAutoApprove`. Settings ›
  Threads › Access changes it (`checkout.settings-updated@1`); a checkout Project may
  override it (`change-code-project-permission-mode`, journaled
  `project.code-permission-mode-changed@1`, which keeps the older
  `codeAccessPersistence` in step so the Project terminal and `octant project
  access` agree); a thread's own change is journaled as
  `thread.updated@1`. A Project that remembered Full access before
  Project modes existed starts its threads in Full access, as it did. Full
  access needs no native confirmation and is always journaled on the thread:
  session-only Full access is gone, and a session grant left from before is
  revoked on the thread's next mode change. A device the host's own person
  paired raises a thread to Full access and starts one there as a local window
  does ([the Full access rule](#guardrail-levels-and-strict)), and an unproved device
  cannot; the host refuses those at the route with "Full
  access is chosen in the Octant window on this host. `octant agent` keeps
  sending Full access exactly when the Project remembers it, and
  `octant agent --access <mode>` asks for any mode on a new thread:
  `full-access` is remembered for the checkout Project through the same
  `change-code-project-access` command `octant project access` sends, so it
  works the same on a host with no desktop window; a folder thread takes the
  level through `change-work-thread-access`, Plan included. Because the
  flag saves Full access on the Project rather than only on the new thread,
  the terminal says so and prints the `octant project access <name>
  approval-gated` command that undoes it. The terminal shows no one-time
  Full access warning: typing the flag is the explicit choice the warning
  asks for in a window.
  `octant settings access <mode> [--work]` sets the global default new
  threads start at, checkout threads unless `--work`, through `update-code-settings` /
  `update-work-settings`. A folder thread
  takes the same levels, Plan included, as a default too
  (`octant settings access plan --work`): Settings › Threads sets the one a new
  thread starts at and its composer
  changes it
  ([One thread](../architecture.md#one-thread-and-its-bindings)).
  One provider-owned exception is accepted: on OpenCode 2.x, approval-gated
  honours permission grants the person saved in OpenCode itself for the same
  repository, so such an action runs without an Octant prompt. Octant's
  denies still win, and Octant never writes such a grant; the
  [OpenCode runtime specification](provider-runtimes.md#opencode-2-on-the-persons-own-configuration) states the details.
  [Octant Shield](shield.md#octant-shield-1) answers these prompts at Reviewed.
  A denial goes back to the model, and no count of denials ends a checkout turn.
  An approval answered after the thread's posture changed asks again
  (maintainer decision, 2026-11-12). Each pending approval records the
  posture it was asked under: the mode, who answers prompts (`autoApprove`),
  the Full access sandbox, how long grants last (`permissionPersistence`),
  and the coordinator gate, as `approvalPostureOf` in
  `packages/domain/src/guardrailPolicy.ts` reads them (a checkout turn's posture
  as the turn holds it, after the window's session grant and the turn's own
  narrowing; a folder thread's access level and sandbox). The server compares
  it with the thread's posture when the answer arrives, before anything is
  delivered: an allow under a different posture is refused with "This
  thread's permissions changed since this was asked, so it asks again.", the
  provider is told nothing, and the same approval stays pending, now asked
  under the current posture, so the person's next answer is judged against
  it. A denial is delivered whatever the posture became, Plan included. This
  holds for checkout provider and app-managed tool approvals
  (`answer-provider-approval`), folder requests
  (`resolve-work-request`), and native-harness approvals in every thread,
  where a child's request follows its parent thread's posture. A text thread declines
  every provider approval, so nothing there is answered. Rationale:
  an approval granted under a wider posture must not take effect after the
  person narrowed it, and an allow given under any other posture was not
  decided against the one the thread holds now. Re-presenting the same
  approval rather than minting a new one keeps one identity per provider
  call and needs no new answer route.
  A running checkout turn keeps the grant persistence it started with, as it
  keeps a narrower mode (a wider mode applies from the next message, which
  the Access control's tooltip says while such a turn runs). A persistence
  change alone therefore does not ask again: the allow is delivered for that
  one call (`scope: "once"`), so nothing is remembered beyond what either
  setting allows. Otherwise a checkout thread that keeps answers for its session,
  or a folder thread where the host's default does, names that only on an
  allow the person chose to keep (Allow for this session); every other allow
  holds for one call
  ([Provider runtimes](runtime-acp.md#the-threads-own-persistence)).
  Anyone who may answer the ask may keep it for the session, in folder threads as in
  checkout threads: a window on this computer, a device paired at Full or at Approve and
  steer, and an unproved device
  where its route admits the answer. Plan still refuses an allow. Every answer the host refuses
  names its reason in words, among them a request that no longer waits (it
  was answered, withdrawn, or its turn ended), Plan, and a provider session
  that is gone; a delivered answer is journaled as `approval-answered` on the
  turn that asked, so a re-read of the turn no longer offers it. Rationale:
  a person who switched to Full access mid-turn could never approve that
  turn's remaining asks, and each Approve failed with no reason given.
  A native-harness "always" grant follows the same rule: it records the
  posture it was granted under and answers a later ask in its class only
  while the thread still holds that posture. After a permissions change the
  class asks again (a remembered grant never answers under a posture it was
  not granted under), and an "always" given under the new posture remembers
  it afresh; returning to the original posture lets the original grant answer
  again, since that is the posture the person decided against. Rationale: a
  remembered grant is an allow answered in advance, so it must not outlive
  the posture it was given under any more than a pending answer may.

## Pending requests and turn decisions

- **The cards that ask.** Every request and ask a thread waits on (a
  provider's approval or question, a Browser ask, a sign-in, a tool approval,
  a proposal or offer, a harness lead's approval or question, a coordinator's
  workers' and the thread's children's requests) is a card in one stack above
  that thread's composer
  ([Thread view](thread-view.md#transcript),
  [DESIGN.md: Cards above the composer](../../DESIGN.md#cards-above-the-composer)).
  The stack shows one complete card at a time. Changing cards keeps drafts
  mounted and never answers a request. Each answer goes through its own
  route, which checks the window or device and the request before anything
  runs. New arrivals leave focus and the current decision alone. When the card
  the person is in settles, focus goes to the next request's head and never to
  an answer. With none left it stays where the card stood, one Tab from the
  message box.
  A tool approval starts with Deny in reading and keyboard order. Any
  further choices follow in their original order, including Remember for
  this Project, Allow for this session or Always allow. The one-call answer
  comes last when offered and names its scope even when it stands alone
  beside Deny. A session, Project, tool or server grant stays secondary
  even if there is no one-call answer. Enter never grants permission.
  Space activates the focused permission button.
  Allow once covers the one thing its card asks about and is never kept for a
  later ask, on a helper's card as on the thread's own, whatever How long
  approvals last says (maintainer decision, 2026-12-29). Three answers cover more
  than one action, and each card says so: a debug session's
  ([Debugger](debugger.md)), wider access for Codex, which lasts until the turn
  ends ([Codex](runtime-codex.md)), and OpenCode's in a folder thread where it
  runs as itself ([Provider runtimes](provider-runtimes.md#key-providers)). A
  longer answer is never the default. This is a hard line, with Strict off too:
  a card never says once and means longer. So a helper whose runtime has no
  one-call allow is refused without a card where answers cover one action at a
  time, and a line in the helper's thread on the computer says why and names the
  way out, a line of its own where the ask names no call Octant saw start; the
  person lifts it with Strict off, by setting How long approvals last to Up to
  the whole session, whose info mark says it too. The host marks an
  ask its runtime can keep (`answers.session`, or for a helper's ask
  `approvalAnswers` beside the session's asks; `offered` or `only`) only where
  answers are kept for the session where the ask stands: a general thread set to
  Up to the whole session, or a folder thread or a helper outside Strict under
  that host default, whatever the parent thread keeps itself. A Simulator or emulator action outside Strict
  is the exception: Octant keeps that answer itself, whatever the thread's
  provider keeps, and the card says what it covers
  ([When a device action asks](device-workbench.md#when-a-device-action-asks)). A row that
  answers in place (Needs you, the Inbox, a board card, the sidebar's hover
  card) offers Deny and Allow once, for one call only. The same keyboard rule
  applies to these rows and to Approve one run for a command.
  On a provider runtime's tool-call ask that takes a reason, one button denies
  (maintainer decision, 2026-12-30): **Deny…** opens one field, as long as an
  ordinary message may be, and hides the approving answers; Deny is then the
  only submit, empty text is a plain denial, Enter adds a line, and Back closes
  the field and keeps nothing. The plan's **Request changes** step has the same
  two answers: Back is the way out, Request changes the quiet one that answers.
  Focus then returns to the button that opened the
  field, on the plan's card too: in a card whose answers change under the
  person, no button takes the place of the one they pressed, so a key held down
  or pressed twice answers nothing. In the window and a paired browser neither
  does the second press of a double click, on any card or in any row that
  answers in place, a proposed worker, a device that asks to pair and the
  Computer Use preview included: another answer, step or request may stand
  under the pointer by then. Next and Back in a set of questions answer
  nothing, so each press of them counts (2026-12-29). There the heading becomes
  **Deny this command** where the tool's name says it is one, and **Deny this
  request** otherwise, the whole question stands on the line under it, and the
  field is labelled **Reason for the agent (optional)** (2026-12-29). The
  phone's **Deny…** opens the same step, with Cancel in place of Back. Anyone
  who may answer the ask may give a reason. Claude Code takes it with the
  denial and the transcript shows it as a message sent into the running turn;
  every other runtime takes no reason, so the answering client sends it as its
  next message. A level change, an app-managed ask, the Octant Harness card, an
  ask answered on a child run's behalf and a row that answers in place offer no
  reason. The host marks an ask that takes one (`answers.reason`) only to a
  reader that asks for it
  ([Host protocol](host-protocol.md#request-and-response-decoding)).
  Sending a message or choosing **Send now** leaves approvals pending.
  Only an explicit denial can carry a decline reason
  ([Thread view](thread-view.md#message-queue-and-stop)).
- **What an approval names.** A provider's tool-call approval names the whole
  call it gates, once: the tool, then the command with its line breaks, the
  files it would touch, or the address it would open. The provider's own cut
  form of the call gives way to it, and so does an agent's own title that is
  only the call again, after at most the word for what its tool does. Any other
  title, such as "Delete" before a file to be edited, is the agent's own word,
  so it never stands in for the call: the call follows it, unless the title
  names its one file. The host words both from what the adapter holds, which is
  already redacted, and redacts them once more; the text is at most 2 KB and
  says when it was cut. A file in the Project reads
  as its path there and one outside as its full path, `~` for the home folder.
  Files outside the Project are listed first, and a list with no room for them
  all ends with how many more there are.
  Where a command holds the checkout's own path the text shows `…/` and the
  folder's name, never the adapter's placeholder, while Octant Shield still
  reads the path itself. A folder approval names files without their folders, says
  in how many places a name stands where that is more than one, and hides a path
  inside a command, since no path reaches a folder window; it keeps the command's
  line breaks, so a command after a comment line does not read as
  part of the comment. Control and direction marks, and marks that take no room,
  are written out everywhere in the text, an agent's own title included, so a
  command cannot look like another one; an agent's card writes them out itself
  too, for an older host. A card or row shows the start of a long call and holds the rest in a
  well. A runtime that names nothing in its call keeps its own sentence. Codex
  names the files of a change apart from its request
  ([Codex runtime](runtime-codex.md)). A helper's
  approval is worded the same way, from the folder the helper works in, on the
  card where it is answered (2026-12-29). That card shows paths in folder threads too, as it
  already shows the helper's folder; a row in a list keeps its mode's own bounds.
  Octant's harness words its own calls within the same bounds, and a command
  given something of the person's is refused when an approval cannot show all of
  it (2026-12-29).
- **What an approval is headed with.** The first line says what wants to happen
  in plain words ("Run a shell command", "Change files", "Use a connector"),
  never a tool's or a provider's own name. An agent's request takes the kind of
  act from its provider's whole name for the call, never from a part of it, since
  a connector's tool can hold any word. A name Octant does not know is headed
  "Take an action" and stays on the card, before the call (2026-12-29). The window, the phone and the
  terminal use the same words, show the same whole call, and name the agent that
  asks. In the terminal's line mode a bar stands before each further line of
  the call, so no part of it reads as the prompt. A row in a list and the record
  of a thread's answers have no heading, so the same words stand before the call
  there ("Use the terminal: y") (2026-12-29). A provider's own ask above the
  composer is headed the same way, as a question, once its well holds the call: "Run this
  command?", "Change this file?", "Search the files?", "Use the web?", "Start
  an agent?", and for a connector or a tool Octant does not know the tool's
  name, "Use create issue (tracker)?", since the well does not say it. What the
  host puts before the tool (where the call runs, "outside the sandbox") stays
  in the question, and an agent's own title is the question as it wrote it
  (2026-12-30).
- **Pending requests across threads.** `GET /api/pending-requests` returns every
  approval, question, and turn decision (next item) the calling window can
  answer, oldest waiting first,
  at most 128 with a `truncated` flag. `?threadId=` alone narrows the list to
  one thread before that cap, so an open thread reads its own requests however
  many wait elsewhere. The remote listener forwards the query and the route
  refuses any other, before the caller is authenticated. It adds no authority: each binding lists
  only what its existing answer command would admit for that window. A folder thread uses
  the folder request service's Project check (an active folder Project) and lists a
  request only on a thread the window's folder thread list holds; a checkout thread passes each
  request through the scope `answer-provider-approval` and
  `answer-provider-input` pass first (thread and checkout identity, the window's
  bound checkout Project, an available checkout, an active thread); a text thread lists a
  question on an active, listed thread filed under no Project or an active memory
  Project. While text or folder threads are turned off, they are not asked. A request in a checkout
  Project the window may browse but has not opened is listed only for the
  person's own local window, without its answers, and its `deferralKey` stands
  in `answerInThread`: the window may show and snooze it, and the host refuses
  its answer until the window opens the thread. Each item carries the
  handle its mode's existing answer command takes. The one exception is a
  workflow question: a scripted workflow waiting on the person's choice is a
  `workflow-question` row, which belongs to a run and carries no `threadId` or
  `threadTitle`, and is answered through `/api/workflows`, never through a
  mode's own answer command. Only a reader that sends `reads=workflow-questions`
  is listed one, and only the host's own person: an agent's grant never is, and
  a reader that does not ask never receives the kind, because an older client
  decodes the list strictly. A workflow question is filtered out of a
  `?threadId=` read before the cap, and a client that does not render the kind
  skips it. A client that renders workflow questions lists them in Needs you
  (Home, the Inbox and the command palette) and answers one through
  `/api/workflows` with a command id it keeps across a retry, so an answer the
  host took but whose reply was lost is answered once. A choice that asks for a
  reason is answered only from the run.
  Only requests a live turn in this host can deliver are listed: a checkout or text
  request journaled by a turn that died with the process is left out, because
  answering it settles the turn interrupted. Excluded from `requests`: Text
  approvals (text declines every provider approval), hidden Side Chats, and
  Computer Use approvals.
  **Waiting asks.** The same answer carries `asks`: every other ask a host
  service holds for the person, oldest first (maintainer decision,
  2026-11-13). These are MCP and connector tool approvals, Project memory
  proposals, routine proposals and change requests, service offers (image
  generation and save), Browser site, upload, download and script approvals
  (`/api/browser/approvals`), and the Browser sign-in card. Each list is the
  holding service's own list for the reader, so the rule on who may answer
  is the one that service already applies and listing adds none: the window
  or device whose turn raised it, and, for an MCP or Browser ask a turn
  raised under the host's own scope (a routine's run, a background resume),
  every local window that may drive the thread. An ask whose thread is not
  active, or whose mode is off, is left out. An entry names its kind, its
  id (the one its own decide route takes), mode, Project, thread and title,
  when it was asked, one line of text, and, when it fits, the detail its
  card shows (a tool's input, the words a memory entry would hold, an
  upload's files). An entry may be answered from the list (`inPlace`) only
  when its line and detail are everything the ask's card shows; no kind
  meets that today, so the host sets `inPlace` on none and every row opens
  its thread, whose card decides it. An MCP tool card names the installed
  package that owns the tool, which only the client's package list resolves,
  and two packages may expose the same server and tool names while running
  different code; a memory card names the kind of entry and that every
  later thread in the Project starts with it; a Browser card words what the
  answer authorizes (the account a profile page acts as, that uploaded
  files leave the computer, what a script may reach); a routine proposal,
  an image offer and the sign-in card take a choice or an action a row does
  not offer. A list that is given an `inPlace` entry offers its two plain
  answers through the ask's own route, once and never remembered. A Browser
  row names the site, the profile when the page
  is in one (Personal, Project, or an account profile's own name) with the
  words "signed in as you", and the asker: a site ask held for a checkout
  thread came from a program in one of its terminals, not from the thread's
  agent, and the row says so. Words
  are never cut to fit an answer: a row either holds the whole ask or sends
  the person to the card. `asks` is its own optional field rather than more
  members of `requests`, so a client built before it still decodes the list
  and shows no such rows; it is absent when nothing waits. Current clients
  opt in to the `service-offer` row and a host-run marker in the pending list;
  older clients still get `image-offer` rows. A service-offer row shows a
  short action line, not the prompt, and is visible only to the scope that
  raised it while that scope can still open the thread. The desktop Needs you
  card and Inbox show a notice when a previously observed offer in one of
  their listed modes disappears across a host restart. No offer or answer
  can be recovered from the notice. Selecting a waiting service offer in the
  desktop menu bar opens its originating local window. If it is gone, no
  other window receives the request or the authority to answer.
  The phone's Needs you shows the action line on its thread; the phone's in-thread
  card requires device confirmation before sending image generation or save.
  A memory or routine proposal and an image offer are still not raised by a
  turn the host runs with no person behind it (their owning sections refuse
  them before asking), so none waits here for such a turn.
  A native-harness question raised on a checkout turn is a checkout question
  and is listed. The lead's own native-harness session approval (a request with
  no `source`) is listed as a `lead-approval` row in any thread: the thread, its
  title, Project, the approval's summary (cut and redacted like a child's request
  text: Folder text carries no path or URL, checkout text keeps the byte bound of a
  checkout approval summary), and `lostInRestart` when the journal holds it as
  pending although no turn waits on it. Like a child's row it carries no options
  and no answer handle, so the read adds no answer route; **Review request**
  opens the thread, whose approval card decides it through the harness session
  route. It is listed while a turn is blocked on it or, after a restart, while
  the session awaits resuming, for a window that may open the thread (folder and checkout threads: bound to the parent's project, as for a subagent; text threads: an active,
  listed thread). A folder lead's own `ask-user` question is listed the same way
  as a `lead-question` row: Folder threads only (a checkout lead's question is already a
  checkout question with an answer handle, and a text lead's parks the text
  attempt and is a text question), with the thread, its title and Project,
  and the prompt as a folder thread's sanitized request text, and no options, answer
  handle, or `lostInRestart`. It is listed only while a turn in this host is
  blocked on it, for a window bound to the thread's project, never for a
  subagent's question or one a restart left behind, and an answer, a
  cancellation, or an expiry removes it. **Review request** opens the
  thread, whose question card answers it through the harness session route.
  A child agent's approval or question (`source` set) is listed as a
  `child-approval` or `child-question` row on a folder or checkout parent: it carries
  the parent thread, the child's run, role, task (at most 200 characters, with
  a folder parent's task redacted of paths and URLs as its request text is),
  provider, and model, and the request text, but no options and no answer
  handle, so the read adds no answer route. It is listed only while a waiter in
  this host can still settle it and the session view still holds the pending
  item (a restart, an expiry, a decision, or an eviction past the view's 50
  entries removes it), and only for a window bound to the parent's project,
  the same binding that lets that window open the thread. The menu bar's own
  window binds no Project, so its fleet read asks those persisted windows and
  still lists the parent once. The harness session
  route also requires the thread to be the open surface; the list does not,
  because the row is how a person finds a request on a thread they are not
  looking at. Answering still goes through that route after the row opens the
  thread. A disabled parent mode is not listed. This pending-request projection lists folder and checkout children only;
  a text thread's [Agents dock](workspace-tool-lifecycles.md#subagents) does not extend that scope. An approval a child raises covers
  that request only, unless the person chooses Allow for this session on its
  card, which only the child's own runtime keeps. The row never offers that. A checkout turn's Browser site ask
  is a checkout approval and is listed with `browserOrigin`, the site it waits to
  open, which a provider's own approval never carries. Every checkout and folder
  approval also says what it approves, `approves: "tool-call"` or
  `"level-change"` (an ask to enter or leave Plan, whose plan and target level
  the list does not carry). A client answers only a `tool-call` from a list
  and opens the thread for anything else, including an approval without the
  field; the host still checks every answer. The host sends the field only to
  a client that reads with `application/vnd.octant.approval-subjects+json`,
  because an ask is decoded strictly and a client built before the field would
  refuse the whole list; any other reader gets each approval without it. Text keeps
  each binding's own bounds and sanitization. A device the host's own person paired reads it as a local window does (maintainer decision, 2026-11-12); the remote action classifier names no action for it, so the route refuses every other device session. The route lists under the device's own scope, so every source answers what that
  device's own answer commands and ask routes would admit (an MCP prompt its
  own turn raised, never a local window's or the host's). A waiting
  subagent's row is listed to a device only when the harness session route
  would let that device answer it (the run its own turn started, under a
  parent it still owns), never by a window's Project binding, which a device
  scope does not have. Each new waiting ask is told to the paired phones through the
  existing sealed push path, as an approval-needed notification naming the
  thread under that phone's settings and nothing of the ask. The phone app
  lists every request and ask of this read in its Needs you, each row naming
  the ask's kind and the host's one line and opening its thread, whose own
  card answers it; it reads each item on its own, so a kind it cannot read is
  listed as a generic row on the thread the item names and hides no other
  row. Freshness rides the Machine change feed: a waiting ask starting or ending publishes `tool-approvals`, any harness question,
  the lead's own or a child's, asked or settled publishes `work-navigation` and
  `code-navigation` (a text lead's question is journaled on the attempt), and
  any harness approval, the
  lead's or a child's, asked or settled publishes `chat-navigation`,
  `work-navigation`, and `code-navigation`,
  a folder request's
  transitions and a text attempt's question are journaled, a checkout request's ask,
  answer, and turn end are journaled stream events, and a checkout tool ask that
  is withdrawn or abandoned — which journals nothing — publishes
  `code-navigation` itself. A subagent's or a routine run's request or state change, and a thread session's pause or resume (which holds or releases its subagents), publishes navigation topics, since each can move the work lists while its thread journals nothing.

  Where one of those, or a harness approval, belongs to a folder or checkout thread,
  only that binding's navigation topic is published, so windows following the other bindings do not re-read their lists. The binding comes from the event, or from the
  request or session start this process saw earlier; all three topics are
  published when neither names it, and always for a text thread, whose own
  topic the window's pending-request read does not follow. A decision's second
  opinion publishes `work-navigation` and `code-navigation`, since only folder and checkout threads close a turn with one. A deferred question names no mode
  and publishes all three.

- **Fleet activity.** `GET /api/fleet-activity` returns the threads that need
  the calling window's person and the threads that are running, needs you
  first, at most 64 with a `truncated` flag, each naming its mode, title,
  Project name, and `activitySource` (`journal`, `session`, or the reserved
  `screen`, which can never say needs you). It composes the pending-requests
  read, the checkout requests and decisions each local window with a persisted checkout
  binding could answer, the subagent waits each persisted local window bound to
  the parent's project could open, and each binding's own navigation run state,
  and adds no authority or state. A service offer marks its own thread as
  needs you; fleet activity contains neither the offer nor its answer.
  The read takes a local window or a device the host's own person paired.
  Only local reads include the extra waits from persisted local windows.
  A local menu bar requesting the offer-window media type with
  `x-octant-fleet-wait-kind: 1` also gets the oldest wait’s `waitKind`
  (`permission` for approvals, `input` for questions, decisions and service
  offers). Its source and time describe the same wait. The field is absent
  for working rows and older clients. An offer's window still owns its
  navigation even when the same thread has an older wait.
  The [desktop menu bar](workspace.md#desktop-menu-bar) is its reader.
- **Active work read.** `GET /api/active-work` returns this host's work that is
  not Done, at most 200 rows, waiting first, with a `truncated` flag. It adds no
  authority, state, journal event, or forge read: each binding's threads are that binding's own navigation read for the caller, and one row builder
  (`activeWorkRow`) gives each the `ThreadBoardDerivation` its board card would
  have, with the checkout, pull-request and issue facts its sidebar row already
  carries. Projects are named as stored; their GitHub repository comes from a
  Projects read at most once a minute, because that read observes every
  Project's folder and remotes, and again at once when a Project is bound to
  another folder, whose repository it never borrows from the old one. Linked pull requests and issues are identities only, because a title
  on a forge is text an outsider may have written. A coordinator is derived
  without delivery evidence; a text thread is a row only while it runs or waits;
  a subagent is a row only under a thread already listed, Working while queued, starting, running, or waiting on what the host ends by itself, as the orchestration service decides from its own holds, judging each run and reading each parent session once per read (room under the subagent limit or a free request slot, unless the parent session holds the run; siblings on their way, unless the parent session or a restart holds it); under Needs you for a pool with no eligible model, a sibling a person must retry, and any other wait, and
  its task is named only to a local window the
  AgentRun authorization admits, the same one the Agents center applies. A text
  thread's subagents are listed to such a window alone. The read takes a local
  window and any paired device the overview read admits (one the person paired
  at any level, an unproved one). An agent grant's session is refused. A host
  answers only for itself: a client merges the answers of the hosts it reaches
  ([Workspace: Active work](workspace.md#active-work)), and no host makes a row for another.
- **Turn decisions.** A folder or checkout turn that cannot continue without the
  person's choice ends its reply with one closing `octant-decision` block: an
  ask (one line, at most 110 characters) and one to four options (at most 60
  characters each), exactly one recommended. Prefer four distinct options
  when useful and fewer when the choice is narrower. Three optional fields let a card
  be answered without opening the thread: `why` (one line, at most 240
  characters, the context needed to choose), a per-option `detail` (one line,
  at most 80 characters, its consequence or tradeoff), and `urgent` (a
  boolean the agent sets only when waiting has a cost that grows soon). A
  field that is present but unusable (wrong type, empty, too long, or more
  than one line) refuses the whole block, like any other malformed part; the
  fields are absent from a block that omits them, so earlier blocks still
  read. `urgent` is the agent's own claim: it shows an "Urgent" tag and orders
  nothing, and the host never acts on it. Every folder and checkout turn on every
  provider is asked for the block by one fixed instruction beside the
  follow-up one; a text thread is not. The host reads it with the pure domain parser
  (`parseTurnDecision`) from the normalized reply alone — a checkout turn's message
  content in journal order, a folder turn's `response` — so nothing a provider
  adapter emits outside that text can raise one, and a missing, mid-reply, or
  malformed block raises nothing. The pending-requests read lists it as a third
  kind, `decision`, under the same rule as the other two and the same per-binding
  reach (checkout threads: the window's checkout thread list; folder threads: an active folder Project and
  the window's folder thread list), oldest first from the turn's end.
  By default this read follows the latest provider turn. The board and
  unattended work also continue to check whether that turn left a choice.
  Only completed replies can raise a choice. Archived, Done and snoozed
  threads stay out of the list until they return to active use.
- **Decisions across turns.** A local window or Full device paired by the
  person can request `application/vnd.octant.decisions+json` on the same
  read. It includes approval subjects and retains unanswered choices from
  earlier turns, marked `historical`. Current requests take priority at the
  cap. Each group is ordered oldest first. An agent grant never gets this
  history. The optional `threadId` narrows the same authorized set before
  applying the cap. A later turn on another topic leaves the question open.
  A new block may name the exact previous ask in `supersedes`, replacing
  the most recent matching open choice in this thread. Replaying the active
  turns rebuilds the list, including after a rewind.
  The separate `suggestions` list quotes up to three possible questions per
  completed text, folder or checkout reply. It carries the thread, source turn,
  UTF-16 offset and a short excerpt. Only the newest 128 are sent and the
  same `truncated` flag reports overflow. The host checks current visibility
  and mode access on every read. It skips hidden and Tools off Chats. The
  local parser reads assistant prose, excluding tool output and reasoning.
  Suggestions have no answer handle, model review, urgency or authority.
  They never put a thread into Waiting.
  Answering a folder or checkout decision sends a normal `start-provider-turn` or
  `start-work-thread-turn` with current composer authority. The prompt is
  the option label, optionally followed by a blank line and a note of up to
  2,000 characters. In Decisions the person can instead write a standalone
  answer of up to 2,000 characters. It requires a live check and a host that
  records resolution by the card's key. A custom answer cannot satisfy a
  pending approval or live question. For earlier choices, or a custom answer
  starting with a pasted `Regarding “` reference, the client prefixes the prompt with
  `Regarding “<ask>”` and a blank line. An exact option in the immediately
  following message or an unambiguous contextual reply also settles the
  corresponding choice on replay. This covers older clients and a lost
  confirmation for those options. Arbitrary prose never implies resolution.
  If the host accepted a custom reply but could not confirm resolution, keep
  the reply disabled and offer **Mark answered** without sending twice.
  The option never runs a host command itself.
  A person can defer a choice or suggestion using
  `POST /api/pending-requests/defer`. The same endpoint accepts the thread
  and key with an outcome of `answered`, `dismissed` or `superseded`. The
  host verifies current access and the exact open item. These outcomes
  apply only to choices and suggestions. They grant no approval, answer no
  live question and send no message. The `decision.resolved@1` payload keeps
  just the outcome and a hash identifying that card. Explicit choices are
  keyed by mode, thread and turn. Suggestions also include the quoted
  text and offset in the hash, and the attempt for text threads.
  A latest-turn decision may carry a **second opinion**, advisory only: when the person has
  chosen a model under Automatic model calls, the host asks it once per
  decision (by that same key) which option it backs, and the item gains an
  optional `review` (`pending`, `reviewed` with the model, option and one-line
  reason, `withheld`, `failed`, `not-allowed`) and `askedBy` (the provider
  account and model the asking turn ran on, read from the turn's own start
  record, absent when it records none) so the card can show both models; the
  review never answers a decision or changes its options. It is off until a
  model is chosen. A list read never waits on it: reviews are queued in the
  background, one at a time, at most 16 queued, 60 seconds each, and a
  decision that closed before its turn is skipped. The reviewer is a
  tool-less one-shot in a scratch folder and reads only the ask, why, options
  with their details and the recommended one, and the last 3,000 characters of
  the reply before the block, secrets removed; its fixed instructions carry
  nothing about the thread, and it must answer one JSON object naming one
  option label exactly and a reason of at most 100 characters, else the review
  is `failed`. A reply steered by outside content is `withheld`; a Project
  whose provider policy refuses the account sends nothing and is
  `not-allowed`. A decision in a thread marked Leave no trace, or in a Project
  kept out of memory, is never sent: it is treated as if the setting were off,
  nothing is journaled, and the card has no review. These outcomes are
  journaled as `decision-review.recorded@1` on one host aggregate (latest
  record per key, records over 30 days old drop on replay, and a record that
  cannot be decoded is skipped so it never blocks startup). An outcome is final
  for that decision and the chosen model, so a restart neither shows nor pays
  again; a changed choice of model ignores the old record and asks again. A
  failure to journal or to record usage after a paid call keeps the outcome in
  memory for the host's lifetime rather than asking again. An account that is
  off, not ready, at its limit or removed, and a timed-out or unreached call,
  are not journaled: the card shows no review and the decision asks again on a
  later read after a five-minute cooldown, never on another account. Each call
  that was sent is a `decision-review` usage row under the asking thread: a
  withheld reply's usage included, and a timed-out, interrupted or failed call
  as an unreported row, since it may have been billed. An account that could
  not be contacted records none. On the board an open decision files the thread under Waiting
  with `decision-pending` (after recovering and a live request's
  `awaiting-input`, before an interrupted turn). A decision holds automatic settlement. The
  person may still choose Settle or Snooze.
- **Fail-closed refusals name a recovery.** A refusal that fails closed on
  authority must name a recovery a person can perform: a user action, a
  restart, or elapsed time. A posture none of those can clear is not an
  acceptable resting state. Recovery is a deliberate act by the machine's
  owner, never a widening of the automatic admission rule, and the refusal
  says what clears it where the person is, not only in a log. "Sign in with
  the account command in Settings." is the shape.
- **Which clock an expiry runs on.** A grant or prompt that lives only in the
  server process expires on the process authority clock
  (`ProcessAuthorityClock`): wall time read once when the process starts,
  then advanced only by elapsed time since boot. A wall clock set back cannot
  extend one, and a sleep counts against it. A restart drops every such grant
  and starts a fresh epoch, so no stored clock value can block startup. On it
  today: Checkout operation approvals, window and launch sessions, managed-root
  grants, simulator input grants, computer-use approval offers (an app grant
  itself has no clock and lasts the thread), Claude's pre-tool grants,
  credential command
  requests, Browser upload and download permissions (which are not restored
  after a restart), Browser session grants and Browser credential use, and
  server preview tunnels. A deadline that
  crosses to the desktop app crosses as time remaining, restated in the
  desktop's wall time, and the desktop's own wall deadline stays its local
  check; the server never compares one clock's deadline with the other's. A grant that is stored and
  must outlive a restart cannot use a process epoch and stays on wall time,
  stated in UTC: a paired device's registration expiry, and any stored
  `expiresAt` a later process reads back. Such a grant stays revocable by the
  person at any time, which is what bounds it when the clock is wrong.
  Browser tool approvals (a site, an upload, a download, a script, a sign-in
  request), extension tool approvals, routine proposals and image generation
  offers wait until they are answered or withdrawn and expire on no clock;
  only the request time they state is read from the authority clock.
  _Why elapsed time is trusted._ On Linux `os.uptime()` reads `/proc/uptime`
  (`CLOCK_BOOTTIME`): it counts suspend and ignores clock changes. On macOS
  both libuv (`uv_uptime` in `src/unix/darwin.c`, used by Electron's Node)
  and Bun (`getSystemUptime` in `src/darwin_c.zig`, read at Bun 1.2) compute
  `time(NULL)` minus the `kern.boottime`
  sysctl. That counts sleep, since the calendar advances across sleep while
  the boot time does not, and it ignores a clock change, because XNU's
  `clock_set_calendar_microtime` (`osfmk/kern/clock.c`) shifts the boot time
  by the same delta, forward or backward, whenever the calendar is set. It
  differs from the code's assumption in two small ways: it has whole-second
  resolution, so an expiry lands up to a second late or early, and a read
  that races a clock change can see one value off by that change for one
  read, because the boot time and the calendar are two separate reads. A
  high-water mark in `ProcessAuthorityClock` would close the second; it is
  not built.

## Product feedback notes

- **Product feedback notes.** A product-feedback note is the person's comment
  on an element of the running product. It is journaled on its own aggregate
  and carried with the next admitted turn exactly once. The client sends the
  point and comment; after checking the caller can see the thread and the
  context belongs to that window, the host resolves the element and crop.
  The comment is the person's words. The page's element description is outside
  content, marks the thread, and is framed as content rather than instructions.
  Notes wait in a bounded per-thread queue. Crops live in purgeable evidence
  storage, with references in the journal, and travel only to an image-capable
  model. An unavailable crop does not discard the text note. Delivery is claimed
  durably before the turn carries it, so a failed claim sends nothing and an
  uncertain delivery is not repeated.

  The pointed-element producer is built for the headless Playwright runtime
  and for the desktop's native page, with a preview of the crop and the bounded
  DOM and style evidence before the comment is kept
  ([Pointed-at product feedback](browser-agent-tool.md#pointed-at-product-feedback)).
