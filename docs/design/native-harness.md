# Octant Harness and CLI

[Architecture](../architecture.md#providers) states the system boundary.

## CLI turn results and model selection

- **CLI turn results.** The one-shot and line-mode CLI report a send refusal
  even when it arrives during projection polling. An earlier completed turn
  never supplies the new prompt's reply or success status. Streaming may begin
  before send returns, but only from a newly observed turn. A readable baseline
  transcript is required before sending; a failed read is never an empty
  conversation. Questions and approvals are handled only after a new turn is
  observed, with a settled send refusal checked after each polling read.

- **CLI model selection.** An explicit `octant agent --model` selects the
  provider account and model for a new text thread before its first prompt.
  Folder and checkout threads also list enabled text providers, including native coding runtimes.
  Checkout and folder threads read their host-configured provider/model defaults. The checkout
  first-run model choice and the Default model on Settings › Threads are saved in Code settings (`defaultModel`), shared
  with the terminal; the app's current draft choice remains a local preference.
  Without a usable default,
  an interactive terminal offers a picker. Noninteractive callers without a usable default must supply
  a unique model, even when there is only one catalogued choice. Unknown or ambiguous
  names refuse before inference; a qualified name must identify exactly one
  account/model pair. The creation flag cannot silently override or be ignored
  when attaching with `--thread` or `--last`; that combination is refused.

## Octant Harness as a provider

Octant Harness is Octant's own agent. To the person it is a provider of its own
and an experimental feature (maintainer decision, 2027-01-01): every model
endpoint is an account of it, and it is off until they turn it on. Its settings
are [one page](model-endpoints.md#the-octant-harness-page). The switch and the
four limits are one group on the host's settings, `octantHarness`. A paired
device that acts as the host's own person may change them, as it may already add
and remove the endpoints.

### The switch

- **Who starts with it on.** A computer that already kept an endpoint when the
  switch came, because its threads, model roles and routines may run on that
  endpoint. Every other computer starts with it off. The host settles this once,
  before anything can start, and never reads it off the endpoints later: one
  added for dictation or images turns nothing on, and removing the last one
  turns nothing off. Add provider turns it on once the endpoint it adds for
  Octant Harness exists.
- **Off, no thread or agent runs on an endpoint.** The host asks the switch
  wherever it offers, starts, sends, resumes or moves one, and an endpoint's
  driver refuses to open or resume a session for a path that did not ask. The
  refusal is one sentence everywhere: "Octant Harness is off. Turn it on in
  Settings › Octant Harness, or choose another model." A thread with a
  folder or a checkout is refused when it would be made, a fork included, and so
  is a [Tools off](thread-lifecycle.md#tools-off-for-a-folderless-conversation)
  conversation, whose model is fixed. In one that was made before, the sentence
  ends "to continue here", for there is no other model to choose. Any other
  thread without a folder can be made and read, since its model can still be
  changed. Its send is refused, or runs on another account's model: one of the
  thread's own pool, or a text thread's fallback where the thread has no pool or the
  pool's model cannot take the message.
  A refused message leaves a snoozed or settled thread as it was, and one from
  the thread's queue stays there, held as refused, until the person resumes it.
  Compact on a checkout thread would open its session, so it is refused as
  `provider-unavailable`.
- **A text thread with several models goes by those.** With Use multiple models on, they
  answer whichever model the thread shows, so that model's account has no say. A
  message is refused for the switch only where none of them can take it now and
  one could with the harness on: its endpoint is on, and no rule of the pool's
  own, such as what a fallback may cost, keeps it out. The sentence then ends
  "or turn off Use multiple models", since another model on the thread would
  change nothing. A pool that waits for anything else says so as it does with
  the harness on. Neither the model the thread shows nor a text thread's fallback steps
  in for a pool without a model. A routine or a follow-up into the thread goes
  by the pool as well. While a turn the host keeps offering waits, the
  conversation says so once, not on every try. Where another of the pool's
  accounts could answer, a follow-up that waits has the pool asked again every
  quarter of an hour.
- **What runs, finishes.** Turning it off ends no turn that is running and its
  answer is kept; the next one is refused. A turn runs from the moment its start
  is recorded, also before its session has opened. It stays on the model it has:
  its Advisor and a [lead fallback](#native-harness) would start another
  endpoint, so neither is there for the rest of it. The same request sent again
  gets that turn as its answer. A checkout thread refuses a repeat in two cases: while the
  first request still waits for its answer, and where the turn ended without a
  word from the model, since the repeat would start it anew. A turn the host
  would carry on after a restart says the sentence instead.
- **What was chosen stays.** A default or a fallback already on an endpoint is
  kept, and what is saved together with it can still be saved. Only choosing an
  endpoint's model anew is refused.
- **What starts by itself says why it did not.** A routine's due run fails with
  the sentence before it has a thread. The routine stays on and keeps watching
  its files and events, so nobody has to resume it. A workflow with a step on an
  endpoint is not approved, and one already running pauses at that step with the
  sentence and goes on from there. A goal loop pauses before its next round, so
  its budget is not spent on refusals; Start and Resume answer with the sentence,
  and only the person's Resume takes it on. A helper or worker named to run on an
  endpoint is refused with it, and a model role steps past the endpoint's models.
  A spoken follow-up to such a worker is refused too, before it is sent or
  queued, and its words stay in the call to be sent again.
- **What a thread is owed waits.** A finished helper's result, a side task's
  report, a helper's question, a wake-up the thread's agent scheduled and a
  [follow-up](routines.md) due in the thread stay owed and start their turn once
  the harness is on, a follow-up within its lateness limit. A merge the thread
  waits for is not asked about meanwhile.
- **What keeps working.** A feature that asks an endpoint for one answer,
  without Octant Harness's loop or tools, follows the endpoint's own switch and
  not this one: dictation, read-aloud, images, thread titles, summaries, memory,
  image descriptions, suggested branch names and commit texts, hand-off texts,
  pull request reviews, Shield's reviewer and the second opinion on a decision.
- **What a client shows.** The host reports an endpoint it keeps from threads
  with `threadsOff: "octant-harness-off"`. A client then leaves its models out
  wherever a thread or an agent gets one: the model picker, New thread, review
  flows, model roles whose models run agents, the command line, the phone and
  first run. A list that names what was already chosen keeps the name and adds
  "Octant Harness is off". An old thread keeps its endpoint's own mark and name
  on the model button, also where no other provider is set up. The window and a
  paired browser say the sentence over its message box and hold Send, also while
  a turn runs, until the harness is on or another model can answer. In a
  paired computer's thread the sentence names that computer, whose switch it is.
  A thread that holds Send takes no spoken message either: it offers no voice
  call, and one already under way pauses its microphone with the sentence and
  listens again once Send is free. Meanwhile it still reads out the answer of a
  turn that was running, and what was said as it paused stays on screen until
  the person can send it.
  A default model in Settings that waits says so under its row. Where the
  computer has no other provider, a start screen asks for one as it does with
  none. Its button opens Providers & Models, where the harness has its switch.
- **Where another model answers, nothing is held.** A text thread works out who answers
  by the host's own rules for the pool and the fallback. Send stays open, and the
  message box names that model and its account before anything goes there. What
  the message may carry, a picture or a web search, is that model's as well.
  A fallback that cannot do the thread's web search does not answer. An account
  that has not been checked yet holds nothing, for the host checks it as the
  message goes. Only the host knows whether a thread's connectors may be shared
  with the fallback, and it refuses the message with the sentence where they may
  not.
- **A held thread learns of the switch by itself.** The list of accounts names
  each one that waits in `threadsOffInstanceIds`, also before its first check and
  during one, so the sentence does not come and go. The harness can be turned on
  in another window, on a phone or at the paired computer, and nothing tells this
  window. A thread that holds Send therefore asks its computer every five seconds
  while it is on screen. A thread that takes no message anyway does not ask.
- **An older host** reports neither the group nor the mark and always runs its
  harness, so a client reads a missing group as on.

Rationale: the endpoints are kept and the switch is the host's own, because
turning an experiment off must lose nothing a person set up, and must hold for a
routine, the command line and a phone as it does for the window.

### Limits

The person sets four numbers ([the page](model-endpoints.md#tools-and-limits)).
Each request and each command reads them as it starts, so a change reaches a
turn that is already running.

- **Wait for a silent model** (`modelSilenceSeconds`) ends a request on which
  the endpoint has sent nothing for that long. Any byte starts the wait again, a
  keep-alive comment and a reasoning delta included, and the wait for the first
  byte is the same number. There is no limit on how long an answer may take, so
  a slow model on the person's own computer is not cut off while it writes. The
  thread's own [stalled-turn limit](approvals.md#approval-policies) applies as
  before. A Tools off conversation follows the same number, except that a direct
  API sends its answer there in one piece, so that wait is never under two
  minutes.
- **Tries when a service is busy** (`requestTries`) is how many times one
  request goes out, the first included ([Endpoint failures](#native-harness)). A
  request given up as silent before its answer began counts as one of them, so a
  server that accepts requests and never answers can hold a turn for the two
  numbers multiplied.
- **Time for a command** (`commandSeconds`) stops a command that names no time
  of its own. One the model names counts instead, up to ten minutes, and a
  goal's checks have ten minutes.
- **Command output the model reads** (`commandOutputKilobytes`) keeps the end of
  a command's output, where its errors and result are. A tool result holds 64 KB
  as it is encoded, where a quote or a line break takes twice its size, so
  output full of them is cut shorter than the number rather than lost. So is
  output that shares its result with notes the person typed while it ran.

### Tools the person blocks

[Blocked tools](settings.md#permissions) covers Octant Harness as it covers the
other agents, by Octant Harness's own tool names. A blocked tool is left out of
every request, and a model that asks for it anyway is told that the person
blocked it and to go on without it. A turn whose model asks for nothing but
blocked tools four times in a row is stopped with that reason. `bash` takes
`diagnostics` and `goal-check` with it, since both run commands, and
`web-search` also keeps a model from a web search of its own. Blocking only
takes away: no switch allows what the thread's access does not. The checks
Octant runs itself to prove a goal are not the model's tool and still run.

### Repository instruction files

A turn on Octant Harness carries the repository's own instruction files, as the
other agents read theirs by themselves. The host reads them as each turn starts,
in checkout and folder threads, their helpers and server Projects. A thread without a
folder has none.

- **Which files.** One in each folder, `AGENTS.md` or else `CLAUDE.md`, from the
  repository's root down to the working folder. Outside a repository, and on a
  server, only the working folder itself. A file or link that leads out of the
  repository, a [protected file](secret-guard.md) and a file that is not text
  are passed over. An `@path` line in a file is sent as it stands and is not
  opened.
- **How much.** At most 32 KB of one file and 64 KB in all, and no more than
  about a quarter of what the turn can carry: a small context window, or the
  24,000 tokens a folder turn is planned to. The turn always names every file
  there is, so the model can read one whose text was cut or left out.
- **When a turn is too large.** Their text gives way last, after the earlier
  conversation and, in folder threads, whatever else a turn can go without, such as person
  and Project memory. On a model it was not cut to, one whose window nothing
  names or the fallback a turn moved to, it gives way first, for the rest of
  that turn.
- **From a server.** The message waits for this read, so a server gets 10
  seconds to answer. One that does not is asked once, and the model is told to
  look for the files itself.
- **Standing.** They are two `repository-instructions` blocks in the system
  prompt, after every other instruction and before the list of tools: one that
  names the files and marks them as written by whoever
  keeps them and not by the person or Octant, then their text. The person's own
  instructions and Octant's come first where they differ, a file nearer the
  working folder comes before one further out, and none of them allows a file, a
  command or an approval.
- **Counted.** The context inspector lists them as Repository instructions, part
  of the workspace context, in folder threads. A checkout thread counts one copy of them, as memory
  files.

### Prices

A model's [price](model-endpoints.md#models) is the person's own, kept on that
endpoint's model. It prices every request on the model, the thread's, its
agents', the Advisor's and every summary's and review's, in the thread and in
[Usage](provider-usage.md). Changed while an answer is on its way, it counts
from the next turn. Without one Octant's own price list applies, and a model it
does not name has no estimate. It is never used to pass a model off as cheaper:
whether a fallback in a model pool costs more is judged by Octant's list alone.

## Native harness

Direct-endpoint providers (`openai-compatible`, `anthropic-compatible`,
`azure-foundry`, and `ollama`) run under the native harness in
`apps/server/src/harness`. An Ollama address is an origin: HTTPS anywhere, as
a hosted Ollama is reached, or plain HTTP on loopback or a private network
(an RFC 1918, link-local, unique-local or overlay-network address, or an mDNS
`.local` name), which Add endpoint marks with a warning that prompts travel
unencrypted; a public address over plain HTTP is refused, and nothing
resolves DNS to decide
([Provider reach Octant no longer narrows](approvals.md#approval-policies); built).
Its transport speaks Ollama's native `/api/chat`. Ollama cuts a
prompt longer than the window it loaded without an error, which can drop the
harness's instructions and tool definitions, so every Ollama request names its
window as `options.num_ctx` and the transport measures the request against
that same number. The probe settles it per model from `/api/show`: the
Modelfile's own `num_ctx` (held to the trained window, which Ollama never
exceeds), else the `<general.architecture>.context_length` Ollama itself reads
the trained window from, held to 32,768 tokens, else 4,096 tokens. The probe
reports that window as the model's context limit in every case, so the planner
and the meter plan against what Ollama actually loads. The cap exists because Ollama
allocates the whole window's KV cache when it loads a model, whatever the
prompt's length: an 8B model needs about 4 GiB of it at 32K and 16 GiB at a
trained 128K, and a model trained for 1M would not load on most Macs. A
Modelfile `num_ctx` is not capped, since it is a deliberate choice and what
Ollama loads anyway. A window set on the model's catalogue entry (the Settings
Context window box) wins and outlives every probe, held to the trained window
the probe also reports as `trainedContextWindow`: Ollama clamps `num_ctx` to
it, so a larger setting would let the planner and the meter count room the
model never loads. When Ollama reports no window, Octant assumes and asks for
4,096 tokens, Ollama's own default on a machine with little GPU memory, rather
than guessing larger.
Verify tools sends the same window, so the check does not make Ollama reload
the model at another size.

- **Loop.** `createNativeHarnessConnection` is the harness's agent loop and
  the `ProviderConnection` every direct-endpoint driver hands out. Each driver
  supplies only a `NativeHarnessTransport` (one request over its wire
  protocol, its size bounds, and what a response teaches the registry); the
  loop owns the conversation. Instructions blocks become the system prompt
  (plus one sorted line per Octant tool on offer), so the prefix stays
  byte-stable. A step's calls go out as `tool-request` events and the turn
  runner executes them through its tool set; once every call is answered the
  results return in one message in call order. Ollama names no call id and
  pairs a result with its call by tool name, so its transport gives each call
  its own id and each result the name of the call it answers. A turn's own
  attachments ride on its user message for that turn's requests only and are
  never journaled, like tool images; only an endpoint whose model takes them
  (an Ollama vision model, or an OpenAI- or Anthropic-style model that reads
  images) is admitted such a turn. A request that outgrows the
  endpoint is shrunk in the request only — older tool results first, then
  whole earlier exchanges behind a note — and refused if the latest message
  alone does not fit. The text of a repository's instruction files gives way
  too ([Repository instruction files](#repository-instruction-files)). On a text, folder or checkout connection, before any whole
  exchange is left out, the loop first compacts: it summarizes the turns before
  the running turn exactly as a checkout connection's `compact` does (below),
  journals the marker, emits `context-compacted` with `trigger: "automatic"`,
  and rebuilds the request from the summary and the turns after it. Every
  session continues its journaled conversation, so every thread
  summarizes the same way: on the session's own endpoint, provider and model,
  with no tools, so a text summary request has no file, shell, or network
  reach. A fresh text or folder session carries the host's planned history,
  which the host already compacted when it dropped any, inside its first
  message; that is the running turn and is never summarized, and a continued
  session whose plan would leave conversation out is rebuilt fresh by the host
  instead, so one overflow is never summarized by both. It sends at most one
  summary request per turn, so a summary that failed is not paid for again on
  every later step, and only on the lead's own model (a fallback model's window
  may differ), and never summarizes the running turn's own prompt or steps,
  even when a steering note opened a later boundary; when there is nothing
  before the running turn, or the summary does not come back, the ladder
  continues as before. The summary's text and reasoning never reach the
  turn's events, but its streaming is forwarded as content-free `liveness`
  (at most once every five seconds), because the turn
  runners interrupt a turn that is silent for its inactivity window and a summary over a long
  session can stream for longer. The summary request's usage joins the turn's total and
  cost (an endpoint retry of it leaves the turn's estimated cost unknown, as
  for any request), and the turn runner journals the compaction as an automatic receipt
  and reports the turn's later usage as `compacted`, the same as a
  first-class runtime's own. Rationale: a cut exchange is gone from the
  model's view with only the note in its place, while a summary keeps the
  task, decisions and open work in view at the cost of one tool-less
  request, so a long session survives an overflow more often than a
  single ladder step lets it. When the ladder still cuts exchanges, the note tells the lead that its task list (and,
  in folder and checkout threads, the files on disk; a text thread has no folder) still
  reflects that work, and the journal keeps the full
  conversation for people, replay, and export. A lead in any thread can also
  read a cut exchange back: it is offered `journal-lookup`, a read-only
  harness read of its own `native-harness-transcript`. The note then names the journal
  message numbers before the first message it kept (`Messages 0 to N`), and
  only numbers already journaled, so it never hands out a handle the model
  cannot fetch; the numbering is the journal's, so a compaction summary
  (requested, restored on resume, or made automatically part-way through the
  running turn) or an earlier cut does not shift it. A lookup takes `from` (and an optional
  `count`, at most 20, and `offset`) and nothing else: it cannot name a thread or a session.
  The host reads the conversation of the session the thread's running turn
  recorded in its own journal (a text thread's newest attempt, which a
  regenerated earlier turn may hold rather than the tail; a folder thread's
  newest turn; a checkout thread's newest `provider-session-ready`), and refuses
  (`journal-unavailable`) when that session is not a harness session of the
  thread's provider in the thread's own binding; a number past the end refuses
  as `journal-message-missing`. A text or folder session the host rebuilt
  because the previous one could not continue (a host compaction, a retry
  or rewind, a regenerated earlier turn, or a model or provider change) is a
  new conversation, so a lookup reads only the one the
  running turn uses; an earlier one stays in the journal for people, replay,
  and export but is not reachable from the tool. Rationale: the rebuilt
  session began from the host's planned history of those turns, and reaching
  an older session would need a handle the call cannot name. A result is bounded (32k
  characters in all, each text or payload at most 8k, less when one message
  carries many) and says the next number when more follows. A longer text or
  payload is clipped with a marker saying how much was left out and where to
  read on, and its message carries `nextOffset`: the same `from` with that
  `offset` returns the next part of message `from`'s text and every payload
  (later messages start at their beginning), so all of a long message,
  such as a rebuilt session's first message carrying the planned history,
  is readable in bounded parts. An offset at or past the end of every text
  and payload of that message refuses as `journal-offset-past-end`. The turn's
  resolved credential values are redacted from it exactly as a fork's copy
  redacts them, plain and JSON-escaped, before a message is split into parts,
  so a value straddling two parts never leaves a piece at a time; nothing but the conversation's own
  messages leaves, so no approval or other journal record rides along. A
  checkout lead is not offered the tool without that secret list; text and folder
  turns resolve no credential values, so theirs is empty. The read is
  `thread-local` in the catalog, so it needs no approval, is allowed in Plan,
  and gives a text thread no file, shell, or network reach. A Side Chat, not
  being a lead, is not offered it. When the endpoint still rejects a request as too large,
  the loop recognises the refusal as a filled context window (OpenAI's
  `context_length_exceeded`, Anthropic's "prompt is too long", or the 400 or
  413 shape from an OpenAI-compatible host). A connection that has not
  yet tried to compact for that request, nor sent a summary request earlier in
  the turn, summarizes earlier turns as above
  and sends the rebuilt request; otherwise, or when that request is refused
  too, the loop shrinks it one further ladder step and sends it once more; a
  refusal after that stands once no instruction file's text is left in the
  request. That step always
  changes the refused request, which may itself have been reduced already: a
  result already omitted or a note already in front is skipped, and when
  nothing is left to leave out the refusal stands. The size estimate
  prefers the input tokens the last call reported over a flat
  four-bytes-per-token guess. A tool call that names no offered tool, reuses a
  call id, or carries arguments that are not JSON is answered with an error
  result instead of failing the turn, so the model can correct itself; the
  arguments the model sent are never replaced by an empty object. A handful of
  such correction steps is the most a turn takes, so a model that will not
  correct itself fails rather than loop; the well-formed calls of that last
  step are answered as not run, so the conversation stays valid for the next
  send. An unknown stream event type is
  ignored and logged, never fatal.
- **Window fill on every request.** Every request a lead sends ends with one
  user message from Octant saying how full the window is: "[Note from Octant,
  not the user: this request fills about 62% of the model's 200K-token window.
  Octant summarizes earlier turns once a request passes 85%.]" The figure is
  the four-characters-a-token estimate the session's compaction point is
  judged by, taken from the request as fitted and after any compaction, so the
  two numbers mean the same arithmetic. The note is added to the copy that is
  sent and never joins the conversation or the journal, so the next request
  carries the same earlier messages and its prefix still matches the cache. It
  is a message of its own because endpoints drop text beside tool results. The
  window is the compaction point's; with the rule off it is the one the
  request-fitting rules settle on (`resolveModelContextWindow` over the
  instance's observed model, read as each request is sent), and the note's
  second sentence becomes "Octant summarizes earlier turns only when a request
  no longer fits.", which is what the loop then does. A model whose window
  nothing names and a turn running on a fallback model get no note, since
  neither has a window Octant can stand behind; `context-remaining` answers as
  before. A summary request carries none, and a request the endpoint's own
  size check would refuse only because of the note goes without it, since a
  body over the limit fails as a configuration error that is never retried or
  compacted. The Anthropic Messages body marks the
  message before a trailing note as well as the note itself, since a cache
  entry ending at the note is never read again. Rationale: the lead was told
  to call `context-remaining` before long work, so it learned how full the
  window was only when it remembered to ask.
- **Endpoint port.** A direct endpoint reaches the harness through the
  provider-sdk harness endpoint port (`@octant/provider-sdk/harness-endpoint`).
  The port defines the request, message, stream-event, response and transport shapes the loop
  consumes (the server's `NativeHarness*` transport names are aliases of them,
  so there is one definition), and a `HarnessEndpointDriver` that keeps its own
  probe, Verify tools, and authentication and supplies a `harnessEndpoint`: an
  `open` that sends one request attempt and an `admitTurn` verdict on a turn's
  input for one of its models. It has no `acquire`: `runOnNativeHarness` turns
  it into a `ProviderDriver` whose connections the host builds with
  `createNativeHarnessConnection`, refusing a connection with no product mode,
  and whose conversations are host-owned (`host-resumable` when the host
  wiring says so: the OpenAI-compatible, Anthropic-compatible, and Azure AI
  Foundry endpoints continue a text or folder follow-up in its session, while
  Ollama stays `host`). Every product caller names a mode; the packaged
  OpenAI-compatible smoke sends its turns as text turns. These drivers once read a
  missing mode as text, and the port refuses it instead because the harness
  scopes its tools by mode. Before the driver's `admitTurn` is
  asked, the host refuses a turn offering tools to a model without a Verify
  tools record on the instance, so a driver's own verdict cannot hand tools
  to an unverified model. The host wraps the transport in its
  retry policy (below), dropping any `retrying` event the driver streams
  itself because retry notices are the host's, registers that retrying
  endpoint in the `NativeHarnessEndpointRegistry` with the driver's
  `admitTurn`, wires lead
  fallback and the shared transcript store, keeps the instance's session
  count, and keeps what each attempt teaches about the model's context window
  ([Context and usage accounting](provider-usage.md#context-and-usage-accounting)).
  `runHarnessEndpointConformance` proves
  an endpoint refuses unverified tools, rejects a cancel as `interrupted`, and
  stops sending after release. Every direct endpoint is on the port: Ollama,
  OpenAI-compatible, Anthropic-compatible, and Azure AI Foundry import nothing
  from the harness or the retry module, keep their credential gate inside
  `open`, and are run with `runOnNativeHarness` (Ollama by the provider
  factory, the other three by the server's provider wiring). The overflow
  wording the wire parsers write and the host reads back lives in its own
  module, apart from the retry policy. Verify tools sends its capability echo
  outside any session, so a session never offers an unverified model even the
  echo.
- **OpenCode Go request identity.** On the official Go OpenAI-compatible
  endpoint, the harness identifies itself with `User-Agent: octant-harness/<host version>`.
  Responses and Chat Completions requests carry the transcript's opaque ID in
  `x-opencode-session`. Tool results, retries, resume and a checkout thread's in-place
  compaction keep that ID. A fork has its own transcript. Text and folder
  threads start a new transcript when they rebuild history after host compaction. Each Verify tools
  check gets a fresh ID shared by all attempts of that check. Listing models
  identifies the client only. The host matches the Go base URL, including
  for an endpoint added by hand. [OpenCode Go client guidelines](https://opencode.ai/docs/console/go/#where-can-i-use-it).
- **Durable conversation.** `JournalNativeHarnessTranscriptStore` journals
  each step as it happens (`native-harness-transcript`, one aggregate per
  session): the user message once the request is known to fit, each reply,
  and each tool call the moment it settles. Sessions therefore report
  `resume: supported` and return a resume cursor, which is how a checkout thread
  continues the same conversation on its next turn. A single-use `start`
  journals nothing and returns no cursor: its conversation lives only as long
  as the session. `start` under an existing id begins a new generation. A resume first closes any call the process
  stopped in the middle of with a journaled interrupted result that says
  whether the tool only reads (`replay: "safe"`, call it again) or may have
  taken effect (`replay: "unsafe"`, check before repeating); nothing is
  silently re-run. A cancel (`interrupt`) ends only the turn in flight: the
  session and its conversation stay live, so the next `send` continues it
  without a resume or a journal rebuild, and a cancel during a tool step first
  closes the calls its runner never answered with the same interrupted results
  a resume would write. Only `stop` or connection teardown releases the session.
  Opening an endpoint belongs to the pending start or resume: if that operation
  is cancelled or its connection closes before opening finishes, the late
  endpoint is released without admitting a session or changing its transcript.
  It cannot restore an active-session count after cleanup. Text and folder
  threads continue the same way: a new message resumes the previous turn's session
  from its cursor, whether the process restarted in between or the turn was
  cancelled (each text or folder turn stops its live session when it ends, and
  the next one resumes it from the journal), and the host rebuilds the history
  in a fresh session only when the session cannot be taken up as it stands
  (see "Text and folder handoff").
- **Forks.** A checkout fork on a harness model starts its first session from a
  copy of the source's transcript through the fork point
  (`seedCodeForkHarnessSession`), resumed like any other: the lead keeps its
  own messages, tool calls, and results instead of a text summary. A turn
  begins with the one user message `send` journals for it, and the copy is cut
  at the turn after the named one; the copy refuses — and the fork reads the
  journaled text handoff instead (see "Fork handoff (checkout threads)") — unless the
  copy's binding is the fork's provider instance and model, the turn is
  still admitted, and the transcript holds exactly the turns the
  source ran on that session, the named turn finished, and its last step
  settled. Copied paths under the source's checkout are rewritten to the
  fork's worktree, and the secret values the fork's turn resolved are
  replaced with `[REDACTED]`. The copy's `opened` event names its source
  session and how many turns it inherited, so a fork of a fork counts its own
  turns correctly and the ancestry survives replay. The source's transcript is
  never touched. App state is not copied: a fork starts with no goal, plan,
  task list, steering notes, questions, or remembered approvals, because each
  of those is keyed to the thread that owns it, and it never inherits running
  state or access.
- **Task list.** `todo-write` replaces the lead's own task list, which is not
  a thread plan. It is journaled on the harness session as a
  `native-harness-tasks-replaced` frame (a list rewritten unchanged adds
  none), rebuilt on replay, and carried in the session view as `tasks`, so
  the web card, the phone's Agents pane, and the terminal show each item as pending,
  in progress, or done in every thread. Each accepted list is also reported as
  task events, so the thread's Tasks panel shows it as it shows any runtime's
  checklist ([Agent task display](thread-view.md#agent-task-display)). It never proposes, revises, or advances
  a thread plan and raises no plan review, because the plan's approval policy
  guards what a person has agreed to run and a lead's working notes would
  otherwise be refused at their first step. The person-approved plan and its
  policy are unchanged, and the two lists stay separate.
- **Tools.** `createNativeHarnessTools` composes the nine working tools and
  the harness reads as one `AppManagedToolSet`, trimmed by mode through the
  closed tool catalog (`harness-*` capability ids). `web-fetch` and
  `web-search` are offered only where the host has them (`web-search` needs a
  web search backend the data policy leaves eligible). A text thread gets them only while its
  research is on, because research is its grant to reach the web; folder and checkout threads need no such grant, and a child gets them only with network authority.
  `web-search` is Octant's one search definition, the one a text thread on
  any other provider is offered too ([Web search](web-search-backends.md#web-search)), so a harness
  text thread carries it once.
  `context-remaining` and `second-opinion` are offered to the lead in every thread and reach no file, shell, or network of the thread: `context-remaining`
  reads the thread's own capacity snapshot, and `second-opinion` sends only
  the lead's written question to the `advisor` slot's model as a one-shot,
  tool-less request, so it answers nothing while that slot is empty. Under
  Strict below Full access, a thread that has taken in outside content cannot
  send it (`second-opinion-tainted`), the rule `octant_agents` delegation
  follows; at Full access and outside Strict, outside content does not refuse
  it. A child is offered neither.
  The harness has no child-run tool of its own: a lead delegates through
  `octant_agents`, which each binding adds beside the harness set as it does for
  every runtime (see the AgentRun rules above).
  A tool that was not offered refuses as `tool-unavailable` if the model calls
  it anyway. Every call decodes its
  arguments, wraps a `ToolActionRequest` under the thread's current authority,
  and passes `ToolCallAuthorityService.authorize` before any port runs. The
  thread's authority comes from the same resolver the browser tools use, in every thread: a text thread holds it with or without a Project; a folder or checkout
  thread holds it only on its Project's current binding. When none resolves,
  every call refuses as `tool-authority-stale` with a message the model
  relays to the person; nothing renews it except the thread becoming usable
  again. Files go through `NativeHarnessFileSystem` (confined to the root, symlinks
  resolved, edits require a prior read). One `edit` call may carry up to 20
  replacements in `edits`, across one or more files, beside the single
  `path`/`oldText`/`newText` form. It is one call: one authority decision,
  one approval whose summary gives the file count and then names every file
  up to the summary's 240-character bound (the Watcher and the Judge read
  every path), and Plan refuses it whole. It is all or nothing: every
  replacement is checked against its file's read, its file's state since
  that read, the secret guard, and the text the earlier replacements in the
  same file leave, before any file is written; a refusal names the
  replacement by index and changes nothing. A write that fails after those
  checks puts back the files the call had written and lists any it could
  not. Per-file approvals were rejected: a person would answer one call
  several times, and a denial halfway would leave a partial change.
  `read` recognizes a PNG, JPEG, GIF,
  or WebP image, a Word, PowerPoint, or Excel file, and a PDF by its bytes,
  whatever the file is named (the preview's sniffer reads the OOXML container's
  declared parts). A Word document reads as its paragraphs, a presentation as
  its slides in order and a PDF as its pages, each after a `--- Slide N ---` or
  `--- Page N ---` line, and a workbook as each sheet's rows, tab-separated,
  after `--- Sheet: Name ---`; the text comes from the preview's own bounded
  parsers, pages with `offset` and `limit` like any file, and carries
  `extractedFrom` and, when a parser stopped at one of its limits, a
  `parserNote` saying so. The text is built piece by piece against one budget
  of 4 MiB per file (`MAX_EXTRACTED_TEXT_BYTES`) and stops there with the same
  note: the parsers bound each part, not what the parts add up to, and a
  workbook whose cells all name one large shared string would otherwise
  expand to hundreds of megabytes before any paging. Extracted text is not the file's bytes, so such a
  read never counts as the read an `edit` needs, and an edit of the file
  refuses as `not-read-first`. Any other file whose first 4,096 bytes hold a
  NUL or are not UTF-8 (an archive, an old `.doc`, `.xls`, or `.ppt`, audio,
  video, an executable) refuses as `binary-file`, naming what a read opens,
  and a recognized file its parser cannot read as `document-unreadable`. An
  image of at most 1,572,864 bytes (the most one tool image carries once
  base64-encoded) goes to the model beside a result that names only its path,
  type, and size, and only when the provider reports that the session's model
  takes image input; otherwise the read refuses as `image-input-unsupported`,
  and a larger image as `file-too-large` naming the limit. Once every
  result of a step is in, the loop checks the request they go in (the step's
  results are the one message fitting never trims) on every endpoint the turn
  may use; while it does not fit, it refuses the largest image answer as
  `image-too-large-for-endpoint`, with its image left out, so the turn goes on
  instead of failing on the endpoint's request size limit. A step that does not
  fit even without images fails as before. An answer with images is journaled
  only after that check, so the journal holds what the model was sent. Like the text a read
  returns, the image is local and does not taint the thread, and its pixels are
  never journaled. `bash` writes the command to a
  script in its own subdirectory of `harness/scripts` and runs it through the
  same confined owned-process-group port as repository tests (Seatbelt on
  macOS, the bubblewrap sandbox on Linux), so a timeout or cancel ends the
  whole tree. That port refuses a shell as a test command's `argv[0]`, so a
  test argv stays literal; the harness's only way to a shell is its separate
  script entry point, which the two harness ports alone enable and which runs
  exactly `/bin/sh` with one regular-file script. The script directory lies
  outside every root a confined launch may write, and each launch may read
  only its own script's subdirectory, so no command can swap the script
  another thread is about to run; web fetches
  refuse private destinations, and connect through a `lookup` that checks
  every address the name resolves to at the moment the socket opens, so a
  name cannot pass the check and then resolve somewhere private.
- **Reviewed workflow commands.** On macOS and Linux a
  [workflow command](workflows.md#reviewing-commands) uses this same shell
  and process group without a model turn. The host resolves the Project or
  the run's own checkout step's checkout and checks the canonical folder, directory
  identities, access, declared environment and network policy again at spawn.
  A script can supply values for reviewed names. The shell text always comes
  from the enabled revision.

  Auto uses the confined process port. Full access follows the person's
  existing sandbox and Strict choices. The same shell configuration supplies
  registered server access and configured cloud credentials at that level.
  A missing broker, invalid scope or failed confinement never selects a more
  permissive shell. A proxied launch uses the Project's rules and any rules
  of its checkout thread. A [single-use approval](approvals.md) can authorize
  only the listed destinations for this operation. Revocation still applies.
  The Project's egress journal holds the audit, and the workflow records
  receipt of outside bytes before any result becomes visible. A missing
  summary withholds the result. Local output and open-network `allow` add
  no mark.

  The process receipt identifies the operation. Queueing for host resources
  does not spend the command timeout, which starts at spawn. The process
  port combines stdout and stderr in arrival order for redaction, then the
  workflow keeps the newest 16 KiB of JSON-encoded output, including quotes
  and escapes. This bounds replay and keeps the result within the journal
  and worker message limits. An uncertain cleanup is reported with the result.

- **Egress and hostile content.** Inference and tool egress are separate
  paths. A direct-endpoint request goes from the server process to the
  configured base URL only, carries the credential, and refuses any redirect
  without following it. The stored key belongs to the base URL it was entered
  for: changing an OpenAI-compatible, Anthropic-compatible, or Azure AI Foundry
  endpoint's base URL deletes its stored key before the change is journaled,
  and refuses the change if the key cannot be deleted, so the person enters a
  key again for the new server. Changing only other settings keeps the key.
  An Azure AI Foundry credential is also bound to how it signs in: switching
  between an API key and a directory sign-in, or changing a sign-in's tenant
  or client, deletes the stored key or pointer (and forgets the sign-in's
  broker grant) the same way, so a pointer is never sent as a key nor a key
  read as a pointer, and the key path refuses a stored value that reads as a
  directory pointer. A gateway's organization sign-in is bound the same way to
  its client and scope; its issuer cannot change at all, and a gateway never
  switches between a key and an organization sign-in after it is created.
  `web-fetch` sends no credential and no model-chosen header, method, or body
  (its arguments are a URL and a size), so a public
  inference host sees an anonymous GET and a local one (Ollama, LM Studio) is a
  private destination it refuses. Private means loopback, unspecified, RFC 1918,
  CGNAT, link-local (including cloud metadata), multicast, and reserved IPv4,
  plus the IETF protocol assignments `192.0.0.0/24`, the 6to4 and 6a44 relay
  anycast block `192.88.99.0/24`, benchmarking `198.18.0.0/15`, and the three
  documentation blocks; in IPv6 all of `::/64`
  other than IPv4-mapped, `100::/64` and `100:0:0:1::/64`, the IETF protocol
  assignments `2001::/23` other than Teredo, documentation `2001:db8::/32`
  and `3fff::/20`, segment-routing `5f00::/16`, unique-local, link-local
  `fe80::/10`, site-local, and multicast. That is every block the IANA
  special-purpose registries mark not globally reachable; the two IETF
  protocol-assignment blocks and the relay anycast block are refused whole,
  including their reachable anycast addresses, which answer from the nearest
  server. An IPv6 address is
  judged by its value rather than its spelling, and mapped, NAT64
  (`64:ff9b::/96`), 6to4, and Teredo (server and client) addresses by the IPv4
  address they carry. Every redirect hop is checked
  again, and a scheme other than `http`/`https`, credentials in the URL, or a
  sixth redirect refuses. A harness child without network authority is offered
  no web tool, and its `bash` runs on a shell whose Seatbelt profile has no
  network rule and its own writable work directory, so it shares no writable
  state with a networked command; the lead and a child with network
  authority use the ordinary one. The tool process environment carries only `PATH`, `HOME`, the temporary
  and locale variables, and what the harness sets, never a provider
  credential. Only a harness tool result that brings in outside content taints
  the thread: `web-fetch` and `web-search`. A finished child's reply taints
  its parent only when the child itself was tainted (maintainer request,
  2026-11-12, scoped to Strict 2026-11-22; built for a reply `wait` hands
  back under Strict, `recordWaitedResultIngestion`; outside Strict, and for a
  delivered reply, every child reply taints its parent),
  however it arrives (it may relay what the child fetched): handed
  back by an `octant_agents` `wait`, which records the mark before it returns
  the reply, or delivered as a new turn, journaled before the turn is
  admitted; a reply whose taint cannot be recorded stays owed. Local `read`, `grep`, `glob`, `bash`,
  `edit`, `write`, `goal-check`, and `diagnostics` results do not, so local work keeps its
  ordinary approvals; the catalog's `resultTaintsThread` marks each tool and
  `nativeHarnessResultTaintsThread` decides, failing closed for a name it does
  not know. A command under OS-level `allow` egress (Full access, or a host
  composed without the proxied shell) keeps today's posture and
  its output does not taint: the host cannot see what such a command received,
  so this is a stated exception to the thread-taint rule, recorded in the
  [threat model](../security/security-architecture-threat-model.md), and standing
  approvals stay active after it. Under the `proxied` level
  a launch taints when it received bytes from an outside host, as the
  [egress rules](network-egress.md#harness-tool-egress-rules) describe. Once tainted, `bash`, `edit`,
  `write`, `goal-check`, `diagnostics` (each command, as a `bash` call), and `web-fetch` need a person's confirmation for every
  call below Full access, and refuse when no approval surface exists;
  `web-fetch` is included because a GET can carry data out in its URL. That
  confirmation is single-use: a remembered "always" approval stops covering
  its class the moment the thread is tainted, and an "always" answered then
  covers only that call, so surfaces offer no "for this session" choice
  (`singleUse` on the approval, which then also names the sources that marked
  the thread; [Persistence](../architecture.md#persistence), Untrusted-content taint). A person's clear ends this until the next
  result that taints ([Persistence](../architecture.md#persistence), Clearing taint).
  `web-search` does not ask under taint: it
  reaches only the search endpoint the person configured, so under Strict the
  tool-call policy instead refuses a tainted thread's query that looks like it
  carries data, before any request leaves, at every level below Full access;
  outside Strict the query goes and the mark stays (maintainer decision,
  2026-11-21; `resolveToolCall` reads the thread's Strict value, and a caller
  that cannot say reads as Strict). Under Strict it is a
  guard, not a privacy rule, so the person lowers it with the
  outside-content gate above: choosing Full access for a thread, or for a
  Project's new threads, in folder and checkout threads alike, turns the refusal off and
  leaves the mark recorded, and choosing a lower level turns it back on
  (built: `resolveToolCall` skips it where `outsideContentRecordedOnly`
  holds). It refuses with a named
  reason such as `search-query-refused-under-taint: contains a URL`. The
  patterns that count as carrying data (length, URLs, email addresses, hex
  runs, escaped bytes, base64, and high-entropy tokens) are specified in
  [Search queries on a tainted thread](search-query-taint.md). `searchQueryRefusalUnderTaint` in
  `packages/domain/src/untrustedContentPolicy.ts` decides; untainted threads
  are unchanged. Residual risk: a short plain-word query can still carry a few
  words, but only to the endpoint the person chose. Revisit if a default
  hosted third-party search provider ships. A tool the thread was not offered
  refuses as `tool-unavailable` without reaching policy or a person. A harness
  `bash`, `goal-check`, or `diagnostics` command on an approval-gated or
  auto-accept-edits folder or checkout thread runs on the `proxied` OS level: the OS
  rules deny it direct egress and
  open only its launch's loopback proxy, its environment names that proxy, and
  the host proxy decides each outside connection by the thread's and Project's
  per-host rules, with expiry and learn-mode proposals a person confirms. A
  launch whose proxy or start record is missing never runs its command. Full
  access keeps `allow`, and Plan, text threads, and a child without network
  authority keep `none`. [Harness tool egress rules](network-egress.md#harness-tool-egress-rules)
  owns the design. `nativeHarnessEgress.hostile.test.ts` holds the
  adversarial proofs, including its `commands on proxied network` probes under
  real Seatbelt or `bwrap`; `nativeHarnessShell.test.ts` runs the `none` and
  `allow` shells under real Seatbelt and shows only the networked one reaching
  a loopback listener.
- **Tool verification.** A routine Check connection runs no generating
  request, so an OpenAI-compatible, Anthropic-compatible, or Azure AI Foundry
  endpoint offers a model Octant's tools only after a person proved that model
  calls one. The `verify-model-tools` command sends one forced
  `octant_capability_echo` request through the same sender a turn uses, for one
  model; an Anthropic-compatible endpoint sends it in its own wire shape, with
  `tool_choice` `any`. GPT-6 Luna requests offering function tools through
  Chat Completions set `reasoning_effort` to `none`, the mode that endpoint
  supports for function calls. This applies to both Verify tools and ordinary
  tool turns; plain-text Luna requests and other models keep their defaults.
  Ollama has no forced tool choice: its check first reads
  the model's `/api/show` capability list, answers "unsupported" without a
  generating request for a model that does not list `tools` (Ollama itself
  refuses tools to such a model), and otherwise sends one local `/api/chat`
  request asking for the echo call. A model that calls the tool joins
  `verifiedToolModelIds` on the observed state, which the journal persists with
  the catalog and a configuration change clears; a model that answers in text
  leaves it out, and a transport failure (authentication, timeout) is reported
  rather than recorded as "unsupported". Only this host-run command writes the
  record: the provider runtime registry keeps it apart from each observation and
  drops any `verifiedToolModelIds` a driver's probe or observation reports, so
  a driver that misreports cannot widen tool admission, and the registry view a
  driver is given has no writer for it. An "unsupported" result also removes the
  model from the persisted record when the current observation is a failed check
  with no catalog to persist, or was cleared during the run, so the next
  successful check cannot restore it. A probe or a text turn after a restart
  restores the record from a catalog that no configuration change invalidated.
  Admission, the AgentRun transport check, the harness endpoint port, and the
  text preflight read that set per model, so verifying one model
  never offers tools to its siblings; an unverified model is admitted with no
  tool, the echo included, since Verify tools sends it outside any session. A
  tool call in a real turn widens nothing either:
  the provider-level `appManagedTools` flag of an OpenAI-compatible,
  Anthropic-compatible, Foundry, or Ollama profile stays "unsupported", because a tool
  call proves only the model that made it. The command accepts only the models
  the endpoint lists or the profile configures, and only a Foundry profile's
  configured deployments, because its catalogue lists base models that are not
  deployments. The model picker marks an unverified model "No tools" with a "Verify
  tools" action (in text threads, on the selected model), and Settings → Orchestration says the same for a slot's chosen model. The host also runs the
  verification by itself the first time a model is used, because it is a
  capability probe, not a grant; the manual action stays (maintainer request,
  2026-11-12). `verifyModelToolsOnFirstUse` on the provider service is that
  run: the same host-run check, writing the same record, called once where a
  use starts (a text thread send, a checkout provider turn's start, and a folder thread's
  model selection, which is where a folder thread first needs the tools). An endpoint
  the host has not looked at since it started has its connection checked
  first. It never fails the use: a model that does not call the test tool, or
  a run that fails or is interrupted, leaves the model unverified, so the
  turn runs without tools (and a folder thread refuses the selection) exactly as for an
  unverified model. Uses that arrive together share one request. A run that
  did not finish is tried again at the next use. A model that answered
  without calling the tool is not asked again by the host until its
  endpoint's configuration changes, the host restarts, or a person presses
  Verify tools: asking on every use would bill a request per turn for an
  answer that does not change. The last run that left a model without tools
  is reported with the runtime as `toolChecks` (model, `unsupported` or
  `failed`, the reason, the time), kept in host memory, and the endpoint's
  model row shows it beside "No tools · Verify tools"; it grants and
  withholds nothing, since admission reads the verified set alone. The check
  is one request holding the echo tool and a two-word prompt. The endpoint
  may bill it, and spend ceilings do not count it, as they never counted the
  button's: a ceiling sums the usage turns record, and this request belongs
  to no turn. It is bounded by the rule above, at most one per model until
  something changes, or one per use start while the endpoint keeps failing.
- **Goals.** A thread goal may carry up to twelve acceptance criteria
  (`ThreadGoalCriterion`), each with an optional check command; one without a
  command is confirmed by a person. `NativeHarnessTurnObserver` puts an open
  goal — objective, each criterion's status, budget left — in front of every
  harness turn as per-turn content after the stable instructions. The `goal`
  tool reads it and lets the lead write criteria once, only while the goal has
  none; a person revises them afterwards. `goal-check` (checkout threads, policed exactly
  as `bash`, approval naming the command) runs a criterion's own check — the
  command comes from the goal, never the call, is at most 200 characters so
  the approval shows it whole, and is fixed when approval is asked; a check
  changed while the approval was open runs nothing — and records the observed
  outcome with `record-thread-goal-check` as `test` evidence, met only on a
  zero exit. For an open checkout goal a later file change on that thread makes
  earlier automated passes unmet again. The last result stays visible and a
  person's confirmation stands. The host uses the same journal signals as
  [finished receipts](thread-lifecycle.md), including successful editing tools,
  completed editor saves and file restores. A turn's final changed-files
  summary can cover edits made before its checks, so it spares passes carrying
  that turn's ID. A direct edit counts even in the same turn. A pass cannot
  cover changes recorded while its command ran.
  The lead reruns each unmet check through ordinary `goal-check` admission
  and approval. Reading or replaying the goal runs nothing. Replay compares
  each pass's original journal position with later edits. A confirmation or
  revision that carries the same evidence forward cannot renew it. Older evidence
  without a turn ID still loads and completed goals stay complete.
  The last passing check completes a checkout goal only if every criterion
  still holds. A model saying it is done completes nothing. This rule
  applies with Strict off under the [hard lines](../architecture.md#hard-lines)
  because a stale check cannot prove the current files. A window may confirm
  a criterion without a command but cannot report a command's result. A goal loop
  treats a goal with criteria as complete only when all are met, and a round
  whose own checks completed the goal takes no further spend. Every surface
  reads the same goal from the journal-backed goal routes and lists each
  criterion with its check, its latest evidence, and its state: the folder thread
  Goal panel, a read-only Goal row in a checkout thread's Environment that appears
  once a goal exists, the phone's Goal sheet, which follows the same split
  ([Mobile maturity](mobile-maturity.md#goals-and-side-chat)), and `/goal` in
  the terminal. The ledger is a view; it adds no write path and no authority.
  The goal and loop routes serve only the host's own person, at a window or on
  a device they paired at Full (maintainer request, 2026-12-26).
- **Diagnostics.** `diagnostics` (checkout threads only; not offered in Plan) runs the
  checkout's typecheck, lint, or both (`which`, both when omitted) and returns
  the problems as `file`, `line`, `column`, `severity`, `message`, and an
  optional `code`. Without an explicit `command` it reads the `scripts` of the
  `package.json` at the checkout root: `typecheck` and `lint` by name, and
  `check` only when neither requested script exists, run with the package
  manager its lockfile names (`bun.lock` or `bun.lockb`, then
  `pnpm-lock.yaml`, `yarn.lock`, `package-lock.json`; npm when there is
  none). With nothing found it refuses (`no-diagnostics-command`) and tells the
  lead to pass the command. Each command is authorized, approved, and run as
  its own `bash` call on the same shell port, so it has exactly the shell's
  confinement, egress, approval class, taint confirmation, and Plan refusal;
  the tool's own catalog entry decides only where it is offered. It reads tsc
  output (`file(line,col): error TS…` and `file:line:col - error`), the
  `file:line:col: message` lines unix and gnu reporters print (ESLint,
  oxlint), Biome's diagnostic headers, and ESLint's default listing; `files`
  narrows the returned problems, not what is checked. A turbo or pnpm runner
  prefix names the problem's `package`; multi-line listings are followed per
  package, so interleaved output stays apart. A package-relative path is made
  checkout-relative by reading the root `package.json` `workspaces` and
  `pnpm-workspace.yaml` `packages` (folders or `dir/*` patterns, at most 200
  folders) and each folder's `package.json` `name`; a package it cannot place
  keeps its own path, marked `packageRelative`, and `files` matches it only
  exactly. Only a relative path under a prefix is placed; an absolute one is
  never joined under a package folder. Placed paths and `files` entries are
  compared normalized (`./a//b/` and `a/x/../b` are `a/b`, an absolute path
  inside the checkout is made relative, `.` or the checkout's own path is the
  whole checkout); a path outside the checkout keeps its raw form and matches
  only exactly. These reads never count as the model's read before an edit. The list is capped at
  100 problems and the whole serialized result at three quarters of
  `MAX_PROVIDER_TOOL_RESULT_BYTES` (messages clipped to 500 characters,
  echoed commands to 256, then only whole problems that fit), with a note
  saying how many were left out and to narrow with `files`. `clean` holds only when every
  command that ran exited zero and printed no problem; a run that exits
  non-zero with nothing parsed carries its output tail and a note that it is
  not clean, a run whose output the shell cut (local or server shell) is
  marked `outputTruncated`, noted, and never clean, and a requested script
  that was missing is named.
- **Routing.** `NativeHarnessRoutingStore` journals a host default and
  Project overrides of slot tables; `resolveNativeHarnessRoute` in
  `@octant/domain` is the pure resolver; `NativeHarnessRouter` adds cooldowns
  and a per-slot circuit breaker. Child runs take their model from the role's
  slot through `admitAgentRunControlRequest`, the one path that starts a
  subagent. The built-in slots include `quick` and `deep` beside the earlier
  seven, and a slot may carry two person-set flags, `askBeforeUsing` (absent
  means off) and `continueOnFallback` (absent means on). The resolver honors
  both: it does not route into an ask-first role without the person's yes
  (`approval-required`), and with `continueOnFallback` off it stops at the
  role's main model (`fallback-disabled`). A coordinator worker's start reads
  `askBeforeUsing` (an ask-first role turns the start into a proposal), and a
  running coordinator worker reads `continueOnFallback` (it carries on with the
  role's next model when its own stops). A Project override is per role: a slot it lists replaces Settings'
  for that role and an unlisted role uses Settings, still only with models
  Settings lists for that role (`not-a-subset`). A local window or a device
  acting as the host's person at Full access can read and change host roles
  through `GET` and `PUT /api/native-harness/routing`. The receiving host
  checks the version and records the device on a remote change. Project
  overrides and the Sees images check stay on that host's own windows.
  A slot's candidates may name a
  model of any enabled provider, since coordinator workers run as ordinary checkout
  threads and a helper runs on its own provider's runtime. The router routes
  two kinds of call. For a model call the harness makes itself (the Advisor's
  review and second opinion, and a harness thread carrying on with Builder once
  its own model stopped) it skips a candidate its own runtime cannot run (not
  a harness endpoint) with the rejection reason `not-harness-runnable`,
  journaled with the route decision, and never runs it in the harness. For a
  helper started with no named model, the delegation tells the router that the
  candidate runs on its own provider's runtime (`ownRuntime` on `resolve`) and
  judges each candidate as a named target is judged, so a model of any enabled
  provider may run the helper and that reason never applies
  ([Model endpoints: Model roles](model-endpoints.md#model-roles)). Cooldowns,
  the slot's breaker and the two flags apply to both. Where model roles do not
  route a thread's helper (a thread a person started, under the default of
  **Agents in threads you start** or under the thread's own choice of its
  model), the delegation asks for the thread's own
  model alone (`parentOnly` on `resolve`): no role is walked and no role's
  breaker or flags are read, the model is judged the same way with its own
  cooldown, and the decision is `inherited-parent` or a refusal with its
  reason. One model the person picked for a thread's agents is started as a
  named target is and never reaches the router. Sees images and
  Repository lessons use the pure resolver with their own facts. Suggested
  roles are the pure `suggestModelRoles` in `@octant/domain`, previewed and saved
  only by a person through the same versioned command. The lead is the exception: it runs on the model its thread chose,
  and the `default` slot decides only where it continues once that model has
  failed (below).
- **Endpoint failures.** Every direct-endpoint request goes through
  `sendWithEndpointRetry`, one policy for every wire protocol, which the host
  applies around each endpoint driver's single attempt. Retryable are
  HTTP 408, 429, 500, 502, 503, 504, and 529 (classified `unavailable` or
  `rate-limited`, with a provider's `Retry-After` carried on the failure), a
  refused or reset connection, an idle stream, a stream that closes before its
  terminal event, and a completion with no text and no tool call. A request goes
  out as many times as [the person allows](#limits), five unless they chose
  otherwise, waiting 0.5 s doubling to 10 s with about a tenth of
  jitter; `Retry-After` replaces the wait, capped at a minute. A request is
  retried only while nothing of it has streamed (text or reasoning); tool calls
  reach the loop only with the settled response, so they never count as output.
  Each retry is a `retrying` runtime event emitted before its wait. The thread's
  working indicator, on the phone as on the desktop, and the terminal footer show
  "Provider busy, retrying 2/5 in 4 s" and count the wait down, in ordinary
  text rather than a warning, until the next text, reasoning, or tool call
  arrives or the turn settles; a failed or cancelled attempt keeps no retry line. The turn's
  detail counts those same events. The same line shows a provider runtime's own
  retries when its adapter reads them from the runtime's protocol
  ([Claude Code](runtime-claude.md)); Octant adds no retry or
  retry budget of its own to those turns. What a
  failed attempt billed is added to the usage of the attempts after it. A
  cancel ends a wait at once and stays `interrupted`. How long an endpoint may
  send nothing is the person's [Wait for a silent model](#limits),
  120 s unless they chose otherwise. A spent allowance (`usageLimit` other than `temporary`), a
  rejected credential, and a malformed event are never retried. A refusal that names a
  filled context window (OpenAI's `context_length_exceeded`, Anthropic's
  "prompt is too long", or a 400 or 413 shape) is classified as context
  overflow, which the retry policy never sends again as-is: the loop
  compacts or shrinks the request and retries it (above). Transports reject with
  the typed `ProviderFailure` (`runProviderEffect`), not the Effect runtime's
  wrapper, because the category is what these rules decide on.
- **Lead fallback.** When a request's retries are spent, the loop asks its
  `NativeHarnessLeadFallback` once per model it has not yet run on this turn.
  `NativeHarnessLeadFallbackService` reports the failure to
  `NativeHarnessRouter.reportFailure` (the model sits out its cooldown and the
  slot's breaker counts it), resolves the `lead` job again under the running
  turn's Project (a Project's table may only narrow the host's; turns of
  different Projects that would pick different models get no fallback), journals
  that decision on the thread's harness session, and opens the next model's
  endpoint through the `NativeHarnessEndpointRegistry`, filled for every
  direct endpoint as its driver is built (by the host for a driver on the
  endpoint port). The target may belong to another provider
  instance; it must be a harness endpoint and must admit the turn's input, or
  the fallback is refused. The turn continues on it for its remaining steps and
  the next turn starts on the thread's own model. With no other ready model the
  turn fails with the endpoint's own failure and the typed refusal (`slot-empty`,
  `no-eligible-candidate`, `circuit-open`, `no-other-model`, `not-routed`,
  `refused`) in its message and, for the first three, in the journaled
  `unroutable` decision. A failure that was not retried, or that happened after
  output streamed, never moves the turn.
- **Session.** `NativeHarnessSessionStore` journals one session per thread.
  Turn start and settlement are recorded for every provider so a crash or host
  restart can expose [conversation recovery](workspace.md#continuing-after-a-restart).
  The same server admission holds a recovered session until a person resumes it,
  or until the host lifts it to continue a turn a restart cut off (checkout restart
  recovery, on by default): a turn whose last effect is uncertain still waits
  for the person (maintainer request, 2026-11-12);
  recording lifecycle facts does not enable harness tools, routing, or advisor
  calls for another provider. The store also keeps routing decisions, turn records, context reductions, advisor interventions,
  the steering notes a person typed (queued, handed to the lead inside a tool
  result, dropped at the turn's end — so a restart keeps an undelivered one).
  A result takes the oldest notes it has room for, and the others stay queued.
  A client mints each note's id, and a queue of an id among the thread's
  last 64 notes — even one delivered or taken since — lands nothing new, so a
  retried steer is not a second note. Notes left when the turn ends become
  the next prompt through `take`, which removes every queued note and returns
  them to exactly one caller, so two clients watching the same turn end
  cannot both send them. A person redirects running work only through these
  ordered notes and through goal revisions checked against the goal's
  version (a stale one is refused, never merged); Side Chat is a separate
  read-only text thread and can do neither. The terminal and the web queue notes
  through the same `steering` route: the web shows its note input beside
  the composer in every thread, only while a turn runs (a note reaches the lead inside a tool result,
  so between turns the composer sends an ordinary message), mints each note's
  id once per send so a retry lands once, and labels a queued note the lead
  never reached as not reached, with a way to discard them. After a turn
  settles, the web takes unreached notes and enqueues their text, in order,
  as the next ordinary message in that thread. It leaves the composer
  draft and attachment selections alone. Paused, approval-waiting,
  budget-limited and recovery-required sessions do not auto-continue, and a
  paused or held message queue must be resumed first. The queue rechecks the
  current thread authority before dispatch. An explicit enqueue refusal
  retains the claimed notes in the window for an explicit retry with a fresh
  queue version and request id but the same message id and payload. It does
  not requeue taken note ids: the host remembers them for deduplication.
  An unknown enqueue response is retried only with its original command.
  `take` itself is destructive and has no idempotent receipt: if its response
  is lost, the web retains the displayed text with an ownership-unknown
  notice, never requeues that unclaimed snapshot automatically. This is not
  a crash-atomic transfer; a reload can lose a client-held uncertain claim. The
  terminal likewise retains confirmed-taken text locally when its next prompt
  reports a refusal, scoped to its originating thread. It never requeues
  consumed note ids. Its prompt ports also report server errors as refusals,
  so the terminal does not infer non-submission from that result: it preserves
  the error and asks the person to inspect the conversation and queue before
  manually copying and resending. A lost take response retains the displayed
  snapshot with an ownership-unknown warning, never sends it automatically.
  `/notes copy` copies retained text; `/notes discard` removes only the local
  recovery copy. Closing the terminal loses this copy. Retained notes do not
  replace the composer draft or hide pending approvals.
  The route allows exactly the
  windows and paired devices that may already answer the thread's questions,
  and the web adds no authority to it. A turn's start is journaled
  (`native-harness-turn-started`) and closed by its completed record or a
  `native-harness-turn-settled` frame, which every binding's turn path writes
  however the turn ended. A checkout turn a clean shutdown cut off before it
  journaled its end writes neither: it stays open, as a crash leaves it, so
  the next start reads the session the same way whenever the stop landed.
  A person's pause drains: the running turn and the
  helpers it started finish, while the next turn, a new delegation, and the
  thread's goal loop are refused or paused. Replay keeps whatever status the
  journal last set — a completed turn never clears a pause. A session whose
  replayed journal still holds an open turn or a pending approval or
  question is `recovery-required` after a restart: it admits nothing, and
  only a resume clears it, after the host checks the lead's provider instance
  is present and enabled, a checkout thread's checkout has been confirmed
  available since the restart (a restart leaves every checkout waiting until a
  window's bootstrap revalidates it), and a folder Project's folder still exists
  at the path it was bound to (`not-ready` names what is missing). That resume journals the lost turn as
  `lost-in-restart` and the dead approvals and questions as expired, so the
  next restart does not raise the recovery again. For a checkout thread whose turn
  the restart cut off, the host performs that resume itself, with the same
  checks, after revalidating checkouts as a window's bootstrap would, and then
  continues the turn (see checkout restart recovery under Persistence); a blocked
  resume holds the thread for its person. Also journaled:
  the questions a lead asked with how each was
  settled, and — on each turn record — the last calls the lead made (tool,
  what it asked for, ok/refused/failed, duration), noted live on the session
  while the turn runs and journaled with the record when it ends. `NativeHarnessQuestionStore` blocks an `ask-user` call until an
  answer arrives from any surface (`POST /api/native-harness/sessions/:thread/questions`,
  or the checkout thread's own inline question path), or until the turn is
  interrupted. A text thread parks the question on its own live attempt. A text, folder or checkout lead can receive up to four files with
  [written answers](workspace.md#inline-questionnaires). UTF-8 text is
  limited to 32 KiB per file. Image-capable leads can also receive PNG,
  JPEG, GIF or WebP up to 1,500,000 bytes each. The host checks type and
  scope, strips image metadata and redacts text. The waiting tool receives
  text by receipt ID and images in the order indicated by the receipts.
  The journal keeps names, types, sizes, IDs and the written answer. The
  file contents stay out of the journal and restored transcript. If the
  endpoint cannot fit the combined request, a progress notice reports the
  omission and the lead sees the written answer with an omission note.
  `NativeHarnessApprovalStore` likewise
  blocks a tool call that needs a person until a decision arrives
  (`POST /api/native-harness/sessions/:thread/approvals`) or the turn is
  interrupted. Neither expires: both wait until answered (maintainer request,
  2026-11-12; built). A wait holds no timer; it ends with an answer, with its
  turn (settled `cancelled`), or with its thread's archive or deletion, which
  the host hears from the journal and settles `cancelled` too, because a
  thread may be archived while its turn is still parked on the wait. The
  journaled `expired` status remains only for what a restart cut off. A checkout thread's inline copy of a question is
  withdrawn whenever the question settles, however it settled. The lead's own
  approval is the same wait a question is: while a turn is blocked on it, the
  thread reads as parked on the person, not running, in every thread. The folder and checkout
  boards file it under Waiting with the awaiting-input reason; a folder thread's
  navigation row carries `awaitingInput` with the `approval` kind, a text thread's carries
  it with `executing` false and the `approval` kind, and a checkout thread's carries
  `awaitingInput` with `executing` false and `awaitingKind` naming what a live
  turn asks, its provider's question (`user-input`) included, so the sidebar row, and
  in a split the pane's header, say **Needs you** and not **Working**, the row's name
  says what it asks for (permission or input), and the thread's attention signal reads
  "Waiting for your approval". The pending-requests read lists it as a `lead-approval` row (see
  [pending requests across threads](approvals.md#pending-requests-and-turn-decisions)), and the thread
  shows the approval as a card in the stack above its composer, with the same
  choices, host ticks, and outside-content note as the Agents tab. Deny comes
  first and Allow once last. Allow for this session is a secondary choice
  between them, omitted for single-use approvals.
  A child's approval offers it only where the session view's `approvalAnswers`
  marks it: `offered` beside Allow once, or `only` in its place where the
  child's runtime has no one-call allow. An ask is marked `offered` only if
  answers are kept when it is asked, so its words and its buttons agree; one
  asked without the mark never gains it. The mark goes when answers stop being kept, and
  the answer then covers one action. An `only` mark
  stands as long as the ask waits, so its card never falls back to Allow once;
  if answers stopped being kept meanwhile, the host refuses the allow, says so
  and leaves the ask open. The field is read live from the calls that wait and
  is never journaled. An older client drops it and shows Deny and Allow once,
  which covers one action, or is refused with its reason where the mark was
  `only`. A paired device below Full gets `host-only` instead for an ask it can
  deny but not allow, and its card then offers Deny alone. The card posts to
  `POST /api/native-harness/sessions/:thread/approvals`, so the host
  checks the window and the principal before anything is decided, and a window
  or paired device keeps exactly the limits it has there. A decision, expiry, or
  cancellation from any surface (web, CLI, phone) clears every one of these. A
  restart takes the call the approval guarded: the journal still holds it as
  pending in a session that needs resuming (`recovery-required`), so the thread
  keeps its attention and the row and card say the call did not run and offer
  only **Resume**. An answer sent to it anyway settles it `cancelled`, never
  approved, and returns `lost-in-restart`; resuming expires it, and the lead asks
  again if it still wants the call. The lead's own `ask-user` question raises
  the same attention while a turn is blocked on it. A text lead's question
  parks the text attempt like any provider question (below), and a text thread's
  navigation row carries `awaitingInput` with `executing` false and
  `awaitingKind` naming the wait (`approval` or `user-input`) for any turn
  parked on a question this process can still answer, so a text question,
  the lead's or a provider's, reads as waiting for input in the sidebar row's
  name and the Inbox, and in a split the pane's header says **Needs you**. A folder lead's question waits in
  `NativeHarnessQuestionStore`: the folder board files the thread under Needs you
  and its navigation row carries `awaitingInput` with the `user-input` kind,
  exactly as for a pending folder question (a pending folder request, then the
  lead's approval, names the wait first), so the same sidebar mark and Inbox
  entry follow. The pending-requests read lists it as a `lead-question`
  row, for folder threads only, and the thread shows the question as a card in the stack
  above its composer, with its options and a field for a typed answer, as the Agents
  tab's session card offers. The card decides nothing: it posts to
  `POST /api/native-harness/sessions/:thread/questions`, the route the Agents
  tab answers through, so the host checks the window and the principal first.
  A checkout thread shows it through its inline question path. Only a question with a live waiter
  counts: one a restart left pending reaches no turn, the session already
  asks to be resumed, and the cut-off turn raises its own attention. An
  answer, an expiry, or a cancellation from any surface clears it. The
  question and its answer stay journaled on the session (folder and checkout threads) or the
  attempt (text threads) and nowhere else. Under Strict, at most 32
  questions and 32 approvals wait at once across the whole host
  (`MAX_WAITING_NATIVE_HARNESS_QUESTIONS`, `MAX_WAITING_NATIVE_HARNESS_APPROVALS`);
  a Strict thread's ask past it is refused at once as
  `question-too-many-waiting` or `approval-too-many-waiting`, journals
  nothing, and tells the lead nobody was asked. Outside Strict there is no
  cap: an approval or question waits until it is answered or its turn stops,
  and stopping the turn ends a lead or child that keeps asking. A session's
  history keeps its newest 50 approvals and 50 questions, but drops settled
  ones first, so a waiting ask is never pushed out of reach; while more than
  50 wait, the view shows the oldest 50 and the next appears as one settles. The cap
  protects no hard line, so it is one of Octant's own limits
  ([Octant's own limits become settings](approvals.md#approval-policies);
  maintainer decision, 2026-11-26). `NativeHarnessTurnObserver` puts the stable
  instructions block in front of every harness turn, records the completed
  reply, and asks the `advisor` slot for a review. An advisor with no model of
  its own is off: unlike other jobs, its unconfigured slot does not fall back
  to `default`, because the review costs a request on every turn and runs only
  once someone chooses it. The advisor reviews compact turn digests and may
  cancel, redirect or pause, never running tools, editing files or granting
  approvals. The harness never parses prose as a tool call: an unknown tool
  name, version, id or argument, or an unoffered capability, fails closed,
  and an ambiguously accepted call becomes waiting or failed, never an unsafe
  replay. Every tool result is hard-capped with a truncation marker and
  paging, and nothing variable enters the stable request prefix. After any
  context reduction the goal, its acceptance criteria and recently edited
  files are restored to the request; reduction never changes the journal. A
  goal loop's token, time and turn budgets are its stopping condition: one
  that would exceed a ceiling moves to budget-limited, which only a person
  resumes; a revision's budget replaces the whole budget, and a loop refuses
  to start on a goal with none. An unattended iteration runs under a ceiling
  declared at loop start, clamped to the thread's authority, and an effect
  needing an approval no person can give suspends the loop, never
  auto-approved. A round whose turn the host refuses ran nothing, so it is
  recorded with the reason and charges nothing, and the next try waits five
  seconds, twice as long after each refusal in a row, and at most five minutes.
  A pause, a stop or a narrowed ceiling given while a round runs holds when that
  round ends. The session view still
  carries the thread's follow-up suggestions for the surfaces that read it,
  joined in from their own store (below).
- **Terminal.** `octant agent` in `packages/cli` is the same thread on a
  terminal: `agentThread.ts` is the mode-neutral thread port (text, folder and checkout adapters over the modes' own routes, plus creation), `agentHost.ts`
  the harness calls, `agentTuiModel.ts` the pure presentation (transcript,
  footer, palette projected from `@octant/theme` tokens), and `agentTui.ts`
  the OpenTUI screen. The terminal reads each binding's lightweight navigation
  projection, preserves its mode when switching, and opens the destination
  through the host's window commands. At 100 columns it shows the thread list;
  at 140 it also shows thread information. `/threads` remains available at
  smaller widths; Ctrl+B and Ctrl+G reveal the hidden panels. `/next-waiting` opens another pending thread in the current
  mode; an unavailable navigation read retains the last list with a notice.
  Ctrl+P opens the command palette; Ctrl+O pauses or resumes. `/model` sends
  the mode's versioned provider-change command and preserves host refusals.
  The composer names access and the model's effort; `/effort` changes a
  declared selection through that same versioned provider command. Cost and
  speed use reported host metrics and remain unreported when absent. The
  information panel reads host MCP connection states and bounded current
  checkout evidence; its files are not attributed to the thread. Approvals and
  questions remain in the conversation, with the full host-selection and
  single-use details retained. Plain streaming text appends to the native
  buffer; styled replies coalesce adjacent spans and use a bounded render cache.
  The native-renderer benchmark exercises a growing 2,000-line reply with a
  16 ms p95 refresh/render budget; this is measured in its recorded environment,
  not promised for every terminal or host.
  Source-path mentions remain prompt context for checkout and folder threads, whose runtimes
  read their bound Project. Image mentions stage through their attachment routes
  and the next turn carries those identifiers. The screen is loaded only when
  stdout is a terminal and `--plain` or
  `--json` was not asked for. Starting needs no subcommand: `octant` alone at
  a terminal, a run that begins with one of the agent's flags
  (`octant --last`), or a quoted prompt (`octant "fix the tests"`, which no
  command name can be because none has a space) is `octant agent`; without a
  terminal a bare `octant` still prints the usage. A bare prompt is the
  session's first message, sent through the composer as if typed, and the
  session stays open; `--prompt` keeps running one turn and exiting, and the
  two are refused together. The terminal accepts `--mode auto`, `text`, `folder` or `checkout`.
  Existing scripts can keep their published options. With the default
  `auto`, the Project holding the working directory supplies the binding.
  Otherwise the thread has no folder. Started at a terminal inside a Git checkout that no
  Project holds, without `--project` or `--json`, the terminal asks whether
  to add the checkout's root as a Project. A yes sends the same
  bind-and-create `octant project add` sends, so the host checks the folder
  before binding it. Declining adds nothing. The default opens a
  thread without a folder. An explicit `--mode checkout` still requires a
  checkout. The question is asked again on the next
  start, because declining records nothing. The terminal registers a window authority with
  a renderer identity, like the desktop renderer, and `agentWindow.ts` opens
  the Project and then the thread in that window before driving it, because
  Checkouts, goals, and harness approvals are authorized against what a
  window has open. `agentLiveFeed.ts` follows the thread's own live feed
  under that same window capability — the text events stream, the folder
  turn stream, or back-to-back replays of the running checkout operation's
  events — and only uses it as a wake-up: every redraw still reads the
  thread through the mode's routes, so the stream never becomes a second
  source of truth. Harness questions and approvals have no stream and are
  picked up by a one-second fallback read. On a checkout thread `/diff` observes
  the bound checkout through the host and resolves its bounded diff evidence.
  The view labels this as current checkout changes, which may include work
  outside the thread, and names truncation and changed paths without diff text.
  Escape returns to the transcript; a pending question or approval also closes
  review so that the request is visible. A Browser site ask is not a
  harness approval, so `agentSiteApprovals.ts` reads it on the same tick
  from the route the app's thread view uses: `/api/browser/approvals` for
  folder threads, and for checkout threads the `/api/pending-requests` approvals that carry
  `browserOrigin` (answered with `answer-provider-approval`). A checkout
  approval without `browserOrigin` is a provider's own tool approval and is
  never offered as a site ask. A text lead's question is not in the harness
  session: A text thread parks the turn on it and journals it on the attempt, so the
  text thread port reads it from the thread (`pendingQuestion` on the snapshot)
  and answers it with `answer-chat-turn-question` against the thread's current
  version, the command the transcript card sends. Line mode prompts for it and
  closes the prompt with a note when the app answers first; the terminal UI
  shows it in its question panel. Folder and checkout questions still come from the
  harness session. The full screen reads each pending folder request's detail
  from `/api/work/requests`, because the pending-request list flattens a
  questionnaire to its prompt and drops an approval's level change and plan. It
  asks a questionnaire's questions in turn and submits the whole response with
  `resolve-work-request`, and shows the level and plan before a level-changing
  approval is answered
  ([Workspace: inline questionnaires](workspace.md#inline-questionnaires)).
  Line mode does not show folder provider requests.
  A terminal whose stdin has ended denies the
  ask instead of leaving the turn waiting. The thread's helper agents are read through the
  Agents Center list filtered to the thread (`/api/agent-runs/center`) and a
  child's retained result and bounded conversation, and answered or steered
  through the routes the Agents tab uses (`/api/agent-runs/steer` for a working
  child, `/api/agent-runs/resume` as a follow-up on a finished one, and the
  session question route for a question the child asked). `agentChildren.ts`
  holds those reads and replies; line mode (`/agents`, `/agent N`,
  `/agent N text`), the terminal UI panel, and `octant harness agents` share
  it, and the host authorizes each call against the window that opened the
  thread.
- **Scripted callers and other agents.** `octant agent --prompt … --detach`
  starts a folder or checkout turn and waits for the host to list it. For folder threads,
  the CLI and local MCP client keep their window open until the final
  provider send check passes or the turn stops earlier. The host lists the
  turn as `accepted` through session setup and the final check. A restart
  during that time leaves the message for the caller to send again. The host
  validates the session cursor and journals `running` immediately before
  sending. Selected feedback notes are marked delivered in that same
  transaction. A failed write leaves the notes pending and prevents the
  send. Ordinary restart recovery applies once the transaction commits.
  Neither client needs the provider's reply to detach. If the command
  loses confirmation, check the thread status before resending.
  `octant agent status <thread>` reads where a thread got to: its newest
  turn, whether it is running, the questions open on it, and what waits on
  the person in Octant (the `/api/pending-requests` rows for that thread). A
  text thread send answers only when its turn ends, so `--detach` refuses text threads
  before creating anything. `octant agent mcp` is the same client as a stdio
  MCP server, so another agent (a coding CLI, a bot) can start work in
  Octant and follow it: `start_work` (a prompt and a folder or Project name;
  the folder's Project decides a checkout or folder thread, none means a text thread), `send_message`,
  `read_thread`, `answer_question`, `stop_turn`, `archive_thread`,
  `restore_thread`, `set_thread_model`, `list_projects`, `add_project`, `list_threads`, and `list_waiting` (the host's whole Needs
  you list, each row marked whether `answer_question` may answer it). Without a grant, `archive_thread`, `restore_thread` and `set_thread_model` act on any thread the
  person has at this host, as `stop_turn` does; an archived thread comes back
  through `restore_thread` or Restore in Octant, and `set_thread_model` takes
  effect on the thread's next turn. Under a grant, `restore_thread` rides on the
  `archive_thread` tick. The
  host lists a folder or checkout Project's requests only to a window that has
  that Project open, so `list_waiting` opens each active Project in turn and
  merges what each read lists, and a thread's own read happens in the
  window that opened it. A read that fails or comes back cut off is reported
  as incomplete, never as nothing waiting. `agentStart.ts` holds the start, wait,
  read, and answer steps both share, over the thread ports above. Each tool
  call opens its own window authority with the bridge secret, as a CLI
  command does, and revokes it once both the call and any send it started
  have returned. A turn keeps running on the host after the
  window that started it is revoked. The caller is another agent, not the
  person, so the server keeps three rules of its own: it never answers an
  approval or any other request listed for the person (only a harness
  question or a text turn's question, through the routes line mode uses);
  it refuses `full-access`, which would save Full access on the Project (the
  person's own per-run flag, `octant agent --full-access`, starts that run's
  new thread alone at Full access and journals `fullAccessRunFlag` on it,
  saving nothing on the Project; the host accepts the flag only from a window
  on this host, so no agent grant, device or routine sets it, and the MCP
  server never sends it, and refuses it, naming Strict, where the thread
  would be Strict; under
  [Octant adds no restrictions of its own unless Strict is on](approvals.md#approval-policies); built), so
  a thread starts at Full access only where the person already set it (the
  same tools served to an agent grant accept it when the person chose Full
  access for that grant, and give it to the thread alone, never the Project;
  maintainer decision, 2026-11-13); and
  it adds a folder as a Project only when the call says the person asked to
  work there (`addProject`). A folder must be an absolute path, and a folder or checkout thread needs a folder or Project named: the server's own working
  directory is the MCP client's, never the caller's, so it is never guessed
  from. A call that finds the host stopped starts it as `octant agent`
  does, one start at a time. Remote callers have no path here: the MCP
  server speaks only stdio on the host's machine.
- **Surfaces.** `/api/native-harness/routing` and
  `/api/native-harness/sessions/:threadId` serve the web, desktop, phone, and
  `octant agent` / `octant harness` from one `NativeHarnessSessionView`. A
  thread pane reads that view once for everything that shows it (the lead's
  approval card and a folder lead's question card in the stack above the
  composer, and the steering notes and the notice after a restart interrupted
  a turn, which ask nothing and stand in the pills above the box; while a card waits
  above, the note field is that card's row under its answers and folds away with
  it, keeping the note), only while one of
  them is on screen, so a thread still loading or one a move holds asks the
  host nothing, and refreshes it on one timer: quickly while the thread waits on the person
  or shows a card, more slowly while a turn runs or unreached notes wait to be
  handed on, and not at all for a thread whose lead is not the harness unless
  the thread list says it waits on the person. A pane that switches threads
  reads the new thread at once, even while a read for the last one is out.
  `WorkspaceView.test.tsx` pins the single read when a folder thread opens and
  `ThreadHarnessQuestion.test.tsx` the single timer while every card shows.

### Parity checklist

- **Parity checklist.** The 2026-10-16 parity run found Harness leads that
  could not record task progress, were offered `second-opinion` and
  `context-remaining` in only some modes, raised no attention for a pending
  approval, and trapped terminal keyboard focus, none of which the Claude and
  Codex paths did. A Harness lead counts as at parity with those first-class
  runtimes only while every item below holds in every thread. Each
  release's acceptance runs this checklist, and a release does not claim
  Harness parity while any item is open. A tool [the person
  blocked](#tools-the-person-blocks) is offered nowhere, and the sets below are the ones without a block.
  1. **Offered tools.** Always offered: `todo-write`, `context-remaining`,
     and `second-opinion` in every thread; `read`, `grep`, `glob`, `edit`,
     `write`, `bash`, and `goal-check` in folder and checkout threads; `diagnostics` in
     checkout threads only (folder and text threads have no checkout to check);
     `journal-lookup` in every thread when the host supplies the journal (and,
     in checkout threads, the turn's secret list). Offered
     when the host supplies the port: `ask-user` and `goal` (every thread),
     `skill` (every thread, Plan included, since it only reads; see
     [on-demand skills](extensions.md#extensions-and-skills-1)),
     and `web-fetch` and `web-search` (folder and checkout threads; text threads only while its
     research is on, and `web-search` only with a search endpoint). Its one
     child-run tool is `octant_agents`, added beside the harness set in every thread, so a lead is never offered two. A Side Chat is the
     exception: a side conversation about
     another thread is not the lead of a thread the person is steering, so it
     is offered only `context-remaining`, `second-opinion`, and (while its
     research is on) the web tools, never `todo-write`, `ask-user`,
     `goal`, or `skill`, and not the `octant_agents` child-run tool either. A checkout thread in Plan is offered only what Plan allows:
     `read`, `grep`, and `glob`, the web tools, and the rest of the lead
     set above, with no `edit`, `write`, `bash`, `goal-check`, or
     `diagnostics`. Plan does
     not refuse `web-fetch` (a tainted thread still confirms it afresh), so
     it stays. A thread stored as Plan, or a turn narrowed to Plan, composes
     that set. The offered set is not the boundary: every call is judged by
     the narrower of the thread's stored posture and the posture the running
     turn holds when the call arrives, so a turn narrowed to Plan on a thread
     stored as approval-gated, auto-accept-edits, or Full access has its
     write, edit, command, or check refused as `plan-mode-denied`, including
     a call from tools composed before the narrowing. A turn's posture only
     narrows the thread's, never widens it. A text thread has no Plan posture (it is
     approval-gated), so no narrowed turn reaches it; a folder thread in Plan
     runs every turn at Plan, and its harness calls are judged by the level
     the running turn holds, so its writes and commands are refused the same
     way. A child agent
     is admitted, and a scheduled resume is granted, under the same narrower
     posture: the parent's live grant is its thread (with the window's session
     grant) clamped to the posture its running turn holds, so a turn narrowed to
     Plan delegates only Plan children, and a turn narrowed to approval-gated
     only approval-gated ones, whichever runtime the parent runs on. A
     posture that cannot be read counts as Plan. A managed
     child admitted in Plan is offered the same reduced set.
     `nativeHarnessComposition.test.ts` pins the full
     set per binding with every port supplied, that a lead's final set holds
     exactly one child-run tool, the checkout set under each access
     posture, the Side Chat set, the reduced set without them, and that the
     composition call site still supplies each port.
  2. **Approval and question attention.** A pending approval, and the lead's
     own pending question, raise the same attention as a pending provider
     question: the thread's state, the Inbox, and the sidebar mark, and each
     shows in the thread. `folderBoardService.test.ts` pins
     that a folder thread parked on the lead's approval, live or after a
     restart, reads exactly as one parked on a question (same state, same
     board column), differing only in naming the wait an approval, and that
     one parked on the lead's question reads exactly as one parked on a folder
     question; `leadApprovalAttention.test.ts` pins when the lead's question
     counts (asked until answered, cancelled, or expired; never a
     subagent's, nor one a restart left behind); `folderlessThreadService.test.ts` and
     `checkoutThreadService.test.ts` pin the text and checkout
     navigation rows, `leadApprovalAttention.test.ts` and
     `pendingRequestRoutes.test.ts` the approval's Inbox row,
     `leadApprovalAttention.test.ts` the folder lead question's row (listed
     until answered, cancelled, or expired; never a subagent's, one a restart
     left behind, or a checkout or text lead's), `fleetActivityRoutes.test.ts`
     both rows in the menu bar, `requests.test.tsx` (Home's Needs you),
     `needsYouCommands.test.ts`, and `InboxView.test.tsx` that Home, the
     palette, and the Inbox list them once,
     `collectThreadAttention.test.ts` the sidebar mark and Inbox entry for an
     approval and a question, `machineChangeFeed.test.ts` that asking or
     settling either refreshes the navigation reads, and
     `ThreadHarnessApproval.test.tsx` and `ThreadHarnessQuestion.test.tsx` the
     approval and folder question cards in the stack above the composer.
  3. **Task list.** `todo-write` records pending, in-progress, and done
     without a plan approval, and the thread's Tasks panel shows it. Not yet
     pinned at the offered-set level beyond item 1; the progress states are
     covered by `nativeHarnessTodo.test.ts` and the panel's task events by
     `nativeHarnessLoop.test.ts`.
  4. **One session everywhere.** The same session state is visible in web,
     desktop, terminal, and phone: each reads and changes the one journaled
     session through `/api/native-harness/sessions/:threadId`, and none keeps
     a copy it could act on. `nativeHarnessSessionRoutes.test.ts` pins that
     the app window (web and desktop share it), `octant agent`'s own window,
     and a paired phone read the identical view, that a pause from the
     terminal is what the others read next, and that a command sent against a
     version read before another surface's change is refused as
     `stale-version` and changes nothing.
  5. **Terminal focus escape.** A keyboard user can leave the terminal pane
     with a documented chord (Mod+Escape to the next control,
     Mod+Shift+Escape to the previous one, rebindable), and the pane says so.
     `XtermTerminalAdapter.test.tsx` pins the chord, that Tab and a bare
     Escape stay with the shell, and that the pane names a way out even when
     another action has taken the chord.

### Next-message predictions

All providers use the same follow-up parser
(`apps/server/src/followUps`). Every turn, on any
provider, carries one fixed instructions block that has the model end a reply
with an `octant-follow-ups` fenced block: up to three suggestions, and `next`,
its prediction of the message the person will send next, in their words on
one line (at most 280 characters; a longer or multi-line one is dropped
whole). `next` is asked for as required, not offered: worded as optional,
Haiku wrote no block on any of three ordinary prompts and Sonnet on one of
three; worded as required, the two wrote one on seven of eight, the miss a
conversation that had ended (measured 2026-11-18). So the empty composer
usually has something to offer at no extra request; an unreadable suggestion
list leaves the prediction standing. Settings › Threads › Composer's **Suggest
my next message** (`nextMessageSuggestions` in shell settings) defaults to **In reply**
in every thread. **Off** or switching off a mode asks only for action cards and
discards any prediction returned for that mode.

**Prefer provider** additionally allows a request against the same account
and conversation that can count toward usage. The host respects account and
thread opt-outs, the mode setting, limits and background-call restrictions.
It skips the request in Plan, for unattended work, in Leave no trace and under
a thread or Project spending ceiling. It checks permission again when reading
the result. An opt-out cannot recall a request already in flight.

- Codex 0.165 and later can answer `thread/prediction/request` after success.
  Only the matching thread and source turn count. Claude Code can emit a
  `prompt_suggestion` after a successful result in a resumed session.
- ACP sessions can negotiate the draft `session.promptSuggestions` client
  capability. A matching `prompt_suggestions_update` replaces the list.
  An empty list withdraws it. Skip the entire choice if it needs files or
  media. Give silent agents 200 ms for a trailing update. Once an agent
  sends an update, even an empty one, allow the full two-second window.
- OpenCode uses `session.generate` in the current session. This transient
  generation counts toward account usage without appending a turn.
- Pi uses an explicit extension on launches that permit it. It requests one
  tool-free completion from the active model after the host confirms the
  successful turn. Oh My Pi uses its ephemeral turn API where the runtime
  supports that extension. Neither path writes a side conversation.
- Built-in harness endpoints use a bounded excerpt of the latest exchange
  with the same model and account, no tools or attachments and at most 96
  output tokens. Skip fallback models and endpoints without a limit.

Record usage for OpenCode, Pi, Oh My Pi and built-in endpoint predictions separately from
normal turns, even if the suggestion is discarded. When a provider supplies
no figures, leave the usage unknown. Other runtimes can include the cost in
their own account totals.

The host waits at most two seconds, validates each line and rejects
secret-shaped text. Keep up to three distinct choices in provider order,
including the reply's own prediction last if there is room. Missing support,
a refusal or a timeout leaves the reply and action cards intact. A send
spends every alternative for that reply.

`ThreadFollowUpSuggestionStore` journals the latest reply's set and prediction
per thread (`thread-follow-up-suggestions`), retires them when a later reply
suggests nothing, and replays sets a harness session journaled earlier. A turn
starting on the thread spends the prediction
(`thread-follow-up-next-message-spent@1`), so no surface offers the message
just sent again while the next turn runs. The shared
message parser leaves the block out of the reply a person reads.
`/api/follow-up-suggestions/:threadId` reads the set, previews what one
suggestion would create — a new thread of the same kind in the
same Project, or a worktree only for a checkout thread in a Project — and activates it with an
explicit confirmation, refusing a repeat before anything is created. It also
dismisses the set, named by its turn so a late click never dismisses a newer
one, journaled as `thread-follow-ups-dismissed@1`. A
confirmed follow-up is created by `createFollowUp` through the mode's ordinary
creation command on the confirming window, on the model that suggested it; the
prompt is never sent on the person's behalf. The web shows the set as chips at
the top of the composer of each local thread pane.

### Side tasks

Side tasks are the mid-turn counterpart (`apps/server/src/sideTasks`). On any
provider that runs app-managed tools, every turn's tool
set includes `octant_offer_side_task`; folder and checkout turns also carry browser
and computer use. The model offers work that should run as a task of its own:
out-of-scope work it noticed, a piece the person asked to split off or run
separately, or a real next step its reply recommends. An offer carries a
title, a one-sentence reason, a prompt that stands alone for a reader who has
none of this conversation, and a suggested context (`fresh`, the default, the
prompt alone, or `fork`, which adds a recent excerpt of this conversation).
The tool's description tells the model that the card lets the person choose
whether an agent of this thread runs the task or this thread does it, that it
must neither wait for the answer nor do the work itself, and that an agent's
result comes back to this thread as a child result. One sentence for the mode
says what such an agent can do: in text threads it only reads and researches and
changes nothing, in folder threads it works in this thread's Project folder, and in checkout threads
it works in its own worktree from the last commit. The host stamps the
offering turn's own identity (`turnId`: a text turn, a folder turn, or a checkout
operation). The call only journals the offer (`thread-side-tasks`, at most five
open per thread) and returns at once; it grants nothing. The tool takes no
target except the designated planner's `board`
([Coordinator and planner threads](coordinator-threads.md#coordinator-and-planner-threads));
an offer journaled while a start created a thread keeps the `new-thread` or
`new-worktree` it named, and a start ignores it.
`GET /api/side-tasks/:threadId` lists offers; `POST` to its `start`,
`continue`, and `dismiss` actions answers one, each refused before anything
is started or sent unless the window may act on the offering thread.

The web renders each offer inline in the transcript, after the reply of the
turn that made it (offers without a `turnId` sit after the last reply), as a
card that asks one question: start an agent for this, or do it here
([Thread view](thread-view.md#side-tasks-in-the-transcript)). The card shows
the title, the reason, and the exact prompt behind a disclosure, and a settled
offer shrinks to a one-line receipt (agent started, done here, dismissed). For
a started agent the `GET` read adds the run's lifecycle status
(`agentStatus`) and, once the host settled it, how its result reached the
thread (`agentResultDelivery`). Neither is journaled, both are absent once the
host no longer holds the run, and neither ever enters the parent agent's
context. Three answers are possible, and each is the person's confirmation:

- **Start agent** (maintainer decision, 2026-12-24).
  `POST /api/side-tasks/:threadId/start` with
  `{ sideTaskId, confirmed: true, context?, allowOutsideContent? }` starts one
  agent of the offering thread: a managed child run, the same thing the
  thread's agent starts with `octant_agents` `delegate`
  ([Agent runs: a side task the person starts](agent-runs.md#a-side-task-the-person-starts)).
  No thread is created. The run takes the mode's default role (the first that
  `allowedAgentRunRolesForMode` lists), no provider or model, so the ordinary
  role route decides as for a delegation that names none, and no level, so it
  runs at the offering thread's current level. The route is read for the
  Project the thread is in at the click, which an offer made before a move no
  longer names. Its task is the title, a blank line and the prompt when that
  fits the run's task bound of 8,192 characters, otherwise the prompt alone,
  so an agent surface shows the title first wherever the title fits. The host
  checks before it starts anything, and the click passes the gates the
  thread's agent would meet at that moment: Agents off in Settings, a paused
  or `recovery-required` session, a provider or profile that refuses helper
  runs, capacity, the outside-content gate, and the window's authority over
  the offering thread. A click starts nothing the thread's own agent could not
  have started then.
  - _Context._ `fresh` gives the agent the title and prompt alone. `fork` sets
    `includeParentContext`, the bounded excerpt of the thread's recent
    conversation a delegation can carry
    ([Agent runs](agent-runs.md#delegation-and-managed-child-runs)), read at
    the click. It is not a fork of the session and carries no files. The
    person may switch the context on the card. A `fork` is refused
    `turn-running` only while the offering turn the offer names is still
    running, so the excerpt holds that reply, and the card holds the choice
    until the reply ends; an offer with no `turnId`, or whose turn is no
    longer found, may still include the conversation.
  - _Outside content._ Under Strict below Full access a thread that has read
    outside content starts agents only once its person said yes. When that
    gate refuses, the start answers `side-task-refused` with reason
    `outside-content` and, as its message, the question the thread's agent
    would have put to the person (one shared constant, so the words never
    drift); the offer stays open. The card shows that question and repeats
    the start with `allowOutsideContent: true` when the person agrees. The
    host then records the same standing answer the agent's ask records
    (`threadStandingAnswers.record(threadId, "delegation", true)`, journaled
    as `thread.standing-answer-recorded@1`) and goes on to start. The yes is
    journaled when it is given, so it stands for the thread even when a later
    check then refuses that start, as after the agent's own ask. The host
    records it only where that gate applies, and from no other field. A folder or checkout thread in Plan is offered no yes: its own agent asks nobody there
    and is refused, so the start answers `target-unavailable` with a sentence
    that says so, and an `allowOutsideContent` sent anyway is not taken and
    records nothing. A text thread's person is asked at every level, as its
    agent asks.
  - _Other refusals._ Every other refusal leaves the offer open and answers
    `side-task-refused` with reason `target-unavailable` and a sentence a
    person can act on (at most 512 characters), written by the side-task
    service where the admission refusal carries none of its own
    (`unauthorized`, `unsupported`, routing and workspace refusals).
  - _Idempotency._ The run's request id is the side task's id. Before
    anything else, start, "Do it here" and dismiss each look for a run with
    that request id under the offering thread. When one exists they journal
    the agent-started settlement if it is missing; start then answers started
    with that run and the other two refuse `already-settled`. A host that
    stopped between admitting the run and journaling the settlement therefore
    never starts a second agent or sends the prompt here as well. The
    settlement is `side-task-agent-started@1` (`SideTaskAgentStarted`: the
    side task, the run, the context, the time) on the offering thread's
    `thread-side-tasks` aggregate, and the task reads as `started` with
    `startedRunId`.
  - _Result._ The agent's result reaches the offering thread through the
    ordinary agent-result delivery, once per finished run, with that
    delivery's rules for steering, batching, deferral and retry. Only its
    heading says where the run came from; the exact words are in
    [Agent runs](agent-runs.md#a-side-task-the-person-starts).
- **Do it here.** The prompt goes to the offering thread itself: as its next
  turn through the mode's ordinary turn command on the confirming window
  (`send-chat-turn`, `start-work-thread-turn`, or staged evidence plus
  `start-provider-turn`) when the thread is idle, or into its message queue
  behind the running turn, with the queue's usual holds.
  The queue answers where the thread stands for the window and holds its
  ordering while an idle thread is sent the prompt; a thread whose last
  message may not have gone out is sent nothing. Before dispatch the offer
  journals `side-task-continued-here` with delivery `unconfirmed`, a claim
  that prevents a second send or queue even after a restart. A confirmed
  result refines that delivery to `sent` or `queued`. An explicit no-effect
  refusal journals `side-task-continuation-refused` and reopens the offer.
  An exception, uncertain send, or failed receipt write retains the claim:
  the card says delivery is unconfirmed and asks the person to inspect the
  thread and its queued messages before sending the prompt themselves.
  It offers no retry and the host never replays that uncertain action. A lost
  action response or unavailable post-action read holds the card's actions
  until a fresh authoritative read confirms its state.
- **Dismiss.** The offer closes and nothing is sent.

Start agent and Do it here are the only answers that hand the prompt on, and
only on the person's click: an agent takes it as its task, and only Do it here
sends it as a message for the person.

A side-task agent is an agent of the offering thread, not a thread of its own,
and it can do less than a thread. In text threads it only reads and
researches and changes nothing. In folder threads it works in the thread's Project
folder, beside the thread and its other agents. In checkout threads it always works in its
own managed worktree from the last commit (or the current-edits snapshot the
person selected for the thread's agents), has no pull-request or finish tools
of its own, and its work comes home through the thread. Its conversation is
bounded, a `fork` excerpt is bounded and read at the click, and it has no row,
Done, snooze or settle of its own. Otherwise it is an ordinary agent of the
thread: it holds the thread's settle while it runs, shows in Background work
with Stop, its approvals and questions stand above the thread's composer, and
the thread's agent sees it in `octant_agents` `status`. Where the host composes
a sentence or row label from the run's task (the settle refusal, the Background
work row), it names the offer's title. End-of-turn suggested follow-ups, above,
still start threads.

A thread started from a side task before side tasks ran as agents keeps what
that start gave it. Its `side-task-started@1` settlement still replays, naming
parent and child, and `ThreadFollowUpSuggestionStore` replays it into the
lineage the sidebar and Project overview nest by. Its receipt keeps the link to
the thread, the child's live state (working, needs input, or finished, read
from the same navigation projections the sidebar rows read, so receipt
and row never disagree, and absent for a child the window's navigation does not
list), and the Stop reporting / Resume reporting control. A started task names
`startedRunId` or `startedThreadId`, never both.

Such a thread reports back. The `thread-side-task-reports`
aggregate, keyed by the child thread, records every turn that ends there as a
`side-task-report-owed` event: detection in the harness's turn hooks owes a
completion report carrying the reply (bounded and marked truncated when cut)
and owes a failure or cancellation its outcome alone, and a completed turn is
never owed twice at its end. `SideTaskReportStore`
hydrates the aggregate so owed reports survive a restart, and the person's
Stop/Resume control on the receipt journals `side-task-reporting-stopped` /
`-resumed` on the same record; a stopped child owes nothing. A
`SideTaskReportDeliveryService` watches the journal for owed events and armed
parents, coalesces owed reports per offering thread (bounded per delivery),
and asks the thread's port to begin a turn carrying the `side-task-report`
delivery mark — text threads through `deliver-chat-side-task-report`, folder and checkout threads
through their ordinary start commands. Delivery admission in each thread service
verifies every named report is still owed to that thread, so a forged or
replayed mark cannot mint a delivery, and records the batch as outside content
as its last step before journaling the turn: a parent that is still busy is
never marked for a report it has not taken, the provider never reads one
unmarked, and a mark that cannot be recorded refuses the turn. Only the
parent's latest turn can hold a report back; one that stopped at a usage limit
stops counting once a newer turn takes over. A turn that already carries the
mark settles its reports without a second dispatch. A refused dispatch is tried
again when the parent commits (a folder turn's end among them) and on a timer,
because every refusal but one names a standing a person can change: busy,
archived, marked Done, paused, the mode off, or a sign-in that runs only turns
a person sends. A parent that no longer exists is the exception: its reports
settle as `side-task-report-refused` with the reason journaled. Purging either
thread erases the child's report aggregate and drops whatever was still owed;
deleting a text child settles its owed reports as refused.

The parent's rest follows the report only once it is admitted, in the same step
that records the outside-content mark: a settled parent comes back, a person's
snooze stays (`restAfterReport`), and a refused retry changes neither.
`SideTaskReportFailureWake` reads each binding's journaled turn end and drops that
snooze when the turn a report started failed. Every settle asks
`createThreadUnfinishedWork` first: the host's own read of the started children
(the facts the receipt shows, past the bounds a window's list keeps), the
reports still owed, and the running child runs, side-task agents among them.
The delivery service tells it
which reports the parent's own state keeps out (`heldFor`), so they hold no
settle; the rule is in
[Workspace: thread visibility and completion](workspace.md#thread-visibility-and-completion).
