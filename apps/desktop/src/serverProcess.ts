import { probeLocalHost, type LocalHostProbe } from "./localHostProbe";
export { probeLocalHost, type LocalHostProbe } from "./localHostProbe";
export { formatDesktopStartupFailure } from "./startupFailureCopy";
import { createServer, type AddressInfo } from "node:net";
import type { Readable, Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { watch, type FSWatcher } from "node:fs";
import { basename, dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  acceptedReportedHostVersion,
  HOST_START_PROGRESS_FILE,
  HostRuntimePathError,
  readHostStartProgressToken,
  redactHostRuntimeText,
  type HostRuntimeDirectoryPrivacy,
  type HostInfoReceipt,
  type ServicePolicyStore,
} from "@octant/host-runtime";
import type { StartupFailureAlternative } from "./startupFailureWindow";

export class AutomaticHostStartupDisabled extends Error {
  readonly code = "automatic-start-disabled" as const;

  constructor() {
    super("Octant automatic host startup is disabled.");
    this.name = "AutomaticHostStartupDisabled";
  }
}

export async function assertAutomaticHostStartupEnabled(
  policyStore: Pick<ServicePolicyStore, "read">,
): Promise<void> {
  const policy = await policyStore.read();
  if (!policy.enabled) throw new AutomaticHostStartupDisabled();
}

interface ServerSpawnSpecOptions {
  readonly browserBrokerToken: string;
  readonly browserBrokerUrl: string;
  /** Where the app keeps Browser profile stores; a location, not a secret. */
  readonly browserProfilesDirectory?: string;
  readonly computerUseBrokerToken?: string;
  readonly computerUseBrokerUrl?: string;
  readonly simulatorDeviceBrokerToken?: string;
  readonly simulatorDeviceBrokerUrl?: string;
  readonly serveAvdBrokerToken?: string;
  readonly serveAvdBrokerUrl?: string;
  readonly sandboxScopePath?: string;
  readonly speechHelperPath?: string;
  readonly codeFileHelperPath?: string;
  /**
   * The packaged app's terminal launcher folder (`octant mcp` only), which the
   * host puts on a Browser-granted thread terminal's `PATH`.
   */
  readonly terminalLauncherDirectory?: string;
  readonly credentialBrokerToken?: string;
  readonly credentialBrokerUrl?: string;
  readonly desktopBridgeSecret: string;
  readonly root: string;
  readonly port: number;
  readonly instanceId: string;
  readonly packaged: boolean;
  /**
   * Version of the running app. A packaged launch passes it to the host;
   * a development launch does not.
   */
  readonly appVersion?: string;
  readonly execPath: string;
  readonly env: NodeJS.ProcessEnv;
}

const trustedMacOsExecutablePaths = [
  "/usr/bin",
  "/bin",
  // macOS ships lsof here; the Environment dock needs it to inspect listeners.
  "/usr/sbin",
  "/opt/homebrew/bin",
  "/usr/local/bin",
] as const;

/**
 * Packaged apps do not inherit the interactive shell PATH that users configure
 * for developer CLIs. Keep the packaged child deterministic while allowing
 * the server to discover binaries installed in the standard system package
 * manager locations.
 */
export function resolvePackagedServerPath(
  pathValue: string | undefined,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (platform !== "darwin") return pathValue;
  const entries =
    pathValue
      ?.split(":")
      .filter((entry) =>
        trustedMacOsExecutablePaths.includes(entry as (typeof trustedMacOsExecutablePaths)[number]),
      ) ?? [];
  return [...new Set([...entries, ...trustedMacOsExecutablePaths])].join(":");
}

function packagedArtifactVersion(version: string | undefined): {
  readonly OCTANT_ARTIFACT_VERSION?: string;
} {
  const accepted = acceptedReportedHostVersion(version);
  return accepted === undefined ? {} : { OCTANT_ARTIFACT_VERSION: accepted };
}

export function serverSpawnSpec(options: ServerSpawnSpecOptions) {
  const inherited = { ...options.env };
  delete inherited.OCTANT_ARTIFACT_VERSION;
  delete inherited.OCTANT_BROWSER_PROFILES_DIRECTORY;
  delete inherited.OCTANT_COMPUTER_USE_BROKER_URL;
  delete inherited.OCTANT_COMPUTER_USE_BROKER_TOKEN;
  delete inherited.OCTANT_SIMULATOR_DEVICE_BROKER_URL;
  delete inherited.OCTANT_SIMULATOR_DEVICE_BROKER_TOKEN;
  delete inherited.OCTANT_SERVE_AVD_BROKER_URL;
  delete inherited.OCTANT_SERVE_AVD_BROKER_TOKEN;
  delete inherited.OCTANT_CREDENTIAL_BROKER_URL;
  delete inherited.OCTANT_CREDENTIAL_BROKER_TOKEN;
  delete inherited.OCTANT_TERMINAL_LAUNCHER_DIRECTORY;
  delete inherited.OCTANT_SPEECH_HELPER_PATH;
  const env = {
    ...inherited,
    OCTANT_BROWSER_BROKER_TOKEN: options.browserBrokerToken,
    OCTANT_BROWSER_BROKER_URL: options.browserBrokerUrl,
    ...(options.browserProfilesDirectory === undefined
      ? {}
      : { OCTANT_BROWSER_PROFILES_DIRECTORY: options.browserProfilesDirectory }),
    ...(options.computerUseBrokerUrl === undefined || options.computerUseBrokerToken === undefined
      ? {}
      : {
          OCTANT_COMPUTER_USE_BROKER_URL: options.computerUseBrokerUrl,
          OCTANT_COMPUTER_USE_BROKER_TOKEN: options.computerUseBrokerToken,
        }),
    ...(options.simulatorDeviceBrokerUrl === undefined ||
    options.simulatorDeviceBrokerToken === undefined
      ? {}
      : {
          OCTANT_SIMULATOR_DEVICE_BROKER_URL: options.simulatorDeviceBrokerUrl,
          OCTANT_SIMULATOR_DEVICE_BROKER_TOKEN: options.simulatorDeviceBrokerToken,
        }),
    ...(options.serveAvdBrokerUrl === undefined || options.serveAvdBrokerToken === undefined
      ? {}
      : {
          OCTANT_SERVE_AVD_BROKER_URL: options.serveAvdBrokerUrl,
          OCTANT_SERVE_AVD_BROKER_TOKEN: options.serveAvdBrokerToken,
        }),
    ...(options.sandboxScopePath === undefined
      ? {}
      : { OCTANT_SANDBOX_SCOPE_PATH: options.sandboxScopePath }),
    ...(options.speechHelperPath === undefined
      ? {}
      : { OCTANT_SPEECH_HELPER_PATH: options.speechHelperPath }),
    ...(options.codeFileHelperPath === undefined
      ? {}
      : { OCTANT_CODE_FILE_HELPER_PATH: options.codeFileHelperPath }),
    ...(options.credentialBrokerToken === undefined || options.credentialBrokerUrl === undefined
      ? {}
      : {
          OCTANT_CREDENTIAL_BROKER_TOKEN: options.credentialBrokerToken,
          OCTANT_CREDENTIAL_BROKER_URL: options.credentialBrokerUrl,
        }),
    OCTANT_DESKTOP_BRIDGE_SECRET: options.desktopBridgeSecret,
    OCTANT_DESKTOP_PARENT_WATCH: "1",
    OCTANT_SERVER_INSTANCE_ID: options.instanceId,
    OCTANT_HOST_SERVICE_MODE: "desktop",
    OCTANT_SERVER_PORT: String(options.port),
  };
  if (!options.packaged) {
    return {
      command: "bun",
      args: ["run", "--cwd", `${options.root}/apps/server`, "start"],
      env,
      stdio: ["pipe", "inherit", "pipe"],
    } as const;
  }
  const packagedPath = resolvePackagedServerPath(options.env.PATH);
  return {
    command: options.execPath,
    // Trust the system certificate store, so a GitLab behind a private
    // certificate authority the person trusts is reachable. A runtime flag,
    // not NODE_USE_SYSTEM_CA: provider and tool processes inherit the
    // server's environment but never its flags.
    args: ["--use-system-ca", `${options.root}/apps/server/dist/main.mjs`],
    env: {
      ...env,
      ...(packagedPath === undefined ? {} : { PATH: packagedPath }),
      ...packagedArtifactVersion(options.appVersion),
      ...(options.terminalLauncherDirectory === undefined
        ? {}
        : { OCTANT_TERMINAL_LAUNCHER_DIRECTORY: options.terminalLauncherDirectory }),
      ELECTRON_RUN_AS_NODE: "1",
      OCTANT_PACKAGED_RUNTIME: "1",
    },
    stdio: ["pipe", "inherit", "pipe"],
  } as const;
}

export class ServerReadyTimeout extends Error {
  readonly category = "server-unavailable";

  constructor(
    timeoutMs: number,
    readonly lastProbeOutcome: StorageReadyProbeOutcome = "not-attempted",
    readonly attemptCount = 0,
  ) {
    super(
      `Octant storage did not become ready within ${timeoutMs}ms ` +
        `(last probe: ${lastProbeOutcome}; attempts: ${attemptCount}).`,
    );
    this.name = "ServerReadyTimeout";
  }
}

const STDERR_TAIL_MAX_LINES = 5;
const STDERR_TAIL_MAX_CHARS = 1_000;

/**
 * The managed server's stderr is the only place its own startup diagnosis
 * appears. Keep a bounded tail so a start that dies before listening can say
 * why instead of timing out with a bare probe outcome.
 */
export interface StderrTail {
  readonly append: (chunk: string | Uint8Array) => void;
  /** Marks the stream finished so `drained` stops waiting for more output. */
  readonly end: () => void;
  /** Resolves once the stream ended, or after `timeoutMs` if it never does. */
  readonly drained: (timeoutMs: number) => Promise<void>;
  readonly text: () => string;
}

const STDERR_LINE_MAX_CHARS = 4 * STDERR_TAIL_MAX_CHARS;
const OMITTED_LINE = "[long output line omitted]";

export function createStderrTail(): StderrTail {
  // Lines are redacted whole, before any truncation: cutting first could drop
  // the `token=` prefix that lets the redactor recognize the value after it.
  // A line too long to hold is omitted rather than shown in part.
  let lines: ReadonlyArray<string> = [];
  let pending = "";
  let skippingLongLine = false;
  let ended = false;
  // A multibyte character can span two chunks; the decoder holds its first bytes.
  const decoder = new StringDecoder("utf8");
  const endWaiters = new Set<() => void>();
  const keep = (line: string) => {
    const trimmed = line.trim();
    if (trimmed === "") return;
    lines = [...lines, redactHostRuntimeText(trimmed)].slice(-STDERR_TAIL_MAX_LINES);
  };
  return {
    append: (chunk) => {
      const parts = (
        pending + (typeof chunk === "string" ? chunk : decoder.write(Buffer.from(chunk)))
      ).split("\n");
      pending = parts.pop() ?? "";
      for (const line of parts) {
        if (skippingLongLine) {
          skippingLongLine = false;
          continue;
        }
        if (line.length > STDERR_LINE_MAX_CHARS) keep(OMITTED_LINE);
        else keep(line);
      }
      if (pending.length > STDERR_LINE_MAX_CHARS) {
        if (!skippingLongLine) keep(OMITTED_LINE);
        skippingLongLine = true;
        pending = "";
      }
    },
    end: () => {
      pending += decoder.end();
      ended = true;
      for (const resolve of endWaiters) resolve();
      endWaiters.clear();
    },
    drained: (timeoutMs) =>
      ended
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
              endWaiters.delete(finish);
              resolve();
            }, timeoutMs);
            const finish = () => {
              clearTimeout(timer);
              resolve();
            };
            endWaiters.add(finish);
          }),
    text: () => {
      const partial = skippingLongLine ? [] : [pending.trim()].filter((line) => line !== "");
      return [...lines, ...partial.map(redactHostRuntimeText)]
        .slice(-STDERR_TAIL_MAX_LINES)
        .join("\n")
        .slice(-STDERR_TAIL_MAX_CHARS);
    },
  };
}

