import { spawn, type ChildProcess } from "node:child_process";
import { dirname } from "node:path";
import type { ProviderFailure } from "@octant/contracts";
import { makeBoundedProviderStderr } from "./providerProcessDiagnostic";
import { childProcessEnvironment } from "../childProcessEnvironment";
import { nothingLeftToSignal } from "../process/processGroupRunningMember";

export { providerCliUpdateArgs } from "@octant/domain";

/**
 * Provider-owned update and install entry points. An update runs through the
 * configured absolute binary's own update subcommand. The only download is a
 * first install the person starts for Claude Code or Codex, which runs the
 * maker's own installer script (`providerCliInstall.ts`); Octant itself never
 * copies or replaces a provider executable.
 *
 * This spawn is the documented updater-authority exception, not a
 * silent unconstrained launch. Session work stays under Seatbelt/Bubblewrap;
 * an explicit updater or installer has to write its own installation tree, so
 * it inherits the host environment, with the binary's folder (an update) or
 * the home folder (an install) as cwd.
 */
export interface ProviderCliUpdateInput {
  readonly binaryPath: string;
  readonly args: ReadonlyArray<string>;
  readonly environment?: NodeJS.ProcessEnv;
  /** Absent, the binary's own folder. */
  readonly cwd?: string;
  /** Aborting ends the process tree, as a timeout does, and rejects. */
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly terminationGraceMs?: number;
  readonly processGroupExists?: (pid: number) => boolean;
  readonly killProcessGroup?: (pid: number, signal: NodeJS.Signals) => void;
}

export interface ProviderCliUpdateOutput {
  readonly output: string;
  readonly exitCode: number;
}

const MAX_OUTPUT_BYTES = 16_384;
const DEFAULT_TIMEOUT_MS = 120_000;
const TIMEOUT_TERMINATION_GRACE_MS = 1_000;
export const PROVIDER_CLI_UPDATE_UNCONFIRMED_MESSAGE =
  "Provider CLI update did not confirm that the updater process tree exited. Restart Octant before another update or session on this CLI.";

export function isProviderCliUpdateTerminationUnconfirmed(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  if ("message" in error && error.message === PROVIDER_CLI_UPDATE_UNCONFIRMED_MESSAGE) return true;
  const diagnostic = "diagnostic" in error ? error.diagnostic : undefined;
  return (
    typeof diagnostic === "object" &&
    diagnostic !== null &&
    "kind" in diagnostic &&
    diagnostic.kind === "cleanup-unconfirmed"
  );
}

