# Design tokens and the app feel

The design system exists as custom properties in the web renderer's stylesheets
and in the theme package. This page is how a website or another app reuses it
without copying values by hand: a generated token set, the rules for using it,
and the rules that make a screen read as an app instead of a flat page.
[DESIGN.md](../../DESIGN.md) still owns every design rule; this page owns the
export and states the rules a consumer needs, with the section that owns each.

## What is exported

`packages/theme/tokens/` holds four files:

| File          | What it is                                                                                                |
| ------------- | --------------------------------------------------------------------------------------------------------- |
| `tokens.css`  | Generated. Plain custom properties, dark by default, light under `[data-theme="light"]` and the OS choice |
| `tokens.json` | Generated. The same values in the Design Tokens Format Module 2025.10, with the light value alongside     |
| `recipes.css` | Hand-written. The minimum recipes in the appendix, built from the tokens only                             |
| `demo.html`   | A page that loads only `tokens.css` and `recipes.css` and shows the recipes in both themes                |

The generated files are never edited. `bun run tokens:export` rebuilds them from
the stylesheets, and `bun run tokens:check` (run in CI and in `bun run verify`)
fails with that command when a stylesheet edit has left them stale.

**Where it lives.** `@octant/theme` already owns the semantic theme schema and
the built-in presets, and its stated role is the visual language's portable
projection (DESIGN.md, [Layers](../../DESIGN.md#layers)).
Non-colour foundations are the same kind of thing, so they sit beside the colour
roles in `packages/theme/tokens/` and no new package was made. The generator is
`scripts/export-design-tokens.ts`, not package code: it reads the renderer's
stylesheets, and a package must not import an app.

**Inputs.** The generator reads, in the renderer's own load order:
`apps/web/src/styles/octant.css` (the static system, with `light-dark()`),
`octant-bridge.css` (the runtime mapping, which wins over the static value),
`apps/web/src/styles.css` (the theme roles' first-paint values and the material
recipes, with the light block), and the type-role classes in `surface.css`. It
cross-checks every colour role's stylesheet value against the default theme's painted
roles ([below](#theme-roles-and-painted-roles)) and refuses to export if they differ. A name
declared twice in one block, an unresolved `var()`, a circular reference or a
`light-dark()` without both values fails the export.

**Names.** The export keeps the app's names, so a value in the app and in the
export have the same name and there is no mapping table to maintain:

- `--octant-*` are the theme roles and the material: surfaces, inks, borders,
  accent, status, rims, shadows, glass. They are what the theme engine edits.
- `--oct-*` are the foundations and the aliases a stylesheet reads: type, spacing,
  radii, motion, sizes, and short colour aliases (`--oct-bg`, `--oct-fg`,
  `--oct-border`) that point at the roles.
- One value with one meaning has one token. Motion has `--oct-motion-fast` (150ms, colour
  and overlay entry), `--oct-motion-base` (200ms, geometry) and `--oct-dur-fast` (100ms,
  an overlay leaving), `--oct-motion-panel` (300ms, the sidebar's slide) and
  `--oct-motion-spring-surface` (240ms, a dialog or a sheet settling), the
  last two on `--oct-ease-spring-surface`, the spring only those three surfaces take
  ([Motion](../../DESIGN.md#motion)); weight has `--oct-weight-regular`, `-medium`, `-strong` and
  `-title`; spacing has `--oct-space-*`. Do not add a second name for a value one of
  these already carries. Tokens that share a value by chance but mean different things
  (a control height and an avatar size, a gutter and a space step) stay separate.
- In `tokens.json` a token's key is its CSS name without the leading dashes, under
  a group (`radius.oct-radius-md`). The group list is in the file.

A token that is defined in terms of another keeps the reference in
`tokens.css`, so it follows the active theme. `tokens.json` follows the Design
Tokens Format Module 2025.10, in which a typed value is an object, not a CSS
string. `$value` is the **dark** value resolved to a literal wherever it can be
computed without a browser (`calc()` over lengths, `round()` of a pixel length to a whole pixel,
`color-mix()` over colours, references). `$extensions["com.octant"]` carries the CSS name, the source file,
the `light` value (in the same form as `$value`) when it differs, and `cssValue`
when the original was an expression.

```json
"oct-fill-1": {
  "$type": "color",
  "$value": { "colorSpace": "srgb", "components": [0.8627, 0.8627, 0.8706], "alpha": 0.14, "hex": "#dcdcde" }
},
"oct-radius-md": { "$type": "dimension", "$value": { "value": 8, "unit": "px" } },
"oct-motion-fast": { "$type": "duration", "$value": { "value": 150, "unit": "ms" } }
```

- Colours are sRGB with components in 0 to 1, rounded to four places from whole
  8-bit channels, `alpha` only when it is below 1, and `hex` as the opaque
  fallback. Alpha is rounded to four places.
- Dimensions are `px` or `rem`; durations are `ms` or `s`. Shadows are shadow
  objects (an array for layered shadows, `inset` when set); easings are four
  numbers; font families are arrays of names; weights are numbers.
- The format has no untyped token and forbids guessing a type, so a value it
  cannot express is not a token. That covers a length in `em` or `%` (the
  tracking steps, the glass saturation), a `clamp()` that depends on the
  viewport (the display sizes), `none`, and relative colour syntax
  (`oklch(from ...)`), which the format cannot express. Each is listed with its CSS value and
  the reason under the root `$extensions["com.octant"].cssOnly`, and stays in
  `tokens.css`.

Values the app does not make theme-dependent (the type scale, spacing, radii,
motion) are the same in both modes. The interface size is a user setting in the
app; the export is the default 14px, and `--oct-text-step` (14/13 there) carries the ratio, so
a consumer that sets `--octant-ui-font-size` scales the whole type ramp. Every size is a step
rounded to a whole pixel (`round(N * --oct-text-step, 1px)`), which `tokens.css` keeps as written
and `tokens.json` resolves to a dimension at the default: 12, 13, 14, 15, 16, 18, 22, 28, 30, 39
and 78px for `--oct-text-2xs`, `-xs`, `-detail`, `-sm`, `-base`, `-lg`, `-xl`, `-2xl`, `-title`,
`-3xl` and `-4xl`. `--oct-text-transcript-code` (14px) is inline code beside the default
transcript size (`--oct-transcript-font-size`, 15px at Medium). The 1.6 reading
leading gives messages a 24px line at that size.

### Theme roles and painted roles

A theme's roles are written once, and the window paints them as written with a few
exceptions, so a role can have two values. `resolveEffectiveTokens`
(`packages/theme/src/fallback.ts`) returns them side by side:

| Value      | What it is                             | Who reads it                                                                                                                                                                                |
| ---------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| As written | What the preset or the person supplied | The theme editor and Custom's seeds; a theme file and a token file exported from the app (`exportThemeTokens`); the desktop's approval window; the answers and lines of a card that asks    |
| Painted    | The role as the window paints it       | Every `--octant-*` role in the renderer's stylesheets, the code editor and the terminal, the window's two grounds under Glass ([Translucency](../../DESIGN.md#translucency)), and the phone |

A person therefore edits, saves and shares the colours they chose, and the window
moves them only by the rules here (`paintedRoles`, `packages/theme/src/contrast.ts`):

1. **The page.** `app-background` and `chrome` are painted in the workspace colour, so
   every page is one sheet.
2. **The sidebar beside the page.** It is at least 0.026 of OKLab lightness darker than
   the page, in its own hue, with black as the floor.
3. **Words.** `text-muted`, `text-secondary` and the hued text roles (accent, success,
   danger, warning, addition, deletion) are deepened only where they would miss 4.5:1
   on a surface they are read on: the first two toward the reading ink, the hued ones
   in lightness with their hue kept.
4. **What a person set stays set.** A role with an override of its own is painted as
   written, whatever the rules above would do to it.

Every other role is painted as written: the workspace, the fills, the borders, the
strong, reading and faint inks, the accent, the status surfaces and the palette.

_Why._ A theme's fills and lines are chosen against its workspace colour, so that is
the colour they stand on, at every setting of Glass
([The page and what is painted](../../DESIGN.md#colour-roles-and-surfaces)).

**The phone** (`apps/mobile/design-system/tokens.ts`) reads the painted roles and surfaces, so
it draws the same page, sidebar, cards, composer, inks and states in every theme, and its
`theme.test.ts` holds it to `tokens.json` and to every preset. Its code and its terminal take
their hues from the projections the desktop's editor and terminal use. It works out only what a
touch screen has and the window does not:

- A control and a chosen item have no line round them, so their fill is moved until it stands
  off both the page and a card.
- An ink is deepened where it would miss 4.5:1 on one of the phone's own fills.
- Over a landscape a fill is a step past the page's tone nearest the ink, since a list passes
  over all of them ([On the phone](application-ground.md#on-the-phone)).

The stylesheet fallback holds the painted values of the default theme, so `tokens.css`
and `tokens.json` carry them too, and a page built on them stands beside the app's in
the same tones. A theme or a token file exported from the app carries the values as
written. The default theme's own and painted values are in
[Colour roles and surfaces](../../DESIGN.md#colour-roles-and-surfaces).

## Loading the tokens

Plain CSS:

```html
<link rel="stylesheet" href="tokens.css" />
<link rel="stylesheet" href="recipes.css" />
<body class="oct-root"></body>
```

Dark is the base. A light OS preference switches the page to light, and
`<html data-theme="light">` or `data-theme="dark"` forces either. Flipping that
one attribute is the entire theme switch.

Tailwind v4: import the tokens, then project them into `@theme inline` the way
the app does in `apps/web/src/styles/tailwind.css`, so utilities read the same
roles and the type ramp follows the interface size:

```css
@import "tailwindcss";
@import "./tokens.css";

@theme inline {
  --color-background: var(--oct-bg);
  --color-foreground: var(--oct-fg);
  --color-card: var(--octant-card);
  --color-popover: var(--octant-float);
  --color-border: var(--octant-border);
  --color-primary: var(--octant-accent);
  --color-primary-foreground: var(--octant-primary-foreground);
  --font-sans: var(--oct-font-body);
  --font-mono: var(--oct-font-mono);
  --text-xs: var(--oct-text-xs);
  --text-sm: var(--oct-text-sm);
  --radius-md: var(--oct-radius-sm);
  --radius-xl: var(--oct-radius-md);
}
```

A site outside this repository copies the generated files from a commit it
names, as the public documentation does for the theme defaults
(`scripts/export-docs-theme.ts` prints an immutable reference). It never edits
them; a value change is a change here, then a re-copy.

## Using the tokens by role

Reach for a role, not a number. The rules below are DESIGN.md's, in the form a
page outside the app needs; the section that owns each is named.

**Type** ([Type](../../DESIGN.md#type)). The interface is 14px by default in the
platform face; code and identifiers use `--oct-font-mono`. There are eight roles
and the export carries each recipe as
`--oct-role-<role>-{family,size,weight,tracking,leading}`: title, title-hero,
page-title, section-label, row-label, row-detail, meta, meta-mono. A role exports
only what its recipe sets: tracking exists for the title, the hero and meta-mono
alone, and meta-mono's size is one step under the meta line (`--oct-text-2xs`).
The hero exports size, tracking and leading only, so a consumer takes its family
and weight from the title role. Weights are one ladder: regular for reading,
medium for labels and names, strong for emphasis (400, 500 and 600), and
`--oct-weight-title` for the large title alone. Nothing is set between steps.

**Spacing** ([Spacing](../../DESIGN.md#spacing)). A 4px scale: `--oct-space-1` to
`--oct-space-12` (4, 8, 12, 16, 20, 24, 32, 48). Use a gap for stacks and groups.

**Control and row heights** ([Heights](../../DESIGN.md#heights)).
`--oct-rail-button-h` (28px) is the height of an icon control and of the default
button. `--oct-menu-row-h` (32px) is a menu or picker row, and `--oct-nav-row-h`
(32px) a navigation or list row. `--oct-rail-face-h` (36px) sets the rail buttons
and the mode row height. `--oct-pane-header-h` (42px) is every header on the
window's stage, `--oct-window-row-h` (44px, that and the 2px above it,
`--oct-sheet-top`) is where the sidebar and a pane's body start, and
`--oct-toolbar-h` (44px) is a header that is not on the stage.
`--oct-tool-bar-h` (36px) is a tool's own bar beside or under a thread.
`--oct-control-height` and `-sm` (44 and 34px) are the touch sizes, not the
desktop default.

Under a finger (`pointer: coarse`) `--oct-row-h` and `--oct-menu-row-h` are 44px
and `--oct-menu-row-two-h` 52px. A button keeps the size it is drawn at and gets
a clear area 44px high around it. Icon tools side by side share the room between
them, so each stays narrower than 44px and never answers for its neighbour.

**Marks over an artwork** (`--oct-artwork-mark` and `-on`). What marks a part of a design, a picture or
a preview is one blue on every theme, since the ink accent was lost on the artwork's own ink.

**Radius** ([Radii](../../DESIGN.md#radii)). `--oct-radius-sm` (6px) is a control,
a row or a chip. `--oct-radius-md` (8px) is a container: a group, a well, a
message. `--oct-radius-lg` (12px) is what floats, and a card.
`--oct-radius-xl` (14px) is a dialog, a sheet and what stands at a thread's foot.
A menu's rows stand 4px inside its edge and take the 8px corner, so the two are
concentric. `--oct-radius-inset` (6px) is an object
resting inside a container. `--oct-radius-pill` is only for what is inherently
round, never a control. A part inside a control takes the control radius less the
padding between them, never below 2px. A radius is a token, `0`, `50%`, or the 1
to 4px of a chart mark, never a bare pixel value.

**Dialogs** ([Dialogs and sheets](../../DESIGN.md#dialogs-and-sheets)). A dialog
is a title row, its content and one bar of answers, in one of four widths:
`--oct-dialog-sm` (440px) asks one thing,
`-md` (560px) is a form, `-lg` (820px) holds two columns or a list, and `-xl`
(960px) shows a document or a picture. `octant-dialog__actions` as the last part
becomes the bar by itself. A dialog is as tall as what it holds until the window
ends; then the content scrolls between the title and the bar, and the title takes
a ground and a hairline. Words are 14px, a field's label 13px and 4px over the
field, and fields stand 12px apart. What a person chooses between is rows
(`octant-options` and `octant-option`: a radio mark, the name, what it means),
with no box round an option or a group.

**Lines** ([Lines](../../DESIGN.md#lines)). `--oct-hairline` divides rows and
edges a card; `--octant-border` is a card's edge on a surface that draws one, and
`--octant-border-strong` is a field's edge. Never hand-pick a grey: a line must
register on the surface it separates.

**Colour** ([Colour roles](../../DESIGN.md#colour-roles-and-surfaces)). Ink is
`--oct-fg` (primary), `--oct-muted` (labels and detail) and `--oct-meta`
(timestamps, hints). The accent marks what is chosen (a checked box, a switch that
is on) and fills the one primary button on a screen, never another button and
never as decoration. Status colours always travel with text or a shape. Normal
text holds 4.5:1, large text and non-text marks 3:1
([Accessibility](../../DESIGN.md#accessibility)).

**Icons** ([Icons](../../DESIGN.md#icons)). `--oct-icon-md` (16) is the default
and every control, `--oct-icon-xs` (12) stands beside small text, and an empty
page's mark is 24, which has no token because the drawing carries its own width.
Icons are drawn in `currentColor`, with no stroke or fill to set. `--oct-icon-lg`
(20) is a box, not a drawing: a column that a 16px icon is centred in.
`--oct-icon-sm` (14) is not an icon size: it is the box of a checkbox and the
marks the ask cards draw in CSS.

## The app feel

What a page outside the app must do to read as one with it. The rules are
DESIGN.md's; this section says which tokens and which CSS carry them.

### Workspace and card depth

Source: [Depth](../../DESIGN.md#depth) and
[Translucency](../../DESIGN.md#translucency).

The window sets `data-octant-depth` to `flat` (default), `subtle` or `raised`.
The Appearance sample resolves the same roles in its own colour scheme. An
ordinary card, a board card and the selected thread use `--octant-depth-sheen` and
`--octant-depth-shadow`. Flat, increased contrast and forced colours set both to
`none`. The window's frame, control fills, overlay separation, composer and
decision card paint are independent of this setting.

| Level      | What it is                                                   | Tokens                                                                                          |
| ---------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| 0 Ground   | The sidebar's ground                                         | `--octant-sidebar-opaque`, no shadow                                                            |
| 1 Pane     | The page's ground beside it; its panes share edges           | `--octant-workspace`, one line between two panes, no corner and no shadow                       |
| 2 Card     | An ordinary in-page card, one object acted on as a whole     | `--octant-card-surface`, hairline, and the chosen depth, none by default                        |
| 3 Control  | A filled button, a chip, a segmented thumb                   | `--octant-control`: a flat fill                                                                 |
| 3 Well     | A segmented track, a capsule of buttons, a stepper, a search | `--octant-well` or the field fill, one hairline at most                                         |
| 4 Floating | A menu, popover, hover card, toast, dialog, sheet            | `--octant-float-glass` over `--octant-float-blur`, `--octant-glass-edge`, `--octant-shadow-pop` |

- **The resting shadow tokens are `none`** (`--octant-shadow-xs`, `-sm`, `-md`,
  `-lg`, `-control`, `-control-pressed`, `-selected`, `-well`, `-primary`), kept
  as names so a recipe reads what a surface is.
- **Popups follow the workspace.** The theme derives the opaque base for menus,
  pickers, dialogs and sheets (`--octant-float`) from the page's colour. An
  explicit floating override wins in its mode. What sits on a floating surface is
  a wash of the ink over it (`--octant-float-control`, `-hover`, `-pressed`,
  `-line`).
- **What floats, and a thread's foot, is polished glass** (maintainer request,
  2026-12-31: few borders, and the background shining through). About half is
  fill (`--octant-float-glass`, and `--octant-foot-glass` for the message box and
  what stands over it) and half is what lies behind it, out of focus
  (`--octant-float-blur`, `--octant-foot-blur`). A dialog and a sheet stand on a
  dimmed window and take a fuller fill (`--octant-modal-glass`). One edge of light
  is drawn inside the shape (`--octant-glass-edge`), and one soft drop stands it
  off the page.
- **The blur sets a brightest and a darkest tone.** Its last two steps cut what is
  behind a dark glass off at white and then bring all of it down, and do the same
  from the other end behind a light one. A dark landscape comes through as it is,
  and a white photo is no brighter than the glass can carry. On a float the quiet
  inks lean towards the words (`--octant-float-meta`, `-danger`, `-warning`,
  `-success`, `-hint`). `floatContrastContract.test.ts` holds all of them at 4.5:1
  over a white and a black page in every preset, on a lit row too.
- **Few lines inside.** Room parts two groups, or `--octant-float-rule`, a line
  just seen. The bar a panel ends in is a shade of its own (`--octant-panel-foot`)
  with no line over it; increased contrast and forced colours draw one there
  (`--octant-panel-foot-line`).
- **Where glass gives way.** A float opened from a float is opaque and a step
  lighter, since a glass on a glass would blur the same page twice. Under a window
  that is glass itself the fills are fuller, because no filter in the page reaches
  the desktop, and a sheet is solid. A float takes a backdrop filter only through
  `--octant-float-blur` (`bun run ui:check`). A reduced-transparency or
  increased-contrast preference, and a browser that draws no backdrop filter, put
  the opaque `--octant-float` and a real edge back.
- **Here and pointed-at are two states.** The row being shown is a flat fill, and
  the row under the pointer a lighter wash.
- Forced colours drops every shadow, so a popup, card or chip takes a 1px
  system-colour border there; increased contrast takes the strong border.
- A wash alone does not tell what is chosen in either mode. A chosen row, tab,
  choice or tool, and the menu row in hand, takes a line: 2px of the system's
  highlight colour in forced colours, 1px of the muted ink in increased
  contrast. Keyboard focus is drawn apart from it.
- In forced colours an icon takes its button's ink. A picture of a theme, a
  scene or an artifact's look keeps its own colours, since they are what it shows.

### Density

Source: [Type](../../DESIGN.md#type), [Heights](../../DESIGN.md#heights).

Controls are 28px tall by default (20, 24, 28 and 32 across the sizes) and rows
32px. A page that sets a bigger control for a desktop surface is not using the
system. Padding is on the 4px scale and small: a button's inline padding is
`--oct-space-2`, a card row's is `--oct-space-4`. Nothing essential sits under
12px at the default size.

### Alignment

Source: [Spacing](../../DESIGN.md#spacing), [Page
shell](../../DESIGN.md#page-shell), [Settings page](../../DESIGN.md#settings-page).

- **One gutter per surface.** A page has one inline inset and everything stands on
  it. A card's row hairlines are inset by its own padding, so a line starts where
  the text does.
- **Icon columns have one width.** In the recipes the icon column is
  `--oct-icon-lg` wide and the glyph `--oct-icon-md`, centred in it. Centre a
  glyph in a box the size of its column rather than nudging it with margin.
- **Controls on a row share a centreline.** Every header on the stage is
  `--oct-pane-header-h` high.

### Behaviour that makes it feel native

Source: [Motion](../../DESIGN.md#motion), [Type](../../DESIGN.md#type),
[Focus](../../DESIGN.md#focus), [Accessibility](../../DESIGN.md#accessibility).

- **No text selection on chrome.** Reading matter (a message, a diff, a value, an
  error, a field) opts back in. Pictures and links do not lift off as drag ghosts.
  Recipes: `.oct-root` turns selection off and `.oct-selectable` turns it on.
- **The pointer stays an arrow on controls**, disabled ones too. The hand is for a
  real link only.
- **Focus rings only for keyboard focus.** The edge is one neutral outline
  (`--oct-focus-edge`) on `:focus-visible`, inset so it moves no layout and a
  scroller cannot clip it. A pointer press paints nothing, and a dialog handing
  focus back to its opener paints no ring after a click (the window's
  `data-octant-input` says how it was last used). A control filled with the accent
  inverts the edge to `--oct-focus-edge-on-accent`.
- **The pointer is answered in the same frame.** Hover, focus and press change a
  fill, an ink or an edge with no transition, and nothing moves or scales. A
  disabled control is drawn at `--oct-disabled-opacity` with no hover fill and no
  pointer events.
- **Short motion.** Feedback and an arriving overlay take `--oct-motion-fast` with
  `--oct-ease-color` or `--oct-ease-motion`, geometry `--oct-motion-base`, and an
  overlay leaves faster, in `--oct-dur-fast`. Only opacity, scale and translate
  change on an overlay. A dialog, a sheet and the sidebar's slide settle on
  `--oct-ease-spring-surface`, a damped spring in CSS `linear()`; nothing else
  takes it. Nothing decorative enters or leaves. The one thing that moves by
  itself behind a page is a [background](application-ground.md) the person chose.
- **Respect reduced motion and reduced transparency.** Under
  `prefers-reduced-motion`, or Octant's own Reduce motion setting, transitions (the
  spring included) and animations stop without removing state; a running indicator
  keeps a shape that reads as busy. Under `prefers-reduced-transparency` every
  glass goes solid.
- **Platform face at the plain weights,** with grayscale smoothing on a dense
  display and the system's own strokes on a standard one,
  `text-rendering: optimizeLegibility`, `font-optical-sizing: auto` and no
  synthetic bold. Paragraphs take `text-wrap: pretty`, headings `balance`, and a
  number that is compared takes tabular figures.

## Appendix: minimum recipes

`recipes.css` is the complete set. It is plain CSS with no colour literal, radius
or shadow of its own; a few tints are mixed from exported colour tokens. A test
refuses a raw colour or a token the export does not define. Add `class="oct-root"` to the page and use:

| Recipe      | Classes                                                                                               | Built from                                                                                                      |
| ----------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Button      | `oct-button`, `--primary`, `--ghost`                                                                  | `--octant-control`, `--octant-accent`, `--oct-radius-sm`                                                        |
| Icon button | `oct-icon-button` with an `svg`                                                                       | `--oct-rail-button-h`, `--oct-icon-md`                                                                          |
| Field       | `oct-field`                                                                                           | `--octant-border-strong`, `--octant-control-hover`                                                              |
| Card        | `oct-card`, `oct-card__row`                                                                           | `--octant-card`, `--oct-hairline`, `--oct-radius-md`                                                            |
| Well        | `oct-well`, `oct-segmented`, `oct-segmented__item`                                                    | `--octant-well`, `--octant-shadow-well`, `--octant-shadow-control`                                              |
| Menu        | `oct-menu`, `oct-menu__row`, `oct-menu__rule`                                                         | `--octant-float-glass`, `--octant-float-blur`, `--octant-glass-edge`, `--octant-shadow-pop`, `--oct-menu-row-h` |
| Pane layout | `oct-panes`, `__sidebar`, `__stage`, `__band`, `__body`, `oct-nav-row`                                | `--oct-hairline`, `--oct-sidebar-w`, `--oct-pane-header-h`, `--oct-radius-md`, `--oct-nav-row-h`                |
| Type roles  | `oct-type-title`, `-page-title`, `-section-label`, `-row-label`, `-row-detail`, `-meta`, `-meta-mono` | `--oct-role-*`                                                                                                  |

The button, in full, as the template for the others:

```css
.oct-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--oct-space-1);
  height: var(--oct-rail-button-h);
  padding: 0 var(--oct-space-2);
  border: 0;
  border-radius: var(--oct-radius-sm);
  background: var(--octant-control);
  color: var(--oct-fg);
  font: inherit;
  font-size: var(--oct-text-sm);
  font-weight: var(--oct-weight-medium);
  cursor: default;
  box-shadow: var(--octant-shadow-control);
  transition:
    background-color var(--oct-motion-fast) var(--oct-ease-color),
    box-shadow var(--oct-motion-fast) var(--oct-ease-color);
}
.oct-button:active {
  background: var(--octant-control-pressed);
  box-shadow: var(--octant-shadow-control-pressed);
}
```

`demo.html` renders all of them in dark and, with `#light` on the address, in
light. It links only `tokens.css` and `recipes.css` and needs no network. Open it
after a token change.

## Known limits

- The recipes trail the app in three places, and the app is right. `--primary`
  still draws the strong ink where the app fills the primary button with the
  accent. The controls still ease their colour on hover. The pane layout still draws the
  stage as a sheet with a corner and an outline, where the app's panes are square
  and share edges.
- The export carries each token's default value. The app overrides some of them
  by context, and the export does not:
  - Glass (`.shell.shell--material-translucent`, `apps/web/src/styles/shell.css`)
    replaces the card fill with a tint of the ink and paints the sidebar's and the
    page's colour as two see-through grounds at one density, with every pane clear on
    them;
  - `--oct-contrast-scale` (1 unless a Custom preset sets a step) scales the
    washes and the hairline;
  - some layers repoint `--oct-surface` (`apps/web/src/styles/surface.css`: to the card fill, and to the floating
    surface under reduced transparency);
  - increased contrast swaps the three text roles for their high-contrast values
    (`apps/web/src/styles.css`);
  - at 680px and narrower the hero title's size is replaced by `--oct-text-2xl`
    (`apps/web/src/styles/surface.css`).
- `apps/share` declares its own hand-written radius and type set for an embedded
  frame (`apps/share/src/frames.ts`), with its own values (4 and 8px radii,
  rem sizes) for a sandboxed document that loads nothing. It does not consume the
  export yet.
- The export is a snapshot of the default theme. A custom theme's roles are the
  theme engine's; a consumer that wants them reads the theme export, not these
  defaults.
