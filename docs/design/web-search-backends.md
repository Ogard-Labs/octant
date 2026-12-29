# Web search backends and data policy

This topic specification owns where a web search query goes: the ordered list
of search backends a person sets up for Octant's own `web-search`, the data
policy that decides which of them may receive a query, the fallback between
them, and how a provider's own built-in search, both in the native harness and
in a vendor runtime, sits beside them outside that policy. Architecture owns
the tool itself, its
one definition, and its result shape
([Architecture: Web search](#web-search)); the patterns the
harness refuses on a tainted thread stay in
[Search queries on a tainted thread](search-query-taint.md).

Status: partly built. Built: all four delivery slices: the settings
contract and its journaled `/api/host-control/web-search` route, the
eligibility policy, the research route's "Octant web search" label, the migration,
the credential broker namespace `/v1/web-search-credentials/*` with its
`/api/host-control/web-search/key` route, the Staan, Mojeek, Linkup, Brave, and
Exa backends, the fallback with its 20-second budget, the journaled record of
where each query went, Settings › Integrations, Claude Code, Codex, OpenCode, and
Mistral Vibe each launched with its own search off wherever the session's setup
has `webTools` off, and a provider's own search in
the native harness on Anthropic's and OpenAI's own APIs, with the one-search
cap and its stream enforcement, tainted-thread withholding, outside-content
marks, and its journal as provider-native research. Not built: a generic ACP agent's own web tools, which Octant cannot
switch off; each built-in
search's count and price in the turn's usage and cost (the count is journaled
as research events; neither stream reports a price); replaying a built-in
search's result blocks in the turn's later requests; a search status that
tells the agent of a tainted thread with no eligible backend why it has no search
(the tool is left out; a text conversation's composer tells the person,
[below](#what-the-composer-says)); and a per-entry processing region (no kind takes one through its API; Linkup's EU-pinned host is the
entry's address). Not yet run: the acceptance's live search on each of the two
origins, which needs a maintainer's keys.

## Why

A person working under a zero data retention (ZDR) agreement, or inside an EU
data boundary, cannot send a query to a service whose retention or processing
location they have not agreed to. A provider's own search does not solve this
on its own: when this design was written (November 2026), no provider's
built-in web search offered both ZDR and EU processing. Anthropic's search is
ZDR-eligible only in its basic mode and offers no EU processing; OpenAI's
covers ZDR with limits and its EU residency coverage was not confirmed;
Mistral's runs only through its agents interface, which ZDR excludes; search
grounding from Google and Microsoft retains queries outside their data
protection terms. EU processing with no retention is reachable only through a
search service Octant calls itself, under the person's own contract with it.
A provider's own search is still the simplest search for a person who has only
a model endpoint, so the native harness offers it, and the policy does not
govern it: it runs under the person's own agreement with that provider, as it
does on its own.

## The tool stays one tool

The `web-search` name, argument schema, and `{ query, results: [{ title, url,
snippet }] }` result do not change, and the definition never names a backend:
it is part of the stable prefix every turn sends, and a model should not learn
which vendor answered. Which backend answered is journaled with the call, for
the person, not returned to the model.

## Backends

A person keeps an ordered list of backends in Settings › Integrations. Each entry
has:

- a kind, from the list below;
- an address, where the kind has more than one (a SearXNG instance, a vendor's
  regional host);
- an API key, held by the host's credential broker in a namespace of its own
  (`/v1/web-search-credentials/*`), keyed by the entry's credential reference.
  The key never enters settings, the journal, or a window; changing the
  entry's address deletes the stored key, as a model endpoint's does
  ([Providers and model endpoints](model-endpoints.md#endpoint-address-and-stored-key));
- the processing region the person chose, where the vendor offers a choice;
- two statements the person makes about their own agreement with the vendor:
  "This service keeps no record of my queries" (ZDR) and "This service processes
  my queries only in the EU or UK" (EU processing). Octant cannot read a
  contract, so it relies on the person's statement, and accepts a statement
  only for a kind whose vendor offers it (below).

The address follows the endpoint rule Octant already applies to SearXNG: HTTPS,
or plain HTTP only on a loopback address, with no credentials, query, or
fragment.

### Kinds and what each vendor offers

| Kind      | Index                                  | ZDR offered                | EU or UK processing offered         |
| --------- | -------------------------------------- | -------------------------- | ----------------------------------- |
| `searxng` | Metasearch over the engines it enables | Self-hosted: as configured | Self-hosted: as configured          |
| `staan`   | Its own European index                 | Not published              | Yes (EU company and index)          |
| `mojeek`  | Its own independent index              | By agreement               | Yes (UK)                            |
| `linkup`  | Its own retrieval index                | By agreement               | By agreement (EU-pinned processing) |
| `brave`   | Its own index                          | Enterprise agreement       | No                                  |
| `exa`     | Its own index                          | Team setting or agreement  | No                                  |

A statement the table does not support is refused when the entry is saved, with
the reason. Staan's ZDR statement is refused until the vendor publishes
retention terms; its EU statement is accepted. A SearXNG instance counts as ZDR
or EU only when the person states it, and Settings warns that the instance
passes each query to the engines it enables, most of which are US services;
under an EU policy it should enable only European indexes.

The table is data in `packages/domain`, and each kind's entry carries the date
its terms were checked and the published source it was read from; it changes
only when that source does. Each vendor's request shape is recorded beside its
client in `apps/server/src/webSearch/vendorBackends.ts` with where it was read
from: Exa and Linkup from their official clients, Brave from its API reference
and its own search server, Mojeek and Staan from published integrations,
since neither vendor's own reference could be read when they were built. Kinds are added only with a verified API, a
published or quoted price, and terms that say what the vendor keeps. A kind
whose results are an answer rather than a list of pages does not fit
`web-search` and is not added.

## Data policy

Settings › Integrations sets one data policy for the host:

| Policy     | A backend may receive a query when                |
| ---------- | ------------------------------------------------- |
| Any        | it is enabled                                     |
| ZDR only   | it is enabled and the person stated ZDR           |
| EU only    | it is enabled and the person stated EU processing |
| EU and ZDR | it is enabled and the person stated both          |

Eligibility is a pure policy in `packages/domain`: it takes the list, the
policy, and each kind's offer, and returns the eligible entries in the
person's order. With no eligible entry, `web-search` is not offered at all,
the rule SearXNG follows today: no request leaves the host without a backend
the person set up. An eligible entry whose kind takes a key counts toward
offering `web-search` only while the credential broker holds its key, which
the host learns when it starts, when Settings reads the list, and when a key is
saved, deleted, or found missing.

The policy is the host's, not a thread's: a thread cannot loosen it, and an
agent cannot read or change it. The policy, the list, and the statements change
only through a settings command that a local window or a device the host's own
person paired sends, the rule that already governs a provider's native setup
([Architecture: providers](../architecture.md#providers)), and each change is
journaled. A policy set by an organization for its people's hosts is outside
the [Current Release Boundary](../architecture.md#current-release-boundary),
with the other enterprise controls it defers.

## Fallback

A query goes to the first eligible backend. It moves to the next only when the
backend did not answer: a network error, a timeout, a rate limit, or a server
error. A refused key also moves on, and the entry reads Needs key in Settings.
An empty result is an answer and does not move on, so a query reaches no more
vendors than it has to. When every backend fails, the model gets
`search-failed`, as it does today.

One call has a 20-second budget inside the turn's own cancellation. Each
backend gets the time left in it, at most 15 seconds, today's SearXNG timeout,
and reading its key from the credential broker spends that same time; a
backend the budget does not reach is journaled as not tried. A turn cancelled
before or between backends sends nothing more, and the backends already asked
are still journaled. Rationale: a
per-backend timeout alone lets three slow backends hold a turn for most of a
minute, and the turn runner's inactivity window is the wrong place to learn
that.

Fallback never leaves the policy: only eligible entries are in the list it
walks. Under Any, the list may still mix regions; the person orders it.

Each call journals the backend that answered and each one that failed, with
the failure kind, so the person can see where a query went. The record
(`web-search.call-routed@1`) names entries and failure kinds, and the thread
and the provider's tool call id it belongs to, so it reads beside that call;
the query stays with the thread's own tool call. A vendor's refusal of the query itself
(an HTTP 4xx other than a refused key or a rate limit) is an answer and does
not move on; a SearXNG instance's is read the same way, except that it takes
no key, so its 401 or 403 refuses every query and moves on as a server error. Which entry's key was refused is held in memory, so after a
restart the next search learns it again.

## Research route

Chat's research route keeps its three values. The `searxng` value now means
Octant's own `web-search` over the backend list, whatever the backends are, so
the UI labels it "Octant web search"; the value itself stays `searxng` on the
wire and in storage, as a citation's `backend` does, so stored threads and
settings and an older client read it unchanged. Rationale: renaming the value
would need a decoder for the old one and would break a mobile client that
predates it, for no gain the label does not already give.

- `searxng` (Octant web search) offers `web-search` when an eligible backend
  exists.
- `provider-native` offers the provider's own search when the provider supports
  it, under every data policy (below).
- `automatic` keeps the order Architecture's Web search section gives: the
  provider's own search first when the provider supports it, then Octant web
  search when an eligible backend exists, so a fresh install searches with no
  setup. A person who wants their own backends ahead of a provider's search
  chooses Octant web search.

A native harness thread in Work and Code follows `automatic`. A turn offers
one search, never `web-search` beside a provider's own. The route's existing
control in Settings › Threads and on a thread stays the only place it is chosen:
the policy decides only which of Octant's backends may answer, and adds no
second switch.

## A provider's own search

A provider's built-in search runs inside the provider's own loop, so Octant
cannot choose its vendor, fall back, or see the query before it is sent. The
data policy does not govern it: under every policy it runs where the route
selects it, as it does on its own, under the person's own agreement with that
provider. Rationale: maintainer decision 2026-11-15: provider search behaves as
it does on its own. The tainted-thread rule still withholds it wherever Octant
cannot refuse a query.

### What each provider offers

| Provider search                                  | ZDR offered                                 | EU processing offered |
| ------------------------------------------------ | ------------------------------------------- | --------------------- |
| Anthropic API, basic web search                  | Yes, under the person's ZDR agreement       | No                    |
| Anthropic API, web search with dynamic filtering | No                                          | No                    |
| OpenAI API (Responses), web search               | With limits, under the person's ZDR terms   | Not confirmed         |
| Any other origin or protocol                     | Not offered: Octant cannot tell who runs it | Not offered           |

The table records what each provider's terms said when this design was
written (November 2026), so a person who needs ZDR or EU processing can see
why the policy does not reach a provider's search and can choose Octant web
search as the route instead. It is not data Octant enforces, and a model
endpoint asks for no statement about its provider's search. The request
builder still asks Anthropic for its basic web search, never the version with
dynamic filtering.

### In the native harness

The native harness offers a provider's own search on two origins only:

- an `anthropic-compatible` endpoint whose address is Anthropic's own API,
  as Anthropic's basic web search server tool;
- an `openai-compatible` endpoint whose address is OpenAI's own API on the
  Responses protocol, as the Responses web search tool.

A gateway, Azure AI Foundry, Ollama, a sign-in endpoint, and the Chat
Completions protocol keep `nativeWebResearch` as `unsupported`: a gateway may
pass the tool through, but Octant cannot tell which search vendor runs the
query or under which terms. The probe reports `supported` on the two origins
above and Architecture's capability table records it once built.

**One search per request.** The request caps the provider's built-in search at
one call: Anthropic's `max_uses: 1`, and the Responses `max_tool_calls: 1`,
which caps built-in tool calls across a response and leaves function calls
alone (OpenAI's SDK types, checked November 2026). The
stream adapter enforces the same cap itself: a second built-in search in one
response fails that step as `unsupported`, as any built-in tool does today, so
a provider that ignores the cap cannot search again on what it just read. Every
built-in tool other than web search stays refused.

**Tainted threads.** Under Strict, below Full access, a thread that has read
outside content is not offered the provider's own search. The offer is decided when the turn
runner sends the turn, after the turn's context is prepared and any owed
outside-content mark is settled, not when the turn's tools are composed:
reading a mentioned thread that is marked, for example, marks the reader in
between, and a decision taken earlier would offer built-in search beside that
content. The loop asks for the decision again before each later request of the
turn, and the endpoint before each retry of a request, so lowering a running
turn below Full access, or a mark recorded from outside the turn, withdraws
the provider's own search from the next attempt for the rest of the turn. Under Strict, within a turn the offer ends at the
turn's first search or first tool answer: the loop cannot tell which tool
result was outside content before the host records it, so it withdraws at the
first one, at the cost of one prompt cache miss in such a turn. A request
that withholds it leaves the built-in tool out and offers `web-search` when an eligible backend exists, where the
tool-call policy can refuse, under Strict, a query that looks like it carries data
([Search queries on a tainted thread](search-query-taint.md)). With no eligible
backend, a tainted thread has no search; a status saying so to the agent is not
built yet. At Full access, and at every level with Strict off, the provider's own search stays offered and the mark is only
recorded, as the tainted-query rule does there. Rationale: Octant sees a
built-in query only after the provider has sent it, so the refusal the
tainted-query rule promises can hold only by not offering the tool; the one
request whose tool list changes, at the moment the thread first reads outside
content, costs one prompt cache miss, which is the price of keeping the rule.

**Outside content.** Every successful built-in search marks the thread as
having read outside content before the model's next step, whatever the Watcher
finds, with the provider and the cited URLs as its source. The mark is made as
soon as the search's results arrive in the stream (Anthropic's
`web_search_tool_result`, OpenAI's finished `web_search_call`), not when the
response ends, so a response that fails, is cut off, or is stopped after it
searched still marks the thread; the text the reply cited is read once the
reply ends, or as far as it got. The stream adapters
read Anthropic's `server_tool_use` and `web_search_tool_result` blocks and
OpenAI's `web_search_call` items with their sources and URL citations; the
Responses request asks for every source with `include:
["web_search_call.action.sources"]`, which OpenAI's web search guide documents
(no OpenAI SDK is installed in this repository to check its types). Anthropic
returns page text encrypted, so the Watcher reads only the titles, URLs, and
cited text, and the journal entry says so.

**Which leads.** A Chat, Work, or Code thread's lead is offered it, on this
host or in a server Project alike. A Side Chat searches only as its source
allows, and a child agent is never offered it: a child's network reach is its
run's clamped grant, enforced per call and by its shell's egress rules, which
cannot see or refuse a query that runs inside the provider, so a child with
network authority searches through `web-search` only.

**Fallback model.** When the lead's model keeps failing and the turn moves to
a fallback model, the offer is decided again for the fallback's endpoint, under
the thread's same research route, taint, and level: a fallback on one of the
two origins above is offered the provider's own search, even when the lead's
endpoint was not, and any other fallback is offered `web-search`, for the rest
of the turn. A search withdrawn earlier in the turn is not offered again.
Rationale: the compatible endpoints send their built-in search only on their
own origin, so carrying the lead's offer over would leave a fallback with
neither search.

**Journal and usage.** The call is journaled as a `web-search` activity with the
query the provider reports, after the fact, the provider as the backend, and
the result URLs. The Responses stream reports a search twice, when its results
arrive and again with the pages the reply cited, so the research and its
citations are journaled once the request that ran it settles: one citation per
page, under the first title any report gave it. A request that fails or is
stopped after it searched still journals that search before its failure.
Rationale: each citation event is kept as a new citation, so one emitted at the
first report could neither gain a page the reply cited later nor replace an
address standing in for a missing title. Each search's count, and its price where the provider reports
or publishes one, joins the turn's usage and cost
([Architecture: context and usage accounting](provider-usage.md#context-and-usage-accounting)).

### What the composer says

A text conversation with research on names the search its next query goes to
(2026-12-29). It decides with the host's rules, `resolveResearchBackend` and then
`decideHarnessProviderSearch`, from what the window already holds:

- With the mark and Strict on, the line names Octant web search. With no
  eligible backend it says that Strict keeps the thread from the provider's own
  search, and where to add a service.
- A model whose tools are not verified gets no tools from Octant, and the
  provider's own search is among them, so the line says that web search is not
  available with this provider and model.
- A Side Chat is never offered the provider's own search, so its line names
  Octant web search.

Two cases it does not cover. A paired browser, a thread's card in Zen and
Navigator's panel do not hold both the mark and Strict, so the line names the
provider's search there although Strict may withhold it. The line is about the
next message: under Strict a turn that starts with the provider's own search goes
on with Octant's after the first one.

### In a vendor runtime

A vendor runtime's own web tools in Work and Code (Claude Code's, Codex's,
OpenCode's, and an ACP agent's) are its native setup's `webTools`, which the
person already turns on per account
([Architecture: providers](../architecture.md#providers)). The data policy
does not limit them: under every policy `webTools` follows the native-setup
policy ([Provider runtimes](provider-runtimes.md)), and Settings › Providers & Models
shows no policy lock beside "Run as itself". Rationale: maintainer decision
2026-11-15: provider search behaves as it does on its own; the policy governs
only the backends Octant itself sends a query to.

`webTools` is off where the thread's own choice is off, and in every mode and
at every level where the account does not run as itself: Full access, a trusted
Project, and the thread's On do not turn it back on (maintainer decision,
2026-11-15). Off means the runtime cannot search,
at every level, Full access included,
because each runtime is launched with its own search switched off unless the
session's setup has `webTools` on, as the provider SDK's `nativeSetup` contract
already requires of a feature reported supported:

- Claude Code leaves `WebSearch` and `WebFetch` out of its tools and refuses
  them.
- Codex starts and resumes every thread with `web_search = "disabled"` in the
  thread's config, which removes its hosted and standalone search tools
  (read from the codex-cli 0.169.0 source).
- OpenCode denies `websearch` and `webfetch` after the person's own rules.
- Mistral Vibe launches with `VIBE_DISABLED_TOOLS` naming `web_search` and
  `web_fetch` (read from the 3.0.3 source).

Rationale: before this, Codex and OpenCode searched whatever the setup said,
so a session whose setup had `webTools` off still reached their own search
services. A Codex or OpenCode thread whose own choice is off therefore no
longer searches at any level. A generic ACP
agent reports `webTools` unsupported: Octant has no switch for its own web
tools, and that is not built.

These tools already mark the thread as having read outside content.

## Settings

Web search ends Settings › Integrations, after the services, in the Tools group
([Settings](settings.md#groups-and-pages)), under two headings that name it,
**Web search** and **Web search services**. The interface says search service, in
these rows and in what the computer answers; backend is this document's and the
code's word (2026-12-29). It shows:

- the data policy, as a choice of the four policies;
- the backend list, reorderable, each row with its kind, region, the two
  statements, and its state in words: Ready in the working ink, Needs key and
  **Held back until you state it keeps no record** (or that it processes in the
  EU or UK) in the held ink, since the person can change it, and Off plain;
- **Add a search service**, which asks for the kind, then the address, key, region, and
  statements the kind takes, and says whose index the service searches and, where the
  address is optional, when to give one (2026-12-29). An address the host would refuse keeps what the
  person typed and gets one red line under the add line, with the field marked
  invalid: said when the person leaves the field or presses Add, checked as the
  host checks it, and gone as soon as the address is one the host takes. A
  refusal of an add by the host is said on the same line. An emptied field
  with a notice under the group lost what was typed and stayed after the field
  was left;
- no Save of its own: each change (the policy, a switch, a statement, a move,
  a removal, an added backend) is saved as it is made, as every other Settings
  row is, and a refusal puts the saved list back with the host's reason. A lone
  Save under the add row did not say what it saved;
- a line saying the policy covers only these backends, while a provider's own
  search and a vendor runtime's own web tools run as they do on their own,
  with a button, **Search used for research**, that opens that row in
  Settings › Threads.

Settings › Threads keeps the research route; its SearXNG address field moves here as the first backend
entry, and a link to the old field opens this page.

## Migration

A stored `searxngBaseUrl` becomes one `searxng` entry, with no statements made
and the policy set to Any, so a host that searched before searches the same
way after. The host reads that entry from Chat settings until the person first
saves a list; the save journals the migrated list as the change's previous
value, and from then on the saved list alone decides. A host with no SearXNG address gets an empty list. A stored research
route of `searxng`, on a thread or as Chat's default, keeps its value and now
searches the backend list.

## Delivery

The four slices together are one delivery: the feature is not done until all
four land. Each slice lands on its own and keeps today's behavior until the
next one:

1. Settings contract, the eligibility policy, the research route's "Octant web search" label, and
   the migration; `web-search` reads the list, holding only SearXNG.
2. The credential broker namespace for search keys, and the Staan, Mojeek,
   Linkup, Brave, and Exa backends with the fallback budget and the journaled
   answer.
3. Settings › Integrations, and each vendor runtime launched with its own
   search off wherever `webTools` is off.
4. A provider's own search in the native harness: the Anthropic and OpenAI
   request builders, the one-search cap and its stream enforcement, the
   tainted-thread withholding, the outside-content marks, journal, and usage.
   Its acceptance includes a live search on each
   of the two origins.

## Open questions

- Staan's retention terms, hosting location, price, and whether it agrees to
  keep no record of queries.
- Which search vendor sees a query through Anthropic's search, and where it
  runs under Anthropic's processing-location settings.
- Whether OpenAI's EU data residency covers its web search, and which limits
  its ZDR terms place on it.
- Whether a local cache of results is allowed under a vendor's terms (one
  vendor's starter terms limit caching to an hour); this design adds none.

## Web search

Octant has one web search, `web-search` (`WEB_SEARCH_TOOL_DEFINITION`): one
name, one argument schema, and one result shape wherever a model meets it. It
searches the host's web search backends for a query of 1 to 512 characters
and returns that query with each result's title, URL, and snippet, 5 results
unless the call asks for 1 to 10. It opens no page.

- **Backends and data policy.** The host keeps an ordered list of backends
  and one data policy (Any, ZDR only, EU only, EU and ZDR), journaled under
  `web-search-settings` and changed only by the host's own person through
  `/api/host-control/web-search`. A pure policy in `packages/domain` returns
  the entries the policy leaves eligible, in the person's order; with none,
  `web-search` is not offered. A SearXNG address Chat settings held becomes
  the first entry, under Any, until a list is saved. Kinds are `searxng`,
  `staan`, `mojeek`, `linkup`, `brave`, and `exa`; a vendor's key lives only
  in the credential broker's `/v1/web-search-credentials/*` namespace, under a
  reference the host assigns, and a new address deletes it. A query moves to
  the next eligible entry only when one did not answer (network, timeout, rate
  limit, server error, refused or missing key), inside a 20-second budget with
  at most 15 seconds each; an empty result stops it. Each call journals where
  the query went (`web-search.call-routed@1`). The policy covers only these
  backends: a vendor runtime's own web tools follow its native setup under
  every policy, and a provider's own search is not governed by it.
- **A provider's own search in the native harness.** On Anthropic's own API
  (the basic `web_search_20250305` server tool, `max_uses: 1`) and OpenAI's own
  API over Responses (`web_search`, `max_tool_calls: 1`), a harness turn whose
  research route picks the provider's search offers that search in place of
  `web-search`, never beside it (`decideHarnessProviderSearch`), under every
  data policy: the policy governs only Octant's own backends (maintainer
  decision, 2026-11-15: provider search behaves as it does on its own). The stream adapters accept one built-in
  search per response and refuse a second, and every other built-in tool, as
  `unsupported`. Under Strict, below Full access, a tainted thread is not offered it
  and searches through `web-search` when a backend is eligible, and the offer ends
  within a turn at its first search or tool answer. The offer is asked again
  before each request, so lowering a running turn's level or marking its thread
  withdraws it, and a lead that falls back to another model is offered the
  provider's search exactly when the fallback's endpoint runs its own, under the
  thread's same rules, and `web-search` otherwise. Each search marks the
  thread as having read outside content (`outside-content-read`, with titles,
  addresses, and cited text for the Watcher) and is journaled as
  provider-native research with its citations once its request settles
  ([Web search backends and data policy](#web-search-backends-and-data-policy)).

- **Where.** A Chat thread is offered it on every provider while its research
  is on and its research route is ready through Octant's own backends (the
  `searxng` route value, labelled "Octant web search"); a provider-native
  route uses the provider's own search instead. Automatic routing picks the
  provider's own search first and Octant's own backends only when the
  provider has none, so a fresh install searches without an endpoint. The
  native harness offers the
  same definition as its own tool in Work and Code, and in Chat under the
  same research grant ([Native harness](native-harness.md#native-harness)). A harness Chat
  thread gets it once, from the harness's own tool set: the turn adds no second
  copy beside it.
- **Invalid queries.** A call with a missing, empty, blank, or over-long query
  is refused as `invalid-query` and searches nothing. It never stands in
  other text for the query: Chat's earlier search, `octant_web_research`,
  searched the person's whole prompt when the query was missing, sending text
  they never meant as a query to the search service. A search the endpoint
  does not answer comes back to the model as `search-failed` rather than
  ending the turn.
- **Outside content.** A successful result marks the thread as having read
  outside content. On a harness thread the call also passes the harness's
  tool-call policy, which under Strict refuses a tainted thread's query that
  looks like it carries data ([Search queries on a tainted thread](search-query-taint.md));
  a Chat thread on another provider searches through its research route, as
  its search did before, without that refusal.
- **Rationale for the name.** `web-search` was already the harness's tool, with
  its policy, Plan rule, and outside-content label keyed to it. Giving every
  Chat provider that name, rather than keeping `octant_web_research` beside it,
  is what lets a harness Chat thread carry one search instead of two, one of
  which skipped the taint rule. The earlier label `octant_web_research` still
  reads in a journaled outside-content list.
