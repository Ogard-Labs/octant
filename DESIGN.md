# Octant design system

This is the visual specification for Octant: desktop and web, the phone, the
public documentation and the marketing site. It holds:

1. [Principles](#principles): what the look is for, in six rules.
2. [Foundations](#foundations): colour, translucency, type, spacing, radii,
   heights, icons, lines, depth, motion, focus, layers and the appearance
   choices a person can make. Each value is a token, defined once.
3. [Window frame](#window-frame): the two grounds, the stage's headers, the
   window's controls, the rail, the sidebar and the docks.
4. [Components](#components): one specification for each shared adapter in
   `apps/web/src/ui/base`.
5. [Patterns](#patterns): arrangements several screens share.
6. [Enforcement](#enforcement): what the checks and contract tests pin.

What one screen shows and does lives in the topic file that owns it. This
document is the system those files build with; they never define a second
palette, type scale, radius or control.

| Screen or tool                                                                                                                            | Owner                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Shell grid, pane bar, content tabs, sidebar, icon rail, right dock, panel tabs, Environment, Browser, Board, Zen, What's new, guided tour | [Workspace: Presentation](docs/design/workspace-presentation.md)                 |
| Turn header, transcript, composer behaviour, model picker, access picker, context meter, message queue                                    | [Thread view](docs/design/thread-view.md)                                        |
| Welcome screen, Code Home, first run                                                                                                      | [Start screen](docs/design/start-screen.md)                                      |
| Settings navigation, groups and pages, Appearance, Permissions, Usage                                                                     | [Settings](docs/design/settings.md)                                              |
| The picture or drawn field behind pages                                                                                                   | [Application ground](docs/design/application-ground.md)                          |
| Canvas charts, tables, mockups and designs                                                                                                | [Canvas visuals](docs/design/canvas-visuals.md)                                  |
| Moving a thread, Prepare to shut down                                                                                                     | [Linked computers](docs/design/hub-and-spokes.md#moving-a-personal-conversation) |
| Browser captures strip and Draw on page                                                                                                   | [Browser captures](docs/design/browser-captures.md)                              |

[Workspace behavior](docs/design/workspace.md) owns navigation and pane
interaction; [architecture](docs/architecture.md) owns system and authority
boundaries. The tokens a website or another app consumes are generated from the
same stylesheets and described in
[Design tokens and the app feel](docs/design/design-tokens.md).

## Principles

1. **Quiet depth.** Controls keep flat fills and the window's frame is always
   flat. Cards and the open thread's row are flat too, until a person asks
   [Depth](#depth) for a shared highlight and shadow on them. Depth changes no
   dimensions, hit areas, base colours or pane dividers.
2. **Two flat grounds, one line.** The window is two grounds side by side: the
   sidebar's, which the rail and the thread list stand on, and the page's, which
   holds the work. The sidebar is a step darker, in light and in dark, and one
   hairline parts the two from the window's top edge to its foot. Nothing is
   drawn round either: no card, gap, corner or shadow
   ([Window frame](#window-frame)). On the page, panes
   touch, share one line and one tone. Hierarchy comes from
   type (size first, then weight), space and fills, not from stacked boxes.
3. **Soft corners on one scale.** Four radii and a round exception. A control
   is 8px, a container 12px, a floating surface 16px, a dialog 20px; a corner
   inside another corner is concentric.
4. **Depth only for what floats.** Menus, popovers, hover cards, toasts,
   dialogs, sheets and the composer cast a shadow. Nothing else
   does at the default depth.
5. **Translucent when asked, legible always.** With window glass on, the
   window's two grounds are see-through tints and every card, row and control is
   an ink wash over them. Text keeps its contrast floor on every material; when a
   material cannot hold it, the surface goes denser, never the text fainter.
6. **Colour carries meaning.** Colour is the default style. Mono quiets decorative
   accents and retains status and diff colours. A hue names a state, a Project, a kind of Canvas or a
   provider, and always comes with a shape or a word.
7. **Nothing moves under the pointer.** Clicking, choosing or typing never moves
   another control. A control that a choice adds or removes keeps a reserved
   slot (hidden, not collapsed), a row keeps its items in one order in every
   state, and something appearing above an anchored surface (a notice above the
   composer) grows away from it instead of pushing it. Data still on its way
   never places what is already drawn: New thread's column stands a fixed
   distance from the stage's top whatever is under it, and Home holds a place
   for what the window already knows is waiting or working, and draws nothing
   over it later. The sidebar
   keeps the same list when a thread opens, with pictures requested before
   any row shows them. A placeholder stays until its content can paint, in the
   same box: a first read is never drawn as an empty section, and the content
   replaces the placeholder without a frame of neither. A popup opens at its final size and keeps it: data
   arriving, a choice made inside it or a toggle that reveals detail never
   resizes or moves it. Its width and height are fixed, a list scrolls inside
   them, loading draws skeleton rows of the real rows' height, and the rows a
   choice could add are laid out from the start, quiet and out of reach, never
   inserted. It hangs from its trigger's edge (above, aligned to its start or
   end, 6px off) and never covers the trigger; what it will show is read before
   it opens. The person's next click
   lands where they last saw the target. Only the person's own act of moving
   something (a drag, a resize, opening the sidebar) moves layout.

**Voice.** The same words, face and hierarchy travel to every surface.
Sentence case everywhere, product nouns keep their capital (Project, Chat,
Work, Code, Environment, Agents, Automations); nothing is uppercase except a
monospace identifier that already is. One title per page; a section note or row
description is one sentence. Numbers use English separators ("1,024", "4.1k").
A date that spells a weekday or a month is in English, as the sentence it stands
in is, with the day, month and clock in the order the computer's own region uses
(`interfaceLocale`): a Norwegian computer once read "Wakes lør. 27. des." An empty state's title has no closing period. Copy
about the host says "this Mac" and "Keychain" only when the host reports macOS,
"this computer" and "credential store" otherwise. Vocabulary: `this computer`,
`Project`, `thread`, `artifact` (see [artifacts](docs/design/canvas.md)),
`Agents`, `Automations`, `checkout`, `worktree`, `base
branch`, `Environment`, `access` (what an agent may do without asking under
Plan, Ask first, Accept edits, Auto or Full access), and the state words in
the [state table](#colour-roles-and-surfaces). Octant calls one thing by one name: the computer Octant runs on is
`this computer` (or `this Mac` on macOS, or `that computer` / `paired computer`
from a paired browser) rather than "host", "machine", or "server" (keeping
network hosts and SSH host aliases, cloud machines and state machines, and
remote, local dev, MCP, language, and model API servers distinct); Automations
are never "routines", threads are never "tasks" (keeping `side tasks`, the
agent's `Tasks` list, `To-dos`, background tasks, and run prompts distinct),
and agents a thread starts are `Agents` rather than "subagents", "helpers",
"child agents" or "child runs" (2026-12-29; keeping coordinator `workers` and
`test workers` distinct). The word "target" does not appear in the interface,
and neither does "designate": a person chooses a thread and stops using it
(2026-12-28).

**One thread list.** Use **New thread**, the title and the Project wherever
someone starts, finds, moves or resumes a thread. The host stores one type
of thread. Older commands and saved links still use Chat, Work and Code.
Show the folder, checkout or permission that matters to a decision.
Use [the scoped labels](docs/design/thread-lifecycle.md#one-thread-and-its-bindings)
when a setting or saved filter covers only some threads. Side Chat and
provider names keep their spelling.

**Plain words.** A sentence in the interface says what the person is waiting
for, what happened, or what to do next, in the words they use for it. It never
names the mechanism: nothing is "authoritative", no type's name from the code
appears (`AgentRun`), and "shell state" and "projection" give way to what
the person sees (the workspace, a Project's data). A loading state is its title
alone ("Loading workspace"); a line under the spinner stays only where it says
what the title cannot: what to do with a draft while the window reconnects,
that the paired computer will be asked to approve a browser being paired, and
that the browser's key stays on its device. Until 2026-11-25 the first sentence
the app showed was "Loading authoritative shell state.", and thirty loading
states repeated their title as a message (maintainer request).

Avoid dashboard walls, neon developer styling, permanent low-frequency
controls, oversized setup cards, pill-shaped controls and invented data. The
one decorative thing is the [application ground](docs/design/application-ground.md).

## Foundations

The default interface size is 14px. The ladder uses a 13px reference, so `--oct-text-step` is `14/13` at the default. Each type token scales smoothly and rounds to a whole pixel ([Type](#type)). Type and control heights scale
with the Appearance interface size; spacing, icons and radii do not.

### Colour roles and surfaces

The theme roles live in `packages/theme/src/tokens.ts`, and the window paints them
as written, whatever Transparency is; the renderer fallback in
`apps/web/src/styles.css` mirrors them. Every neutral is one cool grey, from the
sidebar to the strong ink: dark mode is a near-black page beside a darker sidebar,
light mode a white page beside a pale grey one, and one indigo is the default
accent in both.

| Role                   | CSS variable                 | Dark      | Light     | Use                                                                                                                                                                 |
| ---------------------- | ---------------------------- | --------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application background | `--octant-app-background`    | `#0e0f12` | `#f0f1f4` | Page ground of standalone pages; painted as the page's colour                                                                                                       |
| Sidebar                | `--octant-sidebar(-opaque)`  | `#0e0f12` | `#f0f1f4` | The sidebar's ground: the rail and the thread list                                                                                                                  |
| Workspace              | `--octant-workspace`         | `#141519` | `#ffffff` | Reading surface; the page's colour, on an opaque window and under Glass                                                                                             |
| Floating               | `--octant-floating`          | `#212228` | `#ffffff` | Menus and dialogs of the approval view, editor widgets and explicit floating colour overrides                                                                       |
| Control                | `--octant-control`           | `#26272e` | `#eceef2` | Quiet control fill, secondary button; what a dark card and a float are stepped toward                                                                               |
| Control hover          | `--octant-control-hover`     | `#2f3038` | `#e2e4ea` | Pointed-at control                                                                                                                                                  |
| Control pressed        | `--octant-control-pressed`   | `#393b44` | `#d5d8e0` | Pressed control                                                                                                                                                     |
| Border                 | `--octant-border`            | `#2a2b32` | `#dfe1e7` | Theme border (opaque); an outline button's edge; dividers prefer the ink hairline                                                                                   |
| Strong border          | `--octant-border-strong`     | `#44464f` | `#b9bdc7` | Field edges; increased-contrast lines                                                                                                                               |
| Strong divider         | `--octant-divider-strong`    | `#8b8e99` | `#6c717d` | Off switch edge, unchecked checkbox, slider track                                                                                                                   |
| Strong text            | `--octant-text-strong`       | `#eceef1` | `#16181d` | Page, dialog and thread titles, reply headings, the open tab, the selected row's title, a block's figure, the solid button's fill; the ink every wash is mixed from |
| Primary text           | `--octant-text-primary`      | `#d8dadf` | `#2a2d35` | Reading text (replies, the composer), row labels, menu options, navigation names                                                                                    |
| Secondary text         | `--octant-text-secondary`    | `#a8abb4` | `#4a4f5a` | Section labels, details, the Project's name in the breadcrumb, a resting tab, an idle thread row's title                                                            |
| Muted text             | `--octant-text-muted`        | `#868a94` | `#646a76` | Meta lines, timestamps, counts, identifiers, navigation group captions, icons at rest                                                                               |
| Faint text             | `--octant-text-faint`        | `#5b5f69` | `#9a9faa` | Disabled text; no contrast contract (a shared field's placeholder is a hint at 4.5–5.4∶1: the page's muted ink, in floats too)                                      |
| Accent                 | `--octant-accent`            | `#5666ee` | `#4656e0` | Checked switches, checked boxes, sliders, active scheme ring, unread marks; primary solid buttons take `--octant-text-strong`                                       |
| Accent text            | `--octant-accent-text`       | `#a9b2ff` | `#3a49cc` | Accent as text, held to 4.5:1                                                                                                                                       |
| Accent foreground      | `--octant-accent-foreground` | `#ffffff` | `#ffffff` | Text and checked switch thumb on the accent fill                                                                                                                    |
| Selection              | `--octant-selection`         | `#2a2b32` | `#e9ebf0` | The row the pointer or keyboard is on in a scrolling picker (opaque so it never shifts); a chosen row is a check, never this fill                                   |
| Scrim                  | `--octant-scrim`             | `#000000` | `#000000` | Opaque by contract; mixed to a wash where used                                                                                                                      |

**Pull-request roles.** `--oct-pr-open`, `--oct-pr-queued`, `--oct-pr-merged`,
`--oct-pr-closed`, `--oct-pr-draft` and `--oct-link` are defined once in
`octant.css` as the host's own green, amber (the merge queue's), purple, red,
grey and blue, a dark and a light value each, so
a state reads as it does on the host; the theme's success and danger inks are
tuned to sit quietly in a sentence and read weak as a state. A state has no
fill, with one exception: at the head of a request or an issue, on its page and on
its preview card, it is a 24px pill, the state's
glyph and word in its ink on 14% of that ink (`.pr-state-pill`), because there
it is the first fact of a page and not one of many in a row. It is never a solid
badge. On a pull request's page and in its Review pane every mark takes these
inks, the checks, the reviews and the line counts too: a second green beside the
first read as a second meaning. Mono keeps links neutral and retains state colours. A reference's
glyph, number and state word share the same role in prose, tables, lists, menus,
previews and details. Open is green, merged or explicitly completed purple,
closed red, and draft, duplicate, not planned or unreported neutral grey.
Additions use green and deletions red with their signs intact. Unknown state
stays unknown until observed. Checks and review have independent marks.

_Why the five steps._ The measured window drew its text in `#f5f5f7`, 96%
white, on two thirds of all characters, every sidebar title included
at weight 500, with secondary and muted only nine points apart (maintainer
decision, 2026-12-04, from two drawn levels: Quiet). The dark steps were still
96, 90, 75, 58 and 40% white, and under Glass most of the window took the two
brightest, so everything on it asked to be read at once (maintainer request,
2026-12-27: the text was "screaming"). On the dark page the steps are now about
93, 86, 68, 55 and 38% white, strong at 15.7:1 and the reading ink at 13:1, and
the light steps stand as they were. Among text, weight 500 belongs to strong
(and a sidebar row's state word): a name in a row, a setting's label and an
Environment row's name are regular. Meta keeps 4.5:1 on the page and on the
sidebar's ground, while faint carries none. Increased contrast keeps its own high-contrast inks (strong takes
the primary one, faint the muted one). Every built-in preset carries all five,
a tinted one derived from its own hue at the same lightness. The phone, exported
files and the terminal UI take the same steps (maintainer decision, 2026-12-04):
titles and headings in strong, text in the reading ink, then secondary and meta.
Where their small text sits on a fill that stands off the page, it keeps 4.5:1 as
a lit row does: the phone moves its meta ink toward secondary only as far as its
cards and controls need and draws a selected row's meta in the secondary ink, an
export sets small text that can sit on a fill (a mind map's note, a sequence
message's label) in the secondary ink, and the terminal UI keeps its dimmed hints
in the secondary ink, which the terminal's dim takes a step down. The phone keeps
its own type weights; the steps change only its inks. A stored override of the reading ink made
before the strong step colours titles too, as it did.

_Why secondary stands well off meta._ In light the two were once 10 units apart, so an idle thread title and its meta line read as one step (maintainer decision, 2026-12-10). Secondary (`#4a4f5a`) sits between the reading ink (`#2a2d35`) and meta (`#646a76`), at 7.27:1 on the sidebar's ground and 8.21:1 on the page; in dark it is `#a8abb4`, 7.95:1 on the page beside meta's 5.28:1.

Menus use the secondary ink for shortcuts and descriptions in both modes.
On a highlighted row they move to the reading ink. Destructive menu items
retain their hue, mixing in 8% strong ink at rest and 24% on a highlighted
or pressed row to keep the label legible.

**The page and what is painted.** The window paints the theme's own colours. The
page is the workspace colour as written, and the application background and chrome
are painted as the page, so a standalone page and a pane are one sheet. An opaque
window, a window with a see-through sidebar and one under Glass therefore draw the
same page, sidebar and fills; Glass only adds its density.

_Why nothing is stepped off the theme._ Until 2026-12-26 an opaque dark window
painted its page 4.5% lighter than the workspace colour, in a warmer grey
(`#232322` for `#121214`), and shifted the sidebar, fills and borders after it,
while cards and menus were mixed from the shifted page with plain white. The same
menu came out in a different grey in each Transparency setting, and warm cards and
menus stood on a cool sidebar (maintainer decision, 2026-12-26).

Two things still move, and only as far as they must. The sidebar is painted at
least 0.026 of OKLab lightness darker than the page, because the two have only
their tones and one line to part them (1.05:1 in dark and 1.13:1 in light for the
default theme); where the page is itself nearly black it stops at black. A text
role that a preset draws too faint for a surface it stands on is deepened or
lifted until it reads. A colour the person set is painted as they set it.

**Derived surfaces.** The theme and stylesheets compute these at paint time. The
resolved values are for the default theme.

| Surface          | Token                                                   | Definition                                                                            | Dark      | Light     |
| ---------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------- | --------- | --------- |
| Page             | `--octant-workspace-base`, `--octant-panel-opaque`      | the workspace colour                                                                  | `#141519` | `#ffffff` |
| Sidebar's ground | `--octant-ground-opaque`                                | the sidebar role                                                                      | `#0e0f12` | `#f0f1f4` |
| Pane bar         | `--octant-sidebar-fill`                                 | the pane's own colour at 90% (100% under reduced transparency and increased contrast) |           |           |
| Card             | `--octant-card-surface`, `--octant-card`                | page stepped 40% toward the control fill in dark, 55% in light (sRGB)                 | `#1b1c21` | `#f5f6f8` |
| Composer         | `--oct-composer-tint`                                   | the card in dark, page with 90% white in light (sRGB)                                 | `#1b1c21` | `#ffffff` |
| Float            | `--octant-float`                                        | page stepped 72% toward the control fill in dark, 75% white in light (sRGB)           | `#212228` | `#ffffff` |
| Card that asks   | `--octant-decision-surface`                             | the float                                                                             | `#212228` | `#ffffff` |
| Float controls   | `--octant-float-control`, `-hover`, `-pressed`, `-line` | float mixed with 4 / 7 / 10 / 10% wash ink (sRGB)                                     |           |           |
| Settings group   | `--oct-settings-card-fill`                              | ink 2% over the page                                                                  |           |           |
| Well             | `--octant-well`                                         | black 34% (dark), the control colour at 65% (light)                                   |           |           |
| Inset            | `--octant-surface-inset`, `--octant-instrument-well`    | page with 14% black (oklab) in dark, 55% control mixed in (sRGB) in light             | `#0e0f12` | `#f5f6f8` |

_Why the steps run toward the control fill._ The page, a card, a menu and a control
are then four steps of one ladder in the theme's own hue. Mixed with white, a card
or a menu lost the hue of the page under it, and each preset's menus drifted toward
the same grey. A control colour the person set says nothing about cards, so there
the steps are plain white or black at 8% of the share.

The conversation, a pinned Environment and the tool panes share the page's
colour, and hairlines separate the columns. Toolbars and selected
items can rise one step.

_Why the light card is darker._ The page is the lightest thing in light, so a card
there steps down from it as a dark card steps up. At 1.08:1 (1.07:1 in dark) the
fill is quiet, and the card's hairline carries its edge.

Menus, pickers and dialogs take their hue from the theme's own page and control
fill, including tinted presets and Custom. An explicit Floating surface override
sets the popup colour directly for its mode. The same popup fill carries
sticky headings, and its own line separates the rail, search and settings.

Meta text is the muted ink (`--oct-meta`) in both themes. Hovered and
selected rows use secondary ink with 10% primary ink to keep
captions at or above 4.5:1 across the built-in presets.

**Washes.** Interior state is a share of the ink, so it lands at the same
weight on any fill and on glass. The ink is `--oct-wash-ink`: the strong text
ink on a dark theme, and on a light one the same hue with about seven times its
chroma. A near-black ink at 4 to 14% on white loses its hue, so search fields,
quiet buttons, selected rows and hairlines came out plain grey beside the
theme's cool controls; a neutral theme's ink has no chroma to raise and stays
neutral. The dimming behind a dialog on a light theme carries the same hue.

| Token                               | Value               | Use                                                       |
| ----------------------------------- | ------------------- | --------------------------------------------------------- |
| `--oct-wash-hover`                  | ink 4.5% (oklab)    | A pointed-at row in the sidebar, rail, Settings and lists |
| `--oct-wash-selected`               | ink 9.5% (oklab)    | The row a list is showing; the rail's current face        |
| `--oct-wash-pressed`                | ink 12.5% (oklab)   | A row or rail face under a pointer held down              |
| `--oct-fill-4` / `-3` / `-2` / `-1` | ink 4 / 6 / 8 / 14% | Tile faces, chips, a count badge                          |
| `--oct-fg-soft`                     | ink 7%              | A chip's resting fill                                     |

**Status.** Status roles pair a surface with its text; never rely on hue alone.

| Meaning  | Surface                                          | Text and border                                                             |
| -------- | ------------------------------------------------ | --------------------------------------------------------------------------- |
| Success  | `--octant-success-surface` `#14291f` / `#d3ecdf` | `--octant-success-text` `#46c08a` / `#16744a`                               |
| Warning  | `--octant-warning-surface` `#2f2413` / `#fcefd6` | `--octant-warning-text` `#f2b45a` / `#7a4700`; border `#c08a3a` / `#96681c` |
| Danger   | `--oct-danger-soft` (danger text 20%)            | `--octant-danger-text` `#ff7a7a` / `#b72a2a`                                |
| Addition | none                                             | `--octant-addition-text` `#46c08a` / `#16744a`                              |
| Deletion | none                                             | `--octant-deletion-text` `#ff7a7a` / `#b72a2a`                              |

Routine waiting and idle states are neutral. A state, empty or error message
draws its mark in neutral ink whatever went wrong; warning colour is for an
actionable warning only.

**A search hit** (2026-12-28) is marked in light like a marker pen:
`--oct-hit` `#ffe08a` behind the word and `--oct-hit-current` `#ffbf47` behind
the one a find stands on, with a 3px corner, in the primary ink, which reads at
4.5:1 or more on both in every light preset. The sidebar's search, the full
search, Settings, Find in a thread, the editor and the terminal share the pair;
the engines that draw their own marks take it from `LIGHT_SEARCH_HIT` in the
theme package. It is one fixed yellow because the theme's warning hue is a dark
ink in light, and mixed from it the mark was brown. In dark each surface keeps
its own wash.

**One colour per meaning.** A state's tone, glyph and word come from one table
(`statusPresentation.ts` and `workPresentation.ts` in the theme package), so the
same state reads the same everywhere it is shown. No surface keeps a word, a
glyph or an ink of its own for a state. The phone reads the same
table: `apps/mobile/src/ui/statusPresentation.ts` gives each tone the phone's
colour of the same role and each glyph an Ionicons name, which iOS draws as the
system symbol `symbols.ts` names for it. There are five tones:

| Tone        | Means                                                                                   | Ink                                                                       |
| ----------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Held        | Something waits until the person acts: an ask, an approval, a question, a reached limit | `--octant-warning-text`; `--oct-held-wash` (10%) where it needs a ground  |
| In progress | Work under way: a turn, a run, an agent, checks, a busy device                          | `--oct-in-progress`, the palette's blue; the accent swatch never moves it |
| Positive    | Open, passed, approved, added, finished, settled                                        | `--oct-success-fg`                                                        |
| Negative    | Closed, failed, changes requested, removed, cannot run                                  | `--oct-danger-fg`                                                         |
| Neutral     | Everything else: paused, waiting on something, queued, draft, modified, stale           | The text inks                                                             |

The state table, the same for a thread, a turn, an agent, a coordinator's
worker, a workflow run and an automation run (maintainer decision, 2026-12-23):

| Word       | Means                                                                     | Glyph         | Tone        |
| ---------- | ------------------------------------------------------------------------- | ------------- | ----------- |
| Needs you  | It waits on the person: a thread, a turn, a run, or the group of them     | see below     | Held        |
| Input      | The kind of request: a question, or to decide how to go on                | question mark | Held        |
| Permission | The kind of request: to be allowed something                              | shield        | Held        |
| Working    | A turn or run is under way, never Running or In progress                  | spinner       | In progress |
| Finished   | It came to an end. For a list of threads, see below the table             | check circle  | Positive    |
| Waiting    | On something that is not the person: a watch, a restart, another thread   | fading clock  | Neutral     |
| Paused     | Stopped before it was finished, with nothing under way                    | pause         | Neutral     |
| Settled    | Put aside until something happens in it. Said of a thread, never of a run | check circle  | Positive    |
| Failed     | It stopped on an error                                                    | cross circle  | Negative    |
| Limited    | A provider's usage limit holds it                                         | alert         | Held        |

**Needs you** is the state's one word wherever a thread, a turn or a run says how it
stands (maintainer decision, 2026-12-27). Its mark is that of what is asked, the
shield or the question mark, and the question mark over a mixed group. **Input** and
**Permission** name the kind where the state is said already: on an item under a
**Needs you** heading, in a list of decisions, on a held call, on the request's own
card, and in the longer words of a tooltip or a name ("Needs you: permission").

A state's word stands beside its mark and takes the mark's colour only for what waits
on the person or went wrong (Needs you, Limited, Failed). Every other word keeps
the ink of its line.

Of a thread, **Finished** is what is new to the person in the sidebar, on Home
and in the menu bar (it ended and they have not opened it since) and what is not
settled yet on the Board and in the Inbox, whose heading says so
([what Finished means](docs/design/workspace.md#what-finished-means)).

A run adds words a thread has no use for: Queued, Starting, Interrupted,
Cancelled, Stopped and Skipped, and a worker adds Idle and In review, says Failed
wherever it is listed when its latest turn failed, and shows
Settled with a plain check in the neutral tone.
A run the host paused until the person answers keeps the pause glyph in the held
tone. A list cut into groups draws them in the domain policy's order, Needs you,
Working, Finished, Waiting, Paused, Settled, and leaves out a group with nothing in
it. A group's heading says once what its items share, so no row or card under it
repeats the state.

Amber is the held tone and nothing else. Working, queued, modified, favourite
and remaining capacity are never amber, and nothing takes an amber border. No
card, notice or word chip is amber: a notice's warning mark is the strong ink,
and a chip's word keeps the neutral ink while its glyph takes the tone. A chip
with no glyph colours its word when the state passed or failed. A pull request's glyph
takes the host's state colours (`--oct-pr-*`) for its state alone; its checks
and its review say theirs in a word or a mark of their own (maintainer
decisions, 2026-12-07 and 2026-12-08).

**Palette roles.** Eight categorical hues (`--octant-palette-red`, `-orange`,
`-yellow`, `-green`, `-teal`, `-blue`, `-purple`, `-pink`; read through
`--oct-colour-*` in `styles/colour.css`) name Projects, Canvas kinds, provider
status and file kinds in the Files tree (each kind's hue beside its own glyph,
under Colour alone; maintainer decision, 2026-12-10). Chart series keep six
hues of their own, with no amber
([Canvas visuals](docs/design/canvas-visuals.md)). Every mark pairs its hue with
a label, icon, pattern or border style.

**Mono and custom themes.** Settings › Appearance › Style chooses Colour (the
default) or Mono; the root carries `data-octant-style`. Mono swaps in the ink
accent (`#f5f5f7` / `#141414`), the text on it, the neutral warning trio
(`MONO_STYLE_TOKENS`), grey tiles and marks; work under way draws in the
secondary ink, its spinner and word saying the state. A provider's logo follows the
style: under Colour it draws in its provider's own colour wherever it stands
(a thread row, the model picker, a subagent row, Settings), from one table in
the theme package (`PROVIDER_GLYPH_COLOR_FALLBACKS`); a provider whose own mark
is black or white has no entry and draws in the text ink, and under Mono every
logo is an ink mark (maintainer request, 2026-11-16). A provider's usage marks
(the rail's ring, a limit bar, a series in Settings › Usage) take the same hue, and a
provider whose logo is an ink mark keeps one for them from a second table
(`PROVIDER_USAGE_COLOR_FALLBACKS`), so its usage does not draw in the grey of
every other such provider (maintainer request, 2026-12-09). The ring and the bar
take the mark's exact colour. In Settings › Usage any two providers can stand on
each other, where the exact colours could not all be told apart, so a series takes
the nearest shade of its hue that holds against every other one, with red-green
colour blindness too, and 3:1 on every bundled theme's page and card
(`PROVIDER_HISTORY_COLOR_FALLBACKS`, light and dark; a test measures every pair
and every ground, 2026-12-28). Increased contrast always draws
Mono. Bundled presets lean every role toward one hue and carry their accent; a
custom theme overrides only validated roles, and an incomplete or low-contrast
import falls back. Every derived surface and wash above is computed from the
resolved roles, so a preset or custom theme gets the same ladder without
writing it. A swatch sets the fill and the ink on that fill. Active glyphs
and text use the chosen hue with OKLCH lightness adjusted for 4.5:1 on their
surfaces. Mono uses neutral ink for these details. A valid explicit
`--octant-accent-text` override wins in either style. Swatches leave status, diff and
category colours alone. Mono is a swatch, drawn as the ink and the page split on the diagonal
(it writes no colour, and drawn in the ink alone it matched White's dot on a dark
page; maintainer request, 2026-11-29). Swatches cover chromatic hues and neutrals (Steel,
Slate, Silver, Graphite, Carbon, White), and a swatch that cannot be seen on one
mode's page writes a mode-only override with a silver for that mode. Accent
swatches and their per-mode fills are in
[Settings: Appearance](docs/design/settings.md). The editor and terminal draw
from the same roles through `packages/theme/src/editorColors.ts` and
`terminalColors.ts`. A saved theme that is no longer available falls back to the default preset.

### Translucency

Window transparency is controlled by one **Transparency** scope (`Off`, `Sidebar`,
or `Window` — reading and writing `sidebarMaterial` and `workspaceMaterial`) and
an **Opacity** slider (`45%` to `90%`, stored as `glassTint`, shown whenever
Transparency is not `Off`) under Settings › Appearance › Window (maintainer
request, 2026-12-07). The scope is one row of three words, whose sentence says
what shows through now. Choosing `Sidebar` renders the native material behind the
icon rail and sidebar only (`.shell--sidebar-translucent`: the painted sidebar
colour at the density the chosen opacity gives a ground below, beside a page
that stays solid); choosing `Window`
extends transparency across
the whole window (`.shell--material-translucent`). It is active only when the
host reports the native material applied
(`html[data-octant-host-vibrancy="active"]`). The host withholds it under the
system's Reduce transparency, high contrast and thermal pressure (the system's
rich-animation hint, which reads false over screen sharing, is not a gate:
transparency is a material, not an animation); a browser window never has it.
While Transparency is chosen and the window is opaque, the row says why in one
sentence that starts "Transparency is off because", in place of the sentence on
what shows through and never as a line of its own (2026-12-28), naming the host's reason
(Reduce transparency, Increase contrast, thermal pressure, an unsupported
system) or, in a browser, that a browser window cannot be see-through. The desktop app
logs the gate's inputs, and each change of them, to its log.

**The native material, by platform.** Glass is the platform's own material
behind the web contents, with the coat below painted over it unchanged; no
CSS blur stands in for any of them.

| System                    | Material behind the coat                                                                                  |
| ------------------------- | --------------------------------------------------------------------------------------------------------- |
| macOS 26 and later        | Liquid Glass: AppKit's `NSGlassEffectView`, behind the web contents, with Electron's vibrancy unset       |
| Older macOS               | Electron's `vibrancy: "sidebar"` (`NSVisualEffectView`)                                                   |
| Windows 11 22H2 and later | Mica, Electron's `backgroundMaterial`, under the same Glass control (maintainer decision, 2026-11-28)     |
| Older Windows, and Linux  | none: an opaque framed `#141519` window, no simulated glass; the Glass row says the system is unsupported |

Liquid Glass comes from Octant's own small module, built with the macOS 26 SDK
and signed with the app (maintainer decision, 2026-11-28). It uses only public
AppKit, never a private backdrop or window-server API, and it is weak-linked,
so on an older macOS it loads and reports glass unavailable. When the module is
missing, fails to load or will not attach, that window keeps sidebar vibrancy:
the person asked for Glass and nothing in the system refuses it. Reduce
transparency, Increase contrast (on Windows, transparency effects off and a
contrast theme) and thermal pressure make the window opaque instead, and the
host takes the glass away or puts it back when those settings change. Mica starts
from the opaque frame colour, and the window's background turns clear only once
Mica is set, so it never flashes black or sharp. The renderer relaxes its
opaque wash only on the host's word that one of these materials is applied
(`html[data-octant-host-vibrancy="active"]`), whichever it is. Until then the
page paints the application background under the whole desktop window, macOS
full screen included: the rule keys on the desktop window's mark
(`html[data-octant-desktop-window="true"]`), not the titlebar inset's, which
drops in full screen. Keyed on the inset, the transparent window showed white
unpainted strips there wherever the shell did not reach (packaged app, macOS 27,
2026-11-29).

The native material sits above the application ground, which the renderer
draws inside the page: it never blurs, recolours, re-tints or covers the
dither, pixel or ASCII ground, and with Show behind set to Everything the
ground shows through the coat exactly as it does over vibrancy.

**Two colours at one density.** With glass on, the window paints its two grounds
once each, on the shell: the sidebar's colour up to the stage's left edge
(`--octant-window-surface`) and the page's after it (`--octant-stage-ground`), both
over the native material at the same density. The rail and the thread list are read
straight on the one, the stage with every dock tile and the bottom panel straight
on the other. No pane, tile or page paints a further coat
(`--octant-panel-surface` is clear), because stacked coats turn nearly opaque where
surfaces nest. The line between the two, and between panes, is ink 12% and
translucent, so it reads at one strength over whatever the window shows.

The two colours are the ones the opaque window paints: the theme's workspace and
sidebar, `#141519` and `#0e0f12` in dark, `#ffffff` and `#f0f1f4` in light, with the
sidebar held the same step darker.

The density is the coat with a second coat over it at 55%, written as one fill, and
never more than 90% in dark or 92% in light, so the window never reads nearly
opaque; a coat at or over that takes no second one. For a coat `c` it is
`1 - 0.45(1 - c)` up to that ceiling. An Opacity the person set in light may pass
it, up to 95.5%.

**Light lets less through than dark** (maintainer decision, 2026-12-29). The
slider is the coat itself in dark. In light its 45% to 90% spread evenly over a
coat of 76% to 90% (`LIGHT_GLASS_COAT_FLOOR`), so the thinnest light window is as
dense as light Strong and each step still changes it. Until a person moves it, the
slider stands where it paints the ground the window has (light 65% in Subtle, 45%
in Strong; `GLASS_TINT_RESTS`). _Why:_ with one floor for both, a light page at 45%
was `#c0c0c0` over a black desktop and a field's hint read 2.8:1 on it; the page is now
`#e3e3e3` there. The share of a dark desktop a dark theme takes in deepens it, while the
same share greys a white page.

| Level   | Token                                                                                                      | Dark  | Light |
| ------- | ---------------------------------------------------------------------------------------------------------- | ----- | ----- |
| Subtle  | Coat (`--octant-{workspace,sidebar}-translucent-subtle`)                                                   | 74%   | 88%   |
|         | Both grounds (`--octant-{workspace,sidebar}-ground-subtle`)                                                | 88.3% | 92.0% |
| Strong  | Coat (`--octant-{workspace,sidebar}-translucent-strong`)                                                   | 58%   | 76%   |
|         | Both grounds (`--octant-{workspace,sidebar}-ground-strong`)                                                | 81.1% | 89.2% |
| Opacity | The person's Opacity slider (45% to 90%, stored in `glassTint`; saved values under 45 clamp at paint time) |       |       |
|         | Both grounds at 45%                                                                                        | 75.3% | 89.2% |
|         | Both grounds at 90%                                                                                        | 90.0% | 95.5% |

The coat alone is still what a Tint sets, and what a start screen lays half of
over its picture ([Application ground](docs/design/application-ground.md)). A
sidebar that is glass on its own is as dense as a ground: at the bare coat a
caption falls to 2.5:1 over a white desktop in Strong, and to 1.6:1 at the lowest Opacity.

The default coats were 66% and 50% in dark and 84% and 70% in light until
2026-11-15, when the text of apps behind the window read through them too
clearly (maintainer request); a Tint a person stored is kept as set.

**Contrast floor.** The window must hold text over whatever the desktop shows. The
bound used is the native material at its worst: a white desktop behind a dark
theme and a black one behind a light theme, with no help from the material's
own tint. The density each ink needs there, computed from the default theme's role
colours and rounded up:

| Text role        | Dark: page | Dark: sidebar | Light: page | Light: sidebar |
| ---------------- | ---------- | ------------- | ----------- | -------------- |
| Strong, 4.5:1    | 63%        | 62%           | 51%         | 54%            |
| Primary, 4.5:1   | 69%        | 67%           | 58%         | 62%            |
| Secondary, 4.5:1 | 82%        | 80%           | 76%         | 80%            |
| Muted ink, 4.5:1 | 94%        | 92%           | 92%         | 97%            |

The dimmer an ink, the thicker the coat it needs over a bare bright desktop. So
under Glass the two quiet inks lift as far as the density asks, and no further.

- The coat is clamped at paint time to 45% in dark and 76% in light, where the
  grounds are 75.3% and 89.2%. The strong and reading inks hold 4.5:1 there on either ground, the reading
  ink at 5.8:1 or more. At a floor of 62% the
  dark coat matched a dark desktop's grey and the glass read as a solid fill. The
  native material's own tint, which already darkens (or, in light, lightens) what
  is behind, is not counted in these figures. The saved value is kept, so moving the
  floor needs no migration.
- Under Glass the secondary and the muted ink inside the shell both move toward the
  reading ink by one share, the least that gives the muted ink 4.5:1 on both
  grounds over the worst desktop at that density (`inksOverGlass`; the theme
  provider writes each level's pair). In dark Subtle they are `#b0b3bb` and
  `#9498a1`, in dark Strong `#bdc0c7` and `#aaaeb5`, and at the lowest Opacity
  `#c9cbd2` and `#bfc1c8`. Why: until 2026-12-28 the muted role took the whole
  secondary ink and an idle title the reading ink at every coat, so a dense window
  drew nearly all its text in the two brightest inks. One share keeps an idle title
  and the meta line under it a step apart at every density, which folding the two
  into one ink did not (maintainer decision, 2026-12-10). The list and the stage
  wear one pair.
- In light a field's hint lifts with them, three tenths of the way from the muted to
  the secondary ink, and holds 4.5:1 on a field's wash over a black desktop. In dark
  it keeps the page's own hint ink.
- A card that asks, and the one-line pill at a thread's foot, keep an opaque
  decision surface with readable labels.

- What the arithmetic cannot say is looked at in the packaged app, on a white and
  a black desktop: that primary, secondary and muted text hold 4.5:1 over the
  native material as it actually draws, on the list as well as on the page, and
  with a low Tint. The browser cannot show this: it has black behind the window.

**What each surface does.** Most see-through surfaces use a share of the ink
over the window's grounds. The writing surface has a neutral tint of its own. It requests
a blur, but its legibility also depends on the fade beneath it because a
transparent desktop window can skip that blur.

| Surface                                                                     | Opaque window                                                                                                           | Window glass                                                      | Reduced transparency / increased contrast                               |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Rail, thread list                                                           | the sidebar's ground                                                                                                    | clear on the sidebar's see-through ground                         | the sidebar's ground, opaque                                            |
| The stage: panes, tiles, bottom panel                                       | the page's colour; pane line ink 9% (dark), 14% (light)                                                                 | clear on the page's see-through ground; pane line ink 12%         | the page's colour, opaque (strong pane line under increased contrast)   |
| In-page card (`octant-card`: `OctantCard`, callout, pull-request page card) | opaque card surface, inset hairline, the depth the person chose, no blur                                                | the same                                                          | the float, opaque (strong outline under increased contrast)             |
| Settings group                                                              | ink 2% + hairline                                                                                                       | ink 2% + hairline                                                 | ink 2% + hairline                                                       |
| Grouped Board lane (status lanes rest on the page)                          | ink 3% mixed into the page colour                                                                                       | ink 3%                                                            | ink 3% mixed into the page colour                                       |
| Control fill, chip, segmented track                                         | control roles                                                                                                           | ink 7%, 11% hover, 15% pressed; chosen ink 12%                    | control roles                                                           |
| Outline button                                                              | no fill, its hairline alone                                                                                             | ink 4%, the card step                                             | no fill (strong border under increased contrast)                        |
| Composer box                                                                | neutral tint over blur (42% at 9px in a thread, 64% at 18px on start), inset hairline and resting shadow                | same tint and fallback fade                                       | opaque tint, stronger edge under increased contrast                     |
| Person's message (bubble)                                                   | 75% control mixed into the page, no hairline                                                                            | ink 4%, no blur                                                   | 75% control mixed into the page; strong border under increased contrast |
| Card that asks, and the pill at a thread's foot                             | opaque `--octant-decision-surface`, one hairline, no blur                                                               | same opaque surface                                               | strong edge under increased contrast                                    |
| Menu, popover, select, combobox, palette, typeahead, widget gallery         | float at 90% (dark) / 94% (light) over `--octant-float-blur` in a browser, opaque float without blur in the desktop app | opaque float, no blur                                             | opaque float, no blur                                                   |
| Hover card                                                                  | float at 90% (dark) / 94% (light) over `--octant-float-blur` in a browser, opaque float without blur in the desktop app | opaque float, no blur                                             | opaque float, no blur                                                   |
| Tour card                                                                   | float at 90% (dark) / 94% (light) over `--octant-float-blur` in a browser, opaque float without blur in the desktop app | opaque float, no blur                                             | opaque float, no blur                                                   |
| Toast                                                                       | opaque float (`.toast` sets `--octant-float-glass` to `--octant-float`)                                                 | opaque float                                                      | opaque float                                                            |
| Dialog                                                                      | solid opaque float (`--octant-float`, `--oct-hairline-strong` outline, `--octant-shadow-dialog` on dialogs)             | solid opaque float (`--octant-float`), no blur over dimmed window | opaque float                                                            |
| Tooltip                                                                     | the float, opaque; one line 8px corner, several lines the tooltip card's 16px                                           | the same                                                          | the same                                                                |
| A float opened from inside another float                                    | the float mixed 5% with white (`--octant-float-over`), `--oct-hairline-strong`                                          | the same                                                          | the same                                                                |

- **Why the density is more than the coat.** The list is what a person reads all
  day, and on the coat alone its ages and captions measured 3.94:1 in dark Subtle
  and 2.27:1 in dark Strong over a white desktop (2026-12-03). With most of a second
  coat the lifted meta ink they wear holds 4.9:1 there in both.
- **Why two colours and not two densities.** One colour at two densities told the
  list from the work by 1.02:1 in the packaged app and by nothing over a dark
  desktop, so the window had no structure without an outline round the work. The
  theme's own step shows over any desktop: 1.07:1 and 1.08:1 in dark Subtle and
  Strong over a white one, 1.04:1 over a black one, and 1.11:1 in light over
  either (maintainer decision, 2026-12-23).
- **Text keeps a calm ground.** Where the application ground runs behind the
  panes, every surface that holds running text lays one uniform veil over the
  ground (`--octant-reading-surface-keep` across thread panes, destination
  pages and Settings) with
  no vertical center-column reading plate or gradient seam, so backgrounds flow
  cleanly edge-to-edge behind threads while text stays crisp (maintainer
  request, 2026-12-07). The veil is as thin as the ground's own brightness and the
  theme's quiet ink allow, 40% to 90%, and the sidebar lets through ten eighteenths of
  what a page does (`--octant-sidebar-keep`)
  ([how thick](docs/design/application-ground.md)). Empty areas (a start screen's stage) keep the ground at
  full strength; over the stage's top row, where the headers and window controls
  stand, the picture comes in from the edge
  ([Application ground](docs/design/application-ground.md)). No blur, and the
  Glass coat defaults are unchanged; Reduced transparency and Increased contrast
  resolve every keep to 100%. A start screen is no exception: only its stage
  stays open on the ground, and a pane opened beside it (a pull request in the
  dock, say) takes the same uniform veil. On a page over a ground
  the meta ink takes the secondary ink: a dark picture
  greys a light page as far as `#cfcfce`, where the muted ink read 3.4:1 and
  the secondary ink holds 4.9:1. Over the ASCII field it keeps its own ink, 4.5:1
  on the strongest letter. The sidebar and the rail do the same while a
  picture runs under them, and keep their inks over a drawn ground.
- **A float's edge is the card's hairline.** Every floating surface wears the
  in-page card's one outline, 1px of `--oct-hairline` drawn inside the edge so
  it follows the corner (`--octant-border-strong` under increased contrast),
  and `--octant-shadow-pop` is only the drop that stands it off the page: no
  white ring and no lit top line, with Glass on or off. On 2026-12-09 the
  maintainer saw menus and popovers that "still had glass" (a white ring, a lit
  top line and a drop) beside cards that wear one outline. The surfaces that
  kept a glass rim after that wear the same outline: the activity
  picture-in-picture (its own drop under it; docked at the foot of
  Environment's column it keeps the outline alone, flat on that surface) and Zen's
  panes and bars (one outline
  at the ink's 20%, their long soft shadow under it).
  None draws a lit inner line or a brighter border, under Glass or anywhere
  else (maintainer request, 2026-12-09).
- **Why floats are solid in the desktop app.** A frosted menu works in a browser
  because the blur hides the page under it. The desktop window draws no blur, and
  even at 96% a large start heading showed through the permission choices and a
  thread's words through Thread info. A list of the floats to fill left Thread info
  out, so the fill itself (`--octant-float-glass`) is the opaque float there, for
  every float at once (maintainer decision, 2026-12-26). An SVG
  backdrop frost with a solid flood under it was tried for strong glass
  (maintainer request, 2026-11-29) and is not drawn either: in the packaged
  app on macOS 27, on 2026-11-29, card text behind a 66% model picker spanned
  160 levels bare and 55 under it, so about a third came through. The
  maintainer asked for strong glass; the window cannot draw it, so floats stay
  solid.
- **Text never sits on a fill that only a blur makes readable.** The desktop
  app's window is transparent on macOS and its renderer draws no backdrop filter
  there, with Glass on or off and in full screen
  (`html[data-octant-desktop-window="true"]`, set wherever the desktop host
  runs the renderer; the titlebar inset's `data-octant-native-host` drops in
  full screen and keys only the inset). Every float there (menus, popovers, selects,
  comboboxes, typeaheads, the palette, the widget gallery, hover cards, Thread info
  and the tour's card) is the opaque float with or without Glass. A toast takes the
  opaque float everywhere: it lands over a thread's text, and at 96% that text still
  read through it in both themes.
  The [composer](#composer-row) lets the background and fading
  conversation show through in either window. Over a ground a person's
  message bubble keeps 84% of its fill. Glass cards and
  Zen's panes over a ground they cannot draw themselves keep the dense 96%
  float; a card over the ground under Glass is its card colour at 94%. Increased
  contrast and Reduced transparency make every surface opaque. A browser keeps
  the frosted fills, where the blur is drawn over an opaque page.
  A stylesheet writes `backdrop-filter` alone, as `ui:check` holds, and the build
  adds the prefix: with both written by hand the build kept the prefixed name only,
  so in Chrome and Firefox menus let the page's text through sharp (2026-12-28).
- **Home** is flat (maintainer decision, 2026-12-23). Its sections are headings
  over rows that thin lines divide, with no card, frost or shadow of their own;
  only a request in Needs you is a card, on the theme's decision surface with an
  edge and no shadow, because it asks. A section with nothing in it takes no
  space, and no number is drawn at zero or as a dash. A heading whose list has a
  page leads to it, and one that has none is plain text. A limit that is used up
  says so in words, with its reset time when known. Customize arranges the same
  flat page ([Start screen: Home](docs/design/start-screen.md#home)).
- **Inbox and Board** wrap the question so a person can read it before
  choosing. Inbox pairs each shortcut with its option and sends on Reply.
  Board uses an Answer action. Focus, the default, draws the lanes that hold a
  thread and names the empty ones in one line under them. All columns shows
  each lane. Give the selected mode
  a check in the menu. See [Boards](docs/design/workspace.md#boards-and-integrations).
- **Settings** is a page in the stage, beside the sidebar and the threads: its
  list and the open page both stand on the page's ground, with one hairline
  between them. Both are opaque, so nothing shows through, under Glass too. The
  threads it covers stay mounted. See
  [Settings beside the threads](docs/design/settings.md#settings-beside-the-threads).
- **Dialogs** use a solid float, a strong hairline and the dialog shadow.
  A desktop Mac window softens the underlying controls, sidebar, workspace,
  docks and Navigator with 5px blur at 92% opacity. Reduced transparency
  and increased contrast suppress the blur. Menus, popovers and toasts
  retain their own surface treatments.
- **Zen's panes are the page's own dark colour over their ground.** Every pane
  on the desk (a window, the docked browser, a sheet, the dock, the collapsed bar,
  the spaces bar, the empty desk's line) is one material: the theme's page
  colour at 88% over the ground blurred 48px and a little richer in colour
  (120%), one outline in the ink at 14% (`--zen-glass-edge`) and a long soft
  shadow. The pane in front says so with a stronger shadow alone. The outline is
  more than the card's 8% hairline because a pane stands on a picture, where the
  hairline is lost over a mid-tone one. Windows, sheets and bars take the 16px
  card radius. The earlier pane was a warm grey at two thirds over a frost 90%
  richer and 40% brighter: over a green or gold picture the windows came out
  olive, text needed an ink step up to be read, and the desk stopped looking
  like the app. At 88% the app's own ink roles hold on a pane, so nothing steps
  up there. In a browser the pane frosts what is
  behind it with a backdrop filter. The desktop app's window draws none, so
  there the pane paints the ground behind itself: over a picture, a small
  blurred copy of that picture the surface makes once per ground and window
  size (`zenFrost.ts`, one frost pixel per 8px of ground, blurred 48px); over
  a colour or a gradient, the ground as it is. It is sized to the surface and
  offset by where the pane stands, so it lines up with the ground around it.
  A pane therefore shows the ground and never a pane under it: the fill alone
  over a gradient was tried and let one window's text read through the window
  in front. The application's ground is frosted the same way when it shows a
  first-party picture or the person's photo: from its still frame, and for a
  photo at its strength over the page colour. Shown pixelated or dithered, the
  picture is still frosted, because cells of at most 16px blur 48px to the
  picture itself; shown in ASCII it is not, because glyphs over half-strength
  cells blur darker and flatter than their picture. Over an ASCII print, a drawn
  ground (the ASCII field, the pixel ground, Flowing), the plain page, or a
  picture that cannot be read, nothing here can blur it faithfully and the pane
  keeps the dense 96% float. The person's dimming is not applied inside a pane.
  Reduced transparency and Increased contrast make every pane opaque with a
  plain edge.
- **Zen is dark in both themes.** It covers the window and wears the person's
  theme in its dark mode, whichever mode the window is in: its ground is a night
  photo, and white windows and pale sheets were the brightest things on it. The
  window has its own theme back as Zen closes.
- **Blur stays** where a surface has an opaque page under it: floats on an
  opaque window, the composer over the application ground in a browser, Zen's windows and bars in a browser, the activity
  picture-in-picture and the phone's glass. Each keeps the glass floor
  (`--oct-glass-floor`, the page colour at 66%) under its tint, so a photograph
  never carries body text alone.
- **Increased contrast is opaque.** Either trigger (the Appearance setting or
  the system) resolves every surface above to its opaque colour and every
  hairline to the strong border.
- **Reduced transparency** (the app setting or the system) resolves every
  surface to opaque, the coat included.
- **Forced colours** draw system colours and a 1px `CanvasText` edge on every
  float, card and chip.
- **Instrument wells.** Terminal cells and the gutter stand on the page's painted
  colour, including imported palettes. Browser and Device keep an inset a step down
  from it (`--octant-instrument-well`). While Transparency is on, the terminal, the
  code editor, the diff and the side panel's bar paint no ground of their own: the
  pane shows behind their text. _Why:_ the page's painted colour is opaque, and on
  a pane that lets the desktop through it stood as a grey slab beside the thread
  (2026-12-26). The terminal's engine reads this once, when it opens, so one that was
  open before Transparency came on keeps the page's colour until it is opened again.

### Type

**Face.** Interface text uses the platform face (`system-ui, -apple-system,
BlinkMacSystemFont, 'Segoe UI', sans-serif`, SF Pro on a Mac) at the plain
weights: reading text, names and labels are 400, a heading 600 and
among text, weight 500 belongs to the strong ink (a thread's title in its pane's
header, the selected row's title; maintainer decision, 2026-12-04) and to a
sidebar row's state word in its state's colour, while a control keeps the medium
weight for its label (Weights, below); the large title keeps 700, and the body's own weight, which a person can
set, is drawn as set. No rule lifts a weight under smoothing.

**Smoothing.** On a dense display (1.5 pixels per point or more) text takes
grayscale smoothing (`-webkit-font-smoothing: antialiased`,
`-moz-osx-font-smoothing: grayscale`), which draws calm, even edges. On a standard
display it takes the system's own. _Why:_ grayscale smoothing thins every stroke. A
dense display has the pixels to draw the thinner stroke cleanly; at one pixel per
point the stems of 14px text fell between pixels and the letters read grey and
broken (maintainer decision, 2026-12-26). The rule follows the display the window is
on, so moving the window changes it. Smooth text on Settings › Text (on by default,
hidden off a Mac, `fontSmoothing` in the theme settings, default `"on"`; a stored
`"off"` stays off) switches the smoothing on dense displays and nothing else: off
keeps the system's fuller strokes everywhere, at the same weights. Geist is a
choice on the same page.

Code, paths and identifiers use Geist Mono (`'Geist Mono Variable', 'SF Mono',
'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace`) at the
regular weight with normal tracking. A mono run inside interface or reply text
is one step under the line it stands in (12px in a 13px meta line, 13px in 14px
text, at the default), so an identifier reads no larger than the words beside
it. The terminal defaults to 12px at 1.4 with ligatures off,
the editor to 13px at 1.5. `text-rendering: optimizeLegibility` and
`font-synthesis: none` (no synthetic bold, so a missing weight is never faked)
hold everywhere. Every size is a step of the scale rounded to a whole pixel,
`round(N * --oct-text-step, 1px)`, with the step 14/13 at the default interface
size and 1 at 13px, so stems and baselines land on the pixel grid at every
interface size; unrounded, the 14px default drew 12.92px meta text and 15.08px
labels.

**Native type.** A native Mac app gets SF's size-specific tracking and optical
size from the text system; a web view gets neither unless it asks. Octant asks
for the optical size (`font-optical-sizing: auto`) and leaves the spacing to
the face: text of 17 steps and under (`--oct-text-lg` and smaller) has normal
tracking, on the body, on every role and on a bare heading used as a label.
Only display type (20 steps and up: the large title, the welcome question, a
reply's first heading, a large figure) is tightened, with
`--oct-tracking-tight` or `--oct-tracking-stat`. _Why:_ the body once took the
platform's tracking for 14px text, and because letter-spacing inherits as a
length that one value reached text of every size (maintainer decision,
2026-12-02). Code, the terminal and the editor keep normal tracking. A line of chrome
(a sidebar row, a menu option, a button, a label) is as tall as a native one,
18px at the 14px default, 16px at 13px (`--oct-line-chrome`, 1.23) and 14px at 12px (`-sm`, 1.2), in whole
and even pixels, because rows and controls are an even number of pixels tall: an
odd line left half a pixel over and drew the same button's words in the middle on
one row and a pixel low on the next. A recipe for one line of words carries
`octant-control-line`; reading text keeps its airier leading. Weights follow the platform:
regular for body and rows, medium where it marks a label or a row's title, strong
for headings, and 700 nowhere in chrome.

**Window manners.** Chrome behaves like a window, not a page: its text does not
select (`user-select: none` on the root, with reading matter opting back in),
controls keep the arrow and only a link or a mention in reading text shows the
hand (a disclosure's summary and a choice's label keep the arrow too, and a
contract test lists every hand), nothing in
chrome underlines on pointer hover, there is no tap highlight and no focus edge
on a click (see Focus), icons and links do not drag, and scroll areas draw the
system's overlay scrollbars. The desktop app already withholds the browser's
context menu and offers only the editing menu. Anything that sits on a device
pixel stays on one: a dragged pane width is saved whole and drawn rounded,
hairlines are 1px, and icons are drawn at their own size in even boxes so no
line is centred on a half pixel.

**A window that is not in front.** In the desktop app a window steps back while
another window or app has the keyboard, as a Mac window does: the toolbar's ink
(window controls and the stage's corner actions) drops to
`--oct-window-inactive-opacity` (0.55). The sidebar header and pane title rows
use 0.86 so their secondary labels stay legible beside the thread list. They
keep full opacity with increased contrast. The accent gives way to the neutral
control (a checked box, accent text and glyphs); a checked box keeps the
empty box's edge, since in dark the neutral control is a dialog's own ground
and the tick stood alone beside outlined empty boxes. A switch that is on fills
with the secondary ink under a page-coloured knob, as a switch that is on and
cannot be changed does: on the neutral control it was paler than an off
switch, so off read as the stronger state in both themes. In dark an off
switch's knob takes the muted ink there, so on stays the stronger state. Rows, the thread and the
composer keep their ink. The change is
immediate in both directions and nothing moves. The desktop host says which
window is in front, because a page's own focus leaves whenever a Browser page
inside the same window takes the keyboard; a browser tab is never greyed. Only
the aliases components read are repointed, never the theme's accent role: the
drawn ground takes its colours from that role and must not change with the
window. The glass keeps its lit material (see Translucency). Before
2026-11-16 a window behind another app kept its full ink and its accent, which
read as a web page in a frame.

Sizes and pixel leadings in this table are drawn pixels at the 14px default
interface size.

| Role             | Size at the 14px default    | Weight                      | Leading                     | Ink                                                 | Recipe and where                                                                                                                                                 |
| ---------------- | --------------------------- | --------------------------- | --------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hero             | 30                          | 400, a Project's name 600   | 1.2                         | strong                                              | `oct-title--hero`: the welcome question only                                                                                                                     |
| Title            | 30                          | 700                         | 1.15                        | strong                                              | `oct-title`: a page about one thing (a Project, a thread under review)                                                                                           |
| Page title       | 22                          | 600                         | 1.2                         | strong                                              | `oct-page-title`: every destination and Settings page, snug display tracking (`--oct-tracking-snug`); its one line of state sits on the baseline, 14px secondary |
| Dialog title     | 18                          | 600                         | 1.35                        | strong                                              | `.octant-dialog__title`; a part of a dialog 16 / 600                                                                                                             |
| Reply heading    | 22, 18, 16, transcript size | 600                         | 1.3                         | strong                                              | Markdown `#` to `####`, 24px above, 12px below                                                                                                                   |
| Section label    | 15                          | 600                         | 18px                        | secondary                                           | `oct-section-label`                                                                                                                                              |
| Row label        | 14                          | 400                         | 18px                        | primary                                             | `oct-row-label`, the row label role (`--oct-type-row-label`)                                                                                                     |
| Navigation name  | 14                          | 400                         | 18px                        | primary                                             | `oct-nav-name`                                                                                                                                                   |
| Navigation group | 12                          | 500                         | 14px                        | muted                                               | `oct-nav-group`, the section head role (`--oct-type-section-head`)                                                                                               |
| Menu option      | 14                          | 400                         | 18px                        | primary                                             | `oct-menu-option`                                                                                                                                                |
| Breadcrumb       | 14                          | 400, the thread's title 500 | 1.4, the title 18px         | Project secondary, slash muted at 60%, title strong | A thread's pane header: the Project's name, a slash, the thread's title                                                                                          |
| Tab label        | 14                          | 400                         | 32px top or 28px inner tab  | strong when shown, secondary at rest                | `.content-tab`: a pane's tabs and a dock tool's page tabs                                                                                                        |
| Body             | 14                          | 400                         | 1.5                         | primary                                             | Running interface text                                                                                                                                           |
| Reply text       | transcript size (15)        | 400                         | 1.6, in whole pixels (24px) | primary                                             | Text's transcript size; lists indent 16px                                                                                                                        |
| Activity line    | 13                          | 400                         | 1.4, in whole pixels (18px) | muted                                               | `oct-activity-line`; a tool's or a step's disclosure line                                                                                                        |
| Detail           | 14                          | 400                         | 1.45                        | secondary                                           | `oct-row-detail`                                                                                                                                                 |
| Meta             | 13                          | 400                         | 1.4, in whole pixels (18px) | muted                                               | `oct-meta`, the meta role (`--oct-type-meta`)                                                                                                                    |
| Identifier       | 12                          | 400                         | 1.4                         | muted, mono                                         | `oct-meta--mono`: one step under the meta line it stands in                                                                                                      |

- **Size tokens** (`octant.css`, each `round(N * --oct-text-step, 1px)`), as
  the step and then the pixels drawn at the 14px default: `--oct-text-2xs` 11,
  12px (a mono run in a meta line, the rail's count); `--oct-text-xs` 12, 13px;
  `--oct-text-detail` 13, 14px (`surface.css`); `--oct-text-sm` 14, 15px;
  `--oct-text-base` 15, 16px; `--oct-text-lg` 17, 18px; `--oct-text-xl` 20,
  22px; `--oct-text-2xl` 26, 28px; `--oct-text-title` 28, 30px (`surface.css`);
  `--oct-text-3xl` 36, 39px; `--oct-text-4xl` 72, 78px.
- **Chrome roles** (`octant.css`, beside the scale): three names for the text
  that repeats through chrome, so one surface cannot drift a pixel from the
  next. `--oct-type-section-head` (12px, 500, the meta ink) heads a group of
  rows; `--oct-type-row-label` (14px, 400, the primary ink) names a row, a setting included, with its explanation in the meta ink.
  `--oct-type-meta` (13px, 400, the meta ink) is the line under or beside it.
  Environment sets a row's name and its value on one line in the row label role,
  the name in the secondary ink and the value in the meta ink; only a second line
  under a name takes the meta role. Nested headings use the section
  head role. Environment, the sidebar and Settings take these sizes from the role
  and never from a step, and a contract test holds them. Reading text (replies,
  documents) and titles keep their own sizes. _Why:_ before 2026-12-08 those
  surfaces drew the same three kinds of text at 13, 14 and 15px with no name
  between them.
  `--oct-text-transcript-code` is one pixel step under the transcript size and
  is set beside it (12, 14 and 15px for Small, Medium and Large). Nothing
  essential is under 12px at the default interface size and above; a person
  who chose a smaller interface gets the smallest steps under it (11px at 13,
  10px at 12). Feature CSS reads a token and never computes or rounds a step
  of its own.
- **Weights**: `--oct-weight-regular` (reading; since 2026-12-04 also names in
  navigation and list rows, row labels and menu options, and since 2026-12-28 the
  names in every list, on Home, in Settings, Environment, pickers and cards of
  rows), `--oct-weight-medium`
  (a control's label, a page's section heading, the strong ink's titles and the
  selected row, a sidebar row's state word),
  `--oct-weight-strong` (section labels, card titles, page and dialog titles):
  400, 500 and 600 on every display and whether Smooth text is on or off, which are the weights the
  type table names. 700 `--oct-weight-title` (the large title only). The
  utility classes follow the tokens.
- **Tracking**: normal on everything of 17 steps and under (see Native type);
  `--oct-tracking-tight` -0.025em, `--oct-tracking-snug` -0.01em and
  `--oct-tracking-stat` -0.04em on display type only (20 steps and up);
  `--oct-tracking-wide` 0.06em on mono labels.
- **Leadings**: `--oct-leading-label` 1.4 (a 14px label on a 20px line), `-meta` 1.4, `-detail` 1.45,
  `-snug` 1.3, `-heading` 1.14, `-tight` 1.1, `-body` 1.5, `-reading` 1.6,
  `-code` 1.7; the whole-pixel lines `--oct-line-label`, `-detail`, `-meta`,
  `-snug`, `-tight` for rows whose height is the sum of their lines, and
  `--oct-line-reading` for running text (24px at 15px).
- **Transcript** uses Small 13px, Medium 15px or Large 16px and Narrow 680px,
  Medium 800px or Wide 1040px. A new install starts with Medium size and width.
  Keep saved choices and the Small fallback for older rows without a size.
  Messages, reply paragraphs and list items share the reading line. Inline code
  is one pixel smaller than its surrounding text, and in dark a step lighter in
  weight, since the code face reads bolder than the words beside it there. The interface, sidebar and
  metadata keep their own scales. The column is
  `width: min(100% - 40px, measure)`. A start screen's composer is as wide as a thread's.
  Canvas documents use `--oct-canvas-measure` (62ch). A Canvas wearing a look
  sets its typed text on the frame kit's article ladder at 72ch instead
  ([Canvas visuals](docs/design/canvas-visuals.md#design-frame-kit)). A
  Canvas tab's **Reading view** sets typed text at `--oct-text-lg` on
  `--oct-leading-reading` and widens prose to 54rem; it is view state.
- **A finished document's header** is its title, then a subtitle in secondary
  ink at the base size, then the byline and date in meta ink at the extra-small
  size with the status in the badge a Canvas status block wears, in its tone:
  document content, drawn in the look, not an interface chip. In print a cover sets
  the header on a first page of its own, the title at `--oct-text-2xl`
  ([Canvas](docs/design/canvas.md#finished-documents)).
- **The document editor** keeps the reader's prose recipe, so editing text
  and reading it set the same lines, with no frame and no focus edge round the
  text: the caret and the bar say where the keyboard is. Its formatting bar is one
  floating row, as wide as its tools: 28px ghost icon and text buttons on the
  floating ground with the float's hairline and shadow, sticky 8px under the top;
  a second bar for a table's tools and a frame made a paragraph look like a
  form. The `/` and `@` menus
  are the composer's typeahead float under the caret, at the menu row's 32px. A
  Canvas or a thread named in text is an inline reference
  ([Canvas](docs/design/canvas.md#the-document-editor-and-inline-references)).
- **A sheet** reads like the Canvas's tables: the header row on the Canvas
  ground over a rule, each column's letter in meta ink before its name (once, where the name is
  only the letter), row
  numbers in meta mono, and figures on the right edge in tabular numerals. The
  selection is the accent at 12% over the ground and the active cell an accent
  frame, with the shared focus edge over it under the keyboard. A band is the
  foreground at 3% over the ground. The totals row is strong over a firmer rule
  and stays at the foot of the grid. A data bar has a faint track of its own
  beside its value, one length down the column, and is drawn in the fourth of
  the sequential scale's five steps, or the diverging scale's first for a
  negative value. A value outside its column's rule takes a 3px edge in
  the warning tone at its leading side and keeps its own text. Under forced
  colours each mark is drawn in system colours
  ([Canvas](docs/design/canvas.md#working-a-sheet)).
- **A dashboard's filters** sit under its title as labelled pickers, the label
  in muted ink beside each, and wrap rather than squeeze. A cell the filters
  do not reach says so in a line of meta ink under it. **The rows behind a
  category** open under the chart over a soft rule, captioned in muted ink
  with a ghost Close, as a table whose row numbers are meta ink in tabular
  numerals; a chart that opens them takes the pointer over its marks. **Small
  multiples** are a grid of equal charts, each titled by its series in muted
  ink and drawn in its series colour on one shared value axis
  ([Canvas](docs/design/canvas.md#charts-and-dashboards)).
- A title is never the size and weight of the text it heads. A fact in a list
  is its name in muted ink and its value in primary ink.

### Spacing

A 4px scale: 4, 8, 12, 16, 20, 24, 32, 48 (`--oct-space-1` to `-6`, `-8`,
`-12`). 1px and 2px exist only for hairlines and optical nudges (2px inside a
segmented track). Tailwind's step is `--spacing: 4px`, so `px-2` is 8px at every
interface size; a recipe never names a half step. `--oct-composer-gutter` is
16px. Use `gap-*` for stacks.

### Radii

One scale. This table is the one statement; elsewhere this document names the
token.

| Token                | Value  | Every use                                                                                                                                                                                                                                                                                                                                                             |
| -------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--oct-radius-sm`    | 8px    | A control: every button size and variant, field, select trigger, combobox group, tab, segmented item, menu and option row, filled list or navigation row, chip, tag, the composer's attach and send, a one-line tooltip, a status chip, a drag preview, a capsule or track that only groups controls, the Open in split button's outside corners                      |
| `--oct-radius-md`    | 12px   | A container: a Settings group, a dock card, a card that asks on a Canvas page, an empty state, a well, a person's message                                                                                                                                                                                                                                             |
| `--oct-radius-lg`    | 16px   | A floating surface: menu, context menu, popover, select list, combobox list, hover card, tooltip card (and a tooltip that wraps to several lines), palette, toast, the guided tour's card, composer popups; the Environment card; the composer and a card that asks above it; and the in-page card (`octant-card`: `OctantCard`, a callout, a pull-request page card) |
| `--oct-radius-xl`    | 20px   | A dialog                                                                                                                                                                                                                                                                                                                                                              |
| `--oct-radius-inset` | 8px    | An object resting inside a container. Thread Board cards use the medium radius on the page.                                                                                                                                                                                                                                                                           |
| `--oct-radius-pill`  | 9999px | Only what is round: a switch's track and thumb, an avatar, a status dot, a count badge, a spinner, a radio, a round swatch, a meter, a slider thumb, the composer's round buttons, the one-line pill at a thread's foot, the line of a message from another thread or agent                                                                                           |

- A part inside a control takes the control radius less the padding between
  them, never below 2px (a segmented thumb, a toggle-group item, a field's
  clear button).
- A control inside a container keeps the control radius (8px rows inside a
  16px menu stand 8px in, concentric to within the inset).
- An object within one radius of a rounded parent's corner takes the parent's
  radius less the gap, or square when the gap is at least the radius.
- The window's frame has no corners of its own: the stage and its panes are
  square to the window's edges.
- A corner is a token, `0`, `50%`, or 1 to 4px on a chart mark or dot. No rem
  and no bare pixels. The shadcn scale derives from `--radius`
  (`shadcn-theme.css` sets it to `--oct-radius-sm`): `rounded-md` and
  `rounded-lg` land on 8px, `rounded-xl` on 12px. Phone-only web surfaces use
  `--oct-radius-bubble` 22, `--oct-radius-card-m` 26, `--oct-radius-sheet` 30.

### Heights

| Height | Token or recipe                                                                  | Used by                                                                                                                                                                                                                        |
| ------ | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 20     | button `xs`, `icon-xs`                                                           | The smallest button                                                                                                                                                                                                            |
| 24     | button `sm`, `icon-sm`; `--oct-tray-segment-h`; `--oct-toast-control-h`          | A chip, a tab, a tray segment, a toast's dismiss, a notice's action, a control inside a field                                                                                                                                  |
| 28     | button `default`, `icon`; `--oct-rail-button-h`; `--oct-settings-control-height` | A button, field, select, combobox, tray, Settings control; every control in a header on the stage (a window control, a pane's or a tile bar's actions, a tool's own row) and a row action, each a ghost face with a 16px glyph |
| 32     | button `lg`, `--oct-nav-row-h`, `--oct-menu-row-h`; a dialog's answers           | A large button, a navigation row, a menu row, what a dialog is answered with                                                                                                                                                   |
| 42     | `--oct-pane-header-h`                                                            | Every header on the stage: a pane's title row, a tile bar, a tool's own second row, the bottom panel's toolbar; the bar of a Canvas and of the Design Studio                                                                   |
| 44     | `--oct-window-row-h`                                                             | The window row: the 2px above the headers and one header, where the rail, the list and every pane body start                                                                                                                   |
| 36     | `--oct-rail-face-h`                                                              | Rail button with a 16px drawing and the mode row beside it; the pill at a thread's foot                                                                                                                                        |
| 44     | `--oct-toolbar-h`                                                                | The one row of a window 680px wide or narrower                                                                                                                                                                                 |
| 44     | `--oct-nav-head-h`                                                               | The account row, a touch target                                                                                                                                                                                                |
| 48     | `--oct-menu-row-two-h`                                                           | A menu row with a second line                                                                                                                                                                                                  |

Recipe heights are rem rounded to a whole 2px (`h-[round(2rem,2px)]` is 28
at the 14px default root) so they grow with the interface size. They were
written for a 13px root, and the 14px default drew every recipe control 2px
tall of its row (a 30px button in a 28px row, a 26px segment in a 24px tray)
until the recipes were rebased (2026-11-16). Other shell heights:
`--oct-rail-tab-h` 30, `--oct-statusbar-h` 26, `--oct-surface-header-h` 40 (in
the stage, the pane header's own height).
`--oct-control-height` (44) and `--oct-control-height-sm` (34) are touch and
compact field heights; a new desktop control takes a recipe height.

### Icons

One family: GitHub's Octicons (MIT; the licence ships in
`apps/web/public/ICONS-LICENSE.txt`), drawn only through the app's icon module
(`apps/web/src/ui/icons`). The module holds the path of each drawing the app
shows, in `octicons.ts`, and not the package, whose modules carry every size of
an icon and would double what the first load holds. The package is a development
dependency: the icon contract test compares every path with it, so a path is
copied and never edited (maintainer decision, 2026-12-26, replacing Fluent
System Icons, whose 1px lines read thin and soft on a screen at normal
density).

The family draws each glyph separately at 16 and 24, on a 1.5px line whose
edges fall on whole pixels, so a drawing is shown **at its own size**. An icon
is asked for only at a size it is registered at, and asking for another is a
type error, not a fallback. No CSS rule gives an icon a width other than its
own; a recipe sizes only an `svg` that carries no width of its own.

| Size | Token           | Where                                                                                                                                     |
| ---- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 12   | `--oct-icon-xs` | A mark beside small text: a chip's or a meta line's mark, a tick in a small filled mark                                                   |
| 16   | `--oct-icon-md` | The default and every control: the rail, a header or toolbar control on its 28px face, the window's controls, rows, menus, buttons, chips |
| 24   | none            | An empty page's mark, which is not pressed                                                                                                |

An icon stands 6px from the word it belongs to (`--oct-icon-gap`): in a button, a
state, a chip and a line of facts. The drawings fill their 16px box, so at 4px the
word stood against the stroke. A 12px mark keeps 4px, and so does the sidebar row's
third line, where the names need the width.

At 12 the family draws the chevrons, the cross and the solid state marks (done,
failed, a warning); those are used as drawn. Every other mark at 12 is its 16px
drawing fitted to the box, so a mark that must be read at a glance and has no
12px drawing takes 16.

The rail draws the same 16px drawings as a row, on 36px faces. The current
destination is told by its face and strong ink, so no glyph changes shape when
a place opens. A header control uses a 16px drawing on a 28px face. The three
panel toggles draw a window with its panel solid (`PanelLeft`, `PanelRight`,
`PanelBottom`), in both states: the pressed face and the control's name say
whether the panel is shown. The sidebar's toggle alone empties its panel while
the sidebar is away (`PanelLeftOpen`), because it then stands in the window's
corner with nothing beside it to say so. `--oct-icon-sm` (14) is not an icon
step: it is the box of a checkbox and the ask cards' check and radio marks,
drawn in CSS.

Each icon has one regular drawing, and two have a solid one: a stop square and
a chosen star. A call site asks with `weight="fill"`; it never says a state on
its own, a word does. A drawing sets its own fill and stroke, so a call site
never passes `strokeWidth`, `stroke` or `fill`.

**Drawings of our own.** Where the family has no glyph for a meaning, the app
draws one in `ui/icons/ownDrawings.ts` to stand beside it: the same 16-unit box
(or 24), a 1.5-unit line whose edges fall on whole pixels, and round ends. They
are the three panels, the agent's head (`Bot`), Navigator's default solid head
(`BotSparkle`), a compass, a microphone, the spinner's arc, a power mark, a slash, a square and a dashed one, a tree, two
chevrons apart, a pause in a circle, braces, an open and a new folder, a page
of text, several pictures, a keyboard, a tablet, a picture in a picture, a truck, a saved
file, a move cross, a quieter speaker, and the reply and history arrows turned
the other way, and two columns for two pages side by side. A new one is a
design decision, and the icon contract test names each one.

**One glyph per meaning.** Each export of the module is a meaning, and no two
exports register the same drawing, but for the globe:

- Content read from outside Octant: the globe (`OutsideContent`), on the
  composer's mark, the Environment row and the Review badge. The web is the
  same globe (`Globe`): a web page, content that came from one, and a Canvas's
  access to the network. It is never a remote computer, a public link or a
  language. The Browser, a tool, is a window (`AppWindow`).
- Issues: a dot in a ring (`Issue`). In the rail GitHub's and Linear's stand
  beside each other, so Linear's ring has rows beside it (`LinearIssue`).
- The screen (`Monitor`) for the computer a thread runs on and for a desktop;
  several devices (`Devices`) for another paired computer and for remote
  access; a tablet or phone glyph is a kind of device or a viewport. A local
  server that is listening draws the live mark (`Radio`), not the screen.
- The Environment button and the Environment tab: the letter i in a ring
  (`Info`), what the panel is, facts about the thread. **Thread info** in the
  composer is the thread itself, so it draws the hash a thread mention has (`Hash`).
- Navigator wears the avatar chosen in [Settings](docs/design/settings.md).
  The default is a solid robot head with a ball on its antenna (`BotSparkle`).
  The 40 designs in `botAvatarDrawings.tsx` render inline in each window,
  including the packaged app. Automatic uses the surrounding ink. An explicit
  choice colors only the face in one of the eight theme palette roles, including
  in Mono. Status marks keep their own colors.
  The picker shows the 32px artwork and each control uses the 16px drawing.
  Agents keep the outlined head (`Bot`). A coordinator and its workers are
  joined points (`Network`).
- Maximize and restore the side panel: the diagonal arrows pointing out and in
  (`Maximize2`, `Minimize2`), apart from the full-screen corners (`Maximize`).
- Review and changes to review: a plus and a minus on a page (`ReviewDiff`),
  not a Git glyph.
- A worktree the host made for a thread: stacked copies (`Worktree`), not a Git
  glyph. A branch, and a folder that is a Git repository, draw the branch
  (`GitBranch`).
- A thread handed off to another computer or agent: the forward arrow
  (`Forward`), on the menu item and on Home alike.
- A person taking a page, a device or a thread from an agent: a person with a
  pointer (`TakeOver`). Moving a canvas by hand is the four-way arrow (`Move`).
- One warning triangle (`TriangleAlert`) and one settings gear (`Settings`):
  whatever opens Settings draws the gear; tuning options draw sliders
  (`SlidersHorizontal`).
- A request for permission: the shield (`Shield`); allowed and refused are the
  shield with a tick and with a cross.
- Edit, rename and draw: a pencil (`Pencil`). Compose and New thread: a pencil
  on a square (`SquarePen`).
- Skills and plugins: a box (`Box`). Pull requests: `GitPullRequest`.
- Commits waiting to be pushed, and the row that opens Commit or push: the
  upload arrow (`Upload`).
- To-dos: ticked rows (`SquareCheck`), apart from the tick in a circle that
  says Finished and that settles a thread (`CircleCheck`).
- Saved drafts: a bookmark (`Bookmark`), and **Save draft**, which puts one
  there, a disk (`Save`); a box is what Archive draws. Decisions: a signpost (`Signpost`).
- A tree of files or Projects: branching rows (`ListTree`), apart from the
  panel glyphs beside it.
- Compact session: a page of lines (`CompactLog`). The arrows that fold and
  unfold mean only that, for the sidebar and for **Show as card**.
- A side panel tab's moves (Open to the side, Move to bottom panel) have no
  icon: they are the tab's context menu.
- Goal: a target (`Target`), apart from the open issue's dot in a ring.
- The spinner is one open arc (`LoaderCircle`) at 16, turned by CSS.

Provider marks are bundled, licensed artwork from `ProviderGlyph`, never
fetched, never emoji.

### Lines

| Token                    | Value                                                                                                                                                                           | Where it lives                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `--octant-pane-line`     | ink 9% (dark) or 14% (light) mixed into the page's opaque colour (oklab), so it is one opaque colour; ink 12%, translucent, under Glass; strong border under increased contrast | The line between the sidebar and the stage, and every pane divider on the stage                                      |
| `--oct-hairline`         | ink 8% (oklab)                                                                                                                                                                  | Rows in a card, section rules, the rail's dividers, the edge of a card, a Settings group, an empty state             |
| `--oct-hairline-strong`  | ink 13% (oklab)                                                                                                                                                                 | A line that must be found on its surface (a waiting message's dashed bubble and a card that asks above the composer) |
| `--oct-border-faint`     | ink 5% (srgb)                                                                                                                                                                   | A card's lit rows and a section's inner rule                                                                         |
| `--octant-border-strong` | theme role                                                                                                                                                                      | A field's border, a hovered divider, the rule beside reasoning                                                       |
| `--octant-float-line`    | float mixed with 10% strong ink (sRGB)                                                                                                                                          | A rule inside a floating surface; the soft and ordinary border names take it there                                   |

- Lines are 1px and drawn where they cost no layout: an `outline` with a
  negative offset on a card or the composer, a `border` on the shell's
  pseudo-element beside the sidebar, `border-top` and `border-left` on panes. A
  shared edge is drawn once.
- Separate with a line or select with a fill, never both.
- A divider handle is the hairline at rest, the strong border under the
  pointer, and the meta ink at 2px while grabbed; the hit area is 8px centred
  on the line. None of it is the accent.

### Depth

Appearance offers **Flat** (the default), **Subtle** and **Raised** (maintainer
decision, 2026-12-23). Flat draws no highlight and no shadow. Subtle adds
a narrow top highlight, a short contact shadow and a soft drop. Raised strengthens
them. Increased contrast and forced colours use
flat depth without overwriting the preference. The choice reaches in-page cards,
board cards and the open thread's row, and never the window's frame: the grounds,
the stage and its panes are flat at every setting. A work list's selected row
(pull requests, issues, Linear) is the flat selection wash: raised, the pull
request list was the one of the three that drew its row as a card. Menus and
previews keep their own floating shadow even at Flat. The composer and its decision
cards keep their own paint.

_Why flat is the default._ Tone and one line already say what each surface is: the
sidebar beside the page, a card a step off it. A highlight and a drop on every
card, and round the stage, added a second description of the same order.

| Level      | What                                                                  | Fill                                                       | Edge and shadow                                      |
| ---------- | --------------------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------- |
| 0 Ground   | The rail and the thread list                                          | the sidebar's ground                                       | none                                                 |
| 1 Pane     | The stage: a pane, a dock tile, the bottom panel                      | the page's colour (clear on the page's ground under Glass) | pane line between neighbours; no shadow at any depth |
| 2 Card     | A card, a Settings group, a bubble, a card that asks on a Canvas page | card or wash                                               | hairline; the chosen depth on a card                 |
| 2 Composer | The writing surface                                                   | `--oct-composer-tint` (see [Composer row](#composer-row))  | `--oct-hairline` and `--oct-shadow-rest`             |
| 2 Panel    | Environment                                                           | `--octant-workspace-base`                                  | a pane line between columns                          |
| 2 Decision | A card that asks                                                      | `--octant-decision-surface`                                | `--oct-hairline` and `--octant-shadow-card-float`    |
| 3 Control  | A filled button, a chip, a selected row, a segmented thumb            | control fill or wash                                       | none; an outline button or a field has one border    |
| 3 Well     | A segmented track, a history capsule, a command block, a stepper      | `--octant-well` or the field paint                         | one hairline at most                                 |
| 4 Floating | A menu, popover, hover card, toast, dialog, sheet, the tour card      | `--octant-float-glass` (see [Translucency](#translucency)) | one hairline and `--octant-shadow-pop`               |

| Shadow token                 | Dark                                                                      | Light                                                                         | Use                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `--octant-shadow-pop`        | `0 16px 40px -14px rgb(0 0 0 / 70%)`                                      | `0 16px 40px -14px rgb(16 24 40 / 28%)`                                       | Every floating surface, under its hairline outline                                         |
| `--octant-shadow-card-float` | `inset 0 1px 0 rgb(255 255 255 / 6%), 0 12px 28px -10px rgb(0 0 0 / 50%)` | `inset 0 1px 0 rgb(255 255 255 / 70%), 0 10px 24px -10px rgb(16 24 40 / 16%)` | The cards that ask above the composer (`none` under increased contrast and forced colours) |
| `--octant-shadow-overlay`    | `0 0 0 1px rgb(255 255 255 / 10%), 0 12px 32px -12px rgb(0 0 0 / 70%)`    | `0 0 0 1px rgb(16 24 40 / 10%), 0 12px 32px -12px rgb(16 24 40 / 28%)`        | A small float drawn by a feature (tooltip card)                                            |
| `--oct-shadow-float`         | `0 6px 24px -10px rgb(0 0 0 / 30%)`                                       | `0 4px 18px -6px` ink 7%                                                      | The side panel's sheet, Design Studio's bars                                               |
| `--oct-shadow-rest`          | `0 2px 12px -6px rgb(0 0 0 / 30%)`                                        | `0 2px 12px -6px` ink 7%                                                      | The composer's box: the float's ink, closer and shorter                                    |
| `--octant-shadow-hairline`   | `0 0 0 1px var(--octant-border)`                                          | the same                                                                      | A ring where an outline cannot be used                                                     |

The resting shadow tokens (`--octant-shadow-xs`, `-sm`, `-md`, `-lg`,
`-control`, `-control-pressed`, `-selected`, `-well`, `-primary`,
`-raised-glass`) stay as names and are `none`. A floating surface's edge is
its hairline outline, so it sets no border. What sits on a floating surface takes
its fills from the float (`--octant-float-control`, `-hover`, `-pressed`,
`-line`), so a pointed-at row in a menu is a lift, not a dent.

### Motion

| Token                         | Value                            | Use                                 |
| ----------------------------- | -------------------------------- | ----------------------------------- |
| `--oct-motion-fast`           | 150ms                            | Feedback; an overlay arriving       |
| `--oct-motion-base`           | 200ms                            | Geometry; a switch thumb            |
| `--oct-dur-fast`              | 100ms                            | An overlay leaving                  |
| `--oct-motion-panel`          | 300ms                            | The sidebar sliding open or closed  |
| `--oct-motion-spring-surface` | 240ms                            | A dialog or a sheet settling        |
| `--oct-motion-spin`           | 900ms                            | A spinner turn                      |
| `--oct-motion-crawl`          | 2s                               | A spinner turn under reduced motion |
| `--oct-motion-pulse`          | 1.6s                             | A live dot                          |
| `--oct-motion-flowing`        | 36s                              | The Flowing ground's CSS fallback   |
| `--oct-motion-ground-in`      | 1200ms                           | A drawn ground fading in            |
| `--oct-ease-standard`         | `ease`                           | Ordinary transitions                |
| `--oct-ease-motion`           | `cubic-bezier(0.22, 1, 0.36, 1)` | Overlays arriving                   |
| `--oct-ease-color`            | `cubic-bezier(0.4, 0, 0.2, 1)`   | Overlays leaving, colour            |
| `--oct-ease-spring-surface`   | `linear()`, a damped spring      | The three large surfaces below      |

- **Overlays** (menu, context menu, select, combobox, popover, tooltip, hover
  card, dialog, sheet, their scrims) fade in over 150ms and out over 100ms. A
  popup settles from 98% at its anchor, a dialog from 98% about its centre, the
  sheet rises 8px. Only opacity, scale and translate change. A recipe carries
  no arrival classes of its own.
- **The spring** belongs to three large surfaces and nothing else: a dialog
  and a sheet settling into place (their scale or rise, over
  `--oct-motion-spring-surface`; the fade keeps 150ms), and the sidebar
  sliding open or shut (over `--oct-motion-panel`). It is a damped spring
  (damping ratio 0.9) written as CSS `linear()`, so no motion library ships:
  90% of the way by 38% of its time, 99% by 57%, and never more than 0.2%
  past the mark, so no text or edge visibly bounces. Leaving, a dialog and the
  sheet keep the quick 100ms fade. Every other control stays on the curves
  above in the 100 to 200ms band; there is no spring on a menu, a popover, a
  row or a control, no decorative entrance on content and no sound. `ui:check`
  refuses the spring anywhere else, and refuses a reading of it that is not
  behind both Reduce motion switches (maintainer decision, 2026-11-28).
- **Present is the one place content enters**, and only as a deck's author
  chose: a slide's builds (`appear`, `fade`, `rise`, `scale`, `wipe`) and the
  deck's transition between slides (`fade` or `push`, in the direction
  Present moved). Each runs once per step over `--oct-motion-panel` on the
  standard curves, never the spring. The document's thumbnails and an export
  draw each slide finished, and so does a public link's deck, which runs no
  script and moves between slides with neither builds nor a transition. Both
  Reduce motion switches cut them: a build shows at once and a slide replaces
  the last.
- **Pointer answers are instant.** Hover, focus and press change a fill, ink,
  border, shadow or underline in the same frame, with no `transition`: a
  fill that fades in over 150 to 200ms reads as a web page (seen 2026-11-16).
  The motion tokens above belong to movement and arrival: overlays, a panel
  sliding, a chevron turning, a switch thumb, a progress bar. A control that
  fills on hover also has a pressed step one darker (`-pressed` on a control,
  `--oct-wash-pressed` on a row), disabled shows neither, and nothing scales
  or shifts.
- **Press** darkens a fill and moves nothing. Chrome text does not select on a
  drag; controls keep the arrow cursor; the hand is for a real link. Disabled
  is `--oct-disabled-opacity` (0.75), no hover fill, no pointer events.
- **Reduced motion** (system or setting) removes every transition, the spring
  included, and holds every drawn ground on a still frame. The spring's rules
  apply only under `prefers-reduced-motion: no-preference` and without
  `data-octant-reduced-motion="true"` on the root. Running state always has a word or shape
  as well as motion. A spinner is the one thing that keeps moving, one slow
  turn per `--oct-motion-crawl`, because a frozen spinner reads as a hung
  app; a live dot holds still.

### Focus

One indicator, declared once in `octant.css`: a 2px inset outline
(`outline-offset: -2px`) in `--oct-focus-edge` (the ink at 50%, at least 3:1),
following the control's radius, on `:focus-visible` once a key has moved the focus
(`data-octant-input="keyboard"`). Focus that a page or a dialog places when it opens
draws none before that: Settings opened with a white frame round its search
(maintainer decision, 2026-12-27). A checked box or a switch that is on, filled with the
accent, inverts it to `--oct-focus-edge-on-accent`; the solid-ink primary
button takes the page colour as its edge. A focused text field or text area
draws no 2px edge, however focus arrived: it shows its caret and its own edge
stepped up (ink 30% under the pointer, the input edge by keyboard, the same
weight). _Why:_ a dialog opened by keys drew a 2px edge round its first field
while the same dialog opened by the pointer only stepped the field's edge, two
focus looks for one field. A container that only holds the keyboard (menu, dialog,
listbox, preview card) shows no edge; its item does, except a menu's row, which
the keys light with the hover fill alone, as the pointer does: they move one
highlight, and a 2px edge on the keyboard's row drew the same current row two ways. The composer frame draws
no edge. Focusing the prompt strengthens the writing surface's own inset line. Recipes paint no ring or halo; feature CSS never suppresses, recolours
or doubles it; `--octant-focus-ring` is never the indicator.

### Accessibility

- Text 4.5:1, large text 3:1, marks and edges 3:1, on every material
  ([Translucency](#translucency) for glass), on a lit row as at rest: a lit
  row's meta steps up to the secondary ink ([Menus](#menus)), and on a float
  accent is a mark, not text
  ([Tabs and segmented choices](#tabs-and-segmented-choices)).
  `apps/web/src/theme/floatContrastContract.test.ts` scores these pairs from
  the shipped tokens.
- Pointer targets at least 24px on desktop and 44px on touch.
- Every overlay opens, navigates and dismisses by keyboard, and returns focus.
  A menu opened by keyboard starts on its current choice. Radio groups
  (`OctantRadioGroup`) and listboxes/comboboxes (`OctantListbox`,
  `OctantCombobox`) share one keyboard model: Tab lands on the group once
  (roving tabindex or virtual focus), Arrow keys move, Home and End jump, and
  disabled options are skipped.
- Tab order follows reading order from the left; the sidebar comes before the
  window chrome. A surface that takes Tab or Escape offers one documented way
  out.
- Increased contrast is one state with two triggers, published as
  `data-octant-increased-contrast="true"`; it swaps the text roles for their
  `-high-contrast` values, every hairline for the strong border and every
  translucent surface for its opaque colour.
- Every app form is `noValidate`; Octant owns validation, association and
  focus. A refused server command is never a silent no-op.
- A list, a sheet or lines of text cut by the box they scroll in fade over the
  last 24px at the edge they continue past, and at no edge they have reached
  (`scroll-fade`, `ui/scrollFade.ts`; 2026-12-28). The sidebar's threads and
  the groups docked under them fade by a scroll timeline in the styles alone,
  since their rows change too often to be watched (2026-12-29); there a
  scrollbar that takes a strip fades with them, and elsewhere the fade ends
  before it. A sheet fades at its right edge alone, since its row numbers stand
  at the left. Increased contrast and forced colours draw no fade, and the
  prompt keeps its line there ([Composer row](#composer-row)).
- One scrollbar for every product scroller (`styles.css`): a thin thumb in
  `--octant-border-strong`, `--octant-divider-strong` under the pointer, no
  track, forced-colours fallback.

### Layers

| Token              | Value | What stands there                                                          |
| ------------------ | ----- | -------------------------------------------------------------------------- |
| `--oct-z-base`     | 1     | Ordinary stacking                                                          |
| `--oct-z-sticky`   | 20    | Sticky parts of a page                                                     |
| `--oct-z-overlay`  | 40    | The top of page chrome                                                     |
| `--oct-z-floating` | 50    | Dialogs, sheets, their scrims, the guided tour's card and ring             |
| `--oct-z-toast`    | 55    | Notices                                                                    |
| `--oct-z-popup`    | 60    | Menus, context menus, popovers, selects, comboboxes, tooltips, hover cards |

Inside the workspace nothing goes above 8: the window's controls are 8 and the
line beside the sidebar 3, under the sidebar's
grab edge at 4. A new surface takes a token, never a number of its own.

### Appearance

What a person can change about the look, and how each choice reaches the
tokens above. Settings › Appearance and Text draw these controls; their placement and
copy are in [Settings](docs/design/settings.md).

**A theme from a few seeds.** Every surface, wash and line in this document is
a mix of three things: the ground (the workspace role), the ink (the primary
text role) and the accent. The bundled tinted presets are built from one OKLCH
hue each (`tintedPreset`, `packages/theme/src/presets.ts`); Standard, Light, Dark
and the warm Octant preset are written out. A **Custom** preset per mode takes
three seeds (Ground, Ink, Accent) and a **Contrast** step (Soft, Standard,
Firm). The step moves the control fills, the edges, the selection and the
washes (3.5% and 7%) and the hairline (10%) one notch, each scaled by 0.75 at Soft
and 1.5 at Firm (`--oct-contrast-scale`); the reading surfaces (the page, the
panes, the float) keep one fixed step off the ground, because the status hues
are chosen against them. The theme moves secondary and muted text toward the
ink seed only as far as their painted surfaces require. A failed contrast check
keeps the last valid palette and shows the failing pair in Settings.

| Choice                | Offers                                                                       | Reaches                                                                           |
| --------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Mode                  | System, Light, Dark                                                          | `data-octant-theme-mode`; `color-scheme`                                          |
| Light and Dark preset | The bundled presets and Custom                                               | The `--octant-*` roles                                                            |
| Depth                 | Flat (default), Subtle, Raised                                               | `data-octant-depth`                                                               |
| Style                 | Colour (default), Mono                                                       | `data-octant-style`; Mono roles                                                   |
| Accent                | Theme accent, colour swatches and Mono                                       | `--octant-accent`, `-foreground`, `--octant-primary-foreground`                   |
| Glass                 | Off, Subtle, Strong; Tint                                                    | [Translucency](#translucency)                                                     |
| Density               | Comfortable (default), Compact, Spacious                                     | Below                                                                             |
| Interface font        | System (default), Geist, a custom stack; size 8 to 32 px, 14 by default      | `--octant-ui-font-*`, `--oct-text-step`                                           |
| Smooth text           | On (default), off; hidden off a Mac                                          | `data-octant-font-smoothing`; grayscale smoothing on a dense display only when on |
| Timestamp format      | Optional `12h` or `24h` in saved/imported themes (unset uses locale default) | `data-octant-timestamp-format`; shared clock/date-time format                     |
| Transcript            | Small, Medium, Large; Narrow, Medium, Wide                                   | `--oct-transcript-font-size`; the column measure                                  |
| Code, terminal        | Family, size, line height, ligatures                                         | `--octant-editor-*`, `--octant-terminal-*`                                        |
| Background            | A ground, its options, and where it shows                                    | [Home with the drawn ground](#home-with-the-drawn-ground)                         |
| Accessibility         | Increased contrast, Reduced motion, Reduced transparency                     | The root attributes these rules key on                                            |
| Theme file            | Import and export as JSON                                                    | The persisted theme settings                                                      |

**Density.** The three settings change row heights and padding.

| Value                  | Comfortable | Compact | Spacious |
| ---------------------- | ----------- | ------- | -------- |
| `--oct-nav-row-h`      | 32px        | 28px    | 36px     |
| Settings row minimum   | 52px        | 44px    | 60px     |
| Settings row padding   | 12px        | 8px     | 16px     |
| Settings fold, empty   | 44px        | 36px    | 52px     |
| Settings row, one line | 36px        | 36px    | 44px     |
| Page row, one line     | 48px        | 40px    | 56px     |
| Page row padding       | 8px         | 4px     | 12px     |
| Sidebar thread padding | 8px         | 4px     | 12px     |
| Menu row, one line     | 32px        | 28px    | 32px     |
| Environment row        | 32px        | 28px    | 36px     |
| `--oct-thread-gutter`  | 40px        | 32px    | 48px     |

Density reaches every list (maintainer decision, 2026-12-28). A page row is a row of
Home, Inbox, To-dos, To review, Pull requests, Issues, Linear issues, Agents,
Automations, Workflows, Artifacts, Archive or a Project's page, of Navigator's start,
of Zen's thread picker and of a search's results; a tool in the side panel that shows
one of these lists shows its rows. Each takes the same 8px step from its own height:
44px for a checkout Project's threads, 46 or 60px on Home, 52px in a table. The step and the
room over and under a row's words are two names (`--oct-list-row-step`,
`--oct-list-row-pad`), set in `octant-bridge.css` alone, and no page row's height is a
number in code, so a scroll lands where it should at every density. When Density
changes, the first thread in view in the sidebar stays where it stood. Where a finger
points, Compact leaves a page row at its Comfortable height, since a finger needs 44px.
A one-line Settings row holds a 28px control, and a memory Project's thread is one, so
neither has anything to give in Compact. The sidebar's threads and its search results
take a page row's room over and under their words, and the threads closer lines in
Compact. Menus get closer in Compact and keep their Comfortable height in Spacious.

What is not a page's list of rows keeps its size: a card (Projects, the Board, the
Artifacts gallery, an open question), a field, a heading, a figure and a table of
figures, a list in a dialog other than Search, and the side panel's own tools (files,
changes, tests, commits, pages).

Controls stay 20 / 24 / 28 / 32px and every type role keeps its size; a larger
or smaller interface is the interface size, not density.

## Window frame

The window is two flat grounds side by side with one line between them (maintainer
decision, 2026-12-23).
The icon rail and the thread list stand on the sidebar's ground; the stage (the
thread, Environment, the dock and the bottom panel) is the page's, and its columns'
headers are its top row. No bar, fill or rule runs across the top of the window, and
nothing frames the work: no gap, outline, corner or shadow. The
[notice stack](#toasts-and-notices) floats under that row and is not a bar.
Geometry lives in `shell.css` and
the tokens in `octant.css`; what each region holds is in
[Workspace: Presentation](docs/design/workspace-presentation.md).

| Token                 | Value                  | What it measures                                                                                                 |
| --------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `--oct-sheet-top`     | 2px                    | What stands above the stage's headers, in the page's own colour, so they share a line with the window's controls |
| `--oct-pane-header-h` | 42px                   | Every header on the stage                                                                                        |
| `--oct-window-row-h`  | 44px, the two together | Where the rail, the list and every pane body start; the height of the layer that drags the window                |
| `--oct-toolbar-h`     | 44px                   | The one row of a window 680px wide or narrower                                                                   |
| `--oct-rail-w`        | 52px                   | The icon rail                                                                                                    |

_Why three numbers at the top._ One 44px token used to mean a header's height,
where a pane starts and how far the window drags. With the headers starting 2px
inside the window those are three lines, so each has its own name and the window
row is written as the sum of the other two.

**The two grounds.** The shell paints both, once: the sidebar's colour
(`--octant-window-surface`) up to the stage's left edge (`--octant-stage-left`) and
the page's (`--octant-stage-ground`) after it. Under Glass they are the same two
grounds as see-through tints ([Translucency](#translucency)). The sidebar is a step
darker than the page in light and in dark
([The page and what is painted](#colour-roles-and-surfaces)), so the list recedes
and the work is the lighter of the two. The rail and the list are read straight
on the sidebar's ground, with no fill or gap drawn round them or between them, and
both run to the window's bottom edge. One hairline stands after the rail, between it
and the list, or the page while the list is hidden, from the roof of the Home
glyph to the foot of the last button (Icon rail, below);
without it the two read as one column (maintainer request, 2026-12-03). Where a
picture runs under the list, the sidebar's ground keeps most of its own colour over it
(`--octant-sidebar-keep`: 90% behind start screens, and a step more than the pages keep
where the picture runs behind everything; all of it under reduced
transparency and increased contrast).

**The line between them.** One 1px line in `--octant-pane-line` stands on the
stage's left edge from the window's top edge to its foot. The shell's `::after` draws
it above the content, so no pane covers it, and under the sidebar's grab edge, whose
own line lights on the same pixels. It is the only line round the stage: the stage
runs to the window's other three edges and draws nothing there.

_Why two tones and one line._ The list is read beside the thread all day, so the
step between them is small, and the line says where it falls. On one shared tone the
line had to tell the two apart alone.

**The stage.**

- Its columns are flat panes that share their edges. A 1px line in the pane line's
  colour stands between two neighbours, drawn once by whichever lies to the right
  or below. The dock's own line runs to the window's top edge, as the sidebar's
  does. A
  lower tile's header rule, its control row and the Browser's address row use it
  too, so every hairline on the stage is one colour.
- A pane's fill (`--octant-pane-fill`) is the page's colour, and clear under Glass,
  where the page's ground is the paint. A thread, a
  start screen, a page and a tool are clear on it, header included: a pane whose fill
  started under its header drew the header as a band.
- A pane's bar is the pane's own colour (`--octant-sidebar-fill`), told from what
  scrolls under it by a rule and not by a tone.
- The application ground lies on the stage under its content, in the stage's own
  box ([Application ground](docs/design/application-ground.md)).

**Headers on the stage.** Thread, inspector and tool headers are 42px high.
A 32px tab sits 5px from either edge. Window controls keep their native position.
A split begins below the tool strip, whose tabs name both sides: the side that
takes commands has the open tab's fill, the other a quieter one, and neither half
repeats its name. The Browser's address row is 42px like every tool's own, over a
36px page strip with 28px targets.

A title (the Project mark and name, the thread title, the device chip) is
left-aligned and vertically centred, starting 20px after the stage's left edge,
the thread column's own inset, so it stands over the transcript's left edge.
Where the window's controls stand over the header, it starts 20px after the room
they keep. It does not move when a thread opens or closes or the dock opens, only
when the sidebar is resized or toggled. It has its header's whole room, up to the
thread's own controls at the header's end or the next pane; only the last fifth of
it, at most 64px, stays free to move the window by. The controls keep their width
and the title gives way to them. Kept to a line with a row of tools at the stage's
corner, a 140px title was cut to 55px in a 900px window beside 524px of empty
header (2026-12-03).

A destination page's header ([Page shell](#page-shell)) is its top row, as a thread's
is: the title and the page's actions stand at the row's height on the line a thread's
title stands on (maintainer decision, 2026-12-23). Under it the row stood empty and the
heading dropped 57px on the way from a thread to a page. With the sidebar hidden the title
starts after the window's controls. The header stands over what scrolls and not in it: the
page holds still and its body scrolls, so the scroller's own edge cuts the rows where the
header ends and nothing is painted over them. The header's ground is the page's, unbroken,
in an opaque window and under Glass. Its controls take the press and the rest of it moves
the window. The Pull requests reading pane cuts its rows the same way under its tab bar.

_Why nothing is painted._ A header pinned inside its scroller has to hide the rows passing
under it, and Glass ignores `backdrop-filter` in the packaged window, so the cover was the
page's opaque colour: a dark bar across a see-through page. Stretched over the top row,
so that no clear strip stood above it, the bar was 80px tall (maintainer, 2026-12-03:
"hideous"). Cutting needs no colour to match.

_Native window buttons._ Leave the macOS traffic lights at their native
position. Changing their position can enlarge the title-bar overlay and
intercept clicks. The stage's controls centre on the tab strip.

**The window's controls.** Hide or Show sidebar, Back and Forward are one
cluster (`WindowControls`, a
group named "Window controls") at the window's top-left corner. The shell owns
it, and it stands at the same window coordinates in both sidebar states and
under every Icon rail choice
([Workspace](docs/design/workspace-presentation.md#icon-rail-and-window-controls)). While
the sidebar is hidden, Search and New thread follow Forward in that order,
because the list whose head offers them is away. The controls keep the same
scope when the sidebar is hidden. With the rail away as well, an 8px amber dot on
Show sidebar says that something waits on the person, since no other mark in the
window can.
The Zen recovery notice is the cluster's last item in both states: one icon button
in the warning ink, "Recover Zen", in a status region that says "Zen needs
recovery." The cluster comes before the rail and the list in the document, so focus
moves through the window in reading order. Each control is 28px
(`--oct-rail-button-h`) with the control corner, centred in the window row.

| Host                                                            | Hide or Show sidebar | Back | Forward |
| --------------------------------------------------------------- | -------------------- | ---- | ------- |
| A Mac window with its window buttons                            | x 80                 | 108  | 136     |
| No window buttons: macOS full screen, Windows, Linux, a browser | x 8                  | 60   | 88      |

Search and New thread, while the sidebar is hidden, follow Forward at the
control's 28px pitch.

- On a Mac window the controls touch. The renderer keeps
  `--octant-native-traffic-light-leading-width` (80px) clear before them, which
  only a window that draws its buttons over the page reserves.
- With no window buttons the sidebar control stands at the window's 8px inset, in
  the rail's own column straight above its faces, and the rest start 8px after the
  rail's width, whatever the rail choice. Nothing then crosses the rail's edge.
  At 680px and under, where there is no rail, the controls touch from the same
  inset.

_Why one cluster._ The open sidebar once drew these controls itself and a bar of
its own drew them while it was hidden, each with a start of its own: Back stood at
x 110 over an open sidebar and at x 220 beside a hidden one (measured 2026-12-03).
A control pressed twice in a row has to stay under the pointer.

**One surface under a hidden sidebar.** With the sidebar hidden there is no
sidebar's ground: the rail and the page share the page's all the
way to the window's top edge, on every host (maintainer request, 2026-12-11), parted
only by the rail's own hairline. The whole window takes the page's ground
(`--octant-window-surface` is `--octant-stage-ground`), so under Glass the rail is on
the same see-through tint as the page, and a see-through sidebar on its own leaves
nothing see-through behind the rail. The line beside the sidebar goes with it. The
headers and the window's controls stay on their line: the leading pane's header keeps
its height and its place and only clears room past the floating controls. A picture
spans from the window's top-left corner
([Application ground](docs/design/application-ground.md)).

_Why._ A tone of its own round a rail of icons, and an outline round the page beside
it, both read as a frame round the page. The maintainer asked for one surface parted
only by the rail's divider (2026-12-10).

**The list beside a hidden sidebar's rail.** While the sidebar is hidden, resting
the mouse on Home in the rail for 120ms shows the list floating beside the rail:
under the window's row, at the sidebar's own width, with a float's glass, hairline,
corner (`--oct-radius-lg`) and shadow. It holds what the list holds beside an open
sidebar's rail: the head, the threads and the Projects. Choosing a thread or New
thread puts it away, as do Escape and the pointer leaving Home and the list for
240ms; a menu it opened, or its search field in use, keeps it. A tap on Home goes
Home and the keyboard has Show sidebar, so only a mouse shows it. A native page
under it leaves the window while it stands (maintainer request, 2026-12-10).

**The thread's header controls.** Nothing stands at the stage's top-right corner
above the panes; each thread's header ends with Environment, and while the side
panel is hidden, the bottom panel's toggle (left) followed by **Show side
panel** (right). Once the side panel expands on a wide window, the bottom
panel's toggle (left) and **Hide side panel** (right) move to the trailing edge
of the side panel's own top bar, leaving Environment anchored at the end of the
thread header (maintainer decision, 2026-12-06). While the thread holds due
[Decisions](docs/design/decision-inbox.md), their number stands before
Environment and opens the tool. A draft's header ends with
Environment alone, since a draft has no panels
(see [Start screen: New thread](docs/design/start-screen.md#new-thread)). They
are the shell's 28px icon buttons with tooltips (Environment draws a 16px glyph
and so do the panel toggles, [Icons](#icons)), 4px
apart, ending 8px before the bar's end, and they keep their width while the
title gives way (see [Workspace: Tool lifecycles](docs/design/workspace-tool-lifecycles.md)).
A panel toggle draws one glyph whether its panel is shown or hidden (the bottom-panel
outline for the bottom panel, the right panel for the side one); its pressed face and
its name say which (maintainer decision, 2026-12-09). Pressed, a toggle and Environment
take the wash of everything selected (`--oct-wash-selected`) with the strong ink: the
control fill they had is the stage's own colour in a light window, so on and off looked
the same. Until 2026-12-05 a
tray of tool buttons stood at the corner, with More window actions beside it in a
narrow window, and every header on the top row ended before its measured width;
the tools now open from the side panel's + (and from the empty side panel's own
launcher), so the headers and the side panel's tab bar run to the window's edge.
The Project's actions stand in the active thread's header (see
[Window row and stage headers](#window-row-and-stage-headers)).

**Dragging the window.** Electron's native frame has `titleBarStyle: hiddenInset`,
and a transparent page does not drag by itself. One drag layer, the shell's first
child, covers the window row edge to edge (44px, `--oct-window-row-h`) on a Mac
window that draws its buttons. Electron applies drag and no-drag rectangles in
document order, a later one overriding an earlier one, so every control in the row
opts out with `window-no-drag` on its own box. No container that spans empty space
in the row (the sidebar, the Projects pane, the rail's column, the dock, a header,
either cluster's root) is `window-no-drag`, and nothing after the layer is a drag
region over it: either left empty stretches undraggable. So an empty run of a
top-row header drags the window; a side panel tab there is dragged along its bar
by its label, and a pane by its breadcrumb. A bar that is not in the top row is picked up
by its empty run too. Test the row's controls in the packaged app.

**Icon rail.** `--oct-rail-w`, 52px, from y 44 to the window's bottom edge, with no
fill and no outer line. One 1px hairline (`--oct-hairline`) parts it from the list, or
from the page while the list is hidden, from the roof of the Home glyph (y 52) to 8px above
the window's bottom edge, level with the foot of its last face. Each button has a 36px face
(`--oct-rail-face-h`) with an 8px radius, a 16px drawing in the meta ink
and 8px clearance on either side. The first face begins at y 44. A 4px gap
puts the centres 40px apart. A divider is a 16px rule centred in an 8px box, which keeps every face under
it on the same grid. The current face takes the borderless
`--oct-wash-selected`, and strong ink, on the same drawing, while the pointed-at face takes `--oct-wash-hover` and the reading ink (`--oct-fg`).
A control whose menu is open keeps the active face treatment. How many threads wait stands on the Inbox glyph's upper corner as a 16px pill in the
accent with the number in it, ringed 2px in the ground the rail stands on (maintainer
decision, 2026-12-26; a bare dot said that something waited and not how much). The
pill steps past the face, so it covers no more than a corner of the glyph, and "99+",
as wide as the glyph, stands over it (2026-12-28: inside the face it hid a quarter of the tray). A
pinned Project's mark carries an 8px dot at the same corner for what its threads come
to, one at a time: amber where one asks, green where one finished unread, the accent
while one works. Amber as a mark or a dot is `--oct-held-mark`, the warning ink with
its lightness raised to a mark's 3:1, since the ink itself reads brown as a fill in
light. The
rail starts with Home. The foot is Navigator over a divider, then the person's
account face, a round 36px face holding their 24px avatar. Plan usage shows
there as the person chooses in Settings › Sidebar › Plan usage (maintainer
request, 2026-12-09): one usage ring round the avatar, the default (maintainer
decision, 2026-12-07); a Usage button above the face, a rail button with the
chart glyph that opens Settings › Usage and on hover or focus shows a
card of every account with a reading; or neither. The ring is
32px, a 2px arc flush with the circular face whose inner edge
stands 2px clear of the avatar, so neither is scaled: the arc in the provider's
hue, or for a provider with none (and under Mono) ink 50%, the strong ink close
to a limit, on an ink 12% track; an empty track in the warning ink once
spent, which is the one amber thing the foot can show. With no reading there is
no ring
([Workspace: Account face](docs/design/workspace-presentation.md#icon-rail-and-window-controls)),
and nothing more: no Settings gear or Help of its own.
What the rail holds, in which order and in which state, is in the same section.

**The list's head.** Rows on the sidebar's ground, from under the window row, as wide as
the thread rows under them. The top row holds Search as a glyph and its word, then
**New thread** as a 28px icon button.
When the rail is hidden, Home joins the row and Search uses just its icon
to keep the row on one line. Opening a conversation keeps this head in place.
Search opens an inline field. While it is open the trigger gives way to
Close search for an empty field, then Clear in the populated field. Escape
on an empty field returns to the trigger. Results
read as thread rows do: the title and its state or age, the Project under it, then
the excerpts. They mark matches in the title and excerpts and
keep the keyboard row in view through refresh. When the person
has saved custom Project views, the scope row surfaces the view switcher
(icon buttons or an icon with a dropdown) alongside the filter menu. Hover
and keyboard focus reveal the full view name. Search keeps the previous matches
visible and unavailable while results update within the same scope. Clearing
the search or changing scope removes them immediately. When they have
no custom Project views, the scope row stays hidden in the Projects view and the
quiet heading, the view's own name (**Activity**, **Projects** or **Groups**),
carries the subtle `24×24` hairline-free
Collapse/Expand all, Sort & Filter (with **New view**), and Add Project controls
directly; in Groups the last is **New group**, after **Ask an agent to organize**. The heading and its controls share secondary ink at rest. The
trailing glyphs of Search, New thread and Add Project line up. The Work and
Code switch from earlier versions is retired. While the sidebar is hidden,
the window controls reserve the width of all their buttons before the first pane title. The other header icon buttons have 28px
faces. All use 16px drawings. While the person is using the search (a press on
it, the thread-search key, or typing in it) or it holds text, the field takes a
quiet fill, the typed text runs from the glyph to a 24px Clear, and the key hint
shows only where there is room; the rows round it stay as they are. An empty
field that loses focus is at rest again.

**New thread.** Mod+N by default and bindable; every New thread button shows
the chord as a quiet key cap in its tooltip. It is the one way to start: a
coordinator is an option on the page it opens, never a second button beside it
(maintainer decision, 2026-12-27).

**Navigator's view.** Navigator opens in the stage, as a thread does, at every
window width: the full centred reading column, with the sidebar and the rail in
place (maintainer decision, 2026-12-07;
[Workspace](docs/design/workspace.md)). It has no column of its own at the
window's edge and no popover. It can also be a tab in a thread's side panel,
where it is a tool tile like any other. Its head is the stage's 42px header at
every interface size and starts with Navigator's face, a 24px round tile
holding the chosen avatar. Automatic uses accent ink on the accent's 16% wash.
A chosen color uses a neutral wash. Press the tile to open the Avatar setting.
Its words are one
line: the name, then the model in the muted ink, which gives way first and is whole in
its tooltip, then "Replying…", which is never cut. Zen's panel has a
taller head with the model under the name. Before the first message the view is
its start page, and opens as every page does: the face at 32px and the name in the
page title's 28px, with no line under them and no Close, since the rail and any row
leave it. The places to act follow in the list pages' own parts, and the setup line,
or the composer once a model is chosen, stands right under them: at the window's
foot it left half the page empty between the two. With a conversation what needs the person is one card over it. On the rail Navigator uses the rounded square of a tool.
Its status dot sits in the upper trailing corner, clear of the account
ring. Hover and focus identify the bot and state, with a count for waiting
requests. The account stays circular. Its card names the account, remaining
usage and next reset when reported.

**The sidebar.** 280px by default, resizable (220 to 420px). It starts under the window row, at y 44, and holds none of the
window's controls. Its head holds the actions and saved views described above. The list ends with its own
rows and no strip under them: the app's name stands in Settings, Keyboard
shortcuts is a Settings page, and Settings leads the account menu (maintainer
decision, 2026-12-07). Rows are 32px (`--oct-nav-row-h`) on a 12px
inset (`--oct-nav-inset`), the account row 44px. Every row sits on one grid in
a column of that width: its leading icon (16px, centred on the column, so the
account's 20px avatar shares the centre) starts at
the inset, its label 8px after the icon, and its trailing things (a shortcut, a
count, an age, a provider mark, the filter row's last glyph) end on the inset at
the right. A group heading is one 28px fold button across the row: its text
(or the state's dot before it) starts at the icon column, its count follows
at the right and one chevron ends on that right edge, right when folded and
down when open, always drawn and never only on hover; groups stand 12px apart, a step more than the rows inside
them, and the first stands 8px under the head. A thread row has up to three
groups of fields, one button with one accessible name ("title, Project, branch, pull
request, status or time"). [Workspace](docs/design/workspace-presentation.md#sidebar)
defines the fields and their order. Both arrangements give the title its whole
line by default. In the list it stands between the Project with the state over it and
the computer with linked work under it (maintainer decision, 2026-12-27). In the
Project tree, whose heading names the Project, it stands over one line that opens with
the state and ends in the time. Saved custom layouts keep their chosen fields and line
breaks.

- **The title's line** (maintainer decision, 2026-12-27). The title alone, 14px on one line:
  in the secondary ink while the thread has nothing to say, a step over the quiet lines,
  in the reading ink under the pointer, picked or open beside the focused thread, and in
  the strong ink while it is open, asks or has finished unread. With every title in the
  reading ink the list had no first thing to read (maintainer request, 2026-12-27).
  Nothing else stands on its line, so it is cut only where the sidebar ends. A title
  that gives way loses its middle, so two that start alike still differ. A hover or
  keyboard preview wraps it whole.
- **The quiet lines** (muted ink). Over the title, the 16px Project mark and the name,
  with the state at the line's end: its 16px mark, its word and its time together
  (**Needs you** 2m, **Working** 9m, **Finished** 18h), or the age alone. Under it, the
  computer, this one included, then linked work and the provider's mark at the line's
  end. In the Project tree the one quiet line opens with the state's mark and word and
  closes with the provider's mark and the time; at the sidebar's usual width a row there
  with a state or linked work gives the provider's place to them. These lines also hold the counted marks (running
  terminals and agents; the pull request by state glyph and number, or in the list by
  how many more there are, +2, when the thread has several; the stack's size; one ticket chip with the issue it
  belongs to and how many other issues it wrote to, OCT-7 +2), each a 16px
  glyph, as is every glyph on the line, each with its words in a tooltip and the row's
  name, the worktree or branch chip in the mono face one step under the line
  (12px), folded in the middle when long. A narrow line keeps whole things: the computer's name
  gives way to its mark, then the stack's size and the issue's "+N" leave, and only then does a long
  key lose the start of its prefix, or all of it where no whole ellipsis fits. Who started
  the thread and a worker's coordinator are said on a line of their own, and a
  layout that carries the live step says on every Working row (while the view
  shows Status) what the turn is doing in plain words (Running bun bench.ts),
  followed for a server Project by the server's glyph and name in a hairline.
- **A thread in a state** is said once (maintainer decisions, 2026-12-04 and
  2026-12-27), as the [state table](#colour-roles-and-surfaces)'s mark in its tone and its
  word. The word takes the state's colour and the medium weight where something
  waits on the person or went wrong: Needs you and Limited in the warning tone, Failed in
  the danger tone. Working and its time take the running blue at the line's own weight,
  so it is found without speaking up. Finished, Waiting and Snooze ended keep the line's ink. The mark of Needs you says which
  kind of request it is, a shield or a question mark; under a **Needs you** heading,
  which says the state for its rows, the word is the kind, Permission or Input, and
  under **Finished** the row draws neither. In the Project tree a row that carries
  nothing is one line: its title, its state's mark and its time, with the word in the
  tooltip and the name. In a custom layout without Time and status
  drawn with its label, the word stands in for a folded provider mark at the
  end of the middle or top line. What is asked and its answers are on the
  row's hover card, so a row keeps its height and nothing moves when a thread
  changes state ([Workspace](docs/design/workspace-presentation.md#sidebar)).

Colour is spent on the state, linked work and the Project's mark
only; the row's other facts keep the ink roles. A Project has one mark
([Project mark](docs/design/workspace.md#project-mark)), the same wherever it is
named and across launches. The list's default row gives the Project and machine
13px type on 18px, keeps 2px between lines and uses 8px top and bottom
insets (4px and tighter leading in Compact, 12px in Spacious). Lines grow with the type.
Keep a larger gap before the stack count than between a pull request and
its related count. The **Working** group holds running and waiting threads,
and each keeps its own state. Selected has one look across the sidebar, on a
thread row, a destination row and the active Project's row alike (maintainer
decision, 2026-12-07): `--oct-wash-selected` (9.5%), a faint inset rim
(`--oct-border-faint`), the small corner (`--oct-radius-sm`) and the strong ink;
the focused thread takes the [depth](#depth) the person chose and its title is the strong ink at 500. A pointed-at row takes
`--oct-wash-hover` (4.5%);
on either, the row's time and details read in
the secondary ink ([Accessibility](#accessibility)). No bar marks a row: a thread open in another
pane of the window takes the text ink, and only the focused one the fill and
the strong title. Group captions take the meta ink.
The list has no state headings by default (maintainer decision, 2026-12-26): **Pinned**
stands over the pins, and the rest is one run. Settings › Sidebar › Headings in the
thread list groups that run under **Needs you**, **Finished** and **Earlier**. **Working**, **Snoozed**
and **Settled** are docked at the foot of the sidebar, in both arrangements and with
Headings off as well, so what runs keeps one place while the list scrolls (maintainer
decision, 2026-12-26). The foot has no line over it; an open group shows its rows
there, and the three together take half the sidebar's height at most and scroll
inside it. Under Snoozed, Settled and Archived a thread takes one line in every
arrangement, 36px (26px in Compact, 44px in Spacious): the Project's mark, the title, one short mark of
its linked work, and the time it wakes or last moved
(maintainer request, 2026-12-28). A heading and its count are in the muted ink, open or folded; Needs you and Finished
lead with a dot in their state's tone, folded or open, and the words and
counts stay quiet, so a colour in the list always means a state. No heading stands over an
empty group, and with nothing pinned or in any state the list has no caption at
all. Every group folds, in both arrangements, and a folded one keeps its count
and the open thread's row; a folded Project, Pinned or Earlier also shows one
mark for each state inside it. With
Headings off the unpinned rows are one run whatever Projects they hold. Every
row says its Project, by its mark and name or, at rest, by its mark (maintainer decisions,
2026-12-20 and 2026-12-28): the same Project on every row is what tells a list of threads from
a list of titles ([Workspace](docs/design/workspace-presentation.md#sidebar)). A thread's pane header is the
same breadcrumb in the stage's top row, at the text size (14px): the Project's mark,
its name in the secondary ink, a slash in the muted ink at 60%, then the
thread's title at medium weight in the strong ink. A pane that shows a
Project's own page or its conversation keeps the mark and the name in that
place and puts no slash or title after them; on a Code or Work Project the
Conversation and Overview switch (a 28px tray of 24px segments, the shared
[segmented choice](#tabs-and-segmented-choices)) stands where the title would. The active thread's header
goes on with the Project's actions, after the breadcrumb and the thread's
own controls; a pane at rest in a split has none.

**Hiding the sidebar.** Hidden, the page starts at the rail's right edge, or at
the window's left edge where no rail shows, and is one surface with the row and
the rail. The sidebar slides over `--oct-motion-panel` on
`--oct-ease-spring-surface`, and the stage's left edge travels with it. The
sidebar's ground and the line beside it appear, or give way to the page's, as the
slide starts, not half way.
Reduced motion is immediate. The window's drag layer and the window's controls are
placed by the window and not by the sidebar's column, so they stay where they are
through the slide.

**Docks.** The side panel's panes and the bottom panel are panes on the
stage: flat, touching, one line between neighbours, no corner or gap of their
own. Maximized (**Maximize panel** at the end of its bar; maintainer decision,
2026-12-10), the side panel spans the thread's column as well and covers the
thread and the bottom panel, with no animation and no handle; the sidebar stays. The side panel's tab bar is the stage's top row beside the thread's header,
on its line and as tall, and its panes start under it; with no tool open the bar
holds only its +. Divider hit areas are 8px centred on the line (`margin-left: -4px`).
Every dock tool has a size class, declared once in `rightUtilityDockModel.ts`.
**Fixed** tools (panel tools such as Vitals, Plan,
Agents and Delivery at 360px) always have that width and no resize handle,
whatever opens or closes beside them. **Flexible** tools (Browser, Terminal,
device and simulator, desktop, Canvas, Review, Document, Files) open at 640px
and resize between 480px and the dock's ceiling (half the workspace, or what
the thread's minimum leaves for a split); the handle stands only on a
flexible tool's edge. A flexible tool beside a fixed one gives the column the
flexible rules. Environment belongs to the focused pane. It reuses an
empty tool column first, otherwise reserving room beside the thread where
it fits. In a tool column it stands under the panel's own bar, whose tabs, **+**
and toggles stay, square and with no outline of its own: a rounded outline is for
what floats over something else, and one plain line divides what stands side by
side. Its rows stop at a phone's whole width, about 430px, in whatever column it
stands, since a value half a screen from its label is hard to read across; on a
phone they fill the sheet.
Decisions, drafts and running tools stay intact. See the [placement rules](docs/design/workspace-presentation.md#right-dock-and-bottom-panel).

**A tool that is read.** Tasks, Tests, Run and debug, Vitals, Agents, Decisions
and Artifacts are drawn from one recipe (`apps/web/src/surface/ToolParts.tsx`, `styles/tool-parts.css`), and
a new panel tool starts from it. The tab already names the tool, so its first
line is what is true now, in the strong ink at 15px: "3 of 5 done", "1 failed,
19 passed", "Order page". One quiet line stands under it, in the warning ink
when the tool waits on the person, and the tool's own actions stand at the
line's end. Its parts follow 24px apart, each a quiet name with its count at
the end and rows of one height with a faint line between them. A row of two
lines, such as an agent, has no line and takes its room from its own 8px. A
part the first line has already counted has no heading. Counts read from a
program's output never replace the host's verdict. A test run that was stopped,
gave no verdict, or failed with no failing test counted says that first
("Failed, 2 passed"), with that outcome's sentence under it and no share bar.
What a program printed stands in a well on the surface fill. No part is a card,
and the panel's inset is 20px on every side.

Environment is headed by its name, Pin and Close wherever it stands, in view
outside its scrolling rows. Beside a thread, unpinned it is a card clear of the
pane's edges and as tall as its content. It stands in the margin beside the
conversation where that holds it, and beside an open tool it floats over the
thread, which keeps its width in both. Pinned it is a full-height column on the
pane line.
Its rows have the navigation row's height and share 16px edges with the inset
hairlines between its four parts, which draw no captions.
A 16px glyph leads each row. Values and 28px buttons end on the trailing edge.
A row that opens a list of values has a chevron. The one picture in it is an
installed application's own icon, beside **Open in**, read by the desktop app
from this computer; Octant ships no other company's icon and draws its own glyph
where there is none to read.
See [Environment](docs/design/workspace-presentation.md#environment-tool)
for grouping and [the dock](docs/design/workspace-presentation.md#right-dock-and-bottom-panel)
for focus and dismissal.

**Narrow windows.**

| At or below | What changes                                                                                                                                                                                                                                                                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 960px       | The right dock is a sheet docked to the stage's right edge, above the composer, holding one tool (no backdrop; Escape inside it closes it); the bottom panel is unavailable; the sidebar stops resizing; no icon rail shows.                                                                                                                           |
| 680px       | The sidebar is an overlay drawer over a scrim (starts closed, closes on Escape, an outside tap or a choice); the workspace is one flat stage on the page's ground with no line or rail; one 44px row (`--oct-toolbar-h`) over it holds the window's controls and the actions, and the drawer opens under that row; pane headers drop the Project step. |

Inside a surface, layouts reflow at `--oct-bp-lg` 920px, `--oct-bp-md` 720px and
`--oct-bp-sm` 560px. At a phone's width the start screen's composer and a
thread's column stand 20px from each edge (`--oct-thread-gutter` is 0 there).

## Components

Feature code imports the adapters in `apps/web/src/ui/base`, never
`ui/shadcn` or `@base-ui/react`. The adapters wrap owned recipes in
`apps/web/src/ui/shadcn` (Base UI-native shadcn `base-nova`). Recipes paint;
feature classes position. A recipe styles the state attribute Base UI writes
(`data-active`, `data-pressed`, `data-checked`), never one it invents. There
is one interaction primitive backend, and a recipe style's own palette is
never adopted: the `--octant-*` roles stay the theme source. Every
control carries `window-no-drag`. "Glass" below means window glass is on; every
float follows [Translucency](#translucency).

### OctantButton and OctantIconButton

- **Purpose.** Every button. `octantButtonClassName({ variant, size })` paints
  a trigger another adapter renders.
- **Anatomy.** Variants `default` and `solid` (both the accent with its own ink on it: the
  one primary button, and the only thing the accent fills; maintainer decision,
  2026-12-26), `ink` (the strong ink, for the composer's Stop alone), `secondary` (control fill), `outline` (no fill
  at rest, its edge in the border role), `ghost`, `destructive` (the
  outline button's ground and edge with its label and glyph in the danger ink;
  the danger colour mixed into the ground at 10% when pointed at or focused,
  20% pressed, the label then taking a quarter of the strong ink as a
  destructive menu row does; never a fill at rest: a pink fill in a confirm and on a
  Settings row beside a menu's red text read as two danger styles, so every
  danger control in a page or a menu matches the destructive menu row; on a Settings
  row its label rests in the reading ink and takes the danger ink when pointed at,
  focused or asking, outside a destructive group), `danger`
  (the one filled red, `--oct-danger-fill` with white on it: a dialog's answer
  that cannot be undone, and nothing outside a dialog), `link`, `bare`, `rail`, `chip` (24px, border,
  muted ink). Sizes `xs` 20, `sm` 24, `default` 28, `lg` 32, `icon-xs` 20,
  `icon-sm` 24, `icon` 28. `OctantIconButton` takes a required `label` and is
  the 28px ghost icon.
- **Tokens.** `--oct-radius-sm`; 8px inline padding (6px beside a `data-icon`
  glyph), `--oct-icon-gap` (4px on `xs`); label 14/500 (12px on `xs`, `sm`, `chip`); glyph 12 or 16
  by height.
- **States.** Hover fills (ghost and outline take `--muted`), press darkens and
  moves nothing, `aria-expanded` and keyboard focus fill ghost and outline,
  `aria-invalid` danger border. Disabled is the shared 0.75 opacity
  (`--oct-disabled-opacity`), also on a button that stays in the keyboard's
  reach while it is held (`focusableWhenDisabled`, `aria-disabled`), which takes
  no hover or press fill either (2026-12-28: it was drawn as ready). A held-back button is one look whatever its
  rank: the primary (`default`, `solid`), `outline` and `secondary` drop their
  fill and edge for `--oct-fill-2` with the secondary ink, quiet, its label
  still 3:1 or more and the button still a shape on its ground, in light and
  dark. A white outlined Add with full ink read as ready beside a dialog's grey
  held-back Add, so the outline joined the primary's rule. A held answer on a
  card above the composer is the exception: it keeps the ink fill under the
  disabled opacity, because those cards' look is locked
  ([Cards above the composer](#cards-above-the-composer)). A dialog footer
  reads as two looks, the outlined way out and the one solid step: the only
  button it holds back is that step while it waits for the dialog's own input
  (a name, a choice). A step the dialog cannot reach is not shown, and the
  body says what comes first; held beside a ready step, Hand off's Write
  hand-off was a grey third look.
- **An outline button at rest** is its edge alone, on a page, a card, a dialog and a
  bar alike, and so is a `destructive` one (`--octant-outline-rest`, unset on an
  opaque window). Whatever it stands on shows through it, so it never reads as a hole
  or as a patch of another surface, and no page or card gives it a fill or an edge of
  its own. With Increased contrast the edge is the strong border. Under Glass it
  rests on the card step (ink 4%), except on a float and on the sidebar, where it
  stays clear; secondary and ghost fills are ink washes there, and default and solid
  keep their fills.
- **Keyboard and accessibility.** A native button; an icon-only button always
  has a label and a tooltip.
- **Do.** Use `bare` for a card-shaped button whose feature owns its face, `chip`
  for suggestions, `OctantIconButton` (28px, a 16px glyph) for a panel or
  header control and for a row action; a control inside a field keeps the 24px
  `icon-sm`. A dialog or sheet's dismiss or cancel is `outline`,
  never `ghost`, beside its solid primary. Reviewing outside content is the one
  exception: **Keep asking** is solid and **Clear mark** outline, so the way that
  keeps a check is the way out. An action is never bare text: a
  textual action is a `link` or `ghost` button with the focus edge and at least
  a 24px target. **Don't** repaint a button from a feature
  stylesheet, give a resting button a shadow or gradient, or draw a pill
  button.

### OctantBadge

- **Purpose.** A count, or a short tag that names a kind (a release channel,
  a branch's role, a label, "Recommended"). A state is an `OctantStatusChip`.
- **Anatomy.** A `span`; variants `default`, `secondary` (default),
  `destructive`, `outline`, `dashed`, `success`, and `accent` (the accent as a wash,
  for what is pointed out among equals). No variant carries amber.
- **Tokens.** 16px tall, 8px inline padding, 4px gap, 12/500, 12px glyph,
  round ends.
- **States.** `aria-invalid` danger border. Glass: `secondary` is an ink wash.
- **Accessibility.** No role; the words carry the meaning. **Do** use `dashed`
  for a one-off beside recurring siblings. **Don't** let colour stand alone,
  and don't say a state with a badge.

### OctantStatusChip

- **Purpose.** Every status chip: a state's word, with its glyph where one helps
  (a pull request's checks, a Home row, a pane's Working, an agent's state).
- **Anatomy.** `OctantStatusChip` in `ui/base/` takes a `StatusTone` from the
  shared status presentation, an optional glyph and the word.
- **Tokens.** 20px tall, `--oct-radius-sm`, 8px inline padding, 4px gap,
  `--oct-fg-soft` fill, no border; the word at the small size (13px), weight 500;
  a 16px glyph. Beside a glyph the word is the neutral ink (`--oct-fg-2`) in
  every tone but `held`, and the glyph takes the tone's colour. `held` (**Needs
  you** in a thread's header) takes the warning ink on 14% of the held mark, so
  what waits on the person is found at a glance (maintainer decision, 2026-12-27).
  With no glyph the word takes the tone for `positive` (`--oct-success-fg`) and
  `negative` (`--oct-danger-fg`). No chip carries the accent.
- **Accessibility.** The word carries the state; the glyph is decorative.
- **Don't** round a chip into a pill: the round badge is for a count or a tag.

### OctantCard

- **Purpose.** A discrete object a person acts on as a whole, or a group of
  form rows.
- **Anatomy.** `OctantCard`, `Header`, `Title`, `Description`, `Content`,
  `Footer`; variant `default` or `glass`.
- **Tokens.** The one in-page card recipe, the `octant-card` class in
  `components.css`, which callouts and the pull-request page's
  cards also wear: `--octant-card-surface`, one 1px hairline outline
  (`outline-offset: -1px`), no border, `--oct-radius-lg`, the [depth](#depth) the person chose, no
  coloured rail, tinted ring or blur. Title 15/600, snug; description 14px
  secondary. A float (menu, popover, dialog, a tooltip) is not a card and
  keeps its float edge and shadow.
- **On a page.** The fill is one step off the page, lighter in dark and darker in
  light ([Derived surfaces](#colour-roles-and-surfaces)), and the same on every page.
  The step is quiet by design, so the hairline is part of the card and not an extra.
- **States.** The default card stays opaque. Increased contrast strengthens the outline. `glass` variant: the
  glass floor and thick tint over a blur, only where a ground lies behind it on
  an opaque window. Forced colours: 1px `CanvasText`. Increased contrast: the
  strong border.
- **Accessibility.** Real `section`, `header`, `h2`, `p`, `footer`.
- **Do** use the full composition. **Don't** make a card of a plain list, an
  empty state or a header.

### OctantCheckbox

- **Purpose.** A checkbox as a styled native input.
- **Tokens.** 14px square, `--oct-radius-sm` less its size step (4px), 1px
  `--octant-divider-strong` edge; checked fills with the primary and draws a
  2.5-stroke tick in the primary foreground. Mixed keeps the fill and draws an
  8px by 2px dash in the tick's place.
- **States.** Checked, mixed (`indeterminate`), disabled 0.75, `aria-invalid`;
  checked and mixed focus take the on-accent edge.
- **Mixed.** Some but not all of what the box stands for is chosen: a file only
  part of which is staged, or a list's head box over a list partly chosen. Pass
  `checked={false}` with it, so pressing the box asks for the rest. A press
  never clears the dash by itself; the box shows what its owner says. A count
  beside a list and the marks in it agree: a row counted as in shows a tick or
  a dash.
- **Accessibility.** Native semantics; Space toggles; mixed is
  `aria-checked="mixed"`. **Do** put it inside its label. **Don't** use it for
  two to seven exclusive choices (`OctantToggleGroup`), or leave a box empty
  where some of its choices are made.

### OctantCollapsible

**Purpose.** A disclosure: a summary row that opens a body below it.
**Anatomy.** Props `summary` (any content: a label, a label and a count, a
heading, or several lines), `summaryClassName`, `summaryProps` (native summary
attributes such as `id` or `aria-label`), `chevron` (`start`, the default, or
`end` for a row whose label spans it, such as a section heading),
`chevronSize` (12 or 16), `children`, and every native `<details>` prop
(`open`, `onToggle`, `className`).
**Sizes and tokens.** A 16px chevron by default, 8px from the summary, inheriting
the row's ink unless the caller's summary rule colours it; the user-agent
triangle is hidden. The chevron points right when closed and down when open,
turning on its own disclosure only, so a closed disclosure inside an open one
still points closed.
**States.** Closed, open (the chevron turns 90 degrees, without motion).
**Keyboard and accessibility.** It stays a native `<details>`: Enter and Space on
the summary toggle it, the browser reports expanded state, and find-in-page opens
a closed body that holds a match.
**Do and do not.** Use it for every disclosure; do not ship a raw `<details>`.
The exceptions are transcript rows that draw their own chevron and mount their
body lazily (turn activity, thinking) and the Settings background catalog, whose
summary is a Change and Done control rather than a disclosure row. A body that
is costly to render mounts only while open.
**Gallery.** Composed patterns.

### OctantCombobox

- **Purpose.** A searchable choice from a bounded list.
- **Anatomy.** Combobox, InputGroup, Input, Trigger, Portal, Positioner, Popup,
  Empty, List, Item, ItemIndicator.
- **Tokens.** Input group 28px with the field paint and `--oct-radius-sm`;
  trigger 24px with a 16px glyph. Popup at most 320px tall, `--oct-radius-lg`, 4px padding,
  the float and `--octant-shadow-pop`, at `--oct-z-popup`, as wide as its
  anchor. Rows are the [menu row](#menus).
- **States.** Highlighted row `--octant-float-hover`; disabled 0.75; the group's
  border brightens on pointer focus. Glass: dense float.
- **Accessibility.** `combobox` and `listbox` roles; arrows, Enter, Escape.

### OctantConfirmDialog

- **Purpose.** An ordinary confirmation (usage reset, Git discard, remote
  administration, connection removal, key rotation). A dialog that asks for
  input or walks through a review is [OctantFormDialog](#octantformdialog).
- **Anatomy.** `title`, body, `details`, `confirmLabel`, `cancelLabel`,
  `alternateLabel`, `destructive`, `pending`, `confirmDisabled`,
  `restoreFocus`, `onCancel`, `onConfirm`; built on `OctantDialog`.
- **Words.** The title is a question that names the object ("Remove
  Storefront?", "Revoke access to Office?"), and the type refuses one with no
  question mark (`ConfirmQuestion`). The body says what is lost and what stays.
  The button that opens it ends in an ellipsis ("Revoke…"), since it asks
  before it acts; one that acts at once, and the answer itself, have none.
  The answer repeats the verb and its noun ("Remove worktree", "Rotate key"),
  never Confirm, OK or Yes; `ui:check` refuses the label Confirm everywhere but
  GitHub's sign-out, which keeps a second word of its own
  ([Settings](docs/design/settings.md)). The way out is Cancel, or **Keep
  changes** beside **Discard changes**. The same act asks in the same words
  wherever it can be started: turning remote access off and rotating a
  device's key share one component between Settings and the thread's overview
  (`host/deviceConfirms.tsx`).
- **Tokens.** Title in the dialog title role (18/600 at the 14px default,
  `--oct-text-lg`), as every dialog's; body 14px secondary at 1.5; answers in
  one row at the trailing edge, 8px apart, 16px under the body: Cancel
  (outline) then the confirm answer (`default`, or `danger` when the dialog is
  `destructive`), both 32px. The entry once said 17/600, the size token's step,
  while the code drew 18. The button that opens the question stays the quiet
  outline with its label in the danger ink; the answer that carries it out is
  filled, because it is the last press before something is gone and two outline
  buttons side by side left a person reading labels to tell them apart.
- **States.** `pending` disables both and ignores Escape and the scrim.
- **Accessibility.** Labelled by its title, described by its body; focus starts
  on Cancel and returns to the opener.

### OctantContextMenu

- **Purpose.** An action menu from the context-menu gesture.
- **Anatomy.** `items`, `onValueChange`, the trigger as children,
  `triggerClassName`; compound Root, Trigger, Content, Group, Label, Item,
  CheckboxItem, Separator, Sub, SubTrigger, SubContent.
- **Tokens.** At least 12rem wide, `--oct-radius-lg`, 4px padding, the float
  and `--octant-shadow-pop`, at `--oct-z-popup`; check and submenu chevron 16px.
- **Accessibility.** `aria-haspopup="menu"` and `aria-expanded` on the trigger;
  an item's description is `aria-describedby`. It is Octant's own menu in the
  desktop app too (see [Native menus](#native-menus)). Right click is never the
  only route to an action.

### OctantDialog

- **Purpose.** A modal dialog.
- **Anatomy.** `open`, `onClose`, `label`, `labelledBy`, `describedBy`,
  `className`, `initialFocus`, `restoreFocus`, `popupId`; classes
  `octant-dialog__backdrop`, `__viewport`, `__popup`, `__title`.
- **Widths.** Three: `--oct-dialog-sm` (440px, the default) for a question, a
  short form or a menu's worth of rows; `--oct-dialog-md` (560px) for a form
  with a sentence-wide field, a list to search or a review; `--oct-dialog-lg`
  (820px) for two columns side by side, since two readable columns do not fit
  in 560. A dialog sets `--octant-dialog-width` to one of the three, and
  `ui:check` names one that writes a width of its own. What is not a dialog of
  words keeps its own size and is recorded there: a picture, a deck or a board
  at full size.
- **Tokens.** At most 640px tall (`--octant-dialog-height`), each side capped at
  the viewport less 48px; 20px content
  inset (`--oct-dialog-inset`); `--oct-radius-xl`; the float with no border, the strong hairline and
  `--octant-shadow-dialog`; the scrim (`--octant-scrim` at 62% dark, 18% light);
  viewport padding 24px; at `--oct-z-floating`.
- **Backdrop.** Every dialog dims the page with its scrim, also when it opens
  over a sheet (which is a dialog itself; the library draws no backdrop for a
  nested dialog unless asked, so a dialog there once dimmed nothing). A dialog opened from another dialog adds no second scrim.
  In a light theme it dims by 18%, not a third (2026-12-28): the page behind stays
  readable and in place, and the shadow brings the dialog forward. The command
  palette and the narrow window's drawer share it. Zen's dimmer is the person's own
  setting and keeps its strength.
- **States.** Leaving: backdrop and popup are `inert`. Glass: dense float.
- **Accessibility.** Modal; Escape and an outside press call `onClose`, and a dialog
  that asks for written text keeps it for the next time (`useKeptDraft`), as only
  Cancel throws it away; a
  visually hidden title from `label` when there is no visible heading; focus
  returns as the exit starts (`useLeavingFocus`).
- **Parts.** `OctantDialogHeader` (`title`, `titleId`, `description`,
  `descriptionId`, `onClose` only for a dialog without answers) and
  `OctantDialogFooter` (`reason`, `reasonId`, `leading`, the answers as
  children), in `OctantDialogParts.tsx`; see [Dialogs and sheets](#dialogs-and-sheets).
  A dialog that lays its parts out with a gap of its own sets
  `--octant-dialog-part-margin: 0px`, so the room is not counted twice.
- **Don't** override the shared viewport clamp, title size or answer height.

### OctantDialogPresence

- **Purpose.** Keeps a dialog a feature renders only while open mounted through
  its exit, so it leaves like every overlay.
- **Behaviour.** Holds the last rendered content until the exit ends and tells
  the dialog it has closed. A dialog whose owner goes with it, or one of two
  sharing a presence, leaves at once; in a hidden window it is removed at once.
- **Accessibility.** A leaving dialog is `inert`; focus returns as the exit
  starts and stays put if the person moved it meanwhile. Draws nothing.

### OctantFormDialog

- **Purpose.** A dialog that asks for input or walks through a review ("New
  account profile", "Prepare this computer for shutdown").
- **Anatomy.** `title` (a name or a phrase, never a question), a sentence as
  children, `details` for the fields, `confirmLabel`, `cancelLabel` ("Close"
  once the work is done or under way), `pending`, `confirmDisabled`,
  `confirmReason` (why the answer is held, in one line at the footer's leading
  edge), `destructive` (the answer cannot be taken back, so it is the one filled
  red, as a [question's](#octantconfirmdialog) is), `restoreFocus`, `onCancel`,
  `onConfirm`; the shared header and footer.
- **Tokens.** 560px wide. The fields scroll between the title and the answers,
  12px apart, and both stay in view. While they scroll, a hairline stands over
  the answers and the rows still below fade into it; a form that fits has
  neither. A review of what is about to be saved keeps its sample in a
  [well](#depth) among the fields.
- **Accessibility.** Focus starts in the first field, not on Cancel as a
  question's does. A held answer is described by its reason.

### OctantEmpty

- **Purpose.** Every empty, connection, error, loading and whole-window state.
- **Anatomy.** One component, three layouts. **card** (the default) takes
  `title`, `message`, `eyebrow`, `icon`, `action` (any node) and `role` (`alert`
  or `status`). Giving it a `state` (`disconnected`, `loading`, `neutral`,
  `warning`) draws that state's glyph instead of an icon and takes `action` as
  `{ label, onClick, glyph? }`, one outline button with a retry glyph by
  default (outline, as every Retry beside a failure: a grey fill read as a
  second, louder kind of retry); a loading state spins its glyph, is a `status` region and is its
  title alone; the few lines kept under a spinner are named in Plain words
  under [Principles](#principles). **page** (`layout="page"` with a `state`) is a
  state that is the whole window. **line** (`layout="line"`) is the quiet single line a page shows
  when it has nothing on it: `title`, `detail`, `icon`, `action` and `tone`
  (`page` or `lane`). Parts Root, Header, Content, Description, Eyebrow, Media,
  Title stay exported for composed states.
- **Tokens.** The card is at most 480px wide, 16px padding, 8px gaps,
  `--oct-radius-md`, the card fill and one hairline; the mark a 24px neutral
  tile; eyebrow 12px muted; title 15/600; message 13px muted. The page layout
  is in [Empty, loading and whole-window states](#empty-loading-and-whole-window-states);
  the line layout in [Page shell](#page-shell), where `tone="lane"` sets the line
  in the meta ink for one empty column beside full ones.
- **States.** One tone: the mark is neutral whatever went wrong. A loading state
  in the page layout falls back to the card, since a spinner is not a dotted
  mark. Glass: ink 4%.
- **Accessibility.** The card title is a level-2 heading and the page title a
  level-1 heading; the caller sets `role` for a live state, except that loading
  and the line are always `status`. **Don't** recreate it with spans or a second
  component; a page's empty state follows [Page shell](#page-shell).

### OctantField

- **Purpose.** Form layout that keeps labels, descriptions and errors with
  their controls.
- **Anatomy.** `OctantFieldGroup`, `OctantField`, `OctantFieldLabel`,
  `OctantFieldDescription`, `OctantFieldError`.
- **Tokens.** Groups stack 12px apart, a field's parts 4px; label 14/500;
  description 14px secondary; error 14px danger ink.
- **Accessibility.** The error is `role="alert"` and stays by its field. A
  warning the person must review stays inline, never only in a toast.

### OctantInput

- **Purpose.** A single-line field.
- **Tokens.** 28px, 8px inline padding, `--oct-radius-sm`, the field paint
  (`ui/shadcn/field-paint.ts`, the `oct-field` class): ink 4% with the
  hairline at rest; 14px (15px under `md`); placeholder in the muted ink
  (`--octant-text-muted`), at least 4.5:1 on the wash on a page and in a float,
  and well under the typed text. The same hint ink (`fieldHint`) is every
  placeholder's: framed or `unstyled`, a search field, a text area, a
  combobox, an empty chooser's "Choose a folder", the command palette's field,
  the Browser's address and the sidebar search, which kept the faint and the meta ink and read
  apart from every other field. _Why:_
  the faint ink measured 1.9:1 (dark) and 2.4:1 (light) on the wash, so an
  example was hard to read at rest; a search field in the secondary ink and an
  empty chooser in the reading ink read as values already typed. The fields
  of a card above the composer sit on the card's darker well, and the
  card restates the meta ink as the reading ink in dark: their hint is the
  page's muted ink a step toward the secondary, resolved on the root, so it
  stays 4.5–5.3:1 on the well (`ask-cards.css`). _Why:_ in dark it took the
  card's reading ink and read as a value already typed.
- **States.** Hover steps the fill and the hairline up once; focus keeps the
  resting wash and the placeholder's ink and takes the input edge (keyboard)
  or ink 30% (pointer), with no 2px focus edge round it. A focused field once took the
  control fill, and a dialog's first field read as a heavier grey block than
  the fields under it. Invalid keeps the danger border; disabled 0.75. Glass:
  the fill is translucent ink, so nothing changes.
- **Do** pass `unstyled` when the feature draws the frame (a toolbar search, a
  stepper's middle). **Don't** repaint a field from a feature stylesheet.

### OctantKbd

- **Purpose.** Every keyboard chord the interface shows.
- **Anatomy.** A `kbd` in one of two forms. **cap** (the default) is the boxed
  key: in a sentence, a tooltip, a field, Review's actions and the shortcut
  badge of the command palette and the New thread Project list, whose rows and
  footer then draw one chord one way. **bare** is the quiet chord at the end of a row (a
  sidebar row, the model picker), where a box on every row would read as a
  column of buttons. `tone="strong"` draws a cap in full ink where the chord is
  what the page is read for (Settings › Keybindings); everywhere else it is a hint
  and keeps the meta ink. `decorative` hides it from a screen reader where the
  control's own name or description already says the chord.
- **Tokens.** 12px in the meta ink, regular weight, in the face of the text it
  stands in, as a native menu sets its shortcuts. The cap adds 0 by 4px
  padding, one `--oct-border` line and `--oct-radius-sm`.
- **Don't** set its ink, face, size or box from a feature stylesheet, which may
  only place it. The hand-drawn hints used three typefaces in seven paints
  (counted 2026-11-25).

### OctantMenu

- **Purpose.** A dropdown of radio choices (default) or actions.
- **Anatomy.** `items`, `actions`, `value`, `onValueChange`, `trigger`,
  `triggerLabel`, `triggerClassName`, `triggerDisabled`, `triggerTitle`,
  `selectionMode`, `align` (`start`, `end`), `alignOffset`; compound Root, Trigger, Portal, Positioner, Popup, Group,
  GroupLabel, Item, CheckboxItem, RadioGroup, RadioItem, ChoiceList,
  ChoiceItem, SwitchItem, Separator, Sub, SubPopup, SubTrigger. A
  `OctantMenuChoiceItem` (`label`, `description`, `value`, `disabled`) is one
  row of an `OctantMenuChoiceList`, a list of choices read at a glance; an
  `OctantMenuSwitchItem` (`label`, `description`, `checked`,
  `onCheckedChange`, `disabled`) is a setting that is on or off.
- **Tokens.** At least 12rem wide, `--oct-radius-lg`, 4px padding, the float and
  `--octant-shadow-pop`, 4px below its trigger, at `--oct-z-popup`; at most
  `--oct-menu-max-w` (360px) wide and no taller than the room the window leaves
  it, scrolling its rows past that; a menu from a row as wide as its pane opens
  at the row's end, `alignOffset` in by the row's inset (aligned to the pane's
  own edge it left no room inside the window's margin and turned back to the
  start); group label 24px in the navigation group
  role; separator one hairline with 4px around; check 14px at the row's end.
  A choice row is one line, 32px: the name, then its description in the menu
  detail on the same line, then the check on the chosen one, on three columns
  the whole list shares (the widest name, the descriptions, the check), so every
  description starts on one edge; a description too long for the menu wraps
  under itself. A switch row is the label with one line under it in the menu
  detail (48px), or the label alone in a 32px row like every other, and the
  switch at the row's end, drawn as `OctantSwitch` and drawn off as well as on,
  standing in the row's padding rather than adding to it; its line wraps at the width the other rows set and
  never widens the menu. An item or action marked `destructive` draws its
  label and icon in the danger ink (see Menus).
- **States.** Highlighted row `--octant-float-hover`, from the keys as from the
  pointer, with no focus edge; a chosen radio carries a
  check, never a fill; disabled 0.75. Glass: dense float.
- **Accessibility.** Opens on the current choice. A pick closes the menu and
  returns focus to the trigger. If an action opens a dialog, the dialog keeps
  focus as the menu closes. A choice item's name is its label alone and its description
  is its description. A switch item is a `menuitemcheckbox`: Space, Enter or a
  click turns it over and the menu stays open. It is Octant's own list in the
  desktop app too.
- **Don't** size a menu's rows from a feature stylesheet.

### OctantMenuIconSlot

- **Purpose.** The empty 16px icon column for a hand-built row without an icon,
  so a menu keeps one text edge. An `aria-hidden` span, `--oct-icon-md` square.

### OctantNumberStepper

- **Purpose.** A number with minus and plus. With `field` it is a plain
  right-aligned number field instead (the shared field, 28px, 88px wide, the
  unit as text after it, no buttons, the arrow keys step it, blur commits and clamps): every numeric
  Settings row uses it. In Settings its unit stands inside it, in a slot at
  its trailing end that every number field keeps, unit or not, as wide as the
  longest unit with 4px on each side and growing with the text size, as the
  number's room does (a fixed 32px left "lines" touching the field's edge, and
  a fixed 88px cut "10000" at the largest size), so the field ends on the content edge with the selects and
  switches, every number on a page ends on one x and the units read down one
  column: with the slot after the field, the fields ended at 1160 beside
  controls ending at 1200. Units are short and spelled one
  way (s, min, hr, d, px, %). The row's title does not repeat the unit; the
  field's spoken name carries it. A number typed past the range is kept to it
  when it is committed, and the range ("Up to 99", "At least 8 px") is said
  under the field, as an error line, while the typed number is outside it and
  after the commit until the next edit: 999999 silently became 99.
- **Anatomy.** `label`, `value`, `min`, `max`, `step`, `suffix`, `onChange`.
- **Tokens.** 28px with the field paint, `--oct-radius-sm`, one border; ghost
  end buttons with 16px glyphs; the middle input `unstyled`, 14px, centred, the
  suffix 12px muted in the same column.
- **States.** Takes the control hover fill while focus is inside; a button is
  disabled at its bound; blur commits and clamps.
- **Accessibility.** "Decrease {label}", "Increase {label}"; a native number
  field.

### OctantPopover

- **Purpose.** A controlled popover from a button.
- **Anatomy.** `open`, `onOpenChange`, `trigger`, `triggerLabel`,
  `triggerVariant` (`ghost`, `ghost-icon`, `outline`), `triggerTooltip`,
  `triggerAriaPressed`, `triggerDescribedBy`, `triggerDataAttributes`,
  `triggerDisabled`, `triggerClassName`, `title`, `titledBy`, `description`,
  `side`, `align`, `sideOffset` (4), `collisionAvoidance`, `initialFocus`
  (`first-control`, the default, or `popup`).
- **Tokens.** `--oct-radius-lg`, 8px padding, 14px type, the float and
  `--octant-shadow-pop`, at `--oct-z-popup`.
- **Accessibility.** Focus starts on the first control, or on the popup itself
  for a panel whose first control is a choice not yet made (Board filters), so
  opening it draws no ring on a chip; Tab then enters the panel from its start.
  `aria-expanded` (and `aria-pressed`) on the trigger;
  labelled by `titledBy` or a hidden `title`; Escape closes and returns focus.
  Searchable pickers and popovers with controls stay renderer surfaces in the
  desktop app.

### OctantPreviewCard

- **Purpose.** A delayed, non-modal card the pointer can enter.
- **Tokens.** At most 320px, 12px padding, `--oct-radius-lg`, the float and
  `--octant-shadow-pop`, 8px from its trigger, at `--oct-z-popup`; opens after
  350ms, closes 150ms after the pointer leaves.
- **States.** One card is open in a window at a time: focus can rest on one
  trigger and the pointer on another, so the card asked for last closes the
  other. A second card still waits its own delay, so a pointer crossing a
  neighbouring row on its way to a card reaches that card. Glass: dense float
  (it opens on every row crossing, so it never cuts or re-composites the page).
- **Accessibility.** `role="group"` named by `label`; no focus edge on the card.
  Keyboard focus opens it after the same delay as the pointer. A trigger with a
  menu passes `menuOpen`: the card stays closed while the menu is open, and the
  focus the closing menu hands back does not open it.

### OctantSelectField

- **Purpose.** A select for forms and filters.
- **Anatomy.** `options` (id, label, choiceDetail, disabled, disabledReason, group), `value` or
  `defaultValue`, `onValueChange`, `placeholder`, `name`, `id`, `aria-label`, `aria-describedby`,
  `aria-invalid`, `triggerRef`, `className`, `triggerClassName`; parts Root,
  Group, GroupLabel, Item, Popup, Portal, Positioner, Trigger, Value. The empty
  value is `octant-select:empty`.
- **Tokens.** Trigger 28px with the field paint, 8px gap, 14px, a 12px chevron
  never dimmed while enabled. Popup at most 18rem tall, at least the trigger's
  width, `--oct-radius-lg`, 4px padding, the float and `--octant-shadow-pop`,
  4px from the trigger; rows leave room for a 14px check.
- **Accessibility.** Base UI select; opens beside the trigger; `name` writes a
  hidden input. `OctantSelectField` is this Base UI select in the desktop app,
  a browser and on the phone alike; no platform draws it as a menu. A disabled
  option says why on a second line in the option (`oct-menu-detail`), never in
  a native title alone. Where the names alone do not say what each choice does,
  as Default access's levels do not, every option carries a `choiceDetail` on that
  second line and the list is as wide as the composer's Access list, 332px, and
  at most 24rem tall.
  **Do** use `OctantToggleGroup` for 2 to 7 visible choices.

### OctantSeparator

- **Purpose.** A hairline between groups; `OctantSeparatorWithLabel` sets 12px
  muted text between two rules, 8px apart.
- **Tokens.** 1px `--oct-hairline`.
- **Accessibility.** `role="separator"`.

### OctantSheet

- **Purpose.** A page-sized floating surface with the app live behind it
  (Settings).
- **Tokens.** The window less its viewport padding, at most 1280 by 1000px, no padding, the float, no border,
  `--oct-radius-xl`, `--octant-shadow-pop`; a light scrim (`--octant-scrim` at 34%, 20% in a light theme); viewport
  padding 48px above, 32px at the sides and below; at `--oct-z-floating`.
- **States.** Rises 8px in and out; `inert` while leaving. Glass: dense float.
  Its loading outline is styled from an eager stylesheet so it is never blank.
- **Accessibility.** Modal; hidden title from `label`; Escape, close and a press
  behind it close it.

### OctantSlider

- **Purpose.** A range input (`octant-slider`, native).
- **Tokens.** A 4px round track in `--octant-divider-strong` (3:1 on a card in
  both modes); a 14px round thumb in the primary with a 2px page-colour ring.
- **States.** Disabled 0.75; grab cursor while dragging. Native range keys.
  Behind another window the thumb's ring takes the track's ink, because its
  stepped-down fill is close to a dark card and the disc otherwise shows only
  where it crosses the track.

### OctantSpinner

- **Purpose.** Every "this is running" mark: a loading state, a running turn,
  tool row, task or thread, a busy button.
- **Anatomy.** The open ring (`LoaderCircle`) at `size` 16 (the default) or 20,
  in the ink of the control it stands in. It is decoration
  beside a word that says what is running; `label` names the wait where
  nothing beside it does.
- **Tokens.** One turn per `--oct-motion-spin`, from the one keyframe
  `oct-spin` and the one rule `.octant-spinner`.
- **States.** Under reduced motion, from the system or from the setting, it
  turns once per `--oct-motion-crawl`: a frozen spinner reads as a hung
  app. Until 2026-11-25 one spinner did that and the rest stopped.
- **Don't** animate a glyph from a feature stylesheet or switch a spin on from
  a parent's state attribute; render the spinner for that state. The one
  thing that turns by another keyframe is a model endpoint's status ring.

### StatusMark

- **Purpose.** One entry of the [state table](#colour-roles-and-surfaces) as a
  mark: a list's group heading, a row, a turn's header, a helper thread's header.
- **Anatomy.** The state's 16px glyph in its tone's ink (`ui/StatusMark.tsx`),
  beside the state's word. Working turns; `still` holds it for a heading over a
  group where nothing runs.
- **With its word** (`StateWord`). Wherever a list, a table, a page row or
  Settings says a state, it is this pair: the mark, 8px, the word. The word takes
  the mark's colour for `held` and `negative` only (Needs you, Limited, Failed);
  every other word keeps its line's ink, so a list of running and finished work
  stays quiet. A row under a heading that names the state draws neither
  (maintainer decision, 2026-12-27: one state had looked four ways).
- **Accessibility.** Hidden from a screen reader, which reads the word.
- **Don't** pick a glyph or an ink for a state in a feature: take the entry.

### OctantStatusDot

- **Purpose.** The dot that says what state something is in: a
  host's connection, a listening server, an active filter. A thread's or a run's
  state is a [status mark](#statusmark).
- **Anatomy.** A filled circle, 8px beside a row's text or 6px (`small`) in a
  chip or a dense list. `tone` is `neutral` (resting or unknown, the
  default), `active` (running or connected with nothing to report),
  `progress` (work under way, the in-progress tone, as beside a running
  prototype's neutral Running word), or a status role: `success`, `warning`,
  `danger`, `accent`. `live` breathes while the thing it marks is going on.
- **Tokens.** Neutral is the ink at 22% and active at 45%, so the dot lands at
  the same weight on any fill and on glass; progress takes `--oct-in-progress`,
  and a status takes `--oct-success`, `--octant-warning-text`, `--oct-danger`
  or `--oct-accent`. The pulse is
  `--oct-motion-pulse`, and holds still under reduced motion.
- **Accessibility.** Always hidden from a screen reader: colour never carries a
  state alone, so the word beside the dot is what is read.
- **Don't** use it for a ring, a meter, an unread mark, a swatch, a pager or a
  chart mark, or for one of the categorical palette hues; those are meanings
  of their own and keep their own marks.

### OctantSwitch

- **Purpose.** An on/off setting that saves at once.
- **Anatomy.** `checked`, `onCheckedChange`, `label`, `describedBy`,
  `disabled`, `disabledReason`.
- **Tokens.** A 38 by 22px round track with a 1px strong-divider edge.
  The 16px round thumb is solid, with no inner outline or shadow. Off, in dark
  28% of that edge is mixed into the control fill under a thumb in
  `--octant-text-strong`; in light 60% of it, under a white thumb, because a
  near-black thumb made off the heaviest mark on a page.
  It travels over `--oct-motion-base`. On, the track and edge take `--oct-accent` (indigo
  by default under Colour style, or the person's chosen accent swatch; neutral
  primary ink under Mono and Increased contrast) with the thumb in
  `--oct-accent-on`.
- **States.** Keyboard focus mixes the same edge into the control hover fill
  when off and uses `--oct-focus-edge-on-accent` when on, which a Settings
  switch resolves from its thumb's ink (`--oct-accent-on` at 62%), so the edge
  stands off the track whatever fills it: from the primary's foreground it was
  white on the light grey an on switch takes behind another window in dark. Unfocused desktop
  windows step `--oct-accent` and `--oct-accent-on` back to neutral automatically,
  and there an off switch's thumb takes `--octant-text-muted` in dark, so on
  stays the stronger state in both themes.
  Disabled switches dim once and keep their saved position. When checked,
  they use the theme's secondary text colour for the track and edge and
  the workspace colour for the thumb. A switch for something the computer
  is known to be unable to run is off as well as disabled, whatever choice
  is saved, and its row says why. One whose choice still decides something
  there, as Computer use decides disposable desktops, stays live and shows
  the saved choice, and its row says what it decides. A window that cannot
  tell, such as a browser that cannot ask the desktop app, shows the saved
  choice and can change it (2026-12-28). Keep the reason in the accessible
  description. Show the prerequisite in the row for settings that depend
  on another selection. Where a switch has no room for a hint, its tooltip
  prefers the left and wraps to keep the next control visible.
  On glass, the off track uses 15%
  strong ink and the thumb stays solid.
  Forced colours draw the thumb in `CanvasText`, and on, the track in
  `Highlight` with a `HighlightText` thumb: the forced fills otherwise left
  the same empty outline on and off.
- **Accessibility.** `role="switch"`; Space toggles. A switch that sends
  something off this computer carries that fact as its section's description,
  above it.

### OctantTabs

- **Purpose.** True page tabs.
- **Tokens.** List 28px, 4px between tabs; a tab 24px, 8px inline padding,
  `--oct-radius-sm`, 14/500; the panel 8px under the list.
- **States.** Hover a light fill and the primary ink; `data-active` the control
  fill; disabled 0.75.
- **Accessibility.** `tablist`, `tab`, `tabpanel`; arrows move.

### OctantTextarea

- **Purpose.** A multi-line field. At least 52px, 8px padding, the field paint
  and type of `OctantInput`; it grows with its content. New plan's Steps stop
  at five lines and scroll inside: grown without end, each line moved the
  centred dialog's top.
- **Composer.** Given `composer-input` it drops the field recipe; `.composer-input`
  owns its 12px padding, its one-line 44px minimum, its 180px maximum and its
  placeholder in the meta ink.

### OctantToast

- **Purpose.** A transient acknowledgement or a failure to notice.
- **Anatomy.** `title`, `detail`, `tone` (neutral, success, warning, danger),
  `action`, `onDismiss`. One action is a 24px secondary button at the end of
  the title's line, before Dismiss, its label ending in an ellipsis past
  12rem, with the words running the notice's full width under it; a few
  stand in a row under the words. Inline after the words,
  Undo read as a dotted abbreviation and moved with the length of a thread's
  name. A confirmation of something the person just did (Pinned, Settled,
  Leaves no trace) is `success`, with the check; `neutral` and its round mark
  are for information the person did not cause. Where a change is undone
  somewhere else, the notice's button goes there ("Undo in Settings") rather
  than naming the place in its sentence. A failure is `danger`, its title names
  the act ("Couldn't pin the thread"), never a shared heading, and the remedy its
  sentence names is its button (**Reload** when a part of the window did not
  load).
- **Tokens.** 12px padding, 8px gap, `--oct-radius-lg`, the opaque float and
  `--octant-shadow-pop`; a 16px semantic mark; title 14/500 on a 24px line; detail 13px muted;
  Dismiss a 24px icon button with a 16px glyph. A notice is as wide as its
  words need, up to the stack's 420px, and centred in it: a two-word notice
  filled a 420px card that stood mostly empty. The stack (`.toast-stack`) is
  fixed under the window row, centred on the window (not on a pane), at most
  420px wide, at `--oct-z-toast`. Its padding is one 48px inset on every side,
  the shadow's reach, given back above by its margin so the first notice stays
  12px under the window row. In the narrow layout without a rail, the
  horizontal inset can shrink to 12px to leave room for actions and their
  focus rings. All notices share this stack so they stay visible together.
- **States.** Long text wraps. Glass: the opaque float. A notice that only reports
  something done (`leavesAfterMs`) leaves by itself, ten seconds after the
  pointer and the keyboard are off it; one the person must read or act on
  stays until dismissed. An **Undo** notice leaves after five seconds instead,
  held the same way while the pointer or the keyboard is on it; its action acts
  in place (`action.inPlace`), so it draws no leave-arrow, and a newer Undo
  replaces it. A failure said about a page (`leavesWithPage`) goes when the
  person leaves that page.
- **Accessibility.** `role="alert"` for danger, `status` otherwise; Dismiss is
  "Dismiss notification"; the stack takes no press outside its notices.

### OctantToggleGroup

- **Purpose.** The enclosed track for two to seven exclusive values.
- **Tokens.** A 28px track (2px padding, `--oct-radius-sm`, the muted fill)
  holding 24px items (8px padding, a 6px corner, 13px secondary ink). Markup
  that still names the `.segmented` and `.segment` recipe (Agents, Automations,
  the Project and Rewind dialogs) draws these same measurements, so no page
  has a taller or bordered track of its own.
- **States.** Hover the primary ink; `data-pressed` the raised soft fill and the
  primary ink; disabled 0.75. Glass: the track is ink 7%, the pressed item ink
  12%.
- **Accessibility.** Each item is a toggle with `aria-pressed`.

### OctantTooltip

- **Purpose.** A short label, or a card of content on hover.
- **Anatomy.** The trigger as children, `label`, `side`, `align`, `surface`
  (`inverted`, the short label, or `card`).
- **Tokens.** The theme's float with the float hairline, primary ink and
  `--octant-shadow-overlay` in both; no tooltip is a dark block in light. A
  short label is at most 280px, 8 by 12px padding, `--oct-radius-sm`, 14px; one
  that wraps to several lines is drawn as a tooltip card with `--oct-radius-lg`
  (the popup marks itself `data-wrapped`), since a tall block with a control's
  corner reads as a stray button. Card: at most 320px, 12px padding,
  `--oct-radius-lg`. 8px from the trigger, after 500ms, at `--oct-z-popup`.
  Over a dialog or another float it takes the lighter fill and the strong
  hairline ([Menus](#menus)).
- **States.** Opens on hover after 500ms (a pointer passing over a row of icon
  buttons names none of them) and on keyboard focus-visible (a key
  that moves focus: Tab, an arrow, Home, End), never on focus a click caused or
  a sheet or menu handed back to its trigger. Closes on pointer leave, on a
  press of its trigger (without fading over what opened) and on Escape.
- **Rail.** A rail button's tooltip is a compact one-word chip (13px, 4px by 8px padding) that opens to the right of the rail, centred on the button; it lies over the sidebar and covers as little of it as it must.
- **A rail beside a list.** In a picker, a rail button's tooltip opens on the rail's
  outer side (`outsideOf`), so the names beside it stay readable. With less than 294px
  between the rail and the window's edge it stands above the picker, in line with the
  rail, or below it where there is no room above, and never flips across the list.
  There it may be as wide as the picker, so large text wraps into fewer lines. Where
  neither side has room for it, it moves in over the picker rather than out of the
  window, and lets the pointer through to what it covers (2026-12-28).
- **Icon buttons.** `OctantIconButton` keeps the native `title` for its label
  rather than this tooltip: the system draws a native title above a native
  Browser page, where this tooltip would open underneath it. Tooltips are not
  counted as overlays that move a Browser page out of the window, because any
  hover would make the page flash.
- **Accessibility.** `role="tooltip"`; opens on keyboard focus-visible. Never the only
  place an essential word appears.

### OctantAlert

- **Purpose.** An inline notice: mark, tone, live region, message, optional
  title and actions.
- **Anatomy.** `children`, `title`, `action`, `onRetry`, `retryDisabled`, `tone`
  (neutral, accent, success, warning, danger), `role`, `label`, `id`. `role` is
  `note` for a remark on what stands beside it, which nothing announces.
- **Tone.** What the notice means picks it:

  | Tone      | When                                                              | Example                                                   |
  | --------- | ----------------------------------------------------------------- | --------------------------------------------------------- |
  | `danger`  | Something the person did or was using failed                      | "Couldn't change “Agent memory writes”."                  |
  | `warning` | Something needs their attention first, or only part of it is here | "Partial comparison. Some paths or changes were omitted." |
  | `success` | What they asked for is done                                       | "Export is ready."                                        |
  | `neutral` | A fact                                                            | "Workflows is off."                                       |

- **Failure words.** "Couldn't <verb> <object>", naming the thing as the page
  names it, and the reason after it when there is one the person can use. Where
  asking again is the remedy, `onRetry` draws the standard **Retry** (small,
  secondary, before any other action) and the words leave "try again" to it.
  Where a live control stands beside the notice (the switch that did not
  change), that control is the retry and the notice draws none.
- **Tokens.** The callout wears the one in-page card (`octant-card`, see
  [OctantCard](#octantcard)): the card surface, `--oct-radius-lg`, one 1px
  hairline outline, the chosen depth and no blur; 8px by 12px padding, 8px by 12px
  gaps, primary ink, title 500. The words take the room beside the icon (a 16ch
  basis) and wrap there, so a long sentence in a narrow column never drops
  under its icon. The tone is one property, `--callout-tone`: the
  16px icon in the tone's ink and nothing else, with no dot behind it, so no
  tone tints the fill or the edge. The action is a small secondary button at the
  trailing edge. What a composer has to say is not an alert but
  [the composer's pill](#the-composers-pill).
- **Row layout.** `layout="row"` is a notice inside a dock tool or pane: one
  quiet line at the panel's 12px inset with no fill, no outline and no card. The
  tone's 16px icon is the only colour, the sentence is the secondary ink, and an
  action (a ghost or secondary small button) follows the words and wraps under
  them when there is no room. A notice in a panel is always this layout; the
  card is for a page. Words are for the person: a
  host message written for an agent (a call to make, a profile to pass) is
  mapped to one short sentence and an action ("This Private page expired." with
  Open again; a page that did not load names its address and the likely reason,
  "Nothing answered at 127.0.0.1:9. Check the address, or that its server is
  running.", with Try again, where the host's "The browser action failed."
  named nothing), never shown as the host wrote it. Only a load is said that
  way: a screenshot or a stop that fails on a page that did load keeps the
  host's reason, since Try again loads the page anew and would lose it.
- **A pane's state.** A tool pane (in the dock or the bottom panel) that has
  nothing to show, is unavailable or failed as a whole shows one state in its
  middle and nothing else: a 16px mark in the muted ink (never a warning
  colour), one line in the primary ink at the detail size and medium weight,
  one muted line with the reason, and the way out as one secondary button named
  for what it does ("Try again"). A state never shares the pane with a second
  message, a split column or an empty header row: Files whose checkout cannot
  be read is that one state with no tree, no viewer column and no tab row, and
  Review whose checkout cannot be read is one state with no findings notice
  under it. The reason is in the person's words and the same wherever one
  cause shows: a thread whose folder the host can no longer open (moved,
  renamed, deleted, or no longer granted to the window) says so in Files,
  Review and the Terminal alike, where the host's own sentence spoke of its
  "authority" in two wordings. The dock's own state is the same pattern in the
  dock's middle: a tool the pane cannot show. A bar never carries a status the state contradicts: Pull
  requests for a Project that is not on GitHub has no "Refresh to load" in its
  bar. A notice is for a pane that still has its content (part of a
  listing failed, a diff is truncated) and keeps the row layout above. A
  loading line is not a state: one quiet line at the pane's top inset, where
  the content it stands in for begins.
- **States.** On glass the fill is the dense 96% float; increased contrast and
  reduced transparency make it opaque.
- **Accessibility.** Warning and danger are `alert`; the others `status`.

### OctantApprovalCard

- **Purpose.** The one card every ask is drawn on: a permission, a question,
  an input, a sign-in or a proposal, standing in the
  [stack above the composer](#cards-above-the-composer).
- **Anatomy.** Each card uses the [locked decision surface](#cards-above-the-composer).
  `kind` chooses the glyph that leads the question (`summary`), on the line of the
  request navigation, and its reason (`detail`) stands under it. The command well, fields or options
  (`context` and `children`) scroll between the question and the answers.
  The foot holds `where` and `actions`, followed by any `error`. A card with
  its own form or section uses `AskCardHead`, `AskCardQuestion` and
  `AskCardError`. Each registers its root with `AskStack` through `useAskPlace`.
- **Answers.** `AskAnswer` draws `way-out` as a ghost, `quiet` with the quiet fill
  and `proceed` in the accent. A provider or harness tool approval
  reads Deny, any further choices, then Allow once if offered. Remember for
  this Project and Allow for this session always keep the quiet fill. A level
  change reads Keep working or Keep planning, then Switch to Plan or Approve
  plan. Where the ask takes a reason, one button denies (maintainer decision,
  2026-12-30): it reads **Deny…**, opens an `OctantTextarea` under the call and
  leaves Back and Deny in the foot. Elsewhere it reads Deny and answers at
  once. The step is headed **Deny this command** or **Deny this request**,
  keeps the whole question on the line under it and says that the reason is
  optional (2026-12-29). Enter adds a line in that field.
- **States.** The card stays opaque under Glass and reduced transparency.
  Increased contrast adds a strong border. Receiving a request keeps focus
  where the person was typing.
- **Accessibility.** `role="group"` named by `label`; the head's glyph is
  hidden from assistive technology; the well comes before the answers in
  reading and focus order; a failure is `alert`. The host decides whether an
  action may proceed.

### Native menus

The code editor's right-click menu (`code/nativeEditorMenu.ts`) is the one
system menu: it carries text editing, where a Mac person expects the system's
own items. Every other menu, dropdown and select is Octant's own. The phone
is the exception: it draws the system's own menus, the bar's More menu among
them ([mobile design system](apps/mobile/design-system/README.md)).

### Helpers

`radioGroupKeys.ts` (`moveWithinTabList`, `chooseByNumber`) provides tablist
arrow movement and optional number-key shortcuts; radio groups themselves use
`OctantRadioGroup`, and listboxes and comboboxes use `OctantListbox` or
`OctantCombobox`. `useLeavingFocus.ts` returns focus as an exit starts. Neither
draws.

## Patterns

### Menus

**One menu row.** Every in-page pick-list draws the row from
`ui/shadcn/menu-row.ts`: 32px (`--oct-menu-row-h`), 48px with a second line
(`--oct-menu-row-two-h`), 28 and 44 at the compact density, a 12px inset
(`--oct-menu-row-inset`) in a popup padded 4px (`--oct-menu-inset`), a 16px icon column and 8px gap
(`--oct-menu-row-gap`), words in the menu option role, group labels in the
navigation group role over the rows' icons. Words stand 40px from the popup's
edge with an icon, 16px without; a menu where any row has an icon reserves the column for all. The
separator is one hairline as wide as the rows. A choice is a check at the row's
end, never a fill; a fill means only that the pointer or keyboard is on the
row. A menu of choices (a view, a filter, a sort) carries checks and no icons;
a menu of actions (Account, More, a row's menu) carries an icon on every row:
an icon on some choices and none on others read as two kinds of item, and the
check already marks what a choice row is. Meta on a lit row (pointed at, keyboard-highlighted or open) reads in the
text ink: the row restates `--octant-text-muted`, `--oct-meta` and
`--muted-foreground` to `--octant-text-primary`, so every detail, path, count
and shortcut inside it steps up together. The shared menu row does this on
`data-highlighted` (`.oct-menu-option`), a listbox option under the pointer or
when its picker marks it active, and a feature row or field
that paints the control hover fill itself restates the same three in that rule;
a text field's placeholder keeps the muted ink, never the text ink, which made
an example read as typed. A
row's state words (a thread's "Working") are meta, not accent. _Why:_ in the
renderer the meta ink measured 4.04:1 on a dark float's hover fill and 4.43:1 on
light control hover, under the 4.5:1 floor; the secondary ink reads 5.07:1 and
7.35:1 there (2026-11-28). A new row that paints a hover fill over meta ink adds
the restatement and a case in `floatContrastContract.test.ts`. The command palette, the `#` and `/` typeaheads and the composer's pickers
take the same tokens: a palette row is the 13/400 menu option, its group labels
the navigation group role (12px, sentence case, muted, never mono), and the row
the keyboard is on takes `--oct-fill-4` with no border; the Enter hint says
what it will do. A group label stands 12px under the group before it and 6px
over its first row; a row's end holds its keys or a thread's age, and what a command does (a
sentence, a snooze target) is its second line in the meta ink, 48px as a
described menu row. The commands for the thread in front (Pin, Settle, the
snooze times, Archive) name no thread: each acts on the one in front, and its
title under ten rows read every thread twice. Before a search the palette opens
on the person's own work, in four groups: **Needs you** (what waits for an
answer), **Recent threads** (the five last worked in, each the Project's mark,
the title, and Project, state word and age in the meta ink), **This thread**
(the acts on the one in front) and **Go to** (places by their plain names, Pull
requests and To-dos included). What waits wears the sidebar's own mark, the amber
shield for a permission and the question mark for an answer. The first row is
the chosen one, also when the waiting rows arrive a moment after the palette
opened; a row the person has moved to stays chosen. A search covers every
command and every listed thread, and a thread that waits is listed once, under
Needs you. Where a finger presses the rows (a coarse pointer) no key is drawn, on
a row or in the footer, and each row is a control's height. A search with no match draws "Nothing matches." (in the
New thread list "No Projects match.") with a link **Clear search** where the
rows were, starting at the rows' words, and the footer drops the keys that
would act on a row. Where the palette can still search the messages, that one row
stands under the line and keeps its keys. The New thread Project list's rows are the palette's
described rows, the Project's 16px mark in the icon column, each 48px: padded
on their own they stood 51px and 52px and their words 12px right of that line. The palette's
footer shows the keys that move (↑ ↓) and close
(Esc): a line naming where its commands came from told a person nothing they
could act on. The composer's typeaheads (`/`, `@`, `#`) are floats like
every other menu: the float fill, `--oct-radius-lg`, `--octant-shadow-pop`, as
wide as the box and 4px from it, above the box, or below it when the box
stands in the upper half of the window (New thread), settled when the list
opens (`sideWithRoom`). They
never grow the box: grown inside it, the `/` list pushed the row under a start
screen's box from y 278 to y 506 (maintainer request, 2026-11-29). The `/`
menu names each group once with the group label over its rows; a row is the
command's own icon, its name, what it does in meta ink and, where a chord runs
it, its keys at the row's end, with no "/" glyph and no group tag repeated on
every row. The whole list is one grid, so names, descriptions and keys each
share an edge from the first row to the last: a name takes what it needs up to
half the row and the description has the rest. The `@` list and the subagents'
model list stand on the same columns. A list that runs on past its float, here
and in the palette, fades over its last 24px (`scroll-fade`), and over 48px at the
palette's lower edge, where a whole row would otherwise stand cut in half. One
above the composer never ends on a group's bare name.

**Scroll, width and gap.** A menu or context menu is no taller than the room
the window leaves it and scrolls its rows past that, as a select and a combobox
do; it is at most `--oct-menu-max-w` (360px) wide, and its sub-menus the same
(maintainer request, 2026-11-16). A thread row's menu and its sub-menus stand
at least 248px wide, the room Code's longest row needs, so the same menu is one
width in every mode. The composer's Access menu is the one exception:
it is as wide as its longest line and never wider than its composer, so each
level's description stays on its name's line. Every popup that opens from a control (menu,
popover, select, combobox) stands 4px from its trigger; a caller passes no
offset of its own. A context menu opens at the pointer, as a native one does.
A float opened from inside another (a select in a dialog, a sub-menu, a tooltip
over a picker) stands a step in front of it: the float mixed 5% with white
(`--octant-float-over`), always opaque, with the strong hairline. With one fill
and one hairline for both, a tooltip read as part of the list under it. In light
the float is already white, so there the hairline alone parts them. The shared
recipes mark themselves (`data-over-float`, `ui/shadcn/float.tsx`); a feature
sets nothing.
A popup that prefers to open upward (the composer's, whose button usually
stands at the foot of a thread) opens downward when its button stands in the
upper half of the window, as on a start screen; the side is settled when it
opens and does not change while it is open (`sideWithRoom`). A popover is padded 8px; one that is a list of rows (branch, Create
from…, Where) takes the menu inset (`--oct-menu-inset`, 4px) so its rows stand
on the menu rows' edges.

**Groups.** A long list of several kinds of row names each group with the
shared group label and puts one separator between groups (the palette, the
Access menu's switches). A menu short enough to read at a glance is one plain
list, with a separator before what is about something else and no labels: the
Account menu, the composer's plus menu, a message's menu and More destinations.
Three headings over eight rows made a short menu read as a form. A switch that is not one of the
levels above it (Strict, Keep the sandbox) stands under a separator so it does
not read as another level.

**Choice and switch rows.** A short list of choices a person reads at a glance
(the composer's Access menu) is a choice list: one line per choice, its name and
then what it does on the same line in the menu detail, a check on the chosen
one, and every description starting on one edge. A caption above the choices
names them as a group label, not an item, so a menu opened from the keyboard
still starts on the chosen choice. A description fits that line: a few words
with no full stop, and a longer reason (why a choice is unavailable) wraps
under itself rather than widening the menu. A setting that is on or off is a
switch row: its label, one line under it, and the switch at the row's end,
drawn as every other switch; turning it over leaves the menu open. The other
items under them stay plain rows ([OctantMenu](#octantmenu)).

**Destructive row.** A row that discards or deletes is set
`destructive`: label and icon in the danger ink at rest and when highlighted,
and the same hover fill as every row, never a red fill (maintainer request,
2026-11-16). It changes how the row looks and nothing it does. Archive is an
ordinary row, last and in a group of its own: the thread or Project comes back
from the Archive, and red on what can be undone took the word from what cannot. A destructive
button on a page (a Settings row's Remove…) is the same look on the outline
button: danger ink on the ordinary ground. Only a dialog's own answer that
cannot be undone is filled ([OctantConfirmDialog](#octantconfirmdialog)).

**Native menus.** Every menu, dropdown, select and right-click menu is
Octant's own, in the desktop app as in a browser and on the phone, so a row
keeps its description, icon and colour mark everywhere and there is one menu to
build and test (maintainer decision, 2026-11-15). A system menu showed a row's
label alone and ran label and detail together. The code editor's text-editing
right-click menu stays the system's.

**Composer popups.** Every popup the composer opens (Project, base branch,
checkout, Create from…, access, model) is the float at `--oct-radius-lg` with
`--octant-shadow-pop`. Enabled search inputs use secondary ink for their empty prompt. A search field (`.octant-popover-search`) is a filled 32px
field with a 16px leading glyph and no border; rows (`.octant-popover-option`)
are the 32px menu row with trailing detail in meta ink; group headings
(`.octant-popover-group`) 12px medium meta; status lines
`.octant-popover-empty`. A popup is capped to the room on its side and only its
list scrolls; add actions stay pinned under the list. A popup opened from a
composer, menus among them, stays inside the pane that composer stands in, so it
covers neither the thread sidebar nor the other thread of a split. A pane under
480px has no such room: the popup takes what it lacks at the pane's end first.
The Project popup is built on the popover and is as tall as its content, with no
reserved room (the GitHub view alone keeps a floor). Its search field appears only
with more than seven Projects; with none it is one quiet "No Projects yet" line over
the actions. A chosen Project is a check at the row's end, never a fill, and a refused
row ("No Project" in Code) is a dimmed two-line row that gives its whole reason, never
cut (maintainer request, 2026-11-16).

### Window row and stage headers

Each stage header is 42px tall, starting 2px below the top of the window
([Window frame](#window-frame)). The active thread's header starts with the Project's
mark at 20px, the name in the muted ink and the title in the strong one. This computer
is never named there; another computer's mark is. It ends with the Project's
actions, 28px ghost buttons with the Play glyph, and a 28px ghost icon button with the
More glyph and a tooltip (maintainer decision, 2026-12-26). When the header
runs short the free run gives way first, then the Project's actions fold into that
menu one at a time from the last; only when no
action is inline does the
Project name drop to its mark (the mark stays whole, and the slash after the name
goes with it), then the title truncates, down to a floor of about 22
characters and its ellipsis (less only where the handle itself is narrower), and last,
only where the handle would still cut it, the state chip's word drops to its glyph: a
thread that waits says so in words for as long as they fit. A mark or chip the handle would cut (the
Project's mark, or after the title the environment mark, the pull request chip and
the status chip) is not drawn, and keeps its room. In a split's pane too narrow for its end controls, the
panel toggles and then Environment and the Project actions are not drawn at all
([Workspace](docs/design/workspace.md)), so no control is ever clipped. Coming back is the reverse: the
chip's word, the title, the name, then the actions. A Project with no actions folds
its name the same way. Pane headers read
`--oct-pane-header-h`, the area below the window controls starts at
`--oct-window-row-h`, and headers off the stage use `--oct-toolbar-h`.
The inspector and Browser have their own [tool rows](#one-pane-bar).
In native full screen
macOS hides the
window buttons, so the desktop reports the change and no room is reserved for
them. Behaviour of the thread's header controls is
in [Workspace: Shell grid and thread header](docs/design/workspace-presentation.md#shell-grid-and-thread-header).

### One pane bar

| Row                                                               | Height | When                                                               |
| ----------------------------------------------------------------- | ------ | ------------------------------------------------------------------ |
| The strip: tool tabs, **Add tool** and the panel's controls       | 42px   | Always                                                             |
| The tool's own row: its controls, the Browser's address, a filter | 42px   | Only when the tool has something to put there                      |
| Find, under the Browser's address                                 | 42px   | Only while it is open                                              |
| The Browser's pages                                               | 36px   | Only with two or more pages open                                   |
| What moved out of a full bar                                      | 32px   | Only while the bar cannot hold it; it wraps to as many as it takes |

There are two tabs: the **tool tab** (32px) in the strip, and the **content tab**
(28px, `.content-tab`) for what a tool holds (files, pages, the sections of a pull
request). A switch between views of one thing is not a tab; it is the 28px tray of
24px segments.

**Add tool**'s menu opens rightward from **+** and shifts to stay inside the window.
Every row but the pages' has insets of 12px leading and 8px trailing, 4px between
controls, on the bar surface (the pane's own colour) with its hairline drawn inside
it. Controls are 28px with 16px glyphs, as the [height table](#heights) gives a
pane's actions; an action everyone knows is an icon button with a tooltip. The bar
carries no Arrange, Minimise or Close: a tool is moved and closed from its tab
(its context menu, or dragging it along the tab bar). A pane's content starts on the
same 12px. When the controls do not fit, word switches
fold to a named control, then every named control — word buttons, view
switches, icon actions and menu buttons — folds into the one More menu before
any state the tool reports about itself does. Status text and must-read cues
fold last, into that menu's first rows and whole, and the More button then
carries a badge in the worst tone any folded state reports; only then may a
control the tool draws itself take the 32px row under the bar, which
nothing else may share. Why one height: the strip, the tool's row, the Browser's
address and a pull request's head stood at 42, 32, 44 and 52px, so opening a second
tool moved every control of the first.
A Canvas wears the same bar in a tab, in the dock and in the expanded Studio:
its name and version, then its history and zoom, then Comments and Share as
words and one More menu, on the page's own ground
([Canvas](docs/design/canvas.md#preview-and-placement-in-the-thread)).
The bottom panel's toolbar is the same bar: the same height, its tabs 28px and
every control the 28px header face with its 16px glyph (Add tool and Hide
included), centred on the row.
The folding order is in [Workspace: Tool lifecycles](docs/design/workspace-tool-lifecycles.md), and the tab bar in
[Workspace: Side panel tabs](docs/design/workspace-presentation.md#side-panel-tabs).

The tool tabs stand 32px high and never cut a word: each shows its whole
name, up to 216px, or its icon alone with the name as tooltip and accessible
name. When the names do not fit the idle tabs turn to icons together while the
open tool keeps its name, and the idle tabs that do not fit beside it fold into
a **…** menu; a tool chosen from that menu takes a slot of its own after the
tabs that stay, which never move. A strip of icons alone had to be hovered to
tell Tasks, Agents and Artifacts apart, and a chosen tool that replaced the last
icon changed the strip under the pointer. The open tool keeps its name even when
only the **…** menu fits beside it. Where not even those two fit, at the panel's
narrowest, the strip is icons alone. In the narrow window's sheet a sheet that
holds one tool draws no × on its tab, since the sheet's Close is the one way out; the sheet's
body runs to its edge on the panel's own ground, one frame. Why: at 900 the
sheet showed icons alone, two closes in one row and a float rim around a
page-coloured body. Pane content tabs use the same height, maximum
width, leading 16px mark and left-aligned text. In a crowded pane the current
tab keeps up to 152px of minimum space while its neighbours can narrow to
88px. The strip scrolls to keep the selected tab in view. The selected mark
uses the accent in Colour and neutral ink in Mono. Provider marks keep their
own appearance. A selected tab has a quiet fill, an inset
hairline and a medium label. Colour accents the active tool
icon and its matching Environment shortcut. Mono keeps both neutral. Tools and the inspector use the thread's own ground.
Every tool's body stands on the panel's own ground in the wide panel and in the
narrow sheet, light and dark: the Terminal's default theme takes its ground
from the same token (colours chosen in Settings › Text still win), and the
Browser's start page has no ground of its own; a canvas or a web page shown in a
tool keeps its own document ground. A tool's empty-state actions (Check again,
Run, New design and the like) are outline buttons, 32px tall with the
sentence's 13px label, whichever layout of the empty state holds them. Why: Tests, Agents and the
Terminal stood on white, Browser on 247 and the device tools on 242 side by
side in one strip, and in dark a grey action's fill matched the panel, so it
read as bare text. Within the tools: the Terminal's folder line is a foot row
under a hairline; a device setup's checklist is 13px under its 14px title, its
rows one 8px step apart and centred on the stack's axis, with the info mark just
past the title; Tests sets its command in the inline code chip; Tasks' sentence
is the shared state's paragraph; Agents' fact labels keep a column of at least
120px; and Files' A and M marks end each row in one column. Why: each drew a
second rhythm or ink beside its neighbours (a louder checklist, a span 2px off
the shared line, a label touching its value, a mark tight after a long name).
Increased contrast uses the
theme's solid surface and selection roles. Browser pages have a separate 36px
strip under the address when at least two are open. The selected page has a quiet fill and
a faint inset edge. Other pages rest on the toolbar. A persistent **+** opens
**New page**, separate from **Add tool**; with one page open there is no strip
and the same **+** stands in the toolbar, before the profile. Pages share the row equally up to 176px. In a narrow pane
inactive tabs can shrink to 88px. The current page keeps 112px or more to
leave room for its close control.
In the Files pane, a top-level file already named in the pane's tab bar does not
repeat its bare filename in a stacked sub-header bar underneath unless there is
a nested directory path, read-only status, or a preview toggle to show.

Inner panel tabs (the Browser's pages, a Code thread's open files)
draw one recipe (`.content-tab`, with `PanelTabStrip` and `PanelTab` for a
panel's own row): a 28px tab in the control radius with a leading mark (a
tool's icon; a Browser page's 16px favicon, or the globe when it has none; a
file tab has no mark and shows its name alone), a label at the text size and
the regular weight (14px at the default) that
ellipsises at 180px, and a 16px × that always keeps its slot. The open tab
(`aria-selected`) is clearly filled (`--oct-fill-1`) in the primary ink; a tab
at rest keeps a quiet tab shape of its own (`--oct-fill-4`, secondary ink) and
the pointer's fill sits between the two (`--oct-fill-2`), because bare text
beside one filled tab read as a label and a link, not as tabs. Browser pages
use the quieter treatment above. A Browser tab is
named for what its page shows (the title, else the host, "New tab" before a
page loads). The × shows on the open tab, on hover and
on focus by opacity alone, so a label never shifts. A tab with unsaved edits
shows a dot in the × slot until it is hovered or focused. In a pane the tabs
(a shell's sessions, Files' open files) stand in the pane bar in place of the
tool's name, and the Browser's pages stand in a row under its address bar; where no pane bar hosts them (the bottom
panel) a panel's own tab row
is the pane header's 42px bar (`.panel-tabs`, `--oct-pane-header-h`) on the pane's own
ground, with no tint, and its hairline drawn inside its last pixel row; it
scrolls sideways without a scrollbar and moves only its own scroll to keep the
open tab in view. It is a tablist: arrows, Home and End move between tabs, a
middle click, Delete, Backspace or Cmd+W closes a closable one, and a "+" icon
button follows the last tab where a new one makes sense. A Files preview tab is
italic. A segmented view switch (Review's Working tree, Local commits, History)
stays a segmented control and sits in the same 42px row. A tab strip is never
drawn a second way in a panel: reuse `.content-tab`. A bar or toolbar row is
`flex: none`: it never shrinks, and the content under it scrolls inside itself
(`min-height: 0`), so nothing covers a bar. A row too narrow for its controls
wraps to a second line (or, in a tile's bar, folds into the ⋯ menu); no control
is cut off. Selecting, opening or closing a tab never reorders the others, and
closing the selected tab selects its right neighbour, else its left. Closing a Files tab, or
the Files tool, with unsaved edits asks "Save changes to <name>?" with Cancel,
Don't save and Save in that order (focus starts on Cancel, as Escape); several dirty files
ask once each, in order.

### Composer row

Every composer (a start screen or a thread, in Chat, Work and Code, Navigator,
Zen, Side Chat and a subagent's thread) is one box at the reading measure; in a
split every composer takes the narrowest pane's width. The box is the prompt at its
full width over one row: the plus, where the thread runs and how, then the
microphone and Send, all on one fill with no line between them while the draft fits
its box, and 8px inside its edge, 84px at rest (maintainer decision, 2026-12-26; it
replaces the field and the ruled-off strip of 2026-12-23). A thread
that is held, moving or read-only has no strip, and neither has a composer with
nothing to say in it (a subagent's). A start screen's box holds only what the
message needs, the plus, the model, the microphone and Send, and where and how
the new thread runs is a line under it (maintainer decision,
2026-12-27: with place, branch, model, level and access all in the box, a page
meant to be blank opened on a row of settings).

- **The box** is a neutral glass writing surface. The tint
  follows the workspace, mixed with 6.2% white in dark and 90% in light.
  In a thread it covers 42% of a 9px blur with 140% saturation. A start
  composer uses 64% tint over an 18px blur at 110%
  saturation so moving artwork stays soft behind the writing line. Pictures stay visible
  through the prompt with a denser coat under the controls. Unobstructed
  transcripts fade beneath the field while scrolling and are gone before the
  strip, whose words never stand on them. A pending decision,
  queue, handoff or visible progress row stops the overlap. Engines without
  filter support keep the opaque tint and skip the
  blur. A 1px inset hairline and `--oct-shadow-rest` separate the prompt
  from the page. Focusing the prompt brings the edge to 17% strong ink.
  Reduced transparency, increased contrast, forced colours and engines
  without backdrop filters use an opaque surface. Increased contrast and
  forced colours clear the shadow and strengthen the edge.
  The box keeps `--oct-radius-lg` (16px) at every height, the corner of the cards that stand over it. [Cards above the composer](#cards-above-the-composer)
  keep their own dense material and 16px corners.
- **The field** (`.composer-field`): the frameless prompt over the row's plus, the
  microphone, and Send. A box with nothing to say
  about where or how the thread runs keeps them on the prompt's last line. Attachment and extension
  chips stand above it. Attachments sit in the shared attachment strip, the same in Chat, Work
  and Code and on a sent message: each chip is a button named "Open <name>"
  with a 16px glyph or thumbnail, 24px tall with an 8px inline inset in a
  composer (where "Remove <name>" follows it) and 32px with a 24px thumbnail
  box on a message
  ([thread view](docs/design/thread-view.md#composer-behavior)). The prompt
  and its placeholder are at the transcript size on a line of 1.4 times it, to the nearest 2px (22px at Medium).
  The empty prompt is one of those lines, two on a start screen, and grows as the
  person writes, to 180px, then scrolls. While it scrolls, the text takes the
  shared fade (`scroll-fade`) at each edge the draft goes on past, at most 24px deep
  and never on the line being written (2026-12-28: a hard cut read as the end of the draft).
  Only words out of sight count, not the prompt's own padding, which stays out of sight
  under the last line while it is being written.
  A hairline stands at the same edges, over the row and under the box's top edge, and
  takes no room (2026-12-28: where the cut fell on the empty foot of a code block, the
  fade showed nothing). When a follow-up
  suggestion is shown, its first line stands on the prompt's first line in the
  placeholder's ink, faded to 4.5:1 with its mark and its hint so it cannot be taken for
  a draft (maintainer request, 2026-12-27: in the secondary ink, 8.6:1, it
  read as words already written; increased contrast shows it unfaded). The
  placeholder is every field's hint (`--oct-field-hint`, 5.4:1), which Glass lifts
  in light alone, and the secondary ink over a picture, which greys the box. It is led
  by the 16px suggestion mark (sparkles) and cut at its end; 8px after its last word the hint says what the key does,
  "1/3" when there are several, the `Tab` cap and "to accept" in the detail
  role, and a click on the hint takes the suggestion as Tab does. Below 320px
  of line the hint drops "to accept" (maintainer decision, 2026-12-20: grey
  words in an empty field read as a placeholder unless something says they are
  an offer, and a `Tab` cap at the far end of the line did not read as
  belonging to them).
  The plus and the microphone are 28px ghosts (`--oct-composer-cell`, 8px
  corners) with a hover fill (8%). Send is a round 32px disc
  (`--oct-composer-send`) in the accent with the accent's own ink as its arrow, resting at a quiet ink-8% fill with secondary ink
  while nothing is ready to send, and growing to 106% on hover (not under
  reduced motion). While a turn runs and nothing is written, Stop takes Send's place and shape in the strong ink, never red and never the accent, since it ends the work; with something written it is a
  ghost beside Send, even while Send is held for another reason, so the field
  never holds two filled buttons.
  While a dictation records, the microphone is its stop: the 16px square in the
  danger ink, on the same ghost. While it starts, and while the words are being
  read, it is a spinner and Send wears its resting look
  ([A dictation](#a-dictation-in-the-pills-place)). The buttons never give way
  to a long prompt, which wraps beside them.
- **The plus** opens one menu under quiet captions: **Add to message**,
  **Thread** and **Draft**. Everything that is not the message, the place or
  the model lives there at every width: image generation, the computer a tool
  works on, Web research with its routing, **Create from…**, **Turn tools off**.
  A choice of several is a row whose list opens beside it. The `/` list is
  grouped the same way in every composer
  ([thread view](docs/design/thread-view.md#composer-behavior)).
- **The strip** (`.composer-row`, a group named **Where and how the thread
  runs**) is read, and pressed only to change something. Every control in it is
  one look: 13px at the regular weight in the meta ink, a 16px glyph, no resting
  fill and no chevron, with a wash (ink 8%) and the reading ink under the
  pointer and while what it opens is open. It stands beside the plus, on its line, and gives way before the buttons do.
  - **At the left, where it runs.** In Code the branch, or the worktree by its
    own glyph; in Work the folder; in Chat nothing. Pressing it shows that
    group of the Environment panel; it switches nothing. A thread on a server
    names the server and folder and has **Git** and **Create pull request**
    beside it.
  - **At the right, how it runs.** The model with its provider's mark, the
    reasoning level on a button of its own, the access level with its word, and
    the context ring once it holds a value (its rounded percentage in its
    tooltip and name): 16px across, a glyph's size, with its whole track drawn
    in a clear ink, so a little use never reads as something loading. Beside another thread a resting pane keeps the ring's
    place empty, since the figures are for the thread in front, and nothing in
    the strip moves when the pane is chosen. The level's button opens the model
    menu with the keyboard on the level; a model without levels has no such
    button.
  - **Between them, what is on.** Something turned on in the plus menu (Create
    from… and Tools off on a start screen among them) stands as
    a glyph with its name only while it is on, and pressing it ends it or opens
    it. The neutral **Outside content** mark (only while the thread holds
    outside content below Full access) and a thread's **Review required** stand
    there too. When a mark leaves with the keyboard on it, the keyboard goes to
    the plus.
  - **Access** is a safety fact: its word stands at every width. **Full access**
    is the danger ink and the bolt, with a wash of the same ink on hover.
  - **No provider ready**: **Set up a provider** is the one filled control of the
    strip, in the model's place. A model row in Settings offers the same words
    as a `secondary` button at the row's end (`setupVariant`), since one page
    can hold several.
  - Chat offers **Model options** in the plus menu only when there is something
    to choose: Settings define a model pool or the thread already uses one. It
    is a menu: each declared option is a row with its choice at the end, and
    **Use multiple models** is the Access menu's switch row (icon, name, one
    meta line saying what it does or how many models share the turns, a switch
    at the end). The row opens the pool's models; the switch turns the pool off
    at once, or on by asking for them, since a pool of one is none.
- **A start screen's line** (`.composer-row[data-start]`) takes the strip's name
  and its look and stands 4px under the box with no fill, its first mark under
  the prompt's first letter. At the left are the choices of where the thread
  will run: the Project's picker while none is chosen (a chosen Project is named
  in the question above), the computer once there are several, and in Code the
  worktree and the branch or in Work the folder, each fact behind its own glyph.
  At the right are what the thread is and what it may do: **Coordinator** where
  the window can start one, and the access level. **Coordinator** is a switch
  drawn as the line's other words; on, it keeps the accent's soft fill and ink
  with no pointer on it, and **Limits** stands before it. The box's own row says
  what goes with the message, and is named **Model and tools**.
- **Narrow composers.** Every rule follows the composer's own width, never the
  window's. At 600px and below the marks between the two ends are glyphs. At
  440px and below a thread's strip is still one line, and the level is in the
  model menu. The place there is read whole or not at all (maintainer decision,
  2026-12-25: "featur…" beside "Claude Op…" told neither). Its name stands where
  all of it fits beside the model's whole name, as "main" often does. Otherwise
  its glyph stands alone, in the same spot, with the full name in its tooltip
  and accessible name. The place's hover fill, its focus edge and what a press
  answers stand round what is seen, never on the room its name left. The model's
  name is cut only when it does not fit even then, and the access word never. A
  start screen's line keeps its words and is two lines at 600px and below, where
  the thread will run and then how.
  Where the pointer is a finger every target is 44px, and the field and the
  strip grow to suit.
- **The keyboard** goes through the message first and then the strip: the plus,
  the prompt, the microphone, Stop or Send, then the strip
  from the left, then a start screen's line.
- **What the composer has to say** is never in the box: it is one pill 8px
  above it, and on a start screen 4px under the line below it
  ([The composer's pill](#the-composers-pill)). Passing progress is one meta
  line above the pill that takes no layout room. A card that asks is never in
  the composer either: it stands in the stack above it
  ([Cards above the composer](#cards-above-the-composer)).
- **The boundary the next message will cross** (a new session on another
  provider, or a branch's or fork's first) is the transcript's hairline
  boundary, not a card: it leads the frame, above the queue and the pill,
  16px clear of what follows. A live region of its own says it, so the drawn
  boundary is hidden from assistive technology
  ([Thread view: Context handoffs](docs/design/thread-view.md#context-handoffs)).
- **Markdown in the prompt** (while Markdown as you type is on): bold takes
  the strong weight, italic and strike-through their own faces, and inline
  code the mono face on the inline-code wash at the transcript's code size. A
  run's markers are hidden and show in faint ink while the caret touches the
  run. Headings take the transcript's heading sizes; a quote draws the
  transcript's left hairline in muted ink; a rule is a hairline across the
  line; list items indent by their leading spaces and draw a muted bullet,
  their number, or a 12px box (filled with the accent and ticked when
  checked). A fenced block is the transcript's code surface with a hairline
  and the small radius, its lines in the mono face and the editor's colours,
  its language in meta ink at its top end. Line markers stay hidden. The
  prompt's value never changes for any of this.
- What each control says and does is in
  [Thread view](docs/design/thread-view.md).

### Page shell

Every list, board, reader and preference page is a `Surface`:

```
Surface (measure 960px and centred, or wide)

  SurfaceHeader   the top row: title · detail · scope · freshness, Refresh · actions
  surface-toolbar search · Filter · Sort · View
  SurfaceSection  the page section heading: 14px/500 in the strong ink
                  over a hairline
    surface-row   label + detail left, control right
  surface-table   a head naming the columns once, rows on its columns
  OctantEmpty layout="line"
                  a 20px mark, one line, one outline button
  SurfaceLoading  the page in outline
```

- **One page title.** Every destination and every Settings page opens on
  the page title role (`oct-page-title`): 600, strong ink, snug tracking, one line that
  ends in an ellipsis. It is
  drawn by `SurfaceHeader` (Settings by its own header in the same role), and
  no page sets another size, weight or tracking on it, Home included (a
  contract test holds this). A page's title is 28px (`--oct-text-2xl`) and starts
  64px down the page (7% of a short window, never under the window row), with its
  detail, and a choice of what the page shows, on a line of its own under it. That
  holds for a board and a page with a reader as for a list (maintainer decision,
  2026-12-27): with a 22px title in the window's row, those changed the name's size
  and place from one page to the next. The title stands on the content's left edge. The header's
  actions end on the content's right edge, on the title's row. Detail is a fact
  that changes (a count, a date), never a sentence about the page.
- **One order.** Every header reads the title, its detail, what the page shows
  where a person picks it there (a repository, a saved view), how fresh that is
  with Refresh, and then the page's actions, with the one filled action last
  (maintainer decision, 2026-12-23). Refresh stood in five places in three forms,
  so a person looked for it on each page.
- **One toolbar.** The row under the header has the search on the left edge and
  **Filter**, **Sort** and **View** at the end, in that order, each an outline
  button (maintainer decision, 2026-12-27). All that narrows a list beyond its
  search is in the one **Filter** menu, which counts what is on; a page never
  sets out its filters as a row of selects. A page with a reader keeps the row
  over its list, and a second line under it for quick choices. A count stands
  there only while it says more than the choices do: a search's matches, or how
  old an unread list is.
- **Nothing says nothing.** A part with no rows is not drawn, and neither is a
  count of zero in a heading. When a page's first question has no rows, the
  header's detail answers it (Inbox: "Nothing needs you").
- **Refresh** is one icon button in the header, named by the page ("Refresh
  board"), with "Updated 3m ago" before it. The age counts from the last
  answer, the page's own reads included, and says "Checking…" before a first
  answer. A read that fails after one that answered leaves the rows where they
  are, and the header says so once: "Couldn't refresh · Updated 12m ago", the
  age of what the page still shows, or "Couldn't refresh" alone where nothing
  was kept. While it reads, the glyph is the spinner and another press does
  nothing, so the button keeps its focus. A header under 592px keeps the button
  and drops the words, unless the refresh failed. Home, Inbox, Board,
  Issues, Linear and Pull requests have it; a page that is always current has
  none.
- **Back belongs to a page opened from another page** (To review, Usage, the
  Image generator, an issue read in a narrow window): a 28px ghost icon button
  before the title, its glyph on the content's left edge, named by where it
  leads. A page the rail opens has none (maintainer decision, 2026-12-23): the
  rail marks where the person is, and the window's Back steps through the pages
  they came by. Two arrows a few centimetres apart led to two different places.
- **One column.** Every list page is one column of one measure
  (`--oct-surface-measure`, 960px), centred in the stage, with a 24px gutter where
  the stage is narrower (maintainer decision, 2026-12-26; pages stood against the left
  gutter before and left half of a wide window empty on one side): Home, Inbox, To-dos,
  Projects, a Project's page, Agents, Automations, Workflows, Artifacts, Archive. On a wide
  stage the column grows with it, to 58% of the stage and at most 1240px
  (`--oct-surface-measure-wide`): at 960px a 2400px window was mostly margin. A page's
  header and every tab under it have the column's whole width. No page sets its own; four pages had four
  right edges in one window. Boards, and pages with a reader beside their list,
  take the pane's full width (`measure="wide"`): the Board, To review, Issues, Linear, Pull requests, the agents graph, and
  Agents while a detail is open. An open automation and an open workflow run stand
  beside their list inside the column, behind one plain line: a page that widened for
  its detail moved its title and its list under the pointer.
- **One list.** A list page's parts are `PageSection`: the part's name in 14px/500 at the
  start, its count at the end, and the strong hairline under both. On one page every part has
  its state's mark before its name, as a Board lane has, or none has, so the names start on
  one edge (2026-12-28). Each part of Active work is one state, so all have it. Inbox and
  the agents' Runs have none: a part there can hold several states (Other computers,
  Ended). A part's rows are a
  `page-list`: 48px, 54px with a second line, both before Density's step, a faint
  hairline between them, the name at
  14px in the reading ink on the page's left edge and what places it (Project, state, time) at the end, each in a
  column of its own (152px, 104px, 72px) so marks and times stand under each other. The wash
  under the pointer reaches 12px past both edges, so it never cuts into the words. What a
  row offers (**Settle**, **Restore**, **Review**, **Open**) shows in the time's place while
  the pointer or the focus is on the row, and always where there is no pointer to hover with:
  a button on every row at rest outweighed what the rows said (maintainer decision,
  2026-12-27). An answer a row asks for (**Allow once**, **Deny**) is always shown. A notice
  among the rows ("Couldn't load requests from Studio Mac") is a row like them: the same
  edges, the same height (2026-12-28). A
  part that is history (Done, Finished) is folded to its heading, which is then the
  button that opens it. A page says where things stand with parts, never with a switch
  between states: a switch hid what it did not show.
- The header stands over the page's scroller (`Surface`'s `header`), so it never has a
  fill and never moves: rows are cut where it ends and fade out over the 12px gap under
  it ([Window frame](#window-frame)). Where the system draws scroll bars in the layout,
  the header and the scroller both keep a bar's room at all times (10px for a thin bar),
  so the header's edges stay on the content's and a page does not shift when it first
  has enough to scroll. Only a header inside a scroller of its own, on a page outside
  the stage, pins and takes the page's opaque colour once a row passes beneath.
- **A page section heading** is `SurfaceSection`'s label: 14px/500 in the
  strong ink (`--oct-fg-strong`), as a list page's is, with a hairline under it, on every page and over
  rows and cards alike (Automations, the Project page, Artifacts, Usage). A
  grey heading over one page's cards beside an ink heading over another's
  rows read as two kinds of heading for one thing.
- A destination's cards are the card fill with no hairline, in two columns
  where the pane allows;
  a Settings section is not a box: its rows stand on the page between hairlines.
  A card
  that is itself the button (a prompt suggestion, a creation path) is the
  suggestion card and keeps one hairline: the card fill is one quiet step off the
  page, and without the line the control read as loose text.
- A page with nothing on it is the empty state alone; search and filters
  appear only once there is something to filter.
- **One box for a page's empty state.** The page wraps its line
  (`OctantEmpty`, `layout="line"`) in `surface-page-empty`, and the line
  stands in one box on every page: the page's body under the title row,
  whatever else stands in it (an add field, a count row, a project choice). Its top is 88px above the
  box's middle, so the mark and the title land at one height on every page in
  a given window and the sentence and the button hang under them. Centred
  among its siblings, the line stood at four heights on four pages, and
  centring the whole line moved the mark with the button under it. A page
  drawn without the shared header has no body under a title row: its one
  column is the box, so the line is centred there too. A page with a section
  after the empty part (Turn health's Octant health) is not empty: its line
  stands where the missing rows would, since a box laid over the page stood
  over that section. The line's button is the 32px outline a dock tool's
  empty state and the state card wear, whatever size the page asks for, on
  such a line too (Artifacts' list above File mirroring, Automations' list
  pane, Workflows' line over its suggested workflows): a
  page's small button beside another page's 32px one read as two kinds of
  next step, and a page that switched to the card for the larger button left
  the shared height.
- **Page edges.** A page is laid out on one grid, and its header sits on the
  content's edges, never beside them:
  - The page title's text and the first row of content start on the content's
    left edge; on a page with Back, its glyph stands there and the title 30px after.
  - The header's last action, the search field and the toolbar's last control end
    on the content's right edge.
  - A card's label, its rows' glyphs and text, and its notes stand on one inset
    (16px), and its trailing items (counts, statuses, times, menus) end on the
    inset's other side, 16px in.
  - The pages with a search (Artifacts, Automations, Projects) share one
    toolbar: the search field 20rem wide on the left edge and the rest ending
    on the right edge, so the search ends at one x on all three, and each view
    switch is in words. Workflows' tabs stand where the search does, so its
    search opens the group on the right. On hovered and selected table rows, mix secondary
    ink with 20% primary for metadata so it keeps at least 4.5∶1 contrast.
  - A thread's header starts the mark 20px in, on the transcript's and the
    composer's own edge at ordinary widths, and ends with the thread's own
    controls 8px before its end (see
    [Workspace: Shell grid and thread header](docs/design/workspace-presentation.md#shell-grid-and-thread-header)).
  - A tile's blocks keep 12px between them, including the blocks a component
    nests inside one block.

### Settings page

The kit is `settings/primitives.tsx`; contents are in
[Settings](docs/design/settings.md).

- **Header**: the `h1` in the page title role; at most one line of 12px
  secondary description at full width, which wraps in a narrow window and is
  never cut. The header is the same on every sub-tab and in every
  load state: a page with sub-tabs (Skills & connectors) draws its tabs in
  one strip under the header, and the views below take no actions of their
  own. Content that loads reserves its space (`SettingsSkeletonRows`, rows at a
  Settings row's height); a command's raw output is a `SettingsOutputWell`,
  collapsed, 160px tall and scrollable.
- **Parts**: a page read in several parts has them as `OctantTabs` under its
  description, 12px from it, the first word on the text's edge
  (`.settings-view__parts`). A long page's own tabs (`SettingsPageTabs`) stand in
  the same place and look the same; every tab stays mounted and a link opens the
  one that holds its row.
- **On this page**: a page of four sections or more that is taller than its
  window lists them in the margin beside the column, 13px in the meta ink
  with the section in view in the strong ink: the last one whose heading has
  come into the window's upper third (near the foot, the last sections
  take their turns and the bottom marks the last, and a followed link marks its
  own section, 2026-12-28), drawn only where Settings is 1480px
  wide or more. It has no fill, no line and no slot in the column, so it never
  moves the page. A narrower Settings has none.
- **Section**: a heading (15/600 primary, so it never reads as the 13px
  secondary description under it), an optional note of at most two lines, one
  hairline, then rows on the page's own ground with their text on the heading's
  left edge and a hairline between them. No fill, no outline and no inset: a grey
  box round every group gave none of them meaning
  ([Settings](docs/design/settings.md#settings-page-layout)). `boxed`
  (`--oct-radius-md`, `--oct-settings-card-fill`, one hairline, everything 16px
  in) is for what is not a list of plain rows: a live preview, the Thread rows
  editor, a setup card, a destructive group, and the one composed group of a page
  with nothing on it. What a section says
  about itself (a load, the answer to an action, a line of
  reference) and a fold between two row lists take the rows' edges too, never
  an indent of their own; a section's
  description and a row's sentence run the column's full width. A notice about
  the section is `OctantAlert` at the group's width. A
  section's badge ("Experimental") follows its title, as a row's badge
  follows the row's label.
- **Empty and held back**: an empty list or
  state is one line (`SettingsEmptyRow`) as the first row of its own section, under
  the section's hairline like any row, in
  the secondary ink at the row label's size, with the action that changes it at
  the row's end. It is never a sentence floating under the section's note, a
  title over a hint or a box; in a fold that holds no rows it stands on the
  fold's content edge. A whole page with nothing on it is one boxed group
  (`SettingsEmptyPage`): a mark (or the marks of the services it can hold), a
  title, one sentence and one button, since sections that each say "nothing yet" say one thing four times.
- **State words** (`SettingsStateWord`): the [status mark](#statusmark) and its
  word at the row's end or under its label, never a chip beside a button, which
  read as a second button. A ticked circle for what works, an amber mark and word
  for what needs the person, a red one for what failed; what is off, not
  installed or not looked for is a word alone in the secondary ink. A state that is what the person expects
  (Installed, beside a list of installed things) is left out.
- **Row**: at least 52px, 12px above and under at the comfortable density (the
  Density table gives the other two; 16px at the sides in a box), label 14px, detail 13px, control at
  the trailing edge at 28px (`--oct-settings-control-height`), its text 13px
  (`--oct-text-detail`) on every page, a field, a select and a button alike. A
  select is bordered and 180px wide (`--oct-settings-control`), so a group's
  selects share one left edge; sized to its text, "Off" was 58px beside 180px
  selects. A model chooser, in the select's paint with its value at the left,
  is 288px on every page, since a model's name does not fit 180 and sized to
  its text each ended at its own x. A slider's track is 180px with its
  readout in a fixed slot after it, so tracks end on one edge (a readout with
  its unit as a word, "16 shades", widens every slot of its group, whose
  readouts then start at their tracks). A select's
  list is as wide as the select; a model chooser opens the model picker, whose
  frame starts at the chooser's left edge. Every button in a row stands at
  28px, whatever size it asks for. A field's problem is said under that field
  (`OctantFieldError`, the field `aria-invalid`), never under the section's
  last row (`SettingRow`'s `problem` sits under the control, ending on its
  edge), and it goes as soon as the value is valid. A change a row could not
  save is said in the same place, under the row that made it. A row that matters only while the row above it is on
  (`dependent`) stands one step in and reads in the secondary ink while that
  row is off, a switch of it that is on drawn as the off switch with its knob
  kept at the on side (only dimmed, it looked like an on switch in a window
  behind another). A folded
  section's title reads at the row label's size and regular weight, as every
  other fold's does, and its head takes the row hover wash over its whole
  rail, as a row a person presses does. A compact row is
  36px (44px in Spacious), one line, and a name that opens its detail reads as the name, with no
  fill until the pointer is on it. A name that is the fact itself, such as a path
  a person added, wraps, and the state beside it stays whole (2026-12-28). A row with no detail keeps no empty second
  line: its label stands on the middle of the control beside it. The detail is one sentence of about 70 characters, which fits one
  line beside the control, and only where the label and the control do not already say
  it. What the row has to say beyond it (a further fact with a consequence for the
  person: an exception, the rest of a safety condition, never the mechanism) waits
  behind the **details mark**: the 16px info glyph in meta ink at the end of the
  sentence's last line, named "More about" the row (maintainer decision, 2026-12-27).
  It opens below the sentence and moves nothing beside it. As a chevron and the word
  More it stood on every other row and read before the setting did. An action with its sentence, such as
  Restore or Export my data, is such a row with its button at the trailing
  edge, never a card that holds the button alone. A value control (a stepper, a select)
  whose setting has a default names it beside the control in meta ink,
  "Default 8", once the value differs; while the value is the default the note
  takes no room (kept at its width, an unseen note narrowed every sentence on
  Limits). In narrow Appearance rows the
  note reserves a line below the choices instead. A switch needs no
  default note. Its sentence says what on does.
- **Per-account choices**: a rule that can differ per provider account
  (Compaction) keeps its default as the page's row and lists the accounts as
  Settings fold rows under **Each account**, each saying "Uses the defaults" or
  how many own choices it keeps at the row's end; opening one shows one row per
  rule that applies to its runtime, its sentence naming the default it follows
  ("Default: Never.") and its select led by "Use default" (named in the select,
  "Use default (Provider decides)" needed a 288px select beside the page's 180). A grid of every account by every rule is not used, and a
  filled pill per account read as a second fold look.
- **Review flows**: a flow is one block of the section's group at the rows'
  own inset, 12px above and below, divided from the next by the group's hairline: its name at
  the row label's size, **Default** as a row's badge, its "when" line in the
  secondary ink, a **More actions** menu at the trailing edge, then the strip
  of its stages. A stage is a box 44px tall (the two-line row) and as wide as its lines
  need, from 168px to 240px, with the boxes of one step at one width,
  12px sides, `--oct-radius-sm`, one `--oct-hairline-strong` edge and no fill:
  the stage's name (`--oct-text-detail`, medium) over what does it
  (`--oct-type-meta`, secondary: the main model's provider mark at 12px, its
  name, its reasoning level in the meta ink), each line cut with an ellipsis
  at the box's width. The edge is a `border`, since the keyboard's focus ring
  is the `outline`. Build takes `--oct-fill-4` so the work reads apart from
  its checks (a 2% fill could not be told from no fill). A check the lead thread does itself has a dashed edge and reads "By
  the lead thread". The pointer's wash is `--oct-wash-hover`
  (`--oct-fill-2` over Build), and the opened box is selected with
  `--oct-wash-selected` and keeps its edge. Steps follow one another with a
  16px chevron in the meta ink, 8px either side, at the middle of the step's
  first box; the stages of one step stack in one column 4px apart. **Add
  stage** ends the strip as a 28px secondary button. The strip wraps onto
  further lines 8px apart and never scrolls sideways; a wrapped line begins
  with its chevron. The opened stage follows its strip under a hairline with
  no fill of its own: its fields, the role's models as Model roles draws
  them, then its actions as 28px secondary buttons with **Close** at the
  trailing edge. Checks outside the flows are a second group that opens with
  its label and one sentence; each check is a stage box with its "when" line
  beside it.
- **Long pages**: long lists draw as compact rows (the name opening the row's
  detail of paths, permissions and secondary actions, a short state in the
  meta ink, the one main control trailing), and only reference or empty
  sections fold. A folding label is a button with `aria-expanded`, and the
  closed line says what it holds. What is on, trusted, protected or allowed
  stays readable closed, and a section holding a remembered approval, refusal
  or removed protection opens by itself. Search and deep links open the fold
  holding their row and focus it (maintainer request, 2026-11-11).
- **Top row**: the row over the page is as tall as a pane's header and holds
  only the Saved mark, with no rule under it and no close: Settings is a page,
  and Escape, the window's Back or any other place leaves it. Where a page has
  replaced the list, **Back to Settings** (a ghost arrow) stands before the title.
- **Rhythm**: a 24px gutter, 20px at a phone's width, 24px between sections, 48px
  under the last, 12px under a label and under a note.
- **Actions**: the secondary button; a page's one main action may be primary (a
  setup card's, never an Add in a list); extras ghost; destructive rows last, in their own group. No outline buttons. What
  adds to a list is secondary and the list's last row (`SettingsAddRow`, or
  `SettingsAddField` with its field), and the empty row's own action while the
  list is empty: at a section's head it stood away from what it changes and,
  solid, it was the loudest thing on a page already set up. What is on or off is
  a switch, except where on is a review the person goes through first (enabling a
  Browser extension in a profile). A form's **Save** is off until something in it
  has changed, so a Save that can be pressed always has something to save.
- **The list of pages**: 16px icons on 28px rows; the open page takes
  `--oct-wash-selected`, never the theme's selection hue.
- **Buttons**: an action with words is a button with a fill at rest
  (`secondary`, or `ghost` resting on `--oct-fill-4` inside Settings); never
  bare text. Only an action standing in a sentence is text (`variant="link"`):
  the foreground ink, an underline when pointed at, never the accent. A
  hyperlink in reading text is not a button; see
  [Transcript rows](#transcript-rows).
- **Grounds**: the navigation stands on the sidebar's ground and the page on the
  page's, with one pane line between them, both opaque under Glass too; a boxed
  group is ink 2%.

### Dialogs and sheets

Every dialog is `OctantDialog`: 20px inset, the dialog title role, answers in
one row at the trailing edge (the dismissing answer outlined first, the acting
answer filled last, both 32px with 12px of padding: one step over a control in
a page's row, since they are what the dialog is for), at one of [three widths](#octantdialog). Dialog families each drew their own title and
footer, so titles stood at three heights and answers at three; one title
block and one footer now serve them all, and `ui:check` names a dialog that
draws neither the shared header nor a recorded reason (the panel inside draws
it, a search field leads, a picture fills it):

- **Title block** (`OctantDialogHeader`). The title role 20px from the
  popup's top and leading edge, then at most one line in the detail role
  (14px, secondary) saying what the dialog is for, 8px above the body. Every
  dialog with a title uses it; no family draws a heading of its own.
- **Close mark.** A dialog whose footer holds a dismissing answer (Cancel,
  Close) has no close mark: a second way out in the corner was one too many.
  A dialog with no answers has one, the 28px ghost icon button named Close at
  the end of the title's line, its glyph on the content's trailing edge.
- **Footer** (`OctantDialogFooter`). The answers' one row, 16px under the
  body, with no rule over it. A dialog longer than the window scrolls behind
  its answers: they keep the foot on the dialog's own ground, and a hairline
  stands over them only while there is something behind them to scroll to
  (`styles/dock.css`), so a dialog that fits draws no bar. Its leading edge holds the one line that
  says why the acting answer is held back, in the detail role, with the
  answer's `aria-describedby` on it; nothing else in the dialog says it. Under
  480px that edge takes a row of its own, so the answers stay side by side.
- **Height.** A dialog is as tall as its content. A dialog with steps keeps
  one width and its tallest step's height, and one whose list changes while the person
  types keeps one height, with its "No <things> match." line and a Clear
  search link where the first row would be: a dialog that shrank under the
  pointer moved its answers away from the press.
- **What is wrong.** A wrong or missing value gets one red line under its own
  field (`OctantFieldError`, with the field's `aria-invalid`, whose red edge
  holds while the person types in it), shown when the
  person leaves the field or presses the acting answer (at once for a
  character the value can never hold, such as a space in a branch name) and
  gone as soon as the value is valid. A required field the person has not
  typed in stays quiet when left: the line it added moved the centred dialog
  under the pointer, so the press that left the field missed its target; the
  footer's held reason already says what is missing. A grey note, a red card or silence is
  not a field's error. A paragraph in a dialog fills the dialog's
  width (`text-wrap: wrap` over the page's `pretty`): balanced breaks left a
  short last line under a wider list or field and read as ragged. A dialog that draws to its edges sets its inset
  with one class. Every dialog stands on one ground and dims the page the same
  way:

- **Ground.** The float (`--octant-float`), solid in the desktop app, with the
  strong hairline and the dialog shadow; no family paints its own.
- **Fields.** One fill: the shared field (`oct-field`, ink 4% with the
  hairline, a step up on hover, the input edge on focus over the same wash).
  A white field with a border on a white dialog is not used; a feature's raw
  input in a dialog takes `OctantInput` or the same paint, and a chooser that
  is a button (a folder to pick) wears `oct-field` too.
- **Backdrop.** Modal dialogs dim the page with the scrim, wherever they open
  (see [OctantDialog](#octantdialog)); a dialog over a dialog adds none.
- **Held answer.** An acting answer that cannot be given yet is the quiet
  disabled primary (see [OctantButton](#octantbutton-and-octanticonbutton)),
  never a dimmed ink slab, with the reason at the footer's leading edge. A sheet is for a page-sized surface with the app live behind it;
  a non-modal glass panel anchored in its surface (Zen) stays a panel. Dialogs and
  sheets share `--oct-z-floating`; popups stand above them.

### Toasts and notices

- **Inline notices** are `OctantAlert`; a raw `role="alert"` or `role="dialog"`
  in feature source fails `ui:check` unless recorded (the recipe owners,
  `OctantAlert`, `OctantToast`, `OctantApprovalCard`, `FieldError` and
  `OctantEmpty`, set the role themselves).
- **Product notices** are `OctantToast`, in one stack at the top centre of the
  window, under the window row (maintainer request, 2026-12-10), at most 420px
  wide, and in a window 680px or narrower as wide as the window less 12px a
  side. It floats
  over the window; it is not a bar. At the bottom a notice covers the
  composer, and in the trailing corner it covered Environment. The stack holds
  what belongs to the app or the window and is not about one thread: an
  update, a failed open, a link's prompt, a restart or an access change on the
  host. A failure from a part that loads on first use and a failed Open in
  also say so here, through the window's notice, each with its own title and
  tone, never a shared heading (`couldNot`, `couldNotLoadNotice`). A page's own
  failure leaves with the page: kept, it followed the person over pages it had
  nothing to do with. The guided tour's card keeps clear of a notice, and the
  window row and a page head's controls stay uncovered.
- **Ask or undo.** An act that is held or reversed on this computer runs at once
  and offers **Undo** for five seconds (Archive, Settle, Snooze, Reset theme,
  Reset all shortcuts). Archiving the thread in front shows no toast: its
  composer's pill says it is archived and offers **Restore**. An act that cannot
  be taken back asks first: something erased, a run or a process ended, a device
  or an account cut off, or anything sent to another service. A confirm that says
  the act can be undone is the wrong one of the two, with one exception:
  **Archive Project** takes every thread of the Project along, so it asks with
  their number and offers Undo as well.
- **Host notices** (a failed host restart, a thread that could not be opened
  from the menu bar) stay in that stack until the person dismisses them: they
  are kept apart from the window's single notice slot, so the next notice never
  replaces one before it is read, at most three are held, and a newer one
  pushes the oldest out.
- **Notices about the computer** (it restarted, it is short of memory) wait out
  of sight while a dialog or a sheet is open and stand again once it closes. Over
  a dialog they covered the question the person was answering. A notice that
  answers what the person just did stays where it is.
- **Thread notices** go with their thread (maintainer request, 2026-12-10): what
  happened in the thread the person is looking at (a link that opened outside
  Octant, a terminal that could not be stopped, a failed command, the Reply
  detail change) is said by that thread's composer: in [its
  pill](#the-composers-pill) or, when it passes by itself, on the quiet line,
  in the one tone set (neutral, warning, danger). The same news about a thread
  that is not in front is a toast. The cards that ask are a separate, locked
  family ([Cards above the composer](#cards-above-the-composer)).
- **The offer to compact on return** is such a message, neutral, announced as a
  status: when the person comes back to a Claude Code thread whose prompt
  cache has probably expired, the pill reads "Cache expired. Your next message
  compacts the thread first, which makes it and the ones after it cheaper." with
  the other choice as its one button (**Keep full history**, then **Compact
  first**). It is not a card that asks: a choice is already made, nothing waits
  on the person, and Send applies it. When the compaction is refused or fails,
  the pill turns warning, "Not compacted", and says why and that the message
  went with the full history. Its rules and the Settings row that
  turns it off (Compaction → **Compact Claude threads after a
  break**, also per account) are in [Automatic compaction](docs/design/automatic-compaction.md#claude-prompt-cache).
- **Questions about the whole app**, such as the quit confirmation, are an
  `OctantConfirmDialog` centred in the window the person is using, never a
  native sheet (maintainer request, 2026-12-10). The native dialog is only the
  fallback when no window can show it
  ([host lifecycle](docs/design/host-lifecycle.md)).
- **Field errors** stay by their field; a warning to review stays inline.
- **A lost connection to this computer's host** is one row at the
  foot of the workspace ("Can't reach this computer", with **Retry now**),
  however many panes are open (maintainer request, 2026-12-10); it is part of
  the layout, so it covers neither the thread nor a native Browser page. The thread panes dim and stay as
  interactive as they were, and other surfaces dim rather than repeat it.
  When the host answers it says "Reconnected" for a moment. Only a thread on
  another computer says its own loss, in its composer's pill, with
  Retry in Chat, Code and Work alike; a pane drawn with no window around it (the remote
  browser client) is not dimmed. The wording is in
  [Thread view](docs/design/thread-view.md#when-the-host-is-out-of-reach).
- **Panel layout.** A dock tool is a column of blocks that never overlap at any
  width from 320px up. A block keeps its own height or scrolls inside itself (a
  pane's flex child with a set `min-height` shrinks below its content, so every
  non-scrolling block is `flex: none`). A header row is flex with `min-width: 0`:
  the title ellipsises and the controls wrap to a line of their own; a status
  sentence is a full-width line under the title in the meta ink. One left edge,
  the panel's 12px inset; no centred text block; a section heading is the
  section-label role; buttons are the standard secondary or ghost recipes.
  A tool's empty state is the shared state centred across the panel: a 16px
  mark, the title and a meta-ink sentence, with at most one button under them
  (Run and debug's state with no debugger also offers **Check again**, see
  [Debugger](docs/design/debugger.md)),
  the title on the panel's middle line whatever header the tool draws above it,
  so moving between tools never moves the line. Why: centred in what each
  header left, the titles stood at a different height in every tool. Side
  Chat's first state, drawn by the chat transcript, takes the same line
  (`dockModules/side-chat-dock.css`).
  A tool that cannot show anything for this thread or in this window is one
  state in every tool, drawn by `shell/ToolUnavailable.tsx`: the tool's own
  mark, **<Tool> can't open here** (or what is missing, where that says more), one
  plain reason, and at most one action that helps. It is all the pane shows. No
  bar, field or status dot that cannot work stands over it, and a host's own
  sentence about authority is translated, never shown. Decisions with nothing
  to decide is not such a state; it is an empty list and says so. A loading
  line stays at the top inset, where the content it stands in for begins.
  Every tool that reads the thread's checkout (Files, Terminal, Review, Tests,
  Run and debug) draws one state when it cannot: **This checkout can't be
  read**, the reason in one sentence, and one action, **Try again** where
  reading again can help (Files, Review, Run and debug) and **Use the
  Project's checkout** where the checkout is out of reach and only moving the
  thread helps (Terminal, Tests). `code/CheckoutUnreadable.tsx` draws it with
  the same shared state. Why:
  four titles and three kinds of action said one fact four ways.
  `styles/panels.css` and `styles/dock.css` hold these rules and a contract
  test pins them.
- Use Badge for status labels, Empty for empty states, Skeleton for loading; add
  no other toast package.

### Cards above the composer

Every card that asks the person something stands in one stack above the
composer in Chat, Work and Code: a permission, a question or questionnaire, an
input, a sign-in and a proposal or offer are one family, drawn on
`OctantApprovalCard` or its parts, in one stack (`PendingRequests` on
`AskStack`). These cards share one surface and stand above the
composer (maintainer decisions, 2026-12-04 and 2026-12-08). No card and no dialog is
ever drawn inside the composer
(maintainer decision, 2026-12-03); what the composer keeps (the Agents tray, a
harness lead's steering notes) asks nothing. What the composer has to say
stands in [its pill](#the-composers-pill), outside the stack, because it asks
nothing either.

**The look is locked** (maintainer decision, 2026-12-26: the whole family was drawn
again with the rest of the window, and that drawing is what is locked, the question
card's calmer whites included, 2026-12-29). Every kind
uses this same surface.
Changing the fill, edge, corners, kind, layout, answer treatment or distance
above the composer requires a specific maintainer request. A general polish pass or redesign leaves these
rules intact. If the lock in `visualLanguageContract.test.ts` blocks a change,
stop and ask as [AGENTS.md](AGENTS.md#building-within-the-product-rules) requires.

- **Stack.** Show one complete decision at a time, 24px above the composer's
  box and centred over it; folded, its line stands 8px above. The stack uses at
  most 60% of the pane height. Its padding is the room the card's shadow fades
  out in, 16px at each side (what the pane leaves beside the composer when that
  is less) and 32px under it over a composer, taken back so it never moves or
  resizes the card. The line casts none and has 16px under it. Long commands,
  options and fields scroll between the question
  and its answers. If the pane cannot hold even those fixed rows, the whole
  decision scrolls together. An empty stack takes no room. On Zen's desk, where a
  thread's card can be lower than its request, the request has the whole card, and
  one line that opens the thread where that is too low for its answers
  ([Zen](docs/design/workspace-presentation.md#zen), 2026-12-28).
- **Width.** The card is always narrower than the composer and centred over it:
  `--oct-foot-width`, `min(100% - 32px, 50% + 240px)` of the composer's own width
  (maintainer decisions, 2026-12-23, 2026-12-26 and 2026-12-27). That is 640px
  over an 800px composer, 600 over 720 and 560 over 640, and in a narrow pane it
  keeps 16px inside the composer at each side. It is one expression in one
  place, it follows the pane and never the window, and it has no breakpoint. The
  folded line and the composer's pill take it as their widest, and every other
  card that stands between the transcript and the composer takes it as its
  width: a suggested next step, a canvas, a picture, a capture and a clip. No
  card at a thread's foot has the composer's width. The menus that `/` and `@`
  open belong to the box and are as wide as it.
- **Fold.** A chevron at the head's trailing edge, after the arrows, folds the
  request to one line (maintainer decision, 2026-12-23). The line is the pill
  in the card's place: the kind's glyph and name in the quiet ink, the question
  in the strong ink cut at its end (still the question while the person writes
  why they decline, 2026-12-29), **Waiting for you**, the place ("2 of
  3") when more wait, and a chevron. The question's words have the room first:
  where they need it, **Waiting for you** leaves the line whole, never cut, and
  stays in the button's name. The whole line is one button that opens the
  card again on what the person had half written. Only the person folds it:
  Escape, a new request and an answer elsewhere never do. The line has no
  answer and no cross, so a folded request is still waiting, and the sidebar,
  the thread's header and Inbox keep saying that it needs the person. More requests
  change the count, which is said aloud, and the line stays folded. The card is
  open again whenever the thread is opened again. The note field folds away with
  the card and keeps what is written in it, so one line is left, and the queue
  is the composer's pill again. The line stands 8px above what is under it, the
  box or the queue's pill, and 24px under the transcript, as every pill there
  does (maintainer decision, 2026-12-25: at the card's 24px it stood apart from
  the other pills). Folding and opening never move the composer, and passing
  progress goes above the line as above any pill. Folding moves the keyboard to
  the line, and opening moves it to the card's head, never to an answer.
- **Navigation.** Start with the first card in document order. A provider's
  approvals and questions come before Browser requests, sign-ins, tool
  approvals, proposals and offers, followed by the pane's own requests from
  leads, workers and children. Earlier insertions keep the current request
  selected. When it settles, show the next request at its position or the
  preceding one at the end. Keep other cards mounted with their drafts,
  hidden from view, keyboard navigation and assistive technology.
- **Material.** Use opaque `--octant-decision-surface` over every background,
  `--oct-radius-lg` (16px), one quiet `--oct-hairline` inset inside the edge
  and the shared `--octant-shadow-card-float` lift. The writing field below
  can still be translucent. The colours of its answers, lines and quiet ink are
  pinned to the theme's own roles (`--octant-ask-theme-*`), so the step the page
  takes off them never moves them. The decision has no blur, coloured rail, tinted
  badge or banded footer. It enters with a fade and 4px rise over
  `--oct-motion-base`, disabled under reduced motion. Increased contrast
  draws the strong border and forced colours draw a `CanvasText` edge. Both
  clear the shadow. Canvas forms keep the page's card fill and hairline,
  `--oct-radius-md` and a 72ch limit. A Canvas export dialog draws these
  parts on its own surface without request navigation.
- **Head.** The first line is the question itself, 16px from the card's
  edges: the kind's 16px glyph, 8px, then the question at 16px in the
  strong ink. Where the well under it holds the call, the question is words
  alone ("Run this command?", "Change this file?", "Run this command outside
  the sandbox?") and never the call again (maintainer decision, 2026-12-30: the
  same command stood on the card twice). An agent's own title for the call
  stays, since it says more. The folded line has no well, so it still names the
  call. The glyph is the card's only colour, the held amber on a
  Permission (shield) and the accent on a Question (question mark), Input (speech
  bubble), Sign-in (key) and Proposal (sparkles); the kind's name is read by a screen
  reader and is not drawn, since the question says it. When several requests wait, put **Previous request**
  and **Next request** around a tabular count such as “1 of 3” at the trailing
  edge. Disable each control at its end. Who asks (a child's task, connection,
  model and folder) is one meta line under the question, cut at its end with the whole
  in its tooltip. A screen reader hears “1 of 3 waiting
  on you”, distinct from progress within a questionnaire. The stack is a
  group named **Waiting on you** in each pane.
- **Reason.** One line under the question, on its left edge, at the
  row label size in the secondary ink, followed by the
  well, fields or options 12px below.
- **Well.** A command, path, script or proposed entry sits in one recessed
  `--octant-well`, whose darker fill is its edge, with `--oct-radius-sm` corners and
  8px by 12px padding. Monospace text wraps and stays selectable. Commands
  and scripts have a fixed trailing Copy icon button in its own column. It
  copies the full text even when folded after three lines. Show all expands
  the text and Show less folds it again.
- **Foot.** Keep the same surface without a rule, 16px after the content
  and from the edges. Only show context the request carries, such as a
  child's run, connection and folder, a worker's name with Open worker, a
  sign-in's privacy line with Keep for, or who receives a secret answer.
- **Tail.** In a thread, the composer lends the shown card its note field
  (a running lead's notes) and the message queue's folded line: they are the
  card's last rows under the answers, 16px apart from them and 8px apart from
  each other, and leave with the card. A row with nothing to say takes no room,
  and with none there is no tail (maintainer decision, 2026-12-30: a lead with
  no notes left an empty strip under the answers) (maintainer decision, 2026-12-18: card,
  note field, queue line and composer were four blocks at the foot of a
  thread; now there are two). The queue with no card is
  [a pill above the composer](#the-composers-pill). In the card its line opens and folds the messages with one quiet (ghost)
  button at 28px, **Show** or **Hide** after a chevron that
  turns with the fold, named "Show queued messages" or "Hide queued
  messages" and saying whether it is expanded; **Pause queue** in that line
  takes the same 28px, so the line is one height. Open, the messages scroll
  inside a height of their own, about three one-line messages with their
  Send now row (17rem) and less in a short window (60% of the window less
  23rem, at least 5rem), so the card neither scrolls nor squeezes the
  request; the edge they scroll past fades (maintainer decision, 2026-12-21: a 24px button of bare
  grey text read as a label, and opening two messages took the card from
  229px to 420px, which moved the request up the thread).
- **Answers.** One button family: full buttons at least 32px tall, 8px
  apart, one shape in three ranks (maintainer decision, 2026-12-26). The way out
  (Deny, Back) is a ghost at the start, a longer-lived grant has the quiet fill,
  and the one answer that proceeds is the accent, last. Deny stands at the start on a permission without other context.
  Name a longer-lived grant's scope, even when no one-call answer exists.
  Only a one-call grant gets the accent for a tool call. An answer that
  cannot be given yet (Submit before a choice) takes the app's ordinary held
  look, the quiet wash with the secondary ink (maintainer decision,
  2026-12-18: a dark filled Submit was the heaviest thing on an unanswered
  card). Deny and Allow once are each at least 72px wide. When
  space is tight, pair them on the first row and give each longer choice
  its own row below. Let long labels wrap. Keep reading and Tab order stable
  at every width, with the way out first, further choices in their original
  order and the one-call answer last.
- **Focus and reading.** A new request never takes focus. Explicit navigation
  moves focus to the new card's head. Enter never grants access. Space
  activates the focused permission button. Enter in a written answer field
  keeps the form's submit behaviour, and a question's number keys 1–9 choose
  without sending. The card is a named group or its own form or section.
  Hide the glyph from assistive technology and put the well and fields ahead
  of the answers. Read errors aloud as they appear below the foot.

- **Question card** (maintainer request, 2026-11-29). Compact, so a set of
  questions does not fill the window. The title names the set; beside it, a
  set shown one at a time reads "Question 2 of 3" (so it is not read as the
  card's place) and a set shown all at once how many are answered. Shown all
  at once, every question also starts with its own place ("1 of 2"), before its
  short header, since the next one can lie below the edge the list scrolls at
  (maintainer decision, 2026-12-30). A
  question's short header and a limit on its choices are the UI face at the
  detail size in the secondary ink, never the code face; its prompt is the
  primary ink at 500. Each option is one row with a 10px corner and 8px inside it: the number key that picks it on a 20px tile, the words at the row label size,
  the description in the
  secondary ink at the detail size on the same line when it fits whole and
  under the words when not, and a check at the trailing edge once chosen. Rows have
  no border at rest; under the pointer
  `--oct-wash-hover`, pressed `--oct-wash-pressed`, chosen the accent as a 14% wash and
  a 60% rim, with the tile filled in the accent; on a row under the pointer or chosen the
  description takes the row's own ink, since the secondary ink read 4.4:1 and
  3.9:1 there on the dark float. Recommended is the secondary badge at the
  regular weight. The written answer and the comment wait behind a quieter row
  (**Other…**, **Anything to add?**) that opens a field on the words' edge,
  one line growing to about three. The question line ends in a 28px segmented
  switch of two icon segments (**One at a time**, **All at once**). Shown one
  at a time, the set's position stands at the foot's start as a count ("2/3",
  the detail role, tabular figures), then Dismiss, Back (quiet) and Next or
  Send answers at its end; Back and Next reach every question, and All at once
  shows them together (maintainer decision, 2026-12-20: a row of step dots
  read as a loading sign). The count is for the eye; a screen reader hears the
  head's "Question 2 of 3" and each step's announcement. A step does not animate, and the stacked list fades
  over 24px at the edge it continues past. Increased contrast draws the strong
  hairline round a chosen row; forced colours draw it in `Highlight`.
- **Phone layout** (maintainer request, 2026-12-15). The mobile card keeps
  this material and uses the phone's own controls. It is exactly as wide as
  the composer's box, and what a request leaves behind starts on the same
  edge (maintainer request, 2026-12-23: the card's own margin added to the
  transcript's, so it stood 16pt inside the composer on each side). Put the
  request arrows and count in the selected card's head. Give a question's
  prompt the strongest type and show its context once. Use one question
  counter that opens a list of steps, with **Show all** alongside. The last
  step offers **Add a comment** when supported. While writing an answer,
  make room for the prompt, field and next action by folding the choices and
  temporarily hiding the message composer. Fit the visible buttons to their
  labels, with a minimum face height of 32pt on iOS and 36dp on Android.
  Keep 44pt and 48dp touch targets respectively and wrap as text grows. A
  simple permission pairs **Deny** and **Allow once** when they fit. With
  more choices, keep the reading order above and give each its own row. See
  [Phone questions and approvals](docs/design/thread-view.md#plan-access-asks).
- **Once answered.** A sign-in leaves one quiet line at the end of the
  conversation (Saved securely, Declined) until its turn ends; an answered
  question leaves its summary in the transcript.

### The composer's pill

Everything a composer has to say about its thread or about sending is one line
in one place (maintainer decision, 2026-12-23). It asks nothing, so it is never
in the stack of cards, and nothing at a thread's foot is a second card.

- **Shape.** One shape for every one-line thing at a thread's foot, the folded
  request among them (`.thread-pill`): 30px high with round ends, the card's fill
  (`--octant-card`), one `--oct-hairline`, no shadow and no
  blur. It is centred, as wide as its words and never wider than
  `--oct-foot-width`; the words are cut at their end. Increased contrast draws
  the strong border and forced colours a `CanvasText` edge. It enters with a
  fade and a 4px rise over `--oct-motion-base`, none under reduced motion.
- **Place.** One slot inside the composer's frame, 8px above the box. On New
  thread it is 4px under the line below the box, so neither moves. A
  thread that is only read has the same pill at its foot, with no composer. An
  empty slot takes no room.
- **What it shows.** The most serious message: why Send is held before
  anything else, then a failure, a warning and a fact. "+2"
  counts the ones behind it. When a worse message waits behind a held Send, the
  count wears that tone's glyph.
- **Words.** The first words, at weight 500 in the strong ink, name what
  happened to what ("Couldn't attach forecast.mov"), never a bare "Error". The
  reason follows on the same line in the secondary ink. The tone is the 16px
  glyph's ink and nothing else.
- **Controls.** At most one safe action, a cross where the message may be put
  away, and a chevron when there is more to read or do. They are 22px high and
  round inside the pill's end, with a 44px target for a finger. The chevron
  points to where the messages open, up over the box and down under a start
  screen's, and the other way while they stand open. The cross puts
  away the message the pill shows; in the popover each message has its own
  **Dismiss**. In a composer narrower than 440px the words come before the
  action: where both do not fit, the action stands only in the popover.
- **The popover** holds every message in full with all it offers, the shown one
  first, in an ordinary popover at the pill's trailing edge. Nothing opens in
  place, so the box never moves for a second message. An answer that grants
  access (allow for this session, trust this folder) stands only there, under
  the whole text, and opening the popover never puts the keyboard on it.
- **Aloud.** Each message is announced once, when it comes, as an alert or a
  status. One behind the count stays in the page for assistive technology, and
  the prompt's description names them all. A failure the conversation tells
  instead of the pill is still announced once, as it comes.

- **What the thread has in hand** (`.composer-pills`; maintainer decision,
  2026-12-26). Short pills stand side by side over the box, 8px apart, centred, no
  wider together than `--oct-foot-width`, and wrap: a coordinator's workers that work
  or wait for the person, the agents a running turn started
  with how long the first has run, how far down its task list the thread is ("2 of 5"
  with a small track), what an idle thread waits on, and the queue. Each is one button
  that opens its list in a popover above it, under a head that names the list and
  counts it: an agent's row is the Agents tool's own (`AgentListRow`), with the
  three that finished last under those at work, and opens that agent, and a worker's
  row is drawn the same with its state's mark. **Open in
  side panel** and **Stop all** stand at the foot; Stop all asks once more in the
  foot itself, with Cancel focused, and never as a dialog over the popover. A pill whose
  work is over leaves. Nothing is answered here, so nothing here is a card. A pill
  takes the warning ink and the shield only while an agent or a worker in its list
  waits for the person, whose answer stands elsewhere.
- **The queue's pill.** Messages waiting for the thread's next turn are one of those
  pills. It has a clock and how many wait in the strong ink. A held queue says why instead, with a warning triangle and one
  **Resume**, which stays on the pill at every width; a queue the person
  stopped keeps the clock. Pressing the pill opens every message
  in full with its controls in a popover over the page, so the box stands still
  for a queue of any length
  ([thread view](docs/design/thread-view.md#message-queue-and-stop)).
- **The note's pill.** While a harness lead works, the field for a note to it is
  a pill of its own, 8px above the queue's pill or whatever stands next
  (maintainer decision, 2026-12-25: a grey field at the composer's width read as
  a second box to write in). At rest it is a note's glyph and the hint in the
  quiet ink, as wide as those words. While it has the keyboard or holds text it
  takes the whole `--oct-foot-width`, so the words never slide as they are typed.
  The field has no frame of its own: the pill's line steps up to the focus edge
  while the keyboard is in it, and is 2px of `Highlight` under forced colours.
  **Send note** stands in the pill's end only while something is written or on
  its way, and Enter sends it. After either the keyboard is in the field. A
  finger has 44px of the field. Notes already given, and **Discard unsent
  notes**, stand centred in its place or over it. Passing progress goes above
  this pill too, and is only announced where notes given stand there. While a
  card asks, the field is a row of that card
  ([Cards above the composer](#cards-above-the-composer)).

Where a message goes:

| What happened                                                         | Where it is said                      |
| --------------------------------------------------------------------- | ------------------------------------- |
| Send is held, or a send was refused before a turn began               | The pill                              |
| An act in this thread failed, or this thread needs the person first   | The pill                              |
| Progress and news that pass by themselves (Reconnected, a note given) | The quiet line above the box          |
| A turn failed                                                         | The transcript, where the turn stands |
| The app, the window, or a thread that is not in front                 | A toast                               |
| A part of a card or panel failed                                      | In that card or panel                 |

A send that comes back refused often leaves a failed turn that carries the
reason. Once that turn stands in the conversation the pill does not say it
again, and a Code thread reads the turn first, so the pill does not show for a
moment before it. Told there it stays told, also when another turn starts or that
turn is rewound. Where no such turn stands (a refusal before a turn began, a lost
connection, a turn not read yet) the pill says it (maintainer decision,
2026-12-25).

### A dictation in the pill's place

While a composer's microphone runs, its own line stands in the slot, in the same
shape, and the message that waits comes back after it (maintainer decision,
2026-12-23). A message behind a recording would be read by nobody, and two pills
would be two answers to what is happening.

- **What it holds** (`.dictation-pill`): the [status dot](#octantstatusdot) in
  `danger`, never `live`, bars that follow how loud the microphone hears the
  person, the time in the secondary ink, and a cross that drops what was said.
  It is 22rem wide from start to end, or the column where that is narrower, so
  the cross stays under the pointer while the rest changes.
- **The bars** are the recording's own level, never a drawn wave: fifty 2px
  strokes on a 4px pitch, the newest at the end beside the time, a dot where it
  is quiet. A silent microphone draws a line of dots.
- **Words take the bars' place** where they say more: **Not hearing anything**
  after three seconds of silence, **Turning speech into text…** once it stops,
  and **Stop dictating first** for three seconds when a send is asked for. For
  the last 15 seconds of its two minutes the time counts down, "Stops in 0:14".
- **Reduced motion**, or a microphone whose level cannot be read, shows the
  microphone's glyph and **Recording** in place of the bars. The time still
  runs.
- **Aloud**: Recording, Not hearing anything, Turning speech into text, then
  "Added 12 words" or "Dictation cancelled". The bars and the running time are
  never announced.
- **A failure** ends it and is an ordinary message in the pill, with **Dismiss**.

### Empty, loading and whole-window states

`OctantEmpty` is the only empty state, and where it stands picks its layout:

| Where                                                  | Layout                                             | What it holds                                                                                                                                                    |
| ------------------------------------------------------ | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A page with nothing on it                              | `layout="line"` in `surface-page-empty`            | In the page's one empty box ([Page shell](#page-shell)): a 20px mark in the muted ink (optional), the title, one sentence in the detail role, at most one button |
| A list, column or section in a page with other content | `layout="line"`, `tone="lane"` if beside full ones | Where the rows would be, not centred in the page: the same parts, no mark beside full columns                                                                    |
| A state inside a pane or panel                         | card (the default), or a `state`                   | The card, or in a dock tool the one line at the inset (see Toasts and notices, Panel layout)                                                                     |
| The whole window                                       | `layout="page"` with a `state`                     | The dotted mark, the title, one line, the way back as a link                                                                                                     |
| A page for making things, with nothing made            | Start tiles (`.picture-tile`)                      | The title and one sentence at the page's top edge, then a tile for each thing that can be made: its drawing, its name, one line. Only Artifacts                  |

Every layout says one thing: a short title, one sentence, at most one action.
Start tiles are the exception (maintainer decision, 2026-12-23): there the
things to make are the page, and one button beside a blank page hid them.
A bare "No …" is not enough: the title says what is missing, and a sentence says
what will show there or an action starts the first one. The exceptions are a lane
beside full ones, a filter that matched nothing, which offers its way back, and a
line that names a lasting fact ("No messages yet" in a thread that is read only).
An eyebrow that repeats the page's or the panel's own title is left out.
The mark has one size per layout (20px on a page, 16px in a dock tool, the
24px tile on a card, 96px for the whole window), whatever glyph the page
hands in. A page's own empty markup, a second sentence or a second button is
not used. The one button of an empty line or a tool's empty state is 32px; a
no-match line's way back is a `link` button and keeps the link's own size, so
no page restyles it locally (a link padded to the 32px button read as neither).

- A destination still loading shows its outline (`SurfaceLoading`); the sheen
  stops under reduced motion. A list still loading under a header that is
  already drawn shows its rows in outline (`surface-loading__rows`), not a
  spinner in the middle of the page.
- A route or tool still loading is one quiet line on the page, never a card.
- A state inside a pane is `OctantEmpty`'s card layout.
- A new, empty Code thread is one composed start block, never a bare sentence
  over separate cards. It is aligned to the thread column's edges, so its left
  and right edges are the composer's, and it sits low in the column, resting
  above the composer. A 17/500 heading (the thread's title, else "Start this
  thread") has the one-line hint in the meta ink beneath it. Below is one quiet
  surface: the card fill, `--oct-radius-md`, one hairline, no shadow. It holds
  two groups separated by a hairline: "Set up this workspace", headed by the
  section label (`oct-section-label`), and one row, "Start from a template".
  The groups are list rows, not nested boxes: a 16px muted glyph on one shared
  icon column, the name at 14/500 in primary ink, a 13px description in the meta
  ink cut to one line, and a hairline between rows. A two-line row is 52px. The
  template row is one button with a trailing chevron and the `--oct-wash-hover`
  fill under the pointer. Its description names the templates on offer, and it
  opens a menu of them: each a glyph, a name and its one-line summary, and a
  template this machine cannot run disabled with "Needs ..., which is not on
  this machine" as its description. Choosing one names it on the row and opens
  the directory field under it; the same choice takes it back. Until
  2026-11-16 each template had a row of its own, so three rows, often two of
  them only saying what the machine lacks, were most of an empty thread's page
  (maintainer request). A preset row is one button too, with the same fill
  under the pointer: pressing anywhere on it applies the preset, and the word
  "Apply" in the meta ink on its first line says so. What it opens is a quiet
  12px meta line of tool glyphs and words (Overview, Browser, Side chat), never
  ids, which makes that row 72px. Until 2026-11-16 the row ended in a small
  outlined Apply button, one more shape on a page of rows and a small thing to
  hit (maintainer request). There is no accent, no tinted tile and no
  bold in the block. Nothing moves on hover, focus or load.
- A section with nothing in it inside a card (an Inbox list, an Environment
  card) is one line in the detail role with at most one button, never an
  `OctantEmpty` card inside the card.
- A state that is the whole window is `OctantEmpty`'s page layout
  (`layout="page"` with a `state`): centred, a 96px dot-grid
  mark in the primary ink, a title at `--oct-text-xl`, one secondary line, the
  way back as a `link` button in the ink.

### Transcript rows

What a thread shows is in [Thread view](docs/design/thread-view.md); the paint
of its rows is here.

- **Agent text** is bare prose at the transcript size, on the 1.6 reading
  leading in whole pixels (24px at Medium). A turn's quiet lines (a tool's or
  a step's disclosure line, "Worked for 6s", the time) are the meta size in the
  muted ink.
- **The person's message** is a bubble at the trailing edge, as wide as its
  text up to 80% or 620px: `--oct-radius-md`, 12 by 16px padding, ink 6% over the
  page and no hairline (ink 4% under glass, the strong border under
  increased contrast). The fill is all that sets it apart, so it is a step past a
  card's: 1.19:1 on the page in dark and 1.13:1 in light.
- **A message the person did not write** (`.sender-line`, [Thread
  view](docs/design/thread-view.md#messages-from-another-thread-or-agent)) is
  one line in the pill shape, 36px high: the card's fill, one solid hairline,
  no shadow. It is as wide as its words and never wider than what stands at the
  thread's foot, `--oct-foot-width` of the column, and stands at the left edge,
  as a reply does; one this thread's agent sent stands there too, in the same
  width. A 16px mark, the name at 13px and weight 500 in the strong ink, the
  first words in the muted ink, a 16px outside-content glyph and a 16px chevron.
  Where the name and the first words do not both fit, the name is cut first,
  down to two fifths of their room, and the words take the rest; words that need
  less leave it to the name (maintainer decision, 2026-12-25: a long title left
  a few words of the message). Opened, the line keeps its width, so the chevron
  stays under the pointer, and the name has the room the words gave up. The text
  follows at the transcript size over a 1px rule in the strong border at its
  leading edge, with no box. On a narrow or touch screen the line takes a 44px
  target round its 36px.
- **Tool calls** (`.turn-activity`) are one card per run of them (maintainer decision,
  2026-12-26): the card's fill with no hairline, `--oct-radius-md` and 4px inside it. A
  row is 34px on `--oct-radius-sm`: a 16px mark of what the tool does in the meta ink,
  its name at the detail size and medium weight, what it worked on in the quiet ink
  (a command in the mono face), and at the end how long it took. The mark is the
  spinner while the call runs, and a call that failed or waits says so in its state's
  tone, so a call that finishes swaps one glyph and moves nothing. The chevron keeps the
  last column and is drawn under the pointer, for the keyboard and while the row is
  open. Several finished calls fold to one row that counts them, with a small count for
  each kind.
- **The turn rail** ([Thread view](docs/design/thread-view.md#turn-rail)) is
  a column of 8px steps, 12px in from the pane's left edge. A mark is a 1px
  line 8px long in the meta ink at 60%, 16px and full strength under the
  pointer or keyboard focus, and the current turn's is 2px by 24px in the
  ink. Past 40% of the window's height the steps shrink to 4px, then the rail
  scrolls. Its preview is the floating card, 8px right of the rail and centred
  on the mark, at most 320px with 12px padding: the prompt in the ink at the
  body size, weight 500, on one line, and the reply in the meta ink, clamped to
  three 20px lines.
- **A thinking row** (`.thinking`) is a 12px meta summary over a 1px rule in
  the strong border at its leading edge, with 16px between rule and text; its
  body is 14px secondary ink.
- **Cards in a reply** (the files changed, a subagent, the finished receipt) are
  the tool calls' card: `--oct-radius-md`, the card colour and no hairline, as wide as
  the reading column like a code block (three widths in one column read as
  misaligned), 12px apart. The files changed are one 34px row that opens the list: the
  title, the checks that passed, the lines at the end and the chevron last, with Undo
  and Review standing over it. A count on one is a figure in the interface face
  with tabular digits, a path is mono. A request waiting on the
  person is not in the reply: it is a [card above the composer](#cards-above-the-composer).
- **Links in reading text** (a reply in Chat, Work and Code, a pull request's
  or issue's description and comments, a document) are one rule,
  `.reading-link` in `ui/inline-reference.css`: `--oct-link` (the host's blue;
  the ink under Mono), no underline at rest, underlined when pointed at or
  focused, with the app's focus ring. Under Mono, where no hue sets a link
  apart, it carries a faint underline at rest. The accent marks a choice and
  never a link. A file a reply cites reads as a link; cited as code it keeps
  its code chip, its text in the link colour.
- **A reference in reading text** (a pull request, a GitHub or Linear issue, a
  thread) is one recipe, `InlineReferenceFace` with `.inline-reference`:
  unboxed (no border, fill or ring at rest), a 16px glyph, the label in the
  ink at weight 500, on the text's baseline so it sits in the sentence. A state
  colours the issue or pull request glyph and number together. A tracker tag adds
  its state's word in the same ink, and a listed thread its state's glyph in
  the tone from the status table, and a pull request the person named in a
  message its state's glyph once this window holds the state. Pointed at or
  focused it takes the hover wash.
  Each kind keeps its own card and click. In the prompt the same item is a
  boxed chip, one unit for the caret.

### Lists and rows

Two row families share this section, each used the same way everywhere. A
**page row** (Inbox, Settings, a Project's thread list, an
automation card) has the row label (14/400) over a detail or meta line (13
secondary or 12 meta). A **list row** (the sidebar, the pull
request list, the work lists) has a 13/400 title over a 12px meta line, a state
glyph at its start, and sits under a group heading in the navigation group
role (12px muted, the count at the right edge). A part of a page is headed in
14/500 ([One list](#page-shell)) and a Settings section in 15/600; a heading inside a
card is the section label (14/600 secondary). An empty page or section is one line and at most one outline
button. Chips above a composer are 24px.

**Page table.** A page that lists things with several facts to compare down a column
(Artifacts, Automations, a Project's Workflows) draws them as one table, `surface-table` in
`styles/surface-table.css`, which those pages import so the window's first
paint does not carry it. A 32px head in the Meta role names the columns once, and
each row is a hairline rail on the head's own columns. The table has no box,
ground or border of its own: it stands on the page with plain rules, as the
Linear list and the thread lists do, since a white bordered box made it the one
list that looked unlike the others. The page sets
`--surface-table-columns`: the name column takes the room and the trailing
columns have fixed widths, so a status changing or a figure ticking changes a
cell's words and never moves a column. The head's words and the rows' stand on
the content's left edge, under the page's title and search, and the rail and
the wash reach 12px past it on both sides, as a list row's do: inset, four
tables of five started their words at an edge nothing else on the page had. A
table beside a card keeps that 12px clear of it, and one in a dock tool, which
has no title to line up with, ends its wash at the tool's padding. A row's name is the Row label over a
Meta line, each cut to one line, and a row is as tall as those two lines with
8px above and below. The button that opens a row
(`surface-table__open`) has no padding or border of its own, so its words
stand under the head's; where it spans several columns (`--cells`) it lays its
cells on the row's columns, and `--top` starts cells of one line and of two on
one line. In a narrow pane the page drops its least important columns first,
so the name keeps the room: Artifacts lets the edited time go at 800px. A page names its columns and draws its
cells; it never redraws the head, the rail, the hover or the open button.

The cells tables have in common are components in
`surface/SurfaceTableCells.tsx`, and a table draws no version of its own:

- `LeadingMark` is what leads a row, in one 20px column: the Project's mark, a
  provider's logo or the icon of a kind. It is there only where it tells rows
  apart, and it is decoration, since the row's words name what it shows.
- `StateCell` is the entry of the [state table](#colour-roles-and-surfaces) as
  its [mark and word](#statusmark), never a chip, and one quiet line under it only for what the word leaves out (what it
  waits for, or when it happened).
- `AgeCell` is how long ago ("4m ago") with the exact time on hover. `Age` is
  the same words inside a sentence.
- `EmptyCell` is a dash in the meta ink for a cell with nothing to report, with
  the reason in words for a screen reader. "Unavailable", "None" and a blank
  cell are not used.

Until 2026-11-25 the three pages each drew this by hand: three row heights, a
15px and a 14px label, and on Artifacts a name 9px right of its head, a 34px
search field and view switch beside the others' 28px, and underlined tabs
(maintainer request).

**A name keeps its room.** Text that follows a name on its line (a path, a
latest line) starts from no width and takes what the name leaves
(`flex: 1 1 0`). Letting it start from its own width with a large shrink factor
still takes a fraction of a pixel from the name, and an ellipsis needs a whole
letter's room: the Environment card showed "Octa…" beside 190px of path.

Rows are hairline rails, never cards. They reserve stable gutters for marks;
hover actions fade in over a slot already kept for them (a thread row's slot
holds its age; a section head's actions keep their width), so nothing beside
them moves when the pointer arrives. The row a list shows is `--oct-wash-selected`, the row under
the pointer `--oct-wash-hover`, no border.

### Tabs and segmented choices

`OctantTabs` is a flat rail with a selected fill; `OctantToggleGroup` is the
enclosed track. A tray segment is 24px inside 2px of padding, so every tray is
28px. Pane tabs are in [Workspace: Content tabs](docs/design/workspace-presentation.md#content-tabs).
Feature CSS may size these but never restore a local track, underline or
persistent active border. A tray and a ghost or outline
button's hover, expanded and pressed states are washes of the theme's own ink
over whatever they sit on (`--oct-tray`, `--oct-fill-4` 4% for a hover,
`--oct-fill-2` 8% for a press), never the control colour: a
tinted preset's control colour carries a hue its black or graphite surfaces do
not, and read as a different background beside them. On a dark theme the tray is
the 6% wash and the chosen segment the 14% one (`--oct-tray-thumb`). On a light
theme the tray is the 8% wash and the chosen segment a raised piece of the page:
its own white with one short shadow, since a darker grey on a grey read as
pressed and not as chosen. A chosen segment's words
are the primary ink on it, never the accent: accent marks a choice (a
check, a dot) and is not its text. _Why:_ the model picker's chosen reasoning
level was the accent ink and measured 3.21:1 on its wash on a dark float
(2026-11-28); the primary ink reads 8.36:1.

### Home with the drawn ground

A start screen (New thread, in its pane) stands on the
application ground; every other page covers it with the reading veil. Home
does too while it lists what waits, works or has finished. With
none of those the ground stands behind the page (maintainer decision, 2026-12-23) and
keeps clear of its words in one shape that follows them: from the top edge, under the
title and whatever pull requests or limits it still shows, and out softly below and
beside the last of them ([Behind a quiet Home](docs/design/application-ground.md#the-ground),
2026-12-28).

- **Layout**: on Home the title greets the person
  ([Start screen](docs/design/start-screen.md#home)). On New thread the question
  (the hero role) sits at the top of the column with the
  composer directly under it and the line of where and how the thread runs under
  that, and nothing else; the composer docks 12px above the pane's foot only once
  a thread exists. The column is
  `min(100% - var(--oct-thread-gutter), var(--oct-composer-width))`, starting
  `max(min(8vh, 64px), 34vh - 50px)` from the top, 24px between parts. The
  question keeps the room of two lines and stands on its foot, so a coordinator's
  note under it moves nothing below.
- **Where a ground shows.** Every ground shows behind the start screens by
  default (`scope: welcome`). A person may put it behind every page
  (`scope: everywhere`, which includes the sidebar); then every
  surface that shows text or information lies under the reading veil (the page's
  colour, as thin as the ground allows, edge to edge, with no band behind the text
  column), so the
  ground shows evenly through a conversation, Home, every page and Settings, more faintly
  through the sidebar,
  and only the start screens stay open on it. The Environment card lies on
  `--octant-float-glass`.
- **The grounds.**

  | Ground                 | What it draws                                                                                                                                                                                                                                              | Home readability                                                                                                                                                                                                                                                                                                                                                                                                                     |
  | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
  | ASCII field            | `A-Z a-z 0-9` in a 10px monospace face on 7 by 13px cells, primary ink at most 15%, only in drifting patches (smoothstep 0.52 to 0.82); three patterns every 20 seconds with a 4-second cross-fade; a click sends a ring, now and then a heart, through it | Behind start screens only, dims itself to a fifth (a sixth on a light page) behind the start screen's content column (its full width and height) and under the sidebar when it runs there (on a start screen the one ground runs on under the sidebar panel as the same picture, so the sidebar's ground at 90% shows it faintly), full strength 140px past their edges; no ellipse mask. Behind everything the veils alone quiet it |
  | Pixel ground (default) | Square cells through the 4×4 ordered dither in the ink with the accent as one glow. Scenes include Ridges, Burst, Drift, and a person's photo printed in the same two tones. Still, or Wave for a slow drift and a ring on a click                         | Behind start screens only, a fifth of its strength (a sixth on a light page) behind the full content column, a third behind the sidebar, back to full 140px past them; behind everything the veils alone quiet it. Ridges dims after printing to keep the brightest cells away from the prompt at every shade count.                                                                                                                 |
  | Dithered picture       | A first-party picture or the person's photo, `effect: dither` (or pixelate), cell 2 to 16px, 2 to 16 tones                                                                                                                                                 | The 560 by 240px ellipse behind the question and the foot fade (full to 55% of the height, nothing at the foot)                                                                                                                                                                                                                                                                                                                      |
  | Flowing colour         | Soft colour from four accent stops, half resolution, 30 fps, a static grain                                                                                                                                                                                | Ellipse and foot fade; light stops clear AA against primary text                                                                                                                                                                                                                                                                                                                                                                     |
  | Picture                | A first-party picture (the Gradient pictures and the photographs have a light one) or a photo, shown plain                                                                                                                                                 | Ellipse and foot fade                                                                                                                                                                                                                                                                                                                                                                                                                |
  | Plain page             | Nothing                                                                                                                                                                                                                                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                      |

- **Rules for every ground.** It is drawn on a canvas behind the content, with no
  pointer events except a wave a moving print sends from a click on empty
  space, and hidden from assistive technology. It stops while the window is
  hidden or it is off screen, caps its backing store at twice the display ratio
  and 5 million pixels, waits for idle time and fades in over
  `--oct-motion-ground-in`. Text never sits on it bare: the composer has a
  neutral tint, Home masks or dims behind its text, lifts the
  lines it sets on the ground (question, hint, the composer's strip, list headers) with
  a stroke-wide glow in the page's colour and holds its list on cards, a tool's pane (a dock tile, the bottom panel) is solid wherever
  a ground is on, the Environment card keeps its dense fill, and a thread and every
  other page lie under the veil. The Home ground fades to the stage colour over the lower 45% in both modes. Reduced
  motion holds a still frame. Increased contrast turns the ground off. Under
  glass the ground lies on the coat and softened shapes show through the
  composer's tint. A glow stays
  outside the quiet band behind the question.
- Effect, motion and scope fields, and how an old row replays, are in
  [Application ground](docs/design/application-ground.md).

### Guided tour

A card beside the real control with a 2px accent ring around that control;
nothing else dims, and the card never covers a request that waits for an
answer. The card is the floating recipe (`--oct-radius-lg`, the
float with its one hairline outline, `--octant-shadow-pop`) on the dialog's
ground, solid in the desktop app, 336px wide, at `--oct-z-floating`. It holds a
picture of the feature on a flat ground tinted with the accent (14%), drawn as
the interface draws it at its real size: the box with a request in it, two rows
of the thread list, a tool beside a thread. The earlier pictures were bars and
chips over a dot grid, which said nothing a person could find again on the page.
Under it stand a label "n of 3 · Topic" in 12px accent text; a title in
the dialog-part role (15/600); one or two lines of detail; an outlined Back
(absent on the first step) and a default Next (Done last) at the trailing
edge, both at the default 28px step, and a 24px Close. The label is the one
place the step is said: progress dots at the foot said it twice. It is a non-modal dialog: focus starts on Next, Escape closes, Left and
Right step, Tab stays in the card, and it fades in over 150ms (none under
reduced motion). Steps and offering rules are in
[Workspace: Guided tour](docs/design/workspace-presentation.md#guided-tour).

## Enforcement

**Source of truth.** One runtime theme authority and one control layer:

| Layer             | Responsibility                                               | Files                                                    |
| ----------------- | ------------------------------------------------------------ | -------------------------------------------------------- |
| Semantic theme    | Persisted settings, presets, contrast validation, typography | `packages/theme/src/`, `packages/contracts/src/theme.ts` |
| Renderer fallback | Values before the theme applies                              | `apps/web/src/styles.css` (`--octant-*`)                 |
| Static system     | Type, space, radii, motion, layers, shell tokens             | `apps/web/src/styles/octant.css` (`--oct-*`)             |
| Runtime bridge    | Maps theme roles to `--oct-*`; the glass washes              | `apps/web/src/styles/octant-bridge.css`                  |
| Shell material    | The two grounds, panes, coat, translucency gates             | `apps/web/src/styles/shell.css`                          |
| Floating material | Floats, overlay motion, forced colours                       | `apps/web/src/styles/components.css`                     |
| shadcn projection | `--background`, `--primary`, `--radius` and friends          | `styles/shadcn-theme.css`, `styles/tailwind.css`         |
| Owned recipes     | Recipes and the adapter API                                  | `apps/web/src/ui/shadcn/`, `apps/web/src/ui/base/`       |
| Native projection | React Native colours                                         | `apps/mobile/design-system/`                             |

Import order in `styles.css` is load-bearing: Tailwind, `octant.css`,
`octant-bridge.css`, `shadcn-theme.css`, then feature stylesheets, which position
but never repaint a shared control.

**Checks.**

| Check                                                                                | Pins                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run ui:check` (`scripts/check-ui-stylesheets.ts`)                               | No raw colour in a rule (except `/* ui-style-exception: fixed-scheme */`); no off-scale font size, duration, spacing or radius; no weight above 600 outside the title roles; no paint on a class handed to an Octant primitive; no fixed recipe height off 20/24/28/32; no new raw `role="alert"`; ratchets against `scripts/ui-stylesheet-baseline.json` |
| `scripts/check-ui-component-boundaries.ts`                                           | Feature code imports adapters only and renders no raw button, input, select or textarea                                                                                                                                                                                                                                                                   |
| `bun run tokens:check`                                                               | `packages/theme/tokens/tokens.css` and `tokens.json` match the stylesheets (`bun run tokens:export` writes them)                                                                                                                                                                                                                                          |
| `theme/visualLanguageContract.test.ts`                                               | Radii from tokens; the two grounds, the one line between them and the pane lines, with no frame round the stage; no fill round the rail and the list; depth on cards alone, flat by default; one hairline and one drop on floats; the composer's rounded box, outline and resting shadow; one focus edge                                                  |
| `theme/roundThingsContract.test.ts`                                                  | The pill token only on round things                                                                                                                                                                                                                                                                                                                       |
| `theme/sharedControlPaintContract.test.ts`                                           | Composer-row controls quiet; the composer and a Settings group flat                                                                                                                                                                                                                                                                                       |
| `theme/surfaceLanguageContract.test.ts`                                              | Faces; each type role defined once; one page shell; one page table                                                                                                                                                                                                                                                                                        |
| `theme/alignmentContract.test.ts`                                                    | The window row and the stage's headers, rail faces, dock bar, Settings rhythm, the one hairline                                                                                                                                                                                                                                                           |
| `theme/listDensityContract.test.ts`                                                  | Every page row takes Density's one step from one place, a one-line Settings row gets more room and never less, what is pressed fills its row, and Compact stays at the usual height under a finger                                                                                                                                                        |
| `theme/composerColumnsContract.test.ts`, `theme/interfaceTypographyContract.test.ts` | Composer columns; interface typography reach                                                                                                                                                                                                                                                                                                              |
| `ui/smallMarksContract.test.ts`                                                      | One spin keyframe and one rule that turns it; no `kbd` outside `OctantKbd` and no hint's ink, face or box in a feature stylesheet; the migrated state dots only placed, never redrawn                                                                                                                                                                     |
| `ui/iconScaleContract.test.ts`, `ui/focusOwnershipContract.test.ts`                  | Icon sizes and drawings; focus ownership                                                                                                                                                                                                                                                                                                                  |
| `theme/translucencyContract.test.ts`                                                 | Two grounds at one density on the shell and clear panes under glass; nothing painted over them; dense float with no backdrop filter under host glass; no backdrop filter on a surface inside a translucent shell; opaque under reduced transparency and increased contrast; the coat floors computed from the role colours                                |
| `theme/plainWordsContract.test.ts`                                                   | No sentence a person can read says "target", "authoritative" or a type's name from the code; a loading state carries no message                                                                                                                                                                                                                           |
| `shell/nativeTitlebarHitTesting.test.ts`                                             | One drag layer over the window row; no control under it loses its click; no wide container is no-drag                                                                                                                                                                                                                                                     |
| `gallery/Gallery.test.tsx`                                                           | Every adapter appears in the component gallery or is listed with a reason                                                                                                                                                                                                                                                                                 |
| `visualCheck/visualCheck.chromium.test.ts` (workflow `visual-check.yml`)             | The key screens draw whole, and the way the pull request's base draws them (see Visual check below)                                                                                                                                                                                                                                                       |

**Component gallery.** `apps/web/component-gallery.html` (source in
`apps/web/src/gallery/`), served by the Vite dev server only, draws the type
roles, colours, spacing, radii, icons, every adapter in its states and a few
composed patterns under the real stylesheet and theme provider, with switches
for dark and light, window glass and the interface size. Read it before changing
a shared control.

**Visual check.** The `visual-check.yml` workflow draws the key screens in a
pinned Chromium (the one that matches `playwright-core`, not the runner's Chrome).
A broken screen always fails: one that never becomes ready, throws an error (in
a timer or caught by an error boundary too) or holds a measured fault (below). On
a pull request the check also draws the same pictures from the pull request's
base and compares them. GitHub checks a pull request out as the merge of its
branch into its base, so the first parent of that commit is exactly what the
change is judged against. Both sides are drawn in one job, by one browser, each by
its own code, so the repository keeps no pictures, nothing goes stale, and
nothing is ever pushed by the check.

It draws on a pull request or a push to main that touches `apps/web`, the theme
package, the theme contract, this file, the visual workflow or its selector, and
on any pull request with the `design change` label. TypeScript unit tests under
`src/` alone do not trigger drawing. Tailwind excludes `*.test.ts` and
`*.test.tsx` from the renderer's CSS inputs. The visual runner, scenes and
fixtures still trigger drawing. A push to main has no base and looks for
breakage alone. The required `Visual check` waits for each selected suite.
It accepts a skip only when the selector omits that suite, including in the
merge queue where the pull request already ran the checks.

The pictures of a pull request are the short list in
`apps/web/src/visualCheck/chosenPictures.test-support.ts`, named by scene, theme
and width: one or two for each surface, light at 1280 for each main page and
part, dark where dark has rules of its own, and 760 only where the layout really
changes. Its test holds it to at most 160 pictures and to every area that has a
scene. Every other scene is drawn once a week and by a manual run, for breakage
alone, and its pictures are in that run's artifact.

The workflow selects paired Canvas separately on pull requests that touch
the remote or Canvas renderer, Canvas client, visual replies, connector apps
or the workflow and its selectors. It tests public links at desktop and narrow
widths, visual replies and interactive apps in Chromium. It keeps the
`paired-canvas-rendered` artifact for 14 days. A paired Canvas failure blocks
the required check even when no screens need drawing. Manual runs can select
every screen (default), paired Canvas or both. They compare nothing with a base,
so they report as `Visual check (manual)` and never stand in for the required
check.

The scenes (`apps/web/visual-check.html`, source in
`apps/web/src/visualCheck/`) are New thread, its command and model menus, the Code side panel, the
Appearance and Usage Settings pages, Settings beside the threads on its Sidebar
page (the list, the account face and the thread rows editor), the Agents, Artifacts and Automations
tables, the Where, Project and approval menus open, the icon rail alone
and beside the sidebar with the account menu open, a thread's subagent progress (the transcript rows, a finished
child's result line and the composer's folded card), and a thread's composer
holding a Markdown prompt (a heading, a list, a task, a quote, bold, italic,
strike-through, inline code and a coloured fence). The surface scenes
(`surfaceScenes.tsx`) draw what a Code thread works in: its transcript (a
settled turn with its steps opened, a markdown reply with a list, inline code
and a code block, the files it changed and its finished receipt, then a turn
still running a command, drawn at its top and at its end; and a stopped turn
over a held message queue, its pill saying why it waits), the messages the
person did not write (one open, one sent and one refused, one steered in, an
automation's and a mailbox's), Home's page, its outline, a quiet Home,
Home while it is arranged and the widget gallery, each from the real page over fixed answers, and the Terminal,
Files, Review and Browser panes, each from the real pane over fixed answers
with no host (the terminal replays a coloured session, Files opens a file from
its tree in the editor, Review shows a small diff, and the Browser shows its
chrome over the start page, with nothing from the web, and once more over one
started page in the side panel, where its toolbar holds New page; its start page
with recent pages, the agent on its only page and on one of four, and two pages
side by side are scenes of their own). The page scenes
(`pageScenes.tsx`) draw Linear and Issues on their one list, each with its
first issue open in the reading column (a long title that wraps, the named
filters, a description with a table or code, and comments), and the Git pane
holding one file in each state it names above the commit message. A tooltip scene rests
the pointer on the rail's Home face past the tooltip's delay. The shell scenes
(`shellScenes.tsx`) mount the app's own shell over fixed data, one for each state
the window takes: the sidebar open with a thread, Environment and a tool; the
sidebar hidden beside the rail, on a Mac window with its window buttons' room and
on a host without them; hidden with no rail; open with no rail, and that
window again with Environment pinned (its column on the pane's own line, where
the unpinned card stands clear of the pane's edges); a destination
page (Inbox, with assigned work in separate tabs), and
that page again scrolled under Glass with the sidebar hidden, where a pinned header's
fill was a bar; Navigator's panel open beside the stage; and the sidebar's thread
search holding text, its results in the list's place with the open thread's row
and, under the resting pointer, the row the keyboard is on; and a thread whose
hidden side panel holds a Browser of three pages, with one picture-in-picture
card in front of the others in the margin beside the thread, and with the same
cards at the foot of Environment's column, pinned and not. macOS draws the window
buttons, so their room is empty in a picture. The ground scenes
(`groundScenes.tsx`) draw the application ground under the sidebar and a start
screen or the Agents page: every background, every effect, each Glass level
with and without a Tint, both Show behind scopes, and Reduce transparency and
Increase contrast once each, a covering set rather than every combination;
one draws a quiet Home over the field of characters, one an empty Home over the
pixels, two a quiet Home over a photo, behind start screens and behind everything, and three more draw Home's
sections under Glass: Strong over the field of characters, Subtle at the
thinnest Tint over a photo, and Subtle with no ground. A
Glass scene is drawn as the desktop app whose host confirmed its glass, over a
fixed stand-in picture where the native material shows the person's desktop.
A run of every scene draws each in light and
dark at 1280 by 800 (the shell scenes with everything open and with Navigator's panel
at 1600 by 1000, because a tool's column under the Environment card is too narrow to read
at 1280), and the tables, the side panel, the subagent progress,
the transcript and the four panes again at 760 wide, from fixed data, a fixed clock, a fixed sequence of random
numbers for the character field, bundled fonts and no motion, with no host
behind them. Both sides are drawn on one machine, where the same code
gives the same picture, or lines a fraction of a pixel away. A picture fails when
more than 20 of its pixels differ by more than 24 in any channel (6 for the ground
scenes, whose faint ASCII field would vanish inside 24), as a mark or a word that
moved does, or when more than 4,000 differ by 2 or more, as a fill one step
lighter does.
The check does not cover the packaged app, the native material itself, other
screens, or anything that moves.

**Measured faults.** Every drawing is also measured
(`visualCheck/layoutFaults.test-support.ts`), because a fault that is on both
sides makes no difference between them. Four faults fail the check whatever the
pictures say, and the `design change` label does not accept them:

- **Sideways scroll.** The window, a Settings page or a dialog scrolls
  sideways, or holds a part that runs more than 8px past its edge. Code, a
  table, a strip of tabs, an editor and a terminal may scroll sideways inside
  one.
- **A squeezed ask.** The stack of cards that ask stands smaller than its card
  needs while it is under the 60% of the pane it may take, or stands partly
  outside the window.
- **Text on a border.** Words stand within 2px of an upright border or 1px of
  a level one; a dialog's edge counts as a border. A small mark whose one line
  is centred in its box (a key hint, a step's number, a monogram) is exempt, as
  is an underline drawn as a border, and words a scrolled edge cuts.
- **A lost step beside the page.** A window with its sidebar open paints the
  sidebar's ground no darker than the page's, in light or in dark. The step is
  smaller than the change a picture lets pass as noise.

Every Settings page is opened with no host behind it and measured at 1280 and
at 760 wide with no picture taken, and the approval card is measured above a
transcript many windows long at 1440, 1000 and 760 wide and in a 600px tall
window. The first three were found by eye on 2026-12-17 on screens whose pictures all
passed: Permissions scrolled about 2,000px sideways, the permission card was
squeezed to its heading, and the Password manager groups' text sat on their
borders.

**A visible change.** A picture that differs from the base fails the pull request
until it carries the `design change` label. So does a picture only one side has,
new or removed. A person does this:

1. Open the summary of the failed run. It lists each picture and what differs.
2. Download the `visual-check` artifact from that page and open `index.html` in
   it, which shows before, after and difference (in red) for each picture. The
   artifact expires after 14 days.
3. Intended: add the label. The check runs again and accepts the pictures;
   there is nothing to commit. Not intended: fix it and push.

A base without a scene list leaves nothing to compare with. The check then looks
for breakage alone and the summary says so.

To compare on your own machine, put the other version in a second checkout,
install its dependencies and run
`OCTANT_VISUAL_BASE=<folder> bun run --cwd apps/web visual:check`. Add
`OCTANT_VISUAL_SCENES=all` for every scene. A new scene is added to
`sceneList.ts` and `scenes.tsx`, and a new surface also to the short list.

**Packaged verification.** A change to a fill, a coat, a float, or either ground is
judged in the packaged app under glass on the person's own theme as well as in
the browser: the browser has black behind the window and hides both slabs and
read-through.

**Checklist.** Read the relevant foundation, component and pattern and the
owning topic file; reuse an adapter and a token before adding CSS; add a focused
behaviour test for meaningful interaction; run the nearest tests, typecheck,
build, `ui:check` and `git diff --check`; for shell, dock, Settings or material
work, verify rendered at the relevant width and material.

**Exceptions.** Feature styles position surfaces and adapters paint controls;
when migrating an old control, delete the replaced paint. Blur is limited to the
surfaces listed in [Translucency](#translucency). Only the shared [depth recipe](#depth) and the
existing Glass and decision treatments add highlights. Otherwise the activity picture-in-picture and a composer
notice wear the card's hairline as the floats do, and Zen's panes wear the same
one outline at the ink's 20%.
