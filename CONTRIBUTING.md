# Contributing to Octant

Thanks for your interest. Octant is a small, opinionated project; the notes
below explain how to get a change from idea to merged with the least friction.

## Set up

Requirements: an Apple Silicon Mac, Bun (the exact version is pinned by
`packageManager` in `package.json`), and Node 26 only if you want to run the
Node SQLite portability smoke.

```sh
git clone https://github.com/Ogard-Labs/octant.git
cd octant
bun install --frozen-lockfile
```

## Run

- `bun run dev` — hot-reloading desktop loop (Vite renderer + Electron; the
  shell spawns the server from source, so server edits need an app relaunch).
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

A rendered check that needs a thread that already holds a finished turn with a
Canvas in it (an inline Canvas card, a prototype's **Run** button in the
transcript) does not need a paid model turn. `bun run seed:canvas-fixtures
--data-dir /absolute/scratch/path` writes a Chat Project and one Chat thread per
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

Use the [verification policy](AGENTS.md#testing-and-verification) to select
checks. Bounded changes use focused local checks and required hosted CI; broad
integration or uncertain dependency impact needs full local `bun run verify`.
Always run `git diff --check`. Existing tests may supply the required coverage;
adding tests is justified by an uncovered behavior or concrete risk.

To measure Code history reads against a temporary store with all migrations,
run the opt-in evidence benchmark from the repository root:

```sh
OCTANT_RUN_CODE_HISTORY_BENCHMARK=1 bun run --cwd apps/server test:evidence -- src/code/codeOperationHistory.benchmark.test.ts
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

## Branches and pull requests

- `main` is the only long-lived branch. Work on a feature branch
  (`feature/<short-topic>` or `fix/<short-topic>`). A standalone or bottom PR
  targets `main`; a dependent child PR may target the immediately preceding
  feature branch.
- Before opening a branch or PR, search the open PRs and branch ancestry for the
  same task or user-visible outcome. Continue an existing PR for follow-up work
  that belongs to it instead of creating a sibling PR.
- Keep PRs focused on one outcome. Split unrelated changes.
- One issue gets one branch and one PR; slices are commits, not PRs. Push work
  in progress without opening a PR and open it once it is ready. Draft PRs run
  no CI; marking one ready for review starts the run. Use a native GitHub stack
  only when a maintainer asks for one or one PR would exceed about 1,500 changed
  lines outside tests and generated files: link the parent and child PRs, record
  their order, keep the stack linear with at most one child per layer, and
  queue it from the lowest eligible PR. Stack layers whose base is not `main`
  skip the advisory macOS and Windows jobs in the `CI` workflow. Use separate `main` PRs for
  independent work. The full rules are in
  [AGENTS.md](AGENTS.md#delivery-and-completion).
- Agent commits, cloud or local, carry a session trailer; see
  [AGENTS.md](AGENTS.md#delivery-and-completion) for the format.
- CI must be green on the exact head being merged. If `main` has moved, a
  standalone PR may rebase or merge `main`. A native stacked PR must
  cascading-rebase onto the new `main` (`Rebase stack`, or `gh stack rebase`
  then `gh stack push`); do not merge `main` into a stack layer. This explicit
  stack operation is the exception to the ordinary no-rewrite rule; do not rebase
  unrelated or shared work.
- Behavior changes come with tests (see below). Documentation changes to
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

## Coding principles

- Decide the outcome and acceptance criteria first, then make the smallest
  complete change that meets them.
- Prefer, in order: existing behavior, an existing project pattern, the
  standard library or platform, an installed dependency, new code. Add a
  dependency only when nothing already present reasonably does the job.
- Straightforward control flow and explicit names beat cleverness. Do not add
  abstractions, config knobs, or extension points for hypothetical futures.
- Fix bugs at the narrowest boundary that covers the root cause and its
  callers. Do not turn a fix into a rewrite; leave unrelated cleanup for a
  separate PR.
- Respect the architecture: apps consume packages, contracts stay
  schema-only, domain logic stays pure, provider-specific payloads stop at
  adapters, and authority checks happen on the server before side effects.
- Keep local-first and privacy defaults: no telemetry, no new external calls,
  and no credential exposure unless the change explicitly requires and
  documents it. Host-initiated update checks and marketplace fetches already
  exist; do not widen what they send.
- New identifiers, env vars, and storage use `@octant/*`, `OCTANT_*`, and
  Octant naming.

## Testing and closeout

[AGENTS.md](AGENTS.md#testing-and-verification) owns the verification rules and
[issue closeout conditions](AGENTS.md#issue-closeout). The PR should map the
changed acceptance criteria to evidence and name remaining blockers. Existing
coverage is sufficient when it proves the behavior; do not add duplicate tests
or repeat unaffected checks simply for another handoff.

Keep the Linear description's current summary consistent with its status. An
implementation issue normally closes after merge and its applicable acceptance
checks; an explicit different delivery target is honored. Preserve required
native/provider/human checks. Fix what you find while working (review findings,
small gaps, flaky tests) immediately — on the same branch, or on an immediate
separate fix PR with no Linear issue when unrelated — rather than filing it; see
[AGENTS.md](AGENTS.md#implementation-discipline).

## Releases

GitHub Actions builds three rings. Apple Silicon (`darwin-arm64`) builds use
Developer ID signing and notarization. Linux x64 ships an unsigned AppImage.
In-app updates require a signed feed and a writable, supported installation.
See [release engineering](docs/design/release-engineering.md) for the platform
matrix and the feed names accepted by earlier versions.

- **Nightly** — `.github/workflows/release-nightly.yml` (`Release (nightly)`)
  builds `main` on a schedule. The signed feeds under `<base>/preview/` are
  `darwin-arm64.octant-nightly.json`, `linux-x64.octant-nightly.json` and
  `win32-x64.octant-nightly.json`. Older bare filenames stay reserved for
  earlier installations. After publication the scheduled job checks which
  older Nightlies can expire. Pin a long-lived download by naming its tag
  in release notes. Run `bun scripts/retain-nightlies.ts` to inspect the plan.
  Roll a bad Nightly forward with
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
