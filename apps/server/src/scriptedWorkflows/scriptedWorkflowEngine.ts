import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import {
  decodeProjectId,
  decodeProviderInstanceId,
  decodeWindowId,
  LOCAL_HOST_ID,
  type ProjectId,
  type ShellSettings,
  type WindowId,
} from "@octant/contracts";
import { personalSignInRefusals } from "@octant/contracts/acp-agent-profiles";
import {
  permissionModeOf,
  folderThreadAccessOfPermissionMode,
} from "@octant/domain/guardrail-policy";
import { SCRIPTED_WORKFLOW_RETRY_DELAY_MS } from "@octant/domain/scripted-workflow-policy";
import { isDeviceRegistrationCurrent } from "../extensions/pairedDeviceApprovalAuthority";
import type { ExtensionProcessPort } from "../extensions/extensionSupervisor";
import type { ExternalContentIngestionStore } from "../context/externalContentIngestionStore";
import type { Journal } from "../persistence/journal";
import type { PersistenceService } from "../persistence/persistenceService";
import {
  readDeviceAccessLevel,
  readDeviceApprovedByPerson,
  readDeviceRegistration,
} from "../persistence/remoteAccessProjection";
import {
  describeScriptedWorkflow,
  ScriptedWorkflowActivations,
  SCRIPTED_WORKFLOW_REAL_TIMERS,
  type ScriptedWorkflowTimers,
} from "./scriptedWorkflowActivations";
import {
  agentRequest,
  createScriptedWorkflowLaunchPort,
  createScriptedWorkflowWorkLaunchPort,
  scriptedWorkflowWorkPredecessorHolds,
  stoppedClaim,
} from "./scriptedWorkflowAgentLaunchPort";
import {
  createScriptedWorkflowLiveFacts,
  type ScriptedWorkflowAuthorityFactSources,
} from "./scriptedWorkflowAuthorityFacts";
import { scriptedWorkflowChildFileRead } from "./scriptedWorkflowChildRun";
import {
  createScriptedWorkflowCodeLaunchPort,
  scriptedWorkflowCodePredecessorHolds,
} from "./scriptedWorkflowCodeLaunchPort";
import type { ScriptedWorkflowCommandPort } from "./scriptedWorkflowCommandTypes";
import { ScriptedWorkflowDefinitions } from "./scriptedWorkflowDefinitions";
import { ScriptedWorkflowEventStore } from "./scriptedWorkflowEventStore";
import {
  wakeScriptedWorkflowRunsOnCodeOperations,
  wakeScriptedWorkflowRunsOnThreads,
  wakeScriptedWorkflowRunsOnFolderTurns,
  type ScriptedWorkflowAttachment,
  type ScriptedWorkflowHost,
} from "./scriptedWorkflowHost";
import {
  createScriptedWorkflowOutsideContent,
  scriptedWorkflowReceiptRecorded,
  scriptedWorkflowReceiptRecorder,
} from "./scriptedWorkflowOutsideContent";
import { ScriptedWorkflowOwnership } from "./scriptedWorkflowOwnership";
import { createScriptedWorkflowPolicy } from "./scriptedWorkflowPolicy";
import {
  ScriptedWorkflowRunDriver,
  type ScriptedWorkflowRecovery,
} from "./scriptedWorkflowRunDriver";
import {
  readScriptedWorkflowSettings,
  type ScriptedWorkflowSettings,
} from "./scriptedWorkflowSettings";
import {
  createScriptedWorkflowApproval,
  createScriptedWorkflowChildApproval,
  ScriptedWorkflowService,
} from "./scriptedWorkflowService";
import {
  resolveScriptedWorkflowRuntime,
  ScriptedWorkflowWorkerLauncher,
  sharedTemporaryRoots,
  type ScriptedWorkflowRuntimeResolution,
} from "./scriptedWorkflowWorkerLauncher";
import {
  developmentElectronBinary,
  scriptedWorkflowWorkerBuilt,
  scriptedWorkflowWorkerEntryPoint,
} from "./scriptedWorkflowWorkerRuntime";
import { accountRunsThreads } from "../harness/octantHarnessSwitch";

