#!/usr/bin/env bun
// Run on an approved Apple Silicon Mac with existing Cua permissions and an
// unsigned packaged Nightly. --check-fixture only builds and verifies files.
// The packaged desktop launch contract refuses Playwright's debug switches.
import type { ChildProcess } from "node:child_process";
import {
  access,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { createServer as createSocket } from "node:net";
import { tmpdir } from "node:os";
import { basename, join, posix, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { DESKTOP_FLAVOR_IDENTITIES } from "@octant/host-runtime/desktop-identity";
import { decodeOwnerReceipt } from "@octant/host-runtime/owner-receipt";
import { decodeHostInfoReceipt } from "../packages/host-runtime/src/hostInfo";
import { openWorktreeBuild } from "../apps/desktop/src/worktreeSnapshot";
import { publishWorktreeManifest } from "./worktree-frontend";
import {
  cleanupPackagedProcess,
  runBoundedCommand,
  spawnPackagedApplication,
  stagePackagedAppBundle,
} from "./packaged-smoke-process";
import {
  answerText,
  marker,
  model,
  promptText,
  type SmokePage,
  type SmokeTurn,
  type VisibleStage,
} from "./smoke-worktree-frontend-page";
import { connectNative } from "./smoke-worktree-frontend-native";

const repo = resolve(import.meta.dirname, "..");
const nightly = DESKTOP_FLAVOR_IDENTITIES.nightly;
const port = nightly.testHost.serverPort;
const hostUrl = "http://127.0.0.1:" + port;

export function smokeEnvironment(home: string, profile = home) {
  return {
    HOME: profile,
    CFFIXED_USER_HOME: profile,
    TMPDIR: join(home, "tmp"),
    OCTANT_DATA_DIR: join(home, "data"),
    OCTANT_BROWSER_DOWNLOAD: "0",
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    LANG: "en_US.UTF-8",
  };
}

export async function prepareBuild(
  home: string,
  source: string,
  script: string,
  codeFor?: (stage: SmokePage["stage"]) => string,
) {
  const root = join(home, "NightlyFixture");
  const dist = join(root, "apps/web/dist");
  await mkdir(root, { mode: 0o700 });
  if (!(await lstat(source)).isDirectory()) throw Error("Build the web app first.");
  await cp(source, dist, { recursive: true, verbatimSymlinks: true });
  const index = join(dist, "index.html");
  if (!(await lstat(index)).isFile()) throw Error("Missing regular entry file.");
  const html = await readFile(index, "utf8");
  if (!html.includes("</body>")) throw Error("Missing web shell.");
  await writeFile(join(dist, "smoke-worktree.js"), script, { flag: "wx" });
  return {
    root,
    dist,
    async publish(page: SmokePage) {
      const data = encodeURIComponent(JSON.stringify(page));
      const code = codeFor?.(page.stage);
      if (code && !/^[0-9a-f]{6}$/.test(code)) throw Error("Invalid visual receipt.");
      const tag =
        '<script type="module" src="./smoke-worktree.js" data-code="' +
        (code ?? "") +
        '" data-smoke="' +
        data +
        '"></script>';
      await writeFile(
        index,
        page.stage === "blank"
          ? '<!doctype html><body style="background:white;color:black">' +
              marker("blank") +
              "</body>"
          : html.replace("</body>", tag + "</body>"),
      );
      await publishWorktreeManifest(dist);
    },
  };
}

export type Build = Awaited<ReturnType<typeof prepareBuild>>;

export function assertTurn(
  rows: readonly unknown[],
  outcome: string,
  expected?: SmokeTurn,
): SmokeTurn {
  const row = rows[0];
  if (
    rows.length !== 1 ||
    !row ||
    typeof row !== "object" ||
    !("outcome" in row) ||
    row.outcome !== outcome
  )
    throw Error("Expected one " + outcome + " turn in the focused workspace.");
  const id = (key: keyof SmokeTurn) => {
    const value = Reflect.get(row, key);
    if (
      typeof value !== "string" ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value) ||
      (expected && value !== expected[key])
    )
      throw Error("Invalid or changed " + key + ".");
    return value;
  };
  return {
    windowId: id("windowId"),
    paneId: id("paneId"),
    surfaceId: id("surfaceId"),
    threadId: id("threadId"),
    turnId: id("turnId"),
    attemptId: id("attemptId"),
  };
}

// The fixture never reads a renderer token. Check the real shell's selected
// pane and all of its turns through Nightly's disposable, read-only projection.
export async function readTurn(data: string, outcome: string, expected?: SmokeTurn) {
  const { openReadOnlySqlite } = await import("../apps/server/src/persistence/sqlitePort");
  const db = openReadOnlySqlite(join(data, "octant.sqlite3"));
  try {
    return assertTurn(
      db.all(`
      SELECT window_id AS windowId,
        json_extract(workspace_json,'$.layouts.chat.paneId') AS paneId,
        json_extract(workspace_json,'$.layouts.chat.surface.id') AS surfaceId,
        thread_id AS threadId, turn_id AS turnId, attempt_id AS attemptId,
        json_extract(attempt_json,'$.outcome') AS outcome
      FROM window_workspace_projection JOIN text_attempt_projection
        ON thread_id = json_extract(workspace_json,'$.layouts.chat.surface.threadId')
      WHERE json_extract(workspace_json,'$.activeMode') = 'chat'
        AND json_extract(workspace_json,'$.layouts.chat.paneId') = json_extract(workspace_json,'$.activePaneIds.chat')
    `),
      outcome,
      expected,
    );
  } finally {
    db.close();
  }
}

export function syntheticReply(response: {
  write(data: string): unknown;
  end(data: string): unknown;
}) {
  // A human can spend more than two minutes in the native pickers. The
  // compatible endpoint measures idle time between chunks, so keep one
  // response moving until the operator has verified reload and restore.
  const chunk = (delta: { role?: "assistant"; content?: string }, finish: "stop" | null) =>
    "data: " +
    JSON.stringify({
      id: "chatcmpl-worktree-smoke",
      object: "chat.completion.chunk",
      created: 0,
      model,
      choices: [{ index: 0, delta, finish_reason: finish }],
    }) +
    "\n\n";
  response.write(chunk({ role: "assistant", content: answerText }, null));
  const timer = setInterval(() => response.write(chunk({ content: "." }, null)), 2_000);
  let active = true;
  const stop = () => {
    active = false;
    clearInterval(timer);
  };
  return {
    stop,
    finish() {
      if (active) {
        stop();
        response.end(chunk({}, "stop") + "data: [DONE]\n\n");
      }
    },
  };
}

export async function startProvider() {
  let reply: ReturnType<typeof syntheticReply> | undefined;
  let requests = 0;
  const server = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.method === "GET" && req.url === "/v1/models")
      return res.end(JSON.stringify({ object: "list", data: [{ id: model, object: "model" }] }));
    if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
      res.writeHead(404).end();
      return;
    }
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => {
      if (body.length + chunk.length > 64 * 1024) {
        req.destroy();
        return;
      }
      body += chunk;
    });
    req.once("end", () => {
      res.setHeader("content-type", "text/event-stream");
      // Provider setup probes tool support before the first turn. Complete
      // that text-only probe immediately without consuming the one live turn.
      if (body.includes('"octant_capability_echo"') && !body.includes(promptText)) {
        syntheticReply(res).finish();
        return;
      }
      if (!body.includes(promptText) || ++requests !== 1) {
        res.writeHead(400).end();
        return;
      }
      reply = syntheticReply(res);
      res.once("close", reply.stop);
    });
  });
  await new Promise<void>((done, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", done),
  );
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw Error("No fixture address.");
  }
  return {
    url: "http://127.0.0.1:" + address.port,
    finish() {
      if (requests !== 1 || !reply) throw Error("Expected one uninterrupted fixture request.");
      reply.finish();
    },
    async close() {
      reply?.stop();
      const closed = new Promise<void>((done) => server.close(() => done()));
      server.closeAllConnections();
      await closed;
    },
  };
}

