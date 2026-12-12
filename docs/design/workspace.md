# Workspace behavior

This is the current specification for workspace navigation, pane contents, and
tool presentation. [Architecture](../architecture.md) owns server, provider,
persistence, and authority boundaries; [DESIGN.md](../../DESIGN.md) owns appearance.
Update this specification with an approved behavior change, following the
[design workflow](README.md#changing-the-design).

Historical links explain rationale; their old status or placement rules do not
override this specification. The specification describes existing behavior.
Unfinished plugin extraction and other proposals are separate from these rules.

## Provider cloud jobs

An existing local Code thread offers a separate **Provider cloud sessions**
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

Status: Done (2026-10-28). Approved by a maintainer on 2026-10-28.

A conversation whose turn was cut off by a host restart shows a notice above
its composer: "Octant restarted before this turn finished. Review any changes
before continuing." Its **Resume** button explicitly submits one continuation
in the same thread. Completed turns, deliberate stops, and a lost renderer
connection alone do not show it. A turn a restart cut off continues by
itself, once, as the host, unless its thread is held: Continue after restart is
off in Settings or for the thread, its last effect is uncertain (a push or pull
request step whose outcome is unknown, or a tool call that may change something
and has no record of finishing, which the notice names by its tool), or its provider
cannot resume it. Only a held thread shows this notice (maintainer request,
2026-11-12; [Continuing a turn a restart cut off](decisions.md#continuing-a-turn-a-restart-cut-off)).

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
cancel, and a Work thread's Done mark. After an ordinary provider failure or a
clean restart it continues by itself once, and a second failure in a row holds
it. A paired device may queue (maintainer request, 2026-11-12;
[Architecture: persistence](../architecture.md#persistence) owns the queue).
Built: the queue passes one turn its mode recorded as failed and lifts the hold
of one restart that cut nothing of it, and a paired device queues on a thread
it may already send to; a device the host's own person paired at Full also pauses,
resumes and reorders the queue and edits or removes any queued message, as a
local window does (maintainer decision, 2026-11-13); Resume queues the continuation ahead of the messages
already waiting, with no review of them. A queue the person paused stays
paused, with the continuation waiting first. A refused recovery leaves the notice
and an actionable reason. A continuation already queued is visible in the
ordinary message queue, including any later admission refusal. A tool may have
taken effect before the crash without recording its result; Resume is not an
exact-operation replay and cannot promise to undo or deduplicate those effects.

Both implementation slices are complete: server bookkeeping and durable
continuation, then the shared conversation notice. Store replay, session-route,
message-queue, Chat lifecycle, and conversation-card tests cover recovery,
settlement, duplicate requests, authority refusals, and dead approvals/questions.
Rendered checks at 1000px and 390px confirm the notice, actionable refusal,
single-click continuation, and preservation of the composer draft.

## Thread info

What is true about a thread but is not part of its conversation has one home:
a quiet button named **Thread info** at the leading edge of the row under the
follow-up composer. Where the surface names the thread's Project in that row
(Work), the Project's own control is the button: its icon in the leading cell,
then its name, with "Review required" after the name while a row waits, so the
row has one control where it had a name and an icon. Elsewhere it is a small
icon after the Project (or in the leading cell). Its name is its tooltip and
its accessible name. It opens one menu above the row from its leading edge,
drawn as every other menu the row opens: the same edge, corner and
4px inset, 288px wide and never wider than the line, with rows 30px tall that
answer the pointer across their whole width. A row is its name leading, and at
the trailing edge its current value in muted ink and its arrow. The level in
force heads the menu, its name over where it came from ("Matches your
default"), and a hairline closes that group. A row that opens in place
(**Access details**, **Credential commands**, **Active secrets**, **Provider cloud sessions**)
turns its arrow and puts its content under it; the access report is a list of
facts, each name leading and its value trailing, and the menu widens to 440px
while it is open. As a padded card of loose text links the panel read as a
piece of a web page. Its rows are, in order and each only where it applies:
the access level in force and where it came from (Work and Code) with its
**Access details**, **Reply detail**, how the thread delivers documents
(Code), **Provider tools** (a key provider's own setup for this thread),
**Credential commands** (Code), **Active secrets** (Work and Code, while the
thread has one: each with its time left, its source and **Revoke**),
**Provider cloud sessions** (Code, local
host), **Continue elsewhere**, **On usage limit** (where the thread's provider
has another account: **Wait for the reset** or **Hand off to** one named
account, with **Move to account…** in the same menu in Work and Code, and a
line saying what the last usage limit did;
[Architecture: providers](../architecture.md#providers)), and the thread's **Recap** and the person's
**Notes** ([Thread view](thread-view.md#thread-recap-and-notes)), and, where the
thread has started any, its **Subagents**: a heading with how many run ("1
running"), each running one, then **Previous** with its count and the earlier
ones, five shown before Show more. Each row opens that subagent as a thread
of its own ([Thread view](thread-view.md#a-subagent-as-a-thread)). A choice made once for the thread lives
here, not in the composer's row: the row holds what a person changes
from one message to the next (the model, the approval mode) and had grown to
eleven controls, several of them bare glyphs. Nothing else about
the thread is drawn on the thread page outside the transcript and the
composer; these rows had each been added to the page on their own, at four
places, two of them outside the reading column.

The rows stay mounted while the card is closed, so a read or a review in one
of them does not restart when it opens. Environment defaults to a calm floating
card beside the thread header and also offers a **Pin** toggle beside Close to
dock flat as a slim trailing column inside the thread pane (persisted locally;
maintainer decision, 2026-12-07). Opening Environment never collapses the
sidebar or closes an open side panel. A row that waits for the person (a
credential command awaiting review) writes "Review required" on the button in
the warning ink, the one thing the button says in words. A control elsewhere that leads to a row (the access shortcut)
opens the card. Escape or a press outside closes it and returns focus to the
button; a dialog or menu a row opened does not count as outside, and Escape
inside one closes only that. While a move holds the thread and its composer
gives way to the held bar, the button stays above the bar: a held thread takes
no message, but its level and a pending review are still the person's to read
and answer.

## Continue elsewhere

An existing Chat, Work or Code conversation offers **Continue elsewhere** in its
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
computers is its own owner-signed act, started from the thread's Environment
tool (its Computer card), under
[Hub and spokes: moving a thread](hub-and-spokes.md#moving-a-thread-to-another-member).

## Navigation and Projects

The window is mode-first: the Work and Code icon buttons among the window's own
controls (Work presents the Chat and Work domains together; see
[architecture](../architecture.md#modes-chat-work-and-code)), a persistent left
sidebar with mode-aware destinations, Projects and threads, and settings (the
sidebar's anatomy is in [Sidebar](#sidebar)); an
a central workspace on one sheet whose top row is its columns' headers; and an
optional right dock on the same sheet. Mode changes alter content, authority, default composition, and density,
never the navigation grammar.

**Home** leads the places: first in the icon rail, above Inbox, and among the
sidebar's own actions when no rail stands beside it. It closes any reader and
puts the active pane back on its mode's start screen (Code Home in Code), and
it is current while that start screen shows. The `home` keybinding
(Mod+Shift+H by default) does the same. A New thread draft shares the start
screen's composer scope, so its unsent text comes back with it. Before Home,
the start screen had no way back once a person left it.

**A new thread takes the whole window.** Started while the window shows a split,
New thread (the sidebar header's or the window controls' button, the key, the palette, a Project's own
New thread) leaves its draft as the mode's only pane: the other panes close in
the same server step, so nothing is drawn in between, and their threads stay
in the list. A zoom on one pane ends with the split. Opened into one half, the
draft stood beside a thread the person had not asked to keep in view, and
half a window is not where a thread starts. Every other open keeps the rule
under [Panes and content navigation](#panes-and-content-navigation): it
replaces one pane.

**New thread** is one control in the open sidebar: the compose button in its head,
whose tooltip names the `new-thread` key. The list holds no row for it: a row under
the button said the same thing with the same icon (maintainer, 2026-12-03). The command palette
(`command-palette`, Mod+K by default; thread search keeps its own key,
`thread-search`, Mod+Shift+K) lists, besides threads, the pages the rail and sidebar open (Home,
Inbox, Agents, Artifacts, Projects, and in Work and Code Board and Automations),
every Settings page that needs no native capability, New thread, Show or hide
the sidebar, and the dock tools the thread can open. The palette also lists
the focused pane's named bar controls — every button, menu row and view
option the bar offers, folded or not — and each palette command runs the
exact callback the bar's own control invokes; state lines and tool-drawn
controls are not commands, and a disabled control is absent there as it is
on the bar. For the thread in front it also lists that thread's sidebar row
choices under the row menu's own words and conditions: **Pin** or **Unpin**
(Code only), **Settle**, or **Un-settle** or **Reopen** once the thread is
closed, and **Wake** on a snoozed thread or else one **Snooze · <time>**
command for each wake time the row menu offers, since the palette has no
submenu. They run the row menu's own actions, so a refusal reads where the
row's does, and a wake time is worked out when its command runs. An open
worker keeps these commands when **Show workers** hides its sidebar row.
The window must have loaded the thread's navigation data to offer its
commands. The Project conversation keeps its own Project controls. A draft,
a page or Settings covering the workspace leaves no thread in front.
**Mark done** stays on the row menu. In the Activity feed the
newest group is open, so a feed whose only group is Earlier is never a blank
column. Group headings in the sidebar are 13px (at the default interface size) in the meta ink with a 14px
chevron and the count as a right-aligned number.

Projects opens its searchable directory in the main workspace. Chat and Work Projects open their overview. Active Code Projects open
**Conversation** on the first visit. Selecting **Overview** or **Conversation**
remembers that choice for this Project. Projects in primary navigation returns
to the directory. Neither view adds a second sidebar. Other destinations
replace the directory while preserving the underlying Project selection.

**Pinning Projects to the rail.** A Project can be pinned to the icon rail from
its row menu in the sidebar (Pin to rail, then Unpin from rail) or unpinned from
the context menu of its tile (the context-menu key or Shift+F10 opens it from the
keyboard). A pinned Project is a tile after Projects and More, under the rail's last
divider, in the order it was pinned, in the rail beside the sidebar and in the
collapsed rail, where it stands at the same height; it shows the Project's icon or its initial, is named in the
label beside the rail, and is current while that Project is the open one.
A pinned Code Project always opens its conversation and preserves the remembered
view. Unpinning preserves the conversation and its history. In the
collapsed rail the automatic list follows them and fills
what is left of six Project tiles without repeating a pinned one; the rail draws no more
than six pinned tiles, so a long list of pins never pushes the account face out
of the window; once six Projects are pinned, Pin to rail in another
Project's menu is disabled with the reason "The rail holds 6 Projects" and
Unpin from rail stays available, and pins saved beyond six are kept, and the Projects page still lists every Project. Pins
are the shell setting `sidebarPinnedProjects`, a list of Project ids saved the
way the sidebar destinations are; a store saved before pins decodes to none, and
a pin for a Project that no longer exists draws nothing and is dropped the next
time pins are saved, but only once the Project list is loaded and complete; a save
made while it loads keeps every other pin, and two quick pin actions both land. The More menu does not list pins: it holds only the
destinations the rail does not show.

**Project icons.** A Project shows its own icon wherever Projects are listed:
the sidebar's Project rows, the icon rail's Project tiles, the Projects
directory, the Project options in the composer's Project picker and in the move
dialog, the Project chip on a thread row, the Work overview's Project line, the
Inbox's Project group headings, and the Continue cards on Code Home. The icon is
the favicon or app icon in the Project's folder. The host finds it, because the
renderer never reads disk: it tries a short fixed list of well-known relative
paths (`favicon.*`, `public/`, `static/`, `app/`, `src/app/`, `assets/` and
`docs/public/` variants, then `icon.*` and `logo.svg`) and the first valid file
wins, with no directory walk and no pattern search. A file is used only when its
no component of its path below the Project's folder is a symbolic link (the
open is anchored to the folder and refuses a link at any depth, so an icon
reached through a link, even one inside the folder, is not used; platforms
without such an open find no icon), it is a regular file of at most 256 KB, and its first bytes agree with
its extension (PNG and ICO signatures; an SVG must open as an SVG document). The
host serves it on the authenticated Project API at `GET /api/projects/{id}/icon`
with `nosniff`, a content security policy that forbids script, and an ETag, and
answers a plain 404 when there is none. A request may name the picture types it
draws in its `Accept` header, and the host then answers with the first file of
one of those types: a paired phone draws no SVG, so it names PNG (and ICO on
iOS) and is served the `favicon.png` beside a `favicon.svg` that a window
gets, where it showed letters before. A chosen icon of a type the asker does
not draw is answered as none there, so the folder's icon the person replaced
does not come back on that device. A person can choose the icon instead: the
Project page's actions menu offers Change icon… (the desktop's native file
picker; disabled with its reason in a browser), Use found icon, and Remove
custom icon. The chosen PNG, SVG or ICO (256 KB at most, same checks) is
copied into the host's own data folder and served before the folder's icon,
over `PUT` and `DELETE` on the same path from a window on this host that can
reach the Project; the original file is never read again, and a refusal's
reason shows in the page's status line, under the buttons, so New thread does not
move. The page's cards follow one family: a 14px title row with a one-line status
or action at its end, 12px one-line descriptions with the full rule in a
tooltip (a description too long for its card wraps rather than ending in an
ellipsis), one primary button per view, and panels that open as one inset
section under their row with the row's label not repeated. The renderer draws it as an `<img>` at
the row's own icon size (a step of the [icon scale](../../DESIGN.md#icons)) with a small radius; it never
inlines SVG markup. The picture is fetched once per Project per session, not
per render or per navigation poll. The row's letter tile or folder glyph shows
while it loads, when the Project has none, and when the image fails. A Project's
colour still shows in its overview and menus but not on a row that shows an
icon. A thread with no Project keeps the folder glyph and asks for nothing, and
many rows in one Project share the one request. Nothing is fetched from a
network, and a thread's authority does not change: the host shows the person
their own files.
The icon source belongs to the window's current host and credential. Replacing
either or unmounting its provider cancels pending icon requests and revokes its
object URLs; a late answer cannot retain a blob after that lifetime ends.

A Project's page stands in a pane under that pane's header, as a thread does.
The header names the Project where a thread's header names it (the mark, then
the name, at the same inset, size and ink) with no slash or title after it, and
on a Code Project the **Conversation** and **Overview** switch stands after the
name, where a thread's title is; with content tabs open it follows the tabs. So
the row keeps one shape from a thread to its Project and back. Until 2026-12-07
a lone Project page had no pane header and drew a 40px bar of its own instead
(Projects, the name and the view at 12px over a hairline, the switch at its far
end), and the Project conversation drew that bar under its pane's header, so
the top of the pane jumped on every switch (maintainer request). At 680px and
under, where a thread's header drops the Project and keeps the title, this
header keeps the Project's name, since nothing else names the pane. The page
starts 24px under the header (16px at 680px and under) and scrolls under it;
it pads itself, and its pane's panel adds nothing. The
page's own header sits on the page: the Project's own icon, or its colour tile where the folder has none, at 20px (the colour picker), the name as the editable
title, and one quiet line under it, the kind ("Code Project") then the folder
read from home as `~/…`. The mark and the actions stand on the name's line, not
midway down the name and the line under it. The one primary action is **New thread** in the
neutral solid paint. While the page is the active surface, the Project's saved
actions stand before it, as in a thread's header (see
[Shell grid and thread header](#shell-grid-and-thread-header)), so where they run ("Run in") stays
reachable outside a thread; **Relink folder** and **Archive Project** (Archive on a
Chat Project) wait in a **More Project actions** menu at its right, and
Archive keeps its confirmation. When the Project's folder is unavailable,
**Choose new root** stays beside New thread, because it is then the remedy.
At 880px of page width and up the page has two columns: the main column holds
Threads, then Context, then Access and limits, and a 320px side column holds
the Repository card (Folders on a Work Project). Below that it is one column
in the order Threads, Context, Access and limits, Repository. The card floats
beside the main column rather than sharing rows with it, so it never stretches
to the list's height and Context follows Threads whatever the card's height.
The main column has no cards. A section is its label (Threads, Context, Access
and limits; the section label) over a hairline, then rows that each end on a
hairline, set straight on the page: text stands on the column's edge, so the
labels, the thread titles and the setting rows share one left edge and the
ages and the chevrons one right edge. Until 2026-12-08 every section was a
card, so a Code Project's page was five boxes in two columns (maintainer
request). The Repository card is the page's one card, in the Settings family:
a 12px radius, a 2% ink fill, a hairline, its title the section label. A Code
Project's planner, Starting workers and Show workers are settings, set once and
seldom read, so they wait behind one row, **Planner and workers**, first in
Access and limits (**Workers** on a host that has no planner). Its panel holds
the three as parts under their own headings, the planner's refresh an icon
control at its heading's end. The row's line names the planner thread once one
is designated. A proposal waits on the person's decision, so while one waits
the line says how many do and the row stands open without a press. A refused
Starting workers or Show workers choice says so in place of that part's
one-line description, so the panel neither grows nor keeps a blank line for
it. Until 2026-12-08 the three were one card in the side column, as tall as
the thread list beside it, and before December 2026 three cards of their own
whose descriptions ended in an ellipsis at the side column's width (maintainer
requests). The Repository card
holds the project's folders (the main folder first, labelled Main directory
or Main repository, in mono, read from home as `~/…` with the full path on
hover and for screen readers; when the main folder is the only repository the
host found there, its branch stands on that row and no Repositories list names
the folder a second time; then each extra folder as an Extra folder row
with Remove; then one line saying extra folders get the main folder's access
while checkouts and Git stay in the main folder (a terminal or saved action
can start in any folder), and **Add folder…**, which opens the native folder
picker on desktop and the host folder browser elsewhere), then the folder's
availability as a dot and a word, then one line on what the binding grants
(said once; the Git sentence is not repeated). A refused folder (one above home, a
system or credential folder, one inside or around another folder of the
Project) shows the host's reason on the card. The home folder itself shows the
host's warning, naming that threads may read and change every file in it while
its credential folders stay protected, with **Confirm** and **Cancel**;
Confirm adds it. A thread's environment
panel lists the Project's extra folders read-only, under the main folder, and
shows nothing when there are none. The Files tool lists the extra folders'
files after the main folder's, each file by its own name with its folder's
full path beside the size (in Code, each extra folder is a tree of its own beneath the checkout's, headed by its last component, and its files open in the editor), and the Overview's folder list adds each extra
folder's top level labelled with the folder's name. Rules for what an extra folder grants are
in [Architecture: Projects with several folders](#projects-with-several-folders). A thread is a
row of one line: the title, then the New activity, Follow-up and Pinned tags,
then the status as a small dot and a word in
a column of its own (the board's marks: the dot is hollow for ready, filled in
the page's ink for in progress, filled in the secondary ink for waiting and
done, red for interrupted; the word always says it. Waiting is a status, not a
warning: it took the amber warning ink here until 2026-12-07, while the board
drew it plain),
then the age in its short form (`2m`, `1d`); the date and time are Last
activity in Details. **Pin** takes the age's place while the pointer is on the
row or the row holds focus, so the age carries no tooltip, and a screen reader
still reads it; on a touch screen Pin stands in a slot of its own beside the
age. At
560px of page width and under the title takes the first line and the rest
follows on a second. The Project conversation is not a row here (see
[Project conversations](#project-conversations)). **Details**, a chevron in a
slot kept at the end of the line (so every row's status stands in one
column), pointing down and turning up when open as a settings row's does,
opens the rest under the row: approval posture, the branch, the full change
count with staged and committed-ahead, checks,
review, pull request, agents, recovery, why the thread is blocked, the
worktree, delivery and last activity. Until 2026-12-08 the branch, the change
size (`+6 −0`) and the age were a second line under every title (maintainer
request); the rest was a third until December 2026. An empty list says so and
offers **New thread**. A Work Project's threads are the sidebar's rows under
the same label and rule, their titles on the label's edge, closed by a
hairline. Settings
rows keep a 13px label, a one-line 12px description (a longer explanation is the
description's tooltip and its accessible description, never a paragraph) and the
control at the right, with switches in neutral ink. A row that opens a panel is
one button across the column (a heading around it, named "Manage" and the row's
label), with a chevron at its end and the hover wash a rounded band 12px wider
than the column on each side, and it keeps
8px above and below its two lines as a row with a switch does; a ghost
**Manage** button on each of them repeated one word down the page until
December 2026. Settings
rows split into **Context** (Memory, Instructions ([Octant instructions](octant-instructions.md#settings)), Design system on a Work or Code Project ([Project design systems](design-systems.md#the-design-system-panel)), Brand kit, Canvases) and **Access and
limits** (Provider access, Guardrail level, Developer tools on a Work
Project, Disposable desktop, Status file, Spend ceiling); a group with no
rows is not drawn. **Guardrail level** shows the level the Project's threads
start at and where it came from, changeable in one click, and is the same row
in Work and Code. **Developer tools** is the Work Project's switch for
showing developer surfaces (Git panels, pull request and review surfaces,
issue-tracker integrations, and the worktree and checkout pickers), off by
default, set only by a person. Its row says it changes what the Project shows,
not what its threads may do: a Work thread has the same shell, Git, and tools
as a Code thread at the same level either way
([Modes](../architecture.md#modes-chat-work-and-code)). Built today it shows
Project actions. A local Work Project's terminal shows whatever the switch says
([Project terminals](#project-and-provider-terminals)). On a server Work Project its
existing Settings → Permissions → Servers row instead offers the same default-off
presentation choice for saved actions; that row offers the person's Project
terminal whatever the switch says outside Strict, and only with it on under
Strict.
Only this window's bound Work Project offers **Open terminal** in that row;
the shell has Full remote SSH access and closes when the panel or that
presentation closes. Saved action authority remains separate. No general
tools pane is enabled ([Server Projects](server-projects.md#threads)).
Code Projects have no such row, since Code always shows them. Over an application ground the cards keep the
opaque card step even under Glass, and the header's text takes the start
screen's page-colour glow: set straight on the ground, the overview's rows
read through the ground's letters (October 2026).
Work's sidebar lists Chat and Work Projects only, with Work Projects bound to a
folder on a registered server beside them under **On your servers**
([Server Projects](server-projects.md)). When it has none and Code
has at least one, the empty Projects line says the Projects are in Code and
offers Switch to Code; a host with no Projects in any mode keeps "No Projects
yet."

The Add folder browser reads one directory at a time from the confined home root.
Because a filesystem call on a cloud-synced or network-mounted entry can block
indefinitely, the host checks a few entries at a time, bounds each entry's checks
and the whole listing, and lists an entry it cannot verify within the budget as a
plain folder. Such an entry carries only its unresolved name: binding it, or
choosing it as an export folder, measures the path again and refuses it when that
fails, stalls, or resolves outside the root. The client's request budget also
covers reading the response body. A browse that fails returns an explicit
failure the picker shows with Retry, and Retry re-issues the same folder and
search rather than restarting at the root.

The Project tree places each active thread under its listed Project or under
**No Project**, never both. No Project is a collapsible folder row following
the Projects with no horizontal divider or separate section heading. It is
absent when empty and does not create a Project or filesystem authority.
Sidebar search draws its results in the list's place and leaves every
group's collapse as it was. Status and the Activity feed are alternative views
of the same threads; neither is shown as a duplicate list beneath the Project
tree. **Status** is each mode's default until a person picks another
arrangement, and each mode keeps its own pick (a pick made before Status
existed is kept). By default it is one flat list with no headings, in the
order a person acts on it: the threads waiting on the person (an approval or
an answer) first, then the pinned threads and coordinators, then every other
thread newest first (maintainer decision, 2026-12-07). Settings › Sidebar ›
Headings in the thread list brings back its counted headings: **Pinned**,
**Needs you**, **Ready for review** (a finished turn nobody has looked at),
**Waiting** (a Code thread waiting on its pull request), and **Idle**
(everything else), newest first within each. A thread appears once, under the
first heading that holds it.

In Status and the Activity feed, **Working** (threads whose turn is running),
**Snoozed** and **Settled** sit together at the foot of the sidebar, below the list and
the Archive. The foot stays in sight while the list above scrolls, takes at
most 40% of the sidebar's height and scrolls inside itself beyond that, with a
hairline above it and no ground of its own: the list scrolls above it, never
under it, because an opaque ground drew a slab on the translucent sidebar (the
narrow drawer scrolls as one column, so there the foot sticks and paints the
drawer's opaque ground). Its headings have one form: the label, a trailing
chevron and the count at the right edge. Its rows are the list's rows: plain at
rest, washed when pointed at, and in the one selected look when open; the
hairline alone sets the foot off from the list. A running thread is listed only
there, with its spinner and live time; one waiting on an approval or an answer
is not working and stays at the top of the list (under Needs you with headings
on), with its Permission or Input word and how long it has waited. A pinned thread and a
coordinator keep their place among the pins, and in the Activity feed a thread
waiting on an approval or an answer sits under Priority whatever its read
state. Settled rows are the compact
shelf rows, each with how long ago it settled. With no threads above it, the
foot alone is the sidebar's list. The Project tree keeps both shelves below
its Project groups (maintainer request, 2026-11-24). A running thread changes
state on its own; in the middle of a long list it moved rows around and could
scroll out of sight. Each
heading is a fold button (`aria-expanded`) with its count and a chevron;
folded, it keeps the count and still shows the thread the workspace has open,
and a search shows every match. The window remembers each mode's folded
headings across a reload, as session storage, so other windows keep their own.
A mode with no threads at all shows a short first-run note in Status and the
Activity feed instead of an empty list: "No threads yet" in the secondary ink, then
"Start one from the composer. Your threads gather here." A search or filter
that matched nothing keeps its own message, which says nothing was deleted.

**Answering from a Needs-you row** (maintainer decision, 2026-11-28). A
Needs-you row in Status or the Activity feed whose thread the window does not
show, whether or not the row shows its Status mark, carries what the thread
asks and its answers on its hover card: the ask, then **Open thread**, **Deny**
and **Allow once**, the approval card's own words, with the approving answer
last. Deny has an edge and Allow once is drawn in the ink, each at least 72px
wide; in the accent and at the compact size they read as tags (maintainer
decision, 2026-12-03). Nothing is drawn under the row. A row whose thread waits
ends its second line in **Permission** or **Input** (a host that does not say
which is an older one and reads Permission) and keeps its height, so a thread
that starts or stops waiting moves no other row; the answers stood under the row
until the maintainer asked for that (2026-12-03). The row's right-click menu and
its overflow menu lead with Allow once and Deny, which is how the keyboard
reaches them, and what is asked is part of the row's accessible name. A thread the window shows is
the focused thread or one in another pane while the workspace is on screen. A
page that covers the workspace, such as Board, the Inbox or Settings, keeps the
panes behind it open but shows none of them, so their rows offer answers. The
answers appear only when the host lists exactly one request for that thread and
the host says it approves one tool call (`approves: "tool-call"`): not an
approval to enter or leave Plan, which changes the level the thread's later
turns run at and, leaving Plan, accepts a plan only the thread's card shows;
not an approval from a host that does not say what it approves; not a
question, a decision or a secret; not a subagent's or the agent's own approval
(which the thread finds rather than answers elsewhere); and not a Browser site
ask, whose site the card has no room to name. Otherwise, and in a window with no
pending-request reader, the card offers Open thread alone. Allow once and Deny send the
same answer command the thread's approval card and Home's Needs you card send,
through the clients the thread view already holds; Allow once never remembers
the answer for the Project, which stays on the card. The host re-checks the
answer, and a refusal is one quiet line under the buttons until the host stops
listing the request; an answer given from a menu has no such line, so a refusal
there opens the thread. The rows list from the window's own pending-request read,
the one that counts the threads a subagent or the agent itself holds waiting,
which re-reads on Work, Code and tool-approval changes; the sidebar does not
follow those changes alongside it. The sidebar adds a read
only for Chat navigation, which the window's read leaves out because a
streaming reply moves it on every delta, and only while a waiting row the window
does not show is listed: when Chat moved since the sidebar last read and some
listed row offers answers, or a waiting row appears or its thread moves. A row
does not know its mode, so a Code row that moves after Chat moved reads once
more than it needs. A sidebar shown again after it was collapsed reads once
when it lists a waiting row, since it cannot tell what Chat did meanwhile.
Never on a timer. A thread the window shows offers nothing:
its card is in the thread. A server Project's rows under On your servers keep
the Project tree's row in every arrangement, so they offer no answers in place;
the row opens the thread, whose card answers it. The arrangement belongs to the
local list above them, and giving the server group the answers would mean
moving it out of that list for one group.

Chat, Work, and Code keep the active mode's sidebar current with projection-only
navigation reads ([routes](host-reads-and-commands.md#sidebar-navigation-reads)).
Work bootstrap still validates Project roots, while
the Work navigation read uses only active Work Project and thread projections plus
in-process runtime state. Code bootstrap still observes waiting checkouts on the filesystem so a restart can
recover them; available and unavailable checkouts are not re-probed, and the
sidebar timer never walks the checkout tree. Inactive modes and hidden windows
pause those refreshes so background ticks do not contend with the next
interaction.

### Reply detail in the thread in front

The `reply-detail-cycle` keybinding (Mod+Alt+R by default) and the palette's
Reply detail commands act on the thread in the active pane, setting that
thread's own level, and only while that thread is on screen: a page or Settings
covering the workspace leaves no thread in front. The palette also sets the
default. The levels, the thread
menu, and where the levels are kept are owned by
[DESIGN.md: Transcript](thread-view.md#transcript).

### Jump to the next waiting thread

The `next-waiting-thread` keybinding (Mod+Shift+J by default) and the palette
command **Jump to the next thread that needs you** open the next thread waiting
on the person. The renderer reads the attention signals the sidebar and Inbox
already render and adds no host read. Each thread counts once, at its strongest
reason, in this order: approval, question, finished turn not yet looked at;
within a reason, in the order the signals are listed. The jump goes to the entry
after the open thread and wraps from the last to the first; when the open thread
is not waiting it goes to the first, and when nothing waits it does nothing and
the command is absent from the palette. A failed turn is not in the order: the
thread listing reports a failed latest turn, which raises a notification (see
[Desktop notifications](#desktop-notifications)) but is not in the jump order,
and a status is never inferred from silence.
A due follow-up is a reminder, not a waiting thread, and is left out. The
Status arrangement's **Needs you** and **Ready for review** headings are the
list-side counterpart, so no second priority group is added to the Projects tree.

### Project conversations

The pane's header names the Code Project and offers Conversation and Overview
after the name, where a thread's title stands
([Navigation and Projects](#navigation-and-projects)).
The conversation stays outside thread lists (the Project page's Threads among
them), status buckets, and the Board.
It shows worker activity, pending decisions and reports linked to their workers.
Project-wide listings name each worker’s coordinator. Opening a worker lets the
person inspect and steer it. **Open beside** focuses a visible worker or opens a
second pane, preserving the Project draft. A narrow window opens the worker in
place and offers a return to the Project conversation. Read state and pending
decisions are independent. **Load earlier reports** adds the next older page.
With Show workers off for the sidebar, working and needs-you counts for the
Project conversation's hidden workers appear on the Project row even when its
thread list is closed. The Status row setting controls those marks.
If a default open fails, ordinary opens show Overview for the rest of the window
session. Conversation and the pinned shortcut retry, and a successful retry
restores ordinary opens. [Coordinator threads](coordinator-threads.md) owns
identity, worker dispatch and reporting.

### Coordinators

[Coordinator threads](coordinator-threads.md) own the role; this section owns
where a coordinator and its workers appear. Built; rendered against mocked threads, not yet on the desktop app.

- **Where workers live.** A coordinator is the one thread a person talks to;
  its workers belong to it and are not part of the thread list (maintainer
  decision, 2026-11-15). By default a worker is not listed in the sidebar or on
  the board. It is reached from the coordinator: the Workers panel, the worker
  cards in its transcript, and Needs you. **Show workers** (below) lists them
  outside the coordinator again. Hiding changes only where a worker is listed,
  never what it may do or who sees its requests.
- **Sidebar.** A Code Project with coordinators shows a **Coordinators**
  section at the top of its Project tree, above its other threads. Each
  coordinator row has the coordinator mark in place of the thread icon. With
  Show workers off for the sidebar (the default) the row is alone: its workers
  are listed neither under it nor among the Project's other threads, and the
  row always reports how many of them are working and how many need input,
  through the [sidebar status policy](#sidebar-thread-status), so a hidden
  worker never hides a request. With it on, the row has a fold button
  (`aria-expanded`) that shows or hides its workers beneath it; folded, the row
  reports the same counts. Its workers are listed only under it, never again
  among the Project's other threads; finished workers follow the ordinary
  completion and settle rules. The window remembers each coordinator's fold
  state as session storage. A worker whose coordinator is not listed (stopped
  coordinating, archived, settled) stays an ordinary row. The Project's
  designated planner is listed among its coordinators.
- **Status arrangement.** Coordinators are listed under **Pinned**. Workers
  are left out unless Show workers lists them in the sidebar, and then keep
  their ordinary headings, with their coordinator's name as secondary text on
  the row.
- **Board.** A coordinator is never a board card: the host's board read
  leaves it out, the designated planner included. With Show workers off for the
  board (the default) a Project's workers are not cards either, and the
  Filters popover has no Coordinator choice for it. With it on, each worker's
  card carries the worker mark and names its coordinator (the id comes from the
  host), and the **Coordinator** choice asks the host for one coordinator's
  workers. A person's pick of a coordinator that stops being offered stops
  filtering.
- **Menus.** A Code Project's sidebar menu has **New coordinator**, and New
  thread's own button becomes it while the mode switch is on Orchestrator
  ([Sidebar](#sidebar)). It
  opens the ordinary Code draft under a "New coordinator" heading and makes the
  thread a coordinator once its creation is confirmed, before the first
  message is sent. The heading says in one line what a coordinator does, with
  **Start an ordinary thread instead** on its own line, and the composer comes
  next. Directly under the composer, before the start screen's suggestions
  and cards, one line states the coordinator's settings with
  their defaults filled in (the workers' level, check-ins an hour,
  back-and-forths, new workers an hour) and **Change…** opens **Coordinator
  settings**: **Workers start at** (this thread's level or lower, or always at
  one named level, Full access included) and a stepper per bound, each named
  with what it limits and its default
  ([Coordinator threads: Bounds](coordinator-threads.md#bounds)). The settings
  sat above the composer as a select and three number fields until 2026-11-15;
  most people keep the defaults, and the box for the work came after them. A thread's row menu keeps its everyday actions on top (Pin in pane, Pin, Rename; Mark as read or unread, Mark done, Settle (Un-settle once settled, or Reopen on a Code thread marked Done but not settled), Snooze; the pull-request destinations) and files the rest under **More**, with Archive last and alone (maintainer request, 2026-11-16). A Code thread's row menu has **Make coordinator**, a submenu
  with the same worker-level choice, or **Stop
  coordinating** on a coordinator (never on a worker); on a coordinator
  **Coordinator limits…**, which opens the same dialog with the three bounds,
  the coordinator's host-checked **Done when** conditions (view, add, remove,
  clear), and Save, without the workers' level, since the host refuses a later
  change to it; the **Wake when a message
  arrives** checkbox, on a worker the **Wake for coordinator** checkbox, and
  the **Continue after restart** checkbox, on until a person turns it off for
  that thread ([Architecture: Persistence](../architecture.md#persistence)).
  A Chat or Work thread's row menu carries the same **Continue after restart**
  checkbox, and a Work thread's the **Wake when a message arrives** checkbox.
  The same items appear in a Code thread pane's header menu (right-click the
  header), above Close pane, through the same handlers. On the designated
  planner the role item is left out, since its role follows the designation.
  A proposed worker's card above the coordinator's composer reads "<role> ·
  <model> · <why>" when the roles chose its model, and offers **Use Builder
  instead** beside Review and approve and Decline when the role is not
  Builder. Settings › Code › Coordinators holds **Starting workers**, **Show workers**
  and **Open workers per coordinator**, and a Code Project's overview holds its
  own **Starting workers** choice (Use Settings, Start without asking, Propose
  for approval) and its own **Show workers** choice after the Project planner,
  behind the page's **Planner and workers** row.
- **Show workers.** Settings › Code › Coordinators › **Show workers** has two
  checkboxes, both off by default: **In the sidebar** (workers listed folded
  under their coordinator) and **On the board** (worker cards and the
  Coordinator filter). A Code Project's overview has **Use Settings**, on by
  default, and the same two checkboxes; once Use Settings is turned off the
  Project's choice wins over Settings, and turning it on again removes the
  Project's entry. It is a view preference stored with the other Code settings
  (`coordinatorWorkerListing`, with per-Project overrides in
  `coordinatorWorkerListingByProject`). It carries no authority: it never
  changes what a worker may do or who sees its requests, and only a person,
  at a local window, changes it.
- **Workers panel.** A coordinator's pane header has a **Done when** button
  (showing the configured condition count and opening **Coordinator limits**)
  beside its **Workers** button
  (with the worker count, and a screen-reader note of how many need you) that
  opens a panel beside the transcript, and a sheet over it on a narrow window.
  The panel loads on first open. A **Playbooks** button beside **Workers** in
  the pane header opens a dialog with each live run of this
  coordinator (its steps in order with their state in words and, for a done
  step, where its result came from; a waiting ask step's question, choices,
  reason field where its author allows one, and when it is recorded
  unanswered, with **Withdraw**; **Stop run**) and the Project's saved
  playbooks with **Delete**, which asks once more. The dialog, its client and
  its schemas load on first press
  ([Coordinator threads: Playbooks](coordinator-threads.md#playbooks)). If
  the panel or the dialog cannot load, its slot says so in one line with
  **Retry**, and the rest of the pane keeps working.
  Sections, in order: **Needs you**, **Working**, **In review** (delivered
  with a pull request still open), **Done** (marked Done, or its pull request
  merged or closed; folded as "Done · N" with **Show more**), and **Settled**
  (settled without either, folded the same way; settling is not Done). Each row has the title, the state in words, the model
  (with the same fallback or chosen note as the Agents dock's worker row), the
  pull request link when there is one, and when it last changed; a row opens
  the worker. A worker waiting on a person is always under Needs you, whatever
  else is true of it. The panel reads the same window thread list the Agents
  dock's Workers section reads, so a worker this window cannot see is never
  listed, and it is offered only for a thread on this window's host.
- **Worker cards.** In the coordinator's transcript, each worker it started
  has a small card (title, model with that note, live state: Working, Needs you, In review,
  Done) at the end of the turn that was running when the host created the
  worker, from host facts, never agent text. Clicking a card opens the worker.
  A worker the transcript cannot place (created before the first turn, or turns
  not loaded yet) is listed at the end of the transcript. A worker started from
  an approved proposal is placed by when the host created it, which is the
  approval.
- **Opening a worker.** A worker opened from the panel, a card, or Needs you
  has a header line "Worker of <coordinator>" with the worker mark and a **Back
  to coordinator** control. Being open does not list it in the sidebar.
- **Marks.** The coordinator mark (the network glyph, "Coordinator") and the
  worker mark (the same glyph one step smaller and quieter, "Worker of
  <coordinator>") are a pair. Wherever a worker shows outside its coordinator
  (a sidebar row, a board card, a search result, a Needs you or Inbox row) it
  wears the worker mark in place of the thread icon.
- **Agents dock.** A coordinator's Agents dock has a **Workers** section under
  its own subagents: one row per worker in the window's thread list, with the
  provider's mark, the title, the thread's state in words (Working, Needs
  attention, Done, Idle), and how many subagents it handed off and how many of
  them are working. A worker whose model the roles chose also shows the
  model's name and, when it is not the role's main model, "fallback: <the
  host's reason>", or "chosen: <the coordinator's why>" for an override, or
  "chosen by you" after a person changed it
  ([Coordinator threads: Choosing the worker's model](coordinator-threads.md#choosing-the-workers-model)).
  A running worker the host moved on to its role's next model shows
  "fallback: <old model> (<account>) at usage limit; continued on <new model>
  (<account>)", or "unavailable" for an outage
  ([Coordinator threads: Running workers](coordinator-threads.md#running-workers)).
  A row opens the worker. In Graph, each worker's subagents
  are drawn under its row as the same cards and arrows a thread's own graph
  uses, and a card there opens the worker, since its subagents' pages and
  controls are the worker's. The List and Graph switch is offered when the
  coordinator or any worker has subagents. When the coordinator has more workers
  than the host reads, the section says subagents are shown for the most
  recently changed workers only, since an older worker's row cannot otherwise
  tell "not read" from "handed off nothing". When the host refuses the read, the
  rows stay and the section says the workers' subagents cannot be read here
  ([Coordinator threads: Seeing workers' subagents](coordinator-threads.md#seeing-workers-subagents)).
- **Requests.** A coordinator's workers' pending approvals and questions are
  one card in the stack of cards that ask above its composer, beside its child
  runs' requests, naming the worker with an Open worker action at the foot's
  start. The card reads the window's pending-requests read filtered to the
  coordinator's workers in the window's thread list, one request at a time with
  a choice between them; a finished turn's decision is not listed there. The same requests also show as
  rows at the end of the coordinator's transcript, one per request, answered in
  place
  ([Coordinator threads: Questions and approvals](coordinator-threads.md#questions-and-approvals)).
- **Proposals.** A coordinator's pending proposals show as cards above its
  composer (title, intent, **Review and approve**, **Decline**), beside the
  routine and memory proposal prompts, sharing the Project planner's
  read, review dialog, and one-decision-at-a-time guard. The review starts on
  the requested provider, model, and level and offers no mode above that level.
  A paired browser's Code workspace and the phone's Code thread screen show the
  same cards and decide them as a window does (maintainer decision, 2026-11-12;
  not built yet: today they are read-only there, with "Approve at a window on
  this computer" and no decision).
- **Owner devices.** The owner access recovery screen (phone, and a browser's
  owner section) shows a chosen Code thread's **Wake when a message arrives**
  and, on a worker, **Wake for coordinator**, each change under its own fresh
  unlock; the coordinator role is never there.
- **Needs you.** A worker's row in Needs you and the Inbox shows the worker
  mark and "via" its coordinator beside the worker's title, from the window's
  thread list. Requests are never hidden by Show workers.
- **Search.** Search lists workers, marked as workers, whatever Show workers
  says.

### Sidebar thread status

The sidebar speaks about what a thread is doing now with one vocabulary, in
descending strength: `working` (Working), `attention` (Needs attention),
`limited` (Limited), `woke` (Snooze ended), `unread` (Ready for review), and
`waiting` (Waiting). A row draws each as a word and its mark at the end of its
first line, in the state's colour, with the time after it, and says it nowhere
else on the row (maintainer decisions, 2026-12-04 and 2026-12-07; until then the
word ended the second line and the time the first): Working
with a spinner, Permission or Input for Needs you (a shield, or a question
mark; a wait on the person is not a failure, so the alert mark is kept for
Limited), Limited, Ready with a check mark for Ready for review, Waiting and
Snooze ended. The time after the word is the age since the turn started,
since the thread last moved, or until a limit resets, and for Ready the plain
age; with no state the line ends in the age alone. The longer words stay in the tooltip and the row's accessible name, which
says Ready for review and, for a wait on the person, Permission or Input.
Waiting (maintainer request, 2026-11-25; extended across Work and Code,
2026-11-26) is a Work or Code thread between turns that still waits on any item
shown in its unified waiting row: live background tasks, a pull request in Code
(its agent's watch, or babysitting or Auto-fix it repairs), a pending or missed
wake-up, or a working subagent (managed run, provider-started child observed
since host start, or started side-task child thread). The host projects the
earliest start of those waits as the thread's `waitingSince`, never while a
turn runs or waits on the person, and never for a settled or archived thread,
and the row draws a fading-clock mark and the word Waiting, with "6m" at the end
of its first line after the word (its tooltip "Waiting 6m"), as Working gives its elapsed
time. It ranks last because a watch or wake-up stays on after it wakes the
thread: ranked higher, every turn it started would hide behind "Waiting" and
drop out of a view saved for Ready for review, so the row says Ready until the
person reads it. `@octant/contracts`
(`SidebarThreadStatus`) declares the legal set because a saved Project View
persists it; `@octant/domain` (`sidebarThreadStatusPolicy`) owns the order,
labels, roll-up, and comparison, and its label record is typed over the
contract's union so a word cannot be added without a rank. A thread row, a
Project heading, a filter, and a sort all resolve through that policy, so they
cannot rank the same facts differently.

- **Limited** says a provider usage limit holds the thread's latest turn
  (maintainer decision, 2026-11-26). The row draws the alert mark in the
  warning tone with the time until the reset ("2h", its tooltip "Limited 2h")
  while the provider named a reset still ahead, and the word alone, named
  "Limited", when it named none or the stop is a billing one, which no clock
  clears. It ranks below Needs you, because a
  question or an approval is more urgent, and above Snooze ended and Ready for
  review. The thread stays in the active list; the Status arrangement gives
  it no heading of its own. The host decides which stop is current by the
  same rule as
  [the strip above the composer](thread-view.md#usage-limit-strip) (the latest
  turn still waits on the limit, and a stop released by a move counts only
  while its resume is still scheduled) and sends it on the thread's navigation
  row; the renderer reads nothing from text or timing beyond dropping the word
  once the named reset has passed on its clock, on the row's minute tick. A
  snoozed or settled thread says where it rests instead. A Work turn stopped
  on a limit, a stop a move released included, is therefore not reported as
  waiting on the person unless a request or a child also waits, so it raises no
  Needs you row, Inbox entry or early wake, as in Chat and Code. A side task's
  receipt still reads such a child as needing the person.
- Nothing to report is the absence of a status (`undefined`), not a word: no
  "Idle" mark, filter value, or sort rank exists. The Status arrangement's
  **Idle** heading only gathers the threads no heading above it holds; it is
  not one of the words, and its headings are phrased as what the person does next rather
  than as the status labels.
- Only facts the sidebar already carries are statuses. A failed run or blocked
  check is not inferred from silence; adding a status is a wire change that
  requires the sidebar to carry the fact first. This vocabulary answers what is
  happening now and is narrower than the board's delivery states.
- A folded Project reports its strongest status and how many threads reached
  it, each thread counted once at its own strongest status. The report is the
  mark its rows wear, appears only while the threads are hidden, yields its
  width to the row's hover controls rather than widening the row, and obeys
  the Status row property.
- A saved view's status filter keeps a thread whose strongest status is
  selected, from the same five words, Limited included. An empty or absent list means every status; a saved word this build
  does not know is dropped rather than refusing the view, and dropping every
  word means no constraint.
- Ordering by status puts the Project with the strongest status first, then
  more threads at that status, then recency, then name. Quiet Projects follow
  every reporting Project in that same recency-then-name order.

The filter and the ordering live in the Project View menu of both visible
modes, Work and Code, each with its own set of saved views.

## Thread visibility and completion

A Chat, Work, or Code thread has two resting states beside archive, both fields
on the thread aggregate rather than lifecycle values: **completed**, which
every client and the user guide call **Settled** (`completedAt`, set by a
person, by Mark done, or by the host when the thread's agent finished or a
Code thread's pull request merged, and refused by each mode's service while a turn runs or the thread waits on the
person) and **snoozed** (`snooze.until`, an overlay
that hides the row until the wake time and wakes it early when the agent needs
the person or a turn that was running at snooze time ends). The sidebar files
both in collapsed shelves below the Project groups and derives snooze
visibility from the clock; no host timer wakes a snooze. The Work and Code
boards leave out completed threads until they are reopened. A person sending a
thread a turn reopens or wakes it on the server. A running thread may be
snoozed; one waiting on the person may not, and the wake time must be ahead.
Settling drops the pin and any snooze.

**A thread is not settled before its side tasks and child work are done**
(maintainer decision, 2026-11-25). The host decides this for every way of
settling, in Chat, Work and Code: a person's Settle is refused with a sentence
naming what is not done, Mark done marks without settling, and the finished
report and merged pull request passes below leave the thread alone. Not done is
a started side task whose thread works or needs the person (its receipt's
Working and Needs you), one whose report is still owed here, or a child run
that still runs, Octant-managed or the provider's own. A provider's child
counts by its last report since this host started, because a report is not
proof of a process and a host that stopped took its children along. A finished
child run whose result is only unread does not refuse a person's Settle; the
two passes still leave such a thread alone. Done is a child that is quiet with
no report owed, or archived, deleted or purged. Only the thread's own
children count, a side-task offer nobody started never holds it, and stopping a
child's reports does not make a working child done. A report the parent's own state keeps from
being delivered (a Work thread marked Done, a mode that is off, a Code worktree
that was cleaned up) does not hold the settle, so there is always a way out; a
report waiting only for the thread's running turn does, since that turn's end
delivers it. A settle skipped for this is not tried again on a timer. A child
the person continues after the parent settled brings the parent back with its
report.

**A side task's report keeps the parent's snooze** (maintainer decision,
2026-11-25). Its turn runs while the parent stays hidden until the same wake
time, in Chat, Work and Code. Besides the wakes above, the snooze ends early
when that turn fails; one that completes, or that the person stops, wakes
nothing, and a usage-limit snooze keeps its own rules. A snooze that had
already ended with the turn it was set during is dropped when the report's turn
starts, so that turn does not hide the thread again. A report the thread cannot
take yet changes neither rest, however often it is retried. A remote helper's
result keeps the snooze the same way, in Work and Code, and waits while the
parent is marked Done ([Agent runs](agent-runs.md#delegation-and-managed-child-runs)).
Managed child results are not changed by this.

One host sweep archives
completed threads of every mode once their completion is older than the
`completedThreadArchiveAfterDays` shell setting (default seven days, `null`
for never), re-deciding against each mode's authoritative record and
journaling the ordinary thread update as the `system` actor. It archives only.

**Settle when done** (Settings › General › Threads, **Settle threads when
they're done**, `putAwayThreadsWhenDone`, on by default; maintainer request,
2026-11-24) settles a thread once it is done, so finished work leaves the list
without a second click. The agent settles its own thread: when a Work or Code
lead's `octant_report_finished` passes, the host settles the thread, as the
`system` actor, once the turn that filed the report completes, since a thread
cannot settle while its turn runs. An agent may also settle a thread with
`octant_threads` `organize` `settle`
([Thread messaging](thread-messaging.md#agent-to-agent-messaging-and-sibling-reads)),
which runs a person's Settle command under the same refusals. It acts on that completion, and again only as
described under open follow-up suggestions below, and only
when the completed turn is the one the thread's latest finished report names
(the Work turn id or the Code operation id) and that report is still fresh (a
later file change leaves its checks unproven), so a person who un-settles the
thread keeps it. A turn that failed, was
cancelled or stopped to wait settles nothing. The host retries for a few
seconds while the runtime still reports the just-completed turn as live, and
stops once a newer turn starts, the report goes stale or the switch is turned
off. It leaves alone a coordinator, a thread with child work still running or
unread (the provider's own children and Octant-managed helpers alike),
and one whose finished turn left a decision for the person. A person's **Mark
done** on a Work or Code thread also settles it in the same journaled update;
**Un-settle** (the reopen command) brings it back, as does a new message (a
Work thread marked Done takes no message until reopened, and its Done banner
keeps its **Reopen**). A Code thread is also settled by the host, journaled as the
`system` actor, once a pull request it delivers merged: one Octant's own
pull-request operations recorded for it, or one on its delivery branch in its
delivery repository (for a server thread, whose target is a placeholder, the
repository those operations ran in). The merge counts from the thread's own
evidence, or as the Pull requests refresh cache records it, since a merge made
outside Octant reaches that cache and not the thread's history. A pull request a
tool call of the thread only touched (reviewed, commented on, or merged for
another thread) is linked to the thread, but its merge delivers nothing here and
does not settle the thread. Both are cached reads; the host makes no GitHub call
for this. An opened pull request, a
finished investigation and a local commit are Done on the board but do not
settle the thread by themselves: a merge or the agent's finished report is the
evidence that the work is over. The host checks every
two minutes and leaves alone a coordinator, a thread whose child work is still
running or unread, and a thread whose finished turn left a decision for the
person. It records on the thread every merged pull request it has accounted
for (`putAwayForPullRequests`, at most 32, matched across a repository rename),
so a thread a person brings back with Un-settle or a new message stays out of
Settled until a pull request merges that is not on that list. Pull request
numbers order creation, not merging, so a lower number merging later still
counts, and a merge one cache drops while another still shows (a GitHub
sign-out empties the refresh cache) never reads as new. A thread whose turn runs or waits on the person, including an agent's
approval that outlived a restart, keeps its row: Mark done still marks it, and
the host tries again on its next pass. Settling never marks a thread Done;
with the setting off nothing settles on its own and the host reads nothing
for it.

**The host does not settle a thread that holds an open follow-up suggestion**
(maintainer request, 2026-11-29), because a thread left the list as soon as its
work merged while its next step still waited. A suggestion is open while it is
in the latest reply's set and the person has neither started it as a thread of
its own nor dismissed the set; the predicted next message is not a suggestion, and a later reply
replaces the set. This holds both of the host's own passes, finished report and
merged pull request, and no other way of settling: a person's Settle and **Mark
done** settle at once. Dismissing is journaled on the thread, so it reaches
every window and survives a restart. When the person dismisses the set, or
starts the last open suggestion as a thread of its own, the host looks again at
once through the same settle path and rules: a merge the thread has not accounted for settles it, and so does a
fresh finished report whose turn is still the latest one and completed, unless
the thread has been settled since that report, which means the person brought it
back. **Use prompt** puts a suggestion in this thread's composer, so the work
goes on here: the suggestion stays open, and keeps holding the host's own
settle, merge pass included, until the next reply replaces the set; the host
does not look again for it.

A settled thread shows "Settled 19m ago" with an **Un-settle** button above its
composer in Chat, Work and Code; a Work task marked Done shows its Done banner
instead. A row's hover slot offers **Settle**, or **Un-settle** once the row
has settled, in place of Archive, which stays in the row menu.

**Dragging a row within the sidebar** (maintainer decision, 2026-11-26) uses the
same pointer drag as a drop on a pane. Dropped on the **Pinned** group a Code
row is pinned; on the **Settled** shelf a row is settled. Dragged out of the
Pinned group, the Settled shelf or the Snoozed shelf, onto anywhere else in the
list, a row is unpinned, un-settled or woken (with the list's headings off a
pinned row has no Pinned group to leave, so no drop unpins it). Snoozed is never a target,
because a snooze needs a time; the row menu and the palette keep it. While the
row is over a target, that group or shelf takes the pane drop's wash and the
dragged label leads with what letting go does ("Pin", "Unpin", "Settle",
"Un-settle", "Wake"); a list that shows no Pinned group (the Project tree, or
Status with nothing pinned) or no Settled shelf draws a slot for it while a row
is dragged. Each drop sends the mode's ordinary command through the row menu's
own handler, so the host decides and a refusal shows its sentence. Every drop
has the row menu's item as its keyboard path, and the drag has no animation of
its own to still under reduced motion.

**Undo** (maintainer decision, 2026-11-26). Every sidebar state change the host
accepts offers **Undo** in a notice for five seconds: pin, unpin, Settle, Mark
done, Un-settle or Reopen, snooze and wake, whether it came from the row menu,
a drag or the palette. Undo is a new person command, never a rewrite: it sends
the inverse command (Un-settle for a Settle or Mark done; Mark done again for a
reopened thread that was marked Done; Wake for a snooze), and the host may
refuse it like any other, its sentence then showing. Mark done on a thread that
was already settled is undone by Reopen, then Settle, and then Pin if the
thread had been pinned (since Settle clears the pin); any refused step stops
there. Undoing a wake snoozes the
thread again only while its old wake time is still ahead; otherwise the thread
stays awake and the notice says so. A newer change replaces the notice.
Archive has no Undo, because no command takes it back. While the notice shows,
⌘Z (Ctrl+Z off Apple platforms) runs it, but only with focus outside a text
field, an editor and a terminal, which keep the chord as their own undo; it is
not a remappable binding.

**Settled** is the only name people see for this state, beside the board's
Done: the sidebar group, the row-menu actions (**Settle**, **Un-settle**), the
Review page action, the Settings rows and the host's refusal sentences all use
it. It is a name only.
The stored `completedAt` field, the `complete-*-thread` commands, the
`completedThreadArchiveAfterDays` setting and the `thread-completed` end reason
keep their names, and it is a different state from a Work thread marked Done.
The shelf's `data-shelf` value stays `completed`, separate from its label.

The **Review page** lists the threads waiting for review, by one predicate
(`isWaitingForReview`: unread, not working, not on a shelf), so every count of
them and the page's rows never disagree. A Code thread's
checkout diff remembers Unified or Side by side in this window, set from the Review bar's
**More review actions** menu together with Ignore whitespace (maintainer request,
2026-11-16; the menu's button wears a dot while either is off its default, and
the menu offers Reset); Settings ›
Code supplies the default only while that thread has no stored choice. Rows run oldest
first, by the host's reported finish time where it has one. The detail panel
reads the thread's last reply, the Code board's check facts, an Octant-run
check after the last turn where one exists, and the checkout's diff; Chat rows
show the reply only. A thread whose finished turn asked a decision shows the
ask and its options (the Needs you row, embedded) above the full reply; its
number keys pick an option while the row has focus, and the option is sent as
the thread's next turn. Work navigation projects no unread flag, so Work threads
never count toward To review and never list here; the page's Work wiring
(send-back refuses and points at the thread's composer) waits for that flag. Settle, Snooze and send-back go through each
mode's existing commands and show the host's refusal in one line; mark-seen
moves the read cursor. Its single-key commands are page-scoped keybindings: they
may be a bare key because only the focused page dispatches them, and the
window-level listeners never run them. Focus left on the window's body is not
the page; when the control holding focus leaves with its thread, the page takes
focus back so its keys keep working. The page holds no pull-request action
and no destructive one. Code's **Review N changes** tile and the command
palette open it.

A thread stopped on a provider usage limit that disclosed a reset can also be
hidden until that reset — a distinct command whose wake time the host derives
from the journaled limit fact, never from the caller, and refuses when no such
stop exists or its reset is unknown or already past. `snooze.origin` records
who parked the thread: absent means a person's ordinary snooze, `usage-limit`
means the host's. The choice is independent of the durable resume opt-in —
hiding authorizes no provider turn, and a dispatched recovery lifts only the
snooze the host set, never one the person set.

### Deferring a pending question or decision

Home, Inbox and Review let a person defer an answerable Chat, Work or Code
question, or a Work or Code decision, using the existing future-time presets. The condensed row stays in
the attention list and its count, after active requests, with **Bring back now**
and a link to the thread. The shell clock restores its answers when the time
arrives. Thread visibility, the original questionnaire and draft answers do not
change. Deferring never answers a question, grants approval or resumes a turn.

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
Transcript offsets require the same first loaded row and viewport width. These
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

A window keeps in memory what the eight Code threads that left its panes last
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
shell reads the title from the navigation rows instead, and a rename made in
any window reaches every open pane. A thread pane's title row is its
drag handle. Its text starts 20px after the sheet's left edge, or 20px after the room the
window's controls take on that row while the sidebar is hidden (see
[Window frame](../../DESIGN.md#window-frame)), the thread column's own inset, and does not move when a
thread opens or the dock opens: a breadcrumb (the Project in meta text, a slash, and the
title), then the environment mark (a small neutral tile holding a laptop glyph
when the thread runs on this computer, a cloud glyph and the host's name when
it runs on another host) and the pull-request chip. With content tabs open the
mark leads the tabs as before. The Project keeps its width (capped at a fixed character count,
not a share of the header) and the title truncates first (it shrinks much
faster, down to a floor of about six characters; a mark or chip the handle would
then cut is not drawn); without a
Project the breadcrumb is the title alone. A pane that shows a Project's own
page, or a Code Project's conversation, is named by the Project alone: the
mark and the name in the same place, then on a Code Project the Conversation
and Overview switch where the title would be. In a narrow header the Project's name
drops to its mark (the mark stays, and the slash goes with the name) only once no Project action is
inline; in a window showing several Projects the name folds the same way, and
its 10ch cap applies only at 680px and under. The title then truncates and keeps
its full text in the tooltip. The branch is not repeated here: it
is in the line under the composer, beside the thread it runs. While the host projects the thread as executing, a "Running" chip (a neutral wash, not the theme's tint) with
a spinner follows them; it carries no elapsed time because the host does not
report when the turn began. A thread whose turn is parked on the agent's own
approval, or on a question the turn asked, is not running: the chip reads
"Needs you", with no spinner, until someone decides or answers. A surface that is not a thread shows no environment mark.
With content tabs open the bar holds the drag handle and the tabs alone: the
Project and the Running or Needs you chip leave it. A Project name ahead of
the tabs read as one more tab, so it moves into the handle's tooltip ("Project
· Drag to move or split"), and the line under the composer still names it; each tab
carries its own thread's state, a spinner in place of its provider mark while
it runs and a small warning dot after its title while it waits on the person.
At phone width (680px and below) the title row drops both chips so the title
stays readable; the line under the composer names the
Project and branch there.
The model stays in the composer, not the title row. The tile holds its glyph
so a later per-environment icon can replace it in place. Tab
geometry and close-control presentation are shared with dock tools under
[Content tabs](#content-tabs).

These tabs add no persisted layout or authority.

**One conversation to a pane.** A thread opened in a pane, from the sidebar,
a link, a search result or a drop, takes the place of the thread the pane
showed: the title row never holds a second thread. Threads live in the
sidebar's list, and Back and Forward walk the ones a window has shown. Until
2026-11-16 every thread a pane had shown stayed as a tab (a single click
replaced a previewed one, a double click kept it), so the title row grew a
second list of threads beside the sidebar's and read as a browser's tab strip
(maintainer request). Tabs remain for what is opened over a conversation: a
file, a preview, a canvas, image creation. They keep their place when another
thread opens, and a row restored from storage that still holds several
threads keeps the one the pane shows. A file, preview or canvas opened over a
thread always opens beside it, so the row keeps the way back to the
conversation.

A thread row drags out of the sidebar the same way from either arrangement,
Status or the Project tree. Chat and Work threads share that list but not a
layout, so a row is dragged as the kind of thread it is, and a row of the
other mode dropped on a pane opens the way its click does, the window
following it to that mode, where the host would refuse to place it.

**Moving tabs and showing them side by side.** A tab drags the way a pane's
title row does, through the same drop rules: dropped on another pane's edge it
splits that pane and opens there, dropped on a pane's centre it opens in that
pane, and any tab of a pane that holds more than one (its conversation and the
files, previews or canvases over it) may split its own pane, so a file's tab
dragged to its pane's right edge lands beside the thread the pane shows. The pane's open tab does so too: the pane first shows the neighbour a
close would show, then the tab is placed. (Carried with its pane, the open tab
had no drop target anywhere in the pane it was in, and dropped on another pane
it took the whole pane, its other tabs with it.) A pane's only tab moves its
pane, as the title row does. A tab that moved out of a pane leaves that pane's
tab row. ⌘-click (Ctrl-click off Apple
platforms) adds a tab to a selection or takes it out; Shift-click selects the
run of tabs from the open one to the clicked one; a plain click clears the
selection and opens the tab. Selected tabs carry a wash between the plain and
the open one, and their names say "selected" to assistive technology. Two to
four selected tabs dragged onto a pane, at its centre or an edge, or **Show
side by side** from a tab's context menu, lay out in that pane: two side by
side, three in equal columns, four as a 2×2 grid, in tab order. More than four
keeps the first four and says the rest stayed as tabs. With no selection,
**Show side by side** puts the right-clicked tab beside the open one. The
layout is made of ordinary split commands, so closing or resizing a pane
afterwards works as for any split, and a placement the window's authority
refuses (another mode or host) is refused with the usual message.
Threads of one mode and host can be pinned or dropped into
that tree, from any of that mode's Projects; pointer activity and keyboard input make exactly one pane active,
and the pane's drag handle (its title row) alone marks it visually, with no
other border, fill, or badge. The pane region carries `aria-current` and its
accessible name for assistive technology. Increased-contrast mode also fills
the active pane, as a contrast fallback and the one exception to the handle
alone. The older plan's separately "marked active pane" is superseded. Completed layout operations go through
server-authoritative workspace commands. One visible tree belongs to one host
and one mode; each pane keeps its own Project's authority (maintainer
decision, 2026-11-14). The window's context names a lead Project, the one a
layout is stowed under; a pane of another Project records that Project's
context, which the host resolves from the pane's surface and never takes from
the renderer. A turn in a pane reaches only its own Project, the window
reaches the Projects its visible panes show and no more, and closing a pane
ends its Project's reach. A cross-mode or cross-host placement is refused or
offered in a new window, and so is a preview or Canvas of another Project.
In a window showing several Projects every pane's title row names its Project
at every width, and its accessible name reads "Project, title"; the dock,
skills and plugins follow the active pane's Project. A single click on a
thread the window does not show still moves the window to that thread's
Project, stowing the current layout; a click on a thread of a stowed layout
that held several Projects brings that whole layout back with the thread's
pane active. Server Projects mix with local ones the same way, and their
root-backed surfaces still fail closed. Design and rationale:
[Threads from several Projects in one window](mixed-project-panes.md).

Dragging a sidebar thread onto a Chat, Work, or Code composer attaches that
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
Showing several Projects adds no reach here: a Code thread's
composer attaches Code threads of its own Project only, and any other
composer the Code threads of the window's lead Project, exactly as in a
window that shows only that Project. Image and file drops, and dropping a thread on a pane rather
than its composer, stay pane and attachment behaviour.

**Files dropped on a row.** Files dragged from the computer onto a Chat, Work
or Code thread row open that thread the way a click does, and the files go to
its composer once it is open, through the composer's own attach path, so every
limit, model check and message a drop on the composer has applies. Until the
composer opens they wait in this window's memory only (a reload drops them, as
a draft keeps no attachments), at most eight for a thread; past that the
person is told to drop the rest on the composer. A composer that is asking the
host whether Sees images can describe a picture takes the waiting files once
it has the answer, so a picture is not refused on the model picker's word
alone. A Chat composer holds at most one message's attachments (20) and says so
for each file past that, however the files arrive. When a drop of several
files has some refused, the window's notice names each refused file and its
reason, since the composer's own warning clears when it takes the next file.
A drag that carries no files passes over the row.

### Find in a thread, and a new thread from a selection

⌘/Ctrl+F in an open Chat, Work, or Code thread opens a find bar pinned to the
top of the transcript. It matches text in every row, including rows the
transcript has not mounted, shows "n of m" (or "No matches"), highlights the
matches, and steps with Enter and Shift+Enter or the arrows. Escape or the close
button dismisses it. The shortcut does nothing while focus is in the code editor,
a terminal or the Browser pane, which have their own find
([Browser toolbar](#browser-toolbar)), and it acts only in the thread the
person is in. This is separate from Thread Search, which looks across threads.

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

In a Work or Code thread, selecting text inside one assistant reply offers
"Add to chat" and "New thread from selection" as small actions under the reply
and in the reply's right-click menu. Add to chat puts the selection in this
thread's composer as a quote chip, as Chat's Add to chat does
([Thread view](thread-view.md#quotes-recalled-prompts-and-large-pastes)).
New thread from selection opens the new-thread draft in the same Project and
mode with the selection prefilled as a Markdown block quote. It is a draft
only: nothing is sent until the person sends it, and the new thread has exactly
the authority a new thread in that Project has. A Project that is archived or
unknown opens nothing.

## File editing

Work's Files previews offer Edit for plain text and Source for Markdown. The
person may switch Markdown between Preview, Source and Split; switching views
keeps the editor model and its undo history. Wide layouts place source and
preview beside each other, and narrow layouts stack independently usable
regions. Code keeps its file editor and adds a file breadcrumb and a Problems
list whose rows reveal the reported range in the current file.

Work edits apply only to existing ordinary files, including files in an
approved extra folder. Saved artifact versions, attachments, PDFs, office
formats and images retain their viewers and external handoffs. Text source is
loaded in full through an independently authorized source route; preview chunks
may be normalized or truncated and are never editable source. A local window
may manually save inside the current Work Project at its existing access level;
this human action grants no agent write, shell or Code authority. Plan refuses
editing. The source route is not admitted for paired-device principals.

Work source editing accepts regular, single-link UTF-8 files up to 5 MiB,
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
transaction. Code retains its existing file-helper save path.

Both editors share Commands, Find, Replace, Format, Go to line and Editor
settings. Preferences cover wrapping, indentation, spaces or tabs, visible
whitespace, minimap and opt-in format on save. Settings stay on the person's
client. A Code file additionally exposes the language-server outline and
selection-to-agent review. Language capabilities and launch authority remain
owned by [Language services](language-services.md).

In a Code thread a file opens inside the **Files tool**, in the dock beside the
thread, and a plain click never replaces the thread with a Code file tab. It
lists the whole bound folder, and a file opens through a host-minted target id
and opaque reference, never a path; a forgotten or cross-Project token resolves
to nothing. The
tool is a file viewer: the open files (name and ×) are the tabs of its pane bar,
where Refresh and the tree toggle are the bar's actions; under the bar a
breadcrumb path in muted ink with the checkout's name at its end,
then the editor filling the tool, and the file tree as a column 260px wide,
narrowing with the pane to 180px (28% of it), at the right with its filter field on top in a 32px row on the pane's 12px inset.
With no file open the editor's place holds one quiet centred line. The tree
toggle used to stand in a row of the editor's column, and in a pane under 480px
that column collapsed to the toggle's 40px and stood as an empty gutter left of
the tree (measured 2026-11-15). A single click on a tree row previews
the file in the one italic tab that the next single click replaces; a double
click on the row or the tab, or an edit, keeps the tab. In a tool narrower than
480px the tree and the editor take turns: the tree fills the pane, and choosing a file closes it. The editor draws no eyebrow and no
rows of text buttons: Save (only while the buffer is dirty) and Open externally
are icon buttons in the tool's bar, and Commands, Find, Replace, Format, Go to
line, Outline, Send selection to agent, Editor settings, Find references in
checkout, Preview rename, Find quick fixes and **Open in main area** are items of
one **File actions** menu there, with Monaco's own shortcuts unchanged. Open in
main area is the only way to open a file as a workspace Code file tab, which
draws the same actions at the end of the path's row. The file's name is its
tab's; the pane names it once more only in the quiet path (a title row of its
own drew "package.json" three times). The editor boxes its current line only
while it has the keyboard; an editor just opened boxed line 1. Markdown
(`.md`, `.markdown`), HTML (`.html`, `.htm`), and SVG (`.svg`) files offer an
inline **Preview / Source** toggle in the Files viewer: HTML renders inside a
strictly sandboxed `<iframe sandbox="">` (no scripts, same-origin, forms,
popups, or top navigation) and SVG renders as an `<img>` (never inline DOM).
Verified images (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.avif`, `.ico`,
`.svg`) within the 5 MiB limit render read-only as images; non-image binary
files and files larger than 5 MiB open as a read-only metadata notice; on a
local desktop window for a local checkout that notice offers **Open in default
app** through the existing desktop file-open bridge (without requiring a
configured external code editor), while a paired browser or remote session keeps
the plain notice with no desktop-open button. Tree rows are 28px, 13px
text at weight 400 in the reading ink, with 12px of indent per level. A folder is
a 12px muted chevron (rotated when open) and its name, with no folder icon; a
file is a 16px glyph by kind and its name: TypeScript, JavaScript, data
(`json`, `yaml`, `toml`, `xml`), style (`css`, `scss`), document (Markdown and
text), image, shell, package (`package.json`, lock files, `Cargo.toml`,
`go.mod`), Git (`.gitignore`, `.gitattributes`), other source, and a plain
file. Under the Colour style each kind takes a hue from the palette roles,
paired with its own glyph; under Mono and Increased contrast the glyphs keep
the muted ink (maintainer decision, 2026-12-10; the tool stays named Files).
Dotfolders, dotfiles and ignored folders (`node_modules`, `dist` and the like)
are drawn in the muted ink. Rows ellipsise long names, mark the selected file
with the full-row selected fill, take a hover fill on the others, and end a changed file's row with a small dot (warning for modified,
success for added) read from the host's Git observation; the incomplete-tree
note is one muted line.

In a Code checkout, select lines or point at one and choose **Which turn wrote
this?** in the editor. The popover gives the recorded turn's time, provider,
model and prompt excerpt. **Show in thread** reveals that turn in the
conversation. A line may instead say **Changed outside this thread**,
**Not yet recorded**, or **History unavailable**. The reading relates a line to
a recorded turn window and can include another writer's edit during that turn.
Save an unsaved draft to attribute the displayed version. A local window or a
device paired by this computer's person may read a thread it can open.
Server Projects have no local line history.

Closing a Files tab, a file opened in the main area, the Files tool, or
its Code thread asks about every affected unsaved file, even if Files is
no longer visible. Closing one view of a file that is still open in
another view does not ask: the buffer stays open there. **Save** uses the
file's existing revision check; a failed save cannot close the file.
**Don't save** drops that draft, and **Cancel** leaves the target open.
Switching threads, hiding the dock and moving a tab do not ask. Desktop
window close uses the same check for that window. See [Quitting](#quitting)
for a quit across windows. If a window does not respond to the check, a
native confirmation offers Cancel or Close anyway; a missing reply never
approves a close on its own. A window closed anyway stops taking input
until it closes or the close or quit is cancelled, so it cannot gain
edits while another window asks.

Unsaved text is kept locally on the client, separately from pane references,
messages and the host journal. Code recovery keys include the endpoint, checkout
and file identity; Work recovery uses the authorized host, Project and a stable
opaque key for the physical root and file path, so temporary listing tokens do
not lose a draft on host restart. A recovered draft retains its original source
revision. A newer disk version requires comparison and an explicit choice to
keep the draft against that version or discard it; Save never silently adopts
a newer baseline. Failed local storage keeps edits in memory with a warning to
save before closing. That warning stays visible while any draft remains
unpersisted, even when its baseline or another draft was stored successfully.
Saving or discarding removes that file's recovery copy.
Opening source is authorized before a recovery copy is shown.

Code's content search offers literal, case-insensitive replacement in its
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

### Files a reply cites

A file a Code, Work, or Chat reply cites opens in that thread's Files tool,
beside the thread (maintainer request, 2026-11-30). A citation is a Markdown
link whose target is a path (absolute, under `~/`, relative to the thread's
folder, or a `file://` URL) or inline code that names a path with a folder,
either with an optional line (`src/app.ts:42`, `#L42`). It reads as a link, as
code when it was written as code
([DESIGN.md: Transcript rows](../../DESIGN.md#transcript-rows)); activating it
opens the file, never the browser. Where a surface cannot show the thread's
files, a cited path stays plain text rather than a web address.

The renderer sends the path as written and the host places it, because only
the host knows the thread's folders and its own home.

- **Code**: a file inside the checkout opens in the editor at the cited line,
  as a tree click does (defaulting to Preview for Markdown, HTML, and SVG when
  no line number was cited, with a one-click **Preview / Source** toggle). A
  file elsewhere on the host opens read-only in a tab of its own named by its
  full path, with no Save, edits, or selection to the agent.
- **Work**: `GET /api/work/files/cited` resolves the path against the Work
  Project's main folder and extra folders first, returning a host-minted opaque
  preview reference that opens in Work's file preview. A path outside those
  folders follows the same host read-only rules as Code and opens read-only in
  Work's Files tool. A server Work Project refuses with an honest notice because
  its files have no local preview.
- **Chat**: Chat has no bound Project folder and its authority is never widened.
  `POST /api/chat/cited-file` refuses relative paths, refuses all host paths
  under Strict, refuses protected files, and refuses non-host-person callers;
  otherwise it opens the file read-only in a Files dock tab for that session
  (never offered from Chat's `+` tool launcher).

Reading outside a bound folder is the person's own act, as a terminal they open
is: the host gives it to a local window and to a device its person paired at
Full, refuses every other caller, and refuses a path the person's
protected-files list covers for everyone. Under Strict it refuses any file
outside the thread's bound folders (all host paths in Chat), symbolic links
included: the open refuses a link in any part of a host path, so the file read
is the one judged. A verified image within 5 MiB renders read-only via `<img>`;
HTML renders inside `<iframe sandbox="">` with no scripts or same-origin access;
SVG renders via `<img>` and never inline DOM; oversized images and non-image
binaries show the read-only notice. A server Code Project's thread places only a
path relative to its folder, since an absolute one could name either machine. A
refusal is one line above the viewer, naming the path and the host's reason.

### Thread tools in a paired browser

A paired browser's Code thread shows its tools in one row above the
conversation, and one tool at a time opens beside it, or under it in a
window narrower than 1200px (maintainer request, 2026-11-30): **Files**
(below), **Review**, **Simulator** when the checkout holds an Xcode project,
and **Browser**. Review is the desktop's Review of the checkout's changes,
opened at the turn a changed-files card names. Staging and reversing hunks
just run in a Full-access thread; below it, a device its person paired at
Full or at Approve and steer confirms each on the page, where a window
confirms natively ([Architecture: Remote clients](remote-client-authority.md#remote-client-authority-and-pairing)).
Simulator is offered to those same devices, and Browser to a device the
host's own person paired at Full, whose captures and prompts it reads.
Simulator is the desktop's device pane over the session
([Device workbench](device-workbench.md#device-pane)); Browser is the
thread's Browser drawn live, which the person takes over and hands back as
the desktop's Browser tool does for a paired device. A citation in a reply
opens Files. A Work thread there shows the same row with **Browser**.

### Files in a paired browser

A paired browser has no dock, so its Code thread offers **Files** beside the
Desktop button: the same viewer as the Files tool, as a panel beside the
thread where the window is at least 1200px wide and under it where it is
not. It lists the thread's folder, opens its files, and opens the files the
thread's replies cite, all over the device session. A device the host's own
person paired at Full edits and saves a checkout file as a window does, with
the same revision check and the same question about unsaved edits when the
panel closes (maintainer request, 2026-11-30); the save is journaled as that
device. Any other session sees every file read-only ("Read only on this
device"), and the host refuses its save before the route. A cited file
outside the folder stays read-only for everyone. Open in main area and the
desktop's external open are not offered. The host judges each read, so a
device that can open the thread reads its folder, and only the person reads
a cited file outside it.

## New thread and Home

A person starts from two screens, in every mode (maintainer decisions,
2026-12-03 and 2026-12-04). These are the rules; each widget's rows, wording
and reads are specified in [Start screen](start-screen.md).

- **New thread** holds only what starts a thread: the question, the composer
  and the row under its box, the mode's suggestions as one row of plain chips,
  and a foot line ("2 threads need you · 3 working · Home"). No list, card,
  tile or activity panel stands on it. The column starts a fixed distance below
  the sheet's top, so nothing under it can move it, and while the composer loads
  New thread draws its own outline. See
  [Start screen: New thread](start-screen.md#new-thread).
- **New thread starts from a list of Projects.** The compose button, Mod+N and
  the palette open a palette-shaped list of the mode's Projects (search, each
  with its computer and folder, the current one first and marked, Mod+1 to
  Mod+9, No project where the mode allows it); Enter picks and Escape changes
  nothing. Picking opens a ready draft whose question names the Project as its
  own picker, and whose one tool is Environment. New thread returns to an
  unsent draft instead of listing.
- **Drafts.** A draft with words is kept, on this client only, until it is sent
  or discarded, survives a restart, and is listed in the sidebar's **Drafts**.
  Save draft (beside Send, or Mod+S in the draft's composer) keeps it and opens
  a new one; Discard is in a Draft row's menu and the draft's own menu. Nothing
  reaches the host before Send. See
  [Start screen: New thread](start-screen.md#new-thread).
- **Links** open a draft the person reviews; a link never sends, and the
  host decides authority at Send as for any draft (maintainer decisions,
  2026-12-07). `octant://<mode>/new?prompt=…` (mode `code`, `work` or `chat`)
  opens New thread holding the prompt; it may add `projectId`, or for Code
  `repo=owner/name` (or `host/owner/name`) and `branch`, and `provider`,
  `model` or both; a draft cannot pick an existing checkout, so a link cannot
  name one. The provider and model apply to that
  draft only and are never remembered; one the window does not offer leaves the
  mode's usual choice and says so. A repository that more than one Project uses
  opens the one with the latest activity and offers Switch Project; one no
  Project uses offers Clone and Start without a Project. `octant://<mode>/thread/<id>?prompt=…`
  fills that thread's composer, and `octant://code/pull?repo=owner/name&number=<n>&prompt=…`
  fills the composer of a thread linked to that pull request, or opens a Code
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
  Home, the sidebar's head, Mod+Shift+H, the palette and the foot line open it,
  and Back returns to the workspace. Chat, Work and Code open the same board. It
  has no frosted or glass cards; its tiles are the in-page card, unblurred, on
  the veil. See
  [Start screen: Home](start-screen.md#home).
- **What opens at launch.** A window that puts back no thread opens Home when
  the host has threads and New thread when it has none; a restored thread or
  page, and first-run setup, stay as they are. A person who presses or types
  while the thread lists still load keeps what they are using.
- **The board.** Widgets in reading order on four columns from 1,080px of board
  width, two from 576px and one below, each Small, Wide or Large. A tile's box
  follows from its size and the board's width alone: it is the same while it
  loads, when it is empty and when it is full, and no tile comes or goes while
  the page is open except by the person arranging it. The default board is
  Needs you, Working now, Usage, Your pull requests, Today, Recent work, New
  issues and This week, then Handovers in the desktop app.
- **States.** Loading is still bars in a tile's slots; empty is the read's one
  sentence in the first slot; unavailable and failed are one sentence with at
  most one button. A tile is never hidden because its read is unavailable or
  empty, and failed is never drawn as empty.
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
- **Customize Home** arranges the board in place: a grip to drag a tile or move
  it from its menu, the sizes the widget offers, Remove, and an Add tile that
  opens the widget gallery, which floats where Environment does. Each change is
  stored at once in the `homeCards` shell setting's `board`; Reset brings back
  Octant's default board.
- **Widgets from plugins** are data-only `home-widget` components through
  install, trust and enable, drawn by the host from the same reads
  ([Plugin boundaries](plugin-boundaries.md)).
- **Needs you elsewhere.** Board cards, the command palette, the Inbox, and the
  Review page read the same host list as Home's Needs you and answer in place
  through the same commands. Every one of them answers an approval only when
  the host says it approves one tool call; an approval to enter or leave Plan,
  or one whose host does not say, offers Review request (in the palette, only
  the thread's row), which opens the thread. The desktop menu bar lists the
  same waiting threads but only opens a thread; it answers nothing. See
  [Needs you across surfaces](start-screen.md#needs-you-across-surfaces).

**Inbox GitHub rows.** An assigned pull request or issue wears the state glyph
and colour the pull request and issue lists use (open green), named for
assistive technology ("Open pull request", "Open issue"). The meta line reads
`#number · owner/repository`, then "Review requested" for a review request,
then the age. The unseen dot sits in a fixed slot at the row's trailing edge, so
reading an item changes a colour and moves nothing. The assigned-work read
lists open items only. A draft pull request carries the search result's draft
flag (optional, so an older host still decodes) and wears the draft glyph in
grey, named "Draft pull request"; merged and closed cannot occur.

### List pages and empty states

Running and Done today are sidebar lists and To review is a master-detail
page with its own keys, so they keep their own layouts; they do not render the
Inbox row. An empty list page ends in one action: Inbox, To review and Agents
offer Start a thread; Artifacts, the Image generator and Agents describe in two
short lines what the page is for beside their existing add button. The
Projects list shows each Work or Code Project's thread count at the trailing
edge in place of "Available"; only a state that needs the person (Archived,
Relink required, Unverified) is a word. Issues open on the current Project's
GitHub repository when the Project has one and the host has used it. The
Agents page's header holds one switch, Active work, Runs and Graph (Graph only
in a wide window), and opens on [Active work](#active-work). Runs and Graph
share one toolbar row: search, one Filter menu (Status and Mode as two
labelled groups), and a "…" menu that holds Save as Canvas. A run's Open thread shows while the pointer or focus is on its row and
always on touch, keeping its space; pressing the row still opens the run's
detail (maintainer request, 2026-11-16). The Artifacts toolbar is search, one
Filter menu (Kind, Project, Mode and Tag as radio groups), the gallery and list
switch, and the tabs. Automations has one "New automation" button in the page
header; it opens a menu of Describe with Octant and Create manually, each with
its sentence as the item's description, and the two-card creation section is
gone. The toolbar is search, the List and Calendar switch, and one Filter menu
(Status, Group, Sort, Mode and Show completed). Every Filter button reads
"Filter" with the number of non-default choices, says it in its accessible name
("Filter, 2 active"), and its menu ends with Reset filters while anything is on.
The Automations notice about notification delivery sits under the list, and the
suggested templates are a three-column grid of equal-height cards, kept in the
empty state beside the same single button. The Automations list query carries
each Automation's last seven runs (oldest first) and the 30-day totals over the
caller's visible Automations, so the page shows a run strip per row and a header
summary without a request per Automation (maintainer request, 2026-11-17).

The Automations list is one table under a quiet head of column names
(Automation, Recent runs, Next run, On). A row leads with a mark for what
starts the routine (a clock for a schedule, a hook for an event, a folder for
new files), then its name and one plain line of what it runs on and its
Project, up to its last seven runs as small blocks (green completed, red failed
or interrupted, grey running or skipped, oldest on the left; only runs there
were, and "No runs yet" in the meta ink for a routine that has not run: seven
outlined blocks on every new row read as a loading skeleton, maintainer
request, 2026-11-29), the next run as a day and time with "in 21h 55m" under it
("On event", "On new files", "Paused" or "Done" where there is no time, with
when it last ran; Paused is the meta ink beside a neutral dot, never the
warning hue), its on switch, which pauses and resumes it, and a "…" menu (Open
details, Run now, Archive). A paused routine's name, mark and runs step back
while its switch stays at full strength. The toolbar shows the 30-day totals
("25 of 100 enabled · 299 runs in 30 days · 49.8% succeeded") and New
automation is the page's primary button. In a narrow list the runs column gives
way first; the trailing columns have fixed widths, so nothing moves when a run
arrives or the switch flips (maintainer request, 2026-11-17).

The Agents List view and the Artifacts list view are tables of the same kind:
one quiet head of column names over the rows, each row one press that opens the
item and is named for it, and the row's other cells read as its description.
Agents shows Agent (the task, with its thread, mode, Project, and provider and
model on a quiet second line), Status, Started, Run time and Usage. Started is
the app's short age ("18h ago", "2d ago"), and a running run's dot is the
accent and breathes, apart from a cancelled run's grey. Run time counts only
while a run is live: a run summary has no end time, and its last update moves
when its result is acknowledged or delivered. A cell with nothing to report (a
stopped run's time, usage the provider did not report) is a dash in the meta
ink, never zero, and says "No run time" or "No usage reported" to a screen
reader; an estimate says Estimated. Blank, two of the five columns were empty
on most rows (maintainer request, 2026-11-29). Artifacts shows Name (with
Project and kind under it), Tags, Shared and Edited, with sync state, Export and Versions in a trailing cell. Controls
that act on a row (Open thread, Acknowledge, tag editing, sync choices) sit
beside the row's press, never inside it. In a narrow list the figure columns
give way first, and their head cells with them (maintainer request,
2026-11-17).

The three pages share one toolbar: the search field 20rem wide on the content's
left edge, then the rest (Automations' totals, Filter, the view switch in words,
More) ending on the right edge. Artifacts' switch reads Grid and List, and how
its list is arranged (By Project, All, By tag, Shared) is the Show group at the
top of its Filter menu, as Group is on Automations, so every table starts one
row under the toolbar. Show arranges rather than filters, so it is not counted
on the Filter button and Reset filters leaves it. Before, Artifacts had an icon
switch and a row of tabs of its own, and the search ended at a different x on
each page (maintainer request, 2026-11-29).

### Inbox page

The Inbox opens as a few flat cards in one readable column, not as sections
under rules.

- **Title line.** "Inbox" in the page title role (`--oct-text-2xl` at the strong weight, shared by every destination), and on
  its baseline, in the secondary ink, one sentence of state in the person's locale:
  today's date and what waits ("1 thread is waiting on you.", "3 threads are
  waiting on you."), with the urgent count when there is one. An empty page has
  no such sentence: its Needs you card already says nothing is there (maintainer
  request, 2026-11-16). There is no greeting by time of day and no separate
  count line.
  Refresh is a quiet icon button with a tooltip at the trailing edge.
- **Columns.** The content keeps a measure of 980px, left-aligned under the
  title's inset, and opens to 1240px in a window 1200px wide or more; a wide
  window leaves ground, it does not stretch the cards. The To-dos page keeps the
  same measure, so both pages end on one right edge; it has no card, so its
  field, toolbar and list sit on the page itself.
- **Cards.** **Needs you** is the left card and **GitHub** and **Linear**
  stack to its right: Needs you takes a 560px column when the page's own width
  (a container query, not the window's) is 900px or more, and every card is one
  column below that. Each
  card's label sits inside it at the top in the meta ink. The Needs you filters
  (All, Urgent, Decide, Stuck, Finished, with counts) are quiet chips at the
  trailing edge of that label row and filter only that card. An empty Needs you
  says what will show up there in one sentence, with Start a thread as its one
  quiet text button. A GitHub or Linear source still loading is one quiet
  skeleton row, never a sentence that reads as an error; empty and failed are
  one sentence in their card.
- The Inbox shows no plan usage: that reading lives in the usage ring round the
  rail's account face and the account menu's Plan usage group, the start screen's composer line and Settings › Usage (maintainer
  request, 2026-11-18).
- **Inset.** A card's label, its rows' glyphs and text and its notes stand on one
  16px inset, and a row's trailing items end 16px in, on the filters' right edge.
- **Rows** in every card carry no rule between them; the row under the pointer
  takes the quiet hover fill with the row radius. Screen readers meet the title,
  the state sentence, Needs you, GitHub, then Linear.

## Tool lifecycles

In current Code Review, **Select Git hunks** (an action in the toolbar's ⋯ menu) opens separate **Index → Working
tree** and **HEAD → Index** comparisons. The selected unified hunk shows its
file and both line ranges before Stage, Unstage or Reverse. Selection always
uses exact whitespace, independently of the ordinary diff's display preference.
Reversal asks confirmation and changes only selected unstaged hunks; its
confirmation does not bypass ordinary approvals. Plan may inspect these
comparisons but cannot mutate. Unsupported binary, rename, conflict or
unavailable bytes are explicit. After applying, Review rereads the index and
working tree. Stale selections require a new comparison; captured run and Git
History views do not offer mutations. When a Code thread is in Plan mode, its
read-only Git, Pull request, Terminal, and Tests panes offer a **Change mode**
button beside the Plan-mode notice that opens the composer's mode menu so the
person can choose a mode themselves; nothing switches automatically. The
authority, native preflight and writer
rules are in [Architecture: Code](../architecture.md#modes-chat-work-and-code).

Thread utilities live in the side panel (the right dock) outside the split
tree. Every open tool is a tab in the panel's one tab bar: the Browser is one
tab whose pages are a row under its address bar, and every Terminal session is
a tab of its own; [Side panel tabs](#side-panel-tabs) owns the bar, the page
row, its + menu, the split and the moves. Tiles in columns and rows (at most two columns of three) came
before it: a tile's bar named its tool beside the tool's own row of pages,
arranging lived on a context menu few people found, and three tiles in a
column left each too short to use, so the panel shows one tool, or two side by
side when the person splits it (maintainer decision, 2026-12-05). A thread
keeps its open tabs, the tab in front and its split as window-local
presentation in local storage: it grants nothing, starts nothing, and the
bottom panel never has one. Only the tabs on screen are mounted; a tab behind
them is not, as a hidden tab never was, while its shell or page keeps running
on the host. Each tab on screen resolves its own availability against the
active pane, and the panel still never shows another pane's content. A layout
stored before the tabs opens as tabs and loses none: every tool it held stays
a tab in the order it was opened, the tool in front stays in front, two
columns side by side become a split of the tool in front and the top of the
other column, and a tool that stood as a minimised card is an ordinary open
tab.

Under the tab bar each tool on screen is a flat pane that shares its edges
with its neighbour and with the stage: no gap, no corner of its own and no
shadow, one 1px line between two panes
([DESIGN.md](../../DESIGN.md#depth-and-material) owns the material). A pane
has one bar, 32px, that holds the tool's own controls and names nothing, since
its tab names it (navigation as words, actions as icons, status as text; when
they do not fit, each view switch folds into one control naming the current
view, then every named control — word buttons, view switches, icon actions and
menu buttons — folds into the one More menu before any state the tool reports
about itself does; state is the last thing to leave the bar and then it is the
menu's first rows, whole, with a badge on the More button in the worst tone
any folded state reports; a control the tool draws itself never folds and only
then may take the one secondary row under the bar, which nothing else may
share). A tool with nothing to put there has no bar. The two sides of a split
have a divider whose hit area is 8px wide, centred on the line between them,
as the sidebar's is; it is empty at rest, shows the strong border while
hovered and the meta ink while grabbed, and keeps no accent line after a
click. A drag resizes the two sides, neither narrower than 280px, Escape
abandons it, a double click returns them to an even split, and a focused
divider takes the arrow keys (Shift for a larger step, Home and End for the
ends of its range), is named for the two tools it sits between and reports its
share as `aria-valuenow`; the share is part of the window-local state. A
native Browser page stays in the window while the divider is held: it follows
the divider live, held 40px clear of the pointer on its own side so it never
takes the drag, and it is placed at the final bounds when the divider is let
go. A tab is dragged only along the bar, so no drag takes the page out of the
window.
A menu, popover, toast or panel takes the page out of the window only while its rectangle meets
the page's, the rectangle it settles into rather than the 98% it arrives at on its first frame; a
dialog's or sheet's backdrop always does. Taken out for any menu anywhere, a page
went blank whenever More tools opened in the thread's header, nowhere near it (maintainer report,
2026-12-05). While an overlay holds it out, the pane shows the page's last picture instead of an
empty area: a display-only picture the window asks its own host for (at most one every two
seconds, refused to a window or thread that does not own the page), taken as the page leaves and
once shortly after it first appears, so the first menu already has one to show.
The page's bounds are sent one at a time, so a page taken out and put back is never removed after
it was shown again. At 960px and below the panel is a sheet over the page (a
floating container with its own 16px corner) with the same tab bar, showing
one tab at a time and never split, so its pane is the same flat pane with no
neighbour. A split is offered only where the tool room the thread's minimum
leaves holds two 280px sides and the panel's own handle (568px), so a split
that is offered is never then drawn one above the other. Where the window has
960px of tool room a split widens the panel to it (480px a side); with less
the two sides share the room there is, and once the person drags the panel's
edge they follow that width, down to their floor (568px). A split kept in a
window that has since narrowed stands one side above the other, neither
shorter than 140px. The thread keeps its 560px minimum beside a split (from a
1100px window up), so a split never takes the thread under it or moves
Environment, which floats. A tool the bottom panel takes leaves the bar, and
one that becomes unavailable says so in its own pane while the other side
stays. Opening a tool in the side panel leaves the bottom panel open; only a
tool the bottom panel already shows leaves it for the side panel.
The shell loads each tool through `dockModuleRegistry`; modules under
`apps/web/src/dockModules` receive only declared inputs and contain render
failures. Review owns local Working tree and Git History views. History reads
through `GitHistoryReader` and the authenticated Code checkout-read boundary;
its Git subprocesses are network-denied and its data is an ephemeral read,
not a second journal. Git History stays read-only at every level, Plan
included: browsing or refreshing it never fetches, checks out, stages, reverts
or resets. Pages anchor to immutable Git tips, and commit details
compare immutable object IDs with an explicit parent for merges.
Review also owns Local commits: the commits on the thread's branch that its
upstream does not have, or that its base branch does not have when it has no
upstream, each opening to its own diff. The host picks the comparison and
names it in the view; it never fetches. A listing holds the newest 100
commits and says when older ones are not shown. **Ignore whitespace** is one
per-person choice, kept in the browser profile and followed by every mounted view, that the Working tree and
commit diffs apply by asking Git for `-w`. It changes only the diff text: the
changed-path list, line totals and checkout state token are unchanged.
Local review findings belong to the Code thread and checkout that supplied the
comparison. When the person resolves a finding they can add a correction note
to propose a [repository lesson](octant-instructions.md#repository-lessons) in that
thread. A completed turn's changed-file row opens that file in Review only
when its recorded checkout is still the thread's binding. Older receipts that
did not record a checkout say so; a rebind never retargets their files. Review
shows its current captured comparison for an unversioned receipt. A receipt with a
retained turn capture opens that exact version instead; it never substitutes
today’s Working tree for missing captured evidence.
Changed-file receipts and Review cover the checkout only, not extra Project folders.

A running local Code turn can publish versioned comparisons from the durable
working-tree checkpoint recorded when it started. Each capture names its turn,
checkout, starting tree, captured tree, immutable journal cursor, version and
capture time. These are checkout observations that can include another person’s
or agent’s writes, never proof of exclusive authorship. Relevant normalized file
edit/diff events and admitted app-managed terminal write completion or timeout
request captures; text tokens, generic tool progress and passive metadata reads
do not. Bursts coalesce for 500 ms, background captures start at most once per
five seconds, and one in-flight capture owns a twenty-second deadline. Explicit
**Capture now** requests one bounded current comparison of the same live turn.
Every capture rechecks current standing Project access, operation, model,
checkout and writable posture, including after queued native work. The existing
root authority must still resolve the original Project binding, repository and
checkout, including the admitted physical directory identity; replacing a root
under the same IDs cannot authorize fresh capture. Plan can read
retained captures but creates no scratch-index capture. Missing baselines,
server/unreadable checkouts, changed bindings, expired authority and failed
capture have explicit unavailable states; none silently reopens another source.

A capture retains at most the existing 256 KiB diff limit in the bounded,
deduplicating Code evidence store. Binary files, omitted paths and truncated
patches are visible; partial captures cannot anchor a new line finding. The last
valid version remains readable while another capture runs or fails. A delayed
failure notice belongs only to its own capture attempt and cannot supersede a
newer successful version. Final
capture precedes a settled receipt when authority and the original baseline are
still available; otherwise the missing final capture is explained. Temporary
native checkpoint anchors are released even after cancellation. Host close or a
purged/rebound owner permits no late fresh preview or orphaned captured bytes.
These observations create no execution grant or persistent unattended owner.

Captured Review pins the person’s displayed immutable version. Newer and final
versions are announced separately and replace it only when the person chooses
**View newer capture** or **View final capture**, after the bytes’ length, digest
and UTF-8 are validated. File selection and scroll survive refresh/reconnect;
a selected path absent from the chosen version requires a new selection.
Existing notes retain their original capture and never follow the displayed
version silently. The shared whitespace preference is preserved, but this view
labels its bounded display-only behavior **Ignore edge whitespace**: paired
leading/trailing-whitespace-only changes are unhighlighted in unified view and
Monaco ignores trim whitespace. This does not claim full Git `-w` equivalence;
canonical bytes, source line numbers, captured version and note references stay
unchanged. Opening the current file in an editor remains separate from reading
its captured compared regions.

The person selects a real source line on the original or modified side of a
retained Working tree or run diff. The host binds the local finding to its own
comparison evidence, digest, revision and side. Reconstructed hunks identify only
those compared regions, never the full file. A deleted file supports its captured
original lines; binary, missing, purged and uncaptured lines say why a line note
is unavailable. Outdated anchors stay visible on their original revision and are
never moved silently. Legacy findings remain readable with unrecorded comparison
identity labeled explicitly.

Creating or resolving a local note journals review data and grants no execution;
it works in Plan under ordinary thread, checkout and Project access. The person
may select open findings to prepare a bounded correction request in that same
task's editable unsent draft. Existing draft text, caret and extra context are
kept, including while the task is busy. The request names its selected finding
versions and captured anchors and says which files or comments were omitted.
It sends, queues and approves nothing automatically. Ordinary send or queue
delivery revalidates the typed references and records outside-content provenance
before the provider reads; missing or changed provenance refuses actionably.
Editing prose preserves its references. Clearing a damaged reference requires
clearing the imported draft or preparing a truthful replacement, not silently
retaining the excerpt as trusted plain prose.

Line notes are the lighter way to answer a turn from its change view
(maintainer decision, 2026-11-14) or a pull request from its diff
(maintainer decision, 2026-11-21). In Review opened from a turn's changed-file
row, and in a pull request's diff (Review › pull request › Changes and the
dock's pull-request review), the line-number button on either side of the diff
opens a note anchored to that file, side (new or old) and line; the note may
extend through a later line on the same side. Notes stay pending in that view,
where the person edits or removes each one. They are this window's unsent
drafts: they journal nothing and close with the view. **Send notes** sends them
together as one ordinary follow-up message through the normal send path, so
mode, access level, Plan and every host check apply unchanged. On a pull
request's diff a small thread picker under **Send notes** chooses which linked
Code thread receives the message, defaulting to the first linked thread (as
Auto-fix does); with no thread linked, notes can still be written and **Send
notes** is disabled with "Link a Code thread to send notes". Sending line notes
never posts comments or reviews to GitHub, which stays a separate explicit
action. The message lists each note with its file, side and line or lines, the
first line's text quoted and cut to 120 characters, then the note. Send waits
while the thread runs a turn or a pending note is being edited. Notes count as
sent once the host accepts the message, whatever its turn then does, so a turn
that waits, stops or fails never invites sending them twice; only a refusal
keeps them. On a turn's change view, a line note carries no finding reference:
its message is plain person text, the same as typing the quoted line into the
composer, so the outside-content record that a correction draft's references
take does not apply. On a pull request's diff, the host checks the observed
pull request's author against the signed-in `gh` user before starting the turn:
when they match, the message is sent as plain person text; when they differ or
either cannot be read, the host marks the thread as having read outside content
first (the same mechanism Auto-fix uses) and refuses the send if that mark
cannot be recorded. Local findings and their correction draft stay the path for
review that is tracked and resolved.

After a correction, Refresh reads the new comparison and latest recorded checks.
Checks that lack a comparison binding are labeled as such. An agent reply never
resolves a finding: the person inspects the resulting changes and explicitly
resolves or dismisses it.

A pull request opened in Review shows, under its header, an **Automatic
actions** section with two switches: **Merge when ready** and **Auto-fix**.
Each has one status line under its name that says what it is doing now (off,
on and waiting on checks, reviews, or a conflict, merged, turned off by
GitHub; on and watching, waiting while you type or while a turn runs, last
woke the thread and which try, stopped and why). Auto-fix names the linked
thread it wakes, the first linked one; with none linked it stays off and its
hover reason says to link a thread. A refused or unsupported change keeps the
switch where it was and says why in one alert line under the section. The
review re-reads the switches every 20 seconds while open. Turning Merge when
ready on first opens an inline confirmation naming the reviewed head, as Merge
does. Under the switches a **Your actions** section holds the person's own
controls: the pull request's labels (a button removes one) and the
repository's other labels (a button adds one; no free-text label), a comment
box, a reply box on each open review thread, and Close or Reopen pull request.
A comment or reply says it posts under the person's name; a refusal is one
alert line under the section, and, until a paired device uses the same controls
(not built yet), it is told only the desktop window can do it.

**The Pull requests reading pane.** The destination reads a pull request beside
its list; the dock's Review tool keeps the one-column arrangement above with
the same actions and refusals. The pane has three regions. The header comes
first: the state pill with "repository #number" (a link to the pull request on
GitHub) at its start and, at its trailing edge, icon buttons (Open on GitHub,
Copy link, Refresh), a quiet Open chat button, a **Merge** split button
(primary; the chevron's menu picks Squash and merge, Merge commit or Rebase and
merge, squash by default; Merge still asks first in an inline confirmation
naming the reviewed head) and a "..." menu holding Close or Reopen pull request;
then the title in the page-title role, a byline (author, age) and the branch line
(base ← head, with "N files +added −removed" in success and danger ink). Under
the header a tab row (Summary, Changes, Timeline, and Guide where the host offers
guides) carries the checks said in words at its trailing edge ("All checks
passed", "2 failing", "1 of 3 running", "No checks"), with a stale note beside
them when the checks could not be refreshed and nothing while they load. On
Summary the description is markdown at 13px with a 720px measure; Summary holds no form. Changes lists commits, changed
files and the diff (with clickable line numbers and window-local line notes sent
to a linked Code thread). In a local window each changed file has a Viewed
checkbox that reads and writes GitHub's own viewed state for the person, a file
GitHub reset after a new push shows "Changed" in the strong ink, and the list opens
with "n of m viewed"; on a paired device the list stays plain. A mark made
after a push moved the head is refused and asks the person to refresh and
look again. Guide lists the
review guide written for this push: numbered stops, each a bordered row with its
title, a "Needs your decision" warning badge where it applies, why it matters,
and its anchors as quiet `path:start–end` buttons that open Changes at that
file; a stop with no anchor in the diff says "Not anchored to the diff." J and K
step between stops and mark the current one with the accent border. A meta line
names the stop count, the model and the head, with Rewrite at its end. A guide
written for an older push sits under a warning row, "Written for an older push.",
with Rewrite; with no guide yet the tab offers Write guide, and with no guide
model picked it says where to pick one (Project settings, Pull request reviews,
Guide model) and runs nothing. A closed or merged pull request keeps its guide
to read and offers neither Write guide nor Rewrite: "Guides are written while
a pull request is open." A guide for an older push still says so there. While a run is going it says "Writing a guide for
this push…" and looks again every few seconds. The Guide tab and the Viewed
checkboxes load with their own module the first time they are shown. Timeline lists the reviews and comments, newest last, then
the labels, review-thread replies, the comment form and the review form
(Approve, Request changes with a note) at the end. The status column (260px,
sticky) is icon rows (stacked in the wide layout, inline with labels in a 104px column elsewhere): Merge status (one
sentence), Checks (failing first, View all), Reviews (each reviewer's latest
state), Comments (a count that opens Timeline), linked threads, and Automatic
actions as two compact switch rows whose sentence is a tooltip and still read to
a screen reader; the freshness line ends it. There is no Request reviewers action: no host command asks a
reviewer. The header and the tab bar span both columns, above them. The text column (720px) and the status column (260px) sit together with a 32px gap on one grid
that the header, the tab row and the body share, so the tabs and the title start at the text column's left edge and the
actions end exactly on the status column's right edge (the actions are 2px apart and fit the
column; none reaches past it), and switching a tab moves none of them. There is no divider line
beside the status column. The block is centred in the pane, except where centring would leave
more than 96px between the pane's edge and the text (a pane wider than 1204px, a window of about
1900px or more with the sidebar open): then it sits 48px in from the pane's left edge, so the
reading column stays near the list. The **Merge** control is one split button: the label and a
20px chevron share the small button's height and radius, divided by one 1px line inside the
ink fill. The Summary tab opens with a quiet Description disclosure (a 12px label with a chevron, open by default) that folds the prose.
A description's headings step down from 17px to 14px, its paragraphs read at a 1.6 line height, its lists keep their bullets and numbers, and a table's header cells are 12px meta ink. Where the pane is under 760px the status column folds under the header
as the same icon rows on Summary; on the other tabs it is not shown, and the header already names the author and the branch. Loading, an
unavailable read and a missing detail are each one quiet line, not a card.
Rules and limits
are owned by
[Architecture: modes](../architecture.md#modes-chat-work-and-code).
The side panel's toggle reveals the panel only when the active pane has a bound thread
or a valid launchable tool. A start screen (the welcome screen, or a new task in
Chat, Work or Code before its thread exists) has no side panel, no bottom panel,
no controls for them in its header and no change count, with a Project chosen as
well, and nothing opens them; a request made there is dropped, so it cannot
surface when a thread appears. They return once the task has a thread
(maintainer request, 2026-11-18; see
[Start screen: Welcome screen](start-screen.md#welcome-screen)). The one
exception is a draft's Environment, its button and its card, which say where
the thread will start and are drawn by the draft itself, not the side panel
(maintainer decision, 2026-12-05; see
[Start screen: New thread](start-screen.md#new-thread)). An available empty
side panel opens on a centred **Open a tool** launcher listing every tool the
thread can open (with single-letter shortcuts for the primary tools) instead of
duplicating Environment inside the side panel (maintainer decision, 2026-12-06);
its top bar holds the **+** at the start and the bottom-panel and side-panel
toggles at its trailing edge ([Side panel tabs](#side-panel-tabs)).

**The thread's header controls.** Each thread pane's header ends with
**Environment**, whose card floats over that thread (see
[Right dock and bottom panel](#right-dock-and-bottom-panel)). While the side
panel is hidden, the focused thread header also ends with the bottom panel's
toggle (**Show bottom panel** / **Hide bottom panel**, where the thread can have
one: not in Chat, and not in a window 960px wide or narrower) on the left and
**Show side panel** on the right. Once the side panel expands on a wide window,
the bottom panel's toggle (left) and **Hide side panel** (right) move to the
trailing edge of the side panel's top bar, keeping both panel controls at the
window's top-right corner while Environment stays anchored to the thread header
(maintainer decision, 2026-12-06). **Maximize panel** leads them there while a
tool is open (see **Maximize** under [Right dock and bottom panel](#right-dock-and-bottom-panel)). Each is the shell's
icon button with a tooltip; the panel toggles carry `aria-expanded` and the side
one `aria-controls` the panel. Each toggle draws one glyph whether its panel is
shown or hidden, the family's 16px bottom-panel outline for the bottom panel and its
16px right panel for the side one; the pressed face and the name say which
(maintainer decisions, 2026-12-09 and 2026-12-10). Hiding a panel closes nothing: it keeps its tabs,
the tab in front and any split, and showing it brings back the same panel. The
side panel's visibility is the window's, so it holds across threads, and
`Mod+Shift+B` (`toggle-side-panel`, see
[Reserved keybindings](#reserved-keybindings)) shows or hides it from anywhere a
thread has one, a focused Browser page and a text field included. With only
Environment's card open the panel is not drawn, so its toggle reads **Show side
panel** and shows the panel, + and all, beside the card. That ask is the
thread's own: another thread with only its card open still shows the card alone.
Environment's button never shows a panel the person hid: pressed while the side
panel is hidden, it opens the card alone, though the panel holds tools, and the
panel stays hidden in every thread until its own toggle, a tool's button or
something that opens a tool asks for it. Closing the card leaves it hidden too
(maintainer report, 2026-12-09: the card brought the hidden panel back whenever
the panel held a tool, because one flag showed both). Hiding the bottom panel
is the panel's own Hide; shown with nothing in it, it opens on the thread's
Terminal (the shell beside the thread, if it is there, moves below), so it
is never blank. In every pane of a split the header has its own controls, from
its own thread's mode (a Chat thread beside a Code thread has no Environment and
no bottom panel toggle). A pane at rest reads both panels as hidden, because the
panels on screen hold the focused thread's tools, and a press there focuses that
pane and only ever shows, never hides. A start screen has no title, so its
header is its controls alone, laid over the sheet's top row: a draft's header
ends with Environment and holds nothing else, the same button a thread's ends
with, and any other start screen's holds none (above).

A row of tool buttons stood at the sheet's top-right corner until 2026-12-05,
one tray of segments for Terminal, Review, Browser and Files with **More tools**
for the rest, and a window 960px wide or narrower folded it into **More window
actions**. It named five tools beside a side panel that already listed every
open one as a tab, so the tools open from the panel's + alone and the header
holds only the controls above (maintainer decision, 2026-12-05). Nothing stands
at the corner now, so the pane headers and the side panel's tab bar run to the
sheet's edge. At 960px and under the side panel is a sheet over an inert window
that shows one tab at a time, with the same tab bar and +; Environment is one of
its tabs there, since the sheet has no card, and Escape returns focus to the
toggle. The bottom panel keeps its tab strip and Add tool. Direct tools are Side Chat, Browser, Files,
Document, Canvas, artifact-gated Plan, conditional Delivery, Review, Terminal,
Tests, Run and debug ([language services](language-services.md#debugger-panel-rules)),
iOS Simulator, Android emulator, Desktop, and Vitals, as mode and capability allow. Chat
admits only the [Agents dock](#subagents) and has no bottom panel. **Vitals**
(Work and Code) shows the load on the host the dock is connected to, local or
remote, from the host-resources read: a CPU history line with the core count,
memory used and total, network in and out, disk throughput, disk space, GPU
utilisation, and **Energy**. The readings are plain rows on the dock's own
surface with a hairline between them, never boxes on a fill of their own, and a
history line appears once it has two samples to join. Each reading is drawn
only when that host reports it; a host with no battery draws no Energy row (maintainer request, 2026-11-16), and a figure the host cannot read
is left out rather than drawn as zero. The tool keeps the last five minutes of
samples in the window (nothing is stored), reads about every five seconds only
while it is mounted and the window is visible, never overlaps reads, abandons one
after five seconds, and on a failed read drops its figures and history instead
of showing old ones as current. A window without authority to read the host is
told so. For a thread in a server Project the tool shows the
load on that server, read over the Project's SSH connection by
`GET /api/server-projects/resources` (a local window, or a device the host's own person paired, whose paired browser offers Vitals in the thread tools of a server Project thread and in Project tools for a bound server Project; Linux servers only,
and it says so for any other, and stops asking). The tool reads no
host until the server Project catalog has answered, so it never shows this
computer's load under a server thread's name, and a new target starts a new
history. Side
Chat is a Chat conversation about the pane's thread: it reads that thread's
conversation, current state, files, and subagent results, and changes none of
them ([authority](../architecture.md#security-and-authority)). Its notice says
what the source offers once the host names the source's mode. Document shows the
Markdown or text file the Code thread's turn most recently wrote, read through
the host-authorized file open; the renderer offers a written document, or a
Canvas the thread's agent authored in Work or Code that the thread does not
draw inline, in the dock once per document, never after the person closed its tab,
and never by moving focus. Every Canvas a thread wrote appears at the end of
the turn that wrote it, on the reply's card face. One the agent asked to show
inline is drawn there read-only, within a fixed height that fades out instead
of scrolling, and is never offered in the dock, because it is already in front
of the person. One the agent asked to show inline that holds a plan, a mockup,
or a device-size design is a sidebar Canvas, shown as a preview card (the live
miniature across the column, its title and facts beneath) that opens it; any
other is a single row (a live miniature, its title, one line of facts) that
opens it ([Canvas: Presentation](canvas.md#presentation-and-schema-versions)).
The person may expand any Canvas in place,
including one shown as a row: **Expand in thread** on the frame, the card, or the row, or
**Show the whole Canvas** under a faded one. Expanded, the frame grows with
its content up to about the thread viewport instead of fading. The thread
keeps the wheel until the person focuses the region inside the frame (a click
or Tab); then the wheel scrolls only the Canvas, and Escape hands it back. A
board pans by drag and zooms on ctrl/meta wheel, never on a plain wheel. The
drawing in the thread is read-only at every size: it gets no layout, plan,
comment, or action runtime, so nothing drawn there writes a version. The
inline frame holds **Show as card**, a fold the window remembers, and the
window remembers an expansion the same way; **Collapse** returns an inline
Canvas to its faded frame, and **Show as card** returns an expanded row to its
row. In Work and Code the frame also holds **Open in sidebar**, which opens
the same Canvas in the dock tool, and a row opens it there too. Chat has no
Canvas dock tool, so there the frame holds **Open Canvas**, and the frame and a row open
the Canvas as a content tab beside the thread. Editing, comments, and sharing stay there.
A design that runs script is a prototype. Wherever it is drawn, a note under its
header says what it can still send out: on desktop that it runs with no network
connection, and in a browser that its script can still connect to another
computer. Its header
shows a **Running** label and **Stop** while it runs, and **Run again** with
the reason once it stops (stopped responding, loaded another page, or, on
desktop, could not be started in its contained
surface). In the thread it starts only when the person
presses **Run**; the sidebar runs it when it is shown. Octant never moves focus into a running
prototype, however it started; it is in the tab order, so the person reaches it
with Tab or a click. On desktop,
Command-Escape (Control-Escape elsewhere) moves focus from a running prototype
to its Stop. In a browser the Run control says the prototype is not
network-contained. An
agent-authored Canvas belongs to the thread's own scope as the host resolves
it: the active Chat Project, the Work thread's confined root, or the Code
thread's checkout; a thread whose binding the host cannot resolve is refused
rather than given an assumed scope. Hand off
([route](host-reads-and-commands.md#hand-off)) starts from the thread export cut, asks the thread's
own provider for a six-section hand-off document in one tool-free request,
keeps it as a Canvas of the thread, and opens that Canvas in the dock; a
running turn, an unready provider, or a thread outside a Project is refused as
an ordinary answer. Hand off is authorized exactly as export is: an unreadable
thread is refused identically, and a paired device may hand off only threads
it may read. The dock follows the active
pane's thread and Project, restores that subject's open tools, and presents an
explicit unavailable state when the newly active pane cannot describe the
selected tool — never the previous pane's content. Hiding a Browser or Terminal
tool does not stop its server-owned lifecycle. Restoring a Terminal tab may
reattach to an existing process, but a saved layout is not permission to start
a new shell. When no process remains, the tab offers **Start terminal**. A
shell a host restart ended reads Interrupted with a **Restart terminal** button
beside it: one click starts a new shell through the ordinary start, checked
against the thread's posture and authority at that moment, with a fresh
terminal and no Browser grant or other permission the ended shell held. Plan
shows no button.
Explicitly opening or selecting the tab in the current window session also
requests a shell. The host still checks the thread's checkout and authority;
Plan cannot start or stop terminals. Restored transcripts never replay commands.
**Provider terminal.** A Code thread whose provider has its own command-line
program (Claude Code, Codex, and the ACP agents whose CLI has an interactive
mode: Google Antigravity, Gemini CLI) adds **Open <provider> terminal** to a
terminal's actions, beside New terminal. A Work task with such a provider adds
the same entry to its Project terminal card's actions in Zen, beside Stop
terminal, and opens it as a Project terminal for that task, in the task's
folder. It opens a terminal tab named for the program,
which starts that program interactively, in its own interface, in the thread's
folder: the binary, account folder (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`) and
environment the thread's own turns launch with (for an ACP agent, the environment its ACP driver builds, the home a turn of that thread runs on, which outside Strict is the person's real home for most agents ([Provider runtimes](provider-runtimes.md#the-home-an-acp-agent-runs-on)), and its sign-in folder),
resolved by the host from the thread's provider (maintainer decision,
2026-11-21). Only the person opens one or types
into it, from their own window or a device they paired; the host refuses
every agent and every other remote principal, approval or not. The tab says
the program runs on its own, with its own approvals: what happens in it is
outside the thread's record, transcript and usage, and Octant does not read it
back. Plan, a Project on a server, and a provider without such a program offer
none; restarting the tab restarts the program, and it lends no Browser.
The program runs the way the thread's turns do (maintainer decision,
2026-11-21): outside Strict and outside Plan, with no kept Full-access sandbox and
no chosen sandbox policy, it runs without Octant's sandbox (no confinement
wall, no egress proxy) on the provider's own approvals. Under Strict, or where
the thread kept its sandbox or a turn holds a chosen sandbox policy, it is
confined exactly as an Octant terminal at the thread's level, not widened for
the program: an account folder outside the thread's folders stays outside its
writable roots, so a program that must write there can fail to sign in or save
its session; on Linux such a folder is not mounted at all. On Windows, which
has no Octant terminal sandbox, a provider terminal that would be confined is
refused instead: under Strict (Codex at Full access included, though its turns
run there) and for a thread that kept its sandbox. A Work task's runs by the
same rule at the task's own level.
An ACP agent's program keeps every guard its turns set except the ones that
only keep the piped ACP stream clean (`NO_COLOR`), since the terminal is a TTY:
its self-update, telemetry and configuration guards hold (the first two lifted
outside Strict by the person's provider switches, as for a turn; Google
Antigravity's `--disable-telemetry` is a launch argument, which the bare program
does not take), and a person's own `NO_COLOR` stays. A Work task's Zen card records that it runs the provider
program, as the host says when the card is pinned, so restarting the card
after the program ends or the host restarts asks for the program again (still
decided by the host at that start, for the window's current Work task), and
the terminal's start in the journal records `program: "provider"`.
Not built yet: the other ACP agents (offered once a CLI's interactive mode is
confirmed), an added ACP agent, and the other providers with a command-line
program.
A terminal never traps the keyboard: it sends Tab, Escape and function keys to its shell, so `Mod+Escape` (next control) and `Mod+Shift+Escape` (previous) move focus out without sending anything (moving between a thread's terminals is a separate pair, under [Cycling between terminals](#cycling-between-terminals)), the pane names the chord while it has focus, and the rule is recorded in [DESIGN.md](../../DESIGN.md#accessibility). A focused Browser page does not trap the window's shortcuts either: at their default chords the command palette (`Mod+K`), sidebar (`Mod+\`), next waiting thread (`Mod+Shift+J`), side panel (`Mod+Shift+B`) and focus composer (`Ctrl+Escape`) are held back from the page and handed to the window, and Settings (`Mod+,`) stays a menu accelerator; Zen's `Mod+Alt+E` stays with the page, as the renderer leaves it to a focused text field, and so does thread search's `Mod+Shift+K`.

**An agent's Browser session.** While an agent's Browser session is live, the
host announces it and the side panel opens the thread's shared Browser page as
a tab once, so the page is a tab the person can bring to the front; a session
whose page is already a tab opens nothing. There is no card of it: minimised
Browser and Terminal cards, on a shelf at the foot of the dock and later inside
the Environment card, stood for a tool that was open but not on screen, which a
tab in the bar now does by itself (maintainer decision, 2026-12-05).

Computer Use keeps its own activity card over the thread.

**Browser availability.** While no agent drives the page, the thread's pane and
Project dock show a server-reported availability fact: available (read-only in
Plan), omitted with its specific tool-transport, task-constraint or host-capability
reason and an existing recovery action, or Unknown when disconnected/unreported.
The same policy composes the Browser tool; the renderer never infers permission.
The status is an icon after the address field whose name and tooltip carry the
sentence (drawn only while a page is open, loading, or the agent cannot use the Browser; at rest the sentence is in the
profile icon's tooltip); its recovery action is an item in the toolbar's More menu. Site approvals,
Take over, Hand back and the active-agent indicator retain their existing behavior. This fact is a reading, never a grant. The provider remedy opens the owning
thread's existing provider/model picker. A constraints remedy opens that task's
access report; saved profile constraints cannot be removed by raising its access
level, so the report directs the person to start a task with a permitting profile.
A host-capability omission names the missing host capability and links to the
existing host Settings. Neither recovery grants access by navigation.

**Browser start.** A Browser with no page opens on an empty
address bar, never a placeholder site. In a Code thread it lists the servers the
host reports as openable for the thread's Project, this checkout's first and
then leftovers from elsewhere, leaving out any the host could not reach, the
same reading Local servers shows. It fills the address with the first until the
person types, and choosing one opens it. It reads the servers only while no page
is open. Under them, Recent lists the last eight pages the Browser showed, however
they were reached (address bar, server row, conversation link, or a navigation
inside the page), newest first. It is kept in the renderer's local storage,
which the computer's windows share like a browser's history, and never sent
to the host; a running server's address is not repeated there, and choosing a row
opens it. With neither, the start page invites an address. After a restart or crash that
took the page the person had open, a line above it offers **Reopen page**, which
reserves that page for this window, moves focus to the address field and
preselects the page's profile for the next address, and **Dismiss**, which
moves focus to the address field too
([Browser profiles](browser-profiles.md#reopening-a-page-a-restart-took)). **Browser profiles.**
A page is Private unless the person picks the Project or Personal profile from
the profile icon after the address field, which names a signed-in profile beside
itself (a Private page stays an icon) and whose menu also signs out of a
stored profile. A puzzle-piece extensions button precedes it when an extension is
enabled in the page's profile: it lists them, opens a popup or options page, and
carries a count while the agent drives the page; the status icon and the
Browser card name a stored profile while the agent drives it. **Take over.**
While a page is open, the toolbar carries a **Take over** icon button after the
address field (in the More menu when the trailing icons do not fit). One click
gives the person the page until they hand it back or the agent's next call takes
it back; the status icon then reads "You have the page" and **Hand back**
replaces Take over. While the agent's own sign-in ask is open,
neither shows. While a remote owner holds the page, **Reclaim locally** is the trailing
button in place of Take over and Hand back, which moves into the More menu. The person's typing and clicking in the page while the agent
acts is delivered, never dropped, and the indicator keeps saying "Agent active".
The rules are in [Browser for agents](browser-agent-tool.md#person-and-agent-together). The Project
browser dock has the same controls. The rules are in
[Browser profiles and extensions](browser-profiles.md). **Project browser tab
strip.** When threads of the Project have live agent pages, the Project browser
dock shows a tab strip under its title: "Your page" for the person's own page,
then one tab per thread's page in front. A tab names the page (its title, else
its host) and the thread that owns it by thread title, with an "Agent active"
mark while that thread's agent drives the page and for 15 seconds after its
last action. Choosing a tab shows that thread's own picture of the page, the one
its Browser card shows, with no address bar and nothing to click, and an
Open thread control that opens the owning thread; choosing "Your page" returns
to the person's browser. No tab action moves a page from one thread to another,
and a thread's agent never sees another thread's page. A paired device sees the
same strip, but a page in a stored profile reads "Signed-in page — open it on
this Mac." with no title, host, or picture. The strip draws nothing when no
thread has a live page. Rationale: the thread Browser pane is bound to one
thread, so it can only ever show that thread's page; the Project browser dock is
the one Browser surface scoped to a Project rather than a thread, and the
person's own page already lives there, so it is where several threads' pages
sit side by side without giving any thread a view of another's. The tabs use
the shared tab rail, which wraps rather than scrolls so no tab hides off the
edge of a narrow dock. **Browser toolbar.** One row under the pane's bar: plain back, forward and reload
icons, the address field (the control corner, never a pill) with only the
connection mark inside its start, then trailing icon buttons (status, Take over,
extensions, profile) and a More menu; the exact rules are in [Design system](../../DESIGN.md). **Browser captures.** The Browser pane toolbar has a
Screenshot item in its More menu (a camera icon, with Open in default browser) that keeps the
page's picture with the thread, and, in a Work or Code thread's Browser, a
**Draw on page** item (a pen-line icon after it) that keeps the same capture,
shows it still in place of the page, and floats a drawing bar ("Drawing tools":
Select, Pen, Box, Arrow, Text, one ink control, one stroke toggle, Undo, Redo,
Delete, then **Add to chat** and **Discard drawing**) over its bottom centre; **Add to chat** puts the
marked-up picture in that thread's composer as an ordinary image and sends
nothing, and a thread that kept screenshots shows a
_Browser captures_ strip in its transcript beside the generated images, and a
thread with Browser steps also shows a folded _Browser proof_ panel there: the
agent's steps as a numbered list with each capture under the step that took it.
A recording, the agent's or the person's, sits in the strip and the panel like
a screenshot, still, with a play mark and its length, and plays when the person
opens it. More also holds **Record** (a video-camera icon; a Shift-click on
Screenshot records too), and while the person records, a **Stop recording**
button sits in the toolbar with the elapsed length in its label; a recording
the Browser stops on its own stops counting, says why, and the button reads
**Save recording**.
The rules are in [Browser captures](browser-captures.md),
[Marking up a capture](browser-captures.md#marking-up-a-capture) and
[Proof](browser-captures.md#proof). The iOS Simulator and Android emulator are separate device destinations. An
agent's device open raises the relevant in-app pane once per request. Both use
one device-first pane that adapts to its container's width: a toolbar (device
switcher, OS and state in words, Back on Android, Home, Screenshot, Lock when
wide, and More with Type text, Switch device, Diagnostics, Stop live view, and
Shut down), at most one line under it (error, then, on the Android emulator, a note
that an approval is waiting for the person's answer, then the notice that the live view is
off or lost, then approval, then typing, then any other notice, so Resume or
Reconnect never waits on an input grant; one sentence and at most one fix,
such as Repair input after the host refuses input as disconnected), and the device on a stage with an original
silhouette whose screen is the only input region; the row under the device says
where keys go while the screen has focus and otherwise, quietly, how the picture
arrives (Android's live stream or snapshots and why). The pane offers only
actions the host supports and hides the rest rather than disabling them. When
more than one device is running and neither the person nor an agent chose one,
the pane asks which to show; a person's choice holds until the next agent open.
Setup, nothing running, booting, live, live view lost, interrupted, and stale
states stay explicit; closing a pane does not shut down its device. Allow input
is the explicit destination approval, asked per destination from that
destination's own grant: the line's Allow opens the native confirmation that
issues the grant, Not now leaves the screen view only, and clicking the screen or
a key button cannot grant it. Toolbar Home, Lock, Back, and Type text share the
ordered input queue with taps and typing. The host owns observation,
input, and evidence safety under the [device transport contract](device-workbench.md#device-transport-and-evidence).
**Desktop** is a Code thread's disposable desktops
([Disposable desktops](disposable-desktops.md)), always offered on Code. It
uses the device pane's toolbar, line, and cards. The toolbar names the
provider and, for a provider with placements, where the desktop runs (the
computer its recipe names, or the placement), the state in words with elapsed minutes and the end time (never a
cost), a switch between the thread's two desktops when it has two, **Add 30
minutes** while the recipe maximum allows, and Release, which asks first. The
states are setup (what the thread lacks to start one, in one sentence, or
**Start desktop**), starting, live, not shown (a running desktop this tab is
not showing, with **Show desktop**), interrupted (the view stopped; **Reconnect**),
not shown because the connection could be read on its way (the host refused
the view; the desktop keeps running; **Try again**), ending, still running (release not verified, with the provider and **Retry**),
and ended (why, and **Start a new desktop** when one may start). A tab shows a
screen only after the person starts a desktop in it or presses Show desktop,
Reconnect, or Try again: a restored or reloaded tab never reconnects on its own, and the
host holds no view across a restart. The live screen is a focusable region:
clicks, the wheel, and keys go to the desktop while it has focus, printable
characters cross as typed text, and `Mod+Escape` moves focus out without
sending anything. Closing the tab leaves the desktop running. The host owns
authority, frames, and attribution under the slice 5 rules there.
Dock visibility and responsive presentation follow [Right dock and bottom panel](#right-dock-and-bottom-panel) and [DESIGN.md: Breakpoints](../../DESIGN.md#breakpoints).

### Routines

Every Chat, Work and Code thread's Environment has a **Routines** row, because both
ways to create one start there. Its body opens with two actions, **Follow up
later** and **New routine**, and then lists every active and paused routine of
the thread's Project, not only those this thread created, in this order: this
thread's pending follow-ups, then routines created from this thread, then the
rest of the Project's routines (another thread's follow-up among them); within
each group, soonest next run first. The header shows the count. Each entry is
its name over one quiet line joining how it relates to the thread ("Follow-up
here", "Runs in this thread", "Runs in another thread", "From this thread",
"Follow-up in another thread", or nothing for the rest), the schedule in plain words with the next run (and the time zone of a
weekly one), and Paused when it is paused. Its actions sit in a "…" menu in a
fixed slot at the row's end: **Change time** and **Cancel follow-up** for a
follow-up here, because a one-time turn is moved or cancelled rather than
paused, **Pause** or **Resume** for every other entry, and **Open in
Automations** (maintainer request, 2026-11-17). These are the ordinary
Automation commands. In Work the "+" menu also offers **Set a goal…** while the
thread has no goal; Work's Goal group appears only once a goal exists or one is
being set, and a thread without one re-reads it while the window is visible,
stopping once a read is refused. Past five entries the row shows
the first five and **Show all**. A Project with no routines shows only the two
actions. The row reads the Project's whole list, page by page, so a busy
Project cannot push this thread's older routine out of it.

**New routine** opens a small form: a name, the task for each run, and the
Automation Center editor's own schedule fields (once at a time, every N
minutes, or weekly on chosen days at a time in a time zone, prefilled with
weekdays at 9:00 in the person's zone), missed-run choice, and **Each run**:
"Starts a new thread" or "Continues in this thread" (a Chat thread only
continues in it). Continuing offers **Start a fresh session each run**. It
names no Project, mode, or profile: the host takes them from the thread. The
form says each run starts a new thread in this Project with at most this
thread's access, asking before it changes anything, or that each run is a new
turn in this thread at this thread's level when it runs.

In Automation Center the editor offers **Each run** for every routine:
"Starts a new thread" or "Continues in a thread", with a picker of the
Project's open threads of the routine's mode, and for a routine in a thread
**Start a fresh session each run**. Its **Mode for each run** offers **Follow
the thread** (the default for a routine in a thread, storing no level) beside
the levels, Full access included, since a routine runs at the level it was
given.

**Follow up later** opens a small picker with **In 1 hour**, **Tomorrow at
9:00** (the person's local clock), and **Pick a time**, and a short prompt,
prefilled, for what to check. A pending follow-up reads "Follows up tomorrow
at 9:00".

In Chat, in Plan and under Strict, an agent's proposal, a routine or a
follow-up, waits as a Proposal card in the stack above the composer, with the
thread's other cards that ask
([DESIGN.md: Cards above the composer](../../DESIGN.md#cards-above-the-composer)).
Outside Strict a Work or Code proposal is not a card that asks: it is created
at once, a suggested routine active at Full access unless the person's
Settings keep it paused and paused below it, and shown as the **Created
automation** card (maintainer decision, 2026-12-07;
[Routines](routines.md#routines-and-the-automation-center),
[Architecture: modes](../architecture.md#modes-chat-work-and-code)). Under its
name it reads "Automation", "Runs in this thread" or "Follow-up here" (a repeating
routine in the agent's own thread waits there only under Strict or when the
person's setting asks for its card, and says each run is a new turn in this
thread at the level the turn had when it asked) and states the
schedule and its time zone, the first run, the missed-run policy,
what each run does, and the exact prompt. **Create automation**
or **Schedule follow-up** creates it as the person; **Dismiss**
declines, so nothing is created and the agent is told so. The turn a
follow-up sends is shown in the transcript under a "Scheduled follow-up" line
with only its prompt, so a reader can tell it was scheduled and not typed. The
sidebar row shows no mark for a pending follow-up: no existing row mark fits a
scheduled turn, and the Environment row is where it is managed.

Under Strict, at every level, an agent's request to pause or archive one of
its thread's routines waits in the same stack, as a Proposal card; outside
Strict it pauses or archives with no card. It states the routine's name, what the
change does, and the agent's reason in its own words under "Why the agent
asks". **Pause automation** or **Archive automation** (**Cancel follow-up** for
a follow-up) does it as the person; **Keep** leaves the routine
as it was and the agent is told so. In Automation Center's run
history, a run whose agent reported a result shows "Agent reported:" with the
outcome and summary beside the run's own status, in the warning ink for
Needs attention and the danger ink for Did not succeed; the latest-run line carries the outcome.

### Subagents

Environment belongs to a
thread as a context-aware card opened from its button at the end of the thread's header. Its
Running group holds the thread's **Agents** list of server-authored child AgentRuns — active runs first with status, task, run time, and `Stop` inside each active row's `…` menu, and finished or stopped runs folded under **Previous agents** (up to five visible with **Show N more**) — replacing the earlier collapsible tray above the composer (maintainer decision, 2026-12-06). A row opens that subagent in the Agents dock, where reading, steering, and every other AgentRun control stay. While a Chat thread's host connection is lost it dims and
withholds Stop without repeating the connection notice. Chat admits Agents, and Tasks while the
thread shows a task list or its tab is retained
([Mode-specific utility chrome](#mode-specific-utility-chrome)),
as its only dock tools; opening either does not expose Work or Code tools or
the bottom panel. Every
subagent of the thread is one row in the same list, whether Octant started it
through `octant_agents` or the thread's provider runtime started it itself, and
every row in the Agents tool names its provider and its model ("Model unknown"
when the runtime does not report one); the Environment card's narrower rows
carry them in the tooltip and accessible name. Each list row also leads with the provider's logo beside
its status mark, when the "Provider icons in thread list" setting is on, and
names the model as the picker does; a run that reports no provider or model
draws no logo and no model, never its parent's (maintainer request,
2026-11-16). A provider-started row reads "Started by <provider>",
sits under the run or subagent that started it, and has no managed controls;
it offers Stop only when the thread's running turn can stop that one subagent
on its own (built for Claude and OpenCode), and keeps its reported state until
the provider reports it finished. Task-plan progress remains a
separate disclosure. See
[Thread view: Subagents in a thread](thread-view.md#subagents-in-a-thread).
The Agents dock is a list and a page, and it shows and controls subagents
without starting them: only the thread's agent starts one, through the Octant
Harness `delegate` tool, and collects its result. The list has one title, then
Working and Finished sections of one-button rows —
status icon, task, and state, role, model, and age in words — with finished
rows newest first and an unreviewed result marked "Needs review" unless the
parent already received it. On a thread with at least one subagent, a List and
Graph switch sits beside the title. **Graph** arranges the same subagents by
what waits for what: a run sits below every run it runs after and below the run
that started it, with an arrow from each run it waits for and a dashed line
from the run that started it, and a row keeps the order its runs were requested
in. A provider-started subagent is a leaf card under its parent, with the
dashed started-by line and no dependency arrows. Siblings the agent labelled
with the same `compareGroup` render as one labelled group of side-by-side
cards (provider, model, state, how long it ran, task, latest result preview)
in the order they were requested; the host groups them and ranks nothing, and
the composer card shows the group as one line with counts by state. A card
carries the task, the provider's mark and the model, the effort and
role, and the state in words, which reads "Waiting on N" while the host holds
the run for N unfinished runs; it opens the page a row opens, and Back returns
to the graph. A row of cards wider than the dock scrolls sideways.
Provider-observed children have no such links and stay a list above the graph.
The host names a run another run waits for only when the window may read that
run. A row opens
that subagent's page in place of the list, with a back control: its task as
the title, a status line, the runs it runs after, and a small transcript that starts with the task as
the brief, then the replies as rendered Markdown and status events as quiet
lines, live while it runs. When the live read is unavailable or gone after
completion, the retained final reply stands in; when neither exists the page
says so. Mark reviewed, Steer, Retry, Resume, and Cancel sit in one bar pinned
under the transcript. A run parked on a provider usage limit that disclosed
its reset additionally shows the limit and offers Resume at reset — the same
journaled per-record opt-in a thread's own limit stop takes — and Stop
scheduled resume while it is armed; the row never presents that wait as a
finished or failed run. A thread with none says subagents appear when the agent
hands off part of its work, or that they are turned off in Settings. The workspace-rail Agents Center is that same
hierarchy across modes for the threads this window holds (the thread in each mode's panes, pinned ones included), because the host
authorizes a parent's runs only to a window whose workspace contains that thread on the matching Project (a coordinator's window may also read its workers' runs as facts, without replies or controls: [Coordinator threads](coordinator-threads.md#seeing-workers-subagents)); on a wide window it can draw the current query as a
forest of parent threads and the runs they launched, and Graph can save that forest as a Canvas diagram document for the parent thread. The Agents dock shows the host's bounded, process-local child conversation read: entries are
cursor-readable and byte- and count-bounded, with explicit complete, stale, and
unavailable states. Provider-native live transcripts remain unavailable unless
their normalized provider capability supplies an equivalent host-authorized
read; a host-retained final reply stays readable after completion.

Saved child-generation file comparisons open in the existing Review tool from
Agents result history. The selection carries the parent, managed child and
generation, never a filesystem path or the parent's live checkout. Changing the
active thread clears that selection. Saved comparisons use the normal read-only
diff renderer, expose capture/truncation facts, and offer a return to the thread's
ordinary Review views.

## Active work

Agents opens on **Active work**: everything that is not Done on every computer
this window already reaches, in one list, so nobody has to open the right
Project, computer, or thread to learn what is running and why something is
stuck. It is a view of the Agents page rather than a page of its own because
Agents is already in the rail in every mode, cannot be switched off, and spans
Projects. The Board is per mode and a plugin a person may turn off; Home's In
progress holds five rows of one mode pair; the sidebar's Running list is one
mode's threads; the Inbox holds only what asks for an answer. Those all keep
working as they do. Active work follows the sidebar's Environments filter: narrowed to
some computers, it reads, lists and names only those (maintainer decision,
2026-11-26).

- **Rows** stand under the Board's own headings, Waiting, In progress and Ready,
  newest first, and say the Board's own state: the same derivation, and for a
  waiting row the Board's own reason. No other status word exists here. A row
  is a thread, a coordinator, a subagent under the thread it works for, or a
  thread whose routine run has not ended. A coordinator delivers nothing, so no
  delivery evidence ever files it. A Chat thread, which has no board, is a row
  only while it runs or waits on the person. Settled, archived and Done threads
  are not rows, and neither is a routine run that has no thread yet, which
  Automations lists.
- **Facts**: the kind when it is not a plain thread, the computer, the Project,
  the GitHub repository, the branch (marked when the worktree is the thread's
  own), each linked pull request and issue by identifier, and the age. Each is
  one the computer already holds; nothing is fetched for a row, and an unknown
  one is left out. A linked pull request's or issue's title is never carried.
- **Who sees what.** Each computer answers for itself, and only with threads the
  asking window or device already lists there
  ([Architecture: Active work read](approvals.md#pending-requests-and-turn-decisions)). A
  subagent's task shows only where the Agents page's own rule lets the window
  read that run; elsewhere the row reads "Agent" under its thread. A subagent the host will start by itself is In progress, like a queued one: one waiting for room under the subagent limit, for a free request slot, or for siblings that are themselves on their way. One that needs a person is Waiting: a wait for room, a slot or siblings under a paused parent, one held since a restart until it is resumed, one whose sibling must be retried, one whose pool named no eligible model (it must be requested again), and any other wait.
- **Opening** a row makes the choice the sidebar makes. A Code thread on a
  paired computer opens in that computer's Code start screen, as under "On your
  other computers"; a Work or Chat thread there cannot be shown by that screen,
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

## Boards and integrations

Work and Code have server-authoritative thread boards
(Ready / In progress / Waiting / Done) that cannot be dragged between columns;
Chat has no board. A Code card may show one plan-progress count computed at
read time, absent with no live plan and never on Work cards. The boards are the bundled Board plugin. Switching it off
is a presentation switch only: the Work and Code board views, the sidebar
Board row, and every other way to open them (the Running tile and cards on the
start screen, back and forward, keyboard and
command palette) are gone, and a board that is open closes. Running tiles and
cards lead to the Activity list instead, as they do in Chat. Nothing is
deleted, and the host keeps deriving the board data and status policy
([`threadBoardPolicy`](../../packages/domain/src/threadBoardPolicy.ts)) because the
thread rows, the dock overview, the planner board read, the sibling-thread
tools and side tasks read the same projections. Turning the plugin on again
brings the boards back with no migration. A person marks a Work thread Done with **Mark done** in the
add menu under attach, with no confirmation, and the card moves to Done and
stays there until **Reopen** undoes it in one click (with **Settle threads
when they're done** on, the default, the thread also settles and leaves the
board, as [Thread visibility and completion](#thread-visibility-and-completion)
describes); a Code thread reaches Done by its objectively satisfied
delivery target, or when a person marks it Done whatever that target says,
which is recorded as the person's override. An agent never marks a thread Done
(maintainer request, 2026-11-12). While a Work task is marked, its composer
says so and carries the Reopen button. A Code thread is marked with **Mark
done** in its row's menus in the sidebar, where **Reopen** takes its place
once it is marked
([Architecture: modes](../architecture.md#modes-chat-work-and-code)). Code also has a Project-scoped Pull requests workspace that
lists active open and draft pull requests from authorized connected Code
Projects. The same cached read backs the right dock's Pull requests tool and
each Code thread's Environment group, scoped to the active Code thread's
Project. The list is a cached read of a
private host-local snapshot: navigating, ordinary board queries, the dock's
tool and a visit to the page with a cached check do not call GitHub. GitHub is
reached only by an explicit Refresh all or per-Project refresh, by the page's
first visit, or — for Projects that opted in — by a bounded background refresh
cadence, all through the installed authenticated `gh` CLI. The first visit
fetches once, as Refresh does (maintainer decision, 2026-11-29): when the Pull
requests page opens with GitHub connected and its pull-request read allowed, at
least one listed Project is on GitHub, and no listed Project has a cached
check (a failed one counts), it starts the same Refresh all, through the same
route, authority and rate-limit handling, and shows its refreshing state and
any refusal as Refresh does. A window starts this at most once while it stays
loaded; every later visit reads the cache. It is the person opening the page,
not a background poll, and a refused fetch is not retried. The cadence is a
journaled per-Project setting, off by default, floored at 30 seconds with a conservative default interval, backs off
on failure without advancing its per-Project sync position, skips re-observing
cached merged/closed identities, and stops with an honest `unavailable` state
when `gh` is missing or unauthenticated. Independent repository reads run
concurrently, results reconcile in stable Project order, and every refresh path
remains within preview bounds. The journal never stores that cache and never
sees a per-poll event; it stores only the user's opt-in toggle and exact PR
identities already produced by Code operations. The bounded list cache survives
host restart and is cleared when GitHub authority is revoked.

**The Pull requests and Issues lists.** The Pull requests destination is a
list column and a reading pane, not a full-width list. The list column is
384px with its own scroll (the same width whether or not a row is chosen, so choosing one moves
nothing): a header with Back first when the page can close (its glyph on the
column's left edge, as on every destination; maintainer request, 2026-11-16),
then the title and, as icon buttons with
tooltips, Sort, Filter, Repository settings (only while the list is not
grouped) and Refresh, on a 16px inset line
that the title, the count, the search field and the chips share, the icons ending on the search
field's right edge, the count under the title; a search field that also takes
a pasted pull-request link and narrows the list to the one it names; quiet
status chips with counts (All, Open, Drafts, bound to the Filter menu's
Status; each counts the rows the list would hold under every other choice, so a
chip never promises rows the list lacks); a **Repository** control beside the
count (below); then the rows and, once more than 50 are listed, a quiet **Show more**.
A soft one-line note at the foot says when some Project repositories could not
be refreshed; it says nothing about cached rows, because the count already says
how many are cached, and with none cached the list adds no empty line of its own.
The pane is
described under **The Pull requests reading pane** below. Before any Project has been
refreshed (while the first-visit fetch runs, or when it cannot start) the page is one
centred empty state, a single sentence and a **Refresh** button,
without the header's menus, the count or the search field. With rows listed and none chosen,
the pane holds the panes' one empty state, centred. Under 760px the page
is one column, the list or the pull request, with a back button over the
pane.

A row is two lines. Line one is the title at medium weight, cut after
two lines in the page's list (one line in the dock), and at its trailing edge the one thing that needs attention, in
words and as the quiet chip (Conflicts, Checks failing, Changes
requested, Checks pending, Review pending; a draft has none, its glyph says it), or a small check when the pull
request is mergeable and nothing blocks it. A state
glyph coloured by state sits at the row's start across both lines. Line two is one meta line: the repository's name, the author, the age ("2h",
"5d") and a link mark when a thread is linked, with the number (`#2344`) in
tabular numerals at the trailing edge. The repository's name is the bare name
in a group and `owner/name` on an ungrouped list that spans repositories, in both
lists. Every row, flagged or not, is one tooltip trigger that opens on hover and
on keyboard focus of the whole row, with the status sentence and then
"head → base", and the same text is visually hidden text of the row, so no fact
is pointer-only. A row has no hairline under it, rows are 4px apart, the row under the pointer
takes the hover wash and the open row `--oct-wash-selected`, and clicking a row
opens that pull request in the reading pane (from anywhere else, the dock's
Review tool opens it as before).

Sort offers Recently updated (the default), Least recently updated, Newest,
Oldest and Repository, and a **Group by repository** check item. Newest and
Oldest order by when the pull request was opened, which the snapshot carries
beside each pull request's last update, read in the same list read. A row
without that time (a snapshot from before it was recorded, or a pull request
known only from a thread) goes last under both, in update order. Filter offers
Status (any, open, draft), Involvement (anyone, involving me, review requested,
authored by me; only when the signed-in GitHub login is known, and answered from
the row's author and requested reviewers), Review (needs review, changes
requested, approved) and Checks (passing, failing, pending). "Mine", the pull
requests whose author is the signed-in GitHub account, is the Involvement
filter's **Authored by me** (maintainer request, 2026-11-12; maintainer
decision, 2026-11-21). Sort, grouping, the status choice and the
repositories are remembered in this window's local storage; Involvement, Review
and Checks last for the visit only, because kept across visits they hid every row
behind chips that counted the unfiltered list. A filter that is narrowing the
list marks its button, and an empty list names the choices that are narrowing it
beside Clear filters.

The **Repository** control is a menu in the list header, at one fixed width, on
the count's row. It lists every repository the list spans, each with how many
rows it holds under the other choices, as check items: **All repositories** (the
default and an empty choice) or any number of repositories. The trigger names
the choice ("All repositories", the repository, or "2 repositories") and never
changes size, and it is there whenever the list spans two or more repositories
whatever a chip or filter has narrowed the list to. The choice is remembered in
this window's local storage. Issues share the control's place and look. Grouping
is a **Group by repository** check item in the Sort menu: each group head is the
repository's name at 12px in the meta ink with its count at the right edge.

Searching is unchanged and covers the title, author, branches, repository,
number and linked threads.

With grouping on, each repository has a slim header: its name, the count and a
"..." menu. That menu holds what the old Project header held: **Auto-refresh**
and **Agents may merge**, with the same labels and the same setters as before,
then **Agents may comment on pull requests**, which is on until turned off (maintainer decision, 2026-12-07), closes
the menu on one activation as Agents may merge does, and shows no chip, and
Refresh. **Agents may push to the default branch** sits before Agents may
comment, off until turned on, and closes the menu on one activation: an
agent's `create` from a named head can push to the default branch (maintainer
decision, 2026-11-12). With grouping off those switches are in the page's **Repository
settings** menu, one group per connected repository, because they act on a
Project and must stay one step from the list; they are never in Filter, which
only narrows what is shown. The permission is readable without opening a menu: where Agents may merge is
on, that repository's group header shows the quiet chip "Agents may merge"
beside the count, and, with grouping off, the Repository settings button carries
the same dot as a narrowing filter and its tooltip names those repositories;
Auto-refresh is not an authority and has no chip, only the check in the menu.
The server still owns every one of these settings, refuses a
device that may not set them, and enforces the merge, comment and
default-branch choices at the act. A
Project that is not on GitHub is not drawn as an empty block: one quiet line at
the foot says how many, with their names in a disclosure. A connected Project
never refreshed is named in one line (flat) or keeps its group with the empty
sentence (grouped). While grouped, every connected repository keeps its header,
menu and chip even when a search or filter leaves it no rows: the count is 0 and
one quiet line says "Nothing matches", so a granted permission is never hidden by
a narrowed list. Choosing Agents may merge closes the menu and returns focus to its
button, so one activation is one change; Auto-refresh stays open because it is not
an authority and its check shows the change. The dock's Pull requests tool uses the same rows in one
flat list with the search and count, and none of the page's menus.

The Issues place draws the same row, so one component serves both lists: the
title, the 12px meta line (state glyph, repository name when the list spans
repositories, author, age, number at the trailing edge), the quiet hover and
the same slim group head. Its list column keeps the 720px measure beside the
detail pane. Its header carries the count and the Sort icon menu (Recently
updated, Least recently updated, Highest number, and Repository and **Group by
repository** only across repositories, since one repository has nothing to group
by); grouping is remembered in the window's local storage. An issue's list read
carries no labels, so the row shows none; they stay in the detail pane. A row's
click, the state toggle, the repository chooser, search and the detail pane's
Start a Code thread are unchanged.

**Answering from a Board card.** A Work or Code card whose thread waits on the
person shows what it asks and the answers, so a column of waiting cards is
cleared without opening threads. The card carries the Needs you row
(`PendingRequestRow`, embedded: the card already names the thread, so the row
keeps the wait, the text clamped to two lines, and the answers): **Approve** and
**Deny**, one numbered button per choice, or **Reply…**, which opens the thread.
The board reads the same host list as the Needs you card (the
[pending-requests read](host-reads-and-commands.md#pending-requests)) once for the whole board, only while the board is mounted, on the same
change-feed, settings, and workspace signals, and never on a timer. A card is
matched to its request by thread and mode. A thread whose live turn waits on an
approval or a question, or on the agent's own harness approval or Work
question, files under
Waiting with the awaiting-input reason, not In progress: the provider session stays open while it waits, so the host
reads the wait from the running turn's open approvals and questions (Code) or
the open request (Work) rather than from the turn's running record. Those are
the requests the pending-requests read lists, so the board read that follows an
answer already files the thread back under In progress. Other work still running beside a parked turn (a
terminal, a child run) keeps the thread In progress. A card with no listed
request is drawn as before. A thread whose latest finished turn closed with a
decision files under Waiting with the decision-pending reason and carries the
decision row; awaiting-input keeps meaning a live request on an open turn, and
a thread with both shows the live request. A decision never moves a thread out
of Done, changes no priority, and completes nothing. A thread with several requests shows the oldest
the host still lists (a refused one it has dropped shows only while nothing
newer waits) and **+N more waiting**, which opens the thread. Answers use each mode's existing command
through the listed handle and hold no new authority. A refused answer shows one
line on the card, and the card does not move: it changes column only when the
host's next board read says so, and the board re-reads when the set of waiting
requests changes (answered here or elsewhere, or newly raised). With Status
grouping the Waiting column lists the oldest waiting request first, then cards
with no listed request in their usual order. The list layout (narrow width, or
Code's List view) carries the same actions in its rows. A window with no
pending-request reader (a remote window) draws cards exactly as before.

While a pointer rests on the board, every card keeps the column and slot it had
when the pointer arrived, so answering one card cannot slide the next card
under the cursor. Only placement is held: each held slot shows the card's newest
content, a card the host no longer lists keeps its slot with its last content,
and a newly listed card joins the end of its column. Leaving the board applies
the host's placement. Touch and keyboard use never hold, because neither hovers.
An empty board says so once, above its columns ("No Code threads yet"); the
columns stay, but an empty column says "No threads" only while another column
holds a card.

**GitHub issue browser.** The first-party GitHub plugin contributes a second
`sidebar.destination` (`github-issues`) that opens a host-scoped, read-only
issue browser. The sidebar row is shown only when the contribution is present,
its action is wired, and the authentication snapshot reports `issues-read`
available. Settings status reads update that availability as well as authentication
commands, so completing device sign-in does not require a workspace reload.
Catalogue reads stay on the existing GitHub catalogue read
([route](host-reads-and-commands.md#github-issues)): the issue list includes
optional server-composed search, and an issue returns a bounded detail. The
browser renders the body and comments as markdown with the shared renderer (raw
HTML is skipped, images are named and never fetched); the issue's own address is
shown as text and is never followed from inside a Code thread.

Create-from-issue is implemented. The composer `Create from…` popup is one
fixed 420 by 400 frame with provider tabs (GitHub, Linear, Terminal), a search
field and a scrolling list; the lists are read when the start composer mounts
or the Project changes (and on hovering or focusing the trigger), kept per host
connection and shown at once on open while they refresh behind the rows. The
GitHub tab attaches only `{ owner, name, number }` to the draft. At creation the server
reauthorizes `issues-read`, frames redacted issue text as external content,
and journals that ingestion
([details](host-reads-and-commands.md#github-issues)). Refusal fails creation visibly. The
resulting thread is ordinary Chat, Work, or Code; a Code thread is also linked to the issue
(see [Linked issues](#linked-issues-kept-current) below).
Disabled GitHub, missing capability, and unauthorized or rate-limited states
fail closed. See
[security/github-repository-onboarding-threat-model.md](../security/github-repository-onboarding-threat-model.md).

**GitHub repository onboarding.** The managed clone flow turns one or more confirmed GitHub
repositories into ordinary Code Projects (or disk-only clones when the person opts out of Code
Project creation). Entry points are the composer's Project menu ("New Project from GitHub
repository", targeting the host's managed repository inventory), the Create Project dialog's
Folder | GitHub source switch, the Projects directory's "Clone repositories" button, the Command
Palette's "Clone repositories" command, and the paired phone app's "Clone repositories" screen (from
Home or Computers, targeting any host-person-paired Full computer).

Repositories come from all signed-in `gh` profiles observed on the host (`GET /api/github/profiles`,
covering multiple `github.com` accounts and connected GitHub Enterprise hosts, switchable
individually or merged under All profiles), or from a pasted `github.com` / connected Enterprise
HTTPS link or `owner/name` that the client reduces to `owner/name` (plus optional connected host)
for a fresh server-side `gh api repos/<owner>/<name>` resolution — no clone URL is ever a client
input. Non-ready profiles stay visible with their reason and refuse reads and clones. In bulk
mode, the person selects multiple repositories (with search, owner filters, and Select visible),
assigns a shared default parent folder (or the host's managed inventory) through a host-issued
binding receipt (native picker or home-confined host folder browser, including on paired browsers
and the phone app), may override the parent folder per repository or per owner and customize each
subfolder name, sees intra-batch destination collisions before confirming, and decides whether to
add cloned repositories as Code Projects (enabled by default; turning it off sends
`issueBinding: false` so repositories clone to disk without creating Projects).

Bulk submission validates up to 50 repositories in one `request-clone-batch` command, consumes each
distinct parent-folder receipt once for that batch, detects intra-batch duplicates and destination
collisions before anything runs, and presents one server-derived confirmation plan. Each confirmed
clone stages on the same filesystem as its destination, verifies the staged object's GitHub node
identity and host-pinned origin before any working tree is materialized, promotes atomically without
overwriting, and (unless disk-only) issues the one-time binding receipt the Code Project is created
from; everything is journaled, cancels cleanly, quarantines instead of deleting, and reconciles
after restart without re-running work. Paired-device access to profile discovery, catalogue reads,
and managed clone commands is restricted to host-person-paired Full devices and fails closed with
403 for hub-introduced devices, restricted pairings, and agent grants.

Code also has a host-scoped Linear issues workspace contributed by the
bundled Linear plugin (enabled by default) as `sidebar.destination` `linear-issues`, Code mode
only. The sidebar row is shown only when that contribution is effective, its
action is wired, and at least one connected Linear account reports `list-issues`
available. Browse goes through the Integration port
([operations](host-reads-and-commands.md#linear-issues)) with bounded page size
and description bytes. Issue bodies are a live projection, not Octant source of
truth; credentials and raw API payloads never enter prompts or tool output.
Open in Linear is an external `linear.app` URL. Disabled, untrusted,
unauthorized, expired, or rate-limited Linear accounts contribute no sidebar
item, catalogue rows, or thread context. Chat/Work browse and Linear writes are
not this surface.

Composer `Create from…` also exposes a Linear tab when at least one Settings-owned
Linear account reports `list-issues` available and the Linear plugin is effective.
When more than one Linear account is ready, both `Create from…` and the Code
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
creation visibly. A Code thread made this way is linked to the issue.

<a id="linked-issues-kept-current"></a>
**Linked issues kept current.** A Code thread works on up to ten linked
issues: the one it was created from (`created-from`) and any the person links
from the environment's **Link an issue…** row (`#12` in the delivery
repository, `owner/repo#12`, or a Linear identifier such as `ENG-12`, which
the host resolves through the Linear plugin). The row opens a lazily loaded
dialog that lists the links with **Unlink**. Links are journaled as
`thread.issue-linked@1` and `thread.issue-unlinked@1` on their own
`thread-linked-issues` aggregate; only a person may change them, at a window
on the host or on a device they paired (a device only the hub introduced is
refused, since a link decides what the host's tracker accounts may write).
A change refreshes the Code navigation, so an open dialog shows it at once.

Each Code Project's Pull requests settings menu has two switches, both off by
default and set only by the host's own person. Project Overview shows them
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
- **Agents may update linked issues.** The agent's `set-state` and `comment`
  operations ([agent tools](agent-tools.md)) skip the ask below Full access on
  a thread that has read no outside content under Strict, as Agents may
  comment on pull requests does for pull requests. It is on until turned off
  (maintainer decision, 2026-12-07). A comment that still asks must fit the
  approval, which shows it whole (about 1.9 KB); otherwise it is refused
  before the ask with `comment-too-long-to-approve`. Without an ask a comment
  may be 4 KB: it posts under the person's name with nobody reading it first,
  so it is bounded as the tool's own input is, and a longer report belongs in
  the pull request. Only a window on the host or a device the person paired
  may allow an ask, and an allowed write is refused if the person unlinked
  the issue while the ask waited. The Linear plugin's two write operations
  are the host's alone: the integration route refuses them from every
  client, so no window or device reaches an issue past these checks.

A pull request a linked thread opens through its tool carries `Fixes #N`
(or `Fixes owner/repo#N`, or `Fixes ENG-12`) for each linked issue its body
does not already name. Once it is open, the thread's Pull request updates
follow-up offers **Merge when ready…** once per pull request while the host
runs, never in place of an Auto-fix line for the same pull request, and never
over a follow-up the person set by hand (the offer waits until they finish
it), which the person confirms; the host
reads the head at that moment (from GitHub when no detail is cached yet) and
turns on GitHub's own auto-merge. Nothing
here merges, and Merge when ready stays the person's act.

Composer `Create from…` also has a Terminal tab in a Work or Code draft with a
Project, for a local window; a paired browser acting as the host's own person
offers the same **From session…** text-handoff picker in its Work and Code
thread start controls (and shows the imported session history on the opened
thread), while restricted and read-only sessions see neither. It lists the newest Claude Code and Codex sessions
in the Project's canonical bound root and its subfolders. A Code Project also
includes available managed worktrees whose ready ownership receipt matches its
current binding, thread, repository and checkout. Clients supply no source
folder: the server resolves eligible scopes and verifies the session's own
canonical working directory at listing and again at creation. Symlink escapes
and foreign scopes are refused; the picker and imported history name the exact
original working directory.

Selecting a session explicitly chooses a **text handoff**. The server rereads
bounded visible user/assistant words, excludes original inputs, tool activity,
hidden reasoning and injected tool text, marks the new thread with outside
content before it exists, and journals the framed read-only history on that
thread ([details](host-reads-and-commands.md#terminal-sessions)). Its first
admitted turn reads this snapshot once. The receipt and UI distinguish that new
session from native adoption. Native adoption is a separate path: an empty
Code thread on Claude Code continues a session of the same account and folder
from its own row ([Thread view: Sessions started outside
Octant](thread-view.md#sessions-started-outside-octant)), because the driver
lists only sessions stored under that account's configuration folder for the
thread's folder and refuses one another Octant thread already resumes. This
tab never adopts natively: a folder, filename or current provider login here
is not proof of the account that created an external session, so it offers
only the labeled text handoff, and it never resumes an unverified native
session or clones its writer. Native adoption for Work threads and for Codex
is not built yet. Nothing is uploaded or written back to the command-line
tool's files.

## Context and usage

The circular composer meter opens the host's attributed context breakdown without
another provider call. Inspect context opens the composition inspector; before a
plan exists it is a successful empty view. Saved observations retain their original
time after restart. Unknown limits and measurements remain unavailable, and
fallback estimates are labeled explicitly. Spend ceilings are host-owner policy;
the composer and Environment explain an admission refusal and its recovery.
[Context and usage accounting](provider-usage.md#context-and-usage-accounting)
owns budget enforcement, provenance, native-session identity, and journal rules.

At the top of the Thread info panel of every thread, in Chat, Work, and Code and for every
provider, a compact block of figures states what the thread used: its turns, input and output
tokens, thinking tokens when reported, the cache hit, output speed, time to first token, and
cost. They are not under the composer. The provider's account limit windows stand in the row
under the box, right of the thread's context, one bar per window showing the share left
(`composerLimitWindows` in `apps/web/src/context`, read from the context snapshot and
falling back to the Code thread's own report). A provider that reported neither windows
nor usage shows no block. In a split workspace the block shows in the active pane only: the
figures and limits come from one shell-wide scope, so an inactive pane shows no figures rather
than another thread's numbers. It reads the host's recorded
turns and is worded by one shared module in `packages/domain`
(`turnMetricsDisplay.ts`), which the composer, the usage page, the Octant Harness
session card, the terminal footer, and the phone's session panel all call, so
the rules cannot drift. A figure the provider did not report, or whose denominator is zero, is
absent; a provider that reported no usage shows no figures. A cache hit is never
rounded up to a whole; an approximate speed carries a tilde and a tooltip that it
is per turn and includes some tool time; a cost says "est." unless the provider
reported it and is absent when the model has no price. The block's Turn details link, or
**Turn details** in the context meter's popover, opens one turn at a time (tokens,
timing, retries, cost). The usage page's per-thread rows and the turn drill-in
under each row call this same module, so a thread shows the same cache, speed,
first-token, and cost figures there as in its Thread info panel. Those columns are
left out when no row can state them. The rows read `turnMetrics` on the existing
usage query; they do not add a second accounting path. A reading of one thread
uses that thread's totals. A reading that mixes threads and has scrolled past
the latest turns says those rows cover only the turns still listed. There is no hide control and no setting: the stored `showThreadStats` value stays in the shell settings schema so saved settings still decode, and nothing reads it.

Project overviews retain loaded content during same-Project refreshes
on the same client connection. Changing Project or client clears retained
content; disconnect and authorization failures remain explicit unavailable
states. Project memory lives on every mode's Project Overview. Navigator is one host-owned conversation. By default it opens as a primary thread in the main workspace stage at every window width, using the full centered reading column of a thread while leaving the sidebar and icon rail in place (maintainer decision, 2026-12-07). On the icon rail, Home leads the places at the top while Navigator (and future pinned bots) sit anchored in the lower rail directly above the usage rings and account control, separated by a hairline rule. Navigator opens from its lower-rail icon, the account menu, the command palette's Open Navigator, or its chord; the rail icon, the chord, or Close return to the active thread underneath without changing the active Project or thread. In addition, Navigator can be added as a tab inside any thread's side dock (from the `+` launcher's **Bots** group, establishing the seam future bots share), automatically binding that thread as Navigator's context chip (`pageThread`) so Navigator receives the thread's context without leaving it. The account menu shows the Navigator row in every window that has a Navigator, before a model is chosen too: Navigator then centers a calm setup card with the model chooser in place and saves the choice as its default model, and it never picks a model itself. It
shows the conversation with the Chat thread workspace, so a reply
streams, renders as markdown, shows its tool activity and can be stopped.
Opening Navigator is what creates the conversation, if the host has none, and
puts it on the configured model; the composer names that model and offers no
other, and **Change model** opens the setting. Navigator is one surface: its
head holds its face (the first bot's compass on a round tile), its name and
three icon controls (read replies aloud, Change model, Close), the thread runs
to its edges on the head's inset, and the caret starts in the composer. Closed, the main workspace surface only hides: its conversation keeps following a reply still on its
way, and it opens again where it was, the draft in its composer included.
The thread menu is not offered, because
Navigator's conversation is not one to file, move or hand off. Beside its name
(under it in the popover and in Zen)
the head says which model the host has it on, and "Replying…" while a reply is
on its way. Above the conversation in the main workspace Navigator shows what is waiting and what is
in progress on every computer the window reaches inside a grouped hairline card, in the Board's words: one
line that counts them, up to four waiting threads that each open their thread,
and **Show all**, which opens the Agents page. It shows nothing when nothing
is waiting or in progress. These are the facts the window already reads for
the Agents page, drawn by the window (maintainer request, 2026-11-30:
Navigator should be useful in the main window and be the baseline for a bot).
On Zen's desk each waiting thread on this computer also offers **Pin**, which
puts it on the desk as a thread card through the desk's own pin, unless it is
there already. A person hands Navigator a thread by typing `#` in its composer, which offers
the threads any composer in this window reaches. When opened as a thread dock tab, Navigator's composer shows a chip
naming that thread ("Sees: Fix login bug"); the next
message carries that thread as a `#thread` mention unless the person removes
the chip, which stays removed until the dock binds a different thread. Zen,
Settings and pages over the workspace offer none, and a Settings page or a
Project is not offered: the mention names threads only (maintainer decision,
2026-12-01: chip, sent unless removed). Navigator's model also looks
for itself: its turns carry the read operations of
`octant_threads`, so asked what is running, waiting or stuck it lists the open
Work and Code threads the window reaches, in every Project, and reads one
(maintainer decision, 2026-11-30: following and steering every agent is what
Navigator is for). The rule for what it may see is in
[Architecture: modes](../architecture.md#modes-chat-work-and-code).
A turn is an
ordinary Chat turn
on that thread. Navigator changes nothing by itself; it asks. Told to nudge a
thread, stop one, or change how the app looks or behaves, it raises a card
above its composer, labelled **Navigator asks**, with the thread and the exact
message, or the setting with its value now and the value asked for. Asked to
start work, the card names the Project, the new thread's title and its first
message, and the thread starts on the model and access level a new thread in
that Project gets. One card may start up to four threads; one confirm starts
them in order, a thread that cannot start is named with its reason while the
rest still start, and nothing is retried. **Send**, **Stop thread**, **Start thread** or **Change
setting** does it as the person; **Decline** ends the ask (maintainer
decision, 2026-12-01). The settings it may ask about are
the ones for appearance and thread behaviour; for access levels, limits,
providers and grants it opens the Settings page instead. Asked to show a
thread or a Settings page, Navigator opens it in the window at once, with no
card, stepping out of Navigator's workspace view to show it.
Above the composer a **Following** list names the threads this window's
confirmed cards started or messaged, the newest eight, each with its state from
this computer's active work in the Board's words (or Finished once it is no
longer active) and opening on a click. **Report back** sends, as the person's
own turn, a fixed request for a report on them; **Clear** forgets the list,
which a host restart also forgets. Navigator takes no turn of its own to
report (maintainer decision, 2026-12-01: a following list and a report the
person asks for).
The command palette opens on Zen's desk as it does in the workspace; a
command that acts on the workspace, such as opening a thread or a page, leaves
Zen first, as Navigator showing a thread does (maintainer request, 2026-12-01).
Inside Zen the chord and the palette entry open Zen's Navigator panel, which
shows the same conversation once Zen has bound it to the space (maintainer
decision, 2026-11-30). Rationale: the row was hidden until a model was set in
Settings, so the popover's own "choose a model" state could not be reached from
it, and a reply arrived only after its turn ended, as plain text behind a
Refresh button. Zen is a separate
presentation aggregate inside the same window, not a split-tree tab and not a
fourth authority mode. Zen is a bundled plugin that is on by default. While it
is off, the Zen keyboard chord does nothing, the account menu has no Zen row,
the command palette has no Zen entry, no Pin in Zen or Add to Zen action is
offered, the recovery banner is hidden, and a Zen that was open closes back to
the workspace; the host refuses the Zen routes and the assistant gets no Zen
tool. Turning it off deletes no layout, background, focus zone, or event, and
app backgrounds keep working because the built-in background catalog is shared
with them. Zen's Add terminal offers the window's Code Project as
"This Project" ahead of the Code threads that can open one; choosing it starts
a Project terminal and pins a card that names the Project and the terminal,
never a thread. Under "This Project" the same list names the Project's running
terminals this space does not already show, each a "Running terminal" row
that says where it was opened ("opened in another window", "opened on" a
paired device's name, or "opened in this window"); choosing one pins a card
onto that shell and starts nothing. The card is a window onto the shell and
grants nothing: a card naming a terminal this window cannot reach is refused.
Closing a card never stops its shell; the card's Stop terminal does. A card whose shell a
host restart ended says so, to a window that may still use the Project's
terminals, with a **Restart terminal** button: one click starts a new shell at
the Project's root through the ordinary start and pins it in the ended card's
place; a refused start leaves the card as it was. Authority, lifecycle,
and the journal record follow the
[Project terminal rule](#project-and-provider-terminals). A Code
Project's saved actions (Run, Test, Dev) are buttons in the active thread's header and on
the Project's own page, up to three inline (fewer when the header is
narrow) and the rest under More (see [Shell grid and thread header](#shell-grid-and-thread-header)), and entries in the command palette's Actions
group. More is the one menu for this group: it also holds where the
actions run ("Run in") and the task's Worktrees setup, which used to be text
controls of their own beside it. Where to run is offered only when there
is an action to run; with none, no control stands there (Worktrees setup is also an entry of Environment's Branch row, the one place it is always found); the Project overview's Actions section edits them and offers suggestions
the person confirms. Choosing one previews its actual folder and branch,
then starts a dedicated run beside the task. A Code thread defaults to its
active checkout; the Project folder and approved extra folders remain explicit
choices. Output, exit status and Stop stay in the action dialog; Open terminal
explicitly opens Zen. A run a host restart ended offers **Review and run
again**, which reads the action's preview afresh; Run action stays the
person's to press. A lost reply is never retried automatically (see
[Project actions](code-worktrees.md#project-actions-hooks-and-worktree-setup)). Add browser
likewise offers the window's Work or Code Project as "This Project": the dock
names the Project, never a thread, and shows that Project's own page under the
Project browsing context rule in the same section.

## Project hooks

A bound Work or Code Project's settings offer **Hooks** in its local window.
The person can name, enable and edit ten hooks. After-turn hooks run on a turn
with recorded file changes and can run a check or send a prompt. Manual checks
offer a **Run** action in the current thread. In Code, before-commit checks
can report failure or block the Commit action in Octant's Git panel. Settings
explains where checks run, that Plan skips them, and that shell commits have
their own lifecycle. See [Project hooks](code-worktrees.md#project-actions-hooks-and-worktree-setup)
for the host's execution and authority rules.

## Project planner

The **Planner** part of a Code Project page's **Planner and workers** row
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
approved proposals. See the [Project planner rule](coordinator-threads.md#coordinator-and-planner-threads).
The designated planner is a [coordinator](coordinator-threads.md) whose starts
always need approval, and coordinators' proposals appear both here and as a
card in the coordinator's own thread.

## Local-server ownership

Local-server stop authority recognizes live terminal descendants by a host process
snapshot and the tracked shell's process identity. An exited shell, a reused PID,
or missing ownership evidence leaves the listener classified as a leftover and
requires confirmation. Editor provenance labels alone never grant stop authority.
The start screen's Running services card applies the same rule and lists both
kinds, labelling the leftover; it adds no authority of its own.

## Verification

- Navigation, Projects, mode boundaries, and content opening: `apps/web/src/App.test.tsx`
  and `apps/web/src/shell/ShellFrame.test.tsx`.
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

An agent can ask for related decisions through the app-owned `ask-user` tool
in Chat, Work, and Code. A questionnaire belongs in its originating thread,
with one compact card containing up to four questions. A provider's own
question set (Claude, Codex, OpenCode, an ACP session form) arrives as the same
one card answered once, in every app: the desktop and remote browser thread,
and the phone (maintainer decision, 2026-11-28; the per-provider mapping is in
[Provider question sets](provider-runtimes.md#provider-question-sets)).

A pending question or approval, the `ask-user` card or a provider's own,
stands in the stack of cards that ask directly above the composer in Chat,
Work and Code, outside the transcript, so a long reply never carries it out of
view and the answer sits where the person types (maintainer decision,
2026-11-24). The reply that asked
keeps its waiting status in the transcript, and an answered question's summary
stays there. The composer is not the answer field: the card keeps its own
written-answer field and Submit, and the composer keeps queueing messages.
Each option shows its number, and pressing 1–9 while focus is in the card
picks that option as a click would; in a questionnaire the keys act within
the question that has focus. A key never sends, and digits typed into a text
field stay text. It creates no Canvas.
More than four decisions belong in a Canvas [choice block](canvas.md#choice-block),
which has no question limit; the tool's description tells agents so.
The card is one of the [cards above the composer](../../DESIGN.md#cards-above-the-composer):
its head names it a **Question** (a provider's single question that offers no
choices an **Input**, one that asks for a secret a **Sign-in**), then its title
with where the set
stands beside it, and its answers sit at the foot's end, **Dismiss** with an
edge before **Send answers** in the ink (maintainer decision, 2026-12-03). The
title names the set: the agent's own prompt, or "3 questions" when the prompt
only lists the questions' headers, since each question shows its own. A lone
question whose prompt is the title shows its short header beside it instead,
and says its prompt once. The card is compact (maintainer request, 2026-11-29). Each question
shows its short header above its prompt, then its options as one quiet row
each: the radio or check mark, the words, the description in the secondary
ink beside them when it fits and under them when it does not, and its number
key at the trailing edge. A chosen row takes a light ink fill and its mark; no
row takes an accent block. Each question offers one choice or several choices;
a limit on several is said under the prompt. Where the question takes a written
answer, a last **Other…** row opens a field in its place, one line that grows to
about three, which closes again when left empty. Writing there stands in for
the question's choices, and choosing an option clears what was written.
Recommendations are a quiet Recommended tag and never preselected. A person
can add a comment alongside their choices by default, from an **Anything to
add?** row that opens the same way.

A set of several questions is answered **one at a time** or **all at once**
(maintainer request, 2026-11-29). One at a time shows a single question with
"Question 1 of 3" as the progress, so it is not read as the card's place in
the stack, **Back** (quiet) from the second question on, and **Next**, which on
the last question is **Send answers**. All at once stacks every question, says
how many are answered, and ends with **Send answers**; the questions scroll
inside the card and fade at the edge they continue past, so Send stays in
view. A quiet switch at the end of the card's title line changes between the
two, and the choice is remembered on the device. Until the person chooses, the
card shows one at a time for more than two questions, in a phone-width window,
or when the stacked card would pass 45% of the window's height, and all at
once otherwise. A row of step dots at the foot's start marks each question
answered (filled) or not (a ring), the shown one drawn wider; each dot steps
to its question, and all at once scrolls to it. Answers are kept across Back,
Next and a change of layout, and Send answers is enabled only when every
required question is answered. Back and Next move focus to the new question's
first option and announce "Question 2 of 3" politely. They have no keys of
their own: the number keys answer the shown question wherever in the card
focus is, a key never sends, and Enter on a field never sends. A step
changes without motion. A Canvas form is a page and always shows every
question. No question path cuts choices: every one shares a ceiling of twenty,
and a provider that offers more is refused.
A provider-native form can explicitly omit this field when its protocol cannot
return a comment; the host refuses a supplied comment for that exact ask.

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

In the full-screen terminal (`octant agent`) a Work questionnaire is answered
in place (maintainer decision, 2026-11-22). Line mode (`--plain`, or a terminal
the screen cannot use) does not show Work provider requests; answer them in the
app or on the full screen. The request panel shows one question at a time with
its numbered options, labelled recommendations, and descriptions. The person
types option numbers, `0` where the question allows no choice, or a written
alternative where the question allows one. A written alternative that is itself
a number starts with `=` (`==` for a literal leading `=`), because bare numbers
choose options. A line the question cannot accept is refused and the same
question is asked again. After the last question the terminal asks for the
optional comment, as the app's form offers one, unless the ask refuses a
comment; an empty line sends without one. Earlier answers are kept only in
memory and only for that request. The terminal then submits the complete
response once, through the same authenticated Work request route the app uses,
and the host validates it as it would an answer from the app. A refused
submission starts again from the first question. If the terminal cannot read
the request's definition, it does not offer the request at all. A Work question
that asks for a secret is answered in a masked entry, as the app's field is
(maintainer decision, 2026-11-22): the composer gives up focus, what is typed
or pasted is never drawn (the panel shows only how many characters), and Enter
sends it only as the command's `secretAnswer`, after which the terminal drops
it. It never reaches the composer, a draft, the transcript or a note. Line mode
does not take one.
A Work approval
that changes the thread's level shows, as the app's card does, the whole plan
the agent hands over and then the level it moves to, directly above the y/n
line. The panel ends the bottom-pinned transcript, so a long plan scrolls above
those two lines instead of pushing them out of view.
A Code approval is answered with y or n only when the host lists it as one
tool call (`approves: "tool-call"`). The pending list does not carry a Code
plan, so an approval to enter or leave Plan, or one from a host that does not
say what it approves, shows its summary and asks the person to open the thread
in the app, where the card shows the plan and the level it moves to; the
terminal sends no answer for it.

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
on them. A Needs you, Inbox or Home row says how many questions wait, with
their headers, and offers only **Open**, so the set is answered whole on its
own card; a Work agent's own set and a subagent's set are counted the same way. A sidebar row whose thread waits on a question says **Input**, and an
approval keeps **Needs you**. The phone shows the same one card in Work,
native-harness, Chat and Code threads, keeps its unsent draft in memory per
request while the person leaves the thread and comes back, and its rows say
**Input** for a waiting question. On the phone a set of several is one at a
time until the person chooses **All at once** in the card's segmented control,
which the phone remembers (maintainer request, 2026-11-29; detail in
[Thread view](thread-view.md)).

A Code task's **Worktrees** control (an entry of Environment's Branch row, and
an entry of the header's More menu when the Project has saved actions) opens its Setup tab beside
that task, including a selector for its child checkouts. It shows the reviewed
command and relative folder, bounded output, exit result, Retry, Cancel and
explicit Skip. The Project overview's Actions list lets the person review and
designate one automatic worktree setup recipe. See the owning
[worktree setup rule](code-worktrees.md#project-actions-hooks-and-worktree-setup).

The same dialog's **Child source** tab controls the parent task's source for
future children. **Committed revision** is the default. **Review current edits**
captures a preview with base revision, snapshot identity, tracked changes and
eligible untracked paths; **Use this snapshot** is the separate enabling
choice. It shows the selected source and an actionable stale-source refusal.
Existing children retain their recorded source. The rule belongs to
[Code child workspaces](agent-runs.md#delegation-and-managed-child-runs).

## Presentation

This section is how the workspace's screens look. Shared foundations, components and patterns are in [DESIGN.md](../../DESIGN.md); this section uses them and adds what belongs to one screen or tool.

### Shell grid and thread header

The shell is a CSS grid on the window's ground: the icon rail and the sidebar,
which stand on the ground itself, then one sheet that holds the central workspace
(thread, board, reader, Project overview, or Navigator) and the optional right dock.
A horizontal bottom panel is an optional sibling below
the central workspace, on the same sheet. The central pane remains the thread, board, Project
overview, or Project-level list. Nothing runs across the top of the window: each
column's header is the sheet's top row, 32px, on the Mac window buttons' line
([Window frame](../../DESIGN.md#window-frame)). An unsplit conversation's header
holds the Project/thread breadcrumb and compact thread strip, so the transcript
does not repeat a second title block. Split panes and utility surfaces retain
their own pane headers and lifecycle controls.

The shell has two header heights and no third: 32px (`--oct-pane-header-h`) for
every header on the sheet, a pane's title row, a tile bar, a tool's own row such
as the Browser's address row, and the bottom panel's toolbar, and 44px
(`--oct-toolbar-h`) for a header off the sheet. No header writes a height of its
own. A pane bar has no fill, alone or tiled; its hairline is drawn inside its
32px, so neighbouring header rules stand at one y. Each column's leading divider
runs from the sheet's top edge to its bottom, through the header row. In the
side panel the tab bar draws its rule inside its own last pixel row over the
tools, and a divider between two tiles side by side starts under that shared
tab row (y 34), while the panel's own leading divider runs from the sheet's top.
A tile whose bar would hold only its More menu draws no bar only where the tool
offers the same entries on its own context menu (the Terminal's); there they
stay on that menu and in the command palette. Any other tool keeps its bar for
the menu (a turn's Review keeps its More review actions). Every control in a header on the
sheet (a pane's close, a tile bar's actions, the Browser's and the find row's
buttons, the side panel's +, the panel toggles) is a 28px ghost icon button
with a 16px glyph (maintainer decision, 2026-12-09), a Canvas's Open to the
side among them, which draws the right panel as the side panel's toggle does. The
pane's environment mark is drawn whole or not at all: where the header is too
narrow for it, it is hidden rather than cut.

One cluster stands on that row and belongs to the window, not to a pane: at its
left, the window's controls ([Icon rail and window controls](#icon-rail-and-window-controls)).
Nothing stands at the sheet's top-right corner, so the last header of the row
runs to the sheet's edge and a thread's title has all the room up to the
thread's own controls at the end of its header
([Window frame](../../DESIGN.md#window-frame);
[Tool lifecycles](#tool-lifecycles)). The Project actions stand in
the active thread's pane header, after its breadcrumb and the thread's own
status, in a place the header owns (a pane at rest in a split has none), and the
Project's own page holds the same place in its toolbar when it is the active
surface. Open in is not in the header: it stands in Environment's Where group
([Environment tool](#environment-tool)). The actions stand in no split's
file, preview, settings or Project pane header, and in no start screen, draft or
reader page. In a narrow header the free run gives way first; the Project actions
fold into their More menu one at a time from the last; only when no action is inline
does the Project's name drop to its mark (the mark stays whole, and the slash after the name goes with it); then the title truncates,
down to a floor of about six characters and its ellipsis (less only where the handle
itself is narrower). Last, if the header's controls would still cross the pane's
edge, or the title would be cut under those six characters (at 900 wide with the
sidebar hidden it drew 4px of itself beside a menu that still had its word), the
Project actions' menu drops its word and chevron and stays, a 28px ghost
icon button with the More glyph, named "More Project actions" with a tooltip, so the
thread's own controls at its end are never clipped (at 760 wide with the sidebar
hidden the window's controls take most of a thread's header) and its actions, "Run
in" and "Worktrees…" stay in reach. A mark or chip the handle would cut (the
Project's mark, or after the title the environment mark, the pull request chip and
the status chip) is not drawn, and keeps its room, so nothing moves. A split's pane can be narrower than any
of this allows for (a fifth of the stage): where the header cannot hold its end controls whole, the two panel
toggles are not drawn (under about 166px of header), then Environment and the Project actions (under about
102px), so a control is whole and inside its pane or absent, never clipped. Coming back is the reverse: the menu's
word returns first, once the header has room for the difference it makes, then the
name, and an action returns only while the name is shown. A Project with no actions
folds its name the same way. The side panel and the
bottom panel are shown and hidden from the toggles at the end of the thread's
header, and their tools open from the side panel's + and the bottom panel's
Add tool. Every Browser page is a tab of the page row under the Browser's
address bar in the side panel ([Side panel tabs](#side-panel-tabs)), and closing
a page's tab closes the page. A page opened from
a new Browser page (an address, a local server) stays that page, and its tab
takes the page's title. A Browser page is named for its live title, as
the pane reports it, else the page's host, and reads "New tab" only while it
has no page; the page row's tab, the bottom panel's tab and a page's close
label all use that one name, and the server's last
read of the thread's pages names only a tab whose pane has not reported. The
title is page-authored text: shown as plain text, trimmed, on one line, with
control and bidirectional-control characters removed and capped at 200
characters, and used for nothing but display. A name outlives its pane (a pane
that has nothing to report never clears it) and goes when the tab leaves the
thread's stored tabs. Every page tab of the page row has one fixed width (160px,
the label ellipsizing inside it), so a title arriving moves nothing (maintainer
request, 2026-11-16; the row, 2026-12-10). The host announces that page as it
announces an agent's session; an announcement whose every session is already a
page of the dock's Browser opens nothing, where it used to open the thread's
shared Browser page and leave an empty "New tab" beside the page.
The Browser's toolbar is one row of plain icon buttons, the address field and
trailing icons, as the Browser toolbar rules above set out. The side panel's
tools open from the + at the end of its tab bar ([Side panel tabs](#side-panel-tabs));
Environment's button is the shell's icon button at the end of the thread's own
header, `aria-pressed` while its card is open, with its context menu's Close
and nothing to arrange. At 960px and under the side panel is a modal sheet over
an inert window with the same tab bar, and there is no dragging. Zen remains in
the account menu.

### Content tabs

Workspace content and dock tool tabs share a compact recipe for height,
spacing, selected fill and edge, and close controls: panel tabs are 28px with a
raised selected fill and a 16px close (see DESIGN.md, Panel tabs), and a Files
tab with unsaved edits shows a dot and asks Save, Don't save or Cancel before it
closes. A pane's own tabs (its conversation and the files, previews and canvases opened over it)
are a row of equal soft tabs with the control corner, 28px tall at a shared 196px (never
narrower than 112px), 8px apart: every tab carries a faint wash of the ink, the
hovered one a little more, and the open one the brightest wash with a hairline
edge, so the row reads as a set of open things rather than a line of
links with one highlighted. A pane tab's own button spans the whole tab with
the × laid over its end, so the shared keyboard focus edge outlines the whole
tab: drawn on the label alone it boxed the title and left the × outside. A tab whose
thread runs shows a spinner in place of its provider mark; one waiting on the
person ends in a small dot in the warning ink. A tab picked for side by side (Cmd/Ctrl- or
Shift-click) sits a step between the two, with a fainter edge. Dock tool tabs
keep the bare recipe. Close controls retain their
width; inactive controls appear on hover or keyboard focus and stay visible on
touch devices. Thread tabs retain provider marks when enabled. The pane's drag
handle stays quiet: an environment mark (a 20px neutral tile, laptop for this
computer, cloud for another host), the thread title as a navigation name (14px
at the default interface size, medium weight), a chip naming the Project in meta ink, and in Code a second
chip naming the checkout's branch in the mono identifier face — no provider
mark. The two chips shrink before the title does. While the host projects the
thread as executing, a "Running" chip with a small spinner follows the chips.
The host reports that a turn is executing but not when it began, so the chip
names the state and claims no elapsed time. A thread parked on the agent's own
approval, or on a question its turn asked, shows "Needs you" in its place,
without the spinner. See
[Workspace](workspace.md).

Main-pane content opens in a closable tab beside its conversation. Files, previews,
canvases and a Code thread's pull requests (one tab per pull request, opened from
the Environment's list) retain navigation references, and selecting one uses the ordinary
host-authorized open command. Image creation is a pane-owned view that retains
its draft while the user switches back to the conversation. The strip occupies
the existing pane title row, the 32px header, rather than adding a second header.

### Sidebar

The app has three server-enforced modes—Chat, Work, and Code—shown as two:
**Work**, which lists Chat and Work threads together and whose new-thread
composer opens with a Chat / In a folder switch in its context tray, and
**Code**. Work reopens on the kind last used. Mode switching is two or three
compact icon buttons: a conversation mark for Work, a code mark for Code, and
after them the Orchestrator choice described below, which is not a mode. They
head the sidebar, on a row of their own above the search, at the list's start,
and stand among the window's own controls, after Forward, while the sidebar is
hidden
([Icon rail and window controls](#icon-rail-and-window-controls); maintainer
decisions, 2026-12-10). From 2026-12-07 the pair stood among the window's
controls in both sidebar states, for a day it headed the rail as a tray stood
on end, and on the morning of 2026-12-10 it ended the head's scope row, where
it read as one more control beside the view; the maintainer asked for it above
the search, as the sidebar's title. The dropdown style stands in the same row
as the sidebar's title: the mode's name at the large step (`--oct-text-lg`) in
strong ink at 500, then its chevron, and its menu drops from the name's start.
A tooltip names the mode on hover and keyboard focus; the label is clipped
from view and stays the button's accessible name. The active mode carries
`aria-current="page"` and a fill plus hairline, not colour alone. The fill is
the primary text at 12%, one step over the tray's 6%: the selection role drew
as the tray itself (1.01:1 in light). With Work
the only mode on, and in the remote client with any one mode on, it is a single
label and no control. Settings still
offers a dropdown that names the current mode, in the same places as the
segments; a host that stored that choice keeps it. The dropdown and the single
label name the mode alone ("Code", not "Octant Code"): the window already says
which app it is (maintainer request, 2026-12-10). Code and Work keep separate Project View sets. The
sidebar keeps Projects as a first-class destination alongside the active mode's
compact thread list. When Work has no Chat or Work Projects but Code does, the
empty Projects line says "Your Projects are in Code." with a Switch to Code
link; starting a Work Project stays on the section header. Code does not
mirror that hint. The Projects directory and the selected Project overview
occupy the main workspace in turn, following the
[workspace navigation rule](#navigation-and-projects).
The sidebar slides open and shut like a Mac sidebar: the sheet's left edge moves
with it over `--oct-motion-panel` (300ms) on the surface spring
(`--oct-ease-spring-surface`, [Motion](../../DESIGN.md#motion)). Hidden, there is
no sheet: the page starts one window row down and is one surface with the row and
the rail ([Window frame](../../DESIGN.md#window-frame)); the card is drawn or
dropped as the slide starts. The window's controls and the part
of the window that drags it do not move. The slide is for opening and shutting only: dragging the sidebar's edge or resizing the window follows the pointer exactly. The sidebar keeps its full width through the slide and its column clips it, so its contents travel with the edge. There is no motion under
the system's reduced-motion setting or the app's own.
Dragging the sidebar's edge also hides and shows it, with the same one hidden
state as **Hide sidebar** and **Show sidebar**, in whichever collapsed form the
Icon rail setting names, and with the same slide. A drag past the minimum width stops at the minimum;
64px further it hides the sidebar while the pointer is still down. Hiding this
way keeps the width from before the drag. While the sidebar is hidden, its edge
(the window's left edge, or the icon rail's right edge) stays grabbable: pulling
it 64px out shows the sidebar, no narrower than the minimum, and the width on
release is saved; a click or a shorter pull does nothing. Escape, losing the
window's focus, or a cancelled pointer puts back the state and width the drag
started with. Hiding or showing the sidebar another way while its edge is held
ends the drag there, with no width saved. The edge stays one separator in both states. While hidden it
reports 0 and "Hidden"; the arrow that widens it shows the sidebar at its saved
width, and Home and End show it at the minimum and maximum. No key hides it from
the separator. At 960px and narrower, the phone drawer included, there is no
edge to drag.
The directory provides search and All, Chat, Work, and Code filters, and is the
[page table](../../DESIGN.md#lists-and-rows): a row is the Project's mark (its
icon, else its letter tile), its name over its folder read from home in mono
(with Relink required, Unverified or Archived after it, and a healthy Project
saying nothing more), its mode, and how many threads it holds. With no
Projects the page is its empty state alone. The name column stops at 32rem, so
the mode and the count stay beside the name and the room after them is empty.
Until December 2026 it was a list
of full-width rows whose name and thread count stood the window's width apart,
the mode repeated under every name and the folder shown nowhere (maintainer
request); as a table whose name column took all the room, they still did in a
wide window. Project
detail is thread-first, with memory, provider access, and canvases in compact
expandable rows below the primary work; its layout is in
[Workspace](#navigation-and-projects). A Work Project other than the default
folder also has a **Status file** row whose switch sits in place of the expand
control: off by default, its copy says what turning it on keeps in the folder. Threads without a listed Project appear once in **No Project**, a collapsible
folder row in the Project tree with the same nested-thread layout as Projects.
It has no horizontal divider or separate section heading and is absent when empty.
It is a navigation group, not a persisted Project. Rows are hairline rails, never cards;
provider marks are fixed-size inline and can be hidden without changing row
height or indentation. What a thread row carries, where each item sits across
its three lines (**Top**, **Middle**, **Bottom**), whether it uses spacers or
display variants (**One line** / **Two lines** for the title; **Compact** /
**With label** for Time and status; **Icon and name**, **Icon only**, or **Name
only** for Environment and Branch; **Icon and number**, **Icon only**, or **With
checks** for Pull request), and whether rows **Fit each thread** or keep **Same
height** is each view's own layout choice (**Activity & Status** and **Projects**,
edited in **Settings › Sidebar › Thread rows**, on the page, or **Customize
thread rows…** in the sidebar view/filter menu, as a dialog over the app;
maintainer decision, 2026-11-29; in Settings the editor was a dialog over the
sheet until 2026-11-30). The customizer
offers one-click presets (**Compact**, **Default**, **Detailed**), copying a
layout from the other view (stripping Activity-only Project fields when copying
into Projects), editable display pickers on hidden chips, half-chip drag
insertion with a draggable **+ Spacer**, keyboard left/right/up/down reordering,
and a live preview that switches between curated samples and the current
sidebar's real threads. Available tokens cover Thread title (required on one
line), Time and status, Project icon and Project name (Activity & Status only),
Environment, Branch, Pull request (with stack count), Linked issues, Running
terminals, Running agents, Provider, and Live step. A hidden item is omitted
rather than left as a gap, and hiding Time and status hides the age while
keeping a snooze's wake time pinned at the end of the top line; a thread's state
word still ends that line.

**Orchestrator.** The switch has a third choice after Code, a network mark
named Orchestrator, offered while Code is on (maintainer request, 2026-12-10).
It is not a mode. The server's mode is Code, every thread it lists is a Code
thread with Code's authority, and the host is told nothing: it is a view this
window keeps (session storage, so a reload returns to it and another window
does not share it; a first build kept it in local storage, where one window
choosing a mode ended it for the next reload of another). It narrows the
sidebar's thread list, in every arrangement, to coordinators and the workers
the sidebar lists ([Coordinators](#coordinators)), so an open thread that is
neither has no row; Home, the board, search, Needs you and the Inbox are not
narrowed. While it is on, New thread's own button is named New coordinator, in
the sidebar's head and among the window's controls: the button and its
shortcut ask for the Project as always and open the New coordinator draft
there, even over an ordinary draft that holds words (those words are kept as a
saved draft, as for any other new draft), and with no Code Project they open
Code's ordinary New thread, where a folder can be added. Every other way to a new thread keeps its name and starts
an ordinary thread: the palette's New Code thread, Start thread on Home, the
Inbox and the start screen, thread search, and the menu bar's Start new agent.
Chosen from Work, Orchestrator
switches to Code first. Choosing Code from it widens the list and leaves the
open page where it is, and choosing any mode ends the view. Only a choice ends
it: Back, Forward and opening another mode's thread leave it as it was, so
returning to Code returns to it. The command palette offers Switch to
Orchestrator, and Switch to Code while it is on. With Code the only mode on,
the switch still stands, as Code and Orchestrator. A coordinator could be
started only from a Code Project's own menu, which was hard to find. The remote
client's own switch and the phone do not offer it.

**The default row** (maintainer decision, 2026-12-07). A view the person never
customised draws the default row; a layout they saved, the earlier default
included, is kept. In Activity & Status it is three lines:

1. Quiet: the Project's mark and name, then at the line's end the state word
   with its mark and the age (the age alone when there is no state).
2. The title.
3. Quiet: the computer the thread runs on, only when it is not this one; the
   running terminal, agent and issue counts; the pull request; the worktree or
   branch chip; and the provider's mark at the line's end.

In Projects, whose rows sit under their Project and carry no Project field, the
default is the title with the state and age at its end, over that same quiet
line. **Compact** and **Detailed** stay presets of their own, and the live step
is a field the person adds (Detailed carries it). A store saved before slot
layouts shipped projects its earlier `sidebarRowProperties` and provider-icon
choices into the slot layout: a property it turned off stays off, and one it
never turned off takes the default.

The age reads now, 12m, 5h, 3d, 2w, 52w, 2y, flooring each unit and never
longer than three characters; it updates once a minute from one shared clock
and carries the full date and time as its tooltip and accessible label. It is
13px meta ink (at the default interface size), right-aligned in a slot of fixed width, so a title never moves
as an age changes, and it ends at the same edge on every row. The end of the
line that carries the state is one fixed order, never changed by hover, focus
or an open menu: the state word and mark, then the slot (the age, or the row's
hover actions, which fade in over the age inside a slot sized for them). The
provider mark ends the last line. The provider mark and the title's truncation
never move when the pointer arrives. The Project tree and the Activity feed draw
the same row, up to three lines (see [the sidebar in
DESIGN.md](../../DESIGN.md#lists-and-rows)). The title is the strongest text in
the row. How the thread stands is said once, at the end of the first line: the
state's word and mark (Working, Permission, Input, Limited, Ready, Waiting,
Snooze ended; maintainer decision, 2026-12-04) and after them a short age in
the meta ink (how long a turn has run, "9m"; how long it has waited on the
person, "5m"; the time until a usage limit resets, "2h"), or, with no state to
report, how long ago it moved. The row draws no second mark for the state
(maintainer decision, 2026-12-07: a word on one line and a mark on another read
as two states). The tooltip carries the longer words ("Working 9m", "Limited
2h"), and the row's accessible name says the state with its age in words
("Working, 9 minutes", "Needs attention, Permission, 5 minutes", "Limited,
resets in 2 hours", "Ready for review"). The quiet lines in the meta ink name
where the thread lives and what it carries, in the default row's order above:
the Project's 12px mark and name on the first, and the remote computer, the
counted marks, the pull request, the branch in the mono face and the provider's
mark on the last. Who started the thread and a worker's coordinator are said on
a line of their own. A layout that carries the live step has
every Working row, while the view shows Status, say on it what the turn is
doing, in plain words made from the live step
the host already sends ("Running bun bench.ts", "Editing
composerThreadDraft.ts", "Reading notes.md", "Searching for useDraft"), and
"Thinking" before the turn's first tool or from a host that reports no step;
the step names one tool at a time, so the line never counts files. A server
Project's working row names the server after it, its glyph and alias in a
hairline, read from the server Project catalog the window already holds; a
local Project names no host (maintainer decision, 2026-11-28). The activity
truncates first, and both are read after the state in the row's accessible
name. The Project tree's second line has no
Project, because the Project is its heading. A row with nothing for its second
line keeps the provider's mark at the end of the title line. The row is one
button whose accessible name reads title, Project, branch, the counted marks,
then state or time; a state is never colour alone. Before 2026-11-28 the place
stood on a small top line above the title and the state was a word, which read
as a web list rather than a Mac sidebar.

The counted marks let a person scan the list for how much each thread carries
(maintainer decision, 2026-11-26). Each is a 16px glyph and a number, and each
has its own tooltip and name. Every glyph on the quiet line (these, the branch
or worktree, the computer, who started the thread and its coordinator) draws
at 16px, so one line never mixes two sizes; the Project's mark and the
provider's mark keep their own 12px.

- **Pull requests:** the first pull request in the order below, by its state
  glyph and number, in that state's colour, with the rest counted after it
  (#327 +15). Its name says "pull request #327 open and 15 more pull requests".
- **Stack:** when one of those pull requests stands in a stack, a layers glyph
  and the stack's size (its tooltip says "Layer 2 of 4 of a stack, on #326").
- **Issues:** one ticket chip, read as the pull request's is: the key of the
  issue the thread belongs to (its Linear key, or #3 for GitHub), then how many
  other issues its tool calls wrote to as "+N" (OCT-7 +2; maintainer decision,
  2026-12-07: two tickets side by side read as two marks of one kind). Its name
  says both ("issue OCT-7 and 2 issues"), and so does its tooltip. With no key
  the chip is the ticket and the count. A thread belongs to an issue when it is
  linked to exactly one, or, linked to none, when its tool calls wrote to
  exactly one.

The marks come from the navigation entry the host already sends; drawing a row
asks no forge or tracker anything. The row's **Pull request** property shows or
hides all three, and the details card below keeps the full lists. In a narrow
sidebar the issue key truncates first, so its "+N" and the counts after it stay
whole; its tooltip and name keep the whole key.

Pointing at a row, or focusing it, opens its details card after a short delay,
beside the sidebar: the title and age, the states in words, then, while the
thread works or waits on the person, its live state with the running step or
what it waits on ("Working 14m · Running tests"), the Project under its own
mark, the branch, the provider under its own glyph with the model ("Claude ·
Opus 5.5", the model read from its id), and fork lineage, one fact per line. A
mentioned thread's chip opens the same card
([Mentioning a thread in a prompt](thread-view.md#mentioning-a-thread-in-a-prompt)). Below a rule come the pull requests the
thread worked on, up to 50, in flight first (open and draft), then merged, then
closed, each group newest first, with any past 50 counted as "+N more". Each is
one line: the state glyph in the state colour, a checks dot while it can still
merge, the number and the title, and the repository only when the thread's pull
requests span more than one. A stack (below) keeps its layers together, bottom
first, where its newest layer would stand. Checks, review, conflicts and freshness are in the
line's tooltip and accessible name. Past ten lines the list scrolls inside the
card. A click opens the pull request in Review; Cmd-click, or the line's GitHub
control, which appears with the line's hover or focus, opens it on GitHub. The
row's menus reach the same destinations: up to three pull requests inline, more
under one Pull requests submenu of the right-click menu, while the flat
overflow menu keeps the first three. After them come the thread's issues, at
most five with the rest counted, as facts rather than links: first those it is
linked to, each marked "Linked", then the others its tool calls wrote to. An
issue both linked and written to is one line, with the title and state the write
gave; a link no write has described shows its key and "Linked" under a neutral
mark. The card draws them from the navigation entry alone, with no forge or
tracker call. A pull request the thread's tool calls
created, merged or reviewed links the thread as its own branch does, and every
GitHub and Linear issue those calls touched is listed in the thread's
Environment tool and in the card (maintainer decisions, 2026-11-23). A write
counts (created, merged, reviewed, commented on, edited, closed, reopened), by
the exact identity the call itself gave. A read of one pull request counts
too (maintainer request, 2026-11-30: a thread asked to assess pull requests
lists them as it reads them): `gh pr view`, `diff`, `checks` or `checkout` of a
pull request the command names, and a GitHub tool that reads one by owner,
repository and number. A read that names a number and no repository, which
`gh` resolves against the folder it ran in, is placed in the thread's own
repository, as the number of one of Octant's own pull-request operations is;
in a Project of several repositories that can name another repository's pull
request, and the person unlinks it. A list, a status or a search links
nothing, or a thread would list every open pull request its agent glanced at,
and reading an issue links nothing. A thread that only read a pull request is
listed with it and is not taken to be working on it: while every record of the
pull request in its journal is a read and the pull request is not on its
branch, the second-model reviewer neither runs for that thread nor hands
findings back to it, and failing checks open no follow-up on it. Its first
write to the pull request ends that. What a person starts by hand (Auto-fix, a
watch, a guide) may still name such a thread. The Claude and
Codex adapters report them, and an adapter that cannot see a call's command and
result reports none. Thread rows
are not indented under their Project, so every row's fill sits the same
distance from both edges of the sidebar. In Code, a Project whose threads run
in two or more checkouts nests them under one heading per checkout, primary
checkouts first: a branch glyph, the branch in a small mono chip, and a quiet
"Primary checkout" or "Worktree" label. The heading is inert text, not a
button, so keyboard focus skips it; its threads take one more step of indent on
their content, never on their fill, and drop the branch fact the heading already
states. A Project with a single checkout shows no heading. The Activity feed
and Status stay flat. A hovered row takes the soft ink wash and the row
the workspace is showing takes a stronger neutral ink wash (never the
theme-tinted selection or control fill, which drew a coloured slab on tinted
presets), the same two states the thread tab strip draws, so pointing never looks like
being there. Provider identity remains at the leading edge. A Project row leads with a 20px
rounded letter tile: the Project's first letter, white, on the colour the person
picked from the theme palette, or a neutral tile when none is set. The same tile
heads the Project overview, where it is the colour picker; the row's actions menu
offers Colour with a No colour choice, and an archived Project cannot change it.
A Project with an icon (one a person chose, else the favicon or app icon in its
folder) shows that picture, drawn as an image at the same 20px, in place of the
tile (and in place of the folder glyph in lists); the tile and glyph remain for a
Project without one.
The colour is identity, never status: it never stands in for a warning, a
selection, or an activity mark. One fixed trailing
status position shows a working spinner, an attention symbol, a clock when a
snooze ends, or a Ready check mark, in that priority order. Its accessible
label and hover details retain overlapping states; a row never renders a
second activity mark or a separate "Woke" label. A list longer than eight rows folds behind one quiet "Show
more (n)" row that becomes "Show less"; the active thread stays visible while
folded. Under checkout headings each checkout folds its own list, so a worktree's
threads are never hidden behind the primary checkout's Show more. Project View and
Project Overview are real features, not
decorative shortcuts.

The sidebar starts under the window row, which holds the window's own controls
and none of the list's. Its head
pairs the mode switch on the left with compact icon actions on the right
(Search threads toggle, Home where no rail stands beside it, and New thread —
New chat in Chat, New thread in Work and Code). Clicking Search threads or
pressing `thread-search` expands the inline search field directly underneath
the mode row; leaving or pressing Escape on an empty field collapses it back
into the header icon so the sidebar stays compact at rest. The scope row holds
the list's own controls (the Project scope and the view-and-filter control),
and takes no room while the list hands it nothing. The list ends with
its own rows: no strip stands under it. The strip that stood there until
2026-12-07 held the app's name, Keyboard shortcuts and Open settings; the app's
name is in Settings, at the head of its own sidebar, Keyboard shortcuts is a
Settings page, and Settings leads the account menu.

The Inbox and the Board are places like any other: rows under the head, or
faces on the rail when the rail stands beside the list. The Inbox counts what
the Inbox marks new: the threads that need the person, that is an approval, a
question, a follow-up that is due, or a subagent request waiting on them, plus
the GitHub and Linear rows that still carry the unseen dot; a finished turn is
not one. The dock badge counts the threads alone. The window reads the assigned
work once when it starts, so the count is right before the Inbox is opened, and
seeing a row there lowers it at once; the rail's Inbox icon carries the same
count. Until 2026-11-29 the count held threads only and read "Inbox, 0" over a
page of unseen GitHub rows (maintainer request). A count is neutral wherever it
stands, in the list and on the rail: the sidebar ink on a quiet fill, never a
destination's hue, because a coloured count read as an alarm the state words
already carry (maintainer decision, 2026-12-07). Four tiles counting the
Inbox, Running, To review and Done today stood over the list until that day;
their stored switch is kept so stored settings events decode as before, and is not
read. The phone drawer paints the opaque sidebar surface in every material,
since it overlays the page and a transparent drawer let the page's text show
through it.

**The list's order.** Status, the default arrangement, is one flat run of rows
with no headings: the rows that wait on the person first, then the pinned ones,
then the rest by activity, newest first. Working rows stand at the list's foot,
then Snoozed, then Settled. **Settings › Sidebar › Headings in the thread list**
groups Status under its headings (Needs you, Idle and the rest, each with its
count and its fold) for a person who wants them (maintainer decision,
2026-12-07). Keyboard order, the drop regions a dragged row can reach (Pinned
and Settled among them, which stand in as slots while a row is dragged) and
Show more work the same either way, except that in the flat list a pinned row
has no Pinned group to leave: its drag is any row's, so dropping it back on
the list, or ending a drag aimed at a pane over the list, never unpins it.
Unpin stays on the row's menu and in the palette, and a drop on Settled or a
pane works as for any row. The Activity feed keeps its day headings.

**One selected look.** A selected thread row, a selected destination row, the
active Project's row, an open row in the foot, a rail face and Navigator's
face take one look: the neutral selected wash, a hairline edge and the strong
ink, rows at the small corner and faces on their own shape, under Increased
contrast too (maintainer decision, 2026-12-07).

Primary sidebar destinations are Board and Pull requests when valid for the
active mode. The destinations a person placed under Menu
only wait in a More row that closes the destination list (the rail's More
button when the rail stands beside the sidebar) — an ellipsis opening a popup
beside the rail with those destinations and Customize sidebar; the
setting that turns the More row off returns them to the account menu. The
account menu leads with Settings (its key, ⌘, in the Mac app, stands at the
row's end; a browser has no such key and names none), Usage, Providers and
Customize sidebar, then the destinations that wait in it, then Navigator,
Archive, Zen desk and the tour. It opens beside the rail from the account face,
or, where no rail shows, above the sidebar's profile row, aligned to the
row’s leading edge.

**Thread search in the sidebar.** Search threads stays tucked behind its
header toggle icon at rest beside New thread, and expands inline below the
mode row on click, on `thread-search` (Mod+Shift+K by default), or while it
holds text; leaving or pressing Escape on an empty field collapses it back
into the header icon while the Project scope and view control keep their own
row throughout. While the sidebar is hidden, in
Zen, or behind a page that stands in for the shell (Settings, Usage), the key
opens the full search instead. The open, empty field names that key at its
end where there is room. Off
the Mac the key reads Ctrl+Shift+K, too wide beside "Search threads" at the
sidebar's default width, so the placeholder there is "Search"; the field's
name stays Search threads (maintainer decision, 2026-12-04). Once
it holds text, a 24px Clear button stands there instead, and the results take
the place of the list. The list stays drawn underneath,
hidden, so each Project's fold and the list's scroll are where the person left
them when the field is cleared.

The search looks where the list looks: the list's mode (Chat and Work
together, or Code) and the Projects its view shows. Under All Projects it
searches every Project and the threads filed in none. Titles and Project names
among the listed threads match at once. After a 150ms pause, and from two
characters, the host's search across modes (`GET /api/search`) adds the
threads that matched inside, narrowed to the view's Projects with the
repeatable `project` key before the host's cap
([Host reads and commands](host-reads-and-commands.md#search-across-modes)).
Typing on abandons the request in flight. Each thread is one row, and the
whole row is one target: its title with its state (or its age when it has
none), its Project's mark and name, up to two matched lines with the matched
words marked and their source named (`Tool output`, `Canvas`, `Imported`),
and "+N more matches" for the rest of the host's answer. A line above the rows
counts them ("4 threads · 7 matches", "50+ matches" when the host cut its answer
off). Archived threads follow under their own heading, and a cut-off answer
ends with More matches, which opens the full search with the text. While the
host answers the line says "Searching messages…". A failed search says
"Message search is unavailable." rather than showing nothing as if nothing
matched.

The open thread keeps the open row's fill and the row the keyboard is on gets
an inset edge, so the two never read as one; the keyboard row is held by its
thread, so a late answer that reorders the rows does not move it. Arrows, Home
and End move without opening. Enter opens the keyboard row, or the first
result, or, when nothing matched, hands the text to the full search. The first
Escape clears the field and the second leaves it. A result opens its thread at
the matched turn with the thread's Find open on the matched words
([Find in a thread](#find-in-a-thread-and-a-new-thread-from-a-selection)), and
the field keeps its text, so the next result is one press away. Rationale: the
filter it replaces only narrowed titles, so a thread found by what it said
took the full search's dialog, which covered the thread it was about to open.

The setting that once chose between an icon and a field
(`sidebarSearchPresentation`) stays in the stored settings and is no longer
read, and Navigator cannot offer to change it, because removing it would
change what a stored settings event decodes to; its Settings row is gone.

**The full search.** A dialog, opened by the window's Search button while the
sidebar is hidden (its tooltip names `thread-search`), by Enter or More
matches in the sidebar's search, and from the command palette. It searches
every mode at once by default, with an All, Chat, Work, and Code filter under
its field, through the same host search, which matches thread titles,
messages, and tool output, attachment names, and Canvas text among the threads
each mode's sidebar and Archived group list.
Every word must appear, and a quoted phrase must appear as written. Titles the
current mode listed match at once; the host's hits follow, each naming its
mode when the filter is All, `Tool output` when a tool's text matched, and
`Canvas` when a Canvas the thread made matched; a Canvas hit opens the Canvas
itself, in its thread's mode and Project. A
message or tool hit names the turn that holds it and opens the thread
scrolled to that turn in every mode: Chat reads the page that ends with the
turn, and Work and Code read earlier pages, one at a time, until it arrives.
The jump happens once; a turn the thread no longer holds (an edit or rewind
removed it) leaves the thread at its newest turns
([Host reads and commands](host-reads-and-commands.md)). The list's three
arrangements, Status (the default), the Project tree, and the Activity feed,
are the first group of the list's filter menu on the row the Project view
picker uses ("Show threads as", a radio group; the button's count is for filters
only), not a three-button switch and not an icon in the header. A list with no
Project views to filter keeps the choice behind one glyph on that row
(maintainer request, 2026-11-16). The phone's Work and Code tabs offer the
same three as a segmented control above their thread list
([Mobile maturity](mobile-maturity.md#exists-today)). That row stands in the same place in
all three, with the Project tree's own Projects heading under it, so choosing
an arrangement moves nothing but the list. Status headings, when the person
turns them on, carry their count in meta ink after the label ("Needs you 2"),
the same face as the feed's folded Earlier count. A row whose pull request's checks pass adds a 12px check in the
success ink after the PR number.

### Icon rail and window controls

**Window controls.** Hide sidebar (Show sidebar while it is hidden), Back
and Forward are one
group named "Window controls" at the window's top-left corner. The
window places them, not the sidebar, the rail or the sheet, so they stand at one
place whatever those are doing and under every Icon rail choice: after the window
buttons on a Mac window, and at the window's inset where there are none (macOS full
screen, Windows, Linux, a browser). While the sidebar is hidden, the mode
switch, Search and New thread follow Forward in that order, because the
list whose head offers them is away; nothing before them moves. The switch
stands 8px after Forward and keeps its own width. Search there opens the thread search overlay, and New thread starts one
in the current mode. While Zen needs recovery, **Recover Zen** is the group's last
item in both sidebar states, announced as "Zen needs recovery.", and nothing
else in the window repeats it. The group comes before the
rail and the list in the document, so Tab moves through the window in reading
order. Positions, sizes and the reason they are one group are in
[DESIGN.md: Window frame](../../DESIGN.md#window-frame).

**Where the page gives them room.** With the sidebar open they stand on the
ground, over the rail and the list. Hidden, the page starts under their row and
is one surface with it and the rail, so nothing on the page keeps room for them
(maintainer requests, 2026-12-10; until then the sheet stepped aside for them
with a notch on a Mac window, and that morning it was a card a row down).

**Icon rail foot.** The rail's destinations scroll, with the same short fade at
their edges and no scrollbar, above a foot that stays on screen: Navigator over
a divider, then plan usage, then the account face, and nothing more (no Settings
gear or Help of its own; Settings leads the account menu). One column that scrolled as a whole put Settings out of reach in a short
window and cut the last destination through its icon at the window's edge.

**Icon rail.** By default (Settings › Sidebar › Icon rail: Always) an icon
rail stands in its own column in front of the open sidebar, and stays when the
sidebar is hidden. It is one rail in both states: as wide (48px,
[DESIGN.md: Window frame](../../DESIGN.md#window-frame)), starting under the window
row, with the same places in the same order at the same heights, so a place never
moves when the sidebar is hidden or shown. It stands on the window's own ground,
with the list; one 1px hairline parts it from the list, or from the page while
the list is hidden, from the top of the rail's first face to the foot of its
last, reaching neither the window's top edge nor its bottom edge (maintainer
decisions, 2026-12-09 and 2026-12-10; from 2026-12-07 it ran the window's whole
height). The page begins at the sidebar's right edge, or at the rail's while the
sidebar is hidden, where it is one surface with the rail
([Window frame](../../DESIGN.md#window-frame)).
From the top the rail holds:

1. Home, then the places.
2. Under a divider, Projects and More.
3. Under a divider, a tile for each Project the person pinned, in both states.
4. Only while the sidebar is hidden: the first Projects of the automatic list,
   up to six tiles with the pinned ones.
5. The foot: Navigator over a divider, then plan usage and the account face.

While the sidebar is hidden, resting the mouse on Home shows the list floating
beside the rail, so the person can switch threads without showing the sidebar
([DESIGN.md: The list beside a hidden sidebar's rail](../../DESIGN.md#window-frame)).

The pinned Projects come before the automatic ones because they stand in both
states. The rail holds no mode switch, under every Icon rail choice and with
either Mode switcher style
([DESIGN.md: Window frame](../../DESIGN.md#window-frame)). New thread and Search
are in the sidebar's head, and among the window's controls while the sidebar is
hidden; the mode switch lives in the expanded sidebar header and command palette
only. A place the person has hidden is hidden on the rail in both
states, Projects among them. Home, the account face, the mode switch (while two
modes are on) and the Inbox are never hidden: the Inbox's count is the one sign
on the rail that an agent waits on the person, in every mode (maintainer
decision, 2026-12-09).

Navigator, the first bot, stands at the rail's foot
in both states, over a divider above plan usage and the account face, in every
window that has a Navigator (maintainer decision, 2026-12-07): its
icon opens and closes Navigator, shows as pressed while Navigator is open (it
is not a place, so the current place stays marked), and focus goes back to
where the person was when Navigator closes. Its face is round, as the person's
own at the rail's foot is, and says what Navigator is doing in the words of
[Bots](bots.md), one at a time in this order: the count of asks waiting on the
person as its badge ("Navigator, 2 waiting for you"), a breathing dot while
a reply is on its way ("Navigator, replying"), the danger dot after a reply
failed ("Navigator, reply failed"), and the accent dot for a reply that ended
while Navigator was closed ("Navigator, new reply"), until Navigator opens. An
ask's card is inside Navigator's conversation, and its turn holds until it is
answered, so with Navigator closed nothing else would say it is waiting
(maintainer request, 2026-12-01). The face shows only what this window saw: a
reply is new only when the window saw it end.
The places are Home, the Inbox as an icon with its neutral count, the Board
(three look-alike count icons for Running, To review and Done today made the
rail the busiest column in the window, maintainer request, 2026-11-17), and the
destination
rows the person keeps shown (Settings › Sidebar › Sidebar destinations decides
which and in what order, for the rail as for the sidebar; the Inbox can move
but not be hidden, and a stored choice to hide it from before is ignored and
dropped on the next save). More holds the menu-only
destinations and Customize sidebar. A Project tile shows its icon, or its initial
outlined at icon size in the icons' muted ink, on the rail's own 36px squircle face; a
context menu on a pinned one unpins it. The Activity feed is not a rail place: it is one of the list's three
arrangements, chosen on the list itself, and its rail button changed how the
list was drawn while looking like a page (and opened a hidden sidebar to do it;
maintainer request, 2026-11-25). The sidebar keeps its two-row head (the search
field and New thread, then the Project scope, the view-and-filter control and
the mode switch,
[DESIGN.md: Window frame](../../DESIGN.md#window-frame)) and the threads; its
profile row is not drawn beside the rail, whose account face is the same
control, so nothing is offered twice. Rail icons are the family's 20px drawings shown 1:1 on a 36px rounded-square face (`--oct-radius-sm`; a Project's own icon at 16px, its initial in a 20px outline),
Regular at rest and Filled when selected, larger than the 16px of a row's icon,
which has a label beside it. The button is its face, and faces sit 8px apart,
44px from one destination to the next (maintainer redesign, 2026-12-11). A
selected place keeps its glyph and takes the borderless
face fill and strong ink; an unread/waiting count shows as a 6px accent dot tucked inside the face's
upper trailing corner (`top: 6px; right: 6px`, with a 2px ring of the ground), while the exact count stays in the accessible name and hover tooltip beside the rail. Destinations
have their own marks: Inbox a tray, Board a kanban, Issues and Linear the
ticket, Pull requests the pull-request mark, Projects stacked folders, Agents a
bot, Automations a calendar clock, Artifacts layers, Image generator images,
and Plugins a puzzle piece.
To-dos is a checked box, so it does not read as the ticked circle a finished
state draws ([To-dos](todos.md#the-to-dos-destination)).

**Sidebar head width.** The head keeps its rows at every sidebar width. The
mode switch keeps its own width at the start of its row. The search field takes
its row up to New thread. In the last the Project scope takes the room the view
control leaves, its name truncating inside its chip. The head keeps its height however
long the thread list is, so the list always starts under it. The mode tray never
shrinks: it keeps its width in the head, and among the window's controls while
the sidebar is hidden.

**Account face.** The last thing in either rail is one round face: the person's
picture, else the initials of the name they gave on the avatar colour they chose
in Settings › Profile, else a person glyph (16px), in a 24px avatar on the
36px face. Its accessible name is
"Account menu" and the person's name.
It opens the account menu beside the rail, headed by their name, with Settings
first; the rail has no Settings gear of its own, because the face and a gear
side by side offered Settings twice. While its menu is open the face stays
held, as More does, and its focus ring is the circle it is.

**Plan usage.** How plan usage shows at the rail's foot is the person's choice
in Settings › Sidebar › Plan usage (maintainer request, 2026-12-09): a ring
round the account face (the default), a Usage button above the face, or
neither. Some people want the standing in view; others want it one look away.
The account menu's Usage row and Plan usage group stay in all three, and the
profile row under an open sidebar is the same in all three.

The ring stands round the account face, in the face's own 36px
(maintainer decision, 2026-12-07): the rail's foot draws one round control, not
a ring per account beside it, which with Navigator made five round things that
read as a row of states. The ring shows the account and window that stop work
first, across every account: a window at its limit before any with room, else
the one with the least left. The arc is what is left of it, in the provider's
hue, so the ring says whose plan it is; a provider with no hue, and every
provider under Mono, draws it in the meta ink, or the strong ink close to its
limit; a spent window is an empty ring in the
warning ink, whatever the provider left unused. With no account reporting a
window there is no ring and the face stands alone, because an empty ring would
claim a limit nobody reported. The standing is the face's description in words
("Plan usage, Claude Max, 5h 60% left, Week 80% left"), never the ring's ink
alone. Pointing at the face or focusing it opens the card for the account the
ring shows: every window, its share left ("limit reached" for a spent one), its
reset, and the reading's age when it is hours old; the card scrolls inside the
room beside the rail. Pressing the face opens the account menu, whose Plan usage
group lists every account with a reading, beside the rail and under a sidebar
alike: the provider's mark, the account's name and its tightest window's
standing, each opening Settings › Usage. From 2026-11-25 to 2026-12-07 the rail
drew a ring per account, up to three; before that the avatar carried one ring
that did not say whose window it showed, which the card now does.
The Usage button is a rail button like the others, with the bar-chart glyph,
named "Usage", and stands whether or not an account reports a reading. Pressing
it opens Settings › Usage. Pointing at it or focusing it opens a card with every
account that reports a reading, in the person's order, each as the ring's card
draws it; with no reading it shows only its name, as any rail button does. In
this choice the face has no ring and no card, only its name.

The reading is the host's last observation, the one the start screen's composer
line reads, never a fresh provider call, and it survives a restart.

**Back and forward.** Back and Forward stand beside the sidebar control, among the
window's controls, in every window and in both sidebar states. They step
through the pages (Inbox, Board, Pull requests, Projects, the other sidebar
places, Review, and the archive) and the tabs (threads, drafts, canvases) this
window opened. A step in another mode switches to that exact mode (Chat and
Work keep separate layouts though they share one visible mode) and opens the
page or tab once that mode is on screen, without the home landing a person's
own mode switch makes. The history belongs to the window and is never stored; it holds
the last 50 steps, a new place drops the steps ahead of the current one, and
a step whose tab was closed since is skipped. Each button stays in place,
disabled, at its end of the history.

**Hiding the sidebar.** Hide sidebar, or Mod+\ (rebindable, "Show or hide
the sidebar", answered in text fields too and leaving focus where it was),
hides the list. When the control that has the focus leaves with the layout (Search
and New thread among the window's controls as the list returns, a row or a button of
the list as it goes), the focus goes to the window's sidebar control instead of
being dropped. What is left is the Icon rail choice:

- **Always**: the rail beside the open sidebar, and the rail alone while it is
  hidden, with the automatic Projects added after More (above).
- **When hidden**: no rail while the sidebar is open, so the list stands alone from
  the window's left edge with Home in its head, its own destination rows and
  profile row. Hidden, it is the same rail as Always.
- **Never**: the open sidebar is the one When hidden draws. Hidden, nothing stands
  before the sheet, which then keeps its 4px from the window's left edge too.

The window's controls are the same in both sidebar states under each choice, so
Show sidebar, Back, Forward, the mode switch, Search and New thread are
always at hand while the sidebar is hidden, with one exception: in a window
840px wide or narrower, with the sidebar hidden and the side panel open, the
row is too crowded for all of them, and Back and Forward give way first (they
have no shortcut or menu item; they come back as the panel closes, and at that
width the open panel is a modal sheet over an inert window, so nothing in the
row is reached while it is open). Show sidebar, Search, New thread and the
panel toggles stay (maintainer decision, 2026-12-09). No rail
appears below the narrow-window breakpoint (960px): there the width belongs to
the page, and below the drawer breakpoint a hidden sidebar is a closed
drawer.

### Right dock and bottom panel

**Maximize.** The panel's bar ends with **Maximize panel**, before the two panel
toggles, while a tool is open and the window is wide (maintainer decision,
2026-12-10). Maximized, the side panel spans the thread's column too and covers
the thread, the bottom panel and Environment's card; the sidebar stays. The
thread keeps its width underneath, so nothing reflows when the panel is restored,
and what is covered is hidden and inert, so the keyboard cannot reach it. The
button then reads **Restore panel** (pressed) and restores it. Maximize is
never stored and belongs to the thread it was asked on: **Hide side panel**,
choosing another thread or a reader, closing the last tool, and the window
becoming narrow each end it, as does **Show bottom panel**: a covered bottom
panel's button offers to show it, restores the side panel and leaves the bottom
panel in view. The next time the panel shows it stands beside
the thread. The panel's resize handle is not drawn while it is maximized. The
narrow window's sheet already fills the window and has no Maximize button. There
is no shortcut for it.

The right dock is the **side panel**: one tab bar over the tool in front, or
over two tools side by side when the person splits it
([Side panel tabs](#side-panel-tabs)). Environment is not part of it: it is a
card that floats over the focused thread's top-right corner and takes no width
from the dock. With only Environment open the dock draws no column or handle
and reserves nothing, and with tools open it is exactly the panel. The thread's
column keeps clear of the card: the pane's panel takes just enough room at its
end that the centred column ends 12px before the card. The thread's text never
goes under 360px for it: the rule reads the pane's own width, so in a pane too
narrow to keep a 360px column beside the card (under about 710px, a split's
narrow pane) the panel takes none and the card lies over the column, as it does
in a narrow window. Pinned, the card takes its column only in a pane that keeps
the thread's text 360px beside it (709px: the text, its 40px gutter, the card
and the column's line); in a narrower pane it floats by the rule above, with
the pin kept, and docks again when the pane widens. Environment gives way; the
thread's text does not (maintainer request, 2026-12-09: panes from about 615px
to 710px wide squeezed the text under 360px).

The card (`ENVIRONMENT_CARD_WIDTH`) is 308px wide, its right edge 10px inside the
thread pane's right edge and its top 8px under the pane's header. It is as tall as its
content, down to 12px above the pane's foot, and its body scrolls as one past that. The focused thread's pane owns the place it stands in and the dock
portals the card there, so it overlays the thread it describes and never a tool
column beside it; with no thread pane in focus the shell keeps a place at the
stage's top-right corner. It stands above pane content and
below menus, popovers, tooltips and dialogs. It draws the composer's level, the in-page card's look
([DESIGN.md: Depth](../../DESIGN.md#depth)): the card fill, the 16px corner and one
hairline inside its edge, with no shadow and no frost; reduced transparency and
increased contrast give it the dense fill, and increased contrast the strong edge.
It has no title row: **Pin Environment to thread** and **Close Environment** end
the first section's caption row, each a 28px control with a 16px glyph, and the
card's landmark is the region named Environment. The card stays open, pinned, until
it is closed: by Close, by its button in the thread's header, or by Escape while
focus is inside it (unless a menu inside handled the key first). Opening it moves no
focus; closing it by Close or Escape hands focus to Environment's button
when that is on screen. In a split each thread pane's header has its own
Environment button; pressed in a pane that is not the focused one, it focuses
that pane and opens the card over its thread. A press in the thread does not dismiss it, it traps no
focus, and no listener stands on the document. It is hidden in the narrow
layout (`isNarrow`: windows 960px wide or less, where the dock becomes a sheet).

Its content is a flat list that takes its own height (the card's body scrolls as
one). The first section, captioned "Where", does not fold; it carries the thread's place as rows:
the computer it runs on (and, where a thread can move, the row that moves it),
the Project (folder icon, its name, then its folder
path in muted ink, home shortened to `~`, the path cut before the name), the
branch with its checkout kind (Worktree, Main checkout or Shared folder), then
the checkout's state. The computer was a section of its own, a label over one
row and a hairline, 68px for one fact. An unavailable checkout is one muted warning row whose
short text has the full reason as tooltip and description. "Changes" follows,
with Commit or push and Create pull request as plain action rows only where they could do something (see "What the card shows at rest"). A section is a
muted 12px sentence-case label over rows; a row is a 16px muted icon, a 13px
label in body ink and an optional right-aligned detail in muted ink as plain
text (no chip, no border), 28px tall (the menu row's height; 32px until
2026-12-10), filled across its width by the pointer only, with no ring on
click. A row that opens a menu (Branch, Delivers, and Open in's chevron) ends in a
12px chevron in the meta ink on the content edge; a row that opens a tool draws
none, as the fill and the pointer say it opens (maintainer decision,
2026-12-10). The label ellipsises first; the detail keeps its whole value. A
hairline sets sections apart and rows have none.

A native Browser page gives way to the card: while the card overlaps the page's
rectangle the page ends 8px before the card's left edge, and if the card covers the
page's whole width it starts below the card. The rest of the column shows its own
fill, and the card is not a renderer overlay, so the page stays in the window.

Environment is never a tab beside the tools. The panel keeps it apart from
them in every wide state (`environmentApart`): it takes no place in the bar, is
never a side of a split, and no tool replaces it. Its button opens and closes
the card and arranges nothing. As a tile it could be the one a press replaced,
which took it off screen while its tab stayed open. In the narrow sheet, which
has no card, it is one of the sheet's tabs.

Every tool has one of two size classes (`rightUtilityDockModel.ts`). **Fixed**
tools are the panel tools (Vitals, Plan, Tasks, Agents,
Delivery, Side Chat, Artifacts, Pull requests, Tests and Debug) at 360px
(`COMPACT_DOCK_WIDTH`): they never change width whatever opens or closes beside
them and have no resize handle. **Flexible** tools (Browser, Terminal, Review,
Canvas, Document, Files, iOS Simulator, Android Emulator and Desktop;
`FLEXIBLE_DOCK_SURFACES`) open at 640px, resize between 480px
(`FLEXIBLE_DOCK_MIN_WIDTH`) and the dock's ceiling, and carry the handle on
their column's edge. When a flexible and a fixed tool share the tool column, the
column follows the flexible rules; when only fixed tools are open it is fixed at
360px with no handle. Opening or closing any tool never moves the Environment
card, which stays at the stage's top-right corner.

**How the width is shared.** One rule, in this order. The thread keeps its
minimum whatever is open: 560px from 1100px up, 360px below
(`--octant-wide-primary-min`, `WIDE_PRIMARY_MIN`); there is no smaller minimum
beside a split. Environment asks for none of it, since it floats. The tool
columns take what is left, up to the one width they ask for (640px, the width a person dragged to,
or 360px for fixed tools) and, unsplit, half the workspace; however
many tools are open, that width does not change. A tool opens as a tab in front,
so the panel shows one tool at that width. A split is the person's own
arrangement (**Open to the side** on a tab's menu); where the panel can be
960px (`TILED_DOCK_WIDTH`, two sides at the flexible minimum) beside the
thread's minimum it takes 960px (or a wider dragged width) while split, and
elsewhere the two sides share what there is (see
[Tool lifecycles](#tool-lifecycles)).
When the window cannot hold even the dock's own minimum (one
280px tool column) beside the thread's 560px, the thread gives first, never
under 360px, and only then the sidebar, down to its 220px minimum. Navigator's panel
is part of what the window holds: it was left out of that sum, and at 1280px with
the sidebar and Navigator open the dock ran 46px under the sheet's edge
(2026-12-03). Measured before, when Environment was a column
(1600px window, 2026-11-15): a second tool took the thread from 560px to 440px
and moved Environment 120px, and the two tools then stacked anyway; at 1280px
the sidebar was drawn 88px wide. With the sidebar giving first (1400px window,
2026-11-16), opening Environment beside a tool moved the thread, its title and
the tools at the end of its header 60px. As a card it moves none of them.

**A window too narrow for both.** The card takes no room, so no window is too
narrow for Environment beside a tool, and its button is never disabled for want
of room. The dock's tool columns keep the rules above, so nothing runs past the
window's edge and no pane control meets the window's trailing controls (Close
stands 24px before the first of them, measured 2026-12-03).

**The thread box.** The thread has a narrowest width for a
window (`threadBoxMinimum`, `--octant-thread-box-min`): its own minimum, or what a
tool region at its asked width (640px) leaves where that is more, up to the
thread's minimum. The tool region takes only the room past that line, in one
column or two, and the resize handle stops there (`dockWidthCeiling`). The
Environment card floats over the stage and adds nothing to the line. The panes
of a split keep 440px each beside the side panel (`splitPrimaryMinimum`), so
each header still holds its title and its own controls; the side panel gives
first, down to its 280px. Measured (1800px window, two threads, Files open,
2026-11-16): without that floor the panes stood 409px each.

The tool columns' handle stands on the dock's own edge. Opening a flexible tool
widens a narrower tool column to 640px once (the person can drag it back; the
next such opening widens it again). A terminal in the dock is an inset,
rounded plate rather than an edge-to-edge slab; under Glass the plate and
its cells are the page colour with 12% of the ink, a grey that sits with the
frosted panels instead of a black slab. A fresh window
starts with it
closed; choosing a tool or restoring an explicit prior choice opens it. Every
header on the sheet is `--oct-pane-header-h` on every host and the status
bar is `--oct-statusbar-h`.

The right dock follows the active pane and never leaks another pane's content.
The dock and the bottom panel both step aside while a reader route (Board,
Inbox, pull requests, issues, Archive) holds the pane: a reader is a page about
many threads and shows none of them, so one thread's tools do not keep a
quarter of the viewport there. Both keep their tabs and their height and return
with the thread, and their toggle leaves the reader rather than closing a
region that was only stepped aside.
On wide windows it may use at most half of the workspace beside the sidebar
(`dockWidthCeiling`, never under the sidebar minimum or over its maximum; the
Environment card is not part of that half),
which keeps the thread readable beside any tool, and the resize handle stops there
too; split in two side by side it may take all the thread's own
minimum leaves (560px from 1100px up and 360px below, the same minimum one column keeps); the bottom panel may use at most 38 percent of the
viewport height while preserving 320px for the primary workspace, and it hosts
exactly Review, Terminal, Browser, Files and Side chat. The dock can host
Review, Pull requests (open rows for a Code thread's Project), Files, Document
(only once a turn has written one), Browser, Terminal, Canvas, Plan (only for a
real plan artifact), Delivery (only for a configured target), Agents (when
children exist or explicitly invoked), Tasks (opened by the person; see
[Thread view: Plans and task lists](thread-view.md#plans-and-task-lists)),
Artifacts (a Work or Code thread in a Project on this host), Simulator, and
Side chat. The Artifacts tool lists the thread's Project's artifacts, scoped by
the host as the Artifacts page is, and opens a Canvas by `canvasId` in the
dock; Chat has no Project to list, and a server Project's thread is not offered
it (maintainer request, 2026-11-13). A Markdown or
text file a Code turn creates or rewrites, and a Canvas a Work or Code turn
authors, open in the dock beside the transcript once, the first time they appear: the
offer never moves focus from the composer, a rewrite never reopens a tab, and a
tab the person closed stays closed. Document
reads the file through the same host-authorized open the editor uses and
renders Markdown with the preview's own viewer. With no open tab, the dock
opens on a stack of cards, one fact group each and each omitted when the window
has nothing true to put in it. A card is the overview's own recipe: the surface
fill, a hairline, a medium-weight title, and rows at the 28px step, with a
figure or word in meta ink at the title's right. **Environment** names where
the thread runs (the host, the Project, the branch with Worktree when it runs
in one) and the mode at its right, and, in the desktop app's own window for a
thread on this computer, a **Remote access** switch read once from the host's
listener status: on turns the listener off through the same host action
Settings uses, and off opens Settings › Remote access, where the address and
certificate enabling needs are chosen and confirmed; **Local servers** lists the servers this
thread's checkout is serving, each a dot (the success ink when it answers) and
its name with the port, from one observation when the overview opens, never a
poll; both titles open the Environment tool. **Context** shows the share used
at its right beside a short neutral bar, with used of total under it, from the
composer meter's own source. **Changes** (Code only) shows the board's observed
`+`/`-` totals over the file count, never a stale observation, as the row that
opens Review, and the thread's pull request with its checks in words.
**Outputs** lists the documents and Canvases the window knows the thread has
(those it had when opened and those its turns wrote since, never a deleted
file), newest first and at most five, each a row that opens it in Document or
Canvas, with the count at the title's right. **Agents** lists the
runs the thread's agent handed work to, from the same read and cadence as the
Environment tab's Agents row: each running one a spinner, task, and how long
it has run, with the running count at the title's right, and the finished ones
folded under one "N finished" row; each row shows its run time at the trailing
edge in a fixed-width slot, by the same rule as the transcript's subagent rows
([Thread view: Subagents in a thread](thread-view.md#subagents-in-a-thread)); a
row opens that run in Agents.
**Running now** lists the other threads the window knows are working (any
mode, at most five, newest first, never the thread on screen), each a spinner,
title, Project, and age, and opens that thread. Model and access are not
repeated here: they are on the composer. Tools open from the side panel's +, whose menu opens in a
portal anchored to it, aligned to its end edge and kept inside the
window by collision handling; it takes focus on its first item, closes on a pick,
on Escape or on an outside press, and returns focus to the +. The bottom
panel uses the compact tool-tab and Add tool model for Review, Terminal, Browser,
Files, and Side chat where supported. Opening a tool in the dock leaves the
bottom panel open: a Terminal below and a simulator and a page beside it are the
point of having both regions. Only a tool the panel is already showing moves out
of it, because one instance appears in one region at a time; Terminal
immediately attaches or starts and preserves one server session when moved.

Browser and Terminal are repeatable right-dock workspaces: choosing Terminal
from the side panel's + creates a new tab identity, an isolated Terminal
session, and a stable numbered label when siblings are open; choosing Browser
adds a page to the Browser, with an isolated Browser context, and opens the
Browser when none is open. The first Browser page opened in a
thread is the thread's shared page, the one the agent's Browser tool uses. A
Browser page opened while that page is live opens a context of its own and
says so to the host: an ordinary Open answers with the shared page, so a second
tab that asked the ordinary way showed the first tab's page and was refused the
site it had been given (found 2026-11-16). A page of its own is the person's
alone, and its start screen says so. Such a page offers no Take over or Hand
back: those hold the thread's shared page, so asked from it they would hold
that page and show it there. Every Browser tab opened from the + is
opened the same way, the first one too, so the tab does not choose: it asks the
host for the shared page if the thread has none and a page of its own if it
has, and the host decides as it registers the page. Two tabs that open at the
same moment, or a tab and the agent, therefore never end up on one page. A tab
asks once which of the two it holds. A tab names the page it opened to the dock
as soon as the host has opened it, before the page loads, and keeps that page
from then on. The host announces the page like an agent's session, and the
dock opens the thread's shared Browser tab for a page no tab holds; a tab that
named its page only once the page had loaded left the announcement unheld, so a
second tab opened on that page and both followed it (reported 2026-12-03).
The host lists a page while it is still opening, and a cold headless start
outlasts the read that announces it, so the dock also waits for the pages this
window's Browser tabs are opening before it opens a tab for an announcement,
and opens none for a page one of them opened.
Files, Document, Review, Agents, Canvas,
Plan, Delivery, Simulator, and Side chat are singleton destinations. One instance
still appears in only one region at a time.

The tool columns have one width whatever they show, so a click inside them moves
nothing: the launcher and every tool use the width the person last dragged them
to. They never take more than half the workspace, and their handle stops at the
same half. Any open flexible tool holds 640px (and a column of only fixed tools 360px) while that tab stays
open, including one restored after a restart, and does not save it. A split never changes that
width unless the window has room for two sides (see "How the width is shared"). A width the
person drags to stands until the next tool opens. A pane appears at its final
size: no width animates from narrow to wide.

Without a saved show or hide choice, a wide window starts with the right dock open and a narrow window starts with it closed. The bottom panel starts closed. An explicit dock show or hide is restored per window; merely mounting the default records no choice, so an initial narrow frame does not become a saved close. The active-pane eligibility rules below still determine whether dock chrome is shown.

A welcome, Project, or other pane with neither a bound thread nor a valid
launchable tool keeps the dock closed and draws no panel toggles. So does a new task's
pane before its thread exists, in every mode, with a Project chosen as well: no
dock, no bottom panel and no controls for them, and nothing opens them, so the window's
saved choice is neither shown nor changed there; once the task has a thread the
window's own choice applies again (maintainer request, 2026-11-18; before, a Code
task's dock stayed available there, with the Project's quick tools). Restored presentation for another subject never makes unavailable
chrome visible.

The right Tools launcher starts directly beneath the sheet's top row, without an extra top spacer.

### Side panel tabs

**One bar of tabs.** The side panel is one tab bar over the tool on screen. A
maintainer testing an app in the simulator beside the page it served had to
choose between them; tiles in columns and rows answered that at the price of a
bar for every tile, so the panel keeps one bar for everything open and splits
in two only when the person asks (maintainer decision, 2026-12-05). Every open
tool is a tab of its own, but the Browser, which is one tab named "Browser"
whatever its pages (see **The Browser's pages** below): each Terminal session a
tab ("Terminal", then "Terminal 1", "Terminal 2" while there are several), each pull
request opened beside the thread a tab of its own named `#N` (with the pull request
glyph and the pull request's title as tooltip, leaving **Review** for local diff review;
maintainer decision, 2026-12-06), and
every other tool one tab named for the tool. A pull request opened as a content tab
(`Open as a tab`) opens a standalone `code-pr` tab in the workspace, with or without a
Code thread in view. A tab is the pane tab's recipe
([Content tabs](#content-tabs)): 28px with the control corner, the tool's icon,
its name truncating with an ellipsis, at a shared width of up to 196px that
shrinks together to 112px before the bar scrolls, a faint wash at rest, the
brightest wash with a hairline edge in front, and a close that shows on the tab
in front, on hover and on focus (maintainer decision, 2026-12-10; the tabs were
24px at the small text size and unlike the pane's own).
The bar is the panel's top row, on the thread header's line and as tall, with
no fill and no rule of its own, and it runs to the sheet's edge, where nothing
stands any more. On a Mac its empty run moves the window, as the header's
does, while the tabs, their closes and the + take a press. The tabs are a
tablist named "Side panel" with one Tab stop: the arrows, Home and End move
between tabs and bring one to the front, and a tab that does not fit scrolls
into view as it is chosen. With no tool open the bar holds the + at the start
and the panel toggles at its end, over the centred **Open a tool** launcher
listing every available tool for the thread (maintainer decision, 2026-12-06).

**The +.** At the bar's end a **+** named "Open a tool" opens a menu of every
tool the thread can use, grouped as the overview groups them, then the pull
requests the thread is about under "Relevant to this thread". A tool the thread
cannot use now is listed disabled with its reason (on a new Code task,
"Available once the task starts"), and one already open is described as open.
While the menu is open a single letter chooses one of the tools reached for
most: **B** Browser, **T** Terminal, **F** Files, **R** Review, **P** Pull
requests and **S** Side Chat. The item shows its letter at its end; the other
tools have none, since a letter for every tool would collide. Choosing Terminal
opens a tab of its own, even while the bottom panel holds one, which then steps
aside with its tabs kept; choosing Browser adds a page to the Browser (opening
it with one page when none is open), in front. Where neither panel holds that
tool's own tab (the bottom panel holds it, shown or stepped aside, until its
Hide), the new tab is the tool's own: the thread's Terminal, the shell that
moves to the bottom panel and back, or the thread's Browser page, where an
agent's Browser session lands, in front of the page row. Otherwise it is a new
page or a new shell of its own. Choosing any other
tool opens its tab, or brings it to the front where it is open. A new tab opens
in front, at the bar's end.

**A tab's menu.** A tab's context menu (right click, the menu key or Shift+F10)
offers, where each applies: **Open to the side**, **Show alone** (a tab on
screen in a split), **Move to bottom panel**, **Move tab left**, **Move tab
right**, and **Close <tab>**; the Browser's tab never offers **Move to bottom
panel**, and its **Close Browser** closes every page at once, with no question,
each page's context ending as a page's close always did. A middle press or Delete
on a tab closes it as its close does, and closing the tab that held the keyboard hands it to the tab now
in front, else to the +. A tab dragged along the bar marks the place it would
take with one line between two tabs and takes it on the drop. Closing a tab
closes that tool as closing a tool always did: a page or a shell the + added
ends with its tab, and the thread's Browser page ends the thread's session. The
View menu's **Show or hide the terminal** and its chord close the thread's
Terminal when it is the only one open; where an added Terminal, or a Work
window's Terminal, is open they hide the side panel instead, so no shell ends
on a toggle. The thread's Terminal is the thread's shell, which keeps running when its tab
closes, as when it moves below, so the + or the bottom panel brings it back with
its output. An added shell is stopped once its start has been answered, so a
close right after the + still reaches it, and the stop names the thread's
checkout now, the only one the host reaches a stop on; a tab that followed a
new shell after the thread moved to another checkout ends that one too. Where
the host refuses a stop a later close can get past (Plan refuses every shell
operation, or this computer cannot be reached), the shell runs on, so its tab
comes back with a notice that says why, and a close once the host allows it
ends the shell. Any other refusal (the shell is held under a checkout the
thread has left, or for another window, or the host could not resolve the
checkout) closes the tab anyway, since no close from this window could get past
it, with a notice that the shell could not be stopped from here and may still
be running. Only the host's answer that it no longer has the shell counts as
nothing left to stop. A shell a thread ran stays with the checkout it started
in, so after a move it runs on until the host ends it. Every dock Terminal once
showed that one shell, so a "new" Terminal was a second view of the first.

**The Browser's pages.** The Browser is one tab of the bar, with the Browser's
mark and its name, however many pages it holds; its pages stand under its address
bar as a row of tabs, drawn only with two or more pages (maintainer decision,
2026-12-10; it replaces the 2026-12-05 rule that every Browser page is a tab of
the bar). A page tab is 160px wide with the page's favicon (the globe when it
has none), its title ellipsized and a close; the row ends in a + that opens a
new page, and the arrow keys, Home and End move between pages, with Delete,
Backspace, Mod+W and a middle press closing one. Choosing the Browser's tab
shows the page that was in front when it last was, and a new page opens after
the last page, in front. The same row stands in the narrow sheet. The bottom
panel holds one page and has no row. The panel never shows two pages side by
side (a stored split of two pages shows the front page alone); reordering pages
within the row is not built.

**The split.** **Open to the side** shows that tab beside the tab in front, one
on each side, and the panel splits in two; each side is a pane of its own, and
the bar marks the tab of each as shown. Choosing another tab while split shows
it in place of the tab in front, on that side. Closing a tab on one side fills
that side with its neighbour, and with no other tab left the remaining side
shows alone. **Show alone** ends the split and keeps every tab open. Environment
is never a side. With one tab open, or where the window cannot hold two sides
(see [Tool lifecycles](#tool-lifecycles)), no tab offers a place to the side. A
tool never remounts when the panel splits, when its side changes, or when it is
shown alone again.

**To the bottom panel and back.** A tool the bottom panel holds (Review,
Terminal, Files, Side chat) moves there from its tab's menu with **Move to bottom
panel**, on the tool's own first tab only, since the bottom panel holds one of
each tool. The Browser does not: closing its tab beside the thread ends the
thread's session, and a move must not end what it moves. A bottom-panel tab's
menu offers **Move to side panel**, which opens that tool as a tab in front of
the side panel. One instance appears in one region at a time, and a Terminal
keeps its one server session when moved.

**The narrow sheet.** At 960px and below the side panel is a modal sheet over
an inert window with the same tab bar, Environment one of its tabs, one tool
shown at a time, no split and no dragging, and a **Close side panel** button
after the +, which closes the sheet. A stored split stays for a wider window.

### Environment tool

Environment is opened from its button at the end of the thread's header and nowhere else, and
floats as a card over the stage's top-right corner (`308px` wide) rather than standing as a dock
column (see [Right dock and bottom panel](#right-dock-and-bottom-panel)). Inside the card,
content reads top to bottom as **five plain groups in work order**, separated by quiet `1px`
hairlines with no inner card boxes, no card outlines, and no outer folding sections (maintainer
decision, 2026-12-06). A group with nothing to show is omitted with its heading.

The card has no title row. Its name, "Environment", is its accessible name, and
its Pin and Close stand at the end of the first group's caption row, 28px ghost
icon buttons with 16px glyphs, each named and reached by Tab; over content with
no caption row they keep a row of their own at the card's top. The card wears
the in-page card's recipe (`--octant-float-glass`, one hairline outline,
`--oct-radius-lg`, no shadow and no blur; [Depth](../../DESIGN.md#depth)) wherever it
stands, and tells no kind or state apart by colour. Floating, the thread's column
gives way at its end so it ends 12px before the card; the rule reads the pane's own
width, so a pane too narrow to keep a 360px column beside the card (under about
710px) gives no room and the card lies over the column, as in a window 680px wide
or less. Pinned it keeps its own column, unchanged, in a pane of 709px or more,
and floats in a narrower one. Rows are 28px
and end on one content edge, inset from the card's trailing edge by the rows'
inset as the leading glyphs are from the other: a row with no action runs its
value to that edge, and a row with an action (a 28px ghost icon button with a
16px glyph) ends the action's glyph on it and its value a gap before. A row that
opens a tool draws no chevron and keeps no room for one: the hover fill and the
pointer say it opens; a row that opens a menu ends in a 12px chevron on the
same edge. Pin and Close end on it too.
The list keeps 8px under its last row.

1. **Where** (caption "Where"): names what the thread works in. In the desktop app a Code thread's
   **Open in** follows the computer as a row of the list, not a bordered split button: its
   label opens the checkout in the application last chosen from its chevron (else the first
   detected one in Settings' order), and a 28px chevron trigger ending on the content edge
   lists every detected enabled application; choosing one opens it and makes it the row's
   (maintainer request, 2026-12-07; as a row, 2026-12-10). With no application
   detected it is absent. The **Project row** shows the Project
   name and its home-relative folder in the mono face (with the gap after the name as its only
   separator, no "·"; maintainer request, 2026-11-29) and opens the Move to Project dialog
   whenever another active Code Project exists. The **Branch row** shows the branch glyph, the
   branch name, and what kind of checkout the branch is on ("Main checkout" for the Project's
   own checkout, else the worktree or shared-folder marker), and opens the Branch menu; it never
   reads "folder", so it is not taken for the Working folder row under Context.
   The full summary (working folder, running servers) is kept as one sentence for assistive
   technology. Missing checkout context is neutral explanatory text rather than a warning callout.
2. **Changes**: reads the checkout's working tree and upstream ahead count from the existing single
   Git status observation (`git status --porcelain=v1 -z --branch`, zero extra Git processes),
   reporting changed files (`N files`, opening Review), commits ahead (`N commits to push`, a row
   that opens Git to push them), or `Clean`; commits behind the delivery remote's branch
   (`N commits behind`, with **Pull**, counted against the ref the host's background fetch keeps
   current, and a muted line when that fetch is paused for credentials, a time-out or a missing
   remote; see [Background fetch and pull](code-worktrees.md#background-fetch-and-pull)); with
   `Commit or push` (for changes or a named branch) and `Create pull request` (for a named branch)
   sitting side by side when readable. A `…` menu (`More for changes`) at the group
   header's right edge holds `New thread in this Project`.
3. **Pull requests** (omitted when the Project is not on GitHub): lists only pull requests linked
   to this thread (stacks kept together bottom first, with the Merge shortcut on the bottom layer).
   Clicking a row opens that pull request in its own `#N` tab in the side panel, and right-clicking
   or pressing its `…` button opens the shared pull request actions menu. The group header's `…`
   menu holds **All pull requests in this Project** and **Pull request review settings**.
4. **Running** (omitted when nothing is running and no subagents exist):
   - **Local servers** (only while a server runs on this computer; other servers stay behind a
     nested disclosure; hiding them never stops or removes them).
   - **Computer use** (only while a session exists; offers Picture in Picture show/hide for its
     floating live activity card; hiding never stops the session, and approval/stop controls stay
     on its card). The Browser has no preview card because its pages are tabs in the side panel
     (see [Side panel tabs](#side-panel-tabs)).
   - **Agents** (moved here from above the composer; maintainer decision, 2026-12-06): lists
     running subagents first — one compact row per active run with provider logo (or status mark
     when no provider was reported), title on one line, and ticking run time (or state word when
     no start time is known), model in tooltip/accessible name, clicking opens the subagent in
     Agents, and **Stop** lives inside an active row's `…` menu when stoppable. Finished, stopped,
     or failed subagents fold under **Previous agents**, showing up to five rows with **Show N
     more** to reveal the rest.
5. **Context**: holds what belongs to the thread's session and delivery settings:
   - **Context window**: says how full the thread's context window is from what the host or
     provider reported, read through the same selector as the composer's ring: "N% used" with
     "used / maximum" at the right, one 4px meter (segmented by category in the categorical hues
     only when categories are reported), and one row per reported category (swatch, name, tokens,
     percent). With used tokens but no named maximum it shows the used figure alone, with no
     percent and no meter; with nothing reported it is one meta line saying so, with no meter, no
     zero and no summary. It never estimates. A **Compact session** button sits at its foot where
     the thread offers one, through the composer's own confirmation and host path (maintainer
     request, 2026-11-16).
   - **Delivers**: one row that opens its choices as a menu.
   - **Sources**: lists the current thread's journaled image attachments when present, one to a
     line under the row's name: a 20px thumbnail, then the file's name.
   - **Routines**: shows routines linked to the thread, with `+` aligned in the trailing column.
   - **Working folder**: a fixed Working folder says "Fixed for this task. Start a new task to
     change it." and keeps the longer caveat in the row's tooltip.
   - **Memory** (Chat only, shown only when memory is unavailable; maintainer request, 2026-11-17).
   - **Usage**: totals (or "No usage yet"), request count ("· N without usage" when some requests
     reported none), **Open Usage dashboard**, and a **Spend ceiling** row shown only when
     Settings › Usage › Show spend ceiling is on (off by default) or a ceiling is set on the
     thread or its Project, or has refused a turn (the Project page follows the same rule;
     maintainer request, 2026-11-17). Its popover holds the four fields (tokens, turns, hours, US
     dollars), Set, Raise and Clear, the money note and every refusal message; Escape or a press
     outside closes it without changing the ceiling.

Every row shares one quiet grammar: glyph, label, trailing meta, lifting its
ink on hover rather than painting a heavy card fill, with paths in mono wherever shown.

The rows in **Where** are themselves the actions their facts describe.
The **Branch row** opens a menu (Branch) with Switch branch…, Move to a new
worktree…, New thread on another branch…, and Worktrees. Move to a new
worktree… appears only for a thread on the checkout it shares with its
Project, greyed with the reason while a turn runs or under Plan; its dialog
(loaded when opened) takes an optional branch name, says the uncommitted
changes are copied and the Project's folder keeps them, and after the move
names the new branch and repeats that the source still has the changes
([Architecture: moving a thread into its own worktree](code-worktrees.md#rebinding-and-managing-worktrees)). Switch branch… appears only while the host
reports a readable local Git checkout — a remote root or a plain folder has
no local HEAD to move, and neither gets it — and waits, greyed with the
reason, while a turn runs: switching under a running turn would move the
ground beneath it, so the host also refuses mid-turn. New thread on another
branch… opens the ordinary new-task draft in this Project on the New
worktree choice with its Where > Start from picker already open and loading
the checkout's real refs; it is absent without a connected, readable
Project. The **Project row** opens the same Move to Project dialog the
sidebar row menu opens — never a second move surface — whenever another
active Code Project exists, even one the host would refuse: the dialog
lists every destination and greys the refused ones with the reason — a
different folder, the thread's working folder being bound to its current
Project, a remote-root or unavailable checkout, or a provider policy the
thread's provider or model fails, naming the unknown instead when the
model is not yet known. Only with no other active Code Project does the
row state the Project as a fact.

**Switching a thread's branch.** The Switch branch dialog reads the working
tree as it opens — the status entries and the state token, one observation —
and lists the checkout's existing local branches beside it (the
server-authoritative ref list, minus the current branch, remote refs, and
branches another worktree holds). That one reading is the consent: the
switch sends `switch-git-branch` with the observed state token, and the
dirty-checkout choices show the observed entries themselves. A switch is
the person's act only: no agent path exists. The host verifies the branch
is an exact local ref, that no other worktree holds it, that the checkout's
state still matches the token, and that no turn is running or starting. The
first attempt asks the host to refuse a dirty checkout; only then does the
dialog offer Commit (which opens the Git pane's own reviewed stage-and-commit
form — nothing auto-stages or auto-commits), Stash and switch (an explicit
`git stash push --include-untracked` against the same observed token, never
a pop, and a failure after the stash reports that the changes stayed in the
stash), and Cancel, which sends nothing. A checkout that moved since the
reading refuses the token as stale: the dialog re-reads and re-shows it and
sends nothing until the person chooses again, so a stash never carries
changes nobody saw. A detached HEAD can switch onto a named branch the same
way. On a completed switch the host journals the checkout's new head —
branch and OID — against the exact checkout identity, so the next
Environment read and the thread's binding both show the branch the checkout
actually holds; a managed worktree is never re-observed through its
Project's root.

**Moving a busy thread.** The Move to Project dialog offers turn timing while
a Code turn is executing or waiting for the person's input. An idle thread
with an open follow-up offers an immediate move. The two timing choices are
**Move after this turn**, the default, and **Stop and move now**. The first queues an intent scoped to
that thread and that turn — the dialog stays open with the queue visible;
Cancel move, Escape, the backdrop and every other way the dialog goes away
drop that one queued request and resolve it, never leaving a promise open or
a move to dispatch silently, and a newer queued request ends the one it
replaces the same way. A turn that settles and another starting in its place
ends the intent with a refusal rather than chasing the new turn, and the real
`move-code-thread` dispatches once, with the thread's version as it stands
then, so the host's binding, authority, and busy checks decide again. Stop
and move now interrupts only the turn this window started — it names that
turn's operation, and when the running turn's identity is not this window's
to stop, the choice refuses with the reason rather than cancelling whatever
turn happens to run; the move itself still waits for the stopped turn to
settle before it dispatches. Routines keeps its row; Follow up later and
New routine are the two items of one "+" menu (Add a routine) at its right
end.

**The thread's pull requests.** Under its other rows, a Code thread's Changes
section lists the pull requests this thread opened or is tied to, up to 50, in
flight first (open and draft), then merged, then closed, each group newest
first, under a small "Pull requests" caption. A stack's layers stay together, bottom
first, joined by a line, each with its place ("2 of 4") above its checks at the
row's end ([Stacks](#pull-requests-and-issues)); the place is not on the second
line, which gives way to the row's next step. Past ten, the rest fold behind
one quiet "Show more (n)" row that becomes "Show less", as the sidebar folds a
long thread list. Each pull request is one row of fixed height with the
state's mark in its colour (open, draft, merged, closed, or a neutral mark when
the state is not known), the title on up to two lines, then the repository, the
number and the state in the meta ink, with "Ready to merge" and a stale or
unavailable reading said in words, then the pull request's added and removed
lines as "+A −D" in the two inks of the changes row. An open pull request that
is on its way in says so instead of "Open": "Merging" while it sits in the
repository's merge queue (its glyph stays the open one, since it is still open), "Merges
when ready" while auto-merge is switched on. An open or draft pull request ends
with a small dot for its checks (passing, failing, pending), preceded by
"passed/total" in tabular digits (19/26) until every counted check has passed;
skipped, neutral and cancelled checks are not counted. The trailing cluster
holds one width on every row, so a count arriving moves nothing. The row's name
says the state, the checks, the counts and the lines in words, so colour is
never the only sign. The host sends each of these facts only when its refresh
read it: the line counts and checks come with the list read, auto-merge with it
and with the single-pull-request read, and the merge queue from one read-only
GraphQL query per refreshed repository through the same `gh`, on the same
explicit or background refresh; that query reads the 100 most recently updated
open pull requests, so one in the queue beyond them reads as open. A snapshot from before a fact was recorded, a
pull request known only from a thread, and a failed queue read send nothing for
it, and an absent fact draws nothing (never a zero, never "0/0"). A merged or
closed pull request keeps its line counts and has no checks or merging state.
Pressing a row
opens that pull request as a tab of the thread's pane, named by its number
(#917), drawn with the Pull requests page's reading view (Summary, Changes and
Timeline, the status column, Merge with its method and confirmation); its More
actions menu starts with **Unlink from this thread**, which journals the
person's unlink on the thread: the thread stops listing the pull request and
stops being one of its linked threads (for babysitting and line notes too)
until the thread touches it again, whatever the branch or an earlier
operation said, and across a repository rename. The thread keeps its newest 50
unlinks; an older one lapses. The page says when the unlink is done or why it
was refused. Only a person may unlink (maintainer decision,
2026-11-24), at a window on this computer or on a device they paired at Full; a
routine, an agent grant, a device paired at a narrower level and a device only
the hub introduced are refused (maintainer decision, 2026-11-25). A "…" menu beside the row (More for pull request
#N), shown on hover and keyboard focus and always on touch, offers Open on
GitHub and Copy link. The list is the host's cached reading: opening the card
reaches no forge, and the link is built from the repository and number, never
taken as text. The host sends at most 50 and a count of the rest, which the
list says as "N more not shown". A thread with no pull request shows no caption
and no row, and the folded Changes summary adds the count ("Clean · 1 PR").
An open or draft pull request ends with the one next step it waits on, by
what blocks it first: **Resolve ↗** while it has conflicts, which opens its
conflicts on GitHub; **Fix ↗** while its checks fail, which opens its checks on
GitHub; and **Merge** once it is ready to merge, which opens the pull request,
whose Merge asks for the method before it acts. A pull request already in the
merge queue or set to merge on its own offers no Merge, and a merged or closed
one offers no step (maintainer decision, 2026-11-24).
The Project's own open pull requests stay under Delivery (maintainer request,
2026-11-16).
**The thread's issues.** Under its pull requests, a small "Issues" caption lists
every GitHub and Linear issue the thread's tool calls created, commented on,
edited, closed or reopened, open ones first, then finished ones (closed, done,
canceled), each newest first, in the same row recipe: an open or finished mark,
the title, then the repository or "Linear", the reference (#3, ENG-991) and the
state the latest call reported. Past ten the rest fold behind "Show more (n)".
A row opens the issue's page outside Octant: a GitHub address is built from the
repository and number, and a Linear one is the address the call's result gave,
so a Linear issue without one is a plain row. The host lists a GitHub issue only
in the thread's own repository or one the window's pull-request reading already
covers and only while GitHub is not revoked, and a Linear issue only while
Linear is switched on and connected on this host, which it reads locally; the
list reaches no forge (maintainer decisions, 2026-11-23 and 2026-11-24).
Chat's fact list leaves out a fact whose value is none.

On the phone, a thread's header button (Views and panes) is the one way to
reach anything beside the conversation. Its sheet lists the full-screen views
the host would fill (Browser today) under Views; choosing one replaces the
transcript, and a Conversation chip under the header leads back, so no thread
carries a tab row it rarely uses. Below them it opens Environment, Review,
Context & usage, and Agents with a segmented control, read-only and in this
section's wording at phone scale: the header card's name, branch, and folder
name; Uncommitted changes with its counts, opening Review's changed files and
their unified diffs, with the checkout's recent commits under them; Running
(Local servers, Subagents) and Delivery (the linked pull request). Environment
and Review appear only on a Code thread. Commit, push, Stop, and steering a
subagent stay at a window, and a subagent is shown by its counts rather than
one row per run, because AgentRun reads authorize a local window only. The
reads it uses and the gaps are in
[Mobile maturity](mobile-maturity.md#exists-today).

### Browser toolbar

The Browser toolbar is one row under the pane's bar and never wraps. It holds back,
forward and reload as plain icon buttons (no capsule, no fill at rest, the
standard hover fill and disabled look); then the address field, which takes the
rest of the width up to 720px and stands centred in it past that (across a full
window it ran 1,140px); then icon-only buttons. The field is the system's text field:
the control corner (`--oct-radius-sm`, never a pill), the field border, the hover
edge and the keyboard-focus fill, at the 28px rail height. It holds at most one
mark: the connection mark (lock or globe) of a loaded page. With no page it is
empty but for its placeholder. After the field, in this order and each only when
it applies: **Stop recording** while the person records the page, a **status** icon (who may use the page, who holds it, how long it
idles, or that the agent cannot use it, as its name and tooltip; a spinner while
the page loads or the agent drives it), **Take over** or **Hand back**, the
extensions button (when an extension is on in the page's profile), and the
**profile** icon, a menu button named for the page's profile that also signs out
of a stored profile. The status icon is not drawn at rest; the availability
sentence is then part of the profile icon's tooltip. The last button is **More
Browser actions**, which holds Screenshot, Record (Stop recording while the
person records), Draw on page (only in a Work or Code
thread's Browser), Find on page, Zoom in, Zoom out and Reset zoom (desktop),
Open in default browser (desktop), Login permission, Hand
back while a remote owner holds the page, the agent-availability recovery
action, Dock on the Zen desk and Stop this Browser session, each only when it
applies; the menu is absent when it would be empty. While a remote owner holds
the page, **Reclaim locally** replaces Take over and Hand back as the trailing
button, because a hand back is refused until the page is reclaimed. The profile
icon names a signed-in profile (Project, Personal or a named account) beside
itself in the meta ink and extra-small size the dock's cards use, so a page that
acts as the person's own account is named at rest as it is everywhere else; a
Private page, which signs nothing in, stays an icon. The name shortens with an
ellipsis before the address gives up width, and the icon and tooltip stay. No
more than three icons trail the field besides More. When there would be more, or
the address would otherwise be narrower than 120px, the left-most move into More
(Stop recording first, then status as a non-interactive first line, then Take
over, then the extensions),
each counted at its own width (the extensions button grows a count while the
agent drives). When only the profile is left and the floor still fails, the
profile's choices and its sign-out move into More as well. Back, forward and
reload always stay. The row's inset follows the pane's bar: its first glyph
stands on the bar's 12px lead inset and its last button ends 8px from the edge,
as the bar's does, with 4px between controls. With no page open the row is the history buttons, the
empty field and the profile icon, and the page under it offers **Open page** as
a secondary button, never the accent fill, which was the loudest mark on an
empty page.

**Find on page.** **Find on page** in More, or ⌘/Ctrl+F with focus in the
Browser pane or in the page itself, opens one row between the toolbar and the
page, at the toolbar's
height, inset and hairline: the thread's find field ("Find on page", up to 512
characters), "n of m" or "No matches" as a polite live line, **Previous
match**, **Next match** and **Close find**. Typing searches the page in front;
emptying the field ends the search; Enter and Shift+Enter step. Escape or Close
ends the search, clears its highlight and returns focus to where it was, or to
More Browser actions when the row was opened from inside the page. The host
decides when a search ends and tells the window: when the page navigates (a
reload at the same address included) or another tab comes to the front. The
row then clears its count; the text stays, and the next step searches again.
An address change within the page (a fragment or a history entry the page
adds) does not end the search. Find pressed inside a page a paired device holds
takes the page back, as any key there does, and the row opens once it has; the
request is kept for a few seconds only, so a page released later does not open
the row under the person. The row takes height from the page, since nothing
can be drawn over a live page. Find is offered only on the desktop window's own
live page: not on a headless page, the embedded presentation, a page a paired
device holds or the paired browser and phone. The desktop host searches only for
the window and thread that own the page and refuses an agent's context. The
text and the counts are the person's: they cross only that window's own bridge,
never the server, the journal, an observation, a tool result or a log. A search
is not input to the page: it leaves who holds the page as it was and does not
stop the agent's Browser tool, which sees the same page. The highlight is drawn
in the page, so a screenshot or a paired device's frame taken while it shows
includes it.

**Page zoom.** Where find is offered, More also holds **Zoom in** and **Zoom
out**, each disabled at its end, and **Reset zoom (125%)**, which names the
level and is drawn only off 100%. The levels are 25%, 33%, 50%, 67%, 75%, 80%,
90%, 100%, 110%, 125%, 150%, 175%, 200%, 250%, 300%, 400% and 500%, Chromium's
own range. While the page has the keyboard, Octant takes ⌘/Ctrl+F (find),
⌘/Ctrl+= or + (zoom in), ⌘/Ctrl+- (zoom out) and ⌘/Ctrl+0 (100%) from it, the
zoom chords with or without Shift for layouts that need it, so a
page's own use of those chords, such as a web editor's search, never fires;
everywhere else the View menu zooms Octant's window as before. These chords
are fixed, not remappable. A page keeps its zoom until its tab closes: nothing
is stored, and the site's other pages, an agent's included, keep their own.
The pane's live region names the level, 100% included once the page has left
it. The page has one zoom: the agent's
Browser tool sees and acts on the zoomed page, and a zoom waits for an agent
action already running, so it never lands in the middle of one. The same
owner rule as find holds: only the window and thread that own the page may
zoom it, an agent's context is refused, and a zoom is not input to the page.
The key that asks for find or zoom inside the page is still the person's key,
like any other key pressed there. Pick element reads the zoomed page in its own
pixels, so its outline and its pick name the element under the pointer.

**Page tools.** Under a page the Browser pane ends in one band, 44px high, with
one toolbar centred in it ("Page tools"): a pill, a wash of the ink with no
edge and no shadow, holding round 28px icon buttons with a 16px glyph and the
platform's own tooltip. In order: **Pick element** and **Point at something**
(the two ways of pointing at an element: for the message, or to leave a note),
a hairline, **Draw on page**, **Box on page** and **Text on page** (each opens
the drawing on that tool), a hairline, **Refresh notes**, a hairline, and
**Cancel**, which ends whatever is armed (pointing, picking, or the open
drawing, where it reads **Discard the drawing**) and is disabled while nothing
is. Each stands for something the Browser could already do, and a tool the
page, the thread or this build cannot offer is not drawn; with none the band is
absent. An armed tool is pressed (`aria-pressed`) and a tool that must wait
says why in its tooltip. The band has one height whatever is armed, said or
counted: what the armed tool waits for, or what the host last said about a
note, reads as one muted line at its left, and the count of notes ("2 notes",
whose tooltip says they go with the next message) at its right opens and closes
their list. A live page is a window-level view placed by its rectangle, and
nothing can be drawn over it, so the toolbar stands under the page and never
floats on it, and arming a tool resizes nothing. The note being written, and
the list of notes when it is open, stand between the page and the band at
their own height (at most 45% of the pane, 420px, scrolling past it) and keep
the height they had for as long as pointing is armed. Pick element and Draw on
page stay in More Browser actions as well.

**A headless page, live.** While the pane is visible it shows a headless page
live, as a paired browser and the phone do, without taking it over: the agent
keeps acting on the page and the picture follows it. When the live view is
refused, withheld or drops, the pane shows the page's still picture and tries
again shortly. The rules are in [Browser for agents: watching a headless
page](browser-agent-tool.md#a-paired-device-holds-the-page).

### Board

The Board is an operational reading surface with four fixed,
server-authoritative statuses: Ready, In Progress, Waiting, and Done. All
four lanes show by default as soft wells: a faint tint of the text ink (3%)
over the workspace colour, one soft hairline, `--oct-radius-md`, 8px of inner
padding, and 12px between wells. A well's head names it once by mark, name,
and count, with no rule under it: the name at the section-label step in the
secondary ink and the count pinned to the trailing edge in the meta ink. The
mark is told apart by shape, not hue: Ready a hollow ring, In Progress a small
turning arc while any card in the column is executing and a filled dot when
none is, Waiting a filled dot, Done a check. Under the Colour style the marks
take palette colours (Ready stays grey, In Progress orange, Waiting purple,
Done green). A Board/List toggle leads the toolbar, and every control on it
(the segmented choices, search, Filters, Refresh, View) is one rail control
(`--oct-rail-button-h`). A card is a flat object inside its well: the card fill, a hairline,
`--oct-radius-inset`, and 12px of padding. It carries the Project as an
eyebrow, the title, and, while the thread is executing, a live line under the
title (a small turning arc and the latest sub-agent line in the mono meta voice,
or "Working…" before one reports). Under that come what the thread waits on,
active runs and failing checks, and each linked pull request as a compact
preview box (the PR mark and title, then the repository, state, and checks).
The card ends with a footer row: the provider mark (the same glyph as the
sidebar's, 16px, named for assistive technology), the worktree branch in a mono
chip and the diff size in the existing green and red roles (Code only, and only
when the tree changed), and the age at the trailing edge. Checkout, plan, and
review facts live on the list view and the thread. Waiting does not become a
warning wall. Labels and facts use the selected
interface typography. Thread listing, pull-request snapshot, and per-thread
runtime reads overlap where independent.

### Zen

Zen is a desk: the place to follow several threads at once, from any mode,
beside their terminals, a browser, a canvas and notes. No other surface mixes
modes; a split tree holds one. The account menu, the command palette and
Settings › Keybindings name it the Zen desk, and an empty space asks for
threads to put side by side. Its calm ground, pictures and timer are how the
desk looks, not what it is for (maintainer decision, 2026-11-30). Every card is a window: its title bar moves it, every edge and
corner resizes it, the arrow keys nudge it and Alt with the arrows resizes it,
and it stays exactly where it was left. There is no pan or zoom; everything is
on the one screen. **Tidy**, top right, re-tiles every window in reading order
into the room the surface has, leaving the spaces bar and the Navigator bar
their own edges; the column count follows the window count and drops when the
area is too narrow for a readable measure. A space that has never been arranged
is tiled once when it opens and that tiling is written down as each window's
own geometry, so nothing jumps when a person first drags one.

A window's title bar is one quiet line: a small mark for its kind, its name,
how long ago it moved for a thread, and two icons, minimize and remove, that
brighten on hover. The corner handle shows a small bracket on hover so a person
can tell windows resize. Windows are glass panes: the regular step of the glass ladder over a lighter
floor, so the ground's colour reads through the blur, with a one-pixel light
edge along the top, a hairline stroke, and a long soft shadow; the window in
front takes a brighter edge and a stronger lift, and reduced transparency or
increased contrast turns them opaque. A new space stands on a first-party picture rather than
a flat colour, and a space still carrying the old flat default is shown on that
picture too. Add terminal and Add browser list the threads they can open in,
the focused card's first: a terminal runs in a Code thread's checkout and a
browser in a Work or Code thread's browsing context, under that thread's
authority. The browser is a window too; it moves by its bar and resizes from
the edges away from its anchor, for the session.

A card is a reading of one thread. Its head carries the thread's name in the
interface face at the body size, and beside it how long ago that thread last
moved; the editor face and the metadata ink are for code, paths, and
identifiers, not for the one label that says which thread this is. A card that is not streaming
reads its host, mode, Project, and the model that answers, in that order. It
does not print a stored ISO timestamp or a provider instance id.

Zen's own chrome is one dock and one sheet. The dock is a row of icon keys,
each named in a tooltip and to assistive technology: Threads, Add, Navigator,
Appearance, then Hide and Exit Zen after a divider. Asking the Navigator lives
in the Navigator panel, which shows the conversation as a thread under the
same waiting and in-progress lines the popover shows. The panel docks at the
desk's left edge, 400px wide, between the spaces bar and the dock. On a wall
the cards stand beside it; in a window under 880px wide a card beside it would
be narrower than the wall allows, so the wall keeps the whole width and the
panel lies over it. Floating over the middle of the desk, the panel covered
the windows a person was asking about. Putting
something on the desk is one destination, not two: the Add sheet shows each
kind of window as a tile (Thread, Terminal, Browser, Notes, Checklist) and the
two that take a value, a timer's minutes and a link, as one line each. A panel
is a page in a sheet, so its title is the page title and its close is an icon,
and it stops above the dock. The dock, the bars, the sheets, and the empty
space's guidance wear the windows' glass one step lighter and with a larger
radius, the same step for every floating object. The Appearance sheet reads
Look (one Dim dial that darkens every ground, window opacity, picture fit),
Effect (Off, Pixelate, or Dither, with pixel size and tones), then Background
as one grid of pictures that opens on App background and Your picture. Pixelate
and Dither print a picture ground at one canvas pixel per cell and upscale it
without smoothing; dither quantizes each cell through the same ordered
threshold as the application ground. They print pictures only; the app ground
keeps its own dither in Settings. Escape closes the open panel and only leaves
Zen when none is open. Pinning shows no notice: the card that arrives says the
same thing, and the notice landed on top of it.

### File editors

File editors share a compact command toolbar and one Editor settings disclosure.
The primary Save and the unsaved/saving/error state stay visible above the
source; preferences are secondary. Source/preview switching retains selection
and undo, and a Markdown split stacks at narrow widths. Each source/preview
region owns its scrolling. Conflicts show a bounded disk-versus-draft comparison
with explicit keep-draft or discard actions. A selection proposal or replacement
review remains a separate disclosure above the editor, with its own before/after
comparison and an explicit apply action. Colors and typography come from the
existing editor projection and shared controls. Behavioral detail is in
[Workspace: File editing](#file-editing).

### Pull requests and issues

Pull requests and usage surfaces use explicit loaded, refreshing, stale,
rate-limited, empty, unavailable, and error states. GitHub refresh is user
triggered and asks `gh` only for open/draft rows. Connected repositories refresh
with at most four concurrent reads, then reconcile in stable Project order under
the global preview bound. Known closed or merged identities are recovered
separately. Stale cached data is visibly stale. Provider usage follows the same
provider-neutral context/limit model and preserves unavailable values.

The Issues surface is laid out as the Pull requests page is: a 384px list
column with the title and count, the Repository control in the same place and
at the same fixed width (All repositories, or one repository, from the picker),
Sort, a search field at the column's width, and Open, Closed and All as the
same chips; rows are the shared row (state glyph, title, one meta line).

A closed issue says why it was closed, as GitHub reports it: the state pill and
the row glyph's name read Closed as completed, Closed as not planned or Closed
as duplicate, and a not-planned or duplicate issue takes a struck-circle glyph
instead of the check, so the difference is not carried by colour. An issue
GitHub gives no reason for, or a reason this host does not know, reads plain
Closed with the check. While Closed is chosen a second row of the same chips
offers All closed, Completed and Not planned; it applies to one repository and
to All repositories alike, and leaving Closed forgets the choice. GitHub's
repository issue list cannot filter by reason, so Completed and Not planned read
through GitHub's issue search, which has its own tighter rate limit; the list
ends at search's first 1,000 results.
GitHub Project status is not shown, because reading it needs access the sign-in
does not ask for. Pull requests keep their own states.

The reading
pane shares the pull request pane's columns: the text column (720px) and a
260px facts column, centred together with a 32px gap, and the action (Start a
Code thread) at the facts column's right edge. The title, state pill and meta
line sit above the description, which is rendered as markdown by the same
renderer as a pull request's description, with its task list as read-only
checkboxes, in a plain reading column with no border and no card. Comments are
quiet rows (author, age, body as markdown), not cards. With no recent
repository the page asks for one in a single panel rather than opening on the
whole catalogue. Start a Code thread leaves the surface with the issue
attached to a new draft as its Create from context.

The Pull requests page is the list column and reading pane above: rows of a
13px title (up to two lines in the page's list, one in the dock) and one 12px meta line (repository, author, age, and the
number in tabular numerals at the trailing edge), 52px tall (a two-line title makes it taller) with 8px above and
below; the state (open, draft, merged, closed) is a 16px glyph at the row's start
in the meta ink or its semantic ink, so a draft has no pill; one
quiet chip for what needs the person (Review pending, Conflicts) or a success
check at the trailing edge of the title line instead of three chips; no hairline between rows. Rows carry no avatar or folder mark and
the filter has no Labels submenu or Closed and Merged status, because the
snapshot holds no avatar, label or closed pull request. Grouping by repository gives each group a slim header with a "..." menu holding
Auto-refresh, Agents may merge, Agents may push to the default branch, Agents may comment on pull requests and Refresh. A Project that is not on GitHub is
one notice at the foot, never an empty block. Where agents may merge is on, the
group shows a quiet chip and the Repository settings button a dot. The Issues
place uses the same row, group head and Sort menu. The dock packs its search,
freshness and rows at the top of its scroll area in the same row anatomy, one
flat list with no menus.

Pull-request state is one shared mapping (`code/pullRequestState.ts`: state to
glyph, words and token) used by the review panes, the lists, the chips and the
Inbox's GitHub rows. Open is green (`--oct-pr-open`) with the pull-request
glyph, merged purple (`--oct-pr-merged`) with the merge glyph, closed red
(`--oct-pr-closed`) with the closed glyph, draft grey (`--oct-pr-draft`) with
the draft glyph; links are blue (`--oct-link`). A pull request's own page leads
with a fixed 44px top tab and action bar (Summary, Changes, Timeline, and Guide
tabs with subtle counts, a 16px proportional segmented SVG checks donut ring
with its checks summary in words, and PR actions with a solid-ink Merge split
button at the trailing edge). Below the top bar, the scrollable editorial canvas
opens with a 24px tinted state capsule (`14%` semantic fill), the `repository #number`
link to GitHub, the 28px display title, and a single-row metadata strip carrying
a 20px initial avatar, the author and relative age, inline mono branch names
(`head → base`), and tabular diff stats (`N files +added −removed`). Markdown in
descriptions, reviews, and comments strips HTML comments, normalizes line breaks
outside code fences, renders `<details><summary>` blocks as native collapsible
disclosures, preserves Octant's no-auto-fetch privacy rule for remote images
(surfacing clickable screenshot chips that open a keyboard-navigable zoom
lightbox only when clicked), and highlights `[P0]`–`[P3]` / severity review
findings cleanly. Reviews and
conversation comments sit on a left-rail vertical timeline with ringed dots and
collapsible entries (auto-collapsing older rows beyond the latest two when a
thread has more than four entries). In the full-page layout, a floating **Ask
about this pull request** bar anchors over the bottom edge so a person can open
a thread with a specific question about the pull request in one keystroke. In
the Pull requests list, rows clamp titles to two lines with a hover-revealed
**Pin** button and group cleanly into collapsible sections (**Pinned**, **Needs
your review**, **Your pull requests**, **Other open**) when pinned items or the
signed-in GitHub login distinguish them. The page's other facts (merge status,
checks, reviews, comments, linked threads) are icon rows in the sticky right
status column: in the side panel and a narrow pane, 32px rows of a 16px icon, a
label in a 104px column and then the value, label and value centred on one line;
in the wide layout each fact is stacked, the icon and label on one line in meta
ink with the values under them from the label's left edge and 12px between
facts; the author and the branch are the header's, not rows. A table has one
hairline rim with the small radius; its cards are the one in-page card
([DESIGN.md: OctantCard](../../DESIGN.md#octantcard)); a check or review state is
the shared status chip; and every textual action (View all, a comment count, a
linked thread) is a link button with a 24px target, never bare text. The description, checks, changed files, commits, diff and conversation
come first and the person's own actions (labels, comment, review) last; the
labels a repository offers stay folded under "Add a label" until asked for,
because thirty of them in the open buried the request's text. Passing checks
use the request's open green, failing checks its closed red, pending checks the
in-progress blue, so the page shows one green and one red. In the Mono style open, merged and links fall back to greys and keep
their glyphs; closed and failures keep red. The snapshot holds no label, so no
surface draws one.

**Stacks.** Open pull requests of one repository that each build on the one
before (its base is the other's head) are shown as one stack (maintainer
decision, 2026-11-25). The host reads the stack from the cached snapshot's
branches, every row of it the window may read, and asks the forge for nothing;
a list that shows part of a stack still says the true place. A stack is one
line of two or more. A fork's pull request is in none, because its head names a
branch of another repository; neither is one, the top included, whose head branch
another open pull request shares, nor one that several are based on. The last is usually a
long-lived branch on its way to another: linked, an open development-to-main
pull request made every feature a layer of the release. The place is the words
"2 of 4" in the meta ink, with "Layer 2 of 4 of a stack, on #12" in the tooltip
or accessible name; layers that stand next to each other are joined by one 1px
line from glyph to glyph and are never indented, because an indent per layer
takes the title's width. A layer a filter hid, or the thread never touched,
leaves no line across the gap. The hover card, the thread's Environment list and
the Pull requests list (under any sort, inside any group) keep a stack's layers
together, bottom first, where the first of them would stand. Board cards and the
Project's list in Environment are unchanged.

The review lists the stack in its status column (the dock, under its header),
this pull request marked. On the bottom layer Merge stack reads every layer from
GitHub again, then asks inline with each head and the branch the stack lands on;
a draft, a conflict, a closed, unreadable or stale layer, or one no longer based
on the layer below, is named instead of a confirmation. With a method that
rewrites commits the confirmation says a layer can conflict with the one below
it. The result says what merged, why it stopped, the branch a stopped layer is
now based on, and when GitHub only queued a layer, and stays when the stack is
gone. A list cut at its bound says the stack may have more layers. A higher layer
points to the bottom. Its own Merge stays, because a pull request whose base is
another's branch is sometimes merged alone on purpose, and its confirmation says
which branch it merges into. The Merge shortcut of the thread's list is the
bottom layer's alone.

Rebase stack sits beside Merge stack, on every layer. It reads every layer from
GitHub again, then asks inline with each head and the branch the bottom is
rebased onto; a draft or a layer that conflicts with its base may be rebased,
while a closed, unreadable or stale layer, or one no longer based on the layer
below, is named instead. The result says which layers moved, or the layer and
paths that conflicted with nothing pushed, and names a thread checkout still on
an old head for the person to reset or rebase onto the pushed head, since a
fast-forward Pull refuses it
([Rebase a stack](pull-requests.md#git-and-pull-requests)).

The pull-request merge warning stays inline and nonmodal. Opening it focuses
Cancel; Tab can leave the warning to continue reviewing. Escape within the warning
or Cancel returns focus to Merge (or the review heading if Merge is unavailable).
An attempted merge keeps its existing freshness and reviewed-head checks, and
focus moves to its result when the attempt completes. It is not a trusted task
approval surface. Who may merge (a person, or a Code thread the person
allowed) and what the host checks are owned by
[architecture](../architecture.md#modes-chat-work-and-code).

**One pull request menu everywhere.** Every pull request row, header chip,
sidebar hover card row, Home tile row, Pull requests list row, Environment row,
inline thread mention chip, and pull request page header uses one shared
`OctantContextMenu` right-click menu (and matching `…` menu where shown) with up
to six items in fixed order (maintainer decision, 2026-12-06):

1. **Open in side panel** (opens or focuses the pull request's own `#N` side-panel tab).
2. **Open as a tab** (opens a standalone `code-pr` content tab in the workspace, with or without a thread in view).
3. **Open in Browser** (disabled only in Chat; enabled in Code, Work, Home, and Pull requests).
4. **Open in system browser**.
5. Separator, then **Copy link**.
6. **Unlink from thread** (only when a thread is in view and linked to that pull request).

Primary click opens the pull request in its side-panel `#N` tab when a thread is
in view (or in the Pull requests reading surface), and Cmd/Ctrl-click opens it
in the system browser.

**Pull request mentions in thread text.** Inside user and assistant message text,
Octant recognises full GitHub pull request URLs pointing to a connected
Project's repository, held `owner/repo#N` tokens, and held bare `#N` tokens (in
a thread whose Project resolves to a connected repository), rendering each as a
pull request reference (state glyph and `#N` or `owner/repo#N`, unboxed, as
[DESIGN.md: Transcript rows](../../DESIGN.md#transcript-rows) draws every
reference) with an
`OctantPreviewCard` hover card drawn from held local data, primary click to open
in the side panel, and the shared right-click menu (maintainer decision,
2026-12-06). Recognition reads only already-held local data, makes zero network
requests, and never links or attaches a pull request to the thread's journal.

**First-frame open and description prose.** Opening a pull request from any list
or chip paints its held facts (state, title, number, branches, author, status)
on the first frame while reading the cached detail and refreshing from GitHub in
parallel without blanking held content; still (non-animated) placeholders hold
the description's space while the body loads. On the host, detail queries and
refreshes scope remote resolution to the target Project and reuse cached remotes
rather than re-reading every Project's Git remotes on each open (maintainer
decision, 2026-12-06). Pull request descriptions and timeline comments render
GitHub-flavoured Markdown prose (tables, inline code, links, blockquotes,
horizontal rules, nested lists, and read-only task lists) with raw HTML disabled,
and the pull request page keeps its single reading/diff/commits/timeline layout
with no separate Checks tab.

### Git history in Review

History uses the existing interface face and monospace identifiers, semantic
text/status tokens, and shared `OctantInput`, `OctantSelectField`,
`OctantToggleGroup`, and `OctantButton` controls. One toolbar row at the pane header's height holds the
search field (it takes the width; Enter searches, emptying it returns the whole
history), the branch as a compact select and a Refresh icon button; one 28px
status line follows ("13 commits · main"). A semantic commit table owns
its vertical scroller and virtualizes fixed-height 40px rows of two columns: the
graph, whose first lane starts on the pane's 12px inset, and the commit as two
lines, the subject cut with an ellipsis over one meta line (refs, author, date,
SHA; a pane under 360px keeps the refs and the date). The whole row opens the
commit. Three stacked rows of controls took 190px before the first commit, and
a subject was clipped mid-word (measured 2026-11-15).

A row opens an immutable commit comparison inside Review. Back restores the
history list and keyboard focus; search, branch choice, and loaded pages stay
within that thread/checkout presentation, not the URL or journal. Search results
show individual nodes rather than inventing graph edges across omitted commits.
Loading, unavailable, no-result, shallow, and truncated states remain explicit.
Historical file inspection is read-only. Existing unified diffs and Monaco own
diff presentation; file disclosures mount only their open preview. Unified and
Side by side are a compact Settings row on Code, used only until this window
stores a layout for that thread.

### Review layout

Review is its pane bar, one status line and the diffs. The bar holds the view
switch (Working tree, Local commits, History) after the name and, for the
working tree, the diff's actions as icon buttons with tooltips: Show side by
side or Show unified (one button that names the other layout), an Ignore
whitespace toggle, a refresh that
re-reads the comparison, findings and checks, and Select Git
hunks; they fold into the bar's More menu when it is narrow. A row of their own
under the bar held four icons at its right end and nothing else. Where no pane bar hosts them (the bottom panel) they end the status line;
a 36px toolbar row of their own held a lone "⋯" over an empty bar (2026-11-29).
One 32px status line follows and never wraps (the marks shorten first): "N files changed · +a −d" at the left and, at
the right, the recorded checks ("No tests run") and the finding count ("No
findings") as quiet meta text with icons (in a tile narrower than 520px the
words leave and the icons stay, the words kept as each mark's name and tooltip,
before any text is cut), then an info icon whose tooltip carries
the scope sentences (checkout changes only; extra Project folders are not
included; local only, GitHub review mutation unavailable). No paragraph states
an empty result: a "Findings" header with its count appears only when findings
exist. The changed files are a list of rows (status letter M, A, D or R in the
diff tokens, the folder muted and the name strong, the counts at the right) that
takes the diff to that file: a 240px left column when the pane is at least 840px
wide, a short scrolling list above the diffs when narrower (at 760px the column
squeezed the diff). The name stays whole and the folder gives way, cut from its
start ("…composer/"); cutting the whole path drew "…hreadComposer.tsx". The
folder keeps its own order (a dot-folder's leading dot stays where it is:
`.config/` drew as `config/.`). A file's header names its change in words (New
file, Deleted, Modified, Renamed) and its mode only when it matters
(Executable, Symlink, Submodule, Made executable, No longer executable), never
git's text: a new file read "new mode 100644 added". Diffs run edge to
edge of the pane, each file under a sticky 28px header, with hunks in the existing diff
colours and line numbers in meta ink. An added and a removed line are tinted
with one strength (13%) of their own diff inks, so the pair weighs the same in
both themes; on the general success and danger washes an added line read about
twice as heavy as a removed one in the light theme. Every diff line, in Review, a commit and a
pull request's diff, is one height, `--oct-line-diff` (the body leading on the 12px
size, in whole pixels): since 2026-11-16, because two panels drew the same line
at 28px (the line-number buttons set the row) and 22px.

**Attribute lines** marks the modified gutter on a text file in Changes and in
a final turn's captured review, in Unified and Side by side. The legend names
the turns and other line origins. The working comparison must still match
the file on disk. Captured review reads the exact final capture shown,
including after the checkout changes. Older captures may be unavailable after
Git cleanup.

### What's new card and announcement

After an update the person chose finishes applying, the full sidebar shows one
small flat card at its foot, above the profile row where one shows. A 64px band carries the Octant
aperture on a soft wash of the theme's ink with a hint of the accent, so the
card is depth and not an accent banner. Under it sit a "New · v{version}" line,
the notes' first line as a one-line strong headline, the next paragraph as a
muted two-line summary, and a quiet "Find out what's new" button with a
trailing arrow that opens the notes dialog. A "Dismiss" icon button sits top
right. Either one acknowledges
the update, so the card shows once. The collapsed icon rail never draws the
card and does not acknowledge it; it waits for the sidebar to open. A browser
or remote client has no card.

A release may bundle announcements beside its notes: one to five, shown in a
row. They replace the card as a modal dialog laid out as a poster: a 200px
picture running to the dialog's edges at its top (the aperture band with the
mark at 56px when there is none), then a title, a body and the answers, all
centred. (With the picture inset and the text ranged left it read as a settings
dialog that happened to hold an image.) The dialog shows one announcement at a
time. "Not now" is the quiet filled button on every step, and the primary
button opens the notes, labelled "See what's new" unless the announcement names
its own. With a single announcement that is the whole dialog: it opens with
focus on the primary button and has no paging.

With several, a position line ("2 of 3") sits under the body and is part of the
dialog's accessible description; it is a polite status, so each step is read
out. A "Back" button (a ghost button before "Not now") is absent on the first
announcement. "Next" is the primary button on every announcement but the last;
on the last the announcement's own button (or "See what's new") takes its
place. An announcement that names its own action keeps that button, quiet,
beside "Next" on its step. Left and Right arrow move between announcements
unless focus is in a field or widget that uses them, and stop at the ends;
Escape closes. Focus stays in the dialog and lands on the primary button after
each step. The step changes with no animation of its own, so reduced motion
needs nothing extra; the dialog's open and close follow the overlay rules.

The set is acknowledged once, however it ends: closing at any step, pressing an
action, or finishing the last announcement acknowledges the update, and neither
the dialog nor the card is shown afterwards. The acknowledgement is the app
version, which names the whole bundle, so changing, adding or removing an
announcement means a new release and the set shows again. Reason: a row of
announcements is one message from one release, and asking again for each one
would turn a courtesy into a chore.

The announcements are one bounded file and optional bundled pictures; none of
them can run code or name anything outside the resources folder. The file is
`{ "schemaVersion": 2, "announcements": [ ... ] }` with entries of `title` (80
characters), `body` (600), and optionally `actionLabel` (32), `picture` (a bare
png, jpg or webp name, 524,288 bytes at most, whose bytes must match its
name) and `pictureAlt` (160). The file is at most 16,384 characters: five full
entries, pretty-printed and escaped, come to about 3,000 characters each. A
version 1 file (one announcement object) still works as a list of one. A file
that is not valid as a whole (bad JSON, an unknown top-level field, a wrong
shape) shows nothing. Inside a valid version 2 file an entry that is invalid by
itself, including one whose picture is missing, too large or the wrong format,
is skipped and the others still show in order; beyond five, the first five
valid ones show. Pictures are read only for entries that will be shown, and all
of them cross to the renderer together as data URLs (at most about 3.5 MB, once
per launch, only when the notes are due), because a second round trip would
make the Next button wait on disk. Settings › General › Updates links the
running build's notes at any time. First-run setup never shows the notes,
opening them is never counted or reported, and nothing here contacts a
network. The rule is in
[Decisions and requirements](decisions.md#whats-new-after-an-update).

When a verified app update finishes downloading, its notice offers a direct
link to the Updates control; applying the update still requires an explicit
request from the person.

### Guided tour

A short tour points at the real controls, once, on the first start. A card
stands beside the control with a 2px ring in the accent around it (with a soft
glow of the accent outside it, the spotlight), and nothing else on the page is
dimmed. The card has one 1px hairline and the 16px floating corner, and a 20px
title; its picture band is about two fifths of its height, a faint dotted grid
under a soft glow of the accent. The card is a floating surface (the shared recipe in
`components.css`, 336px wide) at `--oct-z-floating`: over the page, under a
notice or a menu. It holds a picture of the feature, a label ("2 of 5 · Projects"
in the accent text colour), a title, one or two short lines, progress dots, a
quiet Back (absent on the first step), a filled Next (Done on the last), and a
Close button. The picture is drawn from rows, chips and lines over a faint dotted
grid, in ink and the accent, so it follows the theme in both schemes. The card
never covers the control it points at (with its ring) or the account row: on its
side of the control it slides along until it clears, and a side where nothing
clears is passed over. It takes the desktop's dense float fill, so no text shows
through it.

| Step | Points at                                               | Says                                                                    |
| ---- | ------------------------------------------------------- | ----------------------------------------------------------------------- |
| 1    | New chat or New thread                                  | Start work in Chat, Work or Code; pick the agent and model              |
| 2    | The Projects list in the sidebar (or the rail's button) | Each Project keeps its threads, files and settings together             |
| 3    | The Tools buttons in the thread's header                | Environment, Terminal, Review, Browser and Files open beside the thread |
| 4    | The composer                                            | Attach files, choose the mode, see what the agent may do                |
| 5    | The account face or row, whose menu holds Settings      | Providers, look and feel, and permissions                               |

A step whose control is not drawn (a hidden sidebar, a narrow window, a Chat
thread with no tool buttons, a hidden tool) is skipped, and the label counts
only the steps shown, so it never points at nothing. The ring and card follow the
control as the window is resized or the layout changes; a step that loses its
control mid-tour drops out, and the tour ends when none is left.

Focus moves to Next when the card opens and returns to where it was when the
tour closes (the account menu row when that element is gone). Escape closes the
tour; Left and Right move between steps unless focus is in a field or a menu;
Tab stays within the card. The card is a non-modal dialog: it does not trap
the pointer, and the page behind stays usable. It fades in over 150ms and under
reduced motion, from the system or the setting, it does not fade.

It is offered once, to an installation that starts fresh: while first-run setup
is unanswered the window records that the tour is due, and once the host reports
setup completed or skipped the tour opens as soon as the window is quiet. It
waits, and does not give up, while a dialog or menu is open, Settings or Project
create is up, a What's new announcement is showing, Zen is active, or the Inbox
counts anything that needs attention, and it closes if a dialog opens over it.
A person who finished setup before the tour existed has no record and is never
offered it. Showing the tour's card, however it was opened, records it as seen in
the same renderer-local storage the host notices use for their dismissals (no host
setting, network call or count); a card whose code cannot load records nothing, so
the offer returns on a later start. Where the storage cannot be read the offer may
come back too, which is harmless. The account
menu's "Take the tour" opens it again at any time, in any window with the
sidebar showing, and records nothing else.

### Mode-specific utility chrome

Chat admits only the Agents dock when helpers exist, it was explicitly requested,
or its tab is retained; see the [workspace rule](#subagents). It also admits
the Tasks dock tool while the thread shows a task list, or while its tab is
retained, so the side panel's + can offer it; nothing opens it for the person
(maintainer decision, 2026-11-24). A Chat thread also admits a read-only Files
dock tab only when the person opens a file a reply cited; the `+` launcher never
offers an empty Files tab in Chat. A Chat thread's side panel shows for its
agents or an open tool, or when the toggle in its header asks for it, since the
panel's + is the only way to its tools. Chat has no bottom panel. With the dock
closed, the conversation uses the available workspace width. A Chat Canvas opens
as a content tab beside the thread (**Open Canvas**). Work shares Code's quiet
transcript edge: Browser is a dock tool and completion lives in the add menu's
Mark done, preserving its confirmation flow.

### Shell edge cases

- The native window is transparent; the shell root paints the one window
  surface, so no column may leave its own opaque backing. Without Cover the
  sidebar, an application ground shown behind everything keeps to the sheet, in both
  sidebar states and with its corners.
- Whether the window draws its own window buttons can change while the app runs:
  entering full screen takes the buttons' room and the dragging row
  away, and leaving it brings them back, with no reload. Windows, Linux and a
  browser never have them; Windows and Linux keep the system's own title bar above
  the page.
- At 220px, the narrowest sidebar, the window's controls stand whole over the open
  list, with the rail beside it or without one.
- Dock tab fitting subtracts window-control padding and measures actual tab
  widths. Overflow and Add tool controls must never sit under window controls.
- A selected Project pull request may keep Review open beside its list. Other
  global destinations hide unrelated dock content and are mutually exclusive.
- PR readers own a compact, scrollable hierarchy. Descriptions and discussion
  use shared Markdown without executing HTML or fetching remote images. The
  original description remains available when unsupported HTML is omitted;
  diffs use the shared code block.
- Surface actions wrap before titles are squeezed into narrow columns. Settings
  navigation remains a vertical, full-width list inside its narrow drawer.

### Readability and scroll containment

Activity group labels align with their thread titles at the same content inset.
Titles use primary text; project attribution uses secondary text and a separate
line with comfortable leading. Native document scrolling is clipped: Settings
occupies a fixed viewport while content and navigation scroll independently.
A terminal turn cannot present an unresolved tool call as still running; it
shows Unfinished unless the tool has its own recorded outcome. Usage resolves
known provider and task names locally, with original identifiers in tooltips.

### Sidebar operation progress

Sidebar operation progress and results stay visible until dismissed or replaced
by a later operation, rather than expiring while work is still running. The
compact notice has a keyboard-accessible Dismiss action. Export files remain in
downloads and hand-off documents remain in the dock; this single latest-result
surface is not a notification history or queue.

### Reserved keybindings

Settings › Keybindings refuses to bind a global action to a chord that text
fields, the message editor or the desktop Edit menu already answer, and says
which command the chord is: `Mod+Z` (Undo); `Mod+Shift+Z`, `Mod+Y` and
`Mod+Shift+Y` (Redo); `Mod+X` (Cut); `Mod+C` (Copy); `Mod+V` (Paste); `Mod+A`
(Select All). A saved override on one is reported and the action uses its
default. The Review page's and the terminal's own actions keep their own chord
rules. Rationale: the message editor and the window listeners act on the same
key press, in a browser and in the desktop app alike. Bound to `Mod+Z`, Dictate
undid the text and started recording; bound to `Mod+C`, it recorded instead of
copying.

Zen's default is `Mod+Alt+E`. Its first default, `Mod+Shift+Z`, is Redo, and
its second, `Mod+Shift+E`, now opens the effort picker. A chord saved for Zen
that another action also holds stays with that action, and Settings marks Zen as
the one that will not run.

Navigator's default is `Mod+Alt+A`, held by no other default and no desktop
menu item; its first default, `Mod+Shift+A`, now opens the access picker. It
answers in a text field, because the composer is where a question usually
occurs to a person and the chord types nothing there. Reply detail's cycle moved
the same way, from `Mod+Shift+D` to `Mod+Alt+R`, and Dictate from `Mod+Shift+M`
to `Mod+Shift+D` (maintainer decision, 2026-12-07). On Apple hardware Option
turns a letter into another character (Option+R types ®), so with Command and
Option held the chord is read from the physical key, by its place on a US
layout, so on AZERTY or Dvorak the chord sits where that letter is on QWERTY.
Elsewhere the typed key counts, because Control+Alt is AltGr on many European
layouts (Control+Alt+E types € on a German or Polish keyboard): there the three
`Mod+Alt` chords type their character and run nothing, and the person records
another chord in Settings › Keybindings. They keep their defaults on Windows
and Linux because no plain `Control+Shift` letter is free there: the browser
holds T, N, W, Q, O and P, the desktop menu R (force reload) and I (developer
tools), a terminal C and V, and text editing Z and Y; reading AltGr's key by
its place instead would run Zen whenever someone types €.

The composer's five pickers open from the window: `Mod+Shift+M` the model
picker, `Mod+Shift+E` the effort picker (the model picker on its Reasoning row),
`Mod+Shift+A` access, `Mod+Shift+X` the worktree picker (Where) and
`Mod+Shift+G` the branch picker (Where on its Start from list), following the
reference product (maintainer decision, 2026-12-07). They answer anywhere in the
window except the code editor, a terminal, a Browser page, a dialog or another
text field, and act on the composer that holds focus; else, unless a page covers
the workspace, the one that held focus last; else the only one shown. A pane's
composer kept mounted but hidden behind a capture or an image never counts. A chord only opens its picker, and the
person picks; a composer without that picker, or with it disabled, opens
nothing and leaves the key alone. **Raise the effort level** and **Lower the
effort level** step the same composer's reasoning level one step through the
command a pick sends, and ship with no chord. The composer answers its own:
**Send the other way** (`Mod+Enter`, `Mod+Shift+Enter` while `Mod+Enter`
sends), **Send the first queued message now** (`Mod+Shift+Enter`, Work and
Code) and **Edit the last queued message** (`Alt+ArrowUp`, with the caret at the
start of the prompt). The open model picker answers **Show the previous
provider** and **Show the next provider** (`Mod+Shift+ArrowUp` and
`Mod+Shift+ArrowDown`), which share their chords with the terminal cycle
without competing for them. All are listed under Composer in Settings ›
Keybindings, after every earlier action, so a chord a person already saved on
one keeps it ([Thread view](thread-view.md#composer-behavior)).

While Markdown as you type is on, five fixed composer keys format the
selection: `Mod+B` bold, `Mod+I` italic, `Mod+Shift+S` strike-through and
`Mod+E` code, and `Mod+Shift+C` checks or clears the task on the caret's line.
Like Enter they are the prompt's own keys, not actions in the
table, and they take the key before the browser's own formatting. No default
and no desktop menu item holds them; off, they do nothing
([Thread view](thread-view.md#composer-behavior)). Settings › Keybindings
refuses them for any action, as it refuses Undo and Copy, because an action
bound to one would never run from the prompt.

Thread search's default is `Mod+Shift+K`, beside the command palette's `Mod+K`:
one key finds a command, the other a thread (maintainer, 2026-12-04, who kept
the palette on `Mod+K` rather than move it). No other default and no desktop
menu item holds it. It answers in a text field, where it types nothing, but not
in the code editor, which keeps Delete Line on it. It is listed after every
earlier action, so a chord already saved on another action stays with that
action, and a key hint is drawn only for a chord its action actually holds.

The side panel's toggle (`toggle-side-panel`) defaults to `Mod+Shift+B`, B for
beside, held by no other default and no desktop menu item. It answers in a text
field, where it types nothing, because hiding the tools while writing is when a
person wants the room, and a focused Browser page hands it to the window. It is
listed last, so a chord already saved on another action stays with that action
(maintainer decision, 2026-12-05).

### Command palette and agent-page strip

The command palette groups results and shows a shortcut badge when a row maps to a user-bindable chord.

The Project browser's agent-page strip is one `OctantTabs` rail whose tabs hold
two lines (the page, then the thread that owns it, with an "Agent active"
badge). In a narrow dock it wraps onto further rows rather than scrolling, so
no tab hides past an edge.

### Terminal actions

A terminal's More terminal actions menu stands in the bottom panel's toolbar
where that hosts it. In a side panel tile the menu would stand alone on the
tile's bar, so the tile draws no bar and the same actions are on the
terminal's own context menu and in the command palette. Where nothing hosts it, it floats at the pane's top right corner and the
output keeps a gutter as wide as the button and its inset, so no line runs
under it: without the gutter the button covered the end of the first lines.

**Find** (`terminal-find`) opens a find bar over the output's top right
corner: `Mod+F` on Apple hardware, `Mod+Shift+F` on Windows and Linux, where
Control+F is the shell's, and remappable. It searches the output and its
scrollback as the person types, marks every match on a wash of the theme's
yellow with the current one stronger, says "2 of 7", and steps with Enter,
Shift+Enter or its arrows. Escape closes it, clears the marks and gives the
caret back to the terminal. Find is Octant's own: the terminal Octant
otherwise follows has none, and it adds no restriction (maintainer decision,
2026-12-07).

A terminal keeps 10,000 lines of output above the screen by default, which
Settings › Text › Terminal scrollback changes from 1,000 to 100,000 for this
client ([Settings](settings.md#groups-and-pages)). The default is about the
10 MB the terminal Octant follows keeps at ordinary widths; the engine's own
1,000 lost the start of a build log before the build ended (maintainer
decision, 2026-12-07).

A terminal's tab, and its pane's title where no tabs show, names the program
running in place of the shell (`vim`, `npm`) while one runs, with a mark a
screen reader reads as "vim is running", and goes back to its own label
("Terminal 2") at the prompt. The host reads the name from the shell's
foreground process on macOS and Linux, and on Windows from the shell's newest
child process, read with the system's own tool off the host's event loop. One
query reads every terminal that needs it: only while a window watches the
terminal, and then within a second after it prints or is typed into (a
program starting or ending does one or the other), with one recheck of all of
them every 15 seconds for a program that ended in silence; a read that fails
names nothing. The name is the
program's base name, at most 64 characters and without arguments, and reaches
only a window or paired device that may already read that terminal's output,
on its live frames or its Project terminal view. It is never journaled.

Stop terminal, closing a tab or a split that stops its shell, and Restart ask
first while a program runs, and the question names it; a terminal at its
prompt stops at once. Every close that stops a shell asks: a pane's close, a
tab closed from a pane's row of tabs or the side panel (by its button, its
menu or `Mod+W`), a split's close, and the Terminal tool's button or menu
closing all its tabs. A tab behind another keeps its program's name, so its
close asks too; the side and bottom panels' own Terminal is one tab in every
thread, so it names, and asks about, only the program of the thread the panel
shows. A close that leaves the shell running (the thread's own Terminal,
leaving a thread, closing the window) has nothing to ask. Settings › Text › Ask before stopping a busy terminal, on by default,
turns the question off for this client. The question protects the person's
own work from a slip, the way the terminal Octant follows asks, and is theirs
to turn off (maintainer decision, 2026-12-07).

A web address or a file path in the output is a link: it underlines under the
pointer and opens on a plain click, and Shift+click or a drag selects text
instead. While a program reads the mouse, a plain click is the program's and
`Mod`+click opens the link. Where a path opens, and what a click may never do,
is under [Links in terminal output](#terminal-output-and-shell-configuration)
(maintainer decisions, 2026-12-07 and 2026-12-08).

**Splits.** A Code Terminal tab splits: **Split right** (`terminal-split-right`)
puts a second shell beside the one with the caret, **Split down**
(`terminal-split-down`) one below it, each from the terminal's actions menu or
its chord. Every split is a shell of its own, with its own id, started at once
because the person asked for it, and the tab's shells share it in equal parts.
There is no limit on splits. **Close split** and the close chord
(`terminal-close`) stop that split's shell and give its place to its
neighbour; in the tab's first shell, or a tab with one shell, the chord closes
the tab as its close button does, which stops every shell the tab started.
**New terminal** (`terminal-new`) opens another Terminal tab. A window keeps
each tab's splits for this sitting, as it keeps its panes, so a reload
reattaches every split's shell; a split restored that way never starts a shell
of its own, even as its tab comes forward, until the person presses its **Start
terminal**. A split that the actions menu would place in the dock's bar keeps
its menu in its own corner, so the bar lists one.

The terminal's chords follow the terminal Octant otherwise follows on Apple
hardware: `Mod+D` splits right, `Mod+Shift+D` down, `Mod+N` opens a terminal
and `Mod+W` closes one, and a focused terminal keeps `Mod+W` from File › Close
Window. On Windows and Linux, Control with D, N or W is a key the shell reads
(end of input, next line, delete a word), so there they hold Shift as well:
`Mod+Shift+D`, `Mod+Alt+Shift+D`, `Mod+Shift+N` and `Mod+Shift+W`
(maintainer decision, 2026-12-07). All four are remappable. A terminal with
no tab around it, such as a card on Home or in Zen, leaves these chords where
they went before, and so does a pane with nothing to do for one: a split in
Plan, or New terminal where no other tab can open. Held down, a chord that
splits, opens or closes acts once: its repeats are claimed and do nothing, so
neither a row of splits opens nor the shell reads the key. In a Work window's
Terminal tool the close chord closes the tool's tab and stops its shell, and
the tool does not split; neither does a provider program's tab.

**Show or hide** (`terminal-toggle`, `Mod+J` on every platform) runs View ›
**Show or hide the terminal** from anywhere in the window, a text field, the
code editor and a focused terminal included, where it types nothing.
A focused terminal claims it, so the shell and a program in it receive
nothing: on Windows and Linux that is Control+J, which a shell reads as Enter
but nano (justify), fzf and vim (down a line) and less (forward a line) bind,
and those programs lose it while the chord is the toggle's; rebinding Show or
hide in Settings gives it back. A focused Browser page hands it to the window.

### Code editor and terminal scrollbars

The code editor and the terminal draw their scrollbars as elements of their
own, out of reach of that rule, and are set to the same picture through each
library's own options and theme colours: a thumb 6px wide with round ends,
standing 2px in from the edge, in the strong border role. The role travels
through the editor and terminal projections, so both modes and a custom
theme reach it.
Nothing else is painted at the edge: no track, no shadow where the text has
scrolled, no outline or cursor mark on the editor's ruler, and no strip
beside a comparison for a map of its changes. The editor's ruler still marks
errors and search matches under the thumb. Where the system floats
scrollbars the thumb shows while the surface scrolls or the pointer is over
it and hides at rest; where the system keeps a strip for them the editor's
thumb stays for as long as its text overflows. Three things still differ
from a pane, because neither library has an option for them. The thumb
cannot widen under the pointer as a floating system thumb does, so it takes
the strong divider role there and while it is dragged. The terminal's thumb
hides at rest even where the system keeps scrollbars on screen. And the
terminal keeps its engine's 14px lane clear of text, where a pane's text
runs under a floating thumb: the one option that narrows that lane stops the
terminal opening where a canvas is refused. Under forced colours,
`styles/code.css` overrides both libraries' theme slider rules with system
palette colours (`CanvasText` at rest and `Highlight` on hover and drag, with
`forced-color-adjust: none`) so their thumbs stay distinguishable alongside a
plain pane's system scrollbar. The measurements are in
`apps/web/src/code/scrollbarTreatment.ts`; the rules that shape and colour the
thumb where no library option exists are in `styles/code.css` and name the
library classes they hold on.

### Keybinding conflicts

Settings › Keybindings says an action "Shares … with another action and will not
run" only where that is true. Two actions on one chord conflict when they answer
in the same place: two global actions, two commands of the same page, or two
terminal commands. The action listed first keeps the chord. A page's command
never conflicts with a global or a terminal action. A terminal command never
conflicts with a global action either: in a focused terminal the terminal
command takes its chord, and the global action runs everywhere else, wherever
either is listed (maintainer decision, 2026-12-07). The terminal claims the
press before the window's listeners see it, so the two never both run. This is
what lets the terminal's own commands sit on chords global actions hold, such
as find on `Mod+Shift+F` off Apple hardware, where repository search keeps it
outside the terminal. A composer's command still yields to a global action
listed ahead of it. A composer's chords may name Enter with Mod or Alt, because
the composer decides what each send key does; plain Enter stays reserved
everywhere. The open model picker's commands compete only with each other.

An action may have a second default for Windows and Linux, used there in place
of its Apple default; without one, the Apple default applies everywhere, and a
chord the person saved wins over either. Every action but the two effort steps
has a default on every platform; those ship unbound, as in the reference
product, and Settings shows them as "Not set" until the person records a chord. The terminal's commands need it: on Windows and Linux `Mod` is
Control, and Control with a letter is a key the shell reads. No terminal
default takes such a key: find, the splits, New terminal and Close hold Shift
there ([Terminal actions](#terminal-actions)), and `Mod+J` is claimed from the
shell and the programs in it, which lose Control+J unless the person rebinds
the toggle.

### Terminal keyboard exit

A surface that takes Tab and Escape for its own use is never a keyboard trap.
The terminal sends every key to its shell, so it has one documented way out:
`Mod+Escape` moves focus to the next control and `Mod+Shift+Escape` to the
previous one (Command on Apple hardware, Control elsewhere), sending nothing
to the shell, and both are remappable under Settings › Keyboard shortcuts.
Chosen because a shell reads a bare Escape and Control letters but nothing
distinctive from a modified Escape, Command chords never reach a shell on
Apple hardware, and no application-menu accelerator claims it; Windows and
KDE take Control+Escape and Control+Shift+Escape for the OS, which is why the
chord can be rebound. The terminal draws the chord in a muted line under its
output only while it holds the keyboard (the row keeps its height, so
focusing never moves the output) and always lists it in the terminal's
accessible description. Tab, Shift+Tab, a bare Escape and function keys still
reach the shell.

### Cycling between terminals

With several terminals open for one thread, `Mod+Shift+ArrowDown`
(`terminal-cycle-next`) and `Mod+Shift+ArrowUp` (`terminal-cycle-previous`),
pressed in a terminal, put the caret in the next or previous one, wrapping at
the ends. In a split Terminal tab they first step through the tab's shells,
left before right and top before bottom, and past either end move on to the
next terminal. Both are remappable under Settings › Keyboard shortcuts, send nothing
to the shell, and never move focus out of the terminals; with one terminal they
do nothing. The order is the panes as laid out, then the bottom panel's
Terminal, then the dock's Terminal sessions in tab order. Provider program
terminals take part like shells. Choosing a session behind another brings it to
the front of its own region and focuses it once it has attached; if the person
clicks or moves focus elsewhere first, or it has not attached within 15 seconds,
the caret stays where it is. Left out: other threads' terminals, anything a focused pane, narrow window, covering content
view, or closed dock or panel hides, a Terminal tab behind the one in front,
a pane whose shell is not running, Zen's cards and Project terminals, which belong to no thread view.
Only Code threads have thread terminals. The commands are keyboard only: the
command palette lists no terminal focus command.

The defaults were chosen because shells read the arrows alone, with Alt or with
Control, and bind none with both Mod and Shift, and no browser, desktop menu or
system chord holds Mod+Shift with Up or Down. Rejected: Mod+Alt with arrows or
brackets (desktop workspace switching, browser tab switching, AltGr, the focus
space chords, and Option rewriting the printed key on Apple hardware),
Mod+Shift with brackets, Page Up or Down (browser tab switching, and keys Apple
laptops lack), Mod+Shift with Left or Right (word selection in a Windows
shell), and Mod+Shift with a letter (the control code the shell would read, or a
browser's own command).

### Quitting

- Explicit Quit — from the app menu, the macOS Dock menu, or the quit
  shortcut — checks unsaved edits in the Files tools of every open app
  window before closing any window or starting shutdown. Cancel in any
  window stops Quit. If a window is already asking about unsaved edits,
  Quit brings it forward and stops there; the person answers it and quits
  again. A file already saved stays saved. System shutdown, updater
  restarts and forced exits do not wait for these decisions.
- The macOS status menu always offers **Fully quit Octant**. Ordinary Quit and
  Fully quit share one guarded shutdown: refresh current host activity, ask for
  confirmation when provider sessions remain open or the desktop cannot confirm
  what the host is running, then stop only the
  desktop-owned host and its child resources. Cancellation leaves both app and
  host running. The session count can include idle sessions kept for another turn;
  the warning names open sessions without claiming they are executing turns.
  When this host is in a hub and another member can take one of its threads,
  the confirmation adds **Move threads first…**, which opens Prepare to shut
  down (above) instead of quitting; Cancel stays the default. The
  confirmation is an in-app dialog centred in a window, not a
  native sheet (maintainer request, 2026-12-10). The window asked is the
  focused one, else the main one, else the first ready one, and only a visible,
  un-minimised, enabled window is asked, and only while the app is active; otherwise, or when none
  answers within 2 seconds or the window stops responding, the native dialog
  with the same words and buttons appears instead. A window that closes, crashes
  or reloads while the question is open counts as Cancel, and no native dialog
  opens while an update restart or the system is quitting.
  Once the person confirms, quitting never waits on a person: a
  failed or stalled window-state save or host stop is logged rather than shown
  in an alert, and a fixed deadline ends the app (after force-stopping the
  managed server) if shutdown has not finished.
- The **⌘Q keyboard shortcut** needs a second press within 1.5 seconds while
  the setting "Press ⌘Q twice to quit" is on, which is its default; with it
  off, one press enters the guarded shutdown (maintainer request, 2026-11-12).
  The switch is in Settings › General under Quitting, shown only in the Mac
  app; the app starts guarded and learns the choice when settings load. The
  first press quits nothing and shows a short "Press ⌘Q again to quit Octant"
  message at the centre of the focused window (maintainer request, 2026-12-10):
  small, not modal, no buttons, outside the notice stack, and gone after the
  same 1.5 seconds; the second enters the guarded shutdown above
  unchanged, including its session confirmation. With no window open, the first
  press quits directly. Choosing Quit with the pointer skips the second-press
  guard, not the unsaved-edits check. A menu accelerator cannot tell a held key from a tap, so a
  double press stands in for hold-to-quit.

## Renderer startup and read budgets

The packaged desktop has a fixed, one-file launch bootstrap that imports only
launch-role admission. The host-owning main, Canvas prototype host, terminal
launcher, and Nightly client are separate fixed one-file runtimes and load only
after that role is selected; Stable does not ship the Nightly client, and
packaging refuses undeclared desktop JavaScript chunks. Canvas role admission
awaits its runtime load and pre-ready storage, scheme and Chromium-switch setup;
the runtime then schedules page startup after Electron ready without holding
entry evaluation open. The containment smoke exercises that same role-selecting
entry and separate runtime. After host admission,
Electron preconnects the renderer's loopback origin before constructing its
`BrowserWindow`. Menu-bar activity and fleet refresh then run beside window
preparation instead of delaying first paint; host readiness, bridge projection,
and window-authority registration remain required before renderer navigation.

The renderer defers code and styles used only by workspaces such as Browser
and Canvas until they open, and the sidebar's search results until the first
search. The embedded Browser page (its picture, accessibility mirror and text
input) loads when a page is first shown, and the paired-device control client
on its first call; a page that cannot load says so in its own slot, with
Retry. Shared shell controls keep their styles in the initial load. The command palette uses the Settings page labels from the shell.
Settings loads the full registry of controls and search terms when it opens.

The renderer's first load has a byte budget, recorded in
`scripts/initial-renderer-budget.json` and enforced by `bun run renderer:check`
in CI. The budget counts the static graph Vite loads for `index.html`: the main
entry is at most 1,551,242 B (1,515 KiB), the initial CSS at most 664,204 B
(649 KiB), and the initial JavaScript and CSS at most 1,149,626 B after gzip
level 6. A change that grows any measure past its budget fails. The budgets
are a fixed ceiling: a change that shrinks a measure leaves the recorded budget
as it is, and the bytes it frees stay as headroom any later change may use
(maintainer decision, 2026-12-09). Raising or lowering a budget is a maintainer
decision; the editable composer prompt that holds inline `@model` chips raised
it once (maintainer decision, 2026-11-23), its picker and chip loading on first
use. Before the workspace tree-shaking re-baseline, the maintainer also
approved an increase for video offer schemas that the window decodes for
Needs you (2026-11-22); the window now decodes an offer's envelope only, and a
kind's payload schema loads with its card, which lowered the gzip budget by the
1,991 B measured. The question card docked above the composer, with its
1-9 number keys, raised it again (maintainer decision, 2026-11-24), React 19.3.1, which the
phone's React Native needs and the workspace shares, raised it by its own size
(maintainer decision, 2026-11-25), and the
Settled thread state raised it by 1,592 B of main entry, 187 B of CSS and 358 B
gzipped (maintainer decision, 2026-11-24). On 2026-11-26 the gzip budget had 57 B left while several features waited to land, each already loading its own views on first use, and further cuts meant moving existing menus off the first load; the maintainer raised it once by 2,048 B so those features stop competing for the same few bytes. On 2026-11-28 the maintainer set it to the measured need of the pull requests then in flight, each measured on main when it lands: one questionnaire card for an agent's question set needed 460 B on main 9fe249043. The refreshed sidebar (title-first rows, the Working line, answers on a Needs-you row, the rail's numeral) costs about 2,400 B gzipped and needed 2,296 B of main's room on main 543c6a37f. The calmer thread and Home on top of it (the plain approval question with its well, the rounded composer, the plate) fit the gzip budget on main 241992d7c and bring the stylesheet to 648,454 B, 755 B over its budget. The scoped spring for a dialog, Settings' sheet and the sidebar's slide brings it to 648,743 B, 289 B more than main 316a47aba. The frosted desktop float under Glass, with its meta lifted to the secondary ink, brings it to 649,045 B, 302 B more than main 2cd2700a5 (maintainer decision, 2026-11-29, under the standing OK to set the budget to the measured need). Backing that frost out, since the packaged window did not draw it, together with the packaged-app polish that followed (clear start screens under Glass, the first-run groups, the square checkbox), brings it to 648,216 B, 829 B less than main caba1f91b, and the budget comes down to that measure. The second polish round brings it to 653,381 B, 5,165 B more than main 271c1ee69 (maintainer decision, 2026-11-29, under the standing OK to set the budget to the measured need): one row of controls under a start screen's box, the composer's typeaheads floating as menus with group labels and the model picker's worded Effort head (1,697 B); a calmer Code Home, filled word buttons, the Settings list's edge fade, carded Permissions rows and the start screen's glow (9 B); the window on the glass (798 B); and the cards above the composer as one native panel family, opaque with the strong edge under reduced transparency and increased contrast (2,653 B); and the start screens cleared under Glass without outranking their wash over a ground (8 B). The final polish round brings it to 657,158 B, 3,777 B more than main fb425f1e6 (maintainer decision, 2026-11-29, under the standing OK to set the budget to the measured need): the compact question card, one question at a time or all at once (4,302 B); the thread surfaces, with the Environment panel's paths and icon action, the Agents card's names and the plan usage line's window names (523 B); the desktop page painted in macOS full screen (9 B); and the transcript and panes, whose dropped Review bar and shared card widths save 1,057 B. Settings, the tables and the wording changed no initial CSS. The cards above the composer made slightly see-through under Glass with no ground, with a notice opaque and strongly edged under reduced transparency and increased contrast like the other cards, bring it to 657,770 B, 612 B more than main 5e81ddcc9 (maintainer decision, 2026-11-29, under the standing OK to set the budget to the measured need). The start screen, thread and Settings polish (the message queue above the composer, one kind of section under a start screen's composer with frosted cards that follow Glass, status chips on its rows, and the Environment panel's rows) brings it to 663,347 B, 2,528 B more than main b719a17f1, which measured 660,819 B (maintainer decision, 2026-12-01); the main entry and the gzipped graph stay under their budgets. Navigator's own panel column, its round face and status dot on the icon rail, and the glass tokens Zen's panes use bring it to 664,354 B, 506 B over the 663,848 B main 948515278 records, after Navigator's waiting list, which brought the Board's stylesheet, and the panel's own rules moved to load with Navigator (maintainer decision, 2026-12-01). The sidebar's thread search field, with its key hint, its clear button, its text and its key, brings the CSS to 664,479 B and the gzipped graph to 1,158,343 B, 125 B and 1,187 B more than main 953be4e67, after the results, their styles and the code that builds them moved to load with the first search (maintainer decision, 2026-12-04). Pull requests, issues and Home on GitHub Enterprise hosts, which also load the release announcement and its notes only when they open, bring the main entry to 1,478,823 B and the gzipped graph to 1,149,792 B, 1,259 B and 483 B less than main 18c72947f, and those two budgets come down by the same amounts, to 1,552,633 B and 1,149,797 B; the CSS is unchanged. Coordinator playbooks moved the Workers panel's body off the first load, to load when **Workers** is first opened, and added the header's Playbooks button and the dialog's lazy load; against main a737c5917, which measured 1,478,823 B of main entry, 659,803 B of CSS and 1,149,792 B gzipped, they measure 1,477,432 B, 659,803 B and 1,149,635 B, so the main entry and gzip budgets come down by those 1,391 B and 157 B, to 1,551,242 B and 1,149,640 B; the CSS is unchanged (2026-12-09). Webhook automations' conditions, delivery log, payload placeholders and signing-secret card bring the main entry to 1,477,598 B, 166 B more than main c3a3c2629 and within its budget, for the launched-shell wiring that hands the Automations view its delivery log; the delivery-log, event-source and list, detail and history answer schemas now load with the lazy automation client, which brings the gzipped graph to 1,149,612 B, 14 B less than main's 1,149,626 B, and the gzip budget comes down by the same amount, to 1,149,626 B; the CSS is unchanged. The budgets are exact bytes with no margin for measurement noise, because the same
source measures identically on macOS and Linux with Bun 1.4.4.

The window build marks every `Schema` call pure and treats every workspace
package's `src` as free of import-time side effects, so the package barrels do
not pull whole files into a load that needs only one export; this re-baseline
(measured 2026-11-23) cut initial gzip by about 108 KiB, while more of the
remaining startup code now lands in the main entry. The rule applies to the
renderer build only — server and desktop bundles read `package.json` — and it
is a contract on the packages: a package module the window imports must not
run work at import time. Entry scripts that do, such as the CLI's, stay out of
the window's graph.

The sandbox restrictions notice and Settings share one poll per client and
scope while the document is visible. A successful change publishes the host's
snapshot immediately. An older in-flight read cannot replace it. The last
subscriber stops polling and cancels any outstanding read.

Chat navigation shares one in-flight read between timer and Machine invalidations,
with one pending follow-up for notices received during that read. Hidden windows
hold invalidations until visible. Reads have a ten-second deadline and are
cancelled when their controller is replaced or unmounted; failure keeps the last
authoritative facts. This bounds snapshot decoding as well as transport work
without delaying transcript frames or dropping the final navigation refresh.

## Human file editing

**Human file editing.** Work previews of ordinary UTF-8 text and Markdown use
the shared embedded editor and a Project-confined source read/save route for
a local window or a paired device (maintainer decision, 2026-11-12; not built yet:
today the route is local-window only). Full source, physical identity and revision are checked
independently of preview chunks; no agent or remote write authority is added.
Draft recovery remains on the client. Code keeps its authoritative file-helper
save path. [Workspace: File editing](#file-editing) owns
source restrictions, recovery, conflict comparison, reviewed workspace
replacements and selection-to-agent proposals.

## Renderer

**Renderer (`apps/web`).** One React application served to the desktop window
and to authenticated remote browsers alike. It talks to the server through
`@octant/client-runtime` and never holds authority of its own. In development
Vite serves it with hot reload; in a packaged build the server serves the
built assets. A paired browser mounts the remote shell rather than the desktop
workspace: the same Chat, Work, and Code thread workspaces, driven by the
ordinary product clients over `createRemoteProductFetch`, which carries each
request on the device session and never presents a window capability. The
desktop's window-bound sidebar, dock, and Settings are not served remotely;
a Code thread there opens its Files beside the thread instead, where a device
the host's own person paired at Full edits and saves as a window does and any
other session reads
([Workspace: Files in a paired browser](#files-in-a-paired-browser)).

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
`/api/shell/launch-session`; an exchange from any other origin, or with no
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
Requests that send the window capability set
`redirect: "error"` so a later hop cannot carry the header to an address the
parser never judged.

## Desktop notifications

A thread the person is not watching raises one notification per event, for six
reasons: a finished turn, an approval, a question, a due follow-up, a failed
turn and a usage-limit stop. The last two take the place of "Turn finished" for
the same thread, so one event makes one notification. Their words are fixed:
"Turn failed" and "Usage limit reached", with the thread title and, for a
limit, the time until the reset the host named. A notification never carries a
provider's error text, because a banner can show on a locked screen.

The host says a turn failed; the renderer never infers it. A thread's
navigation row reports a failed latest turn until a retry or a later turn
replaces it. Chat counts an attempt whose outcome is failed; Work counts a
failed turn unless a host restart cut it off (journaled failed with the
category interrupted, which Chat and Code call interrupted); Code counts a
failed provider turn. An interrupted, cancelled or completed turn, and a turn a
fork or branch copied from its source, report no failure; nor does a Chat
turn an edit replaced, even once the edit was rewound. A snoozed or put-away
thread raises neither stop. A Chat or Code stop raises only while the thread is
unread, as the "Turn finished" it replaces does; Work threads carry no read
state. Every row names its stop: the Chat attempt, or the Work or Code turn.
A retry or a later turn that stops again names a new one, so it is announced
even when no read saw the thread running in between. Each client remembers on
its own device which stop it last announced, or showed in the thread the
person was watching, per thread, so a standing stop is announced once per
client, not on every window load.

**Desktop notifications** in General decides how every notification reaches
the person on this device: **Banner**, **Sound**, **Banner and sound** or
**Off**. It is kept on this device only, never on the host. The desktop app
starts at Banner, which keeps every banner as it was: approvals and questions
carry the system sound, and the rest are quiet. A browser client starts at Off,
which shows nothing, as before. In a browser, choosing a mode with banners asks
the browser's permission from that click; the browser's own banners then show
while the page is not in front, one per thread, and the tab's icon carries the
waiting count the dock badge shows in the desktop app while the mode is not
Off. A newer banner for the same thread replaces the older one and still
alerts. A browser that refuses to construct a banner (Chrome on Android shows
them only from a service worker, which Octant does not register) is
remembered on that device, and the row says Banner shows nothing there while
Sound still works. Banner and sound, and Sound, play Octant's own two sounds, shipped with the
app (`apps/web/public/SOUNDS-LICENSE.txt`): one for a finished turn and one for
anything that needs the person. Each plays at most once per evaluation, whether
or not the window is in front, and a banner shown with them is shown silent, so
the system sound never plays on top. A browser plays sound only after the first
click or key press in the page. Off shows no banner, plays no sound and draws
no tab count.

**Show notices in the app**, off by default and kept on this device, shows an
event announced while the window is in front as a notice inside the window, in
the same fixed words, with **Open thread**, in place of a banner. It works in
every mode, Off included; the sounds still follow the mode. A finished turn's
notice leaves by itself; the others stay until dismissed, and opening the
thread any way closes its notices. The watched thread in a focused window is
never announced at all.

What each mode's first loaded thread list holds was already waiting when the
window loaded: it gets the banner an unfocused window always got, but no sound
and no notice, so a reload never chimes or stacks notices for a standing list.
Each mode sets its own baseline, so a mode whose first read failed and whose
retry loads later does not chime either.

No mode changes the Inbox, the dock badge, the jump, the sidebar's words or the
menu bar: they are not notifications, and a stop is not in them.

## Desktop menu bar

The menu bar is the closed-window fleet roster; the Inbox is the in-window list.
It prioritizes Open Octant, New task, and three compact sections: **Needs you**,
**Working**, and **Done since you looked**, at most six rows each. Empty
sections disappear. A row names the thread title, its mode, and its Project,
and choosing it opens and focuses that thread in the main window, opening the
window first when none is open. Local host contains status, browser access,
applicable lifecycle controls, and redacted diagnostics; Quit Octant retains
the existing active-work confirmation. The text beside the glyph is `!` while
the host itself needs attention (provider readiness, a lost host), otherwise the
count of threads that need the person. The status line and the diagnostics say
why in plain words ("A provider needs setup (Settings › Providers)", "A provider
stopped during a task", "The host did not answer"), from a category the host's
health answer carries; that answer is unauthenticated, so it never names a
provider. A provider whose check is still running raises nothing.

The roster comes from the host, not from open windows, so it stays current with
every window closed. The shell registers its own local-window authority for the
menu bar with the desktop bridge secret it already holds, replaces it when the
host instance changes, and revokes it when the menu bar goes; it reads exactly
what any local window could. It polls `GET /api/fleet-activity` with the host
probe (every 2 s while a window is visible, 10 s otherwise). Every row names its
`activitySource`:

- **Needs you** is the pending-requests read
  ([pending requests across modes](approvals.md#pending-requests-and-turn-decisions)): a Work request or
  any turn decision is `journal`; a Code approval or question, or a Chat
  question, is `session`, the live provider session parked on it. Code reach is
  per bound window and the menu bar's own window binds no Code Project, so its
  Code rows are the requests and decisions each local window with a persisted
  Code binding could answer, read once per distinct binding since what a window
  can answer depends only on what it binds; a Code Project no local window
  binds stays out. A
  waiting subagent, the agent's own approval, and a Work agent's own question
  are read the same way. The
  menu bar's window binds no Project, so its Work and Code rows for them are the
  waits that each saved local window with a Work or Code Project binding could
  open, whether or not that window is open now; a window bound to no Project
  adds none. A Chat thread's own approval is listed for any local window. Each parent is one needs-you
  row whose `activitySource` is `session`, and like every fleet row it carries
  the thread title, mode, Project name, state, and time, never the request
  text, the child's task, or its role. A thread that is both waiting and
  running is listed once, as needs you.
- **Working** is each mode's own navigation run state, the journaled fold the
  sidebar and board already use, so it is `journal`.
- **Done since you looked** is the one state the host cannot know, because only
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

Each row's tooltip names its source ("read from the journal", "read from the
live session"). The menu bar raises no notifications; banners and the dock badge
stay with the renderer's attention signals. The dock badge counts the threads
that need the person (as the Inbox does), never a finished turn. Windows report only which thread
they show, which clears that thread's done row and tells the shell the window
can open a thread it is asked for. The read is answered to a local window or
a paired device, like pending requests (maintainer decision, 2026-11-12; not built
yet: today both are local-window only). Titles never enter the public health response or redacted
diagnostics. Separately managed hosts retain their existing lifecycle
restrictions. Nothing here writes provider MCP or hook configuration.

Chromium's developer tools (View › Toggle Developer Tools and Reload, and their
shortcut) stay in development builds and in packaged Preview and candidate
builds, and are hidden in a packaged stable release, decided by the build's
version (maintainer decision, 2026-11-06). Octant Nightly hides them whenever
it is packaged.

View leads with **Show or hide the sidebar**, **Show or hide the terminal** and
**Show or hide Environment**, then zoom and Full Screen (maintainer request,
2026-11-29; until then View held only zoom and Full Screen). Each sends one
fixed command id to the focused window, which runs its own action: the sidebar
chord's, and the Terminal and Environment tool buttons of the focused pane, so
the menu reaches nothing a window could not already do. The sidebar and the
terminal have chords, and the menu shows the ones the window reports from
Settings › Keybindings (`Mod+\` and `Mod+J` by default); Environment has none,
so its item carries none. The menu shows a chord without registering it, so
only the window's own listener runs it and the action never runs twice: on
Windows and Linux a registered menu accelerator can fire beside the page's
listener. The View menu's Actual Size, Zoom In and Zoom Out zoom Octant's
window; while a Browser page has the keyboard, the page takes their chords
and zooms itself instead ([Browser toolbar](#browser-toolbar)).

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

A Work or Code thread started without a chosen Project lands in the mode's
**default Project**: the host provisions `<default folder>/Work` or
`<default folder>/Code` on first use, binds it as an ordinary Project marked
`origin: "default-folder"`, and reuses it after. The default folder is the
`defaultFolder` shell setting (`~/Octant` unless changed, always inside the
user's home, and stored by its real path when chosen; see
[host reads of a bound root](code-worktrees.md#host-reads-of-a-bound-root)), and artifact files
mirror under its `Artifacts` subfolder until a mirror setting says otherwise. It sits at the top of home rather than in
`~/Documents`, which macOS guards with a privacy prompt. Work always offers its
default Project. Code has one choice, the `requireGitRepository` setting ("Code
needs a Git repository", off by default; maintainer decision, 2026-12-07). Off, a Code thread may start in a
folder that is not a repository on a `plain-folder` checkout whose head is
`none`, and that includes the Code default Project; every Git-backed feature
reports itself unavailable there rather than inventing a revision. On, both are
refused.

The default-folder wire value preserves the host's native absolute spelling:
POSIX paths or Windows drive-absolute paths. Drive-relative paths, UNC/device
namespaces and NUL bytes are refused. Decoding a path does not admit filesystem
access: the host still checks its own native absolute form, resolves the actual
ancestors and enforces the existing inside-home rule. A Windows value received
on another platform is not reinterpreted as a local folder.

The default folder used to be `~/Documents/Octant`, and threads without a
Project in Code had a separate `allowDefaultFolderThreads` switch beside the Git
requirement. A stored folder is kept, so an install that stored
`~/Documents/Octant` keeps it; only an install that never stored one follows
the new default. A window saves shell settings whole, filled-in folder
included, so in practice any install that saved a setting while the old default
was in effect stored it. Default Projects already bound under the old folder
stay ordinary Projects with their threads, and a changed folder creates a new
default Project beside them. Settings, journal events, and update commands that
still carry `allowDefaultFolderThreads` decode, and the switch is dropped: the
Git requirement each install stored is the one choice it keeps. The host only
ever stored that switch on with Git not required, so on-and-on never existed;
an install that had Git off and the switch off now also offers the Code
default Project, which is the one combination the single choice cannot keep.

### Scratch folders

A thread started with **No project** runs in a **scratch folder**: a new folder
the host makes for that one thread, bound as a Work Project marked
`origin: "scratch"`. The command is `create-scratch-project` (a title, no
path); it journals the existing `project.created@1`. The thread is an ordinary
Work thread rooted at its folder: the same file and shell tools at its level and
nothing wider. Git branch, worktree and diff controls stay hidden for it, and
lists group these threads under the one **No Project** row rather than offering
their folders where real Projects are. Existing threads in the default Work
Project stay where they are; `ensure-default-project` is unchanged.

- **Where.** `~/.octant/scratch/<date>-<slug>-<id>` on macOS and Linux while
  the data directory is the platform's usual one (maintainer decision,
  2026-12-09). A host whose data directory is elsewhere (a test or Nightly
  host) uses `<data directory>/scratch-folders` instead, so it never writes
  into the person's home; the desktop passes `OCTANT_DATA_DIR` to every host,
  so the test is the directory, not the variable. Never `<data
directory>/scratch`, which Chat empties. Windows is designed, not built (see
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
  hub-introduced session), never from an agent (whose tools name no one) or a
  routine, and journals paired-device actions with the device as actor. Both
  protect the hard line "Authority is checked on the host before any side
  effect; a phone or web client never exceeds what the person allowed on the
  host" ([architecture](../architecture.md#hard-lines)): a linked or shared
  root, or a folder an agent made itself, would bind a folder nobody chose.
  On the phone, New thread in Work mode offers **No project** for host-person
  sessions (calling `create-scratch-project`), scratch-Project Work threads
  group under **No Project** while staying hidden from Project pickers, and
  thread actions offer **Turn into project** (`promote-scratch-project`).
  Work switched off refuses, as for any Work Project. A scratch root inside a
  Git repository protects no hard line, so only Strict (Work's Settings
  default) refuses it; otherwise the thread starts and the result carries a
  warning New thread shows. A folder an agent replaced with a symbolic link
  is refused at the next turn, as for every bound root
  ([Thread lifecycle](thread-lifecycle.md#mode-and-capability-invariants)).
- **Turn into project.** `promote-scratch-project` turns the Project into an
  ordinary Work Project where it stands: the folder, binding, threads, trust,
  hooks and access stay; the scratch mark goes and the Project takes the new
  name, journaled as `project.scratch-promoted@1`. With **Initialise Git** the
  host runs `git init` in the bound folder first and journals nothing if that
  fails. The Project and its threads stay Work (kinds never convert); the
  window then turns the Project's Developer tools on so Git panels show.
- **Retention.** Deleting the thread leaves its folder. The person's worktree
  cleanup choices for inactivity and settled threads (off by default) also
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
  counting the rest. Relinking a scratch
  Project drops its scratch mark, as Turn into project does, since a folder
  the person chose is never the host's to remove; a promoted Project is never
  a candidate. The number of scratch folders is not capped.

Code task creation accepts a plain-folder checkout when the server admits it under
Code settings. The renderer preserves its proposed branch as delivery intent without
claiming a checked-out branch; detached Git checkouts remain refused. Git-dependent
actions continue to report unavailable for plain folders.

## Project scaffolds and colour

A **project scaffold** is a curated catalog entry with a pinned generator, run
as an ordinary approval-gated Code operation. A moving version fails to
decode. The host composes the command line from the catalog record and one
directory name; an entry adds no flag, path, or shell fragment. The directory
is one segment with no separators, traversal, leading dot, or leading `-`, and
an existing name refuses the run. Plan refuses a scaffold. It runs confined
with network allowed, caches in a private directory, installs no
dependencies, and is never reported created unless it exits cleanly.

Every Project, in any mode, may carry one optional **colour**: a theme palette
role (red, orange, yellow, green, teal, blue, purple, or pink) the person picks
as the Project's identity. It lives on the Project record and is journaled as
`project.color-changed@1`, so every client sees the same colour. Absent means no
colour was picked and reads as a neutral mark; older Projects and events replay
without it. `change-project-color` carries the role, or `null` to clear it, and
follows the same rules as a rename: an archived Project refuses it, and a change
that would leave the colour as it is journals nothing. The colour grants no
authority and carries no status.

## Projects with several folders

A Work or Code Project has one **main folder** (its bound root) and any
number of **extra folders** the person adds, up to 16 (maintainer decision,
2026-10-31). An extra folder gets the same access as the main folder at each
thread's [guardrail level](approvals.md#guardrail-levels-and-strict). New tasks may choose an approved working folder; Code checkouts and Git remain bound to their own checkout. Built.

- **Adding and removing.** Only a person adds or removes one, from the
  Project page's folders card. Add folder… opens the native folder picker on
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
  The provider, terminal default, saved actions and new Work artifacts use this
  choice. The composer and Environment show it. The choice is immutable for that
  task, including its subdirectory; a different choice starts a new task. Existing
  threads without an identity retain their main-folder/checkout interpretation and
  their existing relative-directory control. This avoids resuming a retained native
  session against a different root. Missing, removed, relinked or replaced working
  folders refuse rather than redirect output. A running turn checks its selected
  identity and physical directory until settlement and cancels on revocation.
  An extra working folder is shared, including for a child worktree. Code Git,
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
  removed. A Chat Project has no folders.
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
  so each Work and Code turn carries an instruction naming the extra folders
  by absolute path and saying that commands, Git and checkouts start in the
  main folder.
- **Code.** A Code Project's main folder may be a Git repository or a plain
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
  Multi-repository Code threads work both on current checkouts and in linked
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
  submodule listing (state and commit pointer diff; committing and pushing
  inside submodules stay deferred).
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
  clear explanation; Settings › Code › Worktrees lists archived worktree sets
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
  in a Code thread. Work task actions and new terminals use their task folder;
  Project-level actions without a task use the main folder. The action's directory is relative to that
  folder. Explicit picks accept only the main folder or an extra folder the
  Project record lists, compared as the exact path. See the Project actions
  rule under [Security and authority](../architecture.md#security-and-authority). Every Project terminal
  binds all of the Project's folders that exist like the main folder, so the
  shell can move between them; the pick only chooses where it starts. The
  header's action buttons offer the pick
  once a Project has an extra folder. A Code thread's terminal binds every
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
- **Work files.** A path relative to the main folder is always the main
  folder's; a file in an extra folder is named by its absolute path, and the
  host honours an absolute path only inside one of the Project's current
  extra folders, never anywhere else. The Work Files listing walks the main
  folder and then each extra folder under the same confinement and bounds,
  names an extra folder's entries by absolute path, and opens one through a
  preview token that resolves to that folder. The Work overview's folder
  list adds each extra folder's top level after the main folder's, sharing
  the item limit and naming each by its last component, so it carries no
  host path. A turn's record of the files that changed while it ran watches
  every folder the same way, so a file written in an extra folder lists as
  Work's own. An artifact the host creates for a Work thread takes a name with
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
  Code picker offers those files by absolute path. Code search walks the
  checkout and then each extra folder under the shared budgets, and a match
  there carries its folder; choosing it opens the file in the editor by the
  folder's path joined to the match's.

## Zen assistant tool

Zen's assistant arranges the Zen space in front of its window through one
family, `octant_zen`, offered only to the Chat thread bound as that space's
assistant on that window ([Workspace]()); no other thread,
and no other window's space, is reachable through it.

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
  component allowed in every mode) that is on by default. While it is off, the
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

- **Project terminals.** A person may open a terminal for a Code Project with
  no thread. It is the person's shell, not an agent's: no provider, tool call,
  AgentRun, or thread can address it, read its output, or type into it, and
  nothing it prints enters a prompt. An active Work or Code Project has one.
  A Work window shows a local Work Project's terminal whatever its
  **Developer tools** switch says, in the dock's Terminal tool and in Zen's
  This Project: a terminal is the person's own surface, and the switch grants
  no authority (maintainer decision, 2026-12-07). The Terminal tool starts the
  shell when it opens, in the Work thread's folder, and keeps it while the
  person looks at another tool and across a reload: the window remembers each
  tab's shell for this sitting by Project, thread and tab, from the moment it
  asks for it rather than when the host answers, and reattaches it while the
  host still lists it running. A shell starts only on the person's own act in
  this sitting: opening or adding the tab, bringing it forward, or pressing
  **Start terminal**. A tab the layout restored starts none, even shown in
  front, until one of those; it still reattaches a shell the host lists. A
  list that did not come back is neither read as an ended shell nor replaced:
  the tab says so and offers **Try again**. Moving the tool to the bottom
  panel and back keeps its shell and output. Closing the tab, beside the
  thread or in the bottom panel, stops the shell, asking first while a
  program runs in it, as every Work Terminal's close does, by its button, its
  menu, `Mod+W` or the tool's close. The shell holds only while its thread stays active, unmarked Done
  and at the folder, level and provider it started with; an archive, a Done
  mark or a delete ends it, and a rename or a model switch does not. A server Work Project instead uses the explicit
  person-operated SSH terminal in its bound Settings row, offered whatever
  the Developer tools switch says outside Strict and only with it on under
  Strict, which then holds throughout the shell's lifetime (maintainer
  decision, 2026-12-08); its Full remote posture and exact
  window/registry/binding checks are owned by
  [Server Projects](server-projects.md#threads). It confers no task
  authority and a closed SSH session is not proof all remote programs ended.
  Chat has no root. A local shell runs at the
  Project's bound root at its current binding revision (the Project's own
  folder, never a thread's managed worktree) through the same confinement a
  Code thread's terminal gets, with its own shell state and no credential
  references. Only the person, at a local window whose workspace holds that
  Work or Code Project or at a paired device that reaches it, may start, attach to, type into, resize, or stop it. That is the
  user-initiated terminal the Code policy already lets a local person open in
  an approval-gated thread without a prompt, so it asks for none and reaches no
  further than that thread's terminal. A paired device uses it as the local
  person does (maintainer decision, 2026-11-12). Built: a device that acts as
  the person ([Paired devices act as the person](remote-client-authority.md#remote-client-authority-and-pairing))
  starts, attaches to, types into, resizes, reads and stops a shell in a
  local Work or Code Project it reaches. Its start is journaled with the
  device as actor, and the host ends it as `authority-revoked` once the
  device that opened it is revoked, signed out or expired, whoever else is
  showing it: when the revoke commits to the journal, at the next command on
  the shell, or at a check every 15 seconds. A device going quiet does not
  end its shell, so a command started from a phone keeps running after the
  phone locks (maintainer decision, 2026-11-30). _Rationale:_ this replaces
  the rule that ended a device's shell as `transport-lost` after a minute
  with no command from it. Ending it a minute after the last attached device
  went quiet was considered and rejected, because a command started from the
  phone would still end when the phone locks. A shell left running is never
  out of reach: the person picks it up or stops it from any of their windows
  and devices. Worktree setup stays at a window. The host answers a Full
  host-person device's saved-action run and its shell in a server Project as it
  answers a window's, and the paired browser's Project tools surfaces both
  (Work Projects only when Developer tools are enabled; restricted, read-only,
  and hub-introduced sessions are refused). A device the hub's
  roster introduced is refused: a remote Code terminal is gated as an agent,
  and a Project terminal has no thread to hold that approval.
  **Picking a shell up** (maintainer decisions, 2026-11-30; built). A plain
  shell the person opened in a local Project can be continued from another
  of their windows or devices. The `list-running` command tells a local
  window that holds the Project, or a device that acts as the person, the
  Project's running shells, each with where it was opened: the asker itself,
  a window on the computer, or a paired device by the name the host holds
  for it. Either may then attach to one, read its bounded recent output,
  type into it, resize it and stop it. Nobody else is told of a shell or
  reaches one: a device below Full, a hub member that is not an owner
  device, and an agent grant are refused as before, and no window or device
  learns of or reaches a shell of a Project it cannot open. A device session
  that is no longer current picks nothing up. A saved action's run, a
  provider program's terminal and a login on a server (a server Project's
  shell) stay with the window or device that opened them and are named to
  no other. One of those that a device opened still ends as `transport-lost`
  after a minute with no command from that device: only the session that
  opened it reaches it, so without that rule it would run on with nobody
  able to read it or stop it. A shell shown in several places is the size of
  whoever typed into it last: a `resize` from a window or device that is
  only watching is remembered and applied when it types. Every view of a
  shell answers a program's questions to the terminal by itself (where the
  cursor is, which terminal this is, a colour, focus). The host sends the
  shell only the answer of whoever typed last and never counts an answer as
  typing, so a program gets one answer and a view that only watches does not
  take the size by answering. A view that draws a shell's past output
  (picking it up, or a card back in its slot) answers none of the questions
  in it: they were asked of whoever watched then, and the view drawing them
  may be the one that typed last. The one exception is the opening of a
  shell that view just started, which may still be waiting on its answers
  (fish waits about two seconds to learn which terminal it has); it is
  answered once. A stop is journaled with whoever
  stopped the shell as actor, and every other end with whoever opened it.
  Each client lists the running shells in its terminal tool, with no screen
  of their own: under This Project in Zen's Add terminal on the desktop, in
  the paired browser's Project tools, and in the phone's terminal sheet.
  Closing the phone's sheet or the paired browser's panel stops no shell,
  one it opened included, so a command started there outlives the view;
  every view of a shell has Stop terminal, and the shell stays in the list
  to pick up or stop (maintainer decision, 2026-12-01). A start whose shell
  opened only after the sheet or panel had gone is still stopped, because
  the person never saw it. A window's Quick tools panel still stops a shell
  it started when the panel closes, and a Zen card never stops its shell on
  close. The shell runs under the posture a new thread
  in the Project starts with, approval-gated or Full access where a Code
  Project remembers it (a Work Project's terminal is approval-gated); Plan never applies, because nothing plans in it. Built: outside Strict the terminal runs unconfined, a Work Project's included, read at each start from the task's Strict value for a terminal opened for a Work task, else the Project's (its own default, else its mode's Settings default); a terminal on a Plan checkout stays read-only ([Octant adds no restrictions of its own unless Strict is on](approvals.md#approval-policies)). Who is
  asking, the Project, and the binding revision are checked before every
  command, and a shell that cannot be picked up answers only the window or
  device session that opened it. Its lifecycle is journaled on its own
  `project-terminal` aggregate (`code.project-terminal-started@1`,
  `code.project-terminal-ended@1`); its output stays in the host's bounded
  in-memory transcript and is never journaled, because it belongs to no
  thread's record. Archiving the Project or relinking its root ends every one of
  its terminals as `authority-revoked` at once, and a command that finds the
  Project inactive or rebound ends the terminal the same way. A host restart
  ends a terminal still recorded as running as `host-restarted`, since its
  process did not survive.
- **Provider terminals.** A Code thread's `start-terminal`, and a Work task's
  Project terminal `start` (with its `workThreadId`), may ask for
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
  [Provider runtimes](provider-runtimes.md#the-home-an-acp-agent-runs-on)),
  with its host sign-in folder's variables, and no API key. A Work task's start journals `program: "provider"` on
  `code.project-terminal-started@1` (optional; absent is a shell), and a Zen
  card pinned for it records the same, with the program's name, from the
  host's answer. A Work task's runs
  by the same rule below in mode `work`, at the task's own level rather than
  the Full access a plain Project terminal takes outside Strict. It runs the
  way the thread's turns do (maintainer decision, 2026-11-21): where a turn
  runs without Octant's sandbox (`providerHoldsLevelWithoutSandbox`: Work or
  Code outside Strict, outside Plan, with no kept Full-access sandbox and no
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
  reach the provider past Octant's approvals (a Work task's is a Project
  terminal, which already admits only the person). Plan, a Project on a
  server, a Browser grant, a Project terminal with no Work task, and a
  provider with no program are refused. Its output follows
  the thread terminal's replay path and never enters the conversation,
  transcript or usage ([Workspace: provider terminal]()).

## Terminal output and shell configuration

- **Terminal output paths.** A Code thread terminal's output reaches a window by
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
  Code thread's terminal a plain click opens it in the Files tab, through the
  same host resolution as a reply's cited file. In a Project terminal, a Work
  window's Terminal tool among them, a plain click opens it in the person's
  editor where the window can launch one (the desktop app); otherwise a local
  Work Project's path opens in Work's own file preview. `Mod`+click opens the
  editor from any terminal, a Code thread's included, except a thread on a
  server, whose files the desktop's editor cannot reach: there it opens the
  thread's Files tab too. A relative path is read
  from the folder its shell started in: a Code thread's working directory
  inside its checkout, or the extra folder a restart picked; a Project
  terminal's main or extra folder. The renderer never names a root: a Code
  thread's pane puts the thread's working directory before the path and names
  the thread, whose checkout the host resolves; a Project terminal names the
  Project and itself, and the host answers with the folder that shell started
  in, only for a shell the window reaches, otherwise the Project's main
  folder. A path that opens nothing (missing, or in a place with no file view,
  such as a server Work Project, whose previews are not built) says why in
  one line under the output.

  _Where a path may lead._ Outside Strict a printed path opens wherever it
  points on the host, inside the Project or not, for the host's own person: a
  stack trace names files in libraries and toolchains, and the terminal
  Octant follows opens any printed path the same way (maintainer decision,
  2026-12-08). The editor opens any existing file or folder; a Code thread's
  Files tab shows a file outside the checkout read-only, as it does a reply's
  cited file, and only to the host's own person; Work's file preview follows
  the same rule as far as it can show a file, which is the Project's folder
  alone, so a path outside it says that instead. Under Strict every route
  keeps the path inside the folders the terminal is bound to (the checkout or
  Project folder, the Project's extra folders, and the folder the host
  started the shell in as the host recorded it, never as a window names it,
  such as a Work task's own worktree or a checkout's working root), judged
  after following
  symbolic links, so a link inside the Project that points out of it is
  refused too. The host decides, from the Strict value of the thread, or of
  the Project for a Project terminal, read when the click arrives: the
  editor's route (`/api/desktop/terminal-path-target`, reached only by the
  desktop over its own bridge, never by an agent, helper, plugin or paired
  device) answers the real path to open or a refusal, and the desktop opens
  only that path; the Files tab's route refuses with "Strict is on" (a
  reply's cited file outside the thread's folders is refused under Strict by
  the same route, since a caller cannot prove where a path came from); Work's
  preview (`GET /api/work/files/printed-path`) answers a preview token, never
  a path, and tells a server Project's "no preview" only to the host's own
  person. A server Project's path never opens in the desktop's editor: its
  files are on the server.

  _What opens it._ A file or folder link opens in the person's editor: the
  first one installed in Settings › Open in applications, passing over a
  terminal app or the file manager listed before it, so a person whose first
  choice is a terminal app still gets their editor and never a refusal. A
  link never opens in a terminal app, because a terminal app handed an
  executable file runs it, and a click opens what the output names; it never
  runs it. This holds back nothing the terminal Octant follows allows (it
  offers editors and the file manager), so it needs no hard line. The launch
  passes the absolute path as one argument with no shell, so a path never
  reads as an option (it always starts with `/`), and the program is the
  person's chosen editor, never one the printed text names.

  An OSC 8 hyperlink opens by the same rule: an `http` or `https` target as an address, a `file:` target on this
  computer as a path, and any other target is not a link. It shows its target
  under the pointer when that differs from its text, and opens with no
  confirmation, as a person's own terminal does (maintainer decisions,
  2026-12-07 and 2026-12-08).

- **Terminal shell configuration.** On Windows a terminal opens the shell
  Settings › Code › Terminal shell names, only at Full access (the
  [Windows sequence](windows-platform.md#windows-sequence), step 3). On macOS a thread or Project terminal is
  the person's login shell (`-l`), and its read roots add, read-only and only
  where they exist, the shell's rc and login files, the framework trees they
  source, and the tool homes PATH points into, each listed in
  `apps/server/src/code/terminalProcessPort.ts`. The rest of the home stays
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
  grant; adding one is a change to the list under this rule. On Linux the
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
