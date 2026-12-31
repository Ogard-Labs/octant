# Application ground

The picture or drawn field behind the start screens, or behind every page, and how text is kept readable over it. It is chosen in Settings › Appearance. The two flat grounds it lies on are in [DESIGN.md: Window frame](../../DESIGN.md#window-frame), and what window glass does to it in [Translucency](../../DESIGN.md#translucency).

## Decided

The maintainer's wishes about how the grounds look.

- The photographs have a light print too, so a light window gets daylight (2026-12-28).
- The plain page is the first choice, **None**, with no second switch for it (2026-12-23).
- A ground shown behind everything is really seen there, in every thread and page alike (2026-12-27).
- Text over a ground has one even veil from edge to edge, with no plate behind the reading column (2026-12-07).
- A tool's pane and the Environment card never stand on the ground (2026-11-16).
- The words of a start screen read over any ground, also with a ground behind everything (2026-11-29).

## The ground

The screen sits on the application ground, set as two plain choices: what it is, and where it shows.

**What it is.** One of the first-party pictures, a person's photo, the pixel ground, a field of pulsing characters (the ASCII field), a flowing color field, or the plain page. A fresh install starts on the pixel ground's Ridges, behind the start screens only. A saved choice always wins: only a fresh install and Reset take that default. A settings row written before the ground existed replays as the plain page it showed, and a ground saved with the retired dot pattern resolves to the plain page.

**Where it shows.** Behind the start screens, or behind every page. It is one choice for all grounds.

**None** is the plain page. It has no other switch, since a second switch for one choice let a person lose their picture to a click meant for the look.

**A ground comes back as it was left.** Each ground keeps what it draws, a picture or a photo included, and an effect, cell size, shade count and motion of its own, saved with the theme so they hold across a restart. Picking its tile again brings it back with them, after the plain page as after any other ground. A ground picked for the first time starts with the effect and motion in use, except that a first photo has no effect. An older build cannot read what a ground was left with, so the store version advances with it, and a window on [an older host](host-protocol.md#request-and-response-decoding) saves the ground in use without it.

### Pictures

The pictures are the first-party Zen pictures: Soft glow, Graphite and Sunset, which are Gradients, eight photographs (Landscape, Forest and Wood), and Signal, the wave of dots from Octant's website (Abstract). Each carries a light and a dark print, so the ground follows the window's scheme. The stylesheet swaps them by `data-octant-theme-mode`, and an effect prints the one the scheme shows. A photograph's light print is made from its own dark file at the same size and shows the same place in daylight, never a photo negative. Signal's two prints are the same wave, dot for dot, in light inks on near-black and in dark inks on near-white.

An older build cannot read the name of a picture added since, so the store version advances with it.

**Effect.** A picture is shown as it is, pixelated, dithered, or in ASCII, at a chosen pixel size and colour count. An animated picture is printed from its still frame.

An ASCII print has one character per cell, picked from the ramp ` .:-=+*#%@` by the cell's luminance and drawn as a 5×5 bitmap glyph in the cell's sampled colour, over that colour made fainter so titles laid over it stay readable. The glyph table is one pure table in `@octant/domain`, which the desktop's canvas and the phone's shader both read, because a GL shader has no font and a system font would differ between the two. An ASCII cell is never smaller than 10 pixels, below which a glyph cannot be told, and choosing ASCII at a smaller saved size starts it at 14. On the desktop the saved size and colour count stay as they are, so Pixelate and Dither come back as they were once ASCII or Off has been tried. ASCII has no Colors dial and no Motion: a wave through characters flickers.

**Motion.** A printed picture is still unless a person sets its Motion to Wave. Then a click on a start screen's empty space (never one on a control or anywhere in the composer's box) pushes a ring outward through its cells, lit toward the accent. Between clicks the print rests and draws nothing.

Increased contrast turns every print off.

### Your photo

A photo ground comes from the host's background image library (at most 8 MiB and 4096 × 4096, PNG, JPEG or WebP). A person's first photo is shown whole, at full strength and with no effect, and **Photo strength** draws it fainter. A photo they have used before keeps the strength and effect it has, and comes back with both after any other ground. It is the person's own picture, so it has no light print: a dark one stays dark in a light window.

Settings › Appearance shows the library, with the photo in use marked. The host refuses to delete a photo while it is showing, on its own or printed by the pixel ground, so that one has no Remove. The others offer Remove, which asks first, and adding says "Photo added.". A remembered photo is not showing, so it can be removed; picking its tile then asks for another.

### Pixels

The pixel ground is a drawn field of square cells, printed by an ordered dither in the theme's primary ink with the theme's accent as one glow. It never carries more than one accent colour, and it stays faint: fainter on a light page than on a dark one. Every scene is generated in code from a fixed seed, so it looks the same each time, and none ships an image. A Scene chooses what it draws:

- **Ridges** is the one bold scene, a picture rather than a texture: layered mountain ridges with a low accent sun and mostly empty sky. It has opacities of its own above the others'. The sky is empty behind the heading and its subtitle, so no cell lies under text. A quiet Home and a Zen space have no heading there, so their sky stays whole. It is where a person starts when they first pick Pixels.
- **Burst** is a soft radial burst of rounded rays in the accent from the top right corner, fading into dither, whose size breathes.
- **Drift** is diagonal streaks in the ink, a few in the accent, sliding across the page.
- **Your picture** prints a photo from the host's library in the same two tones: ink for its brightness (dark ink on a light page, so shadows take the ink there), and the accent only for its brightest warm cells. It is read at the cell grid first, so it costs no more memory than the grid.

A ground saved before scenes existed has none and draws Drift, the nearest to the field it drew. A Picture scene without a photo draws Drift too. The effect (Pixelate or Dither), cell size, shade count and scope are set as for any print: a fresh install has eight shades, and a person who first picks it gets four unless they have set another count.

Motion is slow. Reduced motion, or Motion Still, holds its first frame, the same one on every load. A click on a start screen sends the same accent-lit ring through it as through a printed picture.

### Flowing

Flowing is a drawn ground of large, soft, edgeless colour that drifts like ink in water, and only when a person picks it. Its four stops are taken from the theme's accent in OKLCH, so a change of accent recolours the field. Dark mode is predominantly dark with one luminous corner, never a pastel wash. Light mode inverts that ramp into a pale wash whose every stop still clears WCAG AA against primary text. A static grain and a quiet vignette sit on top so the wash does not band. It answers no clicks. Motion Still holds it on one frame; Wave lets the colour keep drifting. Reduced motion holds it still.

### ASCII

The ASCII field (Pulsing characters) is a canvas of small monospace letters and digits in the theme's primary ink, at most 15% opaque, that shows only inside slowly drifting patches and leaves the rest empty. Three patterns (blotches, long horizontal currents, rings) take turns and cross-fade.

A person can set what the field draws, in Settings › Appearance › **Adjust** while **ASCII** is the ground:

- **Pattern:** all in turn, or blotches, currents or rings held alone, with no cross-fade. Saved on pick.
- **Characters:** one to 64, one code point per cell. Whitespace and repeats are dropped. Controls, bidi and format characters, combining marks and emoji are refused, and a refused text keeps the last good set.
- **Density:** it moves both patch edges by 0.004 per point from the default 50, so 100 shows more and 0 less.
- **Speed:** the patches' drift and the glyph swap share scale by speed ÷ 50; 0 holds one frame, as Motion Still does.

Edits preview in the running ground at once and are saved when the person lets go of a slider or leaves the field. A row without these values draws the default field. A still sample beside the editable characters puts foreground text over the current valid set on an opaque surface; increased contrast hides the pattern there, just as it does on the page.

Readability holds for any set and density: the average ink is no heavier than the default field at the default density, and the peak ink is never above 15%. The field measures each glyph's mean alpha in one 7 × 13 cell and scales the peak by min(1, coverage of the default letters and digits ÷ coverage of the chosen set), and by min(1, the default field's mean patch strength ÷ the mean for the chosen pattern and density), so a block character or a dense field draws fainter; a set that inks less is not boosted.