export async function requireUnusedPort() {
  const listener = createSocket();
  try {
    await new Promise<void>((done, reject) =>
      listener.once("error", reject).listen(port, "127.0.0.1", done),
    );
  } catch {
    throw Error("Nightly’s test port is in use. The smoke cannot attach to an existing host.");
  }
  await new Promise<void>((done) => listener.close(() => done()));
}

export async function ownedHost(data: string, appPid?: number) {
  const host = decodeHostInfoReceipt(await readFile(join(data, "octant-host.json"), "utf8"));
  const owner = decodeOwnerReceipt(await readFile(join(data, "run/owner.json"), "utf8"));
  if (
    host.serviceMode !== "desktop" ||
    owner.serviceMode !== "desktop" ||
    host.hostId !== owner.hostId ||
    host.instanceId !== owner.instanceId ||
    host.controlEndpoint !== owner.endpoint ||
    (host.url !== hostUrl && host.url !== hostUrl + "/")
  )
    throw Error("Not a disposable desktop owner.");
  if (appPid !== undefined) {
    const parent = await runBoundedCommand(
      "/bin/ps",
      ["-p", String(owner.pid), "-o", "ppid="],
      {},
      3_000,
    );
    if (Number(parent.trim()) !== appPid) throw Error("Nightly does not own this host.");
  }
  const health = await fetch(hostUrl + "/health", {
    signal: AbortSignal.timeout(1500),
    redirect: "error",
  });
  const body: unknown = await health.json();
  if (
    !health.ok ||
    !body ||
    typeof body !== "object" ||
    !("storage" in body) ||
    body.storage !== "ready" ||
    !("instanceId" in body) ||
    body.instanceId !== owner.instanceId
  )
    throw Error("Nightly host receipt mismatch.");
  return { pid: owner.pid, hostId: host.hostId, instanceId: host.instanceId };
}

