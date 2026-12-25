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
"oct-radius-md": { "$type": "dimension", "$value": { "value": 12, "unit": "px" } },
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

A theme's roles are written once and painted in two materials, so a role can have
three values. `resolveEffectiveTokens` (`packages/theme/src/fallback.ts`) returns
them side by side:

| Value       | What it is                                     | Who reads it                                                                                                                                                                                        |
| ----------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| As written  | What the preset, the person or a plugin gave   | The theme editor and Custom's seeds; a theme file and a token file exported from the app (`exportThemeTokens`); the phone; the desktop's approval window; the answers and lines of a card that asks |
| Painted     | The role as an opaque window paints it         | Every `--octant-*` role in the renderer's stylesheets, the code editor and the terminal                                                                                                             |
| Under Glass | The workspace and sidebar colours of the glass | The window's two grounds ([Translucency](../../DESIGN.md#translucency))                                                                                                                             |

A person therefore edits, saves and shares the colours they chose, and the window
moves them only by the rules here (`paintedRoles`, `packages/theme/src/contrast.ts`):

1. **The page.** `app-background`, `chrome` and `workspace` are the page's colour,
   which stands a step off the theme's workspace colour in most dark themes and in
   the default light one
   ([The page and what is painted](../../DESIGN.md#colour-roles-and-surfaces)).
2. **Steps from the page.** `sidebar`, `floating`, the three `control` roles,
   `selection`, `border` and `border-strong` move by the same distance in OKLab as the
   page did, lightness and tint alike, so each keeps the step it was drawn with.
3. **The sidebar beside the page.** It is at least 0.03 of OKLab lightness darker than
   the page, in its own hue, with black as the floor.
4. **Words.** `text-muted`, `text-secondary` and the hued text roles (accent, success,
   danger, warning, addition, deletion) are deepened only where they would miss 4.5:1
   on a surface they are read on: the first two toward the reading ink, the hued ones
   in lightness with their hue kept.
5. **What a person set stays set.** A role with an override of its own is painted as
   written, whatever the rules above would do to it.

Every other role is painted as written: the strong, reading and faint inks, the
accent, the strong divider, the status surfaces and the palette.

_Why._ A theme's fills and lines are chosen against its workspace colour. With the page
a step off that and the rest left behind, a dark control stood at 1.01:1 on the page
under it. Moving the stored values instead would have rewritten every saved theme and
every override in it.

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

Reach for a role, not a number. The rules below are DESIGN.md's; the section
that owns each is named.

**Type** ([Type](../../DESIGN.md#type)). The interface is 14px by default in the platform
face; code and identifiers use `--oct-font-mono`. There are eight roles and the
export carries each recipe as `--oct-role-<role>-{family,size,weight,tracking,leading}`:
title, title-hero, page-title, section-label, row-label, row-detail, meta,
meta-mono. A role exports only what its recipe sets: tracking exists for the
title, the hero and meta-mono alone, because text of 17 steps and under keeps
the face's own spacing, and meta-mono's size is one step under the meta line
(`--oct-text-2xs`). The hero exports size, tracking and leading only, so a consumer takes
its family and weight from the title role. A title is never the size and weight of the text it heads. Weights are
one ladder: regular for reading, medium for labels and names, strong for
emphasis (400, 500 and 600, with smoothing on or off), and `--oct-weight-title` for the large title alone. Nothing is set
between steps (no 11.5 or 12.5px), and every step is drawn on a whole pixel.

**Spacing** ([Spacing](../../DESIGN.md#spacing)).
A 4px scale: `--oct-space-1` to `--oct-space-12` (4, 8, 12, 16, 20, 24, 32, 48).
Use a gap for stacks and groups. A padding or margin off the scale is a defect.

**Control and row heights.** `--oct-rail-button-h` (28px) is the height of an
icon control and of the default button; `--oct-menu-row-h` (28px) is a menu or
picker row. `--oct-nav-row-h` (32px) is a navigation or list row.
`--oct-rail-face-h` (36px) sets the rail buttons and the mode row height.
`--oct-pane-header-h` (42px) is every header on the window's stage,
`--oct-window-row-h` (44px, that and the 2px above it, `--oct-sheet-top`) is where the sidebar and
a pane's body start, and `--oct-toolbar-h` (44px) is a header that is not on the
stage. `--oct-control-height` and
`-sm` (44 and 34px) are the touch sizes, not the desktop default.

**Radius** ([Radii](../../DESIGN.md#radii)). Four numbers and
a round exception. A control's outline is `--oct-radius-sm` (8px): every button,
field, tab, menu and option row, filled list row, chip, and a capsule or track
that only groups controls. A container's outline is `--oct-radius-md` (12px): a
card, panel, well and a bubble. A floating surface (a menu, popover, select list,
hover card, palette, toast) and approval cards use `--oct-radius-lg` (16px).
The composer at every height, dialogs and sheets use
`--oct-radius-xl` (20px).
`--oct-radius-inset` (8px) is an object resting inside a container.
`--oct-radius-pill` is only for what is inherently round (a switch's track, an
avatar, a status dot, a count badge, a spinner, a meter); never a control. A part
inside a control takes the control radius less the padding between them, never
below 2px, and a control inside a container keeps the control radius whatever
the container's. A radius is a token, `0`, `50%`, or the 1 to 4px of a chart
mark, never a bare pixel value. There is no `--oct-radius-composer`.

**Hairlines.** Panes and the lines between rows are divided by one 1px line in the
ink at 10% (`--oct-hairline`; the app's pane line, the one beside the sidebar included, is ink 9% in
dark and 14% in light);
`--octant-border` is a card's edge on a surface that draws one, and
`--octant-border-strong` is a field's edge. The line must register on the
surface it separates, so never hand-pick a grey.

**Colour.** Ink is `--oct-fg` (primary), `--oct-muted` (labels and detail) and
`--oct-meta` (timestamps, hints). A fact in a list is its name in muted ink and
its value in primary ink. The accent marks what is chosen (a checked box, a
slider) and is never a button's fill or decoration; status colours always travel with text or a
shape. Normal text holds 4.5:1, large text and non-text marks 3:1
([Accessibility](../../DESIGN.md#accessibility)).

**Icons.** Four sizes, each a drawing of its own and never a scaled one:
`--oct-icon-xs` (12: disclosure chevrons and status marks), `--oct-icon-md`
(16: the default and every control but the rail's, a header's too),
`--oct-icon-lg` (20: an empty state's mark, a dialog header) and 24, the icon
rail's controls alone, which has no token because the drawing carries its own
width and no rule sizes it (maintainer decision, 2026-12-09). Icons are filled
shapes in `currentColor`, with no stroke to set
([Icons](../../DESIGN.md#icons)). `--oct-icon-sm` (14) is not an icon size: it
is the box of a checkbox and the marks the ask cards draw in CSS.

## The app feel

Controls stay compact and flat, and so do the window's frame and, by default, its cards. Each rule names the section that owns it. Where a rule is
in the stylesheets and not in DESIGN.md, it is marked **implemented, not
specified** with its `file:line` at the time this page was written.

### Workspace and card depth

Source: [Depth](../../DESIGN.md#depth).

The window sets `data-octant-depth` to `flat` (default), `subtle` or `raised`.
The Appearance sample resolves the same roles in its own colour scheme. An ordinary card,
a board card and the selected thread use `--octant-depth-sheen` and
`--octant-depth-shadow`. Flat, increased contrast and forced colours set
both to `none`. The window's frame, control fills, overlay separation, composer and
decision card paint are independent of this setting.

| Level      | What it is                                                                           | Tokens                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| 0 Ground   | The sidebar's ground: the rail and the sidebar's rows, with nothing drawn round them | `--octant-sidebar-opaque`, no shadow                                                                         |
| 1 Pane     | The page's ground beside it; its panes are flat and share edges                      | `--octant-workspace`, one 1px line where it meets the sidebar and between two panes, no corner and no shadow |
| 2 Card     | An ordinary in-page card                                                             | `--octant-card-surface`, hairline, and the chosen depth, none by default                                     |
| 3 Control  | A filled button, a chip, a segmented thumb                                           | `--octant-control`: a flat fill                                                                              |
| 3 Well     | A segmented track, a capsule of buttons, a stepper, a search                         | `--octant-well` or the field fill, one hairline at most                                                      |
| 4 Floating | A menu, popover, hover card, toast, dialog, sheet                                    | `--octant-float-glass` over `--octant-float-blur`, one hairline, `--octant-shadow-pop`                       |

- **The resting shadow tokens are `none`** (`--octant-shadow-xs`, `-sm`, `-md`,
  `-lg`, `-control`, `-control-pressed`, `-selected`, `-well`, `-primary`), kept
  as names so a recipe reads what a surface is. The primary button is the strong
  ink as one flat fill.
- **A well is a flat fill**: darker than what it is in (`--octant-well`), no
  inner shadow.
- **A card is for one object a person acts on as a whole**, not for a plain list,
  an empty state or a header.
- **Popups follow the workspace.** The theme derives the opaque base for
  menus, pickers, dialogs and sheets from the page's colour with 4% white
  in dark and 75% white in light, mixed in sRGB. An explicit floating override
  wins in its mode. Controls, hover, pressed states and internal dividers
  mix in 4%, 7%, 10% and 10% strong ink respectively. Keep the choice check
  visible when another row has focus. Only the pointed-at or focused menu
  row gets a fill.
- **Menus are frosted in a browser and opaque on desktop.** Browser menus
  draw the popup at 90% in dark and 94% in light over a blur. Desktop menus
  use the opaque theme float without blur, including under Glass. This also
  covers popovers, selects, comboboxes, typeaheads, the command palette and
  the widget gallery. Dialogs and the
  Settings page stay opaque ([Translucency](../../DESIGN.md#translucency)).
  A float takes a backdrop filter only through `--octant-float-blur`
  (`bun run ui:check`). The pop shadow draws one outer hairline and the
  lift, so a floating surface sets no border. A reduced-transparency or
  increased-contrast preference puts the opaque `--octant-float` back. What sits
  on a floating surface steps up from it (`--octant-float-control`, `-hover`,
  `-pressed`, `-line`).
- **Panes are flat.** They share edges on the page's ground, which runs to the
  window's edges with no outline or corner of its own, so a pane has
  no shadow (it would fall on its neighbour); only the one line divides it from
  the next.
- **The row being shown is a flat fill**; the row under the pointer is a lighter
  wash. Here and pointed-at are two states.
- Forced colours drops every shadow, so a popup, card or chip takes a 1px
  system-colour border there; increased contrast takes the strong border.

### Density

Source: [Type](../../DESIGN.md#type),
[Spacing](../../DESIGN.md#spacing).

- The interface is 14px by default, on whole pixels: names and running text are 14px, a task
  title is 15px at medium weight with 21px leading, and facts use 13px on
  18px. Reserve 12px on 16px for captions. Nothing essential sits under 12px at the
  default size and above.
- Controls are 28px tall by default (20, 24, 28 and 32 across the sizes), rows
  32px, a menu row 28px, a header on the stage 42px. A page that sets a bigger control
  for a desktop surface is not using the system.
- Padding is on the 4px scale and small: a button's inline padding is
  `--oct-space-2`, a card row's is `--oct-space-4`.
- Implemented, not specified: the default control's 28px comes from the button
  recipe's rem step rounded to a whole 2px
  (`apps/web/src/ui/shadcn/button.tsx:62`), and the only 28px tokens are
  `--oct-rail-button-h` and `--oct-menu-row-h` (`octant.css:224`, `:237`).
  `--oct-control-height` is 44px (`octant.css:214`), the touch size, which
  DESIGN.md states as "44px by default".

### Alignment

Source: [Spacing](../../DESIGN.md#spacing),
[Page shell](../../DESIGN.md#page-shell), [Settings page](../../DESIGN.md#settings-page).

- **One gutter per surface.** A page has one inline inset and everything stands
  on it. A grouped card takes a 16px inset for everything inside, including
  content that is not a row, and its row hairlines are inset by the same 16px so
  the line starts where the text does. A Settings section has no card: its rows
  and its hairlines start where its heading does.
- **Text and icons share a left edge within a surface.** A Back control's glyph
  sits on the content's left edge; every leading icon in the sidebar stands on
  the nav inset (`--oct-nav-inset`), so no row's text begins to the left of
  another's.
- **Icon columns have one width.** Navigation, the Project tree and the thread
  list use the same icon column; the title sits after it. In the recipes the icon
  column is `--oct-icon-lg` wide and the glyph `--oct-icon-md`, centred in it.
- **Controls on a row share a centreline.** A pane's header, the window's controls, a
  tool's bar and the bottom panel's toolbar are all `--oct-pane-header-h` high, so a
  28px tab and a 24px or 28px icon control sit on one line.
- **Optical alignment of icons with text.** Centre a glyph in a grid box the size
  of its column rather than nudging it with margin. Implemented, not specified:
  the one baseline nudge in the stylesheets is the spinner's
  `vertical-align: -3px` (`octant.css:1947`); DESIGN.md has no rule for an
  icon beside a line of text, so a consumer should centre with `align-items` and
  check the result by eye at 13px.

### Behaviour that makes it feel native

Source: [Motion](../../DESIGN.md#motion),
[Type](../../DESIGN.md#type),
[Accessibility](../../DESIGN.md#accessibility).

- **No text selection on chrome.** Words in the chrome do not select when the
  pointer drags across them; reading matter (a message, a diff, a value, an
  error, a field) opts back in. Pictures and links do not lift off as drag ghosts.
  Recipes: `.oct-root` turns selection off and `.oct-selectable` turns it on.
- **The pointer stays an arrow on controls**, disabled ones too. The hand is for a
  real link only.
- **Focus rings only for keyboard focus.** The edge is one neutral outline
  (`--oct-focus-edge`) and shows only on `:focus-visible`; a pointer press paints
  nothing, and a dialog handing focus back to its opener paints no ring after a
  click. A control filled with the accent inverts the edge to
  `--oct-focus-edge-on-accent`. Implemented, not specified: the edge's geometry,
  a 2px outline inset by 2px so it moves no layout and a scroller cannot clip it
  (`octant.css:468`), and the pointer-modality switch that suppresses it
  (`octant.css:518`; DESIGN.md names `data-octant-input` but not the CSS).
- **Instant press feedback.** A press darkens the fill on the same frame: the recipes
  turn the transition off while a control is pressed, and there is no scale. A disabled control is drawn at `--oct-disabled-opacity`
  with no hover fill and no pointer events.
- **150 to 200ms motion with the standard easing.** Colour settles in
  `--oct-motion-fast` (150ms) with `--oct-ease-color`; geometry and overlays in 150ms
  with `--oct-ease-motion`, and an overlay leaves faster, in `--oct-dur-fast`
  (100ms). There is no decorative entrance and no ambient motion behind work.
  Only opacity, scale and translate change on an overlay. A dialog, a sheet
  and the sidebar's slide settle on `--oct-ease-spring-surface`, a damped spring in
  CSS `linear()`; nothing else takes it.
- **Respect reduced motion and reduced transparency.** Under
  `prefers-reduced-motion`, or Octant's own Reduce motion setting, transitions (the
  spring included) and animations stop without removing state;
  a running indicator keeps a shape that reads as busy. Under
  `prefers-reduced-transparency` frosted panels go solid.
- **Platform face, smoothed, at the plain weights.** The platform face with grayscale smoothing at
  400, 500 and 600 (Smooth text off returns the system's fuller strokes at the same weights),
  normal tracking on everything under display size, `text-rendering: optimizeLegibility`, no
  synthetic bold.
- Implemented, not specified: `text-wrap: pretty` on paragraphs and `balance` on
  headings (`octant.css:452`, `:458`); tabular figures wherever a number is
  compared (`apps/web/src/styles.css:829`, `:1108`; DESIGN.md names them per
  surface, never as a rule); `font-optical-sizing: auto` (`octant.css:434`).

## Appendix: minimum recipes

`recipes.css` is the complete set. It is plain CSS with no colour literal, radius
or shadow of its own; a few tints are mixed from exported colour tokens. A test
refuses a raw colour or a token the export does not define. Add `class="oct-root"` to the page and use:

| Recipe      | Classes                                                                                               | Built from                                                                                                 |
| ----------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Button      | `oct-button`, `--primary`, `--ghost`                                                                  | `--octant-control`, `--octant-accent`, `--oct-radius-sm`                                                   |
| Icon button | `oct-icon-button` with an `svg`                                                                       | `--oct-rail-button-h`, `--oct-icon-md`                                                                     |
| Field       | `oct-field`                                                                                           | `--octant-border-strong`, `--octant-control-hover`                                                         |
| Card        | `oct-card`, `oct-card__row`                                                                           | `--octant-card`, `--oct-hairline`, `--oct-radius-md`                                                       |
| Well        | `oct-well`, `oct-segmented`, `oct-segmented__item`                                                    | `--octant-well`, `--octant-shadow-well`, `--octant-shadow-control`                                         |
| Menu        | `oct-menu`, `oct-menu__row`, `oct-menu__rule`                                                         | `--octant-float-glass`, `--octant-float-blur`, `--oct-hairline`, `--octant-shadow-pop`, `--oct-menu-row-h` |
| Pane layout | `oct-panes`, `__sidebar`, `__stage`, `__band`, `__body`, `oct-nav-row`                                | `--oct-hairline`, `--oct-sidebar-w`, `--oct-pane-header-h`, `--oct-radius-md`, `--oct-nav-row-h`           |
| Type roles  | `oct-type-title`, `-page-title`, `-section-label`, `-row-label`, `-row-detail`, `-meta`, `-meta-mono` | `--oct-role-*`                                                                                             |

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
after a token change: soft corners, flat fills and hairlines are the pass
condition; a bevel, a gradient or a drop shadow on a resting control is a
regression.

## Known limits

- The export carries each token's default value. The app overrides some of them
  by context, and the export does not:
  - Glass (`.shell.shell--material-translucent`, `apps/web/src/styles/shell.css`)
    replaces the card fill with a tint of the ink and paints the sidebar's and the
    page's colour as two see-through grounds at one density, with every pane clear on
    them;
  - `--oct-contrast-scale` (1 unless a Custom preset sets a step) scales the
    washes and the hairline;
  - some layers repoint `--oct-surface` (`apps/web/src/styles/surface.css:994`
    to the card fill, `:1009` to the floating surface under reduced
    transparency);
  - increased contrast swaps the three text roles for their high-contrast values
    (`apps/web/src/styles.css:4835`);
  - at 680px and narrower the hero title's size is replaced by `--oct-text-2xl`
    (`apps/web/src/styles/surface.css:665`).
- `apps/share` declares its own hand-written radius and type set for an embedded
  frame (`apps/share/src/frames.ts`), with its own values (4 and 8px radii,
  rem sizes) for a sandboxed document that loads nothing. It does not consume the
  export yet.
- The export is a snapshot of the default theme. A custom theme's roles are the
  theme engine's; a consumer that wants them reads the theme export, not these
  defaults.
