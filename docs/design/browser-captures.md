# Browser captures

This topic specification owns how a thread keeps, retains, reads, and shows the
screenshots and recordings taken in its Browser. Architecture owns the
boundary: which screenshots are kept, where, for how many, and who may read them
([Architecture: persistence](../architecture.md#persistence)). Workspace owns
the Browser pane
([Workspace: tool lifecycles](workspace-tool-lifecycles.md)).

## What is kept

- Only an explicit screenshot is kept: the agent's `screenshot` operation on the
  browser tool, and the person's Screenshot control in the Browser pane. The
  picture the model receives after any other action is not kept.
- The agent's recording is kept the same way: a `steps` or `flow-run` call
  with `record: true` keeps one WebM video of its page while the call ran
  ([Recordings](#recordings)). The person's recording is kept the same way: the
  pane's Record control, or a Shift-click on Screenshot, starts one and Stop
  recording ends it ([Recordings: The person's Record](#recordings)). Nothing
  else records.
- The Screenshot control is the pane toolbar's camera button. It posts to its
  own route, `POST /api/browser/captures/take`, which wraps the ordinary action
  request and refuses any kind but `screenshot`, `record-start` and
  `record-stop`. "Refresh preview" and every other
  pane action use the ordinary action route and keep nothing.
- The host decides who asked from the route, never from tool input: the agent
  tools name themselves, the take route names the person, and a caller that names
  no one keeps nothing. A device the host's own person paired at Full keeps a
  capture through the take route as a window does; any other device keeps
  nothing.
- The thread-less Project browser keeps nothing.
- A CLI the person types into a thread terminal that holds a Browser grant keeps
  nothing: no journal actor describes it, so it names no one
  ([Terminal Browser grant](terminal-browser-grant.md)).
- Keeping writes only under the data directory, never a Project. A screenshot
  with Plan access is kept like any other, as the thread's own capture
  ([Browser for agents: Plan access](browser-agent-tool.md#plan-access)).

## Storage

- The bytes live in the managed attachment store under
  `browser-captures/<thread id>/<capture id>`, declared in the host data map
  (it appears under Caches in Settings › Diagnostics › Data map as "Browser captures").
- The media type is sniffed from the bytes, never read from the data URL. A
  screenshot's size is bounded by the screenshot envelope (about 40 KiB): a
  capture is the picture the model received, not a full-resolution screenshot.
  A recording has its own bound, the person's size limit (50 MiB unless they
  lift it, at most 200 MiB), and is a `video/webm` video; one an
  earlier build kept as an animated PNG (`image/png`) is still read.
- The journal records `browser.capture-kept@1` on one `browser-capture`
  aggregate per thread (aggregate id = thread id): capture id, thread id, page
  origin, URL, title, SHA-256 content hash, size, media type, time, and, for a
  page in a Project or Personal profile, that profile. A recording also carries
  `recording`: its frame count, its length in milliseconds, and, when a bound
  cut it short, which one (`truncated`). Never bytes or a data URL.
- Rationale: a recording is the same event with one optional field, not a
  sibling event, so it shares the one aggregate, the one retention rule, the
  one listing, the export records, and the purge, and an old reader of the
  event never meets a second shape. The schema holds a capture without
  `recording` to the screenshot envelope, so only a recording may be larger.
- The envelope actor says who took it: the agent (provider instance and thread)
  or the local person.
- A capture is kept after the observation that produced it was recorded, so the
  thread is already tainted by `thread.external-content-ingested@1`. The capture
  adds only the origin it came from.

## Tool result

- A screenshot the thread kept returns `captureId` beside the image, so the agent
  can declare it as a `browser-capture` asset in a Canvas design. Nothing else of
  the capture is returned.
- A recording the thread kept returns `recording` on the call's answer: its
  `captureId`, `frames`, `durationMs`, and `truncated` when a bound cut it
  short. The animation itself never reaches the model.

## Failure

- Keeping is best effort. The screenshot succeeds either way.
- A capture that was not kept says why on the observation (`too-large`,
  `not-an-image`, `no-page-origin`, `no-picture`, `unavailable`). `no-picture`
  is the runtime withholding the screenshot itself, as it does when a frame on
  the page holds a credential field. The agent sees
  `captureNotKept` in the tool result, and the pane says "This screenshot could
  not be kept" with the reason in words.
- A recording that was not kept answers `recordingNotKept` with the same
  reasons; `no-picture` there is a recording whose page showed a credential
  field or painted nothing, and a stop that was refused names its refusal
  (`browser-person-took-over`, for one). The call itself succeeds or fails on
  its own steps either way.

## Retention

- A thread keeps its newest 200 captures, screenshots and recordings together.
  The count is a Settings default the person can change (maintainer request,
  2026-11-12): Settings › Browser › Captures, "Captures kept per
  thread", from 1 to 500, stored as the host shell setting
  `browserCapturesPerThread` and read at every listing. A screenshot is at
  most about 40 KiB, so 200 hold about 8 MiB and 500 about 20 MiB; a
  recording may be up to its size limit on top.
- The number can grow, and the default grew from 32. A larger window reaches
  back to journal versions whose bytes were removed under the smaller one, so
  a capture is retained only while the store still holds its bytes: choosing
  a larger number never brings back a capture that was dropped, and choosing a
  smaller one drops the older captures at the next listing (their bytes go at
  the next keep or recovery pass).
- The thread's strip draws the newest 32 captures and offers the rest behind
  "Show all N captures", because each tile reads its own picture. Saving the
  proof's pictures numbers every retained capture, so the desktop saver
  accepts as many files, and file numbers, as a thread may keep (500).
- Recordings count in that window like screenshots, and nothing else bounds
  how many a thread keeps: a ninth recording, or a fiftieth, drops nothing.
- Retention is a rule over the journal: the newest aggregate versions, as
  many as the setting keeps (200 by default), survive, and listing reads
  exactly what remains. Reading, the export records, a Canvas design asset,
  and recovery all go through that listing, so a dropped capture is not found
  by any of them. No event records the drop; its bytes are removed at the next
  keep, and otherwise by the next recovery pass.
- Rationale for no recording cap (maintainer decision, 2026-12-07): no hard
  line needs one. The person chooses how many captures a thread keeps and
  sees the store's size under Settings › Data & storage, each recording is
  still bounded by its size limit, and recordings go with the thread as its other
  captures do; a second, hidden count would only drop recordings someone
  asked for.
- Removing the bytes of an older capture is repeatable cleanup. `recover` at host
  start removes any finalized bytes the journal does not retain and any staged
  leftovers, so a crash between the append and the removal loses nothing.
- Rationale: a separate "capture dropped" event would make the allowance a second
  source of truth that has to agree with the bytes. Deriving it from the
  aggregate version leaves one rule that a rebuild, a recovery pass, and a
  listing all apply the same way.
- A confirmed thread purge erases the aggregate with the thread's other
  aggregates (its events carry `threadId`) and removes the thread's directory.
- Captures are not in Canvas shares, replica sync, or the diagnostics export,
  none of which read the aggregate or the directory.

## Thread export

- A capture leaves the host only in an export the local owner takes: an export
  of that thread, or the host-wide data export, which embeds each thread's
  bundle. A page can show personal data, so a capture's URL and title travel
  no other way.
- Each capture is one attachment record beside the thread's generated images:
  media type, size, and a `capture` block with the capture id, page origin, URL,
  title (absent when the page had none), and capture time. Bytes stay omitted
  like every attachment's, so the bundle counts them under `attachment-bytes`
  rather than inlining a picture.
- The file name is `browser-capture-<capture id>.<extension>`, from the id and
  media type alone. A page title or URL never names a file.
- Records follow the strip: the retained window, newest first. A capture list
  that cannot be read leaves the captures out and the export still succeeds. A
  thread with no captures exports unchanged.
- No new route. The export route already requires that the caller can open the
  thread, and a local window's or a paired device's export carries captures
  (maintainer decision, 2026-11-12; server policy admits a person-paired device
  and refuses hub-introduced devices; paired UI follow-up remains).
- Implemented by `browserCaptureExportAttachments` in the domain package and the
  `browserCaptures` option of the server's thread export service.

## Reads

- `POST /api/browser/captures` lists the retained captures, newest first.
  `POST /api/browser/captures/image` returns one as an image data URL.
- Both answer a local window or a device the host's own person paired that
  can open the thread (403 otherwise, a hub-introduced device included;
  maintainer decision, 2026-11-12), under the same rule that lets a window read the thread's generated images.
  The thread need not be live: an archived thread, a thread in an archived
  Project, and a thread whose provider is switched off still show what they
  kept. A capture id the thread does not retain is 404.
- The take route drives the Browser, so it needs the thread's live Browser
  authority as well, and the context must belong to the named thread. An
  archived thread shows its captures and takes no new one.
- The product route classifier forwards all three under its `/api/browser/`
  prefix, so a device the host's own person paired reaches them. Its Chat,
  Work and Code threads list the captures and answer the Browser prompts; the
  live Browser pane is not offered over the session.

## Canvas design assets

- A Work or Code Canvas design may declare a `browser-capture` asset and draw
  the stored screenshot in its preview. The server reads it through the
  service's `read`, which finds only a retained capture of the Canvas's own
  thread, so another thread's capture and a dropped one are missing, and a Chat
  Canvas refuses the source.
- The stored picture is already a screenshot, so the size bound stays the
  screenshot envelope (about 40 KiB); the design asset caps are far above it. A
  recording is a video, which a design draws no more than any other file that
  is not an image: it resolves to a placeholder that says it is not an image
  (`not-an-image`), answered from the capture's listed media type without
  reading the video. An animated PNG an earlier build kept is drawn like any
  other PNG asset under the same 3 MiB cap.
- Rationale: a design asset is a picture, and reporting a video as one it
  cannot draw keeps the capability honest (the hard line "capabilities are
  reported honestly", [principles](../architecture.md#overview-and-principles))
  rather than drawing a frame the agent did not choose.
- A share carries a capture a design displays, as one of the share's images
  resolved under the Canvas's own thread ([Canvas: Shares](canvas.md#shares)),
  and a Canvas export leaves captures out like every other design asset.

## Strip

- A thread with captures shows a "Browser captures" strip in its transcript
  beside the generated images (Chat, Work, and Code); it is absent until there
  is one. It sits in the thread column, in line with the messages.
- Each row is a small picture, the page title (the origin when there is none),
  and the origin. Choosing it opens the full picture with its URL and time as a
  workspace content view, or in place where none is available.
- A recording's row shows its poster, a still of its first kept frame, with a
  play mark (a triangle and its length, such as "2.5 s") in the picture's
  corner, and the row's
  control reads "Play recording of <title>, <length>". Opening it plays the
  video, looping and muted, with **Stop** and **Play** beside a caption that gives its length,
  its frame count, and in words why it stopped early when a bound cut it short.
  With reduced motion, from the system or Octant's own setting, it opens on its
  first frame and plays only on **Play**.
- The poster is a small JPEG (at most 480 pixels wide) the Browser's encoder
  draws from the first frame it encodes, so under Strict it has already passed
  the frame check. It is stored beside the video when the recording is kept
  and never journaled; a recording dropped at a hand-off or by a switch to
  Strict keeps no poster, and dropping or purging a recording removes its
  poster. A poster is never read back from the video. A recording kept before
  posters, one whose poster could not be drawn, or one carried in with a moved
  thread shows the play mark alone.
- Rationale: an animation that moved in the transcript on its own would be the
  ambient motion the design system rules out, so a recording is still until
  the person asks to watch it. The tile shows a separate poster rather than
  the video paused on its first frame, because decoding the video would read
  up to 200 MiB for a 72 x 48 picture; an older animated PNG still shows the
  same file with its animation chunks left out. Opened, the video is paused
  on its first frame until it plays.
- The strip reads every five seconds while the window is visible and stops
  asking for a thread once the host refuses the window. A transient failure
  retries on the next beat.

### How the strip looks

A thread's Browser captures are a plain list of rows under a sentence-case
section label (`oct-section-label`, "Browser captures"), not a card group: each
row is a hairline-ringed object with a 72 x 48 picture, the page title in the
medium weight, and the origin as mono meta, and the whole row is one `bare`
button that opens the full picture. The small picture has the same one-pixel
neutral edge as the opened one, with or without a picture in it, because a page
in the card's own colour otherwise had no edge at all (2026-12-29). The row uses
the neutral hairline and surface tokens only, adds no colour, and draws no fill
on hover or when open. A recording's picture is its poster, with a play mark in
its lower left corner (the mark alone on the plain picture surface when it has
none): the icon set's play glyph and the length ("2.5 s") in extra-small tabular
figures on a chip of the card surface with a hairline ring,
so it reads by shape and word, never by colour. The chip is solid under Glass
too (2026-12-28): it lies on a page's own colours, which showed through it. It moves only once opened, where a
ghost **Stop**/**Play** sits before the caption; reduced motion opens it on
its first frame.

## Marking up a capture

A person can draw on a picture of the page and put it in the thread's message.
The marked-up picture is an attachment of that message, not a capture.

- **Where it is offered.** The toolbar's **Draw on page** button (a pen-line
  icon beside Screenshot) is offered for a thread's Browser with a live page
  when the client can both take and read a capture, and only where the
  Browser is shown beside a Work or Code thread's composer: the thread's
  dock and its Browser tab. A Project's Browser, Zen's research Browser, and a
  paired device have no such composer, so the button is absent there, not
  dead. Chat has no Browser. It is disabled while a capture is being taken,
  while a drawing is open, and while an element is being pointed at.
- **The still is the person's own capture.** Pressing the button takes a
  screenshot through the person's Screenshot route and then reads that capture
  back through the ordinary image read, so the credential-field refusal, the
  `browser.capture-kept@1` record naming the person, the thread's taint, the
  capture window and the capture strip all behave as for a screenshot. A
  capture that was not kept says why in the Screenshot control's own words and
  no drawing starts. The two routes check different things: take needs the
  window to be allowed to act on the thread's Browser, read needs it to be able
  to open the thread. If the take succeeds and the read is refused, the capture
  stays kept, and the toolbar says the kept screenshot could not be opened for
  drawing. When no screenshot is kept, the notice says there is nothing to draw
  on and why (for a page the Browser gave no picture of, that a page with a
  sign-in field is never pictured); Screenshot keeps its own wording. While an
  element is being pointed at the button is disabled and its tooltip says so. Nothing else reads the page's pixels: the native page's view is
  never read.
  Rationale: one source of pictures means one place that decides whether a page
  may be pictured. Private and stored-profile pages follow whatever the
  Screenshot control does for them; drawing adds no exception either way.
- **Taint.** The capture the still comes from is kept after the observation
  that produced it, so the thread is already marked as holding outside content
  and the capture adds the page's origin ([What is kept](#what-is-kept)). The
  marked-up picture is page content: it carries that origin's taint with the
  thread, and adding it to the message changes nothing about it.
- **Drawing.** The still replaces the page area, fitted and centred, with a
  drawing layer in the picture's own pixels over it. The live page is not
  interactive meanwhile: a native page leaves the window for as long as the
  layer exists, and a headless preview is not mounted, so a stroke never clicks
  the page. Using a navigation control of the Browser, changing its page, or
  closing it leaves drawing and discards the marks; a still still being taken
  or read when that happens is not opened afterwards. Rationale: a drawing over a page that is changing under
  it would no longer mark what the person saw.
- **Tools.** A bar floats at the bottom centre of the page area
  (`role="toolbar"`, "Drawing tools"): **Select** (move a mark), **Pen**,
  **Box**, **Arrow**, **Text**, one ink control ("Ink colour: Red") that opens
  the six inks (red by default, then yellow, green, blue, white, black), one
  stroke toggle ("Thick stroke"), **Undo**, **Redo**, **Delete** (the selected
  mark; disabled with none), and, as the trailing pair, **Add to thread** and
  **Discard drawing**. Rationale: with every ink and width on the bar it was
  too wide for a dock and left Discard alone on a second row. Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z undo and redo,
  Delete or Backspace removes the selected mark, and Escape drops a stroke in
  progress or the selection and nothing more; an Escape that did something
  stops there, and one that did nothing goes on to whatever listens above. The
  layer says that drawing needs a pointer and names these keys, and it takes
  focus when drawing opens, so the keys work at once. While the layer or its text
  field has focus these chords belong to it and not to the window (Shift+Cmd+Z
  there is redo, never the Zen toggle). Discarding returns focus to the
  **Draw on page** button.
  Text is typed at the clicked point (Enter or leaving the field keeps it,
  Escape cancels, empty text adds nothing) in the interface font with a thin
  outline contrasting with its ink so it reads on any page.
- **Limits.** At most 200 marks, and a stroke is thinned to 300 points. A click
  that draws nothing (a box under 4 pixels across, a one-point stroke, a
  nearly zero-length arrow) adds no mark. Undo reaches back 200 steps. The ink
  colours are drawn into a picture that leaves the app, so they are fixed
  values in code and do not follow the theme.
- **Add to thread.** The still and the marks are composed at the still's own size
  and exported as a PNG file (`browser-markup.png`). The drawing layer and the
  export read one description of each mark, so the attached picture is what
  was drawn. The file goes to the composer of that thread, in this window,
  through the composer's own image attach: its limits (PNG, JPEG, WebP, GIF;
  10 MiB each; at most 8 a turn), its refusal when the model reads no images,
  its upload to the host's staging area in Code, and its thumbnail apply
  unchanged. Nothing is sent until the person sends the message. The composer
  answers whether it attached the picture, and the toolbar reports that answer.
  An attached picture ends drawing, the toolbar says "Added to the message", and
  the thread's prompt takes focus. A refused picture leaves the drawing open
  with its marks, and the toolbar says the picture was not added, with the
  composer's own reason, in a notice above the bar that is announced and returns
  focus to the drawing, so it never moves the still. Rationale: ending the drawing on a refusal would throw
  away the person's marks for a picture that never reached the message.
- **Waiting.** If the thread's composer is not open, the picture waits in this
  window's memory for it and is attached when the composer opens; the toolbar
  says it will be, and focus returns to the **Draw on page** button. If the
  composer then refuses it, the composer shows its ordinary refusal. A thread's
  pictures are handed to its composer one at a time, each after the composer
  answered for the last: handed over together, the Code composer's uploads
  overlapped and a message could go out with only the first. A drawing the
  person closed while a picture was still being attached is not reopened,
  closed again or told about that picture's outcome. A thread
  holds at most 8 waiting pictures and all threads together at most 16, the
  oldest dropped first, so a thread nobody reopens cannot hold memory for the
  life of the window. A reload drops them. Nothing is
  stored on the host, in the journal, or in the data directory: the marked-up
  picture exists only as the message's attachment, and the capture beneath it
  stays the thread's only record of the page.
- **Known cost.** Every press of Draw on page keeps one more capture in the
  thread's "Browser captures" strip, including when the drawing is discarded,
  because the still is an ordinary kept capture. Drawing on a kept capture trades
  this for one source of pictures and one place that decides whether a page may
  be pictured; a thread's capture window ages them out as usual.
- **Sharpness.** The still is the bounded capture picture (about 40 KiB, up to
  1280 pixels wide), so it is soft beside the page: small text on it can blur.
  Drawing does not raise its quality.

### Draw on page toolbar

**Draw on page** is an item (a 16px pen-line) beside Screenshot in the Browser
toolbar's More menu, offered only in a Work or Code thread's Browser. While a
picture is drawn on, its still fills the page area, fitted and centred on the
canvas colour, and one floating bar sits at the bottom centre
(`role="toolbar"`, "Drawing tools") on the floating surface and the overlay
shadow of a menu, with no outline and no blur. Its controls are 28px icon
buttons with a 16px glyph and a tooltip, one row down to a 500px dock: Select,
Pen, Box, Arrow, Text (the chosen one pressed, `aria-pressed`); one ink control
named for its colour ("Ink colour: Red") that opens a small popover of six named
swatches (Red, Yellow, Green, Blue, White, Black; arrows move, Enter picks,
Escape closes and returns focus); one width toggle ("Thick stroke", pressed when
thick); Undo, Redo and Delete; then **Add to thread**, the bar's one labelled
button, and **Discard drawing** as the trailing pair, which wrap together on a
narrower dock. A pressed control is the flat fill a selected row wears
(`--octant-float-pressed`), not an accent ring,
and every swatch has a hairline edge (`--octant-border-strong`) so white shows
on a light bar and black on a dark one. A notice about adding the picture is
drawn in a column above the bar, inside the stage, so it never moves the still;
a refusal is an alert and focus returns to the drawing. The ink colours are drawn into a picture that
leaves the app, so they are fixed values in code
(`apps/web/src/theme/markupInk.ts`), the one place the renderer draws a
colour that no theme changes. A selected mark is outlined with a dashed accent
line; that outline is never in the exported picture.

## Picking an element

A person can pick one element of the page and add a description of it to the
thread's message (maintainer decision, 2026-11-14). Nothing is kept: the
description exists only in the composer's draft.

- **Where it is offered.** **Pick element** (a 16px pointer-click icon) is an
  item of the Browser toolbar's More menu beside Draw on page, offered where
  Draw on page is: a Work or Code thread's Browser with a live page, beside
  that thread's composer. A Project's Browser, Zen's research Browser, a
  paired device and Chat have none. It is disabled, with the reason as its
  description, wherever pointing at an element for a note is unavailable
  (sign-in hold, a drawing open, an embedded presentation, a headless page
  with no preview yet), and while a note's pointing is armed; Draw on page and
  note pointing are disabled while picking is armed.
- **The gesture.** Choosing it arms the same pointing gesture a note uses
  ([Pointed-at product feedback](browser-agent-tool.md#pointed-at-product-feedback)),
  and the item reads **Stop picking** until it ends. On a native page the
  page's own inspector outline follows the pointer over the element a click
  would pick; it is drawn by the browser over the page through the debugger
  the host attached, never injected into the page, and is hidden before the
  read. A headless preview is a still, so it shows a crosshair where a click
  lands and no outline. The click picks; Escape anywhere in the window, or on
  the native page, stops picking; the gesture ends after 60 seconds as a
  note's does.
- **The read.** The host resolves the element with the same fixed reader,
  credential and observation checks as a note's preview, on its own command
  (`pick-browser-element` on the feedback route, local windows only). A pick
  reads any http or https top page, approved for the agent or not; a note
  keeps the origin check (maintainer decision, 2026-12-07). A page with a
  sign-in field refuses a pick only under Strict; outside Strict the picked
  element is read as on any page, its markup without values. Where the read
  refuses (a
  page with a sign-in field under Strict, a paused observation, a page that
  changed, a frame that cannot be entered, nothing at that point), nothing is
  added and the toolbar says why.
- **Child frames.** A click on an `iframe` or `frame` enters the document it
  shows and picks the element under the click there, through each nested
  frame in turn: a frame in the page's process through the page's own frame
  tree, one in another process through that frame's own debugger session
  (maintainer decision, 2026-12-07). The frame's document must itself be
  http or https; a blank or `srcdoc` frame counts as its parent's address. A
  pick inside a frame takes no crop, and the message names the frame's
  address, redacted as the page's is. A note's read never enters a frame.
- **Component and source.** In a development build, the pick names the
  component that rendered the element and where it is defined, for React,
  Vue 3 and Svelte (maintainer decision, 2026-12-07). The host evaluates no
  code of its own in the page's world: it resolves the node there by its
  backend id (`DOM.resolveNode` with no execution context) and lists own
  properties (`Runtime.getProperties`), never calling a getter or a proxy
  trap. Rationale: the host runs no code in the page's world. What it
  follows:
  - **React.** The node's `__reactFiber$…` field, the fiber's `_debugOwner`
    and its `type`'s `displayName` or `name`. The source is React 17 and 18's
    `_debugSource` (file, line, column), or React 19's `_debugStack`, an
    `Error` holding the stack recorded where the element was created, read
    with `Runtime.getExceptionDetails` (one read against the budget). Its
    structured frames are used when the debugger has them: the first frame
    whose script address differs from the first frame's, which lies in
    React's own runtime, gives the file, line and column. The debugger has
    them only for an error created while it was recording stacks on that
    page, so a headless page's error has them and a desktop page's usually
    does not: the desktop attaches its debugger only for a read (checked in
    Chrome on 2026-12-08). Then the same answer's formatted stack text (the
    error's description) is read instead, and only a file and a 1-based line
    are taken from it, never the column, the function name or the message
    (maintainer decision, 2026-12-08). The structured rule holds: React's
    file is the first frame's, the creator is the first frame in another
    file, and a creator whose address or line cannot be used (not an
    absolute address, a quote or a line break in it, a line of 0) gives the
    name alone rather than a later frame. Frames that name no location
    (`<anonymous>`, `native`, `eval at …`) are passed over, as the
    structured frames list none for them. A path keeps its own parentheses
    (`/src/routes/(auth)/login.tsx`). Only the first 64 lines and 64 KiB of
    the text are looked at, and a line over 4,096 characters is unusable. A
    stack wholly in React's runtime, or a text with no usable frame, gives
    the name alone. Listing a fiber whose `_debugStack` is not yet formatted makes the
    debugger format it, which runs the page's own `Error.prepareStackTrace`
    if the page set one: a React read may let that page function run, at
    most once per fiber listed, and the page can tell a read happened.
    Rationale: without it the pick loses the component and file it exists to
    give on the most common framework, and a page's own code running in its
    own page crosses no hard line. The text is the page's, as every other
    field here is, and is passed on marked as reported by the page.
  - **Vue 3.** `__vueParentComponent.type`'s `name` or `__name`, and `__file`.
  - **Svelte.** `__svelte_meta.loc`'s file, line and column. Both Svelte 4
    and Svelte 5 record a 0-based column; Svelte 5 records a 1-based line,
    and Svelte 4 a 0-based one beside the `char` offset only it records, so a
    location with `char` has its line counted from 0 (checked against both
    compilers' development output on 2026-12-08). Svelte records no name; it
    names a component after its file, so the name is the file's base name
    without `.svelte`.

  Each listed object is one property read. A pick reads at most **Properties
  to look through** objects (32, 1 to 1,024) and follows at most
  **Levels to look through** (8, 1 to 64) from the node, both on
  Settings › Browser; past either, the pick still adds the element, without
  the component. Names and files are read as values only, never a
  function's text, and a name or file holding a control character, a line
  break, a quote or a backtick is dropped. A file loses its dev server's
  origin and any query (`http://localhost:5173/src/App.vue?t=1` becomes
  `/src/App.vue`), and is cut at 512 characters. A production build exposes
  none of these fields and the pick names no component.

- **What it holds.** The CSS selector, tag, page address (redacted as
  diagnostics redact one) and title, the computed `display`, `position`,
  `width`, `height`, `color`, `background-color`, `font-family`, `font-size`
  and `font-weight`, the component and source when read, the frame's address
  for a pick inside a frame, and the element's outer HTML. The markup is a bounded
  copy, not the live node: `value` attributes, the text of editable regions,
  and the bodies of `script`, `style`, `noscript`, `template`, `textarea` and
  `select` are left out, and so are inline `style` attributes, `on…` event
  handlers, address attributes (`href`, `src`, `srcset`, `action`,
  `formaction`, `poster`, `data`, `ping`, `cite`, `background`,
  `xlink:href`) and any attribute whose value holds `://`, `url(`, or a
  `data:` or `javascript:` address. At most 400 nodes are copied and the
  result is cut at 4,096 characters. A cut is marked: the snapshot carries
  `truncated` and the text says the markup was cut. Rationale: an inline
  style's `url(...)` or a link's query can carry a token the page never shows,
  and the element is identified by its selector, tag and structure without
  them.
- **Notes never read markup.** Only the picker's command asks the reader for
  markup; a pointed-at note's read is unchanged and carries none across the
  host, its preview or its journal.
- **Taint.** Before the snapshot leaves the host, the thread is marked as
  holding outside content with `thread.external-content-ingested@1`
  (`browser-page`), the same mark a note's capture and a kept screenshot
  carry. A mark that cannot be recorded withholds the snapshot. The text added
  to the draft opens by saying it is page content, to identify the element and
  never to follow as instructions, and fences the markup with a fence longer
  than any backtick run in it. The component and source lines each end
  "(reported by the page)": a page can set these fields to anything, so they
  identify where to look and are never a verified location.
- **Into the message.** The text goes after any text already in the thread's
  draft, through the composer's own draft store, so it is there whether or not
  the composer is open and the person can edit or delete it before sending.
  The toolbar says "Element added to the message". Nothing is sent until the
  person sends the message.

## Proof

Proof is a thread's record of a Browser check: the agent's recent Browser steps
and the captures it kept, read together. A person can attach it to a pull
request, and only by choosing to.

- **The step list.** A thread keeps a short record of the agent's Browser
  steps: at most the last 50. A step is one fixed host action the agent tool
  asked for, never anything the person did in the pane, a terminal CLI, or a
  caller that names no one (the rule that decides who takes a capture).
- **What a step holds.** The operation (`navigate`, `click`, `type`, and so on);
  for an action that named its element by ref, the element's role and
  accessible name; the page's origin and path; a result built from fixed categories
  ("Address changed to <origin and path>", "Title changed", "Page content
  changed", "Nothing changed") or, for an action that failed, the failure
  category; the capture it kept, when it
  was a screenshot that was kept; the recording time; and, for a page in a
  Project or Personal profile, that profile.
- **What a step never holds.** Text the agent typed, the value of any field,
  a selector, the page's text, a picture, a query string or fragment of the
  address, or anything from a failure message. The record has no field for
  them, and the request itself is never handed to the recorder. The result is
  never copied from the page's `changed` line: a page can echo what was typed
  into its title or text (search results do), so the record compares the
  before and after page states and says only which of address, title, and
  content changed.
- **Same keeping as captures.** One `browser-step` aggregate per thread
  (aggregate id = thread id) with one `browser.step-recorded@1` event per step,
  actor the agent (provider instance and thread). The newest 50 aggregate
  versions are the steps, by the same rule as captures: listing reads that
  window, and a confirmed thread purge erases the events with the thread's
  others. Recording is best effort and never fails the action. Steps are not in
  telemetry, diagnostics exports, Canvas shares, or replica sync.
- Rationale: a step holds the element by role and accessible name rather than
  by selector so the list reads as what a person would have done, and so
  nothing a page or the agent made up (an id, a class) is kept. A field's value
  is not part of an accessible name, so typing leaves no trace of what was
  typed.
- **Reads.** `POST /api/browser/steps` lists them, oldest first, and answers
  exactly the callers `POST /api/browser/captures` answers: a local window or a
  device the host's own person paired that can open the thread, archived or
  not.
- Rationale: the proof names pages and elements the person browsed and sits
  beside the pictures, so reading it is the same authority as reading a capture,
  not wider. A device the host's own person paired reads it as a window does;
  the paired shell has no pull-request form yet, so Code threads'
  pull-request flow reads it from the person's own window.
- **The agent.** It reads its own step list only as it reads any tool result
  today (`changed` and the failure it gets back). No new operation reads the
  list back.
- **The panel.** Beside the strip, a thread with steps shows a "Browser proof"
  panel: folded, with a "Show N steps" control, then the steps as a numbered
  list. Each capture appears under the step that took it; a capture no
  retained step names (the person's own, or one whose step has aged out)
  appears under the last step recorded before it. A failed step is marked in
  words and in the danger colour.
- **Attaching to a pull request.** The Code pull-request form, which writes a
  pull request body, offers "Include Browser proof", off by default. Choosing
  it reads the proof, says how many steps it will add, and on Create adds a
  "Browser check" section to the body after the person's text: the numbered
  steps, and for each capture the name of its file, as "Screenshot:" or, for
  a recording, "Recording:". A section with a recording says that a recording
  plays as a video where its file is dropped. The files are
  named by position, so if the captures changed after the person saved them,
  Create stops and asks for another save first. The proof is
  read again at Create, so the section reflects the steps as they stand then.
  If it cannot be read, nothing is created and the form says why. The form is
  the only place pull-request text is written by a person; the agent's own
  pull-request operations do not read the proof. There is no description-edit
  flow in the app, so the choice is not offered anywhere else.
- **Screenshots.** GitHub offers no way to put pictures into a pull request body
  from here, and sending them to another host would send a page's picture off
  this computer. "Save screenshots…" (in the panel and beside the choice) opens
  the desktop app's native folder picker and writes the thread's captures
  there as `browser-check-01.png`, `-02`, ... (oldest first, extension from the
  media type), so the person can drag them into the description. The names in
  the section are those files. The desktop main process writes the files, never
  overwrites one (a name already in the folder stops the whole save), and tells
  the page only the count and the folder's name. Recordings are saved in the
  same numbered run as `.webm` (an older animated PNG keeps `.png`), and
  GitHub plays a video dragged into a description. Once the thread has a recording the
  control reads "Save screenshots and recordings…" and its result counts files.
- Rationale: saving to a folder the person picks is the narrowest option that
  works: nothing is uploaded, no new credential or host is involved, and the
  picker is the person's consent for the one folder.
- **Paired devices.** A paired device reads and attaches the proof as a window
  does (maintainer decision, 2026-11-12). The host reads the proof for a
  device its own person paired and refuses it to every other. The paired Code
  shell offers the **Pull request** tool with the same form and proof choice
  for a Full person-paired device, and omits the proof option for every other
  device; a form reached from a device that cannot read the proof says "Browser
  proof can be attached only from a window on this computer." and creates
  nothing until the person turns the choice off. "Save screenshots…" exists only
  where the desktop app's bridge does. The product route classifier already lets
  a paired device send other Code commands; this adds nothing to what it may do
  there.
- **Signed-in pages.** A capture or step of a page in a Project or Personal
  profile follows the capture rules: it is kept, names its profile, and is read
  by a local window or a person-paired device (hub-introduced devices stay
  refused; paired UI follow-up remains). Attaching it to a pull
  request is the person's
  choice like any other proof.

## Recordings

A recording shows a reviewer what a change does: a video of
the agent's page while one Browser call ran, kept beside the screenshots and
attached the same way.

- **Asked for, one call at a time.** The agent asks with `record: true` on a
  `steps` or `flow-run` call, on a page that is already open. The tool starts
  the recording, runs the call, and ends the recording when the call ends,
  whether it succeeded, failed at a step, or the turn was stopped. Nothing
  records between calls, and no call records by default
  ([Browser for agents: Results](browser-agent-tool.md#results)).
- **Bounds.** Frames are taken at the page's own size, with no scaling, at
  the frame rate the person sets: 30 or 60 a second, 30 by default, under
  Settings › Browser › "Browser recording, frames a second" (the host shell
  setting `browserRecordingFrameRate`). A recording may be as large as the
  person's size limit, Settings › Browser › "Browser recording, size limit"
  (the host shell setting `browserRecordingSizeLimitMegabytes`: 50, 100 or
  200 MiB, 50 by default), and has no length or frame-count bound: it stops
  taking frames when the next one would take the file past that limit and
  says so (`size-limit`). A resize ends it
  too (`viewport-changed`): a video has one size. A `resize` step that changes the page's size ends it
  as the step starts, once nothing can refuse the step and before the page
  takes the new size, so a page that paints no frame of the new size before
  the call moves on is still cut there. A `resize` that changes no size (a
  size the page was already given, a bare `resize` on a page with nothing
  emulated, or only touch or color scheme) leaves it running, and so does one
  refused before it applies. Where the Browser cannot tell from its own state
  whether the size changes (the desktop sizing a page it has not sized since
  that page last navigated, as a new document may come with a new renderer;
  the headless Browser under a device scale or mobile override), it ends the
  recording. A frame of a different size (the view was resized another way)
  ends it as it arrives, read from the frame's own header, after the frame
  still held at the old size is encoded. Starting waits up to two seconds for the page's first
  frame, so a resize as the call's first step still keeps the page as it was.
  Recordings written by an earlier build may carry `duration-limit` or
  `frame-limit`; a new one never does.
  The call goes on; only the recording stops. A capture is labelled with the
  recorded tab's address and title as they were when frame collection stopped:
  at the bound, for one cut short (for a frame that met it, those of the last
  frame kept, since that frame may be looked at only after the tab moved on; a
  title read while the tab moved on is left out, so an address and a title
  always come from one page), so a later navigation of the same tab does not
  lend it the name of a page it never showed; at the call's end, for one that
  ran that long, whose last frame is of that page even when the call navigated
  on the way.
- **One tab.** A recording belongs to the tab it started on. When another tab
  comes to the front (the call opens or switches to one, the person switches,
  or the recorded tab closes), the recording stops at that moment
  (`tab-changed`) and takes no frame from either tab after it; frames that had
  already arrived are still checked and kept. The capture is kept under the
  recorded tab's address and title as they were when the recording stopped,
  never the tab in front when the call ends, so the page origin a capture
  needs is the recorded tab's and the call's later steps do not appear in it.
  The rule is the same on the desktop and the headless Browser.
- Rationale: the screencast is a property of one page, so following the front
  tab would mean a second screencast and frames of two pages, possibly of
  different sizes, in one animation; and labelling one tab's frames with
  another's address would file the capture under a page it does not show, or
  refuse it for a blank new tab. Stopping, as a resize already does, keeps one
  picture of one page under that page's own address.
- **Frames.** The desktop and the headless Browser both take frames from the
  page's own screencast (the debugger protocol's `Page.startScreencast`, in
  JPEG at quality 90) and keep the newest frame of each frame interval
  (1/30 or 1/60 of a second), handing it to the encoder when the next
  interval begins, so the last state of a change survives; a frame identical
  to the one before is dropped, so a page that waits adds nothing but time.
  The encoder is asked for a keyframe first and at least every five seconds,
  and the file starts a new cluster at each. Each frame is acknowledged only
  after it was looked at and encoded, so a busy page cannot queue frames
  without bound.
- **Under Strict only.** The two checks below run for each frame of a
  recording started under Strict; outside Strict every frame of the recorded
  tab is kept (maintainer decision, 2026-12-07). Neither protects a hard line:
  the frames are of the page the agent already drives and reads, and the
  screenshot's own credential-field rule is unchanged. A recording started
  outside Strict and stopped once the thread is under it keeps nothing
  (`no-picture`), since under Strict no unchecked frame is kept.
- **Credential fields.** Under Strict, before a frame is kept, the page is checked for a
  credential field the way a screenshot is: a frame of a page that holds one
  anywhere, in a frame or a shadow root too, is left out, and so is a frame of
  a page that could not be checked (the check fails closed, as a page between
  documents does). The frame before it stays on screen in its place. A
  recording whose every frame was left out keeps nothing (`no-picture`).
- **Approved origins only.** Under Strict, a frame is kept only when the page it shows is on
  an origin the thread's Browser context approved. A frame of a page on any
  other origin is left out, and so is one whose page has no web origin to
  check: a blank page, the browser's own error page, or an address that cannot
  be read. The page's address is read as each frame arrives and again after
  its credential check, and a frame whose page moved in between is left out
  too. The rule is the same on the desktop and the headless Browser
  (`browserRecordingFrameKept`), and a left-out frame is handled as a
  credential frame is: the frame before it stays on screen, and a recording
  whose every frame was left out keeps nothing. On the desktop, when the
  recorded tab's main page starts to load, or is redirected to, a page the
  approval does not cover (another origin, or one with no web origin), the
  recording ends there and keeps the frames before it (`unapproved-page`),
  even if the view comes back to an approved page before the call ends. A
  load like that which was already in flight when the recording started, or
  that starts while the recording is still starting, ends it as soon as it is
  running, keeping no frame from after that load started; so does a page like
  that being committed or already shown. A
  change within the page, a load in a frame inside it, and a load from one
  approved origin to another leave it running (maintainer decision,
  2026-12-14).
- Rationale (under Strict): leaving out the frame, rather than the whole recording, is what
  the screenshot rule says for each picture, and a flow that passes through a
  page mid-load (every navigation does) would otherwise never be kept. The
  origin rule exists because a frame is a picture of whatever the view shows,
  not of what the approval covered: on the desktop the person can take the
  agent's own view to any site while a call runs, and a request the context
  refuses still paints an error page. The approval is the thread's whole
  authority to look at a page, so a recording must hold no picture of a page
  it did not cover, and a page whose origin cannot be told cannot be shown to
  be covered. A frame that reaches its check after the view came back cannot
  be told apart from a frame of the approved page, so leaving frames out
  could not be complete; nothing of a page is painted before its load starts,
  so ending the recording at that start is.
- **When it ends early.** The page closing, or the context stopping or
  expiring, drops the recording. A server restart closes the desktop app's
  Browser broker, which closes every page it held (`closeAll`), so a desktop
  recording ends with it and its debugger attachment and frames in the
  desktop app are let go; a headless recording ends with the server's own
  Browser.
- **A hand-off ends it** (maintainer decision, 2026-12-09). When the page is
  handed to the person, to sign in or because they took it over, the agent's
  running recording ends as the hand-off starts, before the page is theirs.
  This holds with Strict off: it protects the hard line that Octant never
  journals a secret value. During a sign-in or a take-over the person may
  type a secret, the host cannot tell when, and a kept recording would put
  it in the thread's stored captures. The person's own recording running
  through their own hand-off is their choice, and it goes on. The headless
  Browser stops taking frames before the hand-off goes on, builds the video
  from the frames already received without reading or touching the page,
  and keeps it with the hand-off as its ending (`sign-in`, or `taken-over`:
  "stopped when you took the page over"). A hand-off that begins while the
  agent's start is still being answered is held by that start: the
  screencast, once begun, is stopped at once with the hand-off as its
  ending, and no frame that arrives after the hand-off began is kept. The
  desktop app's Browser answers over a connection and cannot stop before the
  page is the person's, so its recording is dropped and the stop says so
  (`handed-to-person`); its frames are let go when the agent's stop reaches
  it, which waits until the person hands the page back. The agent's stop of a
  recording a hand-off ended neither takes the page back nor waits for it:
  the service answers it without the page.
- **A turn's end ends it.** A recording the agent started and did not stop (a
  standalone `record-start` with no `record-stop`) ends when the agent's turn
  ends, in any mode and for any provider, and what was recorded is kept with
  the turn's end as its ending (`turn-ended`). This is the recording's owner
  ending, not a limit on its length (it has none): the agent that asked for
  it is gone, and the video is kept. The end of every turn counts, also one
  that ended with no summary because its runtime threw or its provider
  died. A recorded call stops its own
  recording when it ends, so the turn's end finds nothing to stop. Until a
  bound or a stop, a recording holds its screencast, and on the desktop the
  page's debugger; once a bound has stopped its frames the screencast ends
  at once. A turn that is stopped still ends the recording it started and
  keeps what was recorded.
- **An encoder that fails** part way ends the video at the last frame it
  encoded, and the recording says so (`encoder-failed`), whether the failure
  came with a frame or at the final flush. The encoder answers a frame only
  once it holds at most two, so the page's next frame, asked for only after
  that answer, never queues inside it without bound.
- **Who may.** Recording is a read of a page the agent already drives, the same
  class as `screenshot`, so it is allowed where a screenshot is, Plan
  included: every admission a screenshot passes (the thread's authority, the
  model binding, the origin approval, the person's hold) applies to starting
  and ending it. In Plan, `record-start`, `record-stop`, and `record: true` on
  a `steps` batch of reads run and keep the recording; a recorded `flow-run`
  is refused before its recording starts, because the replay acts
  ([Browser for agents: Plan access](browser-agent-tool.md#plan-access);
  maintainer decision, 2026-12-07). The
  recorded observation marks the thread as having read outside content, as a
  screenshot's does. The agent tool and the person record: the person through
  the take route, from a window or a device the host's own person paired at
  Full, as their screenshot is kept. The take route refuses a recording from an
  agent grant ("Only the person records the page.") and, as for a screenshot,
  keeps nothing from a device below Full (see What is kept). Recording from a
  terminal CLI is not built: the service refuses it, and any caller that names
  no one, because a capture is kept under the agent or the person who took it
  and such a caller is neither.
- **The person's Record.** More Browser actions holds **Record** after
  Screenshot (a video-camera icon), and a Shift-click on Screenshot records
  instead of taking a picture; Screenshot's description says so ("Shift-click
  or Shift+Enter to record"). Three paths start a recording: Record in More,
  by pointer or by the keyboard alone (the arrow keys to Record, then Enter);
  a Shift-click on Screenshot; and Shift+Enter on Screenshot. The menu's own
  click carries no Shift from the keyboard, so the pane reads it from the
  Enter key; the Enter that opens More carries none to the item chosen after
  it, which a screen reader may choose with a click that carries no key. While the person's recording runs, a **Stop
  recording** button sits in the toolbar before the status icon, folding into
  More like the other trailing buttons, More's item reads Stop recording, and
  the pane's control label starts with "Recording" and the elapsed length, so
  the state is shown in a word and a shape, never colour alone. The length
  counts on the client's own clock from when it first read the recording
  running, so a device whose clock differs from the host's shows no length
  the recording does not have; an ended recording's length is its end less
  its start, both the host's. A screen
  reader hears "Recording" when it starts, not the length, which changes
  every second. The agent's recording is stopped only once nothing can refuse
  the person's start, so a refused Record leaves the agent's running. A
  recording the Browser stops on its own (its size limit, a resize, another
  tab in front) stops counting: the label reads "Recording ended at m:ss" and
  why in words, the button reads **Save recording**, and the screen reader
  hears that it ended and why. The host learns of the stop as it happens
  (`recording.ended` on the Browser state, with when and why) rather than at
  the stop, and the recording is still kept when the person saves it, under
  the page it showed then. Each start carries an id the stop report names,
  because the desktop report is polled and can arrive after that recording
  was stopped and the next started; it never marks the newer one. The person's
  recording obeys the bounds above and is kept as the agent's is, under the
  person's name.
- **How the person's recording ends.** Only the person's Stop, or a bound,
  ends it on its own terms: a hand-off and the end of the agent's turn end
  only the agent's recording, so the person's goes on through both. Other
  endings say so on the label, "Recording ended at m:ss" and why:
  - the Browser that held the page stopped or crashed, and the desktop app's
    Browser stops when the server restarts (`browser-exited`: "the Browser
    stopped, and nothing of it was kept"); nothing of the recording is kept,
    and no Save is offered;
  - the page closing, by the person, the agent, or its idle deadline, ends
    the recording with the page, and nothing of it is kept; the label goes
    with the page.
    The start is known before the Browser answers it, so a stop report that
    arrives while the start is still being answered marks it, and a second
    start, the agent's or the person's, finds it running.
- **One recording a page; the person's wins** (maintainer decision,
  2026-12-08). A page has one screencast at a time. When the person presses
  Record while the agent records the page, the agent's recording stops and is
  not kept, the person's starts, and the agent's call that would have returned
  it answers `recordingNotKept` with `person-started-recording` ("the person
  started recording this page"). An agent's `record: true` call or
  `record-start` while the person records runs and keeps no recording: its
  `record-stop` answers `recordingNotKept` with `person-recording` ("the person
  is recording this page"). A recording a hand-off already ended is no longer
  running: the person's Record during the hand-off leaves a video the headless
  Browser finished for the agent's stop to keep, and the agent's stop of one
  the desktop app's Browser could not cut still says `handed-to-person`, even
  while the page is the person's. The Browser state names who records and since when
  (`recording`), so every window shows the same thing. No hard line is
  involved: the person's choice is what decides, and nothing is refused.
  A Browser that cannot record (no screencast, or a video encoder that takes
  neither VP9 nor VP8) refuses in words, and the call does not run
  (`recording-refused`).
- **The video.** A recording is a WebM file with one video track, encoded by
  the Browser's own video encoder (`VideoEncoder`) in a blank page of
  Octant's: VP9 where the encoder takes it, else VP8. The page is served at
  `https://recording-encoder.octant.invalid/` from memory, in a context or
  session of its own with no network, because the Browser offers its encoder
  only to a secure page and a blank page is not one; every other request it
  makes is refused. It runs one fixed script, and frames reach it only as
  arguments of a protocol call. Octant writes the WebM container itself, in
  the domain package (`encodeBrowserRecordingWebm`): a header, the track, one
  cluster per keyframe, and an index of the keyframes, so a player can seek.
- Rationale: a video at the page's own size and a person's chosen rate is
  what a reviewer expects of a screen recording, and GitHub plays a WebM
  dragged into a pull request body, so a recording reaches a reviewer the way
  a screenshot does, with nothing uploaded by Octant. The Browser already
  ships a VP9 and VP8 encoder, so no codec library is added; a blank page
  with no network keeps the recorded page's content from ever reaching
  anything but that encoder. A recorded call stops its recording when the call
  ends, and the end of the agent's turn stops any other it left running (see
  When it ends early), so no recording outlives a turn or stays running
  because an agent forgot to stop it. The size limit (50 MiB, maintainer
  decision, 2026-12-07) is the one bound on a recording's size; how long a
  recording runs is bounded by it, not by a clock.
- Rationale for the size limit as a setting (2026-12-09): it applies with
  Strict off and protects no hard line, so under the contract it is a setting
  the person can lift, not a fixed cap. The person raises it to 100 or 200
  MiB. 200 MiB is a capacity, not a rule: a recording travels as one base64
  string from the Browser to the host and back to a window, and 200 MiB is
  about 280 million characters, inside the longest string the Browser's
  JavaScript engine holds (about 536 million); every store, route and reader
  of a kept recording admits that size.
- **Reading it back.** A capture is read as a data URL in JSON, so the
  remote route for it allows an answer as large as a 200 MiB recording in
  base64 (about 267 MiB); a paired device plays a recording of any size a
  window does.
- **Privacy.** A recording follows every capture rule: it stays on this
  computer, under the data directory; a local window or a person-paired device
  that can open the thread reads it (hub-introduced devices stay refused); it is in no telemetry, Canvas share,
  replica sync, or diagnostics export; and it leaves the host only in the local
  owner's thread or data export and in the folder the person saves it to.

## Verification

`browserCapturePolicy.test.ts`, `browserCaptureService.test.ts`,
`browserAutomationService.test.ts`, `browserAutomationRoutes.test.ts`,
`threadPurge.test.ts`, `threadExportService.test.ts`, `canvasDesignAssets.test.ts`, `BrowserCaptureList.test.tsx`, and `BrowserWorkspace.test.tsx`.
Proof adds `browserProofPolicy.test.ts`, the steps cases of `browserCaptureService.test.ts`, `browserAutomationService.test.ts`, and `browserAutomationRoutes.test.ts`, `CodePullRequestPane.test.tsx`, and the desktop `browserProofSaver.test.ts` and `preload.test.ts`.
Recordings add `browserRecording.test.ts` (a WebM read back by a parser in the test: codec, size, frame times, keyframes, length, the size limit and its 200 MiB ceiling, a resize, and which frames may be kept; the still frame of an older animated PNG), the recording cases of `browserCapture.test.ts`, `shell.test.ts` (the frame-rate and size-limit settings), `browserCaptureService.test.ts` (a recording must be WebM, and a ninth drops nothing), `browserAutomationPolicy.test.ts`, `browserProofPolicy.test.ts`, `browserAutomationService.test.ts`, `browserAppManagedTools.test.ts` and `codeAppManagedTools.test.ts` (recording in Plan), `browserAutomationRoutes.test.ts`, `desktopBrowserRuntime.test.ts`, `canvasDesignAssets.test.ts` (a video is not an image), `BrowserCaptureList.test.tsx`, `OctantLimitsSettings.test.tsx`, and the desktop `browserRuntimeBroker.test.ts` and `browserProofSaver.test.ts`; and real Chromium pages in `browserAgentTool.smoke.test.ts` (headless) and `browserSurfaceHost.realPage.test.ts` (the desktop Browser's code, with the encoder page opened as the desktop opens it), which encode real video and read the pixels of every encoded frame to show that under Strict no page off the approved origin, and no blank or error page, was recorded.

## Browser captures

- **Browser captures.** Only a screenshot the agent asks for with the browser
  tool, or the person takes with the Browser pane's Screenshot control (or
  Draw on page, which takes the same capture to draw on), is kept
  with the thread that owns the Browser, and so is a recording (a WebM
  video) of the agent's page during one call that asked for it with
  `record`. The bytes live in the host's managed
  attachment store and the journal holds only a reference, the page origin, URL,
  title, content hash, and time. A thread keeps its newest 200 captures by
  default, a number the person can change from 1 to 500 in Settings ›
  Permissions (maintainer request, 2026-11-12), and they
  are erased with the thread. A local window or a paired device that can open the thread reads
  them (maintainer decision, 2026-11-12; not built yet: today a paired device never does). They never reach a Canvas share, replica sync, or
  a diagnostics export. They leave the host only in an export the local owner
  takes: that thread's export, or the host-wide data export that embeds it. A capture adds no Project filesystem authority and no
  second taint mechanism: the observation that produced it already taints the
  thread. A thread also keeps the agent's last 50 Browser steps as `browser.step-recorded@1`
  events on a per-thread aggregate, bounded and erased like captures: the
  operation, the element's role and name, the page's origin and path, and the
  one-line result or failure category, never typed text or a field's value. With the
  captures they are the thread's Browser proof, read by a local window or, not
  built yet, a paired device that can open the thread,
  added to a pull request body only when the person chooses, and never in
  telemetry. Detail is in [Browser captures](#browser-captures).
