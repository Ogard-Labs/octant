import { randomBytes, randomUUID } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CONFIGURATION_FAILURE_EXIT_CODE,
  createWarmOnePasswordHelperBackend,
  deriveHostRuntimeHostId,
  linkedSecretStoresStatePath,
  makeLinkedSecretStores,
  makeManagedOnePasswordStore,
  makeSecretServiceCredentialStore,
  managedOnePasswordStatePath,
  nextRestartBackoff,
  resolveHostRuntimePaths,
  startCredentialBroker,
  SUPERVISED_RESTART_EXIT_CODE,
  type CredentialBroker,
  type LinkedSecretStores,
  type ManagedOnePasswordStore,
} from "@octant/host-runtime";
import {
  installedArtifactServerStartCommand,
  resolveInstalledArtifactRoot,
  type ServerStartCommand,
} from "./installedArtifact";

export interface ServerRunSpawnSpec {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
}

export interface ServerRunChild {
  readonly exited: Promise<number>;
  kill(signal: "SIGTERM"): void;
}

export interface ServerRunOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly port?: number;
  readonly spawn?: (spec: ServerRunSpawnSpec) => ServerRunChild;
  readonly serverStartCommand?: () => ServerStartCommand;
  readonly instanceId?: () => string;
  readonly bridgeSecret?: () => string;
  readonly credentialBrokerFactory?: () => Promise<CredentialBroker | undefined>;
  readonly signalSource?: NodeJS.EventEmitter & { readonly platform: NodeJS.Platform };
  readonly afterSpawn?: () => void | Promise<void>;
  readonly sleep?: (delayMs: number) => Promise<void>;
  readonly now?: () => number;
  readonly writeNotice?: (message: string) => void;
}

export async function runServerRunCommand(options: ServerRunOptions = {}): Promise<number> {
  const env = options.env ?? process.env;
  const command = options.serverStartCommand?.() ?? resolveServerStartCommand();
  const spawn = options.spawn ?? defaultSpawn;
  const now = options.now ?? Date.now;
  const writeNotice =
    options.writeNotice ?? ((message: string) => process.stderr.write(`${message}\n`));
  const credentialBroker = await (
    options.credentialBrokerFactory ?? defaultCredentialBrokerFactory
  )();
  let currentChild: ServerRunChild | undefined;
  let shutdownRequested = false;
  let settlePendingDelay: (() => void) | undefined;
  const sleep = (delayMs: number): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: unknown): void => {
        if (settled) return;
        settled = true;
        settlePendingDelay = undefined;
        if (error === undefined) resolve();
        else reject(error);
      };
      settlePendingDelay = () => finish();
      if (options.sleep !== undefined) {
        void Promise.resolve(options.sleep(delayMs)).then(
          () => finish(),
          (error: unknown) => finish(error),
        );
        return;
      }
      const timer = globalThis.setTimeout(() => finish(), delayMs);
      settlePendingDelay = () => {
        globalThis.clearTimeout(timer);
        finish();
      };
    });
  const signals = options.signalSource ?? process;
  const service = env.OCTANT_HOST_SERVICE_MODE === "service";
  const linuxService = service && signals.platform === "linux";
  const stop = (): void => {
    if (linuxService && shutdownRequested) return;
    shutdownRequested = true;
    currentChild?.kill("SIGTERM");
    // After the child has already exited, there is no process to signal.
    // Settle the backoff so SIGTERM does not wait out the delay.
    settlePendingDelay?.();
  };
  signals.once("SIGINT", stop);
  // A second systemd stop can arrive while the child or broker is still closing.
  if (linuxService) signals.on("SIGTERM", stop);
  else signals.once("SIGTERM", stop);
  let failures = 0;
  let firstSpawn = true;
  let lastExitCode = 0;
  try {
    while (true) {
      const startedAt = now();
      const childEnv: NodeJS.ProcessEnv = {
        ...env,
        ...command.env,
        OCTANT_DESKTOP_BRIDGE_SECRET: (options.bridgeSecret ?? createBridgeSecret)(),
        OCTANT_HOST_SERVICE_MODE: env.OCTANT_HOST_SERVICE_MODE ?? "foreground",
        OCTANT_SERVER_INSTANCE_ID: (options.instanceId ?? randomUUID)(),
        ...(options.port === undefined ? {} : { OCTANT_SERVER_PORT: String(options.port) }),
      };
      if (service) childEnv.OCTANT_HOST_SUPERVISOR_PID = String(process.pid);
      else delete childEnv.OCTANT_HOST_SUPERVISOR_PID;
      delete childEnv.OCTANT_CREDENTIAL_BROKER_URL;
      delete childEnv.OCTANT_CREDENTIAL_BROKER_TOKEN;
      if (credentialBroker !== undefined) {
        childEnv.OCTANT_CREDENTIAL_BROKER_URL = credentialBroker.url;
        childEnv.OCTANT_CREDENTIAL_BROKER_TOKEN = credentialBroker.token;
      }
      currentChild = spawn({
        command: command.command,
        args: command.args,
        env: childEnv,
      });
      if (firstSpawn) {
        firstSpawn = false;
        await options.afterSpawn?.();
      }
      lastExitCode = await currentChild.exited;
      currentChild = undefined;
      if (service && lastExitCode === SUPERVISED_RESTART_EXIT_CODE) {
        if (shutdownRequested) return 0;
        continue;
      }
      if (shutdownRequested || lastExitCode === 0) return lastExitCode;
      if (lastExitCode === CONFIGURATION_FAILURE_EXIT_CODE) {
        writeNotice(configurationFailureNotice(env));
        return lastExitCode;
      }
      if (now() - startedAt >= 60_000) failures = 0;
      const backoff = nextRestartBackoff({ failures, now: now() });
      if (backoff.crashLoop) return lastExitCode;
      failures += 1;
      writeNotice(
        `Octant server exited with code ${lastExitCode}; restarting in ${backoff.delayMs}ms.`,
      );
      await sleep(backoff.delayMs);
      if (shutdownRequested) return lastExitCode;
    }
  } finally {
    // The upgrade runner can still stop the supervisor after the owner exits.
    try {
      await credentialBroker?.close();
    } finally {
      signals.removeListener("SIGINT", stop);
      signals.removeListener("SIGTERM", stop);
    }
  }
}

