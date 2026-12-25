# Proposal: clean, beautiful, interactive artifacts

**Status: accepted as direction (maintainer, 2026-12-19). Phases 1, looks,
2, decks and the kit, 3, the generator and library, 4, finished documents,
5, the document editor, 6, sheets, 7, dashboards, 8, PowerPoint export and
PDF for every artifact with selectable slides and design frames, 9, the
library kit and interactive slides, 11 and 12, Design Studio, 13,
whiteboards, more charts, data stories, and sheet tools, and 14, motion,
recording, explorables, and data apps, are built, and so is 10, creating and
editing with agents, except the pictures an import leaves out; nothing else
here is.** [Canvas](canvas.md),
[Canvas visuals](canvas-visuals.md), [Project design systems](design-systems.md), and
[Canvas public links](canvas-public-links.md) own every shipped rule, and those
rules hold until a phase ships. When a phase ships, its rules move into the
owning specification in the same PR, with its own Canvas schema version and,
where a share draws it, its own share version. Each phase is built only on its
own go-ahead.

The aim is for every artifact a person keeps (a document, a sheet, a
presentation, a dashboard, a diagram, a design) to look finished and calm on the
first draw, to look the same everywhere it is shown, and to respond like the
tools people already use. It must not give up what typed blocks provide today:
comments anchored to a block, targeted agent edits, versions that compare,
slides and dashboards that reference rather than copy, offline shares, and the
exports.

## Where artifacts stand

What is built, and what most limits how finished each artifact looks or how
well it responds:

| Artifact               | Built today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | What holds it back                                                            |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Documents              | Headings, safe Markdown `rich-text` in a document editor with an outline, callouts, citations, key-value, tabs and columns, math, and the themed `document`-size design with the frame kit's article styles. A document header, numbered figures and cross-references, footnotes, coloured code, a contents list, reading view, and a page setup. Markdown, HTML, Word, and paginated PDF exports. Inline references to a Canvas, a thread, or a file of the Canvas's Project.                                                                                                                                                                                       | Without a look, typed text draws in the app's face and theme.                 |
| Sheets                 | Multi-sheet formulas (136 functions, 101 of them adopted from formula.js, cross-sheet references, cycle and error values) in a grid with range selection, fill, copy and paste, column widths, and frozen rows and columns. List and range validation, totals rows, banding, data bars, tone-based conditional formatting, and ranges of cells in formats of their own. Charts bound to ranges, chart from a selection, a formula bar that completes names and shows arguments, named ranges, sort and filter views, summaries, sheet checks, and CSV, TSV, a styled XLSX that reopens as the sheet, and a PDF of every row, at 1,000 rows and 10,000 cells a sheet. | An XLSX file leaves summaries out.                                            |
| Presentations          | A `deck` of 2 to 24 slides that reference design frames, mockup variants, and data blocks, with the slide kit, typed slide layouts, builds, transitions, and a presenter view. Interactive slides run in Present after Run and show a still everywhere else. PNG, PDF, and PowerPoint exports, Copy as PNG for each slide, and the phone steps through the slides.                                                                                                                                                                                                                                                                                                   | Editable PPTX supports short text, big numbers and small tables only.         |
| Dashboards and charts  | 16 chart types, waterfall, bullet, and slope among them, plus treemap, heatmap, bar list, comparison matrix, and metric tiles with sparklines. Reference lines, point notes, log scales, a readings table for every picture, and a `dashboard` grid of referenced blocks. Filters over a dashboard's one sheet, in the share viewer too, the rows behind a category of a chart, a metric, or a table drawn from a sheet, small multiples, chart checks, and data stories that pin a chart beside its text. A dashboard's PDF is one landscape page.                                                                                                                  | Nothing this direction plans for them remains.                                |
| Diagrams and boards    | Node-edge, sequence, state, entity-relationship, swimlane, mind-map, and flow boards with deterministic layouts, comments, Mermaid-subset import, and a PDF that fits a diagram to one page. Whiteboards of notes, text, shapes, pictures, connectors, and sections.                                                                                                                                                                                                                                                                                                                                                                                                 | A diagram cannot be a slide, and nothing reveals it step by step.             |
| Designs and prototypes | Static frames that run nothing, running frames in a contained host, the frame kit, Design Studio, `brand` and Project design systems, bundled and cached fonts, the person's Allow network switch, and the library kit (three.js, D3, anime.js, React, and reveal.js), which public links and imported pages use too.                                                                                                                                                                                                                                                                                                                                                | reveal.js comes without its themes and plugins.                               |
| Motion                 | Generated video from video models, and running designs with a timeline (`motion`) that Octant records to video, as it records Play and Run, in the desktop app and in a Chromium-based browser.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Another browser cannot crop its capture to the player, so it does not record. |
| Media and the rest     | Images (generated, Project, captured, kept) with a focus point, generated video with a poster moment, maps, plans with a Gantt view, coloured code excerpts and diffs, and choice blocks, all in the look's faces and roles.                                                                                                                                                                                                                                                                                                                                                                                                                                         | Nothing this direction plans for them remains.                                |

## Principles every phase keeps

1. **Typed blocks stay the format.** A library may run beneath a block (an
   editor, a function set, a grid) or inside a running frame. It is never the
   format an artifact is saved in.