/*
 * The workflow engine as the host runs it: one instance per host, built from
 * the host's own Project, provider, device and Work records. Building it is
 * inert: no worker starts, and no run is admitted, while Workflows is off.
 * The switch only suspends. A switch-off stops the running workers, and a
 * switch-on recovers every run, so a queued run is admitted again.
 */

/** The longest one timer waits; a longer wait re-arms itself when it fires. */
const LONGEST_TIMER_MS = 2 ** 30;
/** A timer never fires sooner than this after it was armed, so a due deadline cannot spin. */
const SHORTEST_TIMER_MS = 250;
/** A timed recovery that keeps failing is tried this many times in a row, then left to the next wake. */
const TIMED_RECOVERY_RETRIES = 5;

export interface ScriptedWorkflowEngineDependencies {
  readonly commands?: ScriptedWorkflowCommandPort;
  readonly persistence: Pick<
    PersistenceService,
    | "connection"
    | "dataDirectory"
    | "readProject"
    | "readProjects"
    | "readProviderInstance"
    | "readProviderCatalog"
    | "readProviderInstances"
    | "readShellSettings"
  >;
  /** Whether the window's workspace holds the Project, as every route's own check asks. */
  readonly windowHoldsProject: (
    windowId: WindowId,
    projectId: ProjectId,
    mode: FolderBoundRoute,
  ) => boolean;
  /** The settings as stored, or the defaults. */
  readonly readSettings: () => ShellSettings;
  /** The host's own outside-content store, which records a marked run's receipt on a step thread. */
  readonly recordExternalContentIngestion: ExternalContentIngestionStore["record"];
  readonly platform?: NodeJS.Platform;
  /** The host has finished reconciling workers from the previous process. */
  readonly processPort: ExtensionProcessPort;
  readonly runtime?: ScriptedWorkflowRuntimeResolution;
  readonly workerEntryPoint?: string;
  readonly timers?: ScriptedWorkflowTimers;
  readonly log?: (message: string, error?: unknown) => void;
}

export interface ScriptedWorkflowEngine {
  readonly attachment: ScriptedWorkflowAttachment;
  readonly service: ScriptedWorkflowService;
  readonly driver: ScriptedWorkflowRunDriver;
  readonly definitions: ScriptedWorkflowDefinitions;
  readonly triggerPlatformSupported: () => boolean;
  readonly triggerSwitchOn: () => boolean;
  readonly activations: ScriptedWorkflowActivations;
  readonly launcher: ScriptedWorkflowWorkerLauncher;
}

/**
 * Follows the person's switch and active-run limit: a change of the switch
 * from one answer to the other runs `changed` once, and a higher limit with
 * the switch on runs `limitRaised`, because queued runs may fit now and
 * nothing else would look at them until a run starts or ends. Both are read
 * from the settings at the moment a `shell.settings-replaced` commits, so a
 * settings change that moves neither does nothing.
 */
export function followScriptedWorkflowSwitch(options: {
  readonly subscribe: (listener: () => void) => () => void;
  readonly switchedOn: () => boolean;
  readonly activeLimit: () => number;
  readonly changed: (switchedOn: boolean) => Promise<void>;
  readonly limitRaised: () => Promise<void>;
  readonly failed: (error: unknown) => void;
}): () => void {
  let last = options.switchedOn();
  let lastLimit = options.activeLimit();
  // Changes run one after another, so an off then an on never overlap.
  let queue: Promise<void> = Promise.resolve();
  return options.subscribe(() => {
    const now = options.switchedOn();
    const limit = options.activeLimit();
    const raised = limit > lastLimit;
    lastLimit = limit;
    if (now !== last) {
      last = now;
      queue = queue.then(() => options.changed(now)).catch(options.failed);
    } else if (now && raised) {
      queue = queue.then(() => options.limitRaised()).catch(options.failed);
    }
  });
}

