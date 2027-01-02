# Project design systems

A Project's design system is a `DESIGN.md` file in its folder. People and
agents both read it: prose rules for how the product looks, reads, and behaves,
with optional named tokens for colour, type, radii, and spacing. Octant lists
these files, draws them, edits and creates them, gives the governing one to
every folder and checkout turn, and lends its tokens to Canvas: designs draw with
them as a brand and typed blocks (charts, tables, metrics, diagrams) take
their colours from them. A person chooses which design system a Project
follows and can switch a single Canvas to another. This topic owns those
rules. [Canvas](canvas.md#presentation-and-schema-versions)
owns how a brand is drawn in a frame, and [Workspace](workspace.md#navigation-and-projects)
owns where the Project overview shows the panel. Octant's own visual language
is the repository's [DESIGN.md](../../DESIGN.md), which is a design system in
this sense too.

## The file

- **Name and place.** A design system is a regular file named exactly
  `DESIGN.md` in a folder or checkout Project's main folder or one of its extra
  folders. A `DESIGN.md` governs the files under its own folder, and the
  nearest one above a file wins, so a monorepo can keep one per app. A memory
  Project has no folder and keeps using its
  [brand kit](canvas.md#presentation-and-schema-versions).
- **The Project's own.** Which design system speaks for the whole Project is
  the person's choice. Without one (the automatic rule) it is the `DESIGN.md`
  at the top of the main folder, else the only one the Project has. A person
  may instead choose any of its `DESIGN.md` files, found by the search or
  deeper, or turn design systems off (`none`). The choice is a Project setting
  (`designSystem` on a folder or checkout Project: `{ kind: "file", folder, path }`
  or `{ kind: "none" }`, absent for the automatic rule), set with
  `change-project-design-system` and journaled as
  `project.design-system-changed@1`; the domain refuses a folder the Project
  does not lend and any choice for a memory Project. A chosen file that is gone
  leaves the Project with no design system until it is back or another is
  chosen, rather than silently following a different one. A checkout turn maps a
  choice in the main folder onto its worktree, so it reads the same path
  there. Like the brand kit, the choice grants no authority.
- **Front matter.** Tokens go in YAML front matter between `---` lines:
  `name`, `description`, and four groups. `colors` (or `colours`) become
  `color-*` tokens, `typography` (or `fonts`) `font-*`, `radius` (or `radii`,
  `rounded`) `radius-*`, and `spacing` (or `space`) `space-*`. A key is
  slugged (`onPrimary` becomes `color-on-primary`); `chart-1` to `chart-6`
  under `colors` are its chart palette; a typography entry may be a
  family stack or an object naming `fontFamily`; a bare number in a radius or
  spacing scale means pixels. A `components` catalog (each an id, a name, a
  description, up to 8 states, and up to 12 props; up to 32) is read for
  Design Studio. Other keys (motion and so on) stay for people and agents to
  read and are listed as not used by Canvas.
- **Prose.** Everything after the front matter. Its level-two headings are
  shown as the system's sections. A file with no front matter is still a design
  system: turns follow its text, and Canvas draws without tokens from it.
- **Tokens and Canvas.** Each token passes the same rule as a design's own
  brand (`designBrandTokenRefusal`): a colour is a hex value or a colour
  function, a radius or step is a bounded length, and nothing may end its
  declaration or load a resource. A font stack keeps only the system faces,
  Octant's bundled faces (Fraunces, Plus Jakarta Sans, Geist, and Geist Mono,
  drawn from the app's own files), and generic families Canvas can draw, and
  says which faces it left out, because no design loads a web font; a stack
  with none left is refused. A design's own brand, and a look, may also name
  a face it declares in its `fonts`, with the family quoted whole when its
  name needs quotes; a stray quote is refused
  ([Canvas: Looks](canvas.md#looks)). At most 32 tokens are carried, in file order. Every token is reported as `carried`,
  `adjusted` (a font stack shortened), or `refused` with the reason, so the
  person sees exactly what reaches Canvas. The pure reader is
  `readDesignSystem` in `@octant/domain/design-system-policy`; the host parses
  the YAML and never evaluates it.

## Where it is used

- **Folder and checkout turns.** Every turn in a folder or checkout Project with a design
  system carries a standing instruction to follow it for anything a person sees
  (interface code, styles, components, and every Canvas document, deck, design,
  or diagram), to use its tokens rather than invent values, that the nearest
  `DESIGN.md` governs, and to change the file only when asked. The instruction
  lists every other design system by path. The Project's own file follows as
  keyed standing context (`project-design-system`), read from the folder on
  every turn, so a runtime that keeps its own conversation is sent it again only
  when it changed ([Held standing
  context](provider-sessions.md#held-standing-context)). A file longer than
  16,000 characters is cut there with a note to read the rest from the file. A
  checkout turn reads from the folder its runtime works in, so a worktree's own
  `DESIGN.md` is the one it follows. A server Project's folder is on another
  machine, so the host adds nothing and the runtime reads the file there. Octant
  reads it as product context. Each runtime loads its own [Project instruction
  files](provider-runtimes.md) independently.
- **Canvas designs.** `describe` returns `designSystem` (path, name, and tokens
  as `brand`) when the Project's own `DESIGN.md` carries at least one token,
  with guidance to author every design with `theme: "brand"` and those tokens:
  documents, slide decks and the deck block that presents them, websites, app
  screens, UI kits, and flow screens. From Canvas schema version 38 a design
  that runs script takes the brand the same way, and the host writes it into the
  running page ([Canvas: The library kit](canvas.md#the-library-kit)). A design
  keeps its own copy of the tokens, so shares, public links, and exports draw
  them identically.
- **Canvas typed blocks.** A Canvas may follow a design system (`designSystem`
  on its definition: a name, the path a person reads, and the tokens; Canvas
  schema version 28). Its charts, tables, metrics, treemaps, and diagrams then
  draw their series colours from it: `color-chart-1` to `color-chart-6` when the
  file names a chart palette, else its primary colour as series 1 and its
  secondary as series 2, with the theme's own colours for any series it leaves
  unnamed; its primary colour is also the accent (callout edges, diagram
  strokes, and highlighted marks). Status tones (success, warning, danger) and
  text stay the reader's theme, because they are tuned for contrast on the
  reader's light or dark scheme and a brand's usually suit one; colour never
  stands alone, since every mark keeps its dash, shape, or label ([Canvas
  visuals](canvas-visuals.md)). A design system whose tokens name `color-scheme`
  is a [look](canvas.md#looks): its scheme is known and its roles are drawn
  together, so typed blocks take every role it sets, status tones, text, ground,
  and faces included. The renderer writes the colours as custom properties on
  the document (`canvasDesignSystemProperties`, which repeats the brand rule on
  every value) and on a deck's Present view, which opens outside it; the HTML
  file export draws its charts and treemaps with the same palette. A public
  share draws typed blocks as data tables and carries a design system only when
  it is a look, at share version 22 ([Canvas public
  links](canvas-public-links.md)).
- **A Canvas created in the Project follows it.** When an agent creates a Canvas
  in a Project whose own design system carries tokens, the host stamps that
  design system on it; the model never names one. A revision keeps whatever the
  Canvas follows. The Canvas carries its own copy, so a later edit to the file
  changes the Canvas only when someone applies it again.
- **Swapping a Canvas's design system.** An artifact's More menu offers
  **Look…** on its newest version. It lists Octant's looks ([Canvas:
  Looks](canvas.md#looks)) and, for a Canvas that belongs to a Project, the
  Project's design systems (`GET /api/canvas/design-systems`), and switches to
  one or to none (`POST /api/canvas/design-system-apply`, command
  `canvas-design-system-apply` naming a look, a location, or `null`). The host
  reads the chosen file under the Canvas's own Project, never one the window
  names, refuses a file it cannot read as `unavailable`, and journals the switch
  as a new version recorded as the host's person, like a deck proposal: the
  Canvas follows the new design system and every design drawn in a brand is
  redrawn in it, while a design in the workspace theme or its own palette is
  left as made. Switching to none leaves brand designs their brand. The switch
  shows in history, so switching back undoes it. Both routes answer a paired
  device as they do a local window (maintainer decision, 2026-11-12; the server
  refuses unproved devices). A browser the host's own person paired offers the
  switch on a Canvas; any other paired browser does not.
- **Design Studio components.** The Canvas listing of the Project's design
  systems carries the primary system's `components` catalog. Design Studio lists
  it under **Components** in **Assets**. The catalog names components but holds
  no markup, so choosing one asks the owning thread's agent, as the person's
  ordinary message, to define it in the design's own `components` in the
  system's tokens and place one instance after the selected layer ([Canvas:
  Design
  Studio](canvas.md#design-studio-localbundledgoogle-woff2-typography-and-live-co-editing)).
- **Precedence.** A design system with tokens takes the place of the Project's
  brand kit: code and documents then share one palette. A Project whose design
  system carries no tokens, that has none, or that turned them off keeps its
  brand kit as before.

## The Design system panel

The Project overview's Context group has a **Design system** row on folder and checkout Projects. It lists every `DESIGN.md` (name and path, the Project's own
marked), opens one, and draws its colours, type, radii and spacing. It says
which tokens were adjusted, which ones an artifact does not use and why, and
which front-matter keys are left for reading, and lists the sections. It says
which design system the Project follows (or that the chosen file is missing, or
that design systems are off); **Use for this Project** on any other file makes
it the Project's own, **Follow the top-level file** returns to the automatic
rule, and **Turn off design systems** sets `none`. **Edit** opens the file's
text; **Save** writes it only over the exact revision it opened (a SHA-256 of
the text), so a change made meanwhile in an editor or by an agent is refused as
`stale` and the draft is kept with a **Reload from disk**. **Create DESIGN.md**
writes a starter (a palette, three font stacks, radius and spacing scales, and
Principles, Colour, Typography, Layout, Components, and Voice sections) at the
top of the Project or in a named existing folder, and refuses to replace a file
that exists.

## Constraints

- **A local window or a paired device.** `GET /api/design-systems`, `GET
  /api/design-systems/file`, and `POST /api/design-systems/file` answer a window on this host or a device the host's own person paired (maintainer decision, 2026-11-12; built), and refuse every other device session. They read and write the person's folder as their own editor would; a save journals nothing.
  The Project must be one the window's bootstrap lists, and the folder one the
  Project lends.
- **No link is followed.** The search does not descend into a linked
  directory, skips hidden, dependency, and build directories, stops at depth 4,
  4,000 directories per folder, and 64 files, and says when it stopped early.
  A read or write refuses a folder that no longer resolves to itself, any
  linked directory on the way, and a name that is a link or not a regular file.
  Opens use `O_NOFOLLOW` and `O_NONBLOCK`, as the folder status file does.
- **Bounded.** Files over 256 KiB are left to the person's editor. A path must
  be relative, end in `DESIGN.md`, and hold no `.` or `..` segment.
- **The file is the source.** A design system's content is never stored on
  the Project record or journaled, so a clone, an editor, and Octant always
  agree; only the person's choice of which file speaks for the Project is
  journaled. A Canvas keeps the copy it was given, as a design keeps its
  brand.

## Verification

- `packages/domain/src/designSystemPolicy.test.ts`: front matter, token
  mapping, refusals, the 32-token limit, optional bounded `components` catalog
  parsing (up to 32 components, 8 states, 12 props), the primary file, and the
  turn rule.
- `apps/server/src/designSystemRoutes.test.ts`: listing (with a skipped
  dependency tree, and the primary system's component catalog), create, stale saves, linked directories, unlent folders,
  bad paths, memory Projects, and missing capability, on a real folder.
- `apps/server/src/folder/folderTurnService.test.ts` and
  `apps/server/src/checkout/codeOperationRuntime.test.ts`: the keyed context and
  instruction in folder and checkout turns.
- `apps/server/src/canvas/canvasAgentTools.test.ts`: `describe` returns the
  design system and guidance that names every design kind, and a Canvas the
  agent creates carries it.
- `packages/domain/src/canvasDesignSystemPolicy.test.ts`: the series palette
  and accent, unsafe values left out, the version-28 gate, and a switch that
  redraws brand designs, switches to none, and refuses a stale head.
- `apps/server/src/canvasRoutes.test.ts`: the switch reads the file from the
  Canvas's Project, refuses one it cannot read, journals versions, switches to
  a look and back to none, and refuses an unknown look. The rest of the looks'
  checks are listed under [Canvas: Verification](canvas.md#verification).
- `apps/server/src/canvas/artifactDocumentRender.test.ts`: an HTML export
  draws charts in the design system's colours.
- `packages/domain/src/projectPolicy.test.ts`,
  `apps/server/src/projectService.test.ts`, and
  `apps/server/src/designSystemRoutes.test.ts`: the Project choice, its
  journaling, refusals, a missing chosen file, and `none`.
- `apps/web/src/canvas/CanvasDesignSystemPanel.test.tsx`: the document's
  colours and the Canvas switch.
- `apps/web/src/projects/ProjectDesignSystemSection.test.tsx`: list, drawn
  tokens, saves over the opened revision, a stale save keeps the draft,
  create, and swapping the Project's design system.

## Brand kits and design systems

Any Project may hold a **brand kit**: named colour, font, radius, and spacing
tokens that designs draw with under the Canvas `brand` theme. It lives on the
Project record as `brandKit`, is set by `change-project-brand-kit`, and is
journaled as `project.brand-kit-changed@1`; absent means no kit. The domain
validates every value with the same rule a design's own brand passes
(`designBrandTokenRefusal`), so nothing a kit holds can end a stylesheet
declaration or load a resource. A kit carries no filesystem, shell, or provider
authority, so memory Projects hold one too. See [Canvas](canvas.md) for how
it reaches an agent and a frame.

A folder or checkout Project's **design system** is a `DESIGN.md` in its folder,
whose content is read from the file and never stored on the record or
journaled. Which file speaks for the Project (or none) is the person's choice,
kept on the record as `designSystem` and journaled as
`project.design-system-changed@1`; without one, the top-level file does. Every
folder and checkout turn is told to follow it and carries the Project's own file as
keyed standing context; Canvas designs draw with its tokens, which take the
place of the brand kit when present, and a Canvas that follows it (Canvas
schema version 28) draws its typed blocks' colours from it. A local window or a device the host's own person paired lists, reads, creates, or saves one (maintainer decision, 2026-11-12), a save replaces only the revision it was opened at, and no read or
write follows a link. See [Project design systems](#project-design-systems) for this product context and [Repository lessons](octant-instructions.md#repository-lessons) for reviewed edits to instruction files.
