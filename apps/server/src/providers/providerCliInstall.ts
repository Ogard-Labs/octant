/**
 * Installing a missing provider CLI on the person's click.
 *
 * The host fetches the maker's installer script itself (HTTPS only, through
 * every redirect, at most 1 MiB), writes it to a fresh folder under Octant's
 * data folder, and runs that file with no arguments: `bash` (Claude Code) or
 * `sh` (Codex) on macOS and Linux, `powershell.exe -File` on Windows. No
 * shell command string, no pipe, stdin closed. Codex's script is told not to
 * prompt. Octant cannot check either script; each checks the SHA-256 of the
 * release it downloads against its maker's manifest (read 2026-12-09). The
 * installer runs unconfined, as the provider's own updater does, because it
 * writes its own installation tree, with the home folder as its working
 * folder and a 15-minute limit; its output is read and dropped, and never
 * reaches a client. The install is done only when a scan finds the runtime.
 * The host answers within two minutes, `installing` if it is still running,
 * and a client asks again, waiting, on the same installer.
 * Nothing is journaled; one log line names the runtime and the outcome.
 */
import type {
  DiscoveryCandidate,
  ProviderCliInstallDriverKind,
  ProviderCliInstallFailureReason,
  ProviderRegistryCommandResult,
} from "@octant/contracts";
import { providerCliInstallPlan } from "@octant/domain";
import { constants } from "node:fs";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { delimiter, isAbsolute, join } from "node:path";
import {
  isProviderCliUpdateTerminationUnconfirmed,
  runProviderCliUpdate,
} from "./providerCliUpdate";

export const PROVIDER_CLI_INSTALL_TIMEOUT_MS = 15 * 60_000;
export const MAX_INSTALLER_SCRIPT_BYTES = 1024 * 1024;
/**
 * The host answers an install within this long, under the host's 255-second
 * idle limit and a paired computer's 150-second one; a client asks again
 * while it is still installing.
 */
export const PROVIDER_CLI_INSTALL_ANSWER_WITHIN_MS = 120_000;
/** How long a finished install's outcome waits for the client that asked to ask again. */
const FINISHED_OUTCOME_KEPT_MS = 5 * 60_000;

type InstallResult = Extract<
  ProviderRegistryCommandResult,
  { readonly kind: "provider-cli-installed" }
>;

export type InstallerRun =
  | { readonly status: "exited"; readonly exitCode: number }
  | { readonly status: "failed-to-start" }
  | { readonly status: "timed-out" }
  | { readonly status: "stopped" }
  | { readonly status: "cleanup-unconfirmed" };

export interface ProviderCliInstallPorts {
  readonly platform: string;
  /** The Package downloads switch: off, nothing is sent. */
  readonly isFetchAllowed: () => boolean;
  /** HTTPS only, redirects included, at most `maxBytes`; undefined on any failure. */
  readonly fetchScript: (
    url: string,
    maxBytes: number,
    signal: AbortSignal,
  ) => Promise<Uint8Array | undefined>;
  /** A program on `PATH`, as an absolute path. */
  readonly findExecutable: (name: string) => Promise<string | undefined>;
  /** Writes the script to a fresh folder and answers its path and how to remove it. */
  readonly writeScript: (
    bytes: Uint8Array,
    extension: string,
  ) => Promise<{ readonly path: string; readonly remove: () => Promise<void> }>;
  readonly run: (input: {
    readonly program: string;
    readonly args: ReadonlyArray<string>;
    readonly environment: Readonly<Record<string, string>>;
    readonly timeoutMs: number;
    readonly signal: AbortSignal;
  }) => Promise<InstallerRun>;
  /** The host's own runtime scan. */
  readonly scan: () => Promise<ReadonlyArray<DiscoveryCandidate>>;
  readonly log: (line: string) => void;
  /** Test seams for the answer deadline; real time otherwise. */
  readonly answerWithinMs?: number;
  readonly now?: () => number;
}