/**
 * Linux starts the broker without asking whether a keyring answers. Each call
 * the server makes through it reaches the keyring then, so one started after
 * `octant server run`, or unlocked later, works on the next key without a
 * restart, and a missing one fails that call with its cause.
 */
export async function defaultCredentialBrokerFactory(
  platform: NodeJS.Platform = process.platform,
): Promise<CredentialBroker | undefined> {
  if (platform !== "linux") return undefined;
  const host = credentialHost();
  return startSecretServiceCredentialBroker(
    makeSecretServiceCredentialStore,
    host?.linkedStores,
    host?.installationId,
    host?.managedOnePassword,
  );
}

/** The record of linked secret stores sits in the host's data directory. */
function credentialHost() {
  try {
    const paths = resolveHostRuntimePaths({
      env: process.env,
      platform: process.platform,
      home: homedir(),
      temporaryDirectory: tmpdir(),
      uid: process.getuid?.() ?? 0,
    });
    const artifactRoot = resolveInstalledArtifactRoot(import.meta.url);
    const managedOnePassword = makeManagedOnePasswordStore({
      statePath: managedOnePasswordStatePath(paths.dataDirectory),
      tokenStore: makeSecretServiceCredentialStore({ namespace: "onepassword-service-account" }),
      ...(artifactRoot === undefined
        ? {}
        : {
            backend: createWarmOnePasswordHelperBackend({
              entryPoint: join(artifactRoot, "lib", "server", "managedOnePasswordHelper.mjs"),
            }),
          }),
    });
    return {
      installationId: deriveHostRuntimeHostId(paths.dataDirectory),
      linkedStores: makeLinkedSecretStores({
        statePath: linkedSecretStoresStatePath(paths.dataDirectory),
      }),
      managedOnePassword,
    };
  } catch {
    // A data directory that fails validation stops the server anyway.
    return undefined;
  }
}

