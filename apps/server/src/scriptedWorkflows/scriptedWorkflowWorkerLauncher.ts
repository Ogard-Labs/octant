import { createHash } from "node:crypto";
import { chmod, lstat, readFile, readdir, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import {
  decodeScriptedWorkflowWorkerMessage,
  type ScriptedWorkflowHostMessage,
  type ScriptedWorkflowWorkerMessage,
} from "@octant/contracts/scripted-workflows";
import {
  SCRIPTED_WORKFLOW_WORKER_ARGS,
  type ExtensionProcessHandle,
  type ExtensionProcessPort,
} from "../extensions/extensionSupervisor";
import { createNodeExtensionProcessPort } from "../extensions/nodeExtensionProcessPort";
import {
  resolveOutsideDriverRuntime,
  type OutsideDriverRuntimeHost,
} from "../providers/outsideDriverProcess";
import {
  ScriptedWorkflowFrameReader,
  encodeScriptedWorkflowFrames,
} from "./scriptedWorkflowIpcFrames";

/*
 * Launches the workflow worker: one confined process per activation or
 * describe, under the `scripted-workflow-worker` sandbox kind, with one
 * scratch folder of its own that is removed when the process ends.
 */

export type ScriptedWorkflowLaunchRefusal = "unsupported-platform" | "runtime-unavailable";

export type ScriptedWorkflowRuntimeResolution =
  | { readonly status: "resolved"; readonly path: string }
  | { readonly status: "refused"; readonly reason: ScriptedWorkflowLaunchRefusal };

/**
 * The Node a worker runs on. A packaged server already runs as Node on the
 * runtime the desktop resolves for its Node-mode workers (the Octant Runtime
 * on macOS), so the worker takes that same executable. A development server
 * runs on Bun, which has no `stripTypeScriptTypes`, so it takes the Electron
 * binary the desktop app pins. Windows is refused before any launch.
 */
export function resolveScriptedWorkflowRuntime(input: {
  readonly platform: NodeJS.Platform;
  readonly host: OutsideDriverRuntimeHost;
  readonly developmentElectron?: string;
}): ScriptedWorkflowRuntimeResolution {
  if (input.platform !== "darwin" && input.platform !== "linux") {
    return { status: "refused", reason: "unsupported-platform" };
  }
  const own = resolveOutsideDriverRuntime(input.host);
  if (own?.kind === "electron-node") return { status: "resolved", path: own.path };
  if (input.developmentElectron !== undefined && isAbsolute(input.developmentElectron)) {
    return { status: "resolved", path: input.developmentElectron };
  }
  return { status: "refused", reason: "runtime-unavailable" };
}

function isInsideOrEqual(path: string, root: string): boolean {
  const fromRoot = relative(root, path);
  return fromRoot === "" || (!isAbsolute(fromRoot) && !fromRoot.split(/[\\/]/).includes(".."));
}

/**
 * Why a scratch folder may not be used, or nothing. The worker may write its
 * whole scratch folder, so the folder must sit apart from every Project root,
 * the home folder and Octant's data, in either direction, and must not be a
 * shared temporary root (or hold one) that other processes write into.
 */
export function scriptedWorkflowScratchRefusal(
  folder: string,
  roots: {
    readonly protectedRoots: ReadonlyArray<string>;
    readonly sharedTemporaryRoots: ReadonlyArray<string>;
  },
): string | undefined {
  if (!isAbsolute(folder)) return "The scratch folder is not an absolute path.";
  for (const root of roots.protectedRoots) {
    if (isInsideOrEqual(folder, root) || isInsideOrEqual(root, folder)) {
      return "The scratch folder overlaps a Project, the home folder or Octant's data.";
    }
  }
  for (const root of roots.sharedTemporaryRoots) {
    if (isInsideOrEqual(root, folder)) {
      return "The scratch folder is a shared temporary folder.";
    }
  }
  return undefined;
}

/** The temporary roots every process on the host shares, as each platform spells them. */
export function sharedTemporaryRoots(tmpdir: string): ReadonlyArray<string> {
  return [...new Set([tmpdir, "/tmp", "/var/tmp", "/private/tmp", "/private/var/tmp"])];
}

export interface ScriptedWorkflowWorkerLauncherOptions {
  readonly processPort: ExtensionProcessPort;
  readonly platform: NodeJS.Platform;
  readonly runtime: ScriptedWorkflowRuntimeResolution;
  /** The built worker: `dist/scriptedWorkflowWorker.mjs`. */
  readonly workerEntryPoint: string;
  /** Where each activation's folder is made. */
  readonly temporaryRoot: string;
  /** Project roots, the home folder and Octant's data. */
  readonly protectedRoots: () => ReadonlyArray<string>;
  readonly sharedTemporaryRoots: ReadonlyArray<string>;
}

export type ScriptedWorkflowWorkerLaunch =
  | { readonly status: "started"; readonly worker: ScriptedWorkflowWorkerChannel }
  | {
      readonly status: "refused";
      readonly reason: ScriptedWorkflowLaunchRefusal;
      readonly message: string;
    };

/** A fixed identity: the worker is the host's own, never a plugin's. */
const WORKER_IDENTITY = {
  extensionId: "6f2c1a4e-0a57-4c1e-9d3b-5c0f0e7a1b20",
  packageId: "6f2c1a4e-0a57-4c1e-9d3b-5c0f0e7a1b21",
  componentId: "scripted-workflow-worker",
  version: "1",
} as const;

const STDERR_BYTES = 64 * 1024;

/** Finish the previous host's cleanup before any new worker can write a receipt. */
export async function openScriptedWorkflowWorkerPort(
  dataDirectory: string,
): Promise<ExtensionProcessPort> {
  if (process.platform !== "linux" && process.platform !== "darwin") {
    return createNodeExtensionProcessPort();
  }
  const port = createNodeExtensionProcessPort({
    receiptDirectory: join(dataDirectory, "workflows", "worker-receipts"),
  });
  const receipts = await port.receipts();
  await Promise.all(
    receipts.map(async (receipt) => {
      if (
        receipt.extensionId !== WORKER_IDENTITY.extensionId ||
        receipt.packageId !== WORKER_IDENTITY.packageId ||
        receipt.componentId !== WORKER_IDENTITY.componentId
      ) {
        return;
      }
      if (receipt.stop === undefined) throw new Error("Cannot stop a previous workflow worker.");
      await receipt.stop();
      await receipt.remove?.();
    }),
  );
  return port;
}

/**
 * Removes an activation's folder after its process has exited. A script may
 * leave a folder in scratch it made read-only, which `rm` cannot empty, so a
 * failed removal makes every real directory writable and tries once more. It
 * walks with `lstat` and never follows a link the script left. A folder that
 * still cannot be removed is left behind rather than failing the caller.
 */
export async function removeScriptedWorkflowFolder(folder: string): Promise<boolean> {
  const remove = () =>
    rm(folder, { recursive: true, force: true }).then(
      () => true,
      () => false,
    );
  if (await remove()) return true;
  const unlock = async (directory: string): Promise<void> => {
    await chmod(directory, 0o700).catch(() => undefined);
    const names = await readdir(directory).catch(() => []);
    for (const name of names) {
      const path = join(directory, name);
      const stat = await lstat(path).catch(() => undefined);
      if (stat?.isDirectory() === true) await unlock(path);
    }
  };
  await unlock(folder);
  return remove();
}

export class ScriptedWorkflowWorkerLauncher {
  readonly #options: ScriptedWorkflowWorkerLauncherOptions;
  #digest: Promise<string> | undefined;

  constructor(options: ScriptedWorkflowWorkerLauncherOptions) {
    this.#options = options;
  }

  async launch(instanceId: string): Promise<ScriptedWorkflowWorkerLaunch> {
    const options = this.#options;
    if (options.platform !== "darwin" && options.platform !== "linux") {
      return {
        status: "refused",
        reason: "unsupported-platform",
        message: "Workflows are not supported on this platform yet.",
      };
    }
    if (options.runtime.status === "refused") {
      return {
        status: "refused",
        reason: options.runtime.reason,
        message: "No Node runtime with TypeScript stripping is available for workflows.",
      };
    }
    let activationFolder: string;
    try {
      activationFolder = await mkdtemp(
        join(await realpath(options.temporaryRoot), "octant-scripted-workflow-"),
      );
    } catch {
      return {
        status: "refused",
        reason: "runtime-unavailable",
        message: "The worker's scratch folder could not be made.",
      };
    }
    const scratch = join(activationFolder, "scratch");
    const root = join(activationFolder, "root");
    let refusal: string | undefined;
    try {
      // Compared as real paths: on macOS the temporary root is under
      // `/private/var`, which a root spelled `/var/...` would never match.
      const real = (path: string) => realpath(path).catch(() => path);
      refusal = scriptedWorkflowScratchRefusal(activationFolder, {
        protectedRoots: await Promise.all(options.protectedRoots().map(real)),
        sharedTemporaryRoots: await Promise.all(options.sharedTemporaryRoots.map(real)),
      });
    } catch {
      refusal = "The protected folders could not be read.";
    }
    if (refusal !== undefined) {
      await removeScriptedWorkflowFolder(activationFolder);
      return { status: "refused", reason: "runtime-unavailable", message: refusal };
    }
    const controller = new AbortController();
    let handle: ExtensionProcessHandle;
    try {
      await mkdir(scratch, { mode: 0o700 });
      // The read-only root the sandbox binds as the worker's own folder:
      // empty, so the worker reads only its runtime and staged bootstrap.
      await mkdir(root, { mode: 0o500 });
      handle = await options.processPort.start({
        ...WORKER_IDENTITY,
        digest: await this.#entryDigest(),
        command: options.runtime.path,
        args: [...SCRIPTED_WORKFLOW_WORKER_ARGS, options.workerEntryPoint],
        cwd: root,
        env: {},
        maxOutputBytes: STDERR_BYTES,
        signal: controller.signal,
        readiness: "spawn",
        sandbox: {
          kind: "scripted-workflow-worker",
          runtime: "electron-node",
          instanceId,
          packageRoot: root,
          temporaryDirectory: scratch,
          workerEntryPoint: options.workerEntryPoint,
        },
      });
    } catch {
      controller.abort();
      await removeScriptedWorkflowFolder(activationFolder);
      return {
        status: "refused",
        reason: "runtime-unavailable",
        message: "The worker could not be started under its sandbox.",
      };
    }
    return {
      status: "started",
      worker: new ScriptedWorkflowWorkerChannel(handle, async () => {
        controller.abort();
        await removeScriptedWorkflowFolder(activationFolder);
      }),
    };
  }

  #entryDigest(): Promise<string> {
    const digest = (this.#digest ??= readFile(this.#options.workerEntryPoint).then(
      (bytes) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
    ));
    // A failed read, such as during a development rebuild, is tried again next launch.
    digest.catch(() => {
      if (this.#digest === digest) this.#digest = undefined;
    });
    return digest;
  }
}

