# Provider context and usage accounting

[Architecture](../architecture.md#providers) states the system boundary.

## Context and usage accounting

**Planner rules.** Each subsystem registers attributed entries in the turn's
context manifest; an adapter never appends unaccounted context. A turn is not
sent when planned input exceeds the safe budget: the window minus the response
budget, reasoning reserve, framing estimate, variance reserve and safety
margin. Reduction runs in order: duplicates, stale optional context, lazy tool
schemas, large results as summaries, durable summaries, older resolved ranges,
narrowed memory, then a question to the person. Safety, authority, approvals,
the current request and pinned content are never removed silently; if they
cannot fit, the turn is blocked with remedies. An absent service limit is
unavailable, never unlimited; conflicting trusted limits take the most
conservative. A pin or exclusion applies to the next turn only and never
bypasses the budget.

**Local usage history.** Local provider history is a read capability of the
provider SDK; quota windows are a separate provider-reported snapshot. History
is read without a session or provider process, only from bounded, recognized
usage files under the adapter's documented roots, keeping accounting facts
only; malformed input makes coverage partial, never a false zero. The
accounting checkpoint is a versioned, bounded, rebuildable cache apart from
the journal and ledger, and opaque identities prevent double counting. History
readers exist for Claude Code, Codex, Pi, Oh My Pi and OpenCode.

In Providers & Models, the person can turn off local usage history for any of
these runtimes on the selected computer. Each choice applies to every account
of that runtime and stays on that computer. All readers start enabled. From
the next request, Usage skips disabled readers and uses an earlier reading
only for the same set of sources and accounts. Turning a reader off keeps
existing checkpoints, quota readings and Octant's ledger intact.

Pi and Oh My Pi each read the person's sessions and Octant's own sessions for that
runtime. Oh My Pi counts assistant records and background `model_usage`
entries. The reader includes the runtime in each record's identity so a Pi entry and
an Oh My Pi entry cannot displace one another. OpenCode's reader
opens OpenCode's databases (`opencode.db` and each channel's
`opencode-<channel>.db` in its data folder) in SQLite's read-only mode with a
short busy wait, reading only the message tables (and the older per-message
files), so a running OpenCode is never blocked and nothing in them is changed.
Read-only mode still lets SQLite open a database's `-wal` and `-shm` files
when OpenCode left it in WAL mode. The database is read in chunks of 1,000
rows that yield to other work between them, up to the 100,000-entry limit,
and a message file is read only as a plain file inside the data folder,
never through a link, and only up to 1 MiB; a larger one makes coverage
partial. Pi, Oh My Pi and OpenCode take the cost the runtime itself recorded and
change no pricing table. Adopting a session, a fork and a rewind copy entries
into a new session, so a Pi, Oh My Pi or OpenCode entry's identity is its own id or
creation time, model and counts, never a file or session, and a copied entry
counts once. A response that ended before any tokens is skipped; usage the
reader cannot parse makes coverage partial. History
reaches Usage as bounded aggregates through an authenticated endpoint for
a local window or a device the person paired at Full access. A quota reset is never
assumed to refill. An earlier stored reading answers only when asked, saying
it is earlier with its range, coverage and time, and the surface reads again
at once.