/**
 * The broker with every namespace the server reaches. The server treats a
 * broker as proof each namespace exists, so one left out here is offered and
 * then fails at the first write.
 */
export function startSecretServiceCredentialBroker(
  makeStore: typeof makeSecretServiceCredentialStore = makeSecretServiceCredentialStore,
  linkedSecretStores?: LinkedSecretStores,
  installationId?: string,
  managedOnePassword?: ManagedOnePasswordStore,
): Promise<CredentialBroker> {
  return startCredentialBroker(
    makeStore(),
    undefined,
    undefined,
    makeStore({ namespace: "replica-device-key" }),
    makeStore({ namespace: "replica-store-credential" }),
    makeStore({ namespace: "canvas-public-share-secret" }),
    makeStore({ namespace: "mcp-server-credential" }),
    makeStore({ namespace: "desktop-provider-credential" }),
    makeStore({ namespace: "push-platform-credential" }),
    linkedSecretStores,
    makeStore({ namespace: "ssh-key" }),
    undefined,
    makeStore({ namespace: "web-search-credential" }),
    makeStore({ namespace: "thread-secret-credential" }),
    makeStore({ namespace: "cloud-machine-credential" }),
    makeStore({ namespace: "connect-key" }),
    installationId === undefined
      ? undefined
      : { store: makeStore({ namespace: "cloud-document" }), installationId },
    installationId === undefined
      ? undefined
      : {
          store: makeStore({ namespace: "storage-vault-key" }),
          accounts: makeStore({ namespace: "storage-account-credential" }),
          installationId,
        },
    managedOnePassword,
  );
}

export function resolveServerRunOptions(
  flags: Readonly<Record<string, string | boolean>>,
  positional: readonly string[],
): Pick<ServerRunOptions, "port"> | undefined {
  if (positional.length !== 1 || positional[0] !== "run") return undefined;
  if (Object.keys(flags).some((name) => name !== "port")) return undefined;
  if (!("port" in flags)) return {};
  const rawPort = flags.port;
  if (typeof rawPort !== "string" || !/^\d+$/.test(rawPort)) return undefined;
  const port = Number(rawPort);
  return Number.isSafeInteger(port) && port >= 1 && port <= 65_535 ? { port } : undefined;
}

function createBridgeSecret(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * A configuration failure cannot be fixed by restarting, so the launcher names
 * the directory it was given, states the requirement, and stops. The path comes
 * from this process's own environment rather than the server's log line, which
 * deliberately omits it.
 */
function configurationFailureNotice(env: NodeJS.ProcessEnv): string {
  const dataDirectory = env.OCTANT_DATA_DIR;
  const subject =
    dataDirectory === undefined
      ? "The Octant data directory"
      : `The Octant data directory (${dataDirectory})`;
  return (
    `${subject} failed host path validation. Runtime paths must be owned by you and ` +
    "must not be accessible to group or other users (mode 0700). Octant stopped instead of retrying."
  );
}

/** The server entry this CLI starts: the installed artifact's, or the checkout's. */
export function resolveServerStartCommand(): ServerStartCommand {
  const artifactRoot = resolveInstalledArtifactRoot(import.meta.url);
  if (artifactRoot !== undefined) {
    return installedArtifactServerStartCommand(artifactRoot, process.execPath);
  }
  // Run the server entry file, not the package's `start` script: a script is
  // launched through a shell that looks `bun` up on PATH, and a per-user
  // service has no PATH entry for a runtime installed under the home directory
  // (the child exited 127, "bun: command not found"). The script's
  // `--use-system-ca` is passed here for the same reason.
  return {
    command: process.execPath,
    args: [
      "--use-system-ca",
      "run",
      "--cwd",
      fileURLToPath(new URL("../../../apps/server", import.meta.url)),
      "src/main.ts",
    ],
  };
}

function defaultSpawn(spec: ServerRunSpawnSpec): ServerRunChild {
  const child = Bun.spawn({
    cmd: [spec.command, ...spec.args],
    env: spec.env,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  return {
    exited: child.exited,
    kill: (signal) => void child.kill(signal),
  };
}