const SENTENCES: Record<ProviderCliInstallFailureReason, string> = {
  "fetches-off":
    "Package downloads are off, so Octant did not download the installer. Turn them on in Settings to install.",
  "installer-missing": "This computer has no program to run the installer.",
  "download-failed": "The installer could not be downloaded. Check the connection and try again.",
  stopped: "The install was stopped.",
  "timed-out": "The installer did not finish within 15 minutes, so Octant stopped it.",
  "installer-failed": "The installer did not finish. Try again, or install it from its maker.",
  "not-found-after-install":
    "The installer finished, but Octant cannot find the runtime yet. Look again, or restart Octant.",
  "cleanup-unconfirmed":
    "Octant could not confirm the installer stopped. Restart Octant before trying again.",
  "not-running": "No install of this runtime is running.",
};

const NAMES: Record<ProviderCliInstallDriverKind, string> = {
  claude: "Claude Code",
  codex: "Codex",
  antigravity: "Google Antigravity",
  grok: "Grok Build",
};

export interface ProviderCliInstaller {
  /**
   * A plain ask joins the install already running for that runtime or starts
   * one, never answering an earlier outcome, so Try again really retries. A
   * `waiting` ask never starts one: it joins the running install or answers
   * the last outcome, which is kept for every client that asks. Either answers
   * its outcome or, past the answer deadline, `installing`.
   */
  readonly install: (
    driverKind: ProviderCliInstallDriverKind,
    options?: { readonly waiting?: boolean },
  ) => Promise<InstallResult>;
  /** Ends a running install's process tree; false when none runs. */
  readonly stop: (driverKind: ProviderCliInstallDriverKind) => boolean;
  /** Ends every running install's process tree and waits, within a bound, for each to end. */
  readonly stopAll: () => Promise<void>;
}

