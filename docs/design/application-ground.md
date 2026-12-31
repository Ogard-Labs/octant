# Application ground

What is drawn behind the message box, the start screens or every page, and how text is kept readable over it. It is chosen in Settings › Appearance under **Scenery**. The two flat grounds it lies on are in [DESIGN.md: Window frame](../../DESIGN.md#window-frame), and what window glass does to it in [Translucency](../../DESIGN.md#translucency).

## Decided

The maintainer's wishes about how the grounds look.

- Scenery is chosen from pictures of it, and has a strength (2026-12-30).
- The photographs have a light print too, so a light window gets daylight (2026-12-28).
- The plain page is a choice of its own, **None**, with no second switch for it (2026-12-23).
- A ground shown behind everything is really seen there, in every thread and page alike (2026-12-27).
- Text over a ground has one even veil from edge to edge, with no plate behind the reading column (2026-12-07).
- A tool's pane and the Environment card never stand on the ground (2026-11-16).
- The words of a start screen read over any ground, also with a ground behind everything (2026-11-29).
- No ground is made of letters, and nothing on a ground answers a click (2026-12-31).

## The ground

It is set as two plain choices: what it is, and where it shows.

**What it is.** One of six landscapes, a person's photo, or none; and under More backgrounds a field drawn in the theme's ink, a flowing color field, or one of the first-party pictures. A fresh install starts on the landscape Ridges, behind the message box. A saved choice always wins: only a fresh install and Reset take that default. A settings row written before the ground existed replays as the plain page it showed, and a ground saved with the retired dot pattern resolves to the plain page. One saved with the retired field of characters draws as the pixel ground, as the person last had it or else as Ridges, in the same place.

**Where it shows.** Behind the message box and the start screens, or behind every page. It is one choice for all grounds.

**None** is the plain page. It has no other switch, since a second switch for one choice let a person lose their picture to a click meant for the look.

**A ground comes back as it was left.** Each ground keeps what it draws, a picture or a photo included, and an effect, cell size, shade count, strength and motion of its own, saved with the theme so they hold across a restart. Picking its tile again brings it back with them, after the plain page as after any other ground. A ground picked for the first time starts with the effect and motion in use, except that a first photo has no effect. A strength is never carried from one kind of ground to another. An older build cannot read what a ground was left with, nor the newer landscapes, so the store version advances with them, and a window on [an older host](host-protocol.md#request-and-response-decoding) saves the ground in use without what that host does not know. A landscape that host cannot save is not taken, and Settings says to update Octant there.

### Landscapes

The six are Octant's own pictures, drawn in code from a fixed seed, so they look the same each time and ship no image:

- **Ridges** is hills and a lake with the sun going down behind them.
- **Dunes** is sand under a small sun.
- **Aurora** is northern lights over a still shore.
- **Fjord** is steep mountains by moonlight, mirrored in the water.
- **Lighthouse** is a tower on its headland, the sea before it and the stars over it.
- **Undersea** is light falling through the water on kelp, a few jellyfish and a small shoal.

They carry colours of their own and not the theme's, one print for a dark window and one for a light one: dusk or night, and daylight. By day the open sky or water is lighter than what stands in it, so words read there. In Mono they are drawn in greys.

A landscape is always printed in dots, each of its colours in eight shades by an ordered dither. A thing that must be known at a glance, a tower or a leaf, is laid in whole shades and is not thinned out with the picture around it. A person sets two things about it: how large the **Dots** are (Fine, Medium or Coarse: 2, 3 and 5 pixels) and its **Strength**, where 100% is the picture as designed and less draws it fainter. A ground saved as Ridges before there were others draws this Ridges, with the dots nearest its cell size.

A landscape's light says one thing: it comes up when something waits for the person, and goes down when that is answered ([Behind the message box](#behind-the-message-box)). In Lighthouse the light is the lamp, with its beam over the sea, and in Undersea one jellyfish that glows as a lantern. Both take the colour of what waits, in shades of its own, and are dark at every other time, so nothing in a resting picture can be read as something that waits. They are lit by what the Inbox counts on a start screen and behind everything, and by the card that asks in a thread.

**What moves.** On a start screen and a quiet Home small things in the picture move, in steps, at most eight a second: the lamp's turn, kelp, jellyfish and the shoal, the fold of the northern lights, drifting haze, a glint on the water, a star now and then. Nothing moves in a thread, behind everything, in Settings' samples or under reduced motion, and **Motion** Still holds the picture where it is ([What it may cost](#what-it-may-cost)).

### Your photo

A photo ground comes from the host's background image library (at most 8 MiB and 4096 × 4096, PNG, JPEG or WebP). A person's first photo is shown whole, at full strength and with no effect, and **Strength** draws it fainter. A photo they have used before keeps the strength and effect it has, and comes back with both after any other ground. It is the person's own picture, so it has no light print: a dark one stays dark in a light window.

Settings › Appearance shows the library, with the photo in use marked. The host refuses to delete a photo while it is showing, on its own or printed in two tones, so that one has no Remove. The others offer Remove, which asks first, and adding says "Photo added.". A remembered photo is not showing, so it can be removed; picking its tile then asks for another.

### In the theme's ink

The pixel ground's other scenes are a drawn field of square cells, printed by an ordered dither in the theme's primary ink with one light. The light is the theme's accent, and the warm colour of what waits where the accent is ink (`groundGlow.ts`). They stay faint: fainter on a light page than on a dark one. Each is generated in code from a fixed seed.

- **Burst** is a soft radial burst of rounded rays in the light from the top right corner, fading into dither, whose size breathes.
- **Drift** is diagonal streaks in the ink, a few in the light, sliding across the page.
- **Two-tone photo** prints a photo from the host's library in the same two tones: ink for its brightness (dark ink on a light page, so shadows take the ink there), and the light only for its brightest warm cells. It is read at the cell grid first, so it costs no more memory than the grid.

A ground saved before scenes existed has none and draws Drift, the nearest to the field it drew. A two-tone photo without a photo draws Drift too. The effect (Pixelate or Dither), cell size, shade count and scope are set as for any print, and a person who first picks one gets four shades unless they have set another count.

Motion is slow. Reduced motion, or Motion Still, holds its first frame, the same one on every load. A two-tone photo does not move.

### Flowing

Flowing is a drawn ground of large, soft, edgeless colour that drifts like ink in water, and only when a person picks it. Its four stops are taken in OKLCH from the same one light, so a change of accent recolours the field. Dark mode is predominantly dark with one luminous corner, never a pastel wash. Light mode inverts that ramp into a pale wash whose every stop still clears WCAG AA against primary text. A static grain and a quiet vignette sit on top so the wash does not band. Motion Still holds it on one frame; Wave lets the colour keep drifting. Reduced motion holds it still.

### Pictures

The pictures are the first-party Zen pictures: Soft glow, Graphite and Sunset, which are Gradients, eight photographs (Landscape, Forest and Wood), and Signal, the wave of dots from Octant's website (Abstract). Each carries a light and a dark print, so the ground follows the window's scheme. The stylesheet swaps them by `data-octant-theme-mode`, and an effect prints the one the scheme shows. A photograph's light print is made from its own dark file at the same size and shows the same place in daylight, never a photo negative. Signal's two prints are the same wave, dot for dot, in light inks on near-black and in dark inks on near-white.

An older build cannot read the name of a picture added since, so the store version advances with it.

**Effect.** A picture or a photo is shown as it is, pixelated or dithered, at a chosen pixel size and colour count. An animated picture is printed from its still frame. A picture saved with the retired print in characters is dithered. A printed picture is still, so it has no Motion to set.

Increased contrast turns every ground off.

## What it may cost

- A landscape is printed when its box outgrows the print it has, and when the scheme, the person's choice or its lamp changes: never while a thread runs, scrolls or is typed in. Panes that show the same one share its print.
- One that moves draws only the cells a step changes, in under 2 ms of the window's own time at 1440 × 900 with any size of dots. A step that would draw more leaves the rest for the next. It rests as every moving ground does, with no timer left running, and stops when the start screen is left or covered.
- A moving ground stops while the document is hidden or the ground is off screen, sets up in idle time and fades in once it has drawn. It also stands still while another window has the focus, and after a minute without a key, a click or a moved pointer. It goes on from where it stood, so nothing jumps.
- A renderer loads only when its ground is used.
- A scene in the theme's ink runs at about fifteen frames a second, and its backing store is capped at twice the display ratio.
- Flowing is painted in one GPU pass at about half resolution and thirty frames a second, and falls back to a few blurred radial gradients that use the same stops when that path is unavailable.
- Every ground sits behind the content with no pointer events and is hidden from assistive technology.

## Behind the message box

A landscape that is not shown behind everything is part of the stage: it lies on the stage's own fill, under everything written there, and never under the sidebar (`theme/Scenery.tsx`). It is the same picture in four places.

- **At a thread's foot** it is a low band behind the message box and the pills over it. What stands there has the foot's own glass, so no word stands on the picture itself. Threads side by side share one picture with its light over the first. A tool beside a thread keeps the plain stage, and so do the docks.
- **On a start screen** it fills the stage from edge to edge, up to the window's top, and is composed for that frame: its land and its light in the lower part, and the question and the box in the sky over them. Around those the picture keeps quiet, with no edge to see: a star, a ray or a cloud steps back there, so the theme's secondary ink reads at 4.5:1 in every preset (`readingVeil.test.ts`). The stylesheet says where the words stand (`scenery.css`). The box grows out over the picture as it is typed in, so nothing else moves. Start screens side by side share one picture and one quiet place.
- **On a quiet Home**, with nothing waiting, working or finished, it fills the page the same way, and is quiet from the top down to the last words. It is gone while the page has work to list ([Start screen](start-screen.md#home)).
- **Behind a card that asks** the light comes up with the card, once, and stands clear above it as far as the thread leaves room there. A thread that fills its pane keeps it to a hem around the card. So the thread that waits is the one place in the window where the sun is up. The light goes down when the card is answered, and is put away while the card is folded.

Reduced motion shows and hides the light without the rise. Reduced transparency makes the glass over the picture solid and leaves the picture. Increased contrast and forced colours draw none.

## Behind start screens only

Any other ground that is not shown behind everything is one layer in the window, a level under the sidebar and the panes. It is shown only while every pane holds a start screen: a destination page hides it, and so does a thread beside a start screen, which paints its own fill.

It keeps calm where words stand. A drawn field is dimmed behind the start screen's content column, across its full width and height, and comes back to full strength past the column's edge. A picture keeps enough of its strength at the centre for its colour to show through the frosted prompt. Every ground fades toward the foot of the window, as a mask on the ground layer under everything, so the composer and the lists under the question always sit on a calm area. A scene is laid out for what the window shows: a start screen that scrolls makes the ground as tall as its content.

**The stage.** In a window wider than 680px a ground belongs to the stage, whichever scope it has, square to the window's edges. With the window opaque it lies on the page's colour, so a picture that is dark or has faded out still leaves the stage a step lighter than the list. It comes in from the top edge, under the headers and the window's controls, without drawing that row as a band of its own.

**Under the sidebar.** In the opaque material a start screen's ground also runs on under the sidebar, as the same picture: a scene is composed for the stage and continues to the left, so no seam and no second composition shows at the sidebar's edge. The sidebar's own colour lies over it, so it is a whisper behind the names and the sidebar stays the darker of the two grounds. There the picture stands still when a person goes from New thread to Home and back, and when the sidebar opens or closes over it; only its calm follows the words. It runs there only where the list can be read over it: not on a phone, not with the sidebar hidden, not under Glass, and not under reduced transparency or increased contrast, which start the ground at the stage. On every other page the sidebar sits on its plain ground. With the sidebar hidden the page's ground and the picture reach the window's left edge.

**Under Glass** a start screen keeps the window's glass under its ground, whichever scope put the ground there, with one thin veil of the window's own tint in the pane's fill layer, so the cells read and the screen stays glass. The same start screen looks the same in both scopes. Reduced transparency and increased contrast keep the opaque page.

**Behind a quiet Home** ([Start screen](start-screen.md#home)), whichever setting put the ground there, the ground keeps clear of the words in one shape that follows them, with soft sides and no corner, so there is no edge to see. Where nothing is written the ground is at its own strength: no dimmed middle column, no clearing for a prompt and no fade at the foot, since none of them has anything to quiet there. The shape is cut out of the ground, not laid over it, so it is the window's own tone, opaque or glass.

**A short thread.** Sending the first message does not take the ground away. While a thread is shorter than its pane and at least 160px is empty between its last line and what stands under it, a ground shown behind start screens keeps that empty room and fades out before both. No word stands on it, and it never shows between the composer and a permission or question card, the note field, a notice or the queue above it. The room is measured to there, not to the stage's foot, so a tall card leaves a whisper or nothing. The room closes as the thread grows, and once the text fills the pane there is no ground behind it. It keeps to the stage, never under the sidebar, and only a thread alone in the stage has it: in a split the ground would lie behind both panes. A window 680px wide or narrower has no room for it. **None** turns it off with the rest, and a ground behind everything keeps its veil behind every thread, short or long.

## Behind everything

A person may instead put the ground behind every page, on the stage, and under the sidebar too when they ask for it. Each surface then brings its own calm (a thread's and a page's veil, a start screen's wash, the sidebar's colour), so a scene is drawn at full strength all over: dimmed there as well, it seemed to be missing. In a Zen space the cards carry a fill of their own, so there too the ground is drawn whole, from edge to edge. In a narrow window the ground comes in under the toolbar row, which stays the page's own.

A landscape is one picture for the whole window. Its land and its light take a little over half the window's height and the rest is sky, so the sun stands clear of a start screen's question and its box.

The sidebar lets through ten eighteenths of what a page does (`--octant-sidebar-keep`), as a wash of its colour with the window opaque. Under Glass that wash would be a second coat on the rail and the list, so the picture itself steps down to the same share there ([Translucency](../../DESIGN.md#translucency)). While a ground shown everywhere covers the sidebar, the sidebar's own background is not drawn and its controls are disabled with a note; the saved sidebar values are kept.

**The veil.** Every surface that shows text or information softens the ground beneath one uniform veil in the page's colour (`--octant-reading-surface-keep`): a thread (a Chat, Work or Code thread, a side chat, an agent's own thread), a Project's page, every destination page (Home, Inbox, To-dos, Board, Archive, Review, Pull requests, Issues, Projects, Agents, Automations, Artifacts, Image generator) and Settings. The veil is the page's opaque colour at that share, with the window opaque and under Glass alike, and the ground keeps its strength behind all of them. It starts at the stage's top edge, under the pane's header, so a conversation pane's header shares the conversation's reading surface and no text sits straight on a busy photo.

**How thick the veil is.** As thin as the ground and the theme allow, from 40% to 90% (`readingVeil.ts`). The ground works it out and the document carries it (`--octant-ground-veil`), and the page keeps 82% until it has. One thickness for all would hide a faint ground and leave the quiet text unreadable over a bright one.

- A picture may move the page by 18 greys in dark and 29 in light over all but a twentieth of it, which reads as a surface to stand on. Its brightest points in dark, or darkest in light, may move it by 33 and 46 over all but a fiftieth, and never past where the theme's secondary ink reads at 4.5:1 (every preset over every built-in picture and landscape, `readingVeil.test.ts`). A built-in picture's tones ride with the app, and so do a landscape's. A photo's are read once it has loaded, from a small print of it with its own effect. The strength of a photo or a landscape counts.
- What Octant draws in the theme's ink is as bright as that ink, so each has one veil. A landscape's follows its strength and the theme; the table has it at full strength in the Standard preset:

  | Ground         | Dark | Light |
  | -------------- | ---- | ----- |
  | Ridges         | 82%  | 62%   |
  | Dunes          | 75%  | 58%   |
  | Aurora         | 82%  | 54%   |
  | Fjord          | 80%  | 70%   |
  | Lighthouse     | 73%  | 52%   |
  | Undersea       | 75%  | 65%   |
  | Drift          | 40%  | 40%   |
  | Burst          | 42%  | 40%   |
  | Two-tone photo | 75%  | 40%   |
  | Flowing colour | 64%  | 40%   |

**Quiet text over a ground.** A page's meta ink takes the secondary ink, and so do a transcript's times in an opaque window. The sidebar's does over a picture, and over a scene or Flowing colour shown behind everything, since times over Ridges fell under 4.5:1 otherwise.

**A start screen** (a welcome or a new thread) is the one exception and stays open on the ground, but only its stage: behind everything never shows less than behind start screens. Its reading column carries a soft wash of the page's colour that fades out before the edges, laid by its pane from the stage's top edge as a thread's veil is. Over a landscape the wash is the question's own, and ends before the box, so the sun under it is not greyed. The question and the note under it carry a thin glow in the page's colour, in either material; it covers, blurs and recolours nothing else.

**The words under a start screen's box** stand on glass over any ground: the line that says where the thread will work, Coordinator, what a draft still needs before it can be sent (a provider, a model, a Project) and the way to the tour are pills of the same glass as the box, with the secondary ink, because no glow carries a quiet ink over a bright picture.

**The shell's own fill.** With the window opaque the shell lays one solid fill under the stage's column, and a veil over that fill would hide the ground whole. So with the ground behind everything the fill goes clear while every pane in the stage is a start screen, a thread or a Project's page, and while a destination page or Settings covers the panes, whatever they hold: each surface then lies on the ground under exactly one veil. The rule names the pane kinds the contract writes (`WorkspaceTab`), and `translucencyContract.test.ts` places every one of them, so a kind that is renamed or added cannot lose the ground unseen. Under Glass the shell lays no fill, and reduced transparency and increased contrast keep it. The veil is one rule in `surface.css` keyed on the pane kind and the destination layers, never a colour per screen; a page drawn over the panes clears their veil so the two never stack.

**Tools.** A tool's pane is never on the ground: a dock tile, the dock's overview and the bottom panel are the pane colour, opaque, wherever a ground is on, and a tool open in the stage itself (a file, a terminal, a diff, a pull request, a browser, a preview, an artifact), alone or beside a thread, keeps the solid fill under the whole stage. The Environment card floats over the stage as any floating surface does, whole under reduced transparency and increased contrast. A pane full of small text is read for long, and every see-through fill tried there left the ground's cells standing behind the words.

Increased contrast turns the ground off; reduced motion shows an animated picture's still frame.

## Themes and other computers

A theme file carries the whole ground in use, and a plain page as a plain page: the grounds left before it stay in the saved settings and are not written to the file. Importing one on a computer whose photo library lacks the photo it names never leaves a broken ground: a photo ground becomes the plain page with the same tuning, a two-tone photo is dropped (the ground then draws Drift), and a sidebar photo gives way to the sidebar's default; Settings says so in one line under the import buttons ("The theme's photo is not on this computer, so the background is plain."). If the library cannot be read, the theme is imported as it is.

The phone shares the three Gradient pictures, Signal and the Pixelate and Dither effects, beside backgrounds and effects of its own, under Appearance › Background ([Mobile maturity](mobile-maturity.md)). It has square prints of Signal, light and dark: an upright phone shows only the middle of a picture, and the desktop's wide one left it a few dots of the wave.
