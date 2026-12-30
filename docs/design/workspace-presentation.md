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

The shell is a CSS grid on two flat grounds: the icon rail and the sidebar on the
sidebar's, then the stage on the page's, which holds the central workspace
(thread, board, reader, Project overview, or Navigator) and the optional right dock.
A horizontal bottom panel is an optional sibling below
the central workspace, on the same stage. The central pane remains the thread, board, Project
overview, or Project-level list. Nothing runs across the top of the window: each
column's header is the stage's top row, 42px high
([Window frame](../../DESIGN.md#window-frame)). An unsplit conversation's header
holds the Project/thread breadcrumb and compact thread strip, so the transcript
does not repeat a second title block. Split panes and utility surfaces retain
their own pane headers and lifecycle controls.

Thread and tile headers, the side panel strip, every tool's own row (the
Browser's address included), the Environment title and the
bottom toolbar share the 42px pane height. Column dividers run from the window's top edge. A
divider between two tools starts below their shared tab strip.
In a split the strip's tabs name both sides, and the side that takes commands has the open tab's fill.
A single tile whose bar would hold only its More menu draws no bar only where the tool
offers the same entries on its own context menu (the Terminal's); there they
stay on that menu and in the command palette. Any other tool keeps its bar for
the menu (a turn's Review keeps its More review actions). A 28px ghost button with a 16px glyph is the default
header control. Browser groups its navigation separately and the side panel
tightens its controls at minimum width. The
pane's environment mark says a thread runs on another computer, never that it runs on
this one (maintainer decision, 2026-12-26), and is drawn whole or not at all: where the header is too
narrow for it, it is hidden rather than cut.

One cluster stands on that row and belongs to the window, not to a pane: at its
left, the window's controls ([Icon rail and window controls](#icon-rail-and-window-controls)).
Nothing stands at the stage's top-right corner, so the last header of the row
runs to the window's edge and a thread's title has all the room up to the
thread's own controls at the end of its header
([Window frame](../../DESIGN.md#window-frame);
[Tool lifecycles](workspace-tool-lifecycles.md)). The Project actions stand in
the active thread's pane header, after its breadcrumb and the thread's own
status, in a place the header owns (a pane at rest in a split has none), and the
Project's own page holds the same place in its toolbar when it is the active
surface. Open in is not in the header: it ends the computer's row in Environment
([Environment tool](#environment-tool)). The actions stand in no split's
file, preview, settings or Project pane header, and in no start screen, draft or
reader page. In a narrow header what says least gives way first. The free run goes;
the Project actions fold one at a time from the last into their More menu, a 28px ghost
icon button with the More glyph, named "More Project actions" with a tooltip, which
always stands so "Run in" and "Worktrees…" stay in reach; only when no action is inline does the Project's name drop to its
mark (the mark stays whole, and the slash after the name goes with it); then the
title truncates, down to a floor of about 22 characters and its ellipsis (less only
where the handle itself is narrower), and last, only where the handle would still cut
it, the state chip's word drops to its glyph, which keeps its colour, its name and a
tooltip: what a thread waits for is said in words for as long as they fit beside a
title that still tells two threads about the same thing apart. A mark or chip the handle would cut (the
Project's mark, or after the title the environment mark, the pull request chip and
the status chip) is not drawn, and keeps its room, so nothing moves. A split's pane can be narrower than any
of this allows for (a fifth of the stage): where the header cannot hold its end controls whole, the two panel
toggles are not drawn (under about 166px of header), then Environment and the Project actions (under about
102px), so a control is whole and inside its pane or absent, never clipped. Coming back is the reverse: the
chip's word returns first, then the rest of the title and the name, and an action
returns only while the name is shown. A Project with no actions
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
thread's stored tabs. Page titles ellipsize at the widths in [Side panel tabs](#side-panel-tabs).
The host announces that page as it
announces an agent's session; an announcement whose every session is already a
page of the dock's Browser opens nothing, where it used to open the thread's
shared Browser page and leave an empty "New tab" beside the page.
The [Browser toolbar](#browser-toolbar) groups navigation, address and trailing actions. The side panel's
tools open from the + at the end of its tab bar ([Side panel tabs](#side-panel-tabs));
Environment's button is the shell's icon button at the end of the thread's own
header, `aria-pressed` while its card is open, with its context menu's Close
and nothing to arrange. At 960px and under the side panel is a sheet docked to
the stage's right edge, over the thread and above its composer, with the same
tab bar and no dragging. Zen remains in
the account menu.

## Content tabs

Workspace content and dock tool tabs stand 32px tall inside a 42px row, with a 5px inset above and below.
Tabs within a panel keep their 28px height, raised selected fill and 16px
close (see DESIGN.md, Panel tabs). A Files tab with unsaved edits shows a dot
and asks Save, Don't save or Cancel before it closes.

A pane's conversation, files, previews and canvases share the available width
up to 216px each, with 8px between tabs. Inactive tabs shrink first, down to
88px. The selected tab keeps at least 152px or the strip width if narrower.
When the minimums no longer fit, the strip scrolls horizontally to reveal the
selected tab on selection or resize. Each label starts 8px after its 16px mark.
A conversation shows its provider when available and enabled, otherwise a
speech bubble. Other marks identify the content, such as a Canvas or file.
When titles coincide, the tooltip, accessible tab name and close action
include the kind. Every Canvas tab reads its own name, beside a thread of the
same name too, and its Canvas mark tells the two apart (a Canvas tab that read
"Artifact" beside one that read its name named Canvases two ways in one strip). A Canvas kept from another thread names
that thread in its tooltip ("Search flow · from the thread Weekly signups"),
since its tab alone no longer says where it came from. The selected tab uses a medium label on a quiet fill
with a hairline edge. A pane tab's own button spans the whole tab with
the × laid over its end, so the shared keyboard focus edge outlines the whole
tab: drawn on the label alone it boxed the title and left the × outside. A tab whose
thread runs shows a spinner in place of its provider mark; one that asks
something of the person shows the ask's glyph there (a question mark for Input,
a shield for Permission) in the warning ink. A tab picked for side by side (Cmd/Ctrl- or
Shift-click) sits a step between the two, with a fainter edge. Dock tool tabs
follow the [side panel recipe](#side-panel-tabs). Close controls retain their
width; inactive controls appear on hover or keyboard focus and stay visible on
touch devices. Thread tabs retain provider marks when enabled. The pane's drag
handle stays quiet: an environment mark (a 20px neutral tile, laptop for this
computer, cloud for another host), the thread title as a navigation name (14px
at the default interface size, medium weight), a chip naming the Project in meta ink, and in Code a second
chip naming the checkout's branch in the mono identifier face — no provider
mark. The two chips shrink before the title does. While the host projects the
thread as executing, a **Working** chip with a small spinner follows the chips.
The host reports that a turn is executing but not when it began, so the chip
names the state and claims no elapsed time. A thread parked on the person says
which in its place, **Input** with a question mark or **Permission** with a
shield, the glyph and the word its sidebar row shows. The chip's word is neutral
and its glyph alone takes the state's colour
([DESIGN.md: Colour roles](../../DESIGN.md#colour-roles-and-surfaces)). See
[Workspace](workspace.md).

A GitLab merge request opens in the right dock's review with comment,
reply, review, close and reopen controls. Merge lists the permitted
methods. Merge stack and enabling Merge when ready follow the same permission
([Workspace](workspace.md#boards-and-integrations)). The dock omits Labels,
Auto-fix, watch, Rebase stack, Guide, Viewed, thread line notes, unlink
and Open thread. A restored tab keeps its namespace. Thread chips and the
`#` reference catalog stay GitHub-only even for linked merge requests.

Main-pane content opens in a closable tab beside its conversation. Files, previews,
canvases and a Code thread's pull requests (one tab per pull request, opened from
the Environment's list) retain navigation references, and selecting one uses the ordinary
host-authorized open command. Image creation is a pane-owned view that retains
its draft while the user switches back to the conversation. The strip occupies
the existing pane title row, the 42px header, rather than adding a second header.

In Document and in a file preview tab the file's name, where it is from and what
can be done with it share one row: the name first, then Open in tab, Refresh,
Show in Finder, Quick Look and Open externally as 28px icon buttons at its end,
each named in its tooltip. A limited preview says so in one quiet line under the
name, and the viewer's own row (how much there is, Edit and Quote, page or zoom
controls) stands under that over a hairline, without naming the file again. Four
worded buttons, a banded notice and a second title took five rows of a side
panel before the file began. During the read, show **Refreshing…** and **Cancel** in the header and withhold
handoffs. The viewer and its fidelity notice stay visible. The document or
grid scrolls within the available pane below its controls. See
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
[Word list markers](workspace.md#panes-and-content-navigation) inside the
reading area and nest items under parents from the same list. Keep the
indentation of a resumed sublist without adding empty parent items. Show
simple tables in reading order, with column headers only where the file
marks them. Wrap cell text and let keyboard users scroll a wide table within
the pane. Keep the paragraph count and the limited-fidelity notice visible
above the reading area.

With a matching editable composer beside Document, show **Quote** and the
selected location in the viewer controls. Mark the selected Word paragraph
in the accent. Click a paragraph or focus the reading area and use Up or
Down to move between nonempty paragraphs. Shift+Tab reaches the quote
button. For other formats use the existing cell, slide or page controls.
Return focus to the composer only after a successful [copy to the draft](workspace.md#panes-and-content-navigation).

In both Document and its full tab, keep the worksheet tabs and read-only
formula bar above the scrolling grid. Show the selected address, value or
formula and any stored result status. Show identical formatted numbers,
percentages, dates and fallback explanations in the grid and selected
cell contents. In unmerged cells, right-align amounts and percentages,
including cached results. Keep text left-aligned even when it looks like
a number. Tell keyboard and screen reader users when a stored result
may be out of date.
Wrap long expressions within a bounded area. Keep lettered columns and
numbered rows visible while scrolling. Frame the active cell in the accent
and keep keyboard focus visible. For a [worksheet range](workspace.md#panes-and-content-navigation),
tint every selected cell and expose the selection to screen readers. Keep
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
table. No column or row moves while a person types or presses twice: the open
field lies over its cell inside the active cell's frame and grows as far as the
pane's edge, over the cells before it where the pane ends beside it, and the bar
is one line high, fades at its right edge where its text goes on, and shows the
longer text over the table while it has the caret. Under forced colours the open
field has an outline for its frame. A changed cell has a 3px edge at its leading
side in the neutral ink, never amber, with a dashed outline under forced
colours, and its accessible name ends in what it was ("B3 Northern, was North").
The end of the bar says the same, cut with an ellipsis at 40% of the bar. By
touch, tap a cell and type in the bar. File previews stay read-only.

In a [local workbook](workspace.md#panes-and-content-navigation), keep frozen
rows below the letters and frozen columns beside the row numbers. Their
intersection stays in place when scrolling in either direction. Set the
frozen edges on whole pixels, each starting where the one before it ends, so
no scrolling text shows in a gap between two frozen columns. Keep one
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
presentation setting. Older settings still decode and paired clients can keep
their existing controls.

Until someone saves a unified local view, read both earlier sets without
writing to either. Keep views with colliding names independent. Use All
Projects if their active selections conflict. Merge environment and status
filters and prefer the Code preference for a conflicting single choice.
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

Saved Project views stand in a row over the list, as **Buttons** (the default;
maintainer decision, 2026-12-26) or as a **Dropdown**; a choice already saved
stays. With **Buttons**, the view the list shows says its name beside its icon and
each other view is its icon alone. With **Dropdown**, the active icon sits beside
a chevron and the open menu lists names. **New view** is in the list's own menu at
the end of the row, with the filters. In both, the view’s full name appears on
hover and keyboard focus and is part of the control’s accessible name. The
selected inline button reports its pressed state.

In both sidebars the Project view editor puts **Icon and color** beside the
name. The button previews the chosen icon in its color. It opens both groups
in one popover above the scrolling fields. Each group names its current
choice and takes one Tab stop. Arrow keys change the selection. Escape
closes the palette and returns focus to the button. The name keeps initial
focus and Tab moves forward to sharing or Projects. When sharing is on,
a short hint under the checkbox names what syncs. It scrolls with the fields
so the Project list has room at larger text sizes.
Long Project names wrap. The fields scroll, keeping validation and both
actions visible. When the footer is narrow for the text size, the primary
button shows **Create**, **Save** or **Delete** and keeps its full accessible
name. Both actions can wrap if needed. While the owning computer confirms a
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
returns to **Project view filters**.

Projects stays a first-class destination beside the shared thread list.
The Projects directory and the selected Project overview
occupy the main workspace in turn, following the
[workspace navigation rule](workspace.md#navigation-and-projects). A card in the
directory counts the threads that need the person and those working before all of
them, by the same facts as the Project's page, wears the one in-page card fill, and
keeps the end of its path, the folders nearest the Project, whole for as long as the
card holds them.
The sidebar slides open and shut like a Mac sidebar: the stage's left edge moves
with it over `--oct-motion-panel` (300ms) on the surface spring
(`--oct-ease-spring-surface`, [Motion](../../DESIGN.md#motion)). Hidden, the page's
ground runs to every edge of the window, under its top row and
the rail ([Window frame](../../DESIGN.md#window-frame)); the sidebar's ground and the
line beside it appear or give way as the slide starts. The window's controls and the part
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
The directory provides search and All, Chat, Work, and Code filters, and draws
each Project as a card, three across the page's 960px column: its
[mark](workspace.md#project-mark) at 32px and its name, then close under it its folder (read
from home, and when the card has no room for all of it cut in the middle, so
the folders nearest the Project show, with the whole path in
a tooltip and for a screen reader), then what goes on in it: how many threads need the person, in the
warning ink, how many work, in the accent, how many it holds, and when one
last moved. Relink required, Unverified or Archived stands before the folder
and a healthy Project says nothing more. A Project with no threads says "No
threads yet". Canvases are not threads and are not counted. A Project is
found by its colour and name and opened for what goes on in it, and a table
said neither at a glance. With no
Projects the page is its empty state alone. A view or a search that matches
no Project keeps the header, the search and the modes where they stand and
says "No Projects match." in the rows' place, with **Clear search** (or
**Clear filters** when a mode narrows it) as a link, the one no-match the
pages share; a folder mark, a sentence and a 32px button over a near-empty
page were a second pattern. Automations ("No automations match.") and Agents
("No agent runs match.") draw the same line, with **Clear search** when only
the search narrows the list. Both judge it by the question the rows on screen
answer: the search waits for a pause in typing and the host takes a moment,
so an emptied search stays a list with no match, its toolbar in place, until
the whole list is back, and never shows the page of someone with no
automations or agents in between. When the only automations left are
completed ones, which the list hides, the line says "Only completed
automations are left." with **Show completed** as its link, since clearing a
search or a filter would bring none of them back. The Project being read is named to assistive
technology rather than filled at rest (a grey first card on arrival read as a
choice already made). Project
detail is thread-first, with memory and settings on tabs of their own; its layout is in
[Workspace](workspace.md#navigation-and-projects). A Work Project other than the default
folder also has a **Status file** row whose switch sits in place of the expand
control: off by default, its copy says what turning it on keeps in the folder. Threads without a listed Project appear once in **No Project**, a collapsible
folder row in the Projects view with the same nested-thread layout as Projects.
It has no horizontal divider or separate section heading and is absent when empty.
It is a navigation group, not a persisted Project. Rows are hairline rails, never cards;
provider marks are fixed-size inline and can be hidden without changing row
height or indentation. What a thread row carries, where each item sits across
its three lines (**Top**, **Middle**, **Bottom**), whether it uses spacers or
display variants (**One line** / **Two lines** for the title; **Compact** /
**With label** for Time and status; **Icon and name**, **Icon only**, or **Name
only** for Computer and Branch; **Icon and number**, **Icon only**, or **With
checks** for Pull request), and whether rows **Fit each thread** or keep **Same
height** is each view's own layout choice (**Activity** and **Projects**,
edited in **Settings › Sidebar › Thread rows**, on the page, or **Customize
thread rows…** in the sidebar view/filter menu, as a dialog over the app;
maintainer decision, 2026-11-29; in Settings the editor was a dialog over the
sheet until 2026-11-30). Both doors open one editor, drawn the same in both,
named **Thread rows** with one sentence under it: the view tabs, the preview
with **Sample** and **Your threads** (the threads the sidebar lists), the
layout line with the presets and **+ Spacer**, the Top, Middle, Bottom and
Hidden lines with the note under them, **Row height**, then **Copy from …**
and **Reset** at its foot; only the frame differs, the dialog's title and
**Done** against the page's section heading (maintainer decision, 2026-12-20:
drawn as two editors, a fold and a second caption on the page, the preview
beside it, the two read as two different settings). The two tabs take the
names **Show threads as** gives the sidebar's views, **Activity** and
**Projects**, and Groups draws Activity's rows; the button at the foot reads
**Copy from Activity** on the Projects tab and **Copy from Projects** on the
Activity tab, and Settings search finds the tabs as "Activity rows" and
"Projects rows". What is stored
keeps the words it was saved under: the list's layout has the key `activity`,
and the two tabs' setting ids are `sidebar-activity-rows` and
`sidebar-projects-rows`. A layout no preset
matches presses none, and nothing calls it Custom. The preview hands each row
what the sidebar does: in Activity every row names its Project, and in either view
a row names its computer only when that is another computer, whatever the row
height. Two of the five samples run on another computer, so the Default
preview shows where the Computer field stands. A chip's moves stand on a small bar over its end while it
is pointed at or holds focus, so a hover moves no other chip. The customizer
offers one-click presets (**Compact**, **Default**, **Detailed**), copying a
layout from the other view (stripping the Activity-only Project fields when copying
into Projects), editable display pickers on hidden chips (the choice is stored with the layout
and holds through a preset; only **Reset** clears it, 2026-12-28), half-chip drag
insertion with a draggable **+ Spacer**, keyboard left/right/up/down reordering,
and a live preview that switches between curated samples and the current
sidebar's real threads. An older build cannot read a hidden chip's display, so
the store version advances with it, and a window on
[an older host](host-protocol.md#request-and-response-decoding) saves the row
without it (2026-12-28). Available tokens cover Thread title (required on one
line), Time and status, Project icon and Project name (Activity only),
Environment, Branch, Pull request (with stack count), Linked issues, Running
terminals, Working agents, Provider, and Live step. A hidden item is omitted
rather than left as a gap, and hiding Time and status hides the age while
keeping a snooze's remaining time pinned at the end of the top line, or **∞**
for a snooze with no end. This label can grow beyond the usual action slot so a
word such as **Checks** stays whole. A thread's state word still ends that line.
A small clock distinguishes the wake label from elapsed time. The hover card, tooltip and accessible
name give the local wake date and time or say the snooze is indefinite,
including when a state such as **Working** is present. In the hover card,
lead with a clock and the wake time directly below the title. Put **Last active**
and the age of the conversation activity recorded at snooze time beneath it
in quieter ink. Omit that line when the time is unknown. Keep state badges
separate. Keep the hover card closed while the row's context menu is open
so it cannot cover the submenu arrows; the row keeps the pointer's wash
meanwhile, so a long list shows which thread the menu acts on. Closing the menu
hands focus back to the row without opening the card. One row's card shows at a
time: with focus on one row and the pointer on another, the one reached last
wins. Keep it closed too while a notice shows, which
stands over everything at the window's top and would cover the card. The card
names the thread's model as the composer does ("Atlas Large"), after its
provider's glyph, never the provider's name and the rest of the model's
("Atlas · Large"); a provider with no drawn logo takes the outline chip mark,
the line style of the card's other facts, since its letters in a 16px disc
read as a 7px "A". Under its row, in a narrow window, the card puts its age on
a line of its own under the title, which beside the age had 141px and wrapped
to four lines. On hover or keyboard focus, the first action on a Snoozed row
is **Wake** with the same ringing bell used in the menus. Keep **Settle**
beside it and leave Pin or Unpin in the menus.
When desktop actions appear, the trailing wake label yields
its space, and so does the provider's mark where the row has one. Never reflow
the title on hover. On touch and at widths up to 560px, keep the overflow button
in its own 32px slot with 4px on each side. What ends the row stays visible
beside it.

**Projects filter.** **Projects** in the Project view filters chooses Active,
Archived or All Projects. Lifecycle belongs to a Project, so the Archived
choice lists only archived Projects and their threads, never the threads in no
Project. While it is on, the list's heading reads **Archived Projects** with
a close button beside it, **Show active Projects**, one click back to the
active list, because the filter's dot alone did not say which list a person
was reading. With no
archived Project the list's place holds the shared empty line, "No archived
Projects", with **Open Archive**, which opens Account › Archive where archived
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

**The default row** in the list gives every thread three lines: where it belongs
and how it stands, what it is, then where it runs and what it carries (maintainer
decision, 2026-12-27). That holds in Working too, so rows keep one height and a list is
read down its middle lines; a thread at rest takes one (below). A saved copy of an earlier
built-in row, the default or Detailed, is not an arrangement of the person's own,
so it draws the new row, with the provider's mark as they left it. A row draws the
lines its layout lists; Fit each thread leaves a line out when it is empty for that
thread, and does not open one for the provider's mark alone, which ends the title's
line instead.

1. The 16px Project mark and name open the row, **No Project** for a thread in none,
   however many Projects the list holds. The list draws no heading over a Project's
   rows, with its status headings on or off. The state closes the line, its mark, its
   word and its time together ("Needs you 2m", "Working 9m", "Finished 18h"). A thread
   with no state closes it with its age alone.
2. The title has the second line to itself. A selected row
   keeps the same title lines as the others, so selecting a row never changes its
   height or moves the rows under it. An explicit title choice always wins. An
   idle thread's title is regular weight; one that waits for the person or has an
   unread result takes the medium weight, so the threads with something to say
   stand out before their colour is read.
3. The computer opens the third line, this one included, by the name the window
   gives it: a server Project's alias, the remote computer's name or this
   computer's. The working agent count, the pull request, the issue, the size of the
   pull request's stack and the provider's mark close the line, in that order. A thread that worked
   through several pull requests shows how many more there are beside the newest one's
   mark ("+15"), whose number is in the tooltip and the hover card.
   A busy line shows whole things (2026-12-28; it once read "This …", "PLAT…"). A
   computer's name that does not fit whole, or by its first twelve characters when it
   is longer, leaves the line, and its mark stands alone with the name in its tooltip.
   Next go the stack's size and the issue's "+N", so the pull request's count and the
   issue's key can be read. A branch explicitly enabled in older
   preferences stays beside the computer. A line a person arranged themselves
   keeps their order, except that a spacer with nothing left before it moves to
   the marks that end the line (the age, the provider); a line they start with a
   spacer keeps it.

At the default interface size and density, titles in
the list use the row label size on one line. The lines over and under it use
13px regular type on 18px lines in the muted ink, with an extra step of contrast on the selected surface. The row grows with its lines, 2px gaps
and 8px top and bottom insets (4px in Compact, 12px in Spacious). Scale the lines with the
interface type, round each to a whole pixel and measure the resulting row
for scrolling.

**A thread at rest takes one line** (maintainer request, 2026-12-28). A row under
Snoozed, Settled or Archived at the foot is looked up, not worked through, so in every
arrangement, and however the rows above it are laid out, it is its Project's mark, its
title, one short mark of its linked work, its state's mark and its time.

- It carries the Project's mark in the Project tree too, since it stands outside its
  Project there. The name is in the tooltip.
- The linked work is the newest pull request, or without one the issue: the glyph in its
  colour and how many more there are ("+2"), with no number or key. In the narrowest
  sidebar it leaves the line before the title gives way.
- A snoozed thread's time is a small clock and how long until it wakes ("23h"),
  **Checks** while it waits for them, or **∞** for a snooze with no end. A settled or
  archived thread's is how long ago it last moved.
- The computer, the provider and the rest are on the hover card. The row's one name still
  says the Project, the linked work, the state and the wake time in full.
- A fact the person hid from the view's rows is not drawn here either. The customizer
  changes nothing else about these rows, says so under its fields, and leaves threads at
  rest out of **Your threads**.

In the Project tree the row omits the Project's name, which its heading says, and
names only remote computers. The pull request stands before the issue there too. A
thread with nothing to say of where it lives or what it carries is one line: the
title, then its state's mark and its time, or the time after the provider's mark where the
layout has it. The
state's word stays in the tooltip and the accessible name there, so the title keeps the
width. A thread that starts or stops being in a state never changes its row's height.
The row's hover actions are Snooze, which opens the snooze times, and Settle; a
snoozed row offers Wake and a settled one Un-settle. Pin and the rest are in the row's
menu. They stand over the end of the first line and what they cover fades, so nothing
moves. Where that line is a quiet one, as in the list, Settle carries its word.
Show a single-line title in full whenever it fits. Otherwise cut it at its
end, at the end of its room, so the row
reads as its title starts ("Keep the sidebar scr…"): cut after a whole word,
a title left up to a word's width blank before its age ("Keep the…" stood
59px short of "1d" in the narrowest sidebar). A title keeps its ending instead, with the missing middle marked
by an ellipsis, only when it has a look-alike: another thread in the same
list, with a different title, starts with the same two words. The list is one
Project's threads in the tree, under whichever checkout or coordinator they
sit; Pinned, every folder and Not in a folder together in the folder
arrangement; and every group together where the threads are shown as
**List**. A pair in two states, two
checkouts or two folders then still reads apart, and a row's cut does not
change when its thread changes state, is pinned or is moved to a folder.
Look-alikes retain their different endings: the
last word, or the last two while they hold at most 12 characters, or a
bracketed ending whole up to 24 ("(document size)"; cut to its last word,
"Cart prototype (document size)" read "Cart… size)" and lost the word that
told it from "Cart prototype (phone size)"). A title with no look-alike is
told apart by its start, and cut in its middle it lost the words that say
what it is about ("Keep the… modes."). A title shorter than 20
characters is cut at its end even beside a look-alike, because it has no
middle to give up and its start says more than its last word. A title that
was stored cut short (it ends in an ellipsis) is cut at its end too, so the
row never shows two ellipses. When the ending is
too wide, show its last full line without cutting a letter. The accessible name keeps
the entire title. The list has one saved layout, with its status headings on
or off. Custom arrangements
keep their fields and lines.
Changing the Project tree's layout or hiding provider icons leaves the list's
default row intact.

**Compact** and **Detailed** stay presets of their own, and the live step
is a field the person adds (Detailed carries it). A store saved before slot
layouts shipped projects its earlier `sidebarRowProperties` and provider-icon
choices into the slot layout: a property it turned off stays off, and one it
never turned off takes the default.

The age reads now, 12m, 5h, 3d, 2w, 52w, 2y, flooring each unit and never
longer than three characters; it updates once a minute from one shared clock
and carries the full date and time as its tooltip and accessible label. It
counts from when the thread last moved for real, a message, a turn, a wake or
a move, and never from a pin, a rename, a snooze or the Undo of a Settle
([Workspace](workspace.md#thread-visibility-and-completion)). It is
13px meta ink at the default interface size and closes the first line in the list. In
the Project tree it closes the second line, or the title's where a row has only that,
and takes at least three characters' room, so the provider's
marks before it stand in one column. A thread with no provider, or one with no drawn
logo, draws no mark there and keeps no place for it, since the time ends at the same
edge either way. The time and the provider's mark never move when the pointer
arrives. The
Project tree and the list draw the same row, up to three groups of fields (see [the
sidebar in DESIGN.md](../../DESIGN.md#lists-and-rows)). The title is the strongest
text in the row. Each row says its state once, with a mark and one word (maintainer
decision, 2026-12-27): **Needs you** for a thread that wants something of the person,
with the shield for a permission and the question mark for a question, **Finished** for
a turn that ended and is unread, **Working** with its spinner, else Limited, Failed,
Waiting or Snooze ended. The words are the ones every page uses. Needs you,
Limited, Failed and Working are drawn in their state's colour, Working at the line's
own weight so it does not speak up like an ask; the other words keep the line's
ink beside a mark in its tone. Under the **Needs you** heading, which says the state,
the row says the kind instead, Permission or Input. The tooltip and the accessible name
carry the whole of it (**Needs you: input**, **Needs you: permission**,
**Finished**, **Working 9m**), and the hover card and the request's own card name the
kind of request. A long title that has a look-alike keeps its ending whole, never
wrapped to its last word beside blank room, so two titles that differ only at
the end stay apart. Its start gives up letters at its own end, under its own
ellipsis, down to its first three letters ("Cart prot… (phone size)", "Car…
(phone size)"): kept to a whole first word, both look-alikes gave way in the
narrowest sidebar and read the same. When not even three letters fit beside
the ending, the ending gives way and the title is cut at its end like any other
("Cart prototype (do…"): an ending alone ("…(phone size)", "… modes.") named
no thread. The fit is made again
whenever the title's room changes. The quiet heading over the threads says what stands
under it with the name the filter menu's **Show threads as** gives the view:
**Activity**, **Projects** or **Groups**. No caption stands over a list in which no row has a
state: its rows show their age and nothing more (maintainer decision,
2026-12-20).
An older host that omits the kind only reports approvals. Needs you groups
these rows. Waiting describes a dependency. Finished describes
an unread reply. Reading a reply and settling a thread are
independent, so the [Board](#board) can still list a thread under Finished once
its row here says nothing. Every row with a time shows it, with a state or without. The row draws no second mark for the state
(maintainer decision, 2026-12-07: a word on one line and a mark on another read
as two states). The tooltip carries the longer words ("Working 9m", "Limited
2h"), and the row's accessible name says the state with its age in words
("Working, 9 minutes", "Needs you: permission, 5 minutes", "Limited,
resets in 2 hours", "Finished"). When shown, a branch uses
the mono face. Who started the thread and a worker's coordinator are said on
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
Project, because the Project is its heading. The row is one
button whose accessible name reads title, Project, branch, the counted marks,
then state or time. A state is never colour alone.

The counted marks let a person scan the list for how much each thread carries
(maintainer decision, 2026-11-26). Each is a 16px glyph and a number, and each
has its own tooltip and name. Every glyph on the quiet line (these, the branch
or worktree, the computer, who started the thread and its coordinator) draws
at 16px, so one line never mixes two sizes; the provider's mark keeps its own 12px.

- **Pull requests:** the first pull request in the order below, by its state
  glyph and number, in that state's colour, with the rest counted after it
  (#327 +15). Its name says "pull request #327 open and 15 more pull requests".
- **Stack:** when one of those pull requests stands in a stack, a layers glyph
  and the stack's size (its tooltip says "Layer 2 of 4 of a stack, on #326").
  Leave a wider gap before the stack than between the pull request and its
  count of other pull requests.
- **Issues:** one ticket chip, read as the pull request's is: the key of the
  issue the thread belongs to (its Linear key, or #3 for GitHub), then how many
  other issues its tool calls wrote to as "+N" (OCT-7 +2; maintainer decision,
  2026-12-07: two tickets side by side read as two marks of one kind). Its name
  says both ("issue OCT-7 and 2 issues"), and so does its tooltip. With no key
  the chip is the ticket and the count. A thread belongs to an issue when it is
  linked to exactly one, or, linked to none, when its tool calls wrote to
  exactly one.

The row and its details card use the reported state for both the glyph and
the number or key of a pull request or issue. An unknown state stays neutral.
Checks keep their own colour. Drawing either surface uses the navigation
entry alone and asks no forge or tracker for more. The row's **Pull request** property shows or
hides all three, and the details card below keeps the full lists. In a narrow
sidebar the stack's size leaves the line first and the issue's "+N" next. A key
that is still too long gives up the start of its team prefix, never its number
("…FORM-12345"), a branch or Project name of a few letters stands whole or
leaves the line ("main" once read "m…"), and the whole prefix where a whole ellipsis no longer fits before
it ("12345", 2026-12-28); its tooltip and name keep the whole key.
In Activity a row narrow for its type (under 14 of its own letter sizes, as at interface size 18 in a
280px sidebar) keeps the start of the Project's name ("Board …") where the whole of it does not
fit, and under 10 (size 24 and up) the state is its mark without the word and the computer's name is cut
as well, so a row never says its Project by the badge alone.

Pointing at a row, or focusing it, opens its details card after a short delay,
beside the sidebar. A row that arrives under a pointer at rest (a pin or a
settle reorders the list, the list scrolls) is not pointed at: no card opens
until the pointer moves again, while a row reached with the keys still opens
its own. A card that opened by itself after a pin covered the list the person
was still reading. At 960px and below, where the side panel is a sheet, it
opens under its row instead (over it when the row is near the list's foot), as
wide as the row: beside the sidebar it lay over the thread's text. A card
open while the window crosses 960px closes until its row is approached again,
and no card is drawn narrower than 192px: one left open from 1440 to 900 took
the width of the sidebar's edge and drew its title a letter a line. Under its
row the card lets the pointer through to the rows it lies over, so a pointer
moving down the list reaches the next row and the card goes with it; only what
the card offers to press (its pull requests, its issues, an answer) takes the
pointer, each list as one block. A pointer that landed on the card kept it
open over rows that could then not be reached. It wraps the full title and shows the age, the states in
words, then, while the
thread works or waits on the person, its live state with the running step or
what it waits on ("Working 14m · Running tests"), the Project under its own
mark, the branch, the provider under its own glyph with the model ("Claude ·
Opus 5.5", the model read from its id), and fork lineage, one fact per line. A
forked Chat row lies as every other row does, its age and its title on the same
edges: its fork mark, which opens who it was forked from and what was forked
from it, leads the row's actions and comes with them on hover, focus or an open
menu, and what it stands over fades rather than moves. By touch and at 560px and
under, where the row keeps its overflow button in view, the mark stands before
that button. A
mentioned thread's chip opens the same card
([Mentioning a thread in a prompt](thread-view.md#mentioning-a-thread-in-a-prompt)). Below a rule come the pull requests the
thread worked on, up to 50, in flight first (open and draft), then merged, then
closed, each group newest first, with any past 50 counted as "+N more". Each is
one line with the state glyph, a checks dot while it can still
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
result reports none. In the Project tree a Project's row opens with its fold's
chevron, then its mark and its name in the strong ink at the strong weight, since
the name heads the rows under it (maintainer decision, 2026-12-26). A thread's
words start under the Project's mark, 28px in, and that one step says whose
thread it is; no rule is drawn beside it. Only the words step in: every row's fill sits the same
distance from both edges of the sidebar. An owner row follows the same rule. Its fold control
stands in the chevron's column, over the row's own inset, and is not painted when there is
nothing to fold. Its worker counts follow its title, so its age and menu stay in the column
every other row's stand in, and its listed workers take one more step of indent on their
content. Projects stand 8px apart. In Code, a Project whose threads run
in two or more checkouts nests them under one heading per checkout, primary
checkouts first: a branch glyph, the branch in a small mono chip, and a quiet
"Primary checkout" or "Worktree" label. The heading is inert text, not a
button, so keyboard focus skips it; its threads take one more step of indent on
their content, never on their fill, and drop the branch fact the heading already
states. A Project with a single checkout shows no heading. The list
draws no checkout headings. A hovered row takes the soft ink wash and the row
the workspace is showing takes a stronger neutral ink wash (never the
theme-tinted selection or control fill, which drew a coloured slab on tinted
presets), the same two states the thread tab strip draws, so pointing never looks like
being there. Provider identity remains at the leading edge. A Project row leads with the Project's
[mark](workspace.md#project-mark), so a Project looks the same in the sidebar, on
the rail, on the Projects page and on its own page. The same mark
heads the Project overview, where it is the colour picker; the row's actions menu
offers Colour with an Automatic choice, and an archived Project cannot change it.
The colour is identity, never status: it never stands in for a warning, a
selection, or an activity mark. One fixed trailing
status position shows a working spinner, an attention symbol, a clock when a
snooze ends, or a Ready check mark, in that priority order. Its accessible
label and hover details retain overlapping states; a row never renders a
second activity mark or a separate "Woke" label. A folded list keeps the
first eight rows and the active thread visible. **Show more (n)** counts
only hidden rows and becomes **Show less** when expanded, its words starting
where the thread titles above it start. Omit both
controls if folding would hide nothing.
Under checkout headings each checkout folds its own list, so a worktree's
threads are never hidden behind the primary checkout's Show more. Project View and
Project Overview are real features, not
decorative shortcuts.

**The Groups view.** [Thread groups](workspace.md#thread-groups) are drawn with
the sidebar's own parts: **Pinned** on top and **Ungrouped** last are headings, a
group's own row is a Project's row (chevron, mark, name in the strong ink, count at
the end), its threads are the list's rows with their Project's name, and Working,
Snoozed and Settled keep their places and their rows at the foot (maintainer decision,
2026-12-27).
The head reads **Groups** and carries Collapse all, the filter, **Ask an agent to
organize** (while agents may suggest groups and there is one) and **New group**. A
group's mark is an icon, an emoji or up to three letters on a 20px tile in one of
the palette's tokens. Folded, a group shows a mark for each state its threads are
in, the working ones on the shelf among them, and keeps the open thread's row.
Eight rows, then **Show more (n)**.

A thread is dragged by the sidebar's row drag. The group, or the thread, it would
land on lights up and the dragged label says what letting go does ("Move to Release
2.4", "New group", "Remove from group"). While a drag is under way and every thread
is in a group, an **Ungrouped** slot appears to take one out. A new group's name is
a field in its row's place, with the name selected; Enter keeps it and Escape keeps
"New group". A group's header drags on its own to change the order. With no groups
yet the view says "Drag a thread onto another to group them" and offers **New
group**, and **Ask an agent to organize** while agents may suggest groups.

A group's menu, the same by its button and by right click, holds Rename, Customize…,
Pin group; Collect new threads… (a rule, with what it matches shown before saving)
and Add related threads… (which asks first); Move up and Move down; Delete group.
Left and Right fold a group, Up and Down go through groups and threads, Shift+F10 or
the menu key opens the menu, F2 renames, Alt+Up and Alt+Down reorder and Delete
deletes the group and keeps its threads. An agent's proposal is one card over the
list in every view, with **Approve**, **Edit groups** (untick or move threads, rename
groups) and **Dismiss**, and one **Undo** after approval. The phone draws the same
marks in its own Groups view.

The sidebar starts under the window row, which holds the window's own controls
and none of the list's. The header is one row: **Search threads** as a glyph and its word, then
**New thread** as an icon button. When there is no
rail it also offers Home. The icon shows its label and shortcut on hover or focus.
Clicking Search threads or pressing `thread-search` opens the
field in that same place. Leaving an empty field or pressing Escape in it
puts the word back. The scope row holds
the list's own controls (the Project scope and the view-and-filter control),
and takes no room while the list hands it nothing. It names the threads, so it
stands over them: in the head beside a rail, and under the destination rows
when the rail folds into the sidebar, 12px below them across a hairline (at
the rows' own 32px rhythm the places and the threads read as one list). The list ends with
its own rows: no strip stands under it. The strip that stood there until
2026-12-07 held the app's name, Keyboard shortcuts and Open settings; the app's
name is in Settings, Keyboard shortcuts is a
Settings page, and Settings leads the account menu.

Inbox has a row under the head, or a face on the rail when it stands beside
the list. The Board and To-dos start under More.
[Decisions](decision-inbox.md) is no place of its own: the open thread's header
counts them. Inbox gathers all open decisions and threads
that need the person across Projects and modes. It counts each waiting thread
once per computer, including due suggestions, follow-ups, approvals,
questions and subagent requests, plus workflow questions and unseen GitHub and
Linear rows. Finished threads do not count here or on the dock badge: they ask
nothing, and the Inbox lists them under a count of their own
([Inbox](workspace.md#inbox-page)). Home and New thread use the same total, and
say it is in Inbox when it includes work outside threads. The dock badge counts
the asking threads alone. The window reads the assigned
work once when it starts, so the count is right before the Inbox is opened, and
seeing a row there lowers it at once; the rail's Inbox icon carries the same
count. Until 2026-11-29 the count held threads only and read "Inbox, 0" over a
page of unseen GitHub rows (maintainer request). A count in the
list is neutral: the sidebar ink on a quiet fill, never a destination's hue,
because a coloured count read as an alarm the state words already carry
(maintainer decision, 2026-12-07). On the rail, where no word stands beside it,
it is a pill in the accent ([Icon rail](#icon-rail-and-window-controls)). Four tiles counting the
Inbox, Running, To review and Done today stood over the list until that day;
their stored switch is kept so stored settings events decode as before, and is not
read. The phone drawer paints the opaque sidebar surface in every material,
since it overlays the page and a transparent drawer let the page's text show
through it.

**The list's order.** The list, the default arrangement, is one run of rows in the
order a person would act on them (maintainer decision, 2026-12-26): under a
**Pinned** heading the pins and coordinators, then, 16px further down and with no
heading, what waits on the person first and every other thread newest first. With
nothing pinned it is one run with no heading at all. **Working** (with the threads
that wait on a pull request), **Snoozed** and **Settled** are docked at the foot of
the sidebar, in every arrangement, so what runs keeps one place while the list
scrolls. The foot has no line over it. An open group shows its rows there, one line each
under Snoozed and Settled, and the three together take half the sidebar's height at most
and scroll inside it. With
nothing at the foot the list scrolls to the window's bottom edge.

**Settings › Sidebar › Headings in the thread list** groups the run under state
headings instead: **Needs you**, **Finished** and **Earlier**. A
saved choice wins over the default. Each group lists its newest threads first, where a pin, a rename,
a snooze and the Undo of a Settle are not activity
([Workspace](workspace.md#thread-visibility-and-completion)). No heading
stands over an empty group, and while no thread is in Needs you or
Finished the rest stands with no Earlier over it, since that would caption
every row there is. A thread that waits on a pull request is in Earlier with
its own word on the row; a result or a request moves it up.

Needs you and Finished lead with an 8px dot in the state's ink. The
heading's words stay in the quiet label ink, so the dot carries the state and
the row under it stays louder than its caption. A row under **Finished**
leaves that word and its mark to the heading and keeps its age; its accessible
name still says Finished.

**Every group folds** (maintainer decision, 2026-12-23), in every arrangement
and by one control: the group's whole heading, with its label at the start and
its count and one chevron at the end, the chevron pointing right when folded
and down when open and always drawn. It folds the state headings, Snoozed and
Settled, the archived Projects, each Project and No Project in the Project
tree, the Projects on a server, another computer's threads and Saved drafts.
Pinned, each group and Ungrouped fold with it in the Groups view. Checkout
headings and coordinators keep the folds they have.

- Folded, a group keeps its count and Needs you its tone, and the one thread
  the window has open stays drawn under the heading. A folded Project also
  shows one mark for each state its threads are in, the person's first, and so
  do folded Pinned and Earlier, whose threads can be in any state, so nothing
  that needs them disappears.
- A search or a filter shows every match whatever is folded. A fold made while
  a filter is on lasts as long as the filter, and neither changes what is kept.
- A thread that moves into a folded group does not unfold it. Snoozed, Settled
  and the archived Projects start folded; every other group starts open.
- **Collapse all** and **Expand all** are one button among the list's controls,
  in the list and in the tree; its label says which it does, and it reaches
  every group the arrangement shows.
- Folds are kept on this device, across reload and restart, for each mode and
  arrangement, under the group's or the Project's id. At most 300 are kept,
  and a value that cannot be read is no choice. They are presentation, so they
  are not part of the host's settings.
- Enter and Space toggle a heading, Left folds it and Right unfolds it. Up and
  Down move between rows and headings, and Home and End reach the first and
  last. Folding a group from inside it moves the focus to its heading.
- A row dragged onto a folded heading is taken as by the open group. Pinned
  and Settled stand in as slots while a row is dragged and neither is listed.
  A row dragged onto Pinned is pinned, and one dragged out of it is unpinned.

**One selected look.** A selected thread row, a selected destination row, the
active Project's row, an open row in the foot and the current destination's
rail face take one look: the neutral selected wash, a hairline edge and the strong
ink, rows at the small corner and faces on their own shape, under Increased
contrast too (maintainer decision, 2026-12-07).

The primary sidebar destinations are Inbox, Issues, Pull requests, Linear and
Projects, each where it is available, whichever kind of thread is in front. The destinations
that start under More or that a person placed there
only wait in a More row that closes the destination list (the rail's More
button when the rail stands beside the sidebar) — an ellipsis opening a popup
beside the rail with those destinations and Customize sidebar; the
setting that turns the More row off returns them to the account menu. The
account menu leads with Settings (its key, ⌘, in the Mac app, stands at the
row's end; a browser has no such key and names none), Usage (with what is left
where it runs out first, "Codex 30% left"), Providers and,
while no More menu stands to offer it, Customize sidebar (one place for one
action), then the destinations that wait in it, then Navigator where the rail
does not hold it, Archive, Zen desk and **Take the tour**. The person's name
heads it and separators part it; no group in it has a heading of its own, and it
is as short as what it holds. It opens beside the
rail from the account face,
or, where no rail shows, above the sidebar's profile row, aligned to the
row’s leading edge.

**Thread search in the sidebar.** Search threads is a word in the header that
becomes the field in place, so nothing under it moves, on click, on `thread-search` (Mod+Shift+K by default), or while it
holds text. Leaving an empty field collapses it. Escape on the empty field returns focus
to the trigger. The Project scope and view control keep their own row. While the sidebar is hidden, in
Zen, or behind the Usage page, which stands in for the shell, the key
opens the full search instead. The open, empty field names that key at its
end where there is room. Off
the Mac the key reads Ctrl+Shift+K, too wide beside "Search threads" at the
sidebar's default width, so the placeholder there is "Search"; the field's
name stays Search threads (maintainer decision, 2026-12-04). Once
it holds text, a 24px Clear button stands there instead, and the results take
the place of the list. What was found in a thread takes up to two lines under its
title. The list stays drawn underneath,
hidden, so each Project's fold and the list's scroll are where the person left
them when the field is cleared.

Search covers every enabled kind in the Projects the view shows.
Under All Projects it
searches every Project and the threads filed in none. Titles and Project names
among the listed threads match immediately when no earlier matches are
on screen. After a 150ms pause, and from two
characters, the host's search across modes (`GET /api/search`) adds the
threads that matched inside, narrowed to the view's Projects with the
repeatable `project` key before the host's cap
([Host reads and commands](host-reads-and-commands.md#search-across-modes)).
Typing on abandons the request in flight. Each thread is one row, and the
whole row is one target. The row is the list's own: the title on its line, and under it
the state's mark and word, the Project's mark and name, and the time at the end. The
longer words stay in the state's
tooltip and the result's accessible name, as they do on that row. The title is one line
in the List row's title size and weight, cut at its end as the list's
rows cut it (wrapped to two, a result stood three lines among results of two;
a smaller title made the same thread read two ways in the list and in its
results). Mark the matching words in the
Project's name only on a row that matched nothing else (the window finds them
there, since a thread found by its Project alone otherwise showed no mark and
did not say why it was listed; marked on every row of a query that named the
Project, six marks pointed at nothing), in the title and in up to two
excerpts, each with its source named (`Tool output`, `Canvas`, `Imported`),
and "+N more matches" for the rest of the host's answer. A row with no
excerpt keeps one excerpt line's room, so the results stand at one height
(rows of 80px and 61px in one list read as two kinds). A line above the rows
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
While results show, the list's header (the view's name, its filters and
its add button) is hidden with the list: search reads every thread whatever
the view, so the view's name over the results said something they did not do.

The open thread keeps the open row's fill and the row the keyboard is on gets
an inset edge, so the two never read as one; the keyboard row is held by its
thread, so a late answer that reorders the rows does not move it. Arrows, Home
and End move without opening. On a move or refresh, scroll only as far as
needed to expose the keyboard row. Enter opens the keyboard row, or the first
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
matches in the sidebar's search, and from the command palette. It searches the enabled lists together. A person can
find titles, messages, tool output, attachment names and Canvas text in the
ordinary and archived threads this host makes available. Every word must
appear and a quoted phrase must appear as written. Listed titles match at
once. Host hits follow, marked `Tool output` when a tool's text matched and
`Canvas` when a Canvas the thread made matched. A published visual hit
with a turn scrolls to the visual and outlines it. Other Canvas hits open
the Canvas itself in its thread's mode and Project. A
message or tool hit names the turn that holds it and opens the thread
scrolled to that turn in every mode: Chat reads the page that ends with the
turn, and Work and Code read earlier pages, one at a time, until it arrives.
The jump happens once; a turn the thread no longer holds (an edit or rewind
removed it) leaves the thread at its newest turns
([Host reads and commands](host-reads-and-commands.md)). The list's two
views, **Activity** (the default), **Projects** and **Groups**, are the first group
of the list's filter menu on the row the Project view
picker uses ("Show threads as", a radio group; the button's count is for filters
only), not a switch of buttons and not an icon in the header. Choosing Groups
turns [thread groups](workspace.md#thread-groups) on. The menu says **Activity**
and not "By status" (maintainer decision, 2026-12-27; it said List before): with
its headings turned off the list is not grouped by status, so that name would
promise what the rows do not show. Under it stand
**Show archived threads** ([Archived threads in the sidebar](workspace.md#archived-threads-in-the-sidebar))
and **Only coordinators**, then **Status**, **Computer** (only with more than one),
**Last active** and **Sort by**, each saying at its end what it is set to ("Any",
"All", "Recency") so the menu is read without opening one (maintainer decision,
2026-12-27: a filter of Projects by Active, Archived or All stood first, which is
not what a person looking for old threads wants). **Group by** and, under
**View options**, **Show empty Projects** are about Projects and stand only over
the Projects view; View options also holds Show views as and Customize thread
rows…, and **New view** ends the menu. A saved view that lists archived Projects
from before still does, counts as a filter, and Reset filters or the heading's
own button ends it. The menu is a menu of choices, so its rows carry checks and
no icons ([Menus](../../DESIGN.md#menus)). A list with no
Project views to filter keeps the choice behind one glyph on that row
(maintainer request, 2026-11-16). The phone offers the
same three, as **List**, **Projects** and **Groups**, since its Activity is a page
of its own ([Mobile maturity](mobile-maturity.md#exists-today)). That row stands in the same place in
every arrangement, with the list's quiet heading under it, so choosing
an arrangement moves nothing but the list. The list's headings carry
their count in meta ink at the end of the heading, before the chevron. A row whose pull request's checks pass adds a 12px check in the
success ink after the PR number.

A sidebar row picked with Cmd/Ctrl- or Shift-click
([selecting several threads](workspace.md)) takes the selected tab's wash: the
hover step with a faint inset edge, a step between a plain row and the open one.
The row's state word, mark and age stay as they are, and the selection is
announced as selected, not drawn in colour alone.

## Icon rail and window controls

**Window controls.** Hide sidebar (Show sidebar while it is hidden), Back
and Forward are one
group named "Window controls" at the window's top-left corner. The
window places them, not the sidebar, the rail or the stage, so they stand at one
place whatever those are doing and under every Icon rail choice: after the window
buttons on a Mac window, and at the window's inset where there are none (macOS full
screen, Windows, Linux, a browser). While the sidebar is hidden, Search
and New thread follow Forward, in the order the
sidebar's own header has them. With the rail away too, an 8px amber dot on Show
sidebar says that something waits on the person, and its tooltip says so in words,
since no other mark in the window can (maintainer decision, 2026-12-26). Search opens the thread search overlay. While Zen needs recovery, **Recover Zen** is the group's last
item in both sidebar states, announced as "Zen needs recovery.", and nothing
else in the window repeats it. The group comes before the
rail and the list in the document, so Tab moves through the window in reading
order. Positions, sizes and the reason they are one group are in
[DESIGN.md: Window frame](../../DESIGN.md#window-frame).

**Where the page gives them room.** With the sidebar open they stand on the
sidebar's ground, over the rail and the list. Hidden, they stand on the page's, on
the line of its headers, and only the leading pane's header keeps its title and tabs
clear of them (maintainer requests, 2026-12-10 and 2026-12-11).

**Icon rail foot.** The rail's destinations scroll, with the same short fade at
their edges and no scrollbar, above a foot that stays on screen: Navigator over
a divider, then plan usage, then the account face, and nothing more (no Settings
gear or Help of its own; Settings leads the account menu). One column that scrolled as a whole put Settings out of reach in a short
window and cut the last destination through its icon at the window's edge.

**Icon rail.** By default (Settings › Sidebar › Icon rail: Always) an icon
rail stands in its own column in front of the open sidebar, and stays when the
sidebar is hidden. It is one rail in both states: as wide (52px,
[DESIGN.md: Window frame](../../DESIGN.md#window-frame)), starting under the window
row, with the same places in the same order at the same heights, so a place never
moves when the sidebar is hidden or shown. It stands on the sidebar's ground
with the list, and on the page's while the list is hidden. The 1px divider between
the rail and the list starts level with the roof of the Home glyph, 8px below the
top of its button, and ends 8px above the window's foot. The page begins at the sidebar's right edge, behind a
divider of its own from the window's top edge to its foot, or at the rail's while the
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
states. **New thread** and **Search** sit in the sidebar header and move to
the window's controls when the sidebar is hidden. A hidden destination stays
hidden on the rail in both states. Home, the account face and the Inbox remain
visible because the Inbox count is the one sign
on the rail that an agent waits on the person, in every mode (maintainer
decision, 2026-12-09).

Navigator, the first bot, stands at the rail's foot
in both states, over a divider above plan usage and the account face, in every
window that has a Navigator (maintainer decision, 2026-12-07): its
avatar opens and closes Navigator. The avatar defaults to the solid robot
and follows the shape and color in [Settings](settings.md). Agents keep the
outlined head. While open Navigator shows the hover wash and
reports its expanded state. The current destination alone keeps the selected
wash and filled silhouette. When Navigator closes, focus goes back to
where the person was. Navigator uses the rail's rounded square tool shape.
The account alone is round. The status mark sits in the upper trailing corner,
away from the account ring. Hover and keyboard focus give Navigator's name and
current state in the words of [Bots](bots.md), one at a time in this order:
an upper accent dot for waiting asks, with the count in
the tooltip and accessible name ("Navigator, 2 waiting for you"), a breathing dot while
a reply is on its way ("Navigator, replying"), the danger dot after a reply
failed ("Navigator, reply failed"), and the accent dot for a reply that ended
while Navigator was closed ("Navigator, new reply"), until Navigator opens. An
ask's card is inside Navigator's conversation, and its turn holds until it is
answered, so with Navigator closed nothing else would say it is waiting
(maintainer request, 2026-12-01). The face shows only what this window saw: a
reply is new only when the window saw it end.
The places are Home, Inbox (three look-alike count icons for Running, To review
and Done today made the rail the busiest column in the window, maintainer
request, 2026-11-17) and the destination
rows the person keeps shown (Settings › Sidebar › Sidebar destinations decides
which and in what order, for the rail as for the sidebar; the Inbox can move
but not be hidden, and a stored choice to hide it from before is ignored and
dropped on the next save). The places are the same on Home, on a page and on an
open thread of any kind, and each opens its page from all of them, so no icon
moves under the pointer: Automations acts for Work and Code and is offered
beside a Chat thread too (maintainer decision, 2026-12-23). What a page cannot
do from there, the page says; the rail does not hide the place. [Decisions](decision-inbox.md) stood after Inbox only while a
thread was open and moved every icon under it, so it is not a place (maintainer
decision, 2026-12-23); a stored order that names it loads with the entry
skipped. More holds the menu-only
destinations and Customize sidebar. Plugins is not a destination on the rail,
in More or in the account menu: it is Skills & connectors in Settings,
and the command palette still finds it by the name Plugins. Settings › Sidebar
does not list it either; a stored order that names it keeps its place. A pinned Project shows its
[mark](workspace.md#project-mark) at 20px on the rail's own 36px rounded face, with no
tile or outline behind it; a
context menu on a pinned one unpins it. The rail marks one place at a time: while
a page is open, the page's button and not the Project of the thread under it. An arrangement of the list is not a rail place: it is
chosen on the list itself, because a rail button for one changed how the
list was drawn while looking like a page (and opened a hidden sidebar to do it;
maintainer request, 2026-11-25). The sidebar keeps its compact head (the mode
switch and the collapsed Search action on Row 1, the full-width borderless New thread action row on
Row 2, and custom Project views in the scope slot when saved; with no custom
views, the list's quiet heading carries Collapse all or Expand all, Sort &
Filter, and Add Project inline,
[DESIGN.md: Window frame](../../DESIGN.md#window-frame)) and the threads; its
profile row is not drawn beside the rail, whose account face is the same
control, so nothing is offered twice. Where no rail shows (a narrow window),
the sidebar's foot holds that same round face, not a row with the name
beside it: the person control keeps one form at every width, and its tooltip
and the account menu's first line name the person. Rail icons are the 16px drawings a row draws, on a 36px rounded-square face (`--oct-radius-sm`; a Project's mark at 20px),
in strong ink when selected. The button is its face, and faces sit 4px apart,
40px from one destination to the next. A
selected place keeps its glyph and takes the borderless
face fill and strong ink; how many wait stands on the glyph's
upper trailing corner as a 16px pill in the accent with the number in it, ringed 2px in the
rail's own ground and clear of all but the glyph's corner, and the accessible name and the tooltip say it in words (maintainer
decision, 2026-12-26: a bare dot said that something waited and not how much). A
Project's mark carries an 8px dot at the same corner for what its threads come to, one at a
time: amber where one asks, green where one finished unread, the accent while one
works. Where the rail folds into the list, the Inbox row ends with its number in the quiet count ink, as the other places' rows do, and Home in the head takes the selected face while Home shows. The rail marks the place that is showing on every page: To review is one of the Board's views, so the Board is marked there, and Home in Chat, which has no Board. Destinations
have their own marks: Inbox a tray, Board a kanban, Issues and Linear the
ticket, Pull requests the pull-request mark, Projects stacked folders, Agents a
bot, Automations a calendar clock, and Artifacts layers. The Image generator
has no place on the rail, in More or in the account menu: it opens from the
Artifacts header and the command palette ([Canvas](canvas.md)), so one way in
is not listed twice; a saved arrangement that still names it loads with the
entry skipped. Its page is Artifacts', so while it shows the rail marks
Artifacts, or More when Artifacts waits there.
To-dos is a checked box. Its open total stays in the tooltip and accessible
name. The rail reserves its counts for unread or waiting items ([To-dos](todos.md#the-to-dos-destination)).

**Sidebar head width.** The search field has its own row. Inline Project
view icons scroll horizontally in the space left by the filter control. The
header keeps its height as the thread list grows. The window keeps the
creation and search shortcuts within reach when
the sidebar is hidden.

**Account face.** The last thing in either rail is one round face: the person's
picture, else the initials of the name they gave on the avatar colour they chose
in Settings › General, else a person glyph (16px), in a 24px avatar on the
36px face. Its accessible name is
"Account menu" and the person's name.
It opens the account menu beside the rail, headed by their name (by "You" until
one is given, so it still says whose menu it is), with Settings
first; the rail has no Settings gear of its own, because the face and a gear
side by side offered Settings twice. While its menu is open the face stays
held, as More does, and its focus ring is the circle it is.

**Plan usage.** How plan usage shows at the rail's foot is the person's choice
in Settings › Sidebar › Plan usage (maintainer request, 2026-12-09): a ring
round the account face (the default), a Usage button above the face, or
neither. Some people want the standing in view; others want it one look away.
The account menu's Usage row stays in all three, and the
profile row under an open sidebar is the same in all three.

The 32px ring sits around the avatar, centred in the 36px account face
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
claim a limit nobody reported. The face's accessible description names the
account and gives each window's share left and next reset when reported. Pointing at the face or focusing it opens the card for the account the
ring shows: every window, its share left ("limit reached" for a spent one), its
reset, and the reading's age when it is hours old; the card scrolls inside the
room beside the rail. Pressing the face opens the account menu, whose Usage row
names the account and share the ring shows and opens Settings › Usage, where
every account stands: a row per account made the menu a second Usage page. From 2026-11-25 to 2026-12-07 the rail
drew a ring per account, up to three; before that the avatar carried one ring
that did not say whose window it showed, which the card now does.
The Usage button is a rail button like the others, with the bar-chart glyph,
named "Usage", and stands whether or not an account reports a reading. Pressing
it opens Settings › Usage. Pointing at it or focusing it opens a card with every
account that reports a reading, in the person's order, each as the ring's card
draws it; with no reading it shows only its name, as any rail button does. In
this choice the face has no ring and no card, only its name.

The reading is the host's last observation, the one Plan limits on Home
reads, never a fresh provider call, and it survives a restart.

**Back and forward.** Back and Forward stand beside the sidebar control, among the
window's controls, in every window and in both sidebar states. They step
through the pages (Inbox, Board, Pull requests, Projects, the other sidebar
places, Review, the archive and [Settings](settings.md#settings-beside-the-threads))
and the tabs (threads, drafts, canvases) this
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
row is too crowded for all of them, and Back and Forward give way first (they
have no shortcut or menu item; they come back as the panel closes, and at that
width the open panel is the narrow sheet, which leaves the row's other
controls in reach). Show sidebar, Search, New thread and the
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
([Side panel tabs](#side-panel-tabs)). **Environment** is the focused
thread's inspector. Its header button also works at sheet widths. Opening
it keeps the selected tool, Browser page, split and stored width. It never
takes the conversation, selection, jump to latest, draft, queue or a
decision from the person, including a request arriving during inspection;
the sheet of item 4 lies over the thread's right part only, as the side
panel's does.

1. Use an already open, empty tool column first, under the panel's own bar.
   Its launcher returns when Environment closes. A hidden panel stays hidden. Asking for the picker while
   inspecting shows it beside the card of item 2.
2. Beside a panel that holds a tool, it is a **card floating over the thread**
   (maintainer decision, 2026-12-27): 8px under the thread's header and 8px
   from the pane's trailing edge, at the card's own width, with a float's fill
   and shadow, and no lower than 8px above what stands at the thread's foot.
   The thread keeps its width under it, the tool stays in view, and opening the
   card leaves focus where it was. Why: as a column beside a tool it narrowed
   the thread a second time, and where the thread had no width to spare it hid
   the tool the person had just opened; as one line of facts under the header,
   which it was for a day, it had to be opened before it could be used.
3. Otherwise measure the focused pane. Where the empty margin beside a centred
   conversation holds the card (its 328px and 24px of clearance), it stands
   there and takes no track, so opening and closing it moves nothing. Why: in
   a wide window the conversation stepped 170px aside for a card that had
   390px of empty margin beside it. In a narrower pane, reserve 328px
   for Environment and 12px of clearance where at least 480px remains for
   the thread. The widths grow with the interface type. **Pinned**, it
   keeps this column beside a tool too, wherever the thread has the room: in
   an unsplit workspace the tool column can then temporarily give back width
   down to 400px (568px for a split). Never borrow from another thread pane.
   Without the room, a pinned Environment floats as in item 2 until there
   is. A workspace with no thread pane of its own shows Environment in the
   tool column, under the panel's bar, whose tabs stay in reach; choosing one,
   or opening a tool from a row of Environment, closes Environment. A native Browser page leaves the window while hidden
   and reattaches to the same running page.
4. Without a second column, the inspector is the narrow side panel's sheet
   ([The narrow sheet](#right-dock-and-bottom-panel)) docked to the pane's
   right edge: under the pane's top row, ending 8px above the thread's
   composer, with no backdrop, and the thread beside it scrolls, answers
   clicks and takes typing; a dialog, a menu and Settings stand in front of
   it. Its header's **Close Environment** (or Escape) is the way back and
   takes focus when it opens; the thread beside it shows its own pending
   requests. Why there is no **Back to thread** row: with the thread in
   view it was a second way out under the header's own close. The thread
   stays mounted with its unsent
   text. Only the thread presents the decision controls. Why: as a view
   that took the whole pane it hid the very thread being inspected, at 900
   wide the whole workspace. Where Environment does take the thread's
   place (a workspace with no pane of its own), **Back to thread** and a
   live count of pending requests lead back to the complete decisions. Over
   a page that is not a thread the row names that page (**Back to Git**),
   because Back returns to what was in view. A row of the
   inspector that opens a tool in that pane (Commit or push, Create pull
   request) closes the inspector, as it does the card of item 2, because the
   tool opens under it and could not be seen.

The Environment region is headed by its name, **Pin Environment to thread** and
**Close Environment**, at the top wherever it stands (maintainer decision,
2026-12-27) and outside one scrolling body, so neither button ever moves. Pin and
Unpin keep the thread's width and store the choice locally, including while the
inspector borrows a pane. Beside the thread the pin says how the inspector stands in its
track. Unpinned it is a card on the pane: 8px clear of the pane's top and
trailing edge and 12px of its foot, with the card's corner and hairline, and only
as tall as what it holds. The unpinned card ends with **Add…** or a
draft's note, in view while its rows scroll. Pinned it is a column of the pane:
flush and full height, on the pane line against the thread, with the same line
under its header. In a tool column it is one of the panel's own pages:
square, with no outline, between lines the panel already draws; a curve beside
a straight divider read as a card inside a column. In any column wider than it
needs, its rows stop at a phone's whole width (31rem, about 430px at the
default size) from the leading edge, and the rest stays empty: a value half a
window from its label had to be followed with a finger. On a phone, hardly
wider than that, they run to the sheet's edge. The card's 8px comes out of its
own width, never the thread's. Why: both stood full height in the same track,
so the pin moved one hairline and read as doing nothing. Close dismisses the inspector
without changing that choice.
Environment is the thread's card and not one of the panel's tools: hiding the side
panel leaves an open card as it is, and a card the person closed does not come back
with the panel. The narrow window's sheet hides with the panel it stands in for.
Beside the thread, the foot of the region's column also holds the thread's Browser
picture-in-picture, in view while the rows scroll and never more than half the
column's height
([Browser picture-in-picture and minimize](workspace.md#tool-lifecycles)).
Pinned, it stands inside the column, under a line and flat on its surface.
Unpinned, it is a second card under the first: the same width, corner and
surface, 8px from the pane's trailing edge and 12px from its foot. As the sheet
Environment holds none, and the card floats over the thread.
A draft's controls stay inside the draft column, even when the header shows
only tools, so the Environment button never covers the inspector's Close button.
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
tools are the panel tools (Vitals, Plan, Tasks, Decisions, Agents,
Delivery, Side Chat, Artifacts, Pull requests, Tests and Debug) at 360px
(`COMPACT_DOCK_WIDTH`): they never change width whatever opens or closes beside
them and have no resize handle. **Flexible** tools (Browser, Terminal, Review,
Canvas, Document, Files, iOS Simulator, Android Emulator and Desktop;
`FLEXIBLE_DOCK_SURFACES`) open at 640px, resize between 480px
(`FLEXIBLE_DOCK_MIN_WIDTH`) and the dock's ceiling, and carry the handle on
their column's edge. When a flexible and a fixed tool share the tool column, the
column follows the flexible rules; when only fixed tools are open it is fixed at
360px with no handle. Opening a tool can change where the inspector fits.

**How the width is shared.** One rule, in this order. The thread keeps its
minimum whatever is open: 560px from 1100px up, 360px below
(`--octant-wide-primary-min`, `WIDE_PRIMARY_MIN`); there is no smaller minimum
beside a split. Inspection can raise that minimum as described above. The tool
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
the sidebar and Navigator open the dock ran 46px under the stage's edge
(2026-12-03). Environment remains available even when the thread has
room for only one view.

**The thread box.** The thread has a narrowest width for a
window (`threadBoxMinimum`, `--octant-thread-box-min`): its own minimum, or what a
tool region at its asked width (640px) leaves where that is more, up to the
thread's minimum. The tool region takes only the room past that line, in one
column or two, and the resize handle stops there (`dockWidthCeiling`). The panes
of a split keep 440px each beside the side panel (`splitPrimaryMinimum`), so
each header still holds its title and its own controls; the side panel gives
first, down to its 280px. Measured (1800px window, two threads, Files open,
2026-11-16): without that floor the panes stood 409px each.

Every tool in the side panel heads its content the same way: a 12px side
inset, the title at 13px and 500 in the text ink, and 28px actions (Agents'
**Pause** is the 28px outline button). Agents stood 28px in, Browser 24px and
Side Chat 12px with a grey 14px title, so switching tools moved the left edge
and the head's weight. The Terminal's prompt and folder line start on the same
12px (they stood at 16px).

The tool columns' handle stands on the dock's own edge. Opening a flexible tool
widens a narrower tool column to 640px once (the person can drag it back; the
next such opening widens it again). A terminal in the dock runs edge to edge
under the side panel's bar like every other tool, on its own solid ground: an
8px inset frame made it the one tool with a margin of its own. Under Glass
that ground and its cells are the page colour with 12% of the ink, a grey that
sits with the frosted panels instead of a black slab. A fresh window
starts with it
closed; choosing a tool or restoring an explicit prior choice opens it. Every
header on the stage is `--oct-pane-header-h` on every host and the status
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
(after a file choice or a turn writes a document), Browser, Terminal, Canvas, Plan (only for a
real plan artifact), Decisions (for an existing thread), Delivery (only for a configured target), Agents (when
children exist or explicitly invoked), Tasks (opened by the person; see
[Thread view: Plans and task lists](thread-view.md#plans-and-task-lists)),
Artifacts (a Work or Code thread in a Project on this host), Simulator, and
Side chat. Only an existing Code thread outside a server Project reads and
follows changes to Delivery destinations, once its primary view is ready.
The Artifacts tool lists the thread's Project's artifacts, scoped by
the host as the Artifacts page is, and opens a Canvas by `canvasId` in the
dock. The artifacts this thread made stand first as pictures, one to a row in a
narrow panel, and the rest of the Project follows as rows under **Elsewhere in
this Project**, each with its kind and when it changed. No card or row repeats
the Project's name. With none, the panel's first line says so and one quiet
line says what will show there. The Artifacts table pairs type and Project with the name, caps the name
column at 32rem and keeps sharing and edit time on fixed columns while they
fit. In the dock, the open Canvas pairs the displayed version's title with its
version picker. **All artifacts** returns to the list separately from the
Canvas actions menu. Chat has no Project to list, and a server Project's thread is not offered
it (maintainer request, 2026-11-13). A Markdown or
text file a Code turn creates or rewrites, and a Canvas a Work or Code turn
authors, open in the dock beside the transcript once, the first time they appear: the
offer never moves focus from the composer, a rewrite never reopens a tab, and a
tab the person closed stays closed. Document
reads the file through the same host-authorized open the editor uses and
renders Markdown with the preview's own viewer.

In a local Work or Code thread, choosing an existing Office or PDF file in
Files opens Document beside the conversation. Show its name, folder and
read-only preview. Offer [Edit](workspace.md#editing-local-office-files) for
supported selections in an authorized local Office file. A compact picker
switches among the last eight explicit choices in this pane and thread.
Keep those choices for up to eight pane and
thread combinations in this window. A later choice supersedes a pending
citation or file lookup. While Document replaces Files in an unsplit dock,
suspend Files and preserve its editor tabs and drafts until the person
returns. Keep these choices separate from Outputs and from the Canvas in
Artifacts. **Open in tab** opens the loaded file in the workspace. **Refresh** keeps the reader's place following the
[preview rules](workspace.md#panes-and-content-navigation). An existing Code
checkout change notice can refresh the selected document when its path is
affected. It never picks a file or opens a closed tool.

With no open tab, the dock opens on the **Open a tool** launcher
([Side panel tabs](#side-panel-tabs)), which says what is going on in a tool
under its name. A tool the thread cannot use yet is dimmed there with its reason
in view under the name, since a hover's text is not one a person goes looking for. A tool chosen there takes the keyboard, which the launcher
would otherwise take with it as it leaves: the Browser in its address, another
tool in its first field, else in the tool itself. A stack of cards with the thread's own facts stood here before;
Environment holds each of them, and a launcher that only names tools hid what
was live. Tools open from the side panel's +, whose menu opens in a
portal aligned to the leading edge of the +. It extends to the right and
shifts just enough to stay inside the window. Opening from the keyboard lands
on a menu item. Choosing a tool or dismissing with Escape returns focus to
the +. A press outside dismisses the menu. The bottom
panel uses the compact tool-tab and Add tool model for Review, Terminal, Browser,
Files, and Side chat where supported. Opening a tool in the dock leaves the
bottom panel open: a Terminal below and a simulator and a page beside it are the
point of having both regions. Only a tool the panel is already showing moves out
of it, because one instance appears in one region at a time; Terminal
immediately attaches or starts and preserves one server session when moved.

Browser and Terminal are repeatable right-dock workspaces: choosing Terminal
from the side panel's + creates a new tab identity, an isolated Terminal
session, and a stable numbered label when siblings are open. Choosing Browser
brings forward an unstarted page or adds a page when there is none to reuse.
The first Browser page opened in a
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

The right Tools launcher starts directly beneath the stage's top row, without an extra top spacer.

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
Code thread in view. The side panel bar holds 32px tool tabs. A tool tab never
cuts a word: it shows its whole name, up to 216px, or its icon alone, with the
name as its tooltip and accessible name. An icon tab keeps its icon under the
pointer and names itself in the shared tooltip; a grip in the icon's place left
it saying nothing about which tool it was, and it drags from anywhere. When the names no longer fit the bar,
the idle tabs turn to icons together and the selected tool keeps its name;
the idle tabs that do not fit beside it fold into a **…** button ("N more open
tools") whose menu lists each folded tool by icon and name. The number of tabs
that stay is worked out for the widest name, so it does not change with the
selection, and a tool chosen from the menu takes one slot of its own after
them instead of the last icon's: an icon-only strip had to be hovered to tell
Tasks, Agents and Artifacts apart, and the swapped last icon changed the strip
under the pointer. Where no icon stays beside the name, the selected tool stands
with the **…** menu alone; only where the name and that button do not fit
together does it turn to its icon as well: with four tools open in a narrow
panel, four icons stood and named nothing. An idle tab is
transparent. The active one has a quiet fill, a hairline and a medium label.
The close appears on selection, hover or focus without moving the label; an
icon-only tab closes from its context menu. A tighter inset below 320px leaves
space for panel controls.
Colour accents just the selected tool icon and the matching Environment
shortcut (View changes for Review, or Agents). In a split only the selected
tool receives this cue. Mono keeps both icons neutral.
On a Mac its empty run moves the window, as the header's
does, while the tabs, their closes and the + take a press. The tabs are a
tablist named "Side panel" with one Tab stop: the arrows, Home and End move
between tabs and bring one to the front. With no tool open the bar holds the + at the start
and the panel toggles at its end, over the **Open a tool** launcher, a column of
at most 440px. It leads with the tools that fit the thread, as tiles two to a
row (one in a panel under 400px): the common tools, then every other tool with
something going on. A tile holds the tool's mark, its name, its letter and,
under the name, what is going on in it now: **Review** "4 files", **Tasks**
"3 open", **Terminal** "Running" ("2 running" for more than one), **Agents**
"2 working". The remaining tools wait behind one **More tools** row that says
how many there are and unfolds in place, with the devices under **Devices**.
Fewer than three are not folded. The column hangs from a fixed distance under
the bar and a tile keeps its place, so a count that arrives late never moves a
tool under the pointer. A tool's letter opens it, folded or not. The words come from what the window already holds;
only the count of changed files is read, from the board, while the launcher is
in view. A quiet tool, an unread fact and a stale count say nothing, never a
zero. After the tiles stand the pull requests linked to this thread, under
**Pull request** (**Pull requests** for several), by glyph, number and title;
one opens in its own tab. Nothing else is added to the launcher.
The launcher and **Add tool** use one grouping: the common tools (Browser,
Terminal, Files, Review, Decisions, Pull requests, Side Chat and Navigator)
first without a heading, then **More tools** and **Devices** under their names.

**The +.** The side and bottom panels' **Add tool** menus offer the tools
available in that panel. Browser, Terminal, Files, Review, Pull requests,
Side Chat and Navigator appear directly. **More tools**, **Devices** and
**Related pull requests** open in place and appear only when populated.
A tool's row carries the same live words as the launcher's, except the changed
files, which only the launcher reads.
**Recent** keeps the last two tools chosen from the secondary groups directly
available while this launcher is mounted, subject to the same availability
checks. Related pull requests shows the count from the existing repository
listing and the first five requests under the repository name. **Show N more**
reveals the rest, as it does for a long list in the empty panel. Search covers the whole listing
without first expanding it. Each request's glyph and number
use its reported state. Back or Escape returns to the group entry.
Its rows are the shared 28px menu rows, as in the tab row's "…" menu beside
it: 32px rows there drew two row heights in two neighbouring menus.
A tool the thread cannot use yet stays disabled with its reason. A tool
already open shows a check in a slot every row keeps, and is described as open:
the word "Open" on every row of a panel with every tool open said nothing, and
for the same reason a list whose every tool is open draws no check at all. The
menu is as tall as its rows, up to the window's room under the +; capped
shorter, it cut Devices and Related pull requests off at its foot.

**Find a tool or pull request** searches all groups by tool name, request
number, title or repository. The menu opens with the cursor in the field, so
typing searches; with the menu holding focus, "ter" fired the letter shortcuts
and opened Review. Tab or `/` returns to the field. Down moves to
the first enabled result, Enter chooses it and Escape clears a search before
leaving a group or closing the menu. Outside the field, **B** opens Browser,
**T** Terminal, **F** Files, **R** Review, **P** Pull requests and **S** Side
Chat wherever available. These tools show their letter at the end of the row,
after the check, as plain shortcut text the way a menu sets a shortcut: boxed
letters beside the check put two marks on six rows.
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
immediately
([Browser picture-in-picture and minimize](workspace.md#tool-lifecycles)), and
its **Close Browser** closes every page at once, with no question,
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
the bar). The row keeps its 36px height with Find, feedback or a notice open.
Only the page takes the remaining height. Pages share the available row
equally up to 176px each, including space for the close target. At 438px
or narrower inactive pages can shrink to 88px. The active page keeps at least 112px and more at larger text sizes.
The tabs scroll together when full. Each has a favicon (the globe when it
has none), an ellipsized title and a reserved close target. The current page
uses the selected wash. It has no inner outline or underline. A compact + named
**New page** stays beside the scrolling tabs at every width. It reuses the start page
when one is open. With one page open there is no row to hold it, so the
toolbar draws the same **New page** before the profile icon (see **Browser
toolbar**): the side panel's own +, which opens the Add tool menu, was the
only way to a second page and read as a way to add a tool (maintainer request,
2026-12-20). A page that has not started is the new page already and draws
none. The page New page brings to the front takes the keyboard in its address,
from the toolbar and from the row alike, so the next thing typed is where to
go. Restored empty placeholders share one start page in this
row. Pages with a context or a live report stay distinct even if their titles
match. The arrow keys, Home and End move between pages, with Delete,
Backspace, Mod+W and a middle press closing one. Choosing the Browser's tab
shows the page that was in front when it last was, and a new page opens after
the last page, in front. The same row stands in the narrow sheet. The bottom
panel holds one page and has no row. Reordering pages within the row is not
built. While the agent uses a page, the agent's moving mark stands on that
page's tab in the place of its icon, whichever page is in front, and **Take
over** stands at the row's end while the page in front is the one it uses. A
row narrower than 380px leaves Take over to the toolbar.

**Two pages side by side.** With two or more pages, and where the window holds
two sides, the toolbar has a button of two columns. It puts the next page of
the row (the one before, from the last page) beside the page in front, and
pressed again shows that page alone (maintainer decision, 2026-12-26; it
replaces the rule that the panel never shows two pages). The two pages share
one toolbar and one page row, which stand over both and speak for the page in
front. A line in the accent goes round that page, and in the row it has the
selected wash while the page beside it has a hairline round its tab and is
described as shown beside this page. Clicking in either page, or choosing its
tab, brings it to the front where it stands. Choosing a third page, or opening
one, puts it in the place of the page in front, so there are never more than
two. Closing one of the two shows the other alone. The line between them moves
as the split's does, by drag and by arrow keys, and the panel asks for the same
width as a split. The pair belongs to the Browser, not to the panel: while
another tool is in front, or the Browser is one side of a split, the pair waits,
and it comes back with the Browser. It is remembered with the thread's panel. A
split of the panel itself still never holds two pages.

**The split.** **Open to the side** shows that tab beside the tab in front, one
on each side, and the panel splits in two; each side is a pane of its own, and
the bar marks the tab of each: the side that takes commands is the open tab, the
other has a quieter fill and is described as also in view. The halves do not repeat
their names under the bar. Choosing another tab while split shows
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
the stage's right edge: from under the stage's top row to 8px above the
composer of the thread beside it, and above a card that asks (folded or open)
and the composer's pill over it, with no backdrop and no blur. It is as wide
as the docked panel would be (what the panel asks for, at most half the
workspace, at least its default 360px) and never wider than the window less 48px.
At 680px and below it takes the whole width instead, since what is left beside it is
cut mid-word: it is a page over the thread, led by **Back to thread** in place of the
Close at its end, and it still stops above the composer, so a message can be written
while a tool is open. Environment in a pane that narrow is the same sheet with the
same way back, in place of its own Close, and stops above the same things, so an
open ask can still be answered. The sheet has
the panel's ground made opaque, a hairline on its left and bottom edges, a
rounded bottom-left corner and the float shadow. The same tab bar heads it,
with one tool shown at a time, no split and no dragging, and a **Close side
panel** button after the +, which closes the sheet; Escape closes it too while
the keyboard is inside it, unless something in it answered the key first. It
takes the keyboard on its Close as it opens and gives it back to what opened
it as it closes. Nothing outside it is inert: the thread beside it scrolls and
answers clicks, and the composer under it takes typing, so a tool and the
thread are read together. A dialog, a menu, a toast, Settings and the narrow
sidebar drawer always stand in front of it, since it stands in the workspace's
own layer, and a native Browser page in the thread under it leaves the window
where the sheet covers it. Why: a modal box over a blurred, blocked thread hid
the very conversation a tool is opened to work on, and at 900 by 600 it covered
the composer (maintainer decision, 2026-12-18). A stored split stays for a
wider window.

## Environment tool

The thread header opens Environment using the
[inspector placement rules](#right-dock-and-bottom-panel). It is one list of
rows in four parts, in the order they are asked for: the computer, the folder
with its Git, what runs, and usage. An inset hairline parts two of them and
nothing else does. The parts draw no captions; their names (Computer, Folder
and Git, Running, Usage) are for assistive technology.

Use a 16px inset, 16px icons and the navigation row height (32px by default,
28 compact, 36 roomy, and 44px under a finger). A name takes the row label role
in medium weight and its value the same size in quieter ink, with tabular
figures, at the trailing edge before any row action. Only a second line under a
name takes the meta role, and only a nested caption the smaller section role. A
row's own buttons say what they do in a word or two, such as **Copy path**,
**Commit** and **Compact…**, and only the "…" menu is an icon: an arrow and two
squares had to be pointed at to be understood. They are 28px, drawn at rest, and
end on the edge the values end on. The name gives way first when the row is short; a figure and a button never
do. Only a path, a commit and a command take the mono face; a state such as
Reconnecting is a word and does not.

A row with nothing to say is not drawn, and a part with no rows goes with its
hairline: no Agents, Automations or Pull requests row says None. Some rows keep
their word because its absence would be a claim: Changes says **None** for a
clean checkout and **Reading** while it is read, Context says **Reading**,
**None yet** or **Not reported**, and Automations says **Not available** when
its first read failed. While more of the panel lies below its foot,
the last 24px fade, and the fade goes once the panel fits or reaches its end.
The whole summary, including running servers, stays one sentence for assistive
technology.

1. **Computer** leads with the screen glyph and the host's name, because where a
   thread runs decides what the rest of the list is about. On this computer's own
   thread, in the desktop app, it ends with two buttons: **Open in** the
   application last chosen (the first in Settings order until one is), and a
   chevron, **Choose the application to open in**, whose menu opens the
   checkout in the chosen one and remembers it. With one application there is
   no chevron. A button shows the application's own icon when the desktop app
   can read it from the installed application, and Octant's glyph for that kind
   of application otherwise, never the system's blank placeholder. The icon's
   tile fills an 18px slot and has a hairline rim, so a dark tile keeps its
   shape on a dark card. The
   applications are the host's own fixed list
   ([Tool lifecycles](workspace-tool-lifecycles.md)); the window names a thread
   and an application from that list and never sends or receives a path. A
   browser, another computer's thread and a checkout on a server get **Copy
   path** instead, once the path is known: the folder is not on this disk, and
   a local folder with the same path must never open in its place.
2. **Folder and Git** (Folder in Work, Project in Chat).
   - The **folder's row** names the Project, with the checkout's kind as its
     value (Main checkout, Worktree) and, on a second line, where commands run
     when that is not the folder itself. It opens to the rare things about the
     folder, closed by default and kept as the person left it while the checkout
     is re-read: **Move to Project…** whenever another active Code Project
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
     It says `N to commit` while files are not committed, else `N to push` when
     the branch is ahead, both in the tooltip, and ends with **Commit or
     push** (for changes or a named branch; the button reads **Commit** while
     there is something to commit, else **Push**) and **More Git actions**, a "…"
     menu holding what a person does now and then: the branch's own actions,
     New thread in this Project, Delivery destinations, and the Project's pull
     requests (**Refresh pull requests** with the reading's age, **All pull
     requests in this Project**, **Pull request review settings**).
   - **N commits behind** with **Pull**, counted against the ref the host's
     background fetch keeps current, and a muted line when that fetch is paused
     for credentials, a time-out or a missing remote
     ([Background fetch and pull](code-worktrees.md#background-fetch-and-pull)).
     Both only when true.
   - **Changes** opens Review and says what the thread's branch changed against
     its base, committed and uncommitted together: `Changes vs origin/main
     +368 −234`, with a real minus sign, the added side in the host's green, the
     removed side in its red and a side with nothing on it muted (maintainer
     request, 2026-12-27: a thread that commits as it goes read "None" while its
     work was all there). The base is the branch the thread's pull request would
     propose; the host counts from where the two parted, with local Git alone,
     and prefers the remote's copy of it as the background fetch left it. Where
     no base is known, on an older host, and where the edits undo the commits,
     the row says what is uncommitted instead: `4 files +128 −34`. The files and
     lines are those a turn's own list of changes counts: the lines of files not
     yet added to Git are in the total, and a new folder counts as the files in
     it. A binary file has no lines, so where files changed and both sides are
     zero, or no lines were counted, the row says `4 files` and never "+0 −0";
     with neither files nor lines counted it says **Uncommitted**, and a branch
     that changed nothing says **None** and opens nothing. To keep the
     reading quick the host counts the lines of at most 200 new files, 2 MB each
     and 8 MB in all, reads a binary one only far enough to know it is binary,
     and gives a second to list the files in new folders; a folder it could not
     list stays one entry. When a new file's lines are left out that way, or
     could not be read, a muted line under the row says **Lines not counted ·
     Some new files**, with the bound in its tooltip. The row reads the
     checkout's one Git status observation, on opening the thread and after each
     settled turn. Its name says all of it in words ("Changes, 14 files, 368
     lines added, 234 lines removed against origin/main, 3 files not committed.
     Open Review"). While the host is still
     reconnecting the checkout after a restart the row says
     `Connecting repository…`, and it keeps `Repository unavailable`, with the
     reason in words, for a checkout that cannot be read.
   - The thread's **pull requests**, then **Create pull request** where it is
     offered (a named branch with no open request of its own), then the thread's
     **issues** and, in Code, its **Sources**: the image
     attachments behind a count, one 20px thumbnail and filename per line. A
     Chat shows its counts here (Turns, Attachments, Sources) and leaves out one
     whose value is none; **Memory** appears only when unavailable.
   - Environment stays filled while the thread's Git page stands in the
     thread's place: that page keeps the thread's Environment.
3. **Running** shows only what is there.
   - **Servers** on this computer: each of this checkout's by its address, with
     its health, opening it in the Browser, and a "…" menu with Copy, Stop and
     what the server is. The ones running elsewhere stand behind **Other
     servers** and their number. Hiding them never stops or removes them.
   - **Agents** leads with waiting runs, then other active runs. Show the
     task, provider mark or state glyph, and elapsed time. Keep Waiting
     visible beside its time. The time ends on the edge the count ends on, and
     the row's menu takes the time's place under the pointer or on the menu's
     own focus, so nothing moves and Waiting shows whenever the pointer is
     elsewhere (2026-12-29). A touch screen shows both. The accessible name includes task, state,
     elapsed time, provider and model where reported. Each row opens that
     run in Agents and offers **Stop** in its menu when available. **Previous
     agents** folds completed, stopped and failed runs behind a count.
     Opening it shows three, with **Show N more** for the rest.
   - **Computer use** (only while a session exists; offers Picture in Picture show/hide for its
     floating live activity card; hiding never stops the session, and approval/stop controls stay
     on its card). A hidden active Browser can show a live preview over the thread
     while its pages stay in the [side panel](#side-panel-tabs).
   - **Goal** where the thread has one, and **Automations** where the Project
     has any, folded behind their count.
4. **Usage**
   - **What is left of the plan** the thread's own account runs on, in at most
     two rows: its shortest and its longest limit, as `62% left` or **Limit
     reached**. They draw the reading the window already holds and ask the host
     for nothing. The reset time is in the tooltip and the spoken name ("5-hour
     limit, 62 percent left, resets at 18:20"), an old reading keeps its figure
     and says its age (`39% left, 5h ago`), and an account with no reading, or
     one on another computer, has no rows. A row opens Settings › Usage.
   - **Context** shows the reported percentage used beside a 4px bar in the
     neutral ink, and ends with a **Compact session** button, drawn as
     "Compact…", where the thread
     offers one, through the composer's own confirmation and host path
     (maintainer request, 2026-11-16). It opens to the token counts and what
     fills the window, as right-aligned tabular digits; a reported estimate
     carries ≈ and an accessible “Estimated” label. With used tokens but no named
     maximum it says **Not reported**: a bare "18.4K used" stood beside the
     composer popover's "doesn't report a context window" for the same thread.
     A word in place of the figure has the whole sentence as its tooltip and no
     bar. The renderer never invents an estimate. The row is the same whether
     the thread or its Git surface stands beside the panel: Git has no composer,
     and keying it to one dropped Compact session there.
   - **Used by this thread** (the name the composer's popover and the Agents tool give the same
     figure, 2026-12-18) stands inside the Context row, or by itself where the
     thread has no context to report. It counts input and output
     tokens across this thread's recorded requests, with no date filter.
     A capped scan or excluded record reads **Incomplete**. Withhold the
     total if a request has no usage: the row reads **Not reported**. Show **No usage yet**
     for an empty reading. Opening the row shows the split (`55.2K in · 1.9K out`), the request count and how many lack
     usage, **Open Usage dashboard**, and a **Spend ceiling** row when
     Settings › Usage › Show spend ceiling is on (off by default) or a ceiling is set on the
     thread or its Project, or has refused a turn (the Project page follows the same rule;
     maintainer request, 2026-11-17). A ceiling that has refused a turn is why
     the thread stopped, so its row then stands in the list itself, under
     Context. Its popover holds the four fields (tokens, turns, hours, US
     dollars), Set, Raise and Clear, the money note and every refusal message; Escape or a press
     outside closes it without changing the ceiling.

The list ends with one row, **Add…**, whose menu holds what a person can give
the thread: New automation, Follow up later, Wait for another thread,
Set a goal… (Work, while it has none) and Link an issue… (Code). What it opens
comes into view and takes the keyboard. Empty Automations and Goal rows once
stood in the list only to hold a plus.

Rows are themselves the actions their facts describe. The branch's part of
**More Git actions** is Switch branch…, Move to a new
worktree…, New thread on another branch…, and Worktrees. The menu opens
beside the whole row, level with it, and never over its name, because under the
row it covered the Changes and pull request rows a switch or a move changes. Move to
a new worktree… appears only for a thread on the checkout it shares with its
Project, greyed with the reason while a turn runs or under Plan; its dialog
(loaded when opened) says its one decision in two lines (the thread moves to
a worktree of its own on a new branch, with its uncommitted changes), keeps
the rest under **What happens** (the Project's folder keeps the changes; the
session ends and the next message continues), takes an optional branch name,
and after the move
names the new branch and repeats that the source still has the changes
([Architecture: moving a thread into its own worktree](code-worktrees.md#rebinding-and-managing-worktrees)). Switch branch… appears only while the host
reports a readable local Git checkout — a remote root or a plain folder has
no local HEAD to move, and neither gets it — and waits, greyed with the
reason, while a turn runs: switching under a running turn would move the
ground beneath it, so the host also refuses mid-turn. New thread on another
branch… opens the ordinary new-task draft in this Project on the New
worktree choice with its Where > Start from picker already open and loading
the checkout's real refs; it is absent without a connected, readable
Project. **Move to Project…**, in the folder row, opens the same dialog the
sidebar row menu opens, never a second move surface, whenever another
active Code Project exists, even one the host would refuse: the dialog
lists every destination and greys the refused ones with the reason — a
different folder, the thread's working folder being bound to its current
Project, a remote-root or unavailable checkout, or a provider policy the
thread's provider or model fails, naming the unknown instead when the
model is not yet known. With no other active Code Project there is no such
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

**The Git pane.** Commit or push opens one pane for the checkout's changes. Its
header names the branch and keeps **Pull** as a button that shows its word,
since a bare down arrow did not say what it would do, and **Refresh changes** as
a named icon button. Each changed file is a row marked as Files and Review mark it: a
checkbox, the change's letter in its colour (A, M, D, R, and ! for a conflict),
its name, its folder right after the name (2026-12-28: at the row's end the
folders stood against counts of any width and lined up on neither side), and its
green and red line counts at the trailing edge. A narrow pane cuts the folder
first, from its start. The word (new, changed, deleted, renamed, conflict, and "partly included"
when only some of the file is staged) is in the letter's and the name's tooltip
and in the row's accessible name, so colour and a letter are never the only
sign. A file Git gives no lines for (an untracked or binary one) has no counts,
and so has the last file of a diff the host cut short, whose count would be
low. Ticking a file stages it and
clearing it unstages it, each through the same `stage-git` and `unstage-git`
operations and approvals the pane always used; a head checkbox includes or
leaves out every file. A partly included file shows the checkbox's dash, and so
does the head while some but not all of the list is included; pressing a dash
includes the rest. The head's count ("3 included") is the rows with a tick or a
dash, and Commit names the same number. A conflicted file is neither: Git
refuses to commit it until it is settled, so its box is empty and the count
leaves it out until the person ticks it, which marks it settled. **Discard
changes** sits on a tracked file's row, over
its line counts at the row's trailing edge while the pointer or keyboard is on
it, and asks before it discards: the counts, the head's "None included" and the
buttons above all end on one edge. The list's head ("2 changed files") and "Commit
message" are the page's two heads, the detail size and medium weight in the
secondary ink. Above the
list, under the header, the commit message has a small **Suggest** that drafts
one, then **Push** (naming the remote) and **Commit** (naming how
many files go in) at its end, both the ordinary 28px buttons. One of them leads
at a time, in the accent: Commit while there is something to commit, and Push
once everything is committed. The other is quiet. While Commit is greyed, one
line under the two says what it is waiting for: a file, a message or both. Under
the list (which keeps at most two fifths of the room) the
chosen file's lines fill the pane to its foot, drawn by Review's diff view from
the diff the same Git observation carries: choosing a row's name shows that
file, and until one is chosen the first file with lines to show (a file Git does
not track has none, and says so in one line). When the host kept only part of a
large diff, the pane says so above the lines, in Review's words ("This diff is
truncated and is not complete."), and a file past the cut says its diff is not
shown instead of reading as a file without changes. Two rows over an empty pane left
the person nothing to read before committing (2026-12-18). A clean checkout shows
one line, "Nothing to commit", in place of the list and the message. Under Plan
the rows show their change only; nothing stages, discards or pulls.

**The Review tool.** Its first line says how much changed ("7 files changed",
+214 −61) and ends with **Commit**, which opens the Git pane and commits nothing
itself. Commit stays away from a comparison that is not the checkout's current
changes, and from a thread in Plan. Each file is a part of the list: a 36px head with a
chevron, the change's letter, the name before its folder, a word only for a file
that is new, deleted or renamed, and its line counts at the end. The head stays
in view while its lines scroll. The chevron folds the file's lines, and a file asked for by name
opens. With one file there is no chevron. A file's own actions show on
its head under the pointer and with keyboard focus, before the counts. Added and removed lines
carry a 13% tint of their colour, in both themes. A pane narrower than 720px
shows one column of line numbers, the new file's, with the old number on a
removed line. The list of files beside the lines leaves a narrow pane when it would
name fewer than six files.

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
settle before it dispatches.

**The thread's pull requests.** After Changes come
up to 50 requests linked to this thread, open and draft first, then merged, then closed.
Each group runs newest first. A [stack](#pull-requests-and-issues) keeps its
layers together, bottom first, joined by a line. Past five, the rest fold
behind **Show more (n)**, which becomes **Show less**; a sixth alone stays,
since folding one row away saves no room.

Each row is two lines (maintainer request, 2026-12-27). The first leads with
the state's own glyph in the host's colour, the number in the meta ink and the
title, cut at its end; the second says the state in a word in that colour, the
place in a stack and its parent, the review, the checks, and at its end the
added and removed lines and the next action. The states are the host's: open
green, draft grey, merged purple, closed red, and **Queued** in amber with the
merge queue's glyph for one in the queue. An auto-merging one keeps the open
glyph and reads **Merges when ready**. The second line breaks when the panel is
narrow rather than lose a word. What a row's own button says is not said again:
one that offers **Merge** leaves out "Approved" and "Ready to merge", and one in
the queue leaves out its review. "No review" is only in the row's name.

An open or draft request shows one checks glyph and the result in words:
**Passing**, `2 failing`, or `1 of 54 running`. When individual runs are
available, this opens their popover. Without them, show passed/total in tabular
digits until all counted checks pass, excluding skipped, neutral and cancelled
checks. The whole row opens the request; the checks, the next action and the "…"
menu are controls of their own above it. The row's name says the state, the
checks, the counts and the lines in words, so colour is never the only sign. The host sends each of these facts only when its refresh
read it: the line counts and checks come with the list read, auto-merge with it
and with the single-pull-request read, and the merge queue from one read-only
GraphQL query per refreshed repository through the same `gh`, on the same
explicit or background refresh; that query reads the 100 most recently updated
open pull requests, so one in the queue beyond them reads as open. A snapshot from before a fact was recorded, a
pull request known only from a thread, and a failed queue read send nothing for
it, and an absent fact draws nothing (never a zero, never "0/0"). A merged or
closed pull request keeps its line counts and has no checks or merging state.
A side of a line count with nothing on it, here and on the Changes row, keeps
the muted ink: a red "−0" read as lines removed.
Pressing a row
opens that pull request as a tab of the thread's pane, named by its number
(#917), drawn with the Pull requests page's reading view (Summary, Changes and
Timeline, the status column, Merge with its method and confirmation); its More
actions menu ends with **Unlink from thread**, which journals the
person's unlink on the thread: the thread stops listing the pull request and
stops being one of its linked threads (for babysitting and line notes too)
until the thread touches it again, whatever the branch or an earlier
operation said, and across a repository rename. The thread keeps its newest 50
unlinks; an older one lapses. The page says when the unlink is done or why it
was refused. Only a person may unlink (maintainer decision,
2026-11-24), at a window on this computer or on a device they paired at Full; a
routine, an agent grant, a device paired at a narrower level and an unproved device are refused (maintainer decision, 2026-11-25). A "…" menu beside the row (More for pull request
#N), shown on hover and keyboard focus and always on touch, offers Open on
GitHub and Copy link. The list is the host's cached reading: opening the card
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
The Project's own open pull requests stay under Delivery (maintainer request,
2026-11-16).
**The thread's issues.** Under its pull requests come
the issues the thread is linked to, then every other GitHub and Linear issue its
tool calls created, commented on, edited, closed or reopened, open ones first,
then finished ones (closed, done, canceled), each newest first. The row is the
pull request's two lines: the host's issue glyph (an open circle in green, a
checked one in purple once completed, a struck one in grey when it was not
planned), up to two lines of title, then the state in its colour, the reference
(#3, ENG-991), the repository and **Linked**. An issue both linked and written
to is one row. Past five the rest fold as pull requests do.
A link holds no title or state, so the window asks the connected tracker for
each linked issue, at most ten, through the same reading the chips in a message
use, when the card opens and again after a tool call wrote to an issue
(maintainer request, 2026-12-27; the count behind a **Linked issues** row said
neither what they were nor how they stood). Until it answers, and where no
tracker is connected, the row says the reference alone. An issue on another
GitHub host is never asked for on github.com. The others say what the latest
call reported and ask nothing. A linked row's "…" menu holds **Linked issues…**,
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

The Browser's toolbar is the panel's 42px tool row, below the tool tabs. It never wraps. Back,
forward and reload sit in a single 90×28px group, with a short divider before
reload. Navigation and trailing icons are 28px, rest on the toolbar ground and
pick up a wash on interaction. The address field is the shared field at the
toolbar's 28px with the field radius and a visible focus edge: a 30px pill and a
32px Private beside 28px buttons drew three heights in one row, and the other
tools' fields are not pills. It
uses the available width between 120px and 720px. Its connection mark
appears only with a page. Empty, its placeholder shortens to **Address** below
328px. After the field, in this order and each only when
it applies: **Stop recording** while the person records the page, a **status** icon (who may use the page, who holds it, how long it
idles, or that the agent cannot use it, as its name and tooltip; a person's mark while a
person holds or drives the page or the agent cannot use it, the agent's otherwise, and a
spinner while the page loads), **Take over** or **Hand back**, the
extensions button (when an extension is on in the page's profile), **New
page** (a +, in the side panel while the Browser holds one started page and so
draws no page row), the
**profile** icon, a menu button named for the page's profile that also imports
cookies into a stored profile and signs out of one (see
[Cookie import](browser-profiles.md#cookie-import)), and the button for **two
pages side by side** (see **The Browser's pages**). While the agent uses the
page the toolbar draws neither the status icon nor Take over: with one page open
a line under it says "The agent is using this page", names the profile when it
is not Private, and holds **Take over** in words; with several, the agent's mark
stands on the page's own tab. Said in the toolbar as well, one fact stood in
two places as two small icons. The status icon is not drawn at rest; the availability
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
icon names its profile (Private, Project, Personal or a named account) beside
itself in the meta ink and extra-small size the dock's cards use, so a page's
profile is named at rest as it is everywhere else; a bare eye-off glyph for
Private said nothing until hovered (2026-12-18). The name shortens with an
ellipsis before the address gives up width, and the icon and tooltip stay. No
more than three icons trail the field besides the page buttons and More. When there
would be more, or
the address would otherwise be narrower than 120px, the left-most move into More
(Stop recording first, then status as a non-interactive first line, then Take
over, then the extensions, then New page or the button for two pages as an item
of the same name),
each counted at its own width (the extensions button grows a count while the
agent drives). New page takes its width and is not one of the three: it is the
way to a second page while no row is drawn, so it never pushes another icon out
by count, and neither does the button for two pages, which takes its place. When only the profile is left and the floor still fails, the
profile's choices, its cookie import and its sign-out move into More as well. Back, forward and
reload always stay. The toolbar has 8px side insets and 8px between groups.
Where the host refuses this window the thread's browser as a whole, the pane is the
shared [state of a tool that cannot open](../../DESIGN.md#toasts-and-notices)
alone, "This window can't use this thread's browser" with the likely reasons, and no
toolbar: an address field over it invited an address that could go nowhere. A refusal
about one page keeps the toolbar and says in a person's words whose page it is
("This page is open in another window.").
With no page open the row is the history buttons, the
empty field and the profile icon. The page below is a start page: a column of
at most 720px, centred in the pane, with recent pages first and then running
local servers when available, each a tile of the page's own icon on a square,
its name and where it is. Tiles stand two or three beside each other in a wide
panel and one below another in a narrow one, on the quiet surface fill, so the
page is filled rather than a short list at the top of an empty pane (maintainer
decision, 2026-12-26). A server is named by what runs it and where
("vite · web"), with its address under the name; named by its folder alone,
three servers of one checkout all read "server". Where rows share the command
and the folder, only the port tells them apart, so the port is the name ("Port
47861") and what runs it and where is the line under it ("bun · server"), the
whole address in the row's tooltip: "bun · server on port 47861" over
"127.0.0.1:47861" said the port twice and nothing else apart. The host gives
the renderer a listener's process name, inferred framework, working folder,
Project label and port, never its command line or script. Recent pages pair a
title and address with the age at the trailing edge. With neither list the page centres **Start browser**.
Pressed before an address is entered it puts the caret in the address field and
opens nothing: an empty state's one action is never a dead, disabled button.
The address and start action both name
the visible note about thread isolation and who shares the page as their
accessible description. Opening the tool or a blank page starts no session.
A page that did not load says so in the notice row under the toolbar with its
address, the likely reason and **Try again** ("Nothing answered at
127.0.0.1:9. Check the address, or that its server is running.") for as long as
the page shows that failure, the tab shown again after another tool included.
The host's read of the page says only that an action failed, so the window
remembers which page's load failed, where it was going and the page it failed
on. Once the agent has moved that page on, a failure of its own keeps the
host's words: naming the person's old address there offered Try again on a
load nobody had just made.
A web pane draws no picture of the page before it under that row, and the
address field keeps what was written, never the Browser's own error page
address. An address written without a scheme is taken as `https`, except one on
this computer (`localhost`, a name under `.localhost`, `127.x.x.x`, `0.0.0.0`
or `[::1]`), which is taken as `http`: a server there rarely has a certificate.
A page the person stops leaves no address behind.

**Find on page.** **Find on page** in More, or ⌘/Ctrl+F with focus in the
Browser pane or in the page itself, opens one row between the toolbar and the
page, at the toolbar's
height, inset and hairline: the thread's find field ("Find on page", up to 512
characters), "n of m" or "No matches" as a polite live line, **Previous
match**, **Next match** and **Close find**. Reserve the count's width so
the controls stay put. At narrow widths or large text sizes the field takes
its own line. Typing searches the page in front and emptying the field ends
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

The Board is optional and shows active Work and Code threads. The two share
server-authoritative statuses and the reason the host gives for each. The view
draws them as lanes, a pure reading of status and reason in the domain policy
(`threadBoardGroup`), in this order (maintainer decision, 2026-12-23):

| Lane          | What it holds                                                     | Mark          |
| ------------- | ----------------------------------------------------------------- | ------------- |
| **Needs you** | Waits on an answer, a permission or a decision from the person    | question mark |
| **Working**   | A turn is under way                                               | spinner       |
| **Finished**  | Its latest turn came to an end and it is not settled yet          | check circle  |
| **Waiting**   | Waits on something that is not the person, such as a restart      | fading clock  |
| **Paused**    | Never ran, failed or was stopped, with nothing under way or asked | pause         |

A thread from before settling replaced Done can still carry the old completion
mark. While one does, a sixth lane, **Settled**, stands last and holds it.
Nothing new gets the mark, so without such a thread the lane is neither drawn
nor named, and settled threads are in the sidebar's Settled group. Running work
and a request put a thread in their own lane, whatever old mark it carries. The
host keeps its original status names for older clients: Ready, In progress,
Waiting and Done.

Until then the lanes were the four statuses. Waiting held a thread that asked
beside one that had simply finished, so it said nothing about either, and a
paused thread stood under Ready.

A lane with no thread in it is not drawn: an empty one took a fifth of the board
to say so. **Focus**, the default, names the empty ones in one line under the
lanes ("Empty Waiting · Paused"), at every width, with the page's own bottom
room under it. **All columns** draws all five
in the same order. The choice is **Columns** in the View menu, beside grouping
and Code's layout, so the page's head holds nothing but its title, its age and
Refresh. It applies only to the open status board, including
its narrow layout. Project grouping and Code's List layout keep their own
presentation. A board with no thread at all says so once and draws no lane.

The heading says once what the lane's cards share: a mark and tone from the
[state table](../../DESIGN.md#colour-roles-and-surfaces), the name, the count
and, where the name leaves something out, a quiet note ("Not settled yet"
under Finished, "On something else" under Waiting, "Ready for another message"
under Paused). A card adds only what is its own: what it asks, that it was cut
off, or that it is catching up after a restart. Missing Git facts alone never
imply a blocker or a finished turn.

A card keeps its place while the pointer rests on the board, and stands under
its new lane once it leaves. A finished card can be
[settled there](workspace.md#settling-a-finished-thread): **Settle** takes the
age's corner while the pointer or the focus is on the card, and stands at its
foot on a touch screen. The card then leaves at once, under the pointer too,
and a double click settles only the card it began on.

The lanes share the width evenly, each at least 240px and at most 440px, and
the row scrolls sideways when they do not fit. Side by side they run from the
toolbar to the foot of the page, whatever the window's height, and each scrolls
inside itself under its heading. A lane's foot fades over 24px while more cards
lie below and is clear once the lane fits or stands at its end. No lane has a
height of its own: a fixed cap cut a card in half over a blank page. When less
than 240px is left for the lanes the page scrolls. Under Project grouping, in
the List layout and where the lanes stack, the page scrolls and every group is as
tall as its cards. Search, Filter and View stay on one compact toolbar where space
allows, and **Refresh board** stands in the
[page header](../../DESIGN.md#page-shell) with the board's age. View holds
grouping, the columns and Code's layout, and
is a named button like Filter, since an unnamed sliders mark said nothing. Its popover sets the labels in one column and the controls in
the next, so both controls start at one x, inside a 12px inset. Filter opens under its button at every width and shifts along
the toolbar rather than leaving it; its status chips are the five lanes, a chosen one filled
and one left out its outline, and a lane left out is neither drawn nor named among the empty ones. A thread with an old
mark has no chip: it shows while every chip is chosen. Its chips, selects and Reset filters are all
28px, so Reset's words sit on the selects' line. The search is up to 20rem wide,
as on the page tables, and narrows to 10em before a button drops to a second line.

[Branch conflicts](workspace.md#boards-and-integrations) share one warning
row below the controls, with each pair shown once. Thread names and paths
wrap at narrow widths. Each pair has a **Preview branches** action and
closing the dialog returns focus to that action while it remains visible.

A narrow window stacks the lanes as a grouped list, and each thread keeps the
lane's card there (project, or **No Project**, and age, title, one line of status, the footer),
12px apart as in a lane.
Under a status heading, as in a status lane, the card's own status word is
said only to a screen reader, which the heading already says to everyone else;
the full row of facts, with its checkout, plan and review, is the
List layout's, chosen in View. From 56rem of width a List row says what the
thread asks beside the thread and not under it. There the provider is named rather than the
model's id (the id stays on hover), a stale read of something the row shows says
"Details may be out of date", the time is an age with the moment on hover, and what
the thread waits on is a meta line, not a framed box. A checkout is named only
when it is a worktree or on another machine, and a folder only when it is not the
Project's own: said on every row, neither told one row from another.

Working's mark turns while a thread in the lane executes. Lanes stand 12px apart
on the page. Under All columns an empty lane
says "No threads" in one quiet meta line under its heading, with no box. This is a
reading surface and cards cannot be dragged.

The card uses the in-page card fill (`--octant-card-surface`), the
[depth](../../DESIGN.md#depth) the person chose, a hairline, `--oct-radius-md` and 12px of padding, and takes
the row's hover wash over its whole shape under the pointer. On the page's card
token the cards stood darker than the page in dark and read as holes, and an
underlined title was the only sign of the pointer. The title takes no
underline of its own: the wash is the one sign. Its first line pairs the Project mark and name with the
age. The title leads into live activity (a turning arc and the latest subagent
line; nothing while none has reported, since the column says it works), or the [waiting request](workspace.md#boards-and-integrations).
Active runs, failing checks and linked pull request previews follow. The
pull request mark and number take the reported state colour independently
of checks. An unknown state stays neutral. The footer shows the named provider
glyph and, in Code, the branch and signed additions and deletions when the
tree changed. The list and thread retain checkout, plan and review detail.
Thread listing, pull-request snapshot and per-thread runtime reads overlap
where independent.

## Zen

Zen is a desk: the place to follow several threads at once, from any mode,
beside their terminals, a browser, a canvas and notes. No other surface mixes
modes; a split tree holds one. The account menu, the command palette and
Settings › Keybindings name it the Zen desk, and an empty space asks for
threads to put side by side, on an opaque dark card rather than frost, so it
reads over any picture. Zen is dark in both themes: it wears the person's theme
in its dark mode over a light window, menus and dialogs opened on it included,
and gives the window its own theme back as it closes. The desk's ground is a
night photo whichever theme the app wears, and in light, white windows and pale
sheets were the brightest things on it. The empty desk's sentence names
**Threads** and **Add**, so those two carry their names on the Navigator bar, as
Navigator does, and so does **Exit Zen**, because the way out should never be a
glyph to decode. Its calm ground, pictures and timer are how the
desk looks, not what it is for (maintainer decision, 2026-11-30). Every card is a window: its title bar moves it, every edge and
corner resizes it, the arrow keys nudge it and Alt with the arrows resizes it,
and it stays exactly where it was left. There is no pan or zoom; everything is
on the one screen, and a drag or a resize stops at its edge. A folded window is
resized in width alone and opens as high as it was (2026-12-28). A press that
slips by less than 4px is still a press.

A window smaller than the one the desk was arranged in squeezes it: the cards
come closer together by one share until all of them stand inside. Where that
would draw a conversation, a terminal or an artifact under 310 by 240px, or any
card under the 200 by 100px it can be stored at, the cards are tiled instead.
Both are drawn and not stored. The person's arrangement returns with the larger
window, and a move in the small one never replaces it (2026-12-28). A card moved
or sized on a squeezed desk is stored alone, at the place the same share gives it
in the arrangement and inside the arrangement's edges. The share is held while the
window keeps its size and the space its cards, so no other card shifts. A place
on a tiled desk belongs to that window: it is not stored, and it is kept, also
while Zen is closed, until the window's size or the space's cards change. The
arrow keys follow the same rules.

A new card neither squeezes nor tiles a desk that stands whole in its window
(2026-12-28). The host puts it below the last ones and knows no window, so its
place can run past the edge. The window then gives that card the nearest place
that stands whole inside, above the Navigator bar's row where the card is low
enough, and stores it, once. A person's own drag still stops at the window's
edge. The new card may stand over others, and steps 32px right and up where one
has its corner on that very spot. From the top right corner it goes back along the
top edge. No two cards then have one corner, but one can still be out of sight behind
the others until **Tidy**. No other card moves. On a desk arranged in a larger
window it keeps the place it came with, until the window has room for the others and
gives it one. A card already there when a window first draws the desk counts as
part of the arrangement.

A conversation that waits for an answer has the height to be answered in
(2026-12-28). On a tiled desk the rows of timers, notes, lists and links give
height, down to 154px, until every row with a conversation has 360px, room for an
ordinary request. A higher request takes what it lacks from the other rows: from
those light ones down to 100px, then from terminals and artifacts down to 154px,
then from other conversations down to 178px and only as much as its answers need. A
squeezed desk is tiled where its tiles show more of what waits. The heights stay
once a request is answered, so nothing moves under the pointer that answered it,
unless that gives another request room for its answers. A card the person has
placed on a tiled desk holds them all, also what a request was given while that
card was being dragged. A desk drawn whole is the person's own, and no request
lays it out again.

In the card the request comes before the rest of its thread. The conversation
gives way first, then the composer, though never while a message is being written
in it, and folding the request brings both back. Options or a plan higher than the
room for them scroll, and end in the middle of a line, since a cut between two
reads as the end. Where the question and its answers do not fit, one line in the
request's place says what is asked and opens the thread: nobody answers what they
cannot read. At 760 by 800px a request had stood in a strip 23px high with its
answers out of view. A timer too low for its keys has them beside the clock.

A message is being written while the caret is in the composer and the composer holds
something a person put there: words, a pill or an attachment. An empty field holds no
request back (2026-12-28). A dictation is a message being written wherever the caret is,
because a microphone that records is never out of sight, and so is a composer with one
of its menus open, because the menu stands on it. A menu, a dialog or the command
palette over the desk has the caret on loan and gives it back, so a message stands there
as it closes, also when the request came meanwhile. Nor is a message left by a control
that drops the caret, as the **+** does while it takes in a chosen file, and a file as
it is taken out (2026-12-29). The caret of a field that gives way waits on the card's
own content, where a key answers nothing, sends nothing and moves nothing, or with the
dialog that has it. It is in the field again when the composer is back, once the request
is answered or folded, unless the person has gone elsewhere on the desk. A thread takes
no caret as its card opens: with several on the desk the last one had it, and its
request stood as one line over an empty field.

**Tidy**, top right, re-tiles every window in reading order into the room the
surface has, and that becomes the arrangement. Its tiles are the ones a small
window draws by itself: by the same heights, and in columns of 310px or more
(2026-12-28). It leaves the spaces bar and the Navigator bar their own edges; the
column count follows the window count, drops when the area is too narrow for
those columns, and rises where the rows would run past its foot, down to columns
of 200px. Where that still leaves too many rows, the windows stand 8px apart and
not 16 (2026-12-28). All twenty a space can hold then stand inside the smallest
window, 900 by 600px, none over another; past sixteen, the last row there reaches
under the Navigator bar. A request in the middle of that row is read once its card
is moved up. While the browser window is open its side of the desk is left to it,
since its page lies over every card, unless the room beside it cannot hold them all. A space that has never been arranged is tiled the same way once, when
it opens, and that tiling is written down as each window's own geometry, so
nothing jumps when a person first drags one.

A window's title bar is one 42px line: a mark, its name, what places it, and one
×. Nothing brings back what a person wrote, so × asks first on notes with words
in them and on a checklist with items, and a space's × asks unless that space is
in front and empty. A thread's mark is its Project's, whose tooltip says the computer, the mode
and the Project; any other window's is its kind. At the line's end a thread
names the model that answers and how long ago it moved, and a checklist how far
it has come ("2 of 4"). Minimize is offered beside the × under the pointer or
the keyboard, and always on a window that is folded. The corner handle shows a
small bracket on hover so a person can tell windows resize. A live thread and a
terminal fill their window with no second inset. Windows are panes of the page's
dark colour with a little of the blurred ground coming through
([DESIGN.md](../../DESIGN.md)); reduced transparency or
increased contrast turns them opaque. A new space stands on a first-party picture rather than
a flat colour, and a space still carrying the old flat default is shown on that
picture too. Add terminal and Add browser list the threads they can open in,
the focused card's first: a terminal runs in a Code thread's checkout and a
browser in a Work or Code thread's browsing context, under that thread's
authority. The browser is a window too; it wears the same title bar, named
Browser with its thread, moves by it and resizes from the edges away from its
anchor, for the session. It opens on the cards' own top line. Minimized, it is a key
named **Browser** beside **Tidy**, clear of every card.

A thread on the desk works as it does in a pane, whichever Project it belongs
to. While the desk is in front of a window, the host counts every thread on the
space it shows as shown by that window: its thread cards, its terminal cards
and the thread whose browser is docked beside them. A minimized card, and one
paused out of view, still stands on the desk. The host reads each thread's
Project from the thread's own record. Leaving the desk, removing the card,
showing another space and switching Zen off each end that reach, and a space
that is not in front reaches nothing. It reaches no further than a pane does: a
turn still acts only on its own Project, a Project that is no longer active is
refused, and a paired device gains nothing from a desk. Rationale: a Code
card whose Project no pane showed said "Thread unavailable" on the one surface
made for following threads of several Projects together. A window draws the
desk only once the host has recorded it as open, because a card reads its
thread at once. A closed window has no desk in front of it. A window that shows
its workspace makes sure the host has the desk closed: after it closed with the
desk open and started again, after Zen was switched off over an open desk, and
after an exit the host refused. It tries a few times, with longer waits, while
the host does not answer. The desk's thread list also offers a Code
thread whose folder nobody has checked since the host started; opening the
thread checks it. A thread whose folder is known to be gone stays off the list.

A live card draws what its thread waits with, in the stack a pane draws it in
and answered over the same connections: a tool of an extension, a site the
browser wants to open, an automation or a change to Project memory the agent
proposes, an image or another offer, what Octant's own agent or one of its
subagents asks, and what a coordinator's worker asked its person (2026-12-28; a
thread that waited for one of these looked busy on the desk). The card is lent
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

A card that is paused or folded draws no request, so it says that its thread
waits (2026-12-28; of five threads that waited, two read "Paused while other
cards are streaming"). In its title line the state's word, **Needs you**, stands
in the model's place, with the mark of what is asked and in the colour it has in
the sidebar. A small window leaves the age out, and the smallest keeps the mark
alone, so the thread's name has its room. A paused card reads "This thread is
waiting for your answer." and not why it is paused, on the request's one line,
and a press on it opens the thread. A press beside the line selects the card. A
live card draws the request itself and has neither. What waits does not change
which cards are live. The desk is told by what the window knows already: the
sidebar's marks, and the host's list of what waits, which the window reads once
more as the desk opens, closes or changes its threads and never on a timer. The
Inbox behind the desk keeps its rows meanwhile, and an answer half written in one.
A closed desk is told nothing. A wait that neither holds gives no mark: one past
the list's first 128, a proposal, an offer, a tool's request or a site's that
another window is to answer, what a subagent of a text conversation asks, and what
stays in the thread's own pane.
A decision that a finished turn left gives none either, as nothing waits for it.

A low window gives its few lines to the conversation: the thread's own menu stands
over the first line, the last line ends close over the composer, and under 240px the
line with the model and the time gives way, so a card always shows some of the answer.
A low list starts close under its title bar, and a low link has its button beside the
address.

Navigator's sheet lists what needs the person in three lines each: the thread's name,
what it asks, cut to one line, and its Project with the age. A thread already on the
desk says **On desk** where the others offer **Pin**.

The small windows say only what a person put in them. Notes are the note, and a
checklist is its lines behind the to-do's round tick, a done one in the quiet
ink, with the next line written under the last. Moving and removing a line are
offered under the pointer or the keyboard, with Alt and the arrows as well.
Neither says "Saved": only a save that failed is worth a line. A link card is
named by its label or its site, says the address it goes to and offers **Open
link**; a YouTube address also plays in the card. A field that does not hold a web
address keeps what was written and says what to write; a site written without
`https://` is read with it. A card's body fades at the edge it continues past. A
timer is its clock in large bold figures over Pause or Start, and Reset once it
has run; it says its state in words when it is complete, and to a screen reader
always.

Zen's own chrome is one dock and one sheet. The dock is a row of keys, each
named to assistive technology: Threads, Add, Navigator, Appearance, Hide, and
Exit Zen after a divider. Appearance and Hide are glyphs alone and are named in a
tooltip too; a key that shows its name has none, since Threads' tooltip only
said it again. The folded dock shows Show Navigator bar as a glyph and Exit Zen
in words. **Tidy** and a space's name stand in the same material at the top; a
space's × is offered over its name under the pointer or the keyboard.

Threads, Add, Navigator and Appearance open in one place, at the desk's left
edge beside the dock, 400px wide, under one head with one ×. A sheet stands on the
dock's own line (above the dock in a window under 1320px) and grows up from it, so
it comes out next to the key that opened it (maintainer decision, 2026-12-27; it
hung from the top corner before).
One is open at a time: opening another takes its place, and pressing the key of
the open one closes it. A sheet is as tall as what it holds up to the spaces bar and
scrolls under its head. On a wall the cards stand beside it; in a window under
880px wide it would leave them less than 432px, so the wall keeps the whole
width and the sheet lies over it. In the middle of the desk, a sheet covered the
windows it was opened for, and four sheets in three places each had to be looked
for.

The Threads sheet lists threads in the rows every list page uses: the Project's
mark, the thread's name over its Project, mode and model (in words, with the id
in its tooltip), and its age; the whole row pins it. A thread already on the
space says **On desk** in the age's place, and its row brings that window forward
instead of pinning a second one. It names a thread's
lifecycle only when it is not active: "Active" on every row read beside the
sidebar's "Working" as a claim about the turn. Asking the Navigator lives
in the Navigator sheet, which shows the conversation as a thread under the
same waiting and in-progress lines the popover shows, and says in one line
whether it can change the desk. Putting
something on the desk is one destination, not two: the Add sheet shows each
kind of window as a tile (Thread, Terminal, Browser, Notes, Checklist) and the
two that take a value, a timer's minutes and a link, as one line each. The
Appearance sheet reads
Look (**Dim background**, one dial that darkens every ground; **Window
opacity**, how solid the windows are; and the picture's fit),
Effect (Off, Pixelate, or Dither, with pixel size and tones), then Background
as one grid of pictures that opens on App background and Your picture. Pixelate
and Dither print a picture ground at one canvas pixel per cell and upscale it
without smoothing; dither quantizes each cell through the same ordered
threshold as the application ground. They print pictures only; the app ground
keeps its own dither in Settings. Escape closes the open sheet and only leaves
Zen when none is open. Pinning and adding a timer show no notice: the card that
arrives says the same thing, and the notice landed on top of it. What a person
does need to read stands beside the space names, where no window is, under them
in a narrow window, with its own **Dismiss**. A press on a window that stands
behind another acts on that first press.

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
separately. A signed-out host has one notice: a line that names the host with
**Retry** at its end, a sentence that says what to do, and the sign-in command
in a well with **Copy command** as the button at its end.
In the pull request list and repository settings, show a host only where
the same owner and repository name occur on different hosts.
Copying never executes the command. Retry
refreshes the list in its existing scope, only the thread's Project in the
dock. Other hosts' results remain available. Stale cached data is visibly stale
and includes the date and time of the last successful refresh when known.
Provider usage follows the same
provider-neutral context/limit model and preserves unavailable values.

The Issues header stays in view above the list and reader, in the
[page header](../../DESIGN.md#page-shell)'s order: the title, a searchable
repository chooser, then the age of the last successful
list read with **Refresh issues**. The age gives way first in a narrow window. The chooser
offers All repositories when the host has recent repositories, then the real
catalogue with folders, a check beside the choice, search, paste, paging and
access details. With no recent repository, the page asks for a choice. A new
view starts on the current Project's repository if it is recent, otherwise on
all recent repositories. The 384px list keeps its count, Sort, search, state
chips and shared rows. Below 760px the selected issue takes the list's place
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
repository leaves the others readable. Across repositories the newest 20 from each arrive as each read ends,
up to four reads at a time, with progress and any refusals shown. A temporary
failure leaves previous rows marked stale. Access loss drops the affected
content. A change of host connection, observed GitHub account, grants, plugin
availability, mode, Project or Project repository discards the view. Late
answers from an earlier scope or selection cannot replace the current one.
No issue text or search history is written to storage.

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

The issue reader is one centred column up to 840px wide. The state glyph and
word, repository and issue number share a line with **Start a thread**, the
reader's one primary button, which
opens a Code draft with the issue attached as its Create from context. The
title wraps at 37ch above the author, update age and labels. A hairline
separates those facts from the description. Comments are quiet rows with
author and age.

Issues and Pull requests align their list titles, search fields and filters.
At larger interface sizes, keep the search hint short enough for the list.
Let the actions and row metadata wrap. On the selected row, the author and
age use secondary ink with 20% primary ink to keep at least 4.5:1 contrast
on both selection fills across the built-in presets.
Both readers share the lifecycle pill's height and padding and a semibold
page title. At the default UI size the title is 22px on 27px, paragraphs
and lists 15px on 24px within 68ch, and section headings 17px on 23px.
Read-only task boxes replace the list marker, line up with the first line and
show a distinct tick when complete. Neighbouring items are 6px apart. Tables
use 14px on 21px with stronger column headings and scroll horizontally inside
the reader; they are drawn as a thread's are, a hairline under each row and a
firmer one under the head, with no rim and no filled head row. Type follows
the person's UI size.

Issues, Linear and Pull requests say when the list last refreshed in the
header before its Refresh ("Updated 6m ago", or "Last refresh
failed"), never in the list. Refresh stays at every width; only a page too
narrow for the words lets them step aside. Like Projects, To-dos and Board, these
headers draw no rule under themselves. Pull requests has the repository choice
under its title, where Issues and Linear have theirs, and **Saved views** in words,
one **…** menu holding the repositories' settings and **Babysit pull requests** as
the header's actions.
What shapes the list stands on one toolbar row over it, the same on all three
pages (maintainer decision, 2026-12-27): the search, then **Filter** and **Sort**
as words, each where the page has it. The quick choices stand on the line under
that, with the list's count while it says more than they do. Linear's team, state, assignee and Project are groups
of its one **Filter** menu; as four selects over the list they took two rows and
said "All" four times. No bare icon stands beside the title or over the list, the
side panel's list included: four icons there read as one unlabelled cluster, and
two left alone still had to be hovered to be told apart. The list column is 384px
and takes 26% of a wider page, at most 560px; the text beside it keeps its 68ch
and stands up to 96px in from the line between them. Issues, Linear and Pull requests are one list page: the list column with its
search and filters always stays, an empty list says so once in that column,
and the reader shows "Select an issue to read it" only beside rows to select;
an empty Linear workspace dropped the whole column while empty Issues kept it,
and both drew a second empty state in the reader. A list that cannot be read
shows one notice in the list column: the warning mark at the start, a heading
("Issues unavailable"), one sentence and one Retry, the same on GitHub and
Linear. Over rows from an earlier read it spans the whole list column, with
no indent under its mark: the heading after the mark with Retry at its end,
then what went wrong and when to try again ("GitHub reported a rate limit.
Try again in 15 minutes.") and "Showing what was loaded 12 minutes ago", so
old rows are not taken for current. Each of those two sentences breaks as a
whole: they share a line where the column allows and stand on two in the
narrow column, so the notice is at most three lines. In a column under 250px
the heading, sentence and age wrapped to four lines under a 36px indent, and
with the reason only in the heading's tooltip a rate limit read as a Retry to
press at once. Linear keeps the rows it last read under the notice as Issues
does, when the failed read asked for the same list. Its Retry is the outline
button every Retry beside a failure wears. Refreshing the Linear list keeps
the issue being read open, since it is the same list read again; another
search, filter or workspace is another list and closes it, and a read that no
longer lists the open issue closes the reader too: an emptied list once stood
beside an issue it did not hold. An issue that cannot be read shows the
reader's one line, centred where "Select an issue to read it" stands, with the
warning mark, "Issue unavailable", the reason and its own Retry: Refresh
closed the open issue, and a failed read could only be asked again by choosing
another row and coming back. A failure is said once: when the list and the
issue opened from its kept rows both fail, the reader holds the one notice and
its Retry reads both again; two blocks said "unavailable" with two Retry
buttons. A Linear row leads with the state's glyph and names the state in its
line's ink; the reader's header names it in a neutral chip. The glyph is green
for what somebody has started, purple for what is done and quiet for the rest,
and the identifier keeps the one meta ink.
A list left with no rows clears the reader to its empty state. An empty Issues
list says what it holds under its title ("Issues opened in this repository
are listed here."), as Linear's does, and a search or filter that matches
nothing on either says "No issues match." with **Clear search** (or **Clear
filters**) as a link. The issue being read wears the selected wash the pull
request list uses, and a label is an ink wash: in dark the selection fill and
the labels' control fill stood level with or darker than the page. Every attention chip
on a pull request row carries a glyph, Conflicts included.

Each pull request has one hover and selection surface. Its state glyph,
medium title and number share the full width, with up to two lines for the
title on the page and one in the dock. The title uses 14px on 19px at the
default size, the number aligns with its first line and metadata uses 13px.
The repository, author, age and any
link and stack marks follow. Controls take the bottom line, with checks and
any separate blocker at the start and Pin, watch and More at the end where
available. They wrap before clipping. Pin, watch and More are 28px row actions. An
open row nothing else marks shows its checks there as a quiet chip ("No
checks" when none reported), so a draft is as tall as the rows beside it. While
a search narrows the list its count keeps the total and adds how many match
("5 pull requests · none match"): "0 pull requests" read as a Project with none. Inactive actions appear on hover,
keyboard focus or selection and stay visible on touch and narrow layouts.
A pinned request or active watch keeps its mark. A checks popover replaces
the corresponding status, including the success mark. Checks have their own
success, progress and error marks, independent of the lifecycle glyph and
number. Without individual
runs a passing summary reads **Checks passing**, the word the filter, the
row's tooltip, the Environment pane's pull request table and "Checks failing"
and "Checks pending" use; the chip and the table said "passed" where the filter
said "passing". The status, branches and
stack position remain available on hover and to the keyboard. Rows carry no avatar or folder mark and
the filter has no Labels submenu or Closed and Merged status, because the
snapshot holds no avatar, label or closed pull request. Grouping by repository gives each group a slim header with a "..." menu holding
Auto-refresh, Agents may merge, Agents may push to the default branch,
Agents may comment on pull requests and Refresh on GitHub. A GitLab Project's
menu holds Agents may merge, Agents may comment on merge requests and
Refresh. A Project on neither supported forge is
one notice at the foot, never an empty block. Where agents may merge is on, the
group shows a quiet chip and the Repository settings button says so in its
name and tooltip; a dot on its "…" read as a stray mark over the glyph. The
Issues place uses the same row, group head and Sort menu. **Babysit pull
requests**, a 28px outline button in the header (its "Babysit multiple…" read
as a cut label), opens
with every listed request that has a linked thread ticked, so Start names how
many it will watch. The dock packs its search,
freshness and rows at the top of its scroll area in the same row anatomy, one
flat list with no menus.

Pull-request state is one shared mapping (`code/pullRequestState.ts`: state to
glyph, words and token) used by the review panes, the lists, the chips and the
Inbox's GitHub rows. Open is green (`--oct-pr-open`) with the pull-request
glyph, merged purple (`--oct-pr-merged`) with the merge glyph, closed red
(`--oct-pr-closed`) with the closed glyph, draft grey (`--oct-pr-draft`) with
the draft glyph; links are blue (`--oct-link`). A pull request's own page leads
with a tab and action bar above the scrolling content. Summary, Changes,
Timeline and Guide have subtle counts. Actions wrap as a group when the bar
runs out of room. On Summary the checks and Merge split button live in Merge
status. On the other tabs they sit in the bar. Below it, the scrollable editorial canvas
opens with a 24px tinted state capsule (`14%` semantic fill), the `repository #number`
link to GitHub, the shared page title, and a metadata strip carrying
a 20px initial avatar at the default size, the author and relative age,
inline mono branch names (`head → base`), and tabular diff stats
(`N files +added −removed`). The
initial, tabs and action labels grow with the interface text. When a status
label and value no longer fit side by side, the value sits below its label.
Markdown in descriptions, reviews, and comments strips HTML comments, normalizes line breaks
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

In a narrow Summary, a fresh, mergeable request with complete passing checks
and approvals from every reviewer can show its status facts in one wrapping
row. Failures, missing reviews, stale or loading data and an active merge keep
the expanded status. The split button names the selected method and keeps
both halves aligned as the label changes. Its menu aligns to the outside edge.
Both the menu and inline confirmation show the head and target branches.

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
sidebar hover card row, Home row, Pull requests list row, Environment row,
inline thread mention chip, and pull request page header uses one shared
`OctantContextMenu` right-click menu (and matching `…` menu where shown) with up
to six items in fixed order (maintainer decision, 2026-12-06):

1. **Open in side panel** (opens or focuses the pull request's own `#N` side-panel tab).
2. **Open as a tab** (opens a standalone `code-pr` content tab in the workspace, with or without a thread in view).
3. **Open in Browser** (disabled only in Chat; enabled in Code, Work, Home, and Pull requests).
4. **Open in system browser**.
5. Separator, then **Copy link**.
6. **Unlink from thread** (only when a thread is in view and linked to that pull request).

A request's own page and its Review pane use the same menu. What only that page can do
(**Refresh**, **Close** or **Reopen**) stands between Copy link and Unlink, so Unlink is
last everywhere. A GitLab merge request, which opens nowhere else in Octant, offers
**Open on GitLab** there and what its page can do, in the same menu.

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

In prose and tables the glyph, identifier and state word share the item's
lifecycle colour, including in the hover card. Open is green, merged or
completed purple, closed red, and draft, unknown, cancelled, duplicate or
not planned neutral. A resolved issue keeps its existing label and uses the
closure reason or workflow type when the tracker already returned it. The
glyph sits alongside the identifier on the text baseline. Hover and keyboard
focus open the same preview with a stable width for the wrapping title.
Checks and reviews have separate labels and colours below it. An open request with failing checks
keeps its green number and shows the failure in red.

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
with no separate Checks tab. The Description fold's label is the section's
heading, 15px/600 in the reading ink, and a heading inside the description is
14px/600, so no content outranks the fold that holds it. The **Ask about #N**
bar sits in a strip under the reader's scroller rather than over it: the
scroller ends where the strip starts and fades at its foot, so at first view no
row, switch or icon is behind the bar or shows round its ends.

## Git history in Review

History uses the existing interface face and monospace identifiers, semantic
text/status tokens, and shared `OctantInput`, `OctantSelectField`,
`OctantToggleGroup`, and `OctantButton` controls. One toolbar row at the pane header's height holds the
search field (it takes the width; Enter searches, emptying it returns the whole
history), the branch as a compact select and a Refresh icon button; one 28px
status line follows ("13 commits · main"). A semantic commit table owns
its vertical scroller and virtualizes fixed-height 40px rows of two columns: the
graph, whose first lane starts on the pane's 12px inset, and the commit as two
lines, the subject cut with an ellipsis over one meta line (refs as small outlined
labels, author, date, SHA; a pane under 360px keeps the refs and the date). Long refs give way before
the author, date and SHA, and the branches Octant makes for its own work are not
listed among a row's refs, nor is a remote's own pointer to its default branch. The whole row opens the commit. Three stacked rows of controls took 190px before the first commit, and
a subject was clipped mid-word (measured 2026-11-15).

A row opens an immutable commit comparison inside Review. It reads the subject first,
then the author, the date and the SHA, then what changed and against which parent; the
layout and Ignore whitespace stand in one toolbar over the diff. Back restores the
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
working tree, two icon buttons with tooltips: the More review actions menu
(Unified or Side by side, Ignore whitespace, Select Git hunks, Reset) and a
refresh that re-reads the comparison, findings and checks. Refresh is the one
bare icon everyone knows; hunk selection is occasional, so it is a worded row of
the menu rather than a third unnamed glyph (2026-12-18). A row of their own
under the bar held four icons at its right end and nothing else. Where no pane bar hosts them (the bottom panel) they end the status line;
a 36px toolbar row of their own held a lone "⋯" over an empty bar (2026-11-29).
A status line at least the bar's height follows: "N files changed · +a −d" at the left, then
"· N new files not shown" when Git counts new files the diff leaves out (Git
and Environment count them, so the line says so rather than disagreeing), and, at
the right, the recorded checks ("No tests run") and the findings still open ("No
open findings"; a resolved or dismissed comment asks for nothing more) as quiet meta
text with icons, then an info icon whose tooltip carries
the scope sentences (checkout changes only; extra Project folders are not
included; local only, GitHub review mutation unavailable). No paragraph states
an empty result: a "Findings" header with how many are open appears only when findings
exist. A finding says that the code changed since only when its own file did, and only
while it is open. In the side panel a lone changed file is named once, in its sticky
header, with no list row above it saying the same. The changed files are a list of rows (status letter M, A, D or R in the
diff tokens, the folder muted and the name strong, the counts at the right) that
takes the diff to that file: a 240px left column when the pane is at least 840px
wide, a short scrolling list above the diffs when narrower (at 760px the column
squeezed the diff), also in Side by side, which shows one file at a time. In both the list and diff headings the folder gives way
first, cut from its start ("…composer/"), and leaves the row when only a few
letters of it would fit. If the name alone is too long, its
ending stays visible, including suffixes such as `.test.tsx`. The list keeps
counts outside the shortened path and shows the full path on hover or
keyboard focus. The
folder keeps its own order (a dot-folder's leading dot stays where it is:
`.config/` drew as `config/.`). A file's header names its change in the words the
Git list's tooltips use (New, Changed, Deleted, Renamed), so a file's state has
one name in the list and in the diff under it, and its mode only when it matters
(Executable, Symlink, Submodule, Made executable, No longer executable), never
git's text: a new file read "new mode 100644 added". Diffs run edge to
edge of the pane, each file under a sticky header at least 28px high. Below
500px the unified header puts the path above the change and actions: the wide
row needs about that much, and between 400 and 500px Discard wrapped alone.
Where the marks do not fit beside the counts they take a second status line
with their words; nothing is cut and no mark folds to a bare glyph (in the
360px sheet the counts were cut and the marks read as unnamed icons,
2026-12-18). **Commit** stays at the end of the first line. A file's header ends with its own "…" menu: Continue on phone
waits there at every width, and below 500px Attribute lines joins it, so the
change, Open and Discard keep one row under the path (Discard was left alone
on a second row in the sheet). The header's buttons (Open, Attribute lines,
Discard, the "…" menu, Provider checkpoint) are the ordinary 28px row actions,
as every header's controls are. Hunks use the existing diff
colours and line numbers in meta ink. An added and a removed line are tinted
with one strength of their own diff inks (13% in light, 20% in dark), so the
pair weighs the same in both themes; on the general success and danger washes an
added line read about twice as heavy as a removed one in the light theme, and at
13% in dark an added line stood hardly apart from the ground. In unified diffs adjacent
removed and added lines in the same hunk pair in order. Stronger emphasis
marks changed tokens within each pair, retaining the signs, line numbers and
original text. Code wears the colours it has in Files, in Unified as in Side by side.
Long lines wrap at every width, preserving indentation and the original line numbers.
Between two parts of a file a line says how many unchanged lines are left out, in both
layouts. Every
visual line in Review, a commit and a pull request's diff uses the same leading,
`--oct-line-diff` (the body leading on the 12px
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
small card at its foot, above the profile row where one shows. It has three
lines: "New in Octant" in the accent text ink, the notes' first line as a strong
headline, and how many changes the notes list ("5 changes", or "See what's new"
for notes without a list) with an arrow. The accent glows from the card's lower
corner, where a large Octant aperture is cut off by its edges. Pressing the card
anywhere opens the notes dialog; a "Dismiss" icon button sits top right. It
shows no version and no summary (maintainer decision, 2026-12-27: a picture band
with a cut-off paragraph under it was twice as tall and said less). Either
answer acknowledges
the update, so the card shows once. Octant remembers which notes were
acknowledged as well as the version, and an update that brings the same notes
shows no card: "New" over words already read taught people to dismiss it. A
release that announces something therefore changes its notes too. The collapsed icon rail never draws the
card and does not acknowledge it; it waits for the sidebar to open. A browser
or remote client has no card.

The notes dialog (from the card, an announcement or General › Updates) shows
the version and the notes' first line, the release's name, on one secondary
line 4px under the title ("Octant 0.2.0 · Canvas comments"), then 16px to the
rest of the notes: lines that start with a list mark are a list of what
changed, other lines paragraphs. A grey footnote under them says the notes come
with Octant and reading them contacts no network, and an outline Close stands
16px under it, as in every dialog. The name once stood as a second bold
heading under the title, every gap was 12px, and the sentence about how notes
arrive stood among the release's own words, so the dialog read as five loose
lines. The notes are the release's own text and are never fetched.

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

A short tour of three cards points at the real controls. A card
stands beside the control with a 2px ring in the accent around it (with a soft
glow of the accent outside it, the spotlight), and nothing else on the page is
dimmed. The card has one 1px hairline and the 16px floating corner, and a
title in the dialog-part role (15/600; at 20/500 it read lighter than a heading
yet louder than the card); its picture band is about two fifths of its height, on a
flat ground tinted with the accent. The card is a floating surface (the shared recipe in
`components.css`, 336px wide) at `--oct-z-floating`: over the page, under a
notice or a menu. It holds a picture of the feature, a label ("2 of 3 · Threads"
in the accent text colour), a title, one or two short lines, then at the
trailing edge an outlined Back (absent on the first step) and a filled Next (Done
on the last); as a ghost, Back read as bare text beside the outlined Back of first run
and every dialog. The label is the one place the step is said: a row of progress
dots at the foot said it a second time. Both buttons are
the shared button at its default 28px (the small step drew Next as a tight
pill); a Close button stands in the card's corner. The picture is a piece of the
interface at its real size with its own words in it, so what it shows can be found on
the page behind, and it follows the theme in both schemes. The card
never covers the control it points at (with its ring), the account row, the
start screen's question, the composer (at 900 the Projects card lay over the
composer's top row) or the line under it: on its
side of the control it slides along until it clears, above or below the
control it may also step out past a row that spans its side, and a side where
nothing clears is passed over. It stands 16px clear of the ring (the composer's card
sat 10px above it), and the list's card stands beside the sidebar, its top level
with the list's head, because below it the card covered the rows it explains. The
composer's card stands under the start screen's composer and the line of where
and how the thread runs, where the window is empty (above it the card covered the composer's notice, and slid aside it
covered the sidebar at 900), and above a thread's composer, which ends the pane.
The tools' card stands beside a side panel that shows its list of tools, since over
the panel it covered the tools it names.
A notice in the window's stack is kept clear the same way: the card moves off it,
and back when it goes. A request that waits for the person's answer is never
covered (2026-12-28: the composer's card lay over an approval and its answers):
the card stands above it, or beside it, or on any side with room, and in a low
window with a tall request the card gives up its picture and keeps its words.
It takes the desktop's dense float fill, so no text shows
through it.

| Step | Points at                                            | Says                                                                        |
| ---- | ---------------------------------------------------- | --------------------------------------------------------------------------- |
| 1    | The composer's box, without the queue held over it   | Write what you want done, then choose the Project, the agent and its access |
| 2    | The head of the thread list (or the rail's button)   | Each thread names its Project, and those at work gather at the foot         |
| 3    | The side panel's button in the thread's header       | Files, Review, Browser and Terminal open beside the thread                  |
| 3    | The account face or row, where no thread is open yet | Settings holds providers, look and feel, and permissions                    |

Three is enough: five cards introduced the New thread button and the Projects
heading, which name themselves, and the tools' card pointed at a row of buttons
the header no longer has.

A step whose control is not drawn (a hidden sidebar, a narrow window, a Chat
thread with no side panel) is skipped, and the label counts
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
setup completed the tour opens as soon as the window is quiet. **Skip setup**
leaves the tour entirely optional, including after a mode change or relaunch.
While the tour is due, **Take the tour** stands at the foot of New thread. After completion the automatic offer waits while a dialog or menu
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
since the controls it points at are under it (2026-12-28).

## Mode-specific utility chrome

An existing Chat thread offers [Decisions](decision-inbox.md) from the tool menu.
Chat admits the Agents dock when helpers exist, it was explicitly requested,
or its tab is retained; see the [workspace rule](workspace-tool-lifecycles.md#subagents). It also admits
the Tasks dock tool while the thread shows a task list, or while its tab is
retained, so the side panel's + can offer it; nothing opens it for the person
(maintainer decision, 2026-11-24). A Chat thread also admits a read-only Files
dock tab only when the person opens a file a reply cited; the `+` launcher never
offers an empty Files tab in Chat. A Chat thread's side panel shows for its
agents or an open tool, or when the toggle in its header asks for it, since the
panel's + is the only way to its tools. Chat has no bottom panel. With the dock
closed, the conversation uses the available workspace width. A Chat Canvas opens
as a content tab beside the thread (**Open artifact**). Work shares Code's quiet
transcript edge, and both keep Browser in the dock. Use
[Settle](workspace.md#thread-visibility-and-completion) to put a thread aside.
Work threads with a legacy Done mark offer **Reopen**.

## Shell edge cases

- The native window is transparent; the shell root paints its two grounds,
  so no column may leave its own opaque backing. Without Cover the
  sidebar, an application ground shown behind everything keeps to the stage while the
  sidebar shows; with the sidebar hidden it reaches the window's left edge, behind the
  rail ([Application ground](application-ground.md)).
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

The list's group headings align with their thread titles at the same content inset.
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
picker, `Mod+Shift+E` the effort picker (the model picker on its reasoning control),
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
The last row under any search is **Search messages for “<words>”**, which opens
the full search on the words typed: the palette finds a thread by its name, and
this is the way on when the words were said inside one.

While a Code thread is in view the palette lists **Find in repository** and
**Go to file** under Workspace. Each opens the same dialog as its chord
(`code-content-search`, `code-file-search`) for that thread's repository. Before
a search the dialog holds its field and one line of help, and is no taller than
that. Results are rows with the file's path and, for text, the matching line. A
search with no match says so in one sentence.

A scripted workflow's question is a row in **Needs you** titled "<workflow>
asks: <title>", with the mode and how long it has waited, and it opens the run.
Each of its choices that asks for no reason is a command of its own, "<choice>:
<workflow> asks: <title>", which answers it through the run's route. A choice
that asks for a reason has no command: it is reached through the row.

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
Settings › Editor & terminal › Terminal scrollback changes from 1,000 to
100,000 for this client ([Settings](settings.md#groups-and-pages)). The default
is about the 10 MB the terminal Octant follows keeps at ordinary widths; the
engine's own 1,000 lost the start of a build log before the build ended (maintainer
decision, 2026-12-07).

Inactive terminal tabs retain a readable secondary label. Where the starting
folder is known, the terminal shows it beside the keyboard exit hint below
the output. A restart in another folder takes precedence over the thread's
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
a slip, the way the terminal Octant follows asks, and is theirs to turn off
(maintainer decision, 2026-12-07).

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
`apps/web/src/checkout/scrollbarTreatment.ts`; the rules that shape and colour the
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
everywhere. The open model picker's commands compete only with each other. The thread
jumps `Mod+1` to `Mod+9` do not compete with the New thread Project list or the
open model picker, which take the same press first.

An action may have a second default for Windows and Linux, used there in place
of its Apple default; without one, the Apple default applies everywhere, and a
chord the person saved wins over either. Every action but the two effort steps,
next and previous thread on Windows and Linux, and the numbered thread jumps in
a browser has a default on every platform; those ship unbound (the effort steps
as in the reference product), and Settings shows them as "Not set" until the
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
next terminal. Both are remappable under Settings › Keybindings, send nothing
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
  Cancel is the default. The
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
  unchanged, including its session confirmation. The window's notices scroll
  within the space above this hint, clear of the rail footer and composer.
  A guarded quit question stands above the notices so each choice stays
  reachable. With no window open, the first
  press quits directly. Choosing Quit any other way (the pointer, VoiceOver or
  another accessibility press, keyboard navigation of the menu) skips the
  second-press guard, not the unsaved-edits check. Octant tells the ⌘Q key press
  apart by the Command key on the event that chose Quit, because Electron
  reports every choice that is not a mouse click as an accelerator; an
  accessibility press on Quit was held as a first ⌘Q, and the app seemed to
  ignore it (packaged app, 2026-12-16). A menu accelerator cannot tell a held
  key from a tap, so a double press stands in for hold-to-quit.
