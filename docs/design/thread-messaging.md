# Thread messaging and sibling reads

[Architecture](../architecture.md#one-thread-and-its-bindings) states the system boundary.

## Thread mentions

A `#thread` mention points at another thread the sender can already Open. The
host resolves a bounded, read-only title, status, and transcript window at send
time. Dragging a sidebar thread onto a composer, or choosing Attach as context
from that thread's row menu, uses this same path: the mention search, given
the thread's id, returns that thread only when this window can Open it, so
where its title would rank does not matter, and the renderer does not read the
transcript to attach the chip. A turn records the ids its message mentioned
(`threadMentionIds` on the text turn, on a folder thread's `thread.folder.turn-accepted@1` and on
a checkout thread's `conversation-turn-started`; absent when it mentioned none), so a reader
can show which thread a `#[Title]` in the message names (maintainer decision,
2026-11-25). They are presentation alone: no title, transcript or authority of
the mentioned thread is stored, a later turn never reads them as context, and a
retry or resume resolves nothing from them. A text branch's and a folder fork's
copies of the message keep them. The pull requests and issues a message links
are recorded the same way (`trackerMentions`: kind, source, id and URL, read by
the host from the person's own message text, never from a delivery it composed),
for the chip alone: recording one calls no tracker, adds no context and grants
nothing ([Thread view](thread-view.md#mentioning-a-pull-request-or-issue-in-a-prompt),
maintainer decision, 2026-11-27). In text threads, an explicit mention of a text thread also grants the source
provider the bounded `octant_ask_thread` tool for that turn: it may send one of
the user's instructions to the mentioned text thread and receive its completed
reply. Under Strict it may do so at most three times a turn, a count the
person changes in Settings › Limits; outside Strict there is no limit
(maintainer decision, 2026-11-19; built, `decideThreadDialogueAsk`). The target's own text turn, provider,
Project, and authority remain authoritative; an active target returns Waiting
rather than being interrupted or duplicated. Coordination is one hop (the
target's turn is offered no ask) and unavailable, unauthorized, or deleted
targets fail closed. Folder and checkout mentions remain read-only: a turn whose
mentions name no text thread is not offered the tool, and a folder or checkout
thread named in a call refuses. In folder and checkout threads, an `@file`
mention completes a path inside the thread's bound root; the host refuses a path
outside that root before reading it. Memory Projects have no filesystem authority,
so `@file` is absent there. In local desktop folder and checkout composers (drafts and
existing threads), dropping a native folder or local `file:` URI inserts an editable
absolute `@folder/` reference after the host validates the current Project or
checkout roots, extra folders, and pinned filesystem identity. The window names
this computer and the canonical folder. Validation reads metadata only: no
recursive listing, attachment contents, turn, grant, or working-directory change.
Remote client paths, inaccessible/deleted directories, and escaping symlinks refuse
with an explanation. A draft targeting a future managed checkout refuses until
that thread exists; it never remaps a dropped Project path into another checkout.
Names retain spaces and Unicode; duplicate canonical references are inserted once.
Draft edits and ordinary image attachments survive validation and refusal.
Unknown `@` text stays ordinary text. The same picker offers
[models, provider profiles and linked computers](thread-view.md#choosing-a-subagent-model-in-a-prompt)
for helpers alongside the available files. On desktop and web it also lists
effective MCP servers and connectors the person added (a disabled or
untrusted item is absent), plus the thread's provider's installed plugins its
runtime listed on the observation (`mentions` with `kind: "plugin"`, such as
Codex's installed plugins), and the thread's files in folder and checkout threads. Choosing
an Octant connector or server row makes a structured selection chip that the
host re-resolves at send; choosing a provider's plugin row writes the runtime's
own `@name` reference, which its driver resolves against its own listing at
send ([Provider runtimes: Codex](runtime-codex.md)). Skills are listed under
`/` and `$`, not `@`. Neither installs, trusts, enables, or elevates anything.
`/` lists the thread's own commands, Octant's artifact commands, **Skills**
(Octant's effective skills plus the thread's provider's own skills from its
account and, for a local folder or checkout thread whose launch loads Project skills
under `nativeSetup`, the thread's folder skills labelled **Project** beside
them, with duplicate entries from the active provider's own skill folder
deduplicated and zero Project or greyed rows when Project skills are off), the
thread's provider's own slash commands labelled as the provider's (omitting
artifact commands and slash-invoked skills already shown under **Skills**;
maintainer principle, 2026-11-14: a workflow that works in the provider's own
app works in Octant), and saved prompts. `$` at any word boundary opens the
**Skills** list alone when at least one skill matches (so prose such as `$50`
stays ordinary text). Choosing an Octant skill makes a structured selection
chip that the host re-resolves at send; choosing a provider's skill writes the
runtime's own reference (`$name` for Codex, `/name` for Claude Code), which its
driver resolves at send. A bare `/` shows the thread's own commands, artifacts,
skills, provider commands and saved prompts, and nothing that leads elsewhere
until the query names it
([Thread view: Composer behavior](thread-view.md#composer-behavior)).
Octant's own `/doc`, `/sheet`, `/deck`, and `/design` stand
under **Artifacts** in every composer (text, folder and checkout threads, and a first-turn
draft), and every composer reads a leading one before anything is sent.
Alone, it opens the thread's newest artifact of its kind beside the
conversation and sends nothing; the composer empties at once, as a send does,
while the host looks. When the thread's artifacts cannot be read, nothing is
sent, the draft comes back, and the composer says the artifact could not be
looked up, so a provider never receives the command on a guess. With words after it, or with no such
artifact (always, in a first-turn draft, which has no thread yet), it becomes
a plain request (`/deck launch review` becomes `Make a slide deck in a new
Canvas: launch review`), so no provider ever receives `/deck`, even one with a
command of its own by that name; the `/` list leaves such a provider command
out, since it could never run. The host holds the same rule wherever a
message arrives, through the same shared reading: a turn
it admits, and a queued message it stores or changes, so a phone, a paired
device, or an API client fares as a window does. Words after the command are
sent as the same request. A bare command where the thread holds such an
artifact is refused with the artifact's name, since only a window on the
computer opens it. The queue's reason is `artifact-command` for this
computer's windows; a paired device or an agent's grant gets
`invalid-payload`, which every phone app decodes, with the same sentence, and
a phone shows that sentence. A host that cannot read the thread's artifacts
refuses a bare command rather than guess, and a checkout turn whose words the
host cannot read is refused rather than passed on unread. A retry of a message admitted before the
thread held the artifact keeps the request it was admitted as, and the host's
own deliveries carry no typed words and pass as sent. The newest is named by the host through the
read that lists the Canvases the thread shows, under the same authority, and
the person's claim to have typed the draft carries over to the request,
which is their command and words in Octant's fixed wording
([Artifact enhancements](artifact-enhancements.md#creating-and-editing-with-agents)). A slash word no command starts with says "No commands match.
Leaving this as ordinary text." where the rows were, the palette's words for
the same state followed by what happens to the draft. A runtime reports its commands on the provider's observation
(`commands`): Claude Code's initialization list and its `commands_changed`
push, an ACP agent's `available_commands_update`, and OpenCode 2's
`GET /api/command`, read at the probe and updated whenever a session reports
a change. Folder and checkout session command updates (Claude Code, OpenCode 2, and
ACP) are recorded scoped per `(instanceId, projectRoot)` rather than overwriting
the account's global `commands`, so opening one Project never leaks its slash
commands into text threads or into another Project; opening `/` or `$` in a folder or checkout thread reads that thread's scoped mentions and commands (falling back to
the account's observed commands). Claude Code also discovers account
`<configDir>/{skills,commands}` during its probe before any turn and, when
both `nativeSetup.skills` and `nativeSetup.projectCode` are on, discovers the
trusted Project's `.claude/{skills,commands}` (non-executing, symlink-safe,
respecting `user-invocable: false`) with `invocation: "/"`. Choosing a slash
command writes `/name `
into the draft, and the message goes to the runtime as its prompt, as the
provider's own app sends it; it runs as a command when it leads the
runtime's message, which holds whenever the turn carries no other context
or Claude's prompt hook carries it. OpenCode 2 runs a listed command through
its own command route rather than as text, with the turn's context admitted
first as input that starts no run (detail in
[Provider runtimes](provider-runtimes.md)). Every binding and level
forwards them, text threads and Plan included, and every composer lists them, a text
thread's too (maintainer decision, 2026-11-16, under
[Octant adds no restrictions of its own unless Strict is on](approvals.md#approval-policies);
built): the host refuses no turn for opening with `/name`, because the runtime
was launched under the level's tool rules, which decide what the command may
then do, so a command in Plan still cannot write and one in text threads still has no
folder or shell. Kimi Code runs, in every thread, only a command its session
listed, or its readiness check listed until the session lists any
(`listedCommandsOnly`); no reviewed command inventory refuses a release. Codex lists only `/review`, which starts Codex's own review
run ([Provider runtimes: Codex](runtime-codex.md)): its
app-server (rust-v0.162.1) lists skills, which are invoked by `$name`, and no
prompts, and its other slash commands are its terminal client's own. Side Chat is a text-thread sidecar about
exactly one source thread: an ordinary text thread with no inherited folder or checkout
authority and no agent path that messages, approves, steers, or appends to the
source. A person may explicitly choose a finished reply’s **Use in source draft**
action. The host resolves that exact reply and its linked, still-openable source;
the client appends only that reply to the source’s editable unsent draft, keeping
existing text and caret, including while the source runs. It neither sends nor
queues, steers or approves anything. Other replies, attachments and tool output
are omitted visibly, and an overlong answer says it was truncated. The draft
retains a typed reference to the sidecar, turn, attempt and original answer
digest even if the person edits its text. New replies retain a bounded receipt
on their existing text attempt: versions observed at the host’s actual source
reads, context digest, read range and omissions. Independent reads are not an
atomic snapshot; older replies say their original source snapshot was not
recorded. On ordinary send, queued delivery, retry and resume, the host checks
the exact reference and receipt again, refuses missing/purged/unauthorized or
wrong-destination references, and records inherited outside-content provenance
before the provider reads. Choosing a reply grants no execution authority.
A device that acts as the host's person opens a Side Chat and uses a reply in
its own source draft the same way, through a route that takes only those two
commands (maintainer request, 2026-12-26;
[Remote client authority](remote-client-authority.md#goals-and-side-chat-from-a-device)).
Each turn the host re-resolves the source on the sender's window and
frames it as the conversation's subject: the newest 40 messages within 32,000
characters, with truncation stated, plus a current-state section capped at
8,000 characters. For checkout threads that section names the branch, clean or dirty with
line totals, up to 50 uncommitted paths from Git (status joined with numstat
against HEAD, untracked files included), up to 50 paths the thread's turns
changed, and the Git binding; for folder threads, the Project folder and working folder; for every thread, the
newest five subagent results. Each state part that cannot be read says so on
its own; an unreadable transcript refuses the turn. The source block is a
required context entry, so the planner blocks with its usual remedies rather
than silently dropping the thread the Side Chat is about. On a provider that
keeps its own conversation, a byte-identical snapshot whose previous delivery
completed is replaced by a one-line "unchanged" notice, and the full snapshot
is resent at least every fifth turn. A Side Chat about a folder or checkout thread
also gets read-only list, search (checkout threads only), and read tools over the
source's files as app-managed tools; see
[security and authority](../architecture.md#security-and-authority).

## Agent-to-agent messaging and sibling reads

Agent-to-agent messaging is a separate, host-delivered channel beside mention
excerpts and that text one-hop ask. A checkout turn reaches it through the `send`,
`acknowledge`, and `receipts` operations of `octant_threads`, the tool it also
sees its sibling threads with (below). Its threats are recorded in
[security/agent-to-agent-messaging-threat-model.md](../security/agent-to-agent-messaging-threat-model.md),
approved by the maintainer on 2026-10-12. This section is the effective rule.

- **Who may message whom.** A thread may message only another active thread of
  its own Project. A coordinator and its worker may also message each other
  across Projects while the scope a person recorded joins them and both Projects
  allow it ([Projects and folders](coordinator-threads.md#projects-and-folders)).
  Any other id (unknown, another Project or binding, a child run, itself) refuses `unauthorized` in the same words, so a refusal never
  confirms a thread exists. Checkout and folder turns are offered the messaging
  operations and a Project has one binding, so this means checkout thread to checkout thread or folder thread to
  folder thread inside one Project (maintainer request, 2026-11-12, for folder threads). Text
  threads neither send nor receive. A helper of a folder or checkout turn sends as its
  parent thread, and no child run receives a message of its own. A recipient is named by the same
  `<thread id>@<project id>` reference `list` returns; one whose Project part
  is not the sender's current Project refuses `unauthorized` in the same
  words, even when its thread part names a thread the sender could reach, and
  is journaled as `agent.message-refused@1` like any refusal that names a
  recipient. The tool judges the raw recipient list before the delivery
  service sees it: more than four entries, any malformed reference, or any
  reference of another Project refuses the whole send, and nothing is sent to
  the rest.
- **Sending.** The messaging operations are left out of the enum of a turn in
  Plan and of a profile whose non-empty tool allowlist does not name
  `octant_threads.send`, and a call made anyway, or after the thread dropped to
  Plan mid-turn, is refused before anything is stored. A refusal made
  there, for a call that names a recipient, is journaled as
  `agent.message-refused@1` without a body. An admitted
  send journals `agent.message-sent@1` on the `agent-message` aggregate, one
  message per recipient, and keeps the body in the host's store under an
  opaque reference; bodies never enter the journal. The sender is told `sent`
  and nothing more: sending grants no authority and returns no reply, and it
  starts a turn only as the bounded wake below. Bounds are four recipients per send, a 64 KiB body, and eight
  messages per sender that no turn has carried yet; a waiting message whose
  recipient closed or left the Project is refused at the sender's next send,
  so it stops holding a slot.
- **Across a person's computers.** An agent's thread reads, inspects
  `capabilities` (`POST /api/computers/threads/capabilities`), starts,
  messages, steers and stops folder and checkout threads on a directly linked
  computer with the same `octant_threads` actions (resolving `providerInstanceId`
  by UUID or unique case-insensitive profile `displayName` and validating
  per-model `options` and `reasoning` on `launch` and `configure`). Both computers must
  approve the direction. The destination enforces its own Projects and
  the lower of the caller's level and the grant. Below Full access the
  caller may act only on threads its agents started there. A computer that does not
  answer returns `unreachable` at once and nothing waits. A coordinator
  [starting a linked worker](coordinator-threads.md#workers-on-linked-computers)
  uses these same actions and needs permission to read replies. The rules are in
  [Messaging between computers](hub-and-spokes.md#messaging-between-computers).
- **Delivery.** Admission is not delivery. When the recipient's next checkout turn
  assembles its context, the host rechecks that the sender is still active,
  that both threads still share a Project, and that the recipient is active,
  and journals `agent.message-refused@1` otherwise. A message that passes
  marks the recipient with `thread.external-content-ingested@1` and is added
  to that turn as one context block: a host sentence naming only the sender's
  thread id, then the body inside the shared external-data frame. A turn
  carries the oldest waiting messages up to 64 KiB, at least one, and the rest
  wait for the turn after. `agent.message-delivered@1` is journaled once the
  provider has accepted that turn's prompt and context, not when the turn was
  taken on: a turn that was refused, cancelled, or failed before its send, and
  a host that stopped before it, leave the message waiting for the next turn.
  Delivery is therefore at least once. A host that stops after the provider
  accepted the turn and before the event is appended carries the same message
  into the next turn too; a host stop never drops a message unread. The block
  reaches every checkout provider the way a `#thread` mention does and is part of
  that turn only.
- **Waking an idle recipient.** Every checkout thread has a **Wake when a message
  arrives** switch in its header menu and its row's context menu. It is off by
  default, only a person sets it (a window on the host or a device the host's own person paired, journaled as that device; never an agent, a routine, or a peer; maintainer decision, 2026-11-12),
  and each change is journaled as the thread's own `thread.updated@1`
  (command `set-code-thread-message-wake`). When a
  message is admitted for a thread with the switch on and the thread is idle,
  the host starts one turn to carry it, so agents can coordinate without a
  person starting each turn. Coordinator threads add two cases under the same
  bounds: making a thread a coordinator turns its switch on as part of the
  person's change, and a worker wakes for its own coordinator's messages unless
  a person turns that off
  ([Coordinator threads: talking to workers](coordinator-threads.md#talking-to-workers)).
  Built on one host by `CoordinatorService`, which watches committed
  `agent.message-sent@1` events; the menu items are in
  [Workspace: Coordinators](workspace.md#coordinators).
  - **Idle** means the thread is an active checkout thread outside Plan, has no turn running
    or queued, and is not waiting for a person (an approval, a question, or a
    usage-limit pause). A thread that is not idle carries the message in its
    next turn as before; a running turn is never interrupted.
  - **The wake turn** is a host-run turn with the `agent` initiator, the way a
    routine's checkout turn starts, so every approval waits for a person. It runs
    under the thread's own posture, provider profile, and model and takes the
    ordinary turn admission: capacity gating, the Done lock, and usage limits
    apply, and a turn refused there starts nothing and leaves the messages
    waiting. Its prompt is a host sentence naming the sender thread that woke
    it, so the transcript says which thread woke it; the messages arrive as the
    ordinary delivery block after the ordinary delivery checks. A message
    refused at that check leaves the turn with only its prompt. No separate
    initiator kind is journaled for it.
  - **Bounds.** One wake turn at a time per thread and at most 30 per thread
    in any hour by default; a message past either bound waits for the next turn. Each
    message carries a hop count: zero from a turn a person or a routine
    started, and one more than the message that woke the sender's turn
    otherwise. A message whose hop count is ten or more by default is delivered but
    wakes nothing, so two agents answering each other stop waking each other
    after ten rounds and continue only when a person runs a turn. Both numbers
    are settings, per coordinator for a coordinator and its workers
    (maintainer request, 2026-11-12); any other thread takes the bounds in
    Settings › Limits, 30 and 10 unless the person changed them
    ([Octant's own limits become settings](approvals.md#approval-policies); built).
    The host
    records wake turns and each thread's latest host turn with its hop in its
    own store, so a restart keeps the hourly count and the hop count
    ([Coordinator threads: Bounds](coordinator-threads.md#bounds)).
  - Turning the switch off stops new wake turns; one already running finishes
    like any turn, and cancelling it is the ordinary cancel.

  Rationale: a wake turn starts nothing a person could not have started on
  that thread, under the posture the person chose, with approvals still waiting
  for a person, so a message can spend provider usage but cannot widen what the
  recipient's agent may do. It is off by default on one host because a thread's
  siblings were never asked whether they may start its turns; the hop count and
  hourly bound keep two agents from turning one message into unbounded turns.
  A message from another of the person's computers starts the recipient's
  turn the way `send` does on one host, under that computer's grant
  ([Messaging between computers](hub-and-spokes.md#messaging-between-computers)).

- **Bodies.** A body lives only while its message waits: delivery and refusal
  delete it, purging either thread deletes it with the message, and at start
  the host keeps only the bodies of waiting messages. A message an earlier
  host journaled as delivered without a turn carrying it stays as journaled
  and is never offered.
- **Acknowledgement and sender read-back.** The host-authored envelope names
  its immutable messageId. `octant_threads` takes explicit `acknowledge` and
  `receipts` operations for up to 20 durable IDs per call; `send` is always
  named. An acknowledgement is the current
  recipient reporting receipt: the host checks the exact delivered record,
  current sender and recipient authority, their shared mode and same-Project relationship.
  A sender cannot acknowledge its outgoing message or name another recipient;
  the caller thread comes from the running turn. Duplicate acknowledgements
  and replay retain one fact. Neither prompt acceptance nor turn completion
  automatically acknowledges a message. Acknowledgement proves no understanding
  or action. Sender status reads only that thread's own queued, delivered,
  acknowledged or refused metadata, never a body, target title or peer lookup.
  The authenticated existing facts route lists bounded recent receipts and
  refusals only for sender threads the window may open. Its provider-delivered
  count includes acknowledged messages; acknowledgement is a later receipt,
  not an additive delivery total. The messaging operations remain omitted and
  refused in Plan, on excluded profiles and cancelled turns. A helper uses them
  only as its parent thread, and a text thread gains no messaging rights. Sending again, including retrying a
  send, creates a new durable message; receipt retries use the existing ID.
- **Expiry.** A newly admitted message records no deadline and waits until a turn carries it, it is refused, or its thread is purged (maintainer decision, 2026-11-21; before, each recorded a deadline 24 hours after admission, which lost a message sent to a thread the person returned to the next week). The body store's disk budget bounds what waits. A deadline an earlier host recorded still applies: the host journals `agent.message-expired@1` before deleting a queued body or freeing its slot; expiry is a separate receipt and never counts as provider delivery or refusal. Delivery rechecks expiry before carrying a message, startup reconciles it, and a scoped host sweep checks at most once a minute. An append failure retains the body for retry. No timestamp is reinterpreted as a deadline. A message already journaled delivered or acknowledged does not expire. The text mention path is unchanged.
- **Refusals in the Agents center.** A refusal is journaled at the send, at
  the tool (a turn in Plan, a profile without the tool, a call with no
  message; a cancelled turn is not a refusal), and at delivery, with these
  limits. A send naming more than four recipients is refused as a whole and
  journaled for its first four. A turn journals each distinct (recipient,
  reason) refusal once and at most eight in all; past that a refusal is still
  the answer the sender gets but is not journaled, because every journaled
  refusal is read back at each start under a fixed scan bound and a model
  looping on a refused call must not fill it. A call too malformed to name a
  recipient is not journaled. The refusal event names its sender and
  recipient threads, because a message refused before admission has no
  `agent.message-sent@1` to say who sent it, and a purge of either thread
  takes the message aggregate with it, so a restart replays neither. The
  projection keeps the newest fifty such refusals per sender and counts the
  rest, beside the messages that were refused later. The Agents center lists
  the newest five with the sender, the thread named, the reason, and its age,
  and states how many more there are. The `/api/agent-messages` read is
  scoped by the sender thread: a window sees the counts and refusals only of
  messages sent by a thread it may open, asked afresh on every read and never
  remembered, so a refusal never reveals a thread to a window that could not
  already see its sender. The recipient id shown is the one the sender's own
  transcript holds. A refusal journaled before the event named its endpoints
  is not shown.

Seeing sibling threads is the read-only companion to messaging, approved by
the maintainer on 2026-10-13 and extended to folder threads on 2026-11-05, when the
maintainer folded messaging and the planner's board into the same tool. The
`octant_threads` tool lets a folder or checkout turn see the other threads of its
own Project, search and page through them, message one, or wait for one to
finish. Its read operations are `help`, `list`, `read`, `wait`, and `search`;
its messaging operations are `send`, `acknowledge`, and `receipts`; in checkout threads
the planner has `board`, and a coordinator thread has `start`, which creates a
worker thread under the rules in
[Coordinator threads](coordinator-threads.md#starting-workers).

- **Search and paged reads.** `search` finds open threads by title (in checkout threads
  also branch and repository) or by message text (in checkout threads, the text of the
  newest 12 turns, which a `#thread` mention quotes), in the caller's own
  Project or in a Project it names, at most 50 a call. A `read` that names `view`, a
  position, `limit`, `itemId`, or `textOffset` returns one page of the
  thread's transcript: the newest 20 items by default (`limit` 1 to 100),
  `beforePosition` back toward the first item, `afterPosition` forward from
  one, and `itemId` with `textOffset` for an item cut short, each page within
  the 64 KiB tool-result bound. `view: "messages"` is the person's text and
  the text of completed answers; `view: "activity"` is every item the turns
  carry. Pages of a folder or checkout thread reach its first turn (maintainer
  decision, 2026-12-07), and the activity view adds an unfinished turn's
  partial answer, each tool call with what the host kept of it (in folder threads the
  call's input and output; in checkout threads its argument and its latest progress or
  result message), and a turn's failure. Private reasoning is never shown.
  The connector-sharing check at admission sees the providers of the
  completed answers a `#thread` mention quotes: every turn of a folder thread,
  the newest 12 of a checkout thread. When those answers all came from one
  provider, what a turn on another provider wrote (its answer, tool calls and
  failure) is left out, and the page says so. A checkout thread too long to walk
  is refused `thread-unreadable` rather than paged as empty. Search and
  paged reads admit exactly what plain `read` admits for the turn, through the
  same rule, mark the caller before they return, and frame the text as data,
  so neither admits a thread `read` refuses. Every turn that has the thread
  actions below gets them, and a folder turn pages a checkout thread it may read
  whole the same way. Search lists the newest matches first.
- **Thread actions (maintainer decisions, 2026-12-07; approved 2026-12-08).**
  Every running folder or checkout turn outside Plan whose profile names the tool
  gets the thread actions: a person's turn, a routine run, a message wake and
  a launched thread's turn alike. A turn running for a paired device held
  below the person's own grant (one below Full access, or whose approval is
  unproved) gets none, and no search or paged read either: that device's
  grant is the ceiling for its turns
  ([Remote client authority](remote-client-authority.md)), and a folder thread's and
  a checkout thread's commands check the window's Project, not the device's grant. This
  protects the hard line that a phone or web client never exceeds what the
  person allowed on the host ([principles](../architecture.md#hard-lines)).
  A helper (a child run of a folder or checkout turn) outside Plan gets the actions
  at its own level and reads with its parent turn's scope, acting as its parent
  thread: Strict is the parent's and asks on its card, linked computers are read only when the parent turn reads them, reads mark the
  parent thread, and a helper nobody attends is refused where a card would be
  needed. What is its own is its level, which a launch is judged against
  (an approval-gated helper of an Auto parent launches as Ask first), and its
  model: a Project's provider rule and connector history are checked against
  the helper's provider and model, which receive what it reads, not its
  parent's. Acting as its parent thread, it may stop the parent's running
  turn and answer a question the parent left pending, as the parent's own
  turn may (maintainer decision, 2026-12-08): approvals and secret questions
  are never answered this way, a sibling thread's agent can already answer
  the same question, and Strict asks. It has no `board`, `start` or
  `move-to-worktree`.
  They act on its own Project's threads and,
  where that Project's switch is on, on folder and checkout threads in another
  Project on this host and as a `launch` there (`projectId`); an action on a
  thread with the other binding runs through that binding's own commands. One pure
  rule, `siblingThreadActionable`, decides before any ask: the turn reads
  there (it has the wider view), its window reaches the Project, its provider
  rule admits the caller's model, and its switch is on. Every refusal is one
  sentence, so none confirms a thread exists. A launch there is checked whole
  before any card: the window may start a thread in that Project by the
  target mode's own check, a model is named only where the Project has no
  provider rule, and an existing worktree is only the Project's checkout; an
  entry that fails refuses the call and nothing starts. A thread launched in
  another Project with no level named starts at the lower of the caller's
  level and New thread's there. A checkout thread
  launched there may start on a new worktree of that Project and be asked
  for a structured result, as in the caller's own Project (maintainer
  decision, 2026-12-08); a folder thread takes neither. A routine's run
  launches into another checkout Project as any turn does: a checkout thread's rule that a
  routine's window starts no thread yields to a launch the host decided,
  and every other check holds (maintainer decision, 2026-12-08). Text an
  action sends names the sending thread as `<thread id>@<project id>`, in its
  own Project and in another alike, so the agent that reads it holds the
  reference a reply takes.
  Agent messages (`send` with `recipients`) keep their per-Project mailbox. A checkout thread has `launch` (1 to 20 threads, each with an optional first
  message, workspace strategy, model, level, and output schema), a direct
  `send` that starts, queues, steers, or restarts a turn there, `interrupt`,
  `organize` (`pin`, `unpin`, `snooze`, `unsnooze`, `settle`, `unsettle`,
  `archive`, `unarchive`, `mark-unread`), `update` (`rename`,
  `regenerate-title`), `configure`, `transfer` (`fork`, `merge-back`,
  `status`), `queue`, `pending-requests` (questions only, never an approval),
  `attach`, `worktree-status`, and `worktree-list`. A folder thread has each action it
  has a command for, run through its own commands as the turn's window:
  `launch` (title, first message, model, level), `send`, `interrupt`,
  `organize` (`pin`, `unpin`, `snooze`, `unsnooze`, `settle`, `unsettle`, `archive`,
  `unarchive`), `update` (`rename`, `regenerate-title`), `configure` (model),
  `transfer` (`fork`, `status`), `queue`, `pending-requests` (questions only,
  never a secret one), and `attach` (files from the caller's folder, up to
  10 MiB each, sent with one turn as folder attachments). A folder thread still refuses
  `mark-unread`, `merge-back` and the worktree reads. A folder thread has no worktree
  or follow-up for `mark-unread`. The sidebar's own Mark as unread only moves
  this device's read cursor.
  - **Sidebar pins.** A folder or checkout agent can pin or unpin an active folder or checkout thread it may organize. Strict asks once for the action on the named
    thread. The host checks the turn's authority again after approval and
    sends the mode's pin command at the version originally reviewed. This keeps
    an approval from applying to a changed target or outliving Project access.
    Only a person can change a text thread's pin or a pin in the Archive. An outside
    agent grant gives no direct pin command.
  - **Asks.** Plan refuses every action and keeps the reads. Under Strict
    every action asks the person, and a decline changes nothing. Otherwise no
    action asks, `settle` and `archive` included, except a `launch` that names
    a level above the caller's: that call asks once, and nothing starts on a
    decline. It protects the hard line "the journal records every lowered
    guardrail, with who allowed it". A launch that names no level starts at
    the caller's level. A `send` to a thread that already exists runs at that
    thread's own level, above the caller's too, and asks only under Strict. A
    turn nobody attends is refused where a card would be needed.
  - **Model.** A `launch` entry that names only one of `providerInstanceId`
    and `modelId` starts on a pair that provider offers, in the caller's
    Project and in another alike, so no thread is created whose first turn
    cannot run. A provider with no model takes the launch's own model (the
    caller's in its Project, Settings' default in another) when that model
    is the provider's, and otherwise the first model the provider lists: an
    agent provider records no default model of its own. A model with no
    provider takes the one ready provider that lists it, even where an unready
    one lists it too; only when no ready provider lists it does it take the one
    unready provider that does, so the person hears that provider's own reason
    at start instead of a refusal that hides it (maintainer decision,
    2026-12-08). Readiness belongs to a provider, not to its models, so a
    named provider's models are not ranked by it. A provider that lists no
    model, and a model that none or several providers list, refuse with words
    that name the choice, before any card, and nothing starts. A pair named
    whole is refused the same way where the host knows it cannot run: no
    provider of that id is set up on this host, or the provider's listed
    models leave the model out. A provider that is only not ready keeps its
    pair and fails at start with its own message, and so does one set up but
    not probed yet, which lists no models. An
    `outputSchema` needs a first `message`, which is what asks the thread for
    its result; without one the launch is refused.
  - **Bound.** One `launch` takes 1 to 20 threads. The bound keeps one call's
    reply and card readable; it does not limit how many threads an agent may
    start. A chain of launches is bounded by spend ceilings and usage limits,
    and each started turn passes ordinary admission. A regenerated title is
    one automatic-model call on the thread's first message, billed as its
    first title is.
  - **Marks.** Text an action sends marks the target thread first and is
    framed as data. An agent's `settle` runs the same command as a person's
    Settle, under the same refusals
    ([Thread visibility and completion](workspace.md#thread-visibility-and-completion)),
    and no action marks a thread Done or answers an approval.
  - **How the person sees it.** A message an action sends, a launch's first
    message included, is not the person's, so no surface draws it as theirs.
    The transcript, a message steered into a running turn and the queue name
    the thread it came from and leave out the host's sentence to the agent
    ([Messages from another thread or agent](thread-view.md#messages-from-another-thread-or-agent)).
    The host records the sender beside the message
    ([Who sent a message](#who-sent-a-message)). A message from before that
    record is read back by one shared parser
    (`@octant/domain/agent-thread-message`), which also holds the host's
    wording, so messages from earlier hosts are attributed too. The reading
    decides only how a turn looks. It grants nothing, and text it cannot read
    is shown as it stands.
  - **Taking over another thread's work.** The person can ask one thread to take
    over or merge what others hold. There is no merge command: the agent reads
    each thread, tells it what it takes over, waits for its answer, continues
    the work and settles what is empty, each step one of the actions above
    under its own rules. `help` carries that order for a turn that may both
    send and organize, and names what is easy to lose: in checkout threads the other
    thread's uncommitted changes and its pull request watch, which one thread
    holds at a time. The other agent reads the message as data and may decline.
    The files themselves are reached only as the turn's level allows: a
    committed branch merges in the Project's shared repository, and another
    thread's worktree is open only at Full access. Rationale: an operation that
    moved work between threads would need a rule for every half-finished state,
    while the agents involved can say what is unfinished.
    A thread on another of the person's computers is taken over the same way,
    with the [actions a linked computer allows](hub-and-spokes.md#messaging-between-computers).
    `help` adds what differs only for a turn that may reach one. The other
    computer decides what may change there, so below a Full access link only
    threads this computer's agents started there can be taken over, and an
    agent that is refused tells the person. Its files are out of reach. Code crosses as a branch its own agent pushes, as when the person
    [continues checkout work on another computer](hub-and-spokes.md#moving-a-personal-conversation).
    A folder thread's files stay there, and its agent answers with what is needed.

- **Rationale for folder threads.** Folder and checkout threads share one authority model, so the
  read-only operations, which change nothing outside the caller's own record,
  reach folder threads under the same rules as checkout threads. Messaging follows the same way: a
  folder turn carries the messages waiting for its thread as a checkout turn does.
  The host rechecks each one, marks the thread before the text is returned,
  frames the body as data in the turn's required context, and journals
  `delivered` only once the provider has been sent that context, so a turn
  that never reaches a provider leaves the message for the next one. A folder
  thread has the **Wake when a message arrives** switch a checkout thread has
  (maintainer decision, 2026-11-13): off by default, set by a person from the
  thread's row menu, at a local window or on a device the host's own person
  paired (command `set-work-thread-message-wake`, journaled as the thread's own
  `thread.updated@1`). With it on, a message for an idle folder thread starts one
  host turn
  to carry it, under the same decision and the same bounds as checkout threads (30 wake
  turns a thread in any hour, 10 rounds by hop count), counted in the same
  host store so a restart keeps them. Idle means an active thread that is not
  completed, has no turn accepted, running, or waiting on a person, and does not
  wait for a [usage limit](provider-sessions.md#interrupted-and-usage-limited-turns)
  to reset. The turn is started by the host as itself through ordinary folder
  admission, at the thread's own level, so capacity, spend ceilings and usage
  limits apply and every approval waits for a person; its prompt is a host
  sentence naming the sender. Built by `WorkMessageWake`, which watches committed
  `agent.message-sent@1` events. The host refuses a
  message between a folder thread and a checkout thread as unreachable at admission and
  again at delivery, whatever Project their records name.

- **Who may see whom (amended 2026-11-29 and 2026-12-08).** The caller is a
  folder or checkout thread's turn. Every running turn on this host, routine runs,
  message wakes and launched threads included, reads (`list`, `wait`, `read`
  and `search`) its own Project's threads as before and the open folder and checkout threads of another active Project on this host while the turn's window
  is open, whether or not it shows that Project, where its provider rule admits the reading thread's model,
  and its per-Project switch **"Agents in other Projects may read and work
  with threads here"** is on (maintainer decisions, 2026-12-07; approved
  2026-12-08). The switch covers reads and every thread action. Never set, it
  reads as on, in old journals too, except on a Project that carries a
  provider rule: that Project stays withheld until its person turns the
  switch on, because of the hard line that nothing leaves unless the person
  sent it or chose where it goes. An explicit off stays off. A Project
  that began as a [scratch folder](workspace.md#scratch-folders) starts with the
  switch off and keeps it off when promoted. Only the host's
  own person sets it, for folder and checkout Projects, journaled as
  `project.cross-project-thread-reads-changed@1`. Outside agents keep the
  same-Project, same-mode set. The caller itself, child runs (they
  have the managed `status` and `wait`), completed, archived, or deleted
  threads, and every text thread are never listed or readable. Across linked computers, person-started and coordinator turns may also call
  `list` (with `member`), `read`, and `wait` against a linked computer under the asked host's explicit `readThreads` grant (named Projects, off by default, dropping any Project that
  carries a provider rule because the asked host cannot verify the remote
  caller's model; see [Linked computers](hub-and-spokes.md#messaging-between-computers)).
  The host decides the set from the caller's own thread on every call; the
  model supplies no Project, path, or window.
- **Navigator (maintainer decision, 2026-11-30).** Navigator's conversation is
  the one text thread that calls the tool, with `help`, `list`, `read`, and
  `wait` and nothing that messages, starts, or moves a thread. On a turn a
  person sent from a local window or a device they paired in full, it sees
  every open folder and checkout thread that window can reach on this host whose
  Project's provider rule admits Navigator's model, at both depths: `read`
  does not ask for the per-Project switch. Rationale: that switch answers for
  agents working inside another Project, where content one Project holds could
  steer work in another. Navigator stands in no Project, is set up by the
  person to follow all of their work, and under the switch could read nothing
  by default, which defeats what the maintainer named as its purpose. The
  provider rule stays, because it says which providers may receive a Project's
  content at all. Linked computers answer Navigator as they answer any wider-view
  caller, under their own `readThreads` grant. Every other rule here holds
  unchanged: references, the uniform refusal, the mark before the answer, the
  external-data frame, the reader's own journal record, and the per-turn
  bounds under Strict. No other text thread is offered the tool, and no text
  thread, Navigator's included, is ever listed or read.
- **Navigator asks before it steers (maintainer decision, 2026-12-01).**
  Navigator's own tool, `octant_navigator`, is offered on the same turns. Its
  asking operations never act by themselves: `message-thread` and
  `stop-thread` name a thread by a reference `list` returned, `start-thread`
  names a Project, and `change-setting` names an app setting and its new
  value. Each shows the person a card above Navigator's
  composer with what the host resolved (the thread's title and Project and
  the exact message, or the setting with its value now and the value asked
  for), and the tool call waits. Only a confirm acts, and it acts as the
  window that confirmed, through the path that person's own click takes: the
  thread mode's own send, which starts a turn at that thread's own level under
  ordinary admission; the Stop a person presses, which ends the running turn
  and the helpers it started; or the shell's `replace-settings` command. The
  host decides the thread again at the confirm, so one that closed or moved
  out of Navigator's view is not acted on, and a setting whose value changed
  while the card waited is left alone. A decline, a stopped turn, or a window
  that goes away ends the ask, and no answer covers a later one. The card is
  held in memory, visible only to the window whose turn raised it, at most 16
  host-wide, and answered only from a local window. It carries the
  outside-content note when Navigator has read a thread. Rationale: Navigator
  reads threads in every Project, so text planted in one could ask it to
  steer another; with the person reading the exact words before they are
  sent, that text reaches no thread on Navigator's word.
  `start-thread` names a folder or checkout Project the window reaches
  (`list-projects` returns them), the thread's first message, and optionally a
  title; the card shows all three. A confirm starts one thread there as the
  window that confirmed, on the default model of that mode and at the access
  level a new thread in that Project gets, on the Project's current checkout
  for checkout threads, and sends the message as its first turn. Navigator names no model
  and no level, so it cannot start a thread above what the person would get
  by pressing New thread. With no default model set for that mode, nothing
  starts and the answer says so. The tool is told the new thread's reference.
  `open-thread` and `open-settings` ask for nothing, because showing changes
  nothing: the host holds the request for the window that sent the turn, that
  window takes it once and opens the thread or the Settings page through its
  own navigation, and a request no window takes within a minute is dropped.
  `read-settings` returns, and `change-setting` accepts, only a closed list of
  settings for how the app looks and how threads behave
  (`NAVIGATOR_MANAGED_SETTINGS`). Access levels, limits on agents, remembered
  grants, provider launch settings, updates, which modes exist, the person's
  profile, and Navigator's own model are changed only by the person in
  Settings. The line this protects is that an agent never widens an agent's
  authority: a card is a poor place to weigh a grant asked for in friendly
  words.
- **Operations.** `list` returns, for each target, a reference, the title, the
  state (`working`, `waiting-for-person`, or `idle`), when the state last
  changed, and (from the shared active-work row builder) optional structured
  row facts (`kind`, `projectTitle`, `board`, `repository`, `branch`,
  `ownWorktree`, and linked `pullRequests` and `issues` by identity only,
  never pull-request or issue titles): at most 32 rows, most recently changed
  first, with `truncated`. On wider-view local `list`, linked
  computers appear in `members`; on remote `list`, an offline one returns
  `unreachable: true` with no cached rows.
  `read` returns one target's title, state, and the same bounded transcript
  window a `#thread` mention resolves (12 messages within 8,000 characters,
  truncation stated), and no tool payloads beyond that window, files, or diff.
  A same-host read to another provider account requires saved Allow for the
  transcript's managed connector bindings. The host records those bindings
  on the reader before returning the transcript, including same-provider reads,
  so later provider switches honor the connection's sharing choice. This
  enforces the [hard line on where data goes](../architecture.md#overview-and-principles) at
  every level. For reads across computers, see [Messaging between computers](hub-and-spokes.md#messaging-between-computers).
  `wait` returns when the target leaves `working`, after the caller's
  timeout, 30 seconds by default and at most the person's thread wait limit
  (120 seconds by default, up to an hour, in Settings under Limits), or when
  the person writes to the caller, with the state only; a provider's own
  tool-call ceiling still applies, so a longer setting does not outlast it;
  `working` in its answer means the time ran out, unless `endedBy` says
  `person-message`.
- **A person's message ends a wait.** A runtime shows an agent a new message
  only once its tool call has returned, so a wait would otherwise keep the
  person unheard until it ran out. Whatever the person writes to the thread ends
  every wait its running turn has open, on this computer, on a linked one or for
  a result (`untilOutput`): a message for this turn, one queued for the next, or
  a steering note to Octant's own agent. The answer tells the agent to answer
  them before it waits again, or to end its turn if their message is for the
  next one. One message ends a wait once. An agent's message ends none. A
  helper's own waits run on, since the person writes to its parent's thread.
- **References and journaling.** A local reference is
  `<thread id>@<project id>` (used by `read`, `wait`, and `send`); a remote
  reference is `<thread id>@<project id>@<member id>` (accepted by `read`,
  `wait` and the actions a linked computer allows, a direct `send` included, but
  never by `send` with `recipients`). A reference grants nothing; `read` and `wait`
  re-decide the set at the call, so a reference refuses once its thread is
  completed, archived, deleted, or in another Project than the one it was
  listed in, and it never resolves to a different thread. `read` decides again
  after its transcript read, and `wait` on every look, so a thread that closes
  or moves meanwhile refuses too, as does one the `#thread` mention read
  cannot serve. Every reference outside the set — missing grant, unknown
  thread, unknown member, provider-rule mismatch, or malformed text — refuses
  `unauthorized` with one uniform sentence so refusals never leak existence.
  Same-host `read` and `wait` journal `thread.sibling-observed@1`; remote
  `read` and `wait` journal `thread.sibling-observed@2` with `targetMemberId`
  on the reader, and the asked host journals `hub-and-spokes.threads-read@1`
  without transcript text or thread titles. A call whose input fails the
  tool's schema, whose turn was cancelled, whose profile leaves the tool out,
  or whose caller is unknown, completed, or archived refuses `policy`; none
  depends on another thread.
- **Taint and framing.** A `read` or `list` answer joins the turn inside the
  shared external-data frame, like a delivered agent message. `read` and
  `list` (a title is text a person or an agent wrote) mark the caller with
  `thread.external-content-ingested@1` before the result returns, every time;
  a call that cannot be marked returns `unavailable` and nothing else. Each
  call journals its own mark, under the source label `sibling-thread`,
  whether or not the caller was already marked. `wait` returns a closed set
  of states, and of reasons it ended, and does not mark. Below Full access, a thread
  that lists its siblings therefore asks for single-use confirmation on risky
  actions afterwards under Strict, and with Strict off for the Octant Harness's
  own tools ([Untrusted content](thread-data.md#untrusted-content-taint)). The
  mark clears only by a person.
- **Offer and bounds.** The read operations are offered in Plan, since none
  changes anything outside the caller's own context, and left out for a
  profile whose non-empty allowlist does not name `octant_threads`; the tool is
  omitted when no operation is left. In folder threads they reach every turn whose
  provider carries app-managed tools, as a folder thread's other tools do, and
  Navigator's conversation gets them the same way a text thread's contributed tools
  arrive. Under Strict a turn may make 8 `read` and 4 `wait` calls by
  default, counts the person changes in Settings (maintainer request,
  2026-11-12); the next refuses `rate-limited`. Outside Strict neither is
  capped (maintainer decision, 2026-11-19). Every `read` and `wait` whose input
  decodes counts, refused or not, so probing references spends the same
  budget as reading them. A paged `read` of the caller's own thread is not
  counted, and a paged `read` of a thread whose mode this turn cannot page
  gives its count back, since it is refused before anything is read. `list` is not counted, and neither is `search`: its excerpts, at
  most 240 characters of each match, are not counted against the cap. Each answered `read` and
  `wait` is journaled as `thread.sibling-observed@1` on the reader's own
  `sibling-thread-observation` stream with reader, target, action, time, and
  the bytes returned, never the text; purging the reader purges it. A call
  the host cannot journal returns `unavailable` and nothing else. A refused
  call is not journaled, and `list` is recorded only by its mark.
- **Carriage.** The checkout and folder runtimes add the tool to each turn's
  app-managed tool set, created once per turn so the bounds above are that
  turn's. It
  reaches the provider on the transport that runtime already uses for every
  app-managed tool: an in-process MCP server for Claude, dynamic tools for
  Codex, a loopback MCP bridge for ACP agents and OpenCode, a loopback
  custom-tool bridge for Pi, session RPC for Oh My Pi, and function calling
  for direct endpoints. A thread whose runtime carries no
  app-managed tools (OpenCode without Octant's isolated
  configuration, an ACP agent that does not take the bridge, a direct-endpoint
  or Ollama model nobody verified for tools) is offered none, this one included. A
  helper of a folder or checkout turn gets it as its parent thread, as Thread actions
  above says.
- **Facts.** The host answers from its own records on every call. Threads
  are the persisted checkout threads, or the projected folder threads; a deleted
  thread's row is erased and a child run never has one, so neither resolves.
  A folder thread's state comes from the activity that files it on the folder
  board (a running turn is `working`; an open request, an interrupted turn,
  or a finished turn that asked the person to decide is
  `waiting-for-person`), its `stateChangedAt` from its newest turn, and its
  `read` from the folder thread `#thread` mention read. A checkout thread's state comes
  from the evidence that files it on the checkout board: running work is `working`;
  an unanswered approval or question, a step whose outcome is unconfirmed or
  that waits on a decision, an interrupted last turn, or a finished turn that
  asked the person to decide is `waiting-for-person`; anything else is
  `idle`. `stateChangedAt` is the newest update among the latest provider
  turn and every other runtime work record, or the thread's creation when it
  has never run; a turn parked on an approval keeps its running record, so
  its time is when that turn last moved. `read` takes its transcript from
  the checkout thread `#thread` mention read for the window the turn runs for, judged on
  that window's standing authority like every Project check in a turn's tool
  call (see [Security and authority](../architecture.md#security-and-authority)).

## Who sent a message

A turn, a message steered into one and a message held in the queue carry a
`sender` when it was not the person here who sent it (`MessageSender`; built,
maintainer decision, 2026-12-23). The transcript draws it
([Messages from another thread or agent](thread-view.md#messages-from-another-thread-or-agent)).

- **It names and never grants.** No authority, approval or trust decision reads
  it, and nothing given to a model depends on it. The frame that marks outside
  content for the model, the external-content fact and the caller checks above
  work as they do without it.
- **Only the host writes it**, from what it already knows about the caller: the
  thread whose tool call sent the message, the coordinator record, the
  automation run, the computer link, the agent grant. No command carries it, so
  no client, agent or other computer can claim or change one, and the host
  never reads one out of the text.
- **What it holds.** The kind; the sending thread's id and Project id; the
  other computer's name; the name of a routine or an outside agent, which are
  no threads here; whether the person confirmed this very message, on a card
  that holds all of it; and whether the text went through the mailbox, which
  keeps none. A suggested follow-up's card cuts the prompt, so its message does
  not say the person confirmed it. The record never holds a thread's title: a
  reader names the thread as it is called now, and not at all where it is gone
  or closed to that reader.

| Kind            | Who                                                                                                                                       |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `thread`        | Another thread on this computer                                                                                                           |
| `coordinator`   | The coordinator whose worker this thread is                                                                                               |
| `worker`        | A worker of the coordinator this thread is                                                                                                |
| `navigator`     | Navigator, which sends only what the person confirmed                                                                                     |
| `automation`    | A routine, a scheduled follow-up or a workflow's step                                                                                     |
| `computer`      | An agent on another of the person's computers                                                                                             |
| `outside-agent` | An agent the person gave access to                                                                                                        |
| `wake`          | Octant itself: a worker changed, a mailbox message arrived, a wake-up the thread asked for came, or the thread carries on after a restart |

- **The worker a wake is for** (maintainer decision, 2026-12-28). A wake that
  tells a coordinator about a worker's change also holds that worker's thread
  id, what it did (`finished`, `failed`, `needs-person`, `settled`, `asked` or
  `changed-model`), the name of the computer a linked worker runs on, and how
  many more workers changed before the wake. The host reads these from the
  workers' own state, the facts the roster carries, and never from what a worker
  wrote. A linked worker whose computer is gone from the list is left out,
  because its id would then name no thread here. A wake for a playbook run, a
  staged start or an unmet done-when item names no worker. The record is for the
  person's transcript; the coordinator reads which workers changed in its roster.
- **The sender's own words.** Where the host put a frame or a heading round
  them, the journal keeps where they stand in the stored prompt and no second
  copy, so removing the prompt removes them too. A client gets them cut out,
  as plain text beside the prompt, up to 200,000 characters. A page of checkout
  turns stops adding them past 1 MiB, and the line then shows the stored prompt.
- **A sender the host cannot write down** refuses the message before anything
  is sent: "Octant could not record who sent this message, so nothing was sent.
  Try again." Sent without it, the message would read as the person's own.
- **Older events and clients.** The field is optional in the journal and in
  every answer. An event without one replays as it did, and the host adds no
  sender from its text; only a routine's older turns get one, from the run that
  sent them. Web and phone draw an older message from another thread by the
  words the host wrote round it, and only when they are exactly the host's
  (`messageSenderOf`). A person who pastes those exact words sees their message
  drawn that way, which changes its look and nothing else. A routine's heading
  is one line anyone can type, so it names no sender by itself. The host keeps a routine's newest 256 runs, so an older turn
  whose run it no longer keeps shows its stored text, heading included. Phones
  and browsers read answers with a decoder that drops fields it does not know,
  so an older one shows the message as before. An older phone reads a running
  checkout turn's stream strictly, so that stream names no sender to anyone, and gives what
  the turn sent only to a reader that asks for newer fields; both are read
  from the conversation. An older host cannot replay a field it does not know,
  so the store version advances with each, the worker a wake is for included,
  and that host refuses the data folder.
- **Copies.** A fork, a branch and a resend after a usage pause keep the
  sender. An export, a shared snapshot and the page a
  [visitor link](hub-and-spokes.md#visitor-links) opens name only the kind,
  never the thread, the computer or the routine. A message Octant sent by itself
  holds the host's sentence, not a sender's words, and that sentence can name
  another thread, an account or a check. A turn that brings an agent's result, a
  side task's report or an agent's question counts as one of these in every
  copy. A shared snapshot and a visitor's page
  say "Carried this thread on." in its place, unless the person asked for it. An
  export, which is the person's own file, keeps the sentence, except the one for
  a mailbox message, whose text the host never kept. The provider that writes a
  hand-off and a thread that moves to another computer get the prompt as it is
  stored, with no sender:
  the frame round it is what tells a model that an agent wrote the words. When
  the person edits a queued message, the sender stays. An edit inside the host's
  frame leaves the frame out of the sender's words as before; once the frame
  itself is changed, the edited text counts as the whole of it.
- **The sending side.** A tool step that sent messages keeps a receipt for each,
  at most eight: the recipient, what the host did at the call (`delivered`,
  `sent`, `next-turn` or `refused` with the reason) and the first line, 280
  characters at most. A mailbox message's receipt holds no words. A receipt is
  never brought up to date.
- **Without a sender** are a message the person sent, through a connector app
  or a linked thread too, and the rounds of a goal the person set. So is one
  sent with the `octant` command on this computer, which holds the person's own
  local authority: the host cannot tell who ran it. A mailbox
  message that joins a turn the person started has none either: that turn is
  the person's, and the Agents center counts the message.
- **After a restart** the turn that carries on, and the one that brings the
  person's answer to a text question asked before it, are Octant's, marked as
  confirmed by the person: they asked for it, and the words round the answer
  are not theirs. An answer an outside agent gave carries no such mark.

Rationale: the same framed text can be typed by hand, so reading a sender from
the text can show a person's words as an agent's. The host's record therefore
always wins, only a message without one is read from the host's exact words, and
that reading decides how the message looks and nothing else. An agent can write
the frame too: what stands after it is **Added by Octant** only where the
sender's own words end inside the frame.

## Side Chat reads

- **Before the first message.** A Side Chat says once, over its field, "Ask about
  this thread" and what it can read of that thread and cannot do. The line leaves
  with the first message. No bar or notice repeats it.
- **Side Chat reads.** A Side Chat may read its source thread's transcript,
  state, and files; it never inherits the source's folder or checkout execution
  authority. The file tools (`octant_side_chat_list_files`,
  `octant_side_chat_search_files` for checkout threads, `octant_side_chat_read_file`)
  are the only tools it gains beyond the Harness advice tools of the parity checklist, and
  it is never offered a task list, goal, question, or delegation tool. The
  host tools an ordinary text thread is offered are withheld from it too:
  side tasks, images, Canvas, past threads, Computer, the `#thread`
  dialogue, and child agents (`withheldFromSideChat`). They once reached
  every Side Chat only because it shares a text thread's tool composition, which put
  Computer and paid image jobs in a lane that only reads. Before every call the host checks that the
  sidecar link still exists and that the caller's window can still Open the
  source, and the call then runs through the same host read the Files panel
  uses (a checkout thread's checkout listing and search; a folder thread's folder listing and
  confined read), which re-authorizes the window against the source's root. A
  checkout read goes through `CheckoutThreadService.readFile`, the same checkout authority
  and confinement sequence without the desktop file helper that the editor's
  open needs, and Code calls wait briefly while the host is still resolving a
  `waiting` checkout. Paths are relative and confined; results are bounded and recorded as
  external content like other app-managed tool results. There is no write,
  shell, Git, or network tool, and a provider that cannot take app-managed
  tools gets none and is told the files are unreadable. The `#thread`
  dialogue tool is refused for a sidecar, in both directions, before anything
  reaches the target.