export async function runProviderCliUpdate(
  input: ProviderCliUpdateInput,
): Promise<ProviderCliUpdateOutput> {
  const graceMs = input.terminationGraceMs ?? TIMEOUT_TERMINATION_GRACE_MS;
  return await new Promise((resolve, reject) => {
    const child = spawn(input.binaryPath, [...input.args], {
      cwd: input.cwd ?? dirname(input.binaryPath),
      detached: process.platform !== "win32",
      // A provider's updater is third-party code. It gets the host's
      // environment without the broker addresses, tokens and bridge secret the
      // desktop handed this server: with them it could call a broker directly
      // and act outside every approval and evidence path.
      env: childProcessEnvironment(input.environment ?? process.env),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const pid = child.pid;
    if (pid === undefined) {
      reject(failure("unavailable", "Provider CLI update could not start."));
      return;
    }
    const groupExists = (): boolean =>
      input.processGroupExists === undefined
        ? defaultProcessGroupExists(pid)
        : input.processGroupExists(pid);
    const killGroup = (signal: NodeJS.Signals) => {
      if (input.killProcessGroup !== undefined) input.killProcessGroup(pid, signal);
      else defaultKillProcessGroup(child, pid, signal);
    };
    const decoder = new TextDecoder("utf8");
    const boundedStderr = makeBoundedProviderStderr();
    const captured: Uint8Array[] = [];
    let capturedBytes = 0;
    let settled = false;
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      void terminateTree("timeout");
    }, input.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const capture = (chunk: Buffer | string) => {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (capturedBytes >= MAX_OUTPUT_BYTES) return;
      const remaining = MAX_OUTPUT_BYTES - capturedBytes;
      const taken = bytes.byteLength > remaining ? bytes.subarray(0, remaining) : bytes;
      captured.push(taken);
      capturedBytes += taken.byteLength;
    };
    const settle = (result: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      result();
    };
    const capturedText = () => decoder.decode(Buffer.concat(captured, capturedBytes));
    // Timeout and child closure may arrive together. A second SIGTERM can
    // kill a parent whose one-shot handler was consumed by the first signal,
    // before it reaps its descendants. Both paths must await the same cleanup.
    let cleanup: Promise<"released" | "unconfirmed" | "denied"> | undefined;
    const releaseTree = () =>
      (cleanup ??= ensureProcessTreeExited(groupExists, killGroup, graceMs));
    let stopped = false;
    const terminateTree = async (reason: "timeout" | "close" | "stop") => {
      const released = await releaseTree();
      if (reason === "stop" || stopped) {
        settle(() =>
          reject({
            ...failure("interrupted", "Provider CLI process was stopped."),
            diagnostic: {
              stage: "update",
              kind: released === "released" ? "signaled" : "cleanup-unconfirmed",
            },
          }),
        );
        return;
      }
      if (reason === "timeout" || timedOut) {
        // A timeout reports as a timeout. A grace window that expires while
        // the OS reaps a SIGKILLed tree is a slow reap, and telling that
        // person to restart Octant is a false alarm. Inspection or signaling
        // that was denied is different: the tree may still be running, so the
        // diagnostic keeps cleanup-unconfirmed and the executable claim stays
        // held even though the sentence the person reads is still a timeout.
        const signalingDenied = released === "denied";
        settle(() =>
          reject({
            ...failure("unavailable", "Provider CLI update timed out."),
            diagnostic: {
              stage: "update",
              kind: signalingDenied ? "cleanup-unconfirmed" : "timed-out",
              ...(boundedStderr.context() === undefined
                ? {}
                : { stderrContext: boundedStderr.context() }),
            },
          }),
        );
        return;
      }
      if (released !== "released") {
        settle(() =>
          reject({
            ...failure("unavailable", PROVIDER_CLI_UPDATE_UNCONFIRMED_MESSAGE),
            diagnostic: { stage: "cleanup", kind: "cleanup-unconfirmed" },
          }),
        );
        return;
      }
    };
    const stop = () => {
      stopped = true;
      void terminateTree("stop");
    };
    if (input.signal?.aborted === true) stop();
    else input.signal?.addEventListener("abort", stop, { once: true });
    child.once("close", () => input.signal?.removeEventListener("abort", stop));
    child.stdout.on("data", capture);
    child.stderr.on("data", boundedStderr.append);
    child.once("error", () => {
      if (settled || timedOut) return;
      settle(() =>
        reject({
          ...failure("unavailable", "Provider CLI update could not start."),
          diagnostic: { stage: "update", kind: "spawn-failed" },
        }),
      );
    });
    child.once("close", (exitCode, signal) => {
      if (settled) return;
      void (async () => {
        if (stopped) {
          await terminateTree("stop");
          return;
        }
        if (timedOut) {
          await terminateTree("timeout");
          return;
        }
        const released = await releaseTree();
        if (timedOut) {
          await terminateTree("timeout");
          return;
        }
        if (released !== "released") {
          settle(() =>
            reject({
              ...failure("unavailable", PROVIDER_CLI_UPDATE_UNCONFIRMED_MESSAGE),
              diagnostic: { stage: "cleanup", kind: "cleanup-unconfirmed" },
            }),
          );
          return;
        }
        if (exitCode === null || exitCode !== 0) {
          settle(() =>
            reject({
              ...failure("provider-failed", "Provider CLI update failed."),
              diagnostic: {
                stage: "update",
                kind: exitCode === null ? "signaled" : "exited",
                ...(exitCode === null ? {} : { exitCode }),
                ...(signal === null ? {} : { signal }),
                ...(boundedStderr.context() === undefined
                  ? {}
                  : { stderrContext: boundedStderr.context() }),
              },
            }),
          );
          return;
        }
        settle(() => resolve({ output: capturedText(), exitCode }));
      })();
    });
  });
}

async function ensureProcessTreeExited(
  groupExists: () => boolean,
  killGroup: (signal: NodeJS.Signals) => void,
  graceMs: number,
): Promise<"released" | "unconfirmed" | "denied"> {
  try {
    if (!groupExists()) return "released";
    killGroup("SIGTERM");
    if (await waitUntilReleased(groupExists, graceMs)) return "released";
    killGroup("SIGKILL");
    if (await waitUntilReleased(groupExists, graceMs)) return "released";
    return "unconfirmed";
  } catch {
    // An OS refusal to inspect or signal the group cannot establish cleanup.
    // This is distinct from a slow reap: the tree may still be running.
    return "denied";
  }
}

async function waitUntilReleased(groupExists: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (groupExists()) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return true;
}

function defaultProcessGroupExists(pid: number): boolean {
  try {
    process.kill(process.platform === "win32" ? pid : -pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (nothingLeftToSignal(error, pid)) return false;
    if (code === "EPERM") return true;
    throw error;
  }
}

function defaultKillProcessGroup(child: ChildProcess, pid: number, signal: NodeJS.Signals): void {
  if (process.platform === "win32") {
    // Same tree kill the GitHub ports use: SIGTERM cannot target a process group here.
    void spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
    return;
  }
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if (!nothingLeftToSignal(error, pid)) throw error;
    child.kill(signal);
  }
}

function failure(category: ProviderFailure["category"], message: string): ProviderFailure {
  return { category, message };
}