// comm omits all renderer arguments, including window capabilities.
const listing = () =>
  runBoundedCommand("/bin/ps", ["-axww", "-o", "pid=,ppid=,pgid=,comm="], {}, 3000);
export function onlyRenderer(processes: string, pid: number, bundle: string) {
  const executable = posix.join(
    bundle,
    "Contents/Frameworks/Octant Nightly Helper (Renderer).app/Contents/MacOS/Octant Nightly Helper (Renderer)",
  );
  const matches = processes.split("\n").flatMap((line) => {
    const fields = line.trim().split(/\s+/);
    return Number(fields[1]) === pid &&
      Number(fields[2]) === pid &&
      fields.slice(3).join(" ") === executable
      ? [Number(fields[0])]
      : [];
  });
  const match = matches[0];
  if (matches.length !== 1 || !match || match <= 1 || !Number.isSafeInteger(match))
    throw Error("No unique owned renderer.");
  return match;
}

export async function waitFor<T>(label: string, probe: () => Promise<T>, ms = 20_000) {
  const deadline = Date.now() + ms;
  for (;;) {
    try {
      return await probe();
    } catch (cause) {
      if (Date.now() > deadline) throw Error("Timed out waiting for " + label + ".", { cause });
      await pause(150);
    }
  }
}

/** A failed picker or assertion can leave a sheet blocking Quit. Preserve the
 * first failure even when cleaning up that app requires a forced exit. */
export async function runWithCleanup(run: () => Promise<void>, cleanup: () => Promise<void>) {
  try {
    await run();
  } catch (failure) {
    try {
      await cleanup();
    } catch (shutdown) {
      throw new AggregateError([failure, shutdown], "The exercise and its cleanup both failed.");
    }
    throw failure;
  }
  await cleanup();
}

