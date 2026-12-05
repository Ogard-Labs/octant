# Start screen

This is the detailed specification for what a Chat, Work, or Code start screen
shows around its composer: the card area and Code's agent home. The rule set a
contributor needs first is in
[Workspace: start-screen cards](workspace.md#start-screen-cards); the question
and the composer are in [DESIGN.md](../../DESIGN.md#composer-row).
Update this specification with an approved change, following the
[design workflow](README.md#changing-the-design).

## First-run provider folder scan

On first run, the **Project** step (in Code mode) offers a host-side, read-only
scan of folders the person already used with Claude Code, Codex, OpenCode, and
Pi, so they can tick existing folders and import them as Code Projects in one
click (continuing existing sessions is already built per provider).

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

## Optional capability card in Your first task

The existing first-run readiness view, **Your first task**, includes an optional
**Explore capabilities** card. It adds no setup step, progress count or readiness
requirement, and appears on no New thread or Code Home surface by itself.

The card explains Browser, Computer use, helper agents and person memory. Browser
names tool-transport support from the selected model's current host observation,
including model-specific verification; it does not promise a future task's grants.
Computer use reports the existing host setting and desktop support/permission
facts when reported. Helper agents and memory read their current host settings.
Missing, refused or failed reads say Not reported instead of assuming a default.
The existing defaults remain unchanged.

Each capability is a compact disclosure row showing its current state, with a static, labelled example when expanded. Viewing it starts no provider call, agent, Browser, control session, driver installation or permission request. Reading status may start the bundled driver to check its actual grants when Computer use is enabled and macOS allows Octant.
**Review** links open the existing owning Settings surfaces, whose controls,
server checks and refusal handling own every change. Computer use additionally offers the same guided setup as Settings after the
person expands its row: Set up Computer use saves enablement and pending setup
through the existing settings command, then requests macOS permissions. It offers
separate Accessibility and Screen Recording shortcuts, Recheck and an explicitly
approved local test. A refused save requests no permissions. Pending setup resumes
in Your first task after relaunch, even if provider setup is incomplete. When
onboarding was already completed or skipped, the local desktop opens Computer
use Settings once on launch instead, preserving the onboarding outcome. Skip for
now clears pending setup without disabling Computer use; it remains optional for
starting a task. The state distinguishes enabled, permissions granted and verified
working. See [Computer use](computer-use.md#computer-use-plugin) for the
diagnostic's exact-window scope and lifecycle. A read-only surface omits those
links; paired clients have no first-run capability card, because those
permissions are granted on the host computer, and (not built yet) today they
acquire no local settings authority.
Installation, package trust, enablement and task access remain separate.

**Dismiss capability card** hides only this card for the current setup session.
It records no setting or first-run outcome. Skip setup and Start a task retain
their existing behavior and never depend on visiting or dismissing the card.
Returning from Settings rereads current host facts and preserves the first-task
draft. The card uses the shared card recipe, stacks at narrow widths and keeps
all actions keyboard accessible. Its explanatory memory copy never claims that
a host whose setting is off has memory on.

## Presentation

### Layout

Chat, Work and Code share one start screen, a top-anchored column: the
question, the composer directly under it, then the mode's own prompt
suggestions (Code's four cards; Chat's starter chips only before its first
thread; Work has none) and [the list](#the-list). The page scrolls. **Home** is
where a mode lands with nothing chosen (its welcome tab), and a **New thread** is
the same page with its Project named in the question. The question and the
composer stand at one height and one width in every mode, on Home and in a
draft, so pressing New thread, choosing a Project or switching mode moves nothing
(a draft's pane that has a title row starts with it over its first 32px, so its
column starts one header lower). One stylesheet rule places the column for all three. Once a thread
exists its composer is docked at the pane's foot. Earlier, Chat and Work put
the question mid-page over a composer docked at the foot, and Code did not;
that left two layouts, and a Code draft's bare question over a docked composer
threw the composer down the page when a Project was chosen (maintainer request,
2026-11-16: the Code layout is used for all three).
Switching to a mode opens no draft of its own,
and a New thread draft left with no text or images counts as nothing chosen:
switching to the mode gives its pane back to Home, while a draft with text
stays as New thread. No start screen has tabs or action tiles:
adding a folder lives in the composer's Project picker, a terminal in the
workspace tools, and what is running or waiting for review in the sidebar.

### The list

Under the composer a start screen (Home and New thread, in every mode) shows
**one calm list**, not a wall of cards. The list, the suggestions and everything
below end on the composer's own edges at every reading width. Its sections come
in a fixed order and each is drawn only while it has rows:

1. **Needs you**: the approvals, questions and asks a provider waits on (each
   row answers where it is listed, as in [Needs you](#needs-you)), pull
   requests whose review is asked of the person, and what is assigned to them
   (GitHub issues, Linear issues).
2. **In progress**: threads and agent runs running now, then the dev servers
   listening in the person's Code Projects.
3. **Your pull requests**: the person's own open pull requests, with the state of
   the checks at the title's edge when it needs saying.
4. **Continue**: the latest threads and where each stands (Code reads the
   Board; Chat and Work read their recent threads).
5. **Open issues**: GitHub and Linear issues nobody has picked up (Code only).

Each item appears **once** across the sections. Items are matched by identity
(a pull request by repository and number, a thread by its id; a request waiting
on a thread stands for that thread), the sections claim them in the order above,
and Needs you wins. Matching runs before the row limit, so a row the limit
hides still keeps its item out of a later section.

A section header is the title in 12px meta ink with its count right-aligned; the
first header also carries a small **…** menu with **Customize**. Header and rows
share one grid: the heading's left edge is the glyph column's left edge (12px
in from the card: the card's 4px and a row's 8px), and the
count, a row's status chip and a self-drawn row's actions all end at one right
edge, a 24px gutter in from that same inset, which holds only the menu. Every
header keeps the same slots (title, a 12px busy mark, count, menu), so nothing
shifts when a section starts or stops updating. Each section's rows sit on
one card under its header (`OctantCard`: the card colour and its hairline, 4px
inside it, a wash on a row on hover and focus only), so over a ground the rows
read on the card rather than on the picture; sections are told apart by space
(v7, maintainer decision 2026-11-28). The card is the ordinary one, never the
glass variant, whose blur would frost the ground behind it. Under window Glass
it is a frosted pane instead, like every card under the composer: a fill that
follows the Glass level and Tint, the glass stroke and a lit top edge, with no
blur ([DESIGN.md: Translucency](../../DESIGN.md#translucency); maintainer
request, 2026-11-30). A row is the Pull requests list's row: a state glyph at the
16px step, the title at the 13px detail step, and one meta line at 12px
(`repository · #number · age`, a thread's Project and branch, a service's port
and Project). A pull request names its author only when it is someone else's, and
no row says what its section already says ("Your pull request"). Where a row
stands is one word in a chip at the title's edge (`OctantBadge`, the tones the
Pull requests page's chips use: "Passed" and "Done" success, "Waiting" warning,
"Failing" destructive, and the quiet chip for "Running" and a state with no tone
of its own); a bare word in the state's ink stood there before (maintainer
request, 2026-11-30). The word carries the state, so neither the chip's colour
nor the glyph's is its only carrier. At most **three** rows show under Needs you
and Your pull requests, and **five** under the other sections (with five each the
two lists filled Code's first view; maintainer request, 2026-11-29); when more
exist the section ends in a **See all** button (`secondary`, never bare text) to
the full page (Needs you the Inbox, In progress the Running view, Your pull
requests the Pull requests page, Open issues the Issues page).

A source that has not looked or failed is said in one quiet line under the list
(or, when nothing else is there, instead of "Nothing waiting on you"): the
list never claims silence for a read it did not make. When every section is
empty the list is one quiet line with a next step, "Nothing waiting on you. Start
a thread above."

**Loading and the cache.** Nothing moves while the list loads (principle 7). A
row is one fixed height (52px) whether it is a skeleton, a stored row or a live
one, and every section is laid out from the first frame in the fixed order:

- **Stored answer.** The last settled list for this host and Project is kept in
  the client (`localStorage`, one key, schema-versioned, at most 8 host and
  Project entries and 48,000 characters, titles and meta already shown only; an
  entry of another version, malformed or from a blocked or full store is ignored)
  and painted on the first frame, with the same row count, See all line and, for
  a self-drawn row, its measured height. Stored rows are inert (no row opens, See
  all is disabled) and say nothing alarming; a 12px spinner in each updating
  section's heading is the only sign. A section is replaced in place, row slots
  keeping their height, as soon as every source that feeds it has answered; the
  settled list is stored again.
- **First start.** With nothing stored, Needs you, Your pull requests and
  Continue (where a source feeds them) draw their heading and skeleton rows
  (three for Needs you and Your pull requests, four elsewhere) with the same spinner. Once, when the rows
  land, the sections below shift; the composer and anything above never do.
- **Order and collapse.** A section sits where the order puts it and goes live
  when its own sources have answered, so a fast section does not wait for a slow
  one, and a slow one keeps its slot. A section that comes back empty collapses
  only when nothing is drawn after it; otherwise it keeps its heading and one
  quiet line, "Nothing right now.", for that visit. A source silent for 5 seconds
  is no longer waited for.

The ground behind the content column (the ASCII, pixel and picture grounds) keeps
a fifth of its strength, a sixth on a light page, so the list sits on calm
ground; it is back at full strength 140px past the column's edges.

### Cards

A card that does not belong in the list is still a section of the same screen,
drawn as the list draws one: its title and count on the heading line (12px meta
ink, on the rows' glyph column), then its rows on the ordinary card
(`OctantCard`, the list's own). The grid has two columns, one under 560px, and
stands under the list at the list's distance between sections (24px): **CI
failures**, **Handovers** and **Computers**, each leaving the grid while it has
nothing to show. A card's count ends where its rows' trailing control ends. A
glass card with a 16px icon and a heavier title inside it stood here before and
read as a different kind of thing from the sections above it, 8px under the
last of them (maintainer request, 2026-11-30). Under window Glass a grid card
and an Activity tile are the same frosted pane as the list's card. When the window has no list sources the Customize
menu stands alone above the grid. Needs you, Working now, Running services and
Pull requests are cards of the registry (so Customize still switches them) that
give their rows to the list instead of drawing a frame.

#### Needs you

Needs you rows keep the answer controls specified for the card before the list
existed: the provider mark or the mode's glyph, the thread title, "Waiting 4m"
at the 12px step, the Project as meta text and the request text clamped to two
lines, with the answers below (Deny with an edge, then Approve in the ink, as
a card that asks answers; a question's choices
as outline buttons with a leading number, then a ghost Reply…; a decision's
options as full-width buttons with the recommended one first, a trailing
"Recommended" in meta text rather than a hue, and the option's detail as a second
meta line; a decision also shows its why as a meta paragraph under the ask, an
"Urgent" tag in the warning role beside the wait when the agent marked it urgent,
and an **Add note** control; when a second opinion exists, a meta line inside the
recommended option's button naming the asking model and, inside the option the
reviewer backs, a line naming the reviewer's model and its one-sentence reason,
each led by a 12px provider mark, and a "Second opinion differs" tag in the
warning role beside Urgent when the two options differ). Rows are told apart by a
hairline, never a tinted fill, and the waiting state is a glyph and words with no
hue.

#### Working now and Running services

In progress rows are the title, the Project, the latest step (a running tool as
`Command: bun run test`, a turn waiting on the person as plain prose) and a time:
"Running 12m" from the start time the host reports, "Active 4m" only for a host
that reports none; a fact the host does not report is left out rather than
invented. A listening server keeps its row from the Running services card, with
**Open** and **Stop** (confirmed where Octant does not own the server) and the
live-open choices for another computer's server. A host that could not look says
so under the list.

#### Pull requests

Pull requests give Needs you the ones whose review is asked of the person and
Your pull requests the person's own, from the cached snapshot. It is absent when
that read is not allowed. A failed read says it could not read, and until a
refresh has reached every connected Project the line under the list says so, with
an **Open Pull requests** link. A snapshot whose latest refresh failed says when
it last succeeded.

#### CI failures

CI failures lists up to five failing checks from that same read. Each is a row
in the start list's recipe: a failed mark in the danger ink, the check name
over one meta line (the repository or branch, and how long ago it failed), and
**Start a fix** as a small button at the row's trailing edge. It is absent when nothing
is failing, and absent when that read is not allowed. **Start a fix** opens a
draft; it does not send.

#### Suggestions

Code's four prompt suggestions are one line of cards directly under the composer
they fill in, above the list, on the composer's edges: the suggestion card (the
card fill, or under window Glass the frost the sections below wear, one hairline, `--oct-radius-md`, 12px padding) with a 16px glyph in
the secondary ink on top (in the accent, four coloured marks competed with the
composer's send; maintainer request, 2026-11-29), the label (14/500, one line) and one line in the muted ink
saying what the agent will do (two lines at most). As label-only chips they were
four grey words, and what each would do was only in a tooltip (maintainer
request, 2026-11-16). Four stand on one line; under 664px of column they stand
two by two, never three and one, and the cards of a row share one height. The
full prompt rides as the card's tooltip and description and fills the composer
when chosen, nothing more. Once the person has typed, the cards go out of sight
and out of reach but keep their room, so the list under them never moves
(principle 7); cleared, they are back where they were.

Work's Write, Learn, Plan, and Explore starters are chips
(`StartSuggestionChip`: a borderless 28px chip with 12px text, a resting ink
fill of 4% and a deeper one, 8%, on hover and keyboard focus); the prompt fills
the composer when chosen, nothing more.

### Code agent home

Under the Code composer the start screen is an agent home rather than a blank
prompt: the suggested prompts as one line of cards (see
[Suggestions](#suggestions)), then [the list](#the-list). Code adds to it what is
assigned to the person (review requests and assigned issues under Needs you, the
person's own pull requests under Your pull requests when the Pull requests read
has not seen them), the latest Board cards under Continue (the row's trailing
word is the thread's own state: Running, Done, Waiting, In progress, Ready; its
meta line names the Project and the branch), and open issues nobody has picked up
under Open issues with **See all** to the Issues page. Picking an assigned or
open issue fills the prompt and attaches it as the thread's Create from context;
picking a pull request from the Pull requests read opens it.

## Card area behavior

Under the composer, every start screen carries the list and the cards. The composer paints first; the area mounts on the frame
after the first commit, and each card begins its reads only then, so a start
screen never waits on a card. A card that is off or unavailable is never mounted
and reads nothing.

### Card registry

The cards come from a small renderer registry (`apps/web/src/home`). A card is a
value: `id`, `title`, `icon`, `defaultOn`, `available`, and either a
`useContent` hook (a grid card: an optional `hideWhenEmpty`, one `emptyLabel`,
and a result of `loading` or `ready` with a count and a body, which may replace
the empty line for a card that could not look and may add one link after it) or
a `useListRows` hook (a list card: `loading` or `ready` with rows tagged by
section, links for See all, and an optional caveat). Rows from sources that are
not cards (assigned work, the threads to continue, open issues) join the list
through the same shape and are not listed in Customize. The shell builds the list and hands it to the
frame, which knows nothing about any card: a new card is a new definition, with
no change to the frame, Customize, or the stored setting. `available: false`
(no GitHub connection, insecure token storage, no client in this window) hides
the card and leaves it out of Customize rather than showing it broken;
`hideWhenEmpty` drops the card from the grid while it has nothing to say. A
card that is empty otherwise shows one quiet line and never fake rows. A lone
card spans the row.

### Customize

Customize is the **…** menu at the end of the list's first header: a small
panel with one switch per available card, a drag handle, and up and down buttons
for the keyboard, with each change stored at once, and **Reset
to default**. The choice is the `homeCards` shell setting: `order` (card ids in
the requested order; cards it does not name follow in registry order) and
`visibility` (an entry only where the person moved away from a card's default,
so a card shipped later arrives with its own default). Ids are an open
vocabulary: an id the registry does not know is ignored, and adding a card never
changes the contract. A store from before the cards decodes to the defaults.

## Cards

### Needs you

**Needs you** is the card before Working now, on by default. It lists the
approvals and questions a provider is waiting on, and the decisions finished
Work and Code turns asked, from one host list of everything this window can
answer across Chat, Work, and Code and across Projects, oldest waiting first. Work's start screen shows Chat and Work
requests, Code's shows Code's. A row (`PendingRequestRow`, reused by other
surfaces) shows the provider mark when the shell knows the thread's provider and
its mode's glyph when it does not, the thread title (which opens the thread),
the Project, how long it has waited (minute resolution from the shell's
once-a-minute clock), and the text clamped to two lines. An approval offers
**Deny** and then **Approve**, answered as a card that asks is (maintainer
decision, 2026-12-03): Deny has an edge, Approve is the ink, each 28px and at
least 72px wide. A question offers one numbered button per choice (the
matching number key picks it while the row has focus) and **Reply…**, which
opens the thread so the answer is typed in its composer; a question without
choices offers Reply… alone. A decision is the ask a finished turn closed with:
its row shows the ask clamped to two lines and, when the agent gave one, the
why beneath it (clamped to three lines inside a card that already names the
thread, whole elsewhere). Each option is one full-width numbered button with the
recommended option first (first number, first in focus order) and marked
"Recommended" in words, and with its detail, when given, as a second line. An
"Urgent" tag beside the wait appears when the agent marked the decision urgent;
it is the agent's claim and changes no order. **Add note** (outside an embedding
card) reveals a short text field: picking an option while it has text sends the
option's words and the note, and Escape closes it; number keys type into the
field rather than pick. **Reply…** opens the thread. When the person has chosen a second-opinion
model (Settings › Providers & Models › Automatic model calls, off by default), a decision also
shows who asked and who reviewed: inside the recommended option's button, under its detail, a small muted line with the asking
thread's provider mark and model and "· asking thread", and inside the option the reviewer backs a
line with the reviewer's mark and model and "· Second opinion: " and its reason (both inside one
option when they agree, so each backer reads as part of the option it backs). A "Second opinion differs" tag sits beside Urgent when the reviewer backs
another option. While the review is queued one muted line under the options says "Getting a second
opinion…"; when none will come (the reviewer's answer could not be read, it read outside content,
or the Project does not allow the chosen provider) it says "No second opinion" with the reason as
its tooltip; with no model chosen, or while the chosen account cannot be asked, nothing shows.
Inside an embedding card these lines stay to one line each. The opinion is advice: it never picks
an option or changes the order. A decision can also be
deferred with the same controls as a question, so it drops below the active
requests until the chosen time or **Bring back now**. A subagent waiting on an approval or question is a row too, headed "Research
agent needs your approval" or "Review agent asked a question" (the
child's role), under the parent thread's title, with the child's task and the
request text. It has one action, **Review request**, which opens the parent
thread on its Agents tab with that child selected; it offers no Approve, Deny,
or choices, so the answer is given in the child's own detail view. The agent's
own harness approval ("needs your approval") and a Work agent's own question
("is waiting for your answer") are rows the same way, with the request text and
one action, **Review request**, which opens the thread, whose approval or
question card above the composer answers it; so is a Code, Work or Chat
question that asks for a secret, which only the thread's masked field answers. If the window's thread list does not hold the parent yet, it reads the list once more and, when the parent is still missing, says it could not open the thread rather than doing nothing. This pending-request projection lists Work and Code children only; Chat's
[Agents dock](workspace.md#subagents) does not extend that scope. At most five rows show, then **+N more**, which
opens the Inbox. The card is hidden while nothing waits, and unavailable where
this window has no reader (a remote window).

The card holds no authority. An answer goes through the mode's own command with
the handle the host listed, the same calls the open thread makes; a provider
input response is kept as evidence first. A decision's option is the thread's
ordinary next turn: its words, followed by the note when the person added one, go through the
mode's own send command, kept as prompt evidence, with the authority the
composer has in this window. An option
is words, never an action: "merge it" is sent to the agent and merges nothing.
The commands each mode uses are listed in
[Host reads and commands](host-reads-and-commands.md#answering-a-waiting-request).
After an answer the card re-reads and the row leaves with the next read.
A refused answer (a stale version, a turn that ended, a turn that cannot take
it, such as one in Plan mode, an unreachable host) shows one quiet line in the
row saying why, and then the card re-reads; a row the host no longer lists stays
until the next read or the next minute so the line can be seen. A Code answer
the provider received counts as answered even when the host then stopped the
turn; which Code results count as refused is in
[Host reads and commands](host-reads-and-commands.md#answering-a-waiting-request).
The command palette and the open Code thread read Code answers the same way,
and the open thread keeps a refused request and adds the host's reason to its
waiting line.
The card reads the list when it mounts, on the Machine change feed's Chat,
Work, and Code navigation topics, and when the shell settings or the window
workspace change (neither has a feed topic). Signals that arrive while a read
is in flight become one more read once it lands, so a streaming reply does not
start a host read per delta.

### Working now

**Working now** follows Needs you, on by default, never unavailable. It lists
the threads executing now (the navigation rows the host projects as `working`,
the sidebar's Running rule, so a snoozed or completed row is never listed) and
the agent runs in progress from the AgentRun projection, most recently moved
first. Work lists its Chat and Work threads together and Code its Code threads,
as the sidebar's Running count does. A row shows the provider mark, the title, a
step line, and a time. The step line is the most live thing the host knows, in
this order: the running turn's own step (`Command: bun run test`, in monospace,
or "Waiting for approval" / "Waiting for your answer" in plain text), the
board's activity line on Code, the task of the agent run working in the thread,
how far its plan has come, or the Project name when the host said nothing. A
turn the host reports a start time for says how long it has run ("Running
12m"), as does an agent run; a thread whose host reports none (an older host)
says when it last moved ("Active 4m ago"). The time is read at minute
resolution from the shell's once-a-minute clock. A host name appears only when the window is
reading a host that is not this computer. A run reports under the running thread
it belongs to rather than as a second row, and is its own row only when its
thread is resting. At most five rows show, then **+N more**, which opens the
Running view (the Board; Chat's Running tile opens Activity). A row opens its
thread. The card reads what the window's controllers already hold; the run list
is one read when the card mounts and again when the thread lists change, so it
adds no timer, and a window sees only what its own authority returns. Working
now and the Computers card share that one read: at most one is
in flight, and the changes that arrive meanwhile (a streaming Chat reply moves
the thread lists on every delta) become one more read once it lands. The turn
start and step ride on the same navigation rows as the executing flag (see
[Architecture: persistence](../architecture.md#persistence), fast thread
reads), so a remote window sees them for exactly the threads it can already
list.

### Running services

**Running services** follows Working now, on by default. It lists the dev servers
and other listeners running in the host's Code Projects: the Code Environment's
Local servers read host-wide, across every active Code Project the Project
bootstrap lists, which today does not vary by window (see
[Architecture: security and authority](../architecture.md#security-and-authority),
Local servers and Running services). A row is two lines: the server's name (its
framework, else its runtime) and port with the Project and the branch or thread
it belongs to on the same line, cut from the end, then
its health with a glyph and a word ("Listening", "Not responding", "Not
checked"; never a colour), and the host's name only when the window is reading a
computer that is not this one. A server Octant owns says nothing more; any other
says **Not owned by Octant**. Such a server is listed only while nothing names
another editor as its starter, which does not show who did: one an earlier
Octant session left behind looks the same as one started in Terminal, by Claude
Code, or by Codex, so neither the row nor its Stop confirmation says Octant
started it. Each row
has **Open** and **Stop**. Open places the page the host prepared: as a Browser
tab of the thread whose own worktree the server runs in, otherwise in this
computer's own browser, and only there, so a window reading another computer
never opens that computer's loopback address on its own. In the desktop app,
a window whose Environments filter is narrowed to one connected paired
computer lists that computer's services instead, names it, and offers an
Octant-owned, listening server in a thread **Open** and **Open in browser**,
which show the page live on this computer (see
[Architecture: security and authority](../architecture.md#security-and-authority),
Forwarder and signer on the device). Each row there also offers **Forward
port**, which forwards the port as raw TCP to this computer's loopback for an
hour (Port forwards in the same section) whether or not it answers as a web
server, and says on the row that anything on this computer can connect; a
server whose socket `127.0.0.1` does not reach (bound only to IPv6 loopback
or to a LAN address) is not offered it, since the forward dials `127.0.0.1`;
the host says which rows are forwardable from the bound address it observed,
not from the address its web probe tried. A row there without Open says in one line
why it opens only on that computer, and a refusal shows on the row. While that
computer is not connected, the card says it cannot check it rather than
listing this computer's servers under its name. Stop is the
Environment's authorized stop unchanged: a server Octant owns stops at once, one
it does not own asks for the same confirmation naming process, folder, and port,
and a Stop the host will not offer (a server in a Plan thread's own worktree,
today, a server Octant does not own from a paired device) is explained in a line
with no
control. A server in the Project folder itself is no one thread's, so it is
judged as the person's own, approval-gated, even when a Plan thread works in
that folder. At most five rows show, then
**+N more listening**. The card reads when it mounts and then every five
seconds, the Environment panel's cadence, and only while the window is visible;
a card that is off, or a start screen that is not showing, scans nothing. When
the host cannot scan, the card says it could not check rather than that nothing
is running, and a refused refresh keeps the last listing. A window with no Code
Project sees an empty card.

### Pull requests

**Pull requests** follows Running services, on by default, and only on a Code
start screen. It is hidden — and left out of Customize — unless the Pull requests
destination is offered and its read is allowed: no connection, insecure token
storage, or a missing pull-request capability hides it, the same gate that
refuses that destination's read. It lists open pull requests across every Code
Project the window can access, from the cached Project pull-request snapshot.
Opening the card reads that cached snapshot and does not poll; the existing
per-Project refresh cadence, an explicit refresh on the Pull requests
workspace, and that page's
[first-visit fetch](workspace.md#boards-and-integrations) are what move the
list. Two groups: **Waiting on your review**
(a review was requested from the signed-in person) and **Yours** (authored by
that person). A pull request that is both is listed once, under waiting.
Anything that is neither is left out. A row shows the title, a short
repository and number (`repo#12`), and the words for checks (passed, failed,
running, none) and review (approved, changes requested, in review, draft). A
draft says draft rather than a decision. At most six rows show, then **+N
more**, which opens Pull requests. A row opens that pull request's existing
review for its Project. The read is one query of the window's authorized
snapshot, so a remote window sees only the Projects it was granted.

The card says "Nothing is waiting on you." only when the read succeeded and a
refresh has reached every connected Project. The snapshot moves only on an
explicit refresh, the Pull requests page's first-visit fetch or a Project's
opt-in cadence, which is off by default, so a host where none of these has run
has not looked. A read that fails or is refused
says "Octant could not read pull requests." A snapshot no refresh has reached
says "Pull requests have not been checked yet.", and one where some connected
Project was never refreshed says "Some Projects have not been checked yet.";
both offer **Open Pull requests**, where the refresh is, and that page's own
never-refreshed state says "Pull requests have not been checked yet" in the same
words. These caveats speak only for the Project snapshot: when the start screen's
read of the GitHub account itself (its assigned issues, review requests and own
pull requests, across every repository) has answered, GitHub has been looked at
and the list drops them, because one listed the account's pull requests right
above "Pull requests have not been checked yet." (maintainer report,
2026-11-29). When the latest
refresh failed, the snapshot is as old as the last one that succeeded, and the
card says so from the snapshot's own freshness: "Last checked 3h ago." under
the rows, or "Nothing was waiting on you when checked 3h ago." Pull requests
and CI failures share one read of the snapshot when they mount together.

### CI failures

**CI failures** follows Pull requests, on by default, and only on a Code start
screen. It uses the same gate as Pull requests: no connection, insecure token
storage, or a missing pull-request capability hides it and leaves it out of
Customize. It lists failing checks the pull-request refresh already recorded,
on the signed-in person's open pull requests and on the current branches of
Code Projects. A current branch is the branch of an active thread's available
checkout; the card does not observe checkouts itself. A pull request from a fork
(the list read's `isCrossRepository`) never matches a current branch: its head
branch is a branch of the fork, whatever its name. A failing check that is
neither is left out. A row shows the check name, the repository and number
when the pull request is the person's (`repo#12`) or the branch when it is
only a current checkout, and how long ago the check finished failing. The
refresh's rollup carries the name and the finish time; it does not carry a
log, so a row never invents one. At most five rows show, most recently failed
first. The card hides when it has nothing to show — there is no empty line —
which is its default. **Start a fix** opens a new Code task draft in that
Project with the failing branch as its chosen base branch and a new worktree as
its workspace, since the current checkout may be on another branch; the
checkout's head does not replace that branch. The pull request, check, branch,
and repository are already written in; the rollup carries no failure text, so
the draft quotes none. Sending, switching the draft's Project, or starting a
new draft lets go of that branch, wherever the new draft is started: the
sidebar's New thread, the command palette, thread search, or the menu bar's Start
new agent all start the same clean draft. A pull request from a fork offers no
Start a fix, since its branch is not in the Project. It does not start a turn; the person sends
it. Opening the card reads the same cached snapshot
Pull requests reads and adds no poll.

### Computers

**Computers** follows CI failures, on by default, on Chat, Work, and Code. It
leaves the grid while the only computer is this one and no agent is running
on it, including while that count is still landing, so a quiet start screen
does not open on host gauges. It comes back when a second computer is
connected or an agent is running. Customize still lists it. It lists every
host this window is connected to: this computer, paired remote hosts, devboxes,
and servers. A row names the host and says whether it is connected,
reconnecting, or offline — the word, not colour alone. A connected or
reconnecting host this window may read shows its core count, total memory, and
small monochrome bars for CPU, memory, and disk, each with a percentage. Disk
is left out when the volume could not be read. A host that is connected but
which this window has no authority to read shows as connected with no figures.
An offline host shows when it was last seen and no bars. A read that fails
drops that host's figures until a later read succeeds, rather than showing old
figures as current. The host this window was opened from reports how many
agents run there, and that count opens Running with the environment filter set
to the host; any other host does not report one, so its row shows no count.
At most four hosts show, then **+N more**. The card reads each host's load only
while it is mounted and the window is visible (not minimised, on another space,
or behind another tab), about every ten seconds, and stops when the window is
hidden; a window that is visible but not focused still reads. It never polls in
the background. A host whose last read has not answered is not asked again, a
read that takes longer than five seconds is abandoned and leaves that host
without figures, and leaving the start screen cancels the reads in flight.

### Activity timeframes

Code Home's start screen carries an **Activity** section below the card
area; the New thread draft and the other modes' starts share the card
registry but never the panel. The section holds four cards — **Pull
requests merged**, **Issues closed**, **Releases published** and
**Successful runs** — each counting work over a named timeframe against
the matching previous stretch. Its header is the list's heading line (the
title in 12px meta ink on the rows' glyph column) and holds one shared timeframe
control, a **Refresh activity** button and a **Customize activity** dialog
with the history source, a show/hide and reorder for each card, and a
per-card timeframe pin shown at the card's header end. Every card draws
the same rows — its count as the figure, one context line, and the source
it read — so loading, empty, unavailable and ready cards keep one shape. A
card is a tile on the ordinary card: its 16px glyph and its name as a caption
at the 13px detail step in secondary ink and regular weight, so the figure
under it is what the eye meets first (maintainer request, 2026-11-30).
The count itself opens a drill-down dialog listing the records (at most 25
a page against the frozen snapshot); a run opens its thread, a pull
request or issue opens its GitHub page. The context line compares the
count to the previous stretch only when the read is complete, and every
card always names where its answer came from — **Your GitHub account** or
**Recorded by Octant**. Runs always read Octant's journal; the source
choice applies to the three delivery cards.

Recording is journaled: a confirmed pull-request merge, each issue closure
it caused, and every finished run become one activity fact per linked
thread; an issue outside the pull request's own repository is not counted. Facts dedupe by identity, so a delivery witnessed by several
threads counts once, and a run's first terminal state wins. A delivery
title longer than 256 UTF-8 bytes is cut on a code-point boundary rather
than dropping the record. A run counts as canceled when the person stopped
it: Chat, Work and agent runs journal a cancelled outcome, and a Code turn
counts as canceled when the journal recorded the person's stop request
before it was interrupted. Any other interruption, such as a restart,
counts as failed.

The read authorizes every record against the thread that witnessed it and
freezes the answer in a snapshot that the drill-down pages from. Losing
access to any witness, including one that counted only toward the
comparison, or a change to the Project set expires the snapshot, and the
page answers `authorization-changed` with no totals.

A GitHub source answers through the connected account's `gh` and counts
only that account's own merges, closures and releases. Each card is a
date-bounded read per connected repository: merges and closures through
GitHub's issue search, releases through the repository's own list. A
release counts when that account created it and it was published inside
the range. The release list is ordered by creation, so the walk stops 30
days before the range begins, and a draft created earlier than that and
published inside the range is not counted. A card reads partial only when a repository could not be read
or a range holds more than 200 matches per repository, and it says so when
its read is partial, stale or unavailable. A signed-out account is the Octant
fallback with its own line ("GitHub is not connected — showing what Octant
recorded."); a connected account whose read reached nothing (GitHub activity
off, a missing read scope, or no Project on GitHub) says "GitHub activity is not
available for your Projects.", never "Not connected.", which sat beside that
account's own issues and pull requests (maintainer report, 2026-11-29).

The choices are per device and travel inside the existing card
order/visibility store: every card follows one shared timeframe, **This
week** by default, reads the signed-in GitHub account by default, and up to
four cards may be pinned to their own timeframe.

A timeframe resolves to a half-open
`[start, end)` instant window plus an optional comparison window in the
person's own time zone and week start (Sunday = 0 through Saturday = 6).
**Today**, **This week**, **This month** and **This year** run from the
local period start to now and compare the same wall-clock position already
elapsed in the previous period — Wednesday to last Wednesday at the same
wall time, even across a daylight-saving shift — capped at the previous
period's end and omitted while the current period has just begun.
**Yesterday** and **Last month** take the whole civil period against the
whole previous one, so a skipped or repeated hour reads as a 23- or 25-hour
day. **Last 24 hours** counts exact elapsed milliseconds against the
preceding exact 24; **Total** runs unbounded to now with no comparison. A
custom pair of strict `YYYY-MM-DD` dates covers both whole local days,
refuses impossible or reversed dates, and compares the equally many civil
days before it.

For Code Home, a confirmed repository access loss invalidates cached reads
and frozen pages for that account and repository, even when it contributed
only to a comparison. An older read still in flight cannot restore those
records, and the initial view is refused the same way when the admitted
Project or repository set itself changes while the read is gathered.

## Needs you across surfaces

**Needs you** surfaces (a start-screen card, answering from Board cards, the
command palette, the Inbox, and the Review page for decisions) each read the same host list described with the Needs you
card above (the pending-requests read); each surface's own paragraph says when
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
from the host's next list. The Inbox lists each decision, each waiting subagent, and each agent's own
harness approval as the same row (a decision answered in place, a subagent
request reviewed in its Agents tab, an approval reviewed in its thread, where
the approval card decides it), above its other waiting threads, and a thread
with a listed approval is not listed again as waiting for approval. The Inbox
is a triage view: a line under its title reads "N waiting", with "· M urgent" in
the warning colour when any decision is marked urgent, and a single-choice group
of chips (**All**, **Urgent**, **Decide**, **Stuck**, **Finished**, each with its
count) narrows it. Urgent is the decisions marked urgent, Decide every decision
and proposal, Stuck every approval, question and waiting subagent, and Finished the threads
whose turn ended and wait for what is next. A chip with nothing stays in place
with a count of 0, and its list says so in one line. Only All also shows the
assigned GitHub and Linear work, and a due follow-up shows under All only. The
waiting items are grouped under their Project (a folder mark, the Project name,
its count, and "N urgent" when any), with waits that belong to no Project under
"No Project". A group holding an urgent item that is not deferred comes first, then the group that
has waited longest; inside a group urgent items lead, then the oldest, then
deferred ones, urgent or not. The choice lives in the open Inbox and is not remembered. A
finished turn is never counted by the Inbox's tile or the dock badge, and All
does not list it; it belongs to To review (the Finished chip is the one place the
Inbox lists it), and its one-shot banner is unchanged. The list is read at a local
window or a paired device, which reads under its own scope. The card and the
Inbox also list the host's waiting asks (an MCP tool approval, a Project
memory or routine proposal, an image offer, a Browser approval or sign-in
card) as `WaitingAskRow`s: the thread, the Project, the wait, one line of
what is asked and the detail its card shows. A row offers the ask's two plain
answers only when the host marks it answerable in place, which the host
does for no kind today because each ask's card shows more than its row (a
Browser row names its profile and whether a terminal asked), and **Open thread**
always; on the card these rows take the places the requests leave under its
row limit, and the Inbox files them under their Project and counts them
under All and Stuck, except a memory or routine proposal, which the person
decides and Decide lists. Each ask's thread counts once toward the Inbox tile. The board, the command palette and the Review page list
requests only. What the list includes and leaves out is in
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

Chat, Work, and Code open on the same screen: one question at the top of a
column with one soft composer directly under it, then the mode's list; once a
thread starts, its composer is docked at the pane's foot. No mark stands over
the question. The hero asks "What are we building today?"
(the hero role: regular weight, -0.012em tracking, the primary ink in every
style and never the accent) at a window title's size, `--oct-text-xl` (20px)
on a 26px line, at every width. Until 2026-11-16 the Octant aperture stood
above it at 22px and the question was 26px (24px approved, which the type
scale has no step for); a logo over a large centred headline read as a web
page's hero, and the app's mark is already in the Dock and the window
(maintainer request).
With a Project chosen the question names it, "What should we work on in
{Project}?", on one line: a long name truncates with an ellipsis and the full
name is its title, and choosing another Project changes the words in place
without moving anything below.
On Code and Work one quiet line under it, at the detail step in muted ink,
says "Pick a project, or just start typing"; Chat's start screen is the
heading alone, and its composer's placeholder carries the sentence. The start screen names no time of day
and counts nothing: what is running and what waits for review live in the
sidebar. A start screen, with a Project chosen or not, has no tools of its own: no
right dock, no bottom panel, no controls for them in its header and no
uncommitted-changes count on the sheet's top row, and nothing opens them (no switch, shortcut or menu item). It stays
clean until a thread exists, and the tools come back with it (maintainer
request, 2026-11-18; before, a Code start screen with a Project offered the
Project's Terminal and Browser in the dock, and the top of the window showed the
checkout's change count, and a press on that count opened the dock on the home
screen). The composer never remounts when the Project is chosen, so the draft stays. Send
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

**Home** is where a mode lands with nothing chosen, and a **New thread** is the
same page with its Project named: the same question and composer in every
mode, then the mode's prompt suggestions (Code's cards; Chat's one row of
outline starter chips only before its first thread; Work has none) and the
card area (the list and the cards, on by default), with Code's agent home
(assigned work and Continue inside the list). The page scrolls and the
composer sits under the question. No start screen has
tabs or action tiles: adding a folder lives in the composer's Project picker. Their anatomy is in
[Start screen: presentation](#presentation); their
behavior is in [Workspace](workspace.md#start-screen-cards).

Chat, Work, and Code welcome composers share the composer's box (`--oct-radius-md`,
`--octant-shadow-md`) and one first-read hierarchy: one question, then the
composer. Starter actions appear only when recent work does not already give
the person a next step. In light the card is workspace white on the
`--octant-app-background` well, not the grey floating fill — that fill reads
as a sunken field. Code welcome keeps one stable question while Project and
Environment lead the one row of controls under the composer's box
(`.composer-tray--start`, the first child of `.composer-under`), with the
model and the mode at its end, on the page ground with no bar behind it
(maintainer request, 2026-11-29; the rule is in
[DESIGN.md: Composer row](../../DESIGN.md#composer-row)). The **Where** chip joins that row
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
creating a second environment model. Every create composer shows Environment
only when more than one host is known. With one host there is nothing to
choose, so no Environment control or label appears. With several, an existing
Project's fixed host reads as a label instead of a dropdown. Workspace remains on that rear card after the three primary choices;
nothing about delivery is asked up front (see [Voice](../../DESIGN.md#voice)). The Project
control is one menu: saved Projects to search, then New Project from folder
and New Project from GitHub repository. Choosing GitHub swaps the menu's body
for the managed-clone flow in place, so there is no second repository control
beside the Project. Access is
a titled menu in the row under the prompt card, and carries the
"Remember for this Project" switch.

The Code start screen's agent home (suggested prompts and the list) is laid out in
[Start screen: Code agent home](#code-agent-home). The start screen has no image-generation control: a job needs a thread to
land in, and the Image generator surface serves everything else. Attaching an
image is a composer affordance and is available here.

## Plan usage line

**Plan usage line.** On a start screen the chosen account's plan usage is one
quiet line of text above the box at its right edge, in the meta ink with
tabular figures: every observed window, led by its short name, with the share
left and the time to its reset, in words ("5h: 100% left, resets in 4h 59m ·
Week: 70% left, resets in 1d 19h"). The figures alone ("85% 4d 21h") left the
person to guess what they measured, and the shares alone ("60% left · 80%
left") which window each was (maintainer requests, 2026-11-29). The short name
is the window's length as the usage data names it ("5h", "Week", "Month"); two
windows that share one (a weekly window per model) each take their full name
("7-day window, opus"). A window at 80% used or more takes the warning ink, and one that is
spent takes the danger ink and reads "5h: limit reached, resets in 2h 26m", so
the standing is never
colour alone; each part's tooltip and accessible name give the window and its
standing in words ("5-hour window, codex: 8% left, close to its limit, resets
in 3h 17m"). No notice floats above the box, because one covered the heading on
a centred composer: the line alone says it, in the space it already holds, so
nothing moves when a window nears or reaches its limit. The line offers no other
account and never blocks sending: the provider's own limit decides whether a
turn runs. The model menu's rail lists accounts with room first and the ones at
their limit last, in the person's own order within each, and marks a limited
account with the danger dot and "Usage limit reached" (a near one with the
warning dot and "Near usage limit"); a readiness problem takes the dot first.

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
until changed in Settings › Chat & Work or Settings › Code, or for one Project) — and ends in one primary action, Start a task,
that opens the new-task composer in that Project. Setup also asks once whether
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
in a later session with no ready instance, the New thread composer in Work and
Code shows a primary **Set up a provider** action that opens Providers &
Models and returns to the same draft. The action leaves once any instance is
ready; the model picker takes its place. Profile,
appearance, the mode switches, and Navigator are not first-run steps: Profile
lives in Settings › General, Appearance in Settings › Look & feel, and
Navigator's models in a section of Settings › Octant Harness. No display name is inferred from the OS account. Continue retains
compact recent-task rows and their status and Git cues.
Empty Code entry offers folder setup and a direct route to Code settings; opening
that setting never turns on projectless threads.
A Work or Code pane with no thread and no Project is Home like any other: the
composer's Project picker offers adding a folder, and a provider that is not
ready shows **Set up a provider** in the composer's model control.

First run is a four-step wizard with a progress rail: Providers, Project, Model,
and Mode, in that order, followed by an uncounted readiness view titled Your first
task. Each step is pending, current, or completed. The marks are one set in one
circle size: the current step is a filled card with its number filled, a pending
step shows its number in a hairline ring, and a completed step shows a check.
The step's body is the one scroller; Back, Skip setup and Continue stand
below it, outside, so a long step never carries them out of view. Back, Skip
setup, Check this Mac again and Scan again are `secondary` buttons with their
fill at rest, never bare text. A group of
answers is drawn as a Settings group (inset rows, rounded card), and the Mode
step's choices are left-aligned rows that each lead with a radio mark. A
check means the person moved forward from that step and the host holds its
answer. A step nobody has reached stays pending even when its answer already
exists, such as a Project made earlier, and so does a step walked past without
one. The
Project step chooses the first thread's **Workspace** (Work or Code; Code alone
when Work is off; Chat Projects have no folder and are not offered) and its
folder with `OctantToggleGroup`. The choice is never labelled "Mode": that word
is the fourth step's (Auto, Ask first and the rest, as in the design system's
vocabulary), and two steps named "Mode" meant two things (maintainer request,
2026-11-29); Choose a folder… opens the same Project create surface as
the empty Work and Code pages, so making the folder a Git repository stays an
explicit choice there, and a folder created that way becomes the first task's
Project. The Model step writes to what a new task in that mode already starts
from: Work's default model in Work settings, and Code's default model for
Code, read from Code's settings whatever mode the window shows. Chat keeps its
own default, so the readiness view's model line names the mode it sets ("Opus
5.5 on Claude Code, for new Code threads"); a bare model name read as the
composer's, and Chat's composer showed a different one straight after
(maintainer request, 2026-11-29). The readiness view reports provider, Project,
and model separately; a missing fact opens its exact setup surface, and Start a task
appears only when all three hold. Its heading reads Ready to start only then and
otherwise names what is missing (Needs a provider and a model). Answers still write through to the settings
that own them. First run records its outcome only after every answer has landed. When
the host refused an answer, the first press of Skip setup or the primary action
says so in a warning notice and records nothing; the next press goes on without
that answer, so a refusing host can never leave the dialog impossible to leave.
A refused outcome is reported the same way and the dialog stays open.
The readiness view also offers an optional Explore capabilities card for Browser,
Computer use, helper agents and person memory. It reports current host settings,
uses labelled static examples and links to existing Settings controls. Computer use
shares the guided permission setup and working test from Settings, with saved
progress across relaunch. Setup is optional and never grants an agent app access. Dismissing
it changes no setting or readiness answer. It adds no step or progress count.
[Start screen](#optional-capability-card-in-your-first-task)
owns its behavior.

The dialog reads like Settings' calm rows. It holds one height for every step and
draws to its edges, with a subtly recessed step rail on the left, an open step
header without a dividing rule, and a single full-width footer bar anchoring Back
on the left and Skip setup / Continue on the right; when a step outgrows it, the
dialog scrolls as a whole, and no step or list draws a scroller of its own inside
the card.

The Providers step opens with one sentence, "Choose the AI providers Octant uses.
You can change this later in Settings.", with the rest behind **More**: Octant
runs on this computer, first run enables a detected Claude Code or Codex, and
other detected CLIs stay off until the person turns them on. A summary then names
what works ("Claude Code is ready", or "2 providers are ready: Claude Code and
Codex"; "can answer" when one of them is degraded), or says no provider is ready
yet. The rows follow in a rounded Settings card with inset row hairlines (never a
flat edge-to-edge table) in this order: providers that are on and can answer, then
installed ones that are off, then the rest, with a provider that is on and needs
attention ahead of those that are off or missing. Past the first five, rows fold
behind **Show N more**. Once the person has used a switch, rows keep their places
until they leave the step, so a switched row never jumps or folds out of sight.
Each row gives the provider's mark a dedicated leading column so the name and its
one state line (dot plus word, matching Settings › Providers & Models) share one
vertical edge, with the switch on the trailing edge whose accessible name states
the provider and that state. The state is
Ready, a problem word (No models, Sign-in required, Credential unavailable,
Unreachable, Incompatible, Degraded, Checking, Not checked), or for a provider
that is off: Installed · off when the latest scan found it, Not installed only
when the scan searched where it should be and found that runtime nowhere, and
Off otherwise. While the provider registry is loading or unreachable, no row claims
Ready. The full reason and remedy for a problem are in Settings › Providers &
Models.

## Verification

- Card area, registry, and Customize: `apps/web/src/home/HomeDashboard.test.tsx`
  and `apps/web/src/home/homeCards.test.ts`.
- Each card: the `*Card.test.tsx` suite beside it in `apps/web/src/home/`, plus
  `workingNow.test.ts`, `pullRequests.test.ts`, and `ciFailures.test.ts`.
- Tabs and Stop: `apps/web/src/home/HomeComposerTabs.test.tsx`,
  `RunningTab.test.tsx`, and `stopRunningRow.test.ts`.
- The list: `apps/web/src/home/homeListModel.test.ts`, `homeListRows.test.ts` and `HomeDashboard.test.tsx`.
- Render changed cards at desktop and phone width with and without data, and
  with the read refused.
