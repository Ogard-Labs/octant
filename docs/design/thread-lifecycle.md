# Thread lifecycle and binding checks

<a id="thread-lifecycle-and-mode-authority"></a>

[Architecture](../architecture.md#one-thread-and-its-bindings) states the system boundary.

<a id="modes-chat-work-and-code"></a>

## One thread and its bindings

Desktop, the paired browser and the phone offer one **New thread** action
and one list of the ordinary conversations the host lets the person see.
The interface calls each one a **thread**. Use its title and Project to
identify it. When an action is unavailable, say which folder, checkout,
tool or permission it needs. The same applies to prompts, menus, the
terminal, move reviews, shutdown, approvals and accessible names.

The host uses one thread record for identity, history references, title,
model, lifecycle, activity and rest settings. Creation and edits such as pinning,
renaming, archiving, settling and waking share the same policy. The host
checks ownership, permissions, current version, live work and Done before
applying an edit. An edit cannot supply new grants.

A Project can provide memory alone. File operations require a folder
binding. Checkout operations also require a verified checkout. The
[shared snapshot](journal-and-replay.md#thread-snapshots) rejects incomplete
or conflicting bindings. A saved layout cannot add access. Navigator's
private conversation stays out of the list.

New general-purpose threads use the checkout route, which accepts a plain
folder when Git is optional. An existing Project or a restored draft can
still require its original route. On the [phone](mobile-maturity.md#the-phone-stays-a-remote-client)
the first message can include files without changing the destination.
The phone stages them against the confirmed thread before its first turn.

Only when a setting, saved filter or permission must distinguish scopes,
use **Text conversations**, **Folder threads** and **General threads**.
Desktop Settings has independent visibility switches for the first two.
Hiding either scope preserves its data. **Side Chat** names a separate feature.

The host and clients use the binding to select commands through the
[thread protocol](../../packages/contracts/src/threadProtocol.ts).
Commands use the prefixes `thread.text`, `thread.folder` and `thread.checkout`.
The [wire adapter](../../packages/contracts/src/threadWire.ts) keeps the
published spellings for installed clients, saved links and signed receipts.
The route alone grants no permissions.

On the first start after upgrade the host
[migrates the saved threads and settings](journal-and-replay.md#thread-snapshots).
Opening a row restores its history and layout and checks its current
Project, files and permissions. Each browser upgrades its own
[composer drafts](../../apps/web/src/composer/threadDraftMigration.ts).
A draft retains its host, Project, window and pane. An unsent message can
therefore reopen in the same place even if the host upgraded earlier.

- **No folder.** A thread can belong to a memory-scoped Project or have
  no Project. It has no filesystem or shell authority. Safe research tools
  are optional. Scratch space is isolated per thread.
- **Folder grant.** A thread uses a confined Project root or a
  [scratch folder](workspace.md#scratch-folders) the host makes. It can
  use document adapters for [office files](workspace.md#legacy-work-office-revisions),
  PDFs and images, research with citations and an optional board. The
  person can enable developer tools for the Project.
- **Checkout.** A thread uses the current checkout or a managed worktree.
  It retains Git, terminals, tests, pull requests, review and managed
  subagents inside the bound root. The person can initialize Git at Project
  creation. If initialization fails, the host refuses creation before
  journaling the Project. A plain folder can also be bound without Git.

Both a folder grant and a checkout can include
[extra folders](workspace.md#projects-with-several-folders). The same
[guardrail level](approvals.md#guardrail-levels-and-strict) governs file
reads and writes, shell commands, Git, SSH to the person's machines,
provider tools and subagents. First run offers Auto by default, or Ask
first where the provider lacks Auto. The person can set a default for a
Project or in **Settings › Threads › Access**, and change the current
thread's level in its composer. Plan is always read-only.

A thread with a plain-folder checkout can also have
[separate folder and repository grants](code-worktrees.md#repository-identity).
Each selection stays with the thread, its Project binding and primary
checkout. Agent access starts off for each root and requires an explicit
owner grant within that root's file access. On a direct desktop turn with
a grant, the host isolates the provider session and checks the grant again
throughout the turn. Revocation stops further access without erasing
earlier messages.

### Moving between Projects

A thread with no folder or Project can use **Move to Project…** in its
thread menu to select or create an active, memory-only Project. The
`thread.text.move` command preserves history and settings and adds no
filesystem, shell or network authority. Project memory applies from the
next message. Once filed, the thread offers no further move. A tool
extension selected outside a Project needs to be selected again.

For a thread with a folder, open **Move to Project…** from its row.
For a checkout, the same dialog is available from the Environment folder
row when another active Project uses the same repository folder.
Each option names the Project and its folder. An ineligible Project says why and
cannot be selected. The only eligible Project starts selected.

During a turn, **Move after this turn** queues a single move for that
thread and turn. Closing the dialog drops the request and a newer turn
invalidates it. **Stop and move now** can interrupt only the exact turn
this window started.

The `thread.folder.move` and `thread.checkout.move` commands preserve history
and binding scope. The destination's [highest level](approvals.md#a-projects-highest-level)
can lower the thread's access. The shared `decideThreadMove` policy admits
only a different, active Project with a compatible binding. It rejects a
routine acting for the person, an archived thread, a running turn or a
thread waiting for input.

- A folder grant takes the destination's binding revision. Its root must
  match or contain the current folder. Recalculate the working directory
  under that root so the thread continues in the same place.
- A checkout requires the same repository at the same folder. A parent
  folder alone is insufficient. Journal the new Project checkout before
  updating the thread. Shells on the previous checkout end as
  [for a rebind](code-worktrees.md#rebinding-and-managing-worktrees).
  A managed worktree retains its identity and running shells.

Discard any session grant of Full access and check the destination's
provider policy against the provider and model. The local person's move
is one timestamped thread update that replays like any other edit.

### Starting and stopping turns

All threads share the rules for tracking starts and live turns. Each route
checks authority and journal history before accepting a turn.

A preparing, running or finishing turn keeps its thread busy for queued
messages. Only the owner of both the thread and the execution can release
that turn. A late Stop or cleanup cannot take over its replacement.
The runner honors Stop even if it arrives before the turn starts listening.
The next message after a turn ends starts another turn, which may reuse the
same session.

### When an agent goes away

A turn whose agent ends without finishing it has nobody left to answer it, so
it ends as failed and never as waiting: its program exited, its connection
closed with no result, it finished without a file change Octant could confirm,
or its program could not be confirmed closed. A Stop the person asked for first
is a Stop. The thread is told in plain words what happened and how to go on. Its
row, header, Inbox and Home show the failure as any other, Stop is gone, the
next message starts a turn, and [the queue](thread-data.md) treats it as an
ordinary failure. Rationale: recorded as waiting, the turn held the thread and
its queue for good with nothing to answer and nothing that Stop could reach.

Only three things keep a turn waiting: an open question or approval, a usage
limit, and a refused resume, which is over but keeps its record so the thread
can offer the way on. At each start the host ends a turn an earlier host left
waiting for anything else as failed in the same way, so an old stuck thread
says so and takes messages again.

The folder route rechecks admission after asynchronous preparation. An exact retry
returns the journaled turn. When a local scripted caller waits for dispatch,
an identical retry during setup waits for the same send or an earlier stop.
Neither caller needs to wait for the provider's reply. Two different starts
cannot both run. A Stop accepted during setup remains effective through launch.
Only the latest turn on that route can keep host deliveries waiting for input after a
newer reply.
When a continuation follows a usage limit, the original refusal remains
in history. The queue releases that message and checks the current turn
before sending the next one.

A checkout turn belongs to one thread and one operation. Check admission before
launch and keep the accepted command's options through handoff. A retry can
neither launch a different operation on that thread nor release its resources.
An unreadable start record prevents launch and releases the unstarted turn.
The journal remains the authority for replay. A pending start still blocks
competing checkout or session changes.

Stop asks the runtime to end a turn. When the runtime does not end it, a
provider whose sessions each own a process (reported as the `forceStop`
capability, Claude today) lets the person **Force stop** the turn ten seconds
after pressing Stop in any thread. The server commands kill
that attempt's own runtime process tree and nothing else, journals the attempt
`cancelled`, and leaves the thread usable and its session resumable. A runtime
that serves several threads from one process (Codex, OpenCode) reports
`forceStop` unsupported: the command is refused and the UI never offers it. For a thread
without a folder, Stop still waits for the runtime to confirm the turn ended before the
attempt reads `cancelled`; if no confirmation arrives within ten seconds, the
attempt is recorded `interrupted` with `stop-unconfirmed` ("Stop was not
confirmed. The provider may still be working."), which frees the
thread without claiming the work stopped. While a Stop is unanswered the
composer's Stop reads "Stopping response…" and cannot be pressed again. For a provider that supports it, a
Stop keeps the attempt running until the runtime really ends it, so a Stop that
did not take stays visible. A checkout Stop waits at most ten seconds
(`STOP_CONFIRMATION_MS`, shared with the folderless route) for the runtime to answer its interrupt, then
answers `interrupted` with "Stop was not confirmed. The provider may still be
running this turn." The turn stays live and holds its thread until the
runtime itself reports how it ended: its tool activity meanwhile is still
journaled (streamed reply text after a Stop is not kept), an approval it asks for is declined rather than put to the person,
host-run tools under the turn already see it cancelled, and its own completed,
failed or interrupted event, or its late answer to the interrupt, is the turn's
one terminal outcome. On a runtime with Force stop the answer adds that Force
stop can end it. Rationale: recording a shared-process turn interrupted at the
bound freed the thread under work that was still running, and a late
completion then landed on a turn that already read as ended. To keep Stop responsive on a busy host, every
turn hands the event loop back (one `setImmediate`) after 10 ms of processing
provider events (`PROVIDER_EVENT_SLICE_MS`). Rationale: a provider streaming
deltas as fast as they could be pulled kept each turn's work on one unbroken
chain of microtasks, so timers and incoming requests never ran until it
paused; with the slice, a Stop issued into that flood settled the turn at p95
22–23 ms with a checkout and 54–179 ms without a folder over three sets
of 10 runs.

A folder turn returns `stop-requested` while its runtime is still ending.
Force stop must identify the same request, thread and turn, and the host must
already have aborted its controller. For a checkout, Force stop also identifies
the original operation and rejects any replacement. Stop on a checkout names
the original turn. The host refuses a late Stop for an earlier turn so it
cannot interrupt a queued message that has since started. A Stop that omits
the turn on an older client still ends the live turn. Neither path accepts
a PID or kills a shared runtime. The provider verifies the process.
The normal turn lifecycle records completion/cancellation, preserving queued
messages and history. A kill failure leaves an explicit recovery error.

### Access and developer tools

The person can choose a document-oriented workspace or developer tools
without changing the access model (maintainer decision, 2026-10-31).

- The [guardrail level](approvals.md#guardrail-levels-and-strict) determines
  who approves shell commands, writes, Git operations, SSH connections,
  native tools, subagents and routines. The [Git and pull requests](approvals.md#approval-policies)
  rules and [OS confinement](../architecture.md#security-and-authority)
  are the same at a given level for both folder grants and checkouts.
  Both can reach Full access. Folder operations record `shell` and `git`
  at the level used for the turn.
- A Project with a folder grant shows documents, artifacts, local tasks and
  its board. **Developer tools** reveals Git panels, pull requests, review,
  issue trackers and the worktree and checkout pickers. A checkout already
  shows these controls. Only the person can set this switch. The journal
  records who did so and when. An agent, routine or import cannot set it.
  A thread can still run `git` through its shell when the switch is off.
- Both use the same controls to organize threads. Approval prompts can
  explain a command in plain language before showing it. Provider tools
  can appear under **Developer tools** or in the composer. Each capability
  must remain as easy to reach in a folder as in a checkout.

## Suggesting a move

A turn with a folder and thread read permission may use `octant_threads`
`move` to suggest moving its own thread. This includes Plan because the
proposal changes no thread, makes no network request and starts no turn.
Helpers, restricted devices and workers acting for another computer
cannot propose for their parent or host. A reason is required. An optional
destination can be a computer ID (`member`) or an exact computer name
(`computerName`). It must resolve to one computer with an active outgoing
move grant. When asked to continue there, the agent may also set
`suggestContinuation` for that destination. A new suggestion replaces the old
one. A changed grant withdraws a named suggestion.

The local window shows the reason above the composer. **Keep here** dismisses
only that suggestion. **Review move** opens the move card in place above
the active thread's composer. A named suggestion
opens the [same review as a direct request](hub-and-spokes.md#moving-a-personal-conversation)
for that computer. Otherwise the person chooses a destination. The person
reviews the current content once the thread is idle. The agent supplies no
continuation message, approval or transfer command. Restart drops suggestions. The normal
durable move protocol starts only when the person confirms the review.

The desktop and phone use the same [continuation checks](../../packages/domain/src/threadMovePrompt.ts).
If a review claims both a folder grant and a separate checkout target, neither
client can send a first message. A conflicting target could send the prompt
to the wrong Project. The destination's normal input limits apply. A checkout
accepts up to 64 KiB of UTF-8 text, a folder accepts 200,000 characters and
a thread without a folder accepts 1,000,000 characters.

<a id="moving-a-personal-chat"></a>

## Moving a thread without a folder

An active, idle thread without a folder or Project may move to another approved computer.
A hidden thread, outstanding child, queued message, unfinished attempt,
completion, snooze or usage recovery blocks the move to prevent competing
writers or an unintended restart. The transfer carries the title and
active user and assistant text, research notes, cited sources and eligible
sent files. A Project, to-do or saved thread follow-up blocks the move to prevent losing
required context. Separately scheduled automations, including scheduled
follow-ups, stay on the source and appear in the
[move review](hub-and-spokes.md#moving-a-personal-conversation).
Material exceeding the
[signed transfer limit](hub-and-spokes.md#moving-a-personal-conversation), known secrets,
key-shaped text and detected private paths stay here to prevent incomplete
delivery or disclosure. These checks apply regardless of Strict.

Review the number of citations and research notes. Require destination
support before sending either. Preserve each active attempt’s notes and
citations in order, including the original title, web URL, backend,
retrieval time and any snippet. Use fresh local content references and
citation IDs bound to the new attempt. Never fetch a URL, run a new search
or copy credentials. Refuse a missing reference, non-web URL or sensitive
source even with Strict off to prevent loss or disclosure of private data.

Review the name, byte count and turn of each sent attachment. Copy
ordinary UTF-8 text, JSON, XML and YAML within attachment and signed transfer
limits with exact bytes and ordering, including line endings and any byte
order mark. For PNG, JPEG, WebP and GIF show that the copy excludes camera
metadata. Apply the host's image metadata filter before calculating the
size and digest, keep the original on the source and require the same clean
image at the destination. A file referenced twice travels once. Rewound
turns and their files stay here. Refuse the move for a missing file, a
pending upload, an unsent or unsupported file, an admitted external input,
or a file excluded by a later text-only continuation. This prevents data
loss or disclosure even with Strict off. Confirm destination support
before sending any files. Recheck the reviewed digest before release.

The destination journals new turns with fresh local identifiers, marks
the history as outside content and uses its own settings. No source account,
session, approval, tool execution, ambient memory or process state moves.
The next user message takes the normal bounded conversation handoff path.
A thread with files always pauses after the move. The normal next-turn
check handles model input support and limits before any provider call.
The ability to receive a file alone cannot authorize sending it to a model.
With a ready direct pairing to the destination, the review for a thread without files offers
**Move and pause** unless the person asked to continue. **Move and continue**
requires a nonempty message and shows the destination, provider, model and
possible charge.
Only the window that confirmed a fresh activation may submit that message.
The move protocol carries no prompt or authority to run a provider. The
window uses its direct authenticated turn command with the newly created
thread version and the move id as its submission id. Changed state blocks
submission and duplicates return the same turn. An interrupted confirmation
or a failed submission leaves the move intact. Ask the person to check the
destination before sending again. Recovery never repeats the message.
The source keeps its original history read-only. Before release, confirmed
cancellation can restore writes. After release, retry can only reconcile
that same move. See [moving a personal conversation](hub-and-spokes.md#moving-a-personal-conversation).

<a id="moving-a-personal-work-conversation"></a>

## Moving a thread with a folder

An idle thread with a folder grant and completed text exchanges can move between two
existing, named local Projects. Each must have one root outside Git.
The destination must have an active Project with the same name and a compatible folder grant. If
several qualify, the person chooses one by name and Project ID before
review. The readiness check sends a digest of the name and binding, without
a source folder path. The person reviews the destination Project, provider,
model and access before confirmation. A changed binding or Project requires
a new review before transfer.

A **No Project** thread can move to a new [scratch folder](workspace.md#scratch-folders).
The owner creates the destination folder from the move or shutdown review
through a direct pairing, using the ordinary scratch command and a generic
name. The source title stays private until confirmation. Creating the
folder is separate from moving the thread. Cancellation leaves the new
folder in place. Require a fresh preview bound to that exact scratch
Project and revision. Never select an existing folder by a matching name.
The sender reviews all scratch documents by relative path and size. Include
ordinary UTF-8 Markdown, plain text, reStructuredText, CSV and TSV files
with their folders in the content digest. Unsupported files, ambiguous
names, links, hidden entries, empty subfolders, executable files, sensitive
content and instruction files block the move even with Strict off. This
prevents disclosure, copying executable instructions or silently dropping
work. Account for every recorded file write. Recheck the source after
preparation. Leave the original folder and documents on the source.

Require an empty, unused destination at preparation. On activation use
exclusive confined creates and verify the result before activating the
thread. A retry may reuse byte-identical prepared documents and empty
parent folders of those documents left by an interrupted write. Any
unrelated folder or conflicting file stays untouched and blocks activation
until resolved. The durable
preparation remains recoverable. Keep copies in the destination folder
out of the conversation and provider context.

The host checks both roots, the original window's Project access and the
destination's provider policy. Pending work, Project file edits, tools,
unsupported artifacts and unsupported history block the move even with Strict off to
prevent loss of work or disclosure of private material. Project files,
source approvals and provider sessions stay on the source.

Threads with a folder or checkout copy eligible attachments with completed
messages under the [same file checks as threads without a folder](#moving-a-personal-chat). A move with files
attached to messages always pauses. The receiving window lists each file
beside its message, reads its bytes on demand under current local Project
access, and keeps the file with that message on a subsequent move.
The bounded provider context includes the
[move note](hub-and-spokes.md#moving-a-personal-conversation) when
available, followed by the recent conversation. The note has a separate
32 KiB limit. The complete earlier messages and **Note for the agent**
remain readable after first use. Attach a file again to share its contents
with the destination model.

Strict starts on at the destination. Plan stays Plan and all other levels
start at Ask first. The destination waits for the person's next message,
which includes up to 12,000 characters of recent conversation as outside
content. The source keeps its read-only history under the same
[ownership and retry rules](journal-and-replay.md#personal-thread-ownership).

With a ready direct pairing, **Move and pause** is the default unless the
person asked to continue. For **Move and continue** the person reviews one
message and confirms the provider, model and possible charge. Only a fresh
activation receipt lets the window send that message through the
destination's authenticated turn route for the folder. The move carries
neither the message nor permission to spend.
The move id identifies both the request and the turn. To prevent an
unintended provider run even with Strict off, the host rechecks access,
the reviewed thread, Project and provider versions and the absence of any
prior turn before charging or journaling. A duplicate returns the original
turn. A missing or ambiguous receipt leaves the move intact. Check the
destination before sending again. Recovery never sends the message.

<a id="work-code-and-chat-authority"></a>

## Authority by binding

SSH to the person's own machines goes through the thread's shell. A thread runs `ssh`, `scp`, or `rsync` as ordinary commands.
Octant carries no SSH protocol of its own; the commands use the person's own
SSH agent, or for a server the person chose it for a key Octant made and
keeps in the credential broker, and, at Full access, their own configuration. Below Full access a harness command reaches a registered
server through relays and an agent socket the host opens for that one command,
and a provider runtime's own commands through a folder and an agent socket
the host opens for its launch
([Octant Shield](shield.md#octant-shield-1), servers as built). For a folder or a checkout,
these commands run at the thread's level. At Guarded, the
first connection to each host in a thread asks the person, naming the host,
even where a remembered approval would cover the command otherwise. Network egress for shell commands follows
[Network limits](network-egress.md#provider-runtime-network), which ship off: with them on,
Guarded and Reviewed follow the Project's egress rules, so a host those
rules do not allow is refused; at Full access the network is open.

A thread without a folder has no filesystem or shell authority. Its
session starts in its per-thread scratch directory. The agent declines
every provider approval request. A provider sandbox that only
blocks writes is not enough, because reads never escalate. Pi starts with no
built-in tools. OpenCode and ACP agents launch confined with process exec and
fork denied and the scratch directory read-only. Claude's gate keeps its reads
inside the scratch directory, and its shell and edits ask and are declined.
Codex threads get no execution environment (`environments: []` on the thread
and on every turn), which removes its shell, `apply_patch`, and `view_image`;
they also start and resume with the shell, image, plugin, and app features
off, so a CLI that ignores `environments` still has no shell, and the user's
own Codex plugins do not load. MCP servers from the user's Codex config run
outside any environment (a `node_repl` server read another repository with
none), and no setting turns them all off, so the driver reads the effective
config and switches each named server off for the thread. If the driver cannot list
the servers, it refuses to start the folderless thread. Those are the person's own tool
servers, so a person may turn them on for folderless threads with the account's **Run
Codex as itself** switch (built), or for one thread with its own-setup choice
(built; see the per-thread switch below).
Such a thread keeps no environment, shell, or image reads, and its
servers, plugins, and apps stay as the person's Codex config has them. A server turned on runs with its own reach,
outside the thread’s filesystem restrictions, and the switch says so. Octant-managed tools (research,
Canvas) are unaffected; they run on the host, not in the provider's
environment.

### Tools off for a folderless conversation

An authenticated local window can explicitly choose **Tools off** at
creation. The host stores `toolsOff: true` on the thread, with no
Project, and keeps that choice and the provider and model fixed on replay.
When the field is absent the ordinary folderless rules apply. The choice
leaves folder and checkout access, Plan, Navigator and Side Chat unchanged.

The local desktop offers **Turn tools off** in a new unbound draft. It
shows only the text field and a model choice for sending. Incompatible
accounts carry a reason. It keeps the restriction across model changes,
navigation and refusals. An unsent isolated draft stays in the window until
sent, discarded or explicitly returned to tools. The ordinary saved-draft
format does not encode this restriction. Reopened threads use only the
dedicated text route. Paired clients cannot send on it.

[Troubleshoot Octant](settings.md#save-diagnostics) uses a separate, in-memory
text draft so it cannot consume an existing composer draft. After review,
Send uses these same local creation and text-turn commands with the chosen
model. The creation request includes the reviewed endpoint digest or an
explicit null for local Ollama. The host compares that precondition with the
current route before writing any event. Only the host-derived binding persists.
An unavailable model permits copying the brief. A failed first send
stays with the newly created Tools off conversation.

The hard boundary, even with Strict off, is the person's decision to send
text without granting any tool or execution authority. Before reading
conversation text or reserving capacity or spend, the host requires an
enabled account on an admitted driver and a verified text model in its
current catalogue. A known context window is required. A model does not
need to support tools. Eligibility never probes a provider or reads a key.

- **Local Ollama** uses the built-in chat protocol at
  `http://127.0.0.1:11434` with a discovered, tagged model excluding cloud
  tags. Existing restricted conversations stay on this path.
- **Direct APIs** accept OpenAI Responses, Chat Completions and Anthropic
  Messages. Respect the configured protocol. Automatic selection uses
  Responses for OpenAI, Chat Completions for compatible endpoints including
  Gemini at `https://generativelanguage.googleapis.com/v1beta/openai/`, and
  Messages for Anthropic-compatible accounts. Use HTTPS outside loopback.
  Only loopback can omit authentication. Resolve one account API key through
  the host broker after admission. No sign-in refresh, ambient credentials,
  redirects, protocol retries or fallback are allowed.
- **Agent runtimes** remain unavailable while their sessions, extensions
  or native tools can run outside this request boundary. Report the reason
  before creating a thread.

On creation the host pins a direct account's normalized destination, protocol,
authentication method and applicable API version with a digest. Never journal
the URL or key. Recheck before reading history, before credential lookup and
again before sending. Changing the destination under the same account ID
requires a new conversation. Tools off still sends the conversation to the
chosen service. The host trusts that service to serve its model and cannot
attest to where or how the service computes a reply.

Each request carries the current message and completed text exchanges from
the same conversation. The service never acquires scratch, loads memory or
hooks, offers built-in or native tools, or passes credentials, attachments,
connectors, browser, shell, files or delegation to a runtime. It opens no
provider session and buffers the response until validated. Never publish
or replay reasoning metadata, provider state or tool calls. An unexpected
tool request fails the turn without exposing any of the reply. A repeated
submission returns the stored turn. Ordinary thread commands, retries, resume,
automatic restart, moves and forks cannot continue the conversation. Use a
new thread for a different choice.

These accounts are Octant Harness's endpoints, so while
[its switch](native-harness.md#the-switch) is off the host refuses to create or
send. An answer already on its way is finished and stored, and a repeated
submission still returns it.

The host accepts `thread.text.createToolsOff` and `thread.text.sendToolsOffTurn`
through the command route for threads without a folder. Older hosts reject these commands. The
ordinary command decoder never accepts them, and omitting the choice on a
later request cannot restore ordinary authority. Even a fully paired device
cannot create or send. The host person's windows and fully paired devices
can read the conversation. Restricted readers cannot find its title or
text through search, navigation or Active Work.

The host rechecks the window, conversation, model and spend ceiling
immediately before dispatch. For direct requests reserve the serialized
UTF-8 byte count plus the output token limit. An active monetary ceiling
blocks a request whose cost cannot be bounded up front. A refusal releases
unused reservations. Record reported tokens, cache counts and charges
against the thread even if the reply is withheld. Rebuilding the usage
ledger never resends a message. Queue recovery, routines, child admission,
external tools, context transfers and background work check the saved choice
before using a thread. A paired browser acting as the host's person shows these
threads read-only. Either the list or the matching thread can confirm Tools
off. Later lists that omit the flag cannot restore write access. The paired
browser waits for the matching thread before offering Share and omits it for
Tools off. A phone or browser cannot
turn an ordinary draft into a Tools off conversation by choosing a model
or leaving out a folder.

<a id="integrations-in-work"></a>

## Integrations and folders

A server the person adds, trusts and enables in Octant can be selected
with or without a folder. Octant runs the server in its own supervised
session and applies the
[MCP session and approval rules](connectors.md#mcp-session-policy).

<a id="work-to-code-promotion"></a>

## Continuing in a linked checkout

When the host detects software work in a thread with a folder grant,
it records a **promotion proposal**. Only the person's explicit approval
creates a linked thread with checkout, worktree and developer tools.
The original thread keeps its authority. The linked thread takes its own
Project's access level and scope under the same rules as any new thread.

## Thread plans

A **thread plan** is the thread's own journaled aggregate of ordered steps, at
most one live per thread, proposed and approved whole. Approval names the
exact revision read; rewriting steps mints a new revision and returns the plan
to proposed. Changing the level, leaving Plan included, never approves a plan.
Steps become work only after approval: before then the host refuses to start,
finish, or drop one, and a proposal claims no progress.

## Rewind and fork instead of edit

**Rewind and fork instead of edit (maintainer decision, 2026-11-01).** Editing a sent
message would change the recorded prompt while the model still holds the
original turn. Every message of a thread instead offers **Fork from here** and
**Rewind to here**. Restoring a marked checkpoint still forks. A thread
can also move back in place. See **Without a folder** below for text-only rewinds.

A **checkpoint** is a marked point (**Mark as checkpoint…** in a message's menu) that copies no thread state, journaled on
its own aggregate (marked, forgotten, restored). Restoring a checkpoint in a thread without
a folder branches through the marked turn. For a checkout, the host creates
a thread on its own worktree at the recorded revision with a fresh delivery
branch. The original thread stays intact. The host requires a recorded revision to mark a checkout.
Forgetting retires the marker and leaves it readable.

- **Fork from here** on a reply forks through that reply, and on a person's
  message through the reply before it; the first message of a thread offers
  none, because nothing comes before it. A fork with a checkout follows the fork rules
  above. A fork of a folder thread stays in the same Project. It carries the
  source's messages and finished replies through that point as text, starts at
  Ask first with no inherited profile, running turn, or session grant, is
  marked when its source is, and leaves the source untouched. The carried turns
  are copied into the fork's own journal in the same unit that creates it,
  each naming the source turn it came from, so every later read is of the
  fork's own turns. Original attachment references retain their source identity;
  bytes are read only for an admitted continuation, as described under
  **Original inputs in continuations** below. Tool steps and changed-file
  records stay with the source. Its first turn on a provider that keeps its own session starts a
  new session with the carried turns as a disclosed text handoff; a host that
  rebuilds the conversation reads them from the copies.
- **Rewind to here** on a person's message removes that turn and every later
  one; on a reply it removes the turns after it. The person chooses
  conversation, files, or both, and is asked once. The question reads
  `preview-code-rewind` first and
  says how many turns leave and which files differ from the checkpoint in the
  working tree or index. On desktop and phone the files changed during this
  thread’s turns are selected by default. Other edits stay in place. This
  includes later saves, other threads’ changes and files the host cannot match.
  A checkout change alone
  never selects a file. The host must also confirm a matching file-change
  event from the turn and the same file version at its end.
  Symlinks and other paths that cannot be restored individually
  count as other edits. **Restore the whole folder** is available even when
  every file matches. It starts off and explicitly warns that it also replaces
  other work. An empty selection never expands to the folder. Conversation
  only remains available, and is what the desktop starts on when no
  file matches. The person can see which files go back and which stay, and why
  when the choice restores nothing. The provider's session is mentioned only when
  the next message starts a fresh one. A runtime
  that copies its session at an anchor is promised a copy only when the last
  kept turn journaled one ([native session anchors](provider-sessions.md#native-session-anchors)).
  Nothing changes until they answer.
- **Files** come back from Octant's own checkpoints: the checkpoint the first
  removed turn captured before it ran, or, past Plan turns that wrote nothing,
  the next one a writing turn captured. A writing turn without a capture
  refuses the files part, as a fork does. The host binds a file rewind to its
  [preview and selected paths](code-worktrees.md#checkout-restore-and-hunk-operations).
  The files part is journaled as an
  ordinary `restore-checkpoint` result under its own operation, so Undo
  restore offers the way back from it, and it runs first: a restore that does
  not complete leaves the conversation as it was. A checkout thread in a Project on
  a registered server takes no checkpoints, a Plan thread writes nothing, and
  a folder thread has no file checkpoints, so each rewinds the conversation only and
  says why.
- **Refusals.** A rewind is refused while a turn of the thread is starting,
  running, or waiting. In a folder thread, a turn a usage limit stopped has
  ended and refuses none. Its files part is refused while another thread has a
  live writing turn on the same checkout root, by the in-place restore check
  above. A conversation-only rewind touches no file, so another thread's
  writing turn cannot conflict with it and does not refuse it.
- **The journal stays authoritative.** Removed turns are never deleted. The
  rewind's own completed result (`thread-rewound` for a checkout,
  `thread.folder-rewound@1` for a folder) is the record that removes them: every
  conversation read, the transcript, a fork point, a handoff, the context plan,
  and export leave out each turn that started at or after the rewind's first
  removed turn and before the rewind was journaled. Replay folds the same
  records, so a rebuilt projection removes the same turns, and a turn sent
  after a rewind is the thread's own again until a later rewind removes it.
  Readers that place files or a copied session by the order turns ran (fork
  and rewind file points, the harness session copy) still read removed turns,
  because a removed turn captured the files the turn before it left. The
  thread's usage figure counts the turns it holds; the usage ledger, the Usage
  dashboard, and spend ceilings still count every turn that ran.
- **Removed turns stop reaching the model.** A session recorded before the
  rewind still holds them, so it is never resumed as it stands. A provider
  that reports `sessionRollback` continues a copy of its own session cut back
  at the last kept turn (`rewind-native-session`): the Octant Harness, whose
  transcript copy is the one a harness fork makes; Claude Code, whose
  Agent SDK copies a session through a message (`forkSession` with
  `upToMessageId`); Codex from `0.143.0`, whose `thread/fork` with `lastTurnId`
  runs on a short-lived process of its own that closes before the next turn
  resumes the copy. OpenCode uses its own fork route. Pi and Oh My Pi
  copy the session file through the anchor entry.
  Each cuts at the anchor the kept turn's completion journaled (see
  [native session anchors](provider-sessions.md#native-session-anchors)) and leaves the source
  session and the files alone. Every other provider
  reports it unsupported in its capability report, and the next turn starts a
  fresh session with a disclosed text handoff of the kept turns (`rewind`),
  journaled before the prompt is sent, as a provider switch's is. A provider
  that reports it still goes back with the handoff when the kept turn has no
  anchor (a turn journaled before anchors were recorded), the folder or mode
  changed, or the copy fails.
  A host that rebuilds the conversation itself each turn rebuilds it from the
  kept turns. With no turn kept the thread starts again as it did at first,
  and a fork's first turn carries its source's conversation again.
- **The composer.** The person's message from the first removed turn returns
  to the composer for editing in every thread.
- **On the phone.** The Android and iOS client offers Fork from here and
  Rewind to here on every message of a thread it can open,
  through the same host routes and commands, and gains no authority from it.
  A paired device's checkout operation is the person's, as a local window's is
  (maintainer decision, 2026-11-12): a fork, a conversation-only rewind, and a
  rewind that puts files back all offered, with the device answering the
  in-place restore approval the host asks under Ask first and Accept
  edits. A phone paired at Full or at Approve and steer confirms that restore on
  its own screen
  ([Remote client authority](remote-client-authority.md#remote-client-authority-and-pairing));
  at Full access the host asks nothing. An unproved phone, Plan
  access, a server Project and changes no checkpoint recorded leave the
  conversation only, and the phone says why. The host refuses every rewind from
  a Read only phone. Without a
  checkout the phone explains that a rewind only changes
  the conversation. The client hides these actions while a turn starts, runs
  or waits, or while the host is stale. The host refuses the same cases. The
  removed message returns to the phone's composer and keeps
  any draft.

- **Without a folder.** The thread has no filesystem or shell authority.
  The rewind dialog explains this
  and offers the conversation only, with no preview read and no checkpoint
  restore, and the command (`thread.text.rewind`) carries only the thread, its
  expected version and the first turn to remove, so provider, model and
  Project scope stay the server's.
  - **Fork from here** uses the branch command (`thread.text.branch`, above and
    below) and keeps its rules: it copies message text and completed replies,
    never the source's session, and starts a new session with a `branch`
    handoff when the provider keeps its conversation in one. On a reply it
    branches through that turn; on a person's message, through the turn before
    it, so the first message offers none. The reply's own Fork control is the
    same action.
  - **Rewind to here** on a person's message removes that turn and every later
    one; on a reply it removes the turns after it, so the last reply offers
    none. It is asked once, in the same dialog, and is refused while a
    response is running, while the thread is compacting, when the thread or its
    Project is not active, on a stale version, and for a turn that is not part
    of the active conversation. Nothing changes until the person answers.
  - **The journal stays authoritative.** The rewind appends one
    `thread.transcript-rewound@1` event, which names the removed turns and carries the
    thread's next version. The projection marks each removed turn `rewound`;
    the turn and its attempts stay journaled. `activeFolderlessTurns` leaves a
    rewound turn out as it does a superseded one, so the transcript, the window
    and its count of left-out turns, context planning, handoffs, mentions,
    subagent context, export, search and the message queue read the kept
    conversation. Replay marks the same turns. A turn sent after a rewind is
    the thread's own again.
  - **Old journals with edits.** An earlier host edited a sent message by appending a
    turn that names the one it replaced (`supersedes`). The command is gone and
    nothing writes that marker, but the field, the fold and the display stay: a
    journal that holds edits replays and shows the same conversation it always
    did, and a rewound edit does not bring back the turn it replaced.
  - **Removed turns stop reaching the model.** A thread without a folder does not use
    `sessionRollback`. A provider that keeps its conversation in a session of
    its own starts a new session with a disclosed `rewind` handoff of the kept
    turns, journaled with the attempt before the prompt is sent, and with no
    turn kept starts as it did at first. A conversation the host holds is
    rebuilt from the kept turns, a harness session that ran the removed turns
    is not continued, and a compaction summary that reaches past the kept turns
    is not reused.
  - **The composer.** The client already holds the removed message, so the
    command returns no text: the person's message goes back to the composer
    above any draft already there once the host has journaled the rewind.

  For a thread without a folder, the host rebuilds the conversation from
  the journal or sends a bounded handoff. Both give the host control over
  the retained turns. Verifying where a provider would trim its own session
  requires a paid live turn.
  Only threads with a folder or checkout use `sessionRollback`.

Rationale: provider-owned runtimes (Claude Code, Codex, OpenCode, ACP agents)
each have their own way back in a session, and a wrong cut would hand the
model a turn the person removed while the transcript says it is gone. Octant
therefore cuts only at an id the runtime itself reported for the end of a
turn, never at a guessed position: Claude Code's copy ends at the last
assistant message the kept turn reported, which its SDK copies inclusively
with fresh ids, leaving the source untouched (maintainer principle,
2026-11-14: a workflow that works in the provider's own app works in
Octant). Codex's copy (from `0.143.0`, maintainer decision 2026-11-19) uses
`thread/fork` with `lastTurnId` set to the kept turn's journaled Codex turn id
on a short-lived process of its own that closes before the next turn resumes
the copy, because Codex leaves the copy loaded in the app-server that made it
and another app-server's resume refuses a loaded thread; older releases, a
changed folder or mode, a missing anchor, and copy failures keep the text
handoff. OpenCode's copy ends at the last assistant message the kept turn
reported. Pi and Oh My Pi copy through the last entry they wrote for that
turn. Each leaves the source untouched. ACP agents report no anchor and keep the
handoff. Rewinding only the
conversation changes nothing but the thread's own record, so it is gated as a
read (it runs in Plan and asks for no approval); any rewind that puts files
back is gated as the in-place restore it performs.

## Thread hierarchy, finish receipts, and Done

Threads form one real hierarchy (Project → thread → linked or child thread).
The host derives each thread's state from its binding. Every list
shows it as Needs you, Working, Finished, Waiting or Paused
([the state table](../../DESIGN.md#colour-roles-and-surfaces)). The optional
[Board](workspace.md#boards-and-integrations) combines folder and checkout threads.
Threads without a folder appear in the shared list, and in the Inbox when they
ask for something. The Board holds none, so an ended one is not in the Inbox's
[Finished list](workspace.md#what-finished-means). The Agents page's
[Active work](workspace.md#active-work) lists what is not settled, in the same
states. Work in progress, questions, interruptions and recovery take precedence
over a historical Done mark, which an idle thread shows as Settled. An idle
thread is ready for another message, even when Git or GitHub is unavailable.

A folder or checkout thread whose latest turn ran to its end is **Finished** on the
Board, in the Inbox and in Active work until it is settled (maintainer
decision, 2026-12-23; [what Finished means](workspace.md#what-finished-means)).
The host derives it as `waiting` with the reason `delivery-waiting`. It says
that the turn ended and nothing more: a reply can finish while the work still
needs attention. A thread that never ran a turn of its own (a fork's copied
turns are its source's), whose latest turn failed, or that was stopped or cut
off has brought nothing to an end and stays Paused. A turn a rewind took away
no longer counts: the last turn the thread kept decides. A coordinator is never
Finished.

**Settle** puts the thread aside, from the sidebar and from a finished thread's
row on those three pages alike ([Finished](workspace.md#what-finished-means)).
**Snooze** defers it. **Archive** prevents
new work until restored. [Thread visibility and completion](workspace.md#thread-visibility-and-completion)
defines when a thread returns. There is no separate Done action.
Clients can still reopen old manual marks. Old commands keep their person-only
authority checks and journal format, including any recorded evidence.
A coordinator or workflow waiting for settlement reads the recorded time
or a legacy mark. A coordinator's
[done-when condition](coordinator-threads.md#host-checked-done-when-condition)
is to leave out a settle an agent asked for; that is not built. Require an
explicit pull request condition for a merge.

A checkout stores the branch, remote and base repository for Git operations.
The host never interprets a prompt as permission to merge. It never treats a
completed turn, clean checkout, commit or opened pull request as completion.
Historical outcome fields remain decodable for replay and older clients.
New clients supply a neutral compatibility value without asking the person
for an outcome. Neither a historical outcome nor this value grants authority.

A lead with a folder or checkout outside Plan may call `octant_report_finished` to say a
thread is finished with proof built by the host (maintainer decision,
2026-11-19). The tool is unavailable without a folder, in Plan or on a child run.
It accepts a summary (at most 1,000 characters) and up to 12 check commands
(each at most 200 characters). The host runs each named check and any goal
criterion check once in the thread's checkout or folder under the thread's
guardrail level (no prompt at Full access, normal approval rules below it),
marks goal criteria without a check `claimed`, and records the observed diff
file and line counts (or `unavailable` when no folder exists). A check passes
only when it ran and exited 0. A check that exited non-zero, was ended by a
signal, timed out, had its approval denied or cancelled, or may have run
without an exit status the host could read fails, and how much of its output
the host kept never changes that. Failing a check whose exit status the host
could not read applies with Strict off; it holds the
[hard line](../architecture.md#hard-lines) "Providers report capabilities
honestly and fail closed": the receipt is the host's proof of what the
provider's agent claims, and a result the host never saw is not proof.
The same hard line requires at least one command to run and every command to
pass. A check that never started is `unavailable` and prevents a new receipt.
Earlier receipts remain readable. The agent can report an obstacle in an
ordinary reply. The person can still **Settle** the thread under the usual
activity checks.

For checkout changes the lead supplies `endToEnd` with a scenario (steps and
expected result, up to 300 characters) and the exact command from the check or
goal list. That command has ten minutes, other commands two. Known changes
confined to documentation, fixtures or tests can use a focused check. An empty
or incomplete checkout comparison still needs a scenario. The host verifies the
exit status. The agent is responsible for choosing a relevant test.

For UI work in either mode the lead sets `endToEnd.ui`, reproduces a reported
failure first where possible, exercises the flow and inspects a fresh capture.
The host also recognizes common view, component, layout and stylesheet paths
from the available Git changes and checkout turn comparison. A successful Browser,
computer or device tool must have returned an image this turn. Git state must
match before and after capture and before and after the checks in the working
folder and every extra folder, including the checkout and individual files
inside untracked directories. A working subdirectory uses an already observed
checkout's token only when Git confirms that checkout is its top level. A
separate nested repository needs its own observation. An unreadable folder
leaves the revision unknown.
The receipt stores the source, never image data, and makes no claim about the
contents.

A nonzero exit, timeout or unconfirmed result requires another run of that
scenario command before a receipt in this turn. A missing command (exit 127)
can be replaced directly. For another typo, the lead names the failed command
in `endToEnd.correctsCommand` and keeps the scenario unchanged. Only a
confirmed nonzero exit followed by a passing rerun of that command can claim a
reproduced failure. A recorded receipt clears the retry requirement for
subsequent work.

If any check fails, nothing is recorded as finished and each failed check returns with the
last 2,000 characters of its output in the same turn so the agent can fix and
report again; outside Strict Octant adds no retry cap and never starts a new
turn on its own. When the evidence is complete, the host journals
`thread.finished-receipt-recorded@1` (`thread-finished-receipt` aggregate).
The receipt appears at the end of the turn, grouped with matching file changes
for a complete, verified checkout result as specified in [Thread view](thread-view.md).
The Review page shows it in full, and its Send back prefills any
failed or claimed items. The board card names the proven check count, without
changing its column and without adding folder threads to **To review**. Any
later file-change journal event marks the
receipt `stale` (ordered strictly by journal sequence) and clears the board
mark. Historical marks can still carry a receipt reference until reopened.
Recording a report never settles the thread. The host can settle eligible
threads after inactivity or after a pull request they own merges or closes.
The [workspace rules](workspace.md#thread-visibility-and-completion) define
the holds for active work, unanswered requests, side tasks and follow-ups.

Each recorded `thread.finished-receipt-recorded@1` receipt also feeds a
rebuildable projection of replayable run cases (maintainer decision,
2026-11-19): the thread's initial request, Project (id and latest name), mode
(`work` or `code`), provider and model that produced the finished report,
host-built receipt, and observed changed-file count (omitted when diff counts
were unavailable). The projection keeps at most the newest 200 eligible cases,
evicting the oldest in FIFO order. Threads marked Leave no trace never produce
a case — neither when marked before the report nor when marked afterwards — and
a purged thread's case disappears on rebuild because thread purge deletes
`thread-finished-receipt` with the thread's other journal aggregates. A
maintainer-only script (`scripts/replay-run-cases.ts`, invoked explicitly via
`bun run replay:run-cases` and never run in `bun run test` or CI) replays
stored cases through the maintainer's own running host and provider account
(or summarizes stored baselines under `--dry-run`) and reports the share of
cases whose receipt was all `proven` (at least one item, every item `proven`,
and not stale).

A saved Done mark on a folder thread locks the thread on the host until the person
chooses **Reopen** or archives and restores it. A window-only lock let a
queued message, routine or child result start a turn anyway. The shared admission check for folder turns
refuses a turn on a marked thread before it
counts as the person re-engaging, whoever sends it: a window or phone, the
message queue, a usage-limit continuation, a child run's result delivery, a
goal round, or a routine. For a turn a workflow claimed, admission also refuses
when an extension the turn resolved is no longer installed, trusted and enabled
(`workflows.md`, The fence). The host also refuses a provider or model change
and a new resume-at-reset opt-in. Each refusal reaches the window and the
phone through the ordinary refusal of that command. Renaming, archiving,
putting away and cancelling a scheduled resume stay open. Nothing owed to the
thread is dropped silently:

- The message queue holds. It refuses a new message, keeps the messages it
  already has with the visible `thread-unavailable` hold, and the person
  resumes or removes them after reopening.
- A child run's result waits, readable on the run, and is delivered as a turn
  once the reopen commits.
- A resume-at-reset that falls due while the mark stands ends as
  `invalidated` with a note on the thread. Held until the thread is reopened, it would
  run at a time the person never chose.

Folder artifacts belong to the Project, not the thread, so the mark does not
lock them; changes from the thread happen in turns, which it refuses. A turn
already running when the mark lands finishes normally.

## Delivery and cloud-account scope

**Delivery (publishing to a user-owned `git-branch` destination, built).** Octant
operates no deployment infrastructure and offers no destination of its own: a
person configures a `git-branch` destination on a Git remote their checkout
already owns (backed by the switchable bundled `git-branch-delivery` plugin or
an enabled `ship-target` plugin), starting disabled until explicitly enabled.
Configured destinations, credential references, and publication receipts are
journaled under `ship-target` and replayed idempotently on restart. Before
planning or publishing, the host observes live Git working-tree cleanliness,
branch `HEAD`, configured remotes, and the latest clean `run-reviewed`
revision; dirty, detached, or unreviewed checkouts and Plan access are refused.
Artifact digests are measured deterministically on disk only after a
host-watched build or repository test run exits cleanly at the exact `HEAD`
revision and are re-verified immediately before push to catch post-build
tampering (`artifact-digest-mismatch`). Publishing requires a short-lived,
single-use, local-window-bound per-act approval tied to the exact target,
revision, and artifact digest — a standing grant never substitutes for one —
and pushes directly without a shell or silent force-push using a bounded
credential handle (`git:host-helper` or a brokered secret reference) that never
leaks into events, logs, or UI. The dock offers Delivery once a destination is
enabled (`hasActionableDelivery`), and the checkout’s Environment panel lets the person
configure destinations on demand. Additional non-Git delivery targets remain
absent until wired with their own artifact observer and per-act approval.

**Machines in the person's own cloud account (built).** Saving a new account
key or creating a machine requires **Settings › Experimental › Create cloud
machines** (off by default). Existing machines remain manageable while it
is off. A cloud machine target plugin creates and manages Ubuntu cloud computers in the person's own cloud
account through a credential reference the credential broker holds, exposing
them as [Server Projects](server-projects.md#machines-in-the-persons-cloud-account)
with suspend, resume, wake-on-open, and confirmed destroy. Boat.dev ships as a
bundled switchable first-party plugin (`octant.boat/cloud-machine`); every act
is the person's, server-enforced and journaled. Octant operates no hosted
machines of its own; an Octant-operated hosted service stays out of scope
([Current Release Boundary](../architecture.md#current-release-boundary)).

<a id="work-fork"></a>

## Fork a folder thread

`thread.folder.fork` creates a folder thread in the source's
Project on the source's provider and model, with a `forkedFrom` origin naming
the source thread and a finished folder turn, and copies the source's turns
through that point as carried turns in one journal unit with its creation,
each with the messages the person sent into it while it ran.
The host checks, as for a checkout fork, that the source's Project is readable by
the confirming window and that every carried turn exists and has settled. A turn
a usage limit stopped counts as settled, and its copy reads as failed, since the
fork has no session for the reset to resume. It refuses a fork on an account
that may start no new thread, as an endpoint while
[Octant Harness is off](native-harness.md#the-switch). The
fork's first own turn on a provider that keeps its own session starts a new
one with the carried conversation as a text handoff (the turn's `handoff`,
reason `fork`), built by the same selector and bounds as a provider switch's
folder handoff and journaled with the turn's acceptance, before the provider is
sent anything; a handoff that cannot be built refuses the turn with its
reason. A fork of a folder thread shares the Project root, so it inherits no session grant,
running turn, or Done mark, and starts at Ask first. A thread forked from a
marked source starts marked (label `work-fork`).

## Turns a workflow owns

A folder thread a [workflow step](workflows.md#work-agent-steps) runs on stays an
ordinary thread: the person can watch it and steer its running turn, and a
message the person queues runs after that turn. The turn itself belongs to the
step's run, and only the run continues it:

- After a restart, continue-after-restart records the cut-off and leaves the turn
  to the run. Continue on the run sends the continuation.
- The person's Resume at reset on that turn is refused, naming the workflow. Resume
  now is an ordinary turn and supersedes the run's continuation.
- While the step waits for the turn's structured output, the thread's output
  belongs to the step: an `octant_threads` `send` with `outputSchema` to the thread
  answers `output-busy` and starts nothing.
- A step that continues a thread running someone else's turn waits for that turn
  to end.
- The person's resume-at-reset command on a checkout turn a run owns is refused as
  `unauthorized`, naming the workflow. The run continues its own turn; a second
  continuation at reset would run the step twice.
- A step's new checkout thread whose creation did not finish (a crash, or a
  rollback that could not remove its folder) is recovered by its thread id
  before the thread is created again under that id, so the new creation never
  meets the old checkout (see
  [Checkouts](code-worktrees.md#repository-identity)).

## Mode and capability invariants

- **The host enforces bindings and availability.** The general thread
  route stays available. Disabling text conversations or folder threads
  hides the corresponding routes and preserves the data. Every client opens
  permitted threads from one list. The saved route selects the compatible
  command and layout. The server checks that route
  against the record's bindings, including when the same ID occurs in two
  older histories. A folder and a checkout share the same
  [guardrail level](approvals.md#guardrail-levels-and-strict). The tools
  and panels each opens with can differ. Moving between bindings requires
  the person's choice.
- **A private working folder belongs to one thread.** New tool-enabled
  threads without a Project request a private checkout, including
  when the first phone message has attachments. The phone retries with a folder
  only if an older host cannot decode the scratch checkout command.
  Existing folder threads keep their original binding
  ([Scratch folders](workspace.md#scratch-folders)). Access follows
  the thread's guardrail level, rooted at that folder: outside it asks below
  Full access, is allowed at Full access, and is refused in Plan; sibling
  scratch folders are outside like any other folder. **Turn into Project**
  drops the scratch mark in place and keeps the same thread and binding.
  A folderless conversation stays folderless.
- **A bound root that became a link is refused.** A folder or checkout turn, its
  agent shell, and a change of working directory start only while the bound
  root (the Project folder, checkout or extra folder the thread works in) is
  not itself a symbolic link. An agent can write inside its own folder, so it
  can remove the folder and leave a link to anywhere in its place; following
  it would hand the next turn file and shell tools somewhere nobody chose.
  This protects the hard line "Authority is checked on the host before any
  side effect" ([architecture](../architecture.md#hard-lines)). A link above
  the root, such as a folder of Projects the person moved to another disk,
  or a parent renamed by case only, still resolves, since an agent cannot
  replace a parent of its own root. When a Project's folder itself was moved and a
  link left at its old path, the person relinks the Project to the folder's
  new place.
- **The same access rules govern folders and checkouts.** A Project
  that supplies only memory grants no filesystem or shell authority.
  A folder thread binds a Project root. A checkout thread binds a checkout
  directory. Any extra folders the person adds receive the same access. By default,
  the OS confines commands to those roots. Access beyond those folders
  asks below Full access, is allowed at Full access, and is refused in Plan
  (maintainer decision, 2026-11-14; see
  [Approvals](approvals.md#approval-policies)). Both run under the same guardrail levels: shell, local
  command-line tools, SSH to the person's own machines, file reads and
  writes, Git, provider-native tools, subagents, routines, and Full access
  are governed identically in both. Folder threads focus on documents,
  artifacts and local tasks. Checkout threads show checkouts and worktrees
  and track the Git branch and remote. Both use the same optional Board.
  A folder Project hides developer surfaces (Git panels, pull request and review
  surfaces, issue-tracker integrations, worktrees and checkouts) until the
  person turns them on for that Project. Defaults may differ for people who
  are not developers, such as plain-language approval prompts in folder
  Projects. The authority stays the same. New threads start at the level the person picked at
  first run (or later set in Settings › Threads › Access), and Plan access is always
  read-only. Below Full access, Octant's
  own tool launches are OS-confined, per
  [Security and authority](../architecture.md#security-and-authority). Outside Strict a
  provider's own sandbox, permission modes and approvals hold the level, with
  Octant's sandbox as the opt-in Strict setting and the fallback
  ([Providers run in their own sandbox](provider-confinement.md#sandbox-and-confinement-matrix)).
  Every driver applies
  the thread’s access level to shell and Git in folders and checkouts, including
  Full access. See [One thread and its bindings](../architecture.md#one-thread-and-its-bindings)
  for the driver requirements.