A click on empty ground (not on a control, a menu or a dialog, and not the end of a drag or of a text selection) sends an uneven ring of glyphs out across the field in the theme's accent, trailed by a fainter echo; about one click in six draws a heart instead. The ring fades within two seconds. Under the whole shell the field answers only a click on a start screen, never one in a thread or a list. Reduced motion, or Motion Still, holds the field on one still frame and takes no rings.

## What it may cost

- A drawn ground stops while the document is hidden or the ground is off screen, sets up in idle time and fades in once it has drawn. A renderer loads only when its ground is used.
- The pixel ground and the ASCII field run at about fifteen frames a second. While a ring is alive the pixel ground runs at twenty-four and the field at about forty, for under two seconds.
- The pixel ground's backing store is capped at twice the display ratio, and so is the ASCII field's, which is also capped at about five million pixels. The field's glyphs are painted once into a layer and a frame only rewrites one alpha value per cell, so the cost does not grow with the number of glyphs.
- Flowing is painted in one GPU pass at about half resolution and thirty frames a second, and falls back to a few blurred radial gradients that use the same stops when that path is unavailable.
- Every ground sits behind the content with no pointer events and is hidden from assistive technology.

## Behind start screens only

This ground is one layer in the window, a level under the sidebar and the panes. It is shown only while every pane holds a start screen: a destination page hides it, and so does a thread beside a start screen, which paints its own fill.