export async function stopNightly(child: ChildProcess, quit: () => Promise<void>, bundle?: string) {
  let forced = false;
  await cleanupPackagedProcess({
    child: {
      pid: child.pid,
      get exitCode() {
        return child.exitCode;
      },
      get signalCode() {
        return child.signalCode;
      },
    },
    requestQuit: quit,
    gracefulTimeoutMs: 15_000,
    async waitForExit(proc, ms) {
      const end = Date.now() + ms;
      while (proc.exitCode === null && proc.signalCode === null && Date.now() < end)
        await pause(100);
      return proc.exitCode !== null || proc.signalCode !== null;
    },
    signalGroup(pid, signal) {
      forced = true;
      if (pid > 1) process.kill(-pid, signal);
    },
    waitForServerCleanup: () => waitFor("Nightly host shutdown", requireUnusedPort),
    assertNoProcesses: () =>
      waitFor("app and helper shutdown", async () => {
        const all = await listing();
        if (
          all
            .split("\n")
            .some(
              (line) =>
                Number(line.trim().split(/\s+/)[2]) === child.pid ||
                (bundle !== undefined && line.includes(bundle + "/")),
            )
        )
          throw Error("A staged application process survived.");
      }),
  });
  if (forced || child.signalCode !== null || child.exitCode !== 0)
    throw Error("Nightly did not quit cleanly.");
}

type DesktopHost = Awaited<ReturnType<typeof ownedHost>>;

export function replacementHost(previous: DesktopHost, next: DesktopHost) {
  if (
    next.hostId !== previous.hostId ||
    next.instanceId === previous.instanceId ||
    next.pid === previous.pid
  )
    throw Error("The same profile has not started a replacement host.");
  return next;
}

export interface ExerciseSession<W> {
  readonly launch: () => Promise<W>;
  readonly bundle: (contains: string) => Promise<W>;
  readonly choose: (window: W, root: string) => Promise<void>;
  readonly preview: (stage: VisibleStage, pending?: boolean) => Promise<W>;
  readonly restore: (window: W) => Promise<void>;
  readonly reload: (window: W) => Promise<void>;
  readonly activate: (stage: "hang" | "second" | "resumed") => Promise<void>;
  readonly recoverHung: () => Promise<void>;
  readonly cancelQuit: (window: W) => Promise<void>;
  readonly quitWhileOpening: (window: W) => Promise<void>;
}

