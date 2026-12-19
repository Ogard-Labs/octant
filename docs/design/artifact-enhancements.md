# Proposal: clean, beautiful, interactive artifacts

**Status: accepted as direction (maintainer, 2026-12-19). Nothing here is
built.** [Canvas](canvas.md), [Canvas visuals](canvas-visuals.md),
[Project design systems](design-systems.md), and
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

| Artifact               | Built today                                                                                                                                                                                                                                          | What holds it back                                                                                                                                                                                                                                       |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Documents              | Headings, safe Markdown `rich-text` with inline editing and an outline, callouts, citations, key-value, tabs and columns, math, and the themed `document`-size design with the frame kit's article styles. Markdown, HTML, Word, and A4 PDF exports. | Editing means editing Markdown. Typed text draws in the app's face and theme. There is no document header, page setup, figure numbering, cross-reference, or footnote. Code excerpts have no syntax colour, although the transcript colours code fences. |
| Sheets                 | Multi-sheet formulas (29 functions, cross-sheet references, cycle and error values), tone-based conditional formatting, charts bound to ranges, CSV, TSV, and XLSX import and export, at 1,000 rows and 10,000 cells a sheet.                        | Few functions. No range selection, fill, frozen rows, or data validation. The grid has no look of its own, and the XLSX export carries values, not styles.                                                                                               |
| Presentations          | A `deck` of 2 to 24 slides that reference design frames, mockup variants, and chart, table, metric, progress, and status blocks. Present with notes and fullscreen, one-click deck proposal, and a PNG or PDF page per slide.                        | Each designed slide is styled by hand. Data slides are bare blocks with no slide layout. There are no builds, transitions, or presenter view. Running frames are refused, `brand` is always light, and the PDF holds slides as pictures.                 |
| Dashboards and charts  | 13 chart types plus treemap, heatmap, bar list, comparison matrix, and metric tiles with sparklines. Reference lines, point notes, log scales, a readings table for every picture, and a `dashboard` grid of referenced blocks.                      | Cells of one dashboard cannot be filtered together, and a reading cannot be drilled into. A chart's look comes only from the workspace theme or a design system.                                                                                         |
| Diagrams and boards    | Node-edge, sequence, state, entity-relationship, swimlane, mind-map, and flow boards with deterministic layouts, comments, and Mermaid-subset import.                                                                                                | A diagram cannot be a slide, and nothing reveals it step by step.                                                                                                                                                                                        |
| Designs and prototypes | Static frames that run nothing, running frames in a contained host, the frame kit, Design Studio, `brand` and Project design systems, bundled and cached fonts, and the person's Allow network switch.                                               | A running page has no libraries unless it inlines them. `brand` is refused on a running design. The kit has no slide or page-section patterns.                                                                                                           |
| Media and the rest     | Images (generated, Project, captured, kept), generated video, maps, plans with a Gantt view, code excerpts, diffs, and choice blocks.                                                                                                                | An image cannot say what must stay in frame when a layout crops it. Code is not coloured.                                                                                                                                                                |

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

