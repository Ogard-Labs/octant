# Start screen

This is the detailed specification for the two screens a person starts from
in Chat, Work and Code: **New thread**, which holds only what starts a thread,
and **Home**, a page of its own with a board of widgets. The rule set a
contributor needs first is in
[Workspace: New thread and Home](workspace.md#new-thread-and-home); the
question and the composer are in [DESIGN.md](../../DESIGN.md#composer-row).
First run, which opens over New thread, is specified here too.
Update this specification with an approved change, following the
[design workflow](README.md#changing-the-design).

## First-run steps

First run is a short run of counted steps: Providers, Project, Model (only
when a model is on offer) and Mode, then **Your first thread**, the readiness
view, which is the last step on the rail and in the count ("Step 5 of 5") and
has the same footer as the others: Back and Skip setup outlined, the step's
action filled, all 28px as a dialog's answers are. Setting up a provider from the Providers
step, in its Add provider dialog or in Settings, answers that step:
when the person comes back first run continues at Project, never on the step
they left from, and the host still records no outcome until the person
finishes or skips.

The readiness view is drawn in Settings' grouped rows. What a thread needs
is one group of rows, each ending in **Ready** or a **Set up** button (the
ordinary 28px button with 12px sides, so every Set up in the list is as
wide); Updates is a switch row right under it. **Your other devices** is one
row that opens signing in to [Octant Connect](octant-connect.md#where-it-appears),
in a window on that computer. **Optional setup** is one
group of folds whose heads are as tall as a row, last. Updates stands first
because its switch is the one answer on this step a person must
see: in a window about 700px tall it stays in view at first paint, while
the folds may scroll. What opens inside a fold, such as Computer
use's guide or the list of capabilities, is that fold's rows and text, with
no second card: before, the step mixed tick lists, icon folds, cards and
switches. The dialog is only as tall as its rail (about 22rem, more when
Model is a step), because a fixed height left a band under Providers'
short first step.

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
lifecycle](host-lifecycle.md#data-folder-location). **Move to Trash** for the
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

On desktop, **New thread**, Cmd+N and the palette open one start screen.
Windows without a saved layout open directly on the general-purpose Code
composer with no Project selected. Restored windows keep their saved layout
and permissions. Built-in welcome pane titles read **New thread**, including
for assistive technology. A custom pane title stays as written.
If there is an unfinished draft, the action returns to it with its original
kind. Otherwise a searchable list offers the current Project first when
present, then **No project**, then the other enabled local folders. The last
row adds a Project. Each folder shows its computer and directory name, with
the full path on hover. Cmd+1 to Cmd+9 select the first nine folders.
Option+Cmd+N selects **No project** when offered. Scratch folders never
appear as suggestions. Escape opens the draft directly. **New coordinator**
requires a Code Project and Escape cancels its picker.

Without a Project, a local draft can start a private thread when the host
supports scratch folders and Git is optional. Creating the folder waits
until Send. **Turn tools off** starts a [text-only conversation](thread-lifecycle.md#tools-off-for-a-folderless-conversation)
without a folder. Plan can inspect authorized files and cannot edit them.

**The draft.** Picking opens a ready draft: one column holds, top to bottom:

1. **The question**, on one line ([Welcome screen](#welcome-screen)). It stays
   the same when the Project changes. The composer's context row has the only
   Project picker. Cmd+1 to Cmd+9 choose a listed Project there too, and
   Option+Cmd+N clears the selection where allowed. Changing Projects keeps
   the draft in place with its words and files, Create from, named threads, the
   model and the models added beside it, and an open Environment card. Code's
   branch and Where choices start over, since they belong to the Project they
   were made in. The window moves to the Project picked, as it does for a
   thread opened there, and its panes are drawn again, so the draft keeps all
   of this with the window rather than the pane.
2. **The composer** gives the prompt initial focus in the active pane.
   The top context row groups the Project and Environment before the
   checkout, with optional setup such as Create from at the other end.
   Tab follows the visible controls. The model and mode sit below the prompt
   ([DESIGN.md: Composer row](../../DESIGN.md#composer-row)).
3. **The mode's suggestions**, one row of chips centred under the box, each
   led by its 16px mark in Code as in Chat:
   Code's four prompts appear once a Project is selected and a usable model is
   available. Until then a short line explains what Send needs. Chat shows
   starter ideas and Work has none. A chip fills
   the composer with its prompt and does nothing more. Each uses reading ink
   over a quiet wash of the page colour so the artwork stays out of the label.
   Once the person types,
   Code's chips go out of sight and out of reach and keep their room, and
   Chat's ideas keep their row whether or not Chat has threads, so the row
   never comes or goes. Cards with a glyph and a line each stood here before:
   four more boxes under the box (maintainer request, 2026-12-03).
4. **The foot line**, at the column's foot (below).

No list, card, tile or activity panel stands on New thread. What waits on the
person and what is working are on [Home](#home), one press away on the foot
line.

**Choosing a computer in Code.** In a new desktop Code draft, the computer
beside the Project and checkout opens **Run _Project_ on**, even with only
one computer. A check marks the current computer. **Pair another computer…**
opens pairing here and returns to the list. **Reconnect** retries an offline
computer. Neither action switches the draft. Before choosing a Project the
person can still open a computer's own list of Projects.

With a local Code Project selected, choosing an available match opens that
computer's Code start screen with its Project selected. For several matches,
show their folder paths. **Clone here…** opens the existing clone review with
the source and destination fixed. Switch only after the receiving computer
creates its Project. Cancellation or failure leaves the draft in place. See
[how Projects match across computers](hub-and-spokes.md#the-hub-coordinates-each-member-runs-its-own-work).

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
The inspector shows the computer, the Project and
its folder and, in Code, the branch and whether the thread starts on a new
worktree or in the Project's folder, following the composer's Where. It is read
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

- **Saved drafts** beside Send opens [Saved drafts](thread-view.md#saved-drafts).
  Once there is content the picker stays available beside **Save draft**.
  Save draft and Cmd+S in the draft keep it and leave the composer ready
  for the next message in the same Project.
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

**Placement.** The column starts a fixed distance below the sheet's top
(`max(min(8vh, 64px), 30vh - 48px)`), so the composer sits a little above the
middle of a tall window and nothing under it can move it. The question once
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

**The foot line.** One line of meta ink with strong-ink count figures: "2
threads need you · 3 working · Home". The counts are ones the window already
holds (the Inbox's waiting threads, and every working thread that is not
snoozed or settled, which counts the pinned ones and coordinators that stand
in the list and holds in the Projects arrangement, which has no foot), so
nothing is read for them. A
count of none is left out, and the line keeps its one height whatever it says.
**Home** opens [Home](#home) as the rail's Home does. The whole run centres
symmetrically beneath the composer (maintainer decision, 2026-12-06); on narrow
columns the counts shorten with an ellipsis while **Home** stays whole at the
end. After Skip setup, a line with no counts offers **Take the tour** beside
Home until the [guided tour](workspace-presentation.md#guided-tour) has been seen;
otherwise a line with no counts reads "Nothing needs you · Home".

**While the composer loads.** New thread draws its own outline from start-up
styles: a bar where the question stands, the box's outline at its size with
the row under it in its two parts, the suggestions' row where the mode has
one, and the foot line itself. The bars hold still. A page's loading outline (a
title bar and rows) stood here before, and the column jumped when the composer
replaced it. The words stay for assistive technology, which cannot see the
shape.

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
  If creation never began or was refused, restore to Saved drafts. If a
  Chat thread was created but switching to the selected account stopped
  before dispatch, name that thread and restore only to Saved drafts.
  Keep newer edits and attachments intact.
- **Check again** repeats the read when delivery is uncertain or the host
  is unavailable. Dismissing the notice leaves the draft on this device.
  **Discard** asks before removing the draft and cannot cancel a turn.

## Home

Home is a page of its own: what needs the person, what is working, what to
pick up, their pull requests and the week's figures, as a board of widgets the
person arranges (maintainer decisions, 2026-12-03 and 2026-12-04). Chat, Work
and Code open the same board.

### Opening Home

- **Ways in.** The rail's Home, the sidebar's head, Mod+Shift+H, the palette
  and New thread's foot line open Home. It is a reader page over the workspace,
  like the Inbox. **Back** returns to the workspace it covers, where a
  draft's unsent words still are. Home keeps
  that arrow although it is the first page a window opens: it is the one-step
  way back to the draft under it, and the other reader pages have it too.
  Customize Home draws none, since **Done** leaves it, but its title keeps
  Home's place 30px in, so it does not jump sideways as Customize opens and
  closes.
- **Focus.** Opened from New thread's foot line, or by the chord typed in its
  composer, Home's title takes focus, as a page heading does when a page
  opens; opened from the rail, focus stays on the rail. Back returns focus to
  what held it in the workspace, else to the active pane.
- **Leaving for a row.** A row that opens a thread, and a server's Open that
  places a Browser tab, close Home first, so the thread or the tab does not
  open out of sight under it. An Open that fails leaves Home up, so its row can
  say so.
- **Starting work.** A row that starts work hands it to New thread on this
  computer, whichever computer the picker last held: an assigned or open issue
  to be attached as the thread's Create from, a pull request as a review with
  nothing attached, a Linear issue as words with its Create from and the
  Project its team is bound to, and Start a fix as a Code draft. Home itself
  sends nothing.

**What opens at launch** (maintainer decision, 2026-12-04). A window that puts
back no thread opens Home when the host has threads, and New thread when it
has none, since Home would be a board of empty widgets. A window that puts
back a thread or a page, and first-run setup, stay as they are. The choice is
made once, before paint as soon as the Chat, Work and Code thread lists are
read. While a list that could hold the first thread still loads, the window
stays on New thread, and a person who presses or types meanwhile keeps what
they are using rather than having Home put over it. A list that cannot be read
counts as holding none.

### The page

- **Header.** The default page puts the date and last update below "Home".
  The header offers **Refresh Home**, **Customize Home** and **New thread**.
  New thread, the page's one primary button, opens the shared draft. Customize is a named
  icon button on the overview. Both actions use icons on narrow pages. The
  actions can move below the title when space is tight. An update to the time
  keeps the header's height.
- **Status line.** Only the grid has a summary under its header, "2 threads
  need you · 3 working · 5 open pull requests". Counts wrap whole on narrow
  pages, and a line never starts with a separator, so a wrapped line reads as
  the unwrapped one does.
  The first two match the foot of New thread. The pull request count appears
  where GitHub is on and a snapshot can supply a count. An unchecked or
  stale empty snapshot supplies no count. A placeholder bar holds the space
  for a pending count.
- **Loading.** The opening outline shares the page's header, any status line and
  layout. Each placement starts with placeholder bars in its own section.
- **No frost.** Home has no frosted or glass cards (maintainer decision,
  2026-12-03). It reads on the veil every destination page lays over the
  ground, and its tiles are the in-page card on it, with no blur.

### The board

**Default overview.** Home centres a measure up to 1,000px wide. When a
request waits, **Needs you** spans the measure in a single card using the workspace depth setting. The
overview counts requests where it lists them. A separate thread total could
say nobody needed an answer when a decision was waiting. On narrow cards the
answers sit below the request. **Working now** appears only while work is
running. **Recent work**, **Pull requests** and **Issues** follow. The last
two show the same rows as **Your pull requests** and **New issues** in a saved grid.

Usage, Today and the activity timeframe form a flat summary with fine dividers
beside the work list when the board is at least 608px and 40rem wide, and
below it otherwise. Reading and keyboard order stay the same. List counts
sit in their headings. Each heading with a destination opens it, with a
chevron and the full section name on the button. On narrow
tiles a pull request's review state and actions move below its title and
metadata. A work list with a confirmed empty result takes no space, including
Needs you. When no work is listed, offer one next step. Prefer browsing issues
on a connected account, then pull requests, then starting a thread when
available. A failed source still leaves the other choices available. If
Recent work fails, show its error alongside the next step. Only a confirmed
empty result can say **No recent work**. Keep
partial and stale results with their own explanations and actions. When both
pull requests and issues are unavailable or fail, group their notices under
one heading. Name disabled sources once. Keep distinct reasons and recovery
actions visible, since issues can also come from Linear. Unused slots collapse.

**Customize and saved boards.** These use a grid of tiles in reading order,
four columns from 1,080px of
board width, two from 576px and one below. The columns follow the board's own
width, never the window's. A widget takes one of three sizes: **Small**, one
column by one row; **Wide**, two columns by one row; and **Large**, two by two.
In one column every size takes the column. A row is 164px and the gap 16px both
ways, so a Small or Wide tile is 164px tall and a Large one 344px (36px head and
40px list slots), keeping sparse top-row tiles compact without letting a tile's
height jump when data arrives. On the **Usage** tile, healthy meters fill in the
accent ink matching **Today** below it, critically low windows shift to a danger
tint, and a reached limit (`limit reached`) outlines the empty track in danger
ink. In both layouts the fill and the announced value measure capacity left. In light mode, opaque Home steps its
page ground to `--octant-surface-inset` and keeps tiles on `--octant-workspace`
so cards separate crisply off the page.

A grid tile's box follows from its size and the board's width alone, never from
what it holds: it is the same while it loads, when it is empty, partly filled
and full (maintainer decision, 2026-12-03, accepting blank space in a sparse
tile). Every placed widget has its box from the first frame, in the stored
order, and a read changes only what its slots say. No tile is added or removed
while the page is open except by the person arranging the board. Scrolled, the
grid comes to rest on its top or on a row of tiles 16px under the header
(proximity snapping, off while arranging): the header keeps no fill
([DESIGN.md: Page shell](../../DESIGN.md#page-shell)), and a tile stopped at
the scroller's edge was cut through its name.

**Initial grid.** Customize starts with Needs you (Wide), Working now (Small),
Usage (Small), Your pull requests (Wide), Today (Wide), Recent work (Small),
New issues (Small) and This week (Wide). A saved board keeps its own grid even
when it matches those placements. A widget switched off before the board
existed stays off in the grid until **Reset**. Leaving Customize without any
changes to the default board or after Reset brings the overview back.

**Storage.** The board is the `board` field of the `homeCards` shell setting,
so the host's windows and paired browsers share it: a list of placements, each
a widget id and its size, at most 32. Absent is the default board, derived
without rewriting the record; `null` is the default board written on purpose,
which is what Reset writes; `[]` is an empty board the person chose. A
replacement without the field keeps the stored board, so a client built before
the board keeps it when it saves. Widget ids are an open vocabulary: Octant's
are bare (`needs-you`) and a plugin's are `plugin:<packageId>:<componentId>`.
A stored placement this window does not know or cannot fill keeps its box and
its place and says why it is empty ("This widget is no longer part of
Octant.", "Its plugin is off or no longer installed.", "Handovers continue in
the desktop app."), so nothing moves when the cause clears.

### A tile

A saved grid uses the shared [in-page card](../../DESIGN.md#octantcard) with a
hairline that takes no room, the large radius, no frost and no shadow.
Its 36px head holds the widget's glyph, name and measured list count, one
neutral chip; a list with no rows shows no count, since its sentence already
says so, and a bare "0" beside another tile's chip read as two kinds of count. A
plugin's widget adds " · {plugin}" after its name so its controls never pass
as Octant's. The heading opens the place that owns the list when it has
rows. A reason and a useful next step can wrap into
the empty space below. Usage and Today keep their links to Usage settings
even without data. A pinned block keeps its link to the source Canvas.
Branches with work to push opens the whole list in a dialog over Home so
rows past the tile's slots remain reachable. Under the head, the body is one
of three host-drawn pieces:

- **A list**: 40px slots, three in a Wide tile and seven in a Large one; a
  Small tile has two 60px slots, so its titles take a second line before they
  are cut (three one-line rows cut nearly every title at a Small tile's
  width). A Small tile's one row takes the blank slot under it: its title
  takes up to three lines, its facts wrap and its chip stands under its words,
  so nothing is cut while the tile has room below. On the overview, whose
  rows grow, a title also takes two lines. A
  row is a glyph, the title over one line of facts, and a status chip
  ([DESIGN.md: OctantStatusChip](../../DESIGN.md#octantstatuschip)) or the
  row's controls at its end; only a pass or a failure inks the chip, and a
  running or waiting word stays neutral; a row that answers where it stands draws itself in
  its slot. A Code thread the agent finished that waits for the person to
  confirm reads **Finished**, as its Board reason ("Finished, waiting for you
  to confirm") does; **Waiting** is kept for one that waits on an answer or a decision. A pinned
  thread's line keeps its age whole and cuts the facts
  before it, so the chip beside a narrow row cuts a branch rather than
  reading "22m" as "2…".
- **Figures** show up to four facts, two to a row in a narrow tile. At 44rem
  of tile width, four counts fit on one row. Placeholder bars hold the space
  for pending figures.
- **A chart**: today's bars by hour under the day's total, with four ticks at
  the quarters of the day.

A grid tile draws every state in the same box. **Loading** is placeholder bars in
its slots with the shared skeleton's sheen, which holds still under reduced
motion, so a tile that waits shows that it is loading and never changes size
(maintainer request, 2026-12-05: "all cards must be persistent in size, and
show a loading/placeholder animation"; still bars stood there before and read
as empty boxes). **Ready** is rows with blank slots
after them, or, with nothing to list, the read's one sentence in the first
slot and the rest blank. **Unavailable** and **failed** are one sentence, with
at most one button for the next step. Failed is said, never drawn as empty:
"Nothing is failing." after a read that never answered was a claim the tile
had not made (review, 2026-12-04). Each read supplies its sentences, so a
plugin's widget and Octant's say the same thing.

While the pointer is over a list tile or focus is in it, its rows keep their
slots: a row that left the read (answered, or settled elsewhere) stays drawn as
settled, and a row that arrived takes the first blank slot or waits. When the
pointer and focus leave, the read's own order comes back. So the next Approve
never slides under the pointer that pressed the last one.

### Reads

Home only reads. It adds no authority, no write path and no event or polling
cadence of its own (maintainer decision, 2026-12-03), and adds only one
bounded, local-only host Git read with zero network calls for **Branches with
work to push** (maintainer decision, 2026-12-06). Each widget
names one read from a closed list Octant owns. Each distinct read is made once
when the page opens and once per **Refresh Home**, however many tiles show it,
and keeps its last answer on screen while it reads again. Needs you and
Working now cover the same enabled thread kinds whichever conversation
is underneath Home. A read returns only what the
window's own authority returns, and a read this window is not offered (no
GitHub connection, insecure token storage, no desktop app, a remote window)
makes its tiles say so in one sentence rather than hiding them. Home's code,
its widgets and their reads load with the page and run only while it is open.

### Octant's widgets

Octant offers eighteen widgets: the eight of the default board, then ten in the
gallery. A widget's sizes follow from what its rows need. A Small tile is about
258px wide at four columns: no room beside a row's title for two answer
buttons, a review chip, a failing check's two actions, a Clone or Push button
or a computer's meters, nor for 24 bars or the activity figures.

| Widget                     | Sizes              | Heading destination           |
| -------------------------- | ------------------ | ----------------------------- |
| Needs you                  | Wide, Large        | Inbox                         |
| Working now                | Small, Wide, Large | Running                       |
| Usage                      | Small, Wide        | Settings › Usage              |
| Your pull requests         | Wide, Large        | Pull requests                 |
| Today                      | Wide, Large        | Settings › Usage              |
| Recent work                | Small, Wide, Large | The workspace and its sidebar |
| New issues                 | Small, Wide, Large | Issues                        |
| This week                  | Wide, Large        | None                          |
| Handovers                  | Small, Wide, Large | Every handover, over Home     |
| Local servers              | Small, Wide, Large | None                          |
| Computers                  | Wide, Large        | Running                       |
| Automations                | Small, Wide, Large | Automations                   |
| Open issues                | Small, Wide, Large | Issues                        |
| CI failures                | Wide, Large        | Pull requests                 |
| Your repositories          | Wide, Large        | Clone repositories            |
| Branches with work to push | Wide, Large        | Every branch, over Home       |
| Routines due today         | Small, Wide, Large | Automations                   |
| Pinned threads             | Small, Wide, Large | The workspace and its sidebar |

#### Needs you

**Needs you** lists the approvals and questions a provider is waiting on, the
decisions finished Work and Code turns asked, and the host's waiting asks, from
the window's own pending-request read, the one the Inbox badge and the sidebar
list from, so Home neither asks the host again nor disagrees with them. Then
come the requests the person's other computers hold, which open on that
computer. The head counts requests, not threads. Refresh Home asks the host
again, and the rows drawn stay until it answers.

On the overview an active decision leads with the question. The Project (or
thread title if the Project is unknown) and wait appear above it. The question
opens the thread. For a lone decision **Answer** opens the Inbox with the
choices. When several requests are waiting, **Answer** opens that decision's
thread and the **Needs you** heading opens the Inbox. Neither chooses an option. Deferred
and settled decisions retain their status.

In a saved grid and for other requests, a row in a Home slot is the request's
mark, the thread's title over one line that says what is asked, and at most
two answers at the row's end in a slot of
fixed width: **Deny** with an edge and **Approve** in ink, or a question's two
short choices. Anything a slot cannot hold whole (more choices, a decision's
options, a reply) offers **Answer…**, which opens the thread. A refusal, or how
the request left, takes the line's place, and a row answered while the pointer
or focus is on the tile keeps its slot until they leave. A waiting subagent, an
agent's own harness approval, a Work agent's own question and a question that
asks for a secret offer **Review request**, which opens the thread where it is
answered.

A scripted workflow's question takes one slot of its own, titled "<workflow>
asks: <title>", with the Project and what it asks on the line. It offers at
most two choices, each short enough to read whole, and none that asks for a
reason; anything else offers **Answer…**, which opens the run. The slot reuses
the pending-request row's styles and adds no stylesheet to Home. The head counts
it with the other requests.

The whole row (`PendingRequestRow`) shows the provider
mark when the shell knows the thread's provider and its mode's glyph when it
does not, the thread title (which opens the thread), the Project, how long it
has waited (minute resolution from the shell's once-a-minute clock), and the
text clamped to two lines by default. The [Inbox](workspace.md#inbox-page)
shows the full question and requires **Reply** to send a selection and any
note. The [Board](workspace.md#boards-and-integrations) also wraps the
request in full. An approval offers **Deny** and then **Approve**,
answered as a card that asks is (maintainer decision, 2026-12-03): Deny has an
edge, Approve is the ink, each 28px and at least 72px wide. A question offers one numbered button per choice (the matching number key picks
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
one in Plan mode, an unreachable host) says why in the row; a row the host no
longer lists stays until the next read or the next minute so the line can be
seen. A Code answer the provider received counts as answered even when the
host then stopped the turn. The widget is unavailable where this window has no
pending-request reader ("This window cannot see what waits for you.").

#### Working now

**Working now** lists the threads executing now (the navigation rows the host
projects as `working`, the sidebar's Running rule, so a snoozed or completed
row is never listed) and the agent runs in progress from the AgentRun
projection, most recently moved first. Home and the New thread footer
count the same running threads across the enabled kinds. A run joins a
running thread only when both its kind and thread id match. The host's
Code board supplies activity and plan details only for Code rows. A row
shows the provider mark, the title, a step line and a time. The step line is
the most live thing the host knows, in this order: the running turn's own step
(`Command: bun run test`, in monospace, or "Waiting for approval" / "Waiting
for your answer" in plain text), the board's activity line on Code, the task of
the agent run working in the thread, how far its plan has come, or the Project
name when the host said nothing. A turn the host reports a start time for says
how long it has run ("Running 12m"), as does an agent run; a thread whose host
reports none (an older host) says when it last moved ("Active 4m ago"). A fact
the host does not report is left out rather than invented. The time is read at
minute resolution from the shell's once-a-minute clock. A host name appears
only when the window is reading a host that is not this computer. A run reports
under the running thread it belongs to rather than as a second row, and is its
own row only when its thread is resting. A row opens its thread. The widget
reads what the window's controllers already hold, so it is full on the board's
first frame; the run list is one read when the page opens and again when the
thread lists change, so it adds no timer. Working now and Computers share that
one read: at most one is in flight, and the changes that arrive meanwhile (a
streaming Chat reply moves the thread lists on every delta) become one more read
once it lands. The turn start and step ride on the same navigation rows as the
executing flag (see [Architecture: persistence](../architecture.md#persistence),
fast thread reads), so a remote window sees them for exactly the threads it can
already list.

#### Usage and Today

**Usage** shows the plan's windows as meters, the ones closest to their limit
first: two in a Small tile and four in a Wide one. A meter is the window, what
is left of it as one track, and its reset when reported. A low window keeps
its remaining percentage in a neutral chip. An exhausted window says
**limit reached** in danger ink above an empty outlined meter. The account
name stays neutral. It reads the window's one plan
reading, which the rail's rings already hold, so it asks the host nothing more
and always agrees with the rings.

The overview shows the provider mark beside each usage window. **Today** shows
the turn total. Working now keeps its count in its own heading. Today adds
hourly bars for two or more turns. Grid widgets keep their hourly chart at all
totals. The chart marks the current local hour. Hover or focus gives the
time and count, including zero. Tab enters the chart once. Left, Right,
Home and End move between hours. The chart uses the person's own hours
from midnight. It asks the host's
turn diagnostics for today's hours once when the page opens and once per
Refresh. The host keys each bucket by its UTC hour. In a zone a whole number
of hours from UTC each bucket is one local hour. With a half-hour offset a
bucket straddles two and counts in the hour it starts in.

#### Your pull requests

**Your pull requests** lists the person's open pull requests across every Code
Project the window can access, from the cached Project pull-request snapshot,
with those whose review was requested from the signed-in person first, wearing
"Waiting on your review". A pull request that is both is listed once, as
waiting. Anything that is neither is left out. A row shows the title, a short
repository and number, and the state of its checks and review as a chip.
Only the icon and reference take the pull request's own state colour. A
failing check keeps its failure mark even beside an open pull request. A row
opens that pull request's existing review for its Project. Reading the
snapshot does not poll; the existing per-Project refresh cadence, an explicit
refresh on the Pull requests workspace and that page's
[first-visit fetch](workspace.md#boards-and-integrations) are what move it.
GitLab Projects join the widget on the same read when the host includes them:
a merge request reads `name!12`, and "yours" means its author matches the
person's GitLab login on that address, read once per Home visit from Settings
› Integrations and never on a poll or Refresh. GitLab merge requests appear
only in windows on the computer running Octant: a remote window, such as a
paired browser or phone, asks for GitHub's view alone and shows none, and
nothing is "yours" there. Opening a merge request shows the same review and
merge controls as [Pull requests](pull-requests.md#local-actions).
The read is one query of the window's authorized snapshot, so a remote window
sees only the Projects it was granted. It is unavailable, with one sentence,
when GitHub is off or its read is not allowed and the host included no GitLab Project. A sign-in, storage or access
problem offers **GitHub settings** to open the connection in Settings. The
CI failures widget shares the access check without repeating the setup
prompt. A rate limit or failed check says what happened.

The widget says "No open pull requests from you or waiting on your review."
only when the read succeeded and a refresh has reached every connected
Project. A read that fails or is refused says "Octant could not read pull
requests." A snapshot no refresh has reached says "Pull requests have not been
checked yet.", and one where some connected Project was never refreshed says
"Some Projects have not been checked yet."; both offer **Open Pull requests**,
where the refresh is. When the latest refresh failed, the snapshot is as old
as the last one that succeeded, and an empty tile says so: "Nothing was waiting
on you when checked 3h ago." Your pull requests and CI failures share one read
of the snapshot.

#### Recent work, New issues and Open issues

**Recent work** combines Code cards with the Chat and Work rows the window
lists, newest activity first. A card keeps its Project, branch and delivery
state. Its age, and so its place, is the one the thread's sidebar row shows
([Workspace: one age on every surface](workspace.md#thread-visibility-and-completion)).
A delayed or refused card read leaves the other rows available.
Threads running or waiting on the person are left out because they appear on
Home already. The overview also checks the local requests in Needs you,
since a finished turn can leave a decision after its thread goes idle.
A row opens its thread.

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
rows. With neither GitHub nor Linear on, both say "GitHub and Linear are
off." If a source fails, rows from the other source remain available.
With no rows to show, Home reports the failure instead of claiming the list
is empty.

#### This week

**This week** holds four counts, **Pull requests merged**, **Issues closed**,
**Releases published** and **Successful runs**, over the selected timeframe
against the matching previous stretch. The timeframe selector is the board's
and stands in the page header, on the overview as on a saved grid; the
overview's list is headed by the timeframe's name with no chevron, since it
opens no page. As the list's own title the selector was a menu whose down
chevron stood among headings with right ones. The overview puts successful
runs first, with values aligned at the end of each row. A figure is its
caption and its value and nothing more, on the overview and in a grid tile.
A value that could not be read is an en dash in the meta ink, at 14px and
regular weight on the overview and in a grid tile alike (a 20px dash under a
tile's caption read as a different, heavier mark), whatever the reason; the reason, the comparison with the previous stretch and where the
answer came from are the figure's tooltip and its text for screen readers.
A dash, "Unavailable", "Not recorded yet." and a source line in one tile read
as four different states. While the page shows pull requests read from
GitHub, the counts drop the "GitHub is not connected" lead and keep what
Octant recorded. Each caption is known before the read answers, so a count's
place is named from the first frame and only its value arrives. A count with
records behind it is one button over the whole row, with no chevron after the
number, and opens a drill-down dialog listing the records (at most 25 a page
against the frozen snapshot); a run opens its thread, a pull request or issue
its GitHub page. The comparison with the previous stretch is given only when
the read is complete, and every count names where its answer came from: **Your
GitHub account** or **Recorded by Octant**. Runs always read
Octant's journal; the choice of source, in the widget's arrange menu (History
from), applies to the three delivery counts. A count pinned to its own
timeframe before the board stays in the settings and is not read.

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
its sign-in lacks secure storage, Home uses Octant's records. Local records
remain available, and their tooltip says so. An empty fallback or partial
history shows a dash because it cannot establish a zero. A complete read that
found nothing shows **0**, including a run count whose failed or canceled runs
can still be opened. Each missing total names its own reason in its tooltip.
A connected account whose read reached nothing (GitHub
activity off, a missing read scope, or no Project on GitHub) says "GitHub
activity is not available for your Projects.", never "Not connected.", which
sat beside that account's own issues and pull requests (maintainer report,
2026-11-29).

The timeframe and the source are kept beside the board in the `homeCards`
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

The tile offers incoming [Git handovers](code-worktrees.md#git-handover)
on desktop before recent moves. Name the source, repository and branch.
Match the saved notice to local Code Projects without a network fetch.
**Continue** requires an explicit Project choice and confirmation to fetch
the branch and open a separate paused thread. A retry opens the same
thread. Hide the offer once continued or if its receiving grant changes.

The tile also shows recent [received threads](hub-and-spokes.md#moving-a-personal-conversation)
on this computer. Each row names the source computer and opens the existing
local thread without starting a turn. The desktop window reads up to 32
active receipts from the latest 64 incoming events and displays the ones in
its current navigation. Match both the thread kind and id on the receiving
computer. Require a current receive grant
and the window's current Project access. Omit hidden, completed, snoozed,
purged and subsequently moved threads. Refresh on request, on a workspace
change, when the window becomes visible and each minute while visible.
The heading opens the matching rows over Home. Outside the desktop app,
show "Handovers continue in the desktop app." and omit the link.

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
desktop app, a window whose Environments filter is narrowed to one connected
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
While that computer is not connected, the tile says it cannot check it rather
than listing this computer's servers under its name. Stop is the Environment's
authorized stop unchanged: a server Octant owns stops at once, one it does not
own asks for the same confirmation naming process, folder and port, and a Stop
the host will not offer is explained in the line with no control. A server in
the Project folder itself is no one thread's, so it is judged as the person's
own, approval-gated, even when a Plan thread works in that folder. The read
runs every five seconds, the Environment panel's cadence, only while Home is
open and the window is visible. When the host cannot scan, the tile says it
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
computer. With this computer alone and no agent running on it, the tile says
"Only this computer, with nothing running on it." The tile reads each host's
load about every ten seconds while Home is open and the window is visible, and
stops when the window is hidden. A host whose last read has not answered is not
asked again, a read that takes longer than five seconds is abandoned and leaves
that host without figures, and closing the page cancels the reads in flight.

#### Automations

**Automations** lists the automations on this host: when each runs next and how
its last run went. A row opens that automation.

#### CI failures

**CI failures** lists the failing checks the pull-request refresh already
recorded, on the signed-in person's open pull requests and on the current
branches of Code Projects, most recently failed first. A current branch is the
branch of an active thread's available checkout; the widget does not observe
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
The tile shares the pull requests' access check and snapshot. It says
"No failing checks on your pull requests." only after a complete refresh.
An unchecked or stale empty snapshot shows its status without a zero.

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
itself. The heading opens the bulk Clone repositories dialog. When GitHub is
off, token storage is insecure or the repository catalogue is unavailable, the
tile says so in one sentence; when every reachable repository is already local,
it says "All of your repositories are already on this computer." When only
the recent pages are known to be local, **Browse repositories** still opens
the catalogue.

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
The heading opens every unpushed branch in a dialog over Home. On a remote
window or a host that refuses or lacks the read, the tile says so in one
sentence; a failed read says "Octant could not check local branches." and is
never drawn as empty.

#### Routines due today

**Routines due today** shares the board's existing `automations` fetch with
**Automations** and **CI failures** (zero new requests or timers). It lists
enabled routines whose `nextDueAt` falls on today's local calendar day,
ordered ascending by next run time, showing the local clock time and last run
outcome. When a Project is active in the window, the list narrows to that
Project; with no active Project, it lists routines due today across all
Projects and names each Project alongside the time. A row opens that routine;
the heading opens Automations.

#### Pinned threads

**Pinned threads** shows active sidebar pins across Chat, Work and Code.
It reads the window's Code threads and the sidebar's Chat and Work rows
regardless of the selected mode. It excludes archived threads and Project
conversations. Each row shows the thread's live state glyph, title and last
activity age, plus its Project and branch when present. A Code thread the
board has read uses the same row and status chip as Recent work. One press
closes Home and opens the thread in its own mode. The heading returns to the
workspace and its sidebar.

### Customize Home

**Customize Home** turns the header into "Customize Home", with the line "Drag widgets to reorder them or choose a size.", **Add a widget**
and **Done**, at the header's 28px like every page's. **Reset** comes first while the board is the person's own. The instructions
stand under the title at every width, as every page's detail does. Focus goes to Done on the
way in and back to Customize Home on the way out. Each tile's head then holds
the grip, and the size and Remove fade in over the room kept for them while the
pointer is on the tile, focus is in it or its size menu is open (always shown
where the pointer cannot hover): eight heads that each repeated the same three
controls read as a toolbar rather than a board. The head holds:

- a **grip** in the glyph's place ("Arrange {name}"), so the name does not
  move when arranging starts. Every tile keeps one head, grip, name, the size's
  word and menu, a rule, then Remove, whatever its width: a Small tile that
  dropped the word and the rule to fit its name read as a second head form
  beside the Wide ones, and without the glyph both fit. A tile is dragged by it onto
  the place of another; the tile picked up stays in its place at half strength
  and the tile it would take the place of carries the accent edge. The grip's
  menu makes the same moves from the keyboard (**Move earlier**, **Move
  later**), and This week's menu also holds where its figures come from
  (**History from**: Your GitHub account or Recorded by Octant);
- the **size**, as one quiet 24px menu on the head's line, as tall as the grip
  and Remove beside it, that names the current size ("Small") and offers the sizes the widget has, each with its grid span
  ("Wide · 2 × 1"), shown only where it offers more than one. It stands on the
  head's line on every tile, whatever its width: a tray of the words fitted a
  Wide tile's head and took a second line on a Small one, which cut that
  tile's rows. The current span is announced to screen readers on resize.
- **Remove** ("Remove {name}") stands apart from the sizes. After removal,
  focus moves to the next tile's grip, else the previous one's, else Add.

While the board is arranged, what a tile holds stays in view but out of reach,
so a drag or a press never opens a row, and the count steps aside for the
controls. **Add a widget** opens or closes the gallery beside its header
control without requiring a trip to the bottom of the board. While it is
open the board's column ends a gap before the gallery, so its tiles reflow
beside it and none is under the panel. Every change is stored as the board at once, starting from
the person's last change rather than from settings that have not come back
yet. Reset writes `null` and brings back Octant's whole default board; it
keeps This week's timeframe and source, which are not the board's. A board the
person arranged is theirs even when it matches the defaults: Reset would let
later Octant widgets reach it.

### The widget gallery

The gallery floats at the top-right of Home below the Customize header.
Reset and Done stay clear of the gallery even when the header wraps. The
gallery is up to 308px wide and follows Done in keyboard order.
Its header names it ("Widgets", 16px/600 in the strong ink, the size of the
tile names beside it, so it reads above its section labels) with **Close
widgets**, a search field ("Search widgets", focused when the gallery opens),
and a body that scrolls under them and fades its last 32px, so a row cut by
the gallery's foot reads as more to scroll (over 16px the cut row read as a
sliver). Its edge is the strong hairline, which holds in
a dark theme where the plain one faded into the page, and its buttons are
28px, as the header's are. Escape closes it and focus returns to Add. Its sections are
**Yours**, the person's own widgets and pinned Canvas blocks with **Make a
widget**, **Octant**, Octant's eighteen widgets, and **From plugins**, the
widgets enabled plugins offer. Each row shows the glyph in one mark of the
same width for every widget, the name, the source or plugin's name, and
**Add** or "On Home" when placed. **Delete** in Yours removes a personal
widget from Yours and from the board. Make a widget previews the chosen
size as it changes.
Search matches a widget's name, read label, source or plugin's
name; with no match it says "No widgets match." with **Clear search**, which
empties the field and keeps focus in it. Until the host has
said which plugins are on, From plugins says "Looking for plugins' widgets…";
with none, "No plugin you have on offers a widget." An empty section is the
shared quiet line where its rows would be (`OctantEmpty`, `layout="line"`,
`tone="lane"`): Yours with none says "No personal widgets yet" over "Make one
or pin a Canvas block." **Add** places the widget
at the board's end at the size it starts at. A board holds each widget once and
at most 32 tiles; when full, the gallery says "Home holds 32 widgets. Remove
one to add another." and Add is off.

### Widgets from plugins

A plugin offers widgets as data only, through the `home-widget` component kind:
a glyph from the host's icons, the sizes it can take and the one it starts at,
one read from the list above, and the host-drawn piece that read fills.
Octant's own widgets are one bundled package of the same components, decoded
by the same schema. Installation, trust and enablement stay separate steps,
each plugin widget's declared read is stated before the person trusts the
plugin, and a widget gains no authority and no read of its own; the contract is
in [Plugin boundaries: Home widgets as plugin contributions](plugin-boundaries.md).
Personal widgets are data only in `homeCards.customWidgets`:
either a read widget created via **Make a widget** in the gallery's **Yours**
section using Octant's closed reads, sizes and icons, or a read-only pinned
Canvas block created via **Pin to Home** on displayable blocks of a saved
Canvas (never running prototype scripts or actions, and drawing an honest
unavailable or failed state if the Canvas or block cannot be read;
[Workspace: New thread and Home](workspace.md#new-thread-and-home)).

## Needs you across surfaces

**Needs you** surfaces (Home's Needs you widget, answering from Board cards,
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
proposal and workflow question, Stuck every other approval, question and waiting subagent, and Finished the threads
whose turn ended and wait for what is next. A chip with nothing stays in place
with a count of 0, and its list says so in one line. Assigned GitHub and
Linear work have their own tabs. A due follow-up shows under All only. The
waiting items are grouped under their Project (a folder mark, the Project name,
its count, and "N urgent" when any), with waits that belong to no Project under
"No Project". A group holding an urgent item that is not deferred comes first, then the group that
has waited longest; inside a group urgent items lead, then the oldest, then
deferred ones, urgent or not. The choice lives in the open Inbox and is not remembered. A
finished turn is never counted by the Inbox's tile or the dock badge, and All
does not list it; it belongs to To review (the Finished chip is the one place the
Inbox lists it), and its one-shot banner is unchanged. The list is read at a local
window or a paired device, which reads under its own scope. Home's Needs you and the
Inbox also list the host's waiting asks (an MCP tool approval, a Project
memory or routine proposal, an image offer, a Browser approval or sign-in
card) as `WaitingAskRow`s: the thread, the Project, the wait, one line of
what is asked and the detail its card shows. A row offers the ask's two plain
answers only when the host marks it answerable in place, which the host
does for no kind today because each ask's card shows more than its row (a
Browser row names its profile and whether a terminal asked), and **Open thread**
always; on Home these rows follow the requests in the tile's slots, and the
Inbox files them under their Project and counts them
under All and Stuck, except a memory or routine proposal, which the person
decides and Decide lists. Each ask's thread counts once toward the Inbox's count. Code's Board, the command
palette and the Review page list requests only. What the list includes and leaves out is in
[Architecture: pending requests across modes](approvals.md#pending-requests-and-turn-decisions).
With every window closed, the desktop menu bar carries the same waiting threads
as its **Needs you** section, beside **Working** and **Done since you looked**;
a row opens the thread. It is described in
[Architecture: desktop menu bar](workspace.md#desktop-menu-bar).

The command palette opens on a **Needs you** group when this window can read
that list. It has one row per waiting thread, titled with the thread and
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
a centered 36px Octant aperture mark above one editorial 28px semibold question
(`--oct-text-title`, strong weight, tight tracking `--oct-tracking-tight`, never
the accent in any style; maintainer redesign, 2026-12-11) directly above one
two-zone composer; once a thread starts, its composer is docked at the pane's
foot. A draft asks "What are we building today?" in plain text. The Project
appears once in the composer's picker. A welcome without a picker can still
name its Project in the question, keeping the full name available to assistive
technology when it truncates. Fresh installs open welcome screens on the
Ridges pixel backdrop (silver
crests and subtle accent horizon glow with a quiet sky behind the heading,
respecting Reduced Motion and Increased Contrast) with a one-click **Plain**
toggle on Settings › Appearance and Settings › Background. On start screens the
composer holds destination controls (host, Project, branch, worktree, Create
from…) in a hairline-divided top context strip inside the card, above the prompt
and bottom toolbar (attach, model with a 4-bar reasoning effort signal indicator,
non-amber approval mode, and circular Send/Stop button). An empty Code Project
conversation renders the same centered hero emblem and headline, and outside
sessions discovered in the folder appear in a quiet, dismissible single-line
strip above the composer rather than a solid primary button row.
No quiet line stands under it in any mode: "Pick a project, or just start
typing" stood under it on Code and Work before (maintainer request,
2026-12-03), and the composer's placeholder carries the sentence. The start
screen names no time of day; its only counts are the foot line's, and what is
running and what waits for review are listed on Home and in the sidebar. A start screen, with a Project chosen or not, has no tools of its own but
Environment, which a draft shows as its one tool (see [New thread](#new-thread);
maintainer decision, 2026-12-05): no right dock, no bottom panel, no controls
for them in its header and no uncommitted-changes count on the sheet's top row,
and nothing opens them (no switch, shortcut or menu item). It stays
clean until a thread exists, and the tools come back with it (maintainer
request, 2026-11-18; before, a Code start screen with a Project offered the
Project's Terminal and Browser in the dock, and the top of the window showed the
checkout's change count, and a press on that count opened the dock on the home
screen). Choosing the Project keeps the draft (see [New thread](#new-thread)). Send
on a Code start screen with no Project chosen stays live and answers with one
card directly above the box, "Choose a Project first. A Code task works in a
folder.", rather than greying out with no reason. Every
start screen's composer asks "Ask anything…", and the message field keeps its
accessible name.

The question belongs to a new task only. When the same composer serves a
decision, such as reviewing a planner's proposal, the caller replaces the
question and quiet line with a heading that names the decision ("Review the
planner's proposal") and the proposal's title, set at the dialog's top-left with
the fixed proposal text directly under them in the composer. Rendered review
showed the question above a fixed proposal read as an invitation to write a
different task.

A mode with nothing chosen shows New thread with no Project. A chosen Project
appears in the same composer's context row. The mode's suggestions or setup
guidance and the foot line follow it.
**Home** is a page of its own ([Home](#home)). No start screen has tabs or
action tiles: adding a folder lives in the composer's Project picker. Their
anatomy is in [New thread](#new-thread); the rules are in
[Workspace](workspace.md#new-thread-and-home).

Chat, Work, and Code welcome composers share the composer's box (`--oct-radius-md`,
`--octant-shadow-md`) and one first-read hierarchy: one question, then the
composer. In light the card is workspace white on the
`--octant-app-background` well, not the grey floating fill — that fill reads
as a sunken field. Code welcome keeps one stable question while Environment
and Project lead the context strip above the prompt. The **Where** chip joins that row
once a Project is chosen, beside the Project chip and drawn the same way: a
quiet chip with its icon, its words and a chevron. It names the branch, such
as `main`, or `New worktree · from main`. It opens a plain menu of 28px rows,
"Where this thread works" (maintainer decision, 2026-11-17, after comparing a
clickable prototype of two directions): a radio pair (arrow keys move, Escape
closes and returns focus to the chip), **This checkout** "on <branch>" with
the folder's path as its tooltip and **New worktree** "own branch"; then
**Branch** (a fact for this checkout) or **Start from ›** (the base-branch
list, opening beside the row); **Subfolder ›** (the working-folder field in a
pop-out beside the row, which keeps what was typed when it closes); **Remember
for this Project** as a check, where it can be recorded; and **Worktree
options…**, a small dialog with the **Branch name** field (maintainer decision,
2026-11-25), "Start from origin", the Remote and what the source resolved to,
reachable once New worktree is chosen. The field shows the exact name the thread
will get, the prefix and short id or words from the draft as Settings › Code ›
Worktrees chose, numbered when a branch, a remote branch or a tag of that name
exists, and the person may edit it: a name Git would reject, one Windows
reserves, or one that exists or sits above or below one that does, is refused in
place, the field returns to the name that will be used and the line says why
(the field and the name beside the chip always agree), and clearing the field
returns to the derived name. Choosing another Project or base branch forgets a
typed or suggested name. When the host could not read every taken name the
derived name is the id name. **Suggest name**, below it, is the only thing that
calls a model: it says which model the draft goes to ("Sends words from your
message to <model> to name the branch. Nothing after a password, token or key
goes, and no path or address. Nothing is sent unless you press the button."),
is off while no words of the draft could be sent, and drops the answer, with a
line saying so, when the message, the Project or the model changed or the person
typed a name meanwhile (the request itself is stopped when the composer goes
away or the Project changes); a model that cannot answer leaves the name alone
("The model could not suggest a name."). Each composer's field has its own ids,
and the reason a name was refused is tied to the field. The menu keeps one size in both states: the branch row
swaps its words, never its place. It hangs above the chip, aligned to its
start. Every start-row popup (base-branch list, Project, Create from…) keeps a
fixed frame: the list scrolls inside, skeleton rows while loading, lists read
before it opens ([DESIGN.md](../../DESIGN.md) principle 7). A chip's native
tooltip is not shown while its popup is open, so it never covers the popup's
first rows. Choosing only sets the draft's workspace; the worktree is
created with the thread. The chip's width may follow the choice; nothing else
in the row moves when the panel opens. Existing worktrees are not offered: the
host cannot start a new thread in one. Work keeps its working-folder chip. Environment is the
create-facing presentation of Octant's authoritative host federation: its
dropdown selects This computer, devbox, or another healthy capable host without
creating a second environment model. [New desktop Code drafts](#new-thread)
always offer the computer menu. Other create composers show Environment only
when more than one host is known, with a label for a Project's fixed host.
Workspace remains on that rear card after the three primary choices;
nothing about delivery is asked up front (see [Principles](../../DESIGN.md#principles)). The Project
control is one menu: saved Projects to search, then New Project from folder
and New Project from GitHub repository. Choosing GitHub swaps the menu's body
for the managed-clone flow in place, so there is no second repository control
beside the Project. Access is
a titled menu in the row under the prompt card, and carries the
"Remember for this Project" switch.

The start screen has no image-generation control: a job needs a thread to
land in, and the Image generator surface serves everything else. Attaching an
image is a composer affordance and is available here.

## Plan usage line

**Plan usage pills.** On a start screen the chosen account's plan usage sits
centered beneath the composer (and beneath suggestion chips when shown) as
quiet hairline pills with a micro progress bar and tabular figures: every
observed window, led by its short name, with the share left and the time to its
reset ("5h · 100% left · resets in 4h 59m", "Week · 66% left · resets in 2d
10h"). The short name is the window's length as the usage data names it ("5h",
"Week", "Month"); two windows that share one (a weekly window per model) each
take their full name ("7-day window, opus"). Healthy windows stay neutral
monochrome even when a provider emits an early soft warning flag; a window takes
the strong ink on a neutral fill only once utilization reaches 80% (`<= 20%` left), and one that
is spent takes the warning ink on its 10% wash and reads "5h · limit reached · resets in 2h
26m", so the standing is never colour alone; each pill's tooltip and accessible
name give the window and its standing in words ("5-hour window, codex: 8% left,
close to its limit, resets in 3h 17m"). No telemetry floats on the composer's
top edge; the centered strip reserves its vertical room so switching between
providers with and without reported windows never shifts the layout. The strip
offers no other account and never blocks sending: the provider's own limit
decides whether a turn runs. The model menu's rail lists accounts with room
first and the ones at their limit last, in the person's own order within each,
rings each account's logo with what it has left, and names a limited account
"Usage limit reached" and a near one "Near usage limit" in words, never by a dot
([Thread view: model picker](thread-view.md#model-picker)).

## First run

First-run setup asks only what a first task needs — a usable provider, a
Project folder, a model, and the
[mode](../architecture.md#security-and-authority) new threads start in
(Auto pre-selected and marked Recommended, then Ask first, Accept edits, Plan,
and Full access, in that order, each with the mode menu's line; Full access
reads "No sandbox or prompts, still recorded" and is never pre-selected; Auto uses the provider's own reviewer or
[Octant Shield](shield.md#octant-shield-1), so it is listed for every
runtime, and where no reviewer can run the picker shows it unavailable with
the reason; the pick becomes the default for every new Work and Code thread
until changed in Settings › Chat & Work or Settings › Code, or for one Project) — and ends in one primary action, Start a thread,
that opens the new-thread composer in that Project. Setup also asks once whether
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
model is available, a draft without a Project outlines the Project picker
and explains that Send starts a thread in the chosen folder. **Save draft** stays available throughout.
The Project picker groups saved Projects, folder and repository creation,
and a route to Code settings beside the Git requirement when it applies.
Clearing a selection where **No Project** is allowed keeps the draft without
creating a folder. **Create from** appears with the Code Project, or earlier
if the draft already holds a source.

Profile, the mode switches, and Navigator are not first-run steps. Profile
lives in Settings › General, Appearance in Settings › Appearance, and
Navigator's models in a section of Settings › Navigator & background tasks. No display name is inferred from the OS account. Continue retains
compact recent-task rows and their status and Git cues.

The first-run rail lists Providers, Project, Model when available, and Mode.
An uncounted readiness view titled **Your first thread** follows these steps.
The provider step explains how to skip setup and write a draft. The rail,
step count, Continue and Back omit Model unless a provider can answer and
the selected workspace offers a selectable model. If that choice disappears
while Model is open, the wizard returns to Project. A missing model on the
readiness view opens provider settings.

Each step is pending, current, or completed. The marks are one set in one
circle size: the current step is a filled card with its number filled, a pending
step shows its number in a hairline ring, and a completed step shows a check.
The step body scrolls, keeping save warnings and Back, Skip setup and Continue
in view below it. Back and Skip setup are outlined, as a dialog's way out is,
and so is every other action in a step (Set up a provider, Set up, Scan
again, Check connection); filled grey, they were a third look beside the
outlined Cancel of the app's other dialogs. **Check again** is a quiet ghost
button straight after Set up a provider, because both act on the one list:
at the row's far end it stood 405px from its partner. None is bare text. A group of
answers is drawn as a Settings group (inset rows, rounded card), and the Mode
step's choices are left-aligned rows that each lead with a radio mark. A
check means the person moved forward from that step and the host holds its
answer. A step nobody has reached stays pending even when its answer already
exists, such as a Project made earlier, and so does a step walked past without
one. The
Project step offers active folders in a single list. It leaves out Chat
Projects, hidden private folders and disabled kinds. An existing folder keeps
its binding and its model defaults. **Choose a folder…** uses the same Project
creation surface as New thread. Git initialization stays an explicit choice.
A newly added folder becomes the first task's Project. The Model step records
the default for the selected folder's original kind and shows which model
will start the first thread. The permission step is independent of that choice.
The readiness view reports provider, Project,
and model separately; a missing fact opens its exact setup surface, and Start a thread
appears only when all three hold. Its heading reads Ready to start only then and
otherwise names what is missing (Needs a provider and a model). Answers still write through to the settings
that own them. First run records its outcome only after every answer has landed. When
the host refused an answer, the first press of Skip setup or the primary action
says so in a warning notice and records nothing; the next press goes on without
that answer, so a refusing host can never leave the dialog impossible to leave.
A refused outcome is reported the same way and the dialog stays open.
The readiness view puts provider, Project and model first in a compact list.
Each ready answer has a check. A missing answer's row ends in an outlined
**Set up** button (named "Set up Provider" and so on) that opens its setup
surface; the name stays plain row text, because an underlined name was a link
style nothing else in the app used. On narrow screens details sit below each label.
When all three are ready, **Choose a first message** offers three editable
starting points for the selected workspace. Code can suggest reviewing recent
changes when a connected repository is known. Choosing a suggestion previews
the text. Selecting it
again clears it. Going back clears the choice, and a different Project or
folder binding never inherits it. **Start a thread** opens the chosen Project’s
draft with the selected text, if any. Only sending the draft starts a run.

**Your other devices** stands between Updates and Optional setup, in a window on
the computer itself; a paired browser and the managed Nightly do not show it. It
is one row, **Octant Connect**, that says what it is for and ends in **Set up**.
Opened, the group comes into view and asks for the address of the service the
person runs, then for a sign-in, then shows the code this computer is accepted
by, unless it is the first. Once it is in, the same switches as in Settings
follow: reach it through Connect, which is on, and sync the profile. They wait
for that because the service shows nothing of the account to a computer that
nobody has accepted. Nothing is contacted before the person continues from the
address, and until it is opened it says nothing about signing in. The rules are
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
**Memory and capabilities** ends the group. **Explore capabilities**
covers Browser, helper agents and person memory. Dismissing it leaves Computer
use available. The separate **Updates** question follows the group. See
[Optional capabilities](#optional-capability-card-in-your-first-task).

The dialog keeps one height on every step, the height the tallest step takes
(at most the window less 48px), with each step's content from the top and the
body scrolling, so the title, the rail and the footer never move: as tall as
each step, the dialog grew at every Continue and the footer jumped down under
the pointer. A step opens at the top. While the body is scrolled short of its
end, its last 16px fade into a hairline above the footer; the hairline alone
cut through a half-shown row as if the list ended there. Scrolled down, its
first 16px fade under the card's top edge the same way, with no line. Opening a choice reveals its controls and
reserves room for the next row when possible. Keyboard focus stays on the opener. Reduced motion makes the move
immediate. Later results leave the
scroll position alone. A recessed rail pairs the Octant
mark with a welcome, short step names and a quiet line drawing. Step
descriptions stay available to assistive technology. The main column pairs
an action heading with the step count. The borderless footer anchors Back on
the left and Skip setup and Continue on the right.
The final actions fit in one row at 320 and 350 px with 13 or 16 px text.
The dialog can use half of each outer margin before the actions wrap for
larger labels. In a narrow dialog the
steps move above the answers and scroll with them. At the smallest widths
only their numbered or checked markers show. In a very short window the
dialog can also scroll to keep the footer reachable.

The Providers step opens with **Choose your providers** and a reminder that
connections can be changed in Settings. **More** explains that Octant runs on
this computer, first run enables a detected Claude Code or Codex, and other
detected CLIs stay off until the person turns them on. A summary then names
what works ("Claude Code is ready", or "2 providers are ready: Claude Code and
Codex"; "can answer" when one of them is degraded), or says no provider is ready
yet. The count of additional providers sits beside setup, followed by rescan.
Keep the group visible as accounts scroll when the pane has room. A narrow
dialog shortens the labels while keeping full accessible names. **Check again** names the computer in
its description. **How providers work** keeps a route to Provider settings when
account setup opens in place. The rows sit directly on the dialog surface, separated by a single
inset hairline. A short list uses the spare height for more space around
each account. The dialog's top and its rail stay in place as steps change. Setup
guidance, pending steps and neutral states draw their secondary text a
little closer to the theme's primary text for legibility. Expanded rows
share a rounded wash with their actions.
The detected version sits beside the provider name. Ready providers come first, then
degraded providers that can answer, installed ones that are off, then the
rest. A provider that is on and needs attention comes ahead of those
that are off or missing. Past the first five, rows fold
behind **N more providers** above the list with a down chevron. The same button reads **Fewer providers**
with an up chevron when expanded. A hairline above the footer marks content still below the fold. Leave space above the secondary controls
and footer. Once the person has used a switch, rows keep their places
until they leave the step, so a switched row never jumps or folds out of sight.
Each row gives the provider's mark a dedicated leading column so the name and its
one state line (dot plus word, matching Settings › Providers & Models) share one
vertical edge. An installed provider keeps its mark at full opacity even when
off. On a light ground, coloured marks take a little of the label ink for
contrast. Missing providers and unconfirmed installations that are off keep
muted marks. The switch stands alone at the trailing edge. Its accessible
name includes the Enable action, the provider and its state.
With the host's provider registry available, **Set up a provider** opens the
account wizard in place. Closing it returns to the same step. An enabled
Codex account or Claude Code subscription that needs authentication offers
**Sign in** first, before the quieter **Manage** in both reading and
keyboard order. The same sign-in is available when connecting a new account.
When the list has room, these actions sit before the switch, aligned to its
centre. Narrow rows put them under the status. The browser
instructions and optional code field use the available width below the
account, wrapping controls before they reach the edge. The provider's own
sign-in flow opens in the browser. After authentication Octant checks that
account's connection. A pending sign-in keeps competing checks and updates
unavailable. **Manage** exposes **Check connection**, the observed version
when known, and **Update CLI** for supported enabled runtimes. Each action
targets the named account. A cached newer version can be shown before the
update. Setup never starts an update on its own.

Other sign-in methods and credential, model, connection and compatibility
problems link to Providers & Models. If the account wizard is unavailable,
**Set up a provider** opens Settings. These links change no configuration. A missing
runtime that is off has no enable switch. The state is
Ready, a problem word (No models, Sign-in required, Credential unavailable,
Unreachable, Incompatible, Degraded, Checking, Not checked), or for a provider
that is off: Installed · off when the latest scan found it, Not installed only
when the scan searched where it should be and found that runtime nowhere, and
Off otherwise. A Not installed row for Claude Code, Codex or Google Antigravity also offers
**Install** with the runtime's name under its state, after the sentence that
says what runs and from where; while it runs the row says "Installing Codex…"
and offers **Stop**, and once it is installed first run looks again, then switches
the row's provider on
([Provider runtimes: Installing a missing runtime](provider-runtimes.md#installing-a-missing-runtime)). While the provider registry is loading or unreachable, no row claims
Ready. The full reason and remedy for a problem are in Settings › Providers &
Models.

## Verification

- New thread: `apps/web/src/shell/DraftThreadWorkspace.test.tsx` (what it
  draws, its loading outline, the suggestions' row and the foot line) and
  `apps/web/src/chat/ChatWelcome.test.tsx`.
- What opens at launch: `apps/web/src/home/homeAtLaunch.test.ts` and the launch
  cases in `apps/web/src/App.test.tsx`.
- Home's page, arranging and the gallery: `apps/web/src/home/HomePage.test.tsx`;
  the board and its tiles: `apps/web/src/home/board/HomeBoard.test.tsx`; each
  read: the suites in `apps/web/src/home/board/reads/`; local unpushed-branch
  observation and routes: `apps/server/src/code/codeBranchesToPushService.test.ts`
  and `apps/server/src/codeRoutes.test.ts`.
- The board's placements and geometry: `packages/domain/src/homeBoardPolicy.test.ts`;
  widget declarations: `packages/plugin-host/src/homeWidgetContributions.test.ts`.
- Visual scenes of the real components: `new-thread`, `home-page`,
  `home-board-outline`, `home-empty`, `home-customize`, `home-widget-gallery`,
  `home-cards` and `home-more-widgets`, in light and dark at 1280px and, where
  narrow, 760px.