/**
 * Forwards a managed child's stderr to the parent's stderr while copying every
 * chunk into a bounded crash tail. While `destination` is healthy, `pipe()`
 * honours backpressure. If `destination` closes or emits an error (such as
 * EPIPE when a launching terminal or log reader exits, which the process error
 * net absorbs on `process.stderr`), Node's `pipe()` unpipes and pauses
 * `source`; resuming `source` switches to tail-only mode so later crash output
 * still reaches `tail` and the child's stderr pipe cannot fill and stall.
 */
export function forwardStderrWithTail(
  source: Readable,
  destination: Writable,
  tail: StderrTail,
): void {
  let detached = false;
  const detachForwarding = () => {
    if (detached) return;
    detached = true;
    destination.off("error", detachForwarding);
    destination.off("close", detachForwarding);
    source.unpipe(destination);
    if (!source.destroyed && !source.readableEnded) {
      source.resume();
    }
  };
  const cleanup = () => {
    destination.off("error", detachForwarding);
    destination.off("close", detachForwarding);
    tail.end();
  };

  source.on("data", (chunk: Buffer | string) => tail.append(chunk));
  source.once("end", cleanup);
  source.once("close", cleanup);
  source.on("error", cleanup);
  if (destination.destroyed || destination.writableEnded) {
    detached = true;
    source.resume();
    return;
  }
  // Attach after `pipe()` so we run after Node's own `pipe()` error/unpipe
  // handler pauses `source` and immediately resume it in tail-only mode.
  source.pipe(destination, { end: false });
  destination.on("error", detachForwarding);
  destination.on("close", detachForwarding);
}