/** A host's settings changes, from the journal's committed appends. */
export function subscribeToSettingsReplaced(
  journal: Pick<Journal, "subscribeCommitted">,
): (listener: () => void) => () => void {
  return (listener) =>
    journal.subscribeCommitted((append) => {
      if (append.events.some((event) => event.eventName === "shell.settings-replaced")) listener();
    });
}

/**
 * The host's own timers for the runs the driver asked to look at again. A
 * timer that fires recovers its run; one whose recovery fails is tried again
 * after the retry delay, a bounded number of times, because the driver tells
 * the host about a wait only when a recovery finishes and a failed one would
 * otherwise leave the run stalled until something else woke it.
 */
export function armScriptedWorkflowWakeTimers(options: {
  readonly timers: ScriptedWorkflowTimers;
  readonly recover: (runId: string) => Promise<unknown>;
  readonly log: (message: string, error?: unknown) => void;
}): {
  readonly arm: (runId: string, recovery: ScriptedWorkflowRecovery) => void;
  readonly stop: () => void;
} {
  const cancels = new Map<string, () => void>();
  /** Consecutive failed timed recoveries per run; a recovery that finishes clears it. */
  const failures = new Map<string, number>();
  let stopped = false;
  const clear = (runId: string): void => {
    cancels.get(runId)?.();
    cancels.delete(runId);
  };
  const schedule = (runId: string, wait: number): void => {
    clear(runId);
    if (stopped) return;
    cancels.set(
      runId,
      options.timers.set(wait, () => {
        cancels.delete(runId);
        options.recover(runId).catch((error: unknown) => {
          options.log("[scripted-workflows] A timed recovery did not finish.", error);
          const failed = (failures.get(runId) ?? 0) + 1;
          if (failed > TIMED_RECOVERY_RETRIES) {
            failures.delete(runId);
            return;
          }
          failures.set(runId, failed);
          schedule(runId, SCRIPTED_WORKFLOW_RETRY_DELAY_MS);
        });
      }),
    );
  };
  return {
    arm: (runId, recovery) => {
      failures.delete(runId);
      clear(runId);
      if (recovery.wakeAt === undefined) return;
      schedule(
        runId,
        Math.min(
          LONGEST_TIMER_MS,
          Math.max(SHORTEST_TIMER_MS, Date.parse(recovery.wakeAt) - Date.now()),
        ),
      );
    },
    stop: () => {
      stopped = true;
      for (const cancel of cancels.values()) cancel();
      cancels.clear();
      failures.clear();
    },
  };
}

/**
 * The host's restart paths decide every cut-off turn before they call the
 * attachment's `recover`. A Work-turn wake or a switch change before then
 * would continue a turn another path is about to settle, so until the first
 * `recover` starts they do nothing: that recovery reads every run and the
 * switch as they stand.
 */
export function gateScriptedWorkflowRecovery(recoverAll: () => Promise<void>): {
  readonly started: () => boolean;
  readonly initial: () => Promise<void>;
  readonly changed: () => Promise<void>;
} {
  let started = false;
  return {
    started: () => started,
    initial: () => {
      started = true;
      return recoverAll();
    },
    changed: () => (started ? recoverAll() : Promise.resolve()),
  };
}

function platformRuns(platform: NodeJS.Platform): boolean {
  return platform === "darwin" || platform === "linux";
}

function runtimeFor(
  deps: ScriptedWorkflowEngineDependencies,
  platform: NodeJS.Platform,
  entryPoint: string,
): ScriptedWorkflowRuntimeResolution {
  if (deps.runtime !== undefined) return deps.runtime;
  // A development server takes the pinned Electron only when it runs on Bun.
  const electron = process.versions.bun === undefined ? undefined : developmentElectronBinary();
  const resolved = resolveScriptedWorkflowRuntime({
    platform,
    host: {
      versions: process.versions,
      execPath: process.execPath,
      type: "type" in process && typeof process.type === "string" ? process.type : undefined,
    },
    ...(electron === undefined ? {} : { developmentElectron: electron }),
  });
  // A checkout whose server was never built has no worker to run.
  if (resolved.status === "resolved" && !scriptedWorkflowWorkerBuilt(entryPoint)) {
    return { status: "refused", reason: "runtime-unavailable" };
  }
  return resolved;
}