export function makeProviderCliInstaller(ports: ProviderCliInstallPorts): ProviderCliInstaller {
  const found = async (driverKind: ProviderCliInstallDriverKind) =>
    (await ports.scan()).find((candidate) => candidate.driverKind === driverKind);

  const installed = (
    driverKind: ProviderCliInstallDriverKind,
    candidate: DiscoveryCandidate,
  ): InstallResult => ({
    kind: "provider-cli-installed",
    driverKind,
    status: "installed",
    ...(candidate.version === undefined ? {} : { version: candidate.version }),
  });

  const unsuccessful = (
    driverKind: ProviderCliInstallDriverKind,
    status: "refused" | "failed",
    reason: ProviderCliInstallFailureReason,
  ): InstallResult => ({
    kind: "provider-cli-installed",
    driverKind,
    status,
    reason,
    message: SENTENCES[reason],
  });

  const attempt = async (
    driverKind: ProviderCliInstallDriverKind,
    signal: AbortSignal,
  ): Promise<InstallResult> => {
    // Already there: nothing runs, and Add or the switch follows as after an install.
    const before = await found(driverKind);
    if (before !== undefined) return installed(driverKind, before);
    const plan = providerCliInstallPlan(driverKind, ports.platform);
    if (plan === undefined) return unsuccessful(driverKind, "refused", "installer-missing");
    if (!ports.isFetchAllowed()) return unsuccessful(driverKind, "refused", "fetches-off");
    const program = await ports.findExecutable(plan.program);
    if (program === undefined) return unsuccessful(driverKind, "refused", "installer-missing");
    const script = await ports.fetchScript(plan.scriptUrl, MAX_INSTALLER_SCRIPT_BYTES, signal);
    if (signal.aborted) return unsuccessful(driverKind, "failed", "stopped");
    if (script === undefined) return unsuccessful(driverKind, "failed", "download-failed");
    const file = await ports.writeScript(script, plan.scriptExtension);
    // A Stop while the script was being written must not start it.
    if (signal.aborted) {
      await file.remove().catch(() => undefined);
      return unsuccessful(driverKind, "failed", "stopped");
    }
    let run: InstallerRun;
    try {
      run = await ports.run({
        program,
        args: [...plan.argsBeforeScript, file.path],
        environment: plan.environment,
        timeoutMs: PROVIDER_CLI_INSTALL_TIMEOUT_MS,
        signal,
      });
    } finally {
      await file.remove().catch(() => undefined);
    }
    if (run.status === "stopped") return unsuccessful(driverKind, "failed", "stopped");
    if (run.status === "timed-out") return unsuccessful(driverKind, "failed", "timed-out");
    if (run.status === "cleanup-unconfirmed")
      return unsuccessful(driverKind, "failed", "cleanup-unconfirmed");
    if (run.status === "failed-to-start" || run.exitCode !== 0)
      return unsuccessful(driverKind, "failed", "installer-failed");
    const after = await found(driverKind);
    return after === undefined
      ? unsuccessful(driverKind, "failed", "not-found-after-install")
      : installed(driverKind, after);
  };

  const running = new Map<
    ProviderCliInstallDriverKind,
    { readonly controller: AbortController; readonly outcome: Promise<InstallResult> }
  >();
  // The last outcome of each runtime, kept so a client that asks again after
  // the install ended, a second window or a phone among them, is told how it
  // ended rather than that nothing runs. Only a plain ask replaces it.
  const finished = new Map<
    ProviderCliInstallDriverKind,
    { readonly result: InstallResult; readonly at: number }
  >();
  // A run whose process tree could not be confirmed ended may still be
  // writing the runtime's install tree; no new install starts until the host
  // restarts, as the CLI update holds its claim on the executable.
  const unconfirmed = new Set<ProviderCliInstallDriverKind>();
  // Once the host is closing, an ask that arrives late starts nothing it would leave running.
  let closing = false;
  const now = ports.now ?? Date.now;

  const start = (driverKind: ProviderCliInstallDriverKind) => {
    const controller = new AbortController();
    finished.delete(driverKind);
    const entry = {
      controller,
      // A port that throws (a full disk, a scan that cannot run) ends the
      // install as failed rather than leaving it running forever.
      outcome: attempt(driverKind, controller.signal)
        .catch(() => unsuccessful(driverKind, "failed", "installer-failed"))
        .then((result) => {
          running.delete(driverKind);
          finished.set(driverKind, { result, at: now() });
          if ("reason" in result && result.reason === "cleanup-unconfirmed")
            unconfirmed.add(driverKind);
          ports.log(
            `Installing ${NAMES[driverKind]}: ${"reason" in result ? `${result.status} (${result.reason})` : result.status}.`,
          );
          return result;
        }),
    };
    running.set(driverKind, entry);
    return entry;
  };

  return {
    install: async (driverKind, options) => {
      let entry = running.get(driverKind);
      if (entry === undefined) {
        if (options?.waiting === true) {
          const kept = finished.get(driverKind);
          if (kept !== undefined && now() - kept.at <= FINISHED_OUTCOME_KEPT_MS) return kept.result;
          finished.delete(driverKind);
          return unsuccessful(driverKind, "refused", "not-running");
        }
        if (unconfirmed.has(driverKind))
          return unsuccessful(driverKind, "refused", "cleanup-unconfirmed");
        if (closing) return unsuccessful(driverKind, "refused", "stopped");
        entry = start(driverKind);
      }
      const wait = new AbortController();
      const deadline = delay(
        ports.answerWithinMs ?? PROVIDER_CLI_INSTALL_ANSWER_WITHIN_MS,
        undefined,
        { signal: wait.signal },
      ).catch(() => undefined);
      try {
        const result = await Promise.race([entry.outcome, deadline]);
        if (result === undefined)
          return { kind: "provider-cli-installed", driverKind, status: "installing" };
        return result;
      } finally {
        wait.abort();
      }
    },
    stop: (driverKind) => {
      const entry = running.get(driverKind);
      if (entry === undefined) return false;
      entry.controller.abort();
      return true;
    },
    stopAll: async () => {
      closing = true;
      const entries = [...running.values()];
      if (entries.length === 0) return;
      for (const entry of entries) entry.controller.abort();
      // The bound must neither hold the closing process open (the Windows
      // package proof timed out on an owned process exit while an idle host
      // waited the full ten seconds) nor outlast the installers it waits on.
      const wait = new AbortController();
      try {
        await Promise.race([
          Promise.allSettled(entries.map((entry) => entry.outcome)),
          delay(STOP_ALL_WAIT_MS, undefined, { signal: wait.signal, ref: false }).catch(
            () => undefined,
          ),
        ]);
      } finally {
        wait.abort();
      }
    },
  };
}

/** A host closing waits this long for installers to end before it goes on. */
const STOP_ALL_WAIT_MS = 10_000;