/** The managed child ended before it answered, so waiting longer cannot help. */
export class ServerExitedBeforeReady extends Error {
  readonly category = "server-unavailable";

  constructor(
    readonly exitCode: number | null,
    readonly signalCode: NodeJS.Signals | null,
    lastOutput: string,
  ) {
    super(
      `Octant's local server exited before it was ready (${
        signalCode !== null ? `signal ${signalCode}` : `exit code ${exitCode}`
      }).` + (lastOutput === "" ? " It printed no error output." : ` Last output:\n${lastOutput}`),
    );
    this.name = "ServerExitedBeforeReady";
  }
}

/**
 * The failure window's second button for the one refusal it can repair: a
 * folder that is the person's own and only too open. The owner and symlink
 * checks ran before the mode check, so `unsafe-mode` already means the folder
 * is theirs; the repair checks again before it changes anything, and any other
 * refusal keeps only Quit and the instructions.
 */
export function startupFailureRepair(
  error: unknown,
  repair: {
    /** Re-checks the folder and sets 0700 (`makeHostRuntimeDirectoryPrivate`). */
    readonly makePrivate: (path: string) => Promise<HostRuntimeDirectoryPrivacy>;
    /** Starts Octant again after this run ends, so the full check runs afresh. */
    readonly relaunch: () => void;
    readonly quit: () => void;
    readonly log: (message: string) => void;
  },
): StartupFailureAlternative | undefined {
  if (!(error instanceof HostRuntimePathError)) return undefined;
  if (error.code !== "unsafe-mode" || error.path === undefined) return undefined;
  const path = error.path;
  return {
    label: "Make it private",
    // A refusal comes back as the sentence the window adds under its
    // instructions, and the button can be pressed again: a refusal that only
    // reached the log left a live-looking button that did nothing.
    run: () =>
      repair.makePrivate(path).then(
        (outcome) => {
          if (outcome.status === "made-private") {
            repair.relaunch();
            repair.quit();
            return undefined;
          }
          repair.log(`Octant did not change ${path}: ${outcome.reason}.`);
          return `Octant did not change the folder: ${PRIVACY_REFUSAL[outcome.reason]}`;
        },
        () => {
          repair.log(`Octant could not change ${path}.`);
          return "Octant could not change the folder. Change its permissions yourself as described above.";
        },
      ),
  };
}

