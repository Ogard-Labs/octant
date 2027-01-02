# Agent access from other machines

Status: Approved (2026-11-11, maintainer). AA-11 decided: reach stays on the
person's own network.
Size: Full: a new remote principal, a credential, a listener surface, a
server-hosted MCP endpoint, Settings, and a CLI enrollment step.
Owner: maintainer · Started: 2026-11-11
Build status: all six slices are built: grants, the endpoint, the bridge,
direct keys, visibility (Settings › Computers & devices › Agent access, "Started
by" on threads and in Needs you, push labels, and the paired-device view and
revoke), with each turn an agent sent named for it, and local MCP clients.
OAuth sign-in (the fourth way to connect) is built on the host: its routes,
sign-in codes, the sign-in page, tokens and the paired-browser approval
routes; Settings › Computers & devices › Agent access's **Sign in an app**, signed-in apps and
**Connect an app**, the web app's approval screen and
`octant agent-access sign-in-code` are built on top of it.
The built rules live here, in
[Architecture: Security and authority](../architecture.md#security-and-authority),
and in [Remote client authority](remote-client-authority.md#remote-client-authority-and-pairing).

An agent running on another machine can start and follow work in Octant: a bot
on a home server, a coding CLI on a second laptop, a script on a build box. It
uses the same tools `octant agent mcp` offers on the host itself
([Architecture: scripted callers and other agents](native-harness.md#native-harness)),
under a grant the person creates, scopes, and can revoke at any time.

## 1. Names

"Bot" already means Octant's own host-resident assistants, and "Project grant"
is a bot's permission ([Bots](bots.md)). This design uses:

| Term          | Meaning                                                                                                                |
| ------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Outside agent | A program on another machine that calls Octant on the person's behalf. It is never the person.                         |
| Agent grant   | What one outside agent may do: which Projects, which modes, the highest access level, which tools, limits, and expiry. |
| Agent key     | The credential that proves a request comes from the agent a grant was issued to.                                       |
| Sign-in code  | A one-time code made in Octant for one grant, typed on an app's sign-in page to approve that app's OAuth sign-in.      |
| Signed-in app | An MCP client that signed in to a grant with OAuth; it holds a token bound to that grant, address and endpoint.        |
| Agent access  | The Settings section and CLI command group that create, show, change, and revoke agent grants.                         |

## 2. Requirements

| ID    | Requirement                                                                                                                                                                                                                                                                                                                                                                      |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-1  | An outside agent on another machine on the person's private network can start a thread in a Project its grant names, send further prompts, read the result, answer the thread's questions, and stop a turn.                                                                                                                                                                      |
| FR-2  | Telling a bot "open an agent in my repo in Octant and fix x" works with one tool call, as it does locally (`start_work` with a Project).                                                                                                                                                                                                                                         |
| FR-3  | The person creates a grant, sees every grant with its last use, and revokes or changes it from a local window, the CLI or a device the host's own person paired (maintainer decision, 2026-11-12; built: a device the host's own person paired creates and changes grants over `/api/agent-grants/commands`; any other paired device sees and revokes them).                     |
| FR-4  | Approvals and other requests a thread raises wait on the person in Octant's Needs you list, named as coming from the agent's thread, and reach the person's phone like any other.                                                                                                                                                                                                |
| SEC-1 | An outside agent never exceeds its grant, and a grant never carries remembered answers, approvals, administration, terminals, or the host Browser. A grant's highest level may be Full access when the person chooses it for that grant (maintainer decision, 2026-11-12). An agent grant is not a paired device: the rule that a paired device is the person does not reach it. |
| SEC-2 | Every mutation is journaled with the outside-agent principal; no agent key or secret enters the journal.                                                                                                                                                                                                                                                                         |
| SEC-3 | Revocation takes effect on the next request and ends open sessions and in-flight requests, as device revocation does.                                                                                                                                                                                                                                                            |
| SEC-4 | Reach stays on the person's own network: LAN-private and Tailscale source classes only. Nothing is operated by Octant (AA-11).                                                                                                                                                                                                                                                   |
| SEC-5 | Prompts from an outside agent are outside content: the thread is marked from its first turn, as a thread that read outside content is.                                                                                                                                                                                                                                           |
| NFR-1 | Spend is bounded per grant: running turns at once, turns per day, and request rate.                                                                                                                                                                                                                                                                                              |
| CON-1 | No Octant-operated relay, account, or service (Principles; [Current Release Boundary](../architecture.md#current-release-boundary)).                                                                                                                                                                                                                                             |
| CON-2 | Remote transport and authority are host concerns, not a plugin seam: like the listener, agent access is host transport.                                                                                                                                                                                                                                                          |

Out of scope: outside agents answering approvals, choosing a level above their
grant's own, adding
or binding Projects, reading credentials, changing settings, administering the
listener, pairing, or other grants; agent-to-agent work between hosts (that is
[Linked computers](hub-and-spokes.md)); and any path over the public internet
(AA-11).

## 3. Conceptual design

### Context

```text
 other machine                              the person's host
┌──────────────────────┐   private network   ┌──────────────────────────────────────┐
│ MCP client (a bot,   │                     │ private listener (HTTPS, LAN or      │
│ a coding CLI)        │                     │ Tailscale only)                      │
│   │ stdio            │   bridge: signed    │   └─ agent-access surface            │
│   ▼                  │   requests, pinned  │        /api/agent-access/mcp         │
│ octant agent mcp ────┼──── TLS ───────────►│          │ outside-agent principal   │
│   --connection file  │                     │          ▼                           │
│                      │   direct: bearer    │   server-hosted agent MCP handler    │
│ MCP client speaking ─┼──── agent key over ►│     grant check → thread commands    │
│ Streamable HTTP      │   Tailscale cert    │     under the principal → journal    │
└──────────────────────┘                     │   Needs you ◄─ approvals, questions  │
                                             └──────────────────────────────────────┘
```

### Ways to connect

1. **Bridge (recommended, AA-5).** The outside agent's machine runs the Octant
   CLI: `octant agent mcp --connection <file>` is the same stdio MCP server a
   client already knows, but it forwards every JSON-RPC message to the host's
   agent endpoint instead of answering locally. The connection file holds the
   host origin, its certificate pin, the grant id, and an agent key pair made on
   that machine. Each request is signed, as a paired device's is, so nothing
   replayable crosses the network and no public certificate is needed. Any MCP
   client that can start a command works.
2. **Direct (AA-6).** For an MCP client that only speaks Streamable HTTP, the
   host serves the same endpoint with a bearer agent key. Generic clients do not
   pin a self-made certificate, so direct access needs a certificate the client
   trusts: the listener's Tailscale certificate
   ([Linked computers](hub-and-spokes.md), decision H14), which the person turns on after
   the certificate-transparency note. Direct access is off per grant until the
   person chooses it, because a bearer key can be replayed by whoever holds it.
3. **Local MCP clients (AA-12; maintainer decision, 2026-11-14).** An MCP
   client on the host's own computer (an editor's assistant, another local
   tool) uses Octant as an MCP server under an agent grant too. It joins
   exactly as a bridge does, with `octant agent-access join`, and the person
   confirms its key; it is then held to the same grant scope, outside-content
   mark and approvals in Needs you. Its command is
   `octant agent mcp --connection <file> --local`: the same stdio bridge, which
   sends the same signed requests to the host's loopback server instead of the
   listener origin, reading only where that server listens and never the
   bridge secret. Loopback grants it nothing the grant does not. The existing
   `octant agent mcp` with no connection file stays the local CLI path under
   the bridge secret, which never answers an approval or explicitly requests
   Full access (while still inheriting a Project's remembered Full access
   default when `access` is omitted).
4. **Sign in with OAuth (maintainer decision, 2026-12-14).** Any MCP client
   that speaks OAuth 2.1 signs in the standard way: it finds the sign-in from
   the endpoint's 401, registers itself, and opens Octant's sign-in page. The
   person approves there with a one-time sign-in code made in Octant for the
   grant they choose, or from a browser paired to Octant as its person at
   Full. The app receives a token bound to that grant, that address and the
   agent endpoint. Sign-in works on this computer's loopback server and on the
   listener's Tailscale name with the Tailscale certificate (H14); from
   another computer the address is
   `https://<computer>.<tailnet>.ts.net:<port>/api/agent-access/mcp`. Everything
   a grant does applies unchanged: Projects, modes, models, highest level and
   limits, outside-content marking, approvals in Needs you, expiry and
   revocation.

### Enrolling an agent

1. In **Settings › Computers & devices › Agent access**, or with
   `octant agent-access create <name> --project <name>…`, the person makes a
   grant and chooses its scope (section 4). This is done from a local window,
   the loopback CLI, or a device the host's own person paired, whose Host
   settings in the paired browser show the same Agent access section
   (maintainer decision, 2026-11-12).
2. For a bridge, Octant shows a one-time connection code
   (`octant-agent-1.` + base64url of `{origin, ticketId, ticketProof, pin}`),
   valid for five minutes, the shape of the app pairing code.
3. On the agent's machine, `octant agent-access join <code> --out <file>` makes
   a P-256 key pair, claims the ticket with its public key and a label, and
   writes the connection file (mode 0600). Octant shows the claim with the key
   fingerprint, and the person confirms it in the window that made the grant,
   as pairing approval works. A claim not confirmed within the ticket's life
   lapses.
4. For direct access, the person turns it on for the grant and Octant shows the
   bearer key once (`oak_<grant>_<secret>`, 256 random bits). Only a salted hash
   is kept, in a host store beside the remote session store, never in the
   journal. **Rotate** issues a new key and voids the old one at once.
5. For an app that signs in with OAuth, the person chooses **Sign in an app**
   on a grant (or makes one as the last step of a new grant), or runs
   `octant agent-access sign-in-code <grant>` headless. Octant shows a one-time
   sign-in code such as `K7QM-4TZP-2WXR`: twelve characters in groups of four
   from an alphabet without look-alikes (no 0, 1, I or O; about 60 bits). It is
   made only by the principals that make grants (a local window, the loopback
   CLI, or a device the host's own person paired, over
   `/api/agent-grants/commands`, command `issue-sign-in-code`), works once, for
   that grant only, within five minutes, and ends early at any step that voids
   the grant's credentials. Wrong tries are counted per sign-in page (five end
   that page) and per source address (ten in fifteen minutes), never against
   the person's code: a wrong guess names no code, so counting it against open
   codes would let anyone who can open a sign-in page end them. Under those
   budgets a 60-bit code stays out of reach of guessing. The host keeps only
   its SHA-256 hash, in memory.

## 4. Logical design

### The outside-agent principal

An outside agent is its own principal to the agent-access layer: it is found by
its grant, journaled under its grant, and never listed as a paired device. To
the product routes it reaches, it is presented as a paired-device principal
whose device id is the grant's own scope id (`remote-device`, origin
`octant-agent-access`), dispatched through the same authenticated product
dispatch the listener uses for paired devices.

**Rationale.** Many services decide remote limits with
`principal.kind === "remote-device"`. A new principal kind would pass any such
check written as "is it a device" and fail it as "is it local" only where the
code happens to say so; presenting the agent as a device makes every existing
device clamp apply by construction, so the agent can never hold more than a
paired device does. The agent-access layer then narrows it further to its
grant before any request reaches a route. The grant's scope id is a fresh UUID
that no device holds, so nothing addressed to a device reaches an agent.

### The grant

An agent grant records:

| Field         | Values                                                                                                                                                             | Default                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Name          | Shown on its threads and in Needs you                                                                                                                              | Required                                                           |
| Projects      | An explicit list of active Projects                                                                                                                                | Required for folder and checkout threads                           |
| Modes         | Any of text, folder and checkout; text threads it starts are filed under no Project unless one is named                                                            | The listed Projects' types                                         |
| Highest level | Ask first, Accept edits, Auto, Plan, or Full access when the person chooses it for this grant; never above the Project's own                                       | Ask first                                                          |
| Threads       | Its own threads only, or every thread in its Projects                                                                                                              | Its own                                                            |
| Tools         | `start_work`, `send_message`, `read_thread`, `answer_question`, `stop_turn`, `list_projects`, `list_threads`, `list_waiting`, `archive_thread`, `set_thread_model` | All but `answer_question`, `archive_thread` and `set_thread_model` |
| Models        | Any the host offers, or a named list                                                                                                                               | Any                                                                |
| Limits        | Running turns at once; turns per day; requests per minute                                                                                                          | 2; 50; 60                                                          |
| Expiry        | 30 days idle and at most 90 days absolute                                                                                                                          | 30 / 90 days                                                       |
| Connection    | Bridge, direct, or both; any grant also takes OAuth sign-ins the person approves                                                                                   | Bridge                                                             |

**Read only** in Settings and `octant agent-access create --read-only` select
only `read_thread`, `list_projects`, `list_threads` and `list_waiting`.
Visibility stays independent. The default is still the grant's own threads.
Choose the Project thread scope explicitly to follow existing work. A new
read-only grant uses Ask first for the unused access ceiling. The CLI rejects
`--allow-answers` or a different ceiling with `--read-only`.

Editing a grant preserves its stored tools, including custom subsets.
Choosing Read only removes write tools without adding any missing read tools.
If none would remain, the person must create a separate grant to read work.
Turning off Read only on a saved reader explicitly adds starting, messaging
and stopping work at Ask first. Neither choice changes the connection method,
the selected Projects or the thread scope. The host enforces the saved tool
list for every client, including after reconnect and replay.

`archive_thread` and `set_thread_model` are the person's to tick for a grant;
a new grant leaves them out, and an existing grant keeps the tools it has.
`archive_thread` archives one thread the grant may manage, by the same rule as
`send_message` and `stop_turn` (its own threads, or every thread in its
Projects when the grant says so). The host refuses to archive a thread that
has work a person approved still waiting to start, since archiving would drop
it ([coordinator threads](coordinator-threads.md)). `restore_thread` takes an
archived thread back under the same tick and the same rule, as the person's
Restore does in Octant: Restore is allowed exactly where Archive is
(maintainer decision, 2026-12-19, which replaced "an agent never restores
one"). Lists leave archived threads out, so it reads the one thread by its id
whatever its binding, including a folder thread's single-thread read; the archive lists stay out
of an agent's reach. `set_thread_model` sets the model the thread's next
turn runs on, only to a model within the grant's models and only on a thread
the grant may manage; a turn already running keeps its model. `start_work`
with a model needs no `set_thread_model`: a text thread is created on the
host's default and then set to the chosen model before it takes any turn, a
step the grant allows only on its own new thread and only within its models.
There is no
rename tool: an agent names a thread in `start_work`.

There is no `add_project`: binding a folder is a local-host action. A Project
leaving the list, archived, or rebound drops out of the grant at once.

### The endpoint and route surface

The private listener gains a fourth surface, `agent-access`, holding one route,
`POST /api/agent-access/mcp` (and `DELETE` to end an MCP session). It accepts
the LAN-private and Tailscale source classes; `unknown` is refused as today.
The route is the only one an outside-agent principal can reach: it is not on
`DEFAULT_AUTHENTICATED_ROUTE_MATCHES`, and a device session cannot call it.

Behind it, a server-hosted agent MCP handler answers tool calls and supports
[scoped milestone subscriptions](#milestone-subscriptions). Each tool runs the same thread commands the
local CLI tools send, in process, under the outside-agent principal, after two
checks:

1. **Grant check:** the tool is ticked; the Project, mode, level, and model are
   inside the grant; the thread is in scope (its own, or in its Projects); the
   limits have room. A refusal names the grant rule, never another grant or
   Project.
2. **Remote check:** the resulting product action is one of the routes the
   tools use. Today that is the remote-approvable class
   (`classifyRemoteAction`) a paired device is also held to; once a paired
   device holds what a local window holds, the agent-access guard keeps its
   own closed list and does not widen with it.

The loopback server serves the same `POST /api/agent-access/mcp`, and only it,
to a local MCP client (AA-12): the same credential check, grant check and
remote check, with the source class `loopback`, which only a request to the
loopback server carries. The claim stays on the private listener, so a key is
enrolled the same way wherever it is used. The listener must be on for either
path, because connection codes and the host identity each proof signs come
from it; with remote access off, every agent request is refused.

**Rationale.** Serving the endpoint on loopback reuses the bridge's key, proof
and grant, so a local client needs no second credential kind. Letting a local
client use the bridge secret instead would give it a local window's authority,
which is the opposite of a grant.

The tool definitions and argument schemas move to
`@octant/contracts/agent-access`, so the host endpoint and the local
`octant agent mcp` describe the same tools; each keeps its own runtime.

### Milestone subscriptions

An agent grant with `read_thread` can follow the threads it may read using
[MCP Events (SEP-3415)](https://modelcontextprotocol.io/seps/3415-events-extension)
on MCP `2026-07-28`. The private Streamable HTTP endpoint and the signed
`octant agent mcp --connection <file>` stdio bridge advertise the extension.
The bridge mirrors routing headers, relays stream notifications as they
arrive and closes a stream when the client cancels it. The same bridge can run
on the host with `--local`. The existing network boundary in AA-11 applies.

- `thread.turn_settled` carries a thread ID, turn ID and completed or failed
  status. `thread.input_required` carries a thread ID, request ID and
  question or approval kind for journaled requests. Agents read details
  through the grant and people answer approvals in Octant.
- `thread.turn_stopped` carries a turn ID and `interrupted` or `cancelled`:
  an interrupted or cancelled text attempt, a cancelled folder turn (not a
  fork's carried copy) and an interrupted checkout provider turn. A checkout turn that
  ends `ambiguous` emits nothing, because nobody can say whether it stopped.
- `thread.input_resolved` carries the request ID and kind that
  `thread.input_required` carried, for every ask that emits it: a folder
  request resolved, cancelled, interrupted or expired; a checkout approval
  answered or settled by an owner; a checkout provider question answered; a checkout
  question or approval its turn left open, or withdrawn; a checkout question or
  approval whose answer could not be sent; a settled harness approval or
  question; and a text question answered, or left when its attempt ended. The checkout cases come from
  the `input-settled` operation event, which carries no answer text and names
  the ask (`question` or `approval`) and how it ended: `answered`,
  `unanswered` (the turn ended or the ask was withdrawn with no answer),
  `undelivered` (the answer could not be sent, and the ask cannot be answered
  again, as before) or `interrupted` (the turn was interrupted, or a host
  restart ended it, also on a thread too long to read whole). After an upgrade,
  a question answered before it can be reported once as `interrupted`. Phone
  push ignores the event, and a phone app skips an operation event kind it
  does not know when it reconciles a create retry; an app built before this
  event refuses that read. A
  text attempt repeats its answered questions on later rows, so each request
  keeps one event ID and a stream or webhook delivers it once. An attempt that
  ends drops its open question from the row that ends it, so the feed reads
  the thread's previous 64 text rows for the question the attempt last waited
  on; a waiting attempt writes nothing, so its waiting row sits just before.
- `thread.pull_request_wake` is published only for a wake that started the
  thread; a refused or unmarked wake started nothing and emits nothing. It carries the repository (`owner/name`), number,
  the distinct watch signal kinds and a one-sentence summary Octant writes
  from those closed values ("owner/name#12: checks failed and the branch is
  behind its base."). It comes from a pull request watch's wake and from a
  wake-up that waited for a merge (signal `merged`). The journal keeps no
  forge text, so no text a pull request's author wrote reaches a client.
  Watch changes other than a wake, and delay and cron wake-ups, emit nothing.
- Every type takes an optional `threadIds` list of at most 64 threads (or
  today's single `threadId`); no thread means every thread the grant may
  read. The cap bounds what one request asks the host to check; a client
  that follows more threads names none and gets every thread it may read.
  `thread.milestones` also takes optional `types` and delivers each event
  with a `type` field, so one subscription follows several types and uses one
  slot. A subscription that names a thread the grant cannot read is refused.
  The read right is checked for each event: an event from a thread the grant
  can no longer read is skipped, and a subscription ends only when the grant
  ends or loses `read_thread`. An event keeps its own type's ID whichever
  entry delivers it. Limits are unchanged (maintainer decisions, 2026-12-07,
  approved 2026-12-08).
- Poll and push share the committed journal. Cursor tokens are encrypted,
  scoped to the grant and the sorted filter, and survive restart on the same
  host; a filter of one thread keeps the binding it had before lists, so
  earlier cursors and webhook subscriptions keep working.
  Event IDs are stable for receiver deduplication. A cursor names a journal
  row, never a place inside one, so a poll returns at most `maxEvents`
  events, or every event of one row when that row alone holds more (a text
  attempt row can hold several); the catalog's descriptions say so. A poll
  keeps no record of what it delivered, so a text question answered on one
  row can reach a poll client again from a later row, under the same event ID.
  An expired or unusable position is reported as a gap. Streams recheck access and release their
  slot when they end.
- MCP tool clients can set `wait: true` on `read_thread` to wait for a
  running turn to settle or need attention. This is a bounded read (25
  seconds by default, at most 120 seconds). It also works over local stdio.
- A host operator can enable webhook delivery with
  `OCTANT_AGENT_MCP_WEBHOOK_ORIGINS`, a JSON object mapping grant IDs to
  allowed HTTPS origins. For example,
  `{"grant-id":["https://receiver.example.com"]}`. The allowlist is empty
  by default. The host verifies the receiver's challenge before activation
  and signs callback bodies with Standard Webhooks. Every connection uses
  a validated public IP and the original TLS name. The host ignores
  redirects. Subscriptions expire within an hour, keep signing keys in
  memory, and are rebuilt by refresh with the client's last cursor.
  Revoking a grant stops delivery and attempts a termination notice.
- For earlier webhook clients, `OCTANT_AGENT_MCP_LEGACY_EVENTS=1` on the
  host opts webhook-enabled grants into the draft discovery alias and
  envelope details. They advertise `capabilities.events`, accept omitted
  legacy routing metadata on webhook methods while checking values sent,
  and use the event ID as the delivery ID. Use a dedicated grant for a draft
  client. Ordinary MCP tool negotiation still uses `initialize` where the
  caller uses an older revision.
- A user-operated hosted connector can be evaluated through a tunnel that
  runs the signed local bridge on the user's machine. The bridge uses a
  dedicated scoped grant issued and confirmed by the person. The deployment
  prerequisites, hosted callback lifecycle and named-client receipt still
  need live verification before documenting a supported hosted setup.

### Credentials on each request

- **Bridge:** every request carries `x-octant-agent-proof:
  v1.<grant>.<time>.<nonce>.<signature>`, a P-256 signature over the method,
  path, body digest, time, nonce, and the host id, with 30-second skew and a
  nonce table, the pattern of `x-octant-hub-link`. MCP requests are few and
  small, so there is no session round.
- **Direct:** `Authorization: Bearer oak_…` over TLS. The host compares the
  hash in constant time and answers every failure with the same
  `unauthorized`, whatever the reason.
- **Signed-in app:** `Authorization: Bearer oat_<connection>_<secret>`, a
  256-bit secret. It is looked up by its connection id, compared by salted
  hash in constant time, and checked against the grant's generation; it works
  only on `POST /api/agent-access/mcp` and only on the origin it was issued
  for (`http://127.0.0.1:<port>` and `http://localhost:<port>` are separate
  origins). It lasts 30 days from sign-in and never past the grant's expiry,
  with no refresh token. Each sign-in is a row in a host store beside the
  direct keys' hashes: connection id, grant id, generation, client id and the
  name and return addresses it registered, the return address used, origin,
  signed-in time, expiry, last use and where from, and the token's salted
  hash.
- **No credential:** a request with neither header answers 401 with
  `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/api/agent-access/mcp", scope="agent"`,
  so a client can find the sign-in. A credential that fails still answers the
  bare `unauthorized`.

### OAuth sign-in

Built on the host (maintainer decision, 2026-12-14). Every path is relative to
the address the request came in on, and each answers only on a **known
origin**: the loopback server as `http://127.0.0.1:<port>` and
`http://localhost:<port>` (each its own issuer), and the listener's `*.ts.net`
name while it serves the Tailscale certificate (H14). The issuer and resource
come only from that list, never from a `Host` header alone. On any other origin
(a LAN address with the listener's own certificate, plain `http`, an unknown
host) every route refuses with "Turn on Tailscale HTTPS to sign in from
another computer." With remote access off every route refuses, loopback
included, as the endpoint does.

| Path                                                                             | Method | What it does                                                                                                                                            |
| -------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/.well-known/oauth-protected-resource/api/agent-access/mcp` (and the root form) | GET    | RFC 9728: resource `<origin>/api/agent-access/mcp`, authorization server `<origin>`, header bearer only, scope `agent`                                  |
| `/.well-known/oauth-authorization-server`                                        | GET    | RFC 8414: the endpoints below, `code` only, `authorization_code` only, `S256` only, `none` client authentication only, `iss` in the response (RFC 9207) |
| `/oauth/agent-access/register`                                                   | POST   | RFC 7591, public clients only                                                                                                                           |
| `/oauth/agent-access/authorize`                                                  | GET    | The sign-in page; the only agent route that takes a query                                                                                               |
| `/oauth/agent-access/authorize`                                                  | POST   | The page's answer: a sign-in code, or Deny                                                                                                              |
| `/oauth/agent-access/token`                                                      | POST   | The authorization code grant, form-encoded                                                                                                              |
| `/oauth/agent-access/revoke`                                                     | POST   | RFC 7009, for an app signing itself out                                                                                                                 |

- **Registration.** Public clients only (`token_endpoint_auth_method: none`)
  and the `authorization_code` grant only; a request that also lists
  `refresh_token` is registered without it. Return addresses: loopback `http`
  on any port (RFC 8252), or exact `https` addresses; app schemes are refused.
  `client_name` loses control and format characters (so a bidirectional
  override cannot reorder the page), is capped at 80 characters, and is
  always shown as "calls itself …". A registration lives in memory, at most
  256 for 24 hours and 16 per source address, until a sign-in that uses it
  finishes; then it is kept with that sign-in's row, until the app's last
  sign-in ends. Per source, 20 registrations a minute.
- **Authorize** checks, in order: the client is registered; the return
  address is registered and allowed; PKCE uses `S256`; `resource` equals this
  address's endpoint; `scope`, when given, is `agent`. A failure before the
  return address is checked shows on the page and is never redirected; later
  ones return to the app with the OAuth error. A valid request is held in
  memory for five minutes (client, return address, PKCE challenge, resource,
  origin and `state`); at most 5 are open per source address and 20 in all.
  The page carries the request's id and a random page secret in its form.
- **The page.** Server-rendered, it works without JavaScript and loads
  nothing from anywhere. It shows the name the app gives itself and the return
  address, and marks one that is not on this computer: "It returns to
  another website, not to an app on this computer". It has a sign-in code
  field, Approve and Deny. On the Tailscale origin it also links to the web
  app's approval screen (`/?appSignIn=<id>`), carrying the
  request id and never the page secret. Everything from the client is
  HTML-escaped; the page's policy is `default-src 'none'` with its one style
  by hash, `frame-ancestors 'none'` (and `X-Frame-Options: DENY`), and
  `form-action 'self'` plus the return address's origin, because a browser
  checks a form's redirect against `form-action`; the listener keeps only a
  policy of that exact form.
- **The page's answer** needs the page secret. A right sign-in code finishes
  the sign-in for its grant; a wrong one shows again, five wrong codes end
  the sign-in, and per source at most ten wrong codes in fifteen minutes.
  Deny returns `error=access_denied`.
- **A paired browser's approval** is a signed paired-device request, as the
  web app's other actions are: `POST /api/agent-grants/sign-in-requests/read`
  and `.../deny` from any device the host's own person paired (Read only
  included: reading changes nothing and denying only refuses authority,
  catalogued as `settings.read-non-secret` and `agent-access.revoke`), and
  `.../approve` with a chosen grant only from one at Full (no catalogued
  action). Each takes the request id in a JSON body and answers the address
  the browser follows back to the app. A local window, an unproved device and an outside agent are refused.
- **The approval screen** is the web app's root with `?appSignIn=<id>`,
  opened in a browser paired to Octant. It stays at the root because the
  packaged web app loads its scripts relative to the page, so from a deeper
  path none load and the screen never opens. It reads the request and shows the name
  the app calls itself, the return address (marked clearly when it is not a
  loopback address), and the origin it signs in at. A device at Full as the
  host's person picks one of the person's active grants, with **Approve** and
  **Deny**, or **New grant…**, which leaves for Agent access to make one. A
  Read only device shows only **Deny**; the host refuses an approval from it
  regardless. After an answer the browser goes to the address the host
  returns. An expired or unknown request shows the host's short reason and no
  buttons.
- **Connect an app** in Settings › Computers & devices › Agent access lists the clients that sign in
  with OAuth, each with the client's own documented command or config for a
  remote Streamable HTTP server: Claude Code (`claude mcp add --transport http`,
  `claude mcp login`), Codex (`codex mcp add --url`, `codex mcp login`),
  OpenCode (a `remote` entry under `mcp.servers`, `opencode mcp auth`),
  Hermes Agent (`hermes mcp add --url … --auth oauth`) and OpenClaw
  (`openclaw mcp set` with `transport` `streamable-http` and `auth` `oauth`,
  `openclaw mcp login`). Other MCP client gives the address and "sign in with
  OAuth"; Bridge (no OAuth) gives the `octant agent-access join` and
  `octant agent mcp --connection` setup. The address is this computer's
  loopback address and, when the listener serves its Tailscale name with the
  Tailscale certificate, `https://<name>.ts.net:<port>/api/agent-access/mcp`;
  no other address is offered, since sign-in is refused elsewhere. A client's
  setup follows its documentation and is updated when that changes. Hosted
  cloud apps are not listed.
- On approval the page or the browser goes to the return address with
  `code`, `state` and `iss`. The authorization code is 256 random bits, single
  use, lives 60 seconds, and is bound to the client, return address, PKCE
  challenge, resource, origin and grant.
- **Token.** The endpoint checks the code, verifier, return address, client,
  origin and resource, spends the code on its first use, right or wrong, and
  returns `access_token` (`oat_…`), `token_type: Bearer`, `expires_in` (at most
  30 days, never past the grant's expiry) and `scope: agent`. Every failure
  answers `invalid_grant`. Per source 30 requests a minute; a registered or
  signed-in client 10 a minute from each source, since a client id is no
  secret and another address must not spend the app's own budget. An
  unknown client id gets no budget of its own, so it leaves nothing behind.
  The authorization code carries the grant's generation; a step that voids
  the grant's credentials before the exchange refuses it.

**Rationale.** No refresh tokens: a refresh token would let a sign-in outlive
the 30 days the person saw, and an app that signs in again goes back through
the page, where the person sees it. Dynamic registration only, with no client
metadata documents: Octant never fetches an address a client names during
sign-in, so the host makes no outbound request an unauthenticated page could
point. Approval on the page itself, by a code made in Octant or the person's
own paired browser: only someone who already holds Octant's authority can
finish a sign-in, and the code ties the approval to the page it was typed
into, so a sign-in someone else started on the network never completes on
its own. These refusals apply with Strict off: plain `http` and origins with
the listener's own certificate, unregistered return addresses, PKCE `plain`,
confidential clients, and wrong or spent sign-in codes protect the hard line
"Authority is checked on the host before any side effect; a phone or web
client never exceeds what the person allowed on the host"; redacting `oat_`
protects "never journals a secret value, and redacts secrets from logs, the
journal, and exports"
([principles](../architecture.md#overview-and-principles)).

### What an outside agent sees

`read_thread` returns the newest turns' prompts and replies, open questions,
and what waits on the person, for threads in scope only. The host's Needs you
list answers local windows only, so for an outside agent "what waits" comes
from the thread's harness session (its pending approvals) and is reported as
incomplete, never as nothing waiting. It never returns file
contents, diffs, terminal output, credentials, or other threads. `list_waiting`
lists only rows on threads in scope. `list_threads` lists only threads in scope.

### Structured tool results, error categories, and thread paging

- **Shared schemas and envelopes.** Local stdio (`octant agent mcp`) and the
  private HTTP endpoint (`POST /api/agent-access/mcp`, including through the
  signed bridge) advertise JSON Schema `outputSchema` on every tool and return
  `structuredContent` alongside readable text in `content[0].text`, retaining
  existing protocol envelopes (`resultType: "complete"` on MCP `2026-07-28`,
  standard JSON-RPC result on earlier revisions). On failure (`isError: true`),
  `content[0].text` carries the human-readable refusal and `structuredContent`
  carries `{ error: { category, message, threadId? } }` using a closed set of
  stable categories (`invalid-argument`, `forbidden`, `not-found`, `conflict`,
  `rate-limited`, `unconfirmed`, `unavailable`, `failed`).
- **Applicable inputs only.** Under an agent grant, `tools/list` omits
  unsupported options from tool schemas: `start_work` omits `addProject` from
  its `inputSchema` and `addedProject` from its `outputSchema`, narrows
  `access` to the levels the grant allows, and narrows `mode` to `"auto"` plus
  the grant's modes. Local stdio without a grant preserves existing local-only
  options (`addProject`, `add_project`).
- **Bounded continuation on `list_threads`.** `list_threads` reads existing
  mode summary endpoints (`/api/code/navigation`, `/api/work/threads/bootstrap`,
  and paged `/api/chat/navigation?reads=pages`, following continuation pages so
  older active Chats past the first page are never dropped) without loading
  per-thread transcripts, filters rows against the caller's current grant before
  paging, and orders ties deterministically by `updatedAt` descending, `mode`
  ascending, and `threadId` ascending. When more eligible threads remain past
  `limit` (1–100, default 20), it returns an HMAC-authenticated opaque
  `nextCursor` bound to the caller identity and normalized query; tampered,
  expired, cross-caller, or mismatched-query cursors fail with
  `invalid-argument`, and every page rechecks current Project, mode, and thread
  grants. Each row includes its current `status` (`running`,
  `waiting-for-answer` only when the summary proves an
  external-caller-answerable question, `waiting-for-person` for approvals and
  waits where the summary cannot prove external answerability — including every folder or checkout thread's wait, and a text thread's wait whose summary does not distinguish protected
  secret or person-only questions from ordinary questions, leaving detailed
  `read_thread` to classify ordinary text questions as `waiting-for-answer` and
  protected ones as `waiting-for-person` — `idle`, or `unknown` when the summary
  lacks runtime state) and, for local stdio and loopback callers whose thread id
  is a canonical UUID, a safe local deep link `openInOctant`
  (`octant://<mode>/thread/<uuid>`) with no query parameters, credentials,
  prompt text, or approval authority. If any applicable mode summary or
  continuation page fails to load, `list_threads` fails with a categorized error
  rather than returning a partial page with a skipping cursor.

### Durable caller retry keys

`start_work` and `send_message` accept an optional `idempotencyKey` (8–128
printable ASCII characters, no whitespace or control characters) so lost
replies, concurrent retries, or host restarts never create a duplicate thread,
dispatch a second turn, or double-charge turn budgets. Callers that omit
`idempotencyKey` keep existing behavior with no stored receipt state.

- **Caller isolation.** Keys are scoped by `(callerId, toolName, keyDigest)`.
  Granted callers (bridge, direct bearer, OAuth sign-in, and loopback signed
  bridge) use `grant:<grantId>`; local `octant agent mcp` over the loopback
  bridge-secret path uses `local-cli` via the loopback desktop route
  `POST /api/desktop/agent-access/mutation-receipts`. Callers never see or
  collide with each other's keys.
- **Mandatory correlation IDs.** Text thread creation accepts a caller-supplied
  UUID `threadId` (matching folder and checkout threads) and refuses duplicate or malformed
  IDs. Every `start_work` claim pre-generates and durably records mandatory
  `threadId` (`plannedThreadId`) and `plannedTurnId` (`submissionId`, `turnId`,
  or `operationId`); every `send_message` claim records the target `threadId`
  and `plannedTurnId`.
- **Canonical request matching and `conflict`.** Before hashing `payloadDigest`,
  the host resolves `folder`/`project` to `(resolvedProjectId, resolvedMode)`
  and `model` to `(resolvedProviderInstanceId, resolvedModelId)`, excluding
  transient observation options (`wait`, `timeoutSeconds`). Local-only
  `start_work` with `addProject: true` hashes the resolved canonical folder root
  digest (`canonicalFolderRootDigest = sha256(realpath)`) and `resolvedMode`
  before Project creation and persists `canonicalFolderRootDigest` plus
  `plannedProjectId`/`createdProjectId` on the receipt (never raw paths), so
  retrying the same `addProject: true` call after Project creation matches
  canonically and crash recovery reuses the created Project. Reusing an active
  or retained key with a different `payloadDigest` fails immediately with
  `errorCategory: "conflict"` without touching the original thread, turn, or
  turn budget.
- **Atomic claim, turn-budget accounting, and coalescing.** Pre-flight
  authority and canonical resolution run before any claim or budget spend.
  Inside one journal + SQLite transaction, the host checks `runningTurns`
  (active threads plus in-flight `pending` claims and unkeyed turn starts) and
  `turnsPerDay` (non-refunded charged turns in the rolling 24-hour window,
  shared with unkeyed turns) and appends `agent-access.mutation-claimed@1`. Concurrent retries with the same key and
  payload coalesce onto the in-flight execution instead of starting a second
  turn or charging budget twice. Deterministic pre-dispatch or pre-provider
  refusals settle as `rejected` with `budgetRefunded: true` (releasing both
  concurrency and daily budget); durable thread-journal acceptance settles as
  `accepted` with `turnId: plannedTurnId`; ambiguous transport, timeout, or
  provider failures settle as `unconfirmed` (`dispatch-unconfirmed`), keeping
  the daily budget charged and returning safe `read_thread` guidance without
  auto-resending. Per-HTTP `requestsPerMinute` limits still apply to every
  request.
- **Authority recheck on every replay.** Before returning any stored or
  recovered receipt (`accepted`, `pending`, `rejected`, or `unconfirmed`), the
  host rechecks the caller's current grant standing (active grant, ticked tool,
  mode, Project, thread scope, Done/archive). Revoked grants receive
  `401 unauthorized`; narrowed grants receive `forbidden` without revealing a
  previously created `threadId`.
- **Deterministic crash recovery.** On startup and lazily when hitting an
  orphaned `pending` receipt whose owning execution is gone, the host inspects
  the authoritative thread journal for `(threadId, plannedTurnId)` without ever
  starting a provider turn or re-executing a command:
  - `pending` `start_work`, neither `threadId` nor `plannedTurnId` in journal →
    settle `rejected` (`unavailable` / `interrupted-before-create`,
    `budgetRefunded: true`).
  - `pending` `start_work`, `threadId` exists and `plannedTurnId` absent →
    settle `unconfirmed` (`dispatch-unconfirmed`, budget kept charged) with
    `threadId` and safe `read_thread` guidance.
  - `pending` (`start_work` or `send_message`), `plannedTurnId` exists →
    settle `accepted` (`turnId: plannedTurnId`, ensuring grant attribution) and
    return live `read_thread` state.
  - `pending` `send_message`, `plannedTurnId` absent → settle `unconfirmed`
    (`dispatch-unconfirmed`, budget kept charged) with `threadId` and safe
    `read_thread` guidance.
  - Already settled `accepted`, `rejected`, or `unconfirmed` → recheck
    authority and return live `read_thread` state, deterministic closed-enum
    refusal text, or `unconfirmed` guidance without re-sending or spending
    budget.
- **Non-evicting retention and capacity.** Active replay lasts 24 hours
  (`expiresAt = claimedAt + 24h`) followed by a 7-day tombstone grace window,
  capped at 512 stored records per caller. Retrying a settled terminal
  (`accepted`/`rejected`) key during the grace window fails with
  `invalid-argument` (`idempotency-key-expired`). `pending` and `unconfirmed`
  receipts are never silently pruned on TTL expiry or capacity pressure:
  expired `pending` records run deterministic recovery first, and `unconfirmed`
  records remain retained rather than re-executing as fresh. When at capacity,
  only settled terminal (`accepted`/`rejected`) rows past the 7-day grace window
  are pruned oldest-first; if none are prunable, new claims fail closed with
  `rate-limited` (`idempotency-capacity-exhausted`).

### Local read-only client flow

A small local status client or dashboard can use a read-only grant
(`list_projects`, `list_threads`, `list_waiting`, `read_thread`,
`threads: "project"`) joined over the loopback signed bridge
(`octant agent mcp --connection <file> --local`) without holding any write,
Project-binding, or approval authority:

1. Page through active work with `list_threads` (following `nextCursor`) to
   display each thread's `status` and its `openInOctant` link.
2. Subscribe or poll `thread.input_required` / `thread.milestones` via
   `events/poll` or `events/stream` and persist the returned cursor so the
   client resumes cleanly after disconnect without missing milestones.
3. When a thread enters `waiting-for-person` or emits `thread.input_required`,
   direct the person to open `openInOctant` (`octant://<mode>/thread/<uuid>`)
   so approvals and decisions stay with the person in Octant.
4. Revoking the grant immediately ends both tool calls and event polling
   (`401 unauthorized`).

### Approvals, questions, and outside content

- Approvals and decisions go to Needs you on every device, labeled
  "<agent name> · <thread>", and to push like any other. The agent sees that
  the thread waits on the person and nothing it could answer.
- With `answer_question` ticked, the agent may answer a harness question or a
  text turn's question on a thread in scope, the questions the local tool
  answers. Every other request kind is the person's.
- Every prompt an outside agent sends is journaled as outside content, so the
  thread is marked from its first turn and every rule for marked threads
  applies (host lists on marked commands, the tainted-search rules, the outside
  content note on approvals).

### Visibility

- Settings › Computers & devices › Agent access lists each grant: name, scope,
  connection kinds (bridge, direct, and `oauth` when an app is signed in),
  enrolled key fingerprints, last use with where it came
  from (this computer, the LAN, or Tailscale),
  threads started, turns today, and its signed-in apps (`signIns` in the
  grant view: the name each calls itself, when it signed in, its last use and
  where from, the return host, and when it expires), each with **Sign out**. Change and Revoke are there; any paired
  device, a Read only one included, sees the list and can revoke, since
  revoking only reduces authority (`GET /api/agent-grants`,
  `POST /api/agent-grants/revoke`, action `agent-access.revoke`, journaled as
  that device; maintainer decision, 2026-11-26). A paired browser that may
  revoke but not make grants sees the same list with Revoke only (remote
  surface `agent-revoke`). An outside agent reaches neither route.
- A thread an outside agent started shows "Started by <agent name>" in its
  pane header and on its sidebar row, read from `GET /api/agent-grants/threads`,
  which names each such thread with its grant's current name.
- Every turn an agent sent, in a thread it started or in a Project thread the
  person made, shows as a line from "<agent name> · outside agent" in place of
  the person's bubble, marked as outside content
  ([Messages from another thread or agent](thread-view.md#messages-from-another-thread-or-agent)).
  The turn records the agent as its sender, with the grant's name at that time
  ([Who sent a message](thread-messaging.md#who-sent-a-message)). The
  host also journals the turn by the id its turn record keeps, which the sender
  chooses before the send: a checkout turn's operation id, a text turn's submission
  id, a folder turn's id. A turn start without such an id is refused, and a send
  the host refused records nothing. The label follows the prompt when the
  person forks the checkout thread or branches the text thread: a fork's inherited
  turns are named under the thread that ran them, and a text branch's copied
  turns keep their submission ids. The names come with the "Started by" list
  (`GET /api/agent-grants/threads`, the newest 2,000 turns), so a renamed grant
  renames its turns. A turn past that list keeps the name it was recorded
  with, as every turn does on the phone, which does not read the list. A turn
  from before the record is named by the list alone.

### Revocation and expiry

Revoke, expiry, a Project leaving the grant, rotation, the listener turning
off, and a host identity rotation each void the grant's credentials in one
journaled step (generation + 1). The listener turning off (the person's
disable, not a server shutdown) and a host identity rotation are journaled for
each active grant as `grant-changed@1` with its name and scope unchanged, by
the host; enrolled bridge keys and a direct key stay, as at any grant change.
Every such step also ends the grant's open sign-in codes and its open MCP
sessions and event streams. Every app's OAuth sign-in to the grant ends
at that step too (journaled `oauth-disconnected@1`, reason `grant-ended`), and
a token whose sign-in recorded an older generation is refused even if its row
survived; any other grant change that raises the generation (a rename, a
narrowed scope, a key removed) signs its apps out too, so they sign in again
under what the grant now allows. One sign-in also ends when the person
chooses **Sign out** on it (command `sign-out-app`), when the app revokes its
own token (RFC 7009), or when its 30 days run out. Open MCP sessions end and in-flight requests
are cancelled through the remote request registry, as device revocation does.
Turns already running keep running, since they are the person's threads; the
revoke dialog offers **Also stop its running turns**. A Read only device does
not get that choice, and the host refuses its revoke that asks to stop turns:
the stop can end the person's own turn on a thread the agent used, and Read
only never acts on a turn.

A grant that narrows narrows the agent's existing threads too. Every thread in
reach, whether the agent started it or the person did in a granted Project, is
in scope only while its mode and Project are in the grant. The agent may start
a turn or send an answer only on a thread whose current access is within the
grant's highest level (Full access, and its sandbox choice, only when the
grant names it; `start_work` then accepts an explicit `full-access`, kept on
the new thread alone because a grant cannot remember a level on a Project, and
refuses it for every other grant; maintainer decision, 2026-11-13) and whose
current model
is one the grant includes; otherwise the turn is refused, and the person can
change the thread. Every prompt and answer an agent sends marks its thread as
outside content before it is sent, and nothing is sent when the mark cannot be
recorded. The running-turn limit counts turns still starting, so turns started
at the same moment cannot pass it together, and counts turns on every thread
the agent ran one on, not only the threads it started.

### Journal

Aggregate `agent-access-grant`, one stream per grant:
`agent-access.grant-created@1`, `grant-changed@1`, `key-enrolled@1`,
`key-removed@1`, `direct-key-rotated@1`, `grant-revoked@1` (by the person, at
expiry, or after 30 idle days), `thread-started@1`, `turn-sent@1`,
`oauth-connected@1` (grant id, connection id, the name the app gives itself,
the return address's host, origin kind `this-computer` or `tailscale`, and how
it was approved, `sign-in-code` or `paired-browser`; its actor is the person
who made the code or approved), and `oauth-disconnected@1` (connection id and
reason: `signed-out`, `revoked-by-app`, `expired`, or `grant-ended`; its actor
is the person when a person did it). Events carry the grant id, name, scope,
key fingerprints, thread and turn ids, and the deciding principal, never a key
or a hash. Tokens, their hashes, authorization codes, sign-in codes, PKCE
values and page secrets are never journaled, and a denied or expired sign-in
is not journaled at all. The product events an agent's
requests cause are journaled under the paired-device principal whose device
id is the grant's scope id.

Durable caller retry keys use a separate aggregate `agent-mutation-receipt`
(one stream per caller, excluded from cross-host store import) with two compact
events: `agent-access.mutation-claimed@1` and
`agent-access.mutation-settled@1`, projected idempotently into the rebuildable
SQLite table `agent_mutation_receipts`. Neither event stores raw prompt text,
credentials, raw provider or upstream error strings, raw file paths, or tool
outputs; refusals store only closed-enum `{ errorCategory, refusalCode }` pairs
rendered from static templates, and journal replay never starts a provider turn
or re-executes a command.

## 5. Threat model

| Threat                                                             | Control                                                                                                                                                                                                                                 | Residual risk                                                                                                                                             |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A stolen bearer key is replayed                                    | Private-network source classes only; scope; limits; expiry; last use and source shown; one-step rotate and revoke. Bridge mode carries no replayable secret.                                                                            | Whoever holds a direct key can act within its grant until it is revoked.                                                                                  |
| A compromised agent sends harmful prompts                          | Full access only where the person chose it for the grant; below it the person answers approvals and marked-thread rules apply; prompts are outside content at every level; Projects named explicitly; spend limits.                     | It can spend turns and read replies of its own threads within the limits; on a Full access grant its prompts run unasked, which is what the person chose. |
| Prompt injection exfiltrates through reads                         | Reads cover only threads in scope and only replies, questions, and waiting rows; no files, diffs, or terminal output.                                                                                                                   | A reply the agent itself caused can contain what the thread read.                                                                                         |
| The agent widens its own authority                                 | Grants are created and widened only by the person (a local window, the loopback CLI, or a device the host's own person paired); no administrative route is on the agent's surface; identity in the payload is refused.                  | None known.                                                                                                                                               |
| Host impersonation                                                 | Bridge pins the listener certificate from the connection code; direct mode relies on the Tailscale certificate.                                                                                                                         | Direct mode trusts the tailnet name's public certificate.                                                                                                 |
| Guessing keys or tickets                                           | 256-bit keys; five-minute single-use tickets with five failures; per-source budgets like pairing; one `unauthorized` for every failure.                                                                                                 | None known.                                                                                                                                               |
| A local process uses the loopback endpoint                         | It needs a key the person confirmed for a grant and a fresh signed proof, as a bridge does; the claim is served only on the listener; loopback adds nothing to the grant.                                                               | Any local process that can read the connection file acts within its grant; the file is written owner-only.                                                |
| Approval flooding                                                  | Running turns and turns per day are capped per grant; each pending request names the agent, and revoking it stops new ones.                                                                                                             | The person still sees the requests already raised.                                                                                                        |
| Someone on the network starts a sign-in and hopes it gets approved | A sign-in finishes only with a one-time code the person made in Octant for a chosen grant, typed on that page, or with an approval from the person's own paired browser at Full                                                         | A person who types their code into a page someone else opened gives that app the grant                                                                    |
| Guessing a sign-in code                                            | About 60 bits; single use; five minutes; five wrong tries end the page they were typed on; ten wrong tries per source address in fifteen minutes; wrong tries never end the person's code                                               | None known                                                                                                                                                |
| A crafted sign-in link sends the code elsewhere                    | Return addresses must be registered exactly. The page marks any address that isn't loopback. PKCE ties the code to the client that started. Codes are single use and live 60 seconds. The token endpoint is on the private network only | Approving a sign-in that returns to an unknown `https` host gives that host the grant, if it can reach this computer                                      |
| A stolen OAuth token is replayed                                   | Bound to one origin and the endpoint; private source classes; hash only; at most 30 days and never past the grant; last use and address shown; Sign out                                                                                 | A stolen token works within its grant until it expires or is signed out, as a direct key does                                                             |
| The open sign-in routes are flooded                                | Private source classes only; per-source and total caps; small bodies; bounded, memory-only state; rate budgets only for sources and known clients                                                                                       | A flood from inside the private network can delay real sign-ins                                                                                           |
| A request names a host Octant doesn't serve                        | The issuer and resource come only from known origins                                                                                                                                                                                    | None known                                                                                                                                                |
| An OAuth token is used for something else                          | Bound to the agent endpoint; refused on every other route                                                                                                                                                                               | None known                                                                                                                                                |
| Tokens leak into transcripts or logs                               | `oat_` is in both redaction lists. Tokens appear only in the token response and the `Authorization` header                                                                                                                              | As for redaction today: a key split across two streamed chunks is not caught                                                                              |

## 6. Decisions

| ID    | Decision                                                                                                                                                                                                                                                                                                                                                                                                      | Status   |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| AA-1  | An outside agent is its own principal, found and journaled by its grant; product routes see it as a paired-device principal with the grant's scope id.                                                                                                                                                                                                                                                        | Approved |
| AA-2  | Its authority is an agent grant: named Projects, modes, highest level (Full access when the person chooses it for the grant; maintainer decision, 2026-11-12), tools, models, limits, and expiry, inside the clamps of a restricted device session. Its prompts stay marked as outside content.                                                                                                               | Approved |
| AA-3  | Grants are created and widened from a local window, the loopback CLI, or a device the host's own person paired (maintainer decision, 2026-11-12; built: such a device sends grant commands over `/api/agent-grants/commands`, journaled as the device).                                                                                                                                                       | Approved |
| AA-4  | The only route an outside agent reaches is `POST /api/agent-access/mcp` on a new listener surface; the tools run in process under the principal.                                                                                                                                                                                                                                                              | Approved |
| AA-5  | The bridge (`octant agent mcp --connection`) is the recommended connection: a key pair made on the agent's machine, signed requests, pinned TLS.                                                                                                                                                                                                                                                              | Approved |
| AA-6  | Direct Streamable HTTP with a bearer key is opt-in per grant and needs the listener's Tailscale certificate.                                                                                                                                                                                                                                                                                                  | Approved |
| AA-7  | No `add_project` and no approvals: binding folders and answering approvals stay with the person.                                                                                                                                                                                                                                                                                                              | Approved |
| AA-8  | Prompts from an outside agent are outside content; its threads are marked from the first turn.                                                                                                                                                                                                                                                                                                                | Approved |
| AA-9  | Revocation voids credentials at once and ends sessions and in-flight requests; running turns continue unless the person also stops them.                                                                                                                                                                                                                                                                      | Approved |
| AA-10 | Spend limits per grant: running turns at once, turns per day, requests per minute.                                                                                                                                                                                                                                                                                                                            | Approved |
| AA-11 | Reach stays on the person's own network; hosted bots on the public internet are not supported.                                                                                                                                                                                                                                                                                                                | Approved |
| AA-12 | An MCP client on the host's own computer uses an agent grant, joined and confirmed as a bridge is, over the loopback server with the bridge's signed requests (maintainer decision, 2026-11-14).                                                                                                                                                                                                              | Approved |
| AA-13 | Any MCP client signs in with OAuth 2.1 (dynamic registration, PKCE `S256`, public clients), approved on the sign-in page with a one-time sign-in code made in Octant or from the person's paired browser at Full; one 30-day token per sign-in, never past its grant, no refresh token; loopback and the Tailscale name only (maintainer decision, 2026-12-14; rationale in [OAuth sign-in](#oauth-sign-in)). | Approved |

### AA-11: reach from the public internet (decided: option 1)

A bot hosted by someone else (a cloud chat assistant) cannot join the person's
LAN or tailnet, so nothing above reaches it. Allowing it would change the
Principles line "Remote access is host-to-device over the user's own network",
which needs the maintainer's explicit decision. The choices:

1. **Keep reach private (the default this design assumes).** Hosted bots are
   not supported; a bot the person runs on their own machine or tailnet is.
2. **Person-operated public ingress for the agent endpoint only.** The person
   exposes `/api/agent-access/mcp` through a tunnel they operate (for example
   Tailscale Funnel). A new source class, `public-ingress`, is accepted only on
   the agent-access surface, only for grants marked public, with tighter limits
   and direct mode only; pairing and every other surface still refuse it. Still
   nothing Octant operates.
3. **Octant-operated relay.** Out: it contradicts CON-1.

Decision (2026-11-11, maintainer): option 1. Option 2 would need a new
maintainer decision and its own threat review.

## 7. Build plan

1. **Grants:** contracts (principal arm, grant schema, events, tool schemas),
   journal aggregate and projection, Settings › Computers & devices › Agent access, and
   `octant agent-access create|list|show|change|revoke`. No reach yet.
2. **Endpoint:** the `agent-access` listener surface, the server-hosted MCP
   handler, grant and remote checks, limits, outside-content marking, journal
   attribution, revocation through the request registry. Escape tests: an
   outside agent calling every forwarded product route, an administrative
   route, a Project outside its grant, a level above its grant's highest, an approval answer, and an
   identity smuggled in the payload.
3. **Bridge:** connection codes, `octant agent-access join`, signed requests,
   and `octant agent mcp --connection`.
4. **Direct:** bearer keys, rotate, and the Tailscale-certificate requirement.
5. **Visibility:** "Started by" on threads and in Needs you, the paired-device
   view and revoke (and, for a device the person paired, making and changing
   grants), push labels.
6. **Local MCP clients:** the agent endpoint on the loopback server and
   `octant agent mcp --connection <file> --local`.
7. **OAuth sign-in:** the host side (metadata, registration, the sign-in page,
   token and revocation, sign-in codes, the paired-browser approval routes,
   tokens on the endpoint, ending sign-ins with the grant's credentials), then
   Settings' **Sign in an app**, signed-in apps and **Connect an app**, the
   web app's approval screen, and `octant agent-access sign-in-code`.
   Option 2 of AA-11 is not planned.

## 8. Verification (per slice)

- Grant and remote checks: focused tests that each grant field refuses what it
  excludes, and that the outside-agent principal is refused every
  `LOCAL_HOST_ACTIONS` action and every route off its surface.
- The escape suite gains an `overreaching-outside-agent` fixture next to
  `overreaching-remote-client`.
- A live smoke on two machines on one tailnet: enroll by bridge, start a checkout
  thread in a granted Project, see its approval on the phone, revoke mid-turn.
- Journal checks: no agent key or hash appears in any event or log.