export function createScriptedWorkflowEngine(
  host: ScriptedWorkflowHost,
  deps: ScriptedWorkflowEngineDependencies,
): ScriptedWorkflowEngine {
  const platform = deps.platform ?? process.platform;
  const platformSupported = () => platformRuns(platform);
  const log =
    deps.log ?? ((message: string, error?: unknown) => console.error(message, error ?? ""));
  const persistence = deps.persistence;
  const connection = persistence.connection;

  const store = new ScriptedWorkflowEventStore({
    journal: host.journal,
    projection: host.projection,
    clock: () => new Date().toISOString(),
  });
  const settings = (): ScriptedWorkflowSettings => readScriptedWorkflowSettings(deps.readSettings);

  const readAccount = (providerInstanceId: string) =>
    persistence.readProviderInstance(decodeProviderInstanceId(providerInstanceId));
  const sources: ScriptedWorkflowAuthorityFactSources = {
    hostId: () => String(LOCAL_HOST_ID),
    readProject: (projectId) => persistence.readProject(decodeProjectId(projectId)),
    // Every step is a thread, so no run is approved on an account that runs none now.
    readProviderInstance: (providerInstanceId) => {
      const instance = readAccount(providerInstanceId);
      return instance === undefined
        ? undefined
        : { enabled: accountRunsThreads(persistence, instance) };
    },
    offeredModelIds: (providerInstanceId) =>
      persistence
        .readProviderCatalog?.(decodeProviderInstanceId(providerInstanceId))
        ?.models.map(({ id }) => String(id)),
    device: {
      registrationCurrent: (deviceId) =>
        isDeviceRegistrationCurrent(readDeviceRegistration(connection, deviceId), Date.now()),
      pairedByPerson: (deviceId) => readDeviceApprovedByPerson(connection, deviceId),
      accessLevel: (deviceId) => readDeviceAccessLevel(connection, deviceId),
    },
    readThread: (threadId) => host.work.readThread(threadId),
    ...(host.code === undefined
      ? {}
      : {
          readThreadWithCheckout: (threadId: string) => {
            const thread = host.code?.readThread(threadId);
            return thread === undefined
              ? undefined
              : {
                  // The level a checkout thread runs at, in the words the run's level uses.
                  access: folderThreadAccessOfPermissionMode(permissionModeOf(thread)),
                  providerInstanceId: String(thread.providerInstanceId),
                  modelId: String(thread.modelId),
                };
          },
        }),
  };
  /** A Project's mode, by its type; a Project that is neither, or cannot be read, has none. */
  const projectMode = (projectId: string): FolderBoundRoute | undefined => {
    try {
      const type = persistence.readProject(decodeProjectId(projectId))?.type;
      return type === THREAD_ROUTE.folder || type === THREAD_ROUTE.checkout ? type : undefined;
    } catch {
      return undefined;
    }
  };
  const workPredecessorHolds = scriptedWorkflowWorkPredecessorHolds(host.work);
  const codePredecessorHolds =
    host.code === undefined
      ? undefined
      : scriptedWorkflowCodePredecessorHolds(host.code, (run, seq) => {
          const snapshot = store.projection.approvedSnapshotOf(run);
          const model = agentRequest(run, seq)?.model;
          return (
            (model === undefined ? undefined : snapshot?.models[model]) ?? snapshot?.defaultModel
          );
        });
  const providerRefusesUnattended = (providerInstanceId: string): boolean =>
    personalSignInRefusals(readAccount(providerInstanceId))?.refusesUnattendedRuns !== undefined;

  const outsideContent = createScriptedWorkflowOutsideContent({
    connection,
    journal: host.journal,
    record: deps.recordExternalContentIngestion,
  });
  const policy = createScriptedWorkflowPolicy({
    settings,
    // Turning Octant Harness off changes nothing a run was approved for: its
    // next turn is refused in the harness's own words, and the run waits there.
    facts: createScriptedWorkflowLiveFacts({
      ...sources,
      readProviderInstance: readAccount,
      store,
    }),
    store,
    platformSupported,
    providerRefusesUnattended,
    // The stopped turn's own identity says which receiver it ran on.
    predecessorHolds: (run, claim, phase) =>
      stoppedClaim(run, claim)?.identity.mode === THREAD_ROUTE.checkout
        ? (codePredecessorHolds?.(run, claim, phase) ?? false)
        : workPredecessorHolds(run, claim, phase),
    ingestionRecorded: scriptedWorkflowReceiptRecorded(store, outsideContent),
  });
  const ownership = new ScriptedWorkflowOwnership({ store, policy });
  const recordIngestion = scriptedWorkflowReceiptRecorder(ownership, outsideContent);

  const workerEntryPoint = deps.workerEntryPoint ?? scriptedWorkflowWorkerEntryPoint();
  const launcher = new ScriptedWorkflowWorkerLauncher({
    processPort: deps.processPort,
    platform,
    runtime: runtimeFor(deps, platform, workerEntryPoint),
    workerEntryPoint,
    temporaryRoot: tmpdir(),
    // The worker may write its whole scratch folder, so it never overlaps a Project.
    protectedRoots: () => [
      homedir(),
      persistence.dataDirectory,
      ...persistence.readProjects().flatMap((project) => {
        const root = "binding" in project ? project.binding.canonicalRoot : undefined;
        return root === undefined ? [] : [root];
      }),
    ],
    sharedTemporaryRoots: sharedTemporaryRoots(tmpdir()),
  });
  const timers = deps.timers ?? SCRIPTED_WORKFLOW_REAL_TIMERS;
  const scriptSeconds = () => settings().limits.scriptSeconds;
  const activations = new ScriptedWorkflowActivations({
    launcher,
    store,
    scriptSeconds,
    timers,
  });

  let driver: ScriptedWorkflowRunDriver | undefined;
  const admitOutput = (
    claim: Parameters<ScriptedWorkflowRunDriver["admitOutput"]>[0],
    value: unknown,
  ) => (driver === undefined ? "not-recorded" : driver.admitOutput(claim, value));
  const launch = createScriptedWorkflowLaunchPort({
    work: createScriptedWorkflowWorkLaunchPort({
      store,
      ownership,
      outputs: host.structuredOutputs,
      work: host.work,
      admitOutput,
      recordIngestion,
    }),
    ...(host.code === undefined
      ? {}
      : {
          code: createScriptedWorkflowCodeLaunchPort({
            store,
            ownership,
            outputs: host.structuredOutputs,
            code: host.code,
            admitOutput,
            recordIngestion,
          }),
        }),
    modeOf: projectMode,
  });

  // The driver keeps no timer: a sleep, a deadline or a scheduled continue
  // asks to be looked at again at `wakeAt`, and the host arms that here.
  const wakes = armScriptedWorkflowWakeTimers({
    timers,
    recover: (runId) => (driver === undefined ? Promise.resolve() : driver.recover(runId)),
    log,
  });

  // Aborted at host stop: describes are not runs, so `stopAll` does not reach them.
  const describes = new AbortController();
  const definitions = new ScriptedWorkflowDefinitions({
    store,
    ownership,
    projectRoot: (projectId) => {
      const project = persistence.readProject(decodeProjectId(projectId));
      return project !== undefined && "binding" in project
        ? project.binding.canonicalRoot
        : undefined;
    },
    // One instance per host, so describes are serialized host-wide.
    describe: (source, instanceId) =>
      describeScriptedWorkflow(
        { launcher, scriptSeconds, timers, signal: describes.signal },
        source,
        instanceId,
      ),
    switchedOn: () => settings().switchedOn,
    platformSupported,
    facts: sources,
    providerRefusesUnattended,
    uuid: randomUUID,
  });
  const running = new ScriptedWorkflowRunDriver({
    ...(deps.commands === undefined ? {} : { commands: deps.commands }),
    store,
    ownership,
    policy,
    launch,
    ...(host.pullRequests === undefined ? {} : { pullRequests: host.pullRequests }),
    activations,
    uuid: randomUUID,
    outsideContent,
    approval: createScriptedWorkflowApproval({
      sources,
      store,
      providerRefusesUnattended,
      platformSupported,
    }),
    childApproval: createScriptedWorkflowChildApproval({
      sources,
      store,
      providerRefusesUnattended,
      platformSupported,
    }),
    childFile: (projectId, workflow) =>
      definitions.currentDigest(projectId, workflow).then(scriptedWorkflowChildFileRead),
    recovered: wakes.arm,
  });
  driver = running;
  activations.attach(running);

  const service = new ScriptedWorkflowService({
    store,
    driver: running,
    definitions,
    facts: sources,
    // Definitions live in folder and checkout Projects, so the window is asked in the Project's own mode.
    windowHoldsProject: (windowId, projectId) =>
      deps.windowHoldsProject(
        decodeWindowId(windowId),
        decodeProjectId(projectId),
        projectMode(projectId) ?? THREAD_ROUTE.folder,
      ),
    switchedOn: () => settings().switchedOn,
    logLines: (runId) => activations.log(runId),
    refusesUnattended: () =>
      persistence
        .readProviderInstances()
        .map((instance) => String(instance.id))
        .filter(providerRefusesUnattended),
  });

  const recovery = gateScriptedWorkflowRecovery(() => running.recoverAll());
  const unsubscribeWake = wakeScriptedWorkflowRunsOnFolderTurns({
    journal: host.journal,
    projection: host.projection,
    wake: (runId) => {
      if (!recovery.started()) return;
      void running.recover(runId).catch((error: unknown) => {
        log("[scripted-workflows] A woken run did not recover.", error);
      });
    },
  });
  const unsubscribeCodeWake = wakeScriptedWorkflowRunsOnCodeOperations({
    journal: host.journal,
    projection: host.projection,
    wake: (runId) => {
      if (!recovery.started()) return;
      void running.recover(runId).catch((error: unknown) => {
        log("[scripted-workflows] A woken run did not recover.", error);
      });
    },
  });
  const unsubscribeThreadWake = wakeScriptedWorkflowRunsOnThreads({
    journal: host.journal,
    threadOfTurn: (requestId) => {
      const read = host.work.observeTurn(requestId);
      return read.status === "found" ? String(read.turn.threadId) : undefined;
    },
    waitingOn: (threadId) => running.runsWaitingOnThread(threadId),
    wake: (runId) => {
      if (!recovery.started()) return;
      void running.recover(runId).catch((error: unknown) => {
        log("[scripted-workflows] A run waiting on a thread did not recover.", error);
      });
    },
  });
  const unsubscribeSwitch = followScriptedWorkflowSwitch({
    subscribe: subscribeToSettingsReplaced(host.journal),
    switchedOn: () => policy.switchedOn(),
    activeLimit: () => settings().limits.activeRuns,
    // Recovery stops the worker of every run the switch now suspends, and
    // admits the queued runs once it is on again.
    changed: () => recovery.changed(),
    // The first recovery admits what fits; until it starts there is nothing to add.
    limitRaised: () => (recovery.started() ? running.admitQueued() : Promise.resolve()),
    failed: (error) => log("[scripted-workflows] A switch change did not finish.", error),
  });

  const attachment: ScriptedWorkflowAttachment = {
    recover: () => recovery.initial(),
    stop: () => {
      running.close();
      unsubscribeWake();
      unsubscribeCodeWake();
      unsubscribeThreadWake();
      unsubscribeSwitch();
      wakes.stop();
      describes.abort();
      void activations.stopAll();
    },
    quiesce: (scope) => running.quiesce(scope),
    tools: { service, switchedOn: () => settings().switchedOn, platformSupported },
  };
  return {
    attachment,
    service,
    driver: running,
    activations,
    launcher,
    definitions,
    triggerPlatformSupported: platformSupported,
    triggerSwitchOn: () => settings().switchedOn,
  };
}
