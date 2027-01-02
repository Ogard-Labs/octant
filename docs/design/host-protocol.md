# Host protocol

[Architecture](../architecture.md#process-topology) states the system boundary.

## Local-first traffic inventory

- **Local-first.** No Octant account or relay is required, and there is no
  telemetry. The public [Octant Connect](octant-connect.md#the-address-octant-comes-with),
  run by Ogard Labs, is a choice. Nothing contacts it before the person starts a
  sign-in, or a phone they paired asks whether it can be notified. Until they turn
  notifications on, the host asks it only which phones it can send to.
  Artifact sync, when the person turns it on, uses a store that person owns.
  Octant operates none of it; an S3-compatible store is contacted only at the
  endpoint the person configured and only while the Settings › Computers & devices › Sync switch is
  on. Remote access is host-to-device over the user's
  own network; traffic among a person's own linked computers there is not a
  third-party call ([Linked computers](hub-and-spokes.md)). A
  person may also open a computer's narrow
  [public entrance](hub-and-spokes.md#public-entrance) to the internet
  through a front they control (the built-in Tailscale Funnel switch on their
  own tailnet, or their own tunnel or proxy) for visitor links, webhook
  triggers, and their own paired devices; it takes inbound requests only,
  adds no outbound call, and Octant runs no part of it (maintainer decision,
  2026-11-26; partly built and run only on loopback; desktop and phone apps use
  the device relay, with no WebSocket routes inside a relay yet). Host-initiated HTTPS traffic includes desktop update checks
  against a signed feed, managed device-tool checks against npm, provider
  version checks and downloads, pinned connector installs and public Canvas
  links. The feed also serves the headless build for SSH installation when
  the person opens that sheet and the host lacks a suitable build.
  The Computer use driver is checked for an update daily, which Settings ›
  Computer use turns off ([Computer use](computer-use.md#computer-use-plugin)).
  A headless browser run on a host with no usable Chromium downloads one from
  Playwright's servers; `OCTANT_BROWSER_DOWNLOAD=0` or
  `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` on the host turns that off
  ([Headless Chromium setup](browser-agent-tool.md#headless-chromium-setup)).
  The reviewed model manifest is read from GitHub only on a host started with
  `OCTANT_REVIEWED_MODEL_MANIFEST=1`.
  Provider installs can fetch the maker's installer from claude.ai,
  chatgpt.com, antigravity.google, or x.ai, which then downloads the release. The host preference and
  outbound disclosure both say **Package downloads**. The switch controls
  provider version checks, CLI installer and ACP agent downloads, and
  [pinned Connector packages](connectors.md#connectors-and-user-added-mcp-servers).
  Octant never searches a plugin or skill marketplace. Browsing the bundled
  connector list and discovering skills require no network.
  Public links start off and contact the service only to publish, update
  or revoke, including completing an outstanding revoke after switch-off.
  Automatic update checks respect the Updates switch. Automatic device-tool
  updates start off. Manual checks may still contact the feed or registry.
  The changelog uses the update path and bundled notes.
  Opening Updates reads the desktop's current local update state so the installed
  version and saved preferences appear without requesting the signed feed.
  One more call exists on any host that sends [phone
  notifications](mobile-maturity.md#phase-c-host-originated-push) (the switch and
  the way are set in a local desktop window only). Beyond asking what can be sent, it
  is made only for a phone whose own person turned them on. Through a [phone notification
  service](octant-connect.md#phone-notifications) the host calls that address
  alone: the one its person gave, or the one Octant comes with
  (`https://connect.octant.sh`). It is never called at start-up. With the
  person's own keys the host calls Apple's push
  service (`api.push.apple.com`, or `api.sandbox.push.apple.com` when the
  person marked the build as development, and its channel management on
  `api-manage-broadcast.push.apple.com:2196` or
  `api-manage-broadcast.sandbox.push.apple.com:2195` for a Live Activity the
  host starts), `oauth2.googleapis.com`, and
  `fcm.googleapis.com` directly with the person's own Apple and Firebase
  credentials, kept in the credential store, to deliver checked v2 status
  notifications (and those of a linked computer that chose this one as its sender) to paired phones. Neither way contacts another host or
  stands in for the other, no redirect is followed, ten seconds at most, and every
  free-text field passes the host-side secret check before leaving
  ([Phase C: host-originated push](mobile-maturity.md#phase-c-host-originated-push)).
  For sign-in, [Octant Connect](octant-connect.md) is contacted only at the address
  the person chose, Octant Cloud's or one they entered, and only after they continue
  from it. A computer signed in to it
  sends signed requests to read and change its own entry, the list, who is
  accepted and any copies the person chose to sync. It checks the profile every
  ten minutes and [thread settings](octant-connect.md#thread-settings) about once
  a minute while their separate switches are on, and on startup and edits.
  It keeps one outgoing WebSocket open while it is on the list, plus
  one for each connection it carries. Signing out ends all of it. A phone signed
  in to it asks who is accepted and which computers there are while the app is
  open, once a minute, and dials it for a computer once the direct routes failed.
  While a passkey or a provider is open in the browser, the host listens on one
  port of 127.0.0.1 for its answer, and closes it when that came, was cancelled or
  ran out ([Signing in](octant-connect.md#signing-in)).
  Choosing [Until checks finish](pull-requests.md#git-and-pull-requests)
  authorizes a current check read and bounded observations on the linked
  request's existing GitHub or GitLab connection. These share the host's
  minute pass while an authorized window or pairing is present and use
  the same forge adapter and credentials as the person's request view.
  The calls from here to the Git traffic start only from what the person set up or
  asked for. A model,
  picture, video or speech account is called at the address it names or its
  maker's own. An enabled Devin, OpenCode Go, Mistral Vibe, Google Antigravity,
  or Grok Build account is also asked for its plan usage when the host starts
  and every five minutes (or via the CLI's official `usage --json` command);
  turning the account off ends that
  ([Account usage](provider-registry.md#provider-sign-in-and-account-usage)).
  Web search has no service until the person adds one
  ([Web search](web-search-backends.md#web-search)), and an agent's `web-fetch`
  reads public pages only. Connectors, cloud documents, Linear, GitHub and GitLab
  are called with the sign-in the person made; a pull request they watch or queued
  to merge is read about once a minute. Hosted desktops and cloud machines need a
  key the person saved, and creating a machine needs a switch that starts off
  ([Experimental](settings.md#experimental)). Cloud jobs at OpenAI start off for
  each endpoint ([Provider cloud jobs](provider-runtimes.md#provider-cloud-jobs)).
  An artifact reaches Google Fonts when the person downloads a font,
  OpenStreetMap while its **Map tiles** switch is on, other public sites while its
  [**Allow network**](canvas.md#allow-network) switch is on, and sharehtml.org or
  a GitHub gist when the person exports there. Both switches start off. The
  Gravatar button in the profile sends a hash of the email address to gravatar.com
  once. macOS fetches Apple's speech model when the person presses
  **Download model**. Agent
  event webhooks reach only the origins in `OCTANT_AGENT_MCP_WEBHOOK_ORIGINS`,
  empty by default. A headless host checks the feed by itself only when its update
  policy is changed from `manual`, the default
  ([Host updates](host-lifecycle.md#authoritative-host-update-management-and-automatic-policy)).
  A phone asks Apple or Google for its push address only when its person turns
  notifications or Live status on. An iPhone also listens from launch for the
  address a lock screen card is started with, and gives it to no computer before
  that. A provider's own program makes its own calls. Two switches
  that start off keep its telemetry and self-update closed where it has a guard
  Octant can set; some have none, and may send telemetry all the same
  ([Provider channels](provider-runtimes.md#provider-channel-switches)).
  Git traffic is the last kind: the host fetches each active local checkout
  Project's delivery remotes in the background (on by default, every 30
  seconds; Settings › Worktrees › Fetch in the background, 0 for off). It
  reaches only the remotes the repository already names, with the person's
  own Git setup and credentials, or confined Git under Strict, and Octant adds
  no credential of its own
  ([Background fetch and pull](code-worktrees.md#background-fetch-and-pull)).
  A stack rebase the person confirmed also fetches the stack's base and heads
  and pushes the rebased heads, to the Project's remotes or a fork's address
  on the same forge host, the same way
  ([Rebase a stack](pull-requests.md#git-and-pull-requests)).

## Request and response decoding

- **The host reads strictly; a client ignores what it does not know.**
  The host refuses unknown fields in requests and commands from any client,
  the journal, projections it rebuilds, extension payloads, and plugin
  manifests. What a provider runtime sends is read tolerantly (maintainer
  decision, 2026-11-25): an unknown message, subtype, field or value is
  dropped, or read as a neutral value, and the turn continues, because each
  runtime release adds or reorders some. The authority checks on a runtime's
  output stay fatal: a launch that reports another working directory,
  permission mode, tool server or tool than it was given, a call to a tool the
  session was not offered, a write Plan disabled that the runtime reports as
  made, an approval or question that cannot be tied to its call (never
  answered allow), and a corrupt transport (malformed framing, an oversize
  line)
  ([Provider runtimes: Reading what a runtime sends](provider-runtimes.md#reading-what-a-runtime-sends)).
  A client reading a host answer (a response
  body or a stream frame) decodes it with `decodeHostAnswer`, which drops fields
  it does not know, so a newer host can add an optional field without an older
  phone, browser, or CLI losing the thread. A known field with the wrong type
  still fails. Asks a person decides on (approvals, questions, and proposals,
  marked `personDecides` in the contracts) stay strict inside an answer: an
  unknown field there refuses the whole answer, so a person is never shown less
  than the ask authorizes. So an ask gains a field only for a reader that asks
  for it: a reader that sends the query word `reads=approval-answers` on a
  checkout operation stream, conversation or conversation-window read, or on the
  folder request list or command, is sent what an approval can be answered with
  (`answers`), and on the operation stream what a turn's tool call sent to
  other threads (`sentMessages`); an agent's grant never is, and every other
  reader gets both as before. A helper's ask gains no field: which longer answer
  it can take stands beside the asks, as `approvalAnswers` on the native harness
  session view, so an older client drops it. The restricted view of a child's
  requests carries it only for an ask the device can deny but not allow
  (`host-only`). A query word and not a header, because a paired
  device's forwarding refuses a header it does not list. A client that sends
  the word to an older host, which refuses it, reads again without it. The
  pending-request list also takes `reads=workflow-questions`, which lists the
  host's own person the workflow questions waiting on them (rows with a run and
  no thread); it may come with `reads=approval-answers` and `?threadId=`, each
  word once and in any order, and an unknown or repeated word is refused. A
  client that sends it to an older host, which answers 400 (or 404 from its
  remote listener, which allows no query on the path), reads again without it,
  and keeps the paired computer's client so each later poll sends one request. A list read may
  also take a query word: `reads=pages` on text navigation asks for `truncated`
  and a cursor, and a reader that does not ask is sent neither. An older host
  refuses the word, so a client that sends it reads again without it. A thread's service offers are the one list read in
  two steps: the list decodes each offer's envelope only (its id, kind, thread
  and request time), and the kind's card decodes that whole offer with its
  strict schema before it shows or answers anything. An offer that decode
  refuses, or whose kind the client does not know, shows no card and takes no
  answer, and the thread's other offers are still asked. Versions are not
  negotiated per field.
- **A window newer than its host still saves.** Nightly can work on the data of
  an older Octant. When that host refuses the theme or the shell settings as
  invalid, and they carry a field added since (what a background was left with,
  `remembered`; how a hidden thread row fact is drawn, `hiddenDisplays`; how wide
  a section on Home is, `width`), the window sends them again without it, the
  newest field first. Once they are saved it leaves the field out until it is
  loaded again. A theme refused every time goes back to the saved one, and what
  was chosen meanwhile is put on that, so a refused choice never stops the next
  (2026-12-28).
- **It still reads, too.** Such a host refuses the word that says a list of pull
  requests was opened (`occasion`), and the Pull requests page then goes by the
  first visit's rule without saying that anything failed. It refuses the word
  that asks for the agent runs of the whole computer (`scope=host`), and Home
  lists those of the threads the window has open.

## Changing what crosses versions

- **A published route, command or wire name never changes.** New product words are
  translated at the edge. Only a store upgrade renames a stored event.
- **A new field in a host's answer is optional,** and a client drops a field it does
  not know. An ask a person decides on stays strict (above).
- **What an older client would refuse** is sent only to a client that asked for it, with
  a `reads=` word or a media type. A newer client asks again without it when an older
  host refuses.
- **A background that came later** is named in a theme only to a client whose `Accept`
  is `application/vnd.octant.backgrounds-2+json`, which says that it knows them all. Any
  other is given [one it knows](application-ground.md#zen-themes-and-other-computers).
  The next background to come gets a media type of its own.
- **A command an older host refuses** is sent once more without the new field, unless
  leaving the field out changes what is done.
- **A list of reasons or states that may grow** is read with an "other" value and the
  host's own sentence, or the detail stands in a field beside it. A bare new value would
  fail the whole answer in an older client.
- **A call Octant makes off the computer** goes to a fixed address, one the person
  gave, or a public page an agent or an artifact was allowed to read. It checks its
  switch first, where it has one, and has a time and a size limit. A redirect is
  followed only by a download, by a GitHub or GitLab read that stays on the same
  host, and by the signed update feed, such a page and the person's own SearXNG,
  which check every new address.

## Question and questionnaire contracts

- **A provider question has one answer identity.** Each question in a provider
  flat question set reaches text, folder and checkout threads with a distinct request id. The
  adapter collects answers in the provider's original question order, rejects
  duplicate answers, and settles the underlying callback only when complete.
  A native grouped form instead carries the shared bounded questionnaire under
  one request identity, with its entire structural response validated before
  settling the one-use callback. Provider wire shapes stay in the adapter;
  a folder thread keeps its sanitized text and no-path/no-URL response boundary.
- **App-owned questionnaires stay in their thread.** The provider-neutral
  `ask-user` tool can collect a bounded group of single- or multiple-choice
  answers and an optional comment. The host validates the complete response
  against the journaled ask before settling its one-use request. It conveys
  preferences, never permission. [Workspace: inline questionnaires](workspace.md#inline-questionnaires)
  owns presentation and submitted summaries; provider-native question adapters
  retain their existing callback contracts.
- **Files on written answers.** Clients that can display files request
  `application/vnd.octant.question-files+json` on Harness session reads and
  text views, windows, event streams and command responses. A pending
  request reader opts in with `application/vnd.octant.pending-question-files+json`,
  which includes approval subjects. The host omits `attachmentKinds`,
  `imageMediaTypes` and `answerAttachments` for older clients. The session
  question POST and a text thread's `POST /api/chat/question-files` accept up to four
  inline attachments in addition to the existing encoded answer. Each
  names the answering thread, pending request, individual question, file
  name and media type, and carries base64 data. The host validates the
  whole set before settling the live waiter. It rejects a stale or foreign
  request, an answer without custom text for that question, invalid bytes,
  an unsupported format and an image the lead cannot read. A successful
  answer returns host-issued file IDs and receipts grouped by question.
  Replaying a request cannot deliver a second copy. Only those two
  routes take the 8 MiB question envelope. The text route accepts only a
  file-bearing `answer-chat-turn-question` from a local window or Full paired
  device, with the usual thread version, turn, attempt and request checks.
  A text answer still goes to `/api/chat/commands`. A restored text request
  without a live tool can take text only. The attempt records the written
  answer and receipts. The separate file payload never enters replay.

## Operation events

A checkout operation's events are read after a cursor
(`GET /api/code/threads/{threadId}/operations/{operationId}/events?afterCursor=N`).
The host answers at once with the frames that follow the cursor, at most 100.
When none follows it yet and a turn still runs under the operation (it is
starting or running, an open question or approval included, and has not been
journaled as ended), the host checks the reader's authority first, exactly as
for a read that answers at once, and then waits for the operation's next frame,
for the request to end, or for five seconds, whichever comes first. It then
answers with what exists, which may be nothing. Journaling a frame ends every
wait on its operation at once, so a reply's first words reach a window as they
are journaled instead of on the client's next timed read. A read of an operation
whose turn is journaled as ended (completed, failed, interrupted, or waiting for
a reply, which starts a new turn), even while its provider session is still
stopping, or of one that never started, answers at once: no reply would end its
wait early, and a client that follows a thread's newest turn would hear of the
next one five seconds late. The response shape is unchanged (NDJSON stream
frames), and a client that reads again after an empty answer needs no change.
Five seconds stays inside the shortest channel such a read travels: a paired computer's thirty-second request
channel. A waiting read holds one of the window's connections to the host, as a
text thread's event stream does for up to eight seconds when idle; it bypasses
the window's request queue like every other long-lived read.

A client that reads its answer as it arrives, as the phone does, asks for a
[held stream](#held-streams). The host then keeps the answer open and sends each
frame as it is journaled, with the same inline text and the same rule for which
readers see an approval's answer and the messages a tool call sent. Everything
that can refuse the read still answers with its status first, so the held answer
starts only once the first read of the journal has succeeded. It ends when the operation has ended, when a
later read of the journal refuses or the reader loses its access, and after
1,000 frames or 4 MiB. The client then asks again from its last frame's cursor,
and gets the status a refusal carries.

<a id="work-turn-stream"></a>

## Folder turn stream

`GET /api/work/turns/stream/{threadId}?afterSequence=N` sends a folder thread's
live frames (reply text, tool steps, tasks, notices and the settled turn) as
NDJSON for as long as the client listens. The feed lives in the host process
and counts from one each time the host starts; the transcript and its newest
window name the frame they are current to as `liveCursor`, and a client listens
from there. It keeps the last 256 frames of a thread, and as many may wait for
one slow reader, so a phone that asks a round trip after its read is not already
too far behind. A `snapshot-required` frame says the frames no longer follow
what the client holds, and that it reads the transcript again. No frame says
that a turn has started, which subagents a running turn waits on, or what Strict
kept from it: a client reads the newest turns for those. The phone asks for a
[held stream](#held-streams); a client that does not ask hears nothing while
nothing happens. A paired device reads the stream through its remote session
like any other response, each frame as it is sent.

## Held streams

A client that wants to know that a quiet host is still there names
`application/vnd.octant.held-stream+x-ndjson` in `Accept`, beside
`application/x-ndjson`. The operation events and the folder turn stream know the
name. The answer then opens with a blank line, since the headers leave with the
first bytes, and carries another about every five seconds while nothing else is
sent. Readers of NDJSON skip blank lines: they tell a turn that thinks from a
connection that died, and a client gives up one that says nothing for 15 seconds.

The same lines would keep a connection open that the client lost without a word,
so a held stream ends after 60 of them in a row, about five minutes, and a
client that is still there opens it again. A device has at most two open on one
thread or operation; a third ends its oldest, so a phone that keeps changing
network cannot fill the places a thread has for readers. A host that predates
the name ignores it and answers as it always did. A client that does not send it
gets that answer from every host, and never a blank line: a desktop app that
reads another computer's stream in batches would take one for the end of a batch.