/** Why a folder was left as it was, in the words the failure window shows. */
const PRIVACY_REFUSAL = {
  "not-a-directory": "it is no longer a folder.",
  "symbolic-link": "its path now goes through a symbolic link.",
  "not-yours": "it now belongs to another account.",
  unavailable: "it could not be opened.",
} as const satisfies Record<
  Extract<HostRuntimeDirectoryPrivacy, { status: "refused" }>["reason"],
  string
>;

export type StorageReadyProbeOutcome =
  | "http-not-ok"
  | "identity-mismatch"
  | "invalid-health-payload"
  | "instance-mismatch"
  | "invalid-json"
  | "not-attempted"
  | "request-failed"
  | "storage-not-ready";

export class ManagedServerCleanupFailed extends Error {
  readonly category = "server-cleanup-failed";

  constructor(readonly stage: "exit-timeout" | "sigkill" | "sigterm") {
    super(`Octant managed server cleanup failed during ${stage}.`);
    this.name = "ManagedServerCleanupFailed";
  }
}

interface WaitForStorageReadyOptions {
  readonly serverUrl: string;
  readonly instanceId: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly timeoutMs?: number;
  readonly probeTimeoutMs?: number;
  readonly pollIntervalMs?: number;
  readonly now?: () => number;
  readonly sleep?: (milliseconds: number) => Promise<void>;
  readonly hostInfoPath?: string;
  /**
   * Hard cap on the whole wait while the host keeps reporting start progress.
   * `timeoutMs` then bounds only the time since progress last moved.
   */
  readonly maxWaitMs?: number;
  /** A token that changes whenever the host's start progress moves. */
  readonly readProgress?: () => string | undefined | Promise<string | undefined>;
  readonly resolveAttachedHost?: () => Promise<LocalHostProbe | undefined>;
  /** When set, a child that has exited ends the wait instead of the timeout. */
  readonly child?: ManagedChildProcess;
  /**
   * The child's last output. Node reports `exit` before the piped stderr has
   * delivered its final bytes, so this may wait for the stream to drain.
   */
  readonly lastOutput?: () => string | Promise<string>;
}

