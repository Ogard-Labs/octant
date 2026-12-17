import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import type { ExtensionProcessPort } from "../extensions/extensionSupervisor";
import { createNodeExtensionProcessPort } from "../extensions/nodeExtensionProcessPort";
import {
  ScriptedWorkflowActivations,
  type ScriptedWorkflowTimers,
} from "./scriptedWorkflowActivations";
import type { ScriptedWorkflowEventStore } from "./scriptedWorkflowEventStore";
import {
  ScriptedWorkflowWorkerLauncher,
  resolveScriptedWorkflowRuntime,
  sharedTemporaryRoots,
} from "./scriptedWorkflowWorkerLauncher";

/*
 * Test support for the real workflow worker: the Electron the desktop app
 * pins (the only Node the worker runs on in development), a fresh build of
 * the worker bundle, the real launcher over the real process port, and two
 * test seams: timers the test advances, and a port that delays or rewrites
 * frames in transit without touching either end.
 */

/**
 * The Electron binary, present only after `electron/install.js` ran. CI sets
 * `OCTANT_REQUIRE_WORKFLOW_WORKER=1` where it installs it, so a missing
 * binary fails there instead of skipping.
 */
export function resolveTestElectron(): string | undefined {
  try {
    const packageRoot = dirname(createRequire(import.meta.url).resolve("electron/package.json"));
    const relativeBinary = readFileSync(join(packageRoot, "path.txt"), "utf8").trim();
    const binary = join(packageRoot, "dist", relativeBinary);
    if (existsSync(binary)) return binary;
  } catch {
    // No Electron package here.
  }
  if (process.env.OCTANT_REQUIRE_WORKFLOW_WORKER === "1") {
    throw new Error("The workflow worker tests need the pinned Electron binary.");
  }
  return undefined;
}

/** macOS and Linux run workers; elsewhere the tests skip. */
export const WORKER_PLATFORM = process.platform === "darwin" || process.platform === "linux";

const WORKER_MAIN = fileURLToPath(
  new URL("./worker/scriptedWorkflowWorkerMain.ts", import.meta.url),
);

/** Bundles the worker the way the server build does: one standalone file. */
export function buildTestWorker(directory: string): string {
  const outfile = join(directory, "scriptedWorkflowWorker.mjs");
  const bun = process.versions.bun === undefined ? "bun" : process.execPath;
  execFileSync(
    bun,
    ["build", WORKER_MAIN, "--target=node", "--format=esm", `--outfile=${outfile}`],
    { stdio: "pipe" },
  );
  return outfile;
}

/** Timers that fire only when the test advances them. */
export class ManualTimers implements ScriptedWorkflowTimers {
  #now = 0;
  readonly #pending = new Map<number, { readonly at: number; readonly run: () => void }>();
  #next = 0;

  readonly set = (ms: number, run: () => void): (() => void) => {
    const id = (this.#next += 1);
    this.#pending.set(id, { at: this.#now + ms, run });
    return () => this.#pending.delete(id);
  };

  /** Moves time forward and fires what fell due, in order. */
  advance(ms: number): void {
    this.#now += ms;
    const due = [...this.#pending.entries()]
      .filter(([, timer]) => timer.at <= this.#now)
      .sort(([, a], [, b]) => a.at - b.at);
    for (const [id, timer] of due) {
      if (!this.#pending.delete(id)) continue;
      timer.run();
    }
  }

  get armed(): number {
    return this.#pending.size;
  }
}

export interface FrameTap {
  /** Host to worker, one write at a time; return a promise to hold it in transit. */
  readonly toWorker?: (text: string) => void | Promise<void>;
  /** Worker to host, chunk by chunk; the returned text is what the host reads. */
  readonly fromWorker?: (text: string) => string;
  /**
   * The host-side process each launch started. It leads its own process
   * group; under Bubblewrap the script sees only its namespace's ids.
   */
  readonly started?: (pid: number) => void;
}

/**
 * Wraps a process port so a test can hold host answers in transit or change
 * what the host reads, while both ends stay the real ones. Writes keep their
 * order: a held write holds every later one.
 */
export function tappedProcessPort(
  inner: ExtensionProcessPort,
  tap: FrameTap,
): ExtensionProcessPort {
  return {
    receipts: inner.receipts,
    start: async (input) => {
      const handle = await inner.start(input);
      tap.started?.(handle.pid);
      const stdin = handle.stdin;
      const stdout = handle.stdout;
      if (stdin === undefined || stdout === undefined) return handle;
      let queue = Promise.resolve();
      const tappedStdin = new Writable({
        decodeStrings: false,
        write(chunk: Buffer | string, _encoding, done) {
          const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
          queue = queue
            .then(() => tap.toWorker?.(text))
            .then(() => {
              if (!stdin.destroyed) stdin.write(text);
            });
          done();
        },
      });
      const tappedStdout = new PassThrough();
      stdout.setEncoding("utf8");
      stdout.on("data", (chunk: string) => {
        tappedStdout.write(tap.fromWorker === undefined ? chunk : tap.fromWorker(chunk));
      });
      stdout.once("end", () => tappedStdout.end());
      return { ...handle, stdin: tappedStdin, stdout: tappedStdout };
    },
  };
}

export interface TestWorkers {
  readonly launcher: ScriptedWorkflowWorkerLauncher;
  readonly workers: (store: ScriptedWorkflowEventStore) => ScriptedWorkflowActivations;
}

/** The real launcher, the real confined process port, and activations over them. */
export function makeTestWorkers(options: {
  readonly electron: string;
  readonly workerEntryPoint: string;
  readonly processPort?: ExtensionProcessPort;
  readonly temporaryRoot?: string;
  readonly protectedRoots?: ReadonlyArray<string>;
  readonly scriptSeconds?: () => number;
  readonly timers?: ScriptedWorkflowTimers;
  readonly tap?: FrameTap;
}): TestWorkers {
  const port = options.processPort ?? createNodeExtensionProcessPort({ shutdownTimeoutMs: 1_000 });
  const launcher = new ScriptedWorkflowWorkerLauncher({
    processPort: options.tap === undefined ? port : tappedProcessPort(port, options.tap),
    platform: process.platform,
    runtime: resolveScriptedWorkflowRuntime({
      platform: process.platform,
      host: { versions: {}, execPath: "/nonexistent" },
      developmentElectron: options.electron,
    }),
    workerEntryPoint: options.workerEntryPoint,
    temporaryRoot: options.temporaryRoot ?? tmpdir(),
    protectedRoots: () => options.protectedRoots ?? [],
    sharedTemporaryRoots: sharedTemporaryRoots(tmpdir()),
  });
  return {
    launcher,
    workers: (store) =>
      new ScriptedWorkflowActivations({
        launcher,
        store,
        scriptSeconds: options.scriptSeconds ?? (() => 30),
        ...(options.timers === undefined ? {} : { timers: options.timers }),
      }),
  };
}
