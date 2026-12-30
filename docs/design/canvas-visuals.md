# Canvas visuals

This is the current specification for how a Canvas draws data, mockups, and
designs. [DESIGN.md](../../DESIGN.md#colour-roles-and-surfaces) owns the shared visual
language these blocks speak (palette roles, type, surfaces, focus), and
[Workspace](workspace-tool-lifecycles.md) owns where a Canvas opens and how it
behaves in a thread. Update this specification with an approved change,
following the [design workflow](README.md#changing-the-design).

## Data visualisation

Charts, metric blocks, tables, and timelines are one visual system, so a Canvas
reads as one document whatever kinds it mixes. These rules own the mark, the
ink, and the reading; a later block (treemap, heatmap, bar list, comparison
matrix) builds on them
rather than inventing a second chart language.

**Hue is for marks only.** Data colour appears on the mark — a bar, a line, a
slice, a scale cell — never on the chrome. A chart draws its series in the palette hues in every
style, Mono included, because the series are the data; the one exception is a
bar past a flagging reference line, which takes the line's status tone (see
Budgets and reference lines below). Every mark pairs its hue
with a second channel: a dash pattern on a line, a label in the legend, a value
in the disclosed table. Colour alone never carries a distinction, and under
forced colours the marks fall to system colours while the dash pattern and the
labels keep them apart.

**Categorical series order.** Six hues, assigned in a fixed order so a series
keeps the same colour across charts and legends: blue, orange, teal, rose,
violet, green (`--oct-series-1..6`, each pinned per mode, from
`packages/theme/src/chartSeries.ts`). Blue and orange lead because they stay
apart for every kind of colour vision, and most charts draw one or two
series. No series is amber or yellow: amber is the warning tone's, so a series
never reads as a warning (maintainer decision, 2026-12-22). A Canvas that follows
a design system replaces these with the design system's chart palette (or its
primary and secondary colours), and its accent with its primary colour, for
every typed block it holds; the tones, text, and the second channel stay as
here ([Project design systems](design-systems.md#where-it-is-used)). A Canvas
wearing a [look](canvas.md#looks) draws all six in the look's chart colours,
filling any it leaves out from its scheme, on every surface that draws a
chart, exports included. Octant's own looks and that scheme base keep amber
off their series too. The axis, grid, and label inks keep the roles below,
restated in the look's lines and inks. A seventh series
restarts the order, and the legend, the dash pattern, and the data table keep
them apart. A series label is drawn in `--oct-fg-2`, never in the series hue: a
12px label needs text contrast the mark's hue does not carry.

**Scales.** Ordered data — a heatmap cell, a bar list's length — uses one of two
scales, exposed as theme roles and derived from the palette
(`packages/theme/src/chartScales.ts`):

- `--octant-chart-sequential-1..5`, one hue from low to high, the teal family.
- `--octant-chart-diverging-1..5`, the red family through a neutral midpoint to
  the blue family: 1 the strongest negative, 3 the neutral, 5 the strongest
  positive.

Every step clears 3:1 against the workspace in light and dark, so a scale cell
reads on the surface it sits on. A custom theme inherits both scales or
overrides any step through a semantic override.

**Marks.** One set of specs (`packages/theme/src/chartMarks.ts`) is shared by the
on-screen renderer and the static SVG export:

- Bars: a 2px top corner, a 2px gap between bars in one category; bars touch
  only when a distribution's density is the subject.
- Lines: a 2px stroke with round caps and joins.
- Dots: a 3px radius, on a scatter point and on each line vertex.

**Axis and grid ink.** The axis is `--oct-chart-axis`, a hairline that reads as
a rule. The grid behind a cartesian chart is `--oct-chart-grid`, deliberately
fainter than `--oct-border-soft`: it repeats four times inside one small frame
and at border weight it reads as a table. The grid is a backdrop, never a frame;
gridlines stop short of the plot edges.

**Reading numbers.** One formatter (`formatCanvasNumber`) reads every number a
Canvas shows, in the renderer and in the static export. A chart, a metric block,
and a table column may name an optional `format`: `number` (the default, locale
grouping — 1,234,567), `compact` (1.36M), `percent` (a ratio where 1 is 100%),
`bytes` (base-1024 — 1.5 KB), and `duration` (seconds — 1h 2m 5s). Numbers use
tabular numerals so a column of readings aligns, and a number column's header
ends on the right edge its figures end on. Table headers read in the text
face, not mono. A label longer than its slot
truncates with an ellipsis rather than wrapping or shrinking.

**One tooltip.** Every chart mark has one hover and focus tooltip that names the
series and its formatted value. It is placed from the mark's own plotted
coordinates, offset above (or below near the top), so it never covers the
pointer, and it follows keyboard focus as well as the pointer. It has no
entrance motion.

**Title and callouts.** A chart may state its finding as a title (strong
weight, `--oct-text-base`) over a subtitle in `--oct-meta` that says what was
measured, both above the plot. A point's note is a callout set just above the
point in the text ink, never the series hue, at `--oct-text-xs` and the strong
weight, with a 5px halo in the surface colour (the export's ground in a
saved file or PDF, a look's own ground in a look) that closes the gaps
between its letters, so a gridline, a line, or a story step's series never
shows through its words; near either edge of the plot it reads inward. The point keeps a visible dot to
anchor it. Emphasis leaves the chosen bar in its series hue and draws the rest
of that series in the neutral ink, and on a line it keeps the point's dot. A
note and emphasis are always read aloud with the mark and listed in a Note
column of the disclosed table, so neither the halo, the position, nor the hue
carries the reading alone. Under forced colours a note is CanvasText and a
receded bar GrayText.

**Budgets and reference lines.** A reference line is a budget, a target, or a
limit the readings are judged against. It is a 1px hairline dashed 4/3 across
the plot, in its tone (a status role: `--oct-success`, `--oct-warn`,
`--oct-danger`, `--oct-accent` for info, or `--oct-fg-2` for neutral), never
an authored colour, with its label in the same role at `--oct-text-xs` and the
callout's surface halo. On an upright chart the label sits just above the line
at the right edge, and one within 14px of the line before it moves to the left
edge; on a chart on its side the labels sit above the plot at the line's
value, reading inward near either edge, and a label that would overlap the one
before it takes a row higher. A line that flags a side draws every bar past it
in its tone. The tone never carries the judgement alone: the bar crosses the
dashed line, its accessible reading and tooltip end with "above" or "below"
and the line's label, the legend keys the tone in words ("Above 16.7 ms
budget"), and the disclosed data table writes the same beside the reading and
lists every reference line with its value. Under forced colours a flagged bar
is hollow with a 3px CanvasText edge, the dash keeps a reference line apart
from a gridline, and every label is CanvasText.

**Log scale.** A log axis runs whole powers of ten, with the 2 and 5 between
them when it spans two decades or fewer; a gridline on a whole decade always
keeps its label, and another is dropped when it would sit closer to the last
one kept than a label's width. Bars measure from the axis floor, since a log
axis has no zero. A chart's unit is written after every reading, and once on
the largest gridline.

**Bars on their side.** A horizontal bar or grouped bar chart lists its
categories down a left gutter in the order the first series lists them, each
name whole up to 38% of the figure and cut with an ellipsis past it, in
`--oct-fg-2`. A category's bars stack one per series, 14px for one series and
10px each for several, with the 2px gap, and the figure grows taller with its
categories rather than thinning its bars. The value axis runs along the bottom.
A bar's written value follows its end in `--oct-fg-2` and tabular numerals, and
its note follows the value at the callout weight. An upright bar writes its
value just above its end (below for a negative bar) only when the value fits
its share of the category slot; otherwise the tooltip and the table carry it.

**Path labels.** A file label is read from the right: the directory is dimmed and
the file name is at full ink, in the code font.

**Treemap.** A hierarchy is drawn as squarified rectangles
(`packages/domain/src/canvasTreemapLayout.ts`): each leaf's area is a size
measure and its colour is a colour measure, and a group's reading is the sum of
its children, so the picture never states a total the leaves do not. The screen
renderer and the static SVG export draw the same deterministic layout. The size
and colour measures are switches in the block header; those switches, and a zoom
into a group (by click, breadcrumb, Escape, or right-click; arrow keys move
between cells and Enter zooms in), are view state and revise nothing. A colour
scale is sequential, diverging (centred on the mid-point of the colour domain),
or categorical by top-level group, and reads through the shared scale roles.
Cell labels are drawn only where they fit, and the disclosed table is the
accessible reading, sortable by each measure.

**Heatmap.** A grid is coloured by value
(`packages/domain/src/canvasHeatmapLayout.ts`). A `matrix` names its rows and
columns and carries a cell per coordinate with a value and an optional short
note; a `calendar` carries one reading per date and lays the days out on a week
grid whose first day comes from the locale, drawn at its own size and scaled
down only to fit a narrower Canvas. A matrix row label longer than its gutter
is shortened with an ellipsis; the table carries it in full. Both read a value through one of the
same two scale roles — sequential or diverging — with a legend that shows a
scale bar and its bounds. A coordinate the block does not list is drawn as an
empty dashed cell, apart from a zero reading. The screen renderer and the static
SVG export draw the same deterministic layout. A matrix's rows can be sorted by
their total and the cells can be walked with the arrow keys; these are view
state and revise nothing. The disclosed table is the accessible reading, and it
shows a missing coordinate as an empty cell rather than a zero.

**Bar list.** A ranking of magnitudes — the "hottest files" or "slowest tests"
panel (`packages/domain/src/canvasBarListLayout.ts`). Each row is a label, a
value, an optional second value, and an optional manifest source. Rows sort
largest first by default and a reader can flip the ranking to smallest first; a
tie keeps the author's order. The list shows a top N with Show all up to the row
budget, and both the order and the number shown are view state. A bar's length is its share of the largest value — the reading is
the length, so bars use the neutral ink, or the sequential scale when the
magnitude is the subject; a value is never negative. A label that reads as a
path uses the shared path style: the directory is dimmed and the file name keeps
full ink in the code font. A row that names a manifest source offers Open file
through the allowlisted open-source action, which the host reauthorizes. The
screen renderer, the static SVG export, and the Markdown and HTML export rank
the same list. The disclosed
table is the accessible reading of every row, including the rows Show all holds
back.

**Comparison matrix.** Options across the top, criteria down the side, and a
weighted score under each option (`packages/domain/src/canvasComparisonMatrix.ts`).
It is a native table on its own card. The card's ground is opaque, so the
criteria column stays pinned while the options scroll beneath it at phone width.
The region scrolls inside itself and takes keyboard focus. A cell reads as a
score, a short text, or a yes, partial, or no glyph. The glyphs differ in shape
(a filled check, a half disc, an empty ring with a dash) and are always written
beside the word, so colour never carries the reading. A score and each weighted
score draw a neutral-ink meter of their share of the criterion. A
lower-is-better criterion is turned round first, so a longer meter always reads
better. The highest score is set in strong ink and marked Highest. A full tie
marks none. The recommended option is the author's call, not the arithmetic's.
Its column is tinted with the foreground, ruled along the top, and badged with
an inverted Recommended pill, so emphasis is the ink, in every style. An
empty coordinate reads as not assessed, never as a zero or a no. Cell notes are
numbered in reading order and listed under the table. Ordering the options by
score is view state. The disclosed table reads one row per option. Under forced
colours the column keeps a system-ink rule, the badge an outline, and the meters
a framed track.

**Math.** A formula is typeset by KaTeX in the reading ink, never in a colour
of its own: fraction rules, radicals, and delimiters all take the current
colour, so a formula follows the theme, dark mode, and forced colours, and the
source may not pick a colour. A display formula sits on its own line inside a
focusable region that scrolls sideways, so a long line never widens the page at
phone width, with its caption centred beneath in secondary ink. An inline
formula sits in the prose line at the prose size. The drawn glyphs are hidden
from assistive technology and MathML carries the reading. **View source**
discloses the source as plain monospace text. A formula KaTeX refuses shows its
source in a dashed frame with "This formula could not be drawn." rather than
KaTeX's red error text. Under forced colours the formula is CanvasText and the
refused frame keeps a system-ink border.

**Metric tiles.** Consecutive metric blocks are gathered into one responsive
row of two to four tiles, and a metric's value is set large in tabular numerals
so a row of numbers aligns. A metric may name how its value reads (`format`), a
unit, a `delta`, and a `goodDirection` of `up`, `down`, or `neutral` so a
delta's tone is never guessed: a direction that agrees with the change reads in
`--oct-success`, one that disagrees in `--oct-danger`, and an absent or
`neutral` direction keeps the neutral ink so the arrow and the signed value
carry the reading. It may also carry a `sparkline` of at most 256 recent
readings, drawn as a glance with no axis, and a short `caption`. The value, the
delta, and the caption are the accessible numbers; the sparkline is decorative.
A metric judged against a `target` with a direction draws its value in
`--oct-success` when it is on the good side or exactly on the target and in
`--oct-danger` when it is not, and a line under the value says so in the same
tone. The interface never says "target" ([DESIGN.md: Voice](../../DESIGN.md)),
so where lower is better the line names a budget ("Within the 8.33 ms budget",
"Over the 16.67 ms budget") and where higher is better a goal ("Meets the
1,000 req/s goal", "Short of the 1,000 req/s goal"); with no direction the
line states the goal in the meta ink and the value keeps the reading ink.

**KPI dashboards.** A `dashboard` block lays the document's own metric,
progress, status, chart, and table blocks on a grid. It names each placed block
by id, so a block keeps one definition and its comments, and the grid is drawn
where the dashboard sits with the placed blocks drawn there instead of at their
own positions. The dashboard is a region named by its title, set in
`--oct-text-base` at the strong weight. A metric keeps its own tile; every other
cell takes the same face (a faint ring at `--oct-radius-sm` and
`--oct-space-3` padding), so the grid reads as one surface of tiles, and a
cell's comment marker and pin stand across its top edge rather than past its
side ([a card's controls](canvas.md#preview-and-placement-in-the-thread)). A one-line
status or progress keeps its own height beside a taller chart instead of
stretching into an empty panel. The grid answers its own width rather than the
window's, because a Canvas in a dock column sits in a wide window: below 36rem
it is one column (the dock and a phone), below 52rem at most two, and from 52rem
the declared columns (one to four, four by default) and spans. A tile takes one
column and a chart or table two unless the author names a span. Cells never
leave the order the author listed, so the single column and keyboard focus both
read in that order. Every placed chart keeps its disclosed data table. Under
forced colours each cell keeps a CanvasText edge. A dashboard's filters are
labelled pickers under its title, each label in `--oct-muted` at the xs size,
that wrap on a narrow grid; a cell they do not reach says so in a line of
`--oct-meta` under it
([Canvas](canvas.md#charts-and-dashboards)).

**Drilling into a reading.** Choosing a mark of a chart drawn from a sheet
keeps the arrow, as every control does. The rows behind its category open
under the chart, over a
`--oct-border-soft` rule, captioned with the category, the row count, and the
sheet in `--oct-muted`, beside a ghost Close. The rows are a table that scrolls
past 16rem, with each row's number on the sheet in `--oct-meta` tabular
numerals and every value formatted as the grid formats it.

**Small multiples.** A line, area, or bar chart drawn as small multiples is a
grid of equal charts, each titled by its series in `--oct-muted` at the xs
size and drawn in that series' hue, so the legend still keys them. Every small
chart reads the whole chart's value axis, so their heights compare. The grid
takes as many columns as keep each chart at least 180 pixels wide, at most
four, with an `--oct-space-4` gap; the export lays the same grid at its width.

**Tabs and columns.** A long Canvas arranges its blocks with `tabs` and
`columns`, which hold blocks of the same document. Tabs use the
shared surface tab strip (`.surface-tabs`): plain labels over a hairline, the
selected tab in the foreground ink with a 2px underline, wrapping onto a second
row rather than scrolling sideways. The strip is a `tablist`; the arrow keys,
Home, and End move between tabs and Enter or Space opens one. The open tab is
the reader's view state, so it is never written to the document and a shared or
exported copy reads every tab in order. Columns are two to four equal tracks
separated by the ordinary block gap, with no rule of their own; they fold to one
track when the Canvas itself is narrower than the tracks need (a container
query on the Canvas, not the window), so a sidebar Canvas on a wide display
still reads as one column. Metric tiles inside a tab or a track gather into a
tile row as they do in the document. A tab or a track may hold a KPI dashboard,
drawn exactly as it is at the top level; a dashboard never holds tabs or
columns, so nesting stops at tabs or columns, then a dashboard, then its tiles,
and a block is placed in only one tab, track, or cell. Under forced colours only
the open tab keeps an underline, in `Highlight`, so the selection never rests on
hue.

**Diagram marks.** A board's shapes say what a step is, not its colour: a
process is a square-cornered box, a decision a diamond, a terminator a pill,
and a node without a role the plain rounded box. The three shaped roles carry a
slightly heavier rule in the secondary ink; every node keeps the surface fill
and the foreground label. An edge is a 1.5px line in the axis ink; an `arrow`
ends in a filled head, and a `dashed` edge is a 6/4 dashed arrow for an
optional or asynchronous step, so the dash, not a hue, carries that. An edge or
a group may take a tone, which is a theme role (`--oct-accent`,
`--oct-success`, `--oct-warn`, `--oct-danger`, or the foreground for neutral),
never an authored colour: a toned edge and its head take the role's ink, and a
toned group is a region, a 9% wash of the role inside a solid 55% edge, with its
name in the secondary ink. Each tone sits beside a label that says what it
means. Groups never overlap, and an edge that would cross a box steps out
beside the column. Under forced colours every node is Canvas with a CanvasText
rule, edges and heads are CanvasText, and dashes and shapes keep the
distinctions.

From Canvas schema version 21 a node may also carry an `icon` and a short
`detail` subtitle, and a group a `parentGroupId`. The icon is one of sixteen
generic infrastructure names (`client`, `browser`, `mobile`, `server`,
`service`, `database`, `cache`, `queue`, `storage`, `cdn`, `gateway`, `auth`,
`function`, `external`, `user`, `analytics`); the list is closed and names no
product, so a renderer draws its own glyph. `detail` is at most 120 characters
and sits under the label. A group nests inside another up to three levels; the
domain policy refuses an unknown parent, a cycle, and a deeper chain. The share
carries them (share version 11).

The board, the preview, the HTML and sidecar exports, and a share draw them
from one domain layout. The icon is a 16px outline in the secondary ink at the
left of the node, drawn from stroke data held in the domain so an export needs
no image; the label centres in the room beside it. The detail is a smaller
second line in the muted ink, cut with an ellipsis where it would leave the box
(the full text is the node's tooltip and the Markdown reading's "label —
detail"). A decision draws its label alone: a diamond has no room at its
corners. A nested group is framed around its own nodes and its child frames, so
a child sits inside its parent however the nodes were placed; each level adds
one padding and one label height, a parent is painted beneath its children, and
sibling frames never overlap. A parent's own nodes take a band before its
children's bands.

Layout reduces crossings: nodes inside one group and rank are reordered by
barycenter sweeps down and up the ranks (twelve at most, over at most 1,024
edges), and the order with the fewest crossings is kept, so a diagram that
already has none keeps the order it was written in. The groups themselves keep
their declared order. The result is deterministic and pure.

**Gantt.** A plan's Gantt view is bars on days in a horizontally scrolling
frame: a 200px title gutter, week ticks (four-week ticks, or a multiple of four
weeks, on a long plan, so ticks stay a label apart) in hairline ink, and 16px
bars with a 3px corner. The track stops widening at 4096px, past which days
narrow below 2px and a bar keeps at least 2px. Days are calendar dates, named
in UTC so no reader's time zone moves them. A bar takes the plan's status
tones — to do is a faint foreground wash, doing the accent, blocked danger, and
done success — and its status is also written after the title, so the tone is
never the only channel. Dependency arrows are elbows in the axis ink. Tasks
without dates are listed under the chart as ordinary task rows. Under forced
colours bars are CanvasText, a to-do bar is outlined, and arrows are CanvasText.

**Tables.** A table is columns of a declared type and rows in the order the
author wrote. A column may name a `format` and a `display` of `text` (the plain
reading, the default), `bar` (an in-cell bar whose length is the value's share
of the column's largest reading), `heat` (a tint on the shared sequential
scale), or `status` (the value drawn as a badge). The value is always drawn with
the mark, never instead of it, so a bar and a tint are scan aids: under forced
colours they fall to system ink and the plain value remains the reading. A text
column whose values read as a path uses the shared path style, and a number
column is right-aligned in tabular numerals. Sorting (each sorted header
announces its direction with `aria-sort`; hiding the sorted column drops the
sort), a text filter, hidden and pinned columns, and grouping are view state
and revise nothing, so the exported and static forms keep the order the author
wrote; a table stores no default grouping, because which column to group by is
the reader's question rather than part of the data. **Group rows** groups by any
column's value: each group is its own row group whose header row is a
`rowgroup` header holding a disclosure button (`aria-expanded`), the value, and
its row count, optionally followed by a **Group summary** — the count, sum, or
average of a number column's filled cells, where an empty cell is not a zero.
Groups read in the grouped column's order (empty last) and follow its direction
when it is also the sort; the sort orders rows within each group, and the
filter applies first, so a count is what the reader can see and a group the
filter empties is gone. A collapsed group that holds open row threads shows
their count in its header. **Pin** in the Columns list moves a column to the
leading edge, after the comment gutter and in the author's order among pinned
columns, and keeps it there while the table scrolls sideways; pinned cells take
the gutter's warm surface and a hairline marks the last pinned edge, which
forced colours draw as a system-ink border. The header sticks through a scrolling table. Where comments
are available, a row the author gave an `id` carries a comment marker in a
leading gutter pinned to the left edge, so it stays in view while a wide table
scrolls sideways; the gutter takes the header's warm surface so the scrolled
columns never show through it. Like a
block's marker it shows on row hover or keyboard focus, and always with its
count once the row holds an open thread. A row without an id has an empty
gutter cell, and a table with no ids draws no gutter.

**Motion.** A chart transitions only on a state change — a legend toggle, a zoom
— never on entrance. A transition lasts at most 200ms and is off under
`prefers-reduced-motion: reduce` and when the workspace sets
`data-octant-reduced-motion="true"`.

**Funnel, radar, and sankey.** These draw at the figure's measured width in the
same system. A funnel centres each stage as a bar whose width is its share of
the first stage, with a faint neck of the stage hue between neighbours; the
stage name sits at the left in `--oct-fg-2` and the value with its share of the
first stage at the right, the share in `--oct-meta`. A funnel is one series and
draws no legend. A radar draws rings at round values from zero and a spoke per
axis in the grid ink, each series as an outline in its hue and dash over a 14%
wash, with a vertex dot per axis; focusing a vertex lists every visible series at
that axis in the one tooltip, and the legend toggles series. A sankey draws its
nodes as 10px columns and each flow as a translucent band in the hue of the node
it leaves, so a source can be followed to its endings; a hovered band, or every
band through a hovered node, darkens. Node names read into the gap beside their
column in text ink, and where two columns face across one gap they share it; a
node's total joins its name only where both fit. A crowded column closes its
gaps and the picture grows taller rather than squeezing a node below 4px, and a
chain with more columns than the figure holds at 56px apart draws wider and
scrolls sideways. The legend toggles nodes.
Under forced colours the washes fall away: radar areas and funnel necks become
outlines, and sankey bands become system-ink outlines told apart by their dash.

**Waterfall, bullet, and slope.** These draw in the same system as the others.
A waterfall's rises take the first series hue and its falls the second, and
its totals stand on zero in the text ink at 46%. Every bar writes its change
with its sign, so a fall reads as one without its hue. A dashed connector in
the axis ink carries each bar's end level across to the next bar. A bullet
row draws its bands behind the reading as greys that lighten as they rise:
the text ink at 16%, 10%, and 6%. The reading is a bar a third of the row
high in the first series hue. The target is a 2px tick in the text ink,
keyed as Goal by its shape. The row's reading is written 8px after the
furthest of its bands, bar, and target, so it stays beside its own row on a
wide window rather than at the axis's far end. A slope draws each series as
a line in its hue and dash with a dot at both ends, at most 520px between its
two axes, because a wider span flattens the slopes it exists to show. The
series name and first reading sit at the left end, and the last reading at
the right. Every reading and change is written to the places the chart's
readings share, so 8 reads 8.0 beside 7.5. End labels that would collide are
spread apart, and a moved label keeps a short leader in the axis ink. The legend of
a waterfall and a bullet is a fixed key, because they hold one series. A
slope's legend toggles its series. Under forced colours a waterfall's totals
and a bullet's bands fall to `GrayText` and the target to `CanvasText`, so
the shapes stay apart without their fills.

**Data stories.** A story's steps stand in one track with a 2px edge in the
grid ink at their left. Each is 40% of the view tall, so one crosses the
middle at a time; the last is only as tall as its text. A step's label is the
small size at the strong weight, and its text the small size at the reading
line height. A step waits in the meta ink, and the step being read takes the
text ink and an edge in it. Each label is a bare button with the shared focus
edge. The chart is pinned to the top of the view on the card's surface. In a
Canvas at least 44rem wide the steps take the left two fifths and the chart
the right three. Under the chart a line in the meta ink and the extra-small
size says which step it shows, the count in the secondary ink. A step that
highlights series draws the other series' marks and keys in the text ink at
24%. Under forced colours the current step's edge is `Highlight` and the other
series are `GrayText`. On paper each step is kept whole on a page.

**Review screenshots.** An image block that carries a finding leads its
caption with a badge (the design system's badge in the status tone, label in
the code font) and a title at the detail size and strong weight in the
reading ink; the caption follows in the meta ink. The badge's words carry its
meaning, so a reader without colour reads "P1" or "Fixed" all the same. Two
screenshots side by side are image blocks in a `columns` block, which folds to
one track in a narrow column.

**In the thread.** A visualization the agent asks to show inline (any chart,
a `map`, a dashboard, a table, math, a diagram, an image, a read-only `plan`
summary, a compact `choice` of up to 4 questions with no sections, or a
document-size design,
including one that runs script) is drawn by the same blocks in the reply's
card, as wide as the transcript column at any window width down to 390 px. Nothing in it widens
the page: a wide table, a long formula, a map stage, and a board scroll or pan inside their
own block. It shows whole up to 2,000 px, tall enough for a few metric tiles,
charts, a map with stops, and a review's screenshots to read without a click (a benchmark with
its screenshots is about 1,480 px at the thread's width; maintainer decision,
2026-12-03, raised from 1,200 px), and the part past it fades into
**Show the whole artifact** and the Canvas's open control, and the wheel stays
with the thread until the person focuses the expanded Canvas. A board drawn
there has no layout runtime, so it pans and zooms but its nodes do not move; a
`plan` drawn there gets no task-edit or Start runtime (view switching stays
local); a `map` defaults to its offline Web Mercator vector grid, numbered pins,
route overlays, stop list, and disclosed Data table, with an opt-in **Map tiles**
toggle (raster tiles dim gently in dark mode and hide under `forced-colors` so
vector marks stay in `CanvasText` on `Canvas`); and a single-question compact
`choice` without option descriptions draws as a horizontal quick-reply pill bar
with an optional `Other…` input and explicit **Send** button. A
mockup, a long or sectioned `choice` form, or a device-size design asked for inline is a preview card
instead: the row's live miniature drawn across the column (laid out at twice
the column's width and shown at half size, at most 280 px tall, faded at its
foot), inert and hidden from assistive technology, with the title and facts
beneath; the whole card opens the Canvas. Neither adds motion of its own, so
reduced motion changes nothing about them. The placement rule itself is in
[Canvas: Presentation](canvas.md#presentation-and-schema-versions).

**Empty and error states.** A chart with no series, a table with no rows, and a
timeline with no items keep their block's height and say so in `--oct-muted` text
rather than collapsing, so a document does not jump as data arrives. A block that
cannot be drawn fails closed to its plain reading and its disclosed data table;
it never shows a broken mark.

**Figures in a finished document.** A numbered block's caption sits under it at
the extra-small size: its label ("Figure 2.") in the reading ink at the strong
weight, then the caption in secondary ink, and the block is described by it. A
reference to the block reads in the link ink with a soft underline, and a
footnote call is a raised number in the link ink. The contents list and the
notes sit between soft rules in meta ink. Pseudocode, which has no language to
colour by, draws keywords in the accent ink at medium weight, comments in muted
italic, strings in the success ink, and numbers in secondary ink; a code
excerpt and a diff take the transcript's colouring
([Canvas](canvas.md#finished-documents)).

## Mockups and designs

A mockup is a
screen drawn from a closed catalog in a desktop, browser, tablet, phone, dock
panel, or custom-size frame — window, header, sidebar, navigation, stack, row,
grid, card, tabs, list, list row, heading, text, form field, select, button,
toggle, checkbox, badge, avatar, icon, image placeholder, table, modal, and
toast — and those controls are inert. The wireframe fidelity uses neutral ink,
hairline, and surface, never a hue; a tone is drawn as emphasis (a filled or
heavier outline). The styled fidelity draws the same tree with the active
theme's accent, status roles, and surfaces, so it follows light, dark, and an
imported theme. The frame's title band stands one step off the screen's body in
either scheme (an ink wash over the surface): in the page colour it drew a
near-black band across a grey screen in dark. Variants sit side by side and wrap below 260px each. The library wave reads
in the same neutral ink: a search is a field with the search glyph, a
progress and a slider a track (the slider's knob at its reading, never a
hue), a stepper a labelled track, pagination and a breadcrumb their labels, a
menu its label and a chevron, a footer its label, a hero a centred title and
lede, media and map a dashed placeholder box, a chat thread bubbles, and an
instance the subtree its definition holds. In forced colours every track is system ink
and the image box keeps the system frame. Numbered
callouts are ink marks on their node with the notes listed under the frame. In
forced colours every hairline is the system frame and a filled mark is system
text. A design is the author's own screens or slides: Octant draws
only the frame around them (a hairline, the surface behind, and a numbered
caption) and never restyles what is inside. On the board each frame is as wide
as its size allows (440px for a slide or desktop screen) and never wider than
the column, so a deck in a narrow side panel is not clipped; the box keeps the
page's aspect ratio from the first paint, and the page inside is scaled once
the board is measured. A frame's page loads only when the frame, or the frame
beside it, has come into view, and stays loaded after; a long deck therefore
opens as fast as a short one. Its player is a near-full-window dialog that
scales the screen to fit with the stage padding around it; a deck keeps the
current slide and its two neighbours loaded, the neighbours hidden, so a step
shows a page already drawn. A
design of `document` size is read in place instead: no caption, no player, the
full width of the Canvas column, and exactly as tall as its page, so it never
scrolls inside itself below a 12,000px cap.

## Design frame kit

A design drawn in the workspace theme (the default for a `document`, opt-in
for a device size) is part of Octant, not a picture of something else. Its
page receives, ahead of the author's own stylesheet:

- the semantic `--oct-*` tokens as the workspace computes them — ground,
  surface, ink ladder, borders, accent, status foregrounds and tints, chart
  series, the type scale, leading, weights, tracking, spacing, and radii — so
  the active theme, the style, increased contrast, and the interface font size all
  carry in, and the page redraws when any of them changes;
- the workspace's light or dark scheme; a document is transparent on the
  Canvas surface, a themed screen paints `--oct-bg`;
- Geist and Geist Mono, which the host installs into the page;
- the frame kit, a first-party stylesheet that uses only those tokens and
  system colours.

The kit's classes carry the `oct-` prefix: `oct-article` (the heading ladder,
lists, quotes, rules, and captions, with its headings, paragraphs, lists,
quotes, and captions held to a 72ch measure of the body face while tiles, tabs,
tables, callouts, grids, and code span the page's width, so every box in a
document shares one right edge),
`oct-eyebrow`, `oct-lede` (wrapped so no word stands alone on its last line),
`oct-muted`, `oct-grid`, `oct-card` with
`oct-card__title`, `oct-metrics` of `oct-metric` tiles (`__label`, `__value`,
`__delta--good` or `--bad`), `oct-badge` with an `--accent`, `--success`,
`--warn`, or `--danger` tone, `oct-score` (a filled label for a score or a
verdict, `--danger`, `--warn`, `--info` or `--success` from low to high: the
fill carries the tone and the words keep the strong ink, so a column of them
reads at a glance where a badge's tinted words would not; `--info` is the
first chart series rather than the accent, which may be any hue),
`oct-change` (one score on a line from 0 to 10, a dot at `--now` and a ring at
`--after`, both set in its `style`; the two numbers stand beside it as text),
`oct-callout` (a quiet note: the card surface
with one hairline all round, its tone, `--success`, `--warn`, or `--danger`, a
small dot in the tone's ink before its first line, and the meta ink without
one; a coloured side edge would make a note louder than the text it sits in),
`oct-table` inside `oct-table-wrap`, `oct-code`, and
`oct-tabs`. Tabs are radio inputs, each followed by its label, then one
`div.oct-tab-panel` per tab in the same order, at most eight tabs to a group;
the checked radio shows its panel, so tabs switch without script. Under
forced colours a badge and a score keep a system border and the chosen tab a `Highlight` underline. The kit never sets a
colour of its own, so a page written only with it matches the workspace in
every theme.

**Slides** (Canvas version 37). `section.oct-slide` is a 1920 by 1080 page
laid out in fixed pixels: 96 px side and 72 px top and bottom safe margins, a
12-column grid, and rows for the header, the body, and the footer. Its type
ramp is `--oct-slide-display` (120 px), `--oct-slide-title` (72 px),
`--oct-slide-subtitle` (44 px), `--oct-slide-body` (36 px),
`--oct-slide-caption` (26 px), and `--oct-slide-number` (240 px), so body text
never drops below 32 px. A slide takes one layout: `oct-slide--title`,
`--section`, `--statement`, `--agenda`, `--split` (`oct-slide__text-column`
beside `oct-slide__figure`), `--headline`, `--full-bleed` (the figure fills
the slide and the words sit on `oct-slide__scrim`, the slide's ground at 88%),
`--big-number` (`oct-slide__number` in the accent ink), or `--quote`; a
comparison is `oct-slide__columns` of `oct-slide__column`. Its parts are
`oct-slide__header` and `oct-slide__footer`, which repeat on every slide in
the meta ink, `oct-slide__eyebrow`, `__display`, `__title`, `__subtitle`,
`__takeaway`, `__text`, `__list`, `__caption`, and `__figure`.
`span.oct-slide__count` reads the `--oct-slide-label` token the host writes
into each slide's page ("3 / 12"), so the footer counts without script.
Builds are the host's: it writes, after the author's stylesheet, a rule per
build that hides the anchor before its step and plays its `oct-build-*`
entrance (`appear`, `fade`, `rise`, `scale`, `wipe`, over
`--oct-build-duration`, the panel duration, on the motion curve) at it, keyed
to the `data-octant-step` it sets on the page's root; under
`prefers-reduced-motion: reduce` or `data-octant-reduced-motion="true"` every
entrance is an appear.

**Page sections** (Canvas version 37). `oct-hero` (`__title`, `__actions`),
`oct-button` and `oct-button--primary` (a link drawn as a control),
`oct-features` of `oct-feature` (`__title`), `oct-testimonial` (a
`blockquote` and its `figcaption`), `oct-pricing` of `oct-plan` (`__price`,
and `oct-plan--featured` for the one to choose), `oct-faq` of `details`, and
`oct-site-footer`. Each uses the same tokens as the rest of the kit, so a
landing page built from them reads in the Canvas's look.

In a Canvas wearing a [look](canvas.md#looks), a themed design receives the
look's roles and scheme in place of the workspace's, and the kit's headings
take `--oct-font-heading`, the look's heading face, where the page sets it.
Elsewhere headings inherit the body face, as before. A brand design's frame
installs the bundled faces its tokens name under their plain names.

Under a look, the Canvas's own typed text reads as the kit's article: one
heading ladder (h1 at the `3xl` step with tight tracking, h2 at `xl` with
snug tracking, h3 at `lg` and h4 at `base` in the face's own spacing, each in
the strong ink and weight on the heading leading, with balanced lines),
paragraphs and list items that avoid a lone last word, and the 72ch measure on the running text rather than on the block, so a
typed document and a designed article read as the same kind of page. A deck's
slides keep their own layout
([Canvas: Slides in a layout](canvas.md#slides-in-a-layout-builds-and-the-presenter-view)),
in the look's faces and roles. Without a look, typed text keeps the
transcript's prose recipe and the block's own measure, and its heading blocks
step down under the Canvas's 22px title as a reply's do (h1 at the title's
`xl`, h2 at `lg`, the rest at `base`, in the strong weight): the page's own h2
drew a section heading at 44px under that title.

## Flow boards

A flow draws screens, so its board reads as devices connected by transitions
rather than as labelled boxes. Each screen draws at its declared size: a
mockup reflows through the same frame drawing the document uses at the node's
width (a phone 200px, a tablet 260px, a desktop or browser window 440px, a
dock panel 360px), and a design screen is its live page, scaled into the node
and lazy-loaded when it or its neighbour is in view, exactly as the design
board loads; the node keeps the frame's aspect from its viewport, so the
layout is pure and the exports draw the same picture. The screen's label sits
under it in `--oct-fg-2`; an edge is the diagram edge ink with an arrowhead,
elbowed between the screens it joins, and a transition that runs backward
steps below them rather than crossing the boxes. A tone is a theme role, as
on a diagram edge, and always sits beside a label that says what it means.

The board keeps the diagram board's interaction: zoom (0.25 to 4) about the
centre, pan, fit, focusable screens with arrow-key nudge, and a finished drag
journaled when the surface can; Fit never draws the screens below their
declared size, and a narrower column scrolls the board sideways. The screen's focus ring is the ordinary focus
outline, and a screen the person can drag says so with the cursor. Under
forced colours every edge falls to system ink and the arrowhead keeps the
direction; the outline under the board lists each screen and each transition
with its hotspot, so a reader who cannot use the board still walks the flow.

Play opens the design player's anatomy over the flow: a bar, a stage that
scales the current screen to fit, and a Go to list. A wireframe screen keeps its
device's height there, however little is on it. A hotspot is the one live
control in an otherwise inert drawing — a button in the accent that keeps
the ordinary focus outline — and it says what it does: the control's own
label. The Go to list reads in the secondary ink with each transition's label
and an arrow, so a reader who cannot tap a wireframe still reaches every
screen. The player keeps the workspace's one neutral focus edge and adds no
motion of its own.

## Verification

- Marks, scales, and number reading: `packages/theme/src/chartMarks.test.ts`,
  `packages/theme/src/chartScales.test.ts`, and
  `packages/domain/src/canvasNumberFormat.test.ts`.
- Deterministic layouts shared by the renderer and the static export: the
  treemap, heatmap, bar-list, comparison-matrix, chart-readings (value axis,
  flags, horizontal bars), and flow tests and snapshots beside their layouts in
  `packages/domain/src/`.
- Reference lines, flagged bars, horizontal and log charts, metric targets, and
  review screenshots on screen: `apps/web/src/canvas/blocks/ChartBlock.test.tsx`,
  `DataBlocks.test.tsx`, and `ImageBlock.test.tsx`.
- Palette and context-tone contracts: `apps/web/src/theme/visualLanguageContract.test.ts`.
- Frame kit: `packages/domain/src/canvasDesignFrameKit.ts` and its test, and a
  look's typed text and figures in the visual check's `canvas-look-*` scenes.
- Flow board: `apps/web/src/canvas/blocks/FlowBoard.test.tsx` and
  `packages/domain/src/canvasFlowLayout.test.ts`.
- Render changed blocks in light, dark, forced colours, and at phone width. A
  documentation-only move is not evidence of fresh rendered QA.

## Inline diagram proportions and retry loops

In a thread, a diagram board follows its drawing's natural aspect ratio. A
tall flow stays tall, with labels, icons, subtitles, branches, and arrowheads
readable in the conversation column. The surrounding inline Canvas keeps its
existing teaser and expansion controls; zoom and pan remain available without
layout-editing authority. The document workspace keeps its fixed board frame.

A self-loop uses two distinct ports on the same node and a return lane outside
that node, to the right for a downward flow or below for a rightward flow.
Automatic layout reserves space for the lane and its label before the next
sibling. Ports meet the actual node shape, including a decision diamond.
Authored relative positions stay fixed; when a neighbour blocks the usual lane, the
loop uses the opposite side where clear. Its label sits on the outside lane.
Solid and dashed arrows retain their
meaning, and the shared layout gives previews and exports the same visible
loop. Centre-to-centre routing would collapse a retry into an invisible line.