export interface LoopbackPortReservation {
  readonly port: number;
  readonly close: () => Promise<void>;
}

export async function probeHostInfoReceipt(options: {
  readonly receipt: HostInfoReceipt;
  readonly expectedHostId: string;
  readonly expectedWireVersion: string;
  readonly expectedControlEndpoint: string;
  readonly fetch?: typeof globalThis.fetch;
}): Promise<LocalHostProbe | undefined> {
  if (
    options.receipt.hostId !== options.expectedHostId ||
    options.receipt.wireVersion !== options.expectedWireVersion ||
    options.receipt.controlEndpoint !== options.expectedControlEndpoint
  ) {
    return undefined;
  }
  const probe = await probeLocalHost({
    url: options.receipt.url,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });
  return probe?.instanceId === options.receipt.instanceId ? probe : undefined;
}

export async function resolveStableHostAttachment(options: {
  readonly readReceipt: () => Promise<HostInfoReceipt | undefined>;
  readonly readBridgeSecret: () => string | undefined | Promise<string | undefined>;
  readonly probeReceipt: (receipt: HostInfoReceipt) => Promise<LocalHostProbe | undefined>;
}): Promise<{ readonly probe: LocalHostProbe; readonly bridgeSecret: string } | undefined> {
  const receiptBefore = await options.readReceipt();
  if (receiptBefore === undefined) return undefined;
  const secretBefore = await options.readBridgeSecret();
  if (secretBefore === undefined || secretBefore === "") return undefined;
  const probe = await options.probeReceipt(receiptBefore);
  if (probe === undefined || probe.instanceId !== receiptBefore.instanceId) return undefined;
  const receiptAfter = await options.readReceipt();
  const secretAfter = await options.readBridgeSecret();
  if (
    receiptAfter === undefined ||
    !sameHostInfoGeneration(receiptBefore, receiptAfter) ||
    secretAfter !== secretBefore
  ) {
    return undefined;
  }
  return Object.freeze({ probe, bridgeSecret: secretAfter });
}