const MAX_REDIRECTS = 5;
/** A download that stalls ends here rather than holding the install open. */
const SCRIPT_DOWNLOAD_TIMEOUT_MS = 60_000;

/**
 * Fetches over HTTPS only: each redirect is followed by hand and refused
 * unless it stays on HTTPS, and the body is cut off past `maxBytes`. Sends
 * nothing that names Octant or the person.
 */
export async function fetchHttpsScript(
  url: string,
  maxBytes: number,
  signal: AbortSignal,
  request: typeof fetch = fetch,
  timeoutMs: number = SCRIPT_DOWNLOAD_TIMEOUT_MS,
): Promise<Uint8Array | undefined> {
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  let next = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (URL.parse(next)?.protocol !== "https:") return undefined;
    const response = await request(next, { redirect: "manual", signal: bounded }).catch(
      () => undefined,
    );
    if (response === undefined) return undefined;
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      const target = location === null ? null : URL.parse(location, next);
      if (target === null) return undefined;
      next = target.toString();
      continue;
    }
    if (!response.ok || response.body === null) return undefined;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) return undefined;
        chunks.push(value);
      }
    } catch {
      return undefined;
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    return Buffer.concat(chunks, total);
  }
  return undefined;
}

/** The ports a real host installs with. */
export function makeProviderCliInstallLivePorts(options: {
  /** Octant's data folder; each script goes in a fresh folder under it. */
  readonly dataDirectory: string;
  readonly isFetchAllowed: () => boolean;
  readonly scan: () => Promise<ReadonlyArray<DiscoveryCandidate>>;
  readonly log: (line: string) => void;
}): ProviderCliInstallPorts {
  return {
    platform: process.platform,
    isFetchAllowed: options.isFetchAllowed,
    fetchScript: (url, maxBytes, signal) => fetchHttpsScript(url, maxBytes, signal),
    findExecutable: async (name) => {
      for (const directory of (process.env.PATH ?? "").split(delimiter)) {
        if (!isAbsolute(directory)) continue;
        const candidate = join(directory, name);
        try {
          await access(candidate, process.platform === "win32" ? constants.F_OK : constants.X_OK);
          return candidate;
        } catch {
          // Not in this folder.
        }
      }
      return undefined;
    },
    writeScript: async (bytes, extension) => {
      const parent = join(options.dataDirectory, "provider-cli-installers");
      await mkdir(parent, { recursive: true, mode: 0o700 });
      const folder = await mkdtemp(join(parent, "install-"));
      const path = join(folder, `install${extension}`);
      await writeFile(path, bytes, { mode: 0o600, flag: "wx" });
      return { path, remove: () => rm(folder, { recursive: true, force: true }) };
    },
    run: async (input) => {
      try {
        await runProviderCliUpdate({
          binaryPath: input.program,
          args: input.args,
          cwd: homedir(),
          environment: { ...process.env, ...input.environment },
          timeoutMs: input.timeoutMs,
          signal: input.signal,
        });
        return { status: "exited", exitCode: 0 };
      } catch (error) {
        if (isProviderCliUpdateTerminationUnconfirmed(error))
          return { status: "cleanup-unconfirmed" };
        if (input.signal.aborted) return { status: "stopped" };
        const diagnostic = installerDiagnostic(error);
        if (diagnostic?.kind === "timed-out") return { status: "timed-out" };
        if (diagnostic?.kind === "spawn-failed") return { status: "failed-to-start" };
        return { status: "exited", exitCode: diagnostic?.exitCode ?? 1 };
      }
    },
    scan: options.scan,
    log: options.log,
  };
}

/** The update runner's diagnostic on a failure: what ended it and, if it ran, its exit code. */
function installerDiagnostic(
  error: unknown,
): { readonly kind?: string; readonly exitCode?: number } | undefined {
  if (typeof error !== "object" || error === null || !("diagnostic" in error)) return undefined;
  const diagnostic = error.diagnostic;
  if (typeof diagnostic !== "object" || diagnostic === null) return undefined;
  return {
    ...("kind" in diagnostic && typeof diagnostic.kind === "string"
      ? { kind: diagnostic.kind }
      : {}),
    ...("exitCode" in diagnostic && typeof diagnostic.exitCode === "number"
      ? { exitCode: diagnostic.exitCode }
      : {}),
  };
}