export type ScriptedWorkflowChannelEvent =
  | { readonly kind: "message"; readonly message: ScriptedWorkflowWorkerMessage }
  | { readonly kind: "broken"; readonly reason: string }
  | { readonly kind: "exited" };

/**
 * One worker process's framed, schema-decoded stdio. Events arrive in order:
 * every message the worker wrote before it exited, then a break or the exit,
 * once. The scratch folder is removed after the process has exited.
 */
export class ScriptedWorkflowWorkerChannel {
  readonly #handle: ExtensionProcessHandle;
  readonly #reader = new ScriptedWorkflowFrameReader();
  readonly #listeners = new Set<(event: ScriptedWorkflowChannelEvent) => void>();
  readonly #queued: ScriptedWorkflowChannelEvent[] = [];
  readonly exited: Promise<void>;
  #closed = false;

  constructor(handle: ExtensionProcessHandle, cleanup: () => Promise<void>) {
    this.#handle = handle;
    const stdout = handle.stdout;
    let outputEnded = stdout === undefined;
    const outputDone = new Promise<void>((resolve) => {
      if (stdout === undefined) return resolve();
      stdout.setEncoding("utf8");
      stdout.on("data", (chunk: string) => this.#read(chunk));
      stdout.once("end", () => resolve());
      stdout.once("close", () => resolve());
      stdout.once("error", () => resolve());
    }).then(() => {
      outputEnded = true;
    });
    handle.stdin?.on("error", () => undefined);
    this.exited = handle.wait
      .then(() => (outputEnded ? undefined : outputDone))
      .then(() => this.#emit({ kind: "exited" }))
      .then(cleanup, cleanup);
  }

  get pid(): number {
    return this.#handle.pid;
  }

  /** Events so far are delivered at once, in order. */
  listen(listener: (event: ScriptedWorkflowChannelEvent) => void): void {
    this.#listeners.add(listener);
    for (const event of this.#queued.splice(0)) listener(event);
  }

  send(message: ScriptedWorkflowHostMessage): boolean {
    const stdin = this.#handle.stdin;
    if (this.#closed || stdin === undefined || stdin.destroyed) return false;
    const framed = encodeScriptedWorkflowFrames(message);
    if (framed.status === "too-large") return false;
    for (const line of framed.lines) stdin.write(line);
    return true;
  }

  /** Ends the process; reading stops at once, so nothing it writes later is seen. */
  stop(): Promise<void> {
    this.#closed = true;
    return this.#handle.stop().then(
      () => this.exited,
      () => this.exited,
    );
  }

  #read(chunk: string): void {
    if (this.#closed) return;
    const read = this.#reader.push(chunk);
    for (const raw of read.messages) {
      let message: ScriptedWorkflowWorkerMessage;
      try {
        message = decodeScriptedWorkflowWorkerMessage(raw);
      } catch {
        this.#emit({ kind: "broken", reason: "A worker message does not match its schema." });
        return;
      }
      this.#emit({ kind: "message", message });
      if (this.#closed) return;
    }
    if (read.broken !== undefined) this.#emit({ kind: "broken", reason: read.broken });
  }

  #emit(event: ScriptedWorkflowChannelEvent): void {
    if (this.#closed && event.kind !== "exited") return;
    if (event.kind !== "message") this.#closed = true;
    if (this.#listeners.size === 0) {
      this.#queued.push(event);
      return;
    }
    for (const listener of this.#listeners) listener(event);
  }
}
