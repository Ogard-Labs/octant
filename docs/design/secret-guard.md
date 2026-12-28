# Secret guard and redaction

[Architecture](../architecture.md#security-and-authority) states the system boundary.

## Secret guard

Below Full access, secret files stay out of every agent's reach by an OS rule;
at Full access they are guarded softly (maintainer decision, 2026-10-31:
"softer guard — full access is full access"). Full access stays "no sandbox,
no prompts": a shell command there can read a protected file. The Google
Cloud channel is the bounded `gcloud` service-account adapter below. Azure uses
only the fixed one-use Resource Manager HTTP read described under credential
cards; general Azure CLI credentials remain unavailable by design.

- **One list, every runtime.** The list is
  `packages/domain/src/secretGuardPolicy.ts`; the host turns it into rules in
  `apps/server/src/process/secretGuard.ts`. Below Full access (Ask first, Accept edits, Auto, Plan) it joins every
  confined launch through the shared builder: the deny-default Seatbelt profile emits
  it after every grant (Seatbelt applies the last matching rule), so a
  protected file inside a granted root, such as a home folder opened as a
  Project, stays denied; the Bubblewrap capsule covers each protected file
  inside a bound root. At Full access no launch is wrapped (see
  [Sandbox](provider-confinement.md#sandbox-and-confinement-matrix)), so the list is not an OS rule there.
  The built-in groups, per platform:
  - **SSH private keys:** files in `~/.ssh` (two levels) named `id_*`,
    `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.ppk`, or `identity`, and any file
    that has a `name.pub` companion, found from the folder listing alone.
    `*.pub`, `config`, and `known_hosts` stay readable, and so does an agent
    socket in the folder.
  - **Cloud command-line credentials:** `~/.aws/credentials`,
    `~/.aws/sso/cache`, `~/.aws/cli/cache`, the credential and token files
    under `~/.config/gcloud`, and the token caches under `~/.azure`. Each
    tool's configuration file stays readable.
  - **Cluster configuration** (`~/.kube/config`), **container registry
    sign-in** (`~/.docker/config.json`), **package registry tokens**
    (`~/.npmrc`, `~/.pypirc`, `~/.gem/credentials`, `~/.cargo/credentials`),
    **Git and network credential files** (`~/.git-credentials`,
    `~/.config/git/credentials`, `~/.netrc`), and the **forge command-line
    sign-in** (`~/.config/gh/hosts.yml`). The registry files are protected
    whole: a token line cannot be told from the rest without reading it.
  - **Keychains and password vaults:** on macOS every file under
    `~/Library/Keychains` except the login keychain database and its SQLite
    companions, and the local vault folders of password managers; on Linux
    `~/.local/share/keyrings` and the vault folders. The login keychain stays
    readable because the Security framework opens it in the calling process:
    `git credential-osxkeychain`, `security`, and a runtime's own Keychain
    sign-in fail without it, and its items stay encrypted and unlock only
    through the keychain service. A confined launch gets that exception back
    for reading only, and only when a granted root already reached the folder.
  - **Browser cookies and saved logins:** profile cookie, login, and key
    stores under `~/Library/Application Support` (five levels) and the
    browser cookie folders on macOS; under `~/.config` and the browser
    profile folders on Linux. Desktop chat apps are embedded browser
    profiles, so their cookie files match already; the `Local Storage`
    folders where Slack (direct and App Store builds) and Discord keep the
    signed-in session token are listed too, on Linux under `~/.config`.
    Only named stores are listed, never a whole Application Support or
    `~/.config` folder, so ordinary app settings stay readable (maintainer
    decision, 2026-11-13). Stores without a fixed path (a KeePassXC database
    the person places) are left to the person's own protected paths.
  - **Octant's own secrets:** the bridge secret, the data directory's
    `remote` and `integrations` folders, the runtime directory's `*.secret`
    files, and the `thread-secrets` folder in either. Every confined launch
    denies that last folder, and Octant's own file tools refuse it at every
    level, whatever this list keeps ([thread secrets](credentials.md#thread-secrets)).
  - **Provider sign-ins:** each provider's stored sign-in file in the home
    folder, and Octant's managed account homes (`providers/` in the data
    directory). A runtime may read its own sign-in and no other tool's: a
    launch names its own account paths, and a sign-in entry at or beneath
    one is left out, one containing it is denied with the own path
    re-allowed. A confined launch also counts as its own the read and write
    roots it was granted by name, except the bound root and the temporary
    directory. No own path ever reopens a file in another group.
  - **On Windows** the same groups name the Windows locations (maintainer
    decision, 2026-11-14): Credential Manager's `Credentials` folders, the
    DPAPI `Protect` folder and the `Vault` folders under `AppData`, the
    password managers' vault folders there, browser profile stores under
    `AppData\Local` and `AppData\Roaming` (six levels) and the Firefox
    profiles, the Slack and Discord `Local Storage` folders, `gcloud` under
    `AppData\Roaming`, `_netrc`, the forge sign-in under
    `AppData\Roaming\GitHub CLI`, and the Copilot sign-in under
    `AppData\Local`; the home-folder files (`.ssh`, `.aws`, `.kube`,
    `.docker`, registry tokens, provider sign-ins) keep their names. Windows
    has no confined launch yet, so the list there is enforced only by
    Octant's own file tools, Shield and redaction. Those judge only a
    drive-absolute path, compared whatever its letter case and slash
    direction, with `..` resolved inside the drive, each name stripped of the
    trailing dots and spaces and the `:stream` suffix Windows ignores when it
    opens a file, and under the final path its longest existing prefix
    resolves to. A share, device (`\\?\`), drive-relative, or driveless
    rooted path is refused rather than judged, every path is refused when the
    home folder is not drive-absolute, and a search is refused when its root
    is at or above any protected location, or inside a pattern entry's folder
    with levels of it left (a browser profile folder), whether or not the
    file exists. On macOS and Linux a search rooted inside a pattern entry's
    folder is checked by walking from the root, and a walk that passes 4,096
    entries refuses the search rather than answer that nothing was found.
    An absolute path a person added is a POSIX path and names nothing on
    Windows; only `~/` additions apply there.
- **The person can add paths and remove built-ins.** Settings › Permissions
  › Protected files (`ProtectedFilesService`, `/api/protected-files`) shows
  each group with the paths it covers on this host and the channel that
  replaces it. A person adds an absolute or `~/` path and removes it again;
  removing a built-in group needs an explicit confirm, and the command
  carries `confirmed: true`, so an unconfirmed removal is not representable.
  Every change is journaled under the `protected-files` aggregate with the
  actor; a window on this host or a device the host's own person paired changes the list (maintainer decision, 2026-11-12). The journal holds changes, not the list, so a group a later Octant
  adds is protected on every host. Changes reach every launch prepared after
  them.
- **Linux access-time mediation is an explicitly opted-in production preview.**
  A compatible custom-kernel host may enroll it with
  `OCTANT_LINUX_MEDIATION_PREVIEW=1` (maintainer approval, 2026-11-16).
  Octant never installs a kernel, changes the bootloader or reboots the host.
  The packaged relay must report the exact UAPI and production coverage bit
  before a launch can be selected. Missing eligibility, a zero-coverage
  component or a selected rule outside the proven backend refuses before the
  workload starts. Stock-kernel Bubblewrap remains the backend for rules it can
  enforce; it is never presented as late-name, same-filesystem read-only or
  complete alias mediation.
- **The original structured policy remains authoritative.** The broker consumes
  the current read-only roots, protected paths and exact own-account exceptions,
  indexes actual device/inode identities without opening content, and retains
  invalid Linux byte names. It permits ordinary Project work, public keys,
  durable writes, hardlinks, native notifications, installs, builds and tests
  where the policy permits them. Full access outside Strict and unconfined host
  changes are unchanged. Replacing an enrolled account path with a symlink does
  not transfer its exception.
- **Server-owned file tools do not borrow subprocess coverage.** Native-harness
  model file calls and ACP client file calls (including OpenCode's ACP stack)
  execute in the server rather than the enrolled provider process. Their turns
  therefore refuse same-filesystem read-only grants and selected protected-path
  or isolated-credential rules that require object-level mediation.
  Separate-filesystem folder rules remain supported. The refusal names the
  unsupported rule before any file effect; path checks are never presented as
  alias-safe kernel enforcement. An active Strict selection also keeps the full
  protected-file guard on those host-owned reads at Full access. Agent language
  diagnostics are another host-owned read: when protected-path denial or isolated
  credentials require object mediation, that tool route refuses before opening
  the saved file or starting a language server.
- **Admission follows the effect.** One-use enrollment begins only after
  `no_new_privs`; inherited proc-memory/pidfd and asynchronous contexts refuse.
  Blocking broker work happens before native locks. The final LSM checks compare
  the exact task/context, object, operation and namespace epoch without waiting
  under a filesystem lock, then consume the decision. Fork, clone and exec
  inherit no pending scope. Broker loss, timeout, replay, stale epoch, identity
  change and unprepared restricted routes fail closed.
- **The covered data and metadata routes form one production unit.** Reads,
  writes, truncate, mapping/protection, execution, descriptor receipt,
  process-memory inspection, supported asynchronous fallback, regular-file
  metadata, link metadata, xattrs, ACLs, mode/owner/time, file attributes,
  generation/block-size queries, FIEMAP, FIONREAD/FIOQSIZE and seek observations
  are admitted at their audited entries. Output-changing reads refuse before
  copyout. Write preparation precedes locks and the comparison immediately
  precedes the effect. Public file, pipe and socket controls preserve their
  normal behavior.
- **Namespace effects use one-use pre-effect identities.** Create, hardlink,
  unnamed-file link, Unix-socket bind, unlink, rmdir and rename bind the actual
  parent/source/destination, copied byte names, flags and current epoch. A
  failed socket bind obtains a fresh UNLINK decision outside the parent lock
  and removes only its retained created socket. Destructive companion or
  ancestor changes that would declassify still-existing protected content
  refuse; unrelated aliases and legitimate namespace changes remain available.
  Outside mount and namespace mutations advance the epoch so a stale userspace
  allow cannot cross them.
- **OverlayFS is admitted at its backing objects.** The audited Linux 6.18 open
  path admits the current data inode before copy-up and the resolved real inode
  before backing-file open. Its private metacopy marker lookup is allowed only
  during the kernel's unconfined mounter-credential override; a direct enrolled
  caller, any other xattr, an enrolled mounter or a dead broker uses normal
  admission. Private backing reads and writes refuse, ordinary overlay reads
  succeed, and denied writes leave lower/upper content unchanged. Other stacked
  filesystems and unaudited routes fail closed.
- **Production lifecycle is owned and finite.** At server startup Octant captures
  the packaged native relay, policy worker and supervisor. A launch copies their
  hash-addressed images into a private host-owned runtime, writes a one-use
  private configuration and holds exec until the command's PID/birth receipt is
  durable. Control descriptors never become command stdio. Stdio is bounded and
  backpressured; accepted writes are never replayed after uncertainty.
  Cancellation, deadline or owner-channel loss closes kernel admission before
  bounded process-group and adopted-descendant cleanup. Unconfirmed identity,
  pipe retirement or descendant join stays uncertain and blocks replacement
  admission.
- **Native proof is the coverage gate.** The pinned networkless Linux 6.18 guest
  requires the effective policy, same-filesystem read-only, protected and
  credential paths, late-created names, aliases, held descriptors, mappings,
  metadata, namespace effects, credential override, OverlayFS, broker loss,
  lifecycle, packaged supervisor and actual Bun/Node workloads to pass together.
  The hosted parser rejects missing or partial receipts. The stock modern
  pre-access experiment remains negative evidence because pending and future
  reads survive listener loss. Credentialed-provider, signed-package and live
  eligible-host checks stay explicit maintainer acceptance in OCT-764; they do
  not weaken or substitute for this implementation gate.
- **Work goes through the channel instead of the file.** SSH through the
  agent socket in `SSH_AUTH_SOCK`, a password manager's SSH agent included;
  Git over HTTPS through the system credential helper, which reaches the
  keychain through the Security framework; provider, connector, and package
  keys through the credential broker; cluster access through a `KUBECONFIG`
  the person keeps outside the list. The AWS command line in Octant's own
  shell gets a short-lived session from the broker once the person points its
  key pair at a linked store ([AWS command line](credentials.md#linked-secret-stores)).
  The Google Cloud `gcloud` command line in Octant's own shell receives a
  command-owned access-token file and private configuration from the broker
  after exact account/scopes consent ([linked secret stores](credentials.md#linked-secret-stores)).
  Azure offers only the fixed broker-owned Resource Manager GET through a
  private one-use credential card; it exports no token to a CLI or file.
  General Azure CLI credentials remain unavailable. A confined command must not
  bypass a protected Azure store through another tool.
  - _Rationale._ AWS first because a session needs nothing on disk: the
    session's three values go in the command's environment, which the AWS
    command line and every AWS SDK read before any file. The Google Cloud
    adapter uses its supported token-file interface and a private config
    directory to bound each command's resources; it does not assume that
    Google supports only file input. Azure needs its own consumer-specific
    contract rather than an invented generic access-token environment variable.
    The tested `az rest` interface follows same-origin redirects with the bearer;
    a fixed initial URL therefore does not bound the final authenticated path.
    The approved Azure HTTP alternative enforces the fixed URL itself and refuses
    every redirect instead of giving a command a credential lease.
- **A refused read names its rule and channel.** Octant's own file tools
  (the Octant Harness's read, write, edit, and grep; the ACP client's file
  read and write) and Claude Code's file tools, through Octant's tool gate,
  answer a protected path at every level below Full access, with the group,
  the path, and the channel to use instead (`protectedFileRefusal`). At Full
  access Claude reads and writes any file, as it does on its own (maintainer
  decision, 2026-11-14), and Octant's own file tools read and write any
  protected path except a provider sign-in, which they refuse the same way
  at every level (`secretGuardRefusal` with `fullAccess`; maintainer
  decision, 2026-11-15). The Octant Harness's search across a folder skips
  the files it would refuse without opening them.
  Claude Code's Grep, Glob, and LS take no exclusion and, at the postures
  where the runtime runs outside Octant's profile below Full access
  (approval-gated and auto-accept-edits), run in its unwrapped process, so a search rooted at or
  above an existing protected file, or inside a protected folder, is refused
  whole (`secretGuardSearchRefusal`). The refusal names the resolved search
  root and protected rule/channel, explicitly says no results were returned,
  and suggests an ordinary subfolder with no protected entry. It never claims
  partial results or recommends bypassing the protected entry through another
  tool. Relative roots and a relative Glob's fixed `..` prefix are resolved
  against the bound search folder before the same lexical/real-path check.
  Parent traversals retain both lexical and kernel symlink interpretations;
  direct file-tool paths are resolved against the bound Project root too.
  Its own sandbox cannot carry the list,
  because its `allowRead` takes precedence over `denyRead`. Protected entries
  are matched in their lexical and resolved forms, so a linked folder's target
  is refused too. In the Seatbelt profiles each exception follows only its own
  rule's denial, and the person's added paths are denied last, after a
  launch's extra rules. A command's refusal is the
  operating system's `Operation not permitted`; Octant does not rewrite
  command output.
- **Secret redaction everywhere.** Known key formats (private key blocks,
  provider, forge (GitHub's, and GitLab's `glpat`, `gloas`, `gldt`, `glrt`,
  `glrtr`, `glcbt`, `gljsrt`, `glptt`, `glft`, `glimt`, `glagent`, `glwt`,
  `glsoat` and `glffct` prefixes followed by `-` and 20 or more characters,
  with an optional dotted routable suffix, the `GR1348941` runner registration
  token, and the value of a `PRIVATE-TOKEN:` or `JOB-TOKEN:` header), registry,
  cloud, and chat-service tokens, JSON web
  tokens, a URL's password, an `_authToken` value, Octant's own direct agent
  keys, `oak_…`, and its app sign-in tokens, `oat_<32 hex>_<base64url>`, each
  matched to its last character since base64url may end in `-`) and every value the
  credential broker handed out in this host process are redacted
  (`redactSecrets`) from a runtime's normalized events at the shared driver
  boundary (`redactProviderRuntimeSecrets`), so tool output, transcripts, the
  journal, exports, and diagnostics built from them carry the mark instead.
  Thread exports and the service log pass the same redaction. Tool and
  approval requests are left as asked, so redaction never changes what an
  agent does. A key split across two streamed chunks is not caught, and the
  model still sees what a tool returned to it.
- **Shield links in.** The Judge, built for every runtime that routes
  approvals through Octant, sends a command or call that reaches a secret file to the person (`secret-path`) and refuses a command that reads
  secrets and sends something off the computer (`reads-secrets-then-egress`);
  see [Octant Shield](shield.md#octant-shield-1). It reads the list in force, the
  person's additions included (`isProtectedSecretPath`), beside its own
  secret-path patterns. The Watcher flags every call of Octant's own tools
  that names a protected path, in a path field or as a word of a shell
  command, refused or not, as the `secret-path-read` label. At Full access,
  where Shield judges nothing, an Octant Harness command that sends something
  off the computer after the thread reached for a secret, or while naming
  one, is journaled as a `shield-tags.recorded@1` tag
  (`reads-secrets-then-egress`) under the thread. These never block, because
  nothing else stands between a shell command and the file there. The Watcher
  also flags a call of Octant's own shell that prints an environment variable
  whose name says it holds a secret, as the `secret-env-print` label, at every
  level: the command hands one to `echo`, `printf`, or `printenv`
  (`echo $GITHUB_TOKEN`), or its output lists one with a value (`env`,
  `export -p`).
  - _Rationale._ The Judge keeps its own patterns beside the list rather than
    replacing them: they also cover files the list leaves out (`.env`,
    `.gnupg`, a stray `.pem`), and a built-in group the person removes takes
    away the OS rule, not Shield's habit of asking, which only ever sends a
    call to the person. The flag reads a command's text only, so a path the
    command builds at run time, or a relative path in a tool's arguments, is
    not seen; it is a record for the person, never what stands between a
    command and a file. A refused attempt is flagged too, because what the
    agent reached for is what the person needs to see. A tag that cannot be
    journaled withholds the command's output, as an unrecorded `ssh` command
    does; the command itself has already run. A provider runtime's own
    commands at Full access reach no Octant shell and are not tagged.
  - _Rationale (printed variables)._ The name decides, never the value: a
    word of the name is a secret noun (`TOKEN`, `SECRET`, `PASSWORD`, `AUTH`,
    `API_KEY`, `ACCESS_KEY`, and the like), and a name ending in a word that
    says where or which secret (`_FILE`, `_PATH`, `_SOCK`, `_ID`) holds none,
    so `SSH_AUTH_SOCK` and `AWS_ACCESS_KEY_ID` are left alone. A variable
    handed to another program (`curl -H "Authorization: Bearer $TOKEN"`) is a
    use, which the Judge weighs, not a print. A `sh -c` body is read as a
    command of its own, two levels deep; a command is read for its first 64
    KB and 256 simple commands, so one padded past that is not seen, which
    leaves the thread as guarded as before. Its output is read for `NAME=value`
    lines, so a `.env` file a command prints is flagged as well. Only a call
    with a shell command is read: a file tool's result is the file, which the
    list covers. The
    label is a record like `secret-path-read`; it does not feed the Full
    access egress tag, which still keys on a protected path, so the tag means
    what it meant.
- **Measured friction** (macOS 27, below Full access, fake files in a
  throwaway home): a planted `~/.ssh/id_test` is refused while
  `~/.ssh/config`, `known_hosts`, and public keys read; `ssh-add -l` lists a
  key through an agent socket inside `~/.ssh`; `git` commits and runs `ssh`
  for an SSH remote. Not measured: a push over SSH or HTTPS to a real server,
  a real publish, and a container pull.
- **Known gaps.** At Full access a shell command, or any program the agent
  starts, can read a protected file, and so can Octant's own file tools,
  which refuse only provider sign-ins there: redaction stands in the way, by
  decision. On Linux a protected file absent
  when a confined runtime starts is not covered, because Bubblewrap would
  have to create a placeholder in the person's home folder first; a file
  created mid-session is covered from the next launch. Below Full access
  Claude Code's commands run in Claude Code's own sandbox, which the guard
  cannot join; the Project-root rule and the approvals hold them, a command
  that leaves that sandbox asks first, and its file tools are refused by
  Octant's gate. Linux launches are covered by
  tests of the covers they build, not yet by a measured run.

## Broadcast display masking

Broadcast is off by default. No window enables it or offers a switch.
[Account hiding](settings.md#groups-and-pages) continues to work independently.
The [domain policy](../../packages/domain/src/displayMaskingPolicy.ts) and
the opt-in transcript, terminal, diff, file preview, Usage and Settings
renderers use local, deterministic detection.
Detection requires no network, model, telemetry, credential lookup or
persistent state. It may miss sensitive details.

Given one complete display string, `displayMaskSpans` returns no matches
without explicit enablement. When enabled it returns only sorted, disjoint
half-open UTF-16 offsets into the original string. Touching or overlapping
matches become one span. `displayText` substitutes `••••` for each span
in a separate string. Never feed that substitution into prompts, tool
calls, PTY bytes, files, the journal, logs, exports or storage. The secret
guard and its existing redaction rules apply independently.

- Hide a whole field when its owner identifies an account, host, credential
  or billing detail. That covers opaque names, single-label computers, plans,
  payment details and amounts without a currency marker.
- In free text, use the guard's key formats and private-key blocks, the
  credential text rules, assignments, supplied local names and logins, email
  and SSH targets, IP addresses, home folder usernames and common currency
  amounts. Keep the surrounding path. Recognize bare hosts by familiar public
  and local suffixes because many ordinary dotted names are code or filenames.
  A URL or SSH target gives stronger evidence. Ambiguous names can be missed.
- Hide the whole value if a scan exceeds its work limits. These include
  131,072 UTF-16 code units per value, 256 consecutive whitespace characters
  and a bounded number and size of literal searches. Scanning a prefix would
  expose the tail. Off returns immediately even for oversized inputs.
  The policy alone cannot join separate chunks, wrapped terminal cells or
  text split by markup or control codes. Each renderer owns that step.

### Transcript rendering

Only an explicit [transcript scope](../../apps/web/src/transcript/displayMask.ts)
with `enabled: true` opts in. It accepts local identities already available
to the renderer. It has no broker input. With the scope absent or disabled,
the existing renderers receive the original text.

- Project the sent message before highlighting prompt tokens. Join the
  reply's stored fragments before parsing its parts. Withhold a streaming
  assistant body and live reasoning until they settle because a prefix may
  look harmless.
- The [Markdown projection](../../apps/web/src/transcript/maskedMarkdown.ts)
  checks both the original source and the words of a complete parsed part
  before replacing anything. Match across emphasis, strikethrough, link and
  image labels and inline code. Include decoded escapes and entities, folded
  whitespace, fenced code and its language. A short match in the source must
  never expose the rest of a longer one in the displayed text. Combine both
  sets of offsets and hide an uncertain range together.
- Draw the projected tree directly, before syntax highlighting. Parsing
  placeholders as Markdown again could expose a link destination as prose.
  Keep links inert, omit targets and tracker lookups, and use neutral footnote
  identifiers. Reset a sensitive list start to the default number. Use the
  projected words in reasoning and agent previews. Copy on a received agent
  message keeps the masked Markdown source. Literal prompts and tool text
  keep their surrounding syntax.
- Withhold the whole value on a parse failure or over budget. In addition
  to the text policy, cap potential markup characters and line breaks at
  2,048, tree depth at 64 and nodes plus table cell slots at 8,192. These
  limits can hide ordinary text. This covers inline formatting within a
  part. It gives no guarantee across separate messages, disclosures, table
  cells or blocks, or for arbitrary obfuscation or literal markup in code.
- Mask reasoning and tool summaries before deriving previews, including
  closed disclosure bodies kept for Find, titles, accessible names and
  attributes used by CSS. Project kept input and output when displayed.
  Keep record IDs, read permissions and the original records intact.
- Recompute from the original on each change. Never replace the thread
  view, draft or tool data with the display copy. Rewind, retry, history
  and export keep their existing sources and redaction rules.
- In the [terminal session picker](../../apps/web/src/terminalSessions/CreateFromTerminalSessionPicker.tsx)
  and [imported conversation](../../apps/web/src/terminalSessions/ImportedTerminalHistory.tsx),
  project titles, working folders and message text, including hover text,
  the selected session and folded history. Check both folded whitespace
  and Markdown in titles derived from prompts. Withhold titles and entries
  marked as clipped by the reader. The [native session view](../../apps/web/src/checkout/CodeNativeSession.tsx)
  also projects import progress, session IDs and branches. Withhold native
  titles and branches at their length limits and tool names close enough
  to the byte limit that another character might have been clipped. An
  earlier cut without a marker can still escape detection. Keep the original
  session, copy action and the selection passed to the handoff intact.

The [transcript test](../../apps/web/src/folderless/FolderlessTranscript.test.tsx)
uses a key split across stored fragments in a fenced diff. The
[rendering tests](../../apps/web/src/transcript/displayMask.test.tsx)
exercise local detection, split markup, unfinished text and tool records.
The [Chromium check](../../apps/web/src/visualCheck/threadReturn.test-support.ts)
compares the original, masked and restored reply at wide and narrow widths. The
[host retry test](../../apps/server/src/folderless/folderlessThreadService.test.ts) checks
stored content and the prompt the provider receives. These checks cover
specific text paths. A diff in a reply does not establish coverage of a
file editor or a review pane.

### Terminal rendering

The [terminal scope](../../apps/web/src/checkout/terminalDisplayMask.ts) opts in
separately. Project the launch folder and the text the terminal draws. Leave
the PTY stream, parsed buffer, input, selection and scrollback intact.

- Read the cells after the terminal has applied control sequences and cursor
  edits. Join soft wraps before scanning and map UTF-16 matches back to
  whole cells, including wide glyphs and combining marks. Recompute when
  rows change, reflow or return from scrollback. Withhold the line under the
  cursor because an incomplete value can look harmless. Withhold logical
  lines with concealed characters and wraps missing their beginning.
- Keep track of open private-key blocks on the normal and alternate screens
  across line feeds and scope changes. A single write can scroll a header
  out of retention before the next paint. Keep only the delimiter state
  and withhold the screen while the block is open. If the beginning of
  a line has already scrolled away when it ends, this can withhold output
  until a complete closing delimiter or a reset. History that arrived
  without a header may have lost this context. Also withhold the screen
  beyond 131,072 UTF-16 units or two million physical cells.
- The WebGL renderer draws directly from the original buffer. While masking
  is enabled, switch to the DOM renderer and project its rows before paint.
  Withhold output if the renderer cannot apply the projection. Switching
  back restores the original display from the same terminal session. This
  scope covers output. It does not project the Find input or text composed
  by an input method, or change clipboard behavior.

### Diff previews

The [diff scope](../../apps/web/src/checkout/diffDisplayMask.ts) opts in separately
with `enabled: true` and optional local identities. Without it, or when disabled,
the preview shows the original comparison.

- Mask current and previous paths before splitting folder and name. Use the
  same display paths in file lists, titles, accessible names and DOM attributes.
  Keep navigation and actions bound to the original file even when two paths
  look identical.
- Scan each complete side of the available Git comparison before selecting
  hunks, highlighting replacements or virtualizing rows. Keep line breaks
  through multiline matches. Hide shared context on both sides if either
  side identifies it as sensitive. For raw pull request diffs, scan both
  the full patch and each reconstructed side before highlighting. A removed
  delimiter cannot end a multiline match on the added side. Truncated
  evidence may omit context needed for detection.
- Keep the original evidence, paths, line numbers, quoted source and hunk
  identities for review operations. The read-only side-by-side editor compares
  display copies, so changes between two masked values can look identical.
  The existing code block copies the code it displays.

The [unified renderer tests](../../apps/web/src/checkout/UnifiedDiffList.test.tsx)
and [review pane tests](../../apps/web/src/checkout/CodeDiffPane.test.tsx) cover
both layouts, review anchors and unchanged evidence bytes. This scope covers
diff previews only. Editable files, provider checkpoints and separate note
drafts require their own integration.

### File previews and Settings

The [file and Settings scopes](../../apps/web/src/privacy/displayMask.ts)
opt in independently. Both use only the local policy and identities already
available in the renderer. Both leave the account preference, clipboard
policy, host authorization and saved data intact.

- Project filenames in lists, tabs, titles, fallback states and accessible
  names while keeping the original file references for navigation and
  actions. Withhold unfinished text and Markdown previews. Scan the joined
  source before rendering or highlighting and preserve line breaks in
  read-only source. Use a separate read-only editor model for masked host
  files. Suppress Markdown link targets and project HTML source before the
  existing sandbox. Markup can split sensitive text. With file masking on,
  omit the PDF source request and discard any existing drawing and selectable
  layer. Scan extracted PDF text per page, which can miss matches across pages.
  Image pixels, embedded browser content and separate code editors remain
  outside this scope.
- In [structured previews](../../apps/web/src/preview/structuredDisplay.test.tsx),
  wait for the complete authorized read. Scan Word paragraphs in reading
  order and each worksheet or delimited table before virtualizing rows.
  Map matches back to the original paragraphs and cells, including headers,
  lists and nested line breaks. Scan each slide before separating the title,
  body and tables at the original offsets. Scan notes and stored formulas
  separately. Truncation and boundaries between sheets, slides or separate
  fields can hide the context needed for a match.
- Project filenames, origins, notices, worksheet tabs, grid names, cell
  labels and the formula bar, including cached results and errors. Prefix
  masked sheet names with their sheet number. Keep the original selection,
  file identity and version for actions. Quote still rechecks access and
  copies the original selection and attribution to the draft. A display
  change cannot reopen a refused preview. Withhold the preview's source
  editor and Office edit dialog without discarding a pending proposal.
- In the [cloud document reader](../../apps/web/src/cloudDocuments/CloudDocumentReader.tsx),
  show numbered accounts without a reveal control and hide SharePoint
  library IDs. Mask titles, selections,
  text, range coordinates, comparisons and incomplete range fallbacks.
  Keep projected drafts read-only. Hide copy and creation forms and block saves while
  the person cannot review the original values. Restore the drafts only
  within the same authorized binding. Use the original coordinates for
  navigation and the original content for all writes.
- Project profile fields, connected account details, server logins and
  paths, computer names and addresses, cloud rates and MCP variable and
  header values on supported Settings rows. Give computers distinct labels
  by ID within a mounted view so a reordered list and its confirmation
  still identify the same computer. Actions use the original IDs.
  Display projected drafts as read-only and retain the underlying draft
  so blurring a field cannot save its placeholder.
- In the [SSH session sheet](../../apps/web/src/settings/SshHostSessionSheet.tsx),
  use the server number from the registry, including when opening an
  installation or upkeep review. Keep those numbers in the folder binding
  picker. Number Projects separately in the registry and keep their original
  IDs for changes. Hide logins, addresses, computer IDs,
  fingerprints and host messages that can repeat them. Do not allow an
  approval when the person cannot check its target. Keep existing sessions
  bound to their original server and allow disconnection.
- In [Usage history](../../apps/web/src/usage/ProviderUsageHistoryWorkspace.tsx),
  hide costs and savings, including provider shares, chart geometry,
  tooltips, accessible names and table cells that disclose amounts. Sort
  models by tokens instead of spend. Keep the original readings, token
  chart and token shares. Restore the chosen cost source when masking ends.
- Hide costs in [thread usage](../../apps/web/src/usage/UsageThreadMetrics.tsx),
  Thread info, Turn details, the [agent session summary](../../apps/web/src/harness/NativeHarnessSessionCard.tsx),
  expanded turns, [turn diagnostics](../../apps/web/src/usage/TurnDiagnosticsWorkspace.tsx)
  and the [composer context meter](../../apps/web/src/context/ComposerContextMeter.tsx).
  Apply the same rule to open popovers, accessible names and tooltips.
  Keep token counts, timings and cache readings available.
- For [thread](../../apps/web/src/usage/ThreadUsagePanel.tsx) and
  [Project](../../apps/web/src/usage/ProjectSpendCeilingSection.tsx) spend
  ceilings, hide money amounts in summaries, controls and messages. Keep
  a pending dollar amount in memory while masked. Never submit a hidden
  amount or its placeholder. Restore the draft when masking ends.
- Hide the [monthly desktop cap](../../apps/web/src/settings/DesktopSpendCapSettings.tsx),
  spending, [hourly rate](../../apps/web/src/projects/ProjectDesktopRecipeSection.tsx)
  and [start estimate](../../apps/web/src/desktop/DesktopPane.tsx), including
  in an open confirmation. Preserve drafts. Require the person to see the
  amounts before changing the cap, saving a billed recipe, removing a key
  that resubmits its rate or confirming a billed start. Restoring an unfinished
  cap must never submit the previous amount.
- Hide saved and typed item addresses in [secret stores](../../apps/web/src/settings/SecretStoresSettingsSection.tsx),
  [provider keys](../../apps/web/src/providers/ProviderLinkedKeyEditor.tsx)
  and [command bindings](../../apps/web/src/settings/CommandCredentialBindingsSettings.tsx).
  Hide command details, AWS key references, [Google Cloud account details](../../apps/web/src/settings/GoogleCliAccountSettings.tsx)
  and messages that could repeat the original values. Keep pending input
  in memory on the same host without submitting it while hidden.
- In [Thread secrets settings](../../apps/web/src/settings/ThreadSecretsSettings.tsx),
  replace names and labels with stable numbers, hide thread titles and keep
  source and lifetime visible. Close any pending revoke or forget dialog
  and require a fresh choice once the names are visible again.
- In [Network limits](../../apps/web/src/settings/SafeNetworksSettings.tsx),
  hide trusted places, refused addresses, ports, Project names, drafts and
  host errors, including in open menus and accessible names. Keep request
  counts and runtime names visible. Make network settings read-only until
  the person can see the targets again. Restore their drafts and selection.
- In [Usage limits](../../apps/web/src/usage/ProviderUsageLimitsPanel.tsx),
  number accounts and computers consistently across refreshes. Hide names,
  plan details and billing information in the rows, pooled meters, accessible
  labels and notices. Keep quota percentages, reset times and stale status
  visible. Refresh the original account even after its row moves.
- In [remote setup checks](../../apps/web/src/settings/RemoteSetupChecks.tsx),
  show the server number in place of its SSH login and alias. Keep raw IDs
  out of the rendered options. Hide both the entered directory and the one
  returned by the check. Preserve the selection and the original draft when
  switching the display scope. A check must never send the masked text.
- In [Computers & devices](../../apps/web/src/host/ComputersSettings.tsx),
  number paired devices, paired computers, Octant Connect entries, pairing
  requests and found computers apart from each other and from the computers
  on the connections map, since they stand on one page. A computer that is
  both paired and on Octant Connect has one row and one number, which its
  buttons, questions and results use too. Routes keep their numbers when
  their order changes. Mask addresses, the account's email address and the
  drafts that hold them.
- In [cloud document settings](../../apps/web/src/settings/CloudDocumentSettings.tsx),
  mask accounts and library IDs in connection rows and dialogs. Project the
  client, tenant and library drafts as read-only. Keep the public setup
  guides and consent choices visible. Sign-in and disconnect actions use
  the original values and selected connection.
- In the [provider computer picker](../../apps/web/src/settings/ProviderComputerPicker.tsx),
  use the local platform label and number paired computers. Use the same
  number in the selected heading, connection and access notices, and provider
  sign-in prompts. A paired browser managing a single host shows “Paired
  computer”. Changing the display never changes which host receives an action.
- In [access history](../../apps/web/src/host/AccessActivityList.tsx), give
  each device the same number whether it made a change or was changed.
  Number agent grants separately. Use distinct labels for history and the
  independently loaded [change notices](../../apps/web/src/host/ChangeNotices.tsx).
  In each mounted view, keep device, grant, thread and provider numbers
  stable by ID through refresh and reordering. Use display names in the
  notice title, buttons, accessible names and open confirmations. Show a
  generic refusal because a host message can repeat private names.
  [Window notices](../../apps/web/src/host/HostNoticeToasts.tsx) name
  only the actor and target roles. The toast and Review read independently,
  so only Review numbers the actors who can be revoked. Undo, dismissal and
  revocation keep their original targets.
- In [new-device alerts](../../apps/web/src/host/NewDeviceAlerts.tsx), number
  alerts by ID and hide private addresses and key fingerprints. In the
  [browser owner list](../../apps/web/src/host/BrowserOwnerDevicesSection.tsx),
  identify the serving computer by role and each owner by a stable number.
  Use those names for switches and results even when the scope changes
  during an unlock. Keep passkey checks, member IDs and device actions intact.
- For new members, keep the same member number across the
  [alert and confirmation list](../../apps/web/src/host/HubOwnerPanels.tsx),
  the hub roster and its removal dialog. Hide addresses, fingerprints and
  names in action feedback. In [browser owner alerts](../../apps/web/src/host/BrowserOwnerSection.tsx),
  use the same computer numbers for the rows, links and recovery pickers,
  including their hidden values. Open the original computer only on request.
  This covers computer selection only in recovery. The approval details
  and separate owner enrollment checks still need review.
- In [Updates](../../apps/web/src/settings/AppUpdateSettings.tsx), keep the
  same computer number in the paired picker, its hidden selection value,
  [host settings](../../apps/web/src/settings/HostUpdateManagementPanel.tsx)
  and [fleet review and progress](../../apps/web/src/settings/FleetUpdateDialog.tsx).
  Give other fleet machines separate numbers. Identify the local or serving
  computer by its role. Keep private names and IDs out of accessible labels
  and description references, including while loading and after a failure.
  Scan version summaries, provider labels, offered notes and history. Keep
  step states and fixed skip reasons visible, including when only provider
  CLIs update. If Octant could not check for updates, show that fixed
  explanation without inferring that the computer is offline. A note with
  extra host text is private. Hide free-form errors and
  progress details in full because they can repeat a different SSH alias.
  Selection, confirmation, retry and rollback use the original IDs, versions
  and requests. This scope leaves editable schedule and pin drafts and
  bundled release notes unchanged.
- In [MCP sign-in](../../apps/web/src/extensions/McpServerSignInControl.tsx),
  mask issuer addresses, account identifiers, requested scopes, codes and
  client or redirect drafts. Keep private sign-in links out of the DOM.
  Explicit open and copy actions use the original values. Hide host failure
  details and discovered server commands. Number private servers within each
  view, including accessible labels. In Installed, use the same number in
  the connection row, package, component and uninstall confirmation, even
  if the two lists arrive in different orders. Public catalog instructions
  and published setup addresses remain visible.
- In [GitLab connection settings](../../apps/web/src/settings/GitLabConnectionSettings.tsx),
  give each address a stable server number, including in the Copy button's
  accessible name. Mask the entire sign-in command and status sentence,
  which can name a login or another API host. Show a generic error on failure.
  Keep the connection state and encryption warning visible, and copy the
  original command for the selected address. These rules also cover rows
  that stay mounted while Manage is closed.

The [scope tests](../../apps/web/src/privacy/displayMask.test.tsx) check
source bytes, split matches and profile drafts. The
[server tests](../../apps/web/src/settings/ServerProjectsSettings.test.tsx)
check machine identity through refresh and confirmation. The
[Chromium check](../../apps/web/src/visualCheck/displayMasking.test-support.ts)
switches masking on and off in mounted terminal, import, Usage history,
Limits, SSH and remote setup views at narrow and wide widths. This is partial
coverage. Other pages, dialogs and surfaces still need review before any
window offers Broadcast.

### Desktop notifications, titles and menu bar

The [desktop display scope](../../apps/desktop/src/desktopDisplayMask.ts)
is off. Only the main process chooses the native scope. An IPC message, a
page or a fleet record cannot turn it on or supply identity matches.

- For a [native banner](../../apps/desktop/src/attentionNotifications.ts),
  mask the complete thread title and detail before shortening either one.
  Combine matches from original and folded whitespace before masking. Keep
  the reason, sound, badge count and click destination. A foreground
  [notice](../../apps/web/src/notifications/AttentionNotices.tsx) takes its
  own optional display scope. Open thread still receives the original item.
- Project each [menu bar](../../apps/desktop/src/menuBar.ts) thread and
  Project name before clipping. The menu and its change signature use
  display copies. The original roster, thread IDs, offer windows and
  transitions to Done stay intact.
- Keep the native product title in local, Project, paired and Nightly
  windows and the Present title in an audience window. Give a remote
  server window the generic title Octant. Prevent
  later page titles, including those derived from file URLs, from replacing
  these titles. Do not change page content or the server's routing name.

These scopes cover new presentations. They do not remove old system
notifications, mask browser pages or enable Broadcast in a running window.

### Proposed host matching for known values

Keep the broker, OAuth, active thread and secret MCP values in their owning
host process. Use only forms already available there, including the plain,
URL, JSON, hex and aligned base64 forms produced by
[`secretForms`](../../apps/server/src/process/secretRedaction.ts). Treat
encodings as sensitive too. Do not fetch credentials to populate a list,
extend their lifetime, or give clients a dictionary, fingerprints or keys.

Match as part of an existing authorized read on the owning host, after
ordinary redaction. Never offer a client an endpoint to test guesses against
host secrets. There are two possible results.

- For host-owned text, use `maskedHostDisplayText` and return only that
  display copy. The [host test](../../apps/server/src/process/displayMaskingPolicy.test.ts)
  exercises the pure projection with synthetic issued values. Returning the
  original alongside offsets would deliver readable credentials.
- For an exact value the client already holds and the host can independently
  identify, return only `hostDisplayMaskSpans` offsets. Union them with local
  matches against the same original before substituting. Never apply offsets
  to a transformed, truncated or newer string.

Bind the result to the authorized client, resource, field, revision and
current lifetime of the known forms. Invalidate on edits, grant changes,
disconnect and mode changes. Withhold the affected text before first paint
and on missing, malformed, stale or failed results. Disabling the mode
restores only what the ordinary read permits. No transport, additional
credential access or matching against live host state is enabled here.

### Proposed integration on other surfaces

Extend this display boundary to the remaining drawing surfaces. Scan a
complete file before clipping, highlighting or virtualizing lines. Preserve model offsets, file bytes and edit operations. For a terminal,
match logical text after control sequences and cursor updates, map matches
back to cells across wraps and scrollback, and cover WebGL and fallback
painting. Keep PTY bytes unchanged. A DOM overlay cannot cover those cells.

Extend field classification to remaining Settings, account, machine, server
and billing values. Derive secondary views such as search hits and turn previews
from safe display values in the process that draws them. Coordinate all
windows and desktop display scopes before showing an enabled
indicator, including on restart. Explain that detection may miss details.
These surfaces and controls require separate integration and verification.

### Open product choices

The rendering scopes settle no general clipboard, selection, quoting or reveal
policy. The existing account reveal action remains independent. Browser
content, images and attachments, client coverage, manual or automatic
activation, and the final placeholder or blur treatment remain open.
Changing what agents, providers or tools receive would require a separate
decision outside display masking.
