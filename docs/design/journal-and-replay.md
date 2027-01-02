# Journal, projections, and replay

[Architecture](../architecture.md#persistence) states the system boundary.

## Storage records

The host rebuilds [storage locations](connectors.md#storage-locations) and
file links from `storage.profile-changed` and `storage.link-changed`. Their
version 1 payloads identify the owner, generation, scope and policy with
opaque references and digests. Paths, account secrets, proposal contents
and the earlier bytes of a linked file stay out of these events. A retired
link cannot be reactivated. A new selection requires a new grant.
For queued attachments, a digest of the link and attachment IDs lets cleanup
skip unrelated private bindings. Check the matching private binding and
current ownership again before retiring a link.

Before erasing a thread's journal, the host removes the private bindings for
every revision of its links, including retired links. If cleanup fails, the
next purge can retry from the journal after a restart. The original files and
the account's shared credentials stay in place.

Before changing an original, record the dispatch in the document operation
journal. Commit the verified receipt and the new link revision together.
An unresolved dispatch blocks writes to that target across restarts, even
after unlinking. A person who selects the same target again can check the
result by reading it. The private recovery record retains only the operation
and entry references, digests and evidence of file identity. Reconciliation
cannot grant access to a retired link's history.

`storage.history-policy-changed` records the thread's opt-in.
`storage.history-entry-changed` records capture, confirmation, restoration
and removal by opaque identifiers. The host checks the removal record before
using the private [version store](workspace.md#version-history-for-linked-files).
Rebuilding projections cannot recover deleted content.

[Artifact destinations](canvas.md#artifact-destinations) use
`storage.rule-changed`, `storage.delivery-intent` and
`storage.delivery-outcome` to rebuild the routing choices and each
destination's result. Replay makes no provider requests, reissues no writes
and exports no earlier versions.

## Personal thread ownership

The latest `thread.personal-move@1` record projects ownership directly from
the journal. Outgoing records use the source thread id on
`personal-thread-move-out`. Incoming records use the unique move id on
`personal-thread-move-in`. These streams are separate from historical moves.
Only metadata and a digest enter the journal. Verified text waits under a
new local content id in the receiving host's text content store, with no
runnable thread. All move transitions use an outer transaction with SQLite
`synchronous=FULL` or stronger, verified before the write and restored
afterward. The private listener sends receipts after durable commit.

1. Preparing blocks source mutations including plan edits and late journal
   and queue writes. The same fence protects a read-only source after a
   checkpoint continuation. A fork leaves both plans writable.
   Keep only a digest of the related source schedule revisions and armed
   completion waits. Check it again before release, including after restart.
   Also retain the reviewed presence of a running Project terminal.
   The schedule and terminal checks stay local. Before releasing a folder
   thread, recheck any reviewed scratch documents after the conversation
   export. A changed document leaves the preparation cancellable.
   With untracked files the source records a digest of the ordered local
   inventory and the selected positions. On retry, resolve positions only
   after checking that digest. Neither file names nor file bodies enter
   the journal. An older preparation without a selection cannot pick up
   newly appearing files.
   The destination records preparation with the staged text. A cancellation
   records intent first, then waits for the destination's durable cancellation
   and removal of staging. Expected versions exclude a delayed prepare reply.
2. The source records release before asking the destination to activate.
   From release onwards the source stays read-only even on timeout, restart
   or revocation. A pending move must never be treated as safe to shut down.
3. Activation commits the new thread, its outside-content mark, the receipt
   and either staging removal (text threads) or history binding (folder and checkout threads) together.
   A text thread with text files stages each original once and binds its turn
   references by position. Serialize activation for the destination thread
   so an overlapping retry cannot purge the first import. Finalize files
   under fresh local IDs before journaling the turns and file metadata.
   Reused files belong to the thread with references on every sending turn.
   When a checkout move includes files or commits, staging holds the reviewed
   history and file layers until the
   destination verifies the restored worktree and index. The activation
   transaction binds a conversation-only history record and discards staging.
   The journal can record base, tip and count. Raw commits and file data
   stay out of the journal and the provider history.
   A retry of the same id returns the existing receipt. Only a matching receipt completes the source record.

An opted-in [checkpoint](hub-and-spokes.md#moving-a-personal-conversation)
uses the same incoming event with phase `kept`, a `keptUntil` deadline and
a `move.checkpoint` timestamp and optional count of new files left behind.
The source writes no outgoing preparation. Bind the move id to the source
journal head, plan version, review, note and local new-file inventory digest.
Include metadata even for excluded new files to detect edits under unchanged
names without reading their bodies. Derive the destination thread id
from the move id so both computers identify the
same copy after a restart. Replacing or expiring a checkpoint records
`cancelled` and removes staged text and note together. Sweep on startup,
hourly, on link changes and when listing.
Compare checkpoints of one source thread by revision first and then by
capture time so a clock correction cannot undo a later turn. For checkpoints,
the revision adds the number of journaled turn events for that thread to
its thread version. Turns and rewinds have their own streams. Check those
streams across the export, including while attachments are read. Planned
moves keep the thread version alone, as did earlier checkpoints. Activating a
planned move or recording a read-only source retires the original's remaining
checkpoints on that destination. Reject late deliveries of those copies.

Only the destination's local window may promote a kept checkpoint to
`prepared` and activate it. The sender cannot cancel or activate it.
An active receipt without `checkpointOutcome` still needs a report.
Rechecking the source either appends `complete` with `source-read-only`
or `cancelled` with `both-continue`. Repeated reports return the recorded
decision. A late report cannot displace a planned move. The destination
adds that outcome to its active receipt. Earlier moves and grants without
checkpoint fields replay unchanged.

For an opted-in checkout continuation, the activation transaction also records
the initial thread version and managed checkout id. With selected new files,
retain a digest of the expected destination inventory locally. Recheck it
before reading untracked content for the first turn. Only fresh activation
returns these to the confirming window. A separate, authorized turn records
`moveContinuation` on its start. This consumes the single submission even
if the host stops before recording a result. Neither operation replay nor
restart recovery may launch that message again.

For folder and checkout threads the staged text becomes retained conversation history under the
destination thread id. Its `thread.personal-history@1` record on
`personal-thread-history` names the content id, digest and first-turn
delivery state. An optional note has its own content id and digest.
Store its text under the `move-note` role in the same thread's content
store. The outgoing preparation records the reference and any summary
outcome. Retries read the same checked bytes without a provider call.
The incoming preparation records a local reference and binds it to
history on activation, even when the conversation is separated from
staged files. Cancellation removes the staged note. Earlier records
without note fields keep the same behavior. Replay retains the read-only
text after delivery while preventing repeated provider handoff. Purging
that thread deletes the retained bytes.

A signed [Git handover](code-worktrees.md#git-handover) records
`thread.git-handover@1` in a separate `personal-git-handover` stream.
The stable review ID binds the two hosts, receive grant revision, repository
digest, commit and Plan restriction. The second event names the new thread
and commits with its creation and purgeable history in one transaction.
Neither note nor repository URL belongs in the journal. A repeated notice
cannot reopen a continued handover or replace its origin.

## Thread snapshots

The journal remains authoritative. Each thread has one `ThreadId` and one
`Thread` snapshot in `thread_projection`. The host projects events using
their versioned decoders, checks the ID, version and binding against the
source stream, and stores the current snapshot. A read validates the
indexed columns against that snapshot. The latest usage recovery event
overrides any embedded copy. A command uses the live journal version when
a turn or attachment has advanced the stream since the last snapshot.

The host and clients use the same thread ID for every binding. A narrower
reader checks for the required folder grant or checkout before exposing
its fields. The stored aggregate type is `thread`. Its stream key
(`thread.text`, `thread.folder` or `thread.checkout`) scopes versions,
replay and lookups. Creating or editing a thread writes `thread.created@1`
or `thread.updated@1`. Only the actual grants in the validated snapshot
can authorize operations. Replaying a stream replaces only its snapshots.

On the first host start after upgrade, the [migration runner](#persistence)
verifies a backup before changing the store. Migration 149 consolidates
snapshots and preserves transcript keys. Migration 150 converts the journal,
heads, snapshots, workspace panes, terminal actions, visibility settings,
usage and spending references together. It removes the temporary views.
[Migration 151](../../apps/server/src/persistence/threadRecordMigration.ts)
renames the transcript, evidence, settings and recovery tables and the
known journal events for each binding. It carries over the settings and
routing stream keys in the journal, heads and import history. SQLite keeps
the existing indexes on large tables to avoid rebuilding them during startup.
An unknown event stays unknown for the journal check. Rewriting or removing
a folder turn still invalidates the saved turn snapshot.
Existing IDs, versions, order, checkout bindings and event authors survive.
Missing folder access and delivery outcomes receive only the defaults their
original readers used. A projection checkpoint catches up folder snapshots
from the journal. Migration 156 (`add_extension_project_offer_mode`) adds the
tri-state `mode` column (`inherit`, `pin`, `suppress`) to
`extension_project_pin_projection` and backfills it from `pinned` while keeping
`extension.project-pin-changed@1` frozen alongside
`extension.project-offer-changed@1`. Migration 165
(`accept_managed_onepassword_journal_records`) advances the store version for
the redacted `managed-onepassword.*` records on `secret-store.recorded@1` so
older builds fail closed instead of misreading the journal.

The upgrade changes known fields on their owning records. Message bodies,
provider data, signed receipts and historical digests stay intact. Original
attachments and continuation receipts keep their existing locations. The
host reads an original file from the same directory used to finalize it and
checks the saved size and digest before passing it on.

Before retiring the backup, the host checks the migrated journal, including
the ID, version and resource binding of each recorded thread. The maintenance CLI
and import follow the same rule when they open a store first. A failed
upgrade or journal check restores the pre-upgrade store. The host refuses
new writes while an interruption marker remains, since recovery would undo
them on the next start. A later start skips completed migrations.
New move records use the current field names. Replay accepts a complete
older record through the [move adapter](../../packages/contracts/src/threadMoveWire.ts)
and rejects mixed names for the same field. Transfer requests and signed
receipts keep their published encoding. The adapter translates known
fields on the relevant message only.

Each browser upgrades its own tab references, read positions and preferences
when it opens them. A current value takes precedence over an older copy.
The composer upgrades saved drafts and recovery locations together in the
browser’s database. If a recovery location already has a newer draft, the
older draft goes to saved drafts. First-send receipts keep their identities
so a retry can still find the original message. The phone upgrades saved
reading positions when it restores the paired session.

New IDs are unique across all routes. Older stores can have an ID in two
streams. The snapshot key includes the original stream so both histories
survive upgrade and replay. A scoped reference still identifies its own
history. An operation with only an ID, including a move, must refuse an
ambiguous source, even while one of its snapshots is missing. Never try a
different binding when the requested operation is unavailable.

## Persistence

The latest `remote.computer-link-changed@1` event in each
`direct-computer-link` stream is this host's decision for one other host.
The stream key is the peer's host ID. Check its expected version on each
change. Keep public endpoint identity, the local identity binding, scope,
expiry and actor. A null grant ends access and prevents an earlier grant
from returning on replay. Rebuild the in-memory index from journal heads and
check the current key and time before using any entry. As with other remote
authority records, another host cannot import these decisions.

The peer-keyed `direct-computer-link-routes` stream stores the grant
version and ordered verified origins in `remote.computer-routes-ordered@1`.
Null restores automatic order. Check both stream versions on change.
Ordering cannot grant access, renew an idle deadline or invalidate a
reviewed move. Carry a manual order into a new grant in the same transaction
only while the prior grant is active and the identity, certificate and
verified address set match. Replay ignores an order for any older grant.
Dial results are ephemeral.

The direct reminder sender keeps one replaceable cache row per owner
in `direct_wake_report`. The link version, report ticket, opaque times,
optional LAN hardware address, expiry and last wake packet time survive
restart outside the event journal. Only a current grant can use the row.
The owner rebuilds its private mapping from local routines on restart.

The host records a checkout Project's lasting conversation with
`checkout.project-conversation-bound@1` on the Project-keyed
`code-project-conversation` aggregate. Its first append and the checkout thread
creation commit atomically. Window access to the Project guards resolution.
[Coordinator threads](coordinator-threads.md#project-owned-conversation)
owns dispatch, reporting, and lifecycle.

Durable caller retry keys for external and local MCP mutations
([Agent access: Durable caller retry keys](agent-access.md#durable-caller-retry-keys))
append `agent-access.mutation-claimed@1` and `agent-access.mutation-settled@1`
on the caller-scoped `agent-mutation-receipt` aggregate (excluded from
cross-host store import) and project idempotently into `agent_mutation_receipts`
as part of the agent-access projection. Neither event carries raw prompts,
credentials, raw file paths, tool outputs, or free-form provider error strings;
rebuilding or replaying the projection never starts a provider turn or
re-executes a command, and startup crash recovery settles orphaned `pending`
claims solely by inspecting the authoritative thread journal for the mandatory
`(threadId, plannedTurnId)` pair.

Each change to a plain-folder thread's repository selection appends a bounded
`thread.repositories-selected@1` snapshot to the `checkout-repositories`
stream keyed by thread ID. The envelope records the requesting person or
paired device and the selection version. The snapshot pins the thread version,
Project, binding revision, primary checkout and selected repository identities.
It records each checkout's explicit owner file access. An absent value
means inspection only. Picker receipts stay out of the journal. A different binding or checkout sees
an empty selection. Replaying the stream reads the latest snapshot without
opening folders, probing Git, starting providers or granting access. Only a
fresh owner request can use the [selected repositories](code-worktrees.md#repository-identity).
A manual save uses the existing checkout file journal with an identity derived
from the thread, checkout and path. It records the digest, length and
outcome without a content reference or a path relative to the primary
checkout. Thread erasure removes both selections and file records.

```mermaid
flowchart LR
  cmd["Command<br/>(validated by contracts)"] --> policy["Domain policy<br/>mode · capability · authority"]
  policy --> version["Expected aggregate version"]
  version --> append["Append events<br/>(atomic, versioned envelope)"]
  append --> journal[("event_journal<br/>aggregate_heads")]
  journal --> proj["Projections<br/>(idempotent, checkpointed)"]
  proj --> read[("Read tables<br/>thread · project · usage · theme · …")]
  append --> publish["Publish committed sequence"]
  publish --> reactors["Reactors<br/>provider turns · tools · subagents"]
  read --> clients["Renderer / remote clients"]
  journal -. "db:rebuild" .-> proj
```

- **Store.** One SQLite file under `OCTANT_DATA_DIR` (default
  `~/Library/Application Support/Octant`), created with owner-only permissions.
  A single narrow SQLite port has two adapters — `better-sqlite3` under the
  packaged desktop's Node and `bun:sqlite` under the CLI and in development —
  that pass the same conformance suite. `better-sqlite3` bundles SQLite 3.54,
  but `bun:sqlite` on macOS loads the system's: on the macOS 15 CI runner it
  could not parse `group_concat(… ORDER BY …)` (SQLite 3.44), and the
  development host failed to start (2026-12-16). The host's SQL therefore
  avoids syntax newer than the SQLite those macOS releases ship; a checkout reply's
  bursts are joined with a window function, which SQLite 3.43.2 parses.
  Journal, migration, and projection code depend only on
  the port. Both adapters run the store in WAL mode with `synchronous = NORMAL`,
  a 64 MiB `journal_size_limit` and a 256 MiB `mmap_size`. Text and checkout threads
  group streamed deltas into one journal commit per short burst.
  A text thread commits the first delta immediately. A checkout thread gathers the first message
  burst for up to 16 ms, even if reasoning came first. Subsequent bursts have
  a 100 ms timer from their first delta, so a pause by the provider cannot
  strand the last words. A checkout burst also flushes before any other event of
  its turn and when the turn ends. A failed timed write in a text thread leaves its
  events and bodies together for the next attempt write. Every commit survives
  a crash of the server process. An OS crash or power loss may lose the commits
  since the last WAL checkpoint but leaves the journal consistent, with no
  torn or half-applied commits.
  Rationale (maintainer decision, 2026-11-14): `FULL` fsynced the WAL on every
  commit, a full barrier on macOS that held the single-threaded control plane
  2–15 ms per append, dozens of times a second with concurrent turns; the
  local-first store accepts losing the newest seconds on power loss for that.
  The size limit truncates the WAL after a checkpoint instead of leaving it at
  its largest size. A store worker owns WAL checkpoints: a worker thread in
  the host process (`worker_threads` under Node, Bun's under Bun) with its own
  connection, opened through the same adapter and pragmas, which runs
  `wal_checkpoint(PASSIVE)` once the WAL holds 1,000 frames written since it
  last restarted and any of them still waits to be copied back. It reads both
  counts from the WAL-index header in the `-shm` file 50 ms after its last
  look ended, and reads no product data. The WAL restarts only at a write that
  starts after every frame was copied back, and a checkpoint that overlaps a
  host commit copies only the frames before it, so the worker tries again at
  its next poll; waiting for another 1,000 frames instead let a few such
  overlaps in a row carry the WAL to the host's own threshold. A fixed
  interval started the next try at once after a checkpoint slower than it, and
  back-to-back tries held SQLite's checkpoint lock, on which the host's own
  checkpoint past its threshold fails busy rather than waits; on a CI runner's
  slow syncs the WAL grew well past that threshold. While it reports ready the
  host connection's automatic checkpoint threshold is 4,000 frames instead of
  SQLite's 1,000, so the host thread checkpoints only when the worker falls
  that far behind (a long check or backup on its connection, or a thread that
  stopped answering); when the worker exits or is stopped the host goes back
  to 1,000. Windows starts no worker and keeps its one natively admitted connection and
  SQLite's automatic checkpoints, because a second admission of the main
  store in one process is unproven there. The built server ships the worker as
  `storeWorker.mjs`. Rationale (maintainer decision, 2026-12-14): the
  automatic checkpoint runs inside the COMMIT that crosses the threshold, on
  the host thread, and put COMMIT's p99 at 12–16 ms and its worst at
  65–112 ms under 28 streamed turns. The host keeps a raised threshold rather
  than none (chosen when the worker was built, 2026-12-15): with automatic
  checkpoints off and no other checkpointer, commits slowed to 2.8 ms and the
  WAL reached 214 MB, and a worker that falls behind cannot report it.
  The host also keeps the query planner's statistics current as the store
  grows: it runs `PRAGMA optimize` with `analysis_limit = 400` at
  open (`optimize = 0x10002`, which checks every index and needs SQLite 3.46;
  an older system SQLite under Bun accepts it and skips that check), every six hours while no turn streams, and once
  after a bulk import, instead of only when a connection closes. Text
  navigation over 6,000 threads took a median 4.6 s on statistics gathered at
  100 threads and 30 ms on fresh ones, and the read runs on the host's event
  loop. Each pass is bounded by the limit and its duration reaches the
  slow-statement log. A burst is also
  bounded in size (256 Ki characters of checkout text, merged into one event; 64
  text deltas, each its own event), so no single commit, including the one
  that settles a Stop, grows with how fast the provider streams: an unbounded text burst under a flood held nearly 600 deltas and
  its commit kept Stop waiting 1.4 s.
  Projecting a streamed text delta costs the same however long the reply
  already is: the text projection stores each appended reference as its own
  row (`text_streamed_response_projection`) instead of rewriting the attempt
  row and its turn JSON, reads fold those rows onto the attempt in journal
  order, and the next whole `thread.text.attempt-updated@1`, which carries every
  reference streamed before it, replaces them. A replayed delta that a later
  whole attempt already carries adds nothing, so rebuild and replay give the
  same reply. Rationale: rewriting both rows per delta made 2,000 deltas take
  21–30 s to project (2.7 s with one row per delta), each late delta binding about 580 KB, and a Stop
  after a long flood waited behind those commits.
  Settings › Diagnostics › Data map shows a read-only, server-authoritative
  map of those locations (and per-Project facts) so a person can see what
  this host stores without opening a document. Categories the host cannot
  verify are `unknown`; the map never carries secret values.
- **Workflow records in a purge.** A thread purge erases the workflow runs
  whose `ownerThreadId` is the thread, with every aggregate that names one of
  those runs as `runId` or `parentRunId` (child runs, thread links, receipts),
  and the thread's own links (`workflowLinkedThreadId`) and released-turn
  record (`threadId`). A Project erase erases every definition, run, link and
  receipt whose `projectId` is the Project, together with its
  `extension-project-pin` aggregate events and projection rows (archiving a
  Project leaves connector overrides intact). A released-turn record names no
  Project and stays with its thread. The purge first makes the runs quiet and
  writes the released-turn records, so nothing is removed while a run may
  still act; [Workflows](workflows.md#purge-and-erasure) owns those steps.

## Changing a stored shape

- **New data is an optional field** on the event that exists. Its comment says what a
  record without it means.
- **A second version** (`name@2`) is written only when the first cannot hold the fact,
  when an older build would read the record wrongly, or under the next rule. The first
  stays readable, and is still written where it fits, unless the owning page says
  otherwise.
- **An older build refuses a field or an event it does not know,** so choose by who
  will hold the new data. Where only some stores ever will, write `name@2`, so the
  others still open in the older build. Where most will, a migration that changes no
  table raises the store version, so that build refuses the whole store and says why.
- **History stays as written.** A shape that changed is upgraded when it is read, and a
  retired event name stays registered. Only a confirmed purge, a named compaction or a
  store upgrade with its verified backup changes what is stored.
- **A setting** is an optional field in the host's settings, and a missing one means
  its default. One with its own structure, or its own rule for who may change it, is a
  journaled document of its own, with a version and named refusals. The route or the
  store checks who is asking.
- **A change names the version it was made on.** A stale one is refused by name and
  writes nothing.
- **Every attempt at one act carries the same id,** and the host takes the act once.
- **A new block or field in an artifact** comes with a new artifact version number
  instead, so an older Octant refuses it by name
  ([Artifact enhancements](artifact-enhancements.md)).

## Code cache, journal writes, and projections

- **Compiled code cache.** The host and the desktop app keep V8's compiled
  code in a `compile-cache` folder inside the host data folder (for the
  desktop, the folder its `main` later makes `userData`, resolved by the entry
  without creating anything, so a test data folder never writes to the default
  one; skipped on Windows), listed in
  the host data map. It is enabled only when that data folder already exists,
  is owned by the current user and is writable by nobody else, and only when
  `compile-cache` itself is owned by the user, not a symlink and not writable
  by others; neither process creates the data folder for it, and it is never
  placed inside the signed app bundle.

- **Streamed output and a full disk.** Text and reasoning deltas are exempt
  from a turn's event budget, so each turn also has a streamed-output budget
  of 32 MiB (`MAX_TURN_STREAMED_OUTPUT_BYTES`, far past any real answer). A
  text or checkout turn that streams past it keeps everything already journaled,
  journals `[Output truncated by Octant.]` as its last text, interrupts the
  provider, and ends (text threads: interrupted with `output-budget-exceeded`; checkout threads:
  failed, as at its event budget). A folder reply is held to the same 32 MiB
  (`MAX_FOLDER_TURN_RESPONSE_BYTES`; 64 KiB until the maintainer decision of
  2026-11-14) with the same marker, counted as it arrives and frozen once
  truncated. A folder thread journals the reply once, with the settled
  `thread.folder.turn-updated@1`, and a settled turn too heavy for one stream frame
  is read from the transcript snapshot (`snapshot-required`). An append that
  fails on a full disk (`SQLITE_FULL`) commits nothing and carries
  `reason: "disk-full"`, and every service that reports a failed write says
  the disk is full and to free space, rather than that persistence is
  temporarily unavailable.
- **Startup check.** Startup decodes journal rows to prove the journal is
  readable, then records a disposable watermark: the sequence it verified
  through plus a fingerprint of the exact server build (a hash of every chunk of
  the bundled server, which inlines `effect`, the only dependency that runs
  the journal's schemas; when an `effect` also resolves beside the bundle, as
  in a repository checkout or the headless package, its version is added), the
  registry's event names and versions, and the schema head. A source run (no
  bundle) or an unreadable build has no identity: it neither reads nor writes
  a watermark and scans everything. Desktop packages built from 2026-11-22,
  when `effect` was first bundled, required an `effect` beside the bundle,
  found none (the desktop app ships it only inside the bundle), and so had no
  identity: every desktop start scanned the whole journal. A start that migrated scans everything too, and records the
  watermark once that scan has proved the journal, under a fingerprint taken
  after its migrations (maintainer decision, 2026-12-13): the start after an
  update that migrated used to pay a second full scan. The first start of
  every new build therefore runs one full scan; hashing the packaged bundle
  (38 chunks, 32 MiB) took 13–18 ms on a Mac mini. A full-scan start checks SQLite with `quick_check` (maintainer
  decision, 2026-12-13), which walks pages and records but does not compare
  indexes with their tables; diagnostics with `fresh`, `db:verify`, and
  `db:rebuild` run the full `integrity_check`. The next start of the same build
  decodes only rows after the watermark, and its status inspection walks only
  those rows for version gaps and stale aggregate heads (every stored head must
  still name a journal row) and skips SQLite's integrity check; a tail that
  looks wrong falls back to the full inspection, and a refused start clears the
  watermark. SQLite checks every unverified version above one against its
  immediate predecessor in commit order. Every head must match the latest row,
  and the head versions must account for all rows. A mismatch runs the detailed
  diagnostic walk. Neither check copies a healthy tail into host memory.
  A different fingerprint, a
  migration in the same start (which scans, then records the watermark again), a missing, malformed or too-high watermark, or
  any rewrite or delete of a journal row (a trigger clears it in the same
  transaction, so purge, compaction and host-identity rewrites are covered;
  nothing deletes at run time except a purge, an erase the person asks for, or
  an entry's rewrite)
  means a full scan. An incompatible row is quarantined wherever it sits, and a
  diagnostics call with `fresh` always scans everything. Deleting the watermark
  only makes the next start slower. The support bundle's fresh inspection runs
  `integrity_check` on the store worker's connection (see
  [Persistence](#persistence)) while the host awaits it, and decodes the
  journal on the host thread in slices that give the event loop a turn every
  20 ms; the rest of the walk stays one pass. A failure the worker finds
  refuses exactly as one found on the host connection does: the inspection
  reports `integrity: failed` and the readiness gates follow it. Without a
  worker (Windows, or one that exited), or when the worker's statement fails,
  the check runs on the host connection as before. Rationale: on the 206 MB
  scale store the fresh inspection held every client for 0.8–0.9 s, of which
  `integrity_check` was about 0.5 s and the decode about 0.3 s; it now holds
  the event loop for at most about 45 ms.
- **Startup repair.** The journal is authoritative and projections are
  rebuildable, so a start whose journal decodes and passes SQLite's integrity
  check repairs damage confined to projections by itself: a checkpoint ahead
  of the journal, aggregate heads that disagree with it, a lag catch-up did not
  close, or a quarantine a compatible upcast can now read. It runs one full
  rebuild, at most once per start, and logs that it did. Damage the rebuild
  does not clear, a failed integrity check, a version gap inside the journal
  and a row this build cannot decode are journal damage and still refuse the
  start with `recovery-required`. The start never repairs or removes the damaged
  rows. What a start does before that check stands: it erases what
  [earlier purges and unrecorded sessions left behind](thread-data.md), compacts,
  and records that open checkouts and running work were cut off by the restart. The refusal
  record names what the store needs (`store-damaged`, or `removal-unfinished`
  for a staged local data removal), and the desktop's
  [recovery screen](host-lifecycle.md#quit-and-host-startup) offers only the matching actions.
- **Envelope.** Every event carries schema version, event id, aggregate id and
  version, global sequence, correlation and causation ids, actor, host id, and
  timestamp. Unknown or future events are quarantined rather than dropped.
  A command targets one aggregate with its expected version; a stale version
  returns a typed conflict and writes nothing. A projection checkpoint may
  trail the journal head, never lead it. A malformed, contract-invalid,
  unsupported-version or unapplicable event is quarantined: its projection
  keeps its last valid state, and readiness becomes recovery-required with a
  typed reason that discloses no payload. Purgeable bulk content (terminal
  transcripts, test output) lives outside the journal, referenced from it.
- **Projections.** Each feature owns its projection and persistence schema
  (`persistence/*Projection.ts`, `*PersistenceSchema.ts`). Projections are
  checkpointed by sequence, detect lag, and can be rebuilt individually or
  wholesale (`db:status`, `db:verify`, `db:rebuild` in a source checkout; the
  recovery screen runs the same rebuild in the installed app). A projection whose state
  lives only in process memory (AgentRuns, Canvases, image jobs, managed
  GitHub clones, artifact replicas) declares `holdsStateInMemory` and replays
  from the start of the journal at every host start, because its stored
  checkpoint describes the previous process rather than this one. It names
  the aggregate types it applies, and that replay reads only those rows.
  Automations are also in memory; the host rebuilds them with their own
  hydration after catch-up instead, which leaves them empty and reported
  unloaded rather than partial when it cannot finish (see the next item).
- **Read positions** (maintainer decision, 2026-12-13). `thread.read-through@1`
  and `thread.marked-unread@1` are journaled on the `thread-read-position`
  aggregate keyed by the thread id, with the device or local person as actor.
  The host holds moves in memory and journals at most one event per thread
  every 5 s (`READ_POSITION_FLUSH_MS`), in one transaction per flush, and
  flushes on a graceful stop, so a crash loses at most the last 5 s of read
  moves. A client's own store still holds those. A Mark unread is held the same
  way, shows on list reads at once, and is journaled after the held move it
  follows, so a device that alternates reads and marks cannot append more than
  one pair of events per thread per flush. A move that does not advance the position and clears no mark journals
  nothing. The `thread-read-positions` projection is derived. A thread purge
  removes the aggregate, and an import from another Octant host leaves
  positions behind, since a position is a sequence of the host that kept it.
  Rationale: this is the option the maintainer chose over a host store outside
  the journal, because the journal stays authoritative and replay restores the
  positions. The write load is bounded by the 5 s coalescing.
- **Authoritative projections and derived views.** Every projection applies
  inside the append's transaction, except the batched derived views below. A
  projection is authoritative unless it
  declares `derived`: a failure in an authoritative projection rolls the
  whole append back (`ProjectionApplicationFailed`), because a command,
  authority check, or invariant reads its rows. A derived view is one nothing
  decides from. It applies inside a savepoint; when it throws, its writes are
  undone, it alone is quarantined at that event and held (it skips every
  later event and its checkpoint stops advancing, so its lag shows), and the
  append commits, so a bug in a view never blocks Stop, an approval, or a
  turn's own events. A storage failure still fails the append. Startup
  catch-up holds a failing derived view the same way instead of refusing to
  start, and readiness (`state`) is judged by authoritative projections
  alone: `db:status` lists a held view under `heldDerivedViews` (and a
  batched view a crash left behind, with no quarantine row, under
  `pendingDerivedViews`, which the next start's catch-up applies without a
  rebuild), `db:verify`
  still reports the store invalid, and `db:rebuild` replays it (authoritative
  projections first as one unit, then each derived view on its own, reporting
  any that still fail as `held` with exit code 1). An authoritative
  projection may not depend on a derived one. The derived views are
  `diagnostics-exports`, `activity-history`, `code-transcript-search`,
  `thread-search` and `thread-read-positions`. Take the export: its incidents
  are journaled beside failing turns, and the export that reads them refuses
  when one is missing. Rationale: usage
  (`usage`, `code-usage`) feeds spend-ceiling admission and product feedback
  enforces its note limit and lifecycle from its rows, so both stay
  authoritative; cache and latency statistics live in process memory, not in
  journal projections. On the runtime registry (40 projections), a one-event
  append measured p50 0.67–0.71 ms and p95 1.21–1.40 ms before the split and
  p50 0.64–0.74 ms and p95 1.13–1.31 ms after, within run-to-run noise.
- **Batched derived views** (maintainer decision, 2026-12-15). The two search
  views, `thread-search` and `code-transcript-search`, declare `batched` and
  apply just after the append commits instead of inside it. Only a derived
  view without in-memory state may be batched, and no inline projection may
  depend on one. The `Journal` keeps the decoded committed events they apply
  (a rolled-back unit queues nothing) and applies them on the host connection
  in chunks of at most 32 events, one transaction each: each live view in its
  own savepoint, then their checkpoints move to the chunk's end. A loaded run
  measured 30–55 ms for about 56 bursts applied one at a time, so 32 keeps a
  chunk near 8 ms of apply work. The timer, an overdue flush, a turn end, the
  support bundle's fresh inspection and a verified backup apply one chunk and
  let the event loop turn (`setImmediate`) before the next, so even a gap
  after a long failure never holds the loop for more than a chunk. They share
  one run of chunks: one that starts while another runs joins it, and a run
  clears the flush window's timer, which a stalled loop leaves armed past an
  overdue flush (two runs side by side applied two chunks a turn); a reader,
  a purge and `status({ fresh: true })`, which runs its whole inspection on
  the host thread anyway, apply every chunk back to back. Applied
  back to back before a fresh inspection, the backlog of a store seeded with
  6,000 threads held the loop for 5.1 s on Node and 9.1 s on Bun. While events wait, an
  append leaves the batched views' checkpoints where they are. The flush
  confirms each queued event in the journal by sequence and event id, since a
  rolled-back transaction gives its sequence back to the next event. When the
  queue no longer matches the journal (its 10,000-event cap, or events an
  outer transaction rolled back), the flush reads from the views' checkpoints
  instead, in the same chunks and only rows of the aggregate types the batched
  views apply. Each such chunk walks at most 4,096 journal rows, so a stretch
  with few search events never makes one chunk read it all (one chunk read
  200,000 rows that held none in 11 ms). A flush inside an open transaction applies what that
  transaction sees, its own appends included, and keeps the queue until a
  flush outside it commits, so an outer rollback loses nothing; the timer, an
  overdue flush and a turn end wait for such a transaction to end. Within one chunk,
  consecutive checkout reply bursts are written with one statement per table
  instead of one per burst (maintainer decision, 2026-12-16): the checkout
  transcript's part rows and its turn row, and the search index's reply
  pieces, with the reads they need made once per run. The rows are the ones
  one-burst-at-a-time writes leave, keyed by each burst's sequence, with the
  same lead-in and the same cut at 256 pieces; rebuild and catch-up still
  apply one event at a time. A flush runs 100 ms after the first pending
  event, right after any commit that finds the oldest pending event 200 ms
  old, on the tick after a turn ends in any thread, before every read of a
  batched table (thread and checkout search, checkout Project reports, a visitor's
  checkout-thread read), before a purge, a fresh status and a verified backup, and before
  the store closes. A status, host diagnostics and a backup go ahead when that
  flush fails: the status shows the lag as `pendingDerivedViews`, and the next
  start's catch-up applies a backup's. The read fence is what bounds lag at
  250 ms: no read answers from derived state older than the journal it has
  seen, and an event-loop stall that delays the timer delays every read with
  it. A view that throws in a flush is quarantined and held as an inline
  derived view is, keeping its checkpoint, and the others commit. Any other
  failure rolls the chunk back, keeps the queue and retries after 100 ms,
  0.5 s, 2 s, 10 s, then every 30 s; a read whose flush fails refuses instead of
  returning stale rows. A view whose own apply keeps failing on storage (five
  attempts over at least 60 s) is held, so the other views carry on and its
  readers get what it has; lock contention (`SQLITE_BUSY`, `SQLITE_LOCKED`) is
  retried but never counts toward that hold. A crash before a flush leaves
  both a view's rows and its checkpoint at the last flush, and startup
  catch-up applies the rest. Rationale: the full-text index flush put 4–8 ms
  in `RELEASE` on about 13% of streamed appends (a 5.2–8.5 ms transaction-body
  p95), and nothing decides from search. Batching all five derived views was
  rejected: every list read and the diagnostics export's read of its own
  receipt would then need a flush, for views not measured as slow. Indexing a
  reply only once its turn settles was rejected because a search must find
  text right after a burst.
- **Startup hydration reads a store's own rows.** Every in-memory store and
  projection rebuilds at start from its own aggregate types, read in journal
  order through the (type, sequence) index, so no store reads, decodes, or
  counts another store's rows: a journal dominated by checkout turn frames (one
  row per streamed provider delta) cannot lock out an unrelated store or slow
  its start. The start-up compatibility check still decodes every row, so a
  row that no longer decodes stops the start as before. Each scan cap counts
  only the store's own rows, and what passing it does differs by store:
  - Folder workflow lifecycle facts, folder settings, folder turns, folder artifacts, and agent
    messages apply rows one batch at a time under a 1,000,000-row cap, and
    refuse to start the host past it.
  - Folder promotions and workflows collect every frame in memory before
    applying them, keep a 100,000-row cap, and refuse to start the host past
    it. The workflow store loads its released-turn records with the rest,
    before the restart continuation paths ask who owns a turn.
  - Folder research, which only old history holds, keeps a 100,000-row cap; past
    it the host starts and research reports unavailable.
  - Automations apply rows one batch at a time under the 1,000,000-row cap.
    Past it the host still starts, but the Automation list reports that
    history could not be loaded (the Automation Center says so and that
    nothing is scheduled), Automation commands are refused, and the
    scheduler does not start, so nothing fires against history the host never
    read. The journal is untouched; the state clears on a start that can read
    it.
  - Folder requests and the uncapped stores read all of their own rows.
- **Folder turns catch up from a snapshot.** The folder turn projection lives in
  memory, and replaying every folder turn row grew with every thread (11,362
  rows on a 6,000-thread store). The `folder_turn_projection_snapshot` row holds
  its whole state (turns with the steered messages, results and questions
  folded into them, each thread's turn order, rewinds, the rewound-since-latest
  set and each thread's last journal position) as of a journal sequence, under
  the startup watermark's fingerprint and the snapshot's own encoding version
  (maintainer decision, 2026-12-15). It is written on a timer after the start's
  hydration and restart settlement, after about every 500 folder rows, and at a
  clean stop; readiness never waits on a write, and a failed write is logged
  and skipped. A start uses it only when the fingerprint and encoding version
  match, its sequence is at or below the journal head, and its state decodes
  (each turn once through the turn schema, as a rebuild checks each rebuilt
  turn): it restores the state and replays only the folder rows after that
  sequence. On a bundled start that verifies the entire journal, the host
  folds folder turns as it verifies them. It can reuse that state once, only
  with the verified prefix intact and a matching watermark, after all
  storage checks pass. It replays subsequent turns, checks every rebuilt
  turn and applies steering before restart settlement. A valid snapshot
  still takes priority because it includes steering. Recovery, an invalidated
  scan or a scan over the normal replay bound falls back to ordinary replay.
  A database trigger
  clears the row when a folder turn or steering row is rewritten or deleted,
  `db:rebuild` and an import drop it, and a run whose memory may lack a
  journaled row (a live apply failed, or a purge deleted rows the projection
  still holds) writes no more snapshots. Deleting the row only costs one full
  rebuild. Hydrating on the first folder-thread read instead was rejected: it moves
  restart settlement off the start.
- **Reads while a window is open stay off the full journal.** Every service
  checks that the store is usable before each read, and that check answers
  from the latest store inspection (the integrity check plus a decode of every
  journal row): the one startup ran, or a newer one host diagnostics asked
  for. It never starts one itself. A checkout thread's whole operation history,
  which the board, the sidebar's pull-request join and child observations
  read every few seconds, is read through a (type, thread, sequence) index
  and kept decoded between reads: a later read decodes only the rows appended
  since, and a thread whose slice shrank (a purge) is read afresh. The kept
  histories are shared by every reader of the journal and bounded at 20,000
  frames across threads (whole histories and their summaries each), least
  recently read dropped first. A text thread's events stream holds the same
  rule: its frames journal on several aggregates — the thread's own events, its
  work-list and follow-up entries, and the context ledger that settles a
  compaction — all keyed by the thread id, so the stream reads each slice
  through the (type, aggregate, sequence) index (migration 89) instead of
  replaying the global journal, and a held stream that wakes on every machine
  change decodes only its own thread's rows.
  A list read asks for the heads of the histories it needs in one grouped
  statement on that index and reads rows only for the threads whose head moved.
  Every checkout operation advances the thread's activity sequence. When a kept
  summary at that sequence contains neither provider child reports nor forge
  references, navigation can skip the history for both waits and touched issues.
  The phone can also skip history for its pull request fields if the summary
  has no pull request state or review result. A purge cannot add any of these
  facts. Committed provider text advances the activity sequence and turn time
  without changing those negative answers. The host tracks the latest text
  per existing activity row for lists of up to 4,096 rows. New threads, other
  operation frames, gaps in publication, external writes, purges and rebuilds
  force a fresh projection read. An unpublished head bypasses the retained
  list. Histories read inside a journal transaction are never retained.
  The folder list remembers which lists of turns have no child reports. A report
  invalidates that answer, and accepting a turn, rewinding or restoring a
  snapshot replaces the list. Both modes still read live waits and check
  visibility on every refresh. The list answers each Project once and
  batches mode checks, linked-issue versions and touched issues. The checkout, folder and combined phone reads avoid a query per thread on the seeded
  store. See the current limits in
  [Renderer startup and read budgets](workspace.md#renderer-startup-and-read-budgets).
  The store keeps decoded rows between reads in one thread cache and one
  Project cache. Each holds up to 4,000,000 characters of row JSON, keyed
  by ID. The thread cache also checks the original stream on every hit.
  The least recently read row leaves first. A kept row answers only while the row read now has the same schema
  version, aggregate version, checked columns and stored JSON it was decoded
  from, so a list read decodes only the rows that changed and never returns a
  row older than the one it just read, even one rewritten at an unchanged
  version. A committed append drops the kept rows of the aggregates it touched,
  and a purge or a projection rebuild drops every kept row of the store.
- **Migrations.** Ordered, forward-only, checksum-verified, applied in
  transactions before the server reports ready. A changed checksum or an
  unknown newer migration blocks startup. The host takes a backup only
  when there are pending migrations.
  On macOS the pre-migration snapshot is a copy-on-write clone of the main file
  (taken after a `wal_checkpoint(TRUNCATE)`) checked with `quick_check` plus the
  migration-history and journal-head checks, which takes about constant time
  (maintainer decision, 2026-12-13). A clone can preserve damaged indexes
  that `VACUUM INTO` would rebuild. The host retires the snapshot after a
  successful upgrade. Restoring it after a failed or interrupted migration
  still runs the full `integrity_check`. The host clones only a volume
  `df -T apfs` lists, because
  `cp -c` quietly byte-copies on one that cannot clone. Such a volume, Linux,
  and Windows keep `VACUUM INTO`; manual backups, imports, and restores keep it and the full
  check. A backup the running host takes (through the host-control backup route
  or the owner control socket) runs its `VACUUM INTO` and the check of the written file on the
  store worker's connection while the host awaits them, and only confines,
  renames and reports on the host thread; on the 206 MB scale store that took
  the longest event-loop stall from about 1 s to under 10 ms. The worker
  starts after migration, so a pre-migration snapshot is still taken on the
  host connection during startup, and Windows, or a worker that exits
  mid-backup, takes the whole backup on the host connection. While a start runs, the host writes a start-progress record beside its
  host-info receipt (phase, done of total, at most twice a second; see
  [host lifecycle](host-lifecycle.md#quit-and-host-startup)). Restart
  integration tests prove replay per feature.

## Diagnostics, recovery, and reads

- **Journal growth.** A diagnostics export carries journal events per aggregate
  kind per day for the last 14 days, the journal head sequence, and the database
  size, as kind names and counts only: no payload, identifier, or thread or
  Project name. A packet carrying this section or the `hostHealth` counters
  (see the development loop) is version 2, or version 3 when it also counts
  debug sessions (below); a version 1 packet carries neither. One grouped query over the `event_journal_occurred_at` index
  reads it when diagnostics are exported or Settings opens, never on a timer,
  and Settings shows the same table. An export also counts checkout debug
  sessions started, and ended per end reason, over the same window
  (`debugSessions`, a version 3 packet, absent when there were none), with
  no session, thread, or Project named; the rule is in
  [Debugger session rules](debugger.md#debugger-session-rules).
- **Host health over time.** Once a minute the host samples its own process:
  resident and heap memory, event-loop stalls and slow database statements
  since the previous sample (count and worst; the store worker's checkpoints
  and checks over the threshold count here too, and its log lines say "on the
  store worker"), the milliseconds of stall
  split into database, projection, collection and unattributed time, the journal database's size
  (its main file, not the write-ahead log),
  and each host latency measurement's count, p50, p95 and maximum over the
  minute, plus the process start, which marks restarts, and how far the
  batched derived views lag: pending events (past the queue's cap, the
  journal sequences since the oldest live batched checkpoint), the oldest
  one's age, failed
  flushes in a row, and the last flush's time (an hour keeps the worst and
  the newest). Samples are numbers
  only: no route, SQL, thread, or Project. They live in `host-health.sqlite3`
  beside the journal, not in it, because they are host diagnostics rather
  than product state: they are kept 14 days, pruned hourly, never synced,
  exported, or replayed, and deleting the file loses nothing a person made. A
  sample that cannot be written is dropped; recording never fails the host.
  `POST /api/usage/host-health` reads a span as minutes, or as hours when the
  minutes would exceed 2,016 points (asked for minutes over a longer span, it
  returns the newest 2,016); an hour sums its minutes' counts and keeps their
  worst memory, stall, and latency. A paired device may read it like the usage reads. The stall split comes from a fixed
  ring of recent synchronous spans (statements and projection applies over 5
  ms, and collection pauses where the runtime reports them: Node, not Bun, so
  there collection time stays unattributed). The split is taken just after
  the late tick, once Node has delivered the stall's collection pauses, which
  it reports two check phases after they end. Routes in flight, including one
  still waiting on its response, are noted in
  the host log and never counted as the cause, because a route is asynchronous.
  The log line for a stall names the slowest statement shape and projection;
  those names never enter a sample. Slow-request lines keep route words and
  replace ids, long mixed-case tokens, and percent-encoded or dotted segments
  with `:id`. A restart is a process start inside the span that replaced an earlier process, judged against the last sample before the span
  and read from the minutes before any roll-up, so restarts inside one hour all count.
  Pruning runs on a host's first sample and then hourly, so a host that
  restarts often still forgets samples past 14 days. It names nothing Project-scoped, so
  any authenticated window may read it. The lifetime counters a diagnostics
  export carries are unchanged.
- **Troubleshooting preview.** An authenticated local window or the local
  CLI may request `GET /api/diagnostics/triage`. Even a
  fully paired device is refused this view. Older hosts refuse the separate
  path without gathering the broader bundle. It reads the host build, system
  platform and architecture, counts of enabled providers by observed status
  and counts of recent host and desktop crash records. An empty list cannot
  distinguish a missing or unreadable folder, so counts are unavailable in
  that case. These are the same
  sources Save diagnostics uses. A strict schema admits only known system
  values, bounded build identifiers and counts. Nothing reads journal events,
  gathers the host log, probes an account or hands over a bundle. Nothing is
  recorded for preview, editing or cancellation. Treat diagnostic text as
  untrusted. Apply both support bundle and credential-shape redaction before
  review and hold copy and Send if edits introduce sensitive text. The
  [reviewed brief](settings.md#save-diagnostics) follows ordinary Tools off
  persistence on Send.
- **Support bundle.** The maintainer approved a diagnostics file the person
  saves and sends themselves (2026-10-31); Octant never sends it. Host ›
  Maintenance › Save diagnostics and `octant diagnostics export --out <folder
  or .zip>` write the same files, built by one host command
  (`/api/diagnostics/bundle`, with a plain-list read at
  `/api/diagnostics/bundle/preview`). A local window, the CLI on this machine,
  and a device the host's own person paired at Full take a bundle alike
  (maintainer decision, 2026-11-12): both routes are in the remote forward
  list, the bundle's hand-over journal record names the device that asked, and
  a restricted or unproved device, a device below Full and an agent grant
  are refused by the route itself, with no action in the product catalogue. The
  diagnostics export (`/api/diagnostics/export`) and the journal growth read
  are admitted the same way, and the export's receipt names the device. The
  desktop's save to a chosen path stays on the loopback administration chain
  beside host control and is never forwarded. The person sees the list of sections, with how many
  entries each holds now, and what the file never holds, before anything is
  written; the CLI prints it first and `--list` stops there. The files are a
  readme plus one JSON file per section: versions (Octant, wire, runtime),
  system (operating system, release, architecture, processor count, memory),
  providers (each enabled provider by kind and position, its readiness,
  process state, sign-in kind, detected version, and capability support, never
  its name, address, models, or message), host log (the newest 200 lines with
  time, level, event, and message cut to 240 characters, without details),
  crash records (the newest 20 [local crash records](host-lifecycle.md#quit-and-host-startup): time,
  process, how it ended, and the last output lines), recent activity (the newest 200 journal event names, sequences, and times
  from the journal, with the payload column never selected), confinement and
  guardrails (the default guardrail level and remembered-permission setting,
  checkout threads counted per execution policy, the sandbox tools the host
  found, and whether the remote listener is on), and process (uptime, memory,
  processor time, event-loop delay and slow-statement counters, clients,
  active sessions, store state, and database size). A section the host cannot
  read says so in its file; it never reads as empty. The fact types have no
  field for a message, prompt, file content, or Project or thread name. Every
  string is swept before it is written: the host's home folder becomes `~`,
  the diagnostics redaction removes keys, tokens, credentialed addresses, and
  other people's home paths, and a sentence that states a secret is withheld
  whole. The host log is the same store `octant server logs` reads, which
  already redacts on write; the bundle redacts it again. A hand-over is
  journaled as `diagnostics.support-bundle-exported@1` with the time, the
  sections, the file and byte counts, and the destination as a category
  (`downloads`, `desktop`, `documents`, `home-folder`, `temporary-folder`,
  `other-folder` for the CLI, `browser-download` for a browser or paired
  client, or `chosen-by-person` for the desktop dialog), never a path or any
  content. If the event cannot be recorded, no bundle is handed over. The desktop
  app opens Electron's native save dialog (`dialog.showSaveDialog`, opening in
  Downloads at `octant-diagnostics-<date>.zip`) from the main process over the
  preload bridge's `saveSupportBundle`, and posts the chosen path with the
  desktop secret to `/api/diagnostics/bundle/save`, a route no renderer origin
  can call. The host stages the zip beside that path, journals the export, and
  only then moves the file into place, so a refused record leaves no file and an
  unwritable folder leaves no record. The renderer learns the saved file's name
  and nothing else. A browser or paired client has no such bridge: the web app
  builds a stored zip from the files the host hands over and saves it through
  the browser's download, and the host records `browser-download`. Those
  hand-overs are journaled before the caller writes the files, so a write that
  then fails still shows as an export. The CLI writes a `.zip` or a new or empty
  folder, refusing to overwrite. This
  is separate from the failure report above, which exports one failed
  operation by correlation ID.
- **Recovery.** Sequence-based reconnect replay for local and remote clients —
  a dropped stream catches up from the authoritative snapshot before it reopens,
  keeps retrying while the host is unreachable, and a remote session whose window
  closed during sleep is renewed from the device key rather than re-paired —
  crash-safe
  append, explicit terminal reasons for turns, tools, terminals, and subagents,
  preservation of partial provider output, and recovery of outstanding
  approvals after restart. A parked text question stays waiting across restart:
  a recoverable non-secret question remains listed as awaiting input, and
  answering it records the answer and continues cleanly in a new turn carrying
  the person's exact choice (resuming a provider-owned session from its cursor
  or rebuilding a host-owned conversation), while a secret question or an
  unresumable provider session still fails closed as `unavailable` and settles
  interrupted instead of holding an undeliverable card forever. Multi-host Settings uses the
  same rule per registered host: reconnect renews from that host's device key;
  only a revoked, expired, lost, or host-changed credential forces a new pair.
  Revoke-self drops that host's sessions and streams before the client clears
  the local registry entry.
  Removing a host, from the desktop's federated hosts or the phone's host list,
  stops that host's session and deletes its device key from secure storage;
  other hosts' keys stay. On the phone, Remove works with no connection to the
  host, asks first, and sends nothing to the host, so it does not revoke: the
  host keeps listing the device until it is revoked from the desktop. The host
  leaves the list even when the key cannot be deleted, and the phone says so.
  Reopened checkout terminals retain their runtime-work identity and resume at the
  persisted aggregate version, including restart interruption events. Live
  recorders keep their expected version so conflicting writes remain refused.

  On host restart, orphaned running checkout turns become Waiting in both runtime
  and conversation state. Recovery appends a status event without replacing prompts,
  provider session cursors, or earlier events. Already settled turns remain settled;
  repeated startup does not append duplicate recovery events. A follow-up resumes
  the retained native identity under the ordinary current-authority checks.

  Settling cut-off turns as interrupted ends only turns that still read as under
  way. A turn stopped at a usage limit has already ended: it stays `waiting`, so
  Resume at reset still finds it. A turn that is live, or still preparing to
  start, is left alone. A turn the host took on but never sent to its provider
  closes its runtime-work record when it is released, `interrupted` after a Stop
  and `failed` otherwise, so a restart does not count it as cut off. If its
  start's result could not be journaled, the transcript gets the same end.
  A clean shutdown, which a reboot performs, leaves a running turn exactly as a
  crash does: its runtime-work record stays running and no outcome is journaled,
  so the next start finds it the same way. The provider's own cancellation or
  failure is left out too when it arrives after the shutdown began, for a turn
  the person had not stopped, and so is its completion once reply text that
  streamed after the shutdown's flush was dropped, so a reply missing its end
  never reads as Done. A person's Stop that came first, and a failure
  the provider reported before the shutdown began, are still journaled, and the
  turn's runtime-work record settles to that state: the turn ended that way, not
  by the restart, so the next start does not continue it. The host's own abort
  that races the shutdown, such as the working folder becoming unavailable,
  reads as cut off by the restart.

  A turn a workflow run claimed ([Workflows: Checkout agent steps](workflows.md#code-agent-steps)) is
  settled only by that run, by its operation id. The sweep of a thread's
  cut-off turns leaves out every operation the run's claim owns, whoever
  sweeps: restart continuation, the harness lift, the person's harness Resume,
  a later start. An ownership read that fails counts as owned, so a step's
  turn is never ended under it; a `released` turn is swept as an ordinary one.
  A thread too long to read whole is swept by its newest turn alone, as before,
  and that turn too is left out when it is owned. The run settles its turn with
  `settleCutOffOperation(threadId, operationId)`, which reads and writes that
  operation's rows alone, so another turn on the thread and its open asks are
  never touched. It answers:

  - `live`: this process runs the turn or prepares its start. Nothing is written.
  - `read-failed`: the operation's rows cannot be read. Nothing is written.
  - `ended`: nothing is left to write. The turn has a terminal record, stopped at
    a usage limit, ended asking the person (`waiting` with an open question or
    approval), or an earlier settlement already recorded the cut-off. A stop
    marker and a usage limit are never removed.
  - `unlaunched`: no `running` result is on record, so the turn never reached
    its provider. A failed result with the restart's message and the cause
    `restart` is journaled as the host; a person's Stop marker before it gets
    the `interrupted` end a stopped start records instead, so it still reads as
    theirs.
  - `settled`: the turn is journaled `interrupted` with the cause `restart`, its
    open asks are settled, and its runtime-work record closes.
  - `append-failed`: an append or an ask settlement was refused. The next call
    finishes the asks an earlier one left open, without a second `interrupted`
    record.

  Every interruption a restart records carries the cause `restart`, and a
  spend refusal before the service names the cause `spend-ceiling` and is
  handed to the caller's recorder before it is thrown, so the caller journals
  it first.

  The host then continues, by itself, each checkout turn this restart cut off
  (maintainers decided on 2026-11-12; on by default). A turn qualifies only
  when this start's reconciliation found its provider-turn record still
  running: a turn the person stopped or that failed already reads settled, and
  a turn already waiting before the restart (a usage-limit stop, or an earlier
  restart's turn) is not this restart's. Only the thread's newest turn is
  continued. The host settles the cut-off turn interrupted with the restart as
  its reason, then starts one turn under the routine host scope with the same
  message a person's Resume sends (inspect first, do not repeat what may
  already have taken effect, ask again for approvals and answers). Turn
  admission rechecks Project access, the harness pause, the provider policy
  and the spend ceiling at that moment, as for any host turn, and the turn
  resumes the provider session from the journaled `resumeCursor`. Its
  operation id is derived from the cut-off turn's, so a repeated recovery lands
  on the record the first one wrote. A thread waits for its person instead,
  with the reason in the restart notice, when: Settings › Threads › Continue after
  restart is off; the thread's own switch is off (`restartContinuationOff`);
  any of its runtime work is `ambiguous` (a push or pull request step whose
  outcome the restart left unknown); the cut-off turn started a tool call
  that may change something and nothing records that it finished (the
  `uncertain-tool-call` hold, below); its own automatic continuation was cut
  off by a restart twice (the crash-loop guard counts per thread in the host
  store, keyed by the continuation it last started, and survives the restart
  it counts); its newest provider session on the same provider and model has
  no resume cursor, or the turn never reached its provider; its native harness
  session's recovery is blocked; or admission refuses the turn. A held cut-off
  turn is still settled interrupted, so the thread reads as stopped rather than
  waiting for a caller that never comes. Messages the person queued behind the
  cut-off turn follow the continuation: the host lifts only the queue's
  `host-restart` hold, under its own scope, so the queue still waits for the
  continuation to end and still holds on a failed or cancelled one; a queue the
  person paused stays paused. The host scope reaches a queue only to release
  it behind such a continuation, in every thread. Each
  start keeps what it did as `restartRecovery` on the host control status (the
  threads continued and held, ids and reasons only), and a window shows it as
  "Octant restarted. Octant went on with N threads. Work in M threads stopped and
  waits until you continue it.", naming and linking only
  threads that window can open. It counts each thread once, whatever number of
  its agents were held, leaves out a sentence that would count none, and never
  says "needs you": held work asks no question, so the Inbox does not list it. A client decodes a hold reason it does not
  know as `other` and still shows the host's own sentence for it, so a reason
  a later host adds does not fail the status (maintainer decision,
  2026-11-13). The fallback and `uncertain-tool-call` shipped together, so the
  minimum compatible client is Octant 0.1.0-preview.20261114.3: a client of
  0.1.0-preview.20261113.2 or earlier reads the reason as a closed list and
  refuses the whole status of a host that reports an `uncertain-tool-call`
  hold, until that start's report is replaced by the next one; the window a
  host serves is built with the host and is not affected. The host control
  wire has no protocol version to raise for this, and recording more waits
  for a person (below) adds no hold reason, so no client minimum moves with
  it. A checkout approval that offers "Remember for this Project" sets its own
  client minimum: the first release built with it, after
  0.1.0-preview.20261122.11
  ([Disposable desktops: artifact transfer](disposable-desktops.md#artifact-transfer)).
  Restart continuation asks who owns each cut-off checkout turn before anything
  else. For a turn a workflow run owns it settles that operation by id, then
  sweeps the thread's other cut-off turns, and stops there: no hold check, no
  continuation attempt record, no harness lift, no checkout recovery, no
  dispatch, no queue release and no report entry. The run continues the turn
  itself and releases the thread's queue once its own continuation is accepted
  or its step ends, so a message the person queued still runs after the
  step's turn. A `released` turn's thread is swept and nothing is continued,
  as for folder threads: the cut-off is offered to the person. An ownership read that
  fails leaves that turn untouched and sweeps the others. A turn nobody owns
  takes the path above, unchanged. The hold checks and the lift-then-sweep
  preparation are shared with the run (`checkoutThreadRestartHold`,
  `prepareCheckoutContinuation`), and the attempt record stays restart
  continuation's own. A harness lift names the operation it is for, and the
  checkout runtime then settles that operation alone; a lift without one sweeps
  the thread. The person's usage-limit defaults arm nothing for a checkout turn a
  run owns or released, and resume at reset settles a pending record for an
  owned checkout turn as invalidated, as for folder threads, so a workflow's turn is never
  continued twice at reset.
  Text and folder turns are continued by the same
  rule (text and folder restart recovery, below), and so are folder goal loops,
  subagent runs (subagent restart recovery, below) and pending coordinator
  wakes (coordinator wake restart recovery, below).

  A restart cuts a turn off wherever it is, and a turn cut off inside a shell
  command, an edit or an MCP call may or may not have changed something. The
  host therefore records every tool call before it takes effect (maintainer
  decision, 2026-11-12). `ToolEffectLedger` appends `tool-effect-intended@1`
  before the call runs and `tool-effect-settled@1` (`succeeded` or `failed`; a
  refused call is reported as an error result and reads `failed`) when its
  outcome is known, on a `turn-tool-effects` aggregate keyed by the turn as
  its mode names it: a checkout operation, a text attempt, a folder turn request.
  A frame carries the thread, the turn, the call id, the tool's name, its
  effect class and who ran it, and never arguments, paths, commands or
  results. Each append commits before the tool starts, so a call costs two
  small frames and nothing else. The effect class fails closed: a tool is
  `read-only` only when `READ_ONLY_TOOLS` declares it (`read`, `grep`, `glob`,
  `web-fetch`, `web-search`, `context-remaining`, `journal-lookup`,
  `octant_github`, `octant_past_threads` and the side chat's three file
  tools), and every other tool is `side-effecting`. A family with one writing
  operation is not declared, because the record never looks at arguments. A
  call the journal refuses to record is not run. Nothing is rebuilt at start:
  restart recovery reads only the cut-off turn's own aggregate, and a thread
  whose turn left a `side-effecting` call with no settled frame is held with
  the `uncertain-tool-call` reason and the tool's name ("Octant stopped while
  the tool "shell" was running, so it may or may not have taken effect. Check
  it, then continue."). A record the host cannot read holds the thread too. A
  turn whose unsettled calls are all `read-only`, or that started none,
  continues. The person's Resume or next message continues a held thread as
  before, and the host never runs a call again. A thread's purge takes these
  frames by the thread id they carry.

  A call that was only waiting for its own approval when the host stopped
  does not hold the thread: the turn continues and asks again (maintainer
  decision, 2026-11-13). The first frame is still written before the tool is
  entered, so a record always precedes any effect. When the tool then asks a
  person, the approval service appends `tool-effect-awaiting-approval@1` for
  the call, and when the person answers (allow, deny, expiry or cancel) it
  appends `tool-effect-intended@1` again before the tool hears the answer; a
  journal that refuses that second frame stops the call. Restart recovery
  reads a call whose last frame is the awaiting one as a call that never ran.
  Writing the first frame only after approval was rejected: the record cannot
  know which tools will ask, so every tool would have to announce its own
  effect and one that forgot would run unrecorded. This way a tool whose
  approval service says nothing keeps today's hold. Every ask below goes
  through the one wrapper, `whileAwaitingToolApproval`, at the service's own
  wait, and each is asked before its call does anything (maintainer request,
  2026-11-22):

  - the harness's own tool approvals (shell, edit, goal checks and the rest
    of `NativeHarnessApprovalStore`) and a selected MCP server's tool
    approval;
  - a Browser site, sign-in, upload, page-script or page-tool question
    (`BrowserToolApprovalService`) before the first operation of the call.
    A later operation in a batch or saved-flow replay keeps the restart hold
    because an earlier operation may have taken effect. A download question
    also keeps the hold because it can follow the action that started it;
  - a routine proposal or change request and a Project memory proposal. A
    confirm creates or changes the routine, or writes the memory, before the
    tool hears it, so the service calls the wrapper's `answered` as the answer
    arrives and before it acts; a journal that refuses the frame refuses the
    answer ("not created", "not applied") and nothing is changed;
  - an image generation offer, which comes before the generation, save or
    icon set it offers;
  - a tool's question to the person (`NativeHarnessQuestionStore`).

  A runtime's own tool waiting on the runtime's approval request is recorded
  the same way when the request names the call (`approval-request`'s
  `toolCallId`) and the host recorded that call's start: the turn's record
  appends the awaiting frame when it reads the request. The answer reaches
  the runtime only through the connection, from whichever mode or reviewer
  sent it, so `withRecordedApprovalAnswers` on every configured driver
  appends the intended frame again before forwarding it, and turns an allow
  into a refusal when the journal refuses that frame. The host keeps the link
  from each such request to its awaiting frame in memory until the request is
  answered, the call settles, or the turn ends, and never drops it earlier: an
  answer the host could not match would reach the runtime with the record
  still saying "waiting", and a restart could repeat the call. When that index
  is full (512 waiting requests), the awaiting frame is not written and the
  call keeps holding. Still not recorded,
  so the call keeps holding: a Browser download question, which can follow
  the click that started the download in the same call; a runtime approval
  request that names no call, or names one whose start the host had not read.

  What the record covers, by who runs the tool:

  - Tools the host runs for a turn (the harness's own
    tools on key and endpoint providers, and Octant's app tools and selected
    MCP servers' tools on every provider, including the runtimes that call
    them back): the three turn runners record the call before they run it, so
    a stop anywhere inside the call holds the thread, except while the call
    waits for its own approval (above).
  - A runtime's own tools (Codex, Claude Code, ACP agents, Pi, OpenCode): each
    adapter reports `tool-start` and `tool-success` or `tool-failure`. The
    host records the start when it reads it, always as `side-effecting`
    because a runtime's tool name proves nothing, and the finish when it
    reads that. A reported start with no finish holds the thread. A runtime
    also reports a start for a call it hands to the host, under its own call
    id and its own spelling of the tool, and the host already records that
    call itself. Such a start is therefore not recorded (maintainer decision,
    2026-11-13), so a read-only host tool never holds a thread through the
    runtime's duplicate. It is recognized by name against the tools the turn
    offers: the tool's own name (Codex, Pi), `mcp__octant__<tool>` (Claude
    Code) and `octant-<16 hex>_<tool>` (OpenCode; this spelling is not
    checked against a live OpenCode). Any other spelling stays a runtime
    tool. An ACP agent titles its calls freely, so its start is recorded as a
    runtime tool; when the agent then requests a host tool and exactly one
    open call it reported, not yet paired, has a title naming Octant and the
    tool (`mcp__octant-browser__read`, `read (octant-browser MCP Server)`),
    the adapter names that report on the `tool-request` (`toolCallId`), and
    the record closes it as `superseded` because the host records the request
    itself. Anything less certain stays a runtime tool and can hold the
    thread. Not provable from what a runtime reports: a tool the runtime
    started that the host had not read when it stopped leaves no record, and
    that turn continues as before.
  - A managed child agent run (maintainer decision, 2026-11-13): the tools
    the host runs for the child, including a delegated Browser child's, and
    the child runtime's own reported tools are recorded the same way on one
    record per run, keyed by the run and carrying the parent thread's id. At
    a start, a thread's cut-off turn is also held when a child run of that
    thread which the same start found cut off left a `side-effecting` call
    unfinished ("Octant stopped while an agent's tool ..."). When a run
    executes again, the calls its earlier execution left open are closed as
    `superseded`, so one restart's record never holds a later one. The host's
    own resume of a cut-off run (subagent restart recovery, below) reads the
    run's record first: a run that left a `side-effecting` call unfinished,
    or whose record cannot be read, is held with the same reason and stays
    Interrupted for a person's Resume, whether or not its parent thread had a
    turn running.
  - Not built yet: a terminal-started Browser session and a saved Browser
    flow's run call the Browser tool outside any turn or run, so there is no
    record a restart would read, and they write none.

  Other running checkout work has no process left after a restart. A push or pull
  request step may already have landed on the remote, so it becomes `ambiguous`
  and keeps the thread Waiting ("could not confirm how the last step ended")
  rather than letting it read Ready; its runtime-work record keeps the remote step
  it makes (a push's remote, branch and commit, or the pull request action) when
  it opens. Observing the checkout (the Git tab) settles an unconfirmed push by
  reading the remote branch: pointing at the pushed commit it is `completed`,
  anywhere else or absent it is `failed` and pushing again is safe, and an
  unreadable remote leaves it unconfirmed. Observing the pull request settles an
  unconfirmed creation by looking for the thread's pull request, open or closed,
  and an unconfirmed comment or review reply from the signed-in person's own
  comments on the pull request it was posted to. Before posting, the record
  keeps that pull request's repository and number, a SHA-256 of the text (never
  the text), and how many of the person's comments there already carried it;
  only a higher count now shows the post landed, so an older identical comment
  ("Fixed.") never stands in for it. A comment record without that pull request
  or count can never be settled, so it ends `interrupted` and does not hold the
  thread. One whose branch now carries a different pull request is never
  judged against it, and stays unconfirmed. An unconfirmed
  update or merge cannot be told from an earlier one on GitHub, so the host
  never settles it; the thread's board card offers Mark resolved instead. The
  person checks GitHub and says it went through (`completed`), it did not
  (`failed`), or just stops waiting (`interrupted`). That is the
  `resolve-unconfirmed-step` operation: never gated, since it changes nothing
  on GitHub, but accepted only from the person, at a local window or on a
  device they paired (an agent or any other device is refused), only
  for the thread's own still-unconfirmed
  update or merge, after the same Project access check as any operation. The
  runtime-work record and the operation result are journaled, and a repeat
  on a step already settled is refused as stale.
  File, terminal, test, review, and local Git work, whose result is in the
  checkout, becomes `interrupted`.

  The host does not wait for those looks. Once restart reconciliation has run,
  it settles every thread's unconfirmed push and pull request steps once, in the
  background, with the same reads the Git and pull request tabs make, so the
  person who reopens the app finds them settled and a thread held only by one
  is released when the remote proves how it ended. Start-up never waits on it:
  at most three threads are read at a time, each step's reads stop after 20
  seconds (the checkout-root probe included: its Git is killed and nothing
  after an in-flight filesystem read starts), and server shutdown stops the
  pass. It runs as the host (the scope
  a routine runs under) and looks only at an active thread whose Project the
  host still holds, through the thread's own checkout root, re-resolved and
  re-checked against the Project binding, and its own remote, and at the pull
  request a comment recorded. A restart marks every checkout waiting until a
  window looks at it again, and settling only reads the remote, so a waiting
  checkout is read; one recorded as gone, an archived thread, or a root that
  no longer resolves is skipped. An unreachable remote, a read that times out,
  or any failure leaves the step unconfirmed; nothing is marked failed without
  the remote's answer. It reaches no destination the tabs do not: `git
  ls-remote` against the thread's remote and the GitHub reads they already
  make. A person's look at the Git or pull request tab, and a push or comment
  retried on the thread, waits for the host's pass on that thread first, so
  the same comments are never counted around a new post.

  The same uncertainty can arise without a restart. A push that fails without
  Git reporting the remote's answer (a dropped connection, a `[remote failure]`
  the remote never confirmed, a timeout) carries `unconfirmed` on its result
  and is recorded `ambiguous`, to be settled from the remote branch like a lost
  push; only a refusal Git did report (a `[rejected]` or `[remote rejected]`
  ref such as a non-fast-forward or stale lease, refused credentials, a missing
  repository) is `failed`. A comment posted again on the same pull request
  while an earlier attempt at the same text is unconfirmed is looked for
  first, by the same count: higher, the earlier attempt is settled `completed`
  and nothing is posted; not higher, it is settled `failed` and the comment is
  posted; unreadable, the comment is refused rather than risked twice. Submissions of one push or pull request step under the same
  operation id run once: a second arriving while the first still runs waits
  for it and is answered from the journal. A pull request creation is made
  safe to repeat by its operation id and by locating the thread's pull request
  first; the older `idempotencyKey` field is accepted and ignored.

  A folder turn the journal still reads as accepted, running, or waiting after a
  restart has no runtime left to finish it. The projection settles it as failed
  with the `interrupted` category, so the header reads Interrupted, the Board
  keeps the thread under Waiting with the interrupted reason, and the thread
  takes its next message. The start journals that settlement as a system
  `thread.folder.turn-updated@1`, so the next start reads the turn as settled and does
  not count it as cut off again; a stream that moved on in between is left
  for the next start, and rebuilding reads the same either way. A turn waiting
  on a provider usage limit keeps waiting for the reset. An approval the lead
  was blocked on stays `lost-in-restart` in the harness session: only Resume is
  offered, and the call it guarded never runs.

  Text and folder restart recovery continues those turns the way checkout restart
  recovery does: once, as the host, with the message a person's Resume sends,
  through the mode's ordinary send, which rechecks authority, posture, the
  harness pause and the spend ceiling at that moment. In text threads the turns are the
  attempts the start's sweep interrupts (`reapStaleProviderSessions`): an
  attempt still queued or streaming that no process carries. An attempt already
  interrupted, cancelled, failed, completed or waiting is retained and never
  continued. In folder threads they are the turns the start settles above. Only the
  thread's newest turn qualifies: for text threads, the newest attempt of the active
  conversation's tail; a Retry, a rewind or a new message since means the
  person moved on. The continuation is a send-chat-turn whose submission id, or
  a folder turn whose request id, is derived from the cut-off attempt or turn, so
  a repeated recovery finds the turn the first one admitted. That send takes up
  the cut-off turn's provider session as any next message does: a provider that
  keeps its own conversation resumes from the journaled `resumeCursor`, a
  harness session continues when the session decision allows it, and a
  host-owned conversation is rebuilt from the transcript, which keeps the
  interrupted reply. The thread waits for its person, with the reason in the
  restart notice, when Settings › Threads › Continue after
  restart is off; the thread's own switch is off (`restartContinuationOff` on
  the text or folder thread, set only by the person, at a local window or on a
  device they paired); its own continuations
  were cut off twice (the same per-thread crash-loop store as checkout threads, keyed by
  thread id, which is unique across bindings); its provider keeps its own
  conversation and the cut-off turn carries no resume cursor; the folder turn was
  still only accepted, or the text answer's provider-owned session had not
  replied, run a tool step, or asked a question yet, so its message may never
  have reached the provider; its native
  harness session's restart recovery is blocked (the host lifts it first,
  through the same blockers a person's Resume checks, because admission refuses
  a session still recovery-required); or admission refuses the send. Text and folder threads keep no journaled push or pull
  request step, so the uncertain-external-action hold reads nothing there. A
  text answer or folder turn that left a tool call nobody saw finish is held with
  the `uncertain-tool-call` reason exactly as a checkout turn is (checkout restart
  recovery, above); for the rest the
  continuation message tells the agent to inspect before repeating. Queued
  messages follow the continuation under the same release as checkout threads. A text
  attempt already waiting on a question at the restart is retained: a
  recoverable non-secret question remains answerable and continues cleanly with
  the person's answer (while sending a new message supersedes the old waiting
  card, and a secret question or unresumable provider session still fails closed
  and settles interrupted).

  A folder goal loop is journaled frame by frame (started, each round's start,
  what a running round has charged at most every five seconds, each round with
  whether its spend was seen, paused, resumed, stopped, and each narrowed
  ceiling) and every start rebuilds loops from those frames, so a restart
  never widens a loop's ceiling or forgets its rounds. A round started and
  never recorded is the one the restart cut off: the start records it as
  `interrupted` and charges the goal the spend it last journaled (the last few
  seconds may be missing; a round that journaled none reads as unreported
  spend, so a token budget is not trusted on it). This settles every open
  round, a paused or stopped loop's too. The goal keeps the newest round ids
  it was charged for (`recentChargeIds`) and refuses a charge id it holds, so a
  host that stops between charging a round and recording it charges that
  round once however often it restarts. A loop the start finds
  running then follows its thread's decision. When the restart cut off the
  loop's round turn, the loop's next round is that thread's continuation,
  behind the same holds and harness lift as a cut-off turn and in place of a
  separate continuation turn, so the thread never gets two turns at once. A
  loop found running with no cut-off turn continues unless the folder setting,
  the thread's switch, a person's quit, folder threads being off or
  [Octant Harness being off](native-harness.md#the-switch) holds it, and the
  restart notice lists it either way. A loop whose rounds restarts cut off
  three times in a row (the restart's own round and two continuations, the
  same allowance as a cut-off turn's) waits with the `crash-loop` reason; the
  count is read from the journaled rounds, so it survives the restart it
  counts. A held loop is paused with `held-after-restart` ("Octant restarted
  while this loop ran and did not continue it by itself"), journaled, and only
  a person's Resume runs it again. A loop that continues starts its round
  through the ordinary round path, where the budget, ceiling and authority
  checks apply again.

  Subagent restart recovery resumes the runs the start's reconciliation
  interrupted (`restart-without-resumable-execution`: a run that was starting,
  running or waiting on its provider; a run parked on its dependencies, a pool
  decision or a usage limit keeps its wait). It runs after the three bindings, so
  a parent thread's own continuation is admitted first. Each run is resumed
  once, as the host, through the ordinary run resume with the same message a
  person's Resume sends; the resume reads the parent thread's live grant at
  that moment and rechecks the saved conversation, the workspace, approvals
  and capacity, and never starts a turn on the parent thread. A run is its own
  provider session and the resume refuses a run that is no longer Interrupted,
  so a run never has two executions at once. A run waits for its person
  instead, still Interrupted and resumable only by a person's Resume, when its
  parent mode's Continue after restart setting is off, its parent thread's own
  switch is off, it left a tool call nobody saw finish (the
  `uncertain-tool-call` hold, above, read before the resume closes the run's
  record), a person quit Octant while it ran, the parent's kind of thread is turned
  off (the run resume does not read the visibility switch, so it is checked here),
  its own automatic continuation was cut off by a restart twice, or the resume
  refuses it. The
  crash-loop count shares the thread store under the run's own key and is
  keyed by the version the host's resume moved the run to; the chain goes on
  only while the run's latest journaled start is that resume, so a person's
  later start begins a fresh count. The restart notice names each continued or
  held run under its parent thread.

  A worker's unanswered request to its coordinator or its person is journaled
  on the worker's `coordinator-escalation` aggregate and read back when the host
  starts. The coordinator service then reviews each open one as it does on every
  sweep: it closes one whose worker or coordinator is gone, and passes one the
  coordinator is not working on to the person
  ([Worker escalation](coordinator-threads.md#worker-escalation)).

  Where a coordinator's wake comes from is read when the wake is decided, so what
  has no turn of its own to read is journaled on the `coordinator-scope-origin`
  aggregate of the thread that owns the work: a queued start, a worker's request,
  a playbook run, a helper that a later turn sent words to, and who settled a
  worker or set a Done when condition. A missing or unreadable record means no
  origin. Purging the thread takes its records
  ([Projects and folders](coordinator-threads.md#projects-and-folders)).

  Coordinator wake restart recovery starts the wakes the previous host decided
  but never started a turn for. Each wake is journaled on the woken thread's
  `coordinator-wake` aggregate when it is decided (its id, cause, sender, hop,
  the origin its turn copies, and for a state notice only the worker change it was
  decided on) and again
  when its turn starts or it is dropped or held, so a wake with no second frame
  is open; purging the thread takes its wakes. The other pending notices stay
  in memory, since the woken turn's roster reads every worker's state again.
  It runs after checkout restart recovery. Each thread's newest open wake is
  started once, as the host, through the ordinary wake turn: the recipient's
  switches and idleness are read as they are now, and the hourly bound charged
  when the wake was decided is not charged again. A thread that is not idle
  already has a turn (a person's or its own restart continuation), so its wake
  is dropped rather than run beside it. A wake is held (journaled `held`, so no
  later start runs it, and the thread's next turn is a person's) when Settings
  › Threads › Continue after restart or the thread's switch is off, a person quit
  Octant, checkout threads are turned off (wakes only start checkout turns, and that path does
  not read the visibility switch), checkout restart recovery held the same thread, or
  its own start was cut
  off by a restart twice (the crash-loop count sits in the thread store under
  the wake's own key).

  A person who quits Octant while turns run chose to stop them, so the next
  start holds those threads instead of continuing them (maintainers decided on
  2026-11-12). Restart recovery for all three bindings holds each cut-off thread
  with the `quit` reason ("Octant was quit while this thread was working, so
  it waits for you."), checked after the setting, the thread's switch and, in
  checkout threads, an unknown push or pull request step, which keep their own reasons. A
  quit hold starts nothing, lifts no queue and leaves the crash-loop count
  alone. The window's notice then reads "Octant was quit while threads were
  working. N threads wait for you." and links the first thread; the person
  continues it with that thread's ordinary Resume or next message. No
  per-thread continue action exists for a held thread.

  The hold is server-enforced; the desktop only reports how it is quitting.
  Once a quit is accepted, and before it stops the host, the desktop calls
  `POST /api/desktop/person-quit` on the loopback listener when, and only
  when, all of these are true: the quit was interactive (the app menu's Quit,
  ⌘Q, or closing the last window where that quits, the same quits that may
  ask before stopping running work); no system shutdown was announced; and
  the host is one this desktop owns and stops. The route admits only the
  desktop bridge secret: a request with an Origin, a forwarded remote request
  (it carries a principal route context), a Nightly main token and a
  non-loopback host are refused, and `/api/desktop` is local-only on the
  private listener, so a paired device or remote client reaches it on no
  path. The host writes `person-quit.json` beside its store; the next start
  reads it and removes it before restart recovery runs, whether or not
  anything was cut off, so it answers for that one start. With no file
  (a crash, a force quit, a signal, a report that did not land within its
  one-second bound) the start continues as before; a file that cannot be
  removed is read as no quit, so it never holds threads after a later crash.
  The report waits for nothing else, and a quit with no turn running writes a
  file that holds nothing.

  A system restart or shutdown continues, like a crash. The desktop latches
  Electron's `powerMonitor` `shutdown` event (macOS and Linux; it fires before
  the system quits apps) and each window's `query-session-end` and
  `session-end` (Windows, where the session end reaches windows, not the app).
  A macOS restart, shutdown or logout also quits the app with an Apple event,
  which is not an interactive quit, so it continues even if the event came
  late. With the Background service on, the host is not this desktop's to
  stop: quitting closes the windows, the host keeps running and its turns keep
  going, so nothing is reported and nothing is held. Limits: the Dock's Quit
  and an AppleScript `quit` arrive as the same Apple event a shutdown sends,
  so they continue rather than hold; a Linux session that ends without
  logind's shutdown signal, after closing the last window, reads as a
  person's quit; an update's relaunch is not interactive and continues. A
  native quit, a system shutdown and the Windows session end are maintainer
  live checks.

- **Fast thread reads.** A window owns checkout navigation bootstrap and the
  follow-up navigation list. Its open thread controllers consume that metadata
  while keeping independent transcripts, streams and active-thread follow-up
  reads; opening another tab does not bootstrap the window's list again.
  A thread paints from an authoritative snapshot before
  auxiliary Files, Git, Browser, or Computer Use observations begin; they wait
  for the transcript or an explicit open. The host reports latency classes
  (navigation, thread snapshots, conversation evidence, environment
  observation) and returns `Server-Timing` on measured responses, without
  identifiers. Checkout
  conversation evidence is read in bounded batches and page results paint as
  they arrive; live checkout operation frames carry bounded display text beside
  their durable evidence references. A folder thread uses a bounded delta feed over its
  durable transcript. All threads open on their newest turns
  through a windowed read and load earlier pages on request; each page is one
  contiguous run of whole turns, bounded by count and by text, and the
  journal and projection stay complete ([thread windows](host-reads-and-commands.md#thread-windows)).
  A text thread folds live reply deltas into its current view immediately but publishes
  them to React and its read cursor [in batches](thread-view.md#streaming-and-earlier-messages).
  Stream completion flushes pending text. Switching threads, replacing the
  authoritative view or closing the controller cancels the pending update.
  An old stream's teardown cannot cancel a new thread's pending update.
  A text thread pages over the active conversation only and counts the turns edits
  superseded or rewinds removed, so nothing derived from the whole thread goes partial; the
  Markdown copy and the thread's totals read the whole thread first. A checkout
  page carries the usage of every older turn, so the thread's totals stay
  whole, and its window read starts from the newest turns without scanning the
  thread; a fork's earlier pages continue into its source at the fork point.
  The forward checkout conversation read is unchanged for export, forks, hand-off,
  mentions, and the CLI's live feed. The phone opens a thread on its newest window with Load earlier, the CLI opens a checkout thread
  on its newest window without it, and both read the tail of the forward read
  from a host without the window route.
  The older whole-transcript route answers with the newest 64 turns of a longer
  thread, oldest first; export and `#thread` mentions read the whole thread on
  the host. One post-commit Machine change feed invalidates mode
  navigation and Project/extension projections instead of independent polling
  timers. The feed remains metadata-only. A [current list refresh](host-reads-and-commands.md#sidebar-navigation-reads)
  may compare the newly authorized answer with an earlier one, even when the
  journal head is unchanged. Live steps, turn progress and waits still count.
  Text bootstrap reads all visible active threads, their aggregate heads
  and their usage-resume state in one SQLite statement. It excludes archived
  threads and hidden sidecars before decoding and keeps the thread row's
  version separate from the head used for commands. A text settings save
  returns the host's web search readiness alongside the saved settings.
  Readiness depends on current host policy and stays out of the journal.
  Only an older host that omits readiness from the save response needs a
  bootstrap read to refresh it.
  Text navigation selects active threads before reading their activity
  through thread indexes, so archived history is not scanned during sidebar
  refreshes. Hidden-thread filtering still precedes the service's result limit. An image job queued or finished journals on its own `image-jobs`
  topic, so a thread's generated-image list re-reads when the agent's image
  tool completes a job rather than on its idle cadence. Captures, tool
  approvals, follow-up offers, message queues and the person's to-do list use
  their own metadata-only Machine change topics. Feed sequences are per process, so every frame also
  carries the host process's epoch, minted at start, and a client resumes
  with both (`afterSequence` and `epoch`). A cursor from another process gets
  `snapshot-required` whatever its sequence, since a restart's changes are
  otherwise missed when the old cursor sits below the new head; a client
  that sends no epoch (older than epochs) is judged by sequence alone, and a
  client names an epoch only after a host has reported one, so it still
  reads an older host. The renderer's reconnect backoff is jittered between
  half and all of its delay, so a host's windows do not all retry at once. A
  renderer re-reads the authoritative scoped API
  after a notice, on reconnect or becoming visible, and every thirty seconds
  as recovery. Hidden windows stop recovery timers. In-memory approval
  services publish both creation and settlement, including expiry and
  cancellation; the notice carries no approval body or authority. A notice
  arriving during a read earns one trailing read. Consumers without the Machine feed retain their bounded polling fallback. A device the host says acts as its own person (a phone or browser it paired at Full) may follow the same feed over the remote listener (maintainer decision, 2026-12-13). The frames stay metadata only (topics, sequence and epoch, never a thread, Project or body), so they say nothing its own list reads would not. The stream ends with the device session (a revoke, expiry or lock) and when the client leaves the foreground. A host holds at most eight remote followers and answers a ninth busy (503), so local windows keep their slots. Every other device session and every agent grant is refused (403) and keeps its bounded polling. A paired device re-reads a list at most once per five seconds per computer while notices keep coming; the first notice is read at once. An answer is packed only through Connect or a public entrance ([Octant Connect](octant-connect.md#reaching-a-computer-when-away)). A running turn's start time and latest step (a tool name and one
  redacted, truncated argument, or a wait on approval or an answer) ride on the
  same text, folder and checkout navigation rows as `executing`, optional and absent
  together outside a live turn. They are held in memory by one process-local
  live-turn registry the three turn runners feed from the normalized runtime
  events, are never journaled (a restart interrupts every turn, so there is
  nothing to rebuild), and are cleared when the turn ends. A provider reports
  an argument only where it can (Codex shell commands and file paths today);
  the others show the tool name alone. Redaction happens at the adapter and
  again when the event is observed: a login-shell wrapper is unwrapped, the first line only, no
  heredoc body, secret-shaped values and environment assignments replaced, every
  absolute path reduced to its last segment, then a length cap; a file change
  names its Project-relative path and never its contents. A step change is not a
  journal event, so the registry publishes a coalesced notice to the Machine
  change feed for the mode's navigation topic; the reads still follow the feed
  and add no timer. Rows are already filtered by the caller's Project and
  thread authority, so a remote client sees a step only for a thread it can list.
  Every process-local feed sends `snapshot-required` after gaps,
  overflow, or host restart. The client transport bounds and prioritizes reads,
  coalesces identical work, cancels obsolete thread switches, renews local
  client context without replaying mutations, and windows long transcripts.
- **Checkout reply metadata.** Newly sent and resumed checkout replies apply the same
  review-preview, changed-file, handoff and fork-return metadata rules. Live
  metadata targets the assistant row created by that stream, including the
  optimistic row of a newly sent turn. Send, resume and reconnect keep their
  own lifecycles and draft recovery.