export async function exercise<W extends { readonly windowId: bigint | string }>(input: {
  readonly ui: ExerciseSession<W>;
  readonly build: Build;
  readonly provider: Awaited<ReturnType<typeof startProvider>>;
  readonly data: string;
  readonly pid: number;
  readonly renderer: () => Promise<number>;
  readonly host: Awaited<ReturnType<typeof ownedHost>>;
}) {
  const { ui, build, provider, data, pid } = input;
  let host = input.host;
  const launch = await ui.launch();
  // Warm up inside a normal trusted preview. Even the synthetic setup uses
  // the real renderer and its own authenticated HTTP path, never a copied token.
  await build.publish({ stage: "seed", provider: provider.url });
  await ui.choose(launch, build.root);
  const seed = await ui.preview("seed");
  const turn = await waitFor("a streaming attempt", () => readTurn(data, "streaming"));
  async function checkpoint(stage: string, outcome: "streaming" | "completed" = "streaming") {
    const same = await ownedHost(data, pid);
    if (same.pid !== host.pid || same.hostId !== host.hostId || same.instanceId !== host.instanceId)
      throw Error("The desktop host changed during " + stage + ".");
    await readTurn(data, outcome, turn);
    console.log(JSON.stringify({ stage, ...host, ...turn, outcome }));
  }
  async function select(page: SmokePage) {
    await build.publish(page);
    await ui.choose(await ui.bundle(promptText), build.root);
    return ui.preview(page.stage);
  }
  await ui.restore(seed);
  await ui.bundle(answerText);
  await checkpoint("bundled");
  const first = await select({ stage: "before", turn });
  await checkpoint("worktree");
  await build.publish({ stage: "after", turn });
  const pending = await ui.preview("before", true);
  if (pending.windowId !== first.windowId)
    throw Error("An edit replaced the preview without Reload.");
  await ui.reload(pending);
  const edited = await ui.preview("after");
  await checkpoint("manual reload");
  await ui.restore(edited);
  await ui.bundle(answerText);
  await checkpoint("restored");
  provider.finish();
  await waitFor("completion on the original attempt", () => readTurn(data, "completed", turn));
  await checkpoint("finished", "completed");

  await select({ stage: "recovery", turn });
  await rename(build.dist, build.dist + ".lost");
  try {
    await ui.bundle(promptText);
  } finally {
    await rename(build.dist + ".lost", build.dist);
  }
  await checkpoint("source lost", "completed");

  await select({ stage: "blank" });
  await ui.bundle(promptText);
  await checkpoint("missing readiness", "completed");

  await select({ stage: "recovery", turn });
  const renderer = await waitFor("one preview renderer", input.renderer);
  // SIGKILL exercises render-process-gone without a system crash reporter.
  process.kill(renderer, "SIGKILL");
  await ui.bundle(promptText);
  await checkpoint("renderer exit", "completed");

  await select({ stage: "hang", turn });
  await ui.activate("hang");
  await ui.recoverHung();
  await ui.bundle(promptText);
  await checkpoint("unresponsive renderer", "completed");

  // The sole provider request is finished. Stop just the disposable server
  // after matching the private owner receipt, live health and app parent.
  const restarting = await select({ stage: "restart", turn, instanceId: host.instanceId });
  await checkpoint("before host restart", "completed");
  process.kill(host.pid, "SIGTERM");
  const previous = host;
  host = await waitFor(
    "a supervised replacement host",
    async () => replacementHost(previous, await ownedHost(data, pid)),
    60_000,
  );
  const resumed = await ui.preview("resumed");
  if (resumed.windowId !== restarting.windowId) throw Error("Host restart replaced the document.");
  await ui.cancelQuit(resumed);
  await ui.activate("resumed");
  const continued = await ui.preview("continued");
  if (continued.windowId !== resumed.windowId) throw Error("Quit replaced a window after Cancel.");
  await checkpoint("reconnected and cancelled quit", "completed");
  await ui.restore(continued);
  await ui.bundle(promptText);

  const firstWindow = await select({ stage: "second", turn });
  await ui.activate("second");
  const other = await ui.bundle("Second smoke window");
  if (
    firstWindow.windowId === other.windowId ||
    (await ui.preview("second")).windowId !== firstWindow.windowId
  )
    throw Error("The second window did not remain separate.");
  await checkpoint("second window bundled", "completed");
  // Quit before the next document is ready. A timeout must not reopen it.
  await build.publish({ stage: "blank" });
  await ui.quitWhileOpening(await ui.preview("second", true));
  return { host, turn };
}

