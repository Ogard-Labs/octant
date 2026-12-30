# Start screen

This is the detailed specification for the two screens a person starts from
in Chat, Work and Code: **New thread**, a blank page that holds only what starts
a thread, and **Home**, one page over every Project for what waits, works and has
finished. The rule set a contributor needs first is in
[Workspace: New thread and Home](workspace.md#new-thread-and-home); the
question and the composer are in [DESIGN.md](../../DESIGN.md#composer-row).
First run, which opens over New thread, is specified here too.
Update this specification with an approved change, following the
[design workflow](README.md#changing-the-design).

## First-run steps

With a usable model, first run opens **Your first thread**, where **Start a
thread** goes straight to a draft. If no model can answer yet, **Providers**
opens first. A successful first check brings up the draft choices while the
person waits, and leaves a page they have chosen or started using in place.
**Skip setup** is always available outside an active import or save, as long as
the host can record the outcome.

The rail lists the steps in the order they are taken: **Providers**,
**Project**, **Model** when a model is available, then **First thread**, and
opens each of them directly. A green tick in place of its icon marks a step
whose answer is ready to use, **No Project** included; the page you are on has
the accent disc. The accessible name says "Ready." for the tick, on the open
page too. First thread is where the steps lead, so it is never ticked
(2026-12-28). None of them is required and none is counted. Each setup
page has one way on, **Continue**, which returns to the draft choices, and so
does setting up a provider in Settings or adding one in the dialog. **Change**
and **Continue** move focus to the new page's heading, so Tab goes on from
there and a second Enter answers nothing. Every page
has the same footer: Skip setup and the page's action, both 28px as a dialog's
answers are. The host saves the outcome only when the person
finishes or skips.

The Project step offers the Projects the person already has in one shared
select, under its label and sentence and as wide as its row. It takes one
Project or thirty, and a long name ends in an ellipsis, without taking any
width from the sentence. A Project added from the step becomes the chosen one.

On every step a group's name stands 24px below what is above it and 12px above
its own rows, as a section's does in Settings (2026-12-29): an even 12px on both
sides tied the name to neither. In a dialog under 20rem it is 16px above.

The readiness view is drawn in Settings' grouped rows. What a thread needs
is one group of rows: the Project, the model, which names its provider, and the
access new threads start with, each ending in **Change**, or in **Set up** while
it is missing (the ordinary 28px button with 12px sides, so every one in the
list is as wide). Hosts that allow private drafts start with **No Project** and offer a
folder as an option ([First run](#first-run)). Updates is a switch row right
under the group. **Your other
devices** is one row that opens signing in to
[Octant Connect](octant-connect.md#where-it-appears),
in a window on that computer. **Optional setup** is one
group of folds whose heads are as tall as a row, last. Updates stands first
because its switch is the one answer on this step a person must
see: in a window about 700px tall it stays in view at first paint, while
the folds may scroll. What opens inside a fold, such as Computer
use's guide or the list of capabilities, is that fold's rows and text, with
no second card: before, the step mixed tick lists, icon folds, cards and
switches.

## First-run provider folder scan

On first run, the **Project** step (in Code mode) offers a host-side, read-only
scan of folders the person already used with Claude Code, Codex, OpenCode, and
Pi, so they can tick existing folders and import them as Code Projects in one
click (continuing existing sessions is already built per provider; bringing them in is the optional
[next step](#first-run-bring-in-past-sessions)).

- **Scope and sources.** The scan reads only session metadata on the host from
  registered provider homes and extra account directories: `~/.claude`,
  `CLAUDE_CONFIG_DIR`, `~/.claude-accounts/*`, `~/.codex`, `CODEX_HOME`,
  `~/.codex-accounts/*` (both `sessions` and `archived_sessions`), OpenCode's
  data directories (`OPENCODE_DATA`, `$XDG_DATA_HOME/opencode`,
  `~/.local/share/opencode`, SQLite and legacy JSON sessions), and Pi's session
  directories (`PI_CODING_AGENT_SESSION_DIR`, `$PI_CODING_AGENT_DIR/sessions`,
  `~/.pi/agent/sessions`). It never writes to another tool's files and never
  sends data off the machine.
- **Entry shape and privacy.** Each entry reports a credential-free
  `owner/name` repository label when its Git remote names one (or the safe
  single-segment folder name when none), which providers used it, its session
  count, and its last activity. Clones of the same remote are grouped together
  (disambiguating same-name clones with an ordinal rather than host paths).
  Initialized Git submodules keep their own checkout root rather than binding
  the parent repository. Linked Git worktrees, `Downloads` (and subfolders
  inside it), the home directory itself, and the filesystem root are excluded.
  Only opaque window-bound IDs and safe display labels reach the renderer; raw
  host paths never leave the host during discovery.
- **Bounded scan.** The host enforces explicit file/row, distinct-folder, and
  wall-clock time limits (2,000 files/rows, 200 entries, 5 seconds by default).
  When a file or folder count bound is reached, the host still canonicalizes
  and returns already-discovered folders while wall-clock time remains, and
  reports explicitly that the scan stopped early and which limit was reached.
- **Import and authority.** Discovery grants no authority and ticks nothing by
  default. While Code requires a Git repository, plain non-Git folders remain
  listed with a note directing the person to **Choose a folder…** to initialize
  Git explicitly rather than initializing Git silently; the host also refuses
  direct import of plain folders while Git is required. Importing ticked opaque
  IDs re-verifies each directory's canonical path and inode (refusing symlink
  redirects or replaced directories), issues one-time folder receipts, and
  creates Code Projects at the first-run access level (`current-session`,
  inheriting Settings defaults and trusting no native providers) through the
  existing `create-code-project` path. Selections exceeding one request's
  64-folder cap are sent in sequential batches, and **Scan again** refreshes
  expired listings. Already imported Code Projects are marked and never
  duplicated. Only a local window may scan or import; remote and paired
  sessions are refused.
- **Strict.** When Strict is active on the host, the server hides the scan
  without reading provider files, re-checks Strict throughout in-flight scans
  and imports before returning labels or issuing receipts, and the UI omits the
  scan section.

## First run: bring in past sessions

On **Your first thread**, **Optional setup** can offer **Bring in past
sessions** above **Memory and capabilities**. It starts closed and adds no
counted step or readiness requirement. It appears only in a local window
outside Strict when the first thread is a Code thread with a chosen Project.
It brings in the sessions Claude
Code, Codex, OpenCode and Pi (with Oh My Pi) already hold for that Project as
Octant threads. Importing
from another agent app is not offered (maintainer decision, 2026-12-13). An ACP
agent's sessions are not scanned here; they stay available through **Import
all** on a thread.

- **Scope.** Opening it reads nothing until then. It lists the Project chosen
  for the first thread, and choosing another Project in first run starts the
  step afresh for that one. The person scopes the listing by range (last 7, 30
  or 90 days, or all time; 30 days at first) and by provider account (shown
  when there is more than one to choose). The four date ranges share a row
  at the standard text size in a 350 px window. They use two rows when space
  is tighter or the text is larger. Account choices wrap below the range.
  Changing the scope lists again unless no account remains selected.
- **Binding.** The host lists and imports only for Projects the window binds,
  and a Project added during first run is bound to none yet. So before its
  first listing the step switches the window to that Project with the same
  shell Project switch **Start a thread** makes: the window opens the
  Project's overview behind first run, opens no draft, and first run stays up.
  If the switch does not land, the step says so and lists nothing.
- **Selection.** The host lists the matching sessions with title,
  provider account, last activity and branch. Nothing is ticked at first. The
  Project has **Select all** and **Select none** (**All** and **None** in a
  narrow window). The count updates with the selection. **Import N sessions**
  brings in exactly those. Clearing the last account clears the selection and any prior
  import result. While a listing is pending or has failed, the count is zero
  and import is disabled. A successful refresh keeps only selections still
  listed for the same Project and account. The Project name, session count and
  bulk actions head the list. Each row pairs its title with quieter metadata
  and the whole row toggles its checkbox. The check beside the title marks
  selection without filling each row. An action that would leave every
  checkbox unchanged is disabled.
  A listing is capped at 200 sessions per Project and says when
  more match. An account with no Code model for its provider is named as
  unavailable rather than listed, with its reason shown even when it is the only
  account. A session's size is shown when its provider's list reports one
  (Claude Code's does, as its transcript's size on disk); the other providers'
  lists carry none, so their rows show no size.
- **Authority.** Skipping, leaving it closed, or finishing first run imports
  nothing and reads nothing. The routes are specified with
  [Import all](runtime-claude.md#sessions-started-outside-octant): each import
  names a Project, a provider account and explicit session ids, and the host
  refuses an id it did not list for that Project and account. Only a window on
  this computer may use them; a paired device is refused, and Strict refuses
  and hides the step.
- **Result.** The step reports imported, skipped and refused counts and removes
  completed rows. A session a thread came to hold after the listing counts as
  skipped. A refusal stays with its row and describes its checkbox. The session
  stays selected. **Retry** submits only the checked sessions and preserves
  other rows’ reasons. A selection that also includes a new session uses
  **Import**. **Refresh list** checks the same range and accounts again.
  The totals precede the actions inside the session list’s frame. **Retry**
  and **Refresh list** sit together and wrap below the totals in a narrow
  window. They scroll with the sessions, separate from the fixed setup footer.
  A connection failure or a stopped import is explained with the totals.
  Navigation is held while an import runs, and
  **Stop** ends it between requests and aborts the one in flight; sessions not
  yet brought in stay listed and ticked, though the host may finish the request
  already sent.

## First run: data folder

On **Your first thread**, **Optional setup** offers **Data folder** above
**Bring in past sessions** (maintainer request, 2026-12-16: the disk that holds
Octant's data is best chosen before the data grows). It starts closed and adds
no counted step or readiness requirement. It appears wherever Settings › Data &
storage shows **Move…** for the data folder: in Octant's desktop app on macOS
and Linux, in a window of the desktop that owns the data, when
`OCTANT_DATA_DIR` does not name the folder. Paired clients, Nightly and browser
windows show nothing.

It shows the current folder and **Move…**, which runs the same picker, checks,
confirmation and move as Settings; a move that waits for the next launch shows
**Don't move** and **Relaunch now**. The rules are in [Desktop and host
lifecycle](host-lifecycle.md#data-folder-location). **Move to Trash…** for the
previous folder stays in Settings. A move relaunches Octant and records no
first-run outcome. While the folder the move copied from is still on disk,
first run reopens at **Your first thread** with **Data folder** open on the new
folder, as pending Computer use setup does (maintainer request, 2026-12-16),
instead of walking the steps again; the rail still opens every step. Only the
desktop's first answer counts, and only while the person is still on the first
step, so an answer that lands later does not pull them back. A cancelled,
failed or refused move records no previous folder of its own: unless an earlier
move's folder is still on disk, setup starts again from its first step, as after
any relaunch before setup is finished. Settings already saved move with the
data; the first thread's Project, mode and message are chosen again. While
Settings covers first run, a move recorded or dropped there shows in **Data
folder** once first run is back in view.

## Optional capability card in Your first task

On **Your first thread**, **Computer use** comes first under **Optional setup**.
It stays visible when **Memory and capabilities** is closed or the
**Explore capabilities** card is dismissed.
That disclosure starts closed and holds the memory explanation and the card.
Where the card is unavailable or dismissed, **Memory** still opens the
explanation. Neither option adds a step, progress count or readiness requirement.

The card explains Browser, helper agents and person memory. Browser
names tool-transport support from the selected model's current host observation,
including model-specific verification; it does not promise a future task's grants.
Helper agents and memory read their current host settings.
Missing, refused or failed reads say Not reported instead of assuming a default.
The existing defaults remain unchanged.

Each card row shows its current state and expands to a labelled static example.
**Review** links open the corresponding Settings controls. Viewing the card or
setup guide starts no provider call, agent, Browser, control session, driver
installation or permission request.

The Computer use row reports host enablement and desktop availability separately
from permission and test results. Reading status may start the bundled driver to
check its actual grants when Computer use is enabled and macOS allows Octant.
**Show setup** opens the same guide as Settings. **Set up Computer use** saves
enablement and pending setup through the existing settings command before
requesting macOS permissions. The guide offers
separate Accessibility and Screen Recording shortcuts, Recheck and an explicitly
approved local test. A refused save requests no permissions. Pending setup resumes
in Your first thread after relaunch, even if provider setup is incomplete. When
onboarding was already completed or skipped, the local desktop opens Computer
use Settings once on launch instead, preserving the onboarding outcome. Skip for
now clears pending setup without disabling Computer use. See
[Computer use](computer-use.md#computer-use-plugin) for the diagnostic's
exact-window scope and lifecycle. When guided setup is unavailable in this
window, the row can link to the host setting. A read-only surface omits
Settings actions. Paired clients have no first-run capability card or local
settings authority.
Installation, package trust, enablement and task access remain separate.

**Dismiss capability card** hides only this card for the current setup session.
It records no setting or first-run outcome. Skip setup and Start a thread retain
their existing behavior and never depend on visiting or dismissing the card.
Returning from Settings rereads current host facts and preserves the first-task
draft. The card uses the shared card recipe, stacks at narrow widths and keeps
all actions keyboard accessible. Its explanatory memory copy never claims that
a host whose setting is off has memory on.

## New thread

On desktop, **New thread**, Cmd+N and the palette open a page of its own in the
window's pane: a question, the composer, one quiet line under it, and nothing
else (maintainer decision, 2026-12-27; from the day before New thread opened
Home, so a new thread began among the lists of other work). The page is the
draft. Sending its first message turns the pane into the thread, with nothing
opened in between. It is the same page in every mode, in every Project and from
every way in, and Home or any other page over the workspace closes as it opens.
Windows without a saved layout open directly on the general-purpose Code
composer with no Project selected. Restored windows keep their saved layout
and permissions. Built-in welcome pane titles read **New thread**, including
for assistive technology. A custom pane title stays as written.
If there is an unfinished draft, the action returns to it with its original
kind and puts the keyboard in its prompt. Otherwise a searchable list offers the current Project first when
present, then **No Project**, then the other enabled local and server
folders. Server folders come from the same catalog as the composer's. A server
Work Project needs a binding revision to start a thread. The last row adds a
Project. Each folder shows its computer and directory name, with
the full path on hover. Cmd+1 to Cmd+9 select the first nine folders.
Option+Cmd+N selects **No Project** when offered. A search puts names that
start with the typed letters first, then words inside a name, then the rest,
here and in the draft's own picker. Scratch folders never
appear as suggestions. Escape opens the draft directly. **New coordinator** (the
palette, its key and a Code Project's own menu) opens this same page with its
[Coordinator option](#the-coordinator-option) on. It requires a Code Project, and
Escape cancels its picker.

Without a Project, a local draft can start a private thread when the host
supports scratch folders and Git is optional. Creating the folder waits
until Send. **Turn tools off** starts a [text-only conversation](thread-lifecycle.md#tools-off-for-a-folderless-conversation)
without a folder. Plan can inspect authorized files and cannot edit them.

**The draft.** Picking opens a ready draft: one column holds, top to bottom:

1. **The question**, on one line ([Welcome screen](#welcome-screen)): "What are
   we building today?", and with a Project chosen "What should we build in
   **Octant**?". The name is the Project's picker, so the page says where the
   thread starts once, in the place a person reads first. Until a Project is
   chosen the picker leads the line under the box. It keeps the place it was
   opened from until its menu closes. Cmd+1 to Cmd+9 choose a listed Project
   there too, and Option+Cmd+N clears the selection where allowed. The picker
   lists the same folders as the list New thread opens, with **No Project** drawn
   and described the same way. A folder of the other kind takes the words and
   files to a draft of its own kind. What that draft cannot take stays under
   Drafts. A coordinator's draft and one started from a branch list only their
   own kind. Changing Projects keeps
   the draft in place with its words and files, Create from, named threads, the
   model and the models added beside it, and an open Environment card. Code's
   branch and Where choices start over, since they belong to the Project they
   were made in. The window moves to the Project picked, as it does for a
   thread opened there, and its panes are drawn again, so the draft keeps all
   of this with the window rather than the pane.
2. **The composer** gives the prompt initial focus in the active pane. The box
   holds what the message needs and no more: two lines to write on, then the
   plus, the model with its reasoning level, the microphone and Send. **Create
   from…**, **Turn tools off**, **Save draft** and **Saved drafts** are in the
   plus menu, and what one of them has set stands beside the plus. Choosing a Project puts the
   keyboard back in the prompt, except after a finger's press, which would bring
   up the screen keyboard; leaving the list without a choice leaves it on the
   Project's picker.
3. **The line under the box** says where the thread will run and how, on the
   page itself with no fill: from the left the Project's picker while none is
   chosen, the computer once there are several, and where the thread works; at
   the right the [Coordinator option](#the-coordinator-option) and the access
   level. Each fact stands behind its own 16px mark ("New worktree", "From
   main"). Tab goes through the message first and then this line. At 600px of
   the composer's own width and below it is two lines, where and then how
   ([DESIGN.md: Composer row](../../DESIGN.md#composer-row)). What the composer
   has to say (a file that couldn't be attached, why Send is held) is one pill
   4px under the line, so neither the box nor the line moves
   ([DESIGN.md: The composer's pill](../../DESIGN.md#the-composers-pill)).

After Skip setup, **Take the tour** stands alone at the page's foot until the
[guided tour](workspace-presentation.md#guided-tour) has been seen.

Nothing else stands on the page: no list, card, tile, suggestion, picture mark,
count or plan usage. What waits on the person and what is working are the
sidebar's and [Home's](#home) to say (maintainer decision, 2026-12-27; Code's
four prompts, Chat's starter ideas, an aperture mark over the question, the
plan's limits and a line of counts stood around the box, and the page read as
busy before a word was written). Until Send can work, one short line under the
box explains what it needs.

**Choosing a computer in Code.** In a new desktop Code draft, the line under the
box names the computer first once there are several, and it opens
**Run _Project_ on**. A check marks the current computer. **Pair another
computer…** opens pairing here and returns to the list. With one computer there
is none to choose: the line does not name it, and **Pair another computer…** is
in the plus menu (maintainer decision, 2026-12-23). **Reconnect** retries an offline
computer. Neither action switches the draft. Before choosing a Project the
person can still open a computer's own list of Projects.

With a local Code Project selected, choosing an available match opens that
computer's Code start screen with its Project selected. For several matches,
show their folder paths. **Clone here…** opens the existing clone review with
the source and destination fixed. Switch only after the receiving computer
creates its Project. Cancellation or failure leaves the draft in place. See
[how Projects match across computers](hub-and-spokes.md#working-on-another-of-your-computers).

The editable message stays with the window, including line breaks and edits
made before switching back. Remove local attachments and selected context
before switching. The destination supplies its own checkout, provider and
permission defaults. Only **Start thread** sends the message. This choice
does not move an existing conversation or apply to coordinators or Server
Projects.

**Environment.** A draft's one tool is Environment: its button ends the draft
pane's header, the same button in the place a thread's header ends with, and
the header holds nothing else, since a draft has no side panel or bottom panel
to show or hide. It follows the [thread inspector placement rules](workspace-presentation.md#right-dock-and-bottom-panel).
In a narrow pane, where it is the side sheet, its close or Escape returns to the same draft.
It draws a thread's own rows
([Environment tool](workspace-presentation.md#environment-tool)): the computer,
the Project with its folder and, in Code, the branch and whether the thread
starts on a new worktree or in the Project's folder, following the composer's
Where. Its last line says that nothing starts until the message is sent. There is
no Open in, nothing running, no usage and nothing to add, because no thread
exists yet. It is read
from the draft alone; showing it starts no provider and makes no worktree. If
it ever could not say where the thread starts without either, it would show
nothing rather than start them.

**Drafts.** A [Tools off](thread-lifecycle.md#tools-off-for-a-folderless-conversation)
draft stays in the window. An ordinary draft with words is kept until it is
sent or discarded
(maintainer decision, 2026-12-05). The sidebar lists the mode's drafts under
**Saved drafts**, above its navigation. Its heading shows a count and collapses
the list. The open draft comes first, marked **Editing**, followed by saved
drafts, newest first. Each row shows the first words, Project when known,
attachment count when present and age for a saved draft. One click reopens
the draft in its Project, including immediately after **Save draft**. If that
Project is archived, open a compatible draft on this computer in the same
mode with no Project selected. If the draft has selections tied to the
archived Project, explain how to restore the Project and leave both the
saved draft and any open edits in place. Restoring
replaces the empty recovery record and removes the saved entry in one move.
If the composer recovers other edits first, keep them open and leave the
chosen draft in the list. Sending or discarding a draft clears its recovery
before the next composer reads it.

A plain message saved on Chat welcome can open here.
A welcome draft with files or selected context stays in **Saved drafts** for
a compatible composer.

- **Save draft** and **Saved drafts**, which opens
  [Saved drafts](thread-view.md#saved-drafts), are in the plus menu (maintainer
  decision, 2026-12-27; a button for them stood before the microphone). Save
  draft and Cmd+S in the draft keep it and leave the composer ready for the next
  message in the same Project.
- **New draft** (+ on the Drafts heading) starts another draft in the same
  Project. An open draft is saved first. If the original composer must
  verify attachments or linked selections, return to it before clearing
  anything. **New thread** still resumes the open draft.
- A draft left by any other way (a Project's New thread, a handover, a to-do
  started as a thread) is kept the same way first.
- **Discard draft** is in a Draft row's menu and in the draft's own menu. It
  asks first, "Discard this draft?", unless the draft is empty.
- Drafts survive a restart: the open draft is followed in this browser's draft
  storage from its first word, and a window that closed hands its draft to the
  list.
- Nothing reaches the host before Send. A draft, kept or open, stays on the
  client that typed it; keeping, listing and discarding drafts makes no thread,
  worktree or journal event. A browser profile with no draft storage keeps the
  open draft in the window instead.

**Placement.** The column starts a fixed distance below the stage's top
(`max(min(8vh, 64px), 34vh - 50px)`, in whole pixels), so the composer sits a
little above the middle of a tall window and nothing under it can move it. The
question keeps the room of a second line over the box, so a note under it lifts
the question and leaves the composer where it was. The question once
took the free height and rode up about 200px when a list under it arrived
(measured: 446px, 314px, 217px over 1.7s). The question and the composer stand
at one height and one width in every mode, so pressing New thread, choosing a
Project or switching mode moves nothing; a draft pane that has a title row
starts the column one header lower, so the two still stand at the same height,
and a start pane with no header at all (Chat's welcome, which has no
Environment to offer) counts the row it keeps clear for the window's controls
as part of that distance: counted twice, its question stood 42px lower than New
thread's and moved when New thread was pressed.
One stylesheet rule places the column for all three modes. Once a thread
exists, its composer is docked at the pane's foot.

Switching to a mode opens no draft of its own, and a draft left with no text or
images counts as nothing chosen: switching back gives the pane to New thread
with no Project, while a draft with text stays as it is.

**While the composer loads.** New thread draws its own outline from start-up
styles: a bar where the question stands, the box's outline at its size, and a
bar at each end of the line under it. The bars hold still. A page's loading outline (a
title bar and rows) stood here before, and the column jumped when the composer
replaced it. The words stay for assistive technology, which cannot see the
shape.

### The Coordinator option

A coordinator is a choice about the thread that starts, so it is one option on
this page and not a page or a button of its own (maintainer decision,
2026-12-27; **New coordinator** stood beside New thread in the sidebar and
opened a page with a heading, a way back, a line of settings and a line on
models before a word was written). **Coordinator** stands before the access level
wherever the window can start one: in a Code Project of this computer.

- **On**, it stands in the accent, the page says under the question "One thread
  plans the work and hands it to workers.", the prompt asks "What should the
  workers get done?", and **Projects & folders** and **Limits** stand before
  it. Turning it on or off keeps the words, the files, the model and the place,
  and moves nothing. Where the line wraps it starts at the left, so the two
  stand after the access level there, for the keyboard and a screen reader too.
- **Projects & folders** opens a list of the Code Projects on this computer,
  each with the folders approved in it beside its main one. The home Project is
  the draft's own. It stands first, ticked, and cannot be unticked. A Project's
  folders are listed before it is ticked, so a tick moves nothing, and they go
  with it when it is unticked. A Project that keeps agents in other Projects out
  is listed with that reason and cannot be ticked. Under the list one sentence
  says where the workers may start. Once that is more than the home Project, it
  takes the place of the line under the question, on one line with the whole in
  its title. A list of nine Projects or more can be searched. The host checks
  the places when the thread exists. If it refuses them, the thread coordinates
  its home Project alone, says why, and the first message is not sent. Turning
  Coordinator off, or loading the page again, forgets the places and the limits.
- **Limits** opens **New coordinator**: what level the workers start at, the
  three bounds with their defaults filled in, and which models the workers run
  on with the two places that is changed
  ([Coordinator threads: Bounds](coordinator-threads.md#bounds)). Its tooltip
  says what is set.
- It follows the draft into another Project of this computer, and goes with the
  Project: with none chosen, or a server's, the thread is an ordinary one.

### Access

The line shows the level a thread in the Project the draft names would start
at: that Project's own, else the default from Settings for Work or Code, and
never that of the Project the window has open. A level the person picks stays
with the draft when they choose another Project; an untouched one follows the
Project. Where the pick is above the Project's
[highest level](approvals.md#a-projects-highest-level) the line shows Ask first,
and the pick is back in a Project that allows it. The pick goes where its draft
goes: to Saved drafts and back, with a thread that starts in the background, and
back to the page with a message that never started. The next draft starts without
it. The thread starts at the level the line shows. Until the settings and the
Project have been read the line names no level (a Work Project's own needs only
the Project), and Send starts nothing and says that threads are still loading. A
Work draft for a paired computer names no level: that computer's own applies.

### The agents' model

With **Choose agent models per thread** on, a start screen's model picker
offers the [Agents row](thread-view.md#agents-row) as an open thread's does: on
Chat's welcome and on the Chat, Work and Code drafts (maintainer decision,
2026-12-23). There is no thread to save on yet, so the window holds the choice
for that start screen. It stays while the screen is covered by Settings or
another pane, and it is not part of a saved draft. The creation command
carries it beside the thread's model, so the agents the first message starts
already follow it.

The computer checks the choice at creation as it checks a later change
([Model endpoints: Model roles](model-endpoints.md#model-roles)). Only the
person may send it, from a local window or a device they paired. Model roles
with no role set up, or a picked model whose provider account is not on this
computer, refuses the creation with the same words, before a thread or a
worktree is made. A thread an agent, a routine or an automation starts carries
no choice, and a creation command from one that names a choice is refused
rather than started without it, so nothing is dropped unsaid.

Once the thread is created the start screen's choice is cleared and the next
new thread starts at **Use Settings**. A choice made before the switch was
turned off is not sent. A draft on another computer's Project, a Project
overview's quick start and a coordinator's start offer no row.

### Interrupted first messages

New thread and Project starts pause if the
computer cannot save the [private recovery receipt](thread-data.md#drafts-and-accepted-messages).
After an interruption the window checks the original computer again. It
never sends a message automatically.

- **Open thread** takes you to the exact accepted message's thread.
- **Restore draft** is available after a definite refusal or a stop before
  dispatch. Reuse the same thread and worktree, even if the thread is empty.
  If creation never began or was refused, restore to Saved drafts, with the
  access level the person had picked for the thread. If a
  Chat thread was created but switching to the selected account stopped
  before dispatch, name that thread and restore only to Saved drafts.
  Keep newer edits and attachments intact.
- **Check again** repeats the read when delivery is uncertain or the host
  is unavailable. Dismissing the notice leaves the draft on this device.
  **Discard** asks before removing the draft and cannot cancel a turn.

## Home

Home is where the person sees what waits, from every Project and every kind of
thread (maintainer decisions, 2026-12-03, 2026-12-04 and 2026-12-27): what needs
the person, then what is working, then what finished since the person looked,
with the plan's limits, the open pull requests and the week's numbers beside
them. Nothing on it is shown at zero or as a dash.

There is one Home. Chat, Work and Code open the same page in the same
arrangement, and the Project the window has open changes nothing on it. It is
read and not written in: **New thread** at its title opens the
[page to write on](#new-thread) (maintainer decision, 2026-12-27; the New thread
composer stood on Home from the day before, which made two pages do half of each
other's work).

### Opening Home

- **Ways in.** The rail's Home, the sidebar's head, Mod+Shift+H and the palette
  open Home. It is a reader page over the workspace,
  like the Inbox. The window's **Back** returns to the workspace it covers,
  from the first page a window opens too. Home draws no arrow of its own, as no
  page the rail opens does (maintainer decision, 2026-12-23): it stood a few
  centimetres from the window's Back and led somewhere else
  ([Page shell](../../DESIGN.md#page-shell)). **Done** leaves Customize Home,
  and its title stands where Home's does.
- **Focus.** The title holds focus if the page it covers took it away. The
  window's Back returns focus to what held it in the
  workspace, else to the active pane. A person who pressed Back from the
  keyboard keeps their place on it.
- **Leaving for a row.** A row that opens a thread, and a server's Open that
  places a Browser tab, close Home first, so the thread or the tab does not
  open out of sight under it. An Open that fails leaves Home up, so its row can
  say so.
- **Starting work from a row.** A row that starts work hands it to New thread
  on this computer, whichever computer the picker last held: an assigned or
  open issue to be attached as the thread's Create from, a pull request as a
  review with nothing attached, a Linear issue as words with its Create from
  and the Project its team is bound to, and Start a fix as a Code draft.

**What opens at launch** (maintainer decision, 2026-12-04). A window that puts
back no thread opens Home when the host has threads, and New thread when it
has none, since Home would then have nothing to show. A window that puts back a thread or a page, and first-run
setup, stay as they are. The choice is made once, before paint as soon as the
Chat, Work and Code thread lists are read. While a list that could hold the
first thread still loads, the window stays on New thread, and a person who
presses or types meanwhile keeps what they are using rather than having Home
put over it. A list that cannot be read counts as holding none.

### The page

From the top, in one order at every width:

1. **The title** greets the person by the time of day and the first word of the
   name in their profile, "Good morning, Grace" (morning from 5, afternoon from
   12, evening from 18; without a name, the greeting alone), in
   the page title role every page has, over one sentence
   of what the window counts ("Two threads need you, one is working and three
   finished since you looked."). What waits is the Inbox count, paired computers
   included; what works is what the sidebar marks as working, with pinned threads
   and coordinators still in the active list; and what finished is counted as the
   sidebar does ([Finished since you looked](#finished-since-you-looked)). No
   count starts a read of its own. Once
   the Inbox count holds more than threads (a workflow's question, unseen
   assigned work) the sentence says where they are: "Three items are in Inbox
   and one thread is working." A count of none is left out, and to ten they are
   words. When the Inbox counts nothing and requests wait, the sentence counts
   requests. It says
   "Nothing needs you right now." only once the window's request list and every
   connected computer have answered; until then, and when one could not be read,
   the line is the day. At the title's end stand **Refresh Home** and
   **Customize Home**, both quiet icon buttons, then **New thread** in the quiet
   fill, the page's one worded button; how old the reads are is said
   only once they could not be made again
   ([Page shell](../../DESIGN.md#page-shell)).
2. **Needs you**, **Working**, **Finished since you looked**, each only while it
   has rows.
3. **Recent work**, only when none of those has rows and the sidebar lists no
   threads (it is hidden, or empty). Elsewhere the sidebar says it.
   **Beside them**, in the side column: **Plan limits**, the tightest first, only
   when the provider reports one, **Pull requests**, while the person has any, and
   one short strip of real numbers for today and the chosen period. The columns stand side by side
   from 720px and 45rem of the page's own width, never the window's; below that
   the side column goes under the main one. A column with nothing in it is not
   drawn, and either one alone takes the page's width: the side one's sections then
   stand side by side, so a morning with no work waiting does not leave half the
   page empty. Reading and keyboard order is the main
   column, then the side one. Home keeps the list measure every list page has.

**Sections, not cards.** A section is a heading over rows that thin lines
divide, straight on the page, and nothing on Home is a card (maintainer
decision, 2026-12-26). The heading is a word on a line, with no mark of its
own, over the one stronger hairline. A heading that opens the place that owns
its list is one button, named "See all of Needs you", and its chevron comes
with the pointer or the keyboard; one that opens nothing is plain text. Its
count stands at the line's end, and reads "5 of 8" when more rows
exist than the five a section lists. A row leads with a 16px mark of its state,
or of its Project where it has no state to show, and holds one line at 46px
(the title, then its Project and its age or number at the end) or two at 60px
where a line under the title says what is asked or what came of it, both before
Density's step. What is asked takes a second line when one does not hold it, and
its row grows by that line. No row wears a chip. Home has no frosted or glass surface
(maintainer decision, 2026-12-03).

**When something is missing.**

- _Nothing to show._ The section is not drawn. Customize, where every section
  stands, says the read's one empty sentence.
- _Failed._ One line where the section would stand says why, with one button:
  the read's own next step, or **Try again**, which reads again. A read that
  never answered is never drawn as empty. One reason is said once, however many
  sections it leaves empty.
- _Failed after it had answered._ The rows stay, and the page's head says once
  that they are old: "Couldn't refresh · Updated 12m ago", the age of what is
  shown, beside **Refresh Home** ([Page shell](../../DESIGN.md#page-shell)). The
  line goes once every read, the host's board among them, answers again.
  Needs you is the exception: a request is never offered from an old list, so
  it says it could not read what waits, with **Try again**.
- _Not set up._ A source the person can connect or fix from here (a signed-out
  GitHub, a sign-in that needs secure storage) gets the same one line with its
  step. What this window can never read (no desktop app, a remote window) is
  left to Customize to say.
- _Settled or refused rows._ A refusal, or how a request left, is said in its
  own row.

**A quiet Home.** When nothing waits, works or has finished, Home is the title
and whichever of pull requests, limits and numbers have data. With none of those
either, and once every read has answered, the page's middle says once what it is
for: "Nothing new right now" over "Threads that need you, work or finish show
here, from every Project." The title is one for everyone, on a first day too.
Settled threads move to Archive by themselves, so a window that lists none does
not tell a newcomer from a long-time user, and Home does not read Archive to
find out (2026-12-28). The ground then stands behind the page and keeps clear of
its words ([Application ground](application-ground.md#the-ground)). Steps that
only set a source up are left out of a quiet Home; a read that failed is still
said.

**Loading.** The opening outline draws the page's own head and only what the
window already knows is coming: Needs you, Working and Finished
since you looked, at as many rows as there are, to three. What waits comes from
the window's list of requests once that has answered, since the count of
threads can say nobody needs an answer while a decision waits. No other section
is promised, so none is drawn and taken away. While a read is made again its
last answer stays.

**Rows keep their places.** While the pointer is over a list or focus is in it,
its rows stay where they are: a row that left the read (answered, or settled
elsewhere) stays drawn as settled, and a row that arrived goes under them or
waits. When the pointer and focus leave, the read's own order comes back. So
the next Approve never slides under the pointer that pressed the last one.

### Reads

Home only reads. It adds no authority, no write path and no event or polling
cadence of its own (maintainer decision, 2026-12-03), and adds only one
bounded, local-only host Git read with zero network calls for **Branches with
work to push** (maintainer decision, 2026-12-06). Each widget names one read
from a closed list Octant owns. Each distinct read is made once when the page
opens and once per **Refresh Home**, however many sections show it, and keeps
its last answer on screen while it reads again. A section the person hid reads
nothing. **Recent work**, **Pinned threads** and the facts of the rows in
Working and in Finished since you looked share one read of the host's board,
made while Home is open and again when a Code or Work thread moves. Needs you and Working cover the same
enabled thread kinds whichever conversation is underneath Home. A read returns
only what the window's own authority returns. Home's code, its widgets and
their reads load with the page and run only while it is open.

### Octant's widgets

A widget is one section Home can hold. Octant offers eighteen: the seven Home
starts with, then eleven in the gallery.

| Widget                     | Column | Heading opens             | Starts on Home |
| -------------------------- | ------ | ------------------------- | -------------- |
| Needs you                  | Main   | Inbox                     | Yes            |
| Working                    | Main   | Running                   | Yes            |
| Finished since you looked  | Main   | Inbox                     | Yes            |
| Recent work                | Main   | Nothing                   | Yes            |
| Plan limits                | Side   | Settings › Usage          | Yes            |
| Pull requests              | Side   | Pull requests             | Yes            |
| Today and this week        | Side   | Nothing                   | Yes            |
| New issues                 | Main   | Issues                    | No             |
| Open issues                | Main   | Issues                    | No             |
| Pinned threads             | Main   | Nothing                   | No             |
| Handovers                  | Main   | Every handover, over Home | No             |
| Local servers              | Main   | Nothing                   | No             |
| Computers                  | Main   | Running                   | No             |
| Automations                | Main   | Automations               | No             |
| Automations due today      | Main   | Automations               | No             |
| CI failures                | Main   | Pull requests             | No             |
| Your repositories          | Main   | Clone repositories        | No             |
| Branches with work to push | Main   | Every branch, over Home   | No             |

#### Needs you

**Needs you** lists the approvals and questions a provider is waiting on, the
decisions finished Work and Code turns asked, and the host's waiting asks, from
the window's own pending-request read, the one the Inbox badge and the sidebar
list from, so Home neither asks the host again nor disagrees with them. That
read holds the Projects the window has open. Every other thread the sidebar
counts as waiting is one row after them, with its Project and **Permission**,
**Input**, the follow-up that is due or what it suggested, and **Answer…**
(**Open** for a follow-up): the line under Home's title never says more threads
than the section lists. Then
come the requests the person's other computers hold, which open on that
computer. When a computer's requests cannot be read, each thread there that
still waits is one row that opens it, and a line under the section says that not
every computer could be checked, with **Open Inbox**. A computer that is not
connected adds no row. The heading counts requests, not threads. Refresh Home
asks the host again, and the rows drawn stay until it answers.

A request is a two-line row like the others: the mark of what is asked in the
amber that waits on the person, the thread's title over at most two
lines that name the Project and say what is asked (several questions asked at
once say the first and how many follow, never their headers alone), and at most two answers at
the row's end: **Deny** in the quiet fill and **Allow once** in the accent, or
a question's two short choices. The title opens the thread. A worker's line ends with
"Worker of {coordinator}". Anything a row cannot hold whole (more choices, a
decision's options, a reply, a waiting subagent, an agent's own harness
approval, a question that asks for a secret, words that two lines have to cut) offers **Answer…**, which opens the thread; a
decision's line is its question, and choosing among its options happens there
or in the Inbox. A refusal, or how the request left, takes the line's place, and
a row answered while the pointer or focus is on the section keeps its place
until they leave. In a narrow section the answers stand under the words.
Deferred and settled decisions keep their status.
The locked cards above the composer are not drawn here and take nothing from
these rows.

A scripted workflow's question takes a row of its own, titled "<workflow>
asks: <title>", with the Project and what it asks on the line. It offers at
most two choices, each short enough to read whole, and none that asks for a
reason; anything else offers **Answer…**, which opens the run. The heading counts it with
the other requests.

The whole row (`PendingRequestRow`) shows the provider
mark when the shell knows the thread's provider and its mode's glyph when it
does not, the thread title (which opens the thread), the Project, how long it
has waited (minute resolution from the shell's once-a-minute clock), and the
text clamped to two lines by default. The [Inbox](workspace.md#inbox-page)
shows the full question and requires **Reply** to send a selection and any
note. The [Board](workspace.md#boards-and-integrations) also wraps the
request in full. An approval offers **Deny** and then **Allow once**, the
words the card above the composer has (maintainer decision, 2026-12-26): Deny
has the quiet fill and Allow once the accent, each 28px and at least 72px wide. A question offers one numbered button per choice (the matching number key picks
it while the row has focus) and **Reply…**, which opens the thread so the
answer is typed in its composer; a question without choices offers Reply…
alone. A decision is the ask a finished turn closed with. Its row shows the ask
and, when the agent gave one, the why beneath it. Each
option is one full-width numbered button with the recommended option first
(first number, first in focus order) and marked "Recommended" in words, and
with its detail, when given, as a second line. An "Urgent" tag beside the wait
appears when the agent marked the decision urgent; it is the agent's claim and
changes no order. **Add note** reveals a short text field. The note goes with
the chosen option when sent, and Escape closes it. Number keys type into
the field rather than pick. When the person has chosen a
second-opinion model (Settings › Navigator & background tasks › Automatic model calls,
off by default), a decision also shows who asked and who reviewed: inside the
recommended option's button, under its detail, a small muted line with the
asking thread's provider mark and model and "· asking thread", and inside the
option the reviewer backs a line with the reviewer's mark and model and "·
Second opinion: " and its reason (both inside one option when they agree). A
"Second opinion differs" tag sits beside Urgent when the reviewer backs
another option. While the review is queued one muted line under the options
says "Getting a second opinion…"; when none will come (the reviewer's answer
could not be read, it read outside content, or the Project does not allow the
chosen provider) it says "No second opinion" with the reason as its tooltip;
with no model chosen, or while the chosen account cannot be asked, nothing
shows. The opinion is advice: it never picks an option or changes the order. A
decision can also be deferred with the same controls as a question, so it
drops below the active requests until the chosen time or **Bring back now**. A
subagent's row is headed "Research agent needs your approval" or "Review agent
asked a question" (the child's role), under the parent thread's title, with the
child's task and the request text; its **Review request** opens the parent
thread on its Agents tab with that child selected. If the window's thread list
does not hold the parent yet, it reads the list once more and, when the parent
is still missing, says it could not open the thread rather than doing nothing.
This pending-request projection lists Work and Code children only; Chat's
[Agents dock](workspace-tool-lifecycles.md#subagents) does not extend that scope.

The widget holds no authority. An answer goes through the mode's own command
with the handle the host listed, the same calls the open thread makes; a
provider input response is kept as evidence first. A decision's option is the
thread's ordinary next turn: its words, followed by the note when the person
added one, go through the mode's own send command, kept as prompt evidence,
with the authority the composer has in this window. An option is words, never
an action: "merge it" is sent to the agent and merges nothing. The commands
each mode uses are listed in
[Host reads and commands](host-reads-and-commands.md#answering-a-waiting-request).
After an answer the read looks again and the row leaves with it. A refused
answer (a stale version, a turn that ended, a turn that cannot take it, such as
one with Plan access, an unreachable host) says why in the row; a row the host no
longer lists stays until the next read or the next minute so the line can be
seen. A Code answer the provider received counts as answered even when the
host then stopped the turn. A list the host refused says "Octant could not read what waits for you." with
**Try again**. A window with no pending-request reader has no section to fill,
and Customize says why ("This window cannot see what waits for you.").

#### Working

**Working** lists the threads executing now (the navigation rows the host
projects as `working`, the sidebar's Working rule, so a snoozed or completed
row is never listed) and the agent runs in progress from the AgentRun
projection, most recently moved first. Home and the New thread footer
count the same running threads across the enabled kinds. A run joins a
running thread only when both its kind and thread id match. The host's
Code board supplies activity and plan details only for Code rows. A row
is one line: the turning arc the sidebar's working row has, the title, then the
Project and a time at its end. What the thread does now is the row's tooltip
and its text for screen readers, and is the most live thing the host knows, in this order: the running turn's own step
in the words the sidebar's row says it in ("Running bun run test", "Editing
notes.md"), or **Permission** or **Input** while the turn waits for an answer
([DESIGN.md: the state table](../../DESIGN.md#colour-roles-and-surfaces)), the board's activity line on Code, the task of
the agent run working in the thread, how far its plan has come, or the Project
name when the host said nothing. A turn the host reports a start time for
says at the row's end how long it has run ("12m", spoken as "Working for 12m"),
as does an agent run; a thread whose host reports none (an older host) says when
it last moved. A fact
the host does not report is left out rather than invented. The time is read at
minute resolution from the shell's once-a-minute clock. A host name appears
only when the window is reading a host that is not this computer. A run reports
under the running thread it belongs to rather than as a second row, and is its
own row only when its thread is resting. A row opens its thread. The section
reads what the window's controllers already hold, so it is full on the page's
first frame; the run list is one read when the page opens and again when the
thread lists change, so it adds no timer. Working and Computers share that
one read: at most one is in flight, and the changes that arrive meanwhile (a
streaming Chat reply moves the thread lists on every delta) become one more read
once it lands. The turn start and step ride on the same navigation rows as the
executing flag (see [Architecture: persistence](../architecture.md#persistence),
fast thread reads), so a remote window sees them for exactly the threads it can
already list.

#### Finished since you looked

**Finished since you looked** lists the threads the sidebar counts as Finished,
latest first: a turn that ended and that the person has not opened since
([what Finished means](workspace.md#what-finished-means); maintainer decision,
2026-12-23). It is the sidebar's own rule over the same rows, Chat threads and
threads with No Project included, whichever thread is under Home, so a thread is
on Home exactly when its row in the sidebar says Finished. One the person pinned says it under **Pinned**. Opening a thread takes its row off Home as it leaves
the sidebar's group. Before them stand the threads whose row in the sidebar says
**Failed**, latest first, with that mark and that word on their line, and the
sentence under Home's title counts them on their own ("one failed and three
finished since you looked"). The number beside the heading counts every row
under it, those that failed too. They stay until another turn runs or the thread is
settled, as in the sidebar. The Board and the Inbox ask another question, whether the
thread is settled, and say so in their heading. This heading opens the Inbox,
where the threads that failed and those the Board lists as Finished stand, opened or not.
Before this Home listed those too, and said "5 of 8" beside a sidebar with
nothing under Finished.

A row is the mark of how the thread ended, the title, then one line that names
the Project, or
**No Project**, and ends with its age, which stays whole where the row is
narrow. The window knows that much without asking, so the list is full on
Home's first frame. Between them the line says what came out of a Work or Code
thread, from facts the host's board already has: the files changed and the pull
request with its state ("4 files changed · Pull request #41"), or what a Work
thread made. An empty or a stale fact is left out rather than said as none. At
the row's end stands **Review**, which opens the thread on Review, when the
thread changed files, else **Open**; both show while the pointer or the focus is
on the row. A Chat row, and
one whose facts have not arrived, shows its Project and age and offers **Open**.

#### Plan limits

**Plan limits** shows the plan's windows as meters, the ones closest to their
limit first and four at most, and is on Home only while the provider reports
one. A meter is the provider's mark, the window, what is left of it as one
track, and its reset when reported. The fill and the announced value measure
what is left. A low window fills in a danger tint; an exhausted one
says **limit reached** in danger ink above an empty outlined track. It reads the
window's one plan reading, which the rail's rings already hold, so it asks the
host nothing more and always agrees with them. The heading opens Settings ›
Usage.

#### Pull requests

**Pull requests** lists the person's open pull requests across every Code
Project the window can access, from the cached Project pull-request snapshot,
with those whose review was requested from the signed-in person first. A Project with a [GitHub login of its
own](pull-requests.md) counts them by that login, as the Pull requests page
does, and so do its failing checks. A pull request that is both is listed once,
as waiting. Anything that is neither is left out. A row shows the title and its number, and leads
with one mark for what it needs: the amber clock while it waits on the person's
review, the red cross for failing checks, the green check once they pass, else
the pull request's own state. The repository and the words of that state are
the row's tooltip and its text for screen readers. A row
opens that pull request's existing review for its Project. Reading the
snapshot does not poll; the existing per-Project refresh cadence, an explicit
refresh on the Pull requests workspace and that page's
[first-visit fetch](workspace.md#boards-and-integrations) are what move it.
GitLab Projects join the list on the same read when the host includes them:
a merge request reads `name!12`, and "yours" means its author matches the
person's GitLab login on that address, read once per Home visit from Settings
› Integrations and never on a poll or Refresh. GitLab merge requests appear
only in windows on the computer running Octant: a remote window, such as a
paired browser or phone, asks for GitHub's view alone and shows none, and
nothing is "yours" there. Opening a merge request shows the same review and
merge controls as [Pull requests](pull-requests.md#local-actions).
The read is one query of the window's authorized snapshot, so a remote window
sees only the Projects it was granted. Where GitHub is off, Home leaves the
section out. A sign-in, storage or access problem is one line with **Connect**
or **GitHub settings**, which open the connection in Settings, said once for
this section, the issues and CI failures. A rate limit or failed check says
what happened.

With none, there is no section. A read that fails or is refused says "Octant
could not read pull requests." with **Try again**. A snapshot no refresh has
reached says "Pull requests have not been checked yet.", and one where some
connected Project was never refreshed says "Some Projects have not been checked
yet."; both offer **Open Pull requests**, where the refresh is, except on a
quiet Home. Pull requests and CI failures share one read of the snapshot.

#### Recent work, New issues and Open issues

**Recent work** combines the board's Code and Work threads with the Chat rows
the window lists, newest activity first. A card keeps its Project, branch and state, the
word and mark of the [Board](workspace-presentation.md#board) lane it stands under (Working,
Finished, Paused, or Settled for an old Done mark). Missing Git facts alone never make it read Finished. Its age, and so its place, is the one the thread's sidebar row shows
([Workspace: one age on every surface](workspace.md#thread-visibility-and-completion)).
A delayed or refused card read leaves the other rows available.
It is on Home only while nothing waits, works or has finished, and the sidebar
lists no threads: beside an open sidebar it was the same list twice. Threads that
run or wait on the person are left out, by the requests in Needs you as well,
since a finished turn can leave a decision after its thread goes idle. A row
opens its thread. The heading opens nothing and shows no count.

**Open issues** lists open issues nobody has been assigned, from the recent
repositories and then Linear, the most recently updated first. **New issues**
lists the same issues newest first by when each was opened, from the same
fetch. The issue icon and identifier take the reported issue state colour.
An unknown state stays neutral. A host that predates the opening date, or
one that could not read it, leaves an issue undated. It follows the dated
ones, so no issue is dropped for a date the host did not send. Picking an
issue starts New thread with it
attached as the thread's Create from. The heading opens the Issues page, or
Linear's issues when GitHub is off, since the Issues page cannot show Linear's
rows. With neither GitHub nor Linear on there is nothing to list, which
Customize says ("GitHub and Linear are off."). If a source fails, rows from the other source remain available.
With no rows to show, Home reports the failure instead of claiming the list
is empty.

#### Today and this week

Turns, runs and questions found in replies come from the Projects this window
has open, not every Project on the computer. While others exist, one quiet line
at the foot of Home names the ones counted ("Turns, runs and questions in
replies are counted for harbor only, open in this window."), so a number is
never read as the whole computer's. It leaves when every Project is open.

One short strip of real numbers: today's turns ("9 turns today, 1 failed"), then
four counts over the chosen period, **pull requests merged**, **issues closed**,
**releases published** and **successful runs**, each a number and its words on a
line of its own ("4 pull requests merged"). A count of none, and one that
could not be read, are left out, so the strip holds only what is true and
large enough to say (maintainer decision, 2026-12-23): it drew zeros and dashes
before, and a dash, "Unavailable" and a source line read as four different
states. With nothing to say there is no strip. When every count's read failed,
one line under what the strip still knows of today says "Octant could not read
your activity." with **Try again**, and the turns' own failure says so the
same way.

The heading reads on into its period, which is the control: "Today and", then
**this week** (Activity timeframe). A period the person chose keeps the strip
when it holds nothing ("Nothing recorded in this period."), so the way to
another one stays. The comparison with the previous stretch and where the count was
read (**Your GitHub account** or **Recorded by Octant**) are the line's tooltip
and its text for screen readers. A count with records behind it is one button
over the whole line and opens a drill-down dialog listing the records (at most
25 a page against the frozen snapshot); a run is named by its
thread and says when it was, its Project and that an agent did it, and how it
ended while the list holds runs that ended in different ways,
never an id, and opens the thread; a record's time is the time of day today, the
day and the time before that, and the year only in another year, with the whole
date in its tooltip; a pull request
or issue opens its GitHub page. The comparison is given only when the read is
complete. Runs always read Octant's journal; the choice of source, in the
section's arrange menu (History from), applies to the three delivery counts. A
count pinned to its own timeframe before Home was arranged by widgets stays in
the settings and is not read.

Today's turns come from the host's turn diagnostics, read once when the page
opens and once per Refresh. The host keys each bucket by its UTC hour. In a zone
a whole number of hours from UTC each bucket is one local hour. With a half-hour
offset a bucket straddles two and counts in the hour it starts in. A widget that
asks for the read as a chart draws the day's
total over its bars by hour, with the current hour marked. Hover or focus gives
the time and count, including zero. Tab enters the chart once. Left, Right,
Home and End move between hours.

Recording is journaled: a confirmed pull-request merge, each issue closure it
caused, and every finished run become one activity fact per linked thread; an
issue outside the pull request's own repository is not counted. Facts dedupe
by identity, so a delivery witnessed by several threads counts once, and a
run's first terminal state wins. A delivery title longer than 256 UTF-8 bytes
is cut on a code-point boundary rather than dropping the record. A run counts
as canceled when the person stopped it: Chat, Work and agent runs journal a
cancelled outcome, and a Code turn counts as canceled when the journal recorded
the person's stop request before it was interrupted. Any other interruption,
such as a restart, counts as failed.

The read authorizes every record against the thread that witnessed it and
freezes the answer in a snapshot that the drill-down pages from. Losing access
to any witness, including one that counted only toward the comparison, or a
change to the Project set expires the snapshot, and the page answers
`authorization-changed` with no totals.

A GitHub source answers through the connected account's `gh` and counts only
that account's own merges, closures and releases. Each count is a
date-bounded read per connected repository: merges and closures through
GitHub's issue search, releases through the repository's own list. A release
counts when that account created it and it was published inside the range.
The release list is ordered by creation, so the walk stops 30 days before the
range begins, and a draft created earlier than that and published inside the
range is not counted. A count reads partial only when a repository could not
be read or a range holds more than 200 matches per repository, and it says so
when its read is partial, stale or unavailable. When GitHub is signed out or
its sign-in lacks secure storage, Home uses Octant's records, and the count's
tooltip says so. A connected account whose read reached nothing (GitHub
activity off, a missing read scope, or no Project on GitHub) says "GitHub
activity is not available for your Projects." in the records' dialog, never
"Not connected.", which sat beside that account's own issues and pull requests
(maintainer report, 2026-11-29).

The timeframe and the source are kept beside the sections in the `homeCards`
setting: **This week** by default, reading the signed-in GitHub account by
default. A timeframe resolves to a half-open `[start, end)` instant
window plus an optional comparison window in the person's own time zone and
week start (Sunday = 0 through Saturday = 6). **Today**, **This week**, **This
month** and **This year** run from the local period start to now and compare
the same wall-clock position already elapsed in the previous period
(Wednesday to last Wednesday at the same wall time, even across a
daylight-saving shift), capped at the previous period's end and omitted while
the current period has just begun. **Yesterday** and **Last month** take the
whole civil period against the whole previous one, so a skipped or repeated
hour reads as a 23- or 25-hour day. **Last 24 hours** counts exact elapsed
milliseconds against the preceding exact 24; **Total** runs unbounded to now
with no comparison. A custom pair of strict `YYYY-MM-DD` dates covers both
whole local days, refuses impossible or reversed dates, and compares the
equally many civil days before it. A confirmed repository access loss
invalidates cached reads and frozen pages for that account and repository,
even when it contributed only to a comparison. An older read still in flight
cannot restore those records, and the initial view is refused the same way
when the admitted Project or repository set itself changes while the read is
gathered.

#### Handovers

**Handovers** offers **Continue from checkpoint** with the local time,
thread title, mode and source for [enabled checkpoints](hub-and-spokes.md#moving-a-personal-conversation)
in Projects the window can access. Show these only while the source
does not answer. Check again before opening a new paused thread.
A failed check leaves the checkpoint available for retry.

The section offers incoming [Git handovers](code-worktrees.md#git-handover)
on desktop before recent moves. Name the source, repository and branch.
Match the saved notice to local Code Projects without a network fetch.
**Continue** requires an explicit Project choice and confirmation to fetch
the branch and open a separate paused thread. A retry opens the same
thread. Hide the offer once continued or if its receiving grant changes.

The section also shows recent [received threads](hub-and-spokes.md#moving-a-personal-conversation)
on this computer. Each row names the source computer and opens the existing
local thread without starting a turn. The desktop window reads up to 32
active receipts from the latest 64 incoming events and displays the ones in
its current navigation. Match both the thread kind and id on the receiving
computer. Require a current receive grant
and the window's current Project access. Omit hidden, completed, snoozed,
purged and subsequently moved threads. Refresh on request, on a workspace
change, when the window becomes visible and each minute while visible.
The heading opens the matching rows over Home. Outside the desktop app there
is no section, and Customize says "Handovers continue in the desktop app."

#### Local servers

**Local servers** lists the dev servers and other listeners running in the
host's Code Projects: the Code Environment's Local servers read host-wide,
across every active Code Project the Project bootstrap lists, which today does
not vary by window (see
[Architecture: security and authority](../architecture.md#security-and-authority),
Local servers and Running services). A row is the server's name (its framework,
else its runtime) and port with the Project and the branch or thread it belongs
to, over one line that says the one thing the person most needs: a refusal,
then a note, then why a control is withheld, then the server's health
("Listening", "Not responding", "Not checked"; never a colour alone) and the
host's name when the window is reading a computer that is not this one. A
server Octant does not own says **Not owned by Octant**. Such a server is
listed only while nothing names another editor as its starter, which does not
show who did, so neither the row nor its Stop confirmation says Octant started
it. Each row has **Open** and **Stop**. Open places the page the host prepared:
as a Browser tab of the thread whose own worktree the server runs in, otherwise
in this computer's own browser, and only there, so a window reading another
computer never opens that computer's loopback address on its own. In the
desktop app, a window whose Computer filter is narrowed to one connected
paired computer lists that computer's services instead, names it, and offers
an Octant-owned, listening server in a thread **Open** and **Open in browser**,
which show the page live on this computer (see
[Architecture: security and authority](../architecture.md#security-and-authority),
Forwarder and signer on the device). There a row also offers **Forward port**,
which forwards the port as raw TCP to this computer's loopback for an hour
whether or not it answers as a web server; a server whose socket `127.0.0.1`
does not reach is not offered it. What a live Open cannot do rides on its
buttons, and a row without Open says in its line why it opens only on that
computer ("Octant didn't start this server, so it opens only on Studio.").
While that computer is not connected, Home says it cannot check it rather
than listing this computer's servers under its name. Stop is the Environment's
authorized stop unchanged: a server Octant owns stops at once, one it does not
own asks for the same confirmation naming process, folder and port, and a Stop
the host will not offer is explained in the line with no control. A server in
the Project folder itself is no one thread's, so it is judged as the person's
own, approval-gated, even when a Plan thread works in that folder. The read
runs every five seconds, the Environment panel's cadence, only while Home is
open and the window is visible. When the host cannot scan, Home says it
could not check rather than that nothing is running, and a refused refresh keeps
the last listing.

#### Computers

**Computers** lists every host this window is connected to: this computer,
paired remote hosts, devboxes and servers. A row names the host and says
whether it is connected, reconnecting or offline, in words. A connected or
reconnecting host this window may read shows small monochrome bars for CPU,
memory and disk, each with a percentage; disk is left out when the volume
could not be read. A host that is connected but which this window has no
authority to read shows as connected with no figures. An offline host shows
when it was last seen and no bars. A read that fails drops that host's figures
until a later read succeeds, rather than showing old figures as current. The
host this window was opened from reports how many agents run there; any other
host does not, so its row shows no count. A row opens Running filtered to that
computer. With this computer alone and no agent running on it, there is no
section. The read asks for each host's
load about every ten seconds while Home is open and the window is visible, and
stops when the window is hidden. A host whose last read has not answered is not
asked again, a read that takes longer than five seconds is abandoned and leaves
that host without figures, and closing the page cancels the reads in flight.

#### Automations

**Automations** lists the automations on this host: when each runs next and how
its last run went ("Last run: finished"), in the state table's words. A row opens that automation.

#### CI failures

**CI failures** lists the failing checks the pull-request refresh already
recorded, on the signed-in person's open pull requests and on the current
branches of Code Projects, most recently failed first. A current branch is the
branch of an active thread's available checkout; the read does not observe
checkouts itself. A pull request from a fork (the list read's
`isCrossRepository`) never matches a current branch: its head branch is a
branch of the fork, whatever its name. A row shows the check name, the
repository and number when the pull request is the person's or the branch when
it is only a current checkout, and how long ago the check finished failing. A GitLab
merge request's failing required jobs, which the refresh reads for at most five
failing rows, list the same way with `name!12`; the widget is available when
GitHub's read is or when the host included GitLab, and **Start a fix** for a
merge request opens a draft whose first line is "CI is failing on merge request
!12: <title>", followed by the same check, branch and repository lines as
GitHub's, whose first line stays "CI is failing on PR #12: <title>". The
refresh's rollup carries the name and the finish time; it does not carry a log,
so a row never invents one. **Start a fix** opens a new Code task draft in that
Project with the failing branch as its chosen base branch and a new worktree as
its workspace, since the current checkout may be on another branch. The pull
request, check, branch and repository are already written in; the rollup
carries no failure text, so the draft quotes none. It does not start a turn;
the person sends it. An automation already at work on the branch is offered
first, so a second fix is not started beside it. A pull request from a fork
offers no Start a fix, since its branch is not in the Project. Sending,
switching the draft's Project, or starting a new draft lets go of that branch.
The section shares the pull requests' access check and snapshot. Customize says
"No failing checks on your pull requests." only after a complete refresh, and
an unchecked or stale empty snapshot says which it is.

#### Your repositories

**Your repositories** lists the GitHub repositories the person's connected
accounts can reach that are not yet on this computer, newest activity first
(by `pushedAt` from the existing repository-catalogue listing, merging across
multiple connected profiles and falling back to upstream order when absent;
zero new GitHub API calls or scopes). Repositories whose `host/owner/name`
(case-insensitive) already matches an active Code Project's connected
repository or a completed managed clone operation are left out. Each row shows
`owner/name`, visibility (and enterprise host when not `github.com`), last
activity age and **Clone**. Pressing **Clone** opens Octant's existing GitHub
clone dialog directly on the destination or confirmation step for that
repository (with **Back** returning to the picker); the widget starts no clone
itself. The heading opens the bulk Clone repositories dialog. When every
reachable repository is already local there is no section, and Customize says
"All of your repositories are already on this computer." When only the recent
pages are known to be local, **Browse repositories** still opens the catalogue.

#### Branches with work to push

**Branches with work to push** runs one bounded, local-only host Git read with
zero network calls (`GET /api/code/branches-to-push`, local window only) over
this computer's authorized active Code Projects' main checkouts and active Code
threads' available checkouts, counting `@{upstream}..HEAD` inside confined
local Git. Only named branches with a remote tracking upstream and at least one
commit ahead are returned. Each row shows the branch name, commits ahead (for
example, "2 commits ahead"), the Project name (and thread title when an active
Code thread owns that checkout) and **Push**. Pressing **Push** closes Home and
opens that thread's existing `code-git` Commit/push pane when a thread owns the
checkout, or opens the Project when none does; Home never pushes on its own.
The heading opens every unpushed branch in a dialog over Home. A failed read
says "Octant could not check local branches." and is never drawn as empty; a
remote window, or a host that lacks the read, is left to Customize to say.

#### Automations due today

**Automations due today** shares the page's one `automations` fetch with
**Automations** and **CI failures** (zero new requests or timers). It lists
enabled automations whose `nextDueAt` falls on today's local calendar day,
ordered ascending by next run time, showing the local clock time and last run
outcome. It lists what is due across all Projects, whichever the window has
open, and names each Project alongside the time. A row opens that automation;
the heading opens Automations.

#### Pinned threads

**Pinned threads** shows active sidebar pins across Chat, Work and Code.
It reads the window's Code threads and the sidebar's Chat and Work rows
regardless of the selected mode. It excludes archived threads and Project
conversations. Each row shows the thread's live state glyph, title and last
activity age, plus its Project and branch when present. A Code thread the
board has read uses the same row and status chip as Recent work. One press
closes Home and opens the thread in its own mode. The heading opens nothing and
shows no count; the sidebar's Pinned section holds every pin.

### Customize Home

**Customize Home** arranges the same page rather than another view of it
(maintainer decision, 2026-12-23; a grid of tiles in three sizes stood in its
place before, and what a person arranged there was not what they then saw). The
header turns into "Customize Home" over "Drag a section to move it. Home shows a
section when it has something in it.", with **Add a widget** and **Done**, and
**Reset** first while the order is the person's own. Focus goes to Done on the
way in and back to Customize Home on the way out.

Every section stands in its column while the page is arranged, as wide and with
the rows it has on Home; one with nothing in it says why in its one empty
sentence. What a section holds stays in view at full strength but out of reach, so
a drag or a press never opens a row; dimmed, a section that is shown looked hidden
(2026-12-28). Each heading adds two controls and moves nothing:

- a **grip** in the margin before the name ("Arrange {name}"). A section is
  dragged by its grip or its heading onto the place of another, in either
  column, or to a column's end; the one picked up stays in its place at half
  strength and the place it would take carries the accent edge. The grip's menu
  opens when a press is let go without moving, so a press that moves drags, and
  makes the same moves from the keyboard: **Move up**, **Move down**, and **Move
  to the side column** or **Move to the main column**. The activity strip's menu
  also holds where its counts come from (**History from**: Your GitHub account
  or Recorded by Octant). After a move, focus stays with the section.
- **Hide** ("Hide {name}") at the heading's end, an open eye while the section is
  shown (2026-12-28; a crossed-out one on every section read as a page with
  everything hidden). Focus then goes to the next
  section's grip, else the previous one's, else Add a widget. A hidden section
  reads nothing and is offered again in the gallery.

A column with nothing in it says so and takes a section dropped on it. Every
change is stored as it happens, starting from the person's last change rather
than from settings that have not come back yet. **Reset** brings back Octant's
own order and keeps the timeframe and source, which are not the order's. It then
leaves the header, focus goes to Done, and **Undo** is offered for five seconds.

**Storage.** The order is the `sections` field of the `homeCards` shell setting,
so the host's windows and paired browsers share it: a list of placements, each a
widget id and its column (`main` or `side`), at most 32. Absent means the person
has arranged nothing since Home had sections; `null` is Octant's own order
written on purpose, which is what Reset writes; `[]` is every section hidden. A
replacement without the field keeps the stored sections, so a client built before
them keeps them when it saves. A section whose widget is no longer
available cannot grant a new read. It stays out of the live page.

**Boards from before.** A board of tiles becomes sections the first time it is
read, and is rewritten only when the person next changes it. Every widget on it
is kept, in its order: numbers go to the side column and everything else to the
main one, the sizes are dropped, **Today** and **This week** become the one strip
where the first of them stood, and **Finished since you looked**, which no board could hold, is
put straight after what waits or works where either was shown. A default widget
switched off before boards existed stays hidden until Reset. The stored board is
left as it is for a client that still reads it.

### The widget gallery

The gallery is a dialog in the large size
([DESIGN.md: Overlays](../../DESIGN.md#overlays)), so a widget is chosen by what
it looks like (maintainer decision, 2026-12-26; a 308px panel of names stood
beside the page before). Its title is "Widgets" over "Add what you want to see
on Home. A widget shows once it has something in it.", then a search field
("Search widgets", focused when the gallery opens) and a body that scrolls and
fades its last 32px. It keeps one height while a search shortens the list, so the
field stays under the pointer. Escape leaves the form of **Make a widget** first, then
closes the gallery, and focus returns to Add.

**Yours** lists personal widgets and pinned Canvas blocks and offers
**Make a widget**. **Octant** lists built-in widgets. Each group puts the
widgets still available to add first. The widgets are cards, three in a row
where there is room: a small picture of two example rows, the name, a short
description and **Add** or "On Home". The picture is drawn from words Octant
ships and never from the person's own data. A name in Yours keeps the card's
whole line, over Add and Delete. **Delete** in Yours removes a
personal widget from both Yours and Home.
Search matches a widget's name, read label or source. With no match the
gallery says "No widgets match." **Clear search** empties the field and
keeps focus in it. Yours with none is one line: "No personal widgets yet. Make one or pin an artifact block." **Add** places the widget at the end of the column it
belongs in. Home holds each widget once and at most 32; when full, the gallery
says "Home holds 32 widgets. Hide one to add another." and Add is off.

### Built-in and personal widgets

Octant's built-in widgets come from `octantHomeWidgets`. The host supplies
each read and every action keeps its own permission checks.

Personal widgets are data only in `homeCards.customWidgets`:
either a read widget created via **Make a widget** in the gallery's **Yours**
part from a title and one of Octant's reads, beside an example of how it will
look (no icon is asked for, since a section's heading has no mark), or a
read-only pinned
Canvas block created via **Pin to Home** on displayable blocks of a saved
Canvas (never running prototype scripts or actions, and saying in one line, with
Try again, that the Canvas could not be read;
[Workspace: New thread and Home](workspace.md#new-thread-and-home)).

## Needs you across surfaces

**Needs you** surfaces (Home's Needs you section, answering from Board cards,
the command palette, the Inbox, and the Review page for decisions) each read
the same host list described with [Home's Needs you](#needs-you) (the
pending-requests read); each surface's own paragraph says when
it reads. Each item names its mode, Project, thread and title, kind, text,
options where the mode has them, and when it was asked, and carries the handle
that mode's own answer command takes, so a surface answers in place through the
commands the open thread already uses. A Code or Work approval also says
what it approves (`approves`): one tool call, or a move into or out of Plan.
Every surface answers only a tool call; an approval to enter or leave Plan
changes the level the thread's later turns run at and, leaving Plan, accepts a
plan only the thread's approval card shows, so its row offers **Review
request**, which opens the thread, and so does an approval from a host that
does not say. An answered or ended request is gone
from the host's next list. A scripted workflow's question is listed on each of these surfaces as a row
of its own ("<workflow> asks: <title>"), because it belongs to a run and has no
thread; the [Inbox page](workspace.md#inbox-page) says how it opens and folds
there. A choice that asks for a reason is reached through **Open run**. A row, a
slot and a palette command answer through the shell's workflow access and
never name a thread.
The [Inbox](workspace.md#inbox-page) lists each
decision, waiting subagent and agent's own harness approval once. Subagent
requests open in Agents and agent approvals in their thread. The **Needs you**
tab opens one set of choices at a time. Choosing an option previews it until
**Reply** sends it. The filters (**All**, **Urgent**, **Decide**, **Stuck**,
**Finished**, each with its count) narrow that tab. Urgent is the decisions marked urgent, Decide every decision,
proposal and workflow question, Stuck every other approval, question and waiting subagent, and Finished the
[finished threads](workspace.md#inbox-finished) the Board lists. A chip with nothing stays in place
with a count of 0, and its list says so in one line. Assigned GitHub and
Linear work have their own tabs. A due follow-up shows under All only. The
waiting items are grouped under their Project (a folder mark, the Project name,
its count, and "N urgent" when any), with waits that belong to no Project under
"No Project". A group holding an urgent item that is not deferred comes first, then the group that
has waited longest; inside a group urgent items lead, then the oldest, then
deferred ones, urgent or not. The choice lives in the open Inbox and is not remembered. A
finished turn is never counted by the page, the Inbox's tile or the dock badge.
All lists it under the requests, in the Finished list with its own count
(maintainer decision, 2026-12-23), and its one-shot banner is unchanged. The list is read at a local
window or a paired device, which reads under its own scope. Home's Needs you and the
Inbox also list the host's waiting asks (an MCP tool approval, a Project
memory or routine proposal, an image offer, a Browser approval or sign-in
card) as `WaitingAskRow`s: the thread, the Project, the wait, one line of
what is asked and the detail its card shows. A row offers the ask's two plain
answers only when the host marks it answerable in place, which the host
does for no kind today because each ask's card shows more than its row (a
Browser row names its profile and whether a terminal asked), and **Open thread**
always; on Home these rows follow the requests in the same section, and the
Inbox files them under their Project and counts them
under All and Stuck, except a memory or routine proposal, which the person
decides and Decide lists. Each ask's thread counts once toward the Inbox's count. Code's Board, the command
palette and the Review page list requests only. What the list includes and leaves out is in
[Architecture: pending requests across modes](approvals.md#pending-requests-and-turn-decisions).
With every window closed, the desktop menu bar carries the same waiting threads
as its **Needs you** section, beside **Working** and **Finished since you looked**;
a row opens the thread. It is described in
[Architecture: desktop menu bar](workspace.md#desktop-menu-bar).

The command palette opens on a **Needs you** group when this window can read
that list, above the person's five recent threads, the acts on the thread in
front and the places
([DESIGN.md: Menus](../../DESIGN.md#menus)). It has one row per waiting thread, titled with the thread and
detailed with its mode, what it waits on, and how long, and Enter opens the
thread (when every request on a thread is a subagent's, Enter opens that
child's Agents tab). A waiting subagent gets one **Review request** command and
no Approve or Deny; an agent's own approval, or a Work agent's own question,
is only its thread's row, which opens the thread, and so is an approval to
enter or leave Plan, or one whose host does not say it approves one tool call.
Each other approval also gets **Approve** and **Deny** commands, so typing
"approve" finds them; they answer through the mode's own approval command
without opening the thread,
and a refusal shows as a notice. A question's choices are not listed, so its row
opens the thread. A decision has one row (Enter opens the thread) and one
command per option, titled with the option's words and the thread, so typing an
option finds it (its detail is part of the command's detail text, and there is
no note here); running one sends those words as the thread's next turn, the
same send the card makes. The palette reads the list each time it opens and never on a
timer. With nothing waiting, or at a remote window, the group is absent, and the
composer `/` list never carries it.

## Welcome screen

Chat, Work, and Code start a thread on the same screen, [New thread](#new-thread):
one question (`--oct-text-title`, 30px at the default interface size, tight
tracking `--oct-tracking-tight`, never the accent in any style) directly above one
composer, with nothing over it (maintainer decision, 2026-12-27; an aperture
mark stood there from 2026-12-11). Once a thread starts, its composer is docked
at the pane's foot. The question's words are the regular weight. With no Project
it asks "What are we building today?"; with one chosen it asks "What should we
build in **Octant**?", where the name is in the strong weight and is the
Project's picker, with a fill under the pointer and while its menu is open. A
surface that has fixed its Project names it the same way without a picker. A
long name gives way to an ellipsis and stays whole for assistive technology, so
the question is always one line. Fresh installs open welcome screens on the
Ridges pixel backdrop (silver
crests and subtle accent horizon glow with a quiet sky behind the heading,
respecting Reduced Motion and Increased Contrast). **None** as the background's
Source on Settings › Appearance gives the plain page, and picking a source again
brings back what it last drew
([Application ground](application-ground.md)). On start screens the
composer keeps in its box what the message needs and says where and how the
thread will run on a line under it
([DESIGN.md: Composer row](../../DESIGN.md#composer-row)). An empty Code Project
conversation renders the same centered headline, and outside
sessions discovered in the folder appear in a quiet, dismissible single-line
strip above the composer rather than a solid primary button row.
One line may stand under the question, and only when the thread will not be an
ordinary one ([a coordinator's](#the-coordinator-option)): "Pick a project, or
just start typing" stood under it on Code and Work before (maintainer request,
2026-12-03), and the composer's placeholder carries the sentence. The start
screen names no time of day and counts nothing; what is
running and what waits for review are listed on Home and in the sidebar. A start screen, with a Project chosen or not, has no tools of its own but
Environment, which a draft shows as its one tool (see [New thread](#new-thread);
maintainer decision, 2026-12-05): no right dock, no bottom panel, no controls
for them in its header and no uncommitted-changes count on the stage's top row,
and nothing opens them (no switch, shortcut or menu item). It stays
clean until a thread exists, and the tools come back with it (maintainer
request, 2026-11-18; before, a Code start screen with a Project offered the
Project's Terminal and Browser in the dock, and the top of the window showed the
checkout's change count, and a press on that count opened the dock on the home
screen). Choosing the Project keeps the draft (see [New thread](#new-thread)). Send
on a Code start screen with no Project chosen stays live and answers in the
pill under the box, "Choose a Project first. A Code task works in a
folder.", rather than greying out with no reason. Every
start screen's composer asks "Ask anything…" under its question, and the message
field keeps its accessible name.

The question belongs to a new task only. When the same composer serves a
decision, such as reviewing a planner's proposal, the caller replaces the
question and quiet line with a heading that names the decision ("Review the
planner's proposal") and the proposal's title, set at the dialog's top-left with
the fixed proposal text directly under them in the composer. Rendered review
showed the question above a fixed proposal read as an invitation to write a
different task.

A mode with nothing chosen shows New thread with no Project, and the Project's
picker leads the line under the box. A chosen Project stands in the question.
**Home** is a page of its own ([Home](#home)). No start screen has tabs or
action tiles: adding a folder lives in the Project's picker. Their
anatomy is in [New thread](#new-thread); the rules are in
[Workspace](workspace.md#new-thread-and-home).

Chat, Work, and Code welcome composers share the composer's box and one
first-read hierarchy: one question, then the
composer. In light the card is workspace white on the
`--octant-app-background` well, not the grey floating fill — that fill reads
as a sunken field. In Code the **Where** control joins the line under the box
once a Project is chosen: one quiet control in which each fact stands behind its
own icon, such as `main`, or `New worktree` and `From main`, then the subfolder
when one is set. It opens a plain menu of the shared
menu rows, "Where this thread works" (maintainer decision, 2026-11-17, after
comparing a clickable prototype of two directions): a radio pair (arrow keys
move, Escape closes and returns focus to the control) drawn as two described
rows, each with its icon, its name over its line and a check on the chosen one:
**This checkout**, "On <branch>", with the folder's path as its tooltip, and
**New worktree**, "Own branch, from <branch>", where a long branch goes on to a second
line and is never cut; then, each behind its own icon,
**Branch** (a fact for this checkout) or **Start from ›** (the base-branch
list, opening beside the row); **Subfolder ›** (the working-folder field in a
pop-out beside the row, which keeps what was typed when it closes); **Remember
for this Project** as a check over the line "New threads here start in this checkout." or "…in a new
worktree.", where it can be recorded, and as the plain fact "New threads in this
Project: Start in this checkout." where that is already so and chosen, never a
greyed box with a tick; and **Worktree
options…**, a small dialog with the **Branch name** field (maintainer decision,
2026-11-25), "Start from origin", the Remote and what the source resolved to,
reachable once New worktree is chosen. The field shows the exact name the thread
will get, the prefix and short id or words from the draft as Settings ›
Worktrees chose, numbered when a branch, a remote branch or a tag of that name
exists, and the person may edit it: a name Git would reject, one Windows
reserves, or one that exists or sits above or below one that does, is refused in
place, the field returns to the name that will be used and the line says why
(the field and the name on the control always agree), and clearing the field
returns to the derived name. Choosing another Project or base branch forgets a
typed or suggested name. When the host could not read every taken name the
derived name is the id name. **Suggest name**, below it, is the only thing that
calls a model, unless **Branch name** is **Semantic prefix (model)**: then sending
does too, and the line under the button says so. Otherwise it says which model the
draft goes to ("Sends words from your
message to <model> to name the branch. Nothing after a password, token or key
goes, and no path or address. Nothing is sent unless you press the button."),
is off while no words of the draft could be sent, and drops the answer, with a
line saying so, when the message, the Project or the model changed or the person
typed a name meanwhile (the request itself is stopped when the composer goes
away or the Project changes); a model that cannot answer leaves the name alone
("The model could not suggest a name."). Each composer's field has its own ids,
and the reason a name was refused is tied to the field. The menu keeps one size in both states: the branch row
swaps its words, never its place. It opens below the control, aligned to its
start. Every popup of the line (base-branch list, Project, Create from…) keeps its
width and its top edge: the list scrolls inside, skeleton rows while loading, lists read
before it opens ([DESIGN.md](../../DESIGN.md) principle 7). Create from is at most
400px high and ends under its last row, so a short list leaves no empty box. A control's native
tooltip is not shown while its popup is open, so it never covers the popup's
first rows. Choosing only sets the draft's workspace; the worktree is
created with the thread. The control's width may follow the choice; nothing else
in the line moves when the panel opens. Existing worktrees are not offered: the
host cannot start a new thread in one. Work keeps its working-folder control. The
computer is the
create-facing presentation of Octant's authoritative host federation: its
menu selects This computer, devbox, or another healthy capable host without
creating a second environment model. The line names it only
when more than one host is known, with a label for a Project's fixed host
([New thread](#new-thread)); nothing about delivery is asked up front (see [Principles](../../DESIGN.md#principles)). The Project
control is one menu: saved Projects to search, then Add Project from folder
and Add Project from GitHub repository. Choosing GitHub swaps the menu's body
for the managed-clone flow in place, so there is no second repository control
beside the Project. Access is
a titled menu at the line's end, and carries the
"Remember for this Project" switch.

The start screen has no image-generation control: a job needs a thread to
land in, and the Image generator surface serves everything else. Attaching an
image is a composer affordance and is available here.

No start screen shows how much of the plan is left (maintainer decision,
2026-12-27; pills with every window's share and reset stood under the box). It
says nothing a person needs to write a first message. Only once the account the
thread will send to is at its limit does the page say so, in the
[composer's pill](../../DESIGN.md#the-composers-pill): **Usage limit reached**,
"Claude Max resets in 2h 26m." It holds nothing back, and picking an account with
room takes it away. An account close to its limit says so
where it is chosen: the model menu's rail lists accounts with room first and the
ones at their limit last, in the person's own order within each, rings each
account's logo with what it has left, and names a limited account "Usage limit
reached" and a near one "Near usage limit" in words, never by a dot
([Thread view: model picker](thread-view.md#model-picker)). The provider's own
limit decides whether a turn runs. [Plan limits](#plan-limits) on Home and
Settings › Usage hold every window.

## First run

First run asks only what a first thread needs: a usable provider and a model
that thread can use. **No Project** is the initial choice only after Octant has
read the local host's platform, Code settings and Project list. Windows and
hosts that require a Git repository always need a Project. While any of those
answers is missing, the folder stays a requirement, so setup cannot promise an
unsupported draft or overlook a folder the person added.

With **No Project**, choosing **Start a thread** opens the normal Code draft.
Sending the first message creates the private folder and starts the turn.
If the person leaves the final step while settings are being saved, setup stays
open and the draft is not opened.

**Your first thread** shows the
[access](../architecture.md#security-and-authority) new threads start with as one
row under the Project and the model: **Access**, the level and what it means
("Ask first: you approve commands and edits"), and **Change**. Change opens
the composer's Access menu over the dialog, headed "Access for new threads":
Auto, Ask first, Accept edits, Plan and Full access, in that order. The menu
floats, so no choice is cut by the footer, and Escape closes it without leaving
setup (2026-12-28; as five rows on the page, the third was cut in two). The row
shows once a model is available. Auto is selected and
marked Recommended where the provider's reviewer or
[Octant Shield](shield.md#octant-shield-1) is available. Otherwise Ask first
is selected and Auto shows the reason it is unavailable. Full access reads
"Nothing is asked. No sandbox, still recorded", is never pre-selected and
shows the usual warning. Start accepts the access on screen and waits for the
host to record it. Skip leaves an untouched default alone. The choice applies to
new Work and Code threads until the person changes it in Settings › Threads, in a
Project or in the composer.

Setup also asks once whether
Octant may check for updates, and does not ask again whatever the answer
(maintainer request, 2026-11-12). The question is an Updates card on the
readiness view with one switch, Check for updates automatically, off until the
person turns it on; it is shown only in the desktop app, which is the only
window that updates anything, and the answer is the Automatic update checks
setting. Every step is optional from
the first one. Opening setup focuses the current step's heading so a long
provider list does not scroll past its introduction; Tab then reaches the
step's controls. Skipping preserves settled answers, waits for pending writes,
grants no authority, and creates no thread: provider, Project, model, and
permission readiness are checked again when work is requested. After Skip, or
in a later session with no ready instance, **Set up a provider** in the
composer opens Providers & Models and returns to the same draft. In Code it
is the primary action when both provider and Project are missing. Once a
model is available, a draft that requires a Project draws the Project's name in
the reading ink and explains that Send starts a thread in the chosen folder.
**Save draft** stays available throughout.
The Project picker groups saved Projects, folder and repository creation,
and a route to Code settings beside the Git requirement when it applies.
Clearing a selection where **No Project** is allowed keeps the draft without
creating a folder. **Create from** appears with the Code Project, or earlier
if the draft already holds a source.

Profile, the mode switches, and Navigator are not first-run steps. Profile
lives in Settings › General, Appearance in Settings › Appearance, and
Navigator's models in a section of Settings › Navigator & background tasks. No display name is inferred from the OS account. Continue retains
compact recent-task rows and their status and Git cues.

The rail uses an icon and a short label for each destination
([First-run steps](#first-run-steps)). **Model** appears only when a provider can answer and the
selected workspace has a selectable model. Losing the last available model
while the picker is open returns to **Providers**. The default model follows
the selected folder's original kind. A model chosen on **Model** updates that
default. The draft can also use the first selectable model without saving a
new preference.

The page scrolls, keeping save warnings, Skip setup and the page's action in
view below it. Skip setup is outlined, as a dialog's way out is, and so is
every other action in a page (Set up, Change, Install, Turn on, Check
connection); one button a page is filled, the page's own answer. On Providers
that is **Set up a provider** until a provider is ready, with Continue outlined
beside Skip setup, and Continue from then on. Filled grey, they were a third
look beside the outlined Cancel of the app's other dialogs. **Check again** is a
quiet ghost button straight after Set up a provider, because both act on the one
list: at the row's far end it stood 405px from its partner. None is bare text. A
group of answers is drawn as a Settings group (inset rows, rounded card).

The Project step offers active folders in a single list. It leaves out Chat
Projects, hidden private folders and disabled kinds. An existing folder keeps
its binding and its model defaults. **Choose a folder…** uses the same Project
creation surface as New thread. Git initialization stays an explicit choice.
A newly added folder becomes the first task's Project. Where supported,
**No Project** clears the folder selection.

The readiness view shows the Project, the model with its provider and the
access in Settings rows. **Change** opens the corresponding page, or the access
choices. A missing prerequisite
gets a **Set up** button and the heading names what is missing. The primary
action offers **Start a thread** when the model and destination are usable.
Answers still write through to the settings
that own them. First run records its outcome only after every answer has landed. When
the host refused an answer, the first press of Skip setup or the primary action
says so in a warning notice and records nothing; the next press goes on without
that answer, so a refusing host can never leave the dialog impossible to leave.
A refused outcome is reported the same way and the dialog stays open.
With a selected Project and model, **Choose a first message** offers three editable
starting points for the selected workspace. Code can suggest reviewing recent
changes when a connected repository is known. Choosing a suggestion previews
the text. Selecting it
again clears it. Going back clears the choice, and a different Project or
folder binding never inherits it. **Start a thread** opens the chosen Project’s
draft with the selected text, if any. Only sending the draft starts a run.

**Your other devices** stands between Updates and Optional setup, in a window on
the computer itself; a paired browser and the managed Nightly do not show it. It
is one row, **Octant Connect**, that says what it is for and ends in **Set up**.
Opened, the group comes into view and gives the person the choice of **Octant
Cloud** or **Use your own Connect** when [Octant comes with
one](octant-connect.md#the-address-octant-comes-with). For their own service it
asks for its address, then for a sign-in, then shows the code this computer is accepted
by, unless it is the first. Once it is in, the same switches as in Settings
follow: reach it through Connect, which is on, and sync the profile. They wait
for that because the service shows nothing of the account to a computer that
nobody has accepted. Nothing is contacted before the person presses a button
there, and until it is opened it says nothing about signing in. The rules are
in [Octant Connect](octant-connect.md#where-it-appears).

**Optional setup** groups the remaining choices in a flat list, last. Each
disclosure is a fold with a leading chevron. Opening one keeps its siblings and their selections intact. **Computer use** shows the current
desktop status; opened, it shows the same guided permissions and working test
as Settings. Merely opening it requests no access. Progress survives relaunch.

**Personalize Octant** offers theme mode, UI font and size, density and a live
sample. Changes use the usual appearance settings and settle before setup
finishes. **Import appearance…** opens the existing theme import in Settings.
Closing Settings returns to setup. This is separate from adding selected
provider folders as Code Projects on the Project step.

**Check capabilities** waits for **Check now**. It reports the selected model’s
tool support and the window’s live Browser support. It asks only to list running
terminals for the selected Project. It neither binds a folder nor starts a
shell. A refused list is distinct from a missing reading. For Code, only a
connected repository confirms a Git remote. A fallback host alone leaves it
**Not reported**. Changing the Project, binding or model invalidates pending
results. Both disclosures are optional and add no counted step.

Where available, **Bring in past sessions** follows the checks.
**Memory and capabilities** ends the group. Opening it reads the current
memory and helper settings. **Explore capabilities** covers Browser, helper
agents and person memory. Dismissing it leaves Computer use available. The separate **Updates** question appears above permissions and
optional setup. See
[Optional capabilities](#optional-capability-card-in-your-first-task).

The dialog keeps one height on every step, what Providers takes with its five
rows on a computer with none of them (44.5rem, at most 92% of the window and
the window less 48px), with each step's content from the top and the
body scrolling, so the title, the rail and the footer never move: as tall as
each step, the dialog grew at every Continue and the footer jumped down under
the pointer. A step opens at the top. While the body is scrolled short of its
end, its last 16px fade into a hairline above the footer; the hairline alone
cut through a half-shown row as if the list ended there. Scrolled down, its
first 16px fade under the card's top edge the same way, with no line. Opening a choice reveals its controls and
reserves room for the next row when possible. Keyboard focus stays on the opener. Reduced motion makes the move
immediate. Later results leave the
scroll position alone. A rail in a light wash of the
accent pairs the Octant mark, white on the accent, with a welcome, short step
names on 40px rows (the current one in the accent) and a quiet line drawing in
it: this is the one screen a person sees before they know the product, and all
in greys it looked like a settings page. Step
descriptions stay available to assistive technology. The footer keeps
**Skip setup** and the current action in view.
The final actions fit in one row at 320 and 350 px with 13 or 16 px text.
The dialog can use half of each outer margin before the actions wrap for
larger labels. In a narrow dialog the
steps move above the answers and scroll with them. At the smallest widths
only their icons show. In a very short window the
dialog can also scroll to keep the footer reachable.

The Providers step opens with **Choose your providers** and one line: what a
provider is and that one is enough, or, once one is ready, that the connections
can be changed in Settings. **How providers work** explains that Octant runs on
this computer, first run enables a detected Claude Code or Codex, and other
detected CLIs stay off until the person turns them on. A summary then names
what works ("Claude Code is ready", or "2 providers are ready: Claude Code and
Codex"; "can answer" when one of them is degraded), or says "No provider is set
up yet". The count of additional providers sits beside setup, followed by rescan.
Keep the group visible as accounts scroll when the pane has room. A narrow
dialog shortens the labels while keeping full accessible names. **Check again** names the computer in
its description. **How providers work** keeps a route to Provider settings when
account setup opens in place. The rows sit directly on the dialog surface, separated by a single
inset hairline. A short list uses the spare height for more space around
each account. The dialog's top and its rail stay in place as steps change. Setup
guidance, pending steps and neutral states draw their secondary text a
little closer to the theme's primary text for legibility. Expanded rows
share a rounded wash with their actions.
The version a check reported sits beside the provider name while Manage is open.
The list is every provider Octant supports, on a new computer too: the accounts
the host holds, then the kinds it holds none of. Ready providers come first, then
degraded providers that can answer, installed ones that are off, then the
rest. A provider that is on and needs attention comes ahead of those
that are off or missing. Among the kinds with no account, those Octant can
install lead, then those a scan found. Past the first five, rows fold
behind **N more providers** above the list with a down chevron. The same button reads **Fewer providers**
with an up chevron when expanded. A hairline above the footer marks content still below the fold. Leave space above the secondary controls
and footer. Once the person has used a row, rows keep their places
until they leave the step, so the row never jumps or folds out of sight, and an
account that arrives for a kind takes that kind's row.
Each row gives the provider's mark a dedicated leading column so the name and its
one state line (dot plus word, matching Settings › Providers & Models) share one
vertical edge. Every mark is at full opacity; on a light ground, coloured marks
take a little of the label ink for contrast. The state word says what is
missing, and one button at the trailing edge says what to do about it, its
accessible name ending in the provider's:

| The row                                  | Its button                                                        |
| ---------------------------------------- | ----------------------------------------------------------------- |
| Not installed, and Octant can install it | **Install**, **Stop** while it runs, **Try again** when it failed |
| Found by a scan, with no account         | **Set up**, which opens the account wizard on that kind           |
| Any other kind with no account           | **Set up**, which opens its page in Settings                      |
| Off                                      | **Turn on**                                                       |
| On, and its own command signs it in      | **Sign in**                                                       |
| On                                       | **Manage**, a ghost once it can answer                            |

A switch beside a Manage and an Install gave one row three controls and none
that said what the provider needed.
With the host's provider registry available, **Set up a provider** opens the
account wizard in place. Cancelling returns to Providers. An enabled
Codex account or Claude Code subscription that needs authentication offers
**Sign in**. The same sign-in is available when connecting a new account. The browser
instructions and optional code field use the available width below the
account, wrapping controls before they reach the edge. The provider's own
sign-in flow opens in the browser. After authentication Octant checks that
account's connection. A pending sign-in keeps competing checks and updates
unavailable. **Manage** opens a line of actions under the row: **Check
connection**, **Update CLI** for supported runtimes, the page in Settings that
holds the remedy when there is one, and **Turn off**, with the observed version
beside the name. Each action
targets the named account. A cached newer version can be shown before the
update. Setup never starts an update on its own.

Other sign-in methods and credential, model, connection and compatibility
problems link to Providers & Models. If the account wizard is unavailable,
**Set up a provider** opens Settings. These links change no configuration. A missing
runtime that is off has no Turn on. The state is
Ready, a problem word (No models, Sign-in required, Credential unavailable,
Unreachable, Incompatible, Degraded, Checking, Not checked), or for a provider
that is off: Installed when the latest scan found it, Not installed only
when the scan searched where it should be and found that runtime nowhere, and
Off otherwise. A kind with no account reads Installed, Checking, Not installed
or Not set up by the same rule. A Not installed row for Claude Code, Codex or
Google Antigravity offers **Install**, and names after its state where the
installer comes from ("Not installed · From claude.ai"). What Install does is
said once for the list, in the summary above the buttons: "Install runs the
maker's own installer on this computer as you, then turns the provider on.
Octant cannot check the installer." While it runs the row says "Installing
Codex…" and offers **Stop**, and once it is installed first run looks again,
then turns the row's provider on
([Provider runtimes: Installing a missing runtime](provider-runtimes.md#installing-a-missing-runtime)). While the provider registry is loading or unreachable, no row claims
Ready. The full reason and remedy for a problem are in Settings › Providers &
Models.

## Verification

- New thread: `apps/web/src/shell/DraftThreadWorkspace.test.tsx` (what it
  draws, its loading outline and the Coordinator option),
  `apps/web/src/composer/WelcomeHeading.test.tsx`,
  `apps/web/src/shell/NewThreadFoot.test.tsx` and
  `apps/web/src/folderless/FolderlessWelcome.test.tsx`; how it opens and what becomes of a
  draft: `apps/web/src/App.newThreadDrafts.test.tsx`.
- What opens at launch: `apps/web/src/home/homeAtLaunch.test.ts` and the launch
  cases in `apps/web/src/App.test.tsx`.
- Home's page, arranging and the gallery: `apps/web/src/home/HomePage.test.tsx`;
  the line of counts: `apps/web/src/home/homeCounts.test.ts`; the outline:
  `apps/web/src/home/homeOutline.test.ts`; the sections:
  `apps/web/src/home/sections/HomeSectionsView.test.tsx`; the one board read:
  `apps/web/src/home/useHomeBoard.test.tsx`; each read: the suites in
  `apps/web/src/home/sections/reads/`; local unpushed-branch observation and
  routes: `apps/server/src/checkout/codeBranchesToPushService.test.ts` and
  `apps/server/src/checkoutThreadRoutes.test.ts`.
- The sections' order, columns and what a board from before becomes:
  `packages/domain/src/homeSectionsPolicy.test.ts`.
- Visual scenes of the real components: `new-thread`, `new-thread-no-project`, `home-page`,
  `home-board-outline`, `home-empty`, `home-customize`, `home-widget-gallery`,
  `home-cards`, `home-more-widgets` and `ground-characters-quiet-home`, in light
  and dark at 1280px and, where narrow, 760px.
