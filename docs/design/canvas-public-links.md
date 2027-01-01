# Canvas public links

This topic specification owns public share links for a Canvas: the Settings
switch, publishing through the export approval card, what leaves the host,
the link's terms, the host's record of each link, and the reference Canvas
share service that stores and serves them, which lives at `apps/share` in this
repository and is self-hosted: every user runs it on their own host (or points
Octant at another service they choose). Ogard Labs runs one, beside its public
[Octant Connect](octant-connect.md) and only for people signed in there.
Architecture owns the
boundary: the external call it adds
([Overview and principles](../architecture.md#overview-and-principles)), what
a share carries
([Canvas documents, designs, and prototypes](canvas.md#canvas-documents-designs-and-prototypes)),
and the release scope
([Current Release Boundary](../architecture.md#current-release-boundary)).
Authenticated snapshots and exports to a folder or a gist stay as
[Canvas: Shares](canvas.md#shares) describes them.

Approved by the maintainer on 2026-10-20: the service can read what it is
sent, so it can draw the page and link previews. The host side, the wire
contract, and the reference service (`apps/share`) are implemented. On
2026-11-07 the maintainer decided that no service address is set by default, and
moved the reference app into this repository for one-command deploys. On
2026-12-27 the maintainer put one beside the public Octant Connect (see
[Current Release Boundary](../architecture.md#current-release-boundary)).

## Off until the person turns it on

- Settings › Computers & devices › **Public links** is off by default, and no service
  address is set by default: the person
  enters the address of one they run or trust (the reference app at
  `apps/share`). A computer signed in to [Octant Connect](octant-connect.md#share-links)
  is offered the address of the share service beside it, and uses it only when the
  person accepts. A service address is `https:`; `http:` is accepted only for a
  loopback address (`127.0.0.1`, `::1`, `localhost`) so a self-hosted service
  can be tried on one computer.
- While the switch is off, or no address is set, the Public link destination is
  not offered, no request reaches any service, and nothing is prepared for it.
  Where the destination would stand, one line says that public links are off and
  names their place in Settings, as a link where that window can open it.
  Turning the switch on sends nothing either: the first request is the person's
  first publish.
- Turning the switch off does not delete links that exist. They live at the
  service until they expire or are revoked, so the Canvas still lists them and
  **Revoke** still works because withdrawing a link only narrows access.
  The panel hides **Update** while the switch is off. The host refuses both
  updates and new publications.

## Thread snapshots

**Share as link…** in a thread's **More** menu prepares a private Canvas for
review, and Chat offers the same item in Thread actions. Both first open a
dialog that says that nothing leaves the computer until the person shares the
copy, what the copy holds (the newest messages, without files or tool records),
that the person reviews it, and where the public link is made (Share, then Make
a public link, in the Canvas, with where public links are turned on, since they
are off until the person does). Its confirm reads **Make a private copy**, so
the menu item never makes or publishes anything by itself. A Full paired browser
offers
it on the active thread. The phone app offers the same item in a thread's menu,
says the same before it makes the copy and then opens the Canvas, whose Public
links make the link; an older computer that lacks the route is named as
needing an update (maintainer request, 2026-12-26).
`POST /api/threads/share-snapshot` takes only the mode and thread ID. The host
requires a local window or the equivalent Full person grant, checks the export
scope, resolves the active workspace again and records the actual actor on
creation. It returns a Canvas create result.
The renderer cannot supply content or a destination in this call.

The host keeps the title and at most the newest 200 readable messages,
in order with speaker labels: each message is written as the speaker's word
("You" or "Assistant") on a line of its own above it. The app shows that word as
the speaker's label and never as part of the message, and the stored text stays
as it is so existing copies and public links are unchanged. It excludes file,
image, browser, tool,
artifact and provenance records. Code adds paths and excerpts of final
turn captures, newest first, under **Changes to files**. Only the turn's own
evidence can supply a diff. The host redacts the text before truncating
and caps the section's source text at 40 KiB. Missing evidence, incomplete
reads and omitted or truncated messages are marked in the document, in words a
reader who never saw the thread understands: with nothing to show there is no
heading, only a sentence that file changes are not in the copy or that none were
recorded.
Each text block fits 32,768 characters. The host checks the finished share
projection including title, summary and JSON escaping against 262,144 UTF-8
bytes and the Canvas limit of 128 blocks. It drops older groups first and
refuses a copy that still cannot fit. An absolute path in a message or a diff
can stay in the private draft for review. The public-link checks still
refuse it until the person removes it.

Preparation makes no external request. In the Canvas, **Make a public link…** in
Share, or **Export** with **Public link** chosen, shows the configured service and payload. The ordinary approval, revision,
expiry and revocation rules below apply. Cancelling or losing the connection
keeps the private document. Further turns never change an existing link.

## Publishing is the person's act

- A link is published only through the Canvas export flow, destination
  `public-link`, format `share-document`, and only after the person approves
  the export approval card, in a local window or on a paired device (maintainer
  decision, 2026-11-12). A device the host's own person paired prepares and
  approves as a local window does, and an unproved or restricted device is
  refused (`resolvePersonCanvasContext` in `apps/server/src/canvasRoutes.ts`).
  Paired Chat, Work and Code threads use the same Canvas reader and link list
  as the host. Opening a Canvas exposes its existing public links and Copy link
  through the authenticated device session and current Canvas read grant. A
  browser the host's own person paired also gets the person's Canvas controls
  (`PERSON_CANVAS_CONTROLS` in `apps/web/src/remote/remoteProductClients.ts`):
  export offers, prepare and approve, link revoke, Public links settings, the
  network switch, comments and the design-system switch. Any other session's
  client omits them. Changing thread, mode or host client closes the reader.
- A paired device's Canvas read grant is **thread read authority**: the host
  serves a thread's Canvas cards, and a Canvas's content, history, design
  images, HTML file, running-design page and public-link list, when the
  device may open the thread the Canvas
  belongs to, by the same check that thread's own routes run (Chat's thread
  read rule, Work's and Code's thread reads). The thread must still be filed
  in the Project and mode the request names or the Canvas carries; a Canvas a
  Chat thread owned before it was filed stays the thread's. A refusal reads as
  an empty card list or `unauthorized`, the same for a Canvas that does not
  exist, so a device learns nothing about Canvases it cannot read. A window on
  this host keeps its active-Project rule. A paired device makes every Canvas
  write, share, export, public-link change and Settings change as a local window
  does (maintainer decision, 2026-11-12): each of those routes resolves a
  device the host's own person paired through `resolvePersonCanvasContext` in
  `apps/server/src/canvasRoutes.ts`, and an unproved or restricted device
  is refused. Both plain create and Import HTML from a device the host's own
  person paired resolve the request's named mode and Project and journal the
  device as actor while keeping the person as version author. Not built yet:
  editing a Canvas in the paired browser. On the phone, a session paired
  by the host's own person at Full can view, create/update (when the host's
  self-hosted share service is configured), copy, and revoke public links from
  the Canvas detail view (`apps/mobile/src/canvas/CanvasDetailView.tsx`), while
  restricted, watching, and unproved sessions see only read-only link
  listing/copy and receive `403` on mutations.
  _Rationale:_ a paired device's window has no active Project, and the shell
  route that sets one is local-only, so the window rule would leave every paired
  thread with no Canvas cards.
  Letting a device switch the host's Project was rejected: it is a remote
  workspace mutation that would widen a read into control of the host's
  shell, and the device already holds the narrower grant that matters, the
  threads it can open.
- No agent tool reaches the export flow or the service, and none is added:
  the Canvas agent tools create, revise, and preview, and the host's own
  service port is reached only from the export destination and the revoke
  route.
- The approval card names:
  - the destination (Public link) and the service host it goes to, as the
    card's account line;
  - the audience: anyone with the link (`secret` visibility: unlisted, but
    open to whoever holds the URL);
  - what leaves: the payload itself, shown in full, and, when the Canvas holds
    a design, that its markup leaves as written;
  - that the service stores and can read the Canvas, and shows its title and
    summary in link previews;
  - the expiry, which the person can change, and an optional password;
  - for an update, the link it replaces the content of.
- Approving the card is the acknowledgement that a design's markup is shared
  as written, as for an authenticated snapshot. The payload digest on the card
  is the payload sent; nothing is rendered again after approval.

## What leaves the host

The payload is a `CanvasPublicShareDocument`
(`packages/contracts/src/canvasPublicShare.ts`), built by
`buildCanvasPublicShareDocument` in `packages/domain` from the Canvas's
current version through the same block filter an authenticated snapshot
uses:

- the title, the publish time, the share schema version, a summary of at most
  200 characters taken from the first reading text (used for link previews),
  and the shared blocks;
- no Canvas, version, host, Project, or thread id, no provenance labels, and
  no source manifest; no source ids on any block; no file contents; and an
  action block refuses the whole publish;
- every image the document displays (maintainer decision, 2026-11-22): each
  image block's generated image and each image a design declares (a generated
  image, a Project file, or a Browser capture), resolved under the Canvas
  version's own authority as a reader's draw resolves it, as sniffed PNG,
  JPEG, GIF, or WebP bytes in the document's `images`, named by the share's
  own `image-<n>` references, never by an image id, capture id, or path.
  Which images a design displays is found by the best-effort reading of its
  markup described under the service below, with its known limits; nothing
  that reading finds undrawn leaves, and an image that does not resolve is
  not carried and its frame draws a placeholder. Each image is at
  most 3 MiB and all of them at
  most 4 MiB (`CANVAS_SHARE_IMAGES_MAX_BYTES`), counted apart from the
  document's text budget (the export body limit), so the card still shows the
  text whole. The card lists every image that leaves, as a thumbnail with its
  size, and the approved digest covers each image's SHA-256, so approving the
  card approves exactly those images. There is no separate acknowledgement:
  the person sees what is sent, and the card is the safeguard. _Rationale:_
  peers show a guest the images that appear in shared content, a placeholder
  made a shared document look broken, and limiting the share to generated
  images would have restricted a feature the card already makes visible;
- a design's frames only with the card's acknowledgement;
- the Canvas's look, when its design system's brand names its scheme, as
  `look`: the brand's tokens, never a Project font file, at share version 22.
  A face the look declares, a cached Google face or a Project file, is not
  carried: its family leaves the look's stacks, and a brand design's declared
  families leave its brand, so each stack falls back to the faces after it.
  A design system without a scheme is not carried, as before;
- a deck's slides as the Canvas draws them at share version 23: each slide's
  title, takeaway, and layout and the deck's header and footer, and an
  image's focus and aspect. A slide's builds leave at share version 33,
  except a build on a table row, since a shared table's rows leave without
  their ids. The deck's transition, a video's poster moment, and the
  presenter's notes never leave;
- a running design's brand and the names of the kit libraries it uses, at
  share version 24, `react` among those names at share version 26, and
  `reveal` at share version 35. The libraries themselves never leave; the
  names tell the service which of its own pinned copies to write into the
  page;
- beside a running design's frame written in JSX, the plain script the
  host's pinned transform makes of it, at share version 36, as the frame's
  `runningHtml`. It is read by the design policy again with the design's
  declared assets and never itself reads as JSX; the service admits it
  only beside JSX in a design that runs script. A frame whose JSX does not
  transform, and a share whose body would pass its budget with it, leave
  without it. The approval card shows it with the rest of the body;
- a finished document's header (its subtitle, byline, date, and status),
  whether it begins with contents, each numbered block's label and caption,
  and its notes, at share version 25 ([Finished documents](canvas.md#finished-documents)).
  They leave as plain text, each checked for secret-shaped values as a block's
  text is. A block leaves without its own `figure`, and a prose block's
  references and footnote calls leave written out ("Figure 2", "[1]"), so the
  service draws them without reading either. The page setup stays behind: the
  public link is drawn for the screen;
- a Canvas or a thread the text names inline, as its name alone
  ([The document editor and inline references](canvas.md#the-document-editor-and-inline-references)).
  No `octant:` address or id leaves, so this needs no share version of its
  own;
- a sheet's totals, as a last row of values with the total's word in the
  first column without one ([Working a sheet](canvas.md#working-a-sheet)),
  except on a sheet a running design reads, which leaves without that row so
  the design reads the rows it reads in Octant. A column's validation,
  banding, and data bars are the grid's tools and stay on the host, so a
  sheet's tools need no share version of their own;
- a dashboard without its filters and a chart without its small multiples
  ([Charts and dashboards](canvas.md#charts-and-dashboards)). A share starts
  unfiltered and draws a chart's series together, so these need no share
  version of their own;
- a whiteboard's notes, text, shapes, connectors, and sections at share
  version 27, as typed data the service draws as SVG without script, with the
  board as a list under it;
- the names and block ids of the tables and sheets a running design reads, at
  share version 28. The service writes no values into a page, so it draws such
  a design as its title and a note that the link cannot run it. A design's
  motion never leaves;
- a waterfall, bullet, or slope chart at share version 29, with each step's
  total mark, each row's target and bands, and a slope's two readings
  ([Charts and dashboards](canvas.md#charts-and-dashboards)). The service
  writes each one as its readings table: a waterfall's steps with the change
  and the running total, a bullet's rows with the goal, the share of it,
  and the band, and a slope's series with both readings and the change;
- a chart's data story at share version 30. The service writes the steps in
  order under the chart's readings table, each with its label, its text, and
  a line that says what the step shows (the series it highlights, the range
  it zooms to, and its note), since the link draws the chart as data;
- a sheet's summaries at share version 31, as the tables the host computed
  from the sheet's rows when the share was made: a title, the headings, one
  row a group, and the row over every group, each value a plain scalar
  ([Working a sheet](canvas.md#working-a-sheet)). The service writes each
  table under its sheet and computes nothing. A spreadsheet's named ranges
  stay on the host, because the service evaluates no formula and a formula
  cell leaves as its computed value;
- a picture on a whiteboard at share version 32, as an item that names one
  of the share's image blocks and gives it a box
  ([Whiteboard block](canvas.md#whiteboard-block)). The picture leaves as
  that block's image, as any image block's does, and nothing else: the
  service draws it in the board's SVG from the share's own address for that
  image, fitted whole in its box, and lists it under the board as its alt
  text. A picture the share does not carry draws as its frame with its alt
  text;
- a deck slide that shows a design that runs script at share version 34,
  with its `still`: a picture the host draws of the slide's running page
  when the share is made, in the Canvas's look or in light, from the blocks
  the share carries, so it shows no table, sheet, or slide of a discarded
  direction the share leaves behind, carried as one
  of the share's images and within their budget
  ([Interactive slides](canvas.md#interactive-slides)). A still past the
  budget, or one the host cannot draw, stays behind, and the slide reads as
  its title. The design leaves as any running design does;
- a flow without its edges' transitions ([Flow blocks](canvas.md#flow-blocks)).
  The motion stays behind as a deck's transition does: the host drops it from
  every edge, so a flow leaves without it whatever block version it names, and
  it needs no share version of its own. A design frame's link leaves with its
  `data-octant-transition` attribute, which the service's frame pages ignore,
  so a link there is a cut;
- a sheet's ranges in a format of their own at share version 37, each a
  range of its sheet, a format, and for a currency its code
  ([Working a sheet](canvas.md#working-a-sheet)). The share's viewer in
  Octant reads the sheet's numbers in them; the service writes each cell's
  value as it is, as it does under a column's format, and runs nothing.

Share version 38 lets a shared snapshot carry a dashboard's filters
([Charts and dashboards](canvas.md#charts-and-dashboards)), which only the
share viewer in Octant sets. A public link's payload carries none: nothing on
the link runs to set one, so the decode refuses them and the service draws
the dashboard as its author left it.

Share version 39 lets a shared snapshot carry the rows behind a metric or
table drawn from a sheet ([Charts and dashboards](canvas.md#charts-and-dashboards)),
which only the share viewer in Octant opens. A public link's payload carries
none: the service writes the metric's value and the table's rows as the host
stored them, the sheet address stays on the host, and the decode refuses the
rows behind either.

The document is self-contained: the service draws it from its typed blocks
without calling back to the host. It is a frozen copy. Nothing syncs; a
change to the Canvas reaches the link only when the person approves an
update. The document's text, everything but its images, is bounded at
262,144 bytes of UTF-8, the export body budget, and the service refuses a
larger one; its images are bounded apart, at 3 MiB each and 4 MiB together,
and the service stores them with the share, counting them once toward its
total storage cap. A view counts in a small file beside the share, so a share's
images are never rewritten when it is read, and an image request reads only
that image's bytes ([Stored shares](#stored-shares)). The service serves each carried image once, at its own content-addressed address beside the page that shows it: `/s/<id>/images/<sha256>` for the viewer and `/f/<id>/<block>/images/<sha256>?t=<image token>` for a design's frame. Every reference names that address, so a page that shows one image many times stays small and the browser fetches it once. An image address answers only as its page does: a live link, its password grant when it has a password (the viewer's cookie is scoped to the link's path), or, for a frame, an image token the frame page signs for its link, revision and block, lasting as long as a view grant so a prototype left open past its frame token still draws later screens; and only for an image the document carries by that digest (and, for a frame, one its design names). Image requests count against a per-client image limit. The response is the raster with its sniffed type and `nosniff`, with the digest as its ETag and `Cache-Control: private, no-cache`, so the browser checks again before reusing a copy and a revoked or expired link, a lapsed grant, or an expired token stops serving even a kept one; a page that shows an image many times still loads it once. A frame's image responses allow any origin (`Access-Control-Allow-Origin: *`), since a sandboxed frame's origin is opaque and the token in the address is the authority. _Rationale:_ writing each reference as a `data:` image grows the page with every repeat, and capping the repeats would make a large image shown many times fall back to its description; one address per image is how the web shares a picture across a page. Only a reference a browser would draw counts, both for what a share carries and for what a frame draws: one in a `src`, `srcset`, `poster`, or `background` attribute, in CSS, or in a script or inline event handler, outside comments. A reference in a comment, in text, or in another attribute such as `alt` is left as written: it draws nothing and is not carried. The reading follows the browser's: character references in a handler are decoded first, a line comment ends at any line terminator, and strings and regular expression literals hide no comment. It is a best-effort reading for finding references, not an HTML or JavaScript parser, and its known limits are accepted (maintainer decision, 2026-11-22): a regular expression right after a keyword, a `/*` inside a quoted CSS string, a reference a script builds at run time, and other forms a parser would read differently can be misread. A misreading can leave out an image the design shows, which then draws nothing, or carry an image named only where nothing draws it; the approval card and the share panel list every image before it leaves, so the person sees such an image and can decline. Later narrow cases are recorded as known limits and changed only for an over-share in a common form. _Follow-up:_ an exact answer would come from the browser, by rendering the frame and reading which images it actually loads, not from adding a parser.

## Link terms

- **Ids.** Current hosts derive a 128-bit opaque id from their random owner proof,
  written as 22 characters of URL-safe base64. Legacy clients receive an id minted
  by the service from 16 random bytes. The link is
  `<service>/s/<id>`.
- **Expiry.** The default is 30 days; the person may pick 1 to 365 days, or
  no expiry, which the card offers only as an explicit choice. The service
  refuses an expiry later than 365 days from the request. An expired link
  answers 410. Where the person's account on [Octant Connect](#beside-octant-connect) has a
  limit, the card offers no more days than that and does not offer no expiry.
  The receipt says when the link ends.
- **Password.** Optional, 8 to 256 characters. It travels in the request body
  over TLS, the service stores only its hash (`Bun.password`, argon2id), and
  it never appears in a URL, the journal, or the host's records. A viewer
  enters it in a form; a correct answer sets a view grant cookie (HttpOnly,
  SameSite=Strict, Secure on HTTPS, scoped to that link's path, one hour),
  signed by the service and void once the password or content changes. Update
  keeps the existing password unless the card supplies a new one; removing a
  password is revoke and publish again.
- **Update.** A Canvas has at most one active link. Publishing while one is
  active is an update: the card says which link, the service replaces the
  payload and expiry under the same id, and the URL does not change.
  Approval covers only the reviewed link revision at the configured service.
  A change to the link or the service settings requires a fresh review.
  If the link expires, is being revoked or has been replaced, the host
  refuses the update. It never creates a link from an update approval.
  When the configured service differs from the one that holds the link,
  the panel explains why **Update** is unavailable. The person can still
  copy or revoke the link. Record an update only when the service confirms
  the reviewed link ID and URL.
- **Revoke.** Revoking deletes the payload at the service and leaves a
  content-free tombstone with id, time and, for owned-create, the owner hash, so the viewer answers 410. A tombstone is
  removed after 90 days, after which the link answers 404.

## Owner proof

There are no accounts. Before a first-party create sends any document, the
host generates a 32-byte owner secret with its platform
CSPRNG, stores the secret in the credential broker and commits a non-secret
publication intent naming the exact service, share id and credential reference.
The id is the first 16 bytes of SHA-256 over UTF-8
`octant-canvas-public-share-id-v1` followed by a NUL byte and the 43-character
owner secret, encoded as URL-safe base64 without padding. The service verifies
this binding before accepting owned-create. A missing-id DELETE can therefore
cancel only the future id proven by its bearer secret, never an unrelated id.
A same-owner cancellation writes a durable content-free tombstone holding only
the owner hash before acknowledging success. It fences a delayed owned-create,
which rechecks after password hashing immediately before the synchronous store
write. The fence survives restart, makes DELETE idempotent for that owner and
refuses a wrong proof without mutation. A new cancellation consumes the existing
create-rate bucket as well as the owner-rate bucket. Tombstone retention remains
90 days. A generic unauthorized or not-found response never confirms withdrawal:
the host keeps the intent and owner proof until an acknowledged cancellation or
gone response. A vault or intent failure sends no document. The owned-create request uses the
explicit `canvas-public-share-owned-create` discriminator; a service which does
not implement it refuses before publication. The host never retries using the
legacy create shape. The reference service still accepts the legacy shape for
older hosts, but current hosts require owned-create support.

The service stores only the owner's SHA-256 and an owner-keyed HMAC of the
approved document and link terms. The keyed digest does not provide a cheap
standalone password test. An identical owned-create retry returns the same
original receipt without replacing content, expiry or password; it authenticates
the owner before comparing terms. A different request under that id is refused
with a conflict and changes nothing. An incorrect owner is refused as on the
other owner routes. Concurrent identical requests have the same result.

The host keeps the secret in the credential broker's own namespace for it
(`/v1/canvas-public-share-secrets/*`; a Keychain service and a Secret Service
attribute of its own) under a random credential reference, never in the
journal, a projection, a response to a window, or a log. Keeping it apart from
provider credentials means a provider purge never strands a link its owner
can no longer revoke. Update, revoke,
and status present it as `Authorization: Bearer`; the service compares hashes
in constant time and answers a wrong or missing secret with 403, the same
answer for an id that does not exist, except a DELETE whose proof derives that
exact missing id may create its cancellation fence. This grants no authority over
another id. The host deletes the secret once the service confirms revocation or the
link has expired. Expiry is settled by a host sweep that runs once the host is
serving and hourly after that: it deletes the secret first, then journals
`canvas.public-share-expired@1`, so a failed delete is retried on the next pass
and a settled link is not visited again.

The publication intent is `canvas.public-share-publication-pending@1` in the
same link-owned aggregate as pending revocations. It contains no document,
password, owner secret or Canvas identity. While its create is in flight,
listing retries cannot withdraw it. A durable published record resolves that
publication intent only; it never resolves a later real revocation. The
aggregate's version remains the fence for that later revocation.

If a create's answer is uncertain, or the published record cannot be committed,
the host retains the already-stored secret and durable intent and withdraws the
known id. Restart and listing retries recover it even if no published record
exists. Withdrawal is reported as complete only for a matching confirmed
receipt or a response establishing that the intended link is gone. Until then
the host reports that it keeps trying. Publishes, updates, revokes and expiry
for one Canvas run one at a time. The host holds the settings version and the
reviewed link's id, URL and journal version in memory with the approval. It
checks the destination when the operation reaches the front of the queue and
again after storing or reading the owner secret, before sending the document.
First publications approved concurrently still share one link. If a link is
already active by the time the person approves a first publication, they must
review the update. A settings change during a create triggers withdrawal.

## The host's record

Each link is journaled (`canvas.public-share-published@1`, `-updated@1`,
`-revoked@1`, `-expired@1`, in the `canvas-public-share` aggregate) and projected per Canvas as its id, URL, service origin, the
Canvas version it carries, publish and update times, expiry, whether it has a
password, and status (`active`, `expired`, `revoking`, `revoked`).

In the desktop and paired browser **Share** panel, each address shows the
Canvas version number last published there. When a newer version exists,
show its number beside the published version, even while the person reads
an older version in history. Opening **Share** reads the links again.
Only the latest read for this Canvas can supply the rows and their actions.
While public links are on, **Make a public link…** opens Export with that
destination chosen. While they are off, Share and Export both say so and name
where they are turned on, as the destination is then missing from the list.

**Copy link** stays available until revocation completes. Owners can
**Revoke** an active or expired link from any version. Creating a snapshot
and **Update** require the current Canvas version. **Update** opens the
export review for the selected active link. Pause approval while the window
checks for a newer version. If the approval card omits that
address or names a different one, withhold approval and direct the person
back to **Share**.

Purging a Canvas, or a thread with the Canvases it owns, revokes each of their
active links. A revoke the service cannot answer is kept as `revoking`, with
its owner secret, after the Canvas is gone, and retried when the host starts
and on each later purge or listing until the service answers that the link is
gone. Only that pending revocation outlives the purge: it is a
`canvas-public-share-revocation` aggregate naming the link, its service, and
the secret's reference, and no Canvas, so the purge's ownership walk leaves it.
The Settings switch is the `canvas-public-link-settings` aggregate, changed
from a local window or a device the host's own person paired, against the version it read.

## The service

The reference service is a Bun app at `apps/share` in this repository,
deployable by anyone with `bun apps/share/src/main.ts` or Docker (see its README).
CI builds the image on relevant pull requests and in the merge queue. Only
a push to `main` can publish `ghcr.io/ogard-labs/octant-share` with the
commit SHA and `latest` tags. A rerun for an older head skips publication.
The [CI build context](../../scripts/share-image-context.sh) contains the
service, contracts, domain, theme, dependency manifests and build inputs.
Each current main push compares those inputs and the publication rules with
the fingerprint on the published `latest` index. A match skips building and
publishing. Missing evidence triggers a build. This catches a missed release
even if the next push changes only documentation.

Settings › Computers & devices › Public links includes a
Compose setup guide for the two HTTPS origins, the operator token and abuse
contact, the viewer health check, and a test publish with embedded content. It reads the share document from this repository's
`@octant/contracts` and draws blocks with the `@octant/domain` layout code
through `apps/share/src/shareKit.ts`, which names exactly the modules the
service uses — in-repo, so there is no pinned-bundle sync to redo. A host that
publishes a share format or wire version the running service does not know is
refused, and nothing is stored. A link published under an earlier share
version keeps opening, and its owner keeps managing it, after the service is
redeployed with a newer one. The operator serves two origins from two
listeners — a public origin for the API and viewer pages, and a separate
user-content origin for design frames — configured with
`OCTANT_SHARE_PUBLIC_ORIGIN` and `OCTANT_SHARE_USERCONTENT_ORIGIN`; the service
refuses to start when the two are the same. TLS is terminated in front of it by
the operator's reverse proxy.

### API (version 1)

| Route                              | Body or proof                              | Answer                                    |
| ---------------------------------- | ------------------------------------------ | ----------------------------------------- |
| `POST /api/v1/shares`              | `canvas-public-share-create`               | 201 `canvas-public-share-created`         |
| `PUT /api/v1/shares/<id>`          | owner secret, `canvas-public-share-update` | 200 `canvas-public-share-updated`         |
| `DELETE /api/v1/shares/<id>`       | owner secret                               | 200 `canvas-public-share-revoked`         |
| `GET /api/v1/shares/<id>`          | owner secret                               | 200 `canvas-public-share-status`          |
| `POST /api/v1/shares/<id>/reports` | `canvas-public-share-report`               | 202                                       |
| `GET /s/<id>`, `POST /s/<id>`      | password form for a protected link         | the viewer page, or 404 / 410 / 401 / 429 |
| `POST /s/<id>/report`              | the viewer's report form (no script)       | a thank-you page                          |
| `GET /s/<id>/look.css`             | the link's password grant when it has one  | the share's look as a stylesheet, or 404  |
| `GET /s/<id>/slides.css`           | the link's password grant when it has one  | its design slides' own sizes, or 404      |
| `GET /static/fonts/<file>`         | none                                       | one bundled face a look may name, or 404  |
| `GET /f/<id>/<blockId>?t=<token>`  | user-content origin only                   | one design's frames                       |
| `GET /f/fonts/<file>`              | user-content origin only                   | one bundled face, for a frame, or 404     |
| `GET /healthz`                     | none                                       | 200 `ok`, nothing about any share         |

Every body is decoded strictly against the contract, an unknown field or
future version is refused, and a refusal is `canvas-public-share-refused`
with a code (`malformed`, `conflict`, `too-large`, `unauthorized`, `not-found`, `gone`,
`rate-limited`, `unavailable`). Revoked or expired viewers answer 410. Owned
DELETE repeats acknowledge cancellation with 200 only for that owner; wrong
proofs answer 403. Other authenticated owner routes answer 410 for gone links.

### Viewer safety

- Every viewer response carries `X-Robots-Tag: noindex, nofollow, noarchive`
  and a `robots` meta tag, `Referrer-Policy: no-referrer`,
  `X-Content-Type-Options: nosniff`, and a policy of `default-src 'none';
  script-src 'none'; style-src 'self'; font-src 'self'; img-src 'self' data:;
  frame-src <user-content origin>; form-action 'self'; base-uri 'none';
  frame-ancestors 'none'`. The page loads its first-party stylesheets and
  nothing from any third party: no script, font service, analytics, or
  tracker.
- **Default theme.** Without a look, the page and every design that follows
  the workspace theme are drawn in the app's default theme, light or dark as
  the reader's system is set. The colours are read from the app's own table.
- **Looks.** A share that carries a look links a second stylesheet,
  `/s/<id>/look.css`, which the service writes from the look's tokens with
  the brand rule designs are drawn with, leaving out any token it refuses. It
  sets the page's colours, scheme, and faces, whatever the reader's light or
  dark setting, and answers only as the page does (a live link, its password
  grant). The faces a look names are among Octant's bundled faces, which the
  service serves itself from the packages the app bundles them from, at
  `/static/fonts/<file>` for the page and `/f/fonts/<file>` for a frame, and
  nothing else at either path. A frame's faces allow any origin, as its images
  do, and a static frame that draws a brand adds only that path to `font-src`.
- Typed blocks are drawn by the service as escaped HTML, using the domain's
  number format and reading order. Text is never interpreted as markup.
- **Decks** are drawn without script. A deck lists its slides as links and
  draws them in order on a stage, each slide a fragment (`#<deck>--<slide>`)
  with Previous, All slides, and Next links; **Present** links to the first
  slide, and the stylesheet shows only the slide the address names
  (`:target`), scaled from 1920 by 1080 to the page's width. A design slide is
  its frame in a static `sandbox=""` frame, laid out at the frame's own size
  and fitted whole and centred on the slide, as Present draws it; the sizes
  come from a stylesheet the share serves at `/s/<id>/slides.css` under the
  page's own rules, since the viewer admits no style attribute. A running
  design slide (share version 34) is its still, fitted whole into the
  slide, or its title where the share carries none, with **Run slide**
  under it and a line that says it runs script and to run it only if the
  reader trusts whoever shared the link. Run slide is a plain link that
  draws the page again with that slide named (`?run=<design>&slide=<slide>`),
  and the service then draws that one slide as its design's running frame,
  under the same rules as a design's **Run** below, fitted as a static
  slide is, with **Running** and **Stop** under it; Stop draws the page
  again without it. While a slide runs, every other link within the page
  draws the page again without the run too: in its deck Previous, Next, All
  slides, the slide list, and **Present**, and around it the contents list
  and every link of another deck. So leaving the slide stops its frame
  rather than hiding it while it runs on; a link to the running slide itself
  stays on the page. The page runs no script of its own, so it cannot see a
  fragment typed into the address bar, which keeps the run and only hides
  the slide: that is the one way left to leave a slide running. Back leaves
  the running page for the one before it, which runs nothing (after first
  stepping back through any page the slide's own frame opened, on the
  slide). Nothing else on the page runs: the design's own block
  keeps its Run link, and an address whose slide does not show that design
  runs nothing at all. A slide whose design names kit libraries runs with
  them, written in as a design's below are. A slide whose design reads the
  Canvas's tables and sheets, names a library this service cannot write as
  pinned, or is written in JSX that came without the plain script the host
  made of it says why it cannot run here instead, as its design's block
  does. A typed slide is its
  block in its layout with the deck's header and footer and its position.
  A slide with builds steps through them by links as well. Each build is a
  mark of its own ahead of the slide (`#<deck>--<slide>~<n>`), and the
  slide's own address is its start, with nothing built. The stylesheet hides
  what is still to come and shows that step's Previous and Next, which read
  "Build 2 of 3"; Next takes the next build, then the next slide at its
  start, and Previous takes a build back, then shows the slide before
  finished, as Present does. On a typed slide each element a build shows
  carries its build (`data-build`) and entrance, read from the slide's block
  by the same rule Present reveals it with; it enters with its step over
  300 ms, and at once for a reader who reduces motion. A design slide with
  builds is one static frame for each step, which the service draws with the
  build rules after the author's stylesheet and the step on the page's root,
  as the app draws a slide, so the frame still runs nothing. Every step's
  frame loads with the page, as every frame of a public link does, at most
  one for each of a slide's builds, which are 12 at most: a frame's address
  carries a token that lasts ten minutes (`FRAME_TOKEN_TTL_MS`), and stepping
  changes only the page's fragment, so a frame left to load when the reader
  stepped to it could meet an expired token and draw a refusal in the slide.
  The slide and
  step in such a frame's address are not signed and need not be: they only
  choose among the builds the share carries for a frame its token already
  opens, and any other value draws the frame finished. A running design
  slide's builds are not drawn. Wherever no step is named every slide is
  drawn finished, and there is no motion between slides. An
  image crops about its focus at its aspect, written as the viewer's own
  classes rather than a style attribute, so `style-src 'self'` holds. When
  printed, every slide prints on its own page.
- A design's frames are drawn only from the user-content origin, in an
  `iframe` whose `sandbox` never holds both `allow-same-origin` and
  `allow-scripts`. A static design is `sandbox=""` under the static frame
  policy. A design that runs script is not loaded until the viewer clicks
  **Run**, a plain link that draws the page again with that one frame as
  `sandbox="allow-scripts"`, served under the running frame policy with its
  own `sandbox` directive. A frame that shows carried images adds its own
  image route's path (`<user-content origin>/f/<id>/<block>/images/`) to
  `img-src`, and nothing wider, so even a running frame reaches only those
  images. Frame responses carry `frame-ancestors` naming the
  public origin only, and a frame address carries a short-lived token the
  service signs for one link and revision, so a protected link's frames are
  not open without its password. The token also names whether it opens the
  static or the running policy. A brand design is drawn in its brand, on
  its scheme's base, with the frame kit, as the app draws it; from share
  version 24 a running design carries its brand too, and its running frame
  writes the same tokens under the running policy, which loads no font, so
  its faces fall back to their generic families. A design that names
  [kit libraries](canvas.md#the-library-kit) runs here too: the service
  installs the kit's pinned packages, reads each library from its own
  install, matches its files and licence notices to the same pins the app
  does, and writes each into the running frame's page as one inline classic
  script ahead of the author's markup, and reveal.js's pinned stylesheet as
  one inline style ahead of the page's own, under the running frame policy
  unchanged, so a library reaches nothing. A library the service lacks, or
  whose bytes differ, is never written: the viewer shows the design's title
  and a note that says why, offers no **Run**, and serves no running frame
  for it. A script written as JSX runs from the plain script the host sent
  beside it (share version 36); the service transforms nothing. A frame
  that came without one, as in an earlier share, is not run, and the
  viewer says only Octant turns JSX into script. A
  design drawn in the workspace theme is drawn in the share's look when it
  carries one, as it is in the app; a running one keeps its policy, which
  loads no font, so its text falls back to the look's generic families.
  Without a look it is drawn with the frame kit and the default theme's token
  values, light or dark as the viewer's system prefers, since no window hands
  its tokens over.

### Beside Octant Connect

Given a key it shares with [Octant Connect](octant-connect.md#share-links)
(`OCTANT_SHARE_CONNECT_PASS_KEY`, or `_FILE` for a file that holds it), the
service accepts a new link only with a pass in the `octant-connect-pass` header:
the link id, an end time at most five minutes ahead, what the account's links [may
be](connect-allowances.md#what-counts) and an HMAC-SHA-256 over all of it, a version tag and
the service's origin. It is checked before the page is read in. A create without one, with one for another link or
service, or in the older form without an owner proof is refused
`unauthorized` and stores nothing. The host asks Connect for the pass as it
publishes, so only a computer signed in and accepted there can add a link.
Updating, revoking and viewing need no pass, so a link can be withdrawn after
signing out. Without the key the service works as described above.

- **What the pass says of the account** is how many links it may have at once, how many days
  one may last, `none` for either where there is no limit, and a mark: an HMAC with the same
  key over the account's id. The mark is the same for each link of the account and says
  nothing else to whoever sees a share. Someone who runs both services can work out from it
  whose link one is.
- **One more than the account may have** is refused `unauthorized`, with the number in the
  `octant-share-most-links` header. Octant then says how many that is, and to revoke one first.
  Links that are live count, and the service counts them by the mark. Two that ask for the last
  place at once get it once.
- **A link that would last longer than it may** is not refused. It ends when the account's most
  days are over, and the answer says when.
- **An update** keeps the last day the link may get, whatever it asks for. With a pass for this
  link and the same account that day is counted anew from now, by what the account may have now.
  So a link that was published for a short time cannot be made to last without the account.
- **A pass without these**, from an older Connect, makes a link with no mark and no last day. So
  do links from before, which count for nobody and go on as they were.
- **With another key** every mark is another one too. Links from before the change go on, end on
  the day they had and count for nobody, and an update gives them no new day.
- **A link that ended** cannot be updated back to life, also when the update was on its way as
  it ended. Its place may be taken by then.
- **When an account goes,** Connect asks for the end of every link with its mark:
  `POST /api/v1/accounts/end` with the mark, a time at most five minutes ahead, and an
  HMAC-SHA-256 with the same key over both, a version tag of its own and the service's origin.
  Each link ends as if it had been revoked, and the answer says how many did. A pass opens
  nothing here, and a wrong signature counts as a wrong owner proof does. Without the key there
  is no such address.

_Rationale, a header and not a new code:_ an answer is decoded strictly, so an older Octant
would not understand a refusal with a field that it does not know. It passes over a header, and
says that the service refused the link.

### Privacy and limits

- The service stores the payload and its metadata: created, updated, and
  expiry times, byte length, the password hash, the owner secret hash, an
  aggregate view count and, beside Octant Connect, the mark of the account and the last day the
  link may get. It writes no IP address, user agent, referrer, or
  access log. Rate limits count per IP in memory for the current window only.
- Limits (configurable): a document text of 262,144 bytes, with images of
  at most 4 MiB beside it; 10 creates, 60 owner
  calls, 120 views, 5 password attempts per link, and 5 reports per IP per
  minute; and a total storage cap past which create answers `unavailable`.
- **Abuse.** Every page links to a report form (`POST /api/v1/shares/<id>/reports`,
  a reason from a closed list and an optional note of at most 1,000
  characters), stored without the reporter's address. The operator takes a
  link down with `bun run takedown <id>` in the service's folder, which asks the
  running service to delete the payload and leave a tombstone that answers 410
  "removed". The request goes to an operator listener bound to 127.0.0.1 and
  started only when `OCTANT_SHARE_OPERATOR_TOKEN` (at least 32 characters) is
  set, with that token as `Authorization: Bearer`. Takedown runs in the serving
  process because the store relies on being the only writer: a second process
  would race a view's write and leave the storage total uncounted. No view or
  update writes a payload that has a tombstone. The viewer names
  the operator's abuse contact when `OCTANT_SHARE_ABUSE_CONTACT` is set.
- **Link previews.** Open Graph and card tags carry the title and summary. A
  password-protected link previews as "Password-protected artifact" and shows
  neither. A preview image is allowed by this rule but not produced yet.
- Expired payloads are deleted by a sweep that runs at start and hourly.

### Stored shares

A share is one JSON file, `shares/<id>.json` in the data directory. Its terms
(times, byte length, password hash, owner secret hash, revision, and the account's mark with the
last day the link may get) come first,
with an image index: each carried image's SHA-256, type, and byte range counted
from the end of the head, and which images each design names. The document comes
last, with the images' base64 text at its end. The file opens with its head's length as a
fixed eight-digit `headBytes`, so an image request, on the page or in a frame,
reads the head, runs the link's checks on it, and reads that one image's range.
It neither reads nor decodes the document's text or its other images. Both
reads use one open file, so an update landing between them never mixes two
revisions. The page and the frame page still read the whole share.

- A file with no such head, or whose index does not fit the file, is read
  whole. That covers every share an earlier version stored. Reading never
  rewrites one; its owner's next update does. A share whose document the
  service could not read when it last read the file whole (at start, at a page
  view, and at each owner call) serves no image, as it serves no page.
- An earlier version of the service reads the same file whole and ignores the
  head, so an operator can go back to it and keep every link, including links
  published or updated since. A share it updates there is read whole again
  after the next upgrade.
- A publish or update is one atomic rename. A revoke, expiry, takedown, or
  owner delete writes the tombstone, which stops the images with the page, then
  unlinks the one file that holds the document and its images; a stop between
  the two is finished at the next start or request. A write that fails
  removes its temporary file, and one left by a stop before its rename is
  removed at the next start.
- The index is metadata and is not counted toward the storage cap. Each image
  counts once, as its base64 text in the document.

_Rationale:_ a file per image was rejected. An earlier version cannot read a
share whose images are in other files, so going back would close every link
published since; keeping the images in both places would store and write them
twice; and either way, publish, update, and delete would span several files, with
cleanup owed after a stop between them.

### Configuration

`OCTANT_SHARE_HOST` (default `127.0.0.1`), `OCTANT_SHARE_PORT`,
`OCTANT_SHARE_USERCONTENT_PORT`, `OCTANT_SHARE_PUBLIC_ORIGIN`,
`OCTANT_SHARE_USERCONTENT_ORIGIN`, `OCTANT_SHARE_DATA_DIR`,
`OCTANT_SHARE_MAX_DOCUMENT_BYTES`, `OCTANT_SHARE_MAX_TOTAL_BYTES`,
`OCTANT_SHARE_ABUSE_CONTACT`, `OCTANT_SHARE_CONNECT_PASS_KEY` (or `_FILE`),
`OCTANT_SHARE_TRUST_PROXY`, `OCTANT_SHARE_OPERATOR_TOKEN`, and
`OCTANT_SHARE_OPERATOR_PORT` (default `4102`, always on 127.0.0.1). The
frame-token key is generated into the data
directory (mode 0600) when it is first needed.

## Rationale

The service reading content is the maintainer's choice: it lets a link draw
as a page and preview in a chat, at the cost that the operator can read what
is published. End-to-end encryption with the key in the URL fragment was
rejected for v1 because the service could then draw neither the page nor a
preview, and every view would need script. Drawing typed blocks on the
service, rather than storing the host's rendered HTML, keeps markup the
service did not write off its origin: only design frames carry author markup,
and they live on the separate user-content origin. One active link per Canvas
keeps Update unambiguous; a second link for the same Canvas is a revoke away.

## Verification

- `packages/domain` `canvasSharePolicy.test.ts`: the payload is the filtered
  share document without ids, sources, images, or action blocks, and frames
  leave only with the acknowledgement.
- `apps/server` `canvasPublicShareService.test.ts`: nothing is offered or sent
  while off, publication needs the person's approval, and an update reuses
  only the reviewed link. Tests change the link or service during review,
  in the queue and during secret lookup. Revoke and purge revoke at the
  service, and the owner secret stays out of the journal.
  `canvasAgentTools.test.ts`: no agent operation shares,
  exports, or publishes.
- `packages/host-runtime` `credentialBroker.test.ts`: the owner secrets'
  namespace is out of reach of the provider and sync key routes.
- The service's tests (in `apps/share`): ids are 128-bit, owner secret, expiry, revocation (410),
  and password are enforced, viewer headers carry `noindex` and the policy,
  and frames are drawn from the user-content origin. A look is drawn from the
  share's own stylesheet and its faces from the service, a protected link's
  look answers only with its grant, and themed and brand frames draw in their
  look or brand. A running slide is its still until Run slide, and then only
  that slide runs, in a frame sandboxed to scripts; an address naming another
  slide runs nothing. A running page that names kit libraries carries the
  service's pinned copies ahead of its markup, reveal.js with its
  stylesheet, and a library the service
  lacks or that differs, or a script written as JSX that came without the
  host's plain script, keeps it from running; one that came with it runs
  that. An image request reads
  only its image and the share's head, measured in bytes, and shares the
  earlier version stored keep opening.
- The service's local end-to-end smoke (`bun apps/share/src/shareService.smoke.ts`)
  starts it on `127.0.0.1`, publishes, views, revokes, and reads 410.