function sameHostInfoGeneration(left: HostInfoReceipt, right: HostInfoReceipt): boolean {
  return (
    left.schemaVersion === right.schemaVersion &&
    left.hostId === right.hostId &&
    left.instanceId === right.instanceId &&
    left.url === right.url &&
    left.controlEndpoint === right.controlEndpoint &&
    left.serviceMode === right.serviceMode &&
    left.serverVersion === right.serverVersion &&
    left.wireVersion === right.wireVersion &&
    left.updatedAt === right.updatedAt
  );
}

export function resolveManagedServerUrl(options: {
  readonly needsServerStart: boolean;
  readonly activeServerUrl: string | undefined;
  readonly reservedPort: number | undefined;
}): string {
  if (options.needsServerStart) {
    if (options.reservedPort === undefined) {
      throw new Error("Octant managed server URL is unavailable.");
    }
    return `http://127.0.0.1:${options.reservedPort}/`;
  }
  if (options.activeServerUrl !== undefined) return options.activeServerUrl;
  throw new Error("Octant managed server URL is unavailable.");
}

export async function reserveLoopbackPort(
  preferredPort?: number,
): Promise<LoopbackPortReservation> {
  // A health probe can arrive before the host binds. Waiting for that client
  // to disconnect would block close(), and the host could never start.
  const listener = createServer((socket) => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      listener.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      listener.off("error", onError);
      resolve();
    };
    listener.once("error", onError);
    listener.once("listening", onListening);
    listener.listen({ host: "127.0.0.1", port: preferredPort ?? 0 });
  });
  const address = listener.address() as AddressInfo | null;
  if (address === null || typeof address === "string" || address.port === 0) {
    await closeLoopbackPort(listener);
    throw new Error("Octant could not reserve a local server port.");
  }
  return {
    port: address.port,
    close: () => closeLoopbackPort(listener),
  };
}

function closeLoopbackPort(listener: ReturnType<typeof createServer>): Promise<void> {
  return new Promise((resolve, reject) => {
    listener.close((error) => (error === undefined ? resolve() : reject(error)));
  });
}

/**
 * How long the desktop waits for the host it spawned to open its store. The
 * host migrates (backing up first when a migration is pending), checks and
 * catches up its journal before it listens; with a large
 * journal on a loaded machine (load average above 60) that took longer than
 * the former 15 s, so the desktop stopped the host mid-start and the next
 * launch started over. A host that exits ends the wait at once, so this bound
 * only holds a start that is still running.
 */
export const DESKTOP_HOST_READY_TIMEOUT_MS = 60_000;

/**
 * The 60 s above holds only while the host's start progress stands still. A
 * start that keeps reporting progress (a migration, a journal scan, a
 * projection catch-up on a store that grew) is not stopped before this cap.
 */
export const DESKTOP_HOST_READY_MAX_WAIT_MS = 15 * 60_000;

