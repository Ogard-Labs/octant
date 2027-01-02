# Mobile maturity

This topic specification owns the mobile phases beyond the paired
remote-control client: Android internal builds, host-originated push
notifications, capture and voice as remote input, and public store
distribution. Architecture owns the boundary it extends: the phone as a remote
principal ([Process topology](../architecture.md#process-topology), Mobile),
remote-client authority
([Security and authority](../architecture.md#security-and-authority), Remote
clients), and the release scope
([Current Release Boundary](../architecture.md#current-release-boundary)). The
internal iOS TestFlight track keeps its runbook in
[Octant Mobile internal TestFlight](../mobile-testflight.md), and the shipped
remote client (pairing, inbox, approvals, thread screen, appearance) stays as
architecture describes it; this specification adds to that client. How the
client looks and moves, with the platform's own bars, sheets, menus and
alerts, is owned by the
[mobile design system](../../apps/mobile/design-system/README.md).

**Status.** Accepted 2026-10-26, revised 2026-11-28 (direct host push with
host-side secret checks; sealed push gateway retired) and 2026-12-27 (sending
through a [phone notification service](octant-connect.md#phone-notifications)
for a computer without a push key). Direct host push, sending through a
service, host-side secret checking, opt-in thread names, camera/file capture, voice
input through the host, phone Inbox recent notifications (`GET /api/remote/auth/push-deliveries`
backed by rebuildable `push_delivery_recent`), per-computer Live Activities
(iOS) and ongoing notifications / promoted Live Updates (Android) via
`PUT`/`DELETE /api/remote/auth/live-status-token`, a Live Activity the computer
starts by push while Octant is closed (iOS 18 and later; see
[Live status start](#live-status-start)), the Agent Activity widget
on iOS (`OctantStatusWidgetExtension`, backup-excluded App Group
`Library/Caches`) and Android (app-private cache), the opt-in Usage widget on Android and in the iOS extension (off by
default, decided 2026-12-14; see [M8](#maintainer-decisions)), and Home Screen quick actions (**New thread** and **Inbox** on
iOS and Android) are implemented and verified in the container; physical-device
passes, live APNs/FCM delivery and the public service itself remain maintainer
gates.
Android internal builds are built in part: the workflow, the
`android-internal` profile, and the Android hardening adapters are in the
repository and verified in the container, and its EAS build and Android device
pass wait on the maintainer steps in [Android build rules](#android-build-rules).
The maintainer authorized this scope on 2026-10-26, brought it into the first
preview on 2026-11-06, accepted the [maintainer decisions](#maintainer-decisions)
below on 2026-10-26, and approved direct host push, Live Activities, widgets,
quick actions, and Inbox recent notifications on 2026-11-28. That authorizes
design, planning, and implementation of the slices below that need no new
account, spend, hosted service, store submission, or widened authority; the
account, deployment, and sign-off gates the decisions name stay maintainer
actions. The release-boundary statement in the architecture tracks store submission separately; offline demo and review-file preparation proceed independently while public store submission (Phase E) remains a separate maintainer action.
Nothing below is implemented unless [Exists today](#exists-today) says so.

## Outcome

A person who pairs a phone with their computer can, without ever giving the
phone more authority than the host grants:

1. install the same remote client on Android as on iOS without a cable or a
   developer toolchain;
2. learn on a locked phone that a thread is waiting, failed, finished, or needs
   an approval, sent directly from the computer to Apple and Google with closed
   status words by default, opt-in thread names, and a host-side secret check on
   every free-text field;
3. attach a photo, image, or file and dictate a prompt from the phone, with all
   processing on the host; and, later,
4. install the client from the public app stores.

## The phone stays a remote client

These rules hold for every phase and are not reopened by any slice:

- **Unlock and return.** Ask for device authentication on launch. An
  interruption that only makes the app inactive, such as the screenshot
  preview or a system prompt, keeps the current screen and session. The
  native capture protections still apply.
  Going into the background immediately hides the workspace, disconnects
  the session and invalidates pending unlocks. An already unlocked app can
  reopen without a prompt before its lock delay expires. In **Settings →
  Privacy and security → App lock**, **Lock after** offers Immediately,
  15 seconds, 30 seconds (default), 1 minute and 5 minutes. Save the choice
  in secure storage on this device. While reading or saving it, or if the
  saved value is invalid or unreadable, require an immediate unlock. If a
  write fails, show the previous choice and explain that the save failed.
  A brief phone lock can count as an app switch when the system reports the
  same event. Keep the first background time in memory only and check it on
  return, since the system may suspend timers. Require a fresh unlock at the
  cutoff, if the clock goes backwards or if an unlock or high-risk prompt
  was interrupted.
  Recheck that a device credential is set even on a quick return. Actions
  that require confirmation still ask every time.
  On return in the same run, reopen the active place and its pages once the
  saved computers have been read, also on a phone that has none yet. Keep only
  navigation details in memory, discard destinations whose pairing changed and
  reload content through the new session. The one exception is the way in to
  [Octant Connect](octant-connect.md#where-it-appears): the address and email
  address typed there stay in memory until the phone is signed in, never the
  code. Never replay a prompt, approval or pairing flow. A link, quick action
  or share takes precedence. If the active pairing was removed or replaced,
  explain that the page is unavailable without displaying its name or the
  previous computer. Overview can be reopened without an active pairing.
- **The filter line.** A list's filters are words in one line, each with its
  chevron, 16pt apart on the list's edge, as New thread names its choices: no
  fill, no border, no capsule (maintainer request, 2026-12-27). A filter that
  narrows the list says so by its own words in the accent. Threads, Pull
  requests, Issues, Automations and Overview share it (`FilterWord`,
  `ChoicePill` with the `filter` look). Inbox chooses one of a few the same way,
  with an accent rule under the chosen word (`FilterChips`), drawn alike on
  both systems. The menu a word opens is the system's. In Threads the sliders
  stay at the line's end, their glyph under the rows' ages.
- **Thread views.** Lead with the active collection and saved filters.
  Show the computer beside repeated Project names. Keep density, widget
  guidance and arrangement under View options. The arrangements are List,
  Projects and, while a computer of the person's can keep them, Groups;
  choosing it turns [thread groups](workspace.md#thread-groups) on there
  (maintainer decision, 2026-12-27). The device remembers its arrangement, and one that had stored
  Activity, which grouped the same rows by day, opens on List (maintainer
  decision, 2026-12-20: every row shows its age). List's first group goes
  without a heading, since each row says its own state. Three first groups
  keep theirs: Pinned, a shelf, and a group that offers Settle all. Pinned
  threads so stand under **Pinned** with the next group headed below them
  (maintainer decision, 2026-12-20: a pin mark alone
  did not show where the pins end). Projects heads every group. The selected
  computer, filter and search are local to the session. A named filter saves
  a selection of Projects on one computer and the optional Coordinators
  filter. An empty selection means all Projects on that computer. A selected
  Project defaults to its own computer. Thread details can hide the Project
  mark, computer, provider, age, branch and pull request. Projects has its own
  choices and List has its own. The title and state stay visible. **Show details** in the row's menu opens the ones Compact leaves out, and
  Hide details closes them; the row itself has no chevron, since a tap opens
  the thread (maintainer request, 2026-12-27). The device remembers
  Compact, Comfortable (default) or Spacious spacing independently of the
  shared detail choices. Density also sets the gaps in the transcript.
  Swipe right for eligible actions (Pin or Unpin, Snooze or Wake), left for
  Settle or Un-settle. Pin and Unpin use the command for the thread's
  resource binding (maintainer request, 2026-12-19). If an older computer
  cannot pin a thread without a checkout, the phone shows its refusal.
  Pin and Unpin act immediately on an individual row and offer Undo for
  five seconds. Select has no bulk pin action.
  The phone restores the prior pin on the same computer and thread at the
  [version returned by the command](workspace.md#thread-visibility-and-completion).
  A refusal or a lost reply refreshes the list. A full swipe past the
  open buttons invokes the outermost action on that side. Snooze opens the
  preset picker, which ends with **Indefinitely** and **Custom…** under the
  [computer's own rules for a chosen time](workspace.md#thread-visibility-and-completion)
  (maintainer request, 2026-12-26): it starts at 09:00 tomorrow, names the
  local moment the thread wakes, and refuses a time that has passed or that a
  clock change skips. The same choices serve a row, a selection and a
  notification. Settle retains Undo. The row menu also offers the actions.
  **Select** in the list header's More menu starts a selection in Threads,
  Inbox, a counted list or Overview, and comes first there. It also comes first in a row's long-press
  menu and starts with that row checked. A tap toggles the check, swipes and
  the row menu are off, and a screen reader announces the selection state.
  Select All takes the loaded rows in unfolded groups, across computers.
  A row leaving that list drops out. The check is independent of the thread
  open beside the list. On iPhone and iPad, Select All, the count and Done
  head the list and the actions stand at the foot. Android's contextual top
  bar holds Close, the count, actions and More. Done, Close, Back or leaving
  the list ends selection. The phone offers only the
  [actions all selected rows allow](workspace.md#thread-visibility-and-completion).
  Archived and Pull requests keep their own lists. Keep Archive in the menu
  and search its loaded rows in the selected computer scope. Distinguish an
  empty result from a missing or disconnected computer. When only some idle
  threads qualify for Settle, name the eligible count and show skipped rows
  and reasons before confirmation. Recheck the current selection at action time.
- **New thread.** The phone and tablet offer one start. Pick a computer
  and an available Project. Show the destination above the keyboard and keep
  the checkout visible while secondary choices sit in Options. At larger text
  sizes, hide the opening question while the keyboard is up so the Project
  and computer choices stay in view. Keep the coordinator heading visible
  because it identifies the role. Adding or cloning a Project refreshes the
  destination list even on the same computer.
  Preserve the displaced draft and send nothing until requested.
  The Project binding determines how the host starts the
  thread. A writable pairing that acts as the host person can also choose
  **No Project**. On Send the host creates a private checkout even when
  the first message includes files. Only an older host that cannot decode
  the scratch checkout command can fall back to creating a private folder.
  A refusal leaves the draft in place. Never switch computers or retry a
  policy refusal with a different resource binding.
  If the first send to a checkout loses its reply, the open app keeps the operation
  with that draft, including when Back hides it or a prompt link displaces
  it. On the same pairing, sending the unchanged draft checks the original
  operation first. Keep its private folder, checkout choice, model settings
  and files. Check current device access before each attempt. Editing the
  request starts a new operation. The retry state stays in memory.
  Older folderless drafts, explicit links and the share sheet keep their
  original routes. A session without a private folder option can still use
  **Without a folder** if the host permits it. That choice does not turn
  tools off. Only the desktop can change tool access. When the host shares
  a Tools off conversation, the phone shows the history read-only and
  directs the person to the desktop to reply. The bounded list carries
  the same optional `toolsOff` flag as the thread. An older host may omit
  it from the list. Once a list, live page or saved page confirms Tools
  off, keep that restriction for the pairing across list refreshes.
  Ignore responses from a previous pairing key. Exclude the
  conversation from sharing and queued sends. Hide its title and history
  when the pairing loses access. The host remains authoritative.
- **Search and resume.** Threads has one search, the glass in its bar, which
  filters the list. Go to anything is in the list's More menu. Group Select and Go to anything before
  Overview, Artifacts, To-dos and Automations. Archived stands last in its
  own group, outside the sidebar list. Keep Go to anything in More so the bar holds two glyphs and the list starts
  under its filters. Show Cancel even with an empty query. Keep a quiet
  first-result cue for the Go key. Go to anything keeps the
  query across layout changes. Before typing, show up to four visible threads from eligible
  reading positions and pending drafts, with drafts first. Include up
  to two unfinished reviews with counts. Use titles and a draft indicator
  only for threads and never search draft text. Respect the original pairing, Leave no trace and Focus.
  The local groups include actions, saved views, Projects and threads.
  A saved view opens its Overview. A Project opens its own Threads list.
  Search everywhere carries the list query into Go to anything. It stands
  after the last result, or in the no-match state beside Clear search or
  Clear filters, and never above the rows, which it would push down. Show
  older settled follows that message where a computer holds threads back. Go to
  anything in the More menu carries the words of the sidebar's search field from
  Threads, Inbox and Pull requests. Opening a thread from the sidebar puts the field's keyboard
  away. Filter current threads takes the words back without discarding the list's filters.
  At two characters, wait 300 ms and search the eligible computers for
  messages. Keep local matches available. Show each answer when it arrives,
  report partial coverage and allow individual retries. Drop obsolete
  results when the query, transport or eligible computers change. Remove
  out-of-scope matches before showing snippets or opening the matched turn.
- **Find in thread.** Match each occurrence in the displayed message text.
  Previous and Next move within the results. Older pages load on explicit
  request. Limit the result list to 500 and invite a narrower query when full.
  Closing Find restores the original reading position without replacing a
  reply draft. A fork can return to a listed source of the same kind on that
  computer. The title reveals the full name and destination.
- **Resume a pull request review.** Preserve the selected file, review
  tab, scroll position, comments, replies, inline drafts and reviewed paths
  across navigation, resizing and restart. Use separate sealed phone storage
  for up to 100 reviews, 32 KiB each, for seven days. Scope each to the
  pairing and device key, Project, forge, repository and pull request.
  Drop revoked pairings. The demo stays in memory. Mark reviewed and Hide
  reviewed also affect file paging. Opening a review reads the host again.
  A changed head clears progress and scroll and requires explicit review of
  old notes and new anchors for line drafts. Never restore a submission,
  preview or authority to post. Limit Resume to visible reviews under Focus.
  Show filters and their count together with a reset, and separate the state
  of a pull request from its checks. Offer the next file, file focus and the
  available run links. Identify the posting account before submission. A new
  revision invalidates file marks and requires another review. Before pushing
  or opening a pull request, verify the checkout, branch and revision. Keep
  the draft if they changed. A completed push remains completed when creation
  needs another attempt.
- **System shortcuts.** On iOS, Siri and Shortcuts open Projects, start
  an unsent draft or open Overview for decisions. Android offers
  these destinations as Quick Settings tiles. Queue an iOS launch request
  in memory until the app subscribes. On iOS 18 and later, Control Center
  and Lock Screen controls can also open a saved view in a push-enabled
  build. Use the same opaque choice and expiry rules as the widget. An
  unset widget View means all threads. A deleted or inaccessible selection
  stays unavailable. Opening Projects restricts the picker to Projects,
  including after folding, and never searches transcripts. All destinations
  pass through the normal unlock and pairing checks.
- **Navigation.** In Settings, Navigation independently orders and hides
  the phone tabs (one to four) and right rail, including Overview, To-dos,
  Automations and Artifacts. Choose a new destination first. If all four
  phone slots are full, preview each replacement and move the displaced
  place to More. On return to a short root list expand the phone bar. A long
  list allows minimization when scrolled. Phone tabs use icons with spoken
  names, including New. Keep tabs on lists and give conversations, reviews,
  individual issues, runs and open artifacts their own reading space. The
  separate phone and wide orders support dragging, buttons and accessibility
  actions. A phone can open Wide screens before unfolding. More keeps hidden destinations reachable, including Settings itself.
  When More takes the fifth tab, New floats where space permits. Drag the sidebar grip, a short bar at the end of the sidebar's
  header, or use its accessibility actions to set
  a local preference of 300–480 points. Reserve 360 points for the stage,
  or 48 points of dismissible space beside an overlay. Reset returns to
  automatic width. More → Conversation only hides the surrounding workbench
  while keeping the main conversation mounted. Exit or fold to restore it.
- **Settings and diagnostics.** Search by purpose as well as by setting name.
  Show the last known contact and next step for an unavailable computer.
  Group local preferences under This device. Put Light and dark first in
  Appearance and link to the current text size. Keep notification permission, Focus and the computer's notification profile
  and quiet hours together. Label the computer's local clock. For usage, show
  the reporting coverage and the chosen day. Preserve unknown amounts.
  When speaking or dictating, identify the source or the reason it cannot run.
- **A computer's page.** In Settings it opens on whether the computer answers,
  in one row, with Reconnect or Pair again when it does not. Then a row opens
  each part this phone may use now: Notifications, Updates, Connector sign-ins,
  Disposable desktops, Access activity and This phone's access. Remove is last.
  A computer that is away has only the rows that work without it.
  The accessible names for Updates, Reconnect and Pair again include the
  computer name and omit the decorative icons. On Android phones the last
  row can scroll above both the tab bar and the floating New button.
- **A page's foot.** On iOS an opened page's list runs to the bottom of the
  screen, behind the tabs and the home indicator, as a main tab's does. Its
  last row scrolls clear of both. Only controls that stand at a page's foot
  keep above them: the reply field in a thread and New thread, and the
  buttons under Clone repositories. An open thread and New thread have no tabs
  on a phone, so the reply field stands at the screen's foot; Back brings the
  tabs back (maintainer request, 2026-12-27).
- **Connection health.** The Connection page under it distinguishes pairing,
  connection, the current transport's last successful list refresh, phone
  notification permission, registration, sender and last thread delivery.
  Sent means the notification service accepted the request. Test results
  are separate. Refresh checks this computer. A failed network request marks
  that computer unavailable even while its session is signed in. When a
  restarted computer refuses the phone's session on a regular thread list,
  pending request or device read, reconnect automatically once. Never replay
  the refused request. A repeated refusal keeps Reconnect available until
  one of those reads succeeds. Cancelled requests and results from old
  sessions cannot change health. Offer Reconnect or Pair again
  as appropriate and keep the existing redacted diagnostics available.
- **Computer updates.** In Settings, open a computer to see its version,
  channel, automatic policy and work that a restart could interrupt. Use
  the [host-owned management API](host-lifecycle.md#authoritative-host-update-management-and-automatic-policy)
  over that computer’s authenticated session. Match the live connection’s
  computer ID, key fingerprint and credential generation to the pairing.
  Check for active Full access before reading update details and again
  before acting. Offer only supported channels. Selecting Scheduled uses
  the maintenance window configured on the computer. Respect the
  management version, capabilities, pins and quarantine. A refused or
  revoked session loses its controls immediately. Keep connection health
  and recovery guidance available when the computer cannot be reached.
  With multiple computers, **Updates across computers** shows a separate
  result or reason to skip each one. **Check eligible computers** prepares
  releases. A cached version is informational. **Update** requires a
  fresh check that prepared a newer release on a headless computer. Skip
  desktops because the desktop handoff cannot bind the reviewed target.
  Recheck the prepared request, version, channel, work and approvals before
  sending. The host waits up to ten minutes for work before restarting.
  Announce changed results with the computer name, once per change.
- **Resuming an update.** Before starting, save the request ID, computer ID
  and key fingerprint, current and target versions, channel and start time.
  Hold no credentials in this record. Pause observation in the background.
  On return, reconnect or reopening the panel, look up the same request
  on the paired computer. If another restart has lost the live result,
  use a matching terminal journal entry. Confirm the running version before
  reporting an update or rollback. A timeout is inconclusive. Retry status
  only reads. After 30 seconds without acknowledgment, a person can explicitly
  retry the same request if the prepared offer, starting version and channel
  still match and no update is active. For an inconclusive result, **Stop
  tracking** checks again after that same wait and clears only this phone’s
  reminder if no update is active. It never cancels or starts an update.
  After a confirmed failure, rollback or deferral, check again for a new
  offer. Each computer keeps its own progress and recovery message without
  changing the current conversation or its drafts.
- **When away.** There is nothing to choose. The phone tries the direct routes
  first, then [Octant Connect](octant-connect.md) when it is signed in, then the
  computer's public entrance when it has learned one. Connection health says when
  a connection is carried. An open thread says that its computer is away, and
  when its page was saved, in one notice above the composer.
- **Octant Connect.** The first screen, a Threads page with no computer, Add
  computer and Settings lead to one page. A fresh sign-in asks the person to
  choose Octant Cloud or their own Connect when both are available, then asks
  one thing at a time: the address for their own service, the email, and the
  code from the mail. It offers a passkey when one can
  work at that service, and on Android the provider. Both open the browser, on
  iPhone and iPad as the system's own sign-in sheet over the app, and come back
  by themselves with nothing to type. The code's page names the email it was
  made for, with a way to use another, since a code for another one is refused,
  and says that the code from the mail has eight digits. A sign-in that waits
  survives the app's lock and opens again there. It then shows the eight digits
  the person types on a computer they already use, says to give them to nobody,
  and after ten seconds without an answer says to open Octant on one. The page
  opens again after a lock while no computer is there yet. When the code kept
  changing it stops showing new ones until the person presses Try again. When a
  computer is signed in and its Octant is too old to accept anyone, the page
  names it and says to update it. When nobody's computer is left on the list, it
  says to open Octant on one, and names none. A look that fails leaves the code
  on the screen for as long as it can be typed. Until the phone is accepted, its row in
  Settings says so. Accepted, the phone adds the person's computers by itself.
  The steps end on those computers, and say which of them accepted the phone,
  with **That was not you? Sign out**. One tap there turns notifications on for
  each that can send them, and then come the threads. After that the page lists
  the computers, those not accepted yet included, and the other devices. Tapping
  a computer opens its page. Holding it takes it off this phone. Signing it out
  is done on a computer, since a phone cannot take one off the list. Other
  devices, and computers not accepted yet, are signed out here too. A computer
  paired with a code that is another one now says so and is asked for nothing
  until the person chooses Replace. When another list took the place of its own,
  the phone keeps the computers it has and asks its person first. The phone follows the
  list while the app is open: every three seconds while it waits, every minute
  after that. The demo has no Octant Connect.
- **Octant Connect terms and account.** Where the service [has
  terms](connect-terms-and-data.md), what signing in accepts stands above the
  field for the email address, with links to them and to the privacy notice.
  Signed in, the page has both, with the day they were accepted, and **Accept
  the terms** for as long as new ones wait. **Delete my account…** stands last.
  It asks the service whether this phone may do that and when it would happen,
  says what goes and what stays, and takes the account's address before its
  button works. A phone that waits to be accepted is offered it where no
  computer answers or none is signed in, since the account may have none. An
  account that is about to go says so first on the page, with **Keep my
  account**. A copy of what is kept is saved on a computer.
- **Changing layout.** When a window crosses 640 points, keep the open
  thread's Model, Attach, Thread details or Mode sheet in memory. Carry search,
  account and pending text-thread choices. Recheck pairing, transport, session
  rights, live data, available choices and the staged folder or checkout version
  before restoring. Dropping an ineligible choice sends nothing. Show the
  account, model and reasoning with Apply. A fixed model explains why, and
  a reader on an earlier checkout page can jump to the latest page.
  Keep each list's query and selection separate. Pull requests and Issues
  share a compact filter summary, count and reset. On Issues, keep the state
  and tracker visible and preserve the computer, tracker and workspace on
  reset. Both lists resume their own details, including unsent writing.
  The hidden side has no active header actions. A response arriving there
  ends the pending action without announcing it over the other page.
  Unpairing or losing access
  removes the issue list, content and controls. Reopen a file or design on
  its own thread after a change of width.
- **Motion.** The outer action grows toward a full swipe. A newly visible
  request fades and rises into place. Changing steps within a question set
  keeps it still. Reduce Motion suppresses both effects. The composer follows
  the system keyboard without pulling a reader away from earlier messages.
- **Themes, backgrounds and effects.** Appearance lists the shared dual-mode
  palettes and the phone's own in three groups: Neutral (Default, Carbon,
  Graphite, Monolith and other greys and blacks), Colour, and Signature
  (Horizon, Aurora, Forest and Nordic), which bring a background. It shows four
  of each until the person asks for all. Horizon is a carbon theme with a
  planet, its orbits and stars drawn in characters. The person's own themes
  stand first. The editor starts from the look the phone has now and combines
  a base colour, tint, accent, background, effect and surfaces, with a preview
  drawn by the same code as the app. Its choices survive the phone
  turning light or dark, being turned on its side, folded or unfolded. It asks
  before dropping changes and before deleting a theme.
  A phone keeps 24 themes; when it is full it says so and drops none.
- **Background.** It is chosen from pictures of it. The desktop's twelve
  landscapes come first, with Ridges behind a fresh phone, then Plain and the
  person's photo. **More backgrounds** has the patterns in the theme's colours
  and the bundled pictures. A landscape is set by the size of its **Dots**
  (Fine, Medium or Coarse) and the others by an Effect. A landscape shows where
  a page has nothing written, as in
  [On the phone](application-ground.md#on-the-phone).
- **A theme takes nothing away.** A signature or saved theme brings its own
  background, effect and surfaces. The ones the person chose without a theme
  are kept and come back with Default or any theme that brings none. A photo
  stays on the phone, offered under Background, until the person removes or
  replaces it.
- **Theme preview.** Start with a thread row, running status and reply at
  phone scale. Offer a wide example separately. Keep the protected reading
  area quiet behind a conversation.
- **Reading over a background.** Text, status marks and links keep 4.5:1 over
  every background, effect and theme, saved ones included. The renderer holds
  the background inside the limit the colours were chosen for
  (`apps/mobile/design-system/README.md`), so no screen adds a veil of its own.
  Under a landscape the colours are chosen for the tones it gives the page, and
  no text stands on the picture itself.
- **Text size** (maintainer request, 2026-12-26). Settings › Appearance ends
  with three sizes, **Interface text** (85% to 150%), **Code** and **Terminal**
  (75% to 200%), each with a sample drawn at that size and **Reset**. They
  multiply the system text size, belong to this device and are never sent to a
  computer. `Text` and `TextInput` (`src/ui/Text.tsx`) apply them: text in the
  monospace font, diffs and code blocks included, takes the code size, and
  code inside a sentence the sentence's. A reply's own renderer is handed the
  same sizes. An element that limits how far text may grow limits the two
  sizes together. What is laid out by hand around text reads `useTextScale`,
  never the window's `fontScale`. The terminal works out its rows and columns
  from its size and tells the shell. Bars, menus and choice controls that the
  system draws keep the system's size. There is no choice of code font: the
  app holds one monospaced face.
- **Following a computer's colours.**
  Appearance can also follow one directly paired computer's desktop
  palette. Remember only the pairing choice. Read `GET /api/theme/bootstrap`
  while connected, on return and every 30 seconds in the foreground. Resolve
  the built-in or custom preset and semantic colours for the phone's active
  scheme through the shared theme library. Contributed presets unavailable
  on the phone use the default palette. Keep mode, text size, wallpaper and
  materials local. Fall back to the phone's local theme when disconnected or
  refused. A replacement pairing requires a fresh choice.
- **Full-bleed background and accessibility.** On wide layouts (iPad, tablets,
  and unfolded foldables such as iPhone Duo), a single continuous background
  picture covers the sidebar, reading stage, stage header, inspector, and
  trailing controls edge to edge behind calibrated contrast-safe veils; an
  overlaid sidebar drawer stays opaque so stage text never bleeds behind it.
  A landscape has no veil: it stands at the foot of the stage and the controls
  as one picture, and the sidebar has its tones.
  The row whose page is open stands off the list in every theme, light as
  well as dark. Where the theme's own selection is too close to the list, the
  row takes the desktop's wash for it (`--oct-wash-selected` in
  [DESIGN.md](../../DESIGN.md)), and its words and marks keep 4.5:1 there.
  Left and right cutouts are reserved outside the sidebar's usable width, and
  the sidebar's header holds Octant's mark and not its name (maintainer
  request, 2026-12-27; VoiceOver says the name). Every column starts on one
  line, right under the status bar or beside it where the system keeps it at
  the side: the list's name or the line for selected threads, the open page's
  title, the inspector's and New, with the system's own bar over a pushed page
  on iOS. They end on one line too (the list's last row, the reply field and
  the places), and under the demo's label all of them start lower together.
  Where the system keeps its clock and status in a strip down the right edge
  (iPhone Duo held sideways and unfolded), the trailing controls stand in that
  strip instead:
  New and More directly under the status items, the places at its foot, so the
  stage reaches the strip and no second column stands beside it. The
  background is saved from its own print, never from what the screen last
  showed, because a phone empties that once it is shown. System Reduce
  Transparency forces flat solid controls and deepens background veils; system
  Increase Contrast turns background pictures off, switches to high-contrast
  Mono inks, and strengthens borders.
- **Insert into a draft.** The bookmark and Attach → Insert reference
  open the same picker in an editable
  thread or New thread. Insert at the caret or replace the selection without
  sending. Reuse at most five distinct prompts from the displayed live
  transcript, excluding sensitive text. Store only explicitly saved snippets
  under a separate phone seal, scoped to the computer fingerprint and device
  key. Remove them when the pairing goes away. Check Leave no trace before
  displaying choices and again before saving. Keep the demo in memory.
  References come from the same computer's threads and cached pull requests.
  When Focus limits the list, offer only visible threads and their exact
  linked pull requests. Exclude links from Leave no trace threads.
  Bound folder and checkout threads can also insert file mentions. New thread has
  no transcript or file scope.
- **Mention an agent.** On a phone paired by the host's person at Full,
  `@` in an eligible new draft or thread offers the host's
  [models, provider profiles and linked computers](thread-view.md#choosing-a-subagent-model-in-a-prompt).
  Mix files into the same list where the thread allows them. Keep the menu
  scrollable above the keyboard. Selecting a computer asks for its Project
  before showing its providers and models. Changing the thread or pairing
  discards old results. Losing agent lookup leaves file completion available.
  Show a readable inline label in the native text field.
  At large text sizes, show the provider below the model and allow two lines
  for a wrapped label when space permits above the keyboard. An edit through
  a label replaces the whole reference. Preserve its exact text for send,
  queues, draft recovery and **Copy with references**. Native text selection
  copies the displayed words. Reuse recently picked labels in sent and queued
  messages for the same Full pairing. Keep them in memory only. Allow short IDs
  when the name is unknown and never contact a linked computer to display an
  old reference.
- **Streamed replies in text threads.** Display each attempt's plain text as one reply in
  the order the host records its fragments. Keep the same row as text arrives.
  A link to any fragment focuses that reply. Keep internal follow-up blocks
  out of the displayed, copied and spoken answer, even across fragment boundaries.
  When a reply needs a person's input, name the pending action, take the
  person to it or say why it is unavailable. Never imply work continues on
  a plan step waiting for an answer.
- **Requests and failures.** Overview shows the first request near the counts
  and keeps incomplete coverage visible. Expand briefing and Focus on demand.
  Put waiting and failed workers first. Collapse finished workers in long lists.
  An automation identifies its schedule's zone and distinguishes retrying a
  failed run from starting a new one. Keep Archive in its menu.
- **Briefing and Project overview.** Overview compares changes since the
  last visit in memory, even after dismissal of the recap. Today and Last
  7 days use local calendar dates and the latest visible active thread
  updates. Finished includes unread results and visit completions. Separate
  unavailable computers from those missing a current list. A Project in
  Threads opens its own overview. In-app collections can show the available
  members with a notice. Widget links still require every member. Count
  waiting decisions, active agents, changes and the first visible open or
  draft pull request per thread. Use recorded check outcomes and explicit
  host readiness. Refresh eligible to-dos every 30 seconds while focused
  and show only exact Project or active thread links, read-only. Omit them
  in Urgent only. No new model call or remote history scan is involved.
- **Next messages.** A focused, empty follow-up field reads
  [the current reply's predictions](thread-view.md#suggested-follow-ups)
  while the thread is current, idle and editable. Keep previews out of
  saved drafts, offline pages and the outbox. An accepted choice becomes
  editable draft text. A running turn, active request, attachment, stale
  connection or missing prediction leaves the ordinary field alone.
- **Sharing views.** Owner-paired mobile devices read that computer's
  `mobileThreadViews` through the existing versioned `/api/shell/settings`
  route. It stores stable view IDs, filter names, raw Project IDs, scope
  and hidden fields. New filters use **All threads** or **Coordinators**.
  Keep an older filter's stored thread kind when restoring, editing or
  sharing it. Temporary filters can narrow the saved computer, kind and
  Project scope. Applying a saved filter clears the temporary role choice.
  Touch and hold a saved filter to edit or remove it. Saving a filter from
  an older build assigns its ID. A named selection of specific
  Projects appears in the matching [desktop sidebar](workspace-presentation.md)
  and a shared desktop view appears here. Read again when opening the sheet,
  waking the app and every minute while the app is in front so widgets also
  receive edits made on another device. Re-read before saving, preserve
  unrelated settings and require the computer to confirm the change. A stale
  edit prompts a review of the current choices. Restricted sessions cannot
  share views. Desktop window preferences and widget privacy stay separate.
- **Collections.** Combine saved project filters across computers on this
  device. Seal the name, collection ID and member references locally. Each
  reference binds a stable filter ID to the computer and its pairing. Keep
  each filter and its Project IDs on the computer that owns them. A new
  pairing cannot inherit the old collection. Forgetting or revoking a
  member removes the collection. Temporary loss of a computer or filter
  leaves available matches visible with an unavailable indication. Never
  substitute an unfiltered list. Thread search, Overview and widgets reuse
  the same union, counting each computer, mode and thread once. A selection
  in Threads leaves the dashboard's selection alone and vice versa.
- **Focus.** Overview offers Personal (initial), Work and Urgent only.
  Each remembers all Projects or one local collection. Intersect the scope
  with the thread lists, searches, attention counts, activity, recap and
  phone-published widget rows. A restricted widget waits for a phone refresh
  because an incoming alert lacks the facts to verify Focus membership.
  Per-computer Live Activities keep tracking all active turns.
  Urgent only keeps active requests and live
  input waits. Never widen an unavailable selection. Store only the profile,
  collection references and alert choices in secure storage. The demo uses
  memory. Focus is a view preference and does not grant or revoke access.
  Decisions only silences failure and completion alerts across Projects
  on each registered computer. Urgent only always uses that choice. Preserve
  the person's usual switches, including approval and question opt-outs,
  and restore the usual delivery when selected. Surface unconfirmed changes
  per computer with Retry alerts and retry on reconnect.
- **Since you were away.** The first successful list from each computer and
  mode establishes this device's baseline. On return, compare the first fresh
  answer with its last journal position and the threads already waiting on a
  decision or reporting failure. Count each newly affected active thread once
  across connected computers, regardless of the selected Project filter. Group
  decisions, failures and finished results and open the exact thread from its
  group. A foreground update can remove a resolved item. Dismissal changes no
  read marks. Only positions and attention IDs are cached, scoped to the
  pairing. Forget revoked pairings and omit stale computers. Losing the cache
  starts a new baseline. The recap includes decision and failure counts and
  the recorded pull request state when present. Within a thread, use the
  [local reading position and catch-up links](thread-view.md) to return to
  the last visible row or jump to the relevant turns. No model call or
  additional access to the conversation is needed.
- **Overview across computers.** The former Activity destination and Overview
  share one entry in Threads → More and Go to anything. Inbox remains the
  decision queue. Keep the existing activity route for saved views, links,
  shortcuts and custom tab orders. The workbench can show the summary beside
  Threads without duplicating that list. Keep the selected computer, status
  and project when opening a thread or changing layouts. Overview
  reads the same followed thread list for every kind of thread. Only
  connected computers with a complete list contribute. Label unavailable or
  stale computers separately and keep their cached rows out of totals.
  The Inbox badge, All and Overview's Needs you use the same displayed
  active waits. A pending pull request alone never counts as a decision.
  Count each active thread under its displayed state, with questions,
  approvals and requested changes under Needs you. Failed, Working and
  Finished each have a count. The unread dot marks a reading position.
  Count an unread result as Finished only when the thread is active and no
  higher state takes precedence, such as an approval, a failure or a limit.
  Use the same rule for List, Inbox, Overview, Next, widgets and
  live status.
  The provider's reset ends the Limited countdown. Only a newer host report
  can replace the stopped turn. Leave failed and limited turns out of
  **Settle all**, even under Idle after a reset. A person can still settle
  one deliberately. Other active threads follow. A computer and a
  status can be selected together. Losing the selected computer never
  widens the selection. Clear filters restores the dashboard within Focus.
  The person can hide Failed, Working, Finished, Other threads and Pull
  requests on this device. Keep decisions first. For linked open pull
  requests respect hidden details, distinguish repositories and computers
  and return to the thread when the repository target is incomplete. The
  dashboard respects List's detail choices and leaves the
  thread list's filters and arrangement alone. Phones fold the computer
  directory under the connection count, keeping the first waiting thread
  within reach. Expand a fully disconnected list. Omit an empty Failed tile
  unless selected. Keep the decision queue ahead of the pull request list.
- **Review decisions.** Start with the ordered Needs you threads in the
  dashboard selection. Show the current position and whether the thread
  still waits. Refresh from the current list on each computer. Skip leaves
  the decision pending. Next goes past unavailable or already answered
  threads. Newly waiting threads join the next review. An included
  thread opens at the selected request, ahead of a saved reading position.
  Carry the original request identity where the computer supplies it. Never
  replace it with a later card in the same thread. A card that loads late
  may take its place. A changed or answered request waits for the person's
  next action. If the original card cannot be shown, explain a sample,
  disconnected or read-only decision, a requested change or a missing
  request. Returning to Overview keeps the
  original filters. The queue cannot grant an approval.
- **Continue on desktop.** A directly paired phone with Full access can
  offer a live thread, message, working-tree file or changed line to a window on
  the owning computer. Only explicit acceptance there opens it. Follow
  [remote client authority](remote-client-authority.md) for validation
  and expiry. A location carries identifiers only.
- **Continue on phone.** A local desktop can offer a thread, message,
  changed file or line, or a design from Design Studio to one directly
  paired Full phone that has checked in since startup. A design opens its
  Canvas at that design in the thread's Canvases sheet, under the Canvas's
  title, read through the phone's own pairing. The in-app notice expires after one minute. The phone
  must be unlocked and in front to receive it. Open rechecks the exact
  target on that computer. Dismiss leaves the screen unchanged. Follow
  [remote client authority](remote-client-authority.md) for pairing,
  delivery and validation. No push or queued action. Show the recipient and
  acceptance window before sending. A fresh offer after expiry requires a
  new choice of device and a new decision about including draft text.
- **Drafts and history between screens.** In either direction, Include draft
  copies only unsent text for one offer. Open with draft accepts it once
  into an empty composer. Keep the original and never replace another draft
  or send automatically. Remember Project and view in Thread details and
  on desktop under Continue on phone requires both devices to opt in.
  Show the last participating device and offer its recent conversation
  or working Review. The owning computer forgets visits on opt-out and
  clears choices and history on restart. Exclude Leave no trace threads.
- **Review changes.** Swipe horizontally or use Previous and Next in a
  pull request or thread diff. Failed checks lead to the affected runs.
  Ask before opening a run's HTTPS details outside Octant. In the pull
  request, attach drafts to a file, side, line and reviewed head. Preview
  the review before posting. When the head changes, require the person to
  move or drop stale drafts. A view without a current action context
  remains read-only.
- **Agent Activity.** Both Home Screen widgets put approvals, questions and
  failures first across paired computers, each state in the ink the app has for
  it in the default theme. Other rows follow the device's
  arrangement: by status in List, by checked Project name (computer label
  when hidden) in Projects. Open threads at rest fill the rows that no active
  thread needs, the last moved first and always after the active ones
  (maintainer request, 2026-12-27). They count as nothing in the summary and
  never go out of date. The iPhone shows when each last moved: the time today,
  the weekday within a week, otherwise the date. With nothing to count, the
  iPhone says **All caught up** only while every computer's reading is in date.
  After that it says when the oldest was **Updated**, in the same way, and
  before the first reading it claims nothing. A row at rest needs its name, so
  a computer whose names are hidden lists none. When that leaves a widget
  empty, it says so and a tap opens Settings › Notifications. The phone publishes rows within Focus independently
  of transient search and list filters. On iOS 17 and later and Android each instance can follow
  a separate saved view by computer and stable ID, or a collection on the
  device. The widget requires every member. If one disappears, keep the
  selection unavailable. Use a numbered collection unless every computer
  allows names. Each computer retains its own deadline from the last
  successful list read. A computer out of reach keeps its rows under that
  deadline, so opening Octant never empties the widget (maintainer request,
  2026-12-27). After a restart the list kept on the phone stands in, with its
  last movement as the read time. Write nothing until that list and the name
  choices have been read. A computer that is removed or signs the phone out
  loses its rows at once. Use the oldest
  member update for the heading. Choose **View** in the
  iOS widget editor or tap the heading on Android. A missing view stays
  unavailable until reselected or restored. The phone applies the view before
  counting and selecting up to six rows per computer, five of them active. A notification without
  Project membership cannot change a filtered snapshot or extend its deadline.
  Widget data omits raw Project IDs. Filter, thread and Project names require
  that computer's **Show thread names** choice, off by default. The picker
  otherwise distinguishes views by computer and number. Medium and large iOS widgets
  and the resizable Android widget open each row through the session gate.
  The unfiltered background opens Threads. Unfiltered small and Lock Screen
  widgets open the first thread when present. The iPhone's Lock Screen takes a
  rectangular widget with the first thread, a circular one with the most
  pressing state and its count, and a line of text beside the clock with the
  counts. The last two open Threads when nothing is active. A filtered background or
  single-target widget opens Activity on that view. The link carries one
  encoded opaque ID in `octant://threads/view/<id>`. After unlock match the
  entire ID to a current saved view or complete collection. If missing, show
  the unavailable state until explicitly changed. The widgets offer no mutations. Each computer's
  unfinished rows become out of date after ten minutes.
- A paired phone can [refresh changed rows](host-reads-and-commands.md#sidebar-navigation-reads) on the current shelf. Keep up to eight exact queries per transport, separating each mode selection from the all-mode list. Replacing the transport discards pending answers and their baselines. When a connection renews silently, the host replaces a baseline from the old session in full. The phone still pages older rows separately.
- **The list stays current while it is in front** (maintainer decision, 2026-12-13). For each computer whose session acts as its person, the phone follows the Machine change feed while Threads, Inbox, a counted list or a thread is in front and the app is active. It re-reads that computer's thread list for the modes a notice names, at most once per five seconds, and reads it whole on an approvals notice or `snapshot-required`. It skips a focus read for a computer whose feed stayed open since its last read. It reads the list through `GET /api/thread-list`, and through the mode bootstraps from a host without it or for a session that does not act as the person. Until a computer has said how its session stands, the phone asks it for the list, so the first read after a launch is bounded too; a computer that refuses the list or lacks it is read through the bootstraps from then on. A narrowed read counts only its own modes’ settled threads. If it first finds threads held back, the phone reads the whole list on that computer before replacing rows. While that list spans pages, even a notice for one mode refreshes the shared boundary across all modes in one read. A changed cursor or total invalidates loaded and pending pages. **Show older settled** resumes from the new boundary. Overlapping pages show each thread once by computer, mode and thread ID. The phone asks only computers in the current view. A filtered list offers the next page even when no settled thread matches yet, and omits the computer-wide count because it includes threads outside the filter. Urgent shows no settled threads. Older settled and archived pages are read on request, held in memory and never kept. The phone asks each paired computer whether its session acts as the person (`GET /api/remote/auth/device`) when it first sees that computer, so the list, the feed and the archive do not wait for a thread to be opened. **Archived** opens from **More** on the phone or from the list title menu in the sidebar. It has no row of its own. If the page has nothing to show and a computer's archive could not be read, or a computer did not answer whether the phone acts as its person, the page says so and offers **Try again** instead of an empty list.
- **An open thread's asks follow the same stream.** While a computer's stream is
  open, the thread's cards for approvals, questions, proposals, offers, secrets
  and credentials read when the thread opens, when a notice says an ask moved,
  when the app returns to the front and otherwise every thirty seconds. Asks
  that an older computer does not announce (credential requests, credential
  commands, a computer link and an incoming move) read every ten seconds
  instead. The cards that show what a turn asks also read when a notice names
  their mode. A burst of notices costs no more reads than the timer would, and a
  notice during a read earns one more. After a failed read, and whenever the
  stream is not open (a dropped stream, a busy or older computer, or a session
  that may not follow), each card reads on its own timer every two or three
  seconds, or ten for an incoming move. A change between the two never blanks a
  card. The computer answers a new stream at once, also with nothing to say, so
  a quiet one counts as open. A stream that has said nothing for ninety seconds
  is opened again from where it stood, because a computer that lost its power
  looks the same as a quiet one.
- The host is authoritative for mode, Project, thread, provider, approval, and
  Done. The phone is a remote principal with a revocable device key, and once
  authenticated it is the person on a host whose own person paired it; it runs no
  agent loop, holds no checkout or provider credential, and has no filesystem
  root. Every phone mutation is checked and journaled on the host with its
  principal.
- A new phone capability is a new remote input or output on an existing host
  route class, admitted by the fail-closed remote route classifier
  (`apps/server/src/remoteRoutePolicy.ts`) and refused on every route it does
  not name. On a host whose own person paired it the phone may do what a
  local window may on every route the listener forwards, choosing Full
  access included, with no extra unlock
  (maintainer decision, 2026-11-12;
  [Architecture: Remote clients](remote-client-authority.md#remote-client-authority-and-pairing)).
  The phone asks each host what its session is (`actsAsHostPerson`) and reads
  anything but a plain yes as restricted. On a host that cannot prove its person
  paired the phone, local-host-required actions stay unavailable.
- Pair each computer directly. The app holds no groups. One that joined an
  [earlier group](hub-and-spokes.md#an-earlier-group-of-computers-ends) removes, on
  its next start, the group's own computer and the computers the group introduced,
  with the keys it held for them. A computer that was also paired directly stays.
- **Companion-focused scope (maintainer decision, 2026-12-11).** Mobile is a
  first-class companion focused on everyday work on the go: threads of every kind, diffs and pull-request review, tool approvals, Browser prompts and
  folder requests, access activity with its change notices, Canvas viewing,
  editing, tags, snapshots, public links, and design network controls, moving a
  thread to another computer and sharing it by link or with a visitor
  ([Linked computers](hub-and-spokes.md#moving-from-a-phone), maintainer request,
  2026-12-26), Browser
  and Simulator observation/control, the quick terminal sheet, saved Project
  actions, HTML import in text threads, and No-project scratch-folder thread starts and
  promotion. Host administration — packages and extensions, providers and API
  keys, managing paired devices, artifact replica rings, Octant Shield routing,
  and listener controls — intentionally lives on desktop and paired browser
  rather than on the phone.
- A notification is awareness, never authority. Actions open the app behind
  its ordinary session and vault checks. **Review** opens an approval at its
  card. **Reply** on a waiting or completed thread and **Follow up** on a
  failure focus the composer. These actions leave the card and draft intact.
  **Snooze** on a failure or completion asks the computer for the current
  thread and opens the preset picker without opening the conversation or
  marking it read. It requires a separate choice in the app. An unavailable
  thread, read-only session or pending decision gives a reason instead.
  Nothing is approved, denied, sent or changed by tapping a notification.
- Revoking a device on the host ends its sessions, streams, and notifications
  together. Disconnected or stale hosts present read-only, and the phone holds
  nothing to do later, including through a notification path, with two
  exceptions: messages the person wrote, with their files, and the new threads
  they start (maintainer decision, 2026-11-25; maintainer request, 2026-12-26),
  and pages kept to read (maintainer decision, 2026-12-13). Neither carries
  authority.
- **A message may wait on the phone.** A plain follow-up to an existing thread,
  written while its computer cannot be reached, waits on the phone and is sent
  when the computer's session is ready, the app is unlocked and in front
  (`apps/mobile/src/outbox/`). Never an approval, an answer, a stop, a merge, a
  setting or a row action, and never from a pairing that may only watch or a
  session the computer rejected. The demo keeps its own samples in memory and
  sends them nowhere. It goes through
  the thread's queue on the computer under one id for every attempt; the
  computer keeps the ids it accepted, so it takes the message once even when an
  answer was lost. The computer decides when it arrives, and a refusal brings
  the message back with the reason, holding the thread's later ones. One written
  more than a day ago waits for the person to say it still applies. It is shown
  as waiting in its thread and its row, and can be edited or deleted; one that
  was sent without an answer can be deleted, which says it may have arrived. The
  phone keeps at most 50, sealed under a key in its secure storage, and drops
  them with their computer. Each is bound to the pairing it was written under:
  another computer under the same id never gets it, and a new pairing with the
  same computer waits for the person. Nothing is sent before it is kept as sent,
  and nothing the person deleted leaves the phone afterwards.
- **Files wait with their message** (maintainer request, 2026-12-26). Each is
  sealed in a file of its own, in 1 MiB pieces under a key of its own that only
  the sealed list holds (`apps/mobile/src/outbox/sealedFiles.ts`), so the list
  carries names and never bytes, and one file at a time is in memory.
  - The computer's limits hold and are said while files are chosen: 10 MiB each
    and 20 in a message. Everything waiting together holds at most 200 MiB,
    which is one fullest message, and 64 MiB of the phone stays free.
  - A file is kept before the list names it and deleted after the list no
    longer does. One that no message names is deleted when the list is read.
    Deleting the message, removing its computer or a list that cannot be opened
    deletes its files.
  - Once the computer is back, each file goes up under the id chosen when the
    message was written, and only then does the message enter the thread's
    queue. The computer answers the same bytes under the same id with the
    upload it already has, so a lost answer makes no second file or message.
  - A file the computer refuses, or one the phone lost, brings the message back
    with the reason and the other files still there. Edit opens the files into
    the composer and takes the message off the list only once they are.
  - One entry that cannot be read is left out; the rest of the list stays.
- **A new thread may wait** (maintainer request, 2026-12-26). While the chosen
  computer cannot be reached, Send on New thread keeps the thread with its
  first message and files, for every kind of thread and a folder of its own, with
  the Project, model, options and workspace the page held
  (`apps/mobile/src/inbox/waitingNewThread.ts`). The thread's id is chosen then
  and the computer makes it once for that id, so a retry finds the thread it
  already made. It waits only on the standing that computer last gave this
  phone, and the computer decides again when it arrives: a Project it no longer
  has brings the thread back with that reason. What only the computer can
  answer while the person is on the page does not wait, and the page says so:
  a terminal session, a coordinator, a checked or linked branch, a to-do, and a
  first send that was never answered. Edit reopens New thread under new ids.
- **Outbox.** Unfiltered Overview shows the phone-wide queue while it is
  nonempty. Inbox shows it only while a message may need the person: refused,
  unconfirmed, unsaved, for a computer that must be paired again or updated,
  or the first of a thread that has no row yet to say that it waits. One that goes by itself reads To send on its thread
  (maintainer request, 2026-12-27). Group by computer, mode and thread, with waiting,
  held, refused and unconfirmed messages distinguished from unsaved changes.
  Separate Edit and Delete with full touch targets. For an unattempted
  deletion, remove it from the persisted queue and offer Undo for six seconds.
  Keep its position and sealed files until that offer ends. A later message
  in the same thread cannot pass it. Require confirmation if it may already
  have reached the computer. Editing opens the original thread. Only a refused first message in a
  ready, writable thread offers individual retry with the original ID.
  Warn before deleting an attempted message. Open at the first blocked
  entry. Offer Replace and Remove for files in a refused message that
  has never been attempted. Preserve the message identity, computer,
  text and position. Keep it blocked until the person sends it again.
- **The thread list outlives a restart** (maintainer decision, 2026-11-25), so
  a message can still wait after the app was closed. For each paired computer
  the phone keeps its newest 500 threads, their Project names and what that
  computer last said this phone's session may do, sealed under a key of their
  own in its secure storage (`apps/mobile/src/inbox/keptThreads.ts`). They
  are bound to the pairing they were read under: a computer paired again,
  under its key or the phone's, a computer taken off the phone, or one that
  rejected it gets nothing back. Whether a turn runs, an ask waits or a thread
  was read is not kept, so a snooze set during a turn still running holds until
  its wake time. A restored row can regain its unread dot from the local
  cursor. Keep it out of Finished and Settle all until the computer reports
  its current state. The kept session only lets a message or a new thread wait.
  The computer checks the session again when it arrives.
- **Unsent drafts outlive a restart** (maintainer decision, 2026-12-13). The
  words in a thread's composer, with their file mentions, and the New thread
  message with its mode, one per computer, are sealed under a key of their own
  in the phone's secure storage (`apps/mobile/src/inbox/keptDrafts.ts`). They
  are written about a second after the last change and when the app leaves the
  front. Keep safe display names for missing attachments under the same
  retention rules, even before the first word is typed. Keep no upload
  identifier, file path or bytes in the draft. Reattach or explicitly remove
  each missing file before sending. The words a send left without a clear
  answer are kept with the draft, so a Send after a restart is still taken
  once. The phone keeps at most 100 drafts of up to 32 KB each, the most
  recently changed first; a longer one stays only while the app runs. Each
  draft is bound to the pairing it was written under. It is dropped after 7
  days without a change, with its computer, and when that computer is paired
  again or rejects the phone. A draft also goes when its computer says the
  thread was deleted or purged. The phone asks once a drafted thread leaves its
  list, and about the same thread at most every ten minutes, because that list
  is bounded and a missing thread may only be older. A folder or checkout draft stays
  while the computer has an archived Project of that mode, whose threads its
  lists leave out. A draft of a thread the computer's Leave no trace
  list (`GET /api/person-memory`) names, and a draft whose words hold
  secret-shaped text, stay in memory and are never written; a computer that
  cannot be asked keeps the answer it last gave in this run. That answer is
  held in memory only, so until a run has read a computer's list, the drafts
  the phone already kept for it stay kept and a new one stays in memory. A
  kept draft is never sent and never enters the
  outbox. Only Send does that. The demo keeps none. Reopening New thread
  preserves a draft's computer, original kind and chosen Project. Confirm
  that destination is still available before sending. Changing computer or
  Project clears the previous checkout, linked branch and terminal session.
- **Return to a recent thread** (maintainer decision, 2026-12-17). While
  unlocked, the phone and iPad keep up to ten recently left transcripts in
  memory, most recently left first. The whole view, including earlier pages
  and the text a checkout thread reuses on refresh, must fit in 2 MiB. Before keeping
  or reopening a view, check the same Leave no trace list as for offline
  pages. The answer must come from this unlocked session and be less than
  a minute old. If the list is unavailable, refused or names the thread,
  or if any part contains a detected secret, drop the whole view and any
  previous copy. A redacted replacement could outlast the refresh in checkout threads.
  A complete list drops missing threads, including any still open. A
  computer that rejects the phone, is removed or is paired again loses
  all its entries. Lock or restart clears these views. The demo keeps none.
- **Recently read pages can be read offline** (maintainer decision,
  2026-12-13). The phone keeps the transcript page it last loaded for each of
  the 30 threads read most recently, and the detail and diff it last loaded
  for each of the 30 pull requests read most recently. Each page is sealed
  under a key of its own in the app's cache, and the list of them under
  another key (`apps/mobile/src/inbox/keptPages.ts`). A thread page is kept
  only after this session read the computer's Leave no trace list
  (`GET /api/person-memory`) and the list did not name the thread. A session
  that cannot read that list keeps no thread pages from that computer, and a
  thread marked later is dropped once the list names it. Secret-shaped text is
  replaced before a page is sealed. Asks, secret cards, credential requests,
  review guides and composer state are never part of a page. A page over 2 MiB
  is not kept. Pages are bound to the pairing. They are dropped with their
  computer, when it is paired again or rejects the phone, and when a complete
  read of its current thread list no longer holds the thread, so a page of an
  older settled or archived thread lasts only until the next complete read.
  While the computer cannot be reached, a kept
  page is shown under "Saved <time>", read-only, and no action on it is
  offered. A thread says that, and everything else about its connection, in one
  strip above the composer, so it is in view wherever the transcript is
  scrolled. The strip names the computer, holds the same words through every
  retry, says when the page was saved and whether a message written now is sent
  later, and offers **Try again** where the phone can retry
  (`apps/mobile/src/inbox/thread/threadConnectionNotice.ts`). A saved thread page offers no view that needs the
  computer (Changes, Files, Terminal, playbooks, Views and panes and Thread
  details); the linked pull request stays, with its own saved page. When the
  computer returns, a thread with no page from this run is read again. What the
  computer says once it answers replaces the kept page: a pull request
  detail it answers and refuses drops the saved page instead of standing in for
  it. A saved page is read back through its contract schema, and one that no
  longer decodes after an app update is dropped. After
  a restart, Pull requests lists a computer out of reach with the pull requests
  whose pages were kept. Say which page or diff is saved. The demo keeps none.
  A library result gives no permission to retain an artifact or its media
  offline. Load content from the original paired computer when it is reachable.
- **Artifacts.** The same library works as a place and from a thread.
  Keep the computer visible and hold that selection through connection
  changes. Use the host's search, type, tag and truncation information.
  Keep the selected tag, result count and rows consistent. Use a native search
  button on device. Name chart series in full screen and keep View data
  available. Match numbered stops to map labels. Offer a static swimlane
  preview with lane and connection text. Flag known computer-only items
  before opening.
  Use the supplied static previews with a type icon when absent. Opening a
  list must not download each file. Keep the way back to the filtered
  library within reach while reading a long artifact.
  List authorized images and clips with a date. The selected item opens
  directly. Keep documents and inert previews separate from file downloads,
  export and publishing. A desktop-only result explains where to open it.
  Reading a version is read-only. Compare it with the current document.
  Name the changed items, show old and new readings in their original units
  and restore the reader's position. Render charts, diagrams, coordinates,
  tables, saved spreadsheet values, decks, designs and boards with a text
  or data alternative where available. Zooming and inspecting content never
  grants edit rights. Copying a snapshot creates no link. Before publishing
  show the version, destination, audience and any known import removals.
  Recheck the version before accepting a publication. A changed document
  requires a fresh review.
- **Remote tools.** Keep the selected pane and file with the thread when it
  changes width. Search offers the available tools in that context. Keep the
  active terminal or remote device visible. Drop pending input when its
  session or control state changes. Browser downloads show the location
  reported by the computer or the reason it refused the file. Opening a
  receipt leaves the page in place. Only an eligible interactive session with a
  folder or Git checkout offers Preview for a supported workspace download.
  Recheck the entry in Downloads and the original size and digest before
  display. Folder PDF previews use extracted text. Other locations and
  unsupported files retain the computer location. The receipt never grants file access.
- **Sheets and review tools.** Align Thread views sections and controls to
  one 16-point inset. Keep the pane selector above the pane's scrolling
  tools. An open diff has a single virtualized scroll area. Group Insert
  references, snippets and recent prompts separately. Keep branch, revision
  and target visible before creating a pull request. Distinguish review
  decisions, check counts and forge state. Preserve the filename when a
  changed path must shorten.
- Sensors (camera, microphone, photo library, files) are touched only on an
  explicit, visible user act, never in the background, and their permission
  strings name each use.
- The app receives no over-the-air code updates; every build carries its own
  JavaScript. An update channel is a code-delivery channel and would need its
  own signing design.
- Optional native pieces (push transport, recorders, pickers) reach the app
  through the ports in `apps/mobile/src/notifications/`,
  `apps/mobile/src/security/`, and `apps/mobile/src/voice/` (the recorder) and
  the host through `PushDeliveryTransport`;
  vendor wire formats stop at those adapters. Per the
  [plugin boundary table](plugin-boundaries.md#plugin-boundaries-and-remaining-extraction),
  only presentation and optional adapters are extraction candidates; push
  policy, redaction, and device lifecycle stay host-owned.

## Exists today

| Area | Current state |
|-|
| iOS distribution | Internal TestFlight through EAS (`apps/mobile/eas.json`, `.github/workflows/mobile-testflight.yml`); every build enables App Groups for the share extension's own group (`group.app.octant.mobile.share`), and the App ID enables no other optional capability until a build is made with push on (`OCTANT_MOBILE_PUSH=1`), as [Phone rules](#phone-rules) describes |
| Android | Package `app.octant.mobile`, built by the `android-internal` EAS profile (signed APK, internal distribution, keystore in EAS) from the manually dispatched `.github/workflows/mobile-android-internal.yml`; no backup, no overlay or location permission. Uses Material 3 DayNight (`Theme.Material3.DayNight.NoActionBar`), edge-to-edge drawing, predictive back (`enableOnBackInvokedCallback="true"` via `plugins/withOctantAndroidMaterial.ts`), Material 3 top app bars, bottom sheets, menus (`@expo/ui/community/menu`), segmented controls and filter chips (`@expo/ui/jetpack-compose`), system font scaling, and explicit light/dark tab bar glyph tints (`PlaceTabs.native.tsx`). The app's own text and its bar titles are drawn in DM Sans at weights 400, 500, 600 and 700, bundled as one family by the font plugin (`app.config.ts`) and named by the app's `Text` and `TextInput` (`src/ui/Text.tsx`); iOS keeps its system font, and controls Android draws itself (menus, segmented controls, chips, alerts) keep the system's (maintainer decision, 2026-11-30). The in-tree `octant-device-protection` module sets the secure window and reports key storage; `octant-native-ui` opens cached preview files through a private `OctantFilePreviewProvider` (`FileProvider`) and handles hardware keyboard shortcuts; pinned TLS (`modules/octant-pinned-tls/android`) is exercised on a JVM against a real listener by the server pairing smoke test, which CI's server job requires. CI resolves the Expo configuration for each release profile. No EAS build or device acceptance yet |
| Push contracts | `packages/contracts/src/remotePushNotifications.ts`: v2 registration (`version: 2`, platform, direct platform token, per-kind preferences and opt-in `threadTitles`), `RemotePushStatusV1` availability (`GET /api/remote/auth/push-token`, with `liveStatus: false` from a host that sends a phone its alerts and follows no live status for it), `PushAlertV2` and `LiveStatusV1` message shapes, the live-status registration (`activityToken`, `pushToStartToken`, Android `channelId`) and its receipt's `delivery` answer (`starts`, `updates` or `none`), `host.push-sender-changed@1`, and the journaled delivery receipt |
| Push policy | `packages/domain/src/pushLabelPolicy.ts` and `packages/domain/src/pushNotificationPolicy.ts` enforce the single branded `CheckedPushMessageV2` builder under [decision M2](#maintainer-decisions) (closed status words and computer label; thread/project/automation names only for a phone that opted in; every free-text field checked against secret patterns and exact held host secrets, failing closed to a generic placeholder if the check cannot run), deduplication keys, per-device rate limit, and urgency |
| Push on the host | `GET`/`PUT`/`DELETE /api/remote/auth/push-token`, `GET /api/remote/auth/push-deliveries` (64 KiB cap, no query params, principal-scoped, rebuildable `push_delivery_recent` projection bounded to 7 days and 100 entries excluding `destination-gone`, cleared when a thread is purged), and `PUT`/`DELETE /api/remote/auth/live-status-token` (`remoteHttpAuthentication.ts`, agent grants refused) store v2 alert and per-computer live-status registrations per `{hostId, deviceId}` in owner-only `remote/push-registrations.json` (`apps/server/src/remote/pushNotificationTokenStore.ts`), each live-status registration with the host's own notes (the Apple broadcast channel it made for that phone's card and whether it starts the card), clearing legacy v1 records on upgrade and dropping every token on revoke or sign-out (with a best-effort Live Activity `end` to a card the phone drew, and an `end` on the channel of a card the host started, repeated until Apple takes it, before that channel is deleted). Any host sends directly to APNs (alerts, the `liveactivity` push type on `<bundleId>.push-type.liveactivity`, and broadcasts on a channel it made for a card it starts) and FCM (alerts and data-only live status with no `collapse_key`) with its own keys (`packages/push-sender`), or hands the same to a [phone notification service](octant-connect.md#phone-notifications) with the alert's words encrypted for the phone (`servicePushDeliveryTransport.ts`, `sealedPushText.ts`), as the person chose (`apps/server/src/push/routedPushDeliveryTransport.ts`, `pushSenderService.ts`, `pushSenderRoutes.ts`, `remote/push-sender-setting.json`) via Settings › Notifications › Phone notifications; ordinary threads (`threadNotificationDeliveryService.ts`), live status (`liveStatusDeliveryService.ts`: skips unchanged state, priority 10 at once max 12/hr for urgent, priority 5 max every 30s for working/done, 10m stale refreshed at 8m while working or waiting, end 15m after work rests and at 7h 45m, start by push at most once a minute and six an hour), and Automation runs (`automationNotificationDeliveryService.ts`, delivering to all standing phones and journaling `remote.push-delivery-recorded@1` for runs with a `threadId`) check every free-text field against `heldSecretValues.ts` before sending. A [linked sender](hub-and-spokes.md#phone-notifications-between-computers) re-checks every free-text field before sending with its own credentials |
| Push on the phone | `enablePhoneNotifications.ts` checks host v2 push status (`GET /api/remote/auth/push-token`; older hosts returning 404/405 clear stale registrations and show "Update Octant on <computer>") and registers the phone's platform token directly with each computer, with per-kind toggles (approvals, waiting, failures, completions, new devices), **Show thread names** off by default and per-computer **Live status** on by default on an iPhone, and on Android wherever the computer can send to the phone (`PushNotificationsPanel.tsx`, `liveStatusPreferences.ts`, `useLiveStatusSync.ts`; see [Live status start](#live-status-start)); removing a computer, revoking, or signing out clears notifications, ends Live Activities / ongoing notifications, deletes live-status tokens, and drops widget rows immediately. The in-tree `octant-push` module (`apps/mobile/modules/octant-push`) is the native port (`mobileNotificationPort.native.ts`): system permission, Apple/Firebase token, the key pair each computer encrypts alerts to when it sends through a service (`NotificationKeyVault`, `SealedPushText`), iOS notification service extension (`OctantNotificationService`), iOS Agent Activity widget & Live Activity extension (`OctantStatusWidgetExtension`, Home Screen small/medium/large, Lock Screen rectangular/circular/inline, Dynamic Island compact/minimal/expanded; snapshots stored under App Group `group.app.octant.mobile.status` `Library/Caches/` with `isExcludedFromBackup = true` on every write; unfinished rows read `"Out of date"` at 10 minutes), Android Home Screen widget (`OctantStatusWidget.kt`), Android direct FCM v2 alert & ongoing notification / Android 16+ Live Update receiver (`DirectNotification.kt`, `LiveStatusNotification.kt`, `OctantMessagingService.kt`, scheduling a stale-deadline redraw at `staleAt`), and Home Screen quick actions (**New thread** and **Inbox** via iOS `UIApplicationShortcutItems` and Android `shortcuts.xml`, opening behind the normal vault gate with zero mutating actions). Inbox renders **Recent notifications** below "Needs you", merged across connected computers newest first with titles read strictly from the phone's own session (`"No longer available"` for removed threads) and honest notices for stale or non-pushing hosts (`apps/mobile/src/inbox/recentNotifications.ts`). Which way reaches a computer is chosen by the phone itself, and per-host own-device key rotation and sign-out live under each computer's page (`DeviceRevokePanel.tsx`) |
| Capture | All threads attach a camera photo, a library image, an explicit clipboard image paste ("Paste image" in `AttachSourceSheet.tsx`, never peeking in the background), or a document-picker file (`apps/mobile/src/inbox/thread/pickAttachment.ts`, `useThreadAttachments.ts`) through each binding's own attachment route (`packages/client-runtime/src/mobileAttachmentClient.ts`), offered only for media the thread's model takes. Every mode accepts a file of any type from a paired device within the 10 MiB bound (`remoteRoutePolicy.ts`), and the host removes image metadata from every paired image upload before a route sees it (`apps/server/src/attachments/imageMetadataRemoval.ts`, applied in `authenticatedProductRoutes.ts`). A picture sent with a message shows as a picture under it for all three bindings and opens larger on a tap (`SentAttachments.tsx`), from a smaller picture its computer makes (`apps/server/src/image/attachmentPicture.ts`); any other file shows its name. The camera and photo-library permission strings name both uses; the physical-device camera pass is a maintainer gate |
| Share into Octant | Text, links, images, and files shared from other apps on iOS (`OctantShareExtension` share extension in `apps/mobile/modules/octant-share/share-extension/`, App Group `group.app.octant.mobile.share` only, no Keychain group, saves and says `"Saved. Open Octant to send."`) and Android (`ShareReceiverActivity` with `SEND` / `SEND_MULTIPLE` intent filters and no extra permission, opening bare `octant://share`) are staged locally and validated by strict `ShareManifestV1`, UUID folder, non-symlink regular-file checks, matching sizes, and byte-level MIME recheck (`apps/mobile/src/share/`). `SendToSheet.tsx` opens behind `AppVaultGate` over `MobileSessionContext`, lists paired computers (disabling stale, unreachable, and restricted ones with the reason), offers New thread (creating the thread only on Send), open threads, and the `ShareDestination` union (`new-thread \| thread \| bot`), populates the composer without auto-sending or marking text typed, uploads via `useThreadAttachments.ts` and the existing mode attachment routes, and cleans up after sending, on Discard, after one day, and when the last computer is removed. Physical-device share passes on iPhone and Android are maintainer gates |
| Voice | The listener forwards `/api/speech/status`, `/api/speech/transcriptions` and `/api/speech/synthesis` to a paired device; `speechRoutes.ts` holds each device to its own budgets and bounds, and serves read-aloud only to a device the host's own person paired at Full (maintainer decision, 2026-12-13), as [Voice](#voice) describes. The phone composers draw a microphone only while the host reports transcription `ready` (`apps/mobile/src/voice/`), recording through `expo-audio`; `app.config.ts` names the one microphone use. An agent reply offers Read aloud while the host reports synthesis `ready` (`apps/mobile/src/voice/readAloud.ts`, `expoReadAloudPlayer.ts`, `synthesizeMobileReply`) |
| Reply detail | The phone draws a thread at its own Reply detail level, else the host's default ([DESIGN.md: Transcript](thread-view.md#transcript)): `useThreadReplyDetail.ts` reads `GET /api/reply-detail` (`replyDetailRoutes.ts`, `settings.read-non-secret`, read-only) when a thread opens or comes back into sight and when the app returns to the foreground, and draws Low until it answers. All five levels draw as [Reply detail](thread-view.md#reply-detail) describes: at Answers only and Failures only a finished turn's hidden steps and tasks wait behind one "N steps hidden" or "N tasks hidden" line that opens them in place. The reasoning panel opens at High and shows its first line at Medium; a settled run of tool calls folds behind "N tool calls" at Low, and a finished call's detail opens at High (`apps/mobile/src/ui/replyDetailPresentation.ts`, `ToolActivity.tsx`). A phone the host's own person paired changes the level (maintainer request, 2026-12-26): a thread's own in Thread details, with Default to follow the host again, and each computer's default in Settings › Threads (`ReplyDetailChoice.tsx`). It sends the host's own settings document back through `/api/shell/settings` with that one field changed and the version it read, so a change made elsewhere in the meantime is not lost; when the host does not take it, the phone returns to the host's level and says so. Any other phone draws the level and offers no choice. |
| Fork and rewind | Every message of a thread the phone opens offers Fork from here and Rewind to here in its long-press menu and its screen-reader actions, and in the row of glyphs under the newest reply (`apps/mobile/src/inbox/thread/useThreadTurnActions.ts`, `packages/client-runtime/src/mobileThreadRewind.ts`), through the host's own commands, as [Fork and rewind](#fork-and-rewind) describes. The phone shows the host's preview and asks once, returns the removed message to its composer, and offers nothing while a turn runs or the host is stale. A checkout rewind offers files under Full access directly, and below Full access for devices paired at Full or Approve and steer by confirming the in-place restore on the phone (`confirmCodeOperationOnPhone`, `code.approve-own-action`); read-only and unproved sessions rewind the conversation only and say why. |
| Message queue | While a turn runs, the composer stays editable and a follow-up joins the host queue through `/api/thread-message-queue/commands`; the queue shows above the composer as the person's own dashed bubbles, up to three lines each, with what each waits on in the desktop's words ("Waits for the next turn", "Sending into the running turn", or "Sending" once it is on its way; "Queued" alone behind a message going into the running turn, which it may follow there) and Send now, Edit and Remove on one line below it, scrolling within a quarter of the screen so the composer stays visible, and a session that may only read sees the rows without those actions (`apps/mobile/src/inbox/thread/QueuedMessages.tsx`, `useTurnControl.ts`, `packages/client-runtime/src/mobileTurnControlClient.ts`); a message the person typed says so, and goes again without that claim to a computer that predates it. A text message is not queued while the person's chosen model or setting differs from the thread's, since a queued message cannot carry it; the phone asks them to send once the turn ends. Each waiting message also offers Send now, which moves it ahead for the next turn (a device paired below Full or by someone else puts its own message behind the messages already on their way and moves no one else's). A phone paired at Full by the computer's own person steers (maintainer request, 2026-12-26): Settings › Threads › **While a turn runs** chooses Steer or Queue on that phone, holding Send or ⌘↩ does the other one, and it also moves messages up and down and pauses and resumes the queue, as [Message queue and Stop](thread-view.md#message-queue-and-stop) says (`apps/mobile/src/inbox/thread/turnSend.ts`, `steeringCopy.ts`, `packages/client-runtime/src/threadQueueRules.ts`). |
| Modes and approvals | For a session the host says acts as its own person, a folder or checkout thread shows its access with the other levels to pick (`apps/mobile/src/inbox/thread/ThreadLevelPanel.tsx`), and one button opens the open thread's Project access and the host's default for new threads (`DefaultLevelsPanel.tsx`, `packages/client-runtime/src/mobileThreadLevel.ts`; a folder thread offers Plan as a checkout thread does, and Plan is never a folder default). Each pick sends the command a local window sends against the version read; Full access shows the warning first, once per host and kept across restarts (`apps/mobile/src/hosts/fullAccessWarningStore.ts`; a list that cannot be read shows it again). A tool prompt the host marked rememberable offers Always allow in this Project beside Allow once and Deny. The host's refusal is shown as worded. A restricted session sees no Access control and only Allow once and Deny. Every ask card above the composer follows the locked neutral recipe from [DESIGN.md: Cards above the composer](../../DESIGN.md#cards-above-the-composer) (`AskCard`, `AskCardHead`, `AskWell`, `AskSlot`). A folder thread draws every pending folder request with the desktop's words (`apps/mobile/src/surfaces/WorkRequestCards.tsx`, `packages/client-runtime/src/mobileFolderThreadClient.ts`): the Plan block, a tool call's action and copyable description, a question, and a questionnaire with Dismiss (one question at a time by default, or all at once as the person chooses and the phone remembers, `apps/mobile/src/surfaces/QuestionnaireCard.tsx`, `apps/mobile/src/approvals/questionnaireLayout.ts`), each answered with the version read; approving a tool call or a plan asks for the phone's confirmation first, and a refusal shows the host's sentence. Checkout threads draw pending checkout approvals (`apps/mobile/src/surfaces/CodeApprovalCards.tsx`, including provider tool approvals, level-change approvals previewing the proposed Thread Plan steps, Project memory confirmation cards, one-use credential requests, saved-command credential runs, and network-access proposals) and inline Thread Plans (`apps/mobile/src/surfaces/InlineThreadPlan.tsx`, `GET /api/plans`, `POST /api/plans/commands`, approving proposed plans with biometric confirmation, and for Full host-person sessions starting, finishing, dropping or reopening a step of an approved plan by name in the sheet its one line opens). From a named coordinator or Project conversation, `CoordinatorWorkerAsksBar.tsx` presents one waiting worker's eligible approvals, questions, and person-addressed escalations at a time with pager controls and **Open worker**, reusing `CodeApprovalCards`, `PendingQuestionCards`, and `WorkRequestCards` against the original worker request and device identity (keeping the coordinator agent out of approvals, advancing on resolution, syncing Inbox and Needs you, blocking offline or read-only answers, and directing protected credential or sign-in asks to the originating worker without exposing secrets). |
| Access and Browser prompts | For a session the host says acts as its own person, each paired computer's Settings panel shows its access activity (devices added, removed and re-levelled, newest first, with who did it) and the change notices a paired device or an agent raised (`apps/mobile/src/hosts/AccessActivityPanel.tsx`, `accessActivityPresentation.ts`, `packages/client-runtime/src/accessActivityClient.ts`): Undo where the earlier state is kept, Revoke the device or End the agent's access (asked first, then confirmed on the phone), and Dismiss, with the host's reason shown when it refuses; it is read while the app is in front, nothing is pushed, and any other session sees nothing. A thread's screen draws each Browser prompt the host lists for it (`apps/mobile/src/surfaces/BrowserApprovalCard.tsx`, `browserApprovalPresentation.ts`, `packages/client-runtime/src/mobileBrowserApprovalClient.ts`): the site, the profile, the direction and files of an upload or download, the agent's reason and the label of a secret it asks to fill (never the value), with only the answers the host keeps for the session (a session that is not the host's person gets the one-time answer and Deny), an approving answer confirmed on the phone first, a script or page-tool arguments shown whole and scrollable (Cancel alone when the card cannot show it in full), a program in a terminal worded as the web words it, no read of the prompts for a session that may only watch, and a plain line when another client answered first, the prompt ran out, or the host refused. |
| Threads | The system bar uses icons with spoken labels. Its default places are Threads, Inbox, Pull requests, and Settings (on an iPad, whose floating bar speaks a tab's title and not its label, each is named in the bar), with Bots keeping its place (second) hidden until its own work lands (`apps/mobile/src/navigation/places.ts`). The app opens on the thread list, with To-dos in its More menu, and Settings is a place of its own (maintainer request, 2026-11-30): a Home page stood first, which showed what needs the person a third way, its counts beside Threads' groups and Inbox, and kept Settings behind a button on it. The overview that page drew (the counts, the threads that need the person first, the computers) is the workbench's stage with no thread open, and on a phone it is what the first place shows before a computer is paired: the welcome and the way to pair. A thread waiting for this device to [approve its move](hub-and-spokes.md#moving-a-personal-conversation) stands above the thread list, and on that overview while the list is out of sight. The workbench's own controls keep Settings, so its places are Threads, Inbox and Pull requests. Pull requests lists every pull request each paired computer's checkout Projects track, in one list (`POST /api/code/project-pull-requests`, refreshed on a pull with `refresh-all`; `packages/client-runtime/src/mobilePullRequestsClient.ts`), grouped either by status — Needs you (failing checks, changes requested, conflicts, a Babysit that stopped), Ready to merge, In progress (drafts, running checks, a merge already queued), and Merged or closed — or by repository, using the desktop's row anatomy at phone scale with native rows and native swipe actions (`apps/mobile/src/pulls/`). The list supports search, state and "Needs my review" filters (when the host reports review requests and the login for the matching forge and address via `GET /api/code/forge-accounts`, with GitHub profiles as the fallback for an older host), sort, computer and Project scoping, and phone-only saved filter views (`apps/mobile/src/pulls/savedPullRequestViews.ts`, create, select, update, delete), with explicit loaded, refreshing, stale, rate-limited, empty, unavailable, and error states where stale or unreachable computers keep their previously loaded pull requests listed, read-only, and marked stale (`reconcileHostPullRequestLists`). After a restart, a computer out of reach lists the pull requests whose detail and diff were saved on the phone, and opening one shows that saved page read-only (maintainer decision, 2026-12-13). The computers out of reach are a warning sign and their count, fixed at the end of the filter line and spoken in full ("2 computers out of reach · showing their last pull requests"), which opens to each computer's notice; as a card over the list they pushed it down every time a laptop slept (maintainer request, 2026-12-27). With nothing listed the notices stand open. A row gives its title the full width, then the repository, author, age and number on one line, starting with Stale where that holds, and says how it stands once on the line under it: what stops it, the count of its checks, what it waits on, its stack and its merge marks. A mark that the count or the group's heading already says is left out, and the computer is named only while the rows listed come from more than one (maintainer request, 2026-12-27). Opening a pull request — from the Pull requests list or from a checkout thread's linked pull request — opens the full PR page (`apps/mobile/src/pulls/PullRequestDetailScreen.tsx`): title, state badge, branches, lines added and removed, markdown description rendered with an interactive task list (toggling checkboxes through the host's optimistic body-hash/updated-at conflict check when the host is live) and an Edit title & description form, reactions on the PR body and conversation items, a read-only **Guide** tab reading the host's review guide (`POST /api/code/pull-request-guides/query`, listing reading-order stops, "Needs your decision" badges, stale/running notices, and a calm empty state when no guide exists, with no billed Write/Rewrite or Viewed controls exposed to paired devices), checks, changed files opening in the shared native diff view (`apps/mobile/src/ui/UnifiedDiff.tsx`) where tapping a diff line adds, edits, or removes local draft inline line comments submitted in one batch with a review (Comment, Approve, or Request changes) or discarded, commits, conversation timeline with open review threads, linked checkout threads (each opening the thread when the phone lists it) plus **Work on this pull request** (`POST /api/code/project-pull-requests/work-thread`, host-person standing enforced, fetching `refs/pull/<n>/head` without touching the primary checkout to prepare a dedicated PR-branch or fork-safe managed worktree checkout thread and link the PR), Babysit controls, actions through `POST /api/code/project-pull-requests/action-context` and `/actions` (comment, reply, batched review comments with optional inline line comments, approve, request changes, request reviewers from host candidates or login, edit title/description with optimistic conflict check, convert to draft or mark ready for review, toggle reactions, close, reopen, and labels when the host action context carries them, showing host answers and refusals in the host's words), and Merge (choosing the repository's allowed merge method: merge, squash, or rebase), Merge when ready, and **Merge stack** under the same freshness, reviewed-head, and owner-unlock checks (`apps/mobile/src/review/usePullRequestMerge.ts`); stale hosts render read-only. While viewing a pull request, periodic and foreground head checks detect when new commits arrive and show a **New commits arrived — Load new commits** banner that reloads the detail, diff, commits, and conversation while preserving unsent comment, reply, review, and draft inline line-comment state. The thread's pull request review panel (`apps/mobile/src/review/PullRequestReviewPanel.tsx`) also reads the host's review guide (`POST /api/code/pull-request-guides/query`), listing stops in order with "Needs your decision" badges and an older-push notice when stale, offering no Write guide or Rewrite controls on a paired device, and opening any anchored or changed file's diff in place. A device the host's own person paired at Full turns Babysit on for one linked thread, choosing required or all checks as the desktop dialog does, or off, each after a confirmation (`setMobilePullRequestBabysit`, `POST /api/code/project-pull-requests/auto-fix`); a Babysit that stopped restarts only from the stop the phone just read (`expectedStoppedAt`), and the host binds the watch to the phone's paired session as it does for a window. Other devices are refused by the host. Each place keeps its own stack of native screens. The bar steps aside in an open thread and in New thread, whose foot is the reply field, and returns on Back (`tabsHidden`; maintainer request, 2026-12-27). Inbox carries the count of threads waiting for the person, as on the workbench's rail (`useInboxCount`). On iOS 26 and later the bar shrinks to the current place while a list scrolls down, and no navigation bar has a fill of its own, so the system's scroll edge effect fades what scrolls under it, with the hard edge under a place's large name. A phone's thread ends below its bar, so its transcript fades over its first 16 points instead, unless the page shows a background picture. The system finds a list only as the screen's first view: a screen's outer view carrying a testID was drawn as an empty view ahead of its list, which hid Threads, Inbox, Pull requests and a thread's transcript from it, so each screen's `ScreenBody` holds its list first (iOS 27.2; `RootNavigator.tsx`, `ScreenBody.tsx`, `PlaceTabs.native.tsx`). The app turns with the device on iPhone as on iPad, so a foldable's landscape inner screen is filled (`app.config.ts`). On a window at least 640 points wide (an iPad, iPhone Duo's inner screen, a foldable opened), the app is one workbench in drawn columns on every platform (`apps/mobile/src/navigation/PadWorkbench.tsx`, `PlaceSplitHost.tsx`). The tonal sidebar holds the list of the chosen place under one line (`SidebarHeader.tsx`): Octant's mark, the list's name and its search (maintainer request, 2026-12-27). The name opens what narrows the list: on Threads the computer, Project, role and arrangement, then thread views, Select and Archived. On Pull requests the place's other list, Issues. It reads as the narrowing choice, in the accent, while one is on. The search is a button that opens into the field in the line's place, stays open while it holds words, and closes with the ×. A mark and its buttons, a line of filters and a search field over the list's foot had stood in three places and left six threads in sight on iPhone Duo. Pull requests, Issues and Inbox keep their filter line under it. The automatic sidebar aims for 32% of the window, between 300 and 380 points, subject to the available space and the Navigation preference. An open inspector takes its room from the list before the conversation, which stays the widest of the three. The trailing controls alone reserve the right safe area. The docked sidebar reserves the left one, and the stage does while no docked sidebar shows. The stage fills the space up to that column, and its text has the same gutter on both sides. A thread and every other page on the stage share one centred column, so going from one to the other leaves the text's edges where they were. A thread keeps its Project's icon, or the Project's small landscape, as its state changes. The selected row has a wider, borderless highlight and the title uses the strongest text colour. Each state keeps its glyph beside its word even when text wraps. Under a drawn Finished heading a finished row shows neither, since the heading says it; the dot, the age and the spoken state stay. Every state is the small field of dots the desktop draws: ember when the thread waits for the person, red when it failed, blue while it works, green when it finished, and quiet for the rest. The word beside it takes the first three, and is quiet otherwise. A screen reader also names the Project in full. The sidebar slides in and out (a jump under Reduce Motion); where the stage would keep less than a phone's 360 points beside it (iPhone Duo's inner screen upright, a narrow iPad window, the inspector open on an 11-inch iPad upright) it slides over a dimmed stage instead, starts closed so the window opens on the stage, comes back when a place is chosen, and steps aside once a thread or pull request opens (`PlaceSplitHost.tsx`, `STAGE_MIN_WIDTH`; maintainer request, 2026-11-30: at 480 points an iPad mini upright, a foldable's inner screen and a large phone on its side each showed one column under a drawer). Turned back to a width that holds both, the sidebar returns as the person left it. The stage opens on the thread that waits on the person, else on the one they had open last, else on the overview (`useStageOpening.ts`, maintainer request, 2026-12-27): the overview said again what the list beside it said. Only an approval or a question counts as waiting, from a list just read on a computer within reach, since opening a finished thread would mark it read. It waits up to two seconds for the computers, decides once, and gives way to a link, a page or a thread the person opens. An overview the person chose stays through a lock and a fold until a thread is opened, and a Snooze from an alert opens nothing behind its picker. The overview is under the stage's own bar (the sidebar button and "Overview"); the mark and Command-1 lead to it and it stays until a thread is opened. It has no button of its own. A thread's bar floats over the transcript, which fades beneath it. While reading earlier turns or typing with the on-screen keyboard the bar folds into a 48-point row, which gives the text the room and puts the title 8 points over the columns' line until the bar opens again. The sidebar button or the second thread's Close button stays beside the thread's title, with Next at the row's end. Text in the bar stops growing at 1.15 times, as in the system's bars. Text fades below the controls so they cannot cover parts of a line. The title and its second line return at the newest turn once the keyboard is down. A phone in one column keeps its system navigation bar. A trailing column on the stage's own ground, with no rail or border, holds the controls (`PadControls.tsx`): New and More as round glass buttons at the top, with the open thread's everyday action as a third (Views and panes where the inspector column fits, else Changes for a checkout thread), and Threads, Pull requests, Inbox (with its count) and Settings in one vertical glass capsule at the foot, the chosen one drawn with its filled symbol and Settings chosen while it or one of its pages is open. A paired computer reconnecting or needing attention, or none paired yet, is a dot on Settings, which says why to a screen reader, not a row in the sidebar. More is the system's pull-down menu (`apps/mobile/src/ui/MoreMenu.ios.tsx`, a sheet elsewhere): the open thread's or pull request's other actions first (Changes, Files, Terminal, its pull request, Details; Refresh), then Go to anything and the places kept off the rail, such as Activity and To-dos; Role and Arrange open from the list's name (maintainer request, 2026-11-29: four rows of controls stacked above the list had pushed it a third of the way down the sidebar). Go to anything opens from compact Threads, the wide More menu or Command/Control-K on either layout. Keep its query through a fold. Offer Resume, match actions, places, saved views, Projects and threads locally, and add message matches as computers answer. Limit each result group of views, Projects, threads and messages to eight. Return opens the first result. Opening a Project sets its computer and Project and clears conflicting list filters and search. Command/Control-F opens scoped Threads search. Where the stage has 760 points or more, a thread row's menu offers Open beside, which shows a second thread to the right of the open one with a close button in its bar; More, the inspector and the keyboard stay with the main thread, and the thread beside is not marked read while it stays open, since the list knows one thread being read at a time. On the iPad the pointer highlights the controls and tints the sidebar rows and Go to anything's answers it passes over (`OctantPointerView` in `modules/octant-native-ui/`), and a right click opens a row's menu. At 980 points or wider, thread views and panes open in a trailing inspector column instead of a sheet while preserving the active pane across resizes (`columns.ts`). Crossing the split width as a window resizes or a foldable opens or closes keeps the open thread and its focused search hit, or the open pull request, and puts it under the pages opened from it (a pull request, Settings), which stay on top, in both directions (`apps/mobile/src/navigation/layoutCrossing.ts`); what the person had typed on such a page is not carried, since the page is opened again. Threads and Inbox keep their search, filters, folded groups, and scroll offset in a per-place store across the crossing, which every screen showing the list follows as it changes, so the iPad sidebar's search field filters the list beside it (`apps/mobile/src/navigation/placeListState.ts`); a kept search shows as a word at the head of the phone's filters, since the bar's search field opens closed, and keeps the sidebar's field open. Android does not restart the activity when a foldable folds, so the same store covers it. The split follows width alone, because React Native reports no size class. It is drawn rather than UIKit's `UISplitViewController` because the only bridge to it, the experimental split in `react-native-screens`, is built only when its pods are installed with `RNS_GAMMA_ENABLED=1`: without that its native side is an empty stub, and opening Threads or Inbox on an iPad crashed the app; with it the columns came up empty (iPad mini Simulator, iOS 27.2, 2026-11-29). A test keeps the experimental import out of the app (`columns.test.ts`). In two-column mode, tapping the already-open thread row scrolls to the newest turn, tapping the same search hit again jumps back to that hit in every thread, a search hit brings the conversation back over an open Browser view, and jumping between search hits keeps the draft and staged files intact (`ThreadScreen.searchHits.test.ts`). A thread's screen offers **Next** in its header while another thread waits on the person, in the order approvals, questions, failed turns, then finished turns not yet opened, each in list order and wrapping (maintainer decision, 2026-12-13), read from the rows already held with no host read, skipping a computer that is out of reach; after an ask is answered it names the thread, **Next: <title>**, and says **Answered** to a screen reader. As a line of its own over every thread it took 44 points from the page (maintainer request, 2026-12-27). On the workbench Next is a button at the end of the title's row, whether or not the bar is folded, and Since last visit stays at the bar's foot. On a phone it is one of the bar's own buttons where the thread has no Changes or Files there, and in More where it has, since a third button left the title too little room; right after an answer it comes back as a line under the bar, **Answered. Next: <title>**. The transcript leaves room for the expanded bar at its head, where its scroll indicator starts, and when landing on a turn. Folding the bar leaves the list's height and scroll position alone. It sits outside the cards above the composer, which it does not change (`NextThreadBar.tsx`, `nextThreadNeedingYou`). Hardware keyboard shortcuts (`Cmd+N`, `Cmd+F`, `Cmd+K`, `Cmd+1`–`Cmd+4`, `Cmd+.`, `Cmd+I`, `Cmd+Shift+J`, `Cmd+Return`) are exposed in the iPadOS system shortcut list via `UIKeyCommand` and handled via `KeyEvent` on Android (`keyboardShortcuts.tsx`, `modules/octant-native-ui/`). **New** beside the bar (on the workbench, at the head of the trailing controls) opens the New thread page from every place with a computer and Project picker (`apps/mobile/src/inbox/NewThreadContext.tsx`), and is off, with the reason at the head of the thread list, while the computer new threads go to takes none from this phone. Threads lists all threads from every paired computer in one list, narrowed by computer, Project and the optional Coordinators filter (`apps/mobile/src/inbox/threadFilters.ts`), with one List, Projects or Groups arrangement remembered on this device across restarts (`apps/mobile/src/inbox/threadArrangement.ts`). The phone lists active threads: an archived checkout or folder thread is not listed, and appears only while it has a waiting ask, so no ask is hidden (`normalizeMobileInbox`; the filter saves drawing and kept-list space, not bytes read). Threads, Inbox and the counted lists are virtualized (`@legendapp/list`, `apps/mobile/src/inbox/ThreadList.tsx`): the groups are flattened into one array of headings and rows keyed by computer, mode and thread (`flattenThreadGroups`), a folded group leaves only its heading, and the list opens at its kept offset. A refresh reads each computer's checkout threads from `GET /api/code/navigation` (a host without it answers from its checkout bootstrap), reads the checkout board beside the bootstraps, shows each computer as it answers, and marks a computer that has not answered in 20 seconds out of reach with the rows it last gave. A refresh reuses the object of every thread that has not changed, so marking one thread read changes only its row, and Projects are read when the paired computers change and on a pull. Returning to a list within 10 seconds of a read reads nothing and still marks the thread just left as read; a pull always reads. Inbox lists what waits on the person with the desktop's All, Urgent, Decide, and Stuck filters, Finished for turns that ended and were not opened since, and Failed for threads whose latest turn failed, which All leaves out (`apps/mobile/src/inbox/inboxFilters.ts`). Only a filter that holds something is offered, with the chosen one, and none where each would show the same threads again (maintainer request, 2026-12-27). Failed is the host's own `latestTurnFailed` fact and is never read from status text: the row reads Failed, below Limited and Working, until a later turn replaces it (maintainer decision, 2026-12-13). The overview's counts are tiles with the icon and count on one line and the label under them at the tile's full width, which stack as full-width rows from 1.4× text (`apps/mobile/src/ui/CountTile.tsx`). Its third count is To review, by the desktop's rule: unread, not working, on no shelf. Unread follows the person across their own devices (maintainer decision, 2026-12-13): a computer that keeps read state sends how far its person has read each thread and whether they marked it unread on every list row it serves the phone, the bounded thread list (`GET /api/thread-list`, `readThrough` and `markedUnread` on each row) as well as the mode bootstraps, so a phone whose session acts as its person on a current computer shows reads made elsewhere and posts its own; the phone keeps how far it has read each thread against the journal position the computer reports, and it counts a thread read when the computer or the phone has read it (`apps/mobile/src/inbox/readCursors.ts`, `isUnread`). Opening a thread here posts that read to its computer (`POST /api/threads/read-positions`), batched, so the desktop stops showing it as Finished. A computer that sends no read state, and one that does not prove its person paired this phone, leaves the phone's own cursors in charge; what a computer had finished when the phone first saw it counts as read. Cursors are kept for every listed thread, up to 5,000 per computer and mode, and a complete read of a computer drops those of threads it no longer lists and those at or below the first-seen baseline, so opening hundreds of newer threads never turns a listed one back into Finished; a thread unarchived later has lost its cursor and may read Finished once (`pruneReadCursors`). A folder thread reports its position in the bootstrap's activity list, as a checkout thread does, so a finished folder turn counts; a computer too old to report it leaves folder threads quiet. A thread open on the phone is read through what it does until it is left. An open text or checkout thread reads its approvals and questions from one `GET /api/pending-requests?threadId=` read every 2 seconds, shared by every card that takes its data from it (`apps/mobile/src/surfaces/useThreadAsks.ts`, [pending requests](host-reads-and-commands.md)); a card for a kind that list does not cover (credentials, secrets, service offers, Browser, extension tools, move requests, proposals, and a folder thread's own requests) keeps its own read, and the outside-content read idles while the app is in the background and reads again as it returns. The counts open exactly the threads they count. All three read one list of threads (`apps/mobile/src/inbox/MobileThreadsContext.tsx`). A thread link opens under Threads, so Back leads to its list; a link the phone refuses leaves the person where they were, with the reason. The arrangements: List lists Pinned, Needs you, Finished, Waiting and Idle, with the desktop's meaning for each heading: Finished is a finished turn the person has not opened (it moves to Idle once opened), Needs you an approval, a question or requested changes, and Waiting a thread the host says waits on something it started, read from `waitingSince`, which covers a pull request and also a watch or a wake-up, so the phone's Waiting holds all of them, where the desktop's heading names a checkout thread's pull request; a review waiting on the person shows in the row's own word and its pull request, not under a heading of its own. The phone keeps these headings where the desktop's default list is a flat run, since groups are easier to scan with a thumb (`apps/mobile/src/inbox/threadArrangement.ts`). List, Projects and Groups keep **Working**, **Snoozed** and **Settled** at the bottom in that order (maintainer request, 2026-12-28). Working starts open. Snoozed and Settled start folded. A pin stays in place while running and a request for input stays above Working. A quiet, counted row opens or folds each group. A group that holds nothing is left out, and Settled also stands in the whole list for the older settled threads a computer holds back. The foot scrolls independently on tall screens and shares the list when space is short, while searching or selecting. Folds and scroll positions carry across a change of columns (`apps/mobile/src/navigation/placeListState.ts`). **Settle all N** at the end of the Finished and Idle headings, shown when the heading holds more than one thread, settles each thread with its own command and version, one at a time, so the host refuses a running or asking thread in its own words; the notice says `Settled 37 · 3 refused`, each refused thread is named, and one Undo re-opens exactly the threads that settled (`useSettleAll.ts`, `settleThreads`). Projects groups by Project with No Project last. Groups, offered while a computer of the person's can keep [thread groups](workspace.md#thread-groups) and turned on by choosing it, lists Pinned, each group with its mark (pinned groups first), Ungrouped, and Working at the foot; groups of one name on several computers or in several kinds are one, a folded group says Needs you or Working for the threads inside it, and an empty group shows only while no search or filter narrows the list (`apps/mobile/src/inbox/threadArrangement.ts`). A thread's long-press menu and Select both offer **Move to group**, and the button on a group's heading opens its name, colour, icon, pin and deletion. Settings › Threads turns groups on for each computer. A row's place and age follow when its thread last moved, which a pin, a rename, a snooze and the Undo of a Settle do not change ([Workspace](workspace.md#thread-visibility-and-completion)). Working and Needs input come from the runtime facts the thread list or the bootstraps carry (`mobileThreadLiveState` in `packages/client-runtime/src/mobileInboxClient.ts`), never from a thread being open; the desktop's Priority group (unread and follow-up) is not shown because the bootstraps do not carry those facts. A row has one of two heights (maintainer request, 2026-11-30: at one height a shelf of settled threads took the room of the few that need the person, and a thread's age stood where a waiting thread's state stands, so no column could be read down). A thread in play is a full row: its Project's letters, up to two lines of title with its age aligned to the first line in a column of its own at the end, a dot at its leading edge while it has turns the person has not read, under the title its state in words (taken from the host's own facts, never from text: Limited with the time to its reset while the provider's reset is ahead, Waiting from `waitingSince`, and Failed from `latestTurnFailed`, ranked as the desktop's sidebar ranks them with Failed after Limited, and Snooze ended after Failed until the thread is opened, whatever opened it, which tells its computer) before the computer, which is named only while the list holds threads from more than one (maintainer request, 2026-12-27), and, when the person's computers offer more than one provider, the mark of the provider that answers it. A checkout thread pairs its pull request number with its branch on the last line, or on the state's own line where no computer is named, and a quiet thread with nothing under its title takes one line. With a detached head the number stays beside the computer. At 1.4× text and above the title has up to three lines, the age moves below it and the pull request gets a line of its own. The branch comes from the checkout board's card and is absent for a detached head (`apps/mobile/src/inbox/ThreadRow.tsx`, the provider read from each computer's own directory, `rowNamesProvider`). A settled thread is one slim line, its title and how long ago it settled, and a screen reader still hears the rest. Ages read on [the desktop's scale](workspace-presentation.md) (now, 12m, 5h, 3d, 2w, 2y) and are spoken in whole words. Beside Working the age counts from the turn's start. A snoozed row's column says when the thread wakes, after a small clock, and the clock alone where nothing wakes it; it stays where ages are hidden. Every row, count and shelf follows one clock that reads the time as each minute starts, stops in the background and reads at once when the app comes forward, so a snooze that runs out moves its thread with no word from the computer (`apps/mobile/src/inbox/useMinute.ts`). Where a Project's folder holds an icon, its rows lead with that picture in place of the letters: the phone reads it once while the app runs from the route a window's sidebar reads (`GET /api/projects/:id/icon`, `readMobileProjectIcon` in `packages/client-runtime/src/mobileProjectIconClient.ts`), keeps it in memory only, and draws a PNG everywhere and an ICO on iOS, where the system reads one. It never draws an SVG, which is markup from a repository that the phone has nothing to draw without interpreting and whose pictures can name an address. It names the types it draws when it asks (`Accept`), so a Project whose first icon is an SVG comes as the PNG or ICO beside it; a Project with only an SVG, a person's chosen SVG, or a computer that does not yet read the list keeps its letters (`apps/mobile/src/inbox/projectIcons.ts`). Every group on a page has the one heading (`apps/mobile/src/ui/GroupHeading.tsx`), Go to anything's included. A thread group's heading carries its count in the meta ink after the name, folded or open, except where Settle all settles every one of them and so already says how many. A row swipes to its everyday actions: a short swipe shows them to tap, and a swipe carried on past them does the outermost one when the finger lifts, with a tap from the haptics as it crosses and the action's colour running on behind the row; settling keeps its Undo (`apps/mobile/src/inbox/ThreadRowSwipe.native.tsx`; maintainer request, 2026-11-30: it was swipe, then tap). While a list's first read is on its way, Threads, Inbox, the overview, Pull requests and a thread being read for the first time show rows of the real ones' shape, breathing slowly and still under Reduce Motion, where a lone spinner stood (`apps/mobile/src/ui/SkeletonRows.tsx`). A working thread says Working beside a small spinner at full contrast; only a settled row steps back, since a faded working row read as disabled. On Liquid Glass a place's name and a round search button share the bar's line and its list runs under the bar; older systems keep the large title. Filters are the system's pull-down buttons, and choices among a few its segmented control. A row of filter chips (Inbox, Pull requests) fades at its trailing edge while more chips lie past it (`apps/mobile/src/ui/ChipStrip.tsx`). A grouped list row (Settings and its pages) wraps its label and detail up to three lines from 1.35× text rather than cutting them (`ListRow` in `apps/mobile/src/ui/NativeChrome.tsx`). `threadShelf` assigns Snoozed and Settled from the rest fields in the thread list or, on an older host, the bootstraps. **Settled** ends with **Show older settled**. Only an unfiltered total includes threads held back by the computers. The list header's More menu and the first item on a row's long-press menu offer **Select**. The phone applies a common action to checked threads across computers, then reports the result together with up to five refusals. Successful Settle, Snooze and Archive changes share one Undo per action (`apps/mobile/src/inbox/threadChanges.ts`). The row's system menu (a sheet for a screen reader) also offers the desktop row menu's Snooze presets (`resolveSnoozePresets`) or Wake, Settle or Un-settle, Pin or Unpin for any eligible thread, Reopen for an older manually completed thread, Rename (a title field in the actions sheet), Mark as read or unread, and Archive last under More with Undo (`change-<mode>-thread-lifecycle`; Undo restores with the returned version or reads the archive for it when absent), each through the thread's own command with its version; Mark as read posts the read to a computer that keeps read state as opening the thread does, Mark as unread changes only this phone's cursors, and unread is kept as a mark on the thread so a thread at the first-seen baseline can still read Finished again (`markUnread`). A session that may only watch is offered the read marks alone (`packages/client-runtime/src/mobileThreadRestClient.ts`, `apps/mobile/src/inbox/ThreadRowActionsSheet.tsx`); an option the host would refuse says the reason instead of acting (`apps/mobile/src/inbox/threadRowActions.ts`). Project names come from every paired computer. Search filters the list in place by title, branch, `#` and the pull request's number, Project name and computer, every typed word required to match one of them (`threadMatchesQuery`), and, after a pause, asks each in-scope computer's search across threads (`GET /api/search?scope=all`, `searchMobileTranscripts` in `packages/client-runtime/src/mobileTranscriptSearchClient.ts`), which matches titles, messages, and tool output with every word required; In threads lists each live match, marks a tool match `Tool output` and a Canvas match `Canvas` (which opens its thread), leaves out a title match for a thread the list already shows (a message or tool match for a thread listed by its branch or pull request stays), and opens the thread in that mode scrolled to the matched turn (a text or folder turn, or a checkout provider turn by its operation; a title match opens at the top, and a checkout turn older than the newest page opens the page ending at it, with Jump to latest above the composer, `loadCheckoutConversationPage` in `apps/mobile/src/inbox/thread/checkoutConversationPage.ts`). A host that predates search across threads is asked each binding's message search instead (`GET /api/chat/transcript-search`, `/api/work/transcript-search`, and `/api/code/transcript-search`), and one that predates folder or checkout message search still answers its text thread matches. Over an empty composer, a stopped text turn offers Resume or Retry, and a folder or checkout turn the provider stopped at a usage limit offers Resume when it resets (`schedule-work-usage-resume` or `schedule-code-usage-resume`, the checkout limit read from the conversation turn's `failure`), or the scheduled resume with Cancel; an earlier checkout page offers no resume, since only the thread's latest turn can resume. While such a turn holds the thread, the composer and the turn say it is waiting for the usage limit to reset, not that the computer is working. |
| Pull request and issue colours | Follow the [pull-request roles](../../DESIGN.md) across lists, thread references, review, the # menu and details, including Mono. Keep a reference's number, icon and state word together. Open and started are green, merged and completed purple, closed without a reason red. Draft, unreported, declined and waiting Linear work are grey. The detail heading shows the glyph and the state word with nothing round them. Checks and reviews use separate marks. Passing or approved is green, failing or changes requested red, running blue and pending review grey. Those colours sit on the marks. A request in the merge queue has the host's amber there. A word beside a mark is quiet unless it says something is held or failed. Keep the host's check totals when only some runs are available for the same head, and mark partial lists. Signed counts use green for additions and red for deletions. |
| Issues | The name of the Pull requests place opens a menu of its two lists, Pull requests and Issues (`apps/mobile/src/issues/`; maintainer requests, 2026-12-26 and 2026-12-27). Issues lists one computer at a time, from GitHub or Linear, by Open, Closed or All, with the place's search. GitHub shows one repository or that computer's recent ones together, up to 20 from each, newest change first; Linear shows a workspace and all its teams or one. An issue shows its text, comments, labels and people, opens on its tracker and copies its link. Start a thread opens New thread on the issue, in the Project connected to its repository when there is one; nothing starts before Send, and the host reads the issue again itself. The person comments, closes with a reason and reopens, changes labels and assignees, changes a Linear issue's status and makes a new issue ([the person's issue answers](pull-requests.md#git-and-pull-requests)). A control the account may not use is not offered, and the page says why. An answer whose outcome never came back is sent again under the same request id, so a second tap within ten minutes does not post twice. On the iPad and an unfolded iPhone Duo the list and the issue stand side by side. A phone paired below Full is told it needs Full access. A computer whose Octant is too old still lists and shows issues, and the page says answers need an update there. A comment begun stays while the app runs. The offline demo has sample issues from both. |
| GitLab merge requests | The phone asks for GitLab alongside GitHub. A merge request reads `!12`, with its full group path. Navigation, saved reviews and actions keep the forge in the identity, so `#12` stays separate. **Needs my review** matches the login for that GitLab address. The host person's Full pairing can comment, reply, approve, request changes, close, reopen, merge a reviewed head or stack and use Merge when ready, Auto-fix and Babysit under the [GitLab action and link rules](pull-requests.md#git-and-pull-requests). The phone offers only permitted methods. A rebase requires a fresh review and a queued train entry is still waiting. GitHub-only actions stay off. Sign-in and connection diagnostics stay on the computer. |
| Thread transcript | A reply is the system's own text (`apps/mobile/src/ui/MessageBlocks.native.tsx`): bold, links, lists, quotes and tables, selectable across paragraphs. Tables and lists use the same type size and line height as reply text. Tables use strong header ink, hairline borders and horizontal scrolling where the columns need it. Bullets, numbers and checkboxes share a marker column so wrapped text lines up. Code sits in its own block in syntax colours where the phone carries a grammar for the fence's language (`apps/mobile/src/ui/codeHighlight.ts`: Shiki's grammars on its JavaScript regex engine, converted for Hermes, in the desktop editor's own hues for a language's words, its text, what is named, plain values and comments; the rest takes the block's own ink, a language without a grammar and a block past 60,000 characters stay plain, and code in the person's own bubble is never coloured). A block narrower than 480pt wraps its long lines and a wider one scrolls sideways, and its Copy code says Copied, or Not copied, on the button and to a screen reader (`PlainBlocks.tsx`). A person's message is drawn as they typed it, with only its code blocks set apart and an issue or pull request it mentions read as its number and title, a link like a reply's. A picture in a reply is a link, and no markup in one loads anything, since an address a reply chose would learn where the person is (`replyMarkdown.ts`). Only a link to a web page is a link, and opening one asks first with the whole address, since a reply can name one place and lead to another; a link to a path or a heading that nothing here opens reads as its words. In a checkout thread a reply's file citations are links too: a Markdown link whose target is a path (relative to the checkout, under `~/`, absolute, or `file://`, with an optional line), and inline code that names a path with a folder (`src/app.ts:42`), under the rules every client shares (`packages/client-runtime/src/citedFile.ts`). Tapping one asks the host to place the path as the reply wrote it (`GET /api/code/files/cited`): a checkout file opens as one from Files does, a readable file elsewhere on the host opens from the content the host names, and a file the host keeps on the computer (binary or too large) or refuses is said in a notice, a refusal in the host's own words (`loadMobileCitedFilePreview`, `apps/mobile/src/surfaces/useCitedFiles.ts`). The view writes such a link's target as a fragment of its own, since a line suffix's colon or an encoded space would otherwise read as a scheme and lose the link. All turns show what the computer already sends: the calls in words with what each was asked, the thinking time, how long a finished turn worked, a folder thread's plan after its reply and a text thread's before it (open while the turn runs), and the folder and checkout files that changed while the turn ran, which is not a claim about who changed them (`apps/mobile/src/inbox/thread/turnActivity.ts`). A call its turn left unfinished, or that Stop ended, reads as neither running nor failed, and an approval a reviewer answered is a line of its own with the verdict and what was asked. Calls, approvals, tasks and files keep the desktop's words, with only a person's home folder written `~` (`apps/mobile/src/security/homeFolder.ts`). A text attempt shows its calls from its first moment, with or without a reply. A turn that did not finish says so once at its end, with the reason as the computer gave it where there is one, and a folder turn cut off mid-way that waits for the person says Needs you and why (`TurnNotes.tsx`). A stop at a usage limit has its own line ([Usage-limit strip](thread-view.md#usage-limit-strip)). A checkout message or reply whose text the computer cannot give says so in its place, and the rest of the thread is shown. A report the computer delivered folds under what it is and never stands in the person's bubble; one about an agent that ended without a result says what it was asked to do and why it ended (`DeliveredMessage.tsx`). A message the person did not write is one pill line at the leading edge that names its sender and opens to the message, with Open thread where this phone lists that thread, as on the desktop ([Messages from another thread or agent](thread-view.md#messages-from-another-thread-or-agent); `SenderMessage.tsx`), and a reply's link to a listed thread opens that thread, on whichever paired computer holds it (`apps/mobile/src/ui/threadLinks.ts`). A text thread's open work and required follow-up stand under its newest message (`apps/mobile/src/ui/ThreadWorkShelf.tsx`). Thinking is one row in every thread ("Thinking", or "Thought for 12s" where only its length was kept), with a chevron only where there is text to open, which reads as a reply does, a step smaller and quieter (`apps/mobile/src/ui/ReasoningPart.tsx`). The newest reply carries its time and a row of 44pt action glyphs; every message keeps Copy, Fork from here and Rewind to here in its long-press menu (headed on iOS by its time); a message without a code block or link offers them as screen-reader actions on the message, and while a screen reader runs every message shows its row (`MessageBubble.tsx`, `messageSpeech.ts`); on Android a long press also shows the message's row. The transcript is a list that holds only the turns in view (`useThreadTranscriptRows` in `apps/mobile/src/inbox/thread/ThreadTranscript.tsx`, drawn by `@legendapp/list` in its keyboard-aware form, `TranscriptList.native.tsx`); dragging it pulls the keyboard down with the finger (on iOS; Android closes it on a drag), and the composer with what stands over it rides on the keyboard as one moved view (`apps/mobile/src/ui/KeyboardRoom.native.tsx`). It opens on the newest turn, a short thread sits against the composer, it follows the newest turn while the person is at the end, a search hit lands on its turn, and a reader scrolled away from the end gets a round down chevron named Jump to latest above the composer, whether or not a turn runs. On an earlier Code search page the labelled action loads the latest page instead. What waits on the person stands at the end of the transcript one ask at a time, the oldest first, with the count and arrows in the header (see [phone questions and approvals](thread-view.md#plan-access-asks)); each ask stays mounted, so an answer half written is kept, a newer ask never takes the place of the one in view, and answering one shows the next (`apps/mobile/src/surfaces/WaitingAsks.tsx`; maintainer request, 2026-11-30: three asks drew three cards one under the other). Notices above the composer share one kind of strip, each with its own icon and actions (`ResumeBar.tsx`). Below Full access a thread that read outside content says so there with Review; at Full access only Thread details names it. Review says what the mark does at the thread's own level, in the meaning of the [window's dialog](thread-view.md#outside-content-on-tool-rows): below Full access some of Octant's own tools ask again before they act, and at Full access they don't ask because of it unless Strict is on (2026-12-29). Threads also show Continue after restart toggles and resumed-turn state (`ContinuationNotice.tsx`), lazy kept tool-call records fetched on expand (`ToolActivity.tsx`), and inline Canvas visuals with interactive quick-reply choices (`ThreadInlineCanvases.tsx`, `InlineCanvasBlock.tsx`, `InlineChoiceQuickReply.tsx`). The top visible row is kept per thread in memory (`readingPositions.ts`), so a thread mounted again after a change between one and two columns opens on the row the person was reading. |
| Settled threads | A settled row names its cause in its spoken text ("Settled 2 days ago, its pull request merged") from the host-recorded `settledBy`, an opened settled thread shows the same line under its transcript ("Settled 2d ago · its pull request merged", `settledThreadNoticeText`), and a thread row's long-press menu offers **Never settle automatically** or **Settle automatically by default** through the host's own `set-<mode>-thread-auto-settle` command (`apps/mobile/src/inbox/threadRowActions.ts`). The automatic-settle rules themselves are host administration and stay on the desktop. |
| Provider commands and composer | A message that begins with `/` lists the slash commands and account skills the chosen model's provider account itself lists (deduplicated when a skill is already invoked with `/`), filtered as the person types; choosing a command writes `/name ` and choosing a skill writes its invocation (`$name ` or `/name `), which the provider runs as the prompt, as on the desktop. Typing `$` at a word boundary opens the provider's account skills alone when at least one matches, so skills can be inserted mid-sentence while ordinary `$` text stays untouched. Both the thread composer and the New thread composer offer them, and nothing appears when the account lists none (`apps/mobile/src/ui/SlashCommandSuggestions.tsx`, `apps/mobile/src/ui/slashCommands.ts`). Typing `@` offers eligible models, providers and linked computers, showing the provider name and profile name (`Provider · Profile` when customized or when multiple accounts exist) and keeping matching agents grouped cleanly above files with up to 48 agent matches on a typed query. In a bound folder or checkout thread, the same menu searches the thread's checkout or Project folder through the existing forwarded `/api/code/files/search`, `/api/code/files/listing`, and `/api/work/files/listing` routes (no new host route or widened capability; `packages/client-runtime/src/mobileFileMentionClient.ts`, `apps/mobile/src/ui/fileMentions.ts`, `AtMentionSuggestions.tsx`), inserting `@path ` without leaving the thread. Typing `#` searches pull requests and tracker issues read-only through `POST /api/thread-mentions/trackers` (`searchMobileTrackerMentions`, `apps/mobile/src/ui/TrackerMentionSuggestions.tsx`; `/api/thread-mentions/commands` stays local-window only). The composer keeps one line beside its controls when the pane width and text size allow. On a narrow pane, while recording or after the message wraps, the controls move under the field without replacing it. After wrapping they stay there until the draft is empty (maintainer request, 2026-11-30: beside the chip, dictation and Send the message had a third of the composer's width). In a folder or checkout thread the chip names the mode the next turn runs under, with a shield so it does not read as a model, and opens that thread's modes alone in a fitted sheet; it had opened the whole of Thread details. Where the host identifies the current model in a folder or checkout thread, a separate read-only label distinguishes it from the mode control. Long drafts and command, mention and tracker suggestions scroll within the height left by the keyboard. Attachments scroll sideways; a picture picked on the phone shows itself there and opens larger before it is sent. While composing with the keyboard up, a queue count beside the running state dismisses the keyboard to reveal queue controls without losing the draft. With an attached hardware keyboard, plain Return sends (or queues) and Shift-Return inserts a newline (`composerKeyInput.ts`, `NativeKeyboardScope.native.tsx`, `modules/octant-native-ui/`), while touch Return keeps inserting a newline. |
| Running turn | One floating control over the composer names the state in the same words for every thread (Working, Queued, Needs you, Waiting, or the provider retry under way), the time of a turn at work, and the provider's own subagents still at work. A screen reader hears each change of state once, in the control's own words and never as its clock counts, and how the turn ended; what a held checkout turn waits for is said once the thread list has told whether that is the person; a thread another page covers says nothing, and coming back to it repeats nothing (`apps/mobile/src/inbox/thread/workingPillState.ts`, `useTurnAnnouncements.ts`). A turn held at a usage limit names its reset, or how long it has waited since it stopped, in days and hours past a day (`apps/mobile/src/ui/turnTime.ts`). Above it, a pill counts the thread's subagents and background tasks ("2 working · 11 finished") for a device that may read them, and opens Agents: one row per subagent, those at work first (a thread past the bound lists up to 64 that Octant started, those at work and then the newest, plus the computer's own bounded list of the provider's, and says that not every one is listed), with its task, status, run time, provider, model and effort, and its latest line; a row opens its whole reply or latest line, with Stop while the computer offers it and, while it runs and its runtime takes a note, a note field that steers it (maintainer decision, 2026-12-13), and the thread's background tasks are listed with one Stop for all (`apps/mobile/src/agents/`, `packages/client-runtime/src/mobileSubagentsClient.ts`). It is read every few seconds while a turn or a subagent works and rarely otherwise. The phone reads an open checkout thread through `GET /api/code/threads/:id` and its conversation window, never the checkout bootstrap. It re-reads on a short cadence that backs off to 10 s while nothing changes or the computer does not answer (and says Reconnecting after two failed reads in a row), and a turn parked at a usage limit is read again at its reset. Stop ends exactly the turn the person saw (`cancel-work-turn`, or `cancel-provider-turn` with its turn), and the computer's refusal is shown. A message written while a turn runs goes to the thread's queue on the computer (`GET /api/thread-message-queue` and its commands), which a paired device may already use; whether it waits or steers is the phone's own setting, and the computer decides each message. The phone holds nothing to send later: the draft stays until the computer has the message, the same message is never queued twice, and a lost answer is settled by reading the queue (`packages/client-runtime/src/mobileTurnControlClient.ts`). Where the computer gives this phone no queue, the composer is closed while a turn runs. Until it has said so the field stays open and only Send waits, as it does before the computer has said what this phone may do. An unsent draft is kept per thread, and the New thread message per computer, sealed on the phone through restarts (see [Unsent drafts outlive a restart](#the-phone-stays-a-remote-client); maintainer decision, 2026-12-13). |
| Streaming and long threads | A running turn streams on the phone and a long thread first opens on its newest window (maintainer decision, 2026-12-13). A thread without a folder applies each streamed frame to the thread it holds with the applier the desktop shares (`packages/client-runtime/src/folderlessThreadStreamFrames.ts`) and reads the newest window again only when a frame cannot be applied, the stream fails, or the app returns to the foreground. A stream that ended after bringing frames is opened again at once, and so is a quiet one while an attempt runs, since the host held it for as long as it waits; the wait between quiet streams grows to ten seconds only while nothing runs, or while a host ends each stream at once, and a reply that starts ends that wait. On acceptance of a follow-up on a running checkout, the phone immediately follows the returned operation ID in parallel with the newest window read. Until the host projects the turn, the accepted prompt and streamed words stay on screen only. A late read cannot duplicate it, shorten a matching live reply or turn a successful send into a retry. A turn with a checkout is followed through its operation events after a cursor, over one stream the host keeps open and sends each frame on as it is journaled ([Host protocol](host-protocol.md#operation-events)). The frames carry the reply text, so the conversation window is read again only for a change they do not carry, the turn's end, a 409 or the foreground (`followMobileCodeOperation`, `useCheckoutThread`). An older host answers with a batch instead and is asked again after 100 ms, or at once when it held a read that brought nothing. A turn with a folder grant is followed over the live stream a window reads, from the place the newest window names (`followMobileFolderTurns`, `useFolderThread`), with the applier the desktop shares (`packages/client-runtime/src/folderTurnStreamFrames.ts`); the stream stays open between turns while the thread is in front, so a turn from the queue or another device shows too. A screen that another one covers has no folder or checkout stream and reads no running turn on a timer; it catches up when it is in front again. No frame carries a running turn's subagents or what Strict kept from it, so the last three turns are read with the thread's record every six seconds while a turn runs, and once more two seconds after a frame or a read says one settled, by when the host has started a queued message; the record is also read whenever a turn changes state. A window read replaces the turns only when it holds every frame the phone has shown. When the stream breaks, a frame is missing or the host says the turns must be read again, the last three turns are read, or the window when they do not reach the turns shown, and the stream goes on from there. While no turn with a folder grant runs, a host that gives no such stream is asked ever less often, up to five minutes apart. While those streams bring a turn with folder or checkout access, no whole window is read on a timer; window reads take over on a host without them, after two failures in a row and while a turn waits for the person. After repeated failures or empty streams, opening headers alone cannot displace window reads. The phone waits for a frame or a sustained connection. When a running fallback reply changes, the next read follows in 250 ms. Unchanged reads double up to two seconds for the first 15 seconds after progress. Idle, waiting and unsuccessful reads retain the ordinary 750 ms to ten second backoff. A healthy window response ends network backoff, and foregrounding or sending restarts the short cadence. A stream that goes silent is a failure even if it brought words, so the screen says Reconnecting once the next try goes unanswered too. A window for a thread without a folder that lacks words already shown is dropped, since its stream will not bring them again. A reply's first words show at once. The phone coalesces subsequent text for up to 40 ms, flushes before other changes and draws a backlog as one update (`replyPace.ts`). During streaming, unchanged independent paragraphs and fenced blocks reuse their native views. Markdown that can span a boundary stays together. Finished prose returns to a single selectable run between fenced blocks. In a thread without a folder, a message, Retry or Resume is answered to the phone once the turn is journaled, not once its reply ends (`Prefer: respond-async`, which an older host ignores), so the new thread opens and the composer clears at once, and a connection lost during a long reply is not taken for a failed send. A refusal is still the answer. Returning to an eligible thread while unlocked shows the held turns at the reading position and reads quietly. An explicit jump takes precedence. The next message can be written meanwhile; Send and every other action wait for the live read. When the computer is out of reach the saved page and its time take precedence. On a fresh open, the phone reads the newest 20 turns for a thread with a checkout and 30 for other threads. **Load earlier messages** above the oldest turn shown puts the page before it above the turns held without moving the reader (`LoadEarlier.tsx`); a search hit in a thread without a checkout older than that window reads earlier pages until its turn is held, and a hit in a thread with a checkout reads the page ending with its turn. A reply in a thread with a checkout stops growing from its frames once a frame arrives without its text, and the window reads show it from then on, since the text after the gap no longer extends the whole reply. While a turn with a checkout runs its reply never gets shorter: a read that holds less of it than the frames brought keeps the longer reply, and only a finished turn says its reply was cut short. The reads a running turn asks for go one at a time, with one more for all that was asked meanwhile (`quietReads.ts`); one that hears nothing for 15 seconds holds the next back no longer. The same limit gives up a silent thread stream or folder read and starts another (`silence.ts`), since a phone that leaves Wi-Fi can lose a connection without a word, and the host never holds one quiet that long: it ends the stream for a thread without a folder after eight quiet seconds and sends a blank line every five on the other two ([Held streams](host-protocol.md#held-streams)). A read given up this way is not waited for again. A person's own refresh does not wait for them, a read never replaces what a later one showed, and text the phone holds is not asked for again. A read that shows the same turns keeps the turn objects the screen holds, so unchanged transcript rows are not rebuilt, and typing in the composer does not rebuild them. |
| New thread | The phone pushes a page over the place New was pressed. On the tablet workbench it takes the stage beside the list. The page asks “What would you like to do?” with Project and computer choices above the composer. Keep the source, any reason Send must wait, model, dictation and Send together (`apps/mobile/src/inbox/NewThreadScreen.tsx`, `apps/mobile/src/ui/FloatingComposer.tsx`). A selected Project with checkout support offers its delivery choices before Send. Use the Project’s default checkout or new worktree unless the person chooses another. A Server Project uses its bound folder. Use the host’s derived branch and default remote and the Project’s connected repository or the host’s own repository ID. The Project choice ends with **Add project** (`apps/mobile/src/projects/AddProjectSheet.tsx`; maintainer request, 2026-12-26), as the Project filter over Threads and the overview’s computers do, on a computer whose own person paired this phone at Full. Choose a folder in that computer’s folder browser, confirm its name and choose whether to **Initialize as a Git repository when needed**. The phone creates a Project with checkout support without asking for a mode (maintainer request, 2026-12-28). Existing Projects keep their settings and permissions. The new Project is selected for the draft or shown in Threads. When the folder already belongs to a Project with checkout support, the phone names it and offers to open it. Open `CheckoutSheet.tsx` when the person asks to check the branch or a name needs correction. The fixed local implementation value is for compatibility with older hosts. The message never determines a completion target. Hold first-message files on the device until the thread exists. The + sheet ends with Copy prompt link, so + shows where the model takes no files too; a short notice over the page confirms the copy, and typing moves nothing. Upload to that thread before starting the turn (`useNewThreadAttachments.ts`, `createMobileTextThreadWithFirstTurn`, `createMobileFolderThreadWithFirstTurn` and `createMobileCheckoutThreadWithFirstTurn`). Explain a refusal and keep the files for retry. Keep the composer above the keyboard and let the question scroll when space runs out (`KeyboardPage` in `apps/mobile/src/ui/KeyboardRoom.native.tsx`). Keep one draft in `NewThreadContext.tsx` across folds and resizes. Focus the field on opening and wait for a tap after a layout change. Hide the floating New button here. A successful Send replaces this page with the thread so Back returns to the list. |
| Model picker | The composer names the model and chosen reasoning level as space allows. Its model control stays separate from access. The native sheet opens on the selected account. Its rail and model list scroll independently, with account labels on mixed results and search across accounts at the bottom. The checked model shows its host-declared selection settings immediately below it, with Default first. Boolean settings have no accepted value and stay out. Favorites and the last five distinct explicit picks are account-qualified ids, sealed on this phone per computer and pairing, filtered against the current choices and removed when the pairing leaves. Demo choices stay in memory. |
| Changing models | A new thread starts with the selected settings. An existing text thread sends only the person’s changes with the next message. On an idle, active folder or checkout thread with known Project placement, a phone acting as the host person can stage a model and settings together. The host catalog and shared picker rules determine eligible models for this session and placement. A change of account on an existing conversation names the destination before Apply. Closing cancels the draft. Apply sends one versioned command and refreshes the thread even after a refusal. A rejected choice never enters Recent. A newer thread version, change of computer or loss of access invalidates the draft. The composer uses the computer’s confirmed choice. |
| Settings | One short list that can be searched (`apps/mobile/src/hosts/HostsScreen.tsx`; maintainer request, 2026-11-30): what needs the person now (a device to review), the paired computers with Add computer, where new threads go (one row, drawn only when there are several computers to choose from), and the topics in groups: This phone (General, Notifications, Appearance, Threads, Voice, Navigation, Keyboard shortcuts, Privacy and security), Across your computers (Usage, Clone repositories, Octant Connect) and About. A topic with one plain answer says it on its row: the theme, the thread arrangement, how many computers send notifications, the version. General holds Keep the screen on (off at first: only while a thread the person has open is working, never while it waits on them) and Vibration. Notifications lists the computers with On or Off and opens each one's own choices; it says when the phone itself refuses notifications. Threads repeats the choices of Thread views, of a thread's Reply detail and of Activity's own menu, from the same components (`apps/mobile/src/settings/`): what each thread's row shows and where Reply detail starts are kept by the computer for all its devices, so each computer has its own. Voice says for each computer whether dictation and Read aloud are ready, and holds the Reading speed of this device. Providers, keys and extensions stay on the computer. Each computer opens a page of its own under its name: its state and Reconnect first, then a row that opens each part (`apps/mobile/src/hosts/ComputerPage.tsx`; maintainer request, 2026-12-22), then Remove; Appearance and Privacy and security each open theirs. A list of new devices stands there only while there is one to review. The pages are the Settings route with the page named, so the workbench keeps Settings chosen on them. Search matches a row's name or the settings its page holds and other words for them (`settingsTopics.ts`), every word required; the row then names the settings it found, and the page says when nothing matches. It was one page with every computer's panels one under the other, so a phone with three computers scrolled past two to reach Appearance. |
| Usage | Settings opens Usage: for each paired computer, each provider account's plan windows with the share used, a bar, and when the window resets, read from `GET /api/provider-usage-limits` (pull to refresh posts `/api/provider-usage-limits/refresh`). A Full paired phone acting as the host's person also reads the plan limits other computers explicitly shared with that host via `GET /api/usage/hub-members` (`readMobileHubMembersUsage`). Each computer paired directly with the phone appears only once. Beside **Limits**, **Cost** and **Tokens** show the computer’s [local usage history](provider-usage.md) (maintainer request, 2026-12-26), one computer at a time, over the last 24 hours, 7, 30 or 90 days: totals, bars per day stacked by provider with a legend and the touched day’s figures, a breakdown by model or day, and source coverage (`apps/mobile/src/usage/UsageHistory.tsx`). The figures, periods and read are the computer’s own (`usageHistoryPresentation.ts` in `@octant/domain`, `readUsageHistoryToEnd` in `@octant/client-runtime`), and so are its words for estimated, recorded and missing cost. A day without a report is marked, never drawn as zero, and a screen reader steps through the days. The read repeats while the computer has more, and stops when the page closes. The computer answers `POST /api/usage/local-history` for a phone its own person paired at Full; another phone is told so, and an older computer that it needs an update. Usage is read-only. Windows are named and judged as the desktop does (`providerLimitWindow` in `@octant/client-runtime`): a window with no figure or a passed reset is left out, 80% used or a warning reads as near, and an exhausted window says "Limit reached"; the share is always in words, never the bar's colour alone. An account with no limits says why, and a failed read keeps the last windows marked old. A computer that refuses says it does not share usage with this phone; one out of reach says so. Usage offers **Show usage in widgets** on iOS and Android, off by default and kept per device ([M8](#maintainer-decisions)); it shows only in a build with widget support. While it is on, the phone writes a versioned usage snapshot (`UsageWidgetSnapshotV1`, its own file beside the Agent Activity one) from the same reads Usage makes: when Usage opens, on pull to refresh, and when the app returns to the foreground or is unlocked. The vault takes the app down whenever it leaves the foreground, so after an unlock the phone reads once every paired computer's connection attempt has settled, since one still connecting would read as out of reach. The foreground write only reads; it never posts `/api/provider-usage-limits/refresh`, which starts provider processes. The snapshot holds, per computer, its label (a computer shared through another as "Laptop · via Studio Mac"); per account, the provider's name and the label the person typed, left out when it looks like an email address (an `@` followed by a dotted domain anywhere in it, as in "Work (me@example.com)"; "@handle" alone is not one); per window, its name, the share used in words, a fraction for the bar, and the reset time; and when its figures were read (the oldest time its computers report). A computer out of reach keeps the rows this session last read from it; one that stops sharing usage with this phone, revokes it, or is removed loses its rows, including from a write whose reads were already out. Filter email-like computer labels as well as account labels. It holds no email address, no account, plan, or computer identifier, and no address, and a window Usage leaves out stays out. Turning it off deletes the snapshot and reloads the widget. The widget (`OctantUsageWidget`, small, medium, and large) shows the update time, hides a window once its reset has passed, writes the share in words beside the bar, has no buttons or actions, and opens Usage (`octant://usage`) behind the vault and session gate; with no snapshot it says to turn it on in Octant. Android uses a private cache while its Usage widget is installed. The three iPhone Lock Screen layouts omit account and computer labels and show the fullest unexpired window. Keep stale states muted and the waiting colour for a limit that is reached. |
| Automations | A place reached as To-dos is (the thread list's More menu, Go to anything, the workbench's More menu, or a tab or rail button picked in Navigation; `apps/mobile/src/automations/`; maintainer request, 2026-12-26). It lists, opens, makes, changes, runs, pauses and archives automations on every connected computer. From 720 points the list and the open automation stand side by side, and folding carries the open one to its own page. The host decides every change ([Routines](routines.md#routines-and-the-automation-center)). |
| Thread panes | Under the title the thread's bar shows, on a checkout thread, its pull request in a few words, what blocks it first ("#812 checks failing", "#812 ready to merge", `threadPullRequestStatus`), then the Project and computer, so a narrow bar cuts the computer first. Beside them stand Changes on a checkout thread, Files on a folder or checkout thread (the Files pane, opened directly), Terminal (where the session has it), Pull request on a checkout thread that has one (opening the same PR page as the Pull requests tab; Details also holds the review guide panel), and Details. Changes and Files are bar buttons where the bar is 462 points or wider; on an upright phone Changes alone is, and Files leads the one More that holds the rest, the system's menu on iOS and a sheet of rows on Android, because two buttons left the title half its words (maintainer request, 2026-12-27; Changes stays one tap away, as asked 2026-11-30); a screen that marks no action for the bar keeps its first as a button and, past two, folds the rest, so its title keeps its room (`barActions` in `apps/mobile/src/navigation/ScreenHeader.tsx`); the title takes its own column's width in a split layout and stands beside Back on an iPad, where a page on the workbench's stage has no tab bar above it and keeps its whole bar (it had been given the room beside one, so "Settings" read "S…" on an iPad mini) (`apps/mobile/src/navigation/ScreenHeader.tsx`). Details opens Views and panes, one sheet (or a trailing inspector column at 980 points or wider): full-screen views the host would fill (Browser, including pages, captures, recording, and downloads; Disposable Desktop when the thread has one; and on a checkout thread Apple Simulator and Android Emulator; choosing one replaces the transcript and a Conversation chip leads back, so there is no tab row above the transcript; the Browser can shrink to a small card over the conversation, which a tap expands). Simulator discovers the Xcode workspace or project at the checkout's root, lists the booted Simulators to choose from (the one an agent asked to show, or the only one running, is chosen for the person), and draws the chosen one's screen from the host's frame stream (`POST /api/apple/screen-stream`); Android Emulator mirrors the same observation and input posture through `/api/android/{toolchain,artifacts,screen-stream}` (`AndroidEmulatorSurfacePanel.tsx`, `createMobileAndroidToolchainClient`, `confirmAndroidOnPhone`), with live JPEG stream, tap/swipe gestures, Back, Home, Rotate, and text typing gated by `simulator.operate` (so Android and Disposable Desktop stay hidden from Read-only sessions until read-only discovery/frame paths exist) and biometric-confirmed `code.approve-own-action` below Full access. On Apple Simulator, a tap or swipe on the drawn picture becomes a point in the device's own pixels, the bars beside a letterboxed picture taking no touches; a Simulator in landscape, whose frames stay portrait-sized, is drawn turned a quarter clockwise and its touches turned back, by the desktop pane's rule (`pictureIsTurned`, from the stream's orientation and then the host's snapshot), with Home and typed text beside it (`apps/mobile/src/surfaces/SimulatorSurfacePanel.tsx`, `createMobileAppleToolchainClient`). Input goes from a device its person paired at Full or at Approve and steer, and rides Full access or the device's live input grant; without either, Allow input asks on the phone in a system alert worded by the computer (Approve once or Cancel), and the computer mints a one-use approval for this phone and that action (`apps/mobile/src/surfaces/confirmOnPhone.ts`, `createMobileCodeOperationApprovalClient`). Read only and an unproved device watch. A stream that ends, or a host that cannot give one, shows the host's words with Reconnect, and the view never reconnects on its own; it stops the stream while the app is in the background. Then the desktop dock's panes at phone scale (`apps/mobile/src/panes/ThreadPanesSheet.tsx`, readers in `packages/client-runtime/src/mobileThreadPanesClient.ts`): Checkout and folder threads also expose Coordinators and Playbooks (`CoordinatorPlaybooksSheet.tsx`: live runs, step statuses, waiting-step ask cards, Retry step, Stop run, Saved playbooks delete), Server Projects and cloud machine resources/previews, and Terminal find, OSC-8 hyperlinks, and Browser grant revocation. A checkout thread has Environment (Project name, branch and worktree folder name, Uncommitted changes with its +/− opening Review, this checkout's local servers, where **Open** shows one Octant started in the app's own web view, over the whole screen or beside the thread where the panes stand there ([rules](remote-server-access.md#local-servers-proxy-sessions-and-port-forwards); maintainer request, 2026-12-26), the Agents counts, the linked pull request opening that same PR page), Review (the working tree's changed files with +/−, each opening its unified diff in mono with the syntax colours of the file's language (the old and new sides are each coloured as one text, so a comment spanning lines stays a comment; a changed line is told by the tint of its ground and its + or − mark, in the theme's green and red here and the host's on a pull request), as a virtualized list so a large change stays smooth, every line with its old and new line numbers and long lines wrapped, a **Preview file** action, and the checkout's recent commits), Files (browsing the checkout or folder thread's folder read-only and opening any file in native Quick Look on iOS via `QLPreviewController`, the system file viewer on Android via `Intent.ACTION_VIEW` + private `OctantFilePreviewProvider`, or the full-screen pinch/double-tap image preview modal, reading bytes strictly through existing forwarded `/api/code/files/open`, `/api/code/content/:id`, `/api/preview/open`, and `/api/preview/chunks` routes into `octant-preview-*` cache copies reclaimed on close and relaunch; `packages/client-runtime/src/mobileFilePreviewClient.ts`, `apps/mobile/src/surfaces/filePreviewCache.ts`, `ImagePreviewModal.native.tsx`), Context & usage, and Agents; folder threads have Files, Context & usage, and Agents; text threads have Context & usage and Agents. In every mode Agents opens the list of the thread's subagents and, for an Octant Harness thread, starts with Agent coordination: the session's status, model, turns, tasks, routes and advisor lines, with Pause or Resume for a device that may act (`apps/mobile/src/panes/AgentCoordinationSection.tsx`). Agents says the thread has no subagents only once the computer has answered so; until then it is loading, or says the list could not be read. The thread itself shows only what that session asks, the notice with Resume after a restart, and the follow-ups it suggested (`NativeHarnessSessionPanel.tsx`). Threads with generated image artifacts also list them by name under the transcript as they are made (`ThreadImageArtifacts.tsx`, reading through existing `/api/image/jobs` and `/api/image/thread-artifact` chunked routes) and open them in the native image preview modal with Quick Look / Open with… handoff. Environment and Review also hold the checkout's Git steps (`apps/mobile/src/git`, `mobileCodeCommitClient.ts`, `mobileCodeBranchesClient.ts`; maintainer request, 2026-12-26). **Commit…** lists the changed files, each with its change in a word and a tick, all ticked at first except an unsettled conflict, with **Include every file** and **Leave every file out**; a tracked file opens its diff. The person writes the message or takes **Suggest**, which stages the ticked files first because the host drafts from what is staged, and commits on the current branch or **On a new branch** (`create-git-branch`). The commit holds exactly the ticked files: the phone moves the others out of the index, reads the checkout again and sends nothing when the index is anything else. Every step carries the state token it was decided on. When the checkout has moved, the list is read again, the message and ticks stay, a change that appeared since is listed but left out, and the phone says so. After a commit it offers **Push to** the remote and **Create pull request…**, the latter unless the branch already has one. **Push** in Environment names where the branch goes and is hidden when the host counts nothing to push. **Switch branch…** searches the local branches with the current one marked and those another folder holds not selectable; with uncommitted changes it lists them and asks for **Stash and switch** or **Commit first**. A thread below Full access confirms each step on the phone. Commit and push are absent on Plan, for a watching device, and where the phone cannot confirm; a new branch, switching and pulling are offered only to a device acting as the host's person, never on a server Project. Suggest is absent on a server Project. A host from before `create-git-branch` refuses it, and the phone says Octant on that computer needs an update, with nothing changed. Every other row is a read the listener already forwards: the Project environment read, the Local servers list, `observe-git` with the evidence batch for patches up to 64 KiB and the same operation’s verified evidence for larger patches, Git history, the checkout board card, the checkout conversation window (a checkout runtime's reported window), the context inspector (text and folder threads), and the usage query, worded by `turnMetricsDisplay.ts`. Changes reads up to 256 KiB of diff text for the checkout. Opening or paging to a tracked file whose patch was cut or omitted starts one more read with `diffPaths` for that file, including both names of a rename. Complete patches open immediately. The phone shows the available lines and marks the cut if that file alone exceeds 256 KiB. If an older host refuses the filter, the phone keeps the cut notice and adds “Update Octant on ‹computer› to read this file.” Untracked files keep the “New file” label. A device the host's own person paired at Full reads each subagent of a thread whose Project is active on the computer, and can stop one that is running, and can send a running one a note, through the routes a window uses (`/api/agent-runs/parent-summary`, `/api/agent-runs/cancel`, `/api/agent-runs/observed/stop`, and for a note `/api/agent-runs/steer` for a running Octant-managed run at the version the phone read, or `/api/agent-runs/observed/message` for a provider subagent whose running turn takes a message; maintainer decision, 2026-12-13). A note is at most 4,096 characters and is the person's, as from a window; Background and continuing a finished subagent stay on the computer. A device at a narrower level, an unproved one, or an agent grant is refused them. A refusal reads as the host's words, the unsent note stays in the sheet while it is open, and nothing in the sheet commits. For a session that acts as the host's person, the sheet also holds the device's own tools (`listMobileThreadTools`): in folder and checkout threads, Project tools opens the Project terminal (`ProjectTerminalSheet` in `apps/mobile/src/surfaces/ProjectToolSheets.tsx`: the shell's screen drawn by the phone's own terminal from the raw output read with `read-output` (`apps/mobile/src/terminal/terminalScreen.ts`: cursor movement, erasing, scroll regions, the alternate screen, 16, 256 and true colours, wide characters and 2,000 lines of scrollback, in the chosen theme's terminal palette with the desktop terminal's contrast floor, and the same two yellows for what Find marks as [every search](../../DESIGN.md)), sized to the cells that fit and resized with `resize` when the sheet's size changes (the host applies a picked-up shell's size once the phone types, since a shared shell follows whoever typed last), typed into with the system keyboard plus a row of the keys it lacks (Control, Control-C, Escape, Tab, the arrows in the cursor key mode the program chose, and a few symbols), pastes wrapped when the program asked for bracketed paste, left running when the sheet closes and ended with **Stop terminal**; when the Project already has running shells the sheet first lists them from `list-running`, each with where it was opened ("Terminal opened at the computer", "on" a device's name, "on this phone"), beside **New terminal**, and a shell picked up there is attached to rather than started and draws its recent output without sending the terminal's own replies, so a question a program asked earlier is not typed into the shell; the terminal is written for Octant rather than taken from a terminal library, since the iOS one builds through a Swift package plugin every app build would have to trust and the Android one needs a newer Kotlin than the app's, maintainer direction 2026-11-26) and the Private page (an address, the page's picture, title and address, Refresh, Close page); in text threads, Import HTML… brings a file or pasted page into a new Canvas (`CanvasHtmlImportSheet.tsx`, `packages/client-runtime/src/mobileProjectToolsClient.ts`). Each uses the route a paired browser uses, and the host decides and journals it as the device |
| Languages | The app's own words come in nine languages, chosen on the phone ([Languages](#languages)): `apps/mobile/src/language/`. |
| Goals and Side Chat | A thread's goal opens from its panes, and its Side Chat from its menu, on a phone that acts as the host's person ([Goals and Side Chat](#goals-and-side-chat)): `apps/mobile/src/goal/`, `apps/mobile/src/sideChat/`, `packages/client-runtime/src/mobileGoalClient.ts` and `mobileSideChatClient.ts` |
| Hardening ports | On Android, screenshot privacy is the secure-window flag and key storage is reported (`deviceProtection.native.ts`). On iOS the same module covers the app in the app switcher and while the screen is captured, and reports whether a Secure Enclave protects the Keychain; secure storage keeps its items on that phone only (`hosts/expoSecureStorage.ts`), as [iOS capture and key storage rules](#ios-capture-and-key-storage-rules) describes. Device integrity is an unavailable stub (`deviceIntegrityPort.ts`) on both. Each unavailable port is disclosed in Settings |
| Canvas, Project actions, and scratch folders | From Artifacts or a thread’s Views & panes or Details sheet (`apps/mobile/src/canvas/`), the phone opens a Canvas & Artifact library sheet (`CanvasLibrarySheet.tsx`, `CanvasDetailView.tsx`, `CanvasBoardEditor.tsx`, `packages/client-runtime/src/mobileCanvasClient.ts`) supporting full Canvas block rendering, inline visuals and interactive quick-reply choices in the transcript (`ThreadInlineCanvases.tsx`, `InlineCanvasBlock.tsx`, `InlineChoiceQuickReply.tsx`), clipboard snapshot copy and Copy for Claude (`expo-clipboard`) for any readable Canvas, plus host-person-only New Canvas creation, board column/card editing (`POST /api/canvas/document-revise`), Artifact tag add/remove (`POST /api/artifacts/tag`), public-link view/create/copy/revoke (`GET /api/canvas/public-shares`, `POST /api/canvas/export-prepare`, `POST /api/canvas/export-decide`, `POST /api/canvas/public-share-revoke`), and per-design `Allow network` toggle (`GET`/`POST /api/canvas/network-access`). Saved Project terminal actions (`ProjectActionsSheet.tsx`) are exposed from the Project view (`ThreadsScreen.tsx`) and the tools for threads with a folder or checkout (`ThreadPanesSheet.tsx`) for host-person sessions via `POST /api/code/project-terminals` (`preview-action`, `start-action`, `read-output`, `stop`). A writable host-person session can choose **No Project** (`NO_PROJECT_OPTION_ID`, `create-scratch-project`). Group threads with a private checkout or scratch folder under **No Project** and omit their folders from Project pickers. Offer **Turn into project** (`PromoteScratchProjectSheet.tsx`, `promote-scratch-project`) in row actions and Thread details. Restricted, watching, unproved and stale sessions have no mutation controls. The host refuses unauthorized requests with `403`. |

## Languages

Added 2026-12-26 (maintainer request, 2026-12-26). The phone's own words come in
English, Norwegian (bokmål), Swedish, Danish, German, Spanish, French,
Brazilian Portuguese and Polish.

- **Choice.** Language, under General in Settings, follows the phone's languages, in the
  person's order, or holds one the person picks. Changing it starts the app
  again, after asking. A phone in a language the app does not have reads English.
  The choice is this phone's: no computer is told of it.
- **What is translated.** The phone's words, and the finished English that
  shared packages hand it: labels, refusals and status words. What an agent, a
  person or another computer wrote is shown as it was written. Octant and
  provider names keep their spelling. The phone translates “thread” and
  describes the relevant access or Project choice. A place in the computer's
  own menus keeps its English name when those menus are in English.
- **What is sent stays English.** A title or a note the phone writes by itself
  and sends to a computer is the same in every language. Text it puts in the
  composer is in the app's language, since the person reads and edits it before
  sending.
- **Dates and clock times** follow the phone's own region while the app speaks
  the phone's first language. Otherwise they are written in the app's language
  as that region writes it, so an English sentence never holds a Finnish month.
- **English is in the code.** A phrase is `t("Send")` or ``t`${count} files` ``,
  and a catalogue in `apps/mobile/src/language/catalogs` maps it to its
  translation. A phrase no catalogue has is shown in English, never as a key.
  A word English uses for two things says which one it is:
  `tSense("Open", "state")` beside `t("Open")` for the button.
  A shared label that puts values into words takes the client's words (`Say` in
  `packages/domain/src/say.ts`); any other shared sentence is looked up by its
  wording (`tShared`). Every catalogue holds the same phrases, each with the
  values its English has (`catalogues.test.ts`).
- **Outside the app.** Widgets, Live Activities, notifications, their buttons
  and the share sheet speak the app's language too, also where the person chose
  one the phone does not use (maintainer request, 2026-12-27). They run without
  the app, so each start writes their words and the language of their dates to
  a file only they can read (`apps/mobile/src/language/outsideWords.ts`, read by
  `OutsideWords` in Swift and Kotlin). They have no plural rules: a phrase with
  a count has one wording that suits every number. Before the app has run once,
  and for a phrase the file lacks, they speak English.
- **Alerts from a computer.** A computer sends an alert's closed wording in
  English, and the phone says it in its own language as it arrives. Names of
  threads, Projects and computers stay as they are. A build older than this
  shows the English.
- **Still English.** What the system reads from the app before it runs has no
  words of ours to use: the names of the Siri and Shortcuts actions, the
  widget's name in Android's picker, and the line that announces a Live Activity
  a computer started. On iOS the questions the system asks for the app (camera,
  microphone, photos, Face ID, local network) and the Home Screen quick actions
  are translated (`apps/mobile/src/language/system`) and follow the phone.
  The New thread shortcut opens `octant://new-thread`. Older pinned shortcuts
  still open the same empty draft after unlock. Both links reject extra
  paths, queries and fragments. Opening a shortcut never sends a message.

## Goals and Side Chat

Added 2026-12-26 (maintainer request, 2026-12-26). Both are offered only to a
phone the host says acts as its own person, at Full
([Remote client authority](remote-client-authority.md#goals-and-side-chat-from-a-device)).
A computer whose Octant has no such route is named with "Update Octant on
{computer}".

- **Goal.** A folder thread's Views and panes has a Goal row that opens the goal in
  a sheet of its own: status, objective, acceptance criteria with their latest
  evidence, budget and use. The person sets, revises, pauses, resumes and
  completes it there, and starts, pauses, resumes and stops its loop. A goal is
  completed, never cleared; the phone asks once before Complete, because a
  complete goal cannot be resumed.
- **Checkout threads.** A checkout thread's goal is only read, as on the computer, and the row
  appears once there is one. A text thread has none.
- **In the thread.** An active goal, or one that has spent its budget, stands
  under the conversation as one line that opens the sheet. It asks nothing, so
  it is no card and takes no part in the
  [cards above the composer](../../DESIGN.md#cards-above-the-composer).
- **Side Chat.** The thread's menu opens its one Side Chat, beside it where the
  stage has room for two threads and over it otherwise. The menu says Reopen
  Side Chat for one opened since the app started; the host keeps Side Chats out
  of every list, so the phone cannot know of another until it opens it. The
  screen is titled "Side Chat about {title}", says what it can read, and leads
  back to its thread.
- **Use in source draft.** On a finished reply this puts the host-prepared text
  after what the source thread's draft on this phone holds. It never sends,
  queues or steers. The draft keeps the
  [typed reference](thread-messaging.md) through a restart, the wait for an
  unreachable computer and the queue, and the host checks it at each send. A
  draft takes four such replies; clearing its text drops them.

## Fork and rewind

Decided 2026-11-01: the phone offers what the desktop and web clients offer on
a sent message ([Architecture: thread bindings](../architecture.md#one-thread-and-its-bindings),
"Rewind and fork instead of edit"). It adds no route and no authority.

- **Where.** Fork from here and Rewind to here sit under every message of a
  thread the phone can open. A reply forks through itself
  and a person's message through the reply before it, so the first message
  offers no fork. Rewind from a person's message removes that turn and every
  later one; from a reply, the turns after it. A checkout thread shows its newest
  turns, so its first shown turn offers no fork.
- **Same commands.** A text thread sends `branch-chat-thread` and `rewind-chat-thread`
  to `/api/chat/commands`; a folder thread sends `fork-work-thread` to
  `/api/work/threads/commands` and `rewind-work-thread` to
  `/api/work/turns/rewind`; a checkout thread sends `fork-code-thread`,
  `preview-code-rewind`, and `rewind-code-thread` to `/api/code/commands`. The
  remote route classifier already forwards these prefixes to a paired device.
- **What the host does with a paired device.** A checkout operation from a paired
  device is the person's, as a local window's is (maintainer decision, 2026-11-12):
  a fork, a conversation-only rewind, and a rewind that puts files back are
  all allowed. Under Full access the host asks nothing and allows an in-place
  restore directly; under Ask first and Accept edits, a device paired at
  Full or Approve and steer confirms the restore on the phone through
  `/api/code/operation-approvals/{challenges,confirmations,cancellations}`
  (`code.approve-own-action`, biometric confirmation via `confirmCodeOperationOnPhone`),
  minting a one-use approval scoped to that device and exact restore command.
- **What the phone offers.** Files for every checkout thread whose preview reports
  files that can come back, with the same list of paths and the same single
  confirmation, whenever the thread is under Full access or the device's session
  can confirm on the phone (`Full` or `Approve and steer`); text and folder threads keep
  no files, and the sheet says so. Read-only and unproved sessions offer
  the conversation only and say why in plain words. The host's own refusal, such
  as a stale version or a writing turn in another thread on the checkout, is
  shown as it is.
- **While a turn runs.** The actions are not drawn while a turn starts, runs,
  or waits, and not while the host is stale or disconnected; the host refuses
  the same cases. Neither action waits on the phone.
- **The composer.** After a rewind of the conversation, the removed message
  returns to the phone's composer above any draft already there.

Rationale: confirming an in-place restore below Full access reuses the host's
single-use `code.approve-own-action` challenge bound to that exact restore
command and device session, keeping authority on the host while read-only and
unproved sessions stay conversation-only.

Not proven without a device: the touch layout on a real phone, and a live checkout
rewind with files (both under Full access and confirmed on the phone below Full
access). Both are live-test cases for the maintainer's device pass
([device acceptance pass](../mobile-testflight.md#device-acceptance-pass)).

## Phase B (Android): internal builds of the same client

- The Android artifact is the same `apps/mobile` client with the same authority
  and the same package name. It is distributed to maintainer-chosen testers
  only; no public Play listing, open or closed testing track with external
  sign-up, or store review is opened.
- Builds run from a manually dispatched workflow on `main` in a protected
  environment, like the iOS workflow. Pull requests receive no release
  credential. The signing keystore lives in EAS's credential service, never in
  the repository, GitHub variables, artifacts, or logs.
- Before a build counts, Android reaches parity on the hardening the iOS pass
  checks: keys in hardware-backed storage where the device offers it, the
  biometric or device-credential gate, pinned TLS to a self-made listener
  certificate, and screenshot and recents protection through the existing
  screenshot privacy port (the platform's secure-window flag) for screens that
  can show thread content. A missing adapter is named as unavailable, never
  recorded as passing.
- Acceptance is the [device acceptance pass](../mobile-testflight.md#device-acceptance-pass)
  on a physical Android device, with the build and device recorded.

### Android build rules

The operator steps live in the
[Android runbook](../mobile-android-internal.md).

- The `Mobile (Android internal)` workflow takes no input, runs only by hand,
  and builds only when dispatched on `main`, in its own `mobile-android-internal`
  environment holding only `EXPO_TOKEN`. Reason: a separate environment makes
  an Android build its own maintainer approval, and its token can be revoked
  without stopping TestFlight.
- The `android-internal` EAS profile builds a signed APK for internal
  distribution with `credentialsSource: remote`, a version code from EAS's
  remote version state, and the same JavaScript configuration as the iOS
  release. The workflow passes `--freeze-credentials`, so a missing keystore
  fails the build rather than EAS making a second signing identity.
- The Android `android-internal` and `production` profiles require a Firebase
  client for `app.octant.mobile` in the EAS production file variable
  `GOOGLE_SERVICES_JSON`. The builder validates the file. The local CLI and
  GitHub runner cannot infer whether a secret file is present. Development and
  preview builds can still run without push. Registration, a sender authorized
  for that project and [physical receipt](../mobile-android-internal.md#push-on-android)
  are separate checks.
- The workflow's public log names no install link and no build id. Reason:
  anyone holding an internal build's page or APK link can install it, and
  this repository's logs are public; EAS's output stays on the runner and is
  printed with links and ids withheld. The maintainer shares the link from
  EAS with each tester.
- A mock scenario reaches only a local run or the `development` and `preview`
  profiles; any other profile, including one added later, gets none.
- The window carries Android's secure flag (`FLAG_SECURE`) from launch,
  covering every screen rather than only those showing thread content, so no
  screen can be missed. The native module starts with the flag set and applies
  it again whenever the activity returns to the foreground; the app applies the
  session's choice again at launch. Settings can switch to standard capture for
  the rest of that launch only, so every launch starts protected. Reason: a
  per-screen flag fails open on any screen it forgets, and a remembered opt-out
  would leave a lost phone's recents unprotected.
- Unlock and high-risk confirmations ask Android for Class 3 biometrics or the
  device credential, never Class 2 (a camera face unlock). Reason: Face ID and
  Touch ID are Class 3, so this is parity, not a stronger rule. Android 9 and
  10 (API 28 and 29) are the exception: AndroidX refuses to pair Class 3 with
  the device credential there, throwing on the main thread, which would crash
  every prompt, so those two versions keep Android's default (any enrolled
  biometric or the credential).
- Secure storage keeps expo-secure-store's keystore-backed encryption. Settings
  states where the keystore holds a key made the same way (secure hardware or
  software only), from a probe key made and deleted in one call; a damaged or
  unknown answer reads as not reported, never as protected. Software-only
  storage is disclosed and blocks nothing, since the rule is hardware "where
  the device offers it".
- Android backup is off (`allowBackup: false`), and the overlay, location, and
  media-location permissions are removed from the merged manifest.
- The pinned TLS exchange is the existing in-tree Kotlin source. The server
  pairing smoke test compiles it with `kotlinc` for a desktop JVM, with a
  stand-in for `android.util.Base64`, and pairs, streams, and refuses a wrong
  pin against a real host listener wherever `kotlinc` and `java` are installed.
  CI's server job sets `OCTANT_REQUIRE_KOTLINC=1`, under which a runner
  without them fails those tests instead of skipping them. Reason: GitHub's
  Ubuntu 24.04 image ships both (Kotlin 2.4.21 and Java 17 in the 2026-10-23
  image), but a skip passes, so an image that dropped either would leave the
  Kotlin source untested with every check green.
- Remaining maintainer steps: create the protected environment with
  `EXPO_TOKEN`; set up the keystore once in EAS; dispatch the workflow on
  `main`; run the device pass on a physical Android phone and record the
  build and device. The `android-modules` job in **Mobile CI** compiles the
  release Kotlin targets for Android changes without signing or Firebase.

### iOS capture and key storage rules

The iOS side of `modules/octant-device-protection` gives the same two ports
their iOS answers. The `ios-modules` job in **Mobile CI** compiles the
Swift modules and extensions in Debug for the Simulator with push enabled.
Platform-specific module changes select that platform. Shared module inputs,
app configuration, config plugins, the mobile manifest and `bun.lock` select
both platforms. These path-filtered jobs run on pull requests outside the
required merge queue checks. The first run on a device is the next TestFlight
build, and the iOS items in the
[device acceptance pass](../mobile-testflight.md#device-acceptance-pass) are
its acceptance.

- iOS has no secure-window flag and no public interface that keeps a
  screenshot from showing an app. The module covers each of the app's scenes
  with an opaque window while the scene is not active, which is when iOS
  takes the app switcher's snapshot, and while its screen is captured
  (recording, AirPlay mirroring, a wired capture; from iOS 17 each scene's own
  capture state, watched for changes; earlier the screen's flag and
  notification). While captured, the cover
  says why Octant is hidden and how to show it. Settings names what is covered
  and says that a screenshot is not blocked. Reason: the known way to hide
  content from a screenshot rests on an undocumented UIKit layer that an iOS
  release can change without notice, which would turn the protection into a
  false claim.
- As on Android, the cover spans every screen rather than only those showing
  thread content, starts on before the app's JavaScript runs, and Settings can
  switch to standard capture for the rest of that launch only. A system sheet
  such as Face ID makes the scene inactive, so the cover also shows behind it.
- Secure storage keeps each item as a Keychain item that can be read only
  while the phone is unlocked and that a backup restores only onto the same
  phone (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`), under Octant's own Keychain
  service. Reason: expo-secure-store's default (`WHEN_UNLOCKED`) lets an
  encrypted or iCloud backup carry the device signing keys to another phone,
  where Android keeps them on the phone by turning backup off.
- An item an earlier build wrote under the library's default service is moved
  on its first read: written under Octant's service, then deleted from the
  old one. A write or a delete also removes the old copy, and the storage runs
  one call at a time, so a write landing during a move is never overwritten by
  the older value. Reason: the Keychain keeps an item's accessibility when the
  item is written again, so rewriting it in place would leave it movable, and
  deleting before writing could lose every pairing to a crash in between.
- Settings states where the keys are: in this phone's Keychain, encrypted
  under keys its Secure Enclave protects, readable only while unlocked, and
  not carried to another device by a backup. A device without a Secure
  Enclave (the Simulator) reads as software only, and an unknown answer as
  not reported. On Android it says that the keys are encrypted with a key the
  secure hardware holds, since the keystore key, not the device key, is the
  one that lives there.

## Phase C: host-originated push

### Off until the person turns it on

- **Which way a host sends.** Settings › Notifications › **Phone
  notifications** has a switch and **Send through**: a [phone notification
  service](octant-connect.md#phone-notifications), or the person's own Apple
  (`.p8`) and Firebase service-account keys. Both, the keys and a service's
  address are set only in a local desktop window (`/api/desktop/push-sender*`).
  A typed address is kept only once a service has answered there. Choosing the
  other way turns sending neither on nor off and leaves stored keys in place,
  and one way never stands in for the other when it fails.
- **What a host starts with.** A host nobody set up sends through the service
  its version of Octant comes with, with the switch on. A build that comes with
  none starts with the switch off and own keys. A host set up before there
  was a choice keeps its keys and its switch. Until a phone's own person turns
  notifications on, a host sends nothing to anyone. When a phone or a window reads
  what the host can send, it asks the service which phones that serves, with
  nothing about who asks.
- While the switch is off (and the host has no linked sender), no request
  reaches a service, Apple or Google, `GET /api/remote/auth/push-token` reports
  `status: "unavailable"` with the exact reason (`off`, `no-credentials`, or
  `service-unreachable` when the switch is on and the service does not answer),
  and the phone shows that state honestly.
- Push is off for every device until the person enables it on that phone. The
  phone asks the operating system for permission, takes the platform token,
  checks `GET /api/remote/auth/push-token`, and registers directly with each
  paired computer it chooses.
- The host owner sees, in Settings › Computers & devices, which paired devices receive
  notifications, how the last one ended with a plain fix for a failure, and can
  turn any of them off with **Stop** or send one a test with **Send test**
  (`GET /api/desktop/push-sender/deliveries`, window only). A device can change only its own
  preferences. Preferences are per device and per kind: approval needed,
  waiting, failed, completed, opt-in "Show thread names" (off by default), and
  "New devices" (on by default).
- Pairing with a code and signing in both end on [the question about
  notifications](#the-question-about-notifications).
- Turning notifications off for a computer clears delivered alerts and
  blocks new ones locally. If the paired computer cannot confirm removal,
  the phone retries for that pairing on reconnect. See
  [Rotation and forgetting](#phone-rules).

### Follow a task

From a live thread, More → Follow a task sets one condition for this
phone and thread on its directly paired Full computer. Phone notifications
must already be enabled. Replace the choice or stop following from the same
sheet. Store the condition with the phone's registration and update it with
a revision check. Keep it on token rotation and clear it on removal.

Choose a successful turn, failure, a question or approval, a linked pull
request ready to merge, or a turn still running after 5, 15, 30 or 60
minutes. Failure includes structured test failures and linked open pull
request check failures. Readiness uses the board's current rules. Repository
events use the existing manual or enabled Project refresh with no new polling.

Until the first match, limit ordinary alerts for that phone and thread to
the selected condition. Consume the choice on the first match even if the
phone's switches, quiet hours or rate limits suppress delivery. Then resume
ordinary preferences. Grouping still applies. A receipt may carry a closed
`taskUpdate` value. Use fixed words for Tests failed, Pull request checks
failed, Pull request ready to merge, Thread still running and More thread
updates. A notification never approves, merges or replies by itself.

### What the host keeps

- The destination record (`version: 2`, device id, platform, platform push
  token, preferences, the collapse key the host makes for it, the public key
  the phone wants its alerts encrypted to, updated time) is
  kept owner-only under the data directory, beside the device inventory, outside
  the journal and every export. It survives a restart and is deleted when the
  device is revoked, revokes itself, signs out, or is removed as
  `pairing-abandoned`. Legacy v1 records carrying `notificationPublicKey` are
  cleared automatically on upgrade (`destination-gone`), and new v1
  registrations are refused with 400.
- The live-status record (device id, platform, the phone's own activity token,
  its push-to-start token, the Android channel, thread names) is kept in the
  same file under the same rules, with the host's own notes on it: the Apple
  broadcast channel it made for that phone's card, whether it starts the card,
  and when it started the one that is showing. For a card started through a
  service the host keeps the service's address and the card's random name in the
  channel's place, under the same rules. A channel the host let go of is
  kept there too, with its host id and when its card started, at most 256 of
  them, until its card is ended and the channel deleted. See
  [Live status start](#live-status-start).
- The host's push sender switch, the way it sends, the address of a service the
  person gave and the APNs environment live in
  `remote/push-sender-setting.json` (owner-only `0600`, written atomically;
  migrates any legacy `hub.directPush` setting on first load). Apple and Google
  credentials live in the host's credential broker namespace
  (`push-platform-credentials`), never in settings files, the journal, logs,
  responses, or exports. Changes to the switch, way, environment, or credential
  presence journal `host.push-sender-changed@1` without any credential value.
- The journal records that a device's push registration was added, changed, or
  cleared, and one delivery receipt per notification (`remote.push-delivery-recorded@1`:
  kind, device id, thread id, outcome, time, and for a failure a closed reason).
  The reasons are `apns-wrong-environment`, `apns-wrong-topic`,
  `apns-key-refused`, `apns-key-unreadable`, `fcm-token-refused`,
  `fcm-sender-mismatch`, `fcm-auth-refused`, `platform-throttled`,
  `platform-unreachable`, and `platform-failed`; each is chosen from Apple's
  status and reason word or Google's FCM code (the `FcmError` detail's
  `errorCode`, else the generic `error.status`) and never stores their
  text. Through a service they are `service-unreachable`, `service-busy`,
  `service-wrong-app`, `service-not-offered` and `service-failed`, chosen from
  its closed answer. A test notification has no thread, so its receipt is its own event
  (`remote.push-test-delivery-recorded@1`) that the phone's Inbox read never
  lists. The desktop's last result for a phone counts it, and the held-back
  summary's receipt, with the thread receipts (`readLastPushDeliveryPerDevice`),
  so a phone tested after registering does not read "No notification sent
  yet". It records no token, credential, or notification text. Tokens and credentials never appear in logs, responses,
  diagnostics, or receipts.
- `remote/push-registrations.json` and `remote/push-sender-setting.json`
  (directory `0700`, files `0600`) are written by atomic rename and deleted when
  removing all local data. A file that cannot be read back exactly holds no
  registrations, so the host delivers nothing until each phone registers again.
- Which credential changes clear a registration: a sign-out, and every loss
  of standing (a revoke by the host or by the device, `pairing-abandoned`,
  credential expiry, host key recovery). A key rotation keeps it, and so does
  a listener stop. A reason the host does not name clears it as a revoke. When
  the remote gateway is enabled, any registration whose device is not active is
  cleared (`device-without-standing`).
- An owner's **Stop** on the desktop's phone list clears the registration with
  the reason `owner-stopped`, journaled as the host's act, so the journal tells
  it apart from the phone turning itself off (`device-cleared`).
- A clear removes the token before journaling it, so a failed append still
  leaves it gone and is reported. A registration writes the file inside the
  journal's transaction and restores the previous file if the append fails, so
  no token is kept that the journal does not record. The registration route
  checks the device's session again after reading the body, so a registration
  cannot land after a concurrent revoke or sign-out cleared it.

### What leaves the host

Every push message sent to Apple (APNs) or Google (FCM) is constructed through
one nominal branded domain builder (`CheckedPushMessageV2` in
`packages/domain/src/pushNotificationPolicy.ts`), whether it goes straight there
or through a service; `packages/push-sender` takes no other readable message.

- **Allowed fields.** Closed status words ("Approval needed", "Waiting for you",
  "Thread failed", "Thread completed", "Move waiting", "New device",
  "Test notification", "More threads finished"), counts,
  opaque IDs (`hostId`, optional `threadId`, `mode`), transport fields
  (`version: 2`, `collapseId`, `urgency`), and the computer's label. Thread
  titles, project names, and automation names are included **only** when that
  phone opted in to **Show thread names** (off by default; [decision M2](#maintainer-decisions)).
  Device names on `device-joined` and destination names on `move-waiting` still
  show when Show thread names is off; `privateAddress` is dropped from
  `device-joined`, outside-agent name prefixes are dropped from thread alerts,
  and `alertId`, `automationId`, and `automationRunId` never leave in push
  payloads.
- **Through a phone notification service.** The alert is built and checked as
  above and then encrypted for the phone, so what leaves is the fixed
  placeholder, the encrypted text, the phone's token, the `collapseId` and the
  urgency. A live status stays readable, since iOS draws it without the app. While
  the phone has not opted in to **Show thread names**, it says "Your computer"
  in the label's place, and the phone puts back the name it knows. Android's
  live status goes the same way under the same rules. A phone that gave no key
  gets the placeholder, never readable words.
- **Test notification.** The `test` alert kind carries the closed word "Test
  notification" and the computer's label, and nothing else: no thread, mode or
  person. A phone may send one only to its own registration
  (`POST /api/remote/auth/push-token/test`), a local window to any receiving
  device (`POST /api/desktop/push-sender/test`), and each device is limited to
  one in thirty seconds. A test also spends the device's shared windows, so the
  twelve-alerts-a-minute hard line below holds for it too (a full minute
  answers "rate-limited"). It is not part of the thread kinds the Inbox reads, so
  an older phone's deliveries list still decodes; an older phone that receives
  one shows its generic placeholder.
- **Category.** The host adds one closed `category` to an alert and changes
  nothing else in the payload: `review` on `approval-needed`, `reply` on
  `waiting` and `completion`, none on the rest (APNs `aps.category`, FCM data
  `category`). The phone ignores a category it does not know, and it sets the
  action from the checked kind rather than from the payload, so a placeholder
  for a computer the phone forgot offers none. The phone builds its own
  buttons from the checked kind. Only a complete thread target with a mode
  offers Review (`?focus=card`), Reply or Follow up (`?focus=composer`),
  or Snooze (`?focus=snooze`). No action accepts a duration, draft or answer
  from the payload. A generic placeholder offers no buttons.
- **Held summary.** The `held-summary` kind carries the closed word "More
  threads finished", a count in its body ("7 more · On Studio Mac") and the
  computer's label, and no thread or mode. Tapping it opens Inbox. **View
  activity** opens the dashboard through the bare `octant://activity` link.
  An older phone that does not know the kind shows its generic placeholder.
- **Never sent.** Prompts, transcript text, diffs, file paths, tool arguments,
  private addresses, and secrets never enter the builder.
- **Host-side secret check.** Before shortening or sending, every free-text
  field (thread title, project name, automation name, computer label, device
  name, destination name) passes `checkPushLabel` (`packages/domain/src/pushLabelPolicy.ts`):
  1. It checks secret-shaped patterns (`secretShapedTextPolicy.ts`,
     `secretGuardPolicy.ts`, legacy `SECRETISH`, and `ABSOLUTE_PATH`) on both
     the raw and control-stripped text.
  2. It checks against the exact values of secrets Octant holds on the host
     (`apps/server/src/push/heldSecretValues.ts`): active and recently ended
     in-memory secrets (`secretRedaction.ts`, including broker-issued secrets
     and OAuth tokens), remembered pasted thread secrets, and stored host
     credentials in the credential broker (provider keys and push credentials)
     — reading stored secrets into host memory once per run and **never**
     reading linked 1Password items (those are skipped by reference status).
  3. Any matching field is dropped whole to its safe fallback (status word only
     for thread/project/automation names; `"your paired computer"` for computer
     label; `"A new device"` / `"another computer"` for device/destination).
  4. **Fail closed.** If the host cannot read its stored secrets (for example,
     a locked or unavailable keyring), the builder drops all free-text fields
     to the generic placeholder (`"Octant"` / `"A paired computer has an update"`).
- **Wire shapes.**
  - **APNs alerts:** `apns-push-type: alert`, `apns-collapse-id`, `apns-priority`
    (10 for `high`, 5 for `normal`), `aps.alert` (`title` ≤ 80 B, `body` ≤ 120 B),
    `aps.thread-id: hostId`, `aps.mutable-content: 1`, and
    `octant: { v: 2, kind, hostId, threadId?, mode? }`.
  - **APNs Live Activities (used by Slices 4/5):** `apns-push-type: liveactivity`,
    `apns-topic: <bundleId>.push-type.liveactivity`, `aps.content-state`
    carrying `{ name: "AgentActivity", props: { ... } }` with `stale-date` and
    `timestamp`.
  - **APNs Live Activity start (iOS 18 and later):** the same push type and
    topic, sent to the phone's push-to-start token with `aps.event: "start"`,
    `attributes-type: "AgentActivityAttributes"`, `attributes: { hostId }`, the
    first `content-state`, an `alert` of the computer label and the closed
    summary words, `input-push-channel` naming the broadcast channel the card
    then follows, and `apns-expiration` at that state's `stale-date`, so Apple
    holds a start for a phone out of reach no longer than the ten minutes its
    state is current. Updates and the end go to
    `POST /4/broadcasts/apps/<bundleId>` with `apns-channel-id` and no topic.
  - **FCM alerts:** data-only message with string fields `v: "2"`, `kind`,
    `hostId`, optional `threadId`/`mode`, `title`, `body`, `collapse_key`, and
    Android priority (`high` / `normal`).
  - **Encrypted alerts:** APNs `aps.alert` holds the placeholder and `octant` is
    `{ v: 3, key, text }`; FCM's data is the same three as strings. They are HPKE
    (RFC 9180, base mode, X25519, HKDF-SHA256, AES-256-GCM) over the alert's
    fields padded to 1,024 bytes, its info naming the host and the device.
  - **FCM live status:** data-only message with `type: "live-status"` and
    checked JSON `payload`, without `collapse_key`.
- **Live progress.** Live Activity and Android ongoing notification rows
  may include the current turn start time, completed steps and a known
  total. Distinguish approval and input waits. Use the recorded plan when
  available or count successful tool steps without making up a percentage.
  Only show elapsed time for a current turn with a known start. Hide it
  on terminal and stale rows. No plan text, tool arguments or private
  messages enter the progress fields. Older rows still show their state.
  The compact Island shows the Octant mark and, beside it, one state: the
  most pressing wait, else running work, else finished results, with a count
  only when more than one thread shares it. The minimal Island shows that
  state's glyph alone. Both use the Island's own ink. The ring for running
  work stands still, since a Live Activity cannot animate on its own. Other
  compact live surfaces summarize the computer's attention and work totals
  across simultaneous tasks. Prefer approvals, input, failures, running
  work and then finished results when opening a thread. Fresh waits can
  focus a card. Stale taps only open the thread. The Lock Screen and
  expanded Island can open individual rows. Drop secondary text and rows
  before sacrificing the distinction between approval and input.
- **Collapse id.** 22 unpadded base64url characters, the first 16 bytes of
  HMAC-SHA256 over the thread id (run id for an Automation run without a thread,
  or wait id for a held move) under a random 32-byte key kept per registration.

### Live status start

- **Choice per computer.** Only switching on **Live status** permits a
  card or token registration. Pairing, turning ordinary alerts on and
  **Show thread names** are separate choices. Keep a saved yes or no,
  including a yes from the earliest preferences. Missing, unreadable or
  cleared choices grant nothing. **Turn off for this computer** turns off
  Live status too. Restoring ordinary alerts leaves it off. Signing out
  removes a yes and the choice to show names. Pairing again needs a new yes.
  The phone tells a computer it does not follow to drop its registration on
  connection and retries a failed clear. Until it reconnects an older
  registration may still deliver. The native list on each platform starts
  empty on upgrade and is rebuilt from explicit choices. The iPhone ends
  other cards when it sees them. Android checks the list before posting
  or redrawing, including after restart.
- **Delivery after opt-in.** An iPhone can draw a card locally even when
  the computer cannot send. It registers nothing with such a computer and
  the card reads out of date after ten minutes. Android needs a computer
  that can send and system notification permission. It rechecks permission
  on foreground and preference changes. Denial pauses a saved yes, clears
  registration and withholds the token. A computer can send alerts while
  reporting that it cannot follow this card (`liveStatus: false`).
- **Who starts the card.** An iPhone on iOS 18 or later hands a followed
  computer its push-to-start token. A computer that sends with its own Apple key
  then makes an Apple broadcast channel for that phone's card and answers the
  registration with `starts`. One that sends through a
  [service](octant-connect.md#phone-notifications) answers the same, and the
  service makes the channel together with the start. It answers `updates` when it can only update a
  card the phone drew, and `none` when it cannot send. Where the answer is
  `starts`, or has not arrived yet, the phone draws no card of its own, so
  one card shows. Everywhere else the phone draws the card while Octant is
  open, as before. An answer that comes back over a connection the computer
  no longer has is not kept: the phone registers again over the one that
  replaced it.
- **Lifecycle.** The computer starts the card with one push to the start
  token while something is working or waiting, then updates and ends it on
  the channel, with Octant open or closed. A card the phone drew earlier and
  still reports is updated until it ends; the next one starts by push. A
  card is ended 15 minutes after work was first seen resting and replaced at
  7 hours 45 minutes. Starts are limited to one a minute and six an hour for
  each phone, and every attempt counts, so a refusal is not repeated against
  Apple's own budget.
- **Names hidden out of reach.** A computer told to show thread names on the
  cards it starts goes on doing so until it answers a registration without
  them; in reach, it redraws the card at once. When the person hides them
  while the computer's list is not current, the phone stops following that
  computer on the system side until it answers, which ends its cards and any
  it starts meanwhile. Hidden names come first: the card the computer kept on
  its channel does not come back, and its next card starts as usual. The
  phone knows what it told a computer only while Octant runs, as with a card
  it draws itself.
- **A card the phone draws.** The Live Activity and the Android ongoing
  notification the phone posts itself follow the computer's rule, so the two
  never disagree: a card starts only for work that is running or waiting,
  never for a finished or failed run alone, and goes 15 minutes after that
  work rested. One that was ended, by the computer or by the person, is not
  drawn again until work is running or waiting. A card left from before Octant
  locked or closed is brought up to date once when the app returns, and its
  quiet time counts from when the work last moved.
- **One channel a card.** Each card the computer starts follows a channel
  made for it and used for no other, so an `end` Apple still holds can never
  reach a later card. The channel is kept beside the registration: owner
  only, never journaled, and part of no answer to a client. One made when the
  phone registered stays with the registration until a card starts on it.
  When a card ends, when its registration goes (clear, revoke, sign-out, a
  change of platform), or when the phone stops asking the computer to start
  its cards while one is up, the computer lets that card's channel go: it
  sends the card's `end` on it, keeps the channel while the card can still be
  on a phone, so one that was out of reach still gets the `end` Apple holds,
  and then deletes it. That is eight hours and ten minutes after the start
  was sent: Apple holds a start for the ten minutes its state is current, and
  iOS ends a Live Activity itself eight hours after it started. An `end` that
  goes out within eleven minutes of the start is sent once more when they are
  over, since the start may still have been on its way and a card that starts
  after its `end` never hears it. A start Apple never answered may have put a
  card up all the same, so its channel is let go like one that carried a
  card, and the next try starts on a new one. So is a channel that takes no
  more updates, because Apple no longer knows it or it was made for another
  app or environment than the computer now sends with. An `end` and a
  deletion go where the channel was made, whatever **Send through** and
  **Development build** now say, so a card from before a change is still ended.
  A card started through a service is let go the same way, except that the
  service deletes its channel itself. A channel let go
  with no card started on it, and one Apple reports gone, is deleted at once.
  An `end` or a deletion Apple did not take is repeated ten minutes later on
  the computer's own clock, and after a restart from what the file holds. A
  refusal also ends that round, and the other channels are asked for a minute
  later, so an Apple that cannot be reached is asked one thing at a time and
  no card's update or phone's registration waits behind them. Each round
  starts with the channel due longest, so channels Apple keeps refusing take
  their turns and hold back none let go after them.
- **Told to stop sending.** Turning Phone notifications off, or closing the
  audience, takes back each card the computer started: its `end` and its
  channel's deletion still go out, with sending otherwise off and for any
  audience. The switch does so at once. An audience closes with a restart,
  and the computer takes its cards back as it comes up. A computer whose
  Apple key is only not at hand, as it is for a moment after it starts,
  keeps its cards on record and takes nothing back.
- **A computer the phone no longer follows.** The phone keeps the computers
  it follows where the app reads them at launch, and ends any card for
  another computer, whoever started it, each time it runs. The system runs
  the app when a push starts a card, so a computer that was out of reach when
  it was removed cannot leave one standing.
- **Limits.** Start by push needs the computer's own Apple key or a service.
  It is never handed to a linked computer, whose key is another computer's, and live
  status is closed during the [local recipient pilot](#local-recipient-pilot):
  the status answer says so, a registration is refused with 403, and a phone
  that was refused asks again only over a new connection or when the app
  comes forward. An older computer, an iPhone before iOS 18 and a build
  without push keep the card the phone draws. A computer set to the wrong
  Apple environment for the build (`apns-wrong-environment`) has every start
  refused, as its alerts are, and the phone it told it would start the card
  draws none, so no card shows until **Development build** is set right; a
  test notification names that fix.
- **Maintainer gates.** Enable the Broadcast capability for the App ID, then
  confirm on a physical iPhone that a card starts with Octant closed, follows
  the work, ends 15 minutes after it rests, and starts again for new work;
  and on an Android phone that the ongoing notification follows the same
  start and end.

### When the host sends

- **Notification profiles.** Store delivery choices for a saved view with
  this phone's registration on its computer. The phone reads the current
  registration before editing. Check the session, the registration's
  revision and current filter IDs on save. Applying a collection profile
  sets its individual filters and reports computers that did not save.
  A filter's other uses share that choice. Removing a collection leaves
  the filters and their profiles in place.
- Device switches take precedence. Match ordinary thread alerts by mode
  and Project on that computer. Without a matching profile, use the
  existing defaults. Among matching profiles prefer immediate, then grouped,
  then off. Quiet hours follow each computer's local clock, including
  overnight intervals. Only a profile that allows decisions through quiet
  hours can deliver a matching request then. Suppressed
  alerts are not replayed. Group completions over a minute per computer
  and device. Recheck eligibility before sending a count-only summary
  under the usual delivery limits. Automation and live status are separate.

- Ordinary threads of every kind notify on the four kinds (`approval-needed`,
  `waiting`, `failure`, `completion`), observed from journal lifecycle facts,
  deduplicated per thread, kind, and run, and rate limited per device
  (maintainer decision, 2026-12-13): approval-needed and waiting alerts have
  their own budget of six in any sixty seconds, so a burst of completions cannot
  hide a question; completions, failures and every other alert share a second
  budget of six; and a device never receives more than twelve alerts in any
  sixty seconds. Thread and automation alerts spend the same windows. The
  bound protects the person's phone from spam or phishing through a leaked
  platform token (hard line: threat model P4). What the second budget turns away
  is counted and sent once, when its window frees, as one "More threads
  finished" summary carrying only the count (kind `held-summary`, its own
  receipt `remote.push-summary-delivery-recorded@1`); it opens the Inbox. The
  counts and windows live in memory and reset when the host restarts. Automation
  runs share the same
  builder, secret check, per-device rate limit, and transport, deliver to all
  standing devices whose preferences allow the kind, and write
  `remote.push-delivery-recorded@1` per device for runs with a `threadId`.
- For an ordinary thread's approval or question, including a card held by
  a host service, give the person three seconds to answer. A matching
  task follow ends at the request, even if the phone stays quiet. A
  repeated checkout question ID can represent a new request. Identify the
  question by operation and frame, so replaying the same frame cannot
  consume another follow. In text threads, distinguish questions within the
  same attempt, including their position in a set. Keep these identifiers
  out of the phone payload and delivery record.
  The delay does not hold up other alerts. Recheck that the same request is
  unanswered, the thread is readable and the registration still stands.
  Check the phone's switches and quiet hours on both sides of the delay.
  Skip the alert if a live desktop window shows this computer's conversation
  in the focused or active pane of the active mode. The host knows the
  split but not the window width. An inactive pane can be hidden on a
  narrow desktop, so it never suppresses an alert, even in a wide split.
  Saved layouts and browser sessions do not count. Another app can cover
  the window without changing this check. Keep these checks local, including before
  handing off to a linked sender. A parked turn without a question,
  Automation and live status keep their own delivery rules.
- An approval-needed notification is sent whether or not the approval is
  remotely answerable; the thread screen states which. The host never sends a
  notification to a device whose authority could not read that thread.
- Delivery failure never changes thread, run, or approval state. A platform
  response reporting a gone token (`destination-gone`: APNs 410 `Unregistered`
  or FCM `UNREGISTERED`) clears the registration. APNs 400 `BadDeviceToken` is a
  failure that keeps it: a development-build token sent to Apple's production
  service is answered the same way, and clearing the registration would outlive
  fixing the environment setting.
- Cross-member thread moving is retired in the mobile client (no `OwnerMovesPanel`
  or `/moves` screen exists in `apps/mobile`); the wire contract keeps the
  historical `move-waiting` kind for compatibility only and no new phone UI
  handles `octant://hosts/<host>/moves`.
- A new device on a paired computer (`device-joined`), paired with a code or
  [accepted through Octant Connect](octant-connect.md#accept-once), notifies
  standing phones that kept New devices on, naming only the checked device name
  (no private address), and opens `octant://hosts/<host>/new-devices`.

### Direct delivery

A host sends through a phone notification service or directly to Apple and
Google with the person's own credentials ([decision M1](#maintainer-decisions)).
It can also choose a [linked sender](hub-and-spokes.md#phone-notifications-between-computers)
with explicit permission on both computers. The sender receives the checked
message and phone token for one send. The phone stays paired to its original
host.

- **Through a phone notification service.** For the published phone app, whose
  push keys no person can hold for their own computer. **Send through** names the
  service this version of Octant comes with, once there is one, or an Octant
  Connect at an address the person types. The host needs no account there and
  keeps no key. It asks the service which phones it sends to when a phone asks
  whether it can be notified, keeps the answer for ten minutes, and never asks at
  start-up. [Octant Connect](octant-connect.md#phone-notifications) owns what the
  service may read, keep and refuse.
- **With the person's own keys.** For a phone app they built under their own app
  ID. In a local desktop window, open Settings › Notifications › **Phone
  notifications**. Enter your Apple Developer `.p8` key (key ID, team ID, bundle
  ID, private key) and/or Firebase Admin service-account JSON, mark an
  Xcode-installed build as a development build if needed, and turn **Phone
  notifications** on. Credentials go directly into the host's credential store
  and are never returned, logged, or journaled; Settings shows only _Stored_ or
  _Not stored_.
- **Fixed outbound origins.** The host reads no URL from either credential file
  and follows no redirects. Through a service it calls only that address, under
  `/notifications/v1/`. With its own keys, outbound requests go only to
  `api.push.apple.com`
  (or `api.sandbox.push.apple.com`), `oauth2.googleapis.com`, and
  `fcm.googleapis.com`, and, to make and delete the channel of a Live Activity
  the computer starts, `api-manage-broadcast.push.apple.com:2196` (or
  `api-manage-broadcast.sandbox.push.apple.com:2195`), with a 10-second timeout.
- **Through a linked computer.** The linked sender repeats the host-side secret
  check against its own held secrets and sends directly to Apple or Google with its
  own stored credentials, which are never copied. A linked computer that sends
  through a service itself sends for no other computer, since that one can use the
  service too.
- **Version skew.** An older host without `GET /api/remote/auth/push-token`
  (404/405) causes the updated phone to clear any stale registration and show
  `"Update Octant on <computer> to use notifications."` A legacy v1
  `PUT /api/remote/auth/push-token` carrying `notificationPublicKey` is refused
  with 400.

#### Local recipient pilot

The privacy boundary is one approved local pairing. The pilot must never
notify another pairing, even on a host with previous registrations or a linked sender. APNs and FCM still receive the token, host ID, fixed kind and transport
metadata. Checked pilot alerts use **Octant** and **Open Octant to see the update.**
The reserved safety placeholder still applies when the secret check cannot run.
They carry no thread ID or mode, so taps use the paired computer or a fixed
list. Live status and both directions of forwarding are blocked. A Live
Activity the host started before the audience closed is still ended and its
channel deleted, as [Live status start](#live-status-start) describes: both
calls take the host's own sending back, and the `end` carries the computer
label and no thread, count or name. A delegated
token cannot prove a local pairing. Ordinary alerts also use generic text by
default, retaining their route and allowing checked labels only with thread
names explicitly enabled.

Operator procedure for a single trusted host profile:

1. Verify the installed **host** includes this control. Older hosts ignore it.
   Keep Phone notifications off, check for existing linked-sender
   grants and stop the host before changing the pilot file. A local sender
   switch alone does not disable delegation in ordinary mode.
2. With separate pairing and configuration approval, confirm the intended
   phones in person. Privately match each pairing to the current host and
   its active, unexpired row in `remote_device_projection` in the profile's
   `octant.sqlite3` (read only). Cross-check device label, pairing time and
   last connection. Require a user-approved pairing, and stop on ambiguity.
   Pass only the corresponding `device_id` values directly into the file.
   Keep IDs, labels, credentials and tokens out of command history, chat,
   screenshots and logs. Re-pairing requires a new selection.
3. In the private host profile, first install an empty
   `remote/push-pilot-required` marker. Keep it independent of routine
   policy replacements. Then atomically install `remote/push-audience.json`.
   Both must be owner-only regular files (0600 on macOS). Use
   `{"mode":"pilot","deviceIds":["<approved pairing UUID>"]}`, replacing the
   example with one or more distinct pairing UUIDs. The host checks both at
   startup. The marker blocks missing policies and `{"mode":"on"}`. A pilot
   without the marker, an empty list or an invalid file blocks delivery too.
   An ordinary profile with neither file retains its previous behavior.
   After any restore, ensure **both** files are present before starting
   a pilot profile. Losing both can restore normal scope and prior grants.
4. Restart with the switch still off. Open **Settings › Notifications ›
   Phone notifications** on the host. Reopen Notifications after a change to
   read a fresh snapshot. The authenticated local desktop
   `push-sender-status` reply reports the stored switch, Apple environment,
   credential presence and `readiness` (audience, pilot size and selected
   registration counts by platform, plus count of last failed outcomes).
   Require `pilotRequired: true`, `audience: "pilot"`, the expected pilot
   size, production APNs for TestFlight and
   both credentials for a two-platform pilot. Null registration counts mean
   the receiver list is unavailable. An unavailable audience cannot confirm
   the restriction. Counts prove neither opt-in nor receipt.
5. Get separate approval before enabling the sender. Normal activity can
   send immediately to already registered pilot phones. With each phone's
   permission, verify registration counts, then separately authorize one
   test per device. Confirm a generic lock screen, safe tap, no other
   recipients, and local removal after an offline opt-out reconnects.
   Watch the last outcomes in **Computers & devices › Phones receiving notifications**. Provider acceptance is
   insufficient without device confirmation.
6. On unexpected recipients, content, delivery failures or withdrawal
   failures, turn the sender off immediately and stop the host. Atomically
   replace the policy with `{"mode":"off"}`, restart and verify both the
   stored switch and the audience are off. In-flight requests may finish.
   Keep both files in place and verify `pilotRequired: true`. Obtain
   fresh approval before widening the audience or restarting delivery.

#### The question about notifications

Bringing a computer to the phone, by a code or by signing in, ends on one page:
**Turn on notifications?**, with **Turn on notifications** and **Not now**. It
names the computers it is about, the service that carries them where there is one,
and where to change it later. One tap answers for every computer that just came
here, and the system's own permission prompt comes only after that tap.

- It is asked only where a yes will work: the build has push, the computer can
  send to this phone, and an iPhone has not refused Octant before. Otherwise the
  person goes straight on. What is missing stands in Settings › Notifications.
- **Not now** is remembered on the phone. No computer that comes later asks again,
  until the person has turned notifications on for one themselves. A computer they
  turned notifications off for is not asked about either.
- A refusal in the system's prompt counts as Not now. The page then says where
  the phone's own setting is, and leads on.
- A computer that could not be told keeps the question up with the reason, for the
  computers that are left.

#### Phone rules

- The phone offers to turn notifications on for a computer only while its build
  has a notification port that reports `available` (false on the iOS Simulator,
  in an iOS build made without `OCTANT_MOBILE_PUSH=1`, in an Android build
  without `GOOGLE_SERVICES_JSON`, in Expo Go, and on web). A build without push
  names the reason (made without notifications, the Simulator, or no Firebase
  project) and what to install, never only "unavailable".
- An alert about the thread already on screen is listed without a banner or
  sound when it reports a completion or a failure; an approval or waiting alert
  about it still shows a banner. The screen tells the module which thread is
  open (`setForegroundThread`), and Android posts nothing in that case. A page
  pushed over the thread (Settings, a pull request) keeps it mounted but not on
  screen, so the screen clears that name while covered and names the thread
  again on return (`useForegroundThread`).
- Turning notifications on asks the system for permission, takes the platform
  token, checks `GET /api/remote/auth/push-token`, and registers the platform
  token directly with the computer (`version: 2`, with `threadTitles: false` by
  default). Turning **Show thread names** or **New devices** on or off
  re-registers immediately.
- **iOS notification service extension.** On iOS, the build plugin
  (`apps/mobile/plugins/withOctantPush.ts`) adds `aps-environment`, a shared
  App Group (`group.app.octant.mobile.status`), and an
  `OctantNotificationService` extension target that makes no network call. An
  alert whose text is encrypted (`v == 3`) is opened first. Before iOS displays
  an alert, the extension validates `octant` (`v == 2`, or the same fields from
  the opened text, allowed `kind`, bounded `hostId`/`threadId`/`mode`, stripped
  display text within 80 B title / 120 B body), sets `threadIdentifier = hostId`,
  builds the deep link (`octant://hosts/...`), and checks the App Group's
  non-secret forgotten-host list: if the payload is invalid or the computer was
  removed from this phone, it replaces the alert with the generic placeholder
  (`"Octant"` / `"A paired computer has an update"`) and strips the deep link.
- **The key alerts are encrypted to.** The phone makes an X25519 key pair for each
  computer that can encrypt for it (`takesTextKey` in the status answer) and
  registers the public half as `textKey`. The private half stays on the phone and
  out of its backups: on iOS in the Keychain under the status App Group, readable
  after the first unlock so that the extension can open an alert on a locked
  phone, on Android wrapped by a Keystore key. It opens the text of
  notifications and nothing else, and goes with the computer. Android keeps a
  removed computer's key for four weeks, which is as long as Google holds a
  message: an encrypted alert does not say who it is from, and the key lets the
  phone recognise a late one and drop it. What no key opens shows the
  placeholder. An iPhone before iOS 17 cannot open one and gives no key, and its
  notification settings say that it shows only that there is an update.
- **What the phone says.** A computer that sends through a service is shown with
  the service's host, and that it cannot read the text. Until notifications are
  on for that computer, an iPhone says that live status starts only while Octant
  is open. An Android phone, whose live status comes through the service alone,
  shows no switch for it.
- **Android direct FCM receiver.** `OctantMessagingService` validates the
  data-only v2 fields, opened first when they are encrypted, with the same rules (`DirectNotification.kt`), drops
  messages from forgotten hosts silently, and posts the notification under
  `tag = hostId`. The manifest also declares `POST_PROMOTED_NOTIFICATIONS` for
  Android Live Updates.
- **Rotation and forgetting.** The phone records only a SHA-256 digest of the
  platform token and per-computer preference choices (`octant.mobile.push-registrations.v2`)
  in secure storage. When the platform rotates the token, connected computers
  re-register automatically with the same preferences. Removing a computer,
  revoking, signing out, or turning notifications off asks the computer to clear
  its registration (up to 3 seconds), clears delivered notifications for that
  `hostId`, marks the host forgotten locally, and removes the active
  registration. If a paired computer did not confirm removal after opt-out
  or system permission withdrawal, the phone retains a pending removal in
  secure storage. On reconnect, it retries only for the same device on the
  same computer. A new opt-in replaces that pending removal. Restoring system
  permission alone does not opt the phone back in.
- **Maintainer gates.** Physical-device passes on iOS (`OCTANT_MOBILE_PUSH=1`
  with Push + App Group capabilities on the App ID and extension) and Android
  (`GOOGLE_SERVICES_JSON`) with live APNs/FCM delivery remain maintainer gates.

## Phase D: capture and voice as remote input

### Capture

- The phone attaches a camera photo, a photo-library image, or a file from the
  system document picker, through the thread's own attachment route for its
  mode and under that thread's authority. A mode or provider that does not
  accept that media type is not offered it (honest capability). Capture never
  writes into a thread's folder or checkout; the attachment is thread content.
- The camera permission string names both uses (pairing scan and attaching a
  photo). The phone requests no location access.
- The host removes location and other identifying metadata (EXIF, XMP, IPTC)
  from every image a paired device uploads before it is stored or sent to a
  provider, and keeps the existing type sniffing and size bounds. The phone
  removes its temporary copy after upload in an existing thread. For a new
  thread the phone holds the selected files through Send. It uploads only
  after the host confirms the thread and its checkout, using the returned
  thread's attachment route. On retry, reconcile the first operation before
  sending anything again. Reuse accepted file IDs only for the same checkout
  thread on the same connection. A new connection may have lost the
  staged bytes. A failed upload keeps the draft. A successful
  send removes only the files that went with that message.
- A picture sent with a message shows as a picture under that message in
  every thread, a square 112 points across whether or not it has
  arrived, and a tap opens it larger. Before, a row showed a file's name in
  text threads and nothing in folder and checkout threads, and one screenshot could not be told
  from the next (maintainer request, 2026-11-30). A file that is not a
  picture and a picture its computer cannot read show the name. The phone
  holds the pictures it has drawn in memory
  while the app runs, 24 MiB of them at most, and writes none to disk.

#### Capture rules

- The listener admits each binding's attachment upload route for a paired device:
  `POST /api/chat/attachments`, and `PUT /api/work/attachments` and
  `PUT /api/code/attachments`. Since 2026-11-16 every mode takes a file of any
  type from a paired device (`acceptsAnyAttachmentType` in
  `remoteRoutePolicy.ts`), with that binding's identity headers, while any `image/*`
  upload must still be one of the four formats the host cleans (JPEG, PNG,
  WebP, GIF). Staging a folder attachment is the folder turn action and a checkout
  attachment the checkout turn action; the route still checks the thread's own
  authority. No other product route takes an image.
- The phone never fetches an attachment to draw it. Each binding answers a
  smaller picture of one of its image attachments:
  `GET /api/chat/attachments/:id/picture?size=` with the thread in the mode's
  thread header, and `GET /api/work/attachments/picture` and
  `GET /api/code/attachments/picture` with the thread, the attachment, and
  the size, type, and digest the thread recorded. `size` is `small` (384
  pixels on the long edge, for a transcript) or `large` (1,600, for the
  opened view). Each route first makes the read its binding already has for the attachment: a text thread must be one that can be read and own the
  finalized attachment, a folder thread must be one the caller may read, and
  a checkout thread's Project must be one the caller may reach; then the stored bytes must
  match their digest. A paired device reaches the three as it reaches every
  read under its mode's prefix, and they classify as reading the thread.
  Hard line: a route a paired device can call serves only thread content
  that device may already read, at a bounded size.
- A sent folder file's bytes, `GET /api/work/attachments/file` with the thread,
  the attachment, and the size and digest the thread recorded, make the same
  read as a folder thread's picture and classify the same way. The size is bounded by the
  folder attachment limit (`MAX_FOLDER_ATTACHMENT_BYTES`, 10 MiB) and, for a paired
  device, by the listener's default answer limit (32 MiB, `REMOTE_DEFAULT_RESPONSE_MAX_BYTES`; maintainer decision, 2026-12-13), so a paired device reads any sent file the folder attachment limit allows. Unlike the picture, it is the file's original bytes, metadata
  such as a photo's place and time included. The answer is data only
  (`application/octet-stream`, `nosniff`, a `default-src 'none'; sandbox`
  policy, `attachment`, `no-store`), as
  [Thread view](thread-view.md#composer-behavior) describes.
- The picture is made from the attachment's pixels alone
  (`apps/server/src/image/attachmentPicture.ts`): it keeps the picture's
  proportions, is never larger than its source, stands the way a JPEG's
  orientation tag says, and carries none of the source's metadata. One
  without transparency is a JPEG and one with any is a PNG. The host reads
  PNG, JPEG, WebP, and a GIF's first frame; any other type, bytes that are
  not the type named, and a picture past 24 million pixels have no picture
  and answer 404; the size is read from the file's header before any decoder
  is handed it. On a Mac the system's image tool shrinks a large source
  first, in its own process, so a 12-megapixel photo does not hold the host
  for the second its JavaScript decode takes; on Windows and Linux the
  JavaScript decoders read the source, and a large photo holds the host for
  that decode once. Pictures are made one at a time and kept in the host's
  memory by digest and size, 32 MiB of them; nothing is written beside an
  attachment, whose folder stays read-only. A kept picture is answered only
  after the caller's own read of the attachment, never from a digest alone.
- A paired upload is at most 10 MiB in every thread, the folder and checkout bound,
  even though a text thread at the host takes 25 MiB: the listener holds the whole body
  to check the device's proof before forwarding it, so the bound is what a
  phone photo needs. The phone refuses a larger file before sending it.
- Metadata removal runs once, where a paired device's request enters the
  product routes (after its proof and action are checked, before any route
  sees the body), for every request whose media type is an image. Each format
  keeps an allow-list of what draws the picture and its colour: JPEG keeps
  JFIF's density (never its thumbnail, a picture of the original before any
  crop), the ICC profile, Adobe's colour transform, and EXIF's orientation
  alone, rewritten on its own so a photo stored sideways is not shown
  sideways, and drops every other APPn segment and comment; PNG keeps its
  image, colour, scale, and animation chunks and drops text, EXIF, time, and
  every unknown ancillary chunk; WebP
  drops EXIF and XMP and clears the header flags that named them; GIF drops
  comments and every application block but looping. Bytes after the image's
  end are dropped, since some cameras append metadata there. An image whose
  bytes are not the type it names, a type the host cannot clean (HEIC, say),
  or one whose structure cannot be walked to its end is refused with 415,
  never stored partly cleaned. The signed body is what the device sent; what
  the route stores is the cleaned image.
- The phone offers a source only when the thread's mode route and the model
  its next turn runs on both take the media: the provider must report native
  attachments supported and the model must declare the modality (image, or
  document for a text thread's text and PDF). A model the host does not list as ready
  is offered nothing. The camera and the library are offered when an image
  is; the document picker is limited to the accepted types. The library asks
  the system for a compatible JPEG rather than HEIC, and a file whose type
  neither the picker nor its name gives is not guessed into one.
- Picking asks for that source's permission only on the person's tap.
  Attachments upload as soon as they are picked, under the thread's authority,
  and the turn carries only their ids. The copy the camera or picker left in
  the app's cache is deleted when the upload ends, either way.

### Share into Octant from other apps

Approved 2026-11-28: a person can share text, links, images, and files from
other apps on iOS and Android into Octant, then choose a paired computer and a
destination inside the unlocked app. On iOS show a receipt with the total
item count and size only after staging succeeds. Keep names, destinations
and sending inside the app. All processing stays on the host through
its existing routes; no new host route, route class, event, or stored secret is
added.

- **Targets and isolation.** `apps/mobile/plugins/withOctantShare.ts` adds the
  `OctantShare` iOS share extension target and its dedicated App Group
  (`group.app.octant.mobile.share`, separate from any widget group) and
  registers it in EAS `appExtensions`, plus Android's `ShareReceiverActivity`
  with `SEND` and `SEND_MULTIPLE` intent filters and no extra permission. The
  iOS extension carries only the App Group entitlement — never a Keychain
  access group, device key, session, host list, or network code — and saves
  staged files before showing `"Saved. Open Octant to send."` (never walking
  the responder chain to open the app).
- **Staging and bounds.** iOS stages under the App Group's
  `Library/Caches/share/<uuid>/` with `completeUntilFirstUserAuthentication`
  file protection and backup exclusion, writing `manifest.json` last by rename.
  Android copies `content://` streams to `cacheDir/share/<uuid>/` (backup is
  off) and opens bare `octant://share`. Bounds: at most 16 items per share,
  10 MiB per item, 40 MiB total, and 5 queued shares (a sixth is refused).
- **Validation and cleanup.** `parseMobileShareDeepLink` accepts only bare
  `octant://share` with no parameters, path, or fragment. On launch, foreground
  return, and `octant://share`, the app requires a UUID folder, strict
  phone-only `ShareManifestV1` (no unknown fields), regular files (no symlinks),
  matching sizes, and a byte-level MIME recheck; anything structurally invalid
  is deleted and named. Staged items are deleted after sending, on Discard,
  when older than one day (at launch or next share), and when the last paired
  computer is removed.
- **Send to… sheet and mapping.** Opens after `AppVaultGate` over
  `MobileSessionContext`. Lists all paired computers (disabling stale,
  unreachable, and restricted ones with the reason), offers New thread, open
  threads the session may send to, and the `ShareDestination` union
  (`new-thread | thread | bot`, ready for bots to supply rows), and searches
  across loaded titles. Text up to 20,000 characters goes into the composer and
  longer text becomes a `.txt` attachment; http and https links become text and
  are never fetched; JPEG, PNG, WebP, and GIF become image attachments; HEIC is
  converted to JPEG while staging or else refused; other images are refused
  because the host cannot clean their metadata; any other file becomes a file
  attachment. Each turn accepts up to 20 attachments.
- **Explicit send and provenance.** Choosing a destination populates the
  composer; nothing is sent automatically, shared text is never marked typed by
  the person unless edited by them, and shared items never wait in the offline
  outbox on their own. The share sheet’s New thread names the chosen computer
  and starts a thread without a folder only on Send. Keep, Discard and Cancel are
  separate choices. A sealed companion to the staged share can keep eligible
  edited words, the pairing, the original thread, message and attachment IDs
  and whether delivery was attempted. It holds no file bytes or paths. Expire
  with the original one-day share. Validate the prompt before opening a
  thread. Reuse the same delivery identities for creation, upload and queue
  retry. If acceptance was uncertain, check the same message first and do
  not replace its text or destination. Existing threads upload via their composer
  and the attachment route for their resource binding. Older hosts that refuse a file type
  with 403 or 415 keep the items for Retry or Discard.

### Voice

- The phone records only while the microphone control is held or visibly
  recording, at most 60 seconds per clip, and discards the audio after the
  transcript returns or the upload fails. Recording stops when the app leaves
  the foreground.
- Transcription runs on the host's configured Voice endpoint
  ([decision M5](#maintainer-decisions)): the host admits the transcription
  route for a paired device with the same audio sniffing and bounds as the
  desktop, a per-device budget, and the same `ready`/`unconfigured`/`unavailable`
  status; it persists nothing. The phone shows the microphone only while
  transcription is `ready`. While the host owner has chosen Apple Speech on
  the Mac, a paired device is told transcription is `unavailable` and its
  clip is refused: that engine serves only the Mac's own windows.
- The transcript is appended to the draft; the person still sends. A device the
  host's own person paired at Full can have a reply read aloud through the
  host's Voice synthesis endpoint (maintainer decision, 2026-12-13); it was desktop-only before; every
  other device is told read-aloud is unavailable. The system keyboard's own
  dictation is outside Octant's control and unaffected.

#### How the host admits a phone clip

- For dictation the listener forwards `GET /api/speech/status` (classified
  `settings.read-non-secret`) and `POST /api/speech/transcriptions`
  (`speech.transcribe`, remote-approvable), the latter only as
  `multipart/form-data` within the listener's 1 MiB body budget.
  `/api/speech/synthesis` returns audio to the caller, so what the person hears
  plays where they asked for it; read-aloud has its own rules below.
- A phone clip carries at most 1,000,000 bytes of audio (the listener's 1 MiB
  less the multipart framing), sniffed exactly as the desktop's. The phone
  records mono AAC at 64 kbit/s, about 480 kB a minute.
- The per-device budget is thirty clips in any rolling hour, counted when a
  clip is admitted and before the route parses it (the listener has already
  held the bytes in memory to check the device proof), so a malformed upload
  spends budget too; the refusal is `429` `rate-limited` with the time until the
  oldest clip ages out. A device sends one clip at a time; a second while the
  first is transcribing is refused (`503`), so one phone cannot hold both host
  slots. The local window has no such budget. Reason: thirty one-minute clips
  bound a device to half an hour of audio an hour, which is ample for
  dictation and caps what a lost phone can spend before the owner revokes it.
- One of the host's two transcription slots is reserved for the computer's
  own windows: paired devices together hold at most one, and a clip from a
  second device while another device's clip is transcribing is refused `503`
  `unavailable` before admission, so the refusal spends none of its budget. A
  local window may still use both slots when no paired device is sending.
  Reason: without the reservation two phones could fill both slots and the
  person at the computer would be told dictation is busy. Capping paired
  devices together reuses the per-device in-flight count and leaves the host's
  limit of two concurrent calls on the endpoint unchanged; a separate local
  slot on top of the two would raise that limit.
- The budget lives in memory and starts afresh when the host restarts; the
  host stores no clip, transcript, or count, and journals nothing for
  dictation. Reason: a durable counter would be the only thing written for a
  route that persists nothing, and a restart is the owner's own act.
- The transcript answer is `no-store` for every caller.
- A paired browser is a paired device and is held to the same routes, bound,
  and budget; its remote product fetch encodes the composer's form itself so
  the device proof covers the bytes sent. Its recorder keeps the desktop's
  two-minute cap, so a long clip from a paired browser can exceed the phone
  bound and is refused.

#### How the host admits read-aloud

- The listener forwards `POST /api/speech/synthesis` as JSON within 64 KiB with
  an answer of at most 10 MiB of audio. No remote action covers it: product
  dispatch refuses every device session that is not the host's own person, and
  the route refuses it again with `403`. The status read reports the computer's
  own synthesis readiness only to a Full person-paired device, and otherwise
  `unavailable` ("Read-aloud needs a device this computer's person paired at
  Full access.").
- Under [Strict](approvals.md#guardrail-levels-and-strict), each paired device
  may synthesize 120,000 characters in any rolling hour, counted when a valid
  request is admitted (a provider failure still spends); the refusal is `429`
  `rate-limited` with the time until enough room frees. A read-aloud request
  names no thread, so Strict here is the host's: on when it is the default in
  Settings for checkout or folder threads. Outside Strict there is no hourly budget for
  read-aloud, and nothing is counted: only the host's own person's Full device
  may read aloud, and it acts as the person, as the computer's own windows do,
  which have none; a lost phone is revoked.
- A device holds one request at a time (`503` otherwise). Paired devices and
  agent narration together hold at most one of the host's two synthesis slots,
  so the computer's own windows keep one.
- The budget lives in memory, restarts afresh, and nothing is journaled or
  stored. The answer is `no-store`.
- A paired browser at Full is a paired device on the same route, so it now
  reads aloud through the host's endpoint rather than the browser's system
  voice.

#### How the phone reads aloud

- The action shows only while the host reports synthesis `ready`. The phone
  sends the reply's spoken text (markdown marks dropped) in pieces of at most
  4,096 characters cut at paragraph or sentence ends. It asks for the second only
  once the first plays, then one at a time until three are held ahead.
- **Pause and Resume** stand beside Stop under the reply being read, and the
  lock screen, Control Center and a headset do the same (maintainer request,
  2026-12-26). A phone call or another app that takes the sound pauses it.
- **Reading speed** in Settings › Voice plays a reply at 0.75×, Normal, 1.25×,
  1.5× or 2×, at the voice's own pitch. The device keeps it, and a change holds
  from the next piece. The host is asked for the same audio at every speed.
- Audio is kept only as a cache file while it plays, deleted when it ends, is
  stopped or fails, and at launch. The few pieces held ahead are in memory
  only. Playback stops on Stop, on leaving the thread, and when dictation
  starts. A page pushed over the thread (Settings, a pull request) counts as
  leaving it, though the thread stays mounted beneath. While dictation records
  or a page covers the thread, no reply offers Read aloud, and a reply still
  being set up when either begins does not start (`ReadAloud.setHeld`).
- **It reads on in the background and with the phone locked** (maintainer
  request, 2026-12-26). The app's own lock still ends every connection the
  moment the app leaves the front, so the reading goes on from the pieces the
  phone holds, up to about a quarter of an hour at the voice's own pace, and
  asks the computer for nothing until the app is unlocked and its screen takes
  the reading back (`readAloudParking.ts`). If they run out first it stops, and
  the thread says that the rest had not reached the phone. A reading whose
  thread is not on screen within five seconds of unlocking stops too.
  Reason to let the sound outlive the lock: the person started it, hears it and
  can stop it from the phone's own controls, and it opens nothing.
- **The lock screen never shows the reply's words.** It says "Reading a reply",
  or the thread's title where the person turned on Show thread names for that
  computer and the computer says the thread is not Leave no trace. While that
  is unknown it stays generic (`readAloudTitle.ts`).
- iOS carries the audio background mode for this and Android a media playback
  service, which the store answers name. The microphone never uses either: it
  records in the foreground only (P8).

#### Foreground voice calls on paired phones and tablets

- Paired phones and tablets offer bounded turn-by-turn voice calls
  (`apps/mobile/src/voice/mobileVoiceCall.ts`, `useMobileVoiceCall.ts`,
  `MobileVoiceCallBar.tsx`) only on active permitted threads when the device is
  paired by the host's person at Full access and the host reports both paired
  transcription and paired synthesis `ready` (excluding Mac-local STT, limited
  devices, and unverified ElevenLabs paired routes). Ordinary editable dictation
  and independent background read-aloud continue unaffected when calls are
  unavailable.
- Calls reuse the host's existing paired transcription and synthesis routes and
  rolling budgets (at most 30 clips/hour, 60 seconds and 1 MB per clip, one at
  a time; 120,000 characters/hour under Strict in 4,096-character pieces), warn
  before exhaustion, never disguise streaming as many clips, take recorder
  ownership before awaiting start (always discarding late starts on end, mute,
  interruption, pending decisions, or quick hold-to-talk release), defer
  incoming assistant replies while recording so capture is never stranded open,
  generate globally unique utterance IDs, check `queueMobileMessage` outcomes
  before reporting sent (`typedByPerson: false`) without touching the keyboard
  draft, speak newly committed assistant replies, translate call-bar labels
  through the mobile catalogue layer, and pause capture while blocking spoken
  approval phrases whenever decision cards wait on screen.
- Leaving the thread, app backgrounding, locking, host changes, expired proofs,
  or revoked access end the call and capture immediately in the app, and OS
  audio session interruptions stop recording; temporary audio is discarded and
  a fresh explicit user action is required to start again while leaving
  independent read-aloud lock-screen controls undisturbed when no call is
  active.

#### How the phone records

- The microphone is drawn only while the host answers `ready`, the composer
  could send, and the build has a recorder; the readiness is read when the
  host changes and when the app returns to the foreground. Any failure to read
  it hides the microphone.
- Tap starts a clip and the control becomes a red stop control beside a
  "Recording" label; tap again stops it and sends it. A clip stops itself at
  sixty seconds and is sent. Leaving the foreground, leaving the screen, or the
  host ceasing to be `ready` stops the clip and discards it unsent. Reason: the
  person did not finish the act, and a clip sent from the background would be
  a microphone use they did not see end.
- The clip file is written to the app's cache directory and deleted after
  every clip, whether the transcript returned, the host refused it, or the
  upload failed. The microphone permission string names this one use. The app's
  background audio is for playback only: there is no background recording and
  no foreground recording service.

## Phase E: public store distribution

In scope for the first preview (maintainer decision, 2026-11-06). Offline demo
and review-file preparation proceed independently of Phases B to D device
acceptance. Native acceptance, legal assessment, account/signing actions and
submission keep their own gates; submission remains a separate maintainer action.

- The listed app is the same remote client. It requires no Octant account; it
  is useful only with the person's own computer.
- Store review needs a usable app without a reviewer's computer. The app offers
  a clearly labelled offline demo built from the existing mock scenario, with
  no network access and no pairing ([decision M6](#maintainer-decisions)).
  On a phone with no saved computer, the entry choice appears before the vault,
  session, device-key store or deep-link consumer mounts. A read-only startup
  check of the host catalogue preserves the usual vault flow for an already
  paired phone; an unavailable catalogue leaves the entry choice available.
  Entering the demo creates a fresh in-memory scenario and appearance store.
  The sample is placed at the device's time, so its threads and pull requests
  read as recent and a sent message carries the time it was sent. It reads as
  a real, current workspace: a sent message lists after the conversation before
  it, a folder thread waits on the person in Inbox and the thread list, each
  computer reports sample plan usage, each sample checkout thread links the pull
  request the Pull requests list shows with the same number and state, and the
  sample account offers a choice of models. Sample text is product content: it
  names no real third-party product or person and no part of the sample's own
  machinery. Its create/reply interactions use only the mock transport. The shared composer
  keeps its input and Send control above the onscreen keyboard, including with
  larger system text. Its Project/conversation and chosen-host context items
  wrap within the sheet; long labels can ellipsize without losing their full
  accessible names or limiting font scaling. A thread's transcript scrolls
  above its sibling composer, so the beginning and end of a long reply remain
  reachable without shrinking its text. Device recording,
  attachments, pairing, owner recovery and native settings are unavailable. The
  Outbox holds a sample thread and message with their files.
  Appearance and the phone's other local choices work and are forgotten with
  the demo; choosing a photo and following a computer's colours are not offered.
  Leave demo returns to the entry choice and discards the sample workspace;
  the demo's Add computer page offers Leave demo and connect, which does the
  same. The entry choice offers two ways to bring the person's computers, each
  said in a sentence: Sign in to Octant Connect and Pair with a code. Either
  enters the normal vault flow and then opens what was chosen. The demo is a
  quieter button below them. The entry choice names no device, since the same
  app runs on an iPad. It is one column that scrolls whole and stands at the
  foot of a phone, so the choices are in thumb reach and none is cut off at the
  largest text sizes. A Threads page with no computer offers the same two.
  While the phone has no paired computer, the vault's Unlock screen and that
  Threads page offer Back to start, which returns
  to the entry choice; a phone with no passcode otherwise stopped at an Unlock
  that could never succeed. Each reads the saved computers when it appears, so
  neither offers it once a computer is paired.
- Privacy disclosures describe the actual data flows: content goes only to
  computers the person paired, and optional push sends checked status messages
  from the person's computer (or the linked computer it chose as sender) to Apple (APNs)
  or Google (FCM), directly with the person's own credentials or through the
  [phone notification service](octant-connect.md#phone-notifications) that
  computer uses. Store-form classifications
  and retention statements need legal assessment and deployment evidence;
  absence of analytics alone does not settle either store's collection form. Listing copy
  names no third-party product and promises no capability the host may not
  grant.
- The [store review pack](../release/mobile-store-review.md) holds draft listing
  copy, reviewer steps, data-flow questions and the native acceptance matrix.
- Export compliance, publisher identity, and the privacy policy page are
  maintainer and legal sign-offs, recorded in the release change.

## Threat model

Extends [Mobile remote-control threat model](../security/mobile-remote-control-threat-model.md);
its T2, T7, and T9 residuals are closed by Phase C.

| Id | Threat | Mitigation |
|-|
| P1 | Apple, Google, or a linked sender read what a thread is about | By default notifications carry only closed status words, counts, IDs, and computer label (no prompts, transcripts, diffs, paths, tool input, or private addresses); thread/project/automation names are opt-in per phone ("Show thread names", off by default); every free-text field is checked on the host (and re-checked on a linked sender) against secret patterns and exact held host secrets, failing closed to a generic placeholder when the check cannot run |
| P2 | Lock-screen bystander reads thread detail | Default text is closed status word and computer label; thread/project/automation names opt-in per phone; host-side secret check + display text stripping as guards |
| P3 | Revoked or lost phone keeps receiving | Destination deleted with the device on the host (after a best-effort Live Activity `end` push), and the card the host started ended on its broadcast channel, which is then deleted at Apple once that card can be on no phone, both retried until taken; a computer that was out of reach when the phone removed it may still start a card, which the phone ends the moment the app runs because it follows that computer no longer; phone clears delivered notifications, ends Live Activities / ongoing notifications, drops widget rows (the Agent Activity rows and, when the Usage widget is on, that computer's usage rows), and marks the computer forgotten so the iOS extension hides late alerts behind a generic placeholder and Android drops them, an encrypted one too, since the key that tells who it is from is kept for four weeks |
| P4 | Leaked platform token used to spam or phish a phone | APNs and FCM require the app's own Apple `.p8` or Firebase service-account credential to send; a [phone notification service](octant-connect.md#phone-notifications), which sends for whoever has a token, takes no readable alert, limits each phone, and can be made to show the fixed placeholder or a card with short words until the token changes; notifications, Live Activities, widgets, and quick actions carry no mutating actions; per-device alert budgets (6/min for approval-needed and waiting, 6/min for everything else, 12/min together) and per-activity live-status limits (priority 10 max 12/hr, priority 5 max every 30s, a start by push at most once a minute and six an hour) bound bursts; a broadcast channel id sends nothing without the same Apple key |
| P5 | Notification, Live Activity, widget, or quick action used to approve or act without the vault | None of these surfaces carries any approve, deny, send, or mutating action; tapping opens the thread, Snooze picker, Activity dashboard, Inbox, Usage page, or New thread composer behind the ordinary biometric/passcode vault and authenticated session gate |
| P7 | Photo reveals location or device identity to providers | Host strips image metadata for every paired-device upload; phone requests no location |
| P8 | Microphone or camera used without the person knowing | Explicit, visible acts only; the microphone and camera in the foreground only; 60-second clip cap; audio not persisted on phone or host; read-aloud starts only on an explicit tap in the app, and may play on behind the lock without words on the lock screen |
| P9 | Phone spends the host owner's transcription budget | Per-device budget; same `ready` gate; host owner can revoke the device |
| P10 | Android build weaker than iOS (screenshots, key storage) | Parity adapters are acceptance criteria; missing ones named unavailable, never passed |
| P11 | Release credential exposed through CI | Manual dispatch from `main`, protected environment, Expo token only; signing material stays in EAS |
| P12 | Store build or demo exposes host data or bypasses pairing | Demo has no network and no pairing; store build is the same client with the same authority |
| P13 | Widget snapshot copied off the phone in a device backup | The Agent Activity snapshot holds checked labels only (honoring "Show thread names"); the usage snapshot exists only while the person has turned the Usage widget on ([M8](#maintainer-decisions)) and holds computer labels, provider names, and account labels the person typed, never one that looks like an email address (checked when the phone builds it and again when the Swift side decodes it, which drops such a label before it is drawn or written). Android keeps Agent Activity in the private cache only while a widget is installed. Each iOS snapshot is its own file in App Group `Library/Caches/` (never `UserDefaults`) and sets `isExcludedFromBackup = true` on every write; turning the Usage widget off deletes its file. Apple treats exclusion as guidance rather than an absolute guarantee |
| P14 | Unsent drafts or saved thread and pull request pages read from a copy of the phone's files or a backup, or kept after their computer is removed | Each is sealed with AES-GCM under a key in the platform secure store, which no backup carries to another phone. Each saved page has its own key, deleted with the page. Everything is bound to the pairing and dropped with the computer, on re-pairing or rejection, after 7 days (drafts) or beyond the 30 most recent (pages). Leave no trace threads are never kept (a draft of one stays in memory), secret-shaped text is replaced before a page is sealed and keeps a draft out of the file, and a kept draft is never sent or queued without Send (maintainer decision, 2026-12-13) |
| P15 | A lost or misbehaving Full phone runs up the owner's synthesis bill, or a reply's words leave the host as audio | Only a device the host's own person paired at Full (maintainer decision, 2026-12-13); under Strict, 120,000 characters an hour; one request at a time per device; paired devices share one synthesis slot; audio is no-store, played from a cache file deleted after playback and at launch; the owner revokes the device |
| P16 | A lost Full phone steers a running subagent | Only a device the host's own person paired at Full, on a thread whose Project is active on the computer, through the window's routes and their checks (parent thread, run mode, Project and expected version); at most 4,096 characters per note; the person can revoke the device, and Stop is already reachable from the same phone (maintainer decision, 2026-12-13) |
| P17 | Another app on the phone, or the page itself, uses the port the phone opens to show a computer's site | The port is on `127.0.0.1` alone, exists only while one page is shown and Octant is in front, and answers only a request with an `HttpOnly` cookie set from a one-time address given to the web view; connections, bodies and waiting time are bounded; the page has no bridge to the app, no files but one the person picks, no camera, microphone or place, and keeps nothing; the host still judges every signed request against a grant for one server Octant started. Left open: a page that calls another port on the phone's `127.0.0.1` hands that app the cookie while the page is shown (maintainer request, 2026-12-26) |
| P18 | Files of a waiting message read from a copy of the phone, or left behind after the message is gone | Each file is sealed with AES-GCM under its own key, held only in the sealed list, whose key is in the platform secure store. A file goes with its message, its computer or an unreadable list, and one no message names goes at the next read (maintainer request, 2026-12-26) |
| T12 | Another app plants items into share staging | Only a share or this app's dedicated App Group writes there; strict `ShareManifestV1`, symlinks refused, bytes rechecked, bounds enforced, and a person's explicit Send |
| T13 | Staged shared files read later on disk | App sandbox, `completeUntilFirstUserAuthentication` file protection, `Caches` with backup exclusion, and deletion on Send, Discard, after one day, or when the last computer is removed |
| T14 | Share extension reaches a paired computer | No Keychain group, device key, session, host list, or network code in the extension; verified by automated source and entitlement scans |
| T15 | Shared text steers an agent or claims personal typing | Populated as an unsent draft the person reviews before tapping Send; never marked typed by the person unless edited by them, and never auto-outboxed |

Residual: Apple and Google (and a linked sender, where one is chosen) see
readable status labels and, if the phone opted in to Show thread names, checked
thread/project/automation names in transit. Through a phone notification service
that holds for live status alone, which the service sees too; the words of an
alert are encrypted. A compromised host can still send
whatever notifications its policy allows, and an offline-removed computer that
still holds an iOS push token can still cause iOS to wake the extension
(which hides the alert behind the generic placeholder) until the host clears the
registration or the token expires. When sharing from another app, a person can
still pick the wrong paired computer; the Send control names the chosen
computer. The host continues to strip image metadata from every paired upload.
Someone who can open the unlocked app can read saved pages while their
computer is out of reach, as they could while it was connected; the vault lock
still guards the app. iOS may clear the app's cache under storage pressure,
which drops saved pages and never drafts.

## Settled by existing specifications

- The phone is a remote principal with host-owned threads and a revocable
  device key; remote routes are classified fail-closed
  ([architecture](../architecture.md#security-and-authority)).
- Internal iOS TestFlight is authorized and its credential boundary stands
  ([runbook](../mobile-testflight.md)).
- Phone approvals require the biometric or device-credential gate; a phone's
  pull-request merge needs the reviewed-head confirmation and passing required
  checks, and only a phone paired at Full access can merge (2026-12-28).
- Voice uses the host's OpenAI-compatible Voice endpoint and persists no audio
  ([Providers](../architecture.md#providers)).
- A host delivers push through a [phone notification
  service](octant-connect.md#phone-notifications), directly to APNs/FCM with the
  person's own credentials, or through a linked computer that agreed to send
  ([decision M1](#maintainer-decisions)). A host nobody set up otherwise uses Ogard
  Labs' own, at [the address Octant comes
  with](octant-connect.md#the-address-octant-comes-with).
- A maintainer-operated service follows the Canvas public links shape: off by
  default, named in Settings, with a replaceable URL
  ([Canvas public links](canvas-public-links.md)).

## Maintainer decisions

The maintainer accepted these on 2026-10-26. Each rule is decided; the
alternatives considered stay beside it as rationale, and the gates a rule
names are still maintainer actions, not facts.

| Id | Decision | Rule | Alternatives considered, and remaining gates |
|-|
| M1 | Push delivery path | Revised 2026-11-28: direct APNs and FCM delivery from any host using the person's own push credentials in Settings › Notifications; no Octant-hosted push gateway. Revised again 2026-12-27: a host may also send through a [phone notification service](octant-connect.md#phone-notifications), a part of Octant Connect that Ogard Labs runs publicly for the published app and anyone can run for their own | The 2026-12-27 revision: only the published app's owner can hold its push keys, so without a service nobody with the App Store or TestFlight app could have notifications. Alerts are encrypted, cards carry status and counts. The service's address in Octant is `connect.octant.sh`. Gates: its privacy notice. The 2026-11-28 revision replaced the 2026-10-26 sealed-push gateway design because iOS Live Activity updates cannot pass through a Notification Service Extension and maintaining an Octant-run relay/gateway added operational surface without protecting live-status payloads |
| M2 | Lock-screen text | Closed status words and computer label; thread, project, and automation names only when the person opts in to "Show thread names" (off by default), checked on the host against secret patterns and exact held host secrets | Rejected: thread titles always on; placeholder only |
| M3 | Android internal distribution | EAS internal distribution (signed APK by link) now | Play internal testing track only when Phase E opens; it needs a Play Console account and fee |
| M4 | Signing and publisher identity | Organization accounts before Phase E; internal tracks stay on the current accounts | Rejected: personal accounts for the store. Gate: creating the organization accounts (a D-U-N-S number; new personal Google developer accounts must run a closed test before production access) |
| M5 | Where speech is transcribed | The host's Voice endpoint | Rejected: the phone's operating-system recognizer, which may send audio to Apple or Google outside host policy |
| M6 | Store review path | An offline, clearly labelled demo | Rejected: a reviewer-reachable demo host, which would be a hosted, always-on Octant host |
| M7 | Capability issuance | Retired 2026-11-28 with the push gateway | No delivery capability is minted. A phone notification service asks for none either: the phone's token, which only its own computers have, is what lets a host send |
| M8 | Provider usage in a Home Screen widget | Decided 2026-12-14: the phone may show provider usage in a Home Screen widget, opt-in, without emails. The widget is off by default; when the person turns it on, each account shows the provider and the label the person typed; any label that looks like an email address is hidden ([Usage](#exists-today), [P13](#threat-model)) | Before this, P13 kept usage out of widgets because account labels are often email addresses. Rejected: showing every label, and never showing usage outside the app. Gate: the real-device pass of the widget is a maintainer check |

## Delivery plan

Each slice is one reviewable pull request. "Container" means an agent can
implement and verify it in a Linux container without accounts or hardware.

| # | Slice | Acceptance | Verification | Needs |
|-|
| 1 | Host keeps push registrations and drops them with the device | Registration survives restart; revoke, revoke-self, sign-out, and `pairing-abandoned` delete it; journal records add/clear without the token; no token in any response, log, or export | Server tests: restart, each revoke path, route auth negatives, export and log scans | Container |
| 2 | Host builds checked direct thread notifications | Ordinary threads of every kind produce deduplicated, rate-limited v2 deliveries for the four kinds; default payloads carry only closed status words and computer label; opt-in names pass host-side secret checks; receipts journaled | Domain label and secret-check tests; server delivery tests with the recording transport | Container (M2 title rule) |
| 3 | Camera and file capture | Phone attaches camera photo, library image, or file where the thread accepts it; host strips image metadata for paired uploads; permission copy names both camera uses | Host metadata-strip tests; client-runtime tests; rendered phone QA; device pass for camera | Container for code; physical device for acceptance |
| 4 | Voice input through the host | Paired device transcribes within bounds and budget only while `ready`; audio persisted nowhere; draft receives transcript; mic hidden otherwise | Route admission and negatives (window-only paths stay refused), budget tests; device pass | M5; container for host; physical device for acceptance |
| 5 | Android internal builds | Manual workflow builds a signed internal APK from `main`; secure-window, key storage, biometric, and pinned TLS adapters work; device pass recorded | Expo config validation in CI; Android device acceptance pass | M3; maintainer `EXPO_TOKEN` and protected environment; Android device |
| 6 | Phone push adapters | Enable flow registers v2 alert and live-status tokens directly per host, and an iPhone on iOS 18 or later its push-to-start token; iOS extension, Live Activity widget, and Android receiver validate and display direct payloads and open encrypted ones; deep link lands on the thread; revoke clears delivered notifications and live status | Mobile unit tests; device pass on iOS and Android with direct APNs/FCM credentials | M1; Apple push capability, Firebase project; devices |
| 7 | Direct host push sender and linked sender | Any host sends directly to APNs/FCM using credentials in Settings › Notifications › Phone notifications; a linked sender that both computers approved re-checks before send; a host without keys sends through a phone notification service, alerts encrypted | Direct sender and linked sender tests against fake APNs/FCM; live delivery | M1; person's Apple `.p8` / Firebase credentials |
| 8 | Store readiness without submission | Offline demo, privacy disclosures and data-safety answers drafted, listing copy reviewed, screenshot protection on both platforms | Rendered QA of demo; doc review | M6; container for demo; release-boundary change landed |
| 9 | Store submission | Listings live on both stores for the same client | Store review outcome; post-install device pass | M4, M6; maintainer accounts, legal sign-off, submission |

Slices 1 to 4 do not depend on each other, and with M5 decided none waits on a
maintainer decision. Slice 6 depends on 1, 2, and 7; slice 9 on 8.

## Rationale

- **Direct host push with host-side secret checking rather than a sealed gateway.**
  iOS Live Activity pushes go straight to WidgetKit without passing through a
  Notification Service Extension, so HPKE sealing could never cover live status.
  Sending directly from each host
  retires the Octant-hosted gateway completely while keeping a strong privacy
  floor: closed status words by default, opt-in thread names, a nominal branded
  payload builder, and a fail-closed check against both secret patterns and
  exact held host secrets before any free-text field leaves the computer.
- **A service after all, for the published app (2026-12-27).** Sending directly
  needs the app's own push key, which only its publisher has. The person's own
  keys therefore served only those who build the phone app themselves. The
  service is a part of Octant Connect, so what Ogard Labs runs is what anyone can
  run. It is held to less than the retired gateway was: alerts are encrypted, and
  a card, which cannot be, says no more than it must.
- **An extension that opens text and nothing else.** The iOS extension makes no
  network call and holds no account, session or device key. The keys it reads
  open the words of notifications. They share the App Group the build already has,
  so no Keychain entitlement is added.
- **Metadata stripped on the host.** Stripping on the phone depends on each
  picker and platform; one host rule covers phone and paired browser and is
  testable without a device.
- **Internal APK before Play.** It needs no new account or listing and proves
  Android parity, which is the Phase B exit; Play tracks matter only for store
  distribution.

## Verification

Prose alone needs no new test. Each slice carries the verification in its row;
physical-device passes, live delivery, and store outcomes are named maintainer
gates and are never replaced by a green repository suite, a successful EAS
build, or a processed upload.

An open checkout thread that is running an idle turn asks the host for the thread's
record, one window and one stream only: no extra window or record reads and no
bootstrap read. From a host without the stream it is one held read every five
seconds. A host that answers at once with nothing is asked at most nine times in
a minute, since that wait doubles from 750 ms to a 10 s ceiling, and the window
is then read on the same pace. The `useCheckoutThread` test holds this count, and
the host's matching read costs are budgeted in `scripts/scale-budget.json`
(maintainer decision, 2026-12-13).

## Phone app and offline demo

**Mobile (`apps/mobile`).** An Expo iOS/Android remote-control client. Threads
are host-owned; the phone stores device keys, a host registry and session material, plus
the sealed thread list, waiting messages, unsent drafts and recently read pages
that [The phone stays a remote client](#the-phone-stays-a-remote-client)
bounds. It uses the same contracts and client runtime as the browser. The
phone creates text, folder and checkout threads, reads their transcripts, and sends
follow-up turns under each thread's own authority (`start-work-thread-turn`
with the thread's binding; `start-provider-turn` on the thread's checkout).
Local folder binding and host administration remain host-only on desktop and
paired browser; approvals, plans, and everyday thread operations follow the
host's per-device authority and biometric confirmation rules. A person may attach a camera photo, a library image, or a
file from the system document picker to a thread, through that binding's own
attachment route and only for media the thread's model takes; the host removes
image metadata from every paired upload
([Mobile maturity: capture](#capture)). Native startup supplies WebCrypto for the shared pairing and
request-proof clients; keys persist in platform secure storage. Native remote
fetch sends the proof-bound session cookie explicitly and disables the shared
cookie jar to prevent duplicate or stale cookies. Browser cookie ownership is
unchanged, and native remote requests refuse redirects.

The public offline demo is available from the unpaired entry screen before the
normal vault and live-session tree. A startup host-catalogue read preserves the
usual vault route for already paired phones. Demo hosts, keys, preferences and
interactions stay in memory and use only the existing mock transport; recording,
file capture, pairing, owner recovery, photo backgrounds and native settings are
not offered. The other Appearance choices are.
Deep-link capture and live transport ownership do not mount in that branch.
Leaving the demo discards its sample state and returns to the explicit connection
choice. This is review preparation, not evidence of native or store acceptance.

Its background shares the desktop's three Gradient pictures, Signal and its
Pixelate and Dither print effects (Settings › Appearance), and has an ASCII
effect of its own. It is drawn once through a GL shader that uses the same
ordered threshold and, for ASCII, a small glyph table, since a GL shader has
no font. It covers both the sidebar and stage on wide layouts behind a
contrast-safe reading veil and turns off under Increase Contrast. The phone
keeps its own theme preset and effect choice on the device; it never follows
the desktop's effect.

The `ios-acceptance` job in **Mobile CI** builds the offline app in Release
with push off for changes to the app, lockfile or Simulator harness, and to
the shared files its Octant Connect sign-in is made of. It skips
Android-only module sources, Markdown, unit tests and module test fixtures.
It keeps scenario and cleanup results for seven days. Failed runs and manual
dispatches also keep the full diagnostics,
including the available Xcode test bundles. A manual run can include the
built app and runner with `keep_app`.

Internal TestFlight distributes this same client and grants the phone no new
authority. The bundle is `app.octant.mobile` (installed name Octant) at source
version `0.1.0`; EAS Build signs and archives it, with build numbers from EAS
remote version state, and the `production` EAS profile means store
distribution, never a public release or App Review submission. The manually
dispatched `Mobile (TestFlight)` workflow builds only from `main` in the
protected `mobile-testflight` environment and uploads only when its `submit`
input is set. EAS Submit assigns processed iOS builds to the Octant Internal
group. Pull requests get no release credential. GitHub holds only the
revocable Expo token; Apple certificates, profiles, and the App Store Connect
key stay in EAS's credential service. Every build enables one optional Apple
capability, App Groups, for the share extension's own group
`group.app.octant.mobile.share`. The App ID enables no other (push, associated
domains, Sign in with Apple, iCloud) until the
maintainer builds with phone push on (`OCTANT_MOBILE_PUSH=1`, which adds push,
Live Activities, the non-secret status App Group `group.app.octant.mobile.status`,
the notification service extension, and the Agent Activity and Usage
widgets and Live Activity extension, with the App Group as the only Keychain
sharing), testers are
maintainer-controlled App Store Connect users, and external groups, public
links, and store listing stay closed until
[public store distribution](#phase-e-public-store-distribution),
a track in scope for the first preview, opens with a separate maintainer action for
submission. A build counts only after the
device pass in the [TestFlight runbook](../mobile-testflight.md), not when EAS or
Apple finishes processing it. Internal Android builds carry the same client
under the same rules: the manually dispatched `Mobile (Android internal)`
workflow builds a signed APK from `main` in its own protected
`mobile-android-internal` environment, EAS holds the keystore, the public log
names no install link, and testers are maintainer-chosen
([Android runbook](../mobile-android-internal.md)). Push notifications, capture and
voice input, and store distribution extend this client under
[Mobile maturity](#mobile-maturity), which grants the phone no
authority beyond what the host grants.
