# Application ground

The picture or drawn field behind the start screens, or behind every page, and how text is kept readable over it. It is chosen in Settings › Appearance. The two flat grounds it lies on are in [DESIGN.md: Window frame](../../DESIGN.md#window-frame), and what window glass does to it in [Translucency](../../DESIGN.md#translucency).

## The ground

The screen sits on the application ground, set as two plain
choices. What: one of the first-party Zen pictures, a person's photo, a field
of pulsing characters (the ASCII field), the pixel ground, a flowing color field, or
the plain page. A fresh install starts on the pixel ground's Ridges, behind the start
screens only: they keep the sky behind the heading empty. Soft glow, Graphite
and Sunset stay in the catalog as three Gradient pictures that each carry a light
and a dark print, so the ground follows the window's scheme; the stylesheet
swaps them by `data-octant-theme-mode`, and an effect prints the one the scheme shows. The eight
photographs (Landscape, Forest and Wood) have a light print too, so a person who picked one gets
daylight in a light window without choosing again (maintainer decision, 2026-12-28). Each is made
from its own dark file at the same size. Nordic fjord is the dark picture turned; snow, trees and
planks turned looked like a photo negative, so the other seven are the same place in pale tones. A settings row written before the ground
existed replays as the plain page it showed. Effect: the picture is shown as it is, pixelated,
dithered, or in ASCII, at a chosen pixel size and colour count; an animated picture is
printed from its still frame. ASCII prints one character per cell from the
ramp ` .:-=+*#%@`, picked by the cell's luminance, each drawn as a 5×5 bitmap
glyph in the cell's sampled colour over that colour at half strength, so the
picture reads as a character mosaic. The glyph table is one pure table in
`@octant/domain`, which the desktop's canvas and the phone's shader both read,
because a GL shader has no font and a system font would differ between the
two. An ASCII cell is never smaller than 10 pixels (a 5×5 glyph below that
reads as a checker pattern on a phone), and choosing ASCII at a smaller saved
size starts it at 14. On the desktop the saved size and colour count stay as they are, so
Pixelate and Dither come back as they were once ASCII or Off has been tried (2026-12-28;
until then ASCII left its own size behind, and the pixels came back as big blocks).
The ground at half the cell's colour keeps titles laid
over it readable. It has no
Colors dial. An ASCII print is always still: a wave pushing through
characters read as flicker, so it offers no Motion. Like every print,
increased contrast turns it off. Any other printed picture is still unless a person sets
its Motion to Wave: then a click on a start screen's empty space (never one on
a control or anywhere in the composer's box) pushes a ring outward
through its cells, each cell sampled from a little further in as the ring's
edge passes and lit toward the accent through the same dither, so the ring
stays in pixels; between clicks the print rests and draws nothing. A ground
saved with the retired dot pattern resolves to the plain page. The pixel ground
is the ASCII field's counterpart: a drawn ground of square cells, three CSS
pixels each by default, in the theme's primary ink at a few ordered-dither
levels (a 4×4 Bayer threshold; eight shades on a fresh install, four when a person first picks it), with the theme's accent
as one glow that dithers from accent into ink into nothing. It never carries
more than one accent colour. The ink is at most half opaque on a dark page, and
the accent at most about seven-tenths there; on a light page the ink is dark, at
most two-fifths opaque, and the glow stays about half as strong, so it stays
faint. A Scene chooses what it draws. Ridges is the one bold scene, a picture rather than a texture: five layered ridges from smooth noise, each a solid shape. The crest is a bright, crisp line two or three cells thick, at near full ink on the near layers and fainter on the far ones, and under it a dark dither that is clearly there at the crest and fades downward to black, so each layer occludes the one behind and reads as a shape. A round accent sun sits low toward one side, its core wholly inside the window within a wide soft dithered halo, with a valley cut under it, and the crests near it are rim-lit in the accent, fading with distance from it. The sky above is mostly empty, with a sparse haze near the horizon, and empty behind the heading and subtitle. Ridges carries its own peak opacities above the caps just given: ink up to 0.96 and the accent to full on a dark page, ink up to 0.8 and the accent to 0.72 on a light one, which stays a little lighter. Burst is a soft radial burst of about twenty rounded rays in the accent from
the top right corner, fading into dither, whose size breathes by a few per cent.
Drift is diagonal streaks in the ink, in loose bands that break up along their
length, with a few in the accent, sliding across the page. Your picture prints a
photo from the host's library in the same two tones: its brightness is stretched
to the photo's own range and printed in ink (dark ink on a light page, so shadows
take the ink there), and only its brightest warm cells take the accent, so a
sunset glows and a grey photo does not; it is read at the cell grid first, so it
costs no more memory than the grid. A ground saved before scenes existed has none
and draws Drift, the nearest to the drifting field it drew; a Picture scene
without a photo draws Drift too. Every scene is generated in code from a fixed
seed, so it looks the same each time, and none ships an image. Each scene is laid
out for what the window shows (a start screen that scrolls makes the ground as
tall as its content) and dimmed behind the start screen's content column, across its
full width and height, to a fifth of its strength (a sixth on a light page),
back to full 140px past the column's edge. Ridges dims each cell after printing
so even a two-shade crest stays faint behind the centred prompt and its
suggestions. Under the sidebar, where a
ground runs there, every scene keeps a third, before the sidebar's own ground lies
over it (below). All of that is for a ground behind start screens only. Behind
everything each surface brings its own calm (a thread's and a page's veil, a start
screen's wash, the sidebar's colour), so a scene and the ASCII field are drawn at full
strength all over. Dimmed there as well, a scene kept a thirtieth of its ink down the
middle of a thread or a page and less in the sidebar, and seemed to be missing (maintainer
report, 2026-12-28). In a Zen space the cards carry a fill of their own, so there too it is
drawn whole, from edge to edge (2026-12-28; until then a dark band ran down the middle of
the space). A ground whose scope is the start
screens is one layer in the window, a level under the sidebar
and the panes. A picture on a start screen keeps 24% of its strength at the
centre so its colour shows through the frosted prompt. This ground is shown
only while every pane holds a start screen
(a destination page hides it, and so does a thread beside a start screen, which
paints its own fill). Under Glass a start screen keeps the window's glass under
its ground, whichever scope put the ground there: one veil, half a second coat
of the window's own tint, lies in the pane's fill layer, so
the cells read and the screen stays glass, and the same start screen looks the
same with the ground behind start screens only or behind every page. It is half of
the coat and not of the denser ground the window paints
([Translucency](../../DESIGN.md#translucency)), which would draw every picture fainter. Before
2026-11-16 the start-screens scope painted the theme's opaque page under the
ground (a black slab in a window of glass) and the every-page scope lay the
ground on the bare glass, where it was barely there (maintainer report).
Reduced transparency and increased contrast keep the opaque page.

**The ground and the stage.** In a window wider than 680px a ground belongs to the
stage, whichever scope it has. It has the stage's own box, square to the window's edges
([DESIGN.md: Window frame](../../DESIGN.md#window-frame)), and the rail and the list
stay plain unless it also runs under them
(below). With the window opaque it lies on the
page's colour, so a picture that is dark or has faded out still leaves the stage a
step lighter than the list. The stage's top row holds the
headers, and beside a hidden sidebar the window's controls too, so the picture comes in from the top edge as it
goes out at the foot: 10% at the edge, a fifth of its strength one header row (42px)
down, and whole three header rows down. Held at the faint share for the row's whole height, a photo
in a light window drew the row as a white band across itself.

In the opaque material a start screen's ground also runs on under the sidebar, as
the same picture: a scene is composed for the
stage and continues to the left, so no seam and no second composition shows at the
sidebar's edge. There the picture stands still when a person goes from New thread to
Home and back, and when the sidebar opens or closes over it; only its calm follows the
words (2026-12-28). The rail and the list stand on the sidebar's
bare ground, so a picture that started at the rail drew
that edge through the rows; it runs from every edge of the window, and the sidebar's
own colour lies over it at 90% up to the stage, so it is a whisper behind the
names and the sidebar stays the darker of the two grounds. Behind start
screens a scene dims itself to a third there first, and the ASCII field to a fifth (a sixth
on a light page). The picture runs under the sidebar only where the
list can be read over it: not on a phone, not with the sidebar hidden, not under
Glass, and
not under reduced transparency or increased contrast, which start the ground at the
stage. On every other page the sidebar sits on
its plain ground. With the sidebar hidden the page's ground reaches the window's left
edge and the picture with it: whole behind the rail where it shows behind start
screens only, and stepped back to the sidebar's share there where it runs behind every page, easing in
over 24px past the rail. A thread is read on a veil there, and at full strength beside it the picture drew
a strip of itself down the window's edge. Ridges keeps the sky behind the heading
and its subtitle empty, so the sun sits low toward a corner and no cell lies under text. A quiet Home and
a Zen space have no heading there, so their sky stays whole. Motion is slow: ridges drift
a few cells a second, the sun and the burst breathe, the streaks slide. It runs at
fifteen frames a second, stops while the document is hidden or the ground is off
screen, caps its backing store at twice the display ratio, sets up in idle time,
and fades in over 1.2 seconds once it has drawn. Reduced motion, or Motion Still,
holds its first frame, the same one on every load. A click on a start screen sends the same pushing, accent-lit ring
through it at twenty-four frames a second for under two seconds. The effect
(Pixelate or Dither), cell size, shade count and scope are set as for any print,
and Settings › Appearance lists the ASCII field and the Pixel ground
side by side, the latter with its scene; choosing it for the first time opens Ridges, at four shades unless the person has set another count. Flowing is a drawn ground of large, soft, edgeless
colour that drifts like ink in water, and only when a person picks it. Four
stops are taken from the theme's accent in OKLCH — a near-black deep tone, a
dark saturated reading of the accent, a brighter accent tone, and a vivid glow
with a slight hue shift — so a change of accent recolours the field over about
600 ms. Dark mode is predominantly dark: near-black at the top-left, the dark
accent through the middle, and one luminous corner at the bottom-right, never
a pastel wash. Light mode inverts that ramp into a pale wash whose every stop
still clears WCAG AA against primary text. The field is painted in one GPU pass at about half
resolution and thirty frames a second, paused while the window is hidden or
the ground is off-screen, and falls back to a few blurred radial gradients
that use the same stops when that path is unavailable. A static grain at a few
percent of opacity and a quiet vignette sit on top of either path so the wash
does not band. It answers no clicks. Motion Still holds it on one frame; Wave
lets the colour keep drifting. Reduced motion holds it still. The ASCII field (Pulsing characters) is a canvas of small monospace letters and digits in the
theme's primary ink, at most 15% opaque, that shows only inside slowly drifting
patches and leaves the rest empty. Three patterns (round blotches, long
horizontal currents, rings) take turns every twenty seconds and cross-fade over
the last four. A person can set what the field draws (Settings › Appearance ›
**Adjust**, under the tiles while **ASCII** is the ground): its pattern (all in turn, as before, or blotches, currents or rings held alone, with no cross-fade; saved on pick), its characters (one to 64, one
code point per cell; whitespace and repeats are dropped, and controls, bidi and
format characters, combining marks and emoji are refused, so a refused text keeps the last good set),
its density (it moves both patch edges by 0.004 per point from the default 50: 100 shows more,
0 less) and its speed (the patches' drift and the glyph swap share scale by speed ÷ 50; 0 holds
one frame, as Motion Still does). Edits preview in the running ground at once and are saved when you let go of a slider or leave the field. Readability holds for any
set and density: the average ink is no heavier than the default field at the default density, and the peak ink is never above 15%. The field measures each glyph's mean alpha in one 7 × 13 cell and scales the peak by min(1, coverage of the default letters and digits ÷ coverage of the chosen set), and by min(1, the default field's mean patch strength ÷ the mean for the chosen pattern and density), so a block character or a dense field draws fainter; a set that inks less is not boosted. Increased
contrast and reduced motion behave as before, and a row without these values draws the default field.
A still sample beside the editable characters puts foreground text over the
current valid set on an opaque surface. Increased contrast hides the pattern,
just as it does on the page.
A photo ground comes from the host's background image library (at most 8 MiB and 4096 × 4096, PNG, JPEG or WebP). A person's first photo is shown as a built-in picture is, whole, at full strength and with no effect, and **Photo
strength** draws it fainter (2026-12-28; until then it started at 42% under a dither). A photo they have used before
keeps the strength and effect it has, and comes back with both after any other ground. It is the person's own picture, so it has no light print: a dark one stays dark in a
light window. The host refuses to delete a photo while it is showing, on its own or printed by the pixel ground.
_A ground comes back as it was left._ Each ground keeps what it draws, a picture or a photo
included, and an effect, cell size, shade count and motion of its own, saved with the theme so
they hold across a restart. Picking its tile on Settings › Appearance again brings it back with
them, after the plain page as after any other ground (2026-12-28; until then all grounds shared
one effect, so a print tried on one followed to the next). Where the ground shows is one choice for them all. A ground picked for
the first time starts with the effect and motion in use, except that a first photo has no
effect. A photo put aside for another ground before then, still at 42%, cannot be told from a
first one and comes back whole. A remembered photo is not showing, so it can be removed;
picking its tile then asks for another. An older build cannot read what a ground was left with, so the store version
advances with it, and a window on [an older host](host-protocol.md#request-and-response-decoding) saves the
ground in use without it (2026-12-28). The switch to a plain page is the first tile, **None**, and has
no row of its own: a second switch for one choice let a person lose their picture
to a click meant for the look (maintainer decision, 2026-12-23). Settings › Appearance shows the library as one row of thumbnails that holds its height from the first paint: the photo in use wears a ring and has no Remove, a hovered tile offers Remove, confirmed over the same tile, and adding says "Photo added.". While a ground shown everywhere covers the sidebar, the sidebar's own background is not drawn and its controls are disabled with a note; the saved sidebar values are kept.
A theme file carries the whole ground in use, and a plain page as a plain page: the grounds left
before it stay in the saved settings and are not written to the file. Importing one on a computer whose photo library lacks the photo it
names never leaves a broken ground: a photo ground becomes the plain page with the same tuning, a pixel
ground's Picture photo is dropped (the Picture scene then draws Drift), and a sidebar photo gives way to
the sidebar's default; Settings says so in one line under the import buttons ("The theme's photo is not
on this computer, so the background is plain."). If the library cannot be read, the theme is imported as it is. Behind the start screen's content column, across its full width and height, a field shown behind start screens only is dimmed to a fifth of its
strength (a sixth on a light page), as it is under the sidebar where it runs there, and comes back to full strength 140px past the column's
edge, so the heading, the cards and the composer stay on a calm page. The glyphs are painted once into a layer (a few per cent swap each
frame), and a frame only rewrites one alpha value per cell, so the cost does not
grow with the number of glyphs. It runs at about fifteen frames a second, and
stops while the document is hidden or the field is off screen. Its backing store
is capped at twice the display ratio and at about five million pixels, and its
setup waits for idle time. It fades in over 1.2 seconds once it has
drawn, sits behind the content with no pointer events and is hidden from
assistive technology. Reduced motion, or Motion Still, holds it on one still
frame and takes no rings. A click on empty ground (not on a control, a menu or a
dialog, and not the end of a drag or of a text selection) sends an uneven ring of
glyphs out across the field in the theme's accent, whose edge wobbles as it
grows, trailed by a fainter echo; about one click in six draws a heart instead.
The cells a ring crosses take the accent at the ring's strength (up to 90%
opaque) and scramble their glyphs faster, and the ring fades within two seconds.
Under the whole shell the field answers only a click on a start screen, never one
in a thread or a list. While a ring is alive the field runs at about forty frames
a second, and falls back to fifteen once it is gone. A saved choice always wins: only a fresh install and Reset take the default, the pixel ground's Ridges. Behind a
start screen every ground, the ASCII field and the dithered scenes included,
fades toward the foot of the window: full strength down to 55% of the stage,
then easing smoothly to the stage's own colour across the lower 45%, as a mask
on the ground layer under everything, so the composer and the lists under the
question always sit on a calm area. The ramp is the same in the light theme and
in the dark (the page colour under the mask is what the ground fades into), and
the dim behind the content column stays beside it, because the greeting and the
lists sit in that column.
_Behind a quiet Home_ ([Start screen](start-screen.md#home)), whichever setting put the
ground there, the ground keeps clear of the words in one shape that follows them. It is
clear from the stage's top edge down to the foot of the last section and 24px past the
columns at each side. Below it comes back over 240px. At the sides it comes back over 240px or
16% of the window, whichever is more, and slowly from the title down, so the shape is as wide as
the page at the top and has no corner. Behind the sentence an empty Home says in its middle
the ground is faint, 16% of itself, and comes back over 520px at each side of the words and 380px
above and below. So the words read over the brightest photo, a line of a drawn scene behind them is a
whisper, and there is no edge to see: a clearing of the words' own size was an oval hole in a
Flowing colour, dark or white.
Where nothing is written the ground is at its own strength: no dimmed middle column, no
clearing for a prompt and no fade at the foot, since none of them has anything to quiet
there. The shape is cut out of the ground, not laid over it, so it is the
window's own tone, opaque or glass (2026-12-28; until then a fade under the title, an oval
in the middle and a box of wash behind the sections met as patches of fog).

A person
may instead put the ground behind every page, on the stage,
and under the sidebar too when they ask for it. The sidebar lets through ten eighteenths of what a page does (`--octant-sidebar-keep`: 90% where a page keeps 82%, 73% where it keeps 52%). With the window opaque the ground runs from the window's edges with the sidebar's colour over it at that share. Under Glass that wash would be a second coat on the rail and the list, so the picture itself steps down to the same share left of the stage's edge and eases in over 24px past it ([Translucency](../../DESIGN.md#translucency)). Every
surface that shows text or information softens it beneath one uniform
edge-to-edge reading veil in the page's colour (`--octant-reading-surface-keep`), with no vertical center-column reading plate or gradient seam so backgrounds flow cleanly behind threads and shine softly through the translucent composer field (maintainer request, 2026-12-07): a thread (a Chat, Work or Code thread, a
side chat, an agent's own thread), a Project's page, every destination page
(Home, Inbox, To-dos, Board, Archive, Review, Pull requests, Issues, Projects, Agents, Automations, Artifacts, Image
generator) and Settings. The veil is the page's opaque colour at that share, with the window
opaque and under Glass alike, and the ground keeps its strength behind all of them. It starts at the stage's top edge, under
the pane's header, because a veil that started below the header drew it as a band.
_Why one veil._ Until 2026-12-28 a page under Glass laid a veil of its own see-through
ground, which cannot quiet a picture, so the picture itself stepped down to an eighth
while a page was up, and Settings painted the page over it whole. A person who had put a
background behind everything saw it in threads and nowhere else (maintainer request,
2026-12-27).

**How thick the veil is.** As thin as the ground and the theme allow, from 40% to 90%
(`readingVeil.ts`). The ground works it out and the document carries it
(`--octant-ground-veil`), and the page keeps 82% until it has.

- A picture may move the page by 18 greys in dark and 29 in light over all but a
  twentieth of it, the step wooden planks make, which reads as a surface to stand on. Its
  brightest points in dark, or darkest in light, may move it by 33 and 46 over all but a fiftieth,
  and never past where the theme's secondary ink reads at 4.5:1 (all 22 presets and
  every built-in picture, `readingVeil.test.ts`). A built-in picture's tones ride with the
  app. A photo's are read once it has loaded, from a small print of it with its own
  effect, and its strength counts.
- What Octant draws itself is as bright as its ink, so each has one veil:

  | Ground                         | Dark | Light |
  | ------------------------------ | ---- | ----- |
  | Drift                          | 40%  | 40%   |
  | Burst                          | 42%  | 40%   |
  | Ridges                         | 78%  | 70%   |
  | Your picture, printed as cells | 75%  | 40%   |
  | Flowing colour                 | 64%  | 40%   |
  | ASCII field                    | 52%  | 45%   |

_Why not one thickness._ Every ground lay under 82% until 2026-12-28. That quiets bright
planks and leaves nothing of a night sky or of the ASCII field, whose ink is at most 15%
opaque, so a person who had picked one saw a plain page. In a tinted theme it was too thin
the other way: over a bright picture the quiet text read at 3.7:1.

**Quiet text over a ground.** A page's meta ink takes the secondary ink, and so do a
transcript's times in an opaque window, except over the ASCII field, which is too faint to
need it. The sidebar's does over a picture, and over a scene or Flowing
colour shown behind everything, where Ridges took its times to 3.9:1 in a light window
and 4.3:1 in a dark one (dark since 2026-12-28).

A start screen (a welcome or a new thread) is the one exception and
stays open on the ground, but only its stage, with the ground behind start
screens or behind everything: behind everything never shows less than behind
start screens (with Glass off the pane fill under a start screen hid the ground
on Code Home, seen 2026-11-29). With the window opaque the shell lays one solid
fill under the stage's column, and a veil over that fill would hide the ground
whole. So with the ground behind everything the fill goes clear while every pane
in the stage is a start screen, a thread or a Project's page, and while a
destination page or Settings covers the panes, whatever they hold: each surface then lies on
the ground under exactly one veil. The rule names the pane kinds the contract
writes (`WorkspaceTab`), and `translucencyContract.test.ts` places every one of
them, so a kind that is renamed or added cannot lose the ground unseen. Under
Glass the shell lays no fill, and reduced
transparency and increased contrast keep it. A tool's pane is never on the
ground: a dock tile, the dock's overview and the bottom panel are the pane
colour, opaque, wherever a ground is on (beside a start screen and beside a
thread, on an opaque window and under Glass; `surface.css`), and a tool open in
the stage itself (a file, a terminal, a diff, a pull request, a browser, a preview,
a Canvas), alone or beside a thread, keeps the solid fill under the whole stage. The Environment
card floats over the stage and is a floating surface on `--octant-float-glass` with
the float fallbacks (whole under reduced transparency and increased contrast), not a
section at the sidebar's keep.
A fill at 94%, the sidebar's colour at 72% under a veil, and a blur of the
ground were each tried there, and the desktop window, which draws no backdrop
blur, showed the ground's cells and streaks behind a pull request's title and
the Environment rows (maintainer requests 2026-11-15 and 2026-11-16). The veil is one rule in `surface.css` keyed on the
pane kind and the destination layers, never a colour per screen; a page drawn
over the panes clears their veil so the two never stack. Increased contrast turns the ground off; reduced motion
shows an animated picture's still frame. It is chosen in Settings ›
Appearance. The phone shares the three Gradient pictures and the Pixelate, Dither and ASCII
effects, beside backgrounds and effects of its own, under Appearance › Background
([Mobile maturity](mobile-maturity.md)).
**A short thread.** Sending the first message does not take the ground away. While
a thread is shorter than its pane and at least 160px is empty between its last line and what stands under it,
a ground shown behind start screens keeps that empty room. It comes in 24px under the text, reaches its strength over the next
216px and fades out over the last 216px above the first thing under the transcript: the composer, a permission or question card,
the note field, a notice or the queue. No word stands on it, and it never shows between those and the composer. The
room is measured to there, not to the stage's foot, so a tall card leaves a whisper or nothing. The room
closes as the thread grows, and once the text fills the pane there is no ground
behind it; a thread longer than its pane never has one. It keeps to the stage, never
under the sidebar, and only a thread alone in the stage has it: in a split the ground
would lie behind both panes. A window 680px wide or narrower has no room for it. **None**
turns it off with the rest, and a ground behind everything keeps its veil behind every
thread, short or long.

When the ground runs behind everything, a start screen's reading column
carries a soft wash of the page's colour that fades out before the edges (under
Glass the wash is the colour the page is tinted with; until v7 the ground stepped down to
half instead, maintainer decision 2026-11-28). Its pane lays it from the stage's top
edge, as it lays a thread's veil: laid by the start screen itself, which starts under
the stage's top row, it began with a hard line across the stage there (2026-12-03). The
wash comes in over that row, because the stage starts a step under the window's top edge
and a wash at full strength left the step as a faint line. The question, the note under
it and the way to the tour also carry a
thin glow in the page's colour, in either material: under Glass Strong, Ridges'
full-strength dither ran under a start screen's words, and at a 900px window the
characters ran behind the hint (maintainer request, 2026-11-29).
The glow covers, blurs and recolours nothing else. The line under the composer's box
(the computer, the worktree, who may do what) is set in a quiet ink past the wash's end,
and no glow carries a quiet ink over a bright picture: it read at 1.8:1 over an aurora. So
it lies on a soft strip, the page's colour at 84%, feathered 8px past its words, whichever
setting put the ground there, and takes the secondary ink, except over the ASCII field
(2026-12-28). What a draft still needs before it can be sent (a provider, a model, a
Project) stands under that line on a strip of its own. A
conversation pane's header shares the conversation's reading surface, edge to edge, so
no text sits straight on a busy photo.
