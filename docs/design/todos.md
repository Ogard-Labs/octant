# To-dos

This topic specification owns the person's own to-do list: what a to-do holds,
where the list lives and who may change it, how devices and computers paired
with the list host see the same list, how tags and Projects attach to a to-do,
how a to-do is handed to an agent, and the Notebook destination. Architecture
owns the boundaries it builds on: the journal and projections
([Persistence](../architecture.md#persistence)), the rule that hosts never
trust each other and that mutations name one destination
([Security and authority](../architecture.md#security-and-authority)), bindings
and Projects ([One thread](../architecture.md#one-thread-and-its-bindings)), and release
scope ([Current Release Boundary](../architecture.md#current-release-boundary)).
[Linked computers](hub-and-spokes.md) owns links between computers; [Workspace](workspace.md) owns the icon rail and pages.

**Status: approved design 2026-11-14 (maintainer decision); built for paired devices.**
The list on one host is built: its events, the list rebuilt from them, the
`/api/todos` read and command routes, version-checked edits, and the refusals
for every caller but the person. The Notebook destination is built on that host:
the page, quick add, filters, editing in place, reordering, the sidebar row and
its badge, and New to-do in the command palette and on a shortcut. Start is
built for this host's and paired computers' Projects and text threads: the draft with its source, the link,
Link again, the thread state on a row, and Tick off. While the list, quick add, a to-do draft
or its sidebar badge is in use, a window reads the list on the host's
`todos` change notices and every 30 seconds while visible. Closing the last
of those views stops the reads and any paired list wait. Restoring a saved
draft checks its source on demand. The local list host choice follows change
notices without a periodic read while the list and Settings are closed.
Settings › Data & storage › Keep
to-dos and notes on is built: this host, or a computer this window is paired with, saved
on this host and refused once this host keeps a to-do. A window reaches a list
on another computer through its own pairing with it, shows the last list
read-only when that computer cannot be reached, and keeps quick adds as
unsent drafts on the device. A new list stays on this computer until the
person chooses another directly paired computer. Windows on paired computers follow bounded, cursor-based list-change
notices; reconnecting or a restarted host triggers a fresh read. Start uses the
ordinary draft composer with the Project host's own clients and creation checks.
Physical two-computer runs remain maintainer live checks. The phone
screen is built: Inbox › To-dos lists the connected computer's open and done
to-dos, adds one with quick add, ticks one off or opens it again, and starts a
thread from one.
[Delivery plan](#delivery-plan) lists the order of work.

## Outcome

A person keeps the things they mean to do in one place, beside their threads.

1. They add a to-do in a few seconds from any window, phone or browser.
2. They attach it to one or more Projects and give it their own tags.
3. They filter the list by Project, tag and state.
4. When they are ready, they press Start: the to-do becomes a thread in the
   right Project and mode, and the to-do shows that thread's state.
5. Every device paired with the chosen list host sees the same list there.

**Not in scope:** sharing a list with other people, syncing to-dos with an
issue tracker or forge (GitHub and Linear keep their own surfaces), due dates
and reminders, and any Octant-operated service.

## Terms

| Term      | Meaning                                                                                                               |
| --------- | --------------------------------------------------------------------------------------------------------------------- |
| To-do     | One item the person wrote: a title, optional notes, Projects, tags, a state, and links to the threads started from it |
| List host | The one host whose journal holds the person's to-dos. Every device and window reads and changes the list there        |
| Started   | A to-do with at least one linked thread that the person has not yet ticked off                                        |

"Task" already names the agent's own
list in a thread's Tasks panel, and side tasks an agent offers. The person's
list is called **To-dos** everywhere, in copy, routes, events and code, so the
two never meet in one word. The place that holds the to-dos, notes and prompts is
**Notebook** (maintainer request, 2027-01-01).

## What a to-do holds

- **Title:** the person's text, at most 280 characters, one line.
- **Notes:** optional, at most 8,000 characters, plain text.
- **Projects:** zero to eight links, each `{ hostId, projectId }` plus the
  Project's name as last seen, so the row reads when that host is
  unreachable. A link is a pointer; it grants nothing on that host. The
  host id is the host's stable id, the one paired devices know it by.
  The list carries its own host's id so a window links that host's Projects by it.
- **Tags:** zero to twelve, each at most 40 characters, exact labels as
  Canvas tags are: trimmed, and two tags that differ only in case are two
  tags. A repeated tag is kept once. Tags belong to to-dos only; Projects get
  no tags.
- **State:** `open`, `done` or `dropped`. Started is derived (open with a
  linked thread), not stored.
- **Thread links:** each thread started from the to-do, as
  `{ hostId, threadId, mode }`, newest last.
- **Order:** a rank the person sets by dragging; new to-dos go on top. A
  move takes the rank halfway between its new neighbours; once repeated moves
  into one gap leave no number between them, every to-do is renumbered in
  the new order, in one journal transaction.

One list holds at most 5,000 to-dos, done and dropped included; adding past
that is refused as `list-full`.

To-do text is the person's own typing and is treated like a message they
type: the journal's secret redaction applies to the title, notes, tags and
Project names before they are appended, and it is
never sent to a model except as the prompt of a thread the person starts.
Person memory does not read to-dos.

## What a note and a prompt hold

Notes and prompts live beside the to-dos, on the same list host. A note is a
text to come back to; a prompt is a text to send again, to any agent.

- **Title:** one line, at most 280 characters.
- **Text:** at most 20,000 characters. A note may be only its title. A prompt
  without text, or with only spaces, is refused as `malformed`.
- **Projects and tags:** as on a to-do, under the same bounds.

They have no state, order or thread links. The list gives the most recently
changed first. It holds at most 1,000 notes and prompts, with at most 2,500,000
characters of text together, so that the whole list fits one answer to a paired
computer (16 MiB). Adding past either bound, or an edit that would pass the
second, is refused as `list-full`; an edit that shortens a text is always taken.
An import that joins two lists may pass the first. Such a list, like one of
to-dos, is still read, so the person can cut it down.

Their words are treated as a to-do's are: secret redaction applies to the title,
text, tags and Project names before they are appended, person memory does not
read them, and nothing reaches a model until the person puts it in a message and
sends it.

## Where the list lives

Each list has one **list host**.

- **Default.** A computer starts with its own list. Pairing, discovery, membership
  changes and reads never set or change the list host. Existing journal choices,
  including a former system choice of a hub, remain authoritative across
  restarts. The window needs a direct pairing to use that computer. A phone uses the computer it connects to.
- **Choosing.** Settings › Data & storage › Keep to-dos and notes on offers this
  computer and computers paired directly with this window. A saved computer without
  a usable pairing remains visible with instructions to pair directly. For now
  the choice can change only while this host keeps no to-do, note or prompt; moving
  a list from one host to another is later work. The choice is journaled on this
  host (`todo.list-host-chosen@1`, aggregate `todo-list-host`) and served at
  `/api/todos/list-host` to this host's own windows only: the private listener
  does not forward it. The host refuses a move to another host as
  `list-not-empty` while it holds any to-do, done and dropped included, or any note
  or prompt, and says which; coming back to this host is always allowed. While
  another host keeps the list, this host refuses every change to its own list,
  notes and prompts included, as `kept-elsewhere`, so a
  stale window or a phone paired here cannot add a to-do nobody is shown. A
  window that cannot read the choice shows no list rather than this host's.
  A phone does not read `/api/todos/list-host`: after the existing person check,
  `GET /api/todos` resolves the effective list host and returns this host's view
  only when it keeps the list, otherwise using the existing `kept-elsewhere`
  refusal. The read does not return the host-choice payload or forward to the
  chosen computer.
  The choice names the other host by its
  stable id and last-seen name and grants nothing there: a window reaches it
  through its own pairing (the desktop's paired-computer channel admits
  `GET /api/todos` and `POST /api/todos/commands`), where the to-do routes
  accept only a device that host's own person paired. A thread or Project of
  this host is linked by this host's id, wherever the list lives.
- **Journal.** The list host journals aggregate type `todo` with
  `todo.created@1`, `todo.edited@1` (title or notes), `todo.state-changed@1`,
  `todo.projects-set@1`, `todo.tags-set@1`, `todo.order-changed@1`,
  `todo.thread-linked@1` and `todo.deleted@1`. Each event carries its
  principal (a local window or the paired device). The list is held in
  memory and rebuilt from those events at every start, as person memory is;
  no table holds it. The client names a new to-do's id, so a draft sent twice
  is added once, and a draft for a deleted to-do does not bring it back.
  Notes and prompts are kept the same way under aggregate type `saved-note`, with
  `saved-note.created@1`, `saved-note.edited@1` (title or text),
  `saved-note.projects-set@1`, `saved-note.tags-set@1` and
  `saved-note.deleted@1`. Deleting one the host does not have yet is journaled
  too, so a first save that comes after it does not bring it back either.
- **Who may change it.** A window on the list host, and a device the list
  host's own person paired, which acts as the person. Both read
  `GET /api/todos` and send changes to `POST /api/todos/commands`, and for notes and
  prompts `GET /api/todos/notes` and `POST /api/todos/notes/commands`; the
  private listener and the paired-computer channel forward all four, and every
  other caller is refused, a read included. A host without the notes routes
  answers 404. A window on another
  computer reaches the list as such a paired device, through the paired
  computer channel. A link between two computers alone grants no access;
  the window still needs its own pairing. Agents, routines,
  delegated runs and peer hosts are refused: a peer grant has no to-do item.

## Sync, conflicts and offline

- **One copy.** Only the list host keeps the list. Other hosts keep no copy;
  their windows read it the way they read any other host, through the host
  federation registry, and changes reach every connected client. A paired
  desktop window waits at `GET /api/todos/changes` with a process epoch and
  sequence cursor. Each wait ends at a to-do change or after 20 seconds,
  below the paired channel's request timeout; an invalidated cursor requires
  a fresh read. The endpoint applies the list's own-person check, including
  on its first read. It carries invalidations only; the list is read through
  its ordinary route. A changed note or prompt uses the same `todos` notice, since
  an older window refuses a topic it does not know. Answers can come in another
  order than they were asked for. The answer to a change is shown unless the list on
  the page holds that change already, which the versions of its entries tell. Where
  another list came in between, the list is read once more.
- **Conflicts.** There is one journal, so nothing is merged. An edit to the
  title or notes carries the version it was made on; when the title or notes
  changed after that version it is refused as `changed-elsewhere` (a tick or a
  tag does not make an edit stale), and the client shows the current
  text while keeping the person's own text to apply again. The title and text of a
  note or prompt follow the same rule. One sent again because its answer was lost
  is taken as done when its words are there already; with other words it is
  refused as `changed-elsewhere`, and as `not-found` when it has been deleted,
  so the host never answers "done" for words it does not hold. State, Projects,
  tags and order apply in the order they arrive.
- **Unreachable list host.** The page shows the last list it read, marked
  stale and read-only, as for any unreachable host. Quick add still accepts
  text but keeps it as an unsent draft on that device with a Send button; it
  is never sent on its own, because a mutation names one destination and
  is never queued as offline work. A draft keeps the id it was made with, so
  sending it twice adds it once. A window that is not paired with the list
  host says so and shows no list.
- **Access lost.** Removing or revoking the pairing clears cached rows and
  invalidates pending answers. The same applies if the list host refuses
  access or now keeps its own list elsewhere. The saved choice and unsent
  drafts stay tied to that computer. A remote list needs a successful read
  before changes resume. No other computer takes over.

One list host keeps the existing rule that each host owns its facts and
avoids a merge rule for every field. Windows, phones and browsers reach
the list host with their own pairings. A copy on every computer
through the person's own replica store
([Artifact replica sync](artifact-replica-sync.md)) was considered: it would
let two offline computers both add to-dos, at the cost of a new entry kind,
per-field merge rules and a store the person must set up. It stays a later
option.

## Tags and Projects

- A to-do may name Projects on any host. The Project picker lists the
  Projects every connected host reports; an unreachable host's Projects show
  under its name, read-only.
- Filters combine: state (Open, Started, Done; Dropped behind a "Show
  dropped" choice), Project (any of the chosen, or No Project), and tag (any of
  the chosen). The filter is a per-device view choice, not journaled.
- A Project that is deleted or archived keeps its link, shown as "Project
  removed"; Start offers only Projects that still exist.

## Starting a thread from a to-do

1. **Start.** Each open to-do row has Start. With more than one Project the
   person picks one; with none, Start offers a text thread or a Project.
2. **The draft.** Start opens the ordinary new-thread draft for that Project
   on that Project's host (in a paired-computer dialog for another host), with the to-do's title (and notes, under it) in the
   prompt and the to-do named as the draft's source: a "From to-do" label
   beside Create from, which the person can remove to leave an ordinary
   draft. Opening any other new-thread draft drops it too. The window keeps
   the source; the host's create command carries nothing about it. The mode
   follows the Project (a checkout
   Project starts a checkout thread, a folder Project a folder thread, no Project a
   text thread); provider, model, access level, checkout and worktree are the
   draft's usual choices. Nothing starts until the person sends.
3. **Authority.** The thread is created by that host's existing create
   command, so its checks run there before any side effect: Project access,
   mode, provider and guardrail level. The list host takes no part in
   creating the thread and gains nothing on the Project's host.
4. **The link.** When the thread exists, the client sends
   `todo.thread-linked@1` to the list host. The link is made where the create
   command answered with the thread, before its first turn starts, so a turn
   that fails to start still leaves a linked thread. If the list host refuses or cannot
   be reached, the row says "Thread started, not linked" with a Link button;
   the thread itself is unaffected.
5. **State.** The row shows the newest linked thread's state by joining its
   link to the owning host's navigation rows in the client. No host projects
   another host's threads. Show Needs you or Working ahead of an old
   completion mark. An idle thread that was settled or carries an old Done
   mark reads Settled. Otherwise show the first pull request of a checkout thread
   ("PR #n") or Started. The state opens the thread. A thread this window does
   not list reads Started.
   Only the open list reads paired thread status for to-dos, and only for
   computers and modes referenced by the newest links. Automatic placement
   can still read the remote Project catalog independently.
6. **Done.** Only the person ticks a to-do off. When its newest thread is
   settled the row offers Tick off. Settling a thread leaves the to-do open.

A to-do may be started again; each start adds a link.

## The Notebook destination

- **Three views.** To-dos, Notes and Prompts share the page. A switch in its bar
  changes between them, and the page opens again in the view it was left in.
- **Rail and sidebar.** Notebook starts under More, or in the account menu if
  More is disabled. In Settings › Sidebar › Sidebar destinations the person
  can show a dedicated row, return it to the menu or hide it entirely.
  The sidebar row counts open to-dos that have yet to start. The rail says this
  total in the accessible name, with no unread mark for the total alone.
- **To-dos.** The title, one line of state in the words of the view's parts
  ("4 open to-dos, 1 with an agent", or "No open to-dos" when every one is done or
  dropped), quick add, then the parts. A list that holds no to-do has no
  such line and no Filter, only the switch, quick add and the empty state; that is true while
  the first read is out and for an empty last list shown after a failed read,
  whose note then does not promise a list below it.
- **Parts.** The page shows where each to-do stands: **Open** (no thread started
  from it), **With an agent** (started), **Done**, and **Dropped** while Show
  dropped is on. An empty part is left out. Done stays folded until it is
  opened, since the page is for what is left.
- **Quick add.** The first row of the page, as wide as the bars under it and on
  a field's quiet fill, "# tag" and "@ Project" at its end until something is typed
  and a quiet Add there after. Enter adds
  the to-do on top. `#word` adds a tag and `@name` picks a Project by name: the
  Project whose name, without spaces and ignoring case, is the word, or the only
  one that starts with it. A name written with its spaces (`@Board papers`) is
  taken whole. A word that names no Project or several stays in the title. Both
  show before the to-do is added, and removing one removes its words.
- **Filters.** One **Filter** menu holds a Project group (this list's Projects
  and No Project), a Tag group once the list has a tag, and Show dropped. It
  says how many of those choices are on, and "Reset filters" clears them. The
  filter is held by the open page.
- **Rows.** A row shows the check, the title, its tags, once started how far
  the newest thread has come, which opens that thread, and its Projects in one
  column, on two lines where the page is narrow. Its actions come in the
  Projects' place, under the pointer and the keyboard. They are Start (Start again for a started to-do, Tick off once its thread
  is settled), Edit, Move up, Move down, Drop or Bring back, and Delete; Drop
  and Delete say what becomes of the to-do. Selecting a row
  opens it in place for the title, notes, tags and this host's Projects; a
  link to another host's Project is kept as it is. Rows drag to reorder within
  their part, and Move up and Move down do the same from the keyboard. Delete asks first and
  removes the to-do from every device; Drop keeps it out of the list. The state
  reads each linked thread's own navigation row, including an existing
  authorized read from a paired host, keyed by that host's id; the list host
  does not project another computer's thread state.
- **Notes and Prompts.** The list stands beside the open one, notes by last
  change and prompts by name. The page opens on the one changed last, or on the
  list alone where the pane has no room for both: under 720px they take turns,
  with Back in the bar. Back puts the focus on the row it came from, or on the
  first one shown where a search hides that. A row shows the title, when it last
  changed and its first words. Up and Down move through the list, Enter goes into
  the text, and Delete asks first. Search looks in titles, texts and tags, and
  Filter holds Project and tag. The bar says how many there are.
- **Writing.** The text is written in the field of every message box, so
  [Markdown as you type](thread-view.md#composer-behavior) draws its lists, boxes
  to tick, headings and code here too. What is kept, copied and put in a message
  is the plain text. One past 20,000 characters stays on this device and says how
  much to take out before it can be saved.
- **Saving.** A note or prompt saves by itself: when the person opens another,
  leaves the view or the page or turns to another window, and ten seconds after
  the last key. Its tags and Projects are saved at once, or with the first words
  of a new one. One with no title goes by its first line, or by Note or Prompt
  where no line has words, and its text stays whole. A prompt waits for its text
  and says so. An empty one is never saved, and nothing is deleted for being
  emptied: a new one is gone when it is left, and one that was saved, or sent to
  be, has the text it was saved with again. After a save the page shows the words
  the list host kept. "Not saved yet" with **Try again** shows only when a save
  failed or could not be sent, or another window left the words unsaved for half a
  minute, and nothing is sent again on its own. What was sent is remembered until
  it is answered, so a save whose answer was lost is known as this device's own,
  and what was written since goes on top of it.
- **Until it is saved.** The words are kept on this device, for that list host,
  from the first key, with a place for each window so none writes over another's.
  Every window here shows them as they are written, and takes them in place of its
  own only where they were written on top of those, or its own are saved. No
  window sends what another is in the middle of. Where the device cannot store
  them, closing the window asks Save, Don't save or Cancel, as for an unsaved
  file. A browser tab asks in the browser's own words.
- **Changed or deleted elsewhere.** When the same text was changed in another
  window or on another device, nothing is written over: **Show it** takes the
  other text, **Keep mine** saves this one. Its tags and Projects are no part of
  the choice: they are set as soon as the list host has the note, and where two
  devices set them, the last to reach the list host stand. Two windows here that
  wrote before either heard the other both ask, and the answer in one settles it in
  both. Where it was deleted, Keep mine saves it as a new one, with its tags and
  Projects. Each choice puts the focus back in the text. When the open one is
  deleted elsewhere, the page that takes its place has the focus as a whole, so what
  is typed on lands in no other note. A dialog over the page keeps the focus until it
  is closed.
- **Deleting one** puts the focus on the row beside it, or on New when none is
  left. Nothing brings the note back, also not a first save of it that is still on
  its way from any window. If the list host does not take the deletion, the note is
  back with what was being written in it, and that is saved. It is opened again, and
  says "Not deleted" and why, only while the focus is where the deletion left it.
  Otherwise a line over the list names it and says why, and the person writes on
  where they are.
- **Using one.** **Use** on a prompt and **Start** on a note open the ordinary
  new-thread draft as a to-do's Start does, with a prompt's text, or a note's title
  and text, in the message box. The draft has no source and the thread no link
  back. Copy takes the same words.
- **When notes cannot be read.** With the list host out of reach the last list is
  read-only, and what is being written stays an unsent draft. A computer with an
  older Octant is named: "Notes and prompts need a newer Octant on <computer>."
  Notes and prompts are read only while something in the window shows them.
- **Everywhere else.** The command palette offers New to-do, New note and New
  prompt, and Notebook, To-dos, Notes and Prompts under Go to. New to-do, also on Mod+Shift+L (Settings › Keybindings), opens quick add
  in a dialog over the current page. The phone app shows the
  list with quick add, Tick off and Start. Built on the phone: Inbox ›
  To-dos, from the computer the phone is connected to, with the open to-dos,
  then those done and a quick add line (title only). Only the checkbox
  completes or reopens the item. Offer Undo after completion. Tapping the title
  or chevron opens details. Dropped to-dos stay off the phone. The phone reads
  the list again every 30 seconds while it is in front. The details and a
  long press on an open to-do offer Start thread. It opens New thread with the
  title and notes as the prompt and a removable "From to-do" label, in the
  to-do's first Project on the computer new threads go to (its type is the
  mode), or a text thread when none is there. When the computer answers with the
  thread, the phone links it; a link the list did not take reads "Thread
  started, not linked" on the row, and the same long press offers Link.
  A refused or unavailable phone read clears cached rows and is not shown as an
  empty list. Quick-add text stays in the field across refusal and explicit
  host or pairing changes; mutations wait for a successful read, and switching
  never sends the draft automatically.
- **Empty.** A list that was read and holds no to-do offers quick add and says
  "No to-dos yet" and that Start hands a to-do to an agent, in one line where the
  list would be once something is suggested. Notes and Prompts each say what they
  are for and offer a new one. **Suggested** is a part like the others and lists up to three to-dos made from what the Board already holds,
  newest first: "Review pull request #12: …" for a thread's open pull request,
  and "Continue: …" for a paused thread, at most two of the first while there is
  one of the second. Each names its Project and why it is there (a thread whose
  last turn failed says **Failed thread**), and its **Add** puts it on the list
  as it stands. Nothing is added until then, no request is made that the Board
  does not make, and a list the window may only read offers none. The
  suggestions stay until the person leaves the page, so the second can be added
  after the first, and focus returns to the add field. When to-dos exist but the
  filters hide them, the page says "No to-do matches these filters." and keeps
  the filters.

## Constraints

- The list host's server decides every change; clients render what it
  returns.
- A to-do never carries authority: neither a Project link nor a thread link
  lets anyone act on the linked host.
- No to-do text leaves the person's own devices; there is no Octant service
  and no telemetry.
- Agents have no to-do tool in this design. Letting an agent read the list, or
  offer a to-do the person accepts, is a separate decision.

## Delivery plan

1. This specification and its index entry in
   [Design index](README.md).
2. Contracts, domain transitions and the list host's server: events,
   projection, routes, version-checked edits, and refusals for agents,
   routines and peer hosts.
3. The Notebook destination in the web app: list, filters, quick add, command
   palette.
4. Start: the draft with its source, the link, and the thread state badge.
5. Other devices and computers: the list host setting, reading and writing
   through federation and the paired computer channel, stale and read-only
   display, unsent drafts, and the phone screen.

Later, each its own decision: an Inbox card, a Project page section, an
agent's offer of a to-do, moving a list to another host, replica-store sync,
and due dates.

## Verification

- **Server:** each event replays into the same projection; an edit on an old
  version is refused as `changed-elsewhere`; an agent, a routine and a peer
  host are refused on every to-do route, those for notes and prompts included; a
  paired device's change is journaled with its principal.
- **Start:** a to-do started into a Project the person cannot reach is refused
  by that Project's host, and no link is written.
- **Web:** quick add with `#` and `@`, each filter, reorder, Start, and the
  stale read-only list, at desktop and phone width.
- **Multi-host.** A directly paired window and phone add, edit and tick the
  same to-do on their chosen computer, and both see the change. An unproved device cannot read it. Replaying a former system choice twice
  keeps the original host and creates no local list.
