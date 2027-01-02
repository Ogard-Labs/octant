# Workspace presentation

This specification owns how the workspace's screens and tools behave at the shell: panes, tabs, the
sidebar, the rail, the side and bottom panels, Environment, the Browser's controls, the Board, Zen,
pull requests, Review, What's new, the guided tour, keybindings, terminal actions and quitting. How
they look is in [DESIGN.md](../../DESIGN.md), and [what binds](../../DESIGN.md#what-binds) there
holds here. Navigation and authority are in [Workspace](workspace.md), and tool lifecycles in
[Workspace tool lifecycles](workspace-tool-lifecycles.md).

## Decided

**The sidebar**

- It [always stays](../../DESIGN.md#what-binds), with activity status and grouping, the Project tree and the saved Project views (2026-12-30).
- Its three views are called Activity, Projects and Groups, and are chosen on the list, not on the rail (2026-11-25, 2026-12-27).
- The search is a plain row that ends in the list's menu and New thread, and no heading row stands under it (maintainer request, 2026-12-31).
- The person's groups lead the list. A line runs from a group's arrow to each of its threads, which take two lines (maintainer request, 2026-12-31).
- A pinned thread has a pin on its row, under no heading. Working, Snoozed and Settled stand at the foot, each with its count and then its arrow (maintainer request, 2026-12-31).
- Working is one calm blue (maintainer request, 2026-12-31).
- Saved Project views stand as buttons, or as a dropdown for who prefers one (2026-12-26).
- A thread's row has three lines: its Project and state, its title, then its computer and linked work (2026-12-27). A thread at rest has one (2026-12-28).
- A row says its state once, with a mark and one word (2026-12-07, 2026-12-27), and how much work the thread carries (2026-11-26).
- Activity and Projects each have their own row layout, made in one editor that is the same from Settings and from the list (2026-11-29, 2026-12-20).
- The Project tree has two columns, marks and words. Only a folded heading shows an arrow at rest there (2026-12-30).
- The list's menu says what each choice is set to, and archived threads are easy to find there (2026-12-27).

**The rail and the window**

- The rail stays, with its icons and pinned Projects (2026-12-30). It holds places and no counters for thread states (2026-11-17, 2026-12-23), and the number that waits stands on Inbox (2026-12-26).
- Navigator and one account face stand at its foot, with plan usage as a ring, a button or neither (2026-12-07, 2026-12-09).
- When no other mark in the window can, Show sidebar says that something waits on the person (2026-12-26).
- A header names a thread's computer only when it is another one (2026-12-26).

**Beside the thread**

- The side panel has one bar of tabs, and splits only when the person asks (2026-12-05). It can be maximized over the thread (2026-12-10).
- Beside an open tool Environment floats over the thread, and its name, Pin and Close stay at the top (2026-12-27).
- A pull request or an issue in Environment has its title on up to two lines and its facts under it, what is merged or finished folds behind **Show N more**, and Previous agents stand open (2026-12-31). The Project's other pull requests stand apart from the thread's (2026-11-16).
- The Browser is one tab, with a row for its pages when there are two or more (2026-12-10), a **New page** button of its own (2026-12-20), and at most two pages side by side (2026-12-26). Its start page is filled with useful tiles (2026-12-26).

**Pages, Zen and news**

- Issues, Linear and Pull requests share one toolbar: search, **Filter** and **Sort** (2026-12-27).
- Zen is for following several threads. Its calm ground, pictures and timer are how it looks (2026-11-30). A sheet opens next to the key that opened it (2026-12-27).
- The What's new card is small and shows no version and no summary (2026-12-27).

## Shell grid and thread header

**Today:** the icon rail, the sidebar, then the stage, which holds the central
workspace (a thread, a board, a reader, a Project overview or Navigator) and the
optional right dock, with an optional bottom panel under it. Each column's header
is the stage's top row ([Window frame](../../DESIGN.md#window-frame)). A
conversation's header holds its Project and title, so the transcript does not
repeat them. In a split each pane has that header, and it also ends with what its
thread does ([Window row and stage
headers](../../DESIGN.md#window-row-and-stage-headers)). Tools keep their own
headers and lifecycle controls. In a split the tab strip names both sides and
marks the one that takes commands.

A tool goes without a bar only where its own context menu and the command palette offer everything
the bar's More menu would (the Terminal's).

The [Project actions](workspace.md) stand in the active thread's pane header, and
the Project's own page holds the same place when it is the active surface. A pane
at rest in a split has none, and neither has a file, preview, settings or Project
pane, a start screen, a draft or a reader page. **More Project actions** always
stands, so "Run in" and "Worktrees…" stay in reach. Open in is in Environment, on
a row under the folder ([Environment tool](#environment-tool)). Zen remains
in the account menu.

What a narrow header gives up first is in
[Window row and stage headers](../../DESIGN.md#window-row-and-stage-headers). The
title keeps enough words to tell two threads about the same thing apart, and what
a thread waits for is said in words for as long as that allows. A control is whole
and inside its pane or absent, never clipped, and what is folded away keeps its
name and a tooltip.

The side panel and the bottom panel are shown and hidden from the toggles at the
end of the header of the thread the person is in, or of a pinned Environment's
beside it, and their tools open from the
side panel's + and the bottom panel's Add tool. Environment's button stands there too, `aria-pressed`
while its card is open, with its context menu's Close.

**Browser page names.** Every Browser page is a tab of the page row under the
Browser's address bar ([Side panel tabs](#side-panel-tabs)), and closing a page's
tab closes the page. A page opened from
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
thread's stored tabs.

The host announces a page opened from a new Browser page as it announces an agent's
session. An announcement whose every session is already a page of the dock's Browser
opens nothing.

## Content tabs

A pane's conversation, files, previews and artifacts are tabs that share the
available width. When they no longer fit, the strip scrolls to reveal the selected
tab on selection or resize. A thread's tab shows its provider where that is
available and enabled, its working mark while it runs, and what it asks while it
waits for the person. When titles coincide, the tooltip, accessible tab name and
close action include the kind. Every artifact's tab reads its own name, and one
kept from another thread names that thread in its tooltip ("Search flow · from the
thread Weekly signups"). A tab picked for side by side (Cmd/Ctrl- or Shift-click)
reads as picked and not as open. Every tab in the window has [one form](../../DESIGN.md#one-pane-bar). Close controls
appear on hover or keyboard focus, stand on the open tab, and stay visible on touch devices. A Files tab with unsaved edits
shows a dot and asks Save, Don't save or Cancel before it closes. Dock tool tabs
follow [Side panel tabs](#side-panel-tabs).

In a split a pane's header ends with its thread's state, in the word its sidebar
row has and without a time: Working, Needs you, Limited, Failed or Finished. The
last three stand in a thread beside the one the person is in, until the person
steps into it, as on its row.

A GitLab merge request opens in the right dock's review with comment,
reply, review, close and reopen controls. Merge lists the permitted
methods. Merge stack and enabling Merge when ready follow the same permission
([Workspace](workspace.md#boards-and-integrations)). The dock omits Labels,
Auto-fix, watch, Rebase stack, Guide, Viewed, thread line notes, unlink
and Open thread. A restored tab keeps its namespace. Thread chips and the
`#` reference catalog stay GitHub-only even for linked merge requests.

Main-pane content opens in a closable tab beside its conversation. Files, previews,
artifacts and a checkout thread's pull requests (one tab per pull request, opened from
the Environment's list) retain navigation references, and selecting one uses the ordinary
host-authorized open command. Image creation is a pane-owned view that retains
its draft while the user switches back to the conversation.

In Document and in a file preview tab the file's name, where it is from and what
can be done with it (Open in tab, Refresh, Show in Finder, Quick Look and Open
externally) come before the file, and the name is said once. A limited preview says
so in words, where it is seen before the page is read. During the read, show
**Refreshing…** and **Cancel** in the header and withhold handoffs. The viewer and
its fidelity notice stay visible, and the document or grid scrolls within the pane
below its controls. See
[Panes and content navigation](workspace.md#panes-and-content-navigation).

In Document and its full tab, a PDF page fits the reading area's width.
Select text on the page for ordinary copying. **Quote page** still uses
the current page's extracted text. Keep the page controls above the scroll
area. Previous and Next or the arrow keys on a focused page change pages.
Zoom steps by 25 percentage points from 50% to 200%. Press the percentage
to fit again. On the focused page, **+**, **−** and **0** zoom in, zoom
out and fit. Keep the fidelity notice visible and omit zoom in the text
fallback. Scanned pages can have no selectable text.

In Document and its full tab, Word headings retain their levels. Show
[Word list markers](workspace.md#panes-and-content-navigation) and nest items under
parents from the same list. A resumed sublist keeps its depth without adding empty
parent items. Show simple tables in reading order, with column headers only where the
file marks them. Wrap cell text and let keyboard users scroll a wide table within the
pane. Keep the paragraph count and the limited-fidelity notice visible above the
reading area.

With a matching editable composer beside Document, show **Quote** and the
selected location in the viewer controls, and mark the selected Word paragraph.
Click a paragraph or focus the reading area and use Up or
Down to move between nonempty paragraphs. Shift+Tab reaches the quote
button. For other formats use the existing cell, slide or page controls.
Return focus to the composer only after a successful [copy to the
draft](workspace.md#panes-and-content-navigation).

In both Document and its full tab, keep the worksheet tabs and read-only
formula bar above the scrolling grid. Show the selected address, value or
formula and any stored result status. Show identical formatted numbers,
percentages, dates and fallback explanations in the grid and selected
cell contents. In unmerged cells, amounts and percentages, cached results included,
line up as figures, and text stays text even when it looks like a number. Tell
keyboard and screen reader users when a stored result may be out of date.
Lettered columns, numbered rows and the active cell stay visible while scrolling,
and keyboard focus stays visible. For a [worksheet range](workspace.md#panes-and-content-navigation),
mark every selected cell and expose the selection to screen readers. Keep
one tab stop at the moving end. Show the range address beside the active
cell's address and contents. The full tab has no **Quote** button.

Where a worksheet range can be edited (a connected account's sheet), its bar is
a field and a cell opens in place. A typed character replaces the active cell.
An accent key or an input method opens it with its text selected, and what is
composed replaces it. A browser can keep an input method off while no text field
has focus, and the first letter is then an ordinary one: Enter or F2 first gives
the whole word to the input method. Enter, F2 or a double click opens a cell with
the caret last.
Enter writes and moves down, Tab and Shift+Tab write and move right and left,
leaving the field writes and Escape puts the old text back. Delete or Backspace
empties the selected cells. Dragging selects cells, and the usual keys select
all, copy, cut, paste, undo and redo. Outside a cell's field Tab leaves the
table. No column or row moves while a person types or presses twice.
A changed
cell is marked, under forced colours too, and its accessible name ends in what it was
("B3 Northern, was North"). The bar says the same. By touch, tap a cell and type in the
bar. File previews stay read-only.

In a [local workbook](workspace.md#panes-and-content-navigation), keep frozen
rows below the letters and frozen columns beside the row numbers. Their
intersection stays in place when scrolling in either direction. Keep one
selectable copy of each cell and preserve the sheet, selection and scroll
position across refresh where possible. Recheck the layout when the pane
resizes. Leave room for a scrolling row and at least half the data width
when scrolling horizontally. If one axis needs more space, let it scroll
and say which one. Keep the other axis frozen when it fits.

Use one grid cell for a supported [merged range](workspace.md#panes-and-content-navigation).
Expose its row and column spans and frame the whole selection. Keep the
value at the top left so it stays visible when a range is larger than the
scrolling area. Keep every row in a span together across row windows,
including the focused and frozen cells. Mark the frozen edge at the end
of the span. If a refresh merges the focused cell, move focus to the
top-left cell. Leave focus elsewhere alone, including in the formula bar.
Reset the formula bar's scroll position when the selected address changes.

In slide previews, show simple tables between the surrounding text shapes.
Give each table a name, mark the indicated row and column headers, wrap cell
text and let a wide table scroll within the slide. Tab moves focus into a
table so the arrow keys scroll it. Arrow keys on the slide change slides.
Show speaker notes under their own heading below the slide. Keep the
limited-fidelity notice visible in both workbook and slide previews.

## Sidebar

The desktop sidebar has one list for authorized ordinary threads. Its
**New thread** action, search and saved views stay in place when another
conversation opens. Each row carries its own host and thread kind for clicks,
keyboard steps, file drops and commands. Paired computers and server Projects
keep their location groups. Navigator and Side Chat keep their private routes.
The desktop has no mode switch, palette mode commands or mode-switcher
setting. Older settings still decode and paired clients can keep
their existing controls.

Until someone saves a unified local view, read both earlier sets without
writing to either. Keep views with colliding names independent. Use All
Projects if their active selections conflict. Merge environment and status
filters and prefer the checkout preference for a conflicting single choice.
A view changes the list, never the draft, its folder or its access.

A desktop Project view starts local. **Share with paired devices** on a
new or existing view shares its name and explicit Project selection through
the owning computer's [thread views](mobile-maturity.md#the-phone-stays-a-remote-client).
The selected view, icon, color and additional sidebar filters remain local.
An empty desktop selection stays local because an empty mobile filter means
all Projects. A phone's named selection appears in the unified list.
Edits preserve the host's membership and the scope of a shared selection.
All-Projects and coordinator filters stay on mobile. Renaming a shared view
preserves its identity. Confirm deletion across devices and refuse stale edits.

**Settings › Sidebar** says how the **saved Project views** stand. A choice already saved stays.
The button of
the chosen view reports its pressed state. Every view's full name appears on hover and
keyboard focus and is part of the control's accessible name. The views stand on one row under
the search while there is a saved one, and with no heading over the list the chosen view says its
name there. **New view…** is in the list's menu.

In both sidebars the Project view editor has **Icon and color** beside the name. Each group names
its current choice and takes one Tab stop. Arrow keys change the selection.
Escape closes the palette and returns focus to the button. The name keeps initial
focus and Tab moves forward to sharing or Projects. When sharing is on,
a short hint under the checkbox names what syncs.
The fields scroll, keeping validation and both
actions visible, and an action's name is always whole for a screen reader. While the owning
computer confirms a
save or deletion, the editor accepts no edits, repeat submissions or dismissal.
If the request fails, the editor keeps every choice for retry. Delete
confirmation opens with focus on **Cancel**. When space is tight, the
explanation scrolls independently so the title, close button and actions
stay visible as text size changes. A failed deletion or a change from
another device brings the warning into view above the explanation. If that
change disables **Delete** while it has focus, focus returns to **Cancel**.
Otherwise, focus stays on the current control. As the confirmation starts
to close, focus returns to the view selector or the inline view button so
an immediate Tab moves on from there. If that button disappeared, focus
returns to **List options**.

The Projects directory and the selected Project overview
occupy the main workspace in turn, following the
[workspace navigation rule](workspace.md#navigation-and-projects). A card counts threads by the
same facts as the Project's page. The directory provides search and All,
memory, folder and checkout filters. A folder's whole path is in a tooltip and for a screen reader.
Relink required, Unverified or Archived is said on the card. Artifacts are not threads and are not
counted. A view or a search that matches no Project keeps the header, the search and the modes and
says "No Projects match.", with **Clear
search** (or **Clear filters** when a mode narrows it) as a link. Automations ("No
automations match.") and Agents ("No agent runs match.") do the same, with **Clear
search** when only the search narrows the list. Both judge it by the question the rows on
screen answer: the search waits for a pause in typing and the host takes a moment, so an
emptied search stays a list with no match, its toolbar in place, until the whole list is
back, and never shows the page of someone with no automations or agents in between. When
the only automations left are completed ones, which the list hides, the line says "Only
completed automations are left." with **Show completed** as its link. The Project being
read is named to assistive technology. Project detail is thread-first, with memory and
settings on tabs of their own; its layout is in
[Workspace](workspace.md#navigation-and-projects). A folder Project other than the default
folder also has a **Status file** row with a switch: off by default, its copy says what
turning it on keeps in the folder.

Threads without a listed Project appear once in **No Project**, a collapsible group in
the Projects view that is absent when empty. It is a navigation group, not a persisted
Project.

**Showing and hiding.** The sidebar slides open and shut like a Mac sidebar, and its
contents travel with its edge. The window's controls and the part of the window that drags
it do not move. The slide is for opening and shutting only: dragging the sidebar's edge or
resizing the window follows the pointer exactly. There is no motion under the system's
reduced-motion setting or the app's own. Nor is there any beside Settings, whose
list of pages stands where it stood.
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

**Thread rows.** What a thread row carries, where each item sits across its three lines
(**Top**, **Middle**, **Bottom**), how each is shown (**One line** / **Two lines** for the
title; **Compact** / **With label** for Time and status; **Icon and name**, **Icon only**,
or **Name only** for Computer and Branch; **Icon and number**, **Icon only**, or **With
checks** for Pull request), and whether rows **Fit each thread** or keep **Same height** is
each view's own choice, **Activity** and **Projects**. Groups draws Activity's rows. It is
edited in **Settings › Sidebar › Thread rows** and from **Customize thread rows…** in the
list's own menu. Provider marks can be hidden without changing a row's height or
indentation.

Both doors open one editor, drawn as plain rows with no boxes round its parts: the view
tabs, a preview with **Sample** and **Your threads** (the threads the sidebar lists), the
presets (**Compact**, **Default**, **Detailed**), the
Top, Middle, Bottom and Hidden lines, **Row height**, then **Copy from …** the other view and
**Reset**. Settings search finds the tabs as "Activity rows" and "Projects rows". What is
stored keeps the words it was saved under: the list's layout has the key `activity`, and the
two tabs' setting ids are `sidebar-activity-rows` and `sidebar-projects-rows`. A layout no
preset matches presses none, and nothing calls it Custom. The preview hands each row what
the sidebar does. Copying into Projects leaves out the Activity-only Project fields. A
hidden item's display can still be chosen; the choice is stored with the layout and holds
through a preset, and only **Reset** clears it. Items and **+ Spacer** are moved by dragging or with
the arrow keys. An older build cannot read a hidden chip's display, so
the store version advances with it, and a window on
[an older host](host-protocol.md#request-and-response-decoding) saves the row
without it. The items are Thread title (required on one
line), Time and status, Project icon and Project name (Activity only),
Environment, Branch, Pull request (with stack count), Linked issues, Running
terminals, Working agents, Provider, and Live step. A hidden item is omitted
rather than left as a gap, and hiding Time and status hides the age while
keeping a snooze's remaining time, or **∞** for a snooze with no end.

A store saved before slot layouts shipped projects its earlier `sidebarRowProperties` and
provider-icon choices into the slot layout: a property it turned off stays off, and one it
never turned off takes the default. A saved copy of an earlier built-in row, the default or
Detailed, is not an arrangement of the person's own, so it draws the current row, with the
provider's mark as they left it. Custom arrangements keep their fields and lines. Changing the Project
tree's layout or hiding provider icons leaves the list's default row intact.

**The hover card.** The hover card, tooltip and accessible name give a snoozed thread's local
wake date and time or say the snooze is indefinite, including when a state such as **Working**
is present. The card leads with the wake time and puts **Last active** and the age of the
conversation activity recorded at snooze time beneath it, and omits that line when the time is
unknown. Keep the hover card closed while the row's context menu is open. The row stays marked
meanwhile, so a long list shows which thread the menu acts on. The card's facts are rows, each
with its name first: Project, Checkout, Model or Provider, and what the thread was forked from.
Closing the menu
hands focus back to the row without opening the card. One row's card shows at a
time: with focus on one row and the pointer on another, the one reached last
wins. Keep it closed too while a notice shows.

**Row actions.** On hover or keyboard focus a row offers Snooze, which opens the snooze times,
and Settle. A snoozed row offers **Wake** first with Settle beside it, and a settled one
Un-settle. Pin and the rest are in the row's menu. Nothing moves and the title never reflows
when they appear. On touch and at widths up to 560px the overflow button stays in view, and so
does what ends the row.

**Projects filter.** **Projects** in the list's menu chooses Active,
Archived or All Projects. Lifecycle belongs to a Project, so the Archived
choice lists only archived Projects and their threads, never the threads in no
Project. While it is on, a row under the search reads **Archived Projects** with
**Show active Projects** beside it, one click back to the active list. With no
archived Project the list says so, with **Open Archive**, which opens Account › Archive where archived
threads are listed.

**Coordinators filter.** The filter applies to all sources in the desktop
sidebar and its inline search. Independent **Project conversations** and
**Named coordinators** toggles control whether permanent Project conversations
and named coordinators appear across Projects, Activity, and Groups, while
**Only coordinators** narrows the list to visible coordinators and their
already visible workers, respecting each worker's destination Project **Show
workers** choice. Turning on **Only coordinators** while both parent toggles
are off restores both, and any empty filtered state explains that nothing was
deleted with **Clear filters** or **Reset filters**. The window remembers the
preferences across reloads. Pin to rail, active panes, open drafts, Home, the
board, full search, Needs you, Inbox and creation actions remain independent.
See [Coordinators](workspace.md#coordinators).

**What a row says.** The lines, the state word and what stands where are under
[Decided](#decided) and in [Window frame](../../DESIGN.md#window-frame). A row draws the
lines its layout lists; Fit each thread leaves a line out when it is empty for that
thread, and does not open one for the provider's mark alone. A thread in no Project says
**No Project**. The computer goes by the name the window gives it: a server Project's
alias, the remote computer's name or this computer's, without the ending its network adds
("Studio", not "Studio.local"). A thread with no state shows its age
alone. Selecting a row, and a thread that starts or stops being in a state, never changes a
row's height or moves the rows under it. A branch explicitly enabled in older preferences
stays beside the computer. A line a person arranged themselves keeps their order.

When a row is short of room it drops whole things, and what it drops stays in its tooltip and
accessible name. A computer's name that does not fit gives way to its mark. Then go the
stack's size and the issue's "+N", so the pull request's count and the issue's key can be
read. An issue key that is still too long gives up the start of its team prefix, never its
number. A branch or Project name of a few letters stands whole or leaves the line.

The row is one button whose accessible name reads title, Project, branch, the counted marks,
then state or time. A state is never colour alone.

- **A thread at rest** says the Project, the linked work, the state and the wake time in full
  in its accessible name; the name of the Project, the computer and the provider are in the
  tooltip or on the hover card. A fact the person hid from the view's rows is not drawn here
  either. The customizer changes nothing else about these rows, says so, and leaves threads at
  rest out of **Your threads**.
- **A thread in a group** takes two lines: the Project's mark, the title, the pin and the
  state's mark, then the computer, the linked work and the provider's mark. The state's word
  and its time are in the tooltip and the accessible name. A fact the person hid stays off here too.
- **In the Project tree** a row leaves out the Project's name, which its heading says, and
  names only remote computers. The state's word may be in the tooltip and the accessible name alone.
- **A pinned thread** has a small pin before its Project's name, before its title where the
  row has one line, and at the end of the first line in a group. Its accessible name says
  Pinned.
- **The age** reads now, 12m, 5h, 3d, 2w, 52w, 2y, flooring each unit. A running turn's time
  keeps its minutes through the first day (1h 27m). It updates once a
  minute from one shared clock and carries the full date and time as its tooltip and
  accessible label. It counts from when the thread last moved for real, a message, a turn, a
  wake or a move, and never from a pin, a rename, a snooze or the Undo of a Settle
  ([Workspace](workspace.md#thread-visibility-and-completion)). The time and the provider's
  mark never move when the pointer arrives.
- **The title** is shown in full whenever it fits, and is otherwise cut at its end. Where
  another thread in the same list has a different title that starts with the same two words, both
  keep the part that tells them apart. The list is one Project's threads in the tree, under
  whichever checkout or coordinator they sit; Pinned, every folder and Not in a folder together
  in the folder arrangement; and every group together where the threads are shown as
  **List**. A row's cut does not change when its thread changes state, is pinned or is moved
  to a folder, and a title is never cut twice. The accessible name keeps the entire title.

**States on a row.** **Needs you** is a thread that wants something of the person, with its
kind, Permission or Input, in the mark. **Finished** is a turn that ended and is unread.
**Working** runs, and it is the one state besides a request whose word on a row takes its mark's
colour: work under way is blue in its mark everywhere, and in its word and time on these rows,
which are what a person looks down to see what runs. Else a row says Limited, Failed, Waiting or Snooze ended. The tooltip and the
accessible name carry the whole of it (**Needs you:
input**, **Needs you: permission**, **Finished**, "Limited, resets in 2 hours", "Working, 9
minutes"), and the hover card and the request's own card name the kind of request. A thread in
several states shows one, in this order: work under way, what needs the person, a limit, a
failure, a snooze that ended, an unread result, a wait. Its accessible label and hover details
retain the others.
An older host that omits the kind only reports approvals. Needs you groups
these rows. Waiting describes a dependency. Reading a reply and settling a thread are
independent, so the [Board](#board) can still list a thread under Finished once
its row here says nothing. Who started the thread and a worker's coordinator are said on
the row.

A layout that carries the live step has
every Working row, while the view shows Status, say on it what the turn is
doing, in plain words made from the live step
the host already sends ("Running bun bench.ts", "Editing
composerThreadDraft.ts", "Reading notes.md", "Searching for useDraft"), and
"Thinking" before the turn's first tool or from a host that reports no step;
the step names one tool at a time, so the line never counts files. A server Project's working row
names the server after it by its alias, read from the server Project catalog the window already
holds; a
local Project names no host (maintainer decision, 2026-11-28). Both are read after the state in
the row's accessible
name.

**Counted marks** say how much a thread carries. Each has its own tooltip and name.

- **Pull requests:** the first pull request in the order below, by its state and number, with
  the rest counted after it (#327 +15). Its name says "pull request #327 open and 15 more pull
  requests".
- **Stack:** when one of those pull requests stands in a stack, the stack's size (its tooltip
  says "Layer 2 of 4 of a stack, on #326").
- **Issues:** the key of the issue the thread belongs to (its Linear key, or #3 for GitHub),
  then how many other issues its tool calls wrote to as "+N". Its name says both ("issue OCT-7
  and 2 issues"), and so does its tooltip. With no key it is the count. A thread belongs to an
  issue when it is linked to exactly one, or, linked to none, when its tool calls wrote to
  exactly one.

The row and its details card use the reported state of a pull request or issue, and an unknown
state claims nothing. Drawing either surface uses the navigation
entry alone and asks no forge or tracker for more. The row's **Pull request** property shows or
hides all three, and the details card below keeps the full lists.

**When the card opens.** Pointing at a row, or focusing it, opens its details card after a short delay,
beside the sidebar. A row that arrives under a pointer at rest (a pin or a
settle reorders the list, the list scrolls) is not pointed at: no card opens
until the pointer moves again, while a row reached with the keys still opens
its own. At 960px and below, where the side panel is a sheet, it
opens under its row instead (over it when the row is near the list's foot). A card
open while the window crosses 960px closes until its row is approached again. Under its
row the card lets the pointer through to the rows it lies over, so a pointer
moving down the list reaches the next row and the card goes with it; only what
the card offers to press (its pull requests, its issues, an answer) takes the
pointer.

The card shows the full title, the age, the states in words, then, while the
thread works or waits on the person, its live state with the running step or
what it waits on ("Working 14m · Running tests"), the Project, the branch, the provider with
the model, read from its id, and fork lineage.
A forked a text thread's fork mark opens who it was forked from and what was forked from it. It comes
with the row's actions on hover, focus or an open menu, and stays in view by touch and at 560px
and under. A
mentioned thread's chip opens the same card
([Mentioning a thread in a prompt](thread-view.md#mentioning-a-thread-in-a-prompt)). Then come the
pull requests the thread worked on, up to 50, in flight first (open and draft), then merged, then
closed, each group newest first, with any past 50 counted as "+N more". Each says its state, its
checks while it can still merge, its number and its title, and the repository only when the
thread's pull
requests span more than one. A stack (below) keeps its layers together, bottom
first, where its newest layer would stand. Checks, review, conflicts and freshness are in the
line's tooltip and accessible name. A click opens the pull request in Review; Cmd-click, or the
line's GitHub
control, opens it on GitHub. The
row's menus reach the same destinations: up to three pull requests inline, more
under one Pull requests submenu of the right-click menu, while the flat
overflow menu keeps the first three. After them come the thread's issues, at
most five with the rest counted, as facts rather than links: first those it is
linked to, each marked "Linked", then the others its tool calls wrote to. An
issue both linked and written to is one line, with the title and state the write
gave; a link no write has described shows its key and "Linked". The card draws them from the
navigation entry alone, with no forge or
tracker call. A pull request the thread's tool calls
created, merged or reviewed links the thread as its own branch does, and every
GitHub and Linear issue those calls touched is listed in the thread's
Environment tool and in the card (maintainer decisions, 2026-11-23). A write
counts (created, merged, reviewed, commented on, edited, closed, reopened), by
the exact identity the call itself gave. A read of one pull request counts
too (maintainer request, 2026-11-30): `gh pr view`, `diff`, `checks` or `checkout` of a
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
write to the pull request ends that. A pull request a person linked by hand
counts as one the thread only read. What a person starts by hand (Auto-fix, a
watch, a guide) may still name such a thread. The Claude and
Codex adapters report them, and an adapter that cannot see a call's command and
result reports none.

**The tree's two columns.** Marks stand on the list's own edge: a Project's landscape or
icon, a checkout's glyph, and the arrow that folds a coordinator's workers. Every word
starts in the second column: the Project's name, its threads' titles, a checkout's branch and
**Show more**. Listed workers take one step in under their owner. A thread with one line is as tall as
its Project's own row, Projects stand a little apart, and folded ones that stand
together make one short list. Threads on other computers and Projects on a server are drawn by the same rows.

**Checkouts and folds in the tree.** Each group of threads belongs visibly to its heading, and an
owner's listed workers to their owner. A checkout Project whose threads run
in two or more checkouts parts them with one heading per checkout, primary
checkouts first, with the branch and "Primary checkout" or "Worktree". The heading is inert
text without a fill, not a button, so keyboard focus skips it. A Project with a single checkout shows no
heading, and the list draws none.

A Project's [mark](workspace.md#project-mark) is the same in the sidebar, on the rail, on
the Projects page and on its own page, whose Settings hold the colour. The row's actions menu
offers Colour with an Automatic choice, and an archived Project cannot change it.
The colour is identity, never status: it never stands in for a warning, a
selection, or an activity mark. A folded list keeps the
first eight rows and the active thread visible. **Show N more** counts
only hidden rows and becomes **Show less** when expanded. Omit both
controls if folding would hide nothing.
Under checkout headings each checkout folds its own list, so a worktree's
threads are never hidden behind the primary checkout's Show more.

**Groups in the list.** A person who has [thread groups](workspace.md#thread-groups) finds them
first in Activity, over the pinned threads and the rest, with no heading over what is in no
group. A group holds all its open threads, the pinned and the running ones too; its snoozed and
settled ones are on their shelves at the foot. While a filter is on, a group with no match is left out.

A group's row is its arrow, its name, how many pull requests its threads carry, each counted
once, and how many threads it holds. Its look is drawn only when the person chose one, since a
plain folder says nothing the row's place does not. A line one pixel wide runs from the arrow
down past the threads with a rounded arm to each, and ends at the last.

**The Groups view** draws the same groups the same way. Working, Snoozed and
Settled keep their places and their rows at the foot (maintainer decision, 2026-12-27), so a
running thread is there and not in its group, and what is in no group stands under **Ungrouped**.
A group's look is an icon, an emoji or up to three letters. Folded, a group
shows a mark for each state its threads are
in, the working ones on the shelf among them, and keeps the open thread's row. A long group
ends in **Show N more**.

A thread is dragged by the sidebar's row drag. The dragged label says what letting go does ("Move
to Release 2.4", "New group", "Remove from group"). While a drag is under way and every thread
is in a group, an **Ungrouped** slot appears to take one out. A new group's name is
a field in its row's place, with the name selected; Enter keeps it and Escape keeps
"New group". A group's header drags on its own to change the order. With no groups yet the Groups
view says how to make one.

A group's menu, the same by its button and by right click, holds Rename, Customize…,
Pin group; Collect new threads… (a rule, with what it matches shown before saving)
and Add related threads… (which asks first); Move up and Move down; Delete group.
Left and Right fold a group, Up and Down go through groups and threads, Shift+F10 or
the menu key opens the menu, F2 renames, Alt+Up and Alt+Down reorder and Delete
deletes the group and keeps its threads. An agent's proposal is one card over the
list in every view, with **Approve**, **Edit groups** (untick or move threads, rename
groups) and **Dismiss**, and one **Undo** after approval.

**The sidebar's head** is one row in every view: the search, the list's menu and
**New thread**, and when there is no
rail also Home. The search is a field that is always there (maintainer decision,
2026-12-30), drawn as one of the list's rows: a magnifier and "Search" with no fill and no
frame, a row's wash under the pointer and the app's edge under the keyboard. The two buttons are
glyphs on the same ground. While the search shows results the list's menu is away. The row and
the rows under it are equally wide, whichever
scrollbar the system draws: the list scrolls in the room beside its rows. No line stands
between the rail and the list, which share one ground, so the list starts right after the
rail.

Inbox has a row under the head, or a face on the rail when it stands beside
the list. The Board and Notebook start under More.
[Decisions](decision-inbox.md) is no place of its own: the open thread's header
counts them. Inbox gathers all open decisions and threads
that need the person across Projects and modes. It counts each waiting thread
once per computer, including due suggestions, follow-ups, approvals,
questions and subagent requests, plus workflow questions and unseen GitHub and
Linear rows (maintainer request, 2026-11-29). Finished threads do not count here or on the dock
badge, and the Inbox lists them under a count of their own
([Inbox](workspace.md#inbox-page)). Home and New thread use the same total, and
say it is in Inbox when it includes work outside threads. The dock badge counts
the asking threads alone. The window reads the assigned
work once when it starts, so the count is right before the Inbox is opened, and
seeing a row there lowers it at once; the rail's Inbox icon carries the same
count.
The stored switch of the former count tiles is kept so stored settings events
decode as before, and is not read.

**The list's menu**, **List options**, holds everything that works on the whole list: **Show
threads as** (which says the view the list is in, as a heading does for a screen reader),
the filters, **View options**, **Collapse all** or **Expand all**, **New group…**, **Add
Project…**, **New view…**, **Ask an agent to organize** while agents may suggest groups and there
is one, and **Reset filters**. With a filter on, the button has a dot and its name says how many.
New group… is not offered in Projects, which shows no groups.

**The list's order.** After the person's groups come the pins and coordinators. What waits
on the person comes next, then every other thread newest first (maintainer decision,
2026-12-26). It is one run with no heading at all, at one distance from row to row. **Working** (with the
threads that wait on a pull request), **Snoozed** and **Settled** are docked at the foot of
the sidebar, in every arrangement, so what runs keeps one place while the list
scrolls. Each heading ends in its count and then its arrow, open or folded, so the three make one
column. An open one shows its rows there; the three together take half the sidebar's
height at most and scroll inside it.

**Settings › Sidebar › Headings in the thread list** groups the run under state
headings instead: **Needs you**, **Finished** and **Earlier**. The pinned rows still lead, with
none. A
saved choice wins over the default. Each group lists its newest threads first, where a pin, a rename,
a snooze and the Undo of a Settle are not activity
([Workspace](workspace.md#thread-visibility-and-completion)). No heading
stands over an empty group, and while no thread is in Needs you or
Finished the rest stands with no Earlier over it, since that would caption
every row. A thread that waits on a pull request is in Earlier with
its own word on the row; a result or a request moves it up.

A row under **Finished** leaves that word to the heading and keeps its age; its accessible
name still says Finished.

**Every group folds** (maintainer decision, 2026-12-23), in every arrangement
and by one control: the group's whole heading. It folds the state headings, Snoozed and
Settled, the archived Projects, each Project and No Project in the Project
tree, the Projects on a server, another computer's threads and Saved drafts.
Each group folds with it wherever it is drawn, and Ungrouped in the Groups view. The pinned rows
have no heading and do not fold. Checkout
headings and coordinators keep the folds they have.

- An open heading has its rows under it to say so. Its arrow shows under the pointer and with
  keyboard focus, where its count stands, so nothing in the heading moves. A folded heading always
  ends in its arrow, and on touch every heading does (maintainer decision, 2026-12-30). The
  foot's headings always end in theirs, and a group's row starts with its own.
- Folded, a group keeps its count and Needs you its tone, and the one thread
  the window has open stays drawn under the heading. A folded Project also
  shows one mark for each state its threads are in, the person's first, and so
  do a folded group and Earlier, whose threads can be in any state, so nothing
  that needs them disappears.
- A search or a filter shows every match whatever is folded. A fold made while
  a filter is on lasts as long as the filter, and neither changes what is kept.
- A thread that moves into a folded group does not unfold it. Snoozed, Settled
  and the archived Projects start folded; every other group starts open.
- **Collapse all** and **Expand all** are one command in the list's menu,
  in the list and in the tree; its label says which it does, and it reaches
  every group the arrangement shows.
- Folds are kept on this device, across reload and restart, for each binding and
  arrangement, under the group's or the Project's id. At most 300 are kept,
  and a value that cannot be read is no choice. They are presentation, so they
  are not part of the host's settings.
- Enter and Space toggle a heading, Left folds it and Right unfolds it. Up and
  Down move between rows and headings, and Home and End reach the first and
  last. Folding a group from inside it moves the focus to its heading.
- A row dragged onto a folded heading is taken as by the open group. Pinned
  and Settled stand in as slots, with their names, while a row is dragged and neither is listed.
  A row dragged onto Pinned is pinned, and one dragged out of it is unpinned.

The primary sidebar destinations are Inbox, Issues, Pull requests, Linear and
Projects, each where it is available, whichever kind of thread is in front. The destinations
that start under More or that a person placed there
wait in a More menu that closes the destination list, with Customize sidebar; the
setting that turns the More row off returns them to the account menu. The
account menu leads with Settings (with its key, ⌘, in the Mac app; a browser has no such key
and names none), Usage (with what is left
where it runs out first at its end, "30% left", and that account's name on a line of its own
under it; maintainer request, 2027-01-01), Providers and,
while no More menu stands to offer it, Customize sidebar, then the destinations that wait in
it, then Navigator where the rail does not hold it, Archive, Zen desk and **Take the tour**.
The person's name heads it.

**Thread search in the sidebar.** A press on the field, Tab or
`thread-search` (Mod+Shift+K by default) puts the keyboard in it. Escape clears it, and on
the empty field gives the keyboard back to where it came from. While the sidebar is hidden, in
Zen, or behind the Usage page, which stands in for the shell, the key
opens the full search instead. The field's tooltip names that key, and
its accessible name is always Search threads. Once
it holds text, a Clear button stands at its end, and the results take
the place of the list. The list stays drawn underneath,
hidden, so each Project's fold and the list's scroll are where the person left
them when the field is cleared.

Search covers every enabled kind in the Projects the view shows.
Under All Projects it
searches every Project and the threads filed in none. Titles and Project names
among the listed threads match immediately when no earlier matches are
on screen. After a 150ms pause, and from two
characters, the host's search across threads (`GET /api/search`) adds the
threads that matched inside, narrowed to the view's Projects with the
repeatable `project` key before the host's cap
([Host reads and commands](host-reads-and-commands.md#search-across-threads)).
Typing on abandons the request in flight. Each thread is one row, and the
whole row is one target. A row shows the title, the state, the Project and the time.
Mark the matching words in the
Project's name only on a row that matched nothing else, in the title and in the
excerpts, each with its source named (`Tool output`, `Artifact`, `Imported`),
and "+N more matches" for the rest of the host's answer. A line above the rows
counts them ("4 threads · 7 matches", "50+ matches" when the host cut its answer
off). Archived threads follow under their own heading, and a cut-off answer
ends with More matches, which opens the full search with the text. The count,
“Searching messages…”, “Updating matches…” and “Message search is unavailable.”
share one line so the rows stay in place. When the query changes within
the same scope, keep the previous matches visible and mark the list busy.
Until the latest answer arrives, the old rows and More matches accept
neither pointer nor keyboard input, including Enter. A failed search replaces
them with current local matches and the unavailable message. Clearing the
field, changing mode or changing Project scope discards old matches immediately.
A single character searches local titles and Project names only. A search with no
match says "No threads match." with a link **Clear search**, which empties the
field and keeps the keyboard in it.

While results show, the list's header (the view's name, its filters and its add button) is
hidden with the list.

The open thread and the row the keyboard is on are told apart; the keyboard row is held by its
thread, so a late answer that reorders the rows does not move it. Arrows, Home
and End move without opening. On a move or refresh, scroll only as far as
needed to expose the keyboard row. Enter opens the keyboard row, or the first
result, or, when nothing matched, hands the text to the full search. The first
Escape clears the field and the second leaves it. A result opens its thread at
the matched turn with the thread's Find open on the matched words
([Find in a thread](workspace.md#find-in-a-thread-and-a-new-thread-from-a-selection)), and
the field keeps its text, so the next result is one press away.

The stored setting `sidebarSearchPresentation` is kept but not read, and Navigator cannot offer to
change it, because removing it would change what a stored settings event decodes to.

**The full search.** A dialog, opened by the window's Search button while the
sidebar is hidden (its tooltip names `thread-search`), by Enter or More
matches in the sidebar's search, and from the command palette. It searches the enabled lists
together. A person can
find titles, messages, tool output, attachment names and artifact text in the
ordinary and archived threads this host makes available. Every word must
appear and a quoted phrase must appear as written. Listed titles match at
once. Host hits follow, marked `Tool output` when a tool's text matched and
`Artifact` when an artifact the thread made matched. A published visual hit
with a turn scrolls to the visual and outlines it. Other artifact hits open
the artifact itself in its thread's binding and Project. A
message or tool hit names the turn that holds it and opens the thread
scrolled to that turn in every thread: a text thread reads the page that ends with the
turn, and folder and checkout threads read earlier pages, one at a time, until it arrives.
The jump happens once; a turn the thread no longer holds (an edit or rewind
removed it) leaves the thread at its newest turns
([Host reads and commands](host-reads-and-commands.md)).

**The list's menu.** **Show threads as** chooses **Activity** (the default), **Projects** or
**Groups**. The button's count is for filters only, and choosing Groups
turns [thread groups](workspace.md#thread-groups) on. The menu holds
**Show archived threads** ([Archived threads in the
sidebar](workspace.md#archived-threads-in-the-sidebar)),
**Only coordinators**, then **Status**, **Computer** (only with more than one),
**Last active** and **Sort by**. **Group by** and, under
**View options**, **Show empty Projects** are about Projects and stand only over
the Projects view; View options also holds Show views as and Customize thread
rows…, and **New view** ends the menu. A saved view that lists archived Projects
from before still does, counts as a filter, and Reset filters or the heading's
own button ends it. The phone offers the
same three, as **List**, **Projects** and **Groups**, since its Activity is a page
of its own ([Mobile maturity](mobile-maturity.md#exists-today)). Choosing
an arrangement moves nothing but the list.

A sidebar row picked with Cmd/Ctrl- or Shift-click ([selecting several threads](workspace.md))
reads as picked, apart from a plain row and the open one, and is announced as selected.

## Icon rail and window controls

**Window controls.** Hide sidebar (Show sidebar while it is hidden), Back
and Forward are one group named "Window controls", at one place under every Icon rail choice.
While the sidebar is hidden, Search
and New thread follow Forward. When no rail shows either, Show sidebar says that something
waits on the person, in its tooltip in words. Search opens the thread search overlay. While
Zen needs recovery, **Recover Zen** is in the group in both sidebar states, announced as "Zen
needs recovery.", and nothing else in the window repeats it. The group comes before the
rail and the list in the document, so Tab moves through the window in reading
order.

**Icon rail.** By default (Settings › Sidebar › Icon rail: Always) an icon rail stands in front of
the open sidebar, and stays when the sidebar is hidden, so a place never moves. The rail's
destinations scroll above a foot that
stays on screen. The rail holds Home and the places, Projects and More, a tile for each
Project the person pinned, and, only while the sidebar is hidden, the first Projects of the
automatic list. Its foot holds Navigator, plan usage and the account face.

While the sidebar is hidden, resting the mouse on Home shows the list floating
beside the rail ([Window frame](../../DESIGN.md#window-frame)).

The places are Home, Inbox and the destination
rows the person keeps shown (Settings › Sidebar › Sidebar destinations decides
which and in what order, for the rail as for the sidebar; the Inbox can move
but not be hidden, and a stored choice to hide it from before is ignored and
dropped on the next save). A hidden destination stays
hidden on the rail in both states. Home, the account face and the Inbox remain
visible, because the Inbox count is the one sign
on the rail that an agent waits on the person, whichever thread is open (maintainer
decision, 2026-12-09).
The places are the same on Home, on a page and on an
open thread of any kind, and each opens its page from all of them: Automations acts for folder and checkout threads and is offered
beside a text thread too (maintainer decision, 2026-12-23). What a page cannot
do from there, the page says; the rail does not hide the place.
[Decisions](decision-inbox.md) is not a place; a stored order that names it loads with the entry
skipped. More holds the menu-only
destinations and Customize sidebar. Plugins is not a destination on the rail,
in More or in the account menu: it is Skills & connectors in Settings,
and the command palette still finds it by the name Plugins. Settings › Sidebar
does not list it either; a stored order that names it keeps its place. A
context menu on a pinned Project unpins it. The rail marks one place at a time: while
a page is open, the page's button and not the Project of the thread under it. To review is one
of the Board's views, so the Board is marked there. The Image generator
has no place on the rail, in More or in the account menu: it opens from the
Artifacts header and the command palette ([Artifacts](canvas.md)); a saved arrangement that
still names it loads with the
entry skipped. While its page shows the rail marks
Artifacts, or More when Artifacts waits there.

The number that waits stands on Inbox, and the accessible name and the tooltip say it in
words. A Project's mark says what its threads come to, one thing at a time: one asks, one
finished unread, or one works. Notebook's open to-dos stay in the tooltip and accessible
name; the rail reserves its counts for unread or waiting items
([To-dos](todos.md#the-notebook-destination)).

**Navigator**, the first bot, stands at the rail's foot in every window that has one. Its
avatar opens and closes Navigator, follows [Settings](settings.md), and reports its expanded
state. When Navigator closes, focus goes back to
where the person was. Hover and keyboard focus give Navigator's name and
current state in the words of [Bots](bots.md), one at a time in this order:
waiting asks, with the count in
the tooltip and accessible name ("Navigator, 2 waiting for you"), a reply on its way
("Navigator, replying"), a reply that
failed ("Navigator, reply failed"), and a reply that ended
while Navigator was closed ("Navigator, new reply"), until Navigator opens. An
ask's card is inside Navigator's conversation, and its turn holds until it is
answered, so with Navigator closed nothing else would say it is waiting
(maintainer request, 2026-12-01). The face shows only what this window saw: a
reply is new only when the window saw it end.

**Account face.** The last thing on the rail is the person's picture, else the initials of the
name they gave in Settings › General. Where no rail shows, the sidebar's foot holds the same face.
Its accessible name is
"Account menu" and the person's name. It opens the account menu, headed by their name (by
"You" until one is given), with Settings first.

**Plan usage.** How plan usage shows at the rail's foot is the person's choice
in Settings › Sidebar › Plan usage: a ring
round the account face (the default), a Usage button above the face, or
neither. The account menu's Usage row stays in all three.

The ring is drawn in dots, in the text's ink, and shows the account and window
that stop work first, across every account: a window at its limit before any with
room, else the one with the least left. A spent window is a faint ring in the held
tone, so it never looks like a full one. With no account reporting
a window there is no ring, because an empty ring would
claim a limit nobody reported. The face's accessible description names the
account and gives each window's share left and next reset when reported. Pointing at the face or
focusing it opens the card for the account the
ring shows: every window, its share left ("Limit reached" for a spent one), its
reset, and the reading's age when it is hours old. Pressing the face opens the account menu,
whose Usage row names the account and share the ring shows and opens Settings › Usage, where
every account stands. The Usage button stands whether or not an account reports a reading and
opens Settings › Usage. Pointing at it or focusing it opens a card with every
account that reports a reading, in the person's order; with no reading it shows only its name.
In this choice the face has no ring and no card, only its name.

The reading is the host's last observation, the one Plan limits on Home
reads, never a fresh provider call, and it survives a restart.

**Back and forward.** They step
through the pages (Inbox, Board, Pull requests, Projects, the other sidebar
places, Review, the archive and [Settings](settings.md#settings-beside-the-threads))
and the tabs (threads, drafts, artifacts) this
window opened. A step restores the destination's layout and opens the page or
tab once. The three server kinds keep separate layouts behind the shared list.
The history belongs to the window and is never stored; it holds
the last 50 steps, a new place drops the steps ahead of the current one, and
a step whose tab was closed since is skipped. Each button stays in place,
disabled, at its end of the history.

Opening a thread from Inbox takes one history step, even across Projects or
modes. **Back to Inbox** leads the focused thread header and uses that same
step. When space is tight, the arrow keeps its accessible name and tooltip.
Returning restores the [Inbox position](decision-inbox.md) for this window.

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
  before the stage, which then starts at the window's left edge.

The window's controls are the same in both sidebar states under each choice, so
Show sidebar, Back, Forward, Search and New thread are
always at hand while the sidebar is hidden, with one exception: in a window
840px wide or narrower, with the sidebar hidden and the side panel open, the
row is too crowded for all of them, and Back and Forward give way first and come back as the panel
closes.
Show sidebar, Search, New thread and the panel toggles stay (maintainer decision, 2026-12-09).
No rail appears below the narrow-window breakpoint (960px), and below the drawer breakpoint a
hidden sidebar is a closed drawer.

## Right dock and bottom panel

**Maximize panel** is at the end of the panel's bar while a tool is open and the window is
wide. Maximized, the side panel spans the thread's column too and covers
the thread, the bottom panel and Environment's card; the sidebar stays. The
thread keeps its width underneath, so nothing reflows when the panel is restored,
and what is covered is hidden and inert, so the keyboard cannot reach it. The
button then reads **Restore panel** (pressed) and restores it. Maximize is
never stored and belongs to the thread it was asked on: **Hide side panel**,
choosing another thread or a reader, closing the last tool, and the window
becoming narrow each end it. **Show bottom panel**, which a covered bottom panel's button still
offers, restores the side panel and leaves the bottom panel in view. The next time the panel shows
it stands beside the thread. The narrow window's sheet has no Maximize button, and there is no
shortcut for it.

The right dock is the **side panel**: one tab bar over the tool in front, or
over two tools side by side when the person splits it
([Side panel tabs](#side-panel-tabs)). **Environment** is the focused
thread's inspector. Its header button also works at sheet widths. Opening
it keeps the selected tool, Browser page, split and stored width. It never
takes the conversation, selection, jump to latest, draft, queue or a
decision from the person, including a request arriving during inspection.

**One tone, and room.** The side panel, the bottom panel and Navigator's pane stand on the
sidebar's tone, and that step of tone is what parts them from the thread. Inside a tool, room parts
one thing from the next, and what belongs together lies on a wash of the ink. A tool draws no
ground of its own and no line round its parts, so the landscape behind the window shows through
all of it alike (maintainer decision, 2026-12-31). Where two tools touch (the panel's split, two
Browser pages, two terminals, the bottom panel beside the side panel) one hairline stands between
them, and never two. What stays in place while a tool scrolls takes the tone whole once something
is under it. Every word in a tool, code, line numbers and a program's own colours too, reads at
4.5:1 on that tone. Increased contrast and forced colours give each wash an edge.

Unpinned it is a card, 280px wide and only as tall as what it holds. It hangs under the thread's
header, so the button that opened it and the ones beside it stay where they are. **Pinned** it is
a column of the pane, 320px wide, from the window's top row to its foot, with one line between it
and the thread. Both widths grow with the interface type. A landscape at the thread's foot runs on
under the pinned column, and the rows end above it (maintainer decision, 2026-12-30). Over a picture
behind the whole window the column is glass, as the side panel is. It has the window's corner then,
so while the side panel is hidden both panel toggles end its head, after Pin and Close: they stand
where the thread's header and the side panel's own bar have them (maintainer request, 2027-01-02).

Where it stands:

1. An already open, empty tool column is used first, under the panel's own bar.
   A hidden panel stays hidden. In a column wider than its rows can be read across, the rows
   stop at a width where a name and its value still read together.
2. Beside a panel that holds a tool, the card floats over the thread, and never over
   what stands at the thread's foot. The thread keeps its width under it, the tool stays in
   view, and opening the card leaves focus where it was.
3. Otherwise the card floats in the empty margin beside a centred conversation where that holds
   it, so opening and closing it moves nothing. In a narrower pane the thread gives it room
   where at least 480px remains for the thread.
   Pinned, it keeps its column beside a tool too, wherever the thread has the room, and
   the tool column can then temporarily give back width. It never borrows from another thread
   pane. Without the room, a pinned Environment floats as in item 2 until there
   is. A workspace with no thread pane of its own shows Environment in the
   tool column, under the panel's bar, whose tabs stay in reach; choosing one,
   or opening a tool from a row of Environment, closes Environment. A native Browser page leaves the window while hidden
   and reattaches to the same running page.
4. Without a second column, it is the narrow side panel's sheet
   ([Side panel tabs](#side-panel-tabs)), above the thread's
   composer, and the thread beside it scrolls, answers
   clicks and takes typing. **Close Environment** (or Escape) is the way back and
   takes focus when it opens; the thread beside it shows its own pending
   requests. The thread stays mounted with its unsent
   text. Only the thread presents the decision controls. Where Environment does take the thread's
   place (a workspace with no pane of its own), **Back to thread** and a
   live count of pending requests lead back to the complete decisions. Over
   a page that is not a thread the row names that page (**Back to Git**). A row of the
   inspector that opens a tool in that pane (Commit or push, Create pull
   request) closes the inspector, as it does the card of item 2.

**Pin Environment to thread** and **Close Environment** stay in view while the rows scroll,
and so does **Add…** or a draft's note. Pin and
Unpin keep the thread's width and store the choice locally, including while the
inspector borrows a pane. Close dismisses the inspector
without changing that choice.
Environment is the thread's card and not one of the panel's tools: hiding the side
panel leaves an open card as it is, and a card the person closed does not come back
with the panel. The narrow window's sheet hides with the panel it stands in for.
Beside the thread, the thread's Browser
picture-in-picture stands with it, in view while the rows scroll
([Browser picture-in-picture and minimize](workspace.md#tool-lifecycles)). The sheet
holds none, and the card floats over the thread.
Environment's button never covers the inspector's Close button.
Recalculate placement on resize and when focus moves to another pane.
Pressing a resting thread's Environment button first focuses that pane.

A view that covers something focuses its way out: Close, or Back where it
takes the thread's place. Beside a thread, opening the inspector
leaves focus in place. Close, Back and Escape inside the inspector restore
the previous focus, with the thread's Environment button as a fallback.
Escape does so from any row, from the card's own buttons too, but not from a
field, where it would take what the person has typed.
A menu or dialog inside it handles its own Escape first. A press in the
thread leaves Environment open. Its button can also close it. Environment
never occupies a tool tab or one side of a tool split.

Every tool has one of two size classes (`rightUtilityDockModel.ts`). **Fixed**
tools are panels of rows (Vitals, Plan, Tasks, Decisions, Agents,
Delivery, Side Chat, Pull requests, Tests and Debug): they keep one width whatever opens or
closes beside them and have no resize handle. **Flexible** tools (Browser, Terminal, Review,
Artifacts, Document, Files, iOS Simulator, Android Emulator and Desktop;
`FLEXIBLE_DOCK_SURFACES`) resize between a minimum and the dock's ceiling. When a flexible and a
fixed tool share the tool column, the column follows the flexible rules.

**How the width is shared.** The thread keeps its
minimum whatever is open: 560px from 1100px up, 360px below
(`--octant-wide-primary-min`, `WIDE_PRIMARY_MIN`). Inspection can raise that minimum. The tool
columns take what is left, up to the one width they ask for and, unsplit, half the workspace
(`dockWidthCeiling`); the resize handle stops there too, and however
many tools are open, that width does not change. A split takes more only where the window has
it beside the thread's minimum, and elsewhere the two sides share what there is (see
[Tool lifecycles](workspace-tool-lifecycles.md)). A width the person drags to stands until the
next tool opens, which widens a column that is too narrow for it. The room a
tool holds while its tab is open, after a restart too, is not saved.
When the window cannot hold even the dock's own minimum beside the thread's, the thread gives
first, never under 360px, and only then the sidebar, down to its minimum. Navigator's panel
is part of what the window holds. The panes
of a split keep 440px each beside the side panel (`splitPrimaryMinimum`); the side panel gives
first. A click inside a tool moves nothing, and a pane appears at its final size. Environment
remains available even when the thread has room for only one view. The bottom panel may use at
most 38 percent of the viewport height while preserving 320px for the primary workspace.

The right dock follows the active pane and never leaks another pane's content.
The dock and the bottom panel both step aside while a reader route (Board,
Inbox, pull requests, issues, Archive) holds the pane, since one thread's tools have nothing to
do with a page about many. A selected Project pull request may keep Review open beside its list.
Both keep their tabs and their height and return
with the thread, and their toggle leaves the reader rather than closing a
region that was only stepped aside. The bottom panel hosts
exactly Review, Terminal, Browser, Files and Side chat. The dock can host
Review, Pull requests (open rows for a checkout thread's Project), Files, Document
(after a file choice or a turn writes a document), Browser, Terminal, an artifact, Plan (only for a
real plan artifact), Decisions (for an existing thread), Delivery (only for a configured target),
Agents (when
children exist or explicitly invoked), Tasks (opened by the person; see
[Thread view: Plans and task lists](thread-view.md#plans-and-task-lists)),
Artifacts (a folder or checkout thread in a Project on this host), Simulator, and
Side chat. Only an existing checkout thread outside a server Project reads and
follows changes to Delivery destinations, once its primary view is ready.
The Artifacts tool lists the thread's Project's artifacts, scoped by
the host as the Artifacts page is, and opens one by `canvasId` in the
dock. The artifacts this thread made come first, then the rest of the Project. The open artifact
has its version
picker beside its title, and **All artifacts** returns to the list.
A text thread has no Project to list, and a server Project's thread is not offered
it (maintainer request, 2026-11-13). A Markdown or
text file a checkout turn creates or rewrites, and an artifact a folder or checkout turn
authors, open in the dock beside the transcript once, the first time they appear: the
offer never moves focus from the composer, a rewrite never reopens a tab, and a
tab the person closed stays closed. Document
reads the file through the same host-authorized open the editor uses and
renders Markdown with the preview's own viewer.

In a local folder or checkout thread, choosing an existing Office or PDF file in
Files opens Document beside the conversation, with its name, folder and
read-only preview. Offer [Edit](workspace.md#editing-local-office-files) for
supported selections in an authorized local Office file. A compact picker
switches among the last eight explicit choices in this pane and thread.
Keep those choices for up to eight pane and
thread combinations in this window. A later choice supersedes a pending
citation or file lookup. While Document replaces Files in an unsplit dock,
suspend Files and preserve its editor tabs and drafts until the person
returns. Keep these choices separate from Outputs and from what is open in
Artifacts. **Open in tab** opens the loaded file in the workspace. **Refresh** keeps the reader's
place following the
[preview rules](workspace.md#panes-and-content-navigation). An existing checkout change notice can refresh the selected document when its path is
affected. It never picks a file or opens a closed tool.

With no open tab, the dock opens on the **Open a tool** launcher
([Side panel tabs](#side-panel-tabs)). A tool the thread cannot use yet is dimmed there with its
reason in view under the name, the Simulator in a Project without an iOS app included. A tool
chosen there takes the keyboard: the Browser in its address, another
tool in its first field, else in the tool itself. The +'s menu, opened from the keyboard, lands
on a menu item. Choosing a tool or dismissing with Escape returns focus to
the +, and a press outside dismisses the menu. Opening a tool in the dock leaves the
bottom panel open. Only a tool the panel is already showing moves out
of it, because one instance appears in one region at a time; Terminal
immediately attaches or starts and preserves one server session when moved.

Browser and Terminal are repeatable right-dock workspaces: choosing Terminal
from the side panel's + creates a new tab identity, an isolated Terminal
session, and a stable numbered label when siblings are open. Choosing Browser
brings forward an unstarted page or adds a page when there is none to reuse.
The first Browser page opened in a
thread is the thread's shared page, the one the agent's Browser tool uses. A
Browser page opened while that page is live opens a context of its own and
says so to the host. A page of its own is the person's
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
dock opens the thread's shared Browser tab for a page no tab holds; the
host lists a page while it is still opening, and a cold headless start
outlasts the read that announces it, so the dock also waits for the pages this
window's Browser tabs are opening before it opens a tab for an announcement,
and opens none for a page one of them opened.
Files, Document, Review, Agents, artifacts,
Plan, Delivery, Simulator, and Side chat are singleton destinations. One instance
still appears in only one region at a time.

Without a saved show or hide choice, a wide window starts with the right dock open and a narrow
window starts with it closed. The bottom panel starts closed. An explicit dock show or hide is
restored per window; merely mounting the default records no choice, so an initial narrow frame
does not become a saved close. The active-pane eligibility rules below still determine whether
dock chrome is shown.

A welcome, Project, or other pane with neither a bound thread nor a valid
launchable tool keeps the dock closed and draws no panel toggles. So does a new task's
pane before its thread exists, whatever its binding will be, with a Project chosen as well: no
dock, no bottom panel and no controls for them, and nothing opens them, so the window's
saved choice is neither shown nor changed there; once the task has a thread the
window's own choice applies again (maintainer request, 2026-11-18). Restored presentation for
another subject never makes unavailable
chrome visible.

## Side panel tabs

**One bar of tabs.** Every open tool is a tab of its own, but the Browser, which is one tab
whatever its pages (see **The Browser's pages** below): each Terminal session a
tab ("Terminal", then "Terminal 1", "Terminal 2" while there are several), each pull
request opened beside the thread a tab named `#N` with its title as tooltip (**Review** is for
local diff review), and
every other tool one tab named for the tool. A tool's tab draws its close under
the pointer only, over the end of the name, which fades beneath it; the keyboard closes
with Delete, and a touch screen draws every close beside its name. A pull request opened with
`Open as a tab` is a standalone `code-pr` tab in the workspace, with or without a
checkout thread in view. A tool tab shows its whole name or its icon alone, with the
name as its tooltip and accessible name, and can be dragged from anywhere. The selected tool
keeps its name. Tabs that do not fit fold into a **…** button ("N more open
tools") whose menu lists each folded tool by icon and name, and choosing one moves no other tab.
An icon-only tab closes from its context menu.
On a Mac the bar's empty run moves the window. The tabs are a
tablist named "Side panel" with one Tab stop: the arrows, Home and End move
between tabs and bring one to the front.

**Open a tool.** With no tool open the panel holds this launcher. It leads with the tools that
fit the thread: the common ones, then every other tool with
something going on. A tool shows its name, its letter and what is going on in it now:
**Review** "4 files", **Tasks**
"3 open", **Terminal** "Running" ("2 running" for more than one), **Agents**
"2 working". The remaining tools wait behind one **More tools** row that says
how many there are and unfolds in place, with the devices under **Devices**.
A count that arrives late never moves a
tool under the pointer. A tool's letter opens it, folded or not. The words come from what the
window already holds;
only the count of changed files is read, from the board, while the launcher is
in view. A quiet tool, an unread fact and a stale count say nothing, never a
zero. The pull requests linked to this thread follow, by number and title;
one opens in its own tab.
The launcher and **Add tool** use one grouping: the common tools (Browser,
Terminal, Files, Review, Decisions, Pull requests, Side Chat and Navigator)
first, then **More tools** and **Devices**.

**The +.** The side and bottom panels' **Add tool** menus offer the tools
available in that panel. **More tools**, **Devices** and
**Related pull requests** open in place and appear only when populated.
A tool's row carries the same live words as the launcher's, except the changed
files, which only the launcher reads.
**Recent** keeps the last two tools chosen from the secondary groups directly
available while this launcher is mounted, subject to the same availability
checks. Related pull requests shows the count from the existing repository
listing and the first five requests under the repository name. **Show N more**
reveals the rest. Search covers the whole listing
without first expanding it. Each request uses its reported state. Back or Escape returns to
the group entry. A tool the thread cannot use yet stays disabled with its reason. A tool
already open is marked and described as open.

**Find a tool or pull request** searches all groups by tool name, request
number, title or repository. The menu opens with the cursor in the field, so
typing searches. Tab or `/` returns to the field. Down moves to
the first enabled result, Enter chooses it and Escape clears a search before
leaving a group or closing the menu. Outside the field, **B** opens Browser,
**T** Terminal, **F** Files, **R** Review, **P** Pull requests and **S** Side
Chat wherever available. These tools show their letter on their row.
Choosing Terminal
opens a tab of its own, even while the bottom panel holds one, which then steps
aside with its tabs kept. Choosing Browser brings its start page forward,
adding one if needed. Where neither panel holds that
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
panel**, its **Minimize to picture-in-picture** hides the panel
without ending the Browser's session and shows its live picture-in-picture card
([Browser picture-in-picture and minimize](workspace.md#tool-lifecycles)), and
its **Close Browser** closes every page at once, with no question,
each page's context ending as a page's close always did. A middle press or Delete
on a tab closes it as its close does, and closing the tab that held the keyboard hands it to the tab now
in front, else to the +. A tab dragged along the bar marks the place it would take. Closing a tab
closes that tool as closing a tool always did: a page or a shell the + added
ends with its tab, and the thread's Browser page ends the thread's session. The
View menu's **Show or hide the terminal** and its chord close the thread's
Terminal when it is the only one open; where an added Terminal, or a folder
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
in, so after a move it runs on until the host ends it.

**The Browser's pages** stand in a row of tabs under its address
bar, and the row keeps its height with Find, feedback or a notice open.
The tabs scroll together when full, and **New page** stays beside them at every width. It reuses
the start page
when one is open. With one page open the toolbar has the same **New page**. A page that has not
started is the new page already and offers none. The page New page brings to the front takes the
keyboard in its address. Restored empty placeholders share one start page in this
row. Pages with a context or a live report stay distinct even if their titles
match. The arrow keys, Home and End move between pages, with Delete,
Backspace, Mod+W and a middle press closing one. Choosing the Browser's tab
shows the page that was in front when it last was, and a new page opens after
the last page, in front. The same row stands in the narrow sheet. The bottom
panel holds one page and has no row. Reordering pages within the row is not
built. While the agent uses a page, that page's tab says so,
whichever page is in front, and **Take
over** is offered while the page in front is the one it uses.

**Two pages side by side.** With two or more pages, and where the window holds
two sides, the toolbar has a button that puts the next page of
the row (the one before, from the last page) beside the page in front, and
pressed again shows that page alone. The two pages share
one toolbar and one page row, which speak for the page in
front. That page is marked, and the other's tab is
described as shown beside this page. Clicking in either page, or choosing its
tab, brings it to the front where it stands. Choosing a third page, or opening
one, puts it in the place of the page in front, so there are never more than
two. Closing one of the two shows the other alone. The line between them moves
as the split's does, by drag and by arrow keys, and the panel asks for the same
width as a split. The pair belongs to the Browser, not to the panel: while
another tool is in front, or the Browser is one side of a split, the pair waits,
and it comes back with the Browser. It is remembered with the thread's panel. A
split of the panel itself still never holds two pages.

**The split.** **Open to the side** shows that tab beside the tab in front, and
the panel splits in two. The side that takes commands is the
open tab, and the other is described as also in view. Choosing another tab while split shows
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

**The narrow sheet.** At 960px and below the side panel is a sheet docked to
the stage's right edge, never over the composer of the thread beside it, a card that asks
(folded or open) or the composer's pill, and it leaves some of the thread in view.
At 680px and below it takes the whole width instead, a page over the thread with **Back to
thread** in place of its Close, and it still stops above the composer, so a message can be
written and an open ask answered
while a tool is open. Environment in a pane that narrow is the same sheet with the
same way back. The same tab bar heads it,
with one tool shown at a time, no split and no dragging, and a **Close side
panel** button, which closes the sheet; Escape closes it too while
the keyboard is inside it, unless something in it answered the key first. It
takes the keyboard on its Close as it opens and gives it back to what opened
it as it closes. Nothing outside it is inert: the thread beside it scrolls and
answers clicks, and the composer under it takes typing, so a tool and the
thread are read together (maintainer decision, 2026-12-18). A dialog, a menu, a toast, Settings
and the narrow
sidebar drawer always stand in front of it, and a native Browser page in the thread under it
leaves the window
where the sheet covers it. A stored split stays for a
wider window.

## Environment tool

The thread header opens Environment using the
[inspector placement rules](#right-dock-and-bottom-panel). It lists facts in four parts, whose
names are for assistive technology: the computer with the folder, Git, what runs, and usage. Room
parts them, never a line (maintainer request, 2026-12-31). The computer and the folder say where
the work is, so their names stand in the quieter ink. Servers and Agents have their name over them
in small type, because their rows do not say what they are. A figure and a button never give way
when a row is short, and a count that has no room is left out whole, never cut.

A list that is longer than what matters now ends its rows in view with **Show N more**, where N is
what a press shows. The rest unfold under it, so neither that row nor the keyboard's focus moves,
and it then reads **Show less**. What the host itself left out is said under the list as "N more not
shown".

A row with nothing to say is not drawn, and neither is a part with no rows. Some rows keep
their word because its absence would be a claim: Changes says **None** for a
clean checkout and **Reading** while it is read, Context says **Reading**,
**None yet** or **Not reported**, and Automations says **Not available** when
its first read failed.
The whole summary, including running servers, stays one sentence for assistive
technology.

1. **Computer and folder** (Computer and Project in text threads) leads with the host's name, then the
   folder's row described under Git. On this computer's own
   thread, in the desktop app, **Open in** and the application's name is a row under the folder,
   with that application's own icon. It opens the
   application last chosen (the first in Settings order until one is), and
   **Choose the application to open in** at its end has a menu that opens the
   checkout in the chosen one and remembers it. With one
   application there is no menu. The
   applications are the host's own fixed list
   ([Tool lifecycles](workspace-tool-lifecycles.md)); the window names a thread
   and an application from that list and never sends or receives a path. A
   browser, another computer's thread and a checkout on a server get **Copy
   path** at the end of the computer's row instead, once the path is known: the folder is not on this disk, and
   a local folder with the same path must never open in its place.
2. **Git** (Thread where there is no repository).
   - The **folder's row** names the Project, with the checkout's kind as its
     value (Main checkout, Worktree) and, on a second line, where commands run
     when that is not the folder itself. It opens to the rare things about the
     folder, closed by default and kept as the person left it while the checkout
     is re-read: **Move to Project…** whenever another active checkout Project
     exists, **Working folder**, **Paths**, the Project's extra folders,
     **Thread folders and repositories**, and moving or sharing the thread
     ([Moving a personal conversation](hub-and-spokes.md#moving-a-personal-conversation)).
     It opens by itself when a move needs the person, and when a menu or the
     palette asked to move the thread.
     Working folder shows where commands run even in a read-only view: it names
     the root or shows the relative directory in full. Name a shared folder and
     explain that Git, Review and pull requests still use the checkout. An
     unavailable binding stays unavailable. Paths holds the full Project path,
     repository root if distinct, worktree and working directory, each labelled
     with its own copy action; paths wrap. A shared folder label alone cannot
     establish an absolute directory: never append that folder's subdirectory to
     the worktree.
   - The **branch's row** names the branch, or `Detached` and the commit's first
     seven characters with the whole of it in the tooltip and the spoken name.
     The name opens **More Git actions**, a menu that starts with **Open Git** and
     holds the branch's own actions, New thread in this Project, Delivery
     destinations, and the Project's pull requests (**Refresh pull requests** with
     the reading's age, **All pull requests in this Project**, **Pull request
     review settings**). The row ends with **Commit or push**: the button reads
     **Commit** while there is something to commit, else **Push**, and beside it
     stands how much it takes, `6 files` or `2 commits`. The tooltip and the
     spoken name say both. With nothing to commit and nothing to push there is no
     button; a branch the host could not count still offers Push (maintainer
     decision, 2026-12-30).
   - The **files a commit would take** stand under the branch while Environment is
     pinned, in place of their count: up to eight, each by its name with its own
     lines (`+6 −1`), or a word where no line says what happened (New, Deleted,
     Renamed, Conflict). Two files of one name also say their folder. A press
     opens Review at that file. `N more` ends a longer list and opens Git, which
     lists them all. The host names the first twelve in the same Git reading that
     counts them, and never reads Git a second time for them. An older host names
     none, and the count stays (maintainer decision, 2026-12-30).
   - **N commits behind** with **Pull**, counted against the ref the host's
     background fetch keeps current, and a line when that fetch is paused
     for credentials, a time-out or a missing remote
     ([Background fetch and pull](code-worktrees.md#background-fetch-and-pull)).
     Both only when true.
   - **Changes** opens Review and says what the thread's branch changed against
     its base, committed and uncommitted together: `Changes vs origin/main +368 −234` (maintainer
     request, 2026-12-27). The base is the branch the thread's pull request would
     propose; the host counts from where the two parted, with local Git alone,
     and prefers the remote's copy of it as the background fetch left it. Where
     no base is known, on an older host, and where the edits undo the commits,
     the row counts what is uncommitted instead and names no base: `Changes +128
     −34`. How many files that is stands beside Commit and in the row's name. The
     files and lines are those a turn's own list of changes counts: the lines of
     files not yet added to Git are in the total, and a new folder counts as the
     files in it. A binary file has no lines, so where files changed and both sides
     are zero, or no lines were counted, the row says `4 files` and never "+0 −0";
     with neither files nor lines counted it says **Uncommitted**, and a branch
     that changed nothing says **None** and opens nothing. To keep the
     reading quick the host counts the lines of at most 200 new files, 2 MB each
     and 8 MB in all, reads a binary one only far enough to know it is binary,
     and gives a second to list the files in new folders; a folder it could not
     list stays one entry. When a new file's lines are left out that way, or
     could not be read, a line under the row says **Lines not counted · Some new files**, with the
     bound in its tooltip. The row reads the
     checkout's one Git status observation, on opening the thread and after each
     settled turn. Its name says all of it in words ("Changes, 14 files, 368
     lines added, 234 lines removed against origin/main, 3 files not committed.
     Open Review"). While the host is still
     reconnecting the checkout after a restart the row says
     `Connecting repository…`, and it keeps `Repository unavailable`, with the
     reason in words, for a checkout that cannot be read.
   - The order is the branch, the thread's **pull requests**, **Create pull request** where it is
     offered (a named branch with no open request of its own), the thread's
     **issues**, Changes and, in checkout threads, its **Sources** (the image attachments). Pull requests and
     issues stand in every checkout thread that has them, on a server and in a plain folder too. A text thread shows its counts here
     (Turns, Attachments, Sources) and leaves out one
     whose value is none; **Memory** appears only when unavailable.
   - Environment stays filled while the thread's Git page stands in its place.
3. **Running** shows only what is there.
   - **Servers** on this computer: each of this checkout's by its address, opening
     it in the Browser, four in view. Under the address stands what the server is, by the name its
     project writes (**Vite**, **Next.js**) with the program that listens, and
     what is wrong with it (**Not responding**, **Not checked**). Under the pointer and with the
     keyboard's focus a menu with Copy, Stop and the rest about the server stands at the row's end,
     and by touch it always shows. The ones running
     elsewhere stand behind **Other servers** and their number. Hiding them never stops or removes
     them.
   - **Agents** leads with waiting runs, then other active runs. A row shows who runs it by the
     provider's mark, the task, a sign for its state and its elapsed time. The words Waiting and To
     review stand beside the time, since they ask something of the person; the other states are in
     the tooltip. The accessible name includes task, state,
     elapsed time, provider and model where reported. Each row opens that
     run in Agents and offers **Stop** in its menu when available. **Previous
     agents** holds completed, stopped and failed runs, newest first and open from the start, six in
     view (maintainer request, 2026-12-31). The button beside the name opens Agents, and its tooltip
     counts the runs by state.
   - **Computer use**, only while a session exists, can show or hide its floating live card
     (hiding never stops the session, and approval and stop stay on that card). A hidden active
     Browser can show a live preview over the thread
     while its pages stay in the [side panel](#side-panel-tabs).
   - **Goal** where the thread has one, and **Automations** where the Project
     has any, folded behind their count.
4. **Usage**
   - **What is left of the plan** the thread's own account runs on, in at most
     two rows: its shortest and its longest limit, each a row of dots with `62%
     left` or **Limit reached**. They draw the reading the window already holds and ask the host
     for nothing. The reset time is in the tooltip and the spoken name ("5-hour
     limit, 62 percent left, resets at 18:20"), an old reading keeps its figure
     and says its age (`39% left, 5h ago`), and an account with no reading, or
     one on another computer, has no rows. A row opens Settings › Usage.
   - **Context** shows the reported percentage used, as a row of dots and a figure. Where the
     thread offers **Compact session**, through the composer's own confirmation and host path
     (maintainer request, 2026-11-16), the row ends with it from the share where the message box
     shows its ring, and where no share was reported. Before that it stands inside the row, since
     there is room and nothing to do about it (maintainer decision, 2026-12-30). The row opens to
     the token counts and what fills the window; a reported estimate
     carries ≈ and an accessible “Estimated” label. With used tokens but no named
     maximum it says **Not reported**.
     A word in place of the figure has the whole sentence as its tooltip. The renderer never
     invents an estimate.
   - **This thread** is the figure the composer's popover and the Agents tool call **Used by this
     thread**, as the row's spoken name does. It counts input and output
     tokens across this thread's recorded requests, with no date filter.
     A capped scan or excluded record reads **Incomplete**. Withhold the
     total if a request has no usage: the row reads **Not reported**. Show **No usage yet**
     for an empty reading. Opening the row shows the split (`55.2K in · 1.9K out`), the request
     count and how many lack
     usage, **Open Usage dashboard**, and a **Spend ceiling** row when
     Settings › Usage › Show spend ceiling is on (off by default) or a ceiling is set on the
     thread or its Project, or has refused a turn (the Project page follows the same rule;
     maintainer request, 2026-11-17). A ceiling that has refused a turn is why
     the thread stopped, so its row then stands in the list itself, under
     Context. Its popover holds the four fields (tokens, turns, hours, US
     dollars), Set, Raise and Clear, the money note and every refusal message; Escape or a press
     outside closes it without changing the ceiling.

**Add…** at the end holds what a person can give
the thread: New automation, Follow up later, Wait for another thread,
Set a goal… (folder threads, while it has none), and Link an issue… and Link a pull request… (checkout threads).
What it opens comes into view and takes the keyboard.

**A thread on a server.** This computer reads nothing of such a checkout or folder, so Environment
claims nothing about them. Its first row names the server, with **Copy path** for the folder there.
The folder's row names the Project and says which folder on the server it is, or **Worktree** for a
thread that made one of its own, whose folder the window is not told. In place of the branch and
its changes stand **Git on the server**, which opens the same Git page as anywhere, and **Create
pull request**. The message box says none of it. On a paired device, which has no Environment, the
box keeps the server and the folder, and its plus menu the two actions
([Server Projects](server-projects.md#panels); maintainer decision, 2026-12-30).

The branch's part of
**More Git actions** is Switch branch…, Move to a new
worktree…, New thread on another branch…, and Worktrees. Move to
a new worktree… appears only for a thread on the checkout it shares with its
Project, greyed with the reason while a turn runs or under Plan; its dialog
(loaded when opened) says its one decision in two lines (the thread moves to
a worktree of its own on a new branch, with its uncommitted changes), keeps
the rest under **What happens** (the Project's folder keeps the changes; the
session ends and the next message continues), takes an optional branch name,
and after the move
names the new branch and repeats that the source still has the changes
([Architecture: moving a thread into its own
worktree](code-worktrees.md#rebinding-and-managing-worktrees)). Switch branch… appears only while
the host
reports a readable local Git checkout — a remote root or a plain folder has
no local HEAD to move, and neither gets it — and waits, greyed with the
reason, while a turn runs: switching under a running turn would move the
ground beneath it, so the host also refuses mid-turn. New thread on another
branch… opens the ordinary new-task draft in this Project on the New
worktree choice with its Where > Start from picker already open and loading
the checkout's real refs; it is absent without a connected, readable
Project. **Move to Project…**, in the folder row, opens the same dialog the
sidebar row menu opens, never a second move surface, whenever another
active checkout Project exists, even one the host would refuse: the dialog
lists every destination and greys the refused ones with the reason — a
different folder, the thread's working folder being bound to its current
Project, a remote-root or unavailable checkout, or a provider policy the
thread's provider or model fails, naming the unknown instead when the
model is not yet known. With no other active checkout Project there is no such
row.

**Switching a thread's branch.** The Switch branch dialog reads the working
tree as it opens — the status entries and the state token, one observation —
and lists the checkout's existing local branches beside it as one choice of
radio rows (the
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

**A new branch for uncommitted changes.** `create-git-branch` makes a local
branch at the checkout's current commit and moves the checkout onto it, with
every uncommitted change left as it is, staged or not; it never resets,
stashes or commits (maintainer request, 2026-12-26). It follows a switch's
rules: the person's act only, from a window or a device they paired at Full,
with no agent path; refused while a turn runs or starts, on a server Project
and on Plan; and approved below Full access as a switch is. Git's own rules
decide the name, a name already taken is refused and never reused, and a
checkout with no commit yet has nothing to start a branch from. The state token
is the one the stage and commit form reads, since what that form lists is what
the branch carries. The new head is journaled as a switch's is. The phone sends
it as the first step of [a commit on a new branch](mobile-maturity.md); if the
commit after it fails, the branch stays, the changes stay uncommitted on it,
and the phone says both. The desktop has no control for it yet.

**The Git pane.** Commit or push opens one pane for the checkout's changes, headed by the
branch, **Pull** and **Refresh changes**. Each changed file is a row with a checkbox, its type's mark,
its name, its folder, its line counts and its change's letter, as in Files. The word for the change ("partly included" when only
some of the file is staged) is in a tooltip and in the row's accessible name. A file Git gives no
lines for (an untracked or binary one) has no counts,
and so has the last file of a diff the host cut short, whose count would be
low. Ticking a file stages it and
clearing it unstages it, each through the same `stage-git` and `unstage-git`
operations and approvals the pane always used; a head checkbox includes or
leaves out every file. A partly included file shows the checkbox's dash, and so
does the head while some but not all of the list is included; pressing a dash
includes the rest. The head's count ("3 included") is the rows with a tick or a
dash, and Commit names the same number. A conflicted file is neither: Git
leaves it out until the person ticks it, which marks it settled. **Discard
changes** sits on a tracked file's row while the pointer or keyboard is on
it, and asks before it discards. The commit message has a small **Suggest** that drafts
one, then **Push** (naming the remote) and **Commit** (naming how
many files go in). While Commit is greyed, one
line says what it is waiting for: a file, a message or both. The
chosen file's lines are drawn by Review's diff view from
the diff the same Git observation carries: choosing a row's name shows that
file, and until one is chosen the first file with lines to show (a file Git does
not track has none, and says so in one line). When the host kept only part of a
large diff, the pane says so, in Review's words ("This diff is
truncated and is not complete."), and a file past the cut says its diff is not
shown instead of reading as a file without changes. A clean checkout says
"Nothing to commit". Under Plan
the rows show their change only; nothing stages, discards or pulls.

**The Review tool** is described under [Review layout](#review-layout). Its **Commit** opens the Git
pane and commits nothing itself, and stays away from a comparison that is not the checkout's current
changes and from a thread in Plan.

**Moving a busy thread.** The Move to Project dialog offers turn timing while
a checkout turn is executing or waiting for the person's input. An idle thread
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
settle before it dispatches.

**The thread's pull requests.** After Changes come
up to 50 requests linked to this thread, open and draft first, then merged, then closed.
Each group runs newest first. A [stack](#pull-requests-and-issues) keeps its
layers together, bottom first. The first five open and draft ones stand in view; the rest, and every
merged and closed one, are behind **Show N more** (maintainer request, 2026-12-31). With none open,
the newest stays in view.

A row leads with the state's mark and the title, on up to two lines. Under it stand the number, the
checks, what else changes the next step (its place in a stack, conflicts, a review that asks for
changes), and the next action. A merged or closed one in the opened fold takes one line. The states
are the host's: open, draft, merged,
closed, and **Queued** for one in the merge queue. All but open are also said in a word, and an
auto-merging one reads **Merges when ready**.
"No review", "Approved" and the lines added and removed are only in the row's name, the lines in its
tooltip too.

An open or draft request shows its checks as a mark, alone when they pass and with words when they
do not: `2 failing`, or `19 of 26` while they run. When individual runs are
available, this opens their popover. The count is passed of total, excluding skipped, neutral and
cancelled checks. The whole row opens the request; the checks, the next action and the "…"
menu are controls of their own. The row's name says the state, the checks, the counts and the
lines in words. The host sends each of these facts only when its refresh
read it: the line counts and checks come with the list read, auto-merge with it
and with the single-pull-request read, and the merge queue from one read-only
GraphQL query per refreshed repository through the same `gh`, on the same
explicit or background refresh; that query reads the 100 most recently updated
open pull requests, so one in the queue beyond them reads as open. A snapshot from before a fact
was recorded, a
pull request known only from a thread, and a failed queue read send nothing for
it, and an absent fact draws nothing (never a zero, never "0/0"). A merged or
closed pull request keeps its line counts in its tooltip and has no checks or merging state.
Pressing a row
opens that pull request as a tab of the thread's pane, named by its number
(#917), with the Pull requests page's reading view and its Merge; its More actions menu ends with
**Unlink from thread**, which journals the
person's unlink on the thread: the thread stops listing the pull request and
stops being one of its linked threads (for babysitting and line notes too)
until the thread touches it again or a person links it, whatever the branch or an earlier
operation said, and across a repository rename. The thread keeps its newest 50
unlinks; an older one lapses. The page says when the unlink is done or why it
was refused. Only a person may unlink (maintainer decision,
2026-11-24), at a window on this computer or on a device they paired at Full; a
routine, an agent grant, a device paired at a narrower level and an unproved device are refused
(maintainer decision, 2026-11-25). A menu beside the row, shown on hover and keyboard focus and
always on touch, holds what a pull request's menu holds everywhere, and ends with **Unlink from
thread**; a refusal is said in the window's notices.
The list is the host's cached reading: opening the card
reaches no forge, and the link is built from the repository and number, never
taken as text. The host sends at most 50 and a count of the rest, which the
list says as "N more not shown". With no linked requests nothing is drawn.
An open or draft pull request ends with the one next step it waits on, by
what blocks it first: **Resolve ↗** while it has conflicts, which opens its
conflicts on GitHub; **Fix ↗** while its checks fail, which opens its checks on
GitHub; and **Merge** once it is ready to merge, which opens the pull request,
whose Merge asks for the method before it acts. A pull request already in the
merge queue or set to merge on its own offers no Merge, and a merged or closed
one offers no step (maintainer decision, 2026-11-24).
The Project's own open pull requests are under **More Git actions**.

A person can also link a pull request by hand (maintainer request, 2026-12-31), in every kind of
checkout thread and under the same rule for who may. **Link a pull request…** under Add… opens the
thread's pull requests, each with Unlink, and one field that searches the open ones the host already
holds for the Project, by title, number, author or branch. The field also takes an address on the
Project's GitHub host, `owner/repo#12`, or `#12` in the thread's own repository. One the host does
not hold is read once, because the person asked for it, so it is listed with its title and state.
When that read fails the dialog says so and still offers to link it by its number. A pull
request outside the Project's repository is refused with the repository that is read, since it could
never be listed, and a GitLab merge request is refused as its unlink is. The thread keeps its newest
50 links. Of a link and an unlink of one pull request the newer holds, across letter case and a
repository rename. A window that may not link, or whose host is too old to, is not offered it.

**The thread's issues.** After its pull requests come
the issues the thread is linked to, then every other GitHub and Linear issue its
tool calls created, commented on, edited, closed or reopened, open ones first,
then finished ones (closed, done, canceled), each newest first. An issue both linked and written
to is one row. Linked and open ones stand in view, at most three, and the rest behind
**Show N more** (maintainer request, 2026-12-31).
A row is a pull request's: the state's mark, the title, and the reference under it. Where the
tracker sent them, it ends with the issue's priority as a small mark and who has it by a letter; the
tooltip and the row's name say both in words, with the state and that it is linked. The repository
is named only where the list has more than one. GitHub has no priority of its own, and an issue
known only from a tool call has neither fact.
A link holds no title or state, so the window asks the connected tracker for
each linked issue, at most ten, through the same reading the chips in a message
use, when the card opens and again after a tool call wrote to an issue
(maintainer request, 2026-12-27). Until it answers, and where no
tracker is connected, the row says the reference alone. An issue on another
GitHub host is never asked for on github.com. The others say what the latest
call reported and ask nothing. A linked row's menu holds **Linked issues…**,
the dialog that links and unlinks; **Link an issue…** stands under Add….
A row opens the issue's page outside Octant: a GitHub address is built from the
repository and number, and a Linear one is the address the call's result gave,
so a Linear issue without one is a plain row. The host lists a GitHub issue only
in the thread's own repository or one the window's pull-request reading already
covers and only while GitHub is not revoked, and a Linear issue only while
Linear is switched on and connected on this host, which it reads locally; that
list reaches no forge (maintainer decisions, 2026-11-23 and 2026-11-24).

On the phone, a thread's header button (Views and panes) is the one way to
reach anything beside the conversation. Its sheet lists the full-screen views
the host would fill (Browser today); choosing one replaces the
transcript, and a Conversation chip leads back. It also opens Environment, Review,
Context & usage, and Agents, read-only. Environment
and Review appear only on a checkout thread. Commit, push, Stop, and steering a
subagent stay at a window, and a subagent is shown by its counts rather than
one row per run, because AgentRun reads authorize a local window only. The
reads it uses and the gaps are in
[Mobile maturity](mobile-maturity.md#exists-today).

## Browser toolbar

A control appears only when it applies:

- **Who uses the page** is said in words: who may use it, who holds it, how long it idles, or that
  the agent cannot use it. While the agent uses the page Octant says "The agent is using this
  page", names the profile when it is not Private, and offers **Take over** in words; with several
  pages the page's own tab says so. At rest it is in the profile's tooltip.
- **Take over** or **Hand back**. While a remote owner holds
  the page, **Reclaim locally** replaces both, because a hand back is refused until the page is
  reclaimed.
- **Stop recording** while the person records the page.
- The **extensions** button, when an extension is on in the page's profile.
- The **profile** control names its profile (Private, Project, Personal or a named account) at
  rest, imports cookies into a stored profile and signs out of one (see
  [Cookie import](browser-profiles.md#cookie-import)).
- **More Browser actions** holds Screenshot, Record, Draw on page (only in a folder or checkout
  thread's Browser), Find on page, Zoom in, Zoom out and Reset zoom (desktop),
  Open in default browser (desktop), Login permission, Hand
  back while a remote owner holds the page, the agent-availability recovery
  action, Dock on the Zen desk and Stop this Browser session, each only when it
  applies; the menu is absent when it would be empty.

The address takes the rest of the row. At rest it says whose page it is in the strong ink and
the rest of the address quieter, and it leaves out `https://`. `http://` stays, except on this
computer. The host is always the page's real one: what stands before an `@` is never drawn as it.
When there is no room the host keeps its end and the path gives way first. The first
click takes the whole address, so typing replaces it, and dragging still marks a part.

When the bar is too narrow, the profile's name goes first, whole, and leaves its icon. Then
controls move into More one at a time under the same name, a status as a
first line there, and the profile's choices, its cookie import and its sign-out go last. Back,
forward, reload and the address always stay.

Where the host refuses this window the thread's browser as a whole, the pane is the
shared [state of a tool that cannot open](../../DESIGN.md#toasts-and-notices)
alone, "This window can't use this thread's browser" with the likely reasons, and no
toolbar. A refusal
about one page keeps the toolbar and says in a person's words whose page it is
("This page is open in another window.").

With no page open the pane is a start page: recent pages first and then running
local servers when available, each with its name and where it is, told apart by what runs it and
its port. The host gives
the renderer a listener's process name, inferred framework, working folder,
Project label and port, never its command line or script.
With neither list the page offers **Start browser**.
Pressed before an address is entered it puts the caret in the address field and
opens nothing.
The address and start action both name
the visible note about thread isolation and who shares the page as their
accessible description. Opening the tool or a blank page starts no session.

A page that did not load says so with its
address, the likely reason and **Try again** ("Nothing answered at
127.0.0.1:9. Check the address, or that its server is running.") for as long as
the page shows that failure, the tab shown again after another tool included.
The host's read of the page says only that an action failed, so the window
remembers which page's load failed, where it was going and the page it failed
on. Once the agent has moved that page on, a failure of its own keeps the
host's words.
A screenshot or a stop that fails on a page that did load keeps them too, since **Try again** would load the page anew and lose it.
A web pane draws no picture of the page before it under that row, and the
address field keeps what was written, never the Browser's own error page
address. An address written without a scheme is taken as `https`, except one on
this computer (`localhost`, a name under `.localhost`, `127.x.x.x`, `0.0.0.0`
or `[::1]`), which is taken as `http`: a server there rarely has a certificate.
A page the person stops leaves no address behind.

**Find on page.** **Find on page** in More, or ⌘/Ctrl+F with focus in the
Browser pane or in the page itself, opens the thread's find field ("Find on page", up to 512
characters) with "n of m" or "No matches" as a polite live line, **Previous
match**, **Next match** and **Close find**. The count follows the two steps and Close ends the
row, so an empty count leaves no hole between the field and its steps. Typing searches the page in front and emptying the
field ends
the search. Enter and Shift+Enter step like the buttons. Neither steps when
the field is empty or the page reports no matches. Escape or Close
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
out**, each disabled at its end, and, off 100%, **Reset zoom**, which names the level. The levels
run from 25% to 500%, Chromium's own range. While the page has the keyboard, Octant takes ⌘/Ctrl+F
(find),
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

**Page tools.** Under a page the Browser pane ends in one toolbar ("Page tools"): **Pick
element** and **Point at something**
(the two ways of pointing at an element: for the message, or to leave a note),
**Draw on page**, **Box on page** and **Text on page** (each opens
the drawing on that tool), **Refresh notes**, and
**Cancel**, which ends whatever is armed (pointing, picking, or the open
drawing, where it reads **Discard the drawing**) and is disabled while nothing
is. An armed tool is pressed
(`aria-pressed`) and a tool that must wait
says why in its tooltip. What the armed tool waits for, or what the host last said about a
note, reads as a line beside them, and the count of notes, whose tooltip says they go with the
next message, opens and closes their list. A live page is a window-level view and
nothing can be drawn over it, so the toolbar stands under the page, and arming a tool resizes
nothing. Pick element and Draw on page are in More Browser actions as well.

**A headless page, live.** While the pane is visible it shows a headless page
live, as a paired browser and the phone do, without taking it over: the agent
keeps acting on the page and the picture follows it. When the live view is
refused, withheld or drops, the pane shows the page's still picture and tries
again shortly. The rules are in [Browser for agents: watching a headless
page](browser-agent-tool.md#a-paired-device-holds-the-page).

## Board

The Board is optional and shows active folder and checkout threads. The two share
server-authoritative statuses and the reason the host gives for each. The view
draws them as lanes, a pure reading of status and reason in the domain policy
(`threadBoardGroup`), in this order (maintainer decision, 2026-12-23):

| Lane          | What it holds                                                     |
| ------------- | ----------------------------------------------------------------- |
| **Needs you** | Waits on an answer, a permission or a decision from the person    |
| **Working**   | A turn is under way                                               |
| **Finished**  | Its latest turn came to an end and it is not settled yet          |
| **Waiting**   | Waits on something that is not the person, such as a restart      |
| **Paused**    | Never ran, failed or was stopped, with nothing under way or asked |

A thread from before settling replaced Done can still carry the old completion
mark. While one does, a sixth lane, **Settled**, stands last and holds it.
Nothing new gets the mark, so without such a thread the lane is neither drawn
nor named, and settled threads are in the sidebar's Settled group. Running work
and a request put a thread in their own lane, whatever old mark it carries. The
host keeps its original status names for older clients: Ready, In progress,
Waiting and Done.

Lanes are panes side by side, parted by room (maintainer decision, 2026-12-31). Each stands under the slim
heading bar every list has (mark, name, count and why its threads are there) and scrolls inside
itself; a wide lane sets its cards side by side. **Focus**, the default, names the empty lanes in
one line at the page's foot. **All columns** shows all five.
The choice is **Columns** in the View menu, beside grouping
and the checkout board's layout. It applies only to the open status board, including
its narrow layout. Project grouping and the List layout keep their own
presentation. On a wide board the List's Project, branch or folder, agent and age stand in
columns that start at the same place in every part, and what only some threads have follows
under the title. A board with no thread at all says so once and draws no lane.

A card is a quiet fill without an edge: its title, then what it does or waits for, then one line
with its Project, branch, changes, provider and age. A card that asks shows the question and its
answers last, and its age is how long it has waited. The whole card opens the thread.
A card says what is its own: what it asks, that it was cut off, or that it is catching up after a
restart. Missing Git facts alone never
imply a blocker or a finished turn.

A card keeps its place while the pointer rests on the board, and stands under
its new lane once it leaves. A finished card can be
[settled there](workspace.md#settling-a-finished-thread) with **Settle**, under the pointer or
the focus and always on a touch screen. The card then leaves at once, under the pointer too,
and a double click settles only the card it began on.

A lane left out by the filter is neither drawn nor named among the empty ones. A thread with an old
mark has no filter chip: it shows while every chip is chosen. **Refresh board** stands with the
board's age.

[Branch conflicts](workspace.md#boards-and-integrations) share one warning, with each pair shown
once. Each pair has a **Preview branches** action and
closing the dialog returns focus to that action while it remains visible.

A narrow window stacks the lanes as a grouped list. Under a heading that is not a status, a card
says its own with a mark and the word; elsewhere that word is only for a screen reader. Threads
with no Project stand together under **No Project**. A stale read of
something the row shows says "Details may be out of date".

A card shows the thread's live activity (the latest subagent line, and nothing while none has
reported) or its [waiting request](workspace.md#boards-and-integrations). This is a reading
surface and cards cannot be dragged.
Thread listing, pull-request snapshot and per-thread runtime reads overlap
where independent.

## Zen

Zen is a desk: the place to follow several threads at once, of any kind,
beside their terminals, a browser, an artifact and notes. No other surface mixes
modes; a split tree holds one. The account menu, the command palette and
Settings › Keybindings name it the Zen desk. Zen is dark in both themes: it wears the person's
theme in its dark mode over a light window, menus and dialogs opened on it included,
and gives the window its own theme back as it closes. The way out, **Exit Zen**, is always in
words. Every card is a window: its title bar moves it, every edge and
corner resizes it, the arrow keys nudge it and Alt with the arrows resizes it,
and it stays exactly where it was left. There is no pan or zoom; everything is
on the one screen, and a drag or a resize stops at its edge. A folded window is
resized in width alone and opens as high as it was. A press that
slips by a few pixels is still a press.

A window smaller than the one the desk was arranged in squeezes it: the cards
come closer together by one share until all of them stand inside. Where that
would make a card too small to use, the cards are tiled instead.
Both are drawn and not stored. The person's arrangement returns with the larger
window, and a move in the small one never replaces it. A card moved
or sized on a squeezed desk is stored alone, at the place the same share gives it
in the arrangement and inside the arrangement's edges. The share is held while the
window keeps its size and the space its cards, so no other card shifts. A place
on a tiled desk belongs to that window: it is not stored, and it is kept, also
while Zen is closed, until the window's size or the space's cards change. The
arrow keys follow the same rules.

A new card neither squeezes nor tiles a desk that stands whole in its window. The host puts it
below the last ones and knows no window, so its
place can run past the edge. The window then gives that card the nearest place
that stands whole inside and stores it, once. The new card may stand over others, but never on the
very corner of one, so **Tidy** can
always bring it out. No other card moves. On a desk arranged in a larger
window it keeps the place it came with, until the window has room for the others and
gives it one. A card already there when a window first draws the desk counts as part of the arrangement.

A conversation that waits for an answer has the height to be answered in. On a tiled desk the
other rows give it height, timers, notes, lists and links first, then terminals and artifacts,
then other conversations. A
squeezed desk is tiled where its tiles show more of what waits. The heights stay
once a request is answered, so nothing moves under the pointer that answered it,
unless that gives another request room for its answers. A card the person has
placed on a tiled desk holds them all, also what a request was given while that
card was being dragged. A desk drawn whole is the person's own, and no request
lays it out again.

In the card the request comes before the rest of its thread. The conversation
gives way first, then the composer, though never while a message is being written
in it, and folding the request brings both back. Options or a plan higher than the
room for them scroll. Where the question and its answers do not fit, one line in the
request's place says what is asked and opens the thread: nobody answers what they
cannot read.

A message is being written while the caret is in the composer and the composer holds
something a person put there: words, a pill or an attachment. An empty field holds no request
back. A dictation is a message being written wherever the caret is,
because a microphone that records is never out of sight, and so is a composer with one
of its menus open, because the menu stands on it. A menu, a dialog or the command
palette over the desk has the caret on loan and gives it back, so a message stands there
as it closes, also when the request came meanwhile. Nor is a message left by a control
that drops the caret, as the **+** does while it takes in a chosen file, and a file as it is taken
out. The caret of a field that gives way waits on the card's
own content, where a key answers nothing, sends nothing and moves nothing, or with the
dialog that has it. It is in the field again when the composer is back, once the request
is answered or folded, unless the person has gone elsewhere on the desk. A thread takes no caret
as its card opens.

**Tidy** re-tiles every window in reading order into the room the
surface has, and that becomes the arrangement. All twenty a space can hold then stand inside the
smallest window, 900 by 600px, none over another. While the browser window is open its side of
the desk is left to it,
since its page lies over every card, unless the room beside it cannot hold them all. A space that
has never been arranged is tiled the same way once, when
it opens, and that tiling is written down as each window's own geometry, so
nothing jumps when a person first drags one.

Nothing brings back what a person wrote, so × asks first on notes with
words in them and on a checklist with items, and a space's × asks unless that space is
in front and empty. Minimize is offered beside the × under the pointer or
the keyboard, and always on a window that is folded. Windows, bars and sheets are the
[floats' glass](../../DESIGN.md#translucency), the same in the desktop app and in a browser. Reduced transparency or
increased contrast, the app's or the space's own, turns them opaque. A desk with nothing on it says what it is for in one line, with
**Pin a thread**. Add terminal and Add browser list the threads they
can open in,
the focused card's first: a terminal runs in a checkout thread's checkout and a
browser in a folder or checkout thread's browsing context, under that thread's
authority. The browser is a window too. It moves and resizes for the session,
and minimized it is a key named **Browser** beside **Tidy**.

A thread on the desk works as it does in a pane, whichever Project it belongs
to. While the desk is in front of a window, the host counts every thread on the
space it shows as shown by that window: its thread cards, its terminal cards
and the thread whose browser is docked beside them. A minimized card, and one
paused out of view, still stands on the desk. The host reads each thread's
Project from the thread's own record. Leaving the desk, removing the card,
showing another space and switching Zen off each end that reach, and a space
that is not in front reaches nothing. It reaches no further than a pane does: a
turn still acts only on its own Project, a Project that is no longer active is
refused, and a paired device gains nothing from a desk. A window draws the
desk only once the host has recorded it as open, because a card reads its
thread at once. A closed window has no desk in front of it. A window that shows
its workspace makes sure the host has the desk closed: after it closed with the
desk open and started again, after Zen was switched off over an open desk, and
after an exit the host refused. It tries a few times, with longer waits, while
the host does not answer. The desk's thread list also offers a checkout
thread whose folder nobody has checked since the host started; opening the
thread checks it. A thread whose folder is known to be gone stays off the list.

A live card draws what its thread waits with, in the stack a pane draws it in
and answered over the same connections: a tool of an extension, a site the
browser wants to open, an automation or a change to Project memory the agent
proposes, an image or another offer, what Octant's own agent or one of its
subagents asks, and what a coordinator's worker asked its person. The card is lent
what a request needs. For a text conversation that is the host's address, which
gives its card checkpoints, thread mentions and the review of linked threads too.
Who may answer is the host's to say and the same as in a pane. A proposal, an
offer, a tool's request, and a site's that names no Browser profile are listed and
answered in the window whose turn raised them. Any window that can open the thread
answers a tool's or a site's that a routine raised, and a tool's that a paired
device did. A paired device gains nothing.

A card reads its requests as it opens and when something changes, which is a
notice from the host or another reading of the window's list of what waits.
Several cards are live at once, so beside that it reads them only every 30
seconds, as a thread at rest does. That brings back what a failed read left out,
and shows the question of a text conversation's subagent, which comes without a
notice. A folder thread's card is given no notice of its own requests and reads
them every second. What a coordinator's worker asked its person is in the window's
list alone, so when a reading of that list fails it waits for the next change. A
coordinator's rows for its workers, its proposals to start workers, and a request
to move a thread or to link a computer stay in the thread's own pane.

A card is a reading of one thread. A card that is not streaming reads its
computer, mode and Project, and why it is paused; its head has said the rest. It
does not print a stored ISO timestamp or a provider instance id.

A card that is paused or folded draws no request, so it says **Needs you** with the kind of what is
asked, and never that it is paused. A paused card reads "This thread is
waiting for your answer.", and a press on it opens the thread. A press beside the line selects
the card. A live card draws the request itself. What waits does not change
which cards are live. The desk is told by what the window knows already: the
sidebar's marks, and the host's list of what waits, which the window reads once
more as the desk opens, closes or changes its threads and never on a timer. The
Inbox behind the desk keeps its rows meanwhile, and an answer half written in one.
A closed desk is told nothing. A wait that neither holds gives no mark: one past
the list's first 128, a proposal, an offer, a tool's request or a site's that
another window is to answer, what a subagent of a text conversation asks, and what
stays in the thread's own pane.
A decision that a finished turn left gives none either, as nothing waits for it.

A low window gives its few lines to the conversation, so a card always shows some of the answer.

Navigator's sheet lists what needs the person: the thread's name, what it asks, its Project and the
age. A thread already on the desk says **On desk** where the others offer **Pin**.

Moving and removing a checklist's line are
offered under the pointer or the keyboard, with Alt and the arrows as well.
Notes and checklists say so only when a save failed. A link card says the address it goes to and
offers **Open
link**; a YouTube address also plays in the card. A field that does not hold a web
address keeps what was written and says what to write; a site written without
`https://` is read with it. A timer says in words when it is complete, and its state to a screen
reader always.

Zen's keys are Threads, Add, Navigator, Appearance, Hide and Exit Zen, each named to assistive
technology, and one without its word has a tooltip. The folded dock keeps Show Navigator bar and
Exit Zen.

Threads, Add, Navigator and Appearance open in one place, next to the key that opened them.
One is open at a time: opening another takes its place, and pressing the key of
the open one closes it.

The Threads sheet is titled **Pin a thread** and says which computer its threads are on. A row pins its thread. A thread already on the
space says **On desk**, and its row brings that window forward
instead of pinning a second one. It names a thread's
lifecycle only when it is not active. Asking the Navigator lives
in the Navigator sheet, which shows the conversation as a thread and says in one line
whether it can change the desk. The Appearance sheet has the picker from Settings, with every background Octant has
([Zen, themes and other computers](application-ground.md#zen-themes-and-other-computers)).
Under it a person dims the background, sets the windows' opacity and chooses a picture's
fit and effect. Escape closes the open sheet
and only leaves
Zen when none is open. Pinning and adding a timer show no notice, because the card that arrives
says the same thing. What a person does need to read stands where no window is, with its own
**Dismiss**. A press on a window that stands
behind another acts on that first press.

## File editors

One line stands over an open file, in Files, in a file's own tab and over a file a
reply mentions. It says the folder the file is in, or the whole path where no tab
says the name, and ends in how many lines were added and removed since the last
commit, **Review**, **Save** while something is unsaved, and the file's menu,
which also holds Open externally and Editor settings. A narrow file gives up the
counts first and then Review, which the menu holds too. The line keeps its height
whatever it says, so the code never moves while the person types. Unsaved work is
the dot on the tab and the Save button, and is said aloud to a screen reader. A
save that failed says so in words. What a language server reports stands in one
line under the code, and its problems open upwards from there.

The lines the last commit does not have carry a dotted green mark between their
number and the code. Code has [one set of colours](../../DESIGN.md#colour-roles-and-surfaces)
in an editor, in Review, in a reply and in an artifact. Source/preview switching retains selection
and undo. Conflicts show a bounded disk-versus-draft comparison
with explicit keep-draft or discard actions. A selection proposal or replacement
review stays a separate disclosure with its own before/after
comparison and an explicit apply action. Behavioral detail is in
[Workspace: File editing](workspace.md#file-editing).

## Pull requests and issues

Pull requests and usage surfaces use explicit loaded, refreshing, stale,
rate-limited, empty, unavailable, and error states. GitHub is asked when a
person refreshes or [opens the list](workspace.md#boards-and-integrations),
and `gh` only for open/draft rows. Connected repositories refresh
with at most four concurrent reads, then reconcile in stable Project order under
the global preview bound. Known closed or merged identities are recovered
separately. A signed-out host has one notice that names the host, says what to do, and offers
**Retry** and the sign-in command with **Copy command**. Copying never executes the command. Retry
refreshes the list in its existing scope, only the thread's Project in the
dock. Other hosts' results remain available. Show a host only where
the same owner and repository name occur on different hosts. Stale cached data is visibly stale
and includes the date and time of the last successful refresh when known.
Provider usage follows the same
provider-neutral context/limit model and preserves unavailable values.

**Issues.** The repository chooser
offers All repositories when the host has recent repositories, then the real
catalogue with folders, search, paste, paging and
access details. With no recent repository, the page asks for a choice. A new
view starts on the current Project's repository if it is recent, otherwise on
all recent repositories. In a narrow page the selected issue takes the list's place
and Back returns to the list.

The window holds one Issues view in memory. Returning restores the repository,
filters, search, ordering, loaded pages, selection and both scroll positions.
It reuses pending reads and skips another catalogue read for 30 seconds after
a fresh list. After that, or on Refresh, the list and selected issue update in
place. A small refresh indicator leaves the last successful age and selection
in view where space permits. Retained stale rows and stale issue detail offer
Retry beside the warning. Refresh also checks the recent repository list in All repositories.
Picking a repository includes it in that list immediately. If pages in the
same repository overlap, Load more and Refresh keep the most recently
updated row per issue number and apply the selected sort. If the first
read found no repositories, returning tries again. Losing access to one
repository leaves the others readable. Across repositories the newest 20 from each arrive as each
read ends,
up to four reads at a time, with progress and any refusals shown. A temporary
failure leaves previous rows marked stale. Access loss drops the affected
content. A change of host connection, observed GitHub account, grants, plugin
availability, mode, Project or Project repository discards the view. Late
answers from an earlier scope or selection cannot replace the current one.
No issue text or search history is written to storage.

A closed issue says why it was closed, as GitHub reports it: Closed as completed, Closed as not
planned or Closed as duplicate. An issue
GitHub gives no reason for, or a reason this host does not know, reads plain
Closed. While Closed is chosen the page also
offers All closed, Completed and Not planned; it applies to one repository and
to All repositories alike, and leaving Closed forgets the choice. GitHub's
repository issue list cannot filter by reason, so Completed and Not planned read
through GitHub's issue search, which has its own tighter rate limit; the list
ends at search's first 1,000 results.
GitHub Project status is not shown, because reading it needs access the sign-in
does not ask for.

The issue reader offers **Start a thread**, which
opens a checkout draft with the issue attached as its Create from context.

**One list page.** A page's Refresh says in its tooltip how old the list is ("Refresh issues ·
Updated 6m ago"). The bar says it in words only when the last read failed ("Couldn't refresh ·
Updated 6m ago"), since the rows are then older than a person would think. Pull requests also has **Saved views** and a menu with the repositories' settings and
**Babysit pull requests**. The list has the page to itself until something is opened, which then
stands beside it. An empty list says so once. A search or filter that
matches nothing says "No issues match." with **Clear search** (or **Clear
filters**). A list left with no rows clears the reader.

A list that cannot be read shows one notice with one Retry, the same on GitHub and
Linear. Over rows from an earlier read it says what went wrong, when to try again ("GitHub
reported a rate limit.
Try again in 15 minutes.") and "Showing what was loaded 12 minutes ago", so
old rows are not taken for current. Linear keeps the rows it last read under the notice as Issues
does, when the failed read asked for the same list. Refreshing the Linear list keeps
the issue being read open; another
search, filter or workspace is another list and closes it, and a read that no
longer lists the open issue closes the reader too. An issue that cannot be read shows "Issue
unavailable", the reason and its own Retry in the reader. A failure is said once: when the list and
the issue opened from its kept rows both fail, the reader holds the one notice and
its Retry reads both again.

**The pull request list.** A row says its state, its checks and any separate blocker. Its Pin,
watch and More
appear on hover, keyboard focus or selection and stay visible on touch and narrow layouts. A
pinned request or active watch keeps its mark, except that a row under the **Pinned** heading does
not say it again. Which requests are listed, **Needs me** among them, is chosen in **Filter**. While
a search narrows the list its count keeps the total and adds how many match
("5 pull requests · none match"). Checks are said apart from the request's state, in the words
**Checks passing**, "Checks failing" and "Checks pending". The status, branches and
stack position remain available on hover and to the keyboard. The filter has no Labels, Closed or
Merged, because the snapshot holds no label or closed pull request. The list groups into
**Pinned**, **Needs
your review**, **Your pull requests** and **Other open** when pinned items or the
signed-in GitHub login distinguish them. Grouping by repository gives each group a menu holding
Auto-refresh, Agents may merge, Agents may push to the default branch,
Agents may replace their own branch,
Agents may comment on pull requests and Refresh on GitHub. A GitLab Project's
menu holds Agents may merge, Agents may comment on merge requests and
Refresh. A Project on neither supported forge is
one notice, never an empty block. Where agents may merge is on, the
group says so and the Repository settings button says so in its
name and tooltip. **Babysit pull requests** opens
with every listed request that has a linked thread ticked, so Start names how
many it will watch. The dock shows the same rows as one flat list with no menus.

**A pull request's page.** Pull-request state is one shared mapping (`code/pullRequestState.ts`)
used by the review panes, the lists, the chips and the
Inbox's GitHub rows. The page has Summary, Changes, Timeline and Guide. Whether it can merge, what holds
it back and Merge stand at the foot of each. A merged or closed request says so and offers no Merge.
A note on a line opens under that line, takes the keyboard, and gives it back to the line when it is
added or cancelled. Markdown in descriptions, reviews, and comments strips HTML comments, normalizes line breaks
outside code fences, renders `<details><summary>` blocks as native collapsible
disclosures, preserves Octant's no-auto-fetch privacy rule for remote images
(surfacing clickable screenshot chips that open a keyboard-navigable zoom
lightbox only when clicked), and highlights `[P0]`–`[P3]` / severity review
findings. Raw HTML is disabled. Older reviews and comments collapse when there are many. **Ask
about this pull request** opens a thread with a specific question about it, and never covers a row
or a control.

Failures, missing reviews, stale or loading data and an active merge are always shown in full in
Summary. The Merge button names the selected method, and both its menu and the inline
confirmation show the head and target branches.

**Stacks.** Open pull requests of one repository that each build on the one
before (its base is the other's head) are shown as one stack (maintainer decision, 2026-11-25).
The host reads the stack from the
cached snapshot's branches, every row of it the window may read, and asks the forge for nothing;
a list that shows part of a stack still says the true place. A stack is one
line of two or more. A fork's pull request is in none, because its head names a
branch of another repository; neither is one, the top included, whose head branch
another open pull request shares, nor one that several are based on, since that is usually a
long-lived branch on its way to another. The place reads "2 of 4", with "Layer 2 of 4 of a stack,
on #12" in the tooltip or accessible name. The hover card, the thread's Environment list and
the Pull requests list (under any sort, inside any group) keep a stack's layers
together, bottom first.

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
approval surface. Who may merge (a person, or a checkout thread the person
allowed) and what the host checks are owned by
[architecture](../architecture.md#one-thread-and-its-bindings).

**One pull request menu everywhere.** Every pull request row, chip, card, thread mention and page
header uses one shared `OctantContextMenu` right-click menu, and a matching `…` menu where shown
(maintainer decision, 2026-12-06):

1. **Open in side panel** (opens or focuses the pull request's own `#N` side-panel tab).
2. **Open as a tab** (opens a standalone `code-pr` content tab, with or without a thread in view).
3. **Open in Browser** (disabled only in text threads).
4. **Open in system browser**.
5. **Copy link**.
6. **Unlink from thread** (only when a thread is in view and linked to that pull request).

A request's own page and its Review pane use the same menu with what only that page can do
(**Refresh**, **Close** or **Reopen**). A GitLab merge request, which opens nowhere else in
Octant, offers **Open on GitLab** there and what its page can do.

Primary click opens the pull request in its side-panel `#N` tab when a thread is
in view (or in the Pull requests reading surface), and Cmd/Ctrl-click opens it
in the system browser.

**Pull request mentions in thread text.** Inside user and assistant message text,
Octant recognises full GitHub pull request URLs pointing to a connected
Project's repository, held `owner/repo#N` tokens, and held bare `#N` tokens (in
a thread whose Project resolves to a connected repository), rendering each as a
pull request [reference](../../DESIGN.md#transcript-rows) with an
`OctantPreviewCard` hover card drawn from held local data, primary click to open
in the side panel, and the shared right-click menu (maintainer decision,
2026-12-06). Recognition reads only already-held local data, makes zero network
requests, and never links or attaches a pull request to the thread's journal.

A resolved issue uses the
closure reason or workflow type when the tracker already returned it. Hover and keyboard
focus open the same preview, which says checks and reviews apart from the state.

**First-frame open.** Opening a pull request from any list
or chip paints its held facts (state, title, number, branches, author, status)
on the first frame while reading the cached detail and refreshing from GitHub in
parallel without blanking held content. On the host, detail queries and
refreshes scope remote resolution to the target Project and reuse cached remotes
rather than re-reading every Project's Git remotes on each open (maintainer
decision, 2026-12-06).

## Git history in Review

History has search (Enter searches, emptying it returns the whole
history) and the branch, and says how many commits it shows ("13 commits · main"). A
semantic commit table virtualizes its rows. The branches Octant makes for its own work are not
listed among a row's refs, nor is a remote's own pointer to its default branch. The whole row opens
the commit.

A row opens an immutable commit comparison inside Review, against a named parent. The list stays
beside the open commit where the pane has room for both, from 840 px. In a narrower pane the commit
takes its place. The commit's subject shares a row with the way out: Back at its start where the
commit took the list's place, Close at its end where the list is beside it. Either
restores the history list and keyboard focus; search, branch choice, and loaded pages stay
within that thread/checkout presentation, not the URL or journal. Search results
show individual nodes rather than inventing graph edges across omitted commits.
Loading, unavailable, no-result, shallow, and truncated states remain explicit.
Historical file inspection is read-only. File disclosures mount only their open preview. Unified and
Side by side are a compact Settings row for checkout threads, used only until this window
stores a layout for that thread.

## Review layout

Review shows how much changed ("7 files changed", +214 −61), its views (Working tree, Local
commits, History), and the diffs, which stay the main reading. The controls stand at the end of the
pane's bar, and only those that act on what is on the screen. The
working tree has the More review actions menu
(Unified or Side by side, Ignore whitespace, Select Git hunks, Reset) and a
refresh that re-reads the comparison, findings and checks. An open commit has the
same menu without the hunks, History's list has Refresh, and Local commits has Ignore
whitespace and Refresh. For the working tree it also says:

- "N new files not shown" when Git counts new files the diff leaves out;
- the recorded checks ("No tests run") and the findings still open; a resolved or dismissed
  comment asks for nothing more, and a finding says that the code changed since only when its own
  file did, and only while it is open;
- its scope: checkout changes only; extra Project folders are not
  included; local only, GitHub review mutation unavailable.

The list of changed files takes the diff to a file, and shows the full path on hover or
keyboard focus. Side by side shows one file at a time. Each file has its own head, which folds its
lines and stays at the top while they pass under it. A
file asked for by name, there or from Files, opens with its head at the top of the list. The code
starts in the same place in every file and keeps it when another file is folded. The head names the change in words (New, Changed, Deleted,
Renamed), and its mode in words when it matters (Made executable, Symlink), never git's text. The
file's actions are Open, Attribute lines, Discard and Provider checkpoint, with
Continue on phone in its menu. Added and removed lines keep their signs, line numbers and original
text. Long lines
wrap at every width, preserving indentation and the original line numbers. Between two parts of a
file a line says how many unchanged lines are left out, in both layouts.

**Attribute lines** marks the modified gutter on a text file in Changes and in
a final turn's captured review, in Unified and Side by side. The legend names
the turns and other line origins. The working comparison must still match
the file on disk. Captured review reads the exact final capture shown,
including after the checkout changes. Older captures may be unavailable after
Git cleanup.

## What's new card and announcement

After an update the person chose finishes applying, the full sidebar shows one small card.
Pressing the card opens the notes dialog, and it has a "Dismiss" button. Either
answer acknowledges
the update, so the card shows once. Octant remembers which notes were
acknowledged as well as the version, and an update that brings the same notes
shows no card. A
release that announces something therefore changes its notes too. The collapsed icon rail never
draws the
card and does not acknowledge it; it waits for the sidebar to open. A browser
or remote client has no card.

The notes dialog (from the card, an announcement or General › Updates) shows
the version, the release's name and the rest of the notes. It says the notes come
with Octant and reading them contacts no network. The notes are the release's own text and are
never fetched.

A release may bundle announcements beside its notes: one to five. They replace the card as a
modal dialog that shows one announcement at a
time, with its picture, title, body and answers. "Not now" is on every step, and the primary
button opens the notes, labelled "See what's new" unless the announcement names
its own. With a single announcement the dialog opens with
focus on the primary button and has no paging.

With several, a position line ("2 of 3") is part of the
dialog's accessible description; it is a polite status, so each step is read
out. "Back" is absent on the first announcement. "Next" is the primary button on every
announcement but the last;
on the last the announcement's own button (or "See what's new") takes its
place. An announcement that names its own action keeps that button beside "Next" on its step. Left
and Right arrow move between announcements
unless focus is in a field or widget that uses them, and stop at the ends;
Escape closes. Focus stays in the dialog and lands on the primary button after
each step.

The set is acknowledged once, however it ends: closing at any step, pressing an
action, or finishing the last announcement acknowledges the update, and neither
the dialog nor the card is shown afterwards. The acknowledgement is the app
version, which names the whole bundle, so changing, adding or removing an
announcement means a new release and the set shows again.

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

A short tour of three small panels points at the real controls. Each stands beside its control with a
title, one sentence, which of them it is ("2 of 3"), Back, Next (Done on the last) and Close ([Guided tour](../../DESIGN.md#guided-tour)). The card
never covers the control it points at, the account row, the
start screen's question, the composer or the line under it, or a notice in the window's stack. A
request that waits for the person's answer is never
covered: the card stands on any side with room.

| Step | Points at                                            | Says                                                             |
| ---- | ---------------------------------------------------- | ---------------------------------------------------------------- |
| 1    | The composer's box, without the queue held over it   | Choose the Project, the model and what the agent may do          |
| 2    | The first thread in the list (or the rail's button)  | Each one names its Project, and those at work gather at the foot |
| 3    | The side panel's button in the thread's header       | Files, Review, Browser and Terminal open in the side panel       |
| 3    | The account face or row, where no thread is open yet | Providers, appearance and permissions                            |

A step whose control is not drawn (a hidden sidebar, a narrow window, a text
thread with no side panel) is skipped, and the count holds
only the steps shown, so it never points at nothing. The ring and card follow the
control as the window is resized or the layout changes; a step that loses its
control mid-tour drops out, and the tour ends when none is left.

Focus moves to Next when the card opens and returns to where it was when the
tour closes (the account menu row when that element is gone). Escape closes the
tour; Left and Right move between steps unless focus is in a field or a menu;
Tab stays within the card. The card is a non-modal dialog: it does not trap
the pointer, and the page behind stays usable. Under reduced motion, from the system or the
setting, it does not fade.

It is offered once, to an installation that starts fresh: while first-run setup
is unanswered the window records that the tour is due, and once the host reports
setup completed the tour opens as soon as the window is quiet. **Skip setup**
leaves the tour entirely optional, including after a mode change or relaunch.
While the tour is due, **Take the tour** stands at the foot of New thread. After completion the
automatic offer waits while a dialog or menu
is open, Settings or Project
create is up, a What's new announcement is showing, Zen is active, or the Inbox
counts anything that needs attention, and it closes if a dialog opens over it.
Only a surface drawn on screen counts: a popover kept mounted while closed (the
start screen keeps some) neither holds the offer back nor closes the card.
A person who finished setup before the tour existed has no record and is never
offered it. Showing the tour's card, however it was opened, records it as seen in
the same renderer-local storage the host notices use for their dismissals (no host
setting, network call or count); a card whose code cannot load records nothing, so
the offer returns on a later start. Where the storage cannot be read the offer may
come back too, which is harmless. The account
menu's Help group offers "Take the tour" at any time, in any window with the
sidebar showing, whatever the tour's record says; it always starts at step 1
and records nothing else. Chosen beside an open Settings, it closes Settings first,
since the controls it points at are under it.

## Mode-specific utility chrome

An existing text thread offers [Decisions](decision-inbox.md) from the tool menu.
A text thread admits the Agents dock when helpers exist, it was explicitly requested,
or its tab is retained; see the [workspace rule](workspace-tool-lifecycles.md#subagents). It also admits
the Tasks dock tool while the thread shows a task list, or while its tab is
retained, so the side panel's + can offer it; nothing opens it for the person
(maintainer decision, 2026-11-24). A text thread also admits a read-only Files
dock tab only when the person opens a file a reply cited; the `+` launcher never
offers an empty Files tab in text threads. Navigator and a pull request the person opened
are dock tools there too. A text thread's side panel shows for its
agents or an open tool, or when the toggle in its header asks for it, since the
panel's + is the only way to its tools. A text thread has no bottom panel. A text thread's artifact opens
as a content tab beside the thread (**Open artifact**). Folder and checkout threads both keep Browser in the dock. Use
[Settle](workspace.md#thread-visibility-and-completion) to put a thread aside.
Folder threads with a legacy Done mark offer **Reopen**.

## Shell edge cases

- What an application ground covers is in [Application ground](application-ground.md).
- Whether the window draws its own window buttons can change while the app runs:
  entering full screen takes the buttons' room and the dragging row
  away, and leaving it brings them back, with no reload. Windows, Linux and a
  browser never have them; Windows and Linux keep the system's own title bar above
  the page.
- At its narrowest the sidebar still holds the window's controls whole. Overflow and Add tool
  controls never sit under window controls.
- Global destinations other than a Project's pull requests hide unrelated dock content and are
  mutually exclusive.
- Descriptions and discussion of a pull request
  use shared Markdown without executing HTML or fetching remote images. The
  original description remains available when unsupported HTML is omitted.

## Readability and scroll containment

Native document scrolling is clipped: Settings
occupies a fixed viewport while content and navigation scroll independently.
A terminal turn cannot present an unresolved tool call as still running; it
shows Unfinished unless the tool has its own recorded outcome. Usage resolves
known provider and task names locally, with original identifiers in tooltips.

## Sidebar operation progress

Sidebar operation progress and results stay visible until dismissed or replaced
by a later operation. The
notice has a keyboard-accessible Dismiss action. Export files remain in
downloads and hand-off documents remain in the dock; this single latest-result
surface is not a notification history or queue.

## Reserved keybindings

Settings › Keybindings refuses to bind a global action to a chord that text
fields, the message editor or the desktop Edit menu already answer, and says
which command the chord is: `Mod+Z` (Undo); `Mod+Shift+Z`, `Mod+Y` and
`Mod+Shift+Y` (Redo); `Mod+X` (Cut); `Mod+C` (Copy); `Mod+V` (Paste); `Mod+A`
(Select All). A saved override on one is reported and the action uses its
default. The Review page's and the terminal's own actions keep their own chord
rules. The reason: the message editor and the window's listeners act on the same key press.

In checkout threads, **New coordinator** defaults to `Mod+Alt+C`. **New thread** keeps
`Mod+N` in every thread. Both can be rebound.

Zen's default is `Mod+Alt+E`. A chord saved for Zen
that another action also holds stays with that action, and Settings marks Zen as
the one that will not run.

Navigator's default is `Mod+Alt+A`, held by no other default and no desktop
menu item. It
answers in a text field, because the composer is where a question usually
occurs to a person and the chord types nothing there. Reply detail's cycle is `Mod+Alt+R`, and
Dictate is
`Mod+Shift+D` (maintainer decision, 2026-12-07). On Apple hardware Option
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
picker, `Mod+Shift+E` the effort picker (the model picker on its reasoning control),
`Mod+Shift+A` access, `Mod+Shift+X` the worktree picker (Where) and
`Mod+Shift+G` the branch picker (Where on its Start from list) (maintainer decision, 2026-12-07).
They answer anywhere in the
window except the code editor, a terminal, a Browser page, a dialog or another
text field, and act on the composer that holds focus; else, unless a page covers
the workspace, the one that held focus last; else the only one shown. A pane's
composer kept mounted but hidden behind a capture or an image never counts. A chord only opens its
picker, and the
person picks; a composer without that picker, or with it disabled, opens
nothing and leaves the key alone. **Raise the effort level** and **Lower the
effort level** step the same composer's reasoning level one step through the
command a pick sends, and ship with no chord. The composer answers its own:
**Send the other way** (`Mod+Enter`, `Mod+Shift+Enter` while `Mod+Enter`
sends), **Send the first queued message now** (`Mod+Shift+Enter`, folder and checkout threads) and **Edit the last queued message** (`Alt+ArrowUp`, with the caret at the
start of the prompt). The open model picker answers **Show the previous
provider** and **Show the next provider** (`Mod+Shift+ArrowUp` and
`Mod+Shift+ArrowDown`), which share their chords with the terminal cycle
without competing for them. All are listed under Composer in Settings ›
Keybindings, after every earlier action, so a chord a person already saved on
one keeps it ([Thread view](thread-view.md#composer-behavior)).

Moving between threads has its own actions, listed last for the same reason.
**Open the next thread in the sidebar** and **Open the previous thread in the
sidebar** (`Mod+Alt+ArrowDown` and `Mod+Alt+ArrowUp` on Apple hardware; **Not
set** on Windows and Linux, where Control+Alt+Arrow switches workspaces or
rotates the screen, so the person records a chord there) open the row below or
above the open thread in the order the sidebar draws, wrapping at either end.
**Open visible thread 1** to **9** (`Mod+1` to `Mod+9`) open the nth drawn row,
and do nothing when fewer rows are drawn. Settings › Keybindings draws the nine as
one row, **Open thread 1 to 9**, whose chord is recorded once with the digit left
open. The order is read from the rows the
sidebar already draws: filters apply, a folded group and the Snoozed and Settled
shelves hold no place in it, and the renderer adds no host read. The numbered
jumps ship **Not set** in a browser client, where the browser keeps `Mod+digit`
for its own tabs; the desktop app has no tabs to protect and takes the default
(an action marked desktop-app-only in the registry). Like the composer pickers,
none of them answers in the code editor (which adds a cursor on `Mod+Alt+Arrow`),
a terminal, a Browser page or a dialog. An open scoped list takes `Mod+1` to
`Mod+9` first: the New thread Project list and the open model picker pick their
own entries, and a number with no entry does nothing there rather than opening a
thread behind the list. **Stop the running turn** (`Mod+.`) stops the turn of the
composer the chord reaches, under the rules of the composer chords above, through
the same command as the Stop button, so the host's refusal applies unchanged and
a thread with no turn running leaves the key alone. The code editor keeps
`Mod+.` for Quick Fix, and Escape is not used because it already closes cards,
pickers and Find. Some Linux input methods (IBus) take `Control+.` for emoji
entry; there the person records another chord. **Send and go to the next thread that needs you**
(`Mod+Alt+Enter`, Composer) is a composer chord
([Thread view](thread-view.md#composer-behavior)).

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
one key finds a command, the other a thread (maintainer, 2026-12-04). No other default and no desktop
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

The command palette shows a row's shortcut where it has one the person can bind. The last row
under any search is **Search messages for “<words>”**, which opens
the full search on the words typed.

While a checkout thread is in view the palette lists **Find in repository** and
**Go to file** under Workspace. Each opens the same dialog as its chord
(`code-content-search`, `code-file-search`) for that thread's repository.

A scripted workflow's question is a row in **Needs you** titled "<workflow>
asks: <title>", with the mode and how long it has waited, and it opens the run.
Each of its choices that asks for no reason is a command of its own, "<choice>:
<workflow> asks: <title>", which answers it through the run's route. A choice
that asks for a reason has no command: it is reached through the row.

A tab of the Project browser's agent-page strip names the page, the thread that owns it and "Agent
active".

## Terminal actions

A terminal's More terminal actions menu stands in the bottom panel's toolbar
where that hosts it. In a side panel tile the same actions are on the
terminal's own context menu and in the command palette. Nothing floats over the output's lines.

**Find** (`terminal-find`) opens a find bar: `Mod+F` on Apple hardware, `Mod+Shift+F` on Windows and
Linux, where
Control+F is the shell's, and remappable. It searches the output and its
scrollback as the person types, marks every match, says "2 of 7", and steps with Enter,
Shift+Enter or its arrows. Escape closes it, clears the marks and gives the
caret back to the terminal (maintainer decision, 2026-12-07).

A terminal keeps 10,000 lines of output above the screen by default, which
Settings › Editor & terminal › Terminal scrollback changes from 1,000 to
100,000 for this client ([Settings](settings.md#groups-and-pages)). (Maintainer
decision, 2026-12-07.)

Where the starting folder is known, the terminal shows it. A restart in another folder takes
precedence over the thread's
working directory. The label says where the shell started, since the host
does not report later directory changes.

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
leaving a thread, closing the window) has nothing to ask. Settings › Editor &
terminal › Ask before stopping a busy terminal, on by default, turns the
question off for this client. The question protects the person's own work from
a slip, and is theirs to turn off
(maintainer decision, 2026-12-07).

A web address or a file path in the output is a link: it opens on a plain click, and Shift+click or
a drag selects text
instead. While a program reads the mouse, a plain click is the program's and
`Mod`+click opens the link. Where a path opens, and what a click may never do,
is under [Links in terminal output](workspace.md#terminal-output-and-shell-configuration)
(maintainer decisions, 2026-12-07 and 2026-12-08).

**Splits.** A checkout thread Terminal tab splits: **Split right** (`terminal-split-right`)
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
terminal**.

The terminal's chords on Apple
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
neither a row of splits opens nor the shell reads the key. In a folder window's
Terminal tool the close chord closes the tool's tab and stops its shell, and
the tool does not split; neither does a provider program's tab.

**Show or hide the terminal** from anywhere in the window, a text field, the
code editor and a focused terminal included, where it types nothing.
A focused terminal claims it, so the shell and a program in it receive
nothing: on Windows and Linux that is Control+J, which a shell reads as Enter
but nano (justify), fzf and vim (down a line) and less (forward a line) bind,
and those programs lose it while the chord is the toggle's; rebinding Show or
hide in Settings gives it back. A focused Browser page hands it to the window.

## Code editor and terminal scrollbars

The code editor and the terminal draw their own scrollbars. The editor's ruler still marks errors
and search matches. Under forced colours both take the system's colours, so their thumbs stay
distinguishable. The sources are `apps/web/src/checkout/scrollbarTreatment.ts` and
`styles/code.css`.

## Keybinding conflicts

Settings › Keybindings says an action "Shares … with another action and will not
run" only where that is true. Two actions on one chord conflict when they answer
in the same place: two global actions, two commands of the same page, or two
terminal commands. The action listed first keeps the chord. A page's command
never conflicts with a global or a terminal action. A terminal command never
conflicts with a global action either: in a focused terminal the terminal
command takes its chord, and the global action runs everywhere else, wherever
either is listed (maintainer decision, 2026-12-07). The terminal claims the
press before the window's listeners see it, so the two never both run. A composer's command still
yields to a global action
listed ahead of it. A composer's chords may name Enter with Mod or Alt, because
the composer decides what each send key does; plain Enter stays reserved
everywhere. The open model picker's commands compete only with each other. The thread
jumps `Mod+1` to `Mod+9` do not compete with the New thread Project list or the
open model picker, which take the same press first.

An action may have a second default for Windows and Linux, used there in place
of its Apple default; without one, the Apple default applies everywhere, and a
chord the person saved wins over either. Every action but the two effort steps,
next and previous thread on Windows and Linux, and the numbered thread jumps in
a browser has a default on every platform; those ship unbound, and Settings shows them as "Not
set" until the
person records a chord. The terminal's commands need it: on Windows and Linux `Mod` is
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
to the shell, and both are remappable under Settings › Keybindings.
Chosen because a shell reads a bare Escape and Control letters but nothing
distinctive from a modified Escape, Command chords never reach a shell on
Apple hardware, and no application-menu accelerator claims it; Windows and
KDE take Control+Escape and Control+Shift+Escape for the OS, which is why the
chord can be rebound. The terminal shows the chord under its output while it holds the keyboard,
which never moves the output, and always lists it in the terminal's
accessible description. Tab, Shift+Tab, a bare Escape and function keys still
reach the shell.

## Cycling between terminals

With several terminals open for one thread, `Mod+Shift+ArrowDown`
(`terminal-cycle-next`) and `Mod+Shift+ArrowUp` (`terminal-cycle-previous`),
pressed in a terminal, put the caret in the next or previous one, wrapping at
the ends. In a split Terminal tab they first step through the tab's shells,
left before right and top before bottom, and past either end move on to the
next terminal. Both are remappable under Settings › Keybindings, send nothing
to the shell, and never move focus out of the terminals; with one terminal they
do nothing. The order is the panes as laid out, then the bottom panel's
Terminal, then the dock's Terminal sessions in tab order. Provider program
terminals take part like shells. Choosing a session behind another brings it to
the front of its own region and focuses it once it has attached; if the person
clicks or moves focus elsewhere first, or it has not attached within 15 seconds,
the caret stays where it is. Left out: other threads' terminals, anything a focused pane, narrow
window, covering content
view, or closed dock or panel hides, a Terminal tab behind the one in front,
a pane whose shell is not running, Zen's cards and Project terminals, which belong to no thread view.
Only checkout threads have thread terminals. The commands are keyboard only: the
command palette lists no terminal focus command.

The defaults were chosen because shells read the arrows alone, with Alt or with
Control, and bind none with both Mod and Shift, and no browser, desktop menu or
system chord holds Mod+Shift with Up or Down.

## Quitting

- Explicit Quit — from the app menu, the macOS Dock menu, or the quit
  shortcut — checks unsaved edits in the Files tools of every open app
  window before closing any window or starting shutdown. Cancel in any
  window stops Quit. If a window is already asking about unsaved edits,
  Quit brings it forward and stops there; the person answers it and quits
  again. A file already saved stays saved. System shutdown, updater
  restarts and forced exits do not wait for these decisions. On macOS and
  Linux, SIGTERM, SIGINT and SIGHUP are forced exits: Octant takes them itself
  once it is ready, because Electron turns them into the same quit as the
  Dock's Quit, which on macOS with a window open would wait on this check and
  the session confirmation with nobody to answer. A signal that arrives while a
  quit is already under way leaves it to its own course, so a quit that is
  asking the person, about unsaved edits or running work, still waits for the
  answer. A second signal ends the
  process at once, as Electron's own handling does. A window whose page stops
  responding while it asks about unsaved edits is asked about natively
  instead, as the session confirmation is, because the person's answer has no
  deadline.
- The macOS status menu always offers **Fully quit Octant**. Ordinary Quit and
  Fully quit share one guarded shutdown: refresh current host activity, ask for
  confirmation when provider sessions remain open or the desktop cannot confirm
  what the host is running, then stop only the
  desktop-owned host and its child resources. Cancellation leaves both app and
  host running. The session count can include idle sessions kept for another turn;
  the warning names open sessions without claiming they are executing turns.
  Cancel is the default. The confirmation is an in-app dialog, not a native sheet (maintainer
  request, 2026-12-10). The window asked is the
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
  message in the focused window (maintainer request, 2026-12-10): not modal, no buttons, and gone
  after the same 1.5 seconds; the second enters the guarded shutdown above
  unchanged, including its session confirmation. A guarded quit question stands above the window's
  notices so each choice stays reachable. With no window open, the first
  press quits directly. Choosing Quit any other way (the pointer, VoiceOver or
  another accessibility press, keyboard navigation of the menu) skips the
  second-press guard, not the unsaved-edits check. Octant tells the ⌘Q key press
  apart by the Command key on the event that chose Quit, because Electron reports every choice
  that is not a mouse click as an accelerator. A menu accelerator cannot tell a held
  key from a tap, so a double press stands in for hold-to-quit.
