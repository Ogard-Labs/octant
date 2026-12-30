# Canvas

This topic specification owns the Canvas agent tool's `describe`, `read`, and
`preview` operations, document recipes, thread presentation, the closed block catalogue,
diagram boards and comments, the `design` block, the `choice` block, and a
person's HTML import. The accepted direction for
[clean, beautiful, interactive artifacts](artifact-enhancements.md) changes
none of its rules until a phase of it ships.
Architecture owns the
Canvas boundary and authority rules
([Architecture: process topology](../architecture.md#process-topology)) and the
approved direction for documents, designs, and prototypes
([Canvas documents, designs, and prototypes](#canvas-documents-designs-and-prototypes)).
Frames follow the
[Canvas HTML frames threat model](../security/canvas-html-frames-threat-model.md).

**People read "artifact".** Canvas is the name of this in code, contracts and
specifications. What a person reads says artifact: the apps, their languages,
error texts and the guide. So does what an agent is told, because agents repeat
it. The tool keeps its name, `octant_canvas`. Where a page that Claude hosts
stands beside it, one is an Octant artifact and the other a Claude artifact.

## Moving a Canvas with its thread

The [personal move](hub-and-spokes.md#moving-a-personal-conversation)
review lists the title and version count of each Canvas. The owner confirms
all versions of the listed artifacts together with the conversation.
Transfer self-contained text, plans, tables, charts and diagrams. Verify the
whole history against the same Canvas policy at both ends. A missing
version, mismatched thread or Project, sensitive content, linked data,
external assets, actions or unsupported block prevents the move even
with Strict off. This prevents silent loss, disclosure and accidental
reuse of another computer’s authority.

Bind the copy to the destination thread and Project under fresh local
Canvas and version IDs. Preserve version order, timestamps, authors and
restoration references. Omit source turn IDs. Mark carried content as
outside content, and keep comments, sharing, replicas and access decisions
on the source. The copied Canvas and the destination’s activation receipt
commit together. Notify version listeners only after commit. Once the
source thread is held, its Canvas history cannot be revised. Cancelling
before release restores the original’s eligibility for editing.

## Agent tool and recipes

Canvas follows the same rule through its read-only `describe` operation. The
always-visible `octant_canvas` description keeps what an agent needs before
its first call: what a Canvas is and when to deliver work as one instead of a
long reply, the operations, the authoring and safety rules (structured blocks,
markup only in a design's frames, no file, shell, Git, or network authority,
no invented references), where the thread shows it, and to call `describe`
before authoring. The delivery rule is a test of the answer, not of the verb
the person used: anything the person will keep, share, present, or come back
to (a report, memo, plan, spec, review, audit, comparison, article, slide
deck, dashboard, web page, design or mockup, diagram, or prototype), and any
reply that needs headings, tables, or charts or runs past a few paragraphs, is
a Canvas with a one- or two-sentence reply pointing at it; what is read once
(a short answer, a one-off snippet or command, a clarifying question,
conversation) stays in the reply. Findings that carry numbers, a trend, or a
comparison (a CI timing review, a benchmark, a cost breakdown) lead with an
inline Canvas summary, a few metrics and one to three charts, drawn above the
reply; the reply then says only what the summary does not (the reasons, what
to do, the caveats) and does not describe it, and a longer report may still
sit in the sidebar beside it. A visual review leads the same way with its
screenshots: image blocks in a columns block under the numbers, each with its
finding as a badge, a title, and a caption. A benchmark draws its readings
against its budget: metrics with a target, and bars with the budget as a
reference line, on a log scale when the readings span orders of magnitude
(see [Charts and dashboards](#charts-and-dashboards)). This parity with an
agent workspace that draws such a summary as its own page was a maintainer
request (2026-12-03), met with typed blocks rather than agent-written HTML. A revision's result says instead that the
Canvas is redrawn in place, in the turn that created it, and that a reply in
a later turn says what changed: the thread keeps a Canvas where it was first
placed, so the summary is not above the reviser's reply. The same trigger is in the turn's delivery
instructions, the `octant_canvas` routing line every runtime receives, and
the inline result's `whereShown`, and tests hold the four to the same words,
because a rule stated in one place and contradicted in another was what left
summaries as prose or behind a sidebar row. When in doubt the agent makes the Canvas
rather than asking, because a person who wanted the document otherwise had to
ask twice, and one who wanted text can say so once. The description also asks
for a finished look: typed blocks for data, a design frame only for the look.
The description serialises with its input schema inside a 6,000-byte budget
that `canvasAgentTools.test.ts` holds, so a rule added here is paid for by a
rule trimmed. Per-block guidance is answered by `describe`. Unscoped
describe names the three tiers (typed blocks carry data, a static design frame
carries the look, a running design frame carries behaviour) and the rule to
use the lowest tier that delivers the result, then lists the closed block
catalogue with one line on when to use each
guided kind, how common requests map to recipes, what preview measures, and a
creation example; describe for up to three block kinds returns their canonical
schemas, plus authoring guidance and worked examples for the kinds that carry
them; a plain kind such as `rich-text` returns its schema alone. The `design`
guidance names the frame kit classes, the images the thread's mode can show
(generated images in every mode, and Project files in Work and Code), when a
design should declare that it runs script, and the limits its bridge keeps;
its examples are a phone flow, a deck, a themed spec, and a prototype that
runs, one finished example of each frame tier. The same guidance lays a
slide out in fixed pixels at its 1920x1080 size, never in `vh` or `vw`
(a slide is drawn in that viewport and scaled as a picture, so a viewport
unit tracks whatever draws it; the deck example once used `100vh`), with body
text at or above 32px, titles of 64 to 96px, one idea per slide, and the same
header and footer on every slide; it gives a website or landing page a
desktop size and the page's real sections in order; and it draws a UI kit's
component sheet as a document in the kit's own palette with each control in
every state. The `diagram` guidance lays a system diagram out by tier (one
group per tier, flow left to right, short node labels, the protocol on each
edge). Unscoped
describe also lists document recipes: an id, a title, when to use one, and a
skeleton of block kinds that already exist, where a `design` slot may name
the `size` it is drawn at. The
host offers an implementation plan, a memo (a one-page report from typed
blocks alone: summary, facts, detail, and the ask), a design spec, an
architecture review (its options in a comparison matrix), a code review, an
audit or test report, a postmortem, a research brief, a dashboard, a
repository map, a design prototype (screens, a website, or a landing page at a
device size), a slide deck, a data model, an architecture diagram (the parts
grouped by tier as a diagram, the main flow as a sequence, and a key-decisions
table), an article (one themed document), a
product or game design brief (a themed pitch, then typed blocks in tabs), a
design system (a themed document and a token table), a UI kit (a token table
and a component sheet in the kit's own palette with every state), and a
clickable prototype (a design that runs), and an app flow (typed screens and
the flow that connects them). Together they cover the deliverables
people ask an assistant for most: a web page, a one-page document, a deck, a
dashboard, a system diagram, and a prototype or small app. Recipes are
built-in starting shapes. They grant no authority. Describe reads no Project
data and creates no artifact.
A person starts a Canvas from the same list. `GET /api/canvas/recipes` returns
it to any authenticated window (a recipe carries no Project data), with an
optional one-line `summary` per recipe for the chooser. `create` with intent
`template` names a recipe as `templateId`; the host resolves it against what it
offers at that moment, refuses an id it does not offer as `invalid-template`,
and opens the Canvas with the pure `canvasRecipeStarterBlocks` document: each
heading role as a heading, a `design` slot of the `document` size as a themed
document frame holding the recipe's title and section headings that wait for
content (the recipe's words are written into the frame as text, never as
markup), and every other role as an info callout naming the
block kind it waits for, never a data block with invented values. The create
request keeps its ordinary scope and authority checks. In a Chat thread's
menu, **Show canvas** opens the thread's newest Canvas when it has one; a
thread without one offers **New canvas…** instead, which opens the Create
Canvas panel as a dialog over the thread, the large width (820px). It opens on
a two-pane chooser of drawn starting points: on the left the groups as a short
vertical tab list (Documents, Engineering, Slides and data, Design). On the
right, the open group's starting points appear as tiles, each a
[miniature](#miniatures) of what it opens with over its name. The chosen
tile's one-line summary stands under the frame, and each tile's own summary is
its accessible description. **New document** is the first tile of Documents
and the default, the one empty page the chooser offers; Slides and data opens
with **New presentation** and **New sheet**. These quick
starts are offered on every host, recipes or none. The Artifacts page offers
them too, in its [New menu and start tiles](#artifact-library-and-tags): each
starts a Chat thread, in the Chat Project on screen when one is active, and
opens the blank artifact beside it, because an artifact carries the thread it
was made in. The window names one by a
template id the host keeps for itself and the host builds its blocks, so it
opens at once, ready to edit by hand: a document is its title over a line to
write over, a sheet an empty grid of six columns and twenty rows named for the
Canvas, and a presentation a `slide`-size design in the workspace theme with a
title slide and a content slide. Choosing a group chooses its first
recipe, so what is chosen is always in view; the group list is a tab list
whose arrow keys move and choose, Tab goes on into the recipes, which are one
radio group, and then to Title. Both panes stand in one hairline frame, the
groups set off from the recipes by a hairline. Every group's panel stands in
one grid cell and the frame keeps one height, two rows of tiles, so the dialog
keeps its size as the group changes and a longer group scrolls inside the
frame under its fade. Opening a group brings its chosen tile into view. The
panels not shown are inert and hidden from assistive technology. In a window
too short for the whole dialog only the panes scroll, each on its own and
fading where its list is cut, while Title, the description and the footer stay
in view: the whole dialog used to scroll, with Title cut at its foot and no
sign of what lay below. Under about 640px of width the groups become a row
above the tiles. Then come a labelled title and, for a recipe in a thread whose
agent can fill it, the ask to that agent, the shared 14px square checkbox, over
one field for what the Canvas should cover, which may be left empty. What
stands under Title keeps the room of that set, so choosing a tile never
resizes the dialog. Then the thread's Canvases the transcript does
not place, and the shared dialog footer with **Import HTML…** as a quiet
button at its start and Cancel and one acting button at its end, all 28px. The contract carries no category, so
the groups are a renderer table keyed by recipe id. When the Create Canvas
panel belongs to a thread, the person may also ask that thread's agent to fill
it in: after the Canvas exists, the renderer sends an ordinary turn on the
thread with the new Canvas attached as whole-canvas context, so the agent
revises it with its own tools under the thread's existing authority.

Every Chat thread is offered `octant_canvas`, as people expect of an
assistant that makes documents. A Side Chat is not: it only reads (see
[Architecture: Side Chat reads](thread-messaging.md#side-chat-reads)). A Chat thread in a Chat Project writes into
that Project, through the window's active Chat Project as before. A Chat
thread in no Chat Project owns its Canvas itself: the Canvas's provenance
names the thread and no Project (`projectId: null`, Canvas schema version 20,
so an older runtime refuses it as a future version rather than reading the
missing Project as corruption), its workspace scope is `chat-virtual` with no
Project, and the tool's description says it is bound to this Chat thread. The
host decides the owner from the thread alone and never reads the window's
Project for it; the create request names no Project, the window must have
none open, and the thread must be active and in no Chat Project, or the
create is refused `unavailable`. Such a Canvas carries exactly what a Chat
Project Canvas carries and no more: no file, shell, Git, or network
authority (`chat-implicit-authority` refuses any of them), a design that
names a Project file is refused, and a design's generated images resolve
only from the thread itself rather than from a Project's threads. A managed
child run in Chat mode or with no Project is still not offered the tool: a
child's Canvas appears in its parent thread's dock, and a Chat parent has no
workspace the host resolves for the run.

A thread-owned Canvas belongs to its thread for life, and the thread's data
rules decide it: it is listed in the thread's cards and dock wherever the
thread is, and a thread moved into a Chat Project keeps showing the
Canvases it owned, revisable by that thread's agent, while they never join
the Project's inventory or memory scope and are never re-homed (a Canvas's
provenance is immutable). It is reached only by its own thread's agent and
by a person's window in Chat, whatever Project that window shows, because
the thread itself has no Project authority to match; another thread's agent
cannot read it by id, since no Project makes it a neighbour's. A Clear of
the thread's outside-content mark leaves the Canvas's own recorded mark, as
for any Canvas. Deleting the thread takes the Canvas out of reach, and the
thread's purge erases it with the thread, as it erases every Canvas the
thread authored. A thread export carries it beside the Project's Canvases
the thread shows. It exports to the host's export folder, the one chosen for
everything without a Project of its own, so the export-folder view reports
scope `host` and refuses a `project` choice, and a host export carries it
whole with no Project named, its owner being the thread in its provenance
(the host-export Canvas record once required a Project, which left every
such Canvas out of the cut). It is never mirrored (the
mirror files artifacts by Project; the receipt says so and journals
`skipped`), never published to an artifact replica, and shared only through
the export destinations (see [Shares](#shares)). It is listed in the host-wide artifact library for a
window on this host, under no Project, while its thread still holds it — the
same rule that authorizes its tab — and a paired device sees none of it,
having no Project to be clamped to (see
[Artifact library and tags](#artifact-library-and-tags)). A
Canvas tab that opens it names no Project and rests in the Chat layout
whatever Project the pane's context binds. The shell opens and restores that
tab under the rule the Canvas routes authorize by: the Canvas still belongs
to its thread, and the thread, read from the Canvas's own provenance, exists
and is not deleted or deleting; otherwise the pane shows the welcome surface,
because a tab restored past that rule opened to a refusal once the thread was
deleted but not yet purged.

A turn in Plan keeps the whole tool, `create` and `revise` included. Plan may
look and propose but changes nothing in the workspace, on the host, or in the
outside world ([Architecture: principles](../architecture.md#overview-and-principles)),
and a Canvas changes none of those: it is the thread's own document, holding
no file, shell, Git, or network authority, and the plan a Plan turn writes is
exactly the kind of document the delivery rule below asks for. What would
carry a Plan thread's Canvas beyond the thread stays refused: the tool offers
no publish, share, or export (a person's share, link, and export are their
own routes), the artifact mirror writes no file for a version a Plan thread
authored, and replica sync makes no store call for it
([Artifact replica sync](artifact-replica-sync.md)).
`codeOperationRuntime.test.ts` shows a Plan turn creating and revising its
Canvas and the tool refusing a publish or a share.

The delivery rule also reaches the model as an instruction, not only as the
tool description. Every turn that offers `octant_canvas` (Work, Code, and
every Chat thread) carries one short, provider-neutral,
budgeted entry in its required context: deliver a document, report, memo,
plan, deck, dashboard, page, or prototype the person will keep or share as a
Canvas with `octant_canvas`, not as a file written with the runtime's own file
tools and not as a long reply, unless the person asks for a file or for plain
text. The entry grants no tools or authority, is attributed as Octant policy
like the Work artifact instruction, and is absent from every turn that does
not offer the tool. Work's file instruction makes no delivery choice of its
own: it says only that files the agent writes go in the task folder, so the
model never reconciles two blocks that restate the same rule. The rule moved into required context because, in a live Work turn, a
runtime with its own file tools read the tool description and still wrote the
memo as a Markdown file, then pasted it into the reply after the write was
denied.

Canvas stays the default delivery everywhere. On a Claude Code account whose
person enabled **Claude artifacts** (off by default; see
[Providers and model endpoints](model-endpoints.md#claude-artifacts)), each
Work or Code thread may choose them instead, and only a thread that chose them
gets a different rule in that place for its turns outside Plan: write the
document as one `.html` or `.md` file in the working folder and publish it
with Claude's own `Artifact` tool, which puts it on the person's claude.ai
account. The rule keeps a Canvas as the answer when the person asks for one or
when the runtime leaves the tool out of its session, and `octant_canvas` stays
offered. The driver names its artifact tool through the provider-neutral
`nativeArtifactTool` seam and the turn starts its session with the thread's
`nativeArtifacts` choice, so the host chooses the rule without naming a
provider; every other thread, every other provider, Chat, and Plan keep the
Canvas rule. Naming the tool grants nothing: the driver's gate decides each
call (see [Architecture: security and authority](../architecture.md#security-and-authority)).

The choice is the thread's `documentDelivery`, absent until the person
decides. The first time a thread that may choose artifacts shows a Canvas, a
one-time offer sits beneath that first Canvas: "Use Claude artifacts for this
thread instead?", repeating that it turns on Claude Code's usage telemetry to
Anthropic for the thread's turns, with **Use Claude artifacts** and **Keep artifact**. Either answer is journaled, so the offer never returns. The thread's
composer menu (Work's task actions; Code's document control beside the access
picker) switches it either way at any time; turning artifacts on there asks
in a confirmation that repeats the warning. A change applies from the next
turn. A paired device may choose Canvas but not artifacts.

A published page appears in the thread under the turn's tool rows as a link
card that opens in the person's browser, beside the host's snapshot of the
file the person approved publishing, labelled as the published snapshot
(later edits on claude.ai are not reflected). An HTML snapshot is drawn
through the same importer and design policy as an
[imported HTML page](#html-import): a static design frame with no
network, and a page with script waits for Run, whose single-use page the host
builds from that thread's own journal under the window's read check (never
from what the request carries). A Markdown snapshot is read as Markdown. A running Work turn shows the link card at once and the
snapshot once the turn settles. A
file that is neither, too large, or unreadable keeps only the link card.
Octant never fetches, frames, or signs in to claude.ai, and the card and
snapshot stay visible when the settled toolchain folds.

## Presentation and schema versions

`create` and `revise` take an optional thread `presentation`: `inline` or
`sidebar` (the default). The value is part of the definition and needs Canvas
schema version 4. An older runtime refuses a version-4 document as a future
version and does not report it corrupt.
A treemap block is gated the same way at Canvas schema version 5, a heatmap
block at version 6, a comparison matrix at version 10, a math block at
version 11, the mockup catalog at version 12, a table row's `id` at
version 13, the funnel, radar, and sankey chart types at version 14, the
dashboard block at version 15, a design's `document` size or `theme` at
version 16, a design's image `assets` at version 17, a design's
`runsScript` at version 18, the `tabs` and `columns` layout groups,
diagram styles, and the plan's `gantt` view at version 19, and a Chat
Canvas owned by its thread (a chat provenance with no Project) at version
20, the design and diagram fields below at version 21, a chart's
`title`, `subtitle`, and point `note` and `emphasis` at version 22, the
`flow` block at version 23, the mockup library at version 24 (its new
components, a node's `progress` and `defId` fields, and a block's
`definitions`), the `deck` block at version 25, flow callouts at
version 26, the `choice` block at version 27, a document's `designSystem`
at version 28 (the design system its typed blocks draw their colours from; see
[Project design systems](design-systems.md#where-it-is-used)), and a choice
block's `sections` and per-question `allowNote` at version 29 (see
[Decision forms](#decision-forms)), an image block's `generatedImageId`
at version 30 (see [Image block](#image-block)), and at version 33 a chart's
`orientation`, `scale`, `unit`, `referenceLines`, and `valueLabels` and a
callout on a grouped bar (see [Charts and dashboards](#charts-and-dashboards)),
a metric's `target`, and an image block's `keptImage`, `browserCaptureId`,
`title`, and `badge`, and at version 34 (share version 21) the `map` block
(see [Map block](#map-block)), and at version 35 (share version 22) a brand
that names its `color-scheme` or one of Octant's bundled faces (see
[Looks](#looks)), and at version 36 a choice block's `candidates` (see
[Choice block](#choice-block); a share drops them and needs no new share
version), and at version 37 (share version 23) a slide's `title`,
`takeaway`, `layout`, and `builds`, a deck's `transition`, `header`, and
`footer`, the slide kinds decks learned then, an image's `focus` and `aspect`,
and a video's `posterAt` (see
[Slides in a layout](#slides-in-a-layout-builds-and-the-presenter-view) and
[Image block](#image-block)), and at version 38 (share version 24) a running
design's `brand` and its kit `libraries` (see
[The library kit](#the-library-kit)), and at version 43 a design's
`components` (see
[Design Studio](#design-studio-localbundledgoogle-woff2-typography-and-live-co-editing); a share drops
them, because a frame holds its instances as drawn, and needs no new share
version), and at version 44 (share version 26) `react` among a running
design's libraries and a script written as JSX (see
[The library kit](#the-library-kit)), and at version 45 (share version 27)
the `whiteboard` block (see [Whiteboard block](#whiteboard-block)), and at
version 46 a running design's `motion` (a share drops it and needs no new
share version), and at version 47 (share version 28) the tables and sheets a
running design reads, its `data` (see
[Motion, recording, and the Canvas's own data](#motion-recording-and-the-canvass-own-data)),
and at version 48 (share version 29) the waterfall, bullet, and slope chart
types, and at version 49 (share version 30) a chart's data `story` (see
[Charts and dashboards](#charts-and-dashboards)), and at version 50 (share
version 31) a spreadsheet's named ranges, its `names`, and a sheet's
`summaries` (see [Working a sheet](#working-a-sheet)), and at version 51
(share version 32) a picture on a whiteboard (see
[Whiteboard block](#whiteboard-block)), and at version 52 (share version 34)
a deck slide that shows a design that runs script (see
[Interactive slides](#interactive-slides)), and at version 53 (share version 35) reveal.js in the [library kit](#the-library-kit) (share version 36, with no Canvas version of its own, carries a running frame's JSX as plain script for a public link), and at
version 54 a flow edge's `transition` (see [Flow blocks](#flow-blocks); a
share drops it, as it drops a deck's, and needs no new share version), and at version 55 (share version 37)
a sheet's `cellFormats`, ranges of cells in a format of their own (see
[Working a sheet](#working-a-sheet)), and at version 56 (share version 39) a
metric's or table's `sourceSheet` (see
[Charts and dashboards](#charts-and-dashboards)), so a
document that declares an earlier version and
carries one is refused as a declared future version. Version 39 (share
version 25) adds a document's `document` setup and a block's `figure` (see
[Finished documents](#finished-documents)); the host's policy, not the
decode, refuses them in a document that declares an earlier version
(`finished-document-version-refused`), as it does the fields of versions 40
to 42, since the host checks a document before it writes it. Version 40 lets
text name a Canvas or a thread inline (see
[The document editor and inline references](#the-document-editor-and-inline-references));
it adds no field, and a share writes each reference as its name, so it needs
no new share version. Version 41 adds a
sheet column's `validation` and `total` and a sheet's `banded` and `dataBars`
([Working a sheet](#working-a-sheet)); a share leaves them on the host and
writes the totals as a row, so it needs no new share version either. Version 42
adds a dashboard's `filters` and a chart's `smallMultiples`
([Charts and dashboards](#charts-and-dashboards)); a share starts unfiltered
and draws a chart's series together, so it needs none either. A share
keeps share version 20 for pre-map documents and advances to share version 21 (blocks up to
Canvas version 34) when carrying a `map` block, rendering it offline as a
deterministic vector projection with stops and routes tables and no remote tile
requests. For version 33 blocks, a share drops the chart and metric
fields, so a shared benchmark draws its readings upright on a linear axis,
and it carries an image block's picture as one of its images with the badge
and title leading the caption as text. Version 20 adds no block or field a share carries, so a share names a
block authored at 20 as 19 under share version 10. Version 21 adds the
following, all optional, so every version 20 document still decodes:

| Field                            | Where             | Limit                                                                                                                                                                                                                              |
| -------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `notes`                          | each design frame | Non-empty plain text, at most 2,000 characters; shown as text, never as markup                                                                                                                                                     |
| `theme: "brand"` with `brand`    | design block      | At most 32 tokens named `color-*`, `font-*`, `radius-*`, or `space-*` (lowercase slug), each value at most 128 characters                                                                                                          |
| `source.kind: "browser-capture"` | design asset      | A `captureId`; allowed in Work and Code, refused in Chat like a Project file (`design-asset-refused`)                                                                                                                              |
| `icon`, `detail`                 | diagram node      | `icon` is one of `client`, `browser`, `mobile`, `server`, `service`, `database`, `cache`, `queue`, `storage`, `cdn`, `gateway`, `auth`, `function`, `external`, `user`, `analytics`; `detail` is non-empty, at most 120 characters |
| `parentGroupId`                  | diagram group     | A group of the same diagram, nested at most 3 levels                                                                                                                                                                               |

The domain policy refuses an unknown parent group
(`unknown-diagram-parent-group`), a cycle (`diagram-group-nesting-cycle`), and
nesting deeper than three levels (`diagram-group-depth-exceeded`). A brand is
chosen with `theme: "brand"`: either half without the other is refused
(`design-brand-refused`). Before version 38 a brand on a design that runs
script is refused as a declared future version; from version 38 the host
writes a running design's brand into its page as described under
[The library kit](#the-library-kit). Each token must pass the frame token safety rule
(`designFrameTokenValueIsSafe`: no `;`, braces, angle brackets, backslash,
`url(`, `@import`, or `expression(`) and its kind's shape: a colour is a hex
value or an `rgb`, `hsl`, `oklch`, or `oklab` function, a font is a comma list
drawn from a closed list of system faces, generic families, and, from version
35, Octant's bundled faces (Fraunces, Plus Jakarta Sans, Geist, and Geist
Mono, drawn from the app's own files, so a brand never loads a font from
elsewhere), and a radius or spacing step is a non-negative length in `px`,
`rem`, `em`, or `%`. A `brand` design is drawn from its own tokens: every
frame starts from a neutral light base for each `--oct-*` role the kit classes
read, then the brand's tokens, each written as `--brand-<name>` and onto the
roles it names (`color-primary` sets the accent roles and the first series
colour; `color-background`, `color-surface`, `color-text`, `color-muted`,
`color-border`, `color-on-primary`, `color-secondary`, `color-success`,
`color-warning`, `color-danger`, `font-body`, `font-mono`, and the `radius-*`
tokens set theirs; `font-heading` and `space-*` are `--brand-*` only, except
in a [look](#looks)), ahead of the frame kit and the author's styles. It never reads the workspace theme, so
the Canvas, Present, Play, the share viewer, the public link, and an HTML
export draw it identically, on a light scheme unless it is a [look](#looks),
and an export needs no window's theme. `designBrandDeclarations` writes the
tokens and repeats the brand rule on every one, so a value that reached a renderer by another route
is left out rather than written. Present shows a frame's notes, and a diagram's icons, details, and nested
groups are drawn ([Canvas visuals](canvas-visuals.md)). A `browser-capture`
asset resolves under the owning thread's authority (see the design-asset rules
below).

A Project holds a **brand kit** of the same shape (`brandKit` on the Project
record, any Project type, including a Chat Project, which gains no folder or
shell authority from it). It is set with `change-project-brand-kit`, journaled
as `project.brand-kit-changed@1`, validated by the same rule as a design's
brand (`invalid-brand-kit`), and cleared by saving an empty kit; the Project
overview's **Brand kit** inspector edits it. When a thread's own Project has a
kit, Canvas `describe` returns it as `brandKit` and tells the agent to author
designs with `theme: "brand"` and those tokens copied unchanged; a thread with
no Project, or a Project without a kit, is told nothing. The kit is looked up
by the Project the host bound the thread to, never by a name the model gives,
and `describe` still reads no window state. The agent's design carries its own
copy of the tokens, so later edits to the kit change new designs, not ones
already made. A Work or Code Project whose own `DESIGN.md` carries tokens lends
those instead: `describe` returns them as `designSystem` (path, name, `brand`)
with guidance that every design kind follows the design system, and the kit is
not returned. A Canvas the agent creates there carries that design system, so
its typed blocks draw in its colours, and a person switches a Canvas to
another of the Project's design systems, or none, from its More menu
(`canvas-design-system-apply`, journaled as a version)
([Project design systems](design-systems.md#where-it-is-used)).

A share carries a brand (validated again before it leaves) and the diagram
fields, so share version 11 names blocks up to Canvas version 21 and a share
under version 10 that carries one is refused as a future version. Frame notes
are the presenter's, like speaker notes in a deck: a share, a public link, and
an export carry the slides and drop the notes, and what notes hold never blocks
a share because it never leaves. Present shows the current slide's notes in a
panel under the slide when the presenter turns on Notes (the `N` key does the
same); the choice is remembered for the browser session, starts off, and the
control is absent from a deck with no notes. Notes render as plain text. A
PDF notes page is not offered, as this host renders no PDF. A captured-page asset is not shared, as no
declared image is. The optional table column
`display` and the chart, table, and metric `format` fields are the one ungated
exception: they only change how a value is drawn, so they carry no schema
version, but the strict definition schema refuses an unknown field, so a
runtime rolled back past them refuses a document that uses them rather than
drawing it as plain text.
The pure `canvasInlineRefusal` policy admits an author's `inline` request for
visualizations and reading blocks at any length within the ordinary block
budget: every chart type, `map` blocks, dashboards, tables, math, diagrams (a `diagram`
board included, drawn read-only), read-only `plan` summaries, compact `choice`
blocks (at most 4 questions, no `sections`, at most 8 options per question), and
a `design` of the `document` size,
including one that runs script. A document-size design is a page as wide as
the column, so an article, a spec, or an HTML page brought into a Canvas as a
document reads in the thread; a running one is drawn in the same sandboxed
frame, under the same page policy and bridge limits, as in the sidebar, and
waits for the person's **Run**. It refuses a request that holds a
`mockup`, a long or sectioned `choice` (answered in the sidebar with
save-as-you-go Decision Form persistence), or a device-size `design` (phone, tablet, desktop, or slide), which
are worked on or reviewed at their own size. When an author asks for `inline`
with such a block, the host records the request as asked, the Canvas is a
sidebar Canvas (`effectiveCanvasPresentation`, and the card and the tool result
say `sidebar`), the reason returns as `presentationNote`, and the thread shows
it as a preview card that opens it. A definition's `presentation` is therefore
the request, not the placement: every reader (the card projection, the agent's
result, `preview`, the dock offer, and the thread) places a Canvas by
`effectiveCanvasPresentation`, and only the preview-card choice reads the
recorded request. The agent is told to put a visualization
that answers the current question, or a summary of findings, inline and to
leave longer documents in the sidebar. Recording the request rather than `sidebar` is what lets the thread
tell a refused inline request from a Canvas the author placed in the sidebar,
which stays a row; a host that predates this recorded `sidebar`, so such a
Canvas stays a row there. The refusal bounds only the author's unprompted request: a
person may expand any Canvas in its thread, and that view preference never
reaches the server
(see [Canvas documents, designs, and prototypes](#canvas-documents-designs-and-prototypes)).
A revise without a choice keeps the current presentation.

**Why inline stays typed blocks and static designs.** An inline summary could
have been agent-written HTML drawn as a page of its own, scripts and network
included, as some agent workspaces do. Octant keeps the inline form to typed
blocks and the `document` design, whose frames run no script unless the
design declares it, load nothing, and keep the network off: a page the agent
writes freely would be an outside-content surface inside the thread, outside
the [Canvas HTML frames threat model](../security/canvas-html-frames-threat-model.md).
Typed blocks also keep what a picture cannot: the reader's theme, the
disclosed data table, tooltips, revision, share, and export. The typed
catalogue already draws such a summary (metric tiles judged against their
targets, bars on their side on a log scale with the budget drawn across them,
a bar list, and the review's screenshots), and a static document design
carries a bespoke look when the blocks cannot.

### A document's column

A Canvas that sets text is read as a document: its title, its contents list, its
prose and what is read with it (facts, metrics, badges, progress, timelines,
lists, charts, code, references, a decision form) stand in one 46rem column
centred in the tab, with one left and one right edge. A sheet, a table or a
comparison matrix is at least as wide as that column and grows out from its
middle to its own width. A board, a deck, a design or a map takes the whole
width under it. A Canvas without text, such as a board under its title, starts
at the pane's left edge, where its board does. A thread, Design Studio and an
export keep their own widths. Everything stood at the left edge of the pane
before, so in a wide window a page of text ran down one side of an empty one.

A chart's legend, an axis, a date, a table's figures and a block's kind are set
in the interface face with even figures; the code face is for code, paths and
formulas.

### Looks

A **look** is a brand that names its `color-scheme`, `light` or `dark`
(Canvas schema version 35, share version 22), worn by a whole Canvas as its
`designSystem` rather than by one design. A brand that names no scheme draws
exactly as brands did before looks.

- **How a look draws.** A look's frames start from a neutral base for its
  scheme, and never read the workspace theme. Its `font-heading` sets the
  kit's heading face, and `color-chart-1` to `color-chart-6` set its series
  roles after `color-primary`, so a chart colour wins on the first series. A
  brand that names no scheme keeps both as `--brand-*` only, so it draws as it
  did. `designBrandRoleValues` gives every kit role a brand draws with, so the
  typed blocks and the frames of one Canvas agree on every colour and face.
- **Octant's looks.** `@octant/domain/canvas-looks` holds six looks, each in
  a light and a dark scheme: Quiet, Editorial, Stage, Technical, Studio, and
  High contrast, built only from the bundled faces (table below).
  `checkCanvasLook` holds all twelve to the brand rule, the 32-token budget,
  and a named scheme; 4.5:1 for text, muted text, and status tones on the background and the
  surface (7:1 for High contrast); 4.5:1 for the primary colour on the
  background and for its own text; 3:1 for every chart colour on both
  grounds; and distinct status tones and chart colours. Their own test also
  keeps every chart colour out of amber and yellow (oklch hue 50° to 120° at
  chroma 0.03 or more, so grey, black, and white pass) and at least 7 apart
  (OKLab distance × 100) from the look's warning tone. It holds the neutral
  base a look starts from to the same, so a series never reads as a warning
  (maintainer decision, 2026-12-22). A warning tone can sit just outside the
  band, which is why the distance is checked as well. Editorial's light
  warning tone moved to `#846807` for this, off its rust first series.
  `checkCanvasLook` leaves the rule out, so a look or design system of a
  person's own may still draw a series in amber.
- **Wearing a look.** **Look…** in a Canvas's More menu shows the six looks,
  each as a light and a dark tile drawn in the look itself: a heading in its
  heading face, a line of body, and three bars in its first series colours, on
  its own ground, through the same roles a Canvas wearing it takes
  (`CanvasLookTile`). The tile is the button, and the worn one carries the
  accent ring. The Project's design systems and
  **Use the workspace colors** follow. A Canvas without a Project offers the looks
  alone. Choosing one sends `canvas-design-system-apply` naming
  `{ look, scheme }`. The host journals a version whose `designSystem` holds a
  copy of the look's tokens, and redraws brand designs as a design system
  switch does ([Project design systems](design-systems.md#where-it-is-used)).
  The copy belongs to the Canvas, so a later change to a look reaches only the
  Canvases that wear it afterwards.
- **An agent's look.** `describe` lists the looks (id, name, character, and
  what each is made for) with guidance. `create` and `revise` take
  `look: { look, scheme }` for one of Octant's looks, or
  `look: { name, brand, fonts? }` for a look of the agent's own, which passes
  the checks a kept look passes ([Your looks](#your-looks-and-templates)). A
  look wins over the Project's design system, and a design the agent puts in
  `theme: "brand"` takes the look as its brand. A `revise` that sends a look
  and no blocks or edits changes the look alone, as one version.
- **Typed blocks.** A Canvas wearing a look writes its scheme, its ground, and
  every role on its document (`canvasLookProperties`): the `--oct-*` roles,
  the app and control roles a few blocks read, the status tones, the series,
  the scales, and the faces. That includes the ink the stylesheets mix faint
  lines and fills from (`--oct-wash-ink`): a chart's gridlines, a card's edge and
  a bar's track kept the app's ink before, and vanished on a light look in a dark
  window (2026-12-28). Text, callouts, metrics, progress, status, charts, tables,
  diagrams, maps, plans, and math therefore draw in the look whatever the
  window's theme, and a formula keeps its math face. The window loads the
  look's faces from the app's own files. A deck's slides in Present, in the
  presenter's next-slide view and in the audience's window, and pinned
  blocks, follow; Present's bar, the stage around its slide, the presenter's
  panel and the notes are the app's own and follow its theme, so a light look
  in the dark theme no longer paints the bar light under the theme's light
  inks. Typed text takes the article's heading ladder
  ([Canvas visuals](canvas-visuals.md#design-frame-kit)).
- **Charts.** Every chart type draws its series in the look's chart colours,
  in the order [Canvas visuals](canvas-visuals.md#data-visualisation) sets:
  `color-chart-1` to `color-chart-6`, its primary and secondary colours for
  the first two where it names no chart colour, and its scheme's own series
  for any it leaves out. The window, Present, a pinned block, the share
  viewer, Copy as PNG, and the HTML and PDF exports all take these six
  values (`canvasDesignSystemSeries`), so a series keeps its colour from the
  screen to the file. The axis, the gridlines, and the labels keep the roles
  Canvas visuals gives them, restated in the look's own lines and inks, and
  hue stays on the marks. A look names no scale, so ordered data (a sheet's data
  bars, a heat column, a heatmap) takes the app's own scale for the look's
  scheme, not the window's. A gallery thumbnail takes the look's ground, inks and
  primary colour, and draws a Canvas without a look in the gallery's neutral
  inks; a public link reads a chart as its readings, so neither draws a series
  colour. _Why the export reads the look's roles:_ a look is drawn whole on
  its scheme, so a dark look's unnamed series are its dark scheme's own;
  filling them from the light theme, as a design system without a scheme
  does, would draw one series in two colours, one on screen and one on paper.
- **Designs.** A design in the workspace theme draws in the look
  (`canvasLookFrameTheme`), not in the theme of the window that asked: in the
  window, Present, a running prototype on any device, and the PNG and PDF
  exports.
- **Exports.** The HTML export writes the look's ground, inks, faces, and
  chart inks, and prints them. Word and Excel are paper: their styles take a
  light look's colours, a dark Octant look lends its light scheme, and any
  other dark look lends only its faces. Each takes the first face a stack
  names. A document or workbook without a look is written as before.
- **The phone** draws a Canvas's own blocks in the look's colours, on its
  ground, and keeps its own faces.
- **Faces a look declares.** A look may declare `fonts` as a design does: a
  Google font the host has already cached, or a `.woff2` file in the Project
  ([Design Studio](#design-studio-localbundledgoogle-woff2-typography-and-live-co-editing)).
  Its stacks may name a declared family, quoted whole when the name needs
  quotes (`'Source Serif 4', Georgia, serif`), and the brand rule admits that
  family only while the look declares it. The window, a thread's inline Canvas,
  the agent's `preview`, and the PNG and PDF exports load the faces from
  `GET /api/canvas/look-fonts?canvasId&versionId`, which resolves them under the
  version's provenance with a design's own budget and the read authority of
  `get`; a Project file resolves only under its Project. The window adds each
  face under a name of its own and points the look's stacks at it, so a look
  never changes the faces the app draws its own text in. A brand design the
  look dresses takes its faces into its own `fonts`, and a later look replaces
  them. Where a face cannot travel, its stack falls back to the faces after
  it: the HTML export of typed blocks loads no face, Word and Excel name the
  face for the reader's machine to supply, and a public link carries no
  declared face.
- **Public links.** A share carries the look as `look`, and the service draws
  it from a stylesheet of its own
  ([Canvas public links](canvas-public-links.md)).
- **Without a look**, nothing changes: typed blocks follow the workspace theme
  or the Canvas's design system, and each design keeps its own theme.

Octant's looks, each with Geist Mono for code:

| Look          | Headings          | Body              | Character                                                | Made for                                          |
| ------------- | ----------------- | ----------------- | -------------------------------------------------------- | ------------------------------------------------- |
| Quiet         | Geist             | Geist             | Neutral greys and one blue accent, close to the app      | Specs, reviews, plans, and everyday documents     |
| Editorial     | Fraunces          | Plus Jakarta Sans | Warm paper and ink, serif headings, a generous measure   | Articles, briefs, reports, and proposals          |
| Stage         | Plus Jakarta Sans | Plus Jakarta Sans | A deep backdrop, one vivid accent, and large, heavy type | Presentations, launches, and all-hands            |
| Technical     | Geist             | Geist             | Cool slate and a teal accent, dense and exact            | Architecture, engineering reviews, and dashboards |
| Studio        | Fraunces          | Geist             | Soft sand and terracotta, serif display, rounded         | Product pitches, design briefs, and landing pages |
| High contrast | Geist             | Geist             | Black and white, 7:1 text, and heavy marks               | Projectors, print, and accessibility              |

_Why one mechanism:_ `brand` is the one theme that draws the same wherever an
artifact is shown. A second theme mechanism for decks or documents would give
the same Canvas two answers to the question of which colour a heading is.

### Your looks and templates

The person keeps their own looks and templates in a library on the host,
journaled as the `canvas-library` aggregate. Only the host's person reads or
changes it: a window here or a device they paired, through
`GET` and `POST /api/canvas/library`. Nothing an agent runs reaches it. The
library stays on this host, and a Canvas made from it holds its own copy.

- **The same checks admit every look.** A saved or imported look passes
  `checkCanvasLook` as Octant's looks do. It must also name every look token
  (`color-scheme`, the ground, surface, text, muted text, border, primary and
  its text, secondary, the three status tones, six chart colours, and the
  heading and body faces), and its colours must be hex values, because the
  contrast checks measure only those. A refusal names each token it failed
  on.
- **Your looks.** **Save this look** in a Canvas's **Look** panel keeps the
  look the Canvas wears, in the scheme it wears, under a name the person
  gives. The panel lists your looks under Octant's, each as its tile with
  **Save as file…** and **Remove** beside it; choosing the tile applies it as
  a look is applied, and the Canvas's design system names it as
  `octant-library:<lookId>`. A Project face is left with the Project, its
  family leaves the look's stacks, and the panel says so. A cached Google face
  stays, because any Canvas on this host can draw it.
- **Look files.** **Save as file…** writes the look as a small JSON file
  (`kind: "octant-look"`, its name, `brand`, and `fonts`), and **Import a look
  file…** reads one through the same checks. A file that is not JSON, is not a
  look file, or names no scheme is refused with the reason.
- **Templates.** **Save as template…** in a Canvas's More menu, on its head
  version, keeps its blocks, its presentation, and its look. Before it saves,
  the dialog lists what stays behind. Anything that resolves only in its
  Project or thread is left out. A picture or video becomes a callout naming
  it. A deck cannot show a callout, so a slide that showed one leaves the
  deck and the dialog names it; a deck left with fewer than two slides becomes
  a callout that keeps its title and place. A reference or citation becomes a callout that keeps its words, and an
  excerpt, plan, treemap, or list keeps its text without the Project source it
  cites. An action that opens a Project source, a thread, or a pull request
  becomes a callout that keeps its label, and one that attaches a selection
  keeps only the parts in the Canvas. A design's own pictures become a
  placeholder, and Project faces leave its designs, their brands, and its
  look. **Your templates** in the **New** dialog a Chat thread opens
  (**New canvas…** in its More menu, while it has none) and in From a template
  lists them after Octant's recipes, with their block count and look, and
  removes one. Creating from a template copies its blocks and look into a new
  Canvas with no comments, history, or thread. A template made from a Canvas
  that held outside content keeps the outside-content mark.

### Making a look or a template with an agent

**New look…** in the **Look** panel and in the Artifacts page's **New** menu,
and **New template…** in the footer of the New dialog and of From a template, open
the same dialog. The description and the Project pictures named in it are kept while the
window is open when Escape or an outside press closes the dialog, apart for a look and a
template; **Cancel** and a thread that started forget them. It asks what to make (a look, or a deck, document,
dashboard, or sheet template), a description, where the thread opens, the
model, from the picker a new thread uses, on one line, and references last, so
the model stays in view however many pictures are listed. It offers only
models that can call tools and that are set up and available. It adds no tool
and no authority: the thread runs under its own ordinary authority.

- **Where.** With Chat on screen, **Start** opens an ordinary Chat thread in
  the active Chat Project with that provider, uploads the chosen pictures as
  the thread's own attachments, and sends the request with them as its first
  turn. A picture that cannot be attached takes the others with it: none is
  kept, the thread opens with the request in its draft, and it says to attach
  them there. With a Work or Code Project on screen, **Where** offers that
  Project, the default, or a new Chat thread, and the picker lists the
  models that Project's mode offers under its provider policy. **Open the
  thread** fills that Project's New thread draft with the request, the
  pictures, and the model for that draft alone, keeping a draft already open
  among Drafts first, as any fill does; a draft that cannot be kept changes
  nothing and the dialog says so. The person sends it, so a Code thread
  starts only on the delivery they confirm in its composer, and the agent
  has the Project's files in reach under that thread's authority.
- **References.** **Add a generated picture…** shows the person's generated
  pictures from the Artifacts library as pictures, each over what it was
  asked for, and up to four go with the first message; the title and the
  answers stay in view while the fields scroll; the window reads them from the host's image store and scales them
  as the composer does. A model that does not read pictures is named, and the
  dialog does not start until the person chooses another or removes them. In
  a Project the person may also name up to eight pictures in it by their path
  from the Project's folder: a PNG, JPEG, GIF, WebP, AVIF, or SVG, never an
  absolute path, `~`, a backslash, `..`, or an empty folder name. The window
  never reads those; the request names them for the agent to read. The
  request asks the agent to take the look's colours, type, and character, or
  the template's layout and look, from the references rather than copy them
  into the Canvas.
- **One craft for every provider.** `describe` with `guide: "look"` returns
  the look authoring guide: each look token and its role, the checks, which
  faces a look may name, and Octant's six looks in both schemes as worked
  examples. `guide: "template"` returns how to make each kind of template.
  The guides live in Octant rather than in a provider's prompt.
- **The agent draws and checks.** It creates a Canvas in its look, calls
  `preview` in light and dark, and revises until the checks and the pictures
  pass. A template's specimen is the template itself.
- **Offering several.** To let the person pick among looks or templates it
  made, the agent asks with a choice block whose `candidates` name, for an
  option, the Canvas behind it and whether it stands for a look or a
  template (see [Choice block](#choice-block)). The Canvas tool refuses a
  candidate that names a Canvas this thread did not make. Once the person
  sends their choice, or saves it in a decision form, the block offers **Keep
  this look** or **Keep as a template** for each chosen option, in the Canvas
  and inline in the thread. Nothing is kept until they press one.
- **What a keep keeps is pinned with the answer.** As the host admits a
  saved answer it pins, on the answer itself in the answer journal ([Saved
  answers](#saved-answers)), each chosen option's candidate Canvas at the
  version it stands at then, with the option's label. A choice sent whole,
  inline in the thread or from a Canvas without a decision form, is recorded
  as the person's saved answer as they send it, so it is pinned the same way.
  **Keep** names the saved answer and its option, never a Canvas or a
  version, and the host keeps exactly the pinned Canvas at the pinned
  version, through the person's own library route from their window, as
  **Save this look** and **Save as template…** do. Nothing an agent does
  later changes what a keep keeps. Reworking the Canvas it named leaves the
  pin as it was. Pointing the option at another Canvas never moves the pin
  either: it changes the question, so the saved answer reads as stale and the
  form offers nothing to keep until the person chooses again, and an answer
  drawn before the change is refused rather than pinning a Canvas the person
  never saw. A **Keep** already on screen still keeps exactly its pin.
  Sending or saving the same choice again keeps the pin; choosing the option
  anew, after another, pins anew. Where nothing was pinned, the option is no
  longer chosen, or the pinned version can no longer be read, the host
  refuses and asks the person to choose again, and never keeps the Canvas as
  it is now. The message after a keep names the look or template kept by its
  own name.
- **Only the person saves.** The agent asks the person to save from the
  **Look** panel, the More menu, or the choice it offered. The Canvas tool
  refuses any operation that would save, keep, or store a look or template,
  and says that the person does.

## Finished documents

From Canvas schema version 39 (share version 25) a Canvas can be finished as a
report is: a header, numbered figures its text refers to, footnotes, coloured
code, a contents list, and a page setup for print. None of it adds a
dependency. Every rule here is computed by one pure policy
(`packages/domain/src/canvasDocumentPolicy.ts`), so the app, the phone, the
exports, and the public link number and resolve the same way.

- **Header.** A definition may carry `document`: a `subtitle` (up to 240
  characters), a `byline` (160), a `date` (`YYYY-MM-DD`, a real calendar
  date, written as "4 October 2026"), a `status` (`{ label, tone }`, a label
  of up to 32 characters in a status tone), `contents: true`, and a `page`
  setup. The title, the subtitle, and then the byline and date with the
  status badge draw as the document's header in the app, on the phone, in the
  HTML, Markdown, Word, and PDF exports, and on the public link. A document
  without `document` draws its title alone, as before.
- **Figures.** An image, chart, table, diagram, sequence, state,
  entity-relationship, swimlane, or mind map block, or a display math block,
  may carry `figure: { caption, numbering? }` with a caption of up to 240
  characters. Figures and tables are counted apart in reading order, where a
  dashboard's cells, a group's panes, a deck's slides, and a flow's screens
  read, so moving a block renumbers every one. A table is a Table and every
  other block a Figure unless `numbering` says otherwise. The caption reads
  "**Figure 2.** caption" under the block and describes it for assistive
  technology; Word, by its own convention, sets a table's caption above the
  table, with its number as a sequence field.
- **Cross-references.** Text in a `rich-text` or `callout` block refers to a
  block with `[words](#block-<blockId>)`. From version 39 the host refuses a
  document whose reference names a block it does not hold
  (`unknown-cross-reference`). A reference to a numbered block reads as its
  label ("Figure 2") wherever it is drawn, and one to an unnumbered block
  keeps its words. The app and the HTML export link it to the block; the
  phone, the public link, and Word write the label or the words as plain
  text. Text inside code is never read as a reference. Each block is held to
  the version it declares, as a diagram's roles are: a revision declares an
  older document at the current version, and the blocks it leaves as they
  were keep their links as written.
- **Footnotes.** GitHub-style footnotes, a `[^label]` call and a
  `[^label]: note` definition in the same block, are numbered across the
  document in reading order by first call. The call draws as a raised number
  linked to its note, and the notes draw under **Notes** after the last
  block, as a numbered list in HTML and Markdown and as Word footnotes in
  `.docx`. A note no text calls is still listed after the called ones, and in
  Word under a Notes heading, so nothing the author wrote disappears. A call
  with no note stays as written and `preview` warns (`footnote-missing`).
  From version 39 the host refuses a note with nothing to read
  (`footnote-empty`), one longer than 4,000 characters as plain text
  (`footnote-too-long`), and a document of more than 512 notes
  (`footnotes-budget-exceeded`): the bounds a share carries, so a document
  the host admits is one it can share. A block written earlier keeps its
  notes; its share leaves out an empty note and cuts a long one to fit.
- **Coloured code.** A code excerpt is coloured in its language, and a diff in
  the language of the file its hunk header names, by the same colouring the
  transcript uses for code fences, in the look's mono face. Pseudocode has no
  language, so its keywords, comments, strings, and numbers are coloured by
  kind. The HTML export names an excerpt's language above it and the Markdown
  export writes it as the fence's info string; both keep the code as plain
  text.
- **Contents.** With `contents: true` and at least two headings, the document
  begins with a list of its headings, indented by level and linked to each.
  It has no page numbers, because the browser cannot yet write a target's
  page. Word writes it as a contents field whose result is the headings, so
  Word fills in page numbers when it updates the field.
- **Reading view.** A Canvas with a `rich-text` block has **Reading view** in
  its bar, an icon button that stays pressed while it is on, which sets typed text
  larger, at 16px, and on a wider measure where no look sets one. It
  is view state and changes nothing stored.
- **Page setup.** `page` takes a `size` (`a4` or `letter`), `margins`
  (`narrow` 12 mm, `normal` 20 mm, the default, or `wide` 28 mm),
  `cover: true`, a running `header` and `footer` of up to 120 characters
  each, and `pageNumbers: true`. The PDF export lays the document out at the
  page's content width and prints it with CSS page margin boxes in the host's
  Chrome: the header centred at the top, the footer at the bottom left, and
  "page / pages" at the bottom right. A cover sets the header on a first page
  of its own, with no running header or footer. Word writes the same size,
  margins, header, footer, and page fields in its section. A document without
  a page setup prints on A4 with 12 mm margins, as before. On paper every
  document keeps a figure, table, callout, math block, or row of metrics on
  one page, and a heading with the block after it. The page setup stays on
  the host; a public link is drawn for the screen. A person sets it with
  **Page setup…** in the Canvas tab's menu, while the Canvas is open for
  editing: the paper, the margins, a cover page, the running header and
  footer, and page numbers, applied as an edit to the head that saves as a
  version and undoes with the rest. **Remove page setup** takes it away. The
  person's revision carries the setup as they left it, and a revision without
  one, such as the phone's, keeps the setup as it stands.
- **Word styles.** The `.docx` export writes the header as Title, Subtitle,
  and Byline paragraphs, captions as Caption paragraphs, footnotes in the
  FootnoteText style, and tables in a `CanvasTable` style drawn in the look's
  rule, heading, and band colours, with the header row repeated on every page.
- **Checks.** `preview` adds what a reader of the finished document would trip
  over: `heading-level-skipped`, `paragraph-too-long` (past 150 words),
  `table-too-wide` (each column's longest cell, estimated, against the page's
  content width, or 700 px without a page setup), `image-without-alt` (none,
  a generic word, or a file name), and `footnote-missing`. They are warnings
  for the agent to fix, never refusals.
- **The agent.** `create` and `revise` take `document`. A revise that carries
  only `document`, a look, or both keeps the blocks as they stand, and
  `document: {}` clears the setup. `describe` with `guide: "document"`
  returns the craft, the shape, and a worked example, so the first prompt
  grows only by the field and the guide's name (114 bytes).

## The document editor and inline references

Text in a `rich-text` block is edited in a document editor built on
ProseMirror (MIT), not as Markdown in a text box. The stored form is still
safe Markdown, so the journal, version comparison, `blockEdits`, the phone,
and every export are unchanged.

- **Reading and writing.** The editor reads a block's Markdown through the
  syntax tree the reader draws (`remark-parse` with `remark-gfm`) and writes it
  back with `mdast-util-to-markdown` and the GitHub extensions. Its schema maps
  one to one onto that tree: paragraphs, headings, quotes, lists, checklists, code
  with its language, rules, hard breaks, tables with their alignment,
  footnotes, images by name, links, strong, emphasis, strikethrough, and code.
  What it does not edit, such as raw HTML or a reference definition, it keeps
  as the Markdown it was written as. A top-level block the person did not
  change is written back exactly, with the blank lines before it; a changed one
  is written in the editor's forms (`-` bullets, `*` emphasis, fenced code).
  When the kept text would read back as a different document, the whole block
  is written in those forms instead. The editor never adds HTML: typed angle
  brackets are escaped, and a result holding HTML the text did not hold is
  refused with a notice. Empty text is not saved. Acceptance: every Markdown
  fixture, and every text in the examples, survives a round trip unchanged
  (`apps/web/src/canvas/editor/richTextMarkdown.test.ts`).
- **Editing.** Double-clicking text opens the editor with a formatting bar:
  bold, italic, strikethrough, code, a link (`http` or `https` only), heading
  and subheading, lists, a checklist, a quote, a code block, a table in the
  text, undo, redo, **Markdown**, and **Done**. There is one bar, floating over
  the text, and the text has no frame: it stands where the reader has it, so
  opening the editor changes nothing but the bar, and the text under it does not
  move. At the head of a page, where the bar would cover the document's title and
  the line being typed, it hangs under the text instead. A text nobody has written yet shows its hint in the muted ink, and one
  click opens it empty with the hint in place until something is typed. What a tool needs opens under it as a
  small panel: the link's address, and while the caret is in a table, **Table**
  with Add row, Add column, Delete row and Delete column. The
  bar's tools wrap a group at a time, never a lone button; where the editor is
  narrower than the whole bar, subheading, strikethrough, the quote, the code block, the
  table, undo, redo, and **Markdown** move to a **More formatting** panel, each
  with its name, so the bar stays one line and the editor stays open. Escape
  closes an open panel first, and only then the editor. A
  checklist item's box is the checkbox the read view draws, on the first line
  of its text, and ticking it ticks the item. The common shortcuts and
  Markdown's own shorthand (`#`, `-`, `1.`, `>`, ` ``` `, `[ ]`, `**`, `*`,
  `~~`, and backticks) work as typed. Escape, Mod-Enter, Done, or leaving the
  block finishes. **Markdown** shows the block's Markdown in a text box, which
  is also what stands in while the editor's code loads or if it cannot. A
  change made elsewhere while the editor is open, such as an agent's revision
  or an undo, opens it again on the new text.
- **Inserting a block.** `/` opens a menu of the text's own forms and of typed
  blocks, whole under the caret, or over it where there is too little room
  under it in the pane. Every row has an icon, and the rows stand in two groups:
  **In the text**, whose **Simple table** is one written in the text, and **Below
  the text**, whose **Table** is a block to sort and filter. The formatting bar
  steps aside while the menu is open. A callout or a table is added as a block after the text, never as
  markup inside it. A table starts with two text columns and an empty row,
  and a callout with a placeholder; nothing is made up. **Chart of** each
  sheet of the Canvas whose columns after the first hold numbers adds a chart
  bound to the whole sheet through `sourceSheet`, as **Chart this** binds one,
  so it redraws as the sheet changes; a sheet that would not chart whole is not
  offered. **Image…** opens a picker of the pictures the Canvas's own thread
  generated, and the person says what the picture shows before it is added:
  the `image` block names the picture by its id, so the host resolves it under
  the Canvas's authority wherever it is drawn, exactly as a picture the agent
  placed. A Canvas without a sheet or without a thread to read is offered
  neither.
- **Moving a block.** While a document is edited, each top-level block, group,
  or dashboard has a grip at its left edge, shown on hover or focus. Dragging
  the grip drops the block before or after another, marked by a line where it
  will land; the grip's menu moves it up or down a step, for the keyboard. The
  move is an edit to the head like any other. A block inside a group or a
  dashboard moves with its parent.
- **Inline references.** From Canvas schema version 40, text may name another
  Canvas or a thread inline, as a link to `octant:canvas/<canvasId>` or
  `octant:thread/<threadId>`. `@` in the editor offers the Canvases of the
  Canvas's own Project, as the host lists them, and the threads this window
  lists. A reader draws a reference only where it may open what it names: a
  Canvas through the same host read that opens it, a thread through the
  window's own lists, drawn as the thread's reference with its card. Anywhere
  else, including a reader the host refuses, it is the name alone. A share, a
  public link, the phone, and every export write the name alone, so no id
  leaves. From version 40 the policy refuses any other `octant:` address in
  text (`malformed-inline-reference`): an autolink, a reference definition,
  or a link naming anything else. Like a cross-reference this is a rule about
  text, checked from its version on rather than as a decode floor, so an
  earlier document keeps its links as written. Links and addresses are found
  in one pass over the text: a link that opens inside an address ends where
  that address ends, so the address is read once for every link in it, and
  the search for other addresses goes on past each address it reads.
- **Project files.** From Canvas schema version 57, text in a Work or Code
  Canvas may name a file of the Canvas's own Project inline, as a link to
  `octant:file/<path>`: the path relative to the Project's folder, each
  segment percent-encoded. The policy refuses a path that climbs (`..`),
  holds an empty or `.` segment, hides a separator or a control character in
  a segment, or runs past 1,024 characters, and refuses the form in a block
  written before version 57. `@` in the editor offers the files whose path
  holds the words, through a Canvas-scoped search on the host
  (`/api/canvas/project-files`). Before it reads a single name the host checks
  that the caller is this computer's own person (a device paired at a narrower
  level, an unproved device, or an agent grant is refused), that the
  window may read the Canvas, and that the Canvas belongs to a Work or Code
  Project with a folder; a Chat Canvas has none. It searches the folder the
  Canvas's own thread opens a cited file from, so a path it offers opens that
  same file: a Code thread's own checkout, a managed worktree included, and a
  Work thread's working folder (its approved extra folder, or the Project's
  own once that one is removed) and the sub-folder it works in, compared by
  where each really leads, so a sub-folder that a link takes outside the
  working folder, or one that is gone, leaves the working folder itself. A
  thread of another Project, one put away, or a checkout no longer the
  thread's has none, and the search answers unavailable. The search reads names, never
  a file's bytes, runs the confinement a Code search runs, skips `.git` and
  `node_modules`, offers no protected file, and stops at 12 files, 5,000
  entries, or 8 folders deep, saying so. The editor asks once typing pauses
  for 120 ms and drops a search the words have moved past, so the host stops
  walking the folder for it. A reader opens a named file through
  the file surface of the thread the Canvas belongs to, the same surface that
  opens a file a reply cites, which checks the reader again before it reads;
  a window without that surface, a Chat Canvas, a share, a public link, the
  phone, and every export draw the name alone, and the path stays behind.
  Shares need no new version: they already write every inline reference as
  its name.
- **The agent.** `describe` with `guide: "document"` teaches the link forms,
  a Project file's included; the first prompt does not grow.

## Working a sheet

A `spreadsheet` block is worked as a grid, and from Canvas schema version 41 a
sheet carries the rules that make it a working sheet: a column's validation
and total, banded rows, and data bars. The host's policy, not the decode,
refuses them in a document that declares an earlier version
(`spreadsheet-tools-version-refused`), as it refuses a range rule with no
bound or a minimum above its maximum. The policy's depth
limit of eight counts how deeply objects and arrays nest, not the values in
them, and a version is measured with its definition at the top. A sheet's
cells, a formula cell among them, sit at that limit, so a sheet the policy
admits alone is admitted in the version that journals it; counting values,
and the envelope, refused every sheet with a cell.

- **Functions.** A formula may call 35 functions the host evaluates itself
  and 101 it adopts from formula.js (MIT, with jstat, MIT, and bessel,
  Apache-2.0), plus nine older names for them, such as `STDEV` for
  `STDEV.S`: mathematics, statistics with conditions (`SUMIFS`, `COUNTIFS`,
  `AVERAGEIFS`, `MAXIFS`, `MINIFS`), logic and information, text, lookup,
  finance (`PMT`, `NPV`, `IRR`, `RATE`), and calendar dates. An adopted
  function is pure: it reads neither the clock, randomness, nor the host's
  time zone, so `TODAY`, `NOW`, `RAND`, `RANDBETWEEN`, `NETWORKDAYS`,
  `WORKDAY`, `DATEDIF`, and `YEARFRAC` are not adopted and read `#NAME?`.
  Why: a Canvas reads the same on every computer and in every version. The
  host keeps its parser, its step and depth caps, its error values, and its
  cycle detection; an adopted function's arguments are checked first, joined,
  repeated, or substituted text is held to 512 characters (and a repeat to
  512 copies), and a factorial past 170 or below 0, of blank text, or of a
  range of more than one cell is refused before it is computed; a range of
  one cell reads as that cell.
  `COMBIN` is the host's own because the library's overflows through
  factorials, and `LCM` because the library's factors each value by trial
  division, whose steps grow with the value rather than with the arguments; a
  least common multiple at or past 2^53 is no longer exact and reads `#NUM!`.
  `IRR` is the host's own because the library's search for a change of sign
  can step without end: Octant's takes at most 64 Newton steps from the guess
  and then at most 200 bisection steps between neighbouring rates of a fixed
  ladder (from just above -100% to a billion-fold) where the present value
  changes sign, nearest the guess, so it costs a few hundred passes over the
  cash flows whatever the guess; a guess at or below -100% reads `#NUM!`.
  `SUBSTITUTE` is the host's own because the library's search for one
  occurrence steps a character at a time and skips one at the very start:
  Octant's counts occurrences from the start, none overlapping another, and
  stops at the one asked for. `RATE` stops after a hundred steps and `NPER`
  is a closed form, so neither needs its own.
  The library loads with a sheet, never at start-up.
- **Text comparisons.** Formulas compare text using English collation (`en`),
  ignoring case and keeping accents distinct. This keeps the CSV preview and
  the downloaded values in agreement when the browser and host use different
  languages.
- **Dates in arithmetic.** A date reads as its day count, as a spreadsheet's
  serial does: one date taken from another is the days between them, and
  whole days added to or taken from a date give a date. An imported
  workbook's dates arrive as ISO dates, so its `=B2-A2` and `=A2+7` work out
  as they did in the file.
- **The grid.** A click, Shift with a click or the arrows, or a drag selects a
  range, and Mod-A the sheet. Delete clears the range; Mod-D and Mod-R fill it
  down or across from its first row or column; and the handle at its corner
  drags a fill down or across, where two or more numbers that keep one step
  continue the series and anything else repeats. Copy writes the range as
  tab-separated text and Cut also clears it; text another spreadsheet would
  read as a formula (=, +, -, or @ first, not a number) leads with an
  apostrophe, the mark for text that a CSV export also uses, as does text that
  itself starts with an apostrophe, and a sheet here reads a typed or pasted
  leading apostrophe the same way. A number typed with its thousands set apart,
  by spaces or by the commas the grid draws (`1 320`, `1,320`), is that number.
  The editor and the formula bar show text
  the cell would read as something else (a formula, a number, `TRUE`, or text
  starting with an apostrophe) with that apostrophe, so committing it
  unchanged keeps it text. Paste writes tab-separated text
  as it reads from the range's first cell, adding rows past the last one up
  to the sheet's limit, or one value into every selected cell. A formula
  filled or pasted into a range moves its relative references as far as each
  copy moved. Typing
  replaces a cell's value; Enter or a double click edits it. Enter also ends the
  edit and goes one cell down, and Tab one cell across (Shift with Tab, back),
  so a row is typed without leaving the grid. The formula bar
  shows and edits the active cell's raw value. A column is widened at its
  header's edge, by dragging or with the arrow keys (8px a step, 32px with
  Shift). In a sheet to edit the columns nobody set a width for share the room a
  wide window leaves, up to twice their own width, and the grid is as tall as the
  window has room for (at least 480px); neither is stored, and a set width is
  always kept. Frozen rows stay under the header and frozen columns after the row
  numbers.
- **The formula bar.** While a formula is typed, the functions the name before
  the caret may become (up to eight, in alphabetical order) hang under the bar
  as a list box, each over its arguments; the arrows move through them,
  Enter or Tab writes the name and its opening parenthesis, and Escape closes
  them until the formula changes. Nothing is offered inside a quoted string or
  for a word that reads as a cell, such as `B12`. Inside a call, a line under
  the bar names its arguments: the host's own functions by name
  (`ROUND(number, [digits])`), and an adopted one by the count the evaluator
  holds it to (`TRUNC(1 to 2 arguments)`), because formula.js declares no
  names. The cells and ranges the bar's formula reads on its own sheet are
  outlined in a dashed muted rule, whether the formula is being typed or is
  the active cell's, while the bar shows.
- **Chart this.** With a range of two or more columns selected, **Chart this**
  adds a chart after the sheet bound to the range through `sourceSheet`, so it
  redraws as the sheet changes: the first column names the categories and each
  column after it is a series, named as its column is. A date column draws a
  line and anything else bars. The chart has no title, because its title is
  the finding a person or the agent writes; its subtitle names what is
  measured ("Cost by Team"). A later column counts as numbers when it is
  declared as numbers, currency, or percentages, or when every filled cell it
  has in the range reads as a number, as a new sheet's columns do once
  numbers are typed in. A range whose later columns hold anything else, or
  that runs past the last row, says why under the sheet's actions and adds
  nothing.
- **Validation.** A column's `validation` is a `list` of up to 64 values, which
  a cell is then picked from, or a `range` a number keeps, open at either end.
  A value outside its rule is marked and keeps its text, and its cell names the
  rule; it is never refused. Why: an imported or agent-written value that
  breaks a rule is still the person's data, and the mark is what to fix. The
  rule itself is refused when a range names no bound or its minimum is above
  its maximum (`spreadsheet-range-rule-refused`). The policy checks it rather
  than the decode, because every Canvas contract loads when the app starts.
- **Totals.** A column's `total` (`sum`, `average`, `count`, `min`, or `max`)
  is drawn in a totals row that stays under the last row. Sum, average,
  minimum, and maximum read the numbers; count reads every cell that holds a
  value; an empty cell is not a zero. The first column without a total names
  the row in the word for the first total ("Total", "Average"). The row is
  drawn, not stored: a share, a Word file, HTML, and Markdown write it as a
  last row of values, and an XLSX file writes it as formulas. A share leaves
  it off a sheet that a running design reads, so the design reads the same
  rows from the share as it does in Octant and never counts the total again.
- **Banding and data bars.** `banded` sets every other row on a faint band.
  `dataBars` (up to 8) draws in-cell bars over a numeric range of the same
  sheet, on one scale from the least value or zero to the greatest, so a
  negative value runs back from the zero line in the diverging colour; a range
  with no two different values draws none. A bar has a faint track of its own
  beside its value, which stays set to the right at full contrast: no bar ever
  covers a number. The track keeps room for the column's longest value, so
  every bar in a column is drawn at one scale.
- **Cell formats.** From Canvas schema version 55 a sheet's `cellFormats` (up
  to 32) each read a range of its own sheet, such as `B2` or `B2:D9`, within
  the 52 columns and 1,000 rows a sheet holds, in a
  number, compact, percentage, bytes, duration, or currency format over its
  column's, and only a currency format names a currency. A later range wins
  where two overlap. **Format** beside **Summarize** sets the selection's
  format or gives it back to its column's; setting one over cells another
  range covers cuts them out of it, so the list stays as short as the sheet
  reads. A format changes how a number reads, never what the cell holds, and
  text or a formula's error reads as it is. Ranges stay where they are when a
  row is deleted, as conditional formats and data bars do. A share's viewer
  reads a sheet's numbers in their formats; the public link writes values as
  they are, as it does a column's format. Why a range and not a format on
  each cell: a cell's value stays a plain value, so formulas, the phone, and
  every export read it unchanged, and a format set on a whole block of cells
  is one entry rather than one per cell.
- **XLSX.** An exported workbook carries the sheet as it is drawn: the header
  row in bold over a rule, always frozen with the sheet's frozen rows and
  columns, column widths, each column's number format (a date column's ISO
  dates as date serials, percent, currency with its symbol, grouped and
  compact numbers), the totals row as formulas with their cached values, list
  and range validation (a list whose values hold a comma or quote is left
  out, as Excel cannot write it), banding and data bars as conditional
  formats, each tone rule as a conditional format of its own whose formula
  reads the rule as the grid does (a number compared only when the cell holds
  one, text compared ignoring case) and whose fill is the tone mixed into the
  page, a range in its own format as those cells' number format, the look's
  colours, and newer functions under Excel's `_xlfn.` prefix. A tone rule's
  badge is drawn by Octant and stays in Octant. Reopening the file gives back
  the same sheet, its totals row and every one of these included, a tone rule
  when its formula and fill read as one Octant writes, its words in the case
  they were written (the formula lowers both sides) and its id numbered again
  as `tone-1`, `tone-2`, and so on in the sheet's order, as a workbook keeps
  no rule's name; and a range in its own format through a hidden name of the
  workbook, as the totals row is. A range's format reaches only the cells that
  hold numbers, so a date under one keeps its column's date style. An Excel
  file's date, percent, currency, and number formats become column types,
  leaving out the numbers in a format of their own, and a rule whose words a
  label cannot hold (a space at either end, or past 512 bytes) is left out
  while the rest of the workbook opens. A styled cell with no value no longer
  extends an imported sheet.
- **Named ranges.** From Canvas schema version 50 a spreadsheet's `names`
  (up to 32) each name one cell or two corners on one of its sheets, such as
  `Costs` for `B2:B13`. A name runs to 40 characters, starts with a letter or
  an underscore, and holds only letters, digits, and underscores; it must not
  read as a cell, such as `Q4` or `R2C3`, or as `TRUE` or `FALSE`, and the
  spreadsheet holds each once, ignoring case. A cell here is one to three
  letters then one to seven digits, which holds every address a workbook
  reads, so `FY202612` is refused too and an XLSX file never names a range
  with a word its formulas read as a cell. A formula on any sheet reads a
  name as its range, ignoring case, and a name no longer defined reads
  `#NAME?`. A chart's `categoryRange` and `valueRange` read a name on the
  chart's own sheet. Deleting a row moves each range below it up and shrinks
  one that spans it; a name whose range was only that row is removed, as is
  every name on a deleted sheet. The box beside the formula bar shows the
  selection's name when one names exactly those cells, and its address
  otherwise: typing a name or an address there goes to it, and a new name
  names the selection. An XLSX file writes each name as a defined name of the
  workbook and reads one back when it names a range on one sheet the import
  keeps, below that sheet's header row, as the first of its spelling ignoring
  case, and within the limit. The names are settled before any formula is
  read, so a formula that reads a name the import leaves out keeps its cached
  value with a warning, as any formula Octant cannot read does. A share
  drops names, because nothing in a share evaluates a formula. Why no dots:
  a name such as `Q4.Sales` holds a cell's address, which moving a formula's
  references would rewrite.
- **Shown while it is worked in.** On a sheet that is only read, the formula bar
  and **Filter rows** stand on the line that names the sheet and show while the sheet is pointed at,
  holds focus or has a menu of its own open, and for as long as a filter hides
  rows; at rest it is its title and its cells, with no empty row between them. A
  sheet to edit has its actions beside its title and the bar always in view. The block's own menu leads to it with
  **Formula bar and filter**, and where nothing can hover it is always drawn.
  The actions of a sheet to edit stand in two groups that wrap whole: **Add
  row** and **Add column**, then **Chart this**, **Summarize** and **Format**
  for the selected cells, with **Delete row** last and 12px apart. It deletes one
  row, the active cell's, also while cells in several rows are selected, so it
  names that row by its number in the sheet ("Delete row 3") (2026-12-29). The
  actions take the sheet's own ink and size, and only the title is muted
  (2026-12-29: a delete stood between the two adds, and the row read as small
  grey words). In a sheet under 640px wide, as in the side panel, what works on the
  selected cells stands in one **…** menu after **Add column**, so the actions are
  one row; under 448px the formula also takes the rest of the name box's row and
  **Filter rows** a row of its own. **Add sheet** after the tabs has the same look.
- **Sort and filter.** A column's header sorts the sheet by that column, first
  ascending and then descending, and **Filter rows**, a compact field at the
  right of the formula bar's row, keeps the rows any of whose cells holds the
  words typed, ignoring case. Both are a view: nothing
  is stored, every person sees the stored order, and switching sheets clears
  it. Blanks sort last both ways, numbers before text, text in natural order
  (`Q2` before `Q10`), and equal rows keep their order; frozen rows stay on
  top. While a view is on the grid reads and copies but does not edit, and a
  line over it says how many rows a filter shows, or for a sort alone only
  the order, and that clearing the view edits the sheet again; with no view
  on the line is gone. Each row keeps its own number, colours, and
  bars, and the totals row totals the rows shown. Why read-only: an edit, a
  fill, or a paste in a sorted or filtered grid lands on rows the person does
  not see next to each other, and storing the order would rewrite every
  formula that reads the rows.
- **Summaries.** From Canvas schema version 50 a sheet's `summaries` (up to 4) group its rows by one or two columns and total up to 8 columns for each
  group with the totals row's `sum`, `average`, `count`, `min`, and `max`.
  **Summarize** groups by the selection's first column and sums each column
  after it that holds numbers, or counts it otherwise. One selected cell stands
  for the whole table, every filled column of the sheet; several cells of one
  column count its rows. A column holds numbers when every filled cell is one or
  writes one: figures with spaces, commas, or a currency (`1 320`, `$1,320.50`,
  `12,5 kr`) are read as numbers, a decimal comma in one cell reads the whole
  column that way, and a column in two currencies is counted. When no column has
  a name of its own, a first row of words that stands over figures, or is frozen,
  is the heading: it names the columns ("Revenue by Month") and is no group.
  Empty rows are left out, and so is a row that only adds up the rows above it,
  which would count twice. A summary is drawn after its sheet's tabs as a
  table: the first column's groups in the order they first appear, each with
  its second column's groups in the order they first appear within it, a
  blank as `(blank)` and last at each level, each value headed as its total
  ("Total of Cost", "Average of Hours") in its column's format, and an
  **All rows** row that totals every row it reads. A summary wider than its
  document scrolls inside itself, so it never widens the sheet above it. A summary with no title is named
  for what it measures ("Cost by Team"). A computed title or heading longer
  than a label's 512 characters ends in an ellipsis, so the grid, the
  exports, and a share read the same words. It is computed from
  the stored rows, so a view does not change it. A share, a PDF, a Word
  file, HTML, and Markdown write each summary as its table; an XLSX file
  leaves summaries out, as it would need a pivot table, and reopening the
  file gives the sheet back without them. Why first appearance, not sorted:
  the person's own order of the rows is usually the order that matters, such
  as months or a pipeline's stages. Nesting the second column under the first
  keeps each first-column group together, where the order of whole pairs
  would scatter them.
- **Checks.** `preview` reports a sheet's formula errors, by count and cell,
  and a column whose name is only its letter or a placeholder such as
  "Column 3" or "Untitled". They are warnings.
- **The agent.** `describe` with `blockKinds: ["spreadsheet"]` teaches the
  functions, the totals row, validation, banding, data bars, tone rules, cell
  formats, named ranges, summaries, the checks, and `spreadsheetEdits`; the
  first prompt does not grow, because `spreadsheetEdits` is not among the
  tool's listed fields. `spreadsheetEdits` changes a sheet already written
  without sending it again: besides setting a cell and adding or removing
  rows, columns, and sheets, `set-sheet-tools` sets or clears a sheet's
  frozen rows and columns, banding, tone rules, data bars, summaries, and cell
  formats, `set-column` a column's label, format, currency, width,
  validation, and total, and `set-names` the block's names. A field sent
  replaces what is there, `null` clears it, and a field left out stays. The
  host reads each of these ops whole and refuses a field it does not know or
  a value out of range before applying any, then checks the resulting block
  as it checks any revision, before anything is written. The agent may also
  replace the whole block with `blockEdits`.

## Preview and placement in the thread

`preview` returns a picture and a layout reading of one shipped version. Its
input is the `canvasId`, an optional `version` (a sequence), a `width`
(`inline`, the thread's default 760 px column; `sidebar`; or 320–1200 px) and
a `theme` (`light` or `dark`). The
layout warnings are computed from the document and the target width alone and
are typed values — a clipped label, callouts drawn over each other, a legend
over its row, an empty series, and ink below its contrast target — so a
build reports them whether or not a browser rendered the picture. The picture is
a screenshot of the web app's own Canvas renderer: the host's headless Chromium,
shared with the Browser runtime, loads the Canvas preview page built with the web assets
(`apps/web/canvas-preview.html`, built into `dist/canvas-preview/`), which draws
the version with the same blocks and stylesheet the thread uses, in the chosen
theme and at the chosen width. The host writes the document into that page as
inert JSON and answers only the page's own built files from disk; every other
request is aborted, and the page's content security policy forbids connections,
so the network is off and the page holds no server address or credential. The
operation is bounded: one preview in flight per thread, a small allowance per
minute, and an image no wider than 1,600 px and no taller than 4,096 px. When no
Chromium is present, the build carries no preview page, the page fails to
settle, or the model driving the turn does not accept images in a tool result,
the warnings still return and the result names which (`no-browser`,
`no-renderer`, `render-failed`, `provider-cannot-take-images`) beside one plain
sentence (`imageOmittedNote`) saying that no picture was taken, why, and that
the listed warnings are the whole reading. The code alone was not enough: shown
a bare `no-renderer`, a live model reported "no picture" in one turn and
described the picture it never saw in the next. A development host has the
page too: `bun run dev` and `octant web --dev` build it before the host starts,
again whenever the renderer's sources or the contracts, domain or theme
packages it bundles are newer, and point the host at
`apps/web/dist` through `OCTANT_WEB_DIST_PATH`. `/health` reports `canvasPreviewPage`,
whether the host finds the page, so `octant web --dev` attaching to a host left
running without the web build warns that it must be restarted. A `design` is markup, so how its frames read
is measured in the drawn page rather than computed from the document: after
the page settles the host reads each drawn frame and adds a
`design-frame-overflow` warning for a frame whose content is wider than its
page, a `design-contrast-below-target` warning for the text that reads worst
in a frame (4.5:1, or 3:1 for large text; text over an image or gradient is
left unmeasured), and a `design-script-error` warning for each of the first
uncaught errors a running design threw as it loaded (the preview page records
them from the bridge itself, because the app's list under a prototype keeps
only the latest few). Each running design's first page, up to four, is also
opened alone with Reduce motion emulated, in the preview's own contained
browser; after the same settle it is pictured twice 600 ms apart and asked
which animations and transitions still run, and a page that keeps one (a
CSS animation by name, a transition by property, at most eight, each cut
to 80 characters) or whose picture changed gets a
`design-moves-under-reduced-motion` warning, so the agent honours
`prefers-reduced-motion`. A page that did not load, or did not answer within
2 seconds (a page busy in its own script never does), is left out.
The warning is in `preview`'s result alone. Every design the page drew is read; if reading them
passes its time budget, each remaining design gets a `design-not-measured`
warning rather than being left out as if it were clean. A design with a frame
that did not answer gets the same warning, beside the warnings of its frames
that did. The budget is checked before each frame, so a frame it does not
reach counts as one that did not answer. An inline Canvas drawn taller than
the thread shows whole (2,000 px, `CANVAS_INLINE_SHOWN_WHOLE_HEIGHT`) gets an
`inline-past-cap` warning with its drawn height and the cap, measured in the
drawn page, so a summary is not cut off behind **Show the whole artifact**
unseen; a model shown no picture of a Canvas without a design gets no such
reading, since no page was drawn. A preview's result also hands the tool row
a reference to the version it drew (`canvasPreview`: the Canvas id and
version id), journaled on the call's step like a routine receipt
(`ThreadCanvasPreviewReceipt`); the picture the agent was shown is never
journaled. Opening that row in Chat, Work, or Code draws the version as an
inert miniature, read under the window's own Canvas authority with its images
resolved by the host for that version (always comparing recorded Project image
digests, even when the previewed version is still the newest, and labelling an
unrecorded version), captioned `"Version N, previewed by the agent"`, so a person can see what the agent checked; a window that cannot
read the Canvas sees a plain line instead. A running design runs in the preview as
it does for a reader: the host builds its page with `renderCanvasDesignPage`,
answers it at a path under the preview page's own origin with the page
route's headers, and the preview page draws it in a frame sandboxed to
`allow-scripts` alone, so the errors arrive through the same bridge. A value
read from inside a frame is a claim: the host keeps only entries of the
expected shape and bounds, and leaves a frame that does not answer in two
seconds unmeasured. These warnings exist only when a browser drew the page,
so a Canvas that holds a design is drawn even for a model that is shown no
picture. Because request interception does not see WebRTC, the preview
browser is started with no route out (`--proxy-server` to a port that is
never a proxy, `--proxy-bypass-list=<-loopback>`, `--host-resolver-rules`
mapping every name to not-found, and
`--webrtc-ip-handling-policy=disable_non_proxied_udp`); the preview browser
smoke runs a prototype that tries fetch, XHR, WebSocket, an image, a
self-navigation, and a peer connection over UDP and TCP, and asserts that
nothing arrives. Whether a model
accepts images is read from its own input modalities, the same signal the
computer-use screenshots use; there is no separate provider capability for
images in a tool result.
The desktop app and headless host bundle the Playwright driver. Preview,
visual publication and picture export use the same
[on-demand Chromium setup](browser-agent-tool.md#headless-chromium-setup)
as headless tabs. The host finishes setup before starting the drawing timer.
If Chromium is unavailable, `preview` still returns layout warnings.

`read` and `preview` reach any Canvas of the reader's Project by id, so both
carry its outside-content mark to the reader. After the Canvas is read or the
preview is drawn, and before anything from it is returned, the host marks the
reading thread (a managed child under its run) with label `canvas` when the
Canvas records a marked writer other than the reader or the thread it belongs
to is marked now. A reader that cannot be marked gets a refusal instead of the
Canvas. Architecture owns the rule, including how a Canvas records a marked
writer at write time
([Architecture: modes](../architecture.md#modes-chat-work-and-code)).
The mark follows the Canvas tool only. A Canvas's mirrored or exported files
carry no marker, so a thread that reads one with its own file tools is not
marked, as for any file a marked thread writes; this residual is kept on
purpose, because a file tool cannot tell a mirror from any other file.
Chat marks a reader by this same rule, not on every Canvas tool result.
The dock and transcript share a reference card read while open on the same
client, mode, Project and thread. A settled turn refreshes both, even if the
opening read is still in flight. The latest read wins. Release the result
when the last reader leaves.

A thread reference card reports the effective presentation and the first
version's time (`canvasCreatedAt`). A Canvas that has outgrown the bound, by a
revision or a person's edit, is listed as `sidebar`.
The renderer places every Canvas in the turn the person opened at or before
`canvasCreatedAt`: inside the turn's last reply, between its tool rows and its
text, so a summary reads before the words that add to it; a turn with no
reply yet keeps it after its last row. An inline Canvas gets no layout, plan,
comment, or action runtime, so nothing drawn inline can journal a Canvas
version: a `plan` renders read-only (status editing and **Start** stay in the
sidebar, while local Checklist/Board/Timeline/Gantt view switching still works),
a board pans and zooms without moving nodes, a `map` pans and zooms offline by
default (offering an explicit opt-in **Map tiles** toggle when host-person tile
access is available), a compact `choice` sends an explicit answer onto its
owning thread's message queue after verifying provenance, and a
running design's bridge can only resize its frame, report an error, or keep it
alive, as in the sidebar. A sidebar Canvas whose definition records an inline
request is a preview card: its live miniature, inert, drawn across the column
above its title, and the whole card opens it. Any other is a row that opens it.
Sizing in the column is in [Canvas visuals](canvas-visuals.md#data-visualisation).
A card from an older host,
or one no loaded turn can place, stays in the thread's card list.

A Canvas open in a tab, in the dock or as a design in the expanded Studio wears
one bar (`styles/canvas-bar.css`): 42px, inset 12px at its start and 8px at its
end, 4px between controls, on the page's own ground with one hairline under it.
What it is stands first: the name, where nothing else on screen says it (the
dock and the expanded Studio; a tab already names its document), and the
version. What changes how it is worked on follows as icon buttons with
tooltips: **Undo** and **Redo**, **Outline** and **Reading view**, then
**Width** for a mockup, design or flow, with the rarer text-size, long-label
and empty-data tests behind it, and **Directions** where a design can branch
(its panel says what a direction is until there is one),
which keep their words. **Save** shows while something is unsaved, and the
agent's mark while it edits. **Comments** and **Share** stand at the end as
words, then one **…** menu. A Design Studio document keeps the Studio's own bar
under this one, where its history, its zoom and its frames are. Attaching the Canvas to the message, pinning it in Zen,
refining, exports and the other occasional actions wait in the menu. A deck's
**Present** stays on the deck it plays. The preview and direction tools were
bars of their own, so a mockup opened under four stacked bars. Every control
in the toolbar is the toolbar's 28px at the 8px control radius (Comments and
Share stood 24px beside a 28px version and a "…" at 12px). A block's comment
marker and **Pin to Home** are 28px ghost icon buttons, painted by the shared
button with the accent on the glyph alone when a block has comments or is
pinned, in the gutter right of the block, 4px past its edge, and a Canvas that takes comments keeps that gutter
40px wide, so they stand 8px inside the pane (at 20 by 28 they hung 4px from
a side panel's edge). On a card (a metric, or a dashboard's cell) they and the
grip stand across the card's top edge instead, clear of its label and figure.

## Charts and dashboards

A chart is a closed type: line, area, bar, scatter, distribution, pie, donut,
stacked bar, grouped bar, bar-and-line, funnel, radar, or sankey. Pie and donut
are one series of labeled non-negative slices. Stacked, grouped, and
bar-and-line charts share categories across series; a bar-and-line series names
itself as a bar or a line. A funnel is one series of at most 16 labeled stages,
each no larger than the one before. A radar compares series on 3 to 16 shared,
labeled axes with readings that are not negative. A sankey carries no series:
its `links` are flows of a positive value from one named node to another (at
most 256 flows between 64 nodes); a flow listed twice or a set of flows that
returns to a node it left is refused. Stage, axis, and node labels are at most
80 characters. The domain policy names each refusal (`funnel-not-narrowing`,
`funnel-negative-value`, `funnel-stages-budget-exceeded`, `radar-axis-count`,
`radar-negative-value`, `sankey-cycle`, `sankey-flow-not-positive`,
`duplicate-sankey-link`, `sankey-nodes-budget-exceeded`,
`sankey-links-budget-exceeded`, `chart-label-budget-exceeded`). The sankey
layout is pure and deterministic in `packages/domain`
(`canvasSankeyLayout`): a node sits one column right of the furthest node that
feeds it, every ending lines up in the last column, and one scale sizes every
band, so the screen and the artifact preview SVG draw the same picture. The
three types arrive together with Canvas schema version 14.
From Canvas schema version 22 any chart may carry a `title` (the finding, as a
sentence) and a `subtitle` (what was measured and over which span), each at
most 160 characters. On a line, area, scatter, bar, or distribution chart a
point may also carry a `note` of at most 40 characters, drawn as a callout
beside it, and `emphasis: true` on the reading the chart is about; a chart
holds at most 12 notes. From Canvas schema version 33 a grouped bar may carry
them too. Other chart types refuse both, since a slice, stage, axis spoke, or
stacked segment has no single point to label.
From Canvas schema version 33 a chart can carry a benchmark against its
budget, all optional:

| Field            | Chart types                                         | Meaning                                                                                                                            |
| ---------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `unit`           | line, area, scatter, bar, grouped bar, distribution | At most 16 characters, written after every reading, in the tooltip, and in the table, and once on the largest gridline             |
| `orientation`    | bar, grouped bar                                    | `horizontal` lays the bars on their side, categories down the left                                                                 |
| `scale`          | line, scatter, bar, grouped bar                     | `log` gives each power of ten equal room; every reading and reference value is positive                                            |
| `referenceLines` | line, area, scatter, bar, grouped bar               | One to four `{ value, label, tone?, flags? }`; a label is at most 40 characters and `tone` a status role                           |
| `flags`          | bar, grouped bar                                    | `above` or `below`: a bar past the line on that side takes the line's tone; the last listed line that flags a bar decides its tone |
| `valueLabels`    | bar, grouped bar                                    | `true` writes each bar's reading at its end                                                                                        |

A field on a type the table does not list is refused with the rule it broke
(the chart's decode message names it), as is a log scale over a reading or a
reference value that is not positive. A bar exactly on a flagging line is
within it. The pure layout in `packages/domain` (`canvasChartReadings`)
computes the value axis (linear, or log by decades with the 2 and 5 between
them when it spans two decades or fewer), the flag a bar takes, a reading with
its unit, and a horizontal chart's rows, so the screen and the static export
draw the same picture. A vertical grouped bar draws at the figure's measured
width on the same value axis as a bar chart, with labelled gridlines, and so
do stacked bars and bars with a line: a stack's axis runs from zero to its
tallest total, and bars with a line share one axis with the line, with the
categories along the bottom in the label face at the interface size, in a
look as in the app. A category's name is cut only where it would run into the
next one or past the figure.
A `dashboard` block is a KPI layout: a title that names its region, an
optional `columns` of 1 to 4 (four when absent), and 1 to 24 `cells`, each
naming the `blockId` of a metric, progress, status, chart, or table block in the
same document with an optional `span` of columns. It is a block rather than a
document-level layout field so it is version-gated, revised, commented on,
shared, and described like any other kind, and a Canvas can hold one beside
prose. Cells reference blocks rather than copy them, so a placed block keeps
its one definition, id, and comment anchor. A dashboard is not a placeable
kind, so grids never nest, and it never places `tabs` or `columns`
(`nested-layout-group`). The domain policy names each refusal
(`dashboard-cells-budget-exceeded`, `dangling-dashboard-cell`,
`dashboard-cell-kind-refused`, `duplicate-dashboard-cell` for a block placed
twice in one dashboard or across two, and `dashboard-span-exceeds-columns`).
On two columns a tile of one column between wide ones takes the whole row, since
half a row left empty read as a tile that had not come.
The reading order is pure in `packages/domain` (`canvasDashboardLayout`): a
dashboard reads where it sits with its cells in order, a tabs or columns block
reads with its children per pane or track, and a placed block reads only there.
A tab pane or a column may hold a dashboard, which draws there as it does at
the top level, so nesting stops at tabs or columns, then a dashboard, then its
tiles. Across every dashboard, tab, and column a block is placed at most once
(`block-placed-twice`, naming the block and both blocks that place it). The screen, the shared snapshot, the artifact preview SVG (framed
cells packed in that order, stopping at the first row the picture cannot hold
whole), and the Markdown and HTML export (the title as a heading, then each
placed block) all use it.

From Canvas schema version 42 a dashboard may name `filters`: one to three
column ids of the one sheet its charts draw from through `sourceSheet`. Each
is a picker under the title that starts at All. Every chart drawn from that
sheet then reads only the rows holding the picked values, its readings table
follows, and every other cell says that the filters do not apply to it. What
is picked is the reader's view and is never written, so the document, an
export, and a share draw the dashboard unfiltered. The domain policy refuses
filters over charts that draw from no sheet or from two, and a column the
sheet does not hold or that is named twice (`dashboard-filter-refused`), and
it, not the decode, refuses filters and small multiples in a document that
declares an earlier version (`dashboard-tools-version-refused`), as it does a
sheet's tools.
`canvasDashboardFilters` in `packages/domain` reads a filter's values from the
sheet as it computes now (at most 64, a blank cell as `(blank)`) and decides
which rows a chart keeps; a filter reads rows, so it narrows a category range
that runs down one column.

From share version 38 a shared snapshot carries a dashboard's filters as the
host works them out when it shares (`canvasDashboardSharedFilters`): each
filter's column label and values, and for each chart placed in the dashboard
and drawn down one column of the filtered sheet, the index of each of its
points' value in each filter (-1 for a value past the 64 listed). The share
viewer draws the same pickers, starting at All, and a pick hides the points of
each chart the filters reach whose value is not the one picked; the cells
they do not reach say so, as in the document. The viewer reads no sheet and
computes nothing, and what is picked is never written. The decode refuses a
value the filter does not list, a point without one for each filter, a chart
the dashboard does not place or the share does not hold, and a chart whose
points do not line up with what the filters name. A public link carries no
filters, because nothing on it runs to set one; its decode refuses them, and
it draws a dashboard as its author left it. Why the host works them out: a
share holds a chart's readings, not the sheet range it reads, and a share
never computes.

Selecting a bar, a slice, or a horizontal bar of a chart drawn from a sheet,
with the pointer or with Enter or Space on a mark, opens the rows behind that
category in a table under the chart: every row whose category reads the same,
with all of the sheet's columns as the grid formats them and each row's number
on the sheet (`canvasChartDrill`). It counts categories over the rows a filter
keeps, so a new filter closes it, and Close puts the chart back. It is view
state too. A chart with its own readings has no rows behind it and opens
nothing.

From version 56 a metric or a table may read a sheet of the same Canvas
through `sourceSheet`, as a chart does. A metric names one cell, such as
`B14`, or a range with a `total` (sum, average, count, min, or max, read as a
column's totals row reads it); a table names a range, and each of its columns
takes its label and type from the sheet's column (a currency or percent
column reads as a number, a percent one in the percent format), each row
keeping the sheet row's id so a comment stays on it. The host writes what the
sheet reads into the block every time it saves the Canvas
(`canvasSheetReadings`), so a reader, an export, or a share sees the same
value without a sheet, and the screen reads the sheet again as it computes
now. A binding whose sheet or range is gone, a range past the sheet, a range
without a total that is not one cell, and a range larger than a table holds
leave the block as it was written. **Show rows** under the reading opens the
rows its range covers, with every column of the sheet and each row's number
on it, at most 500, in the same table a chart opens; Close hands focus back to
the button. A metric's rows open across its whole tile row. A dashboard's
filters reach only its charts: a metric or table drawn from the filtered sheet
still says the filters do not apply to it. Why a stored reading and not one
worked out on every read: every surface that draws a block without a sheet
(the static export, a share, a thread card) reads the same value, and the
document never says one thing on screen and another on paper.

From share version 39 a shared snapshot carries the rows behind each metric
or table drawn from a sheet the share holds, as values only: the sheet's
name, its columns' labels, types, and formats, and each row's number and
cells, at most 500. The address it reads (`sourceSheet`) stays behind. The
share viewer opens them under the reading as the document does and computes
nothing. The decode refuses a row without one value per column and a table
whose rows behind it are not its own rows one for one; a table whose stored
rows no longer match its range leaves without them. A public link carries
none, as nothing on it runs to open them; its decode refuses them.

From version 42 a line, area, or bar chart of two or more series may set
`smallMultiples: true`. Each series is drawn as its own small chart under its
name, in its own colour, on the value axis of the whole chart, so the heights
compare across the grid; the legend still hides a series and drops its small
chart. The pure layout `canvasChartSmallMultiples` takes as many columns as
keep each chart at least 180 pixels wide, at most four and never more than
there are series, with a 16-pixel gap. The screen runs it at the width it
measured and the static export at its 560, so both draw the grid from the same
arithmetic. A horizontal chart and the other types draw as one chart.

From Canvas schema version 48 (share version 29) three chart types show
change against a reference:

- A `waterfall` is one series of at most 32 labeled steps that builds a
  total. Each step is a change that rises or falls from the running total
  before it. A step marked `total: true` stands on zero: as the first step it
  is the opening figure, and later it is the running total itself, a subtotal
  or the closing figure. The policy holds a later total to the sum of the
  steps before it (`waterfall-total-mismatch`), so the picture never draws a
  total its steps do not reach.
- A `bullet` is one series of at most 16 labeled rows. Each row is a reading
  against its own `target`, with up to three `bands` that rise left to right
  (`bullet-bands-not-ascending`), such as poor, fair, and good. The bar is
  the reading, a short line across it is the target, and the bands sit
  behind both in steps of grey. The interface calls the target the goal,
  the word a metric's target reads as where higher is better. A reading,
  target, or band below zero is refused (`bullet-negative-value`).
- A `slope` compares at most 24 series, each with two readings at the same
  two categories in the same order, such as before and after. Each series is
  a line from its first reading to its second, labeled at both ends.

`total` is refused on any type but a waterfall, and `target` and `bands` on
any type but a bullet. All three take a `unit`, and none takes notes,
emphasis, a reference line, a log scale, or small multiples. The domain
policy names each refusal (`waterfall-steps-budget-exceeded`,
`bullet-rows-budget-exceeded`, `slope-series-budget-exceeded`, and the two
above). The three hold their own readings and refuse a `sourceSheet`. A
running total and a target are the chart's meaning, and a sheet range has
no column for either. A slope's shape could only be checked once the sheet
computes. The tradeoff is that a sheet's figures are copied into the chart
rather than read live. The pure layouts in `packages/domain`
(`canvasWaterfallLayout`, `canvasBulletLayout`, `canvasSlopeLayout`) place the
bars, connectors, bands, targets, line ends, and labels. A slope spreads end
labels that would collide and draws a short leader to each moved label. The
screen, the artifact preview SVG, and the HTML and PDF export draw the same
picture from them. Each chart's readings table lists every figure: a
waterfall's steps with the change and the running total, a bullet's rows with
the reading, the goal, the share of the goal, and the band the reading
reaches, and a slope's series with both readings, the change, and the change
in percent. A waterfall's rises and falls take the first two series colours.
Its totals take neutral ink, and every change is written with its sign, so
colour never carries the meaning alone. An older reader refuses these types
as a declared future version, and a share before version 29 refuses them.

From Canvas schema version 49 (share version 30) a chart may tell a data
story. Its `story` lists 2 to 12 steps. Each step has a `stepId`, a `label`
of at most 80 characters, and a `text` of at most 600, and may set the state
the chart takes while the reader is on it:

- `highlight` names series the step keeps in their hue. The rest draw in the
  neutral ink, as an emphasized bar draws its neighbours.
- `range` zooms to the readings from one category or x value to another,
  both ends included. On a numeric axis it is an interval of numbers. On a
  category axis it runs from one category's place to a later one's, in the
  order the series first list them. It keeps at least one reading of every
  series.
- `note` writes a callout of at most 40 characters on one reading of one
  series, inside the step's range. It takes the place of that reading's own
  note for the step.

A step that sets none of them shows the whole chart. Only a line, area,
scatter, bar, or grouped bar chart tells a story, since a story steps one
axis and writes callouts. The chart holds its own readings, so a step's
series, range, and note are checked when the chart is written. A chart that
reads a sheet or draws small multiples refuses a story. The tradeoff is that
a story over live sheet figures copies them into the chart. The decode names
each refusal.

The document pins the chart beside the steps. The step crossing the middle
of the view is the one being read, and the chart takes its state. Moving to a
step's label with the keyboard or the pointer does the same. A line under the
chart says which step it shows and what that step does, such as "Step 2 of 3
Shows Q2 through Q4. Notes Team at Q3: Shared workspaces". It is announced
politely, so the state never rests on colour or position alone. The whole
chart's readings follow the story once. On a slide or in a thumbnail the
chart draws as written, because a still block has no reader scrolling.
Printing the window, the HTML and PDF export, and the Markdown export draw
every step in order. Each step has its label, its text, the chart in its
state, and the line that says what the state shows. A public link writes the
steps in order under the chart's readings table, each with that line. The
host draws every state from these typed fields through
`canvasChartStoryStates` in `packages/domain`. Nothing runs in the document.

`preview` reports what a reader of a chart would trip over
(`canvasChartChecks`): a chart with no title stating its finding, more than six
series on a chart other than a pie, donut, funnel, or sankey, and a pie or
donut of more than six slices. A chart drawn from a sheet is checked as it
reads from the sheet. At the width it is previewed at, it also reports two
of the author's callouts that an upright line, area, scatter, or bar chart
would draw over each other (`overlapping-labels`), as the window sets each
just above its point and never moves one aside; the agent shortens one,
moves it to another point, or drops it. Why a warning, not a layout that
moves notes apart: a callout is read beside its point, and one moved off it
would name a different reading.
The accessible table lists every reading: a funnel's stages with their share of
the first stage and of the stage before, a radar's axes by series, and a
sankey's flows with each one's share of its source. A pie or donut legend
toggles at most 24 slices, and a sankey legend at most 24 nodes (hiding a node
hides every flow through it); the rest stay in the picture and the table. A
shared snapshot keeps the chart, its number format, every series mark, and a
sankey's links.

## Treemap, heatmap, bar list, and metric

A treemap is a hierarchy drawn as squarified rectangles: nodes name a parent,
one root, values sit on leaves, and a group's reading is the sum of its
children. A leaf carries a value for every declared measure and may name a
manifest source, which offers Open file through the allowlisted open-source
action; the host reauthorizes it. The pure, deterministic layout lives in
`packages/domain`, so the screen, the artifact preview SVG, and the Markdown and
HTML export all draw the same rectangles. The person switches the size and
colour measures and zooms into a group (click, breadcrumb, Escape, right-click,
or Enter on a keyboard-selected cell); these are view state and are never
journaled. The domain policy refuses a second root, a cycle, a dangling parent,
a group that carries its own value or a leaf that does not, a value that is
negative, a measure that is not declared, and a hierarchy past the depth, node,
measure, or label budget. The accessible fallback is a hierarchical table
sortable by each measure. A shared snapshot keeps the hierarchy, its measures,
and every reading, and drops each leaf's source id.
A heatmap is a grid coloured by value. A matrix names its rows and columns and
carries a cell per coordinate with a value and an optional short note; a cell on
a coordinate the block does not hold, a repeated row, column, or coordinate, and
a grid past the row, column, or cell budget are each refused. A calendar carries
one reading per date and lays the days out on a week grid whose first day comes
from the locale. A coordinate the block does not list is drawn apart from a zero.
Both read a value through the shared scale roles. The pure, deterministic layout
lives in `packages/domain` (`canvasHeatmapLayout`), so the screen, the artifact
preview SVG, and the Markdown and HTML export all draw the same cells. The person
can sort a matrix's rows by their total and walk the cells with the arrow keys;
these are view state and are never journaled. The accessible fallback is a table
of every coordinate and its total for a matrix, or of every dated reading for a
calendar. A shared snapshot keeps the grid, its readings, and their notes.
A bar list is a ranking of magnitudes (`packages/domain/src/canvasBarListLayout.ts`):
each row is a label, a value, an optional second value, and an optional manifest
source. Rows sort largest first with a stable tie-break by the author's order,
a reader can flip the ranking to smallest first, and the list shows a top N with
Show all; both are view state and are never journaled. A bar's length is its
share of the largest value, drawn in neutral ink or through the shared
sequential scale. A path-like label uses the shared
path style (directory dimmed, file name at full ink), and a row that names a
manifest source offers Open file through the allowlisted open-source action,
which the host reauthorizes. The pure, deterministic layout is shared by the
screen, the artifact preview SVG, and the Markdown and HTML export. The domain
policy refuses a repeated label, a negative or non-finite value, a list past the
row budget, and a source the manifest does not hold; the accessible fallback is a
table of every row. A shared snapshot keeps every row and reading and drops each
row's source id. A metric block may carry a `format`, a `delta`, a
`goodDirection` of `up`, `down`, or `neutral` so a delta's tone is never guessed,
a `sparkline` of at most 256 readings, and a short `caption`; consecutive metric
blocks are gathered into one responsive row of two to four tiles. The bar list
and the metric's direction, sparkline, and caption arrive with Canvas schema
version 7, so a document declaring an older version that carries any of them is
refused as a future version; a static export carries the same metric fields.
From version 33 a metric may name a `target` in its own format and unit; with
a `goodDirection` of `up` or `down`, `canvasMetricTargetStanding` judges the
value met (on the good side, or exactly on the target) or missed, and the
tile, the HTML export, and the Markdown reading say which in words, as a
budget where lower is better and a goal where higher is (see
[Canvas visuals](canvas-visuals.md#data-visualisation)).

## Comparison matrix, math, and mockup

A comparison matrix (`packages/domain/src/canvasComparisonMatrix.ts`) sets
options as columns against criteria as rows. A criterion may carry a weight
(absent counts once, zero keeps it out of the score) and may prefer the lower
reading. Each cell holds exactly one reading: a score, a short text, or a glyph
of yes, partial, or no, with an optional note. The pure layout computes each
option's weighted score as the weighted share of the best reading it could have
had across the criteria that can be scored. A score counts as its place on the
score range, yes, partial, and no as the whole, half, and none of a criterion,
and text never counts. A counted criterion an option has no reading in scores
nothing and is reported beside its total. The author names a recommended option,
which is drawn apart and never inferred from the scores. Options and criteria
take node ids, so a comment anchors to a column or a row through the existing
node anchor. The board contract has no cell anchor, so a comment on a cell sits
on its row or column. Ordering options by score is view state. The domain policy
refuses an id used twice across options and criteria, a cell or recommendation
that names an option or criterion the block lacks, a repeated coordinate, a
score outside a declared range, and a matrix past the option, criterion, or cell
budget. The block is a native table that scrolls inside its own focusable region
with the criteria pinned; its disclosed fallback lists one row per option. The
screen, the artifact preview SVG, and the Markdown and HTML export read the same
layout. The comparison matrix arrives with Canvas schema version 10 and share
version 4.
A math block (`packages/domain/src/canvasMathPolicy.ts`) is a formula written in
a LaTeX math subset and typeset by KaTeX (code MIT, bundled fonts SIL OFL 1.1;
pinned in `apps/web` and `apps/server`, with both licences in
`apps/web/public/KATEX-LICENSE.txt`). Layout
`display` is one formula on its own line with an optional caption; layout
`inline` is a paragraph of prose and formula runs. A formula source is at most
1,000 characters and a paragraph 48 runs and 4,000 characters. KaTeX only draws:
every surface passes the shared options, so `trust` is off (no links, images,
or HTML attributes), `strict` is an error, macro expansion and explicit sizes
are bounded, and each formula gets a fresh macro table. The domain policy also
refuses `math-command-refused` for a source that defines a macro (`\def`,
`\newcommand`, and the like), links or embeds (`\href`, `\url`,
`\includegraphics`, `\html…`), sets its own colour (`\color`, `\textcolor`,
`\colorbox`, `\fcolorbox`), or names an internal `@` command, and refuses
oversized sources, runs, and paragraphs with their own budget codes. The
renderer builds KaTeX's DOM into an element React leaves empty, pairs the drawn
glyphs (hidden from assistive technology) with MathML that carries the source
as an annotation, offers the source as text under View source, and shows a
formula KaTeX refuses as its source with a plain note. KaTeX's stylesheet and
fonts are bundled; the Vite builds never inline a font as a `data:` URL,
because the renderer's content policy loads fonts from its own origin only. The
Markdown export writes a display formula as a fenced `math` block and an inline
formula as GitHub's code-span math; the HTML export writes MathML alone, with
the source under a Source disclosure; the preview SVG draws the source. A
source the share filter would not let leave the host is withheld whole. The math
block arrives with Canvas schema version 11 and share version 5.
A mockup block (`packages/domain/src/canvasMockupOutline.ts` for its tree and
reading) describes a screen as data drawn from a closed catalog; it holds no
HTML, CSS, script, or image source. The frame is a device preset (`desktop`
window, `browser`, `tablet`, `phone`, `dock-panel`) or `custom` with its own
size (240–2,560 px a side), and the fidelity is `wireframe` (neutral ink, the
default) or `styled` (the active theme's accent, status roles, and surfaces).
Nodes name a parent and take a component from window, header, sidebar, list,
list row, form field, button, toggle, tabs, card, image placeholder, text,
stack, row, grid, heading, select, checkbox, table, avatar, badge, icon (a
bundled set of meanings each surface maps to its own glyph), nav, modal, and
toast. Optional node fields (`on`, `value`, `tone`, `icon`, table `columns` and
`rows`, `gridColumns`) belong to named components, and the domain policy
refuses one on any other component as `mockup-field-refused`. Up to four
`variants` put states or alternatives side by side; every top-level node then
names one and its children follow it. Up to twelve `annotations` are numbered
callouts pinned to nodes, and a comment on a callout uses the node anchor of
the node it names. A version-12 mockup holds at most 160 nodes eight deep, with
120-character text, 240-character callouts, and tables of six columns and eight
rows; a document declaring an earlier version keeps the version-3 bounds of 64
nodes six deep. The policy also refuses a custom device without a size or a
preset with one (`mockup-size-mismatch`), a table whose rows do not match its
columns (`mockup-table-shape`), an undeclared or repeated variant, and a
dangling or repeated callout. The renderer draws every control inert: each
part is a disabled tree item whose name says what it is and what it shows, the
frame is a region whose role description is mockup, and Outline lists the tree
as text. The Markdown export writes that outline per variant with the
callouts, the preview SVG draws a frame per variant, and a share carries the
block whole. Where the open comment threads sit, a node that holds them
carries the row marker a table's rows do — its count beside the control —
opening the block's comment drawer. The HTML export also embeds each variant's semantic page —
generated by the pure `canvasMockupHtml`, inert markup from the closed
catalog with no script, carrying its own small stylesheet — ahead of the
outline reading. The page is generated from the block after the share filter,
so a secret-shaped label or a host path reads `[redacted]` there as in the
outline. The same definition always exports the same bytes. A Canvas that
holds a mockup also offers **Save mockups as TSX** in its More menu: the
`html-file` route's `mockups-tsx` form answers `ready-tsx` with one module of
dependency-free components (`canvasMockupsTsx`), one per mockup variant with a
name unique in the file, drawing the same share-filtered tree as JSX
(`className`, closed void elements, drawn states as defaults, braces as
entities) with the generated stylesheet rendered in a style element and no
imports; the window saves it as text, and nothing is journaled. The catalog arrives with Canvas schema version 12 and share
version 6.

The mockup library (Canvas schema version 24, share version 13) adds search,
breadcrumb, pagination, stepper, progress, slider, menu, footer, hero, media,
map, chat, chat message, and instance. `progress` (0 to 100) belongs to
progress, slider, and stepper; `value` also belongs to search (its query) and
hero (its lede). Media and map draw the same dashed placeholder box as an image
placeholder: a mockup holds no image, and a screen that needs one is a design.
Up to eight reusable `definitions` each hold a fixed subtree of at most 24
nodes with exactly one top-level node; an `instance` names one by `defId`,
holds no children of its own, and draws that subtree wherever it is placed,
on the board, in the outline, in the generated page, and in every export,
because the tree builder expands it. A definition never holds an instance, so
expansion is one level deep, and its nodes count against the block's node
budget. Node ids are unique across the screen and every definition, and a
callout, a comment, or a flow hotspot names a screen node, never a
definition's. The policy refuses a repeated or dangling definition
(`duplicate-mockup-definition`, `dangling-mockup-definition`), a definition
holding an instance (`mockup-definition-nested`), a definition without exactly
one top-level node or an instance with children (`mockup-definition-shape`),
a definition parent it does not hold, a definition node with a variant, and
the definitions budget. A flow hotspot may also be a search, menu, pagination,
stepper, or slider.

## Flow blocks

A `flow` block (Canvas schema version 23) composes screens the document already
holds into one board: it holds the graph alone — the screens it names keep
their single definitions — so a revision to a mockup or a design shows on every
flow that places it. Each of its at most 24 `screens` places one block at a
`screenId` the document holds: a mockup, at one `variantId` it declares
(absent is its single frame, required when it declares variants), or one
`frameId` of a design that runs no script; a design screen names exactly one
frame, and a running design is refused, because a running frame is the
prototype tier and keeps its own Play. Up to 96 `edges` carry `fromScreenId`,
`toScreenId`, an optional label of at most 80 characters, an optional tone
(the diagram tones), and optionally `fromNodeId`: the hotspot the person taps,
a node of the from-screen's mockup from the closed interactive list (button,
list-row, nav, tabs, select, checkbox, toggle), so a link is data the
renderer can draw without a script, and an inert mockup part is refused
(`flow-hotspot-refused`). An edge from a design screen may name as its
hotspot the `id` of an anchor in that frame's own markup, written
`<a id="<fromNodeId>" href="#octant-flow:<toScreenId>">`; the policy reads the
frame's anchors attribute by attribute and refuses an edge whose anchor is
missing or links anywhere but the edge's own target, so the declared edge
stays the authority. In Play a design screen is drawn same-origin (it still
runs nothing; see the HTML frames threat model) so the player can read the
page's hash and follow only an anchor a declared edge from that screen
names; every edge leaving a design screen is also listed in Go to. The
exported site lists those edges as links under the screen, because a
sandboxed frame there cannot reach out without script. The
domain policy names each refusal (`dangling-flow-screen`,
`flow-screen-kind-refused`, `flow-screen-variant-missing`,
`flow-screen-frame-missing`, `flow-screen-design-refused`,
`duplicate-flow-screen`, `duplicate-flow-edge`, `dangling-flow-edge`,
`flow-edge-self`, and the screens and edges budgets). A placed block is
placed by one block, exactly as a dashboard places its cells: a screen is
never also a dashboard cell or a tab child (`block-placed-twice` names both
placers), while one flow may place several frames of one design or several
variants of one mockup as separate screens.

The board is the diagram board's model with screens instead of boxes: the
pure `layoutCanvasFlow` (`packages/domain/src/canvasFlowLayout.ts`) ranks
screens by their transitions (a breadth-first walk from screens with no
incoming edge, so a screen sits one step past the first screen that reaches
it, and a loop the walk cannot settle draws across columns with its closing
edge routed backward, below the screens), draws each screen as wide as its
declared device allows — the same caps the design board uses — and keeps
every screen's aspect from its intrinsic size, so the layout needs no measured
value and the board, the artifact SVG, and the exports draw the same picture.
On the board a design screen's frame takes the height the layout gave it. A
mockup screen's frame is as tall as its content (at least 10rem, at most the
layout's height) and sits centred on the layout box's mid-height, where the
edges, routed from the layout's boxes, join it at every zoom: a phone frame
the full device height stood four fifths empty under a search field. A board's zoom row is named icon buttons (Zoom out,
Zoom in) either side of the zoom it reads, then Fit. The reading is the
scale the picture draws at, a board pixel to a screen pixel ("56%" when a
fitted diagram draws at about half its size), so it changes as the
board's box does; counted from Fit, it read "100%" whatever size the screens
were drawn at. The row is the toolbar's 28px: its segments are 28px buttons
under one hairline edge, 8px stand between the reading and the buttons beside
it, so their focus edges never touch it, and Fit and Play carry tooltips as the zoom buttons do. A flow board's box
is as tall as its drawn screens, edges and labels with a 24px margin, at the
scale a 16:9 box draws the whole layout: a phone screen's layout box is a
whole phone tall while its mockup is as tall as its content, which left about
200px empty above and below the cards. Fit never draws a flow's screens below their
declared size: in a narrower column the board keeps their height, narrows to
the screens' own width and then scrolls sideways (at 900 wide they drew at
64%, their words about 8px). Nor does it draw them past a quarter over that
size, or three phones filled a wide pane at 181%. A screen stands on the same
raised paper as a whiteboard's note, and the lines between screens draw in the
secondary ink.
A person's drag or keyboard nudge on a screen journals a new version through
the same `/api/canvas/layout-revise` path as a diagram drag, admitted by the
same policy, whose target is any board — a diagram's nodes or a flow's
screens — and which marks the flow `layout: "manual"` with the screen's
`x`, `y`, `positioned`. The route is host-window only; a paired browser reads
the board but does not move screens. Comments anchor to a flow's screens and
edges through the existing node and edge anchors, so a comment on a screen
stays on it through a revision and reads as no longer on the artifact when the
screen is gone. A flow may also carry up to twelve numbered `annotations`
(Canvas schema version 26, share version 15) pinned to its screens, drawn as
callouts on the board nodes and listed with the screen's label under the
outline, like a mockup's callouts; the policy refuses one on a screen the
flow does not hold, two on one screen, and a past-budget list. `preview` warns about a `flow-unreachable-screen`: a screen
no transition reaches and not the flow's first, computed from the document,
so the warning returns whether or not a browser drew the picture. Design
screens on the board are drawn frames, so the design-frame overflow and
contrast warnings reach them through the same bridge.

The board offers **Play**: a dialog in the design player's anatomy that walks
the flow. Play closes the board's one bordered control group, after zoom out,
the zoom level, zoom in and **Fit** (the group is named Board controls), and
the board's comment marker stands just after that group; a deck's marker
stands just before its **Present**. Three looks in one row (a bordered zoom,
a plain Fit, a grey Play) and a marker alone at the window's edge read as
loose parts. Each screen draws at its intrinsic size, scaled to the stage; a
mockup's hotspot nodes — the interactive components its edges name — are the
one live thing in the drawing, real buttons that navigate to their target,
and every other control stays inert; a transition without a hotspot, and
every edge leaving a design screen, waits in a Go to list under the stage,
so no transition is left without a place to tap. Back steps the path taken,
Restart returns to the first screen, and Esc leaves. Where the person is in
the flow is view state alone: Play journals nothing and grants nothing, and
it is typed link data the renderer walks (D-2 of the plan doc), so no script,
ticketed page, or prototype host is involved. Play needs no journal runtime,
so the authenticated share viewer offers it too: the snapshot runs on this
host, which keeps the in-app ruling intact. A public link draws the board
read-only.

The Markdown export writes the flow as its graph — the title, one
line per screen, then each transition with its hotspot — and the artifact SVG
thumbnail draws the layout scaled into the band, so no markup travels in a
reading. The HTML export writes a flow as its **site**: one self-contained
section set inside the exported document whose screens move by `:target`
alone — the pattern a design's frames already ship inside one page — so
navigating it needs no script, and the generated markup holds none. Each
mockup screen is rendered as semantic inert HTML by the pure
`canvasMockupHtml` generator with its hotspot nodes as real anchors to their
targets; each design screen holds the same sandboxed frame page the export
writes for a design's frames, which is the author's markup, so the export card
says design markup leaves exactly when a flow places a design. Screen-level
transitions, edges leaving a design screen, and a hotspot the page cannot draw
(a control on a tab that is not shown) sit in the link list under the screen,
so every transition has a place to tap. A screen's anchor is scoped by its
flow's block id and each site's start screen by its own section, so two flows
in one document never jump into or blank each other. Text the share filter
would not let leave the host (a secret-shaped label, a host path) reads
`[redacted]` in the site, as in every other export reading. A share
carries the flow whole at share version 12, which names
blocks authored up to Canvas version 23; the flow holds references and typed
values, so no new markup acknowledgement exists. The `app-flow` recipe starts
from typed screens: a mockup slot and a flow slot that names them.

**Transitions** (Canvas schema version 54). An edge may set `transition` to
`fade` or `push`, the motion its target screen enters with; absent is a cut,
and any other value is refused by the decoder, as a document declaring an
earlier version that carries one is. The board writes the motion after the
edge's label ("Search · Push") and the outline after the transition's line,
so it reads in the picture and in text. Play moves to a screen with the
motion of the edge it followed, from a hotspot, an anchor, or Go to, the way
a deck moves between slides; Back, Restart, a scenario change, and dismissing
an overlay move at once, and the system's Reduce motion or Octant's setting
makes every move a cut. The exported site moves along each edge the way that
edge says, with no script: an edge with motion links to the screen's anchor
joined to the motion by `~` (`#oct-flow-<flow>~<screen>~push`), which no id
holds, and the screen's content is wrapped once per motion that reaches it
under that address, so following the link shows the screen and moves that
wrapper in, while an edge without motion links to the screen itself and
cuts. The entrances keep the same two reduced-motion guards, and the site
clips its own section while a screen pushes in, so nothing beside it scrolls;
the Markdown export names the motion at the end of the transition's line. The motion is presentation alone: it grants nothing,
journals nothing beyond the edge, and a share drops it with the deck's
transition, so a shared or public flow moves as cuts and the flow needs no
share version of its own. However new the flow's block, the share drops the
motion before it names the block's version, so neither a share nor a public
link carries it.

**Linking on the board.** Where the surface can edit the Canvas (the board
can be dragged and the person's document revision is offered), each screen
carries a link handle just past its right side, at the height its links
leave from. It is hidden until the pointer is over its screen or the screen
holds focus, stays while its Link here choice is open, and always shows on
a device whose pointer cannot hover, such as a touch screen
(`hover: none`). While a link is being drawn, every screen it could end on
carries a mark in the accent, what it draws steps back to 30% behind its Link here, and its own handle is hidden. Dragged onto another screen and released, it
writes a link from one to the other; pressed, or reached from the keyboard,
it offers Link here on every other screen, focus moves to the first, and Esc
ends the choice and returns to the handle. The board writes a screen-level
edge named by the first free `link-<n>`, or chooses the flow's own plain
link between the two screens rather than writing a second; a hotspot's link
is written where the hotspot lives, in its mockup or design frame. Each link
is a control: chosen with a click or Enter, its line and arrowhead draw in
the accent, and a row under the board names it and offers **Moves in with** Cut, Fade, or Push (a
cut writes no `transition`) and Remove link; Esc lets it go. The write is the
person's whole-document revision (`canvas-document-revise`), which the
policy admits as any person's edit and refuses whole, before anything is
journaled, for a link from a screen to itself, to a screen the flow does not
hold, under an id the flow already uses, past 96 links, or on a stale
sequence; the board says why and keeps the flow as it was, and a stale write
reloads the Canvas first. Linking grants nothing a document edit does not: a
paired browser offers it only where it already offers the person's document
edits, and a shared snapshot or a public page draws the links as lines.

A design frame's link carries its motion in its own markup:
`data-octant-transition="fade"` or `"push"` on the `<a href="#frameId">`.
Older readers ignore the attribute and cut, so it needs no Canvas version.
The design's page in Play moves along each link the way that link says, the
same way: a link with motion is pointed at the frame's anchor joined to the
motion (`#cart~push`), where the page wraps the frame's content for that
motion, and a link without one names the frame and cuts, so two links into
one frame may move differently. The window still reads which frame is shown,
since the address names an element inside it. The same guards apply; a frame
drawn still, a document design, and a static export, which writes one page
per frame, never move. The `link` layer edit writes the attribute
(`transition`, or `null` for a cut, which removes it), and the host parses an
agent's edit and refuses any other value before it writes anything. Design
Studio's Prototype tab sets it and draws the link from the layer's handle
(see [Design Studio](#design-studio-localbundledgoogle-woff2-typography-and-live-co-editing)).

## Deck blocks

A `deck` block (Canvas schema version 25) presents the document's own blocks
as one ordered set of 2 to 24 slides: a design's frame (named by `frameId`;
from version 52 also a design that runs script, as an
[interactive slide](#interactive-slides)), a
mockup's screen (named by `variantId` when the mockup declares variants),
or a chart, table, metric, progress, or status block (from version 37 also
the blocks [below](#slides-in-a-layout-builds-and-the-presenter-view)), each
with optional presenter notes of at most 2,000 characters. A dashboard is not a slide: it
places blocks of its own, and a deck shows those numbers as slides instead.
The slide list names the frame or variant each slide shows beside its block's
title. A slide references rather than copies, so a block keeps its one
definition, comments, and identity. A block is placed by one block: a slide
is never also a dashboard cell, a tab child, or a flow screen
(`block-placed-twice`), while one deck may show several frames of one design
or several variants of one mockup; the same frame or variant twice is a
`duplicate-deck-slide`. The pure `proposeCanvasDeck` derives a deck from the
document's own screens and readings — every static design's frames with
their notes, then every mockup at each of its variants, then the data blocks,
skipping anything another block already places, at most 24 slides — and says
how many it left out past the budget, and its deck passes this policy. The Canvas surface offers that one click
(**Propose a deck** in its More menu, on the settled head, absent once the
document holds a deck), says that the figures, charts, tables and screens moved
into slides at the end, and leaves the page as it was one **Undo** away: the host-window route `/api/canvas/deck-propose`
journals the derived deck as a new version with the host's `local-user`
actor, admitted by the pure `admitCanvasDeckProposal` policy, which mints a
block id the document has not taken and refuses a Canvas with too little to
present as `nothing-to-present`. The domain policy names each refusal
(`dangling-deck-slide`, `deck-slide-kind-refused`, `duplicate-deck-slide`,
`deck-slide-frame-missing`, `deck-slide-variant-missing`,
`deck-build-running-slide`, and the slides budget). The reading order places
a deck's slides inside it, so a placed block never reads twice; the Markdown
and HTML export read the deck's title and then each shown block, and the
artifact thumbnail and SVG sidecar draw each shown block as it would draw it
alone.

The deck shows its slides as a grid of pictures: each slide drawn as Present
draws it, 280px wide at 16:9, as many to a row as the page holds, with its
number and name under it (the slide's own title, else the frame or variant it
shows) and the start of its notes. What a slide can do for itself, **Copy as
PNG** and asking the agent about it, waits in the picture's corner while the
slide is pointed at or holds focus, and stands under it where nothing can
hover; a question opens on a row of its own under the row its slide is in, and
the slides after it keep their places. **Present** walks the set across blocks. A name
shows once: a
deck, design, dashboard or whiteboard whose title is the Canvas's name, or that name less its last
word ("Launch review" in "Launch review deck"), leaves its own title out of
its header and keeps its count and actions under the Canvas's title; the
deck's header, the card's header and a bold line above the page had named one
thing three times. Where the deck leaves its title out, Present's bar names
the Canvas ("Launch review deck"), not the deck's shorter title. A thread's
card for a Canvas that holds a deck carries **Present** in words beside its
other actions, and the live miniature on the card drops its own copy of the
button, so a deck is presented from the thread without opening it first.
On the opened deck Present is the primary button, the one thing a deck is for;
on the card it is the plain icon and label among the card's other actions.
Present opens with focus on the stage, which holds the
arrow keys, so the focus never lands on Notes as the slides move. Present fills the
window: a bar with the title, the slide count (and the build reached, on a
slide with builds), Presenter view, Notes, and previous, next, fullscreen and
Stop presenting as 28px icon buttons, then a stage holding the largest 16:9
slide the window allows. A typed slide draws its block in the slide's layout,
scaled to fill the body the layout gives it, so a single figure fills the
slide rather than standing at the left of a wide tile. A mockup slide draws the variant the deck names and a design slide its
named frame, each scaled to fill the slide; Escape leaves. It opened as a
420 px dialog with the slide small in its middle. Arrows and Page keys move (a field, slider, or tab strip that reads arrows
keeps them), the position reads in tabular numerals, fullscreen is offered
where the browser has it, and the Notes toggle (off each time Present opens,
absent when no slide has notes) shows the current slide's notes — which, like
a design's frame notes, are the presenter's and never leave the host. A design
frame slide draws its static page; a mockup slide its frame drawing; a data
block the surface it already is. A deck whose slides name no block the reader
holds offers no Present. Present on a plain design block keeps today's
behavior. A picture export of a Canvas that holds a deck draws the deck as
Present does, every slide finished at 1920 by 1080 in the Canvas's look,
without its notes or a chart's data disclosure (a control on screen): one
PNG per slide, one PDF of a 16:9 page per slide, or a PowerPoint file. The
preview page draws the whole Canvas's deck, so a design slide shows the one
frame the deck names, a mockup slide the one variant it names, and a typed
slide its block in its layout with its title,
takeaway, header, and footer, its images resolved as the thread resolves
them. A design the deck does not place keeps its own full-size sheets after
the deck's slides in the PNG and PDF forms, so presenting one Canvas drops
no screens it holds beside it. A Canvas with no deck keeps today's picture
behaviour.

The deck's PDF prints the slides themselves, so their text stays
selectable, wherever print keeps what the slide draws. A design slide is
drawn for print same-origin with exact colour (it still runs nothing). A
slide prints as its picture instead when anything in it casts a box or text
shadow or a drop shadow, blurs what is behind it, or sits in a frame that is
not same-origin, runs script, or does not print with exact colour. Measured
in the host's browser: print drops an opaque frame's page ground even with
exact colour, draws a large box shadow as a solid block, and drops a
backdrop blur, while a same-origin frame with exact colour keeps its ground,
gradients, and filter blur, and its text is selectable. The slide kit uses
no shadows, so its slides print as text.

The **PowerPoint (slide pictures, not editable)** form for a destination
(`pptx` without an editable deck choice) is a deck’s slides
alone, written without a dependency as the Word export is: one 1920 by 1080
PNG per slide across a 16:9 slide, with the slide's title in the title
placeholder beneath the picture and as the picture's description, so the
outline and a screen reader name every slide. A slide's title is its own,
else its frame's, its block's title, a heading's text, or a metric's label,
else "Slide N". The slides are pictures and their text cannot be edited:
the format reads "PowerPoint (slide pictures, not editable)", the card says
so, and the file's description does too. Translating HTML and CSS into
editable shapes would need a second layout engine. **Save as PowerPoint
(.pptx)…** and the [editable folder copy](#canvas-export-destinations) use
native shapes only for supported typed slides. A Canvas with no deck is
not offered the picture form, and a
destination that takes nothing else is listed as refused with the reason; a
request for it anyway is refused before anything is drawn. The folder
destination offers it; an older host's journal skips an
export record it cannot read, as it skips any. A share carries the
deck whole at share version 14 except its
notes, which a shared deck walks without; from share version 23 it carries
each slide's title, takeaway, and layout and the deck's header and footer, and
never its transition; from share version 33 it carries each slide's builds,
except a build on a table row, whose rows a share carries without their ids,
so the share viewer's Present steps through them and the public link steps
through them by its links
([Canvas public links: Viewer safety](canvas-public-links.md#viewer-safety)).
A share before version 33 draws each slide finished; the `data-deck` recipe starts from
the document's own numbers. Share versions 12 (flow), 13 (mockup library), and
14 (deck) each need the share kit synced and the public share service deployed
before a desktop release publishes them, as
[Canvas public links](canvas-public-links.md#the-service) requires.

**On the phone and as one picture.** The phone shows a deck as its slides,
one at a time, with Previous and Next and the slide's place ("Slide 2 of
5"). Each slide is the picture the computer draws of it: the reader file
route (`POST /api/canvas/html-file`) answers its `slide-png` form, which
names a deck of the version and one of its slides, with that slide as a
1920 by 1080 PNG (`ready-binary`, `image/png`), drawn finished by the
preview page as the PNG export draws it, in the Canvas's look or else in the
reader's `frameTheme`. The form is a read under the same window
authorization as the HTML file (a paired device's read grant included): it
names no destination, holds no approval card, journals nothing, and goes
back only to the reader. The host draws the deck whole once per version and
the frame theme it resolves to (light when none is named) and keeps the
three decks drawn most recently, so stepping through a deck draws it once,
and a reader who asks while it is drawn waits for that drawing. The host
draws pictures one at a time, exports and shares' stills included, since
each starts a browser of its own; four more may wait their turn, and one
past those answers `unavailable`, "This computer is drawing other pictures.
Try again in a moment." A drawing holds its turn for two minutes at most
(`CANVAS_PICTURE_DRAWING_DEADLINE_MS`): one still running then has its
browser closed, gives its turn to the next, and answers `unavailable`, "The
browser took too long to draw this deck." (an export says so of the Canvas),
and a drawing that ended so, or was refused, is not kept, so the next reader
draws again. A host with no browser, or one that cannot
draw the deck, answers `unavailable` with the reason, and the phone then
shows the slide's title, its block as the phone draws blocks, its takeaway,
the deck's header and footer, and the reason. The phone reads the deck as
the window does, notes included, but does not show the presenter's notes,
and its Copy snapshot lists the deck's slides by name and takeaway, without
them.

### Slides in a layout, builds, and the presenter view

From Canvas schema version 37 a deck looks designed on every slide. An older
runtime refuses a deck or image that uses any field below, and the version is
one constant (`CANVAS_DECK_KIT_SCHEMA_VERSION`).

- **Any block is a slide.** Beside the kinds above, a slide may show the
  diagram family (`diagram`, `sequence`, `state`, `er`, `swimlane`,
  `mindmap`), an `image`, `math`, a `map`, a `plan`, or `rich-text`.
- **A typed slide in its layout.** A slide may carry a `title` (at most 120
  characters) that states its takeaway, a `takeaway` line (at most 240), and a
  `layout`: `headline` (the title over the block, the takeaway under it),
  `split` (the title and takeaway beside the block), `full-bleed` (the block
  fills the slide, the words on a scrim of the slide's ground, a picture
  cropped about its focus), or `big-number` (a metric's value as large as the
  type scale goes, with its label). Left out, a metric takes `big-number`, an
  image `full-bleed`, and every other typed block `headline`. A design slide
  lays itself out with the [slide kit](canvas-visuals.md#design-frame-kit)
  and takes a `title` only, as its name in the list: a layout or takeaway on
  it, or `big-number` on anything but a metric, is refused
  `deck-slide-layout-refused`.
- **The deck's frame.** A deck may carry a `header` and a `footer` (each at
  most 80 characters), drawn on every typed slide with the slide's position
  ("3 / 12"). A design slide is given the position as its page's
  `--oct-slide-label` token, which the kit's `oct-slide__count` reads, so its
  footer counts without script.
- **Drawn once, everywhere.** Every slide is drawn at 1920 by 1080 and scaled
  as one picture: in the deck's grid, which shows each slide 280 px wide
  over its number, name, and the start of its notes; on Present's
  stage; in the presenter's next-slide view; on the audience display; and in
  an export. A typed slide's sheet is laid out at half that size in the app's
  type scale and drawn at twice it: its title at the `3xl` step reads about
  72 px of the 1920, and the block inside is drawn narrower than the body and
  scaled up to fill it, at most one and a half times, so a chart's 12 px
  labels read about 36 px.
- **A slide's block is still.** Wherever a typed slide is drawn, its block
  shows what it holds and none of its controls: a table has no filter,
  grouping, columns, or sorting; a chart no legend toggles or data
  disclosure, and its marks take no focus; a board no zoom; a map no zoom,
  tiles, pins, or stops to select; a plan no view switch; math no source to
  open; text no copy control on its code and no file to open from a path;
  and no figure, region, or wide table takes focus. Scaled to a thumbnail a
  control's padding falls below a pixel, and on a slide nobody reaches it to
  use it. What a control disclosed stays readable: a chart's values are
  there for a screen reader, after a name that says they follow. The
  document keeps every control on the block itself.
- **Builds.** A slide may list up to 12 builds, each an `anchor` and an
  optional `entrance` (`appear`, the default, `fade`, `rise`, `scale`, or
  `wipe`). An anchor is a `data-octant-id` in the design slide's frame, a node
  or group of a diagram (its edges follow when both ends are shown), a
  participant or message of a sequence, a state or transition, an entity or
  relationship, a lane or step, a mind map's node (its branch follows it), a
  series of a bar, line, or area chart, or a keyed table row. An anchor the
  slide does not draw is refused `deck-build-anchor-missing`, the same anchor
  twice `duplicate-deck-build`. Present steps through a slide's builds before
  it moves on (the bar reads "Build 2 of 3"), and Previous takes a build back,
  then shows the slide before as it was left, finished. On a typed slide the
  host marks each built element still hidden, arriving, or shown. On a design
  slide it writes the build rules after the author's stylesheet and the
  starting step on the page's root (`data-octant-step`) in the page itself, so
  its first paint is never the finished slide, then sets each later step on
  the live page, so the frame still runs nothing; a design slide with builds is drawn `allow-same-origin` for that,
  never with `allow-scripts`. The thumbnails and exports draw every slide
  finished. A share carries the builds from share version 33 (a table row's
  builds stay behind), and the share viewer's Present steps through them as
  this one does.
- **Transitions.** A deck may cross its slides with `transition` `none` (the
  default), `fade`, or `push` (in the direction Present moved). A build step
  never transitions.
- **Motion and Reduce motion.** An entrance and a transition each run once
  over `--oct-motion-panel` on the standard curves
  ([DESIGN.md: Motion](../../DESIGN.md#motion)). Under Reduce motion, in
  Octant's settings or the system's, a build shows at once and a slide
  replaces the last; the setting reaches a design slide's page as
  `data-octant-reduced-motion`.
- **Presenter view.** Present's **Presenter view** sends the slides to an
  audience window and keeps the presenter's own: the current slide, an
  elapsed clock, the next slide, and the slide's notes. The audience window is
  a blank page of the app's own (`about:blank`, named
  `octant-present-audience`) that the player draws into; it loads nothing and
  holds no script of its own, takes the same keys, and closes with Present.
  It wears the app's styles and follows them while it is open, so a change of
  theme or Reduce motion reaches it, and its slides are measured in its own
  window. On desktop it carries the app window's frame and WebRTC guards and
  opens full screen on a display the app is not on, or as a window
  when there is one display. Apart from the
  [menu-bar chat](workspace.md#desktop-menu-bar), this is the only blank
  window a desktop page may open. It navigates nowhere and opens nothing. In a
  browser it is a pop-up the presenter moves to the other display; when the
  browser refuses it, Present says so and keeps the Notes panel.
- **Craft and checks.** `describe` with guide `deck` returns the deck craft
  (a story arc, one idea a slide, a title that states the takeaway, a layout
  chosen for the content, numbers that say what they mean, builds only to
  pace a reveal, detail in notes), the slide kit, the builds, and a finished
  example the host admits. `preview` warns, and never refuses, when a slide
  asks more than 60 words of its reader (`deck-slide-wordy`: a design
  frame's text, or a typed slide's title and takeaway with the text its block
  draws, such as a table's headings and cells, a chart's titles, series, and
  categories, and a diagram's labels; an image's alt text and the notes never
  count), when a diagram slide holds more than 12 nodes or 2 crossing lines
  (`deck-diagram-dense`), and, measured in a design slide's frame, when text
  falls under 32 px (24 px in a header, footer, or caption;
  `slide-text-small`), runs into the 96 px side or 72 px top and bottom
  margins (`slide-text-outside-margins`), or sits over a picture without a
  scrim (`slide-text-over-picture`), and when the deck's design slides do not
  share one header or footer in one place (`deck-frame-inconsistent`; a title
  or section slide sets its own). Any diagram with more than 30 nodes or 6
  crossing lines is named `diagram-dense`.
- **Propose a deck** gives each typed slide the layout its kind suits.

### Interactive slides

From Canvas schema version 52 (`CANVAS_RUNNING_SLIDES_SCHEMA_VERSION`) a
slide may show a frame of a design that runs script, so a slide can hold a
3D scene, a simulation, or a scripted animation built with the
[library kit](#the-library-kit). An older runtime refuses such a deck as a
declared future version. Nothing about the running tier changes: the page is
the design's own, run exactly as its Run runs it, under the same ticket,
page route, sandbox, policy, bridge, watchdogs, desktop prototype host, and
Allow network switch
([threat model F6 and F8](../security/canvas-html-frames-threat-model.md)).

- **A still everywhere but Present.** A running slide is its still in the
  deck's list, in Present before Run, in the next-slide view and the slide a
  transition leaves, in every picture of the deck (PNG, PDF, PowerPoint, and
  the phone's `slide-png`), and in a share until its viewer runs it. The
  still is the host's picture of the slide's running page: the preview page
  starts it from the frame the slide names and takes it once it has run for
  800 ms, counted from when its frame has loaded rather than from when the
  page around it was ready, as every picture of a running design is taken. A design in the
  workspace theme is drawn in the picture's theme, as its page runs: the
  Canvas's look, else the theme of the window or phone that asked, else
  light. Until that arrives, or where the host has no browser, the slide
  draws its page's markup without script.
- **The frame the slide names.** A running slide's page starts at the frame
  the slide names, and a document design's page then shows that frame alone,
  since the slide clips to one viewport; a design run from its own block names
  no frame and reads whole. The still, Present, the share viewer, and a public
  link draw the same frame.
- **Run in Present.** Present on a deck that holds a running slide offers
  **Run** in its bar, once each time it opens, and nothing runs before it.
  After Run, the slide on screen runs while it is shown and stops when
  Present leaves it, so at most one page runs; its neighbours stay stills.
  The bar shows **Running** and **Stop**, outside the page and in full screen
  too; Stop returns the slide to its still until Run is chosen again, and
  hands the keyboard to Run. A page that stops on its own, or cannot start,
  says why under the bar and the slide returns to its still. In a browser,
  where a running page is not network-contained, the line under the bar says
  so before Run; with Allow network on it says the slide can fetch public
  addresses. With the presenter view open the page runs in the audience's
  window and the presenter's bar holds Running and Stop.
- **Present's steps.** A running page the presenter clicked into keeps every
  key while focus is inside it, the arrow and Page keys and Space included,
  in a browser's frame and on the desktop's surface alike: a browser's frame
  never passes its keys to Present, and the desktop's surface is an
  application in the app's page, which Present leaves any key pressed in, as
  it does a field's. The desktop's reserved shortcut leaves it for Stop. Elsewhere in
  Present, the arrow and Page keys, Space, and Next and Previous offer the
  step to the page first: the bridge raises a cancelable `octant-step` event
  in the page whose `detail.step` is `next` or `previous`, and answers whether
  the page cancelled it; a page that names reveal.js has the kit answer for
  it unless it listens itself ([the library kit](#the-library-kit)). The
  deck moves when the page did not use the step,
  when no answer comes within half a second, before the page's first
  heartbeat, and in a browser when the page runs in the audience's window,
  where the presenter's window is not the page's parent and cannot ask it.
  Steps pressed while one waits are offered in turn. While a slide runs,
  Next and Previous stay enabled at the deck's ends, since the page may hold
  a step of its own. The question carries the step and an id, the answer
  that id and whether the page used it, and neither grants anything else. A
  page that claims every step keeps Present on itself until the presenter
  chooses Stop or leaves Present, both outside the page.
- **No builds.** A running slide steps through itself, so a build on one is
  refused `deck-build-running-slide`.
- **Shares.** From share version 34 (`CANVAS_SHARE_RUNNING_SLIDES_SCHEMA_VERSION`)
  a share carries a running slide and its `still`, an image the host draws
  when the share is made, in the Canvas's look or in light, and counts it
  against the share's image budget; a still past that budget, or one the host
  cannot draw, leaves the slide without one, and it reads as its title. The
  share viewer's Present runs the slide after Run as Present does here. A
  public link shows the still and **Run slide**, and runs only the slide the
  viewer ran ([Canvas public links: Viewer safety](canvas-public-links.md#viewer-safety)).
- **HTML.** A Canvas's HTML file draws the design a slide shows as it draws
  that design anywhere: the running page, sandboxed (F11).

## Shares

A share names the Project it is taken from, and a reader's access is judged
against that Project, so a Canvas owned by a Chat thread outside every
Project takes no Project share: the share overview answers no authority for it, and a
share request is refused `scope-mismatch` with the reason. The person can
share it through the export destinations instead, which need no Project
(maintainer request, 2026-11-12): **Export…** offers a window in Chat the same
destinations for it as for any Canvas (the folder, which is the host's export
folder, and the link destinations such as a gist or a sharehtml.org page), each
behind the same approval card, and the export is journaled with the Canvas. A
window in another mode is offered none, as it cannot open the Canvas.

A [thread snapshot](canvas-public-links.md#thread-snapshots) is a private
document owned by its source thread. The host resolves the current binding
or verified checkout as for a hand-off document. Chat keeps its current
Project or the unfiled scope. The document has no source manifest or execution
authority. The person can review and edit the private copy before approving
a public export.

A public link carries the same blocks without host, Project, thread, or
source identity; its rules are in [Canvas public links](canvas-public-links.md).
A share carries every block kind and field a Canvas holds except source ids
and the action block it refuses (see the `design` block). From share version
18 it carries every image the document displays, an image block's generated
image and each image a design's frames or stylesheet name (a declared image
nothing names, or one named only inside a comment, is never shown and never
carried), as bytes in the document's `images`,
resolved under the version's own authority when the share is made and named
only by the share's own references (maintainer decision, 2026-11-22; see
[Canvas public links](canvas-public-links.md) for the limits and the card).
The Share dialog has two parts. **For other people** comes first: this artifact's
public links, or that they are off and where they are turned on, and **Export a
copy…**. **For you, on this Mac** keeps a snapshot: one line on what it is, its name
and how long it opens, side by side, and one box to tick per thing the person
agrees to. Snapshots already kept follow. The answers stand in the footer, whose
**Keep snapshot** says "Tick the boxes to keep a snapshot." while one is missing.
The dialog is not only about the snapshot, because a person who presses Share
wants somebody else to see it.
The share panel shows each image an authenticated snapshot would copy, as
thumbnails beside the consent ticks, and the share request names their
digests (`acknowledgedImages`); the host refuses a snapshot that would copy an
image the request does not name as `consent-required`, so what leaves is what
the person saw. This is part of the existing consent, not a further tick.
An authenticated snapshot is journaled with each image named by its SHA-256
and no bytes: the host keeps the bytes for that snapshot in its managed
attachment store (`canvas-share-images`, one scope per snapshot, one file per
digest) before it records the snapshot, adds them when an allowed reader opens
it after checking them against the digest, drops an image whose bytes are gone
or changed with every reference to it, and removes them when the snapshot is
revoked or its Canvas is purged; replaying a recorded share keeps nothing
new, so a revoked snapshot never gets its bytes back. A host that stops between keeping and
recording leaves only bytes no snapshot names, which the next start removes before it keeps any new share. A snapshot's prototype, run from
its ticketed page, draws its images from the same bytes, never from a live
read. _Rationale:_ the journal is
replayed and synced, so image bytes there would cost every start and every
replica; the managed store is the existing digest-checked file store that
generated images and captures already use. A table
column keeps its number format and display, a table row leaves as its cells
without the `id` comments anchor to, and a board keeps its own layout. Because
the row id is the only Canvas version 13 field and a share drops it, a share at
version 6 named a block authored at version 13 as version 12. Share version 7
carried the version-14 chart types, so it named blocks up to version 14, share
version 8 carries the version-15 dashboard, so it named blocks up to version
15, and share version 9 carries tabs, columns, diagram styles, and the Gantt
view, so it names blocks up to version 19. Share version 10 carries a design's
frames and accompanies no Canvas version, and share version 11 carries the
version-21 design and diagram fields, so it names blocks up to version 21.
Version 22 adds only a chart's title, subtitle, and point callouts, which a
share still strips: a shared chart leaves as its readings and is named as
version 21. Share version 12 carries the flow block, so it names blocks up
to Canvas version 23, share version 16 carries the choice block, and share
version 17 carries a decision form's sections and notes, so it named blocks up
to Canvas version 29. Share version 18 carries the images a document
displays, which an image block draws from Canvas version 30, so it names blocks
up to Canvas version 30 (`CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION`); the share
service must learn each before a desktop release publishes one.
Share documents version independently of Canvas documents: a treemap, a
heatmap, a bar list, a chart's or a table column's number format, a table
column's display, and a board's layout arrive with share version 3, and a
comparison matrix with share version 4, math with share version 5, the
mockup catalog with share version 6, the funnel, radar, and sankey charts
with share version 7 (whose blocks may name Canvas version 14), the dashboard
with share version 8, and tabs, columns, a diagram's edge styles and tones,
its group tones, and a plan's `gantt` view with share version 9, and a
design's frames with share version 10, and a brand and the richer diagram
fields with share version 11 (frame notes never leave), the flow block
with share version 12, the mockup library with share version 13, the deck
block with share version 14 (a deck's presenter notes stay behind, as a
design's frame notes do), flow callouts with share version 15, and the
choice block with share version 16 (whose blocks may name Canvas version 27),
and a decision form's sections with share version 17 (Canvas version 29),
and the images a document displays with share version 18 (Canvas version 30),
and the `map` block with share version 21 (Canvas version 34),
and a [look](#looks) and a brand's look fields with share version 22
(Canvas version 35), and a finished document's header, figure numbers, and
notes with share version 25 (Canvas version 39), and the waterfall, bullet,
and slope charts with share version 29 (Canvas version 48), and a chart's
data story with share version 30 (Canvas version 49), and a sheet's
summaries, as the tables the host computed, with share version 31 (Canvas
version 50), and a picture on a whiteboard with share version 32 (Canvas
version 51), and a slide that runs script, with its still, with share
version 34 (Canvas version 52), and a sheet's ranges in a format of their own
with share version 37 (Canvas version 55), and a dashboard's filters as the
host worked them out with share version 38 (no new Canvas version), and the
rows behind a metric or table drawn from a sheet with share version 39 (Canvas
version 56), so a share
that declares an older version
and carries one is refused as a future version.
A `tabs` block has 2 to 12 panes, each a short label and the block ids it
shows; a `columns` block has 2 to 4 tracks, each the block ids it stacks.
Both name blocks the same document holds rather than nesting them, so each
child keeps the identity a comment anchors to, a revision edits, and a share
carries. The domain policy refuses a name that holds no block
(`dangling-layout-child`), a block placed in more than one pane or track
(`repeated-layout-child`), and a group or an action inside a group
(`nested-layout-group`); a pane or track may hold a dashboard. A pane without
a label fails the schema, and groups count against the ordinary 128-block
budget. The renderer, the shared snapshot, and the Markdown/HTML export draw
each child inside its group once, through the shared reading order, and never
again in the block list; export reads a tab as a heading over its blocks and
columns in track order, and the artifact preview SVG draws the children in
that order. Tabs are a `tablist` whose arrow keys,
Home, and End move between tabs; which tab is open is the reader's view state,
sends nothing to the host, and journals nothing. Columns fold to one track
when the Canvas itself is narrow.

## Map block

A `map` block (Canvas schema version 34, share schema version 21; maintainer
request, 2026-12-05) renders geographic stops, routes, and itineraries without
ad-hoc JavaScript or unsolicited network traffic. It holds at least one and at
most 64 `markers` (each with a unique `markerId`, `label`, `lat` in
`-85.051129..85.051129`, `lng` in `-180..180`, and optional `order`, `category`,
`note`, and `tone`) and up to 16 `routes` (each with a unique `routeId`,
optional `label`, `style` of `solid` or `dashed`, `tone`, `distanceLabel`,
`durationLabel`, and either `markerIds` naming markers in order or explicit
`points` up to 256 coordinates), plus optional `title`, `subtitle`, `center`,
`zoom` (`1..18`), and `height` (`180..640`). Domain policy (`validateMap`)
refuses empty marker lists, duplicate marker or route ids, dangling route
marker references, and routes with fewer than two resolved points.

Maps project deterministically through pure Web Mercator math
(`layoutCanvasMap`) and render **offline by default** as a vector graticule
with routes, numbered pins, an interactive stop list, dynamic scale bar, and a
disclosed accessible Data table. The scale stands over the bottom left corner,
so a coordinate line that would label itself there is drawn without its label. No network requests occur on load, in headless
`preview`, in HTML/Markdown exports, in artifact thumbnails, or in shares.

When the person views a Canvas containing a `map` block from a local window or
a host-person paired device, the block offers an explicit opt-in **Map tiles**
toggle (off by default). Enabling it requests integer tile coordinates from the
host proxy `GET /api/canvas/map-tile?canvasId=...&z=...&x=...&y=...`. The host
enforces host-person standing, Canvas read authorization, presence of a `map`
block, integer coordinate bounds, pinned public-IP fetches strictly to
`https://tile.openstreetmap.org/{z}/{x}/{y}.png`, redirect refusal, 512 KiB
streaming size cap, PNG/JPEG/WebP magic-byte sniffing, per-minute and
concurrency rate limits, and bounded memory + disk caching
(`<dataDir>/canvas-map-tiles`). Tiles are displayed as `blob:` URLs revoked on
unmount with `© OpenStreetMap contributors` attribution, requiring no CSP
widening and no direct browser-to-tile-server traffic. The `route-itinerary`
document recipe combines `map`, `metric`, `plan`, and compact `choice` blocks.
The map's zoom is the control every board has (out, in, **Fit**) without the
reading: a tile level says nothing to a person looking at a route.

## Whiteboard block

A `whiteboard` block (Canvas schema version 45, share version 27; maintainer
direction, 2026-12-19, in [Artifact enhancements](artifact-enhancements.md#new-artifact-kinds))
is a freeform board for working ideas out: notes, text, shapes, connectors,
and named sections at whole-point positions. It holds 1 to 200 `items`, up to
200 `connectors`, and up to 24 `sections`, with an optional `title`:

| Part      | Fields                                                                                                                                                    |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Note      | `itemId`, `type: "note"`, `text` (at most 280 characters), `x`, `y`, optional `width` and `height` (24 to 2,000, default 160 square), `tone`              |
| Text      | `itemId`, `type: "text"`, `text`, `x`, `y`, optional `width` (default 240) and `size` of `body` or `title`                                                |
| Shape     | `itemId`, `type: "shape"`, `shape` of `rectangle`, `ellipse`, or `diamond`, `x`, `y`, `width`, `height`, optional `label` (at most 80 characters), `tone` |
| Connector | `connectorId`, `from`, `to`, optional `label` and `style` of `arrow` (the default), `line`, or `dashed`                                                   |
| Section   | `sectionId`, `label`, `x`, `y`, `width`, `height`, optional `tone`                                                                                        |
| Picture   | `itemId`, `type: "image"`, `imageBlockId`, `x`, `y`, `width`, `height` (from Canvas schema version 51, share version 32)                                  |

Positions are the top-left corner in board points, from -20,000 to 20,000. A
tone is `neutral`, `accent`, `success`, or `danger`. A tint groups notes and is
not a status, so a board has no warning tint, whose role reads as amber. Domain
policy (`validateWhiteboard`) refuses a repeated item, connector, or section
id, a connector to an item the board lacks, and a connector from an item to
itself. Items count toward the Canvas's diagram node budget and connectors
toward its edge budget.

A note is paper: the surface raised 11% towards white, white on a light page
and clear of the ground on a dark one, with a tinted note at 34% of its tone
over that paper and no outline. A section is an 8% wash of its tone, with no outline
either, so the notes in it are what stands out. At a sixth of the tone over the
bare surface a dark board's notes could hardly be told from the page. The
board's name and its controls share one row, and the controls stand alone at
the start where the document's heading has said the name.

**Pictures on a board** (Canvas schema version 51). A picture item names an
`image` block of the same Canvas and gives it a box; the board draws that
block's picture whole inside the box, centred over a faint frame, and the
block reads in the board instead of again where it sits in the document.
Pictures draw first on every surface, below connectors, notes, shapes, and
words, so a picture never covers a note or a connector's label. A selected
picture shows its name with a small Remove from board button beside it.
The picture's source and alt text stay on the image block, so it resolves
under the version's provenance, is kept, captured, or generated, and is
checked exactly as an [Image block](#image-block) is; the board item holds
only the name and the box. The board draws only the picture, so it places a
bare one: the policy refuses an image block that carries a figure, caption,
or badge, which the board would drop without a word, and one that draws no
picture (a source's description), which would leave an empty frame. The
refusal tells the agent to remove the figure, caption, or badge from the
image block, or to keep the image in the document. It also refuses a name
that holds no image block and a board that places one image twice
(`whiteboard-image-refused`); an image placed by two boards, or by a board
and a dashboard, group, flow, or deck, is a block placed twice
(`block-placed-twice`). A picture has no words of its own: the board's list
reads it as "Image:" and its alt text, its frame reads "Loading image" or
"Image unavailable" until the host answers, and removing it from the board
leaves the image block where it sits, read in the list again. Why name a
block rather than hold a source: a source on the board would need its own
resolution, kept-copy sweep, share carrying, and export path beside the
image block's, and two paths to one picture drift apart.

**Sections file notes.** An item belongs to the section its centre falls in,
and to the smallest one when sections nest, so moving a note into a section
is all it takes to file it. One pure layout (`layoutCanvasWhiteboard`) places
every item, wraps its words at fixed type sizes, and ends each connector on
the outlines it joins, so a note breaks its lines in the same places in the
app, the phone, an export, and a public link. `whiteboardOutline` reads the
same board as a list: each section's words top to bottom and left to right,
then what lies outside every section, then the connections. That list is how
the board reads without its picture.

**Working on a board.** A board zooms, pans, and fits like a diagram board.
On head, with the document's edit runtime, a person drags a note, a shape, or
a section by its label band (a section carries the notes filed in it),
nudges a focused item with the arrow keys (Shift for larger steps), writes an
item's words on the item itself, adds a note in view ready to write on, and
removes an item with its connectors. A new note stands in the middle of the
view, or, where something stands there, in the nearest free place beside what
is on the board and in line with it, so it never covers a note; a board zoomed
in past that place fits itself to show it. A fitted board shows at least 720 by
480 points, so a board of one note has room for the next ones around it and is
never blown up to fill its frame. A double-click, Enter on a focused item,
or **Edit words** beside the picked item's name under the board opens the
words in the item's own size and place; leaving them (or ⌘Enter) keeps the
whole change as one edit, and Escape leaves them as they were. Each change is a local edit journaled through the Canvas's own
edit session, so it saves, undoes, and conflicts like any other block edit.
Comments anchor to an item as a node. A board keeps at least one item.

**Turning a section into another kind.** With a section picked, the board
offers Diagram, Outline, and Deck. Choosing one sends a turn to the Canvas's
own thread, the way a comment to the agent does, with the section's notes in
reading order and the connections inside it. The agent reads the Canvas,
adds the new block right after the board, and keeps the board and every
other block as they are. The board sends nothing itself and is offered only
on head with a queue to the thread. The agent works through the existing
Canvas tool and its policies; `describe` for `whiteboard` returns the schema,
guidance to cluster notes in sections 180 points apart, to place a picture
by naming its image block, and to keep a person's positions and words, and
a worked workshop board, and the
`workshop-board` recipe opens as a board with one note to write over: its words
are a hint in the muted ink, writing on it starts empty, and leaving it empty
keeps the hint.

**Everywhere it is drawn.** The phone draws the board from the same layout
as native views scaled to the screen, then the board as a list. A share
carries it from share version 27 and the public link draws it as SVG without
script, with the list under it. The HTML and PDF exports draw it, scaled down
to the export's width when wider, with the list as its reading; Markdown
writes the list. Thumbnails draw the clusters without words. Word, Excel, and
PowerPoint do not carry a board. A picture draws everywhere the board does:
the app and a PNG or PDF from the image block's own picture, the HTML export
from its inline copy under the file's image budget, and a public link from
the share's own address for that image (share version 32); the phone draws
its frame and lists its alt text. Where the picture is not to be had, its
frame carries its alt text.

## Plan block

The catalogue includes a `plan` block: phases, and one list of tasks that each
name their phase, carry a status (todo, doing, blocked, done), and may carry an
owner, estimate, acceptance notes, dates, dependencies on other tasks in the
block, and manifest source ids. The domain policy refuses a task in a missing
phase, a dangling or circular dependency, or a missing source. Tasks are not
nested in phases because nesting puts a task's dependencies past the Canvas
depth budget. The renderer offers checklist, status-board, timeline, and Gantt
views; switching is a reading choice and revises nothing. A plan may name
`gantt` as its view from Canvas schema version 19. The Gantt view is a reading
of the same tasks, not a block that restates them: the pure
`layoutCanvasPlanGantt` places one bar per dated task (by phase, then start)
from its start to its due day, a one-day bar when only one date is given or the
due day precedes the start, elbow arrows from each task waited on to the task
that waits, week or four-week ticks, and the undated tasks in dependency order
under the chart. Duplicate task ids and circular dependencies are refused as for
any plan. Bars take the status tones, and the status is also written beside each
title. The Markdown/HTML export reads each task's days from the same layout. A shared snapshot keeps the
plan but drops its source ids. A person sets a task's status from its mark;
`/api/canvas/plan-revise` journals that as a new `canvas.version-appended@1`
version, admitted by the pure `admitCanvasPlanTaskRevision` policy (the block
must be a plan, the task must exist, the sequence must be the head). As with a
drag, the host stamps its own `local-user` actor and the renderer shows the
change at once, putting it back with the host's reason when refused. Agent
revisions and person changes share one history, so the agent reads the change
when it next reads the Canvas. In a Work or Code Canvas, an open task offers
Start, which opens a new-thread draft in the Canvas's own Project with the task
(and its acceptance notes) written in. It creates nothing and grants nothing: the
person sends the draft like any new thread, and the thread gets that mode's
ordinary authority. A Chat Canvas offers no Start, because a Chat Project has no
folder to bind.

### Code plan execution preview

In a Code Canvas tab or side panel with a verified checkout in the same
Project, **Preview** reads one plan block. It is a local view choice alongside
Checklist, Board, Timeline and Gantt. It does not change the saved view.
Opening it refreshes version history. The block ID, full version ID and
sequence identify the selection. Only a saved version matching the current
ID and sequence can show readiness. Pending edits, an unverified history
or an older version withhold it. Following a different version or losing
the verified checkout ends the preview until the person selects it again.
An older version, an unverified history, a changed plan and a plan over the
limits are each said in a row alert that asks for attention, not in the red
of a failure. The unverified history carries **Check again**.

The preview uses the Canvas graph check and dependency order. It also rejects
repeated prerequisites and applies the [reviewed plan limits](agent-runs.md#delegate-or-run-a-reviewed-plan)
to the whole block, including completed tasks. A plan with more than 20 tasks
or more than eight prerequisites on one task stays intact. The preview names
the excess and asks for a smaller plan. Canvas still accepts 256 tasks and
16 prerequisites per task.

Each row shows its task ID, title, owner when given, dependencies and readiness.
Only a to-do task whose prerequisites are all done counts as ready. A blocked
task holds dependent to-do tasks, including through other blocked tasks.
Doing and done stay distinct and never count as new starts.

**Agents at once** estimates how many ready tasks could start together.
Each preview opens at three. Choose one to eight with the keyboard or pointer.
The first ready tasks in the displayed dependency order fit the limit. The
remaining ready tasks would queue for an Agent. A task waiting on unfinished
prerequisites names them and takes no slot. Changing the limit updates the
rows and announces the new counts. The choice belongs only to this preview
of this block and version. It changes no saved data or settings.

The estimate checks no provider, access, spend or live capacity. It starts
no work, incurs no charges and records no run. The checklist's **Start**
still opens a draft.

## Choice block

A `choice` block asks the person to decide from inside the Canvas. It holds a
prompt (at most 1,024 characters) and one or more questions in the inline
questionnaire's per-question shape (`CanvasChoiceQuestions`: a distinct id, a
prompt, `single` or `multiple` selection, one to twenty options with a label,
an optional description and recommended flag, optional `minSelections` and
`maxSelections`, and `allowCustom: false` to withhold a written answer; see
[Workspace: inline questionnaires](workspace.md#inline-questionnaires)). The
block has **no limit on how many questions it holds**, and its answer has no
count or size ceiling of its own (`CanvasChoiceResponse`,
`validateCanvasChoiceAnswer`). The inline questionnaire's four-question,
16 KiB-answer ceiling protects a conversation from an interruption; a Canvas
is a page, and a long decision list is its case. The two use separate schemas,
so neither bound can leak into the other. The one limit left on a send is the
thread message queue's own prompt bound, which the host refuses with its
reason. Lifting the count changed no document shape, so it carries no new
schema version: a reader older than this change refuses a block with more than
four questions as invalid. The
definition schema decodes it strictly, so a block that carries an answer or
any other field is refused; it arrives with Canvas schema version 27. The
block holds no answer, journals nothing, and grants nothing: it is a question,
and the answer is the person's own message.

From Canvas schema version 36 a choice block may carry `candidates`: one to
twenty entries, each naming one of its questions, one of that question's
options, a Canvas id, and `keep`, `look` or `template`, once for each option
and kind. An option with a candidate stands for the look that Canvas wears,
or for that Canvas as a template, and the block offers to keep it once the
person has chosen it ([Making a look or a template with an
agent](#making-a-look-or-a-template-with-an-agent)). The agent only names the
Canvas: the Canvas tool refuses a candidate whose Canvas this thread did not
make, and keeping is the person's own library request from their window,
which the host checks as it checks **Save this look** or **Save as
template…**; what it keeps is the Canvas, at the version, the host pinned
with the person's answer. The answer the agent reads is unchanged. A share and a public
link drop `candidates` and the exports ignore them, and a template made from
the Canvas drops them and lists the block among what it left out, because
the Canvases they name stay on this host. The phone draws the question without the offer.

The sidebar draws the questions with the questionnaire's controls (or the
save-as-you-go Decision Form when the host's answer store is present). A compact
`choice` block (at most 4 questions, no `sections`, at most 8 options per
question; `isCompactInlineChoice`) may also be rendered and answered inline in
its owning thread when `presentation` is `inline`: a single-question compact
choice whose options carry no descriptions draws as a horizontal quick-reply
pill bar beside an explicit **Send** button (with an optional `Other…` inline
text input when `allowCustom` is not `false`), while a 2–4 question compact
choice draws the questionnaire card inline. Inline choices verify that the
Canvas's `provenance.mode` and `provenance.threadId` match the open thread
before enabling Send and journal `canvas-choice-answers` inline only for a
choice whose chosen option stands for a look or a template, which is recorded
as the person's saved answer as they send it so the host can pin what it stood
for ([Making a look or a template with an
agent](#making-a-look-or-a-template-with-an-agent)); long or
sectioned decision forms stay read-only if expanded inline so their saved-answer
workflow stays in the sidebar. Choosing
edits a draft in that view only; **Send** / **Send to the Chat thread** (or Work, or
Code) sends it. Sending enqueues one message on the Canvas's owning thread
(the thread its provenance names) through that thread's message queue from
the window the person is in, the same queue a composer send uses: an idle
thread takes it as its next turn through the mode's ordinary turn admission,
and a running turn keeps it queued behind with the queue's usual holds (see
[Architecture: accepted message queue](thread-data.md#drafts-and-accepted-messages)). It
is never a host-initiated turn and never an approval, and it runs under the
thread's existing authority. The message is host-framed text naming the
Canvas by title and id, the block by id and prompt, and each question with
the chosen labels or the written answer:

```text
My answer to "Which rollout should we take?" in the Canvas "Rollout plan" (canvasId <id>, choice block "pick-rollout"):
- Rollout: Staged
- Regions first: written answer: Start with staff.
```

A Chat thread also carries the Canvas as a whole-canvas context selection, as
a comment sent to the agent does. The queued message's ids are derived from
the Canvas, the block, the answer, and the count of this view's confirmed
sends, so a retry after an unconfirmed send is the same message and the queue
answers it as a duplicate, while a deliberate second send is a new one. After
the host confirms, the block shows the sent answers; a refusal keeps the draft
and shows the host's reason. A reload shows the question afresh, since the
answer lives in the thread rather than the Canvas. On a host that serves saved
answers, a choice block is drawn as a [decision form](#decision-forms), which
saves them on the Canvas; the plain block above is the fallback where the host
does not, and the only drawing on a surface with no runtime.

The block reads only, listing its questions and options with one line saying
why, wherever it cannot send: a window without a message queue for the thread
(a paired or remote client), a
Canvas the host gave no workspace scope for (its thread cannot be reached from
here), a version older than the head on screen, and every surface that draws a
Canvas without its thread: the thread itself (a Canvas holding a choice is a
sidebar Canvas, shown in the thread as a preview card), reference cards, Zen,
and previews. A thread that is archived, completed, marked Done, deleted, or
purged takes no new message, so the host refuses the enqueue and the block
keeps the draft with that reason. A shared snapshot and a public share page
show the questions and options with a note that answers are sent from the
Canvas itself, never a control; the Markdown and HTML export lists each
question's options. HTML design frames are unchanged and still submit nothing
(see the [frames threat model](../security/canvas-html-frames-threat-model.md)).

The agent learns the block from `describe`: its guidance says the answer
arrives as the person's next message in the thread, to wait for it rather than
assume one, to use the ask-user questionnaire instead when a few questions
belong in the conversation, and to put the questions in a choice block
whenever it needs answers to more than four, grouped under headings with each
recommendation flagged, rather than asking in several rounds. The `ask-user`
description and the always-visible Canvas description both point there too.

## Decision forms

Status: built. A decision form is a `choice` block that an agent uses when it needs
many decisions at once: a list the person works through, leaves, and returns
to, and that the agent reads back. It is the same block, not a new kind, so
the question schema stays one schema. What it adds is sections, a note on each
question, answers that save on the Canvas as they are made, a progress count,
an action that accepts the agent's recommendations, and a way for the agent to
read the answers. It adds no authority: an answer speaks for the person as
their own message does, and is never an approval of a gated action.

### Block shape

These fields arrive with Canvas schema version 29, so a document that declares
an earlier version and carries one is refused as a declared future version. A
block that carries none of them is the plain choice block above, at version 27.

- `sections` (optional, one or more): each has a distinct `id`, a `title` (at
  most 256 characters), an optional `intro` (at most 1,024), and ordered
  `questionIds`. When present, every question belongs to exactly one section;
  an unknown, repeated, or unplaced question id is refused. Absent, the
  questions are one flat list in order. Sections group and label. They have no
  count limit, no ordering rule between them, and no skip or branch logic.
- `allowNote` on a question (optional, default true): `false` withholds the
  note. A note is at most 2,000 characters. It annotates the chosen options and
  is not a replacement for them, unlike the written answer (`allowCustom`),
  which stands in for the choice.

Everything else about a question is unchanged. The block still holds no answer:
answers live in their own records below, never in a document version.

### Saved answers

A person's answers are journaled facts of one `canvas-choice-answers`
aggregate per Canvas, shaped as the comments' aggregate is: events
`canvas.choice-answer-set@1` and `canvas.choice-answer-cleared@1`, whose
aggregate version is the Canvas's answer sequence, so concurrent writes
conflict on the journal instead of both winning. A set names the Canvas, the
block, the question, the `questionFingerprint` the window saw (a digest of the
question's canonical definition: id, prompt, selection, option ids and labels,
selection limits, `allowCustom`, `allowNote`, and, only when the block names
candidates for the question, each one's option, Canvas, and kind of keep, in a
fixed order, so reordering them alone changes nothing), the
selected option ids and, written by the host, their labels as the person saw
them (so an option an agent later rewords is never shown as the person's words),
an optional written answer or note, an `acceptedRecommendation` flag, and the
time. From Canvas schema version 36 the host also writes `keeps`: for each
chosen option a candidate of the block stands for, that Canvas, its version as
the host admits the answer, the option's label, and `look` or `template`. Only a
Canvas of the form's own thread is pinned, and a request never carries a pin. An
option the saved answer to the same reading of the question already chose keeps
its pin, so the same answer arriving again, from a retried send, a second save,
or another computer, moves nothing.
A pure `applyCanvasChoiceAnswerEvent` reducer rebuilds the answers on restart
and on replay, and a pure `admitCanvasChoiceAnswer` policy decides each write.

The host admits a write only when:

- the block is a choice block in the Canvas's head version, and the question
  exists there with the fingerprint the window sent (otherwise the write is
  refused as `question-changed` and the window reloads the question);
- the selection obeys the question's own rule: only offered options, at least
  `minSelections` (default one) and at most `maxSelections`, a written answer
  only when `allowCustom` is not `false` and then with no selection, and a note
  only when `allowNote` is not `false`;
- the author is the host-stamped `local-user` of a host window. The host
  ignores any actor the request names, the `octant_canvas` tool has no
  operation that writes an answer, and a revision that carries one is refused
  by the block's strict decode, so an agent can never answer for a person. A
  paired or remote client reads saved answers and cannot write them.

The route is `/api/canvas/choice-answers-revise`. It carries the expected
answer sequence and a list of changes, applied together or not at all (one
pick is a list of one; accepting recommendations is a list of many). Each
change is decided against the answers as they stood before the list, so a list
that names one question twice is refused as `malformed-request`. A stale
sequence is refused and the window retries once against the new sequence: the
later write to the same question wins, and a write to a different question
never conflicts with it.

**Carry-over.** When an agent revises the block, a saved answer stays when its
question id exists with the same fingerprint. Otherwise it is stale: it stays
in the journal, the person sees it read-only under the revised question as
"Earlier answer", it does not count as answered, and the agent's read marks it
stale. An answer to a removed question is kept in the journal and is neither
shown nor read. Answers leave with their Canvas when it is purged.

**Why not a Canvas version per answer.** A version for each pick would put 24
or more immutable versions in the history for one sitting, and every pick would
race an agent's revision for the head sequence, so a person's work would be
refused whenever the agent revised. A separate aggregate gives the answers
their own sequence, as comments have.

### The form

The form draws in the Canvas workspace tab, in the sidebar and as a page of its
own, wherever the choice block draws today; the thread still shows a card.

- **Sections** draw in order, each a titled group with its intro above its
  questions. A block without sections draws one flat list.
- **Each question** shows its options as selectable cards, a _Recommended_
  badge where the agent flagged one (never preselected), the written answer
  where allowed, and a note field where allowed. The existing questionnaire
  controls and their keyboard and radio-group behaviour are reused.
- **Saving.** Every pick saves as it is made and a note saves when typing
  pauses or the field loses focus. Each question shows _Saved_ or, when the
  host refused, the host's reason beside the kept local value. There is no
  Save button. A reload shows the saved answers.
- **Progress.** A sticky header shows "N of M answered" in a polite live
  region. A question counts when it has a saved, valid answer. One whose
  `minSelections` is 0 is optional: it never blocks sending and reads
  "skipped" when unanswered.
- **Accept recommendations.** A header action, _Accept every recommendation
  not yet answered_, answers each unanswered question that has an unambiguous
  recommendation: a single-choice question with exactly one recommended
  option, or a multiple-choice question whose recommended options satisfy its
  selection limits. It never replaces an existing answer, leaves any question
  it cannot decide unanswered and says how many, and is one batched write. The
  answers it makes carry `acceptedRecommendation`, cleared as soon as the person
  changes that answer. The action is absent when no question is eligible.
- **Send answers.** Saving does not wake the agent; the explicit Send does,
  through the existing path: one message enqueued on the owning thread's queue
  from the window the person is in, under the thread's existing authority, never
  a host-initiated turn and never an approval. It is enabled when every
  question is answered or optional. The message names the Canvas, the block,
  and the counts, and lists each question under its section with the chosen
  labels, written answer, and note, marking accepted recommendations. When that
  list would pass 20,000 characters the message carries the counts only and
  tells the agent to read the answers from the Canvas. Its ids are derived from
  the Canvas, the block, the answer sequence, and the count of confirmed sends,
  so a retry is a duplicate and a deliberate second send is new. Answers stay
  editable after a send, and a later send is a new message.
- Where the form cannot send, it reads only, with a reason, in the cases the
  choice block lists above. Saved answers are shown wherever the form is read
  from a paired client.

### What the agent reads

The `octant_canvas` `read` operation returns, for each choice block, a
`choiceAnswers` object: the counts answered and total and, for each question,
its `status` (`answered`, `unanswered`, `skipped`, or `stale`) and, when
answered, the selected options with their labels, the written answer, the note,
`acceptedRecommendation`, and the answer time. It is absent until a person has
answered something. Only the
Canvas's owning thread and its managed children receive it, as with
`requestedChanges`; another thread that can read the Canvas gets none. The
`describe` guidance tells the agent to wait for the person's Send, read the
answers from the Canvas, treat an accepted recommendation as the person agreeing
to its own suggestion and not as new information, and never to assume an answer
it has not read.

### What leaves the computer

Answers and notes are the person's own. A share, a public link, and the
Markdown and HTML export carry the questions, options, and sections (share
version 17, naming blocks up to Canvas version 29) and never an answer or note.
For a Canvas the person's own replica carries, artifact sync carries saved
answers, notes, and clears between that person's own computers as
`canvas-choice-answer` entries under the share filter and the same ordering
rules as comments ([Artifact replica sync](artifact-replica-sync.md)); an
answer whose question fingerprint no longer matches the Canvas head is still
carried and reads as stale, never as an answer to the revised question. An
answer is carried without its `keeps`, which name versions on the computer that
admitted it, so a choice is kept on another computer only once it is made
there. Writing answers stays host-window only.

### Rejected and deferred

- _A separate `decisions` block._ It would fork the question schema; extending
  `choice` keeps one.
- _Conditional or branching questions._ Deferred: an agent with a dependent
  question sends a second block after the first is answered.
- _Required answers per block._ `minSelections: 0` already marks a question
  optional; no new flag.
- _Agent-visible answers on every read._ Answers are the person's; only the
  owning thread reads them.

### Document import

A person can bring a Word document (`.docx`), a Markdown file (`.md`), or a
PowerPoint file (`.pptx`) into a new Canvas. **Import document…** sits beside
**Import HTML…** in the Create Canvas form's footer, and the form it opens
takes a file and an optional title. Importing always makes a new Canvas
(maintainer decision, 2026-12-19); editing an Office file as a file, and
sending a Canvas to a drive, are out of scope.

- **Authority.** `POST /api/canvas/import-document`
  (`@octant/contracts/canvas-document-import`, kept out of the window's
  start-up) carries the scope a create carries and is authorized exactly as
  the HTML import is, before the file is read: the window's context and
  Project check, the create policy, a paired device that acts as the host's
  person by its named Project, and the create path that writes the Canvas.
- **A bounded reader.** Word and PowerPoint files are read by one OOXML
  reader (`canvasOoxmlArchive`, domain) that takes the host's inflate as an
  argument and keeps only XML parts. It refuses, before anything is read, a
  file past its size (Word 10 MB, PowerPoint 20 MB), more parts than it reads
  (512 and 2,048), more than it unpacks to (32 MB and 64 MB, checked while
  inflating, so a small file that inflates past the bound stops there), a part
  over 16 MB unpacked, stored or deflated, a part over 64 KiB packed more than
  a hundredfold, a DOCTYPE or entity declaration, and a relationship that
  leaves the file other than a hyperlink (its mode in either quote), such as a
  linked picture or template. It follows no reference and fetches nothing. A
  character reference XML does not allow reads as U+FFFD.
- **Linear reading.** The import runs on the host's own thread, so every
  reader costs what its file's length costs. The OOXML parts are read through
  one tag scanner that finds each `<` and `>` with indexOf and never returns
  to text it has read, and an attribute reader that reads a tag once; no
  pattern scans to the end of a part from each unclosed tag. Each part is
  read once whichever slide names it, so a slide the presentation lists twice,
  or a notes part many slides name, is read once (its notes go with the first
  slide that names it), every part read counts against what the file may
  unpack to, and reading stops once the slides hold more parts than a Canvas
  holds blocks. A Word list is kept as lines and joined once, and text parts
  join into a block by a running length, never by joining again. A Markdown
  file is at most 1 MB, is parsed as the Canvas's own text is, and is refused
  when it nests past 32 levels (a list item counting as its list and itself):
  quotes and lists are matched line by line against the ones still open, as
  Markdown reads them, before the file is parsed, so a file built to nest is
  refused in time that grows with its length, and any deeper nesting is caught
  before its tree is walked. The file is parsed once. The parser reads a
  passage's marks (emphasis, strikethrough, links, code, inline HTML, and
  bare addresses) in time that can grow with the square of their count, so
  before the parse the file's lines are read as the parser reads its blocks,
  for the runs its paragraphs, headings, and table rows span. Each line is
  matched against the quotes, list items, and footnotes still open, as the
  parser matches it; code and raw HTML are left out wherever the parser reads
  them so; each table row is a run of its own; and a paragraph runs to a blank
  line or to the block that ends it. An underline below a paragraph that
  begins with `[` makes a heading only if the paragraph holds more than link
  definitions, which only the parse tells, so both readings are followed and
  a run is kept where either holds a passage; past 16 readings at once, the
  rest of the file is one run. A lazy line, which carries a quoted, listed,
  or footnoted paragraph on without the quote's marks or the item's indent,
  makes the parser step back over the paragraph's lines read so far, so a
  file is refused when those steps, two a line, pass 64 million. Each run is
  costed from its text: each mark that may close emphasis, and each `]`,
  times the run's tokens (counted at ASCII punctuation, line ends, and each
  place a bare address may start), at most 8 million across the file; each
  run of backticks, `<`, `](`, bare web address (read at most to the next
  whitespace), `]` reading its label back to its `[`, and run of closing
  marks inside a web address by how far it may read on, at most 32 million;
  and the parted text the parser joins back, and each line's trailing spaces
  it takes off, times the run's tokens, at most 256 million. The parser looks
  for a kind of bare address only in a file that holds its mark (`@`, `www.`,
  or `://`), so a file without an `@` is not parted at every word. Each `]` is
  looked up among the file's definitions one at a time, at most 32 million
  lookups. Once parsed, bare addresses are linked a passage at a time, only
  in a passage that holds an address's mark and once its search is costed, at
  most 32 million; and writing text back to Markdown is costed from the
  characters the writer may escape, a text
  written in pieces of about 256 characters cut only between two letters, at
  most 64 million. The parser's table reading looks up each edit to a cell
  among every edit to the file's tables, so a file's tables are refused past
  4,200 cells (each row counted as one more), counted line by line before any
  parse from the line above anything that could be a delimiter row to the
  next blank line; a full Canvas table of three columns, 1,024 rows, fits.
  Its list reading splices each item in among every token of the file, so a
  file is refused when its items times the tokens after each pass 64 million,
  every list marker at a line's start counted, in code or not. A file past
  any of these bounds is refused as `too-large`, with a message that names
  what it has too much of. Each bound is far past what a written document
  asks and is set for a file at it to be read in about a second; a file near
  several bounds at once can take a few seconds, and no file is larger than
  1 MB. These line counts end a line where Markdown does, at a line feed, a
  carriage return, or both.
  Footnote copies stop once they would add more text than a Canvas holds,
  and a later block that cites the note keeps its mark without a copy.
  A workbook's shared strings, cells, sheets, and
  relationships are read through the same tag scanner. Why not a worker with a deadline: the
  host's workers run a script of plain JavaScript, and these readers are
  typed modules with their own dependencies.
- **Refusals** are discriminated: `too-large`, `unreadable`,
  `external-reference`, `unsafe-xml`, and `empty`; a create the window may not
  make is `denied`.
- **Shape.** Every format becomes the same parts and then typed blocks:
  headings as `heading` blocks, text as `rich-text` Markdown (bold, italic,
  lists by level, and links to the web or mail; a link elsewhere keeps its
  text), tables as `table` blocks of text columns (a blank header cell reads
  as its column's number), Markdown code as `code-excerpt` blocks, rules as
  dividers, and a PowerPoint slide as a level-two heading "Slide N: title"
  with its text as a list by indent level, its tables, and its speaker notes
  as an info callout titled "Speaker notes", in the deck's own slide order.
  Raw HTML and pictures are taken out and counted (a Markdown picture keeps
  its description as text). A Markdown file is read whole before it is split:
  a reference link takes its definition's address wherever the definition
  sits, and a footnote's definition is copied into each block of text that
  cites it (once a block, where text runs on into one block, until the copies
  would pass what a Canvas holds), because a block
  reads its links and notes from its own text. A passage past a block's length or a table past
  its bounds is cut and the import goes on; at 128 blocks or the Canvas's text
  budget it stops. The window says what was left out: pictures, pieces of
  HTML, and the part past what one Canvas holds.
- **Outside content and title.** The Canvas carries the outside-content mark
  from its first version, as an imported page does
  (`imported-page:<versionId>`). Its title is what the person typed or the
  file's name, never the document's own title or first heading.

Rationale: pictures of slides and imported images were left out rather than
drawn or stored, because Octant has no renderer for a slide and an import
stores no file; a deck imported as text is ready for an agent to rebuild in
the slide kit. Reading Word and PowerPoint as text through one bounded reader
keeps the untrusted surface to XML text and the limits in one place.

## Copying out

A table's toolbar (**Filter rows**, grouping, **Columns**) and a chart's
**View chart data** keep their place and show while the block is pointed at,
holds focus or has a menu or a list of its own open, as a sheet's formula bar
does, and stay while they are in use: a
filtered or grouped table, a table with a hidden column, an open disclosure.
The place they keep never parts what belongs together: a table of up to ten rows
has its toolbar under it, after its caption, so its heading stands close, and
**View chart data** stands at the end of the key's line, so the caption does.
At rest a document is its content alone, and nothing in it moves when the tools
come. The block's own menu leads to them (**Filter, group and copy**, **Chart
data**), and where nothing can hover they are always drawn. They offer
**Copy data**, which puts the readings on the clipboard as a Markdown table. A chart drawn as
one picture also offers **Copy as PNG**, which draws it at twice its size on
the Canvas's ground and puts the picture on the clipboard; small multiples
copy as data only. A diagram's board offers **Copy as PNG** beside its zoom
controls. It copies the whole board as **Fit** draws it, whatever the reader
has zoomed into, at the size the board stands on screen; a still board, as on
a slide, offers none.
Each slide in a deck's grid offers **Copy as PNG** where
the host draws slides (the Canvas tab and a thread's Canvas): it asks the
reader file route's `slide-png` form for that slide's 1920 by 1080 picture,
in the reader's frame theme, the same picture the phone and every export of
the deck draw ([Deck blocks](#deck-blocks)), and hands it to the clipboard as
it arrives, within the click. A running slide copies as its still. Its name
says which slide it copies. A share, which has no host to draw slides,
offers none; a host with no browser draws none, and the button reads "Not
copied".
Each reads "Copied" for a moment, or "Not copied" where the window offers no
clipboard, as the app's other copy buttons do; neither keeps a live region,
which would stay exposed beside an open dialog. Design Studio's **Hand off**
offers **Copy as PNG** for the picked frame, or else the open one: the host
draws it from the version on screen through the `frame-png` form of the Canvas
HTML file read ([Canvas export destinations](#canvas-export-destinations)),
still and at its own size, and the clipboard is handed the picture while it is
drawn, so the copy stays inside the click that asked. Studio's notice says
whether it was copied, and when the host refused the picture it gives the
host's reason. Only a window on this computer is offered it, since the host
draws the picture for no other reader: on a paired device Hand off neither
lists nor names it. A document-size design grows with its content and has no
frame of a fixed size, so the host draws it no picture and Hand off offers
neither Copy as PNG nor Export for it.
Nothing leaves the computer: the clipboard is the person's own.

## Verification

Focused tests hold the contract (the version-29 gate, section placement, a
40-question block, the share's version 17), the pure policy (admission, the
reducer, stale fingerprints, recommendations, progress), the service (journal
replay after a restart, a 24-answer batch, stale sequence, an unauthorized
workspace, a forged actor), the routes (a host window saves, a paired device
reads and cannot write), the form (saving as made, accept recommendations,
Send gating, a refused save, read-only), the Send message, the owning-thread
`read`, and both renderers. Not yet exercised: rendered QA of a 24-question
form at the sidebar, page, and narrow widths in light, dark, and forced colours,
and a real-provider smoke in which an agent builds a 24-question form and reads
the answers back. The second needs credentials and is a maintainer live check.

## Diagram boards and comments

A Canvas diagram block is also a board, as a flow block is (see
[Flow blocks](#flow-blocks)). The renderer zooms, pans, and fits the
same deterministic layout every surface draws, and a user's drag or keyboard
nudge is journaled through `/api/canvas/layout-revise` as a new immutable
`canvas.version-appended@1` version with `actor: local-user` that the host
stamps itself, whatever actor the request names, admitted by the
pure `admitCanvasDiagramLayoutRevision` policy (the target must be a board —
a diagram's nodes or a flow's screens — every moved node must exist, the
sequence must be the head, budgets stand). Outside a thread a diagram is never
drawn past a quarter over its own size, as a flow is not: two boxes and an arrow
filled a wide window at 245%.
A diagram holds at most 512 nodes and 1,024 edges (`CANVAS_MAX_DIAGRAM_NODES`
and `CANVAS_MAX_DIAGRAM_EDGES`), re-checked by domain policy before it persists
or renders. Boards embed no third-party canvas engine and run no markup or
script.
The generic diagram is also styled, from Canvas schema version 19. A node's
`role` is closed to `process` (a box), `decision` (a diamond), and
`terminator` (a pill); a node without one is the plain rounded box. A role
was free text before; a block that declares version 19 or newer is refused for
any other role (`unknown-diagram-role`), while an older block keeps its text,
still loads, and draws as the plain box, so nothing already saved breaks and a
revision that copies such a block forward keeps it. An edge takes a `style` of
`line` (the default), `arrow`, or `dashed` (a dashed arrow), and an edge or a
group may take a `tone` of `neutral`, `accent`, `success`, `warning`, or
`danger`; a toned group draws as a washed region. Tones are theme roles, never
colours. The pure `layoutCanvasDiagram` stays the one layout: it carries each
node's shape, each edge's style, tone, and drawn points, and each group's tone;
it gives every group its own band across the flow so two groups' frames never
overlap, starts a grouped diagram far enough in that no frame is drawn above
the picture, meets a diamond on its slanted side, and steps an edge that would
cross another node out beside the column and back rather than under the boxes.
The board in the thread and the sidebar, the agent's preview (a screenshot of
that board), the artifact SVG sidecar and thumbnail (the layout scaled into the
band), and the HTML export (the layout drawn inline as plain SVG elements with
no script, id, or external reference) place the same nodes; the Markdown
export names a shaped node by its role.
The translator is widened to the constructs models use most, with no new
dependency and no Mermaid renderer; Mermaid still outside the translated
subset stays a code block showing its raw source (maintainer decision, 2026-11-12,
which replaces the earlier bundled-renderer direction). The pure `importCanvasMermaid` translates a bounded
subset into the typed blocks above: a `flowchart` or `graph` (TD/TB, LR, and
BT and RL, which keep their links and are drawn down and right; a `direction`
line is read past; `[ ]` process, `{ }` decision, `([ ])` and `(( ))`
terminator, `( )` the plain box, `[( )]` the plain box with the database icon;
`-->`, `---`, `-.->`, `==>` and their longer forms with a piped or inline
label; `<-->` as two arrow links, one each way, the label on the first, because
a Canvas link has one arrowhead; `a & b --> c & d` as one link per pair, refused before the pairs are
built when they would exceed the block's link limit; `subgraph` nested up to
three levels, with a quoted title) into a `diagram`; a `sequenceDiagram`
(participants and actors with aliases, `->>`, `-->>`, `->`, `-->`, `-x`,
`--x`, `-)`, `--)` messages, the `+`/`-` activation shorthand, notes beside or
over one participant, activate and deactivate; `autonumber` is read past) into
a `sequence`; a `stateDiagram`
(transitions, `[*]` as a start and an end with their own ids, `state "…" as`,
`id : description` as the label, composite states) into a `state`; an `erDiagram` (relationships with
cardinalities, attribute blocks, `PK`) into an `er`; and a
`mindmap` (tree by indentation; a square, rounded, or circle topic keeps
its text and drops its id and shape) into a `mindmap`. Styling is dropped and
the diagram still imports, because a Canvas block takes the Canvas theme: a
`%%{init: …}%%` or other `%%{…}%%` directive in any diagram type, and, in a
flowchart and a state diagram, `classDef`, `class <ids> <name>`, `style`, and
`linkStyle` statements and the `:::class` suffix on a node or state, which
keeps the node (maintainer decision, 2026-11-13). The subset is widened
again without changing a block schema (maintainer decision, 2026-11-13); where
the target block has no field for a construct, the translation keeps it in a
field the block already has, as follows. In a flowchart, a hexagon `{{ }}`, a
subroutine `[[ ]]`, and a parallelogram `[/ /]` or `[\ \]` become a process
node whose detail line reads "Preparation", "Subroutine", or "Input or
output", since the layout draws only the process, decision, and terminator
shapes; and a `click` line is dropped like styling, because a Canvas node
opens and runs nothing. In a sequence, a `loop`, `alt` with `else`, `opt`, or
`par` with `and` is flattened: its messages stay in order, and a note on the
first message of each part reads `loop: <label>` (or `alt:`, `else:`, `opt:`,
`par:`, `and:`; the bare keyword when there is no label), and a note on the
fragment's last message reads `end loop` (or `end alt`, `end opt`, `end par`).
The layout draws a note on its message's row, so the import never puts two
notes on one message: markers and the author's own notes that land on the
same message become one note, their texts verbatim and in source order,
joined by `; ` (a separator no Mermaid statement can contain, since a
semicolon ends one). That note names a participant only when every author
note joined into it names the same one. Two `Note` lines after one message
join the same way, fragment or not; notes before the first message stay
separate. A part
that holds no message has no row to be marked on and is refused. A
`Note over A,B` keeps its text and its place in the order as a note that names
no participant, which is how every renderer already draws a note. A `rect` is
a background colour and is dropped like styling, keeping its messages. A `box`
becomes a note placed before the first message that reads
`<title>: <participant labels>` ("Group" when the box has no title); a leading
`rgb()`, `rgba()`, `hsl()`, `hsla()`, or `transparent` is dropped as its
colour, while a named colour cannot be told from a title's first word and
stays in the title. A participant activated again while active keeps one
activation per `activate`, the innermost closed first; the layout draws them
as one bar over the outer span. Each note counts against the block's limit of
64 notes, so a sequence with more markers than that is refused as
`invalid-result`. Anything else — another
diagram type, a `classDiagram` among them, `critical`, `break`, and `par_over`, a note over
three or more participants, a box inside a fragment or one holding anything but participants,
the trapezoid, flag, and other shapes, `<-.->`, `<==>`, and other
links, a subgraph nested deeper than three levels, an `FK` or
`UK` key, a non-identifying (`..`) relationship, two ids that would collide, a source over 32,768
characters, or a translation the block catalog refuses — returns a typed
refusal (`unsupported-diagram`, `unsupported-construct` with its line, `empty`,
`too-large`, `invalid-result`). The one entry point is the agent's Canvas
`create` and `revise`: a `code-excerpt` block with language `mermaid` and no
source id is replaced by its translation under the same block id before the
document is validated, and the result lists each such block as `imported` or
`kept-as-code` with the reason. A refused source stays the code block it was,
which the bundled renderer then draws.
Beside that generic node-and-edge diagram, a `sequence` block is participants,
ordered messages, activations, and notes, and a `state` block is states that
may nest by parent id, labeled transitions, and initial and final roles. Three
further kinds share the same budgets: an `er` block is entities with named,
typed attributes (an attribute may be a key) and relationships that name a
cardinality at each end and an optional label; a `swimlane` block is ordered
lanes of actors or teams, the steps each lane owns (a step may be flagged as a
decision), and labeled connections; and a `mindmap` block is one root topic
over children that name their parent, each with an optional note. Both
sequence and state, and the three later kinds, use the diagram node and edge
budgets; the er, swimlane, and mindmap kinds are version-gated together at
Canvas schema version 8, so a document that declares an earlier version and
carries one is refused as a declared future version. Layout is deterministic.
Participants and states are node comment anchors; messages and transitions are
edge comment anchors; entities, steps, and topics are node anchors and
relationships and connections are edge anchors. Static export draws every kind
through the same artifact SVG path as the other blocks, and the Markdown/HTML
document renderer gives the er kind an attribute table, the swimlane kind
numbered steps per lane, and the mindmap kind a nested list.
Agent revisions and user layout share one history; a stale drag is refused and
the renderer reloads rather than overwriting a newer version. Only the head
version is editable. The route is host-window only; a paired browser reads
boards but does not move nodes. Comments are journaled facts of one
`canvas-comments` aggregate per Canvas (`canvas.comment-added@1`, `-replied`,
`-resolved`, `-deleted`), whose version is the board's comment sequence, so
concurrent comments conflict on the journal instead of both winning; the
service rebuilds them with the pure `applyCanvasCommentEvent` reducer, refuses
unauthorized reads with no bodies, and stamps each comment's origin (`host` or
the authenticated `remote-device`) beside its `local-user` author. The host
stamps that author (and a resolve's or delete's actor) itself and ignores the
actor the request names, so a renderer can never author a comment as an agent.
An agent leaves comments only through the Canvas tool's `comment` operation:
one to 12, each a body and a block or design-frame anchor (with an optional
layer) that the Canvas's head holds, on a Canvas its own thread made, or as an
agent of that thread. The host appends them to the same aggregate with the agent as
author, `host` as origin, and the head version as context, after the same
authorization and comment budget a person's comment meets.
A person can send an open comment, with its replies, to the Canvas's owning
thread as a focused revision request (**Send to agent**, event
`canvas.comment-sent-to-agent@1`, command `canvas-comment-send-to-agent`). The
renderer queues one follow-up turn through the thread's message queue, so the
turn runs under that thread's own authority and no new authority exists; the
prompt names the Canvas, the anchor by block, node, edge, row or region id, and
the text, and asks for a change to that part alone with every other block kept
identical. A Chat thread also carries the Canvas as a context selection. The
action is absent when the Canvas has no thread the person can reach, when a
version older than the head is on screen, and while a request is already with
the agent. The host marks the comment sent only after the thread took the
turn, stamping the Canvas head it holds. The turn's request, message and
selection ids are derived from the comment and the send it replaces, so a
retry after the host refused the sent marker (a concurrent comment change) is
the same send: the queue answers it as a duplicate and no second turn runs.
The Canvas tool's read lists open requests as `requestedChanges` to the
Canvas's owning thread only (and its managed children), never to another
thread that can read the same Canvas, and a revise result carries a `warning`
when blocks outside every requested anchor changed; the warning does not refuse
the revision. A request stays open, and the warning stays on, across a
person's own edit made after the send and before the agent ran. A comment reads
"Addressed in vN" once an agent-authored version after the one it was sent
against exists; a person's own layout edit does not answer it, and only that
agent version closes the request in the tool as well. A send stays on this computer and is not carried by artifact sync.
**Ask agent to address comments** sends every open comment that is not
already with the agent in one turn, by the same queue and under the same
authority as a single send, with the whole Canvas as the context selection.
It is offered beside the filters when two or more such comments are open (one
comment has its own **Send to agent**) and wherever **Send to agent** is. The
prompt numbers each comment with its anchor, the way a single send names it,
and its replies, asks for a change to each anchored part alone, and asks the
agent to answer with one line per comment saying what it changed or why it
left it; the agent has no comment-writing tool, so its answer in the thread is
its reply, and the person resolves each comment. After the turn is on its way
the renderer marks each comment sent in turn, each mark on the sequence the
one before it returned; a refused mark stops the rest and is said, and the
turn's ids come from every comment's own send key, so a retry is the same
turn.
A table row is either a list of cells or `{ id, cells }`; the id is the
author's, unique within the table (the domain policy refuses a repeat as
`duplicate-table-row-id`), and arrives with Canvas schema version 13. A `row`
comment anchor names a table block and that id, never a position, so a comment
stays on its row through the reader's sort, filter, and grouping (all view
state, never journaled; a table stores no default grouping) and through a revision
that inserts, removes, or edits rows. A row without an id cannot be anchored
and the renderer offers it no marker. A comment whose row is gone from the
version on screen is shown as no longer on the artifact and is never dropped; the
comment service does not check anchors against a version, because comments
belong to the Canvas rather than one version. A comparison matrix does not use
the table row model; its criteria already anchor through node ids. Shared
snapshots serialise the definition and so never carry comments.

The comments drawer takes its own room at the Canvas's right edge when the
Canvas is at least 960px wide (a full tab beside the sidebar in a wide
window): 360px, narrowing to 300px as the Canvas does, and the document
and its boards reflow into the rest, a board fitting its whole picture to the
narrower column and filling the width again when the drawer closes. Beside the
drawer a board's box takes its picture's own proportions, as it does in a
thread, up to 70% of the window's height: a 16:9 box in that column bounds the
picture by its height, so a flow's two phone screens drew 64px wide in a
900-wide window with the column empty under them. Opened on
a block, the drawer brings that block back into view after the reflow, and the
caret stands in the comment box, whichever way the part was chosen; opened on
the whole artifact, focus goes to **Close comments**. A
narrower Canvas, the 900-wide window's and the dock's, keeps the drawer laid
over it as a sheet, and the board keeps its size and can be panned out from
under it: sharing a 600px Canvas, a flow's screens drew at 55% with their
words about 6px tall. The drawer's filter (Open, Resolved, All) is the shared
segmented control, and its groups (the filter, the list or its empty line, what
is held back, the comment box) stand 12px apart. Opened on one part, the drawer
has no line of its own naming that part, since each comment does, and so does the
line in place of an empty list, which the name ends ("No open comments on Board ·
Report.", "No comments yet on We ship on Friday.") (2026-12-29). The box alone
would not do: a person can choose another part under **On**, and the list stays
on the part the drawer was opened on. Under the list one line says how many
comments the filter finds on other parts ("3 comments on other parts") with
**Show all**, and is absent when there are none. When the part has left the
artifact the line says "The part you opened is no longer on the artifact."
instead and always offers **Show all**; the comment box waits for it, unless the
person had already chosen another part.

A thread is a short conversation on a card of its own (the surface fill, a 12px
corner and 12px of padding, no outline or edge line). Its first line says what
it is on and where it stands, in the meta ink of the interface face; a text is
named by its opening words, since a document has many texts and "Rich text" said
nothing about which. Parts that would read the same are counted in the order
they stand on the artifact ("Table", "Table (2)"), so the list, the comment box,
the marker beside each block and what the agent is told, beside the id, all name
the same one (2026-12-29). The count is read off the version on screen and no
comment stores it, so it changes when a part before it comes or goes. Each
message follows under its writer: a round 24px mark (a person or the agent), the
name in the medium weight, and when it was written (its age, the whole date in
its title), then the words. Resolve and Delete are a tick and a bin at the end
of the first message's name line. Under what it is on, a comment written on
another version than the one on screen offers that one (**Show version 3**). The reply field is one line tall until
something is typed, and Reply comes with the first word, since a button that can
never be pressed at rest is noise. Send to agent stands last, at its own width.

A new comment is one box, as a message is everywhere else in the app: what it is
on in the first line, the words under it without a field of their own, and
Comment, a solid 28px button, at the end inside the box, held back while the box
is empty. A labelled picker, a list, a second picker, a field and a button on
five rows read as a form to fill in. The version popover lists the versions
newest first, each a menu row: what made it in the ordinary face ("You changed
it", "The agent changed it", "Went back to version 2"), then when, its number
and "Current" in the meta ink, with the agent's request or a new name under
them, washed on the version shown. The artifact's name is not repeated on every
row. What can be done with a version stands as icons at its row's end: show what
changed, undo the agent's change, go back to it. Going back over later changes
asks first in the standard dialog, which names each part that changes by the
name a reader knows and says the later changes stay in the version history.

In the workspace tab a Canvas that takes comments shows a tool rail: a vertical
toggle group floating over the document's left gutter, which is widened under
it, with six tools of which exactly one is chosen. The rail sits 16px left of
the content's own edge in a tab, in the Artifacts tool and at every width: a
document of prose alone is one centred column, and the rail follows that
column in rather than standing in the pane's margin. A Design Studio document
shows no rail and no gutter: the Studio's floating bar is its one tool bar
(a second column of the same tools beside it read as a duplicate and pushed
the artboard past a narrow pane), and its Comments button opens the drawer. **Select** is the Canvas as
it is without the rail. **Hand** drags the document to scroll it. **Comment**
opens the comments drawer on the part a person clicks: the nearest node, edge,
or table row around the pointer that the drawer's anchor picker offers (so a
callout pinned to a mockup container is picked from anything inside it),
otherwise its block, otherwise the block around it; that part is outlined under
the pointer first. **Area** opens the drawer on a box a person drags over one block, and
the next comment is anchored to it as a `region` unless the person picks
another anchor, which gives the box up, as closing the drawer does. **Pen**
does the same with a line a person draws over one block, anchored as a
`stroke`, and **Text** with a point a person clicks, anchored as a `region` of
no size: a note, whose comment's words are drawn at that point. While any
tool but Select is chosen the renderer takes pointer input before the blocks
do, so no board pans, no control fires, and no frame takes the pointer into its
own page; a click made from the keyboard still reaches its control. The margin
markers and the drawer's anchor picker stay the keyboard path to every anchor
the Comment tool reaches; a drawn mark (an area, a line, a note) has no
keyboard path. Escape returns to Select. The rail and its tools are renderer state: nothing about them is
journaled and they add no command, since a pick only chooses the anchor of an
ordinary `canvas-comment-add`. A surface that offers no comments (the inline
placement, a shared snapshot) shows no rail.

A region's `x`, `y`, `width`, and `height` are percent of its block's drawn box
from the top-left corner, kept inside the box and rounded to a tenth; a drag
under 8px on either side marks nothing. Under Area a touch drag marks the box
and does not scroll the page; Hand leaves touch scrolling to the browser. Percent rather than pixels, because a
block scales with its pane. A block whose text reflows at another width keeps
the area on the same share of its box, not on the same words, which is why the
Comment tool's named anchors come first wherever one exists. A board (a
diagram's or a flow's) takes no area: its picture zooms and pans under its box,
and its nodes and edges are anchors already. An open thread's area is drawn
over its block as a dashed outline, and the one waiting for its comment is
washed; a resolved thread's area is not drawn. In the drawer a region reads
"Area · " and its block's name, and both the Send to agent prompt and the
tool's requested-changes guidance state the percent reading, so the agent can
place the area on the block it is shown.

A drawn mark is a comment's anchor, never an object of its own: it exists only
with the comment that says what it means, so it is journaled, authorized,
synced, resolved, deleted, and sent to the agent by the comment rules above and
needs no aggregate, command, or route. A mark with no words would tell the
agent nothing, which is why the drawer opens on every mark. A `stroke` anchor
(the comment contract's sixth kind) holds 2 to 128 points, each `x` and `y` a
percent of the block's drawn box and, unlike a region's, refused outside 0 to
100; the renderer drops a pointer's repeats, keeps the line inside the box,
and thins a longer line evenly to 128 points with both ends kept. A drag that
never leaves an 8px square draws nothing. A note is a `region` of no width and
no height rather than a new kind, so every build that reads a region reads it.
A build older than the `stroke` kind cannot decode a comment that carries one:
it skips that comment when it replays its journal and cannot import it from
artifact sync, and the comment is read again by a build that knows the kind
from the journal that wrote it. An open thread's line is drawn over its block
at a constant 2px, dashed while it waits for its comment; an open note is a dot
on its point with at most three lines of its comment beside it. Neither is
drawn once resolved. A board takes no line and no note, for the reason it
takes no area, and a touch drag under Pen draws and does not scroll. In the
drawer a line reads "Pen mark · " and a note "Note · " with the block's name.
The Send to agent prompt names a note's point and the box a line stays inside;
the line's points ride in the request's anchor.

One comment can be on several parts at once, for something about how they
stand together: two charts that disagree, a heading and the table it promises,
layers that should line up. Its anchor, the `parts` kind, names two to eight
of the named parts (a block, node, edge, row, or frame), each once; a drawn
mark is not a part, since its area or line is drawn over one block. The
anchor's `blockId` is its first part's, so anything that places a comment by
its block places this one where its first part is. In the comment box's first
line, after the **On** picker, each further part is a chip with **Remove**, and
**Add a part** adds one at a time; the picked anchor stays the first part, and a
drawn mark waiting for its comment offers no further parts. Until a comment is
begun or a part picked, **On** offers the artifact's first part, and offers it
anew once a comment begun on an offered part is sent. A part the person picked or
opened the drawer on stays past a sent comment, until they pick another or, with
nothing written, open the drawer on no part. What a begun comment is on
changes only by the person's own hand: when the part under **On** leaves the
artifact, the picker reads "Choose a part" and **Comment** waits for a choice,
with the words and the further parts kept, and the same part is chosen again
should it come back (2026-12-29). Beside a further
part the control reads **Add**, so two short names and it share one line. No
name is cut, since two parts may differ only in their last words: the line wraps
before a name does, and a name longer than the line wraps too, so a person always
sees what the comment will be on. The names in the list, and the words of a
comment, wrap inside the drawer too, also where they are one long word
(2026-12-29). The thread reads every part
it names ("Revenue, Board · Report, and a part no longer on the artifact"),
counts once on each block it names in the margin, and is listed when the
drawer is opened on any of its parts. Send to agent names each part as it
would alone and asks for those to change together, and the turn points at
every part, the first as its selection and the rest beside it; the revise
result's warning about blocks outside the request counts every block a parts
anchor names. The kind adds no command, route, or authority: the comment rules
above authorize, journal, sync, and resolve it. Comments belong to the Canvas
rather than a version, and no share or export carries them, so the kind needs
neither a Canvas schema version nor a share version. A build older than it
cannot decode a comment that carries one: it skips that comment when it
replays its journal and cannot import it from artifact sync, as with the
`stroke` kind. An agent's own comments stay on one block or frame.

### Asking about a selection

A Canvas tab that can send a turn to its own thread offers a bar of quick
actions and a free prompt on what the person has selected. The bar stands
under what it asks about, never over it, so the text or cells being chosen
never move:

- **Text.** A passage selected in the document editor offers **Rewrite**,
  **Shorten**, **Expand**, and **Translate…**, under the editor.
- **Cells.** A range of two or more cells in a sheet being worked, or a cell
  holding a formula, offers **Explain this formula** (with a formula only) and
  **Chart this range**, under the grid. The sheet's own **Chart this** adds a
  chart at once; this one asks the agent to choose and place it.
- **A slide.** Each slide in a deck's list has an ask button that opens the bar
  under it, with **Rewrite this slide** and **Visualize this point**.
- **Layers.** Layers picked in Design Studio gain the text actions in its ask
  bar, which already sends what is picked.

**Ask…** opens the free prompt, and **Translate…** opens it with its start
written; Escape closes it, and the prompt keeps the selection it opened on. A
press on the bar keeps the editor's caret and selection, and its buttons follow
what they ask about in the Tab order. Each action sends one short prompt: the Canvas's
title, id, and version, the part (a passage quoted up to 2,000 characters, a
range with its sheet and the active cell's formula, or a slide's place and
title), the request (up to 2,000 characters), and the instruction to read the
Canvas first, change only what the request is about with every other block
kept identical, or answer in the thread and change nothing when the request
is a question. The turn is queued in the Canvas's own thread, the way a
comment reaches the agent, with the selected block as its context selection,
and the bar says that it was sent or why the thread refused it. A press the
thread did not confirm can be pressed again: the Canvas tab keeps one attempt
for each selection and request until it is sent, so the retry finds the turn
the first press queued instead of queueing a second, even after the bar was
drawn again. It is offered only while the newest version is on screen, and the
person's pending edits are saved before it sends, against the version they
produce; when the save fails, nothing is sent. When the tab has followed a
version made elsewhere, by the agent or another window, or the person
accepted the agent's suggestion, since the prompt opened, the held selection
is not sent: the bar says the Canvas changed and asks the person to select
again, and keeps their words. The bar adds no command, route, or field, so it needs no
Canvas schema version (threat model row T22).

### Suggestions from the agent

The person can have a Canvas take the agent's changes as suggestions instead
of new versions. **Have the agent suggest changes** in a Canvas's More menu,
on its head, turns it on and **Let the agent edit directly** turns it back
off. The setting is the Canvas's `agentEdits: "suggest"`, which needs Canvas
schema version 58; without it the agent edits directly, as before, and that
stays the default. Only the person sets it, on the window or a person-paired
Full device, as a `manual-edit` version.

With the setting on, the host holds the agent's revision rather than writing
it. The revision passes every check a written one would, against the head it
names, and is then kept as one pending suggestion: the Canvas as the revision
would leave it, the head it was made against, the agent, its turn and prompt,
and the changes between them. A change is a block added, removed, or changed,
the order of the blocks, or the Canvas's own fields (its title, look, page,
and directions). A block is changed only when its own settings are. What a
chart, metric, or table reads from a sheet follows the sheet, so it is never
a decision of its own: the version the person's decisions make reads the
sheet they kept. A design in the brand theme that a new look redraws is part
of the look's change, so a design always wears the look the Canvas keeps.
When the person rejects a look on a Canvas that had none, a design the head
held goes back to its own brand and faces, keeping its accepted change, and
one the agent added keeps what the agent wrote. The suggestion is journaled
as `canvas.suggestion-proposed@1` in a `canvas-suggestions` aggregate of its
own, never as a version, so the Canvas, its history, its sync, and everything
read from a version stay as they were. A Canvas holds at most one
suggestion. While one waits, the agent's `read` shows the Canvas as the agent
left it, and its next revision builds on the suggestion and replaces it. A
revision that changes nothing clears it.

The agent's tool result says that nothing changed yet: the revision waits for
the person, the Canvas stays at its sequence, and the agent should tell the
person what it suggested. A revision that changes nothing says instead that
nothing waits, and that the earlier suggestion, if one waited, is withdrawn.
`read` names the setting and the waiting suggestion for the owning thread
only. The guidance travels with `read` and the result, never in the first
prompt.

**Refine** tells the person the same: "The agent's revision is held for your review above the artifact." A revision that changes nothing says instead that
the agent's earlier suggestion was withdrawn, or that nothing waits for review.

The tab shows a waiting suggestion in a notice above the Canvas, with
**Review**. The review lists each change in reading order with a comparison
and **Accept** and **Reject**:

- **Text** (rich text, headings, callouts) shows the words removed struck
  through and the words added underlined. A change besides the words is named
  in a sentence, such as "Changes the heading level." or "Changes the tone.",
  and a change that keeps every word and names nothing else reads "Changes
  this block."
- **A sheet** lists each changed cell by its address, with the value before
  and after, and the rows or columns added or removed.
- **A deck** lists each slide added, removed, or changed by its place and
  title.
- **Any other block** is named, with whether it was added, removed, or
  changed. The order reads as the blocks before and after, and the Canvas's
  own fields as the fields changed, with the title before and after.

A block is named as everywhere else (`canvasBlockName` in the domain, which
comments, the document's markers, version compare, and pinning share): by the
name it carries, such as a heading's text, a metric's label, a chart's title,
a table's caption, or a spreadsheet's title, and otherwise by a word for its
kind, such as "Board", or its kind in sentence case, such as "Rich text".

Marks pair the success or danger colour with a line and a word, so they read
without colour. **Accept all** and **Reject all** decide every change at once,
and a decision can be changed until the last one is made: a decided change
says so in its colour, and the answer it was given stands washed in that colour
behind a check while the other steps back to a plain word, so the chosen one is
the strong one. While a change lies below what the list shows, the footer says
how many beside the count, such as "1 more change below", and the list ends on
a hairline over the answers. Both keep their room, so nothing moves when the
last change comes into view. The list's fade alone was no sign: where the cut
fell between two changes it drew nothing, and four whole ones over
**Accept all** read as all of them (2026-12-28).
Each decision is journaled as `canvas.suggestion-decided@1`. A decision names the suggestions
as the review read them, so one made on a suggestion the agent has since
replaced, or decided elsewhere since, is refused and the review reads the
suggestion again. Decisions belong to the suggestion they were made on, so
when the agent replaces one the person had begun deciding, the review says
"The agent replaced its suggestion, so your earlier decisions were cleared."
until the person decides on the new one, however often the agent replaces it
first. When no change is left undecided, the accepted ones are composed onto
the head and written as one version stamped `agent-turn` with the agent as its
author, checked whole as any version is; the rejected ones are never written.
If every change is rejected, nothing is written. A chart, metric, or table
accepted without the sheet it reads, because the person rejected the sheet or
accepted its removal, would keep old values and a reference to nothing, so the
decision that leaves it so is refused before anything is written, naming both
as the review's rows do: "Revenue reads Pipeline, which you rejected. Accept
both or reject both." When the spreadsheet holds more than one sheet, the
sheet is named too: "Revenue reads the sheet Q3 in Pipeline, which you
accepted removing. Accept both or reject both." The refused decision is not
recorded, so the review still counts it undecided. A reference the agent
itself left without its sheet is the agent's, and Accept all keeps it as
written.

Only the Canvas's person decides: the window or a person-paired Full device,
checked on the host before anything is written (threat model row T23).
Accepting needs the head the suggestion was made against, and the person's
own edit or any other version leaves the suggestion stale. A re-import from
the artifact mirror's folder is the person's own action, though the journal
names the host for it, so it stays direct: it is written as a version, never
held for review change by change, and like their own edit it leaves a waiting
suggestion stale. A stale suggestion
can only be rejected: the review says the Canvas changed since and offers
**Reject all** alone. Changing the setting, either way, is the one version that
leaves a waiting suggestion open to accept. That version differs from the head
only in `agentEdits`, which a suggestion never changes, so the host moves the
suggestion onto it, with the decisions made so far, in the same transaction
(`canvas.suggestion-rebased@1`). A device paired Read only or Approve and
steer, an unproved device, and an agent's grant are refused the
setting, the read, and the decision before anything about the Canvas is read.
Shares, public links, exports, the mirror, and artifact sync never read the
suggestion aggregate, so they carry only what was accepted (threat model row
A18). A replay rebuilds the pending suggestion from the journal, and each
frame applies once. A frame this computer cannot read still keeps the
suggestions' sequence in step with the journal, and no suggestion waits after
it, so nothing is accepted on a state the host cannot read and the agent can
suggest again. Erasing the Canvas erases its suggestions, from the journal and
from what the host holds.

## Artifact library and tags

The **Artifacts** destination is the host-wide library of everything Canvas
has made: the same journal-derived projection the per-Project inventory reads,
gathered across every Project and mode on this host — the deliberate,
recorded exception to per-window Project read scoping.
The server decides its
scope; a renderer never assembles it from Project reads of its own. A paired
device is admitted to read it clamped to the Projects the remote catalog
allows, and an artifact it may not see is absent rather than shown
unavailable.

A Code thread started with **No Project** keeps its Canvas under the
thread's private [scratch Project](workspace.md#scratch-folders). The library
omits the Project name and filter entry but keeps the Project ID. Opening
the thread after a restart restores the same document and its version
history from the journal. The thread card and document read use the same
host-resolved checkout when available, including a plain folder without
a Git head. A document edit adds a Canvas version. It creates no Work
artifact and needs no Project promotion.

A Canvas a Chat thread owns outside every Project is listed for
a window on this host only, under **No Project**, while its thread still
holds it, and opens in a Chat tab; a paired device has no Project to be
clamped to, so it sees none of them.

Creation stays thread-scoped: an artifact carries the thread it was made in, so
everything started from the library starts a Chat thread, in the Chat Project on
screen when one is active, and opens beside it. The page's one button is
**New**, a menu of what can be made: **Document**, **Sheet**, **Presentation**,
**Design**, **Image**, **From a template…** and **New look…**, each with its
kind's glyph. A card, a row and the kind filter call a kind by the word New
uses, so what was started as a **Sheet** is listed as one. New always makes a
new design; the command palette's **Design Studio** returns to the last one.
**Image** opens the Image generator, which is
reached from here and from the command palette, not as a place of its own (the
sidebar, More and the account menu leave it out): its page has the same frame,
and leaving it returns to Artifacts. **From a template…** opens the
New dialog's chooser as a dialog of its own over the page, with the host's
recipes and the person's own templates, **Start** as its
answer and **New template…** in its footer. **New look…** and **New template…**
open the [look and template generator](#making-a-look-or-a-template-with-an-agent)
in a window that offers it; a paired device shows neither. A window that can
start nothing shows no New. _Why one button:_ six stood in a row over an empty
page and named tools rather than things.

An empty library opens on those things, not on a line of text: under "No
artifacts yet" and one sentence, a start tile for each of the first six, a
[miniature](#miniatures) over its name and one line, doing what the menu item
does. File mirroring stands under the list once an artifact exists, or while
somebody has chosen a mirror for the host or a Project; before that there is
nothing to copy, and the host's own default folder is not a choice.

The listing carries no filesystem path; an artifact's kind
is read from its blocks rather than declared; a preview is drawn once by the
host as a self-contained SVG and is absent when it could not be drawn;
opening an entry opens the same document by `canvasId`; and the listing is
bounded and says when it is cut. The dock's **Artifacts** tool reads the
same listing asked for the thread's Project, and opens an entry in the dock
beside the thread rather than in a tab. A Chat Canvas outside every
Project opens there too: its tab names the Project as `null`. An open
artifact has one bar under the dock's tabs: its name, where the page under it
does not open with its own title, its version and **All artifacts**, then the Canvas's own tools (Comments, Share, the menu), never a
second bar of tools above or below it. Comments and Share show their words and
carry no tooltip (a "Comments" chip under the word "Comments" said it twice);
a held Share says why in its title. The bar has one layout at every
width: the name where it is shown, its version right after it on the first row, and the tools
at the row's end where they fit beside the name's first six characters, else
whole on a second row inside the same bar. The name is shortened before the
tools leave its row, and only where it is longer than the rest of the row: kept
whole, a long name sent the tools to a 36px row of their own, mostly empty at
1440 and a lone "…" in the narrow sheet (the bar once drew the version beside
the name at 550px, under it at 480px, and left the name out at 360px). An artifact with nothing in it shows
the shared empty card inside the panel. Its list is the library's List table
(not a second row design). In the dock it keeps the name and the sync mark at
every width, without the tags, share and edited columns, so a dock resized past
its 480px minimum never squeezes the name to make room for them. Below 360px the
Export and Versions words go too.

The page opens grouped by Project, because that is how a person comes back to
their work; **All** stays the flat reading, **Shared** the live shares, and
**By tag** the person's own folders, chosen under Show in the Filter menu
([Workspace](workspace.md#list-pages-and-empty-states)). The person chooses between a
gallery of preview cards (Grid) and a list of compact rows (List); the choice is a reading preference
of the window, kept in the renderer's local storage, sent to no host, and
journaled nowhere. Every filter — text (an entry's title or its Project
name), kind, Project, mode, and tag — travels in the query, and the host
applies it; a Project filter is a Project question, so an entry that names
no Project matches none of them.

In Grid a card is one surface: the preview, the title and its facts, and the
person's tags as quiet chips under them. Adding a tag, **Export…** and
**Versions…** wait in the card's menu, in its corner, which shows when the card
is pointed at or focused. The preview fills the card's top edge to edge in
both themes. The host frames it to what it draws: figures grow until the picture
is filled, one that holds only figures stands in its middle, and it leaves out
the artifact's title, since the card names the artifact right under it. A design is drawn as what its
frame shows first, its headings in words and its lines, buttons, fields and
pictures as marks, read from its markup without running it: as empty frames,
three different designs had one picture (2026-12-29). A phone
screen drawn at a page's size was a stamp in the corner of an empty sheet
(2026-12-28). No words in it run into others or past what they belong to: a label
is cut to the room it has, a figure whose labels share the width grows only as
far as they keep that room, and a calendar's days stay square. Grown to fill the
card, a sequence's names and messages lay over each other (2026-12-28). A Canvas
that wears a look is pictured in that look. In dark,
whether the app or the system chose it, the picture is dimmed to 78% brightness,
so an artifact's white page is never the brightest thing on the page, and its
drawing keeps its own colours (an inset dark well read as a second frame only
the dark theme had). Measured: the title ink under it is 226 of 255, a dimmed
neutral page 190, and a pure white one 199. At 86% a neutral page stood at 210
and a row of cards outshone their titles, at 72% (176) paper read as a muddy
grey card, and at half brightness (122) every page was the same grey
(2026-12-28). An artifact the host drew nothing for shows a miniature of its
kind, undimmed. A card keeps room for two title lines whatever its title, so the
facts under the titles of one row stand level, and on a narrow card the edited
age takes its own line rather than breaking. In
List a row keeps a slot for its own actions (adding a tag, **Export…**,
**Versions…**, 28px) and shows them on the row under the pointer or holding
focus, as a pull request row does; on every row at once the list read as a
column of buttons. A row opens with its kind's glyph on a 28px tint of the
kind's hue, its Project behind the Project's mark, and its tags in one line:
the first, then a count such as **+2** that opens them all. A row with no tags shows
a dash there, which gives way to the add control. A search or filter that matches nothing keeps the header,
the search and the toolbar where they stand and says "No artifacts match." in
the line where the cards were, with **Clear search** (or **Clear filters**
when more than the search narrows the view) as a link, the one no-match the
pages share. The header's buttons and File mirroring's **Configure** are the
28px controls of every page, Configure in the page's type.

**Tags** are the person's own filing on top of provenance: a short label a
person puts on a Canvas from the library to find it again. A tag is a
non-empty trimmed string of at most 40 characters, a Canvas carries at most
12, and a tag is an exact label — two that differ only in case are two. A tag
is a journaled fact of one `canvas-tags` aggregate per Canvas
(`canvas.tag-added@1`, `canvas.tag-removed@1`, the aggregate version its
sequence), beside the document like comments, but host-local: it never enters
a Canvas version, so tagging changes no history, bumps no `updatedAt`, and
marks no outside content, and a share, an export, a mirrored file, and
artifact sync all leave it here. The pure `admitCanvasTagCommand` policy
validates shape and budgets, and the refusals are named values
(`malformed-request`, `oversized-payload`, `duplicate-tag`, `unknown-tag`,
`tag-budget-exceeded`, `stale-version`). Only the person changes tags, at a
window on this host or a paired device (maintainer decision, 2026-11-12; server
policy admits a person-paired device and refuses unproved devices; paired
UI follow-up remains), and the host stamps the event's
timestamp
and its own person, never a field the request carries. The listing carries
each entry's tags and a roster of every tag with how many artifacts carry
it; the query filters by one tag, matched exactly, and a synced artifact —
which belongs to another computer's Project and is not held here — carries
no tag and matches no tag filter. Tags are changed from the
library's cards and rows; the open Canvas tab carries no tag control.

**Claude artifacts in the library** (maintainer decision, 2026-11-16;
built). The library and the dock's Artifacts tool also list
every page a thread published to claude.ai through Claude's `Artifact`
tool, beside Canvas documents, in one view across all of the person's
Claude accounts. The entries come from the journal alone: each publish
already records the page's address and title, and it records also the
account that published it, the thread and the Claude artifact type. Octant
still never fetches, frames or signs in to claude.ai, so the view holds only
pages published from Octant, never the rest of an account's claude.ai
gallery. An entry shows its title, type, account, thread and date, the
published snapshot when the publish named a local file, and **Open on
claude.ai**; a page made from a type with no local file (`/design`,
`/slides`) shows a card with its type and no snapshot. A thread updating a
page it published adds a version to the same entry. **Copy into Artifacts**
turns an HTML snapshot into a Canvas document through the
[HTML importer](#html-import). A **Source** filter (Canvas, Claude) and the
kind filter apply to both: Claude's types (Design, Slides, Docs, Dashboard,
spreadsheet and the others an account offers, since claude.ai sets them per
account) sit beside Canvas's kinds, read from the type the publishing call
named, and a plain page publish reads as Page. An account filter narrows
Claude entries. Scoping is the library's: a paired device sees only the
Projects it may, and a Chat thread's entries follow its rule above.
Opening a page uses whatever claude.ai account the browser is signed in to,
and claude.ai decides whether it shows. Built: the host reads each Work turn's
published steps and each Code thread's summarized history, which keeps every
frame that published a page, so a deleted thread takes its pages with it; the
listing carries `claude`, `claudeTypes` and `claudeAccounts` beside the Canvas
entries, filtered by `source`, `claudeType` and `account`, and a Claude page
matches no tag, Shared or Canvas kind filter. The snapshot is read on request
through `/api/artifacts/claude-snapshot`, under the publishing thread's own read
check, by a window on this host only; a paired device sees the card and opens
the page on claude.ai. Which publish to a page is newest is read from its
thread's journal order, not a time: a Work step has no time of its own, so a
publish and the update after it in one turn are ordered by the turn's place
and the step's place in it, and a Code publish by its frame's cursor.

Copy into Artifacts is built for an HTML snapshot. The library has no thread
of its own for a create to name, so the copy is created where the page was
made: `POST /api/artifacts/claude-copy` names the page's mode, thread and
tool call and the title the person confirmed (the form starts from the
page's library title, and the person may change it). The host reads the kept
snapshot itself under the publishing thread's read check, the same read
**Show snapshot** makes, so nothing the request carries becomes the page. It
takes the workspace scope from that thread's durable record, refuses a thread
or Project that is no longer active, and runs the
[HTML importer](#html-import) in that Project and mode with the thread as the
origin, so the copy is bounded, stripped, marked as outside content and
journaled exactly as an imported file is. A Markdown snapshot is refused as
`not-html`. The copy has the snapshot's reach: a window on this host only. A
paired device never reads the snapshot, so it is not offered the action and
the route refuses it.

### Miniatures

What a person can make is offered as a drawing of it, not a sentence about it:
the start tiles of an empty library, the New and From a template
choosers, a library card with no picture, and the Design Studio's page sections
draw one 8:5 miniature (`canvas/CanvasMiniature.tsx`) from the kinds of the
blocks the thing holds. It uses the primary ink, two quiet steps of it, and one
hue, the kind's: blue for documents, charts, tables, dashboards and code, green
for sheets, purple for decks, plans and whiteboards, pink for designs,
prototypes and flows, teal for diagrams, maps, images and video. The kind's
glyph in a list row takes the same hue. Amber stays the held tone and names no
kind, and Mono draws every hue as the secondary ink. A miniature is decoration;
the name beside it says what it is.

## Image block

An `image` block is a picture with its `alt` text and an optional `caption`.
It names exactly one of a manifest `sourceId`, which draws as its description,
or, from Canvas version 30, a `generatedImageId`: the attachment id of a
completed generated image, which it draws. From version 33 it may instead name
a `keptImage` or a `browserCaptureId` (a screenshot the Browser kept for the
Canvas's own thread), which is how a visual review shows the screenshots it
took. Each resolves exactly as a design's asset does (see
[Design block](#design-block)): through `GET /api/canvas/design-assets` for
that version and block, as one asset named `image`, under the window
authorization `get` runs and the version's own provenance. A generated image
resolves only when the image job's thread belongs to the Canvas's Project, or
is the Canvas's own thread when a Chat thread owns it. A kept copy and a
capture are refused in Chat (`image-source-refused`). Among designs, only a
published inline document can name a kept copy (`design-asset-refused`). The definition holds only the reference,
so a replayed version keeps it and a reader is asked again each time the block
is drawn. The image is named on the block rather than in the source manifest
because a manifest entry names a Project, and a Canvas its Chat thread owns
has none.

**Framing** (Canvas version 37). An image may name its `focus`, the point
that must stay in frame as `x` and `y` percentages of the picture, and its
preferred `aspect` (`16:9`, `4:3`, `3:2`, `1:1`, `4:5`, or `9:16`). The block
then draws at that aspect, cropped about the focus with `object-position`,
and a full-bleed slide, a share, and a public link crop it the same way. A
`video` block may name `posterAt`, the second (at most 3,600) its poster frame
is taken from, which the player shows until it plays; the first Play starts
the clip from its beginning, unless the person moved the playhead first. A
share leaves the moment behind with the video bytes it names.

**Kept copies** (maintainer decision, 2026-12-03). An agent writes a
screenshot as `file`, a path inside its thread's folder or checkout. When it
creates or revises the Canvas, the host reads the file through the same
confined read a design's Project image uses (no `..`, absolute path, link that
leaves the folder, or protected secret file; a raster image up to 3 MiB) and
keeps a copy with the Canvas's Project, outside the journal, named by its
SHA-256; the block is written with `keptImage` { `sha256`, `byteLength` } and
never holds the path. A file that cannot be kept refuses the whole call with
its reason before anything is written. Every read checks the bytes against
the digest and size, so a version shows exactly the picture it was written
with, and the copy outlives the file and a removed worktree. This replaced
reading a Project file each time the block was drawn: in a Code thread that
file either got committed or, left untracked, kept the worktree from being
cleaned up, and once the worktree went the block said "Image unavailable". The
host copies only from the thread's own folder: Octant gives a thread no other
folder it may write to, and reading another folder for a confined agent would
widen what it can reach, so a screenshot taken elsewhere is copied into the
folder first. A sweep at start and after a purge removes every copy no version
of any Canvas of its Project names, sparing one kept in the last ten minutes
for a write still on its way to the journal, so a purged Canvas's screenshots
go with it.

From version 33 an image may also carry a `title` of at most 120 characters
and a `badge` (a label of at most 32 characters and a status tone), drawn
before the caption as the design system's badge and the title in the reading
ink, so a gallery of review screenshots reads as a list of findings. A gallery
is image blocks in a `columns` block; nothing new lays them out.

The block shows "Loading image" until the host answers, then the picture, or
"Image unavailable" when the image job is gone, belongs to another Project,
is not a raster image, or passes the 3 MiB image cap; a surface with no host
to ask shows "Image unavailable" too. The agent's `preview` reports a
`design-asset-unavailable` warning for such a block with the asset id `image`
and no frames, and `describe` for the `image` kind explains the field.

A PNG or PDF of the document draws the picture as the thread does, resolved
under the version's provenance before the page is drawn.

The **HTML file** writes the picture in as a `data:` image under the file's
image budget (`CANVAS_HTML_FILE_IMAGES_MAX_BYTES`), or the labelled placeholder
when it did not resolve for that reader or would pass the budget. Markdown
export and the destination's Markdown and HTML exports write the block as its
badge, title, `alt`, and caption, as they write a design's declared images as placeholders. A share, public or authenticated, carries the
picture itself (maintainer decision, 2026-11-22): the host resolves it under
the version's provenance when the share is made, the block names it by the
share's own `imageRef`, and `generatedImageId`, `keptImage`, and
`browserCaptureId` never leave. A shared image
whose job is gone when the share is made is not carried, and the block reads
as its description.

## Design block

A `design` block (Canvas schema version 9) is the one block whose content is
markup: the frames of one design at one size, `phone` (390×844), `tablet`
(820×1180), `desktop` (1440×900), or `slide` (1920×1080), each a page of
static HTML, plus one shared stylesheet. Version 16 adds the `document` size,
whose frames are sections of one page as wide as the Canvas column and as tall
as its content, and an optional `theme`: `workspace`, `none`, or (from version 21) `brand`, defaulting to
`workspace` for a document and `none` for a device size, so a product screen
keeps its own brand. The renderer draws each frame in an `iframe` with a
`srcdoc` page whose policy loads nothing but inline styles and `data:` images
and fonts, on top of the app policy the page inherits. A device-size frame
holds its children's margins, so a design that paints its own ground paints it
from the top edge, in the app, a running page and a share alike. A static frame's
sandbox never includes `allow-scripts`; a design that declares `runsScript`
is drawn in a different frame, described below. A device-size frame that is not themed has an empty
`sandbox`; a document or a themed frame has `allow-same-origin` and nothing
else, so the host can read the page: it measures the document's body with a
`ResizeObserver` and sets the frame's height to it (up to 12,000px, past which
the page scrolls inside the frame), and it installs Geist and Geist Mono into
the page as fonts built from the bundled files, because the inherited app
policy (`font-src 'self'`) refuses a `data:` font the page could name. A
themed page also receives the workspace's computed `--oct-*` tokens and
light or dark scheme, redrawn when the root's theme attributes change, and the
frame kit stylesheet, all ahead of the author's own; `DESIGN.md` names the
kit. A test renders every size and theme and asserts no static frame is given
`allow-scripts`, and that no frame of any tier has both `allow-scripts` and
`allow-same-origin`. In a static frame no script runs, nothing submits, and
the page can use none of Octant's origin. Frames link by fragment; Play draws every frame in one page so a link
shows its frame through `:target`, and the renderer writes each fragment
against the page's own address because a `srcdoc` page resolves a bare one
against its parent. The pure `canvasDesignMarkupRefusal` policy refuses, in a
static design, a script, an event handler, and, in every design, an embedded document, a remote image, stylesheet,
or font (in a `url()`, an `@import`, or an `image-set()` candidate, however a
character reference or CSS escape spells it), and any link that is not a
fragment, naming the frame and the
construct; the event store and revise policy return that reason to the
author rather than a generic failure. The sandbox is the boundary and the
link rule is part of it, because a link is the one way a page with no script
can leave. Version 17 lets a design declare up to 12 image `assets`, each a
`generated-image` (a completed image job's attachment id), a `project-file`
(a path relative to the Work thread's folder or the Code thread's checkout),
or, from version 21, a `browser-capture` (the id of a screenshot the Browser
kept; see below),
and markup names one as `octant-asset:<id>` in `src`, `srcset`, a `url()`, or
an `image-set()` candidate. The markup policy admits a reference only for a
declared id spelled literally and refuses a Project file in a Chat Canvas or
a path that is not confined. The definition holds references only. Each time
a reader draws the design it asks `GET /api/canvas/design-assets` for that
version and block; the route runs the same window authorization as `get`
(paired devices included, under their Canvas read grant) and the server
resolves each asset under that version's provenance, with nothing cached: a
generated image only when its job's thread belongs to the Canvas's Project
(never the host-wide image library), a Work file through the Work confinement
sequence under the Project root while the thread is bound to its current
revision, and a Code file the same way under the thread's checkout. A
`browser-capture` resolves only for a Work or Code Canvas, and only to a
capture the Canvas's own thread kept and its journal still retains
([Browser captures](browser-captures.md)): another thread's capture id, a
dropped capture, and any capture in Chat are not found or refused, and a
missing one draws the usual placeholder with the `design-asset-unavailable`
warning. The picture is the screenshot the capture already stores (the model
envelope, about 40 KiB), so the 3 MiB asset cap needs no change and the
capture size cap stays as it is. Website redesign is a document recipe
(`website-redesign`): the agent opens the page in the Browser, takes a
screenshot, declares the capture, shows it in a before frame, and draws the
after frame as HTML and CSS; it never fetches the site's images, styles, or
fonts into a frame. Bytes are
sniffed as PNG, JPEG, GIF, or WebP; SVG is refused because an SVG file is
markup a sniff cannot tell from other text, and inline SVG already serves
vector art. Each image is capped at 3 MiB and a design at 5 MiB, which keeps
the base64 response inside the remote gateway's 32 MiB answer limit (maintainer decision, 2026-12-13). The renderer replaces
each literal reference with a `data:` image before writing the page, so the
frame still loads nothing; an image that is loading, missing, refused, too
large, not an image, or changed since this version draws a labelled
placeholder, and the agent's `preview` reports a `design-asset-unavailable`
warning naming the block, the asset id, the reason, and the frames that name
it, never the bytes.

**Older versions and replaced Project images** (maintainer decision,
2026-11-28). A Canvas version records a path for a `project-file` asset, never
a copy of the file's bytes. Whenever a locally authored version commits
(`create`, `importHtml`, `revise`, board edits, or `refresh`) and holds at
least one design declaring a `project-file` asset, the host reads each declared
Project file under the version's unchanged authority and caps, computes its
SHA-256 digest, and appends one `canvas.version-images-recorded@1` event to a
separate per-Canvas aggregate (`canvas-version-images`, erased with the Canvas
on thread and Project purge). No image bytes are ever journaled, and none are copied
except [for Octant Connect](#pictures-from-another-computer). A
file whose change time (`ctime`) is later than the version's `createdAt` is
recorded as `unavailable` rather than stamped as the original, so a replacement
made between commit and read never masquerades as the version's image. Versions
that declare no `project-file` append nothing, and carried-in or
replica-adopted versions record nothing rather than stamping this machine's
current files onto historical versions.

The newest version keeps drawing live Project files in the workspace, HTML
file, export, and running prototype so an agent or person can edit an image and
look again without revising the Canvas. Any superseded version — across
`GET /api/canvas/design-assets`, `POST /api/canvas/html-file`, picture exports,
running prototype pages (`GET /api/canvas/design-page`), and agent previews of
older versions — compares each `project-file` against the version's recorded
digest; the preview miniature always compares even on the newest version. When
a version has a record and the file's current bytes differ (or the asset was
recorded `unavailable`), the host withholds the bytes and returns `unavailable`
with reason `changed`, which draws the placeholder (`Image changed since this
version`); restoring identical bytes draws the image again. Generated images
and Browser captures are unaffected. Versions without a record (pre-existing,
carried-in, replica-adopted, or interrupted before recording finished) keep
drawing live Project files with `mark: "unrecorded"`, which displays `"Project
images are shown as they are now"` in the Canvas workspace and preview
miniature. For version skew, `GET /api/canvas/design-assets` accepts an
optional `marks` parameter (`labelled` for the workspace, `recorded` for the
preview miniature): without `marks`, a new host sends `missing` instead of
`changed` and omits `mark` so older clients draw a placeholder; against an
older host that refuses `marks` with 400, a newer client retries without it for
the newest version only and leaves older versions and preview miniatures as
placeholders.

<a id="pictures-from-another-computer"></a>

**Where a computer keeps its artifacts in step through Octant Connect**, it holds a copy of
what each version shows, its own and those of the person's other computers. [That copy stands
in](connect-artifact-library.md#which-bytes-a-version-shows) for a file that changed, moved or
went since the version was made. What is still to come from another computer is `unavailable`
with `onItsWay`, and is drawn as not here yet until the window has asked again. A picture says so
only to a client that sends `marks`. The agent's `preview` warns of none of those.

An authenticated snapshot carries a design's frames, static or running, from
share version 10, as the author wrote them. The secret filter reads values,
not markup, so a Canvas that holds a design is shared only when the sharer
acknowledges that its markup is shared as written
(`acknowledgedMarkupSharedAsWritten`); without it the share is refused as
`consent-required`, and markup that holds a token or key in a recognisable
shape is refused as `unsafe-payload` even then. A shared design carries the
images it declares as the share's images from share version 18, each named by
the share's own reference rather than its path or id, so its frames draw
them; one that did not resolve when the share was made draws a placeholder. The snapshot viewer draws a shared design with the same block
the live Canvas uses, so its frames get the same sandbox and page policy, and
a reader that only knows share version 9 refuses the snapshot as a future
version rather than drawing a frame any other way. A shared prototype runs
from a page the host tickets on a share access that names it (`runDesign`):
the access is decided and journaled like any read of the snapshot, the ticket
is the page route's own single-use ticket, and the page is that snapshot's
design. It waits for **Run**, as in the thread. Markdown export writes frame
titles, not markup. HTML export writes a design's frames as written, each a
sandboxed `srcdoc` page that carries the frame policy in a `meta` element
ahead of everything else in it: a static design as one page per screen with
an empty `sandbox`, and a running design as one page of every screen with
`sandbox="allow-scripts"` and the served page's policy without `sandbox`,
which a page cannot declare for itself. No frame has `allow-same-origin`, and
the bridge is left out, since an exported page has no host to report to. Every
exported HTML document carries a policy of its own, first in its head, with
`default-src 'none'`, `connect-src 'none'`, and `frame-src 'none'`, so the file
loads nothing wherever it is opened: a frame's page forbids its script every request but not leaving, and
a prototype that set its own address loaded another page, which reached a
local listener; the document's policy refuses that navigation, and a `srcdoc`
frame, which is not one, still draws. A `srcdoc` page inherits the document's
policy, so the document admits inline script only when it draws a running
frame. Present and Play open a near-full-window dialog with a full-screen
toggle (`requestFullscreen` on the player; Esc leaves, and the arrow keys keep
moving slides). **PNG and PDF export** draw the same standalone pages in the host's
browser, under the preview's no-route switches and request interception. A
Canvas that holds device-size or slide designs is drawn one frame to a sheet at
the frame's own size: a PNG per frame, named `Title 1.png`, `Title 2.png` and so
on (padded to the count), or one PDF with a page per frame at that size. A PDF
prints a frame that runs no script as the page draws it, so its text stays
selectable: the frame is written into its sheet same-origin, its colours exact
ahead of the author's rules, and it still runs nothing, since its sandbox is
`allow-same-origin` alone and neither its policy nor the sheet page's admits
script (a frame written into the sheet page inherits that page's policy, so the
page admits the inline images and faces a frame's own policy does). Where print
would not keep a frame as drawn, by the check a deck's slides take
(`readSlidesPrintAsDrawn`: a shadow, a backdrop blur, colours an author set to
print otherwise, or more than 20,000 elements), and for a running frame, whose
page is served with a sandboxing policy, the sheet holds the frame's picture
drawn at twice its size instead. A deck's slides are drawn as the deck section
above describes. A
running design is drawn as a single sheet after the preview's settle wait. A
Canvas with no such frames is drawn as the thread draws it: one PNG (cut off at
a fixed height) or an A4 PDF laid on paper by what the Canvas shows. A document
flows over as many upright pages as it needs, or prints on the paper its page
setup names. A sheet is drawn for paper rather than as its grid, which lays out
only the rows in view: every row of every sheet, its columns fitted across the
page in the grid's proportions, its header row repeated on each page, no row
split across two pages, and its formats, tones, data bars, and totals kept; a
sheet with more than six columns prints on its side. A Canvas that shows one
dashboard, or one diagram, beside nothing but headings and dividers is one
page: it is laid out at the width inside a landscape page's margins and only
shrunk, never enlarged, to fit, a dashboard on a landscape page and a diagram
on a page turned to its own shape. Beside its data or a second diagram it
flows instead, since the rows or drawings would be too small to read on one
page. A PNG or PDF export may be limited to chosen frames of one design: the
prepare request names `frames` (the design's block and up to 96 of its frame
ids, each once), and only those frames are drawn, in the design's order, one
sheet each at its own size, with no deck and no other block beside them. A
running design is one program, so choosing its frames is refused (`refused`),
and so is a frame the design does not hold or `frames` on any other form
(`malformed`). The card names the same `frames` beside `drawsDesignFrames`,
and the export's intent and record journal them, so the record says which
frames left. A host from before chosen frames cannot decode such a record and
skips it on replay, as it skips any frame that no longer decodes. For a folder
export the card names each new file in the set, including numbered copies.
A name taken after review needs a new approval. See
[Canvas export destinations](#canvas-export-destinations).
The Gist destination declares Markdown only and the sharehtml.org destination
declares one HTML page, so neither is offered the picture forms. The sharehtml
destination uploads the rendered HTML to sharehtml.org's anonymous API.
Only the unlisted page URL and page ID enter the receipt. The adapter discards
the one-time management URL. Octant never stores, displays or copies that
credential. This destination needs no local connection. Folder exports to a
synced folder (Google Drive, Dropbox, any client that watches a local folder)
are the file-share path: Octant adds no cloud of its own. Pictures of design frames are as unreadable to the share filter as the
markup, so their card sets `drawsDesignFrames` for the person to acknowledge,
and a themed design needs the window's `frameTheme` as in HTML export.
A picture of a design frame draws the declared images its frame names,
resolved under the version's provenance, and the host resolves only those.
Each page drawn has the HTML file's image budget of its own, 4 MiB of image
bytes (`CANVAS_HTML_FILE_IMAGES_MAX_BYTES`), which the host counts as the
5,592,408 characters of base64 those bytes take, data address included; every
page of one export together has at most four pages' worth, 16 MiB (that
budget × 4). An image past either draws the labelled placeholder, and the
card says how many did (`imagesLeftOut`).
The export approval card says when the document writes design markup
(`writesDesignMarkup`), so approving it is the person's acknowledgement that
markup leaves as written. In a destination's Markdown or HTML export a
declared image draws a placeholder; the HTML file below writes in those that
resolve for its reader, and a public link's share document carries the
images the document displays (see [Shares](#shares)). A design in
the workspace theme is exported in the theme the person's window draws it
with: an HTML export of a Canvas that holds a design carries `frameTheme`, the
scheme and the frame's token values, because an exported file has no Octant
page to read them from. They are values to bound, not markup: the contract
admits only token-shaped names and values that cannot end a declaration, and
the host writes only the tokens a frame receives
(`DESIGN_FRAME_THEME_TOKENS`), checks each value again
(`designFrameTokenValueIsSafe`, which the app's own frames use), and adds the
frame kit, which lives in `packages/domain` so the app and the export share
one copy. An export handed no theme writes a themed design as its titles. An
exported document frame cannot be measured, so it scrolls at a fixed height,
and it does not carry Octant's fonts; the tokens' own fallbacks apply.

**HTML file.** The Canvas surface's More menu offers **Save as HTML file** and
**Copy HTML**: the version on screen as one self-contained file a person can
open offline in any browser or paste into another tool. It is the HTML export's
document, drawn on the light scheme with Octant's own anatomy written into one
inline stylesheet (callouts as the frame kit draws them, an even hairline and
a dot in the tone's ink before the first line, metric tiles in a row, a
progress bar, a status badge, tables that scroll in their own box), and every
picture inline as SVG from the layout the board draws: each chart type with its
axis, gridlines, series hues (the chart series, `packages/theme/src/chartSeries.ts`) and legend; the
sequence, state, entity-relationship, swimlane, mind-map, and node-edge
diagrams; the treemap, heatmap, and bar list. The reading the Markdown form
writes follows each picture under a **Data** disclosure, so no value is only in
a picture. A destination's HTML export draws the same document under the
approval card's body limit (`CANVAS_EXPORT_BODY_MAX_BYTES`, 256 KiB). Pictures
make it larger than the reading a destination received before they were
drawn, so a Canvas that exported then must still export: when the drawn
document would pass the limit, each picture but the node-edge diagram (drawn
before the others) is written as its reading alone, unfolded, and each styled
block as its text. The stylesheet and no-load policy every HTML document now
carries add about 3 KB that this does not take back. Math is MathML, which needs no font. Design frames are written as in
the HTML export above, under the same sandbox and page policy; a running
prototype runs there and reaches nothing (the frame threat model, F11). The
file names only system and generic font families and loads nothing: the
document's policy refuses every load, and the only address outside it is a link
block's own `http(s)` link, which a reader follows by choice. `POST
/api/canvas/html-file` renders it under the window authorization `get` runs
(a paired device's Canvas read grant included) for the version the window
names, with the window's `frameTheme`. It names no destination, so it holds no
approval card, calls no plugin, journals nothing, and sends nothing anywhere: the
file goes back to the window that asked, which downloads it or writes it to the
clipboard. Text passes the same share filter as every export, so a host path,
a credential-shaped value, and a source's opaque reference are redacted, and no
host, Project, thread, Canvas, version, image, or source id is written. Each
design's declared images resolve under the version's provenance, as when the
reader draws the design, and are written in as `data:` images up to 4 MiB of
images for the whole file (`CANVAS_HTML_FILE_IMAGES_MAX_BYTES`, charged once per
reference); an image past that draws the labelled placeholder, the file says how
many were left out, and so does the result (`imagesLeftOut`). The whole file is
at most 7 MiB (`CANVAS_HTML_FILE_MAX_BYTES`) measured as the JSON string the
answer carries it in, where a newline, quote, backslash, or control character
takes two to six bytes, so the answer fits the 32 MiB a paired device is served;
past that it is refused as `too-large`.
The surface's status line says what happened, and when the file holds design
markup, that the markup is included as written. An image block that names a
source draws as its description, as on screen; one that draws a generated
image is written in as a `data:` image under the same image budget, or as the
labelled placeholder (see [Image block](#image-block)). The agent's
`octant_canvas` tool has no export operation, and this adds none.

A share refuses an action block, whose
command runs only on this host. That refusal, and any block or field the share
contract does not carry, are checked before the snapshot is journaled and
reach the owner as an `unsafe-payload` denial: the Canvas cannot be shared, not
a malformed request. A device-size design is always a sidebar Canvas for the
author's own request (a preview card in the thread); a `document` design, with
or without script, may be asked for `inline`. An authored
revision declares the current schema version on the version and its
definition, so a Canvas written under an earlier version moves forward and can
gain a design; a version append never moves a Canvas back. Agents writing
a design can be silent for minutes while composing the tool call, so Chat and Work
wait the stalled-turn limit for a provider event before cutting a turn off, as Code does.
The limit is a setting in Settings › Orchestration › Stalled turns, 30 minutes by default,
which may be turned off (maintainer request, 2026-11-12); see
[Provider runtimes](provider-runtimes.md).
Chromium stops painting sandboxed frames that are `inert` or have
`pointer-events: none`, so a frame shown as a picture stays hit-testable and a
cover over it takes the pointer.
A whole app window is a `desktop` design that runs script, and it is built in
steps. A frame and the shared stylesheet each hold up to 65,536 characters
(`CANVAS_MAX_DESIGN_MARKUP_LENGTH`, raised from 32,768): a finished window at
1440×900, with its sidebar, panes, tabs, and script in one frame, ran past the
old number, and 64 KiB holds one with room. The limits that keep a document sane
are unchanged: 24 frames, 128 blocks, 256 KiB of text across the whole Canvas
(so about three frames this large, or many smaller screens), and a 1 MiB
payload. Widening a limit needs no schema version: a reader that predates it
refuses the larger frame as invalid rather than drawing it wrongly. An agent
does not send the window in one call. `revise` takes `designEdits` instead of
`blocks`: for each named design block, a replacement `styles`, `frames` added
or replaced by `frameId`, and `removeFrameIds`. The host reads the current
version, requires `expectedSequence` to equal its sequence so a person's change
in between is not overwritten, marks the reading thread as a read does, applies
the edits, decodes the edited design whole, and revises with the full block list,
so every other block and frame is kept and the markup policy, budgets, and
authority are the ordinary revise path's. Describe's `design` guidance teaches
the order (shell first, then a frame per screen), the `app-redesign-prototype`
recipe names the shape, and the worked `app-window` example shows state without
a framework: one `state` object, one `render()` that writes it to the page and
sets CSS variables such as `--accent` on the root, and one delegated listener.
In the thread a running prototype is drawn at its design size, scaled to the
column; **Full screen** (where the browser offers it) takes the prototype and its
header, so **Stop** stays reachable, and scales it to the screen's height as well
as its width. Play for a static design has the same control. A lone static desktop
window takes the board's full width instead of the thumbnail width a row of
screens shares.

Version 18 lets a design declare `runsScript: true`, which makes it a running
prototype. For it alone, the markup policy admits inline `<script>` elements
and event handlers; a script file, every remote load, `meta`, `base`,
embedded documents, and links that leave the design stay refused. Device-size
running prototypes cannot take the `workspace` theme; running `document`
designs (`size: "document"`, `runsScript: true`) may declare `theme: "workspace"`
so interactive inline HTML visuals follow Octant's appearance. From version 38
any running design may wear a brand and name kit libraries (see
[The library kit](#the-library-kit)). A `srcdoc` page
inherits the app policy (`script-src 'self'`), so the host serves the page
itself. `POST /api/canvas/design-run` names the version, block, optional start
frame, and optional validated `frameTheme` (`scheme` and allowlisted `--oct-*`
token values for workspace-themed running documents); it runs the same window
authorization as `get` (mode, Project, window, and a paired device's Canvas
read grant) and returns a path holding a single-use ticket of 32 random bytes
that expires in 10 seconds and authorizes that one page. When serving a
workspace-themed running document, the host injects the validated `--oct-*`
tokens, semantic visual theme aliases (`--background`, `--foreground`,
`--card`, `--border`, `--primary`, semantic tone/surface pairs, `--chart-1..6`,
`--radius`, `--font-sans`, `--font-mono`), a transparent root, and (for
`inline-visual` blocks) an overridable `8px` `html` gutter ahead of the
author's stylesheet. The ticket is held in
memory only and is forgotten when redeemed, so a replayed or expired one is
refused; the window credential never enters the address. `GET
/api/canvas/design-page?ticket=` redeems it only for a frame load
(`Sec-Fetch-Dest: iframe` when the browser sends it; the desktop's main process
asks for the page without a fetch destination, and only for a ticket the
renderer named) and serves the page with
`Content-Security-Policy: sandbox allow-scripts; default-src 'none';
script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:;
font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none';
form-action 'none'; base-uri 'none'`, `Referrer-Policy: no-referrer`, and
`Cache-Control: no-store`; a refusal carries the same headers. A design or
prototype has a per-Canvas **Allow network** switch, off by default, that only
the person sets, at a local window or a paired device, never an agent or a
routine; while it is on, a running page of that Canvas may ask the host to
fetch public addresses for it through the host's filtering proxy, which
refuses loopback, private ranges, link-local addresses and the host's own
listeners, and nothing else about its sandbox changes
([Allow network](#allow-network); maintainer decision, 2026-11-12). A browser
or phone the host's own person paired at Full offers the switch for Canvases
holding a running design (`runsScript: true`); restricted, watching, and
unproved sessions never see it and receive `403`.

**A connector app's page.** A connector app
([Connectors: connector apps](connectors.md#connector-apps)) is its own page
kind on the same ticket and path, not a design block, and it never passes the
HTML import or its bounds (maintainer decision, 2026-12-07).
`POST /api/canvas/connector-app-run` names the thread, turn and tool call,
runs that thread's read check, and serves only an app whose step carries the
stored page's digest; with `run` it issues the ticket. The host serves the
page as its server wrote it, with three things at the start of its real
`<head>`, found by reading the page's opening as a browser does, so a `<head>`
named in a comment or a script does not count (when anything else comes
before a `<head>`, the page wrote none, and a head is added after `<html>` or,
without one, just past the doctype and leading comments, so the page keeps
standards mode): the bridge script, one host-written adapter, and
one inert JSON island holding the call's input and result, escaped so no text
in them ends the element. The adapter makes the page its own `window.parent`,
reads every JSON-RPC message the app posts before the app's listeners can,
answers `ui/initialize` with the theme, the inline and full-screen display
modes, the frame's width, the platform and the locale, delivers the input and
result (none for a part left out), passes the app's `tools/call` on as an
`app-call` message on the bridge channel (`{ id, payload }`, payload at most
512 KiB) and answers it with the surface's `app-result` (`{ id, payload }`, at
most 2 MiB), with at most 16 calls waiting per page and the 17th answered
`too-many-at-once`. On the same channel and bounds it passes the app's other
requests as `{ request }` payloads of six kinds: `read-resource` (from
`resources/read`), `message` (`ui/message`), `note`
(`ui/update-model-context`, structured content as its JSON text),
`save-files` (`ui/download-file`, embedded text or bytes or a resource
address per file), `open-link` (`ui/open-link`) and `display-mode`
(`ui/request-display-mode`); its `ui/initialize` names the matching host
capabilities and offers inline and full-screen modes on every client. The wire method
names stop at the adapter. It answers every other request "not
supported". The host decides each call
([Connectors: connector apps](connectors.md#connector-apps)). Its policy is the running policy with
`sandbox allow-scripts allow-forms`, the declared resource origins added to
`script-src`, `style-src`, `img-src`, `font-src` and `media-src`, the connect
origins as `connect-src`, and `blob:` and the frame origins as `frame-src`;
only `https:` and `wss:` origins pass, and `form-action 'none'` and
`base-uri 'none'` stay. In Strict it gets the running policy with `allow-forms`
and no origin. The app runs as soon as its page loads, and in Strict only
after **Run** (maintainer decisions, 2026-12-07); it needs no Allow network
switch, since the person chose the connector and its server chose the
domains. A browser draws it in a frame whose `allow` attribute names exactly
the declared permissions.

Declared
images are resolved under the version's provenance and written in as `data:`
images: every image once, and a repeated reference only while the page's
images stay within the design's 5 MiB as base64, after which it draws a
placeholder, so the page fits the remote gateway's 32 MiB rather than arriving
cut short. The remote gateway forwards that one path as a pre-auth route,
because a frame's load carries neither the session proof nor Octant's
headers and the ticket is its whole authority, and serves the page under the
running policy in place of its own. The one exception is a connector app's
page: the gateway keeps its served policy, and its `Permissions-Policy`, only
when that policy is exactly one the host writes for an app, the Strict policy
or one rebuilt from the sources it names (`isConnectorAppPagePolicy`), so a
phone or a browser frame reached remotely keeps the app's declared sources and
forms and no answer can widen its own policy. Its document policy adds
`frame-src` for that path on its own origin. The renderer's policy adds `frame-src 'self'` and the loopback
design-page path, which the packaged `file://` and Vite renderers reach on the
loopback host. The host writes a bridge script first in the page; it posts the
page's height (including root vertical padding and re-measuring on DOM or
layout mutations as tabs and toggles switch), uncaught errors cut to 280
characters, and a heartbeat every second on the `octant-design-frame@1`
channel and listens for host-to-frame `theme` updates. A running workspace
visual keeps its page and its controls on a theme change. The browser and
phone send the current colors to the sandboxed frame when it loads. The
desktop sends the bounded frame theme through the preload after the first
heartbeat. The bridge grants no additional authority. Because it runs first, it also stops any message to the page that
did not come from the frame that holds it, the page itself, or a frame of the
page's own, before the page or a library hears it, so another running page
beside it in the same window cannot message it through its parent's frames. The renderer reads only typed, bounded messages (below), clamps height
to 48–12,000px, and shows errors as text. A page with no heartbeat for 5 seconds
(10 for the first) while the window is visible is removed and shown as stopped
with **Run again**, as is a page that posts more than 250 messages in a second,
which would starve the renderer that holds **Stop**, and a page that loads a
second time, which is a page it navigated to. Host chrome holds a visible
running label and **Stop** strictly outside the frame. In the thread, a regular
prototype or third-party imported page starts only on **Run**; the sidebar runs
it on open. A thread's own `octant_html` inline visual (a single inline
`document` block with `blockId: "inline-visual"`) runs immediately on open so
tabs, toggles, and comparisons are directly clickable in the reply, renders
chromeless on the conversation surface with its host-owned **Running**/**Stop**
and card/sidebar actions in a quiet footer outside the frame, and leaves wheel
scrolling with the thread on desktop. A running page is in the tab order, right
after Stop, and Octant never moves focus into it when it opens; in a browser,
page script can still take focus on its own in some cases (see the frame threat
model, F10).

In a browser the page is drawn in a frame sandboxed to `allow-scripts` alone,
and the renderer accepts only messages whose `source` is that frame's window
and whose origin is opaque. A browser cannot cancel a self-navigation, so the
Run control says the prototype is not network-contained, and says that its
script can still connect to another computer, under the
[Canvas HTML frames threat model](../security/canvas-html-frames-threat-model.md).

On desktop a running prototype is never drawn in a frame. A page policy does
not cover WebRTC, and the renderer's WebRTC policy stops only UDP: on Electron
43.5.0 a peer connection naming a TURN server over TCP still reached a local
listener from a sandboxed frame. A session of the app's own process can be kept
off the network but not off the app's resolver: Electron 43 has no resolver
rule for one session, and the app's other sessions need to resolve names, so
in such a session a `dns-prefetch` link made the app look up a name the page
chose. So the prototype runs in the **prototype host**, a process of its own
with the same no-route switches as the preview browser, a resolver rule that
answers every name with not-found among them:

- **The process.** `apps/desktop` starts the host from its own executable with
  a host switch (a packaged app always runs its own entry, so the entry runs
  either the app or the host). It has no Dock icon or windows on screen, a
  throwaway data directory, and leaves when the app's IPC channel closes or it
  is sent SIGTERM, at once and whatever a page's `beforeunload` asks; a host
  still running after that is killed, and the app kills one still running as
  it exits. It
  runs while a window that prepared it or opened a prototype keeps its page:
  when the last such window closes, loads another page, or its renderer exits,
  the app stops the host, even one still starting, and the next run starts a
  new one only after the previous child's exit is observed. Stop calls share a
  bounded completion: channel disconnect, SIGTERM, then SIGKILL. A signal sent
  is not evidence of exit; unconfirmed exit refuses replacement. Accepted app
  quit waits for this completion alongside host shutdown. A cancelled quit
  leaves the host running. Pending opens are cancelled, and late readiness or
  frames from a retired host cannot reach a new owner. Message listeners and
  app-exit hooks are removed after exit; an error guard may remain until the
  child reports its channels closed to absorb a late IPC failure.
- **Preparing.** A run is two separate facts: whether it is contained (what the
  person is told) and where it is drawn (the desktop's own surface, or a frame).
  Whatever builds the run, a prototype drawn on the surface is not asked for a
  ticket until the renderer has asked the main process to prepare the surface;
  a shared snapshot's prototype takes the same path as a live one. The agent's
  preview browser is contained and draws a frame, because it is an ordinary
  browser with no such surface. Preparing starts the host, which points its
  in-memory session at a SOCKS address that is never a proxy, with
  `<-loopback>` so loopback is not exempt, reads back that a public and a
  loopback address both resolve to it and neither to `DIRECT`, reads back that
  `localhost` does not resolve, and refuses every device, screen capture, and
  download, and every permission but those a connector app's page declared
  (below). When it cannot, the prototype reports why and does not
  run; it is never drawn in a frame instead, and the app window cancels any
  frame navigation to the design page. The app window has no `<webview>`.
- **What may open.** The renderer names only the host's ticketed address and
  the page's size, under a surface id it chose. The main process refuses any
  other address and opens a prototype only once the host is ready. Each
  prototype belongs to the window that opened it: only that window hears its
  events or may send it input, and its prototypes close when it closes, loads
  another page, or its renderer exits. An open still waiting on the page when
  that happens is dropped and its page request cancelled.
- **The page.** The main process asks the host for the ticketed design page
  itself and hands the prototype host the page with its content type and
  policy. The host serves it once, under an `octant-prototype:` scheme of its
  session, to an offscreen window sandboxed and context-isolated with no Node.
  Nothing else is served, so the page needs no route to the host's loopback
  address and the host API is unreachable from it. The one other thing that
  scheme answers is a question from a page whose Canvas has **Allow network**
  on, which is relayed, not routed ([Allow network](#allow-network)).
- **Drawing and input.** The host paints the page offscreen, at twice its
  pixels on a Retina display, and sends each changed rectangle, one frame at a
  time: the next goes only once the window says it drew the last, and paints
  meanwhile fold into one changed rectangle of the latest. Each prototype may
  send 128 MB of pixels a second; a larger frame goes, and the next waits until
  it is paid back. The renderer
  paints it on a canvas the same size, scale, and placement as a frame, so
  expanded and in-thread placements, sizing to content, and redraw without
  restart are unchanged. The renderer forwards pointer, wheel, and key events
  in the page's own pixels, copy, cut, paste, select all, undo, and redo as
  edit commands, and the page's cursor back. The main process checks each
  input's shape before the host plays it back. Text typed through an input
  method's composition, and assistive technology reading inside the page, do
  not reach it: the page is a picture to the window.
- **The bridge.** The page's preload forwards its bridge messages, cut to type,
  height, and message text, to the host, which passes on at most 251 a second
  (one past the renderer's flood limit, so the renderer still sees a flood) as
  events of that prototype. The host runs only the six edit commands by name. The renderer applies the same channel, type, bounds,
  heartbeat, and flood checks, and also stops a prototype whose page goes away.
  There is no window or origin to check because the page has no parent frame to
  post to.
- **What the page may do.** The host refuses new windows, every navigation and
  redirect, non-proxied UDP, and every permission a connector app's page did
  not declare. The renderer reads
  Command-Escape (Control-Escape elsewhere) before anything is forwarded and
  moves focus to the prototype's Stop; the main process also refuses to forward
  it. The page never holds the window's focus, so it cannot take the keyboard
  back.
- **A connector app's page.** The desktop draws a connector app
  ([Connectors: connector apps](connectors.md#connector-apps)) on the same
  surface, asked for with `platform: "desktop"`, its Stop outside the canvas.
  The window prepares the host for the app's declared hosts before it asks
  for the page, and names those hosts and the declared permissions when it
  opens it; the main process checks both again. A page with no declared host
  (every page in Strict) runs in the no-route host above, unchanged. A page
  with declared hosts runs in a second prototype host started for that set of
  hosts, one process per distinct set, never in the no-route host: the same
  executable, switch, data directory, lifetime, and stop rules, with a routes
  argument (`--octant-canvas-prototype-routes=<host>=<address>,...`) that
  changes two switches. A packaged app's launch accepts the host switch
  alone or followed by exactly one routes argument of that shape, read by the
  same parser the host uses, and refuses anything else. Before it starts that host, the main process judges
  where each declared host leads: it resolves every name with the system
  resolver (5 seconds each) and judges every answer under the Allow network
  proxy's address rule (`canvasNetworkAddressRefusal`, below), with this
  machine's interface addresses reserved, and, when the Octant server the
  desktop reaches is on another computer, that server's name and the
  addresses it resolves to: a declared host that names or leads to it is
  refused, so a page never gets a direct route around the host's authority
  checks (hard line: authority is checked on the host before any side
  effect). When that server's name does not resolve within 3 seconds, its
  addresses are unknown and no app with declared hosts runs. A name that does not resolve, or
  any answer that is loopback, private, link-local, an overlay network, or
  another address the internet does not route, refuses the whole app, so a
  declared `127.0.0.1.nip.io`, a rebinding name, or `router.local` never
  becomes a route to this machine or the local network. Each admitted name is
  pinned to one judged address (an IPv4 one when it has one), and the host's
  resolver rule is `MAP <host> <address>, ..., MAP * ~NOTFOUND`: the declared
  names resolve to their pins alone and every other name answers not-found,
  so a DNS answer that changes later cannot move the route. Its proxy stays
  the dead SOCKS address with a bypass list of `<-loopback>` and exactly those
  hosts, so only they go direct. The pins are that host process's identity
  and last as long as it runs: pages that declared the same hosts open in it
  under the same pins, and once it has stopped the next page judges the hosts
  afresh. A window that closes, reloads, or loses its renderer while its
  hosts are being judged, or an app that stops its hosts meanwhile, gets no
  host from that judgement: none is started for a page that is gone, so none
  runs unowned until the app quits. Before it is ready the host reads back that a `.invalid` name and a
  loopback address go to the dead proxy, that each declared host goes
  `DIRECT` and resolves to its pin and nothing else, and that `localhost` does
  not resolve. The main process and that host each admit only plain lowercase
  host names of at most 253 characters, at most 32, with no wildcard, port,
  scheme, IP literal, `localhost`, `.local`, or `.invalid` name, and the host
  admits only a pin the internet routes; either refuses the app otherwise.
  Pages that declared the same hosts share that process; each page's origin is
  opaque, so they share only the route. The main app's sessions never use it.
  Either host
  grants a connector app's page only the permissions it declared (a camera or
  microphone for each media type asked, a location, writing the clipboard), and
  every other page none; reading the clipboard, notifications, and devices are
  never granted.

The app window still gives each sandboxed document its own process
(`IsolateSandboxedIframes`, per-document grouping), because Electron 43 grouped
one site's sandboxed frames into one process, so a page spinning in a loop held
the next frame.

The containment probe (`bun run smoke:canvas-prototype-containment`) holds this:
a hostile page in the prototype host reaches no UDP, TCP, HTTP, or host
listener and asks the resolver for none of its names (`dns-prefetch` and
`preconnect` links, STUN and TURN servers named by host name), while the same
page in a frame of the app's own process does look them up. It also opens the
hostile page, with its policy removed, as a connector app's page for one
declared host that does not exist. The main process's judgement refuses that
host when the resolver answers 127.0.0.1 and starts no host. For the public
case the probe replays a recorded `example.com` answer so it can exercise
pinning even when external DNS is unavailable. The page runs, its request to
the declared host goes to the pinned address, no resolver is asked for any
of the page's names, the declared one included, and nothing reaches a
listener here.

### The library kit

From Canvas schema version 38 (share version 24; each number lives in one
constant, `CANVAS_RUNNING_KIT_SCHEMA_VERSION` and
`CANVAS_SHARE_RUNNING_KIT_SCHEMA_VERSION`) a running design may wear a brand
and may name the libraries its script uses. An older runtime refuses either as
a declared future version.

**Brand.** A running design, at a device size or `document`, may declare
`theme: "brand"` with a `brand` under the token rule a static design follows
(see [Looks](#looks)). The host writes the brand's checked tokens and the frame
kit into the page as `<style>` elements ahead of the author's stylesheet, the
same elements a static brand frame gets, and the faces the brand names from
Octant's bundled files as `data:` faces. No host value is written into a
script, and the page's sandbox and policy stay the running tier's. Run on the
Canvas, Play, Present, the preview's stills, an HTML export's running frames,
and a public link's running frame draw the same tokens; the public link's
policy loads no font, so there a face falls back to its generic family.

**Libraries.** `libraries` names one to five of `three` (three.js 0.188.0,
MIT, global `THREE`), `d3` (D3 7.9.2, ISC, global `d3`), `anime` (anime.js
5.1.0, MIT, global `anime`), from version 44 `react` (React 19.3.1, MIT,
globals `React` and `ReactDOM`), and from version 53 (share version 35, in
`CANVAS_REVEAL_KIT_SCHEMA_VERSION` and `CANVAS_SHARE_REVEAL_KIT_SCHEMA_VERSION`)
`reveal` (reveal.js 6.0.2, MIT, global `Reveal`), each once, on a design with
`runsScript: true` only (`design-library-refused`). `CANVAS_LIBRARY_KIT` in `@octant/domain` pins
each by package, version, licence, global, files, byte length, and SHA-256. The
host reads the files from its own install, never the network: the packaged
server's `canvas-kit` folder beside its build, or its `node_modules` in
development, once per process. When a file is missing or its bytes do not
match its pin, the page says which library could not be written in and why,
the bridge reports it as the page's error, and the design's script never runs
without the library it was written for. A matching library is written into the
page as an inline classic `<script>` right after the bridge and the network
script, in kit order and before the design's markup, so its global is set
before the author's script runs. three.js ships only as modules, so the kit
joins its two pinned module files into one strict classic script that sets a
frozen `THREE` and refuses files whose shape is not the pinned one. React
ships only as CommonJS, so the kit joins the production files of `react`,
`scheduler` (MIT), `react-dom`, and `react-dom/client` in that order, each
given a `require` that answers only the modules before it; `React` is the
`react` module and `ReactDOM` a frozen merge of `react-dom` and
`react-dom/client`, so `ReactDOM.createRoot` is there. reveal.js is its
classic build, `dist/reveal.js`, and needs its stylesheet, `dist/reveal.css`,
which the kit pins as it pins a file and writes as one `<style>` right after
the libraries' scripts, ahead of the theme and the author's stylesheet, so a
design's own rules win. After it the host adds one rule of its own: a
`.reveal` root that is the frame's child, or the child of the element an
import wraps the page in, is `100vh` tall, because reveal.js sizes a
slideshow from its root and a frame has no height of its own; a design that
sizes the root itself keeps its size. Its themes and plugins are not in the
kit. The stylesheet loads only the `data:` images it holds. After reveal.js's
script, in the same element, the kit writes a few lines that answer
Present's steps for the slideshow (`frameScript`): on the `octant-step`
event they call `Reveal.next()` or `Reveal.prev()` while a fragment or a
slide remains that way, and cancel the event, so a slideshow the person
imported steps through itself before Present moves the deck past its first
or last slide. A page that listens for the step on its own window decides
instead: each listener it adds there is counted, and while one listens the
kit's lines stand aside. They run as the library does, in the page under its
own policy, and call only reveal.js's API; where no bridge asks (a public
link, an HTML export) they are idle. A library
file that could end its element (`</script` or `<!--`), or a stylesheet that
could end its own (`</style`), is refused. Each library
is written in after a comment holding its licence notices, its own and those
of the packages its file bundles (D3 bundles `delaunator`, ISC, and
`robust-predicates`, the Unlicense; React's carries `react`, `react-dom`, and
`scheduler`; reveal.js bundles `fitty`, MIT), and a library's stylesheet after
the same notices, which the kit pins and copies beside the
packaged server as it does the library. A bundled package that is only a
build-time dependency of its library, as `fitty` is of reveal.js, is not
installed with it, so the kit keeps that licence's text, taken from the
version the library's build bundled and pinned all the same; a notice that is missing or differs
refuses the page as the library would, so an HTML export that holds a library
holds its notices. A library loads nothing and adds no API the page lacked,
and every surface the host draws writes the same bytes. The page stays within
its 8 MiB: the host counts its markup and libraries first and gives its images
only what they leave, drawing an image that does not fit as a placeholder, and
a page whose markup and libraries alone pass the cap is refused whole, with a
note that says so, rather than served cut short. The public
share service holds the kit too: it installs the same pinned packages, reads
each library from its own install, matches it to the same pins, and writes
it into a running frame's page ahead of the author's markup, so a public link
runs a design that names libraries after **Run**. A library the service lacks
or whose bytes differ refuses the page with the reason, and the link says so
instead of offering Run
([Canvas public links: Viewer safety](canvas-public-links.md#viewer-safety)).
A script written as JSX runs there too from share version 36
(`CANVAS_SHARE_JSX_SCRIPT_SCHEMA_VERSION`): the host turns it into plain
script with its pinned transform as it builds the share, and the share
carries that script beside the JSX; the service transforms nothing.

**JSX.** From version 44 a running design that names `react` may write a
script as `<script type="text/jsx">`; any other design that does is refused
(`design-library-refused`). The stored design keeps its JSX, so it stays the
source a person or an agent edits. When the host draws the page, on every
surface that draws one (Run, Play, Present, the preview's stills, and an HTML
export), it turns each such script into a plain classic script with Sucrase
3.35.1 (MIT), pinned in the server and bundled into a chunk that loads the
first time a page holds JSX, never at start-up. The transform writes React's
classic `React.createElement` calls and touches nothing but the JSX: the rest
of the script keeps its own syntax, and the page its sandbox, policy, and
containment. JSX that does not parse, or a page drawn before the transform has
loaded, becomes a script that throws a `SyntaxError` saying why, which the
bridge reports as the page's error; the design's own script never runs
half-written. The written script is escaped so that no text in it ends its
element or opens a comment. A share carries such a design from share version 26. From share version 36 a public link's share also carries, beside each
frame written in JSX, the plain script the host's transform makes of it, as
the frame's `runningHtml`: read by the design policy again with the design's
declared assets, never itself reading as JSX, and no longer than a frame's
markup may be. The link runs that, and draws a still frame from the JSX as
written. A frame whose JSX does not transform, and a share whose body would
pass its budget with the script beside it, leave without it, and the link
says the design needs Octant to run, as a share before version 36 does. An
authenticated snapshot carries the JSX alone, because the reader's host
turns it into script.

The [Canvas HTML frames threat model](../security/canvas-html-frames-threat-model.md)
(F23, F24) holds these rules. The `describe` guide for prototypes names the
libraries and their globals, tells the agent never to load them itself, and
says a running page reaches the screen at about 16 frames a second at
1920×1080, so what moves should stay small. It offers reveal.js for a page
that is a slideshow of its own, at size `slide`, with its slides styled by
the design, and a deck for a presentation Octant keeps.

### Motion, recording, and the Canvas's own data

**Motion.** From Canvas schema version 46
(`CANVAS_DESIGN_MOTION_SCHEMA_VERSION`) a running design may be an animation:
`motion: { seconds }`, a whole number from 1 to 60, says how long it plays
from the moment its page loads. The page draws the motion itself, with the
kit's animation library or its own script, and should show its last state
without moving under `prefers-reduced-motion`. Motion is refused on a design
that runs no script (`design-run-refused`). The artifact library lists a
Canvas whose defining block is such a design as a video. A share leaves
`motion` behind and needs no new share version, because only a recording
reads it.

**Recording.** In the desktop app a running prototype is drawn on Octant's own
canvas, and its controls hold **Record** beside **Stop**. Recording uses the
runtime's own media recorder on that canvas, at no more than 30 frames a second,
as MP4 where the runtime writes it and WebM otherwise, so it adds no dependency
and no muxer. **Stop recording**, stopping the prototype, closing its block, or
five minutes end it, and the video is saved through the window's download as
`<title> recording.mp4`, or `.webm` when it recorded WebM, with a line naming
the file, or a line saying the window refused the save. A design with motion
offers **Record video** instead, which runs it again from its start and records
exactly its `seconds`. While it records, the status beside the controls reads
**Recording** in the danger role.

**Recording Play, and a design run in a browser.** A browser draws a running
prototype in a sandboxed frame whose pixels the window cannot read, and Play
draws a flow or a design in the window itself, so these are recorded through
the browser's own capture of this tab, once the person allows it. **Record**
sits in Play's bar beside **Restart**, for a flow and for a design that is not
slides, and beside a design run in a browser frame (**Record video** for an
animation, which captures first, then runs it again from its start). It opens
the browser's share prompt, asking for this tab first, as video alone, with no
switching away; nothing is recorded until the person picks this tab. The
capture must be one picture of a browser tab with no sound, and it is then
limited to the player's stage, or to the running frame. With Element Capture,
where the browser has it, only that element and what it draws are recorded,
so nothing else on the page, and nothing Octant draws over the player, reaches
the video. Where the browser has only Region Capture, the crop keeps the
player's box, so what Octant draws over that box can appear too; while such a
recording runs, Octant hides its own tooltips and notices. Either limit takes
only on a capture of the tab that holds the player, so it is also the check
that the person picked this tab. Picking a window, a screen, or another tab,
or closing the prompt, lets the capture go at once and says plainly that
nothing was recorded and why, and a player that closes while the limit is
being applied records nothing. While it records, the player's bar shows
**Recording**, with a live dot, beside **Stop recording**; that is the one
mark in the desktop app, and a browser also shows its own sharing mark. The
browser's **Stop sharing**, **Stop recording**, the end of the run, closing
the player, or five minutes end it, and the video is saved as above. Only a
browser with the share prompt, Element or Region Capture, and a recorder that
writes MP4 or WebM offers it, which today means a Chromium-based one.
Elsewhere there is no **Record**: a line under the
player's bar says why in its place, "Recording is off: this browser can't
limit a recording to the frame." (or can't record a tab, or records no video
Octant can save). An off button read as one that was on. In the desktop app the window's own session
answers the prompt without the system picker: it grants the asking app
window's own page, as video, on the person's press, and refuses a frame inside
the page, any other page, an ask without a press, and any ask for sound, with
no stream. The boundary is the [threat model](../security/canvas-html-frames-threat-model.md)'s
F1 and F26. Recording reads no new field, so it takes no Canvas or share
version.

**The Canvas's own data.** From Canvas schema version 47 (share version 28;
`CANVAS_DESIGN_DATA_SCHEMA_VERSION` and
`CANVAS_SHARE_DESIGN_DATA_SCHEMA_VERSION`) a running design may read up to
eight tables and sheets of the same Canvas: `data: [{ name, blockId }]`, each
name lowercase letters, digits, and hyphens, starting with a letter, at most
40 characters. The domain policy refuses a source that is not a table or a
sheet of this Canvas, a name used twice, and `data` on a design that runs no
script (`design-data-refused`). The host reads the values when it issues the
page's ticket, from the version the reader was just allowed to read (or the
shared snapshot's own blocks), works a sheet's formulas out itself, and writes
one script into the page after the kit and before the author's markup. A
share carries a sheet a design reads without its totals row, so a design run
from a snapshot reads the same rows as in Octant. The
page reads `octant.data(name)`: a table as `{ kind: "table", columns, rows }`,
each row an object keyed by column id, and a sheet as
`{ kind: "sheet", title, sheets: [{ name, columns, rows }] }`; every value is
frozen, and an undeclared name answers `undefined`. Nothing is asked at run
time and nothing goes back: to change the numbers, revise the table or sheet,
and the next run reads the new version. The values count toward the page's
8 MiB and are at most 2 MiB together; a source over that, or one whose block
is gone, is left out and the page's console says which. The preview, picture
exports, and an HTML export write the values of the version they draw. The
public share service writes no host values into a page, so a public link draws
such a design as its title and a note that the link cannot run it, as it does
one that names a kit library the service cannot write as pinned; a design
that names libraries the service holds runs there with them.

The [Canvas HTML frames threat model](../security/canvas-html-frames-threat-model.md)
(F25, F26) holds these rules. The `describe` guide for designs tells the agent
how to give an animation its length and how to read a table or a sheet.

### Allow network

A running design has no connection. A person can give one Canvas's running
pages a filtered one: the **Allow network** switch, per Canvas, off by default
(maintainer decision, 2026-11-12). The page never gets a route of its own. It
asks the host, and the host fetches public addresses on its behalf under the
destination rule below.

**Turning it on shares the Canvas with the internet.** A page with the switch
on can send anything it holds (its own markup, the images the host wrote into
it, and whatever the person types into it) to any public address: in the
address of a request, and in the JSON body of a `POST`. That is the
accepted consequence of the switch, and the dialog that holds the switch says
so. What stays protected is everything outside the page: Octant's API and
renderer, the window credential, the person's files, loopback services, the
local network, cloud metadata addresses, and this host's own listeners
([threat model](../security/canvas-html-frames-threat-model.md), F16 to F19).

**The switch.** `GET /api/canvas/network-access?canvasId=` reads it and `POST
/api/canvas/network-access` sets it, under the window authorization `get` runs
for that Canvas. The person sets it at a local window or on a device the
host's own person paired (the route admits `principalActsAsHostPerson`, and
such a device never reaches the restricted-device catalogue), never an agent
or a routine. The route refuses every other principal (an unproved or
restricted device, an agent grant), the remote product classifier gives a
restricted device neither path although one is a `GET`, the agent's Canvas
tool has no operation for it, and nothing a Canvas holds can ask for it,
because the bridge grants nothing and a page holds no credential. A change is
journaled as `canvas.network-access-changed@1` with the local person as its
actor, on an aggregate of the Canvas's own (`canvas-network-access`, keyed by
the Canvas), so the choice survives a restart and is erased with the Canvas
when its thread or Project is erased. In the sidebar the Canvas's More menu offers **Allow
network…** on a Canvas that holds a prototype; it opens a dialog that states
the consequence above in one sentence beside the switch, so the person reads
what they are choosing where they choose it. While it is on, the Canvas header
shows **Network on** (which opens the same dialog), and every prototype of
that Canvas, in the sidebar and in the thread, says **Network on** in its own
chrome, running or not. A page keeps the policy it was served with, so turning
the switch on reaches a prototype when it is run again.

**How a page reaches the proxy.** `design-run` marks a ticket as
network-capable only when a local window asked for it and the Canvas's switch
is on. The desktop app's page is covered under "In the desktop app" below. When
a browser frame redeems that ticket (`Sec-Fetch-Dest: iframe`) and
the switch is still on, the host mints a network token (32 random bytes, held
in memory only, at most 8 per Canvas, one hour unless renewed, below) and
serves the page with three directives changed, each naming a path under that
token (maintainer decision, 2026-11-13). With
`<base>` for `<this host's loopback origin>/api/canvas/network/<token>/`:
`connect-src` names `<base>` in place of `'none'`, `img-src` gains
`<base>image`, and `font-src` gains `<base>font`. Every other directive, the
`sandbox`, and the parent frame's sandbox are unchanged, so the page still has
an opaque origin, no cookie or storage, no media, frame, or form destination,
no WebSocket (a WebSocket address is not one the policy names, and the route
answers no upgrade), and no path on the host but those. After the bridge the
host writes one more script, which sends what the page's script asks of an
absolute `http:` or `https:` address to its path instead: a `fetch`, the `src`
of an `img` element, a `FontFace`, and a `url()` in a `style` element the
script adds (a font in `@font-face`, an image anywhere else). An image's `src`
is sent to its path when the script assigns it, by the property or by
`setAttribute`, whether or not the element is in the page, so an image a
script preloads with `new Image()` loads; markup the script inserts is caught
when it is attached. Read back, `src` is the proxied address, as
`getAttribute` and `currentSrc` report it. `data:` and `blob:` addresses and
one already proxied are left as written. Not sent anywhere: `srcset`, and a
`url()` in an inline `style` attribute. A design's own
markup and style sheets still name no remote address
(the markup policy under [Design block](#design-block) refuses every remote
load when the design is written, with the switch on or off), so
an image or a font from the network is one the page's script asks for. A page
can also call a path itself. A `fetch` is a `GET`, or a `POST` whose body is a
JSON string; the script refuses any other method or body, and the page's own
request headers are not passed on.

**The proxy.** Three paths under `/api/canvas/network/<token>/` are answered,
for a live token alone; the token is the whole authority and names one Canvas:

| Path         | Method        | Loaded by (`Sec-Fetch-Dest`, when the browser says) | Passed on                                 |
| ------------ | ------------- | --------------------------------------------------- | ----------------------------------------- |
| `fetch?url=` | `GET`, `POST` | a script (`empty`)                                  | any content type                          |
| `image?url=` | `GET`         | an image (`image`)                                  | only a response that declares `image/*`   |
| `font?url=`  | `GET`         | a font (`font`)                                     | only a response that declares a font type |

The route reads no cookie, window credential, or Octant header, and attaches
none. The host sets every outgoing header itself: a `GET` carries `Accept:
*/*`, `Host`, and nothing else. A `POST` (maintainer decision, 2026-11-13)
must declare `Content-Type: application/json` and carry a body of at most
256 KiB that reads as JSON; it goes out with `Accept`, `Host`, `Content-Type:
application/json`, the body's length, and that body, so no cookie,
`Authorization`, API-key header, or any other header the page chose leaves,
and neither does a cookie of the host's. Another content type is refused
(415), a larger body is refused whole (413), and a body that is not JSON is
refused (400). Every other method is refused (405), as is a body on the image
or font path. A browser's preflight for the JSON `POST` (`OPTIONS` on
`fetch`) is answered for a live token with `GET, POST`, the `content-type`
header, and no credentials. Each path answers only the kind of load it is for,
so a proxied page is never drawn as a document or a frame on the host's
origin, and the image and font paths refuse (`response-type-not-allowed`) a
response of any other declared type, so neither is a second way to read a
document or an API (`canvasNetworkResponseTypeAllowed` in `packages/domain`;
a font type is `font/*` or one of the older `application/` font types).
Every answer carries `Content-Security-Policy: sandbox; default-src 'none'`,
`X-Content-Type-Options: nosniff`, `Content-Disposition: attachment`,
`Cache-Control: no-store`, and `Access-Control-Allow-Origin: *`. Of the
fetched response it passes on the status, the content type, and the body;
`Set-Cookie` and every other header are dropped. There is no path for media
and none for a WebSocket. On every request it
checks the Canvas's switch again, so a token outlives the switch for no
request at all. A request a session carried to the route (one the remote
gateway forwarded for a paired device) is refused whatever token it names: the
proxy answers a frame on this machine.

**The destination rule** (`canvasNetworkUrlRefusal` and
`canvasNetworkAddressRefusal` in `packages/domain`). An address is fetched
only if all of these hold, for the first request and for every redirect:

- the scheme is `http` or `https`, on that scheme's own port (80 or 443), with
  no user name or password, and the address is at most 2,048 characters;
- the name is not `localhost` or under `.localhost`, and is not a name this
  host's own listener answers to;
- every address the name resolves to is public. Refused: loopback
  (`127.0.0.0/8`, `::1`), private ranges (`10.0.0.0/8`, `172.16.0.0/12`,
  `192.168.0.0/16`, `fc00::/7`), link-local (`169.254.0.0/16`, which holds
  the cloud metadata address, and `fe80::/10`), carrier-grade NAT
  (`100.64.0.0/10`, where overlay networks put their members), the
  unspecified addresses, multicast, the other blocks the IANA registries mark
  not globally reachable, and the IPv4-mapped, NAT64, 6to4, and Teredo forms
  of any of them, judged by the IPv4 address they carry;
- no address it resolves to is one of this machine's own interface addresses,
  whatever the port, so no Octant listener (the loopback server, the private
  listener, the remote gateway) is reachable through the proxy even on a
  machine with a public address. Linked computers are reached only at private or overlay
  addresses, so the classes above already refuse them.

The host resolves a name once per connection, judges every address it got, and
connects only to those addresses; nothing resolves the name a second time, so
a name that answers public and then private is refused when it next resolves,
never connected. A redirect is not followed by the transport: the host reads
its `Location` and runs the whole rule again, at most 5 times. A `POST` is
repeated with its body only by a 307 or 308, at a destination judged afresh;
any other redirect is followed with a `GET` and the body goes no further. An
image and a font are fetched under the same rule, hop by hop.

**Bounds**, per Canvas, as constants in `canvasNetworkPolicy.ts`: a response
of at most 5 MiB (a larger one is refused, not cut short), a `POST` body of at
most 256 KiB, 30 seconds for a request with all its redirects, 4 requests at
once, and 60 requests a minute, counted across the three paths. A request
past a bound is refused with a reason the page can read.

**A token lives one hour and is renewed while its page is open** (maintainer
decision, 2026-11-13). The surface that holds a running page (the prototype's
own chrome in the window that ran it, in a browser and in the desktop app
alike) asks the host every 20 minutes to keep that page's token alive:
`POST /api/canvas/network-access/renew` with the single-use ticket the window
ran the page with. The host gives the token minted for that ticket another
hour when the caller is a local window that may read the token's Canvas and
the switch is still on. Stopping the page, closing its window, or leaving the
Canvas ends the asking, so a closed page's token is gone within the hour.
Nothing else renews: using a token does not, and a renewal names the page's
ticket, never the token, under a window credential a page does not hold. So a
token that leaked from a page cannot be kept alive by whoever holds it; it
ends with the page it came from. A token that aged out (the machine slept past
the hour) or was revoked is not brought back; the page is run again. The cap
of 8 per Canvas and the revocations below are unchanged.

**Turning it off** forgets every network token of that Canvas in the same
call, before the change is answered, so a page already running loses the
proxy at its next request.

**Erasing the Canvas** (with its thread or its Project) does the same: the
purge tells the switch, which drops what it had read of that Canvas and
forgets its tokens, and the proxy route refuses a token whose Canvas no longer
exists whatever the switch last said.

**What never carries the permission.** The switch belongs to the Canvas on
this host and travels with nothing. A shared snapshot's prototype, a published
page's snapshot, the agent's preview, an exported or saved HTML file, and a
public link are ticketed or written without it: their page policy stays
`connect-src 'none'` and no token is minted, so a reader of a share or a
public link never fetches through the person's host.

**In the desktop app.** A prototype there runs in the prototype host, whose
process has no route and no resolver, and that stays so with the switch on: the
host's proxy and resolver switches and the readback that proves them are not
touched, and the page is given no address on the network, the loopback host
included. Its requests are relayed instead, over the two channels that already
exist (page to prototype host by the host's private scheme, prototype host to
the app's main process by their IPC channel):

- **Minting.** The main process asks for the ticketed design page with the
  desktop bridge secret (`x-octant-desktop-secret`, the proof every brokered
  desktop route already takes) and the surface id it will draw the page on
  (`x-octant-prototype-surface`). The host mints a token for that request only
  when `admitDesktopBroker` admits it as the desktop bridge on `127.0.0.1`
  (so never a request with an `Origin`, one a session carried, or a native
  window's main), the request names no fetch destination, the ticket is
  network-capable, and the switch is still on. The token is answered to the
  main process in a response header (`x-octant-canvas-network-token`) and is
  not in the page: the page's `connect-src` names
  `octant-prototype://network/<surface id>/`, its `img-src` and `font-src`
  the `image` and `font` paths under it, and its script sends a `fetch`, an
  image, and a font there. The main process keeps the token beside the surface and passes the
  prototype host the page with a mark that it has a network, never the token.
- **The page's side.** The prototype host's scheme handler, the only thing
  that answers `octant-prototype:`, serves the page once as before and
  otherwise answers exactly `octant-prototype://network/<surface
  id>/<fetch, image, or font>?url=<one address>` for a surface it was told has
  a network (`canvasPrototypeRelayRequest`, a pure function): a `GET` of any
  of the three, a `POST` of `fetch` that declares `application/json` (its body
  read there and refused past 256 KiB), and the browser's preflight for that
  `POST`, which the handler answers itself. Any other host, path, query,
  method, body type, or surface is refused there and goes no further. An `http:`,
  `https:`, `ws:`, or `file:` address never reaches the handler: it is
  refused by the page's policy, and without the policy by the dead proxy.
- **The relay.** The prototype host sends the main process the surface id,
  which of the three paths was asked, the address, and a script's JSON body;
  no header of the page's crosses. The main process makes one request to
  `<host>/api/canvas/network/<that surface's token>/<fetch, image, or
  font>?url=<address>` (`canvasNetworkRelayAddress`: the address is one encoded
  query value and can change neither the path nor the host): a `GET` with no
  header of its own, or for a body a `POST` with `Content-Type:
  application/json` and nothing else, with no cookie and no redirect followed,
  and hands back the status, the body, and the answer's fixed headers. The address is not judged in Electron: the host's
  route applies the destination rule, the bounds, and the switch, exactly as
  for a browser's page.
- **Ending.** The token is forgotten by the main process when the prototype
  closes, its window goes, or the prototype host stops, and its requests still
  in flight are cancelled. While the prototype is open the window that ran it
  renews the token on the host by the page's ticket, as a browser's window
  does; the main process holds the same token throughout and the page still
  holds none. Turning the switch off revokes it on the host, so
  the next relayed request is refused there.

What the page gained is one question it can ask ("fetch this public address",
as a script, an image, or a font, with a JSON body if a script sends one)
and nothing else: it still has no socket, no name lookup, no address of the
host, no token it could send out, and no way to read another surface's
answers. The two Chromium privileges the scheme gained so a page's `fetch` of
it is delivered (`supportFetchAPI`, `corsEnabled`) open no route: the handler
is still the one thing that answers it.

The containment probe (`bun run smoke:canvas-prototype-containment`) draws the
hostile page twice more with its Canvas's network on, once with the page's
policy removed, against the host's real proxy and destination rule over a
stand-in for the far side. Measured in Electron 43.7.11 on Linux (2026-11-13):
no UDP, TCP, or HTTP listener and no other host route was reached and no name
was looked up; the proxy route was asked only by relayed `GET`s with no added
header and one `POST` whose only added header was the JSON content type; a
public address was fetched with `Accept` alone; a JSON `POST` the page sent
with an `Authorization` header, an API key, and credentials went out with
`Accept` and the JSON type alone; an image and a font were fetched through
their paths and drawn, and markup asked for as an image was not passed on;
loopback, the host's own address, and the metadata address were refused by
the rule; a `PUT` was refused by the host's script, a body that is not JSON
by the route, and a body not declared as JSON, a `POST` to the image path,
another path, and a second address by the scheme handler; another surface's
relay and the page address were refused by the page's policy, and by the
handler once the policy was removed; and a `fetch` from a fresh frame reached
nothing. Not measured: the packaged macOS app.

**Where it works today.** In a browser on the host's own machine and in the
desktop app. A browser the host's own person paired offers the switch, which
changes what pages on the host may reach; its own pages are served without a
token, and its shell runs no prototype yet. A Nightly client window does not run prototypes.
In a window that does not run them, a prototype says so and names where it runs.

Rationale: a looser page policy (`connect-src https:`) was rejected because a
browser would then connect from the person's machine, with its address, to
anything, private addresses included, and nothing could bound or revoke it. A
proxy path named by the page policy keeps one revocable door that the host
judges. `GET` alone keeps a page from driving a form or an API with a body
through the person's address; widening that is a later decision.

## HTML import

A person can bring a single HTML page they already have, such as a page an AI
assistant made for them, into a new Canvas. **Import HTML…** sits at the start of the
Create Canvas form's footer wherever a person can create a Canvas (today the
Chat thread's Canvas tools); pressed, the import form takes the create form's
place until its Cancel, and it takes a file the person chooses or markup they
paste. The artifact library's **Copy into Artifacts** runs the same import on a
Claude page's kept snapshot ([Artifact library and tags](#artifact-library-and-tags)). It opens a new Canvas in the same thread and Project a create there
would, and nothing else: the page is the whole document, one `design` block.
The feature and its copy say "HTML page"; Octant reads no assistant's own
artifact format and copies no other product's identifiers.

- **Authority.** `POST /api/canvas/import-html` carries the scope a create
  carries (host, mode, workspace, origin thread, requested authority) and runs
  the create route's window context and Project check, then the create
  policy's request authorization, before the page is read. The server builds
  the create request itself (blank intent, no sources) and writes the Canvas
  through the same create path, so an import can reach no Project, thread, or
  mode a create could not. A device the host's own person paired imports too
  (maintainer decision, 2026-11-12): it has no window context on the host, so
  the route reads the mode and Project from the request's own workspace scope,
  checks that Project is active and of that mode (a Chat import in no Project
  stays owned by the thread it names, which the create policy checks), and
  journals the create with the device as actor while the version keeps the
  person as its author. An unproved device has no window
  context and is refused. The paired browser offers the Create Canvas form and
  **Import HTML…** together in a Chat thread's Canvas tools to a device that
  acts as the host's person, using the same named-Project scope check and
  device-actor journaling. The phone offers the same import from a Chat thread's
  Views and panes, from a file or pasted markup with an optional title, and
  shows the host's summary of what was taken out or its refusal.
- **Bounds and refusals.** The page is at most 256 KiB of UTF-8
  (`CANVAS_HTML_IMPORT_MAX_BYTES`), checked on the host; a body past the
  route's 1 MiB read is answered as too large too. What survives the import
  must fit one design frame and one stylesheet (65,536 characters each).
  Anything else is a discriminated refusal, never a partial Canvas:
  `too-large`, `not-html` (no element at all, or binary content holding NUL),
  `unparseable` (a tag, attribute value, comment, or script, style, or title
  element that never ends), `empty` (nothing left to draw), and `unsupported`
  (the design policy still refuses what is left, with its reason). A create
  the window may not make is the create's own `denied` result.
- **Shape.** The pure `importCanvasHtmlPage` (domain) makes one
  `document`-size design with `theme: "none"`, so the page keeps its own look
  and is as wide as the Canvas and as tall as its content. A page that uses
  reveal.js from the kit is a slideshow, which fills a fixed screen rather
  than growing with its content, so it becomes a `slide`-size design. Head and body
  `style` elements become the design's stylesheet (a `media` other than
  `all` or `screen` is kept as an `@media` block); the body's markup is the
  frame; inline script from the head goes first; the body's own attributes
  move to an element wrapping the page, and a body event handler such as
  `onload` becomes a listener on the window, which is what it listened to.
  Comments are dropped.
- **Tier.** The tier is read exactly as the design policy reads any design:
  a page that still holds an inline `<script>` or an event handler declares
  `runsScript` and is a running design, under the served page, `sandbox
  allow-scripts`, page policy, bridge, prototype host, and Run rules above;
  every other page is a static frame. A page whose only script was a file
  is static once the file is taken out. No import chooses a looser tier, and
  the result is checked by `canvasDesignMarkupRefusal` and
  `canvasDesignStylesheetRefusal` before it is written, as an agent's design
  is.
- **No new egress.** A frame loads nothing and leaves nothing, so the import
  takes out what the page would fetch or where it would go, and the window
  lists each kind with its count and up to three examples (an address, a
  `rel`, or a setting name, shown as text): script files, stylesheets and
  `@import`s, images, fonts, and media that are not inline `data:` images
  (a CSS `url()` becomes `none`), links that are not a fragment (an empty,
  bare `#`, or `javascript:` link is removed without a report), embedded
  pages, form destinations (`action`, `formaction`, `ping`), page settings
  (`meta` other than charset and viewport, which the host writes itself,
  `base`, and `link` elements other than stylesheets), and SVG `set` and
  `animate`. Nothing is fetched on the page's behalf.
- **Kit libraries.** A classic `<script src>` that loads a library of the
  [library kit](#the-library-kit) at the very version the kit pins, from a
  registry mirror that serves a package's files by name and version
  (`https://cdn.jsdelivr.net/npm/<package>@<version>/…` or
  `https://unpkg.com/<package>@<version>/…`), is not taken out as missing:
  the design names that library in `libraries`, and the host writes its own
  pinned copy into the page, as it does for an agent's design. `react-dom` at
  React's version is React. Only the library's own build counts: the kit's
  own files of the package (three.js's `build/three.module.js`, reveal.js's
  `dist/reveal.js`), the same build published unminified (D3's
  `dist/d3.js`, anime.js's `dist/bundles/anime.umd.js`), or the package
  named alone. Any other file of the package, an add-on (three.js's
  `examples/jsm/…`), a plugin, or another build, is not the library and is
  taken out. Any other version, address, file, or script type (a module defines no
  global the page's own script reads) is taken out and listed as any script
  file is, and so is a library on a page left with no script of its own,
  which is static. A stylesheet `link` to the kit's own stylesheet for a
  library the page gets, at the pinned version on the same mirrors
  (reveal.js's `dist/reveal.css`), is not missing either, because the host
  writes it with the library; one for a library the page does not get, and a
  library's themes, are taken out as any stylesheet is. The window says
  which libraries the page now uses from the kit (`kitLibraries`).
- **Outside content.** The page came from outside Octant. The Canvas's first
  version commits together with a `canvas.outside-content-carried@1` record
  naming the writer `imported-page:<versionId>`, which is never a thread, so
  every agent that later reads or previews the Canvas is marked under the
  harness's taint rules, the thread it was imported into included, and a
  person's Clear on that thread does not exempt it. A record that cannot be
  written refuses the import. The Canvas title is what the person typed or
  the file's name, never the page's `<title>`: the agent tool's `list` hands
  titles to an agent without reading the Canvas, so outside text stays in the
  design, whose title is the page's own.
- **Window.** The renderer reads the chosen file as text (and refuses one
  past the bound without sending it, as the host would), then shows the new
  Canvas's name, its tier (a running page says it starts on open in the
  sidebar or on **Run** in the thread), and what was taken out. The panel
  stays open on that summary; the thread lists the Canvas meanwhile.

Rationale: a separate "imported" tier, or a looser policy for a page the
person chose, was rejected because it would give outside markup more than an
agent's design gets; fetching the page's stylesheets or images at import was
rejected as new egress from the host on a page's behalf. The Canvas title rule
keeps an import from adding an unmarked channel to an agent's context.

## Verification

- Block policies and layouts: `packages/domain/src/canvas*.ts` and their tests
  (for example `canvasPolicy.test.ts`, `canvasDiagramLayout.test.ts`,
  `canvasMathPolicy.test.ts`, `canvasRecipeStarter.test.ts`).
- Service, revision routes, and comments: `apps/server/src/canvas/canvasService.test.ts`.
- The artifact library and its tags: `apps/server/src/canvas/artifactLibraryService.test.ts`,
  `canvasTagService.test.ts`, `apps/server/src/artifactLibraryRoutes.test.ts`,
  `packages/domain/src/artifactLibraryPolicy.test.ts` and `canvasTagsPolicy.test.ts`,
  and the page and its tags in `apps/web/src/artifacts/ArtifactLibraryView.test.tsx`
  and `ArtifactLibrarySurface.test.tsx`.
- A Chat thread's own Canvas: offered and bound in
  `apps/server/src/canvas/canvasAgentTools.test.ts`, created, listed,
  revised, and replayed in `canvasService.test.ts` and
  `canvasProjection.test.ts`, served and listed over the API in
  `apps/server/src/canvasRoutes.test.ts`, erased with its thread in
  `apps/server/src/threadRetentionService.test.ts`, and its tab restored in
  `apps/server/src/shellService.test.ts`.
- Looks: each look's checks in `packages/domain/src/canvasLooks.test.ts`; the
  version-35 gate in `packages/contracts/src/canvas.test.ts`; the scheme base,
  heading face, and series roles in `canvasDesignFrameKit.test.ts`; the roles a
  document writes in `canvasDesignSystemPolicy.test.ts`; Word and Excel styles
  in `canvasDocxExport.test.ts` and `canvasSpreadsheetIo.test.ts`; the agent's
  look in `apps/server/src/canvas/canvasAgentTools.test.ts`; the switch, a
  running prototype's theme, and the exports in
  `apps/server/src/canvasRoutes.test.ts`, `canvasExportService.test.ts`, and
  `artifactDocumentRender.test.ts`; the menu in
  `apps/web/src/canvas/CanvasDesignSystemPanel.test.tsx`; the phone's colours
  in `apps/mobile/design-system/theme.test.ts`; and every look in both schemes,
  with diagrams, maps, plans, and math, in the visual check's `canvas-look-*`
  scenes.
- Preview: `apps/server/src/canvas/canvasPreviewService.test.ts`,
  `canvasPreviewWarnings.test.ts`, and `canvasPreviewBrowser.smoke.ts`.
- The document editor: the Markdown round trip and the HTML refusal in
  `apps/web/src/canvas/editor/richTextMarkdown.test.ts`; the bar, the `/` and
  `@` menus, and the Markdown view in `RichTextEditor.test.tsx` and
  `apps/web/src/canvas/blocks/TextBlocks.test.tsx`. Inline references: the
  link form in `packages/contracts/src/canvas.test.ts`; names in plain prose,
  captions, and notes, and a Project file's path read and written, in
  `canvasDocumentPolicy.test.ts`; the version-40 refusal and the version-57
  file form in `canvasPolicy.test.ts`; the Project file search and who may run
  it in `apps/server/src/canvas/canvasProjectFiles.test.ts`; names in a share and in Word in
  `canvasSharePolicy.test.ts` and `canvasDocxExport.test.ts`; and how the
  reader checks and draws them in
  `apps/web/src/canvas/references/InlineReferenceLink.test.tsx`.
- Finished documents: numbering, references, footnotes, the contents, the
  checks, and the page in `packages/domain/src/canvasDocumentPolicy.test.ts`;
  the version-39 gate in `packages/contracts/src/canvas.test.ts` and the
  share's in `canvasShare.test.ts`; the unknown reference in
  `canvasPolicy.test.ts`; what a share carries in `canvasSharePolicy.test.ts`
  and how the share service draws it in `apps/share/src/shareService.test.ts`;
  Word's header, captions, footnotes, contents, table style, and section in
  `canvasDocxExport.test.ts`; HTML and Markdown in
  `apps/server/src/canvas/artifactDocumentRender.test.ts`; the warnings in
  `canvasPreviewWarnings.test.ts`; the agent's setup and guide in
  `canvasAgentTools.test.ts`; the drawn header, contents, captions, notes,
  pseudocode, and print style in
  `apps/web/src/canvas/CanvasDocumentFinished.test.tsx`; and the visual
  check's `canvas-finished-document` scene.
- Working a sheet: every adopted function against a fixed result, and the
  functions left out, in `packages/domain/src/canvasSpreadsheetFunctions.test.ts`;
  ranges, fills, validation, totals, data bars, and the checks in
  `canvasSpreadsheetSheetTools.test.ts`; the workbook's parts in
  `canvasSpreadsheetXlsxParts.test.ts` and a styled workbook reopened as the
  sheet it was in `canvasSpreadsheetIo.test.ts`; the version-41 gate in
  `packages/contracts/src/canvas.test.ts`; what a share carries in
  `canvasSharePolicy.test.ts`; the warnings in `canvasPreviewWarnings.test.ts`;
  the grid's selection, fills, clipboard, widths, and marks in
  `apps/web/src/canvas/blocks/SpreadsheetBlock.test.tsx`; and the visual
  check's `canvas-sheet-tools` scene.
- Dashboards: filters, their values, and the rows they keep in
  `packages/domain/src/canvasDashboardFilters.test.ts`; the rows behind a
  category in `canvasChartDrill.test.ts`; the small-multiples layout in
  `canvasChartSmallMultiples.test.ts` and the export's grid in
  `apps/server/src/canvas/canvasExportChart.test.ts`; the chart checks in
  `canvasChartChecks.test.ts` and `canvasPreviewWarnings.test.ts`; the
  version-42 fields in `packages/contracts/src/canvas.test.ts`; the filter
  refusals and the version-42 floor in `canvasPolicy.test.ts`; what a share leaves out in
  `canvasSharePolicy.test.ts`; a filtered dashboard and a drill on screen in
  `apps/web/src/canvas/blocks/DashboardBlock.test.tsx` and
  `ChartBlock.test.tsx`; and the visual check's `canvas-dashboard-tools`
  scene.
- HTML import: the tier, what is taken out, and each refusal in
  `packages/domain/src/canvasHtmlImport.test.ts`; the route, its refusals,
  the create scope check, and a script-bearing page served only under the
  running page's sandbox in `apps/server/src/canvasRoutes.test.ts`; the
  outside-content record in `canvasOutsideContentMark.test.ts`; the paired
  device refusal in `apps/server/src/authenticatedProductRoutes.test.ts`; and
  the panel in `apps/web/src/canvas/CanvasCards.test.tsx`.

- Allow network: the destination rule, each refused class, and the image and
  font types in `packages/domain/src/canvasNetworkPolicy.test.ts`; pinning,
  redirects, headers, a `POST`'s body, and bounds in
  `apps/server/src/canvas/canvasNetworkProxy.test.ts`; the journaled switch,
  its tokens, their hour, and renewal by the page's ticket alone in
  `canvasNetworkAccessService.test.ts`; the page policy and the host's
  script in `canvasDesignPage.test.ts`; the renewal a running prototype asks
  for in `apps/web/src/canvas/blocks/DesignBlock.test.tsx`;
  the routes, revocation, and who may not set the switch or get a proxy in
  `apps/server/src/canvasRoutes.test.ts` (`canvas network routes`) and
  `authenticatedProductRoutes.test.ts`; the renderer in
  `apps/web/src/canvas/CanvasNetworkPanel.test.tsx`, `CanvasWorkspaceTab.test.tsx`,
  and `blocks/DesignBlock.test.tsx`; and a real browser's enforcement of the
  page policy in `apps/server/src/canvas/canvasNetworkBrowser.smoke.ts`.
- Suggestions: the version-58 gate in `packages/contracts/src/canvas.test.ts`;
  the changes, their composition, the replay, the decisions, and the setting
  in `packages/domain/src/canvasSuggestionPolicy.test.ts`; holding, building
  on, accepting, rejecting, a stale head, who may decide, and a restart in
  `apps/server/src/canvas/canvasSuggestions.test.ts`; the routes and the
  devices refused in `apps/server/src/canvasRoutes.test.ts`
  (`canvas suggestion routes`); erasure in `threadPurge.test.ts`; the
  comparisons and the review in
  `apps/web/src/canvas/CanvasSuggestionReview.test.tsx`; the notice, the
  review, and the setting in the tab in `CanvasWorkspaceTab.test.tsx`; and the
  review, the notices, a replaced suggestion, and a refused decision in both
  schemes in the visual check's `canvas-suggestion-review`,
  `canvas-suggestion-notices`, `canvas-suggestion-replaced`, and
  `canvas-suggestion-refused` scenes.

## Renderer loading

The shell validates a Canvas before rendering it. Its document and block
renderers load when a Canvas is first shown, with a local opening status while
that code loads; a thread without a shown Canvas does not load the block
renderers or math engine. Comment and version labels stay separate from
document rendering. The Canvas contract's block and definition schemas load
with the Canvas client, not with the window
([Renderer startup and read budgets](workspace.md#renderer-startup-and-read-budgets)).
This changes loading only, not Canvas authority or validation.

## Choosing a visual reply

Use a chart or diagram to explain a result inline. For a comparison with
controls, a calculator or a mockup, preview and render self-contained HTML
with `octant_html` when available. An interactive connector app stays with
its tool result and uses the [connector rules](connectors.md). It has no
implicit authority to call tools or save files. A document, design or other
deliverable the person will revise belongs in a versioned Artifact.

An assessment, audit or review is an `octant_html` scorecard, not a Canvas or a
Markdown table, and the person does not have to ask for it. The tool's guide
line says so, and so does the rule that sends findings with numbers to a
Canvas, since an agent given only that rule made an assessment a Canvas.
The scorecard is one self-contained page: the totals, a bar per area against
its target, the telling screenshots, the plan, then every item with its score,
what holds it back and what to do. A compact list gives each item one line
instead, its score now and after the plan drawn as a dot and a ring. Scores and
verdicts wear the kit's [filled labels](canvas-visuals.md#design-frame-kit).
The tool's `help` carries this order. The reply then gives the conclusion, how
sure the agent is and any decision, without repeating the page.

### Preview and publication

`octant_html` accepts a self-contained page or a confined HTML file. The page
may be 256 KiB. A file may also embed pictures, up to 8 MiB in all. In Work
and Code a local image path needs Full access outside Strict,
both for a preview and when the host publishes the visual. The ordinary
Project boundary, protected-file checks, raster formats and design image
budgets still apply. Otherwise use embedded data URIs. Embedded bytes arrive
with the page, so keeping them reads no file and needs no Full access. A
PNG, JPEG, GIF or WebP in a `src` or `url()` is kept beside the page, the
largest first, within the design's 12 pictures, 3 MiB each and 5 MiB in all.
A picture past that budget, or in a script, stays in the page and counts
toward the design's markup bound. Chat keeps no copies, so its embedded
pictures always count. At publication the host keeps a verified copy of
each picture with the Project, outside the journal, as it does for an image block. The visual names it by digest and
length. Renaming a file, editing it or removing a checkout leaves the reply
intact. The sweep counts design references in every retained version.

A preview returns the whole page as pictures of at most 4,096 px, from the
top down to the 12,000 px a thread shows, and `render` accepts the height it
measured. A taller page is not refused: the agent is told what a thread cuts
off, to put behind tabs, filters or `<details>`.

Previews run offline by default. For a preview that uses a public CDN the
agent can list up to eight exact HTTPS URLs from the page in `publicAssets`.
Outside Strict an attended turn asks once with the whole list. No remembered
decision authorizes a new preview. This protects the rule that nothing
leaves without the person's choice. The host rechecks authority and uses
the [Canvas network proxy](#allow-network) for anonymous GETs, pinned to
public addresses. A private or mixed DNS answer, this host, redirects and
unlisted requests are refused. Only JavaScript, CSS, images and web fonts
up to 5 MiB total reach the preview, served from memory. Chromium retains
its network isolation. Approval grants no access to the published page.
Inline dependencies or use a supported bundled library for publication.

At creation the host renders the imported page with its kept pictures and
records up to 16,384 characters of visible text for
[thread search](host-reads-and-commands.md). This snapshot includes labels
created by scripts. A host without Chromium can still publish a visual.
The host records the publishing turn or Code operation on the creation
event independently of the snapshot. The thread card uses that identity
for placement, including a delayed publication or a jump to older turns.
If a rewind removes that prompt, the visual stays in Artifacts. Search opens
it directly, as it does for an earlier visual with no recorded
turn. A files-only rewind keeps the link. Replaying the journal never
executes a page, and editing a visual retires its snapshot.

On phones the controls for an inline HTML reply sit outside its web view.
The visual starts automatically. **Stop** cancels a pending load or closes
the running visual. A theme change keeps the same WebView and ticket.
The phone posts colors as JSON to its local shell. The shell forwards
native theme messages to its sandboxed frame and accepts only size
reports from that frame.
Changing the theme or scrolling away and back does not
restart a stopped visual. **Run** requests a fresh preview. If a load fails,
show the reason and **Run again**. Ignore late results from a previous run.

### Visual reply acceptance

For each tool-enabled provider in Chat, Work and Code, ask for an interactive
cost comparison and verify the controls, theme, mobile width, and **Stop**.
Search for a label created by a script, open the hit from another thread,
and check the outlined visual after reopening the thread. In Work and Code
verify a screenshot survives moving its source and that a path is refused
below Full access. Verify denial and approval for a public preview asset
and that the published answer makes no outside request.

On desktop, in a paired browser and on a phone, open a connector result,
change a value, switch themes, expand and return, and confirm that the
same value remains.
Exercise a read, a declined write, a permitted write, a message and a save.
An approval must be visible immediately. Check the phone's link confirmation,
navigation away, and a disconnected connector. Keep the saved result viewable.
Disconnect while opening the app and again while requesting its page.
Reconnect and choose **Retry**. Check that Strict still waits for **Run**
and that the original tool call and earlier writes are never repeated.
Drop a response after a write has reached the connector. Reopening and
reconnecting must leave that write intact and require fresh approval for
another write.
The Chromium fixtures are `htmlVisualBrowser.smoke.ts` and
`canvasConnectorAppBrowser.smoke.ts` under `apps/server/src/canvas/`.
The paired Canvas CI job runs both fixtures in Chromium. They exercise
one-time asset approval, visible search text, connector calls, retained input
and a disconnect using local fixtures. Live provider and native device checks
remain separate.

## Unified Artifacts, rich documents, spreadsheets, and interactive design

At schema version 31 (and share schema version 19), user-facing surfaces unify
Canvases, generated images, and generated videos under **Artifacts** (one right
utility dock surface and a 14-kind taxonomy: `document`, `spreadsheet`,
`design`, `prototype`, `deck`, `dashboard`, `diagram`, `chart`, `table`,
`plan`, `code`, `image`, `video`, `mixed`). Wire contracts, journal aggregates,
and `octant_canvas` keep their existing names for continuity.

- **Images and videos as artifacts.** Completed generated images and videos
  appear in the Artifacts library under the same thread/Project read authority,
  support host-local tags (`media-image-tags` and `media-video-tags`), never
  expose raw bytes or prompt text in library listings, and embed into documents
  via `image` and `video` blocks (`POST /api/canvas/video-ticket` issues
  short-lived ranged clip tickets for playback).
- **Local-first editing, checkpoints, restore, and visual diff.** Direct edits
  on the head version maintain a 100-step local undo/redo stack with 600 ms
  coalescing and 2.5 s idle settle, committing one immutable version via
  `POST /api/canvas/document-revise` stamped `manual-edit` (`agent-turn` for
  agent revisions, `restore-point` for restores). `POST /api/canvas/version-restore`
  restores full versions, targeted blocks, or pre-agent checkpoints with
  conflict preview. When later changes would be replaced, the page and the card
  in a thread ask with the same [shared confirm](../../DESIGN.md#octantconfirmdialog):
  the page names the version and lists the changes, and the card, "Go back to
  before this turn?", counts them. Both say the changes stay in the version
  history. Version comparison renders both visual side-by-side panes
  and structural summaries, and opening an older version says which
  one it is over the document, read-only, without disturbing local head drafts. Element-scoped context
  selections (`block`, `frame`, `node`) work across Chat, Work, and Code, and
  comments anchor to `frame` targets with versioned context replay.
- **Rich Markdown documents, outline, and exports.** `rich-text` and `callout`
  blocks render safe Markdown (zero raw HTML, safe http(s) links, clickable
  task checkboxes) in the transcript's prose recipe, so a Canvas made from a
  conversation keeps its lists, tables and heading scale, edited in the document editor
  ([The document editor](#the-document-editor-and-inline-references)), a collapsible heading outline
  for multi-section documents, targeted agent `blockEdits`, selectable-text
  `@media print` PDF styling, and zero-dependency redacted OOXML `.docx` export.
  A `callout` block wears the frame kit's callout: an even hairline on all
  four sides and a dot in its tone's ink before its title, or its first line
  when it has none. Why: its 2px tone edge was a second callout look beside the
  kit's on one Canvas, and the tone is a mark and never the edge.
- **Multi-sheet formula spreadsheets and bounded IO.** `spreadsheet` blocks
  evaluate formulas deterministically in `packages/domain` without `eval` or
  `Function` (the functions in [Working a sheet](#working-a-sheet), cross-sheet references, 3-color cycle
  detection `#CYCLE!`, explicit `#REF!`/`#DIV/0!`/`#VALUE!`/`#NAME?`/`#N/A`/`#NUM!`
  errors, 50,000-step and 64-depth caps), drive live charts via `sourceSheet`,
  apply semantic conditional formatting tones with accessible badges, support
  targeted agent `spreadsheetEdits` and the `spreadsheet-model` recipe, and
  provide zero-dependency CSV/TSV/XLSX export and bounded import
  (`POST /api/canvas/spreadsheet-import`, 5 MiB upload cap, 16 MiB inflated
  cap, 50:1 zip-bomb cap, 64-entry cap, XXE refusal, unsupported-function
  degradation warnings, and atomic `canvas.outside-content-carried@1` marking).
- **Direct mockup editing, precision tools, and preview stress bar.**
  Structured `mockup` blocks support node selection, inline copy editing,
  structured layout/style/breakpoint (`compact`/`medium`/`expanded`) and
  one-level instance slot/state overrides, precision align/distribute/gap-ruler/
  bulk-token-swap edits, and three-way field-level `mockupEdits` merges that
  preserve disjoint manual edits and fail closed on overlapping field
  conflicts. Static `design` frames expose `data-octant-id` anchors without
  granting `allow-scripts` (running prototypes keep `allow-scripts` alone).
  A non-destructive Width control in the Canvas toolbar tests viewport width,
  and holds the rarer text scale (100%–150%), long labels, and empty data
  tests, without mutating stored definitions.
- **Stateful UX prototypes, persistent named directions, and decision context.**
  `FlowPlayer` executes declarative overlay stacks (with Esc/backdrop dismiss),
  closed-pattern form validation, async loading/failure/retry transitions, and
  deterministic replayable `scenarios`. Named `CanvasDirection` records track
  branched alternatives inside one linear artifact journal (preserving mockup
  `nodeId`s across branches), support selective `copy`/`style`/`layout`/`all`
  adoption, cross-thread continuation inside the artifact's Project, and
  `reviewContext` persistence on `canvas-choice-answers`.

## Design Studio, local/bundled/Google `.woff2` typography, and live co-editing

At schema version 32 (and share schema version 20), static `design` blocks gain
direct Figma-like artboard editing, offline editorial and host-cached `.woff2`
typography, atomic HTML layer patching, computed preview geometry, and live
agent co-editing cues without widening frame isolation.

- **Bundled, Project, and host-cached Google `.woff2` typography.** Design
  frames never make network calls for fonts. Three sources feed static
  same-origin design frames via in-realm `FontFace` bytes:
  1. Bundled offline variable editorial faces (`Fraunces`, `Plus Jakarta Sans`,
     alongside `Geist Variable` and `Geist Mono Variable`), lazy-loaded only
     when a design frame opens so initial renderer startup weight does not grow.
  2. Project-confined `.woff2` files declared in `design.fonts`
     (`source.kind === "project-file"`), resolved under Work/Code confinement
     only (refused in Chat), verified by `wOF2` magic bytes, capped at 512 KiB
     per font and 2 MiB across up to 8 fonts per design, and stripped from
     public shares so Project paths never leave the computer.
  3. Host-downloaded Google Fonts (`source.kind === "google-font"`), listed via
     `GET /api/canvas/fonts/catalog` and fetched on the host only via explicit
     host-person `POST /api/canvas/fonts/download` (host-person gated, strict
     HTTPS allowlist `fonts.googleapis.com` and `fonts.gstatic.com`, redirects
     refused, streamed response-size cap, `wOF2` verified, cached under
     `<dataDir>/canvas-fonts/`). `resolveDesignFonts` reads cached Google Fonts
     locally only and never makes outbound network calls or writes cache files
     during reads, previews, exports, or Plan access.
- **Direct Figma-like Design Studio for static `design` frames.** Design Studio
  is a specialized editing surface over Artifacts rather than a separate library
  or store. When every block of an Artifact is a visual `design` block
  (`size !== "document"`), static or running, the Artifacts pane opens
  directly into the lazy-loaded inline Design Studio pan/zoom artboard
  (the whole frame fitted into the pane on first open and again when the pane
  is resized while the person has not panned or zoomed, so it never runs past
  the pane at any width; a frame much taller than the pane is fitted to the
  width and starts at its top; a frame among others leaves
  less room at its sides than the gap between frames, so no strip of the next one shows; zoom reaches
  down to 10%, and each frame's
  caption (its name and size, in the ordinary face) stays at the app's
  caption size at every zoom, where scaled with the canvas it fell to about
  6px, and ends where its frame does, leaving out the size and then cutting the
  name, so two captions never run together; with Layers and Inspector starting collapsed as floating
  drawers in narrow side docks, and in any window 760px wide or under, and
  expandable to a modal 24px inside the window on every side); mixed
  Artifacts and `size: "document"` articles keep their document view and offer
  **Edit in Studio**, at the end of the title's own line where the article is the
  Artifact's first block and shares its name. The built-in `"design-studio"` recipe creates a clean
  visual starter frame (`Fraunces` + `Plus Jakarta Sans`, `1200 × 900`,
  addressable `data-octant-id` layers), reachable from **Design** in the
  Artifacts page's **New** menu, **Design Studio** in the Command Palette and
  **New design** in any thread's Artifacts dock. The palette entry returns this
  window to the Design Studio thread and design it last made while that thread is still
  listed and neither settled nor snoozed. A window that remembers none (another
  window, a cleared profile) returns to the newest open thread named "Design
  Studio", opened first and its design read after, with a blank artboard drawn
  beside it when it holds none; only with no such thread does it ask the host
  for a new thread beside a blank artboard. Read before the switch to Work, from
  Code mode, the design was not found and every visit made another "Design
  Studio" thread. A second design is made with **Design** or **New design**. At 960px and
  under, where the side panel is a sheet over the thread, the sheet holding the
  studio takes the stage's whole width: the person switches between the
  conversation and the canvas with the sheet's Close and the side panel button,
  where the sheet over half the conversation cut its words mid-way.
  The Studio's own bar names no frame: each frame's caption on the board names
  it, and a second name in the bar said "Frame 1" twice. With several frames
  the bar offers a frame picker that counts them ("2 frames"), and with several
  pages a page picker ("Page 1 of 2"), each a word with a chevron; the expanded
  Studio, which has no Canvas bar above it, names the design first however many
  frames it holds. In a side panel too
  narrow for the artifact's name, version and tools on one row (30rem and
  under), Comments and Share move into the row's **…** menu, Comments with its
  open count, and **Directions** keeps its word; a long name gives way first,
  whole in its tooltip, so the board starts under one bar. Three bare glyphs
  there had to be hovered one by one to be told apart. At every
  width, where the page shows its own title right under the bar, the bar drops the name and
  keeps the version and the tools on one row (the name over the same title said it
  twice, 2026-12-18 and 2026-12-29). Studio
  provides an infinite pan/zoom artboard, collapsible Frames & Layers tree,
  click/drill selection, direct drag-to-move, 8 resize handles, Alt/Option
  distance guides, inline text editing, and a floating tool bar (Select `V`,
  Hand `H`, Add Frame preset `F`, Box `R`, Text `T`, Comment `C`). The Box tool
  draws a box where the person drags, placed over the frame's layout, and a click
  adds one of the usual size inside the layer clicked. A layer is
  listed by what it is and what it says ("Heading, Octant 2.0"), never by its
  tag; the tag and its id stand in monospace beside the picked layer's name in
  **Inspect**. There a color from the app reads as its name ("Surface") until its
  field is edited, and a choice nobody made reads **Not set** or, for what the
  text takes from around it, **Inherit**. Only a layer with words of its own shows them: a container says
  its kind and the name the design gives it ("Section, Hero"), because one that
  repeated the text inside it made every row of a branch read the same
  (2026-12-28). A container folds. The two outermost levels start unfolded and
  what they hold starts folded; a layer picked on the board unfolds the way
  down to it and its row scrolls into view, and while a group is folded its row
  is marked for the layer inside it that is picked or pointed at.
  The Studio's bar is the Canvas bar's recipe. Its start holds the layers
  toggle, the name where nothing above says it, the page and frame pickers and
  the **Design** and **Run** switch; its middle, **Undo**, **Redo** and the one
  zoom control every board has (out, the zoom it reads, in, **Fit**); its end,
  the words **Agent**, **Hand off** and, but for slides, which have one size,
  **Widths**, **Play** for a design with
  links, the design panel's toggle, and **Expand** or **Done**. In a bar under
  640px the zoom keeps its reading and **Fit**; its two buttons stay on a touch
  screen, which has no wheel and no keys to zoom with.
  The **design panel** at the end is one panel of three tabs in words:
  **Inspect** (Layout, Typography with bundled/Project/Google
  Fonts picker that injects newly downloaded `.woff2` faces live into the
  artboard, Fill & Brand swatches, Border & Radius, Shadow, Frame presets and
  custom `W × H` via `frame.customSize`, and Quick Export), **Assets** and
  **Prototype**. Three icons that each opened a panel of its own had to be
  hovered to be told apart. A frame's size is a grid of its presets, each its
  outline over its name, the one in use pressed.
  The bar and both panels stand on the page's own ground in both themes, and
  the board behind the frames is the one ground that differs, the inset
  surface, a step darker in the same hue; a frame keeps a strong hairline and
  the float shadow, so a dark frame reads on it. Studio frames run
  with `sandbox="allow-same-origin"` only — never combining `allow-scripts` and
  `allow-same-origin`. A running prototype (`runsScript: true`) opens in Studio
  too, from **Edit in Studio** on its card or as a Studio document, with a
  **Design** and **Run** switch: Design draws and edits its markup in that same
  sandbox, where its script is kept but never runs (no `allow-scripts`, and the
  frame policy names no script source), and Run hands the centre to the running
  tier's own frame, ticket, and containment, unchanged. Every edit flows through
  `applyDesignFrameLayerOps` into `useCanvasEditSession` undo/redo and
  `manual-edit` checkpoints; historical versions remain pannable and
  inspectable in read-only mode.
- **Pages, responsive widths, and building blocks.** A Canvas whose blocks are
  all such designs is one Studio with each design a page: the bar lists them,
  opens one at a time, and **New page** adds a static design after the open one
  in its size, look, styles, and fonts, never its script. **Widths**
  draws the open frame again at 390 and 820 px beside it and brings all three into view, as
  **Fit** then does, closing a panel that floats over the board; a style changed while
  a width is picked is written as that width's rule in a style element marked
  `data-octant-responsive` at the top of the frame (`set-style` with
  `media: { maxWidth }`, 240 to 2560), widest first so the narrowest matching
  rule wins, beside the layer's own inline style, and a value holding `{`, `}`,
  `;`, `<`, `>`, `@`, a backslash, or `!important` is refused. **Assets** inserts
  the frame kit's page sections (hero, feature grid, testimonial, pricing,
  questions, footer), each a [miniature](#miniatures) over its name, and the app's own icons as inline SVG after the selected
  layer, and asks the thread for a generated image in a layer. Frame presets
  add print (A4, Letter) and social (square post, link card, story) sizes.
  **Prototype** links the selected layer to another frame with the `link`
  layer edit: an `<a>` takes the fragment `href`, any other layer is wrapped in
  a `data-octant-link` link that draws nothing of its own, a link inside
  another link or a button is refused, and removing the link unwraps it. Once
  linked, **Moves in with** sets the motion Play enters the frame with (Cut,
  Fade, or Push), written as the link's `data-octant-transition` (see
  [Flow blocks](#flow-blocks)). While Prototype is open the selected layer
  carries a link handle beyond its right edge: dragged to a frame and released,
  it writes the same `link` edit; pressed or chosen with the keyboard, it rings
  every other frame and gives each a **Link here** button, and Esc or a press
  elsewhere ends the choice. A dashed line runs from the handle to the pointer,
  the frame under it takes the accent, and each frame a link with motion
  reaches names the motions on its caption ("Push in", or "Push or fade in"
  when two of its links move differently). A running design links
  frames in its own script, so it carries no handle. Studio links a layer to a
  frame of its own design only; a flow's edges between screens are set by the
  agent and drawn on the flow's board, because a design a flow places is drawn
  by that flow and never opens in Studio. **Hand
  off**, a word with a chevron because it holds more than one way out, prints the chosen frames (or the open one) as one PDF, one frame to a
  sheet at its own size, with no script; copies the picked or open frame with
  **Copy as PNG**; opens the Canvas's Export on the chosen frames (or the open
  one) alone, as PNGs or one PDF approved like any export, for a design that
  runs no script and is not document-size, on the Canvas's current version;
  starts a Code thread draft
  in the Canvas's Project with **Build in Code**; shows **Open on phone**, a
  QR code of the owning thread's `octant://hosts/…/threads/…` address for the
  phone app; and offers **Continue on phone…**, which saves Studio's edits
  and offers the design to a phone already paired with this computer, as
  Continue on phone offers a thread
  ([remote client authority](remote-client-authority.md)).
  The offer names only the thread, the Canvas, and the design block. At offer
  and at Open the host checks what the phone's own Canvas read checks: the
  Canvas came from that thread and still holds that design, the thread is
  still filed in the Canvas's Project, and that Project is active and of the
  Canvas's mode, so an archived Project or one of another mode refuses both.
  The phone opens the Canvas at that design, under the Canvas's title,
  through its own Canvas read, running a running design through its own
  single-use ticket. A phone
  never sends a design back, and Studio offers it only for a Canvas on this
  computer.
- **Design components.** From Canvas schema version 43 a design may define up to 24 `components`, each an id, a name, one
  element of static markup, and the style properties an instance may set
  (`exposes`, up to 8). Elements marked `data-octant-slot` hold the text an
  instance may change. An instance is markup in a frame whose root names its
  component in `data-octant-component`, and it is stored as drawn, so every
  renderer, export, and share draws it with no knowledge of components. Every
  write draws each instance again from its component
  (`redrawDesignComponentInstances` in `validateCanvasDefinition`): it keeps
  the instance's slot text and exposed styles, takes everything else from the
  component, and numbers the layers inside it `<instance id>.<n>` in the
  component's order. A component with more than one root, script or another
  component in it, a slot root, or a slot named twice is refused, and so is an
  instance of a component the design does not define or one inside another
  (`design-markup-refused`). In Studio, **Assets** lists the design's
  components and places one after the selected layer, makes the selected layer
  a component (each element in it that holds only text becomes a slot, it
  exposes the colours, size, and place Studio sets, and the layer becomes the
  first instance), and detaches the selected instance into ordinary markup. An
  edit inside an instance that is not its own, such as a padding or a layer
  added, becomes its component's, so every instance takes it and Studio says
  so; without that, the next write would draw it away. When the Canvas's
  Project has a design system whose front matter lists components, Assets
  lists them as well; the catalog holds no markup, so choosing one asks the
  owning thread's agent to define it in the design and place one instance
  after the selected layer ([Design systems](design-systems.md)). The `describe` guide
  teaches agents to define components, place instances, and change a
  component to change every instance.
- **Working with the agent from Studio.** Where the Canvas can reach its owning
  thread, Studio's **Agent** menu offers **Ask** (shift-click layers or frames,
  draw a region with the lasso `L`, or mark the frame `M` with an arrow, a
  circle, a scribble, or a note, then prompt; the box is a small composer: what
  is picked as chips in its first line, the words, then the pointing tools, the
  text actions, and Send at the end; since 2026-12-29 a chip names a layer as
  its row under Layers does, its kind and then its own words, as in "Heading ·
  Plan the trip together" or "Region · Grid", never by the id the agent is
  sent; chips that would read the same add their frame's title when they are on
  different frames, and otherwise a count in the order they were picked, as in
  "Button · Choose plan (2)", and one whose layer is gone reads "Deleted
  layer"), **Critique**, **Explore
  directions**, and, in Work and Code, **Start from a picture**. Each saves the
  person's Studio edits first and is then the person's ordinary message in the
  owning thread's queue, like **Send to agent**, run under that thread's own
  authority, naming the version the save made; the design and every picked
  frame or layer ride along as Canvas selections, at most 16. Marks are never
  saved into the design: they travel as their shapes in frame pixels and the
  layers they cover, and, where the window can stage a picture on the owning
  thread, as a picture of each marked frame (at most four) with the marks
  drawn over it in the window's accent colour: the host draws the frame from
  the version the save made with the HTML file's `frame-png` form, the window
  draws the marks on it, and the picture is staged on the owning thread the
  way that thread's composer stages one and named by the message's
  `attachmentIds`, so the host checks it against the thread exactly as a
  composer's picture. A frame the host cannot draw, a window that cannot
  stage a picture, or a thread whose model cannot read one while Sees images
  cannot describe it leaves its marks as text alone. The window reads the
  thread's model and asks the picker of the thread's own mode, wherever the
  Canvas is open; a model the picker does not describe counts as one that
  cannot read a picture, as the host counts it. A message the host refuses
  drops the pictures it staged. One the host never answered is held under
  its ask's id, which Studio names when the person presses Send and keeps for
  every retry of the same words, picks and marks. The retry resends that
  message as it was, with its pictures, the version it named and its queue
  version, even after the head moved, so a host that took the first answers
  the retry as a duplicate. Closing the ask or changing it lets the held
  message go and drops any picture the host never took; a window holds at
  most four. The picture is a copy of what the person saw for that one
  message, never part of the design. Critique asks for
  findings against a fixed rubric (hierarchy, spacing, alignment, contrast,
  consistency with the look,
  accessibility), at most 12, left as the agent's comments anchored to a block,
  a frame, or a layer through the Canvas tool's `comment` operation. Explore
  takes two to five named briefs, each on the thread's own model or a
  tool-capable model from the mode's providers, saves a named direction per
  brief, and asks the thread to run one agent per direction with `delegate`
  in one compare group; the person compares and adopts as directions already
  allow. Start from a picture names a Project file or a Browser capture of the
  thread for the agent to declare as an asset and recreate as layers.
- **Atomic HTML layer patching and computed preview measurements.** Agents can
  revise static `design` frames incrementally through `designEdits.frameEdits`
  (`insert-html`, `set-text`, `set-style` with an optional width, `set-attribute`,
  `duplicate`, `delete`, `reorder`, `link`) addressed by `data-octant-id` (re-validating every CSS
  declaration and final markup against the markup containment policy, capped at
  48 ops per edit and 3,000 elements per frame) without clobbering untouched
  manual edits. Headless Chromium `preview` also returns bounded computed
  element bounding boxes and typography/color styles (`designMeasurements`, up
  to 64 elements per design) so agents verify visual craft across iterations.
- **Live agent presence and one-click turn-card restore.** Open Artifacts
  display a pulsing **Agent editing** pill and highlight active design frames
  while an agent turn is revising them. Thread Artifact cards expose a direct
  **Restore before this turn** action backed by the server's conflict-previewed
  `POST /api/canvas/version-restore` flow, requiring explicit confirmation when
  manual or newer edits would be overwritten.

## Canvas tool discovery

Canvas follows the same rule through its read-only `describe` operation: the
always-visible `octant_canvas` description says only what an agent needs before
its first call, and `describe` answers per-block guidance, recipes, and schemas.
The tool, recipes, presentation, preview, block catalogue, boards, comments, and
the `design` block are specified in [Canvas](#canvas). Their boundaries:
`describe` reads no Project data and creates no artifact, and a recipe is a
starting shape, not authority; every new block kind or field is gated by a Canvas
schema version, so an older runtime refuses a document rather than misreading
it (the presentation-only table column `display` and chart, table, and metric
`format` fields are the one ungated exception, which the strict schema still
refuses on a runtime that predates them); a version is immutable, and a person's change (a plan task's status, a
diagram layout) is journaled as a new head version with the `local-user` actor
the host stamps itself; the host stamps comment authors, so a renderer never
authors as an agent; only a host window moves board nodes; `preview` renders
with the network off and no server address or credential; a static `design`
frame never receives `allow-scripts` and no frame has both `allow-scripts` and
`allow-same-origin`; a share carries a design only with the sharer's
acknowledgement that markup is shared as written, refuses an action block,
and carries every image the document displays, each shown on the approval
card it was approved from and nothing the document does not display
([Canvas: Shares](#shares));
nothing drawn inline in the thread can journal a version; and Plan keeps
`create` and `revise` (the thread's own document) while the tool offers no
publish or share and the mirror and replica sync write nothing for a Plan
thread.

Descriptions explain the existing presentation flows and distinguish creation,
queued jobs, and work proposals from opened previews or completed work.
Work also includes a short, budgeted artifact instruction in its required
context, so runtimes that use their own file tools know how written documents
appear in Files and Document, and every turn that offers `octant_canvas` (Work,
Code, and every Chat thread) includes a short, budgeted Canvas
delivery instruction, so a runtime delivers kept or shared work as a Canvas
rather than as its own file or a long reply; its text is owned by
[Canvas](#agent-tool-and-recipes). Neither instruction offers
tools or authority, and the Canvas one is absent wherever the tool is not
offered.

## Canvas documents, designs, and prototypes

Canvas produces three kinds of finished work: documents a person reads (a
spec, an article, a brief with tabs, metrics, diagrams, and badge tables),
designs they review (app screens, a site, a deck, a design system), and
prototypes they try (a flow that reacts to input and keeps state). It does so
in three tiers that an author mixes in one Canvas, using the lowest tier that
delivers the result. The static frames' `document` size and workspace theme
(Canvas schema version 16), their images named by asset id (version 17), and
running frames (version 18) have shipped, as described with the
[`design` block](#design-block). The rest is accepted
direction: each rule below replaces the matching shipped rule in
[Canvas](#canvas) when its slice ships, and until then the shipped
rule holds. Each tier is a Canvas schema bump, so an older runtime refuses the
document as a future version. Frames follow the
[Canvas HTML frames threat model](../security/canvas-html-frames-threat-model.md).

- **A Canvas belongs to its thread's Project, or to the thread.** A Work or
  Code Canvas belongs to the thread's Project and the root or worktree the
  host resolves for it; a Chat Canvas to the thread's Chat Project, or, when
  the thread is in none, to the thread alone, with no Project in its
  provenance (Canvas schema version 20). A thread-owned Canvas holds what a
  Chat Project Canvas holds and no more (no file, shell, Git, or network
  authority; images only from its own thread), is reached by its own thread's
  agent and by a window in Chat, follows its thread into a Chat Project
  without joining that Project's inventory or memory, is erased with the
  thread's purge, exports to the host folder, can be shared through the
  export destinations (maintainer request, 2026-11-12), and is never mirrored
  or published to a replica. [Canvas](#agent-tool-and-recipes)
  owns the rule. This has shipped.
- **Typed blocks carry data.** Metrics, tables, charts, plans, and the diagram
  family stay the catalog, because comments anchor to them, revision edits
  them, and shares keep their structure. Shipped at schema version 19 (see
  [Canvas](#canvas)): `tabs` and `columns`, which name existing child
  blocks, a dashboard among them; closed diagram node roles (process, decision,
  terminator), edge styles, and group tones drawn by the one deterministic
  layout; a Gantt view of `plan`; and import of a bounded Mermaid subset into
  typed diagram blocks. The translator is widened to the constructs models
  use most, with no new dependency and no Mermaid renderer; a diagram still
  outside the translated subset stays a code block showing its raw source
  (maintainer decision, 2026-11-12, which replaces the earlier bundled-renderer
  direction).
- **Static frames carry the look.** A `design` keeps a frame that runs
  nothing and has a `document` size whose height the host measures, which
  needs `allow-same-origin` and therefore never `allow-scripts`, and an opt-in
  workspace theme (semantic tokens, light or dark, the bundled fonts, and a
  first-party stylesheet for articles, cards, CSS-only tabs, badges, metric
  tiles, tables, callouts, and code), unthemed by default at device sizes,
  and images named by asset id, which the server resolves under the thread's
  mode and Project authority and the host inlines before drawing; all three
  have shipped. The frame itself loads nothing.
- **Running frames carry behavior.** A `design` may declare that it runs
  script. Its page comes from a host route fetched with a single-use ticket
  scoped to one Canvas version, never the session credential, with a
  `sandbox allow-scripts` response directive and a policy that allows inline
  script and style and no connection; the parent sandboxes the frame without
  `allow-same-origin`, `allow-top-navigation`, `allow-popups`, or
  `allow-forms`. A host-written bridge reports size, script errors, and a
  heartbeat, grants no tool, journal, or file capability, and a frame that
  stops answering or loads a second page is removed. Desktop does not draw a
  running design in a frame: a page policy does not cover WebRTC or name
  lookups, so the prototype runs in the prototype host, a process of its own
  that `apps/desktop` starts from its own executable with the agent's preview
  browser's no-route switches: every connection, loopback included, goes to a
  proxy that is never a proxy, and a resolver rule answers every name with
  not-found. The host draws the page offscreen; the window paints its pixels
  and forwards the person's pointer and keys. The main process opens a page
  there only for a ticketed design page it was named and fetches that page
  itself; the host refuses new windows, navigation, permissions, and downloads,
  and the reserved shortcut that returns focus to host chrome is never
  forwarded to the page. If the host cannot read back that its network and
  resolver are closed, the prototype does not run. A remote browser cannot
  cancel a frame's own navigation or contain its peer connections, so there a
  running frame is not network-contained; that exposure is accepted, bounded
  by what the frame holds, and the Run control there says so. This tier has
  shipped. A design or prototype also has a per-Canvas "Allow network" switch
  that only the person sets, off by default and journaled (maintainer
  decision, 2026-11-12; a browser the host's own person paired is offered the
  switch as a local window is, and an unproved or restricted device is
  not). While it is on, a running page of that Canvas may ask
  the host to fetch for it through token-bound proxy paths its page policy
  names: a script's `GET`, a script's `POST` of a JSON body of at most
  256 KiB, an image, and a font, and no WebSocket, media, or other method
  (maintainer decision, 2026-11-13). The host fetches only `http` and `https`
  addresses that resolve to public addresses, never loopback, a private,
  link-local, or overlay range, or one of its own listeners, pins the resolved
  address for the connection, judges every redirect again, sets every outgoing
  header itself so that no cookie, credential, Octant header, or header the
  page chose leaves, passes on an image or a font only when the response
  declares that type, and bounds size, time, and rate per Canvas. The page's
  token lives one hour and is renewed while the page is open, by the window
  that ran it and by the page's ticket, never by the token (maintainer
  decision, 2026-11-13). Turning the switch off revokes the token at once, and
  no share, export, or public link carries it. In
  the desktop app the prototype host keeps no route and no resolver: the
  page asks an address of the host's private scheme, and the main process
  relays that one question to the proxy path under a token the host minted
  for the desktop bridge secret and the page never holds
  ([Canvas: Allow network](#allow-network)).
- **A person can bring a page.** **Import HTML…** turns one HTML page a
  person chooses or pastes (for example, a page an AI assistant made) into a
  new Canvas holding one `document`-size `design`. It is a create in every
  respect authority sees: the same window context, Project, and create-policy
  checks run on the host before the page is read, the server writes the
  Canvas, and a paired device imports and creates as a local window does
  (maintainer decision, 2026-11-12). Built for both plain create and HTML
  import: a device the host's own person paired has no window context, so both
  routes check the mode and Project the request's workspace scope names (an
  active Project of that mode, or a Chat thread's own Canvas in no Project) and
  journal the create with the device as actor while the version keeps the
  person as author; the paired browser offers both Create Canvas and
  **Import HTML…** in a Chat thread's Canvas tools. The host
  bounds the page (256 KiB, and one frame and stylesheet after the import)
  and answers `too-large`, `not-html`, `unparseable`, `empty`, or
  `unsupported` before anything is journaled. The tier is the design policy's
  own reading: a page that keeps inline script or an event handler is a
  running design under the running tier's page, sandbox, policy, bridge, and
  prototype host; every other page is static. Everything the page would load
  or leave for is taken out and listed to the person; nothing is fetched. The
  Canvas carries outside content from its first version, so every agent that
  reads it is marked, the importing thread included. This has shipped (see
  [Canvas](#html-import)).
- **The thread can hold the whole Canvas.** A person may expand any Canvas in
  its thread; the agent may ask for `inline` on a visualization (a chart,
  dashboard, table, math, or diagram) or a reading document, or on a
  `document`-size design with or without script, without the 12-block cap; a
  plan, mockup, or device-size design asked for inline stays a sidebar Canvas
  shown in the thread as a preview card. A running frame in the thread is the
  sidebar's sandboxed frame and starts only on **Run**. Editing,
  comments, and sharing stay in the sidebar, and nothing drawn in the thread
  writes a version.
- **Agents are taught and checked.** `describe` presents the tiers with a
  finished example of each, in-tree recipes cover an article, a design brief,
  a design system, and a clickable prototype, and `preview` draws frames and
  returns overflow, contrast, missing-asset, and script-error warnings. This
  has shipped (see [Canvas](#canvas)).
- **Shares and exports carry what they can draw safely.** Typed blocks travel
  as today. A frame travels in an authenticated snapshot only when the viewer
  draws it under the same frame policy and the sharer acknowledges that markup
  is shared as written, because the secret filter reads values, not markup;
  this has shipped at share version 10 (see [Canvas](#shares)).
  HTML export writes frames as sandboxed `srcdoc` pages with the policy
  inside, the approval card names the markup it writes, and a themed design
  is drawn in the theme the person's window hands over; this has shipped.
  Markdown export writes the title. A public link is an export too: off until
  the person turns on Settings › Computers & devices › Public links, published only from
  the approval card in a local window or on a paired device (maintainer
  decision, 2026-11-12; a browser the host's own person paired shows the card
  too) and never by an agent, it carries the
  share filter's blocks without host, Project, thread, or source identity to
  the public Canvas share service, which can read it, draws design frames only
  from a separate user-content origin, and deletes it on revoke or expiry (see
  [Canvas public links](canvas-public-links.md)).

_Rationale:_ a `srcdoc` frame inherits the app policy (`script-src 'self'`),
so a running frame needs a page the host serves, and a frame sandboxed without
`allow-same-origin` has an opaque origin wherever it is served, so no separate
origin or desktop protocol is needed for that isolation. Growing only the
typed catalog was rejected because every new look becomes a schema change and
no closed set reaches a finished design or article. A separate origin, or an
Electron view per artifact, was rejected because it cannot be laid out in the
thread and does not exist for a remote browser; revisit if a frame ever needs
script with `allow-same-origin`. Rendering Mermaid for the translated subset was rejected as a second
layout, and an external design service because it sends Project content to a
third party and makes a core capability depend on one vendor.

## Artifact mirror

- **Artifact mirror.** The first mirror command journals the effective
  fallback (the default folder's Artifacts subfolder), so one override never
  quietly turns mirroring off. After each committed artifact version the host
  rewrites that artifact's mirrored files in place (removing old names on
  rename) and journals every outcome as a receipt, including skipped and
  refused, with the refusal reason; a write failure never unwinds the
  version. Creating a missing mirror folder counts as a write. Check Plan
  access and folder approval before creating it and again before writing
  the bundle. The mirror settings read (`GET /api/artifacts/mirror`) returns the
  settings with each Project's latest outcome for the destination it uses
  now, rebuilt from the receipts at startup. A Plan access refusal, which says
  nothing about the destination, and a receipt for a destination the Project
  no longer uses are not reported, so choosing a folder again clears a
  refusal at once. Mirror Settings shows each refused or failed Project with
  the host's reason and asks for the folder again; it never resubmits the
  stored path, which a link could now lead elsewhere. Plan, an unbound or
  unavailable destination (including a folder that no longer resolves to the
  real path it was stored by; see
  [host reads of a bound root](code-worktrees.md#host-reads-of-a-bound-root)), and an unauthorized
  one are refused. A repository
  destination writes the working tree only; optional auto-commit (off by
  default, refused without a repository destination) commits only the files
  it just wrote, refuses when other work is staged, and never pushes.
  Settings changes need the current `expectedVersion`. An external edit comes
  back only through an explicit re-import that appends a version, directly
  even where the agent [suggests its changes](#suggestions-from-the-agent). The
  `/api/artifacts/mirror` route answers a local window or a paired device
  (maintainer decision, 2026-11-12): the server admits a device the host's own
  person paired and refuses an unproved or restricted one; the paired
  clients do not offer it yet. [Artifact format](artifact-format.md) states
  the bytes of the bundle the mirror writes.

## Canvas export destinations

**Canvas export.** Octant offers its built-in destinations, including
Folder, GitHub Gist and [public share links](canvas-public-links.md).
Each declares the formats it accepts. The host omits disabled destinations
and ignores external package declarations. The server
renders the Canvas to Markdown or HTML, shows an approval card with that
payload and the destination, and calls the target only after approval. PNG,
PDF, and PowerPoint slide pictures are drawn in the host's own browser, the
one the Canvas preview uses ([Canvas visuals](canvas-visuals.md)): a card for
them names each file
and its size instead of showing a body, and a destination receives named files
only if it declared the format. Listing checks for a browser executable without
launching it. Without one, no picture format is offered, and a direct request
is refused as `unavailable` before anything is held. PowerPoint slide pictures
require a deck with resolvable slides. Selected frames allow
only PNG and PDF. The window shows only the ready destination’s offered formats
for that version, with no substitute list when none apply. The host checks the
approved format again before delivery. The call returns a receipt (a link, a
path, or a remote id) or a typed refusal.

A ready folder of the person's own stands chosen when the dialog opens; a place
on the web never does, so the format, and what to review, come first when the
person picks one. The folder and **Choose folder…** stand under **Destination**,
the choice they belong to. A place that cannot be used yet takes one line, its
name and why, and the folder's line carries **Choose folder…**. **Export…** on a
card in the Artifacts library works for an artifact whose Project is not the one
in front: the host answers exports only for an open Project, so the window opens
the artifact and its export there. A failure to read the destinations says so
under the dialog's title, with **Close** and **Try again**.

The host checks that the destination is still available before dispatch.
An export whose result is uncertain must be checked at the destination
before retrying. The host never retries automatically.

Each approved export journals its intent (`canvas.export-intent@1`) before the
destination is called, and its outcome (`canvas.export@1`) after; both are
rebuilt by replay. When the intent cannot be journaled, nothing is sent and the
answer is an `unavailable` refusal. When the destination was called but the
journal could not take the outcome, the answer is `unrecorded` and carries the
destination's outcome. Only a receipt confirms delivery. A refusal, including
a partial save, keeps its explanation alongside the recording warning. At startup,
before any export is decided, the host settles every intent with no outcome as
`unconfirmed`: a restart cut it off mid-delivery, the host cannot read an
arbitrary destination back to learn whether it published, so it records
neither success nor failure and never delivers it again. The Canvas's export
offers list those exports, newest first and at most eight, and the export panel
says each was not confirmed and asks the person to check the destination before
exporting again. A later receipt for the same destination retires the notice.
A refusal leaves it in place. **Dismiss** (`POST /api/canvas/export-notice-dismiss`)
journals `canvas.export-notice-dismissed@1` for the host’s own person, including
a device they paired. An unproved or restricted device cannot dismiss it.
Dismissing a notice never turns uncertainty into a receipt. Exports journaled before intents
existed replay as they were. In-app Canvas sharing records no separate intent:
creating a share is a single journal append with nothing sent off the host
and is idempotent on its snapshot id, so there is no window in which it can be
half done. A target that passed activation is still reported honestly as
`not-connected`, `ready`, or `refused`. A local target may describe the exact
file it would write. The card names that path. The built-in folder destination
always creates a new copy and never asks for replacement.
The rendered Markdown, HTML, and the artifact preview SVG read numbers through
the shared Canvas formatter and draw marks to the shared chart specifications
and the shared squarified treemap layout, so an exported reading matches the
screen rather than growing a second reading.

**Canvas HTML file.** Save as HTML file and Copy HTML on the Canvas surface are
not a destination: `POST /api/canvas/html-file` renders the HTML export's
document for the version the window names, under the same window
authorization as reading the Canvas (a paired device's read grant included),
and returns it to that window, which downloads it or puts it on its clipboard.
No plugin is called, no approval card is held, and nothing is journaled, because
nothing leaves to anyone but the reader. The file carries its own
`default-src 'none'` policy and loads nothing; each design's declared images
that resolve under the version's provenance are written in as `data:` images
within a per-file image budget, and the file has its own size cap so the answer
fits the remote gateway. The owning rule is in
[Canvas: HTML file](#design-block). Its `frame-png` form names one frame of
one design (`frame: { blockId, frameId }`) and answers that frame as a PNG
(`ready-binary`, `image/png`) the host's browser draws as Design Studio's
Design draws it: one page per frame under the static frame policy, running
nothing, so a running design's markup is drawn with its script kept but not
run. It is the same read, for the same window, with the same nothing
journaled; a picture past the 4 MiB image budget is refused as `too-large`,
and a host with no browser to draw with refuses it as `unavailable`. Each
picture starts the host's browser, so the form is answered only to a window
on this computer, and a paired device that may read the Canvas is refused it
as `unauthorized` before anything is read or drawn (its client carries no
call for the form, so it never offers what the host refuses). A
document-size design has no frame of a fixed size, and its frame picture is
refused as `unavailable` before anything is drawn. A frame picture takes its
turn with every other picture the host draws, slides, exports, and shares'
stills included ([Deck blocks](#deck-blocks)): one at a time, four more
waiting, one past those answered `unavailable`, "This computer is drawing
other pictures. Try again in a moment.", and one still drawing after two
minutes (`CANVAS_PICTURE_DRAWING_DEADLINE_MS`) closed and answered
`unavailable`, "The browser took too long to draw this frame." Its
`slide-png` form draws one deck slide as a PNG under the same authorization, in the host's browser with the
network off as the PNG export draws it, and returns it the same way
([Deck blocks](#deck-blocks)).

**Editable downloads.** **Save as Word (.docx)…**, **Save as PowerPoint
(.pptx)…**, **Save as Excel (.xlsx)…** and **Save as CSV…** use the same
reader-authorized `POST /api/canvas/html-file` request. The host reads the
named version, including one opened from history,
and refuses a missing or mismatched version. It excludes discarded directions
before building the Word outline, notes and tables or choosing a spreadsheet
or deck. Word, Excel and PowerPoint use the selected version’s paper look
and creation time. The file name comes from its title, falling back to
`canvas` when the title contains a path or credential.

**Save as Word (.docx)…** saves pending edits on the current version first.
If saving fails, keep the draft and stop. Review the selected version, file
name, size and outgoing text before **Download DOCX**. Focus the scrollable
preview for keyboard reading. The outgoing text of every export stands in a
[well](../../DESIGN.md#depth), so the focus edge never crosses it, and is drawn
as the file will read: a document's text and a deck's slides on white paper in
either theme, a workbook as its sheets. What the file leaves out or changes
follows as one line, with the full list folded under **What the file holds**,
and a choice (Deck, Workbook, Worksheet) stands only where there is more than
one to choose. Keep it on that version when a new head arrives.
Cancel or Escape sends no download request. Close the review if the Canvas
becomes unavailable.

Build the preview locally from the same Word parts the host writes. Show
editable text and table cells in order, link destinations as plain text,
running headers and footers, contents, numbered captions and notes. Check
both the original text and the text after formatting. Replace detected
paths and secrets with `[redacted]` and drop links from redacted paragraphs.
Headings, captions, quotes and code wear their own styles and a table is a
table with its head, never lines split by bars. A key figure is one line, its
name and value and then its change, goal and note, "Open orders: 2,345 · +12 ·
Goal 3,000", in the same number style on every computer. One line in the ordinary ink
says what is missing in everyday words, "The two bar lists and the slides are
not in the file.", and which blocks only a caption or alt text stands in for,
images and videos included. Mention discarded
directions without revealing their contents. For a fixed layout, point to
**Print / Save PDF** on that version.

The window and host both enforce the 7 MiB file limit. Before handing the
download to the browser, check the Canvas, version, Word file type, name,
size and every document part against the review. Refuse a mismatch so the
file can never include text or links the person did not review. Report that
the download was requested and ask the reader to check Downloads if the
browser handoff is uncertain.

**Save as PowerPoint (.pptx)…** saves pending edits first. If the save
fails or the reader picks a different version during the save, stop before
opening the review. Choose one active **Deck** from the selected version.
Number the choices in document order, since titles can repeat. Show the
file name, size, slide count and every slide in a keyboard-scrollable preview,
drawn from the same places, sizes and paints the writer uses
(`canvasEditableSlideLayout.ts`), so a crowded or empty slide is seen before the
file is saved and its text is still there to read and to a screen reader. Recheck the file name for paths and secrets
after replacing punctuation and use `canvas.pptx` if unsafe.

Pin the deck choices, preview and **Download PPTX** request to that version
even when a new head arrives. Cancel or Escape sends no download request.
Close the review if the Canvas becomes unavailable. The `pptx` download
requires `pptx: { blockId }`. Refuse a missing or ambiguous deck or slide
source in this version.

Write editable titles, headers, footers, positions and takeaways on 16:9
slides. Support short prose and simple bullet lists in rich text, small
plain tables as native tables, and big-number metrics with their displayed
format and unit. Prose and tables use headline or split layouts. Keep up to
eight lines of text and six data rows. Headline allows 480 characters of
prose or six table columns. Split allows 320 characters or three columns.
Leave out speaker notes, transitions, builds, discarded directions and other
blocks. Check the original text and outgoing paragraphs for paths and
secrets and replace detected values with `[redacted]` in the preview and file.
Fonts and layout may differ. For unsupported content, including design
frames, sheet-backed data or content too large for the layout, identify the
first affected slide and the part of it that is the cause ("Slide 3 cannot be
made editable because of its chart."), as the dialog's own text and not beside
its answers. **Print / Save PDF** stands in the download's place as the button
for a fixed copy of the Canvas. Never silently substitute pictures or skip a
slide.

The host reopens the generated presentation and checks the slide count and
absence of pictures. The window builds the same file locally from the
reviewed deck, paper look and version creation time. Both enforce the 7 MiB
limit. Before handing the download to the browser, verify the Canvas,
version, PowerPoint file type, name, size and every byte, including slide
order, relationships and document properties. Refuse a mismatch even when
another deck has the same title and size. Report that the download was
requested. The window cannot verify whether the browser saved the file.
On an uncertain handoff, ask the reader to check Downloads before retrying.

For Excel and CSV, choose a **Workbook** from the selected version. Number
the choices in document order when there are several, since titles can
repeat. A new head leaves the choice and preview on the version shown in
the dialog. If the Canvas becomes unavailable, close the dialog so that a
later reload cannot substitute another workbook. Both downloads include
rows hidden by a filter.

**Save as Excel (.xlsx)…** saves pending edits first. If a different version
is selected during that save, stop and let the reader review it afresh. Show
the file name, size and every worksheet under its exported name, with full
column and data row counts. In one keyboard-scrollable preview, sample the
first three columns and three data rows of each sheet, keeping the header
even for empty sheets. Show how much is sampled. Use unformatted values
calculated with the whole workbook. Apply the writer’s redaction to labels,
cells and formulas before shortening long text to 48 characters plus an
ellipsis. Redact unsafe workbook titles in the picker too. Recheck names
after replacing punctuation. If the suggested file name now contains a
detected path or secret, show and download it as `canvas.xlsx`.

**Download XLSX** keeps all sheets together, including filtered rows, totals,
supported formulas and formatting. Explain that unsupported formulas become
values or errors, detected paths and secrets are redacted, and other workbooks,
summaries, discarded directions and the rest of the Canvas stay out. The
window and host enforce the 7 MiB limit. Before handing the file to the
browser, check the Canvas, version, Excel file type, name, size and every
workbook part against the review, including cells outside the sample. Report
that the download was requested.

Omit a validation list, tone rule or range name that would expose a detected
path or secret. Replace a formula with literal `[redacted]` when its source
or evaluated text is unsafe,
so recalculation cannot restore the text. Write only the displayed value or
error for unsupported formulas. Resolve a sheet reference by name first and
then by exact sheet ID, writing its exported name into the formula. A hidden,
sheet-scoped `Octant.EmptySheetHeader` name marks an empty worksheet’s header
so reopening preserves its labels and zero rows. A lone row of text in an
unmarked workbook still counts as data.

**Save as CSV…** also asks for a **Worksheet**. Changing workbooks selects
the new workbook’s first worksheet. If the person switches versions during
the save, stop before opening the review. Once open, keep the review on its
chosen version. Before **Download CSV**, show the filename, size, row and
column counts, a sample of the outgoing CSV and what it leaves out. Show up
to three data rows and their header, capped at 512 characters. A quoted
line break stays inside its record. Explain that Octant replaces detected
paths and secrets with `[redacted]`. The UTF-8 file
carries column labels and all data rows, including rows hidden by a filter.
Formulas use values calculated with the full workbook and formula-like text
is marked as text. Other worksheets, formatting, generated totals, summaries
and other Canvas blocks stay out.

Both the window and the host enforce the 7 MiB limit on the escaped UTF-8
records, including the final CRLF. Check the filename again after replacing
punctuation and use `canvas.csv` if the title or filename is unsafe. Before
handing the file to the browser, check its Canvas, version, media type, name
and every byte against the local review. On a mismatch, require a new
review. Report a download request only after handing off the verified file.

Only the `xlsx` form accepts `xlsx: { blockId }` and only the `csv` form
accepts `csv: { blockId, sheetId }`. The host resolves the workbook among the
active spreadsheet blocks of the named version and, for CSV, the worksheet
within that workbook. A missing or ambiguous match returns `unavailable`.
Only older requests that omit the entire choice default to the first active
workbook or, for CSV, its first sheet.

These downloads create independent files. Editing a download leaves Canvas
unchanged. The reader gets the file directly, with no destination approval,
receipt or export history entry. The destination and journal formats used by
**Save a copy** do not include DOCX, XLSX or CSV.

**Save a copy.** In the Canvas menu the person can save the selected
committed version, including an older version opened from history. The
window requests the folder offer for that version with `folderVersionId`
on `GET /api/canvas/export-targets`. The host checks the same Canvas authority
and reads that version's formats. Neither this request nor preparing a folder
export refreshes online accounts. A new head never changes the selected copy.
The same folder is available through **Export…**. Existing Plan, pairing,
approval, intent and outcome rules apply to both ways in.

**PowerPoint (editable)** is a separate choice under **Format** for the
built-in folder. The ready folder lists the selected version's active decks
in document order in `editableDecks`, even without a browser. Number repeated
choices in **Deck**. Show the reason for an unsupported deck and disable
review. For unsupported layouts, point to **Print / Save PDF** for a fixed
copy of the Canvas. Choosing PDF or slide pictures separately keeps their
usual scope. Neither automatically replaces the requested deck.

Only a folder `pptx` preparation may name `editableDeck: { blockId }`. The
host resolves that choice again and uses the editable download's filter,
paper look, timestamp, writer, size limit and reopen check. The approval
names the deck and slide count and shows the sanitized outgoing slide text,
omissions, exact file name and size. A different deck or a picture approval
cannot satisfy that review. The folder receives one verified file through
its existing port. Only the approval holds the choice and preview. The
intent and outcome keep the same `pptx` format and digest of the reviewed
file name and bytes. History and interruption notices say **PowerPoint
(.pptx)** because the journal does not distinguish the two renderings.

**The Export dialog.** Destination comes first, and none outside this computer is
chosen for the person. The folder has its row under it while the folder is the
destination chosen or none is. Under them stands one line per destination that cannot
be used yet, with the reason, said once.

**Export history.** **Save a copy** shows the folder history across versions.
**Export…** in Canvas and the Artifacts library shows all destinations.
`GET /api/canvas/export-history` takes `canvasId` and `scope` (`folder` or `all`).
It requires the host’s own person and the same current Canvas authority as
export offers. It reads the current version number and a projection rebuilt
from the existing journal, without consulting destinations, accounts or files.
Show the latest eight attempts in reverse journal order, retaining the last
confirmed receipt as well if it is older. Each entry identifies the version,
format, selected frame count when applicable, destination, recording time and
outcome. A newer current version is called out beside the last confirmed
export even when the person opened an older version. When Canvas or the
Artifacts library observes a new version while the dialog is open, read the
visible history again in the same scope. Ignore late replies from earlier
reads and keep expanded history open. Refreshing history leaves the version
under review and the chosen destination alone and never prepares or sends an
export. If the refreshed destinations apply to a different version from the
one shown in Canvas, block ordinary export review and direct the person to
**Save a copy** for the version on screen. Only a built-in folder
receipt provides **Copy path** (the first image for a set). The path records
where the copy was written. It says nothing about its present location or
contents. History carries no exported body, digest, link or remote identifier.

**Publishing receipts.** In Canvas and the Artifacts library, check the
immediate publishing record against the approved Canvas, approval ID, version
ID and number, format, destination ID and label, ordered frame selection and
payload digest. A link publisher must return a page link for the reviewed
destination. Require the reviewed host for a public link and the reviewed
login for a Gist before offering approval or accepting the receipt.
An update must return the exact URL on the card, including when
the person started from **Export…**. If the reply contradicts the review,
withhold the result and ask the person to check the destination. History
lacks the digest, frame IDs and link and cannot resolve a contradiction.

A verified link receipt shows the approved version, format, destination and
address. For a public link it also says when that ends, or that it never does,
as the service answered it, since that can be [sooner than what was
chosen](connect-allowances.md#when-a-number-is-reached). **Copy link** copies
only that address, on request, without opening it or changing access. If
copying fails, keep the address selectable and let the person try copying
again. The result stays with the approved version even if a newer version
arrives during delivery. A different Canvas, link update or frame selection
cannot inherit the receipt or late clipboard feedback.
An unrecorded reply carries no record to verify. Show the destination’s
reported link or refusal with the recording warning, without **Copy link**.
Never show a conflicting link. Neither copying nor checking a result repeats
delivery.

**Confirming selected frames.** The approval card must name the requested
design block and frame IDs in order. A returned record for that approval
must match the card, including whether it names a selection at all. If the
selections disagree, ask the person to check the destination. History holds
only a count, so it cannot resolve a conflict between frame IDs.

**Lost replies.** A dispatched intent without a recorded outcome appears as
unconfirmed, even before restart. An outcome takes that intent’s place. If
approval loses its reply, the window drops the card and checks history once.
**Check history** repeats only that read. Match the Canvas, approval, version,
sequence, destination ID and label, format, selected frame count and any saved path
against the reviewed copy. A missing count matches only a card without a
frame selection. A matching publishing entry can report the recorded outcome
only. Never reconstruct a link from the review or offer **Copy link** from history.
An absent, mismatched or uncertain result cannot confirm delivery. Ask the
person to check the destination before making another copy. Another delivery
requires a fresh review and approval. No read resends an export.

**Choose folder…** uses the host folder browser. A local folder or a mounted
or synced folder can have any name and location the host permits. Google
Drive, OneDrive, kDrive, Jottacloud Sync, Dropbox, Nextcloud and iCloud Drive
are examples in the picker. Only the person selects a folder. Octant neither
searches for sync clients nor infers accounts or sync status from names. The
window returns an opaque candidate. The host resolves and checks the folder
inside home unless the standing outside approval exists. It remembers the
choice per Project, with a host fallback for a thread filed nowhere, in the
existing `canvas.export-folder-changed@1` record. A Canvas refresh preserves
the open picker's location. If the host refuses a pick, it keeps the prior
setting. After a successful pick, the window reads back the folder at the
returned settings version. A refusal, a failed confirmation or a review
that names a different folder clears the active destination. The person
chooses again so a copy cannot go to a previous folder or publisher by
mistake. Refreshing destinations after a pick keeps the folder selected
even if it has become unavailable and a publisher is ready.

The card shows the version, format, size, destination and rendered text or
picture file list. It explains when a copy carries only design titles, selected
frames, device frames or deck slides, including which picture formats keep
separate frames beside slides. People with access to that folder may see the copy.
Saving grants no access and starts neither mirroring nor replica sync. The
receipt says **Saved locally** and gives the path and **Copy path**. Only
a path matching the reviewed file confirms a folder save. A different path
or another kind of receipt triggers the same history check as a lost reply
or an unconfirmed result.
A sync client handles any later transfer. Edits to that file stay outside the
artifact.

Each occupied name gets a numbered copy before approval, including additional
pictures in a set. A name taken after review requires another review. The
host checks authority, canonical path, writability and directory identity
again before writing. It never recreates a missing mount or follows a relinked
root. Directory identity is held in memory from selection or the first
successful check after replay. The journal retains only the path. The host
refuses a dataless destination and reserves names held by links or iCloud
placeholders. It writes a temporary file in the chosen directory and publishes
it with an exclusive hard link. A filesystem without this operation refuses
the save to protect existing files and keep partial contents out of the final
name. A set can fail after some files have landed. The refusal asks the person
to check the folder before trying again.

The GitHub Gist destination ships in-tree on the same port. It reuses the GitHub
connection Octant already resolved through the `gh` command — the host-managed
credential, never a token read by this code — so a host with no usable
connection reports `not-connected` and one whose credential is stored in plain
text reports `refused`, the same states the other GitHub capabilities report.
The connection state is read on demand, when an export lists or prepares its
destinations, and kept until Octant's own GitHub commands report a change; a
state that cannot offer the gist is read again on the next listing. No GitHub
call happens at host start. A GitHub refusal other than a rejected credential
(for example a connection without the `gist` scope) is reported as declined, not
as GitHub being unreachable. A remote destination can describe more than a file:
`describeDestination` names the account the export acts as and the audience the
result will have, and a destination's own note, which the approval card shows
verbatim. Before posting, the host requires the reviewed login to match its
current connection. Approval to post under one account cannot authorize a
post under another. The person chooses `secret` or `public` on the card, the choice
travels back through the `canvas-export-decision` request into `exportDocument`,
and the card states plainly that a public result is visible to anyone. A gist is
Markdown only and one file named from the Canvas title with a `.md` extension;
the rendered document passes the same secret-and-path filter every exported
document does, and one that fails it is refused rather than published. The
receipt is the gist URL and its id, journaled in `canvas.export@1` like any
other destination's.

## Canvas design image authority

- **Canvas design images.** A design frame never loads anything itself. The
  server resolves the images a design declares on every read, through the
  authorized Canvas read and under the version's mode, Project, and thread: a
  Chat Project reaches only images generated in its own threads, a Chat
  thread outside every Project only images generated in that thread, and Work
  and Code files pass the Work confinement sequence. Only sniffed raster images
  within the per-image and per-design budgets are returned, the renderer
  inlines them as `data:` images, and the journal holds references only
  ([Canvas HTML frames threat model](../security/canvas-html-frames-threat-model.md), F5).
  An image block that draws a generated image resolves through the same read,
  as one declared image ([Canvas: Image block](#image-block)).
  A share copies the images its version displays, resolved the same way when
  the share is made (maintainer decision, 2026-11-22); a snapshot's bytes are
  kept in the host's managed store under their digest, never in the journal.
