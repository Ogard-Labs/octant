# Browser for agents

This topic specification owns what the agent's Browser tool, `octant_browser`,
does on a page: its operations, what each one returns, the page snapshot and
its element refs, and the limits on waiting, batching, and reading what a page
reported. Architecture owns who may open, read, and drive a Browser and what an
approval covers
([Architecture: security and authority](../architecture.md#security-and-authority)).
[Browser profiles and extensions](browser-profiles.md) owns signed-in pages,
and [Browser captures](browser-captures.md) owns which screenshots a thread
keeps.

Status: built. The page snapshot and element refs (frames and open shadow
roots included), short results, hover, select, drag, key chords, upload,
download (behind a person-only switch and an answer for every file), tabs,
batched steps, waits, settling, dialogs, viewport size and device emulation
(presets, touch, color scheme), the sign-in handoff, person and agent together
(the person's input kept, Take over and Hand back), diagnostics with a
cursor, and accessibility and performance audits are built on the headless
and desktop Browsers, and so is recording a call as a WebM video. Flows
(recording a run,
saving it in the Project, and replaying it by name) are built in Work and Code;
the person can list and delete a Project's flows in Settings, and runs one by
asking the agent. [Page-declared tools](#page-declared-tools) are experimental
and off by default.

## Headless Chromium setup

The computer running the thread resolves Chromium when a headless tab,
[Canvas preview or picture export](canvas.md), or visual reply needs to run
a page. Startup, capability checks, opening the export menu and reading
an existing reply never install a browser. Native desktop tabs use their
own runtime.

The host tries the absolute path in `OCTANT_BROWSER_EXECUTABLE`, known local
browsers and a complete, matching Playwright cache entry. If none is available,
the host runs the bundled Playwright installer for its pinned Chromium headless
shell and required helpers. It requests the platform archives from Playwright's
HTTPS distribution servers. The installer receives no thread content, page
URLs or provider credentials. A page cannot choose the installer, revision,
download host or destination. This download grants no network access to a
rendered page and does not change Browser approval or origin rules.

Concurrent callers share installation, which can take up to five minutes.
Cancelling a caller stops its wait. Completed installations are reused across
host restarts in the account's Playwright cache. A failed setup leaves the
browser unavailable for this request and delays another attempt by a minute.
Setting `OCTANT_BROWSER_DOWNLOAD=0` or `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`
on the host disables downloads while keeping local and cached browsers usable.

## One tool for every provider

- Every provider that carries Octant's tools gets the same `octant_browser`
  definition in Work, Code, and (Private pages only) Chat, through the transport
  its adapter verified. Work, Code, and Chat threads read an operation's
  arguments and shape its answer the same way; Chat admits only Private pages
  and never stored profiles.
- Local dev-server navigation accepts `port` (with optional `path` and
  `protocol`) as shorthand for loopback URLs (`http://127.0.0.1:<port><path>`).
- `status` reports current page state, open tabs, active viewport, pending
  dialog/file-picker state, and ownership without mutating the page. `dialog`
  pre-arms acceptance or dismissal (with optional prompt text) for native JS
  dialogs. `click` accepts `button` (`left`/`right`/`middle`), `clickCount`
  (1–3), or explicit `x`/`y` coordinates; `type` accepts `clear: true`; `select`
  accepts single `value` or multi-select `values`; `scroll` targets the page or
  a specific container element; `record-start` and `record-stop` record
  arbitrary multi-turn flows (a WebM video at the page's own size, up to the
  person's recording size limit of 50, 100 or 200 MiB, no time limit, ending
  when the page is handed to the person or the turn ends) alongside `record: true`
  on `steps` and `flow-run`. Invalid inputs return an actionable `message`
  alongside `error: "invalid-browser-input"`.
- The always-visible description tells the model to take a snapshot after it
  navigates and to act by ref, and, to show a reviewer a UI change, to run the
  short flow as `steps` with `record: true`. The full usage stays behind `help`.
- Stored-profile selection through `navigate`, and a task's default Browser
  profile, are wired in both Work's and Code's adapters, each through the
  stored-profile site approval. See
  [Browser profiles](browser-profiles.md#choosing-a-profile).
- Every operation runs on the server's admission path: the thread's authority,
  the model binding, the origin approval, Plan access, the stale check, and the
  credential check. No operation adds authority a page did not already have.

## Plan access

Plan may look and propose but changes nothing
([Architecture: principles](../architecture.md#overview-and-principles)). In
both adapters (Code's, and Work's, which a terminal grant also uses), Plan
admits a Browser operation that only reads the page
already open in the thread's own Browser, or the Project's saved flows, and
sends no request; it refuses every other one as `plan-mode-read-only` before
the page, the workspace, or the person is reached.

| Verdict in Plan | Operations                                                                                                                     | Why                                                                                                                                                                                                                                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Admitted: reads | `status`, `snapshot`, `read-page`, `screenshot`, `diagnostics`, `audit`, `page-tools`, `tab-list`, `wait`, `flow-list`, `help` | Each reads what the open page or the Project already holds: tab/dialog status, the outline, text, pixels (kept as this thread's own capture), what the page already logged, accessibility findings or the browser's own record of the load, the tab list, a state the page reaches by itself, the saved flows, or static usage. |
| Admitted        | `stop`                                                                                                                         | It closes only this thread's own Browser.                                                                                                                                                                                                                                                                                       |
| Each step       | `steps`                                                                                                                        | Each step is admitted as a call of its own, so a batch of reads runs and the first step that would change something ends it.                                                                                                                                                                                                    |
| Refused         | `navigate`, `tab-open`                                                                                                         | A request, a new page.                                                                                                                                                                                                                                                                                                          |
| Refused         | `click`, `type`, `press`, `select`, `drag`, `hover`                                                                            | Input reaches the page; hover runs its handlers and opens menus.                                                                                                                                                                                                                                                                |
| Refused         | `scroll`, `resize`                                                                                                             | The page moves or changes size and emulation, which it may answer with requests (more of the page, other images).                                                                                                                                                                                                               |
| Refused         | `tab-switch`, `tab-close`                                                                                                      | Which page is shown changes, or a page closes.                                                                                                                                                                                                                                                                                  |
| Refused         | `upload`, `download-save`, `sign-in`, `type-secret`, `run-script`, `page-tool-call`                                            | Files leave the workspace or enter it, the person acts on the page, a thread secret is filled into a field, arbitrary JavaScript runs, or a declared form is filled and submitted.                                                                                                                                              |
| Refused         | `flow-save`, `flow-run`                                                                                                        | A save writes the Project's flows; a replay acts.                                                                                                                                                                                                                                                                               |
| Admitted: reads | `record-start`, `record-stop` (host-issued around `record: true`, or asked directly)                                           | A recording is a read of the page, as a screenshot is, kept as this thread's own capture, so `record: true` on a `steps` batch of reads runs and keeps it. A recorded `flow-run` is refused before its recording starts, because the replay acts.                                                                               |

- Every other gate applies to an admitted read unchanged: the thread's
  authority and model binding, the origin approval (a page this model or
  thread was not approved for still asks, and a declined answer reads
  nothing), the person's hold, the stale check, and outside-content taint. A
  read never opens a page: with none open it answers `browser-navigation-required`.
- Code re-asks after every wait (an approval, the action itself), so a thread
  that moves into Plan while a click is in flight is still refused it and the
  page released, while a read in flight finishes. A terminal grant decides Plan
  once per call; an approval answered for an effect after its thread moved into
  Plan is still cancelled.
- The rule is one table, `BROWSER_OPERATION_EFFECT` in
  `apps/server/src/browser/browserToolOperations.ts`, keyed by the operations
  the definition advertises and the two the host issues around a recorded
  call, so a new operation does not compile until it takes a row. `audit`,
  admitted exactly where `diagnostics` is, takes the `reads` row, and so do
  `record-start` and `record-stop`, which follow `screenshot`: a recording
  running when Plan begins goes on, and its stop keeps it (maintainer
  decision, 2026-12-07).

## Page snapshot

- `snapshot` returns a compact outline of the page: one line per heading, short
  text block (the first 80 characters of a paragraph or list item), and control, indented by nesting. Each
  element an agent can act on carries a ref (`[ref=e4]`), its role, its
  accessible name, its state (checked, disabled, expanded, selected, required),
  and its value.
- A credential field (a password, one-time code, card number, or anything the
  host's credential test matches) reads `protected` and never carries a value.
  On a page that holds a credential field anywhere (a frame and a shadow root
  included), no field shows a value at all. An editable element is never named
  by its own text, which is what was typed into it, and a label's text leaves
  out the fields inside it.
- A snapshot carries no picture and no page text beyond the outline.
- **Frames and shadow roots.** The outline reads the page as a person sees it:
  an open shadow root's content in place of its host's, a slot's assigned
  content in place of its fallback, and each frame's content indented under
  its `iframe "title"` line. A closed shadow root stays unread, because the
  page closed it to its own scripts too. Frames nest at most 4 deep and one
  snapshot reads at most 16; one budget of refs, lines, and text covers the
  whole page, frames included.
- A ref inside a frame or a shadow root acts like any other: `click`, `type`,
  `hover`, `select`, `drag` (both ends in one frame), `upload`, `wait`, and
  `read-page` reach it, and the stale check runs in its own frame. Its stored
  selector steps into the frame or the shadow root; a model cannot write one
  that reaches further than a ref could.
- **Which frames are read.** On a Private page every frame is part of the page
  the approval covered, whatever its origin. On a Project or Personal page a
  frame on another origin is read only when the context's approved origins
  include it, as a page there would need its own site approval; otherwise it
  is listed as `iframe "https://other.example" not included`. A frame the
  Browser cannot load or reach, and one that is not http or https, is listed
  the same way. The headless Browser loads nothing outside the page's approved
  origins, so there a frame on another origin is always listed as not included.
- **Credential checks run in every frame.** A credential field in any frame or
  shadow root reads `protected`, withholds every value on the page, and
  refuses typing and focused key presses, in that frame as in the top page.
- The desktop Browser reaches a frame through the debugger protocol: each
  frame gets an isolated world of its own, so the page's scripts never see the
  reader, and a frame on another site is reached through its own session.
  Input still goes to the page at page coordinates. While someone else holds
  the page's developer tools the desktop Browser reads no frame and lists each
  as not included.
- Rationale: a screenshot already shows every frame, and on a Private page a
  frame's site holds no sign-in older than the page, so reading it adds
  nothing the approval did not cover. On a signed-in page a frame on another
  site may be signed in to that site's account, which is exactly what a site
  approval per origin and profile exists for, so the narrower rule keeps it.
- An outline is bounded: at most 400 refs, 800 lines, and 24 KiB of text. A
  longer page ends with `(outline truncated)`.
- `click`, `type`, `wait`, and `read-page` accept `ref` in place of a CSS
  `selector`; passing both is refused as invalid.
- **Refs are kept and resolved on the server.** The server keeps what each ref of
  the latest snapshot names (a selector path, the role, and the name) and turns
  a ref into that selector before the runtime is asked. A model cannot point a
  ref at an element the snapshot did not list.
- **A stale ref is refused.** A ref the latest snapshot did not list is refused as
  `stale` before any runtime is called. A new snapshot replaces every earlier
  ref, and a navigation, or any action that leaves the page the snapshot read,
  drops them. Before acting, the runtime checks that the page is still at the
  address the snapshot read and that the element behind the ref still has the
  role and name the snapshot recorded; a page that moved on by itself, or an
  element that changed, is refused as `stale` and the action does not run.
- The same snapshot is built on the desktop Browser and the headless Browser:
  one page reader runs inside the page in both, so a ref means the same thing
  on either.
- Rationale: refs are checked by role and name, not by a page revision, so a
  ref survives an action that leaves its element as it was (typing into one
  field, then clicking the button beside it) and is refused only when the
  element it named changed. Detected credential fields never expose field
  values in the outline. This does not prove that the site's own text or
  callbacks cannot reflect input; brokered use therefore holds observations
  during the effect and requires a person to check the page before resuming.

## Results

- An action (`navigate`, `click`, `type`, `press`, `scroll`, `wait`) answers with
  the page's address, title, observation revision, and `changed`: one line on
  what the action did, from the page before and after it: a new address, a new
  title, changed page text, or "Nothing visible on the page changed." A page
  that holds a credential field is not compared, and the line says so.
- An action returns no page text, picture, or outline unless the call asks with
  `include` (any of `snapshot`, `text`, `screenshot`). Asking costs what the
  matching reading operation costs, in the same answer. An included snapshot
  replaces the refs exactly as a `snapshot` operation does.
- `read-page`, `snapshot`, and `screenshot` return what they read and carry no
  `changed` line. The page's text hash stays on the server, which compares it;
  the model no longer receives it.
- **The runtime takes no picture an agent did not ask for.** Neither the headless
  nor the desktop Browser captures the page after an agent's action unless the
  call is a `screenshot` or includes one, and neither returns the page's text
  unless it is a `read-page` or includes it. Each still reads the page's text
  for the hash. Neither records the page unless the call is a `steps` or
  `flow-run` that asks with `record: true`, and then only while that call runs.
- **Recording a call.** `record: true` on `steps` or `flow-run` keeps a WebM
  video of the page while the call runs, as a thread capture the person
  can attach to a pull request; the model never receives the video. It
  needs a page already open and is admitted like a `screenshot`, in Plan
  too, where only a recorded `flow-run` is refused ([Plan access](#plan-access));
  a start that is refused answers `recording-refused` with the refusal, and the call does
  not run. The call's answer carries `recording` (`captureId`, `frames`,
  `durationMs`, and `truncated` when a bound cut it short) or
  `recordingNotKept` with the reason; while the person records the page, or
  once they start recording it, the reason says so in words and nothing of the
  agent's is kept ([Browser captures: Recordings](browser-captures.md#recordings)). Starting and ending a recording leave
  the observation revision where it was, so a batch's first step may name the
  revision the call before it returned, and the next call may name the one the
  batch returned. The bounds, the frames, the credential rule, and the
  rationale for one recording per call are in
  [Browser captures: Recordings](browser-captures.md#recordings).
- **The person keeps their picture.** While a thread has a live Browser session
  and its side panel is hidden, a compact
  picture-in-picture card stands on the trailing edge of the thread pane
  (stacked cleanly beneath any Computer Use card so the two never overlap). The
  card requests live snapshots only while it is visible and expanded—polling no
  pictures when the side panel is on screen, when the card is collapsed
  to its compact pill, or after it is dismissed. In the desktop app it prefers a
  display-only native preview from the window's own view and otherwise reads the
  host's peek, which runs right after an agent action that took no picture (at
  most once per 1.5 seconds). Clicking the thumbnail or **Open in side panel**
  restores the thread's Browser tab through the existing shell callback;
  **Collapse Browser preview** folds the card to a compact pill with the live
  pulse, page title, and expand button; **Dismiss Browser preview** hides the
  card for the current session without stopping or closing the Browser session,
  and choosing **Minimize to picture-in-picture** from the Browser tab, or
  hiding a side panel that shows the Browser, brings it
  back expanded immediately. The Browser's other pages wait behind it, a press
  away, and the card stands at the foot of Environment's column while that is open

  ([Browser picture-in-picture and minimize](workspace.md#tool-lifecycles)). A
  person's own action from the Browser pane or a
  paired device still brings a picture back, because a headless page is seen
  only as one, and so does opening a page in the thread-less Project browser.

- A preview's picture of the same page (same address and title) keeps the
  observation revision, so an agent's next action that names the revision its
  last action returned still runs while a preview is open.
- Rationale: measured on a local page with 40 paragraphs and a two-field form
  (headless Chromium), the per-action observation the host built and kept fell
  from 31.7 to 40.4 KB (a picture and the page text on every action) to about
  0.7 KB. A navigate, read, type, click, and verifying read cost the model
  15,903 bytes of tool results before; navigate, snapshot, type, and click,
  whose result says what changed, cost 4,538 bytes after.

### Refusal and expiry recovery

- An origin outside the page's approved origins stays refused as
  `policy-denied` with reason `origin-not-approved`. The answer says to call
  `stop`, then `navigate` to the intended URL and keep the same profile argument
  if one was used, so the new site's approval is requested. For SSO in the
  desktop app's Browser, it instead offers `sign-in` so the person can finish
  the redirect chain. It reports only the refused origin, never that URL's
  path, query, or fragment.
- That answer is the agent's. A window never shows it: the refusal also
  carries the refused origin on its own (`refusedOrigin`, absent when the
  refused request named no reachable site), and the Browser pane words the
  notice for the person from it, saying which site the address leads to and
  that typing that site's address opens it, or, with no origin, that the page
  is open for one site only. The agent's recovery text was shown in the
  window as it stood until 2026-11-16. The pane's words change nothing about
  what was refused.
- A navigation the person starts from the address bar of a window of this
  computer is their own browsing, as a link they click on the page already is
  (maintainer decision, 2026-11-17). On the desktop Browser its redirects are
  followed, and a site it reaches outside the approved origins joins the
  origins the person's own view may show. Before, the address bar went through
  the agent's gate, so an address that moved to another site stopped on the
  refusal above.
  - It approves no site the address leads on to. The agent cannot read or act
    on a page a redirect reached outside the approved origins: every operation
    but `navigate` is refused there, as on any page approval never covered.
    The typed site itself joins the page by the next rule. The answer the server keeps for that navigation holds no address,
    title, text, hash, picture, or dialog of the page, and says only that the
    person took the page outside its approved origins; a dialog that load
    raised is not kept for a later answer either. Typing that site's address
    adds it to the page's own sites, as the next rule says.
  - The preview's read of a page outside the approved origins answers with
    nothing, whether the person reached it by a typed address or a click. That
    read fills the observation an agent's results are built from, and it
    carried such a page's address, title, and picture until 2026-11-17.
  - Such a page leaves nothing in the diagnostics an agent reads: its console
    messages, failed requests, and error responses are not recorded, and what
    the hops of a typed address logged on the way there is dropped when the
    navigation ends outside the approved origins or fails. They were recorded
    until 2026-11-17, and a later `observe-diagnostics` on an approved page
    returned them.
  - A request callback that arrives after its Browser tab closes is discarded.
    This keeps a late diagnostic from interrupting Nightly's recovery when a
    window loses its lease.
  - A typed address is not a click on a download: while it loads, a download
    a page starts is not saved to the person's Downloads folder. Once the
    address has loaded the page is nobody's to move until the person touches
    it, as after any navigation through this route, so a page that redirects
    itself later, or while its answer is being read, is granted no site.
  - An answer is read over several steps, and a page can move itself between
    them to a site the person reached earlier. If the page is outside the
    approved origins when the reading ends, nothing of it is returned: the
    person's navigation answers with nothing, and an agent's action is
    refused.
  - While that navigation loads, a hop to this computer or its network is
    refused: a private, loopback, or link-local IP address, `localhost`, a name
    under `.localhost`, `.local`, `.internal`, `.lan`, or `.home.arpa`, or a
    bare name with no dot. An address the page was opened for, or one the
    person already reached, is not a hop. The check reads the address as
    written; a public name that resolves to a private address is not caught,
    and the page it reaches is still one only the person's view shows.
  - The server marks the navigation, and only its action route does, for a
    local window or a device the host's own person paired at Full, which is
    that person (maintainer decision, 2026-11-26). A restricted or
    hub-introduced device is left out and keeps the approved-origin rule. The
    service drops the mark for an agent's call or a flow's, and the desktop
    host accepts it on `navigate` alone.
  - Unchanged: a navigation the agent, a flow, a terminal grant, or a
    restricted or hub-introduced device asks for refuses the redirect as before; a page under remote owner
    control keeps to its approved origins; an extension's load and a held page
    script grant nothing; a page's popup is still refused; profile site
    approvals, Plan, and sign-in are as they were. The headless Browser has no
    view of the person's own, so it refuses the redirect for everyone and the
    pane tells the person which site to type.
  - Rationale: the person's view already reached new sites by a click, and
    the agent was already kept off them, so following a typed address's
    redirect the same way adds no reach for the agent. Approving the final
    site as if it had been typed was rejected: it would hand the agent a site
    the person never named.
- A site the person types that the page does not admit joins that page's own
  approved origins, and the address loads in the page they are looking at
  (maintainer decision, 2026-12-04). The server adds exactly the typed http or
  https origin, beside the sites the page had, to that page alone, and only for
  a navigation it marks as the person's (above), after the page's window,
  thread, and authority are checked; each Browser adds the same origin when it
  sees the mark. The agent may then read and act on that site on that page,
  with the page's sign-in on a Project or Personal page and no site approval.
  The added origin covers what any approved origin covers: the site's `www.`
  host and its bare host alike, and the `https:` page an `http:` entry
  upgrades to, so a typed `http://bank.example` admits
  `https://www.bank.example`.
  - A redirect's final site is never added. An agent's, a flow's, a terminal
    grant's, or a restricted or hub-introduced device's navigation adds
    nothing.
  - On the headless Browser, a page that accepts a local server's own
    certificate gains no site, this computer's other HTTPS sites included: that
    Browser ignores certificate errors for the whole page, so any site it
    gained would load with its certificate unchecked. There the pane stops the
    page and opens the typed address as a new page in the same tab and the
    same profile, without the certificate exception, and the tab keeps its
    place; the server still refuses the addition on that page. The desktop
    Browser relaxes no certificate check for such a page, so there it admits a
    typed site in place like any page.
  - Before, the pane closed a page that did not admit the typed site and opened
    a new one; the host announced that page, and the dock opened a second
    Browser tab on it, so both tabs followed it (reported 2026-12-03).
- A Private page needs no site approval at any level and may navigate across
  origins (maintainer decision, 2026-11-17; before, only at Full access), so
  this refusal is left to profile pages, which keep their site approval at
  every level ([the Full access rule](approvals.md#guardrail-levels-and-strict)).
  Below Full access a Private page now asks nothing per origin either. Built,
  in Work and Code:
  - The agent tool, the desktop app's Browser pane and the Zen research dock
    open a Private page with one allowlist entry, `*`, which stands for every http and https
    site, this computer and its network included. The browser service admits
    that entry from any caller, alone, and never beside a stored profile. A
    local server opened with its own self-signed certificate keeps its one
    origin against the agent's navigation, because that acceptance is bounded
    to it, and the agent's navigation elsewhere is refused on it rather than
    closing it. A site the person types still joins it on the desktop Browser;
    on the headless Browser it gains none (above). On the
    headless Browser the person's own page holds the sites they typed, because
    that Browser cannot keep a typed address's redirect off this computer's
    network. A page the agent opened admits every site there too, and the
    redirects of a load the host named for it — its `navigate`, its `tab-open`
    with a target — are followed wherever they go. Credential-field
    protection, Take over and Hand back, and the paired-device reach are the
    same on it as on any page.
  - A Private page opened for one site before this rule holds that site
    against the agent's navigation; when the agent navigates it to another
    origin, the tool closes it and opens the any-site page there instead of
    refusing, at every level. A local server's certificate page is never
    closed this way: the agent's navigation elsewhere is refused on it, as the
    bullet above says. A site the person types joins either page as the rule
    above says, except on the headless Browser's local server page, which
    gains none.
  - A different model or a person-switched Private page needs no approval
    either; the ask that rebinding raises is a site approval, which only a
    profile page has.
  - Plan is unchanged: it reads the page already open and moves nothing.
  - A typed address's redirect is still never followed onto this computer or
    its network, unless that is where the person typed; the agent's own
    navigation is not held to that.
- A move the page itself starts — a clicked link, a script, a refresh, a
  subframe; the host cannot tell them apart — onto this computer or its
  network is refused before the allowlist or a temporary grant is consulted:
  a private, loopback, or link-local IP address as written (an IPv4-mapped
  IPv6 one included), `localhost`, a name under `.localhost`, `.local`,
  `.internal`, `.lan`, or `.home.arpa`, or a bare name. The text alone is
  read, never a resolver, and only http(s) addresses get the decision. The
  rule holds on the desktop and the headless Browser alike: the desktop
  guard reads the navigation events the renderer reports, and the headless
  Browser pauses each document request and each redirect hop before it is
  sent and judges the same address text the same way. A context approved
  for exactly one origin keeps hops to that origin. On
  desktop, a local document committed after an explicit open of its exact
  origin may also follow
  links and redirects in its own tab, even in a wider context. The main
  frame must start the move and each hop must stay on the exact scheme,
  host, and port. The headless Browser keeps the same committed-document
  continuation, but its guard cannot see which frame started a main-frame
  move, so it admits the exact-origin continuation whichever frame started
  it. This adds no site approval and carries nothing to a new
  tab or a reopened sleeping tab. Open link in the context menu opens a new
  tab and follows the ordinary page-started rule. A host-named load has a
  separate exception for its own top-level redirect chain: the agent's
  `navigate` or `tab-open` under the context's allowlist, and a person's
  typed address within the exact scheme, host, and port they typed. An
  admitted page-started main navigation supersedes that named load, and a
  main document commit ends it. On desktop a named load first stops the
  tab's page and waits, at most two seconds, for it to report stopping, so
  that page's own abort is not taken for the new load's failure. While it
  waits, the page's own top-level moves and redirects are refused and grant
  no site: the named load replaces that page, and a page must not gain a site
  from a person's typed address (the
  [host-authority hard line](../architecture.md#hard-lines)). A renderer start, a subframe, an
  extension's load, a script, and a held or reopened page never borrow the
  named-load exception. On the headless Browser the tab's document guard
  does not pause a committed out-of-process frame's own moves or a
  popup's, so a browser-wide session pauses every document hop of the
  frames and pages a tab's own guard cannot reach — including a
  frame's redirect hops — and judges them with the same rule: subframes
  and popups never earn the named-load exception or the exact-origin
  continuation. A refused popup is closed anyway.
- After a page expires, ordinary agent calls answer `context-expired` and name
  its former Private, Project, or Personal profile, rather than claiming it
  never opened. Reopening requires an explicit `navigate`; a stored profile
  must be named again. Expiry never reopens a page, selects a profile, or grants
  a site's approval.
- The host keeps only a bounded, in-memory expiry receipt, without observations,
  text, pictures, or evidence. It is scoped to the original window, thread, and
  authority, and the agent receives the hint only under its original model
  binding. A new page, explicit stop, window revocation, profile clear, or host
  close clears the corresponding hint. Old hints may be evicted like the
  tool's bounded model bindings; they are not persistent page history.
- Session deadlines follow [Page lifetime](#page-lifetime): the agent tool
  opens a page with a ten-minute idle interval, which admitted agent activity
  renews. A sign-in hand-off keeps it for as long as its card waits. A
  take-over keeps it for eleven minutes from the hold, take-over input
  renews that retention, and release of either keeps it for two minutes, always using
  the later of that retention and the ordinary idle deadline.

## Actions

- `type-secret` fills a verified input (on both desktop and headless pages) with
  a one-use `browser-type-secret` handle returned by `octant_request_secret`
  (`delivery: "handle"`, `purpose: "browser-type-secret"`), without returning
  the value, a screenshot, or page text to the model (maintainer decisions,
  2026-12-04 and 2026-12-09). Available in attended Work and Code turns outside
  Plan; Chat, Plan, routines, child runs, and terminal grants refuse it, and
  `steps` batches refuse it. Each Browser handle is bound to the exact HTTP(S)
  origin shown on the secret card; `type-secret` refuses any other top-level
  origin (`origin-mismatch`), refuses cross-origin or opaque/sandboxed `<iframe>`
  targets even when the top-level page matches (`unapproved-page`), and refuses
  handles issued for another consumer (`other-purpose`). For masked fields
  (`secret: true`, including any stored, remembered, multi-line, or
  `account-password` value), both desktop and headless runtimes admit only
  visible, enabled, non-readonly `<input type="password">` or
  `<input type="text"|"tel"|"number">` carrying an explicit credential
  `autocomplete` token (`current-password`, `new-password`, `one-time-code`,
  `cc-number`, `cc-csc`) and refuse `<textarea>`, `contenteditable`,
  `<input type="search">`, and plain `<input type="text">` with an actionable
  note (re-checking origin and target immediately before typing on both desktop
  and headless runtimes). For explicitly non-secret pasted single-line token
  fields (`secret: false`, such as an email field in a multi-field card),
  visible enabled non-button `<input>` controls are admitted while `<textarea>`
  and `contenteditable` remain refused. Under Strict each `type-secret` asks the person once naming the site
  origin and secret label (never remembered); outside Strict, at every level but
  Plan (maintainer decision, 2026-12-07), no second typing prompt is required
  beyond the person's secret-card answer and any profile site approval. The
  value is redeemed once immediately before dispatch, never journaled or
  returned, and released on completion. Notice: as with any website form, the
  page's own scripts receive what is typed into its DOM.
- `hover` moves the pointer over an element, for menus that open on hover.
- `select` chooses one option of a list by its value or its label. A list with
  no such option refuses at once instead of waiting.
- `drag` presses on one element and releases on another (`toRef` or
  `toSelector`); both ends are checked like a ref when they came from one. The
  desktop Browser moves the pointer in steps, which pages that follow pointer
  events and pages that use the HTML drag events both see as a drop.
- `press` takes a named key, a letter, a digit, or F1 to F12, alone or with
  `Control`, `Alt`, `Shift`, and `Meta` (each at most once): `Control+A`,
  `Shift+ArrowDown`. A letter reaches the page as a keyboard sends it: lower
  case unless Shift is held. A focused credential field still refuses every
  key.
- Tabs: `tab-list` names the context's tabs `t1`, `t2`, and so on, with the one
  in front; `tab-open` opens a tab, at most the context's tab limit, optionally
  at a URL, which must pass the same origin admission as a navigation;
  `tab-switch` brings one to the front, and `tab-close` closes one but never the
  last. Every other operation acts on the tab in front. A tab action drops the
  snapshot's refs. On the desktop Browser the person sees the tab the agent
  brings forward. A page's own popup is still refused or closed. A tab that
  lands outside the allowed origins, by a redirect too, is left for a blank
  page and the action is refused.
- On the desktop Browser the person's own tabs share the context. A tab the
  person took to a site no approval covers is listed without its address or
  title; the agent cannot switch to it, read it, or act on it, and with it in
  front the agent can still list tabs and switch to another. On the headless
  Browser, a tab that followed a redirect off the allowed origins after its own
  action is sent to a blank page before it is listed.
- A device the host's own person paired does all of this as a local window does: hover, list tabs, choose an option, drag, upload, save a download, open, switch, and close a tab, navigate and type (maintainer decision, 2026-11-12; built for every page action the route takes). A device the host knows only through the hub's roster may hover and list tabs only
  ([Architecture: remote access](remote-client-authority.md#remote-client-authority-and-pairing)).

### Upload

Under Strict below Full access a file leaves this computer through a page only
after a person approves its file authority. Ordinary uploads use the thread's workspace
and an answer the person may remember for the site, folder and profile; a recurring routine may
instead use the explicit manifest below. At Full access, and outside Strict at
every level but Plan (maintainer decision, 2026-12-07), an upload does not ask
and the path checks below still hold
([the Full access rule](approvals.md#guardrail-levels-and-strict); maintainer
request, 2026-11-12). An unanswered ask waits for its answer and never
expires into a refusal (maintainer decision, 2026-11-13).

- `upload` puts files into one file field. `files` names them relative to the
  thread's workspace: the Work thread's Project folder, or the Code thread's
  checkout. An absolute path, a path that climbs out, and a path that is not a
  plain file are refused before anyone is asked.
- A symbolic link is refused, at the file and anywhere between the workspace
  and the file: the file's canonical path must be the path named.
- At most 5 files, each at most 25 MB. Both are Settings defaults the person
  can change (Settings › Browser › Uploads and downloads): Largest
  file, 1 MB to 1 GB (the ceiling is fixed because a save reads the whole held
  file into memory and journaled receipts bound their size by it), and Files
  per upload, 1 to 50 (maintainer decision, 2026-11-13; the ceiling is fixed
  because every file is copied to a private folder before the page gets it,
  and a context keeps its last uploads' copies until it closes). Both are
  shell settings, journaled like every shell setting, and read for each
  upload. A recurring manifest keeps 25 MB and 5 files whatever the settings
  say.
- The host copies each checked file into a private temporary folder before it
  asks, reading it through a descriptor that does not follow a link and that
  must still be the file it checked, and the page receives the copies. A file
  swapped for a link while the person reads the question is therefore never
  what is sent. A page reads an attached file when its form is sent, often in
  a later action, so the copies stay until the page's browsing context closes
  (at most 8 uploads' worth per context, the oldest deleted first), and are
  deleted then, or at once if the upload never reached the page.
- For an ordinary upload under Strict below Full access, the person is asked, naming each file with its size and the site:
  "Let the agent upload report.pdf (12 KB) to https://example.com?" The answer
  covers those files to that site once, or, with "Always allow", later uploads
  to that site from that folder in that profile: the remembered answer is
  keyed by site, folder and profile (maintainer decision, 2026-11-12). Built:
  the remembered answer is one direction, one site, one workspace folder and
  one profile: the entry records the stored profile the page was in, and a
  later transfer is covered only on a page in that same profile, because a
  site's signed-in session differs by profile. It
  is journaled in the shell settings like a remembered site, lifts no path or
  size check, and is listed, with its profile, with a Forget control in
  Settings › Browser › Uploads and downloads. It grows through
  the approval answer of a window of this computer or of a device the host's
  own person paired at Full, whose shell-settings change names that device; a
  device below Full, a restricted device and a hub-introduced device answer for
  one transfer only, and a read-only device is refused the Browser prompts.
  An answer given on a Private page is stored as one and covers Private pages alone. An answer remembered before the page was recorded names neither a profile nor a Private page: it was given for the site and the folder on any page, so it keeps covering every profile and Private pages, shown as "on any page" in Settings, until the person forgets it (maintainer decision, 2026-11-13). It was not narrowed because that would ask again for what the person already answered, and it cannot be confused with a newer answer, which always names its page. An unanswered ask waits in Needs
  you. At Full access nothing is asked. Work and Code both ask in the
  thread's Browser approval card ("Deny", "Always allow" or "Upload once"),
  through one host function that reads the remembered answer and raises the
  card, so the key of a remembered answer is the same in both modes
  (maintainer decision, 2026-11-13). A Code thread's workspace folder is its
  checkout.
- Only the agent tool can upload: it resolves the files and holds the answer,
  and the server's Browser service refuses an upload that did not come with
  them, so no route or paired device can hand a runtime a path. A CLI in a
  thread terminal cannot upload.
- Rationale: an upload is the one Browser action that reads a file off this
  computer and sends it to a site, so it keeps the narrowest reach the request
  allowed. The workspace is the folder the thread's own file tools already
  treat as its root. Broader approved-folder selection belongs only to an
  explicit recurring manifest. At Full access the same agent already holds an
  unwrapped shell and an open network, so an ask on an upload protects nothing
  the shell does not already reach; below it under Strict the ask stays and can be
  remembered per site, folder and profile.

### Recurring upload manifests

Settings › Browser › Automation permissions › Upload permission… lets a local person review a
separate file permission for one enabled local Work/Code routine, its current
definition/model/authority, stored Browser profile, exact HTTPS origin and one
approved Project folder. Main and extra folders use their current host-issued
folder identities; an agent cannot supply an absolute root or choose another
folder implicitly. The selected files are relative to that folder, which stays
explicit even when a Code run has its own checkout. The profile's account-use
permission remains separate and must also be current.

A manifest names up to five plain files, their exact content digests, sizes and
extensions. The host stages bounded private copies before review and on every
use, opens without following a link, and compares full file identity and copied
contents. Hard-linked manifest files refuse. A changed file or root identity
invalidates the permission; it does not silently approve the replacement.
Ordinary one-use uploads keep their current behavior.

The person explicitly reviews a total file-use count (at most 100), total file
bytes (at most 250 MiB) and expiry (seven days by default, at most 30 days).
Each file stays capped at 25 MiB. Quota counts file contents, not HTTP framing.
Every admitted file consumes quota before the Browser receives it; later
cancellation or uncertainty is not automatically refunded. A synchronous
journal reservation makes concurrent uploads share one remaining budget. An
audit-write failure refuses the upload. The journal keeps the manifest and use
metadata, including relative file names, never file bodies or absolute roots.
A host restart restores no permission. A Project erase removes its manifest
metadata and active grants without creating replacement audit records. Manifest
metadata stays out of thread/host data exports and replica sync.

The routine selects the explicit `uploadPermissionId` and exact manifest file
paths. A missing-permission response lists only that caller/profile/site's
available manifests and remaining quotas. No file permission starts a run,
chooses an account, permits another file/site or authorizes downloads. Managed
children, terminal sessions, paired clients and ordinary task turns do not gain
recurring file permission from this routine grant. Their existing one-use or
refusal rules remain.

Expiry, Revoke, profile clear or changed routine authority invalidates pending
uses. The Browser rechecks authority while an upload waits and on later page
effects while it retains the attached copies. Revocation closes that affected
context and releases its copies; data already handed to the page/site cannot be
recalled. Existing credential, frame, ref, origin, redirect, Plan and native-owner
checks remain. No native owner means unavailable; source verification alone does
not establish packaged or personal-account acceptance.

### Download

A file comes from a page into a thread's workspace only while a switch is on.
At Full access the switch is on by default and a save does not ask; below Full
access the person turns it on, and under Strict answers for the file, an answer they may
remember for the site, folder and profile, or separately reviews the bounded routine download manifest below
([the Full access rule](approvals.md#guardrail-levels-and-strict); maintainer
request, 2026-11-12). At Full access a download is not kept waiting for a
second call either: it is saved as the action that started it answers
(maintainer decision, 2026-11-13). An unanswered ask waits for its answer and
never expires into a refusal. Not yet checked: the person's own download,
built in the desktop pane's download handler, has not been run in a packaged
window.

- **The switch.** Settings › Permissions has "Let agents download files", off
  by default below Full access and on by default for a thread at Full access.
  It is a host setting in the shell settings, which a window of this computer
  or a device the host's own person paired writes (maintainer decision, 2026-11-12; built on the shell settings route); a
  routine, a subagent, a plugin, a CLI in a thread terminal, and an agent have
  no way to set it, and a change is journaled like every shell setting. Off,
  every download on every page of a thread below Full access stays blocked, as
  before: the runtime cancels it, and the action's answer says nothing about
  it. For a thread at Full access a download is held whatever the switch says.
- **Holding.** With the switch on, a download a page starts while an agent
  action of the agent tool runs (the action and the settling after it) is held.
  While a main-frame navigation the action started on the front page has
  neither opened a page nor become a download, the headless runtime keeps
  holding until one of them happens, for at most two seconds; a No Content
  answer (how a refused hop is answered) or a navigation that fails for a
  reason other than being aborted ends the wait at once. A link to a file ends
  its navigation before the browser reports the download, so on a busy machine
  the report could otherwise arrive after the action answered and the file
  would be cancelled. A new tab the action opens is awaited the same way from
  its first hop, until a download is reported on the page that opened it, the
  tab shows a page at that address, or the two seconds pass; its closing does
  not end the wait, because a tab that became a download closes before the
  download may be reported. A new tab that ends on an error page or a No
  Content answer waits the full two seconds. A page that closes ends its own
  wait, and a cancelled action does not wait. A navigation aborted by the page
  itself (a script stopping the load, or a removed frame) looks like one that
  became a download, so it costs the full two seconds.
  The runtime keeps a held file in a private temporary folder of the host (never
  the workspace) and cancels it as soon as more than 25 MB has arrived. At
  most 5 files are held per browsing context, the oldest discarded first. Both
  caps are Settings defaults the person can change (Settings › Browser ›
  Uploads and downloads: Largest file, 1 MB to 1 GB, shared with
  uploads; Downloads kept waiting, 1 to 50). The server sends the current
  limits to the runtime with each action that may hold. A download a page
  starts on its own between actions is cancelled as it is with the switch off.
- **No holding at Full access.** Holding exists so a person can be asked
  about the file. A turn at Full access asks nobody, so each download its
  action started is saved into `downloads/` of the thread's workspace as that
  action answers, by the same save `download-save` runs, and the answer's
  `downloads` reports it as `saved` with its workspace path, size and sniffed
  type, or as `refused` with the reason (maintainer decision, 2026-11-13). The
  level is the one the turn runs at. What is not a review stays: the runtime
  still receives the file in its private temporary folder first, because the
  size cap and the type sniff need the bytes before they reach the workspace;
  a file over the cap is still stopped; a symbolic link on the path is still
  refused; and the save is still journaled. A turn on a restricted, below-Full,
  or hub-introduced device, and a routine's manifest, which names its own
  destination, save nothing this way; a Full person-paired device saves as a
  local window does. Below Full access
  nothing changes: the file is held, and `download-save` asks under Strict and
  saves with no card outside it (maintainer decision, 2026-12-07).
- **The person's own download.** A download the person starts in the Browser
  pane saves to the person's Downloads folder at every level, whatever the
  switch says; it never enters the workspace and the agent is told nothing
  about it. The desktop pane treats a download as the person's when no agent
  action is holding and the person was the last to drive the pane (a key or a
  click since the agent's last action). It is saved under the page's suggested
  name reduced to a safe basename, numbered past any file already there, with
  no size cap and no type refusal. A download a page starts on its own after an
  agent action, with no such input, is cancelled.
- **The report.** The answer to that action carries `downloads`: for each held
  file a `downloadId` (`d1`, `d2`, and so on), its name (the page's suggestion
  reduced to a safe basename), its size, and its media type sniffed from the
  file's own bytes, never from the page's header. A file that was stopped
  (over the cap, unfinished after 10 seconds, or failed) is reported by name
  and reason and holds nothing. Each is reported once.
  A native runtime may attach `source` with `kind: https-origin-chain` and
  the complete redirect chain reduced to exact HTTPS origins, at most 32.
  It comes from that completed native download item, never from the requesting
  page or an agent argument. URL paths, query values and fragments are removed;
  a missing, oversized, credential-bearing or non-HTTPS chain is unverified.
  The headless runtime currently supplies no complete-chain receipt. Omitting
  it preserves ordinary per-file review and grants no recurring authority.
- **Saving.** `download-save` names a reported `downloadId`. The server checks
  the file, then, under Strict below Full access, asks the person: "Let the agent save report.pdf
  (1.2 MB, PDF) into this thread's workspace? Page: https://example.com.
  Download source: https://example.com → https://files.example.com." It
  names the file, its size, its type, the requesting page and the attested
  source origins separately. Without a native receipt, it says "Download
  source: unverified." A page address is never substituted as source proof.
  The card carries the whole attested chain, in Code as in Work; Code refuses
  a review whose chain cannot fit its approval-summary byte limit rather than
  dropping an origin. The answer covers that file
  once, or, with "Always allow", later saves from that site into that folder
  in that profile: the remembered answer is keyed by site, folder and profile
  (maintainer decision, 2026-11-12). Built: "Always allow" covers later saves
  from that site into this thread's workspace, remembered and forgotten as an
  upload's is, keyed by profile as an upload's is. At Full access the save is not asked and the checks, the
  destination rules and the journal record still apply. Work and Code both ask in the thread's
  Browser approval card ("Deny", "Always allow" or "Save once"), through the same host
  function an upload asks through (maintainer decision, 2026-11-13).
- **Where it lands.** In `downloads/` at the root of the thread's workspace:
  the Work thread's Project folder, or the Code thread's checkout, the same
  root an upload reads from. The name is the safe basename (no path part, no
  leading dot, at most 120 characters); a name already taken becomes
  `report (2).pdf`, and a file is never overwritten. A symbolic link at
  `downloads/` or anywhere on the path is refused, and the file is created
  exclusively without following a link.
- **What is refused.** Below Full access, a program or installer, whatever its name says: bytes
  that begin like a Mach-O, ELF, or PE/COFF file, and names ending `.app`,
  `.pkg`, `.dmg`, `.exe`, `.msi`, `.bat`, `.cmd`, `.command`, `.sh`, `.scpt`,
  `.jar`, `.deb`, `.rpm`, or `.appimage`. This is refused before anyone is
  asked. Everything else may be saved. At Full access a program or installer
  may be saved like any other file, since the thread's shell could fetch and
  run one already. A file over the size cap, as for an upload, is
  never held.
- **Clean-up.** A held file is deleted when it is saved, refused, or denied,
  when its browsing context closes, and when the host starts. Each host has
  its own hold folder, named for its data directory, and the headless and the
  desktop Browser keep separate folders inside it. The server empties the
  headless folder when it starts and each time it launches a headless
  Browser, whose earlier pages are gone by then; the desktop app empties the
  desktop folder when it starts. So one host or Browser starting never clears
  another's held files, and a host saves only a file held in its own. Each
  emptying also removes the folders that earlier releases shared between
  hosts.
- **Journal.** `browser.download-saved@1` records the thread, the page's
  origin, the saved path relative to the workspace, the size, the media type,
  and the SHA-256, and `browser.download-refused@1` records a download that
  was stopped, refused, or denied with the thread, origin, name, and reason
  (`too-large`, `executable`, `denied`, `cancelled`, `expired`, `symlink`,
  `changed`, or `unavailable`). Neither holds bytes. Both sit on one
  `browser-download` aggregate per thread, so a thread purge removes them with
  the thread.
- **Who can save.** Only the agent tool: it names a held file by the id the
  runtime issued and the server resolves the rest, so no route and no paired
  device can name a host path or save a file. A CLI in a thread terminal and
  Plan access refuse (`download-needs-a-person`, `plan-mode-read-only`), and
  such a turn holds no download. A Full person-paired device's turn holds and
  saves downloads as a local window's does (maintainer decision, 2026-11-12),
  while restricted, below-Full, and hub-introduced devices remain refused with
  `download-needs-this-computer`. In a Full person-paired browser, the thread's
  Browser panel shows the direct "Let agents download files" switch (over
  `/api/shell/settings`) and the thread's journaled download receipts (over
  `POST /api/browser/downloads`, admitted only for a local window or Full
  person-paired device that can open the thread), and Computer settings ›
  Permissions exposes the full Browser uploads and downloads settings and
  Recurring downloads manifests; restricted, read-only, and hub-introduced
  sessions see none of these controls and are refused on the routes. A routine's or a subagent's turn follows upload: the question goes
  to a window that can see the thread, and an unanswered question waits in Needs you and saves nothing until it is answered. A batch cannot hold `download-save`.
- Rationale: an agent's download is a file written by a page into a folder the
  thread's own file tools and a shell can reach, so below Full access it keeps
  the narrowest reach the request allowed: off by default; held outside the
  workspace until a person says yes; one folder; never over a file; and no
  program, which a later shell command would run. At Full access the thread's
  shell can already fetch and run any file, so only the path, overwrite and
  size rules remain. The switch is a person-only
  host setting for the same reason the remembered sites are: an agent must not
  be able to widen its own reach. Cancelling at the cap, rather than checking
  afterwards, keeps a page from filling the disk with a file nobody asked for;
  the headless runtime watches the browser's shared download folder. A uniquely
  attributed file cancels only its own download at the cap. When concurrent
  arrivals cannot be attributed and an unclaimed file crosses the cap, every
  still-running candidate is cancelled, including candidates in other contexts;
  waiting for completion would leave the in-flight limit unenforced. Downloads
  whose files are already attributed are not candidates. A native completion
  that races a cancellation remains refused and its file is deleted. The person's own download in the pane is theirs: it
  goes to their Downloads folder, outside the workspace, and this switch, which
  is for agents' downloads into the workspace only, does not govern it.
- Destination creation holds the checked folder as a working directory,
  verifies its physical location before creating a file, and writes only an
  exclusive relative basename. A concurrent ancestor/directory-link swap
  cannot redirect that creation or its cleanup to an outside folder. An
  unavailable destination refuses without a saved receipt. Only macOS and
  Linux have this save path; unsupported platforms refuse.
- The save boundary accepts a trusted host-selected destination internally;
  the ordinary `download-save` tool still passes only the workspace default.
  The internal selection carries the current host-resolved approved Project
  folder (main or extra), its canonical root, the exact reviewed bounded
  relative directory (`.` for that root), and the reviewed directory's device
  and inode. The directory must already exist. The host rechecks that this
  folder identity still belongs to the Project; an unavailable selection never
  falls back to the current checkout. Agent JSON cannot supply a root or these
  callbacks. This port does not itself grant recurring transfer permission or
  add a destination picker.
- Root and destination proofs are read-only. The native writer checks the
  root identity and its held destination's device/inode and physical canonical
  position before exclusive relative creation. It uses native `realpath` so
  Node's cached working-directory string cannot hide a rename. An ordinary
  missing `downloads/` is made only inside that writer after admission; an
  internal selected directory is never made implicitly.
- The save checks cancellation and selection currentness after asynchronous
  preparation. The final bytes must retain the sniffed prefix, so a held-file
  rewrite cannot carry stale type facts into admission. Once all held bytes
  and target proofs are available, a
  synchronous host callback admits current source, authority and any quota
  reservation immediately before writer dispatch. The ordinary service supplies
  its current context/authority fence and combines context and caller
  cancellation. Refusal before dispatch creates no file or directory. After
  dispatch an unsuccessful writer may have written: this boundary never refunds
  a reservation or dispatches a retry on an uncertain result.
- Ordinary saved receipts and the existing journal remain workspace-relative.
  A trusted selected save instead returns its opaque approved-folder id, a
  path-free display label and an explicit `selected-root` path base: its path
  is relative to that selected approved root, not to the thread's workspace.
  A future selected-destination consumer must carry that receipt honestly;
  it cannot write it as a legacy workspace-relative event.
- Not covered: a download
  that starts after an action's settling has ended (it is cancelled).

## Steps

- `steps` runs up to 10 operations in one call. Each step is written exactly as
  the operation would be alone, and runs through the same path a single call
  takes, so the server admits each step on its own: the thread's authority, the
  model binding, the origin approval, Plan access, the stale check, and the
  credential check.
- The first step that fails ends the batch. The answer names it (its number,
  its operation, and its own refusal or failure) and lists the steps that ran
  before it with what each changed; no later step runs. A batch that succeeds
  answers as its last step does, with a line per step.
- A batch cannot hold another batch, an upload, a `sign-in`, a `download-save`, `stop`, a flow
  operation, or a `navigate` with a profile: each of those needs a call, and for
  an upload, a download, or a signed-in page a question to the person, of its own. A malformed step refuses the whole batch
  before any step runs.
- A batch is a list of fixed operations, never a script: nothing an agent
  writes runs in the page.
- `record: true` on the batch records the page while it runs
  ([Results](#results)). A step cannot carry it, and the start and end of a
  recording are never steps a model can write or a flow can store.
- An agent's action that names an `expectedObservationRevision` the page has
  moved past is refused as `stale` and does not run, so a batch stops there
  rather than carrying on as if the step had run. The person's pane, which
  re-polls on its own, keeps getting the page back without a refusal.
- The field a `type` or `select` changes is not page text, so such a step
  reports that the field holds the new value when nothing else changed.

## Flows

A flow is a named, fixed list of the operations an agent ran once, saved in the
Project so a later turn can repeat the check without a model turn per step. It
is `steps` kept for later: never a script, and every step is admitted when it
runs, not when it was recorded.

- **Recording.** The server keeps, for each thread's Browser page, the agent's
  successful operations since the page opened, at most 50. Each is stored as the
  operation would be written as a call (without the `expectedObservationRevision`
  and `include` that belong to one call). `snapshot`, `screenshot`, `read-page`,
  `diagnostics`, `audit`, `tab-list`, and `help` are not stored, and a failed or refused
  operation is not stored. A ref is stored as the element's role and accessible
  name, with the snapshot's selector as a hint for a reader; the ref id is never
  stored, because it means nothing on a fresh page.
- **What a flow cannot hold.** `upload`, `sign-in`, `stop`, a download save, a
  `navigate` with a profile, and an address that carries a user, a password, or a
  query value whose name suggests a secret (the same test diagnostics apply)
  each end what can be saved: the run on that page cannot be saved, and
  `flow-save` answers `flow-run-needs-a-person` naming the operation. A run
  longer than 50 steps answers `flow-run-too-long`. `stop` also drops the run.
- **Expected outcome.** Each step stores the page's path (not its query or
  fragment) and title after it, the facts behind the `changed` line, and no page
  text.
- **Saving.** `flow-save` with a `name` of 1 to 80 characters saves the current
  run as a flow of the thread's Project (Work or Code), replacing a flow of the
  same name. A Project keeps at most 50 flows, each at most 256 KiB stored.
- **Listing.** `flow-list` answers the Project's flow names with their step
  counts and first address.
- **Replay.** `flow-run` with a `name` runs the steps in order with no model turn
  between them, each through exactly the path a single call takes: thread
  authority, model binding, origin approval, Plan access, the stale check, and the
  credential check. A step that acted by ref first takes a snapshot of the fresh
  page and picks the one element with the recorded role and name; none, or more
  than one, stops the replay. An untargeted keypress also takes a fresh snapshot
  before dispatch, including after a person hands back the page. A hand-back
  answer that substituted a snapshot is never counted as an executed step.
  After each step the server compares the page's
  path and title with the recorded ones, and the first step whose outcome
  differs, or that fails or is refused, stops the replay. The answer names that
  step (its number, its operation, and the expected and found path and title, the
  element it could not find, or the refusal) and lists the steps that ran with
  what each changed; a replay that finishes answers as a `steps` batch does. A
  replayed navigation still raises its origin approval, and the replay's own
  steps are recorded like any other operation of the agent. `flow-run` with
  `record: true` keeps a video recording of the replay, as a `steps` batch
  does ([Results](#results)); a saved flow never holds a recording.
- **Who may.** The thread's own agent in Work and Code saves, lists, and runs. A
  paired device's turn saves and runs as a local window's does (maintainer
  decision, 2026-11-12; built for person-paired devices under
  [A paired device holds the page](#a-paired-device-holds-the-page); restricted
  roster devices remain refused), and Plan access lists but refuses to save or run
  ([Plan access](#plan-access)). A routine or a subagent may run a flow, on a Private page only,
  because the profile rules apply to each replayed step as to any call; it may
  not save one. A terminal grant has no flows. Chat has no Browser.
- **Where flows live.** Flows are host data per Project, journaled as
  `browser.flow-saved@1` and `browser.flow-deleted@1` on one aggregate per
  Project, not files in the Project folder. They are erased with the Project.
  They are not in a thread export, the host-wide data export that embeds one,
  or replica sync: those carry a thread's and a Canvas's records, and a Project's
  Browser records (profiles, approvals) travel in none of them.
- **The person's view.** Settings › Browser › Browser flows lists every
  Project's flows with step count and first address and deletes one after a
  confirmation, from a local window or a person-paired device (`/api/browser/flows`;
  maintainer decision, 2026-11-12; built under
  [A paired device holds the page](#a-paired-device-holds-the-page)). A person may also select an existing active, idle Work or Code task,
  review its fixed steps and run-specific text, and start through that task's
  current model and authority. Settings supplies no authority of its own.
- **Reviewed run.** The server binds the local window, flow version, task/model,
  authority and profile to a host-issued review id. A type step's text and a
  recorded expected title are editable for this run (8,192 text characters,
  1,024 title characters, existing 256 KiB total). Operations, targets and paths
  remain fixed. The person must review a changed expected title explicitly;
  Octant does not infer substitutions or drop outcome checks when text changes.
  Values stay in finite host memory and never replace the saved flow. Plan,
  unavailable providers and server Projects refuse rather than fall back to
  local execution. Each fixed step uses ordinary Browser admission with no
  provider calls between steps.
- **Progress and Resume.** A run holds exclusive agent Browser custody for its
  task, including while paused; the person may still take over and hand back.
  Only a refusal proving that a human-held operation did not run becomes Paused.
  Resume is explicit and repeats that unexecuted step with a fresh snapshot.
  A changed flow, task/model/authority, profile, context or site approval refuses
  Resume and requires review again. Other failures and uncertain effects stop
  without retry. Closing or cancelling stops the run; an already dispatched
  operation may have acted. A review/run expires after 15 minutes, and at most
  20 runs are retained. Window revocation or host shutdown cancels custody.
  Progress reads never dispatch or resume a step.
- Rationale: a stored step is read again with the tool's own parser at replay,
  so a flow can carry nothing a call could not, and a corrupted or edited record
  cannot add an operation. Refs are stored as role and name because a ref
  names an element of one snapshot, while a role and name is what the stale check
  already trusts; requiring exactly one match turns a page that changed under a
  flow into a stop, not a click on the wrong element. Comparing path and title,
  not text, keeps the check cheap and keeps page content out of the Project's
  data. Typed text is stored as typed: credential fields can never be typed into
  (a `type` or `press` into one is refused before any runtime acts), so no
  password, code, or card number reaches a flow through a step, and an address
  that holds a secret ends the recording instead. A step that needs the person
  ends what can be saved because a stored step carries no credential or sign-in authority. A failed operation is
  not stored and does not end the run: the page is as it was, and storing it
  would replay a mistake. A routine may run but not save because saving writes a
  Project's data for good, with nobody there to have meant it. A secret in an
  address's path or in a query value under a name the test does not know is not
  detected, and text typed into a field the page did not mark as a credential is
  stored as typed, so a flow is Project data the person can read and delete in
  Settings. A fragment is left out of the stored address because it never reaches
  a server and often carries a token. A tab id is stored as the context's own
  ordinal, so a flow with tab steps is meant for a fresh page. The Settings list
  deletes but does not run for the reason above. Measured on a local page with
  a two-field form (headless Chromium), the model's tool results for navigate,
  snapshot, type, click, and a verifying read-page were 175, 353, 179, 149, and
  226 bytes, 1,082 in all; `flow-run` of the three steps that remain
  (navigate, type, click) answered once in 461 bytes, and the model sent one
  short call instead of five. A longer page widens the gap, because a snapshot
  grows with the page and a replay does not.

## Waiting, dialogs, and viewport

- `wait` waits for an element to appear (a selector or ref), or for up to 5
  conditions: text present or absent in the page's visible text (never a
  field's value), an address that contains a string, the page's
  `domcontentloaded` or `load`, or an element attached, detached, visible,
  hidden, enabled, or disabled. `match` is `all` (the default) or `any`.
- Every wait names `timeoutMs`, or uses 10 seconds when it names none, on both
  Browsers. Outside Strict there is no wait limit: any positive integer
  `timeoutMs` is admitted (maintainer decision, 2026-11-19; built). Under
  Strict, a wait is capped by Settings › Limits › Longest Browser wait
  (10 minutes by default, 1 to 60; built under
  [Octant's own limits become settings](approvals.md#approval-policies)),
  and the browser service refuses one past the person's ceiling as
  `policy-denied` before it reaches the page, naming the ceiling. The Strict
  default stays 10 minutes because one call has to answer inside the time a
  runtime allows an app-managed call (eleven minutes under the Claude runtime),
  which the setting's description says. A page's idle interval is 10 minutes
  too, so an admitted wait keeps its page for the wait's own duration and 30
  seconds more: the hold is fixed when the wait is dispatched, so a call that
  hangs past it still cannot extend the page's life. A wait that runs out fails
  and names the conditions that never held. A ref in a wait becomes the
  snapshot's selector without the identity check an action makes, because
  waiting for an element to change or leave is the point.
- **Settling.** After `navigate`, `click`, `type`, `press`, `scroll`, `hover`,
  `select`, `drag`, `upload`, and `resize`, the Browser waits for the page's
  load and then for the document to stop changing for 250 ms, at most 2
  seconds in all, before it reads the page and answers. A page that never stops
  changing costs the cap and still answers.
- **Dialogs.** The agent can answer a page's dialog itself: accept it, dismiss
  it, or give the text for a prompt (maintainer request, 2026-11-12). A dialog
  the agent does not answer is answered by one fixed rule: an alert and
  a leave-page question are accepted; a confirm and a prompt are dismissed, so
  the page never gets an answer the agent did not give. Each dialog is
  reported in the next answer as `dialogs`, with its type, its message (at most
  512 characters), the answer, and `answeredBy` (`agent` or `rule`). The
  headless Browser applies this to every dialog; the desktop Browser applies it
  while an agent's action runs, and a dialog that opens while the person drives
  stays theirs. The desktop Browser leaves alone a page whose developer tools
  someone else attached.
  - **How the agent answers.** A dialog blocks its page, so none ever waits for
    a model turn: every dialog is answered the moment it opens. The agent
    states its answer in advance, as `dialog` on the acting call that raises
    the dialog: `{"action": "accept"}` or `{"action": "dismiss"}`, with `text`
    (at most 1,024 characters) for a prompt. The agent learns a dialog exists
    from the `dialogs` report of the call the rule answered, which changed
    nothing on the page, and repeats that call with its answer. The answer goes
    to the first dialog that one call raises; every later dialog, and every
    dialog of a later call, takes the rule. A read, a tab operation, and `stop`
    take no answer. The call's arguments and its `dialogs` report are the
    record on the tool row. A dialog that was already open for the person when
    an agent call starts still takes the rule.
  - **Prompt text and credentials.** Text for a prompt whose message asks for
    a credential (password, passcode, passphrase, one-time code, PIN, card,
    SSN, secret, token, or API key, the words that mark a credential field) is
    not typed: the rule dismisses the prompt and the report carries
    `textWithheld: "credential-protected"`. Declining such a prompt is allowed.
  - **Flows.** A saved flow keeps no dialog answer, so a replay's dialogs take
    the rule and a flow never stores prompt text.
- **A headless page's size.** A headless page reaches the person as a picture,
  so one they open from a Browser pane takes the pane's size at the moment it
  opens, within the plain sizes `resize` allows, and is read at full size. It
  keeps that size when the pane is resized afterwards. A page an agent opens
  is 1280 by 720, and the desktop app sizes its own view.
- **Viewport and device.** `resize` makes the agent's page look like another
  device. Each field changes only what it names, and `resize` with none of them
  restores the page's own size, touch, and color scheme together.
  - A `preset` names a whole device: `phone` (390 by 844, pixel ratio 3,
    mobile), `phone-landscape` (844 by 390, ratio 3, mobile), `tablet` (820 by
    1180, ratio 2, mobile), or `desktop` (1280 by 800, ratio 1, not mobile). A
    mobile preset also turns touch on, and `desktop` turns it off, unless the
    call sets `touch` too. A preset beside `width` or `height` is refused.
  - `width` and `height` together set a plain size of 320 to 3840 by 320 to
    2160 CSS pixels, with pixel ratio 1 and no mobile flag.
  - `touch` true makes the page a touch device: touch events, `pointer: coarse`,
    and `navigator.maxTouchPoints` above 0. A `click` on a touch page then
    reaches it as a tap (a touch start and end at the element's center) where
    the runtime can send one, and the page sees the touch events a finger
    sends. A page that tests `'ontouchstart' in window` once, as it loads,
    needs a navigation to see the change. `touch` false turns it off.
  - `colorScheme` is `light` or `dark`, which sets `prefers-color-scheme`, or
    `default`, which returns the page to the scheme it had before.
  - The answer's `emulation` says what the page now reports about itself,
    measured in the page: its width, height, pixel ratio, whether it is a touch
    device, and its color scheme.
  - It acts only on the agent's own page, the thread's Browser context, and
    on the tab in front when it runs: emulation belongs to that tab, a new tab
    starts without it, and a restore acts on the tab in front. The headless Browser sets that page's
    viewport, media, and touch through its protocol session. The desktop
    Browser uses the view's device emulation for the size, so the person's
    window and other contexts do not move or restyle, and the debugger protocol
    for touch and color scheme. Those protocol overrides last only while the
    debugger is attached, so the desktop Browser keeps its own attachment on a
    page while touch or a color scheme is emulated and lets it go on restore.
    A page whose developer tools someone else attached is left alone: touch and
    color scheme are refused there (`Browser automation control is already in
    use`), a size still applies. The person sees the page at the emulated size
    until it is restored. A paired device resizes and emulates as a local
    window does (maintainer decision, 2026-11-12; not built yet: today it
    cannot), and Plan
    access refuses it ([Plan access](#plan-access)).
- Rationale: emulation is optional fields on `resize` rather than a separate
  operation. The operation already means "change how the page is sized, and
  restore it", it keeps one restore that undoes everything, and the model learns
  no new verb; the fields stay narrow because each is a fixed host action with
  an enumerated value. Presets are a short fixed list, not free numbers, so the
  pixel ratio and mobile flag the agent can set are only those of a real device,
  and a size without a preset can never claim to be mobile. Touch on a mobile
  preset follows the device it names, because a phone without touch tests
  nothing. The answer reports what the page measures instead of echoing the
  request, so an emulation that did not take hold shows.
- Rationale: a dialog the agent does not answer gets a fixed rule instead of
  a question to the person, and dismissing a
  confirm is the answer that changes nothing. Bounding the viewport to common
  phone and desktop sizes keeps the page renderable at any size it reaches.

## Page lifetime

A Browser context is a live resource on this host, not a persistent owner or an
approval grant. Its existing `sessionTimeoutMs` is an idle interval: ten minutes
for an agent-opened page and five minutes for the person's own page in a stored
profile. A Private page the person opened at a window of this computer has none:
it stays until they close it (maintainer decision, 2026-12-27). Creation has
that same finite bound from its start; activation starts a fresh idle interval.
A late native creation is closed after timeout rather than made active.

- **Meaningful activity renews idle.** Terminal-grant operations use host-owned
  activity attribution independently of capture retention: an explicit terminal
  read renews idle without keeping a capture or extending a person's hold.
  An explicitly requested Browser operation
  renews the interval after authority, policy, revision/ref and credential
  checks, immediately before it reaches the runtime, and again when it finishes
  while the context is still live. Intentional agent reads, snapshots,
  screenshots, waits, tab operations, diagnostics and audits count, as navigation and
  input do. A runtime failure after true admission is still a recent attempt;
  a refusal, a held call or a call waiting in the queue is not activity.
- **The person's Private page stays.** Its cookies, history and typed text are
  kept nowhere else, so five quiet minutes threw away a page the person had only
  stopped looking at, and its live card left the window without a word. The host
  still checks the page's authority at the same interval and closes the page once
  its thread is archived or the grant ends; closing its tab, quitting and every
  other teardown below are unchanged. The cost is one live page of memory for as
  long as its tab is open. A page an agent, a routine, a paired device or a
  terminal grant opened keeps its idle interval, and so does a page in a stored
  profile, which opens again signed in.
- **The person's input counts.** Native keys and clicks, and the existing
  meaningful actions relayed through the pane, renew idle. An intentional
  screenshot taken by the person also counts. Moving the pointer, focus,
  key-up and ordinary scrolling do not. This does not change which person
  input invalidates the agent's refs.
- **Watching does not keep a page open.** Renderer inspection, preview pictures,
  dashboard listings and automatic polling never renew it. The toolbar names
  the page's idle interval, its separate person hold, or that it is open until
  the person closes it; it is not a countdown.
- **Active work can last longer than ten minutes.** There is no new
  creation-based cap that closes a page while meaningful authorized work
  continues. Each operation still revalidates authority. Without activity, the
  finite idle deadline aborts pending runtime calls and closes the context;
  a hung call, queued call, late answer or late input cannot extend or revive
  it. A timer that was already queued checks the latest deadline before expiry,
  and cannot restart a stopped context's scheduling.
- **A waiting question keeps its page.** An upload, download, script or
  site question about an open page has no expiry (maintainer decision,
  2026-11-13), and its page has no idle deadline while the question waits, so
  a later answer still finds the page. When the question ends, by an answer, the call or turn stopping,
  the thread's archive, the window's revocation or the host stopping, the
  page returns to a finite deadline (two minutes of grace, or its ordinary
  idle deadline if later). The staged upload copies and the held download
  file are deleted on any outcome but approval. Every question about an open
  page, its site approval, a script, a sign-in, an upload or a download, also
  ends when its page closes or is stopped, in Work, Code and a terminal's
  Browser grant alike, so the turn goes on and a question that waits holds
  nothing after it is withdrawn. The first navigate's site approval has no
  page yet, so only its call or turn ends it.
- **Handoffs have their own phase bounds.** A sign-in card has no expiry
  ([Asking the person to sign in](#asking-the-person-to-sign-in)), and its page
  has no deadline and holds no expiry timer while the card waits: the card is
  the wait, and a page that closed under it would leave the person a card
  with nothing to sign in to. The card ends, and the page returns to a finite
  deadline, when the person answers, the turn stops, the thread is archived,
  the window's authority is revoked, the page is closed or stopped, or the
  host stops. A take-over's page is
  retained for eleven minutes from the hold, and take-over
  input renews that eleven-minute hold, with the existing one-minute scheduling
  throttle. Answering the card or handing back replaces the hold with two
  minutes of grace, taking the later of that grace and the ordinary idle
  deadline. The release control alone does not grant a fresh normal interval;
  subsequent admitted work or person input does. Waiting agent calls and
  passive handoff polling never extend it.
- **Closing and recovery keep their authority.** Stop, revocation, window/host
  close and process death keep their existing teardown behavior. Expiry is
  recoverable only by an explicit newly authorized navigation; it never
  silently opens a page or changes profile. A stored profile may keep its site
  data, but an expired context, refs and controller binding do not survive.
  Routine, child, terminal-grant, paired-device and profile restrictions remain
  unchanged; activity adds no persistent owner, sign-in right or new grant.

Rationale: applying the existing interval to actual work fixes creation-based
expiry without turning renderer observation into a keepalive or inventing a new
absolute limit that would interrupt an active task again. Activity stays in
host memory; no cookies, account inventory or persistent activity journal is
needed.

## Asking the person to sign in

- `sign-in` (with an optional `reason`, at most 300 characters) hands the open
  page to the person when it needs an account. It needs a page open already, in
  the desktop app's own Browser: a headless page reaches a window only as a
  live view, and typing into its password field is refused like any other
  relayed typing, so there it is refused (`sign-in-needs-the-app-browser`).
- The person sees a card in the thread: "The agent asks you to sign in on
  example.com", the reason, and **Continue** and **Cancel**. Work shows it with
  the thread's Browser approvals and Code with the Browser requests in its
  thread; both are the same host approval, never remembered, and it waits until
  the person answers it, as every ask does under
  [Unattended work](approvals.md#guardrail-levels-and-strict) (maintainer
  request, 2026-11-12; built). It is cancelled, never answered for the person,
  when the turn stops, the thread is archived, the window's authority is
  revoked, or the host stops. Not built yet: the pending-requests read (Needs
  you) does not list it; it waits as the card in its thread.
- The page is marked as waiting for the person. Every window showing the thread
  brings its Browser forward once, through the thread's activity preview, and
  the agent tool holds every other agent Browser call on the page until the
  card is answered (`browser-waiting-for-person`); `stop` still works.
  The hold is checked again right before an action runs, so a call that was
  already waiting on an approval when the hand-off began does not act either.
  One hand-off at a time per page.
- The page outlives the hand-off under the finite phase windows described in
  [Page lifetime](#page-lifetime): for as long as the card waits, then the later
  of its ordinary idle deadline and two minutes after the card is answered so
  the agent can read it.
- The person signs in manually or explicitly approves a selected 1Password
  binding and reviewed login form. Ordinary agent typing into credential
  fields still refuses. Brokered filling keeps values in host custody and
  holds agent actions/observations during private read, fill and submit;
  overlapping observations cannot publish after release. The website's own
  code can retain or reflect input, so later page content may disclose it.
- On **Continue** the agent gets a fresh snapshot of whatever page the person
  left. If that site is unapproved, the refusal says plainly that the person
  left the page on an unapproved site after Continue; it reads nothing there
  and does not widen the original origin approval. **Cancel** ends the hand-off with `browser-sign-in-denied`, and the turn
  stopping, the thread's archive, or the window's revocation with
  `browser-sign-in-cancelled`, and the page is the agent's again.
- Refused before anyone is asked on a routine's or a subagent's turn and for a
  CLI in a thread terminal (`sign-in-needs-a-person`): nobody there can sign
  in. A person-paired device's turn is offered the sign-in, and the person
  signs in from that device or at the computer (maintainer decision, 2026-11-12;
  built under [A paired device holds the page](#a-paired-device-holds-the-page);
  a roster-only or restricted device's turn keeps `sign-in-needs-this-computer`).
- While a native page is held for sign-in or take-over, **Login permission**
  lists the saved logins 1Password keeps for the page's exact HTTPS origin
  and port, by title, vault and account, and lets the person review one. The
  host lists each signed-in account's Login items once and keeps only the ids
  and names of items whose saved websites include that origin: never a field,
  a value, a reference, a user name, another saved website, or anything about
  items saved for other sites. At most 20 are listed, with a mark when more
  exist, and only while the store is linked and unlocked; a locked or
  unlinked store is refused as such. A window may instead type the item's
  three immutable ids. Outside Strict (maintainer decision, 2026-12-09),
  picking a matching login (or opening the dialog when one matches and no grant
  exists yet) inspects the active top-frame form immediately and offers one
  reviewed **Fill login** action (naming the exact HTTPS origin and port, top
  frame, profile, scope defaulting to this thread and page, selected fields,
  and submission/return sites) that stages and revalidates before saving the
  eight-hour permission and filling under observation exclusion (revoking the
  grant if commit does not complete), followed by **Submit sign-in form** (or
  **Allow without filling** when no password form is visible yet). Under
  Strict, the streamlined shortcut is refused (`unsupported`, dropping cleanly
  to multi-step controls if toggled mid-flow) and the separate item review
  (**Allow selected item**), form review (**Review login form**), **Fill
  selected fields**, and **Submit sign-in form** actions remain unchanged.
  **Revoke permission** removes any saved grant. Saving permission records no
  authentication result and grants no iframe or script access. Filled/authentication-required outcomes do not mean signed-in.
  MFA, CAPTCHA and ambiguous forms remain manual; a
  [passkey](browser-profiles.md#passkeys) is finished by the person at the
  macOS prompt. Cancellation before
  native commit prevents it; after start, the receipt states possible/completed
  effect, not undo. Exact approved SSO hops keep the same task/profile with a
  bounded top-frame/view-only admission, without widening agent origins. Its
  reference-only host-session/eight-hour lifecycle and per-use validation
  follow [the credential boundary](credentials.md#linked-secret-stores).

- Rationale: the handoff keeps credential resolution outside the agent and
  holds its page access during use. The person checks what the site shows
  before continuing because site code may reflect credentials. The page keeps its profile; a Private page's sign-in lasts as
  long as the page, and a Project or Personal page keeps it for the next page
  in that profile ([Browser profiles](browser-profiles.md#profiles)).

## Person and agent together

The page is the person's as much as the agent's. Neither takes it from the
other without saying so, and the server, not the pane, decides.

### Recurring download manifests

Settings › Browser › Automation permissions › Download permission… lets a local person review a
separate file permission for one enabled local Work/Code routine, its current
definition/model/authority, stored Browser profile, exact requesting-page HTTPS
origin and complete allowed source-origin set. Account access remains a
separate permission, and the local host's download switch must stay on.
The routine must explicitly name its `downloadPermissionId`; neither a parent
nor an account permission lends file authority. Ordinary turns, children,
terminals, paired clients and Plan gain no recurring download permission.
The eligible routine's tool schema explains discovery: a `download-save` call
without that id lists only this routine and current profile's reviewed manifests,
including their ids, source/page origins, destination, types, remaining quotas
and expiry. It saves nothing and consumes neither the held file nor quota.
The agent selects a matching reviewed scope and retries the save with that
returned `permissionId` as `downloadPermissionId`. The person need not copy an
id from Settings. No match means a local person must review a new manifest;
discovery never creates or broadens a grant.

Review names one current approved main or extra Project folder, an existing
relative directory, allowed sniffed file types, total count and byte limits
(at most 100 files and 250 MiB), and expiry (seven days by default, at most
30 days). Each file remains capped at 25 MiB. The complete native download
receipt must attest every redirect origin as an exact member of the reviewed
set; absent, unsafe, headless or foreign-origin receipts refuse. The page's
origin never substitutes for source proof. Paths, queries and fragments are
not retained as source metadata.

The host pins the approved root and reviewed directory identities independently.
It resolves no agent-supplied root and falls back to no checkout. Changed or
linked directories, expired/revoked permission, changed routine/model/authority,
cleared profiles and unsupported writers refuse. The final source/type/current
checks and synchronous journal-before-dispatch quota reservation follow complete
byte reads and directory proofs. Concurrent saves share the remaining quota;
uncertain effects are not refunded. A held download id is consumed before any
await, so a retry cannot dispatch that same held file a second time. Native
creation remains exclusive and never overwrites an existing file.

A selected save returns its opaque approved-folder id, path-free label and
explicit `selected-root` path base. Its path is relative to that selected root,
not the thread checkout. A distinct selected-save journal event preserves the
ordinary workspace receipt unchanged. Grant/use audit keeps no bytes or
absolute roots; it is erased with the Project. A host restart restores no
permission. Revocation/expiry interrupts pending uses and closes affected
contexts; a file already dispatched may have been saved and must be inspected
before retrying. The journal reports actual owning threads, never a temporary
routine execution id as their data owner. This is implementation scope, not
packaged, personal-account or cross-platform acceptance evidence.

### The person's input is kept

- On the desktop Browser, the person's keys and clicks reach the page while the
  agent acts. Nothing is dropped, and nothing in the page is held back. The
  agent's own input comes through the debugger and never through the person's
  input path, so the two are told apart by how they arrive. A pointer moving
  over the page, a key coming up, and a scroll are not the person using it.
- On the headless Browser, the person acts only through the pane's relayed
  actions; one that changes what the page shows or holds (navigate, click, type,
  press, hover, choose, drag, a tab change) counts the same way. A screenshot,
  scroll, or read does not.
- **Person input drops the agent's refs.** The desktop Browser tells the server
  which pages the person used. The server drops the snapshot's refs as a
  navigation does, and notes that the person used the page.
- **The agent is told once.** The next answer to an agent Browser call carries
  one line, `note`: "The person used the page since you last looked. Take a
  fresh snapshot before acting." It is said once per stretch of the person's
  input, on whatever the call answers, a refusal included.
- **An agent action never overwrites what the person is typing.** The action in
  flight when the person started finishes. After the person's input, the next
  agent action that clicks, types, presses a key, hovers, chooses, drags, or
  uploads is refused as `stale` and does not run, whether it names a ref or a
  selector, until the agent has taken a snapshot (a `snapshot` operation or an
  `include` of one). Reading, waiting, scrolling, screenshots, diagnostics,
  audits, tab listing, and navigating still run. A snapshot that was already in flight when
  the person typed does not clear it: it began before their input.
- The desktop Browser enforces the same rule at its own action boundary, where
  the person's key is known the moment it lands, not a poll later: it refuses an
  agent key or click as `stale` until the agent has read the page since.
- Rationale: refusing only a ref would leave a selector, a bare `press`, and a
  `type` into the focused field free to land in a field the person is typing
  in, so the narrowest rule that protects their text refuses every action that
  sends a key or a click until the agent has read the page again. Refusing
  costs the agent one snapshot; overwriting costs the person their text. The
  in-flight action finishes because it cannot be taken back without leaving the
  page half changed.

### Take over and Hand back

- While a page is open, the Browser pane's toolbar carries **Take over** as an icon
  button after the address field (in the More menu when the trailing icons do not fit), on the desktop and the headless Browser alike. One click
  gives that page to the person: the sign-in hold, under another name
  (`waitingForPerson` is `take-over`), not a second mechanism. The status icon then reads "You have the page" and the toolbar shows **Hand back**
  in place of Take over. Hand back releases the hold.
- The agent takes the page back (maintainer decision, 2026-11-17; before,
  its calls waited until the person handed the page back). The agent tool's
  next call ends the hold as **Hand back** would and runs, and the person can
  take the page over again at any time; the button's tooltip says so. The
  check runs again inside the page's action queue, after a call is dequeued,
  so a call that was waiting behind another action when the person took over
  takes the page back there. The tool takes it back before it checks the call,
  so a call it then refuses still ends the hold. What follows is the same as
  after Hand back (below).
- Not taken back: the agent's own sign-in ask, a page a paired owner device
  controls, and a caller that is not the agent tool (a terminal CLI under a
  grant, a saved flow's steps, whether the agent replays it with `flow-run`
  or the person runs it after review). A call from one of these while the page is held is refused with
  `browser-person-took-over` and a message saying the person took over and
  that it should say it is waiting rather than retry. `stop` still works and
  ends the page and the hold with it.
- The person's own relayed actions are not held: on the headless Browser they
  are how the person drives the page. Every one counts as the person using it.
- After **Hand back**, the first agent call that would click, type, press,
  hover, choose, drag, or upload is not run: it is answered with a fresh
  snapshot, the way **Continue** answers a sign-in, with a `note` saying the
  person handed the page back and the call did not run. A `steps` batch
  stops at that step and answers with the snapshot and the note, so later steps,
  planned against the old page, do not run. Other calls run as
  they would and carry the ordinary note that the person used the page. The
  agent's refs are good again from that snapshot.
- One hold at a time per page: while the agent's sign-in ask is open, Take over
  is refused, and Hand back never ends a sign-in; only its card does. A second
  Take over is the same one. The page stays open while the person holds it, and
  for as long as they keep using it; with no input for 11 minutes it ends like
  any page whose session ran out.
- Taking over changes no authority. It pauses the agent until its next call
  and adds nothing for anyone to do on the page, so it is not journaled, as the
  sign-in hold is not.
- **Who may.** Take over and Hand back are the person's, from a window of this
  computer or a person-paired device that can see the thread, through
  `/api/browser/contexts/take-over` and `/api/browser/contexts/hand-back`. The
  route checks the window's capability or the device's `person-paired-device`
  standing and its authority over the thread; the service refuses a routine's
  window, a roster-only or restricted device (`remote-control-not-person`), and
  a page that is not there, in another window, or whose authority ended. A
  routine, a subagent, and a terminal CLI never reach it: it is not an
  operation of the agent tool. See
  [A paired device holds the page](#a-paired-device-holds-the-page).

### A paired device holds the page

Built (maintainer request, 2026-11-18; headless pages, the wait for the
agent's step and the bounds below, 2026-12-07). A device the host's own
person paired takes over a page of the desktop's native Browser or the
headless Browser, drives it,
and hands it back as a window of this computer does; it answers a `sign-in`
card from that device; it opens and acts on profile pages
([Browser profiles: what a device sees](browser-profiles.md#what-a-paired-device-sees-of-a-signed-in-page));
and it saves, reviews and runs flows. The former separate enrolled-owner
control path was removed with this build.

- **Who.** Only a principal the gateway marks `person-paired-device` (the
  device's registration says `user-approved`; `GET /api/remote/auth/device`
  answers `actsAsHostPerson`). A device the hub's roster introduced, an owner
  device on a roster-only host, an agent grant's session (a grant never
  carries the host Browser; [Agent access](agent-access.md)), a routine, a
  subagent, a terminal CLI and a caller with no session are refused
  `remote-control-not-person` (403) before any page is touched. The route,
  not the client, decides. This holds with Strict off: it protects the hard
  line that a phone or web client never exceeds what the person allowed on
  the host, and a device below Full was allowed less than the page's
  controls.
- **One page, one lease.** Take over from a device opens a lease bound to the
  thread, the Browser context, the tab, the top document, the profile, the
  page's origin policy version and the device's id, session and credential
  generation. It is the same sign-in hold (`waitingForPerson` is `take-over`),
  not a second mechanism. One controller holds a page at a time: a second
  device's take-over is refused `browser-page-held-elsewhere`, and the device
  that holds it may hold no other page on the host. A host has no cap on how
  many pages devices hold at once. A lease never reaches another tab, another
  thread's page, a Chat page or a dedicated page; a tab the page opens is
  offered to the device as a new take-over, not added to the lease.
- **A take-over waits for the agent's step.** Take over asked while the
  agent's action runs on the page is not refused: the page is reserved at
  once, the agent's next call is refused as for a held page, and the lease
  starts when the running action ends. A device that goes away while it waits
  gives the page back to the agent. The device says it is taking over after
  the agent's current step.
- **Local input wins.** A key, click or scroll at this computer ends the
  device's lease at the native boundary (**Reclaim locally**, as for the owner
  path), and the hold stays the person's at the window. On a headless page,
  which has no local input of its own, a relayed action from a window of this
  computer ends the lease `reclaimed-locally` and then runs. Another device
  the person paired at Full takes the page over the same way: its relayed
  action ends the lease `taken-over`, the holding device says "Another of your
  devices took over the page", and the action runs (maintainer decision,
  2026-12-09). Both devices are the person, so no hard line is involved and
  nothing is refused. Any other device's relayed action (one paired below
  Full, or a hub-introduced device) is refused while the hold lasts, and the
  holder keeps the page: the route tells the service whether the device is
  the host's person. That refusal holds with Strict off, since a phone or web
  client never exceeds what the person allowed on the host. The toolbar there
  names the device holding the page ("Held from" and the device's name).
- **The agent stays paused while the lease is live.** The agent tool's next
  call does not take the page back from a live lease, unlike a window's
  take-over (2026-11-17 rule); it is refused `browser-person-took-over`, as
  for a page a paired owner device controls. When the lease ends without
  Hand back (the device went away, below), the hold becomes an ordinary
  take-over, which the agent's next call takes back as it would from a
  window. Hand back from the device answers the agent's next acting call with
  a fresh snapshot and the hand-back note, exactly as at a window.
- **Input path.** The device sends a closed set of input events and the host
  dispatches them through the debugger, attributed to the lease, never to the
  agent, using only debugger commands that do not pass through the desktop's
  local input gate (`before-mouse-event` and `before-input-event`, which
  reclaim the page): `Input.dispatchTouchEvent`,
  `Input.synthesizeScrollGesture` with a touch source,
  `Input.dispatchKeyEvent`, `Input.insertText` and `Input.imeSetComposition`,
  the set the owner path already uses. No device event is dispatched as a
  mouse event, by the debugger (`Input.dispatchMouseEvent`, which the
  supported Electron runtime also reports through `before-mouse-event`) or by
  native injection. Every event that reaches the local gate during a lease is
  therefore the person at the Mac, and reclaims. A headless page takes the
  same commands on a debugger session of its own.
  - Pointer: touch `tap`, `long-press`, and `drag` (start, moves, end), with
    coordinates in the frame the device was shown; a paired browser with a
    mouse sends its clicks and drags as these. `scroll` carries deltas and is
    dispatched as a touch scroll gesture on the desktop app's page and as a
    wheel scroll gesture on a headless page: on hosted CI's Linux runner the
    headless Browser finished a touch gesture without scrolling the page, and
    a headless page has no `before-mouse-event` gate to trip.
  - Not offered: hover, a right or middle button and mouse-precise text
    selection, which only mouse events produce. A page that needs one shows
    "Finish this on the computer" on the device rather than falling back to
    mouse dispatch.
  - Keys: `down` and `up` with the DOM `key` and `code` and modifiers, the
    host's own shortcuts (quit, close window, devtools, the address bar) never
    included.
  - Text: a committed string of at most 256 characters, and IME composition
    `start`, `update` (at most 256 characters) and `commit`, so a phone's
    keyboard, dictation and CJK input work.
  - No URL, selector, script, protocol, clipboard read, file path, profile or
    credential-broker operation travels on this path. Navigating by address
    keeps its own route and its navigation guards, which refuse a redirect to
    an unapproved site for a device.
- **Coordinates never land on the wrong page.** Every pointer event names the
  frame it was aimed at. An event aimed at a frame older than the page's last
  navigation, tab change or viewport change is dropped and answered
  `stale-frame`, so a tap meant for one page never lands on the next.
- **Frames back.** The host sends JPEG frames of that one tab at the page's
  own size, at most 7680 by 4320 and 16 MiB each, at most 30 a second, fewer
  when the device reads them slowly (a frame the device has not read is
  replaced, never queued). These are resource bounds on one stream, not
  limits on the person: the largest frame a decoder takes in one piece, the
  largest message the stream carries, and the screen's own rate, and they
  apply with Strict off. A headless page's picture is taken at most once a
  frame and shared by the lease and every watcher of the page. Frames are person-only and volatile: they never enter agent
  observations, captures, artifacts, the journal, an export or a log, and a
  client keeps none beyond the one it shows. The phone hides the frame when
  it goes to the background, so the app switcher's snapshot holds none.
  Frames are withheld (a `withheld` status with a reason, the last frame
  blanked) while brokered fill or a bounded page script holds the page's
  private custody, while a native permission or authentication prompt is
  over the page, and while the tab shows a page outside the lease's document.
- **Watching a headless page.** The Browser pane of a window that may see the
  thread, and a device the person paired, show the thread's headless page live
  while the pane is visible, without taking it over. A pane's watch is of the
  page it shows and never another of the thread's pages; a page a tab opened
  for itself is not watched, and its pane shows the still picture, read again
  as the pane reads the page. A watch holds nothing: it
  is not an agent action, the agent keeps acting, and any number of windows and
  devices watch the one shared picture alongside a lease. It reads the same
  frames as a hold under the same frame rules, withheld while a page script
  holds the page and, under Strict, while the page shows a credential field,
  checked before and again after each picture is taken; a picture is sent
  only of the document both checks saw;
  outside Strict a watcher sees what the window shows. When the watch is
  refused or drops, the pane shows its still picture and tries again shortly.
  A native page is on screen at the window already and is not watched. A
  device below Full, a hub-roster device, an agent grant and a caller with no
  session are refused `remote-control-not-person`, with Strict off too: a
  phone or web client never exceeds what the person allowed on the host.
- **Clipboard.** The host's clipboard is the person's at this computer and
  never reaches a device: a copy in the page stays on the host, and no device
  request reads it. A paste on the device is the device's own clipboard,
  read by the client only on the person's paste gesture and sent as a `text`
  event. Rejected: synchronizing the two clipboards, which would hand
  whatever the person at the Mac last copied (often a password) to every
  holder of a lease.
- **File choosers.** A file input the page opens during a lease is
  intercepted (`Page.setInterceptFileChooserDialog`); the device chooses a
  file of its own, sent in a bounded upload (the 10 MiB attachment budget),
  staged in host-private temporary storage and handed to that one chooser,
  then deleted. The host's native picker never opens for a device and no host
  path is accepted. The page's ordinary upload permission still applies;
  downloads follow the existing download permission, which a lease does not
  change.
- **Typed secrets stay out of reach.** Input events are never journaled,
  logged or kept: the gateway records the route and body size only, and the
  host drops each event once dispatched. The agent cannot read them: it is
  paused for the whole lease, its fixed readers never return a password or
  one-time-code value afterwards, and a screenshot of a frame holding one is
  still withheld from it. The page's own code may keep or reflect what was
  typed; that residual is the same as at a window.
- **Credentials.** Octant's Browser offers no saved-password autofill of its
  own, so nothing autofills into a frame. Brokered 1Password fill is the
  person's act, and a device that acts as the person (paired at Full, or an
  owner device the host honors) starts it on the native page it holds as a
  window does (maintainer decision, 2026-12-01); a headless page has no
  brokered fill, held or not: `/api/browser/credential-use`
  answers it for the list of saved logins, **Login permission**, revoke,
  **Review login form**, **Fill selected fields** and **Submit sign-in
  form**. The paired browser shows the window's dialog with the list in place
  of typed ids; the phone shows **Sign in with a saved login** on the held
  page. The route checks that this device's session holds the lease on that
  page; a device paired below Full, any other hub member, an agent grant and
  a device that does not hold the page are refused before anything runs.
  - A device's review and fill plan are bound to its device id, session and
    credential generation, as a flow review is: a review made in one session
    is not allowed from another, and a revoked or re-paired device's pending
    ones match nothing. The permission itself keeps the window's rules
    (memory only, eight hours, this site, profile and scope).
  - A device is shown only the page's own site among the item's saved
    websites; the host keeps and checks the whole record. Values stay in host
    custody and the host types them into the page; frames are withheld from
    the start of private custody until it is released, so a filled value is
    never captured in a frame before the page masks it.
  - The journal records the same `browser-credential.*` events as at a
    window, with the device as the envelope actor and its scope id in
    `windowId`.
  - Linking, unlocking or changing a secret store stays an act at the
    machine; `/api/secret-stores/*` and the secret card's store browse stay
    window-only.
- **Private pages.** A Private page takes the same lease under the same
  navigation guards as a window; its sign-in lasts as long as the page.
- **`sign-in` from a device.** A device's turn may ask for a sign-in: the card
  waits in the thread for any window or device that can see it, and
  **Sign in here** on the device opens a lease on the held page. **Continue**
  and **Cancel** answer the card from the device as from a window. The
  `sign-in-needs-this-computer` refusal is retired for a person-paired device;
  a roster device's turn keeps it.
- **Flows.** Saving, reviewing, running and deleting a flow work from a
  device through `/api/browser/flows`: the host-issued review id binds the
  device's id, session and credential generation in place of the window, and
  a changed session or a revoked device ends the review. A flow's steps never
  run while a lease holds the page.
- **End on disconnect.** The lease lives only while the device's frame stream
  is open. It ends on Hand back, when the stream closes and does not reopen
  within 30 seconds, when the device is revoked or its session ends (at once,
  before another event is dispatched), when the thread is archived or the
  page stops, and at host restart, which restores no lease. A lease with no
  input has no idle end. An event already sent may have acted and is never
  retried.
- **Request shape.** At most 60 events a request and one frame stream per
  lease. There is no input rate cap of its own; a lease's requests share the
  device's ordinary request budget.
- **Journal.** Taking over from a device is journaled, unlike at a window,
  because every remote change names its principal: `browser.remote-hold-started@1`
  and `browser.remote-hold-ended@1` on the thread's Browser aggregate, with the
  envelope actor `remote-device` and the device id, and a payload of the
  context, tab, profile kind, the origin at start, the end reason (`handed-back`,
  `reclaimed-locally`, `disconnected`, `revoked`, `page-ended`, `agent-sign-in`)
  and counts of events and frames. No typed value, key, coordinate, frame or
  address after the first is recorded. Thread purge removes them.

**Wire contract.** A schema-only module `@octant/contracts/paired-browser-control`
replaces the former owner control contract:

- `PairedBrowserTarget`: thread, context, tab, document version and profile
  kind, taken from what the device's Browser pane already lists.
- `PairedBrowserRequest`: `take-over` (target), `hand-back` and `release`
  (lease id), `input` (lease id, a strictly increasing sequence number, and
  1 to 60 `PairedBrowserInput` events), and `file-choice` (lease id, chooser
  id, upload id).
- `PairedBrowserInput`: the closed touch, scroll, key, text and composition
  union above, each touch and scroll event carrying its frame id.
- `PairedBrowserStreamEvent`, one NDJSON line each: `frame` (frame id,
  document version, viewport, device pixel ratio, JPEG as base64), `withheld`
  (reason), `file-chooser` (chooser id, accepted types, multiple),
  `reclaimed-locally`, and `ended` (reason).
- `PairedBrowserResponse`: `held` (lease id, expiry), `input` (last accepted
  sequence, effect `none`, `possible` or `completed`), `released`, and
  `refused` with a closed reason list (`remote-control-not-person`,
  `browser-page-held-elsewhere`, `stale-frame`, `lease-ended`,
  `rate-limited`, `page-not-here`, `authority-ended`).

**Transport.** The private listener's existing signed device session carries
it, with no new listener and no WebSocket: the phone uses no upgraded
connection and the listener upgrades only its relay route. Take over and
Hand back reuse `/api/browser/contexts/take-over` and `/hand-back`, which the
gateway then admits for a person-paired device; input is `POST
/api/browser/remote-control/input`; frames and status are one long-lived NDJSON
response from `POST /api/browser/remote-control/stream`, the shape the phone's
Chat subscription already streams over its pinned connection; a chooser's
file goes through `POST /api/browser/remote-control/file`. A duplicate or
out-of-order sequence number is refused, so a retried request never types
twice.

- Rationale: the supported Electron runtime reports a debugger mouse event
  through `before-mouse-event` exactly as it reports the person's own mouse,
  and the desktop reclaims the page on that event, so mouse dispatch would end
  the device's lease on its own first click. Touch, scroll-gesture, key and
  text dispatch do not reach that gate (the owner path relies on this and its
  tests model it), so restricting the device to them keeps the gate's rule
  simple: anything it sees during a lease is local. Verification for the build
  includes a desktop test that each dispatched device event leaves the lease
  live and that a local mouse or key event still reclaims. Rejected: tagging
  or suppressing the gate for mouse events Octant dispatched itself, because
  Electron's event carries no origin marker, and suppressing the gate while a
  dispatch is in flight would also swallow a genuine local click landing in
  that window, losing the reclaim that protects the person at the Mac. Ending a lease
  without handing back keeps the hold the person's, because a lost
  connection is not a decision to give the agent the page; turning it into an
  ordinary take-over then keeps the 2026-11-17 rule that the agent takes the
  page back, so a phone left in a pocket cannot stall a thread for longer than
  the page's idle window. Journaling a device's hold, where a window's is not,
  costs two events and gives the person a record of which device drove a
  signed-in page.
- Rejected: streaming the page's DOM or accessibility tree to the device and
  replaying it there, which would ship the page's scripts' data and hidden
  fields to the device and diverge from what the page shows; a remote desktop
  of the whole window, which would show other tabs and the host's chrome; a
  WebSocket channel, which the phone does not use and the listener does not
  upgrade; and widening the owner path's 60-second, per-input unlock to
  person-paired devices, which the 2026-11-13 decision removed from the
  product routes.
- The former separate enrolled-owner control path was removed with this build.

## Diagnostics

- `diagnostics` returns what the page reported: console errors, requests that
  never completed (`failedRequests`), and responses with a 4xx or 5xx status
  (`httpErrors`: address, method, and status). `warnings: true` adds console
  warnings.
- No body and no header of any request or response is read or kept. Both
  Browsers redact a reported address: no user or password, no fragment, and a
  query value whose name suggests a secret (token, key, code, password) reads
  `redacted`.
- The cursor counts every kind, warnings included, so a read with warnings
  after a cursor from a read without them starts after warnings it did not
  return; read with `warnings: true` throughout to follow them.
- Every entry carries a number, counted per page context across all kinds, and
  each answer carries `diagnosticsCursor`, the last number it covers. Passing
  it as `since` returns only what came after. A read clears nothing, so the
  agent and any other reader never take entries from each other.
- At most 32 entries of each kind are kept, the oldest dropped first, each at
  most 2 KiB of text. Diagnostics stay on this computer: no telemetry.
- Rationale: a read that cleared made the second reader see nothing, and a
  cursor answers the agent's real question, "what happened since I last
  looked", without that.

## Page audits

`audit` checks the open page the way a developer does while building it:
`{"operation":"audit","kind":"accessibility"}` or `"kind":"performance"`.

- **A read.** An audit reads the page in front and never navigates, reloads,
  or changes it; it takes no other argument, so no option can make it act. It
  is admitted exactly where `diagnostics` is: the thread's authority, the
  model binding, the origin approval, the person's hold, and Plan, which
  admits it as it admits every read of the open page
  ([Plan access](#plan-access)). It may be a
  step of a batch, a flow does not store it, and its answer carries no
  `changed` line. The page's address and title come back with it, so a
  snapshot's refs stay good. Like every read, it marks the thread as having
  read outside content, and its result stays on this computer: no telemetry,
  no upload.
- **The same reader in both Browsers.** The checks run in the shared page
  reader (`readBrowserPage`), in the desktop Browser's isolated world and in
  the headless page, and the server shapes what it read, so both Browsers
  answer with the same rules, words, bounds, and redaction. A Browser that
  cannot audit (an older desktop app) refuses with `unavailable` ("This
  Browser cannot audit pages."), never an empty result that would read as a
  clean page.
- **Scope.** The top document and its open shadow roots. Frames are not
  audited; the answer counts them in `framesNotAudited`.

### Accessibility

- Each finding has a `rule`, a `severity` (`serious` or `moderate`), the
  host's own `message` (with the WCAG criterion), and the element: its `ref`
  when the latest snapshot of this page gave it one, otherwise its `selector`
  (left out when longer than 256 characters rather than shortened into
  another), with its role and accessible name as the snapshot names them, or
  its first 80 characters of text when it has no role. No field value is
  read, so a credential field is named, never valued.
- The rules:

  | Rule                | Finds                                                                                                                     |
  | ------------------- | ------------------------------------------------------------------------------------------------------------------------- |
  | `image-alt`         | An image, image button, or `role="img"` with no text alternative; `alt=""` is decorative and passes                       |
  | `button-name`       | A button with no accessible name                                                                                          |
  | `link-name`         | A link with no accessible name                                                                                            |
  | `field-name`        | A form field or custom field role with no label, `aria-label`, `aria-labelledby`, title, or placeholder                   |
  | `document-title`    | A page with no title                                                                                                      |
  | `document-lang`     | An `<html>` with no `lang`                                                                                                |
  | `heading-order`     | A heading more than one level below the heading before it                                                                 |
  | `duplicate-id-aria` | An id used more than once in its root when a label or an aria attribute points at it                                      |
  | `color-contrast`    | Text under 4.5:1, or 3:1 for large text (24 px, or 18.66 px bold), over a background it can know                          |
  | `focusable-hidden`  | An element in the tab order inside `aria-hidden="true"`                                                                   |
  | `target-size`       | A touch target under 24 by 24 CSS pixels whose 24 px circle reaches another target, only while the page is a touch device |

- A name counts from every source a browser uses that the reader can see:
  `aria-labelledby`, `aria-label`, labels, title, placeholder, the default
  name of a submit or reset button, the text of the content, alt text and
  labels of descendants, an SVG's title, and CSS-generated text. Content that
  is not drawn (`hidden`, `display: none`, `visibility: hidden`) or is
  `aria-hidden` names nothing, so `<button><span hidden>Save</span></button>`
  is unnamed; a label or `aria-labelledby` target that is itself hidden still
  names, as browsers name from it. A finding is made only when every source
  is empty, so the rule errs toward silence.
- Elements not drawn, and elements hidden from assistive technology
  (`aria-hidden`, or inside an `inert` subtree), are not checked for names,
  heading order, or target size. Inline links in a sentence and browser-drawn checkboxes
  and radios are exempt from target size, as WCAG 2.5.8 exempts them.
- Contrast is judged only where the colours are known: solid background
  colours composited up the element's ancestors onto the white page. Text over
  a background image or gradient, with a text shadow, inside a positioned
  element with no background of its own, on a dark page canvas, or with
  colours in a space other than sRGB is counted in `contrastNotMeasured` and
  not judged. So is text under a filter, blend mode, or partial opacity on
  itself or on any ancestor, even when its own background is opaque: the
  effect changes text and background together.
  Disabled controls are exempt.
- `target-size` runs only while the page reports a coarse pointer; otherwise
  `notRun` names it with how to run it (`resize` with `preset` `phone` or
  `touch` true).
- **Bounds.** The reader reads at most 6,000 elements, in tree order, and
  every rule looks only at those: an id or reference past the bound is not
  read, so `duplicate-id-aria` counts holders among the elements read. At most 10 findings per
  rule and 25 in all are listed, serious rules first; `found` counts every
  rule's findings, listed or not, and `truncated` says when more exist or the
  page was larger than the reader reads.

### Performance

- **What is measured.** The browser's own record of the load that made this
  document: the navigation timing (`domContentLoadedMs`, `loadMs`, the type),
  first contentful paint, the largest contentful paint and the element it
  drew (by ref or selector, and its resource's address), layout shifts, long
  tasks, and the resources the page fetched, all read through `buffered`
  performance observers by fixed code; nothing is installed in the page. The
  answer's `documentAgeMs` says how long ago that load began.
- **Vitals.** `ttfb`, `fcp`, `lcp`, `cls` (the largest burst of shifts: less
  than a second apart, at most five seconds, shifts after input left out), and
  `tbt` (each long task after first contentful paint, past its first 50 ms,
  up to the audit). Each is rated `good`, `needs-improvement`, or `poor`:

  | Metric | Good up to | Poor above |
  | ------ | ---------- | ---------- |
  | TTFB   | 800 ms     | 1,800 ms   |
  | FCP    | 1,800 ms   | 3,000 ms   |
  | LCP    | 2,500 ms   | 4,000 ms   |
  | CLS    | 0.1        | 0.25       |
  | TBT    | 200 ms     | 600 ms     |

- **Requests.** The count and transfer size of the document and every
  resource, by type (`document`, `script`, `stylesheet`, `image`, `font`,
  `fetch`, `media`, `other`), and the five largest by transfer size. A
  resource's address is redacted exactly as diagnostics redacts one (no user
  or password, no fragment, a secret-named query value reads `redacted`) and
  capped at 1,024 characters. A cache hit, or a resource from another origin
  that does not allow timing, transfers 0 bytes as the browser reports it.
  Chromium keeps 250 resource entries; a list that full says `listFull`.
- **The page now.** Live DOM nodes, script heap in use, and event listeners,
  read with the debugging protocol's `Performance.getMetrics`, which the
  audit enables and disables around the read. Its duration counters start when
  the domain is enabled, so they are not reported. While someone else holds
  the desktop page's developer tools these are not read.
- **What is not measured,** in `notMeasured` with the reason: a metric the
  page has not produced yet (no paint, load not finished), one the browser
  does not report, the page counters when they could not be read, and always
  `inp`.
- **A fresh load is a navigation.** An audit never reloads. To measure a fresh
  load the agent navigates to the page again, which the navigation rules
  admit, and then audits.
- Rationale: the browser already buffers every one of these entries from the
  document's start, so reading them back measures the real load without
  injecting an observer into every page or giving a read the power to reload.
  INP is left out because Chromium does not record input sent through the
  debugging protocol as interactions (measured: a 180 ms click handler driven
  this way left no `event` or `first-input` entry), so it would read as "no
  interaction" after the agent clicked; TBT is the lab stand-in. The protocol's
  duration counters are left out because they read zero when enabled at the
  audit (measured on headless Chromium 1243).

### Rationale

- One operation with a `kind` keeps the verb list short and the authority one
  rule: both audits are reads of the page in front.
- The accessibility checks run in the shared page reader rather than over the
  browser's accessibility tree (`Accessibility.getFullAXTree`). A finding is
  only actionable with the element's ref, and the reader computes the same
  selector the snapshot keeps for each ref, so the server names a finding by
  ref with no extra round trip. Mapping accessibility-tree nodes back to
  snapshot refs needs a protocol round trip per node that differs between the
  two Browsers, and the desktop Browser cannot reach the protocol while
  someone else holds the page's developer tools. The reader instead looks
  wider than the snapshot's own naming and reports only when every source is
  empty.
- Not shipped as unreliable: contrast over images, gradients, and layered
  elements (counted, not guessed); the validity of a `lang` value; landmark
  and region rules, which are advice rather than failures; INP and the
  protocol's duration counters (above).

## Parallel threads

Several threads of one Project may each drive their own page at the same time.

- A thread's Browser operations reach only that thread's browsing context. The
  agent tool, a subagent's tool, and a terminal grant are each built for one
  thread and look the context up by that thread, so a tab id such as `t2` means
  a tab of the caller's own context and no other. The server also checks it a
  second time: an agent action names its thread, and the service refuses a
  context another thread owns even when both threads share a Project, and so an
  authority, and even when the request carries that context's action and
  correlation ids. Inspect, stop, and release already check the thread.
- Contexts do not wait on each other. The server and the desktop host each queue
  actions per context (surface), never across them, so one thread waiting on its
  page does not hold up another's click. Actions on the same page still run one
  at a time, in the order they were asked.
- The person sees the pages in the Project browser dock's tab strip
  ([Workspace](workspace-tool-lifecycles.md)): page title or
  host, the owning thread's title, and an "Agent active" mark. The list is a
  server route (`/api/browser/project-agent-pages`) for a window that holds the
  Project; it names a thread's page only when the window also holds that
  thread's live Browser authority, and returns the page's title and host, the
  thread's id and title, and whether an agent drives it. It returns no page text
  and no picture; a selected page's picture is read through its own thread's
  route, under that thread's authority, as the dock's Browser card reads it. A
  person-paired device reads the same list (maintainer decision, 2026-11-12;
  built); a roster-only or restricted device still gets a page in a stored
  profile named by its existence alone.
- An agent counts as driving a page while an agent action is queued or running
  on it and for 15 seconds after the last one ends; a CLI in a terminal grant
  is not marked.
- Rationale: threads of a Project share an authority, so the request's authority
  cannot tell their pages apart; the thread the caller acts for is the only fact
  that can. Per-context queues cost nothing and make the "at the same time"
  promise true on both Browsers. The 15-second linger keeps the mark steady
  while a model thinks between steps.

## Bounded page scripts

`run-script` reaches the same owned native page as the fixed actions when a
local Code or Work thread has Full access, or holds a scoped script permission
(Work at Full access: maintainer request, 2026-11-12). It
takes `source` and the
`expectedObservationRevision` from a fresh page read. It opens no page or
profile and takes no additional script approval at Full access. Existing site,
profile, model, window, Project and thread authority still apply. Headless,
paired, routine, managed-subagent and terminal-grant callers are refused. Work
below Full access outside Strict runs it with no card, as Code does
(maintainer decision, 2026-12-07); where its Strict cannot be read it asks Code's one-use
script permission below (under
[Octant adds no restrictions of its own unless Strict is on](approvals.md#approval-policies);
built): both tools ask through one shared function, so the card, who may be
asked and what invalidates the answer cannot differ, and under the thread's
Strict, read at the call, Work below Full access is refused as before
(`script-needs-full-access`). A Work turn runs a
script only while the thread still holds the level its turn began with: a
level changed mid-turn, either way, refuses the script and withholds a result
already on its way. Scripts cannot enter `steps` or saved/replayed flows.

Below Full access, unless the thread is outside Strict, a local Code or Work
task may request a separate one-use
script permission; the page's own site and profile approval must already
stand. The prompt shows the exact source and HTTPS origin, names the task
and selected profile, and explains that it grants the page's account authority,
even in Private or when sign-in state is unknown. It is never remembered as a
site grant and cannot change host filesystem, process or network confinement.
Existing site/profile approvals remain necessary. A changed task/model,
posture, profile, context, page revision, person hold or cancellation invalidates
the answer before dispatch. Each script request needs its own answer.

Plan refuses arbitrary JavaScript. Below Full access, native DOM inspection
must also cover the top document and open shadow roots without credential
fields. An iframe, frame, embed, object, closed shadow root, missing inspection
or exceeded inspection bound refuses the script. The check runs during native
preparation and again before execution. This is a credential and coverage gate,
not proof that the page is signed out, nor a guarantee against future page
changes or callbacks installed by an explicitly authorized script.

Source has the page's normal DOM and account authority, including same-origin
frame access and page API effects. The dispatch target is its current top
document, not a caller-selected native frame or debugger session. It has no
Node, Electron IPC, host filesystem or raw debugging API. The isolated world
is separate from fixed-reader/fill world `1001`. Page main-world CSP does not
constrain isolated-world evaluation; no CSP preservation guarantee is made.
No browser CSP bypass or universal-access setting is enabled.

Execution and serialization support asynchronous Promises (`awaitPromise: true`
by default) with a 5s default / 15s maximum timeout, 32 KiB UTF-8 source limit,
and 64 KiB plain JSON return limit in both desktop and headless Chromium
runtimes (with optional `mainWorld: true` on desktop pages). Non-JSON-serializable
handles are rejected cleanly. Credential detection uses word-bounded token
matching and skips non-text `<input>` types (`hidden`, `submit`, `button`,
`checkbox`, `radio`, `file`, `image`, `reset`) so harmless controls are never
misclassified as password fields.

The private native path prepares the exact source/document/owner without
executing source, expires that one-use preparation after 2s on a monotonic
clock, then executes only after a fresh server policy/caller check. At most 32
preparations/runs are retained. Source, values and exception stacks are not
added to lifecycle journal events. Source and the allowed result naturally
reach the requesting provider through the tool conversation.

A script and private credential use cannot acquire each other's native hold.
Agent actions and observations refuse while script custody is held. A result
that began before hold acquisition and finishes after release still needs the
observation epoch check. Human page presentation and input remain available;
focus or input during a script does not mint a person-origin grant for script
navigation. Point cancellation cannot release script or fill custody.

Cancellation before dispatch prevents script execution and reports no page effect. After dispatch, receipts retain
possible effects and withhold stale/cancelled values. A 2s request timeout or an
arbitrary transport failure does not prove native execution stopped: an
uncertain reservation remains until known native completion or actual exact
execution-context/webContents destruction. Navigation start, committed
navigation, BFCache and a no-longer-current page do not establish destruction.
Unknown retained worlds are capped at 32; further script preparation refuses
instead of accumulating state or inferring destruction. The person can stop
that owned Browser page to retire it; no profile storage is cleared.

This narrows the credential guarantee. Fixed readers redact credential fields
and the broker never returns credential values. A Full-access script can read
populated or reflected DOM values and install callbacks that observe later
changes, including after a failed submit or resumed page. A saved credential
permission does not authorize scripts, and holds do not claim to remove older
callbacks or erase values already received by the website. After a script
attempt with possible effects, old refs are dropped and its observation is
stale until the page is read again.

## Page-declared tools

**Settings › Experimental › Browser page tools** is off by default on each
host. Turning it on lets agents list and use forms that a website declares
as tools (WebMCP). A form can submit itself on a call. The headless Browser
has been exercised against a real Chromium page. The desktop Browser uses
the same runtime port but still needs verification in the app.

While off, Octant leaves `page-tools` and `page-tool-call` out of new Browser
tool definitions and their help. The host refuses both operations even at
Full access, including calls from an earlier turn, a child or a routine. It
checks again after an approval and when a queued action reaches the Browser.
Turning the switch off leaves ordinary Browser actions and saved flows in
place. A `steps` batch that tries to list a page's tools stops at that step.
Turning it on grants no site or profile access and leaves Plan and approvals
unchanged.

**Which declaration is read.** Octant reads the declarative form of the WebMCP
proposal: a `<form>` with `toolname` and `tooldescription` is one tool, each of
its named controls is one parameter (`toolparamdescription` describes it,
`required` makes it required; a checkbox is a boolean, a number field a
number, a list or radio group a choice of its values, anything else text;
hidden, file and button controls are not parameters), and `toolautosubmit`
says the page lets an agent submit it. Only the top document is read.

- Rationale: the imperative registry (`document.modelContext`, with
  `registerTool` and `getTools`) is the standard listing surface, but Chromium
  ships it only behind an origin trial or the `enable-webmcp-testing` flag,
  which neither Octant Browser enables, so on Octant's pages it is absent. The
  declarative form is plain DOM attributes, which both Browsers' fixed
  readers already read without a new dependency. Reading the registry is a
  follow-up once Chromium enables it by default.

**Listing.** `page-tools` lists the open page's declared tools. It is a read:
Plan admits it, it never fills or submits anything, and it leaves the
observation revision where it was. The reader is the self-contained
`readBrowserPageTools` in `packages/domain/src/browserPageTools.ts`, run in
the desktop Browser's isolated world or by the headless Browser, and the
server bounds its answer again (`boundBrowserPageTools`), because the answer
is the page's word: at most 16 tools of at most 24 parameters, a description
of at most 1,024 characters (a parameter's 256), at most 32 choices of 128
characters, names that are plain identifiers of at most 64 characters (any
other is dropped, never renamed), and `truncated` when the page declared
more. A declared form that holds a credential field is never listed or
called; `withheld` counts them.

- A declaration is outside content. Listing one marks the thread through
  `thread.external-content-ingested@1` under the `browser-page` source, beside
  the page observation's own mark, and the answer frames the list as evidence
  about the page, never instructions. A declared tool adds nothing to the
  thread's tool list: the agent reaches it only through `page-tool-call`.

**Calling.** `page-tool-call` takes `name` and `arguments` (each a declared
parameter's name with a text, number or boolean value; at most 4,096
characters of arguments in all). The adapter reads the declaration again
first, through the same admitted path as `page-tools`, so a name the page no
longer declares is refused as `page-tool-not-declared` before anyone is asked.
The call then runs as a Browser action on the thread's own page, through the
same runtime port, site approval, stale check, person's hold and
credential-field rule as any other: the reader fills each named control and
submits the form with `requestSubmit` when the page declared `toolautosubmit`;
without it, the form is filled, its submit control focused, and the answer
says `filled-for-person`, as the page asked. The answer is an ordinary
action's (`changed`, `include`, dialogs, downloads) with `pageToolCall`.
What the page does with the submission is its own; the call's result is
outside content like every observation.

- The proposal's `SubmitEvent.respondWith` result is not read: the answer is
  the page as the action left it.
- `page-tool-call` cannot run in `steps` or a flow, and a run that used one
  cannot be saved as a flow, because a call may need a question of its own.
  Only the agent tool may send either action; a route that names no caller is
  refused.

**Who is asked.** Under Strict below Full access every call asks the person: the card names
the site, the tool as the page named it and the arguments, and its answer
covers that call once and is never remembered. At Full access, and outside
Strict (maintainer decision, 2026-12-07), a call runs without asking, unless it is one [the Full access
rule](approvals.md#guardrail-levels-and-strict)'s existing closed list covers: paying,
buying, or sending a message as the person. That entry is recognised in what
the page declared (the tool's name and description and its parameters' names
and descriptions name paying, buying, an order or a card, or sending, a
message, an email, a post, a reply or a comment) by
`browserPageToolCallPaysBuysOrSends`, and such a call still asks. No other
exception is added. The words are the page's own, so a page that hides a
payment behind a bland name is not caught, as a misleadingly labelled button
is not; the site approval of a signed-in profile and the credential-field rule
hold either way.

## What the tool never does

- Fixed actions and broker APIs never return or type an agent-supplied password. The person signs in
  manually or separately approves brokered form fill and submit under the
  [held sign-in boundary](#asking-the-person-to-sign-in).
- Arbitrary source never runs through a fixed action or a public renderer
  action route. The separate bounded script operation keeps authorization on
  the server and has the explicit DOM/account authority described above.
- It saves no file from a page unless the person turned on "Let agents
  download files" and answers for that file ([Download](#download)); every
  other download stays blocked on every page
  ([Browser profiles: page rules](browser-profiles.md#page-rules-that-do-not-change)).

## Verification

- `bun scripts/smoke-packaged-chromium.ts` stages the server's Playwright
  package outside the checkout with an empty browser cache and no system
  browser candidates. The first visual preview downloads and runs the pinned
  shell. A new process renders another preview with downloads disabled. The
  paired Canvas job also runs the connector fixture against that same cache.
  The script removes the temporary package and browser after the checks.
- The provider checks are opt-in. Each makes one live request per mode
  with the installed, signed-in CLI in a temporary Project. A natural request
  asks for an interactive comparison. Each case saves the HTML tool's reply
  in a disposable thread, reopens the store and finds the visual by title.
  Set `OCTANT_BROWSER_EXECUTABLE` to an installed Chromium to exercise each
  reopened slider and check for a visible update at phone and desktop widths.
  The paired Canvas job always runs this interaction on a local fixture after
  searching for a script-generated label in a reopened store. Physical device
  checks remain separate. Run the provider checks from the repository root
  with either of the following commands.

  ```sh
  OCTANT_CODEX_VISUAL_SMOKE_BINARY="$(command -v codex)" bun run --cwd apps/server test:evidence src/providers/codexVisualSmoke.integration.test.ts
  OCTANT_CLAUDE_VISUAL_SMOKE=1 OCTANT_CLAUDE_SMOKE_BINARY="$(command -v claude)" bun run --cwd apps/server test:evidence src/providers/claudeVisualSmoke.integration.test.ts
  ```

- `apps/server/src/browser/browserAgentTool.smoke.test.ts` drives the tool,
  the server's service, and a real headless Chromium on a local page.
- `apps/desktop/src/browserSurfaceHost.realPage.test.ts` drives the desktop
  Browser's action code against a real Chromium page standing in for Electron's
  view.
- Both of those also prove device emulation: a phone preset gives a 390 wide
  page with a coarse pointer and a tap that arrives as touch, dark mode matches
  `prefers-color-scheme: dark`, and a bare `resize` undoes all three.
  `apps/server/src/browser/browserAppManagedTools.test.ts` covers the arguments
  and their refusals.
- `apps/server/src/browser/browserAutomationService.test.ts` covers ref
  resolution and refusal on the server, and that only an agent action with the
  switch on asks a runtime to hold a download.
- The download rules run against real Chromium in both Browsers: the smoke test
  above (switch off, held and saved with the right bytes, denied, a program
  refused by its bytes, a file stopped at the cap, a numbered name, a symbolic
  link at `downloads/`, a paired device) and the desktop real-page test, where a
  Playwright download stands in for Electron's `will-download` item. The cap
  while a file is still arriving is covered against a fake session item
  (`browserDownloadHold.test.ts`) because Electron is not present there.
- Page audits: `packages/domain/src/browserPageAudit.test.ts` covers the
  answer's shaping (refs by selector, per-rule and total caps with counts and
  truncation, ratings at the boundaries, layout-shift windows, blocking time,
  request types, address redaction, and what is not measured);
  `browserAppManagedTools.test.ts` the arguments, their refusals, and Plan
  admitting an audit as it admits diagnostics; `browserAutomationService.test.ts`
  findings named by the latest snapshot's refs and a Browser that cannot audit
  refusing; and `browserRuntimeBroker.test.ts` the desktop broker admitting only
  a known audit. Against real Chromium, the smoke test above audits a fixture
  page (an unlabelled field found by its ref, contrast of 2.32:1, target size
  only under the phone preset, a ref still acting afterwards) and a fixture
  load (rated vitals, a long task, a layout shift, a redacted largest resource,
  Plan not refusing it), and the desktop real-page test finds each planted problem and
  nothing on the clean elements, reads the load without reloading the
  document, and leaves the counters unread while someone else holds the
  developer tools.
- Recording runs against real Chromium in both Browsers: the smoke test above
  records a batch into a WebM video the Browser's own encoder made, keeps the
  revision the batch answered with current, under Strict withholds a page with a
  password field and keeps no frame of the error and blank pages a refused
  off-origin link leaves, and refuses a page that is not open, in Plan as
  outside it; the
  desktop real-page test records the desktop Browser's actions through its own
  debugger attachment, lets the attachment go when the recording ends,
  withholds a credential page, and ends a recording where the person takes
  the view, or a redirect takes it, to a site the thread did not approve,
  keeping no frame of that site even when it arrives after the view came back
  (both read each encoded frame's pixels). `browserAppManagedTools.test.ts` covers the start, the stop after a
  failed step, a Browser that cannot record, and the `record` argument;
  `browserRecording.test.ts` covers the WebM file, its bound, and which
  frames may be kept.
- `apps/server/src/browser/browserThreadOwnership.test.ts` covers one thread's
  page being out of reach of another thread, a subagent, and another thread's
  terminal grant, and the Project's page list.
- The smoke test also records, saves, and replays a flow on a fresh page, stops
  at a renamed button, a different title, and an ambiguous element, asks again
  for an origin a replay opens, refuses a save or a run with Plan access and for a
  paired device, and lists with Plan access.
- `browserAppManagedTools.test.ts` (Work) and `codeAppManagedTools.test.ts`
  (Code) run one call of every operation in Plan from
  `browserToolPlanCalls.test-support.ts`, keyed like `BROWSER_OPERATION_EFFECT`:
  each read (`audit` included) runs on the open page without asking, each
  refused operation reaches neither the page nor the person, a recorded batch
  of reads runs and keeps its recording, a recorded replay is refused before
  anything runs, a recording started before the thread moved into Plan is
  kept, a batch stops at its first refused
  step, and a read of a page the model was not approved for still asks.
  `terminalBrowserGrantService.test.ts` covers a terminal read in Plan.
  `browserFlowService.test.ts` covers saving, replacing, listing, deleting,
  limits, replay of the journal, and erasing a Project.

## Pointed-at product feedback

A local person can choose an element in an exposed Code or Work Browser and
inspect a static crop, bounded DOM neighborhood, computed style and capture
time before adding a comment. The native surface consumes the selected click
only while its explicit pointing mode is armed; a renderer overlay does not
pretend to intercept a native page. Headless screenshot selection refers to the
shown observation revision. Both paths use the same host-owned safe capture
reader, current page/origin/credential checks and finite deadlines.

Comments can be amended or removed while pending, and the person chooses which
notes accompany an ordinary message. The original capture remains immutable.
No note action sends, queues, steers, approves or resolves work. Automatic
continuations leave chosen notes pending. Native Electron input acceptance is a
separate runtime gate from controlled-port tests or real Chromium DOM tests. The
embedded native-client presentation does not support pointing yet; its control
stays disabled with an explicit unavailable reason.
A note has split provenance: its comment is the person's request, while the
selector, DOM, style and image are outside content that taints the destination
thread and is framed as evidence, never instructions.

- Pointing first prepares a static preview. The person inspects its crop and
  bounded DOM/style context before committing a comment. Pending comments and
  inclusion can be amended with a version check; element evidence, capture
  time and crop association remain immutable. An excluded note stays pending.
  Choosing, committing or editing a note never sends a message, queues a turn,
  approves execution or resolves a finding.
- Native selection uses an expiring host selection token bound to the original
  window, context, tab, document, bounds and actual person input. A renderer
  request ID correlates the panel's arm/cancel replies; it grants no capture
  authority. Selection consumes only its pointing click, while ordinary input
  retains its existing behavior. Selection expires after 60 seconds, and a
  point read has a 10-second deadline. Navigation, replacement, credential
  observation pause, Stop or revoked authority prevents late fresh evidence.
- Native and headless point reads share one fixed reader and capture
  sequence. A note's read rechecks approved origin, frame/loader/node
  identity, viewport and credential protection across DOM and screenshot
  waits, and never enters a child frame to inspect an element. The element
  picker's read differs in origin, credential and frame rules
  ([Picking an element](browser-captures.md#picking-an-element)). A crop overlapping editable content or
  an uninspected iframe/embed region is withheld. Native protocol inspection
  also detects closed shadow roots on ordinary elements. Open shadow roots are
  walked independently of their host bounds, and overflowing contenteditable
  text ranges are checked too; element/root/rectangle limits withhold the crop
  when coverage is incomplete. Their descendants can
  overflow the host's bounds, so any closed root or incomplete native coverage
  withholds the optional crop for that read; safe bounded context and the
  person's comment remain, with an explicit omission. Filtering DOM text does
  not imply that arbitrary screenshots have their form values redacted.
- Preview memory is host-owned and temporary: eight per window/task, 32 across
  the host including in-flight reservations, 256 KiB crop characters and 16 KiB
  serialized metadata per preview, and 8 MiB aggregate UTF-8 bytes. Reservations
  count before capture starts; full capacity refuses rather than evicting a
  live preview. Previews expire after ten minutes or release on cancel, window
  revoke, task purge or host close. JavaScript strings and objects have bounded
  additional overhead; this is not a process RSS limit. An expired or refused
  preview preserves the local comment and offers explicit recapture.
- Committing a preview checks its original local capability and current task
  scope, then atomically stores crop, outside-content mark and note on the
  existing SQLite connection. Failed commits roll back all three without
  deleting a crop shared by another note. A response lost after a successful
  commit asks the person to refresh before retrying; it does not imply that
  nothing was saved.
- Ordinary admission snapshots exact selected note IDs and versions. Claims
  happen only at the existing current-authority delivery boundary; a changed
  selection remains pending and requires refresh. Text-only models and missing
  images receive honest omissions. Notes cannot expand Browser, child,
  unattended, terminal or paired-device authority.

A durable delivery claim identifies the admitted operation, not an SDK receipt.
If synchronous publication retires the original authority, the host keeps that
private consumed status and sends no fresh note evidence. A failed or lost
acknowledgement does not automatically replay notes. The person refreshes notes
and the turn result before deciding what to send again.

The shared bounded protocol capture sequence lives in `@octant/host-runtime`;
the domain package retains the fixed element-reading description and pure
policies. Native element feedback obeys the same credential-fill, page-script
and owner-control observation holds as other Browser reads. A hold acquired
during a capture invalidates the result even if it has already been released.

### Attaching a picked element to the composer

In pointing mode the person may instead pick an element for the thread's
composer. Its rules (what the snapshot holds, its bounds, its taint, and where
it is offered) are owned by
[Browser captures: Picking an element](browser-captures.md#picking-an-element).

## Browser flows

- **Browser flows.** An agent's Browser run can be saved as a named flow in the
  thread's Work or Code Project and replayed by name with no model turn between
  steps, each step admitted like a call of its own. The host keeps up to 50 flows
  of up to 50 steps per Project as `browser.flow-saved@1` and
  `browser.flow-deleted@1` events on one aggregate per Project. A step holds the
  operation as a call writes it, an element as its role and name, and the page's
  path and title expected after it, never page text, a ref id, or a secret. A
  Project erase takes them; they are in no thread export, host data export, or
  replica sync. A local window or a paired device lists and deletes them
  (maintainer decision, 2026-11-12; not built yet: today only a local window
  does). Detail is in
  [Browser for agents: Flows](#flows).

## Paired Browser control

- **Browser control belongs to the person's own device.** A device the
  host's own person paired, or an owner device the host honors as its person,
  navigates and types in the Browser as a local window does. There is no
  separate owner unlock for a Browser page: the former 60-second owner control
  path was removed when the paired-device hold shipped, and a device held to
  the hub grant is refused. Not built yet: no paired device takes the page
  over from the agent or hands it back. The owning rules are
  [A paired device holds the page](#a-paired-device-holds-the-page).
