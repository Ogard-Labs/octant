<p align="center">
  <a href="https://octant.sh">
    <img src="apps/web/public/icon.png" alt="Octant logo" width="120" />
  </a>
</p>

<h1 align="center">Octant</h1>

<p align="center">
  <a href="https://octant.sh">octant.sh</a> ·
  <a href="https://octant.sh/docs/">User guide</a> ·
  <a href="https://github.com/Ogard-Labs/octant/releases">Releases</a>
</p>

Octant is a privacy-first agent development environment (ADE) for macOS, Linux
and Windows, built in Norway. Run Claude Code, Codex, Mistral Vibe, OpenCode,
Google Antigravity and others on your own computer, with the plans and keys you
already have.

One local server owns your Projects, threads, memory, approvals and history. The
desktop app, a paired browser and the phone app are windows onto it. There is no
telemetry, and no core feature needs a particular vendor or a cloud service of
ours. Every feature is open source, including [Octant Connect](apps/connect/README.md)
and the [share service](apps/share/README.md), which you can host yourself.

## Install

Download Octant from the
[latest release](https://github.com/Ogard-Labs/octant/releases/latest).

| Computer                             | What you get                                                                      |
| ------------------------------------ | --------------------------------------------------------------------------------- |
| Apple Silicon Mac, macOS 15 or later | A signed and notarized app (`.dmg`)                                               |
| Linux x64 or ARM64                   | An AppImage, or a `.deb` for Debian and Ubuntu                                    |
| Windows x64                          | A signed installer. It is early: Octant's own sandbox does not run on Windows yet |

On a server without a screen, install the headless build:

```sh
curl -fsSL https://octant.sh/install.sh | sh -s -- --channel preview
```

It runs on Linux and Apple Silicon. There is also a Docker image,
`ghcr.io/ogard-labs/octant-headless:preview`. The
[installation guide](https://octant.sh/docs/get-started/installation) has the
requirements and the steps for each platform.

## Status

Octant is a technical preview. **Preview** is the current release, and
**Nightly** is a separate app built from `main`. There is no Stable release yet.
Expect rough edges, and breaking changes to local data formats between previews.

Octant looks for signed updates and installs one when you choose. It never
replaces a running app or interrupts work in flight. To update the `.deb`, install
the newer one with `apt`.

The phone app for iPhone, iPad and Android is not in the app stores yet. You can
build it from [`apps/mobile`](apps/mobile/README.md).

## One kind of thread

Every conversation starts with **New thread**. What it can do follows from what
you give it:

| You give it             | What it can do                                                            |
| ----------------------- | ------------------------------------------------------------------------- |
| Nothing, with tools off | Talk, draft, use attachments and memory, and make artifacts               |
| A folder                | Read and change files there, run commands, research and preview documents |
| A Git repository        | All of that, plus branches, worktrees, diffs, tests and pull requests     |

With tools on and no Project, a thread gets a private folder of its own where the
computer supports it. The server checks the Project, folder, checkout and tools
every time a thread opens, moves or resumes. An agent cannot raise its own
access, and **Plan** is read-only in every thread.

Use **Inbox** for requests across computers. **Settle** puts work aside,
**Snooze** brings it back later and **Archive** keeps it out of use until
restored. A finished turn can include proof from checks. Notebook (your
to-dos, notes and prompts) and the Board are optional sidebar destinations.

## Key features

- **Durable history.** An append-only event journal in SQLite. Every projection
  can be rebuilt by replay, and recovery and backup go through a verified
  boundary.
- **Honest providers.** Octant reports what each provider can do in each thread.
  An unsupported operation is refused instead of faked.
- **Change provider mid-thread.** Pick another provider or model for the next
  turn. The thread records who did what.
- **Context you can see.** Context manifests and budgets, with each provider's
  own limits.
- **Memory.** One memory per Project, shared by its threads, and a personal one
  across Projects that you can read, edit and switch off.
- **Artifacts.** Documents, sheets, presentations, designs and prototypes that
  you and the agent edit together, with versions, comments, export and optional
  public links.
- **Git work.** Branches, worktrees, diffs, test discovery and pull requests on
  GitHub and GitLab, behind approvals, with a board that follows what runs.
- **Several agents.** Subagents with narrowed authority, coordinators that split
  work into other threads, and routines that start on a schedule or an event.
- **Octant Harness** (experimental). Octant's own agent: tools, approvals and
  history around an API-key or local model. A strong model can lead and review
  while cheaper ones read and implement, and an advisor can redirect or pause a
  run. The session looks the same in the app, on the phone and in `octant
  agent`. It is off until you turn it on in Settings › General › Experimental.
- **Fork and rewind.** Fork from here and Rewind to here on messages, and
  Markdown export that says what it could not include.
- **Skills, connectors and MCP servers.** Bundled and folder-based skills, a
  curated connector catalog, and MCP servers you add yourself. Finding one gives
  it no access.
- **Browser and Computer use.** Octant runs both, and the server decides what an
  agent may do there. Computer use needs the macOS app.
- **From another device.** Pair a phone or browser over your local network or
  Tailscale, or sign in to Octant Connect. You approve each device and can revoke
  it, from **Settings → Computers & devices** or with `octant listener`,
  `octant pair` and `octant auth`.
- **A workspace that fits you.** Split panes, a dock with each thread's own
  tools, a command palette, slash commands, themes and font controls.

Not everything here is equally polished. The
[user guide](https://octant.sh/docs/) says where each area stands.

## Supported providers

**Agents** run as themselves on your computer: Claude Code, Codex, Mistral Vibe,
OpenCode, Google Antigravity, Gemini CLI, GitHub Copilot, Cline, Qwen Code, Kilo,
Kimi Code, Grok Build, Goose, GLM Agent, Devin, fx, Pi and Oh My Pi. Any other agent
that speaks the Agent Client Protocol (ACP) works too, from the public registry or
a command of your own.

Octant finds the ones you have installed. Claude Code and Codex start switched on,
and you enable the others.

Use Google Antigravity interactively on a personal Google sign-in. For unattended
routines or background features, use a Gemini API key or Google Cloud Agent
Platform. See its [Terms](https://antigravity.google/terms),
[FAQ](https://antigravity.google/docs/faq) and
[ACP docs](https://antigravity.google/docs/ide/extensions/acp).

**Models** run on Octant Harness. Add one with **Add provider**, or on its own
page in Settings once it is on.

- Sign in with a ChatGPT plan or with OpenRouter
- API keys for Mistral, OpenAI, OpenRouter, OpenCode Go and Zen, and Requesty
- Azure AI Foundry with a Microsoft sign-in or a key, and Amazon Bedrock with an
  AWS sign-in or keys
- Ollama, with no sign-in
- Any OpenAI-compatible (`responses` or `chat-completions`) or
  Anthropic-compatible (`messages`) HTTP endpoint

**Images and video:** OpenAI, Gemini, Black Forest Labs and Ideogram make images.
Gemini, Runway and fal make video.

Credentials stay in the computer's own store: the macOS Keychain, the Secret
Service on Linux or Credential Manager on Windows. They are never written to the
event journal or returned to the renderer.

## Build from source

You need [Bun](https://bun.sh) 1.5.0 (`packageManager` in `package.json` pins the
exact version) on an Apple Silicon Mac or a Linux x64 or ARM64 computer. On Linux,
threads with a folder need Bubblewrap, and provider credentials need a live Secret
Service session. Node 26 is only for the optional Node SQLite portability smoke.

```sh
git clone https://github.com/Ogard-Labs/octant.git
cd octant
bun install --frozen-lockfile
bun run build
bun run package:desktop
```

### On a Mac

Packaging produces `out/Octant.app`. A build you package yourself is unsigned,
so macOS Gatekeeper will warn on first launch; right-click the app and choose
Open, or allow it under System Settings > Privacy & Security. An unsigned build
also does not update itself — the updater installs a replacement only when it
satisfies the running app's code signature.

Packaging uses the same release version in the native bundle and Electron runtime
manifest, so the updater and What’s new identify the build on disk consistently.

Local data lives in `~/Library/Application Support/Octant/` (override with
`OCTANT_DATA_DIR`).

### On Linux

The same command produces `out/Octant-<version>-linux-<arch>.AppImage` for the
computer you build on, plus `out/Octant-linux-<arch>/` for inspection.
`bun run package:linux-deb` wraps that folder as a `.deb`.

Mark the AppImage executable and launch it directly. It is not code-signed, so
Octant checks the signed feed and the file's hash before it replaces the image
and relaunches. It refuses to update a package, an unpacked archive or a file it
cannot write, and Settings says why.

The launcher keeps Chromium's sandbox and never adds `--no-sandbox`. If Ubuntu's
AppArmor stops it, see
[Desktop sandbox prerequisites](https://octant.sh/docs/get-started/linux-host#desktop-sandbox-prerequisites).

Local data uses the XDG layout (`~/.local/share/octant/` by default; override
with `OCTANT_DATA_DIR`).

### On Windows

Packaging on Windows x64 makes an unsigned, portable build for engineering checks.
To use Octant there, install the signed release.

## Quick start (developers)

```sh
bun install --frozen-lockfile
bun run dev
```

`bun run dev` starts the Vite renderer for `apps/web` with hot reload and
launches Electron against it. Electron attaches to the canonical host or starts
it from source when absent: renderer edits hot-reload, server edits take effect
on the next app relaunch when Electron started the host — an already-running
host that Electron attached to must be restarted separately — and
`apps/desktop/src` edits are rebuilt automatically
the next time you start `bun run dev`. The Canvas preview page an agent's
preview screenshots is built the same way, whenever `apps/web` or the contracts,
domain or theme packages are newer than it, so previews return a picture on a development host too.

Computer use requires the packaged macOS Octant application with its own bundle
identity and permissions. The source-run Electron shell is not that identity and
is refused by the native driver startup check. `bun run computer-use:prepare`
downloads and verifies the pinned CuaDriver for local builds; desktop packaging
includes this step automatically. In the packaged app, turn it on under
**Settings → Computer use**, which also holds the permissions and automatic driver
updates. The agent then uses it when a request needs an app.

To run the host without Electron and attach a browser client:

```sh
bun --cwd packages/cli src/bin.ts server run   # http://127.0.0.1:13773/
```

Open `http://127.0.0.1:13773/` directly, or run
`bun --cwd packages/cli src/bin.ts web` as a convenience. Electron and every
local browser attach to this same canonical Machine, data store, Projects, and
threads.

For browser UI development with hot reload, use the development launcher
instead of pairing a hand-started server with Vite:

```sh
bun --cwd packages/cli src/bin.ts web --dev --no-open
```

It starts the Vite renderer and attaches it to the canonical host, starting that
host from source when none is running; a running host that does not admit the
renderer's origin is refused with an explanation. It also builds the Canvas
preview page when `apps/web` or the contracts, domain or theme packages are
newer than it and points the host it starts at `apps/web/dist`, so an agent's
preview returns a picture. A running host it attaches to keeps the environment
it started with, so one started without the web build is named in a warning
and must be restarted. Renderer
mode never selects another data directory: browser QA, Electron, and Vite show
the same Projects and threads. Tests that need an isolated store must set an
explicit `OCTANT_DATA_DIR`.

Common checks:

| Command             | Purpose                                                               |
| ------------------- | --------------------------------------------------------------------- |
| `bun run fmt`       | Format with oxfmt (`fmt:check` to verify)                             |
| `bun run lint`      | oxlint                                                                |
| `bun run typecheck` | Typecheck all workspaces                                              |
| `bun run test`      | Run workspace tests (Vitest)                                          |
| `bun run build`     | Build all buildable workspaces                                        |
| `bun run verify`    | Full local chain: wiring, decisions, format, lint, types, test, build |

Credentialed provider smokes, packaged app smokes, and browser QA are opt-in
scripts (`bun run smoke:*`) and are not part of `verify`.

## Repository layout

| Path                      | Responsibility                                                                    |
| ------------------------- | --------------------------------------------------------------------------------- |
| `apps/desktop`            | Electron lifecycle, native windows, credential store, helpers, packaging          |
| `apps/server`             | Authoritative API, event journal, providers, tools, Projects, recovery            |
| `apps/web`                | Shared React renderer for desktop and authenticated browser clients               |
| `apps/mobile`             | Expo remote-control client for iPhone, iPad and Android                           |
| `apps/connect`            | Octant Connect: sign-in, your computers, the relay between them and optional sync |
| `apps/share`              | Self-hostable service for public artifact links                                   |
| `Ogard-Labs/octant-site`  | Landing page, and the VitePress user guide in `docs/`                             |
| `packages/contracts`      | Versioned schemas, commands, events, and RPC contracts (schema-only)              |
| `packages/domain`         | Pure policy and state transitions                                                 |
| `packages/provider-sdk`   | Provider driver interface, normalized runtime events, discovery, conformance      |
| `packages/client-runtime` | Authenticated, prioritized transport, reconnect, and replay synchronization       |
| `packages/host-runtime`   | Host identity, paths, ownership, service and artifact lifecycle                   |
| `packages/push-sender`    | Sending to Apple's and Google's push services                                     |
| `packages/plugin-host`    | Bundled manifests, skill addressing, trust, and activation policy                 |
| `packages/theme`          | Semantic theme schema and projections                                             |
| `packages/cli`            | `octant` server and browser launcher                                              |
| `scripts`                 | Dev loop, packaging, smokes, and repository checks                                |

Dependencies point inward: apps consume packages; contracts and domain never
import apps; provider-specific payloads stop at adapters.

## Documentation

- [Architecture](docs/architecture.md)
- [Current design and maintenance](docs/design/README.md)
- [Workspace behavior](docs/design/workspace.md)
- [Visual design system](DESIGN.md)
- [Roadmap](docs/roadmap.md)
- [How the user guide is kept and published](docs/docs-deployment.md)
- [User guide](https://octant.sh/docs/) ([source in octant-site](https://github.com/Ogard-Labs/octant-site/tree/main/docs); update through linked companion PRs)
- [Contributing](CONTRIBUTING.md)
- [Security policy](SECURITY.md)
- [Code of conduct](CODE_OF_CONDUCT.md)

## License

MIT. See [LICENSE](LICENSE).
