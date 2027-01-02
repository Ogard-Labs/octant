# Provider registry and account policy

[Architecture](../architecture.md#providers) states the system boundary.

## Providers

Rules every provider driver keeps, whatever its kind:

- Every capability starts unavailable until negotiation or evidence proves
  it. A broken installation never shows as a permanent lack of a feature.
- Provider permission callbacks are signals, not a sandbox. An adapter may
  narrow Octant's session authority, never widen it; a driver that cannot
  represent the authority reports degradation or blocks.
- A managed-process driver runs one supervised process group per active
  session, from an absolute executable path with a minimal sanitized
  environment, and reports incompatible when it cannot separate
  authentication storage. A driver family without resume, identity or
  attestation guarantees stays unselectable.
- Each subscriber to a connection gets its own subscription and every event.
  Callers subscribe before they send; a lazily subscribing stream fails
  conformance.
- A host with no usable secret store reports it unavailable and stores
  nothing, with no file or in-memory fallback at any flag.
- First-run enablement of the two key CLI providers is decided once per scan
  from durable host state, only while onboarding is pending and no instance
  was ever recorded; later auto-registers stay disabled.
- Discovery may recover a single-token executable alias only by reading
  named shell startup files, byte-bounded, through the discovery filesystem
  port, never sourcing or executing them.
- A Project's data tags (`eu`, `zdr`) are labels the person maintains, not
  verified residency or retention, so a label that is off reads as something to
  add (a plus before it) and one that is on carries a check. Renderer filtering by provider policy is
  advisory and cannot grant what the host refused; an unavailable provider
  never starts a turn, listed or tagged.

## Driver policy, catalog, and accounts

The provider layer is defined by `@octant/provider-sdk` and implemented in
`apps/server/src/providers`.

- **Tier-1 deep integrations vs honest generic and ACP runtimes (maintainer
  decision, 2026-12-11).** Claude Code, Codex, and the Octant Harness are
  Tier-1 deep integrations receiving full native workflow support. OpenCode,
  Pi and ACP agents keep native setup on by default and use the shared
  contracts. The [Mistral Vibe profile](provider-runtimes.md#mistral-vibe-surface)
  also supports the operations reviewed on `vibe-acp` 3.2.0. Each agent's
  own protocol and observed capabilities determine what the host can offer.
- **Key providers run as themselves.** Claude Code, Codex, Mistral Vibe,
  OpenCode, and every other ACP agent run inside Octant as they run on their
  own, plus Octant's journal and views (maintainer decisions, 2026-10-31 and,
  for the other ACP agents, 2026-11-14). Their native subagents, web
  tools, skills, the person's home configuration, and a trusted Project's
  hooks, MCP servers, and plugins are the person's own setup, so Octant offers
  them rather than switching them off. The switch-offs elsewhere in these
  specifications describe what is built today; each is marked against this
  rule. The person's own setup is on by default at every level, as it is in
  the provider's own app: Octant adds capabilities to a provider and does not
  take its core features away (maintainer decision, 2026-11-14, replacing
  the earlier default that kept it off at Guarded and Reviewed until the
  person turned it on). Each call still meets the thread's
  [guardrail level](approvals.md#guardrail-levels-and-strict): Guarded asks, Reviewed's
  reviewer decides, Full access runs without asking. The person may turn it
  off for an account or a thread; an account turned off also keeps the
  runtime's own web search and fetch off in every mode, Work and Code
  included (maintainer decision, 2026-11-15); a Project's own hooks, MCP servers, and
  plugins load in every Project the person added, because adding it is their
  trust decision, and under Strict only once they allow that Project's code
  (maintainer decision, 2026-11-18; [Project trust](approvals.md#approval-policies)).
  Plan stays read-only and Chat's filesystem and shell stay withheld at
  every level. Octant still journals and shows a native child
  run, marks outside content a native web tool read, and reports each
  feature's capability honestly. A trusted Project, for this rule, is every
  Work or Code Project the person added, and under Strict one whose code the
  person allowed; only the Project's Trusted providers list turns a provider's
  setup on for an account the person turned off. Where the provider keeps its
  own folder-trust list that Octant does not set at launch, that list applies
  as well.

  | Provider     | With the setup off                                                                                                                                                                            | Rule                                                                                                                                                                                                     | Built                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
  | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Claude Code  | Own subagents off; `WebSearch` and `WebFetch` kept only in Work and Code outside Plan, asking below Full access; Project skills off; no setting sources, so home config and skills never read | All on by default: native subagents, web search and fetch, Project and home skills, home settings and a trusted Project's hooks, MCP servers, and plugins; automatic mode as Reviewed's default reviewer | Reviewed with its own reviewer, in Work and Code; subagents (shown as child runs), web search and fetch, home skills, home settings and hooks, and a trusted Project's settings, hooks, skills, MCP servers, and plugins. The account's own MCP servers, claude.ai connectors, and installed plugins start in every Project at every level but Plan, where only the servers the person marked "Read-only — allowed with Plan access" start ([Plan and Chat tool parity](approvals.md#approval-policies)); a Project's `.mcp.json` waits for that Project's trust (maintainer decision, 2026-11-14; [detail](provider-runtimes.md#key-providers)). `EnterWorktree`, `ExitWorktree`, and `REPL` are offered outside Plan and take the shell's approval rules. In Work and Code outside Plan, Claude Code's whole built-in tool set less a short withheld list, with any tool Octant has no rule of its own for asking below Full access (the account's claude.ai service tools included) and session-internal tools such as `ToolSearch` and the task tools running unasked, and no cap on tool calls in a turn ([detail](runtime-claude.md#full-built-in-tool-set)); background commands and `Monitor` command watches, which in Code keep running as live tasks after the person's turn completes, each turn the runtime then starts opened as a runtime-started turn, and in Work are held inside the person's turn ([detail](runtime-claude.md#background-commands-and-runtime-started-turns)); `Workflow` with subagents on, its agents shown as child runs under the call and its run held inside the person's turn ([detail](runtime-claude.md#workflows)); `ScheduleWakeup`, `CronCreate`, `CronList`, and `CronDelete`, answered from the thread's Octant-owned wake-ups ([detail](runtime-claude.md#wake-ups-the-model-schedules)); Claude Code's own `EnterPlanMode` and `ExitPlanMode` in Work and Code as level changes the person approves, applied from the next session, except that entering Plan applies inside the running turn, the gate holding the session to Plan, and that the host itself starts the turn that carries an approved plan out ([detail](runtime-claude.md#plan-mode-as-level-changes)); an empty Code thread started from a session of the same account and folder begun outside Octant, adopted only by the person, journaled, and marked as carrying outside content ([detail](runtime-claude.md#sessions-started-outside-octant)) |
  | Codex        | Own subagents off (the app-server leased with its subagent switches false); Project skills disabled by path; in Chat every person-added tool server switched off by name                      | Own subagents, Project skills, and the person's tool servers on, Chat included; its own approval review as Reviewed's default reviewer                                                                   | Reviewed with its own reviewer, in Work and Code; with the setup on, Project skills on, the person's tool servers on in Chat, and its own subagents at every level, each shown as a child run with its approvals and app-tool calls answered through the parent's approval path; with the account's setup off, its own subagents stay off (the app-server leased with its subagent switches false) unless the thread chose On, the Project lists Codex under Trusted providers, or a Work or Code thread runs at Full access                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
  | Mistral Vibe | Project and home skills off; Project context off. It runs through the ACP bridge either way                                                                                                   | Its own skills, a trusted Project's tools and MCP servers, and its auto-approve mode as Reviewed's default reviewer; first-class with the same promise                                                   | Reviewed with its auto-approve mode, in Work and Code; with the setup on, its skills (registry skills included where the person's configuration opts in), Project context, the account's MCP servers, connectors, and hooks, and a trusted Project's `.vibe` tools, MCP servers, hooks, plugins, and agents; its own subagents in Work and Code outside Plan, shown as child runs; a subagent's request names no tool (3.0.3 source, read 2026-11-14), so its approval says "An agent Mistral Vibe started asks to run a tool. Vibe doesn't say which." with Allow and Deny under the thread's level; a subagent runs as one of the person's own custom or installed agents at every level there, and may approve its own tools as in Vibe itself; Octant cannot see those calls, so each child run names the agent and says so, and a run as any agent but Vibe's read-only `explore` marks the thread as having read outside content (maintainer decisions, 2026-11-14); its `accept-edits` mode at Accept edits in Work and Code; its questions on 3.0.3 through the shared questionnaire (maintainer decision, 2026-11-14). Stays on the ACP bridge by choice ([why](provider-runtimes.md#mistral-vibe-surface))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
  | OpenCode     | Project skills off; Octant's denies outrank the person's saved OpenCode grants; approvals answered `once`. Shell and delegation follow the level in Work as in Code either way                | The person's own OpenCode permission rules apply; "always" allowed; its delegation on; its skills on; Reviewed through Octant Shield                                                                     | With the setup on: its skills on, and a remembered approval in Work answered `always` and saying the grant lives in OpenCode's own store. its delegation followed as child runs, the MCP servers and permission rules in the person's own OpenCode configuration, and a tool the person's rules allow running without a card; Reviewed through Octant Shield at Auto. At every level, Plan included, it reads, finds, searches and lists inside the Project and its extra folders without asking, as Octant's Claude Code file gate allows, with `.env` files and Octant's protected files refused (at Full access only the provider sign-ins, as Octant's own file tools; maintainer decision, 2026-11-15); any other outside folder asks below Full access and is refused in Plan (maintainer decision, 2026-11-14). At Full access it reaches outside folders, and in a trusted Project outside Plan it loads the Project's own `opencode.json(c)` and `.opencode` agents, commands, plugins, and tools as on its own, `OPENCODE_DISABLE_PROJECT_CONFIG` unset, accepting that their rules can override Octant's in that Project ([why](provider-runtimes.md#key-providers); maintainer decision, 2026-11-14). In Plan on both runtimes, its other read-only tools (task list, code search, language server, web fetch and search) run without asking, web reads still marking the thread; edits, shell, delegation and outside folders stay denied (maintainer decision, 2026-11-14)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

  A turn has an origin. A person's send starts one; a runtime may also
  start one by itself when background work it ran finishes or reports.
  Octant never lets the runtime's turn run unseen. In Work and Code the
  person's turn completes when the model's reply is done, and the host keeps
  the session while its background tasks run, shown as live tasks in the
  thread; when the runtime starts a turn by itself on the idle thread, the
  host opens a runtime-started turn for it through the thread's ordinary
  admission, at the thread's level, and that turn reattaches to the kept
  session. The kept session is stopped when its last task ends with no turn
  running, when the person stops the thread or changes its level, model,
  checkout, folder or lifecycle, after the host's background work limit,
  when the runtime's turn cannot be opened, and at shutdown; none of the
  runtime's tool calls is answered before the host has opened its turn.
  Elsewhere (a child run, a single-use session) the person's turn that
  started the work is held open until the work ends, and each turn the
  runtime starts inside it is folded in, bounded by a cap and the
  stalled-turn limit. Either way the turn is marked by the runtime event
  `runtime-turn-started`; Code also journals the operation frame of the same
  name, and Work journals the opened turn as the system's with the host's
  fixed prompt, so the journal records that it was the runtime's and replay
  rebuilds it; it passes the same gate at the same level, and the person's
  stop ends it with the session and every background task in it (maintainer
  decisions, 2026-11-14; built for Claude Code's background commands and
  `Monitor` watches, in Work as in Code, [detail](runtime-claude.md#background-commands-and-runtime-started-turns)).
  A wake-up the runtime asks for at a later time (`ScheduleWakeup`,
  `CronCreate`) is the host's, never the runtime's: the driver records it
  with the host and the runtime's scheduler holds nothing, so nothing fires
  in a session Octant does not see. The host starts that later turn itself,
  in the same thread, as a third origin: a host turn on the runtime's behalf,
  under the host heading `Wake-up you scheduled earlier in this thread:`,
  with the wake-up's journaled `fired` change naming the turn as the record
  of its origin (maintainer decision, 2026-11-14; [Wake-ups](routines.md#wake-ups-a-threads-agent-schedules)).

  Every other ACP agent is a key provider too (maintainer decision,
  2026-11-14): a trusted Project loads the Project entries its launch
  otherwise holds back, Kimi Code reads its home skills, servers, plugins,
  and hooks with the setup, Kilo its own skills, each agent's own subagents
  run in Work and Code outside Plan with an honest approval card for a
  request naming no call Octant saw, and Kimi Code's own reviewed slash
  commands run in every mode; each reports only those features
  ([detail](runtime-acp.md#acp-agents-run-as-themselves)).
  Outside Strict an ACP agent's launch holds back none of those entries, in
  any mode, wherever the session carries the person's setup, as the agent
  loads them on its own (maintainer decision, 2026-11-21, as Google
  Antigravity's profile already did); under Strict the entries stay held
  until the person allows the Project's code. Pi, not a key provider, loads the person's own home Pi skills,
  prompt templates and context files in Work and Code, and their extensions
  outside Plan, by default with no switch yet, with the tools those
  extensions register asking by the thread's level on Pi 1.1.0 and later;
  a Project's own `.pi` resources stay out ([detail](provider-runtimes.md#pi); maintainer
  decision, 2026-11-14). Turning a native feature on never turns on a provider's own
  memory, telemetry, or self-update: telemetry and self-update follow the
  person's two provider switches ([Security and authority](../architecture.md#security-and-authority)),
  which Strict overrides, and the provider's own memory
  follows its own per-account setting, on by default in Work and Code
  outside Plan ([Modes](../architecture.md#modes-chat-work-and-code)).

  How the person turns it off, and trusts a Project (built):

  - **Account.** Settings › Providers & Models shows **Run <provider> as itself** on
    each Claude Code, Codex, OpenCode, and Mistral Vibe account. It sends
    `set-provider-native-setup`, which a local window or a device the host's own person paired sends (maintainer decision, 2026-11-12), and journals
    `provider.instance-native-setup-changed@1` with the account's whole
    record; the field is `nativeSetup` on the instance: absent is on, the
    default, `false` is the person's off, and a `true` left by the earlier
    default reads as on. No configuration change or new account carries it. Any other provider's
    account, and any other ACP agent, is refused, by the policy and by the
    journal's own decoder. Before this default, turning the switch off left
    no stored value, so on upgrade every account reads as running as itself,
    including an account the person had turned off; the person turns it off
    again if they want (maintainer decision, 2026-11-14). An older build
    cannot decode `nativeSetup: false`, so downgrading past this change is
    not supported.
  - **Project.** A Work or Code Project's **Trusted providers** lists the key
    providers whose Project code the person allowed (`nativeProviders` on the
    Project, set by
    `change-project-native-providers` from a local window or a device the host's own person paired, and journaled as
    `project.native-providers-changed@1`). Outside Strict every provider
    already loads the Project's own settings, hooks, MCP servers, plugins,
    and tools, because adding the Project is the person's trust decision
    (maintainer decision, 2026-11-18); under Strict only a listed provider
    does. Listing a provider also turns its own setup on in that Project for
    an account the person turned off. A Chat Project has no folder and holds
    no trust.
  - **Strict prompt.** No trust prompt outside Strict: adding a Project, or
    an extra folder, is the person's trust decision for every agent on its
    threads (maintainer decision, 2026-11-18, replacing the one trust prompt
    per Project of 2026-11-14). Under Strict one prompt per Project asks
    before the Project's own code that can run loads; its instruction files
    load either way. A Work or Code thread reads `project-code` on
    `POST /api/providers/thread-native-setup`, which a local window and a
    paired device may read and which changes nothing; the host answers from
    the thread's Project and provider account whether the Project root holds
    that provider's own Project code and whether the Project trusts it
    (`projectCodeTrust` in `@octant/domain`, from file presence only; outside
    Strict every Project does, `projectTrustsProvider`). The
    entries are the ones each driver keeps out until the Project is trusted:
    Claude Code's `.claude/settings.json`, `.claude/settings.local.json`,
    `.mcp.json`, and `.claude/skills`; Mistral Vibe's `.vibe/config.toml`,
    `.vibe/hooks.toml`, `.vibe/plugins`, `.vibe/tools`, and `.vibe/agents`.
    OpenCode's `opencode.jsonc`, `opencode.json`, `.opencode/opencode.jsonc`,
    and `.opencode/opencode.json` (maintainer decision, 2026-11-14). Codex
    lists `.codex/config.toml`: Codex loads it in every Project folder it is
    told is trusted, which outside Plan is every one, so a Strict Codex
    thread whose Project holds the file and has not allowed its code is
    refused before its thread starts (maintainer decision, 2026-11-18; built,
    [Provider runtimes: Codex](runtime-codex.md)). Any other
    provider answers none.
    A Strict thread's untrusted Project code is said in its composer's pill
    ([Thread view](thread-view.md#project-trust-prompt)): **Allow
    Project code** lists every key provider under Trusted providers with the
    same `change-project-native-providers` command, under the same authority
    rule, so one confirmation covers the Project, and **Not now** hides the
    prompt for that Project in this viewer's browser storage. The thread's
    next session or turn loads the Project's code, because the host resolves
    trust for every session it starts or resumes.
  - **Thread.** Each Chat, Work, and Code thread of a key provider carries its
    own choice: Account default, On, or Off (the **Provider tools** row of the
    thread's info panel). `set` on `POST /api/providers/thread-native-setup`
    sends it, from a local window or a device the host's own person paired (maintainer decision, 2026-11-12; the host refuses a provider account that is not a key provider's), and
    journals `thread.native-setup-changed@1` on the thread's own
    `thread-native-setup` aggregate; the host reads it again at the thread's
    next turn. On counts like the account switch but never grants a Project's
    code, which still needs the Project's trust. Off loads none of the
    provider's own setup in that thread at any level, Full access included.
  - **Resolution.** For every Chat, Work, and Code session it starts or
    resumes, the host reads both from the journal and resolves one
    `ProviderNativeSetup` (`resolveProviderNativeSetup` in
    `@octant/domain`): nothing for a provider that is not a key provider;
    nothing at Guarded and Reviewed unless the account, the Project, or the
    thread's On choice allows it; on at Full access unless the thread chose
    Off. An account turned off never resolves the runtime's own web search
    and fetch (`webTools`) on, in any mode and at any level: Full access, a
    trusted Project, and the thread's On turn the rest on without them
    (maintainer decision, 2026-11-15). Plan leaves the account's tool servers, hooks,
    and the Project's code off; Chat leaves hooks and the Project's code off
    and keeps the account's tool servers, which is the switch's own note.
    The Project's code loads in every Project the person added outside
    Strict (`projectAddedTrusts`), which never turns the rest of the setup on
    by itself, and under Strict only for a provider the Project lists, at
    every level, Full access included. A single-use request, a child run Octant itself starts, and a
    hand-off carry none, so they keep today's switch-offs. The session
    carries the result to the driver (`nativeSetup` on
    `ProviderSessionStart` and `ProviderSessionResume`), and a driver turns
    on only the features its `nativeSetup` capability reports supported.

- **Project provider policy.** A Project allows all providers (the default),
  an explicit list of provider instances, or `eu-zdr`: a provider instance or
  its selected model must carry an `eu` or a `zdr` data tag. Either tag
  suffices, as the Project page says; `eu-zdr` does not by itself guarantee
  zero retention. The host checks the policy before every Work and Code turn
  and handoff, including child runs, and refuses a disallowed provider.

- **Driver interface.** A `ProviderDriver` exposes `probe` (readiness and
  capability report without side effects), `acquire` (a `ProviderConnection`
  for a workspace), and tool verification. OpenCode and ACP probe refusals
  carry a closed Octant-authored `reason` plus bounded process diagnostics;
  free-form driver or provider text does not cross to clients, and Settings
  maps the reason to copy and next-step guidance. A version check may show
  its structured minimum version in provider readiness; free-form probe text
  remains redacted. HTTP endpoint drivers (OpenAI-compatible,
  Anthropic-compatible, Azure AI Foundry, Ollama) fail only with fixed
  Octant-authored sentences that carry no response body or credential, so a
  failed probe keeps that sentence on the observation and it survives a
  reload. A Claude Code check that does not finish says why in Octant's own
  words (the runtime exited, could not be started, or could not reach Claude),
  so an account that reads "Degraded" always comes with its reason. An answer that is not the expected protocol (an HTML page, a body
  that is not a model list) is `incompatible`, not `degraded`. Readiness
  otherwise follows the driver's failure category, so an unreachable
  endpoint is `unavailable`, and so is an OpenAI-compatible,
  Anthropic-compatible, or Ollama endpoint answering a timeout, overload or
  gateway status (HTTP 408, 500, 502, 503, 504, 529). A connection
  offers `subscribe` — a
  scoped subscription to its normalized events, established before a caller
  sends so a provider that answers immediately is not missed — plus
  `start`, `resume`, `send`, `interrupt`, `stop`, `answerApproval`,
  `answerUserInput`, and `answerTool`, with optional current-turn `steer`. Every driver passes
  the shared conformance harness (chat, child-agent, and context-facts
  suites) before it is selectable.
- **Probe scheduling.** Operations on one provider instance run one at a time.
  A probe asked for while another probe of that instance is running joins it
  and shares its result, unless an enable or configuration change queued after
  it, which gets a fresh probe; so a slow endpoint costs one round trip however
  many surfaces ask. The host's HTTP listener allows a request 255 seconds
  (Bun's maximum) without bytes, because a probe or tool verification answers
  only when the endpoint does; the endpoint's own deadlines bound the wait.
  A direct-endpoint model list shows the models a person configured under their
  own heading ahead of the ones the endpoint reports.
- **Model configuration.** Model variants may carry normalized family and choice
  labels (for example a Fusion lead and sidekick). Choosing a label binds an
  already advertised model id; the renderer never constructs provider ids or
  adds combinations. Reasoning and other model settings remain declared options,
  validated by the server and applied before both new and resumed sessions send.
  Devin discovery selects each advertised model in a disposable, non-generating
  ACP session to obtain its own effort and speed choices. This can take tens of
  seconds for a large catalog. An explicit model-unavailable refusal omits only
  that model from the selectable catalog; authentication, configuration, transport,
  timeout, and protocol failures still fail discovery. Its model-config options exclude model and mode:
  they cannot change thread access, workspace roots, or approval policy. A choice
  the runtime stops offering or fails to confirm refuses session startup rather
  than silently falling back. Fusion remains a provider-owned model pairing;
  native subagent tools stay disabled and Octant still owns AgentRun delegation.
- **Registry.** Providers are multi-instance: each instance has a stable id,
  driver kind, configuration, readiness state, model list, capability report,
  and environment policy. A selected model is `{ hostId, providerInstanceId,
  modelId }`, and the model picker is provider-first. Each Claude instance is
  one account. An account is a provider instance with a display name, an
  accent, an Octant-assigned provider-owned state directory, and a
  sign-in command. Each CLI driver that supports more than one account
  declares one account profile: the environment variables that point
  the CLI at that state directory, the default host directory, the
  assigned-directory pattern for extra accounts
  (`~/.<provider>-accounts/<instanceId>`), the sign-in and status
  commands, and whether multi-account is supported. Settings, the
  model picker, thread pinning, and usage history are written against
  that profile. Octant never reads, stores, or injects that provider's
  credentials.
  Claude and Codex plan usage limits (rolling windows, per-model weekly,
  overage) come only from the provider's own process: session
  `rate-limit-window` events, or a process reading a person asks for.
  Devin, OpenCode Go, and Mistral Vibe have no such channel in their
  runtimes, so their plan windows come from the account usage endpoint
  under the account usage endpoint rule in
  [Security and authority](../architecture.md#security-and-authority). The Claude
  reading starts
  the provider's process, so it is made only on an explicit refresh
  (`onDemand` on the context-facts input), never on the schedule or
  before a turn. Observed with Claude Code 2.1.296, a process started
  only for the question holds no windows until it has made a model
  request, and answers with none; that is no answer, and the last
  snapshot stays. Claude Code 2.1.301 can also report
  `rate_limits_available: false` in that cold process. For a subscription
  account this means unavailable usage, not that a plan does not apply.
  Only explicit API-key or gateway authentication establishes the no-plan state.
  For Claude and Codex, Octant never reads a token or credential file
  to fetch those numbers, and never calls a vendor usage endpoint
  itself. Each account keeps its own snapshot, keyed by
  the instance and the state directory that session ran under. The
  snapshots live in `providers/plan-usage.json` in the host store,
  readable by its owner only and listed in the host data map; removing
  an account removes its snapshots. An
  API-key account reports that plan limits do not apply rather than
  drawing empty bars, also when it kept the directory it had as a
  subscription account. Overage reads as in use once something was
  spent, not when it is merely switched on. A failed or missing
  refresh keeps the last snapshot and shows its age. Every provider
  instance's last plan-limit reading, whatever its source, is also saved
  in `providers/usage-readings.json` (owner-only, listed in the host data
  map), so the rail's usage ring shows it after a host restart as a past
  observation with its original `observedAt`. A restored reading is
  never refreshed by starting a provider: the launch pass and the
  schedule leave it as it is, and the first fresh evidence (a turn's
  report or a refresh a person asked for) replaces it. Windows and
  buckets whose reset has passed are dropped on restore, and a reading
  of an instance that was removed or disabled is not shown and is
  forgotten. Claude is the first adopter.
  Claude is the first adopter (`CLAUDE_CONFIG_DIR` and
  `CLAUDE_SECURESTORAGE_CONFIG_DIR`, default `~/.claude`, extras
  `~/.claude-accounts/<instanceId>`, `claude auth login` /
  `claude auth status`). Codex uses the same profile
  (`CODEX_HOME`, default `~/.codex`, extras
  `~/.codex-accounts/<instanceId>`, `codex login` /
  `codex login status`). Octant never reads Codex `auth.json` or
  the keyring, and never writes `cli_auth_credentials_store` into
  the user's config: Codex names its keyring entry by a hash of the
  canonical `CODEX_HOME` path (read in the Codex source at
  `rust-v0.162.1`), so two homes hold two logins without forcing
  file storage. The first account holds the host profile, and a new
  account takes it again once no account holds it. The first
  account keeps inherited `OPENAI_API_KEY` and the other Codex
  auth variables (existing installs authenticate that way). Extra
  assigned homes strip those variables so they cannot share the
  host key, and strip `CODEX_SQLITE_HOME` so their thread state
  database is not the host's. Under Strict no account receives the
  AWS profile or shared-config variables (`AWS_PROFILE`,
  `AWS_CONFIG_FILE`, `AWS_SHARED_CREDENTIALS_FILE`) unless the
  person let them through; a Bedrock sign-in follows the
  rule under the confinement matrix in
  [security and authority](../architecture.md#security-and-authority). An
  explicit API-key instance still receives only the
  broker-resolved key. Each Codex account has its own
  app-server processes and never shares one with another
  account. Below Full access each runs under Octant's profile under
  Strict, in Plan and in Chat. That launch receives the account
  `CODEX_HOME`, and an inherited `CODEX_SQLITE_HOME` for the first account.
  Outside Strict, a Plan or Chat launch may also read the person's AWS
  profile files. Extra Claude accounts are a
  maintainer-approved exception to the rule that a CLI uses its
  documented host profile and does not take a second login:
  two logins cannot share one profile without sharing credentials and
  session history. The implicit first subscription account keeps the
  host profile (`~/.claude`, or the inherited host overlay). Every
  extra account, and every API-key or gateway account, uses its assigned leaf.
  A gateway account (maintainer decision, 2026-11-18; built) launches with
  `ANTHROPIC_BASE_URL` set to its own gateway address and
  `ANTHROPIC_AUTH_TOKEN` set to its broker-resolved token, under Strict and
  outside it, and no other account receives either
  ([Claude gateway accounts](model-endpoints.md#claude-gateway-accounts)).
  A leftover custom directory keeps working until the person
  explicitly re-assigns it; Octant never silently points that login
  at another path. Removing an account leaves its assigned directory
  in place, with that account's sign-in and history: Octant says
  where it is, the host data map lists `~/.claude-accounts` and
  `~/.codex-accounts`, and
  deleting it is the person's step. An accent is presentation only:
  changing it alone neither stops a running session nor resets the
  account's readiness. Sign-in is the unmodified CLI command for that
  account, run under its directory: by the person in their own
  terminal (`octant account sign-in <account>` runs it there), or by
  the host from the account's Settings card or Add provider. A local
  window uses `codex login`. For an authenticated Full device the host
  chooses [device sign-in](https://developers.openai.com/codex/auth/)
  (`codex login --device-auth`) so the browser on the device needs no
  callback to the host. Settings shows the one-time code to enter at
  `https://auth.openai.com/codex/device`. The ChatGPT account or workspace
  must allow device codes. A regular browser callback is never substituted.
  Claude Code runs `claude auth login` on the selected computer. Octant
  offers its browser link and sends a pasted code once to the waiting CLI.
  The same controls serve [both Google sign-in choices](runtime-acp.md#google-antigravity)
  and [supported separate ACP accounts](runtime-acp.md#separate-acp-account-sign-in).
  Each separate login runs inside its assigned directory.
  The client sends the version of the account it displayed.
  The host checks it before starting and binds CLI prompts to the account,
  login type and version before accepting a code. A client without a version
  cannot start a Google or separate ACP sign-in because the row could have switched between
  a separate login and the computer's shared personal login.
  The CLI keeps the login. No page, code, or raw output goes into the journal,
  the usage record, or settings sync. One sign-in runs per account. It stops
  on cancellation, after ten minutes, when another starts, when the account
  changes or is removed, or when the host exits. Where available, sign-out runs the CLI's own `logout` (Claude
  Code's `auth logout`) under the same account after confirmation. The host
  refuses this action for separate ACP accounts because the command
  could clear a different login. Sign-out leaves Octant's stored keys
  and provider configuration intact. The host refuses to start sign-in or
  sign-out while the login has an active runtime session. It retires parked
  processes and clears observations, model evidence and cached limits for
  every instance sharing the login as soon as the CLI succeeds, even if
  Settings closes or the device disconnects before its next check. The host
  tells the client which instances changed so it can discard stale models
  and late checks for the previous account. An extra Claude account's
  sign-in gets the account's isolated environment,
  so an inherited Claude credential cannot sign it in. Connection
  check uses what the CLI or SDK reports. Two instances of the same driver cannot share one
  effective state directory after trailing-slash identity, including
  when a host overlay points two instances at the same existing
  directory. A relative inherited overlay refuses only that implicit
  directory-less subscription account. A replayed extra subscription
  that still omits a stored directory stays unusable until it has
  its own assigned leaf, so it cannot launch against the default
  login. A confined Plan launch refuses an account directory that
  is the checkout, sits inside it, or is an ancestor of it.
  Plan stays read-only for the project and checkout. A confined Plan
  Claude launch reads that assigned leaf and writes only its runtime
  folders, plus the launch temporary directory, as the
  [security section](provider-capabilities.md#provider-capability-matrix) states. On macOS, an account
  with no assigned directory also reads the one file `~/.claude.json`: refused
  it, the runtime retries for about six seconds, longer than the sign-in probe
  waits.
  A thread stays on its instance until the person moves it: the thread's
  **Move to account…** action (Chat's thread menu; the thread info panel in
  Work and Code) or the model picker moves it to another account, and the
  next turn starts there. Until that turn, the move dialog and the composer's
  boundary ([Thread view: Context handoffs](thread-view.md#context-handoffs))
  say the session is copied when it can be and the conversation goes as text
  otherwise, for a provider whose driver can copy one (Claude Code); for every
  other provider, and for a thread that holds no session the host could copy
  (a branch or fork that has run no turn of its own, a thread rewound since
  its last turn, one whose last turn stopped before its session started or
  before its own handoff finished, one whose session ran in another folder
  (a Code thread moved into its own worktree), a Code thread in a Project on
  a server, or
  a thread whose last reply ran on another provider than the account it is on
  now), they say a new session starts from text, which is all the host does
  there. A listed account that already holds the session the next message
  would take up is named in the dialog as the one it continues on, with
  nothing handed over. A move between two accounts of the same provider
  keeps the provider's own session (maintainer decision, 2026-11-17, which
  reversed the text-only rule for these moves: the person moving between
  their own accounts expects the conversation to go on as it was, with its
  tool activity and prompt cache). The first turn on the new account, before
  the session decision, has the new account's driver copy, through the
  provider-neutral `nativeSessions.carry` port of the provider SDK, exactly
  that session's files from the old account's directory (`CLAUDE_CONFIG_DIR`, default `~/.claude`) into the new
  one's: `projects/<folder>/<session>.jsonl`, the session's own folder beside
  it and `file-history/<session>/` when present, the folder named after the
  canonical working directory so it is the same for both accounts on one
  host. The new account's driver then takes the copy up as it takes up any
  session begun outside Octant (`nativeSessions.adopt`), and the turn resumes
  it through the ordinary exact-resume checks; the handoff record is
  `account-move` (Chat and Work) or `account-move-native-session` (Code),
  with `nativeSessionTransferred: true` and the account it came from, so the
  marker still names the change. The copy runs in the host process, never in
  an agent's sandbox, so no sandbox profile grants one account's directory to
  another's session. It refuses a session id that is not a UUID, a symbolic
  link anywhere below either account directory, a file resolving outside its
  account, account directories inside one another, and a differing file
  already in the new account (an identical one is left alone, so a repeated
  move does not refuse itself); it lists nothing but that session's three
  paths, skips sign-in and settings file names, writes files `0600` and
  folders `0700`, and removes what it wrote when it or the adoption fails.
  Codex is not carried: its rollout file is not the whole of a thread's
  record and its driver has no way to take a thread up in another account.
  When the copy cannot be made (an account removed, a provider that cannot
  carry, a refused copy or adoption), the turn carries the disclosed handoff of
  [Stop reasons and handoffs](provider-sessions.md#stop-reasons)
  with the reason (`accountMoveTextCause`), and a move to another provider
  always does. The host accepts the move only from the
  person, at a window or on a device they paired, and only while no turn runs
  and no model pool is on (the pool names the current account); a move from a
  routine, the host itself or an agent is refused. The person may also set,
  per thread, **On usage limit → Hand off to** one named account of the same
  provider (journaled, person-only, refused while a model pool is on). When a
  turn then stops on a usage limit the provider itself reported, the host
  moves the thread to that account by the same provider change, so the next
  turn carries the same disclosed handoff, and records on the thread which
  account hit its limit and where the conversation went. It acts at most once
  per stopped turn and only toward the account the person named; when that
  account is missing, turned off, cannot take the model, or is the account
  that just hit its limit (so it is limited too), the host does not move the
  thread and records why, and the thread info panel shows it. The person may
  also turn on **And continue there** for the thread. It is journaled with the
  opt-in, set by the person only, and off by default (maintainer decision,
  2026-12-13). After such a move the host sends the stopped turn's own prompt
  once on the named account, as the host and journaled as the `system` actor,
  through the mode's ordinary turn admission, the same path Resume at reset
  takes. The spend ceiling, the level or Plan the stopped turn was held at,
  Work's mode switch, Project access and compaction all still apply. The host
  records on the thread whether the turn continued or why not. It never
  continues on any other account. It does not continue when a newer turn has
  replaced the stopped one, the thread moved again, or the account's sign-in
  refuses unattended runs. That last refusal is the one every turn the host
  starts as itself meets on such a sign-in, and keeps the hard line that
  providers report capabilities honestly and fail closed
  ([Hard lines](../architecture.md#hard-lines)). A continued turn that stops
  on a limit too only records that. Without the check, the handoff never starts the next turn
  (maintainer decision, 2026-11-14). Either move, the person's or the opt-in's, made while
  the latest turn is parked on the old account's usage limit records that
  turn as released on the provider change (`releasedStopId`): the turn keeps
  its limit in history, and the message queue, the composer and the thread
  view stop treating it as waiting, so the next message goes to the new
  account. A thread a person started never moves on its own: without the
  opt-in a limited thread waits on its account as before, so there is no
  silent, unchosen or open-ended failover, rotation, or load-balancing between
  accounts for it (maintainer decision, 2026-11-14). A thread a role runs, a
  coordinator's worker whose model the roles chose, may move under its
  role's list, which is the person's chosen order and so their consent
  (maintainer decision, 2026-11-15). The host moves such a worker by the same
  provider change, journaled as the host, in two cases. When its first turn
  fails for availability before any output or tool call, it moves to the next
  model of its role's list and the opening prompt is sent again; it stops
  when every listed model has failed once
  ([Coordinator threads: Choosing the worker's model](coordinator-threads.md#choosing-the-workers-model)).
  When a running worker's model stops on a usage limit or an outage and its
  role's **Continue on the fallback if the model stops** is on (the default),
  it moves to the next eligible model after the current one, with the
  choice recorded as `continued-on-fallback`, and one host turn under the
  ordinary admission continues the work and names the old and new model and
  account and why; the worker row and a state notice to the coordinator
  disclose it. The walk only goes forward, so a worker moves through its list
  at most once and then pauses as before, and it never reaches a model outside
  the roles. A coordinator, a worker on a model a person picked or with the
  person's own usage-limit hand-off, a thread settled, marked Done, snoozed
  or archived, and a role with the box off are never moved, and a move never
  goes into or within a role that has **Ask before using**
  ([Coordinator threads: Running workers](coordinator-threads.md#running-workers)).
  Discovery can find
  installed runtimes and auto-register them. On first run, a detected Claude
  Code or Codex instance is created enabled; every other detected runtime
  is created disabled. Discovery never installs or updates runtimes (only the
  person's click installs a missing Claude Code, Codex or Google Antigravity,
  [Provider runtimes: Installing a missing runtime](provider-runtimes.md#installing-a-missing-runtime)), never
  toggles an existing instance, and never treats enablement as readiness. A
  runtime created from a scan saves the launcher the scan examined, not the
  versioned file it resolves to, and a scan points an existing runtime whose
  saved binary no longer exists at the launcher it found for the same driver,
  changing nothing else about it.
  With **Package downloads** on, Providers settings may check a runtime's
  newest published version with one npm `dist-tags` request, cached for a
  day. Only the person's click runs the provider's own updater, per
  [Runtime updates](provider-runtimes.md#runtime-updates).
- **Default account names.** Discovery names an account for its runtime ("Codex",
  "OpenCode"). An account saved earlier as exactly "Codex CLI" on the codex driver or
  "OpenCode CLI" on the opencode driver is renamed once when the host starts, through
  the same rename command and `provider.instance-renamed@1` event a person's edit
  produces, after the provider projection is read and before a scan registers any
  account. Any other name is never touched, an account that already has a rename in its
  journal keeps its name (so renaming it back sticks), a name another account holds is
  skipped, and a refusal is logged and never fails startup.
- **Provider catalog.** Settings › Providers & Models › Provider catalog lists the bundled
  provider-driver packages (`bundledProviderDriverCatalog` in
  `@octant/plugin-host`). Each entry is validated against the public
  `ProviderDriverCatalogEntry` schema, which `@octant/plugin-api` re-exports
  from contracts. An entry is only a driver's manifest. It refuses excess
  properties (no install, trust, enable, credential, or capability claims),
  declared capabilities, contributions, a second component, an entry point
  other than `builtin:provider-driver/<kind>`, and any source other than
  `bundled`. Historical `outside-*` instances remain readable but unavailable.
  They supply no models, media profiles or tools
  ([retired packages and replay](extensions.md#extensions-and-skills)).
  The catalog reads installation and trust from the activation context
  that admits the driver; it never sets them. `resolveProviderCatalogState` in
  `@octant/domain` derives available, enabled, signed in, and ready separately.
  It reads the registry, the last observations, and the last scan, with each
  driver's modes, agent loop, and sandbox (who confines a runtime, held to the
  confinement matrix by `providerProcessConfinement.test.ts`), and picks one next step that acts on the
  configured instance when one exists. Opening the catalog starts nothing. A
  scan, connect, enable, or connection check runs only from its step's button,
  and sign-in, Locate binary, and credentials stay on the runtime's own card.
  The card may also point its runtime at a binary the latest scan found, when
  its saved one is missing or incompatible: the `locate-binary` command then
  names a scanned path instead of a picker receipt, and the host takes it only
  if it is a candidate of that driver kind from its own scan, checking it
  exactly as it checks a picked file. A device acting as the host's person at
  Full access can make this choice over
  `POST /api/providers/discovery/use-scanned-binary`. That route accepts only
  a scan choice and records the device on the change. The picker and its
  receipts stay local.
  Discovery keeps one provider per driver family, as auto-registration does:
  a discovery connect for a driver that already has a provider returns that
  provider instead of creating a second one, and leaves its switch unchanged.
  Ollama is set up as an endpoint, never from the scan.
- **Driver families.** Direct HTTP drivers (OpenAI-compatible and Anthropic-
  compatible, each with a key or the organization's own sign-in, Azure AI
  Foundry with an API key or a directory sign-in, Ollama),
  image HTTP profiles
  (OpenAI Image and Gemini native image — never selectable as Chat, Work, or
  Code turn drivers), SDK/RPC drivers (Claude Agent SDK, Codex app-server,
  OpenCode, Pi, and [Oh My Pi](provider-runtimes.md#oh-my-pi)), and ACP-based agent CLIs
  (Kilo, Devin, Mistral Vibe, Kimi Code, Grok Build, Goose, GLM Agent, Gemini CLI,
  GitHub Copilot, Cline, Qwen Code, fx).
  An [external OpenCode account](provider-runtimes.md#opencode) keeps its
  server origin fixed. It stores the password in the host credential store
  and offers no Octant tool bridge. Changing servers takes a new account.
  Local OpenCode's minimum release, written session posture, tool-bridge
  registration, event mapping, approvals, and readiness probe are specified in
  [Provider runtimes](provider-runtimes.md#opencode-2-on-the-persons-own-configuration). Their boundaries:
  each launch writes its posture into its connection-private configuration,
  and a launch that names no posture denies all; the tool bridge serves one
  session and refuses a call that names another; an approval is answered
  `once`, and in a folder thread `always` only when the host's default is `project-default`
  and the person let OpenCode run as itself, with the approval saying the grant
  lives in OpenCode's own store; Octant's denies outrank grants saved in
  OpenCode itself, and the person's own deny rules, a catch-all and an
  outside-folder deny included, hold at every level; app-managed tools are
  reported `supported` only for the exact releases the
  hostile-configuration check covered, and as mixed at Full access and, for a
  Work or Code thread, outside Strict below it
  ([detail](provider-runtimes.md#octants-tools-outside-strict)); under
  Strict the launch receives a fixed environment list plus the names the
  person let through
  ([detail](provider-runtimes.md#opencodes-environment-under-strict));
  and an event Octant
  does not map is ignored. From 2.4.1, outside Strict, a Work or Code session
  outside Plan runs on the person's own OpenCode configuration with Octant's
  permission rules layered on top
  ([detail](provider-runtimes.md#opencode-2-on-the-persons-own-configuration)). fx runs in a per-instance managed
  home because its ACP entrypoint exposes no profile-path variable. fx is refused in Chat
  and Plan before any process starts, runs its `ask` mode below Full access
  and `code` only on Full access, authenticates only with a broker-held AI
  Gateway API key, and cannot read or write the Project root's `AGENTS.md`,
  `.mcp.json`, `.fx.json`, `.agents`, or `.claude/skills`. fx is offered
  (maintainer decision, 2026-10-31). Measured 2026-10-28 on fx 0.0.15, fx
  loads TLS roots by reading `/Library/Keychains/System.keychain` and aborts
  certificate loading when the deny-default Seatbelt profile denies it,
  instead of falling back to `/etc/ssl/cert.pem`, so it could not reach the
  AI Gateway. A sandboxed fx launch below Full access on macOS may therefore
  read that one file. The rule is a literal read emitted after the Keychain and
  built-in secret-file denials, so neither overrides it, while a path the
  person protects in Settings still does; nothing grants a write
  beneath `/Library`, and no other runtime gets it. The rest of
  `/Library/Keychains`, the person's own `~/Library/Keychains`, every other
  secret path, and `/var/db/SystemKey` stay denied. The risk is low: the file
  is world-readable on macOS, and its item secrets are encrypted with the
  root-only `/var/db/SystemKey`, so the read yields public certificates and
  ciphertext. At Full access fx runs unsandboxed like every runtime. From
  2026-10-29 to 2026-10-31 fx was withheld instead; the withheld-driver
  mechanism remains and holds no driver.
  Generation itself is a journaled job with adapters for the dedicated image
  kinds `openai-image`, `gemini-native-image`, `bfl-image` (Black Forest Labs),
  and `ideogram-image`, and for an OpenAI-compatible custom image source, a
  bounded generated-image attachment scope, and usage rows attributed as
  `image-generation` (a provider that returns no token counts leaves its row
  `unavailable`, never a measured zero; OpenAI and an OpenAI-compatible source
  report `usage.input_tokens` and `output_tokens`, and Gemini reports
  `usageMetadata.promptTokenCount` as input and `candidatesTokenCount` plus
  `thoughtsTokenCount` as output, while Black Forest Labs and Ideogram return
  no token counts. No image response states a cost in US dollars — Black
  Forest Labs states one in its own credits — so an image row is never
  `provider-recorded`; Octant records an `api-estimate` from its own image rate
  table ([Spend ceilings](provider-usage.md#spend-ceilings-and-accounting)), and
  an image with no known rate stays unpriced; a job cancelled after its provider returned images keeps its row with those images counted, as a completed job does, since they were billed, even though the cancellation removes the images themselves; a job refused or failed after its provider answered leaves one unreported, unpriced row with no image units, since it may have been billed; and a job that failed before any provider answer, or was cancelled before images came back, leaves none; Usage lists each job with its provider, model, and quality, under the Project and mode of the thread it was made in, and a library job is unfiled). Thread-scoped generation — from both the composer/manual route and the agent tool — is admitted against the thread's and its current Project's configured spend ceilings before provider dispatch (`ImageJobService.enqueue`), independently of the in-thread cost confirmation card; host-wide `image-library` jobs carry no thread or Project ceiling. A job uses exactly one profile; a safety refusal ends it
  and is never retried elsewhere, and one per-image safety failure refuses
  the whole result; a driver that cannot honour the image count or the
  references fails closed as invalid configuration. A custom image source is
  a provider, model and label from a bounded list, accepted only as an exact
  listed pair, and a removed or disabled instance fails with a reason, never
  falling back. A job found queued or running after a
  restart fails as interrupted and is never resent. A stored image must fit
  20 MiB and, when its header declares dimensions, 16,384 pixels a side and
  100 million pixels in all; a full disk fails the job with a plain cause and
  leaves no partial file. Adapters accept only
  inline image bytes, and the journal holds attachment references and a
  prompt hash, never image bytes or prompt text.
  Image providers reach the job service through the provider-sdk image seam
  (`@octant/provider-sdk/image-generation`): a driver builds one profile's
  adapter from the profile and capability-scoped ports, never from host
  internals. The ports are one provider call the host authenticates with a
  key leased from the profile's key pool (the adapter names only the header,
  and a refused key cools down as for any other call), the bounded
  approved-URL fetch, and the host's generated-image media-type check; size,
  time, and redirect bounds are the host's, with the response bound sized for
  base64 images. The credential goes only over HTTPS to the hosts the driver
  declares in code, or to the origin of a base URL the person configured; the
  host refuses any other URL before it reads the key. Bundled image drivers pass the
  same plugin-host activation ladder as provider drivers but stay out of the
  chat-driver catalog, and a profile whose image driver plugin is disabled
  fails its jobs as unsupported before any provider call. The seam's
  conformance harness proves a driver stops before calling out when cancelled
  or given an empty prompt, records unreachable providers and unexpected
  errors as sanitized failures, and returns only bytes the host's media-type
  check accepted.
  The OpenAI, Gemini, Black Forest Labs and Ideogram drivers ship in-tree.
  A test restricts their imports to `@octant/contracts` and the image seam.
  The declared hosts are `api.openai.com`, `generativelanguage.googleapis.com`, `*.bfl.ai` (its
  polling URLs name regional subdomains), and `api.ideogram.ai`. The OpenAI
  and Gemini endpoints stay fixed, with no base URL. The Black Forest Labs and
  Ideogram profiles take an optional
  base URL (HTTPS, or HTTP on loopback), absent meaning the provider's own
  endpoint; setting, moving, or clearing it deletes the stored key first, as
  for any endpoint. The signed-URL exception stays bound to the provider's
  own result: the image is fetched exactly at the URL the provider's
  authenticated response named, without the credential, and a configured
  base URL neither rewrites that URL to the base URL's host nor approves
  any other URL on that host. That download connects only to an address it
  has just checked (maintainer decision, 2026-11-22): the name is resolved
  once, every answer must be publicly routable except on the profile's own
  configured base URL origin, and the socket opens to that same answer, on a
  fresh connection, with the original name kept as `Host` and as the TLS
  server name the certificate is verified against. No redirect is followed,
  so the first hop is the only one. This closes DNS rebinding between the
  check and the fetch.
  The **Image generator** surface (opened from Artifacts, host-wide `image-library`
  scope;
  any registered window may use the `image-library` scope, while thread scopes
  keep thread authority and the agent tool generates only into its own thread)
  and an app-managed `octant_create_image` tool invoke that job service
  through `/api/image/` when an enabled image profile exists. This can be a
  dedicated image provider or a custom image source named in Settings ›
  Voice, images & video. Every renderer surface lists both. The
  composer of an open Chat, Work, or Code thread also carries a **Create
  image…** icon beside attach and dictate. It opens the same generation sheet,
  scoped to that thread, so the result lands there as a thread artifact. The
  sheet asks for the prompt first; the profile, model, quality, size or shape
  and count stand in rows under it, and while a job runs each picture is awaited
  in a frame of the shape that was asked for. The Image generator's page opens
  with the same questions, the prompt first and the rest on one line under it,
  and shows what was made below as pictures.
  The agent's tool is offered in Chat, Work, and Code turns whose provider
  carries app-managed tools (never a Side Chat; in a turn the host runs as
  itself, such as a routine's, only in a thread with a folder or a checkout
  whose Project holds a kept choice when the turn starts, since nobody could
  answer its card), and only while
  an enabled image profile exists; every
  provider is also told, in the turn's tool host lines, to call it for a
  picture instead of drawing one as SVG or HTML. A call spends nothing by
  itself: the host's shared service holds the offer for the window whose turn
  asked. It pairs each kind of offer with its own card and decision rule. A
  local window or a device paired by the host's person sees only its own
  offers, and the host checks that it can still open the thread before
  accepting one answer that fits the offer's kind. A person-paired browser
  can view and download finished images in threads it can open, not the
  host's image library. The host checks access again for each part of an
  image; reading it grants no authority to revise it or save a host file.
  Waiting offers are held
  only in host memory and are never replayed after a restart. The image card
  is where the person picks the profile and model,
  lets the agent draw the visual itself, or cancels. Generate runs only a
  profile and model the host can run when the answer arrives, checked again
  before the job is queued. The "do not ask again" choice keeps that
  profile and model, is journaled per Project and survives a restart, and a
  routine in that Project may use it (maintainer request, 2026-11-12). It is
  the Project's `imageGenerationChoice`, changed by
  `project.image-generation-choice-changed@1`: the host journals it when the
  card's answer asks, every thread of the Project then generates with it
  without a card at every level, and Project Overview names the kept model
  with "Ask again", which drops it. A local window or a Full person-paired
  device sets or drops it and answers the card (maintainer decision,
  2026-11-12; built for local windows and Full person-paired browsers under
  Default access and Chat generation choices, journaled as that device, while
  restricted, read-only, unproved, and agent-grant sessions are refused).
  A Chat thread
  outside a Project has no Project to hold a choice and keeps it for that
  thread in host memory, so a restart asks again there. At Full access a
  call with no kept choice also skips the card when exactly one image
  profile is ready, and generates on that profile's default model: the
  agent's own model suggestion is not a person's choice
  (`imageGenerationWithoutAsking` in `@octant/domain`). A kept choice the
  host can no longer run is dropped and asked again rather than swapped, at
  Full access too; in a turn nobody attends the call then starts nothing. An
  offer waits with no expiry and is given up when its turn stops, its thread
  is archived, or its window goes away; the pending-requests read (Needs
  you) lists it to that window as a waiting ask whose row opens the thread,
  where the person picks the model (maintainer decision, 2026-11-13). Plan
  refuses the call,
  because a generation calls a paid provider and stores the result.
  After Generate the call waits up to two minutes for the job. A finished job
  answers with each image's attachment id, and the images themselves through
  the provider's tool-image channel when the turn's model reads images and an
  image is a PNG or JPEG within that channel's bound; the result says when one
  was left out. A job still running when the wait ends answers that it is
  generating, and a failed one gives the provider's reason. A thread draws
  each image job after the turn the person opened at or before the job was
  queued, by the rule its Canvases use, and lists only the jobs it cannot
  place below the transcript.
  In a Work or Code thread the same tool's `save` operation stores a finished
  image of that thread as a new file under the folder the turn works in: the
  Work thread's bound folder, or the Code turn's own checkout. The turn's
  level decides as for any file edit: Plan refuses it, Ask first and Auto show
  the person a card naming the path (Auto's reviewer does not answer it), and
  Accept edits and Full access write at once; for Code the stricter of the
  journaled and running posture applies, so a session-only grant still asks.
  On every host the same tool's `icon-set` operation turns a finished image
  of the thread into an icon set under a directory of that folder: an Xcode
  `AppIcon.appiconset` for iOS (one 1024 universal icon) or macOS (ten sizes),
  Android `mipmap-*` launcher icons and a 512 Play Store icon, or web favicons,
  a 180 Apple touch icon and 192 and 512 manifest icons, with the asset
  catalog's `Contents.json` where Xcode needs one. On macOS the system's own
  `/usr/bin/sips` resizes it (an argument array, never a shell, in a private
  temporary directory that is always removed). Every other host resizes in
  pure JavaScript through the same seam and the same checks: `pngjs` decodes
  PNG and encodes the outputs, `jpeg-js` decodes JPEG, `@jsquash/webp`
  decodes WebP through libwebp's WebAssembly module, and `omggif` decodes a
  GIF's first frame, with an in-repo
  premultiplied-alpha resampler (area-average for big shrinks, Lanczos-3
  otherwise) and no image library of the platform's own. The source must be
  square and at least 1024 pixels. For
  iOS it must show no transparency, since App Store Connect rejects an icon
  with an alpha channel; an image whose alpha channel is opaque everywhere, as
  image models often write, is saved without it. Every target path is checked
  for create (inside the folder, not existing) before anything is written,
  again after the card, and each write is still an exclusive create, so one
  refused path writes nothing; for Android an existing launcher icon in
  another format (`ic_launcher.webp` beside a new `ic_launcher.png`) is
  refused too, since Android treats both as one resource. The level and the
  turn's Stop are read again before each file: a Stop, a drop to Plan, a drop
  to a level that asks when nobody was asked, or a failed write ends the set
  there, and the result names the files already written so they can be
  cleared before a retry. Nothing written is deleted again, since removing a
  file would need proof no one changed it since. The level decides as for one save, the card naming
  the directory (`.` is the folder itself) and the file count; a client that
  cannot show the count is not shown the card. For web
  the result carries the `<link>` tags and the manifest `icons` snippet for
  the agent to place: Octant edits no HTML or manifest file.
  Generation can also take up to four reference images, including a combined
  parent image: pictures attached to the person's latest message, finished
  images of this thread, and, in Work and Code only, screenshots kept by this
  thread's Browser or images inside the turn's current folder. The offer
  lists what the selected image provider will receive, and labels captures
  made in a signed-in profile. Explicit references always need this answer,
  even at Full access or with a kept model choice. The host checks ownership,
  confinement, recorded sizes, count and supported models before offering;
  it does not read reference bytes until Generate, then rechecks the source,
  detects PNG, JPEG, WebP or GIF from the bytes, and checks the selected model
  again before enqueueing. A refused or unreadable reference is not silently
  dropped. A client that cannot show the disclosure cannot approve the offer.
  The write runs the Work confinement sequence (resolve for create inside the
  folder, then an exclusive create through the proved parent), so a path that
  leaves the folder, a symlinked component, or an existing file is refused.
  Chat threads have no folder and are never offered it. A person's Save to
  Project uses the same confined write: in Work it saves under the bound
  Project folder, and in Code it saves under the thread's checkout, including
  its own worktree. A Code thread in Plan cannot save an image.
  With no image profile ready the icon opens Settings › Voice, images & video
  instead, and it is absent where the host serves no image generation. Work and
  Code keep their existing saves of a result: a Save click is the consent in
  Work, and Code confirms. The start-screen and draft composers have no
  thread to scope a job to and carry no such action. A custom source is a provider plus a model, so
  several sources on one provider share one profile: the profile view names the
  provider when it holds more than one source, and carries each source's own
  label by model, which names the source a generated image ran on.
  Agent-generated images preview in the thread by
  opaque attachment id, chain edits through `parentArtifactRef`, export with the thread, and
  never grant Chat filesystem authority.
  **Voice** is an app-managed capability rather than a provider kind: speech
  to text and text to speech each resolve against one enabled OpenAI-compatible
  instance named in Settings › Voice, images & video and reuse its base URL, authentication,
  and credential. Mistral's speech route is the one dialect the adapter
  speaks besides OpenAI's: on `api.mistral.ai` the voice goes as `voice_id`
  and the reply is JSON with base64 `audio_data`, as Mistral's OpenAPI
  description lays out; transcription there is OpenAI-shaped except for Voice
  settings' dictionary, which an OpenAI-compatible legacy route reads as one
  `prompt` of at most about 800 characters, Mistral as one `context_bias` field
  per term, and OpenAI's `gpt-transcribe` as repeated `keywords[]` entries
  (scoping OpenAI's `<`, `>`, and line-break rejection/skipping specifically to
  the OpenAI `gpt-transcribe` destination so Apple Speech, Mistral, and private
  endpoints keep accepting those terms, while surfacing any skipped or
  prompt-truncated terms in Settings).
  Every transcription the host makes (dictation, a paired phone's clips, the
  agent's tool) carries the dictionary and Voice settings' language preference
  when the request names none. On OpenAI's API hosts, `gpt-transcribe` sends
  normalized ISO language hints as repeated `languages[]` (omitted when
  Automatic; converting BCP-47 tags such as `nb-NO` to `no`, and never mixing
  `languages[]` with legacy `language`). Voice settings keep the primary
  language in `language` (so single-language engines such as Apple Speech keep
  working) and store `languages` only when two or more languages are chosen;
  advancing the SQLite store version for `voice.languages` means a data
  directory opened by this build cannot be downgraded to an older Octant build
  (an older build refuses the store as too new rather than failing to decode
  saved settings, while newer windows talking to an older host strip
  `voice.languages` on save fallback). `octant_transcribe` includes effective
  normalized languages and effective keywords/prompt/context bias in its cache
  key. Voice settings choose
  transcription from one menu: Off, then each enabled OpenAI-compatible endpoint
  with the transcription model it lists or its preset knows (restricting OpenAI
  API suggestions to the `gpt-transcribe` recorded-clip family, excluding both
  retiring legacy models and live-only realtime models), saved on choice
  (confirming selected account, effective model, and pricing consequence before
  switching to OpenAI `gpt-transcribe` at `$0.0045/min`, showing OpenAI pricing
  only on OpenAI API endpoints and comparing against the prior OpenAI model rate
  only when the prior endpoint was also on OpenAI's API), with Other model… for
  a typed id; a Test microphone row plays a ten-second clip back in the window
  and sends it to the transcription route only on request. An endpoint page, and
  Add endpoint's last step, offer the endpoint's voice models to Voice settings
  when it lists any (a preset's known models, or ids that read as
  transcription or speech models): one click makes a transcription model the
  one Voice uses, and speech is named
  with what it still needs, a voice from the provider, since Octant cannot
  choose one. The host serves `/api/speech/status`, `/api/speech/transcriptions`,
  `/api/speech/transcriptions/streams*`, `/api/speech/live-sessions*`,
  `/api/speech/voices`, `/api/speech/coordinator/briefing`,
  `/api/speech/coordinator/follow-up`, `/api/speech/synthesis`, and
  `/api/speech/expressive` behind
  window authority, sniffs and bounds the audio, persists nothing, and reports
  each direction `ready`, `unconfigured`, or `unavailable` with the Settings
  link that fixes it.
  **Expressive playback** (`voice.expressivePlayback`) is an explicit, opt-in,
  host-only OpenAI Realtime playback path (`gpt-realtime-2.1-mini`, API-key
  authenticated across OpenAI's official `*.api.openai.com` hosts, never
  ChatGPT plan sign-in) served solely to the host's own local windows through
  `POST /api/speech/expressive` (explicitly refused as local-only at the remote
  gateway, refused with `403` by the speech route for any paired-device or
  agent-grant principal, and reported `unavailable` on `GET /api/speech/status`). Each call opens one fresh
  stateless WebSocket (`conversation: "none"`, `output_modalities: ["audio"]`,
  `tools: []`, `tool_choice: "none"`, `max_output_tokens: 4096`, 24 kHz mono
  PCM16, zero microphone/`audio.input` or VAD), bounds input text to 4,096
  characters, audio output to 6 MiB, and connect/idle/total time to 10s/15s/90s,
  wraps validated PCM16 into an in-memory `audio/wav` response with `no-store`,
  immediately cancels and fails closed on tool calls, non-audio text, malformed
  PCM, or Stop with zero retries or fallback, and zeroes partial buffers on
  error or cancellation. Settings › Voice, images & video discloses Realtime
  pricing (`$20.00/1M` audio output tokens + `$0.60/1M` text input tokens) and
  the paraphrase caveat before opt-in; playback surfaces label expressive
  playback as `(may paraphrase)` and never prefetch extra pieces or replace
  verbatim Read aloud, paired read-aloud, or `octant_narrate`. Advancing the
  SQLite store version for `voice.expressivePlayback` (migration 166) means a
  data directory opened by this build cannot be downgraded to an older Octant
  build, while newer windows talking to an older host strip
  `voice.expressivePlayback` first on save fallback. Mistral presets default to Voxtral 3
  (`voxtral-mini-transcribe-3-0`, `voxtral-mini-transcribe-realtime-3-0`,
  `voxtral-mini-tts-3-0`, and Norwegian voice Lars `voice_3134`), while retiring
  Voxtral 2 models on `api.mistral.ai` warn before 30 April 2027 UTC and fail
  closed locally from that cutoff onward. ElevenLabs endpoints
  (`api.elevenlabs.io` and regional hosts) route natively through `xi-api-key`
  from the host broker (`/v1/speech-to-text`, `/v1/text-to-speech/:voiceId`
  with playable 44-byte RIFF/WAVE framing on `pcm_44100` WAV output and
  incremental streaming size bounds, and `/v1/voices` via `GET /api/speech/voices`
  for explicit voice picking without placeholder IDs or automatic sample
  generation), refuse paired devices and file narration before credential
  resolution unless separately verified, and refuse cross-origin redirects.
  Hugging Face routed speech (`https://router.huggingface.co/v1`) supports
  either manual tokens or a host-configured PKCE OAuth offer
  (`OCTANT_HUGGINGFACE_OAUTH_CLIENT_ID`, scopes `openid`, `profile`,
  `inference-api`) pinned strictly to the official router origin while refusing
  identity-only grants; OpenRouter stays classified as a credit-funded API
  distinct from included subscriptions, and Codex sign-in native WebRTC remains
  explicitly gated off until non-autonomous delegation is verified. OpenAI's classic
  `/audio/speech` text-to-speech models (`gpt-4o-mini-tts`, `tts-1`, `tts-1-hd`,
  and their dated or named snapshots) on OpenAI's API hosts
  (`https://api.openai.com` and regional data-residency endpoints `us`, `eu`,
  `au`, `ca`, `jp`, `in`, `sg`, `kr`, `gb`, and `ae` under `.api.openai.com`,
  including trailing DNS dots and repeated path slashes) are omitted from OpenAI
  endpoint and Voice suggestions; saved
  settings targeting them remain inspectable, warn before 6 January 2027 UTC,
  and fail closed locally from that cutoff onward with zero outbound calls to
  OpenAI and a **Change voice** repair path. Likewise, OpenAI's retiring legacy
  `/audio/transcriptions` models (`gpt-4o-mini-transcribe-2025-03-20` on
  20 January 2027 UTC, and `whisper-1`, `gpt-4o-transcribe`,
  `gpt-4o-mini-transcribe`, `gpt-4o-transcribe-diarize`, and remaining
  snapshots on 26 February 2027 UTC) are omitted from OpenAI API suggestions in
  favor of `gpt-transcribe`, while saved settings stay inspectable, warn before
  each cutoff, and fail closed locally at and after the cutoff with **Change
  dictation model** and zero outbound requests. ChatGPT plan sign-in on
  OpenAI's API hosts is refused for speech independently of the date, while
  private OpenAI-compatible hosts reusing those model IDs and working
  third-party voices keep working unchanged. Read-aloud distinguishes a saved
  provider voice that cannot play from no provider voice selected, never
  silently switching to system voices, another account, or another billing
  route, while keeping paired read-aloud and file narration unavailable until
  the person chooses a working route or explicitly switches back to this
  computer's voices.
  **Apple Speech on this Mac** is a Transcribe with choice (Voice settings'
  `transcriptionEngine`; absent keeps the endpoint, so nothing changes for
  anyone who does not pick it). It runs on the host, not in the window: the
  desktop app passes its signed `octant-speech-helper` (macOS 26 or later,
  Apple's `SpeechAnalyzer` with `DictationTranscriber`) to its own host only,
  so a headless, Linux or Windows host, an older macOS, and a host the app did
  not start report it `unsupported` and Settings does not offer it. While it is
  chosen the host calls no transcription endpoint for anyone: it serves only
  the host's own windows, refuses a paired phone or browser and reports it
  transcription `unavailable` (their recording would otherwise leave the
  device it was made on for another computer), and an agent's
  `octant_transcribe` is not offered. Reason: "turned into text on this Mac"
  stays true only where the window and the engine are on the same Mac. The
  window decodes its clip and sends 16 kHz mono 16-bit PCM in a plain WAV (at
  most 130 seconds); the host checks every header field and hands the samples
  to one helper process per request over stdin, with the language (absent: the
  Mac's own first language) and the dictionary as `contextualStrings`. Nothing
  is written to a file or log; the helper exits when its stdin closes, so a
  cancelled dictation, a stopped host or a crashed host leaves none running,
  and a helper that crashes, stalls past 110 seconds or answers something
  unreadable fails only that request. Dictations share the same two host
  slots. Apple's speech model is fetched by macOS from Apple only when the
  person presses Download model in Settings › Voice, images & video, with progress and failure shown
  there and the fetch named in the host data map; no audio or text is sent.
  The helper uses no `SFSpeechRecognizer`, so Apple's speech recognition
  permission is not asked; the microphone permission is the app's, as before.
  An attended Work or Code agent outside Plan can use `octant_transcribe`
  only when its provider carries Octant tools and transcription is ready.
  The host checks that a file under the turn's current folder contains supported
  audio (WAV, WebM, Ogg, MPEG, MP4 or FLAC, at most 10 MiB). Before sending
  it, the thread's offer names its relative path, byte count, Voice endpoint
  and model. A person-paired device can confirm its own turn's offer.
  A remembered answer lives only in host memory for this thread, provider
  instance, endpoint address and model. A changed file, destination or lost
  authority while the card waits sends nothing. Agents and paired microphone
  clips share at most one transcription slot, leaving one for local dictation.
  Unlike dictation, the agent's returned text is a tool result in the thread,
  marked as outside content and checked by Shield. Up to eight transcripts
  are cached in host memory by thread, content, destination and language.
  Pages carry at most 32,000 characters; a missing continuation refuses
  rather than silently making another paid call.
  An attended Work or Code agent outside Plan can also use `octant_narrate`
  when its provider carries Octant tools and Voice synthesis is ready with a
  voice. It accepts text of at most 4,096 characters, a confined relative path
  under the turn's folder (the Work folder or the Code thread's own checkout,
  including a linked worktree), and a format (`mp3` default, `wav`, or `opus`)
  whose extension matches (`.mp3`, `.wav`, or `.ogg`); longer text, mismatched
  extensions, paths outside the folder, protected secret paths, existing files,
  and Plan are refused before asking. Before calling the provider, the thread's
  offer shows up to the first 300 characters of the text, character count,
  target path, format, voice, Voice endpoint and model, covering both synthesis
  and the file write. A person-paired device can confirm its own turn's offer,
  with synthesis running on the host and writing the file there without
  streaming audio to the phone. A remembered answer lives only in host memory
  for this thread, provider instance, endpoint address, model and voice, and
  skips the card only at Accept edits and Full access; Ask first and Work Auto
  still ask on the card because it is also the write confirmation. A changed
  folder, posture, destination or lost authority while the card waits or
  synthesis runs writes nothing, and the write is confined and create-only so
  it never overwrites. Agent narration and paired-device read-aloud share at most one synthesis slot,
  leaving one for local read-aloud.
  Every desktop composer (Chat, Work, Code, the welcome and draft composers) and
  Navigator show a microphone just before Send only while
  transcription is `ready`; the clip is recorded by the browser's own encoder
  from the microphone Voice settings name on this computer (kept in the app's
  browser storage, falling back to the system default when it is not
  connected); the
  microphone button or the remappable Dictate chord on the focused composer
  (`dictate`, Mod+Shift+D by default: a tap starts and the next tap stops; a
  hold of 300 ms or more records until release, even when only the
  modifier's release is reported; it does nothing while transcription is not
  ready, and one composer records at a time) starts it, the transcript is
  appended to the draft, and the person still sends. What a composer shows and
  holds back meanwhile is in
  [Thread view](thread-view.md#dictating-into-a-composer). How loud the
  recording is, for the bars drawn while it runs, is read in the window from
  the stream that is recorded: it is never stored or sent, and reading it ends
  when the recording does. Your dictionary holds
  up to 100 terms of at most 64 characters each; its Add waits until the field
  holds a word (enabled over an empty field it looked ready to add nothing),
  and a refused term is said under the field. Navigator
  can read replies aloud through the configured synthesis endpoint, or with the
  operating system's voices when none is set. A paired device reaches the
  status and transcription routes (`speech.transcribe` is remote-approvable),
  and a device the host's own person paired at Full also reaches
  `/api/speech/synthesis`, which has no remote action (maintainer decision, 2026-12-13); a paired device can
  still confirm a thread's `octant_narrate` offer so the host writes the file,
  and the route holds each device
  to its own clip bound and budget. The phone composers show a microphone only
  while the host reports transcription `ready` and append the transcript to
  the draft; the rules are in
  [Mobile maturity](mobile-maturity.md#voice).
  The ACP drivers share one
  generic ACP client and protocol layer. Each in-tree vendor is a bundled
  `provider-driver` plugin that reaches the host only through `provider-sdk`;
  ACP vendors configure that shared stack rather than shipping a second runtime.
  An ACP agent is registered in one place, in two halves: its row in
  `ACP_AGENT_PROFILES` ([`acpAgentProfiles.ts`](../../packages/contracts/src/acpAgentProfiles.ts)),
  which holds what Octant knows before the agent runs (name, executable,
  version probe, authentication postures, key label, sign-in guidance, update
  command, bundled-plugin serial), and its runtime profile in
  [`acpProfiles.ts`](../../apps/server/src/providers/acpProfiles.ts), which the
  compiler requires for every row. Everything else is derived from the row:
  the closed `ProviderDriverKind` vocabulary, the shared configuration and
  instance schemas, the `create-<kind>-provider` and
  `change-<kind>-configuration` commands, tool-transport placement, the
  discovery descriptor, the bundled plugin and its identity, picker and
  Settings labels, and the Settings create and configuration forms. A new
  agent adds its row, its runtime profile, its logo, and conformance evidence.
  Decided (maintainer decision, 2026-11-16; built except the probe-next
  profiles): a person may also add an agent from the public ACP registry or
  their own local command through the plugin model, so a reviewed row is no
  longer the only way an ACP agent runs. Every added agent shares one driver
  kind, `acp-agent`, outside the rows, admitted by one bundled plugin; which
  agent an instance runs, how it was installed and whether it is trusted are
  its configuration, so the vocabulary stays closed
  ([Provider runtimes: Any ACP agent](runtime-acp.md#any-acp-agent)).
  The row never widens the vocabulary to `string`: an unlisted kind fails to
  decode, a configuration must name the same agent as its instance or command
  and a posture its row lists, and every capability is still the one the
  agent's own `initialize` and probe report. Native drivers stay exhaustive
  switches; only the ACP placement is read from the table. The provider
  projection checks only that `driver_kind` is non-empty: its closed list had
  to be rebuilt for every new driver kind, while the instance schema already
  decodes each instance before it is written and each row when it is read,
  and refuses a row whose `driver_kind` disagrees with it.
  Disabled or incompatible driver plugins contribute no models, tools, or
  capabilities. Provider-specific wire payloads never leave the adapter — the
  rest of the system sees only normalized runtime events.
- **Honest capability.** Each driver reports, per mode and per model, whether
  app-managed tools, images, resume, approvals, and subagents are supported.
  The server disables what is unsupported instead of emulating it, and a
  composer reads the same probe before offering an app-managed tool — an
  incapable provider never shows the offer it would refuse on send. Whenever
  the host reports a runtime to a client (the registry snapshot and a
  Connection Check result) it attaches an `integration` derived in
  `@octant/domain/provider-runtime-integration` from the driver kind and that
  observation; drivers never set it and it is not stored. It states four
  facts. **Octant tools** is `available` with its transport, or `unavailable`
  with a reason (`not-confirmed`, `model-verification-required`,
  `runtime-not-confirmed`, `no-transport`). The transport per runtime:
  direct endpoints (OpenAI-compatible, Anthropic-compatible, Azure AI Foundry,
  Ollama) use `request-tool-calls`; Claude uses `sdk-tool-server`, the in-process tool
  server its Agent SDK connection owns; Codex uses `app-server-dynamic-tools`;
  Local OpenCode and every ACP driver use `session-mcp-bridge`, a loopback HTTP MCP
  server registered with one session; Pi uses `session-tool-bridge`, a
  loopback bridge its extension calls. Oh My Pi also uses `session-tool-bridge`
  and exchanges host tool calls over its existing RPC connection. Image
  profiles have no tool transport. Each transport belongs to the provider
  connection and writes no provider MCP or hook configuration.
  **Activity** reuses the fleet `activitySource` vocabulary: `session` with the
  event kinds the live session reports, or `none` when no session runs here.
  **Resume** is `precise` for a provider-owned conversation whose driver
  resumes its session, `best-effort` for a host-owned conversation whose
  history Octant plans again from the journal, and `none` otherwise.
  **Context** pairs `usage` (`reported`, `not-reported` when the driver
  declares usage unsupported, `not-confirmed`) with `compaction` (`octant` for
  a host-owned conversation; for a runtime-owned one `runtime` when any mode
  takes the request, `runtime-update-required` when the install is too old,
  `not-confirmed` when the runtime is neither ready nor degraded and so
  reported no capabilities, and `none` otherwise, mirroring the host's
  compaction decision, which treats such a runtime as unavailable rather than
  unable). An ACP agent
  reads `reported` unless its release never emits usage, and `none` for
  compaction unless it is one that takes the request
  ([Compacting a session on request](provider-sessions.md#compacting-a-session-on-request)).
  Settings › Providers & Models shows these facts on each runtime
  card (Octant tools, Activity, Resume, Context window, Compaction). A runtime
  that does not carry Octant's tools is offered neither Browser nor Computer.
  Bounded
  provider subprocesses run under a deny-default profile: Seatbelt via
  `sandbox-exec` on macOS, Bubblewrap (`bwrap`) on Linux. Missing the backend
  selected for the host platform fails closed as incompatible.
- **Credentials.** API keys live in the host credential store — macOS Keychain
  on macOS, freedesktop Secret Service on Linux — and are reached only
  through the host's loopback credential broker by opaque UUID reference.
  The desktop saves a key from its own renderer; a host without the desktop
  app takes it from the host-local `octant provider key` command or from the session of a device the host's own person paired, as
  [security and authority](../architecture.md#security-and-authority) states.
  A person may also link an external secret store (the 1Password CLI `op`
  today) and point a provider's API key, or a connector's secret, at an item in
  it instead of pasting the value. The credential store then holds a pointer
  under the same id: the store name and the item reference, which names an item
  and is not a secret. The broker follows the pointer when the value is used,
  hands the value to the caller that asked through the existing resolve route,
  and keeps nothing; the value never enters the journal, logs, diagnostics, or
  the renderer ([linked secret stores](credentials.md#linked-secret-stores) states the rules).
  A provider instance holds one stored value: a plain key, or a JSON pool of
  labelled keys in list order with one active key ([`apiKeyPool.ts`](../../packages/host-runtime/src/apiKeyPool.ts)).
  A request sends the active key first, then the others in list order.
  Labels may reach the renderer; secrets may not, and only the host reads the
  pool and chooses the key. A quota, credit, or spend refusal cools that key for
  an hour, and a rate limit for a minute or the provider's `Retry-After`; the next
  attempt uses the next key. A refusal for a bad key never cools a key. Cooldowns
  are host memory and are not journaled.
  Provider OAuth has two postures.
  **Delegated** (`delegated-oauth`, including CLI `subscription`): login stays
  on the provider's own runtime; Octant never stores, refreshes, or journals
  those tokens. The account profile names the sign-in command; Octant never
  reads, stores, or injects that provider's credentials, including Claude
  OAuth tokens. A leftover helper-token envelope is deleted on upgrade,
  also for an account that was removed before the upgrade.
  **Host-driven** (`subscription-oauth`, direct HTTP drivers):
  the host runs a generic authorization-code PKCE runner and a device-code
  runner from a provider descriptor (endpoints, scopes, and a public client
  id). Direct endpoint drivers accept a `subscription-oauth` credential
  pointer from the broker and refresh through the host service per request.
  A missing or expired grant is `unauthenticated`, and a binding mismatch is
  `incompatible`; neither claims capabilities the endpoint has not shown.
  PKCE binds a one-shot loopback redirect on a random port, checks state
  and the code verifier, and times out. Device-code polling waits with backoff
  until consent, denial, or expiry. Refresh and access material stay in the
  credential broker as opaque refs — never journaled, logged, exported, or
  renderer-visible. The raw credential resolve path refuses that material, so
  a refresh token is not handed out as an API key. Refresh runs in the broker.
  A revoked, expired, or reused refresh token becomes a typed sign-in-again
  state. An API-key path stays available beside every sign-in. The host-driven
  runner speaks vendor dialects: OpenRouter exchanges the code for an API key;
  the ChatGPT plan dialect registers the host as a user-defined agent on first
  sign-in (placeholder client id, agent name hint, stable `ext_agent_host_id`
  bound by the server), stores the issued `oaiapp_…` client id from the
  callback, validates the identity token against the issuer's JWKS, and
  revokes the refresh token at the issuer on sign-out. The plan route's
  request profile is enforced before send and its `subscription_sharing_*`
  error codes map to user-facing states. The effective
  authority rule is in [security and authority](../architecture.md#security-and-authority).
  Enterprise directory sign-in and
  cloud-IAM request signing (`directory-oauth`, `cloud-iam`) are an accepted
  design (2026-10-26) in [Enterprise provider identity](enterprise-provider-identity.md).
  Azure AI Foundry speaks `directory-oauth`: the server begins a sign-in only
  for a local window or a device the host's own person paired, and only from the
  instance's own tenant, client, and
  endpoint origin (the `/api/providers/oauth` route builds the broker
  descriptor from configuration), the driver resolves one audience-bound
  bearer per request through `DirectoryOAuthHost` and sends no stored value,
  and switching an instance between a key and a sign-in, or changing its
  tenant, client, or base URL, deletes the stored credential and forgets the
  grant before the change is journaled. A device-code sign-in begins only for
  an instance opted in to it, from the host-local `octant provider sign-in`
  command, a local desktop window or the session of a device the
  host's own person paired (see "Organization sign-in on a host
  without the desktop app" under [security and authority](../architecture.md#security-and-authority)).
  An OpenAI-compatible or Anthropic-compatible gateway speaks
  `directory-oauth` against the organization's own OpenID Connect issuer (the
  broker's `issuer-oidc` dialect): the issuer is fixed when the instance is
  created, the broker reads its endpoints from the issuer's discovery document
  and accepts only endpoints on the issuer's own origin, and the grant binds to
  the issuer, client, the one gateway scope, and the gateway's origin, with no
  host list. A gateway signs in on the loopback redirect only; device code
  stays Azure AI Foundry's opt-in.
  Amazon Bedrock speaks `cloud-iam`: the person signs in at the organization's
  single sign-on portal with a device code from the host-local
  `octant provider sign-in` command, or, at a local window or a device the
  host's own person paired (refusing unproved and restricted remote
  devices), opts in to "Use my AWS profile" or long-lived access keys
  (maintainer request, 2026-11-12, and decision, 2026-11-16; built), and the
  broker keeps that session and the temporary credentials it mints for the
  instance's one account and role. A profile is read in place by the broker on
  every renewal, the way the AWS CLI reads it (`AWS_CONFIG_FILE` and
  `AWS_SHARED_CREDENTIALS_FILE` honoured): shared-file keys, the single
  sign-on token `aws sso login` cached under `~/.aws/sso/cache`, then
  `credential_process` run through the platform shell. A profile with a
  `role_arn` first assumes that role at the token service (built): from its
  `source_profile`'s credentials (chained up to five roles), from the
  broker's environment for `credential_source = Environment`, from EC2 IMDSv2
  for `credential_source = Ec2InstanceMetadata`, from ECS container metadata
  for `credential_source = EcsContainer`, or with its `web_identity_token_file`,
  honouring `role_session_name`, `external_id`, `duration_seconds` and
  `region`; the broker signs `AssumeRole` itself, and for a role declaring
  `mfa_serial` the sign-in panel asks for a six-digit MFA code (from a local
  window or person-paired device) and keeps the temporary session credentials
  in broker memory only for the role session's lifetime. A key pair goes
  to the broker's `/v1/cloud-iam/connect` route once and is kept there; the
  card warns that long-lived keys work until revoked. Either grant is cloud
  material the raw resolve refuses, and the server stores only the pointer
  and journals only the reference. The
  server describes each Converse request to the broker's
  `/v1/cloud-iam/sign` route by its fields (method, host, path, query, the
  content type and accept headers, and the body's hash); the broker checks
  them against the signing scope it stored at sign-in (the Bedrock runtime
  host of one commercial region, the `/model/` path prefix, `POST`), builds
  the canonical request itself, and answers with that one request's signature
  headers. No route answers with a key, and the server never holds one.
  Secrets
  Octant holds for an integration use the same host credential path: the host
  keeps an opaque reference; plugins, the renderer, the journal, and diagnostics
  never receive raw token material. Broker URLs and tokens are stripped from
  every child environment. Linear is the first bundled Integration plugin, enabled by default:
  it contributes a Settings card through `settings.section`, connects with
  authorization-code + PKCE, and stores access and refresh tokens only in that
  host credential service. Connect opens a short-lived loopback listener on
  `127.0.0.1:52693` (`/oauth/linear/callback`, fallbacks 52694 and 52695) for
  the consent redirect, then closes it. Connect fails closed when the public
  client id (`OCTANT_LINEAR_OAUTH_CLIENT_ID`) is unset. Connect asks for the
  `read,write` scopes; the host records the scopes Linear granted from the
  token response and hands them to the plugin beside the opaque reference, so
  a connection made before `write` was asked for stays read-only and its
  writes fail closed with a reconnect message until the person reconnects.
  GitHub issue writes use the host's `gh` login only; Octant stores no forge
  token for them ([Reading GitHub](pull-requests.md#git-and-pull-requests)).

## Provider sign-in and account usage

- **Host-driven provider sign-in.** A local principal may start a descriptor-driven
  PKCE or device-code sign-in. The host, not a provider child and not the
  renderer, owns the loopback redirect, the device poll, and refresh. State and
  the code verifier are checked, the redirect is one-shot, and an unanswered
  consent times out. Tokens stay in the credential broker. The journal records
  the terms acknowledgment (who and when) and the public sign-in state, never
  an access token, refresh token, authorization code, or verifier. A remote
  principal cannot acknowledge terms, start the flow, or refresh. Starting a
  sign-in without a recorded acknowledgment of that descriptor's terms is
  refused (`terms-required`). A revoked,
  expired, or reused refresh token is a typed sign-in-again state and drops the
  stored grant. The API-key path remains available beside that sign-in.
- **Subscription sign-in dialects.** The host OAuth runner also speaks vendor wire
  dialects beside the standard PKCE path: OpenRouter exchanges the code for an
  API key, and the ChatGPT plan dialect registers the host as a user-defined
  agent. Each keeps the host-driven sign-in rule above, and tokens stay in the
  credential broker. In the ChatGPT plan dialect, the identity token is
  validated before a grant is stored, a replaced grant's local material is
  deleted, and a request the plan route's profile cannot express is refused
  before send. The wire details are in
  [Provider runtimes](provider-runtimes.md#subscription-sign-in-dialects).
- **Account usage endpoints.** Devin, OpenCode Go, and Mistral Vibe report plan windows only from an account endpoint, so the
  host reads a credential already on this computer and asks that endpoint.
  Devin: `windsurf_api_key` (and an `https` `api_server_url`, else
  `server.codeium.com`) from `~/.local/share/devin/credentials.toml`, sent in
  the body of a Connect `POST` to
  `SeatManagementService/GetUserStatus`; daily and weekly remaining
  percentages become windows, and the overage balance is not shown. OpenCode
  Go: the `opencode-go` key from the `credential` table of OpenCode 2's
  `opencode*.db` in its data directory (`$XDG_DATA_HOME/opencode`, default
  `~/.local/share/opencode`), opened read-only with no pragmas, else
  `auth.json` when no database keeps sign-ins; sent as a bearer token to
  `GET opencode.ai/zen/go/v1/usage`, whose 5-hour, weekly, and monthly
  used percentages become windows. Mistral Vibe: the Mistral API key Settings
  already holds for that instance, sent as a bearer token to
  `GET api.mistral.ai/v1/billing/budget`; `vibe_budget.usage_percentage`
  becomes the monthly window, `reset_at` its reset, and `payg_enabled` (or a
  best-effort `GET /v1/billing/subscription` `vibe_payg_enabled`) a label on
  that window, not a second bar. A spent included window with pay-as-you-go
  on stays an available account: remaining capacity shows 0% left and the
  PAYG label, and automatic calls and coordinator selection keep using it.
  Pay-as-you-go off at 100% is an account limit until reset. Octant never reads Vibe's Keychain item
  `ai.mistral.vibe` / `MISTRAL_API_KEY`, never scans `~/.vibe/.env` or a host
  `MISTRAL_API_KEY`, and never scrapes `admin.mistral.ai`. A missing
  `vibe_budget`, a zero `initial_budget`, or a key without usage permission
  (HTTP 403) is plan limits not applying, never 0% used; a missing key or an
  instance not on API-key authentication is not ready, with the existing Vibe
  sign-in guidance. The reads run in the host process, only
  for an enabled instance of that provider. Only a refresh a person asks for
  waits on the endpoint. Every other caller, the limits service's
  five-minute schedule and the service-limits read before each Chat turn,
  gets the last reading at once and starts at most one background read per
  five minutes, so a turn never waits on the endpoint and frequent turns
  never multiply the calls. The request sends nothing else and follows no
  redirect. Octant never writes, copies, or stores the key. It
  stays out of logs, the journal, snapshots, and errors: every failure carries
  a fixed message. A missing sign-in reads as not ready, an OpenCode sign-in
  without Go as plan limits not applying, a refused key as unauthenticated,
  and a 429 keeps its `Retry-After`. The Devin call is not a published
  interface; an answer whose shape stops matching fails as a protocol change
  and keeps the last reading rather than guessing.

## Proposed Claude sign-in

**Retired (maintainer decision, 2026-12-11).** The earlier proposal
(`Subscription sign-in inside the provider's terms`) for Octant-managed Claude
subscription sign-in is retired rather than tracked as open work. Octant never
mints, stores, or copies provider subscription tokens; Claude subscription
sign-in stays inside Anthropic's own CLI/flow, while API keys live in the
credential broker.