2. **One look per Canvas.** Every block draws from one set of tokens. Hue stays
   on marks, never on chrome, and every mark keeps a second channel (a label, a
   dash, a reading in the table), as
   [Canvas visuals](canvas-visuals.md#data-visualisation) requires.
3. **The same picture everywhere.** Layouts stay pure in `packages/domain`, so
   the screen, the share viewer, the public link, and every export draw the same
   thing. Where a surface cannot draw something, it draws a named still or says
   so, and it never quietly draws something else. The public link runs no
   script, so it draws looks and decks by its own scriptless rule
   ([Public links](#public-links)).
4. **Calm by default.** Motion uses the motion tokens
   ([DESIGN.md: Motion](../../DESIGN.md#motion)), is off until an author asks
   for it, never carries meaning alone, and stops under Reduce motion.
5. **Local first.** Nothing a phase adds makes a network request. Faces are
   bundled or already cached, and libraries are served offline from the app's
   own bundle.
6. **Accessible.** Text meets 4.5:1, large text and marks 3:1, forced colours
   fall to system colours, everything works from the keyboard, and every picture
   keeps its readings in text.
7. **No new authority.** A phase adds no tool, file, journal, or network
   capability to a frame, and changes nothing that Strict governs.
8. **Each library earns its place.** Its licence is compatible with the
   project (MIT, Apache-2.0, ISC, BSD, or similar). It is pinned, loads with
   the block renderers ([Canvas: Renderer loading](canvas.md#renderer-loading))
   rather than at start-up, and its phase explains why nothing already present
   does the job ([Coding principles](../../CONTRIBUTING.md#coding-principles)).
9. **Versioned.** Every new block kind or field is behind a Canvas schema
   version, so an older runtime refuses the document instead of misreading it.

## Shared foundation

### Looks for every artifact

**Built in phase 1.** A look is a brand that names its `color-scheme`, worn by a
whole Canvas. The six presets, the **Look** menu, an agent's look, and how
typed blocks, designs, exports, the phone, and public links draw a look are
specified in [Canvas: Looks](canvas.md#looks),
[Canvas visuals](canvas-visuals.md#design-frame-kit),
[Project design systems](design-systems.md#where-it-is-used), and
[Canvas public links](canvas-public-links.md). Still to come:

- **Brand on running designs.** A brand may also be applied to a running
  design: the host writes its tokens and the frame kit into the running page it
  serves, which lifts `design-brand-refused` for running designs. _Built in
  phase 9_ at Canvas version 38 and share version 24, after the
  [Canvas HTML frames threat model](../security/canvas-html-frames-threat-model.md)
  was updated for it (row F23); specified in
  [Canvas: The library kit](canvas.md#the-library-kit).
- **Faces beyond the bundled ones** were built in phase 3: a look may declare
  a cached Google face or a Project `.woff2` file
  ([Canvas: Looks](canvas.md#looks)). No further faces are bundled, and the six
  presets use only the bundled ones.

### Look and template generator

**Built in phase 3.** [Canvas: Your looks and templates](canvas.md#your-looks-and-templates)
specifies your looks, look files, templates, and the looks and templates
skills offer.
[Canvas: Making a look or a template with an agent](canvas.md#making-a-look-or-a-template-with-an-agent)
specifies the generator dialog: its ways in (the **Look** panel, the New
Canvas chooser, and the Artifacts header), its provider picker, Chat or the
current Work or Code Project, reference pictures, the authoring guides, and
keeping one the person chose in a choice block, whose `candidates` arrive
with Canvas schema version 36 and no new share version
([Canvas: Choice block](canvas.md#choice-block)).
[Extensions and skills: A skill's Canvas contribution](extensions.md#a-skills-canvas-contribution)
specifies what a skill may contribute. The library stays on the host.

### Public links

The public share service runs no script on its pages, so it draws looks and
decks by its own rule, at a new share version, once the service is deployed.
Looks were built in phase 1, decks in phase 2, and interactive slides in
phase 9 ([Canvas public links: Viewer safety](canvas-public-links.md#viewer-safety)):

- **Looks.** A public share carries the Canvas's look tokens, never a Project
  font file. The service checks them with the same token rule and writes them
  into a stylesheet for that share, served from its own origin, so its policy
  (`style-src 'self'`) holds. It serves the bundled faces from its own origin
  too.
- **Decks.** A deck is drawn as a sequence of slides with previous and next
  links and a slide list, each slide a fragment shown with `:target`, so no
  script runs. From share version 33 a slide's builds step by links too,
  each build a fragment of its own; there are no transitions, and notes are
  never carried.
- **Interactive slides** show their still and a **Run slide** link, the rule
  designs that run script already follow there. From share version 34 a share
  carries the still the host drew of each, and after Run the link draws that
  one slide's page in a frame sandboxed to scripts, from its user-content
  origin. A slide whose design names kit libraries runs with them there, as
  a design does, and from share version 36 so does one written in JSX, from
  the plain script the host made of it. One whose design reads the Canvas's
  tables and sheets, or names a library the service cannot write as pinned,
  says why it cannot run there.
- **What leaves the host** and **Viewer safety** in
  [Canvas public links](canvas-public-links.md) are updated in the phase that
  ships each part.

### Typography

- **One heading ladder.** Typed text blocks (heading, rich-text, callout,
  citation) use the same heading ladder, 72-character measure, and spacing as
  the frame kit's `oct-article`, so a typed document and a designed article
  read as the same kind of page.
- **Reading faces.** Under a look, typed text draws in the look's heading and
  body faces. The app's own interface around the Canvas stays in its own face.
- **Platform typesetting.** Headings use `text-wrap: balance` and paragraphs
  `text-wrap: pretty`. Numbers in tables, sheets, and metrics keep tabular
  numerals.

### Page, print, and PDF

Phase 4 built the page setup, breaks, contents, and Word's styles for a
document ([Finished documents](canvas.md#finished-documents)). Phase 8 built
PDF for every artifact ([Design block](canvas.md#design-block), with the
picture exports), and a deck's PDF on 16:9 pages with builds in their final
state and its slides' text selectable. Selectable text in a design's own
frames is built since.

- **Page setup.** A Canvas may carry a page setup: size (A4 or Letter),
  margins, a cover page drawn from its title, subtitle, byline, and date, and a
  running header and footer with page numbers, drawn with CSS page margin boxes
  in the host's browser. The phase confirms margin-box support in each
  platform's browser before relying on it.
- **Breaks.** Figures, tables, callouts, and metric rows stay whole on one page,
  and a heading stays with the block after it.
- **Contents.** A Canvas with enough sections may begin with a contents list
  built from its outline, linked to each section. It has no page numbers,
  because the browser cannot yet write a target's page number.
- **Selectable slides and designs.** Today a PDF holds design frames as
  pictures, because print mode drops their backgrounds. The phase tests drawing
  frames with `print-color-adjust: exact` instead. If backgrounds, blur, and
  shadows survive, frames are drawn as text. Otherwise they stay pictures.
  _Built for decks in phase 8
  ([Canvas: Deck blocks](canvas.md#deck-blocks)):_ in the host's browser, an
  opaque frame lost its page ground in print even with exact colour; a
  same-origin frame with exact colour kept its ground, gradients, and filter
  blur, with selectable text, but drew a large box shadow as a solid block and
  lost a backdrop blur. So a deck's slide prints as drawn, its text
  selectable, unless something in it casts a shadow or blurs what is behind
  it, and then prints as its picture. A design's own frames that run no
  script are built since the same way: each is written into its sheet
  same-origin, still running nothing, and prints as drawn under the same
  check, or as its picture. A running frame's page is served with a
  sandboxing policy, so it stays a picture.
- **Word carries the look.** The `.docx` export writes the look's faces,
  heading colours, and table style into the document's own styles.
- **Every artifact exports to PDF**, in its look (built):
  - A document paginates with its page setup.
  - A deck is one 16:9 page per slide, with builds in their final state and
    interactive slides as their stills.
  - A sheet prints each sheet with the columns fitted across the page width,
    the header row repeated on every page, and its formats and tones kept.
  - A dashboard is one landscape page.
  - A diagram or board fits its page.
  - A design is one page per frame, at the frame's size.

### Quality checks

`preview` already reports overflow, contrast, missing assets, script errors, and
measurements. Each kind gains checks of its own; the document checks (phase 4),
the sheet checks (phase 6), and the chart checks (phase 7, overlapping
callouts after it) are built. They are warnings for the agent to fix and never refusals:

- **Documents:** a skipped heading level, a paragraph past a length budget, a
  table wider than the page, an image without alternative text.
- **Sheets:** formula errors by count and cell, a column without a header.
- **Charts:** more than six series, labels that overlap, a pie or donut with
  more than six slices, a chart without a title that states its finding.
- **Decks:** text below 32px, a slide over a word budget, an element outside the
  safe margins, a missing or different header or footer, low contrast over an
  image.
- **Diagrams:** more nodes than the layout keeps readable, and edges that cross
  where the layout could avoid it.

`describe` shows one finished example per recipe in a look, and the
weekly visual check draws every recipe in every preset and scheme.

The deck and diagram checks were built in phase 2
([Canvas: Slides in a layout](canvas.md#slides-in-a-layout-builds-and-the-presenter-view)):
a slide over 60 words, a diagram slide past 12 nodes or 2 crossings, and, in
a design slide's frame, small text, text in the margins or over a picture
without a scrim, and a header or footer that moves or changes. Contrast over
an image is read as text over a picture without a scrim; the existing contrast
check still measures the frame's text. A diagram anywhere past 30 nodes or 6
crossings is named. The other kinds' checks remain.

### Motion and interactivity tiers

An artifact uses the lowest tier that delivers the result, as designs already
do:

1. **Static, with CSS.** Entrances on builds and transitions between slides,
   drawn with keyframes over the motion tokens. No script runs. Built in
   phase 2.
2. **Typed interaction.** The host draws it: readings on hover, sorting,
   filtering, drilling into a reading, and step reveals. Interaction state is
   view state and journals nothing.
3. **Running frames.** Script in a contained page, using the
   [library kit](#offline-library-kit).

### Offline library kit

The host serves a small, pinned, licence-checked set of libraries from its own
bundle to running pages: three.js (MIT) for 3D and WebGL, one animation library
(anime.js or Motion, both MIT), D3 (ISC) for custom data graphics, and
reveal.js (MIT) for a page that is a self-contained slideshow. Each library is
admitted by integrity hash, served from a path the page policy names, and gives
the frame no new connection. A design declares the libraries it uses, so
`preview`, shares, exports, and the public share service serve the same
versions or say they cannot. An imported page
([Canvas: HTML import](canvas.md#html-import)) that loads a kit library at the
same version is pointed at the kit's copy. Any other script it loads is removed
and listed to the person, as today. Libraries without an open source licence
(GSAP's own licence, for example) are not admitted. This phase updates the
[Canvas HTML frames threat model](../security/canvas-html-frames-threat-model.md)
before it is built.

_Built in phase 9_ at Canvas version 38
([Canvas: The library kit](canvas.md#the-library-kit), threat model row F24),
with three.js 0.187.0 (MIT), anime.js 5.1.0 (MIT, chosen over Motion because it
ships a classic build that needs no framework), and D3 7.9.2 (ISC), each pinned
exactly and matched by SHA-256. It differs from the sketch above in one way: a
library is written into the page as an inline classic script rather than
served from a path the page policy names. Inline, the running policy, the page
route, and the prototype host's scheme stay exactly as they were, and every
surface that draws a running page (the preview, exports, Present, Play) writes
the same bytes with no second route to authorize; a path would have widened
`script-src` and added a route each of those surfaces had to reach
([threat model F24](../security/canvas-html-frames-threat-model.md)). Pointing
an imported page's library at the kit's copy and running a kit page on a
public link followed with no schema change: an imported page's classic script
file that names a kit library's own build at its pinned version on a
registry mirror becomes the design's `libraries`, and any other file of the
package, an add-on or a plugin, is taken out and listed; the public share service installs the
same pinned packages and writes them into a running frame as the host does
([Canvas: HTML import](canvas.md#html-import),
[Canvas public links: Viewer safety](canvas-public-links.md#viewer-safety)).
A script written as JSX runs on a public link from share version 36, with no
Canvas schema change: the host turns it into plain script with its pinned
transform as it builds the share, the share carries that script beside the
JSX, and the service transforms nothing. reveal.js 6.0.2 (MIT) joined the kit at Canvas
version 53 and share version 35, as its classic build with its stylesheet,
which the kit pins as it pins a file and writes as one inline style before the
page's own; its themes and plugins are not in the kit. An imported page that
loads it at that version keeps its stylesheet link too, and becomes a
slide-size design, because a slideshow fills a fixed screen.

## Creating and editing with agents

A person should be able to start a document, sheet, or presentation as quickly
as in an office suite, edit it by hand, and hand any part of it to an agent at
any moment.

- **Quick starts (built).** **New document**, **New sheet**, and **New
  presentation** open a blank, editable artifact at once, in the workspace
  theme, and a look chosen afterwards restyles it. The Create Canvas chooser
  offers them beside the recipes and your templates. The Artifacts library
  offers them in its **New** menu and, before anything is made, as start tiles,
  each beside a new Chat thread.
- **Composer commands (built).** Octant's own `/` list gains `/doc`, `/sheet`,
  `/deck`, and `/design`, under **Artifacts**. Each opens the thread's newest
  artifact of that kind beside the conversation, or, with words after it
  (`/deck launch review for the board`), asks the thread's agent to make one.
  These are ordinary turns under the thread's authority. Every composer
  (Chat, Work, Code, and a first-turn draft) takes one step before it sends,
  which reads a leading command and either opens the artifact or sends the
  words as a plain request (`Make a slide deck in a new Canvas: launch review
for the board`), since a provider would otherwise receive `/deck` as a
  command of its own. A bare command with no such artifact, and any command in
  a first-turn draft, asks too. A bare command whose artifacts cannot be read
  sends nothing and gives the draft back. The host applies the same reading at turn
  admission and at a queued message's enqueue and edit, so a phone or an API
  client cannot pass a command to a provider either: a bare command that
  would open an artifact is refused there with its name, and one the host
  cannot check is refused rather than sent
  ([Thread messaging](thread-messaging.md)). The host names the newest artifact through the
  read that lists the Canvases a thread shows, under the same window or
  paired-device authority, and reads its kind as the library does (`/design`
  opens a design or a running design); a thread the reader may not open has
  none (threat model row T21). The person's claim to have typed the draft
  carries over to the request. Nothing about them reaches the first prompt,
  and they need no Canvas schema version.
- **Ask about a selection (built).** Selected text, cells, a slide, or layers
  offer quick actions (rewrite, shorten, expand, translate, explain this
  formula, chart this range, visualize this point) and a free prompt
  ([Asking about a selection](canvas.md#asking-about-a-selection)). The bar
  stands under what it asks about, never over it: under a passage selected
  in the document editor, under a range or a formula cell in a sheet being
  worked, and under a slide whose ask button is pressed. Layers picked in
  Design Studio gain the text actions in its ask bar. Each action sends a
  short prompt naming the Canvas, its version, and the part, as a queued turn
  of the Canvas's own thread, the way a comment reaches the agent, with the
  block as the context selection. **Translate…** opens the free prompt with
  its start written. The send is offered only on the newest version, saves
  the person's pending edits first, and adds no operation, so it needs no
  Canvas schema version (threat model row T22). **Chart this range** asks the
  agent to choose and place a chart, where the sheet's own **Chart this** adds
  one at once.
- **Suggestions (built).** An agent's edit to a document, sheet, or deck can arrive as
  suggestions instead of a new version, and the person accepts or rejects it
  change by change or all at once. Accepted changes are journaled as one
  version with the `agent-turn` stamp, and rejected ones are never written. A
  setting on the Canvas, at Canvas schema version 58, chooses between
  suggestions and direct edits. Direct edits stay the default, so today's
  behaviour is unchanged. The host holds the agent's revision as a pending
  suggestion in its own journal aggregate, never as a version, and the review
  compares each change: words in text, cells in a sheet, and slides in a deck.
  No share, export, or sync carries a suggestion (threat model rows T23 and
  A18). The [Canvas specification](canvas.md#suggestions-from-the-agent) owns
  the rules.
- **Address comments (built).** **Ask agent to address comments** sends every
  open comment of an artifact in one turn, as the existing send-to-agent does
  for one. The agent answers in the thread with a line per comment saying what
  it changed, and the person resolves them. A comment can be on several
  parts at once (blocks, nodes, edges, rows, frames, or layers), up to eight:
  **Also on** in the drawer adds them, and the comment is listed on each.
  Comments belong to the Canvas rather than a version and no share carries
  them, so this needs neither a Canvas schema version nor a share version.
- **Imports (built).** **Import document…** opens a Word document, a Markdown
  file, or a PowerPoint file as a new Canvas, beside the HTML and spreadsheet
  imports that exist. Word and Markdown become typed blocks (headings, text,
  tables, and code). PowerPoint becomes a heading per slide with the slide's
  text, tables, and notes, ready for an agent to rebuild in the slide kit. A
  bounded OOXML reader caps size, inflation, and parts, refuses external
  references and XML declarations, and keeps the imports' text only; they carry
  the outside-content mark and fetch nothing. Pictures are counted and left
  out, so a picture per slide and imported images remain.
- **Copy out (built for tables, charts, diagrams, slides, and design
  frames).** **Copy as PNG** puts a chart, a whole diagram, or a deck's slide
  on the clipboard, and **Copy data** puts a chart's or table's readings on the
  clipboard as a Markdown table. A slide copies as the picture the host draws
  of it, so a share offers none
  ([Canvas: Copying out](canvas.md#copying-out)). Copy as PNG for a design
  frame is built, in Design Studio's Hand off.

## Documents

Phase 4 built the header, figures and cross-references, footnotes, coloured
code, and reading view ([Finished documents](canvas.md#finished-documents)).
Phase 5 built the structured editor and inline references to a Canvas or a
thread ([The document editor and inline references](canvas.md#the-document-editor-and-inline-references)).
Page setup from the Canvas tab, moving a block by its grip, and a chart of a
sheet or a picture the thread made from `/` are built with no schema change
([Finished documents](canvas.md#finished-documents),
[The document editor](canvas.md#the-document-editor-and-inline-references)). An inline reference to a
Project file is built from Canvas schema version 57: a Canvas-scoped file
search checks the caller, the Canvas's Project binding, and the reader's
access before it reads a name, and a reader opens the file through the file
surface of the Canvas's own thread
([Project files](canvas.md#the-document-editor-and-inline-references)).

- **A structured editor in `rich-text` blocks.** ProseMirror (MIT) replaces
  editing the Markdown in place with real formatting, keyboard shortcuts,
  tables, and drag to reorder. The stored form stays safe Markdown with no raw
  HTML, so the journal, version comparison, `blockEdits`, and every export are
  unchanged. The editor reads and writes Markdown through the same Markdown
  syntax tree the reader already uses: `remark-parse` with `remark-gfm` in, and
  `mdast-util-to-markdown` out. Both are already in the lockfile through the
  Markdown renderer and become direct dependencies. Inserting a chart,
  table, callout, or image from the editor (for example with `/`) adds a typed
  block beside the text, never markup inside it. The phone keeps its Markdown
  renderer for reading. Acceptance: every Markdown fixture survives a round trip
  through the editor unchanged, and the editor never produces raw HTML.
- **A document header.** The Canvas title, with an optional subtitle, byline,
  date, and status badge, drawn as the page's header and as the cover in PDF.
- **Figures and cross-references.** An image, chart, diagram, table, or math
  block may be numbered as a figure or table, with its caption. Text links to it
  by a fragment that names the block (`#block-…`). The host checks that the
  block exists and writes the reference as "Figure 2" on screen and in every
  export, renumbering as blocks move.
- **Footnotes.** GitHub-style footnotes, which the installed `remark-gfm`
  already parses, are admitted in safe Markdown and drawn at the end of the
  document. They are Word footnotes in `.docx`.
- **Coloured code.** Code excerpts, pseudocode, and diffs are coloured with the
  `colorizeCode` path the transcript already uses for code fences, in the look's
  mono face. Exports keep plain text with the language named.
- **Reading view.** A long document can be read at a wider measure and larger
  type. This is view state and changes nothing stored.
- **Inline references.** Text may mention an artifact, a Project file, or a
  thread as a chip, typed with `@` in the editor. A chip is a link in a form the
  host checks against what the reader may open, drawn as plain text where the
  reader may not. It travels as its name in shares and exports.

_Rationale:_ ProseMirror was chosen over Lexical because the stored form is
Markdown and must survive a round trip unchanged. ProseMirror's strict document
schema maps one to one onto the Markdown syntax tree, so the editor and the
reader parse Markdown identically. Lexical's Markdown support is a set of
shortcut transformers, which is weaker for tables and nested lists. ProseMirror
also has a proven binding to Yjs (MIT) if live co-editing of text comes later.
Tiptap, a wrapper over ProseMirror, adds a second layer and paid extensions
that Octant does not need.

## Sheets

Phase 6 built the functions, the grid, validation, formats and the sheet look,
data bars, the styled XLSX, and the sheet checks below, at Canvas schema
version 41 ([Working a sheet](canvas.md#working-a-sheet)), and then a range of
cells in a format of its own at Canvas schema version 55 and share version 37,
tone rules written into the XLSX, and the agent's changes to a sheet's tools
without resending it. Phase 13 built the formula bar's completion,
argument hints, and outlines of the cells a formula reads, and chart from a
selection ([Working a sheet](canvas.md#working-a-sheet)), and then named
ranges, sort and filter views, and summaries, at Canvas schema version 50 and
share version 31.

- **More formula functions.** Pure, deterministic functions from a pinned MIT
  library (formula.js) join the evaluator in `packages/domain`. The host keeps
  its own parser, step and depth caps, error values, and cycle detection. Each
  adopted function is tested against fixed results. A function that reads the
  clock or randomness, or calls `eval` or `Function`, is not adopted.
- **A grid that works like a spreadsheet.** Range selection, a fill handle,
  frozen rows and columns, column resizing, and copy and paste of ranges, built
  on the installed `@tanstack/react-virtual`, which is enough at today's caps.
  Raising those caps is a separate decision, and a grid library (Glide Data
  Grid, MIT) is adopted only if a raised cap cannot be drawn smoothly without
  one.
- **Data validation.** A column may declare a closed list of values or a numeric
  range. A cell offers the list as a menu, and a value outside the rule is
  marked with a warning tone and an accessible label rather than refused, so
  imported data is never lost.
- **Formats and a sheet look.** Columns and cells use the table's existing
  `format` vocabulary for numbers, currency, percentages, and dates. A sheet
  draws its header row, banding, and totals row from the look. _Built:_ a
  cell's format is a range of the sheet in a format of its own, a later range
  winning where two overlap, so a cell's value stays a plain value that every
  formula and export reads unchanged; **Format** sets the selection's.
- **Data bars.** Conditional formatting gains in-cell bars on the sequential
  scale, with the value still written in the cell.
- **Styled XLSX.** The XLSX export writes the faces, fills, number formats, and
  frozen panes, still with no dependency. _Built:_ each tone rule leaves as a
  conditional format whose formula reads it as the grid does, and reopens as
  the rule with its words as written and its id numbered again in order; a
  range's own format leaves as the number format of the cells in it that
  hold numbers and reopens through a hidden name.
- **A formula bar.** The selected cell's formula is edited in a bar with
  function names completed as they are typed, each function's arguments shown,
  and the cells a formula reads outlined.
- **Named ranges, sort, and filter views.** A sheet may name a range, and
  formulas and charts may use the name. Sorting and filtering are view state,
  as they are for tables, and never reorder stored rows. _Built in phase 13:_
  names belong to the spreadsheet and read the same from every sheet, and an
  XLSX file keeps them as defined names. A name holds no dot, so moving a
  formula's references never rewrites part of a name. While a view is on, the
  grid reads and copies but does not edit, because an edit in a sorted or
  filtered grid lands on rows that are not next to each other.
- **Summaries.** A summary table groups a sheet's rows by one or two columns and
  totals, counts, or averages the rest, recomputed by a pure function in
  `packages/domain` whenever the sheet changes. _Built in phase 13:_ up to four
  a sheet, drawn under its tabs with a row over every group, the first column's
  groups in the order they first appear and each one's second-column groups
  within it, a blank group last. A share carries each one as the table the
  host computed. An XLSX file leaves them out, because a workbook would hold
  them as a pivot table.
- **Chart from a selection.** A selected range offers **Chart this**, which adds
  a chart block bound to that range through the existing `sourceSheet`.

_Rationale:_ the following were rejected, because each is copyleft, commercially
licensed, or replaces the block format with its own: HyperFormula (GPLv3 or a
commercial licence), Handsontable and AG Grid Enterprise (commercial), and full
office suites.

## Presentations

**Built in phase 2:** deck craft in `describe`, the slide kit and the kit's
page sections, typed slides in layouts with a title and takeaway (the diagram
family, image, math, map, plan, and rich-text included), builds with
entrances, transitions, the presenter view, Propose a deck's layouts, and
decks on the public link
([Canvas: Slides in a layout](canvas.md#slides-in-a-layout-builds-and-the-presenter-view),
[Canvas visuals: Design frame kit](canvas-visuals.md#design-frame-kit)). Where
it differs from the plan below: shares draw no transition, and carry a
slide's builds from share version 33 (except a table row's, whose rows leave
without their ids), so the share viewer's Present steps through them and the
public link steps through them by its links; the presenter view also runs in a browser, as a pop-up the
presenter moves to the other display; and a typed slide's sheet is laid out at
half the slide's pixels in the app's type scale. Phase 8 built the
PowerPoint export and the deck PDF at one 16:9 page per slide, with
selectable text where print keeps the slide as drawn
([Canvas: Deck blocks](canvas.md#deck-blocks)); the PowerPoint file holds
the deck's slides alone, and the designs a deck does not place stay in the
PNG and PDF forms. The phone steps through a deck's slides as the pictures
the computer draws of them, the PNG export's own, and shows a slide's words
and block where the computer cannot draw
([Canvas: Deck blocks](canvas.md#deck-blocks)). Phase 9 built interactive
slides at Canvas schema version 52 and share version 34
([Canvas: Deck blocks](canvas.md#deck-blocks)). The bridge's `next` and
`previous` followed with no schema change: Present offers each step to the
running page first, the kit answers it for a reveal.js page that does not
listen itself, and a page the presenter clicked into keeps its keys.
Where they differ from the plan below: the host takes a still once the page has run for 800 ms from when its frame loaded, as every picture of a
running design is taken, rather than on a ready message; a slide that runs
script takes no builds, because its page steps through itself. `preview`
warns about a page that still animates under Reduce motion, with no schema
change.

A deck already presents design frames, mockup variants, and data blocks
([Canvas: Deck blocks](canvas.md#deck-blocks)). A beautiful deck also needs the
same rhythm on every slide, layouts that already suit the content, motion that
helps rather than decorates, and a check before it is shown:

- **Deck craft in `describe`.** The deck recipe's guidance becomes the deck
  craft guide that the generator and every agent follow:
  - a story arc of title, agenda, sections, and a closing ask,
  - one idea per slide, with a title that states the takeaway,
  - a layout chosen for the content rather than for variety,
  - data slides that say what the number means,
  - builds only to pace a reveal,
  - detail in notes, not on the slide.
- **A slide kit in the frame kit.** The frame kit in `packages/domain` gains
  slide classes at the 1920x1080 size. `oct-slide` sets the safe margins and a
  12-column grid, plus a fixed pixel type ramp that matches today's `describe`
  guidance (display, a 64 to 96px title, body at or above 32px, caption). Its
  layouts are title, section, statement, agenda, split (text beside a figure),
  full-bleed figure with a caption scrim, big number with its takeaway,
  comparison in two or three columns, and quote. `oct-slide__header` and
  `oct-slide__footer` repeat on every slide, and the host writes the slide's
  position into the page as a token (`--oct-slide-label`), so the footer counts
  slides without script. A slide that uses the kit is a themed frame with the
  sandbox themed frames have (`allow-same-origin` and nothing else).
- **Any block can be a slide, in a layout.** The kinds a deck may show widen to
  the diagram family, image, math, map, plan, and rich-text. A typed slide may
  carry a `title`, a `takeaway`, and one of the kit's layouts, and Present draws
  the block inside that layout with the deck's header and footer. A data slide
  then reads like a designed slide, and its block keeps its one definition.
  **Propose a deck** picks a layout for each slide.
- **Looks.** A deck takes the Canvas's look, including the dark scheme. A deck
  on a dark stage is the most common case that `brand` cannot draw today.
- **Builds.** A slide may list up to 12 anchors in the order they appear:
  `data-octant-id` anchors in a design, or node, series, or row ids in a typed
  block. Present steps through them before it moves to the next slide. Each
  build may name one entrance from a closed set (appear, fade, rise, scale, or
  wipe), drawn as CSS keyframes over the motion tokens. In a design, the host
  sets the step on the themed frame's page root and kit CSS shows what has been
  reached, so the frame still runs nothing. Under Reduce motion, every entrance
  is an appear. Pictures, PDF, PPTX, and shares draw every slide with
  everything shown, and the share viewer steps through builds as Present does.
- **Transitions.** A deck may choose `none` (the default), `fade`, or `push` for
  every slide. Present already keeps a slide's neighbours loaded, so a
  transition animates those layers with the motion tokens and adds no library.
  Reduce motion means `none`. Per-slide effects are left out, because a deck in
  which every slide moves differently looks less finished, not more.
- **Presenter view.** On desktop, Present can send the slides to a second
  display and keep a presenter window with the current slide, the next slide,
  the notes, and an elapsed timer. Notes stay on the host, as today. A remote
  browser keeps today's Notes panel.
- **Interactive slides.** A deck may show a running design's frame, built with
  the library kit, so a slide can hold a 3D scene, a simulation, or a scripted
  animation. `deck-slide-design-refused` is lifted for running frames, and
  nothing else about the running tier changes (_built in phase 9_, except
  where noted): the same page route, ticket,
  sandbox, policy, bridge, and desktop prototype host with no route or
  resolver, and the person's Allow network switch.
  - A running page never starts without Run. A running slide shows its still
    and a **Run** control until the presenter chooses Run, once per time
    Present opens, for the deck's running slides (and only after the same
    notice the Run control gives where a running frame is not
    network-contained, as in a remote browser). After that, Present starts each
    running slide when it becomes current and stops it when Present leaves,
    and its neighbours show its still. Present's bar keeps the visible Running
    label and the host-owned Stop control outside the frame, in fullscreen
    too. This amends threat model rows F6 (a running page starts only on Run)
    and F8 (the Running label and Stop sit in host chrome).
  - The bridge gains one message pair (built, with no schema change). Present
    offers `next` or `previous` to the page on screen, and the page answers
    whether it used the step (to advance an animation, for example) or leaves
    it to Present, which moves the deck when no answer comes within half a
    second. On the desktop the prototype host carries the step to the page's
    preload, which posts it into the page and passes back only the id and the
    answer. A page the presenter clicked into keeps every key, as in Play. The
    bridge still grants no tool, journal, or file capability.
  - Reduce motion reaches the page as `prefers-reduced-motion`, and
    `preview` warns when a page animates anyway (built).
  - The host draws each running slide's still with the `preview` renderer,
    network off, once the page has run for 800 ms from when its frame
    loaded. The still stands in for
    the slide in thumbnails, neighbour layers, exports, the phone, and a share
    until its viewer runs that slide.
  - A running page is drawn offscreen in the prototype host and painted into the
    window, so a spike measures a WebGL scene at 1920x1080 in that path before
    this part is accepted. If it cannot hold a smooth frame rate, the phase
    says what it does instead and does not promise smoothness. _Spike result
    (2026-12-20, Apple M1 Max, WebGL2 through Metal):_ the page drew 30 frames
    a second in every run, and the prototype host sent 16 a second at
    1920x1080 (4 at twice that scale, 30 at 1280x720), held by its 128 MiB a
    second pixel budget rather than by the GPU. Present therefore promises no
    smoothness for a full-slide scene, and the kit's guide tells agents to keep
    what moves small ([threat model F6](../security/canvas-html-frames-threat-model.md)).
- **PowerPoint and PDF export.** The slide-picture `.pptx` export written without a
  dependency, as the `.docx` export is, holds one picture per slide (the
  existing PNG) with the slide's title as the slide title, so its outline and
  screen-reader name stay correct. A picture per slide is enough for the first
  version (maintainer decision, 2026-12-19). _Built in phase 8_
  ([Canvas: Deck blocks](canvas.md#deck-blocks)), labelled "PowerPoint (slide
  pictures, not editable)" with a note on the card and in the file's
  description. The [editable download and folder copy](canvas.md#canvas-export-destinations)
  write native shapes and tables from one supported deck at the selected
  version. They never translate HTML or CSS. The deck's PDF is one 16:9 page
  per slide. All forms leave the notes out.

_Rationale:_ slide frameworks (reveal.js, Slidev, Marp, and similar) were
rejected as the deck format. They own the whole page as Markdown or scripted
HTML, so a deck would lose the references, comments, exports, and offline shares
it gets from blocks. What makes a deck look finished is consistent layout, type,
and motion, which the kit and Present give. What such frameworks add beyond
that comes from interactive slides, one slide at a time, so every other slide
stays static and every running slide has a still. A reveal.js page still works
as a single running design, shown with Play, for a person who brings one.

## Dashboards and charts

Phase 7 built dashboard filters, drilling into a reading, small multiples, and
the chart checks, at Canvas schema version 42
([Canvas: Charts and dashboards](canvas.md#charts-and-dashboards)). A share
starts unfiltered and draws a chart's series together, so it stays at share
version 25. The share viewer's filters followed at share version 38, as the
host works them out, with no Canvas schema change, and so did the chart check
for overlapping callouts. A drill opens under the chart rather than beside
it, so it reads in a narrow dock. A metric or a table reads a sheet, and opens
the rows behind it, from Canvas schema version 56, and a share carries those
rows as values from share version 39. Phase 13 built
charts in a look ([Canvas: Looks](canvas.md#looks)), with no schema change,
the waterfall, bullet, and slope charts at Canvas schema version 48 and
share version 29, and data stories at Canvas schema version 49 and share
version 30. Explorables were built in phase 14.

- **Dashboard filters.** A dashboard whose cells draw from one spreadsheet may
  declare up to three filters over that sheet's columns. Every cell bound to the
  sheet obeys them, the readings tables follow, and a cell that does not draw
  from the sheet says that the filter does not apply to it. Filters are view
  state. A share starts unfiltered. _Built:_ a shared snapshot carries each
  filter's values and which one each charted point holds, worked out by the
  host, so the share viewer filters without reading a sheet; a public link
  carries none, as nothing on it runs.
- **Drill into a reading.** Selecting a bar, a slice, or a cell bound to a sheet
  opens the rows behind it in a side table. This is view state. _Built for a
  metric and a table:_ each reads a sheet through a `sourceSheet` of its own
  (a metric's cell or a total over a range, a table's range) at Canvas schema
  version 56, which the host writes into the block on every save, as a
  chart's is resolved, and Show rows opens the rows its range covers. A
  snapshot carries them as values at share version 39, a public link carries
  none, and `describe` alone teaches the binding.
- **Small multiples.** A line, area, or bar chart may facet by a field into a
  grid of small charts that share their axes, laid out by a pure layout in
  `packages/domain`, so the export draws the same grid.
- **Looks.** Charts take the look's series palette, and the axis, grid, and
  label inks stay as [Canvas visuals](canvas-visuals.md#data-visualisation)
  sets them. _Built in phase 13:_ every surface that draws a chart, the
  exports included, takes the same six series.
- **Three more chart types.** A waterfall for how a total is built up and
  broken down, a bullet chart for a reading against its target and bands, and a
  slope chart for change between two points. Each has a pure layout in
  `packages/domain` and a readings table, as every chart type does. _Built in
  phase 13:_ the three hold their own readings rather than a sheet's, because
  a running total and a target have no column in a range. A waterfall's
  totals are held to the sum of its steps.
- **Data stories.** A document may pin a chart beside its text and step the
  chart through named states (a highlighted series, a zoomed range, a note) as
  the reader scrolls past each paragraph. The host draws the steps from typed
  fields, and print, exports, and shares draw every state in order. _Built in
  phase 13:_ a chart's `story` of 2 to 12 steps on a line, area, scatter,
  bar, or grouped bar chart that holds its own readings. A line under the
  chart says what each step shows, so the state is never carried by colour
  alone, and a public link writes that line under each step.
- **Explorables.** A visualization that needs its own interaction (a simulation,
  a custom D3 graphic) is a running design built with the library kit. It may
  read the Canvas's own sheets and tables, read-only, so it stays in step with
  the numbers. That read is built (phase 14), after its threat model update
  (F25). It is not a request over the bridge: the host writes the values into
  the page when it draws it, from the version the reader may read, so the page
  asks for nothing and the bridge gains no message.

## Diagrams and boards

- **Looks.** A diagram's group and node tones map to the look's roles, as they
  map to theme roles today.
- **Diagrams as slides.** A diagram can be a slide in a layout, and a build can
  reveal its nodes and edges in order, so an architecture is explained one tier
  at a time.

## Design Studio for designs and prototypes

Design Studio edits frames on an artboard with layers, an inspector, fonts,
comments, agent presence, and restore before a turn
([Canvas: Design Studio](canvas.md#design-studio-localbundledgoogle-woff2-typography-and-live-co-editing)).
Phases 11 and 12 built its first two parts, marked below. The aim is one studio where a
person mocks up, designs, and prototypes with agents, from a first sketch to a
clickable app and a handoff to code.

**One studio for every tier**

- **Design and Run.** A running prototype opens in Studio too, with a **Design**
  and **Run** switch. In Design its markup is edited like a static frame, with
  its script kept but not run, in the Studio sandbox (`allow-same-origin` and
  nothing else). Run starts it in the running tier exactly as today. No frame
  ever has both `allow-scripts` and `allow-same-origin`.
- **Pages.** Studio lists a Canvas's designs as pages, each with its own frames,
  and adds a page as a new `design` block. No schema change is needed.
- **Responsive views.** A frame can be shown at several widths side by side. A
  style set while a width is chosen is written as a media rule for that width,
  through the existing `set-style` layer edit.

**Working with agents**

- **Point, select, and prompt.** Several layers or frames, or a region drawn
  with a lasso, can be selected and sent to the agent with a prompt. The person
  can also draw marks (an arrow, a circle, a scribble, a short note) over a
  frame. The marks travel with the prompt as their shapes in frame pixels and
  as the anchors they cover, and they are never saved into the design (built).
  A picture of each marked frame with the marks drawn over it travels with
  them, staged on the owning thread as its composer stages a picture (built).
- **Explore directions in parallel.** **Explore** asks for two to five
  directions, each with its own short brief and its own provider and model from
  the new-thread picker. Each runs as its own thread and writes a named
  direction, the directions show side by side, and the person adopts copy,
  style, layout, or all of one, per element, as directions already allow.
- **Critique.** **Critique** asks the agent to review the rendered frames
  against a fixed rubric (hierarchy, spacing, alignment, contrast, consistency
  with the look, and accessibility) and leave its findings as comments anchored
  to layers, which **Address comments** can then act on.
- **Start from a picture or a page.** A screenshot, a sketch photo, or a
  captured web page (a browser capture, in Work and Code) can be the starting
  point. The agent recreates it as editable layers in the chosen look.

**Building blocks**

- **Components.** A design may define components: markup with named slots,
  placed as instances that name it in a
  `data-octant-component` attribute. Editing a component
  updates every instance, an instance may override slot text and the styles its
  component exposes, and an instance can be detached. The design's own
  components appear in the **Assets** panel, which also makes a layer a
  component, and lists the Project design system's components for the
  agent to build, and `describe` teaches agents to use them (built).
- **Page sections in the kit.** The frame kit gains token-only section patterns
  for pages: hero, feature grid, testimonial, pricing, FAQ, and footer, so a
  landing page starts from the same rhythm a deck does.
- **Icons and images in place.** An **Assets** panel inserts icons from the
  icon set the app already bundles as inline SVG, which a static frame may hold.
  A selected image layer offers **Generate image…** through the thread's image
  generator, and the result is stored as a design asset, as generated images
  already are.
- **Size presets.** Frame presets gain print and social sizes (A4 and Letter
  pages, a square post, a link card, a vertical story) beside the device sizes.

**Prototyping**

- **Interactions without code.** A **Prototype** tab connects a layer to a
  frame. In a static design this writes a fragment link (built, with a frame
  picker). Connecting by dragging a handle on the selected layer to a frame,
  or pressing it and choosing one, is built, and so is a transition's motion
  (cut, fade, or push) on a frame's link and, at Canvas schema version 54, on
  a flow's edge, which Play, the flow's exported site, and the board draw
  ([Canvas: Flow blocks](canvas.md#flow-blocks)). A share drops the motion as
  it drops a deck's transition, so it needs no share version. A design a flow
  places is drawn by that flow and never opens in Studio, so a flow's screens
  are linked on the flow's own board (built): a handle beside each screen is
  dragged to another, or pressed to choose one with Link here, and a chosen
  link takes its motion or is removed, written as the person's document
  revision. Play runs it.
- **React prototypes.** An agent may write a running design as React
  components in JSX, because that is what agents write best. The host turns the
  JSX into plain script with a pinned transform (Sucrase, MIT) when it serves the
  page, and React (MIT) comes from the library kit. The running tier, its
  policy, and its containment are unchanged (built).
- **Preview on a phone.** **Open on phone** sends the prototype to a paired
  phone, or shows a QR code that the phone app reads, using the installed QR
  library. The phone already opens a design page by single-use ticket in its
  sandboxed web view. The QR code of the owning thread's address is built,
  and so is **Continue on phone…**, which offers the design to a phone
  already paired at Full, as Continue on phone offers a thread, with no new
  pairing and no new authority: the phone opens the Canvas through its own
  read.
- **Record a walkthrough.** Play and Run can be recorded to a video file in the
  host's browser with WebCodecs, muxed by a pinned muxer whose licence passes
  the library check, so a prototype can be shown where it cannot run. Built
  ([Canvas: Motion, recording, and the Canvas's own data](canvas.md#motion-recording-and-the-canvass-own-data))
  with the runtime's own media recorder, which writes MP4 or WebM itself, so no
  muxer or other dependency was needed. Run in the desktop app records the
  canvas the desktop paints. Play, and Run in a browser, whose sandboxed frame
  the window cannot read, record the browser's capture of this tab once the
  person picks it in the share prompt, limited to the player with Element
  Capture, or cropped to its box with Region Capture where the browser has
  only that (then what Octant draws over the box can appear too, so its
  tooltips and notices are hidden while it records); only a Chromium-based
  browser, or the desktop app, can limit a recording to the player.
  Elsewhere there is no Record, and a line under the player's bar says why:
  "Recording is off: this browser can't limit a recording to the frame."

**Handing off**

- **Build in Code.** **Build in Code** starts a Code thread in the Canvas's
  Project with the design, its look or design system, and the chosen frames
  attached, so an agent implements it in the Project's own stack under Code's
  ordinary authority.
- **Export (built).** Selected frames export as one PDF or as PNGs, and
  **Copy as PNG** copies one frame. HTML export and **Save mockups as TSX** stay
  as they are. Studio prints the chosen frames as one PDF, a sheet each at its
  own size, and opens Export on them alone: the journaled export names the
  chosen frames on its request, its card, and its record.
- **Brand on running designs** and the **library kit**, as above (built in
  phase 9).

_Rationale:_ every studio capability is either an edit the host already knows
how to journal (layer edits, directions, comments, flows) or a running page
under today's containment. Nothing here gives a frame new authority except the
Canvas's own tables and sheets for explorables and data apps, which the host
writes into the page as frozen values (threat model F25, built in phase 14).

## New artifact kinds

The whiteboard was built in phase 13
([Canvas: Whiteboard block](canvas.md#whiteboard-block)), and so were
pictures on a board, at Canvas schema version 51 and share version 32. A
picture names an image block of the same Canvas, so it keeps that block's
one source, alt text, and authority, and the board only places it. The
board draws the picture alone, so an image with a figure, caption, or badge
stays in the document.

- **Whiteboards.** A freeform board for working ideas out with agents: sticky
  notes, text, shapes, connectors, images, and named sections on an infinite
  canvas, with the same zoom, pan, comments, and move journaling the diagram
  boards have. An agent can add, cluster, and label notes, and turn a section
  into a diagram, a document outline, or a deck. A new `whiteboard` block,
  behind its own Canvas schema version, holds the notes as typed data, so every
  export and share can draw it.
- **Motion.** A short animation (an explainer, a product teaser, an animated
  chart) is a running design with a timeline, built with the animation library
  in the kit, and exported to video by the same recording path as a prototype
  walkthrough. It sits in the library as a video artifact, with its source kept
  so an agent can revise it. Built in phase 14: a running design's `motion`
  gives its length, and Record video records it, in the desktop app and in a
  Chromium-based browser.
- **Data apps.** A prototype that reads the Canvas's own sheets, read-only, so
  a small calculator, planner, or explorer works on the person's real numbers
  without leaving the document. Built in phase 14 as a running design's
  `data`.

## Media and the rest

Image focus and the video poster were built in phase 2
([Canvas: Image block](canvas.md#image-block)); a video's poster moment
stays on the host with its bytes.

- **Image focus.** An image block may name the point that must stay in frame
  and its preferred aspect, so a slide layout or a card crops it with
  `object-position` instead of cutting off what matters.
- **Video poster.** A generated video may name the moment its poster frame is
  taken from, which thumbnails, slides, and exports show.
- **Maps, plans, and math** take the look's faces and roles.

## Where each feature is drawn

These are targets. A phase is finished only when every surface in its row
either draws the feature or draws the named fallback. The share viewer is the
authenticated viewer of a shared snapshot. The public link is drawn by the
public share service without script ([Public links](#public-links)).

| Feature                             | Canvas and Present                      | Phone                                         | Share viewer                                  | Public link                       | HTML export                 | PDF and PNG                 | Word, Excel, PowerPoint              |
| ----------------------------------- | --------------------------------------- | --------------------------------------------- | --------------------------------------------- | --------------------------------- | --------------------------- | --------------------------- | ------------------------------------ |
| Looks and dark scheme               | Yes                                     | Its native blocks take the look's roles       | Yes                                           | Yes, from a per-share stylesheet  | Yes                         | Yes                         | Paper styles and PPTX slide pictures |
| Slide kit and typed slides          | Yes                                     | Pictures the computer draws                   | Yes                                           | Yes, slides linked without script | Yes                         | Yes                         | PPTX shapes, tables or pictures      |
| Builds and transitions              | Yes                                     | Final state                                   | Builds; no transition                         | Builds by links; no transition    | Final state                 | Final state                 | Final state                          |
| Interactive slides                  | After Run, contained                    | Still                                         | Still, or Run where the viewer runs that tier | Still, then Run                   | The running page, sandboxed | Still                       | Still                                |
| Editor engine                       | Yes                                     | Reading only                                  | Reading only                                  | Unchanged                         | Unchanged                   | Unchanged                   | Unchanged                            |
| Figures and footnotes               | Yes                                     | Phase decides: notes after the block at least | Yes                                           | Yes                               | Yes                         | Yes                         | Word footnotes and captions          |
| Sheet validation and look           | Yes                                     | Values and tones                              | Values and tones                              | Values and tones                  | Values and tones            | Yes                         | Excel validation and styles          |
| Dashboard filters, drill            | Yes                                     | No                                            | Starts unfiltered                             | Unfiltered                        | Unfiltered                  | Unfiltered                  | Unfiltered                           |
| Suggestions                         | Yes, until accepted                     | Accepted result only                          | Accepted result only                          | Accepted result only              | Accepted result only        | Accepted result only        | Accepted result only                 |
| Whiteboards                         | Yes                                     | Yes                                           | Yes                                           | Yes, drawn without script         | Yes                         | Yes                         | No                                   |
| Studio components and interactions  | Yes                                     | As drawn frames                               | As drawn frames                               | As drawn frames                   | Yes                         | Yes                         | PPTX pictures                        |
| Flow and frame transitions          | Yes, in Play                            | Cuts                                          | Cuts                                          | Cuts                              | A flow's site alone         | Still                       | Still                                |
| Linking flow screens                | Yes, where editable                     | The links, as drawn                           | The links, as drawn                           | The links, as drawn               | The site's links            | The links, as drawn         | Still                                |
| Recording Play and Run              | Yes; in a browser, a Chromium-based one | No                                            | As in Canvas, where it draws Play or Run      | No                                | No                          | No                          | No                                   |
| React prototypes, motion, data apps | After Run, contained                    | Still                                         | Still, or Run where the viewer runs that tier | Still, then Run                   | The running page, sandboxed | Still; motion also as video | Still                                |
| Generated looks and templates       | Yes                                     | Their artifacts, as above                     | As above                                      | As above                          | As above                    | As above                    | As above                             |

## Rejected

- **A slide framework or office suite as the format**, for the reasons above.
- **Libraries loaded from a CDN or at run time from the network**, because
  every surface must draw offline and nothing may leave the host unasked.
- **Copyleft or commercially licensed libraries** in the app bundle.
- **Translating HTML and CSS into editable PowerPoint shapes**, because
  that would require a second layout engine.
- **Motion by default** and per-slide effects, because calm is the default and
  meaning never rides on motion.
- **A look that restyles the app around the Canvas**, because the look belongs
  to the artifact, not to the person's workspace.

## Phases

Each phase is one PR with its schema and share versions. Each runs its domain,
renderer, export, and visual checks, syncs the share kit, and has the public
share service deployed before a desktop release publishes a new share version,
as [Canvas public links](canvas-public-links.md#the-service) requires. A phase
that changes what people can do links a user guide PR.

1. **Looks (built).** `brand` gains the dark scheme, the bundled faces, and
   chart colours in frames. The six presets, the **Look** menu, the typography ladder,
   looks for maps, plans, math, and diagram tones, looks on the public link, and
   contrast and visual checks across every preset. No new dependency.
2. **Decks and the kit (built).** Deck craft in `describe`, the slide kit, the
   kit's page sections, typed slides in layouts (diagrams included), builds
   with entrances (diagram nodes and edges included), transitions, presenter
   view, image focus, video posters, decks on the public link, and deck and
   diagram checks. No new dependency. Builds in the share viewer and on the
   public link followed at share version 33, and decks on the phone, as the
   pictures the computer draws, with no schema change
   ([Presentations](#presentations)).
3. **Generator and library (built).** Templates, your looks, look files,
   cached and Project faces in a look, the generator dialog with its provider
   picker, authoring guides, reference pictures, and the current Project, the
   Artifacts header's ways in, keeping from a choice, and looks and templates
   from skills ([Look and template generator](#look-and-template-generator)).
   No new dependency.
4. **Documents without a new dependency (built).** The document header,
   figures and cross-references, footnotes, coloured code, reading view, page
   setup, PDF breaks, contents, Word styles, and document checks, at Canvas
   schema version 39 and share version 25. Inline references move to phase 5,
   where `@` is typed in the editor. **Page setup…** in the Canvas tab sets it
   by hand.
5. **The document editor (built).** ProseMirror in `rich-text`, with its
   round-trip acceptance, and inline references to a Canvas or a thread at
   Canvas schema version 40, which a share carries as names at share version 25.
   Moving a block by its grip, and a chart of a sheet or a picture from `/`, are
   built with no schema change. A Project file reference is built at Canvas
   schema version 57, with no share version of its own
   ([Documents](#documents)).
6. **Sheets (built).** formula.js, grid interaction, validation, formats,
   sheet look, data bars, styled XLSX, and sheet checks, at Canvas schema
   version 41. A share leaves validation, banding, and data bars on the host
   and carries totals as a row, so it needs no share version of its own.
   Ranges of cells in a format of their own are built at Canvas schema 55 and
   share version 37, and so are tone rules in the XLSX and the agent's
   `spreadsheetEdits` for a sheet's tools, columns, and names, with no new
   dependency.
7. **Dashboards (built).** Filters, drill, small multiples, and chart checks,
   at Canvas schema version 42; a share leaves filters and small multiples on
   the host, so it needs no share version of its own either. Filters in the
   share viewer are built at share version 38, and the check for overlapping
   labels with no schema change. A drill from a metric or table is built at
   Canvas schema version 56 and share version 39
   ([Dashboards and charts](#dashboards-and-charts)).
8. **PowerPoint export, PDF for every artifact, and selectable PDF frames
   (built).** The deck parts are built: the PowerPoint export of slide
   pictures, the deck PDF at one 16:9 page per slide, and selectable slide text
   where print keeps the slide. PDF for every other artifact is built with no
   Canvas schema change: a sheet prints for paper, a dashboard on one landscape
   page, and a diagram on one page turned to its shape. Selectable text in a
   design's own frames, where print keeps the frame, is built since with no
   schema change; a running frame stays a picture.
9. **The library kit, brand on running designs, and interactive slides
   (built),** including Run on the public link, after the threat model update (the library
   kit, host-written tokens in running pages, and rows F6 and F8) and the WebGL
   spike. The threat model update, the spike, the library kit, brand on
   running designs, and interactive slides are built, the slides at Canvas
   schema 52 and share version 34, with Run on the public link, and so are
   pointing an imported page at the kit's copy and running a kit page on a
   public link, with no schema change, and reveal.js, at Canvas schema 53
   and share version 35, and so are the bridge's `next` and `previous` and
   the `preview` warning for motion under Reduce motion, with no schema
   change, and a script written as JSX on a public link, at share version 36
   with no Canvas schema change.
10. **Creating and editing with agents (in part).** Quick starts in the Create
    Canvas chooser and the Artifacts page's **New** menu, Word, Markdown, and
    PowerPoint imports into a new Canvas, addressing every open comment in one
    turn, comments on several parts, and Copy data and Copy as PNG for tables,
    charts, diagrams, and slides are built, with no Canvas schema change. The
    Markdown import reads with the parser the editor already uses, now a
    direct dependency of the domain. Composer commands are built too, with no
    schema change, and so are actions on a selection. Suggestions are built at
    Canvas schema version 58. Copy as PNG for a design frame is built since, in
    Design Studio.
11. **Design Studio, first part (built).** Design and Run, pages, responsive
    views, point and prompt with marks, parallel directions, critique, starting
    from a picture or page, page sections, icons and generated images in place,
    size presets, fragment links from the Prototype tab, the phone's QR code,
    Build in Code, and one PDF of chosen frames. No new dependency and no schema
    change. A picture of the marks, and PNGs and a PDF of chosen frames
    through the journaled export, are built since, with no schema change.
    Sending a design to a paired phone through Continue on phone is built
    since, with no schema change. Dragging to connect, and transitions on a
    frame's link and on a flow's edge at Canvas schema 54 with no new share
    version, are built since. Linking a flow's screens, on the flow's own
    board rather than in Studio, is built since with no schema change.
12. **Design Studio, second part (built).** Components and instances at Canvas
    schema 43, and React prototypes with their pinned transform at Canvas
    schema 44 and share version 26. New dependencies: React 19.3.1 (MIT) in the
    library kit, with `react-dom` and `scheduler`, and Sucrase 3.35.1 (MIT) in
    the server.
13. **Whiteboards, more charts, data stories, and sheet tools (built).**
    The `whiteboard` block is built, at Canvas schema 45 and share version 27,
    with no new dependency, and so are the formula bar and chart from a
    selection, with no Canvas schema change, and so are charts in a look,
    whose exports take the window's six series, and so are waterfall, bullet,
    and slope charts, at Canvas schema 48 and share version 29, and data
    stories, at Canvas schema 49 and share version 30, and named ranges,
    sort and filter views, and summaries, at Canvas schema 50 and share
    version 31, and pictures on a board, at Canvas schema 51 and share
    version 32.
14. **Motion, recording, explorables, and data apps (built),** after the
    threat model update (F25 and F26). Motion at Canvas schema 46, with no
    share version, and the Canvas's own tables and sheets in a running design
    at Canvas schema 47 and share version 28. No new dependency: recording uses
    the runtime's own media recorder instead of WebCodecs and a muxer, and the
    data is written into the page as values rather than asked for over the
    bridge. The Design Studio finish records Play, and a design run in a
    browser, through the browser's capture of this tab, limited to the player
    with Element Capture or, failing that, Region Capture (F1 and F26
    rewritten), at no schema version.

## Decisions

Maintainer decisions, 2026-12-19:

1. The proposal is accepted as direction.
2. Six presets, with a generator for anything else. No further faces are
   bundled.
3. ProseMirror for the document editor.
4. A PPTX of slide pictures is enough for its first version, and every artifact
   exports to PDF.
5. Interactive slides may run on public links after Run, and public links draw
   looks and decks.
6. The six presets and their working names are approved.
7. Octant should let a person make documents, sheets, presentations, and
   visualizations as an office suite does, and work in Design Studio with
   agents from mockup to prototype.

Maintainer decisions, 2026-12-20:

1. The six preset names are final: Quiet, Editorial, Stage, Technical,
   Studio, and High contrast.
2. Public links serve the bundled faces from the share service: the viewer's
   policy allows fonts from its own origin, and the service ships the four
   font packages the app already bundles.

## Open questions

1. The presets' final token values. Phase 1 ships values that pass the
   checks, drawn in every look's visual check scene, for the maintainer to
   settle from those pictures.
2. Should templates and saved looks travel to other computers through artifact
   replica sync? Phase 3 keeps them on the host.
3. Should reviewers on a public link be able to comment, with their comments
   coming back to the host? That would bring anonymous input into the host, so
   it needs its own rule for identity, limits, and abuse.
4. Should a design-tool file be importable through a connector plugin? That
   needs a network connection and credentials, which the plugin boundary would
   have to govern.
