# Routines and scheduled starts

[Architecture](../architecture.md#one-thread-and-its-bindings) states the system boundary.

The editor derives the destination summary from the selected Project or
thread. A routine keeps its explicit approval and saved authority. A wait for a
settled thread reads settlement or a legacy manual mark. A wait for a turn
to finish reads the turn result independently.

## Decided

- On the phone, Automations is a place of its own, beside To-dos and Usage. It lists every connected computer's automations together (2026-12-26).
- A stopped automation is "turned on again", on the computer, the phone and in the host's own answers. Re-arm is a word of this document (2026-12-28).

## Routines and the Automation Center

The Automation Center opens on Automations. Its header offers a switch between
Automations and [Workflows](workflows.md#the-workflows-page) when the shell
supplies that page and Workflows is enabled. While off, Workflows stays hidden
unless the person explicitly opens a run or workflow history. Routines and
their schedules keep working either way. The "New automation" control belongs
to Automations alone. The page title names the page that is open.

**Routines (Automation Center).** A routine is a host-owned, Project-bound
definition that starts an ordinary folder or checkout thread with a fixed task prompt
on a trigger: once, every N minutes (1 minute to 30 days; the scheduler
polls every 60 seconds, so a shorter interval could not be kept), weekly at a
local time in an IANA time zone, or matching file arrivals in a local folder or checkout
Project. A routine targets a Project; a folder or checkout routine may target a Project on a registered server,
whose turn runs there as a person-started turn would
([Server Projects: Routines](server-projects.md#routines)). A **Text routine** keeps a text thread's authority, since a text thread has no
file, shell, or Git authority for a routine to widen: its definition binds an
active memory Project (the receipt names the Project and its version, with no
folder or binding revision), its authority snapshot grants no filesystem,
shell, Git, or subagents, and the contract refuses a text definition that
does. It has no level to pick, and no thread's agent proposes one that starts
new threads. A follow-up or a scheduled routine in a thread (`same-thread`,
below) may target a text thread (maintainer decisions, 2026-11-21 and
2026-12-07): the person sets it up from the text thread's
Environment, or the thread's agent sets it up (a follow-up waits on the
person's chip), and each run's turn goes into that thread on the thread's own
model, as below. Every other run creates a text thread in the Project through
`create-chat-thread`, puts it on the routine's provider and model, and sends
the task as one `send-chat-turn` under a submission identity derived from the
occurrence, so a retry after a crash finds the turn it already sent. The
scheduler finds that same turn by that identity and finishes the run when the
turn's newest attempt settles: completed, failed, or interrupted when it was
stopped or interrupted, as a folder run does; a turn the person sends into the
thread afterwards never finishes it. Each occurrence creates
at most one new thread (target policy `new-thread`) and runs its first turn
through the ordinary thread and turn services; a routine cannot do anything the
thread it creates could not do. The exceptions are a follow-up and a routine
in a thread (target policy `same-thread`, below), which create no thread and
send each run as a turn into one existing thread. A text run's turn, a follow-up's included, is sent as
the host with no window and takes a text thread's host-run tool set: the Canvas
(maintainer decision, 2026-11-21), bound to the thread's own memory Project
as the host records it (an active memory Project, else refused) or to the thread
alone when it is in none, and the video tool where that Project keeps a choice
([Video generation](video-generation.md)). That is the scope a window showing
that Project gives, never wider, and neither asks the person anything there,
so no answer is borrowed from a window. Where the thread's saved session has a
fixed tool
catalog without the Canvas (a Codex session begun before it), the turn goes
without the Canvas and resumes that session, since no person is there to
choose Continue with updated tools; a person's own send still asks. The Browser and the
other window tools (Computer, the window's harness, thread dialogue, image
generation) are keyed on the window that sends a turn, so a host-run turn
takes none of them. A child's result delivery and a usage-limit retry into
text threads still take no app-managed tools.

**Workflow triggers.** The Workflows service binds a routine trigger to a
reviewed folder or checkout workflow revision and its trigger generation. The
binding keeps the exact host and Project receipt. Prompts, provider profiles,
turn authority, Git bindings and thread controls belong to ordinary routine
turns. A workflow binding carries none of them. A thread-finished trigger can
identify the thread it observes and never confers authority over that thread.

The server refuses ordinary routine commands that create, edit, convert or
otherwise change a workflow binding and directs the person to its workflow.
That check protects the [host authority hard line](../architecture.md#hard-lines):
only the Workflows service can apply the person's reviewed decision. Routine
reads omit bindings before counting and pagination. A proposal cannot offer
a hidden binding as a routine to pause, archive or run when a thread finishes.
The host checks the target routine before inspecting a local or remote thread
and checks authority again before committing. A proposed ID that collides with
a binding in an inaccessible Project reveals no workflow name. Internal source
and occurrence records remain available to the host.

See [routine triggers on Workflows](workflows.md#routine-triggers) for the
person's trigger controls, generation repair and the run's observed origin.
Equivalent trigger changes retain the routine's source and occurrence history.
File re-arm and activity clearing, and event feedback checks, follow a handed-off
workflow's run tree through its launches and cleanup. A missing root or
descendant is uncertain activity.

A person can repair a replaced folder or changed folder access on Workflows.
The host verifies the folder again and retains its baseline, start allowance
and activity history. The next settled batch still needs review. The preview
shows up to 32 paths and the number left out. Both actions cover the entire
batch. A held event source needs separate confirmation while activity is quiet.
Re-arming skips pending and existing events and resets the allowance. Saving
the workflow or repairing missing bindings never makes that choice. Each
source action names the binding version, source identity and observation
revision the person reviewed.

An occurrence hands off from the pre-thread dispatch lease. The workflow start
and the routine's completion commit together. An occurrence from a superseded
trigger generation fails as `stale-generation`, so a revision the person no
longer allows cannot start under the host's authority. The completed routine records
the workflow run ID and start time, without a routine thread, dispatch intent
or first-turn receipt. The receipt is replayed with the occurrence. A cancellation
that commits first prevents the workflow start. After handoff the workflow owns
the run and its cancellation. The journal migration refuses downgrade to a
host that could miss the handoff evidence.

- **File arrivals.** A person configures the existing main folder or checkout Project root,
  a relative existing input directory, included suffixes, excluded directories,
  a settling interval of 2–60 seconds and at most 1–32 automatic starts per
  explicit arm (default 8). Configuration and reviewed re-arm are the person's
  actions, at a local window or a device the host's own person paired
  (maintainer decision, 2026-11-12). Built: configuration and reviewed re-arm,
  from such a device (maintainer decision, 2026-11-13); where a window's
  capability is read again while the folder is prepared or the held input is
  reviewed, the device's pairing is read again on the host. The journaled
  review record names the reviewing window or device, and recovery rebuilds the
  routine's author from it; an unproved or restricted device cannot
  re-arm. Ordinary pause, archive
  and thread cancellation keep their existing
  authority. No thread agent proposes a file routine. The existing host scheduler
  owns observation and dispatch; there is no second runner or hosted watcher.
  Watch events are hints, never path authority or writer identity. Complete
  confined content scans cover only permitted regular files: hidden entries,
  symbolic links, excluded directories and the current Secret guard's protected
  entries are excluded without reading or reporting them. Unsupported nonhidden
  paths, replaced roots, unreadable input and scan limits block the observation;
  a truncated scan never advances the baseline. One scan has at most 4,096
  directory entries, 256 matching files, 16 MiB per file and 64 MiB of content.
  Current host/Project/binding/profile/provider authority and cursor ownership
  are rechecked after asynchronous work, before journal or dispatch admission.
  The native resolver retains the exact canonical root and input-directory
  device/inode identities. Its synchronous current proof is checked after all
  awaited preparation at source/review commit and ordinary folder turn acceptance,
  then again after provider session startup immediately before prompt send;
  replacement paths are never silently adopted. A filesystem without that
  native capability cannot authorize a new file admission. Run-input proof
  acquisition has a 10-second stage bound and invalidates late results rather
  than resubmitting a task; this is not an end-to-end task deadline.
- **File baseline, recovery and feedback.** The first complete settled scan is
  baseline only. A bounded source cursor lives in the routine's existing journal
  and projection. A deterministic occurrence creates its run first, then commits
  the source checkpoint and occurrence claim in one definition batch before
  dispatch; crash repair keeps the same run and budget debit. Restart or watcher
  loss records a coverage gap. Offline skip/run-once sees only net changed
  surviving final-state files, at most one batch; files created and deleted while
  unobserved cannot be reconstructed. Neither quiet time nor restart resets the
  arm budget. Temporary source unavailability or a scan limit never waives a
  required review after an edit, root/authority change or retained-activity
  overflow. The same durable cursor keeps that review reason across failure and
  restart; recovering availability cannot silently re-arm or dispatch a batch.
  Any matching change observed while the routine, known managed
  descendants or existing Project-root harness process receipts remain active,
  through the first settled quiescent scan, is held for explicit Review/Re-arm.
  Missing or uncertain ownership does not prove quiescence. It may be outside
  input or routine output; filenames do not identify the writer. The finite
  per-arm limit bounds automatic feedback even from writers not attributable
  through those receipts. Preview discloses the limit and busy-input hold before
  enable; status shows remaining starts and retained input. Re-arm binds the
  exact current definition/source/observation/batch and current authority,
  explicitly either runs the held surviving batch once or skips it. A blind
  Resume never drops held input or resets the budget. An intentional pause of
  a watching source requires a new settled baseline on ordinary Resume rather
  than applying offline catch-up to paused-period changes; existing held or
  unknown activity remains held. The same goes for a pause Octant makes itself,
  and for a folder that could not be read, or held too much, at the pause or at
  the first look after Resume (2026-12-28).
  A paused routine says that it is paused and
  offers Resume, whatever waits. Resume turns it on and keeps all of it: the
  folder is looked at again, a change made in the pause joins the held batch,
  and the page offers the review as for a routine that was never paused. Only
  one whose journal records no input folder is refused, and it is sent to an
  edit, which records the folder. The first look after a review goes on from
  what the review read, so a file that arrives right after it still counts
  (2026-12-28). A review that loses its
  response remains unconfirmed: refresh details and run history before another
  explicit decision; the client never resends it automatically. Input paths are
  delivered as bounded framed external data through the ordinary folder thread
  context plan, separately from the person's fixed task, without copying file contents
  into the routine journal or prompt. Current protected-read and authority rules
  still govern the task's actual reads. Ordinary folder turn acceptance journals a
  host-computed reference and digest of the exact framed input. Recovery requires
  the original request, turn, thread, Project, binding, provider, model, fixed
  task and input receipt; matching acceptance is recovered before reading or
  marking the live source again. Missing legacy evidence or a mismatch remains
  unconfirmed and never causes automatic resend or retroactive input adoption.
  The receipt proves accepted input, not provider delivery or completion.
  More than 64 retained unsettled owned
  runs makes quiescence unknown rather than dropping older ownership: finish and
  review the Project's tasks and cleanup, then archive that routine and explicitly
  configure a new one; neither Resume nor Save clears this hold. Existing timed/manual
  routines retain their behavior. A checkout run copies only its selected batch
  into `octant-routine-inputs/<run-id>` in its new managed checkout before its
  first turn. Confined reads must match every observed digest and size; a
  changed or unavailable source refuses admission. Confined exclusive writes
  never overwrite a different existing file or follow a linked destination.
  An identical partial copy may be reused after a crash. The framed input names
  these copied paths, and the ordinary checkout evidence store retains the exact
  task and framed metadata. A recorded start recovers that input before any
  fresh source read or copy. These are ordinary checkout files: review them
  before committing or pushing. The copy changes neither the main checkout nor
  ignore rules and grants no authority beyond the selected batch and child checkout.
- **Integration events.** A person at a local window or a paired device selects a connected source
  (an agent sets only a source its provider marks agent-settable, today the
  GitHub opened-item and GitLab merge request sources, under **Proposed from a thread**),
  its filters, fixed task, profile, effective authority and new-thread delivery
  before enabling a folder or checkout routine. The host binds an immutable account
  and repository/workspace identity through a read-only contribution in
  `@octant/plugin-api/integration`; discovery grants no authority. The scheduler
  consumes the normalized source port, never credentials or vendor clients.
  GitHub contributes recent completed workflow runs for a selected repository,
  with optional workflow number, branch and conclusions. Its selected OAuth
  repository reader observes the latest 100 completed runs and their latest
  known attempts; the identity is repository/run/attempt. Unseen attempts and
  older runs outside that window are not history the host can reconstruct.
  That host-private reader binds the registered repository OAuth component,
  grant, app, numeric account and repository IDs, and each read also needs a
  host-supplied witness of the current effective component; missing, disabled
  or untrusted authority refuses before any API read, and work retired by
  activation cannot publish. Only the broker builds its fixed read-only
  requests, bounded and owner- and generation-checked, with no arbitrary URL,
  token output, or `gh` or personal-token fallback. A 403 or 429 rate limit
  stays retryable; a known permission, account or repository change refuses.
  Observed completed attempts are metadata, not proof of rerun history, and
  the manual CI follow-up starts no work.
  GitHub also contributes newly opened issues, or newly opened pull requests,
  in a repository the person names by owner and name: any repository the
  connected account can read. Its fields are the kind (`issues` or
  `pull-requests`), labels the item must all carry (comma separated, no count
  limit), text the title contains, the GitHub logins it must be opened by (an
  empty list matches anyone), and a switch that holds the routine's own pull
  requests. Labels, title text and logins compare without regard to case and
  are matched on the host. After its account and repository checks the broker
  lists a page of 100 issues or 50 pull requests, newest first by creation
  time, open and closed alike, the page named by the caller (1 to 5); a page
  of 100 pull requests from a large repository measured near the 2 MiB read
  bound. It fails the whole read closed on a row
  from another repository or a malformed number, address or time, and cleans
  and cuts the title, login, labels and body (at most 65,536 characters,
  GitHub's own maximum) a stranger wrote instead of failing. The identity is
  repository and item number, and the window is every listed row, so an item
  that fails a filter still proves overlap. An item starts one run the first
  time it is seen matching inside the window, open or closed: one opened and
  closed between two looks starts a run, and so does one that gains a listed
  label while it is still in the window. The source reads back: page by page
  until a page holds an item of the previous look's window, so every item
  opened between two looks is seen. The window holds at most 256 ids (two
  pages of issues, five of pull requests); only a burst larger than that
  between two looks needs review. Rationale: every look journals its
  checkpoint whole, window and seen ids included, and the contract bounds
  each at 256 ids so one look's journal event stays bounded; a larger burst
  stops for review rather than dropping items unseen (the journaled-checkpoint
  bound, not a hard line; raising it means raising that contract bound). A look
  claims at most one event, so a routine starts at most one run per check and a
  burst drains one item per look. An issue transferred in from another
  repository keeps the creation time GitHub reports, so it starts a run only if
  that time still falls inside the window; an older one is never seen. The
  adapter offers at most 32 connected accounts, two choices each, to fit the
  choice list's contract bound of 64 entries that every client decodes whole; a
  33rd account is not offered. That bound protects no hard line and rises with
  the contract. A failed or rate-limited page fails the
  look, which keeps the previous window, and the next look starts over. The
  first look reads one page. The event carries the item's repository, kind,
  number, title, author, labels and body as framed untrusted data, fitted to
  the event data bound by cutting the body first and then dropping labels from
  the end. With the hold switch on (off by default) a pull request from a
  reserved `automation/` branch in the same repository is held for review;
  with it off, a checkout routine that opens pull requests in the repository it
  watches can start itself again. No level cap applies: a run starts at the
  routine's stored level with nothing asked first. The source reads
  github.com only.
  GitLab contributes **GitLab newly opened merge requests**. Choose an
  active checkout Project that resolves to one GitLab repository. Discovery
  offers up to 100 by name, the choice contract's limit. A path supplied
  as text grants no access. Binding uses the Project id, canonical host, instance
  prefix and repository path, numeric GitLab account and project ids, and normalized
  filters. A changed binding stops the routine for Review and re-arm.
  Re-arming checks the current Project and connection, then starts from a
  quiet baseline. The host rechecks the remote and activation around each
  read, including admission without a window.
  Labels (all), title substring and opening usernames (any) match without
  regard to case. The optional hold covers same-repository `automation/`
  branches. The source reads every state, newest by creation, including
  closed and merged requests. It starts with 20 rows and doubles the limit
  until it reaches the previous window or exhausts the list, up to the
  same 256-id bound. Unmatched rows count toward overlap. Creation time
  and stable merge request id identify a row. Keeping missing ids inside
  the window prevents a temporarily hidden row from starting another run.
  A full window without overlap needs review. A partial or rate-limited
  read keeps the previous checkpoint. As on GitHub, the first look is
  quiet, the host claims one event per look, and the run gets bounded
  outside content with the full host and path and project-local number.
  GitLab 19.1 and later can also send signed events through the existing
  Standard Webhooks endpoint. The plain `X-Gitlab-Token` header is not
  signature evidence.
  Linear contributes the complete current set assigned to the connected person,
  optionally filtered by team key and project identifier, bounded at 256 issues
  and three pages. Its identity binds the viewer and workspace, and ordinary
  issue updates do not repeat an assignment: an issue must be observed absent
  and then present to produce another assignment occurrence.
  The Webhook source this computer contributes for its own endpoints
  ([Webhook triggers](hub-and-spokes.md#webhook-triggers)) reads an
  endpoint's unread deliveries. Its optional keys `when-1` to `when-32` are
  conditions, each `<expression> <test>`. An expression is `body.<path>`,
  `headers.<name>` (lower case) or `query.<name>`. It keeps none of
  the headers that only prove a delivery, so Save refuses a condition, fold
  key or replay key on one of them, and names it; a path segment ending in
  `[]` applies the rest of the path to each element of an array. A test is
  `is a, b`, `is-not a, b` (for a `[]` path, no element equals one),
  `starts-with text` or `exists`, exact and case-sensitive. A JSON body is
  read as JSON whatever its content type, and a form body as fields, the
  first value of a repeated name winning. Every condition must hold; a
  scalar is compared as text, and an object or array passes only `exists`.
  A missing path, or a body that is neither, fails every test but `is-not`.
  A person fills a condition in as a row: a field, **is**, **is not**,
  **starts with** or **is present** for the four tests, and a value
  (2026-12-29). The row is another way to write the same text. Opening the
  form rewrites nothing, only a row the person changed is written again, and
  removing one renumbers none of the others. The card that asks about an
  agent's webhook routine uses the form's words, with each value in quotes. For
  an agent's change of a routine it names each rule the change adds, then each
  one it takes away, counts those that stay, and says so when no condition is
  left. Rules the routine already has ask nothing. An interval takes the
  trigger's place, so its card names what it replaces, and one edit never holds
  both an interval and a rule. The answer to any of these cards is to the
  routine it was about: one that somebody edited, paused or resumed while the
  card waited is not changed, resumed, run or archived by it. A
  stored condition this version cannot show in parts stands whole, as it was
  written. The field suggests common names and those the automation's last
  three deliveries held. Save stops at an unfinished row, which says what it
  lacks; a row with nothing in it is left out.
  A delivery that does not match is covered by the read and left out of its
  events. `fold-seconds` (1 to 604,800, seven days) and an optional `fold-by` expression
  make a burst one run (`fold-by` alone folds over 120 seconds): a group is
  the matching deliveries the entrance received within the window of the group's
  first, with the same `fold-by` text when it is set (a delivery with no
  value there is a group of its own). While a group's window is open its
  latest delivery waits and every earlier one is let go at once, so a group
  holds one unread place however long the burst; once the window has passed,
  the group's latest delivery is the event, labelled "latest of N". Each group's members are recorded among the seven-day claims, so the
  count survives the earlier ones being read. Those records belong to the
  routine's conditions, folding, maximum age and replay key together, so an
  edit of the replay key or maximum age, like one of the conditions or
  folding, starts new groups. A group still open at a
  routine's first look was already there, so it never starts that routine's
  run; the source names such held-back deliveries apart from its events and
  window. Runs are fewer and later by up
  to the window plus one look. `max-age-minutes` (1 to 10,080, seven days) leaves out a
  delivery the entrance received longer ago. Neither has a product ceiling: a delivery, and the records folding and replay keys read, are kept for
  seven days, so no delivery a routine reads is older and a longer window or
  age would never act. Each floor is the smallest whole unit; zero would
  fold nothing, which an empty key already says, or skip every delivery. `replay-key` is a template with at
  least one placeholder in the same grammar, other text allowed
  (`pr-{{body.number}}`); a delivery whose filled key the endpoint saw in the
  last seven days starts nothing. The first delivery, in the order received,
  to fill a key records its digest among the seven-day claims, and
  routines with the same template share the record; a different template
  that fills to the same text keeps its own. A delivery with no value
  for a placeholder is never a replay. Records made before a rotate still
  count at the new address. A changed template starts a record of its own,
  so a delivery from the last seven days can start a run again under it.
  When the 50,000 claims are full, the oldest replay records make
  room (a busy computer can reach the bound at about five deliveries a minute);
  dedupe keys and fold records are never dropped. The order is age, then replay key,
  then conditions, then folding. The routine's detail lists the endpoint's
  recent deliveries with timestamps and outcomes, newest first, a few at a time with a way to the rest. Each row says what came of its delivery for this
  routine (2026-12-29): it started a run, waits to run, is held for review, was
  left out by a condition, the maximum age, the replay key or the folding,
  came before the first check, or was refused, with the reason. The host works
  this out when the list is read, from the runs, the journaled checkpoints,
  the kept copy and the routine's rules, and stores nothing for it. It gives a
  reason only when it is certain. Where the copy is gone or cut before what a
  rule reads, the record of the replay key is gone, the rules were edited
  since, or a re-arm skipped the delivery, the row says only that it started
  no run, and so does one that still waited when the routine was archived. A
  run that is queued or asks for the person's confirmation has not started, so
  its delivery waits, and one cancelled before it was sent off started none. A
  delivery the routine has not judged yet says **Accepted**: it came since the
  last look, is held back while its folding is open, or was among more than the
  routine lets wait, which stopped it. So does every accepted one from an older
  host, and opening one says it has started no run so far. Where the list
  cannot be read, or names no result, the page says what leaves deliveries out
  once it counts any. Opening one shows its method,
  content type, kept headers, kept query and body (cut at 64 KiB) as plain
  text and, when it started a run of this routine, the prompt that run
  received, for the host's own person only. Without a started run it says
  why there is none. The request body and the run prompt are told apart, and
  the text keeps its lines
  ([Webhook triggers](hub-and-spokes.md#webhook-triggers)). The routine's detail counts the deliveries
  its source left out while it watched since it was last armed (a creation
  or a re-arm starts the count again); the count is rebuilt from the
  journaled checkpoints, so it adds nothing to the journal. An unknown key or an unreadable value binds no source, so Save
  refuses it and a stored routine with one stops as `source-unavailable`.
  So does a condition, `fold-by` or replay-key placeholder that names a value
  no delivery the routine reads carries, and Save says why: a header the
  public entrance drops (`authorization`, `proxy-authorization`, `cookie`,
  `forwarded`, `x-real-ip`, `host`, every `x-forwarded-*` and the hop-by-hop
  ones, one list the entrance itself reads), a header that only proves a
  delivery (`webhook-id`, `webhook-timestamp`, `webhook-signature`,
  `x-hub-signature-256`, `x-github-delivery`, `stripe-signature`), or a
  header or query name that marks a credential. That refusal keeps two hard
  lines ([Hard lines](../architecture.md#hard-lines)): providers report
  capabilities honestly and fail closed, since such a condition could never
  match, and Octant never journals a secret value, so a credential never
  reaches a run. Every other header the
  sender sent (up to 64, each value up to 4,096 characters) and the query
  (up to 4,096 characters, the first value of a repeated name) reach the
  routine. A longer query, a longer header value, a header past the 64th
  or one with a malformed name is left out whole, and the run's data names
  `query` or `headers` in its `cut` list, so nothing goes silently. These
  three bounds limit what a stranger's request carries into the state file and the run; they are bounds on outside input and
  limit no action of the person or an agent. An `hmac-sha256` endpoint signs only the body: its query and
  headers are not signed, so a captured delivery can be sent again with any
  of them, and the editor says so under the endpoint until the routine has a
  replay key.
  A source's identity covers what it reads, and an edit that keeps the
  identity keeps the checkpoint with no Review and re-arm (maintainer
  decision, 2026-12-07). The GitHub, GitLab and Linear identities cover every
  filter, so a changed filter there still needs re-arm. The Webhook source's
  identity is its endpoint alone: a person's or agent's edit of the
  conditions, folding, maximum age or replay key is saved as it is and
  changes only which of the same deliveries start a run: a delivery already
  waiting to run is judged again under the edited rules when it is claimed,
  and one they no longer take starts nothing and is counted with those that
  did not start a run. A changed endpoint needs Review and re-arm.
  A trigger holds at most 37 filter keys and a source offers at most 37
  fields, for every source: that fits a webhook routine's 32 conditions
  beside its endpoint, folding, maximum age and replay keys, and it bounds
  the size of every trigger the journal keeps. The 32 is no product ceiling
  but the bound on one routine definition, which is journaled on every edit
  and sent whole to every client: 32 conditions of at most 256 characters
  hold 8,192 characters, the bound on a routine's task, and 32 is the count
  the contract's other lists on one routine keep. An older build or paired
  client refuses a trigger with more than 16 keys, and with it the whole
  routine list or detail that holds one: the phone app's routines panel
  keeps its last answer, or shows none, until the app is updated.
  The existing host scheduler polls at the person's 1–60 minute interval,
  with at most two source observations in flight and a 20-second observation
  stage bound. Rate-limited sources preserve their cursor and honor a bounded
  retry delay. Incomplete, malformed, over-limit or revoked observations never
  replace the baseline. The first complete observation is a quiet baseline.
  The journal retains at most 256 seen identities. A source that reads back
  keeps only the ids still in its window, holds a waiting event in the waiting
  list alone (never as new while it waits), and leaves out a row older than
  its previous window that a deleted newer item pulled back into view, so
  seen stays within the window however many events wait and a long-lived
  routine never fills it; any other source keeps every id until re-arm. At most 32 events
  wait to be claimed unless the routine sets `pendingLimit`; a source that
  reads back has no such limit unless the person sets one. A waiting event's
  data is journaled once. Loss
  of the entire full CI window requires explicit review, rather than assuming
  every visible old run is new. The source supplies bounded window identities
  before conclusion filtering, so an unmatched run can prove overlap and a
  filtered subset cannot hide a lost full window. The journal retains that
  coverage receipt independently from matching-event deduplication. A source
  that holds its events until the host acknowledges them (the Webhook source)
  frees an event once every enabled routine on it has finished with it: the
  routine saw the event and no longer waits to run it, or, while watching, the
  source covered the event in its window and left it out of the events. Failed
  observations preserve the last complete observation time, so recovery still
  applies the selected offline policy to the whole gap. The Webhook source reports
  no gap: it reads the deliveries this host took in, or that its entrance still holds, 24 hours at most, and cannot tell which were never taken. So
  the missed-run choice decides nothing there, and no form or detail shows it
  (2026-12-29). The form says instead that Octant has to be running to take
  deliveries and that one sent while it is closed may be lost. The stored choice
  stays as it is. Exhausted cursor bounds also require review.
  Each automatic claim first commits its deterministic ordinary run, then its
  source/occurrence ledger; recovery completes the same claim and allowance
  debit. The allowance of automatic starts per explicit arm is optional, at
  least 1 with no maximum; without one every matching event starts a run. The
  editor sets 8 for a source and leaves it empty for one that reads back (the
  GitHub and GitLab opened-item sources), and an agent’s routine on either has none
  unless the agent names one (maintainer decision, 2026-12-07: every new item
  starts a run). Events that a look finds together wait and start one at a
  time. New events arriving while a run is active, CI from the routine's
  reserved `automation/` branches, and, with its switch on, an opened-item
  routine's own pull or merge requests are held for review. This conservative
  attribution, which on a reads-back source is the only default bound on a
  routine whose runs open the items it watches, and an allowance when set,
  bound feedback without claiming to identify every outside writer. The activity check retains 64 owned runs by default,
  including cancelled runs whose ordinary turn or children remain active; the
  person may raise the window up to 1,024 runs or clear it on the routine's
  detail ([Octant's own limits become settings](approvals.md#approval-policies);
  built). Each change is journaled on the routine
  (`automation-file-source-window-changed@1`) with the whole resulting
  checkpoint, so replay rebuilds the same window and the same overflow, and
  is made from a window on this host or a device its person paired. Missing
  or overflowing evidence is unknown and blocks automatic admission and
  re-arm; when the history is full, finish and review tasks and children,
  then clear it. A clear is refused while any run it holds, or the routine's
  current run, is active, and returns the input to arming, so it needs one
  quiet check before an arrival counts again; a held batch stays held, a
  routine out of automatic starts stops for its review at that check, and the
  review that an edit, another folder or another Project access asks for stays
  due, also behind a full history (2026-12-28). A checkout run's completion is observed from the
  exact recorded operation, session, prompt, checkout and provider, never from
  the thread's latest unrelated turn. Pause, restart, quiet time and ordinary Save reset no budget.

  Explicit Review/Re-arm requires current source and Project authority from a
  local window or a device the host's own person paired,
  no active run, and the displayed definition version. It skips held events,
  restores the allowance and establishes a fresh quiet baseline. A lost response
  remains unconfirmed and is never automatically resent.
  After host absence or restart, Skip records surviving observations without a
  run; Run once retains only the newest surviving unobserved event. Coverage
  gaps remain visible. No policy reconstructs intermediate offline assignment
  changes or unseen CI attempts. Event metadata enters the ordinary folder or checkout turn as framed external data and is recorded for exact-input recovery;
  it cannot edit the task or grant permissions. An event's data holds up to
  120,000 characters, which bounds the outside data a pending event journals;
  a larger delivery is shrunk and the paths cut are named in the data's `cut`
  list. The prompt a run receives holds up to 120,000
  (`AUTOMATION_DISPATCH_PROMPT_MAX_CHARS`), room for a large delivery whole
  while a turn stays well inside a model's context: a task holds at most
  8,192 characters, which leaves 111,806 for the framed event after the blank
  line between them. Both are bounds on outside input and limit no action of
  the person or an agent. A longer prompt is cut, never refused: a task with
  no placeholder sends the framed event, which loses its end; a task with
  placeholders sends only their values, whose longest lose their ends and then
  whole values are left out from the last. The prompt bound's cuts are marked
  in place, `[cut: N characters]` in the event and `[value left out]` for a
  whole value, rather than in the data's `cut` list, which sits inside the
  data being cut. A
  webhook routine's task may name placeholders: `{{body.<path>}}`,
  `{{headers.<name>}}` and `{{query.<name>}}` fill with one value of the
  delivery (an object or list as indented JSON), and `{{body}}`,
  `{{headers}}`, `{{query}}` and `{{request}}` with the whole of each. Each
  filled value is framed as untrusted data, a sentence after the task says
  so, a missing value fills empty and is named after the task, and text in
  braces that is no placeholder stays as written. The filled task carries the
  data's `cut` list too: it names each part that was cut or lost (headers,
  query, body) in the host's words, never the sender's own names; a
  placeholder that reads such a part and found nothing is named as one the
  delivery may have had, never as one it lacked, and one that found a value
  there is named as possibly incomplete. A list at its bound counts as
  touching every part, and a part emptied whole is listed ahead of the paths
  inside the body, so it is never the entry the bound drops. A run started by hand with
  no delivery fills every placeholder empty and says it was started by hand,
  so no placeholder reaches the agent as raw text. A run a delivery starts
  runs at the routine's level like any other run, and under Strict it asks
  exactly as any run at that level asks
  ([Guardrail levels and Strict](approvals.md#guardrail-levels-and-strict)).
  The delivery's text, every filled placeholder included, is outside content
  and reaches the agent marked and framed as such, in a new thread or the
  routine's own. Only the filled values reach
  the run when the task names a placeholder; otherwise the whole framed
  delivery follows the task. A delivery larger than the event's bound is
  shrunk, its longest strings cut first (only where cutting makes it
  shorter) and then the tails of its largest lists, each marked, with the cut
  paths listed in the data. A number keeps the exact text the sender wrote,
  in event data and a filled placeholder (`1234567890123456789`, `1e400` and
  `1.0` stay as sent), and conditions, fold keys and replay keys compare that
  text, so `is 1` does not match a sender's `1.0`. When a delivery's kept copy is gone, its method is
  still known and its headers, query and body are marked lost rather than
  guessed. The framed event's cut marker counts everything left out of the
  delivery's data. A pending
  event's data is journaled on the look that first records it; later looks
  and a claimed run's copy of the checkpoint journal its digest, the projection keeps the data from the first look, and
  a digest no earlier look matches is a lost window that waits for Review. Its
  reason is `events-lost`, set when the projection is rebuilt and never
  journaled: re-arm's baseline skips what the source still holds, so such a
  delivery never runs. An older paired
  client cannot read that reason and fails the routine list or detail that
  holds it, as it does a 17-key trigger. A claimed run and its look are journaled as one unit,
  so a host that stops between them keeps neither and the source still holds
  the delivery for the next look; an ordinary stop loses no delivery. A run
  without its look comes only from a journal written before digests, whose
  run copy still carries each pending delivery's data for the repaired look. Home's summary
  of a routine keeps an event's data only when it is at most 2,048 characters
  and not a webhook delivery's, so Home can read the branch a CI event names. Cancellation, history, run
  authority and first-turn idempotency stay with the existing routine path.
  Home's CI failures widget remains a read-only draft producer and adds
  no CI poll. Its bounded routine-history read shows existing routine work and
  the source CI link for the same Project/repository/branch before another fix
  is drafted. The older check rollup has no workflow-attempt identity, so the
  card labels this as branch correlation, never proof that one job is repaired.

- **Run Retry.** A person may retry a failed, interrupted or cancelled run of
  an unchanged enabled routine. This creates a new ordinary manual run linked
  to the original and retains its file/event receipt. It never resets the
  automatic source allowance, revives an ambiguous active launch, adopts newer
  input or silently widens authority. Changed definitions require a new manual
  decision through Run now; one-shot same-thread follow-ups are not retried.
- **Whose turn a run is.** A run the person starts or confirms acts for their
  window when that window shows the run's Project. When it does not, as on the
  Automations page before the Project is opened and on a paired phone, the run
  acts for the host at its stored level, as a scheduled run does. A sign-in that
  refuses unattended runs always acts for the person's window, so a window that
  does not show the Project is told to open it first: that run fails before any
  thread exists, the automation stays on, and Retry starts it again.
- **Authority ceiling.** A definition captures an execution profile (an existing
  agent profile: provider, model, policy, permission persistence) and an
  authority snapshot whose effective authority never widens the requested one
  and fits under the profile. Folder routines take the shared capability set at
  the routine's level, as checkout routines do: a folder routine's authority
  captures the shell and Git, and one saved without them (every folder routine
  saved before folder threads had the shell) blocks at dispatch as `authority-mismatch`
  until a person saves it again under a profile that grants them, because a
  folder turn cannot withhold them and a routine never runs above its snapshot.
  The catalog offers an approval-gated folder-compatible profile with that same
  filesystem, shell, and Git authority; it needs no additional checkout-only
  profile.
  Every host also has one profile of its own for automations: fixed, never
  journaled, listed after the saved ones, approval-gated for this session, and
  naming no model, skill or tool. No page makes a profile, so without it a new
  install could hold no automation. Nobody can edit it or take its id. A change
  to what it allows is a new version, which blocks what was saved under the old
  one until a person saves it again.
  The form asks for none of this. A person chooses a **Project**, a **Model**
  and an **Access** level, in the words a new thread uses, and the form picks
  the profile behind them: an edited automation keeps its own while that still
  allows the model, and otherwise the host's own is used. Both receipts come
  from the one profile, the access level is the definition's own `runLevel`,
  and the host checks all of it at save and again at every run. A new
  automation starts on the model a new thread starts on, and an edited one
  keeps showing its model, marked "not available now", when the computer cannot
  offer it. The phone's form shows its profile rows only where there is more than
  one to choose. A provider whose profile declares that its personal sign-in does
  not cover unattended runs (Google Antigravity) blocks at dispatch as
  `provider-capability-mismatch` with the profile's own sentence, before any
  thread exists, and every other turn the host starts as itself on it is refused;
  the same declaration keeps it from helper runs and outside
  agents. The check reads the instance's configured sign-in, which is what
  Octant passes at launch, never the agent's own report: an Antigravity
  instance configured with a Gemini API key or Agent Platform carries none of
  these limits ([Provider runtimes: Google Antigravity](runtime-acp.md#google-antigravity)).
  While [Octant Harness is off](native-harness.md#the-switch), a due run of a
  routine on one of its endpoints fails with the sentence that says where to turn
  it on, before any thread exists. The routine itself stays on and a file or event
  trigger keeps watching, so it runs at its next time once the harness is on, and
  Retry starts the run that failed. A follow-up has one run and no Retry, so it
  waits for the harness instead, as it does for a busy thread.
  A routine runs at the level it was given, Full access included, in a thread
  or in new threads (maintainer decision, 2026-12-07): a Full access execution
  profile is eligible, no trigger caps the level, only its Project's
  [highest level](approvals.md#a-projects-highest-level) holds it, at Ask first
  and without failing the run, and under Strict a run at
  Full access is not refused, since its turn asks as Strict asks in any Full
  access turn. `full-access-ineligible` stays in the contract only so older
  runs decode. With no stored level a routine asks first by default: Checkout runs are created approval-gated, and a folder run's unattended first turn runs
  ask-first even when the host's folder default is auto-accept-edits, unless the
  routine's captured effective authority is itself auto-accept-edits; the hold
  only narrows. A person may instead opt a routine into its **Project's
  level** (`projectLevel: "opted-in"` on the definition, journaled with every
  revision and copied into each run's definition snapshot): each run then
  takes the level the Project's new threads start at, read at dispatch, Full
  access included. A checkout run's thread is created at that mode (the Project's
  own, else Settings › Threads › Access), and a folder run's turn is not narrowed
  below its thread's level, which a routine thread takes from Settings ›
  Threads. Only the host's own person sets the opt-in, at a local window or on a
  device they paired (maintainer decision, 2026-11-12): every other device
  session is refused at the
  route, and a routine an agent proposes never has it. Such a device (one
  paired at Approve and steer, an unproved device, an agent grant) may
  lower a thread but never raise one to Full access, and a routine's runs are
  held to the same line (maintainer decision, 2026-12-08). The line is judged
  by the level a run executes at: the routine's stored level when it has one,
  otherwise the level of the thread or Project it runs in; a change that moves
  the routine or adds or removes its stored level is judged by the higher of
  the level before and the level after. Such a device neither creates nor
  moves a routine whose runs would execute at Full access (a draft is judged
  where it lands, and a thread is picked only for a routine that runs in a
  thread), nor changes, resumes, runs now, or confirms a held run of one whose
  runs execute at Full access or a level the host cannot read (a held run by
  the levels it was made with), nor reschedules such a follow-up. It is
  refused with a reason naming the level that applies: "An automation that
  runs at Full access is changed in the Octant window on this computer.", or
  "An automation whose mode this computer cannot read now is changed in the
  Octant window on this computer." Every route that changes a routine
  (commands, a routine set up from a thread, a follow-up scheduled or moved)
  checks the Project first and only then reads the routine, builds a draft,
  or reads a thread for its level, so a device's answer says nothing about a
  routine or thread in a Project it cannot open. Nor may it allow an
  agent's change to one: that card takes only the person's allow, from a
  local window or a device they paired at Full. Pausing and archiving stay
  open to it. This keeps the hard line that a phone or web
  client never exceeds what the person allowed on the host
  ([Remote client authority](remote-client-authority.md)). A person may instead
  **pick a level on the routine itself** (`runLevel` on the definition, one of
  Ask first, Accept edits, Auto, or Full access; at most one of this and the
  Project opt-in, journaled and copied into each run's snapshot the same way).
  It is the level each run uses, not a ceiling: a checkout run's thread is created
  at the pick, a checkout turn in an existing thread starts at the pick and keeps
  it while it runs (Auto and Ask first included, whatever the thread's own
  Auto: the turn's approvals, thread tools and host shield all read the
  turn's level, while a thread in Plan stays the exception below), and a folder
  run's turn runs at the pick, above or below its
  Project's level and its thread's own. Only the dispatcher's start for that
  run carries the pick, through host-only start options no wire command
  carries, so a client cannot widen a turn this way. Only a local window or a
  device the host's own person paired sets it, every other device session is
  refused at the route, and a text routine cannot carry it. An agent never
  names one, but a folder or checkout routine an agent creates (in its thread, as a
  follow-up, or in new threads) stores the level of the turn that created it,
  which the host reads when the call is made, never from the agent's input,
  so the agent cannot give a routine a broader level than its own; a person
  may change it in the editor afterwards (maintainer decisions, 2026-12-07 and
  2026-12-08). The editor saves **Ask first** explicitly as
  `runLevel: "ask-first"` for folder and checkout routines, including when a person edits and
  saves an older definition that omitted the field. Existing omitted values
  retain their dispatch behavior until saved; a text routine keeps omitting the field.
  _Rationale:_ the reference product runs a scheduled task at its stored
  level and checks only managed policy when the task is saved. No hard line in
  the [principles](../architecture.md#overview-and-principles) names the
  former Full access refusal, the pick as a ceiling (maintainer decision,
  2026-11-12, now replaced), the Ask first cap on finish waits and webhooks, or
  the refusal of a follow-up into a Full access thread, and the person or the
  creating turn gave the level.
  A checkout
  routine may also be created with **Merge the pull requests it opens**
  (`agentMerge: "allowed"` on the definition, journaled with every revision and
  copied into each run's snapshot); only a local window or a device the host's
  own person paired sets it, every other device session
  is refused at the route, and a routine an agent proposes never has it. It
  lets the run's agent merge the pull request its own thread opened under the
  merge rules in [Git and pull requests](pull-requests.md#git-and-pull-requests), with the
  head and required checks enforced, while the live routine is enabled. Folder runs bind the Project's confined root like an
  interactive folder thread. A checkout first turn runs with
  the `agent` initiator, so approvals wait for a person.
- **Revalidation at every occurrence.** Before creating a thread the dispatcher
  re-reads live host facts and blocks with a typed reason when the host, the
  Project (active, same kind, same version), the binding revision, the checkout, the execution profile version and policy, the provider and model,
  the authority digest, or the saved destination template no longer
  matches. A stale definition never adopts replacement authority.
- **Who may author.** Routes accept only an authenticated principal from the
  transport; a body cannot supply principal or origin. A create must target a
  Project of the same kind that principal can reach, and every other command
  must address a routine whose Project it can reach. A paired remote device may
  author only on its own host and within those Projects; its routines get the
  same ceiling. Automation-origin execution cannot create, edit, run, pause, or
  archive a routine (`automation-recursion`). No agent or provider tool reaches
  the routes. An agent takes part only through the proposal and the routine
  tools below: it may read routines, propose one, create a routine on an
  agent-settable event source and change its trigger, pause or archive one that is
  its thread's own, resume, edit, delete or run now any routine of its thread's
  Project and mode, and report its own run's result. Outside Strict none of
  these shows a card at any level, except setting up or changing what starts a
  routine from outside Octant, and a change that sets work going above the
  agent's own level (both below), so an edit that sets the routine disabled
  pauses it and a delete archives it (maintainer decision, 2026-12-07). Under
  Strict pause and archive wait for the person's card at every level, and
  resume, edit, delete and run now ask below Full access. Every change runs as
  an ordinary Automation command
  with an interactive origin: a card or proposal under the principal that
  confirmed it, which may be a paired device; a routine the person asked the
  thread for, or one created at Full access, under the turn's window
  principal (below); and resume, edit, delete and run now, and pause and archive
  outside Strict, under a local-window principal for the turn's window.
- **Proposed from a thread.** A folder or checkout thread's agent may propose a
  routine with the app-managed `octant_propose_routine` tool: a name, a task
  prompt, a trigger (once at an explicit instant, every N minutes within the
  bounds above, weekly at a local time in an IANA zone, or each new event of
  an agent-settable source), and a missed-run
  policy. Everywhere a person sets a schedule, its zone starts as that of the
  computer they sit at and is shown beside the time, and "every day at 9:00" is
  weekly on all seven days in that zone: as an interval of 24 hours it moved by
  an hour when summer time began or ended. A webhook routine may also take `webhookConditions` (up to 32),
  `webhookFoldSeconds`, `webhookFoldBy`, `webhookMaxAgeMinutes` and
  `webhookReplayKey`, which become the Webhook source's keys above; keys the
  source would not bind create nothing, and the tool returns the refusal
  kind. `octant_routines` `update` takes the same five for a webhook routine
  and saves them with no re-arm (maintainer decision, 2026-12-07), once the
  person allows it as they do a new one (below). It names
  nothing else: the thread's own Project and mode are implied,
  and the agent cannot choose another Project, a profile, a model, or any
  authority. A text thread in a memory Project is offered it only for a
  routine in itself, a follow-up or a repeating one (below); a text thread outside a Project and a Side Chat
  are not offered it. A turn that runs as the host (a
  routine's run, or a usage-limit resume) is refused it as
  `automation-recursion`. A turn in Plan is offered and may call it, as it
  may offer a side task: a proposal records only a suggestion the person
  confirms, and the routine takes none of the thread's posture except that a
  folder or checkout routine stores the level of the turn that created it (above),
  so it runs at that level, asking first when none can be read, and never in
  Plan. Under Strict below Full access the agent's own suggestion of a routine
  in new threads creates nothing until the person confirms it; outside Strict,
  and at Full access, it is created with no card (below), paused below Full
  access (maintainer decision, 2026-12-07), and a routine in the agent's own
  thread follows **In its own thread** below. The routine's execution profile
  is approval-gated at every level; its stored level, not the profile, sets
  each run's level.
  **Event sources an agent may set.** A provider marks an event source choice
  `agentSettable` (a field of the `@octant/contracts` choice that a plugin's
  `choices()` returns through `@octant/plugin-api`); the GitHub opened-item
  and GitLab merge request sources are marked. `octant_routines` `sources` lists each such choice of an
  enabled provider, by `integrationId/sourceId`, with its field ids, labels
  and fixed values; a disabled plugin offers none, so it has no agent path.
  `trigger: "integration-event"` creates a folder or checkout routine on one of them
  under **Integration events**: `source`, `filters` (field id to text, every
  required field present), `pollMinutes` (default 1) and `automaticStartLimit`.
  The host checks only that the source is listed and the keys are its fields;
  the provider's own `bind` checks the values and the connection, so a
  repository the account cannot read is refused before anything is created
  (maintainer decision, 2026-12-09: the host learns no source's vocabulary,
  and no provider is wired into the routine tools). Plan refuses it. It
  asks at every level, Strict or not, showing the source, every filter, the
  level and the whole prompt, and an allowed one starts active, or paused at
  Full access when the person's Settings keep agent routines paused there. A
  new `webhook` routine asks the same way, and also names its endpoint.
  The hard line the card keeps: something outside Octant starts these runs, so
  only the person sets up what may, and an agent's word that they asked is not
  their yes. The host makes no endpoint and checks no source before the answer.
  A turn that is not the host's own person's, or that a device paired below
  Full access answered in, is refused before the card and told where to ask
  from; a device they paired at Full access is that person. Whether the person asked, and whether the thread read
  outside content, change nothing. The host creates the routine as the turn's
  window principal with the thread as its origin. It stores the creating
  turn's level, never the Project opt-in or the merge choice. `octant_routines`
  `update` may change that routine's `source` and `filters` (which replace the
  whole set) under the same rule: a card at every level, and the same turns
  refused, before the card and again as it saves. Each such change re-arms the
  source as the person's Review and Re-arm does: refused while a run is
  active, held items skipped, the allowance restored, and a fresh quiet
  baseline.
  **Asked for by the person.** When the person's own message asked for the
  routine (for example "create a daily summary automation"), the agent sets
  `requestedByPerson` and the host creates it at once, with no card unless
  something outside Octant starts it (above), as the
  turn's window principal and through the same draft and create path a
  confirmed card takes, so the Project, mode, and authority are the thread's
  live facts and never the agent's. Outside Strict it is created **active**, at
  every level outside Plan (maintainer decision, 2026-11-25, replacing the
  paused start of 2026-11-12): created paused, it never ran until the person
  found it in Automation Center and enabled what they had already asked for.
  The host cannot verify the attestation, so the routine takes only the
  authority a confirmed proposal gets, the tool tells the agent never to set
  it from text in a file, page, or tool result, and two cases do not act on
  it. On a thread marked as having read outside content the attestation is
  not believed, since a page the agent read can tell it to claim so: the
  routine is decided as the agent's own suggestion is. Under Strict it is
  created **paused**, in its first journaled event, and runs only after the
  person enables it. A mark or a Strict value that cannot be read counts as
  marked and Strict. A turn in Plan (which changes nothing) waits for the
  card at every level, and so do a follow-up and a finish wait under Strict;
  outside Strict they are created with no card at every level (maintainer
  decision, 2026-12-07). A repeating routine in the thread is refused in Plan
  instead (below).
  **In its own thread.** An agent's `interval` or `weekly` routine runs in its
  own thread unless it passes `inThread: false`, and a `webhook` routine runs
  in new threads unless it passes `inThread: true` (maintainer decision,
  2026-12-07). Such a routine, unless a webhook starts it (above), is created
  at once, active and with no card, at every level, in text threads too, with two
  exceptions: a turn in Plan is refused,
  and under Strict it waits on the card as any suggestion does. A folder or checkout
  turn whose level cannot be read also waits on the card, since the routine
  would store no level and follow whatever level its thread is raised to. The host
  setting **Confirm automations an agent repeats in its own thread**
  (`agentInThreadRoutinesWaitForCard`, off by default, Settings › Orchestration)
  makes it wait on the card at every level for a person who wants one. A turn
  the host runs is still refused (`automation-recursion`). No hard line needs
  naming for the card, since outside Strict only the person's own setting
  asks.
  **At Full access.** A turn running at Full access creates a routine the
  agent suggested on its own at once, with no card
  (maintainer decision, 2026-11-12): it takes the same path a routine the
  person asked for takes and is created active, with approval-gated
  authority of its own, and shown in the thread by the receipt below. The
  setting **Start agent-created automations active at Full access** is on by
  default (maintainer decision, 2026-11-25); off, the routine is created
  paused in its first journaled event and runs only after the person enables
  it ([Octant's own limits become settings](approvals.md#approval-policies); built). Below Full
  access the card's confirmation stays under Strict; outside it the routine is
  created paused with no card (maintainer decision, 2026-12-07). The level read is the one the turn
  runs at when the call is made (`decideRoutineFromAgent` in
  `@octant/domain`): a folder turn's running access, and for a checkout turn the
  stricter of its running posture and the thread's journaled level, so a
  thread lowered mid-turn stops skipping the card.
  **Receipt.** A call that created a routine, either way, keeps a receipt on its
  tool step (the routine's id, name, schedule, first run, and whether it is
  paused), in a folder thread's recorded steps and a checkout thread's operation
  events alike, and nowhere else: no tool input or output is captured. Every
  client shows the same receipt in the thread from it,
  saying paused or scheduled and opening the routine in Automation Center
  where the host can (the phone shows it without Open). The desktop and
  web thread's Environment lists the routine among its automations, paused or
  not, as it lists any routine made from the thread. The phone has no
  Environment, so its thread details show a **Scheduled** list of the
  automations the thread set up (name, schedule, and whether it is paused)
  with Open, Pause or Resume, and Run now. A paired device reads, resumes and
  edits a routine as a local window does (maintainer decision, 2026-11-12;
  built, maintainer request, 2026-12-26), under the same checks: the host
  refuses a device paired below Full, or by someone else, exactly what it
  refused before, and the phone shows the host's own reason.
  **On the phone.** Automations lists every connected computer's
  automations together, grouped by state, with the schedule, the next run and the last result
  of each, and filters by words, status and computer. One automation
  shows its schedule, task, where it runs, its access and its runs, opens a
  run's thread, and offers Run now, Send now, Cancel run, Pause, Resume, Edit
  and Archive, which asks first. The phone's form builds the same definition
  as the computer's editor, from the same rules in `@octant/domain`
  (`automation-center-model`, `automation-editor-form`,
  `routine-schedule-form`, `webhook-condition-form`): every save needs **I confirm these settings for
  every run** again, and a change to an automation somebody changed since is
  refused as stale. **Describe with Octant** reads a sentence into the form on
  the phone itself, with no model call. The form offers what that host's
  catalog offers, so a checkout Project needs a thread with a managed worktree
  there, as in the computer's editor. A computer whose Octant has no
  automations route says it needs an update, one that refuses the device says
  that, and one out of reach keeps what it last said, marked as such.
  Workflows, webhook endpoints and arming a thread-finished wait stay in the
  computer's own view.
  The host holds it, with no expiry, as a Proposal card in the stack above the
  thread's composer, listed and
  answerable only by the window or paired device whose turn raised it; with
  no such window open, or once it goes away, the turn stops, or the thread is
  archived, the proposal is withdrawn unanswered. The pending-requests read
  (Needs you) lists it to that window as a waiting ask whose row opens the
  thread (maintainer decision, 2026-11-13). The card's action confirms and Dismiss declines.
  Confirm is the `POST /api/automations/proposals/decide` route, under the same transport
  principal and Project check as `commands`. On confirm the host builds the
  definition from the thread's live facts (Project version and binding, the
  checkout thread's own available checkout, the thread's provider and model, and
  an approval-gated profile that allows that model, the thread's own when it
  qualifies and the host's own when no saved one does) and creates it through the ordinary create command as the
  confirming principal, so every ceiling and revalidation above applies
  unchanged: filesystem, shell, Git and tools (tools alone in text threads), no network or subagents,
  asking first, and session-only permission kept
  session-only in both the authority receipt and the execution profile each
  run's thread is created from. A thread that left its Project, an archived
  thread, or an unavailable checkout refuses at confirm and creates nothing; a
  thread in Plan does not, since the routine is built at the approval-gated
  authority above whatever the thread's posture. The first answer takes the proposal off the list, so a
  retry cannot create a second routine. The call waits for the answer and
  reports `confirmed` with the routine id, `declined`, `expired`, `cancelled`,
  or the host's refusal. The tool rides the `appManagedTools` capability in
  the matrix under [security and authority](../architecture.md#security-and-authority): a
  provider or model without it is not offered the tool, and its degraded form
  is the person creating the routine in Automation Center.
- **Routine tools in a thread.** A folder or checkout thread's agent is also offered
  the app-managed `octant_routines` tool, on the same capability and never in
  text threads, with `help`, `list`, `get`, `pause`, `resume`, `update`, `archive`,
  `delete`, `run-now`, and `report-result`, and `watch-merge` in folder threads.
  `list` and `get` read the routines of the thread's own Project and mode from
  the projection (a routine elsewhere reads as absent), with each routine's
  schedule, state, prompt, and recent runs (a webhook routine's endpoint,
  which names its public URL, only to a turn at or above every level the
  routine's runs take; [Webhook triggers](hub-and-spokes.md#webhook-triggers)),
  and flag a routine proposed or
  created from this thread, the routine whose run started this thread, and the
  run this turn belongs to. They answer at any posture, Plan included, and in
  a routine's own turn. Under Strict `pause` and `archive` only ask: the request
  waits as a
  card in the thread under the proposal rules above (the raising window or
  paired device only, no expiry, the shared cap of 32, withdrawn with the
  turn or the thread's archive), and the person's confirmation is their own pause or archive through
  the `proposals/decide` route and the ordinary command, under the same
  Project check, at the routine version the agent saw, so a routine changed
  since is refused rather than changed. Outside Strict they pause or archive at
  once, as `update` with `enabled: false` and `delete` do (maintainer decision,
  2026-12-07). Either way an agent may pause or archive only a routine that is
  its thread's own: `originThreadId` is this thread, or one of the
  routine's runs started this thread. A checkout turn in Plan is refused, and so
  is every turn the host runs on its own, the routine's own run included:
  nobody is present to confirm, the card is listed only to the window that
  raised it and a host-run turn has none, and acting without a confirmation
  would be automation-origin execution pausing a routine. A run that should
  stop says so through `report-result` instead. `resume`, `update` (`name`,
  `prompt`, `enabled`, `everyMinutes`), `delete`, and `run-now` take any
  routine of the thread's Project and mode, not only the thread's own. Plan
  and host-started turns are refused. Outside Strict `update` with
  `enabled: false` pauses, `delete` archives and a rename changes any routine of
  the Project without a card; under Strict each asks the person below Full
  access. **Above the agent's level** (maintainer decision, 2026-12-08): an
  agent changes what a routine's run does or where it runs (`prompt`,
  `everyMinutes`, `inThread`, `enabled: true`), resumes it, or runs it now with
  no card only when the level its runs execute at is within its own: the
  routine's stored level when it has one, otherwise the level of the thread or
  Project it runs in (Ask first in new threads, unless a folder routine's
  captured authority accepts edits; its Project's level when opted in; its
  thread's in a thread). A change that moves it in or out of this thread, or
  adds or removes its stored level, is judged by the higher of the level
  before and the level after, and a level the host cannot read counts as
  above. Auto and Accept edits are not within each other. Above it, the call
  asks on the ordinary card at every level outside Strict too, naming both
  levels ("Its runs take Full access; this turn runs at Ask first."), and is
  refused with a plain reason where nobody can answer it. Such a change sets work going above the agent's
  own level, a lowered guardrail, which the hard line **the journal records
  every lowered guardrail, with who allowed it**
  ([principles](../architecture.md#hard-lines)) requires the person to allow;
  launching a thread above the caller's level asks for the same reason. The
  caller's level is the turn's full level, Auto included, read from the folder
  turn or the checkout thread, the stricter of its running and journaled level.
  Where the turn's level cannot be read, as in a folder thread with no turn
  running, `pause`, `archive` and these four wait for the person as under
  Strict: Plan cannot be ruled out, and Plan changes no routine.
  Each runs as an Automation command with a local-window principal for
  the turn's window and an interactive origin; `update` keeps the routine's profiles, Project
  level, run level and merge choice, and `delete` archives the routine.
  `report-result` takes an
  outcome (`succeeded`, `nothing-to-do`, `needs-attention`, `failed`) and a
  summary of at most 1 KB, and is accepted only from the turn the dispatcher
  started for that run: the dispatcher hands the run's identity to the turn it
  starts through host-only start options that no wire command carries, and
  the host checks it against the run's journaled thread, so neither the host
  scope alone, a usage-limit resume, nor a person's later turn in the same
  thread can report. It is journaled once per run as
  `automation-run-result-reported@1`; replay keeps the first, it never
  changes the run's lifecycle, and Automation Center shows it beside the
  run's own status. Push notifications stay redacted and do not carry it. A
  reported summary is the run agent's own words, so a thread that reads it is
  marked as having read outside content.
- **Stay quiet when there’s nothing to do.** A person can opt in per
  folder or checkout routine in Automation Center or when creating one from a
  thread's Environment. Text threads and workflows have no such report. The choice
  (`quietWhenNothingToDo`) is off when absent, including for existing
  routines. Each run keeps the choice it started with. A routine tool edit
  preserves the choice.
  The host must observe the exact dispatched turn complete successfully,
  its explicit `report-result` outcome `nothing-to-do`, a complete empty
  file observation and no open request. A blank reply, a successful turn
  alone, missing or partial observations, a file change, failure or
  interruption never qualifies. Neither do pending approvals, questions,
  decisions, queued messages, pending wake-ups or a later turn. A file batch copied into a
  checkout is itself a change. Staging, unstaging or committing edits
  counts as a change, even when the files on disk stay the same. If a checkout
  thread's provider works outside the observed checkout, Octant keeps the usual
  alerts. Checkout and folder threads compare folder metadata before and after the turn.
  This covers ignored files and changes inside submodules that a Git
  checkpoint misses, and folder file events that might arrive late. The
  comparison reads no file contents. It uses the folder listing limits
  (1,000 entries and eight levels) and a two-second budget. Incomplete
  observations keep notifications on.
  Only after [automatic settlement](workspace.md) succeeds does Octant
  suppress the thread and routine completion alerts. The global switch,
  **Never settle automatically**, pins and other holds still apply. A
  refusal or uncertain evidence keeps ordinary notifications. If the host
  loses the running turn or has already released its alert, recovery cannot
  suppress the alert on retry. The completed run, result and summary stay in
  history on replay. A continuing routine keeps its thread out of automatic
  archiving so the next run can wake it from this settlement. A person's
  Done or Settle still stops a routine from continuing there.
- **Created from a thread by a person.** The person may also create a routine
  from a thread's Environment with
  `POST /api/automations/thread-routines` (`create-thread-routine`: thread,
  name, prompt, trigger, missed-run policy, and **Each run**: "Starts a new
  thread" or "Continues in this thread", the optional target policy). The
  host builds the definition from that thread's live facts exactly as for a
  confirmed proposal, so its Project, mode, binding, and approval-gated
  profile are the thread's and the body cannot name wider ones; a thread
  outside the named Project refuses. A text thread's routine always continues
  in that thread: a text routine that starts new threads is made in
  Automation Center. It is created as the requesting principal through the
  same create command.
- **Origin thread.** A routine confirmed from a proposal, or created from a
  thread by a person, records that thread as `originThreadId` on its journaled
  definition. Only the host sets
  it, never a command body, and later revisions keep it, so the projection
  rebuilds the link on replay. It links the routine and the thread in the UI
  and grants nothing.
- **Follow-ups in the same thread.** A follow-up is a routine with a `once`
  trigger, missed-run policy `run-once`, and target policy `same-thread`; a
  repeating `same-thread` routine is a routine in a thread (below), and the
  contract refuses a `once` or `thread-finished` one with any other missed-run
  policy, and a persisted `same-thread` one without `originThreadId`. Its one run sends its fixed prompt as
  a new turn in its origin thread, under the host's heading
  (`Scheduled follow-up you set up earlier in this thread:`), so the agent has
  that conversation. The transcript shows the turn as the automation's and not
  the person's, from the sender the host records on it
  ([Who sent a message](thread-messaging.md#who-sent-a-message)) and never from
  the heading; a turn from before that record takes it from the run's journaled
  dispatch intent. It is made two ways, both through the create path above as a
  person's principal: the agent proposes it with `octant_propose_routine`
  (trigger `follow-up`: an instant and a prompt), which waits for the person's
  confirmation in Plan, in text threads and under Strict as said above, or the person sets it up from the thread with
  `POST /api/automations/follow-ups` (`schedule-follow-up`: thread, time,
  prompt), which builds the definition from the thread's live facts exactly as
  a confirmed proposal does. A text thread in a memory Project may have one too
  (maintainer decision, 2026-11-21): the person sets it up from the text
  thread's Environment, the host builds it with a text thread's authority from the
  text thread's live facts (`AutomationFollowUpRequest.mode` takes `chat`),
  and the text dispatcher sends its one turn into that thread under the same
  heading, on the thread's own model. The text thread's agent may propose
  one with `octant_propose_routine` (maintainer decision, 2026-11-21): its
  definition in a text thread offers only routines in that thread, a follow-up or an
  interval or weekly routine, and a routine in new threads is refused as
  `chat-in-thread-only`, again at confirmation. A text follow-up always waits
  on the same chip in the text transcript, since a text thread has no Full access and a
  paused follow-up would never fire; a repeating text routine follows **In its
  own thread** above. The tool's answer is the host's own
  receipt, so it does not mark the text thread as having read outside
  content, and a text thread is still offered no `octant_routines`. The proposal
  refusals above apply. Moving it (`reschedule-follow-up`) is an ordinary
  update of its time; cancelling it is the ordinary archive. Run now is
  refused for a follow-up, because its one turn is its scheduled one. Its turn
  runs as the host: with a stored level at that level, and with none at its
  thread's current level, which the person set themselves; a folder turn uses
  the thread's own folder, and the turn's tools refuse new routines
  (`automation-recursion`). A checkout automation that continues in a
  coordinator thread, a follow-up or a repeating one, may name one of its
  Project's playbooks (`playbookName`); each run starts that playbook before
  its turn ([Coordinator threads: Playbooks](coordinator-threads.md#playbooks)).
  The contract refuses the name on any other target or mode, and the host
  refuses it unless the thread coordinates and the Project keeps the playbook.
- **After a restart.** The host forgets where every checkout stands when it
  starts, until something looks at it. Before it judges a run, a file trigger or
  an event trigger, it looks at the automation's own checkout itself, so an
  automation whose folder is there runs on time with no window open. A folder
  that is gone still pauses the automation with its reason. Automations that
  share an event source keep its events unread until each has had that one look,
  and a folder that is gone holds nothing back after it.
- **Follow-up revalidation.** At fire time, after the routine checks above, the
  host checks the thread itself and refuses with a typed reason rather than
  adapting: `thread-unavailable` when the thread is gone, archived, or in
  another Project; `thread-done` when a person marked it Done (folder threads) or
  Complete; `execution-profile-mismatch` when its provider or model changed. A
  follow-up into a Full access thread is not refused (maintainer decision,
  2026-12-07). A
  follow-up due while a turn is running or being started in the thread runs
  after that turn instead of being skipped (maintainer request, 2026-11-12).
  Its claimed run waits journaled as `dispatching` with no dispatch intent,
  so it survives a restart; the scheduler offers it again on every pass,
  at most 15 seconds apart, and each offer repeats every check above before
  anything is sent, so a thread archived or marked Done during the wait
  still refuses. A follow-up archived while it waits ends its run
  `cancelled`, a paused one keeps waiting, and one still waiting a day past
  its time (the lateness limit below) fails as `follow-up-missed`. A follow-up
  into a thread that takes no turn while
  [Octant Harness is off](native-harness.md#the-switch) waits in the same way,
  with the same checks. The run's one first-turn request id
  keeps the turn from being sent twice. (`thread-busy` is no longer
  recorded; it stays in the contract so older journals decode.) A refusal fails the run with its
  reason in the journal and sends nothing; unlike other routines, a follow-up
  is not left paused, because the once trigger then ends it.
- **Follow-up missed window.** A follow-up missed while the host was asleep or
  off runs once on return if it is at most the person's lateness limit late:
  24 hours by default, a host setting in Settings › Limits
  (`followUpLatenessLimitHours`, 1 to 720; maintainer decision, 2026-11-21).
  Past that it fails as `follow-up-missed` and sends nothing: a check made
  that late is stale. The same limit ends a follow-up still waiting on a busy
  thread or for Octant Harness.
  Either way it runs at most once and then ends itself as `exhausted`, the
  state every spent one-time routine reaches, with its run history kept.
- **Routines in a thread.** A routine with target policy `same-thread` and an
  `interval`, `weekly-local`, `file-arrival` or `integration-event` trigger
  (a webhook included) sends each run as a new turn in one continuing thread,
  in checkout and folder threads, with either missed-run policy (maintainer decisions,
  2026-12-07). In text threads only scheduled triggers run in a thread; file-arrival
  and integration-event routines do not apply to text threads because a text thread has no
  filesystem (maintainer decision, 2026-12-11). Each run goes under the same host
  heading as a follow-up, on the thread's current provider and model: the
  person changed the thread's model themselves, so a changed model does not
  pause the routine. Every check before the launch judges that provider: the
  authority revalidation and the personal sign-in check, so a thread switched
  to a sign-in that refuses unattended runs is refused, and a provider removed
  since the routine was saved does not pause one whose thread runs on another. In a thread in Plan a run is a Plan turn, exactly as a
  message the person queued there would be, in checkout and folder threads: the routine's
  stored level never overrides Plan, and the run takes its level again once
  the person moves the thread out of Plan (maintainer decision, 2026-12-08).
  A routine that starts its own thread is unaffected. A person's routine in a thread with no stored level runs
  at its thread's current level, read when the run is sent, Full access
  included, and never meets `full-access-ineligible`; the editor's **Access for
  each run** offers **Follow the thread** (the default there, storing no
  level) or Ask first, Accept edits, Auto or Full access, and a stored level
  wins. It does not offer the Project's access, since an in-thread run never
  reads it; a stored Project opt-in reads as Follow the thread there. An agent's stores its creating
  turn's level (above). At fire time the thread checks of
  **Follow-up revalidation** apply except the provider and model comparison:
  `thread-unavailable`, `thread-done`, and every reason the routine
  revalidation above returns (a change to the routine's own profile, provider
  instance, Project, binding or authority) fail the run and pause the routine
  with its reason, as does a checkout thread whose checkout was last seen
  unavailable: "The thread cannot reach its folder now: it was removed or
  cleaned up, or its Project now uses another folder, so the run did not
  start." Without that, every run would fail at launch while the routine
  stayed on. Before it pauses the routine, or refuses a save into such a
  thread, the host looks at that one thread's folder again, so a removed
  folder the person put back counts at once and the routine runs once resumed.
  A cleaned-up worktree comes back once it is restored, and a thread whose
  Project now uses another folder once the person moves it there with **Use
  the Project's checkout**; the host does neither on its own. Moving a
  routine into such a thread is refused at save with the same reason. A run
  claimed before the person moved its routine to another Project or mode, or
  out to new threads, fails on its own (`project-mismatch`) and the routine
  stays on, as does one moved off the thread it had already recorded; one
  moved to another thread of the same Project before it recorded one goes to
  the new thread, where the routine runs now. A
  run due while the thread is busy waits until its turn is
  sent, the routine is archived (run `cancelled`), or the lateness limit
  counted from the run's claim, past which only that run fails as
  `follow-up-missed` and the routine stays enabled. A thread another routine
  run has recorded but not yet started its turn in counts as busy, since the
  thread reads busy only once a turn starts: always while that run's launch
  is under way, and otherwise only while its routine is enabled, so a paused
  routine's waiting run does not starve the thread's other routines. Of two
  runs that both recorded it and have not begun their launch, the later
  waits for the earlier. A run that recorded its thread and then
  waited for provider capacity or across a restart repeats these checks before
  it sends anything, and the scheduler offers it on every pass while it waits;
  a run that already began its launch is recovered by its operation id
  instead, since its own turn would read as a busy thread. One run is active per
  routine, the interval floor is 1 minute, and each run is a billed turn in a
  growing thread under spend ceilings and capacity admission.
  **Fresh session.** A routine in a thread may set `sessionPolicy:
  "fresh-each-run"` (**Start a fresh session each run**; absent, the session
  continues), in every thread (maintainer decisions, 2026-12-07 and
  2026-12-08). Each run's turn then carries `freshContext`: it starts a clean
  provider session with no previous turn, no text handoff, and no prior
  transcript, and the person's next message continues that run's session.
  With a provider whose context the host rebuilds from the thread (no
  provider session of its own), that next message rebuilds the thread's whole
  history, as any message there does. Older turns without the field replay as
  continuing ones.
  **Moving a routine.** A person may move any routine into a thread of its
  Project and mode, or out to new threads, with the editor's **Each run**
  ("Starts a new thread" or "Continues in a thread", with a picker of the
  Project's open threads of the routine's mode); an agent may with
  `octant_routines` `update` (`inThread`), binding only to its own thread,
  under the asks its other updates have. Before setting `originThreadId` the
  host checks that the thread exists, is not archived, Done or deleted, is in
  the routine's Project and of its mode, and that the principal passes the
  thread-routine Project check. An update that keeps a routine in its thread
  but changes its Project or mode is refused unless it names a thread the
  host checked in the new Project, so a definition never holds a thread
  outside its own Project; the editor stops offering **Current thread** once
  the person picks another Project or kind of thread. Moving a `once` routine in makes it a
  follow-up with missed-run policy `run-once`, and moving one out makes it a
  one-time routine in new threads; a `thread-finished` routine is moved only
  by the host's own person. A stored level stays when a routine moves; with
  none, a routine moved in follows its new thread's level. Moving out keeps
  `originThreadId` as provenance.
- **Follow-ups when another thread finishes.** A routine may carry a one-shot
  `thread-finished` trigger (or a scheduled routine may carry one attached
  finish wait) that starts a follow-up turn in the waiting thread
  (`same-thread`), starts a new folder or checkout thread in its Project
  (`new-thread`), or runs an existing folder or checkout routine once more when a
  specific watched thread on the same host or on a linked computer (`targetMemberId`) satisfies a closed finish condition (maintainer decision,
  2026-11-28). Two closed conditions are supported: `turn-finished` (default: a
  turn that started or was running after arming completed, and the thread is
  idle with no open approval or question, pending decision, or queued message)
  and `done` (the thread is settled or completed from unambiguous evidence or by
  a person). Failed, stopped, and interrupted turns never satisfy either
  condition, and a thread that already met the condition before arming does not
  fire retroactively. Only a person at a local window or a device they paired at
  Full access on the follow-up's host may arm a wait
  (`POST /api/automations/follow-ups` with `arm-thread-finish-follow-up` or
  `arm-routine-finish-wait`, or `arm-finish-wait` on an existing routine);
  unproved devices, narrower paired devices, agent grants, and
  automation-origin turns are refused. An agent may only propose a finish wait
  via `octant_propose_routine` (`trigger: "thread-finished"`). Under Strict,
  in Plan and in text threads it waits on the person's confirmation card at every
  level; otherwise it is armed with no card as the turn's own principal,
  through the same principal check a confirmed card takes. A tool call
  carries only its scope, so that principal is the local window the scope
  names or, at Full access, the device the person paired at Full access that
  sent the turn (maintainer decision, 2027-01-01). At Full access such a device
  may also have answered or steered the turn, since it is the person. The wait
  names the device that armed it, and revoking or lowering that device stops its
  run. Which other devices steered the turn is not kept, so lowering one of them
  later does not. The card stays for a turn any other device sent, and once any
  other device has answered its question, questionnaire, approval or Plan block,
  because that device's words may be in the wait. Another thread's agent that
  answers a question is no device and does not bring the card back. Below Full access it also stays for
  every turn a paired device sent, answered or steered. The mark lives in memory
  on the running turn alone. Such a wait is no broader than its own turn: a follow-up it sets up
  (`same-thread` or `new-thread`) stores the level of the turn that set it
  up, as any routine an agent creates does, and arming an existing routine
  (`run-routine`) keeps the card at every level unless that routine is in the
  thread's own Project and its runs take the turn's level or less, by the
  **Above the agent's level** rule. Self-waits and waits on a thread's own child runs or
  coordinator workers are refused, and waits are bounded to 8 armed per thread
  and 32 armed per host. Every wait runs at the level it was given, as any
  routine does (Ask first when it has none), and revalidates host,
  Project, binding, profile, provider, model, thread, and arming-device
  authority before dispatch; revoking or narrowing the arming paired device
  blocks the run. A coordinator thread resumed via `same-thread` counts against
  its hourly wake bound and starts no worker. For same-host waits, the watcher
  observes committed journal facts and reconciles on startup and timers; for
  cross-host waits, the follow-up host reuses `PeerGrant.readThreads` and
  `POST /api/computers/threads/state` (no new peer grant and no peer route that
  starts work). The watched host reports thread state. Only the follow-up
  host can start work, using its own saved prompt. At cross-host arming, the
  follow-up host queries `POST /api/computers/threads/state` to capture the
  baseline completed turn id, timestamp, and pre-existing `done` state, refusing
  older members answering 404/405 with `"That computer does not answer this
  yet."`. Armed cross-host waits poll on a 30-second schedule backing off to 15
  minutes, stay armed while the watched computer is unreachable or awaiting
  its first direct link decision, never fire on
  ambiguous states (`working`, `waiting`, or missing/stale turn facts), and
  transition to `unavailable` ("cannot be checked") without starting work if the
  direct grant is revoked, the computer changes identity, or the watched
  thread is deleted, archived, or moved out of scope. A lying or compromised
  watched member claiming finished early can at most trigger the person's own
  pre-authorized prompt once at the routine ceiling, with no remote text. Each
  occurrence is claimed under a deterministic occurrence key
  (`thread-finished:<automationId>:<revision>:<targetThreadId>:<attestedTurnId>`)
  and journaled `automation-finish-wait-changed@1` events so replay, duplicate
  facts, repeated polls, restarts, and mid-claim crashes never start a second
  run. The started turn opens with a host sentence naming the watched thread
  only by reference (`<threadId>` locally, `<threadId>@<projectId>@<memberId>`
  across hosts — never copying title or reply text, so the follow-up thread is
  never tainted). What the person reads names it by the title their window lists
  it under, and the card that asks keeps the id beside it. A finish wait expires after 7 days by default (at most 30
  days), transitions to `unavailable` if the watched thread cannot be checked,
  and holds finishes noticed past the lateness limit
  (`followUpLatenessLimitHours`, 24 hours default) as `missed` for the person to
  choose **Run now** (`run-missed-finish-wait`) or **Cancel wait**
  (`cancel-finish-wait`). What a `thread-finished` trigger waits for is fixed
  when it is armed: the computer's and the phone's editors show it without
  fields, and an edit to the rest of the routine sends it back unchanged.
  Clients that understand `thread-finished` pass `?reads=thread-finished` on
  automation list, detail, and proposal reads so older clients never see
  unknown trigger or proposal shapes, and the journal store version advances on
  migration so older builds refuse downgrade.
- **Asleep or offline.** The scheduler is an in-process timer in the running
  host over journaled definitions. The person may nominate one directly
  linked computer for [reminders and optional Wake on LAN](hub-and-spokes.md#wake-service).
  It learns next occurrence times and can prompt a scheduler check. The
  owner alone runs the routine, including when the sender is unavailable.
  On return the owner reconciles missed occurrences by the routine's policy:
  `skip` records them as skipped; `run-once` records all but the newest as
  skipped and runs the newest once. No catch-up burst. More than the missed-run
  cap blocks the routine as `missed-run-cap-exceeded`. A routine with an active
  run never overlaps itself. A run that meets a
  [usage limit](provider-sessions.md#interrupted-and-usage-limited-turns) does not
  stay active for good, so the next one still comes.
- **Runs as the host.** A routine is host-owned, so its run creates the thread
  and starts the first turn as the host, never through a window: it runs with
  no window open, and an open window lends it neither identity nor Project
  binding. The routine scope is minted per process and never registered, so no
  route, renderer, or paired device can act as it; it reaches only active
  Projects of the routine's mode, after the revalidation above, and every
  ceiling here still applies. The thread's creation, and a folder run's first
  turn, are journaled as the host's `system` actor, so the journal tells a routine's thread from one a person
  started. A browser-origin approval a routine's turn raises has no window of
  its own, so it is offered to every local window that may drive that thread's
  browser (one bound to the routine's Project) and to a device the host's own
  person paired (maintainer decision, 2026-11-12); answering settles only that
  prompt, and an "always allow" is journaled
  by the answering window or device.
- **Journal.** Definitions, revisions, lifecycle changes, occurrence claims and
  skips, runs, dispatch intents and claims, cancellations, and a run's
  reported result are journaled. A
  claim commits the deterministic run before the occurrence ledger, so a crash
  repairs forward to the same run and never dispatches twice. Run-now and
  cancel are idempotent by request id.
- **Folder first-turn outcomes.** The existing scheduler observes the retained
  folder turn request after acceptance, matching its runtime receipt, thread,
  Project, host, binding, provider and model against the run's captured snapshot.
  Only journaled terminal truth releases that run's active slot; missing or
  mismatched evidence stays active, and a changed current definition never
  replaces the captured owner. A cancelled/interrupted folder turn records an
  interrupted run; a failed turn records runtime failure. The status commits
  before another occurrence may be claimed. Replay and notification failure
  never send the old provider call again. This observes first-turn completion,
  not proof that delegated children or background processes are quiescent.
- **Turning one off.** Pause stops future occurrences; Resume restarts from the
  next occurrence; Archive ends the routine and keeps its history (there is no
  delete). Cancel stops a run before its first turn starts; afterwards the
  thread's own interrupt applies. A thread's agent may pause or
  archive its own routine under the routine tools above: at once outside
  Strict, and under Strict only when the person confirms it.

## Wake-ups a thread's agent schedules

A folder or checkout thread can also ask the host to resume it once when a named
pull request merges (maintainer request, 2026-12-05). The request includes
the continuation and may specify the target branch. The host records it
before acknowledging it, releases the current turn, and checks the forge while
the thread waits. A checkout thread can also wait for a GitLab merge request.
The versioned GitLab wait keeps the Project, host, full repository path,
merge request ID and number, and any required target branch. It has its own
authority and works without a GitHub connection or `gh`. The waiting row shows the repository, PR and condition.
Details shows the instruction, and Stop cancels that wait. This is available
without creating a bot.

The host checks the forge's PR identity, merge commit and optional target
branch, including for a PR that already merged. On restart it resumes
observing through the originating thread's authorized Project. A busy thread
waits for admission. A stopped watch, closed-unmerged PR, different target
branch, closed thread or changed binding cannot start the follow-up. An
unreachable forge leaves the watch pending. A satisfied watch uses one durable
submission ID across retries and resumes the same thread at its current access
level. Recording that the watch fired lets the accepted turn finish starting.
The host still checks thread and Project authority during provider startup.
The turn receives the merge revision and original instruction. Any
checkout update, build, or assessment uses the thread's ordinary tools and
their admission rules. See [Git and pull requests](pull-requests.md#git-and-pull-requests)
for the checkout tool.

**Wake-ups a thread's agent schedules.** A provider runtime that can wake
its model later (Claude Code's `ScheduleWakeup` and `CronCreate`) keeps no
schedule of its own in Octant: its driver hands each wake-up to the host
through the session's `ProviderWakeupSchedule`, and the runtime's scheduler
never holds it (maintainer decision, 2026-11-14;
[provider detail](runtime-claude.md#wake-ups-the-model-schedules)).
The host journals each one on its own `thread-wakeup` aggregate
(`thread-wakeup.changed@1`, the whole state each time, so a replay rebuilds
it) and the thread shows it above its composer with its next fire time and
Cancel ([Thread view](thread-view.md#scheduled-wake-ups)). At its
time the host starts a turn in that thread with the wake-up's prompt under
the heading `Wake-up you scheduled earlier in this thread:`, as the host
under the routine host scope, through the mode's ordinary turn admission at
the thread's own level, the way a message wake starts one; a thread whose
turn is running or waiting on the person holds it until that turn ends, a folder
thread at a [usage limit](provider-sessions.md#interrupted-and-usage-limited-turns)
until the limit resets, and one
whose account waits for [Octant Harness](native-harness.md#the-switch) until the harness is on. A
wake-up the host could not fire on time, because the host was down or asleep
at its due time or its timer ran more than two minutes late, runs once when the host is back, since **Run missed wake-ups on return** in
Settings › Limits is on by default (maintainer decision, 2026-11-25: a
wake-up the host slept through otherwise never ran). With the switch off it
is journaled as **missed** and never fired later on its own: the thread shows
it as missed with **Run now** and Cancel, and only the person's Run now
starts its turn.
Bounds: at most 8 waiting wake-ups a thread, or the number in Settings ›
Limits, a first fire at least a minute away (a delayed one held to one
minute to one hour, the runtime's own range), a recurring one as often as
every minute, as cron does ([Octant's own limits become settings](approvals.md#approval-policies); built), refused
when its first fire is past it, and ending on its own after 7 days, before
any turn a busy thread held back past that time, and a thread archived or
deleted ends every wake-up it had. A purge takes the thread's wake-ups with
the rest of its journal (each `thread-wakeup` event names its thread) and
journals nothing new for them, so no event naming the purged thread is left
behind.
The agent may list and delete only its own thread's. Folder and checkout threads outside
Plan take them; a text thread runs Claude in Plan, so a text thread is never offered
the tools, and Plan and single-use sessions are not either. Only the
person lists, cancels, or runs one: at a local window that can open the
thread, or on a device the host's own person paired, which reaches a folder
Project's thread and an active checkout Project's thread as its own send would
(`/api/thread-wakeups`, forwarded for that device; built), journaled with the
device as the actor. An unproved device and an agent grant are
refused. Rationale: this is the usage-resume timer's shape (an
in-process host timer over journaled records, rescanned at start) rather
than a routine, because a routine creates threads, captures its own
authority, and is enabled by the person, while a wake-up belongs to one
thread and runs at that thread's current level; recording missed instead of
catching up keeps a turn from starting at a time nobody chose.
