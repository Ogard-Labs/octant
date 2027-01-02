# Credential broker and secrets

[Architecture](../architecture.md#security-and-authority) states the system boundary.

## Provider keys and the credential broker

A forge login never reaches the broker: the GitLab login is read from the
person's own `glab` for each call and held only in memory, for redaction,
until the call settles ([Pull requests](pull-requests.md#local-actions)).

- **Provider keys on a host without the desktop app.** The desktop saves an
  endpoint's API key or bearer token over native IPC from its own renderer,
  so a browser client — local or paired — has no way to save one and names
  the host-local command instead. On a host without the desktop app (a
  headless Linux host) the key is entered with the host-local `octant` CLI,
  and only there ([`providerKeyCommand.ts`](../../packages/cli/src/providerKeyCommand.ts),
  [`providerCredentialRoutes.ts`](../../apps/server/src/providers/providerCredentialRoutes.ts)):
  - **Commands.** `octant provider key set <instance> [--replace] [--stdin]`,
    `octant provider key status <instance>`, and
    `octant provider key remove <instance>`. `<instance>` is an instance id or
    an exact, unique display name; an ambiguous name is refused with the
    candidates. `set` and `status` need an existing instance that uses
    API-key or bearer authentication (or a Claude gateway account, whose
    token is kept the same way), so no secret is written for an
    instance that cannot use it. A browser may create a Claude API-key or
    gateway instance without a key through the existing configuration command. The
    host allocates its separate managed account directory; the host-local
    CLI fills the missing credential afterward. Browser secret entry stays
    unavailable.
  - **Entry.** When standard input is a terminal, the key is read from it in
    raw mode with nothing echoed — not even a mask, which would show its
    length — and the prompt on standard error; Ctrl-C or Ctrl-D cancels.
    Without a terminal, the command refuses unless `--stdin` is given, then
    reads standard input to end of file and drops one trailing newline. The
    key is never accepted as an argument, flag value, or environment
    variable, which other processes and shell history can read, and is never
    printed. An empty key or one over the broker's 12 KiB bound is refused
    before anything is sent.
  - **Channel.** The CLI sends the key once, over the loopback administration
    session `octant listener` uses, to host-local routes under
    `/api/desktop/provider-credentials/` (`set`, `status`, `remove`). Before
    anything else, the server requires the desktop bridge secret on every
    request plus a registered window capability, and refuses any request
    carrying an `Origin` header or a non-loopback `Host`. `/api/desktop` is
    local-only, so the private listener never forwards these routes and a
    paired device cannot reach them. A device the host's own person paired may set, replace, and remove a provider key and start a provider sign-in over its own authenticated session, in a native client or a paired browser alike; the
    key travels over the pinned TLS session, goes straight to the credential
    broker, and is never journaled, logged, or returned (maintainer decision, 2026-11-12, which removes the rule that a provider key is never entered through a browser). The bridge secret lives in the
    owner-only runtime directory, so only processes running as the host's
    user can call these routes, and no browser page can: a browser always
    sends `Origin` and never holds the secret. The server passes the key to
    the credential broker's provider routes, which store it with
    `secret-tool` on standard input. It is never in a process argument, the
    environment, the journal, logs, diagnostics, a provider child, or a
    response; the routes answer only `stored`, `missing`, `removed`, or a
    typed refusal. They refuse to set or clear a key that points into a
    linked secret store; that pointer changes only through the secret-store
    routes. Key-pool routes under `keys/` (list, add, rename, replace,
    remove, set active, move) serve Octant Nightly's Settings the same way
    and answer only labels; the command line does not use them yet.
  - **A paired device.** A device the host's own person paired is that
    person (maintainer decision, 2026-11-12), so it reaches the same status,
    set, remove and key-pool routes under `/api/providers/credentials/`,
    over its authenticated session and nothing else: the routes take the
    device from the session the listener verified, never from a header or the
    body, and refuse an unproved device, an unproved pairing, an agent
    grant, a local window and the bridge secret alike. The same rules hold:
    the key goes to the broker and nowhere else, the answers are the same
    words and labels, the host keeps no copy of the request body, and the
    journaled request and outcome name the device. Removing a provider
    together with its key is not offered on these routes.
  - **The unpaired loopback browser.** A browser that has paired holds a device
    key and saves a key as any paired device does, above. The loopback browser
    client has not paired and cannot save a key, even on the host itself; that
    stays, because it is a limit of what the connection proves and not of the
    device. The host cannot tell who is behind a loopback
    connection: the local session (`/api/shell/local-session`) is granted to
    any process that can reach `127.0.0.1` and send the listener's own `Origin`,
    including another OS user on the same machine, an SSH port forward from
    another computer, or a proxy that rewrites `Host`. Listener identity
    proves a request is not a paired device's, but not that the person is at
    the host. The listener admits only its own loopback origin, the packaged
    renderer, and the `OCTANT_WEB_URL` development renderer, so a page from
    a dev server on another loopback port, or from another site (the Host
    check also keeps out DNS rebinding), is refused before it can mint a local
    session. That does not separate the people or processes
    that can use an admitted origin, and cross-site scripting in the
    renderer would inherit the window capability. The
    bridge secret binds the CLI to the host's OS user, and nothing a browser
    can present does. The loopback browser client stays read-only for
    credentials and names the CLI command. On a host without the desktop app a host-local `octant` prompt, or a device the host's own person paired, saves a key.
  - **Store absent or locked.** `octant server run` starts a credential
    broker on Linux whether or not a keyring answers at start. Every call
    reaches Secret Service (`org.freedesktop.secrets` on the user bus) through
    `/usr/bin/secret-tool` then, so a keyring started or unlocked after the
    server works on the next call with no restart, and Octant caches no
    verdict about it. A call that cannot reach the keyring refuses as
    `credential-store-unavailable` with the store's cause when it can tell:
    locked, no `Login` collection, no service running, no `secret-tool`,
    denied, or no answer inside the limit. The CLI and the desktop window show
    the cause and the next step. The desktop on Linux selects its Secret
    Service stores the same way, without a startup probe, and the Providers
    and Add endpoint banners read the store again each time they load.
    On macOS the Keychain broker and its helper are owned by the desktop app:
    when the desktop runs the host, the same routes store through its broker
    into the Keychain; `octant server run` on a macOS host without it starts
    no broker, the routes refuse as `credential-store-unavailable`, and the
    CLI says to save the key in the desktop app. Octant adds no server-owned
    Keychain path for that case, and nothing else stores the key.
    A locked collection, or one that would need an unlock prompt a headless
    session cannot show, fails the store as unavailable. Nothing is written
    in either case, and there is no fallback to a file, the data directory,
    or an environment variable. A turn that resolves a key from a locked store
    fails with the driver's existing unauthenticated state.
  - **Replace and remove.** `set` on an instance that already has a key
    refuses unless `--replace` is given, so a mistyped name cannot overwrite
    another endpoint's key. Replacing overwrites the entry in place with one
    plain key. An instance whose stored value is a pool of several labelled
    keys (see Credentials under [providers](../architecture.md#providers)) refuses a replace,
    because one key would silently drop the others; the person removes the
    pool and sets one key. A failed store leaves the old key in use, and the
    next connection check or turn resolves the new key without a restart.
    `key remove` clears the key and leaves the instance configured and
    unauthenticated. It also accepts the id of a removed instance, so a key a
    removal left behind can be cleared, because clearing a secret is never a
    widening. The routes run one key change at a time, and a `set` reads the
    instance again after the store: if it was removed, or its version moved
    (a new base URL or authentication from Settings) while the key was being
    written, the key is cleared and the `set` refuses as `not-found` or
    `changed`, so a concurrent change can neither leave an orphaned secret
    nor send a key entered for one endpoint to another.
  - **Remove a provider with its key.** `octant provider remove <instance>`
    removes the instance through the same provider service Settings uses, so
    that service's own refusals (an active session, the implicit owner of an
    account) apply and are reported as `provider-refused`; then it clears the
    key. The provider goes first, so no instance is left without its key; if
    clearing the key then fails the command says so and names
    `octant provider key remove <id>`, and the host clears it at its next start
    (below). It takes the same references and gives the same refusals as
    `key remove` (`not-found`, `ambiguous`, `credential-store-unavailable`,
    `unauthorized`), refuses before touching anything when the credential
    store is unavailable, and does not accept a removed instance's id.
  - **Journal and reconciliation.** Each store, replace, and remove is
    journaled as a `provider-key.recorded@1` request before the store is
    touched and as a `completed` outcome after (`failed` only when a removal with its provider never reached the provider) (Secret Service and
    the journal cannot be updated atomically), on an aggregate per instance
    ([`providerKeyJournal.ts`](../../apps/server/src/providers/providerKeyJournal.ts),
    [`providerKeyJournal.ts` contract](../../packages/contracts/src/providerKeyJournal.ts)).
    A record holds the instance id, the action (`set`, `remove`,
    `remove-with-provider`), the instance version, the local window id, and the
    outcome, and never the key, its length, prefix, or hash, because a hash of a
    short key can be guessed offline; the schema rejects any other field. A
    request that cannot be journaled refuses the change (`journal-unavailable`)
    before the store is touched; an outcome that cannot be journaled is
    best-effort, and a store error leaves its request unsettled because it
    does not say whether the write committed. At host start, before the routes take a change, every request
    without an outcome is settled: a `set` whose instance is gone or was
    reconfigured since the request has its key cleared, an unchanged instance
    keeps whatever the store holds; a `remove` clears the key; a
    `remove-with-provider` clears it once the instance is gone, and keeps it
    (recorded as abandoned) when the instance is still configured, because the
    provider was never removed. Settling is idempotent and only ever clears, and
    an unreachable store leaves the request for the next start. The authority
    boundary above is unchanged: the new route sits behind the same bridge
    secret, window capability, no-`Origin`, and loopback checks.

- **The credential tools.** An agent reaches the person-held credential paths
  below through two app-managed tools in Code (and in Work for thread secrets):
  - `octant_request_secret` (standalone, maintainer decision 2026-12-04) opens
    Octant's private [thread-secret card](#thread-secrets) directly for a login,
    token, API key, PIN, pairing code, or `sudo` password that only the person
    can give. Splitting it into its own top-level tool (always listed on every
    provider, never deferred behind tool search) keeps secret entry unmistakable
    and proactive: its host line and description tell the agent to open the card
    directly instead of asking in chat or handing live testing off to the person,
    and never to open one for access the agent already holds. `delivery`
    defaults to `environment` (variables for `run-with-secret`, with no file on
    disk); `file` is only for a command that needs a path. `kind` defaults to
    `token`.
  - `octant_credential` carries the remaining credential operations: `help`;
    `list`, which returns the registered operations (id, label, reason) and the
    saved commands (id, label, executable, arguments, Project directory) this
    thread can use, never a destination request, account, vault reference or
    value; `request`, which opens a one-use card for a registered operation;
    `run-saved`, which asks the person to review one run of a saved command; and
    `run-with-secret`, which runs one command with thread secrets as
    `OCTANT_SECRET_<NAME>` variables.
    Each side keeps its own authority check, and `list` shows only the sides that
    pass theirs. Without thread secrets, `octant_credential` is offered only when
    at least one side passes its check and has something to use: a registered
    operation, or a command saved for this Code Project. Both are host-memory
    facts, so the decision is taken when the turn's tools are composed; a command
    saved during a turn is offered from the next turn, and a side that was not
    offered stays refused for the whole turn. Where thread secrets are offered,
    which is every Code turn the profile allows and every Work turn whose person
    can answer a card, both `octant_request_secret` and `octant_credential` are
    always there and their definitions never change, in Plan too: a provider that
    keeps a session's tools takes a changed definition for a new one, and entering
    Plan or saving a first command would break off the session. Where they are not,
    `octant_request_secret` is omitted and `octant_credential`'s schema lists
    exactly the operations it can call. No provider defers either tool behind tool
    search. The profile allowlist admits `octant_request_secret` when either
    `octant_request_secret` or `octant_credential` is permitted (and fails closed
    for unrelated allowlists). The descriptions say to open a card instead of
    asking in chat or handing off, that a decline is final, that no operation
    returns a value, and that `octant_credential` is not a general command runner:
    ordinary commands stay with the terminal and shell.
- **One-use credential cards.** The credential tool's `request` operation can
  ask the person, at an owning local window or a host-person-paired Full device,
  to authorize one supported integration operation.
  The first consumer is `linear-account-check`, a fixed read-only
  `viewer { id }` request to `https://api.linear.app/graphql`. The server's
  registered-operation authority covers text threads (Chat, with or without
  Project memory — strictly limited to registered operations declaring
  `readOnly: true`, with zero commands, files, reusable secrets or Side Chat
  tool expansion, and honoring Tools off), folder threads (Work), and checkout
  threads (Code), independently of Bots, when the provider carries app-managed
  tools, the thread is active and outside Plan, the profile allowlist permits
  the tool where applicable, and the integration is effective; Chat, Work, and
  Code turns (and Navigator and Zen cards, with Side Chat withholding the model
  tool while still allowing person-initiated cards) all mount the same one-use
  Sign-in card surface. An authorized owner (local window or directly
  host-person-paired Full device) can also discover and start permitted
  operations without a model turn via `GET /api/credential-requests/actions`
  and `POST /api/credential-requests/start`, with the host enforcing archived,
  Done, Plan, Tools-off, and Chat `readOnly: true` boundaries before opening a
  card.
  A bundled Azure integration also registers `azure-subscriptions-check`: one
  fixed read-only HTTPS GET to `https://management.azure.com/subscriptions?api-version=2022-12-01`,
  using the person's unexpired short-lived Resource Manager bearer. The card
  displays the entire approved URL and returns only HTTP status, cancelling the
  response body without parsing it so a large subscription list stays valid; subscription data
  and token material never reach the agent. The token's actual account and RBAC
  can be broader than this request; Octant neither guesses nor narrows those
  claims. The descriptor admits GET without a body or the existing fixed POST
  with a body; redirects and pagination links are never followed. Azure CLI
  credentials, token-file leases and ambient Azure stores remain unavailable.
  The host supplies the label, purpose, destination and action text from the
  registered consumer; agents cannot supply a URL, query, credential reference,
  file destination or command. Consumer descriptors use the host's
  `@octant/plugin-host/ports/credential-request` contract and register through
  `IntegrationHostPort.registerCredentialOperation`. The host snapshots bounded
  descriptors (defaulting `readOnly` to `false` so non-read-only operations stay
  excluded from text threads), rejects duplicate identifiers and unsafe
  destinations, and returns an idempotent release function. The tool lists only
  the currently effective registrations permitted for that thread's binding and
  rechecks that the same registration still exists at use. The bundled consumer
  registers from its plugin factory through this same port; server startup does
  not import its descriptor or name its operation.
  - The card is a Sign-in card in the stack of cards that ask above the
    thread's composer across Chat, Work, Code, Navigator, Zen, Side Chat,
    paired browsers, and mobile, never in the conversation; once the host
    settles the request, one quiet line with its outcome stays at the end of
    the conversation ([Thread view: Credential requests](thread-view.md#credential-requests)).
  - The card submits privately to `/api/credential-requests`, authenticated to
    its originating local window or host-person-paired Full device (maintainer
    decision, 2026-11-12; restricted, read-only, unproved, and
    agent-grant devices are refused, and paired session standing is rechecked
    before and after reading the request body). It neither submits a
    chat message nor writes a credential to the journal, and no secret value
    ever returns in network payloads or logs. The host immediately
    claims the request before asynchronous work, rechecks thread, Project,
    checkout, provider, profile and window authority, and performs at most one
    HTTPS request with redirects refused. The secret is transient request
    material in the host process, not a saved Keychain item or a broker grant
    reusable by another operation. No file, environment variable, persistent
    token slot or shell receives it. This deliberate one-shot path avoids
    creating stored material that needs later cleanup.
  - Requests expire after ten minutes of process-monotonic time; expiry is
    checked at submission. Cancellation, lost authority and tool-set teardown
    abort pending use. A restart loses every request. One window/thread has at
    most one outstanding request, and the host holds at most 128 records.
    Network use has a 15-second deadline and a 16 KiB response bound. Only a
    typed status returns to the model; response content and raw errors do not.
    There is no automatic retry or saved sign-in. An already transmitted
    credential cannot be recalled by cancellation.
  - Consent is one explicit submission in the card. Host-generated privacy
    text describes this specific consumer, not a general guarantee about every
    tool. A future credential-bearing command needs a separate consumer and
    its ordinary execution approval; it cannot reuse this card's grant.
    This card takes no administrator password and delivers to no command or
    file; [thread secrets](#thread-secrets) have their own rules for both. The
    person may instead submit a field reference from an already
    linked 1Password store. The authenticated broker reads that exact reference
    once, checks its link revision before and after lookup, and returns transient
    material only to the host's already claimed card operation. The host rechecks
    expiry and authority after lookup and before network dispatch. No reusable
    slot or reference is saved. Lookup failures consume the card and show a
    bounded actionable cause; a new card requires new consent. There is no
    automatic linking, unlocking, fallback or retry. Item references resolve at
    use, including rotated values, under the existing linked-store rules.
  - **Managed 1Password Service Account (optional, dedicated read-only vault).**
    An owner may separately configure one revocable 1Password Service Account
    token (`ops_...`, bounded to 2,560 bytes so every platform shares the Win32
    Credential Manager cap) for one dedicated `userCreated` custom vault. Its
    token lives exclusively in the broker-only OS credential namespace
    `onepassword-service-account` (Keychain service
    `onepassword-service-accounts.v1`, Secret Service attribute
    `octant.onepassword-service-accounts.v1`, dedicated Windows Credential
    Manager purpose; excluded from Octant Nightly key import, and never
    returned on any generic credential route). Non-secret account metadata and
    named opaque bindings (up to 16 per host, matching the card contract) live
    separately in `secret-stores/managed-onepassword.json` (mode `0600`,
    cleaned up with complete local-data removal), completely apart from
    `linked-secret-stores.json` so a managed failure never falls back to the
    interactive `op` CLI and a legacy link never quietly launches a desktop
    prompt. When an OS credential deletion fails during account removal or
    replacement (for example, because Keychain is locked), Octant immediately
    clears the active connection and records the pending token identifier in
    `managed-onepassword.json` so the failure is reported and retried rather
    than leaving an orphaned secret behind. Offline or `5xx` 1Password errors
    surface `unavailable`, while HTTP `401`/`403` or unparseable tokens surface
    `invalid-token` rather than `locked`.
    - **Scope and read-only enforcement.** Configuration requires explicit
      owner attestation that the 1Password Service Account overview grants
      read-only access to the single dedicated vault with no Environments,
      verifies that exactly one `userCreated` vault is visible (refusing
      built-in Personal, Private, Employee and Shared vaults as
      `unverified-scope`), inspects vault accessors without running a write
      probe (refusing `write-access-refused` when caller permissions include
      write/manage bits or when no read-only `user` accessor exists on the
      vault), and isolates all `@1password/sdk` calls in a read-only helper
      process that exposes zero create/update/delete/share operations. Because
      `@1password/sdk` exposes no caller self-identity API, Octant honestly
      distinguishes what it verified locally from what the owner confirmed in
      1Password.
    - **Warm killable helper isolation.** The broker runs `@1password/sdk` in a
      dedicated child process with a minimal environment (stripping all `OP_*`
      and `OCTANT_*` variables without touching user/agent shells), passes the
      Service Account token on stdin only, intercepts `globalThis.fetch` before
      loading the SDK to enforce HTTPS on `*.1password.{com,eu,ca}`,
      `redirect: "error"`, a 2 MiB response ceiling, `429` as `rate-limited`
      with zero retries, and explicit `response.url` preservation for the WASM
      client. One warm helper is reused per configured account revision across
      lookups (1 HTTP request per read instead of a 7-request cold handshake)
      with an idle shutdown timer and immediate `SIGKILL` on 15-second request
      deadlines, aborts, unlink, token rotation, or broker shutdown. If OS key
      storage is locked, the broker reports `host-unlock-required` without
      opening a system dialog.
    - **Approval, recheck and redacted receipt.** Every managed lookup requires
      a fresh in-thread `allow-managed` approval naming only an opaque
      `bindingId` and `bindingRevision` (never a raw `op://` path or secret),
      including at Full access ([Full access rule](approvals.md#guardrail-levels-and-strict)).
      Pending or declined requests trigger zero lookups. After atomic
      `pending -> using` claim and lookup, the host rechecks policy, expiry,
      cancellation, and the broker's current binding revision before HTTPS
      dispatch; unlinking or editing the binding mid-read discards the value
      and performs zero destination requests. Settled managed operations write
      a redacted `managed-onepassword.operation-recorded` receipt on
      `secret-store.recorded@1` naming only IDs, `threadRoute`, actor, outcome,
      and typed failure — never secrets, vault addresses, response bodies, or
      raw errors.
    - **Host-local Settings and management route.** Settings › Password manager
      exposes the dedicated read-only 1Password vault setup and opaque action
      binding controls only on the host window through loopback-only
      `GET`/`POST /api/secret-stores/managed-onepassword` (`cache-control: no-store`,
      refusing remote/paired principals with `403`). Service account tokens are
      cleared from renderer state before submission, Broadcast display masking
      hides draft inputs and vault/account labels, and configuration, binding,
      and removal changes write redacted `managed-onepassword.*` journal records
      and immediately abort any in-flight managed lookup on account change or
      removal.

## Storage account credentials

The person chooses a [storage location](connectors.md#storage-locations).
Keep credentials and pending login attempts in the local host. The model
receives no sign-in, folder capability or provider request interface.
Setup secrets, browser codes, provider identifiers, file contents and raw
paths stay out of journal events, logs, telemetry and exports. A profile
does not inherit credentials from an MCP process, a replica store or an
existing cloud document connection.

- Google Drive and OneDrive use new session grants through the
  [document broker](#cloud-document-grants) with the registered public
  desktop client, system browser, PKCE and the existing loopback routes.
  Google returns to `http://127.0.0.1:<port>/octant/documents/google`.
  Microsoft returns to `http://localhost:<port>/octant/documents/microsoft`
  with both loopback addresses reserved. The host chooses the port.
  Microsoft requires `openid` and delegated `Files.Read` or, by explicit
  choice, `Files.ReadWrite`.
- Dropbox uses the app key and PKCE S256. Register
  `http://127.0.0.1:53683/octant/storage/dropbox`. The host accepts a
  single matching response within five minutes and binds completion to
  the initiating window. Request `account_info.read`, `files.metadata.read`
  and `files.content.read`. Add `files.content.write` for writes and
  `sharing.read` for explicitly requested audience checks. Use an App
  Folder registration by default. Full Dropbox requires its own explicit
  choice and compatible registration. Request an offline token only when
  the person chooses to remember Dropbox. Verify the same account and
  home namespace on refresh. Google Drive and OneDrive sign-ins in
  Storage last for the session.
- Jottacloud uses its one-time token in a private field. Ignore embedded
  discovery addresses. Use only `id.jottacloud.com` for token exchange,
  `api.jottacloud.com/account/v1/customer` for account verification and
  `jfs.jottacloud.com/jfs/` for reads. Never substitute a login hint for
  a verified username. Serialize refresh and recheck the same account.
- For WebDAV and S3 use only the explicitly configured HTTPS origin and
  root or bucket. Require publicly routable resolved addresses and pin
  the connection to one of the checked addresses. Reject redirects,
  ambient credentials and arbitrary request URLs.

By default keep Jottacloud and Dropbox sessions, WebDAV app passwords or S3 key
pairs in memory. **Remember this account** stores the refresh grant or
configured credential in the installation's native
`storage-account-credential` namespace. The separate `storage-vault-key`
namespace holds the installation key used to protect local mappings and
history. No account reference can retrieve or replace that key.
Never persist a Jottacloud login token. Require the platform's size and
availability checks. Protect file mappings separately using the
[storage vault](../../apps/server/src/storage/storageVault.ts). Store
only linked selections. Browsing and preview create no durable file
grants. Restore on demand, with no background sign-in or startup scan.
Recheck permission to keep a local copy before retaining earlier contents.
Honor `Cache-Control: no-store` on WebDAV and Dropbox reads and require
copy permission for a selected native Google region.
On disconnect, invalidate outstanding work and forget the local credentials
and file mappings. Revoking provider access remains a separate action.

## Cloud document grants

The [document broker](../../packages/host-runtime/src/cloudDocumentOAuth.ts)
isolates [cloud documents](connectors.md#cloud-document-access) from agent
sign-ins. The one-use credential card above returns status only. Directory sign-in binds a model endpoint. Neither supplies a document
credential. [MCP sign-in](../../apps/server/src/extensions/mcpServerSignIn.ts)
currently keys a sign-in by extension and component. That pair alone cannot
distinguish two accounts or authorize an operation on a chosen file.

**Connect.** Only the person starts account setup. Show custody, client,
service, account when known, actual requested scopes and whether access
survives restart. For direct desktop sign-in use the system browser,
authorization code with PKCE S256 and a single-use, expiring attempt bound
to its initiating host window, service, client, state and exact registered
loopback callback (host, port and path). Reject unexpected parameters that
change that binding, repeated responses, cancellation and issuer mismatch.
Keep codes, verifiers and tokens in the host broker. Refuse redirects on
metadata, key and token fetches. No embedded sign-in, client secret, account
creation, ambient login or Octant relay.

- **Google.** For direct access use an ordinary Desktop client and verify
  the public Drive v3 discovery document, Google issuer and exact selected
  scopes. No MCP resource accompanies consent, exchange or refresh. Keep
  [agentic OAuth](../../packages/host-runtime/src/googleWorkspaceMcpOAuth.ts)
  separate and bound to the exact protected MCP resource. If a refresh omits
  scope, retain the original set. Reject a missing initial scope or any
  returned set with missing or extra scopes. Use the Drive permission ID
  from `about.get` as the stable personal account identifier under
  the chosen access before binding a document. A picker ID, email label or
  successful exchange alone cannot prove it. If identity cannot be verified
  within that grant, leave the operation unavailable.
- **Microsoft.** Use separate application IDs for Files and Mail. Each
  delegated Graph binding requires a compatible
  personal or work/school public desktop registration supplied by the person
  or organization. Use the public-cloud v2 authority at
  `login.microsoftonline.com`, selecting the consumer audience or an allowed
  tenant. Verify the ID token's signature against that authority's keys,
  tenant-specific issuer, tenant, client audience, nonce, subject and lifetime.
  Request `openid` for identity, `offline_access` with explicit refresh consent
  and only the [selected service permission](connectors.md#onedrive-and-outlook).
  Require matching delegated permissions on grant and renewal. Never
  request application permissions or pool Files and Mail refresh grants.

**Reuse.** Keep session grants in memory. When the person opts into
access across restarts, save the refresh grant and selection in the host
credential store under its own document namespace and opaque connection.
Reject a record that exceeds the platform limit (2,560 bytes on Windows).
Never truncate it or fall back to plaintext. Bind it to route, installation, client, issuer,
tenant where applicable, immutable account, service/resource and exact
access. Keep the host's file or location selection separately. Reopen and
refresh an unchanged binding without asking again. Serialize refresh per
grant and reject late results for a retired generation. Never migrate an
existing grant into a new scope, client or inferred account. Ask again only
for missing or wider access or when the service requires it. A declined
upgrade leaves the existing valid grant intact.

**Withdraw.** Offer narrowing, switching, reconnecting and disconnecting per
service. Before a binding changes, retire the old generation locally.
Invalidate its references, cursors, sessions, pending choices and standing
agent access. Cancel in-flight work and discard late content. Apply the
same rule on permission loss, identity change, invalid refresh or route
disablement. Block use while verification is unavailable. Disconnect
forgets the local grant. Explain how to revoke access at the provider,
including at Composio, and warn before an action could affect sibling
grants. Never claim remote revocation from local removal. Recheck affected
grants independently. Removing a file from Octant's selection alone cannot
narrow the provider's OAuth permission. A failed deletion leaves the
retired ID pending for cleanup. A transient store failure blocks use
without reporting an empty account list as proof of revocation.

## Thread secret grants

<a id="thread-secrets"></a>

- **Thread secrets.** An agent in a Code or Work thread may ask the person for a
  secret its work needs: a login, an API key, a token, a PIN, a pairing code, or
  an account password for `sudo` (maintainer decisions, 2026-11-24 and
  2026-12-04). Built. Three host consumers register for `handle` redemptions:
  Computer use on this Mac (`type-secret` into verified password fields,
  [Computer use plugin](computer-use.md#computer-use-plugin); maintainer
  decisions, 2026-11-24 and 2026-11-28; disposable desktops deferred), the
  Browser tool (`octant_browser` `type-secret` into verified editable/credential
  inputs on both desktop and headless pages; maintainer decision, 2026-12-04),
  and a webhook endpoint's pasted secret (`octant_propose_routine`
  `webhookSecretHandle` for a Stripe or signed-body endpoint,
  [Linked computers](hub-and-spokes.md); maintainer decision, 2026-12-08).
  - **Request.** The agent calls `octant_request_secret` naming the secret, a
    label, an optional kind (`token` default, or `account-password`), a reason,
    an optional setup page, up to eight fields, an optional delivery
    (`environment` default, `file`, or `handle`) and an optional purpose
    (`browser-type-secret`, `computer-type-secret`, or `webhook-signing-secret`;
    maintainer decision, 2026-12-09). A request with a purpose is
    a handle request: it defaults to `handle`, a purpose with `environment` or
    `file` is refused, and a command is never lent a purpose-bound value, so the
    card that names the purpose is true. A handle is asked for only where the
    turn could spend it: if both Octant Browser and Computer use are available
    on the turn, a `handle` request must name `purpose` explicitly; if only one
    is available, the host binds that purpose automatically. A handle given for
    a purpose goes only to the consumer for that purpose, and that consumer
    takes no other, so Browser, Computer use, and webhooks never cross-redeem
    one another's handles; either way the use is refused as `other-purpose`
    before the handle is spent, and asking again for the same secret with
    another purpose opens a card rather than reissuing it. For
    `browser-type-secret`, the host binds the handle to the exact HTTP(S) origin
    of the thread's open Browser page (or `url` when no page is open, refusing
    with `origin-mismatch` when both exist and differ, and refusing when neither
    exists so no unbound Browser handle is issued), shows that host-resolved
    origin on the card in Octant's words, and refuses `type-secret` on any other
    origin (`origin-mismatch`). The card shows every purpose in the host's
    words. The webhook consumer's purpose is `webhook-signing-secret`
    ([Linked computers](hub-and-spokes.md)). It can never pass a value: the person enters it in the
    card every time, and one pasted in chat is not picked up, stays in the chat
    and should be changed (maintainer decision, 2026-11-24). Labels, reasons and
    placeholders are one line of visible text: no control, reordering or
    zero-width character, so the card cannot imitate Octant's own words. A setup
    page is an http or https address with no sign-in in it, shown as the browser
    will open it. Chat is refused. A thread has at most two cards waiting, so its
    cards cannot keep another thread's from opening. A card never expires: it
    ends with its answer, its turn, its thread's archive, its window, its
    authority, the host, or a message sent now on its thread by anyone who may
    answer an approval card there (a window on this computer, a device paired at
    Full or at Approve and steer, or an unproved device within its Act
    item), including a decline reason the agent's runtime took. That message is never read for a value; the agent is told one was
    sent, and where the runtime does not steer it, it is the next turn. The agent asks with `octant_request_secret` in a Code
    or Work turn started at a window here or at a device this host's person
    paired at Full, in a local host-started turn on a coordinator or worker
    thread (worker starts, coordinator/worker wakes, child and side-task
    deliveries, plan/worktree/restart continuations, and usage-limit resumes —
    never a routine run, peer-member thread action or automated PR
    review/auto-merge wake), and in an attended Code or Work child
    run outside
    Plan (where the card appears on the parent thread and Needs you labelled
    for the subagent, granted secrets stay isolated to the child's run id and
    revoke when the child settles or loses authority, journal records stay on
    the parent thread's aggregate for purge, active grants show and revoke on
    the parent thread, and a message sent to the parent
    thread closes only the parent's own cards); a routine's turn has nobody to
    answer and is offered none of it, and Plan refuses each use. Its host line and description tell it to open
    the card directly instead of asking in chat or handing live testing off to
    the person, never to ask for access it already has, and to ask this way for a
    password manager's value (`op read`, `op run`) and run the command with
    `octant_credential` `run-with-secret`, rather than run the manager's command
    line, whose approval appears only on this computer's screen. This is
    guidance: nothing refuses, blocks or rewrites such a command (maintainer
    decisions, 2026-12-01 and 2026-12-04).
  - **Where it is answered.** The [card](thread-view.md#secret-cards), a
    Sign-in card in the stack of cards that ask above the thread's composer,
    submits to `/api/thread-secrets`, which the private listener never forwards
    and which takes a local window alone: the window that raised it, or, for a
    paired device's or host-started coordinator/worker turn's card, a window
    that could drive its thread. A device that
    acts as this host's person (the phone app, a paired browser, or the desktop
    app viewing another computer) reads a thread's cards and answers one on
    `/api/thread-secrets/paired` (maintainer decision, 2026-12-01). That is a
    device the person paired at Full; an
    agent's grant, an unproved device and a device the person
    paired below Full are refused. The device's session
    and standing are read again once every field is read, and again once a value
    is kept, before anything is granted, and the grant is journaled as the device
    that answered. A device takes a typed or pasted value or a remembered typed one. A linked store stays with its person at the computer:
    its sources are left out of a device's card and an answer naming one is
    refused as `not-linked`. To give a 1Password value from a device, the person
    copies it in that device's own 1Password and pastes it into the card, so
    1Password's approval happens on the device they hold; Octant reads nothing of
    the device's 1Password. Needs you lists the card by its title and reason
    to whoever may answer it (a paired browser has no Needs you, and shows the
    card in its thread), and the paired phones' notification names the
    thread and nothing of the ask.
  - **Picking a 1Password item.** A waiting card can list the linked store's
    vaults, a vault's items and an item's fields by name. The broker runs the
    tool with ids alone as arguments, reads an id, a label and a field's
    address from its output and drops the rest, so nothing a field holds and no
    user name leaves it. It lists at most 1,000 names and says when more were
    there, only while the store is linked and the card waits, and an unlink
    meanwhile shows nothing. One-time password (`OTP`) fields are listed using
    the `?attribute=otp` address suffix so `op read` fetches the current code
    rather than the `otpauth://` seed (and arbitrary query parameters stay
    refused); files and empty fields are left out. The address is by id, so a renamed item still answers. The default
    account is listed.
  - **Seeing and ending them.** The thread's info panel lists its active
    secrets and Settings › Password manager lists every thread's, each with its
    source, its time left and Revoke, and what Octant remembers with Forget.
    A revoke ends the secret everywhere and deletes its file. Forgetting
    deletes a typed value from the credential store and changes nothing in
    1Password; a thread that holds the secret keeps it for its own time.
  - **Lifetime.** The person chooses on every card: this command, this turn, one
    hour, 24 hours, until the thread is archived, or Remember. It starts on their
    last choice for that name and kind, else this turn for `handle` requests,
    `account-password` requests, and under Strict, else 24 hours (maintainer
    decision, 2026-12-09). Strict offers neither 24 hours nor Remember, and an
    account password offers only this command, this turn, and one hour (never 24
    hours, until archived, or Remember). "Until archived" stays under Strict
    because its thread bounds it and nothing under Strict writes a file. Time is
    the authority clock, which counts a suspended host's time.
  - **Delivery.** A `handle` is redeemed once, by the registered host or plugin
    consumer matching its purpose (and, for `browser-type-secret`, its exact
    bound origin), for its own thread, and never by a command. While none is
    registered a request for one is refused before anyone is asked, and the
    agent is told to ask for `environment`. The thread's authority,
    Strict, the turn, the consumer's registration and the cancellation signal are
    read before the value is read and again after it. A 1Password item is read
    again at every redemption. The value stays redacted until the consumer says
    it is done or the turn ends. `environment` (default) returns
    `OCTANT_SECRET_<NAME>` for `octant_credential run-with-secret` and writes no
    file on disk (refused before opening a card when the thread has no local
    shell or runs on a server Project); `account-password` also stays off disk
    whenever `run-with-secret` is available (using
    `printf '%s\n' "$OCTANT_SECRET_<NAME>" | sudo -S -p '' <cmd>` through
    `run-with-secret`). Explicit `file` delivery also writes an
    owner-only file where the thread's own commands run outside an Octant
    sandbox for ordinary tokens; under Strict, in a sandbox, or for one command,
    nothing is written. Asking again for an active secret returns a new handle
    per field or reuses its variable/file with no card, never widens delivery
    (an environment-only grant opens a card before writing a file, and a handle
    opens a card before reaching a command), never crosses origins or purposes,
    and never reuses another turn's secret when it was given for one turn. Below
    Full access and under Strict, if the thread ingested new outside content
    after the secret was granted, silent reuse (all secrets), `run-with-secret`
    loans, and non-origin-bound handle consumers (Computer use, webhooks) are
    refused via the service's host-wide taint reader until confirmed on a fresh
    card. An already-issued one-use `browser-type-secret` handle remains
    redeemable on its exact top-and-iframe bound origin and credential-only
    inputs so multi-field and two-step Browser logins survive their own page
    observations (Strict still asks on every `type-secret`); at Full access
    outside Strict, outside content is recorded only and use/reuse stay
    uninterrupted. The same retry key returns the same answer while it is still
    true.
  - **Run with a secret.** `run-with-secret` runs one command with the secrets it
    names as `OCTANT_SECRET_<NAME>` variables, for any provider in Code and Work.
    It is asked for as the thread's other commands are: the running turn's level,
    remembered answers, Octant Shield, new hosts and forge rules, with a line in
    Octant's words saying which variables it is given, and the whole command or
    nothing. Values are read only after that, held only for the command, and reach
    it only in its process's environment, never in its arguments, the approval, the
    Judge, a receipt or a log. The secret is spent and its use recorded as the
    command starts, so one the host refuses spends nothing, and a one-command secret
    goes to exactly one. A secret granted as a handle is never lent. The command runs
    in the thread's own shell, sandbox and folders, and its output is redacted before
    it is cut, with a value's remains taken off a cut edge. Plan and server Projects
    refuse it: on a server the value would show in its process list. `sudo` needs a
    thread with no sandbox, since a sandbox lets nothing raise its privileges; and at
    Full access the `reads-secrets-then-egress` tag reads the command's text, so a
    use is recorded and not tagged.
  - **Fresh each use.** A 1Password item the person chose to have read at each use —
    and every 1Password `?attribute=otp` one-time code reference, including when
    remembered — is read by the broker as each command starts being prepared or
    each handle is redeemed. It is written nowhere, and kept nowhere but in what
    redacts it.
  - **Remembered secrets.** A secret a person chose to have Octant remember is kept
    for the host, not the thread, so a thread's purge leaves it. A typed value lives
    only in the credential broker's `/v1/thread-secret-credentials/*` namespace
    (Keychain service `thread-secret-credentials.v1`, Secret Service attribute
    `octant.thread-secret-credentials.v1`, a Credential Manager purpose of its own),
    keyed by an opaque secret id and served only on those routes, so no provider,
    connector, search key or other secret with the same UUID can read, replace or
    delete one. A linked item is kept as its address alone.
    `thread-secret-memory.recorded@1` on one host-wide aggregate holds the name and
    where the value is, before the store has it. It is offered on a later card for
    its own name, never for an account password, and used only when the person picks
    it there. A new one of the name replaces it. A step that fails, or a turn that
    stops meanwhile, leaves nothing kept.
  - **Files.** `<runtime>/thread-secrets/<host>/<thread>/<NAME>` on macOS and
    Linux, folder 0700 and file 0600, where `<host>` names the data directory:
    every host of one user shares the runtime folder, and each clears its own as
    it starts and stops. Windows has no owner-only mode, so there the folder is in
    the host profile's data directory, whose protected, inheritable access list
    admits its owner and the system alone. No file is written until what an
    earlier host left is gone. Every launch Octant confines is denied the folder,
    apart from the protected list: the person cannot remove that rule, and it
    holds for launches that carry only the sign-in rules. Octant's own file tools
    refuse it at every level, Full access included (maintainer decision,
    2026-11-24); an agent's own shell there can still read it.
  - **Record first.** Values are redacted, written under a name nothing knows,
    recorded, and only then put in place. A refused journal append leaves nothing
    behind, and a file that cannot be put in place leaves an earlier secret of the
    name as it was. `thread-secret.recorded@1` on one aggregate per thread holds
    metadata alone, with no free text; a thread's purge erases it, and the next
    start ends what a crashed host left open.
  - **Redaction.** While a secret is active its value, its base64 at each
    alignment, its lowercase and uppercase hex forms (for values up to 256
    bytes), and its URL and JSON forms are replaced in runtime events, the
    service log, exports and tool-call records, at any depth, and in a key unless
    it reads as a field name (maintainer decision, 2026-12-09). Streamed
    provider `text-delta` and `reasoning-delta` chunks use a per-session sliding
    prefix-holdback buffer (sharing `longestWithheldPrefix` with PTY streaming)
    so active secrets split across chunks are redacted before emission without
    delaying unrelated chunks or duplicating event `sequence` numbers, letting
    housekeeping events (`liveness`, `usage`, `rate-limit-*`, `retrying`, etc.)
    pass without flushing held tails and flushing cleanly on item boundaries,
    kind transitions, terminal events, and stream close. An agent cannot switch
    this off: a field it calls not secret is spared (for both redaction and
    Browser non-credential field allowance) only when the person typed or pasted
    it for a token, on one line; stored (1Password or remembered), multi-line,
    and `account-password` values always stay secret. Matches are found in the
    original text and overlapping ones
    replaced as one. An ended value stays redacted, and is kept for nothing
    else, until the host stops (maintainer decision, 2026-11-24): the token
    usually still works and may still be in the agent's context. At most 128
    ended values are kept, the longest ended leaving first.
  - **What it does not cover.** A command that runs without a sandbox (Full
    access, and most providers below it outside Strict) can read any thread's
    explicit `file` secret, print it, encode it or send it, and may keep a hard
    link. Redaction misses other encodings (letter case, HTML, shell quoting,
    wrapped base64, hex of keys longer than 256 bytes), secrets split across
    `tool-progress` or `tool-call-content` chunks (those events are redacted
    per event rather than held back), pattern-shaped secrets not held by the
    host if split across streamed chunks, short lines of a multi-line value,
    values under six characters and plain ones under eight, and tool or
    approval requests; a value the host no longer keeps; and it is
    host-wide, so a value that is an ordinary word is hidden everywhere.
    Anything a runtime shows its model directly is outside it. Consent is to the
    thread, the name, the purpose/origin, and the lifetime, so a repeat request
    may state another reason. The kind is the agent's claim. A window's end
    closes its cards and not its secrets, and any local window may list and end
    a thread's secrets. A crash leaves explicit files until the next start.

## Access to linked secret stores

<a id="linked-secret-stores"></a>

- **Linked secret stores.** A person may link a secret store they already use
  and point a credential at an item in it. Octant never holds the value: the
  broker fetches it at use, returns it to the one caller that asked, and drops
  it. Built for the 1Password CLI; the seam is a closed list of adapters
  ([`linkedSecretStores.ts`](../../packages/host-runtime/src/linkedSecretStores.ts)),
  each answering `probe` and `read`, so another tool (the Bitwarden CLI, a macOS
  Keychain item) is a new adapter and no change to the broker, the journal, or
  Settings.
  - **Link.** Settings › Password manager sends `link-store` to the host-only
    `/api/secret-stores/commands` route, from a local window only: linking a
    store [stays on the host](remote-client-authority.md#remote-client-authority-and-pairing)
    (settled 2026-12-11), and a paired device is refused. The broker's
    `/v1/secret-stores/link` links a store only while its tool is installed and
    the store is open, and records the store and the link time in
    `secret-stores/linked-secret-stores.json` in the data directory (mode 0600,
    removed by a complete-data removal). A locked store, a missing tool, or an
    unreachable store is reported as a value (`store-locked`,
    `tool-not-installed`, `store-unavailable`) and nothing is linked. Unlinking
    leaves every pointer in place and makes each fail closed
    (`linked-store-not-linked`) until the store is linked again.
  - **Point.** `point-provider-key` names a provider instance, a store, and an
    item reference. The host accepts it only for an instance that sends an API
    key or bearer token, only after the broker proved the item resolves right
    now (a locked store or missing item refuses and writes nothing), and never
    over a key the person stored: that refuses as `key-already-stored`, so the
    person removes it first. The pointer replaces only another pointer.
    The host rereads the provider after the item check: a provider removed or
    reconfigured meanwhile has already had its key cleared, so the new pointer is
    deleted and the change refused (`provider-changed`), the same protection the
    pasted-key route applies, so a delayed write never sends an old endpoint's
    key to a new one.
    A connector's secret does the same: in Add an MCP server, a secret row
    marked "From 1Password" sends `linked: { store, reference }` with an empty
    value, the host points the generated secret id at the item (refusing the add
    when the store is locked or the item is missing) and journals it with a
    `connector-secret` target, and removing the server clears and journals the
    pointer. The id resolves through the broker's connector namespace; no other
    namespace follows a pointer, and no route returns one as a value. A pasted value that looks like a pointer is
    refused by the broker's `set`, and the desktop's key operations refuse to
    replace or edit a pointer, so a reference changes only through the
    journaled route.
  - **Use.** The provider's existing path asks the broker to resolve the
    instance id. The broker reads the pointer, runs the adapter (for `op`:
    `op read --no-newline <reference>`, with the reference validated as an
    `op://vault/item[/section]/field` address and passed as one argument, never
    through a shell, with Octant's own `OCTANT_*` variables removed from the
    tool's environment, a timeout, and a size bound), and returns the value in
    that response alone. The tool's own words are read once to classify the
    outcome and dropped. A fetch is never cached: a rotated item is used at the
    next request.
  - **Failure is a value and fails closed.** `locked`, `missing`, `unavailable`,
    `not-linked`, and `invalid-reference` each answer with a typed cause and no
    value, and the provider's turn fails with its existing unauthenticated or
    unavailable state and a message that names the store and never an item or a
    value. There is no fallback to a stored copy, a file, or an environment
    variable.
  - **Journal.** `secret-store.recorded@1` on one host-wide aggregate
    ([`secretStoresJournal.ts`](../../apps/server/src/secretStores/secretStoresJournal.ts),
    [`secretStores.ts` contract](../../packages/contracts/src/secretStores.ts))
    records `secret-store.linked`, `secret-store.unlinked`,
    `credential-reference.set` (store, reference, whether it replaced one) and
    `credential-reference.cleared`, each with the local window id. A reference
    names an item and is journaled; the value is not an input to any record, and
    the schema rejects any other field. A change is made and then journaled; when
    the journal refuses, a link or a new reference is undone and the answer says
    nothing changed, and an unlink or clear that cannot be recorded says it was
    made but not recorded. An earlier pointer is put back through the broker's
    `restore`, which writes the pointer without reading its item (the item may be
    gone or its store locked by then); if it cannot be put back, the new pointer
    is removed and the answer says so, so an unjournaled pointer never stays
    active. Google command-line selection additionally records
    `credential-reference.requested` before dispatch, after fresh admission of
    the person's local window. This
    is the person's exact consent, not proof that the broker
    committed a change. An unknown reply tells the person to read the current
    account; it is never reported as an unchanged or confirmed selection.
  - **Browser credential-use permission.** Vendor partner autofill access for
    Octant is unverified and is not assumed or required by this CLI-backed
    binding. No partner signup or extension compatibility is implied.
    A local window, or a device that acts as the person and holds the page's
    paired lease (maintainer decision, 2026-12-01), may review a selected
    1Password account/vault/item and record a distinct
    `browser-credential-grant`, never an OAuth identity or a store unlock.
    The Browser derives the owning task, Project, profile and exact HTTPS
    origin, including port, from a live native context. Review and save need
    its sign-in or take-over hold. This first binding supports only the top
    frame; iframe targets, unattended callers and headless contexts are
    refused, as are a device paired below Full, an unproved device, an agent
    grant and a device that does not hold the page. A device's review and fill
    plan are bound to its device id, session and credential generation; its
    answers name only the page's own site among the item's saved websites; and
    its records name it as the envelope actor, with its scope id as
    `windowId`. Arbitrary page scripts remain a separate capability.
    The person picks the item from the saved logins for the page's exact
    origin. The broker runs `op account list`, then for each account
    `op account get` and one `op item list --categories Login`, with ids alone
    as arguments, and keeps an item only when its saved websites include that
    origin and a review would accept them (one to eight plain HTTPS
    addresses). It returns the account's name, the vault's name, the item's
    title and the three ids, at most 20 with a mark when more exist, and drops
    every user name, field, other website and item saved for another site. It
    answers only while the store is linked and unlocked, and an unlink or
    relink meanwhile shows nothing. A window may type the three ids instead.
    The broker requests only the selected item with explicit `--account` and
    `--vault` IDs. CLI item JSON may contain concealed values; the adapter
    projects only IDs, bounded title, item version and saved HTTPS origins.
    Metadata responses contain no field values, OTPs, raw JSON or diagnostics. Missing,
    malformed, non-HTTPS or more than eight saved websites refuse uncertainty;
    excess URLs are never silently dropped. A separate broker-session/link
    revision prevents a relink from matching earlier metadata. Legacy
    two-field credential pointers retain their strict decoder and behavior.
    Permission is scoped to one Project's eligible threads, or the stricter
    task/context. Private permits only task/context; Personal remains
    Project-bound. The reference-only grant and revocations are journaled;
    live grants are memory-only, expire at host restart or after eight hours,
    and are never restored from journal history. Website cookies do not renew
    them. Clearing a profile invalidates its reviews and grants.
    A saved grant is a permission snapshot, not executable credential
    authority. Metadata and page reads are separate observations, not an
    atomic transaction. Changed account/item version, link revision, site,
    frame or profile refuses matching on the next read; changed matching
    metadata removes and journals the grant. No immediate background
    invalidation is promised.
    Every fill revalidates the grant, selected account/item version, link
    revision, current held owner, profile and exact top document/form before
    use. Outside Strict (maintainer decision, 2026-12-09), picking a matching
    Login item (or opening **Login permission** when one exact-site item
    matches and no permission exists yet) runs `review-browser-credential-fill`
    immediately to inspect the active top-frame form and presents one reviewed
    **Fill login** action (`allow-and-fill-browser-credential`, defaulting to
    this thread and page scope with an option to widen to the Project on
    non-Private profiles) that stages and revalidates first, records the
    eight-hour `browser-credential-grant`, fills the verified username/password
    fields under the native observation-exclusion reservation epoch, and revokes
    that grant if commit does not complete; when no unambiguous password form is
    visible yet (such as a multi-step sign-in), it falls back to **Allow without
    filling**. Under
    Strict, the host refuses the streamlined shortcut (`unsupported`, dropping
    the dialog cleanly back to multi-step controls if Strict turned on mid-flow)
    and keeps
    the separate item review (**Allow selected item**), form review (**Review
    login form**), and fill (**Fill selected fields**) steps unchanged. In both
    paths, both exact submission and return origins, including ports, must
    appear in fresh selected-item metadata before the native reservation admits
    a private read. Missing sites require manual sign-in or the person
    correcting the item’s saved websites; Octant does not change metadata
    automatically.
    **Submit sign-in form** is a separate explicit action. Only one unambiguous
    top-frame form with fixed username/password fields, HTTPS action, POST
    method and same-tab target is supported. Changed fields, document, owner,
    profile or item refuse; MFA, CAPTCHA and ambiguous forms remain manual; a
    [passkey](browser-profiles.md#passkeys) is finished by the person at the
    macOS prompt.
    The broker's private consumer resolves only the selected Login item's fixed
    username/password fields from the same versioned result. Values stay in
    host memory between that consumer and the native form effect, never in a
    server runtime port, broker HTTP response, app UI, journal, workflow or diagnostic.
    A short-lived native one-shot reservation holds actions, snapshots, peek
    and diagnostics throughout private read and effect. Reservation epochs
    discard an overlapping read even if it finishes after release. The server
    applies the same publication fence to point descriptions/crops; native
    point implementations must preserve it when integrated. A cancelled read
    retains exclusion until it settles, including when the prepared plan
    expires during that read. The native effect checks the earlier of the grant
    and plan deadlines after final DOM validation. Expiry invalidates eligibility
    without releasing custody-owned observation exclusion. Point selection cannot release the
    independent fill hold.
    Native commit start consumes the validated plan once. Cancellation or
    revocation before start invalidates it; after start, a receipt reports
    possible/completed effect without claiming undo. Submission has its own
    validation, cancellation and receipt, independent of the earlier fill.
    Final DOM refusal with no effect leaves no added navigation permission.
    Explicit SSO submission may temporarily admit only its exact HTTPS outbound
    and original return origins, for the submitting view's top frame, for at
    most ten minutes. It changes neither the agent allowlist nor permanent
    person-origin grants; subframes and other tabs do not inherit it. No
    credential use on an unmatching SSO site is authorized. Unexpected hops
    refuse, while approved hops keep the same task/profile. Electron's frame
    navigation/redirect events must provide main-frame evidence; unknown frame
    identity receives no temporary permission.
    A filled form is not authentication. Outcomes distinguish filled,
    authentication-required, denied, cancelled and failed. Resuming requires
    the person's existing handoff after the protected operation ends. The
    website receives the credential and its own scripts can retain or reflect
    it. Observation exclusion during the operation and credential-free broker
    results do not prove callbacks are gone, that a reload erased them, or that
    later page content cannot reflect credentials. Consent states this limit;
    the separate [bounded Browser script operation](browser-agent-tool.md#bounded-page-scripts)
    explicitly authorizes ordinary DOM/account access only at Full access in
    its current implementation. It cannot overlap private credential custody,
    but previously installed callbacks may persist. Fixed-reader redaction and
    credential-free broker results are not an arbitrary-script password
    non-observation guarantee.
  - **Named credential commands.** Settings › Password manager saves a fixed
    reference-only binding for one Code Project: canonical recipient executable
    and SHA-256 digest, bounded fixed arguments, relative Project directory,
    explicit account ID and 1–8 immutable vault/item/section/field environment
    references. The installed `op` 2 executable, version and digest are pinned
    at save time through the same discovery locations as the linked-store adapter;
    replacement requires a new binding. The discovery invokes only `--version`.
    Reserved process, loader, Git, SSH, credential-tool and Octant environment
    names cannot become mappings; this is not an exhaustive defence against
    arbitrary runtimes or a hostile recipient at Full access.
    A normal Code task's credential tool `run-saved` operation selects only a
    binding ID; the Code conversation offers the same review/run service to the
    person.
    Every run needs a separate one-use credential approval within three minutes,
    the originating registered local window or originating host-person-paired
    Full device, and ordinary Code command policy. Saving or removing bindings
    stays local-window only, restricted, read-only, unproved, and
    agent-grant devices are refused, and a paired device's approval, denial, or
    cancellation is journaled with the device's `EventActor`; secret values
    never leave the host or enter network payloads or logs.
    Ask first, Auto and Accept edits keep the recipient OS-confined;
    Full access with Strict off permits ordinary unrestricted commands. Strict
    keeps the recipient confined at Full access too. A host command borrows the
    active turn's immutable policy or owns a freshly admitted command scope;
    credential consent records the effective Strict state. Changes to that
    authority invalidate pending consent. Plan and unknown postures
    refuse. Ordinary approvals and Auto Shield remain additional to credential
    consent; saving a binding never approves an ordinary command or destination.
    No routine, managed-child tool set,
    restricted/guest paired scope or headless caller inherits it.
    The server derives the current Project, checkout, profile, provider and
    active-turn posture. After process preparation it rechecks Project/checkout
    authority synchronously, asks the owning root seam to verify the managed
    receipt and root identity, and checks the broker's linked-store revision.
    Same-process window revocation, unlink, binding edits and authority changes
    invalidate pending use; across broker/filesystem awaits these are the last
    observed revisions, not an atomic distributed revocation transaction.
    The broker's fixed `/v1/secret-stores/command-use` route validates references
    and link revision only. It cannot launch a process or return a secret.
    The existing owned process port executes `op run --account ID --` followed
    by the host-prepared target and the reviewed recipient arguments, with
    references, a sanitized inherited baseline, bounded output and a
    1–300 second run timeout. The approval deadline stops governing after actual
    child start. After any credential-tool authentication wait, the bootstrap
    checks the recipient's canonical path, bounded SHA-256 digest and file
    identity again, then replaces itself with that recipient through `execve`.
    A replaced recipient refuses silently. This closes the authentication-wait
    gap; the final hash-to-exec syscall race remains, so the pin is last-observed
    identity rather than an atomic executable-file-descriptor guarantee.
    The bootstrap uses the server's canonical trusted runtime, whose file
    identity is rechecked before parent spawn. Packaged desktop uses its own
    Electron runtime in Node mode; supported Node and Bun hosts use their own
    runtime. Missing `execve` refuses without retry. Runtime loader environment
    variables are excluded before startup, and bootstrap-only Electron flags
    are removed before the recipient. The runtime remains part of the trusted
    host installation; its replacement is not covered by the recipient pin.
    Below Full access and under Strict, `op` authenticates outside confinement and can launch only
    the already prepared Seatbelt or Bubblewrap target. The policy, read roots
    and pin derive from the recipient, not `op`. The capsule runs only fixed
    host code before the recipient: native env promotes the launch proxy URL
    inside confinement and removes its private source, then the host runtime
    verifies the recipient pin. The confined bootstrap preserves only the
    host-owned `NODE_USE_ENV_PROXY=1` activation; user mappings cannot set Node,
    Bun, Electron or proxy configuration variables. The auth parent receives no
    ordinary proxy variables. Recipient network uses the current per-launch
    egress rules and one-use confirmed hosts; closure and audit/taint summary
    settle before output may return. Ordinary authority/posture and forge branch
    checks run again at final parent admission. Recognizable forge writes below
    Full access require the structured tools. Failed audit withholds output.
    A missing wrapper, unsupported runtime or preparation failure never retries
    without confinement. Ordinary system reads remain permitted; this is not a
    denial of every path outside the Project. Protected provider accounts lose
    their own-account exemption, and the default `~/.op` and `~/.config/op`
    directories stay denied even beneath broader roots. Credentials remain in
    the recipient environment; no file or callback returns them to Octant.
    At Full access with Strict off the recipient and descendants have ordinary Full access.
    All postures receive credentials directly from `op`; default vendor concealment cannot
    prevent encoding, file writes or network disclosure. Octant does not claim
    exact-value redaction for values it never receives.
    Cancellation before spawn has no command effect. After spawn, cancellation
    requests owned process-group termination and reports possible effects,
    including uncertain cleanup; it cannot undo effects or revoke a credential.
    Exit zero proves process exit only, not account authorization or success of
    the intended business operation. Journal records reference bindings,
    revisions and approved/started/outcome metadata, never resolved values or
    process output. Restart restores bindings, not approvals or output.
    Preparation operation IDs replay only while their in-memory request/receipt
    is retained. After eviction or restart, preparation needs a distinct request
    and fresh approval; an old approval ID refuses. A new approval does not
    imply an earlier process or its effects stopped. The one-time HTTPS token
    card and AWS temporary-session path remain independent.
  - **AWS command line.** Settings › Password manager › AWS command line points
    the AWS command line at the two items that hold the person's access key
    pair (`point-aws-cli-key`; the broker proves both resolve now, as for a
    provider key). The pointer lives beside the linked stores in
    `linked-secret-stores.json`, and naming items, it holds no value. Each
    Octant Harness shell command, at every level, asks the broker
    (`/v1/cloud-cli/aws/session`) as it starts; the broker reads both items,
    asks AWS STS for a session with `GetSessionToken` (one hour, signed with
    the platform's Signature Version 4 like cloud request signing), and
    returns the session alone, which the command gets as `AWS_ACCESS_KEY_ID`,
    `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, and
    `AWS_CREDENTIAL_EXPIRATION`. The long-lived pair never leaves the broker
    and is never kept. A session is handed out again while more than 15
    minutes of it are left, and forgotten when the pointer changes or is
    removed; an unlinked store hands out none. A failed attempt answers for
    30 seconds before the store and AWS are asked again, and a command waits
    at most 15 seconds for its session, then runs without one. The session's secret and token
    are noted as issued, so redaction removes them wherever a command's output
    is kept. A locked store, a missing item, a refused key, or an unreachable
    AWS gives the command no credentials, and the AWS command line says it
    found none. A change journals both items in one append as two
    `credential-reference.set` or `credential-reference.cleared` records
    (target `aws-cli-key`, part `access-key-id` or `secret-access-key`), and
    a change the journal refuses is undone as a provider key's is. A provider
    runtime's own commands get no session: its process outlives one.
    - _Rationale._ The person pointing the pair is the grant, so every
      harness command gets the session, a marked thread's included: the
      command still passes the thread's level, its approvals, Shield at Auto,
      and the egress rules, and a session without multi-factor sign-in cannot
      call IAM. `GetSessionToken` over `AssumeRole` because it needs no role
      for the person to set up and gives the same reach as the pair, never
      more. One hour so a long command does not lose its credentials midway;
      AWS's shortest, 15 minutes, would cut off a long sync.
  - **Google Cloud command line.** Settings › Password manager › Google Cloud
    command line accepts a linked 1Password item containing service-account
    JSON, the exact expected service-account email, and explicit Google OAuth
    scopes. Review and confirmation are separate from entering the reference;
    a read of Settings never issues a token. The public pointer and scopes
    live in the existing `linked-secret-stores.json` sidecar; the key does not.
    Only a live local host window can change this selection. The account's IAM
    roles can reach several Google Cloud Projects: an Octant Project or a
    default `gcloud` Project does not narrow those roles.
    - The broker alone reads the JSON and signs an RS256 JWT with the selected
      email as issuer, the exact selected scopes, and
      `https://oauth2.googleapis.com/token` as both audience and exchange
      endpoint. It ignores the item's `token_uri`; delegated subjects,
      impersonation, and arbitrary endpoints are not supported. A JWT lasts
      at most one hour. Store reads and token exchange each have a ten-second
      bound. The broker caches only the resulting short-lived access token,
      uses a conservative expiry, and refuses a different returned scope set.
    - Each ordinary Octant Harness shell command receives only a token file
      through `CLOUDSDK_AUTH_ACCESS_TOKEN_FILE` and a private `CLOUDSDK_CONFIG`.
      The file is mode 0600 in a host-owned mode-0700 command resource directory;
      confinement grants that resource read access and only its configuration
      child write access. Confined harness launches deny the shared Google
      resource root before reallowing their own resource, including launches
      without a selected account; an overlapping writable binding is refused.
      Full access retains its existing unconfined, soft boundary. No grant
      widens the shared script directory. File
      logging, usage reporting, and prompts are disabled. The broker's reusable
      key, provider-native harnesses, worktree setup, ADC, `gsutil`, and `bq`
      are outside this channel. A command receives no mid-command refresh.
    - Selection changes and unlink invalidate pending issuance and prepared
      launches, checked again synchronously at the actual spawn boundary.
      A running command may retain its already-issued token until expiry;
      Clear removes future use, not Google-wide revocation. Issued tokens are
      registered for output redaction. An unavailable or expired configured
      channel receives an empty token file and isolated configuration with a
      recovery message, so it cannot fall back to the host's saved sign-in.
    - Startup first reconciles the existing owned harness process receipts.
      Each recovery stage has a ten-second bound. Only confirmed process
      recovery permits removal of prior `google-*` resources beneath this
      dedicated root. Failed or uncertain recovery leaves those files intact,
      disables Google issuance, and keeps the rest of the host available.
      An unrelated command can still run with the token-free configuration.
      Normal command completion removes only its owned resource directory.
    - _Rationale._ The selected token-file interface is supported by `gcloud`
      and gives each command an explicit lifetime and isolated configuration.
      Current `gcloud` also supports a direct access-token environment value;
      this adapter does not use it. Installed SDK, OS confinement, and live
      account acceptance remain separate from fake-token protocol tests.
    - The host-wide Octant credential guard includes `harness/cloud-cli`
      beneath the data directory. Other confined processes cannot read its
      running tokens through an ancestor grant; Octant's file tools refuse
      reads, writes and searches there at every level. Only the owning
      ordinary harness launch receives the narrow OS resource exception.

## Headless Linux credential readiness

On standalone headless Linux hosts without a graphical session, Octant retains
its Secret Service (`org.freedesktop.secrets`) boundary with no plaintext
fallback. `octant up` and `octant doctor` inspect user D-Bus availability,
`secret-tool`, and the default collection's `Locked` state, reporting
`ready`, `locked`, `absent`, or `unavailable`. When the keyring is locked or
absent, stored API keys remain closed until an unlocked keyring session or
linked secret store is available.
