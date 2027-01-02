# Thread data lifecycle

[Architecture](../architecture.md#persistence) states the system boundary.

## Untrusted-content taint

- **Untrusted-content taint.** Browser observations, tool results, and imported
  external content that already carry tainting provenance append
  `thread.external-content-ingested@1` with thread identity and bounded source
  labels. Raw bodies never enter the payload; a provider runtime's own web tools
  append it too, as the next item describes. The thread-lifetime taint
  projection rebuilds from the journal; session, turn, and restart boundaries
  never clear it. Irreversible or authority-bearing actions on a tainted thread
  still require fresh confirmation after replay. That gate follows the
  thread's [guardrail level](approvals.md#guardrail-levels-and-strict): on at Guarded and
  Reviewed, and off at Full access, where the mark is recorded and shown
  but never prompts or blocks;
  a person turns it down for one thread by setting its level, or for a
  Project's new threads by setting the Project's level, in folder and checkout threads
  alike, and back up the same way (`outsideContentRecordedOnly`). No
  switch turns it down for the harness's own tools at a level below Full
  access: the gate is what keeps a marked thread's irreversible calls asking
  there, so turning it down means choosing Full access for that scope. The mark
  itself is recorded at every level, because the journal records what came
  in. Which tools ask because of the mark depends on Strict (2026-12-29):
  - **Below Full access, with Strict on or off.** `resolveThreadElevation` in
    `packages/domain/src/toolCallPolicy.ts` asks afresh for the harness's
    `web-fetch`, `bash`, `edit`, `write`, `goal-check`, and `diagnostics`, and
    for an edit through `octant_thread_repositories`, which is decided as
    `edit`. Their closed-catalog entries are marked `irreversibleUnderTaint`.
    Plan refuses all of these but `web-fetch` before that check.
  - **Below Full access, only under Strict.** Computer use asks for every
    action (`decideComputerUseApproval`), and a network MCP server asks once
    more on that thread (`decideExtensionToolGrant`,
    [Connectors](connectors.md#mcp-session-policy)). Both entries carry the
    flag too, but outside Strict the host does not count the mark for them, so
    the level and the remembered grants decide as before it. Delegation and
    pull-request comments follow the same rule
    ([Approvals](approvals.md#guardrail-levels-and-strict)).
  - **Not because of the mark.** `octant_debug` asks once for each session
    below Full access, and that answer holds after the thread has read outside
    content ([Debugger](debugger.md)). Browser and `web-search` do not ask
    because of it either.

  At Full access in folder and checkout threads the taint is recorded only (see
  [thread bindings](../architecture.md#one-thread-and-its-bindings)). A contract test refuses a catalog entry in a
  destructive, credential, outside-Project, or privilege-expansion class
  without that flag. A checkout Git action a person takes from a window is that
  person's own per-action act, and no agent tool issues one.
  The prompt that asks says why. A harness approval asked for the thread's
  own call (`singleUse`), an MCP tool prompt, and a Computer use approval on
  a marked thread carry `outsideContent`: the sources that marked it, most
  recently read first, each with its read count and first and last read
  time, at most eight, and the total number of sources. The host reads them
  from the ingestion projection when it asks; no client supplies them, and
  they hold labels and times only, never content or a content reference. The
  web, phone, and terminal prompts say the thread took in outside content,
  so the call is approved once (the web prompt for an MCP network server says
  instead that approving covers that server for the rest of the thread, under
  [Remembered MCP tool approvals](connectors.md#mcp-session-policy)), and list them in
  the words the Clear review
  uses (one definition in `@octant/domain`), ahead of the answer controls.
  The full-screen terminal panel cannot scroll, so it runs the source names
  and counts together on a few wrapped lines and leaves times to the plain
  prompt and `--json`.
  The collapsed Computer use strip never offers Approve for a marked
  approval: it offers a review that opens the full prompt. A
  Computer use approval the host gates as marked but whose sources it cannot
  read carries an empty list, so it still says so. A child run's approval
  names no sources: it is never remembered for the thread, and what the child's
  own runtime keeps ends with the child's session.

- **Provider runtimes' own web tools.** A runtime's built-in web search or page
  fetch, or a tool the model's provider runs on its own servers, hands its
  result to the model without Octant seeing it. The adapter reports the call
  as a normalized `outside-content-read` event when it first sees it:
  `web-search`, `web-fetch`, or `hosted-tool`, the runtime's tool name, and the
  query or address as one redacted line bounded in UTF-16 units, when the
  runtime gave one. A call that later fails, is denied, or is cancelled may
  already have returned a page, so the start marks. A driver may report it
  whether or not it reports tool activity.
  - Turn runners mark the thread. A child run's runner
    marks the run's own id, which is where its harness tools read the mark.
    Each runner marks before it looks at its event budget or a Stop, since
    the read reached the model either way.
  - The label is `runtime-web-search`, `runtime-web-fetch`, or
    `runtime-hosted-tool`, with origin `tool-result`. The reference is
    opaque: `runtime-web-`, the tool's name when it is a plain identifier, and
    a SHA-256 of the tool, the turn, the call, and the query or address. No
    query, address, or page content is journaled.
  - A mark that cannot be recorded stops the turn, because the content has
    already reached the model. The read stays owed in the host process: the
    thread's next turn records it before it starts, or is refused with the
    same reason, so retrying cannot resume the provider session that read it
    while the thread is unmarked. A host restart forgets what is owed.
  - Marking does not gate a tool the runtime executes itself. Under Strict a
    checkout turn whose approvals the runtime's own reviewer answers (harness
    auto-review) is stopped at the mark and tells the person why, because the
    reviewer was chosen for the session while the thread was unmarked; the
    next turn starts without it, as auto-review is off on a marked thread
    there. Outside Strict the read only marks the thread, the turn continues
    and the reviewer keeps answering, as in the provider's own app
    (maintainer decision, 2026-11-25; built).
  - A single-shot request (a context summary, a hand-off document, a commit or
    pull-request draft, a harness single shot) has no thread of its own to
    mark, so an answer written after such a read is not used.
  - Codex: its `webSearch` item, on `item/started`. A start may carry an empty
    query. Octant does not switch Codex's web search off.
  - OpenCode: `webfetch`, `websearch`, and `codesearch`, and any call its
    provider executed (`provider.executed`, or `executed` on the 2.0.22
    stream), on `tool.called`. A call a person then denies has already marked.
  - ACP agents: a tool call whose kind is `fetch`, or whose kind is `search`
    with a `rawInput.query` and no path, pattern, glob, or other place to
    look, the first time the agent reports it. A web search an agent reports
    under `search` with a path-like input, or with no `query`, is not marked;
    `search` also covers local file searches, so that residual stays.
  - Claude: `WebSearch` and `WebFetch`, on the call's first content block,
    and the same two inside one of Claude's own subagents, read from the
    subagent's reply. The driver offers both only to a session that carries
    the person's own setup with web tools on
    ([Key providers run as themselves](provider-registry.md#driver-policy-catalog-and-accounts)), asks before each below
    Full access, and refuses a session that reports either otherwise.
  - Pi and the direct endpoints have no built-in web tool. Pi is launched with
    only its file and shell tools, and a direct endpoint fails a turn whose
    stream carries a hosted or server-side tool's output.
- **Workflow runs.** A workflow run that took in outside content records
  `external-content-ingested` (origin `external-content`, label
  `workflow-outside-input`, one reference per run) on each later agent thread
  before it sends there, and refuses the send until that receipt is on the
  thread, so the thread's gate holds from the turn's first call. A person's
  clear removes the receipt, and the run records it again before its next
  send ([Workflows](workflows.md#outside-content)).
- **Clearing taint.** Taint keeps its thread lifetime, and a person at a local
  window or on a device the host's own person paired may clear it.
  A clear records that they reviewed what the thread read.
  - It appends `thread.external-content-cleared@1` on the thread's
    `thread-external-content` aggregate with actor `local-user`. The payload
    holds the thread, the window, the cleared source labels, and the ingestion
    count, never content.
  - The request names the aggregate version the person was shown. A newer
    ingestion refuses it as `stale`; an untainted thread answers
    `already-clear` and journals nothing. It is refused while the thread's
    turn is running or queued, when its last turn ended without the host
    learning how (a checkout thread's `ambiguous`), and when the thread's own binding cannot
    be read for that window. A message still in the thread's message queue
    counts as a queued turn, whether the queue is moving, paused, or held.
    The message queue answers all of this for every thread, and the check and
    the append run under its per-thread ordering, so a send through the queue
    cannot land between them.
  - Only the person's `POST /api/thread-external-content` clears, from a local window or a device the host's own person paired (maintainer decision, 2026-11-12). Its `read`
    returns each source with its count and first and last time, and the
    version a clear must name. The handler refuses every other device session, and it refuses the host's own scope. No tool, command, model output,
    structured reference, agent message, or host-run turn (routine, goal
    loop, usage-limit resume, child-run delivery) can clear.
  - The mark is keyed by the bare thread id, and all threads share one id space: the journal refuses to start a thread under an
    id another binding's thread already holds, so a client-chosen id cannot share
    another binding's mark or, by being purged, erase it. A mark that threads of
    two modes already share (history from before that check) cannot be told
    apart, so a clear of it is refused as `thread-unavailable`.
  - One clear covers that thread and only it. A child run and a fork keep
    their own taint; a checkout fork, a text branch or restore, a follow-up, a
    thread a side task started, and a thread confirmed from a planner proposal
    start with their source's mark when they are made, and a mention or Side Chat of a marked
    thread marks the thread reading it (see the checkout fork rule under Modes).
    A Canvas written while its writer was marked keeps that mark after the
    writer is cleared, and marks the next thread that reads it.
  - Measured deterministic Auto/Shield scenario (2026-11-06): research ingestion,
    an in-root edit, then the declared local `bun run test` command produces zero
    outside-content prompts with or without a person clearing after review. A
    subsequent GET to a configured safe network produces one such prompt without
    clear and zero after clear. This is a policy/journal fixture measurement,
    not a live provider turn count; provider-owned review can differ. It gives
    no basis for weakening taint policy or recommending Full access.
  - A clear removes the mark only. Nothing leaves the model's context and the
    provider session is not restarted, so what the thread read can still steer
    the model.
  - A clear holds for nothing. The next ingestion taints the thread again,
    including a content reference recorded before the clear: the clear
    forgets the thread's ingestion rows, which are what deduplicate a
    reference. Until then everything taint was gating applies as on an
    untainted thread: Full access, remembered harness approval classes,
    remembered MCP tool grants, computer-use grants, auto-review, and helper
    starts.
  - It covers every thread and provider because it changes only Octant's own
    gate. It cannot cover a provider runtime's own tools: those run under the
    runtime's approvals and sandbox, and a clear changes nothing about them.
  - On replay a clear deletes the thread's ingestion rows and zeroes its taint
    row, and the projection ignores an event at or below the last one it
    applied for that thread. A journal without the event replays unchanged.
  - The surface is two places for the thread a local window or a paired browser
    acting as the host's person has open, drawn only while the thread is marked
    (a maintainer's choice, 2026-11-14). In the thread's Environment panel, of
    every kind that has one (and at the top of an open thread in the paired
    browser), an "Outside content · read N times" row with a Review action; its
    outside-content glyph takes the strong ink only while the mark has effect,
    that is below Full access. In the composer's bottom bar, the neutral
    **Outside content** status chip among the trailing
    controls, only below Full access, named "Outside content, review", with
    a tooltip that says what outside content is and that it can carry
    instructions aimed at the agent ([Thread view](thread-view.md#outside-content-on-tool-rows)
    has the words). Neither opens a popover: both open the one Review dialog. The mark is read when the thread opens and
    again when a turn starts or settles. Review ("Outside content in this
    thread") opens with why outside content matters and what the mark does,
    lists the sources in plain words with their counts and times (a
    row projected before the host recorded times shows none), says that
    clearing says the person checked it, undoes nothing the model read, and
    that new outside content marks the thread again, and holds Clear mark back
    while a turn is running or messages are queued. Every refusal
    is shown as its own sentence, and a `stale` one reloads the list. A client
    without `externalContentAvailable` (any non-loopback client, or a paired
    browser session that does not act as the host's person) neither reads nor
    draws it. An approval on a marked thread says that the mark is
    why it asks, as **Untrusted-content taint** above describes.

## Data lifecycle

- **Check snoozes.** The host writes an indefinite checkout snooze and
  `thread.checkout.check-wait-recorded@1` in one journal transaction. The snooze's
  optional `checkWaitGeneration` is a fresh identifier for that choice,
  even for two choices at the same clock time. It selects the
  `code-check-wait` aggregate. Its payload holds only generation, owning
  thread, Project, forge, host, repository, request number, stable request
  ID, head SHA and outcome. A confirmed result appends the outcome and
  expires that same snooze together. The generation stays on the ended
  snooze until it is cleared. A replacement drops the old pointer, so
  replay can never reattach an earlier result. Purge removes all generations
  by thread ID. No session, checks, logs or forge text are retained here.
  Rebuilding the journal makes no network calls.

- [Linked file history](workspace.md#version-history-for-linked-files) is
  opt-in per thread and belongs to this host. Keep at most five previous
  versions per file for seven days, up to 128 MiB of snapshot contents across
  the host. Expire the oldest first and protect versions involved in a pending
  operation. Keep snapshots and their index encrypted with a host credential
  key outside Projects, checkouts and synced folders. Only the policy and
  opaque operation and entry references enter the journal. No file contents
  or diffs enter the journal, diagnostics, exports, model inputs, forks,
  handoffs or replicas through this history.
  Disabling capture stops future snapshots. Unlinking or losing the grant
  immediately withdraws access. Expiry, **Clear history** and confirmed
  thread purge remove private versions. Replay never recovers a cleared
  snapshot or writes to storage. Linked originals and independently saved
  copies always stay with their owner, including when a thread is purged.

- **Data lifecycle.** Reset, remove-all, delete-remote-host, and thread
  retention/purge operations are explicit, reported per scope, and never run
  implicitly. Removing a paired host or Project deletes what it owns and
  reports what it retained. A retention window (host default, Project
  override, or thread override) never deletes on its own; only a confirmed
  purge erases a thread's bulk content, derived projections, attachments,
  review comments, feedback notes with their pictures, goal and its loop, plan,
  to-dos, agent requests, canvases authored in that thread (including their
  comments, shares, refreshes, actions, and mirrored files), agent-run session and content
  stores, the thread's provider runtime scratch folder, harness sessions, the Octant Harness transcript (with its
  compaction summaries), Ollama session history, and Claude resume identity
  of every provider session
  the thread's own text attempts, folder turns, or checkout operations first
  recorded or its child runs' session records name (each is keyed by that
  provider session, not by the harness session record, and a session a text
  branch copied from its source stays with the source), and a
  managed worktree only when no other
  thread still references it, and only at a path inside that repository's
  managed worktree directory: a receipt that names any other path, or one
  the sweep cannot read, leaves every owned worktree in place and keeps
  its file so the leftover is visible. It then records a tombstone so a
  rebuild cannot resurrect the transcript. Checkout text (messages, answers,
  reasoning, diffs, terminal and test output) is stored once however many
  threads hold the same text. The host keeps which threads a text was sent
  for, because no record names a typed answer, or a message that was reworded
  or refused before its turn. A purge therefore erases the text that only the
  purged thread uses, and keeps text another thread still uses until that
  thread is purged too. Purges made before this rule left more behind, so the
  first startup after the upgrade erases it once, before anything else runs
  (maintainer decision, 2027-01-01): the comments, notes, runtime work, goals,
  plans, to-dos and requests that name only purged threads, and the checkout text
  those records or the thread's kept context ledger name, when no other thread
  uses it. A thread whose own records are still here is left alone, and so is
  any record or text in doubt. It asks nobody, because it finishes purges that
  were already confirmed. Most of the checkout text that purges before this rule
  left behind is named by none of those records. Nothing ties it to its thread
  and nothing in Octant can open it, so it is also erased once at that startup,
  right after them (maintainer decision, 2027-01-01): text stored before the
  last purge of a checkout thread, sent for no thread the host kept, whose id is
  mentioned in no event, agent run result or background task list. A little of
  it can come from a thread that is still here, such as an answer typed before
  the host kept whose it was. Only the context ledger of a purged thread does
  not count as a mention. A host that purged no checkout thread loses nothing.
  An import from Octant erases what the first of these covers from its own
  copies of both stores and brings no text of the second kind, so what Octant's
  purges left does not reach Nightly. Usage records are de-linked,
  not erased: their token and cost aggregates stay for host accounting, the
  thread's identity leaves them (`subject_id` becomes NULL, modelled as a
  `deLinked` usage subject), and replay never re-links a purged thread.
  A provider session that answers one host request and stops (a hand-off,
  a context or compaction summary, a commit or pull-request draft, an
  advisor review) starts single-use under a random id no thread records, so
  a purge could never find what it kept; Claude therefore records no resume
  identity for it and is asked to save no transcript of its own
  (`persistSession: false`), Octant Harness keeps its transcript in memory
  only, and nothing is left behind to purge. A store from before that rule
  is swept once, at the first startup after the upgrade and before any
  session can start: a Claude resume identity or Octant Harness transcript
  is erased only when no other journal event and no child run's session
  record names its session (nor, for Claude, the runtime's own session id a
  resume looks up). Any mention keeps it, a fork's source included, so the
  sweep never takes what a thread or run can still resume. Unlike the
  operations above it runs without a request, because it removes only what
  no scope owns and no purge can reach.
  The thread's child runs are erased with it, so their `agent-run` rows
  are de-linked the same way; replay treats a run whose
  `agent.run-requested@1` event is gone as purged.
  A de-linked row belongs to no Project, so it reads as unfiled usage and
  as an "Erased threads" line in the dashboard and the host export; no
  thread or Project spend ceiling counts it. Project memory is Project
  data: a thread purge keeps the entries and removes the thread from their
  provenance. A Project-scoped purge also erases that Project's memory
  entries and every Canvas it owns, each with its comments, shares,
  receipts, mirrored files, journal history, aggregate heads, and
  quarantine rows, and evicts those Canvases from the live projection so
  reads stop serving them at once. The outcome lists what was de-linked and
  which Project scopes were deleted.
  The tombstone, other threads, Projects, credentials, external
  repositories, and SQLite free pages are named retained scopes rather
  than hidden leftovers. A mirrored file is deleted only from a folder that
  still resolves to exactly the real path its receipt stored. A folder that
  now opens through a link may lead into a folder of the person's holding
  the same names, so nothing in it is deleted; receipts from before mirror
  folders were stored by their real path can name such a folder, and a
  mirrored folder inside a root can be swapped for a link, which refuses
  the removal. Once every removal of the purge has run and its worktree
  receipts are released, the report names each such file still on disk in
  `keptFiles`: the folder and path as the receipt holds them, with the
  reason `mirror-folder-through-link`, at most 50 of them, each counted
  once by its real location, and `keptFileCount` counting them all, so a
  cut list is not taken for the whole. A file is named only when a link
  lies on the way to it, so a removal that failed for another reason, such
  as a permission, is not named as behind a link; a path that is not plain
  names is not named either. The check only reads, and stops after about two seconds,
  naming what it could not check as possibly still there. A folder that no
  longer exists is not reported: it would name files for everyone who
  deleted their mirror folder. The paths go to a local window only: a
  paired device gets the count, since they name folders on this computer it
  was not otherwise shown. Host settings says these files may still be
  there, that the purge did not delete through the link, and that a file
  there may be the person's own, so they check before deleting anything.
  A step that cannot finish (an unreadable delegation state file, queued
  attachments that would not go) stops the purge before that thread's
  removal, and Host settings shows the step's own words: what stopped it,
  naming the file, and what to do. A paired device is told to run the purge
  on that computer to see why, without the path, for the reason above.
  Navigator owns its private conversation for the lifetime of its host binding.
  The host leaves it out of automatic settling and archiving, even if an earlier
  host already marked it complete. If an earlier host archived it, an explicit
  open restores the same conversation. Polling never restores it, and deleted
  conversations stay deleted. Ordinary retention settings omit the bound
  conversation, including earlier windows and tombstones. Host and Project
  purges skip it. A direct retention change or
  purge treats it as an unknown thread, so cleanup cannot leave Navigator
  bound to an erased transcript.
  The effective window is the most specific one set
  (thread, then Project, then host, else forever). A thread-scoped purge
  erases the named thread; a Project- or host-scoped purge erases only threads
  whose last update is older than their effective window; purging an
  already-purged thread succeeds idempotently. A device the host's own person paired sets a window and purges as a local window does (maintainer decision, 2026-11-12); a peer host and an
  agent grant can do neither. A purge erases by the bare thread id, so a thread
  whose id another binding's thread also holds (history from before the journal
  refused that, below) is never purged: a thread-scoped purge refuses it as
  `invalid`, and a Project- or host-scoped purge passes over it. The one self-applying
  exception is startup journal compaction, which removes a
  `checkout.observed@1` event only when the next event of the same
  checkout observes the identical state; it preserves every answer a
  projection, rebuild, subscription, or export can give and reports how many
  events it removed. It runs in one transaction per store, renumbers each
  aggregate's surviving versions contiguously with its heads and checkout
  projection, skips any aggregate with quarantined events, version gaps, or a
  head or projection that disagrees with the journal tail, and keeps every
  event another names as its cause. The other self-applying
  exception files rather than erases: the completed-thread sweep archives a
  thread the person completed once the Settings window has passed, keeping
  its transcript, checkout, and journal in place. A sweep pass looks at 50
  threads at a time and yields to the event loop between batches, so a pass
  over thousands of threads cannot hold up Stop or an approval answer.
  A named exception to the rule that nothing is deleted implicitly is a
  thread's [provider runtime scratch](runtime-claude.md#runtime-scratch),
  which is removed without a purge request (maintainer decision, 2026-12-14).
  It goes when the thread is archived, deleted, or marked Leave no trace, and a
  pass at host start removes the folder of a thread that is gone, archived, or
  marked. The folder holds what the runtime keeps in a temporary folder by
  design, so unarchiving a thread does not bring it back, and a turn still
  running when its thread is archived loses it then. A thread the pass cannot
  read keeps its folder. A runtime still running or kept when its thread is
  marked Leave no trace names the folder until it exits and can recreate it,
  so the folder is removed again as each such runtime exits. Removal, the
  pass, and purge go through the data directory's own `runtime-scratch`
  folder only: when that folder is a link, nothing is removed through it, and
  a link in place of a thread's folder is unlinked, never followed.
  A thread the caller
  may already Open can be exported as an `octant.thread-bundle/1` JSON cut
  of the journal — transcript, evidence, and provenance, named with the
  instant it was taken. A missing thread and one the caller cannot read get
  the same `not-found` refusal, so an export never reveals a hidden thread.
  **Share as link** uses the same read grant and redaction to create a
  [private Canvas snapshot](canvas-public-links.md#thread-snapshots).
  The host reads the thread in the window's scope. A snapshot cannot use
  the host-wide export port to reach an unopened or archived Project.
  Moving a thread to another linked computer sends the same cut with the
  thread-owned parts it omits; the destination opens it as a new thread under
  its own journal and adopts nothing else
  ([Moving a personal conversation](hub-and-spokes.md#moving-a-personal-conversation)).
  Secrets, raw provider payloads, and filesystem
  paths never appear; attachment bytes and other bulk content outside the
  journal are listed as omissions. The thread's generated images and retained
  Browser captures appear as attachment records without bytes. A local owner
  can also take one `octant.host-export/1` cut of what this host holds: a thread bundle for
  every thread whatever its binding, Projects, Project memory, every Canvas (one a
  text thread owns outside every Project names no Project), a
  non-secret settings summary, usage export rows, and retention windows
  with purge tombstones. That call is a host-control read on the loopback
  route chain and intentionally stays local-host only (maintainer decision,
  2026-12-11): bulk unbounded host export is not forwarded over the remote
  listener, and paired devices, peer hosts, and agent grants are refused. The same forbidden-key walk
  runs over the assembled cut. Large stores are read and written in bounded
  pages, so a transcript, usage row, or tombstone table is not loaded all
  at once; each page is walked before it is written. The cut names what it
  leaves out — credentials, filesystem paths, attachment bytes, raw
  provider payloads, unsent drafts, paired-device keys, and window
  capabilities — and why. User-facing terms and privacy documentation are
  limited to the MIT licence, distributor/contact information, the self-hosted
  data boundary, and external connections. Ogard Labs collects no telemetry and
  receives no workspace data, apart from what a person sends through [its public
  Octant Connect](octant-connect.md#the-address-octant-comes-with). The pages live in `Ogard-Labs/octant-site`: `docs/advanced/terms.md` and
  `docs/advanced/privacy-notice.md`; operational export/purge limits stay
  in `docs/advanced/privacy-and-security.md` there. There is no separate EULA,
  DPA/SCC template, or automatic assignment of a GDPR role to a host owner or
  provider. Preserve mandatory rights and assess any changed processing model
  on its facts; [documentation scope](../legal/README.md) records the basis.

## Drafts and accepted messages

- **Unsent composer drafts.** Each thread keeps one unsent
  composer draft in ordinary renderer storage on the client that typed it.
  Drafts are not journaled, not included in diagnostics, and not sent to a
  provider until the user sends the message. Mentions that live in the typed
  text persist with the draft; staged attachments and extra composer
  selections do not. The narrow exception is a person-returned Side Chat reply’s
  typed provenance reference, which persists with its editable text and is
  revalidated at ordinary admission. Corrupt references keep a visible blocked
  draft; ordinary editing does not strip them. Clearing the entire draft is an
  explicit recovery option. The composer says so when a restored draft dropped
  them. Sending or clearing removes the draft; deleting or purging the thread
  removes it too.

  **Saved drafts** in the desktop and web composer are private to the client
  profile. A saved entry carries the source host, Project, composer and binding
  and the full editable draft, including attachment bytes, typed context and, for
  a new task, the access level the person picked.
  IndexedDB commits the stash and its cleared source, or the restored
  destination and removal from the stash, as one move. A restored draft keeps
  its recovery data there while it is editable. New-task recovery belongs to
  its window and follows the live composer across Project changes. When the
  window closes, its recovered new-task draft becomes available in Saved
  drafts. The live composer changes only after the write commits, and a
  competing restore can consume the entry only once. A failed move preserves
  a recoverable copy. Ordinary attachment
  staging assigns destination-owned references. Ordinary turn admission
  rechecks authority, context references and model capabilities. A host's
  retention tombstones remove that thread's saved and recovered drafts,
  including threads purged while the client was closed. The client reads
  the owning host's tombstones through its existing retention permissions,
  which a device paired at Full has. Archiving a thread or Project keeps
  its saved drafts. Desktop and web drafts have no age-based expiry. Their
  timestamps order the list. Recovery waits for host acceptance before
  clearing a submitted draft.

- **Interrupted first messages.** Ordinary New thread and Project starts for text, folder and checkout threads move the submitted revision into private draft recovery
  before creating a thread, scratch folder or managed worktree. The receipt
  contains only the revision, computer, mode, provider account when known,
  Project or scratch destination, requested thread, folder binding or checkout when known, dispatch phase and exact submission identifiers.
  Prompt and files stay in the existing client draft store. The receipt
  adds no journal event, sync, diagnostics, permissions or retention period.
  At most 16 unresolved starts share the profile. If the record cannot be
  saved, pause before dispatch, even with Strict off. Losing the only way
  to check an uncertain start could cause a duplicate provider run or
  worktree. Never evict another unresolved draft to make room.

  Where Web Locks are available, a window holds a lock for each live start.
  Other windows wait to offer recovery until the attempt finishes or the
  renderer closes or reloads. A failed lock check leaves the receipt intact.

  Record the transition to sending after staging attachments and evidence,
  before requesting a turn. On relaunch or reconnect, check the original
  authorized computer and thread. Match text threads by submission ID, folder threads by
  request and turn IDs through `lookupFirstTurn`, and checkout threads by operation ID
  through an anchored `conversationWindow`. A missing folder request can
  still be in flight, and a missing checkout anchor can follow a rewind.
  A failed read, changed authority or incomplete history cannot prove
  non-delivery. Never infer acceptance from text, title or timing.
  [Recovery actions](start-screen.md#interrupted-first-messages) consume
  only the submitted revision. Acceptance, explicit discard, deletion and
  purge remove its recovery. Older drafts and Tools off keep their existing
  handling.

- **Accepted message queue.** Text, folder and checkout threads share a host-owned ordered
  queue for messages the user submits while a turn runs. A successful enqueue
  acknowledges durable storage; the renderer then relinquishes the submitted
  draft and attachment ownership without clearing newer edits. Queue metadata,
  ordering and delivery identities are journaled. Prompt bodies, selected
  context and trusted attachment metadata stay in purgeable private storage.
  Versioned edit, reorder, removal and send-now commands detect concurrent
  clients. An enqueue may say `timing: "next-turn"`; the item then carries
  `waitsForNextTurn` in the journaled `thread.message-queue-changed@1` state
  (an optional field, so earlier journals replay unchanged) and is never
  offered to a running turn until `send-now` clears it and moves it ahead;
  a later message without it may still steer past it. A host that predates
  the field refuses it as an invalid command, and the client sends that
  enqueue once more without it, as an older client would.
  Stable submission identities prevent an acknowledgement retry from adding
  another message.
  Checkout dispatch records a distinct operation identity for each attempt before
  admission begins. A durable pre-launch refusal keeps the queued message and
  attachments; explicit resume creates a fresh attempt instead of replaying a
  cached refusal. Recovery reconciles the recorded attempt before any retry,
  while genuine failures after admission remain terminal for that attempt.
  Beside the queue a window also reads which messages turns have taken lately,
  each with the operation of the checkout turn it began (the optional `taken`, kept
  in the host's memory and never journaled). A voice call goes by it to know
  whether an answer is still to come or the message was removed.
  Before sending a queue command, the client saves a bounded local retry receipt
  containing the exact command and original draft identity, without window
  capabilities. An unresolved receipt survives navigation and reload and blocks
  a fresh submission until the original outcome is reconciled. Acknowledgement
  clears only the unchanged original draft. Receipt cleanup follows composer
  draft deletion and purge; a storage failure is visible and prevents an unsafe
  submission or retry.
  One dispatcher per thread sends through the mode's ordinary turn admission,
  regardless of harness. Every dispatch checks the current Project, provider,
  model, checkout, access and context policy. Normal turn completion
  advances the queue automatically. The person's own cancel, changed authority,
  unavailable attachments, uncertain delivery and a folder thread's Done mark
  hold it with a visible reason. After an ordinary provider failure or a
  clean restart the queue continues by itself once, with no review of the
  queued messages first; a second failure in a row holds it (maintainer
  request, 2026-11-12). Built: an ordinary failure is a turn its mode itself
  recorded as failed: a text attempt whose outcome is `failed`, a folder turn
  whose status is `failed` without the `interrupted` category, or checkout
  runtime work whose state is `failed`. A turn that was interrupted, stopped,
  cancelled or cut off by a restart, one whose end is unconfirmed, and a
  message whose delivery is unknown are not ordinary failures and hold the
  queue. A checkout turn parked because the provider refused to resume the
  thread's saved session (its journaled failure category is `stale` or
  `tools-changed`) has ended although its runtime work stays `waiting` for
  the person's choice: the queue reads it as a failed turn that is not an
  ordinary failure, so a message it dispatched leaves the queue with that
  turn and the queue holds for review, where the next message would be
  refused the same way. Read as a running turn, as every other `waiting`
  turn is, it kept the queue behind it for good while the composer, which
  already read it as ended, queued each new message (observed 2026-11-30
  after a Codex resume was refused). A clean restart is one that cut nothing of the queue: every message
  was still queued, none dispatching or accepted, and the queue was not
  paused, held, or already past its one continuation. Its hold stays visible
  and lifts by itself once the window or paired device each message waits
  under is live again and every message passes the checks an explicit resume
  runs; a changed binding or lost authority holds it for a person instead.
  The queue records the failure or restart it continued past, so a second
  one in a row holds; a completed turn or a person's resume restores the one
  continuation. Recovery never restores a temporary grant or guesses that an ambiguous
  send failed. A thread the host
  continues after the restart cut its turn off is released sooner: the host lifts that queue's restart hold under its
  own scope, so its messages follow the continuation through the same
  dispatch checks. That release is no review: it records the restart as
  continued past, so a failed continuation or another restart before a turn
  completes holds the queue (see checkout restart recovery under Persistence). Closing a composer cannot delete an accepted queued attachment.
  Thread purge removes queued private content and retained attachments.
  A queued message remains bound to the provider, model and authority settings
  present at enqueue. After changing those settings, restore them before
  resuming, or remove and resubmit the message with the new settings. Local
  authenticated windows share the queue, and a paired device may queue
  (maintainer request, 2026-11-12). Built: a paired device reads a thread's
  queue, queues a message, and edits or removes a message it queued. A device
  the host's own person paired at Full also pauses, resumes and reorders the
  queue and edits or removes another's message, as a local window does
  (maintainer decision, 2026-11-13); a unproved, below-Full or otherwise
  restricted device is refused those. A device's queue change is journaled with the device as its actor. The message
  waits under the device's own scope, so its turn keeps every limit a turn
  the device sends directly has. Each mutation and each dispatch asks again
  that the device is still paired, its current access level allows the mode's
  send action, and the thread's Project is one the mode serves (for checkout threads, an
  active one). Changing the device to Read only holds its queued messages
  and still lets it read the queue for that thread.
  A checkout dispatch has no request to be admitted by, so it is admitted as that
  device for the dispatch alone and holds nothing afterwards. The phone offers
  the queue above its composer ([Message queue and
  Stop](thread-view.md#message-queue-and-stop)).
  A committed queue change or terminal turn event wakes only its thread's
  dispatcher. Response text and unrelated journal writes do not scan other
  queues. A recovery pass runs once per second to catch runtime state that
  settles after its event and retry retained-content cleanup; it reads queue
  identities without decoding their full state. Overlapping passes share one
  discovery only, so a queue still waiting on a slow admission never stops a
  later pass from advancing the others. Per-thread ordering
  and current-authority checks still precede admission.
  A text, folder or checkout message sent while the thread's turn runs steers that
  turn where its runtime steers (maintainer decision, 2026-11-21; text threads since
  maintainer decision, 2026-12-13, which replaced the earlier rule that a text thread takes no steering). The dispatcher,
  once its next message has passed every dispatch check and found the thread
  busy, offers it to the running turn's provider connection (`steer`, as the
  person's note, `source: "person"`), only when the turn runs on the thread's
  own provider instance, no compaction or recovery holds the thread, the
  message is text alone and does not open with `/`, and it waits under a live
  window at this host or under a device the host's own person paired at Full
  (maintainer request, 2026-12-26). A restricted device's message (one below
  Full or unproved) keeps the limits of a turn the device sends itself,
  which a turn a window admitted does not carry, and the host's own scope
  speaks for no one, so neither is steered.

  A device at Full acts as the host's person, yet a turn it sends lacks four
  things a window's turn may have, and steering gives it none of them:

  - A level above the thread's: a window can hold Full access in checkout threads for its
    session alone, and a routine's turn keeps the level it was given. A device's
    message is not offered to a turn that runs above the level the device's own
    turn would run at. It waits.
  - The granted documents of [`octant_document`](agent-tools.md#documents-and-media)
    and the [Agent access folders](code-worktrees.md) of checkout threads, which only a local
    window's turn may use, and, below Full access, a
    [finish wait](routines.md) armed with no card.
    The turn takes the message, and from then until it ends it is held to a
    device's limits: both tools refuse, and below Full access a wait it proposes
    keeps its card.

  The hold is set before the runtime is asked, so nothing can run between, and
  lifted if the runtime declines the message. It lives in memory on the running
  turn alone, as the turn does. The steered message is journaled with the device
  as its actor. A text message is steered under these same checks; a text turn that
  a multi-model pool routed to a provider instance other than the thread's is
  not steered, and the message waits for the next turn (maintainer decision,
  2026-12-13). A decline reason is not a queue message: it
  travels with the denial of a provider runtime's tool-call ask, so the host
  hands it to the agent from anyone who may answer that ask, a paired device
  included. Where the runtime takes it with the denial, the host journals it
  the same way, as the answerer's message on the asking turn, never marked as
  typed. Where the runtime takes no reason, the answering client sends it as
  its next queue message, which keeps the queue's rules above. A message the runtime takes settles in the
  queue as `steered` and is journaled as `thread.message-steered@1` on its
  own aggregate (the mode, the thread, the running turn's key: a text turn id, a folder request
  id or a checkout operation id, the queue message id and the text), which the
  text thread read (`FolderlessTurn.steeredMessages`), the folder turn projection and
  the checkout conversation read attach to that turn, once per message, so replay
  and a rebuild show it where it was. A message steered into a text turn is
  part of what the person said in that turn (maintainer decision, 2026-12-13).
  Retry sends the turn's message followed by each steered message as its own
  paragraph; a turn whose message opens with `/` is retried with its message
  alone, so a command is never extended. Resume continues the attempt's own
  session and replays nothing. The history the host rebuilds for a later turn,
  a compaction, a provider handoff, a branch (which journals the messages
  again as records of its own turns, in the same transaction as the branch,
  as a folder fork does), the export, a `#thread` mention, host search and
  person memory read them after the turn's message. An open desktop text
  transcript reads the thread's newest turns again when a message leaves its
  queue while a reply runs. A read that answers after a newer reply frame is
  on screen only adds the steered messages to what is shown, so nothing
  streamed is rolled back.
  Rationale: a per-attempt record (`chat.attempt-message-steered@1`) was
  considered and rejected. A text thread already keys steered child results and helper
  questions by turn id, and Retry replays the turn's steered messages either
  way, so a second record kind would only duplicate every reader. The transcript shows it as the person's message labelled
  "Sent while the turn ran", on the desktop and the phone alike. Its journal
  append invalidates the turn's mode on the change feed (`chat-navigation`,
  `work-navigation` or `code-navigation`), as any turn change does, so readers of the thread list
  and of a transcript read afresh see it at once. An open desktop folder
  transcript follows its turn's stream, which carries no steered message, so
  the host also sends that stream `snapshot-required`: the view reads the
  transcript again while the turn runs and shows the message. That read
  holds the reply, tool steps and task list streamed so far, so none is
  rolled back. A retry notice it does not hold is cleared until the next one
  is announced. The subscription stays open after this frame, because no
  frame was lost and a goal-loop round on the same feed still waits for the
  turn to settle; a feed that did lose its place ends as before. A separate
  frame for the message was rejected because an older client cannot decode a
  frame kind it does not know. An open desktop checkout transcript has no such
  frame and its operation stream carries no steered message either, so it
  takes the message in when the window hears the `thread-message-queue` change
  the message leaves the queue with: an open thread whose running turn this
  view follows reads its two newest turns and takes only their
  `steeredMessages` from that read. A view that loaded the thread settled does
  not follow a turn started in another window, a Zen card, a split pane or by
  an agent, because a provider turn is journaled on the operation and the
  thread's own stream never hears of it. It learns of one from the thread
  list, which the window re-reads on the `code-navigation` notice a turn start
  raises (a paired browser on its list refresh): when the list says the open
  thread is working at an activity sequence the view has not looked at, the
  view reads the conversation once and follows the turn through the same poll
  and operation stream a read at open starts. When the activity moved but the
  list says the thread is settled, as for a turn that started and finished
  between two reads of the list, the view looks at the newest turn alone and
  reads the conversation only for a turn it does not show or one that runs; a
  host without the window read gets no such look. A look that finds the
  newest turn on screen in the state the host holds records the moved
  activity as read: what moved it was not a turn (a terminal's output, a Git
  or review read, all journaled on the thread), and left unread it would send
  the open thread's row back to Finished for work the person did
  themselves. A turn on screen in an older state keeps its mark. Asking for a
  thread's shell before one was started moves no activity at all, because the
  host journals nothing for that lookup. This costs one light read
  in each open view of the thread whenever its activity moves while settled,
  including once after each turn the view itself followed or sent. A queued
  turn that becomes the newest as the followed one ends is read once by the
  followed turn's poll and streamed in its place, unless it is a turn this
  window is sending or streams itself. It does not look while it follows a
  running turn, is sending one itself, or is still on its first read, so it
  never opens a second stream or reopens a turn it settled; a turn waiting on
  the person does not stop it looking, and a look that fails is tried again
  five seconds later, since a settled thread's activity may not move again;
  a first read of the thread that failed leaves its activity to be looked at
  too. Any read of the conversation while this window's own send streams a
  turn, such as the one a rename from another window brings, keeps that turn's
  rows and tool steps as shown, because the send's stream writes the reply
  row it created and a second stream of the turn is refused. Reading an open
  thread again in place (a rename, a retry) keeps the transcript an earlier
  read of it loaded when that read fails, and says the history could not be
  refreshed, so a reply this window's send streams keeps its row; a first read
  that fails for a thread kept from an earlier visit clears it and where Load
  earlier had got to, so the next read starts the thread as a first open
  does, and for a fork reads its first inherited page too. A stream commits
  all the reasoning it has shown since the turn's start, not the chunks since
  its last commit, so a read that already holds a chunk the stream has not
  shown yet does not show it twice. The steered messages are held apart from the transcript and only ever grow, so the read
  cannot roll back the reply, tool steps or tasks the stream is writing, and
  a slower read of the conversation cannot take a shown message away. Reading
  on every `code-navigation` notice was rejected because most of those say
  nothing about the open thread; a new operation event or frame was rejected
  because an older client cannot decode it. A browser the host says acts as its person follows the change feed and re-reads checkout navigation and the steered messages on their notices, with a thirty-second recovery read while visible (maintainer decision, 2026-12-13). Any other paired browser subscribes to no change feed, so it takes the messages in on the running turn's own poll (within about two seconds) and on its five-second list refresh, which stops while the tab is hidden. Each such read costs the host the two turns' fold, the thread's
  steered-message records and, on a thread with earlier turns, one usage row
  per earlier turn, so one queue change costs a window one read per open checkout
  thread whose running turn it follows; a turn found through a read is polled
  at the same price every two seconds anyway. The phone follows a running
  checkout turn through its operation events after a cursor, and re-reads the
  thread on a short cadence only while a turn waits, the events cannot be read,
  or a frame changed something they do not carry. While it shows the newest turns settled, it looks
  at the newest turn alone, without its text, every ten seconds while in
  front (the price of one poll), and refreshes once when the host's newest
  turn is not the one it shows, even one that already finished, or runs or
  waits again; an anchored search page does not look. When the running turn is
  one the queue admitted itself, that message stays at the head as
  `accepted` until its turn settles, and the message behind it is offered to
  that turn under the same checks, one at a time, in order. A message
  the runtime refuses, or a steer that
  fails, leaves it queued for the next turn, and the queue does not offer that
  message again; a connection with no `steer`, or a turn whose runtime does
  not have its prompt yet (the connection's `send` has not returned and the
  runtime has sent no event: it is still opening the session), offers
  nothing and changes nothing, so the message is offered again on a later
  pass rather than refused for good. A runtime silent through its first
  request, such as the Octant Harness waiting on the model, is offered the
  message once `send` returned. The runtime is asked
  outside the queue's per-thread lock, since the Octant Harness answers only
  once the note is in the conversation, which a pending tool approval can
  delay indefinitely: meanwhile the person can still queue, pause and edit
  or remove other messages, and the offered message alone can be neither
  edited, removed, moved nor dispatched until the runtime answers, so it
  never reaches two turns. The queue read marks that message `steering`
  (host memory, never journaled), and the host publishes a
  `thread-message-queue` change when it starts or stops waiting, so a client
  disables its edit, move and remove controls and says it is being sent into
  the running turn. Both the mark and the change come only once every check
  passed and the runtime is actually asked: the queue's once-a-second pass
  offers a message the port rules out at once (a text turn, a runtime that
  cannot steer), and announcing those would make every open queue panel
  re-read unchanged data each second. A provider-switch handoff, a child's parent
  context and a thread export carry each steered message as a user message
  of its turn, after that turn's prompt, with the time it was sent, under the
  same limits and redaction as the turn's other messages. The conversation a
  folder or checkout thread's compaction summary reads, a checkout handover summary's
  included, and the earlier-turn context a folder turn rebuilds carry them too,
  in the order they were sent, after their turn's prompt, each under a source
  of its own that names the turn and the message; every other message keeps
  its source, so a saved summary still covers what it covered. A `#thread`
  mention, a Side Chat's source and an agent's read of another thread carry
  them as user lines of their turn, message search finds them with their
  turn's prompt, and a folder fork copies those of the turns it carries. A turn
  a rewind removed takes its messages with it in all of these. Search indexes
  a message when it is journaled, so one sent before this rule is found after
  the next index rebuild. The message is not marked as dispatching
  before the steer: a restart while the runtime takes it also ends the turn
  that took it, and the still-queued message then follows the ordinary
  restart rules rather than being lost. Which runtimes steer is the provider
  connection's own answer
  ([Provider runtimes](runtime-acp.md#approvals-kept-for-the-session-and-steering)).

## Taint inheritance

A fork or Restore from here copies its source's conversation, and a harness
fork its tool results too, so a thread made from a source marked with
outside content starts marked. A checkout creation with a `forkedFrom` origin
whose source is marked appends `thread.external-content-ingested@1` on the new
thread
(`external-content`, label `code-fork`, content reference
`code-fork-<source thread>-<fork turn>`) before it journals the thread, so no
moment exists at which the thread is created and unmarked; a mark that cannot
be journaled refuses the creation and removes its worktree. The mark and the
thread commit as one journal unit, so a creation that fails after the mark
leaves no mark behind: only a person's clear may forget a mark, so a failed
creation is never undone by a later event. An unmarked source
makes an unmarked thread. The source's mark is read when the creation is
checked, as its handoff reports it. A source a person cleared is unmarked, and
its fork starts unmarked: the clear holds until the next ingestion, and a
fork brings in nothing the person has not reviewed. A source marked again
after its clear marks its fork. The new thread's mark is its own. It
survives replay, a purge of the new thread erases it, and a person clears it
there like any other.

A text branch (`branch-chat-thread`, which a text thread's Restore from here also
sends) copies its source's messages and completed replies, so a branch of a
marked source starts marked by the same rule: the mark (`external-content`,
label `chat-branch`, content reference
`chat-branch-<source thread>-<branch turn>`) and the branch commit as one
journal unit with the mark first, and a mark that cannot be journaled refuses
the branch with nothing created. The source's mark is read from its
outside-content projection when the branch is made; the cleared-source,
replay, purge, and clear rules above hold unchanged.

A follow-up a model suggested on a marked thread starts marked too, in every thread, by the same rule (label `follow-up`, content reference
`follow-up-<source thread>-<new thread>`), as did a thread a side task started
before side tasks ran as agents. It copies no transcript, but its title and
prompt are text an agent wrote after reading what marked the source, and
nothing bounds what that text can carry. Starting one is not a review the way
a clear is. A side task the person starts now creates no thread: it is an
agent of the marked thread, admitted through the same outside-content gate the
thread's own delegation meets
([Agent runs](agent-runs.md#a-side-task-the-person-starts)), and its result
marks the thread as any child result does. The host's follow-up creator reads the source's mark when it creates the
thread and hands the mark to the text, folder or checkout creation as a host-only
input no wire command can carry; a source a person cleared passes on nothing.

A thread a person confirms from a checkout planner's proposal starts marked when
the planner thread is marked, by the same rule (label `planner-proposal`,
content reference `planner-proposal-<planner thread>-<proposal>`). The planner
agent wrote the proposal's title and intent after reading whatever marked its
thread, and the intent becomes the new thread's opening prompt; confirming
reviews the proposed work, not what the planner read. The planner service reads
the planner thread's mark at the confirm and hands it to the checkout creation as
the same host-only input; a mark that cannot be journaled refuses the confirm,
creates nothing, and leaves the proposal pending.

A worker thread a coordinator starts begins marked when the coordinator is
marked, by the same rule (label `coordinator-start`), whether it starts at once
or from an approved proposal; the detail is in
[Coordinator threads: outside content](coordinator-threads.md#outside-content).

Fork, branch, follow-up, and planner proposal journal their marks through one
shared step.

A folder-to-checkout promotion starts its linked checkout thread unmarked. The proposal
names a folder Project, not a folder thread: its summary is text the person typed
into the proposal, its artifact refs are opaque names the host checks for
leaked authority and never reads into the checkout thread, and the linked thread
takes only that summary, as its title. No agent-written or outside text
crosses, and there is no source thread whose mark the host could read; marking
from one would mean trusting a thread id the client names. A promotion that
comes to carry a folder thread's transcript or text an agent wrote must mark by
the rule above.

A `#thread` mention or a Side Chat's source brings another thread's
transcript into a turn, so a source marked with outside content marks the
thread reading it (labels `thread-mention` and `side-chat`, content reference
`<label>-<source thread>`). The host reads the source's mark after reading its
transcript and appends the reader's mark before it hands the framed text to
the turn, the order the sibling-thread `read` keeps, so the reader's provider
never sees a marked source's text on an unmarked thread. A mark that cannot be
recorded withholds the text: a mention is answered as unreadable, which costs
the mention and not the send, and a Side Chat turn is refused. The reference
names the source, so mentioning one source again journals nothing new until a
person clears the reader. The sibling-thread `read` marks its caller on every
call, whatever the target, because an agent chose to read; a mention or a
Side Chat is the person's own choice of thread, so an unmarked or cleared
source passes on nothing, as for a fork. A person-returned Side Chat reply inherits the sidecar’s mark under
`side-chat-return`, after the exact selected reply and retained receipt are
revalidated and before ordinary send, queued delivery, retry or resume reads it.
An unreadable reference or a failed mark refuses admission; an edited excerpt
never silently becomes trusted plain prose. Text, folder and checkout mentions share
one resolver, and a thread that mentions itself is not marked again. A Side
Chat's state section also carries finished subagents' replies, and a reply
marks its parent only when it is delivered, which waits while the parent's
turn runs, so each reply in that section marks the sidecar itself (label
`subagent-result`, content reference `subagent-result-<run>`) by the same
order; a reply that cannot mark it refuses the turn.

A Canvas carries the mark of what wrote it. Every Canvas version commits
through the Canvas event store, and when the thread the Canvas belongs to, or
the managed child writing it, is marked at that moment, the store first appends
`canvas.outside-content-carried@1` (aggregate `canvas-outside-content`, one
event per writer, naming the writer and the first marked version) in the same
journal unit as the version, so no moment exists at which the Canvas holds that
text unmarked; a mark that cannot be read or recorded refuses the version
(a create, revise, board drag, refresh, or adopted version is refused with
`unavailable` and a message to try again, never reported as a race). This
covers an agent's create and revise, a child's, a hand-off document, a person's
edit, and a version taken from another computer, which marks the thread it
lands in first (`Synced from …`). A version taken from another computer is
recorded under its own author, an agent whose id is the version's id, and the
Canvas carries that author whenever the thread it lands in is marked, so a
person's clear of that thread never makes the synced text the thread's own. A version taken before it recorded its own author is named the same way at host start, from the thread's journaled ingestion of it (`replica-artifact:<canvas>:<version>`), which a clear does not erase. The Canvas tool's `read` and `preview` are how
another thread's model reaches a Canvas (any Canvas of its Project, by id; a
Canvas a text thread owns outside every Project answers only that thread), so
both mark the reader (label `canvas`, content reference `canvas-<canvas>`)
after the Canvas is read and before anything from it is returned, when the
Canvas records a writer other than the reader or the thread it belongs to is
marked now; the second rule covers a Canvas written before marks were recorded
at write time. A reader that cannot be marked is not given the Canvas. Every binding follows this
rule, text included: only a `read` or `preview` that returns content from a
marked Canvas marks the reader, and a revise that edits single blocks or keeps
some, because the result holds blocks the author did not read. So `describe`, a
create, a revise that replaces the whole Canvas, and a read
of a clean Canvas leave the thread unmarked. A child
is marked under its run, as its other tools are. A writer reading its own
Canvas passes on nothing. The mark recorded at write time is the Canvas's own:
a person's clear on the writer reviews what that thread read, not every thread
that will read the Canvas later, so it leaves the Canvas marked. It survives
replay, and a purge of the Canvas, or of the thread it belongs to, erases it.
A text Canvas selection carries only its name into planning, never the
Canvas's text, and a Canvas's mirrored or exported files are files: another
thread that reads them with its own file tools is not marked, as for any file a
marked thread writes.

## Steps past the limit

A text attempt and a folder turn keep tool steps up to the person's tool-step
limit and set `toolStepsTruncated` past it. Beside it they carry the optional
`toolStepsSkipped`, how many calls past the limit got no row, counted as each
call starts (a call whose start was never seen is not counted, so the figure is
a floor), journaled in the same truncation update with no new event kind and
rebuilt with the rest of the attempt or turn. It is absent on a record kept
before the host counted, which is not zero. The checkout conversation turn carries
`stepsTruncated` and `assistantTruncated`: the first says the page's 64 steps
are fewer than the turn made (the full set is read from the operation's steps
read), the second that the reply had more than 256 parts and the parts past
them are not kept.

## Tool-call records

A host setting, on by default (Settings › Data & storage › Tool-call records,
`keepToolCallRecords`), keeps a bounded copy of what each text and folder tool
call was given and what it returned, so a person can inspect afterwards what
an agent ran and got back (maintainer request, 2026-11-12).

- **Where.** A record is thread content in the host database's
  `thread_tool_call_record_store`, never the journal: no event carries the
  text, a rebuild does not touch it, and nothing is added to the journaled
  step. Rationale: A text thread journals a turn's whole step list on every tool event,
  so text kept on the step would be written again by every later event. A
  record is found by the mode, the thread, the turn (a text attempt id or a
  folder turn's request id) and the tool call id the step already names, so the
  journal holds no reference of its own.
- **Bounds.** At most 16 KiB of input and 64 KiB of output a call, each cut at
  a character boundary and marked `truncated` when the call's text was longer,
  whether the store or the adapter cut it. A turn keeps records for no more
  calls than it keeps steps, so none is limited by count at Full access
  unless a person set a number there. A thread's records hold at most 16 MiB together;
  past that the thread's oldest records are dropped, so the newest calls stay
  inspectable. The bounds are fixed: they size stored data.
- **What is recorded.** A tool Octant runs for a turn (an app-managed tool
  request: Octant's own tools on every provider, and every tool of an Octant
  Harness turn) is recorded by the host from the request and the result it
  answered with. A runtime's own tool is recorded from `tool-call-content`
  runtime events, which carry a call's input or output and exist only for
  this: Text and folder hand them to the record, and checkout threads, a helper agent's
  session, and every other consumer drop them before anything could journal
  them. Claude reports its own tools this way (a file edit or write keeps the
  path alone, not what was written, and a tool disabled in Plan reports
  nothing); Octant's own tools reach Claude as `mcp__octant__` calls and are
  left to the host's record. Upstream limit: Codex, ACP, OpenCode, and Pi send
  no `tool-call-content`, so their own built-in tools keep no payload record.
- **Secrets.** Runtime events pass the shared driver boundary's redaction and
  the store redacts again before it writes, so a known key format or a value
  the credential broker issued is kept only as the redaction mark. A call
  whose input names a protected secret file (an absolute or home-rooted path
  on the list in force) keeps its input and not its output, marked
  `outputWithheld`: redaction recognises key shapes, not every credential a
  file can hold. Withholding fails closed: an output is kept only when the
  call's whole input was judged within the life of the call and named no
  protected file. An input that was cut before it was judged (the Claude
  adapter cuts each event's text), arrived while recording was off, named
  more paths than are judged, or never arrived leaves the output withheld.
  The verdict is held by the turn's recorder, not the stored row, so a row
  the thread's byte total drops cannot lose it. This changes what is
  recorded only; the secret guard refuses or allows the call exactly as
  before.
- **Data rights.** Deleting a text thread and purging any thread remove its
  records, and a tool event that arrives during or after either keeps
  nothing. Retention purges through the same thread purge. A thread export a
  local window asks for, and so Export my data, carries them as
  `evidence.toolCalls`, each with its turn. Leave no trace governs person
  memory, which never reads these records; such a thread keeps its records
  with its transcript until it is deleted or purged. A text branch or a folder
  fork starts with no records of its source's calls. Turning the setting off
  stops new records at once, a running turn's included, and leaves the ones
  already kept.
- **Reading.** The tool row opens to show the call's input and output, read
  from the host when the row is opened (`POST /api/threads/tool-call-records`,
  which checks the caller may read the thread). A local window or a Full
  host-person paired device reads them (maintainer decisions, 2026-11-12 and
  2026-12-11; built for local windows and Full host-person paired browsers,
  bounded and redacted as sent by the host; restricted, read-only,
  approve-and-steer, unproved devices, and agent grants are refused and
  show summaries alone). An Octant Harness
  turn's runtime announces no tool call of its own, so the host gives each of
  its calls a row when it takes the request: started while the tool runs,
  then completed or failed, keyed by the request id its record is kept under,
  so the row opens the record like any other (maintainer decision,
  2026-11-13). A runtime that announces its own calls gets no second row for
  a tool Octant ran for it.

### Connector apps

The interactive app a connector's tool named
([Connector apps](connectors.md#connector-apps)) is kept beside the call
under the same setting, because it holds the call's input and result.

- **Where.** In the host database, never the journal. The tool step carries
  only `connectorApp: { pageDigest }`, the page's SHA-256, on text, folder and checkout steps alike; older journals decode unchanged and no event is added.
  `thread_connector_app_store` holds one row per call, keyed by mode, thread,
  turn (a text attempt id, a folder turn's request id, or a checkout operation id)
  and tool call id, with the input and result, which parts were left out, the
  extension, component, version, server and tool names, the `ui://` address,
  and the declared domains and permissions.
  `thread_connector_app_page_store` keeps each page once per thread by its
  digest, however many calls draw it. A rebuild touches neither.
- **When kept.** The call succeeded and its result is not marked as an error, its tool names an app, the page was read
  inside the call's timeout, its ingestion was recorded, and
  `keepToolCallRecords` is on, read at each write. Input and result are
  redacted as records are. When the call's whole input names a protected
  secret file, or cannot be judged, the result is left out as a record's
  output is withheld, whatever redaction would have found.
- **Bounds.** A page over 5 MiB keeps no app and the step no receipt. An input
  over 512 KiB or a result over 2 MiB keeps the app and leaves out only that
  part, stored as null and marked left out (maintainer decision, 2026-12-07). So
  page, adapter, input and result fit the page size the remote gateway carries
  to a paired device. A thread's apps hold at most 64 MiB together, counting
  each page once and every kept input and result; past that the thread's
  oldest calls lose their apps, and a page goes with the last call that draws
  it, so the newest apps stay drawn. The call being kept is never dropped for
  itself. Rationale: distinct pages and results would otherwise grow one
  thread's store without limit, and 64 MiB holds eight of the largest apps.
  Like the records' 16 MiB total, it protects no hard line and refuses
  nothing a person or agent does: it is fixed because it sizes stored data.
- **Data rights.** Deleting a text thread and purging any thread remove its
  apps and the pages they use. Host import copies them with the thread. A
  text branch carries each carried attempt's app rows under the branch's new
  attempt ids, with the tool rows that draw an app; a checkout fork carries the
  rows of the source's turns through the fork point under the same operation
  ids (maintainer decision, 2026-12-07). Export carries the step's receipt
  only.
- **Notes.** A note an app leaves for the model
  ([Connector apps](connectors.md#connector-apps)) is kept in
  `thread_connector_app_note_store`, one row per call keyed as the app rows
  are, with the server name, the connection it came from (extension and
  component), the text (at most 16 KiB) and when it was written; never in the journal, and a rebuild does not touch it. The next
  note from the same call replaces it and an empty one deletes it. A note is
  kept whatever `keepToolCallRecords` says, because the model reads it on
  every later turn; a purged or deleting thread keeps none. A turn sends the
  newest notes first, at most 64 KiB together, and none from a connection
  whose agent access is Off or whose connector is disabled or uninstalled; the oldest past the total stay kept but unsent.
  The total keeps what every turn sends unseen small, under "a spend ceiling
  the person set holds at every level", and holds four of the largest notes. Delete and purge
  remove the notes with the apps, and a text branch or checkout fork carries them
  under the same turn mapping as the app rows. Host import copies them with
  the thread; on a later import a thread that comes over takes Octant's notes
  whole, replacing and removing Nightly's rows, because a note is revised in
  place and add-only copying would keep stale text. A held-back thread keeps
  its own.
