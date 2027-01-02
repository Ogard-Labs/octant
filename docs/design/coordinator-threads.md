# Coordinator threads

This topic specification owns coordinator threads: long-lived checkout threads whose
agent splits a Project's work into worker threads, starts them, talks to them,
and brings their questions back to the person, so the person can talk to one
thread per line of work instead of tracking many. It covers what makes a
coordinator different from an ordinary thread, the `start` operation and the
setting that restricts it, how a coordinator and its workers reach each other,
and its bounds. Architecture owns the boundaries it extends:
[thread bindings and authority](../architecture.md#one-thread-and-its-bindings)
(the Project planner, `octant_threads`, agent-to-agent messaging and its wake),
[outside-content marks](thread-data.md#untrusted-content-taint), and
[security and authority](../architecture.md#security-and-authority). The
sidebar and board presentation is in
[Workspace: Coordinators](workspace.md#coordinators).

**Status: approved design 2026-11-10 (maintainer request); built.** The host
side, the workspace surfaces recorded in
[Workspace: Coordinators](workspace.md#coordinators), the planner carry-over,
the proposal card in the coordinator thread, workers' requests in a card above
the coordinator's composer and as rows in its thread view, the coordinator named on
Needs you rows, the owner
device's routes and screens for the wake switches, the proposal review
prefilled from the request, the proposal card on paired clients (approve as
asked or decline from a device the person paired, read-only elsewhere), and
counts that survive a restart are built. None of it has run against a real
provider or on the desktop app; whether each runtime's own tools honour
Strict's read-only gate is a maintainer live check.

## Decided

- A coordinator's workers are not in the thread list or on the Board unless the person turns on **Show workers**, which is a view preference with no authority (2026-11-15).
- What a worker asks is also seen, and can be answered, in the coordinator's own conversation (2026-11-14).

## Project-owned conversation

Each active checkout Project has one lasting conversation. The host binds the
Project to its own coordinator on first open, at expected version zero, in the
same journal transaction as thread creation. Concurrent opens and restarts
resolve the committed binding. Opening and reading start no provider turn.
Existing named coordinators and planner designations keep their threads and
proposals. The Project conversation consumes no named coordinator slot. It is
the Project's one dedicated coordinator and offers no **New coordinator** of its
own (maintainer decision, 2026-12-27). A named one starts from the sidebar, the
palette or its shortcut.

Questions are answered inline. Distinct executable assignments use separate
workers, and revisions go to the original worker. Each confirmed assignment
links to the worker. Propose for approval uses the ordinary coordinator cards,
with one-click **Approve all** and **Decline all** batch actions when two or
more proposals wait. Once the last card is answered the message field takes the
focus and the result is said aloud ("3 workers started"); the word about an
earlier decision never stands above a proposal that came after it. A replayed start resolves its original assignment. The
Project coordinator carries a read-only, untainted Project-wide summary of
other active coordinators' workers and active standalone threads (references,
states, and cached PR/check or changed-file counts, never titles) and cannot
direct a different coordinator’s worker.

The Project conversation has no delivery or Done action, while still allowing
host-checked **Done when** watches on pull requests and worker threads. Its
backing checkout thread carries checkout and delivery defaults for the workers it
starts. The Project owns its lifecycle: archive, settle, snooze, rename, move and
Done are refused. Pinning it in Activity is allowed and is separate from the
icon rail, and its working folder can change inside the Project like any
thread's. Workers assigned from a detached
Project checkout start at the commit recorded when the conversation opened.
Folder Projects support the same lasting Project conversation binding
(`work-project-conversation` / `folder.project-conversation-bound@1`, opened via
`open-work-project-conversation`) without consuming a Project's manual folder
coordinator designation. Settled worker turns supply reports linked to the
worker, including blockers and decisions. A completed turn uses its recorded
finished summary when available. A long reply without a finished summary shows
its opening and conclusion, with the full exchange in the linked worker. Reports derive from journaled turns,
so recovery preserves their identity without another provider call. The reader
opens on the newest report page and can read earlier pages in descending
journal order. A newer report opens the newest page and advances the unread
sequence. When a rewind removes reports, the reader refreshes the pages the
person already opened and keeps the surviving results visible. Activity
updates the roster. Reading a report spends unread, and the worker retains each
unanswered request until the person answers it.

## What a coordinator is

- **A role on a checkout thread.** A person makes a coordinator either with the
  **Coordinator** option on New thread
  ([Start screen](start-screen.md#the-coordinator-option)), which **New
  coordinator** in the palette, on its key and in a checkout Project's sidebar menu
  opens turned on, and which creates a thread that is one from the start, or with **Make coordinator** in an existing
  thread's header or row menu. **Stop coordinating** in the same menus makes it
  an ordinary thread again. Only a person does any of this, from a local window
  on the host or a device the host's own person paired (maintainer decision, 2026-11-12); an agent, a routine, or a peer cannot. The role
  is a field on the thread's own record: each change is journaled as
  `thread.updated@1` under the thread's expected version (commands
  `set-code-thread-coordinator`, `set-code-thread-coordinator-bounds`,
  `set-code-thread-coordinator-done-when`,
  `set-code-thread-coordinator-scope`,
  `set-code-thread-coordinator-choices`, `set-code-thread-message-wake`, and
  `set-code-thread-coordinator-wake`), a stale version is refused, and the checkout commands route refuses all of them from anything but a local window or a device
  the host's own person paired. A new thread's creation command may not carry
  the role, lineage, switches, bounds, done-when condition, workers' level, or
  [the coordinator's own choices](#a-coordinators-own-choices).
- **Several per Project.** A checkout Project may have as many coordinators at
  once as Settings › Orchestration › Coordinators per Project allows
  (default 4, 1 to 32), for separate lines of work (one for the backlog, one for a
  dependency audit). Each coordinator has its own workers. The host reads the
  setting when a person makes a coordinator or designates a planner; lowering
  it stops none that exist (maintainer decision, 2026-11-16; built, under
  [Octant's own limits become settings](approvals.md#approval-policies)).
- **It replaces the planner role.** The Project's designated planner reads as a
  coordinator whose starts always need approval, derived from the designation
  with no journal change: it takes the roster and, under Strict, the read-only
  gate, its
  `start` always proposes whatever the start setting, its pending proposals
  stay pending, and it counts toward that number. Designating a worker or a
  coordinator past the number is refused (`thread-is-worker`,
  `coordinator-limit-reached`). Its role follows the designation, so **Make
  coordinator** and **Stop coordinating** are not offered on it; removing the
  designation ends it. Designation does not turn on its **Wake when a message
  arrives** switch. The planner's `board` read and board offers keep working;
  since the board leaves coordinators out, that read no longer lists the
  planner's own card.
- **Checkout and folder threads.** Both checkout Projects and folder Projects support coordinator
  threads while preserving strict mode and Project boundaries
  ([Architecture: thread bindings](../architecture.md#one-thread-and-its-bindings)). A checkout
  Project allows multiple coordinators (up to Settings › Orchestration ›
  Coordinators per Project) with worktree/checkout and model-role options.
  A folder Project allows one designated coordinator thread at a time (person-designated
  or cleared on the Project overview). Local folder workers stay inside that
  Project's confined folders. [Linked workers](#workers-on-linked-computers)
  stay in their destination folder Project. Both keep their folder thread kind
  and gain no worktree or pull-request authority. Below Full access,
  starting a local folder worker creates a proposal with an idempotent creation
  identity. A person must approve it before work starts. At Full access the
  coordinator follows the same
  server-enforced start setting (`start-without-asking` vs
  `propose-for-approval`), access ceiling, open-worker and hourly bounds,
  outside-content taint cap, Strict read-only coordinator turn gate, roster
  context, state notices, and worker wake policy (`Wake for coordinator`) as
  checkout threads.

Rationale: a role on an existing thread, rather than a fourth thread kind, keeps
the mode's authority and the thread's posture exactly as they were, which
architecture requires of every thread, and lets a person promote the thread
where the planning conversation already happened. The planner was the same idea
limited to proposals; keeping two roles that differ only in whether a person
approves each start would split one feature into two.

## How a coordinator differs from an ordinary thread

An ordinary thread does one task and finishes. A coordinator stays open for as
long as its line of work lasts, and its job is to direct workers rather than to
make changes itself.

- **It directs; its workers do the work.** Outside Strict a coordinator's
  own turn runs at its thread's level, like any thread's (maintainer
  decision, 2026-11-25, replacing the 2026-11-16 rule that lifted the
  read-only gate only at Full access; built, under
  [Octant adds no restrictions of its own unless Strict is on](approvals.md#approval-policies)).
  Rationale: the gate was a limit Octant added, and a coordinator that could
  not write handed every small edit to a worker. Under the thread's Strict,
  read as each turn starts, it reads and its workers write: its own file,
  shell, and Git actions go through the same read-only gate Plan access
  applies, at every level, Full access included (built). Only then does its
  roster call the turn read-only (built). Reading the
  checkout, GitHub reads, Canvas, `ask-user`, Project memory, and the
  coordinator operations below stay offered there, and child runs it
  delegates take the same read-only gate. At every level its guardrail level
  is the ceiling for the workers it starts. It opens no pull request of its
  own (`octant_pull_request` is not offered).
- **Coordinator lifetime.** A coordinator stays off the Board and out of automatic settlement. A person stops it with
  **Stop coordinating**, or puts it away or archives it like any thread.
- **Its context is built for a long life.** Every coordinator turn carries a
  host-written roster of its workers. Each local row names the worker's
  reference, state, outcome facts and update time. Only workers of this
  coordinator in its Project or [its scope](#projects-and-folders) qualify. The host shows at most 32 rows with
  the most recently changed first and states when it truncates the list.
  The roster names no titles, since a title is text an
  agent wrote, so it does not mark the coordinator. The host writes it again at
  every turn, so compaction never loses it. What the coordinator learns belongs
  in Project memory, as for any thread. It also carries the person's
  Orchestration text, which no ordinary thread gets; the text guides when and
  how it starts workers and grants nothing
  ([Octant instructions](octant-instructions.md)). Where a change in a worker
  this turn starts would wake it, the roster also tells it to end its turn once
  only waiting for workers is left, so the person can talk to it meanwhile. It
  would when the coordinator is not at Plan, its wake switch is on, and neither
  the rounds nor the hourly count stops the next wake. That is advice: `wait`
  stays offered. The roster explains other computers only while one is linked or
  holds a worker of its.
- **Its workers live inside it.** How the sidebar lists a coordinator is in
  [Workspace: Coordinators](workspace.md#coordinators). By default its workers
  are not listed in the sidebar or
  on the board, and a person reaches them from the coordinator's Workers panel,
  its transcript, and Needs you. The **Show workers**
  setting lists them in the sidebar, on the board, or both. A worker is
  still an ordinary checkout thread on its own worktree, with its own branch and
  review, and a person can open it from the panel and stop, settle, or archive
  it as any other thread. On local host-started turns of a
  coordinator or worker thread (worker starts, coordinator/worker wakes, child
  and side-task deliveries, plan/worktree/restart continuations, and
  usage-limit resumes — never scheduled or webhook routine runs, peer-member
  thread actions or automated PR review/auto-merge wakes), the
  thread may open `octant_request_secret` cards (answered from any local window
  for that Project, Needs you, the coordinator's Worker requests stack, or a
  person-paired Full device) and use signed-in `octant_browser` (`sign-in`,
  `type-secret`, and stored profiles; page scripts, saved-flow custody, and
  recorded sessions stay refused on host-scope turns).

Rationale: a thread that may start other threads without asking, whose context
keeps growing and keeps reading what its workers wrote, is the worst place to
also hold write authority over the checkout. Keeping its own actions read-only
means every change happens in a worker that has its own worktree, branch and
review, which the person already knows how to check and settle.

## Projects and folders

A named coordinator on a checkout thread has one home Project and may span other active checkout Projects on the same computer. Its home Project is where its thread lives and is
never listed in the scope. A coordinator with no scope recorded works in its
home Project alone.

- **The record.** One field on the coordinator's own thread record,
  `coordinatorScope`, holds up to 16 other Projects, up to 32 chosen folders and
  the last 32 Projects a person removed. Each added Project and folder carries an entry id
  that is new every time it is added. A new thread's creation command may not carry the
  field, and an older client drops it when it reads the thread.
- **Who changes it.** Only the host's person changes the scope, from a local
  window or a device they paired at Full. An agent, a routine or a peer cannot.
  The hard line is that only the person chooses where a coordinator's work
  reaches, so this holds with Strict off. Whoever sends a change adds only what
  they may see. A Project or folder they may not see is refused in the words used
  for one that does not exist, and a refusal names no such Project and no model
  of a worker there.
- **Saving it.** `set-code-thread-coordinator-scope` names the whole scope and
  replaces the stored one under the thread's expected version. The host writes
  the entry ids, the dates and the list of removed Projects. A Project can be
  added while it is an active checkout Project on this computer and lets agents in
  other Projects in, a folder while it is approved in its Project. Every
  Project in the new scope must allow the models of the coordinator and of its
  open workers, home workers included. No Project is added while a worker is
  being started. Only what is added is checked, so a Project that closed later
  never keeps the person from taking another one out.
- **What a change reaches.** `preview-code-thread-coordinator-change` lists the
  work a scope change or **Stop coordinating** reaches and changes nothing. The
  list includes a start whose worker the host is making at that moment. Such a
  start makes no worker once the change is saved, except one of a coordinator in
  one Project. That worker is still made, so the list names it among the workers
  that go on. Each piece of work is listed once. A
  save that reaches any work carries the digest of that list, and the host
  refuses it when the list is different by then. Stop checks the digest a client
  sends and works without one. A Project closed to reading keeps its workers'
  titles out of the list.
- **Taking a place out.** Removing a Project stops new starts there. Its running
  workers go on and still belong to the coordinator, which may send them
  revisions until they finish. Once a worker there is Done or archived, the
  coordinator can no longer read, send to, reopen, stop or arrange it. The
  roster still names it while that Project's provider rule admits the
  coordinator's model. Work a person approved that has not started goes
  back to its proposal, on hold, and so do proposals waiting for them. A start
  the coordinator queued on its own is cancelled with a reason. The thread, the
  queue and the proposals are saved in one step. Taking out a folder does the
  same to work bound for it. Adding the place back approves nothing again: the
  person resumes each proposal and approves it anew. That covers a proposal
  whose approval was still reading the Project's checkout. The closed queue entry
  stays closed, so the work starts once.
- **What it grants.** Scope says where the coordinator may send work. It grants
  no access.
- **Which turns hold it.** A turn holds the scope by where it came from, never by
  the id it runs under. A person who starts a turn at a local window, or from a
  device paired at Full, gives it that person's standing. A turn the host starts
  copies the origin of what caused it. An origin is only copied and never raised,
  so a chain that began without the scope stays without it. The host records the
  origin with the turn's start and checks a device's standing at each use, so a
  device that loses Full access takes the scope from what it started.
  - A wake for a message copies the origin of the turn that sent it, when that
    thread is the coordinator or its own worker. Any other thread's message, turn
    or queued message gives none.
  - A wake for a worker's change of state or its request copies the origin of the
    worker's turn behind it. When a person settles the worker, the wake has that
    person's standing. When an agent settles it, the wake has the origin of that
    agent's turn.
  - A worker's first message copies the origin of the turn that started or queued
    it. Work a person approved has the standing of the person who approved it. An
    automatic review and a move to a fallback model copy the origin of the turn
    they follow.
  - A wake for a playbook run copies the least of the turns that started and drove
    the run and the helpers that answered it. A wake for an unmet Done when item
    has the standing of the person who set the condition.
  - An approved plan is carried out with the standing of the person who approved
    it. A helper's result or question copies the origin of the turn that started
    the helper, or of a later turn that sent it words when that turn holds less. A
    follow-up after a move to a worktree copies the origin of the turn that asked
    for it.
  - A turn the host runs again keeps the origin of the one it stands in for, which
    covers a usage limit that resets, a restart and a queue let go after one.
  - A person who presses Resume on a held queue raises no message in it. One
    press covers words the person did not write, so each message holds the least
    of its own origin and that person's.
  - A person who edits a queued message, or steers, retries or resumes a helper, can only
    lower the origin it had. The words are then from both, so it holds the least
    of the two.
  - A worker a person moves to a fallback model starts again with the standing
    of the person who approved the move.
- **Joining a running turn.** Words that join a running turn act with all the turn
  has. That covers a queued message, a helper's result, its question and a note to
  a thread on the built-in harness. A turn keeps its origin only while every word
  in it has one that stood when it joined. So a person can steer from a phone with
  Full access what they started at a window.
  - In a coordinator with a scope and in the threads it directs, words with no
    origin, or from a device that no longer has Full access, wait and get a turn of
    their own.
  - With no scope yet, such words join at once, and the turn loses its origin for
    good. If an agent wrote into the turn that is running when you add a Project,
    the coordinator can use that Project from its next turn.
  - The host writes the loss before it hands over the words. If it cannot write it,
    the words wait. A restart keeps the loss, and whatever copies the turn's origin
    copies what is left of it.
  - A note can outlast the turn it was written in. A coordinator and the threads it
    directs therefore refuse an agent's note and ask for a message instead.

  Without this rule any thread could take the scope from a coordinator in the
  middle of its work. The hard line is that only the person chooses where a
  coordinator's work reaches, so this holds with Strict off. In other threads no
  act depends on the origin, and steering works as before.

- **When a device loses Full access.** The host asks whether the origin still
  stands before it makes anything in another Project or in an extra folder of
  the scope, also one at home, and again after the worktree is made. A start the coordinator queued on its own is cancelled with
  the reason. Work a person approved from that device goes back on hold with the
  reason, for the person to decide again. No automatic review starts in another
  Project after a change whose origin no longer stands.
- **Which turns never hold it.** Work with no recorded origin holds no scope. That
  covers a turn from a device below Full, from a revoked or unproved device, from
  an outside agent on a grant or from another computer's agent. It covers a
  routine's run whoever presses Run now, since an agent can write a routine. It
  covers the report of a side task that is a thread of its own, which names no
  turn that started it, and a Done when condition or a playbook run recorded
  before the host kept origins.
- **What the origin does not stop.** Anyone who may write in the coordinator's
  thread can leave text there, and a later turn that holds the scope reads it. A
  device paired below Full that reaches the coordinator's home Project can do
  that, and it can read the reports the coordinator already holds. The origin
  stops a chain that no person with that standing began. It does not clean the
  thread's history.
- **What a turn without it gets.** Through the scope such a turn reads, messages
  and starts nothing in another Project, and a worker's request made in one goes
  to the person. The mailbox itself refuses its message between two Projects,
  and it refuses every message whose reference names another Project than the
  recipient's own. The roster names no worker, queued start, news or Done when
  item of another Project to it, gives no count of them and leaves them out of
  its track record of models. A change it could not be told of wakes nobody. News
  it was not told waits for the next turn that holds the scope. A worker of
  another Project that it names in `after`, `retries` or `reviews` is answered
  exactly like an id that does not exist. The hard line for these rules is
  that only the person chooses where a coordinator's work reaches, so they hold
  with Strict off.
- **Who reads the name of a refusing Project.** When a Project in the assignment
  refuses a model, a person at a window that may see that Project reads its name.
  An agent, or a turn without the scope, reads only that a Project this
  coordinator works in does not allow the model. The draft of a commit or pull
  request follows the same model rule as a turn.
- **Which workers belong to it.** A worker the coordinator started belongs to it
  in the home Project, in a Project in scope, and in a Project removed while the
  worker was there. A worker a person moved to any other Project does not, and the
  ordinary rule between Projects decides what the two may do. A coordinator with
  a scope cannot name that worker in `reviews` or `retries`, because the scope
  says which Projects its work draws on. A coordinator in one Project still may.
  The hard line is that nothing leaves unless the person sent it or chose where
  it goes, so this holds with Strict off.
- **A closed Project.** Another Project is closed to the coordinator while it is
  archived, while its person keeps agents in other Projects out, and while the
  provider rule of any Project in the assignment refuses the model of the
  coordinator or of the worker there. The hard line is that nothing leaves
  unless the person sent it or chose where it goes, so this holds with Strict
  off. A closed Project shows no worker facts to the coordinator. The roster
  says only how many workers it cannot show, no change there wakes it, and what
  changed meanwhile is told in the first turn after the Project opens. The
  workers go on. The home Project is never closed to its own coordinator.
- **Who reads its workers.** The host's person may read facts about the
  coordinator's own workers and queued starts in any active Project on this
  computer from the coordinator's window, also where that window does not show
  the Project. A device that already reaches those Projects reads them too. The
  recorded scope is what widens the read, and it covers nothing else in the
  Project. It is a read only. Answering a worker's request or approving a
  replacement model for it still needs a window that shows its Project, so the person
  is offered to open the worker there. An agent turn gains nothing. Archiving the Project
  hides the worker's details and its graph at the next read.
- **What it does with them.** Between two threads in different Projects the host
  asks for the wider view and a window that shows the other Project. For a
  coordinator and its own workers, the scope the person recorded stands in for
  both. The coordinator may read, wait on, send to, stop and arrange its own
  worker there, and the work runs under the host. The worker may message its
  coordinator and nothing more. Every other thread in that Project keeps the
  ordinary rule ([Agent-to-agent messaging](thread-messaging.md#agent-to-agent-messaging-and-sibling-reads)).
  The host checks the pair as a message is sent and again as it is delivered,
  so an instruction that waited while the Project closed is held in the worker's
  queue and never goes out by itself. A message, an attached file, an answer or
  an edit of a queued message that a person is asked about first is checked
  again after they answer. The coordinator cannot fork a worker there or merge a
  fork back, because a new thread in that Project comes only through `start`.
  The hard line is that only the person chooses where a coordinator's work
  reaches, so this holds with Strict off.
- **One set of models.** In an assignment that spans Projects, the provider rule
  of every Project in it must admit the coordinator's model and the worker's,
  home workers included, before the coordinator may send that worker anything.
  The hard line is that nothing leaves unless the person sent it or chose where
  it goes, and what one worker learns can reach another through their
  coordinator. It holds with Strict off. The host reads the rule as a worker is
  started, at home too, and again as its thread is recorded. Every turn of the
  coordinator and of its workers passes the same rule before it starts, because
  a thread's history goes to its new model with the next turn. That holds
  whoever chose the model, and for the model a helper runs on. One host check
  joins this rule with the provider rule of the thread's own Project, and every
  path that sends a thread's text to a model asks it. Those are compaction, the
  title, image descriptions, repository lessons, the person's memory, the guess
  at the next message, the review of a decision, a hand-off document, the summary
  of a thread that moves to another computer, the reviewer and the guide of a
  thread's pull request, the advisor, Octant Shield's Judge and the model a
  harness turn falls back to. A path that is refused does
  what it does when the thread's own Project refuses the model. It sends nothing
  and the thread goes on. A thread whose own model is refused can neither take a
  turn nor compact until its model changes. Shield then leaves the
  decision to the person and says why. The advisor, Shield and the fallback of a
  harness turn use models chosen for the host, so the thread's own Project's rule
  does not hold there. A change to a
  model that one of these Projects refuses is refused at once and names that
  Project. Where roles are
  chosen, a model that any of these Projects refuses is said to be not allowed. A coordinator in one
  Project keeps that Project's rule alone. The shared rule ends with the
  assignment. That is after **Stop coordinating**, once a person moves a worker
  to a Project outside the scope, once a person hands a directed thread back,
  and once the workers of a Project taken out of the scope are done. A thread
  still holds what it read from the other
  Projects, and only its own Project's rule decides which models see it.
- **Where new work may go.** `start` takes a Project and a folder only from the
  scope. The roster lists them, and names no closed Project. Work goes there
  unasked only while the home Project and the destination both start workers
  without asking. Both Projects' spend ceilings must have room. The worker
  follows the destination's model roles, review flow switch, highest level and
  Strict, and never starts above the coordinator's level. Its base branch and
  remote come from the destination's own checkout, and the host refuses either
  one from the caller. A review, and a branch taken from another worker, stay in
  that worker's Project, also when the call names a queued start or a proposal.
- **Proposals elsewhere.** A proposal belongs to the Project its work goes to and
  shows that Project's base branch and the chosen folder. The host's person may
  approve, queue, edit, hold and resume a coordinator's own proposal, or choose
  **Use Builder instead**, from a local window, or a device paired at Full, that
  reaches the coordinator's home Project while the proposal's destination stands
  in the scope. They may decline it from there whatever the destination, also
  after **Stop coordinating**, because declining starts nothing. When the person approves, the host then
  sends the worker its first message, and the answer says whether it was sent.
  It says not sent only when no turn began. A worker the host made and could not
  start, or whose first message the host never got to before it stopped, shows
  as blocked with the reason until a turn begins. The host never sends that
  message later on its own, so the person decides. A coordinator with a scope
  gets the same for its home workers when the host stopped before it recorded
  the approval. A window that shows the destination sends that message itself,
  and a host that stops between the confirmation and that message leaves no
  notice, as in one Project. An agent turn, a restricted device and a
  grant gain nothing from this. Any other window needs to show the destination
  Project. The host asks again whether the work may go there. It then takes
  the remote from the Project and starts from the base branch the proposal showed,
  also when that Project's checkout has moved to another branch since. When that
  branch is gone, nothing is made and the reason says so. The host names the
  worker's branch by that Project's own prefix past the names taken there, and takes
  a folder only from the proposal. When it could not read those names and Git
  refuses the branch, the work goes back to the person with that reason. It ignores what the approving client sent for any of them. The
  worker always gets a worktree of its own there. At home the person may choose
  another folder in the review, and one outside the scope is refused. An
  approval the host refuses leaves the proposal undecided.
  Whoever reads the coordinator's Project sees the undecided and queued
  proposals its coordinators made for other Projects there too, also after Stop,
  Done or archive, because they count toward the limit and can be declined there.
- **An approval that makes no worker.** When the creation of an approved worker
  fails and no thread is on record, the proposal goes back to the person with the
  reason. It never stays as being created. The host does the same as it starts
  for every approval it was making when it stopped, whatever became of the
  coordinator since. The proposal is on hold when the
  coordinator was stopped, marked Done or archived meanwhile, or the place was
  taken out, also when the person undid that since. The host reads that from what is
  on record, so a restart changes nothing. When it could not read or settle one of
  them, it tries again on its next look. Such a repair is recorded as the host's own
  act, whoever happens to read the list. An approval that ended before the
  host began to make anything is recorded as failed too. This holds for every
  coordinator's proposal. A planner's
  proposal still waits for a person to look.
- **Deciding again after a refusal.** The host says with a refused approval when
  it is sure that no worker exists and none is on its way, such as at the worker
  limit, for an unfinished prerequisite or after the proposal changed. The window
  may then decide again at once. It keeps the approval as unresolved in every other
  case, such as a lost answer, an approval already under way, or a thread
  the host did not confirm, so nobody starts the same work twice. A request the host
  turns away as invalid or not allowed wrote nothing, so it unlocks the window as well.
- **What a person is told before they approve.** The proposal names the Project
  the work goes to, its folder and its base branch, in the coordinator's thread
  and in the Project overview. The window prepares nothing in another Project, so
  **Review and approve** shows what the coordinator asked for there and offers no
  other checkout. The approval closes when the proposal changes under it. Whenever
  it cannot be approved, the proposal says why, in the review too. A proposal on hold
  gives its reason and offers **Resume**. Holding one that is on hold changes
  nothing and keeps the reason it had. One left by a thread that no longer
  coordinates, or whose place was taken out, can only be declined, and says so.
  The reason is for a reader who may see both the coordinator's Project and the
  one the work goes to. Any other reader hears only that it can't be approved now.
  A refusal is saved without the name of the Project whose provider rule it came
  from, and only a reader who may see that Project is told the name.
  After **Stop coordinating** the thread keeps the proposals it left, without a
  Delegation preview. The Project overview lists them also when that thread is Done
  or archived.
- **Which window sends the first message.** The answer to an approval says when
  the host sent it. A window that reads that it was sent sends nothing. Any other
  answer to a confirmed approval leaves the message to that window, which sends it
  once. When it cannot, it says so and offers to open the worker.
- **What the request carries.** The host says on each undecided proposal whether it
  places the work. For work in another Project the request names the worker's id, that
  Project, the title, the model with its options and the level, and nothing about a
  checkout, a branch, a remote or a folder. The host drops those when a client names
  them, and refuses a request without them for work at home, where the person
  reviews them. The model shown before an approval is the one the request names.
- **Work that waits.** A start may name `after` workers in any of its
  coordinator's Projects. A worker in a closed Project reads as unfinished, so
  nothing starts on what happened there until the Project opens. That holds when
  a person approves the start directly too. A queued start
  whose own Project is closed waits, says why and goes out once it opens. Each
  queued start keeps the entry id its Project or folder had in the scope. When that entry
  is gone, a start the coordinator queued on its own ends with a reason, and a
  start a person approved is held for them. Work queued behind held work waits
  for that proposal, and starts once the person approves it again and it
  settles. Marking the coordinator Done or archiving it puts approved work that
  has not started on hold too. Only a person's act drops work a person approved.
- **A last look.** The host checks the destination again just before it makes the
  worktree, and again in the step that records the worker. If the person removed
  the Project or folder, removed and added it again, closed it or stopped the coordinator
  meanwhile, the host takes the worktree back and records no worker. Work a
  person approved goes back to its proposal, on hold when they stopped the
  coordinator, marked it Done, archived it or took the place out. The look is the
  same for a worker that starts in a checkout the Project already has. This look is for a
  coordinator with a scope, at home too. A coordinator in one Project that is
  stopped while a start is under way still gets that worker. A
  destination that fails is never swapped for another. The hard line is that
  nothing leaves unless the person sent it or chose where it goes, so this holds
  with Strict off.
- **Stopping it.** **Stop coordinating** clears the role, the scope, the queue,
  the wakes the host still owed and the Done when condition in one step.
  Approved work that had not started goes back to its proposal, on hold.
  Workers go on, and **Wake when a message arrives** stays as it is. Making the
  thread a coordinator again brings none of it back.
- **After Stop coordinating.** What ends is the coordinator's own allowance: its
  messages to and from workers in other Projects through the mailbox, and its
  work there under the host. The ordinary rule for two threads in different
  Projects then decides what a former worker and its former coordinator may do,
  as it does once the coordinator is Done or archived. A request the worker left
  open goes to the person.
- **Folders.** An extra folder approved in the home Project or in a Project in
  scope can be chosen as a place where workers may begin. The worker still gets
  its own worktree. The folder is its working folder and is shared, as it is for
  every thread ([Workspace: Projects with several folders](workspace.md#projects-with-several-folders)). A chosen folder that
  is no longer approved refuses the start and is never swapped for another.
  Extra folders in the home Project keep the coordinator in one Project.

A Project conversation stays with its own Project, and so does a coordinator on a folder thread.

## Directing an existing thread

A person may put an ordinary checkout thread under one coordinator in the same
Project and take it back. The coordinator is a named one or the Project
conversation. Direction is separate from who started the thread. The starter is
history and never changes.

- **The record.** `coordinatorDirection` on the directed thread's own record
  names the coordinator, the moment it began, an id that is new every time and
  whether the person let the two wake each other. It changes nothing else: the
  thread keeps its transcript, checkout, model, access level, review choices and
  open questions. A new thread's creation command may not carry the field.
- **Who chooses.** Only a person coordinates a thread or hands it back, at a
  window on this computer or on a device they paired at Full. An agent, a
  routine and the host's own scope are refused. The hard line is that only the
  person says who directs a thread, so this holds with Strict off.
- **Which threads.** A thread has at most one director. A coordinator, a
  planner, a Project conversation and a worker cannot be directed. A worker
  whose coordinator stopped is still a worker. Neither can a thread that is
  archived, marked Done or in another Project. While it is directed, a thread
  cannot become a coordinator or survey the board. The hard line is that no
  thread has two directors and no two threads direct each other, so this holds
  with Strict off. A thread in another Project is refused because direction
  opens no path between Projects. The hard line there is that nothing leaves
  unless the person sent it or chose where it goes. A planner is refused because
  it answers to the person alone and its proposals wait for them. The hard line
  there is that only the person decides what it may start.
- **The provider rule.** What the thread says reaches the coordinator's model,
  and what the coordinator sends reaches the thread's. For a coordinator that
  spans Projects, every Project in its scope must allow the thread's model, as
  for its workers. A Project joins the scope only when it allows the models of
  the directed threads too, archived ones and ones marked Done included. The rule
  ends for a directed thread when its direction does.
- **Review and save.** A review takes at most 50 threads. It lists each thread as
  eligible or says why it is not, and it changes nothing. A save names the
  version of each thread and of the coordinator that the person saw. The host
  reads all of them again in the same step as the write, refuses a changed
  version, and takes all or none. A refusal names the threads it was for, and the
  review marks them. The review stays open until the host answers, and when the
  last coordinator goes meanwhile it says so.
- **How a person chooses it.** **Coordinate…** takes one thread or several, and
  so does dropping a thread on a coordinator, one at a time. Each opens the same
  review and grants nothing by itself. A drop never saves. Before the person
  confirms, the review names the coordinator, the threads that will be coordinated
  and the ones that stay as they are with the reason, and says what follows. It
  offers **Wake automatically**, off each time it opens
  ([Workspace: Coordinators](workspace.md#coordinators)).
- **Waking.** Direction never wakes either side unless the person chose **Wake
  automatically**. The one choice covers both ways, and it can be granted only
  while the coordinator's **Wake when a message arrives** is on. The hard line is
  that no turn starts by itself without the person's consent, so this holds with
  Strict off.
- **What the coordinator learns.** Its roster lists the thread with its state,
  outcome, open requests and pull request, marked as one the person put there
  with work under way. These are the host's own facts. No turn starts to collect
  them and no task is given twice. What the thread did before the direction
  began is no news. **Done when** reads its pull request as it reads a worker's.
- **What counts from before.** A turn that began before the direction lends its
  origin to nothing: not to a wake, a message or a request. When it ends it
  wakes the coordinator only if the person started that turn. A turn that
  another coordinator, a thread or the host started is told in the roster alone.
  The hard line is that no coordinator acts with a scope another one was given,
  so this holds with Strict off.
- **Requests.** The thread may ask its coordinator as a worker does. Without the
  person's choice about waking, a request for the coordinator goes to the person
  at once. Approvals and the provider's own questions stay on the thread and stay
  the person's.
- **Messages.** Whatever either side sends the other carries the direction's id.
  The host asks again as it is delivered, in a queue, in a running turn and in
  the mailbox. If that direction no longer stands, the message is refused, also
  when the person has since begun another. The hard line is that nothing acts
  through a relationship the person ended, so this holds with Strict off.
- **What stays with the starter.** Model roles, review flows, automatic review,
  moves to another model, secrets, start counts and the limit on open workers
  read who started a thread. A direction changes none of them.
- **Handing back.** Handing back ends direction, its wake permission and any
  instruction still waiting. The coordinator's next turn says the thread was
  taken back, once, also when the host restarted in between. A turn that never
  reached its model does not count. A request that waited for the coordinator asks the person. The
  running turn goes on. Handing back does not
  change what threads in one Project may already do with each other. An Undo of it
  is a new direction with a new id and every check again, at the version the
  thread had when it was handed back. A thread that changed since stays as it
  is. The Undo of a handback that follows another covers both while the
  first can still be undone. A refused handback says why until the person closes
  it. After a handback with the pointer, a second press in the same place never
  hands back another thread. The wake permission returns only if the review still allows it, and the
  person is told when it does not. The Undo of **Coordinate** hands back the
  directions that save made and no later one.
- **When the coordinator ends.** **Stop coordinating**, Archive and Done on the
  coordinator release every thread it directs in the same write, and so does
  moving it to another Project or deleting it. The review of **Stop
  coordinating** names them. A request that waited for the coordinator then asks
  the person.
  Only the person ends a direction this way. An agent, a routine and the host
  are refused when they would stop, archive, mark Done or move a coordinator that
  directs threads, and the refusal says to ask the person to hand those threads
  back first. The refusal comes before any approval is asked. The hourly archive
  skips such a coordinator. The hard line is that only the person says who directs
  a thread, so this holds with Strict on and off. A met
  **Done when** condition ends no direction, because it only stops the checks and
  leaves the role as it is.
  Making it a coordinator again restores none. A directed thread that moves to
  another Project leaves its direction behind.

## Starting workers

A coordinator starts a worker with the `start` operation of `octant_threads`.
The default is a local worker. A [linked worker](#workers-on-linked-computers)
requires an explicit destination or set of candidates. The local model and
checkout choices below apply to local workers.

- **Offered to coordinators only.** `start` is offered only to a thread that is
  currently a coordinator, and the host decides the role again on every call,
  so **Stop coordinating** takes effect mid-turn. A worker is never a
  coordinator and is never offered `start`, so workers do not start workers;
  they keep `octant_agents` for their own child runs. `start` is left out in
  Plan, and a non-empty profile allowlist must name `octant_threads.start`.
- **Input.** A title (at most 80 characters), the worker's opening prompt (at
  most 4,000 characters), and optionally a guardrail level. Once model roles
  are set up (Builder has a model), the call also names `task` (`small-fix`,
  `feature`, `ui`, `tests`, `docs` or `review`) and `size` (`quick`, `normal`
  or `hard`), and may name `retries` and `reviews` (a worker of its own, by
  reference), `risk: high`, `needsImages`, and an override: `role`
  (`quick-edit`, `builder`, `hard-problems`, `reviewer`) or `model` (a handle
  from the role card), each with `why` (at most 200 characters). With roles set
  up, a raw provider or model id is refused (`policy`); the host chooses
  ([Choosing the worker's model](#choosing-the-workers-model)). With no roles
  set up, the call may name a provider and model as before, and `role` and
  `model` are refused. A call for work that changes files may also name
  `flow`, a [review flow](#a-workers-review-flow) by its name. A coordinator
  whose person gave it more places may name a Project and an extra folder from
  [its scope](#projects-and-folders). The model supplies no path, checkout, or
  window.
- **What it creates.** An ordinary checkout thread in the coordinator's own Project, or in the Project in scope the call names, through the ordinary checkout creation command, on a new managed worktree
  from the Project's main directory at its committed revision. The worker's
  opening prompt is its first message, sent through the normal first-message
  path. Its first turn has the `agent` initiator with the kind
  `coordinator-start`, the way a routine's turn starts, so every approval waits
  for a person. With roles set up it runs on the model the host chose from
  them. With none, and no provider named, it runs on the coordinator's own
  provider and model; a named provider the host does not know refuses
  `provider-unavailable`, a provider or model the Project's policy disallows
  is refused by the ordinary creation command, and nothing falls back to
  another model.
- **Authority.** The person may fix the workers' level when creating the
  coordinator at a local window or a device the host's own person paired
  (built for that device, journaled as it; maintainer decision, 2026-11-13),
  Full access included; every
  worker then
  starts at that level, and a mark on the coordinator does not lower it
  ([the Full access rule](approvals.md#guardrail-levels-and-strict);
  maintainer request, 2026-11-12). With no fixed level, the worker's guardrail
  level is the one named, or the coordinator's level when none is named, and
  never higher than the coordinator's. Under Strict a worker started by a
  marked coordinator never starts at Full access; outside Strict it may, and
  it starts marked (maintainer decision, 2026-11-25). A worker whose level is above its
  Project's [highest level](approvals.md#a-projects-highest-level) starts at
  Ask first, and an approval offers none above it. The person picks the fixed level
  under **Limits** beside the Coordinator option (**Workers start at**); the host accepts it
  only on the command that makes the thread a coordinator, journals it on the
  thread (`coordinatorWorkerLevel`), refuses a later change to it, and drops
  it at **Stop coordinating**. With a fixed level a level named in the call
  is not read, and a proposal carries the fixed level. **Make coordinator**
  offers the same choice in a submenu (this thread's level or lower, or
  always one named level), sent on the same command (maintainer decision,
  2026-11-13). After creation
  the worker's level is the person's to change, as on any thread.
- **Lineage.** A worker belongs to the coordinator that started it. The host
  records that on the worker at creation and never changes it. When the
  coordinator stops coordinating, is archived, or is deleted, its workers stay
  as ordinary threads; they keep the lineage as history, and nothing wakes them
  for that coordinator any more.
- **Journal.** An admitted start is journaled as the worker's own
  `thread.created@1`, whose thread record carries the coordinator, the
  provider, model, and level, and, when the roles chose the model, how
  (`coordinatorChoice`: the role, where the model sits in its list, the
  host's reason, and the coordinator's `why`), and the review flow the start
  named (`coordinatorFlow`), never the prompt. The prompt lives where any
  first message lives. No wire command carries the choice or the flow; a
  later model change by anyone but the host's own restart on the next model
  records it as a person's pick.
- **Refusals.** A refused call returns one closed reason: `unauthorized` (the
  caller is not a coordinator), `policy` (Plan, a profile without the operation,
  a malformed input, a level above the ceiling, a raw id without `why` or a missing `task` or `size` with
  roles set up, an override without `why`, a retry below the tier it must
  climb to), `limit-reached` (the open-worker
  bound), `rate-limited` (the hourly bound), `provider-unavailable`,
  `model-not-eligible` (the named handle or explicit `why` override model cannot start now), `no-eligible-model`
  (nothing in the role or the roles it may borrow can), `flow-unknown` or
  `flow-unavailable` ([A worker's review flow](#a-workers-review-flow)), or
  `unavailable` (the
  host could not create or journal the worker). When roles are configured, an
  explicit `providerInstanceId` (UUID or unique case-insensitive account
  `displayName`) plus `modelId` is accepted only with `why`, validated against
  provider readiness, usage limits, Project provider policy, verified tool
  support, image-input capability (`needsImages` or Sees images), and per-model
  `options`/`reasoning`, and recorded with `rank: "chosen"`. A refusal creates nothing. A
  refusal about models lists each model's reason and the role card, so the
  next call can be right.

### Workers on linked computers

The person can direct an existing coordinator from any of their clients
authorized to send the turn. The coordinator host owns placement, the record
of the assignment and wake decisions. The destination owns the worker, its
files, transcript, questions and approvals. Personal device pairing alone
gives no host permission to start work elsewhere. Each direction requires
a [direct link](hub-and-spokes.md#direct-computer-links). An assignment
from an earlier group waits for approval of that same computer and keeps
its original ID. A missing reply never moves the assignment elsewhere.

- **Discovery.** `octant_threads list` reports eligible Projects in
  `members[].mayDo.workerProjects` under the destination's
  [thread grants](hub-and-spokes.md#messaging-between-computers). A checkout
  coordinator starts checkout workers and a folder coordinator starts folder workers.
  A restricted device, helper, Plan turn or thread held to another computer
  cannot start linked workers.
- **Placement.** A single `start` takes the usual title, prompt and optional
  level, plus either `member` and `projectId` or an ordered `targets` array of
  one to 256 such pairs. Among the named, responding, compatible targets the
  host prefers the fewest active assignments from this coordinator, then
  lighter load, then input order. Each start sends the assignment to one
  computer. Start independent tasks together so their turns overlap.
  There is no fallback to local execution or an unlisted computer.
- **Authority.** Role, starting policy, worker level, profile, Strict, open
  worker and hourly limits apply before dispatch. A proposed or Strict start
  asks on the caller thread with the selected computer, Project, ceiling and
  complete assignment. A folder coordinator below Full access always asks.
  The host rechecks the caller before sending. Replacing or ending the
  outgoing link invalidates a pending approval, even for the same computer.
  A destination that loses its incoming grant during a launch records the
  start, withholds the result and leaves the assignment unconfirmed at the
  caller. The destination rechecks
  authorization and applies its own launch and access rules. By default it uses
  its default model, or when `start` passes `providerInstanceId` (UUID or
  unique account `displayName`), `modelId`, `reasoning`, or `options`, resolves
  and validates them on the destination computer against that Project's policy
  and provider catalog, using its Project's folders or, for checkout threads, a fresh managed
  worktree. Local model-role handles, folder choices and uncommitted edits never
  cross the link.
- **Tracking.** Before sending, the coordinator records a pending assignment.
  Replay returns the recorded reference or warns if the start was unconfirmed.
  A missing answer never triggers a retry. A created thread whose first turn
  failed is reported separately. The host restores the roster from its own
  journal, including each `thread@project@member` reference. Active turns and
  turns waiting for a person count toward the open limit. While idle, the
  coordinator host checks unfinished work at a paced interval. A transient
  outage preserves the last known state. Settlement or a question can wake
  the coordinator under its normal wake and round limits. A follow-up send
  resumes observation. Read replies with `read` and use `wait`, `send`, steering
  or interruption under the destination's ordinary thread grants. Stopping
  coordination leaves the destination threads intact.

### Choosing the worker's model

Workers take their model from the [model roles](model-endpoints.md#model-roles)
in Settings, which a Project may choose per role (maintainer decision,
2026-11-15) and a coordinator may choose per role over both
([A coordinator's own choices](#a-coordinators-own-choices)). One pure policy,
`chooseWorkerModel`, decides on the host at every `start`; the renderer and
the agent decide nothing.

1. **Role.** `role` when named; else one tier above the `retries` worker
   (Quick edit → Builder → Hard problems; Reviewer and Hard problems retry as
   Hard problems), never lower than `size` picks; else `size`: `quick` → Quick
   edit, `normal` → Builder, `hard` → Hard problems. Where the start names a
   [review flow](#a-workers-review-flow), the flow's Build role stands in for
   the role `size` picks, in both places. A `review` goes to
   Reviewer, or to Hard problems with `risk: high`. A retry never goes down: a
   `role`, or a `model` handle listed only in roles below the tier the retry
   starts in (Builder when that role is empty), is refused. An empty role uses
   Builder's list and says so.
2. **Models.** The role's list as this coordinator chose it, else as the
   Project chose it, else as Settings has it: the main model first, then the
   fallbacks.
3. **Hard rules.** A model is passed over when its provider is turned off,
   signed out or down (its check failed, or its last request failed with an
   availability error within 5 minutes), the model is not offered, the account
   is at a usage limit (a failed request's own limit signal, or the host's
   plan-usage reading of an account-scoped window the provider flagged exhausted
   or at 100%, a quota flagged exhausted with no account-scoped window, or a
   request or token bucket with nothing left, until its reset; model-scoped
   readings with independent per-family buckets do not filter unrelated models
   unless the provider flags the whole account exhausted; a reached limit whose
   reading names no reset counts for 5 minutes from the reading's own time,
   like a down mark; a reading below the limit never filters), the provider's
   personal sign-in refuses unattended runs (`personalSignInRefusals`), the
   Project's policy or data rules disallow it, an endpoint Octant runs has not
   proven its
   tools, or `needsImages` is set and it cannot read images while Sees images
   cannot describe one for this Project. With Sees images able to (a model in
   the role the Project's rules allow, ready, and on a connection that takes
   images from Octant), image work may go to a builder that cannot read
   images: the builder is offered `look`, and an image attached to its turn
   is described for it ([Architecture: Sees images](provider-runtimes.md#sees-images)). A review passes over models on the reviewed worker's provider
   while one on another provider is left.
4. **Answer.** The first model left starts. The host records whether it was
   the main model or the n-th fallback, and why ("main Opus 5.5 at usage limit
   until 14:00 UTC").
5. **Borrowing.** When every model of the role is passed over, the role
   borrows the next tier's list: Quick edit → Builder → Hard problems, Reviewer
   → Builder → Hard problems, Hard problems → Builder, recorded as "lower tier:
   all Hard problems models unavailable". Nothing left anywhere refuses
   `no-eligible-model`.
6. **A named model.** `model` names a handle from the role card; it starts
   only if it passes the same rules, the review's independence included,
   else `model-not-eligible` with its reasons. It never reaches a model
   outside the roles.

The availability marks are host memory, fed by the runtime-event tap every
driver's turns pass through: a failed request whose failure is `unavailable`
or an overload marks its provider down for 5 minutes, a usage limit marks it
until its reset (5 minutes when the provider named none), and a completed
request clears both. A restart forgets them.

- **The first request fails.** When a worker's first turn fails with an
  availability error before any text, reasoning or tool call, and it has done
  no other work, the host marks the provider down, moves the worker to the
  next eligible model of its role (the ordinary provider change, with its
  disclosed hand-off, journaled as the host), records that choice with "first
  request on <model> failed before any work", and sends the same opening
  prompt again. This is still the start. It moves again if that model's first
  request fails the same way, and stops once every listed model has failed
  once; a worker a person archived, marked Done or moved to another model
  meanwhile is left alone, and the model they chose is not marked down for
  the earlier failure. The host knows a turn failed before any output only when the
  provider recorded a session for it; a turn whose provider never got that far
  is left as it is, and the coordinator hears of it as a state notice. When the
  next eligible replacement model sits in a role with **Ask before using**, the
  host does not move the worker automatically; instead it creates a versioned
  [first-turn fallback review](#delegation-preview) with the same 15-minute
  in-memory prompt lifetime, expiring the pending offer after 15 minutes. When
  no eligible model remains, the worker stays as it is. The prompt is kept in
  memory for up to 15 minutes for this, never journaled.
- **Ask before using.** A start whose role has **Ask before using** becomes a
  proposal through the proposal path below, even under Start without asking,
  and a retry that climbs into such a role asks too; a named model asks when a
  role listing it asks. The proposal carries the role, the model and its
  name, the choice, and the request's filters (needs images, the provider a
  review avoids); its card reads "Hard problems · Opus 5.5 · <why>" and
  offers **Use Builder instead** beside approve and decline, which runs the
  choice again in Builder with those filters and keeps the proposal pending on that model, under
  the proposal's version. Approving on the proposed model journals the host's
  choice on the worker; approving on another model records the person's pick.
- **The role card.** Every coordinator turn with roles set up carries a
  host-written role card right after the roster: per worker role (Builder,
  Quick edit, Hard problems, Reviewer) its models by handle (`b1`…), each with
  its name, provider, context size when known, images yes or no, and ready,
  at limit until, down, not signed in, turned off, not allowed or tools not
  verified; whether the role asks first; Sees images; and a track record per
  handle from this coordinator's own last 20 workers (started, Done, closed
  without Done). Cost tiers are not shown, since no provider reports one. The
  card holds only host facts, provider-reported model names and names the
  person chose, so it never marks the coordinator. A role the coordinator
  chose for itself shows that list, so the card is what a start will walk.

### A worker's review flow

A `start` may name a [review flow](review-flows.md), the stages the person
wants that kind of change to go through. The flows, their text and who reads
them are in that design. This section holds what `start` does with a name.

- **The name.** `flow` is a flow's name as Settings has it, matched without
  regard to case or surrounding spaces. The host records the name as Settings
  spells it, never the agent's spelling.
- **It sets the Build role.** The flow's Build role (Quick edit, Builder or
  Hard problems) stands in for the role `size` picks in
  [the worker's model choice](#choosing-the-workers-model). It is the person's
  setting, so it needs no `why`, and nothing else in the choice changes. A
  `retries` start still begins one tier above the worker it retries, with the
  Build role as its floor. An explicit `role` or `model` still overrides with
  its `why`. A role with **Ask before using** still proposes. The host's
  restart after a failed first request stays in the Build role.
- **It is recorded.** The host journals the name on the worker
  (`coordinatorFlow`) in the same `thread.created@1` as the model choice.
  Only the host's own start and a confirmed proposal set it. A wire command
  that carries it is refused, and a thread with no coordinator never carries
  one. The worker keeps it after **Stop coordinating**, as it keeps its
  lineage. A host with no model roles set up records it too, on the
  coordinator's own model.
- **A proposal carries it.** A proposed start keeps the name
  (`workerOptions.flow`), and approving it starts the worker with it. **Use
  Builder instead** changes the model and keeps the flow. The proposal's card
  does not show it. The coordinator says which flow it chose, and the Workers
  panel shows it on the worker's row.
- **`flow-unavailable`.** The start cannot take a flow, and the message says
  which case: the worker is a [linked worker](#workers-on-linked-computers),
  because flows are kept on this host; the start is a review (`task` is
  `review`), which is itself a check and builds nothing; the Project's
  **Review flows** choice is **Off**
  ([Review flows: A Project's choice](review-flows.md#a-projects-choice)); or
  this coordinator's own **Review flows** choice is **Off** ("Review flows are
  off for this coordinator. Start the worker without flow.").
  They are checked in that order, before the name is looked up.
- **`flow-unknown`.** The name matches no flow. The answer lists the flows'
  names, which is an empty list on a host with none. An empty name answers
  the same.
- **Left out,** the worker gets no flow and no block, as before.

One pure function decides whether a start may take a flow
(`reviewFlowStartUnavailable`), and another decides which thread reads flows
and as what (`reviewFlowsFramingFor`), so each rule has one place.

### Running workers

A worker that stops mid-run because its model hit a usage limit (the
provider's own signal, or a failure while the host's facts hold the account
at its limit) or failed for availability (refused connection, 5xx,
overloaded, timeout) carries on with the next model of its role when the
role's **Continue on the fallback if the model stops** box is on. The box is
per role and read with the role's list: the coordinator's own choice for the
role first, then the Project's, then Settings'. It is on by default (absent is
on). The person's fallback list is their consent (maintainer decision,
2026-11-15).

- **Who moves.** Only a coordinator's worker whose model the roles chose. A
  thread a person started never moves on its own, nor does a coordinator, a
  worker a person moved to a model of their own (its choice then reads
  "chosen by you"), one with the person's own **On usage limit → Hand off
  to**, or one settled, marked Done, snoozed or archived. A worker's first
  request that failed before any work is still the start and moves by the
  rule above. The harness's own helper runs keep the fallback they already
  have.
- **Where to.** The next eligible model after the current one in the same
  walk a start takes: the role's list, then the lists it may borrow, with the
  start's own filters (ready, allowed, tools, images when the start needed
  them, a review's other provider), which the worker's recorded choice keeps.
  The model that stopped is out; its siblings on the same account are judged
  by the host's facts, since some limits are per model. Never a model outside
  the roles, and never one in a role that has **Ask before using**: a start
  there would ask a person, so the worker pauses instead, and a worker in an
  ask-first role keeps the one model a person approved.
- **How.** The ordinary provider change, made as the host and recorded on the
  worker's choice with `continued-on-fallback` and a host-written reason
  ("Opus 5.5 (Work) at usage limit; continued on Astra (Personal)"). On the
  same provider, the runtime carries the session on with a model switch
  where it supports `modelSwitch`, and otherwise, as on another provider or
  account, the next turn starts with the disclosed hand-off the model picker
  uses. Then one host turn continues the work, under the ordinary admission
  (spend ceilings, capacity, the Done lock; approvals still wait for a
  person). Its message names the old and new model and account and why, and
  tells the model to continue where it left off. The move only counts for
  the turn that stopped, on the model it ran on: when a person's turn started
  or anyone changed the model since, the host does nothing. A refused turn is
  an ordinary refusal: the worker stays idle on its new model.
- **Disclosure.** The provider change records the reason on the thread's
  hand-off record, and the transcript shows "Octant moved this thread:
  <reason>" after the turn that stopped, whether or not the continuing turn
  was admitted. The worker's row says that it runs on a fallback and why, and the
  coordinator gets a `continued-on-fallback` notice (below). The transcript
  line follows the thread's latest hand-off, so a later move or a person's
  model change replaces it; every move stays in the thread's journal and in
  the coordinator's notices.
- **Propose for approval.** The Starting workers setting covers starting new
  workers only; it does not stop a running worker continuing on its role's
  fallback, since the role's list is the person's consent (maintainer
  decision, 2026-11-15). **Ask before using** on a role does stop it.
- **Bounds.** The walk only goes forward and passes over every model it
  already reached, so a worker moves through its lists at most once and never
  back; one stop moves it once. With nothing eligible left it pauses as
  before (a Needs you row), and the coordinator hears of it as an ordinary
  state notice. With the box off it pauses too, and the coordinator may start
  a worker on the fallback itself.
- **Staged starts (`after` and `baseFromDependency`).** A local checkout worker's `start`
  may pass `after` (1–8 references to sibling workers or pending sibling
  proposals of this coordinator) and, with one dependency,
  `baseFromDependency: true`. While any prerequisite is still open under Start
  without asking — or when a person approves a dependent proposal in
  [Delegation preview](#delegation-preview) — the host queues the start durably
  in the journal (`coordinator-staged-start`) without creating a worker thread
  yet, counts it toward the open-worker bound, lists it in the coordinator's
  host-fact roster and dependency graph, and dispatches it through ordinary
  start admission once every prerequisite settles (using the settled worker's
  delivery branch when `baseFromDependency` is set). Recorded prerequisites are
  also stored on the created worker thread (`coordinatorAfter`) so the
  dependency graph survives restarts without inferring links. If a prerequisite
  is archived without settling, the staged start becomes `blocked` and wakes the
  coordinator without offering to retry the archived worker. The same holds
  for a prerequisite that can no longer settle: a worker thread that was
  deleted or moved to another Project, a proposal a person declined, or a
  queued start that ended without a worker. The reason names which one and
  what happened to it. A queued start that made its worker and then stopped
  because the first turn did not begin is not one of these. Its worker exists
  and a person can retry it, so work queued after it waits for that worker.
  Until a turn begins on that worker the graph shows it as blocked with the
  recorded reason, never as finished, so the wait has a cause a person can
  read. It keeps reading so when the worker's thread is deleted. A worker
  started at once whose first turn was refused has no such record. The
  coordinator is told in the start's answer, and the graph still shows that
  worker as finished. Deleting a thread keeps no record that it had settled,
  so the host does not count a deleted prerequisite as done. Marking the
  coordinator Done cancels its queue. The host therefore never settles a
  thread by itself while that thread has a queued start, whether for
  inactivity, a quiet routine or a merged pull request. This matters for a
  Project conversation that proposes work, which is not a marked coordinator
  and so is within reach of those rules. The hard line is that approved work
  is dropped only by a person's act. When a person marks the coordinator Done or
  archives it, a start the coordinator queued on its own is cancelled. Work a
  person approved leaves the queue too, and its proposal goes back to the person
  on hold with the reason. Approved work that cannot start, because the checkout
  cannot be read, its model is at a limit or what it waited for ended, goes back
  on hold the same way, and the person resumes it. Nothing reads as queued
  without a place in the queue. A start the host cannot settle stays queued and
  is tried again on each sweep. It never holds up the work after it.
  An agent's settle or
  archive of a thread with approved work queued, or with an approved worker
  being made, is therefore refused when no person was asked about it. Under Strict the person approves that very
  action first, so it goes through as theirs. Starts a thread queued by
  itself, which no person approved, are its own to drop either way. The same
  refusal meets an outside agent that archives under a grant. The person
  ticked `archive_thread` for the grant once, which is not an answer about
  this thread. The refusal does not reach a hub member's device, which a
  person holds, or a local command-line session without a grant. That session
  holds the person's own window authority, and the host cannot tell its
  commands from the person's.
- **Worker escalation (`escalate`).** A checkout worker thread outside Plan may ask
  for a decision it cannot make, and the request waits until someone answers it
  ([Worker escalation](#worker-escalation)).
- **Automatic worker review.** Off by default. A person turns it on in Settings
  › Orchestration › Coordinators › **Automatic worker review**, and a checkout
  Project's overview has the same choice with **Use Settings**, **On** and
  **Off**. While it is on, a
  coordinator under Start without asking starts a cross-provider
  `task: "review"` worker by itself once a non-review worker finishes with
  observed file changes or an open PR, under all normal open-worker, hourly,
  Strict, and Reviewer ask-first bounds. Nothing starts while the model roles
  hold no Builder, or no model on another provider that can run, and the
  setting's details say so. While Settings has no Builder, **Choose a Builder
  first** is offered with the choice in both places and opens Model roles
  (2026-12-28). A Project with a Builder of its own starts the review with that
  one, so its overview leaves the link out. When
  the reviewed worker is in another Project, the review runs in that Project
  under its choice, its model roles and its actions, and it starts only when
  both Projects start workers without asking. It waits while that Project is
  closed, and a Project out of scope gets none. When
  the Project configures named Project actions, the auto-review prompt notes
  their names for verification (host execution gates remain under explicit
  Review flows / Project actions per [Review flows](review-flows.md)).

### The start setting

Coordinators start workers without asking by default. A person who wants to
restrict that can do it for the whole host or for one Project.

- **Settings › Orchestration › Coordinators** has **Starting workers**, with two values:
  **Start without asking** (the default) and **Propose for approval**.
- A checkout Project's overview has the same choice with a third value, **Use
  Settings**, which is that Project's default. A Project choice wins over
  Settings.
- Only a person changes either, from a local window on the host or a device the host's own person paired (maintainer decision, 2026-11-12); an agent, a routine, or a peer cannot. Each change is journaled with
  its
  principal. The host reads the setting at every `start` call, so a change
  applies to the next call, a running turn included.
- Under **Propose for approval**, `start` creates nothing. It journals a pending
  proposal with the title, the prompt as its intent, and the requested provider,
  model, and level, through the planner's proposal path, with its bound of ten
  waiting proposals per Project; the proposal keeps the provider and model the
  call named or the roles chose (with the choice), the review flow the call named, and the level it resolved, and approving it cannot start the
  worker above that level (`creation-above-proposed-level`). The coordinator is
  told `proposed`. A person approves or declines it from a card above the
  coordinator's composer or from the Project overview, with the same **Review
  and approve** and versioned decline; an
  approved proposal creates the worker exactly as an unasked start would,
  recorded as that coordinator's worker. The review states the request, starts
  on the requested provider and model when the window can select them, starts
  its mode at the requested level, and offers no mode above it. A paired browser
  or phone reviews and answers the same proposals as a window does (maintainer
  decision, 2026-11-12). Built: the proposal routes take an answer from a local window or a device the host's own person paired, and the paired browser's coordinator thread and the phone's thread screen show each pending worker (title, intent, requested level) with **Approve and start** and **Decline**. A paired client has no creation review, so approving makes the worker as the coordinator's own start would have (a new managed worktree from the coordinator's base branch, on the provider and model the proposal names or else the coordinator's, at the requested level) and then sends the proposal's request as its first message; choosing another provider, checkout or lower level stays with the review at a window. A paired client has no graph either, so it cannot tell whether the work a proposed worker waits for is done. For a worker that names such work the button reads **Approve** in the paired browser and on the phone, and approving queues it on the host, which starts it once that work settles, on its next sweep when it already has. **Approve all** queues every such worker the same way and then says how many started, how many wait for earlier work and how many need opening to start. A session the host's person did not pair still sees them read-only with "Approve at a window on this computer". Work for another Project names that Project, its folder and its base branch there too, or says only that it is another Project when the device cannot see it. Approving it prepares no checkout, and the client sends the first message unless the host says it already did. A proposal on hold gives its reason and offers **Resume**. One a stopped coordinator left gives the reason and offers only **Decline**. **Approve all** counts only what can be approved.

Rationale: the person who enables a coordinator asked for work to happen without
a click per thread, and a worker can do nothing a person could not have started
under the coordinator's own level: its first turn's approvals wait for a person,
its spend counts against the Project ceiling, and its changes stay on its own
worktree until it delivers. People who run coordinators on a shared or billed
account, or who want to see each task before it starts, keep the planner's
approval flow with one switch.

### Bounds

- **Open workers.** A coordinator may have at most six open workers (neither
  Done, settled, archived, nor deleted) by default. A person sets this from 1 to
  16 in Settings › Orchestration › Coordinators; an agent cannot.
- **Starts per hour.** At most 60 `start` calls per coordinator in any hour by
  default, admitted or proposed. A person sets the bound per coordinator, from
  1 to 600; an agent cannot (maintainer request, 2026-11-12). It is one of the
  coordinator's three bounds, with the wakes per hour and the rounds in
  [Talking to workers](#talking-to-workers): the command
  `set-code-thread-coordinator-bounds` replaces all three, a bound left out
  returns to its default, and they are journaled on the coordinator's own
  record (`coordinatorBounds`) and dropped at **Stop coordinating**. A
  coordinator journaled before the bounds existed has none stored and takes the
  defaults. **Limits** beside New thread's Coordinator option sets them, and **Coordinator limits…**
  in a coordinator's row menu and pane header menu opens the three numbers
  for a running coordinator and saves them with that command (maintainer
  decision, 2026-11-13); a bound left at its default is not sent. The
  designated planner holds no bounds of its own and is not offered the item.
  The host records each call in its own store, beside the
  wake turns and each thread's latest host turn with its hop, so the count holds
  across a restart; it never reads fewer than the workers the coordinator's
  lineage shows created in that hour, so starts made before the record existed
  still count.

  Rationale: the count is not derived from workers' creation times alone,
  because a start that proposed or that the host failed to create leaves no
  worker. These counts are host-local bounds, not facts other surfaces read,
  so they live in a small store (migration `create_coordinator_count_store`)
  rather than as journal events; a row older than an hour bounds nothing and is
  pruned, and a purged thread's rows go with it.

- **Ordinary gates.** Each worker's turns take ordinary turn admission: capacity
  gating, spend ceilings, usage limits, and the Done lock all apply unchanged.

### Outside content

A worker started by a marked coordinator starts marked, by the rule that already
marks follow-ups and planner proposals (label `coordinator-start`, content
reference `coordinator-start-<coordinator thread>-<worker thread>`). The host
reads the coordinator's mark at the start and hands it to the checkout creation as
the same host-only input; a mark that cannot be journaled refuses the start and
creates nothing. Under **Propose for approval**, the mark is read again at the
confirm, as for a planner proposal.

Rationale: a coordinator is marked almost all the time, because reading a
worker's transcript or a delivered message marks it. Child runs refuse to start
from a marked parent, but applying that rule here would stop a coordinator after
its first read. Carrying the mark instead keeps the protection where it acts:
the marked worker asks for single-use confirmation on risky actions, and the
Full access cap keeps that confirmation from being switched off at the start.
A level the person fixed for the workers is the person's own choice and is not
capped ([Starting workers](#starting-workers)).

## Talking to workers

- **Coordinator to worker.** The coordinator uses `send`, as any checkout thread
  does, with the messaging rules unchanged. A worker wakes for a message from its
  own coordinator without the person turning on its **Wake when a message
  arrives** switch: turning on starting workers is the person's consent for a
  coordinator to drive the threads it starts. A message from any other thread
  wakes the worker only when its switch is on. A person can stop a worker from
  waking for its coordinator with **Wake for coordinator** in the worker's
  row menu or pane header menu, journaled with its principal.
- **From a paired device.** A device the host's own person paired sets these switches as a local window does (maintainer decision, 2026-11-12; built on the server). An unproved device cannot set them, and an agent never can.
- **Worker to coordinator.** A worker uses `send` to its coordinator. Making a
  thread a coordinator turns on its **Wake when a message arrives** switch, as
  part of the person's journaled change; the person can turn it off as on any
  thread.
- **Local worker outcomes.** The checkout and folder rosters and state notices say
  `last turn failed` only when the latest provider turn in that thread failed.
  A new turn replaces that fact. After a conversation rewind the roster uses
  the last kept turn, without triggering a new wake. Interruptions, cancellations and a turn
  copied into a fork do not count. A settled worker carries the recorded
  `settledBy` reason when available. A folder thread also reports `marked-done` for
  confirmed completion or the inactive lifecycle (`archived` or `deleting`)
  when that explains why the worker is done. An older settlement
  without a recorded reason stays unqualified. These facts carry no error
  text or summaries. They change neither the worker's state nor when the
  coordinator wakes. Local notices keep their recorded outcome, but delivery
  and restart recovery require the worker to still belong to the coordinator
  and its Project. Linked workers keep the facts their own protocol supplies.
- **State notices.** When a worker's turn ends, when it starts waiting for a
  person (an approval, a question, or a usage-limit pause), and when it becomes
  Done, the host queues a notice for its coordinator: the worker's reference,
  the new state, the closed-set outcome facts observed at that change, and
  the time. A recovered checkout wake keeps that notice as recorded, even if
  the fresh roster now shows a later turn. Earlier notices without outcome
  facts replay as written. When the host moved a running
  worker on to its role's next model, the notice says `continued-on-fallback`
  instead, beside its state notice rather than in its place. A notice carries
  no text an agent wrote, so it does not mark the coordinator. At most one
  state notice waits per worker; a newer state replaces it. Notices reach the coordinator's next turn
  beside its roster and wake it when it is idle, under the wake bounds below.
- **A change while the coordinator works** wakes it once it is idle, and one
  that the hourly count, the rounds or the switch holds back wakes it when it is
  allowed again. One wake covers every change waiting then. A change wakes
  nothing once a turn has carried its notice, once the coordinator's own `read`
  or `wait` told it that state, or once the worker works again, as it does when
  the person answers it first. That a worker moved to another model is news
  while it works on, and no `read` tells it. A helper's look tells the helper
  alone, a paged read names no state and a refused call says nothing, so none
  of them counts. What changed during a turn that is then stopped waits for the
  next turn, as the messages queued behind it do, so a Stop is not answered with
  a wake. Settling or archiving the coordinator and **Stop coordinating** drop
  the changes it was still to be woken for. All of this holds for a linked
  worker too, except that one that finished is not asked again until the
  coordinator writes to it: started again on its own computer, it still reads as
  finished. Rationale: the coordinator is told to end its turn and trust the
  wake, so a worker that finished in the meantime must not be left unheard.
- **Bounds on waking.** Wake turns keep the messaging bounds: one at a time per
  thread, an hourly count per thread, and the hop count. The hourly count and
  the rounds are settings a person changes per coordinator, with defaults of
  30 wakes per thread in any hour and 10 rounds; an agent cannot change them
  (maintainer request, 2026-11-12). A person sets the wakes from 1 to 600 and
  the rounds from 1 to 100 ([Bounds](#bounds)). A coordinator's bounds apply
  to its own wakes and to its workers' while it holds the role; every other
  thread, a worker whose coordinator stopped included, takes the defaults. A
  playbook run's own wakes take the hourly count and the switch but not the
  rounds, and the turn one starts counts rounds from zero, as a person's turn
  does ([Playbooks](#playbooks)). A
  state notice
  takes the hop count of the worker turn that caused it, so a coordinator and a
  worker answering each other stop waking each other after the round bound and
  continue when a person runs a turn on either. A worker's first turn counts
  from the turn that started it, so a coordinator that answers each finished
  worker with a new one stops as well. The wake turns and hops are
  recorded in host storage, so a restart neither resets the hourly bound nor
  lets a round past the bound wake; pending state notices stay in memory, since the
  first sweep after a restart reads every worker's state again. Each wake is
  journaled when it is decided and when its turn starts or it is dropped, with
  only the worker change a notice wake was decided on, so a restart continues
  or holds a wake that never started its turn
  ([Architecture: coordinator wake restart recovery](journal-and-replay.md#diagnostics-recovery-and-reads)).

Rationale: without notices, a coordinator learns that a worker finished only by
polling with `wait`, which spends its turn budget and its context and keeps the
person from being answered. A closed set
of states is enough to decide whether to read the worker, and it keeps the
coordinator unmarked until it chooses to read.

## Worker escalation

A checkout worker outside Plan calls `octant_threads escalate` with a closed-set
`kind` (`blocked`, `ambiguous`, `scope-change`, or `needs-decision`), a bounded
`summary`, and optional `options`. The request is for its coordinator, and an
unanswered one always reaches the person (maintainer request, 2026-12-26).

- **Whom it asks.** `blocked` and `needs-decision` ask the person at once,
  beside the coordinator. `ambiguous` and `scope-change` ask the coordinator
  first, and pass on to the person when the coordinator's turn ends without an
  answer, a restart or a usage limit included, or it cannot be woken: it is
  busy, past its hourly wakes or its rounds, has its wake turned off, no longer
  coordinates, its mailbox refused the message, or the worker's Project is
  closed to it. Rationale: a stopped worker costs time from the first
  minute, while a wording question is what a coordinator is for.
- **The coordinator.** It is woken as for a state notice, under the same
  bounds. The summary and options travel through the ordinary
  outside-content-marked messaging channel. Its roster carries only the
  closed-set kind, that the request is unanswered, and cached host-verified
  evidence (PR state and checks, changed-file counts), so the roster stays
  untainted. An idle coordinator that was busy when the worker asked is woken
  once for it afterwards, whether or not the person was asked meanwhile.
- **How the person sees it.** As an ordinary question in Needs you, the Inbox
  and the coordinator's thread, naming the worker and "via" its coordinator,
  and as the question card in the worker's own thread
  ([Questions and approvals](#questions-and-approvals)). A row reaches only a
  window or device that lists the worker and could start its next turn. A
  phone is alerted as for any question, with the worker's name under the same
  title privacy, and never the request's own words. It is not alerted for a
  request whose answer is already on its way. The phone's live status follows
  the queue when an answer is paused, resumed or removed. It has no Waiting
  row, so it leaves a worker waiting on its coordinator out of the finished count.
- **What the worker reads as.** Never Finished. Between turns it needs the
  person while the person is asked, and is Waiting while only its coordinator
  is, and its newest Project report says so in place of Finished. Its ended turn
  sends no completion alert, and the host settles it by no
  rule of its own (inactivity, a merged pull request) until the request closes.
- **Answering.** The person's answer goes into the worker's message queue under
  the window or device that gave it, so it joins the running turn or starts the
  next one by the queue's own rules, and outlives a restart. A choice names
  the request and option by number, counting from one in the order offered.
  The worker received the request number when it asked. The host treats an
  exact label match as a choice because cards send the label as text. If two
  labels look the same after redaction, the host numbers the whole list to
  keep each choice distinct.
  Other answers keep the person's words and identify the request by number
  and kind when several are open. This keeps the worker's summary and options
  out of the person's instructions.
  While an answer from the person or coordinator is on its way, nobody is
  asked again and the host refuses a second answer from the person. It checks
  again after a queue conflict in case the coordinator has answered meanwhile.
  The request asks again if the answer leaves the queue undelivered, the queue
  goes on hold, or the turn stops halfway at a usage limit or a restart.
  A held queue or a stopped turn takes no new answer from the person and
  says why. Only an empty queue on hold is resumed by an answer. Agents and
  routines cannot answer for the person. A coordinator answers with `send`.
- **What closes it.** The person's answer, which closes the request it was for
  once the worker gets it; any other message the person writes in the worker's
  thread, or its coordinator sends it, which closes every request its writer
  could have been answering; or the worker or the coordinator being archived,
  settled or marked Done after the request. A message the person wrote before
  the worker asked answers nothing, and neither does one a coordinator wrote
  before it had a turn since the request or had read the worker, whenever the
  worker gets it. Nor does a restart, a routine's turn, another thread's
  message, a turn sent again after a usage limit, by the host or on **Resume
  now**, or **Stop coordinating**. The coordinator's next roster says when the
  person answered.
- **Moved to another host.** A request that arrives with imported data asks the
  person and wakes no coordinator, since nobody chose to start work there. An
  answer that was still in the queue is cancelled with it, so it asks again.
- **Bounds.** A worker has at most four open requests. Asking again in the same
  words is the same request.
- **It grants nothing.** An escalation changes no access level, approves
  nothing and answers no approval. Its text is the worker's own: held secrets
  are redacted before it is journaled, and it is outside content to every agent
  that reads it.

Each request is journaled on the worker's `coordinator-escalation` aggregate:
`coordinator.escalation-raised@1`, `coordinator.escalation-passed-on@1` when it
passes on, `coordinator.escalation-answer-sent@1` with the queued message that
carries an answer and whose it is, and `coordinator.escalation-settled@1` with
how it closed. A request with no last frame is open, so a restart finds it
again, and purging the worker takes its requests
([Journal](journal-and-replay.md#diagnostics-recovery-and-reads)).

## Host-checked done-when condition

A person may give a coordinator a host-checked "done when" condition (maintainer
decision, 2026-11-21; built). While it is unmet, the host checks it on a
bounded schedule with backoff and wakes the coordinator with only what is still
unmet until every item holds, then stops checking. The host never starts
workers itself.

- **Closed set of conditions.** One coordinator holds at most 16 unique items,
  each from a closed set: a pull request merged (`pull-request-merged`), a pull
  request's required checks green (`pull-request-checks-green`), or an active
  non-coordinator checkout thread settled or carrying a legacy manual mark (`thread-done`). That thread stands in the
  coordinator's own Project, or is the coordinator's own worker in a Project
  in [its scope](#projects-and-folders). A turn result or Git state
  cannot satisfy this condition. Unknown kinds, duplicate
  items, empty lists, self-references, and any other thread in another Project
  are refused.
- **Work in other Projects.** A worker in a closed Project, or in one the person
  took out of scope, never counts as done, and neither does its pull request.
  The item stays unmet and says which of the two it is, without the worker's
  title or pending request. The hard line is that nothing leaves unless the
  person sent it or chose where it goes, so this holds with Strict off. The host
  reads a pull request through the Project of the worker it belongs to, and
  through the home Project when no worker of the coordinator has it.
- **Not on GitLab yet.** A pull-request item on a Project hosted on GitLab is
  refused with "A done-when condition cannot wait on a GitLab merge request
  yet." and journals nothing. A thread can link a GitLab merge request,
  but the coordinator reads merge and check evidence only from GitHub.
  To avoid treating a same-numbered pull request there as evidence, the
  host fails closed on the unsupported capability
  ([hard lines](../architecture.md#hard-lines)). The refusal applies to a
  Project known as GitLab ([Pull requests](pull-requests.md#git-and-pull-requests)).
  A `thread-done` item is unaffected.
- **Journaled and person-only.** Setting or clearing the condition runs through
  `set-code-thread-coordinator-done-when` under the thread's expected version
  and journals the optional `coordinatorDoneWhen` field on
  `thread.updated@1` (backward-compatible so older journals without it
  replay cleanly). Only a person at a local window or a device the host's own
  person paired may set or clear it; agents, routines, unproved devices, and
  agent-grant sessions are refused. **Stop coordinating** drops it with the
  role, and a new thread creation command may not carry it.
- **Exact revision matching.** A `pull-request-checks-green` condition matches
  the exact repository (`owner/name`), pull request number, and current branch
  head revision (`headSha`). A check result observed against an older revision
  (`checksHeadSha !== headSha`) is reported as stale and never clears the
  condition. The verdict comes only from the host's forge read of the pull
  request's required checks. The pull request row the host keeps for its
  lists counts every check, required or not, and can be older than the forge
  read, so it never supplies or overrides a verdict: one red optional check
  does not hold the condition open, and an all-passing row does not meet it.
  That row shows one thing, that a verdict is out of date. If its head moved
  while the host was reading, or has moved since, the check result reads as
  stale for the new revision until the next forge read. Forge reads are kept
  in memory for each coordinator separately, so a read made for another
  coordinator that only waits for the same pull request to merge, and so
  carries no checks, does not replace it. A condition the host recorded as
  met is not read again. After a restart its items therefore show that
  recorded outcome, where "not read yet" would stay for good. A `thread-done`
  condition stays open until the host accepts settlement (`markedDoneAt` or
  host-recorded settlement). A settle an agent asked for (`settledBy` `agent`)
  does not meet it: an agent may still settle a thread to tidy up, but it must
  not meet the condition the person set for it (maintainer decision,
  2027-01-01). Not built: today every settle meets the condition, an agent's
  included. `Done when`
  conditions remain strictly separate from recorded worker prerequisite edges
  in the dependency graph.
- **Host-checked schedule with backoff.** The host evaluates each active
  coordinator's condition on a per-coordinator schedule starting at 30 seconds
  and backing off exponentially up to 15 minutes while the same items remain
  unmet (resetting to 30 seconds when the unmet set changes). Multiple items on
  the same pull request coalesce into one read-only forge check. Checking stops
  immediately once every item holds, or if the condition is cleared or the
  coordinator stops coordinating or is archived. Because the condition is
  journaled on the coordinator's thread record and satisfaction is journaled
  against that condition (`coordinator.done-when-satisfied@1` /
  `coordinator.done-when-reset@1`), an unmet condition survives a host restart
  while an already-satisfied condition never re-arms across restarts unless
  edited or cleared and re-set. Recovering an open done-when wake after restart
  re-evaluates the condition live so a stale wake drops if the condition now
  holds.
- **Wakes under existing bounds and never starts workers.** Each unmet check
  wakes the coordinator through its ordinary wake path and bounds (hourly wake
  cap, round bound, single turn at a time, and the thread's wake switch),
  carrying only closed-set host facts for the unmet items (never PR titles,
  comments, check logs, or agent-written thread titles, so checking does not
  mark the coordinator). The host never starts or proposes workers itself.
- **Controls.** **Coordinator → Limits and Done when…** in a running checkout
  coordinator opens **Coordinator limits**, where the person views, adds, removes, or clears done-when items
  alongside the coordinator's bounds.

## Playbooks

A person may ask a coordinator to save a multi-step plan as a playbook and run it
later with helpers (maintainer decisions, 2026-12-07; built). A playbook
is a list of steps, each with its instructions, an optional result schema and
the earlier steps it comes `after`. The coordinator's agent runs it: it starts
each step's helper through `octant_agents` and drives the run with
`octant_playbooks`. A playbook is not a script: the host-run script engine is
[Workflows](workflows.md), a separate feature that is off by default.

- **Journaled per Project.** A playbook is journaled on the `project-playbooks`
  aggregate of its Project (`playbook.saved@1`, `playbook.deleted@1`); each save
  mints a revision. A run is its own `playbook-run` aggregate
  (`playbook.run-started@1`, `playbook.run-step-changed@1`,
  `playbook.run-settled@1`) and copies the playbook's steps, so saving the
  playbook again leaves a live run as it started. Run events name their thread,
  so a thread purge takes its runs; a Project purge takes its playbooks. Saved
  text and every result are redacted before they are journaled.
- **Who may do what.** Only a checkout thread that is a coordinator at that call
  gets `octant_playbooks`, and it re-reads the role on every call; helpers and
  workers never get it. A profile with a tool allowlist must name the tool;
  every other profile gets it. `list` and `read` mark the thread; a write answers with host facts only (run id, step numbers, states, attempts and helper run ids), never a result, failure text or title, so it marks nothing. `list`
  gives a settled run as one line (id, name, state, reason and when); `read` by
  run id gives any run's steps as the run started them (each definition, state
  and result), also after the playbook was replaced or deleted, so a
  coordinator that lost its context can carry on. A run too large for one tool
  result (64 KiB) gives its states and says to read each step, and `read` by
  run id and step gives that step whole. A refused result names its step and
  how many fields misfit but never quotes the schema, which only a read
  returns. Every write is refused in Plan
  (hard line: Plan is read-only). `save`, `delete`, `run`, `begin`,
  `complete`, `fail` and `stop` ask under Strict below Full access, and show
  no card otherwise, Strict at Full access included, as Octant's other tool
  writes do. `ask` records the question and shows no card.
- **No higher level.** A run starts no thread and no turn, and the tool takes no
  level, model or authority. Each helper starts through `octant_agents`, clamped
  to the coordinator's live grant. `begin` binds a step only to a helper that is
  this thread's own child run, and to one step at a time. One delegation's
  output fills at most one step: `begin` takes an output the helper already
  gave only when no step was bound to that delegation before, so an output an
  earlier step already recorded, or one that arrived after the coordinator
  failed its step, is never used again. To reuse a helper, the coordinator
  follows it up for the new step; its tool help says to delegate with the
  step's result schema as the helper's output schema.
- **Typed results, journaled at once.** A step's result must match its schema
  and fit the person's result-size setting. A schema keyword the host cannot
  check, or a keyword whose value the check would not apply as written (a
  `required` that is not a list of names, a `minimum` that is not a number),
  is refused by name when the playbook is saved. A helper bound to a step
  completes it itself: the moment the host accepts the helper's output, the step
  is journaled `done` with it, so a restart loses no accepted output. An output
  that does not fit records the step `failed` with its field errors, and the
  helper's corrected output, after a follow-up, still completes it while the
  helper is bound to no other step; a second misfit replaces the first one's
  errors. Such a helper is free to be bound again. The
  coordinator may also `complete` or `fail` a step itself; a failed step may be
  completed, or begun again within its retries (below), so a run is never
  stuck on one. A `fail` reason
  past 240 characters is cut, and the tool help says so. A step may start only
  once every step it comes `after` is settled (done or unanswered).
- **An ask step.** A step written as an ask pauses the run until it is answered
  with one of its choices and, where the author allows, a reason. It asks at
  every level, Full access included: it is the playbook author's own question to
  the person, not a host ask, so it is not on the
  [Full access rule's](approvals.md#guardrail-levels-and-strict) list. The
  question lives in the run's journal, not in a turn, so it survives a restart
  with its deadline. The person answers or withdraws it. **Withdraw** ends the question without an
  answer, and is kept apart from the choices. An agent may too, only
  at Full access and only on a step whose author allowed agents; Octant Shield
  and a provider's reviewer never answer one. A withdrawn question, or one past
  its author's timeout, is recorded unanswered, and the coordinator decides what
  follows.
- **Several runs, each named.** A coordinator may have several runs live at
  once; every run operation names its run and acts only on that run of this
  thread.
- **Host facts in every turn.** Each coordinator turn lists every live run by its
  id with each step's number, kind, state and helper run id, then the Project's
  playbook count. It never carries a title, an instruction or a result, so it
  does not mark the coordinator.
- **Waking.** After a host restart, and whenever a step of a live run changes
  while the coordinator is idle, the host wakes the coordinator through its
  ordinary wake path, under its hourly bound and the thread's wake switch; each
  wake is journaled as other coordinator wakes are. A change while the
  coordinator works waits until it is idle, and a change the hourly bound or
  the switch holds back stays queued and wakes the coordinator once it is
  allowed. A change is settled when its wake is decided, so one that lands
  while the turn starts waits for the next wake. A run's own wakes do not count
  against the rounds. Rationale: the rounds stop agents waking each other
  without end, while a run is finite (its steps times one plus their retries);
  counting its wakes would stop a playbook of the default 16 steps under the
  default 10 rounds with no word to the person, a limit with Strict off that
  protects no hard line.
- **Bounds are settings.** Steps per playbook (16), playbooks per Project (32)
  and bytes per step result (32,768) are settings with those defaults and no
  ceiling. They are a host-wide settings document of their own, journaled as
  `playbook.limits-set@1` on the `playbook-limits` aggregate and absent until
  the person sets them, not part of the agent run settings: the window decodes
  those when it starts, and nothing there needs these. The server reads the
  stored value on every save and result, never one sent with a call; lowering
  one keeps what is stored. A helper's result still cannot pass the most a
  helper may submit.
- **Fixed sizes and their reasons.** Each protects stored data or the turn's
  context, not a hard line: a name and a step title are at most 60 characters
  and a choice 256, because they are shown in a card and a panel row; step
  instructions are at most 4,000 characters, a result schema 8 KiB, a step's
  choices `MAX_QUESTION_OPTIONS` (20), an answer's reason 1,000 characters, and
  a failure's detail 240 with at most 16 field errors of 512, because each is
  journaled with every save or step change. An ask's timeout and a work
  step's `timeoutSeconds` are each at most a hundred years, so a deadline stays
  a timestamp the journal can hold.

Rationale: a coordinator already starts typed helpers; what a person lacked was
a way to keep a plan and see it resume. Journaling the plan and its results, and
leaving the running to the coordinator, keeps authority where it was: the host
never starts work the coordinator's agent did not start.

- **Refreshing the Playbooks dialog.** The window reads the list as soon as
  the dialog is visible and every five seconds while it stays visible. It skips
  scheduled reads during a read or command. A command cancels a pending read.
  On success the window reads the result when visible and ignores late answers
  from the cancelled read.
- **The person's side.** **Coordinator → Playbooks** in the
  pane header ([Workspace: Coordinators](workspace.md#coordinators)) and the
  contextual **Playbooks** control in Automation Center (for eligible named
  checkout coordinators in the window's authorized Projects, including linked
  same-thread checkout routines and coordinators without a schedule) open the same
  lazy dialog. It
  shows each live run and the Project's playbooks, and the person stops a
  run, answers or withdraws a waiting step, and deletes a playbook there, and
  stopping and deleting each ask first; the
  three limits sit in Settings › Orchestration. Its routes (`/api/playbooks`)
  take only a session acting as the person: a local window, which reads only
  the runs of a thread in a Project it holds, or a device the host's person
  paired, which reaches every active coordinator thread as it does the rest of
  the host
  ([Remote client authority](remote-client-authority.md#remote-client-authority-and-pairing)).
  An agent's grant session, a device another person paired, and any other
  session that does not act as the person are refused. Every command is
  journaled with the principal that sent it: the local person for a window,
  the device for a paired device. Opening the routes to a person-paired
  device is a ruling reported to the maintainer for veto (2026-12-09). The
  phone shows Playbooks runs, step statuses, waiting-step ask cards, Retry
  step, Stop run…, and Saved playbooks delete (`CoordinatorPlaybooksSheet.tsx`,
  `useCoordinatorPlaybooks.ts`); a paired browser acting as the host's person
  offers the same Playbooks dialog from a coordinator thread's toolbar over
  the authenticated remote session port.
- **Timeouts and retries** (maintainer decision, 2026-12-07). A work step may
  have `timeoutSeconds` and `retries` (default 0, no ceiling). `begin` journals
  the step's deadline; past it, the host records the step `failed`,
  `timed-out`, and the helper no longer completes it: only a running step,
  or one that failed because the output did not fit, takes a helper's output. The change wakes the coordinator, which may cancel
  the helper with `octant_agents` and begin the step again. The host cancels no
  helper itself. A failed step may be begun again until its attempts reach one
  plus its retries; past that `begin` is refused (`retries-used`) until the
  person grants one more attempt with **Retry step** in the Playbooks dialog.
- **An automation that starts a run** (maintainer decision, 2026-12-07). A checkout
  automation that continues in its coordinator thread may name one of the
  Project's playbooks (`playbookName`). The host accepts the name only while
  the thread coordinates and the Project keeps the playbook, whichever way the
  automation is saved or edited: the thread's own form (which takes the
  playbook's name as text, on a coordinator thread only), a coordinator
  agent's proposal (`playbookName`, under that tool's Plan and Strict rules),
  or Automation Center, where an edit keeps the name and the automation's
  detail shows it. An edit is checked when it names a playbook or moves the
  automation, so an automation whose playbook was deleted later can still be
  renamed or re-armed while its runs fail with their reason. At each run, after
  the automation's own checks, the dispatcher starts the run (journaled with
  `startedBy`, once per automation run, so a recovered dispatch starts no
  second run) and sends the automation's turn into the coordinator, naming the
  run by its id and step count, never by the playbook's name. If the thread
  no longer coordinates, the playbook is gone, or the thread or the turn is in
  Plan (hard line: Plan is read-only; Plan on the thread wins over the
  automation's own level), it sends nothing and the automation run
  fails as `playbook-not-started`. If the provider does not accept the turn
  after the run started, the host stops that run, journaled as the host's
  with the reason `stopped-automation-turn-not-accepted`, so no run is left
  that nothing drives; the automation's next run starts a fresh playbook run
  (a ruling reported to the maintainer for veto, 2026-12-09). A recovered turn
  that completed, or that the person interrupted, was accepted and may have
  begun steps, so its run stays as it is. A dispatch the host recovers after
  its playbook run started is recovered, not checked again: its turn is
  recovered and its run stays as it is, even if the thread has since entered
  Plan or stopped coordinating, so the refusals above apply only before
  anything started. The turn counts in the coordinator's hourly wake bound as any
  automation turn into a coordinator does, and every automation rule stays as
  it is ([Routines and the Automation Center](routines.md#routines-and-the-automation-center), "Follow-ups in the same thread").

## Questions and approvals

The main signal moves from "a thread finished" to "something needs you", and it
reaches the person through the coordinator they are already talking to.

- **Above the coordinator's composer.** A worker's pending approvals and
  questions are one card in the stack of cards that ask above its
  coordinator's composer, beside a child run's requests, with the worker named
  and an Open worker action at the foot's start; nothing that asks is drawn
  inside the composer ([Thread view](thread-view.md#transcript)). The person
  answers them there or in the worker; both answer the same request.
- **In the coordinator's thread view** (maintainer decision, 2026-11-14). Each
  pending ask also shows in the coordinator's
  transcript, naming the worker (which opens it) with the same
  answers the card above the composer offers. It is the same request through the same answer
  path, so answering it anywhere settles every copy. A row whose request
  leaves the list stays until the thread view closes and reads its outcome:
  what the person chose, when they answered in that row, or that it is no
  longer waiting, since the list does not say whether it was answered
  elsewhere or its turn ended. At most 12 settled rows stay, the oldest leaving
  first. The coordinator agent is never offered a way to answer it.
- **The person answers, not the coordinator.** A coordinator agent never answers
  a worker's approval or question. It can read the worker, ask the person with
  `ask-user`, and `send` the worker what the person decided, but a pending
  approval stays the person's. An [escalation](#worker-escalation) is the one
  request the worker addressed to its coordinator, which answers it with `send`.
- **In the worker's own thread.** What a worker escalated to the person is a
  question card in the stack above the worker's composer, the card its turn's
  own questions take, answered through the same command as its Needs you row.
- **Needs you.** A worker's request stays a Needs you row naming the worker and
  its coordinator, in Needs you and the
  Inbox, whatever the Show workers setting says: requests are never hidden.
- **Where the card and the rows come from.** The window's existing
  pending-requests read, filtered to the coordinator's workers in the window's
  thread list, so a window sees no request it could not already see. The card
  above the composer shows one request at a time with a choice between them;
  the thread view shows every one. A finished turn's decision
  stays in Needs you and the worker, since it is not the worker waiting.
- **On the phone.** A coordinator's waiting-worker bar presents one waiting
  worker's eligible approvals, questions, and person-addressed escalations at a
  time, with a way to the others and **Open worker**,
  reusing the existing mobile approval and question cards against the original
  worker request and device identity so the coordinator agent never participates
  in human approvals. Host, worker, request revision, pairing, and permissions
  are rechecked at answer time; offline, read-only, and protected credential or
  sign-in requests block inline mutation and direct the person to reconnect or
  open the originating worker safely without exposing secrets.
- **Host-derived progress line.** A coordinator's concise, timestamped progress
  line in the sidebar, Navigator, and mobile is derived solely from host and
  turn facts for human visibility and is never placed in the host's trusted
  coordinator roster.

## Seeing workers' subagents

A coordinator's Agents dock lists its workers, and its graph shows each
worker's subagents under it ([Workspace: Coordinators](workspace.md#coordinators)).

- **The workers come from the window.** The rows are the workers in the
  window's own thread list, with the state that list shows, so the dock names no
  thread this window could not already list. The coordinator's Workers panel
  reads the same list.
- **Their subagents come from one host read.** `GET
  /api/agent-runs/coordinator-graph` answers for one coordinator: per worker,
  that worker's child runs as facts (task, role, state, the route that ran it,
  effort, the runs it waits for, the run that started it, and the times it was
  requested and last changed), at most 24 runs per worker with the newest kept
  and truncation stated, for the roster's workers that are recorded in the
  coordinator's own Project, under the roster's bound. A worker with no runs is
  left out.
- **Who may read it.** A window that holds the coordinator on its Project, by
  the rule every read of a thread's child runs takes, and only while that thread
  reads as a coordinator. A window that does not hold it, a thread that is not a
  coordinator, and a thread that stopped coordinating are refused alike, with
  one message and before any worker's run is read.
- **What it never carries.** A run's reply, its result packets, its recovery
  text, its live conversation, and the version a control needs. Those stay with
  the worker thread's own reads, which a window gets only by holding that
  worker, so a card opens the worker and offers no control. The host does not
  load a reply to build the answer.
- **The agent sees none of it.** The read serves a person's window. It is not a
  tool, it is not offered to the coordinator agent, and it adds nothing to a
  turn, so it cannot mark the coordinator.

Rationale: a child run's summary carries its full reply, which is why a window
may read one only for a thread it holds. Workers are almost never open beside
their coordinator, so that rule alone leaves the coordinator's picture empty
below the workers. The task of a run is text its worker's agent wrote, as a
worker's title is, and the window already lists that; what the worker found
stays behind the worker. Reading facts through the coordinator is the smallest
widening that shows the orchestration (maintainer request, 2026-11-11).

## Delegation preview

Both named coordinators and permanent Project conversations present a
**Delegation preview** above the composer whenever workers are
proposed for approval, an automatic-start routing record is available, or a
first-turn replacement model requires consent.

- **Strictly read-only inspection.** Expanding, collapsing, or inspecting the
  Delegation preview never launches a worker, creates a checkout, consumes a
  start, or calls a model.
- **Exact scope and separated earlier spend.** Each proposed assignment shows
  its destination Project, approved folder or checkout, branch base (or
  prerequisite branch), role, provider and model, selection reason, effective
  starting access, destination restrictions, and recorded prerequisites, making
  parallel immediate starts and prerequisite-gated assignments distinct. Spend
  and results from earlier completed workers stay separated from the proposed
  assignments, keeping provider-reported charges, API-equivalent usage, and
  unpriced usage distinct. Unpriced usage is never counted as `$0`.
- **No cost stated for work that has not run.** The preview gives no figure for
  a proposed assignment, for the plan, or for a replacement model. The host
  cannot know how long a worker's conversation will run, and a figure built
  from an assumed size is the same for every task of that size, so it reads as
  knowledge the host does not have. The cost of this choice is that a person
  approves without a number. Spend ceilings are the limit and apply at
  dispatch, and what earlier workers recorded is the guide (maintainer
  decision, 2026-12-29).
- **Eligible pre-approval edits and host versioning.** Where policy allows, the
  person may adjust a proposed assignment's model or starting access before
  approval. Every proposal revision is versioned and revalidated on the host
  (`edit-planner-work-proposal`) before approval or dispatch. The access choice
  sets a level and nothing else. Plan is the read-only level and is offered
  under its own name; Strict is a separate protection, so no level is named
  for it and choosing a level never changes it. A proposal carries no Strict
  of its own and the host stamps none on a worker it starts: the worker
  resolves Strict for itself from its Project and Settings
  ([Strict](approvals.md#guardrail-levels-and-strict)), so a proposal made
  while Strict was off cannot start a worker with Strict off after someone
  turned it on. Incompatible
  choices (such as Plan on an editing assignment), stale
  revisions, unavailable models, fixed-level locks, Project ceilings, and
  independent review rules are refused and explained clearly before approval.
- **Hold, resume, and safe batch dispatch.** The person may hold the plan for
  review (`hold-planner-work-proposal`), resume it
  (`resume-planner-work-proposal`), approve eligible assignments together
  (starting immediate ones in parallel and queueing prerequisite-gated ones via
  `queue-planner-work-proposal` without creating their threads yet), or review
  and decline individual proposals. The host rechecks grants, scope,
  availability, capacity, spend limits, and dependencies before dispatch,
  reporting partial outcomes cleanly so retries never create duplicate workers.
  A queued assignment starts as the person approved it: at that level, on the
  model the preview showed (the coordinator's model at approval when the
  proposal names none), and without the coordinator's auto-approve, exactly as
  an assignment approved to start at once. A prerequisite that reopens while
  the host dispatches leaves the same queued assignment waiting.
  A person can decline a queued assignment until the host begins creating its
  worker. The decline and the cancelled start are one journal transaction.
  Hold does not apply, since it exists for a proposal nobody has approved yet.
  While the worker is being created the host refuses the decline and points
  at the worker instead. The hard line is that the record never reads
  declined for an assignment whose worker started. Once that worker exists
  the proposal reads as confirmed with it, the same as one approved to start
  at once. A worker that exists was started, also when its first turn was
  refused and when the host stopped before it recorded the start. The worker
  of a queued assignment takes the proposal's id. When the assignment went back
  to the person and was queued again, its worker takes the id of that queued
  start, because the earlier try may have left a worktree behind. The host finds
  the worker by either id. On its next sweep the host records such a worker before it looks
  at the roster, the spend ceiling or the proposal record, by whether its
  first turn began. A first turn that did not begin blocks the start and
  tells the coordinator. A decline that arrives before that sweep is
  refused, and so is one from a view that has not refreshed.
  A proposal counts toward the hourly start limit when the coordinator makes
  it. Starting its queued worker is not held to that limit again and holds no
  hourly place. The worker it creates counts among the workers created in
  that hour, like any other, so a start in a later hour counts toward the
  coordinator's own next starts then. A ready approved assignment waits while
  the coordinator's running workers are at the open-worker limit or its spend
  is at the ceiling, also when either is reached between the host's check
  and the start, and starts on a later sweep when there is room. It waits
  the same way while its Project is archived and starts once a person
  restores the Project. An agent can archive a Project with Strict off, and
  that must not drop work a person approved. It needs a
  free place among the running workers only, so queued assignments never
  hold one another up. Approving is refused once running and queued workers
  together reach the limit. Any other refusal blocks the assignment with its
  reason, and the person can decline it. A direct approval of a worker whose
  earlier work is a proposal with no worker yet answers that the work is not
  done, and one whose earlier proposal was declined names it. A direct
  approval looks up threads and proposals only, so earlier work named by its
  place in the queue still reads there as a name it does not know. Queueing
  the approval instead resolves every name.
- **Automatic-start read-only record.** Under Start without asking, recorded
  routing decisions and actual destinations appear in a read-only
  **Delegation record** without pausing work, adding prompts, or permitting
  retroactive edits.
- **First-turn fallback review.** When a worker's first turn fails with an
  availability error before any output, reasoning, tool call, or edits and the
  next eligible replacement model requires approval, the host creates a
  versioned fallback review (`POST /api/code/coordinator/fallback/commands`)
  showing the affected worker, unavailable model, proposed replacement, and
  reason for consent. Each pending offer shares the
  15-minute in-memory prompt lifetime and expires (`superseded`) after 15
  minutes so stale offers cannot start later. On approval, the host atomically
  reserves the decision before moving the worker (so concurrent approve and
  decline never both succeed), revalidates live role membership, model
  availability, and active non-Done coordinator and worker eligibility, and
  suppresses duplicate approvals or retries once a fallback is already running.
  If moving the worker to the replacement model succeeds while starting the
  replacement turn is temporarily refused (for example by turn admission or a
  spend ceiling), the host preserves recoverable post-move state so retrying
  the approval starts the turn cleanly once ready. A failed turn that already
  produced edits routes to worker recovery in **Workers -> Graph** instead.
  A worker is never left on a model nobody agreed to. When an offer that
  already moved its worker is declined, expires or ends for another reason,
  the host puts the worker back on the model it failed on. It does so only
  for an untouched worker, one still on the offered model with the failed turn
  as its latest. Anything else means a person or a turn has taken the worker
  on. It is theirs, it stays where they are using it, and no new offer is
  made for it. An offer made before then stays listed until its fifteen
  minutes are up, and approving it is refused. A change a person makes while
  the host is moving the worker back counts the same way, and the host
  reports no error for it. A graph read ends an expired offer and moves
  nothing, and the next sweep moves the worker. When the host moves a worker by itself and
  then starts no turn, it puts the worker back at once. If a setting has begun
  to ask first, the offer is made with the worker back where it failed. If the
  start was refused, the start becomes an offer a person can approve to retry,
  since the watch that would have tried again is over. Putting a worker back
  is not a new choice of model. The host therefore does not ask whether that
  provider is ready first, since the provider being down is why the worker
  left, and it gives the worker back the model options it ran with. This
  holds only for the exact reverse of the worker's last recorded model
  change, and the Project's provider policy is still checked. If the change
  back is refused all the same, the review says the worker is still on the
  replacement and the host reports the error once. Offers live in memory, so the
  one case a restart can leave moved is a replacement a person approved whose
  start was refused, and that person agreed to the model.
  A move a person approved is journaled as that person's, and the host's own
  moves as the host's. A running offer follows its turn. It stays running
  while the turn runs or waits on a question or a usage limit, reads
  completed when the turn ends, and ends with the reason when the turn fails
  or is stopped. A later turn on the worker ends it too. Approval skips the
  models the worker already failed on when it looks for a better choice, as
  the automatic path does. Without that an offer could not be approved once
  the failed provider's five-minute down mark cleared inside the offer's
  fifteen minutes.

## Live worker dependency graph

Both named coordinators and permanent Project conversations offer their workers
as a list and as a graph (**Workers -> Graph**). The graph can fill the pane, and
returning preserves both the selected assignment and any unsent composer
draft. It shows workers. The agents a worker started are in the
Agents dock ([Seeing workers' subagents](#seeing-workers-subagents)).

- **Recorded facts only.** `GET /api/code/coordinator/graph` returns a
  read-only snapshot built strictly from host-recorded assignment facts
  (proposals, durable staged starts, created workers with recorded
  `coordinatorAfter` links, earlier spend, fallback reviews, and `Done when`
  evidence). Directed prerequisite edges (`prerequisite -> dependent`) come
  exclusively from recorded `after` facts and are never inferred from
  names, launch order, timestamps, or ownership. Opening, navigating, or
  refreshing the graph starts no work.
- **Stable identity and clear states.** Every assignment keeps a stable
  `assignmentId` as it moves from `proposed` or `held` to `queued` (no worker
  thread yet) to a dispatched worker (`working`, `needs-you`, `blocked`,
  `failed`, `cancelled`, `finished`, `in-review`, `settled`). Waiting reasons
  explicitly distinguish missing, failed, or archived prerequisites from
  worker capacity waits. Failed and cancelled branches stay visible without
  hiding unrelated work.
- **Recovery and original authorization.** Selecting a node inspects its
  destination, model, access, status, waiting reason, and recorded links.
  Pending permission or input requests reuse the original request path so
  answering settles only that decision while the host alone admits subsequent
  queued assignments. Failed turns with partial edits offer direct diff
  inspection and a follow-up prompt to the same worker preserving earlier
  edits. Blocked assignments whose prerequisite was archived offer **Open
  plan** without offering to retry the archived worker.
- **Privacy, accessibility, and completion evidence.** Viewer reach is enforced
  per Project: restricted destinations and worker content are redacted, and
  disconnected or stale reads are labeled honestly. What decides is the
  Project a worker lives in now, not the one it started in. A worker moved to
  a Project the viewer cannot reach is hidden as a whole. Its node stays as
  a restricted placeholder that keeps the shape of the graph. Its automatic
  start record and any replacement-model offer for it are left out, because
  they name its title, models, provider, role and access level and have no
  form that says nothing. The conditions that name it and its share of
  earlier spend are left out too. A condition on a thread that left the coordinator's Project
  shows neither its title nor its pending request. Every status and directed
  edge has text equivalents alongside full keyboard navigation, in a
  narrow pane too. `Done when` conditions are shown with links to their matching worker and original PR/check or settlement evidence.

## Model roles

Workers pick their model from the model roles in Settings, which a Project
may override per role and a coordinator after it (maintainer decision,
2026-11-15; see [Model endpoints: Model roles](model-endpoints.md#model-roles)
and [A coordinator's own choices](#a-coordinators-own-choices)): Planner,
Scout, Quick edit, Builder, Hard problems, Reviewer, Sees images and Small
jobs, each a list with a main model and fallbacks, and two choices per role,
**Ask before using** and **Continue on the fallback if the model stops**.
Choosing by task and size, falling back at the start, borrowing the next
tier, asking before a role, and continuing a running worker on the fallback
are built ([Choosing the worker's model](#choosing-the-workers-model),
[Running workers](#running-workers)), and Sees images describes an image for
a worker whose model cannot read one
([Architecture: Sees images](provider-runtimes.md#sees-images)).

## A coordinator's own choices

A coordinator a person made keeps its own choice of models and flows, over the
Project's and Settings' (maintainer decision, 2026-12-23). The dialog that
edits them is described in
[Review flows: A coordinator's own choices](review-flows.md#a-coordinators-own-choices).

- **What it keeps.** One field on its own thread record, `coordinatorChoices`:
  per model role either nothing, which uses the Project's list, or its own
  ordered list of models with their reasoning levels and the role's two
  choices (**Ask before using**, **Continue on the fallback if the model
  stops**); **Review flows**, the Project's or **Off**; and **Default flow**,
  Settings' default or one flow by name. A part left out follows the Project,
  a role is kept only with a model in it, and a record with no part left
  stores nothing, so a coordinator that returned everything to the Project
  reads as one that never chose and journals written before the field replay
  unchanged.
- **Which models.** Only models Settings lists for the same role, as a Project
  may. Anything else is refused and names the model and the role ("`<model>`
  is not in Settings for `<role>`. A coordinator can use only the models
  Settings lists."). The dialog says it under that role and offers **Add in
  Settings too**. Every change is checked whole, as a Project's is, so a later
  change also answers for a model Settings has dropped from the role since. A
  host with no model roles lists no model, so only the flows choices can be
  kept there.
- **Who reads them.** A worker's start, a helper of the coordinator and a
  helper of its workers read the coordinator's list for a role first, then the
  Project's, then Settings'
  ([Model endpoints: Model roles](model-endpoints.md#model-roles)). `modelRole`
  on `delegate` and the readiness `capabilities` reports take the same order.
  The same order holds for a worker's restart after a failed first request,
  its move to a fallback, **Use Builder instead** and the role card. A worker
  finds its coordinator by the lineage the host recorded. The Project's policy
  and data rules judge each model whichever list it came from. The harness's
  own calls in these threads (the advisor, a thread's own model stopping) keep
  reading the Project's choice and then Settings'.
- **Flows.** With **Review flows** **Off**, no flows block is sent to the
  coordinator or to a worker it started, and `flow` on its `start` is refused
  ([`flow-unavailable`](#a-workers-review-flow)). Its **Default flow** is the
  flow its block marks as the default; where no flow has that name any more,
  the block marks Settings' default. A `start` that names no flow still gets
  none: the default is what the coordinator is told to reach for, and the host
  applies no flow the agent did not name.
- **Who may change them.** A person, from a local window on the host or a
  device the host's own person paired, with
  `set-code-thread-coordinator-choices` under the thread's expected version.
  The command carries the choices whole and replaces the stored ones. An agent
  tool, a routine and any other remote client are refused, as is a stale
  version, and a change that leaves the choices as they were journals nothing.
- **Which coordinators.** The Project conversation and a designated planner
  keep none: the Project's choice per role is already the Project
  conversation's own, and a planner holds no bounds of its own either. A
  change there is refused with its reason ("The Project conversation keeps no
  model routing of its own. It uses the Project's." and "The thread that surveys
  the board keeps no model routing of its own. It uses the Project's."), as it
  is on a thread that is not a coordinator ("Only a coordinator thread keeps its
  own model routing."). A coordinator that is designated planner afterwards reads
  none while the designation lasts, and neither do the workers it starts.
- **Stop coordinating drops them.** The choices go with the role, in the same
  `thread.updated@1`. Its workers keep their lineage and read the
  Project's lists and flows from then on, and making the thread a coordinator
  again starts with none.
- **The menu.** **Model routing…** in the pane header's **Coordinator** menu
  opens the dialog for this coordinator and returns focus to the menu's button
  when it closes; **Edit in Settings** closes it and opens Model
  roles. On a designated planner the item opens the same dialog read-only. The
  Project conversation's **Coordinator** menu has that
  item, which opens it read-only for the Project's own choices, and **Limits
  and Done when…**. After
  **Stop coordinating** the menu, the item and an open dialog are gone.

Not built: the choices on a folder Project's coordinator, and changing them from
a phone or the CLI.

## Not in this design

- The coordinator role itself grants no authority to stop, steer, complete,
  settle, archive or delete a worker. The ordinary thread action rules apply.
- Moving the coordinator between computers or designating the role and
  changing its start setting from a phone or CLI.
- A Canvas that collects a person's choice and returns it to the thread; inline
  questionnaires through `ask-user` cover choices in the thread.

## Verification

When this is built, the tests that matter are the authority edges: `start`
refused for a non-coordinator, a worker, Plan, and a profile without
`octant_threads.start`; the level ceiling and, under Strict, the Full access cap for a marked coordinator; **Propose for approval** creating nothing until a person confirms;
the start setting and the role refused from an agent, a routine, and a device
the host's own person did not pair; a marked coordinator's worker starting marked, and a mark that cannot be
journaled refusing the start; the open-worker and hourly bounds; state notices
not marking the coordinator; the hop count stopping a coordinator and worker
after the round bound; a worker's change while the coordinator works, or while
the hourly count, the rounds or the switch holds the wake back, waking it once
when it may be woken, and not at all once the coordinator read that state itself,
the worker works again or the coordinator's turn was stopped; the advice to end
the turn standing only while such a wake would come; the wake naming its worker from the host's own state, and
naming none for a playbook run, a staged start or a computer that is gone; and, under Strict, a coordinator's own write, shell, and Git actions refused by the read-only gate. For the model choice: every hard rule, the size
map, an empty role using Builder, a Project's role beating Settings, a retry
climbing and never dropping, borrowing and the lower-tier flag, a review
avoiding the reviewed provider, an override without `why` refused, a named
model refused with its reasons, nothing outside the roles ever returned, raw
ids refused once roles exist and today's model with none, an ask-first role
proposing under Start without asking, the choice journaled without the
prompt, a usage-limited main model starting the fallback with its reason, a
first request that failed before any work moving the worker, the marks
expiring after 5 minutes, a reached reading with no reset capped at 5
minutes, and the role card not marking. For a review flow on a start: the
Build role standing in for the role `size` picks with no `why`, a retry
climbing above the worker it retries and never below the Build role, an
explicit role still needing `why`, the name journaled on the worker as
Settings spells it and carried by a proposal whose card is unchanged,
`flow-unknown` listing the flows, `flow-unavailable` for a linked worker, a
review and a Project with flows off, a wire command that carries a flow
refused, and older journals without the field replaying unchanged. For a
coordinator's own choices: the order a role's list is read in (the
coordinator's, the Project's, Settings') at a worker's start, for a helper of
the coordinator and for a helper of its worker; a model Settings does not list
refused with the role named; the change journaled under the expected version
and refused when stale; an agent's grant, a routine, the host's own actor and
a remote client that is not the host's paired person refused; the Project
conversation, a designated planner and an ordinary thread refused; **Stop
coordinating** dropping the choices and its workers reading the Project's
again; **Off** sending no block to the coordinator or its worker and refusing
`flow`; the block marking the coordinator's default flow, and Settings'
default where that flow is gone; a creation command that carries the choices
refused; and journals without the field replaying unchanged. For a running worker: a usage limit
or outage mid-run moving it to the next model with one host turn under the
ordinary admission; the box off, a person's model, a person's thread, a
coordinator and a thread at rest never moved; the end of the list pausing
with no loop; and the `continued-on-fallback` notice not marking. For the workers' subagents: the graph read
refused for a window that does not hold the coordinator and for a thread that is
not a coordinator, before any run is read; and its answer carrying no reply,
result, recovery text or version. For where workers appear: with Show workers off no worker
row is listed in the sidebar and no worker card on the board, while the
coordinator row's counts and the Needs you rows still carry every request; with
it on, rows and cards carry the worker mark; a Project's choice beats Settings;
the Workers panel's sections and row opening; a transcript card following the
worker's live state; and an open worker not being added to the sidebar. Rendered
checks cover the sidebar section, the Workers panel at desktop and phone width,
the worker requests card above the composer, the worker request rows in the
thread view, and the dock's worker rows and
graphs. For escalations: each kind asking whom it should; a request passing on
when the coordinator is busy, past its bounds, switched off, stopped or ends its
turn without answering; each way it closes, and the ones that do not close it;
an answer sent through the host's own message queue closing one of several
requests, waiting out a running turn, removed, on hold, behind a stopped turn,
across a restart and after an import; a coordinator's queued message counting
by what it knew when it wrote it;
replay after a restart at every step; the words kept out of the roster, the
alert and the milestone events; a window that does not list the worker shown no
row; an agent refused the person's answer; and the worker never read as
Finished, alerted as complete or settled by the host while it waits. For host-checked done-when conditions: strict decoding of the closed
set and rejection of unknown/duplicate/oversized items; waking the coordinator
with only the unmet items under backoff and wake bounds; surviving host
restart; stopping checks once all items hold or the condition is cleared; never
starting a worker; refusing non-person principals; replaying older journals
without the field alongside updates that set and clear it; and component tests
for viewing, adding, removing, and clearing items in the coordinator controls.

### Model decision evaluation

Use `coordinator:eval` when changing coordinator instructions or the threads
tool. It compares the same synthetic cases on two checked-out revisions:
answer a status question, leave a worker to finish without waiting for it,
start two separate assignments, and send a revision to the worker already
assigned. The named coordinator cases exercise these
decisions with explicit requests. The Project conversation cases ask a
question about work in progress, request two pieces of work without telling
the model how to delegate, and revise an assignment by title. Each checkout assembles its own roster,
orchestration block, and registered threads tool through the production
coordinator service, instruction store, and tool registration. This exercises
the coordinator inputs through an OpenAI-compatible adapter. The runner
uses each checkout’s help response and validates worker starts with that checkout’s
contracts. It simulates list, start, and send replies, including per-recipient
send receipts. Project conversation cases carry the roster instructions
from the checkout's Project conversation path. A revision without that path
reports those cases as unsupported with zero samples. The other revision can
still run them, and a pass-rate delta requires completed samples on both sides.

The Project dispatch score checks that each confirmed worker’s title is paired
with its returned reference in the recap. A list item, heading, or worker label
can supply the title before a separate reference field. The field takes
precedence over mentions in the description. When a worker’s title has one
reference in prose, a caption at the same indentation or farther left can
start the next entry. A more deeply indented dependency note stays with its
worker. The recorded start actions show
what the model actually assigned when recap wording affects a score.

Prepare two clean, separate Git checkouts and run `bun install --frozen-lockfile`
in each. Copy `coordinatorEvaluation.ts` and `coordinatorEvaluationInput.test-support.ts` from
the evaluator's `apps/server/src/coordinator/` into that same directory in each
checkout. The runner checks that both copies match. Older revisions need the
production interfaces those two files import.

Start a local tool-capable model with an OpenAI-compatible chat completions
endpoint on `127.0.0.1`. Use the same server and model settings throughout. From
the checkout with the evaluation command, run:

```sh
bun run coordinator:eval "$baseline" "$candidate" \
  http://127.0.0.1:19373/v1/chat/completions qwen3-4b-q4 2 > comparison.json
```

The optional final argument supplies synthetic orchestration text for both
revisions. The default asks the coordinator to answer status questions from
the roster, give independent assignments to separate workers, and send
revisions to the assigned worker. The runner accepts only loopback endpoints.
Use a local inference server for zero-cost runs. A loopback proxy to a billed
service requires explicit approval before use.

The JSON report records both SHAs, SHA-256 digests of the assembled case inputs
including tool metadata, model request settings, observations, and per-case
pass rates. A start is matched to its assignment by a keyword in the title, falling back
to the brief when the title has no unique match. A Project conversation's
dispatch reply must pair each confirmed worker’s title with its own reference.
A send must name the exact
recipient and include the requested color and button. Both “primary button” and
“primary action button” identify the target. Refused calls fail the score.
A direct answer needs text and no decision tool calls. List, help, and successful reads of fixture workers are allowed in all cases.
A read returns the worker’s title and state with an empty transcript. The score measures delegation decisions. Pass rates count
completed samples, and the delta is candidate minus baseline. Read errors and
incomplete counts alongside the rate. Either makes the comparison command
exit nonzero. Use the normal server tests for offline fixture, assembly, and
scoring verification.

The example used [llama.cpp b12774](https://github.com/ggml-org/llama.cpp/releases/tag/b12774)
and [Qwen3-4B Q4_K_M](https://huggingface.co/Qwen/Qwen3-4B-GGUF), with model
file SHA-256 `7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5`.
On the inference host, launch the server with:

```sh
llama-server --model Qwen3-4B-Q4_K_M.gguf --alias qwen3-4b-q4 \
  --host 127.0.0.1 --port 19373 --jinja --ctx-size 4096 --parallel 1 \
  --chat-template-kwargs '{"enable_thinking":false}' --reasoning-budget 0
```

## Coordinator and planner threads

**Coordinator threads start and direct worker threads.** A person may make a
checkout thread a coordinator: a long-lived thread whose own actions follow its
thread's level outside Strict and are read-only under Strict (maintainer
decision, 2026-11-25; built;
[Coordinator threads](#coordinator-threads)),
which starts worker threads without asking (or proposes them, when the person
restricts that globally or per Project), messages them, receives their state,
and brings their requests to the person. Its wake, round and start bounds
are per-coordinator settings with defaults of 30 wakes an hour, 10 rounds and
60 starts an hour, and the person may fix the workers' level when creating the
coordinator at a local window or a device the host's own person paired (built for that device; maintainer decision, 2026-11-13), Full access included; a mark on the coordinator
does not lower a fixed level (maintainer request, 2026-11-12). The planner below is now a
coordinator whose starts always need approval: the designated planner's turns
take the coordinator's roster and, under Strict, its read-only gate, its `start` proposes through
the planner's proposal path whatever the start setting, and designation also
refuses a worker, or a coordinator past the number the Project allows. The checkout navigation and
bootstrap reads carry `plannerThreadIds`, derived from the designation, so the
renderer lists the planner among coordinators. The board read leaves the
planner out like any coordinator, so the planner's own `board` read no longer
lists its card. A worker's model comes from the person's model roles once
Builder has a model: the coordinator names the task and size (or a role or a
role-card handle with a reason), and the host chooses with the pure
`chooseWorkerModel` policy, passing over models that are signed out, down, at
a usage limit, disallowed by Project policy or data rules, or without proven
tools; it falls back down the role's list, borrows the next tier's list when
all are unavailable, journals the choice on the worker's record, refuses raw
provider and model ids from the agent, and turns a start in an ask-first role
into a proposal. With no roles set up, a worker starts on the coordinator's
own model as before. Availability marks (5 minutes after an availability
failure, or until a usage limit's reset) are host memory fed by the shared
runtime-event tap, and a worker whose first request failed before any work
starts again on the next model. A running worker whose model stops on a usage
limit or an outage continues on its role's next model under the role's
**Continue on the fallback** setting
([Coordinator threads: Running workers](#running-workers))
(maintainer decision, 2026-11-15). The rules are in
[Coordinator threads](#coordinator-threads).

**A board survey is a coordinator designation.** A person can designate
one checkout thread of the Project to survey its board and propose work. Every
start needs approval, whatever the ordinary worker start setting. The designation
is independent of the Project conversation and the Planner model role.
The existing planner identifiers remain in storage and on the wire. The
server, contracts, domain policy (`@octant/domain/code-planner-policy`), and
client-runtime transport implement it. On the checkout Project overview,
**Board survey** lets a person choose an
existing same-Project thread (**Use this thread**), inspect proposals, approve or
decline them, and end the designation (**Stop using it**). Designation is the word
of the code and of these documents, and never of the screen or a refusal
([the app's words](../../DESIGN.md#voice-and-words)). A paired
browser and phone approve or decline a coordinator's proposed worker as it was
asked for (a new managed worktree from the coordinator's base branch, on the
named provider and model, at the requested level), journaled as the device;
CLI designation or resolution are not added. The rules are:

- **Routes.** `GET /api/code/planner/:projectId` returns the designation, its
  version, and the proposals; it needs only the authenticated window's access
  to that Project. `POST /api/code/planner/commands` (designate or undesignate)
  and `POST /api/code/planner/proposals/commands` (confirm or decline) accept
  only the host's own person (`operationInitiator === "user"` and not an agent
  grant session), which covers a local window and a device the host's person
  paired while refusing agent grants and unproved devices. Every command
  carries the expected aggregate version, and a stale one is refused, never
  merged. A body cannot supply window identity.
- **Designation.** Only an active checkout Project, one planner per Project, and
  only a non-archived thread of that same Project. Designating while one is
  designated refuses, even for the same thread; undesignate first.
- **Agent tools.** The planner reads its board with the `board` operation of
  `octant_threads` and proposes a task with `octant_offer_side_task` and target
  `board`. Both are offered only to the currently designated planner thread,
  and both re-resolve the designation on every call, so an undesignation takes
  effect mid-turn. The board read is the same server read-model the board UI
  queries, scoped to the planner's own Project, with no GitHub call, at most
  100 cards with truncation stated; its cards are text agents wrote, so a read
  marks the planner as having read outside content (source `octant_threads`).
  A board offer maps the side task's title, reason, and prompt onto the
  proposal's title, rationale, and intent; the tool's schema states the tighter
  of each pair of bounds (title 80, reason 280, prompt 4,000 characters), and
  the planner service decodes the proposal's own bounds again. A proposal
  executes nothing: it is journaled as pending (at most ten unresolved per
  Project) with the planner thread as actor, and is not a side-task card, so
  the side-task cap of five does not apply. Neither needs an approval or
  passes the checkout posture gate, because neither touches the checkout. A
  non-empty profile allowlist must name `octant_threads.board` for the board
  read and `octant_offer_side_task.board` for board offers: each was a tool of
  its own a profile could leave out, and folding them in must not hand an
  existing allowlist either.
- **Resolution.** Only a person confirms or declines. A confirm creates its
  thread through the ordinary checkout creation command, inside the proposal's own
  Project only; the planner has no creation authority of its own.
- **Review and execution.** The overview shows the proposal's title, exact
  intent, rationale and current status. **Review and approve** opens the ordinary
  checkout creation controls for provider/model, checkout and access, with the Project
  and proposal text fixed, under a heading that names the decision. **Approve and start described task** sends the current
  proposal version and ordinary creation command, then starts the exact intent
  as the first message only after confirmed creation, through the normal thread
  authority path. An unavailable selected provider prevents approval. Created
  tasks remain reachable from the proposal; a failed first turn remains on its
  created task with the prompt and refusal for explicit recovery.
- **Freshness and uncertainty.** The overview refreshes proposals and designation
  on entry, reconnect and after decisions; disconnected, failed or stale review
  state cannot submit another decision. Commands use the displayed aggregate
  version and never retry automatically. Before ordinary creation awaits, the
  host journals a `creating` attempt with the exact submitted thread id on that
  proposal's aggregate. This versioned admission belongs to one attempt across
  windows and host restarts; a second confirm or decline cannot overtake it.
  Reads and decision replies have a thirty-second wait bound; a timeout does not
  prove cancellation. The renderer writes and verifies that attempt's id and
  expected version in session storage before dispatch, retaining it across
  review close, remount and reload. Missing storage makes approval unavailable.
  A missing task, a fresh pending proposal or declined status never proves that
  a previous creation ended, and never releases an unknown attempt.
  The host may record `failed` only from a trusted built-in creation refusal
  before its worktree-commit or plain-thread-journal boundary was entered. A
  typed pre-boundary refusal permits an explicit repair retry after a newer
  authoritative proposal version; generic, custom-service, post-boundary and
  final-append failures retain `creating`. The observer is host-only, never a
  wire assertion. Restart with no stored task remains uncertain. A stored
  same-Project task may repair the proposal linkage, but that observation returns
  no creation/first-turn permission. The renderer reads only the retained task
  id and offers inspection; a refused or uncertain response never starts a
  provider turn or submits a replacement. Only a matching confirmed response
  enters the ordinary first-send path. Admission/failure facts carry bounded
  metadata, not raw provider errors. The list bounds rendered history to fifty
  proposals, pending first.
- **Coordinator voice briefings and follow-ups.** Spoken status briefings
  (`packages/domain/src/coordinatorVoicePolicy.ts`,
  `apps/server/src/coordinator/coordinatorVoiceBriefing.ts`, and host routes
  `POST /api/speech/coordinator/briefing` and
  `POST /api/speech/coordinator/follow-up` exposed to host windows via the call
  panel's **Brief me** control and spoken follow-up commands) read strictly from
  linked, active-grant, caller-visible checkout (`coordinatorService`) and folder
  (`workCoordinatorService` + `linkedWorkers`) workers across permitted
  Projects, disambiguate duplicate worker titles with Project and short ID,
  report stale or disconnected hosts honestly, suppress duplicate announcements
  across views or reconnects via evidence keys, never mark items read as a side
  effect of sampling, and expose inspectable source links to worker threads
  (including workers with waiting approval cards, without switching the active
  call target).
  Spoken follow-ups reserve utterance IDs synchronously before dispatch, record
  uncertain receipts on thrown send errors, resolve strictly within authorized
  scope, and refuse with zero side effects on ambiguous names, external or
  revoked workers, target drift after resolution, Done threads, spoken approval
  attempts for waiting cards, or uncertain prior delivery receipts. Where the
  worker was found but takes no message for now, the refusal says so
  (`mayResend`), and the call keeps the words on screen to send again or discard.
