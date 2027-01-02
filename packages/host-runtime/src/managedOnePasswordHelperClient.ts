import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  MANAGED_ONEPASSWORD_IDLE_TIMEOUT_MS,
  MANAGED_ONEPASSWORD_MAX_IPC_LINE_BYTES,
  MANAGED_ONEPASSWORD_REQUEST_TIMEOUT_MS,
  sanitizedManagedHelperEnv,
  type ManagedHelperErrorCode,
  type ManagedHelperItemOverview,
  type ManagedHelperRequest,
  type ManagedHelperResponse,
  type ManagedVaultInspection,
} from "./managedOnePasswordProtocol";

export type ManagedHelperInspectResult =
  | { readonly status: "ok"; readonly inspection: ManagedVaultInspection }
  | { readonly status: ManagedHelperErrorCode };

export type ManagedHelperListItemsResult =
  | {
      readonly status: "ok";
      readonly items: ReadonlyArray<ManagedHelperItemOverview>;
      readonly truncated: boolean;
    }
  | { readonly status: ManagedHelperErrorCode };

export type ManagedHelperReadFieldResult =
  | { readonly status: "read"; readonly value: string }
  | { readonly status: ManagedHelperErrorCode };

/**
 * Abstraction over the isolated read-only 1Password helper so broker and store
 * tests can inject a deterministic fake vault without live credentials.
 */
export interface ManagedOnePasswordBackend {
  readonly inspectVaults: (
    session: { readonly key: string; readonly token: string },
    signal?: AbortSignal,
  ) => Promise<ManagedHelperInspectResult>;
  readonly listItems: (
    session: { readonly key: string; readonly token: string },
    vaultId: string,
    signal?: AbortSignal,
  ) => Promise<ManagedHelperListItemsResult>;
  readonly readField: (
    session: { readonly key: string; readonly token: string },
    input: {
      readonly vaultId: string;
      readonly itemId: string;
      readonly fieldId: string;
      readonly otp?: boolean;
    },
    signal?: AbortSignal,
  ) => Promise<ManagedHelperReadFieldResult>;
  /** Immediately SIGKILLs any warm helper process and cancels queued work. */
  readonly dispose: () => void;
  /** Permanently closes the backend so no future or queued work can spawn a helper. */
  readonly close?: () => void;
}

export interface WarmOnePasswordHelperOptions {
  /** Path to the built `.mjs` helper or dev `.ts` entry point. */
  readonly entryPoint?: string;
  readonly runtimeExecutable?: string;
  readonly runtimeArgs?: ReadonlyArray<string>;
  readonly env?: NodeJS.ProcessEnv;
  readonly requestTimeoutMs?: number;
  readonly idleTimeoutMs?: number;
  readonly spawnProcess?: (
    command: string,
    args: ReadonlyArray<string>,
    options: { readonly env: NodeJS.ProcessEnv },
  ) => ChildProcess;
}

export function defaultManagedOnePasswordHelperEntryPoint(): string {
  const sameDirectoryBuilt = fileURLToPath(
    new URL("./managedOnePasswordHelper.mjs", import.meta.url),
  );
  if (existsSync(sameDirectoryBuilt)) return sameDirectoryBuilt;
  return fileURLToPath(new URL("./managedOnePasswordHelperMain.ts", import.meta.url));
}

function defaultRuntimeCommand(entryPoint: string): {
  readonly executable: string;
  readonly args: ReadonlyArray<string>;
  readonly electronRunAsNode: boolean;
} {
  const isElectron = process.versions["electron"] !== undefined;
  if (isElectron) {
    return {
      executable: process.execPath,
      args: [entryPoint],
      electronRunAsNode: true,
    };
  }
  return {
    executable: process.execPath,
    args: [entryPoint],
    electronRunAsNode: false,
  };
}

interface ActiveHelperProcess {
  readonly sessionKey: string;
  readonly child: ChildProcess;
  readonly send: (
    request: ManagedHelperRequest,
    timeoutMs: number,
    signal?: AbortSignal,
  ) => Promise<ManagedHelperResponse>;
  readonly kill: () => void;
  readonly isAlive: () => boolean;
}

/**
 * Warm reusable killable helper manager.
 *
 * Keeps at most one warm helper process for the active `(accountId, revision)`
 * so each approved lookup costs 1 HTTP request instead of a 7-request cold
 * authentication handshake, while preserving:
 * - stdin-only Service Account token delivery (never argv or env)
 * - zero inherited `OP_*` / `OCTANT_*` variables
 * - hard `SIGKILL` request deadlines (default 15 s)
 * - automatic idle shutdown (default 5 min, unref'd timer)
 * - immediate `SIGKILL` on unlink, token rotation, abort, or broker close
 */