It keeps calm where words stand. A drawn field is dimmed behind the start screen's content column, across its full width and height, and comes back to full strength past the column's edge. A picture keeps enough of its strength at the centre for its colour to show through the frosted prompt. Every ground fades toward the foot of the window, as a mask on the ground layer under everything, so the composer and the lists under the question always sit on a calm area. A scene is laid out for what the window shows: a start screen that scrolls makes the ground as tall as its content.

**The stage.** In a window wider than 680px a ground belongs to the stage, whichever scope it has, square to the window's edges. With the window opaque it lies on the page's colour, so a picture that is dark or has faded out still leaves the stage a step lighter than the list. It comes in from the top edge, under the headers and the window's controls, without drawing that row as a band of its own.

**Under the sidebar.** In the opaque material a start screen's ground also runs on under the sidebar, as the same picture: a scene is composed for the stage and continues to the left, so no seam and no second composition shows at the sidebar's edge. The sidebar's own colour lies over it, so it is a whisper behind the names and the sidebar stays the darker of the two grounds. There the picture stands still when a person goes from New thread to Home and back, and when the sidebar opens or closes over it; only its calm follows the words. It runs there only where the list can be read over it: not on a phone, not with the sidebar hidden, not under Glass, and not under reduced transparency or increased contrast, which start the ground at the stage. On every other page the sidebar sits on its plain ground. With the sidebar hidden the page's ground and the picture reach the window's left edge.

**Under Glass** a start screen keeps the window's glass under its ground, whichever scope put the ground there, with one thin veil of the window's own tint in the pane's fill layer, so the cells read and the screen stays glass. The same start screen looks the same in both scopes. Reduced transparency and increased contrast keep the opaque page.