Context usage is a circular used-versus-available meter on
the active thread's composer once the window fills up, and a row of its plus menu
before that ([context meter](thread-view.md#context-meter)); opening it shows an authoritative breakdown
popover without a further provider call, and Inspect context opens the
composition inspector for pin, exclude, and rebuild. Each of those commands
(`update-context-overrides` and `rebuild-context-plan` on `/api/context/commands`)
is refused `unauthorized`, before it is journaled, unless the subject is the
context subject of a text, folder, or checkout thread the calling local window can
open (the rule that lets it read the thread's kept images and Browser captures);
a device the host's own person paired sends them under the same rule within its own device scope (maintainer decision, 2026-11-12). Inspect (`POST /api/context/inspect`)
follows open in the same way: it answers a local window only for the context
subject of a text, folder, or checkout thread that window can open, or for a
`project` subject naming a Project it can open. A window can open a Project by
the rule that decides which of its threads it can open: a memory Project only
while it is the window's text context, any active folder Project, and a checkout
Project the checkout Project access rule admits (the window's own bound Project).
A paired device is admitted to inspect as a `project.overview.read` and judged
by the same rules under its own device scope, so it reaches only what its
overview reads already cover: threads in active folder and checkout Projects and
those Projects themselves. It holds no text context, so it inspects no text
thread or memory Project. Every other subject, including one that does not exist
or names no thread or Project, is refused `unauthorized` (403, "Context subject
is not available to this window.") before the harness is read, in the same
words whether or not the subject exists. Inspecting a subject the caller may
read that has no context plan yet is a successful empty answer, not a failed
request. New context plans retain
model and service limit provenance and inspection metadata in the journal-backed
plan projection. Inspection restores those saved facts after a host restart
without querying the provider; saved observation timestamps remain unchanged.
Older plans without inspection metadata remain unavailable until a new turn
establishes it. A folder thread includes native instructions, Browser guidance, and tool
definitions in its planned input, checks available provider-reported context bounds
before dispatch, and reconciles reported usage with the dispatched plan. Maximum
output is optional: an unknown limit stays unavailable rather than being inferred
from a response reservation. Emergency admission budgets are explicitly marked as
conservative fallbacks. A matching runtime window from the same provider, model,
and request shape is retained across restart and participates in subsequent
planning; it replaces emergency estimates while conflicting model facts retain
the more conservative bound. The text emergency window is 256,000 tokens: large
enough that an ordinary thread is sent whole, small enough to remain an
estimate. A limit whose source is `conservative-fallback` is never the model's
window (`hasKnownContextWindow` in the domain policy says so). The composer meter
then shows the fill alone, with no fraction, percentage, free space, or full
ring; the context inspector names the number as an estimate; and the native
harness's `context-remaining` tool refuses rather than hand the model an
estimate of its own room. A window the provider's own usage report names still
takes precedence.

A model's window is found without asking the person
(`resolveModelContextWindow` in `@octant/domain/model-context-window`). The
first source that names one wins, except that a learned window below the
reported one takes precedence: a window the person typed into the model's
details (`user-supplied`, "Set by you"), held to the model's
`trainedContextWindow` when its provider reports one, as Ollama does
(`effectiveContextWindowOverride`; a held window is labelled "Reported", and
the Settings box saves a larger number as the trained window); the
provider's own model metadata (`provider-discovery`, "Reported"); a window learned from the endpoint's own
refusals (`observed-evidence`, "Learned"), which also wins over a larger
reported figure because the endpoint refused above it; and the built-in model
profile catalogue (`reviewed-catalog`, "Profile"). Nothing naming one leaves the
labelled estimate above ("Estimate"). The labels appear only as the inspector's
limit source and as the placeholder of the optional override; nothing prompts
for a window. The profile catalogue ships with the app and is updated with each
release; it is never fetched at runtime, and the preview has no signed or
scheduled remote profile list. It lists only families whose windows their
providers publish, each with its reference. A model's maximum output follows
the same match (`resolveModelMaxOutput`): the figure its provider reported,
else the family's `maxOutput` from the profile, found on the model's id or the
model its endpoint served, and applied whichever source fixed the window,
including a window a driver reported without a maximum. A figure larger than
the window is dropped. Only a model nothing matches is planned with the
text fallback's 1,024-token maximum, labelled `conservative-fallback`, and a
profile that lists no maximum (as the DeepSeek-V4.1-Flash entry) leaves it
unstated rather than guessed. The opt-in reviewed model manifest (`OCTANT_REVIEWED_MODEL_MANIFEST=1`)
keeps its existing role as a text thread's last fallback before the estimate and shares
the `reviewed-catalog` source, so it is also labelled "Profile". Profiles match on a normalized name (case, separators, a routing
prefix, a `:` tag, a release date, and `-latest` are ignored; a version is
not), and also on the `model` a direct endpoint names in its responses, so an
Azure AI Foundry or OpenAI-compatible deployment with a name of its own takes
its model's profile from its first completed request. The host learns from
each request a direct endpoint sends through the harness endpoint port, for
every such endpoint alike: an overflow refusal whose message names the limit
("maximum context length is N tokens", "prompt is too long: X tokens > N
maximum", and similar) lowers the learned window before the harness's
shrink-once recovery resends a smaller request, a completed request whose
reported usage went past the learned window raises it, and the model a
response names (`servedModelId`) is recorded. The endpoint only reports these
in what its request settles with; the host keeps them. Ollama names no served
model, so an Ollama model learns a window only once a refusal names its limit.
A refusal that names no limit teaches nothing; the shrink-once recovery
still runs and the person sees at most the normal compaction notice. The
override, the learned window, and the served model are kept per provider
instance and model on the provider's model catalogue, so they survive probes
and restarts; setting the override takes effect on the next request and wins
over a runtime report, and clearing it returns to automatic resolution.

A direct endpoint's model accepts images only when a source says so
(`resolveModelInputModalities` in `@octant/domain/model-context-window`). The
first source that names its input modalities wins: the endpoint's own listing
(OpenRouter's `architecture.input_modalities`, a top-level `input_modalities`
on an OpenAI-style list entry, or the ChatGPT plan listing's
`input_modalities`), which also wins when it says text-only; then the same
profile catalogue, whose families carry an image-input flag only where their
cited model page lists image input, matched on the model id and, when neither
named them, on the `model` the endpoint said it served. Nothing naming
them leaves the model text-only with `imageInput` absent, which reads as
unknown rather than unsupported. Ollama keeps its own `vision` capability
report. The modality gates which models are offered for reading images and
whether app-managed tool results may carry images; composer attachments still
also need the provider's `nativeAttachments`. OpenAI- and Anthropic-style
direct endpoints claim it when one of their models takes image input, and
send a turn's PNG, JPEG, GIF, or WebP attachments in its user message (an
`image_url` part on Chat Completions, an `input_image` part on Responses, a
base64 `image` block on Messages); admission still checks the turn's own
model, and refuses any other attachment type rather than drop it on the wire.
Amazon Bedrock does not claim it. A turn whose model
cannot take an attached image gets [Sees images](provider-runtimes.md#sees-images)' description
of it instead. There is no
per-model image-input override yet.
Provider-managed checkout turns also contribute their journaled token reports to the
usage ledger. A runtime that compacts its own session may report where, as
`autoCompactThreshold` on the usage report (tokens of the window the last request
filled); the meter derives its automatic-compaction line from that and from the
report's `contextTokens`, and shows nothing when either is absent. Claude Code is
the only runtime that reports one: the host asks its runtime for the point once,
when the session opens (Claude Code 2.1.287 answers `getContextUsage` with
`autoCompactThreshold` and `isAutoCompactEnabled`, in tokens, for example 167000
of a 200000 window), and the Claude mapper stamps it on every usage report of the
session together with the input the latest request read as `contextTokens`. The
runtime's separate `autocompact_state` message is only sent to remote workers, so
the host does not depend on it. Codex and every other runtime report no
point and stay `unknown`.

**Provider capacity.** One in-memory `ProviderCapacityScheduler` per host admits
every text turn, managed child, Automation dispatch, and context compaction
against each provider instance's service limits and its observable concurrency
(two requests at once for text turns). Work holds a slot from dispatch until its
owner reports how it ended. A reported end frees the slot at once, whether the
work completed, failed, was cancelled, or timed out, and whether or not the
provider reported usage: usage it did not report stays counted at the estimate
(`ambiguous`) until it is reconciled or newer provider facts replace it. Only
work whose end nobody saw keeps its slot: work running at shutdown, a managed
child whose provider never confirmed it stopped, and a text turn the host
abandoned (cancelled, timed out, over its event budget) whose provider refused
the stop, since that request may still be executing. Holding the slot of
every turn that ended without usage leaked it: two failed turns, or two replies
from an endpoint that reports no usage, refused every later turn on that
provider until the host restarted.

The scheduler keeps its records in memory only, so a restart starts it empty.
A record is forgotten, when the next request arrives, once nothing counts it:
its work no longer waits in the queue or holds a slot, and the scheduler no
longer counts it toward the provider's allowance. A withdrawn request and work
returned before it started are counted by nothing once they end, so asking
again while waiting leaves nothing behind. Ended work that reached the provider
stays counted, one record per request that ran, while a bucket the provider
reports still counts it: until that bucket's window resets, or, with no reset
time, until the next scheduled reading was due after the scheduler received its
facts or newer provider facts stop counting it. Work counted only in buckets the provider does not report changes no admission and is forgotten
like the rest. After
a record is forgotten, a repeated end signal for its id is refused as unknown. Nothing removed
them before, and a routine run that withdrew and asked again on every pass
left thousands a day. Every caller names each request with a fresh id; an id
the scheduler has forgotten would be treated as a new request.

Facts are evidence about the window they were read in. A bucket whose reset
time has passed holds nothing until newer facts arrive, and work launched after
the reset is not added up against it. A fact with no reset time is evidence
only until the next scheduled reading would have arrived: one five-minute
reading interval plus the read's 15-second timeout after the scheduler received
it, whatever source brought it. Those are the two numbers the host already
reads on, and their sum is the moment by which the next scheduled reading would
have arrived had it succeeded, so while readings succeed the hold runs without
a gap, and after a failed or missing reading it ends there: a reading that
failed or was never taken says nothing about the window, so it cannot keep a
hold alive. It counts from receipt, not from the reading's own time, because a
reading served from the account-usage cache is already about an interval old
when it is handed on. An exhausted quota refuses only while one of its
exhausted windows still holds, each by its own rule: until its reset time, or
with none, until the next reading was due. If the provider then refuses a
request, that refusal is its own answer.

A text turn reads the provider before it starts, and the usage reading the host
already takes every five minutes hands each provider's own scheduled reading to
the scheduler as well, for providers whose reading answers on that schedule, so
a routine run, managed child or compaction is held at most until that reading,
never until a person sends a text turn. A reading a person asked for is not
handed on by the pass that took it, since it can come from a costlier source a
text turn never reads. For a provider read through its account-usage endpoint,
that reading fills the shared cache, and the next scheduled pass hands it on
like any other. A reading no newer than the facts held is ignored rather than
refused, so a text turn that read the provider just before the scheduled
reading still starts, and keeps its two requests at once; a newer reading the
scheduler cannot take is refused with its own cause. A newer reading that lifts
a hold starts queued work and tells those waiting at once. Only a text turn
refreshed facts before, so on a host that ran only routines an exhausted window
held every run past its reset, with no retry time, until the person sent a text
turn on that provider.

Holding work while the provider reports its quota exhausted is an existing
rule, which names no hard line; the scheduled reading changes only when the
scheduler learns of it, so it can hold work before any text turn would have,
work the provider would refuse anyway. That hold ends with its window, or, with
no reset time, once the next reading was due after the scheduler received it, or
with the next reading that no longer reports it exhausted.

Only a capacity answer backs a provider off. When a text turn fails on a rate
limit, or on an overloaded endpoint that named a `Retry-After`, the scheduler
refuses all work on that provider for the wait the provider named, at most 60
seconds, or for 10 seconds when it named none. Those are the bounds of a direct
endpoint's own retries, which have already waited by the time a turn fails, so
the backoff only keeps new turns from piling onto the same limit. Facts observed
meanwhile neither shorten nor erase it. A refused request (HTTP 400), a rejected
credential, an unreachable endpoint, and a spent or billing usage limit are not
capacity answers: the turn fails or parks with its own cause and the next turn
runs. A turn the scheduler refuses ends Interrupted with `capacity-unavailable`
and a sentence that names what is full and, when known, how long until it frees
("The provider rate-limited this endpoint. Try this turn again in 15 seconds.").
A managed child the scheduler refuses for a limit that frees, whether slots in
use, a request or token allowance, or a rate limit, waits instead of ending. It
is recorded as Waiting under "Waiting for a free request slot", which the Agents
tab, the terminal and the agent's `delegate`, `status` and `wait` results show,
and it holds no run slot, no provider slot and no session while it waits. The
host recognises a waiting helper by its own record of the wait, never by that
text, so a provider's own `waiting` message that reads the same is not one.

A helper does not queue inside the scheduler: a queued helper would stand ahead
of every later turn on its provider and refuse them all as waiting on earlier
work, so a helper nobody is watching would hold up the person's own chat.
Person-started turns keep a head start instead, not strict precedence. A text
turn is refused at once when the provider is full and never waits, so a helper
does not take a freed slot straight away: after any turn, helper or compaction
frees one on a provider, that provider's helpers leave it alone for two
seconds, which protects a follow-up or a quick reply, and only ask after that if
nobody took it. A person who replies later can still find every slot taken by
a helper and get `capacity-unavailable`. Another provider's helpers are not held
back by it. They also ask every five seconds while any helper waits, because a
rate limit frees by the clock, oldest first, and the wait limit is
checked on that round whatever has freed meanwhile. A helper's own failed try gives its
slot back without counting as a freed one, so a start that keeps failing is
retried on that five-second round and never in a loop. The slot is asked for before the child is marked
Starting, so a try that still finds the provider full journals nothing. The spend reservation that try
makes first is dropped without recording a turn
(`SpendCeilingService.abandon`, which every child that never starts uses), so
tries never use up the parent's or Project's turn budget. A person can cancel
a waiting helper like any other. A helper whose parent session is paused or
needs a check after a restart keeps waiting until the person lets it go.

Nothing the helper was admitted under is trusted when its slot frees. The
host reads the parent again, with no request to carry it: if the helper-agent
setting is off, the parent thread has read untrusted content where the
delegation rule ([One thread](../architecture.md#one-thread-and-its-bindings)) does not let it delegate
(judged at the level the parent runs at, its Strict value, and its journaled
`delegation` standing answer, `outsideContentGatesHelpers`), is archived or
moved to another Project than the helper was routed under, or its live grant
no longer allows starting helpers or covers the helper's, the helper ends
Interrupted (`authority-drift`) and never starts. The same read gates every
other child that starts by itself: one that waited on its siblings (`after`)
and one queued for a run slot. Such a child that then
finds the provider full takes the slot wait, under its reason and its own clock,
and hands the run slot it was about to use to the next waiter. A start refused for the child's own workspace
or authority ends the wait with that reason (`workspace-denied`,
`authority-drift`) and does not retry. Thirty minutes by default, a setting
the person can change, is the longest a helper waits (maintainer request,
2026-11-12): Settings › Orchestration › Agents holds it as `providerSlotWaitMinutes`,
from 1 to 240, and the host reads it at every check, so a change applies to
helpers already waiting; past it the helper ends Interrupted with
`capacity-unavailable` and the sentence that names what is full, and Retry
starts it again once a slot frees. A longer wait would mean a person's
unanswered question is holding the slot, and the helper should say so rather
than look busy. A restart interrupts a waiting helper like any other
unfinished child (`restart-without-resumable-execution`), because the lead's
turn did not survive it either. A spent quota does not free while the helper
waits: it frees only once its window resets, the next reading was due after a
reading with no reset time was received, or a newer reading says so, and
the other typed start refusals (spend ceiling, workspace, provider, context)
are not capacity: those end the child Interrupted at once under their own
reason, and a process death is recorded only for a failure nothing typed.

A folder or checkout routine run that has its thread but finds its provider full when
it is about to start its first turn does not queue inside the scheduler either.
It withdraws the request, holds no slot while it waits, and stays
`dispatching`. The routine scheduler offers it again on every pass, at most a
minute apart, and after a restart; each try is a reservation of its own. When
a slot frees on a provider a run waits for, the host asks for a pass at once
instead of waiting for the next one. A waiting run keeps no place in the queue:
it starts on a pass that finds a free slot with nothing queued ahead of it, so
turns a person sent go first. One reservation id reused for every try left the
first try queued, so every later try was refused as a duplicate and the run
waited until the host restarted, while the abandoned request took the next free
slot and held it.

A run holds at most one admission at a time and returns it when its launch
ends. A launch that sent nothing returns it unstarted, so it spends none of
the provider's request allowance: no launch claim was taken, the run was
cancelled first, the launch threw while preparing, the turn path refused it
before sending (a missing binding or checkout, retained input that no longer
matches, file input it could not record), or the turn path answered that the
provider is full. Any other end is counted like a finished turn. When the folder turn path answers that the
provider is full after the admission, the run's launch claim stays live, and
the run is offered again when that claim's five-minute lease ends, not on the
next pass. An admission held longer than that lease belongs to a launch that
never settled: the next admission any routine run asks for gives it up, which
frees its slot while its usage stays counted at the estimate as for work whose
end nobody saw, and the run itself takes a new one when it is offered again. A
dispatch that throws before its launch returned, the launch itself included,
leaves the run to be offered again, since a failed journal write or read may
clear on the next pass; only when the same run throws on three offers in a row
does it fail as `dispatch-failed` with the cause, so it never retries for ever
without saying why it does not start. A throw after its launch returned never
fails the run, since that launch may have reached the provider; lease recovery
picks it up.

Only a text lead holds a slot while it works, so a text helper counts against
the two-request limit together with its lead and any other text turn, such as
one waiting for a person's answer; a folder or checkout lead holds none. A lead that
blocked on a helper waiting for its slot would keep the slot the helper needs:
two text leads holding both slots, each waiting on its own helper, would wait
for each other. The `wait` operation of the agents tool therefore answers at
once for a helper that waits for a request slot, with the reason and the
instruction to end the turn or continue other work, and the helper's result is
delivered to the lead when it completes. The host does not take a slot back
from a lead that waits for a person's answer.

**What fills a provider-run window.** A usage report may carry
`contextBreakdown` (`ProviderContextBreakdown` in `@octant/contracts`): a closed
set of part kinds (`system-prompt`, `octant-instructions`, `system-tools`,
`octant-tools`, `mcp-tools`, `agents`, `memory-files`, `skills`, `attachments`,
`messages`, `reserved`), each with tokens, an accuracy (`provider-reported`,
`exact-tokenizer`, `model-family-estimate`, `conservative-heuristic`) and an
optional count, plus counts of tools the runtime knows but has not loaded
(`deferred`, no tokens, no share), and `sentContext`, which says whether what
Octant sent inside the prompt is counted. Per runtime:

- Claude Code answers `query.getContextUsage()` with `categories` (name, tokens,
  `isDeferred`), `totalTokens`, `maxTokens`, and lists that give counts
  (`memoryFiles`, `mcpTools` with `isLoaded`, `agents`, `skills.includedSkills`).
  The port asks once per settled turn, attaches the decoded parts to the turn's
  result usage, and stops asking for the session after one unanswered request
  (1.5 s), so a slow runtime delays one turn at most. Category names outside the
  table (for example MCP server instructions) are not parts; their tokens stay
  in the occupancy. Paths and skill names are dropped at the port; only counts
  leave it.
- Codex app-server (`thread/tokenUsage/updated`: `last`/`total` input, cached,
  output and reasoning tokens, plus `modelContextWindow`), OpenCode (per-step
  tokens and the model's `limit.context`), Pi and Oh My Pi (the last completed
  assistant message's input, cache and output) report one
  figure and no categories. Verified Mistral Vibe 3.0.3 ACP updates also report
  an independent context reading and per-turn token deltas, as specified in
  [Provider runtimes](provider-runtimes.md#mistral-vibe-surface). Every
  other ACP agent reports ACP's standard usage: the prompt reply's tokens and
  a `usage_update`'s context ([Provider runtimes](runtime-acp.md#usage-an-acp-agent-reports)).
  A runtime that reports no usage through the driver (Vibe before
  3.0.3) has a context meter that says the runtime reports no usage (from
  integration `context.usage`) rather than that none has arrived yet. That holds in every thread: a folder or text thread is planned by
  Octant, so its meter still shows Octant's own estimate, and the line stands
  where a window's share would be. Lists of tools, MCP servers, skills or instruction
  files exist in some runtimes but carry no token weight, so they are not parts.

  Pi and Oh My Pi count each completed assistant message once.
  Input totals include uncached, cache-read, and cache-write tokens; context
  occupancy describes the latest model call. Totals reset for each turn, including
  retained native processes. If a completed assistant message omits valid usage,
  the turn remains unknown rather than presenting a partial total. Only provider-reported
  costs are carried on its usage events, and historical turns are not rewritten.

- For a runtime that reported none, the turn runner counts what Octant itself
  registered with the session: the app-managed tool definitions, which travel
  with every request. They are `octant-tools`, `conservative-heuristic` (the
  serialized definition at four characters to a token, floor 16 per tool), and
  are never added when the runtime reported its own categories, so a part is
  never counted twice. The repository's
  [instruction files](native-harness.md#repository-instruction-files) a turn on
  Octant Harness carries stand in its system prompt and travel the same way, so
  they are counted once, as `memory-files`.

**What Octant sends with each turn.** Octant's instructions (a profile's
instructions, the Browser guidance), skills (a profile's admitted skills and the
skills selected for a turn) and attachments travel with the prompt: each context
block is a tagged plain-text section, beside the request where the runtime has a
channel for it and inside the prompt text ahead of the request otherwise (see
[held standing context](provider-sessions.md#held-standing-context)), and attachments travel as the
prompt's images. A runtime that keeps its prompts holds every copy it was sent,
so standing context it already holds is not sent again (see
[held standing context](provider-sessions.md#held-standing-context)); this turn's copy is only what
actually went out, and a running total is right only while every copy is
accounted for. The adapter, which knows its runtime, says on
each usage report what the runtime does with the prompt (`promptRetention`), and
the turn runner reports `compacted` for the rest of a turn once the adapter's
`context-compacted` event arrives:

| Runtime           | What earlier copies do                                                                                                                                                                                                                                                                                                                                                                                                     | `promptRetention`                                                                         | Source                                                                                                                            |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code       | Each prompt is a user message in the session and is sent with every later request. Compaction keeps a summary and at most the messages the boundary lists as preserved, so what survives is Claude Code's choice. Octant sees compaction as the `compact_boundary` system message (`auto` or `manual`). The runtime's own `getContextUsage` categories win when it answers, so this matters only for reports without them. | `kept`, or `compacted` for the rest of a turn in which a `compact_boundary` arrived       | `SDKCompactBoundaryMessage` (`compact_metadata.preserved_messages`) in `@anthropic-ai/claude-agent-sdk` `sdk.d.ts`                |
| Codex app-server  | Each turn's input is a `userMessage` in the thread and is sent with every later request. Compaction rebuilds the thread from a summary and as many recent user messages as fit in 20,000 tokens, so what survives is Codex's choice. Octant sees compaction as the `contextCompaction` item.                                                                                                                               | `kept`, or `compacted` for the rest of a turn in which a `contextCompaction` item arrived | `build_compacted_history` and `COMPACT_USER_MESSAGE_MAX_TOKENS` in codex-rs `core/src/compact.rs`; the item in `codexProtocol.ts` |
| OpenCode          | Each prompt is a user message sent again with every request. A completed compaction sends the summary and at most a recent tail of messages. Octant sees `session.compaction.ended` (2.0.22), and reads the earlier names `session.next.compaction.ended` and `session.compacted` the same way.                                                                                                                            | `kept`, or `compacted` for the rest of a prompt in which compaction ended                 | `filterCompacted` in opencode `packages/opencode/src/session/message-v2.ts`; the events in `@opencode-ai/sdk`                     |
| Pi                | Each prompt is a session entry sent with every request. A compaction keeps a summary and the entries from `firstKeptEntryId` on. Octant sees `compaction_end`; one without `result` (aborted or failed) changed nothing.                                                                                                                                                                                                   | `kept`, or `compacted` when a `compaction_end` with a `result` arrived during the prompt  | Pi's JSON event stream docs (`packages/coding-agent/docs/json.md`, `compaction_start`/`compaction_end`)                           |
| ACP agents        | The agent controls history. Vibe 3.2.0+ can confirm requested compaction. Its receipt does not identify which earlier prompts remain in context.                                                                                                                                                                                                                                                                           | absent                                                                                    | ACP driver; verified Vibe usage in [Provider runtimes](provider-runtimes.md#mistral-vibe-surface)                                 |
| Any other adapter | Not determined.                                                                                                                                                                                                                                                                                                                                                                                                            | absent                                                                                    | —                                                                                                                                 |

From that the turn runner builds the parts (`octantWindowBreakdown` in
`apps/server/src/checkout/checkoutTurnContext.ts`):

- This turn's copy is estimated as sent, leaving out standing blocks the
  session already held: each context block's JSON at four
  characters to a token (floor 16), and each image by area as a provider scales
  it (fitted to 1568 px and about 1.15 megapixels, width × height / 750, at
  most 1,600), or 1,600 when its size cannot be read. Octant ships no tokenizer
  and does not know which model family a runtime routes to, so every figure is
  `conservative-heuristic`; none is labelled exact or model-family.
- What earlier turns of the provider session left comes from the last usage
  report of the prior turn in the journal. A turn that opens a new session
  starts from nothing; a fork whose first turn takes up another thread's session,
  a prior turn with no report, or a report from before this accounting leaves the
  session `history-unknown`.
- While the runtime says `kept` and the session is counted, the parts are the
  carried copies plus this turn's, as `octant-instructions`, `skills` and
  `attachments`. Otherwise the breakdown says `uncounted` with the reason
  (`retention-unknown`, `compacted`, `history-unknown`), the copies stay in
  `Other (provider)`, and the session stays uncounted until it ends. Nothing is
  estimated from a guess about what a runtime kept.
- Thread and file mentions, issue context, a fork's or provider switch's
  handoff and product feedback are part of the turn's own request; they stay in
  `Other (provider)`.

The renderer shows the parts and one remainder, `Other (provider)`, which is the
reported occupancy less the parts and is itself marked estimated when any part
is. When the parts outrun the occupancy (the breakdown follows the reply, the
occupancy precedes it) the window holds what the parts add up to, so the parts
and the remainder always sum to the figure shown. The latest breakdown that was
reported stands while a later turn is still running. Each category has one tone
in the popover's bar and key and on the inspector's entries; Free space and
Reserved have none ([context meter](thread-view.md#context-meter)).

One operation contributes one request; a later report replaces its
previous totals. Checkout conversation usage also preserves optional cache-read and cache-write
counters. Codex native-thread totals are normalized to turn usage before recording;
missing cache reports remain unknown. Direct-endpoint (native harness) usage is
normalized from every wire protocol into the same buckets: `inputTokens` is all input,
cached or not, so context math never depends on whether an endpoint caches;
`cacheReadInputTokens` and `cacheWriteInputTokens` are the parts of it read from or
written to the prompt cache; `reasoningTokens` is the part of `outputTokens` spent
thinking. Protocols that already count cached tokens inside their input figure (Chat
Completions `prompt_tokens`, Responses `input_tokens`) are read as they come, and the
protocol that reports uncached input, cache reads, and cache writes as disjoint figures
(Messages) has them summed into `inputTokens`. A figure the endpoint did not report is
absent rather than zero, a turn of several requests reports the sum of the figures its
requests reported, and a report whose cache or reasoning figure exceeds its total is
refused as invalid usage. Unknown fields in a response are ignored; a known field of
the wrong type still fails the turn. The input tokens a request reports also
calibrate the native harness's next size estimate: a model's real bytes-per-token,
measured from the last call, is preferred over a flat four-bytes-per-token guess, so
a filled window is caught before the endpoint has to refuse the request. ACP, Pi,
Claude Code, Codex, and OpenCode resume cursors carry a durable task binding
(provider instance, Octant session, Project root, mode, and the model the session
started on), written by the driver when the session starts and journaled with the
turn, and resume supplies the currently allowed tool catalogue without
reconstructing native history. Text and folder threads reuse provider-owned sessions across
follow-ups; text retries retain that identity and native scratch files. All threads rewind instead of editing, so no turn replaces the
conversation behind the user's back (Thread lifecycle, "Rewind and fork instead of
edit"). Resume refuses as `stale-resume` when the
cursor's binding names another provider instance, Octant session, Project
root, mode, or native id, or, on OpenCode and Pi, whose sessions keep the model
they started on, another model; the check runs before the runtime is asked or any live
session is retired. A cursor written before its driver recorded a binding is
still checked by the driver against the runtime's own session (its folder and
history). A child run's completed turn restates the native id without the
binding; the run keeps the bound cursor it started with. At most one live or
starting process may own a native session per provider instance, refused before
spawn otherwise. A separate replay checkpoint imports existing checkout thread reports on
upgrade without replaying unrelated purged usage. The provider and model are
those recorded when the turn started, including after a later handoff. These
turns have no Octant planning estimate or variance: APIs omit those fields and
the request-detail table labels them unavailable.

**Child runs.** A managed child run records each turn it sends in the usage
ledger under its own `agent-run` subject. The context planner is not on the
child path, so the turn is journaled as a planless `context.usage-reconciled@1`
(request shape `agent-run-turn`) on a per-run `agent-run-usage` aggregate; the
`agent-run` aggregate's versions belong to its lifecycle commands. The row has
no planning estimate or variance, its usage is accumulated and priced exactly
as a text or folder turn's is, and a child turn that reached the provider and
reported nothing is recorded as unreported. A child run belongs to its parent
thread's Project: every Project-scoped usage read (the Usage dashboard, the
Project overview, and Project spend ceilings) resolves it through the parent
and mode on its `agent.run-requested@1` event and the parent thread's current
Project, the same records that place the thread's own rows. The same event
gives the run its parent's mode, so a mode filter or breakdown counts child
usage with its parent thread's.

**Summaries prepared on a second process.** A compaction summary a runtime's
driver prepares ahead of time outside any turn (Pi's
[Background compaction](automatic-compaction.md#background-compaction)) is
the thread's spend with no context plan. It is journaled as a planless
`context.usage-reconciled@1` (request shape `background-summary`) on a
per-thread `background-summary-usage` aggregate, priced as a thread title is,
and recorded under the thread whether or not the summary is used.

**Turn speed and full usage, for every provider.** Every runner that watches a
provider's events (text, folder and checkout threads) feeds each normalized runtime event to one
pure policy in `@octant/domain` (`turnMetricsPolicy`); no driver measures
anything. A turn is timed from the moment its prompt is sent, not from starting
the provider's session. The wait for a first token ends at the first text or
reasoning delta, and decode speed is the output tokens over the time from that
delta to completion with tool time taken out. Precision is a typed field on
every figure and is never inferred by a surface:

- `exact`: a usage report that names the one model request it covers
  (`requestStartedAt` on the runtime `usage` event) times that request on its
  own, and the time between requests is tool time by construction. Octant
  Harness reports this way. A turn with one report for the whole turn is also
  exact when it ran no tool and made no wait, because it was a single request.
- `approximate`: one report for the whole turn, with tool calls or waits inside
  it (Codex, Claude, Pi, OpenCode). The spans the provider streamed
  (`tool-start` to `tool-success` or `tool-failure`, merged where calls
  overlap; an unanswered `tool-request`, approval or question until the next
  event) are taken out of the window. A span it did not stream stays in, which
  is why the figure is labelled approximate.
- `unavailable`: no output tokens, no streamed text or reasoning to time them
  against, a window that tool time leaves empty, or a window under one second
  (`MIN_DECODE_WINDOW_MS`). A gateway that holds a reply and releases it in one
  burst puts every token within milliseconds of the first, and that window
  states a rate no model produces. Every timing figure is then absent and a
  surface hides it. Octant never shows a zero it did not measure, nor a rate it
  could not. A request under the floor is dropped from a multi-request turn the
  same way, and a turn recorded before the floor existed is left out of session
  and thread totals when it is read.

A turn that made several requests reports its tokens once: the request-scoped
reports are summed and the restated turn total is ignored; a provider that
restates one turn's usage replaces the earlier report. Tool-call-only requests
stream no deltas, so they add to a turn's tokens but not to its decode window.
A retried request's wait counts toward first-token time, never decode time.
Session figures are weighted: total decode tokens over total decode time, so a
long turn weighs more than a short one, and a session is exact only while every
measured turn was. The cache hit rate is `cacheReadInputTokens` over
`inputTokens`, which already counts cache reads and writes; it is hidden when no
cache figure was reported, when nothing was sent, or when the read exceeds the
input (a provider that counts input another way), and a partial hit is never
rounded to a full one. This applies to the model comparison in Turn health too.
Requests also reports the **read share** of cache traffic, which divides reads
by reads plus writes. Uncached input is outside that denominator.

One `turn-metrics-recorded` frame is journaled on the thread's own aggregate
when each turn ends, whether it completed, failed, was cancelled, or was left
waiting: its full usage (input, output, reasoning, cache read and write, the
provider's own cost), its real start and end, how it stopped, and its timing.
`TurnMetricsStore` folds the frames back after a restart, so session totals are
identical to the live ones, and a thread purge erases them with the thread. The
host's own person reads usage for every Project and for what is filed in none,
at a window or on a device they paired at Full access, whichever Projects the
window has open. Any other device and an agent's grant read only the Projects of
their own workspace, or what is in no Project when it holds none; a request that
names another Project is refused. The
usage query (`POST /api/usage/query`) returns them as `turnMetrics`: totals
over every matching turn plus the most recent fifty, within the same Project
scope as the ledger rows. The usage page and Settings usage read that field for
per-thread rows and the turn drill-in. They share formatting with **Thread info**
and its **Turn details**, reached through **+** in the composer. In **Requests**,
the Input and Output headings carry the direction, so each cell shows just the
compact count and gives assistive technology the exact token count. A missing
figure leaves its cell blank on wide screens and takes no room on narrow ones.
**Show turns** reveals the newest turn first, with the model and time above
aligned token, timing and cost readings. Explanations sit below the reading
they qualify. On a narrow Usage page, **Range** and **Thread scope** remain visible.
**More filters** holds the provider, model and computer IDs. Its count includes
only active ID filters. Closing the disclosure leaves them in force.
The query omits `turnMetrics` when it filters on a dimension
only the ledger carries (request shape, category, host, quality). A harness
turn record carries the same usage, timing, start and stop reason, and the
session's `usage` and `metrics` totals fold them, so a checkout turn on a direct
endpoint no longer records zero tokens. Text, folder and checkout threads on every provider
journal the frame; the harness additionally keeps its own record. The native
record is written at final host settlement, after provider completion and
cleanup. If cancellation wins that interval, the record carries the final
interrupted outcome and usage once; it does not also retain a successful record
for the same turn. Advisor review starts only for a successfully settled turn.

**What went wrong inside a turn, for every provider.** The same fold that
times a turn also counts its trouble (`turnDiagnosticsPolicy` in
`@octant/domain`), from the same normalized runtime events, so a tool failure
on Codex and one on Octant Harness land in the same tally and no driver counts
anything itself. The turn's `turn-metrics-recorded` frame carries the result as
`diagnostics`:

- Tool calls and tool failures in total, always stated, and per tool (the
  most-called 32, with a flag when more ran): calls, `tool-failure` results,
  calls still open when the turn ended, shell results with a non-zero exit, and
  the total and longest `tool-start`-to-result time. A result whose start the
  provider never streamed counts in the totals only.
- Retries by reason (`rate-limited`, `unavailable`, `stream-interrupted`,
  `empty-completion`) with the wait each caused; approval and question
  requests; rate-limit window or bucket reports at warning or exhausted;
  runtime compactions; and the runtime's own output stop reason
  (`content-filter` included).
- When the provider failed the turn, its structured failure: category,
  refusal reason, process stage, kind, exit code and signal, usage-limit kind,
  and retry-after. Its message is the one piece of text kept: redacted by the
  diagnostics rules, with absolute paths outside home folders removed too,
  folded onto one line, and cut to 512 characters. A message that states a
  secret in words ("the password is …") or still looks like one after
  redaction is not kept at all.

Tool input, tool output, and tool failure text are never in the frame; the
transcript already holds them for the person who opens the turn. A turn that
fails before the provider streams anything carries no failure facts, which reads
as "failed, no reason reported" rather than a guessed one. Turns recorded before
diagnostics were counted have no `diagnostics` field, and a read leaves them
out of diagnostic totals rather than counting them as clean.

**Reading how turns went.** `POST /api/usage/diagnostics` answers with a
report built on each read from the recorded turn frames
(`buildTurnDiagnosticsReport` in `@octant/domain`), in the same Project scope,
authentication, and filter as a usage read. A filter on a ledger-only dimension
(request shape, category, host, quality) is refused rather than ignored, and an
unknown time zone is refused. The report holds:

- Totals over every matching turn: how turns ended, content-filter stops, tool
  calls, failures and unfinished calls, retries by reason, approval and
  question requests, rate-limit reports and turns that ran out, compactions,
  likely cache misses, and nearest-rank p50, p95 and maximum for
  time-to-first-token, decode speed, and wall time.
- One row per provider instance and model with the same counts and
  percentiles, input and output tokens, and the prompt-cache read and write
  tokens over only the turns that reported a cache figure, so a hit rate is
  weighted by input and a provider that never reports its cache has no rate
  rather than 0%.
- Tools ranked by failures, failures grouped by category and process kind with
  the newest redacted message, and the newest 50 troubled turns (failed,
  cancelled, cut at the output limit, or with a tool failure or retry) for
  drilling into the thread.
- Likely prompt-cache misses: a turn in the same thread, on the same provider
  and model, that started under five minutes after a turn that read or wrote
  the cache, sent at least 2,048 input tokens, reported its cache figures, and
  read none. It is a likelihood, not a provider fact; a changed system prompt
  or tool list also breaks a cache.
- A trend by UTC hour or by calendar day in the reader's time zone.

Octant no longer runs model benchmarks or records a digest of the opening
prompt for comparisons. Existing journals keep the suite and run events,
including both suite versions, and turn metrics recorded with a digest.
Replay accepts these events without resuming runs or rebuilding a leaderboard.
The diagnostics response keeps `samePrompt` empty for older clients.

Percentiles count only turns that measured the figure, so a provider that
reports no timing has no speed rather than zero. A turn recorded before
diagnostics were counted counts toward how it ended and its speed, never toward
tool, retry, or limit totals.

## Spend ceilings and accounting

Optional Project and
thread spend ceilings are host owner policy over four dimensions:
tokens, turns, total agent run time, and money per window (for example two
hours a day, or $25 a month, for a Project). The server refuses a
provider-consuming turn at admission when remaining reserved token capacity
cannot cover a declared per-turn bound, when the turn count is used up, when
settled plus in-flight run time has reached the budget, or when settled money
spend has reached the budget, and the composer and Environment name the
exhausted dimension and a recovery. Token spend is the existing `UsageRecord`
ledger, never imported provider history. Token and money spend include child
runs: a thread ceiling counts its own runs, and a Project ceiling counts every
run whose parent thread belongs to the Project now, whichever thread started
it, at admission and in the Project overview. The Project a run's routing
receipt named at delegation does not count, so a thread moved to another
Project takes its children's spend with it. A child run is admitted against
its parent thread's ceiling and that thread's Project ceiling; a text child's
workspace names no Project, so its route's Project is used. Turns and run time come from journaled
`spend.turn-recorded@1` facts, one per admitted turn or child run, charged its
actual admitted-to-settled time; a turn still in flight counts its elapsed time,
and a turn a host exit interrupted records nothing.

**A token ceiling stops work when the budget is used up, not when one turn ran
long** (maintainer decision, 2027-01-01). A turn that used more than its bound
counts in full, and the next turn is refused only when what is left cannot cover
its own bound, so the last turn can end over the budget, as it can with money.
Not built: today one turn past its bound is recorded as an overrun, and every
later turn is refused until the person raises or clears the ceiling, also with
budget left.

A money budget is whole US cents (`costBudgetUsdCents`); a raise must be
strictly above the current budget and cannot add money to a ceiling that has
none, as for the other dimensions. Spend is the sum of the window's
`UsageRecord` costs in integer micro-dollars, floored to whole cents. Each
reconciled request records its cost from the provider runtime's own figure
(`costUsd` on the normalized `usage` event) as `provider-recorded`: Claude Code
(the measured turn increment in `total_cost_usd`, as specified in
[Provider runtimes](runtime-claude.md)), OpenCode, Pi, and an OpenAI-compatible endpoint that reports
`usage.cost` (OpenRouter; a BYOK `cost` is only OpenRouter's fee and is not
used). Without a provider figure, a model in the checked-in standard-rate price
table (`packages/domain/src/localUsagePricing.ts`, the same table and rule the
composer's cost line uses) is recorded as an `api-estimate`. On a subscription
plan both are API-rate equivalents, not the bill: Claude Code reports
`total_cost_usd` at API rates on a Claude plan too. The cost is fixed when the
usage is journaled: text threads, folder threads, and child runs carry it in the usage
reconciliation, and a checkout thread carries it in the turn's `usage` operation frame
(`cost`). Projections read the journaled cost and never price, so a rebuild
reproduces the ledger exactly: a later price-table revision does not re-price
history, and usage journaled before it carried a cost stays unpriced.

The price table is a dated copy of the standard rates on the OpenAI and
Anthropic price pages. A revision checks every listed model against those pages
and moves the revision date, and Usage then prices local provider history
again at the new rates. A model with a higher rate for long prompts is priced by
the request's whole input, cached input included. An OpenAI cache write takes
the default 30-minute rate, because the runtime does not record its lifetime; a
Claude cache write without a lifetime stays unpriced. A model that leaves its
page keeps the last rate it was listed at. A model neither page has listed
stays unpriced rather than borrowing another model's rate.

The native harness estimates each completed request on that request's model and
input size before summing a multi-request turn. A turn's summed input must not
select a long-context price tier that none of its requests used. Normalized
usage carries this host estimate separately as `estimatedCostUsd`, in US dollars;
`costUsd` remains exclusively the provider's figure and takes precedence. The
ledger rounds the summed estimate once to the nearest integer micro-dollar.
An explicit null estimate means that request usage, pricing, or retry boundaries
were incomplete; it stays unpriced rather than falling back to pricing the
aggregate or treating the missing amount as zero. An absent estimate retains the
existing single-report pricing rule for other runtimes. This does not rewrite
historical usage or change token totals.

A [price the person gave an endpoint's
model](native-harness.md#prices) is used for that model in place of the table,
at one rate whatever a request's size, and the estimate it gives is recorded the
same way. A chat on the model with its tools off is priced by it too. Changing
the price changes no cost already recorded.

A turn's usage is accumulated as the runtime contract defines it
(`accumulateTurnUsage`): reports that name their request add up, a whole-turn
report replaces them, and the sum has a cost only when every request in it
reported one. The Claude mapper reports the turn so far after each model call,
summed by message id. Every turn that reached the provider leaves exactly one
ledger row however it ended — completed, failed, cancelled, or interrupted —
and a folder thread keeps usage the provider reports after a cancel. A checkout row keeps the
turn's latest usage report, so a runtime whose reports cover one request each
reports the whole turn once more before it ends: the Octant Harness does so
when a turn of several requests completes or is interrupted during its tool
phase, and text and folder threads let that whole-turn report replace their per-request
sum, so no request counts twice. A token ceiling sums input and output:
reasoning is part of output for every runtime, OpenCode's included, whose
mapper adds the reasoning it reports apart into output; the rows OpenCode
wrote before that are kept by id at the upgrade
(`usage_reasoning_outside_output`) and their reasoning is added, by the
ceiling's sum and by every read of the ledger (the Usage dashboard, the usage
list and the exports), so an output total means the same for old and new rows.
A checkout row carries the same reasoning and
cache read and write tokens a text or folder row does, NULL where the report
named none; checkout rows projected before they were filled stay NULL, since a
purged thread's operation events are gone and a rebuild would drop its spend.
A Pi turn whose process disconnects or breaks its protocol reports the usage
its finished requests summed to before the failure, when every request
reported whole counts; one request without counts leaves the turn unreported
rather than understated. A Codex token report that lands after the turn's
terminal event is ignored, not a protocol failure: the row already holds the
last report sent before it. A turn that reached
the provider and reported nothing (an ACP agent whose reply carries no usage) is
recorded as unreported and unpriced; whether token and money ceilings refuse
after it depends on its provider (below). A turn refused or failed before the
provider leaves no row. A checkout turn
reaches the provider once its `provider-session-ready` frame is journaled,
just before the prompt is sent, or when it completes. Any unpriced row in the
window — a model with no price, a provider that reports no cost, an unreported
turn of a provider that can report usage, and usage recorded before the ledger
carried cost — makes the money ceiling refuse `unknown-spend` rather than count
that usage as free. That refusal
offers clearing the ceiling, waiting out a Project's calendar window, Usage,
or pausing; a raise cannot price the usage, so it is not offered. Turns from
before this behaviour that left no ledger row at all, including every child
run's, are not counted.

A provider that never reports usage is not counted against a token or money
ceiling. The host decides by provider, not by row: a ledger row's
`provider_instance_id` names the instance, and the instance's runtime
capability as the host observes it now (`ProviderRuntimeRegistry`, the same
observation that gates app-managed tools and model switches) decides whether
its unreported rows count. Only `usage: "unsupported"` leaves them out.
Mistral Vibe before 3.0.3 declares it because it never emits usage. Every
other ACP agent declares usage supported, so its unreported turns count. Every level reads that one
capability: an ACP release newer than the one Octant reviewed keeps its usage
at every level (maintainer decision, 2026-11-21), so such a release counts as
any measuring provider at every level, its reported usage counting and a turn
that ended with no report refusing `unknown-spend` (before, only at Full
access: maintainer decision, 2026-11-19, "count it at full access"). The
ledger therefore records no level: an upgrade drops the per-turn Full access
column and its replay boundary that the earlier rule read, keeping every other
column of each row, and the turn's level stays in the `executionPolicy` its
`conversation-turn-started` event journals. The upgrade first keeps the ids of
the unreported turns the earlier rule read below Full access, and of the checkout
turns still open then whose latest start it would have read so, since restart
recovery settles those afterwards (`usage_unreported_guarded_turn`, which a
rebuild keeps): such a turn stays
left out while its instance's observed release keeps its usage reading
unverified, because that release read usage at Full access only when the turn
ran and no report of it exists, so counting it would make a lifetime ceiling
refuse forever. An unreported Full access turn from then still refuses, as
does any such turn once the instance runs a reviewed release. A provider that
can report usage keeps the rule above, so its failed, cancelled, or
interrupted turn that reported nothing still refuses `unknown-spend`; counting
it as nothing would make an interrupted turn free. An instance that no longer
exists, is disabled, has not been probed since the host started, or declares
`unavailable` counts the same way: an unknown capability fails closed. Rows
written before this rule are read the same way, so a thread with unreported
turns from an ACP agent is no longer stuck. The rule reads the capability at
evaluation time for every row in the window, so a runtime that starts
reporting usage makes its earlier unreported rows count again (refusing until
they leave the window or the ceiling is cleared), and a driver must never
downgrade to `unsupported` because one response lacked usage. Excluded rows add
no tokens and no cost; the provider's reported rows, if any, still count, and
every other provider's spend in the same thread or Project is counted and
enforced. Turns and run time count every provider. The reading
(`SpendCeilingRemaining.notMeasuredProviders`) names each excluded instance
with rows in the window, and the thread Usage panel and Project overview show
it as **Not measured**, so a person is not led to read the ceiling as covering
it. A model with no known price, or usage journaled before the ledger carried
cost, is a different case and still makes a money ceiling refuse
`unknown-spend` as described above.

For model turns, money is checked between turns, like turns and run time, not
reserved like tokens. A provider reports cost only when a turn settles and no
per-turn price bound exists for every provider, so reserving would need a
second, invented bound; instead admission refuses once settled plus in-flight
reserved spend reaches the budget, a turn already running finishes and may end
over it, and concurrent turns admitted while money remained can each add their
cost. The Usage panel and Project overview say so wherever a money budget is in
force.

Billed image generation reserves money before provider dispatch (maintainer
decision, 2026-11-21). Both composer/manual requests (`POST /api/image/jobs`)
and agent tool calls (`octant_create_image`) enter the shared `ImageJobService`
path, which freezes the effective request options (quality, size, aspect ratio,
resolution) at enqueue time so changing profile defaults while a job waits
cannot dispatch a costlier request than was admitted, resolves the thread's
current Project, and admits the job against both the thread and Project spend
ceilings with `countsAsTurn: false` and explicit non-turn/non-token ceiling
skipping (an image job is spend, not a conversation turn, and does not block on
token ceilings for image providers that do not report tokens, while Shield
reviews and other non-turn model callers keep their existing turn and run-time
checks). When a monetary ceiling is active on the thread or Project,
`ImageJobService` estimates the job's API-equivalent per-image output price from
the checked-in image rate table (`packages/domain/src/imageGenerationPricing.ts`)
by provider, model, quality/size/resolution, and variant count (using the
conservative upper bound for `auto` or omitted OpenAI quality/size; separate
prompt/reference input-token surcharges are not quoted before dispatch) and
reserves those exact micro-dollars in `SpendCeilingService`, comparing settled
micro-dollars plus live reservations plus the new estimate against the ceiling
in integer micro-dollars so fractional cents cannot slip past the budget, and
flooring remaining cents from exact remaining micro-dollars so readouts never
overstate available budget. If the
model, option, or custom source has no known rate, admission fails closed with
`unknown-spend` without calling the provider. Live monetary reservations track
the thread's current Project dynamically (including folder threads moved via
`thread.updated@1`), and any job that waited in the queue is reconciled
and re-admitted in FIFO order against the current thread and Project ceilings
before calling the provider so newly installed ceilings or Project moves gate
dispatch and a later oversized job cannot block an affordable earlier one. Whenever the provider returns generated images — even if
local artifact storage fails or cancellation arrives after the provider already
responded — the job journals its estimated `api-estimate` cost in micro-dollars
on `context.usage-reconciled@1` before settling the reservation, and monetary
ceiling queries include each thread's and Project's `image-job` rows (even when
the image provider reports no token counts) without double-counting, while token
ceilings continue to exclude unmeasured image rows. Every path where the
provider did not return billed images — provider failure, safety refusal,
cancellation before provider completion, journal write failure, and restart
interruption — abandons the reservation so capacity never leaks. The existing
in-thread cost confirmation card remains independent.

**Combined plan limits across computers.** The Usage limits view and Home
widget combine this computer's readings with the window's own authorized
pairings and the computer's separately approved plan-limit links. A personal
pairing reads `GET /api/provider-usage-limits` and `GET /api/providers/bootstrap`
under that device's existing access. One computer appears once even when
both paths are available. Accounts remain keyed by computer and provider
instance. A live authorized response wins. A refusal takes precedence over
any stale fallback.

The person can share plan limits in either direction between two independent
computers. Each direction defaults off and requires both a local request and
an offer from the reporting computer. Neither permission grants access to
threads, Projects, moves or provider credentials. The requester signs
`GET /api/computers/usage` and uses the approved private listener and pin.
The receiver verifies the sender and checks its current offer. It returns
only the limits snapshot and names and driver kinds of the provider instances
in that snapshot. No costs, credentials or threads travel with it.

The existing desktop and Full paired-device aggregate reads include these
direct links. The phone's Usage page reads the same routes for each paired computer and the
computers shared with it, and on iOS, when the person turns it on, a Home
Screen widget shows a copy of that page's windows without email addresses
([Mobile maturity: Usage](mobile-maturity.md#exists-today)).

Keep only the last verified reading for each computer and authority. A changed
key, changed approval, failed listener verification, removal or refusal discards it. Recheck access before
displaying a result that arrived while access changed. Show a cached reading
as stale while offline. Without one, show unavailable or sharing off. Never
invent a zero reading.
