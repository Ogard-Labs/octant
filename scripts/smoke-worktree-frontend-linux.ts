#!/usr/bin/env bun
// Run in a disposable Linux desktop with a Cua operator. Keep the real
// packaged launch policy, sandbox and native dialogs. No debugging port.
import { randomBytes } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, readlink, realpath, rm } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import {
  desktopIdentityForPackage,
  DESKTOP_FLAVOR_IDENTITIES,
} from "@octant/host-runtime/desktop-identity";
import { runBoundedCommand, spawnPackagedApplication } from "./packaged-smoke-process";
import {
  bundleSmokePage,
  exercise,
  ownedHost,
  prepareBuild,
  requireUnusedPort,
  replacementHost,
  readTurn,
  runWithCleanup,
  smokeEnvironment,
  startProvider,
  stopNightly,
  waitFor,
  type ExerciseSession,
} from "./smoke-worktree-frontend";
import { marker, promptText, type SmokePage } from "./smoke-worktree-frontend-page";

export function linuxEnvironment(home: string, source: NodeJS.ProcessEnv) {
  const wayland = source.WAYLAND_DISPLAY;
  return {
    ...smokeEnvironment(home),
    XDG_CONFIG_HOME: join(home, "config"),
    XDG_DATA_HOME: join(home, "share"),
    XDG_STATE_HOME: join(home, "state"),
    XDG_CACHE_HOME: join(home, "cache"),
    XDG_RUNTIME_DIR: join(home, "runtime"),
    ...(source.DISPLAY ? { DISPLAY: source.DISPLAY } : {}),
    ...(source.XAUTHORITY ? { XAUTHORITY: source.XAUTHORITY } : {}),
    ...(wayland && (isAbsolute(wayland) || source.XDG_RUNTIME_DIR)
      ? {
          WAYLAND_DISPLAY: isAbsolute(wayland)
            ? wayland
            : join(source.XDG_RUNTIME_DIR ?? "", wayland),
        }
      : {}),
  };
}

export function visibleDocument(input: string, code: string): string {
  const match = /^([a-f0-9]{6})-([a-f0-9]{8})$/.exec(input);
  if (!match || match[1] !== code || !match[2]) throw Error("Missing or stale preview receipt.");
  return match[2];
}

// Linux can parent a renderer to the sandbox zygote. Trace it all the
// way to our detached desktop before inspecting its executable or type.
export async function linuxRenderer(
  rows: string,
  owner: number,
  matches: (pid: number) => Promise<boolean>,
) {
  const parents = new Map<number, number>();
  for (const line of rows.split("\n")) {
    const [pid, parent, group] = line.trim().split(/\s+/).map(Number);
    if (group === owner && pid && pid > 1 && parent && parent > 0) parents.set(pid, parent);
  }
  const found: number[] = [];
  for (const pid of parents.keys()) {
    if (pid === owner) continue;
    let at: number | undefined = pid;
    const seen = new Set<number>();
    while (at && at !== owner && !seen.has(at)) {
      seen.add(at);
      at = parents.get(at);
    }
    if (at === owner && parents.has(owner) && (await matches(pid))) found.push(pid);
  }
  if (found.length !== 1 || !found[0]) throw Error("No unique renderer under the spawned Nightly.");
  return found[0];
}

// A Linux zygote can rewrite argv into a space-separated process title.
// Accept that form only when the renderer flag immediately follows the
// verified executable. Never log the command line or any window arguments.
export function matchesRendererCommand(command: Buffer, executable: string): boolean {
  if (command.indexOf("--type=") !== command.lastIndexOf("--type=")) return false;
  if (command.includes(Buffer.from("\0--type=renderer\0"))) return true;
  const title = Buffer.from(executable + " --type=renderer ");
  return command.subarray(0, title.length).equals(title);
}

async function renderer(owner: number, executable: string) {
  const rows = await runBoundedCommand("/bin/ps", ["-e", "-o", "pid=,ppid=,pgid="], {}, 3000);
  return linuxRenderer(rows, owner, async (pid) => {
    if ((await readlink("/proc/" + pid + "/exe")) !== executable) return false;
    return matchesRendererCommand(await readFile("/proc/" + pid + "/cmdline"), executable);
  });
}

type Stage = SmokePage["stage"];
type Ask = (text: string) => Promise<string>;

