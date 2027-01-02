# Workspace behavior

This is the current specification for workspace navigation, pane contents, and
tool presentation. [Architecture](../architecture.md) owns server, provider,
persistence, and authority boundaries; [DESIGN.md](../../DESIGN.md) owns appearance.
Update this specification with an approved behavior change, following the
[design workflow](README.md#changing-the-design).

Historical links explain rationale; their old status or placement rules do not
override this specification. The specification describes existing behavior.
Unfinished plugin extraction and other proposals are separate from these rules.

## Decided

The maintainer's wishes about how these screens look, are laid out and are
worded. [What binds](../../DESIGN.md#what-binds) says how to read them. A wish
about behaviour, permission or data is marked in the text below.

**The sidebar and the rail**

- The sidebar, with activity status and grouping, the Project tree and the saved
  Project views, and the rail with its pinned Projects
  [always stay](../../DESIGN.md#what-binds) (2026-12-30).
- The views are called Activity, Projects and Groups, after what they arrange
  threads by. No view groups the same rows by day (2026-12-20, 2026-12-27).
- By default Activity has one heading, Pinned, which also holds the
  coordinators. The threads that wait on the person come next, then the rest,
  newest first (2026-12-26).
- Working, Snoozed and Settled stand together at the foot, in that order. In the
  Project tree a running thread stays under its Project (2026-11-24,
  2026-12-26).
- A snoozed or settled thread takes one line (2026-12-28).
- A row says its thread's state once. What a waiting thread asks, and its
  answers, stand on the hover card, so a row never changes height (2026-12-03,
  2026-12-27).
- A turn that ended and was not opened is called Finished wherever it is said
  (2026-12-20).
- No two Projects get the same colour until every colour is taken, and a new
  Project never recolours an older one (2026-12-23).
- New thread is one control in the open sidebar (2026-12-03). Every place that
  adds a Project says Add Project (2026-12-23).
- A thread's menu has the everyday actions first, the rest under More, and
  Archive last and alone. Pin, Settle and Snooze lead in the menu of the open
  thread (2026-11-16, 2026-12-23).

**Projects and threads**

- The top of the pane keeps its shape from a thread to its Project and back
  (2026-12-07).
- On a Project's page a thread is one line, and the rest is in its details. What
  a Project decides about its coordinator and workers is one row in its settings
  (2026-12-08).
- Several workers started in one turn are one line in the transcript, and those
  that work or wait are a pill above the message box (2026-12-28).
- The file tool is called Files. Each type of file has its own mark in its own
  hue, and a folder has an arrow that turns as it opens (2026-12-10,
  2026-12-31).
- The live Browser card keeps one place, and several pages share one card
  (2026-12-27).
- In a paired browser one tool at a time opens beside the thread, or under it
  where there is no room (2026-11-30).

**Pages**

- Home shows nothing at zero or as a dash (2026-12-23).
- In the Inbox a question, its choices and Reply stand together. The list of
  finished threads says that they are not settled yet (2026-12-23).
- Agents, Automations and Artifacts share one toolbar and one kind of list. No
  cell is blank without a word, and the figures leave first when the list is
  narrow (2026-11-17, 2026-11-29).
- A run's thread can be opened from its row (2026-11-16).
- An automation shows its latest runs on its row, and "No runs yet" before the
  first. The totals stand over the list, and nothing moves when a run arrives
  (2026-11-17, 2026-11-29).
- Automations says every date and time in one way, on a 24-hour clock
  (2026-12-27).
- Navigator is useful in the main window: it shows what waits and what runs, and
  is never an empty view (2026-11-30, 2026-12-26).

## Provider cloud jobs

An existing local checkout thread offers a separate **Provider cloud sessions**
disclosure in its [info panel](#thread-info). This is an explicit remote job, not a thread mode,
checkout relocation or fallback for local tools. The person chooses an enabled
endpoint/model, edits bounded task text, reviews it and approves sending that
exact text for remote execution and possible model/sandbox charges. Changing
the input, endpoint, model or thread clears review and consent. No files or
history are attached automatically. The local thread remains usable normally.

Saved receipts show last-observed status/time and escaped, bounded, untrusted
provider text. **Refresh saved sessions** reads local state; **Check remote
status** queries only that job; **Request cancellation** is explicitly a
request, never a completion claim. An uncertain create is not automatically
retried. Before a distinct reviewed submission the person can acknowledge exact
prior unknown jobs, with a warning that earlier work may still run and bill.
Unknown receipts and usage remain. Stale responses from another endpoint or
thread cannot repopulate the new context. Account, spend and lifetime rules
remain owned by [Architecture: provider cloud jobs](provider-runtimes.md#provider-cloud-jobs).

## Continuing after a restart

A conversation whose turn was cut off by a host restart says so in its
composer's pill, and asks the person to review any changes before continuing.
Its **Resume** button explicitly submits one continuation in the same thread.
Completed turns, deliberate stops, and a lost renderer connection alone do not
show it. A turn a restart cut off continues by itself, once, as the host, unless
its thread is held: Continue after restart is off in Settings or for the thread,
its last effect is uncertain (a push or pull request step whose outcome is
unknown, or a tool call that may change something and has no record of
finishing, which the notice names by its tool), or its provider cannot resume
it. Only a held thread shows this notice (maintainer request, 2026-11-12;
[Journal and replay](journal-and-replay.md#diagnostics-recovery-and-reads)). A
turn that ends because the stopping host closed its agent is cut off in the same
way, in every thread: it is not recorded as failed, so the next
start continues it, or holds it after a person's own Quit.

The server tracks turn start and settlement for every provider through the
existing session journal; routing and advisor behavior remain provider-specific.
Resume checks current window/thread authority, provider availability, and the
Project or checkout before expiring dead approvals/questions. It queues a
host-written request to inspect saved progress and continue the unfinished
request, using the ordinary mode admission and native-session restoration.
Neither the composer draft nor its attachment selections change.

The persisted queue identity is derived from the interrupted session's recovery
identity, so concurrent windows, repeated clicks, and a lost response cannot
queue a second continuation. Existing unrelated queued messages need no review
first: the continuation is queued ahead of them and they stay queued. The
message queue holds for changed authority, uncertain delivery, the person's own
cancel, and a folder thread's Done mark. After an ordinary provider failure or a
clean restart it continues by itself once, and a second failure in a row holds
it. A paired device may queue (maintainer request, 2026-11-12; [Architecture:
persistence](../architecture.md#persistence) owns the queue). The queue passes
one turn its mode recorded as failed and lifts the hold of one restart that cut
nothing of it, and a paired device queues on a thread it may already send to; a
device the host's own person paired at Full also pauses, resumes and reorders
the queue and edits or removes any queued message, as a local window does
(maintainer decision, 2026-11-13); Resume queues the continuation ahead of the
messages already waiting, with no review of them. A queue the person paused
stays paused, with the continuation waiting first. A refused recovery leaves the
notice and an actionable reason. A continuation already queued is visible in the
ordinary message queue, including any later admission refusal. A tool may have
taken effect before the crash without recording its result; Resume is not an
exact-operation replay and cannot promise to undo or deduplicate those effects.

Store replay, session-route, message-queue, text lifecycle, and
conversation-card tests cover recovery, settlement, duplicate requests,
authority refusals, and dead approvals/questions.

## Thread info

In an existing thread, choose **+ → Thread info** in the composer to open the
panel for the active thread. It shows the thread's [turn figures and
usage](thread-view.md#turn-figures-and-plan-usage), and **Turn details** opens
the per-turn readings. It takes the keyboard when it opens, so the next Tab
reaches its first row, and Escape closes it and gives the focus back to the
plus. It scrolls only where the pane has no room for all its rows, and fades at
an edge its rows run past. What a row unfolds, such as the access report, scrolls
with the other rows, never in a box of its own.

A choice made once for the thread lives here, not in the composer's strip. The
strip holds where the thread runs and what a person changes from one message to
the next (the model, its reasoning level, the access level). Each row stands
only where it applies, and a group with no row to show draws nothing:

- the access level in force and where it came from (folder and checkout threads), with its
  **Access details**
- **Credential commands** (checkout threads)
- **Active secrets** (folder and checkout threads, while the thread has one: each with its
  time left, its source and **Revoke**)
- **Reply detail**, and how the thread delivers documents (checkout threads)
- **Provider tools** (a key provider's own setup for this thread, with the
  choice in force) and **Connectors**
- **Provider cloud sessions** (checkout threads, local host) and **Continue elsewhere**
- **On usage limit** (where the thread's provider has another account: **Wait
  for the reset** or **Hand off to** one named account, with an **And continue
  there** switch under the menu once an account is named, which sends the
  stopped message once on that account (maintainer decision, 2026-12-13), **Move
  to account…** in the same menu in folder and checkout threads, and a line saying what the
  last usage limit did and whether the thread continued; [Architecture:
  providers](../architecture.md#providers))
- the thread's **Agents**, where it has started any: how many run, the running
  ones, then the earlier ones. Each opens that agent as a thread of its own
  ([Thread view](thread-view.md#a-subagent-as-a-thread))
- the thread's **Recap** and the person's **Notes** ([Thread
  view](thread-view.md#thread-recap-and-notes))

The rows stay mounted while the card is closed, so a read or a review in one of
them does not restart when it opens. Environment uses the [inspector placement
rules](workspace-presentation.md#right-dock-and-bottom-panel) and remembers its
pin locally. A row that waits for the person (a credential command awaiting
review) says "Review required" in words on the button. A control elsewhere that
leads to a row (the access shortcut) opens the inspector. Escape inside it
closes it and restores the previous focus. A menu or dialog opened from a row
handles its own Escape first, and Escape anywhere in a form that stands in a row
leaves the form and its words alone. While a move holds the thread and its
composer gives way to the held bar, the button stays above the bar: a held
thread takes no message, but its level and a pending review are still the
person's to read and answer.

## Continue elsewhere

An existing conversation offers **Continue elsewhere** in its
[info panel](#thread-info). Provider requests retain their established placement. The flow names the execution host and the screen controlling it,
the source provider and the authoritative current destination. Choosing another
provider uses the same provider/model command as its composer picker and sends
nothing. Task state, the checkout and pending feedback remain on the execution
host. The next turn uses the ordinary handoff and original-input checks described
in the [architecture](provider-sessions.md#stop-reasons).

The person may explicitly choose **Text only: omit files and images** for the
next continuation. The choice is scoped to this endpoint and task, survives a
reload with its unsent draft, travels in a queued message and resets after
admission. Missing or unsupported originals refuse a preserving send; a text-only
send records its omissions. A receiving thread's **Original inputs** disclosure
reads the manifest admitted for that exact turn, attempt or operation, separately
from the task briefing and agent reports. Unavailable or purged manifests remain
unavailable; the renderer never substitutes a later input.

A local window can read its existing paired-screen inventory and configured,
browser-verifiable private listener. Copying a task link for a paired screen
carries only mode and thread identity. After normal paired authentication, that
screen selects the same host's existing task through ordinary read paths; it
creates no thread, session, checkout or writer and sends no message. The receipt
states that unsent drafts and local view state stay on their source screen,
while host-held inputs, task state and pending feedback stay with the task. A
paired browser can copy its already authenticated origin's task link. A missing
browser-verifiable listener offers the existing paired app's task selection
instead; opening the flow never pairs a device or enables a listener. Changing
screens never moves execution. Moving a thread to another of the person's
computers is its own act, started from the thread's Environment
tool (its folder row), under
[Moving a personal conversation](hub-and-spokes.md#moving-a-personal-conversation).

## Navigation and Projects

The desktop opens conversations from one persistent sidebar. Its
[header](workspace-presentation.md#sidebar) contains **New thread** and **Search
threads**. The server stores [one thread
record](../architecture.md#one-thread-and-its-bindings). Opening a row restores
its layout and route and rechecks permissions.

A window has one foreground page over its workspace. Opening a page replaces
the previous one and clears a selected pull request review. A late dismissal
from a page that has already closed cannot dismiss its successor. The page
determines pane coverage, sidebar selection and the place recorded in window
history. A new page preserves the draft and split layout underneath it.
Selecting a thread dismisses the page. Pinning a thread in another pane
does not acknowledge a snooze.

**Continue from phone** appears in the receiving desktop window’s notice
stack when the person chooses [Continue on desktop](remote-client-authority.md#remote-client-authority)
on a paired phone. The window keeps its focus and drafts. Dismissing the notice
leaves it where it was. **Open thread** uses the thread’s own binding and Project.
**Open message** jumps to the chosen message within its turn.
**Open diff** opens Review on the file in that thread’s current working tree,
including the selected added or removed line when the comparison still matches.
**Include draft** offers a copy of unsent text. Only **Open with draft** can
fill an empty composer. Nothing is sent automatically. **Remember Project
and view** under **Continue on phone** shows the other participating screen
and offers its recent conversation or Review when both sides opt in. These
choices and locations last only until the host restarts. See the
[phone handoff rules](remote-client-authority.md#remote-client-authority).
If the file has left the comparison, Review says so and never substitutes a
finished run’s diff. An expired or inaccessible location leaves the workspace
alone and the window says it could not open it.

**Home** opens from the icon rail, and from the sidebar when the rail is hidden.
Home and Mod+Shift+H open the same [page](#new-thread-and-home) over whichever
conversation or draft is in front. The window's Back returns to the workspace
with an unsent draft intact.

**A new thread takes the whole window.** Started while the window shows a split,
New thread (from any of its places) leaves its draft as the mode's only pane:
the other panes close in the same server step, so nothing is drawn in between,
and their threads stay in the list. A zoom on one pane ends with the split.
Every other open keeps the rule under [Panes and content
navigation](#panes-and-content-navigation): it replaces one pane.

**New thread** is one control in the open sidebar, and its tooltip names the
`new-thread` key. The command palette (`command-palette`, Mod+K by default;
thread search keeps its own key, `thread-search`, Mod+Shift+K) lists, besides
threads, the pages the rail and sidebar open (Home, Inbox, Agents, Artifacts,
Projects, Board and, for folder and checkout threads, Automations), every Settings page that
needs no native capability, New thread, Show or hide the sidebar, and the dock
tools the thread can open, [Decisions](decision-inbox.md) among them. The
palette also lists the focused pane's named bar controls — every button, menu
row and view option the bar offers, folded or not — and each palette command
runs the exact callback the bar's own control invokes; state lines and
tool-drawn controls are not commands, and a disabled control is absent there as
it is on the bar. For the thread in front it also lists that thread's sidebar
row choices under the row menu's own words and conditions: **Pin** or **Unpin**,
**Settle**, or **Un-settle** or **Reopen** once the thread is closed, **Never
settle automatically** or **Settle automatically by default**, **Wake** on a
snoozed thread or else one **Snooze · <time>** command for each wake time,
**Snooze · Indefinitely** and **Snooze · Custom…**, and **Archive** for every thread. They run the row menu's own actions, so a refusal reads where the row's
does, and a wake time is worked out when its command runs. An open worker keeps
these commands when **Show workers** hides its sidebar row. The window must have
loaded the thread's navigation data to offer its commands. The Project
conversation keeps its own Project controls. A draft, a page or Settings
covering the workspace leaves no thread in front.

Projects opens its searchable directory in the main workspace. Memory and folder Projects open their overview. Active checkout Projects open
**Conversation** on the first visit. Selecting **Overview** or **Conversation**
remembers that choice for this Project. Projects in primary navigation returns
to the directory. Neither view adds a second sidebar. Other destinations
replace the directory while preserving the underlying Project selection.

**Pinning Projects to the rail.** A Project can be pinned to the icon rail from
its row menu in the sidebar or its row's **⋯** on the Projects page (Pin to rail, then
Unpin from rail), or unpinned from the context menu of its tile (the
context-menu key or Shift+F10 opens it from the keyboard). Pinning from the
Projects page leaves the page open. It is absent where the rail would draw no
tile: an archived Project, a Project of a mode that is off, and a window without
the rail. A pinned Project is a tile in the rail, in the order it was pinned,
whether the sidebar is shown or collapsed. It shows the Project's
[mark](#project-mark), is named beside the rail, and is current while that Project is the
open one. A pinned checkout Project always opens its conversation and preserves the
remembered view. Unpinning preserves the conversation and its history. In the
collapsed rail the automatic list fills what is left of six Project tiles
without repeating a pinned one. The rail draws no more than six pinned tiles, so
a long list of pins never pushes the account face out of the window; once six
Projects are pinned, Pin to rail in another Project's menu is
held back with its reason and Unpin from rail stays available, and pins saved
beyond six are kept, and the Projects page still lists every Project. Pins are
the shell setting `sidebarPinnedProjects`, a list of Project ids saved the way
the sidebar destinations are; a store saved before pins decodes to none, and a
pin for a Project that no longer exists draws nothing and is dropped the next
time pins are saved, but only once the Project list is loaded and complete; a
save made while it loads keeps every other pin, and two quick pin actions both
land. The More menu does not list pins: it holds only the destinations the rail
does not show.

<a id="project-mark"></a>
**Project mark.** A Project has one mark, drawn by one component wherever it is
named beside a thread or listed: its own icon, or a small landscape in its
colour, a sun over a horizon in whole pixels. A thread with no Project gets the
folder glyph. The mark is a picture without words of its own, so the Project's
name always stands beside it, in the row's accessible name or in its tooltip.

The colour is the one a person picked. Left on **Automatic**, Octant assigns one
of seven hues, oldest Project first and the least used hue first. Orange and
yellow are never assigned, because they mean that something waits for the
person. A person may still pick them. A picked colour is drawn on the mark
everywhere, not only on the Project's page.

There are six landscapes, and they differ in where the sun stands and what is
beside it: a hill, or two stars by a small moon. Projects that share a hue get
different ones, so 42 Projects look different before one looks like another.
Picking a colour changes the colour alone, and a new Project never changes an
older one's look. The mark says which Project and never a state. Under Mono it
is grey. With forced colors it keeps its own colours, as an icon does.

**Today:** the phone draws two letters of the Project's name where a window draws
the landscape.

**Project icons.** A Project shows its own icon wherever Projects are listed or
named. The icon is the favicon or app icon in the Project's folder. The host
finds it, because the renderer never reads disk: it tries a short fixed list of
well-known relative paths (`favicon.*`, `public/`, `static/`, `app/`,
`src/app/`, `assets/` and `docs/public/` variants, then `icon.*` and `logo.svg`)
and the first valid file wins, with no directory walk and no pattern search. A
file is used only when its no component of its path below the Project's folder
is a symbolic link (the open is anchored to the folder and refuses a link at any
depth, so an icon reached through a link, even one inside the folder, is not
used; platforms without such an open find no icon), it is a regular file of at
most 256 KB, and its first bytes agree with its extension (PNG and ICO
signatures; an SVG must open as an SVG document). The host serves it on the
authenticated Project API at `GET /api/projects/{id}/icon` with `nosniff`, a
content security policy that forbids script, and an ETag, and answers a plain
404 when there is none. A request may name the picture types it draws in its
`Accept` header, and the host then answers with the first file of one of those
types: a paired phone draws no SVG, so it names PNG (and ICO on iOS) and is
served the `favicon.png` beside a `favicon.svg` that a window gets. A chosen
icon of a type the asker does not draw is answered as none there, so the
folder's icon the person replaced does not come back on that device. A person
can choose the icon instead: the Project page's actions menu offers Change icon…
(the desktop's native file picker; disabled with its reason in a browser), Use
found icon, and Remove custom icon. The chosen PNG, SVG or ICO (256 KB at most,
same checks) is copied into the host's own data folder and served before the
folder's icon, over `PUT` and `DELETE` on the same path from a window on this
host that can reach the Project; the original file is never read again, and the
page says why a file was refused. The renderer draws it as an `<img>` and never
inlines SVG markup. The picture is fetched once per Project per session, not per
render or per navigation poll. The landscape shows while it loads, when the Project
has none, and when the image fails. A Project's colour still shows in its menus
but not on a mark that shows an icon. A thread with no Project keeps the folder
glyph and asks for nothing, and many rows in one Project share the one request.
Nothing is fetched from a network, and a thread's authority does not change: the
host shows the person their own files. The icon source belongs to the window's
current host and credential. Replacing either or unmounting its provider cancels
pending icon requests and revokes its object URLs; a late answer cannot retain a
blob after that lifetime ends.

A Project's page stands in a pane under that pane's header, as a thread does.
The header names the Project, and on a checkout or folder Project it holds the
**Conversation** and **Overview** switch. In a narrow window it keeps the
Project's name, since nothing else names the pane.

The header is the page's one bar: after the name and the switch stand the page's
tabs, and **New thread** and **More Project actions** end it. With no room for the
tabs there they take a line of their own under it. While the page is the active
surface, the Project's saved actions stand on it, as in a thread's header (see
[Shell grid and thread
header](workspace-presentation.md#shell-grid-and-thread-header)), so where they
run ("Run in") stays reachable outside a thread. **Relink folder** and **Archive
Project** (Archive on a memory Project) are in its **More Project actions** menu.
Archive asks first, from the page and from the sidebar's row alike: it says how
many threads leave the sidebar with the Project, how many of them wait for the
person or are still working, and that nothing is deleted. Once archived, a toast
offers **Undo** for five seconds. The Project's name and colour are the first rows
of **Settings**, and **Rename…** in the menu opens that tab with the name ready to
write over. An archived or stale Project offers neither. When the Project's folder is unavailable, **Choose new root**
stays beside New thread, because it is then the remedy.

The page has three tabs, each as wide as the pane:

- **Threads**, where the page opens: the Project's threads and, beside them where
  the pane has room and under them where it has not, its folders. A
  folder Project's tab goes on with what its `STATUS.md` and its folder say: one
  section each for what is in the folder, what Octant produced, approvals,
  versions, validation and exports, drawn only when it holds something or could
  not be read. It also holds **Continue in another Project** (a proposed thread
  there that starts from an artifact made here); a proposal that waits stands
  open. A Project with research briefs from an earlier version also shows
  **Research**, to read: nothing makes or changes a brief any more.
- **Memory & instructions**: what agents remember, the Project's instructions,
  and the switch that lets agents write memory without asking.
- **Settings**: its name and colour, and every other choice, in a few named parts. A part with nothing in
  it is not drawn.

Every tab stays mounted, so what is typed on one is there on the way back.
Another Project opens on Threads again. An archived Project and a stale snapshot
are read-only.

A memory says its words, its kind, who added it and when, and offers Replace,
Retract and Transfer. The ids an audit needs are in its tooltip and in the folds
of a transfer or a retraction. Before a Project has any memory its panel says
what agents should remember about the Project and offers **Add memory**. The
kind filter comes with the first entry, and Audit history with the first change.

A checkout or folder Project's **Coordinator and workers** row stands under Settings.
A checkout Project's holds **Board survey**, **Starting workers**, **Automatic
worker review** and **Show workers**, and it can be refreshed. The row names the
designated coordinator and says it always proposes. Hosts without board surveys
show **Workers** with only the three worker settings. A proposal waits on the
person's decision, so while one waits the row says how many do and stands open
without a press, and the Threads tab says so over the list, with **Review** that
opens Settings. A refused choice of the three says so on its row.

The Repository part (Folders on a folder Project) holds:

- the Project's folders, the main folder first, each with its whole path in its
  tooltip and for screen readers. When the main folder is the only repository
  the host found there, its branch stands on that row. Each extra folder has
  **Remove**.
- one line saying extra folders get the main folder's access while checkouts and
  Git stay in the main folder (a terminal or saved action can start in any
  folder)
- **Add folder…**, which opens the native folder picker on desktop and the host
  folder browser elsewhere
- one line on what the binding grants, and, only when the folder cannot be reached,
  that it is not

A refused folder (one above home, a system or credential folder, one inside or
around another folder of the Project) shows the host's reason there. The
home folder itself shows the host's warning, naming that threads may read and
change every file in it while its credential folders stay protected, with **Add
home folder** and **Cancel**. A thread's environment panel lists the Project's
extra folders read-only, and shows nothing when there are none. The Files tool
lists the extra folders' files after the main folder's, each file by its own
name with its folder's full path (in checkout threads, each extra folder is a tree of its
own beneath the checkout's, and its files open in the editor), and the
Overview's folder list adds each extra folder's top level labelled with the
folder's name. Rules for what an extra folder grants are in [Architecture:
Projects with several folders](#projects-with-several-folders).

A thread the sidebar lists reads exactly as its sidebar row does
(`threadRowState`), so one thread never has two words, and its age is the
sidebar's too. With no state to show, the row says the Board's lane but never
its wait; a card the sidebar does not list keeps the Board's reading and the
card's time. The line above the list counts the threads in the rows' own words,
with a dependency under **Waiting** and an ended thread under **Finished**.
**Recovering** and **Interrupted** describe the run and count in no group.
**Pin** shows while the pointer is on the row or the row holds focus, and always
on a touch screen, and a screen reader still reads the age. The Project
conversation is not a row here (see [Project
conversations](#project-conversations)). **Details** opens the rest under the
row: approval posture, the branch, the full change count with staged and
committed-ahead, checks, review, pull request, agents, recovery, why the thread
is blocked, the worktree and last activity. An empty list says so and offers
**New thread**.

A setting's description holds for every value the row can have: beside a switch
it says what on does, never what agents do as if it were on, and it names the
access levels the switch does not decide. A longer explanation is the
description's accessible description. **Guardrail level** shows the level the
Project's threads start at and where it came from. The same row changes it in
folder and checkout threads.
**Guardrail level** shows the level the Project's threads start at and
where it came from. The same row changes it in folder and checkout threads.

For a checkout Project, **Developer tools** is a display preference on this
device, on by default. When the person hides developer tools, the
overview shows **Folders** and keeps the same Git repository. It omits
Project actions and review settings. Drafts omit routine branch controls.
Environment hides the branch, the checkout's paths, changes and pull requests.
The side and bottom panels stop suggesting Review, Pull requests, Tests, Debug
and simulator tools. Neither panel suggests Review for a plain folder without
linked repositories. An explicit branch or managed worktree choice remains
visible so the person can see where the work will run. Open tabs and sessions keep running.
The setting grants or revokes no permission and leaves other devices alone.

When the host confirms a plain folder with no linked repository, start in
that folder even if the Project remembers a managed worktree by default.
Omit worktree and multi-model worktree controls. Ask the person to revisit
an explicit branch or worktree request before sending. Environment still shows
the working folder and offers changes where the thread allows them. Missing
or failed Git information alone does not confirm a plain folder.

A folder Project keeps its existing host setting, off by default, set only by a
person. It controls saved Project actions. The thread's tools still follow the
[guardrail level](approvals.md#guardrail-levels-and-strict). A local folder
Project's terminal remains available either way ([Project
terminals](#project-and-provider-terminals)). On a server folder Project its
existing Settings → Computers & devices → Your servers row instead offers the
same default-off presentation choice for saved actions; that row offers the
person's Project terminal whatever the switch says outside Strict, and only with
it on under Strict. Only this window's bound folder Project offers **Open
terminal** in that row; the shell has Full remote SSH access and closes when the
panel or that presentation closes. Saved action authority remains separate. No
general tools pane is enabled ([Server Projects](server-projects.md#threads)).
The desktop lists active Projects from each enabled kind. A folder on a
registered server stays under **On your servers** ([Server
Projects](server-projects.md)). A Project action opens a draft for that binding,
including older text and folder bindings.

**Add Project** opens the folder picker even with an older text thread in front.
Every place that adds a Project calls it Add Project, since Add folder also adds
an extra folder to a Project that exists. The folder browser reads one directory
at a time from the confined home root. Because a filesystem call on a
cloud-synced or network-mounted entry can block indefinitely, the host checks a
few entries at a time, bounds each entry's checks and the whole listing, and
lists an entry it cannot verify within the budget as a plain folder. Such an
entry carries only its unresolved name: binding it, or choosing it as an export
folder, measures the path again and refuses it when that fails, stalls, or
resolves outside the root. The client's request budget also covers reading the
response body. A browse that fails returns an explicit failure the picker shows
with Retry, and Retry re-issues the same folder and search rather than
restarting at the root.

The Projects view places each active thread under its listed Project or under
**No Project**, never both. No Project is a collapsible folder row following the
Projects. It is absent when empty and does not create a Project or filesystem
authority. Sidebar search draws its results in the list's place and leaves every
group's collapse as it was. The preview of a row closes with the list it stood
beside. The sidebar arranges threads from all enabled kinds in one of three
views, **Activity**, **Projects** or **Groups** ([Thread
groups](#thread-groups)), and each shows the same conversations. This
specification says "the list" for Activity's rows and "the Project tree" for the
way Projects draws them. The sidebar keeps one arrangement across conversations.
Until the person chooses one, read the first saved arrangement from folder, checkout and text threads, in that order. Leave those older choices intact. Use **Activity** if
there is no saved choice. The stored values are `status` for Activity, `off` for
Projects and `folders` for Groups. Treat an older `on` as Activity.

By default the list has no heading. The person's [groups](#thread-groups) lead it,
then the pinned threads, each with a pin on its row, and the
coordinators. The rest follows in the order a person
acts on it: the threads waiting on the person first, then every other thread
newest first. Newest first counts from when a thread last moved, which a pin, a
rename, a snooze and the Undo of a Settle do not change ([Thread visibility and
completion](#thread-visibility-and-completion)). A run with no heading keeps the
name **Threads** for a screen reader, which is not drawn.

Settings › Sidebar › Headings in the thread list groups that run under state
headings instead, and a choice saved before the default changed is kept: **Needs
you** (an approval or an answer), **Finished** (a turn that ended and that the
person has not opened since) and **Earlier** (everything else, a checkout thread
waiting on its pull request and an unread thread that failed or reached a limit
among them, each with its own word on its row), newest first within each. A
thread appears once, under the first heading that holds it. A running turn is
under **Working**, with the headings on or off. How the headings look and fold
is in [Workspace presentation: Sidebar](workspace-presentation.md#sidebar).

An archived thread of any kind leaves the sidebar, the shelves and the boards
and is listed on the Archive page and in the thread search, where it opens to be
read; the sidebar can [show the newest ones](#archived-threads-in-the-sidebar)
too. The Archive opens from the account menu and, under the same name, from the
command palette's Go to group, and archiving keeps the thread and everything in
it. A text, folder or checkout row offers **Archive** in the same places (see [Thread
menus](#coordinators)), and the command palette offers it for the thread in
front as **Archive this thread**, because Archive alone is the page there, each
sending its own mode's lifecycle command, so the host decides. **Restore** takes
an archived thread back (maintainer request, 2026-12-19): each row of the
Archive page offers it, and an archived thread opens with "This thread is
archived." and **Restore** in its composer's pill, and the composer takes no
turn until then. Restore sends the same command with `active`, and the host
admits it exactly where it admits that binding's Archive ([host
commands](host-reads-and-commands.md#thread-pin-and-archive-commands)). The
thread returns to its list, pinned if it was, and takes a turn again; a refusal
shows the host's sentence. Restore brings back the thread and its record, not
what the archive ended with it: the runtime's temporary folder ([thread
data](thread-data.md)) stays gone, and a checkout thread's managed worktree follows
its own rule ([worktrees](code-worktrees.md#rebinding-and-managing-worktrees)). A folder task
marked Done comes back without its Done mark, which the host clears on Restore
so the task can take a turn; the Undo of its Archive marks it Done again. The
Archive page pages archived threads of every kind from the host's archive reads
(50 at a time, with **Show older**), because navigation does not list them
([host reads](host-reads-and-commands.md#sidebar-navigation-reads)); the thread
search lists the newest 500 archived checkout and folder threads while it is open, and
finds archived text threads through the text threads' title search as a person types. The
Archive page lists the most recently active threads first. A pin, unpin or
rename leaves the row in place. A tie goes by binding (text, folder, then checkout), then by
thread id. The three page separately, so a row beyond the point all of them have
reached in that order waits. **Show older** asks only the one that holds rows
back, keeping new rows below those already shown. A checkout page can hold only
threads the window cannot browse. The Archive follows its cursor until it finds
a visible row or reaches the end. It waits for that first boundary from all three before showing the list. A row says its Project and how long ago it was
archived, with the exact time on hover. The host sends no date of its own for
the archive, so the row uses the last time the thread moved: an archived thread
takes no turn, and a pin or a rename does not count. The page searches by title
or Project name and filters by Project. Search narrows the rows read so far, and
while older ones remain the empty line says so and offers **Show older**. With
nothing archived the page says what brings a thread here and what takes it back.
It has no button: nothing is done from an empty archive. Archived Projects are
listed too, each with **Restore**; search and the Project filter narrow them
too. A tab restored on an archived checkout thread reads that thread by id to name
it.

**Working** (followed by the threads waiting on pull requests), **Snoozed** and
**Settled** sit together at the foot of the sidebar, in that order, with the
state headings on or off. A running thread changes state on its own as its turns
start and end, so what runs keeps one place while the list above scrolls. In the
Project tree a running thread stays under its Project, and the foot holds
Snoozed and Settled. The foot takes only a part of the sidebar's height and
scrolls inside itself beyond that. A thread waiting on an approval or an answer
is not working and stands under Needs you, with how long it has waited. A pinned
thread and a coordinator keep their place under Pinned while they run. With no
threads above it, the foot alone is the sidebar's list. Every group folds from
its heading or its Project's row, keeps its count, still shows the thread the
workspace has open, and stays as the person left it across a restart ([Workspace
presentation: Sidebar](workspace-presentation.md#sidebar)).

With no threads in any enabled kind, the list says so and how to start one. A
search or filter that matched nothing keeps its own message, which says nothing
was deleted. When every listed thread is snoozed, the list says so. If the shelf
is closed, a button that names how many are snoozed expands it and focuses its
heading. No thread opens or wakes. When Snoozed is alone at the foot, its
heading stays visible while its rows scroll.

**Answering from a Needs-you row** (maintainer decision, 2026-11-28). A
Needs-you row in the list whose thread the window does not show, whether or not
the row shows its Status mark, carries what the thread asks and its answers on
its hover card: the ask, then **Open thread**, **Deny** and **Allow once**, the
approval card's own words, with the approving answer last. A row whose thread
waits says that it needs the person and keeps its height, so a thread that
starts or stops waiting moves no other row. A host that does not say what kind
of request waits is an older one, and its request is read as a permission. The
row's right-click menu and its overflow menu lead with Allow once and Deny, or
with Open thread and Deny where the card has no Allow once, which is how the
keyboard reaches them, and what is asked is part of the row's accessible name. A
thread the window shows is the focused thread or one in another pane while the
workspace is on screen. A page that covers the workspace, such as Board, the
Inbox or Settings, keeps the panes behind it open but shows none of them, so
their rows offer answers. The answers appear only when the host lists exactly
one request for that thread and the host says it approves one tool call
(`approves: "tool-call"`): not an approval to enter or leave Plan, which changes
the level the thread's later turns run at and, leaving Plan, accepts a plan only
the thread's card shows; not an approval from a host that does not say what it
approves; not a question, a decision or a secret; not a subagent's or the
agent's own approval (which the thread finds rather than answers elsewhere); and
not a Browser site ask, whose site the card has no room to name. Otherwise, and
in a window with no pending-request reader, the card offers Open thread alone.
Allow once is offered only when the card says the whole ask (maintainer
decision, 2027-01-01), because an answer covers what the person was shown: one
line of at most 120 characters that names a tool Octant knows and its call, by
the same rule as the [command
palette](start-screen.md#needs-you-across-surfaces), which lists what that
leaves out. Those words wrap and are never cut. Any other approval is cut after
three lines and offers Open thread and Deny, which grants nothing. Allow once
and Deny send the same answer command the thread's approval card and Home's
Needs you card send, through the clients the thread view already holds; Allow
once never remembers the answer for the Project, which stays on the card. The
host re-checks the answer, and a refusal is one quiet line under the buttons
until the host stops listing the request; an answer given from a menu has no
such line, so a refusal there opens the thread. The rows list from the window's
own pending-request read, the one that counts the threads a subagent or the
agent itself holds waiting, which re-reads on folder thread, checkout thread and tool-approval
changes; the sidebar does not follow those changes alongside it. The sidebar
adds a read only for text navigation, which the window's read leaves out because
a streaming reply moves it on every delta, and only while a waiting row the
window does not show is listed: when a text thread moved since the sidebar last read and
some listed row offers answers, or a waiting row appears or its thread moves. A
row does not know its kind, so a checkout row that moves after a text thread moved reads once
more than it needs. A sidebar shown again after it was collapsed reads once when
it lists a waiting row, since it cannot tell what text threads did meanwhile. Never on a
timer. A thread the window shows offers nothing: its card is in the thread. A
server Project's rows under On your servers keep the Project tree's row in every
arrangement, so they offer no answers in place; the row opens the thread, whose
card answers it. The arrangement belongs to the local list above them, and
giving the server group the answers would mean moving it out of that list for
one group.

Text, folder and checkout threads keep the shared sidebar current with projection-only
navigation reads ([routes](host-reads-and-commands.md#sidebar-navigation-reads)).
Folder bootstrap still validates Project roots, while
the folder navigation read uses only active folder Project and thread projections plus
in-process runtime state. Checkout bootstrap still observes waiting checkouts on the filesystem so a restart can
recover them, and so does the phone's thread list. Reading one thread does not. A window's bootstrap can be older
than its access to the Project, so the window asks for one more when a thread opens on a checkout that still waits.
A thread opened right after a start asks for its files, their changes and its history before that answer, so the
host looks at the checkout then, once for all of them, rather than refuse the first read.
A Project's own folder that could not be read is looked at again when the thread list or such a read asks for it, at
most once every 45 seconds, and one look answers for every thread on it. Between two reads of one checkout the window
keeps the later observation. No other checkout is re-probed, and the sidebar timer never walks the checkout tree.
Hidden windows pause refreshes so background ticks do not contend with the next interaction.

### Reply detail in the thread in front

The `reply-detail-cycle` keybinding (Mod+Alt+R by default) and the palette's
Reply detail commands act on the thread in the active pane, setting that
thread's own level, and only while that thread is on screen: a page or Settings
covering the workspace leaves no thread in front. The palette also sets the
default. The levels, the thread menu, and where the levels are kept are owned by
[Thread view: Transcript](thread-view.md#transcript).

### Jump to the next waiting thread

The `next-waiting-thread` keybinding (Mod+Shift+J by default) and the palette
command **Jump to the next thread that needs you** open the next thread waiting
on the person. The renderer reads the attention signals the sidebar and Inbox
already render and adds no host read. Each thread counts once, at its strongest
reason, in this order: approval, question, failed turn, finished turn not yet
looked at. Within each reason, the oldest outstanding request comes first
across local and paired computers. Use the earliest due request for that reason,
falling back to the navigation row's last activity when the request has no time.
Undated threads come last. Ties preserve list order, local before paired.
The jump goes to the entry
after the open thread and wraps from the last to the first; when the open thread
is not waiting it goes to the first, and when nothing waits it does nothing and
the command is absent from the palette. A failed turn is in the order after
the threads that ask a question (maintainer decision, 2026-12-13): a thread
whose row reads Failed ([Sidebar thread status](#sidebar-thread-status)) is
visited from the host's report that its latest turn failed, until a later turn
replaces it or the thread rests, and a status is never inferred from silence.
A usage-limited turn is a wait for a reset and is not in the order.
A due follow-up is a reminder, not a waiting thread, and is left out.
A checkout follow-up that only offers Auto-fix is also left out.
Each computer's checkout thread counts separately and opens on
that computer. The jump skips read-only and deferred requests and follows
the current selection when the person switches threads on a paired computer.
A pending local approval or question supplies its own jump target even if
the thread list still reports an executing turn. It does not create a second
notification. When only a paired computer's request read fails, a live wait
confirmed by navigation opens the thread without exposing a cached approval.
An explicit approval keeps its priority. An unspecified wait ranks alongside
questions. See [Inbox](decision-inbox.md#finding-a-decision).
The jump is the list's counterpart, so no second priority group is added to the
Projects tree.

**Send and go to the next thread that needs you** in a thread's composer
(`composer-send-and-next`, `Mod+Alt+Enter`) uses this same order. It sends
through the composer's normal send and, once the host accepts the message,
opens the next entry after the open thread. A send the host refuses keeps the
person in the thread with the draft and the host's sentence shown, and with
nothing else waiting the send happens and the thread stays open. Next and
previous thread, and the numbered jumps, are separate: they follow the sidebar's
drawn rows and open each with its own binding, so a text row in the shared
list opens as a text thread
([Reserved keybindings](workspace-presentation.md#reserved-keybindings)).

### Project conversations

The pane's header names the checkout or folder Project and offers Conversation and
Overview. The conversation, on checkout and on folder Projects alike, stays outside ordinary
thread counts and lists: the command palette, thread search by title, the
Project page's Threads, finished threads, the thread lists in Settings, status
counts, and the Board. In the desktop sidebar it has explicit, filterable
navigation entries governed by **Project conversations** (shown by default):

- In **Projects**, every eligible expanded active checkout or folder Project shows one
  **Project conversation** row. A Project with zero threads shows it too.
  Clicking it opens the permanent Project conversation explicitly, even when
  folder ordinarily opens Overview. Rendering the sidebar never creates, mutates,
  or runs a thread, and an untouched shortcut row never takes ownership of
  workers or inflates ordinary thread counts.
- In **Activity**, each _used_ permanent Project conversation appears once by
  activity (named as the Project conversation of its Project), and never
  populates Activity for untouched Projects. It can be pinned and unpinned in
  Activity independently of the icon rail, and opening it returns to the same
  conversation.

Search in transcripts still finds what was said in it, and a sandbox restriction
on it is named "Project conversation" in Settings. Opening Conversation gets or
creates the Project’s permanent coordinator on demand (checkout Projects default to
Conversation; folder Projects default to Overview until switched). Its pane header
keeps **Workers** beside **Coordinator** (on a checkout Project **Limits and Done when…** and
read-only **Model routing…**). In a narrow pane the Project's name stays
readable. On a checkout Project it shows worker activity, pending decisions, the Project's
reports, and a folded **Project brief**. It offers no **New coordinator**,
because this conversation is the Project's one dedicated coordinator (maintainer
decision, 2026-12-27). The brief's closed line says how workers start and
whether they are reviewed on their own; opening it loads the model roles in use
by name, the Project's and the orchestration instructions, and the Project's
memory, with **Edit in Settings** after them; with none of the last three it
says there is no memory or instructions yet. An empty conversation says what the
Project coordinator is for.

A report says which worker it is from, with **Open beside**, and its
coordinator; the outcome in the shared run words, with Needs you while the
worker waits, Settled once it is and Review requested once one was asked for
here, the files and lines it changed and any linked pull request chip; what the
worker said; and **Follow up**, **Request review** and **Settle** where each
applies. A review is asked for in a turn that names the worker by its title. A
follow-up is written in place and keeps its words when it is refused, and a
refused action says so under its own report. Focus stays with the report: in the
follow-up field when it opens, on Follow up when it closes or is sent, and on
the report when the pressed action goes away. Two or more reports can be
filtered by what needs the person and by coordinator. The first also lists a
worker that waits before its first report, so it never contradicts the count
above it, and a filter that matches none offers **Show all**.

From a coordinator's **Workers** panel, **Preview branches** opens the
[branch preview](#boards-and-integrations) on its workers' branches, each with
the worker's state. Finished, Idle and In review workers start selected; one
that needs a person, is still working or is settled cannot be selected, and a
selection that comes to hold one says who it is. Only workers of the
coordinator's home Project can be combined, since branches of two Projects never
merge. A worker of another Project names that Project in the panel and opens from
there, which is where a person answers it when this window cannot. Once the order is checked, **Send integration plan to coordinator** is the dialog's
step, and it starts an ordinary turn that the coordinator's own approvals
govern. A report from another active
coordinator links there, one from this conversation says so, and a former or
unavailable owner has no action. Opening a report never transfers ownership.
Opening a worker lets the
person inspect and steer it. **Open beside** focuses a visible worker or opens a
second pane, preserving the Project draft. A narrow window opens the worker in
place and offers a return to the Project conversation. Read state and pending
decisions are independent. **Load earlier reports** adds the next older page.
With Show workers off for the sidebar, working and needs-you counts for the
Project conversation's hidden workers appear on its visible Project conversation
row, or on the Project row when the conversation row is hidden or collapsed
(rolled up with the Project's threads without duplicating totals). The Status
row setting controls those marks.
If a default open fails, ordinary opens show Overview for the rest of the window
session. Conversation and the pinned shortcut retry, and a successful retry
restores ordinary opens. [Coordinator threads](coordinator-threads.md) owns
identity, worker dispatch and reporting.

### Coordinators

[Coordinator threads](coordinator-threads.md) own the role; this section owns
where a coordinator and its workers appear.

- **Where workers live.** A coordinator is the one thread a person talks to;
  its workers belong to it and are not part of the thread list (maintainer
  decision, 2026-11-15). By default a worker is not listed in the sidebar or on
  the board. It is reached from the coordinator: the Workers panel, the workers
  pill above its composer, the worker cards in its transcript, and Needs you.
  **Show workers** (below) lists them
  outside the coordinator again. Hiding changes only where a worker is listed,
  never what it may do or who sees its requests.
- **Sidebar.** Inside each expanded active checkout or folder Project, the **Project
  conversation** comes first (when **Project conversations** is shown), then
  named single-Project coordinators, then ordinary threads in their existing
  order and checkout groups. **No Project** remains for standalone threads.
  Named coordinators whose recorded scope spans more than one Project appear
  once in a collapsible **Across Projects** section, which is hidden while
  empty; a coordinator with several folders inside one Project stays in that
  Project, and scope changes preserve selection, drafts, and navigation history.
  Project conversations, named coordinators, workers and regular threads can be
  told apart, also by a screen reader. Visible named coordinators and visible
  permanent Project conversations also carry a concise, timestamped progress
  line derived strictly from existing turns and host facts (what changed, what
  is happening next, or what is blocked), with no model work on sidebar open,
  scroll, or refresh. When a Project's permanent conversation is collapsed or
  not listed separately, its Project row shows the permitted progress line
  alongside hidden worker counts without repeating them on two rows; ordinary
  threads keep their existing presentation. Live counts, failures, outstanding
  requests, checks, and completion remain under host control so newer
  contradicting events retire stale summaries, and display masking/viewer access
  rules apply across desktop, Navigator, and mobile. With Show workers off for
  the sidebar (the default) each owner row is alone: its workers are listed
  neither under it nor among the Project's other threads, and the owner row
  reports how many of them are working and how many need input, through the
  [sidebar status policy](#sidebar-thread-status), so a hidden worker never
  hides a request. It says them in the groups' own words. When collapsed, the
  Project row rolls up those counts without duplicating workers or totals. With
  worker listing on (decided by each worker's destination Project through
  Settings › Orchestration › Coordinators › Show workers and any per-Project
  override, consistently across folder and checkout threads), the owner row has a fold button
  (`aria-expanded`) that shows or hides its workers beneath it, naming a
  worker's destination Project when it runs in another Project; folded, the
  owner reports the same counts. Permanent Project conversations and Across
  Projects coordinators are owner rows too. An owner's workers are listed only
  under it, never again among the Project's other threads; finished workers
  follow the ordinary completion and settle rules. The window remembers each
  coordinator's fold state as session storage. A worker whose coordinator is not
  listed (stopped coordinating, archived, settled, or hidden by sidebar filters
  while worker listing is on) stays listed once with its owner context under its
  destination Project in Projects or in Activity, and an unlisted worker with a
  pending decision stays reachable once under **Needs you** (or under its
  destination Project when its owner is hidden) without opting the person into
  routine worker rows. The Project's designated board survey coordinator is
  listed among its coordinators.
- **Sidebar visibility filters.** The sidebar filter menu offers **Project
  conversations** and **Named coordinators** (independent, both shown by default
  and persisted across reloads and view changes), **Only coordinators**, a
  **Show workers in sidebar** shortcut reflecting Settings › Orchestration ›
  Coordinators › Show workers without touching the board choice, and **Reset
  filters**. Enabling Only coordinators when both parent toggles are off
  restores both so filters do not silently conflict. Hiding either parent
  applies consistently across Projects, Activity, and Groups, removes empty
  coordinator sections, never opts the person into unlisted worker rows, never
  deletes, unpins, settles, or stops work, and keeps Pin to rail, active panes,
  open drafts, search, Needs you, and Inbox independent. An empty filtered list
  explains that nothing was deleted and offers **Clear filters**.
- **List.** Activity remains the default arrangement when no saved choice
  exists. Named coordinators stay among the pinned threads while coordinating (once per
  assignment, alongside manual pins). Used permanent Project conversations
  appear by activity when **Project conversations** is enabled, and can be
  pinned or unpinned in Activity independently of the icon rail. **Needs you**
  gives one actionable route per pending decision. That includes workers hidden
  by listing preferences, with their destination Project and owner named when
  permitted. A pinned parent shows count summaries without duplicating the
  action; opening reaches the original worker or decision, honors existing
  approval rules, and clears only when resolved. Routine workers stay out unless
  Show workers lists them for their destination Project, in which case each
  appears by its own state with its coordinator named on the row. A thread a
  person put under a coordinator is still their own: it keeps its place and its
  row whatever Show workers says, and names the coordinator. Only coordinators
  lists it with them.
- **Board.** A coordinator is never a board card: the host's board read leaves
  it out, the board survey coordinator included. With Show workers off for the
  board (the default) a Project's workers are not cards either, and the filter
  has no Coordinator choice for it. With it on, each worker's card names its
  coordinator (the id comes from the host), and the **Coordinator** choice asks
  the host for one coordinator's workers and the threads a person put under it.
  Such a thread's card is on the board whatever Show workers says, names the
  coordinator and is not marked as a worker. A person's pick of a coordinator
  that stops being offered stops filtering.
- **New coordinator.** There is one way to start a thread, **New thread**, and
  **Coordinator** is an option on the page it opens
  ([Start screen: The Coordinator option](start-screen.md#the-coordinator-option);
  maintainer decision, 2026-12-27). The palette's **New coordinator**, `Mod+Alt+C`
  and a checkout Project’s own **New coordinator** menu item open that page with the
  option on. The first two ask for the Project, where one can be added, and
  Escape cancels; the third has it. The host makes the
  thread a coordinator once its creation is confirmed, before the first
  message is sent. **Limits** beside the option opens the settings with
  their defaults filled in: **Workers start at** (this thread's level or lower, or always at
  one named level, Full access included) and a stepper per bound (check-ins an
  hour, back-and-forths, new workers an hour), each named
  with what it limits and its default
  ([Coordinator threads: Bounds](coordinator-threads.md#bounds)). The dialog
  also says which models the workers run on. Without a configured Builder,
  workers default to the coordinator’s model. With roles, it names the
  preferred Builder and any Project overrides. **Edit model routing** opens
  Settings and **Project overview → Models** reaches overrides; both keep what
  was set in the dialog. Unavailable
  routing is shown as unavailable. This is a preference. The host selects an
  available candidate for each task when the worker starts.
- **Thread menus.** A thread's row menu keeps its everyday actions on top (Open
  beside, Pin to sidebar or Unpin from sidebar, Rename; Mark as read or unread,
  Settle (Un-settle once settled, or Reopen for a historical mark), Snooze; the
  pull-request destinations) and files the rest under **More** (follow-up,
  Attach as context, Move to Project…, Copy, Share as link…, Export…, Hand off…,
  the coordinator items, and **Leave no trace in memory**). Pin to sidebar
  (Unpin from sidebar once pinned) and Archive are on a text, a folder and a checkout row alike (maintainer request, 2026-12-19). Open beside (a split pane beside
  the current one) and Pin to sidebar say where each places the thread. Settle
  files a thread under Settled. More also carries the check item **Never settle
  automatically** beside **Continue after restart**. A checkout thread's row menu
  has **Make coordinator**, a submenu with the same worker-level choice, or
  **Stop coordinating** on a coordinator (never on a worker). **Projects &
  folders…** is offered with Make coordinator, where one save records the level
  and the places, and on a coordinator. There, a save that reaches work already
  given out first lists that work by what happens to it. **Back** and Escape
  return to the choice with every tick kept, and only **Save changes** saves. A
  Project conversation and a designated planner stay with their Project and offer
  neither. An ordinary checkout thread in a Project with a coordinator has
  **Coordinate…**. Once a person has put it under one, it has **Hand back** and
  the **Wake automatically** checkbox instead, and no **Make coordinator**. With
  several rows selected, **Coordinate…** is offered when every one can be
  coordinated and **Hand back** when every one is directed. A coordinator also has
  **Coordinator limits…**, which opens the same dialog with the three bounds,
  the coordinator's host-checked **Done when** conditions (view, add, remove,
  clear), and Save, without the workers' level, since the host refuses a later
  change to it; the **Wake when a message arrives** checkbox, on a worker the
  **Wake for coordinator** checkbox, and the **Continue after restart**
  checkbox, on until a person turns it off for that thread ([Architecture:
  Persistence](../architecture.md#persistence)). A text or folder thread's row
  menu carries the same **Continue after restart** checkbox, and a folder thread's
  the **Wake when a message arrives** checkbox. The same items appear in a checkout
  thread pane's header menu (right-click the header), with Close pane, through
  the same handlers. A thread's own menu (the **…** Thread actions button in the
  pane's header) offers the row's **Pin to sidebar**, **Settle** and **Snooze…**
  in every thread, in the row's own words and through its handlers, so a thread
  just read is put away from where it was read, then **Share as link…**,
  **Export…** and **Hand off…**, with the same dialogs as the row menu's, and
  **Archive**. A thread with no row in this window (a side chat, a thread on
  another computer) offers none of the row's four. Where a thread's only actions
  are **Copy conversation** and **Save as Markdown** (a side chat, a window with
  no export), the two are offered directly and not behind a menu. The board
  survey coordinator’s role follows its designation, so its menu omits the role
  item. A proposed worker's card above the coordinator's composer says the role,
  the model and why when the roles chose its model, and offers **Use Builder
  instead** beside Review and approve and Decline when the role is not Builder.
  Settings › Orchestration › Coordinators holds **Starting workers**,
  **Automatic worker review**, **Show workers** and **Open workers per
  coordinator**, and a checkout Project's overview holds its own **Starting
  workers** choice (Use Settings, Start without asking, Propose for approval),
  **Automatic worker review** choice ([Coordinator
  threads](coordinator-threads.md#starting-workers)) and **Show workers**
  choice. The coordinator designated for board surveys always proposes. The same
  overview holds the Project's **Review flows** choice, **Use Settings** or
  **Off**, read-only on an archived Project and a stale snapshot. A refused
  choice says so on its row ([Review flows: A Project's
  choice](review-flows.md#a-projects-choice)).
- **Coordinate.** **Coordinate…** opens a review of the chosen threads
  ([Coordinator threads: Directing an existing thread](coordinator-threads.md#directing-an-existing-thread)).
  It chooses the Project's first coordinator, or the one a thread was dropped on.
  If that one is gone, the review chooses no other. A thread that stays as it is
  says why. The review says what the choice does before the person confirms.
  **Wake automatically** is off and cannot be turned on while the coordinator's
  **Wake when a message arrives** is off. **Coordinate** can be pressed once the
  host has answered and at least one thread can be coordinated. A refusal stays in
  the review with **Check again**. Both Coordinate and **Hand back** can be undone
  with **Undo**.
- **Dropping on a coordinator.** Dropping a thread's row on a named coordinator's
  row in the same Project opens that review and saves nothing. The row says so
  before the person lets go. Any other row keeps what a drop on it did, and a drop
  on a composer still attaches the thread once. A drag takes one row. The menus do
  the same for several rows, with a keyboard and by touch.
- **Show workers.** Settings › Orchestration › Coordinators › **Show workers**
  is **Nowhere else** by default: **In the sidebar** (workers listed folded
  under their coordinator), **On the board** (worker cards and the Coordinator
  filter) or **Sidebar and board**. A checkout Project's overview has **Use
  Settings**, on by default, **In the sidebar** and **On the board**; once Use
  Settings is turned off the Project's choice wins over Settings, and turning it
  on again removes the Project's entry. The same worker visibility preference
  and per-Project destination overrides apply consistently across checkout and folder threads.
  It is a view preference stored with the other Code settings
  (`coordinatorWorkerListing`, with per-Project overrides in
  `coordinatorWorkerListingByProject`). It carries no authority: it never
  changes what a worker may do or who sees its requests, and only a person, at a
  local window, changes it.
- **Workers panel.** A checkout coordinator’s pane header keeps **Workers** visible
  with its count and an accessible count of workers needing a decision. It opens
  a panel. The **Coordinator** menu offers Playbooks and Model routing and,
  where available, **Projects & folders…**, **Limits and Done when…** with the
  count of conditions and
  **Wake when a message arrives**. **Model routing…** opens a dialog with this
  coordinator's own models per role and its review flows choices ([Coordinator
  threads: A coordinator's own
  choices](coordinator-threads.md#a-coordinators-own-choices)); it loads on
  first open and returns focus to the menu's button. On a designated planner it
  only shows what is in force, and the Project conversation's pane header
  carries the menu with that one item, read-only too. Requests stay above the
  composer. The panel loads on first open. **Playbooks** opens a dialog with
  each live run of this coordinator (its steps in order with their state in
  words and, for a done step, where its result came from; a waiting ask step's
  question, choices, reason field where its author allows one, and when it is
  recorded unanswered, with **Withdraw**; **Stop run…**) and the Project's saved
  playbooks with **Delete…**. Both ask in the shared confirm: stopping starts no
  later step and helpers already started keep running, and deleting takes the
  saved playbook from the Project. Before the run controls, **Review** links
  take focus directly to each outstanding question without answering it or
  changing step order. The dialog, its client and its schemas load on first
  press ([Coordinator threads: Playbooks](coordinator-threads.md#playbooks)). If
  the panel or the dialog cannot load, its slot says so in one line with
  **Retry**, and the rest of the pane keeps working. The panel groups workers as
  **Needs you**, **Failed** (its latest turn failed, looked at or not),
  **Working**, **Finished** (its turn ended and nobody has looked at it),
  **Idle** (nothing runs and nothing is new, or its latest turn met a usage
  limit), **In review** (a pull request of its own is still open) and
  **Settled** (folded). A closed or merged pull request alone does not put a
  worker in Settled, and stays visible on the row. A group opens with the heading
  bar a tool's parts have, its count after its name. A group with no worker is not
  drawn. Each row has the title, the model (with the same fallback or chosen
  note as the Agents dock's worker row), the [review
  flow](coordinator-threads.md#a-workers-review-flow) it was started with when
  it has one, the pull request link when there is one, and when it last changed;
  a row opens the worker. The flow is where a person sees which flow a proposed
  worker carried, since the proposal's card does not show it. A working worker
  whose agent keeps a task list also says how far it is: how many tasks are done
  and the step in hand. Both come from the running turn, as the sidebar's live
  step does. A worker without a list shows its state alone, because the steps it
  has run do not say how many are left. Progress is for the person: no roster,
  wake or tool gives it to the coordinator's agent, so it costs no tokens and
  invites no check-in (maintainer decision, 2026-12-28). A worker waiting on a
  person is always under Needs you, whatever else is true of it. The panel reads
  the same window thread list the Agents dock's Workers section reads, so a
  worker this window cannot see is never listed, and it is offered only for a
  thread on this window's host. A thread a person put under the coordinator is
  listed with the workers and has **Hand back**. What the row says shows whole or
  not at all, and that the person added it gives way first.
  Preview branches and the Auto-fix offers leave it out, because the coordinator
  did not start it.
- **Worker cards.** In the coordinator's transcript, each worker it started has
  a card with its title, its model with that note and its live state, at the end
  of the turn that was running when the host created the worker, from host
  facts, never agent text. Clicking a card opens the worker. After "Working" a
  card counts the finished tasks of a worker that keeps a list and leaves out
  the step, which changes many times a minute. Two or more workers of one turn
  are one line in the cards' place, which says how many there are and where they
  stand, in the panel's words and order. The line opens in place to a card each.
  It stays as the person left it while the workers change, the turn goes on, or
  the transcript scrolls away and back. It stands open while Find searches the
  thread, since Find reads what is drawn. A Project's page lists its workers
  outside a transcript, so each keeps its card there. A worker the transcript
  cannot place (created before the first turn, or turns not loaded yet) stands
  at the end of the transcript, and several there are one line too. A worker
  started from an approved proposal is placed by when the host created it, which
  is the approval. Checkout and folder coordinators both place their workers so.
- **Workers pill.** A pill in the row of [what the thread has in
  hand](../../DESIGN.md#the-composers-pill) counts a coordinator's workers that
  work or wait for the person, and how many wait. Workers run on while their
  coordinator rests, so it stands whether or not a turn runs there, and goes
  when none works or waits. It opens the list over itself, those that wait
  first, each with its mark, title, model, and its progress or state. A row
  opens the worker. **Open in side panel** opens the Workers panel, and is left
  out while that panel is open. A pill that goes closes its list, so one that
  comes back stands closed. Nothing is answered from the pill: a worker's
  request stays a card above the composer. Checkout and folder coordinators both have
  it. Like the panel and the cards, it stands only in a window on the computer
  that runs the coordinator. The line of [a
  wake](thread-view.md#messages-from-another-thread-or-agent) names its worker
  in a paired browser and on the phone too.
- **Auto-fix offers.** A checkout coordinator's transcript ends with the Auto-fix
  offers its workers still have open, under **Workers' pull requests**, so the
  person need not open each worker to answer them
  ([Pull requests: The same offer at the coordinator](pull-requests.md#local-actions)).
- **Opening a worker.** A worker opened from the panel, the pill, a card, or
  Needs you names its coordinator in its header and offers **Back to
  coordinator**. Being open does not list it in the sidebar. A thread a person
  put there says that the coordinator directs it, and is not marked as a worker.
  The phone says the same.
- **Marks.** Wherever a worker shows outside its coordinator (a sidebar row, a
  board card, a search result, a Needs you or Inbox row) it is marked as a
  worker, and the mark's name says whose worker it is.
- **Agents dock.** A coordinator's Agents dock has a **Workers** section with
  one row per worker in the window's thread list: the title, the thread's state
  in the Workers panel's words, and how many subagents it handed off and how
  many of them are working. A worker whose model the roles chose also shows the
  model's name and, when it is not the role's main model, "fallback: <the host's
  reason>", or "chosen: <the coordinator's why>" for an override, or "chosen by
  you" after a person changed it ([Coordinator threads: Choosing the worker's
  model](coordinator-threads.md#choosing-the-workers-model)). A running worker
  the host moved on to its role's next model shows "fallback: <old model>
  (<account>) at usage limit; continued on <new model> (<account>)", or
  "unavailable" for an outage ([Coordinator threads: Running
  workers](coordinator-threads.md#running-workers)). A row opens the worker. In
  Graph, each worker's subagents are drawn with it, and a card there opens the
  worker, since its subagents' pages and controls are the worker's. The List and
  Graph switch is offered when the coordinator or any worker has subagents. When
  the coordinator has more workers than the host reads, the section says
  subagents are shown for the most recently changed workers only, since an older
  worker's row cannot otherwise tell "not read" from "handed off nothing". When
  the host refuses the read, the rows stay and the section says the workers'
  subagents cannot be read here ([Coordinator threads: Seeing workers'
  subagents](coordinator-threads.md#seeing-workers-subagents)).
- **Requests.** A coordinator's workers' pending approvals and questions are one
  card in the stack of cards that ask above its composer, naming the worker with
  an Open worker action. The card reads the window's pending-requests read
  filtered to the coordinator's workers in the window's thread list, one request
  at a time with a choice between them; a finished turn's decision is not listed
  there. The same requests also show as rows at the end of the coordinator's
  transcript, one per request, answered in place ([Coordinator threads:
  Questions and approvals](coordinator-threads.md#questions-and-approvals)).
- **Proposals.** A coordinator's pending proposals show as cards above its
  composer (title, intent, **Review and approve**, **Decline**), beside the
  routine and memory proposal prompts, sharing the Project planner's
  read, review dialog, and one-decision-at-a-time guard. The review starts on
  the requested provider, model, and level and offers no mode above that level.
  A paired browser's checkout workspace and the phone's checkout thread screen show the
  same cards and decide them as a window does (maintainer decision, 2026-11-12).
  A device that does not act as the host's person reads them only, with "Approve
  at a window on this computer".
- **Needs you.** A worker's row in Needs you and the Inbox is marked as a
  worker's and names its coordinator, from the window's thread list. Requests
  are never hidden by Show workers.
- **Search.** Search lists workers, marked as workers, whatever Show workers
  says. A thread a person put under a coordinator names it on its result and is
  found by the coordinator's name.

### Sidebar thread status

The sidebar speaks about what a thread is doing now with one vocabulary, in
descending strength: `working` (Working), `attention` (Needs you), `limited`
(Limited), `failed` (Failed), `woke` (Snooze ended), `unread` (Finished), and
`waiting` (Waiting). The words and marks come from the [state
table](../../DESIGN.md#colour-roles-and-surfaces). The time is the age since the
turn started, since a waiting thread last moved, or until a limit resets, and
for Finished and Failed the plain age, as it is with no state. A pin, a rename
and a snooze move none of these ages ([Thread visibility and
completion](#thread-visibility-and-completion)). The longer words stay in the
tooltip and the row's accessible name, which says, for a wait on the person,
Needs you: permission or Needs you: input. A turn that ended unread is Finished
wherever it is said: on its row, in the row's tooltip and accessible name, in
its hover card and on its Project's page, and in the status heading and the
filter that keep such threads. Under the **Finished** heading a row's accessible
name still says Finished. The stored ids (`ready-for-review` for the heading's
fold, `unread` in a saved filter) keep their names.

<a id="what-finished-means"></a>**What Finished means** depends on the question
the list answers, and each list says which it is (maintainer decision,
2026-12-23):

- **What is new to me.** In the sidebar, on [Home](start-screen.md#home) and in
  the [desktop menu bar](#desktop-menu-bar), a turn that ended
  and that the person has not opened since. Home and the menu bar head it
  **Finished since you looked**. Opening the thread takes it off all three. Home
  reads the sidebar's own rule over the same rows (`isFinishedThread`), so a
  thread is in the one list exactly when it is in the other, a text thread and a
  thread with No Project included, whichever thread is in front. Where the
  sidebar keeps a finished thread among the pinned ones, its row says Finished there
  and Home lists it. Settled, snoozed and archived threads are in neither.
- **What is not settled.** On the [Board](workspace-presentation.md#board) and
  in the [Inbox](#inbox-finished), a folder or checkout thread whose latest turn came to
  an end and that is not settled, opened or not. Their heading says so: "Not
  settled yet".

A thread can be in the second and not the first, so the two counts differ, and
Home's heading opens the Inbox, which lists every one.

<a id="settling-a-finished-thread"></a>**A finished thread is settled where it
is listed** (maintainer decision, 2026-12-24). Its Board card, its Inbox row and
its [Active work](#active-work) row carry **Settle** wherever the sidebar offers
it for that thread, while the pointer or the focus is on the row: the same
command, refusal and Undo, and never on a thread that has since started or asks
something, a coordinator's worker, or one on a paired computer. Once the host
accepts, the row leaves the list and its count, and the focus goes to the next
row, or to the heading when none is left.

Waiting (maintainer request, 2026-11-25; extended across folder and checkout threads,
2026-11-26) is a folder or checkout thread between turns that still waits on any item
shown in its unified waiting row: live background tasks, a checkout thread's pull request
(its agent's watch, or babysitting or Auto-fix it repairs), a pending or missed
wake-up, or a working subagent (managed run, an agent started from a side task
among them, provider-started child observed since host start, or a thread a side
task started before side tasks ran as agents). The host projects the earliest
start of those waits as the thread's `waitingSince`, never while a turn runs or
waits on the person, and never for a settled or archived thread, and the row
says Waiting and for how long. It ranks last because a watch or wake-up stays on
after it wakes the thread: ranked higher, every turn it started would hide
behind "Waiting" and drop out of a view saved for Finished, so the row says
Finished until the person reads it. A worker that asked its coordinator and has
no answer yet waits too, and is an exception: its turn ended without its work
being done, so it reads Waiting and never Finished ([Worker
escalation](coordinator-threads.md#worker-escalation)). A thread whose own agent
still works, or will start by itself (one that waits for a free place under the
subagent limit, for example), is the other one, for the same reason: the host
says so beside `waitingSince`, and the sidebar, the Board, Home, Agents, Active
work, the Inbox and the phone all read Waiting until the last agent is back. A
watch or a wake-up does not hold a thread back in this way. `@octant/contracts`
(`SidebarThreadStatus`) declares the legal set because a saved Project View
persists it; `@octant/domain` (`sidebarThreadStatusPolicy`) owns the order,
labels, roll-up, and comparison, and its label record is typed over the
contract's union so a word cannot be added without a rank. A thread row, a
Project heading, a filter, and a sort all resolve through that policy, so they
cannot rank the same facts differently.

- A failure or a usage limit can be unread. The row's accessible name says
  **Unread** in that case. The row, its hover card, the Finished group and
  filter, and notifications all exclude the stop from **Finished**. A reset
  clears the limit countdown. Only a later turn can supply a finished reply.
- **Limited** says a provider usage limit holds the thread's latest turn
  (maintainer decision, 2026-11-26). The row says the time until the reset while
  the provider named a reset still ahead, and the word alone when it named none
  or the stop is a billing one, which no clock clears. It ranks below Needs you,
  because a question or an approval is more urgent, and above Snooze ended and
  Finished. The thread stays in the active list; the list's status headings give
  it no heading of its own. The host decides which stop is current by the same
  rule as [the strip above the composer](thread-view.md#usage-limit-strip) (the
  latest turn still waits on the limit, and a stop released by a move counts
  only while its resume is still scheduled) and sends it on the thread's
  navigation row; the renderer reads nothing from text or timing beyond dropping
  the word once the named reset has passed on its clock, on the row's minute
  tick. A snoozed or settled thread says where it rests instead. A folder turn
  stopped on a limit, a stop a move released included, is therefore not reported
  as waiting on the person unless a request or a child the person must start
  also waits (one that starts by itself waits for nobody: it keeps the thread at
  work, and wherever it is listed or counted it says that it waits), so it raises no
  Needs you row, Inbox entry or early wake, as in text and checkout threads. The receipt of
  a side task that started a thread still reads such a child as needing the
  person.
- **Failed** says the host reported that the thread's latest turn failed and no
  retry or later turn has replaced it (maintainer decision, 2026-12-13: rows
  read Failed until a later turn replaces it, not only while unread). It ranks
  after Limited, which already takes precedence over a failure in the stop
  notice, and above Snooze ended and Finished. A running turn reads Working and
  a question reads Needs you, so a failure behind them shows again when they
  end. A snoozed or settled thread says where it rests instead, as Limited does.
  The renderer reads only the host's `latestTurnFailed` and never infers a
  failure from text. A server-evaluated folder rule does not offer Failed,
  because the host's rule facts do not carry it.
- Nothing to report is the absence of a status (`undefined`), not a word: no
  "Idle" mark, filter value, or sort rank exists. The list's
  **Earlier** heading only gathers the threads no heading above it holds; it is
  not one of the words. The headings above it are the state words themselves.
- Only facts the sidebar already carries are statuses. A blocked check is not
  inferred from silence; adding a status is a wire change that requires the
  sidebar to carry the fact first. This vocabulary answers what is
  happening now and is narrower than the Board's lanes.
- A folded Project reports every status its threads have reached, what needs the
  person first, each thread counted once at its own strongest status. The report
  appears only while the threads are hidden, and obeys the Status row property.
- A saved view's status filter keeps a thread whose strongest status is
  selected, from the same words, Limited and Failed included. An empty or absent list means every status; a saved word this build
  does not know is dropped rather than refusing the view, and dropping every
  word means no constraint.
- Ordering by status puts the Project with the strongest status first, then
  more threads at that status, then recency, then name. Quiet Projects follow
  every reporting Project in that same recency-then-name order.

The [desktop sidebar](workspace-presentation.md#sidebar) has one set of
saved views across all threads. The list's menu, **List options**, controls
status filtering and ordering. Until the person saves a view in the
unified list, the sidebar reads the older folder and checkout views together
without rewriting either set.

### Archived threads in the sidebar

**Show archived threads** in the sidebar's menu, off until the person ticks it
and kept on this device, adds an **Archived** group after Settled in every view
(maintainer decision, 2026-12-27). The thread lists carry no archived threads,
so the group reads the newest of each kind from the host's archive pages, as the
Archive page does, and only while it is shown. It reads again when a thread
joins or leaves the sidebar, so one just archived appears and one just restored
goes. A row opens its thread or offers **Restore**, with Undo, and nothing else:
it is not dragged and takes no part in a selection. **Show more** and **Open
Archive** lead to the rest. The heading counts them once every page is read;
while the host says older ones remain it shows no number, since it does not say
how many.

### Thread groups

A **thread group** is the person's own set of open threads, of any kind and from
any Project. The person's groups lead Activity's list, and **Groups** is the sidebar's third
view, beside Activity and Projects. Choosing Groups, **New group…** in the list's menu, or
dropping one thread on another turns **Settings › Sidebar › Thread groups** on
(`threadFoldersEnabled`, stored off), so none of them needs a visit to Settings.
While it is off the host runs no group rules, registers no group agent tools and
serves no sidebar group reads. Groups, what is in them, rules and the two
choices under the switch stay on disk. A host too old to keep groups is offered
no Groups view and no new group.

- **Dragging makes a group.** Dropping a thread on another in no group puts
  both in a new group and asks for its name. Dropping one on a group files it
  there, and among the threads in no group takes it out. Either also wakes or un-settles
  a thread that was put away, so it lands where it was dropped. In the Groups view it
  unpins a pinned one too; in Activity, where a pinned thread stands in its group, the
  pin stays. The
  row's menu does the same with **Move to group…**, and with several rows
  selected files them all. **New group…** in the list's menu makes an empty one. Every
  drop has that menu as its keyboard path.
- **One group for every kind.** The host keeps one list for text and folder threads and one
  for checkout threads, and a thread is in at most one group. The sidebar shows two groups of
  one name as one and changes both lists together, in one order; a group that
  only one list has gets its counterpart when a thread of the other kind is filed
  there, with the same name, icon and colour. A new or renamed group whose name is
  in use takes the next number, so two groups never become one by accident.
- **Persistence.** Groups, memberships and rules live locally in the host's event
  journal and its rebuildable SQLite projection beside shell settings, with no
  cloud sync or telemetry. Stored and wire names keep the word they were made
  with (`threadFolders`, `/api/thread-folders`).
- **Who filed it.** Every membership records whether it was filed by hand
  (`manual`), by a group's rule (`rule`) or by an approved agent proposal
  (`proposal`). Rules reuse the Project View criteria (Projects, environments,
  sidebar statuses and activity window) with an optional branch prefix and title
  text, show what they match before they are saved, never move a pinned thread out
  of Pinned and never overwrite what was filed by hand. New threads are sorted by
  rule only while **Sort new threads into groups** is on (off by default).
- **Nothing is lost.** Moving a thread into or out of a group never changes its
  status, Project, branch or worktree. Deleting a group returns its threads to
  those in no group and deletes none.
- **On the phone.** The person's own paired phone offers the same Groups view and
  turns the setting on for the computers it is chosen for. It reads the groups,
  files threads and changes groups on the computers that keep them. The host
  journals each change as that device's and answers no other paired device: group
  names and what is in them are the person's own. A group's rule is set at the
  computer, which refuses one from any device. Agent proposals and their undo stay
  there too. The phone lists every thread from every computer, so it shows groups
  of one name on several computers as one. Filing a thread where its computer's
  list has no such group makes one with the same name, icon and colour
  ([Mobile maturity](mobile-maturity.md)).
- **An agent may only suggest.** While **Let agents suggest groups** is on (the
  default once groups are) agents have read-only `organize_threads` and
  proposal-only `file_threads`. A proposal changes no group until the person
  approves it, with or without edits, and approval keeps a snapshot so one Undo
  takes it back.

## Thread visibility and completion

A thread has two resting states beside archive, both fields
on the thread aggregate rather than lifecycle values: **completed**, which every
client and the user guide call **Settled** (`completedAt`, set by a person, an
explicit agent action, or the inactivity and pull request rules, and refused by
each binding's service while a turn runs or the thread waits on the person) and
**snoozed** (`snooze.until`, an overlay that hides the row until the wake time
and wakes it early when the agent needs the person or a turn that was running at
snooze time ends). The sidebar files both on shelves and derives snooze
visibility from the clock. A timed snooze needs no host timer. For [Until checks
finish](pull-requests.md#git-and-pull-requests), the host ends an indefinite
checkout snooze by setting its wake time to the time of the confirmed outcome. The
folder and checkout boards leave out completed threads until they are reopened. A
person sending a thread a turn reopens or wakes it on the server. A running
thread may be snoozed; one waiting on the person may not, and the wake time must
be ahead. Settling drops the pin and any snooze.

**Pinned to the sidebar** is a third field on every thread's aggregate
(`pinned`; absent and `false` mean the same, and unpinning drops the field), set
and cleared by the mode's own pin command ([host
commands](host-reads-and-commands.md#thread-pin-and-archive-commands)). A pinned
thread leads the threads in no group, with a pin on its row and the
status headings on or off, and keeps its place there while it runs instead of
moving to Working. In a group it keeps its place in the group. A checkout Project's page marks it and offers Pin and Unpin on
its row, and a folder or memory Project's page offers Pin and Unpin on its rows
(maintainer request, 2026-12-19). A memory Project's **Show archived threads**
lists that Project's archived threads from the host's text archive read, a page
at a time ([host reads](host-reads-and-commands.md#sidebar-navigation-reads)),
because the text lists it would otherwise filter hold active threads only. Every
settle drops the pin, whoever settles: a person's Settle, Mark done when it
settles, and each of the host's own rules. The inactivity rule never settles a
pinned thread, and a thread group's rule leaves a pinned thread where it is.
Snoozing and archiving leave the pin on the record, so a thread that wakes or is
restored from the Archive is pinned as it was. The host admits a pin as it
admits that binding's Archive (the mode is on, the thread is one the window may
use, in a Project it may use, at the version the client last saw) and only then
journals the thread update; a checkout Project's conversation refuses it with its
other lifecycle commands. A person can pin or unpin a thread that runs, waits on
the person, is marked Done or sits in the Archive. [Agent
actions](thread-messaging.md#agent-to-agent-messaging-and-sibling-reads) can
change pins only on active folder and checkout threads.

For both a manual snooze and a usage-limit snooze, record the last conversation
activity as `snooze.lastActivityAt` using the same activity time as the inactivity
check. This lets the sidebar distinguish the last turn from the act of
snoozing. Leave the field absent for a thread without activity. Older snoozes
remain valid without it. The snapshot affects only the card, leaving the
thread's update time, ordering and wake rules unchanged.

**A pin, a rename and a snooze are not activity** (maintainer decision,
2026-12-20). A thread's place in a list and the age its row shows follow when
the thread last moved for real: a message, a turn, a wake, a move. A pin, a
rename or a snooze neither puts the thread at the top nor resets its age, on
every client: the desktop sidebar, the phone and the terminal client. Those
three commands still stamp the thread's `updatedAt`, because retention counts
a thread's window from it ([Thread data](thread-data.md#data-lifecycle)) and
clients read it as a change mark; leaving it unstamped would purge threads
earlier. Beside it they record `quietUpdate: { at, activityAt }` on the
thread aggregate: `at` is the update time they stamped and `activityAt` the
thread's activity time just before. A reader takes `activityAt` while `at`
still equals `updatedAt`, and `updatedAt` otherwise. Any later change stamps
a new `updatedAt` and so voids the record by itself, with no command needing
to clear it, and two such commands in a row keep the original activity time.
Every read that lists a thread carries the record with it
([host commands](host-reads-and-commands.md#thread-pin-and-archive-commands)),
and a host that predates it sends none, so its rows count from `updatedAt`.

**An Undo of a Settle is not activity either** (maintainer decision,
2026-12-21). Settle then Undo leaves the thread where it was before the
Settle: the same place in every list and the same age on its row, on every
client. An Undo only takes back a click, so the thread should not look as if
it moved. The Settle itself still counts, so its row under Settled reads
"now", and so do a deliberate Un-settle (the row's, the Settled shelf's or the
thread's own), a wake and a message that brings the thread back: each is the
person returning to it. The host knows an Undo because the reopen says so
(`undoesSettle`), never from timing, and decides from its own record. A Settle
records `settledFrom: { at, activityAt }` beside the `updatedAt` it stamps,
in the shape of a quiet update, and a marked reopen writes that `activityAt`
back as its `quietUpdate`, only while the thread is still settled at `at`. A
message or a turn changes that record (it brings the thread back, or, for a
usage-limit resume, stamps it), as does every other command, so either makes
the Undo activity; what the host only records beside a past turn (a terminal
closing, usage arriving) does not. Otherwise, or without the mark, the reopen
is activity. One gap is accepted: in checkout and folder threads a usage-limit resume
dispatches its turn and stamps the thread just after, so an Undo that lands
in between puts the old age back. It is accepted because it is milliseconds
wide, needs a resume firing within the Undo's five seconds, and lasts only
until the resume's own stamp a moment later, which voids the restored time;
a text thread stamps in the same write. The Undo still stamps `updatedAt` and restarts the
inactivity window, as every reopen does. A client marks its Undo only when the
thread it holds carries `settledFrom`, since a host that predates the mark
writes none and would refuse a field it does not know; there the Undo sends the
plain reopen and brings the thread back as activity. A refused Undo is never
sent again unmarked, so a stale or lost answer cannot turn it into activity.

**A checkout thread's age follows its turns** (maintainer decision, 2026-12-21). A
checkout turn is journaled as operation events beside its thread, so the thread's
`updatedAt` stands still however many turns run. The same journal also holds
everything a window makes the host record without a turn (a Git, review or pull
request read each time the thread is open, a terminal's output). The host
therefore keeps each checkout thread's **last turn** on its own: the time of the
newest operation event that is the conversation moving. That is a turn starting,
what the agent writes, runs and plans in it, a child agent's activity, an
approval asked, reviewed or answered, a question asked or answered, a Stop, and
the turn's own result. It is not a tool's result beside the thread (the reads a
window repeats, a commit, a test run), a terminal's output or state, usage or a
limit arriving, a session being readied or adopted, what the host records about
a turn's changed files, a loop or stall notice, a question the host closes
unanswered when its turn ends, or what the host writes when it starts again: the
operation state of a turn the restart cut off and the result of a turn it never
sent (`codeOperationEventIsTurnActivity`, a domain rule with no default, so a
new event kind must be placed).

A checkout thread's activity time is the later of its record's activity time and
its last turn (`threadActivityTime`), on every client: the desktop sidebar
and the surfaces that read it, the phone and the terminal client. The Board's
last activity, a snooze's `lastActivityAt` and the inactivity sweep read the
last turn as well. So opening a checkout thread, or a window that keeps it open,
no longer makes its card look recent, no longer restarts the **Settle after no
activity** window and no longer changes what a snoozed row says; a thread
whose only use was its Git pane or terminal counts from its record. Unread
marks still follow the thread's latest journaled position, as
[Thread data](thread-data.md) describes, and worktree cleanup still counts
every journaled event, which can only keep a checkout longer. The projection
keeps the time of the turn event latest in the journal (`last_turn_at`, beside
the position), and a rebuild gives the same value. Threads that existed before
it are filled once, by the same rule, by the store migration that adds the
column, through the journal's thread and kind indexes rather than by replaying
the checkout projection. The reads that list
a checkout thread carry it ([host reads](host-reads-and-commands.md#sidebar-navigation-reads)),
and a host that predates it sends none, so its rows age from the record as
before.

**A folder thread's age follows its turns too** (maintainer decision, 2026-12-21).
A folder turn is journaled beside its thread as well and leaves an active thread's
`updatedAt` alone. The host keeps when a folder thread's latest turn last moved,
and the Board's card, the inactivity sweep and a snooze's `lastActivityAt` read
it. The reads that list a folder thread carry it, as `lastTurnAt` on the thread's
runtime row, and every client ages and orders a folder row by the later of its
record's activity time and that time, as it does a checkout row. A folder thread's
last turn is its latest turn's own update time. Unlike a checkout thread's, it also
moves when the host notes a loop or a stall in the turn and when it settles a
turn a restart cut off. The Board, the sweep, a snooze and the list read the
same time, so they agree.

**One age on every surface.** The sidebar row and its card, Home's Recent work
and Pinned threads, Active work, the Board's cards, the dock's running threads
and Zen read a thread's age from its activity time as the window lists it, and
word it the same way. Recent work, Active work and the Board's lanes order by
that time. A time a page's own read carries (a board card's last activity, an
Active work row's, Zen's catalogue time) stands in only for a thread the window
does not list. A folder card's own time also counts a helper agent's later update,
a goal edit and a pending request. Where the window lists the thread, the card
shows the listed time instead, so the card and the row agree.

**Choosing a snooze.** Only a thread still on the Snoozed shelf offers **Wake**.
As soon as the time passes or the thread wakes early, its menus, selection
actions and palette commands offer **Snooze** again. The host can still carry
the ended snooze until the person opens the thread. Every place that snoozes
offers the same choices, and Review's **Z** opens them too. The chooser names
the thread and focuses the first choice. Show times in local chronological
order, include the weekday when a relative choice crosses midnight, and show
just one choice per minute. The relative choice wins over **This evening**. An
open submenu, chooser or Review popover updates at each minute boundary and when
the window returns. Keep focus on the same choice or an adjacent choice if it
disappears. Count a relative snooze from the press, including the seconds. Use
the preferred clock or the locale default for menu and palette times and wake
tooltips. The custom step draws the date and time in the browser's own fields,
in the computer's order and clock, which a page cannot read. The line under them
therefore never writes the date or the time a second way: it says the weekday,
how far off the time is and the time zone.

**Indefinitely** has no timed wake and says so where the other choices show
theirs. It keeps all the early wakes above, **Wake** and Undo. The last
four-digit UTC instant, `9999-12-31T23:59:59.999Z`, keeps the required timestamp
readable for existing journals and paired clients. Check waits use the same time
with a separate record identifying the request. For an ordinary snooze, the row
shows no countdown, and its tooltip and name say that it is snoozed
indefinitely. Usage-limit resets keep their own rules.

**Custom…** opens a local date and time for the named thread or the captured
selection. Start at 09:00 tomorrow, preview the local zone and reject past or
nonexistent local times, including a skipped hour. Replace the preview with the
error for an invalid time. Refresh the preview and the earliest date at each
minute boundary and when the window returns. If the time expires, disable
**Snooze** immediately and keep the entered values so the person can adjust
them. If **Snooze** has focus when it expires, return focus to **Time**.
Otherwise leave focus where it is. The date field takes focus. **Back** returns
to the choices for the same target and focuses **Custom…**, even when opened
directly. Keep both fields until the dialog closes. Check again on submit and
send the resulting UTC instant through each thread's usual command. Back, Cancel
and Escape send nothing.

**Until checks finish.** On a supporting computer, opening the snooze choices
for one checkout thread reads its linked requests. Show one action per open request
with fresh evidence of pending checks and a known head. Identify the forge,
number, repository and any self-managed site. With unavailable or stale results
the time choices still work. A selection of threads offers time choices only.

While a request is pending, the Snoozed shelf says **Checks**. The row
names the request and explains a return after checks pass or fail, a new
commit replaces the chosen head, the request closes or its link is lost.
Opening the returned thread clears the explanation. **Wake** ends the
wait. Undoing Wake asks the computer to revalidate that same request and
commit. If it cannot do so, leave the thread awake. A change in another
window takes precedence over Undo. A check snooze does not start an agent,
retry checks, merge a request or change a watch.

**Selecting threads on the phone.** In Threads, Inbox, a counted list or
Activity, **Select** offers only what every checked row allows. The choices
are Settle or Un-settle, Snooze or Wake, Mark as read or Mark as unread, and
Archive under More. A Read only computer or a Tools off thread limits the
whole selection to the applicable read mark. Read marks use the usual
per-computer read outbox for Mark as read and stay on the phone for Mark as
unread. A heading-wide settle (**Settle all N** on Finished and Idle) skips
the rows that allow only read marks.

Both a selection and a heading-wide settle send each thread's usual command
with its own version, one after another. This adds no host command. A refusal
or an unreachable computer leaves the other threads to proceed. One notice
reports the count changed and refused, naming up to five refusals. One
**Undo** reopens only the threads successfully settled, wakes only the ones
snoozed or restores only the ones archived. Use the returned version whenever
available. After a reopen, restore a previous pin with the post-reopen
version. A refused step ends that thread's Undo and reports the reason while
the rest continue. Read marks, Wake, Un-settle and wholly refused actions
leave no Undo. The settle rules above are unchanged.

**A thread is not settled before its side tasks and child work are done**
(maintainer decision, 2026-11-25). While child work remains, the host refuses
**Settle** in every thread and names the remaining work. Automatic
settlement skips the thread. Restoring a legacy Done mark leaves the thread
open while that work continues.

Only the thread's own children count. An agent started from a side task counts
once, as a child run. The refusal names it by the offer's title. An offer
nobody started never blocks settlement. For a side task started as a separate
thread in an older build, the parent stays open while the child is working,
needs the person or still owes a report. Stopping reports does not make a
working child done. Archived, deleted and purged children no longer count.

A running child blocks settlement whether Octant or the provider manages it.
For a provider's child, use its last report since this host started. A stopped
host took its children with it. A person can settle the thread even if a
finished child's result is unread. The pull request rules wait until the
result is acknowledged.

A pending report does not block settlement when the parent cannot receive it
because a folder thread is marked Done, the mode is off, the worktree
has been cleaned up or a folder thread refuses the turn for a reason its running
turn does not explain. A report waiting only for the parent's turn to end
blocks settlement until delivery. A refused **Settle** request must be made
again. Automatic rules check eligibility on their next pass. If the person
continues a child after the parent settles, the child's report brings the
parent back.

**A side task's report keeps the parent's snooze** (maintainer decision,
2026-11-25). Reports come only from a thread a side task started before side
tasks ran as agents; an agent started from a side task delivers its result as
a managed child result, under that delivery's rules. A report's turn runs while the parent stays hidden until the same wake
time, in every thread. Besides the wakes above, the snooze ends early
when that turn fails; one that completes, or that the person stops, wakes
nothing, and a usage-limit snooze keeps its own rules. A snooze that had
already ended with the turn it was set during is dropped when the report's turn
starts, so that turn does not hide the thread again. A report the thread cannot
take yet changes neither rest, however often it is retried. A remote helper's
result keeps the snooze the same way, in folder and checkout threads, and waits while the
parent is marked Done ([Agent runs](agent-runs.md#delegation-and-managed-child-runs)).
A managed child result ends the snooze and brings a settled folder thread back,
but only when its turn is admitted. A result the thread cannot take yet leaves
it settled, however often it is retried.

One host sweep archives
completed threads of every kind once their completion is older than the
`completedThreadArchiveAfterDays` shell setting (default seven days, `null`
for never), re-deciding against each binding's authoritative record and
journaling the ordinary thread update as the `system` actor. It archives only.
After a quiet routine settlement, the sweep leaves the thread available for
the next turn of any same-thread routine, including one the person can resume.
Once all such routines are exhausted or archived, the ordinary window still
runs from the original settlement. A person's own Settle follows the ordinary
window even while a routine targets the thread.

A second host sweep settles quiet threads when the `afterInactiveDays` rule
(Settings › Threads › **Settle after no activity**; 1, 3, 7, 14 or 30 days) is set and
the master switch is on. A new store starts at 7 days
(`DEFAULT_SETTLE_AFTER_INACTIVE_DAYS`); a store saved before the rule has no
such field and stays off until the person picks a window. The host decides once,
not per pass: at start-up it journals `threadSettleRules: {}` into a store that
holds threads but never saved settings, so the first write of any kind cannot
store the new default there, and journals the default settings into a store with
no threads and no saved settings, so threads it makes before any setting is saved
do not turn the rule off at the next start; the pass reads only the stored field
(maintainer decision, 2026-12-13). Pinned threads are exempt, and running work, an open
question and a pending approval hold the thread. It runs once at start and hourly
while the host runs, so it survives a restart and needs no open window. A pass
reads activity once per binding in a single grouped query and never reads a
thread's `updatedAt`, which a sort or a rename moves. Activity is the latest
journaled event of a text thread, the last turn of a checkout thread (above; a
window reading its checkout is not one) and the latest turn of a folder thread.
A message sent from a queued follow-up counts as activity once it is sent, and a
queued follow-up not yet sent holds the thread. Also held are a thread whose
finished turn closed with an ask the person has not answered, a thread with a
pending wake-up, a thread a routine targets or waits on, a pinned thread, a Never thread, a
thread already done, snoozed or settled, and, when the keep-open rule is on, a
checkout thread with an open pull request. Reopen and Wake record `unsettledAt`,
which restarts the window, so a thread the person brought back is not settled
again at once. Each candidate is re-decided against the mode's record and
runtime before it settles, as the `system` actor with the cause `inactivity`;
that check reads the thread's own activity again, with no wait before the write,
because a pass yields between batches and a turn can run after it read the mode's
activity.
A settle starts the archive window above, and the worktree cleanup rule that
counts days since settling.

**Settle automatically** (Settings › Threads, **Settle threads
automatically**, `putAwayThreadsWhenDone`, on by default; maintainer request,
2026-11-24, made configurable by maintainer request, 2026-12-13) takes work that
is over out of the list without a click.
The switch keeps its setting id `put-away-when-done`, so a search or deep link
written against its earlier label (**Settle threads when they're done**) still
finds it. It is the master switch: with it off nothing settles on its own, the
host reads nothing for any rule below, and each rule keeps the person's choice.
With it on, the shell setting `threadSettleRules` chooses which events settle a
thread, each its own switch under the master, and a choice the person saved wins
over a rule's default. A passing report settles nothing: the thread stays for
the person to look at, even on an old installation that saved
`whenFinishedReport`. Nothing new marks a thread Done, and a person can still
undo an old Done mark.

| Rule                                         | Field                           | Default               |
| -------------------------------------------- | ------------------------------- | --------------------- |
| When its pull request merges                 | `whenPullRequestMerges`         | on                    |
| When its pull request closes without merging | `whenPullRequestClosesUnmerged` | on                    |
| Keep threads that have an open pull request  | `keepWithOpenPullRequest`       | off                   |
| Settle after no activity                     | `afterInactiveDays`             | 7 days on a new store |

A rule that is off reads nothing: with both pull-request rules off the merge
pass looks at no thread. The rules are changed on the desktop only; the phone
shows why a thread settled and sets a single thread to Never, and a replacement
of the shell settings that omits `threadSettleRules` (a stale client) keeps the
stored rules. Defaults are one constant each in
[`threadCompletionPolicy`](../../packages/domain/src/threadCompletionPolicy.ts).
**When its pull request closes without merging** settles a checkout thread whose
delivering pull request was closed unmerged, when it delivers no other open pull
request and the closed one is not already on `putAwayForPullRequests` (an entry
with `outcome` `closed`; absent means merged), so Un-settle sticks for that pull
request as it does for a merge. When a replacement pull request opens later,
there can be a gap in which the old one qualifies. **Keep threads that have
an open pull request** holds the inactivity rule while a thread owns an open
pull request, and says so: a merge of another of its pull requests still settles
it under its own rule (2026-12-28). A person may still settle it explicitly.

**Never settle automatically** (row menu, command palette and the phone's row
menu; maintainer request, 2026-12-13) is a per-thread choice, stored on the
thread as `autoSettle` `never`, that every automatic settle skips. It is a standing choice rather than a resting state, so Settle,
Un-settle and wake leave it; **Settle automatically by default** lifts it. A
person's own Settle still works, and so does an agent's `octant_threads`
`organize` `settle`, which goes through with an advisory note naming the
choice: Never guards against the host's own rules, and refusing a deliberate
organize action would be a new refusal with Strict off that protects no hard
line. Project conversations refuse the command with every other lifecycle
command.

Every settle records why, on the thread, as `settledBy` (`person`, `agent`,
`marked-done`, `finished-report`, `pull-request-merged`, `pull-request-closed`,
`inactivity`, or `quiet-automation` for a [routine](routines.md) that reported
nothing to do), cleared with `completedAt` by Un-settle. The settled line in the
composer's pill and the phone row say it; a person's own Settle and a settle
from before the cause was recorded add nothing. A settle by any rule starts the
archive timer above and, in checkout threads, the worktree `settledDays` cleanup. The older
causes `marked-done` and `finished-report` are kept for history. An agent can
explicitly request settlement through `octant_threads` under the [same refusals
as a person](thread-messaging.md#agent-to-agent-messaging-and-sibling-reads).
**Un-settle** or a new message brings a settled conversation back. A folder thread
with a legacy Done mark requires **Reopen** first.

The host reads a checkout thread's own pull requests from cached evidence, using
its recorded operations or the matching repository and branch. The merge counts from the thread's own
evidence, or as the Pull requests refresh cache records it, since a merge made
outside Octant reaches that cache and not the thread's history. A pull request a
tool call of the thread only touched (reviewed, commented on, or merged for
another thread) is linked to the thread, but its merge delivers nothing here and
does not settle the thread. Both are cached reads; the host makes no GitHub call
for this. The host checks every
two minutes and leaves alone a coordinator, a thread whose child work is still
running or unread, and a thread whose finished turn left a decision for the
person. It records on the thread every merged pull request it has accounted
for (`putAwayForPullRequests`, at most 32, matched across a repository rename),
so a thread a person brings back with Un-settle or a new message stays out of
Settled until a pull request merges that is not on that list. Pull request
numbers order creation, not merging, so a lower number merging later still
counts, and a merge one cache drops while another still shows (a GitHub
sign-out empties the refresh cache) never reads as new. A thread whose turn runs or waits on the person, including an agent's
approval that outlived a restart, keeps its row. The host checks again on
its next pass.

**Open follow-up suggestions** hold automatic settlement. The hold lasts
until the person starts or dismisses the last suggestion, dismisses the set,
or a later reply replaces it. The host rechecks eligible pull requests when
the last suggestion closes. Using a suggestion as a draft keeps it open.
The predicted next message never holds settlement. Dismissal is journaled
and a person can always request Settle subject to the ordinary activity checks.

A settled thread says when it was settled, with **Un-settle**, above its
composer in every thread; a folder task marked Done shows its Done banner
instead. A row's hover slot offers **Settle**, or **Un-settle** once the row has
settled. Archive stays in the row menu. On the **Snoozed** shelf, **Wake** is
offered on hover or keyboard focus. It returns the thread to the list without
opening it and offers the same Undo as the menu.

**Dragging a row within the sidebar** (maintainer decision, 2026-11-26) uses the
same pointer drag as a drop on a pane. Dropped among the pinned threads a text, folder or checkout row is pinned; on the **Settled** shelf a row is settled. Dragged
out from among the pinned threads, the Settled shelf or the Snoozed shelf, onto anywhere
else in the list, a row is unpinned, un-settled or woken (in the Project tree a
pinned row stands in its Project, so no drop unpins it). Snoozed is never
a target, because snoozing requires a choice in the row menu or the palette.
While the row is over a target, that group or shelf is marked and the dragged
label says what letting go does; a list that shows no pinned run (the Project
tree, or the list with nothing pinned) or no Settled shelf draws a named slot for it
while a row is dragged. Each drop sends the mode's ordinary command through the
row menu's own handler, so the host decides and a refusal shows its sentence.
Every drop has the row menu's item as its keyboard path.

**Undo** (maintainer decision, 2026-11-26). Every sidebar state change the host
accepts offers **Undo** in a notice for five seconds: pin, unpin, Settle, Un-settle or Reopen, snooze and wake, Archive and Restore, whether it
came from the row menu, a drag, the palette, a page that lists the finished
thread, the Archive page or an archived thread's notice. Undo is a new person command, never a rewrite: it sends
the inverse command (Un-settle for a Settle, the one for a Settle
marked as its Undo so the row keeps its place and age; the old Done mark put
back on a reopened thread that carried one; Wake for a snooze), and the host may
refuse it and explain why. Undoing a wake restores an indefinite snooze or a time still ahead.
If the time has passed, the thread stays awake and the notice says so.
A newer change replaces the notice.

Pin and Unpin take effect in one action from a row or a Project page.
The confirmation explains that a pinned thread won’t settle from inactivity.
Undo uses the original computer, mode and thread ID, the previous pin and
the version the host returned. A batch takes back only pins that changed.
Undo of a Settle reopens at the Settle version and restores a previous pin
at the returned reopen version. Undo of Reopen also restores a
previous pin if the host dropped it. Each step uses the version returned by
the preceding step. Never substitute a newer version. A refusal
or lost access stops that thread's Undo. Refresh the list and say what
succeeded if only the reopen went through.

The Archive notice of a thread that was waiting for an answer says so and names
Restore as the way back to the question.
Archive is undone by Restore, the same lifecycle command with
`active` (maintainer request, 2026-12-19), and Restore by Archive; an archived
folder task that was marked Done is marked Done again after its Restore. Archive
leaves the pin on the record, so Undo needs no pin of its own, and a checkout
thread's worktree is not removed before Undo has had its time
([worktrees](code-worktrees.md#rebinding-and-managing-worktrees)). While the notice shows,
⌘Z (Ctrl+Z off Apple platforms) runs it, but only with focus outside a text
field, an editor and a terminal, which keep the chord as their own undo; it is
not a remappable binding.

**Selecting several threads** lets a person clear dozens of finished threads at
once. Cmd-click (Ctrl-click off Apple platforms) adds a sidebar row to a
selection or takes it out, Shift-click selects the run of drawn rows from the
row the keyboard last reached, and Shift+ArrowUp or ArrowDown extends it a row
at a time, as thread tabs already do. A plain click opens that row and clears
the selection, and Escape clears it. A selection is per drawn list: it holds the
rows the sidebar draws, so a list that mixes kinds selects across them, and a
row folded away or scrolled out of a long list holds no place in it. Each
selected row says "selected" to assistive technology, and its state word, mark
and age do not change. A right click on a selected row opens the menu for the
selection, which offers only what every selected thread allows: Settle or
Un-settle (Reopen for Done threads), Snooze or Wake, Pin or Unpin, Mark as read
or unread, Archive, and Move to group… while thread groups are on. Each thread
is sent its own row's ordinary command with its own version, one after another,
so the host decides per thread and a refusal stays per thread. One notice
reports the outcome with the refused threads and the host's reasons, and one
**Undo** sends the inverse command to the threads the host accepted, in the
order the sidebar draws them, restoring a pin after its thread's reopen. A
refused inverse stops that thread's remaining steps, and its sentence shows.
When the host refuses every thread there is no Undo.

**Settled** is the name used across the sidebar, menus, Review and Settings.
The stored `completedAt` field, the `complete-*-thread` commands, the
`completedThreadArchiveAfterDays` setting and the `thread-completed` end reason
keep their names, and it is a different state from a folder thread marked Done.
The shelf's `data-shelf` value stays `completed`, separate from its label.

The **Review page** lists the threads waiting for review, by one predicate
(`isWaitingForReview`: unread, not working, not on a shelf), so every count of
them and the page's rows agree. Count unread threads, including failed and
limited turns. Opening a thread removes it from Review. A finished thread stays
under Finished on the Board until it is settled. Use “Unread” for a secondary
read mark in the sidebar's accessible name. Reserve “Finished” for the primary
status. A checkout thread's stored wait or interruption suppresses the finished notification
without creating a new approval or waking a snoozed thread. A checkout thread's
checkout diff remembers Unified or Side by side in this window, set in Review
together with Ignore whitespace, with a mark while either is off its default and
a Reset; Settings › Editor & terminal supplies the default only while that
thread has no stored choice. Rows run oldest first, by the host's reported
finish time where it has one. The detail panel reads the thread's last reply,
the checkout board's check facts, an Octant-run check after the last turn where one
exists, and the checkout's diff; text rows show the reply only. A thread whose
finished turn asked a decision shows the ask and its options with the full
reply; its number keys pick an option while the row has focus, and the option is
sent as the thread's next turn. Folder threads carry read state like text and checkout threads: the host reports each folder thread's last turn position on its navigation
row and in the bootstrap's activity list (filtered by the same access as the
threads), and the window keeps its own cursors for folder threads ([Read
state](#review-page-read-state)), so a finished folder turn reads Finished, counts
toward To review, lists here and joins the jump order. A computer too old to
report a position leaves folder threads quiet, as before. Send-back for a folder thread
refuses and points at the thread's composer. `octant_threads` mark-unread stays
refused in folder threads, because in checkout threads it opens a follow-up that a folder thread does not have.
Settle, Snooze and send-back go through each binding's existing commands and show
the host's refusal in one line; mark-seen moves the read cursor. Its single-key
commands are page-scoped keybindings: they may be a bare key because only the
focused page dispatches them, and the window-level listeners never run them.
Focus left on the window's body is not the page; when the control holding focus
leaves with its thread, the page takes focus back so its keys keep working. The
page holds no pull-request action and no destructive one. A checkout thread's **Review N
changes** tile and the command palette open it.

<a id="review-page-read-state"></a>**Read state** is kept on each device as a cache and as the whole answer for a
host that shares none ([Read state follows the person](#read-state-follows-the-person)).
A client keeps it per host and per binding, because journal positions
are each host's: a **baseline**, where the host's threads stood when this client
first saw it (all of that is read, so a fresh client does not mark every old
thread unread), and how far it has read each thread past the baseline. A thread
reads unread when its last position is past both, or when the person marked it
unread. Marked-unread entries are kept apart and never dropped; the read
entries are capped at 5,000 per host and mode, the longest-standing dropped
first. A client that held the earlier unscoped record takes its smallest
cursor as the baseline: no thread it showed as read turns unread, and one the
record had dropped reads as it did (unread) above the baseline, read below it.
The text navigation read carries each thread's journal position, so a text
client with no earlier record takes its baseline from the first such read. A
first read that lists no activity sets the baseline at zero, so the first turn
after it reads as unread instead of becoming the baseline. A text thread's
position also counts the thread's own record, so a row command (a pin, a
snooze, Never settle, Archive, Restore) moves it. That is nothing new to read: a text row that
was read when its person sent the command from this window is read through
that command, and the host keeps that position for their other devices. An
archived row was read when its Archive was read through, so Restore and the
Undo of an Archive bring a read row back read, including when one command
follows another before the list renders; a thread archived before that rule
(or archived from elsewhere) may read Finished once after its Restore. Only
the command is read this way. A reply or any other record that reached the
thread before the window read it again leaves the row unread.

<a id="read-state-follows-the-person"></a>**Read state follows the person** (maintainer decision, 2026-12-13). Each host
keeps how far its own person has read each thread, journaled forward-only as
`thread.read-through@1`, and a Mark unread as `thread.marked-unread@1`. A later
read from any of the person's windows or devices clears the mark. The host
returns both on the list rows it already serves (`readThrough`, `markedUnread`):
the mode navigation and bootstrap reads and the bounded thread list
(`GET /api/thread-list`) the phone reads a computer through, and
only to its local windows and the devices its person paired at any access level.
An unproved device and an agent grant get neither and keep
their own state on the device. A thread reads unread when it is marked unread on
the host, or when its lastSequence is past both the host's position and this
device's own read cursor and baseline. A position is per host, because each
host's journal numbers its own positions. A window posts a read when it opens a
thread, from Mark as read and the Review page's mark-seen, and while a thread on
screen moves. A thread behind a page that covers the panes is not on screen: its
read waits for the page to close, and is dropped when the page closes on another
thread. Opening a thread also means closing a page onto it and choosing the
row of the thread already in front: both clear a Mark unread, though nothing
loads. Opening a thread the host reports marked unread posts its read
even when this window had already sent that position. It sends its moves to the
host at most every 2 s, and the host journals at most one event per thread every
5 s. A read that fails to reach the host is sent again, unless the person marked
the thread unread meanwhile: sent after that mark, it would clear it. With a host that sends no
`readThrough`, the device's own store decides, as before. A checkout coordinator's
project-report cursor stays per device.

A thread stopped on a provider usage limit that disclosed a reset can also be
hidden until that reset — a distinct command whose wake time the host derives
from the journaled limit fact, never from the caller, and refuses when no such
stop exists or its reset is unknown or already past. `snooze.origin` records
who parked the thread: absent means a person's ordinary snooze, `usage-limit`
means the host's. The choice is independent of the durable resume opt-in —
hiding authorizes no provider turn, and a dispatched recovery lifts only the
snooze the host set, never one the person set.

### Deferring a pending question or decision

Home, Inbox and Review let a person defer an answerable text, folder or checkout
question, or a folder or checkout decision, using the existing future-time presets.
The row stays in the attention list, after active requests, with **Bring back
now** and a link to the thread. The shell clock restores its answers when the
time arrives. Thread visibility, the original questionnaire and draft answers do
not change. Deferring never answers a question, grants approval or resumes a
turn.

The local host rechecks window access and the current pending request before
journaling an opaque request key and wake time. The key of a question binds the exact request,
choices and authority context; a changed, answered or cancelled request does
not transfer its deferral to another question. The key of a decision names the
turn that asked it, so a later turn's decision starts undeferred. Preferences replay after restart
and invalidate navigation reads in other windows. Execution approvals
and find-only lead/subagent questions cannot be deferred. Find-only questions
need a stable answer identity before this control can apply to them.

## Panes and content navigation

The central workspace is one persistent recursive
split tree. A leaf holds exactly one surface — a thread, a draft, a Project
overview, a utility surface, or a mode welcome. A pane retains navigation references for its one conversation and for the files, previews, and canvases opened in it; selecting a
tab reopens that surface through the authoritative command path. Image creation
and revision occupy pane-owned tabs whose drafts remain mounted while switching
back to the conversation. Opening the same content selects its existing entry; closing active content
selects its neighbor. A refused host open does not activate a successful tab.
Kept references and their order are saved in device-local storage per execution
endpoint and client window, with exact host/mode/Project/root context and pane
identity. Reload restores those references only when the current authorized
workspace has the same context and pane. The authoritative workspace alone
chooses the visible surface and selected tab; restoring references never opens
another surface, starts a process, sends a draft or reapplies an approval.
Temporary single-click thread previews are omitted, closed references stay
closed, and selecting a missing or revoked reference shows the ordinary host
refusal without opening a substitute. A pane/context change drops old references.
Storage is bounded to 128 references per pane, 64 panes and 512 KiB on read;
malformed or unavailable storage falls back to the current visible surface. Closing image creation stops
observation, while only Cancel job cancels generation on the host. Editor cursor/scroll state is restored only for the same thread, checkout, file
identity and digest. Review retains its selected file and scroll for the exact
captured diff; an absent selected file stays explicit rather than retargeting.
Transcript positions keep a row key and offset at the same viewport width,
including the previous end of a streaming reply. Older positions with only a
page offset require the same first loaded row. These
presentation references share the endpoint/window/context boundary, retain at
most 64 entries and 128 KiB, and write no document text, native process identity,
approval or authority. They never take focus or perform a host operation during
restore. Composer drafts retain their existing durable storage. Editor drafts use the local recovery store described under [File editing](#file-editing); approval requests keep their explicit controls.

The layout persists per window, mode and Project context across a restart; a
mode's preset layout applies only when none is saved or when the person
restores it. File and artifact previews are host-authorized and read-only: the
renderer never receives a host path, every open is authorized again, scripts,
remote resources, macros and formulas are off, and a missing source restores as
a placeholder, never as another file.

In an active local folder or checkout thread with [cloud document
access](connectors.md#operation-authority-and-handoff), **Document** offers the
connected accounts, each with its service, its access, the account and whose
sign-in reaches it. The account's own page says the same. An opened folder, file
or message says the service, the account and the access and leaves the person's
own sign-in out; any other route stays named. A document whose changes can only
become a copy says "Changes are saved as a copy" there in place of the access.
Choosing one opens its files or primary mailbox. A search stays with that
account and folder. Mail is plain text, attachments open read-only and a linked
attachment requires separate Files access. The reader can open a Google
paragraph, cell range or slide shape and edit that selection where allowed.
**Save** applies one change to the original. On conflict, show the current
selection beside the proposed change when access still permits. **Save a copy…**
requires a name and an authorized destination that supports the displayed
format. **Check result** checks an unconfirmed operation without sending it
again. When a change was lost to a conflict and its words are gone, say so and
that the field holds the original as it is now, to make the change again there.
Every field keeps a visible label, an unavailable **Create copy** or **Create
document** names what it waits for, and a pane with nothing to list says so: an
empty folder or mailbox, a search with no match and its **Clear search**, or a
listing that could not be loaded. While account names are hidden, each account
is numbered and its own name can be revealed. Changing the active pane, binding
or grant retires the previous view. Cloud documents stay out of Canvas,
artifacts and replicas.

A Google Doc or Slides file opens as its own text, to read: every paragraph in
order with its title, headings and list marks, or each slide's texts with the
slide's number. Say that layout, pictures and formatting aren't shown. The text
comes with the selection from the same provider read, to the person's window
only and never to an agent, and requests nothing more. Pressing a passage (or
its **Edit**, one Tab stop that the arrows move through) opens it as the
selection and puts its editor where it stood, with **Save**, **Save a copy…**
and **Cancel**. The page keeps its place, and the other passages wait while an
edit is unfinished. A passage holding a picture or a suggestion is read here and
never opened, since a text edit would lose it. A text of more than 2,000
passages or 262,144 characters is not sent. Then show the opened paragraph
number or shape ID with its text, and keep the opened text in place while
another address is typed. Only **Open selection** or Enter in the address field
requests that selection. In the read-only text field, Ctrl+Home and Ctrl+End
reach the start and end of the selection without moving focus.

For OneDrive files and mail attachments, show the byte count and read-only
status. Show plain text only for valid UTF-8 up to 65,536 bytes without a
null character. Otherwise say the preview is unavailable. Keep markup and
links inert. Never start a browser session or fetch external content to
fill in a preview. Let Tab reach the text and Shift+Tab return to the
controls. Wrap long lines and scroll within the reading area. With the
plain-text preview focused, Home and End move to its first and last lines.

After an Office copy conflict, show the **Earlier version** and **Current
version** with the same read-only preview limits if the source changed.
**Use current version** selects the freshly opened bytes and revision
without sending them. **Save a copy** still requires an explicit name and
destination. If the source version is unchanged, suggest a different name
or destination. Never silently attach earlier bytes to a newer revision.

Show an opened Google Sheets range as one table, read and edited in the same
cells. Use only the returned anchor and text. Typing another address or moving
between cells does not open a selection. Keep the original column letters and
row numbers, including empty cells. The host pads empty cells and refuses
embedded tabs and line breaks. Require the exact row and column counts of one
bounded A1 rectangle (up to 4,096 cells). Show formulas as entered. Never
calculate them or follow links.

An edit stays one text of exactly the opened rows and columns. That text is what
the host compares, journals, writes and reads back, so every check in [One Save
and its outcome](connectors.md#one-save-and-its-outcome) applies to it. A cell
keeps what was typed, and the host alone decides whether it is a formula, a
number, a truth value or text. It takes only a plain number as one, such as 1200
or -12.5, so a date, a percentage or an amount such as 12.50 or 1,200 becomes
text, and the copy form says so once a cell is changed. No edit adds or removes
a row or column: a typed tab or line break becomes a space, and a paste is taken
whole or not at all. A paste that runs past the range, that holds a tab or a
line break inside a cell, or that takes the range past 65,536 characters changes
nothing and says why. What was copied or cut in the table pastes back whole,
quotation marks too. The apostrophe an artifact's sheet puts before text when it
copies is dropped, except where the rest would become a formula or a number. A
pasted formula is written as copied; its references never move.

Mark each cell that differs from the opened version, say what it was, and count
the unsaved changes. **Undo** and the undo and redo keys step through the last
100 changes. After a conflict the proposal stays editable as **Your version**,
with the alert and the **Current version**, and its marks and its count compare
it with the current version. A copy then takes this version of every marked
cell, also where someone else changed it, and the copy form says so with the
number of cells before it can be sent. Hold the table and **Undo** while a save
runs or is unconfirmed, a copy form is open, another address is typed, names are
hidden or the access goes away. A cell being typed in is written first, the
first change too.

When a copy of a sheet is refused, say that it wasn't created and that Octant
can't copy a sheet with parts such as merged cells, charts, filters, dropdowns
or protected ranges, and that access may be the reason too, since the host names
no reason. Every other format keeps its own words.

Keep one text field for a single cell, and for a range whose text does not have
its exact shape, and say that the range may be incomplete and that the available
text is shown without cell addresses. Decide between the table and the field
once, when the selection opens. Use the [workbook
controls](workspace-presentation.md#content-tabs) for moving, selecting and
editing by keyboard.

Say once that formats and formula results aren't shown, and that the cells can
only be read here where the account can write and this file can be neither saved
nor copied. A range as text, edited or read, keeps its columns and never wraps.

In a local folder or checkout window, choosing a `.docx`, `.xlsx`, `.pptx` or `.pdf`
file in Files or following a citation the host places in the same authorized
folders opens **Document**. **Open in tab** uses the same opaque target in a
read-only workspace preview. Both views use the existing bounded viewers,
fidelity notices and permitted native handoffs. The dock also offers [local
Office edits](#editing-local-office-files) in folder threads and in the active checkout. The host checks content independently of the file extension. Opening a
file creates no output, Canvas, conversion or external request.

For a local PDF, use the [optional first-chunk source](host-reads-and-commands.md#local-pdf-pages)
only after the page list is complete. Verify the file length, digest and
page count. Before drawing, match the page's object number and generation
to the host's page in quote order. If the two readers disagree, keep the
extracted text on screen so **Quote page** matches it. Use the attachment
reader's lazy PDF.js worker with no scripts, forms, interactive links or
external reads.
Draw the current page only. Limit the selectable text layer to 256 KiB
and 10,000 runs per page. Keep the authorized text view when the source
is absent, the file is masked, a limit is reached or drawing fails.
Cancel work and release the canvas and text layer when the view changes.
During a redraw keep the page size and show progress. Restore a selection
on the same page only if the text at both offsets still matches and the
person has not changed focus or selection in the meantime.
An access refusal clears both views.

In Document beside an editable local folder or checkout thread, **Quote** copies
one nonempty paragraph, cell, worksheet range, slide body or page of extracted
PDF text to that thread's current draft. Include the target ID, content digest and
location in the existing fenced quote. Keep formula and stored result
status together. Leave out speaker notes and the opaque file reference.
A selection of several cells must fit in full. For other selections, label
excerpts longer than 4,000 code units and cut them at a complete character.
The quote is draft text the person can review or remove. It
does not send anything, grant access or follow later document changes.

Before copying, recheck the same target through the host and validate the
selection against the original and returned versions, bounds and selection
capabilities. Clear stale or refused content. Discard a pending copy if
the pane, thread, Project, checkout, selection or preview changes, the
composer locks or the view closes. Preserve text typed during the check.
A full preview tab has no destination of its own.

For Word, keep one block per body paragraph in reading order, including
empty paragraphs and each paragraph in a table cell. Recognize heading styles
and outline levels, built-in list styles and explicit list numbering. Keep
simple tables together and preserve only explicit header rows. Nested or
merged tables fall back to paragraphs. Render link labels as text. Omit
images, field instructions and comments.

Resolve explicit lists through a single internal numbering part. Count each
list instance and level in body order, including numbered headings and cells
that keep their own roles. Honor level starts, instance overrides and restart
levels. A child normally restarts when its parent appears. A zero restart
level keeps the count. Resume the same list after other paragraphs and across
chunk boundaries. Send the resolved value with each local item so reopening
a later chunk never starts a new count. Keep markers out of paragraph text,
quotes and edits. Prefer the original text when structure exceeds a budget.

Show simple decimal and zero-padded decimal markers, single letters and
Roman numerals through 3,999. Keep the case and simple punctuation around
the current level's number. Use bullets for unresolved or ambiguous lists,
composite labels, picture markers and unsupported values. An unsupported
zero in a letter or Roman list still advances the counter. With file display
masking enabled, replace explicit counters with bullets because the document
can supply a private number. Keep the selection and quote intact. Built-in styles
alone give an approximate list without a restart or continuation guarantee.
Numbering and page layout may still differ from Word.

In a workbook the first row is data. The reader can choose a sheet and select
one cell by clicking or using the arrow keys. Home and End move across the row,
Ctrl or Command with Home or End moves to the first or last cell in the grid,
and Page Up or Page Down moves ten rows. Shift+Tab from the grid reaches the
scrollable cell contents. Tab returns to the cell. Only **Quote** copies
the selection to the draft. The formula bar shows the stored expression
when available. A shared formula may supply only a result. Distinguish
cached results, missing results and errors, including a stored zero or
false. A cached result may be stale. Never calculate formulas or follow
references.

In a selectable local workbook, Shift plus an arrow key extends or shrinks
one rectangle from the first cell. Shift-click sets the opposite corner.
Stay inside the decoded worksheet and include every merged cell the rectangle
touches in full. A plain click or navigation key returns to one cell. Keep
the active cell when moving to the formula bar and back. Preserve the range
as more rows load. Clear it when an endpoint disappears, the person switches
worksheets or the file version changes. **Edit** remains a single-input action.

In Document, **Quote** names the full range in A1 notation and rechecks it
as one selection. Use worksheet order, including rows outside the viewport.
Separate columns with tabs and rows with line breaks. Quote fields containing
tabs, line breaks or double quotes and double any quotes within them. Keep
blank positions, including those covered by a merge. Copy its top-left
content once. Keep each formula and its result status in the same field.
[Display masking](secret-guard.md) leaves the original quote intact.

Withhold **Quote** for empty selections or inconsistent row windows. Count
separators, field escaping and warnings toward the 4,000 UTF-16 code unit
limit. A nonempty rectangle needs at least one code unit per cell including
separators, so reject larger areas before reading their contents. If the
whole range cannot fit, ask the person to select fewer cells. An excerpt
would lose the correspondence between the cells and their addresses.

For a local workbook, keep the leading rows and columns frozen when the
worksheet has one normal left-to-right sheet view and one `frozen` or
`frozenSplit` pane. Read whole row and column counts from `ySplit` and
`xSplit`. A missing axis is zero. Ignore the saved scroll position and
active pane. Never infer a split from the first row or `topLeftCell`.
Keep the grid readable and flag an unsupported layout for ordinary split
windows, ambiguous views, invalid counts or a split beyond the decoded grid.
Do not expand a sheet to fit a pane. Send only the counts or an unsupported
marker on the first row window of that worksheet, within the existing chunk
and render limits. Prefer cell data if the hint cannot fit.

In local Document, read merged cells only from the worksheet's own
`mergeCells` list. Accept inclusive, ordered A1 rectangles inside the
decoded rows and columns. Keep the original rows and send optional ranges
on the first window only. Check the actual count against any declared
count. Limit each sheet to 1,024 ranges covering at most 16,384 cells.
Ranges sharing rows, even through a chain of other ranges, may span at
most 32 consecutive rows together so scrolling stays bounded.

Show separate cells and explain the fallback for a malformed or over-limit
list, an overlap, a span across a frozen edge, an incomplete range in the
delivered grid or a second value, formula or error inside a range. Reserve
cell data, formula details and pane counts for all windows of every sheet
before spending any bytes on merge ranges or an unsupported marker.
Send the marker when only it fits. The workbook fidelity notice
also warns that merged cells may differ.

Select a merged cell as one range. Use its top-left value, date, expression
and result status. Show its full address in the formula bar and **Quote**.
Check the whole range against both manifests and quote the content once.
Arrows leave the range at its edge. Home, End and page moves that land
inside a range select it. Page Down clears the bottom edge when ten rows
would leave the selection unchanged.

For local Document previews in folder and checkout threads, read the cell's number format
only from the workbook's internal styles part. Apply it to numeric inputs
and cached numeric formula results. **Quote** uses the displayed value and keeps
the formula and stale result warning when present. **Edit** reads the
stored input. Only local chunks identify formatted amounts and percentages
by row and column for alignment. Count those coordinates against the chunk
and render limits. Other readers keep the stored values, including after a local
cache hit.

Show built-in formats 1 (`0`) and 2 (`0.00`) with zero or two decimal
places. Formats 3 (`#,##0`) and 4 (`#,##0.00`) also separate thousands
with commas. Use a period for the decimal point. For example, `1234.505`
reads as `1235`, `1234.51`, `1,235` or `1,234.51`, respectively.
Keep General and custom decimal patterns as stored.

Show built-in formats 9 (`0%`) and 10 (`0.00%`) as percentages with zero
or two decimal places. Scale the stored decimal by 100 before rounding.
For example, `0.125` reads as `13%` or `12.50%`.

For all six formats, round once from the stored digits, with ties away
from zero. Omit the minus sign when the result rounds to zero. Keep the
original value and explain the fallback for unsafe numbers, inputs longer
than 128 characters, custom percentage patterns and ambiguous styles,
including custom overrides of these built-in IDs. Never infer a format
from a heading, text or the size of a number.

Use the workbook's 1900 or 1904 date system (1900 when omitted).
Show recognizable calendar dates as `YYYY-MM-DD`,
including a 24-hour clock for date-time formats or fractional days. Keep the
workbook's wall time, independent of the computer's time zone. Keep
clock-only and elapsed time values as stored. Do not infer dates
from text, magnitude or headings.
Show the original serial and an explanation for an unknown system, unresolved
format, out-of-range date or Excel's fictitious leap day (day 60 in 1900).
Count the actual format records. If a cell or style format list exceeds
65,430 entries or the number format list exceeds 206 entries, discard the
partial lookup and show stored values with an unknown format. Reject the
preview if a cell has duplicate values or formulas.

For a presentation, follow slide IDs in presentation order. Use numbered
slide parts in order only for a minimal package without a presentation part.
After the title, keep text and simple native tables in shape order, including
inside groups. Use the table's actual rows and cells, including blank cells,
and keep paragraph and line breaks within a cell. Use only the file's first
row and first column flags for headers. Merged, nested or irregular tables
fall back to their text in reading order. Read speaker notes only from the
internal notes part linked by the current slide.

The read-only Word, workbook and slide XML readers accept bounded UTF-8 parts with
Office namespaces, reject DTDs and use only internal package relationships.
In previews, Word structure, worksheet edit identities, formula details, frozen panes, merged cells,
slide table ranges and speaker notes travel only in authorized local file
chunks, including on a cache hit. The [local folder and checkout editor](#editing-local-office-files)
can also read [table cells](#powerpoint-table-cells) and [speaker notes](#powerpoint-speaker-notes)
with the complete slide text. The chunks use the
existing chunk and render budgets. Prefer paragraph text when Word structure
does not fit. Omit slide table ranges when the slide text is clipped or the
ranges would displace slide text or notes.

A folder listing or citation binds the reference to the exact approved folder
addition and the file within it. For checkout threads, `POST /api/preview/code-file`
accepts a local window's choice only for its active Project, thread and
checkout. The host uses the same checkout read checks as Files. The token
also binds the window, checkout root identity and applicable folder addition.
A matching visible checkout preview tab can stand in for its own thread when it
replaces the conversation. Recheck authority and confinement for each read
and handoff. Removing and adding the same folder again, rebinding or switching
checkout cannot silently redirect a reference. Server Projects, paired clients
and paths outside the approved roots gain no access through this flow.

**Refresh** reopens an open file preview through the host and reads each
batch against the returned version. Only the same tab, mode, client, host,
Project, target kind, target ID, opaque reference and checkout thread binding
may keep the last complete view on screen during that read. A new request
supersedes the previous one. Reject a mismatched manifest, version, target or
chunk sequence. Closing the view, switching scope or losing access clears
the preview and its reading position. No preview text or position is saved.

The replacement appears in one update so an incomplete page list or grid
cannot reset the reader's place. Keep scroll, PDF page and zoom, slide, worksheet by
name and active cell where possible. Clamp positions that fall outside the
new bounds. If the sheet disappeared, start at the first sheet's first cell.
Keep a native text selection only when the same text remains at its endpoints.
Refresh neither takes focus from another pane nor reloads editable source.
Draft recovery and conflicts follow [File editing](#file-editing).

A window keeps in memory what the eight checkout threads that left its panes last
showed, so coming back to one draws its conversation in the first frame, never
an empty transcript or the previous thread's text. Leaving a thread still stops
its controller: what is kept is its transcript and figures, with no stream,
poll or read behind it, no pending approval or question, and no turn status. It
marks nothing as read. Opening the thread again reads it from the journal, and
until that read lands nothing treats what is drawn as the thread's current
state. A thread the host no longer lists, or a change of host, lets it go. The
first open of a thread in a window still loads, and so does every open on a host
that cannot read a thread's newest turns alone.

Thread titles appear once in the title row, and the row shows the thread's
current title: a pane stores the title the thread had when it opened, so the
shell reads the title from the navigation rows instead, and a rename made in any
window reaches every open pane. A thread pane's title row is its drag handle. It
names the Project and the thread, says what waits for the person or works, and
names the computer only when it is another one. What gives way in a narrow
header is in [Window row and stage
headers](../../DESIGN.md#window-row-and-stage-headers). A cut title keeps its
full text in the tooltip. A thread started with no Project in a folder of its
own says **No Project** there, as in the sidebar, never the name of the folder
made for it, and any other thread without a Project has its title alone. A pane
that shows a Project's own page, or a checkout Project's conversation, is named by
the Project alone. While the host projects the thread as executing, the row says
**Working**. A thread whose turn is parked on the agent's own approval, or on a
question the turn asked, is not working: the row says **Needs you**, as its
sidebar row does, until someone decides or answers. With content tabs open, each
tab says its own thread's state. Tab geometry and close-control presentation are
shared with dock tools under [Content
tabs](workspace-presentation.md#content-tabs).

These tabs add no persisted layout or authority.

**One conversation to a pane.** A thread opened in a pane, from the sidebar, a
link, a search result or a drop, takes the place of the thread the pane showed:
the title row never holds a second thread. Threads live in the sidebar's list,
and Back and Forward walk the ones a window has shown (maintainer request, 2026-11-16). Tabs remain for what is opened over a conversation: a file, a
preview, a canvas, image creation. They keep their place when another thread
opens, and a row restored from storage that still holds several threads keeps
the one the pane shows. A file, preview or canvas opened over a thread always
opens beside it, so the row keeps the way back to the conversation.

A thread row drags out of the sidebar the same way from every arrangement.
Dropping a row on a pane opens the thread in its own layout, following the same
host checks as a click.

**Moving tabs and showing them side by side.** A tab drags the way a pane's
title row does, through the same drop rules: dropped on another pane's edge it
splits that pane and opens there, dropped on a pane's centre it opens in that
pane, and any tab of a pane that holds more than one (its conversation and the
files, previews or canvases over it) may split its own pane, so a file's tab
dragged to its pane's right edge lands beside the thread the pane shows. The
pane's open tab does so too: the pane first shows the neighbour a close would
show, then the tab is placed. A pane's only tab moves its pane, as the title row
does. A tab that moved out of a pane leaves that pane's tab row. ⌘-click
(Ctrl-click off Apple platforms) adds a tab to a selection or takes it out;
Shift-click selects the run of tabs from the open one to the clicked one; a
plain click clears the selection and opens the tab. Selected tabs' names say
"selected" to assistive technology. Two to four selected tabs dragged onto a
pane, at its centre or an edge, or **Show side by side** from a tab's context
menu, lay out in that pane: two side by side, three in equal columns, four as a
2×2 grid, in tab order. More than four keeps the first four and says the rest
stayed as tabs. With no selection, **Show side by side** puts the right-clicked
tab beside the open one. The layout is made of ordinary split commands, so
closing or resizing a pane afterwards works as for any split. Panes in a row or
column share it equally as they are opened, closed and moved, until somebody
drags a line between two of them; from then on that row keeps its widths and a
new pane halves the one it opens beside. A placement
the window's authority refuses (another binding or host) is refused with the usual
message. Threads of one binding and host can be pinned or dropped into that tree,
from any of that binding's Projects; pointer activity and keyboard input make
exactly one pane active, and it is marked: it alone has the strong title, the
header's controls and the whole message box ([Window row and stage
headers](../../DESIGN.md#window-row-and-stage-headers)). A click counts however
slowly the host answers the one before it, and clicking the pane that was just
left goes back to it. The pane region carries
`aria-current` and its accessible name for assistive technology.
Increased-contrast mode marks it more strongly. Completed layout operations go
through server-authoritative workspace commands. One visible tree belongs to one
host and one mode; each pane keeps its own Project's authority (maintainer
decision, 2026-11-14). The window's context names a lead Project, the one a
layout is stowed under; a pane of another Project records that Project's
context, which the host resolves from the pane's surface and never takes from
the renderer. A turn in a pane reaches only its own Project, the window reaches
the Projects its visible panes show and no more, and closing a pane ends its
Project's reach. A cross-mode or cross-host placement is refused or offered in a
new window, and so is a preview or Canvas of another Project. In a window
showing several Projects every pane's title row names its Project at every
width, in its accessible name too; the dock, skills and plugins follow the
active pane's Project. A single click on a thread the window does not show still
moves the window to that thread's Project, stowing the current layout; a click
on a thread of a stowed layout that held several Projects brings that whole
layout back with the thread's pane active. Server Projects mix with local ones
the same way, and their root-backed surfaces still fail closed. Design and
rationale: [Threads from several Projects in one
window](mixed-project-panes.md).

Dragging a sidebar thread onto a composer attaches that
thread as context. The drop uses the same mention path as typing `#` and
choosing a thread: the host decides whether this window can Open it, the
chip is a bounded reference, and the draft is not sent. The source thread
is not moved or opened. While the pointer is over the composer, the
composer itself is the drop target, not the pane behind it. The row menu's
**Attach as context** does the same thing for the composer that has focus,
or the only composer when one is open. Dropping the composer's own thread,
a thread already attached, something that is not a thread, or a thread this
window cannot Open leaves the draft unchanged and says so without reading
the thread. The attached thread shows as an
[inline chip](thread-view.md#mentioning-a-thread-in-a-prompt) in the prompt.
Showing several Projects adds no reach here: a checkout thread's
composer attaches checkout threads of its own Project only, and any other
composer the checkout threads of the window's lead Project, exactly as in a
window that shows only that Project. Image and file drops, and dropping a thread on a pane rather
than its composer, stay pane and attachment behaviour.

**Files dropped on a row.** Files dragged from the computer onto a thread row open that thread the way a click does, and the files go to
its composer once it is open, through the composer's own attach path, so every
limit, model check and message a drop on the composer has applies. Until the
composer opens they wait in this window's memory only (a reload drops them, as
a draft keeps no attachments), at most eight for a thread; past that the
person is told to drop the rest on the composer. A composer that is asking the
host whether Sees images can describe a picture takes the waiting files once
it has the answer, so a picture is not refused on the model picker's word
alone. A text composer holds at most one message's attachments (20) and says so
for each file past that, however the files arrive. When a drop of several
files has some refused, the window's notice names each refused file and its
reason, since the composer's own warning clears when it takes the next file.
A drag that carries no files passes over the row.

### Find in a thread, and a new thread from a selection

⌘/Ctrl+F in an open thread opens a find bar. It matches text
in every row, including rows the transcript has not mounted, says which match is
shown and how many there are, highlights the matches, and steps with Enter and
Shift+Enter or the arrows. Escape or the close button dismisses it. The shortcut
does nothing while focus is in the code editor, a terminal or the Browser pane,
which have their own find ([Browser
toolbar](workspace-presentation.md#browser-toolbar)), and it acts only in the
thread the person is in. This is separate from Thread Search, which looks across
threads.

A long thread opens on its newest page, so Find also asks the host's index (`GET
/api/search?q=&thread=`, see [Message
search](host-reads-and-commands.md#search-across-threads)) which turns hold the
words. Each turn the host reports that this window has not loaded adds one to
the count, in turn order: those before the loaded run's matches come first and
those after them last, so a word only an older page holds is counted; when the
loaded run holds a match, Find starts on the first one there. Stepping to one
shows the run of turns that ends with it, the same jump a search hit makes, and
Find then opens on the words there and highlights them in the rendered text; the
count is by turn until the page loads and by occurrence after. Where the host's
index and the rendered text differ in formatting, the turn is shown and Find
counts what the rows hold. Checkout reply text past the first 256 parts is not
indexed. A host that predates the parameter refuses it, and Find counts the
loaded rows only.

A thread opened from a sidebar search result opens with Find already holding
the words the host marked in that result, and its current match is the first
at or after the result's turn. The keyboard stays where it was, in the
sidebar's field, so the next result is one press away; ⌘/Ctrl+F moves it into
the find bar. A result that names no turn (a title or a Canvas) opens no Find.

Opening Find keeps the transcript virtualized. On the first nonempty query,
a cancellable pass indexes rendered text in batches of at most 32 additional
rows, yielding between batches and showing Searching until the index is ready.
This preserves inline formatting, block boundaries and closed-disclosure rules
without a second interpretation of message markup. The index retains text,
never detached DOM ranges, and subsequent queries reuse it. Changed rows refresh
in rotating batches so streamed updates cannot repeatedly restart indexing at
the beginning; known matches remain usable while refreshed text arrives.
Closing Find releases the index. Disclosure visibility changes refresh the
row's indexed text. Disclosures initially open at High detail do not pin an
indexing row; explicit disclosure choices and focus retain their normal pins.
Navigation mounts only the current matching
row in addition to the ordinary viewport. This trades incremental first-search
latency for responsive input and bounded mounted content in long histories.

Selecting text inside one assistant reply offers **Add to thread**. It puts the
selection in this thread's composer as a quote chip ([Thread
view](thread-view.md#quotes-recalled-prompts-and-large-pastes)). Where
available, **New thread from selection** is offered with it and in the
right-click menu. It opens a draft in the same Project with the selection
prefilled as a Markdown block quote. It preserves the original binding. Nothing
is sent until the person sends it. A Project that is archived or unknown opens
nothing.

## File editing

A folder thread's Files previews offer Edit for plain text and Source for Markdown. The
person may switch Markdown between Preview, Source and Split; switching views
keeps the editor model and its undo history. A checkout thread keeps its file editor and adds
the [line over the file](workspace-presentation.md#file-editors) and a Problems
list whose rows reveal the reported range in the current file.

A folder thread's edits apply only to existing ordinary files, including files in an
approved extra folder. Saved artifact versions, attachments, PDFs and
images retain their viewers and external handoffs. Text source is
loaded in full through an independently authorized source route; preview chunks
may be normalized or truncated and are never editable source. A local window, or
a device the host's own person paired (maintainer decision, 2026-11-12), may
manually save inside the current folder Project at its existing access level; this
human action grants no agent write, shell or checkout authority. Plan refuses
editing. The source route refuses every other device.

Folder source editing accepts regular, single-link UTF-8 files up to 5 MiB,
preserves BOM and line endings, and rejects binary or invalid text. The host
resolves the opaque target inside the current main or extra folder on every
request, opens through the existing confinement proof, and checks authority,
root, physical file identity and source revision before writing through that
same descriptor. The host serializes source reads and saves by physical file
identity across windows and Project aliases, reading the baseline again after
the preceding operation completes; concurrent stale saves return a conflict.
It never creates a missing source. Saves flush the descriptor;
an I/O failure can leave a partial write and its outcome is never retried
implicitly. This is a human file save, not a new artifact version or a multi-file
transaction. A checkout thread retains its existing file-helper save path for text.

Both editors share Commands, Find, Replace, Format, Go to line and Editor
settings. Preferences cover wrapping, indentation, spaces or tabs, visible
whitespace, minimap and opt-in format on save. Settings stay on the person's
client. A checkout file additionally exposes the language-server outline and
selection-to-agent review. Language capabilities and launch authority remain
owned by [Language services](language-services.md).

In a checkout thread a file opens inside the **Files tool**, in the dock beside the
thread, and a plain click never replaces the thread with a checkout file tab. It
lists the whole bound folder, and a file opens through a host-minted target id
and opaque reference, never a path; a forgotten or cross-Project token resolves
to nothing. The tool shows the open files as tabs, one
[line over the open file](workspace-presentation.md#file-editors), the editor,
and the file tree with a filter. In every folder the folders come first and the
files after them. A folder that holds one folder and nothing else shares that
folder's row, as `apps/web/src`, unless the listing is incomplete. Filtering
keeps the ancestors of each match open. Folders folded in the results stay folded for that query only.
Each changed row keeps its Git letter beside the name and names the change on
hover and keyboard focus. When open files share a name, their tabs and close
controls use paths and the line over the file says its whole path. Local Office and PDF choices open in Document and leave editor tabs
intact. For other files a single click on a tree row previews the file in one
tab that the next single click replaces, and that tab looks different from a
kept one; a double click on the row or the tab, or an edit, keeps the tab. In a
narrow tool the file has the room and the tree stands over it while the person
asks for it. Choosing a file, in the tree, on its tab or in a reply, sends the
tree away, and once there is room for both the tree is as it was left.
The row a person presses stays under the pointer while a file opens, so a double
click lands on one row: the first file opens at once and its tab follows half a
second later, and a second click that lands elsewhere still counts for the row
the first one hit. Save is offered only while the buffer is dirty. **Review**
opens Review at the file, for a file that differs from the last commit. Open
externally, Commands, Find, Replace, Format, Go to line, Outline, Send selection
to agent, Editor settings, Find references in checkout, Preview rename, Find
quick fixes and **Open in main area** are actions of the tool, with Monaco's own
shortcuts unchanged. Open in main area is the only way to open a file as a
workspace checkout file tab, which has the same actions. Long lines wrap until the
person turns that off in Editor settings. A line under the code says that a
language server is starting, stopped or found problems; when it found none there
is no line, and only a screen reader is told. The editor marks its current line
only while it has the keyboard. Markdown (`.md`, `.markdown`), HTML (`.html`,
`.htm`), and SVG (`.svg`) files offer an inline **Preview / Source** toggle in
the Files viewer: HTML renders inside a strictly sandboxed `<iframe sandbox="">`
(no scripts, same-origin, forms, popups, or top navigation) and SVG renders as
an `<img>` (never inline DOM). Verified images (`.png`, `.jpg`, `.jpeg`, `.gif`,
`.webp`, `.avif`, `.ico`, `.svg`) within the 5 MiB limit render read-only as
images; non-image binary files and files larger than 5 MiB open as a read-only
metadata notice; on a local desktop window for a local checkout that notice
offers **Open in default app** through the existing desktop file-open bridge
(without requiring a configured external code editor), while a paired browser or
remote session keeps the plain notice with no desktop-open button. A changed
file ends in **M** (modified) or **A** (added) from the host's Git observation,
and the open one says how many lines were added and removed since the last
commit and marks the added ones beside their numbers. A file the last commit
does not have marks none, since every line is new. A change longer than 256 KB
is Review's alone to show. Refresh stands beside the filter and comes with the
pointer or the keyboard, since the tree follows the folder by itself.
The row's accessible name includes the full relative path and the change in
words. Keyboard focus or hover reveals both in a tooltip without moving the
tree, selecting the file or opening it. An incomplete tree says so.

In a checkout, select lines or point at one and choose **Which turn wrote
this?** in the editor. The popover gives the recorded turn's time, provider,
model and prompt excerpt. **Show in thread** reveals that turn in the
conversation. A line may instead say **Changed outside this thread**,
**Not yet recorded**, or **History unavailable**. The reading relates a line to
a recorded turn window and can include another writer's edit during that turn.
Save an unsaved draft to attribute the displayed version. A local window or a
device paired by this computer's person may read a thread it can open.
Server Projects have no local line history.

Closing a Files tab, a file opened in the main area, the Files tool, or
its checkout thread asks about every affected unsaved file, even if Files is
no longer visible. Closing one view of a file that is still open in
another view does not ask: the buffer stays open there. **Save** uses the
file's existing revision check; a failed save cannot close the file.
**Don't save** drops that draft, and **Cancel** leaves the target open.
Switching threads, hiding the dock and moving a tab do not ask. Desktop
window close uses the same check for that window. See [Quitting](workspace-presentation.md#quitting)
for a quit across windows. If a window does not respond to the check, a
native confirmation offers Cancel or Close anyway; a missing reply never
approves a close on its own. A window closed anyway stops taking input
until it closes or the close or quit is cancelled, so it cannot gain
edits while another window asks.

Unsaved text is kept locally on the client, separately from pane references,
messages and the host journal. Checkout recovery keys include the endpoint, checkout
and file identity; folder recovery uses the authorized host, Project and a stable
opaque key for the physical root and file path, so temporary listing tokens do
not lose a draft on host restart. A recovered draft retains its original source
revision. A newer disk version requires comparison and an explicit choice to
keep the draft against that version or discard it; Save never silently adopts
a newer baseline. Failed local storage keeps edits in memory with a warning to
save before closing. That warning stays visible while any draft remains
unpersisted, even when its baseline or another draft was stored successfully.
Saving or discarding removes that file's recovery copy.
Opening source is authorized before a recovery copy is shown.

A checkout thread's content search offers literal, case-insensitive replacement in its
listed matching files. The person prepares and reviews before/after text for
at most 16 files, 256 KiB per file and 1 MiB of combined preview text. Incomplete
search results are explicitly labelled. Preparation refuses unsaved editor
drafts; application checks them again before any save and before each file.
Saves use the reviewed physical identity and digest and stop at the first
conflict or failure. Earlier successful files remain. Plan may prepare a review
but cannot save it. Nothing runs a language-server command or writes without the
ordinary authoritative file-save route.

Send selection to agent quotes the exact selected text, path and line range in
the current conversation draft as a quote chip, followed by the request for one
replacement block; only the person sends it. The editor retains
that selection's complete draft baseline. The person may load the latest
completed same-thread/same-checkout agent reply when it contains exactly one
fenced code block, or paste a proposed replacement. Preview replacement shows a
comparison. Apply replacement to draft is allowed only while the complete draft
still equals the captured baseline and the editor is writable; it writes no
file. Save remains the explicit disk write.

### Editing local Office files

In **Document** beside the active local folder or checkout thread, choose **Edit** for the
selected Word paragraph, a nonempty unmerged input on any supported visible Excel worksheet or the
current PowerPoint slide. For a slide, choose a title, a body line, a
[text box line](#powerpoint-text-boxes), a [table cell](#powerpoint-table-cells)
or **Speaker notes**.
A slide without editable text still offers notes. Review
the original and proposed value together. **Save** or Ctrl/Cmd+Enter applies
the change. **Cancel** discards it. Escape keeps a changed proposal open.
The proposal lives only in that dialog. A preview refresh keeps it and
disables saving against changed content. A reconnect keeps the proposal
for the same file, thread and binding, with Save disabled until a fresh
transcript snapshot confirms recovery, including on an idle thread. Refreshing
available accounts also keeps the proposal. Wait for the same authorized
local preview before enabling Save again. Offer **Retry preview** in the
dialog after a retryable failure. Leaving the file or thread or losing edit
access clears the proposal. Switching to Plan still allows quoting.
On a save conflict show the current value at the same position when available.
Keep the proposal available to copy and never automatically replay a save.

A proposal is only ever saved to the version of the file it was written in. Once
the file has changed, or a save could not be confirmed, no save follows. The
dialog says so first, and the preview behind it reads the file again. **Copy
change** replaces **Save** and takes the proposal to the clipboard, so the
person chooses the place again and pastes it there. When the clipboard refuses,
the proposal is selected to be copied by hand. With nothing typed the dialog
only asks for the place again.

Octant never carries a proposal over to the new version, however alike the two
read. What names a place can stand anywhere: a column heading, a label, the
picture over a comment, or a total under the rows. Some of it is not in the text
the window gets, such as pictures, charts and grouped shapes. Nobody would see a
save land in another row or on another slide, and choosing the place again costs
a few clicks.

The existing source route reads the complete editable text separately
from the preview. Require the same package digest as the view and match by
position, including repeated text. Limit both the file and its text to 5 MiB.
In Word, compare every projected line with the complete body preview for
both the source and the proposed file before saving. A compatibility branch
can shift paragraph positions even when both positions have identical text.
Refuse any mismatch or truncation. The preview allows 256 KiB of UTF-8 text
per paragraph and 4 MiB across all paragraphs. The total excludes the line
separators added by the editor and optional structure metadata.

In Excel, choose the worksheet tab and cell. **Edit** names the address
and the review dialog also identifies the sheet by number. The first local
row window can supply the worksheet's numeric `sheetId`. Leave hidden and
very hidden sheets and sheets with tables read-only. If any sheet is
protected, keep the entire workbook read-only because a save clears
cached formula results across sheets.
An absent or ambiguous identity never falls back to the first sheet.

Read the selected worksheet's complete CSV using its workbook relationship.
Bind the revision to the sheet's position, exact name, `sheetId`, row and
column. Match all five on open, save and conflict comparison. Require a
visible input and allow a change only to that cell. A stale revision from
another tab or cell cannot save, even if both grids look identical. If the
sheet moved, disappeared or changed identity, keep the proposal without
showing a value from a different sheet. The legacy unscoped CSV view
remains limited to the first listed sheet as described below.

Compare the rows Document can show on each sheet before and after
the proposed change, with formula caches cleared in the proposed file.
Each row must fit in a 256 KiB chunk to be shown. All sheets share the
4 MiB render limit. Use the same accounting as Document, including formatted
numbers and dates, formula details and frozen panes. A partial preview
can still be edited. Refuse a save that would hide a previously visible
row, even on another sheet. A change in chunk boundaries alone is safe.

The host requires a regular single-link file, the active local window and
thread, a current Project binding and an authorized folder. Refuse Plan,
including a running Plan turn, Done and recorded artifacts. Check the
physical file for a recorded artifact even when the selected folder or
filename differs in case. Expanded tabs and paired devices have no such editor.

In checkout threads, use only a checkout-relative file chosen in this window for the
active thread. Extra folders, Git metadata and server checkouts stay outside
this editor. Resolve the opaque target through the checkout thread on every open and save.
Require the same live checkout, repository, binding and worktree ownership,
and apply the person's normal checkout edit policy, including the current turn.
After any queued save, check the confined bytes against the desktop file
helper's inspection of the file identity and digest. Repeat the inspection
after staging, immediately before publication. Recheck live checkout
ownership after each inspection. Refuse editing if the helper or checkout
proof is unavailable. This keeps a checkout thread's device and link checks while using
the same guarded package replacement as folder threads.

When saving in checkout threads, wait for the file queue first. In managed worktrees,
then take the receipt lock shared with cleanup and restore. Refuse if that
wait times out. For every checkout, reserve the resolved root in the same
registry as branch switches, pulls, restores and discards. Refuse immediately
if another overwrite holds the root, even through a different Project.
Recheck authority under these locks and hold them through publication and
staging cleanup. This keeps Octant from switching branches during a save.

For every Git checkout, check the branch or detached head again after the
final directory probe, then confirm any ownership record. External Git
clients do not use Octant's registry and can still switch branches between
that observation and the filesystem replacement.

Use the [structural checks below](#legacy-work-office-revisions) even for a
simple file. Never rebuild an ordinary file from plain text. Preserve the
cell type and formulas, clear cached formula results across the workbook and
request recalculation on open. Unsupported changes leave the original intact.
Serialize by canonical path across windows, since a successful save changes
file identity. Bind the source revision to the window, pane, thread, Project,
physical folder and file, opaque target, change time and bytes. Stage a
sibling file, recheck the source and authority at publication, then refresh
the preview on success. This manual save adds no journaled artifact, backup
or recovery store. A structural check cannot guarantee native layout.

#### PowerPoint text boxes

In the local editor, keep the title first, then list subtitle, body and
text box paragraphs and eligible table cells in shape order. Label each nonempty box paragraph
**Text box N, line M**. Count standalone text boxes on that slide, including
read-only boxes, and count paragraphs within the box, including empty ones.
Keep these numbers separate from the placeholder line numbers. On a conflict,
show the current line only when its position, slide ID and shape ID still match.

Require a visible, standalone shape explicitly marked as a text box
(`p:cNvSpPr` with `txBox="1"` or `txBox="true"`) without a placeholder.
Keep groups, locked or hidden boxes, fields, links, line breaks, character
animations and complex shapes read-only. A rectangle or a shape name alone
does not identify a text box. Keep the legacy folder text view and Markdown
export limited to placeholders.

Build the choices and the patch from the same validated slide parts.
Accept one changed line or one slide’s notes per save. Require the exact
original field order and identities, even for repeated words. Keep a box
line nonempty and apply the [same run formatting rules](#legacy-work-office-revisions)
as for placeholders. Only the affected text runs may change. Preserve
geometry, other shapes, masters, notes and unrelated parts. Reopen the
result and compare the complete editor text before writing.

#### PowerPoint table cells

In **Edit slide N**, choose **Table N, row R, column C** under **Slide text**.
Number grids as they appear in the preview, including read-only grids. Count
rows and columns from one, including headers and blanks. Keep flattened
tables out of the numbering. Match each grid to the same table element in
the slide part and check the cell text against its preview range. Bind the
choice to presentation position, slide ID, frame ID, grid number, row and
column. On a conflict only show a current value if all still match.

Allow one nonblank, single-line value per save in a visible, top-level
native table with a rectangular grid and no merged cells. Require one
paragraph with one or more ordinary text runs in the selected cell. Treat
the runs as one value only when their `a:rPr` properties are byte-for-byte
identical or all absent. Keep the whole cell read-only if styles differ, even when
the change would fit in one run. Skip cells with fields, links, breaks
or unsupported formatting. Keep other cells independent. Leave grouped,
hidden, locked, linked or character-animated frames read-only. Never infer
an edit from repeated text or from a grid that did not fit in the preview.

Change only the text in affected runs. Preserve every run, including runs
left empty by an edit. Keep run and cell formatting, table style,
geometry, other slides, notes and all unrelated parts intact. Reopen the
package and require the complete proposed text and the edited grid to
remain available before writing. Other slide or notes edits may change
which optional grids fit. Compare those changes against the original field
selection. Keep table choices out of the legacy Markdown view.

#### PowerPoint speaker notes

Edit one slide’s notes at a time. The local editor marks each notes paragraph
with `> ` after the slide text so a note can contain a heading or slide
separator without changing the deck. Keep notes out of quotes and legacy
Markdown exports. Compare the complete notes to the current slide in the
preview. Refuse clipped input or output. Slide text and notes together must
fit the 256 KiB slide limit and the host’s cumulative render limit. Optional
table ranges can be dropped to keep the text. When the slide has more than
128 projected title, body, text box and table cell lines, allow only **Speaker notes**
in the editor.

Follow presentation order and the selected slide’s internal notes relationship.
Edit only the standalone body placeholder. Keep slide images, numbers, dates,
footers, other shapes and the slide itself unchanged. Keep existing paragraphs,
runs and their formatting. Match unchanged paragraphs in order, including
those between edits. Refuse reordered matches or a change in the number of
identical cues when a matching cue remains, since the editor cannot tell
which formatting to retain. Edit the intervening text by position. Clear text
in place and reuse cleared runs and empty paragraphs before adding new ones.
When filling only some of the cleared paragraphs or empty placeholders,
require consecutive candidates with matching paragraph and run formatting.
Otherwise a revised line between candidates can inherit the wrong style. Within
an empty paragraph, fill the first run only if all runs have the same style.
Each nonempty line represents one paragraph. Do not infer blank lines that
the preview omits. Refuse ambiguous or shared notes, locked text, fields,
embedded breaks and changes spanning different styles. Refuse links on
the shape or its text. Check every level of the notes master’s default
text styles too, since new and edited paragraphs can inherit those links.

If the slide has no notes part, allocate an unused part name and relationship
ID. Add the notes part, its slide backlink, a link to the existing notes master
when present, the slide’s notes link and the content type override. Preserve
the existing relationships and master layout. Reopen the complete package and
verify the reviewed text and notes before publication. An unsupported edit
leaves the original intact.

<a id="legacy-work-office-revisions"></a>

### Legacy folder Office revisions

The legacy `revise-artifact` request supplies the complete text view of an
existing folder artifact. The host checks authority and source version before
editing. It can rebuild a whole package only if the current file and the
proposed replacement each decode and re-encode to their own exact bytes.
New files pass that same check. The deterministic formats cover plain
paragraphs, one sheet of text cells, and slide titles and bullets. New folder
presentations use 16:9 slides with editable title and body shapes.

A richer file may still admit a narrow edit. The host matches the text to
existing positions and patches only the corresponding XML in memory.

- **Word** matches each line to a body paragraph in document order, counting
  empty paragraphs and those inside tables. A table can nest directly in a
  cell. The text view cannot identify a merged cell's visible boundaries
  or the controls around its contents. A nested edit therefore requires
  a direct path through a row and an unmerged cell at each level, without
  wrappers such as content controls. Inspect table, row and cell properties
  through compatibility alternatives and extension wrappers. A tracked change
  in any alternative protects its contents, including nested tables. Other
  paragraphs and sibling rows keep their own rules.
  Each changed paragraph must have exactly one stretch of text that can
  account for the edit. Adjacent plain text runs count as one stretch when
  their run properties are byte-for-byte identical or all absent. The host
  keeps the runs, their formatting and the surrounding text in place,
  marking new leading or trailing spaces for preservation. Headers, images,
  comments and tracked changes survive. A change across styles, an ambiguous
  insertion between styles, edits to redlines or fields, and documents with
  complex fields are unsupported.
- **Excel** uses the existing CSV view of the first visible, first-listed
  worksheet at `xl/worksheets/sheet1.xml`. It accepts changes to existing
  inline or shared strings, numbers within Excel's precision and range,
  and booleans of the same type. For boolean cells the CSV view shows
  `TRUE` for `1` or `true` and `FALSE` for `0` or `false`. As in Document,
  missing or empty values stay blank, including formula results. Other
  boolean values prevent decoding the CSV view and revising the file.
  The CSV view includes all visible text runs and excludes phonetic
  annotations. Preview and revision normalize literal XML line endings
  before decoding character references. A change to
  formatted text must fit one unambiguous stretch of runs with byte-identical
  or absent `rPr` properties. The host checks supported font attributes
  and their values, keeps each run and marks new edge spaces for
  preservation in both runs and plain inline strings. Text starting
  with `=` stays text.
  The host checks references on every sheet before it reuses or adds a
  shared string. It splits off an edited copy when another cell needs the
  original. Later splits can reuse unreferenced, supported entries without
  renumbering other cells. Reuse of formatted text requires identical markup,
  so matching words cannot transfer a different style. Other cells keep their
  references, text and formatting. The host refuses changes across styles, ambiguous
  insertions, edits to phonetic strings, unsupported run properties, formulas,
  cached results or grid structure, and edits on a sheet with table definitions.
  Check membership in merged ranges against the worksheet itself, including
  the top-left cell, even when a preview has no room for range metadata.
  Reject nested formula or layout alternatives that the host cannot account for.
  The host clears cached formula values and nonnumeric result types on every
  sheet and requests full recalculation on open. A cleared result is missing,
  even when the old formula value was an error. Literal errors and cell styles
  survive. No formula runs here. Manual calculation with formulas, array
  formulas and unsupported dependencies block the edit. This includes formula
  cells with metadata references whose cached data the host cannot invalidate.
  Charts and pivot data are preserved without refreshing their own caches.
- **PowerPoint** follows presentation order. Keep slides with no projected
  text in their original positions. The legacy Markdown view adds a synthetic
  heading. Omit that heading in the file editor so a real title of “Untitled”
  stays distinct and editable.
  A title or centered title supplies
  the heading. Each nonempty paragraph in a subtitle (`subTitle`) or body
  placeholder supplies one `-` line in slide shape order. An empty subtitle
  takes no line, even if its shape has no text body. Grouped text and text
  containing line breaks remain read-only. A line break inside a text run
  appears as a space in the text view. The host matches lines
  by position and keeps each placeholder's type and formatting.
  Each changed paragraph must have one unambiguous stretch of text that can
  account for the edit. Adjacent plain runs count as one stretch when their
  `a:rPr` properties are byte-for-byte identical or all absent. The host
  keeps each run and its formatting. It refuses changes to
  text-locked shapes, shapes with character-range animations and paragraphs
  with fields or line breaks. Edits cannot cross styles, hyperlinks (including
  paragraph and text-body list defaults) or extensions. The slide count, masters, notes,
  groups, tables, size and placement stay intact. On an edited slide the host
  corrects the old folder shape transforms inside `p:spPr` to `a:xfrm`, keeping
  the coordinates. Graphic frames keep `p:xfrm`.

The patch path checks ZIP records and checksums, a bounded UTF-8 XML subset,
part types, internal relationship targets and scoped identifiers. The patcher
uses transitional Office namespaces. Reject Strict OOXML namespaces, including
mixed parts, so that aliases cannot hide elements from these checks. It rejects
encrypted, signed, macro-bearing and unsupported protected packages, and
refuses external relationships without following them. It copies untouched
compressed entries, keeps the relationship and content-type parts intact
except when [adding speaker notes](#powerpoint-speaker-notes),
checks the changed XML, reopens the package and compares its parts and text
with the intended result. This is a structural check. It cannot prove how an
Office application will lay out the result.

Approval cannot make an unsupported edit lossless. To protect work absent
from the text view, at every access level including with Strict off, the host
returns `unsupported` with an external-open option before writing or recording
a revision if it cannot prove preservation. A rename or supported same-format
identity transform keeps the file bytes. Conversion to Markdown, CSV or a
Markdown deck remains a separate, explicitly approved lossy operation.
Ordinary Office files, provider writes and Canvas delivery keep their own paths.

The host binds these saves to the recorded host, Project, folder addition,
relative path, journal sequence, byte count and digest. A create for a thread
requires an active thread in that Project, outside Plan and without a Done
mark. The host rechecks the window, placement and physical root during the
operation. Saves to the same existing path run in order. A live version also
pins the device and inode installed by the host. After replay, the host uses
the recorded binding and content to identify the file and pins its physical
identity for the operation. The journal does not record inodes, so it cannot
distinguish an identical copy put in place before that first resolution.

To protect other files and avoid partial packages even with Strict off,
the host refuses redirected paths, multiply linked sources, stale revisions
and replacements it cannot prove writable. It writes a sibling file
exclusively, flushes it and verifies its bytes before publication. Creation
and rename install a new name exclusively, even if the existing file has
identical bytes. A rename links the original file, verifies the link and
removes the old name. A revision checks the source again and uses a guarded
atomic replacement inside the [proved directory](code-worktrees.md#host-reads-of-a-bound-root).
There is no fallback to truncation. The host checks the resulting file
before appending the journal frame. The same checks apply to a new file
produced by a legacy folder conversion or export from an Office source, even
when the output is plain text. Matching bytes alone cannot prove an existing
destination belongs to a previous attempt. A same-path export leaves the
original bytes in place. Before recording a version, identity transform,
same-file export or deletion, the host rechecks that the same path still
names the single-link file it read, with its original change time. An open
descriptor alone can keep pointing at a file another writer replaced.
An external handoff keeps the previous source version, so a successful
same-file export pins that version to the verified file even after replay.

Cancellation or a failed append can undo only that installation while its
identity, content and authority still match. If the journal reports a commit
whose returned event fails validation, the host leaves the file in place
without applying an unverified event. An uncertain result tells the person
to check the file before retrying. Cleanup after a conversion or deletion
leaves a changed Office source in place.

The final filesystem comparison and rename or removal are separate system
operations. Another program can still race in that interval. An abrupt exit
can leave a temporary file, both names of a rename or a complete file ahead
of the journal. These legacy folder revisions have no crash recovery or file
history. The opt-in history for files linked from storage is separate.

### Link an original

Use **Attach from storage** in the composer or **Open from storage** in
Files. Show the location, file, recipient and a static preview. **Attach a
copy** sends the snapshot only. **Work on original** can additionally grant
the active personal thread access to that one file or selected region.
Offering an original requires a supported preserving edit and a complete
read that fits the provider tool budget. A draft that will create a
temporary Project can send a copy. Open that thread before linking the
original so the person reviews the actual Project.

A draft selection expires after two minutes, can be removed and is
consumed once. Mark expired selections and check before creating a thread.
Removing a queued message retires its unowned links. Require
the intended window, thread or draft, Project and model when sending.
Until a turn owns the attachment, the agent cannot list, read or change
the original. A later turn must have the same authority and read the
reviewed revision before proposing a replacement. A person can open the
original without sharing a new revision. Keep the preview open while
reporting the conflict detected by that read, including when the host
clears the previous online snapshot. **Use current version** shares
the revision shown. Require this review after a restore or loss of the
in-memory online snapshot. Rewinding the conversation pauses linked
access and ends automatic edits. A rewound turn no longer grants access
to its originals. Restoring only checkout files leaves the conversation
and its attachments in place.

In **Changed in this thread**, show the original and proposed contents,
file and destination. Default to **Save once**. Only for eligible local
and synced files outside Strict, offer **Allow edits to this file in this
thread**. It starts unchecked. The current turn's permissions still apply.
Stop automatic saving when authority or the baseline changes. A conflict
keeps the proposal for comparison and requires a fresh decision. Preserve
the proposal while the link and thread still allow access if the provider
refuses the save, sign-in expires or a temporary failure occurs. A retry
requires fresh approval. The person can save a separate copy even if the
local original has moved.
Only a verified Octant write earns a saved status. **Stop allowing edits** ends
automatic saves. **Unlink** withdraws access and leaves sent messages and
the external file alone.

### Local and synced storage folders

Choosing a storage folder lets the person browse that location. A storage
connection never grants a Project or agent access to its contents. Only a
separate selection can put an individual file in a thread. An artifact
destination authorizes its reviewed layout and sources independently.

The local desktop window can open the system folder chooser for storage,
including a synced or mounted folder outside the home directory. The
renderer supplies no path. The desktop passes the selection directly to
the local host. The window receives the folder name and a single-use
receipt bound to that window, its current generation and the selected
directory. It expires after two minutes. Review the folder before adding
it, with writes off by default. This leaves the ordinary folder browser
and Project roots unchanged.

The host pins the canonical directory, volume and physical identity. Each
listing searches just the requested folder, with up to 100 entries per page
and 16 pages. Check the current Secret guard before disclosing an entry or
using it. Omit protected files and folders, hidden staging names, links and
undownloaded placeholders. Never trigger a download by opening a placeholder.
Require the authorized root, each selected parent and the file to remain the
same through a read or a save. Refuse traversal, reserved names, crossed
mounts, redirected paths, extra hard links and hosts that cannot prove a
confined open. These checks apply even with Strict off because the person
granted only this location and file. If an editor replaces the file at
the same name in the pinned directory, the person can preview that file
and explicitly adopt its reviewed revision. An automatic save can never
adopt a replacement.

Create a copy exclusively. For a replacement, check the previous revision,
including the file identity, change time and contents, and require write
access. Hold a single writer across aliases. Flush and verify a complete
sibling before publishing it with the guarded operation used for Office
files. Preserve the permission bits, owner and group on replacement. Verify
the published bytes and physical identity before advancing the baseline.
A separate program can still write between the final comparison and rename.
If Octant cannot verify the result, offer a read-only check and never resend
the write automatically. A matching read-back can confirm the save after
reselection without transferring earlier history to the new link. If an
authorized read shows a newer revision with different contents or a
different local file identity, the person can review and adopt it. That
includes a replacement with identical bytes. Adoption ends the conflict
without reporting the previous save as successful. An unchanged, uncertain
result stays blocked.

A verified result says **Saved locally**, including in Jottacloud Sync. The
sync client controls delivery to other devices. A matching name in an online
account proves nothing about which local file the person chose.

### Version history for linked files

**Keep file history on this computer** starts off in each thread. Before
enabling it, explain the retention limits, who can see the files and how to
clear history. A protected save captures the exact previous contents, or
only the authorized region for a selection, before dispatch. If capture or
verification fails, stop the save. A receipt alone cannot reconstruct the
file. History covers only changes made through Octant in this thread. It
does not monitor folders, shell writes, external editors or provider history.

**Version history** groups changes by file and distinguishes the current
file, the first retained version and subsequent saves. Show time, person or
agent and the originating turn when available. Compare two available
versions within the same scope. Omit restore when the bytes already match
the current version. Never present a truncated preview as the
full change. Recheck access before showing either version. A missing or
expired snapshot cannot be restored.

**Restore this version** shows the file and destination, the current
revision and the proposed change. Require fresh confirmation from the
person even if edits are allowed in this thread. Check the current thread,
grant, target, region anchor and revision again before committing. Plan,
Done, lost access, a changed file or another writer blocks restoration.
Preserve the displaced version first and publish the selected contents
as a new revision through the normal guarded save. Pause automatic edits
until the person reviews the new baseline. Restoring a file never rewinds
the conversation, touches unrelated files or changes Git history or the
index. See [Thread data lifecycle](thread-data.md#data-lifecycle) for
retention and purge.

### Files a reply cites

A file a checkout, folder or text reply cites opens in that thread's Files tool,
beside the thread, and never replaces the conversation (maintainer request,
2026-11-30). A citation is a Markdown link whose target is a path (absolute,
under `~/`, relative to the thread's folder, or a `file://` URL) or inline code
that names a path with a folder, either with an optional line (`src/app.ts:42`,
`#L42`). Activating it opens the file, never the browser. Where a surface cannot
show the thread's files, a cited path stays plain text rather than a web
address.

The renderer sends the path as written and the host places it, because only
the host knows the thread's folders and its own home.

- **Checkout thread**: local Office and PDF files inside the checkout open in Document.
  Other files inside the checkout open in the editor at the cited line,
  as a tree click does (defaulting to Preview for Markdown, HTML, and SVG when
  no line number was cited, with a one-click **Preview / Source** toggle). A
  file elsewhere on the host opens read-only in a tab of its own named by its
  full path, with no Save, edits, or selection to the agent.
- **Folder thread**: `GET /api/work/files/cited` resolves the path against the folder
  Project's main folder and extra folders first, returning a host-minted opaque
  preview reference. Local Office and PDF files open in Document and other
  files open in a folder thread's file preview. A path outside those
  folders follows the same host read-only rules as checkout threads and opens read-only in
  a folder thread's Files tool. A server folder Project refuses with an honest notice because
  its files have no local preview.
- **Text thread**: it has no bound Project folder and its authority is never widened.
  `POST /api/chat/cited-file` refuses relative paths, refuses all host paths
  under Strict, refuses protected files, and refuses non-host-person callers;
  otherwise it opens the file read-only in a Files dock tab for that session
  (never offered from a text thread's `+` tool launcher).

Reading outside a bound folder is the person's own act, as a terminal they open
is: the host gives it to a local window and to a device its person paired at
Full, refuses every other caller, and refuses a path the person's
protected-files list covers for everyone. Under Strict it refuses any file
outside the thread's bound folders (all host paths in text threads), symbolic links
included: the open refuses a link in any part of a host path, so the file read
is the one judged. A verified image within 5 MiB renders read-only via `<img>`;
HTML renders inside `<iframe sandbox="">` with no scripts or same-origin access;
SVG renders via `<img>` and never inline DOM; oversized images and non-image
binaries show the read-only notice. A server checkout Project's thread places only a
path relative to its folder, since an absolute one could name either machine. A
refusal names the path and the host's reason.

### Threads in a paired browser

The paired browser lists authorized conversations from one computer.
Pinned threads come first, then the most recently updated threads.
A continuation link or row selects both the kind and thread id on that
computer. The list omits private Project conversations and withholds
[Tools off](thread-lifecycle.md#tools-off-for-a-folderless-conversation)
rows from sessions that cannot read them. A failed read leaves the
other available conversations usable.

**New thread** offers the available Projects on that computer. A writable
session acting as the host's person can also select an existing folder
Project, or **No Project** when the host permits a plain folder. A new
thread with **No Project** gets its own folder on Send. Its **Turn into Project**
action promotes the same binding. Changing Projects keeps the draft.
A missing Project or incompatible model requires a new choice before
sending. The read-only view omits creation. All actions remain subject to
[device access](remote-client-authority.md#remote-client-authority-and-pairing).

### Thread tools in a paired browser

A paired browser's checkout thread shows its tools with the conversation, and one
tool at a time opens beside it, or under it in a narrow window: **Files**
(below), **Review**, **Simulator** when the checkout holds an Xcode project, and
**Browser**. Review is the desktop's Review of the checkout's changes, opened at
the turn a changed-files card names. Staging and reversing hunks just run in a
Full-access thread; below it, a device its person paired at Full or at Approve
and steer confirms each on the page, where a window confirms natively
([Architecture: Remote
clients](remote-client-authority.md#remote-client-authority-and-pairing)).
Simulator is offered to those same devices, and Browser to a device the host's
own person paired at Full, whose captures and prompts it reads. Simulator is the
desktop's device pane over the session ([Device
workbench](device-workbench.md#device-pane)); Browser is the thread's Browser
drawn live, which the person takes over and hands back as the desktop's Browser
tool does for a paired device. A citation in a reply opens Files. A folder thread
there offers **Browser**.

### Files in a paired browser

A paired browser has no dock, so its checkout thread offers **Files**: the same
viewer as the Files tool. It lists the thread's folder, opens its files, and
opens the files the thread's replies cite, all over the device session. A device
the host's own person paired at Full edits and saves a checkout file as a window
does, with the same revision check and the same question about unsaved edits
when the panel closes (maintainer request, 2026-11-30); the save is journaled as
that device. Any other session sees every file read-only and is told so, and the
host refuses its save before the route. A cited file outside the folder stays
read-only for everyone. Open in main area and the desktop's external open are
not offered. The host judges each read, so a device that can open the thread
reads its folder, and only the person reads a cited file outside it.

## New thread and Home

The desktop has two pages to begin from, and each does one thing: **New thread**
is blank and written on, **Home** is read. [Start screen](start-screen.md)
specifies each widget's rows and reads.

- **New thread** opens a blank page with the question, the composer, and where
  and how the thread runs. The page is the draft and becomes the thread when its
  first message is sent. See [Start screen: New
  thread](start-screen.md#new-thread).
- **New thread** from the sidebar, Mod+N, menu bar, search or palette
  returns to an unsent draft or opens the [Project list](start-screen.md#new-thread).
  An active folder opens its existing adapter. **No Project** opens an
  unbound checkout draft. **New coordinator** asks for a checkout Project.
  Draft selection and saved views are independent. Changing a folder resets
  its branch and worktree choices, preserving the prompt, the explicit access
  choice and, between checkout Projects of this computer, that the thread will be a
  coordinator. That choice stays with the open draft only.
- **Drafts.** An unsent [Tools
  off](thread-lifecycle.md#tools-off-for-a-folderless-conversation) draft stays
  in the window and cannot be saved as an ordinary draft. An ordinary draft with
  words is kept on this client until it is sent or discarded, survives a
  restart, and is listed in the sidebar's **Saved drafts**. **Save draft** in
  the plus menu, Mod+S in the draft or **New draft** keeps the current draft
  before starting another. **Discard draft** is in a row's menu and the draft's
  own menu. Nothing reaches the host before Send. See [Start screen: New
  thread](start-screen.md#new-thread).
- **Links** open a draft the person reviews; a link never sends, and the
  host decides authority at Send as for any draft (maintainer decisions,
  2026-12-07). `octant://<mode>/new?prompt=…` (mode `code`, `work` or `chat`)
  opens New thread holding the prompt; it may add `projectId`, or for checkout threads
  `repo=owner/name` (or `host/owner/name`) and `branch`, and `provider`,
  `model` or both; a draft cannot pick an existing checkout, so a link cannot
  name one. The provider and model apply to that
  draft only and are never remembered; one the window does not offer leaves the
  mode's usual choice and says so. A repository that more than one Project uses
  opens the one with the latest activity and offers Switch Project; one no
  Project uses offers Clone and Start without a Project. `octant://<mode>/thread/<id>?prompt=…`
  fills that thread's composer, and `octant://code/pull?repo=owner/name&number=<n>&prompt=…`
  fills the composer of a thread linked to that pull request, or opens a checkout
  draft holding the prompt and the pull request's address; without a prompt
  it opens the pull request in the Side panel. Replacing an open
  draft or words in a composer asks first, and the replaced draft stays in
  Drafts. Octant removes hidden characters from a linked prompt and says how
  many it removed: what can hide content goes, and what a script needs to be
  read stays. A presentation selector stays only after an emoji (after a digit,
  `#` or `*` only when a keycap follows) and every other variation selector
  goes, since one per digit can carry hidden values; a single joiner or
  non-joiner stays inside an emoji sequence or between letters of Arabic
  script or an Indic script, and goes elsewhere or in a run; tag characters
  all go, so a subdivision flag shows as a plain black flag, because text
  hidden in tags is the larger risk; and fillers that draw nothing go; a link longer than the desktop launch bound (16,384
  characters), or with an unknown, repeated or empty key, opens nothing. Copy
  prompt link and Copy prompt link with Project and model sit in every
  composer's + menu, and Copy prompt link beside Copy message on a sent message.
- **Home** is a page of its own over the workspace, like the Inbox: the rail's
  Home, Mod+Shift+H and the palette open it, and the window's Back returns to
  the workspace. There is one Home: text, folder and checkout threads open the same page and
  the open Project changes nothing on it. It has no composer; **New thread**
  opens the page above. Needs you, Working, Finished since you looked and Recent
  work use the enabled conversations this window may read, independent of the
  open pane and saved view. Match a thread by its kind and id on its own
  computer. A request on another computer opens there. See
  [Home](start-screen.md#home).
- **What opens at launch.** A window that puts back no thread opens Home when
  the host has threads and New thread when it has none; a restored thread or
  page, and first-run setup, stay as they are. A person who presses or types
  while the thread lists still load keeps what they are using.
- **What it shows.** Needs you, Working and Finished since you looked ([what
  Finished means](#what-finished-means)), each only while it has rows, with the
  plan's limits, the person's pull requests and the week's numbers.
- **States.** A section with nothing in it is not drawn. A read that failed is
  one line that says why with one button, and is never drawn as empty.
- **Reads.** Home only reads: no new authority, write path, server read, event
  or polling cadence. Each widget names one read from a closed list Octant owns;
  each distinct read is made once per open and per Refresh and keeps its last
  answer while it reads again. Local servers (every five seconds) and Computers
  (about every ten) poll only while Home is open and the window is visible. A
  read returns only what the window's own authority returns.
- **No authority.** Answers, Open, Stop, Continue and Start a fix go through the
  commands and confirmations the open thread, the Environment or the handover
  already uses. An option is words sent as the thread's next turn, never an
  action. A row that starts work opens New thread on this computer and never
  sends.
- **Customize Home** arranges the page in place: a section can be dragged or
  moved from its menu, given a width, and hidden, and Add a widget opens the widget gallery.
  Each change is stored at once in the `homeCards` shell setting's `sections`;
  Reset brings back Octant's order. A board saved in the older tile shape is
  read as an order of sections that keeps every widget it held.
- **Widgets** come from Octant's built-in catalog, **Make a widget** and
  **Pin to Home**. See [Home widgets](start-screen.md#built-in-and-personal-widgets).
- **Needs you elsewhere.** Board cards, the command palette, the Inbox, and the
  Review page read the same host list as Home's Needs you and answer in place
  through the same commands. Every one of them answers an approval only when
  the host says it approves one tool call; an approval to enter or leave Plan,
  or one whose host does not say, offers Review request (in the palette, only
  the thread's row), which opens the thread. The desktop menu bar lists the
  same waiting threads but only opens a thread; it answers nothing. See
  [Needs you across surfaces](start-screen.md#needs-you-across-surfaces).

**Inbox source rows.** An assigned pull request or issue says its state in the
forge's own colour and by name for assistive technology, its number, its
repository, whether a review is requested, and its age. Reading an item moves
nothing. The assigned-work read lists open items only. A draft pull request
carries the search result's draft flag (optional, so an older host still
decodes) and is named a draft; merged and closed cannot occur. Each source tab
says how many of its rows are unseen. **Refresh Inbox** reads every source.
**Filter** in the page's bar narrows the tab in view: Threads by what waits,
GitHub and Linear to **All** or **Unseen**. The rows are the focus stops, and Up and Down move between them; the
tab panel is no stop of its own. A Linear list cut at its first page says so and
links to Linear for the rest.

### List pages and empty states

An empty list page is its words, with no mark over them, and at most one action,
the page's own next step: Inbox offers Start a thread; To review and Agents'
Runs and Graph offer none and say when something arrives. Artifacts, a page for
making things, shows [start tiles](canvas.md#artifact-library-and-tags) instead. The empty Projects page
says what a Project is and offers **Add Project**. A state that needs the person
(Archived, Relink required, Unverified) is said in words on the Projects list.
The Projects page is a table, a Project a row: its mark and name, its folder, its
state, how many threads it has and when it was last active. The state counts the
threads that wait for the person. The row opens the Project, and its **⋯** holds Open
Project and Pin to rail.
Issues open on the current Project's GitHub repository when the Project has one
and the host has used it.

**Agents.** The page has Active work, Runs and Graph, reachable at every width,
and opens on [Active work](#active-work). Runs and Graph have search, one Filter
menu and Save as artifact, and say at the page's foot that they cover the
threads open in this window. Runs are grouped as Working, Waiting and Ended. Pressing a run's row
opens its detail, a pane beside the list parted from it by one line, and **Open
thread** opens its thread. What agents said to each other stands under the
runs. The detail says the
run's state and why it waits or stopped, and holds its actions, a note to a
running agent, and its facts. Escape closes it and puts focus back on the run,
also after a click on its words or on the page around it, unless a note is being
written. What an action was refused names the run. There a live run has **Stop
run…**, which asks first in the [shared
confirm](../../DESIGN.md#octantconfirmdialog): it names the run and says that
the agents it started stop too, that work not yet reported is lost and that a
stopped run cannot be resumed. The answers are **Cancel** and **Stop run**.

**New automation** offers Describe with Octant and Create manually. An empty
Automations page shows the suggested automations and a way to write one's own.
Describe with Octant opens a dialog with one field for what to automate in the
person's own words, suggestions, the draft's schedule and work once Octant has
read them (the schedule alone when it read none, since the work is then the
sentence as typed), and the acting button (**Review this automation**, or
**Review and add a schedule** when the draft has none). A part of the day after
a word that says when is read as a time the person can change on the next step:
"every morning" is every day at 9:00, "every evening" at 18:00, a weekday or
tomorrow morning likewise. The page has search, List and Calendar, and one
Filter menu. A Filter button says how many choices are not the default, in its
accessible name too, and its menu offers Reset filters while anything is on.

The form for an automation covers **Where it runs** (the kind of thread with
what a run of that kind can work with, Project, Environment, Model with its
provider, Access with what the chosen level means, and whether each run starts a
thread or continues in one), **When it runs** and **Afterwards**. Save is always
in view, in a bar at the form's foot with the confirmation it needs. A Save that lacks something marks every such field with its own
message, puts focus on the first, and says that the marked fields must be filled
in. A mark goes when its field is right. What a person has typed is kept while
the window is open: leaving the page and coming back opens the form as it was,
without its confirmation, and Cancel or a save lets it go. A General threads
Project that has no thread in a worktree of its own cannot hold an automation
yet, and the form names it and says to start one there first.

An open automation or its form stands beside the list, and each scrolls on its own;
where the pane is too narrow for both, it stands in the list's place. Advanced and
Run history start folded.

The calendar fills the page. It draws only what is still to come: a time that has passed would read
as a run that happened, also on days before the automation was made, and what
did run stands in its Run history. There a run has **Open thread**, and says
whether a notification was sent. A Webhook source's fields that group and skip
deliveries say what they do and what to write. An input folder that is the
Project's own folder reads "the Project folder". Whether push notifications can
be delivered is said once, in Settings › Notifications, not on this page. The
Automations list query carries each Automation's last seven runs (oldest first)
and the 30-day totals over the caller's visible Automations, so the page shows
them without a request per Automation.

The Automations list says for each routine what starts it, what it runs on and
its Project, its latest runs, its next run, and its state. A computer that sent
no history gets a dash for the runs, never "No runs yet". The next run is a
scheduled day and time and how long until then, or a dash when there is no
scheduled time. The state says what the switch cannot: what the routine waits
for (an event, new files, the thread or computer it waits on), what stands in
its way ("Not scheduled"), or else how its last run went and when. A routine
that has not run has a dash, read out as "No result yet". Its on switch pauses
and resumes it, and its menu has Open details, Run now and Archive. The share of
runs that succeeded is taken of the runs that have ended, so one still going
does not lower it.

An open automation shows its **Events** when it waits for events (its source and
state, how often it is checked, its runs left and what was left out), its **File
input** when it watches a folder, and its **Setup**: its schedule, where it
runs, its model and its access, how a run is confirmed and its latest run. File
input says its state, folder and runs, what waits for the person and what is
never counted, and **Activity history** holds the count, the limit with Raise
limit, and Clear history with what it leads to. When something is wrong or files
wait, one notice says so and carries **Review and turn on again**. **Advanced**
says what a run may use and what happens to missed runs. A schedule in another
zone than the reader's says the next run's time as "your time".

On Agents and Artifacts each row is one press that opens the item and is named
for it, and the row's other cells read as its description. Controls that act on
a row (Open thread, Acknowledge, tag editing, sync choices) sit beside the row's
press, never inside it.

For an agent's run the list says its task, thread, mode, Project, provider and
model, its state, when it started, its run time and its usage. When multiple
visible runs share a mode and Project, including no Project, their common
context is said once, and it stays in each row's accessible description. Run
time counts only while a run is live: a run summary has no end time, and its
last update moves when its result is acknowledged or delivered. A cell with
nothing to report (a stopped run's time, usage the provider did not report) is a
dash, never zero, and says "No run time" or "No usage reported" to a screen
reader; an estimate says Estimated. Only a reported zero appears as zero.

How the Artifacts list is arranged (By Project, All, By tag, Shared) is in its
Filter menu, as Group is on Automations. It arranges rather than filters, so it
is not counted on the Filter button and Reset filters leaves it.

### Inbox page

The Inbox opens on its **Threads** tab, where **Needs you** holds requests alone. The threads that
came to an end are in a list of their own, [Finished](#inbox-finished). With
nothing to answer and finished threads listed, the page says so and opens on
Finished (maintainer decision, 2026-12-27). What other computers ask stands under **Other computers**
with a count of its own, each row naming its computer. With neither it is an empty page with **Start a thread**. While
anything waits, the page says how much of it is urgent, and how much waits is
said once. The page says how old it is, with **Refresh Inbox**, when it reads
anything beyond the window's own threads.

Everything that waits is one row, whatever asked it: its state, the thread over
what is asked, then the Project, the age and the answers, in columns that line
up. The oldest wait stands first, after what is urgent, and no heading parts the
Projects. A row that can be answered shows all that is asked, a long command
under the row, and only the answer that proceeds has colour.

Each connected source (**GitHub**, **Linear**) has a separate tab in the page's bar. Hover,
keyboard focus and the tab's accessible name give the unseen count and reason.
GitHub distinguishes review requests, assigned issues and pull request updates.
Its pull request feed includes both assigned and authored work. Linear counts
unseen assigned issues on the loaded page. Opening an item marks that item seen.
A source that is loading, empty or unavailable reports its own state inside its
tab. Refresh keeps the last rows in place. A Linear issue keeps the workspace's
own state name visible.

**Needs you** carries the count of what asks something. Its filter narrows to
what is urgent, what is a decision, what is stuck and what is finished, with
counts, and applies only to the Threads tab. All lists the requests with the finished
threads and counts the requests; Finished lists the finished threads alone. The
[triage order](start-screen.md#needs-you-across-surfaces) determines the first
open question or decision with choices. Other such requests show their thread
and question. Opening one folds the previous one. The title opens the thread.

- The open question holds the origin, the question, its choices and **Reply**
  together, so the answer is sent where it was picked.
- The open question wraps in full. Up and Down move focus between choices. Home
  and End reach the first and last. Moving focus keeps the current selection. A
  click selects an option. Number keys 1 to 9 focus and select the corresponding
  choice while the request has focus, leaving digits in a note alone. **Reply**
  becomes available with a selection and sends it through the request's existing
  command. The recommendation, reasons, second opinion and optional decision
  note stay with that request. Switching source tabs or opening another decision
  keeps the pending selection and note separate.
- **Open thread** lets the person supply a different answer. Deferral and
  Bring back now use the same request identity. Questions that require
  their own card, agent requests, approvals and host asks keep their existing
  answer and review rules.
- **Workflow questions.** A scripted workflow waiting on the person's choice is
  a request in Needs you beside the thread requests, and names the workflow and
  what it asks. It takes part in the one open set of choices like a thread's
  question. Open, the workflow name opens the run, its choices that need no
  reason are selected and sent with **Reply**, and **Open run** reaches a choice
  that asks for a reason. It counts in the waiting count and as a decision, and
  never as urgent or stuck. Answering reads the list again, and the row leaves
  once the run takes the answer.
- An empty Needs you with no finished thread offers Start a thread. An empty
  filter offers Show all. Plan usage stays on its existing surfaces outside the
  Inbox.
- <a id="inbox-finished"></a>**Finished.** The threads the Board lists under
  [Finished](workspace-presentation.md#board), from the Board's own read, so the
  two never count different threads: a turn that ended in a thread that is not
  settled (maintainer decision, 2026-12-23). The heading says that they are not
  settled yet; a row says the title, what came of the thread (the files it
  changed and its pull request, or what it made, as Home says it; no line when
  the host knows of nothing), the Project and the age. **Failed**, only while
  there is one, lists the threads the Board holds as Paused because their latest
  turn failed, which is what their sidebar row says. A thread the person stopped
  is not among them. They are not asked about, so no count has them but the
  list's own and the Finished filter's. A row opens the thread, and **Settle**
  [puts it away](#settling-a-finished-thread). A long list ends in **Show all**.
  A finished thread asks nothing, so it counts neither in the page's count, the
  sidebar's and the rail's, nor on the dock badge. The Board holds no Chats, so
  one is never listed here. A window that cannot read the Board has no such list
  and no Finished filter.

## Tool lifecycles

Workspace tool lifecycles—Code Review hunk selection, Browser, Terminals,
Tests, Debugger, Environment, Routines, and Subagents—live in
[Workspace tool lifecycles](workspace-tool-lifecycles.md).

**Browser picture-in-picture and minimize.** While a thread owns a live Browser
page and its side panel is hidden (closed or held back, and no pane or bottom
panel shows that thread's Browser), the thread shows that page in a small live
card. An open side panel floats none, whatever tool is in front (maintainer
request, 2026-12-27). A page that failed to load or shows nothing (a blank page)
has no card. The Browser tab itself says what went wrong. Opening the card
restores that page's existing Browser tab in the side panel without creating or
rebinding authority; collapsing folds it to a compact pill and stops screenshot
polling; dismissing hides it for that session without ending the Browser
session. From an open Browser tab's menu in the side panel, **Minimize to
picture-in-picture** hides the panel, its other tools with it, without closing
the Browser's session, and clears any prior dismissal or collapse so the live
card appears immediately ([Browser for agents:
Results](browser-agent-tool.md#results)). The bottom panel's Browser tab offers
it while the side panel is hidden.

**Several pages share one card.** The Browser's other pages in the side panel
each live in a context of their own. One page is in front. The card says which
page this is and how many there are, and a press there brings the next one
forward, round in the order of the page row, the thread's own first; the
keyboard's focus goes along. The page the side panel showed last is in front, so
hiding the panel shows the page the person was looking at; without one it is the
page of the thread's session, the one an agent works in. A new session after
another comes to the front. Collapsing folds them all to one pill, which counts
the rest, and dismissing takes them all away; a page that gets something to show
later has its card.

A page still waiting for an address has nothing to show and no card; a page that
failed to load or is blank has none either, as the thread's own has none. The
window takes no picture of it meanwhile, and the host is asked to look at it
again every few seconds, as the thread's own read keeps asking: a page the
person drives records no action, so only a look tells the host where it went.
Its card comes when it has something to show. A failed action ends nothing: the
page's context is still running and its next action clears the failure, so the
page is read on. A page whose context has ended (stopped, expired, failed,
closed, or no longer this thread's to read; the host forgets a context as it
ends) loses its card and is not asked about again. A session that lives in one
of those pages is shown once, by that page's card, and by none while that
Browser is on screen in a pane or the bottom panel. Opening a card brings that
page to the front of the Browser in the side panel; from a pane of a split that
is not the focused one it focuses that pane first, because the panel describes
the focused pane's thread, and it opens nothing where the host refuses that. Hiding a side panel that
shows the Browser (its toggle, its close, or the terminal's toggle while the
Browser is beside it) minimizes the Browser as its menu does: the card shows, a
dismissed one included. Hiding a panel that shows another tool shows the card
too, but brings no dismissed one back (maintainer request, 2026-12-20). Pages
never run on with no sign of them in the thread.

**The card keeps one place**, so opening or closing Environment does not move
it. Where the thread leaves no margin, the card is smaller. A card keeps its
fold and its page when it moves.

The Computer Use card asks for answers, so it always floats. Neither it nor a
Browser card ever lies over what the person is typing or over a card that asks,
folded or open, in a short window either. The floating cards take the wheel, a
swipe and the keyboard's focus to scroll.

In the desktop app the card in front takes its picture from the window's view of
its page, about every three seconds; elsewhere the host takes one about every
second. A page behind it, folded or dismissed takes none. The other pages and
the stack load with a thread's first Browser card, and a window that cannot load
them keeps the thread's own card floating alone.

## Active work

Agents opens on **Active work**. It lists unfinished work across Projects
and computers this window already reaches. Agents stays available even
when the Board plugin is off. The Board covers one host's threads.
Home and the sidebar surface running threads. Inbox holds requests that
need an answer. Active work follows the sidebar's Computer filter.
When the person selects computers, it reads, lists and names only those
(maintainer decision, 2026-11-26).

- **Rows** are grouped by the [Board](workspace-presentation.md#board)'s own
  states in its order, Needs you, Working, Finished, Waiting and Paused, newest
  first, with the same derivation, marks and counts. A row leads with its
  state's mark, and its heading has the name and the count alone. In a narrow
  window a row is two lines: its name over its facts, its age over its Project.
  A row adds only what its group leaves out: what it asks, that it was cut off, that it is catching up,
  that it waits for its agents. A finished thread the Inbox lists because its
  reply asked something is under Needs you here too, with what it asks. A row is
  a thread, a coordinator, a subagent under the thread it works for, or a thread
  whose routine run has not ended. A coordinator is never listed as Finished:
  its turns end while its workers go on. A text thread, which has no board, is a
  row only while it runs or waits on the person. Settled and archived threads
  are not rows, and neither is a routine run that has no thread yet, which
  Automations lists.
- **Facts**: a row says its Project, its kind when it is not a plain thread, the
  computer only when it is another one, the GitHub repository, the branch
  (marked when the worktree is the thread's own), each linked pull request and
  issue by identifier, and the age. The age and the order read the thread's
  activity time, as the sidebar does, so a pin, a rename, a snooze or an Undo of
  a Settle moves no row here either. Each fact is one the computer already
  holds; nothing is fetched for a row, and an unknown one is left out. A linked
  pull request's or issue's title is never carried.
- **Who sees what.** Each computer answers for itself, and only with threads the
  asking window or device already lists there ([Architecture: Active work
  read](approvals.md#pending-requests-and-turn-decisions)). A subagent's task
  shows only where the Agents page's own rule lets the window read that run;
  elsewhere the agents of one thread in one state are one row named by that
  thread and counted. A subagent the host will start by itself is Working, like
  a queued one: one waiting for room under the subagent limit, for a free
  request slot, or for siblings that are themselves on their way. One that needs
  a person is under Needs you: a wait for room, a slot or siblings under a
  paused parent, one held since a restart until it is resumed, one whose sibling
  must be retried, one whose pool named no eligible model (it must be requested
  again), and any other wait.
- **Opening** a row makes the choice the sidebar makes. A checkout thread on a
  paired computer opens in that computer's checkout start screen, as under "On your
  other computers"; a folder or text thread there cannot be shown by that screen,
  so its row says which computer to open it on.
- **A computer that does not answer** is named under the list: unreachable with
  when the window was last connected to it, an older Octant that does not list
  its work, or one that refuses this device. It has no rows, not even its last
  ones, since what it was doing is not what it is doing. A computer that holds
  more rows than it answers says so.
- **Reads.** One read per computer, in parallel, each over the session the
  window already holds, so a slow one holds back no other. The last answer of a
  session is kept while the window lives and shown at once when the page opens
  again. A read follows the window's change feed here, and each start of the
  existing refresh of paired computers there, so no computer waits for a slower
  one; the page adds no timer, at most one read per
  computer is in flight, a burst of changes becomes one more, and a hidden
  window reads nothing. A read that takes longer than ten seconds counts as no
  answer.
- **A paired browser** opens the same list for its one host from **Active work**
  in its header, read over its own session and refreshed by the host's change
  feed; a row opens the thread in its mode, in the workspace already shown, so
  opening the thread that is open keeps its draft and staged attachments. The
  phone has no such list.
- **Settling.** A finished thread of this computer carries **Settle**
  ([where it is listed](#settling-a-finished-thread)). A run, another computer's
  row and the paired browser's list have none.

## Boards and integrations

The optional desktop **Board** combines the host's folder and checkout cards in one
set of lanes: Needs you, Working, Finished, Waiting and Paused, and Settled
while a thread carries an old Done mark
([Board](workspace-presentation.md#board)). The same Board opens
over an older text thread. A card whose latest turn failed, or whose provider would not
go on, is Paused and says that the agent stopped and that the thread says why;
only a card with something to answer is under Needs you. Text threads are not on the Board. They appear in
Home, Inbox and To review as applicable. The host decides each card's
status. Dragging cannot move a thread between columns. Only checkout cards
with a live plan show a plan progress count, calculated on read.

Search, status, Project and follow-up filters apply across the available
cards. Each host query receives only filters it supports. The Coordinator
filter lists eligible workers only. Grouping by Project or status changes
the layout without changing a card's status. The card keeps its original
Project and thread id. Its kind distinguishes matching ids for unread
marks, pending questions, approval commands and opening a row. A failed
read of one source leaves the other visible with a warning.

While the Board is visible, idle checkout branches in the active, open Project
get a [local conflict check](code-worktrees.md#previewing-branches). A
warning groups the results below the controls. It names both threads and
shows the conflicting paths Git could confirm. **Preview branches** in a
warning opens the same dialog with that pair and its common local base
selected. Their order is the one checked, with no recommendation. Enter
acceptance criteria to check the current branches. The Board forgets
warnings on refresh, a change of selection or access, or when hidden.
A warning expires after one minute. Refresh to check again. Silence
provides no assurance that all branches fit together.

**Preview branches** appears when the visible checkout cards offer at least two
different local branches in one Project. Choose a Project, enter its local base
branch and acceptance criteria, and select two to six sources. Use the up and
down buttons to change their order. Each source names its thread, branch and
worktree and offers **Open thread**. The dialog says that this only checks and
merges nothing. **Check branches** shows the full base and source commits, steps
already included and dependencies between selected commits, including a parent
selected after its descendant. A conflict stops the preview at its step, and a
refusal of one source names its thread. The Project must be open in this window
for the host to read its checkouts. **Recheck** checks the same selection again.
An edit clears the result, including a reply still in flight. A Board refresh
keeps the draft and removes changed or unavailable selections. Closing forgets
the selection. The [preview](agent-runs.md#integrate-selected-branches) starts
no work and gives no approval to integrate.

Switching off the bundled Board plugin closes the page and removes its openers,
including the sidebar, palette and history. What led to it opens the sidebar's
**Working** list instead. Nothing is deleted, and the host keeps deriving the
board data and status policy
([`threadBoardPolicy`](../../packages/domain/src/threadBoardPolicy.ts)) because
the thread rows, the dock overview, the planner board read, the sibling-thread
tools and side tasks read the same projections. Turning the plugin on again
brings the Board back with no migration. A running turn, request or decision
stays visible regardless of historical completion evidence. The current branch
and base tell a person where changes go. They never decide whether the work
meets the person's request.

Octant also has a Project-scoped Pull requests workspace that
lists active open and draft pull requests from authorized connected checkout
Projects. The same cached read backs Home, the right dock's Pull requests tool
and each checkout thread's Environment group, the last two scoped to the active checkout
thread's Project. The list is a cached read of a private host-local snapshot:
ordinary board queries, the dock's tool and moving between threads do not call
GitHub. GitHub is reached only by an explicit Refresh pull requests or
per-Project refresh, by a person opening the list (below), or — for Projects
that opted in — by a bounded background refresh cadence, all through the
installed authenticated `gh` CLI. The cadence is a journaled per-Project
setting, off by default, floored at 30 seconds with a conservative default
interval, backs off on failure without advancing its per-Project sync position,
skips re-observing
cached merged/closed identities, and stops with an honest `unavailable` state
when `gh` is missing or unauthenticated. Independent repository reads run
concurrently, results reconcile in stable Project order, and every refresh path
remains within preview bounds. The journal never stores that cache and never
sees a per-poll event; it stores only the user's opt-in toggle and exact PR
identities already produced by checkout operations. The bounded list cache survives
host restart and is cleared when GitHub authority is revoked. It holds 100 pull
requests. Open ones come before merged and closed ones however many of those
there are, and the list says it is not complete while a Project it shows had
open ones cut. Where threads are joined to them, on a card, in the sidebar and
for Babysit, those linked to a thread come before all others.

**Opening the pull request list** (maintainer request, 2027-01-01). A cached list
still calls a pull request open that was merged elsewhere since. In a window on
the computer running Octant, opening the Pull requests page or Home, refreshing
Home, or coming back to the window with either of them open therefore has the
host read again each Project it last read 30 seconds ago or more, the bound
Issues has. What is held is drawn at once and stands until the answer comes. The
page shows its refreshing state and any refusal as Refresh does, and Home says
nothing.

It is the person opening the list, never a timer while it stays open, and never
the dock. A page opened before any Project is connected asks once, when one is.
The host decides which Projects are due when the read's turn comes, so two lists
opened together read GitHub and GitLab once. A Project whose read failed waits
30 seconds, doubling to 15 minutes while it keeps failing, and a rate limit's
own time is kept to. The same wait holds for asking which of two GitHub remotes
a Project follows, except for a pull request's own page, and for asking a `glab`
that gave no answer whose address a remote is, where a list is only drawn. The
wait belongs to the repository that was read and the login it was read with: a
Project pointed at another one, also one of the same name on another host, or
given another login, is read at once. So is one that had no repository or was
signed out once it is connected, one that was archived once it is back, and one
whose own Refresh has worked. Should it fail once more, the wait starts at 30
seconds again. Being signed out is an answer, and a window that closes before the
answer comes is no failure, so neither makes a Project wait.
Pull requests a list has read as merged or closed are not read again. One that
only its own page has read so is read once more with the next list, also after a
restart, so that every Project on its repository records what it closed. A read
that gets no answer leaves them merged or closed. Refresh waits for none of this.
Nothing is asked while GitHub cannot be read and a listed Project is on GitHub,
because the refusal would empty the list.

Any other window asks on its first visit only (maintainer decision, 2026-11-29).
When the Pull requests page opens there with GitHub connected and its
pull-request read allowed, at least one listed Project is on GitHub, and no
listed Project has a cached check (a failed one counts), it starts the same
refresh of every Project as Refresh, through the same route, authority and
rate-limit handling. A window starts this at most once while it stays loaded;
every later visit reads the cache, and a refused fetch is not retried.

A Project that cannot be read keeps its rows, says why and holds back no other.
A `glab` that runs out of time takes nothing out of the list and sends nobody to
sign in. A Project whose folder gives no answer is out of the list meanwhile, and
its rows are back with the folder as far as the others left them room. Until its
host has been read once after a start, they go with the next read GitHub answers,
and with any sign-out unless the Project has a login of its own, because nobody
can tell whose they are. A sign-out takes the Project's rows, its pull requests'
own pages, its last read and its wait, on GitLab as on GitHub, also where the host
is an Enterprise one `gh` signs in to no longer and where the Project has left the
list meanwhile. A Project that moves to another host or forge keeps none of them
either: no sign-out on the old one would find them. The list kept for after a
restart does not name its host, so one that moved while Octant was closed shows its
old rows until it is read. One that moves during a refresh makes that refresh come
to nothing, and the next one reads it. A pull request merged here, or found merged
or closed when its own page reads it, leaves the list at once in every Project on
its repository, and stays out after a restart.

**GitLab on the Pull requests page.** A checkout Project on GitLab lists its merge
requests in the same page when the host answers with GitLab ([Pull requests:
GitLab merge requests](pull-requests.md#git-and-pull-requests)). A GitLab row is
a GitHub row in GitLab's own words: `!12`, merge request, pipeline, and the
repository's full path (the namespace and name) where the list spans
repositories; groups are kept per forge and address, so one path on two
addresses is two groups. Two open tabs of the same forge and number are each
qualified with the repository. Desktop windows on the host request GitLab merge
requests, and opening the list reads them by the same rule. A remote web window
still omits them. The [phone app](mobile-maturity.md) requests GitLab alongside
GitHub. GitLab has no background cadence. While GitHub cannot be read and a
listed Project is on GitHub, the page's first visit asks for each connected
GitLab Project never checked, alone and one at a time, once per window session
and never in the dock; one already checked (fresh, or stale such as refused) is
left to Refresh. A saved Project login alone is not a default GitHub viewer and
starts no fetch. The folder Octant makes for a thread started with no Project is not a Project the person chose, so without a GitHub
or GitLab remote, or while its remotes cannot be read, it is left out of the
page and of every count on it; with one it stands there as **No Project**. With
no checkout Project at all the page offers **Add Project**, which opens the same
dialog as on Projects. Where no listed Project has a remote Octant can read, the
page is one empty state that names them, says how a remote is added and offers
**Open Projects**, where a repository is changed. Refresh stays available for a
remote added since. Where only some have none, the page says how many. The copy
names GitLab only when the host says GitLab was included; a host or an older
view without it says GitHub alone. A GitLab Project the person has not signed in
to shows a **GitLab access on ADDRESS** group in place of rows, with the GitLab
connection line of Settings › Integrations and the `glab auth login --hostname
ADDRESS` command once per page visit, never on a poll. A GitLab Project whose
last refresh was refused (403) keeps its rows and says that GitLab did not let
Octant read them and to check Settings › Integrations, rather than GitHub's
disconnected notice; a rate limit, timeout or malformed answer only adds to the
count of those that could not be refreshed. A GitLab row's menu holds no
open-in-a-tab or open-in-browser item and offers no Babysit, and the `#`
reference catalog and thread chips remain GitHub-only. The row and detail name
linked threads, and the thread's pull-request view includes its GitLab merge
requests. Opening one offers the person's own actions from a local window:
Comment, Reply in an open discussion, Approve, Request changes, line comments
drafted with **Comment on GitLab** and sent as one review on the head the person
read, and Close or Reopen merge request ([Pull requests: GitLab
actions](pull-requests.md#git-and-pull-requests)). It offers **Merge**, **Merge
stack** and **Merge when ready**. It lists only the methods GitLab allows. If
the methods are missing or GitLab denies merge permission, the review hides
Merge, Merge stack and the control to turn on Merge when ready. The author can
still turn it off, with GitLab checking permission. A queued result explains
that the merge request is waiting in GitLab's merge train. A changed head,
including one Octant rebased, asks for another review before merging. The page's
**Guide** tab says that the reviewer and the Guide do not run on GitLab. There
are no Labels, Auto-fix, watch, Rebase stack, Viewed, thread line-note or unlink
controls. Text with a line that starts with `/` and a letter is not sent, and
the notice says it would run a GitLab quick action. Its copy says "merge
request", and a refusal names GitLab. A GitLab line draft is kept under its
address and path, apart from a GitHub pull request with the same number. Its
review decision line reads from the detail; **Open on GitLab**, in the page's
[shared menu](workspace-presentation.md#pull-requests-and-issues), uses the
merge request's own link. A GitLab Project's settings offer Refresh, **Agents
may merge** and **Agents may comment on merge requests**. Both permissions are
on until turned off. The dock's Pull requests tool stays GitHub-only.
User-facing copy says "address" for a GitLab server and never "host".

**The Pull requests and Issues lists.** The Pull requests destination is a list
beside a reading pane, and in a narrow window one or the other, with **Back to
pull requests**. The page says how old the list is, with **Refresh pull
requests**, and holds saved views, Repository settings and **Babysit pull
requests**. The search field also takes a pasted pull-request link and narrows
the list to the one it names. A count beside a status choice counts the rows the
list would hold under every other choice, so it never promises rows the list
lacks. The page says when some Project repositories could not be refreshed, and
how many rows are cached. Before any Project has been refreshed (while the
first read runs, or when it cannot start) the page is one empty state
with **Refresh**. The pull request open beside the list keeps its row until
another is opened, with the state its own page read last, so one that was merged
neither shuts while it is read nor goes on saying open. Such a row says only its
state and is in none of the page's counts. Nothing is kept of a Project whose
sign-in is gone. How the page looks is in [Workspace presentation: Pull
requests and issues](workspace-presentation.md#pull-requests-and-issues).

The [pull request row](workspace-presentation.md#pull-requests-and-issues) gives
the title, state, number, repository, author, age, linked thread and checks, and
names the blocking fact once (Conflicts, Checks failing, Changes requested,
Checks pending or Review pending). A checks summary with runs opens their
details independently of selecting the pull request. Hovering or focusing the
title and metadata shows a tooltip with the status sentence and then "head →
base", and the same text is visually hidden text of the row, so no fact is
pointer-only. Pressing a row opens that pull request in the reading pane (from
anywhere else, the dock's Review tool opens it).

Sort offers Recently updated (the default), Least recently updated, Newest,
Oldest and Repository, and a **Group by repository** check item. Newest and
Oldest order by when the pull request was opened, which the snapshot carries
beside each pull request's last update, read in the same list read. A row
without that time (a snapshot from before it was recorded, or a pull request
known only from a thread) goes last under both, in update order. Filter offers
Status (any, open, draft), Involvement (anyone, involving me, review requested,
authored by me), Review (needs review, changes requested, approved) and Checks
(passing, failing, pending). Involvement is available when a connected GitHub
Project has a saved login or the default viewer is known. Grouping and
Involvement compare each row's author and requested reviewers with its Project's
saved login, using the default viewer only for Projects without a choice.
"Mine", the pull requests authored by that account, is the Involvement filter's
**Authored by me** (maintainer request, 2026-11-12; maintainer decision,
2026-11-21). Sort, grouping, the status choice and the repositories are
remembered in this window's local storage; Involvement, Review and Checks last
for the visit only, so a forgotten filter never hides rows on a later visit. A
filter that is narrowing the list shows that it is on, and an empty list names
the choices that are narrowing it and offers Clear filters.

**Saved views** keeps the current choices (Status, Involvement, Review, Checks,
Repository, grouping and sort) under a name in this window's local storage
(`octant.pullRequests.views.v1`): per person and per client, with no host state
and no sync. It offers **Save current view…**, and for each saved view Open,
Rename and Delete. Saving under a name a view already has replaces it; renaming
to a taken name is refused. Opening a view applies all of its choices, including
the Involvement, Review and Checks the visit rule above does not keep, because
the person chose that view by name. The restored choices show that they are on
and offer Clear filters as any narrowing does. Deleting a view leaves the
current choices as they are. The desktop's view carries the desktop's own
dimensions (several repositories, Involvement and Checks), not the phone's.

The **Repository** choice lists every repository the list spans, each with how
many rows it holds under the other choices: **All repositories** (the default
and an empty choice) or any number of repositories. It is there whenever the
list spans two or more repositories, whatever a filter has narrowed the list to,
and names what is chosen. The choice is remembered in this window's local
storage. Issues have a single repository chooser.

Searching covers the title, author, branches, repository, number and linked
threads.

With grouping on, each repository has a menu of its own. GitLab has the settings
above. The GitHub menu holds **Auto-refresh**, **Agents may merge**, **Agents
may push to the default branch**, **Agents may replace their own branch**,
**Agents may comment on pull requests** and Refresh. **Agents may comment on pull requests** is on until turned off
(maintainer decision, 2026-12-07). **Agents may push to the default branch** is
off until turned on: an agent's `create` from a named head can push to the
default branch (maintainer decision, 2026-11-12). **Agents may replace their own
branch** is off until turned on, and covers an agent's `force-push` of a branch
its own thread put on the remote (maintainer decision, 2027-01-01). With grouping off those
switches are in the page's **Repository settings** menu, one group per connected
repository, because they act on a Project and must stay one step from the list;
they are never in Filter, which only narrows what is shown. The permission is
readable without opening a menu: where Agents may merge is on, the page says so
and names those repositories, with grouping on or off. Auto-refresh is not an
authority and shows only in the menu. The server still owns every one of these
settings, refuses a device that may not set them, and enforces the merge,
comment, default-branch and own-branch choices at the act. The page counts Projects on
neither supported forge and names them on request. A connected Project never
refreshed is named (flat) or keeps its group with the empty sentence (grouped).
While grouped, every connected repository keeps its header and menu even when a
search or filter leaves it no rows, so a granted permission is never hidden by a
narrowed list. Choosing one of the agent permissions closes the menu and returns
focus to its button, so one activation is one change; Auto-refresh stays open
because it is not an authority and its check shows the change. The dock's Pull
requests tool uses the same rows in one flat list with the search and count, and
none of the page's menus.

Issues uses the same row and the [issue
reader](workspace-presentation.md#pull-requests-and-issues). It sorts by
Recently updated, Least recently updated and Highest number, and by Repository
and **Group by repository** only across repositories. Grouping is remembered in
the window's local storage. An issue's list read carries no labels, so the row
shows none; the reader does.

**Answering from a Board card.** Folder and checkout cards embed the Needs you row
(`PendingRequestRow`). For a question or decision with choices, the question
wraps in full. The **Answer** button expands the numbered choices in place.
Number keys apply only while choices are visible. **Reply…** opens the thread
for a typed answer. Tool-call approvals retain **Deny** and **Allow once**.
Requests that need the thread or an agent's own card still open there. A listed
question replaces the generic wait reason while recovery and failing checks
remain visible.

The board reads the same host list as the Needs you card (the [pending-requests
read](host-reads-and-commands.md#pending-requests)) once for the whole board,
only while the board is mounted, on the same change-feed, settings, and
workspace signals, and never on a timer. A card is matched to its request by
thread and mode. A thread whose live turn waits on an approval or a question, or
on the agent's own harness approval or folder question, files under Needs you (the
`waiting` status with the awaiting-input reason), not Working: the provider
session stays open while it waits, so the host reads the wait from the running
turn's open approvals and questions (checkout threads) or the open request (folder threads) rather
than from the turn's running record. Those are the requests the pending-requests
read lists, so the board read that follows an answer already files the thread
back under Working. Other work still running beside a parked turn (a terminal, a
child run) keeps the thread under Working. A thread whose latest finished turn
closed with a decision files under Needs you with the decision-pending reason
and carries the decision row; awaiting-input keeps meaning a live request on an
open turn, and a thread with both shows the live request. A decision changes no
priority and completes nothing. A thread with several requests shows the oldest
the host still lists (a refused one it has dropped shows only while nothing
newer waits), how long it has waited, and how many more wait, which opens the
thread. Answers use each binding's existing command through the listed handle and
hold no new authority. A refused answer shows on the card, and the card does not
move: it changes column only when the host's next board read says so, and the
board re-reads when the set of waiting requests changes (answered here or
elsewhere, or newly raised). With Status grouping the Needs you lane lists the
oldest waiting request first, then cards with no listed request in their usual
order. The list layout (narrow width, or the checkout board's List view) carries the same
actions in its rows. A window with no pending-request reader (a remote window)
offers no answers on its cards.

While a pointer rests on the board, every card keeps the column and slot it had
when the pointer arrived, so answering one card cannot slide the next card
under the cursor. Only placement is held: each held slot shows the card's newest
content, a card the host no longer lists keeps its slot with its last content,
and a newly listed card joins the end of its column. Leaving the board applies
the host's placement. Touch and keyboard use never hold, because neither hovers.
An empty Board says that there are no open threads. A ready,
unfiltered Board offers **New thread** when the window can open the usual draft.
It sends nothing. A filtered Board offers **Clear filters** instead. Clearing
the filters returns focus to **Search threads**. **Filter** opens with focus on
its first status choice; Escape in it closes it and returns focus to Filter. The
filters that are on are named on the page. A status the filters leave out has no
lane and is not named among the empty ones. **Reset filters** keeps the filter
open and focuses the first status choice as Reset becomes disabled. An empty
lane says so, read as a status by assistive technology. See [Board
presentation](workspace-presentation.md#board).

**GitHub issue browser.** The first-party GitHub plugin contributes a second
`sidebar.destination` (`github-issues`) that opens a host-scoped, read-only
issue browser. The sidebar row is shown only when the contribution is present,
its action is wired, and the authentication snapshot reports `issues-read`
available. Settings status reads update that availability as well as
authentication commands, so completing device sign-in does not require a
workspace reload. Catalogue reads stay on the existing GitHub catalogue read
([route](host-reads-and-commands.md#github-issues)): the issue list includes
optional server-composed search, and an issue returns a bounded detail. The
browser renders the body and comments as markdown with the shared renderer (raw
HTML is skipped, images are named and never fetched); the issue's own address is
one **Open on GitHub** link, opened in the system browser and never inside a
checkout thread. When GitHub rate-limits every repository the page reads, it says so
once, with the wait in minutes, and lists no empty result under the notice.

Create-from-issue is implemented. The composer's `Create from…` has a tab for
each source (GitHub, Linear, Terminal) and a search field; the lists are read
when the start composer mounts or the Project changes, kept per host connection
and shown at once on open while they refresh behind the rows. The GitHub tab
attaches only `{ owner, name, number }` to the draft. At creation the server
reauthorizes `issues-read`, frames redacted issue text as external content, and
journals that ingestion ([details](host-reads-and-commands.md#github-issues)).
Refusal fails creation visibly. The resulting thread is an ordinary text, folder or checkout thread; a checkout thread is also linked to the issue (see [Linked
issues](#linked-issues-kept-current) below). Disabled GitHub, missing
capability, and unauthorized or rate-limited states fail closed. See
[security/github-repository-onboarding-threat-model.md](../security/github-repository-onboarding-threat-model.md).

**GitHub repository onboarding.** The managed clone flow turns one or more confirmed GitHub
repositories into ordinary checkout Projects (or disk-only clones when the person opts out of checkout
Project creation). Entry points are the composer's Project menu ("Add Project from GitHub
repository", targeting the host's managed repository inventory), the Add Project dialog's
Folder | GitHub source switch, the Projects directory's "Clone repositories" button, the Command
Palette's "Clone repositories" command, the paired phone app's "Clone repositories" screen (from
Home or Computers, targeting any host-person-paired Full computer), and "Clone from GitHub…" on the
checkout start of a computer its own person paired directly (a desktop window showing that computer, or
a browser paired to it). From a paired computer the clones run there, with that computer's `gh`
accounts, folders and queue, and the Projects are that computer's own.

For an existing checkout Project, **Settings → GitHub login** on the Project's page offers
[logins with repository access](pull-requests.md). The saved login applies to
pull requests, agent tools and eligible new local sessions and terminals.
The picker respects **Hide account identities**. A signed-out choice stays
visible until the person signs in again, chooses another login or returns
to **Use CLI default**. This is separate from choosing a profile to clone.

Repositories come from all signed-in `gh` profiles observed on the host (`GET
/api/github/profiles`, covering multiple `github.com` accounts and connected
GitHub Enterprise hosts, switchable individually or merged under All profiles),
or from a pasted `github.com` / connected Enterprise HTTPS link or `owner/name`
that the client reduces to `owner/name` (plus optional connected host) for a
fresh server-side `gh api repos/<owner>/<name>` resolution — no clone URL is
ever a client input. Non-ready profiles stay visible with their reason and
refuse reads and clones. Create Project's GitHub side picks one repository: a
row selects it. In bulk mode, the person selects multiple repositories (with
search, owner filters, and Select visible), assigns a shared default parent
folder (or the host's managed inventory) through a host-issued binding receipt
(native picker or home-confined host folder browser, including on paired
browsers and the phone app, which uses the same browser to [add a Project from
an existing folder](mobile-maturity.md)), may override the parent folder per
repository or per owner and customize each subfolder name, sees intra-batch
destination collisions before confirming, and decides whether to add cloned
repositories as checkout Projects (enabled by default; turning it off sends
`issueBinding: false` so repositories clone to disk without creating Projects).
While a ticked repository still needs a destination folder, the dialog says so
and holds back **Review clone plan**.

Bulk submission validates up to 50 repositories in one `request-clone-batch` command, consumes each
distinct parent-folder receipt once for that batch, detects intra-batch duplicates and destination
collisions before anything runs, and presents one server-derived confirmation plan. Each confirmed
clone stages on the same filesystem as its destination, verifies the staged object's GitHub node
identity and host-pinned origin before any working tree is materialized, promotes atomically without
overwriting, and (unless disk-only) issues the one-time binding receipt the checkout Project is created
from; everything is journaled, cancels cleanly, quarantines instead of deleting, and reconciles
after restart without re-running work. Paired-device access to profile discovery, catalogue reads,
and managed clone commands is restricted to host-person-paired Full devices and fails closed with
403 for unproved devices, restricted pairings, and agent grants.

The host runs a confirmed batch itself. The client sends one `confirm-clone-batch` holding each
repository's confirmed plan (request, node id, destination digest, mode and Project name); the host
refuses any item that no longer matches its plan, moves the rest to `queued`, and runs at most three
clones at a time. With checkout Project creation on, the host makes each Project from that clone's own
receipt and records its `projectId` on the operation, so a receipt never leaves the host. Closing
the dialog, reloading the window or backgrounding the phone does not stop a batch: reopening "Clone
repositories" lists the clones still queued or running, and cancelling one removes it from the queue.
A restart fails a clone that was still queued (`restart-interrupted`) rather than starting it
unasked. One repository picked on its own still confirms and binds in the window that asked.

**Several local folders.** The Add Project dialog for a checkout Project offers "Add several
folders…", and the Command Palette has "Add folders as Projects". On desktop the
native sheet allows several folders (at most 64 per pick); elsewhere, and on a
paired computer's checkout start ("Add several folders…"), the host folder browser
lets the person tick folders, including every Git repository in the folder they
are viewing. The host issues one binding receipt per folder, and each folder
becomes its own checkout Project named after it, four at a time. "Set up Git in
folders that do not have it" is on by default, as for one folder. The create
command carries `skipIfAlreadyAProject`, so a folder an active checkout Project
already holds is answered with `code-project-already-added` naming that Project
and nothing changes. The dialog then lists each folder as Added, Already a
Project, or Not added with the host's reason. `octant project add` and the
terminal's MCP tool carry the same flag for both Project types: a folder an
active Project of that type holds is answered with that Project
(`work-project-already-added` for a folder Project), the terminal says which one
it is, and nothing is added.

Octant also has a host-scoped Linear issues workspace contributed by the bundled
Linear plugin (enabled by default) as `sidebar.destination` `linear-issues`,
offered whichever kind of thread is in front. The sidebar row is shown only when
that contribution is effective, its action is wired, and at least one connected
Linear account reports `list-issues` available. Browse goes through the
Integration port ([operations](host-reads-and-commands.md#linear-issues)) with
bounded page size and description bytes. Issue bodies are a live projection, not
Octant source of truth; credentials and raw API payloads never enter prompts or
tool output. Open in Linear is an external `linear.app` URL. The page uses the
GitHub issue browser's list, filters, reader and row (`WorkListRow`). A row also
says the workspace's own name for the state. **Start a thread** on the issue
being read hands the issue to a clean checkout draft the way the GitHub issue
browser and Home do: the draft's words name the issue and its `Create from…`
carries the Linear issue, which the server reauthorizes at creation. Nothing is
sent until the person sends it. Disabled, untrusted, unauthorized, expired, or
rate-limited Linear accounts contribute no sidebar item, catalogue rows, or
thread context. Browsing from text and folder threads, and Linear writes, are not this surface.

Composer `Create from…` also exposes a Linear tab when at least one Settings-owned
Linear account reports `list-issues` available and the Linear plugin is effective.
When more than one Linear account is ready, both `Create from…` and the
Linear issue browser show a workspace switcher; when the active Project is bound
to a Linear account, team, and optional Linear project, both default to that
binding while letting the person switch back to the whole workspace or another
connected workspace. Inbox and Start merge Linear issues across ready accounts
and show the workspace name on each row when more than one account is connected;
picking a Linear issue on Start automatically selects the uniquely matching
bound Octant Project by account first so identical team keys across workspaces
never cross-bind. Inline issue-key chips resolve through the active Project's
bound account when bound, or through the sole ready account when unbound; on an
unbound thread with multiple ready accounts, issue keys stay plain text rather
than probing workspaces in turn.

Multiple Linear accounts and Project-to-Linear bindings are managed on the host
from Settings › Integrations (each connected account with workspace, user,
state, linked-project count, Reconnect/Disconnect, Connect another account,
personal API key controls with a direct creation link, **Add as account** when
an unused legacy personal API key sits beside OAuth, and an Account → Team →
Project bindings matrix, falling back to the single-account view against older
hosts) and from each Project's Overview page. Selecting a row attaches
`{ id, accountRef? }`. At creation the server reauthorizes through the
Integration port on that account, frames redacted issue text (`identifier`,
status, description, comments, links) as external content and journals that
ingestion ([details](host-reads-and-commands.md#linear-issues)). Refusal fails
creation visibly. A checkout thread made this way is linked to the issue.

<a id="linked-issues-kept-current"></a>
**Linked issues kept current.** A checkout thread works on up to ten linked
issues: the one it was created from (`created-from`) and any the person links
from the environment's **Link an issue…** row (`#12` in the delivery
repository, `owner/repo#12`, or a Linear identifier such as `ENG-12`, which
the host resolves through the Linear plugin). The row opens a lazily loaded
dialog that lists the links with **Unlink**. Links are journaled as
`thread.issue-linked@1` and `thread.issue-unlinked@1` on their own
`thread-linked-issues` aggregate. A person changes them at a window on the
host or on a device they paired (an unproved device is refused,
since a link decides what the host's tracker accounts may write), and the
thread's agent through its issue tools, held by **Agents may create and update
issues** below.
A change refreshes the checkout navigation, so an open dialog shows it at once.

Each checkout Project's Pull requests settings menu has two switches, the first off
by default and the second on, set only by the host's own person. Project Overview shows them
too, for a Project the Pull requests menu does not list (one working on
Linear issues with no GitHub repository):

- **Keep linked issues up to date.** The host moves each linked issue forward:
  In Progress when a person asks the thread for a turn (a wake, a routine or
  an approved plan's continuation is the host's own and moves nothing), In
  Review when the thread's agent opens its pull request (or when the host
  first sees it open), and Done with the comment "Merged in `<url>`." once
  its merge is observed, in the journal or in the pull-request refresh cache,
  which sees a merge made outside Octant first. Linear states are chosen from the
  team's own states (the `started` state named In Progress, else the first by
  position; a `started` state whose name says review, else the move is
  skipped; the `completed` state named Done, else the first). GitHub has only
  open and closed, so In Progress and In Review are skipped and Done closes the
  issue as completed; an issue already closed counts as Done. The host never
  moves an issue backwards, writes each moment once per thread and issue, and
  writes one thread's moments one at a time. A refused or failed moment is
  tried again only at the thread's next trigger (a turn the person asks for,
  or a pull request the thread opens), never on every pass. Done is written
  only for an issue whose In Review the host recorded, that is, the switch
  was on while the pull request was open, so turning the switch on does not
  close the issues of threads that merged before, which a person may have
  reopened, even after a follow-up turn records In Progress. The cost: a
  pull request opened and merged outside Octant between two passes (about
  two minutes apart) was never seen open, so its issues are left as they
  are. Every attempt is journaled as
  `tracker.issue-write-recorded@1`, with a comment's SHA-256 digest, never its
  text. A refused write (a Linear connection that may only read, a GitHub
  login without triage access) adds one line naming the remedy to the thread's
  Pull request updates follow-up; while a follow-up the person set is open,
  the line waits and is added after they finish it. GitHub writes need Octant's GitHub
  integration on as well as the `gh` login.
  Not built: per-moment Linear state overrides in Project settings (the
  team's own states are always used), and a **Reconnect** button beside the
  switch when the Linear connection may only read (the refused write's
  follow-up line names the remedy instead).
- **Agents may create and update issues.** The agent's writes to GitHub and
  Linear issues (`create`, `set-state`, `close`, `comment`, `link` and `unlink`,
  [agent tools](agent-tools.md)) skip the ask below Full access, linked to the
  thread or not. Under Strict a new issue and one that is not linked still ask,
  and so does every write once the thread has read outside content. It is on
  until turned off (maintainer decision, 2026-12-07). A comment that still asks
  must fit the approval, which shows it whole (about 1.9 KB); otherwise it is
  refused before the ask with `comment-too-long-to-approve`. Without an ask a
  comment may be 4 KB: it posts under the person's name with nobody reading it
  first, so it is bounded as the tool's own input is, and a longer report
  belongs in the pull request. Only a window on the host or a device the person
  paired may allow an ask. The Linear plugin's two write operations are the
  host's alone: the integration route refuses them from every client, so no
  window or device reaches an issue past these checks.

A pull request a linked thread opens through its tool carries `Fixes #N`
(or `Fixes owner/repo#N`, or `Fixes ENG-12`) for each linked issue its body
does not already name. Once it is open, the thread's Pull request updates
follow-up offers **Merge when ready…** once per pull request while the host
runs, never in place of an Auto-fix notice for the same pull request
(the Auto-fix offer is not one), and never
over a follow-up the person set by hand (the offer waits until they finish
it), which the person confirms; the host
reads the head at that moment (from GitHub when no detail is cached yet) and
turns on GitHub's own auto-merge. Nothing
here merges, and Merge when ready stays the person's act.

Composer `Create from…` also has a Terminal tab in a folder or checkout draft with a
Project, for a local window; a paired browser acting as the host's own person
offers the same **From session…** text-handoff picker in its folder and checkout
thread start controls (and shows the imported session history on the opened
thread), while restricted and read-only sessions see neither. It lists the
newest Claude Code and Codex sessions in the Project's canonical bound root and
its subfolders. A checkout Project also includes available managed worktrees whose
ready ownership receipt matches its current binding, thread, repository and
checkout. Clients supply no source folder: the server resolves eligible scopes
and verifies the session's own canonical working directory at listing and again
at creation. Symlink escapes and foreign scopes are refused; the imported
history names the exact original working directory, and a picker row its folder,
with the whole path in its tooltip. Sessions Octant ran itself are left out: its
own threads are in the sidebar.

Selecting a session explicitly chooses a **text handoff**. The server rereads
bounded visible user/assistant words, excludes original inputs, tool activity,
hidden reasoning and injected tool text, marks the new thread with outside
content before it exists, and journals the framed read-only history on that
thread ([details](host-reads-and-commands.md#terminal-sessions)). Its first
admitted turn reads this snapshot once. The receipt and UI distinguish that new
session from native adoption. Native adoption is a separate path: an empty
folder or checkout thread, on a provider that lists sessions of its own, continues a
session of the same account and folder
from its own row ([Thread view: Sessions started outside
Octant](thread-view.md#sessions-started-outside-octant)), because the driver
lists only sessions stored under that account's configuration folder for the
thread's folder and refuses one another Octant thread already resumes. This
tab never adopts natively: a folder, filename or current provider login here
is not proof of the account that created an external session, so it offers
only the labeled text handoff, and it never resumes an unverified native
session or clones its writer. Nothing is uploaded or written back to the command-line
tool's files.

## Context and usage

The composer's [context meter](thread-view.md#context-meter) opens the host's attributed context breakdown
without another provider call. Inspect context opens the composition inspector;
before a plan exists it is a successful empty view. Saved observations retain
their original time after restart. Unknown limits and measurements remain
unavailable, and fallback estimates are labeled explicitly. Spend ceilings are
host-owner policy; the composer and Environment explain an admission refusal and
its recovery. [Context and usage
accounting](provider-usage.md#context-and-usage-accounting) owns budget
enforcement, provenance, native-session identity, and journal rules.

The Thread info panel of every thread, for every
provider, states what the thread used: its turns, input and output tokens,
thinking tokens when reported, the cache hit, output speed, time to first token,
and cost. They are not in the composer, and neither are the provider's account
limit windows: Environment's Usage and Home's Plan limits show those ([Thread
view](thread-view.md#turn-figures-and-plan-usage)). A provider that reported no
usage shows no figures. In a split workspace the figures show in the active pane
only: the figures and limits come from one shell-wide scope, so an inactive pane
shows no figures rather than another thread's numbers. It reads the host's
recorded turns and is worded by one shared module in `packages/domain`
(`turnMetricsDisplay.ts`), which the composer, the usage page, the Octant
Harness session card, the terminal footer, and the phone's Agents pane all call,
so the rules cannot drift. A figure the provider did not report, or whose
denominator is zero, is absent; a provider that reported no usage shows no
figures, only the way to its turns' details. A cache hit is never rounded up to
a whole; an approximate speed carries a tilde and a tooltip that it is per turn
and includes some tool time; a cost says "est." unless the provider reported it
and is absent when the model has no price. **Turn details** in the panel, or
**Turn details** in the context meter's popover, opens one turn at a time
(tokens, timing, retries, cost). The usage page's per-thread rows and the turn
drill-in under each row call this same module, so a thread shows the same cache,
speed, first-token, and cost figures there as in its Thread info panel. Those
columns are left out when no row can state them. The rows read `turnMetrics` on
the existing usage query; they do not add a second accounting path. A reading of
one thread uses that thread's totals. A reading that mixes threads and has
scrolled past the latest turns says those rows cover only the turns still
listed. There is no hide control and no setting: the stored `showThreadStats`
value stays in the shell settings schema so saved settings still decode, and
nothing reads it.

Project overviews retain loaded content during same-Project refreshes on the
same client connection. Changing Project or client clears retained content;
disconnect and authorization failures remain explicit unavailable states.
Project memory lives on every Project's Overview. Navigator is one
host-owned conversation. By default it opens as a primary thread in the main
workspace stage at every window width, and leaves the sidebar and icon rail in
place. Navigator opens from the icon rail, the account menu, the command
palette's Open Navigator, or its chord; the rail icon, the chord, or, with a
conversation, Close return to the active thread underneath without changing the
active Project or thread. While it or any other page covers the workspace, no
thread's row in the sidebar is marked as the one on screen: the rail marks the
page. In addition, Navigator can be added as a tab inside any thread's side dock
(directly from the [Add tool menu](workspace-presentation.md#side-panel-tabs)),
automatically binding that thread as Navigator's context chip (`pageThread`) so
Navigator receives the thread's context without leaving it. The account menu
shows the Navigator row in every window that has a Navigator, before a model is
chosen too: Navigator then asks for a model and saves the choice as its default
model, and it never picks a model itself. It shows the conversation with the
text thread workspace, so a reply streams, renders as markdown, shows its tool
activity and can be stopped. Opening Navigator is what creates the conversation,
if the host has none, and puts it on the configured model; the composer names
that model and offers no other, and **Change model** opens the setting. Its head
holds its chosen avatar, which opens the Avatar setting, its name, read replies
aloud, Change model and Close, and the caret starts in the composer. It stands in
the window's top row as a thread's does, before the first message too. Closed, the
main workspace surface only hides: its conversation keeps following a reply
still on its way, and it opens again where it was, the draft in its composer
included. The thread menu is not offered, because Navigator's conversation is
not one to file, move or hand off. The head says which model the host has it on,
and when a reply is on its way. Before anything is said, the main workspace
shows what goes on at every computer the window reaches, **Needs you**,
**Working** and **Finished**, each a list of threads that open where they are,
with **Show all**, which opens the Agents page. With none of them it says so.
Once the conversation has begun the same facts stay with it in a short form, and
nothing is shown when nothing asks and nothing works. Its rows and counts are
Active work's own, a finished thread whose reply asked something under **Needs
you** included, so Navigator, the Agents page and the Inbox never disagree. A
group that has more rows than it shows says how many are left and opens them.
These are the facts the window already reads for the Agents page, drawn by the
window. On Zen's desk each asking thread on this computer also offers **Pin**,
which puts it on the desk as a thread card through the desk's own pin, unless it
is there already. A person hands Navigator a thread by typing `#` in its
composer, which offers the threads any composer in this window reaches. When
opened as a thread dock tab, Navigator's composer shows a chip naming that
thread; the next message carries that thread as a `#thread` mention unless the
person removes the chip, which stays removed until the dock binds a different
thread. Zen, Settings and pages over the workspace offer none, and a Settings
page or a Project is not offered: the mention names threads only (maintainer
decision, 2026-12-01: chip, sent unless removed). Navigator's model also looks
for itself: its turns carry the read operations of `octant_threads`, so asked
what is running, waiting or stuck it lists the open folder and checkout threads the
window reaches, in every Project, and reads one (maintainer decision,
2026-11-30: following and steering every agent is what Navigator is for). The
rule for what it may see is in [Architecture: thread bindings](../architecture.md#one-thread-and-its-bindings). A turn is an ordinary text
turn on that thread. Navigator changes nothing by itself; it asks. Told to nudge
a thread, stop one, or change how the app looks or behaves, it raises a card
above its composer with the thread and the exact message, or the setting with
its value now and the value asked for. Asked to start work, the card names the
Project, the new thread's title and its first message, and the thread starts on
the model and access level a new thread in that Project gets. One card may start
up to four threads; one confirm starts them in order, a thread that cannot start
is named with its reason while the rest still start, and nothing is retried.
**Send**, **Stop thread**, **Start thread** or **Change setting** does it as the
person; **Decline** ends the ask (maintainer decision, 2026-12-01). The settings
it may ask about are the ones for appearance and thread behaviour; for access
levels, limits, providers and grants it opens the Settings page instead. Asked
to show a thread or a Settings page, Navigator opens it in the window at once,
with no card, stepping out of Navigator's workspace view to show it. The window
follows the host's tool approval notices for both proposals and open requests.
While visible, it checks every 30 seconds to recover a missed notice. Above the
composer a **Following** list names the threads this window's confirmed cards
started or messaged, the newest eight, each with its state from this computer's
active work in the Board's groups and words (or Finished once it is no longer
listed) and opening on a click. **Report back** sends, as the person's own turn,
a fixed request for a report on them; **Clear** forgets the list, which a host
restart also forgets. Navigator takes no turn of its own to report (maintainer
decision, 2026-12-01: a following list and a report the person asks for). The
command palette opens on Zen's desk as it does in the workspace; a command that
acts on the workspace, such as opening a thread or a page, leaves Zen first, as
Navigator showing a thread does (maintainer request, 2026-12-01). Inside Zen the
chord and the palette entry open Zen's Navigator panel, which shows the same
conversation once Zen has bound it to the space (maintainer decision,
2026-11-30). Zen is a separate presentation aggregate inside the same window,
not a split-tree tab and not a fourth authority mode. Zen is a bundled plugin
that is on by default. While it is off, the Zen keyboard chord does nothing, the
account menu has no Zen row, the command palette has no Zen entry, no Pin in Zen
or Add to Zen action is offered, the recovery banner is hidden, and a Zen that
was open closes back to the workspace; the host refuses the Zen routes and the
assistant gets no Zen tool. Turning it off deletes no layout, background, focus
zone, or event, and app backgrounds keep working because the built-in background
catalog is shared with them. Zen's Add terminal offers the window's checkout Project
as "This Project" ahead of the checkout threads that can open one; choosing it
starts a Project terminal and pins a card that names the Project and the
terminal, never a thread. The same list names the Project's running terminals
this space does not already show, each with where it was opened (another window,
a paired device by name, or this window); choosing one pins a card onto that
shell and starts nothing. The card is a window onto the shell and grants
nothing: a card naming a terminal this window cannot reach is refused. Closing a
card never stops its shell; the card's Stop terminal does. A card whose shell a
host restart ended says so, to a window that may still use the Project's
terminals, with a **Restart terminal** button: one click starts a new shell at
the Project's root through the ordinary start and pins it in the ended card's
place; a refused start leaves the card as it was. Authority, lifecycle, and the
journal record follow the [Project terminal
rule](#project-and-provider-terminals). A checkout Project's saved actions (Run,
Test, Dev) are in the active thread's header and on the Project's own page (see
[Shell grid and thread
header](workspace-presentation.md#shell-grid-and-thread-header)), and entries in
the command palette's Actions group. Their menu also holds where the actions run
("Run in") and the task's Worktrees setup. Where to run is offered only when
there is an action to run. Worktrees setup is always found under **More Git
actions**, which the branch's name opens in Environment. The Project overview's Actions section
edits them and offers suggestions the person confirms. Choosing one previews its
actual folder and branch, then starts a dedicated run beside the task. A checkout
thread defaults to its active checkout; the Project folder and approved extra
folders remain explicit choices. Output, exit status and Stop stay in the action
dialog; Open terminal explicitly opens Zen. A run a host restart ended offers
**Review and run again**, which reads the action's preview afresh; Run action
stays the person's to press. A lost reply is never retried automatically (see
[Project actions](code-worktrees.md#project-actions-hooks-and-worktree-setup)).
Add browser likewise offers the window's folder or checkout Project as "This Project":
the dock names the Project, never a thread, and shows that Project's own page
under the Project browsing context rule in the same section.

## Project hooks

A bound folder or checkout Project's settings offer **Hooks** in its local window.
The person can name, enable and edit ten hooks. After-turn hooks run on a turn
with recorded file changes and can run a check or send a prompt. Manual checks
offer a **Run** action in the current thread. In checkout threads, before-commit checks
can report failure or block the Commit action in Octant's Git panel. Settings
explains where checks run, that Plan skips them, and that shell commits have
their own lifecycle. See [Project hooks](code-worktrees.md#project-actions-hooks-and-worktree-setup)
for the host's execution and authority rules.

## Board survey

The **Board survey** part of a checkout Project’s **Coordinator and workers** row
designates an existing thread of that Project, shows its current proposals and
offers versioned approve/decline decisions. The row stands open while a
proposal waits (see [Navigation and Projects](#navigation-and-projects)). Proposal review keeps the exact intent and Project
fixed while reusing the ordinary provider/model, checkout and access controls.
The final action says **Approve and start described task**; only confirmed
creation sends the intent through the normal first-message path. Refused or
uncertain replies retain the submitted task identity for inspection, with no
automatic retry or provider turn. The host's journaled creation admission and
the window's retained identity prevent another approval across windows, review
close/remount or reload while the outcome is unknown. A fresh pending proposal
or missing task never releases it. Only confirmed creation or a newer host-proven
precreation failure allows progress; an explicit retry reviews that new version.
A disconnect disables decisions until the
current host state has been refreshed. Resulting tasks remain reachable from
approved proposals. See the [board survey rule](coordinator-threads.md#coordinator-and-planner-threads).
Every worker proposed by a [board survey coordinator](coordinator-threads.md)
needs approval. Proposals appear here and in the coordinator’s own thread.

## Local-server ownership

Local-server stop authority recognizes live terminal descendants by a host process
snapshot and the tracked shell's process identity. An exited shell, a reused PID,
or missing ownership evidence leaves the listener classified as a leftover and
requires confirmation. Editor provenance labels alone never grant stop authority.
The start screen's Running services card applies the same rule and lists both
kinds, labelling the leftover; it adds no authority of its own.

## Verification

- Navigation, Projects, mode boundaries, and content opening are covered by
  `apps/web/src/App.test.tsx`, `apps/web/src/App.workspace.test.tsx` and
  `apps/web/src/shell/ShellFrame.test.tsx`.
- Pane ownership and layout authority: the workspace policies in `packages/domain/src`
  and shell commands in `apps/server/src`; extend the closest behavior test.
- Content references and retained image drafts: `apps/web/src/shell` and its
  navigation tests; verify refused opens and pane/context changes.
- Dock and device changes: the relevant dock-module tests plus host permission
  negatives and native/device verification where the lifecycle changes.
- Render changed interactions at the affected window sizes, including keyboard
  navigation and unavailable states. A documentation-only consolidation needs
  consistency and link checks; it is not evidence of fresh rendered QA.

## Inline questionnaires

An agent can ask for related decisions through the app-owned `ask-user` tool in
every thread. A questionnaire belongs in its originating thread, with
one card containing up to four questions. A provider's own question set (Claude,
Codex, OpenCode, an ACP session form) arrives as the same one card answered
once, in every app: the desktop and remote browser thread, and the phone
(maintainer decision, 2026-11-28; the per-provider mapping is in [Provider
question sets](provider-runtimes.md#provider-question-sets)).

A text, folder or checkout lead can collect files with written answers through
the managed question tool. Octant Harness calls it `ask-user`. An external
runtime that carries Octant's tools calls it `octant_ask_user`. The
[provider mappings](provider-runtimes.md#provider-question-sets) describe
which sessions can offer it. Desktop, a Full paired browser and a Full paired phone show the
available kinds beside each answer. The same controls work for **Other…**.
On desktop and web the written field also accepts pastes and drops.
A screenshot or file stays with its question when moving through the set,
reopening it or retrying a refusal. Files live in the form's in-memory draft,
separate from the composer. Reloading a window or quitting the app clears
that draft. Only the supplied files go with **Send answers**. **Send text
only** explicitly omits them.

The submitted summary shows the files Octant accepted for each question.
Provider-native forms, child and secret questions, approvals and
Canvas choices keep their existing transports. A client without file
support can still submit text. See [question contracts](host-protocol.md#question-and-questionnaire-contracts).

A pending question or approval, the `ask-user` card or a provider's own, stands
in the stack of cards that ask directly above the composer in every thread, outside the transcript, so a long reply never carries it out of view and
the answer sits where the person types (maintainer decision, 2026-11-24). The
reply that asked keeps its waiting status in the transcript, and an answered
question's summary stays there. The composer is not the answer field: the card
keeps its own written-answer field and Submit, and the composer keeps queueing
messages. Each option shows its number, and pressing 1–9 while focus is in the
card picks that option as a click would; in a questionnaire the keys act within
the question that has focus. A key never sends, and digits typed into a text
field stay text. It creates no Canvas. More than four decisions belong in a
Canvas [choice block](canvas.md#choice-block), which has no question limit; the
tool's description tells agents so. The card is one of the [cards above the
composer](../../DESIGN.md#cards-above-the-composer): its kind is a **Question**,
a provider's single question that offers no choices an **Input**, and one that
asks for a secret a **Sign-in**. How the card looks is owned there. Each
question offers one choice or several choices; a limit on several is said under
the prompt. Where the question takes a written answer, a last **Other…** row
opens a field, which closes again when left empty. Writing there stands in for
the question's choices, and choosing an option clears what was written.
Recommendations are marked and never preselected. A person can add a comment
alongside their choices by default, from **Anything to add?**.

A set of several questions is answered **one at a time** or **all at once**
(maintainer request, 2026-11-29). One at a time shows a single question with its
place in the set, **Back** from the second question on, and **Next**, which on
the last question is **Send answers**. All at once stacks every question, says
how many are answered, and ends with **Send answers**; the questions scroll
inside the card, so Send stays in view. A switch on the card changes between the
two, and the choice is remembered on the device. Until the person chooses, the
card shows one at a time for more than two questions, in a phone-width window,
or when the stacked card would take too much of the window's height, and all at
once otherwise. Back and Next reach every question. Answers are kept across
Back, Next and a change of layout, and Send answers is enabled only when every
required question is answered. Back and Next move focus to the new question's
first option and announce its place politely. They have no keys of their own:
the number keys answer the shown question wherever in the card focus is, a key
never sends, and Enter on a field never sends. A Canvas form is a page and
always shows every question. No question path cuts choices: every one shares a
ceiling of twenty, and a provider that offers more is refused. A provider-native
form can explicitly omit this field when its protocol cannot return a comment;
the host refuses a supplied comment for that exact ask.

Choosing an option only edits the draft. **Send answers** submits the complete
set once; the host validates question and option identities, required answers,
and selection limits before settling the request. Empty selection is allowed
only when the question explicitly permits zero choices. A submitted answer
from another window settles the same request; a stale or duplicate answer
cannot replace it. Validation and delivery failures keep the draft available.

Unsent questionnaire choices, written alternatives and comments stay in memory
on their source screen while navigating through Home, Inbox or another thread,
and while deferring and bringing back the same request. Another window does
not receive or overwrite them. They are bound to the exact request and question
definition; settlement, cancellation, replacement or recovery invalidates them.
Closing or reloading the app screen drops these drafts. They are never journaled,
exported in diagnostics or submitted by restoration.

In the full-screen terminal (`octant agent`) a folder questionnaire is answered in
place (maintainer decision, 2026-11-22). Line mode (`--plain`, or a terminal the
screen cannot use) does not show folder provider requests; answer them in the app
or on the full screen. The request panel shows one question at a time with its
numbered options, labelled recommendations, and descriptions. The person types
option numbers, `0` where the question allows no choice, or a written
alternative where the question allows one. A written alternative that is itself
a number starts with `=` (`==` for a literal leading `=`), because bare numbers
choose options. A line the question cannot accept is refused and the same
question is asked again. After the last question the terminal asks for the
optional comment, as the app's form offers one, unless the ask refuses a
comment; an empty line sends without one. Earlier answers are kept only in
memory and only for that request. The terminal then submits the complete
response once, through the same authenticated folder request route the app uses,
and the host validates it as it would an answer from the app. A refused
submission starts again from the first question. If the terminal cannot read the
request's definition, it does not offer the request at all. A folder question that
asks for a secret is answered in a masked entry, as the app's field is
(maintainer decision, 2026-11-22): the composer gives up focus, what is typed or
pasted is never drawn (the panel shows only how many characters), and Enter
sends it only as the command's `secretAnswer`, after which the terminal drops
it. It never reaches the composer, a draft, the transcript or a note. Line mode
does not take one. A folder approval that changes the thread's level shows, as the
app's card does, the whole plan the agent hands over and then the level it moves
to. A long plan scrolls and never pushes the answer line out of view. A checkout
approval is answered with y or n only when the host lists it as one tool call
(`approves: "tool-call"`). The pending list does not carry a checkout plan, so an
approval to enter or leave Plan, or one from a host that does not say what it
approves, shows its summary and asks the person to open the thread in the app,
where the card shows the plan and the level it moves to; the terminal sends no
answer for it.

Submitted questionnaires collapse into an expandable, readable summary of
the questions, selected labels, written answers, and comment. The journal
keeps the definition and response so the summary survives reopening. Expired,
cancelled, and recovered requests cannot resume a dead provider session.
Answers convey preferences within existing thread authority and never grant
permissions. Credentials continue through the credential request mechanism.

The tool carries a bounded typed `questionnaire` alongside its existing prompt.
For example, `{ "prompt": "Choose the exports", "questionnaire": { "questions":
[{ "id": "formats", "prompt": "Which formats?", "selection": "multiple",
"options": [{ "id": "pdf", "label": "PDF" }, { "id": "md", "label": "Markdown" }] }] } }`.
The existing answer channel carries a versioned JSON response with question
IDs, selected option IDs, optional written alternatives, and a comment. The
tool returns the decoded response to the model. This keeps the existing
authenticated, thread-scoped answer routes and one-use request identity.
A provider's own question form is mapped to this questionnaire by its adapter,
and its one answer goes back in the provider's own shape; the questionnaire
capability uses the provider-neutral app tool boundary.

A waiting questionnaire is found from everywhere a person looks for what waits
on them. A Needs you, Inbox or Home row shows the first question and says how
many wait, and offers only **Answer…**, so the set is answered whole on its own
card; a folder agent's own set and a subagent's set are counted the same way. A
sidebar row whose thread waits says **Needs you**, and its tooltip and
accessible name say whether it is a question or a permission. The phone shows
the same one card in folder, native-harness, text and checkout threads, keeps its
unsent draft in memory per request while the person leaves the thread and comes
back, and its rows say **Input** for a waiting question. On the phone a set of
several is one at a time until the person chooses **All at once** on the card,
which the phone remembers (maintainer request, 2026-11-29; detail in [Thread
view](thread-view.md)).

A checkout task's **Worktrees** control (an entry of **More Git actions**, the menu
that the branch's name opens in Environment, and
an entry of the header's More menu when the Project has saved actions) opens its Setup tab beside
that task, including a selector for its child checkouts. It shows the reviewed
command and relative folder, bounded output, exit result, Retry, Cancel and
explicit Skip. The Project overview's Actions list lets the person review and
designate one automatic worktree setup recipe. See the owning
[worktree setup rule](code-worktrees.md#project-actions-hooks-and-worktree-setup).

The same dialog's **Agent copies** tab controls the parent task's source for
future children. **Committed revision** is the default. **Review current edits**
captures a preview with base revision, snapshot identity, tracked changes and
eligible untracked paths; **Use this snapshot** is the separate enabling
choice. It shows the selected source and an actionable stale-source refusal.
Existing children retain their recorded source. The rule belongs to
[checkout child workspaces](agent-runs.md#delegation-and-managed-child-runs).

## Presentation

Workspace presentation—the shell grid and thread header, content tabs, sidebar,
icon rail, right dock and bottom panel, side panel tabs, Environment, Browser
toolbar, Board, Zen, Review, What's new, guided tour, keybindings, terminal
actions, scrollbars, and quitting—lives in
[Workspace presentation](workspace-presentation.md).

## Renderer startup and read budgets

The packaged desktop has a fixed, one-file launch bootstrap that imports only
launch-role admission. The host-owning main, Canvas prototype host, terminal
launcher, and Nightly client are separate fixed one-file runtimes and load only
after that role is selected; Stable does not ship the Nightly client, and
packaging refuses undeclared desktop JavaScript chunks. Canvas role admission
awaits its runtime load and pre-ready storage, scheme and Chromium-switch setup;
the runtime then schedules page startup after Electron ready without holding
entry evaluation open. The containment smoke exercises that same role-selecting
entry and separate runtime. The launch window does not wait for its host: the
desktop starts the host, generates the window's capability, constructs the
hidden `BrowserWindow` and loads the renderer's main entry while the host
starts. The page loads with no host address. The window shows at its first
paint, an opening state drawn with the remembered theme. Window-authority
registration, after host readiness and bridge projection, still comes before
any renderer request reaches the host. Until it succeeds the preload holds every
bridge request, the main process cancels every HTTP and WebSocket request the
window starts (other than to a development page's own server), and the renderer has no address to send to. Registration
releases the window with the host address and the renderer then draws the app;
a host that never starts, or a registration that fails, refuses the held
requests and the renderer shows the start failure, having sent nothing. Closing
the held window ends its opening there and then, so a Dock click afterwards
opens a new window instead of waiting on the one that was closed. A held page
whose renderer dies is reloaded, still held, under the same budget as a later
renderer crash (two in a minute); past that budget the window closes, so a dead
page is never registered. Once the host runs, Electron preconnects the
renderer's loopback origin beside the
registration. Menu-bar activity and fleet refresh start once the window is both
shown and registered, instead of delaying first paint. A window opened after
the host runs is registered before it is built.

The renderer defers code and styles used only by workspaces such as Browser
and Canvas until they open, and the sidebar's search results until the first
search. The embedded Browser page (its picture, accessibility mirror and text
input) loads when a page is first shown, and the paired-device control client
on its first call; a page that cannot load says so in its own slot, with
Retry. Shared shell controls keep their styles in the initial load. The command palette uses the Settings page labels from the shell.
The Canvas contract (`packages/contracts/src/canvas.ts`), which holds every
block and definition schema, loads with the Canvas client and views, never at
start-up: the card and comment schemas the window decodes at start-up live in
modules of their own, and the host export's schemas and assembly load with the
first export. `bun run renderer:check` fails when the contract is in
the first load (maintainer decision, 2026-12-20).
The same check keeps the full automation contract off the first load. Browser
grants and thread receipts read the routine id, name limit and scheduled
triggers from `automationSchedule.ts`. The command, run and event schemas load
with the clients and views that use them. It also keeps off what holds a
background clear of a quiet Home's words (`home/homeGround.ts` and its
stylesheet): Home's outline shares only the page's columns (2026-12-28).
Settings loads the full registry of controls and search terms when it opens.
Continue on phone and Continue elsewhere load their dialogs and read paired
devices only when chosen.

The renderer's first load has a byte budget, recorded in
`scripts/initial-renderer-budget.json` and enforced by `bun run renderer:check`
in CI. The budget counts the static graph Vite loads for `index.html`: the main
entry is at most 1,551,242 B, the initial CSS at most 664,204 B, and the initial
JavaScript and CSS at most 1,196,000 B after gzip level 6. A change that grows
any measure past its budget fails. The budgets are a fixed ceiling: a change
that shrinks a measure leaves the recorded budget as it is, and the bytes it
frees stay as headroom any later change may use (maintainer decision,
2026-12-09). Raising or lowering a budget is a maintainer decision (maintainer
decisions, 2026-11-23 to 2027-01-02). Features load their own views on first use
before a raise is asked for. The budgets are exact bytes with no margin for
measurement noise, because the same source measures identically on macOS and
Linux with Bun 1.4.4.

Host list and thread reads have their own budgets, recorded in
`scripts/scale-budget.json` and checked in CI by the `threadLists.scale` smoke
on a seeded store of 6,000 threads. It has 2,000 threads without a folder,
2,000 with a folder grant and 2,000 with a checkout. Thirty percent are
archived. The fixture includes long transcripts and 28 live runs.

The test covers navigation, archived pages, individual threads, recent turns,
checkout operation events and the phone’s inbox and bounded thread list. It
checks response bytes, SQLite statement counts and query plans with and without
planner statistics. Measurement keys remain stable across upgrades. A renamed
table changes the SQL fingerprint. Verify that the query still uses the same
operations and indexes before updating the recorded plan. The scheduled
`scale-evidence` job in [Maintenance](../../.github/workflows/maintenance.yml)
reports wall time. It never gates a change (maintainer decision, 2026-12-13).
Only the maintainer raises a budget; a change that exceeds one fails until the
maintainer approves the new value (maintainer decision, 2026-12-13). A raised
budget is set to exactly its measured value (maintainer decision, 2026-12-14).

Each of these reads also records the plan of the read-position lookup
(`SELECT thread_id, read_through, marked_unread FROM
thread_read_position_projection WHERE mode = ?`), a search of
`thread_read_position_projection_mode_idx` with and without planner statistics.

A change that lowers a measure may lower the budget in the same change.

The smoke also checks that the checkout and folder bootstrap and navigation reads and
the phone's combined list each run fewer statements than they list threads. The
host keeps decoded thread and Project rows between reads, so a list read decodes
only what changed.

The phone's combined list uses one text runtime query, folder navigation
and the same authorized checkout rows for navigation and board facts. The host
checks checkout recovery and current pull request facts. Projects sharing a
root can share one Git observation within a read. If no repository connects,
the pull request snapshot needs no host-wide thread scan.

Runtime work and linked issues use indexed lookups for the requested thread ids.

These full-read budgets still apply when a client can
[refresh changed rows](host-reads-and-commands.md#sidebar-navigation-reads).
The refresh benchmark follows 28 active turns with one window and one phone.
Report host thread time against 10 percent, window parsing and decoding against
100 ms per second, and the full combined list median against 50 ms on Node
and 70 ms on Bun. These are performance targets, not wall-clock CI gates.

The folder read checks the latest turn and pending requests for each thread. It checks
Project and provider authority before returning a request, skipping the Project
read when there is no request. The checkout board reads runtime work, history heads,
follow-ups and outside-content marks in batches for the listed threads. The
shared pull request snapshot batches the histories of all eligible threads
across windows. These budgets cover the seeded store. Threads with pending
requests, new history or outside content can need additional reads.

The sidebar's thread list draws only the rows in view and six either side
(maintainer decision, 2026-12-14). A run of more than 40 rows, one of the list's
groups or a Project's list, is windowed on the sidebar's own scroller. The open
thread, the focused row, their neighbours, the run's first nine rows and its
last row stay mounted, so the arrow keys, Tab, Shift+Arrow and next and previous
thread step from any of them to the row beside it, a focused row keeps focus
while it is scrolled out of view and back, and `Mod+1` to `Mod+9` open the same
rows wherever the list is scrolled. Each drawn row is a list item that carries
its place in the whole run (`aria-posinset`, `aria-setsize`), so a screen reader
still hears the length of the list. A Shift-click selects only the drawn rows
between the two it joins; the sidebar's search still reads every thread, drawn
or not.

The shell's commit fan-out has ceilings measured over 1,500 listed threads
(2026-12-14): an unchanged list commits the sidebar, chrome, readers and dock
tool no more than zero times, and one changed row commits the sidebar once. The
thread pane re-renders on any revision bump because the app passes it inline
callbacks. The test stops at 1,500 rows because, when it was written, the
sidebar mounted every listed row and the jsdom renderer ran out of memory at
6,000. This is narrower than
the target of zero commits for every surface over 6,000 rows: the thread pane,
transcript, pane header and dock still commit once per unchanged refetch,
until the callbacks the app hands the pane are stable. The maintainer accepted
the narrower ceiling (maintainer decision, 2026-12-14).

The window build marks every `Schema` call pure and treats every workspace
package's `src` as free of import-time side effects, so the package barrels do
not pull whole files into a load that needs only one export. The rule applies to
the renderer build only — server and desktop bundles read `package.json` — and
it is a contract on the packages: a package module the window imports must not
run work at import time. Entry scripts that do, such as the CLI's, stay out of
the window's graph.

The sandbox restrictions notice and Settings share one poll per client and
scope while the document is visible. A successful change publishes the host's
snapshot immediately. An older in-flight read cannot replace it. The last
subscriber stops polling and cancels any outstanding read.

Text navigation shares one in-flight read between timer and Machine invalidations,
with one pending follow-up for notices received during that read. Hidden windows
hold invalidations until visible. Reads have a ten-second deadline and are
cancelled when their controller is replaced or unmounted; failure keeps the last
authoritative facts. This bounds snapshot decoding as well as transport work
without delaying transcript frames or dropping the final navigation refresh.

## Human file editing

**Human file editing.** Folder previews of ordinary UTF-8 text and Markdown use
the shared embedded editor and a Project-confined source read/save route for
a local window or a device the host's own person paired (maintainer decision,
2026-11-12). Full source, physical identity and revision are checked
independently of preview chunks; no agent write authority is added.
Draft recovery remains on the client. A checkout thread keeps its authoritative file-helper
save path for text. [Workspace: File editing](#file-editing) owns
source restrictions, recovery, conflict comparison, reviewed workspace
replacements and selection-to-agent proposals.

## Renderer

**Renderer (`apps/web`).** One React application served to the desktop window
and to authenticated remote browsers alike. It talks to the server through
`@octant/client-runtime` and never holds authority of its own. In development
Vite serves it with hot reload; in a packaged build the server serves the
built assets. A paired browser mounts the remote shell rather than the desktop
workspace: the same thread workspaces, driven by the
ordinary product clients over `createRemoteProductFetch`, which carries each
request on the device session and never presents a window capability. The
desktop's window-bound sidebar, dock, and Settings are not served remotely;
a checkout thread there opens its Files beside the thread instead, where a device
the host's own person paired at Full edits and saves as a window does and any
other session reads
([Workspace: Files in a paired browser](#files-in-a-paired-browser)).

A window keeps one request open for each thread it shows, for the turn that runs
in it and for the files beside it, and a browser engine opens at most six
connections to one address. Three threads side by side would take them all, and
every click would wait. The desktop app lifts that limit for this computer's own
address and for no other (`apps/desktop/src/hostConnections.ts`). **Today:** a
browser keeps it.

## Local client context

**Local client context.** Shared product state is host-owned; window bounds,
panes, focus, scroll, and unsaved drafts stay client-context state. The local
trust class is "holds a secret only the host's OS user can read", not "is on
loopback". Loopback plus an admitted
Origin says nothing about who is calling: another OS user on the same machine,
an `ssh -L` forward, a proxy that rewrites `Host`, or a local service account
all arrive that way, and a forged `Origin` header costs a non-browser caller
nothing. The secret is the desktop bridge secret, which the host owner projects
into the owner-only runtime directory. Electron windows and every CLI command
(`octant agent`, `octant agent mcp`, `octant listener`, pairing, `octant web`) present it on the
`/api/desktop/*` routes. A browser gets a session only through a one-time
launch token: the launcher (`octant web`, `octant web --dev`, or the desktop's
"Open in browser" action) mints it through `/api/desktop/launch-sessions` with
the bridge secret and opens a URL carrying it in the fragment. `octant web`
sends the secret only to the host that this OS user's owner-only host receipt
names (same address and instance), never to an endpoint that merely answers
`/health`, because another OS user can bind the port while the real host is
stopped. The token is
single-use, expires after five minutes, and is bound to the renderer origin it
was minted for, which must be one this listener serves (below). The renderer
strips it from the address bar with a history replace before it exchanges it at
`/api/shell/launch-session`. A link pasted into the tab that asks for one changes
only the fragment, so the page takes the token without a reload; a tab that
already has its session strips it and keeps the session; an exchange from any other origin, or with no
Origin, is refused and burns the token. `/api/shell/local-session` never mints
authority: it only refreshes a capability the tab already holds (so a reload
keeps its session) and answers 401 otherwise. Typing the host address by hand,
reopening a tab after the host restarted, or opening a copied tab therefore
shows "Open Octant from the desktop app or run `octant web`" instead of the
app. Electron, ordinary browsers, and Vite still read the same Machine-owned
Projects, threads, settings, and journal; a Vite renderer qualifies only when
the host was started with its origin in `OCTANT_WEB_URL` (the desktop dev loop
and `octant web --dev` set it for the host they start), and `octant web --dev`
mints its token for that origin. The context id scopes window-local presentation
and guards against accidental cross-window commands, but it is not a separate
Machine or durable authentication epoch. The packaged renderer additionally
proves its native renderer identity for desktop-only integration. When the host
instance changes, Electron re-registers every live Project window, replaces the
main-process authority and renderer identity, and publishes the new capability
so the renderer rebuilds its clients before snapshot recovery. The loopback
transport still validates the actual Host header, rejects non-loopback origins,
and removes process-local registration when its owning client closes. The
listener admits only its own loopback origin (under any loopback name), the
packaged renderer, and the development renderer origin named by
`OCTANT_WEB_URL`; a page on any other loopback port is refused before dispatch
and gets no CORS grant, because agents start local dev servers whose pages the
person opens in an ordinary browser. The listener never reflects a non-loopback
web origin into local authority. One residual window remains: the launcher
hands the token URL to the system browser as a process argument, which another
OS user can read for the moment that process runs, and the token is valid until
the browser exchanges it. The renderer holds the matching
line before its first request: a launch address that is plain HTTP to a
non-loopback host is refused with an explanation and never used.

**Open Octant over SSH** (maintainer decision, 2026-12-23). Each launch
requires the person to choose the reviewed remote account's Octant
permissions again from the local window holding that live
[SSH attachment](hub-and-spokes.md#ssh-only-devbox-sessions). The controller
must still own the forward on the target's exact `127.0.0.1` port. Its own
listener and configured renderer origin are reserved. The controller checks
the window capability, attachment, registration, host-key binding and
forward again before returning a result. A changed or busy port leaves
ordinary SSH use available.

The fixed SSH operation uses the target's existing Linux `/usr/bin/python3`
in isolated mode. It checks the login, installation owner, private host and
owner receipts, instance, control endpoint, process start and loopback health.
For a temporary runtime it also checks the session ID and supervisor PID.
Linux `/proc` must show that the recorded process owns both the listener and
the accepted connection. Only then can the operation send the target's
owner-only bridge secret on that same connection to
`/api/desktop/launch-sessions`. It follows no redirects, checks the owner
and health again, and returns only a fresh, single-use token. Missing proof
or an unsupported target refuses the launch. No pairing or adoption follows.

The desktop opens the exact loopback address with the token in the fragment
in a fresh, in-memory browser partition. A previous visitor to the same
port could have left a service worker or stored state in an ordinary browser
profile. The handoff never falls back to such a profile or adds credentials
to the copied address. The usual launch exchange, fragment removal and
origin checks apply. Detaching closes this attachment's browsers.

Requests that send the window capability set
`redirect: "error"` so a later hop cannot carry the header to an address the
parser never judged.

## Desktop notifications

A thread the person is not watching raises one notification per event. A thread
behind Home, Settings, Zen or any other page that covers the panes is not
watched: it notifies, counts on the badge and the Inbox, and stays unread until
the page closes on it. There are six
reasons: a finished turn, an approval, a question, a due follow-up, a failed
turn and a usage-limit stop. The last two take the place of "Turn finished" for
the same thread, so one event makes one notification. Their words are fixed:
"Turn failed" and "Usage limit reached", with the thread title and, for a
limit, the time until the reset the host named. A notification never carries a
provider's error text, because a banner can show on a locked screen.

The host says a turn failed; the renderer never infers it. A thread's
navigation row reports a failed latest turn until a retry or a later turn
replaces it. A text thread counts an attempt whose outcome is failed; a folder thread counts a
failed turn unless a host restart cut it off (journaled failed with the
category interrupted, which text and checkout threads call interrupted); a checkout thread counts a
failed provider turn. An interrupted, cancelled or completed turn, and a turn a
fork or branch copied from its source, report no failure; nor does a text
turn an edit replaced, even once the edit was rewound. A snoozed or put-away
thread raises neither stop. A text or checkout stop raises only while the thread is
unread, as the "Turn finished" it replaces does; a folder thread's finished turn
counts once the host reports its position, and a host that does not leaves folder threads
quiet. Every row names its stop: the text attempt, or the folder or checkout turn.
A retry or a later turn that stops again names a new one, so it is announced
even when no read saw the thread running in between. Each client remembers on
its own device which stop it last announced, or showed in the thread the
person was watching, per thread, so a standing stop is announced once per
client, not on every window load.

**Desktop notifications** (its row **Banners and sound**) on Notifications
decides how every notification reaches the person on this device: **Banner**,
**Sound**, **Banner and sound** or **Off**. It is kept on this device only,
never on the host. The desktop app starts at Banner: approvals and questions
carry the system sound, and the rest are quiet. A browser client starts at Off,
which shows nothing. In a browser, choosing a mode with banners asks the
browser's permission from that click; the browser's own banners then show while
the page is not in front, one per thread, and the tab's icon carries the waiting
count the dock badge shows in the desktop app while the mode is not Off. A newer
banner for the same thread replaces the older one and still alerts. A browser
that refuses to construct a banner (Chrome on Android shows them only from a
service worker, which Octant does not register) is remembered on that device,
and the row says Banner shows nothing there while Sound still works. Banner and
sound, and Sound, play Octant's own two sounds, shipped with the app
(`apps/web/public/SOUNDS-LICENSE.txt`): one for a finished turn and one for
anything that needs the person. Each plays at most once per evaluation, whether
or not the window is in front, and a banner shown with them is shown silent, so
the system sound never plays on top. A browser plays sound only after the first
click or key press in the page. Off shows no banner, plays no sound and draws no
tab count.

**Show notices in the app**, off by default and kept on this device, shows an
event announced while the window is in front as a notice inside the window, in
the same fixed words, with **Open thread**, in place of a banner. It works in
every mode, Off included; the sounds still follow the mode. A finished turn's
notice leaves by itself; the others stay until dismissed, and opening the
thread any way closes its notices. The watched thread in a focused window is
never announced at all.

What each binding's first loaded thread list holds was already waiting when the
window loaded: it gets the banner an unfocused window always got, but no sound
and no notice, so a reload never chimes or stacks notices for a standing list.
Each binding sets its own baseline, so one whose first read failed and whose
retry loads later does not chime either.

No mode changes the Inbox, the dock badge, the jump, the sidebar's words or the
menu bar: they are not notifications. A stop counts in neither the Inbox's
number nor the dock badge.

## Desktop menu bar

The native menu bar keeps working with every window closed. A host problem comes
first, then **Needs you** and **Open Inbox** while any thread needs an answer.
**Bots**, **Open Octant**, **New thread…** and **Search threads…** precede
**Working** and **Finished since you looked**. Each group shows its count and at
most six rows. Empty groups disappear. Rows name the thread and its Project. A
wait says **Permission** for an approval or **Input** for a question, decision
or service offer when the host supplies the kind. Waiting and working rows show
the short age of the oldest request or current turn when known. Choosing a row
opens the thread, opening the window first if necessary. An offer stays with the
window that raised it. Only the thread can answer it.

**Bots** offers Navigator, the host's lead bot, while the host is running
and supports it. A workspace can report the same status as the rail in
words (needs you, replying, new reply or reply failed). Without a workspace
there is no status to show. A bot's status adds nothing to the thread count.
An identity reservation alone never supplies a conversation.

On macOS choosing Navigator opens a compact text chat under the menu-bar
icon. The local workspace opens in the background if necessary. Only that
workspace, following a menu pick, can draw this named blank panel. The panel
cannot navigate, redirect or open windows. It has no host credentials.
The workspace opens Navigator on the host's configured model, shows the
latest exchange with the same display masking and sends ordinary text turns
without attaching the current page. The usual composer send key applies.
By default Enter sends, Shift+Enter inserts a line
break, and Escape or losing focus closes the panel. Its separate draft stays
in the workspace until the host accepts the message or the workspace closes.
**Open in Octant** opens the same conversation, where the person can answer
cards and use the full composer. Model setup goes to Navigator settings.
Other desktop systems and a refused panel open the full conversation directly.

When all three groups are empty and the host is running, **Recent threads**
offers up to two shortcuts from the last focused local window. Visits in that
window come first. Its newest listed activity fills any remaining places.
Only currently listed active threads in enabled bindings and active Projects
qualify, including unfiled text threads. The shell keeps these display hints in memory
across window closure and drops them when the host changes. A shortcut still
opens through the window's ordinary authorized navigation. Search opens the
thread finder with the query focused.

On macOS the menu-bar item says when work is underway, how many threads need the
person, and, before either, that the host is in trouble. Hovering gives counts
without titles. A host warning names the problem at the top of the menu and
offers Provider Settings for a provider problem or redacted diagnostics
otherwise. Local host keeps status, browser access, applicable lifecycle
controls and diagnostics. Quit Octant retains active-work confirmation. The
status line and diagnostics describe the cause ("A provider needs setup", "A
provider stopped during a task", "The host did not answer"), from a category the
host's health answer carries; that answer is unauthenticated, so it never names
a provider. The diagnostics, which have no button, also name the page for a
provider that needs setup, Settings › Providers & Models (2026-12-28). A
provider whose check is still running raises nothing.

The roster comes from the host, not from open windows, so it stays current with
every window closed. The shell registers its own local-window authority for the
menu bar with the desktop bridge secret it already holds, replaces it when the
host instance changes, and revokes it when the menu bar goes; it reads exactly
what any local window could. It polls `GET /api/fleet-activity` with the host
probe (every 5 s while a window is visible, 15 s otherwise). Every activity row names its
`activitySource`:

- **Needs you** is the pending-requests read
  ([pending requests across threads](approvals.md#pending-requests-and-turn-decisions)): a folder request or
  any turn decision is `journal`; a checkout approval or question, or a text
  question, is `session`, the live provider session parked on it. A checkout thread's reach is per bound window and the menu bar's own window binds no checkout Project, so its
  checkout rows are the requests and decisions each local window with a persisted
  checkout binding could answer, read once per distinct binding since what a window
  can answer depends only on what it binds; a checkout Project no local window
  binds stays out. A
  waiting subagent, the agent's own approval, and a folder agent's own question
  are read the same way. The
  menu bar's window binds no Project, so its folder and checkout rows for them are the
  waits that each saved local window with a folder or checkout Project binding could
  open, whether or not that window is open now; a window bound to no Project
  adds none. A text thread's own approval is listed for any local window. Each parent is one needs-you
  row whose `activitySource` is `session`, and like every fleet row it carries
  the thread title, mode, Project name, state, time and optional wait kind,
  never the request text, the child's task, or its role. A thread that is both waiting and
  running is listed once, as needs you.
- **Working** is each binding's own navigation run state, the journaled fold the
  sidebar and board already use, so it is `journal`.
- **Finished since you looked** is the one state the host cannot know, because only
  the shell knows when the person last opened a thread. A thread that leaves the
  host's list between two successful reads finished; it stays done until the
  thread is opened in a window or from the menu bar, or runs again. A focused
  window showing the thread when it finishes never makes it done. A failed or
  truncated read changes nothing, so a lost host cannot fake a finish. Done rows
  live in memory and start empty with each app or host instance.
- `screen` is reserved for an agent CLI seen only in a terminal pane. The
  contract refuses it for needs you, it never becomes done, it never counts
  toward the menu-bar number, and its row reads "seen in terminal". No current
  producer emits it: Octant does not scrape a PTY or screen for agent state.

Each activity row's tooltip names its source ("read from the journal", "read from the
live session"). The menu bar raises no notifications; banners and the dock badge
stay with the renderer's attention signals. The dock badge counts the threads
that need the person (as the Inbox does), never a finished turn. A window
reports which thread it shows, clearing that thread's finished row and
signalling that the window can open a requested thread or destination.
The last focused window also supplies the mode, thread ID, title and optional
Project name for its two shortcuts. It can refresh labels and remove rows
while in the background. Both the preload and shell bound these labels.
Native display masking applies before shortening them. Identify a thread
in the menu by its title and available Project name. Keep the stored mode
for routing when the person opens the row.

[Fleet activity](approvals.md#pending-requests-and-turn-decisions) answers
a local window or a device the host's own person paired. Titles never enter
the public health response or redacted
diagnostics. Separately managed hosts retain their existing lifecycle
restrictions. Nothing here writes provider MCP or hook configuration.

Chromium's developer tools (View › Toggle Developer Tools and Reload, and their
shortcut) stay in development builds and in packaged Preview and candidate
builds, and are hidden in a packaged stable release, decided by the build's
version (maintainer decision, 2026-11-06). Octant Nightly hides them whenever
it is packaged.

View leads with **Show or hide the sidebar**, **Show or hide the terminal** and
**Show or hide Environment**, then zoom and Full Screen (maintainer request,
2026-11-29). Each sends one fixed command id to the focused window, which runs
its own action: the sidebar chord's, and the Terminal and Environment tool
buttons of the focused pane, so the menu reaches nothing a window could not
already do. The sidebar and the terminal have chords, and the menu shows the
ones the window reports from Settings › Keybindings (`Mod+\` and `Mod+J` by
default); Environment has none, so its item carries none. The menu shows a chord
without registering it, so only the window's own listener runs it and the action
never runs twice: on Windows and Linux a registered menu accelerator can fire
beside the page's listener. The View menu's Actual Size, Zoom In and Zoom Out
zoom Octant's window; while a Browser page has the keyboard, the page takes
their chords and zooms itself instead ([Browser
toolbar](workspace-presentation.md#browser-toolbar)).

On Windows and Linux, File › **Close** closes the window without registering
Control+W, as Quit there registers no Control+Q, so Control+W reaches the shell
(delete the word before the caret). Alt+F4 and the menu item still close the
window.

## Desktop context menus

Trusted top-level desktop windows may contribute a bounded native context menu
through the preload bridge: at most 160 entries, four submenu levels, and labels
up to 256 characters. Contributions contain presentation and opaque action IDs;
they cannot supply Electron roles, callbacks, paths, URLs, or native commands.
The shell returns the selected ID to the same window, which invokes its existing
renderer action and ordinary server authority checks. Dismissed, refused, closed,
or navigated windows select no action. Each window owns at most one contributed
native popup. Embedded Nightly page editing menus use the same native presenter,
with a separate main-only protocol and fixed Stable page editing commands. Their
host-issued menu identity captures an already focused standard field's
incarnation; current source, presentation, layout and native lease are checked
after metadata waits. Source retirement cancels the owned popup without closing
the Nightly window. No page labels, selection text or clipboard contents cross
that protocol. Keyboard invocation binds its paired user gesture to a host-issued
pending identity; main-only activation uses the current field's verified native
caret and actual viewport. Cleanup releases cannot activate it, and pending IDs
never reach the renderer. The supported subset and remaining clipboard acceptance
are owned by [Nightly's page editing menu rules](nightly-app.md#standard-page-editing-menus).

The desktop's own text editing menu uses Chromium's edit flags and
fixed native roles; embedded browser frames cannot contribute workspace menus.

## Default Projects and folders

An explicit `ensure-default-project` request provisions a reusable
**default Project** at `<default folder>/Work` or `<default folder>/Code`
on first use. The host marks it with the `default-folder` origin.
**No Project** instead selects a fresh [scratch folder](#scratch-folders).
The default folder is the
`defaultFolder` shell setting (`~/Octant` unless changed, always inside the
user's home, and stored by its real path when chosen; see
[host reads of a bound root](code-worktrees.md#host-reads-of-a-bound-root)), and artifact files
mirror under its `Artifacts` subfolder until a mirror setting says otherwise. It sits at the top of home rather than in
`~/Documents`, which macOS guards with a privacy prompt. The default folder Project is
always offered. Checkout threads have one choice, the `requireGitRepository` setting ("Require
a Git repository", off by default; maintainer decision, 2026-12-07). Off, a checkout thread may start in a
folder that is not a repository on a `plain-folder` checkout whose head is
`none`, and that includes the checkout default Project; every Git-backed feature
reports itself unavailable there rather than inventing a revision. On, both are
refused.

The setting was on by default until 2026-12-08, and Code settings are journaled
whole, so any save before then, first run's included, stored it as on without
anyone choosing it. The host turns such a stored value off once, at start. It
treats the value as inherited only when the journal never recorded the setting
off and first recorded it on before that date.
The correction is an ordinary `checkout.settings-updated@1` event from the system
actor. A person who turns the setting on afterwards keeps it, as does one who had
turned it off and on again. A first save made after that date by a build that
still had the old default looks like a choice, so it stays on.

The default-folder wire value preserves the host's native absolute spelling:
POSIX paths or Windows drive-absolute paths. Drive-relative paths, UNC/device
namespaces and NUL bytes are refused. Decoding a path does not admit filesystem
access: the host still checks its own native absolute form, resolves the actual
ancestors and enforces the existing inside-home rule. A Windows value received
on another platform is not reinterpreted as a local folder.

The default folder used to be `~/Documents/Octant`, and checkout threads without a
Project had a separate `allowDefaultFolderThreads` switch beside the Git
requirement. A stored folder is kept, so an install that stored
`~/Documents/Octant` keeps it; only an install that never stored one follows
the new default. A window saves shell settings whole, filled-in folder
included, so in practice any install that saved a setting while the old default
was in effect stored it. Default Projects already bound under the old folder
stay ordinary Projects with their threads, and a changed folder creates a new
default Project beside them. Settings, journal events, and update commands that
still carry `allowDefaultFolderThreads` decode, and the switch is dropped: the
Git requirement each install chose is the one choice it keeps. The host only
ever stored that switch on with Git not required, so on-and-on never existed;
an install that had Git off and the switch off now also offers the checkout
default Project, which is the one combination the single choice cannot keep.

### Scratch folders

A thread started with **No Project** runs in a **scratch folder** the host makes
for that one thread. `create-scratch-project` takes a title and a new Project id.
Only the host chooses the path. The command journals `project.created@1` with
`origin: "scratch"`. Omitting `projectType` keeps the existing folder flow. The
host also accepts an explicit `projectType: "code"` for a tool-enabled thread.
The local desktop uses this request on first send after checking provider
availability, destination and Git policy. It waits for the new window binding
before preparing the plain checkout. It offers no worktree fan-out.
[Tools off](thread-lifecycle.md#tools-off-for-a-folderless-conversation)
instead creates a conversation without a working folder.
Neither choice uses `ensure-default-project` or changes a default Project.

The thread keeps the tools and permissions of its own mode. A checkout scratch
Project starts with a `plain-folder` checkout, no Git head, current-session
access persistence and cross-Project thread reads off. Git features require a
repository. Bootstrap retains the binding and revision so the host can resolve
the checkout and reopen history. Project search, Active work labels, the
artifact library's Project filter and folder promotion targets omit the private
checkout Project. Provider folder scans and imports exclude its folder and
descendants even after archival. Lists group scratch threads under **No Project**.

On desktop, an active checkout thread with an available plain-folder checkout,
including **No Project**, offers
[**Environment → Thread folders and repositories**](code-worktrees.md#repository-identity).
The owner can choose **Attach folder** for one real folder outside Git or
**Attach repository** for a Git root or eligible linked worktree. Attaching
leaves the working folder in place, keeps a scratch Project private and
adds no [Project-wide extra folder](#projects-with-several-folders).

Each root starts at **Inspect** with **Agent access** set to **Off**.
The owner can choose **Read** or **Edit** for existing text files and
separately grant the agent up to that level for that root. The grant
survives restart until revoked or detached. Plan remains read-only.
Neither attachment grants shell access. Plain folders grant no Git
access. The owner can review and stage changes on ordinary Git roots.

- **Where.** `~/.octant/scratch/<date>-<slug>-<id>` on macOS and Linux while
  the data directory is the platform's usual one (maintainer decision,
  2026-12-09). A host whose data directory is elsewhere (a test or Nightly
  host) uses `<data directory>/scratch-folders` instead, so it never writes
  into the person's home; the desktop passes `OCTANT_DATA_DIR` to every host,
  so the test is the directory, not the variable. Never `<data
  directory>/scratch`, which text threads empty. Windows is designed, not built (see
  [Windows](windows-platform.md)).
- **Names.** `<date>` is the host's local date, `<slug>` is the title folded to
  ASCII letters and digits joined by `-` (at most 32, else `thread`), `<id>` is
  the first 8 hex digits of the Project id, 12 on a clash, then refused. A
  folder is made new and private (0700) and never reused or followed when its
  name already exists.
- **Refusals.** The host refuses a scratch root with a symbolic link on its
  path below the person's home folder (the home folder is resolved first, as
  on some Linux systems `/home` is itself a link), owned by another user, or
  writable by others, and a new folder whose owner is not the person. It
  accepts the commands only from a local window that names the person or from
  a non-read-only device paired directly by the host's own person
  (`actsAsHostPerson === true`, never an agent grant, restricted, watching, or
  unproved session), never from an agent (whose tools name no one) or a
  routine, and journals paired-device actions with the device as actor. Both
  protect the hard line "Authority is checked on the host before any side
  effect; a phone or web client never exceeds what the person allowed on the
  host" ([architecture](../architecture.md#hard-lines)): a linked or shared
  root, or a folder an agent made itself, would bind a folder nobody chose.
  The [paired browser](#threads-in-a-paired-browser) and
  [phone](mobile-maturity.md#the-phone-stays-a-remote-client) can request
  **No Project** and **Turn into Project** for a writable session acting
  as the host's person. **No Project** requests a checkout scratch checkout
  even when the first phone message includes files. The phone stages them
  on the confirmed thread before its first turn. It retries as a folder thread only
  when an older host rejects the checkout scratch command at decode time.
  A policy refusal or ambiguous response never triggers that retry.
  Existing scratch folders stay out of Project pickers.
  The host checks the requested mode before making a folder. It refuses a folder thread while folder threads are turned off, and a checkout thread while **Require a Git repository** is on. A
  scratch root inside a Git repository triggers a warning for a folder thread or a refusal
  with the Strict default for folder threads on. The host always refuses that location for a checkout thread because Git
  would resolve a checkout outside the private folder. Until promotion, the
  host also refuses relinking a checkout scratch Project, adding Project-wide extra
  folders, enabling cross-Project reads or accepting delegated checkout work there.
  These checks protect the same host authority boundary even with Strict off.
  Choosing a private thread gives no other thread or Project access to it.
  A folder an agent replaced with a symbolic link
  is refused at the next turn, as for every bound root
  ([Thread lifecycle](thread-lifecycle.md#mode-and-capability-invariants)).
- **Turn into Project.** `promote-scratch-project` removes the scratch mark
  and assigns the new name in `project.scratch-promoted@1`. The Project,
  thread ID, folder, binding revision, history, trust, hooks and access stay
  the same. The host rechecks the checkout folder before promotion. Only an explicit
  **Initialise Git** runs `git init` in the verified bound folder first. A
  failure journals nothing. In folder threads the window then turns the Project's
  Developer tools on so Git panels show.
- **Retention.** Deleting the thread leaves its folder. The folder cleanup timer
  reads only folder activity, so it leaves checkout folders alone. It cannot treat
  the absence of a folder thread as proof that a checkout folder is idle.
  For folder threads, the person's worktree cleanup choices for inactivity and settled
  threads (off by default) also
  remove scratch folders nobody uses. A folder qualifies when every thread is
  deleted, or inactive or settled past the count as the
  [worktree cleanup](code-worktrees.md#rebinding-and-managing-worktrees)
  defines them (its latest turn or change; its `completedAt`, with or without
  the Done mark), and a Project with no thread by its own age before any
  archive; no thread has work (a turn starting, running or
  waiting on the person, an ask waiting on the person, a child or subagent
  run, a debug session, a command running in the thread's agent shell, a
  terminal of its Project, a queued message, or a pending wake-up); no enabled
  routine targets the Project or any thread in it; its binding is still the
  one journaled when the folder was made, and no other Project, archived or
  not, binds it, holds it, sits inside it or has it as an extra folder (so a
  Project bound to the home folder or to `~/.octant` keeps every scratch
  folder); and no `.git` sits anywhere in it (a folder with more than 5,000
  folders to look through counts as holding one). The agent shell outlives its
  turns and has no idle expiry (it ends when the agent stops it, the thread is
  archived or moves, its ceiling narrows, or the host stops), so an open shell
  at its prompt is not work. The host decides with no disk read first and
  looks for `.git` only in a folder that would otherwise go. It needs the
  system `rm` at `/bin/rm` or `/usr/bin/rm` that accepts staying on one volume
  (`-x` on macOS, `--one-file-system` on Linux), tried on a name that does not
  exist; without one it keeps every folder and changes nothing. It then
  archives the Project at the version it read, which stops new turns, and
  reads the threads, their work, routines and the choices again, as the
  worktree cleanup does right before a removal; a folder that turns out to
  stay makes its Project active again. Right before removal the folder must be
  a real directory the person owns, directly inside the scratch root by its
  real path, on the root's volume. A volume mounted at a scratch folder or
  anywhere inside one is never emptied. The host renames the folder to
  `.octant-removing-<Project id>-<archived version>` inside the root, checks it
  is still that directory, gives the person's own read-only directories back
  owner access, and removes it with that `rm`, which follows no link.
  Removal is permanent (a scratch folder has no branch to restore from) and
  the Project stays archived with the system as actor. Once removal starts it
  is never undone: one that stops partway leaves the Project archived and the
  rest at the staged name, and is reported as partly removed. Each pass first
  finishes a staged folder whose Project is an archived scratch Project at
  exactly that version, after the same folder checks, at most once per host
  run after a failure; any other staged name is left alone. Each removal,
  partial removal, leftover and keep for a reason other than recent use or
  rules off goes to the host's own log by Project id, with one line per pass
  counting the rest. Relinking a folder scratch
  Project drops its scratch mark, as Turn into Project does, since a folder
  the person chose is never the host's to remove; a promoted Project is never
  a candidate. The number of scratch folders is not capped.

Checkout task creation accepts a plain-folder checkout when the server admits it under
Code settings. The renderer preserves its proposed branch as delivery intent without
claiming a checked-out branch; detached Git checkouts remain refused. Git-dependent
actions continue to report unavailable for plain folders.

## Project scaffolds and colour

A **project scaffold** is a curated catalog entry with a pinned generator, run
as an ordinary approval-gated checkout operation. A moving version fails to
decode. The host composes the command line from the catalog record and one
directory name; an entry adds no flag, path, or shell fragment. The directory
is one segment with no separators, traversal, leading dot, or leading `-`, and
an existing name refuses the run. Plan refuses a scaffold. It runs confined
with network allowed, caches in a private directory, installs no
dependencies, and is never reported created unless it exits cleanly.

Every Project, of any kind, may carry one optional **colour**: a theme palette
role (red, orange, yellow, green, teal, blue, purple, or pink) the person picks
as the Project's identity. It lives on the Project record and is journaled as
`project.color-changed@1`, so every client sees the same colour. Absent means no
colour was picked, and the [mark](#project-mark) gets an automatic one; older
Projects and events replay without it. `change-project-color` carries the role,
or `null` to clear it, and follows the same rules as a rename: an archived
Project refuses it, and a change that would leave the colour as it is journals
nothing. The colour grants no authority and carries no status.

## Projects with several folders

A folder or checkout Project has one **main folder** (its bound root) and any
number of **extra folders** the person adds, up to 16 (maintainer decision,
2026-10-31). An extra folder gets the same access as the main folder at each
thread's [guardrail level](approvals.md#guardrail-levels-and-strict). New tasks may choose an approved working folder; checkouts and Git remain bound to their own checkout. Built.

- **Adding and removing.** Only a person adds or removes one, from the
  Project page's Repository or Folders part. Add folder… opens the native folder picker on
  desktop (the host folder browser elsewhere), which issues the same
  single-use binding receipt a Project's creation or relink consumes, so the
  path is the folder's real path and an agent, a routine, or an import never
  supplies one. `add-project-extra-folder` and `remove-project-extra-folder`
  journal `project.extra-folder-added@1` (the folder, who added it, and
  when) and `project.extra-folder-removed@1` (the folder, who removed it,
  and when), each with the whole Project after the change, so replay rebuilds
  the list. A Project journaled before the field existed replays with none.
- **Task working folder.** At creation, the person chooses a server-issued
  folder identity from the current Project and an optional relative subdirectory.
  The identity binds the Project's main binding revision and the extra folder's
  journaled addition revision; remove/re-add produces a new identity even if the
  path and timestamp match. A request supplies no arbitrary absolute root.
  The provider, terminal default, saved actions and new folder artifacts use this
  choice. The composer and Environment show it. The choice is immutable for that
  task, including its subdirectory; a different choice starts a new task. Existing
  threads without an identity retain their main-folder/checkout interpretation and
  their existing relative-directory control. This avoids resuming a retained native
  session against a different root. Missing, removed, relinked or replaced working
  folders refuse rather than redirect output. A running turn checks its selected
  identity and physical directory until settlement and cancels on revocation.
  An extra working folder is shared, including for a child worktree. Checkout Git,
  PRs, changed-file receipts and Review still describe that thread's primary
  checkout only; the UI states that limit.
- **What can be a folder.** The home folder is an extra folder only once the
  person confirms its warning (under
  [Octant adds no restrictions of its own unless Strict is on](approvals.md#approval-policies);
  built): the add command answers a home folder with
  `project-extra-folder-needs-confirmation`, the warning, and a fresh
  single-use receipt for the same folder, window and Project type in place of
  the spent one, and only a resend with `confirmHomeFolder` spends it. Under
  the Project's Strict the home folder is refused without the warning,
  confirmed or not. The confirmed home folder may hold the main folder and the other extra folders;
  its credential folders stay denied for every confined launch, because the
  secret guard's denials follow every folder grant. Relinking the main folder
  inside it is refused until it is removed. The domain policy refuses any
  folder above home, a system folder (`/`, `/System`, `/Library`, `/usr`,
  `/etc`, `/private`, `/Volumes` itself and their peers) or a folder inside
  a system-owned tree, a credential folder in home (`.ssh`, `.aws`,
  `.azure`, `.gnupg`, `.kube`, `.docker`, `.password-store`,
  `.config/gcloud`, `.config/gh`, `Library/Keychains`), anything inside or
  containing one of those, the main folder, a folder inside or around the
  main folder or another extra folder, and a seventeenth. Relinking the main
  folder onto or around an extra folder is refused until that folder is
  removed. A memory Project has no folders.
- **What the folders grant.** Every place that confines a thread treats
  main and extra folders as the Project: the OS profiles give each extra
  folder exactly the main folder's rule at that level (Seatbelt reads, and
  writes or a trailing write denial; Bubblewrap a writable or read-only
  bind), Claude's sandbox lists them in its read and write allow lists and
  its `additionalDirectories`, Codex's wrapped profile and its approval
  scope include them, OpenCode's session rules allow reaching them as a
  folder of the session rather than an outside directory, ACP and Pi
  profiles bind them, and the Octant Harness file tools accept an absolute
  path in one, and Octant Shield's fast rules allow reads and edits in one
  as in the main folder (its command rules keep to the main folder). Plan
  reads them and writes none, as it does the main folder.
  Full access stays unwrapped. The deny rules for secrets and the
  `DEFAULT_DENY_READ_PATHS` refusal of ancestor roots apply to extra folders
  unchanged. A folder missing on disk at launch is left out of the profile
  rather than failing it. The lease or connection a runtime reuses is keyed
  by its folders, and a change applies from the next turn. A Codex thread
  that resumes after its folders changed first closes the idle lease of the
  same root and mode that still holds it, as after a posture change.
- **What the agent is told.** The runtime only sees its working directory,
  so each folder and checkout turn carries an instruction naming the extra folders
  by absolute path and saying that commands, Git and checkouts start in the
  main folder.
- **Checkout threads.** A checkout Project's main folder may be a Git repository or a plain
  folder containing Git repositories (even when requiring a Git repository on
  creation, a plain folder holding at least one discovered repository binds; an
  empty plain folder without repositories is still refused when that check is
  on). Repository discovery inspects the main folder, each granted extra folder,
  and up to two levels beneath them without following symbolic links, skipping
  hidden folders, dependency directories, and nested linked worktrees, capped at
  16 repositories (`truncated: true` when more exist); committed submodules
  (`HEAD:.gitmodules`) are listed under their parent repository without becoming
  standalone repositories, and `.code-workspace` files offer outside folders
  through the same single-use extra-folder picker receipt (never granting them
  automatically; outside folders failing `extraFolderRefusal` are refused).
  Multi-repository checkout threads work both on current checkouts and in linked
  worktree sets, carrying optional `linkedCheckouts` (up to 15) alongside their
  primary checkout; single-repository Projects emit no `linkedCheckouts` field,
  use the unchanged single-repo worktree path and receipt directory, and show no
  repository picker. Each thread reaches its primary checkout and current
  `linkedCheckouts` for Git observation, diff, stage, unstage, discard, commit,
  push, branch switching, and pull-request operations (one repository at a time
  via a repository picker in Diff and Git/PR, and grouped by repository in a
  turn's changed-files card), while child runs, workers, automations, and Canvas
  images remain primary-only and revoking an extra folder revokes root
  resolution for repositories inside it.
  Starting a managed worktree thread with `repositories` creates a linked
  worktree set under one shared thread folder inside the confirmed managed
  worktree root (one linked worktree per chosen repository on the same branch
  name so relative sibling paths such as `../lib` keep working), without ever
  binding the shared thread folder itself as a write root. Before creating any
  worktree, the host checks branch-name collisions across every chosen
  repository and issues one managed-root grant per repository. Worktree-set and
  member receipts live in their own `managed-worktree-set-receipts` directory so
  single-repository receipts and purge checks stay strictly isolated; any
  creation failure rolls back already-created members in reverse order, and
  per-thread roots resolve only while every member receipt is `ready`. For a
  worktree-set thread, the turn's bound root is the primary repository's linked
  worktree and its extra bound roots are the other members' linked worktrees
  in place of their original repository folders (plus any unlinked extra
  folders), so the original checkouts of chosen repositories are never writable
  by the confined turn and only host Git launches receive each member's common
  `.git` after verifying the reciprocal linked-worktree proof. Once every member
  is `ready`, the host runs non-recursive `git submodule update --init` with
  hooks (`core.hooksPath=/dev/null`) and `file` transport
  (`protocol.file.allow=never`) disabled; an initialization failure leaves the
  thread usable and surfaces a **Try again** action alongside the checkout's
  submodule listing (state and commit pointer diff; committing, pushing, and
  file rewinds inside submodules are out of scope, maintainer decision
  2026-12-11).
  Archiving or removing a worktree set is all-or-nothing across every member
  (locking member receipts in receipt order; every member must be clean,
  delivered on archive, and idle, or nothing is removed). Any worktree holding
  an initialized submodule is never force-removed: archive, cleanup, and Remove
  refuse and name the submodule so unpushed submodule commits survive.
  Confirmed thread erase still deletes the set's member worktrees, shared folder,
  and verified linked-worktree Git admin directories (submodule commits
  included) after warning explicitly that initialized submodule commits will be
  deleted. In v1, restorable/automatic cleanup refuses worktree sets (and
  submodules), file rewind on a worktree set covers the conversation only, and
  forking or moving a worktree-set thread to another computer is refused with a
  clear explanation; Settings › Worktrees lists archived worktree sets
  alongside single-repository worktrees.
  Language services, debug sessions and repository tests also
  cover an extra folder: a file there is named by its absolute path, and the
  root authority places it in one of the Project's current extra folders (and
  refuses any other absolute path) after resolving the checkout, so a window,
  thread or checkout the main authority refuses reaches no extra folder. A
  language server or debug adapter for such a file runs with the folder as its
  own bound root, in a server keyed by the folder; the folder has no file
  watch, and a debug session's breakpoints and stack frames belong to the
  folder its program runs in, so one session never spans two folders. Test
  discovery also reads each existing extra folder's `package.json` and
  `.octant/tests.json`, with ids of their own and the folder's absolute path
  as the working directory; a run starts there, with that folder as its root
  for artifacts, and the sandbox binds the folder as it binds the checkout. Octant's own shell port
  for the harness starts in the main folder but reads and writes each extra
  folder as it does the main one, and the ACP client file and terminal tools
  accept an absolute path or working directory inside an extra folder and
  bind every Project folder for the command they launch; a path outside all
  of them is refused. The editor and the Files explorer open, read and save
  a file in an extra folder under the same checkout authority and the same
  confinement as the checkout's own: the request names the file by absolute
  path, the root authority places it in one of the Project's current extra
  folders after resolving the checkout, and the folder is then the file's
  root. The explorer lists each extra folder as its own tree beneath the
  checkout's, labelled with the folder's last component. The explorer watches
  the checkout and all sixteen eligible extra folders over one shared authenticated
  stream per thread/window authority. Duplicate views share that stream; the host
  shares an OS watcher for the same physical root. Each notice identifies its root
  and names paths relative to it. The host rechecks the current binding and folder
  membership before registration and delivery; removal or relink ends the stream.
  Reconnection and truncated notices reconcile every visible tree. Language services
  watch extra roots too and reconcile open documents after a dropped watch.
  Requests may name only the checkout or an exact current extra root; a child path
  is refused. A save there is
  journaled like any other save of the thread.
- **Terminals and Project actions.** A Project terminal starts in the main
  folder unless the person picks an extra folder. A saved action previews its
  host-resolved task working folder when selected, otherwise the active checkout
  in a checkout thread. Folder task actions and new terminals use their task folder;
  Project-level actions without a task use the main folder. The action's directory is relative to that
  folder. Explicit picks accept only the main folder or an extra folder the
  Project record lists, compared as the exact path. See the Project actions
  rule under [Security and authority](../architecture.md#security-and-authority). Every Project terminal
  binds all of the Project's folders that exist like the main folder, so the
  shell can move between them; the pick only chooses where it starts. The
  header's action buttons offer the pick
  once a Project has an extra folder. A checkout thread's terminal binds every
  Project folder that exists as a Project terminal does, and its start command
  may name an extra folder to start in, compared as the exact path the Project
  lists; the host refuses any other, and a folder missing on disk is left out
  of the binding. The Terminal tab's menu offers **Restart in** each extra
  folder (a Project with none shows no pick, and Plan shows none). The pick
  opens a confirmation naming the destination and explaining that restart stops
  the shell and every command running in it. Only an explicit confirmation stops
  it; Cancel preserves it, and New terminal offers a separate shell when available.
  This terminal-only choice does not change the task's recorded working folder.
  The first terminal a task opens starts in its recorded working directory.
- **Folder files.** A path relative to the main folder is always the main
  folder's; a file in an extra folder is named by its absolute path, and the
  host honours an absolute path only inside one of the Project's current
  extra folders, never anywhere else. A folder thread's Files listing walks the main
  folder and then each extra folder under the same confinement and bounds,
  names an extra folder's entries by absolute path, and opens one through a
  preview token that resolves to that folder. The folder overview's folder
  list adds each extra folder's top level after the main folder's, sharing
  the item limit and naming each by its last component, so it carries no
  host path. A turn's record of the files that changed while it ran watches
  every folder the same way, so a file written in an extra folder lists as
  a folder thread's own. An artifact the host creates for a folder thread takes a name with
  no path and is placed in the folder that thread works in: its working
  directory relative to its selected approved root, read from the thread by
  the host and never from the create request. Without a thread it goes to the
  main folder. The artifact's record retains its folder identity and relative
  destination, so revise, rename, conversion, export and preview continue there
  after replay; a later thread change cannot retarget it. Removing/re-adding or
  relinking that root refuses these operations without a fallback. Legacy records
  without an identity retain their main-folder interpretation.
- **`@file` picker and Code search.** A mention is the main folder's relative
  path or the absolute path of a file inside one of the Project's current
  extra folders; the host reads an absolute path only there and reports any
  other as out of root. The picker lists each existing extra folder with the
  main folder under the same confinement and root identity checks, and the
  checkout picker offers those files by absolute path. Code search walks the
  checkout and then each extra folder under the shared budgets, and a match
  there carries its folder; choosing it opens the file in the editor by the
  folder's path joined to the match's.

  In a Git checkout the host takes the candidates from Git's own view, the files
  Git tracks plus the untracked files it does not ignore (`git ls-files --cached
  --others --exclude-standard`), so ignored build output and nested managed
  worktrees never spend the `@file` listing or the search budgets. Content
  search is run there by `git grep` in a child process, literal and
  case-insensitive, stopped at the match cap and labelled incomplete when it
  stops; a match whose file is a link or a protected file is dropped. The checkout
  picker shows the host's ranked checkout hits, not only the loaded Files
  listing. The `@file` picker lists an extra folder the same way when it is a
  Git checkout; Code search walks each extra folder. A folder that is not a Git
  checkout keeps the bounded directory walk. The `@file` listing keeps only
  files that resolve inside the folder, so a submodule or an escaping link is
  not offered. The Files tree still lists ignored folders.

## Zen assistant tool

Zen's assistant arranges the Zen space in front of its window through one
family, `octant_zen`, offered only to the text thread bound as that space's
assistant on that window; no other thread, and no other window's space, is
reachable through it.

- **Operations.** `get-space` returns the space's version, its dimming and
  element opacity, and each element's id, kind, title, geometry, stacking, and
  whether it is minimized, and nothing of what a note, checklist, or pinned
  thread says. `search-threads` finds threads this window can open, and
  `pin-thread` pins one as a card. `create-widget` adds an empty Notes,
  Checklist, or Timer widget, the only kinds the assistant creates.
  `place-element` moves, resizes, focuses, minimizes, restores, or removes an
  element, and `update-appearance` changes dimming and element opacity. `help`
  returns the full usage without touching the space.
- **Recipes.** Nothing creates a recipe widget: the tool has no operation that
  proposes one, and the host refuses a caller that tries to place one. A
  recipe card a space saved before stays readable: it shows, moves, minimizes,
  and can be removed, and its record still replays from the journal.
  Rationale: a placed recipe only listed its primitive names and static field
  values, so the preview and confirm pipeline protected nothing a person could
  use (maintainer decision, 2026-11-30).
- **Versions.** Every change names the version it applies to
  (`expectedVersion`) and returns the new one. A change against an out-of-date
  version changes nothing and comes back as a `conflict` carrying the space's
  current version, so a model reads the space again and retries rather than
  failing blind. `get-space` is how a model learns the version and element ids
  before its first change.
- **Authority.** The host decides every call against the window's own space and
  the assistant binding; input naming a window or space is refused. A timer
  runs at most eight hours (25 minutes by default).
  A successful result is journaled as outside content under `octant_zen`; the
  seven tools it replaced were journaled under their own `octant_zen_*` names,
  which still read.
- **Plugin switch.** Zen is a bundled first-party plugin (`zen`, a `ui-surface`
  component allowed in every thread) that is on by default. While it is off, the
  host refuses every `/api/zen` route, including the background routes, with a
  typed `plugin-disabled` result, offers no `octant_zen` tool to any thread, and
  the renderer cannot open Zen. Switching it off deletes nothing: layouts,
  backgrounds, focus zones, and events stay on disk and reappear when it is
  turned back on. The built-in background catalog stays in the host because app
  backdrops use it too.

## Composer window capture

**Composer window capture.** In the macOS desktop app, the composer's attach
menu offers **Capture window…** beside **Choose file…**: the person picks one open
window and a PNG of it attaches through the ordinary image path, so the same
model, size, and per-turn limits apply and the server checks authority before
the bytes are stored. It is a person-driven action of the desktop shell, not a
tool an agent can call, and it does not need Computer use turned on. Three
steps keep the person in control, each re-checked in Electron main for an owned
top-level window: listing reads window titles only (a zero-size thumbnail, so
no pixels), the macOS Screen Recording permission is requested only after the
composer explained it and the person chose Continue (a person who denied it is
sent to System Settings instead of prompted again), and a capture reads exactly
the one window id the list returned, through a display-media stream
opened for that source alone in a hidden, network-free page on its own in-memory
session, from which a single frame is drawn. Electron's thumbnail call is never
used for the capture, because a non-zero thumbnail size reads the pixels of
every open window before any can be filtered out. A window that closed before the capture is
reported, never retargeted. Web and phone clients lack the bridge methods, so
they never offer the entry; other desktop platforms omit them until their
capture permission model is designed. Capture bytes go to the attachment path
only, with no telemetry and no copy kept by the shell.

## Project and provider terminals

- **Project terminals.** A person may open a terminal for a checkout Project with no
  thread. It is the person's shell, not an agent's: no provider, tool call,
  AgentRun, or thread can address it, read its output, or type into it, and
  nothing it prints enters a prompt. An active folder or checkout Project has one. A
  folder window shows a local folder Project's terminal whatever its **Developer
  tools** switch says, in the dock's Terminal tool and in Zen's This Project: a
  terminal is the person's own surface, and the switch grants no authority
  (maintainer decision, 2026-12-07). The Terminal tool starts the shell when it
  opens, in the folder thread's folder, and keeps it while the person looks at
  another tool and across a reload: the window remembers each tab's shell for
  this sitting by Project, thread and tab, from the moment it asks for it rather
  than when the host answers, and reattaches it while the host still lists it
  running. A shell starts only on the person's own act in this sitting: opening
  or adding the tab, bringing it forward, or pressing **Start terminal**. A tab
  the layout restored starts none, even shown in front, until one of those; it
  still reattaches a shell the host lists. A list that did not come back is
  neither read as an ended shell nor replaced: the tab says so and offers **Try
  again**. Moving the tool to the bottom panel and back keeps its shell and
  output. Closing the tab, beside the thread or in the bottom panel, stops the
  shell, asking first while a program runs in it, as every folder thread Terminal's close
  does, by its button, its menu, `Mod+W` or the tool's close. The shell holds
  only while its thread stays active, unmarked Done and at the folder, level and
  provider it started with; an archive, a Done mark or a delete ends it, and a
  rename or a model switch does not. A server folder Project instead uses the
  explicit person-operated SSH terminal in its bound Settings row, offered
  whatever the Developer tools switch says outside Strict and only with it on
  under Strict, which then holds throughout the shell's lifetime (maintainer
  decision, 2026-12-08); its Full remote posture and exact
  window/registry/binding checks are owned by [Server
  Projects](server-projects.md#threads). It confers no task authority and a
  closed SSH session is not proof all remote programs ended. A text thread has no root. A
  local shell runs at the Project's bound root at its current binding revision
  (the Project's own folder, never a thread's managed worktree) through the same
  confinement a checkout thread's terminal gets, with its own shell state and no
  credential references. Only the person, at a local window whose workspace
  holds that folder or checkout Project or at a paired device that reaches it, may
  start, attach to, type into, resize, or stop it. That is the user-initiated
  terminal the checkout policy already lets a local person open in an approval-gated
  thread without a prompt, so it asks for none and reaches no further than that
  thread's terminal. A paired device uses it as the local person does
  (maintainer decision, 2026-11-12). Built: a device that acts as the person
  ([Paired devices act as the
  person](remote-client-authority.md#remote-client-authority-and-pairing))
  starts, attaches to, types into, resizes, reads and stops a shell in a local
  folder or checkout Project it reaches. Its start is journaled with the device as
  actor, and the host ends it as `authority-revoked` once the device that opened
  it is revoked, signed out or expired, whoever else is showing it: when the
  revoke commits to the journal, at the next command on the shell, or at a check
  every 15 seconds. A device going quiet does not end its shell, so a command
  started from a phone keeps running after the phone locks (maintainer decision,
  2026-11-30). A shell left running is never out of reach: the person picks it
  up or stops it from any of their windows and devices. Worktree setup stays
  intentionally host-local (maintainer decision, 2026-12-11). The host answers a
  Full host-person device's saved-action run and its shell in a server Project
  as it answers a window's; the paired browser's Project tools surfaces both
  (folder Projects only when Developer tools are enabled; restricted, read-only,
  and unproved sessions are refused), and the mobile companion runs saved
  Project actions through the host's action routes. An unproved device is
  refused: a remote checkout terminal is gated as an agent, and a Project terminal
  has no thread to hold that approval. **Picking a shell up** (maintainer
  decisions, 2026-11-30; built). A plain shell the person opened in a local
  Project can be continued from another of their windows or devices. The
  `list-running` command tells a local window that holds the Project, or a
  device that acts as the person, the Project's running shells, each with where
  it was opened: the asker itself, a window on the computer, or a paired device
  by the name the host holds for it. Either may then attach to one, read its
  bounded recent output, type into it, resize it and stop it. Nobody else is
  told of a shell or reaches one: a device below Full, an unproved device, and
  an agent grant are refused as before, and no window or device learns of or
  reaches a shell of a Project it cannot open. A device session that is no
  longer current picks nothing up. A saved action's run, a provider program's
  terminal and a login on a server (a server Project's shell) stay with the
  window or device that opened them and are named to no other. One of those that
  a device opened still ends as `transport-lost` after a minute with no command
  from that device: only the session that opened it reaches it, so without that
  rule it would run on with nobody able to read it or stop it. A shell shown in
  several places is the size of whoever typed into it last: a `resize` from a
  window or device that is only watching is remembered and applied when it
  types. Every view of a shell answers a program's questions to the terminal by
  itself (where the cursor is, which terminal this is, a colour, focus). The
  host sends the shell only the answer of whoever typed last and never counts an
  answer as typing, so a program gets one answer and a view that only watches
  does not take the size by answering. A view that draws a shell's past output
  (picking it up, or a card back in its slot) answers none of the questions in
  it: they were asked of whoever watched then, and the view drawing them may be
  the one that typed last. The one exception is the opening of a shell that view
  just started, which may still be waiting on its answers (fish waits about two
  seconds to learn which terminal it has); it is answered once. A stop is
  journaled with whoever stopped the shell as actor, and every other end with
  whoever opened it. Each client lists the running shells in its terminal tool,
  with no screen of their own: under This Project in Zen's Add terminal on the
  desktop, in the paired browser's Project tools, and in the phone's terminal
  sheet. Closing the phone's sheet or the paired browser's panel stops no shell,
  one it opened included, so a command started there outlives the view; every
  view of a shell has Stop terminal, and the shell stays in the list to pick up
  or stop (maintainer decision, 2026-12-01). A start whose shell opened only
  after the sheet or panel had gone is still stopped, because the person never
  saw it. A window's Quick tools panel still stops a shell it started when the
  panel closes, and a Zen card never stops its shell on close. The shell runs
  under the posture a new thread in the Project starts with, approval-gated or
  Full access where a checkout Project remembers it (a folder Project's terminal is
  approval-gated); Plan never applies, because nothing plans in it. Built:
  outside Strict the terminal runs unconfined, a folder Project's included, read
  at each start from the task's Strict value for a terminal opened for a folder
  task, else the Project's (its own default, else its mode's Settings default);
  a terminal on a Plan checkout stays read-only ([Octant adds no restrictions of
  its own unless Strict is on](approvals.md#approval-policies)). Who is asking,
  the Project, and the binding revision are checked before every command, and a
  shell that cannot be picked up answers only the window or device session that
  opened it. Its lifecycle is journaled on its own `project-terminal` aggregate
  (`checkout.project-terminal-started@1`, `checkout.project-terminal-ended@1`);
  its output stays in the host's bounded in-memory transcript and is never
  journaled, because it belongs to no thread's record. Archiving the Project or
  relinking its root ends every one of its terminals as `authority-revoked` at
  once, and a command that finds the Project inactive or rebound ends the
  terminal the same way. A host restart ends a terminal still recorded as
  running as `host-restarted`, since its process did not survive.
- **Provider terminals.** A checkout thread's `start-terminal`, and a folder task's
  Project terminal `start` (with its `folderThreadId`), may ask for
  `program: "provider"`. The host then resolves the thread's provider's own
  command-line program with the account binary, folder and launch environment
  its turns use at the thread's Strict value, and runs it in place of the
  interactive shell, in the thread's folder: Claude Code and Codex through
  their tooling account, and an ACP agent whose profile names `interactiveArgs`
  (Google Antigravity's `agy`, Gemini CLI's `gemini`, both bare) with the
  environment `sanitizeAcpEnvironment` builds for its launch, less the guards
  that only keep the piped ACP stream clean (`PROTOCOL_STREAM_GUARDS`:
  `NO_COLOR`), on the home a turn of that thread runs on (the person's real
  home outside Strict where the profile's sessions stay in one place, else
  its managed home;
  [Provider runtimes](runtime-acp.md#the-home-an-acp-agent-runs-on)),
  with its host sign-in folder's variables, and no API key. A folder task's start journals `program: "provider"` on
  `checkout.project-terminal-started@1` (optional; absent is a shell), and a Zen
  card pinned for it records the same, with the program's name, from the
  host's answer. A folder task's runs
  by the same rule below in mode `work`, at the task's own level rather than
  the Full access a plain Project terminal takes outside Strict. It runs the
  way the thread's turns do (maintainer decision, 2026-11-21): where a turn
  runs without Octant's sandbox (`providerHoldsLevelWithoutSandbox`: a folder or checkout thread outside Strict, outside Plan, with no kept Full-access sandbox and no
  chosen sandbox policy), the program starts with no confinement wall and no
  egress proxy, on the provider's own approvals. Under Strict, or where the
  thread kept its sandbox or a turn holds a chosen sandbox policy, it starts
  under the thread terminal's confinement, unwidened: an account folder
  outside the thread's folders stays unwritable there, so a program that must
  write it can fail to sign in, and the person opens it outside Strict
  instead. On Linux the confined shell's `HOME` is its own state folder and an
  account folder outside the thread's folders is not mounted at all, so a
  program there starts as on a fresh machine. Windows has no Octant terminal
  sandbox, so a provider terminal that would start confined is refused there
  rather than opened unconfined: under Strict, including verified Codex at Full
  access, whose turns the Windows AppContainer sandbox runs, and for a thread
  that kept its sandbox, whose turns Windows refuses. The command names no
  program, path or variable. The host refuses the start, and any write to such a
  terminal, for every caller but the person (their local window or a device
  they paired), before any approval is consulted, since keystrokes there
  reach the provider past Octant's approvals (a folder task's is a Project
  terminal, which already admits only the person). Plan, a Project on a
  server, a Browser grant, a Project terminal with no folder task, and a
  provider with no program are refused. Its output follows
  the thread terminal's replay path and never enters the conversation,
  transcript or usage ([Workspace: provider terminal](#project-and-provider-terminals)).

## Terminal output and shell configuration

- **Terminal output paths.** A checkout thread terminal's output reaches a window by
  two paths with different jobs, so latency and durability do not share one
  setting. The _record path_ writes what the shell printed to the evidence store
  and the thread's operation journal, coalesced to at most one write per 50 ms
  per terminal (the first output after a quiet window is written at once), under
  the unchanged bounds of 64 KiB per chunk and 8 MiB per transcript. That cadence
  is what keeps a flooding shell away from the evidence store's global
  100,000-entry ceiling, past which the write is refused and the shell is closed:
  about 83 minutes of unbroken flood. It is a property of the record path alone;
  no reader can move it. The _live path_ is a held, read-only
  `GET /api/code/terminals/live` stream of newline-delimited frames
  (`threadId`, `checkoutId`, `terminalId`, and an optional `afterCharacters`),
  fed from the host's in-memory transcript at one frame (16 ms, first output
  after a quiet window sent at once) and never written to the journal or the
  store. A frame carries the text, whether it `replace`s what the window holds,
  the terminal's absolute character offset (`characters`), and the shell's state.
  A frame's text is at most 64 KiB of UTF-8, counted in encoded bytes rather
  than characters, so CJK text and emoji are bounded the same as ASCII. Output
  longer than that is split across consecutive frames in order, never inside a
  character or a surrogate pair; each frame's `characters` is the offset its own
  last character ends at, so a window that drops after any frame resumes
  exactly there, and only the last frame of a publish carries the shell's state.
  A publish of more than 64 Ki characters, or a reader that fell more than eight
  frames behind, is sent the bounded tail of the transcript as a replace, not
  every step it missed.
  The journal stays authoritative: reload, export, and a window whose live
  stream is refused or absent (a host without the route, a restarted host) read
  it exactly as before, and a window that attaches reads its replay from it
  first. Live frames and journal entries are cut from the same transcript, with
  the same redaction and the same hold-back of a credential prefix still
  arriving, so a window sees the same bytes by either path. A window with no
  offset starts from the transcript's current tail as a replace; a window that
  lost the stream resumes from the `characters` of its last frame and is sent
  only what it missed, or the tail as a replace when the host no longer holds
  that offset. A window names the lines of output it keeps (its scrollback
  setting, `replayLines`); one the host cannot continue is replayed that many
  of the last lines from the transcript rather than a 64 KiB tail, so a reload,
  another window or a shell picked up again shows as much as the window will
  hold (maintainer decision, 2026-12-07; the terminal Octant follows replays
  5,000 lines). A window that names none, being older, still gets the tail, and
  a reader that fell behind while following is sent the tail as before, so a
  flooding shell never makes it re-read megabytes. The host's 8 MiB transcript
  still bounds every replay, and nothing more is journaled. A Project
  terminal's attach and read take the same field. A window may therefore see
  output that was never journaled: up
  to one record window (about 50 ms) of it before the journal catches up, and
  any the evidence store refused when it closed the shell. The journal is the
  record; the live path is only how fast a window sees it. A window that also
  reads the journal names that operation, so the host does not collect its
  journal as one nobody reads while the window is reading live. Authority is the
  terminal's own: opening the stream passes the
  check that reading the terminal's state passes (the window that started the
  shell, for the thread and checkout it belongs to, an active thread, a Project
  the window can open, an available checkout), before the stream exists so a
  refusal is a status. The host proves it again every second the stream stays
  open and ends the stream when it fails, when the window's capability is
  revoked (including while the shell is still launching, and without waiting
  for the reader), when the shell is stopped or exits (the last frame carries
  the state), or when the client leaves. A terminal holds at most four live
  streams, and a window sixteen. A paired device's rechecks use the admission of
  the request that opened the stream, which lasts as long as its connection and
  its Project stays active. The route is a read, so a paired device
  reaches it under the read authority of its window and sees only a terminal
  that window owns. Project terminals are unchanged: their output is never
  journaled and a window reads it from the host's transcript by offset.
- **Copy from a terminal program.** In the desktop app and browser, a program
  may write plain text to this device's clipboard with OSC 52 while its
  interactive terminal holds keyboard focus in the visible, focused window.
  Only a complete request received during that focus counts. Losing focus,
  clearing the view, switching shells or leaving interactive mode drops a
  partial request. No clipboard query gets a reply.
  The host marks only new checkout terminal output from its running observer
  with `live: true`. An append can also be part of a replay, so unmarked
  frames (including older hosts), replacements and the journal never copy.
  An empty program-name update at the same offset preserves a partial
  request. Reconnecting drops it even if there is no output to catch up on.
  A Project terminal accepts new reads after attach and skips the catch-up
  after a failed read. Even a new shell's opening may answer terminal
  questions without changing the clipboard.
  The default selection and `c` accept up to 32 KiB (32,768 bytes) of
  decoded UTF-8 text. This leaves room for canonical base64 and the OSC
  delimiters within a single 64 KiB live frame. Empty, NUL-containing,
  malformed or larger requests do nothing. Octant drops further requests
  while a write is pending so they cannot run later after focus moves.
  A denied or unavailable clipboard stays silent. The renderer never reads
  it for a program or sends the decoded text or a clipboard error to the
  shell, host or logs.
- **Links in terminal output.** A terminal finds `http` and `https`
  addresses and file paths in each line of output, a line that wrapped across
  rows read as one, with a `:line`, `:line:column`, `(line,column)` or
  `", line N"` suffix. A path counts when it starts at `/` or `~/`, or names a
  folder and an extension, or carries a line; prose, version numbers, bare
  names and Windows paths (a drive letter or backslashes, which Octant does
  not resolve) stay text. Trailing punctuation and an unmatched closing bracket are
  left out. An address opens as a reply's link does: in the thread's Browser
  where the pane has one, otherwise the default browser, and `Mod`+click opens
  the default browser. A path opens at its line, a folder as a folder. In a
  checkout thread's terminal a plain click opens it in the Files tab, through the
  same host resolution as a reply's cited file. In a Project terminal, a folder
  window's Terminal tool among them, a plain click opens it in the person's
  editor where the window can launch one (the desktop app); otherwise a local
  folder Project's path opens in a folder thread's own file preview. `Mod`+click opens the
  editor from any terminal, a checkout thread's included, except a thread on a
  server, whose files the desktop's editor cannot reach: there it opens the
  thread's Files tab too. A relative path is read
  from the folder its shell started in: a checkout thread's working directory
  inside its checkout, or the extra folder a restart picked; a Project
  terminal's main or extra folder. The renderer never names a root: a checkout
  thread's pane puts the thread's working directory before the path and names
  the thread, whose checkout the host resolves; a Project terminal names the
  Project and itself, and the host answers with the folder that shell started
  in, only for a shell the window reaches, otherwise the Project's main
  folder. A path that opens nothing (missing, or in a place with no file view,
  such as a server folder Project, whose previews are not built) says why in
  one line under the output.

  _Where a path may lead._ Outside Strict a printed path opens wherever it
  points on the host, inside the Project or not, for the host's own person: a
  stack trace names files in libraries and toolchains, and the terminal
  Octant follows opens any printed path the same way (maintainer decision,
  2026-12-08). The editor opens any existing file or folder; a checkout thread's
  Files tab shows a file outside the checkout read-only, as it does a reply's
  cited file, and only to the host's own person; a folder thread's file preview follows
  the same rule as far as it can show a file, which is the Project's folder
  alone, so a path outside it says that instead. Under Strict every route
  keeps the path inside the folders the terminal is bound to (the checkout or
  Project folder, the Project's extra folders, and the folder the host
  started the shell in as the host recorded it, never as a window names it,
  such as a folder task's own worktree or a checkout's working root), judged
  after following
  symbolic links, so a link inside the Project that points out of it is
  refused too. The host decides, from the Strict value of the thread, or of
  the Project for a Project terminal, read when the click arrives: the
  editor's route (`/api/desktop/terminal-path-target`, reached only by the
  desktop over its own bridge, never by an agent, helper, plugin or paired
  device) answers the real path to open or a refusal, and the desktop opens
  only that path; the Files tab's route refuses with "Strict is on" (a
  reply's cited file outside the thread's folders is refused under Strict by
  the same route, since a caller cannot prove where a path came from); a folder thread's
  preview (`GET /api/work/files/printed-path`) answers a preview token, never
  a path, and tells a server Project's "no preview" only to the host's own
  person. A server Project's path never opens in the desktop's editor: its
  files are on the server.

  _What opens it._ A file or folder link opens in the person's editor: the
  first one installed in Settings › Editor & terminal › Open in applications, passing over a
  terminal app or the file manager listed before it, so a person whose first
  choice is a terminal app still gets their editor and never a refusal. A
  link never opens in a terminal app, because a terminal app handed an
  executable file runs it, and a click opens what the output names; it never
  runs it. This holds back nothing the terminal Octant follows allows (it
  offers editors and the file manager), so it needs no hard line. The launch
  passes the absolute path as one argument with no shell, so a path never
  reads as an option (it starts with `/` on macOS and Linux, and with a drive
  letter or `\\` on Windows), and the program is the
  person's chosen editor, never one the printed text names.

  On Windows the file manager is File Explorer and the terminal is Windows
  Terminal, and editors are found by their executables
  ([Open in on Windows](windows-platform.md#open-in-on-windows)); the argument
  is still one path and no shell.

  An OSC 8 hyperlink opens by the same rule: an `http` or `https` target as an address, a `file:` target on this
  computer as a path, and any other target is not a link. It shows its target
  under the pointer when that differs from its text, and opens with no
  confirmation, as a person's own terminal does (maintainer decisions,
  2026-12-07 and 2026-12-08).

- **Terminal shell configuration.** On Windows a terminal opens the shell
  Settings › Editor & terminal › Terminal shell names, only at Full access (the
  [Windows sequence](windows-platform.md#windows-sequence), step 3). On macOS a thread or Project terminal is
  the person's login shell (`-l`), and its read roots add, read-only and only
  where they exist, the shell's rc and login files, the framework trees they
  source, and the tool homes PATH points into, each listed in
  `apps/server/src/checkout/terminalProcessPort.ts`. The rest of the home stays
  enumerated as denied and writes stay in the bound root and the shell's own
  state directory. A file is named wherever a file is enough. A directory is
  granted only when the tool reads it as a tree: a framework (`~/.oh-my-zsh`,
  `~/.config/fish`) sources files throughout it, and a version manager's shims
  resolve to toolchains elsewhere in its home (`~/.local/share/mise`,
  `~/.asdf`, `~/.pyenv`, `~/.rbenv`, `~/.volta`, `~/.nvm`, `~/.bun`,
  `~/.rustup`), so naming only the shim directory still breaks every command
  behind it. No listed directory is where a tool keeps credentials; a home that
  shares its directory with one is granted by its executable subdirectory
  (`~/.cargo/bin`, never `~/.cargo`), and credential homes such as `~/.ssh`,
  `~/.aws`, and `~/.config/gh` are never listed. Homebrew and other prefixes
  outside the home are already readable. A path a rc sources that is not
  listed fails at the prompt as a permission error rather than widening the
  grant; adding one is a change to the list under this rule. An app opened from the
  Dock or at login inherits no locale on macOS, and a shell without one reads
  each byte of a letter such as "ø" as a character of its own, so a terminal
  whose environment names none (`LC_ALL`, `LC_CTYPE`, `LANG`) starts with
  `LANG=en_US.UTF-8`; what the person's shell files set wins. On Linux the
  shell's HOME is its state directory with a minimal rc, so none of this
  applies there.
- **Keys and glyphs.** A terminal answers the first level of the progressive
  keyboard protocol full-screen programs ask for ("disambiguate escape codes"):
  a program that asks (`CSI > 1 u`) is sent Escape, and Enter, Tab and
  Backspace with a modifier, and a letter with Control (or Alt, off Apple
  hardware) as `CSI … u`, so Shift+Enter is not Enter; a program that never
  asks, a plain shell among them, gets the legacy bytes. Bare Enter, Tab and
  Backspace stay legacy, so `reset` still types after a program that asked
  exits without undoing it. Option on a Mac keeps typing characters. The main
  and alternate screens keep their own flags, a full reset clears them, and a
  program that asks for more is told it has this level, and the alternate
  screen's flags end with that screen, so a program killed without undoing
  them hands none on. The engine's stable
  release has no such protocol, so the terminal answers through the engine's
  parser hooks. What a program asks the terminal (its flags, the device
  attributes, where the cursor is, a mode, a colour) is answered only for
  output arriving now: output written again on attach or after a reload
  carries questions answered back then, and an answer sent again would reach
  the shell as typed text. Of several views of one shell in a window, only
  the one last focused answers, so a program gets one reply; separate windows
  or devices each answer for their own, which only the host could settle. Emoji and combined characters take the cells they draw in
  (the engine's grapheme add-on). With ligatures on, the GPU renderer joins
  the arrows and comparisons a coding font draws as one glyph, from the
  ligature add-on's fallback set: the add-on itself reads the font file and
  asks the browser for access to local fonts, which Octant does not ask
  for. `Symbols Nerd Font Mono` ships with the app, loaded before a terminal
  opens, after the person's faces and before the generic family, so a
  prompt's icons draw without a Nerd Font installed; its licences ship
  beside the app's other notices (`SYMBOLS-NERD-FONT-LICENSE.txt`, maintainer
  decision, 2026-12-07).
