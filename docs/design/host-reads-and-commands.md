# Host reads and commands

This file names the host routes, server commands, wire values, and integration
operations that workspace surfaces use, so the behavior specifications can state
their rules in product words. [Workspace](workspace.md) and
[Start screen](start-screen.md) own the behavior; the
[architecture](../architecture.md) owns authority, persistence, and the
contracts. When a route or command changes, update its row here and keep the
behavior rule where it lives.

## Sidebar navigation reads

Each mode keeps its sidebar current with a projection-only navigation read:
`GET /api/chat/navigation`, `GET /api/work/navigation`, and
`GET /api/code/navigation`. The behavior rule is in
[Workspace: navigation and Projects](workspace.md#navigation-and-projects).

The three navigation routes and the [current shelf](#thread-list-for-paired-devices)
can refresh incrementally. Without `changes` the answer has its original shape.
A successful current read advertises `x-octant-list-changes: 1`. A client that
sees it may ask for `changes=start` on its next refresh. The response is
`{kind: "full", cursor, value}`, where the value is the complete current answer.
For later reads of that same list the client sends `changes=<cursor>`. Never
send it for a paged Chat read or a settled or archived shelf.

A `delta` names its `base` cursor and the next `cursor`. Its `value` contains
only new or changed rows in each table, including live progress between journal
events. It replaces all other fields in full, including planner and coordinator
ids, counts and paging boundaries. Navigation keys are the thread id in each
of `threads`, `activity` and `runtime`. Combined `rows` use `mode:threadId`.
For each table, remove the keys in `removed`, replace existing rows in place
and append new rows. When `order` names a table, use its complete key order
instead. An archive, purge, move outside the visible list or a row falling
past the settled cut removes that key. A move within the list replaces the row.
Apply the whole response only to its matching baseline.

Every read runs the same authority, visibility and live state checks. Only
deeply frozen projection rows can reuse a serialized thread by identity.
A session override, a live step or a change in the person's read position is
compared by its current wire value. If the keys stay in order the host can
reuse the prior table after validating the entire response.

A cursor is a random, one-use handle to a comparison in memory on this host, scoped to
the route, authenticated principal including session or window generation,
and modes. It grants no access. After a restart, a change of scope, eviction,
60 seconds or more than 512 changed or removed table rows, the host sends a
full replacement. Each route keeps at most 32 baselines and eight million
characters of keys and serialized rows. A list too large to keep stays in the
ordinary format. A client discards its baseline on an ordinary answer, access
loss or a change of transport. A silent renewal that changes the session
forces a full answer from the host. If an older host refuses the query with 400, retry
once without it. The Machine change feed and its sequence are independent.

Chat navigation answers at most 1,000 rows by descending `updatedAt`, cut in
SQL. A reader that sends `reads=pages` is told the list was cut with `truncated` and
`nextCursor`, and `?reads=pages&before=<cursor>` answers the next 1,000. A
plain read gets the rows alone. Paging and changes cannot be combined. The
running-thread read lists a running Chat of any age. Outside Chat, the desktop
can build the sidebar from navigation alone, including Tools off, parent thread,
restart and automatic settlement choices. It reads the full bootstrap when
Chat or another surface needs its settings or detailed threads. A plain read
of exactly 1,000 rows cannot prove the list is complete, so the desktop also
takes the full bootstrap then. Older Chats stay listed, with activity marks
from the newest page alone. A new, retried or resumed turn moves a Chat to
the top of that order as it starts. The reply arriving or finishing does not
move it again, so an unread or waiting Chat falls past the cut only when
1,000 other Chats changed after it last moved.

Code navigation, Code bootstrap and the running-thread read list threads that
are not archived, and the Work bootstrap does the same, so a list stops growing
with history and a paired device stays under its answer cap. Archived threads
page by most recent [activity](workspace.md#thread-visibility-and-completion)
first, then by ascending thread id, through `GET /api/code/archived`,
`GET /api/work/threads/archived` and `GET /api/chat/archived`, each answering
`{threads, nextCursor?}`; `?limit=` defaults to 50 and is refused above 100,
`?before=` is the opaque cursor of the previous page, and any other query is
refused. The timestamp in each cursor follows the same rule as the rows.
A pin, unpin or rename between reads leaves the boundary in place. Each
route is admitted through the same prefix as its mode's other reads. Code
cuts the stored rows before the browse rule runs, so a page can be empty and
still carry a cursor. Chat and Code compute activity from the archived
records in SQL and decode only the page. Work pages its visible threads in
memory.
Chat's bootstrap and navigation have always listed active threads only, and its
title search answers nothing for an empty query, so the Chat archive read is
the one list of archived Chat threads; it cuts the page in the database and
leaves a Side Chat's hidden thread out, as the other Chat lists do. A thread
archived while a window or phone has it open is read through its own thread
route, not found in a list: `GET /api/code/threads/:id` for Code and
`GET /api/work/threads/:id` for Work, which answers `{thread}` for a thread the
window may use, archived or not, and refuses a query. Opening an archived Work
thread from the Archive page or search, the phone, the thread's environment
panel, its files and the command line read it there, and a window never
discards an unsent draft because a list lacks the thread. A host that predates
an archive route answers 404, and a client then shows no archived threads of
that mode, and says that part of the archive is unavailable, rather than
failing its page; one that predates the Work thread route
answers 404 and the client reads the Work bootstrap, which still lists every
thread (maintainer decision, 2026-12-13).

Code navigation and Code bootstrap list each thread's journaled activity in
`activity`: its latest operation position (`lastSequence`, what unread marks
follow) and, when the thread has run a turn, `lastTurnAt`, the time its last
turn moved. A Code turn is journaled beside its thread and leaves the thread's
`updatedAt` alone, so a client ages and orders a Code row by the later of the
thread's activity time and `lastTurnAt`
([Workspace: thread visibility and completion](workspace.md#thread-visibility-and-completion)).
A row of the [thread list for paired devices](#thread-list-for-paired-devices)
carries the same `lastTurnAt` for a Code thread. The field is absent for a
thread with no turn and from a host that predates it; the row then ages from
the thread's record. Chat rows carry none, since a Chat turn stamps its
thread as it starts. A Work turn leaves an active thread's record alone too.
Work navigation and Work bootstrap carry a Work thread's `lastTurnAt` on its
runtime row, once: a bootstrap's `activity` does not repeat it. A thread list
row carries the same for a Work thread.

A running reply grows on the phone without a thread read. Chat asks its event
stream with `appended=1`, `contents=1` and `toolSteps=1` and grows the held view
from each frame with the applier the desktop uses (`folderlessThreadStreamFrames`, shared in
`packages/client-runtime`); it reads the newest window again only when a frame
cannot be applied (a settled attempt, an attempt or turn the view does not hold,
a missing body), when the stream fails, and on returning to the foreground. A
Code turn is followed through its operation events after a cursor, with the
provider text inline. The phone asks for a live answer, which the host keeps
open and sends each frame on as it is journaled; an older host answers at once
with at most 100 frames or, when no frame follows the cursor yet and the turn
still runs, waits for the next one (at most five seconds), and is then asked
again (see [Host protocol](host-protocol.md#operation-events)). The reply grows
from the frames and the conversation window is read again only when a frame
changed something the frames do not carry (a tool step, an approval, changed
files), when a reply frame arrives without its text (the reply then stops
growing from frames for that turn, since what follows no longer extends the
whole reply, and each later reply frame asks for a read), when the turn ends,
when the host answers 409 (the replay cannot continue), and on returning to the
foreground; a host without the route is read on the window cadence as before.

A Work turn is followed over the live stream the desktop window reads ([Host
protocol](host-protocol.md#work-turn-stream)). The newest window names the frame
its turns are current to (`liveCursor`), and the phone holds its turns together
with that place. A frame is put on them only when it is the next one, and moves
the place. A read that started before the newest frame landed replaces the turns
only when its own place is not older, so it cannot take back words already
shown; one that started later is taken as it is. The place is forgotten when the
stream breaks, when the host answers `snapshot-required`, when a frame is
missing or is about a turn the phone lacks, and on a new connection, since a
host that started again counts anew: the turns are then read again and the
stream starts from that read. A host without the stream or the window read is
read on the window cadence, newest window only.

The stream stays open between turns, since a turn can start from the queue or on
another device, and only while the thread's screen is in front. A screen that
another one covers follows no Work or Code turn and reads no running one on a
timer; it goes on from the frame it reached, with the words it had, or from a
new read, when it is in front again. While no turn runs, a host that gives the phone no stream, or none that
says anything, is asked ever less often, up to five minutes apart, until a turn
starts on the phone.

What no frame carries, and what a broken stream may have missed, is read from
the last three turns alone, falling back to the window when they no longer reach
the turns held or lack one that was running. They are read every six seconds
while a turn runs, for its subagents and what Strict kept from it, and two
seconds after a frame or a read says a turn settled, for a queued message the
host has started by then. Those two facts about a running turn are taken also
from a read whose words the frames have overtaken. Either way the turns the
phone already shows are kept when they read the same (everything a row draws is
compared, including tool-step status and tasks).

## Settings reads

`GET /api/code/settings` and `GET /api/work/settings` answer the Code and Work
settings alone, the same values each bootstrap carries, under the same window
authority as that bootstrap. Both refuse a query string. The command line and
the phone read them when they need no thread list: a default model, a default
access level, or the branch prefix. A host that predates a route answers 404,
and the client reads that mode's bootstrap instead.
The desktop reads Work defaults at startup, on a settings change and after a
required snapshot. A Work navigation notice with `workSettingsChanged: false`
does not invalidate those defaults. Older hosts omit the field, so their
Work navigation notices still trigger a read. An older response cannot
replace a newer save.

The repository copy action uses the local list of connected computers to
decide whether to offer the dialog. Only the open dialog checks which
computers the person may use. A fixed destination checks just that computer.
Read remote Project lists for ranking only when there are multiple eligible
destinations. A new connection must establish its own authority.

## Pending requests

Every Needs you surface (Home's Needs you widget, Board cards, the command
palette, the Inbox, the Review page, and a coordinator's composer and thread
view, which filter it to the coordinator's workers) reads one host list, the
`pendingRequests` read. The Board files a thread whose live turn waits on an
approval or question under Waiting with the `awaiting-input` reason, and a
thread whose latest finished turn closed with a decision under Waiting with the
`decision-pending` reason; `awaiting-input` keeps meaning a live request on an
open turn.

### Answering a waiting request

An answer goes through the mode's own command with the handle the host listed:

| Request                   | Command                                                                                      |
| ------------------------- | -------------------------------------------------------------------------------------------- |
| Work approval or question | `resolve-work-request`                                                                       |
| Code approval             | `answer-provider-approval`                                                                   |
| Code question             | `answer-provider-input`, with the response kept as evidence first under a fresh operation id |
| Chat question             | `answer-chat-turn-question`                                                                  |
| Decision option (Code)    | `start-provider-turn`, with the words kept as prompt evidence                                |
| Decision option (Work)    | `start-work-thread-turn`, with the thread's current authority                                |

A decision's prompt is the option's words alone, or the words, a blank line, and
the person's note (at most 2,000 characters) when one was added; the host treats
it as any next turn. A decision can also be deferred through the same attention
preference a question uses.

A waiting subagent's request has no row here: it is listed with no answer
handle, and its **Review request** action opens the parent thread's Agents tab,
where the child's own approval or question controls answer through the
harness session route. The agent's own harness approval is listed the same way
(`lead-approval`, in any mode): no answer handle, and **Review request** opens
the thread, whose approval card above the composer decides it through the same
session route, with the host checking the window and principal first. After a
restart it stays listed, marked `lostInRestart`, until the session is resumed;
the card then offers only **Resume**. A Work agent's own harness question is
listed as `lead-question`, also with no answer handle: **Review request** opens
the thread, whose question card above the composer answers it through the
session's question route (`POST /api/native-harness/sessions/:thread/questions`),
the one the Agents tab uses. It leaves the list once it is answered, cancelled,
or expired, and a question a restart left behind is never listed. A Code,
Work or Chat provider question marked `secret` keeps its answer handle but is
a find-only row too: **Review request** opens the thread, whose masked
question card answers it with `secretAnswer`, since an answer from the list
would be recorded ([Provider runtimes: Codex](runtime-codex.md)).

The command palette's **Approve** and **Deny** commands use
`resolve-work-request` and `answer-provider-approval` without opening the
thread.

A Code answer counts as refused when the host says `operation-failed` or reports
the turn `failed`, or `interrupted` with a reason. A Deny goes back to the
model and the turn keeps running, however many denials it has had, so the
answer reports the turn `running`; a bare `interrupted` still counts as
answered. Home's Needs you, the command palette, and the open Code thread
all read Code answers this way.

## Thread list for paired devices

`GET /api/thread-list` is the person's own read of one computer's threads across
Chat, Work and Code, for a person-paired device (maintainer decision,
2026-12-13). With no query it returns every active and snoozed thread, a settled
thread that runs or waits on the person included, by the same `threadShelf`
policy. It adds the newest 300 settled threads plus every thread settled in the
last 48 hours, and `olderSettled` (the count left and a cursor).
`shelf=settled&before=` and `shelf=archived[&before=]` page 300 at a time.
The settled rows here and in the current answer come newest first by
`completedAt`, falling back to activity time if absent. The archive uses
activity time throughout. Ties break by mode (Chat, Work, Code), then by
ascending thread id. Each cursor uses the same time, mode and id as the cut.

The host keeps the 20,000 most recently active current threads if there are
more and marks the answer `truncated`. A Code or Work thread's later
`lastTurnAt` counts toward that cut. A pin, rename or snooze leaves activity
time alone. The record's `updatedAt` remains the change mark and the time
retention counts from. `modes=` narrows to some modes. Runtime, review and pull
request facts are filled for the current shelf only. The read composes the
modes' own listing reads on the host, saving bytes and round trips.

For Chat, the host chooses one runtime read. It needs the full list only
when an active Chat past the first 1,000 is unsettled or snoozed. Older
settled Chats keep the same cutoff for runtime facts. Archive needs no Chat
runtime read. Work uses its navigation rows, including the last turn position.
The Code board fields use the window's authorized navigation rows and the
board's current pull request snapshot. Checkout recovery still runs over
the entire authorized Code list before the host excludes coordinators and
completed threads from the board. A phone may reconnect first after restart.

Here and in the three archive routes, a cursor from a host that paged by
`updatedAt` finishes the list in that order (still preferring `completedAt`
for settled threads). Switching order partway could repeat a row the earlier
host had already sent. A fresh read uses activity time.

## Code check snooze

Code navigation and bootstrap can advertise `checkWaitSupported` on the
person's runtime rows. Only then offer `snooze-code-thread-until-checks`
on the Code command route with the thread ID, expected version and exact
[linked request and head](pull-requests.md#git-and-pull-requests). A
runtime row's optional `checkWait` holds the generation, target and
outcome. Show it only for the generation on the thread's current snooze.
A previous client ignores these fields and can still use Wake on the
ordinary indefinite snooze. Old journals need no migration. Hosts that
predate the [wait event](thread-data.md#data-lifecycle) cannot replay a
journal containing it.

## Thread pin and archive commands

A row's Pin to sidebar, Unpin from sidebar, Archive and Restore go through the
thread's own mode, on that mode's command route. The behavior rule is in
[Workspace: thread visibility and completion](workspace.md#thread-visibility-and-completion).

| Row action | Chat                                        | Work                                        | Code                                        |
| ---------- | ------------------------------------------- | ------------------------------------------- | ------------------------------------------- |
| Pin, Unpin | `pin-chat-thread`                           | `pin-work-thread`                           | `pin-code-thread`                           |
| Archive    | `change-chat-thread-lifecycle` (`archived`) | `change-work-thread-lifecycle` (`archived`) | `change-code-thread-lifecycle` (`archived`) |
| Restore    | `change-chat-thread-lifecycle` (`active`)   | `change-work-thread-lifecycle` (`active`)   | `change-code-thread-lifecycle` (`active`)   |

Each carries the thread id and the version the client last saw, and a pin
carries `pinned`. The host journals one `thread.updated@1` event,
which holds the whole thread, so a replay rebuilds the pin and the lifecycle
with no event of their own. Unpinning drops `pinned` from the record. A row
reads its pin from the reads that list it: the Work and Code navigation and
bootstrap and the Chat bootstrap carry the thread, a Chat navigation row
carries `pinned` only when it is set, and the
[thread list for paired devices](#thread-list-for-paired-devices) carries it
for every mode. A host that predates the Chat and Work pin commands refuses
them as unknown commands, and its rows carry no pin; the phone then shows that
refusal's sentence.

Old journals replay with the pin absent. The reverse is unsafe. A host
whose strict event reader predates Chat and Work pins may reject a journal
that contains one, even after a later unpin. Keep the newer host and
upgrade older clients that reject the added field. The event registry
keeps strict validation and the original history.

A window changes a Code thread only while it shows the thread's Project
([Approvals](approvals.md)), though its sidebar lists every Project's. The
host answers `unauthorized` for the others, and the row's notice says what to
do instead: "This window isn’t showing the thread’s Project. Open the thread,
then try again."

A pin, a rename and a snooze are not activity
([Workspace: thread visibility and completion](workspace.md#thread-visibility-and-completion)).
The mode's pin, rename and snooze commands, the snooze until a usage reset
included, write `quietUpdate: { at, activityAt }` into the thread they
journal, beside the `updatedAt` they stamp: `at` is that stamp and
`activityAt` the thread's activity time just before. The record is part of
the same whole-thread event, so a replay rebuilds it, and no other command
clears it: one that stamps a later `updatedAt` leaves the record naming an
old time, which voids it. The reads that list a thread carry it as they
carry the pin: the Work and Code navigation and bootstrap and the Chat
bootstrap carry the thread, and a Chat navigation row and a row of the
[thread list for paired devices](#thread-list-for-paired-devices) carry
`quietUpdate` only when the thread holds one. A host that predates it sends
none, and a client then orders and ages the row by `updatedAt`.

An Undo of a Settle is not activity either. The mode's Settle command
(`complete-chat-thread`, `complete-work-thread`, `complete-code-thread`) writes
`settledFrom: { at, activityAt }` beside the `updatedAt` it stamps, in the
same shape, and every command that drops `completedAt` drops it too. The
mode's reopen command (`reopen-chat-thread`, `reopen-work-thread`,
`reopen-code-thread`) takes an optional `undoesSettle: true`, which a client
sends only from the Undo of a Settle. The host's domain rule
(`settleUndoActivityTime`) then writes `quietUpdate: { at, activityAt }` with
the stamp it makes and `settledFrom.activityAt`, only while `completedAt` and
`updatedAt` both still equal `settledFrom.at`. The rule reads the thread
record alone: every message and turn on a settled thread rewrites it (a
person's or an agent's turn and an admitted report clear `completedAt`, a
usage-limit resume and Chat's limit recovery stamp `updatedAt`), and an event
the host only records beside a past turn does not count. In Code and Work the
resume stamps the thread just after it dispatches the turn, so an Undo landing
in that gap restores the old age; that is accepted, since the gap is
milliseconds wide and the resume's own stamp voids the restored time a moment
later ([Workspace](workspace.md#thread-visibility-and-completion)). Chat's
resume stamps in the same write. Otherwise, and for a
reopen without the field, it writes nothing and the reopen is activity. Both records are part of the
whole-thread event, so a replay gives the same ages. The reads that list a
thread carry `settledFrom` as they carry `quietUpdate`, the
[thread list for paired devices](#thread-list-for-paired-devices) included.
Commands are decoded strictly, and a host that predates the field answers one
that carries it as it answers any malformed command (Chat and Code with
`invalid`, Work with `unavailable`), so no refusal tells it apart. A client
therefore sends the field only when the thread it holds carries `settledFrom`
(`reopenMayMarkSettleUndo`), which only a host that understands the field
writes; elsewhere it sends the plain reopen, and it never resends a refused
one. A client that predates the field sends none and gets a reopen that counts
as activity.

Restore is Archive's own command with `active`, so the host admits it exactly
where it admits Archive, before anything is written: a window on this computer,
a device the host's person paired, and an agent whose grant includes
`archive_thread` for a thread the grant may manage
([Agent access](agent-access.md)). Each mode's service checks the thread, the
window's Project and the version as it does for Archive, and refuses to
restore a thread that is not archived. The archive reads
are not forwarded to a paired computer in any mode, so a window that shows
another computer's threads lists none of its archived threads and offers no
Restore on its Archive page or in a notice for them; the Undo of an Archive the
window sent there is the one Restore it can make, through the same forwarded
command route as the Archive. Widening the forwarding is not part of this rule.

`GET /api/chat/archived` also takes `projectId`, and then lists that Project's
archived Chat threads only, a page at a time, for a Chat Project's **Show
archived threads**. A host that predates the parameter refuses the query, and
the page then says the archived threads could not be read.

## Workflows reads and commands

The `/api/workflows` reads answer in pages the service sizes before it
encodes them: a list holds at most 50 definitions, 100 runs or 50 step
summaries, stops before its encoded size would pass 2 MiB, and continues from an
opaque cursor that names the last item seen. An item that cannot fit by itself
is named as `item-too-large` with a cursor that goes on after it, never cut. A
command carries a `commandId` the host keeps as a receipt, so a lost answer is
repeated safely, and a command on a paused run carries `pausedAt`, so the host
refuses one that answers a pause that has moved on. A run answer lists the
buttons the host admits now and the question the run holds open (for a person,
never an agent), and `GET /api/workflows/turn-owner` names the run that owns a
Work or Code turn, so a thread shows Open run in place of its own continue
buttons; a paired device may read it. See
[Workflows: Routes](workflows.md#routes).

## Stopping a Code turn

Every Code Stop, including the terminal client's, uses a fresh operation ID.
The start ID would replay the start's saved result without cancelling anything.
The terminal reports interruption only for an `interrupted` turn result bearing
the Stop's own operation ID; HTTP success alone is not confirmation.

## Thread windows

A fresh open shows the newest turns and loads earlier ones on request. Each
window read answers one contiguous run of whole turns, oldest first, with
`hasEarlier` and `hasLater`, as a new `version: 1` response with
`cache-control: no-store`. A request names at most one anchor turn; a client
walks back by asking for the page `before` its oldest loaded turn, so there is
no cursor field. An anchor the thread does not hold answers 409 with the
failure category `stale`, and the client drops its earlier pages and reads the
newest window again. Each read is a GET, runs the same authority check as the
whole-thread read beside it before reading anything, and is a
`project.overview.read` for a paired device.

| Mode | Route                                                 | Anchor                                                 | Page                                                                                                                                        |
| ---- | ----------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Work | `GET /api/work/turns/window/:threadId`                | `before=<requestId>` (or none)                         | `limit` 1 to 64 (the client asks 30), at most 2 MiB of encoded turns (a paired device's response is cut at 8 MiB), always at least one turn |
| Chat | `GET /api/chat/threads/:threadId/window`              | one of `before`, `after`, `through=<turnId>` (or none) | `limit` 1 to 50 (the client asks 30), at most 2 MiB of encoded turns with their bodies, always at least one turn                            |
| Code | `GET /api/code/threads/:threadId/conversation/window` | one of `before`, `through=<operationId>` (or none)     | `limit` 1 to 100 (the client asks 20, the CLI 50), at most 2 MiB of encoded turns, always at least one turn                                 |

A Chat window answers `FolderlessThreadWindow`: the unchanged `FolderlessThreadView` shape
holding only the page, plus the bounds and `supersededTurnCount`. It pages over
the active conversation, so an anchor an edit (in an old journal) or a rewind has left out is
`stale` like one the thread never held, and the left-out-message count comes from the host
rather than from the loaded turns. The view's bodies, attachments, sources, and
route receipts are the page's own; the newest page also carries what belongs to
no turn yet, an attachment waiting for the next message and a route receipt
whose turn was never accepted, so a receipt for a turn on an unloaded page is
never mistaken for an orphan. `through` is the page that ends with the named
turn. Transcript search indexes only the active conversation: an edit (in an old journal) or
a rewind drops the turns it left out from the index, so a hit always names a
turn this window can show, and an edited message is found by its current text.
A jump to a turn that is not loaded (a transcript search hit) reads that
page and shows it as one detached range in place of the newest turns, which
keep receiving live updates; **Load later messages** reads `after` its newest
turn and joins it to the newest turns once the two share a turn, and **Jump to
latest** leaves it. Sending a message leaves it first. A jump is spent once its
target is on screen, so a list that starts over later (after Jump to latest, or
on coming back to the thread) never jumps back to it; a run that joins the
newest turns keeps the reader's rows. The detached range is let go when a newest
read counts a different number of superseded turns than the range was last
known whole at. The client holds at most the newest run and one detached range,
never two runs with a gap shown as one. A Work or Code transcript on the desktop jumps
to a hit that is not loaded by reading earlier pages, one at a time, until the
turn is among them, so the run stays one with the newest turns and needs no
detached range; a page that fails, or a thread with nothing earlier left (a
rewind removed the turn), spends the jump and leaves the reader at the newest
turns. The phone shows one Code page at a time: a hit older than the newest
page opens the page `through` its turn, which stays anchored across refreshes
until the reader chooses Jump to latest or sends a follow-up.
Readers that need the whole thread read the unchanged whole-thread route: the
Markdown copy and save, and the thread's attachment, source, and turn counts
in the Environment panel while it is open. Those routes (`GET
/api/chat/threads/:threadId`, `GET /api/work/turns/transcript/:threadId`, and
the Code forward `GET /api/code/threads/:threadId/conversation`) carry
`cache-control: no-store` like the window reads, since a thread changes under
any cached copy.

A Code window answers `CheckoutConversationWindow`: the thread's own turns in the
forward page's turn shape, the bounds, and `earlierUsage`, the fold of every
turn of the thread older than the page's first, in the shape the client totals
usage in; the host and the client fold with the same domain function, so the
seed plus the loaded turns is the thread's whole total at every page. A turn
counts by the operation that started it, not by where its last usage report
landed in the journal. The newest window also carries `limits`, the newest
report per usage window among the thread's newest limit reports for the
provider the thread is on now, and `restoreUndo`, the way back from the newest
restore that ran (a rejected restore is passed over); earlier windows carry
neither. A turn's `failure` says why it failed, or, on a turn
waiting at a provider usage limit, the limit and its reset, taken from the
provider turn's journaled stop, so a client reading only the conversation (the
phone) can offer the usage resume the host would accept. The read never scans the thread from its start: it reads the newest
turn starts below the anchor from the thread-kind index, each page turn's own
frames through its operation, and each older turn's last usage report; that
last read walks every usage report the thread holds through the thread-kind
index and decodes one per older turn. A turn is folded exactly as the forward
page folds it. `through` is the page that
ends with the named turn. A fork opens on its own newest turns; once those run
out, **Load earlier messages** reads its source `through` the fork point, then
`before` that page's first turn, and on up the lineage to at most 32 threads.
Inherited rows keep their source thread, and only the fork's own turns count
toward its usage. A new fork with fewer turns of its own than one page reads
its first inherited page when it opens. The forward conversation read
(`CheckoutConversationPage` version 3) is unchanged, and export, fork points,
hand-off, mentions, merge back, and the CLI's live feed still read it. The
Review page reads a Code thread's last turn as a one-turn newest window, so its
cost does not walk the forward pages; against a host with no window route it
walks them as before.

On return during the same unlocked session, the phone and iPad can draw an
[eligible recent transcript](mobile-maturity.md#the-phone-stays-a-remote-client)
with its earlier pages at the reading position. An explicit jump wins.
The phone always reads the computer again, quietly, and offers actions
only after the live read.
When the computer is out of reach, only the saved offline page applies.

On a fresh open the phone reads the newest Chat, Work or Code window and offers
**Load earlier messages** above the oldest turn it shows, which reads the page
`before` that turn and puts it above the turns held, so the reader stays where
they were; a newest read that follows joins onto the earlier pages loaded by
the time it arrives (a page that lands while it is read stays) when its first
turn is one of them, and otherwise replaces them (maintainer decision,
2026-12-13). A message search hit in a turn older than the newest window reads
earlier pages until that turn is held (Code reads the page `through` it
instead), so the hit still lands on its turn. Chat asks 30 turns through its window route
(a host without one answers 404 and the phone reads the whole thread), Work
asks 30 through `/api/work/turns/window/:threadId` (a host without it is read
through the whole transcript, which has no Load earlier), and Code asks 20.
The CLI opens a Code thread on its newest window and offers no Load earlier.
The Code phone resolves each page's text in one evidence
batch, keeping turns newest first while their references fit it, so the
newest turn always shows (a very long one its first parts) and an older turn
is left out rather than shown blank; it says when earlier turns exist. A read of the same thread again does not request the text of a part it already shows unless its turn still runs or waits, and the parts it already shows still count toward the page's 64-item bound, so the page kept is the same. The CLI
asks 50, and while earlier turns exist its footer counts the turns shown as
`newest 50 turns`.

A Code turn's conversation page carries its first 64 steps and sets
`stepsTruncated` when it made more. `GET /api/code/threads/:threadId/operations/:operationId/steps?after=&limit=`
reads the turn's kept steps from the operation's own journal, in arrival order:
`after` is the count of steps already read (default 0) and `limit` is at most
256 (default 256), so a reader pages with `nextCursor` and a turn answers at
most 4,096 steps in all, fewer when Settings › Limits › Tool steps keeps fewer
(0 at Full access keeps every call, up to that ceiling). The answer holds
`steps`, an optional `nextCursor` and `truncated` (the turn made more steps than
the setting keeps), with `cache-control: no-store`. It authorizes like the
conversation window, an operation that is not a turn of the thread answers 409
`stale`, and a host without the route answers 404, which leaves the turn showing
the steps its page carried. Paired computers forward it.

A host without a window route answers 404, and the client reads the thread's
whole-transcript route instead and shows it as fully loaded. For Code the phone
and the CLI walk the forward read to its end and keep only its tail, the same
newest turns the window would answer; the CLI asks the window once per thread
and starts each later walk at the page its shown tail began on. A walk cut off
by its 100-page bound never passes an older run off as the newest: the phone
refuses the read, and the CLI shows nothing and continues the walk on its next
read. A fresh newest
window joins what the client holds when its first turn is already loaded;
otherwise it replaces it, so the client never holds two runs with a gap
between them. Row keys name the turn and never its position, which keeps the
reader's row in place when an earlier page arrives above it. Find in page
searches the loaded turns only, with **Load earlier messages** in view.

## Message search

Each mode answers message search with one GET a paired device reaches under
the overview read grant: `/api/chat/transcript-search?q=`,
`/api/work/transcript-search?q=`, and `/api/code/transcript-search?q=`. Any
other query key, or another method, is refused; a host without a mode's read
answers `unavailable`. Every answer shares the Chat bounds: a query of at most
200 characters (trimmed; longer is refused, empty answers no hits), at most 50
hits with `truncated` when more matched, and a snippet of at most 160 characters
clipped around the first match. LIKE wildcards in a query are text.

A read lists the threads its mode's sidebar and Archived group list, filtered
on the host before the cap, so `truncated` counts only matches the caller may
see: Chat leaves out deleted threads and hidden Side Chat sidecars; Work leaves
out threads being deleted and threads whose Project is gone or not an active
Work Project; Code lists the threads it browses by the same rule, archived
ones too: search keeps archived threads even though bootstrap no longer lists
them. Each hit carries the thread, its title, `active` or `archived` (a waiting
or interrupted Code thread reads `active`), its Project, and the turn holding
the match: `turnId` for Chat and Work, the provider turn's `operationId` for
Code. Work and Code answer one hit per turn, the prompt's match before the
reply's. What the person sent into a turn while it ran is searched with that
turn's prompt.

Work turns are searched in the rebuildable in-memory turn projection, so a turn
a rewind removed has left its thread's order and is not found. Code text lives
in the evidence store, one row per streamed burst, so the
`code-transcript-search` projection keeps each turn's prompt, with the messages
sent into the turn while it ran, and its reply's message parts up to the parts
the conversation shows, one row per burst. Every read joins the parts in order,
so a match across a burst boundary is found. A burst adds its own row and never
rewrites the reply: when the reply was kept joined in one row, the WAL written
per burst grew from about 160 KB to about 494 KB by the 256th part. It is a derived projection rebuilt from
the operation journal and the steered-message records, marks the turns a conversation rewind removed so they
are not matched, and its rows are swept by a thread purge.

## Search across modes

`GET /api/search?q=&scope=&project=` searches Chat, Work, and Code at once;
`scope` is `all` (the default), `chat`, `work`, or `code`. `project` may repeat,
up to 32 Project ids, and narrows the search to threads filed in those
Projects; absent, every Project and the threads filed in none are searched.
Any other query key, a repeated `q` or `scope`, an unknown scope, a value that
is not a Project id, more than 32 Projects, another method, or a window
identity in the query is refused, and a paired device reaches it under the
overview read grant. The
query shares the message-search bounds (at most 200 characters, trimmed, empty
answers no hits), and an answer holds at most 50 hits with `truncated`.

Each mode names the threads it lists for the caller, by the same rules as its
message search above; only those are searched, before the cap. The Project
narrowing applies to those listed threads, also before the cap, so a thread
outside the Projects never takes a place one inside them could hold, and a
Project the caller lists no thread in answers as one that does not exist. A mode that
cannot list (not running, or not ready) is named in `unavailable` and the
others are still searched. Each hit carries its mode, the thread, its title,
`active` or `archived`, its Project when it has one, when the thread last
changed, the field that matched (`title`, `prompt`, `reply`, `tool`, or
`canvas`), the turn that holds it (a Chat or Work `turnId`, or a Code
`operationId`; none for a title or a Canvas, which names its `canvasId`), and a
snippet of at most 160 characters with every term marked. A snippet from a
streamed reply runs on into the pieces that followed it, so it never ends
where the stream happened to pause.

Every word of the query must appear, in any order and ignoring case; text in
double quotes is one phrase that must appear as written, and at most eight
terms count. A turn matches when each term appears somewhere in it (its prompt,
any piece of its reply, or its tool text) and is shown once, by the text that
holds the most terms, a prompt before a reply before tool text on a tie. A
Canvas matches as a whole. Title matches come first, then message and Canvas
matches, then tool matches, each newest
thread first and newest turn first within a thread.

`GET /api/search?q=&thread=<mode>:<id>` searches one thread, for the transcript's
Find. It takes no `scope` or `project`, and a thread the caller does not list
(or that does not exist) answers 404 `invalid`, so the answer never confirms a
thread that is not theirs. It answers the same hits, one per turn, ranked as
above, up to 500 with `truncated`, in a `ThreadFind` answer that differs from
`ThreadSearch` only in that cap and in its order: the kept hits come oldest
turn first, so Find steps through the thread. A host that predates the parameter refuses the
key with 400, which a client reads as "unavailable". Code reply text past the
256 parts the conversation keeps is not indexed, so a long reply may hold
words the host does not report.

The `thread-search` projection holds a trigram full-text index, so any run of
three or more characters matches without reading every row; a shorter term is
read from the matching rows. It holds each thread's title; each turn's prompt;
its reply, one row per streamed piece, each led in by the end of the piece
before it so a word split across two pieces still matches; and its tool text:
each tool step's name and summary, the files a Work turn wrote, and a Code
terminal's output, its newest 64 pieces of at most 32 KB each, a redraw
replacing what it showed. A Chat attachment's file name joins its
turn's prompt (its bytes live outside the journal and are not read), and a
purged attachment leaves it. What the person sent into a Work or Code turn
while it ran joins that turn's prompt too. A Canvas is one `canvas` document filed under the
thread its provenance names: its title and the text, titles, labels and cells
of its blocks, read by field name (never an id, URL or colour); each version
replaces the words, and a Canvas hit names its `canvasId` and `canvasTitle`
and, when available for a published visual, the turn that hosts it.
The visible words captured at publication are a separate indexed part of that
document. A revision removes that part and opens as a standalone Artifact.
The creation event records the publishing Chat turn, Work turn or Code operation.
Search returns this anchor only while its prompt remains in the same mode and
thread. A missing anchor, including an earlier visual with no recorded turn,
opens the saved Artifact directly. Who may read a Canvas is who may open that
thread, so the listing rule above covers it. A title, prompt, or Work reply keeps at most its
first 256 KB, and a turn's joined tool steps their newest 32 KB.
The projection is derived and rebuilt from the journal; Chat and Code text is
read from their content stores when an event applies. A turn an edit
superseded or a rewind removed leaves the index, a deleted Chat thread's rows
go with it, and a thread purge sweeps its rows; the index's own tables are
kept in step by triggers, so a data reset clears it through its content table.

## Local PDF pages

For [Document and its full tab](workspace.md#panes-and-content-navigation),
an unmasked local window may request `includePdfSource: true` on the first
`POST /api/preview/chunks` read of a PDF file. The host can include
`sourceBase64` and `pageObjectNumbers` on page one only. The source holds
the complete original bytes, including any embedded data. Never put those
bytes in a manifest, diagnostic, parse cache, tab reference or journal.
Mark the reply `no-store`.

Use the same confined buffer checked against the requested SHA-256 and
length, even on a parse cache hit. Recheck the window, Project, mode,
thread, posture and file binding before delivery. A refused or stale read
returns no content. A paired device, an artifact, a later batch or a
request without the opt-in keeps the existing text response only.
The object numbers identify the generation-zero pages used for extraction
in quote order. Count their encoded list, the encoded source and all
extracted page text together against the existing 4 MiB render limit.
Omit the list and source if they do not fit, extraction was truncated,
the catalog is missing or ambiguous, or the scan found redefined objects.
Draw only a single complete revision with a classic cross-reference table
and an unambiguous trailer. Keep the extracted text alone for incremental
saves, hybrid references, object streams and cross-reference streams.
A compressed update can replace a page's content without changing its
number or object identity. The 8 MiB file limit still applies.

## Hand off

Hand off is `POST /api/threads/hand-off`. The behavior rule is in
[Workspace: tool lifecycles](workspace-tool-lifecycles.md).

## Browser captures

A thread's kept Browser screenshots use three routes (local-window only today; a
paired device too once built):
`POST /api/browser/captures` (the retained list, newest first),
`POST /api/browser/captures/image` (one picture as an image data URL), and
`POST /api/browser/captures/take` (the Screenshot control). The behavior rule is
in [Browser captures](browser-captures.md).

## Terminal output

A Code thread terminal's live output is `GET /api/code/terminals/live` with
`threadId`, `checkoutId`, `terminalId`, and an optional `afterCharacters`
resume offset. It is a held stream of newline-delimited frames that never
touches the journal. The window's request coordinator passes this route through
without buffering or coalescing, so each reader receives output while the shell
is running and retains its own cancellation signal. The journal read stays `GET
/api/code/threads/:threadId/operations/:operationId/events`. The rule is in
[Architecture: security and authority](../architecture.md#security-and-authority)
under Terminal output paths.

## GitHub issues

The issue browser's catalogue reads stay on the existing `githubCatalogue`
union over `/api/github/catalogue/reads`: `kind: "issues"` includes optional
server-composed search, and `kind: "issue"` returns a bounded detail. Descriptions
and comments preserve Markdown indentation and line breaks (CRLF and CR become
LF). Other controls become spaces, as do all controls in single-line fields.
The host redacts before applying the UTF-8 limits of 8 KiB for a description
and 2 KiB each for the newest ten comments. A closed
issue's row and detail carry GitHub's closed reason when it gives a known one.
An `issues` read of closed issues may name `closedReason` (`completed` or
`not-planned`), which the host refuses with any other state
([Workspace](workspace-presentation.md#pull-requests-and-issues) owns what a person sees).

Create from an issue frames redacted issue text through
`apps/server/src/context/externalContentFraming.ts` and appends
`thread.external-content-ingested@1`. A Code thread created from an issue is
also linked to it ([Linked issues](#linked-issues)).

## Terminal sessions

`POST /api/terminal-sessions/list` (`{ projectId }`) and
`POST /api/terminal-sessions/history` (`{ threadId }`) answer a local window or
a device the host's own person paired at Full (maintainer decision, 2026-11-12)
and refuse every other device session.
The list reads `projects/<folder>` under `CLAUDE_CONFIG_DIR` (default
`~/.claude`) and the newest day folders of `sessions` under `CODEX_HOME`
(default `~/.codex`), the head and tail of each file only, and keeps a session
whose recorded working directory resolves inside the Project's canonical bound
root, or a server-verified managed worktree of that Code Project. Subfolders
retain their exact canonical provenance. A symlink outside the admitted root is
refused. The scan is bounded to 400 candidate files per provider and at most
64 additional managed scopes; it never accepts a client-supplied source path.
Codex titles come from its `session_index.jsonl` when it names the session.

A create command's `terminalSession` is refused when it comes from a restricted,
read-only, or hub-introduced device session (any principal that does not act as
the host's person) or arrives together with an issue context (one outside source per
thread), and is otherwise read by
`apps/server/src/terminalSessions/terminalSessionImports.ts`: the thread is
marked under the source label `terminal-session` in the creation's journal
unit, `thread.terminal-session-imported@1` holds the bounded history on the
`thread-terminal-session` aggregate (erased with the thread), and
`thread.terminal-session-delivered@1` records the first admitted turn that
carried it, so a restart before that turn still delivers it. New imports include
the original working directory and an explicit text-handoff continuity receipt.
A native adoption requested through this import fails before reading or
creating anything when historical account binding and exclusive session
ownership cannot be proved; its adapters report `account-binding-unavailable`.
Neither a source folder nor a currently logged-in account is substituted for
that missing evidence. Claude Code's own adoption of a session for an empty
Code thread is a separate path that has that proof
([Provider runtimes: Sessions started outside
Octant](runtime-claude.md#sessions-started-outside-octant)).

## Linear issues

A host may connect more than one Linear account (OAuth or personal API key).
Connected accounts are tracked in a host-local index
(`integrations/linear-accounts.json`, mode `0600`, written atomically) that maps
each account's deterministic `accountRef` (derived from Linear's viewer id and
workspace id) to its own vault secret id, granted scopes, and metadata; tokens
stay in the host vault and never enter the index, journal, renderer, plugin, or
logs. On first run after upgrade, an existing single-account connection
(`integrations/linear-connection.json` or legacy vault keys) is lazily indexed
with `legacyRef` pointing to that account without moving tokens or making
startup network calls. An unused legacy personal API key stored beside OAuth is
not auto-migrated; Settings offers **Add as account** to adopt it explicitly.

Each connected account runs in its own isolated plugin runtime and OAuth host
whose credential lookup answers `missing` for any other ref and whose
`authorizedFetch` attaches the bearer token only to `https://api.linear.app`
(refusing off-origin requests before resolving tokens). Failed identity lookup
or failed index persistence deletes any newly stored vault secret and refuses
Connect; a damaged index fails closed, lists no accounts, reads nothing, and
leaves vault secrets untouched.

`GET /api/integrations/linear/accounts` returns the non-secret account list
(with its own remote-access allowlist entry capped at 16 KiB, keeping
`/authentication` at 4 KiB). `IntegrationCommand`,
`IntegrationAuthenticationCommand`, `ProjectLinearTarget`, and
`LinearIssueContextRequest` accept an optional `accountRef`. Omitting
`accountRef` resolves only to `legacyRef` (or the sole account on a fresh
single-account host) and never falls back to a different account if the legacy
account was removed; reconnecting the legacy account restores its bindings.
Pagination cursors are bound to their `accountRef`, and cross-account cursors
are refused.

Browse goes through the Integration port operations `list-issues`, `get-issue`,
`get-issue-by-identifier`, and `list-issue-filters` over Linear GraphQL.
Inline tracker-key chips resolve public identifiers (`TEAM-123`) through
`get-issue-by-identifier` rather than scanning a multi-row search page. Create
from a Linear issue frames redacted issue text through the same
`externalContentFraming.ts` and appends `thread.external-content-ingested@1`
recording the account reference.

Work and Code Projects may bind a Linear team (and optional Linear project, plus
optional `accountRef` when more than one account is in play) via the host-person
`change-project-linear-target` command, journaled as
`project.linear-target-changed@1`. Single-account legacy bindings omit
`accountRef` so journals remain readable by older builds. For a Code Project
with a binding and an effective Linear integration, Code agents are offered
`octant_linear` (its reads, and the issue writes in
[agent tools](agent-tools.md)) pinned server-side to that Project's bound account,
team, and optional Linear project; a model-supplied account selector is refused.
Every call rechecks thread authority, profile allowlists, and live readiness on
the bound account, withholds issues outside the bound account or scope
identically to missing issues, redacts secret shapes before returning text, and
records `thread.external-content-ingested@1`.

Linear routine assignment sources emit one choice per ready account, bind stored
`(viewerId, workspaceId)` identity locally without probing other accounts, and
track per-account `connectionRevision` so signing out of one account never
interrupts a routine running against another.

The behavior rules for both integrations are in
[Workspace: boards and integrations](workspace.md#boards-and-integrations).

## Linked issues

Code commands `link-code-thread-issue { threadId, reference }` and
`unlink-code-thread-issue { threadId, issue }` answer `thread-issue-links`
with the thread's links or a refusal (`invalid-reference`, `not-found`,
`too-many`, `not-linked`, `linear-unavailable`). Only a person may send them; a
routine or the host's own actor is refused. Links are journaled on the
`thread-linked-issues` aggregate (aggregate id = thread id) as
`thread.issue-linked@1 { threadId, issue, source, linkedAt }` and
`thread.issue-unlinked@1 { threadId, issue }`, where `issue` is
`{ forge: "github", owner, repository, number }` or
`{ forge: "linear", identifier, issueId }`; at most ten per thread. Creating a
Code thread from an issue links it with `source: "created-from"` right after
the thread's own events. Navigation rows carry `linkedIssues`.

Tracker writes go only through the integration seams:

- Linear plugin operations `read-issue-workflow` (the issue's state and its
  team's states, `read` scope), `set-issue-state { id, stateId }` (GraphQL
  `issueUpdate`) and `comment-issue { id, body }` (`commentCreate`). New
  connections ask for `read,write`. The host records the scopes Linear granted
  at connect time and hands them to the plugin with the credential reference
  (`IntegrationCredentialRequestResult.scopes`); a token without `write`, and a
  write Linear refuses as forbidden, answers `refused` with the fixed
  remediation "Linear lets Octant read only. Reconnect Linear in Settings ›
  Integrations to allow updates." (`missing-scope`) before any call.
- GitHub `GhIssueWritePort`: `gh issue comment --body-file -` (the body on
  stdin) and `gh issue close --reason completed`, through the host's `gh`
  login, and only while Octant's GitHub integration is effective (otherwise
  `not-connected`). Each write first proves triage or push permission on the
  repository (`gh api repos/{owner}/{repo}`, its `permissions`); without it
  the write fails closed as `missing-capability`. This is a probe in the port,
  not an `issues-write` kind in the GitHub capability snapshot. Nothing
  reopens, relabels or reassigns.

An agent's write is authorized on every call as a read of the same tracker
is (the thread live and current, the integration effective, the Project's
binding), and only then decided by `decideAgentIssueUpdate`.

Every attempt, by the host or the agent, appends
`tracker.issue-write-recorded@1 { threadId, issue, action, target?, stateId?,
outcome, reason?, commentDigest?, actor }` on the `tracker-issue-writes`
aggregate. A comment's text is never journaled; `commentDigest` is its SHA-256.
A thread purge takes both aggregates with the thread.

Project settings `keepLinkedIssuesCurrent` and `agentsMayUpdateIssues` change
through `change-code-project-issue-updates`, journaled as
`project.code-issue-updates-changed@1`; the route accepts it only from the
host's own person. The write-back runs on a turn request, on a pull request
the thread's tool creates, and on a two-minute pass over the pull-request
evidence the board shows. The pass makes only a moment's first attempt; a
refused or failed moment is retried after the thread's next turn request or
created pull request. The links are folded from each thread's aggregate on
read; there is no `threadLinkedIssues` projection table.

### Admitted original input details

`GET /api/conversation-inputs` reads a private manifest for `mode`, `threadId`,
`admissionId` and `snapshotId`. The host resolves the receipt from the named Chat
attempt, Work request or Code operation after that mode's normal thread read
authorization, reads only the destination-owned purgeable snapshot, and rechecks
the same admission after the file read. Callers supply no path, bytes, digest or
free-standing store reference. Responses are uncached, schema-checked available
manifests or explicit unavailable results. Paired screens use the existing
project-overview read action; no mutation is forwarded.

## Navigator saved following and briefings

Loopback, window-capability authenticated and window-authorized routes manage
Navigator's durable explicit **Saved** selections separately from window-local
**Recent** (`GET /api/navigator-assistant/followed` and
`POST /api/navigator-assistant/followed/clear`):

- `GET /api/navigator-assistant/saved-following` — rechecks live access for
  every saved selection, returns verified states, coordinator progress lines,
  deduplicated pending-decision counts, and any cached briefing already
  scrubbed in place against current access. Never starts a provider turn or
  generates a briefing.
- `GET /api/navigator-assistant/saved-following/candidates` — lists currently
  accessible eligible ordinary threads, workers, named coordinators, and
  permanent Project conversations (including untouched permanent conversations
  without a bound thread yet) for Navigator's **Browse** picker.
- `POST /api/navigator-assistant/saved-following/save` — verifies eligibility
  and live access for `{ target }`, canonicalizes bound permanent Project
  conversation threads to their stable `project-conversation` identity, and
  appends `navigator-assistant.selection-saved@1`.
- `POST /api/navigator-assistant/saved-following/remove` — removes
  `{ selectionId }` (permitted on accessible, stale, and revoked/unavailable
  entries alike) without modifying underlying work or requesting another
  report, and scrubs it from any cached briefing immediately.
- `POST /api/navigator-assistant/saved-following/clear` — clears all explicit
  saved selections and discards any cached briefing without affecting
  window-local **Recent** activity.
- `POST /api/navigator-assistant/saved-following/briefing` — explicit
  **Report back** action that synthesizes a structured, host-verified briefing
  (deduplicated decisions pointing to original requests, blockers, verified
  changes and next-step owners, and honest stale/unavailable counts) with zero
  provider or model calls.
- `POST /api/navigator-assistant/saved-following/briefing/dismiss` — discards
  the cached briefing without changing saved selections.