export async function waitForStorageReady(
  options: WaitForStorageReadyOptions,
): Promise<LocalHostProbe | undefined> {
  if (options.hostInfoPath === undefined) return pollStorageReady(options);
  const receipt = basename(options.hostInfoPath);
  const directory = dirname(options.hostInfoPath);
  const progressOptions = {
    ...options,
    maxWaitMs: options.maxWaitMs ?? DESKTOP_HOST_READY_MAX_WAIT_MS,
    readProgress: options.readProgress ?? (() => readHostStartProgressToken(directory)),
  };
  let wakeSleep: (() => void) | undefined;
  let pendingNotice = false;
  let watcher: FSWatcher;
  try {
    watcher = watch(directory, { persistent: false }, (_event, name) => {
      if (name === receipt || name === HOST_START_PROGRESS_FILE || name === null) {
        if (wakeSleep !== undefined) {
          const wake = wakeSleep;
          wakeSleep = undefined;
          wake();
        } else {
          pendingNotice = true;
        }
      }
    });
  } catch {
    return pollStorageReady(progressOptions);
  }
  watcher.on("error", () => watcher.close());
  // Publication wakes an ordinary health probe without consuming the watcher,
  // so atomic rename/update events continue waking immediately.
  const sleep = async (ms: number) => {
    if (pendingNotice) {
      pendingNotice = false;
      return;
    }
    const controller = new AbortController();
    wakeSleep = () => controller.abort();
    try {
      await delay(ms, undefined, { signal: controller.signal });
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      wakeSleep = undefined;
    }
  };
  try {
    return await pollStorageReady({ ...progressOptions, sleep });
  } finally {
    watcher.close();
  }
}

async function pollStorageReady(
  options: WaitForStorageReadyOptions,
): Promise<LocalHostProbe | undefined> {
  const fetch = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const probeTimeoutMs = options.probeTimeoutMs ?? 500;
  const pollIntervalMs = options.pollIntervalMs ?? 100;
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ??
    ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  const startedAt = now();
  const maxWaitMs = Math.max(timeoutMs, options.maxWaitMs ?? timeoutMs);
  // Moves forward whenever the host's start progress changes, never past the cap.
  let deadline = startedAt + timeoutMs;
  let lastProgress: string | undefined;
  const noteProgress = async () => {
    if (options.readProgress === undefined) return;
    let progress: string | undefined;
    try {
      progress = await options.readProgress();
    } catch {
      return;
    }
    if (progress === undefined || progress === lastProgress) return;
    lastProgress = progress;
    deadline = Math.min(now() + timeoutMs, startedAt + maxWaitMs);
  };
  const healthUrl = new URL("/health", options.serverUrl).toString();
  let attemptCount = 0;
  let lastProbeOutcome: StorageReadyProbeOutcome = "not-attempted";
  // Another owner may have won, or the child may have died, during any wait,
  // including the last one before the deadline.
  const attachedOrExited = async (): Promise<LocalHostProbe | undefined> => {
    const attached = await options.resolveAttachedHost?.();
    if (attached !== undefined && attached.instanceId !== options.instanceId) return attached;
    if (options.child !== undefined && hasExited(options.child)) {
      throw new ServerExitedBeforeReady(
        options.child.exitCode,
        options.child.signalCode,
        (await options.lastOutput?.()) ?? "",
      );
    }
    return undefined;
  };

  while (true) {
    await noteProgress();
    if (now() >= deadline) break;
    attemptCount += 1;
    try {
      const remaining = Math.max(1, deadline - now());
      const response = await fetch(healthUrl, {
        signal: AbortSignal.timeout(Math.min(probeTimeoutMs, remaining)),
      });
      const outcome = await storageReadyProbeOutcome(response, options.instanceId);
      if (outcome === "ready") return undefined;
      lastProbeOutcome = outcome;
    } catch {
      lastProbeOutcome = "request-failed";
      // The managed child may not have bound its loopback socket yet.
    }
    const settled = await attachedOrExited();
    if (settled !== undefined) return settled;
    const remaining = deadline - now();
    if (remaining <= 0) break;
    await sleep(Math.min(pollIntervalMs, remaining));
  }
  const settled = await attachedOrExited();
  if (settled !== undefined) return settled;
  throw new ServerReadyTimeout(timeoutMs, lastProbeOutcome, attemptCount);
}

