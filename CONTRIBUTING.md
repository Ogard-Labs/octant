# Contributing to Octant

Thanks for your interest. You are welcome to fix bugs, send improvements and
ask for features. Octant is an opinionated agent development environment, so
the maintainers reserve the right to decline and close any issue or pull
request without giving a reason. The notes below explain how to get a change
from idea to merged with the least friction.

## Set up

Requirements: an Apple Silicon Mac or a Linux x64 or ARM64 computer, Bun (the
exact version is pinned by `packageManager` in `package.json`), and Node 26 only
if you want to run the Node SQLite portability smoke.

```sh
git clone https://github.com/Ogard-Labs/octant.git
cd octant
bun install --frozen-lockfile
```

## Run

- `bun run dev` — hot-reloading desktop loop (Vite renderer + Electron; the
  shell spawns the server from source, so server edits need an app relaunch).
- `bun run dev:web:watch` — rebuild the web app and Canvas for a packaged
  [Nightly worktree preview](docs/design/nightly-app.md#preview-a-worktree-frontend).
  For one build use `bun run build:web:worktree`. In macOS or Linux Nightly
  on its own data choose **View → Preview Worktree Frontend…**. Check the
  folder and host before trusting the build and the edits you reload.
  **New build ready** means you can choose **Reload Worktree Frontend**.
  Save edits and copy drafts before leaving. **Restore Bundled UI** also
  works from the native View menu if the preview stops responding.
- The component gallery, a page that draws the shared controls and the
  design tokens with the shipped stylesheets and no host, is served by the
  same Vite renderer in development only: with `bun run dev` running, open
  `http://localhost:5173/component-gallery.html` (the renderer port is
  `OCTANT_DEV_WEB_PORT`), or run `bun run --cwd apps/web dev` and open the same
  path on the port it prints. The production build does not include it.
- `bun --cwd packages/cli src/bin.ts server run` and, in another terminal,
  `bun --cwd packages/cli src/bin.ts web` — headless host plus browser client.
- `bun run build && bun run package:desktop` — unsigned `out/Octant.app`.

Use `OCTANT_DATA_DIR=/absolute/disposable/path` when experimenting so you do
not touch your real data directory. `bun run smoke:packaged-desktop` is the
local unsigned developer-package smoke: it uses a clean `OCTANT_DATA_DIR`,
records the smoked commit, and is not the signed technical-preview release
gate.

After a worktree build, `bun run smoke:worktree-frontend --check-fixture`
verifies the disposable fixture without launching an app. For native checks
use a locally packaged Nightly in `out/` with port 13774 free. On Apple
Silicon, `bun run smoke:worktree-frontend` uses existing Cua Accessibility
and Screen Recording permissions. On a disposable Linux desktop, run
`bun run smoke:worktree-frontend:linux` in a terminal with a Cua operator
to check the native windows and enter the displayed receipts. Both paths
use a private profile and a synthetic loopback provider. Check the same
streaming attempt before and after manual reload and restore, source loss,
missing readiness, crash, stall, a second Project window and bundled
relaunch. The exercise also stops its own disposable host after the turn
finishes, checks that the preview reconnects, cancels quit with a review
draft, then quits during an unready reload. Keep packaged evidence separate
from the fixture and host tests.

A rendered check that needs a thread that already holds a finished turn with a
Canvas in it (an inline Canvas card, a prototype's **Run** button in the
transcript) does not need a paid model turn. `bun run seed:canvas-fixtures
--data-dir /absolute/scratch/path` writes a memory Project and one text thread per
fixture (a document, a static design, and a running design at document size and
at phone size), each with a settled turn and the Canvas that turn left, through
the host's own services and journal and without contacting a provider. It
refuses a relative path, a real data directory, and any directory that is not
empty or one it seeded earlier. Start a host on the directory with
`OCTANT_DATA_DIR=/absolute/scratch/path bun --cwd packages/cli src/bin.ts
server run`. A document or static design is drawn inline in its thread; a
running design is a row that you expand in the thread and then start with
**Run**, because an agent cannot place a design that runs script inline.

## Check your work

| Command             | What it does                                                      |
| ------------------- | ----------------------------------------------------------------- |
| `bun run fmt`       | Format with oxfmt (`bun run fmt:check` in CI)                     |
| `bun run lint`      | oxlint, including unused disable directives                       |
| `bun run typecheck` | `tsc` across all workspaces                                       |
| `bun run test`      | Vitest across all workspaces                                      |
| `bun run verify`    | The full chain CI runs: wiring, fmt, lint, typecheck, test, build |

Choose checks by the affected surface and run `git diff --check`. Existing
coverage counts when it proves the behavior. Use the appropriate test host
and rely on required hosted CI for the rest of the integration suite.

| Changed surface                                                          | Minimum additional verification                                                                                |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Documentation only                                                       | Formatter, link/path and consistency checks                                                                    |
| Configuration                                                            | Relevant configuration validation and affected runtime/build checks                                            |
| Contracts                                                                | Focused contract tests and typecheck every consuming package                                                   |
| Domain policy                                                            | Focused red/green policy tests and affected consumers                                                          |
| Server, API, or persistence                                              | Route registration, auth/permission negatives, response/event shape, migrations/replay, and client integration |
| Provider                                                                 | Provider-sdk conformance plus real-provider smoke when credentials or runtime exist                            |
| Web UI                                                                   | Closest component/integration test for changed behavior plus rendered QA at relevant viewport/state boundaries |
| Desktop/native lifecycle, sandbox, Keychain, terminal, IPC               | Desktop tests plus native-process or packaged-app smoke                                                        |
| Broad integration, shared infrastructure, or uncertain dependency impact | `bun run verify` in the appropriate test environment                                                           |

A changed look is proven by before and after pictures, never by a test that
reads a stylesheet as text.

To measure the host portion of switching checkout threads, run the following
with a disposable output directory. Set `OCTANT_SCALE_SMALL=1` to compare
120 threads with the default 6,000. Use a different output directory for
each run. The report times alternating reads of a live thread and a long
conversation, including the last 30 items. It records the local window and
paired session separately. Local switches include opening the thread through
the shell to bind its Project. The paired session already has access. Both
use in-process routes, excluding network latency and painting. Build the
server once to measure process startup and idle usage on an empty profile
and copies of the seeded store.

```sh
output="$(mktemp -d)"
OCTANT_SCALE_BENCHMARK=1 OCTANT_SCALE_BENCHMARK_OUT="$output" \
  bun run --cwd apps/server test:evidence src/scale/threadLists.benchmark.test.ts
cat "$output/scale-benchmark.json"
bun run --cwd apps/server build
bun scripts/benchmark-server-start.ts 5 --idle
bun scripts/benchmark-server-start.ts 5 --idle --data-folder "$output/data"
bun scripts/benchmark-server-start.ts 5 --primed --idle --data-folder "$output/data"
```

To run the opt-in comparison harness and emit one redacted JSON and Markdown
report into a disposable directory outside the repository (explicitly naming
any omitted phases on partial runs), use:

```sh
output="$(mktemp -d)"
bun scripts/benchmark-workspace-evidence.ts --out "$output" --size small --runs 3
# Full 120- vs 6,000-thread and primed idle comparison:
bun scripts/benchmark-workspace-evidence.ts --out "$output" --size both --runs 5 --primed
```

The comparison builds the web app and server. Use a machine with Playwright's
Chromium installed or set `OCTANT_BROWSER_EXECUTABLE` to Chromium's absolute
path. Use `--skip-browser` to omit the rendered series. To regenerate a report,
pass `--report-only` with the exact capture directory as `--out`. Keep
machine-specific outputs and disposable databases out of Git.

The scale test reports local and simulated paired host reads separately. For
the rendered series it serves the built app and the live machine-change stream
from the same in-process host over a local loopback listener, pins the two checkout
targets used by the host reads, skips setup and clicks those rows alternately
in Chromium. It discards one warmup pair per phase and records nine pairs in
each store's `scale-benchmark.json`. Timing starts at `thread-open-requested`
and ends at `thread-switch-ready` after paint, when the requested pane has both
a visible transcript and a usable composer. The idle series sends no new
replies. The streaming series triggers a scripted burst on every open and
confirms that live change notices reach Chromium and trigger navigation
refreshes. The report rejects a streaming sample unless the host started the
burst between the request and the usable pane, and flags missing live-feed
delivery. To include these series in the standalone scale command above, build
`apps/web` first and set `OCTANT_SCALE_RENDERER=1`.

The paired simulation runs one and three clients through the shared refresh
scheduler and navigation readers. Each profile excludes the initial load and
records 31 seconds each of visible, covered (visible but unfocused), hidden
and streaming activity, plus restore, six switches and a same-session
reconnect. The sidebar and To-dos keep their 15 and 30 second intervals; each
To-dos refresh shares checkout navigation with the sidebar and also reads
`/api/projects/bootstrap`, counted separately as Projects reads. Request counts
and response body bytes are per client. CPU and sampled RSS cover the whole
loopback process, including its HTTP fixture. These results exclude network
latency, signed desktop startup and sleep or wake.

Readiness runs from process launch to storage reporting ready. On the last
cached empty start or the last seeded start, `--idle` allows five seconds
to settle, then measures host CPU as a percentage of one core and resident
memory at both ends of 30 seconds without client traffic. This early window
includes startup maintenance. With `--primed` the host first opens the same
disposable copy twice to recover interrupted turns and populate caches. The
last measured start also reports `sustainedIdleHost` for the next two minutes
without traffic. No provider or personal store is needed. The [maintenance job](.github/workflows/maintenance.yml)
keeps these results as evidence. The web test for `usePairedComputerReads`
separately counts sidebar and Inbox requests during a simulated minute with
three computers, both visible and hidden.

To measure checkout history reads against a temporary store with all migrations,
run the opt-in evidence benchmark from the repository root:

```sh
OCTANT_RUN_CODE_HISTORY_BENCHMARK=1 bun run --cwd apps/server test:evidence -- src/checkout/codeOperationHistory.benchmark.test.ts
```

It compares advancing reads with unchanged reads through another store on the
same journal at 1,000, 10,000 and 90,000 frames. It also checks that previously
returned snapshots do not change. Timings include the journal head query,
decoding and bookkeeping as well as array copying; they do not isolate the
copy's cost or set a machine-dependent timing threshold. The benchmark creates
and removes only its own temporary databases and does not read application data.

A web UI test that passes locally but fails now and then in CI usually reads
state that an async render has not produced yet. To make such reads fail far
more often, run the web DOM tests from `apps/web` with
`OCTANT_TEST_ASYNC_STRESS=1 bun run test [file]`. It removes the short wait
after each user-event action; `waitFor` and `findBy*` are unaffected and are
the fix. The stress mode is a local diagnostic, not a CI gate: a pass does not
prove a test is race-free.

Run real-provider smokes when the issue's outcome or affected provider boundary
requires them and credentials are available. If a required smoke is unavailable,
record the exact blocker; synthetic checks do not replace that acceptance.
Once applicable checks pass, proceed to delivery under the
[issue closeout policy](AGENTS.md#issue-closeout).

To exercise Tools off with an installed local Ollama model that returns plain
text without thinking frames, export
`OCTANT_OLLAMA_MODEL` to its exact tagged name and run the following from
the repository root. The smoke uses the loopback service on port 11434 and
a temporary Octant data directory. It sends two prompts across a host restart
and checks that retrying the first send does not generate another response.

```sh
OCTANT_OLLAMA_TOOLS_OFF_SMOKE=1 bun run --cwd apps/server test:evidence -- src/folderless/toolsOffOllamaSmoke.integration.test.ts
```

## Branches and pull requests

- Follow the [delivery rules](AGENTS.md#delivery-and-completion). Use a feature
  or fix branch targeting `main`. Reuse the PR for the same outcome and batch
  related fixes before pushing. CI must pass on the exact head being merged.
- Behavior changes come with tests (see below). A visual change comes with
  pictures; add a test only for an outcome that can break unseen, such as
  contrast, focus or cut text. Documentation changes to
  `docs/` or this file are welcome on their own. The VitePress user guide lives
  in [octant-site/docs](https://github.com/Ogard-Labs/octant-site/tree/main/docs).
  Link a companion guide PR in both descriptions when behavior changes need
  user documentation; otherwise explain why no guide update is needed.
- Describe what changed, why, and how you verified it. Link the issue if
  there is one.
- The maintainers review and merge; expect questions rather than silent
  rewrites.

## Commit messages

Use conventional commits: `type(scope): summary` in the imperative mood.
Common types are `feat`, `fix`, `refactor`, `test`, `docs`, `chore`. Scope is
optional and usually the app or package (`server`, `web`, `code`, `desktop`).
Examples:

```
feat(code): let users answer agent-initiated approvals from the thread view
fix(server): make provider turn timeouts idle-based
docs: consolidate repository documentation
```

## Design changes

Start from the [current design index](docs/design/README.md). Architecture owns
system boundaries, Workspace owns navigation and interaction, and DESIGN.md
owns presentation. Update the owning specification in place alongside an
approved implementation change, and reconcile any conflicting summaries.
A clear maintainer request to change the design authorizes
the corresponding specification update. Ask about unresolved consequential scope,
not merely because an old document says something different.

Review the resulting specification and behavior together. Link useful tests or
rendered evidence in the PR, and distinguish approved design from unfinished
implementation. See [AGENTS.md](AGENTS.md) for authority and delivery rules.

### What a rule about the look holds

- It says the outcome a person notices, not the form that gives it, in one
  sentence and one reason.
- Apart from the [floors](DESIGN.md#floors), it says "at most" and never "at
  least" about a screen. Only what the person needs in order to allow, trust or
  not lose something may be demanded.
- It holds no pixel value, exact word or list of parts, unless the maintainer
  decided that value, word or list. Numbers live in the tokens.
- It holds no history. A tradeoff takes at most two sentences, and the rest
  belongs in the PR.
- It is new only when the maintainer decides it or three screens need the same
  answer, and then it replaces an old one.

A fault that is fixed leaves a test or a commit message. It does not leave a rule.

A test holds an outcome, measured on the drawn screen or the computed style. No
test reads a stylesheet as text, or pins a pixel, a class or a full sentence. The
exception is a sentence that is a promise: what an agent may do, what is deleted,
what is sent. A test may read a stylesheet for [what it costs](DESIGN.md#enforcement),
never for how it looks. What [always stays](DESIGN.md#what-binds) may have a test of
the wish itself. What is only [decided](DESIGN.md#decided) needs none, and where one
exists the design round that replaces the wish changes it with the screen.

### Design rounds

A design round is how the app gets a new look: whole screens at a time, drawn
before they are built.

1. The maintainer names the screens. The scope is the whole set, with what stands
   beside them.
2. Each screen has a brief: its question, its main action, and what must be
   answered at a glance. A brief guides one round and binds nobody after it.
3. Two or three versions are drawn with the same example data, in dark and light,
   and shown beside today's. At least one ignores today's layout. A version may
   replace anything that is decided. It names what it replaces and what is won.
   What always stays, the floors and what an agent may do hold in every version.
4. A round may also propose another framework, library or way of drawing, or a
   rewrite. It says what that costs, what it replaces, and what was measured:
   speed, size and memory.
5. Nothing is built before the maintainer has chosen.
6. The first round also settles the look itself: type, icons, tones, spacing and
   motion, drawn on the main window. The values in
   [Foundations](DESIGN.md#foundations) are free in that round. The chosen version
   is kept as a picture in the repository, the main window in
   [dark](docs/design/pictures/main-window-dark.webp) and
   [light](docs/design/pictures/main-window-light.webp), and a later screen is
   finished when it can stand beside it.
7. While the chosen version is built, tests of the old form are changed or removed
   in the round's own PR. A larger size budget needs the maintainer's yes before
   the work starts. The tests of what always stays, of the floors, and of
   authority and data always hold.
8. The PR that lands it holds the new screen, the outcome as a rule, the old form
   tests removed and the old descriptions deleted. One guide PR covers the round.
9. The screens are scored before and after by someone who is not told which is
   which.

A score never drops a remark because a document describes the screen. A remark
against a principle or a floor is a fault. A remark against what is decided goes
to the maintainer as a choice, with a picture. The rest is judged on the screen.

## Coding principles

- Decide the outcome and acceptance criteria first, then make the smallest
  complete change that meets them.
- Prefer, in order: existing behavior, an existing project pattern, the
  standard library or platform, an installed dependency, new code. Add a
  dependency only when nothing already present reasonably does the job.
- Straightforward control flow and explicit names beat cleverness. Do not add
  abstractions, config knobs, or extension points for hypothetical futures.
- Fix bugs at the narrowest boundary that covers the root cause and its
  callers. Report significant unrelated findings without starting other work.
- Respect the architecture: apps consume packages, contracts stay
  schema-only, domain logic stays pure, provider-specific payloads stop at
  adapters, and authority checks happen on the server before side effects.
- Keep local-first and privacy defaults: no telemetry, no new external calls,
  and no credential exposure unless the change explicitly requires and
  documents it. Keep host-initiated update checks and provider downloads
  within the [traffic inventory](docs/design/host-protocol.md#local-first-traffic-inventory).
- New identifiers, env vars, and storage use `@octant/*`, `OCTANT_*`, and
  Octant naming.

### Code style and semantics

Use `oxfmt` for formatting and `oxlint` for linting. Limit formatting to changed
files. `bun run style:check` enforces the baseline in `scripts/code-style-baseline.json`.

- TypeScript uses `strict`, `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess`.
  Narrow with `as` only when the type is known but invisible to the compiler.
  Keep `any`, non-null `!`, `as unknown as` and tracker IDs out of shipped code.
  Name an access level with `accessLevelName`, never with a local string.
- Use `readonly` and `ReadonlyArray<T>` at boundaries and `#private` for class
  state. Keep mutation inside the function that owns the value.
- Compare branded IDs such as `ThreadId` and `WindowId` with
  `String(a) === String(b)` when cross-type comparison is necessary.
- Return a discriminated union for expected failures so callers handle refused,
  failed and truncated cases. Throw only for broken invariants.
- Name things for their product meaning. Explain surprising rules in comments.
  Describe observable behavior in test titles.

### Repository ownership

| Surface                   | Owns                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `apps/desktop`            | Electron lifecycle, native windows, Keychain, macOS sandbox helpers, packaging                                |
| `apps/server`             | Authoritative command/event control plane, providers, tools, Git, terminals, remote                           |
| `apps/web`                | Shared React renderer for desktop and authenticated remote clients                                            |
| `apps/mobile`             | Expo remote-control client                                                                                    |
| `Ogard-Labs/octant-site`  | External VitePress user guide in `docs/`. independent build and publication                                   |
| `apps/share`              | Self-hostable public Canvas share service (reference implementation users deploy themselves)                  |
| `apps/connect`            | Self-hosted sign-in, computer list, relay, optional profile and thread settings sync, and phone notifications |
| `packages/contracts`      | Schemas, commands, events, RPC, and versioned wire contracts. no runtime logic                                |
| `packages/domain`         | Pure policies and transitions. no Electron, React, database, filesystem, network, or I/O                      |
| `packages/provider-sdk`   | Driver interfaces, normalized runtime events, discovery, and conformance harness                              |
| `packages/push-sender`    | Sending to Apple's and Google's push services. shared by the server and Octant Connect                        |
| `packages/client-runtime` | Authenticated transport, reconnect/replay, and query synchronization                                          |
| `packages/host-runtime`   | Host identity, paths, ownership, service and artifact lifecycle                                               |
| `packages/plugin-host`    | Manifests, normalized components, trust types, and pure effective-activation policy                           |
| `packages/theme`          | Semantic theme schema, built-ins, importer, and editor/terminal projections                                   |
| `packages/cli`            | `octant` server and browser launcher                                                                          |
| `scripts`                 | Dev loop, packaging, smokes, and repository checks                                                            |

## Testing and closeout

[AGENTS.md](AGENTS.md#testing-and-verification) owns the verification rules and
[issue closeout conditions](AGENTS.md#issue-closeout). The PR should map the
changed acceptance criteria to evidence and name remaining blockers. Existing
coverage is sufficient when it proves the behavior; do not add duplicate tests
or repeat unaffected checks simply for another handoff.

Update Linear only for requested tracker work or closeout. An implementation
issue normally closes after merge and applicable acceptance checks. Honor an
explicit delivery target and keep outstanding native, provider or human
checks visible.

## Releases

GitHub Actions builds three rings. Apple Silicon (`darwin-arm64`) builds use
Developer ID signing and notarization. Linux x64 and ARM64 ship an AppImage that
is not code-signed, and Preview and Stable also ship a `.deb`. Windows x64 ships
a signed per-user installer. Every ring also publishes the headless builds.
In-app updates require a signed feed and a writable, supported installation.
See [release engineering](docs/design/release-engineering.md) for the platform
matrix and the feed names accepted by earlier versions.

- **Nightly** — `.github/workflows/release-nightly.yml` (`Release (nightly)`)
  builds `main` on a schedule. The signed feeds under `<base>/preview/` are
  `darwin-arm64.octant-nightly.json`, `linux-x64.octant-nightly.json`,
  `linux-arm64.octant-nightly.json` and `win32-x64.octant-nightly.json`. Older
  bare filenames stay reserved for earlier installations. After publication the
  scheduled job checks which older Nightlies can expire. Pin a long-lived download by naming its tag
  in release notes. Run `bun scripts/retain-nightlies.ts` to inspect the plan.
  After a failed night, build `main` as it is with
  `gh workflow run 'Release (nightly)'`. Roll a bad Nightly forward with
  `gh workflow run 'Release (nightly)' -f rollback_ref=<tag>`.
- **Preview** — `.github/workflows/release-preview.yml` (`Release (preview)`)
  is started by hand. It builds the ref you pick as Octant on the `candidate`
  ring, which Octant offers as its Preview channel:
  `gh workflow run 'Release (preview)' --ref <branch>`. It never runs on a
  schedule.
- **Stable** — `.github/workflows/release-stable.yml` runs on a
  `vMAJOR.MINOR.PATCH` tag and publishes under `<base>/stable/` for the same
  matrix. The `stable` environment requires an approval, so pushing the tag
  proposes the release and a maintainer approves it before anything is signed.

Cutting a stable release is two steps: set
`DESKTOP_PACKAGE_IDENTITY.version` in `scripts/package-desktop.ts` to the
version you are releasing, then push the matching tag. The workflow refuses a
tag that disagrees with that constant, because an app that announces one
version while the feed offers another makes every install compare the wrong
pair. After the release, bump the constant to the next version you are working
toward; previews are prereleases of it.

### Publishing the feed

The workflows publish signed feed files to GitHub, not to a server of ours.
Each ring has one fixed mailbox release, tagged `feed-preview`,
`feed-candidate` or `feed-stable`: a prerelease that holds only that ring's
feed JSON files and never a build. `scripts/publish-update-feed.sh` creates it
on first use and uploads with the job's own `GITHUB_TOKEN` (`contents: write`).
A file is never replaced in place: the new bytes go up under a temporary name,
are checked for size, and only then does the old asset give way and the
temporary one take its name, so a failed upload leaves the live file serving
and a rerun is safe. Each matrix job writes distinct file names, so a swap never
touches another job's. The `feed-*` tags do not start
with `v`, so neither the stable-tag trigger nor a protection rule on `v*` tags
applies to them.

The app still asks `https://octant.sh/updates/<ring>/<file>`. One redirect on
octant.sh sends that on to the mailbox:

```
/updates/<ring>/<file>  ->  https://github.com/Ogard-Labs/octant/releases/download/feed-<ring>/<file>   (302)
```

The app follows redirects across hosts and trusts the signature inside the
file, never the host that served it, so GitHub being in the path lowers no bar.
Replacing a file takes it offline for a moment, which a check reports as
unreachable and retries on its next schedule. The public feed is therefore as
available as the repository is.

Credentials — the Developer ID certificate, the notary key, and the Ed25519
feed signing keys — are environment secrets, never repository secrets, so a
workflow on a side branch cannot read them. Linux matrix rows may dry-run the feed path without that key; darwin-arm64
still requires it. `scripts/setup-release-credentials.sh` walks a maintainer
through creating and installing all of them; run it once, and again when a key
is rotated.

## AI-assisted contributions

Using AI tools to write or review code is fine. You remain the author: read
and understand every line you submit, run the checks yourself, and be ready to
explain the change in review. PRs that the contributor cannot explain will be
sent back.

## Bugs and ideas

Open a GitHub issue. For bugs, include the app version or commit, macOS
version, the provider involved, exact steps, and what you expected versus what
happened. Do not include credentials, tokens, or private paths. For
vulnerabilities, follow [SECURITY.md](SECURITY.md) instead of filing a public
issue.