async function packaged(home: string, build: Build) {
  if (process.platform !== "darwin" || process.arch !== "arm64")
    throw Error(
      "Native smoke requires an approved Apple Silicon Mac. Use --check-fixture for files only.",
    );
  const source = join(repo, "out", nightly.productName + ".app");
  await access(join(source, "Contents/MacOS", nightly.productName), 1);
  const id = await runBoundedCommand(
    "/usr/bin/plutil",
    ["-extract", "CFBundleIdentifier", "raw", join(source, "Contents/Info.plist")],
    {},
    5000,
  );
  if (id.trim() !== nightly.bundleId) throw Error("The bundle is not Octant Nightly.");
  await requireUnusedPort();
  // A clean macOS folder picker starts at the app's home. Only the
  // disposable profile uses the fixture. Keep host data outside this tree.
  const env = smokeEnvironment(home, build.root);
  await mkdir(env.TMPDIR, { mode: 0o700 });
  await mkdir(env.OCTANT_DATA_DIR, { mode: 0o700 });
  const bundle = await realpath(stagePackagedAppBundle(source));
  const executable = join(bundle, "Contents/MacOS", nightly.productName);
  const native = await connectNative();
  const controller = new AbortController();
  const interrupted = () => controller.abort();
  const lifetime = setTimeout(interrupted, 300_000);
  process.once("SIGINT", interrupted);
  process.once("SIGTERM", interrupted);
  let provider: Awaited<ReturnType<typeof startProvider>> | undefined;
  try {
    const fixture = await startProvider();
    provider = fixture;
    let original: Awaited<ReturnType<typeof exercise>> | undefined;
    for (const phase of ["exercise", "restart"] as const) {
      controller.signal.throwIfAborted();
      await requireUnusedPort();
      const { child } = spawnPackagedApplication({ executable, env });
      const pid = child.pid;
      if (!pid) throw Error("The staged app did not start.");
      const ui = native.session(pid, controller.signal);
      let quitRequested = false;
      await runWithCleanup(
        async () => {
          const host = await waitFor(
            "Nightly’s own host",
            () => ownedHost(env.OCTANT_DATA_DIR, pid),
            60_000,
          );
          if (phase === "exercise") {
            original = await exercise({
              ui,
              build,
              provider: fixture,
              data: env.OCTANT_DATA_DIR,
              pid,
              host,
              renderer: async () => onlyRenderer(await listing(), pid, bundle),
            });
            quitRequested = true;
          } else {
            if (!original) throw Error("No recorded exercise.");
            replacementHost(original.host, host);
            await ui.bundle(promptText);
            await readTurn(env.OCTANT_DATA_DIR, "completed", original.turn);
            console.log("Restarted on the bundled UI with the original thread.");
          }
        },
        () =>
          stopNightly(
            child,
            async () => {
              if (!quitRequested) await ui.quit();
            },
            bundle,
          ),
      );
    }
  } finally {
    clearTimeout(lifetime);
    process.off("SIGINT", interrupted);
    process.off("SIGTERM", interrupted);
    try {
      await provider?.close();
      await native.close();
    } finally {
      await runBoundedCommand(
        "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister",
        ["-u", bundle],
        {},
        10_000,
      );
    }
  }
}

export async function bundleSmokePage(): Promise<string> {
  const result = await Bun.build({
    target: "browser",
    entrypoints: [join(import.meta.dirname, "smoke-worktree-frontend-page.ts")],
  });
  const script = result.outputs[0];
  if (!result.success || !script || result.outputs.length !== 1)
    throw Error("Could not compile the smoke page.");
  return script.text();
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--check-fixture"))
    throw Error("Usage: bun scripts/smoke-worktree-frontend.ts [--check-fixture]");
  const home = await realpath(
    await mkdtemp(
      join(process.platform === "darwin" ? "/private/tmp" : tmpdir(), "octant-worktree-"),
    ),
  );
  try {
    const build = await prepareBuild(home, join(repo, "apps/web/dist"), await bundleSmokePage());
    if (args[0] !== "--check-fixture") return await packaged(home, build);
    await build.publish({ stage: "seed", provider: "http://127.0.0.1:45100" });
    const opened = await openWorktreeBuild(build.root);
    try {
      const snapshot = await opened.load();
      if (!snapshot.asset("smoke-worktree.js") || opened.name !== basename(build.root))
        throw Error("Incomplete preview fixture.");
      await build.publish({ stage: "blank" });
      if ((await opened.load()).generation === snapshot.generation)
        throw Error("Fixture publication did not rotate.");
      console.log(
        "Verified the compiled preview fixture and republished snapshot. No app or provider launched.",
      );
    } finally {
      await opened.close();
    }
  } finally {
    await rm(home, { force: true, recursive: true });
  }
}

if (import.meta.main) await main();