A **look** is a preset for the existing `theme: "brand"`
([Canvas: Presentation and schema versions](canvas.md#presentation-and-schema-versions)),
applied to a whole Canvas rather than one design.

- **`brand` gains four things**, each behind a Canvas schema version:
  - `scheme`: `light` (the default, so every brand design drawn today is
    unchanged) or `dark`. A dark brand starts from a neutral dark base for each
    role. It still never reads the workspace theme, so every surface draws it
    identically.
  - `font-*` tokens may name the bundled faces Octant installs into a frame
    itself (Fraunces, Plus Jakarta Sans, Geist, and Geist Mono), ending in a
    generic family so that an export without Octant's fonts falls back.
  - `color-series-1` to `color-series-6`, so a look sets the chart palette as a
    design system already can.
  - A brand may be applied to a running design: the host writes its tokens and
    the frame kit into the running page it serves, which lifts
    `design-brand-refused` for running designs. Today the host writes nothing
    into a running page, so this ships with the library kit in phase 9, after
    the [Canvas HTML frames threat model](../security/canvas-html-frames-threat-model.md)
    is updated for it.
- **Six presets.** Octant ships six looks in `packages/domain`, each with a
  light and a dark scheme, so twelve tested variants. Six covers the range
  people ask for while keeping every preset, in both schemes, drawn across every
  recipe in the visual check. Anything more specific comes from the
  [generator](#look-and-template-generator). The working names and characters,
  all built from the bundled faces:

  | Look          | Faces                                     | Character                                        | Made for                                      |
  | ------------- | ----------------------------------------- | ------------------------------------------------ | --------------------------------------------- |
  | Quiet         | Geist                                     | Neutral greys, one blue accent, close to the app | Specs, reviews, plans, everyday documents     |
  | Editorial     | Fraunces headings, Plus Jakarta Sans body | Warm paper and ink, generous measure             | Articles, briefs, reports, proposals          |
  | Keynote       | Plus Jakarta Sans in heavy weights        | A deep stage, one vivid accent, large type       | Presentations, launches, all-hands            |
  | Technical     | Geist and Geist Mono                      | Cool slate, a teal accent, dense and exact       | Architecture, engineering reviews, dashboards |
  | Studio        | Fraunces display, Geist body              | Soft sand and terracotta, rounded                | Product pitches, design briefs, landing pages |
  | High contrast | Geist                                     | Black and white, 7:1 text, heavy marks           | Projectors, print, accessibility              |

  A test holds every preset in both schemes to text contrast on its background
  and surface (7:1 for High contrast), series contrast against the background,
  distinct status tones, and the 32-token budget.

- **Faces beyond the bundled ones.** No further faces are bundled. A look may
  also name a face from the two font sources designs already have: a Project's
  `.woff2` file, or a Google font the host has already downloaded and cached
  ([Canvas: Design Studio](canvas.md#design-studio-localbundledgoogle-woff2-typography-and-live-co-editing)).
  Where a face cannot travel (a Project file on a public link, an export with no
  fonts), the look's generic family draws instead.
- **Applying a look.** **Look** in the Canvas's More menu lists the presets
  beside the Project's brand kit and design systems. Choosing one journals a
  version that copies its tokens into the Canvas. Every typed block then draws
  in them, through the path a Canvas that carries a design system already uses
  ([Project design systems](design-systems.md#where-it-is-used)), and every
  themed design draws as `brand`. The copy belongs to the document, so changing
  a preset later changes only new artifacts. An agent can name a look when it
  creates a Canvas, and `describe` lists the presets.
- **Without a look**, nothing changes: typed blocks follow the workspace theme or
  the Canvas's design system, and each design keeps its own theme.

_Rationale:_ `brand` is the one theme that draws the same wherever an artifact
is shown. A second theme mechanism for decks or documents would give the same
Canvas two answers to the question of which colour a heading is.

### Look and template generator

People and agents should be able to make a new look or a new template as easily
as they make a Canvas, with whichever provider they prefer.

- **Templates.** A template is a Canvas saved as a starting point: its look, its
  blocks, its slide designs, and their text. **Save as template** in a Canvas's
  More menu adds it to a host-wide template library, and the Create Canvas
  chooser lists **Your templates** beside the recipes. Creating from a template
  copies its blocks and look into a new Canvas, never its comments, versions,
  or thread, and it keeps any outside-content mark the template carries.
  References to Project files and browser captures are left out of a template,
  and the person is told which, because they do not resolve outside their
  Project or thread.
- **Your looks.** A look can be saved on its own to the same host-wide library.
  The **Look** menu lists the presets, your looks, the Project's brand kit, and
  its design systems. A look can be exported and imported as a small JSON file
  that the same policy checks, so a team can pass looks around.
- **The generator.** **New look…** and **New template…** sit in the Look menu,
  the Create Canvas chooser, and the Artifacts library header. The dialog asks
  for:
  - a description ("a dark keynote look for a fintech launch"),
  - optional reference pictures the thread's mode can show (generated images,
    and Project files in Work and Code),
  - what to make: a look, or a document, deck, dashboard, or sheet template,
  - the provider and model, from the same picker a new thread uses. It offers
    only providers that are set up, enabled, and allowed in that mode, and that
    can call tools.

  The generator starts an ordinary thread, in the current Project or as a Chat
  thread, with the chosen provider under that thread's ordinary authority. It
  adds no tool and no authority.

- **Every provider gets the same craft.** The generator's thread is given a
  built-in recipe (`look`, `deck-template`, `document-template`,
  `dashboard-template`, or `sheet-template`), and `describe` for that recipe
  returns the authoring guide:
  - the brand token schema and its rules,
  - contrast, series, and status-tone rules,
  - the six presets as worked examples,
  - the slide kit's classes and layouts,
  - [deck craft](#presentations),
  - the quality checks,
  - a specimen to draw.

  The guide lives in Octant rather than in any provider's prompt, so a look made
  with one provider and a look made with another follow the same rules.

- **The agent draws, checks, and revises.** The agent writes the look into a
  specimen Canvas, drawn in light and in dark:
  - type ramp and palette,
  - a document page,
  - a table, a chart, and metric tiles,
  - title, section, content, big-number, and closing slides.

  Then it calls `preview`, which returns pictures and warnings, and revises
  until the checks pass. A template's specimen is the template itself.

- **Saving is the person's act.** The agent ends by asking, with a choice
  block, whether to save. Only the person's answer, or **Save look** or
  **Save as template** on the specimen, saves to the library. An agent never
  saves to the library on its own, as it never publishes a public link.
- **The same checks admit every look.** A saved, imported, or skill-contributed
  look passes the brand token rule, contrast in both schemes, and the token
  budget. A refusal names the rule it broke, so the agent can fix it.
- **Skills can contribute.** A trusted, enabled skill may contribute looks and
  templates through its existing Canvas contribution. These pass the same
  checks and cannot replace an in-tree preset.

### Public links

The public share service runs no script on its pages, so it draws looks and
decks by its own rule, at a new share version, once the service is deployed:

- **Looks.** A public share carries the Canvas's look tokens, never a Project
  font file. The service checks them with the same token rule and writes them
  into a stylesheet for that share, served from its own origin, so its policy
  (`style-src 'self'`) holds. It serves the bundled faces from its own origin
  too.
- **Decks.** A deck is drawn as a sequence of slides with previous and next
  links and a slide list, each slide a fragment shown with `:target`, so no
  script runs. Builds are drawn in their final state, there are no
  transitions, and notes are never carried, as today.
- **Interactive slides** show their still and a **Run** link, the rule designs
  that run script already follow there.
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
- **Word carries the look.** The `.docx` export writes the look's faces,
  heading colours, and table style into the document's own styles.
- **Every artifact exports to PDF**, in its look:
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
measurements. Each kind gains checks of its own. They are warnings for the agent
to fix and never refusals:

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
visual check draws every recipe in every preset and scheme.

### Motion and interactivity tiers

An artifact uses the lowest tier that delivers the result, as designs already
do:

1. **Static, with CSS.** Entrances on builds and transitions between slides,
   drawn with keyframes over the motion tokens. No script runs.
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

## Documents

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

_Rationale:_ ProseMirror was chosen over Lexical because the stored form is
Markdown and must survive a round trip unchanged. ProseMirror's strict document
schema maps one to one onto the Markdown syntax tree, so the editor and the
reader parse Markdown identically. Lexical's Markdown support is a set of
shortcut transformers, which is weaker for tables and nested lists. ProseMirror
also has a proven binding to Yjs (MIT) if live co-editing of text comes later.
Tiptap, a wrapper over ProseMirror, adds a second layer and paid extensions
that Octant does not need.

## Sheets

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
  draws its header row, banding, and totals row from the look.
- **Data bars.** Conditional formatting gains in-cell bars on the sequential
  scale, with the value still written in the cell.
- **Styled XLSX.** The XLSX export writes the faces, fills, number formats, and
  frozen panes, still with no dependency.

_Rationale:_ the following were rejected, because each is copyleft, commercially
licensed, or replaces the block format with its own: HyperFormula (GPLv3 or a
commercial licence), Handsontable and AG Grid Enterprise (commercial), and full
office suites.

## Presentations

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
  nothing else about the running tier changes: the same page route, ticket,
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
    and F8 (the Running label and Stop sit in host chrome), which this phase
    updates before it is built.
  - The bridge gains one message pair. Present sends `next` or `previous`, and
    the page answers whether it used the step (to advance an animation, for
    example) or leaves it to Present. Pointer input and every other key reach
    the page as they do in Play. The bridge still grants no tool, journal, or
    file capability.
  - Reduce motion reaches the page as `prefers-reduced-motion`, and `preview`
    warns when a page animates anyway.
  - The host draws each running slide's still with the `preview` renderer,
    network off, once the page reports ready or after two seconds. The still
    stands in for the slide in thumbnails, neighbour layers, exports, and any
    share that does not run that tier.
  - A running page is drawn offscreen in the prototype host and painted into the
    window, so a spike measures a WebGL scene at 1920x1080 in that path before
    this part is accepted. If it cannot hold a smooth frame rate, the phase
    says what it does instead and does not promise smoothness.
- **PowerPoint and PDF export.** A `.pptx` export written without a
  dependency, as the `.docx` export is, holds one picture per slide (the
  existing PNG) with the slide's title as the slide title, so its outline and
  screen-reader name stay correct. A picture per slide is enough for the first
  version (maintainer decision, 2026-12-19). Editable text shapes are deferred,
  because translating HTML and CSS into slide shapes would need a second layout
  engine. The deck's PDF is one 16:9 page per slide. Like every export, both
  leave the notes out.

_Rationale:_ slide frameworks (reveal.js, Slidev, Marp, and similar) were
rejected as the deck format. They own the whole page as Markdown or scripted
HTML, so a deck would lose the references, comments, exports, and offline shares
it gets from blocks. What makes a deck look finished is consistent layout, type,
and motion, which the kit and Present give. What such frameworks add beyond
that comes from interactive slides, one slide at a time, so every other slide
stays static and every running slide has a still. A reveal.js page still works
as a single running design, shown with Play, for a person who brings one.

## Dashboards and charts

- **Dashboard filters.** A dashboard whose cells draw from one spreadsheet may
  declare up to three filters over that sheet's columns. Every cell bound to the
  sheet obeys them, the readings tables follow, and a cell that does not draw
  from the sheet says that the filter does not apply to it. Filters are view
  state. A share starts unfiltered.
- **Drill into a reading.** Selecting a bar, a slice, or a cell bound to a sheet
  opens the rows behind it in a side table. This is view state.
- **Small multiples.** A line, area, or bar chart may facet by a field into a
  grid of small charts that share their axes, laid out by a pure layout in
  `packages/domain`, so the export draws the same grid.
- **Looks.** Charts take the look's series palette, and the axis, grid, and
  label inks stay as [Canvas visuals](canvas-visuals.md#data-visualisation)
  sets them.

## Diagrams and boards

- **Looks.** A diagram's group and node tones map to the look's roles, as they
  map to theme roles today.
- **Diagrams as slides.** A diagram can be a slide in a layout, and a build can
  reveal its nodes and edges in order, so an architecture is explained one tier
  at a time.

## Designs and prototypes

- **Page sections in the kit.** The frame kit gains token-only section patterns
  for pages: hero, feature grid, testimonial, pricing, FAQ, and footer. A
  landing page then starts from the same rhythm a deck does.
- **Brand on running designs** and the **library kit**, as above.

## Media and the rest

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

| Feature                       | Canvas and Present   | Phone                                         | Share viewer                                  | Public link                       | HTML export                 | PDF and PNG | Word, Excel, PowerPoint              |
| ----------------------------- | -------------------- | --------------------------------------------- | --------------------------------------------- | --------------------------------- | --------------------------- | ----------- | ------------------------------------ |
| Looks and dark scheme         | Yes                  | Its native blocks take the look's roles       | Yes                                           | Yes, from a per-share stylesheet  | Yes                         | Yes         | Word and Excel styles; PPTX pictures |
| Slide kit and typed slides    | Yes                  | Phase decides: frames or pictures             | Yes                                           | Yes, slides linked without script | Yes                         | Yes         | PPTX pictures                        |
| Builds and transitions        | Yes                  | Final state                                   | Builds; no transition                         | Final state                       | Final state                 | Final state | Final state                          |
| Interactive slides            | After Run, contained | Still                                         | Still, or Run where the viewer runs that tier | Still, then Run                   | The running page, sandboxed | Still       | Still                                |
| Editor engine                 | Yes                  | Reading only                                  | Reading only                                  | Unchanged                         | Unchanged                   | Unchanged   | Unchanged                            |
| Figures and footnotes         | Yes                  | Phase decides: notes after the block at least | Yes                                           | Yes                               | Yes                         | Yes         | Word footnotes and captions          |
| Sheet validation and look     | Yes                  | Values and tones                              | Values and tones                              | Values and tones                  | Values and tones            | Yes         | Excel validation and styles          |
| Dashboard filters, drill      | Yes                  | No                                            | Starts unfiltered                             | Unfiltered                        | Unfiltered                  | Unfiltered  | Unfiltered                           |
| Generated looks and templates | Yes                  | Their artifacts, as above                     | As above                                      | As above                          | As above                    | As above    | As above                             |

## Rejected

- **A slide framework or office suite as the format**, for the reasons above.
- **Libraries loaded from a CDN or at run time from the network**, because
  every surface must draw offline and nothing may leave the host unasked.
- **Copyleft or commercially licensed libraries** in the app bundle.
- **Editable PowerPoint shapes now**, because they need a second layout engine.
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

1. **Looks.** `brand` gains the dark scheme, the bundled and cached faces, and
   series tokens. The six presets, the **Look** menu, the typography ladder,
   looks for maps, plans, math, and diagram tones, looks on the public link, and
   contrast and visual checks across every preset. No new dependency.
2. **Decks and the kit.** Deck craft in `describe`, the slide kit, the kit's
   page sections, typed slides in layouts (diagrams included), builds with
   entrances (diagram nodes and edges included), transitions, presenter view,
   image focus, video posters, decks on the public link, and deck and diagram
   checks. No new dependency.
3. **Generator and library.** Templates, your looks, look files, the generator
   dialog with its provider picker, the generator recipes and authoring guide,
   and skill-contributed looks and templates. No new dependency.
4. **Documents without a new dependency.** The document header, figures and
   cross-references, footnotes, coloured code, reading view, page setup, PDF
   breaks, contents, Word styles, and document checks.
5. **The document editor.** ProseMirror in `rich-text`, with its round-trip
   acceptance.
6. **Sheets.** formula.js, grid interaction, validation, formats, sheet look,
   data bars, styled XLSX, and sheet checks.
7. **Dashboards.** Filters, drill, small multiples, and chart checks.
8. **PowerPoint export, PDF for every artifact, and selectable PDF frames.**
9. **The library kit, brand on running designs, and interactive slides,**
   including Run on the public link, after the threat model update (the library
   kit, host-written tokens in running pages, and rows F6 and F8) and the WebGL
   spike.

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

## Open questions

1. The presets' final names and token values, settled with their pictures in
   phase 1.
2. Should templates and saved looks travel to other computers through artifact
   replica sync, or stay on the host?
