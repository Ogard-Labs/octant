import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { Cause, Effect, Exit, Option } from "effect";
import {
  acquireHostRuntimeOwner,
  availablePlatformCapabilityNames,
  BoundedHostLogStore,
  clearHostRuntimeProjections,
  deriveHostRuntimeHostId,
  deriveInstallRootFromArtifactRoot,
  prepareHostRuntimePaths,
  formatHostRuntimeError,
  HostRuntimeOwnershipError,
  HostRuntimePathError,
  installProcessErrorNet,
  probeHostPlatformCapabilities,
  readHostRuntimeProcessStart,
  recordHostCrashSync,
  decodeKeychainServiceFamily,
  DEFAULT_FOLDER_ENVIRONMENT,
  KEYCHAIN_SERVICE_FAMILY_ENVIRONMENT,
  resolveHostRuntimePaths,
  resolveReportedHostVersion,
  ServicePolicyStore,
  startupFailureExitCode,
  SUPERVISED_RESTART_EXIT_CODE,
  writeHostInfoReceipt,
  writeBridgeSecretProjection,
  type HostRuntimeBackupOutcome,
  type HostRuntimeControlPayload,
  type HostRuntimeDiagnostics,
  type HostRuntimeLocalControlRequest,
  type HostRuntimeOwner,
  type HostRuntimePaths,
} from "@octant/host-runtime";
import { parseServerLaunchConfig } from "./serverConfig";
import {
  UNCLASSIFIED_STARTUP_FAILURE,
  startupFailedOutput,
  startupFailureReason,
  withStartupFailureReason,
} from "./startupFailureReason";
import { runStartupArtifactInspection } from "./startupArtifactInspection";
import { watchDesktopParent } from "./desktopParentWatch";
import { installHostStopSignals } from "./hostStopSignals";
import { configureSecretGuardLocations } from "./process/secretGuard";
import { redactHostSecrets, redactHostSecretsInValue } from "./process/secretRedaction";

const abortController = new AbortController();
let ownerPaths: HostRuntimePaths | undefined;
const processErrorNet = installProcessErrorNet({
  processName: "host",
  redact: redactHostSecrets,
  isShuttingDown: () => abortController.signal.aborted,
  onFatal: (event) => {
    // A watching desktop writes the host crash record from stderr on exit so
    // the record is never doubled. An unwatched POSIX host keeps its own
    // bounded synchronous record before exiting.
    if (
      process.env.OCTANT_DESKTOP_PARENT_WATCH !== "1" &&
      process.platform !== "win32" &&
      ownerPaths !== undefined
    ) {
      recordHostCrashSync(ownerPaths.dataDirectory, {
        recordedAt: event.timestamp,
        process: "host",
        exitReason: event.kind,
        lastLines: event.line.split("\n"),
        homeDirectory: homedir(),
      });
    }
  },
});

// Validate launch config before loading server modules that transitively
// import native dependencies (node-pty). This makes the packaged-runtime
// dev-bootstrap guard observable in the real built artifact, even in
// environments where node-pty's NAPI module crashes Bun at import time.
const launchConfig = parseServerLaunchConfig(process.env);
const stop = () => abortController.abort();
// Only the service child of a restart-aware CLI has a restart handoff.
// Do not pass that signal on to any processes the host starts.
const supervisedService =
  launchConfig.hostServiceMode === "service" &&
  process.env.OCTANT_HOST_SUPERVISOR_PID === String(process.ppid);
delete process.env.OCTANT_HOST_SUPERVISOR_PID;
let restartRequested = false;
const restart = () => {
  if (abortController.signal.aborted) return;
  restartRequested = true;
  stop();
};
const stopWatchingDesktopParent = watchDesktopParent({
  enabled: process.env.OCTANT_DESKTOP_PARENT_WATCH === "1",
  input: process.stdin,
  onDisconnect: stop,
});
const finishStopSignals = installHostStopSignals(process, launchConfig.hostServiceMode, stop);
let owner: HostRuntimeOwner | undefined;
let diagnostics: (() => HostRuntimeDiagnostics) | undefined;
let ownerBackup: ((label?: string) => Promise<HostRuntimeBackupOutcome>) | undefined;
let serviceLogs: Pick<BoundedHostLogStore, "append" | "read"> | undefined;
let failedStartup = false;

