# Managed agent runs

[Architecture](../architecture.md#one-thread-and-its-bindings) states the system boundary.

See [Parallel runs in checkout threads](#parallel-runs-in-code) for how reviewed batches will
use managed runs.

## Delegation and managed child runs

A child AgentRun starts when the thread's agent delegates through
`octant_agents`, the one child-run tool, offered to an Octant Harness lead and
to a provider runtime's agent alike. Its operations are `capabilities`,
`delegate`, `status`, `wait`, `steer`, `cancel`, `answer`, and `follow-up`. `steer`
delivers a lead-framed message (`[From parent lead]`, up to 4,076 characters
so the framed text fits the 4,096-character limit) mid-turn to a running child
(rendered as **From parent** in the child tab; for a remote helper, refuses
any non-running state up front and forwards a running helper to the member's
follow-up path), `wait` with a zero
timeout reads a finished reply without blocking, and `wait` over several
`runIds` answers when the first settles (`any`) or every one has (`all`, the
default), collecting each reply once as its child settles. `delegate` may give
siblings one `compareGroup` label (at most 64 characters, journaled on the run)
so the Agents dock shows them side by side; the host groups and never ranks. Either parent harness can
target either child harness. A provider's own native subagents are not
`octant_agents` children: they run where
[Key providers run as themselves](provider-runtimes.md#key-providers)
says, each shown as a child run of its thread.

An accepted local or linked delegation returns its `runId` and a `wait`
object the lead can pass straight back to `octant_agents`. If the lead omits
the ID, only a bare `wait` with an optional `timeoutMs` can use that receipt.
It must be the next call to this tool after the bound turn's first and only
delegation attempt, and the receipt must match the thread's only child across
local and linked runs. The usual ownership, consumption and outside-content
checks still apply. Otherwise the lead can recover IDs with `status` and
wait explicitly. No other operation infers a target.

Every child appears in the Agents surface, where the person can watch, stop,
or resume it, and `cancel` is the agent's way to stop one it started. Only the
thread's agent starts a child, with one exception: the person's click on an
open side-task offer of that thread starts one agent
([below](#a-side-task-the-person-starts)). A thread's agents are shown
under the thread that started them. A
coordinator's workers are threads, and [their graph](coordinator-threads.md#live-worker-dependency-graph)
shows them. Cancelling a child tree goes leaves-up and completes only
once each process is confirmed stopped; an ambiguous outcome becomes waiting,
failed, or interrupted, never completed.

When the tool is offered, every harness gets the same guidance to start
independent work in parallel without waiting for a separate request when
that saves time or improves quality. The lead decides what to split. It
keeps small or tightly coupled tasks together and respects a request to
work alone or use a particular model. A provider's own agents can handle
quick read-only checks when available. Prefer managed children for isolated
checkout edits, dependencies or a different provider or model. Give each a
bounded brief with a distinct scope and expected evidence. Keep one writer
per file, especially in folder threads where helpers share the folder. The tool
lists the roles the mode admits. A text thread offers research, a checkout thread offers
implementation and review, and a folder thread offers all three.

The lead keeps working on its own part, steers existing helpers as the
request changes and waits for the results it needs. A dependency passes
replies between helpers. It does not move changes between worktrees. The
lead reviews the evidence, integrates only within its authority, checks
the combined outcome and reports anything still blocked. These instructions
give no new authority. The host checks every start against the current
settings, including when a provider retained an earlier tool definition.

Rationale: the harness once offered its own `delegate` tool beside
`octant_agents`, with different words (`start`, `collect`) for the same
actions over the same admission, so a Harness lead saw two tools that did
one job. `octant_agents` was kept because it alone could cancel a child, and
because its `wait` answers at once for a child that is waiting for a free
request slot or on a provider limit, where the harness tool blocked until its
timeout and held the slot the child needed. A journal that names the retired tool still replays: its name
stays readable in turn records and approvals
(`NATIVE_HARNESS_RETIRED_TOOL_NAMES`). The host's AgentRun routes read and control
existing runs but create none; the side-task start is not one of them and
admits one child from one open offer only
([below](#a-side-task-the-person-starts)). Reads, the Agents center list, acknowledgements,
and cancellation are authorized per window: the window's own workspace must
currently hold the parent thread on the matching Project, so the center lists
only the runs of threads the window has open. Home asks for the list of the
whole computer instead (`scope=host` on `GET /api/agent-runs/center`): the runs
of every thread in an active Project or with No Project, for the host's own
person alone. An archived thread counts, since archiving it stops none of its
runs. The list opens threads and does nothing more: a run is still read, steered
and cancelled only where its thread is open. Admission (`admitAgentRunControlRequest`) prepares the child's workspace
on the server: a text thread gets a research-only virtual workspace, a folder thread the current
confined Project root and binding revision, and a checkout thread an isolated managed worktree that is confirmed before admission. No client supplies a path, a
receipt, or a claimed `verified` flag. Admission, restart, and replay refuse
stale, expired, foreign-thread, foreign-Project, parent-checkout, unavailable,
or wider-than-parent grants. Whether the agent may delegate is one host
setting, on by default; a stored Ask from the retired "only when I start them"
choice reads as off.

Each checkout child allocation is keyed by its parent and delegation request. Two
sibling requests receive distinct managed worktrees; only the same request can
reuse its verified receipt. The host checks the actual Git worktree inventory
and records the starting commit. Committed revision is the default source.
The person can instead open the parent task's **Worktrees → Agent copies**,
capture **Current edits snapshot**, inspect the included paths, then explicitly
select it for children prepared from that task. Capturing alone does not enable
it. Selecting **Committed revision** clears the selection. Existing children
never change when this selection or the parent's files change.

A current-edits source reuses Git checkpoints, with a separate worktree tree and
index tree, without committing to or changing the parent's branch, files or
staging. Capture enumerates tracked changes and eligible untracked files,
including nested untracked files; ignored files are excluded. Protected changes,
truncated or oversized manifests (over 256 paths), unreadable objects, and an
unstable capture refuse rather than silently copying a subset. A capture has a
thirty second bound and is checked against a second capture and observation.
The selected snapshot is bound to the parent thread, checkout, binding and base
revision; a stale selection must be replaced or explicitly cleared before a
child can start.

Each child records its committed base, snapshot identity and included paths in
its managed receipt and admitted workspace. The parent's child details and the
child's provider context identify the source. Copying preserves staging in that
child's independent checkout. The host journals applying and completed copy
states before admission; an incomplete, failed or interrupted copy refuses
confirmation and execution. It is never automatically reapplied over a child's
files, including after a lost reply or restart. Prepare a new child to recover
an incomplete copy. The checkpoint anchors follow existing checkout retention.
This source choice transfers files, not model attachments.

Provider-owned child reports are read-only observations through the existing
`child-agent-activity` SDK event. Text attempts, folder turn updates, checkout operation
frames, and managed-child conversations retain the normalized facts in their
existing journals or purgeable content. Identity includes the mode, root thread,
optional managed parent, provider instance, session, and provider child ID.
An observation never receives an AgentRun ID, workspace grant, or managed control.
Missing child model or task metadata stays unknown; the lead model is not a
substitute. Status is the provider's last report, not proof of a live process.
Replay is idempotent; conflicting reported identities become unknown, and missing
or circular child lineage is excluded. Each source retains at most 16 observed
children and eight history entries per child, with explicit partial/truncated
history. Parent reads include at most 64 observations. Claude Code, Codex, OpenCode and
Mistral Vibe report their own agents this way ([Child run authority](#child-run-authority)).
Their adapters leave the `nativeChildAgents` capability unset, and their
child-disable and provenance gates remain in force. SDK fixture coverage does not establish
real-provider native-child acceptance.

Child result packets retain at most 16 generations, including the current
generation's availability, immutable execution target and workspace receipt.
The reported summary is a bounded 4,096-character view of the generation's
existing result content. Lifecycle blockers come from recorded settlement facts.
Normalized file-change reports and host-executed tool returns are stored beside
the generation's reply, atomically with settlement, in the same subject-owned
content store. Each section retains at most 32 records and 60,000 serialized
characters; tool output is bounded to 2,048 characters. File paths outside the admitted workspace are omitted and
make the section truncated. Provider file reports are explicitly unverified;
host tool returns remain an unknown check outcome even when their output says
a test passed. No result implies parent delivery, review, merge, or deployment.
Writable managed checkout children capture their isolated workspace before execution
and after confirmed provider teardown through the host's Git checkpoint port.
The same path covers Octant Harness and provider harnesses. The private session
record preserves the original tree and workspace identity across waits and retries
within one generation; a new follow-up generation starts its own comparison.
Git captures include tracked and non-ignored untracked files without changing the
real index, HEAD, or branch. Captures describe observed workspace changes, not proof
that the child alone authored them.

A settled comparison retains at most 128 paths and 65,536 diff characters, with a
120,000-character serialized ceiling, in subject-owned content beside the result.
Comparison captures create no Git refs, so a crash cannot leave pinned source
content behind. The retained diff remains readable after later edits or Git object
collection; collection before comparison can make the capture unavailable. A resumed generation
whose original tree was collected cannot substitute its current midpoint and
reports review unavailable. Waiting generations can advance their snapshot at the
next settlement; completed generations keep their original comparison. Failed
captures invalidate an earlier partial comparison for that same generation.
Review reads accept only the managed run and generation, check current parent and
child read authority, and never resolve a client-supplied filesystem path. Summary
polling carries metadata only. The existing Review surface opens the saved diff
without checkout mutation or parent-file navigation. Text and folder threads, Plan, legacy
sessions without a baseline, and unavailable captures report review unavailable;
a parent checkout is never substituted.
Parent and child scope checks precede reads, streams recheck scope before each
frame, and a parent purge removes all generations' text and evidence. Nested
observations retain the authorized root thread and identify their managed parent
separately. Result reads do not consume or acknowledge delivery.

A parallel review stands in the conversation that started it, as one card named
**Parallel review** that says how many of its threads have started. Each thread
has one row, and its name opens it. When linked threads have checkout outcomes,
**Outcomes** compares the attempts without ranking them. The host reads each branch against its confirmed
delivery base, remote-tracking ref first. Label each path as committed,
uncommitted or both. Count it once per attempt, including when the worktree
has further edits to a committed file. Mark paths shared across attempts
even when only working changes overlap. Sharing a path alone says nothing
about whether Git can merge the branch. Only the latest review for the
current source thread can update the comparison. An unavailable review
shows **Not reviewed yet** without zero counts. If the host refuses a merge
as stale, keep its explanation and withdraw that attempt's result until
the person chooses **Re-read**. Never retry the merge automatically.

The [comparison and merge policy](../../packages/domain/src/parallelRunPolicy.ts)
checks for uncommitted changes first, even with no commits or a clean branch
diff, because a merge would leave those changes behind. Next, zero commits
ahead or Git reporting nothing to merge means there is nothing to bring home.
Show a conflict and an unknown merge result separately. Offer **Bring it home**
only for a reviewed run with commits, no working changes and a clean Git
result. Readiness grants no authority. The host rechecks the run and refuses
a changed branch, base or reviewed head. The base checkout must be readable,
clean and on the base branch. Merging is explicit, approval-gated and
journaled, uses `--no-ff` and aborts an incomplete merge.

Settled managed attempts record active milliseconds and the chosen limit through the existing subject-owned result evidence, atomically with lifecycle persistence. Waiting intervals are excluded. The child detail shows its latest recorded attempt and cumulative recorded time, and labels historical, cancelled or lost-startup gaps as unavailable rather than inventing wall-time totals. Existing cumulative Project/thread ceilings remain independent and authoritative.

A managed child takes its parent thread's Strict value when it starts and
when it resumes (maintainer decision, 2026-11-25; built): a helper of a thread
outside Strict runs as that thread's own provider does, and a helper of a
Strict thread keeps every Strict protection; a value that cannot be read is
Strict. Folder and checkout threads share one capability set, so a folder thread's ceiling equals a checkout thread's. Outside Strict a folder parent's grant follows the folder thread's
level as a checkout parent's does (`authorizeAgentRunCreation`): shell, Git and
network outside Plan, a read-only helper under a Plan parent, and Accept
edits under a Full access thread that keeps its sandbox, whose helper carries
a posture and not the sandbox choice. The level read is the lower of the level the folder
thread's running turn holds and the level the thread stores now, and the
helper is sandboxed when either keeps the sandbox, as a checkout parent is
clamped: a helper never keeps Full access after the person lowered the thread
mid-turn. A parent's grant never lends its kept approvals (`project-default`):
a helper keeps answers for its own session only, so a thread at Full access can
start one. Under Strict a folder parent's helpers
stay approval-gated with no shell, Git or network. An answer
to a helper's request covers that one action, a person's as a reviewer's
(maintainer decision, 2026-12-29), unless its card says that it covers more: a debug
session's covers that session, and wider access for Codex lasts until its turn
ends, as their cards say. Outside Strict, while the host's How long approvals
last is Up to the whole session, whatever the parent thread keeps itself, the
card of a helper whose runtime can keep an answer also offers Allow for this
session. That answer holds until the helper's session ends, or until it next
resumes after the setting became One action at a time, for that kind of
call (what an ACP agent saves itself under its own Always allow is that
agent's). A runtime with no one-call allow gets Deny and Allow for this session
there, and anywhere else its request is refused without a card and a line in the
helper's thread on the computer says why, which the phone does not show. A helper's
turn has no event budget of its own (the fixed 256-event stop is removed). The
concurrency, depth and unfinished-run caps are unchanged.

A managed child's lifecycle moves from Starting to Running once its workspace
is verified and its provider session starts, not at completion. One turn,
from provider acquisition to its terminal event, has a default 120-minute working-time limit, and none by default under a parent thread at Full access (maintainer decision, 2026-11-25, replacing the opt-in of 2026-11-12: a Full access thread's own turn has no such limit). None is **No time limit at Full access** in Settings › Orchestration › Agents (`noWorkingTimeLimitAtFullAccess`), on unless the person turns it off, and absent reads as on outside Strict (under Strict an absent value keeps the minute limit, and only the person's explicit choice lifts it): it applies to a child whose thread has Full access when the attempt starts (a general thread's `executionPolicy` or a folder thread's `access`), never to a child of any other thread, and such an attempt records its working time with no limit. With no limit nothing local ends a child whose provider goes silent after startup: it keeps its capacity slot until it is cancelled or the host restarts, which the setting's description says. The person can choose 1–240 minutes in Settings › Orchestration › Agents before the next attempt; agents cannot change that setting. Retry and Resume each read the current setting and start a fresh timer, never inherit the old attempt's remainder. Provider acquisition and startup each have an independent two-minute readiness bound, so raising the task limit does not enlarge a stuck startup. A turn that reaches its working-time bound
is recorded as Interrupted and releases its capacity. The bound counts working
time only: it pauses while the child waits for a person's approval or answer and
resumes with the remaining time once every pending request is answered, because
a child cut off with its approval card still open lost its work to the person's
pace rather than its own. No separate overall wall-time cap exists, by decision: the working
deadline is the only bound, since a cap that counted a person's wait would
cut off the work it protects. A waiting child keeps its capacity slot until
the request is answered, the run is cancelled, or the host restarts.

Managed children retain a private provider-session cursor and a bounded,
purgeable conversation alongside their journaled lifecycle. A cursor is bound
to the run, provider, model, workspace, context, and authority. Resume uses that
same native session only when the provider supports it and the binding still
matches; it never silently starts a fresh session. Missing or invalid continuity
requires Retry. Restarted conversation views are marked stale until execution
reconnects, and a purged subject cannot restore its session or conversation.

Children on either harness use the host's approval and question stores. Each
prompt identifies its child, provider, and model and is checked against the
live parent and child authority before and after the answer. A child approval
covers that request, or what its card says it covers, never consumes or creates
a remembered lead-session grant, and cannot approve an opaque provider action with Plan access. Cancelled or
expired requests and requests whose transport was lost at restart cannot be
answered. The stack of cards that ask above the parent's composer holds eligible child approvals and questions as one card beside the parent's own requests, one request at a time with keyboard-selectable requests and an Open agent action; nothing that asks is drawn inside the composer. The child's own thread shows the same card for its own requests above its composer; an answer in either place settles both, and the parent thread is where the person is asked first. The parent's agent is told too: `octant_agents` `status` names what each child waits on (`waitingOn`), and every `wait` (which also takes a helper's id as `requestId`, as an earlier wording said) on a child waiting on its person answers at once with `waiting-on-person` and the request id rather than blocking. A `wait` on several helpers, local or on another member, returns as soon as any of them waits on its person: that one as `waiting-on-person`, the rest pending with their replies still owed; the answer's own `status` is `waiting-on-person` whenever any helper in it waits on its person, even when every helper settled. A question whose words pass 16 KiB (a questionnaire may, within its own limits) is named without them (`wordsWithheld`) and marks nothing. The 16 KiB is a quarter of the provider's 64 KiB tool-result limit: a size bound on one tool answer, so several helpers' questions fit in it, not a limit on the helper, and the person's card always shows the full words. `status` holds this host's helpers and those on other members to one budget: room for the least form of every helper waiting on its person, here or on another member, is set aside first (its run and request ids, and its task cut to 200 characters at a whole character, since a task may run to 8,192 three-byte characters and sixteen whole ones would fill the answer alone); the other rows and the question words share what is left, words last. Only past some hundreds of helpers on other members waiting at once do the newest waiting rows not fit; they are left out. Anything left out is reported as cut (`truncated` and the omitted counts). Words left out only for room are named as that, with a line saying a `wait` on that one helper returns them, never as too long. A `wait` on one helper or several answers in one order: whether a helper waits on its person comes first, and its answer always carries its request id and the question's words within their bound, never `result-too-large`; room for every waiting helper's row without words is set aside first, as in `status`, so words go only where they still fit, and the parent is marked only for words the answer returns; a structured output it submitted earlier comes last, in the room left, else is left out (`outputLeftOut`) with a line saying a `wait` once the person has answered returns it. The person answers a withheld question on its card. An approval and a secret question carry no text; a question's prompt and options are the child's words, so the parent is marked before they are handed on, and they stay out when the mark cannot be recorded. A helper on another member whose member names the request reads with its kind and id, and a question's words under the same mark; one whose member names none reads as waiting on a person there, with no id or text. A local helper's question also reaches the parent's agent without `wait`: while a parent turn runs and its runtime takes a note, the question is steered in once, into the turn the host found running (when another turn runs by the time the note is handed over, nothing is steered and the host looks again, so a note is filed under the turn it entered), journaled as `agent.question-steered@1` (a thread reads back its newest 1,000) and shown as one quiet line in that turn; otherwise the host wakes the idle parent with one turn marked `helper-question` (up to 16 questions, the ones the agent can answer first), unless every question in it is one only the person can answer (a secret, or a question set the agent cannot see), since a wake is a billed turn and the person has the card (a question whose words cannot be read just now is kept for a later wake, not dropped), and a question still pending when the turn that saw it (through `wait` or a steered note) ends wakes the parent once. No question wakes the parent twice in any thread (a question a journaled wake already carried is never told again, even beside a new one), nothing is told after it settled or for one asked before a restart, a checkout turn under the provider's own reviewer is never steered, and only the host may claim the mark. A checkout wake counts as told once its turn journaled the mark, however that turn ended. The note is labelled as from the host, not the person, as side-task reports are. It frames the helper's words with every angle bracket and ampersand escaped, so no spelling of a tag closes the frame and the card shows the words as written; shows the helper's task on one line, escaped as the words are, so it can neither pass for a host line nor close the frame, and a folder helper's redacted of paths and links, as its card does; shows a question set's question and option ids with the JSON its answer takes; and cuts any one question at 8,000 characters, at a whole character and never inside an escape, saying so and pointing to `status` or the card, as a size bound on one note (a 17th question waits for the next wake). The parent is marked once per question until the person clears its mark, and again when the words are shown after that, and only when the question's words are shown: a secret question, or one that stopped waiting, marks nothing, and under Strict a helper that read nothing from outside leaves the parent unmarked, as its reply does. It is marked just before a steered note reaches its runtime, or just before the wake turn journals, so a wake refused earlier marks nothing, and a wake whose mark cannot be recorded is refused and offered again. A wake is not the person re-engaging: it keeps a snooze, as a report's turn does, and a wake turn that fails ends the snooze as a failed report's turn does, so the person learns of it, and it waits while the parent is marked Done under any binding, since a turn then would reopen the thread, and while the parent is archived under any binding, with no timer running: the change that frees the parent offers the question again while it still waits. A wake deferred for any other reason is tried again later without rereading the thread's history. An approval never reaches the agent this way. The parent's agent may answer its own helper's question that is not a secret with `octant_agents` `answer` (`runId`, `requestId`, `answer`), recorded as the agent and trimmed of space at either end as the card trims it (an answer that still fails the journal's answer check is `invalid-answer` and leaves the question waiting); there is no ask outside Strict, and under Strict the person is asked first, only once the host has found the parent's provider to send the answer to; when it finds none, `answer-unavailable` says the question still waits on its card. An answer puts the agent's words into its helper as a follow-up does, so it meets the follow-up's gates through one check: with subagents off in Settings, the parent paused, or the parent marked as having read outside content under Strict below Full access, it is refused with a reason saying the person answers on the card, and nothing is asked, since the card already asks. Each is a setting or stop the person can lift (Settings, the pause, the level), so none needs a hard line. A host draining before an update holds only new turns, and an answer ends a running one. The helper reads the parent's mark live, as after a follow-up. A question set takes only its own JSON answer (one entry per question, by the ids `status`, `wait` or the note shows); any other answers `invalid-answer` with that shape, before the person is asked under Strict. A folder helper's question set whose ids folder threads cannot show is left to the person's card: `answer` refuses it with `question-set-withheld`. An approval's id answers `request-not-found`, because Authority is checked on the host before any side effect and a permission stays with the person; a secret question answers `secret-question-forbidden`, because Octant never journals a secret value and an agent never sees one; another thread's run answers `run-not-found`. It reads and answers the same authoritative pending IDs as Agents, names the child, provider/account and recorded target folder, and disables responses on a failed refresh or lost connection. A paired device receives a restricted child-request view with only eligible approvals and questions; parent sessions, turns, tool results, tasks, steering and follow-ups are never included. It may read and answer only requests from a child execution admitted by that device's own turn, approve once or deny (an ask whose runtime has no one-call allow is marked `host-only` in that view, so the device's card offers Deny alone and says to allow it on the computer, and an allow it sends anyway is refused); another device's, a local window's and host-owned executions remain unavailable. Admission and explicit Retry/Resume bind the execution to the authenticated scope; reads never transfer ownership, restart loses live ownership, and live parent/child authority is rechecked before the response can run. Settings, launch, pause, steering and remembered grants gain no remote route. That restricted view is for devices other than the host's own person: a device the person paired at Full steers a running Octant-managed child (`POST /api/agent-runs/steer`) and messages a provider subagent (`POST /api/agent-runs/observed/message`) through the routes and checks a window uses ([Mobile maturity](mobile-maturity.md#exists-today); (maintainer decision, 2026-12-13)). The same
request is a Needs you row naming the parent thread and the child (see
pending requests across threads); the row has one action, which opens the parent's
Agents tab on that child, and no way to answer.

Live child steering is optional on a provider connection. Claude Code delivers
a mid-turn user message into its active SDK session while preserving offered
app tools; Codex uses its current-turn steering command; Octant's harness
inserts a note after a complete tool-results step or response and persists it
before acknowledging delivery.
An ACP agent whose profile steers (Google Antigravity) takes the note as a
second `session/prompt` on the running turn
([Provider runtimes](runtime-acp.md#approvals-kept-for-the-session-and-steering)).
Only notes retained in the fitted provider request are recorded and acknowledged;
notes omitted to fit the context limit are refused.
Unsupported steering is reported as such; a saved note alone is not evidence
that the running child received it.

[Agent mentions](thread-view.md#choosing-a-subagent-model-in-a-prompt) are
instructions for the lead. For each requested helper it checks the named route
with `capabilities`. A model fixes the provider instance and model, with
optional reasoning. A provider alone leaves the model open within that
profile. A computer fixes the linked member and destination Project for both
`capabilities` and `delegate`. Use those IDs together and resolve the profile
on that computer. Report unavailable choices without substitution. Respect
dependencies in the request, including a review before a build. Text never
creates a run or extra authority. The creation checks apply again at launch,
including the parent profile's tool allowlist for new delegations. An existing
helper keeps its lifecycle controls.

Delegation resolves explicit provider/model selections against the parent's
current eligible catalog, including Project policy and supported reasoning
values. Every child carries Octant's tools, so a target's model must carry them
on every runtime (provider-wide support, Verify tools, or `mixed` for a child
at Full access) before it is advertised or admitted (`modelCanTakeDelegatedWork`).
Rationale: an ACP agent without negotiated tools, or OpenCode below Full
access, was advertised and then refused at start with `tools-unsupported`.
At start a provider the host has no current reading of, such as after another
session of it died, is not refused: the host reads it again while the child
waits for a request slot and starts by itself, never without its tools.
`capabilities` also lists every configured provider it leaves out, including
disabled accounts (`disabled`, `not-ready`, `tools-unsupported`, `project-policy`,
`helper-runs-refused`), accepts an optional case-insensitive `search` filter across
provider profile names, IDs, driver kinds, and model IDs/labels (bounding model
lists to 25 per provider with `omittedModels` when `search` is omitted), reports
the parent's `inheritedProviderInstanceId`, `inheritedModelId`, `inheritedReasoning`,
and `inheritedOptions`, says in `targetSelection.unnamed` what a helper that names
no model runs on in this thread (`model-roles`, `thread-model`, or `picked-model`
with `pickedModel` naming the one account, model and reasoning level the person
picked for this thread's agents; `roleSlots` is true only for the first), and
exposes full per-model `options` (`effort`,
`thought_level`, `thinking`, `reasoning`, selection enums, and boolean toggles).
Explicit `delegate` targets accept either an exact `providerInstanceId` or a unique
case-insensitive profile `displayName`, plus validated per-model `options` (including
`{}` to clear inherited options). With `member` (and optional `projectId` and
`isolation: "worktree" | "shared"`), `capabilities` queries `POST
/api/computers/threads/capabilities` on a directly linked computer and `delegate`
launches and tracks an occurrence-bound remote helper there through Direct Computer
Link thread actions (`thread.member-action-sent@1`), supporting `status`, `wait`
(single `runId` or mixed local/remote `runIds`), `steer`, `follow-up`, `cancel`,
and non-secret `answer` with outside-content marking and framing. A provider that can answer counts even when its catalog is
degraded (a Foundry deployment its models route does not list); a direct
endpoint model is a target only once its tools are verified. With no explicit target, what
runs the helper depends on the thread (maintainer decision, 2026-12-23). In a
thread that reads as a coordinator and in a worker a coordinator started, both
harnesses use the same role-to-slot mapping and host/Project model slots
(Settings names them model roles: Planner, Scout, Quick edit, Builder, Hard
problems, Reviewer, Sees images and Small jobs, with Advisor kept as it was).
In any other thread, a text thread and one a routine started included, the
helper runs on the thread's own provider, model and options, judged by an
explicit target's checks, and is refused with the reason when it cannot run:
no role is walked and nothing falls through to one. The person's
**Agents in threads you start** in Settings › Orchestration (**Thread's
model**, the default, or **Model roles**) routes those threads'
helpers by the roles too. The host decides this at each helper start from its
own records: whether the thread reads as a coordinator, the worker lineage it
recorded when a coordinator started the thread (kept after that coordinator
stops coordinating), and the saved choice. No tool input or client value
reaches the decision, an explicit target wins in every thread, and a helper
that names a role (`modelRole`, below) is routed by that role in every thread
([Model endpoints: Model roles](model-endpoints.md#model-roles)). With
**Choose agent models per thread** on, a thread a person
started may carry its own choice, set in its model picker's
[Agents row](thread-view.md#agents-row), and the order at a helper's start is
then: an explicit target, a named role, the thread's choice, and last
**Agents in threads you start** (maintainer decision, 2026-12-23). The
thread's choice is the thread's model, model roles, or one picked model. A
picked model stands in for an explicit target the agent did not give: it is
judged by an explicit target's checks, the helper's reasoning level is the one
the agent asks for or else the picked one, and like an explicit target it
journals no route decision. When it cannot run the helper the delegation is
refused with `delegate-picked-model-unavailable`, naming the model, its
provider and the check it failed, and no other model is tried. A coordinator
and a worker never read such a choice, and a stored one is not read while the
switch is off. Where roles
route it, a helper
with no explicit target runs on any enabled provider's model, as one with an
explicit target does (maintainer decision, 2026-12-23): the walk of the role's
models judges each by an explicit target's checks (its provider ready, allowed
by the Project's policy, carrying Octant's tools at the helper's level, and the
model offering the reasoning level asked for) and steps past one that fails,
with its reason in the journaled route decision. Octant Harness's own rule,
which skips a model the harness cannot run itself, does not apply, since a
helper is a managed child run on its own provider's runtime
([Model endpoints: Model roles](model-endpoints.md#model-roles)). An unconfigured route inherits the
authorized parent target on any provider, judged the same way; a configured but unavailable or disallowed route does
not bypass its settings. Either way the thread's own model is journaled as an
`inherited-parent` route decision that names the job's role as the one that
chose nothing. When no model can run the helper the delegation is
refused (`delegate-route-no-eligible-candidate`) with each model and the check
it failed, and the agent may name a model. The selected target and routing decisions remain
visible. Off, paused, and unauthorized parents cannot start helpers. A parent
that read outside content can: at Full access delegation is not refused and
the mark follows into the child; outside Strict it is not refused at any
level but Plan; under Strict below Full access the person is asked once
per thread, under every binding, and their yes is journaled for the thread
(`thread.standing-answer-recorded@1`, erased with the thread), so later
helpers start unasked and a waiting helper is kept; Plan stays refused
(maintainer decision, 2026-11-13). The level is the one the turn runs at.
Built: a checkout thread asks in the thread's tool approval; a text or folder thread
asks through the host's single-use approval card on the thread (class
`agents.delegate`), which every thread's composer shows, ended with the tool
call that asked; a folder routine run, which nobody can answer, still refuses.
The reviewer at Auto does not answer in the person's place.

`delegate` also takes one optional `modelRole`, the id of a model role, and the
host then picks the helper's model from that role (maintainer decision,
2026-12-23). It resolves the role's list with the walk a routed helper takes:
the Project's choice for the role, then Settings'; the main model first; a
fallback when the main one cannot run the helper; the role's breaker and
cooldowns; each model judged by an explicit target's checks; and a journaled
route decision naming the role. A role with no models resolves as an
unconfigured role does: Builder's list, then the thread's own model. It works
in every thread that can start a helper, one where model roles otherwise route
no helper included, because the call names the role. It only picks the model:
the helper's `role` still decides what the helper may do, and mode, admission,
level, worktree, limits and the outside-content rules are unchanged. A helper
may name Scout (`task`), Quick edit (`quick`), Builder (`default`), Hard
problems (`deep`), Reviewer (`slow`) and any role of the person's own, by its
id. Sees images and Advisor do other jobs and Settings hides Planner and Small
jobs, so those four ids read as unknown; a
[review flow](review-flows.md#modelrole-on-delegate)'s check is never offered
them either, from the same list. Three refusals carry a message the agent can
act on:

- `delegate-model-role-unknown`: no role a helper may name has that id. The
  answer lists the ids that do, in `modelRoles`.
- `delegate-model-role-conflict`: `modelRole` came with `providerInstanceId` or
  `modelId`, or with a linked computer (`member`), because a computer's model
  roles never cross a link. Nothing is sent to that computer.
- `delegate-model-role-asks-first`: the role the walk reads has **Ask before
  using** (the named role, or Builder where the named role has no models), so
  no helper starts on it unasked. The message tells the agent to tell the
  person; no approval card is raised.

A role none of whose models can run the helper is refused with the route's own
codes, as a helper with no named model is. `capabilities` lists `modelRoles`
beside `roles`: each role a helper may name, with its `id`, its `name` as
Settings shows it and `ready`, true when a model the role resolves to can run a
helper now at the default helper level. Readiness is judged as `delegate`
judges the role, apart from **Ask before using**, which `delegate` answers with
its own refusal. An answer for a linked computer (`member`) lists none. The
tool's help says to pass `modelRole` when a review flow's stage names it and,
in a thread a person started, only when the person names the role, as it passes
a model only when the person tags one.

A finished child's result reaches its parent as a queued delivery turn, or,
while the parent's turn is running on a runtime that steers (Claude Code,
Codex, the Octant Harness, an ACP agent whose profile steers) and the result fits the runtime's note limit, as a note steered into
that turn (`steer` with `source: "agent-result"`). The parent is marked as
having read outside content before either, and its approval gates read the
mark live, so later tools in the same turn act marked; a checkout turn reviewed by
the provider's own reviewer is never steered, because that reviewer was chosen
while the thread was unmarked. A steered result settles as delivered with
detail "Steered into the parent's running turn." and is journaled as
`agent.result-steered@1` on its own aggregate (the thread, the running turn's
key, the delivery mark and the framed text), so it never moves the turn's or
the thread's version. Turn reads attach it as
`steeredResults`, once per run generation, and the transcript shows the
child's result after the turn's reply and says that it was delivered into the
running turn; it shows on the next read, not as a stream frame. The thread
purge erases it with the thread, as every aggregate whose payload names the
thread. A crash between the steer and the record leaves the result delivered
without a card.

A subagent the provider runtime started itself is observed, never managed. Its
controls are Stop and, for Claude, Background and a message (below). Stop is offered (`control: "stop"`) only while the thread's
running turn holds a connection that stops one child alone
(`ProviderConnection.stopChildAgent`: Claude through the SDK's task stop,
OpenCode by aborting a child session that runs under the turn's own session)
on that child's provider instance and session. `POST
/api/agent-runs/observed/stop` checks the window as the summary read does and
finds the child only among the observations that window may read; Codex
(an interrupt on a subagent thread is unverified) and ACP (no protocol call)
report it unsupported. A running Claude subagent also takes Background and a
message (`steering: ["background", "message"]`, offered only where the
running turn's connection has `backgroundChildAgent` and
`messageChildAgent`): `POST /api/agent-runs/observed/background` asks the
runtime to background the one `Agent` call that started it (the SDK's
`backgroundTasks(toolUseId)`), so the parent's turn goes on while it runs,
and `POST /api/agent-runs/observed/message` queues the person's text (at
most 4,096 characters, eight waiting per subagent), which reaches the
subagent once as added context on its next tool call's `PreToolUse` hook,
matched by the hook's `agent_id`, which Claude Code uses as the subagent's
task id. Both take Stop's checks; the private listener forwards the message route, not Background, to a device the host's own person paired at Full (maintainer decision, 2026-12-13); a subagent that makes no further tool call
never reads a queued message.

A provider-started subagent carries what its runtime reports and nothing it
does not: its model (Claude from the subagent call, Codex from the spawn call,
OpenCode from the child's first reply; ACP names only an agent profile), a
final summary of at most 2,048 characters when it completes, and token usage
(input and output for Codex and OpenCode, a total for Claude, none for ACP).
The summary is shown to the person only and never added to the parent's
context, so it changes no outside-content mark. A helper on a linked computer follows
the same rule, and the same answer covers it (maintainer decision, 2026-11-13;
[Messaging between computers](hub-and-spokes.md#messaging-between-computers)).

Parent conversation context is opt-in and fixed at admission. A text thread uses its
admitted conversation; folder and checkout threads expose bounded accepted prompts and
completed replies with source attribution, provider/model identity, taint, and
omission metadata. Folder/checkout selections contain at most 24 blocks of 4,000
characters, including metadata. Reasoning and tool bodies are excluded. A
foreign, changing, or incompletely read selection fails closed. A checkout or folder
parent's own running turn is readable: its accepted prompts are selected and its
unfinished reply is disclosed as omitted. The selection is read before a child
workspace is allocated, so a refusal names the reason (for example, no readable
messages yet or a conversation that changed during the read) and leaves no
worktree behind.

When parent context includes original user attachments, admission captures at
most eight immutable input references (32 MiB in all), including source mode,
thread and attachment identity, media type, name, length and digest. These
references share the purgeable context snapshot; the journal records only the
input count and preserve/text-only policy. The destination's observed native
attachment capability and model modality must support every selected input.
Missing source metadata or unsupported input refuses creation; the caller can
choose another model or explicitly request text-only context. A waiting pool
route checks the eventual target before provider startup. Execution re-reads
exact bytes, verifies their digest and source lifecycle, and refuses the whole
send if any required input changed, disappeared or was revoked. Restart uses
the same recorded selection. A native follow-up verifies the selection without
appending duplicate original inputs to the retained session. A separate input
receipt distinguishes original user inputs from the coordinator's brief and
report, both in provider context and the child's conversation view. Deleting
the parent destroys its manifest together with its derived conversation.

Finished siblings currently owing a result to the same parent can be delivered
in one ordinary parent turn, capped at 16 members and 32,768 prompt characters.
Delivery does not wait for every sibling to finish. Each member's identity and
result generation are validated and journaled on the receiving turn; replay
settles only those members. Actual fallback provider/model attribution is kept.
The delivery service serializes work per parent and defers while it is busy.
A text delivery names the parent at its thread aggregate's head version, the
version text admission checks, and a refusal that only says the parent is
mid-turn or moved on is deferred and retried, never journaled as a failed
delivery. Delivery runs as the host, under the same per-process host scope a
[routine](routines.md#routines-and-the-automation-center) runs under, never through a window: a
child's result reaches its parent with no window open, and an open window lends
it neither identity nor Project binding. Admission still rechecks the parent's
Project access (an inactive checkout Project refuses and the delivery fails), mode,
and posture as for any turn. A folder delivery waits while folder threads are turned off,
since no window stands in for the visibility switch, and lands once folder threads are back on.
A parent whose account waits for [Octant Harness](native-harness.md#the-switch)
is waited out too, never failed: the result lands once the harness is on or the
thread has a model that runs. A text parent's pool or fallback on another account
takes it meanwhile, as it would a message.
Every turn the host starts in a folder thread (a child's result, a side task's
report, a helper's question, a usage resume, a goal's next round) names the
thread's own working folder and directory, through `folderTurnAuthorityFor`, so
admission does not take it for a changed folder. A refusal counts as mid-turn
only while the parent is busy or has just changed. Any other refusal that a
retry meets again is a hold: the summary carries it as `resultHeldBecause`, and
the agent's row and page say that its result has not reached the thread, why,
and that Octant keeps trying.
A folder delivery turn is journaled as the host's `system` actor, and any
approval it raises reaches the Project's local windows and the person's paired
devices, the way a routine's does. A child that ends without a reply
(failed, interrupted, or cancelled)
reports why on the managed `wait` and `status` answers and in the delivered
outcome line: its journaled reason, redacted with the diagnostics rules and cut
to 512 characters. Once `wait` has reported that outcome, it counts as handed
back, so no delivery turn repeats it.

A helper the thread started on another linked computer is not a managed run, but
`octant_agents` reads it the same way: `status` lists it under `remoteChildren`
(request id, member, last reported state) for the thread that sent it and no
other, and `wait` takes its request id in `runId` or `runIds`. `wait` asks the
member at most every 5 seconds within its deadline (`timeoutMs` 0 asks once)
and returns the result framed as outside content, only after the parent was
marked as having read it; no mark, no text. A failed or cancelled helper
answers its state and, once reported, counts as handed back, so no turn
repeats it; a member that does not answer reads as still running in fixed
words. A result larger than one tool answer is read in pieces: `wait` returns
as much as fits, framed, with `nextOffset`, and a later `wait` with that
`offset` reads on; an offset past the end is refused and reads nothing. It
counts as handed back once the last piece is read, and every piece stays
readable after a delivery turn carried a cut copy. `cancel` takes the same request id and stops the helper on the other member;
a member that cannot be reached, or that does not yet know a helper still
awaiting its acceptance, answers `cancel-pending`: the helper will be
cancelled once the member answers, and may start and run briefly first; the
same `delegate` again is a new request, never a resend of the cancelled one. `follow-up` takes the request id and a
`message` with no `expectedVersion` (the message and an answer are sent
without the whitespace around them); it passes every gate a `delegate` to a member passes, judged when it is
sent (Subagents on, not paused, outside content answered for, folder threads on here for
a folder helper, the parent's mode, its Subagents authority, the refusal of a
personal sign-in, a paused or `recovery-required` session), and the helper's
turn never runs above what the parent holds now (`authority-above-parent`). It
is steered into the helper's running turn, framed as this agent's words rather
than a person's there, or starts a new turn on a finished one that reports back
under a new request id; a thread the member's person closed is never reopened
(`thread-closed`). Only a new turn needs room among the member's open
delegations; a member with none answers `too-many-open-delegations`, and
nothing started there. While the member reports its helper waiting on its
person, `status` and `wait` name the request's kind and id, and for a question
that is not a secret its prompt, options and question set (as the member's mode
shows it), and the parent is marked only for words the answer in fact shows,
once the budget has decided. Those words meet a local question's 16 KiB
bound and share the answer's one running budget with this host's children, so
no waiting helper's request id is dropped, local or remote. The
parent is marked once per question, and only for a question whose words are
returned: `status` filtered to one `runId` marks nothing for the others, and
a child waiting on an ended helper waits on nobody. `answer`
takes the request id in `runId` and the question id, under the same rules as a
local helper's question (no ask outside Strict, at most 16,384 characters, a
question set only in its own JSON shape, a set the member withheld
`question-set-withheld`, an approval `request-not-found`, a secret question
`secret-question-forbidden`; `invalid-answer` names the question set's JSON
shape only when the question is known to be a set). Under Strict, a text or folder
parent asks the person in the answer class, never the class that starts a
helper, and a checkout parent through its own runtime's ask, which remembers no
grant; either asks only after the
host found the question it would answer, reading it from the member when it
does not hold it, so nobody is asked about an answer that cannot be sent. A
member on a build that takes shorter answers, or an answer too large for the
member's route once encoded, answers `answer-too-long` with its limit. An
answer resent after a lost reply answers `answered` as the first did. Another thread's request id answers
`run-not-found` before anything is sent
([Messaging between computers](hub-and-spokes.md#messaging-between-computers)).

Its result also reaches the parent unasked, as a local helper's does. Once the
host records a remote result, or hears the helper failed, it starts one
delivery turn in the thread that sent it, as the host, at the parent's own
level, with up to 16 results in one turn inside the same 32,768-character
bound; each result is cut inside its frame, at a line naming the offset
`wait` reads the rest from. A failed helper delivers a fixed
notice with none of the member's words; a cancelled one delivers nothing. The
turn carries a `delegation-result` mark naming its requests, which only the
host may claim, and only for requests that thread sent whose result is still
owed; the refusal protects the hard line that authority is checked on the host
before any side effect. Admission marks the parent just before the turn is
journaled and settles each result as delivered once it is, in one step, so a
result `wait` handed back first is never delivered again, one result never
starts two turns, and a turn that fails to journal leaves every result owed. A
parent mid-turn, compacting, marked Done, archived, in a mode turned off, or
with its delivery history being rebuilt waits, as does every other refusal its
admission gives (a provider its Project's policy disallows, a folder that is
not mounted), since a person can change each; it is retried on its next commit
or after 30 seconds, and nothing is steered. The turn
keeps a person's snooze, as a side task's report does
([Workspace](workspace.md#thread-visibility-and-completion)), and ends it early only when the
turn fails. A turn
refused because `wait` took one of its results meanwhile is offered again at
once with the rest. Only a parent that no longer exists settles the results
as failed, without a retry. The marks journaled on the parent's turns
decide what was delivered, so a restart that lost the sender's note starts no
second turn.

A completed managed child accepts an explicit follow-up through either
delegation tool or the Agents views. The caller supplies its current version
and a bounded message; native resume support, saved identity, current authority,
workspace, capacity, and spend are rechecked. Both tools and the UI revalidate
the saved provider, model, and reasoning against the parent's current eligible
catalog, including after asynchronous workspace preflight. Checkout workspace ownership and the
saved physical identity are verified asynchronously before a new generation
starts; current version and exact-window authority are checked again after
that wait. Execution preparation reserves spend and provider capacity before the
lifecycle commit, and releases both when the commit or host admission refuses.
A synchronous admission refusal leaves the completed generation, prior result,
and follow-up draft unchanged. An accepted execution binds its window before
provider acquisition. One accepted completed-child follow-up is staged in its
private session record before the lifecycle commit, bound to that session and
the next generation; an uncommitted future generation cannot replay it. Recovery
resumes an unsent message verbatim. A provider failure before sending that message
interrupts the generation so Resume can recover the accepted input in the saved
session. The record is marked uncertain before send
and cleared on confirmed completion; an uncertain delivery refuses automatic
resending and asks the caller to inspect the retained conversation. This is one
continuation input, not an editable work queue.
The child keeps its identity and conversation, while a new result generation gets its own delivery and
acknowledgement. Legacy delivery marks cover generation 1 only. A cancelled
child cannot continue, and unsupported continuation never becomes a silent
fresh start. The prior result must first reach its parent or be explicitly
collected; a refused follow-up keeps that result available. Status reads do not
consume replies. Only complete replies that fit the tool response bound are
consumed, by `wait`. Under Strict a reply `wait` hands back from a child that
was itself marked marks the parent as having read outside content first, as a
delivered reply does, because the child may relay what it fetched; a reply from
an unmarked child leaves the parent unmarked, and a child whose own mark cannot
be read counts as marked. Outside Strict every reply `wait` hands back marks the
parent, which adds no ask there. A mark that cannot be recorded keeps the reply
owed (maintainer request, 2026-11-12, scoped to Strict on 2026-11-22).

Managed Claude children persist the identity written by the adapter in private,
purgeable child content, bound to the admitted child and saved session. This
contains no credentials and is removed with parent content or provider removal.
The existing adapter still verifies the exact identity and native history;
a saved cursor alone cannot reconstruct missing proof.

Children can form a dependency graph. A run admitted with `dependsOn` (up to
eight existing sibling runs of the same parent thread) parks as Waiting under
`waiting-on-dependencies`: it holds no capacity slot, the capacity queue never
starts it, and a restart leaves it parked. `AgentRunDependencyScheduler` asks
the orchestration service to settle it on every committed status change, when
the parent thread's harness session is resumed, and once at boot, through the
pure `decideAgentRunDependencies`. When every dependency completed, the run
starts (or joins the capacity queue if no slot is free) and receives each
dependency's reply as a context block; a reply that is gone fails the start
closed. A ready run is held instead while its parent's harness session is
paused or `recovery-required` (the same rule that refuses a new `delegate`
operation),
and a restart never starts one on its own: every run already parked when the
host boots stays parked, even once its dependencies complete, until a person
resumes it or the parent's session is resumed, by a person or by the host as it
continues the parent's cut-off turn
([Continuing after a restart](workspace.md#continuing-after-a-restart));
a person's resume of the run
itself is refused while the parent's session is held. The same hold keeps a
child queued for room under the subagent limit or for a free request slot from
starting while the parent's session is paused; a restart has already
interrupted such a child, so resuming the session does not restart it.
Resuming the session lets each held child start, and meanwhile a person's
Resume of a child waiting on siblings or for room is refused with "resume the
parent first". The hold lives in the
orchestration service and is rebuilt the same way at every boot. A dependency that failed or was cancelled fails
the dependent without running it (`dependency-failed: <id>`); an interrupted
dependency does not, because a retry can still complete it. A run cannot be
admitted on a sibling that already failed or was cancelled, and since only
existing runs can be named, a cycle cannot be expressed.

How many children run at once is the person's setting
(`AgentRunPolicySettings.concurrency`: per thread and on the host, defaults 4
and 8, each at most `MAX_AGENT_RUN_CONCURRENCY` = 16), further bounded by
[local work resource limits](host-lifecycle.md#local-work-resource-limits). Run slots enforce it at
start: `createInMemoryCapacityPort` counts reservations per thread and per
host, reads the limits on every reservation, and reports which limit is full;
the capacity queue skips a waiter whose own thread is full so another thread's
waiter can take a freed slot, and one whose parent's harness session is paused
until that session is resumed; a person's resume of such a waiter is refused
meanwhile, as for a run parked on dependencies. A parent session is
`recovery-required` only after a restart, and restart reconciliation has already
interrupted every capacity and provider-slot waiter, so resuming that session
restarts none of them; only a run parked on dependencies is still held then,
including one whose dependencies had finished but which found no free slot, since
it stays parked on its dependencies until a slot frees. A run waiting on dependencies or a slot holds no
slot, and neither does one waiting for the provider to take another request
([Provider capacity](provider-usage.md#context-and-usage-accounting)). Admission separately caps unfinished children (any active status,
waiting included) at 16 per parent and 32 per host as the runaway guard.

### A side task the person starts

One click by the person on an open side-task offer of a thread starts one
agent of that thread (maintainer decision, 2026-12-24). It is the one exception
to the rule that only the thread's agent starts a child, and it is no general
creation route: the side-task start
([Native harness: side tasks](native-harness.md#side-tasks)) admits a child
only from one open offer the thread's own model made, one agent per offer.
Rationale: the objection to a child a person starts is that no agent is there
to take its result back; a side-task agent has one, since the offering
thread's agent wrote its brief and receives its result.

The click starts nothing the thread's own agent could not have started at that
moment. The run goes through the same admission (`admitAgentRunControlRequest`)
as a `delegate` that names no level, provider or model: the mode's default role,
the ordinary role route, and the thread's current level, so a Plan thread's
side task starts a read-only agent. It meets the same gates: Agents off in
Settings, a paused or `recovery-required` session, a provider or profile that
refuses helper runs, the concurrency and unfinished-run caps, the
outside-content gate, and the window's authority over the offering thread.
Where the outside-content gate would ask (under Strict below Full access, a
thread that has read outside content), the side-task card asks the person the
same question in the same words, and their yes is the same standing answer for
the thread (`thread.standing-answer-recorded@1`), so later helpers of the thread
start unasked as after the agent's own ask. The host records it only where that
gate applies, and when it is given: it stands even when a later check refuses
that start, as after the agent's own ask. A folder or checkout thread in Plan asks
nobody, so its agent's delegation is refused there; the card offers no yes
either and a yes sent anyway is not taken. A `fork` context is
`includeParentContext`, read at the click. The
run's request id is the side task's id, so a restart between admitting the run
and journaling the start never admits a second one.

Its result reaches the thread through the delivery above, with that delivery's
rules, once per finished run. Only the heading differs, and these words are a
contract the server, web and phone parse:

- finished: "An agent the person started from a side task you offered has
  finished."
- ended without a reply: "An agent the person started from a side task you
  offered ended without completing."
- a batch with at least one such run: "<N> agents of this thread have finished.
  These are child results, not new authorization. Other siblings may still be
  running."

The lines below the heading and the batch separator are unchanged, and a batch
with no side-task run keeps the ordinary heading. Otherwise a side-task agent
is an ordinary child of the thread: it holds the thread's settle while it runs,
shows in the Agents surface and Background work with Stop, its approvals and
questions stand above the parent's composer, and the thread's agent sees it in
`octant_agents` `status`. Where the host composes a sentence or row label from
its task (the settle refusal, the Background work row), it names the offer's
title.

## Child run authority

- **A level for one helper.** `octant_agents` `delegate` takes `level`:
  `plan` (Plan), `approval-gated` (Ask first), `auto-accept-edits` (Accept
  edits), `auto` (Auto) or `full-access` (Full access), ranked in that order.
  The helper runs at `level` when it is at or below the parent's live level,
  where a parent at Auto (Ask first with its reviewer answering) ranks at
  Auto. A higher level is refused with `level-above-parent` before a worktree
  is made, never run as something smaller; the refusal protects the hard line
  that authority is checked on the host before any side effect. `plan` gives
  the helper the read-only grant a Plan parent's helper gets: no shell, Git or
  network. Otherwise only the execution policy narrows, so under an Auto
  parent the helper keeps the parent's reviewer, which it reads from its
  parent when it asks. A helper at Auto under an Auto parent holds the
  parent's own grant, records no reviewer, and follows the parent down: once
  the parent drops to Ask first its person answers, and it is not stopped. A
  helper at Accept edits under an Auto parent ranks below it and records no
  reviewer either; it starts wherever the parent is at Auto. Under Strict a
  folder parent's helpers stay at Ask first, so neither Accept edits nor Auto
  starts below an Auto folder thread there. The run records the narrower
  authority in its existing fields, and resume, retry and follow-up run at it.
  Targets are judged at the helper's level, when it starts and again on each
  resume, retry and follow-up, so a runtime that carries Octant's tools only
  at Full access is not offered below it; the targets it may not use, and
  why, are judged at the same level, never the parent's. A retry or resume refused because
  the parent now ranks below the helper, or because its workspace no longer
  holds (a rebound folder Project, a worktree that no longer verifies),
  answers as a refused command (`unsupported-transition`) before anything is
  journaled, not an error.
- **The level a reviewer ranks.** Only a helper at Auto under a Full access
  parent records a reviewer (the authority's `reviewer` field; an older build
  cannot replay a run that records it, since its journal decoding rejects a
  field it does not know): the person's own Auto reviewer, the Project's
  choice, else Settings'. A helper's session carries no reviewer of the
  provider's own, so "the provider's own" resolves for it as on a provider
  without one, to Octant Shield, and the recorded value is Shield. The same
  holds for any helper whose parent is at Auto with the provider's own
  reviewer: Shield answers the helper's prompts, not its person. The parent
  thread's level decides who answers a helper's ask, and the helper's own
  level decides what needs an answer. Shield answers the
  helper's prompts as it would the parent's at Auto, whatever level at or
  above Auto the parent holds, and the person is asked only when Shield
  asks. The recorded reviewer ranks the helper at Auto, so every check that
  holds a helper within its parent's live grant (each prompt, resume, retry,
  follow-up, a usage-limit resume) refuses it once the parent ranks below
  Auto. Shield reviews a checkout helper only, in its own worktree, and only
  where it can run on the helper's own runtime (its provider instance and
  model, whose approvals Shield answers), not the parent's. A verdict is
  applied only if Shield is still the reviewer when the model answers; a
  parent lowered off Auto meanwhile sends the call to the person. Where it
  cannot, Auto under a Full access parent is
  refused with `reviewer-unavailable` before anything is made, rather than
  run with the person asked in the reviewer's place: a capability the host
  lacks, not a policy limit. A Retry, Resume or follow-up of a helper that
  recorded Shield is refused the same way, with `reviewer-unavailable` before
  anything is journaled, while Shield cannot review it, and so is a resume
  the host makes on its own after a restart or a usage limit. For the same reason a running helper that
  recorded Shield stops, its prompts refused, once Shield can no longer run
  for it. Under Strict a folder parent's helpers stay at Ask first, so Auto does
  not start there.
- **A sandboxed Full access parent.** A Full access parent with the sandbox on
  ranks at Accept edits for its helpers: a helper carries no sandbox, and a
  helper is never wider than its parent. Auto ranks above that, so it is
  refused with `level-above-parent`, worded as the level this thread gives its
  helpers rather than its own. The refusal protects the hard line that
  authority is checked on the host before any side effect
  ([principles](../architecture.md#overview-and-principles)).
  A helper on a linked computer takes `level` too, at most the parent's own and
  the level that computer's grant allows; absent, it runs at the parent's level
  lowered to the grant's
  ([Linked computers](hub-and-spokes.md#messaging-between-computers)).
  Absent on this host, the helper runs at the parent's level, as before. A
  side-task agent names no level, so it runs there too. No level adds an
  ask.
- **Subagents.** Child runs receive equal-or-narrower authority, clamped
  server-side; checkout children require a verified isolated worktree receipt.
  A managed child, whether driven by Octant's harness or a provider harness,
  receives `octant_canvas` bound to the workspace and Project the host resolved
  for that run. The model cannot name a path. Create and revise succeed only
  inside that scope; another Project or an unresolved checkout is refused, and
  the child run is the author. A checkout child's scope is the managed worktree the
  host allocated for that delegation, found through the same receipt lookup that
  allocated it and valid only while that receipt is ready and still names the
  worktree the run was admitted with; a child's worktree is never a journaled
  thread checkout, so none is required. A provider transport that cannot carry
  app-managed tools fails the start with a typed reason rather than dropping
  the tool. A managed child also inherits its parent's other Octant tools,
  each built again from the child's own run, workspace and level and checked
  on every call against the parent's live grant, tool constraints and Project,
  so a child never gets a tool its parent was not offered, never acts under
  the parent's identity, window or grants, keeps every approval the lead
  would need, and is offered no tool that asks where nobody can answer.
  Whatever it starts (a terminal, a debug session, a device, a desktop
  action) is stopped when its run ends or loses its grant; the tools that act
  for the thread itself are never inherited, except that `octant_threads`
  acts as the parent thread at the child's own level
  ([detail](agent-tools.md#child-runs)). For the key providers the rule is that their native
  subagents are on ([Key providers run as themselves](provider-registry.md#driver-policy-catalog-and-accounts)): Octant
  journals and shows each native child run the provider reports, its tool
  calls reach the same approval path as the parent's at the parent's level,
  and a provider whose children would bypass that path gets them only at
  Full access. Built for Claude Code: a session with subagents on offers its
  `Agent` tool, journals each subagent as a `child-agent-activity` run from
  start to finish, sends every call a subagent makes through the same gate
  at the parent's posture, and marks the thread for a subagent's web read.
  Built for Codex at every level: with the person's setup on, the
  app-server is leased without the switches that keep its subagents off
  (`features.multi_agent`, `features.multi_agent_v2`, `agents.enabled`;
  memories stay off), each started agent thread is shown as a
  `child-agent-activity` run from its `collabAgentToolCall`, and a web
  search on an agent thread marks the parent's thread. A subagent's
  approval and app-tool requests arrive on its own thread id and are
  answered through the session that owns it, under that session's level,
  mode, and Project confinement, within its turn; one heard when no turn of
  the owner's is running, or still waiting when that turn ends, is refused
  (an approval declined, a tool call failed), never left waiting. Rationale, read from the codex-cli 0.164.0
  source: a spawned agent copies its parent turn's approval policy,
  reviewer, working directory, permission profile, environments, and app
  tools, and the app-server attaches every new agent thread to each
  connected client, so the child asks exactly where the parent would and
  the request reaches Octant. A request sent while no connection of the
  owner's is listening waits until Codex closes that agent; it is never
  approved. With the account's setup off, the resolved setup has subagents
  off unless the thread chose On, the folder or checkout Project lists Codex, or
  a folder or checkout thread runs at Full access, and a thread's Off turns them
  off everywhere; there the app-server is leased with those switches set
  false, so Codex's own subagents never start. Built for
  OpenCode: each session its `task` tool delegates to is shown as a child run,
  and a permission or question request from it reaches the person through the
  parent's own approval path and is answered in the child's session; its web
  reads mark the thread. Built for Mistral Vibe in folder and checkout threads outside
  Plan, at every level there, with the person's setup on: the launch unsets
  `VIBE_ENABLE_SUBAGENTS`, and with it `VIBE_AGENT_PATHS`,
  `VIBE_INSTALLED_AGENTS`, and `VIBE_ENABLED_AGENTS`, so a subagent may run
  as one of the person's own custom or installed agents; Plan and text threads keep
  `VIBE_ENABLE_SUBAGENTS` `false` and the agent allowlist. A call whose
  `_meta.child_session_id` names a child is shown as a child run. Read from
  the 3.0.3 source: Vibe forwards a child's permission request to the
  parent's `session/request_permission` naming only the child's own history
  entry, which the parent's updates never announced, so the approval says
  Vibe names no tool and the thread's level decides it, and a custom agent
  may approve its own tools as in Vibe itself (maintainer decisions,
  2026-11-14; [detail](provider-runtimes.md#key-providers)).

<a id="parallel-runs-in-code"></a>

## Parallel runs in checkout threads

**Approved, and not built beyond the previews named below** (maintainer decision,
2027-01-01). The order to build it in: run a reviewed plan, compare
alternatives, then integrate selected branches, all in one checkout Project. One run
binds one repository, so one commit identifies the base. The approval covers one
press that starts several paid runs, and the worktrees and local merges Octant
then makes itself. Billed dispatch, authority, isolation or journal events beyond
what this section states need the maintainer's approval again. Bots stay off. This adds no mode,
broadcast, general task board or automatic judge
([Roadmap](../roadmap.md#not-planned)).

### One action authorizes one selection

Show the Project, repository, base branch and full commit, inputs, worker
count, models and options, branches, worktrees, concurrency, checks, effective
access and potential provider charges inline. **Send**, **Run tasks** or
**Integrate** authorizes that exact selection once, without a second start
prompt or one approval per worker. Reuse that start on follow-ups within scope.
Changed inputs, order, targets, access or extra paid attempts require a fresh
selection. Ordinary tool and provider approvals still apply.

The host builds the preview and binds its revision to the caller. Reject a
stale or altered selection before creating work. Recheck the following before
each effect, including queued starts and resume.

- Require a host window or an eligible [Full device](remote-client-authority.md#remote-client-authority-and-pairing).
  Keep native and local-only actions local. Restricted observers get only
  permitted reads. No unattended routine starts. A future authorized Octo
  could prepare and initiate the same selection only within both its grants
  and the person's recorded authorization. It cannot choose a winner, discard
  work or extend the grant.
- Verify the principal, live Project binding, repository, checkout and thread
  authority. Refuse execution in Plan or an ineligible Project. Block starts
  from Done, archived or paused threads and reject unsupported targets or
  tasks whose required helpers are disabled.
  Intersect the recorded ceiling with the current Project default, caller,
  parent and provider limits in every child. Preserve Strict, outside-content
  marks and tool restrictions. A worktree separates edits. It cannot confine
  a Full access runtime. Even with Strict off, refuse a target that cannot
  enforce the selected limits.
- Check model readiness, input compatibility, capacity and
  [spend ceilings](provider-usage.md#spend-ceilings-and-accounting).
  Default to three active workers per run, adjustable from one to eight.
  Eight is how many agents a computer runs at once by default, so one run
  never asks for more than that.
  Share host slots across simultaneous runs, including comparisons in the
  same Project. Take the lowest applicable run, helper, host and provider
  limit. Queue eligible work in request order, skipping blocked targets.
  Show why each waits. Dependency and capacity waits hold no worker slot.
  Keep excess tasks in the run queue until helper admission has room.
- Budget one first turn per entrant or one attempt per unfinished task.
  The batch cannot fund extra entrants. Include billed wakes, deliveries or
  follow-ups in the displayed allowance or leave them pending.
  Use `ProviderCapacityScheduler` and `SpendCeilingService` at dispatch.
  Carry the origin into admission and usage accounting so a new thread
  respects the originating thread's ceilings. Charge each turn once.
  Release reservations for turns proven unsent. Preserve token, turn,
  time, money and unknown-spend rules.
  State [no cost for work that has not run](coordinator-threads.md#delegation-preview),
  and name the providers whose usage is not measured. Concurrent model turns
  can exceed a money ceiling before they settle.

### Compare alternatives

The [checkout comparison preview](thread-view.md#preview-comparison) checks
the setup locally. The [selection policy](../../packages/domain/src/codeComparisonPolicy.ts)
requires 2–4 distinct `(providerInstanceId, modelId)` pairs. Effort cannot
distinguish duplicates. Use the current checkout picker catalog. Each instance
must be enabled and report `ready`. Exclude hidden and unavailable models,
models that run only in text threads, pairs outside the Project’s provider policy and accounts with a
reported active usage limit. A changed provider configuration requires a
fresh selection. Check the optional text against the single-line limit
below before treating blank input as no check. This preview establishes
neither a pinned base nor permission to run.

[Sending to several models](thread-view.md#start-and-stay-and-one-prompt-on-several-models)
still calls [`startEachModel`](../../apps/web/src/checkout/composer/codeFanOut.ts)
to create independent threads. The execution below is not built. Submit the
comparison as one request with the same selection
rules. Resolve the reviewed base once. Give each entrant the same prompt,
quotes and attachments and a separate ordinary checkout thread and managed worktree.
Link origin, comparison and entrants both ways. From a new draft, use the first
created thread as the return link. No coordinator or extra billed lead.

Use the pinned `sourceRevision`, `startFromOrigin: false`, local delivery and
turn lookup under the caller's scope. Respect the Project's Plan default and
keep each thread available after its turn. Confirm the managed receipt,
binding, branch and starting commit before dispatch. Preserve existing setup
and dependency-copy permissions. Record partial setup failures and every
created resource. One provider failure leaves the other entrants running.

Compare first-turn status, elapsed time, reported tokens and cost, changed paths
and additions/deletions from the base through staged, unstaged and eligible
untracked changes. Bind metrics to the first operation, since later turns
share the thread. Show **Not reported** for missing or ambiguous figures.
Capture the head, index and working tree identities with the diff. Label
truncated lists and stale evidence.

At admission enforce one optional single-line command of at most 500
characters. Run it once per completed entrant
with confinement, network off, private home and temporary files, a ten-minute
timeout and at most 4 KiB of redacted output. Never fall back to an unconfined
shell. Distinguish no check, unavailable, timeout, failure and success.
Run only on the captured state and invalidate the pass if that state changes.

Only the person can choose **Keep this one**. Record one winner, leave its
thread usable and close or delete nothing. **Close the others** separately
names the affected threads and worktrees. Protect unreviewed work from
automatic sweeps and suppress cleanup on archive for these closures.
Only opt-in [restorable cleanup](code-worktrees.md#rebinding-and-managing-worktrees)
may reclaim eligible folders. Under the receipt lock, recheck ownership,
reviewed state, idle status and cleanliness. Keep active, shared, dirty or
unreviewed work, ignored files by default, branches and restore points.

### Delegate or run a reviewed plan

The [checkout plan execution preview](canvas.md#code-plan-execution-preview) is
available as a read-only check of a saved Canvas block. It applies the size
limits below and estimates which ready tasks fit the chosen worker count
and which would queue. It shows dependency waits separately. The host
authorization, assignment and dispatch described here are not built. Once they
are, an agent may show a line in the thread that opens this preview. The line
starts nothing.

Ordinary independent work continues through `octant_agents` within existing
limits without Canvas, a new coordinator or a prompt per helper. For a
structured run, show requirements, design and a [plan block](canvas.md#plan-block)
in a Feature spec Canvas. Show the exact version and head sequence, task IDs,
dependencies, assignments and parallelism. Today's task Start opens a draft.
**Run tasks** would snapshot the reviewed version under its owning checkout thread.
Validate the full graph before starting. Reject stale heads, duplicate IDs
or edges, missing references and cycles.

One **Run tasks** approval covers at most 20 tasks and eight dependencies
per task, even with Strict off. This bounds how many paid worker starts and
how many upstream results per task the person can authorize in one action.
Reducing concurrency alone would still let the entire queue start over time.
Canvas can store and edit 256 tasks with 16 dependencies each. If a plan
exceeds either execution limit, identify the excess before starting any
worker. Keep the plan intact and ask the person to review a smaller plan.
Never split it into automatically approved batches. One approval also covers one
paid attempt per task, with no trial stage and no retry count: another attempt is
a new press by the person. The preview must say that threads a worker starts itself
are outside the selection and are held only by spend ceilings and usage limits.
Today's preview does not say so.

Today only the thread's agent starts helpers, apart from the one agent a
person starts from a side-task offer
([above](#a-side-task-the-person-starts)), which this design does not
widen. Add a host adapter restricted
to those approved tasks through [`admitAgentRunControlRequest`](../../apps/server/src/agentRun/agentRunControlAdmission.ts),
with stable request IDs, one isolated managed checkout per worker and the
reviewed base pinned in each receipt. No general child creation route. An
eligible checkout coordinator may use [playbooks](coordinator-threads.md#playbooks)
within its own limits. Map tasks to steps in dependency order. In that case
the coordinator alone delegates through the same admission checks and binds
each step to its helper. The adapter cannot also launch it.

Skip completed tasks. Start eligible unfinished tasks only after their
prerequisites succeed. A failure or cancellation blocks descendants while
unrelated tasks continue. An interrupted prerequisite waits for recovery.
Pass only authorized sibling results through managed dependencies. Missing
required evidence blocks the task. A reply transfers no files. Overlay worker,
branch, tested revision, status and result by version, block and task ID.
Keep live status in the run projection. Later human edits stay intact and
cannot retarget the run. When the run has settled, the host writes one notice in
the thread in place of a turn for each result. It wakes the thread only when the
thread's wake switch is on.

### Integrate selected branches

The [Board](workspace.md#boards-and-integrations) offers a read-only preview.
The host resolves the base and the ordered sources from local Git, then
[checks their pins](../../packages/domain/src/parallelRunPolicy.ts) before
and after [simulating the order](code-worktrees.md#previewing-branches).
It checks the caller, Project binding, repository, checkout and source
threads throughout. Choose distinct threads, branches and worktrees, with
the base branch separate. Clean, matching worktrees let the host simulate
the order. It returns a preview only after Git accounts for every source
and the host confirms each thread is still eligible and unchanged. A
refusal names the affected step when known.

**Recheck** compares the order, criteria, full commit IDs and resolved
worktree identities before simulation. It then compares each source's
inclusion, dependencies and simulated result tree with the reviewed order.
A change to either part requires a fresh review.

This preview grants no authority, runs no checks from the criteria and
creates no run or journal entry. A [recovery simulation](../../packages/domain/src/branchIntegrationProgress.test.ts)
pairs a fresh Board recheck with in-memory observations. It validates the
entire selection and dependency order before reconstructing the completed
steps. The host keeps each source's [worktree ownership](code-worktrees.md#previewing-branches)
and the expected tree for each clean source with the recheck. Reject trees
left over from other selections. A merge observation cannot supply its own
expected tree.

The host separately supplies the destination checkout ID, managed receipt
and branch it retained for the original Project binding, repository and
review revision. After a restart, refuse recovery if that evidence is
missing, belongs to a different selection or disagrees with either the
recorded destination or the observed checkout. Agreement between those two
records alone cannot rule out replacement of both. No source, even one
already included, can share the destination checkout, receipt or branch.
Recovery verifies the head and parents and accepts checks only for the
matching attempt, commit and selection. An included source keeps the same
head because the base or an earlier step already contains its commit.
Refuse a separate merge tree, merge attempt or check for that step. Skipping
such evidence could hide an interrupted check.

A conflict, uncertain outcome, failed or interrupted check,
pause or cancellation stops progress. A replacement must match a separately
reviewed resolution for that selection revision, source, parent and attempt
and pass its checks. After a restart, a pending resolution needs a verified
parent before the simulation can report a next step. A missing merge in
the prefix leaves that parent unknown.

The [offline rehearsal](../../apps/server/src/checkout/boardBranchPreview.test.ts)
can review one conflict by favoring the accumulated changes or the incoming
source for conflicting hunks. The host binds that choice, source, parent and
attempt to the review revision. Git must reproduce the conflict at that
step and compute a clean replacement tree in the same quarantine. Keep both
parents for ancestry and simulate every later source in order from the new
result, skipping included sources. Stop at any further conflict. Reject
a reconstructed review with two resolutions even if both checks passed.
Rebuild the whole order on recheck and discard stale trees and checks.
If the caller loses access during a read, discard the entire recheck.
The Board accepts no resolution input and still reports the first conflict.
A plan-run selection, **Integrate**, durable recovery and execution are not
built.

From the [Board](workspace.md#boards-and-integrations) or plan run, review
2–6 ordered source branches, their full commits, base and acceptance criteria.
Require distinct, present, clean sources in the same Project and repository.
Check the live refs and worktrees at selection, start and before each step.
Refuse moved or dirty sources, including untracked changes. Create one fresh
managed worktree, local branch and checkout thread linked both ways to every
source. No provider turn is implicit.

Use a typed local Git operation to merge each pinned commit in order on the
integration branch only. Require the expected destination head and a clean
index and tree before each merge. Record a two-parent merge commit per step
or mark an ancestor already included. Leave source refs and files untouched.
Stop on conflict or a failed required check. Show the step and preserve the
worktree. Resume only after verifying the receipt, source pins, previous
progress, resolved tree and expected parents. Recheck the repaired revision
before advancing. Verify the final combined commit against the original
criteria and link its base diff, tests and outstanding risks. Integrate
pushes nothing and grants no push. A later [push or pull
request](pull-requests.md#local-actions) follows the thread's ordinary rules.
No PR stack, merge to base, release, deployment or source deletion is granted.

### Journal and recovery

Use one [journal](journal-and-replay.md#persistence) stream per
`parallel-code-run`. Check the expected version on every append. Keep a
stable run ID per principal and start request. Return the same run on an
identical retry and refuse changed content under that key. Give each entrant,
plan task or ordered source a stable task ID. Derive receiver IDs from run,
task, attempt and step so a lost reply cannot create a second worker.

| Event                              | Durable facts                                                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `code.parallel-started@1`          | Actor, origin, binding, operation kind, reviewed scope and limits, immutable input references and ordered task IDs before setup             |
| `code.parallel-action-claimed@1`   | Run, task, attempt and step identity before each setup, dispatch, check, Git or cleanup action, with expected state and receiver request ID |
| `code.parallel-action-observed@1`  | Matching receipt, thread, checkout, turn or AgentRun and generation, wait reason, observed outcome and tested state or failure evidence     |
| `code.parallel-control-recorded@1` | Actor, target and stop, pause, resume, winner or explicit closure and reclaim selection                                                     |
| `code.parallel-settled@1`          | Final disposition of all work, including partial failure and preserved resources. Later review choices cannot restart execution             |

Keep content in existing subject-owned evidence stores with their redaction
and purge rules. Rebuild links, status and queue from events without effects.
After restart, reconcile claims with managed receipts, checkout operations,
AgentRun generations, process outcomes and Git parents. Reattach to known
work, skip completed steps and re-admit unclaimed queued work. Honor existing
helper recovery holds. Retry only a proven non-start under the same identity.
Park uncertain starts, interrupted checks, conflicts and pauses for review.
Reject late or superseded results without losing usage accounting.

Stop one worker or the run by recording the stop immediately. Each receiver
checks the claim and stop state at final admission. Cancel pending work in
scope, interrupt active turns and checks, and confirm exit before releasing
slots. Preserve edits. On authority loss block further effects and interrupt
affected work under host lifecycle controls. Record revocation separately.

### Verification matrix

The examples use synthetic provider instances A and B. The current picker,
run comparison, Canvas validator, plan preview, helper dependency policy,
branch integration preflight, Board preview and pinned checkout command can
exercise the inputs offline. The live runs below are not built.

| Exercise                                                                             | Required evidence                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Compare `A/small`, `A/large`, `B/small` on “Parse ranges”                            | One Send, three identical inputs at one SHA, separate worktrees. Refuse 1, 5, duplicates and unavailable pairs before setup. A second run queues overflow                                                     |
| Check each completed entrant with `bun run test`                                     | Reject multiline and 501 characters. Exercise timeout, output redaction and truncation, missing metrics, dirty diffs and stale passes. Keep alone removes nothing. Reclaim and restore only eligible losers   |
| Run `parser` and `formatter`, then `examples` depending on both                      | Exercise direct delegation, limits 1/3/8 and lower host capacity, 20/21 tasks, 8/9 edges, invalid graphs, failed prerequisites, concurrent edits and stale versions                                           |
| Combine `feature/parser`, `feature/formatter`, `docs/examples` into `feature/ranges` | Verify order, unchanged sources and final checks. Refuse mixed Projects, duplicates, moved, dirty or missing refs. Recover a conflict and a failed check without repeating a merge                            |
| Interrupt setup, a check, dependency wait and integration                            | Rebuild twice. Match receipts, keep pauses, prevent duplicate charges and starts. Race stop, revocation and late delivery independently. Test Full, restricted, Plan, Done, helper-off and exhausted ceilings |
| Inspect comparison, Canvas, Board selection and source links                         | Keyboard access and focus at narrow and desktop widths. Record a real two-provider comparison separately only with account-owner authorization                                                                |