async function storageReadyProbeOutcome(
  response: Response,
  instanceId: string,
): Promise<StorageReadyProbeOutcome | "ready"> {
  if (!response.ok) return "http-not-ok";
  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    return "invalid-json";
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return "invalid-health-payload";
  }
  const body = parsed as Record<string, unknown>;
  if (body.product !== "Octant" || body.status !== "ok") return "identity-mismatch";
  if (body.instanceId !== instanceId) return "instance-mismatch";
  if (body.storage !== "ready") return "storage-not-ready";
  return "ready";
}

export interface ManagedChildProcess {
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | null;
  readonly kill: (signal: NodeJS.Signals) => boolean | void;
  readonly once?: (event: "exit", listener: () => void) => unknown;
  readonly off?: (event: "exit", listener: () => void) => unknown;
}

export function managedServerNeedsStart(child: ManagedChildProcess | undefined): boolean {
  return child === undefined || hasExited(child);
}

export function createSingleFlight<T>(operation: () => Promise<T>): () => Promise<T> {
  let current: Promise<T> | undefined;
  return () => {
    if (current !== undefined) return current;
    const tracked = operation().finally(() => {
      if (current === tracked) current = undefined;
    });
    current = tracked;
    return tracked;
  };
}

interface ShutdownManagedServerOptions {
  /** Windows native control can drain normally; SIGTERM there force-terminates. */
  readonly requestStop?: () => Promise<boolean>;
  readonly gracePeriodMs?: number;
  readonly forceKillWaitMs?: number;
  readonly waitForExit?: (child: ManagedChildProcess, timeoutMs: number) => Promise<boolean>;
}

export async function shutdownManagedServer(
  child: ManagedChildProcess,
  options: ShutdownManagedServerOptions = {},
): Promise<void> {
  if (hasExited(child)) return;
  const gracePeriodMs = options.gracePeriodMs ?? 5_000;
  const forceKillWaitMs = options.forceKillWaitMs ?? 1_000;
  let requested = false;
  if (options.requestStop !== undefined) {
    try {
      requested = (await options.requestStop()) === true;
    } catch {
      // A failed native transport must not skip cleanup of the held child.
    }
    if (hasExited(child)) return;
  }
  if (!requested) deliverSignal(child, "SIGTERM", "sigterm");
  const exited = await (options.waitForExit ?? waitForChildExit)(child, gracePeriodMs);
  if (exited || hasExited(child)) return;
  deliverSignal(child, "SIGKILL", "sigkill");
  const forcedExit = await (options.waitForExit ?? waitForChildExit)(child, forceKillWaitMs);
  if (!forcedExit && !hasExited(child)) throw new ManagedServerCleanupFailed("exit-timeout");
}

function deliverSignal(
  child: ManagedChildProcess,
  signal: "SIGKILL" | "SIGTERM",
  stage: "sigkill" | "sigterm",
): void {
  try {
    if (child.kill(signal) === false) throw new ManagedServerCleanupFailed(stage);
  } catch (error) {
    if (error instanceof ManagedServerCleanupFailed) throw error;
    throw new ManagedServerCleanupFailed(stage);
  }
}

function hasExited(child: ManagedChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

async function waitForChildExit(child: ManagedChildProcess, timeoutMs: number): Promise<boolean> {
  if (hasExited(child)) return true;
  if (child.once === undefined || child.off === undefined) return false;
  return await new Promise((resolve) => {
    const onExit = () => {
      clearTimeout(timeout);
      resolve(true);
    };
    const timeout = setTimeout(() => {
      child.off?.("exit", onExit);
      resolve(false);
    }, timeoutMs);
    child.once?.("exit", onExit);
  });
}