**Behind a quiet Home** ([Start screen](start-screen.md#home)), whichever setting put the ground there, the ground keeps clear of the words in one shape that follows them, with soft sides and no corner, so there is no edge to see. Where nothing is written the ground is at its own strength: no dimmed middle column, no clearing for a prompt and no fade at the foot, since none of them has anything to quiet there. The shape is cut out of the ground, not laid over it, so it is the window's own tone, opaque or glass.

**A short thread.** Sending the first message does not take the ground away. While a thread is shorter than its pane and at least 160px is empty between its last line and what stands under it, a ground shown behind start screens keeps that empty room and fades out before both. No word stands on it, and it never shows between the composer and a permission or question card, the note field, a notice or the queue above it. The room is measured to there, not to the stage's foot, so a tall card leaves a whisper or nothing. The room closes as the thread grows, and once the text fills the pane there is no ground behind it. It keeps to the stage, never under the sidebar, and only a thread alone in the stage has it: in a split the ground would lie behind both panes. A window 680px wide or narrower has no room for it. **None** turns it off with the rest, and a ground behind everything keeps its veil behind every thread, short or long.

## Behind everything

A person may instead put the ground behind every page, on the stage, and under the sidebar too when they ask for it. Each surface then brings its own calm (a thread's and a page's veil, a start screen's wash, the sidebar's colour), so a scene and the ASCII field are drawn at full strength all over: dimmed there as well, a scene seemed to be missing. In a Zen space the cards carry a fill of their own, so there too the ground is drawn whole, from edge to edge.

The sidebar lets through ten eighteenths of what a page does (`--octant-sidebar-keep`), as a wash of its colour with the window opaque. Under Glass that wash would be a second coat on the rail and the list, so the picture itself steps down to the same share there ([Translucency](../../DESIGN.md#translucency)). While a ground shown everywhere covers the sidebar, the sidebar's own background is not drawn and its controls are disabled with a note; the saved sidebar values are kept.

**The veil.** Every surface that shows text or information softens the ground beneath one uniform veil in the page's colour (`--octant-reading-surface-keep`): a thread (a Chat, Work or Code thread, a side chat, an agent's own thread), a Project's page, every destination page (Home, Inbox, To-dos, Board, Archive, Review, Pull requests, Issues, Projects, Agents, Automations, Artifacts, Image generator) and Settings. The veil is the page's opaque colour at that share, with the window opaque and under Glass alike, and the ground keeps its strength behind all of them. It starts at the stage's top edge, under the pane's header, so a conversation pane's header shares the conversation's reading surface and no text sits straight on a busy photo.

**How thick the veil is.** As thin as the ground and the theme allow, from 40% to 90% (`readingVeil.ts`). The ground works it out and the document carries it (`--octant-ground-veil`), and the page keeps 82% until it has. One thickness for all would hide a faint ground and leave the quiet text unreadable over a bright one.

- A picture may move the page by 18 greys in dark and 29 in light over all but a twentieth of it, which reads as a surface to stand on. Its brightest points in dark, or darkest in light, may move it by 33 and 46 over all but a fiftieth, and never past where the theme's secondary ink reads at 4.5:1 (all 22 presets and every built-in picture, `readingVeil.test.ts`). A built-in picture's tones ride with the app. A photo's are read once it has loaded, from a small print of it with its own effect, and its strength counts.
- What Octant draws itself is as bright as its ink, so each has one veil:

  | Ground                         | Dark | Light |
  | ------------------------------ | ---- | ----- |
  | Drift                          | 40%  | 40%   |
  | Burst                          | 42%  | 40%   |
  | Ridges                         | 78%  | 70%   |
  | Your picture, printed as cells | 75%  | 40%   |
  | Flowing colour                 | 64%  | 40%   |
  | ASCII field                    | 52%  | 45%   |

**Quiet text over a ground.** A page's meta ink takes the secondary ink, and so do a transcript's times in an opaque window, except over the ASCII field, which is too faint to need it. The sidebar's does over a picture, and over a scene or Flowing colour shown behind everything, since times over Ridges fell under 4.5:1 otherwise.

**A start screen** (a welcome or a new thread) is the one exception and stays open on the ground, but only its stage: behind everything never shows less than behind start screens. Its reading column carries a soft wash of the page's colour that fades out before the edges, laid by its pane from the stage's top edge as a thread's veil is. The question, the note under it and the way to the tour carry a thin glow in the page's colour, in either material; it covers, blurs and recolours nothing else. The line under the composer's box (the computer, the worktree, who may do what) lies on a soft strip of the page's colour, whichever setting put the ground there, and takes the secondary ink, except over the ASCII field, because no glow carries a quiet ink over a bright picture. What a draft still needs before it can be sent (a provider, a model, a Project) stands under that line on a strip of its own.

**The shell's own fill.** With the window opaque the shell lays one solid fill under the stage's column, and a veil over that fill would hide the ground whole. So with the ground behind everything the fill goes clear while every pane in the stage is a start screen, a thread or a Project's page, and while a destination page or Settings covers the panes, whatever they hold: each surface then lies on the ground under exactly one veil. The rule names the pane kinds the contract writes (`WorkspaceTab`), and `translucencyContract.test.ts` places every one of them, so a kind that is renamed or added cannot lose the ground unseen. Under Glass the shell lays no fill, and reduced transparency and increased contrast keep it. The veil is one rule in `surface.css` keyed on the pane kind and the destination layers, never a colour per screen; a page drawn over the panes clears their veil so the two never stack.

**Tools.** A tool's pane is never on the ground: a dock tile, the dock's overview and the bottom panel are the pane colour, opaque, wherever a ground is on, and a tool open in the stage itself (a file, a terminal, a diff, a pull request, a browser, a preview, an artifact), alone or beside a thread, keeps the solid fill under the whole stage. The Environment card floats over the stage as any floating surface does, whole under reduced transparency and increased contrast. Every see-through fill tried there let the ground's cells show behind the words, since the desktop window draws no backdrop blur.

Increased contrast turns the ground off; reduced motion shows an animated picture's still frame.

## Themes and other computers

A theme file carries the whole ground in use, and a plain page as a plain page: the grounds left before it stay in the saved settings and are not written to the file. Importing one on a computer whose photo library lacks the photo it names never leaves a broken ground: a photo ground becomes the plain page with the same tuning, a pixel ground's Picture photo is dropped (the Picture scene then draws Drift), and a sidebar photo gives way to the sidebar's default; Settings says so in one line under the import buttons ("The theme's photo is not on this computer, so the background is plain."). If the library cannot be read, the theme is imported as it is.

The phone shares the three Gradient pictures, Signal and the Pixelate, Dither and ASCII effects, beside backgrounds and effects of its own, under Appearance › Background ([Mobile maturity](mobile-maturity.md)). It has square prints of Signal, light and dark: an upright phone shows only the middle of a picture, and the desktop's wide one left it a few dots of the wave.