export function createWarmOnePasswordHelperBackend(
  options: WarmOnePasswordHelperOptions = {},
): ManagedOnePasswordBackend {
  const requestTimeoutMs = options.requestTimeoutMs ?? MANAGED_ONEPASSWORD_REQUEST_TIMEOUT_MS;
  const idleTimeoutMs = options.idleTimeoutMs ?? MANAGED_ONEPASSWORD_IDLE_TIMEOUT_MS;
  const spawnProcess =
    options.spawnProcess ??
    ((command, args, spawnOptions) =>
      spawn(command, [...args], {
        env: spawnOptions.env,
        stdio: ["pipe", "pipe", "pipe"],
        shell: false,
        windowsHide: true,
      }));

  let active: ActiveHelperProcess | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let disposalGeneration = 0;
  let closed = false;

  const clearIdleTimer = (): void => {
    if (idleTimer !== undefined) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
  };

  const killActive = (): void => {
    clearIdleTimer();
    const current = active;
    active = undefined;
    current?.kill();
  };

  const scheduleIdleTimer = (): void => {
    clearIdleTimer();
    if (active === undefined || idleTimeoutMs <= 0) return;
    idleTimer = setTimeout(() => {
      killActive();
    }, idleTimeoutMs);
    idleTimer.unref();
  };

  const spawnHelper = (sessionKey: string): ActiveHelperProcess => {
    const entryPoint = options.entryPoint ?? defaultManagedOnePasswordHelperEntryPoint();
    const defaults = defaultRuntimeCommand(entryPoint);
    const command = options.runtimeExecutable ?? defaults.executable;
    const args = options.runtimeArgs ?? defaults.args;
    const env = sanitizedManagedHelperEnv(options.env ?? process.env, {
      electronRunAsNode: options.runtimeExecutable === undefined && defaults.electronRunAsNode,
    });
    const child = spawnProcess(command, args, { env });

    let alive = true;
    let stdoutBuffer = "";
    let stderrBytes = 0;
    let pending:
      | {
          readonly id: string;
          readonly resolve: (response: ManagedHelperResponse) => void;
          readonly reject: (error: Error) => void;
        }
      | undefined;

    const failPendingAndKill = (reason: string): void => {
      if (alive) {
        alive = false;
        try {
          child.kill("SIGKILL");
        } catch {
          // Process may already be gone.
        }
      }
      if (active?.child === child) active = undefined;
      const waiter = pending;
      pending = undefined;
      waiter?.reject(new Error(reason));
    };

    child.stdin?.on("error", () => failPendingAndKill("Managed 1Password helper stdin error."));

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdoutBuffer += chunk;
      if (Buffer.byteLength(stdoutBuffer, "utf8") > MANAGED_ONEPASSWORD_MAX_IPC_LINE_BYTES) {
        stdoutBuffer = "";
        failPendingAndKill("Managed 1Password helper output exceeded the bound.");
        return;
      }
      const newlineIndex = stdoutBuffer.indexOf("\n");
      if (newlineIndex === -1) return;
      const line = stdoutBuffer.slice(0, newlineIndex);
      stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
      if (stdoutBuffer.length > 0) {
        stdoutBuffer = "";
        failPendingAndKill("Managed 1Password helper emitted unexpected pipelined output.");
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        failPendingAndKill("Managed 1Password helper emitted malformed output.");
        return;
      }
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        Array.isArray(parsed) ||
        typeof (parsed as { id?: unknown }).id !== "string" ||
        typeof (parsed as { ok?: unknown }).ok !== "boolean"
      ) {
        failPendingAndKill("Managed 1Password helper emitted an invalid response.");
        return;
      }
      const response = parsed as ManagedHelperResponse;
      if (pending === undefined || response.id !== pending.id) {
        failPendingAndKill("Managed 1Password helper answered an unexpected request id.");
        return;
      }
      const waiter = pending;
      pending = undefined;
      waiter.resolve(response);
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      stderrBytes += chunk.byteLength;
      if (stderrBytes > 16 * 1_024) {
        failPendingAndKill("Managed 1Password helper stderr exceeded the bound.");
      }
    });

    child.once("error", () => failPendingAndKill("Managed 1Password helper failed to start."));
    child.once("close", () => failPendingAndKill("Managed 1Password helper exited."));

    return {
      sessionKey,
      child,
      isAlive: () => alive && child.exitCode === null && child.signalCode === null,
      kill: () => failPendingAndKill("Managed 1Password helper terminated."),
      send: (request, timeoutMs, signal) =>
        new Promise<ManagedHelperResponse>((resolve, reject) => {
          if (
            !alive ||
            pending !== undefined ||
            child.stdin === null ||
            child.stdin.destroyed ||
            !child.stdin.writable
          ) {
            reject(new Error("Managed 1Password helper is unavailable."));
            return;
          }
          if (signal?.aborted === true) {
            reject(new Error("Managed 1Password request was aborted."));
            return;
          }
          let settled = false;
          const cleanup = () => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", onAbort);
          };
          const onAbort = () => {
            if (settled) return;
            settled = true;
            cleanup();
            failPendingAndKill("Managed 1Password request aborted.");
            reject(new Error("Managed 1Password request aborted."));
          };
          const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            cleanup();
            failPendingAndKill("Managed 1Password request timed out.");
            reject(new Error("Managed 1Password request timed out."));
          }, timeoutMs);
          signal?.addEventListener("abort", onAbort, { once: true });
          pending = {
            id: request.id,
            resolve: (response) => {
              if (settled) return;
              settled = true;
              cleanup();
              resolve(response);
            },
            reject: (error) => {
              if (settled) return;
              settled = true;
              cleanup();
              reject(error);
            },
          };
          const payload = Buffer.from(`${JSON.stringify(request)}\n`, "utf8");
          child.stdin.write(payload, (error) => {
            payload.fill(0);
            if (error !== null && error !== undefined) {
              failPendingAndKill("Managed 1Password helper stdin write failed.");
            }
          });
        }),
    };
  };

  const runSerialized = async <T>(
    session: { readonly key: string; readonly token: string },
    execute: (helper: ActiveHelperProcess) => Promise<T>,
    onError: (code: ManagedHelperErrorCode) => T,
    signal?: AbortSignal,
  ): Promise<T> => {
    if (closed || signal?.aborted === true) {
      return onError("unavailable");
    }
    const startDisposalGeneration = disposalGeneration;
    const isCancelled = (): boolean =>
      closed || disposalGeneration !== startDisposalGeneration || signal?.aborted === true;

    const task = queue.then(async (): Promise<T> => {
      if (isCancelled()) return onError("unavailable");
      clearIdleTimer();
      try {
        if (active === undefined || !active.isAlive() || active.sessionKey !== session.key) {
          killActive();
          if (isCancelled()) return onError("unavailable");
          const fresh = spawnHelper(session.key);
          active = fresh;
          const initResponse = await fresh.send(
            { id: randomUUID(), op: "init", token: session.token },
            requestTimeoutMs,
            signal,
          );
          if (isCancelled()) {
            killActive();
            return onError("unavailable");
          }
          if (!initResponse.ok) {
            killActive();
            return onError(initResponse.error);
          }
        }
        const current = active;
        if (current === undefined || isCancelled()) {
          killActive();
          return onError("unavailable");
        }
        const result = await execute(current);
        if (isCancelled()) {
          killActive();
          return onError("unavailable");
        }
        scheduleIdleTimer();
        return result;
      } catch {
        killActive();
        return onError("unavailable");
      }
    });
    queue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  };

  return {
    inspectVaults: (session, signal) =>
      runSerialized<ManagedHelperInspectResult>(
        session,
        async (helper) => {
          const response = await helper.send(
            { id: randomUUID(), op: "inspect-vaults" },
            requestTimeoutMs,
            signal,
          );
          if (!response.ok) return { status: response.error };
          if (response.op !== "inspect-vaults") return { status: "unavailable" };
          return { status: "ok", inspection: response.inspection };
        },
        (code) => ({ status: code }),
        signal,
      ),
    listItems: (session, vaultId, signal) =>
      runSerialized<ManagedHelperListItemsResult>(
        session,
        async (helper) => {
          const response = await helper.send(
            { id: randomUUID(), op: "list-items", vaultId },
            requestTimeoutMs,
            signal,
          );
          if (!response.ok) return { status: response.error };
          if (response.op !== "list-items") return { status: "unavailable" };
          return { status: "ok", items: response.items, truncated: response.truncated };
        },
        (code) => ({ status: code }),
        signal,
      ),
    readField: (session, input, signal) =>
      runSerialized<ManagedHelperReadFieldResult>(
        session,
        async (helper) => {
          const response = await helper.send(
            {
              id: randomUUID(),
              op: "read-field",
              vaultId: input.vaultId,
              itemId: input.itemId,
              fieldId: input.fieldId,
              ...(input.otp === undefined ? {} : { otp: input.otp }),
            },
            requestTimeoutMs,
            signal,
          );
          if (!response.ok) return { status: response.error };
          if (response.op !== "read-field") return { status: "unavailable" };
          return { status: "read", value: response.value };
        },
        (code) => ({ status: code }),
        signal,
      ),
    dispose: () => {
      disposalGeneration += 1;
      killActive();
    },
    close: () => {
      closed = true;
      disposalGeneration += 1;
      killActive();
    },
  };
}