try {
  // Packaged-artifact startup inspection runs before ownership and before any
  // native/persistence module loads. A rejected artifact never binds the owner
  // socket and never touches the store.
  const artifactInspection = await runStartupArtifactInspection({ env: process.env });
  if (artifactInspection !== undefined && !artifactInspection.ok) {
    console.error(
      `Octant refused to start from this artifact: ${artifactInspection.rejection.code}.`,
    );
    process.exit(1);
  }
  // The desktop names these for Nightly's own test host; a value it never
  // sends refuses here rather than leaving the host on Octant's names.
  if (decodeKeychainServiceFamily(process.env[KEYCHAIN_SERVICE_FAMILY_ENVIRONMENT]) === undefined) {
    console.error(
      `Octant refused to start: ${KEYCHAIN_SERVICE_FAMILY_ENVIRONMENT} is not recognized.`,
    );
    process.exit(1);
  }
  const configuredDefaultFolder = process.env[DEFAULT_FOLDER_ENVIRONMENT];
  if (configuredDefaultFolder !== undefined && !isAbsolute(configuredDefaultFolder)) {
    console.error(
      `Octant refused to start: ${DEFAULT_FOLDER_ENVIRONMENT} must be an absolute path.`,
    );
    process.exit(1);
  }
  if (process.platform === "win32") {
    const { runWindowsForeground } = await import("./windowsForeground");
    await runWindowsForeground(launchConfig, abortController.signal, stop);
  } else {
    const paths = resolveHostRuntimePaths({
      env: process.env,
      platform: process.platform,
      home: homedir(),
      temporaryDirectory: canonicalTemporaryDirectory(),
      uid: process.getuid?.() ?? 0,
    });
    ownerPaths = paths;
    await prepareHostRuntimePaths(paths);
    // The secret guard keeps the bridge and control secrets out of every
    // runtime's reach; it learns where they live before anything launches.
    configureSecretGuardLocations({
      dataDirectory: paths.dataDirectory,
      runtimeDirectory: paths.runtimeDirectory,
    });
    const serviceLogStore = new BoundedHostLogStore({ path: paths.serviceLogPath });
    // Every service log line passes the secret redaction on its way to disk.
    const hostLogs = {
      read: serviceLogStore.read.bind(serviceLogStore),
      append: (entry: Parameters<BoundedHostLogStore["append"]>[0]) =>
        serviceLogStore.append({
          ...entry,
          message: redactHostSecrets(entry.message),
          ...(entry.details === undefined
            ? {}
            : { details: redactHostSecretsInValue(entry.details) }),
        }),
    };
    serviceLogs = hostLogs;
    process.env.OCTANT_DATA_DIR = paths.dataDirectory;
    const instanceId = launchConfig.instanceId ?? randomUUID();
    const hostId = deriveHostRuntimeHostId(paths.dataDirectory);
    const serverVersion = resolveReportedHostVersion(process.env);
    const ownership = await acquireHostRuntimeOwner({
      paths,
      hostId,
      instanceId,
      serverVersion,
      wireVersion: "1",
      serviceMode: launchConfig.hostServiceMode,
      processStart: await readHostRuntimeProcessStart(process.pid),
      onStopRequested: stop,
      onControlRequest: async (
        request: HostRuntimeLocalControlRequest,
      ): Promise<HostRuntimeControlPayload | undefined> => {
        if (request.type === "diagnostics") {
          return diagnostics === undefined ? undefined : { diagnostics: diagnostics() };
        }
        if (request.type === "logs") {
          return {
            logs: await hostLogs.read({
              ...(request.since === undefined ? {} : { since: request.since }),
              ...(request.limit === undefined ? {} : { limit: request.limit }),
              ...(request.follow === undefined ? {} : { follow: request.follow }),
            }),
          };
        }
        if (request.type === "backup") {
          return ownerBackup === undefined
            ? undefined
            : { backup: await ownerBackup(request.label) };
        }
        if (request.type === "restore") {
          // Destructive restore never runs against a live store: it requires an
          // offline exclusive owner lease with typed confirmation.
          return {
            restore: {
              outcome: "refused-online",
              guidance:
                "Stop the Octant host, then run the offline restore command with --confirm.",
            },
          };
        }
        return undefined;
      },
    });

    if (ownership.kind === "attached") {
      console.info(
        `Octant attached to ${ownership.owner.serviceMode} owner ${ownership.owner.instanceId}.`,
      );
    } else {
      owner = ownership;
      if (launchConfig.desktopBridgeSecret !== undefined) {
        await writeBridgeSecretProjection(paths, launchConfig.desktopBridgeSecret);
      }
      // Dynamically import server and persistence modules only after the control socket is bound.
      // Native dependencies and SQLite therefore cannot initialize before runtime ownership.
      // Honest platform capability observation: only tools whose probe succeeded
      // are reported; unavailable native tools fail closed out of the report.
      const [
        { PersistenceLive },
        { fatalStartupOutput, startOctantServer },
        serve,
        platformCapabilityReport,
      ] = await Promise.all([
        import("./persistence/persistenceService"),
        import("./server"),
        import("./serveRuntime").then(({ loadRuntimeServe }) => loadRuntimeServe()),
        probeHostPlatformCapabilities({ platform: process.platform, uid: paths.uid }),
      ]);
      // Persistence must outlive the server's scoped cancellation and finalizers.
      const program = Effect.scoped(
        Effect.gen(function* () {
          const server = yield* startOctantServer({
            hostname: "127.0.0.1",
            ...launchConfig,
            version: serverVersion,
            instanceId,
            hostId,
            controlEndpoint: paths.socketPath,
            threadSecretsDirectory: paths.threadSecretsDirectory,
            serviceMode: launchConfig.hostServiceMode,
            platformCapabilities: availablePlatformCapabilityNames(platformCapabilityReport).map(
              (name) => `platform:${name}`,
            ),
            // The web Settings host card acts through the same authority as the
            // owner control socket: policy writes go to the shared service
            // policy store and stop/restart request this owner's graceful drain.
            hostControl: {
              servicePolicy: new ServicePolicyStore({ path: paths.servicePolicyPath }),
              requestOwnerStop: stop,
              ...(supervisedService ? { requestOwnerRestart: restart } : {}),
              stateDirectory: paths.stateDirectory,
              configDirectory: paths.configDirectory,
              installRoot:
                process.env.OCTANT_INSTALL_ROOT ??
                (process.env.OCTANT_ARTIFACT_ROOT === undefined
                  ? undefined
                  : deriveInstallRootFromArtifactRoot(process.env.OCTANT_ARTIFACT_ROOT)) ??
                join(paths.stateDirectory, "install"),
              readServiceLog: async () => (await hostLogs.read({ limit: 200 })).entries,
            },
            serve,
          });
          diagnostics = server.diagnostics;
          const serverBackup = server.backup;
          ownerBackup =
            serverBackup === undefined
              ? undefined
              : async (label) => ({ outcome: "created", ...(await serverBackup(label)) });
          yield* Effect.promise(() =>
            writeHostInfoReceipt(paths, {
              schemaVersion: 1,
              hostId,
              instanceId,
              url: server.url.toString(),
              controlEndpoint: paths.socketPath,
              serviceMode: launchConfig.hostServiceMode,
              serverVersion,
              wireVersion: "1",
              updatedAt: new Date().toISOString(),
            }),
          );
          yield* Effect.promise(() =>
            hostLogs.append({
              timestamp: new Date().toISOString(),
              level: "info",
              event: "server.ready",
              message: "Octant service owner is ready.",
            }),
          );
          console.info(`Octant server listening on ${server.url}`);
          return yield* Effect.never;
        }),
      ).pipe(Effect.provide(PersistenceLive));
      const exit = await Effect.runPromiseExit(program, { signal: abortController.signal });
      if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) {
        // A defect (a failed listen, an fs error) has no typed failure; squash
        // keeps it so the report can name the cause category.
        const failure =
          Option.getOrUndefined(Cause.findErrorOption(exit.cause)) ?? Cause.squash(exit.cause);
        console.error(fatalStartupOutput(failure));
        failedStartup = true;
        process.exitCode = 1;
      }
    }
  }
} catch (error) {
  // A native module that fails while the server modules are imported never
  // reaches the Effect program, so classify it here too instead of
  // forwarding the raw loader message.
  const knownStartupFailure =
    error instanceof HostRuntimePathError ||
    error instanceof HostRuntimeOwnershipError ||
    startupFailureReason(error) === undefined
      ? undefined
      : withStartupFailureReason(UNCLASSIFIED_STARTUP_FAILURE, error);
  await serviceLogs
    ?.append({
      timestamp: new Date().toISOString(),
      level: "error",
      event: "server.failure",
      message: knownStartupFailure ?? formatHostRuntimeError(error),
    })
    .catch(() => undefined);
  console.error(
    knownStartupFailure === undefined
      ? formatHostRuntimeError(error)
      : startupFailedOutput("startup-failed", knownStartupFailure),
  );
  process.exitCode = startupFailureExitCode(error);
} finally {
  stopWatchingDesktopParent();
  try {
    if (owner !== undefined && ownerPaths !== undefined) {
      await clearHostRuntimeProjections(ownerPaths, {
        instanceId: owner.receipt.instanceId,
        bridgeSecret: launchConfig.desktopBridgeSecret,
      }).catch(() => undefined);
      await owner.release();
    }
  } finally {
    finishStopSignals(abortController.signal.aborted);
    processErrorNet.uninstall();
  }
}

// A start-up that failed on purpose has already reported and cleaned up, but it
// leaves handles behind - the owner socket, the desktop parent watcher, and
// whatever else the failing stage had opened - so the event loop never drains
// and the process sits there. That is how a host that cannot bind its port (a
// second host already running, or anything else holding the port) printed its
// report once and then waited indefinitely, with every launcher waiting on the
// child waiting with it. Leaving is the only step left once cleanup has run.
if (failedStartup) process.exit(1);
if (restartRequested && !process.exitCode) process.exit(SUPERVISED_RESTART_EXIT_CODE);

function canonicalTemporaryDirectory(): string {
  try {
    return realpathSync(tmpdir());
  } catch {
    return resolve(tmpdir());
  }
}
