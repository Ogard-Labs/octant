# Workspace presentation

This specification owns how workspace screens and tools look and behave at the
shell layer: the shell grid and thread header, content tabs, sidebar, icon
rail, right dock and bottom panel, side panel tabs, Environment, Browser
toolbar, Board, Zen, Review, What's new, guided tour, keybindings, terminal
actions, scrollbars, and quitting. Shared foundations, components, and patterns
live in [DESIGN.md](../../DESIGN.md); workspace navigation and authority live
in [Workspace](workspace.md); tool lifecycles live in
[Workspace tool lifecycles](workspace-tool-lifecycles.md).

## Shell grid and thread header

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
[Tool lifecycles](workspace-tool-lifecycles.md)). The Project actions stand in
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

## Content tabs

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
follow the [side panel recipe](#side-panel-tabs). Close controls retain their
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

## Sidebar

The app has three server-enforced modes—Chat, Work, and Code—shown as two:
**Work**, which lists Chat and Work threads together and whose new-thread
composer opens with a Chat / In a folder switch in its context tray, and
**Code**. Work reopens on the kind last used. The sidebar header offers a
conversation icon for Work and a code icon for Code, or just a label when
only one is enabled. With the sidebar hidden the command palette still
switches modes. The dropdown style stands in the same row
as the sidebar's title: the mode's name at the large step (`--oct-text-lg`) in
strong ink at 500, then its chevron, and its menu drops from the name's start.
A tooltip names the mode on hover and keyboard focus; the label is clipped
from view and stays the button's accessible name. The active mode carries
`aria-current="page"` and a fill plus hairline, not colour alone. The fill is
the primary text at 12%, one step over the tray's 6%: the selection role drew
as the tray itself (1.01:1 in light). With one mode enabled the remote client
also shows a single label. Settings still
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
[workspace navigation rule](workspace.md#navigation-and-projects).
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
[Workspace](workspace.md#navigation-and-projects). A Work Project other than the default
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

**Coordinators filter.** Code’s Project view filters include **Coordinators**
in every list arrangement. It narrows only the Code sidebar rows across
Projects to coordinators and their already visible workers, respecting each
Project’s **Show workers** choice. The Project conversation stays outside the
list. Clear the checkbox or choose **Reset filters**, even with no matches.
The window remembers the preference across reloads and mode changes. The
filter leaves the open page, Home, the board, search, Needs you, Inbox and
all creation actions alone. See [Coordinators](workspace.md#coordinators).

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

**Sidebar thread folders (opt-in, Experimental).** When **Settings › Sidebar ›
Thread folders** is off (the default), the sidebar arrangement menu omits
**Folders**, any previously stored `"folders"` choice falls back to **Status**,
and the sidebar makes no folder requests. When enabled, choosing **Folders**
groups open threads per mode across Projects while keeping **Pinned** on top,
the **Working** dock and **Settled** shelf fixed at the foot, and unfiled
threads under **Not in a folder**. Every folder row reuses the standard thread
row component unchanged, and folders longer than eight rows fold behind **Show
more (n)**. A collapsed folder header shows its mark (curated icon, emoji, or
monogram) tinted from the semantic palette tokens, its name, its thread count, a
needs-you indicator when any thread inside needs attention, and a working
spinner when any thread inside is working (while the working thread itself stays
in the Working dock). With no folders yet, an empty state explains the feature
and offers **Ask an agent to organize** and **New folder**. Each folder offers a
Customize dialog (near-solid surface, no `backdrop-filter`, semantic token
colours, Icon / Emoji / Monogram), a menu (Pin folder, Rename, Customize,
_Collect new threads_ with live match preview before saving, _Add related
threads_ confirmation-gated, Move up / Move down, and non-destructive Delete),
and drag-and-drop filing into folders or out to _Not in a folder_. Pending agent
groupings appear as an **Organize into folders** proposal card with **Approve**,
**Edit groups** (untick or move threads and rename folders before approving),
and **Dismiss**, followed by an **Undo** action after approval. Full keyboard
access covers Left/Right to collapse and expand folders, Up/Down across folders
and threads, Shift+F10 or ContextMenu for the folder menu, F2 to rename,
Alt+ArrowUp / Alt+ArrowDown to reorder folders, Delete to delete a folder
non-destructively, and **Move to folder…** in the thread row menu.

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
([Find in a thread](workspace.md#find-in-a-thread-and-a-new-thread-from-a-selection)), and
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

## Icon rail and window controls

**Window controls.** Hide sidebar (Show sidebar while it is hidden), Back
and Forward are one
group named "Window controls" at the window's top-left corner. The
window places them, not the sidebar, the rail or the sheet, so they stand at one
place whatever those are doing and under every Icon rail choice: after the window
buttons on a Mac window, and at the window's inset where there are none (macOS full
screen, Windows, Linux, a browser). While the sidebar is hidden, Search
and New thread follow Forward. Search opens the thread search overlay. The
Code split button keeps New coordinator in its menu in both layouts. While Zen needs recovery, **Recover Zen** is the group's last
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
sidebar is hidden. It is one rail in both states: as wide (46px,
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
outlined at icon size in the icons' muted ink, on the rail's own 32px squircle face; a
context menu on a pinned one unpins it. The Activity feed is not a rail place: it is one of the list's three
arrangements, chosen on the list itself, and its rail button changed how the
list was drawn while looking like a page (and opened a hidden sidebar to do it;
maintainer request, 2026-11-25). The sidebar keeps its compact head (the mode
switch and Search on Row 1, the full-width borderless New thread action row on
Row 2, and custom Project views in the scope slot when saved; with no custom
views, the quiet Projects section header carries Collapse/Expand all, Sort &
Filter, and Add folder inline,
[DESIGN.md: Window frame](../../DESIGN.md#window-frame)) and the threads; its
profile row is not drawn beside the rail, whose account face is the same
control, so nothing is offered twice. Rail icons are the family's 20px drawings shown 1:1 on a 32px rounded-square face (`--oct-radius-sm`; a Project's own icon at 16px, its initial in a 20px outline),
Regular at rest and Filled when selected, larger than the 16px of a row's icon,
which has a label beside it. The button is its face, and faces sit 4px apart,
36px from one destination to the next. A
selected place keeps its glyph and takes the borderless
face fill and strong ink; an unread/waiting count shows as a 6px accent dot tucked cleanly inside the face's
upper trailing corner (`top: 4px; right: 4px`, with no opaque ground cutout ring so hovered and selected faces stay clean), while the exact count stays in the accessible name and hover tooltip beside the rail. Destinations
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
32px face. Its accessible name is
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

The ring stands round the account face, flush with the face's own 32px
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
Show sidebar, Back, Forward, Search and New thread are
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

## Right dock and bottom panel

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
the computer row (or the Where caption when no computer is shown), each a 28px control with a 16px glyph, and the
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
one). The first section, named "Where", does not fold. It carries the thread's place as rows:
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
[Tool lifecycles](workspace-tool-lifecycles.md)).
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

## Side panel tabs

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
Code thread in view. A tab wears the pane tab's visual recipe
([Content tabs](#content-tabs)): 28px with the control corner, the tool's icon,
its name truncating with an ellipsis only when space is genuinely tight, sizing
naturally (`flex: 0 1 auto`, up to 200px, with inactive tabs yielding before the
active tab), transparent at rest, a hover wash, the selected wash with a hairline
edge in front, and a close that shows on the tab in front, on hover and on focus
by opacity alone in 32px of reserved padding so labels never shift.
In a wide panel with up to three tools the tabs share a minimum width, up to
160px each. A short divider separates neighbouring idle tabs. The selected
label carries medium weight and the icon alone takes the theme accent in
Colour. A matching shortcut in Environment (View changes for Review, or
Agents) marks that same selection with `aria-current` and the same icon ink.
In a split only the selected tool gets this cue. Mono keeps both icons neutral.
The bar is the panel's top row, on the thread header's line and as tall, with
no fill and no rule of its own, and it runs to the sheet's edge, where nothing
stands any more. On a Mac its empty run moves the window, as the header's
does, while the tabs, their closes and the + take a press. The tabs are a
tablist named "Side panel" with one Tab stop: the arrows, Home and End move
between tabs and bring one to the front, and a tab that does not fit scrolls
into view as it is chosen or the panel narrows. With no tool open the bar holds the + at the start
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
screen in a split), **Move to bottom panel**, **Minimize to picture-in-picture**
(Browser tab only), **Move tab left**, **Move tab
right**, and **Close <tab>**; the Browser's tab never offers **Move to bottom
panel**, its **Minimize to picture-in-picture** hides the Browser from the panel
without ending its session and shows the thread's live picture-in-picture card
immediately, and its **Close Browser** closes every page at once, with no question,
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
the bar). The row keeps its 32px height with Find, feedback or a notice open.
Only the page takes the remaining height. A page tab is 160px wide, shrinking
to 112px before the strip scrolls, with the page's favicon (the globe when it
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
(see [Tool lifecycles](workspace-tool-lifecycles.md)), no tab offers a place to the side. A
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

## Environment tool

Environment is opened from its button at the end of the thread's header and nowhere else, and
floats as a card over the stage's top-right corner (`308px` wide) rather than standing as a dock
column (see [Right dock and bottom panel](#right-dock-and-bottom-panel)). Inside the card,
content reads top to bottom as **five plain groups in work order**, separated by quiet `1px`
hairlines with no inner card boxes, no card outlines, and no outer folding sections (maintainer
decision, 2026-12-06). A group with nothing to show is omitted with its heading.

The card has no title row. Its name, "Environment", is its accessible name, and
its Pin and Close stand at the end of the first group's opening row, 28px ghost
icon buttons with 16px glyphs, each named and reached by Tab; over content with
no caption row they keep a row of their own at the card's top. The card wears
the in-page card's recipe (`--octant-float-glass`, one hairline outline,
`--oct-radius-lg`, no shadow and no blur; [Depth](../../DESIGN.md#depth)) wherever it
stands. Inset rules run between the same 16px content edges as the rows.
Captions and their readings share the meta size, with medium weight on the
caption. Floating, the thread's column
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

1. **Where** names what the thread works in. The computer name leads the group in
   a 32px row with Pin and Close. The local badge appears only when it adds
   information. Without a computer row the Where caption holds both controls.
   The group keeps its accessible name in either case. In the desktop app a Code thread's
   **Open in** follows the computer as a row of the list, not a bordered split button: its
   label opens the checkout in the application last chosen from its chevron (else the first
   detected one in Settings' order). The chevron ends on the content edge and its
   target reaches the panel edge. Both actions share a hover fill with a short
   divider. The menu lists every detected enabled application. Choosing one opens it and makes it the row's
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
     on its card). A hidden active Browser can show a live preview over the thread
     while its pages stay in the [side panel](#side-panel-tabs).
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
     percent). The figures use right-aligned tabular digits. A reported estimate
     carries ≈ and an accessible “Estimated” label. With used tokens but no named maximum it shows the used figure alone, with no
     percent and no meter; with nothing reported it is one meta line saying so, with no meter, no
     zero and no summary. The renderer never invents an estimate. A **Compact session** button sits at its foot where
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

## Browser toolbar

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
empty field and the profile icon. The page below lists recent pages and running
local servers when available. Recent pages pair a title and address with the
age at the trailing edge. With neither list the page centres **Start browser**.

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

## Board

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

## Zen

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

## File editors

File editors share a compact command toolbar and one Editor settings disclosure.
The primary Save and the unsaved/saving/error state stay visible above the
source; preferences are secondary. Source/preview switching retains selection
and undo, and a Markdown split stacks at narrow widths. Each source/preview
region owns its scrolling. Conflicts show a bounded disk-versus-draft comparison
with explicit keep-draft or discard actions. A selection proposal or replacement
review remains a separate disclosure above the editor, with its own before/after
comparison and an explicit apply action. Colors and typography come from the
existing editor projection and shared controls. Behavioral detail is in
[Workspace: File editing](workspace.md#file-editing).

## Pull requests and issues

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
together, bottom first, where the first of them would stand. Board cards,
details cards, and the Project's list in Environment intentionally omit extra
stack and host badges to keep high-density views readable (maintainer decision,
2026-12-11).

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

## Git history in Review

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

## Review layout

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

## What's new card and announcement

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
network. See [Release engineering: Updates](release-engineering.md#updates).

When a verified app update finishes downloading, its notice offers a direct
link to the Updates control; applying the update still requires an explicit
request from the person.

## Guided tour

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

## Mode-specific utility chrome

Chat admits only the Agents dock when helpers exist, it was explicitly requested,
or its tab is retained; see the [workspace rule](workspace-tool-lifecycles.md#subagents). It also admits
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

## Shell edge cases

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

## Readability and scroll containment

Activity group labels align with their thread titles at the same content inset.
Titles use primary text; project attribution uses secondary text and a separate
line with comfortable leading. Native document scrolling is clipped: Settings
occupies a fixed viewport while content and navigation scroll independently.
A terminal turn cannot present an unresolved tool call as still running; it
shows Unfinished unless the tool has its own recorded outcome. Usage resolves
known provider and task names locally, with original identifiers in tooltips.

## Sidebar operation progress

Sidebar operation progress and results stay visible until dismissed or replaced
by a later operation, rather than expiring while work is still running. The
compact notice has a keyboard-accessible Dismiss action. Export files remain in
downloads and hand-off documents remain in the dock; this single latest-result
surface is not a notification history or queue.

## Reserved keybindings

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

In Code, **New coordinator** defaults to `Mod+Alt+C`. **New thread** keeps
`Mod+N` in every mode. Both can be rebound.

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
layouts (Control+Alt+E types € on a German or Polish keyboard): there the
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

## Command palette and agent-page strip

The command palette groups results and shows a shortcut badge when a row maps to a user-bindable chord.

The Project browser's agent-page strip is one `OctantTabs` rail whose tabs hold
two lines (the page, then the thread that owns it, with an "Agent active"
badge). In a narrow dock it wraps onto further rows rather than scrolling, so
no tab hides past an edge.

## Terminal actions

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
is under [Links in terminal output](workspace.md#terminal-output-and-shell-configuration)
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

## Code editor and terminal scrollbars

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

## Keybinding conflicts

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

## Terminal keyboard exit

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

## Cycling between terminals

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

## Quitting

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
