# Application ground

The picture behind the window, and how what is read over it stays readable. It is chosen in Settings › Appearance under **Background**. The two flat grounds it lies on are in [DESIGN.md: Window frame](../../DESIGN.md#window-frame), and what window glass does to it in [Translucency](../../DESIGN.md#translucency).

## Decided

The maintainer's wishes about how the grounds look.

- Backgrounds are chosen by kind, **Scenery**, **Abstract** and **Photo**, and a person adds their own under Photo. Of the dotted pictures only Signal stays, with more of its kind beside it. The moving ones are gone. A Zen space can have every one of them (maintainer request, 2027-01-02).
- The panels beside the page, left and right, are glass over the picture (maintainer request, 2027-01-02).
- The phone has the same large landscape, on the desktop's own tokens (maintainer request, 2027-01-01).
- The picture lies behind the whole window from the start. It is sharp where nothing is written and soft behind what is read, like polished glass, with few borders (maintainer request, 2026-12-31).
- Scenery is chosen from pictures of it, and has a strength (2026-12-30).
- The photographs have a light print too, so a light window gets daylight (2026-12-28).
- The plain page is a choice of its own, **None**, with no second switch for it (2026-12-23).
- The words of a start screen read over any ground (2026-11-29).
- No ground is made of letters, and nothing on a ground answers a click (2026-12-31).

## What it is

One of twelve landscapes, one of the first-party pictures, a field drawn in the theme's ink, a flowing color field, a person's own photo, or none. A fresh install and Reset give the landscape Ridges behind everything. A saved choice always wins. A ground saved without a place reads as Message box, a settings row from before the ground existed as the plain page it showed, and one with the retired dot pattern as the plain page too. One saved with the retired field of characters draws as the pixel ground, as the person last had it or else as Ridges, in the same place.

**They are shown a kind at a time.** **Scenery** holds the landscapes, **Abstract** the abstract pictures with Flowing, Burst and Drift, and **Photo** a person's own photos and the photographs that come with Octant. Looking through a kind changes nothing, and the picker opens on the kind in use (`theme/GroundPicker.tsx`). A choice that is refused leaves the person among the tiles where they made it.

**None** is the plain page, and stands at the end of the row of kinds. It has no other switch, since a second switch for one choice let a person lose their picture to a click meant for the look.

**A ground comes back as it was left.** Each ground keeps what it draws, a picture or a photo included, and an effect, cell size, shade count, strength and motion of its own, saved with the theme so they hold across a restart. Picking its tile again brings it back with them. A ground picked for the first time starts with the effect and motion in use, except that a first photo has no effect. A strength is never carried from one kind of ground to another. An older build cannot read what a ground was left with, nor the newer landscapes and pictures, so the store version advances with them, and a window on [an older host](host-protocol.md#request-and-response-decoding) saves the ground in use without what that host does not know. A landscape or a picture that host does not have is not taken, and Settings and Zen say to update Octant there.

### Landscapes

The twelve are Octant's own pictures, drawn in code from a fixed seed, so they look the same each time and ship no image:

- **Ridges** is hills and a lake with the sun going down behind them.
- **Dunes** is sand under a small sun.
- **Aurora** is northern lights over a still shore.
- **Fjord** is steep mountains by moonlight, mirrored in the water.
- **Lighthouse** is a tower on its headland, the sea before it and the stars over it.
- **Undersea** is light falling through the water on kelp, a few jellyfish and a small shoal.
- **Pines** is a wood in the mist, one row of trees behind the other, with a low moon behind the last.
- **Snowfall** is low hills under snow, a few firs and a cabin, and snow falling over all of it.
- **Clouds** is a sea of clouds just before the sun is up, and a balloon over it.
- **Orbit** is the night side of a planet just before the sun comes up behind it, with a ringed planet, a moon and a small station.
- **Skyline** is a city across its water, with the last light over the horizon behind it.
- **Signal** is the twisting ribbon from Octant's website: three folds of ribbed cloth, low on the left and high on the right.

They carry colours of their own and not the theme's, one print for a dark window and one for a light one: dusk or night, and daylight. In Mono they are drawn in greys.

**Signal changes its ink across the picture.** How light a dot is still says which of the eight shades it has. Its place along the ribbon says which ink that shade is mixed from: lavender, pale blue, cyan and mint, as on the website. In a light window it is the same wave in the website's dark inks. The ribbon is as wide as the window and runs off both its sides, whatever the window's shape, and a tall one shows less of it. Its first ink is the website's near-white leaned to lavender, since in dots that looked like no colour.

**A landscape is points of light on the page.** Each dot is a small square with a pixel of page between it and the next, in one of eight shades by an ordered dither, and a dot as light as the page is not drawn at all. So the picture has no box and no edge, and stands on whatever page the theme paints. A thing that must be known at a glance, a tower or a leaf, is laid in whole shades and is not thinned out with the picture around it.

**What the light says.** It comes up when something waits for the person, and goes down when that is answered. In the first four it is the sun, the moon or the northern lights themselves. The others have a lamp for it: the lighthouse's own with its beam over the sea, one jellyfish that glows as a lantern, a lantern by the wood, the cabin's window, the balloon's burner, the light under the station and the beacon on the tallest tower. A lamp takes the colour of what waits, in shades of its own, and is dark at every other time. Signal has no such light and is the same whether something waits or not. So nothing in a resting picture can be read as something that waits. The lights are lit by what the Inbox counts behind everything and on a start screen, and by the card that asks in a thread.

**What moves, and when.** Small things in the picture move on a start screen and a quiet Home, and nowhere else: the lamp's turn, kelp, jellyfish and the shoal, the fold of the northern lights, mist and fireflies in the wood, falling snow and the cabin's smoke, the far clouds and the balloon, the ground turning under the station, the city's windows and a ferry, the light that runs along Signal's folds, drifting haze, a glint on the water, a star now and then. They move in steps, at most eight a second. Signal's cloth itself stands still, since ribs that moved flickered in the dither. The picture stands still in a thread, on every page, in Settings' samples and under reduced motion, and a still picture has no glint, which would lie there as a scratch.

### A person's own photo

A photo comes from the host's background image library (at most 8 MiB and 4096 × 4096, PNG, JPEG or WebP). **Photo** begins with the tile that adds one, **Add your own**, and an added photo is shown at once. A background chosen while the photo is on its way is the later choice, so it stays and the photo only gets its tile. A person's first photo is shown whole, at full strength and with no effect. One they have used before keeps the strength and effect it has. It has no light print: a dark photo stays dark in a light window.

A photo far lighter than a dark window, or far darker than a light one, is drawn fainter than its strength says, just so far that it does not glare beside what is read (`photoStrength`). The strength the person set is kept, and a Zen space draws it as set.

The library stands after that tile and before Octant's own photographs, the newest photo first, each under its file's name without the ending, with the one in use marked. The host refuses to delete a photo while it is showing, on its own or printed in two tones, so that one has no Remove. The others have a cross, which [asks first](../../DESIGN.md#octantconfirmdialog). The focus then goes to the cross beside the one that went, or to **Add your own** after the last. A remembered photo is not showing, so it can be removed.

One photo is added at a time. What became of it, "Photo added." or why the host refused it, is said under the tiles, whichever kind is looked at by then. A refusal says what is wrong with the file and what would be taken, here and in Zen. A host that cannot list its photos says so there, and the photo a person last had still has a tile, **Your photo**, so None and a scenery are never a way to lose it.

### In the theme's ink

Drawn fields of square cells, printed by an ordered dither in the theme's primary ink with one light. The light is the theme's accent, and the warm colour of what waits where the accent is ink (`groundGlow.ts`). They stay faint: fainter on a light page than on a dark one. Each is generated in code from a fixed seed.

- **Burst** is a soft radial burst of rounded rays in the light from the top right corner, fading into dither, whose size breathes.
- **Drift** is diagonal streaks in the ink, a few in the light, sliding across the page.
- **Two tones** is an [effect](#the-settings) for a person's own photo, and prints it in the same two tones: ink for its brightness (dark ink on a light page, so shadows take the ink there), and the light only for its brightest warm cells. It is read at the cell grid first, so it costs no more memory than the grid.

A ground saved before scenes existed has none and draws Drift, and so does a two-tone photo without a photo. A photo left in two tones comes back in them. A person who first picks one of these gets four shades unless they have set another count. Reduced motion, or Motion Still, holds the first frame, the same one on every load. A two-tone photo does not move.

### Flowing

Large, soft, edgeless colour that drifts like ink in water, and only when a person picks it. Its four stops are taken in OKLCH from the same one light, so a change of accent recolours the field. Dark mode is predominantly dark with one luminous corner, never a pastel wash. Light mode inverts that ramp into a pale wash whose every stop still clears WCAG AA against primary text. A static grain and a quiet vignette sit on top so the wash does not band. Still holds it on one frame, and so does reduced motion; Wave lets the colour keep drifting. Behind the whole window it is held back, since there it is otherwise all a person sees.

### Pictures

Nine abstract pictures and eight photographs. Each carries a light and a dark print, so the ground follows the window's scheme. A photograph's light print is made from its own dark file at the same size and shows the same place in daylight, never a photo negative.

**Signal** is the wave of dots from Octant's website, the same one as the landscape of that name. Five more are drawn by code of our own in its manner, as one lit surface made of dots over an empty page: **Tide** is swells rolling in, **Relief** a mountain range in rows, **Helix** two ribbons winding round each other, **Halo** a great ring partly out of the frame, and **Bloom** petals opening from a corner. Each moves through two or three neighbouring hues. A light print is the same form in dark inks on near-white, where the crests are the darkest. **Soft glow**, **Graphite** and **Sunset** are gradients without dots.

The fields of dots and dashes that stood here before, still and moving, are retired. A saved choice of one draws Signal (`RETIRED_BUILTIN_BACKGROUND_IDS`).

A picture or a photo is shown as it is, pixelated or dithered, at a chosen pixel size and colour count. A picture saved with the retired print in characters is dithered.

## Where it shows

**Show behind** in Settings is one choice for all grounds, made from two small windows: **Everything**, the standard, and the calmer **Message box**, which reads **Start screens** for a ground that is not a landscape.

## Behind everything

One picture lies under the whole window, the sidebar and the tools too. A landscape is composed for the window: its land and its light take a little over half the height and the rest is sky.

**The sheet.** What is read stands on a sheet: the page's colour, thin, over the same picture out of focus, its **frost** (`packages/theme/src/frost.ts`, `styles/ground.css`). The frost holds the picture's colours and light and none of its shapes or dots, so words never stand on a pattern. The window places the frost and not the sheet, so two sheets that meet show no seam and need no line between them.

In dark a sunset out of focus lay behind the words as a brown stain. So the frost spreads wider there, and warm light gives up most of its colour for the page's own. Cool light keeps its colour, and in light mode nothing is changed.

- **A page**, Home and Settings included, takes the sheet as far as it is written on: along its header, down its column to its last words, and under a line at its foot or a list in its margin. Around that the picture comes in as softly as it does beside a thread (`theme/pageGround.ts`). A page longer than the window takes the sheet to the foot, and a whole column beside it stands on the same sheet.
- **A thread** takes it down its text column and along its header. It lets go of the picture softly on both sides, and beside it the picture is sharp. The soft side runs on under a tools pane that is open to the picture, so nothing cuts it off there.
- **A start screen** is open to the picture. Only the question and the header stand on the sheet: the message box and what is joined to it have glass of their own.
- **The sidebar and the tools** are glass over it: a thinner sheet, of the sidebar's tone, under the rail, the list, the tools beside a thread, the bottom panel, Navigator's pane and a pinned Environment. With no tool open the tools' pane is a start screen: open to the picture, with the sheet under its bar and its list alone. In a window so narrow that a tool or Environment takes the thread's whole width, it stands on the page's sheet: there it is the page.

**How thick the sheet is.** As thin as the picture and the theme allow, from 68% to 95% of the page's colour (`packages/theme/src/readingVeil.ts`). The frost may move the page by 20 greys in dark and 13 in light where it is strongest, and never past where the quietest ink of the theme reads at 4.5:1. That holds for every preset over every landscape and any photo (`readingVeil.test.ts`), so no ink is changed on a page. A ground drawn fainter gets a thicker sheet, since its frost is made of the whole picture. Until a picture is read the sheet is 82%.

**How thin the panels are** is what Glass says ([DESIGN.md: Translucency](../../DESIGN.md#translucency)). Half of the sidebar's tone lies over the frost where its slider rests, from 30% at one end to 90% at the other, and all of it with Glass off (`packages/theme/src/sidePanels.ts`).

- A panel is thicker than asked only where the picture is so bright, or so dark in a light window, that the theme's second ink would read under 4.5:1 there or one of its marks under 3:1.
- The quiet inks, the coloured words, a pull request's colours, a link's and the marks are lifted on the panels alone, as far as the spot that troubles them most asks, and on a chosen row there too. Every preset keeps 4.5:1 for words and 3:1 for marks over every landscape (`sidePanels.test.ts`). A terminal and the code editor measure their own colours on that spot.
- What stays in place while a panel scrolls is a piece of the same sheet, so it hides what goes under it and shows no band. Lines and tints on a panel are shares of the ink. An artifact keeps the theme's solid cards there, and so does whatever else lies over a panel's content, as both cover what is under them.

A ground in the theme's ink and Flowing have no frost, and one sheet for them all: 90% in dark and 80% in light, set by the brightest of them. The panels stay nearly solid over these, at 94% and 89%, and Glass in Settings says so.

While the sidebar stands on the picture, its own background is not drawn and its controls are off with a note that says where to change it. The saved values are kept.

## Behind the message box

The calmer choice. A landscape is part of the stage and never under the sidebar (`theme/Scenery.tsx`). It is the same picture in four places.

- **At a thread's foot** it is a low band behind the message box and the pills over it, whose own glass carries every word there. Threads side by side share one picture with its light over the first. A tool beside a thread keeps the plain stage, and so do the docks.
- **On a start screen** it fills the stage from edge to edge, up to the window's top: its land and its light in the lower part, and the question and the box in the sky over them. Around those the picture keeps quiet, with no edge to see: a star, a ray or a cloud steps back there, so the theme's secondary ink reads at 4.5:1 in every preset. The box grows out over the picture as it is typed in, so nothing else moves. Start screens side by side share one picture and one quiet place.
- **On a quiet Home** it fills the page the same way, and is quiet from the top down to the last words. It is gone while the page has work to list.
- **Behind a card that asks** the light comes up with the card, once, and stands clear above it as far as the thread leaves room there. A thread that fills its pane keeps it to a hem around the card. So the thread that waits is the one place in the window where the sun is up. The light goes down when the card is answered, and is put away while the card is folded. Reduced motion shows and hides it without the rise.

**Any other ground** shows behind start screens only, as one layer under the sidebar and the panes, while every pane holds a start screen. It is dimmed behind the question and the box, and fades toward the foot, so words always stand on a calm area. In the opaque material it runs on under the open sidebar as a whisper, so no seam shows at the sidebar's edge.

- Behind a quiet Home it keeps clear of the words in one shape that follows them, with soft sides and no corner.
- A thread alone in the stage keeps it while at least 160px is empty between its last line and what stands under it. It fades out before both, and is gone once the text fills the pane. A window 680px wide or narrower has no room for it.

## The settings

The rows are only the ones the chosen ground can use.

- **Dots**, for a landscape: Fine, Medium or Coarse, 3, 4 and 6 pixels from one dot to the next. They are saved as 2, 3 and 5, from when no gap parted them.
- **Strength**, for a landscape and a photo, up to 100%, the picture as it is. A photo goes down to nothing. A landscape stops at 30%, since fainter than that there was nothing to see in a light window, and a value saved lower keeps its place.
- **Motion**: Still, or Moving for a landscape and Wave for a drawn field and Flowing. The words under it say where a landscape moves.
- **Show behind**, as above.
- **Effect**, for a picture, a photo and a field in the theme's ink: **Pixelate** or **Dither**, **Off** for what is no field, and **Two tones** for a person's own photo.

Every tile and sample is drawn by the renderer the window uses, on the page of its own scheme. A small tile draws smaller dots with no gap, since a tower three dots wide cannot be known.

## What turns it off

- **Increased contrast** turns every ground off, in the window's own setting and in the system's.
- **Forced colours** leave no picture behind the window.
- **Reduced transparency** makes every sheet and every glass solid, and leaves the picture where nothing is read.
- **Reduced motion** holds every ground still. A moving picture a person gave a Zen space shows its first frame.

## What it may cost

- A landscape is printed when its box outgrows the print it has, and when the scheme, the theme's page, the display's pixel ratio, the person's choice or its lamp changes: never while a thread runs, scrolls or is typed in. Panes that show the same one share its print.
- Its frost is one small still picture, under 12 kB, laid by the stylesheet. Nothing is blurred while a page scrolls.
- One that moves draws only the cells a step changes, in under 2 ms of the window's own time at 1440 × 900 with any size of dots. A step that would draw more leaves the rest for the next.
- A moving ground stops while the document is hidden or the ground is off screen, sets up in idle time and fades in once it has drawn. It also stands still while another window has the focus, and after a minute without a key, a click or a moved pointer. It goes on from where it stood, so nothing jumps, and leaves no timer running.
- A renderer loads only when its ground is used.
- A scene in the theme's ink runs at about fifteen frames a second, and its backing store is capped at twice the display ratio.
- Flowing is painted in one GPU pass at about half resolution and thirty frames a second, and falls back to a few blurred radial gradients that use the same stops when that path is unavailable.
- Every ground sits behind the content with no pointer events and is hidden from assistive technology.

## Zen, themes and other computers

A Zen space has a ground of its own choosing, drawn whole from edge to edge, since its cards carry a fill of their own. Its Appearance sheet has the same picker with the same backgrounds. **Color** is a fourth kind there, one colour or two in a gradient. **Same as app** in the part's heading takes the place of None: it is the ground chosen in Settings. A new space opens on the photograph Nordic fjord.

- A landscape a space chose stands still, with its light down, since a desk is a place to work. Its **Dots** come in the same three sizes.
- Flowing, Burst and Drift move there, unless the space or reduced motion holds them still.
- A space keeps one picture of its own, as large as a photo in Settings may be. It may be a GIF, and it is no part of the photo library. It goes to the space it was added in: when another one is open by the time it comes, Octant says that it was not added. How dark the ground is, how a picture fills the desk and its effect are the space's too.
- That picture keeps its tile, **Your picture**, when another background is chosen, also while it is still on its way, and choosing it brings it back as it was. The way back lasts until the space is given another picture or the window is loaded again: the space itself saves only the ground in use. When its file is gone Octant says so, the tile goes, and the focus goes on to **Add your own**.
- A choice shows at once, and the next one is a change to what is seen. It is saved also when Navigator or a timer has changed the space since, and keeps what they changed. When the computer refuses it, the saved ground comes back with a line that says why, which stays until the next press. A change that was not saved before another space opened is said not to be.
- A dial turned while a picture is on its way never brings back the ground before it. **Dim background**, **Picture** and **Effect** are turned on that picture. **Dots** and **Motion** go with the ground they were turned on.

A theme file carries the whole ground in use, and a plain page as a plain page: the grounds left before it stay in the saved settings and are not written to the file. Importing one on a computer whose photo library lacks the photo it names never leaves a broken ground: a photo ground becomes the plain page with the same tuning, a two-tone photo is dropped (the ground then draws Drift), and a sidebar photo gives way to the sidebar's default; Settings says so in one line under the import buttons ("The theme's photo is not on this computer, so the background is plain."). If the library cannot be read, the theme is imported as it is.

An Octant from before a background does not know its name, and refuses a whole theme that holds one. So the two meet on what both know:

- **An older window or phone** that reads this computer's theme is given Ridges for a landscape that came after it and Soft glow for a picture, and keeps its colours (`earlierBackground`). What it saves then leaves the background as the person had it, unless they chose another one there. A window that knows them all says so when it asks.
- **A newer window** says so when a person chooses a background its computer does not have, and the one before it stays. The line is there until the next change. A refusal never stops that change, and neither does a background the theme only remembers.

## On the phone

The phone has the twelve landscapes, their three sizes of dots and the same default, printed by the same code (`packages/theme/src/landscape.ts`). It is chosen under Appearance › Background ([Mobile maturity](mobile-maturity.md)). A phone has no room beside its words, so the sheet and the picture are told apart there:

- **The page is the sheet.** From top to foot it has the tones the landscape gives the page's colour out of focus, as thin as the quietest ink allows (`landscapeSheet`, `apps/mobile/design-system/landscape.ts`). What lies on the page is a step past the tone nearest the ink, so a card or a button is never lighter than the page at one height and darker at the next.
- **The picture stands where nothing is written** (`apps/mobile/src/navigation/pageScenery.tsx`): from the last line of a list to the foot of the screen, behind the tabs on a full page, and behind the message box in a thread, no higher than the box. Lines go out of sight before they reach it, and a note under the message box has glass of its own, so no text stands on its dots.
- **A start screen** is open to it and quiet where the words are: New thread, the lock, and a stage with nothing open. On the first screen it stands over the words, and its dots thin out toward them.
- **In a wide window** the picture of the stage goes on behind the controls beside it, and the sidebar is a sheet of the sidebar's tone. Threads side by side and a page beside a tools pane have a picture each.
- **A sheet, the message box and a card that asks** stand on the theme's own colours, with no landscape in them.

The picture stands still, and its light says nothing about what waits. It is printed while the phone has nothing else to do, once for a size and a look, and the last ten prints are kept. Increase Contrast turns it off. Reduce Transparency makes the page one tone and leaves the picture where nothing is read.

The phone also has Soft glow, Graphite, Sunset and Signal, and the Pixelate and Dither effects, beside backgrounds and effects of its own. It has square prints of Signal, light and dark: an upright phone shows only the middle of a picture, and the desktop's wide one left it a few dots of the wave.
