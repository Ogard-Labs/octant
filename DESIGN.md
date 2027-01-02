# Octant design system

How Octant looks and reads on the desktop, the web and the phone, in the guide and on the website. Everything down to [Foundations](#foundations) is the direction. It fits in the first 16,000 characters, because that is how much of this file an agent's turn carries. Keep it so.

The [design index](docs/design/README.md) names the file that owns each screen. Values live in the stylesheets and are listed in [Design tokens](docs/design/design-tokens.md). This file names a token and says what it is for.

## What binds

Every sentence about how the app looks is one of four things.

1. **What always stays** (maintainer, 2026-12-30).
   - The sidebar, with activity status and grouping, the Project tree and the saved Project views. It opens on Activity.
   - The rail of icons, where Projects are pinned.
   - A clean, calm, consistent and beautiful interface, with dithered backgrounds and see-through effects, and nothing careless in it, callouts least of all.
2. **[Principles](#principles) and [floors](#floors)** bind every screen.
3. **What is decided** is what the maintainer has chosen so far. It stands under [Decided](#decided) or carries a date in the text. Everyday work keeps the wish, so that the app stays one thing. A [design round](CONTRIBUTING.md#design-rounds) may replace any of it, the cards above the message box included. It says which, shows before and after, and the maintainer chooses.
4. **Everything else describes today.** A description never refuses a change and never settles a complaint. The pull request that changes the screen corrects or deletes it.

A sentence that is not clearly 1, 2 or 3 is 4. In a dated sentence only the wish counts, not the numbers or the drawing around it.

No framework, library or way of drawing is fixed either. A design round may propose another one, or a rewrite, and says what it costs and what was measured.

When rules collide, permission and data win, then the floors, then what always stays, then the principle with the lowest number. The change says which rule gave way.

This covers look, layout, order and words. What someone may do, what a person is told before they allow something, keyboard focus, privacy, money, stored data, what is fetched, and when something starts or stops keep their own rules, also where one sentence holds both. When it is unclear whether a rule is about the look, it stands.

## What the app is for

One person directs many agents. Every screen helps them answer at least one of five questions. What answers none of them stands one step away, or goes.

1. Who needs me?
2. What am I saying yes to?
3. What came out, and does it hold?
4. What may the agents do now?
5. What do I start, or go on with?

## Principles

Each has a test that anyone can do on a picture of the screen.

1. **Who needs me comes first.** What cannot go on without the person is visible from every page, says in its own words what it needs, and is answered as near as is safe. What asks comes first, then what failed. After that each place keeps its decided order.
   _Test:_ after five seconds, can you say which thread to open first, and why?
2. **A request carries its own decision.** It says what kind of act it is, what follows, why the agent wants it and whether it can be undone, as far as Octant knows. What Octant does not know, it says it does not know. There is at most one main answer.
   _Test:_ put the card for a test run beside the card for a deletion. Can you mix them up?
3. **The result comes before the story of how it was made.** A finished turn shows what came out and its proof. The work is folded where it happened. What is unsure or unchecked is said.
   _Test:_ can you read what was done, checked and not proven without opening anything?
4. **Trust is said in words, in one place.** What an agent may do now reads as one true sentence. A risky state looks different and a safe one is quiet. What the person has allowed can be seen, and taken back, where it applies.
   _Test:_ can a stranger say what this agent may do without asking?
5. **One question, one main action.** A rule may say which question a screen answers, and may cap how much it shows. It does not list the parts. Only what the person needs in order to allow, trust or not lose something may be demanded. A new feature joins a place that exists.
   _Test:_ do two people point at the same spot when asked what matters most here?
6. **What matters most is seen first.** Size, weight and space come before colour, and colour before lines and boxes. One thing is strongest in each group. Colour always comes with a word or a shape, and a hue means one thing.
   _Test:_ blur the picture. Is the most important thing still what you see first?
7. **What I am about to press stays put, and what I work on gets the room.** Nothing that arrives by itself moves a target or the text being read. What the person opens takes free space before it covers anything. A popup opens at its final size and keeps it.
   _Test:_ is there empty space beside something that is squeezed, cut or covered?
8. **One meaning, one look.** The same thing has the same words, mark, colour and answers everywhere. Things that do different jobs may be laid out differently.
   _Test:_ take the same thread from the sidebar, Home and Inbox. Do they say the same?
9. **Fast hands, familiar ways.** What is done many times a day has a key, answers at once and has a way back. Octant keeps the conventions people bring from other tools and needs a reason to leave them.
   _Test:_ can the day's main round (find, read, answer, go on) be done without the pointer?
10. **Calm, with a face of its own.** Quiet at rest and strong where it matters. Dither and see-through grounds are its texture, and everything else that is drawn carries a meaning.
    _Test:_ with the name hidden, would you know this is Octant, and want to look at it all day?

## Floors

These are never traded for looks, in a trial or anywhere else.

- Text keeps 4.5:1 and marks 3:1 on every material. Focus is always visible. A target is at least 24px, and 44px under a finger.
- Everything works with the keyboard and a screen reader. Reduced motion, reduced transparency, increased contrast and forced colours hold.
- Nothing the person must read is cut without a way to the whole, covered, or reached by scrolling the window sideways.
- Words are honest: no invented data, and no claim the host cannot back.
- A request for permission always shows who asks, what for and how long the answer holds, and the host enforces it. An answer never covers text the person could not read. No permission is given by typing or by Enter, and a new request never takes the keyboard.
- When the person does something in Octant that can be undone, Undo is offered. When it destroys work and cannot be undone, Octant asks once. What an agent may do without asking is set by its access level, not by this floor.

## The look

Calm, clean and consistent, with depth from tone, light and texture instead of boxes.

- **An app, not a page** (maintainer request, 2026-12-31). Panes fill the window from edge to edge, and their tone tells them apart. No page stands inside the page: no centred column with empty margins, no card floating on a ground, no box round a box. Names are small and the content is large. A popup is a small panel with its title, its content and its answers on one bar.
- **Few borders** (maintainer request, 2026-12-31). Room and a step of tone part things. A line stands where two threads or two tools touch, and where a person asked for more contrast. A box is for what can be acted on or lifted out: a request, a result, a menu. What is read stands straight on the ground.
- **Polished glass, and the background shines through** (maintainer requests, 2026-12-31, 2027-01-02). A picture lies behind the whole window, sharp where nothing is written and soft behind what is read. The panels beside the page, the message box, its cards, menus and dialogs are glass, dense enough that the words hold their floor over anything.
- **Dither is Octant's texture.** Backgrounds, empty pages, thumbnails, the fill of a chart and the mark of work under way may be drawn in dots or dithered cells. It never runs under text or fills a hole in a layout, and holds still under reduced motion.
- **One warm colour.** Ember, a warm orange, says that something waits for the person, and marks the answer that lets it go on. Red says that it failed, and a calm blue that it is at work. A Project, a type of file and a provider's logo have colours of their own (2026-12-31). Everything else is ink, what is chosen and the one thing to press included. A person who wants another accent picks one (2026-12-30).
- **One quiet line for each fact.** A tool call, a commit, a check and a setting are lines on one grid: mark, name, fact at the end. More opens on demand.
- **A callout is the last resort.** Say it first where it belongs: under the field, on the row, or in the pill above the message box. A callout that is still needed says one thing in one sentence, with at most one action, on a neutral ground. It has no tinted fill, no colour rail and no large icon. It leaves when it is dealt with.
- **Nothing careless.** Look at each changed screen at full size, in dark and in light, and remove an edge that misses the edge beside it, a box round a single line, a count of zero, a state said twice, a name cut where there is room, a gap left by something hidden, two controls for one thing, a control that moves when pointed at, and a decoration with no job.
  _Test:_ point at any element. What is it for, and which line does it stand on?

## Decided

Where everyday work starts from. Each file that owns a screen marks its own.

- **The sidebar** opens on one list: the person's groups, the pinned threads, then the rest, with Working, Snoozed and Settled docked at the foot. Search, the list's menu and New thread are one plain row over it (maintainer request, 2026-12-31). Its views are Activity, Projects and Groups, and saved Project views have a row of their own. A thread's row says its Project and state, its title, then its computer and linked work, and says the state once (2026-12-26 to 2026-12-28).
- **The window.** The rail and the list share one ground, and nothing draws a frame round the page (2026-12-03, 2026-12-10). Settings is a page beside them (2026-12-23), and the list of its pages stands where the threads do (2026-12-30), with the open page's parts under it (maintainer request, 2027-01-01). Environment floats unless it is pinned (2026-12-27), and holds the thread's pull requests, issues and agents, now and before (maintainer request, 2026-12-31).
- **Starting.** There is one Home, which is read and not written in. New thread is a blank page whose box holds only what the message needs (2026-12-27).
- **Answering.** Every card that asks looks the same and comes out of the message box as its drawer, a little narrower than the box, and none is filled with a colour (2026-12-03, 2026-12-08, 2026-12-27, 2026-12-31). One button denies, with an optional reason (2026-12-30).
- **Reading.** Tool calls stand where they happened (2026-12-29). What the thread has in hand is a row of pills above the box (2026-12-26). Suggestions stand only there, and are answered with New thread, Do it here or Skip (2026-12-27).
- **Pages** fill their pane. A page's name, its state, search, one Filter and its actions stand in the window's own row, and one line at its foot says how things stand (2026-12-23, 2026-12-31). What a row offers shows under the pointer or the keyboard (2026-12-27). The app's notices stand in one stack at the top centre (2026-12-10).
- **The look.** Glass is one slider, and the scenery is one of twelve pictures drawn in dots, with a strength (2026-12-30, 2027-01-01, 2027-01-02). It lies behind the whole window from the start (2026-12-27, 2026-12-31). One table gives every state its word, mark and colour (2026-12-23). Only the primary button is filled with the accent, and the icons are Octicons (2026-12-26). Cards are flat unless the person picks another depth (2026-12-23).

## Voice and words

The same words, face and hierarchy travel to every surface. Sentence case everywhere. Product nouns keep their capital: Project, Environment, Agents, Automations. A note or a row's description is one sentence, and an empty state's title has no closing period. Numbers use English separators ("1,024", "4.1k"). A spelled weekday or month is in English, with day, month and clock in the order of the computer's region. The phone writes both in its language.

**One name for one thing** (maintainer decisions, 2026-12-28 and 2026-12-29).

| Say                                                                                                                    | Never                                        |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `this computer`, or `this Mac` when the host reports macOS; `that computer` or `paired computer` from a paired browser | host, machine, server                        |
| `thread`                                                                                                               | task                                         |
| `artifact`                                                                                                             | Canvas                                       |
| `Agents`, for the agents a thread starts                                                                               | subagents, helpers, child agents, child runs |
| `Automations`                                                                                                          | routines                                     |
| choose a thread, stop using it                                                                                         | target, designate                            |

Some words keep a meaning of their own: network hosts and SSH aliases, cloud machines, and remote, local dev, MCP, language and model API servers; side tasks, an agent's Tasks list, To-dos and background tasks; a coordinator's workers and test workers. What an agent may do without asking is its `access`: Plan, Ask first, Accept edits, Auto or Full access. Say `checkout`, `worktree`, `base branch` and `Environment` as they are.

**Plain words** (maintainer request, 2026-11-25). A sentence says what the person is waiting for, what happened, or what to do next, in the words they use for it. It never names the mechanism or a type from the code. A loading state is its title alone ("Loading workspace"), unless a line under it says what the title cannot, such as what to do with a draft while the window reconnects.

**Failure words.** "Couldn't <verb> <object>", naming the thing as the page names it, then the reason the person can use. Where asking again is the remedy, the button says **Retry** and the words leave it out. A host message written for an agent is never shown as it is.

**One thread list.** Say **New thread**, the title and the Project wherever someone starts, finds, moves or resumes a thread. Show the folder, checkout or permission that matters to a decision. Use [the scoped labels](docs/design/thread-lifecycle.md#one-thread-and-its-bindings) when a setting covers only some threads.

## Building a screen

Feature code imports the adapters in `apps/web/src/ui/base`, never `ui/shadcn` or `@base-ui/react`. A recipe paints and a feature positions. A colour, size, corner, duration or layer is a token, never a number of its own. A control has one shape, one state look and one keyboard model, and lives in one place. Look in the component gallery (`apps/web/component-gallery.html`) before you draw something new. Avoid dashboard walls, neon developer styling, permanent controls that are seldom used, oversized setup cards and invented data.

## Foundations

The material the look is made of. A design round may change every value here. The tokens then change in one place, and the app follows.

- **Fills are flat.** Nothing on a page has a gradient, a sheen or a shadow, unless the person picks another [depth](#depth).
- **The window is two grounds** side by side, the sidebar's a step darker than the page's in both themes, and that step is all that parts them ([Window frame](#window-frame)).
- **Corners are on one scale:** a control 6, a container 8, a floating surface 12, a dialog and the message box 14. A corner inside another is concentric.
- **Only what floats, and the message box, casts a shadow.**
- **When a material cannot hold the text's floor, the surface goes denser.** The text is never made fainter.

### Colour roles and surfaces

Roles are defined in `packages/theme/src/tokens.ts`, mirrored by the fallback in `apps/web/src/styles.css`, and painted as the theme wrote them, whatever Glass is (maintainer decision, 2026-12-26). Only two things move: the sidebar is kept visibly darker than the page, and a text role too faint for its surface is lifted until it reads. A colour the person set is painted as they set it.

| Role                                   | Variable                                                | Use                                                                                                                                                        |
| -------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Page                                   | `--octant-workspace`                                    | What is read and worked in                                                                                                                                 |
| Sidebar                                | `--octant-sidebar`                                      | The ground under the rail and the thread list                                                                                                              |
| Floating                               | `--octant-floating`                                     | An explicit colour for menus and dialogs                                                                                                                   |
| Control, hover, pressed                | `--octant-control`, `-hover`, `-pressed`                | Quiet control fill and its two steps                                                                                                                       |
| Border, strong border, strong divider  | `--octant-border`, `-strong`, `--octant-divider-strong` | An unchecked box, and in increased contrast the edge of a button and a field                                                                               |
| Strong text                            | `--octant-text-strong`                                  | Titles, the open tab, the selected row, a figure. Every wash is mixed from it                                                                              |
| Primary text                           | `--octant-text-primary`                                 | Reading text, row labels, menu options                                                                                                                     |
| Secondary text                         | `--octant-text-secondary`                               | Details, a resting tab, an idle thread's title                                                                                                             |
| Muted text                             | `--octant-text-muted`                                   | Meta lines, times, counts, icons at rest                                                                                                                   |
| Faint text                             | `--octant-text-faint`                                   | Disabled text alone. It carries no contrast promise                                                                                                        |
| Accent, accent text, accent foreground | `--octant-accent`, `-text`, `-foreground`               | The primary button, a switch or a box that is on, an unread mark. Of the buttons, only the primary one is filled with it (maintainer decision, 2026-12-26) |
| Selection                              | `--octant-selection`                                    | The row the pointer or keyboard is on in a scrolling picker                                                                                                |
| Scrim                                  | `--octant-scrim`                                        | The dimming behind a dialog                                                                                                                                |

**Five quiet inks** (maintainer decisions, 2026-12-04 and 2026-12-27). Most text is quiet and few things are strong. Among text, medium weight belongs to the strong ink and to a sidebar row's state word. Secondary stands well off muted, so a title and the line under it are never one step (maintainer decision, 2026-12-10). The phone, exported files and the terminal UI take the same steps.

**Surfaces** are steps of one ladder in the theme's own hue: the page, a card (`--octant-card-surface`), a float (`--octant-float`) and a control. The message box, the pills over it and the cards that ask share one tint (`--oct-composer-tint`) under one glass. A well (`--octant-well`) is recessed, for a command or a sample. What sits on a float takes its fills from the float (`--octant-float-control` and its steps), so a pointed-at row is a lift and not a dent.

**Washes** are a share of the ink, so they land at one weight on any fill and on glass.

| Token                            | Use                                                 |
| -------------------------------- | --------------------------------------------------- |
| `--oct-wash-hover`               | A row that is pointed at                            |
| `--oct-wash-selected`            | The row a list is showing, the rail's current place |
| `--oct-wash-pressed`             | A row under a pointer held down                     |
| `--oct-fill-4` to `--oct-fill-1` | Tile faces, chips, a count, from quiet to strong    |
| `--oct-fg-soft`                  | A chip at rest                                      |

**States.** A state's word, glyph and tone come from one table for a thread, a turn, an agent, a worker, a workflow run and an automation run (`statusPresentation.ts` and `workPresentation.ts` in the theme package; maintainer decision, 2026-12-23). No surface keeps a word, a glyph or an ink of its own for a state.

| Word              | Means                                                                                                               | Tone        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------- | ----------- |
| Needs you         | It waits on the person. The one word for it wherever something says how it stands (maintainer decision, 2026-12-27) | Held        |
| Input, Permission | The kind of request, where Needs you is said already                                                                | Held        |
| Limited           | A provider's usage limit holds it                                                                                   | Held        |
| Working           | A turn or a run is under way. Never Running or In progress                                                          | In progress |
| Finished          | It came to an end. [What it means for a thread](docs/design/workspace.md#what-finished-means) depends on the list   | Positive    |
| Settled           | Put aside until something happens in it. Said of a thread, never of a run                                           | Positive    |
| Waiting           | On something that is not the person                                                                                 | Neutral     |
| Paused            | Stopped before it was finished, with nothing under way                                                              | Neutral     |
| Failed            | It stopped on an error                                                                                              | Negative    |

- **A state's mark is dots**, on a grid of three by three, each state its own pattern (maintainer decision, 2026-12-30). What needs the person is the full square, whatever they are asked for. Work under way is a ring that goes round. A finished task and a passed test have the same dots wherever they are listed. What a request asks for, and the state of a pull request or an issue, keep their icons.
- Held is ember, positive is green, negative is red, in progress is one calm blue, and neutral is ink. A run adds Queued, Starting, Interrupted, Cancelled, Stopped and Skipped, and a worker adds Idle and In review.
- The word takes the tone's colour only for what waits on the person or went wrong. Elsewhere the glyph carries it. A sidebar row also says Working and its time in the blue, since that list is what a person looks down to see what runs (maintainer request, 2026-12-31). A row under a heading that names the state draws neither (maintainer decision, 2026-12-27).
- Ember is the held tone and nothing else: never work under way, a changed file or a favourite. A plan that is nearly used up is held, since the person has to choose something else. No card, notice, chip or border is ember (maintainer decisions, 2026-12-07 and 2026-12-08). Two controls wear it: **Needs you** in a thread's header (maintainer decision, 2026-12-27), and the one answer that lets a request go on.
- A page that waits or failed draws its mark in neutral ink, whatever went wrong. An empty one has no mark.
- Lists that are cut into groups draw them in one order: Needs you, Working, Finished, Waiting, Paused, Settled. An empty group is left out, and its heading says once what its items share.

**Pull requests and issues** take the host's own state colours (`--oct-pr-*`), so a state reads as it does there. The colour is for the state alone. Checks and reviews have marks of their own. Additions are green and deletions red, with their signs.

**Palette.** Eight hues (`--octant-palette-*`) name Projects, kinds of artifact and types of file, always beside a word or a shape (maintainer decision, 2026-12-10). A file's mark has its type's own shape and hue wherever files are listed, and a folder in a tree has only its arrow (maintainer request, 2026-12-31). A provider's logo has its owner's colour, or the ink where it is black or white by design (maintainer request, 2026-12-31). At the end of a row it steps back, so an orange logo never reads as a thread that waits. In a chart where several providers stand in one bar each has a hue, an ink logo's too (maintainer request, 2026-11-16). A meter is ink, whoever's limit it measures. Chart colours are in [Canvas visuals](docs/design/canvas-visuals.md).

**Code** has one set of colours wherever it is read: a file, a change, a reply and an artifact (maintainer decision, 2026-12-30). The language's own words, its text, what is named and plain values have a quiet hue each, a comment steps back, and the rest is the text's ink. Every hue reads as text on the page and on an added or a removed line (`packages/theme/src/editorColors.ts`).

**Mono and custom themes.** Style is Colour or Mono. Colour starts with an ink accent. Mono makes what waits and what is under way ink as well, and keeps the colours of what finished, failed and changed. It is a swatch among the accents (maintainer request, 2026-11-29). A custom theme overrides only roles that pass their contrast check, and everything above is computed from the roles, so a theme never writes a derived colour.

**A search hit** has one fixed pair of yellows (`--oct-hit`, `--oct-hit-current`), shared by every search. On a dark page the first is a wash, and the words on the second take the page's dark ink.

### Translucency

One **Glass** slider, from none to the thinnest coat the words on it can stand, and a **Glass area**: the sidebar or the whole window (maintainer decisions, 2026-12-07 and 2026-12-30). With scenery behind the whole window the same slider says how much of it shows through the panels beside the page, left and right (maintainer request, 2027-01-02). The page draws that glass, in a browser too. What follows about the host and its material is glass over the desktop.

- **The host decides whether it is on.** It is off under Reduce transparency, high contrast and thermal pressure, on a system without the material and in a browser. Settings then says why, in one sentence. The renderer thins its ground only on the host's word (`html[data-octant-host-vibrancy="active"]`), so an unpainted window never shows. The host follows those system settings as they change.
- **The material is the platform's own:** Liquid Glass on macOS 26 and later through Octant's own module with public AppKit alone, the older sidebar material before that, and Mica on Windows 11 (maintainer decisions, 2026-11-28). A Mac window whose glass module cannot be loaded or attached keeps the older sidebar material. A system without one gets an opaque window and no imitation.
- **Two colours at one density.** The window paints its two grounds once each, on the shell, and nothing inside paints a further coat (maintainer decision, 2026-12-23). Light lets less through than dark (maintainer decision, 2026-12-29), and the default is dense enough that the apps behind do not read through (maintainer request, 2026-11-15).
- **The floor is set for the worst desktop:** white behind a dark theme and black behind a light one. Under glass the two quiet inks lift together, as far as the density needs, and stay a step apart (maintainer decision, 2026-12-10).
- **Text keeps a calm ground.** What is read stands on a sheet: the page's colour, thin, over the picture out of focus. It has no plate and no edge (maintainer requests, 2026-12-07 and 2026-12-31). A panel beside the page has a thinner sheet, and its quiet and coloured words are lifted to read there. A picture behind the whole window stands in the desktop's place, so a window shows one of them and never both.
- **What floats, and a thread's foot, is polished glass,** in the desktop app and in a browser alike (maintainer request, 2026-12-31). About half of it is fill, and half is what lies behind it, out of focus. It has one edge of light inside its shape and one soft drop, with no ring round it and no lit line at its top (maintainer request, 2026-12-09). A dialog and a sheet have a fuller fill, since the window behind them is dimmed.
- **The words hold over the worst page.** The blur cuts what is behind it off at a brightest tone in dark and a darkest one in light, so a white or a black photo leaves the words readable, and a contract test holds the quiet ink at 4.5:1 there. In a window that is glass itself the fills are fuller and a sheet is solid. Where the blur cannot be drawn, and for a float opened from a float, the fill is solid. Reduced transparency and increased contrast make every surface opaque. Forced colours draw system colours and a plain edge.

Zen's windows, bars and sheets wear the floats' glass. Its always dark theme is in [Workspace: Zen](docs/design/workspace-presentation.md#zen).

### Type

The platform's own face for the interface, and Geist Mono for code, paths and identifiers. Sizes follow the interface size the person chose and land on whole pixels.

| Role          | Recipe                                             | Where                                               |
| ------------- | -------------------------------------------------- | --------------------------------------------------- |
| Hero          | `oct-title--hero`                                  | New thread's question                               |
| Page title    | `oct-page-title`                                   | A page's name, in the window's row                  |
| Subject       | `oct-subject-title`                                | What a reader has open: a request, an issue, a note |
| Dialog title  | `.octant-dialog__title`                            | A dialog                                            |
| Section label | `oct-section-label`                                | A heading inside a card                             |
| Section head  | `--oct-type-section-head`                          | A group of rows in chrome                           |
| Row label     | `oct-row-label`, `oct-nav-name`, `oct-menu-option` | A row, a setting, a menu option                     |
| Detail        | `oct-row-detail`                                   | The line that explains a row                        |
| Meta          | `oct-meta`, `oct-meta--mono`                       | A time, a count, an identifier                      |
| Activity line | `oct-activity-line`                                | A tool's or a step's line in a thread               |
| Reply text    | the transcript size                                | A conversation. The person picks its size and width |

- Three weights: regular for reading and names, medium for a control's label and the strong ink's titles, strong for headings. Only New thread's question is heavier.
- Text keeps the face's own tracking. Only display sizes are tightened (maintainer decision, 2026-12-02).
- Text is smoothed on a dense display and left to the system on a standard one, where smoothing breaks its strokes (maintainer decision, 2026-12-26).
- A title is never the size and weight of the text it heads. Figures that change or stand in a column are tabular. Nothing essential is under 12px at the default size.
- A feature reads a type token and never computes a size.
- A clock time is written through `theme/timestampFormat.ts`, which follows the person's 12 or 24-hour setting, in the region's short form ("9:05 AM", "09:05").

**Window manners.** Chrome text does not select, controls keep the arrow and only a link shows the hand, nothing in chrome underlines when pointed at, and icons do not drag. What is read can still be selected and copied. A desktop window that is not in front steps its toolbar and its accent back at once and moves nothing. The desktop host says which window is in front, since a page loses its focus to a Browser page in the same window, and a browser tab is never stepped back.

### Spacing

A 4px scale, `--oct-space-1` to `--oct-space-12`. One and two pixels are for hairlines and optical nudges alone.

### Radii

| Token               | Use                                                                       |
| ------------------- | ------------------------------------------------------------------------- |
| `--oct-radius-sm`   | A button, a field, a row, a chip                                          |
| `--oct-radius-md`   | A container in a pane or a card: a well, a message, a picture             |
| `--oct-radius-lg`   | A card, and what floats: a menu, a popover, a notice, the palette         |
| `--oct-radius-xl`   | A dialog, and the message box with its drawer                             |
| `--oct-radius-pill` | What is round by nature: a switch, an avatar, a count beside a tab, a dot |

A part inside a control takes the control's radius less the padding between them. The window's panes, and all that is a full-length part of one, are square.

### Heights

Controls are drawn at 20, 24, 28 or 32px, and 28 is the default: a button, a field, a dialog's answer and a menu row. A 20px one keeps a target of 24px. Settings' controls are 32, and a tool's bar is 36. Every header on the stage is `--oct-pane-header-h`, and the window row is `--oct-window-row-h`. Heights are even and grow with the interface size. Under a finger a button keeps its size and gets a clear 44px tall area, and rows that touch are 44px tall. Icon tools side by side are as tall and narrower.

### Icons

One family, GitHub's Octicons (maintainer decision, 2026-12-26), drawn only through `apps/web/src/ui/icons`. A path is copied from the package and never edited. Each drawing is shown at the size it was made for: 12 beside small text and 16 in every control and row. Where the family has no glyph for a meaning, Octant draws one beside it in `ownDrawings.ts`, on the same box and line.

**One glyph, one meaning.** Take the export whose name is the meaning.

| Glyph                           | Means                                                                              |
| ------------------------------- | ---------------------------------------------------------------------------------- |
| Globe                           | The web, and content from outside Octant. Never a remote computer or a public link |
| Window                          | The Browser                                                                        |
| Screen, several devices         | The computer a thread runs on, another paired computer                             |
| Letter i in a ring              | Environment                                                                        |
| Shield, with a tick or a cross  | Permission, allowed, refused                                                       |
| Plus and minus on a page        | Review and changes to review                                                       |
| Stacked copies, branch          | A worktree the host made, a branch or a repository                                 |
| Joined points, outlined head    | A coordinator and its workers, an agent                                            |
| Person with a pointer           | The person takes over from an agent                                                |
| Pencil, pencil on a square      | Edit or rename, New thread                                                         |
| Gear, sliders                   | Opens Settings, tunes options                                                      |
| Open book, ticked rows, a page  | Notebook, its to-dos, its notes                                                    |
| Bookmark, box, signpost, target | Saved drafts, skills and plugins, Decisions, Goal                                  |

Stop is a filled square, since an outlined one reads as an empty box to tick. Provider marks are bundled, licensed artwork. They are never fetched and never emoji. Navigator wears the avatar the person chose.

### Lines

Most lines are clear at rest and drawn where a person asked for more contrast, and in forced colours: `--octant-pane-line` between the sidebar, the stage and what stands beside it, and `--oct-part-line` inside a page, Settings and Environment. `--oct-hairline` is always drawn: where two threads or two tools touch, and round a picture or a sample. `--oct-hairline-strong` is for a line that must be found. A shared edge is drawn once, and drawn where it takes no room. A divider's handle is wider than its line and never the accent.

### Depth

Flat, Subtle or Raised, and Flat is the default (maintainer decision, 2026-12-23). The choice reaches cards and the open thread's row, and never the window's frame, a size or a hit area. Menus, popovers, toasts, dialogs and the message box keep their own shadow at every depth. Increased contrast and forced colours are flat.

### Motion

| Token                         | Use                           |
| ----------------------------- | ----------------------------- |
| `--oct-motion-fast`           | Feedback, an overlay arriving |
| `--oct-motion-base`           | A switch's thumb, geometry    |
| `--oct-dur-fast`              | An overlay leaving            |
| `--oct-motion-panel`          | The sidebar sliding           |
| `--oct-motion-spring-surface` | A dialog or a sheet settling  |

- **The pointer is answered in the same frame.** Hover, focus and press change a fill, an ink or an edge with no transition, and move nothing.
- **The spring** belongs to a dialog, a sheet and the sidebar, and nothing else (maintainer decision, 2026-11-28).
- **Nothing decorative enters or leaves.** The exception is a deck in Present, as its author chose.
- **What arrives does not push.** A placeholder stays in its box until the content can paint in the same box, and a first read is never drawn as an empty section. A control that a choice adds has a place kept for it. A notice above the message box grows away from it.
- **Reduced motion** removes every transition and holds a background still. Running work always has a word or a shape as well. A spinner keeps turning slowly, since a frozen one reads as a hung app.

### Focus

One indicator, declared once in `octant.css`: a 2px inset edge in the ink on `:focus-visible`, shown only once a key has moved the focus (maintainer decision, 2026-12-27). A focused field shows its caret and its own edge, stepped up. A container that only holds the keyboard shows none; its item does, and in a menu the lit row is the mark. Features never suppress, recolour or double it.

### Accessibility

- Contrast holds on every material and on a lit row as at rest. A lit row's meta steps up. `floatContrastContract.test.ts` scores the pairs from the shipped tokens.
- Every overlay opens, moves and closes by keyboard and gives the focus back. A menu opened by keyboard starts on its current choice. A radio group and a listbox take one Tab stop, arrows move, Home and End jump, and disabled options are skipped.
- Tab follows reading order from the left, except in the [composer](#composer-row), where the message comes first. A surface that takes Tab or Escape says one way out.
- Increased contrast is one state with two triggers, the app's setting and the system's. There, and in forced colours, a wash alone never says what is chosen: it takes a line, and keyboard focus is drawn apart from it.
- Forms are `noValidate`, and Octant owns their errors. A refused command is never silent. A failure or a warning is announced as an alert, and other news and a loading state as a status. A remark that only explains what stands beside it is not announced.
- What a box cuts fades at the edge it goes on past, and at no edge it has reached. There is one scrollbar.

### Layers

`--oct-z-base`, `-sticky`, `-overlay`, `-floating`, `-toast` and `-popup`, from the page to the menus. Dialogs and sheets are floating, notices stand over them, and menus and tooltips stand over everything. A new surface takes a token.

### Appearance

What a person can change is in [Settings: Appearance](docs/design/settings.md): mode, preset, a custom theme from three seeds and a contrast step, accent, style, depth, glass, density, faces and sizes, background, and the accessibility switches. Everything above is computed from those choices.

**Density** is Comfortable, Compact or Spacious and reaches every list (maintainer decision, 2026-12-28). It changes a row's height and padding from one place (`octant-bridge.css`), never a control's size or a type role. Under a finger, Compact keeps the Comfortable height. When it changes, the first thread in view in the sidebar stays where it stood.

## Window frame

Two grounds, told apart by their tone and not by a line (maintainer request, 2026-12-31). The rail, the thread list and the tools stand on the sidebar's, and the stage (a thread, Environment, a page) on the page's. Over a picture each is a sheet of its own tone ([Application ground](docs/design/application-ground.md#behind-everything)). No bar runs across the top of the window and nothing frames the work: the sidebar's and the stage's top rows stand on one line, called the window row. The geometry is in `shell.css`. What each region holds is in [Workspace: Presentation](docs/design/workspace-presentation.md).

- **With the sidebar hidden,** the rail floats over the page on the floats' glass, its places in one pill and Navigator with the person's face in another. The page runs on under it to the window's edge.
- **The stage** is flat panes that touch, and two threads share one line. A pane, its header and its content are one ground. A header stands over what scrolls and is never painted over it: the rows fade out under it (maintainer, 2026-12-03).
- **Titles hold still.** A thread's title stands on the stage's top row, over the column it names, and a page's title has [one place on every page](#page-shell). Neither moves when a thread, a page or a dock opens.
- **The window's controls** (Hide or Show sidebar, Back, Forward) are one cluster at one place in both sidebar states, so a control pressed twice stays under the pointer. Leave the system's own window buttons where they are. With the sidebar hidden, Search and New thread follow them.
- **The list beside a hidden sidebar.** Resting the pointer on Home in the rail shows the list floating beside it. A choice, Escape or leaving puts it away. An open menu or a search field in use keeps it. A native page under it leaves the window while it stands (maintainer request, 2026-12-10).
- **The thread's header** ends with Environment and the panel toggles, in the thread the person is in and in no other (maintainer decision, 2026-12-30). When the side panel is open, the toggles stand at the end of its own bar (maintainer decision, 2026-12-06). A toggle draws one glyph in both states, and its pressed face and its name say which (maintainer decision, 2026-12-09). [What gives way first](#window-row-and-stage-headers) is below.
- **The rail** starts with Home. The number that waits stands on Inbox (maintainer decision, 2026-12-26). A pinned Project's mark carries one dot for what its threads come to. The foot holds Navigator and the person's account face, with plan usage as the person chose: a ring round the face by default, a button, or neither (maintainer decisions, 2026-12-07 and 2026-12-09).
- **The list's head** is one plain row: the search, the list's menu and New thread (maintainer request, 2026-12-31). New thread is the one way to start (maintainer decision, 2026-12-27). The list ends with its own rows and no strip under them (maintainer decision, 2026-12-07).
- **A thread's row** reads its Project and state, its title, then its computer and linked work, and the title has its line to itself (maintainer decision, 2026-12-27). Every row says its Project (maintainer decisions, 2026-12-20 and 2026-12-28). The title is what is read first: strong while the thread is open, asks, or has finished unread, and quieter while it has nothing to say. A narrow row drops whole things and never cuts a word where a mark will do. What is asked, and its answers, stand on the hover card, so a row keeps its height. Selected has one look on every row in the sidebar (maintainer decision, 2026-12-07).
- **The list has no state headings by default** (maintainer decision, 2026-12-26), but a line leads from a group's name to each of its threads, and a pinned thread has a pin on its row (maintainer request, 2026-12-31). A person can turn headings on. No heading stands over an empty group. A folded one keeps its count and ends in an arrow, and an open one shows its arrow only under the pointer or the focus (maintainer decision, 2026-12-30).
- **The Project tree** is two columns: marks on the list's edge, and every word after them (maintainer decision, 2026-12-30). A checkout's heading is plain words, never a fill.
- **Navigator** opens in the stage as a thread does (maintainer decision, 2026-12-07), and its name stands in the top row from the start.
- **Docks** stand beside and under the stage on the sidebar's tone. Where two tools touch, one hairline stands between them and never two. Inside a tool, room parts one thing from the next, and what belongs together lies on one wash of the ink. With no tool open the pane is a start screen, open to the picture. Maximize panel gives the side panel the thread's room and leaves the sidebar (maintainer decision, 2026-12-10). A tool has a size class, fixed or flexible, in `rightUtilityDockModel.ts`, and a flexible one has a handle.
- **A tool that is read** (Tasks, Tests, Run and debug, Vitals, Agents, Decisions, Artifacts) comes from one recipe, `apps/web/src/surface/ToolParts.tsx`. Its first line is what is true now, and a program's own count never replaces the host's verdict.
- **Environment** is facts in rows, headed by its name, Pin and Close, with room and never a line between its parts, and a small name over Servers and Agents only (maintainer request, 2026-12-31) ([Environment](docs/design/workspace-presentation.md#environment-tool)). As a card it hangs under the thread's header, so nothing in the header moves. Pinned it is a column of the pane, up to the window's top row (maintainer decision, 2026-12-30), and the panel toggles end its head, so they keep the window's corner (maintainer request, 2027-01-02).
- **Dragging the window.** One drag layer covers the window row, and each control in it opts out on its own box. No wide container is `window-no-drag`. Test the row in the packaged app.
- **Narrow windows.** At 960px and below the right dock is a sheet over the stage and no rail shows. At 680px and below the sidebar is a drawer under one row of controls, and that row is `--oct-toolbar-h`. The drawer starts closed, and Escape, a press outside or a choice closes it.

## Components

One adapter for each kind of control, in `apps/web/src/ui/base`. The gallery shows every state. What follows is only what the gallery cannot show.

### Buttons and choices

- **OctantButton, OctantIconButton.** A button is a fill and never a frame. A screen or a dialog has at most one primary, filled with the accent, and every other is one quiet fill, or words alone in a bar. An action with words is a button with a face or a `link`, never bare text. An icon alone has a label and a tooltip. A held button is quiet, whatever its rank, stays in the keyboard's reach and says why when the form does not already show it. Destructive is danger ink on that same quiet fill. The one filled red is a dialog's answer that cannot be undone. Increased contrast gives every button its edge.
- **OctantSwitch** saves at once and shows what is true. A switch for something this computer is known to be unable to run is off as well as disabled, and its row says why. One whose choice still decides something stays live. A window that cannot tell shows the saved choice and can change it. A switch that sends something off this computer says so above it.
- **OctantCheckbox** shows a dash when only some of what it stands for is chosen. A press then asks for the rest.
- **OctantToggleGroup** is for two to seven choices that exclude each other. **OctantTabs** is for true page tabs. **OctantSelectField** is for a longer list. A choice that cannot be made says why in the list itself, never in a native title alone.
- **OctantNumberStepper** keeps a number inside its range when it is committed, and says the range under the field while the typed number is outside it. Units are short and spelled one way.
- **OctantCollapsible** is every disclosure. It stays a native `<details>`, so find-in-page opens it.

### Fields

`OctantField` keeps a label, a description and an error with their control. Every placeholder is the same hint ink: readable, and well under a typed value. A field is a fill with no line round it. Its edge comes with the focus, a refused value, increased contrast and forced colours, and its fill never changes. What is typed and what is chosen have one size, the row label's, and grow only under a finger. An error stands under its own field.

### OctantCard

An object a person acts on as a whole, such as a picture in a gallery. One recipe (`octant-card`), with no coloured rail, tint or blur. A plain list, a part of a page, a notice, an empty state and a header are not cards.

### OctantDialog

Four widths (`--oct-dialog-sm`, `-md`, `-lg`, `-xl`), one title row and one bar of answers ([Dialogs and sheets](#dialogs-and-sheets)). Escape and a press outside close it, and a dialog that asks for written text keeps the words for the next time, as only Cancel throws them away. Focus goes back to the opener as it leaves, unless the person has moved it meanwhile. **OctantFormDialog** asks for input and starts in its first field. **OctantSheet** is for a page-sized surface with the app live behind it. The first start has a width of its own, since it holds a landscape beside its page.

### OctantConfirmDialog

For an act that cannot be undone. The title is a question that names the object ("Remove Storefront?"). The body says what is lost and what stays. The answer repeats the verb and its noun ("Remove worktree"), never Confirm, OK or Yes. The way out is Cancel, or **Keep changes** beside **Discard changes**. Focus starts on the way out. The button that opens it ends in an ellipsis. The same act asks in the same words wherever it starts. While the act is under way both answers are held, and neither Escape nor a press outside closes the dialog.

### Floats

- **Menus** are in [Menus](#menus). **OctantPopover** starts on its first control, or on itself when that control is a choice not yet made.
- **OctantPreviewCard** lists its facts as rows, each a name, its mark and its value. It opens after a short rest of the pointer or the keyboard, can be entered, and is the only one open in the window. It stays closed while its trigger's menu is open, and the focus that menu hands back does not open it.
- **OctantTooltip** names a control. It is never the only place an essential word appears, opens after a rest and at once by keyboard, and never covers the list it stands beside. It closes on Escape, on a press and when the pointer leaves. Focus that a click put there, or that a menu or a sheet hands back, does not open it.

### Marks

- **StatusMark** is one entry of the [state table](#colour-roles-and-surfaces), the glyph and its word. A feature takes the entry and never picks a glyph or an ink.
- **OctantStatusChip** says a state where a chip is needed, **OctantBadge** counts or names a kind, and **OctantStatusDot** marks a connection, a server or a filter beside its word. A mark beside its word is hidden from a screen reader, which reads the word.
- **OctantSpinner** is every "this is running" mark. Several on the screen go round together. **OctantKbd** is every key hint, as a cap in a sentence and bare at the end of a row.

### OctantAlert

A notice that stands in the page: a mark, the words and at most one action on one line, with no card, on the edge the rows beside it start from. Its tone is what it means: danger for something that failed, warning for something that needs the person first, success for something they asked for that is done, neutral for a fact. The tone is the mark's ink and nothing else, and finished and failed wear their state's dots. Where a live control stands beside it, that control is the retry.

A pane that failed as a whole shows one state in its middle and nothing else: a mark, one line, the reason in the person's words, and one way out. One that has nothing to show yet says so in one line. The same cause has the same words in every tool.

### OctantToast

A notice that comes and goes ([Toasts and notices](#toasts-and-notices)). Its title names the act. One that only reports leaves by itself once the pointer and the keyboard are off it. One the person must read or act on stays until dismissed. **Undo** stays for five seconds and is held while it is pointed at.

### OctantApprovalCard

The one card every ask is drawn on, in the stack [above the composer](#cards-above-the-composer). The command, the fields or the options come before the answers in reading and focus order. Deny, any further choices, then Allow once. Where the ask takes a reason, one button denies: **Deny…** opens a field under the call that says the reason is optional, with Back and Deny in the foot (maintainer decision, 2026-12-30). The host decides whether an action may go ahead.

## Patterns

### Menus

- **Every menu, select and right-click menu is Octant's own,** in the desktop app, a browser and on the phone's web view (maintainer decision, 2026-11-15). The code editor's text menu and the native phone app's menus are the system's.
- **One menu row** (`ui/shadcn/menu-row.ts`) serves every list a person picks from, 28px high, or 44 with a second line. A choice is marked with a check at the row's end and never a fill. A menu of choices has no icons, and a menu of actions has one on every row. The keyboard and the pointer move one highlight. A pick closes the menu and gives the focus back to its button. A switch in a menu turns with Space, Enter or a click, and the menu stays open.
- **A destructive row** has danger ink and the ordinary highlight, never a red fill (maintainer request, 2026-11-16). Archive is an ordinary row, last and in a group of its own, since it can be undone.
- **A menu's groups** are parted by room or a line that is just seen, never by one from edge to edge.
- **A menu fits the window.** It scrolls past the room it has and keeps a greatest width (maintainer request, 2026-11-16). It hangs a small step from its trigger and never covers it, opens to the side with room, and does not change side while open. One opened from another float stands a step in front of it.
- **A popup the composer opens** stays inside that composer's pane. A chosen Project is a check, and a refused row gives its whole reason (maintainer request, 2026-11-16). Actions that add something stay pinned under the list.
- **The `/`, `@` and `#` lists** come out of the box as its drawer and never grow it (maintainer request, 2026-11-29). Names, descriptions and keys each keep one edge.
- **The command palette** opens on the person's own work: what needs them, what they worked in last, the acts on the thread in front, then places. Each is one line, except a row that approves: it wraps, so what it allows is never cut. A search covers every command and every listed thread, and a thread is listed once.
- A long menu names its groups. One that is read at a glance has none. Meta on a lit row steps up, so it keeps its contrast.

### Window row and stage headers

A thread's header starts with the Project's mark and name and the thread's title. The name is quiet and the title strong, so no sign stands between them. This computer is never named there, and another computer's mark is. It ends with the Project's actions and More (maintainer decision, 2026-12-26). When room runs short, the Project's actions fold into More one at a time, then the Project's name gives way to its mark, then the title is cut, and in a narrow header the state is its mark without its word. A mark or chip that would be cut is not drawn and keeps its place, and no control is ever clipped. Coming back is the reverse.

**Several threads side by side** (maintainer decision, 2026-12-30). They share the width equally until a line between them is dragged. The thread the person is in is the one with the strong title, the controls and the whole message box. Every other has a quieter title, no buttons and a message box of [one line](#composer-row). Its Close stands in the state's place, under the pointer or the keyboard's focus. Each header ends with what its thread does, in the mark and the word of its row in the sidebar, and in the thread the person is in **Needs you** is the button that opens the decisions, with their number from two. A thread alone in its window says none of it there, since its card, its last line and the sidebar do.

### One pane bar

- Every tool has the same bar, on the pane's own colour: the strip of tool tabs with **Add tool** and the panel's controls, and under it the tool's own row only when it has something to put there. That row is one 36px bar with no line under it, and nothing in it repeats the tab's name. The tool's content runs to the panel's edges. A tool is moved and closed from its tab.
- A tab shows its whole name or its icon alone, and never a cut word. The open tool keeps its name. Choosing, opening or closing a tab never reorders the others. Closing the open one opens its right neighbour, else its left.
- **One tab form** (maintainer decision, 2026-12-30). A tool, a file, a thread's content and a page in the Browser are the same tab. Only the open one has a fill, the others are quiet words and no line stands between them. One in view beside the open one has a line round it. A tool's tab draws no close at rest: it comes under the pointer over the end of the name, so a row of tools never pays for buttons nobody presses. Where there is no pointer to rest, every close is drawn beside its name.
- A tool's rows are one head: the tool's own row and what belongs under it (the Browser's pages, a find field, who is using the page) share one ground.
- **One line over a file** (maintainer decision, 2026-12-30). It says the folder the file is in, never the name its tab has, and ends in how many lines were added and removed, **Review**, **Save** while something is unsaved, and the file's menu. It keeps its height, so nothing that happens to the file moves the code.
- When the controls do not fit they fold into one More menu before any state the tool reports about itself does. Folded state is said whole in that menu, and More then carries the worst tone among it.
- A bar never shrinks and nothing covers it. The content under it scrolls inside itself.
- A switch between views of one thing is a segmented choice, not a tab. A tablist takes arrows, Home and End, and a middle click, Delete, Backspace or Cmd+W closes a tab that can be closed. A tab with unsaved edits shows a dot.
- Closing a file or the Files tool with unsaved edits asks "Save changes to <name>?" with Cancel, Don't save and Save, in that order, with the focus on Cancel. Several files ask once each.
- The folding order is in [Workspace: Tool lifecycles](docs/design/workspace-tool-lifecycles.md).

### Composer row

What each control says and does is in [Thread view](docs/design/thread-view.md).

- **One box.** The prompt has its full width over one row: the plus at the left, and at the right the model with its reasoning level, access, the microphone and Send. All of it is one glass, with no line between (maintainer decisions, 2026-12-26 and 2026-12-30). It is the same in every thread, in Navigator, Zen, Side Chat and an agent's thread. A thread that is held, moving or read-only has none.
- **The box never says where a thread runs.** Its Project, branch and folder are in its header and Environment (maintainer decision, 2026-12-30). A paired device showing a thread on a server is the exception, since it has no Environment.
- **New thread's box** is the same box, and where the thread will run is a tray that comes out under it (maintainer decisions, 2026-12-27 and 2026-12-30).
- **At rest.** In a thread the person is not in, the box is one line on the same glass: the hint or the draft's first words, a paperclip while files wait with them, and the provider's mark. A press anywhere in it opens it once the press ends, and so does the keyboard's focus. The words over it stand still (maintainer decision, 2026-12-30).
- **The row is read, and pressed only to change something.** The model's name is the reading ink, and the rest are quiet words in the meta ink. None has a resting fill. What is turned on in the plus menu stands after the plus while it is on.
- **The context ring** is there when it has something to say: from 60% used, at a limit, or while the session compacts. Before that the plus menu has the same panel (maintainer decision, 2026-12-30).
- **The plus** holds everything that is not the message or how the thread runs.
- **Send** is the accent once there is something to send, and quiet before that. While a turn runs and nothing is written, Stop takes its place as a quiet tile. The field never holds two filled buttons.
- **Access is a safety fact.** Its word stands at every width, and **Full access** is danger ink.
- **Narrow composers** follow the composer's own width. What is on becomes its glyph, then the level goes, then the model's name is cut, and in the narrowest pane the provider's mark stands for it. The access word is never cut.
- **A suggestion** in an empty field reads as an offer. It is faded so that it cannot be taken for a draft, and the key that takes it stands after its last word (maintainer decisions, 2026-12-20, 2026-12-27 and 2026-12-30).
- **The box never moves for a message.** What the composer has to say is in [its pill](#the-composers-pill), and a card that asks stands in [the stack above it](#cards-above-the-composer). The draft grows the box up to a limit and then scrolls, with a fade at the edge it goes on past.
- **The keyboard** goes through the message first (the plus, the prompt, the microphone, Stop or Send) and then the row from the left. When a mark leaves with the focus on it, the focus goes to the plus.
- **The boundary the next message crosses** (a new session on another provider, a branch's or a fork's first) is a hairline in the transcript, not a card.
- **Markdown as you type** draws the marks in place and never changes the prompt's value.

### Page shell

A list, a board, a reader and a settings page are built from `Surface`, `SurfaceHeader`, `SurfaceTools`, `SurfaceSection`, `OctantEmpty` and `SurfaceLoading`.

- **One bar, in the window's own row** (maintainer decisions, 2026-12-23 and 2026-12-27). A page's name stands small where a thread's title does, and after it a fact that changes, never a sentence about the page. At the end come search, **Filter**, **Sort** and **View**, Refresh, and the page's actions, all of them quiet. All that narrows a list is in the one Filter menu, which counts what is on. A Project page's tabs stand in the same bar. What does not fit takes a line of its own under it.
- **The pane is the page.** A list runs from edge to edge. Each part of it is one slim bar with its name and its count, then rows on one grid, with no line between them and an inset wash on the one that is pointed at or open. History is folded to its bar.
- **A list and what is open from it** are two panes side by side, and each scrolls on its own. A form that fills a pane has its answers on a bar at the pane's foot.
- **One line of state** closes the page: how many, how much, how things stand.
- **What a row offers** shows under the pointer or the focus, and always under a finger. An answer a row asks for is always shown (maintainer decision, 2026-12-27).
- **Nothing says nothing.** A part with no rows is not drawn, and neither is a count of zero. When a page's first question has no rows, the header answers it ("Nothing needs you").
- **Refresh** says how old the page is in its tooltip. It keeps the rows when it fails, and the header then says so once with the age of what still shows. A page that is always current has none. While it reads, Refresh keeps the focus and another press does nothing.
- **Back** belongs to a page opened from another page. One that the rail opens has none (maintainer decision, 2026-12-23).
- **One edge.** Marks stand on one line and the words after them on another, on every page, and actions and times end on the right.

### Settings page

The kit is `settings/primitives.tsx`, and the contents are in [Settings](docs/design/settings.md).

- A section is a heading, at most one short note, and rows on the page's own ground, parted by room. A box is for what is an object of its own, such as a set-up. No line under the title explains a page, a notice or a failure is a line among the rows, and a page with nothing on it yet is one row.
- A row is its label, one sentence where the label does not say it, and its control at the end. What has a further consequence waits behind the details mark (maintainer decision, 2026-12-27). Controls of one kind share an edge, a switch ends its row, and what else the row offers stands before it. Of two answers the main one is last. A value that differs from its default names the default. A service's mark is bare and in the ink of its name.
- A change that could not be saved, and a value that cannot be used, are said under the row that made them, and the message goes when the value is right.
- What is on, trusted, protected or allowed stays readable while a section is folded. A section that holds a remembered approval, a refusal or a removed protection opens by itself. Search and deep links open the fold that holds their row and focus it (maintainer request, 2026-11-11).
- A row that matters only while the row above it is on stands a step in and is quiet while that row is off.
- What is on or off is a switch, except where turning on is a review the person goes through first. What adds to a list is its last row. A form's **Save** is off until something in it has changed.
- A page read in parts has them under it in the list, and as tabs beside its title only where the list is out of sight. A long page has a list of its sections in the margin. Neither moves the page. Settings has no close: it is a page, and any other place leaves it. The list of its pages stands in the sidebar, in the threads' place and in their form.

### Dialogs and sheets

- The title says what the dialog is for, in one place and one role, with at most one line under it.
- The answers stand on one bar at the foot, on a shade of its own with no line over it: the way out first and quiet, the acting answer last and filled. The title and the bar stay in view while a long dialog scrolls between them. A dialog with a dismissing answer has no close mark, and one without has exactly one.
- An answer that cannot be given yet is quiet, and the foot says why when the form does not already show it.
- What a person chooses between is rows with a radio or a check, and no box stands round an option or a group of them.
- A dialog keeps its size while the person types or steps through it, so its answers never move.
- A wrong or missing value gets one line under its own field, when the person leaves the field or presses the answer, and it goes as soon as the value is right. A required field that was never typed in stays quiet when left.
- Every modal dialog dims the page once. A dialog over a dialog adds no second dimming.

### Toasts and notices

- **Where it is said** depends on what it is about.

  | What happened                                                              | Where                                                |
  | -------------------------------------------------------------------------- | ---------------------------------------------------- |
  | Sending is held, or an act in this thread failed or needs the person first | [The composer's pill](#the-composers-pill)           |
  | Progress and news that pass by themselves                                  | The quiet line above the box                         |
  | A turn failed                                                              | The transcript, where the turn stands                |
  | The app, the window, or a thread that is not in front                      | A notice at the top centre                           |
  | A part of a card, a page or a panel failed                                 | In that card, page or panel                          |
  | A question about the whole app                                             | A dialog centred in the window, never a native sheet |

  (Maintainer requests, 2026-12-10, and decision, 2026-12-23.)

- **Notices** stand in one stack at the top centre, under the window row, so they cover neither the composer nor Environment. A page's own failure leaves with the page. A failure of the host's own restart, or a thread that could not be opened from the menu bar, stays until dismissed. The window's next notice never replaces it, and the newest three are kept.
- **Ask or undo.** An act that is held or reversed on this computer runs at once and offers **Undo**. An act that cannot be taken back asks first: something erased, a run or a process ended, a device or an account cut off, or anything sent to another service. There, a form or a button that says what is sent and where is the ask. **Archive Project** does both, since it takes every thread along: it asks with their number and offers Undo.
- **A notice about the computer** (it restarted, it is short of memory) waits out of sight while a dialog is open.
- **A lost connection to this computer** is one row at the foot of the workspace with **Retry now**, however many panes are open (maintainer request, 2026-12-10). A thread on another computer says its own loss in its pill.
- **The offer to compact on return** is a message in the pill and not a card: a choice is already made, and Send applies it ([Automatic compaction](docs/design/automatic-compaction.md#claude-prompt-cache)).
- **A tool that cannot show anything** says so as one state (`shell/ToolUnavailable.tsx`, `code/CheckoutUnreadable.tsx`), with one plain reason and one action that helps. A bar or a field that cannot work does not stand over it.

### Cards above the composer

Every card that asks the person something stands in one stack above the composer in every thread: a permission, a question or questionnaire, an input, a sign-in, and a proposal or offer. They are one family with one look, drawn on `OctantApprovalCard` or its parts, in one stack (`PendingRequests` on `AskStack`; maintainer decisions, 2026-12-04, 2026-12-08 and 2026-12-26). The family is neutral but for its ember mark and the answer that lets the work go on, and changes as a whole, never one card at a time. No card and no dialog is drawn inside the composer (maintainer decision, 2026-12-03). What the composer has to say stands in [its pill](#the-composers-pill), outside the stack, because it asks nothing.

- **Stack.** One complete decision at a time, in at most 60% of the pane's height. The card, the bars and the lists a thread holds over its box are one drawer that comes out from behind it, a row on a row: one edge, one shadow, and corners only at the top. Long commands, options and fields scroll between the question and its answers. If the pane cannot hold even those, the whole decision scrolls together. An empty stack takes no room. On Zen's desk, where a thread's card can be lower than its request, the request has the whole card, and one line that opens the thread where that is too low for its answers ([Zen](docs/design/workspace-presentation.md#zen), 2026-12-28).
- **Width.** Narrower than the composer and centred over it (maintainer decisions, 2026-12-23, 2026-12-26 and 2026-12-27), from one expression, `--oct-foot-width`, that follows the pane and never the window. Every row of the drawer takes it: the card, its folded line, the composer's pill, and the lists they and the box open.
- **Fold.** A chevron in the head folds the request to one line (maintainer decision, 2026-12-23): its mark, the question cut at its end, **Waiting for you**, and the place ("2 of 3") when more wait. The question's words have the room first: where they need it, **Waiting for you** leaves the line whole, never cut, and stays in the button's name. The whole line is one button that opens the card again on what the person had half written. Only the person folds it: Escape, a new request and an answer elsewhere never do. The line has no answer and no cross, so a folded request is still waiting, and the sidebar, the thread's header and Inbox keep saying that it needs the person. More requests change the count, which is said aloud, and the line stays folded. The card is open again whenever the thread is opened again. The note field folds away with the card and keeps what is written in it. Folding and opening never move the composer. Folding moves the keyboard to the line, and opening moves it to the card's head, never to an answer.
- **Navigation.** Start with the first card in document order. A provider's approvals and questions come before Browser requests, sign-ins, tool approvals, proposals and offers, followed by the pane's own requests from leads, workers and children. Earlier insertions keep the current request selected. When it settles, show the next request at its position or the preceding one at the end. Keep other cards mounted with their drafts, hidden from view, keyboard navigation and assistive technology.
- **Material.** The message box's own glass, edge and shadow (`--octant-foot-glass`, `--octant-foot-blur`; maintainer decision, 2026-12-30), so a thread's foot is one material. What is drawn or scrolls behind it comes through as colour and never as words, and its quiet ink leans towards the words, so it reads over any picture. Its answers, its chosen rows and its lines are washes of the ink. It is opaque under reduced transparency, increased contrast and forced colours. It enters with a short fade, off under reduced motion. Increased contrast draws the strong border and forced colours draw a `CanvasText` edge. An artifact's forms keep the page's card fill and a reading width, and its export dialog draws these parts on its own surface without request navigation.
- **Head.** The first line is the question itself. Where the well under it holds the call, the question is words alone ("Run this command?", "Change this file?", "Run this command outside the sandbox?") and never the call again (maintainer decision, 2026-12-30). An agent's own title for the call stays, since it says more. The folded line has no well, so it still names the call. One mark leads every kind, the ember dots of everything that waits for the person. A screen reader reads the kind's name. All that stands under the question starts on the question's edge, and in a narrow card on the card's own. When several requests wait, **Previous request** and **Next request** stand around a count such as "1 of 3", each disabled at its end. Who asks (a child's task, connection, model and folder) is one line under the question, cut at its end with the whole in its tooltip. A screen reader hears "1 of 3 waiting on you", distinct from progress within a questionnaire. The stack is a group named **Waiting on you** in each pane.
- **Reason and well.** One line under the question says why it asks. A command, path, script or proposed entry sits in one recessed well, wraps and stays selectable. Commands and scripts have a Copy button that copies the full text even when it is folded after three lines. Show all expands the text and Show less folds it again.
- **Foot.** On a line of its own over the answers, only context the request carries, such as a child's run, connection and folder, a worker's name with Open worker, a sign-in's privacy line with Keep for, or who receives a secret answer.
- **Tail.** In a thread, the composer lends the shown card its note field (a running lead's notes) as the card's last row, so a person meets one field there and not two (maintainer decision, 2026-12-18). It leaves with the card, and with nothing to say it takes no room. The queue stays [a pill](#the-composers-pill) while a card asks.
- **Answers.** One button family in three ranks (maintainer decision, 2026-12-26), on one bar with a shade of its own: the way out (Deny, Dismiss, Back) first and apart at the question's edge, a longer-lived grant after it, and the one that proceeds last. All are the same quiet tile, and only the one that proceeds is ember. Name a longer-lived grant's scope, even when no one-call answer exists. Only a one-call grant is the strongest answer to a tool call. An answer that cannot be given yet (Submit before a choice) looks held (maintainer decision, 2026-12-18). When space is tight, pair Deny and Allow once on the first row and give each longer choice its own row below. Long labels wrap. Reading and Tab order stay the same at every width: the way out, further choices in their original order, the one-call answer.
- **Focus and reading.** A new request never takes focus. Explicit navigation moves focus to the new card's head. When the card the person is in settles, focus goes to the next request's head. With none left it stays where the card stood, one Tab from the message box. Enter never grants access. Space activates the focused permission button. Enter in a written answer field keeps the form's submit behaviour, and a question's number keys 1–9 choose without sending. The card is a named group or its own form or section. Hide the mark from assistive technology and put the well and fields ahead of the answers. Read errors aloud as they appear below the foot.
- **Question card** (maintainer request, 2026-11-29). Compact, so a set of questions does not fill the window. One at a time, the title is the question shown. All at once, it names the set and says how many are answered. Shown all at once, every question also starts with its own place ("1 of 2"), before its short header, since the next one can lie below the edge the list scrolls at (maintainer decision, 2026-12-30). In a narrow pane the switch between the two ways stands on its own line under the question. Each option is one row with no edge of its own: the number key that picks it, its words, its description, and once chosen a wash and a check. **Recommended** is one quiet word beside an option's name. A choice that is confirmed on a button of its own fills its number with the check. Shown all at once, an option's own radio or box says that it is chosen. A description reads on every state of the row. The written answer and the comment wait behind a quieter row (**Other…**, **Anything to add?**) that opens a field of one line, growing to about three. One switch shows the set **One at a time** or **All at once**. One at a time, Back and Next reach every question, with a count ("2 of 3") beside them and Send answers at the end (maintainer decision, 2026-12-20: a row of step dots read as a loading sign). A screen reader hears "Question 2 of 3", so it is not taken for the card's place, and each step's announcement. A step does not animate. Increased contrast draws a strong line round a chosen row, and forced colours draw it in `Highlight`.
- **Phone** (maintainer request, 2026-12-15). The card uses the phone's own controls and is exactly as wide as the composer's box, and what a request leaves behind starts on the same edge (maintainer request, 2026-12-23). The request arrows and count stand in the card's head. A question's context is shown once. One question counter opens a list of steps, with **Show all** alongside, and the last step offers **Add a comment** when supported. While the person writes an answer, the choices fold and the message composer is hidden, so the prompt, the field and the next action have room. Buttons fit their labels and wrap as text grows, with touch targets of at least 44pt on iOS and 48dp on Android. A simple permission pairs **Deny** and **Allow once** when they fit. With more choices, keep the reading order above and give each its own row. See [Phone questions and approvals](docs/design/thread-view.md#plan-access-asks).
- **Once answered.** A sign-in leaves one quiet line at the end of the conversation (Saved securely, Declined) until its turn ends. An answered question leaves its summary in the transcript.

### The composer's pill

Everything a composer has to say about its thread or about sending is one line in one place (maintainer decision, 2026-12-23). It asks nothing, so it is never in the stack of cards, and nothing at a thread's foot is a second card.

- **One shape** (`.thread-pill`) for every one-line thing at a thread's foot, the folded request among them: a bar of the drawer, 34px high, with its mark and words from the left and what can be pressed at the right. The tone is the glyph's ink and nothing else.
- **It shows the most serious message:** why Send is held, then a failure, a warning, a fact. A count says how many wait behind it. The list that comes out of the bar holds every message whole with all it offers, so the box never moves for a second one. While it is open the bar only counts them.
- **Words.** The first ones name what happened to what ("Couldn't attach forecast.mov"), and the reason follows. A failed turn that stands in the transcript is not said again in the pill (maintainer decision, 2026-12-25). It is still announced once, and a failure that no turn there tells stays in the pill.
- **Controls.** At most one safe action, a cross and a chevron. An answer that grants access stands only in the list, under the whole text, and opening the list never puts the keyboard on it.
- **What the thread has in hand** is a row of short pills on one bar over the box (maintainer decision, 2026-12-26): its workers, the agents a turn started, how far down its task list it is, what an idle thread waits on, and the queue. Each opens its list out of that bar. An agent's or a worker's row leads with its provider's mark. Its first line is the name, how long it has run and its state, its second what it does and its model. A pill whose work is over leaves. **Stop all** asks once more in the list's own foot, with the focus on Cancel. A pill has the ember mark only while something in its list waits for the person.
- **The queue's pill** says how many messages wait, or why a held queue waits with one **Resume**. It stays while a card asks.
- **The note's pill** is the field for a note to a lead that works. It is one bar with a quiet hint, so it does not read as a second message box (maintainer decision, 2026-12-25). While a card asks, the field is a row of that card.
- **Aloud.** Each message is announced once, as it comes. A message behind the count stays readable to a screen reader.

### A dictation in the pill's place

While a composer's microphone runs, its own line stands in the pill's place, and the message that waits comes back after it (maintainer decision, 2026-12-23). It shows the recording's own level, the time and a cross that drops what was said. Words take the bars' place where they say more, such as **Not hearing anything**. The bars and the time are never read aloud. That it records, hears nothing, is about to stop by itself or turns speech into text is announced, and the time counts down before it stops. A failure is an ordinary message in the pill.

### Empty, loading and whole-window states

`OctantEmpty` is the only empty state. It says in one line what is missing, with at most one action that starts the first one. An empty page or pane is its words and that button, with no mark over them.

- A page with nothing on it is that state alone, at one height on every page. Search and filters appear once there is something to filter.
- A list or a column in a page with other content is one line where its rows would be.
- A page for making things shows a tile for each thing it can make, since one button beside a blank page hid them. Only Artifacts is one (maintainer decision, 2026-12-23).
- A new thread with a checkout offers its templates behind one row, and a preset is one row that is itself the button (maintainer requests, 2026-11-16).
- A destination that loads shows its outline, and a list under a header that is already drawn shows its rows in outline. A tool that loads is one quiet line.
- A filter that matched nothing offers its way back.

### Transcript rows

What a thread shows is in [Thread view](docs/design/thread-view.md).

- **A reply** is bare prose on the reading measure. **The person's message** is a quiet bubble at the trailing edge.
- **A message the person did not write** is one line on a quiet fill at the leading edge, with the name cut before the first words are (maintainer decision, 2026-12-25). It opens in place and keeps its width.
- **Tool calls** are plain lines with no box round them, each call one line: what it does, what it worked on, how long it took (maintainer decision, 2026-12-26). A call that finishes swaps one glyph and moves nothing. Finished ones fold to one sentence that says what they did.
- **What a reply leaves behind** has three forms, all at the column's width (`components.css`): a card with a head, rows and answers (`.reply-card`), one row for a thing that was made (`.made-row`), and one line for a remark (`.reply-note`). An artifact is its name over its document in one quiet frame. A request that waits on the person is never one of them.
- **A link in reading text** is `.reading-link`. The accent marks a choice and never a link. **A reference** (a pull request, an issue, a thread) is unboxed in a sentence, with its glyph in its state's colour, and in the prompt it is a chip that the caret treats as one unit.
- **The turn rail** marks each turn at the pane's edge and previews it.

### Lists and rows

- Rows stand on one grid and are never cards, and no line stands between them. A row is a name, at most one quiet line under it, and what places it at the end. Trailing facts keep a column each, so marks and times stand under each other and nothing moves when a figure changes.
- **A name keeps its room.** What follows it on its line takes what the name leaves.
- **An id or a hash** stands under Details or in a tooltip, unless it is what a person approves.
- What appears on a row when it is pointed at uses a place that was kept for it.
- **A page that compares facts down a column** is one table, `surface-table`, with the shared cells in `surface/SurfaceTableCells.tsx` (maintainer request, 2026-11-25). The head names the columns once, told by its ink and size with no bar behind it. A cell with nothing to report is a dash with its reason for a screen reader. In a narrow pane the least important columns leave first.

### Figures, meters and charts

Every share and every chart is one drawing: small squares on whole pixels (maintainer decision, 2026-12-30). `DotMeter`, `DotColumns` and `dotBar.ts` in `apps/web/src/ui` draw it, and no feature draws a bar or a line of its own. The context ring in the message box is a plain line, since a ring of dots that small is the mark of work under way. A chart inside an artifact is the artifact's own drawing.

- **A share is a row of dots with its figure in words beside it.** What there is stands in ink, stronger near a limit. A limit that is spent shows its empty room in the held tone, so nothing left never looks like all of it. No reading is one thin line of dots, never an empty meter.
- **Readings over time are columns of dots,** whole at the top, where the value is read, and thinner towards the foot. A chart with more readings than columns keeps the highest of each, so a short peak never falls out.
- **A page of figures** opens on up to four large ones in columns.
- **A chart has one scale,** with a few round figures at its end and none for zero. Two measures of one kind stand over and under one line. Never two scales in one chart.
- **Ink first.** A meter or a chart of one thing is ink. Hue tells the parts of a whole apart, always with a legend, and a check does where the ink alone cannot.
- **Unknown is never zero.** A zero has a mark on the line, a time nobody reported is a dotted gap, and a value known only in part dissolves at its top.
- **The reading under the pointer or the keyboard** is said in words where a figure already stands, and nothing moves for it. A chart's readings are also a table, or its name says them.
- **In forced colours** a meter keeps an outline, and every mark is drawn in the system's text colour.

### Requests, issues and changes

- **A list of pull requests or issues** fills its page until one is opened, which then stands beside it. The open one is a document: its title, one line of facts, and one column without frames. Whether it can merge, and Merge, stand at its foot. An issue is green only once somebody has started it.
- **A change** has two washes, one for added and one for removed lines, and marks the changed words in the line's own ink. A comment stands under its line, starting where the code starts.
- **A finding's** kind and place are plain words, and only one that blocks is in colour.

### Tabs and segmented choices

`OctantTabs` is a flat row with a filled choice, and `OctantToggleGroup` is one track. The chosen words are the primary ink, never the accent, which marks a choice and is not its text. A feature may size them and never draws its own.

### Home with the drawn ground

- **New thread** is the question, the box under it, and the box's tray of where and how the thread runs. Nothing else stands there but the one row a new thread with a checkout offers its templates behind, and nothing below the question moves when something is added to it.
- **Home** is flat (maintainer decision, 2026-12-23). Beside each other stand what the person has to do and how things go, with one line of state under both. A part with nothing in it takes no space, and no number is drawn at zero. A section in the main column takes a full line, a half or a quarter, as the person chooses, so several can share a line (maintainer request, 2027-01-01). A page too narrow for a width draws it wider.
- **The landscape** is a picture in points of light behind the whole window (maintainer decision, 2026-12-30, and request, 2026-12-31). It is sharp where nothing is written, and what is read stands on a sheet of the page's colour over the same picture out of focus. Small things in it move on a start screen and a quiet Home, and nowhere else. Its light comes up when something waits for the person. A person can keep it behind the message box, choose another ground, or none. The kinds and their controls are in [Application ground](docs/design/application-ground.md).
- **Rules for every ground.** It is drawn behind the content and hidden from assistive technology. It takes no pointer and answers no click, stops while it is out of sight, and waits for idle time. Text never sits on it bare: what stands on it has a sheet, a veil or the foot's glass. Reduced motion holds a still frame, and increased contrast turns it off.

### Guided tour

A small panel beside the real control, which wears an accent ring: a title, one sentence, and a bar with the step's place, Back and Next. Nothing else dims, and the panel never covers a request that waits for an answer. Escape closes it and the arrows step. When it is offered is in [Workspace: Guided tour](docs/design/workspace-presentation.md#guided-tour).

### The phone, the desktop's own windows and shared pages

- **The phone** draws the same state marks, provider logos, landscapes and cards that ask, and nearly every file mark, in the colours the desktop paints. Code, diffs and the terminal have the desktop's hues too, and its widgets the default theme's. Its navigation, sheets, switches and text sizes are the system's.
- **A window the desktop app draws itself,** such as a failed start, has a dialog's form: its name, its content, then the answers on a bar with the way out first.
- **A shared page** follows the reader's light or dark, and asks the network for nothing more.

## Enforcement

**Source of truth.** One theme authority and one control layer.

| Layer         | Holds                                                   | Files                                                    |
| ------------- | ------------------------------------------------------- | -------------------------------------------------------- |
| Theme         | Settings, presets, contrast checks                      | `packages/theme/src/`, `packages/contracts/src/theme.ts` |
| Fallback      | Values before the theme applies                         | `apps/web/src/styles.css` (`--octant-*`)                 |
| Static system | Type, space, corners, motion, layers, the frame's sizes | `apps/web/src/styles/octant.css` (`--oct-*`)             |
| Bridge        | Theme roles as `--oct-*`, the glass washes, density     | `apps/web/src/styles/octant-bridge.css`                  |
| Frame         | The two grounds, panes, transparency                    | `apps/web/src/styles/shell.css`                          |
| Floats        | Floats, overlay motion, forced colours                  | `apps/web/src/styles/components.css`                     |
| Recipes       | Recipes and adapters                                    | `apps/web/src/ui/shadcn/`, `apps/web/src/ui/base/`       |
| Phone         | React Native colours and sizes                          | `apps/mobile/design-system/`                             |

The import order in `styles.css` is load-bearing: Tailwind, `octant.css`, `octant-bridge.css`, `shadcn-theme.css`, then the features, which position a shared control and never repaint it.

**Checks.** `bun run ui:check` holds the system: no raw colour, no size, duration, space or corner off its scale, no repainted primitive, and no raw control in feature code. `bun run tokens:check` holds the exported tokens to the stylesheets. The contract tests in `apps/web/src/theme` and `apps/web/src/ui` hold the floors and that each value has one source, not how a screen looks today. What a test about the look may hold is in [Contributing](CONTRIBUTING.md#what-a-rule-about-the-look-holds).

**What a style may cost.** A key typed, or a word arriving in an answer, changes text and nothing else, so it must not make the browser work out the window's styles again. Two shapes of `:has()` do, and one such rule is enough: a `:has()` that asks for `:empty`, and a `:has()` ahead of a part with no class or id of its own. A place that other parts draw into says whether it holds anything with `data-holds` (`apps/web/src/ui/holds.ts`), and a styled part is named by its class. `apps/web/src/theme/selectorCostContract.test.ts` holds both.

**Visual check.** The `visual-check.yml` workflow draws the key screens in a pinned Chromium, on a change to `apps/web`, the theme, the libraries, this file or the workflow. It fails on a screen that never becomes ready, throws an error or holds a measured fault. It never fails because a screen looks different: that is for a person to judge. A pull request draws the short list in `apps/web/src/visualCheck/chosenPictures.test-support.ts`. Every scene is drawn once a week and by a manual run. The scenes are listed in `apps/web/src/visualCheck/sceneList.ts`. A design round adds a scene for each area it changes that has none. The check does not cover the packaged app, the native material, or anything that moves.

**Measured faults** (`visualCheck/layoutFaults.test-support.ts`). These fail however the screen looks:

- **Sideways scroll.** The window, a Settings page or a dialog scrolls sideways, or holds a part that runs past its edge. Code, a table, a strip of tabs, an editor and a terminal may scroll inside themselves.
- **A squeezed ask.** The stack of cards that ask is smaller than its card needs while there is room, or stands partly outside the window.
- **Text on a border.** Words touch a border they should stand clear of.
- **A lost step beside the page.** The sidebar's ground is no darker than the page's.

Every Settings page is measured at two widths, and the approval card above a very long transcript at four sizes.

**Before and after.** The key screens can also be drawn from another version and shown beside each other, each side by its own code. The repository keeps no pictures to compare with, only the chosen look itself: the main window in [dark](docs/design/pictures/main-window-dark.webp) and [light](docs/design/pictures/main-window-light.webp). There are three ways to get them:

- A pull request that changes a library does it by itself, since a library can change the look with no line of ours changed.
- For a design round, run the workflow by hand on the branch with `compare` on.
- On your own machine, put the other version in a second checkout, install its dependencies and run `OCTANT_VISUAL_BASE=<folder> bun run --cwd apps/web visual:check`.

`index.html` in the `visual-check` artifact shows before, after and difference. It expires after 14 days. In a design round the reviewer goes through it screen by screen and writes one line on what became better and what became worse.

Add `OCTANT_VISUAL_SCENES=all` for every scene. A new scene is added to `sceneList.ts` and `scenes.tsx`, and a new surface also to the short list.