function operator(ask: Ask, codes: ReadonlyMap<Stage, string>) {
  async function confirm(instruction: string) {
    if ((await ask(instruction + " Type yes once visible")) !== "yes")
      throw Error("Native check declined.");
  }
  function bundle(text: string) {
    return confirm(
      "Check that a bundled Nightly window shows “" +
        text +
        "” without the preview title or fixture.",
    ).then(() => ({ windowId: "bundled" }));
  }
  const session: ExerciseSession<{ windowId: string }> = {
    async launch() {
      console.log("Skip setup in the disposable Nightly if necessary.");
      return bundle("Octant sidebar");
    },
    bundle,
    async choose(_window, root) {
      console.log(
        "Choose View → Preview Worktree Frontend… and select " +
          root +
          ". Only accept the trust prompt for " +
          join(root, "apps/web/dist") +
          " on 127.0.0.1:13774.",
      );
    },
    async preview(stage, pending) {
      if (stage === "blank") {
        await confirm(
          "Check that the preview shows “" + marker(stage) + "”. Let it restore itself.",
        );
        return { windowId: "blank" };
      }
      const code = codes.get(stage === "resumed" || stage === "continued" ? "restart" : stage);
      if (!code) throw Error("No published fixture.");
      const input = await ask(
        "Check the native title for NightlyFixture" +
          (pending ? " — New build ready. Do not reload yet" : ", with no pending edit") +
          ". Enter the receipt beside “" +
          marker(stage) +
          "”",
      );
      return { windowId: visibleDocument(input, code) };
    },
    async restore() {
      console.log("Choose View → Restore Bundled UI.");
    },
    async reload() {
      console.log("Choose View → Reload Worktree Frontend.");
    },
    async cancelQuit() {
      await confirm(
        "Choose File → Quit Octant Nightly. Cancel the warning about discarding the preview draft. Check the original preview is still open.",
      );
    },
    async quitWhileOpening() {
      await confirm(
        "In the NightlyFixture preview, choose Reload Worktree Frontend. As soon as the blank fixture appears, choose File → Quit Octant Nightly. Choose Close anyway only on its unchecked edits warning. Confirm the disposable windows exited.",
      );
    },
    async activate(stage) {
      console.log("Click “" + marker(stage) + "” in the preview.");
    },
    async recoverHung() {
      await confirm(
        "Check the active stall, then use View → Restore Bundled UI and confirm Restore anyway if prompted, or observe automatic restore.",
      );
    },
  };
  return session;
}

async function main() {
  if (
    process.platform !== "linux" ||
    !["x64", "arm64"].includes(process.arch) ||
    (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) ||
    !process.stdin.isTTY
  )
    throw Error("Use a terminal on an isolated Linux desktop with a Cua operator.");
  const repo = resolve(import.meta.dirname, "..");
  const nightly = DESKTOP_FLAVOR_IDENTITIES.nightly;
  const bundle = await realpath(join(repo, "out", nightly.productName + "-linux-" + process.arch));
  const executable = join(bundle, nightly.productName);
  if (
    (await realpath(executable)) !== executable ||
    desktopIdentityForPackage(
      JSON.parse(await readFile(join(bundle, "resources/app/package.json"), "utf8")),
    ).flavor !== "nightly"
  )
    throw Error("Expected packaged Octant Nightly.");
  await access(executable, 1);
  await requireUnusedPort();
  const home = await mkdtemp("/tmp/octant-worktree-");
  const env = linuxEnvironment(home, process.env);
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const interrupted = new AbortController();
  const abort = () => interrupted.abort();
  process.once("SIGTERM", abort);
  terminal.on("SIGINT", abort);
  const ask: Ask = async (text) => {
    const signal = AbortSignal.any([interrupted.signal, AbortSignal.timeout(120_000)]);
    signal.throwIfAborted();
    return (await terminal.question(text + " > ", { signal })).trim();
  };
  let provider: Awaited<ReturnType<typeof startProvider>> | undefined;
  try {
    for (const dir of [
      env.OCTANT_DATA_DIR,
      env.TMPDIR,
      env.XDG_RUNTIME_DIR,
      env.XDG_CONFIG_HOME,
      env.XDG_DATA_HOME,
      env.XDG_STATE_HOME,
      env.XDG_CACHE_HOME,
    ])
      await mkdir(dir, { mode: 0o700 });
    const codes = new Map<Stage, string>();
    const build = await prepareBuild(
      home,
      join(repo, "apps/web/dist"),
      await bundleSmokePage(),
      (stage) => {
        const code = randomBytes(3).toString("hex");
        codes.set(stage, code);
        return code;
      },
    );
    const fixture = await startProvider();
    provider = fixture;
    let original: Awaited<ReturnType<typeof exercise>> | undefined;
    for (const phase of ["exercise", "restart"] as const) {
      interrupted.signal.throwIfAborted();
      await requireUnusedPort();
      const { child } = spawnPackagedApplication({ executable, env });
      const pid = child.pid;
      if (!pid) throw Error("Could not launch Nightly.");
      const ui = operator(ask, codes);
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
              renderer: () => renderer(pid, executable),
            });
          } else {
            if (!original) throw Error("No recorded exercise.");
            replacementHost(original.host, host);
            await ui.bundle(promptText);
            await readTurn(env.OCTANT_DATA_DIR, "completed", original.turn);
          }
        },
        () =>
          stopNightly(child, async () => {
            console.log("Quit only the disposable Nightly now.");
          }),
      );
    }
    console.log(
      "Linux operator checks and host continuity passed. The disposable app and host exited.",
    );
  } finally {
    process.off("SIGTERM", abort);
    terminal.close();
    await provider?.close();
    await rm(home, { recursive: true, force: true });
  }
}

if (import.meta.main) await main();
