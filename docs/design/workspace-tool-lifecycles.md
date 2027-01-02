# Workspace tool lifecycles

This specification owns the lifecycle behavior of workspace tools in the dock,
bottom panel, and panes—Git review and hunk selection, Browser, Terminals,
Tests, Debugger, Environment, Routines, and Subagents. Workspace navigation and
pane structure live in [Workspace](workspace.md); tool appearance and chrome
live in [Workspace presentation](workspace-presentation.md) and
[DESIGN.md](../../DESIGN.md).

## Decided

- The side panel shows one tool, or two side by side when the person splits it
  (2026-12-05).
- Tools open from the side panel, not from a row of buttons in the thread's
  header (2026-12-05).

## Tools and their rules

**Git hunks.** In Code Review, **Select Git hunks** opens separate **Index →
Working tree** and **HEAD → Index** comparisons. The selected hunk shows its
file and both line ranges before Stage, Unstage or Reverse. Selection always
uses exact whitespace, independently of the ordinary diff's display preference.
Reversal asks confirmation and changes only selected unstaged hunks; its
confirmation does not bypass ordinary approvals. Plan may inspect these
comparisons but cannot mutate. Unsupported binary, rename, conflict or
unavailable bytes are explicit. After applying, Review rereads the index and
working tree. Stale selections require a new comparison; captured run and Git
History views do not offer mutations. When a checkout thread has Plan access, its
read-only Git, Pull request, Terminal, and Tests panes offer **Change access**
with the Plan access notice. It opens the composer's Access menu so the person
can choose a level themselves; nothing switches automatically. The authority,
native preflight and writer rules are in [Architecture: bindings](../architecture.md#one-thread-and-its-bindings).

Thread utilities live in the side panel (the right dock) outside the split tree.
Every open tool is a tab in the panel's one tab bar: the Browser is one tab that
holds its pages, and every Terminal session is a tab of its own; [Side panel
tabs](workspace-presentation.md#side-panel-tabs) owns the bar, the pages, its +
menu, the split and the moves. A thread keeps its open tabs, the tab in front
and its split as window-local presentation in local storage: it grants nothing,
starts nothing, and the bottom panel never has one. Only the tabs on screen are
mounted; a tab behind them is not, while its shell or page keeps running on the
host. Each tab on screen resolves its own availability against the active pane,
and the panel still never shows another pane's content. A layout stored before
the tabs opens as tabs and loses none: every tool it held stays a tab in the
order it was opened, the tool in front stays in front, two columns side by side
become a split of the tool in front and the top of the other column, and a tool
that stood as a minimised card is an ordinary open tab.

A pane has one bar for its controls, and [One pane
bar](../../DESIGN.md#one-pane-bar) says what folds into its More menu and in
which order. State is the last thing to leave the bar, and then it is said whole
in that menu. A tool with nothing to put there has no bar.

The divider between the two sides of a split can be dragged. Escape abandons the
drag, a double click returns to an even split, and a focused divider takes the
arrow keys (Shift for a larger step, Home and End for the ends of its range), is
named for the two tools it sits between and reports its share as
`aria-valuenow`; the share is part of the window-local state. A native Browser
page stays in the window while the divider is held: it follows the divider live,
clear of the pointer so it never takes the drag, and it is placed at the final
bounds when the divider is let go. A tab is dragged only along the bar, so no
drag takes the page out of the window.

A menu, popover, toast or panel takes the page out of the window only while its
rectangle meets the page's, the rectangle it settles into rather than the one it
arrives at on its first frame; a dialog's or sheet's backdrop always does
(maintainer report, 2026-12-05). While an overlay holds it out, the pane shows
the page's last picture instead of an empty area: a display-only picture the
window asks its own host for (at most one every two seconds, refused to a window
or thread that does not own the page), taken as the page leaves and once shortly
after it first appears, so the first menu already has one to show. The page's
bounds are sent one at a time, so a page taken out and put back is never removed
after it was shown again.

In a narrow window the panel is a sheet over the page with the same tab bar,
showing one tab at a time and never split. A split is offered only where both
sides have room to be used beside the thread, so a split that is offered is
never then drawn one above the other. A split widens the panel where the window
has the room, and once the person drags the panel's edge the sides follow that
width. A split kept in a window that has since narrowed stands one side above
the other. The thread keeps its least width beside a split. Environment can
temporarily borrow the panel while both tools stay mounted. A tool the bottom
panel takes leaves the bar, and one that becomes unavailable says so in its own
pane while the other side stays. Opening a tool in the side panel leaves the
bottom panel open; only a tool the bottom panel already shows leaves it for the
side panel.

The shell loads each tool through `dockModuleRegistry`; modules under
`apps/web/src/dockModules` receive only declared inputs and contain render
failures. Review owns local Working tree and Git History views. History reads
through `GitHistoryReader` and the authenticated checkout-read boundary;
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
Local review findings belong to the checkout thread and checkout that supplied the
comparison. When the person resolves a finding they can add a correction note
to propose a [repository lesson](octant-instructions.md#repository-lessons) in that
thread. A completed turn's changed-file row opens that file in Review only
when its recorded checkout is still the thread's binding. Older receipts that
did not record a checkout say so; a rebind never retargets their files. Review
shows its current captured comparison for an unversioned receipt. A receipt with a
retained turn capture opens that exact version instead; it never substitutes
today’s Working tree for missing captured evidence.
A turn's explanation line says "Leaves out N commits pulled in during this turn" when
upstream commits came in and their files are left out, and "Includes N commits
pulled in during this turn" when the whole comparison is kept
([Turn changes](code-worktrees.md#turn-changes-and-checkout-records)).
Changed-file receipts and Review cover the checkout only, not extra Project folders.

**Review changes since this message** on the person's own local checkout prompt
compares the checkpoint immediately before that turn with a fresh snapshot of
the same checkout. This read-only view identifies both trees and the snapshot
time. It includes subsequent changes by any writer and omits edits since
reverted. A partial comparison is labelled. Missing checkpoints, changed
bindings, unavailable access and Plan explain why the comparison cannot be
shown. No other baseline or saved turn capture is substituted. Reopening the
action takes a new snapshot. **Full review** returns to the ordinary checkout
review in one action. The comparison creates no saved review or line notes.

A running local checkout turn can publish versioned comparisons from the durable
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
deduplicating checkout evidence store. Binary files, omitted paths and truncated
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
versions are announced separately and replace it only when the person chooses to
view them, after the bytes’ length, digest and UTF-8 are validated. File
selection and scroll survive refresh/reconnect;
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
retained Working tree or run diff. The comment field opens with the keyboard in
it, named in plain words by file and line; adding waits until the host has
recorded the line, and the field closes when the comment is added or cancelled.
The host binds the local finding to its own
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
request's diff the person chooses which linked checkout thread receives the message,
defaulting to the first linked thread (as Auto-fix does); with no thread linked,
notes can still be written and **Send notes** is disabled with "Link a
thread to send notes". Sending line notes never posts comments or reviews to
GitHub, which stays a separate explicit action: on a pull request's diff the
note form offers **Comment on GitHub** as well as **Add note**. It moves the
text out of the thread notes into the review's line-comment drafts (kept per
pull request and head in this window's session storage) and posts nothing. Only
**Submit review comments**, **Approve** or **Request changes** sends them to
GitHub, as one review. The message lists each note with its file, side and line
or lines, the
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

**A pull request in Review.** It has two switches for what Octant does by
itself: **Merge when ready** and **Auto-fix**. Each says what it is doing now
(off, on and waiting on checks, reviews, or a conflict, merged, turned off by
GitHub; on and watching, waiting while you type or while a turn runs, last woke
the thread and which try, stopped and why). Auto-fix names the linked thread it
wakes, the first linked one; with none linked it stays off and says to link a
thread. A refused or unsupported change keeps the switch where it was and says
why. The review re-reads the switches every 20 seconds while open. Turning Merge
when ready on first opens an inline confirmation naming the reviewed head, as
Merge does.

The person's own controls are the pull request's labels (they can remove one, or
add one the repository has; no free-text label), a comment, a reply in each open
review thread, a review (Approve, or Request changes with a note), and Close or
Reopen pull request. A comment or reply says it posts under the person's name,
and a refusal is said with the controls. Who may use them, a paired device
included, is in [Pull requests](pull-requests.md#local-actions). The page has no
control for requesting reviewers yet, though the host accepts that action.

**The Pull requests reading pane.** The destination and the dock size the review
to the pane. **Today:** the tabs are Summary, Changes, Timeline and, where the
host offers it, Guide. Open thread, Open on GitHub, Copy link, Refresh, and
Close or Reopen are offered from every tab. The header names the state, linked
repository and number, title, author, age, branches (head → base) and file and
line counts. Summary holds the description, the merge status and Merge, and the
other tabs keep a summary of the checks. There is one Merge button at a time.

While the forge refuses the person's actions for the Project, Merge is held back
with the reason: "This Project is not connected to that repository, so these
actions are off."

Changes lists commits, changed files and the diff, with line notes as above. In
a local window each changed file has a Viewed checkbox that reads and writes
GitHub's own viewed state for the person, a file GitHub reset after a new push
shows "Changed", and the list says how many are viewed; on a paired device the
list stays plain. A mark made after a push moved the head is refused and asks
the person to refresh and look again.

Guide lists the review guide written for this push: numbered stops, each with
its title, "Needs your decision" where it applies, why it matters, and its
anchors, which open Changes at that file; a stop with no anchor in the diff says
"Not anchored to the diff." J and K step between stops and mark the current one.
The guide names its model and the head it was written for, and offers Rewrite. A
guide written for an older push says so; with no guide yet the tab offers Write
guide, and with no guide model picked it says where to pick one (Project
settings, Pull request reviews, Guide model) and runs nothing. A closed or
merged pull request keeps its guide to read and offers neither Write guide nor
Rewrite. While a run is going the tab says so and looks again every few seconds.
The Guide tab and the Viewed checkboxes load with their own module the first
time they are shown. Timeline lists the reviews and comments, newest last.

Merge status holds the conflict result, checks, latest review per reviewer and
the merge action. A conflict-free result alone does not establish readiness.
Checks read in words, counted out of all ("1 of 2 checks failing"), with a stale
note when they could not be refreshed. The person can open the full list.
Failures and unfinished checks come first. The comment count opens Timeline;
with no comments, and nothing unread about them, it is not drawn. Linked threads
and the automatic switches follow, and a screen reader reads what each
switch does with its name. A failed or missing read says so with its
age.

**Merge** offers Squash and merge (the default), Create merge commit and Rebase
and merge. Merge still requires inline confirmation naming the reviewed head.

Merge is the page's main button only when everything is green. While a check has
failed, still runs or has no result, while changes are requested or a review is
missing, and while the request merges by itself (Merge when ready, a queue or a
train), it steps back and the reason stands with it: "1 check failing, changes
requested." or "GitHub merges it by itself when it is ready." It stays pressable,
and the host refuses the merge while a required check fails, still runs or
cannot be read. A request that joins a train is not merged past anything, so the
button never says that it is. The Review pane follows the same rule.

The description on Summary is open by default and can be folded.

Rules and limits are owned by
[Architecture: thread bindings](../architecture.md#one-thread-and-its-bindings).
The side panel's toggle reveals the panel only when the active pane has a bound thread
or a valid launchable tool. A start screen (the welcome screen, or any new task
before its thread exists) has no side panel, no bottom panel,
no controls for them in its header and no change count, with a Project chosen as
well, and nothing opens them; a request made there is dropped, so it cannot
surface when a thread appears. They return once the task has a thread
(maintainer request, 2026-11-18; see
[Start screen: Welcome screen](start-screen.md#welcome-screen)). The one
exception is a draft's Environment, which says where the thread will start and
is drawn by the draft itself, not the side panel (maintainer decision,
2026-12-05; see [Start screen: New thread](start-screen.md#new-thread)). An
available empty side panel opens on an **Open a tool** launcher holding every
tool the thread can open, with single-letter shortcuts for the primary tools
([Side panel tabs](workspace-presentation.md#side-panel-tabs)).

**A tool's frame.** Every tool beside or under a thread is drawn the same way:
the panel's tabs, then at most one slim bar of the tool's own, then its content
to the panel's edges. The tab names the tool, so nothing under it repeats the
name. What needs saying is one line under the bar with its answers at the end,
and a tool with nothing to show says so in one line with at most one button.

**The thread's header controls.** The header of the thread the person is in ends with
**Environment**, which opens that pane’s inspector (see [Right dock and bottom
panel](workspace-presentation.md#right-dock-and-bottom-panel)), and holds **Show
bottom panel** / **Hide bottom panel** and **Show side panel** / **Hide side
panel**. Where they stand while the side panel is open is in [DESIGN.md: Window
frame](../../DESIGN.md#window-frame). The bottom panel's toggle is there where
the thread can have one: not in text threads, and not in a narrow window. The panel
toggles carry `aria-expanded` and the side one `aria-controls` the panel. Hiding
a panel closes nothing: it keeps its tabs,
the tab in front and any split, and showing it brings back the same panel. The
side panel's visibility is the window's, so it holds across threads, and
`Mod+Shift+B` (`toggle-side-panel`, see
[Reserved keybindings](workspace-presentation.md#reserved-keybindings)) shows or hides it from anywhere a
thread has one, a focused Browser page and a text field included. With only
Environment's card open the panel is not drawn, so its toggle reads **Show side
panel** and shows the picker beside the inspector where they fit. That ask is the
thread's own: another thread with only its card open still shows the card alone.
Environment's button never shows a panel the person hid: pressed while the side
panel is hidden, it opens the card alone, though the panel holds tools, and the
panel stays hidden in every thread until its own toggle, a tool's button or
something that opens a tool asks for it. Closing the card leaves it hidden too
(maintainer report, 2026-12-09). Hiding the bottom panel is the panel's own
Hide; shown with nothing in it, it opens on the thread's Terminal (the shell
beside the thread, if it is there, moves below), so it is never blank. In a split
only the focused pane has these controls (maintainer decision, 2026-12-30), and
they come from its own thread's binding: a text thread beside a checkout thread has
Environment and no bottom panel toggle. The panels on screen hold the focused
thread's tools, so a button in another pane would stand beside a thread it says
nothing about. A click anywhere in a pane focuses it, and its controls come with
that. A draft's header holds Environment and nothing else, and any other start
screen's holds none.

In a narrow window the side panel is [a sheet over the
thread](workspace-presentation.md#right-dock-and-bottom-panel), which stays
usable beside it. It shows one tab at a time, with the same tab bar and +.
Escape returns focus to the toggle. Environment keeps its own button and uses
the thread pane for inspection. The bottom panel keeps its tab strip and Add
tool. Direct tools are Side Chat, Browser, Files, Document, Artifact,
artifact-gated Plan, conditional Delivery, Review, Terminal, Tests, Run and
debug ([language services](debugger.md#debugger-panel-rules)), iOS Simulator,
Android emulator, Desktop, and Vitals, as mode and capability allow. A text thread has
[fewer tools](workspace-presentation.md#mode-specific-utility-chrome) and no
bottom panel.

**Vitals** (folder and checkout threads) shows the load on the host the dock is connected to,
local or remote, from the host-resources read: CPU with the core count, memory
used and total, network in and out, disk throughput, disk space, GPU
utilisation, and **Battery**. It names the machine the figures are about ("This
computer", or "This server") and says how fresh they are. A reading this machine
does not have is left out. A share of the machine also shows the last minutes.
Memory and disk space say what is left, and that they are nearly full from 90%.
An idle machine's few bytes do not fill the scale of a rate. What a rate sends or
reads stands over one line and what it receives or writes hangs under it, on one
scale. Nothing moves when
the first readings arrive: a figure that is not known yet is a dash, never zero,
and a chart says **Collecting readings…** until it has them and **Not reported**
when three samples have brought it nothing. Each reading other than the two
rates is drawn only when that host reports it; a host with no battery draws no
Battery reading (maintainer request, 2026-11-16), and a figure the host cannot
read is left out rather than drawn as zero. The tool keeps the last five minutes
of samples in the window (nothing is stored), so going to another tool and back
finds the charts as they were. It reads about every five seconds only while it
is mounted and the window is visible, never overlaps reads, abandons one after
five seconds, and on a failed read drops its figures and history instead of
showing old ones as current. A window without authority to read the host is told
so. For a thread in a server Project the tool shows the load on that server,
read over the Project's SSH connection by `GET /api/server-projects/resources`
(a local window, or a device the host's own person paired, whose paired browser
offers Vitals in the thread tools of a server Project thread and in Project
tools for a bound server Project; Linux servers only, and it says so for any
other, and stops asking). The tool reads no host until the server Project
catalog has answered, so it never shows this computer's load under a server
thread's name, and a new target starts a new history.

**Tasks** shows the list the thread's agent keeps. It says how many are done,
how long the turn has worked and what failed or waits; a turn that ended with
tasks left says "Not working on it now", not that it is working. The task in
hand is marked, with what the agent is doing on it.

**Tests** runs the one command a person chose from what the folder defines, and
reads what it printed. It gives the result ("1 failed, 19 passed"), the command,
its folder and the time it took, with **Run**. A run that has to wait says so in
place of "Running": "Waiting to start test", what holds it (new work is paused,
other commands run, memory is low, the computer is busy) and that it starts by
itself, and **Open Settings** leads to This computer, where the limits and
Resume are. Leaving the panel stops nothing: opening it again finds the run. A
run cancelled before its command started reads "Not started", never as a failed
or empty result. Each failure stands first with the place it failed and the two
values it compared, under the test's own words where it has some. Two long values
are cut to where they differ, and **See all in Output** opens the output at that
test; **Ask the agent to fix it** adds the failure to the thread's
unsent message for the person to read and send, and **Open file** opens its
line. The tests that passed follow by name where the runner names them, else the
files that passed, then the artifacts and the whole output, folded. The reader
(`testOutputReading.ts`) knows the plain reports of the common JavaScript and
Python runners, Node's own among them, and never guesses: output it cannot read
leaves the runner's verdict and the output open.

**Side Chat** is a text conversation about the pane's thread. It always says
whose thread it is about and that it is Side Chat, in the message field too, so
it is never taken for the thread's own. It reads that thread's conversation,
current state, files, and subagent results, and changes none of them
([authority](../architecture.md#security-and-authority)). Its notice says what
the source offers once the host names the source's mode. Before the first
question it offers three to start from; pressing one writes it in the message
box and sends nothing.

**Document** shows the Markdown or text file the checkout thread's turn most
recently wrote, read through the host-authorized file open. **Open in editor**
opens that file in the thread's editor for revision. A new path clears the
previous preview and its action until the host opens the new file. The renderer
offers a written document, or an artifact the thread's agent authored in a folder or checkout thread that the thread does not draw inline, in the dock once per document, never
after the person closed its tab, and never by moving focus.

**Artifacts in the thread.** Every artifact a thread wrote appears at the end of
the turn that wrote it. One the agent asked to show inline is drawn there
read-only, within a fixed height instead of scrolling, and is never offered in
the dock, because it is already in front of the person. One the agent asked to
show inline that holds a plan, a mockup, or a device-size design is a preview
that opens in the sidebar, and any other is a row that opens it ([Canvas:
Presentation](canvas.md#presentation-and-schema-versions)). The person may
expand any artifact in place, including one shown as a row, with **Expand in
thread** in the menu on its line or **Show the whole artifact**. Expanded, the frame grows with its
content up to about the thread viewport. The thread keeps the wheel until the
person focuses the region inside the frame (a click or Tab); then the wheel
scrolls only the artifact, and Escape hands it back. A board pans by drag and
zooms on ctrl/meta wheel, never on a plain wheel. The drawing in the thread is
read-only at every size: it gets no layout, plan, comment, or action runtime, so
nothing drawn there writes a version. **Show as card** folds an inline artifact,
and the window remembers the fold and an expansion the same way; **Collapse**
returns an inline artifact to its first frame, and **Show as card** returns an
expanded row to its row. In folder and checkout threads **Open in sidebar** opens the same
artifact in the dock tool, and a row opens it there too. In text threads **Open
artifact** and a row open it as a content tab beside
the thread. Editing, comments, and sharing stay there. **Restore before this
turn** and **Show as card** are in that menu too. A person who expanded or
folded an artifact finds the way back as a button on its line.

A design that runs script is a prototype. Wherever it is drawn, a note says what
it can still send out: on desktop that it runs with no network connection, and
in a browser that its script can still connect to another computer. It says that
it runs and offers **Stop** while it runs, and **Run again** with the reason
once it stops (stopped responding, loaded another page, or, on desktop, could
not be started in its contained surface). In the thread it starts only when the
person
presses **Run**; the sidebar runs it when it is shown. Octant never moves focus into a running
prototype, however it started; it is in the tab order, so the person reaches it
with Tab or a click. On desktop,
Command-Escape (Control-Escape elsewhere) moves focus from a running prototype
to its Stop. In a browser the Run control says the prototype is not
network-contained. An agent-authored artifact belongs to the thread's own scope
as the host resolves it: the active memory Project, the folder thread's confined
root, or the checkout thread's checkout; a thread whose binding the host cannot
resolve is refused rather than given an assumed scope.

**Hand off** ([route](host-reads-and-commands.md#hand-off)) starts from the
thread export cut, asks the thread's own provider for a six-section hand-off
document in one tool-free request, keeps it as an artifact of the thread, and
opens that artifact in the dock; a running turn, an unready provider, a
model the thread's provider rules refuse, or a thread outside a Project is
refused as an ordinary answer. The provider's
Markdown keeps its shape in the document: each fenced block is a code excerpt
with its lines and indentation, a list or numbered steps stay one item per line
in the rich text between headings, and the provider's top heading level sits one
under the document's title. **Hand off…** opens one dialog wherever it is
chosen: it says what is written (what the thread is about, what was done and
what is left), that it is kept as an artifact of the thread and opens beside it,
and confirms with **Write hand-off**; a thread outside a Project is told so
there, before anything is written. Where the window can move the thread (its own
menu) **Move to Project…** is offered in place of a hand-off the host would
refuse, and focus starts on it; a row, which has no move for a thread outside a
Project, keeps **Write hand-off** under the same sentence. A refusal stays in
the dialog. Hand off is authorized exactly as export is: an unreadable thread is
refused identically, and a paired device may hand off only threads it may read.

The dock follows the active
pane's thread and Project, restores that subject's open tools, and presents an
explicit unavailable state when the newly active pane cannot describe the
selected tool — never the previous pane's content. Hiding a Browser or Terminal
tool does not stop its server-owned lifecycle. Restoring a Terminal tab may
reattach to an existing process, but a saved layout is not permission to start
a new shell. When no process remains, the tab offers **Start terminal**. A
shell a host restart ended reads Interrupted with **Restart terminal**: one
click starts a new shell through the ordinary start, checked against the
thread's posture and authority at that moment, with a fresh terminal and no
Browser grant or other permission the ended shell held. Plan shows no button.
Explicitly opening or selecting the tab in the current window session also
requests a shell. The host still checks the thread's checkout and authority;
Plan cannot start or stop terminals. Restored transcripts never replay commands.

**Provider terminal.** A checkout thread whose provider has its own command-line
program (Claude Code, Codex, and the ACP agents whose CLI has an interactive
mode: Google Antigravity, Gemini CLI) adds **Open <provider> terminal** to a
terminal's actions. A folder task with such a provider has the same action on its
Project terminal card in Zen, and opens it as a Project terminal for that task,
in the task's folder. It opens a terminal tab named for the program,
which starts that program interactively, in its own interface, in the thread's
folder: the binary, account folder (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`) and
environment the thread's own turns launch with (for an ACP agent, the environment its ACP driver builds, the home a turn of that thread runs on, which outside Strict is the person's real home for most agents ([Provider runtimes](runtime-acp.md#the-home-an-acp-agent-runs-on)), and its sign-in folder),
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
run there) and for a thread that kept its sandbox. A folder task's runs by the
same rule at the task's own level.
An ACP agent's program keeps every guard its turns set except the ones that
only keep the piped ACP stream clean (`NO_COLOR`), since the terminal is a TTY:
its self-update, telemetry and configuration guards hold (the first two lifted
outside Strict by the person's provider switches, as for a turn; Google
Antigravity's `--disable-telemetry` is a launch argument, which the bare program
does not take), and a person's own `NO_COLOR` stays. A folder task's Zen card records that it runs the provider
program, as the host says when the card is pinned, so restarting the card
after the program ends or the host restarts asks for the program again (still
decided by the host at that start, for the window's current folder task), and
the terminal's start in the journal records `program: "provider"`.
Not built yet: the other ACP agents (offered once a CLI's interactive mode is
confirmed), an added ACP agent, and the other providers with a command-line
program.
A terminal never traps the keyboard: it sends Tab, Escape and function keys to its shell, so `Mod+Escape` (next control) and `Mod+Shift+Escape` (previous) move focus out without sending anything (moving between a thread's terminals is a separate pair, under [Cycling between terminals](workspace-presentation.md#cycling-between-terminals)), the pane says in words how to leave while it has focus ("Press ⌘ Esc to leave the terminal", one chord, with Escape by name), and the rule is recorded in [DESIGN.md](../../DESIGN.md#accessibility). A focused Browser page does not trap the window's shortcuts either: at their default chords the command palette (`Mod+K`), sidebar (`Mod+\`), next waiting thread (`Mod+Shift+J`), side panel (`Mod+Shift+B`) and focus composer (`Ctrl+Escape`) are held back from the page and handed to the window, and Settings (`Mod+,`) stays a menu accelerator; Zen's `Mod+Alt+E` stays with the page, as the renderer leaves it to a focused text field, and so does thread search's `Mod+Shift+K`.

**An agent's Browser session.** While an agent's Browser session is live, the
host announces it and the side panel opens the thread's shared Browser page as a
tab once, so the page is a tab the person can bring to the front; a session
whose page is already a tab opens nothing.

Computer Use keeps its own activity card over the thread.

**Paired desktop checkout threads.** Browser opens the paired computer's shared
page for a device the person paired at Full. On a listed server, Preview
opens a local page in that pane and keeps the agent page a separate choice.
The [server preview rules](remote-server-access.md#local-servers-proxy-sessions-and-port-forwards)
own where each page runs and when it closes.

**Browser availability.** While no agent drives the page, the thread's pane and
Project dock show a server-reported availability fact: available (read-only in
Plan), omitted with its specific tool-transport, task-constraint or
host-capability reason and an existing recovery action, or Unknown when
disconnected/unreported. The same policy composes the Browser tool; the renderer
never infers permission. The toolbar carries the sentence and its recovery
action. Site approvals, Take over, Hand back and the active-agent indicator
retain their existing behavior. This fact is a reading, never a grant. The
provider remedy opens the owning thread's existing provider/model picker. A
constraints remedy opens that task's access report; saved profile constraints
cannot be removed by raising its access
level, so the report directs the person to start a task with a permitting profile.
A host-capability omission names the missing host capability and links to the
existing host Settings. Neither recovery grants access by navigation.

**Browser start.** A Browser with no page opens on an empty address bar, never a
placeholder site. In a checkout thread it lists the servers the host reports as
openable for the thread's Project, this checkout's first and then leftovers from
elsewhere, leaving out any the host could not reach, the same reading Local
servers shows. A server is named by its framework, else the program that listens, and its place; two
that share that name take the folder they run in and, when that is shared too,
their port. It fills the address with the first until the person types, and
choosing one opens it. It reads the servers only while no page is open. Recent
lists the last eight pages the Browser showed, however they were reached
(address bar, server row, conversation link, or a navigation inside the page),
newest first. It is kept in the renderer's local storage, which the computer's
windows share like a browser's history, and never sent to the host; a running
server's address is not repeated there, and choosing a row opens it. With
neither, the start page invites an address. The servers and Recent are plain
rows, and what the page shares stands as one note at the foot. After a restart
or crash that took the page the person had open, it offers **Reopen page**, which reserves that
page for this window, moves focus to the address field and preselects the page's
profile for the next address, and **Dismiss**, which moves focus to the address
field too ([Browser
profiles](browser-profiles.md#reopening-a-page-a-restart-took)).

**Browser profiles.** A page is Private unless the person picks the Project or
Personal profile. The toolbar names a signed-in profile, and the profile menu
also signs out of a stored profile. When an extension is enabled in the page's
profile, an extensions menu lists them, opens a popup or options page, and
carries a count while the agent drives the page; the toolbar and the Browser
card name a stored profile while the agent drives it. The rules are in [Browser
profiles and extensions](browser-profiles.md).

**Take over.** While a page is open, the toolbar offers **Take over**. One click
gives the person the page until they hand it back or the agent's next call takes
it back; the toolbar then says "You have the page" and **Hand back** replaces
Take over. While the agent's own sign-in ask is open, neither shows. While a
remote owner holds the page, **Reclaim locally** is offered in place of Take
over and Hand back. The person's typing and clicking in the page while the agent
acts is delivered, never dropped, and the indicator keeps saying "Agent active".
The rules are in [Browser for
agents](browser-agent-tool.md#person-and-agent-together). The Project browser
dock has the same controls.

**Project browser tab strip.** When threads of the Project have live agent
pages, the Project browser dock shows a tab strip: "Your page" for the person's
own page, then one tab per thread's page in front. A tab names the page (its
title, else its host) and the thread that owns it by thread title, with an
"Agent active" mark while that thread's agent drives the page and for 15 seconds
after its last action. Choosing a tab shows that thread's own picture of the
page, the one its Browser card shows, with no address bar and nothing to click,
and an Open thread control that opens the owning thread; choosing "Your page"
returns to the person's browser. No tab action moves a page from one thread to
another, and a thread's agent never sees another thread's page. A paired device
sees the same strip, but a page in a stored profile reads "Signed-in page — open
it on this Mac." with no title, host, or picture. The strip draws nothing when
no thread has a live page. Rationale: the thread Browser pane is bound to one
thread, so it can only ever show that thread's page; the Project browser dock is
the one Browser surface scoped to a Project rather than a thread, and the
person's own page already lives there, so it is where several threads' pages sit
side by side without giving any thread a view of another's.

**Browser toolbar.** Controls that do not fit fold into More. See [Browser
toolbar](workspace-presentation.md#browser-toolbar) and [Side panel
tabs](workspace-presentation.md#side-panel-tabs).

**Browser captures.** The Browser's More menu holds **Screenshot**, which keeps
the page's picture with the thread, **Record**, and, in a folder or checkout thread's
Browser, **Draw on page**, which keeps the same capture and opens it for
drawing; **Add to thread** puts the marked-up picture in that thread's composer
as an ordinary image and sends nothing. While the person records, **Stop
recording** shows the elapsed length; a recording the Browser stops on its own
stops counting, says why, and offers **Save recording**. A thread that kept
screenshots or recordings shows them in its transcript, and a thread with
Browser steps shows those steps with their captures. A recording stays still
until the person plays it. The rules are in [Browser
captures](browser-captures.md), [Marking up a
capture](browser-captures.md#marking-up-a-capture) and
[Proof](browser-captures.md#proof).

**Devices.** The iOS Simulator and Android emulator are separate device
destinations. An
agent's device open raises the relevant in-app pane once per request. Both use
one pane that adapts to its container's width. It offers the device switcher, OS
and state in words, Back on Android, Home, Screenshot, Lock, Type text, the ways
a folding device is held, Switch device, Diagnostics, Stop live view, and Shut
down. It says at most one thing at a time (error, then, on the Android emulator,
a note that an approval is waiting for the person's answer, then the notice that
the live view is off or lost, then approval, then typing, then any other notice,
so Resume or Reconnect never waits on an input grant; one sentence and at most
one fix, such as Repair input after the host refuses input as disconnected). The
device's screen is the only input region; the pane says where keys go while the
screen has focus and otherwise how the picture arrives (Android's live stream or
snapshots and why). The pane offers only actions the host supports and hides the
rest rather than disabling them. When more than one device is running and
neither the person nor an agent chose one, the pane asks which to show; a
person's choice holds until the next agent open. Setup, nothing running,
booting, live, live view lost, interrupted, and stale states stay explicit;
closing a pane does not shut down its device. Allow input
is the explicit destination approval, shown only where a person's own clicks
still ask ([When a device action asks](device-workbench.md#when-a-device-action-asks))
and asked per destination from that destination's own grant: the line's Allow opens the native confirmation that
issues the grant, Not now leaves the screen view only, and clicking the screen or
a key button cannot grant it. Toolbar Home, Lock, Back, and Type text share the
ordered input queue with taps and typing. The host owns observation,
input, and evidence safety under the [device transport contract](device-workbench.md#device-transport-and-evidence).

**Desktop** is a checkout thread's disposable desktops ([Disposable
desktops](disposable-desktops.md)), always offered on checkout threads. It names the
provider and, for a provider with placements, where the desktop runs (the
computer its recipe names, or the placement), the state in words with elapsed
minutes and the end time (never a cost), and offers a switch between the
thread's two desktops when it has two, **Add 30 minutes** while the recipe
maximum allows, and Release, which asks first. The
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
Dock visibility and responsive presentation follow [Right dock and bottom panel](workspace-presentation.md#right-dock-and-bottom-panel) and [DESIGN.md: Page shell](../../DESIGN.md#page-shell).

## Routines

In every thread, the Environment **Automations** row shows the count of
active and paused routines for the thread's Project, and is not drawn while
there are none. The panel's **Add…** menu offers **New automation**, **Follow up
later** and **Wait for another thread**; choosing one opens its form and gives
it the keyboard. The row lists this thread's pending follow-ups, then routines
created from this thread, then the rest of the Project's routines (another
thread's follow-up among them); within each group, soonest next run first. Each
entry gives its name, how it relates to the thread ("Follow-up here", "Runs in
this thread", "Runs in another thread", "From this thread", "Follow-up in
another thread", or nothing for the rest), the schedule in plain words with the
next run (and the time zone of a weekly one), and Paused when it is paused. Its
actions are **Change time** and **Cancel follow-up** for a follow-up here,
because a one-time turn is moved or cancelled rather than paused, **Pause** or
**Resume** for every other entry, and **Open in Automations** (maintainer
request, 2026-11-17). These are the ordinary
Automation commands. In folder threads the **Add…** menu also offers **Set a goal…** while the
thread has no goal; a folder thread's Goal group appears only once a goal exists or one is
being set, and a thread without one re-reads it while the window is visible,
stopping once a read is refused. Past five entries the row shows the first five
and **Show all**. It reads the Project's whole list, page by page, so a busy
Project cannot push this thread's older routine out of it.

**New automation** opens a small form: a name, the task for each run, and the
Automation Center editor's own schedule fields (once at a time, every N
minutes, or weekly on chosen days at a time in a time zone, prefilled with
weekdays at 9:00 in the person's zone), missed-run choice, and **Each run**:
"Starts a new thread" or "Continues in this thread" (a text thread only
continues in it). Continuing offers **Start a fresh session each run**. It
names no Project, mode, or profile: the host takes them from the thread. The
form says each run starts a new thread in this Project with at most this
thread's access, asking before it changes anything, or that each run is a new
turn in this thread at this thread's level when it runs.

In Automation Center the editor offers **Each run** for every routine:
"Starts a new thread" or "Continues in a thread", with a picker of the
Project's open threads of the routine's mode, and for a routine in a thread
**Start a fresh session each run**. Its **Access for each run** offers **Follow
the thread** (the default for a routine in a thread, storing no level) beside
the levels, Full access included, since a routine runs at the level it was
given.

**Follow up later** opens a small picker with **In 1 hour**, **Tomorrow at
9:00** (the person's local clock), and **Pick a time**, and a short prompt,
prefilled, for what to check. A pending follow-up reads "Follows up tomorrow
at 9:00".

In text threads, in Plan and under Strict, an agent's proposal, a routine or a
follow-up, waits as a Proposal card in the stack above the composer, with the
thread's other cards that ask
([DESIGN.md: Cards above the composer](../../DESIGN.md#cards-above-the-composer)).
Outside Strict a folder or checkout proposal is not a card that asks: it is created
at once, a suggested routine active at Full access unless the person's
Settings keep it paused and paused below it, and shown as the **Created
automation** card (maintainer decision, 2026-12-07;
[Routines](routines.md#routines-and-the-automation-center),
[Architecture: thread bindings](../architecture.md#one-thread-and-its-bindings)). Under its
name it reads "Automation", "Runs in this thread" or "Follow-up here" (a repeating
routine in the agent's own thread waits there only under Strict or when the
person's setting asks for its card, and says each run is a new turn in this
thread at the level the turn had when it asked) and states the
schedule and its time zone, the first run, the missed-run policy,
what each run does, and the exact prompt. **Create automation**
or **Schedule follow-up** creates it as the person; **Dismiss**
declines, so nothing is created and the agent is told so. The turn a
follow-up sends is shown in the transcript as a line from "Automation" and the
routine's name, which opens to only its prompt, so a reader can tell it was
scheduled and not typed
([Messages from another thread or
agent](thread-view.md#messages-from-another-thread-or-agent)). A pending
follow-up is managed in the Environment row.

Under Strict, at every level, an agent's request to pause or archive one of
its thread's routines waits in the same stack, as a Proposal card; outside
Strict it pauses or archives with no card. It states the routine's name, what the
change does, and the agent's reason in its own words under "Why the agent
asks". **Pause automation** or **Archive automation** (**Cancel follow-up** for
a follow-up) does it as the person; **Keep** leaves the routine
as it was and the agent is told so. In Automation Center's run history, a run
whose agent reported a result shows "Agent reported:" with the outcome and
summary beside the run's own status.

## Subagents

[Environment's Running part](workspace-presentation.md#environment-tool) holds
the thread's **Agents** list once it has started one. Waiting runs appear first,
then the other active runs, each with task, state, elapsed time and **Stop**
where available. **Previous agents** holds finished and stopped runs, newest
first, open from the start. A row opens that subagent in the Agents dock, where reading, steering,
and every other AgentRun control stay. While a text thread's host connection is
lost the list withholds Stop without repeating the connection notice. A text thread
admits Agents, and Tasks while the thread shows a task list or its tab is
retained ([Mode-specific utility
chrome](workspace-presentation.md#mode-specific-utility-chrome)); opening either
does not expose folder or checkout tools or the bottom
panel. Every subagent of the thread is one row in the same list, whether Octant
started it through `octant_agents` or the thread's provider runtime started it
itself, and every row says its provider, its model, its role and its state, in
its accessible name at least. A run that reports no model never shows its
parent's. A provider-started row says "Started by <provider>", sits under the
run or subagent that started it, and has no managed controls; it offers Stop
only when the thread's running turn can stop that one subagent on its own (built
for Claude and OpenCode), and keeps its reported state until the provider
reports it finished. Task-plan progress remains a separate disclosure. See
[Thread view: Subagents in a thread](thread-view.md#subagents-in-a-thread).

The Agents dock is a list and a page, and it shows and controls subagents
without starting them: only the thread's agent starts one, through
`octant_agents` `delegate`, apart from the one agent a person starts from a
side-task offer
([Agent runs](agent-runs.md#a-side-task-the-person-starts)), and the thread's
agent collects its result. The tool opens with how the agents stand ("3 working,
2 waiting, 1 finished"), then what the session asks of the person, then Working,
Waiting and Finished, and last the session itself: its model, turns and usage,
its network rules, its task list, its routing and its advisor. The agents are
what a person opens it for, and the numbers are what they read least. A session
with no turn running shows no state, since its agents may still work.

A row says the task, how long it has run, and what the agent is doing, or what
it found. A waiting agent says what it waits for and whether it starts by itself
("Waiting for a free place. It starts by itself."), never cut. A wait the host
ends by itself, for room, for a provider, for other runs or for a scheduled
resume, asks nothing of the person: neither the tool nor the pill above the
composer marks it. Only a wait that ends when the person acts is marked as
waiting for them. Whether a run starts by itself is the host's judgement, sent
with the run. The host's reasons are codes; every surface says them in words,
and a code it has no words for reads as words too. Finished rows are newest
first and an unreviewed result is marked "Needs review" unless the parent
already received it.

On a thread with at least one subagent the person can switch between List and
Graph. **Graph** arranges the same subagents by what waits for what: a run sits
below every run it runs after and below the run that started it, with an arrow
from each run it waits for and another kind of line from the run that started
it, and a row keeps the order its runs were requested in. A provider-started
subagent is a leaf under its parent, with no dependency arrows. Siblings the
agent labelled with the same `compareGroup` render as one labelled group side by
side (provider, model, state, how long it ran, task, latest result preview) in
the order they were requested; the host groups them and ranks nothing, and the
composer card shows the group as one line with counts by state. A card says
"Waiting on N" while the host holds the run for N unfinished runs, and its task,
model and state are never cut without a way to the whole. A card opens the page
a row opens, and Back returns
to the graph. When no run waits for another, the graph says so.
Provider-observed children have no such links and stay a list with the graph.
The host names a run another run waits for only when the window may read that
run. A row opens that subagent's page in place of the list, with a back control:
its task, whole, its status, the runs it runs after, one sentence for why it
waits or stopped, and a small transcript with the replies as rendered Markdown
and status events, live while it runs. How the run was routed and its working
time are in Details. When the live read is unavailable or gone after completion,
the retained final reply stands in; when neither exists the page says so. A run
that has not started has
no conversation to lose, so the page says only that it has not started. A result
the host cannot hand to the thread says so on the row and on the page, with the
reason and that Octant keeps trying
([Agent runs](agent-runs.md)). Mark reviewed, Steer, Retry, Resume, and Cancel
are each offered only where they can work: a run

that starts by itself offers no Resume, and one that has not started offers no
Steer. What an action was refused stands on that agent's page until it is closed
or the page is left; in the list it names the agent it is about. A run parked on a provider usage limit that disclosed
its reset additionally shows the limit and offers Resume at reset — the same
journaled per-record opt-in a thread's own limit stop takes — and Stop
scheduled resume while it is armed; the row never presents that wait as a
finished or failed run. A thread with none says subagents appear when the agent
hands off part of its work, or that they are turned off in Settings. The workspace-rail Agents Center is that same
hierarchy across threads for the threads this window holds (the thread in each binding's panes, pinned ones included), because the host
authorizes a parent's runs only to a window whose workspace contains that thread on the matching Project (a coordinator's window may also read its workers' runs as facts, without replies or controls: [Coordinator threads](coordinator-threads.md#seeing-workers-subagents)). Runs and Graph say so in one line, and that Active work shows every thread; on a wide window it can draw the current query as a
forest of parent threads and the runs they launched, and Graph can save that forest as an artifact for the parent thread. The Agents dock shows the host's bounded, process-local child conversation read: entries are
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
