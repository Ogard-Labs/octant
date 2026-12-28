import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
  type FileHandle,
} from "node:fs/promises";
import { homedir } from "node:os";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  decodeAppleBuildEvidence,
  decodeAppleRuntimeSnapshot,
  decodeAppleSimulatorRecord,
  decodeAppleToolchainDiscovery,
  decodeAppleWorkspaceDiscovery,
  decodeSimulatorUiDescription,
  DEVICE_FOLD_INNER_SCREEN_DEGREES,
  DEVICE_RECORDING_LIMIT_SECONDS,
  sameToolActionAuthority,
  type AppleActionProgress,
  type AppleActionRequest,
  type AppleBuildEvidence,
  type AppleBuildRequest,
  type AppleDiscoveryRequest,
  type AppleDiscoveryStep,
  type AppleRuntimeSnapshot,
  type AppleSimulatorRecord,
  type AppleSimulatorRequest,
  type AppleToolchainDiscovery,
  type AppleToolchainFailure,
  type AppleWorkspaceDiscovery,
  type SimulatorUiDescription,
  type SimulatorUiElement,
  type ToolActionCancellation,
} from "@octant/contracts";
import {
  APPLE_HOST_RESTART_RECONCILIATION_NOTE,
  boundedDeviceLogTail,
  DEVICE_LOG_BUDGET,
  DEVICE_LOG_BUDGET_BESIDE_CRASHES,
  deviceOpenUrlDiagnostic,
  evaluateAppleBuildRequest,
  evaluateAppleSimulatorRequest,
  isAppleAppManagementKind,
  isAppleSimulatorInputKind,
  isAppleSimulatorOpenInputKind,
  redactedAppleInputDiagnostic,
  redactedAppleManagementDiagnostic,
  redactedAppleOpenInputDiagnostic,
  type AppleExecutionScope,
} from "@octant/domain";
import { DeviceOwnership } from "../deviceOwnership";
import {
  describeDeviceScreen,
  FEEDBACK_READ_MS,
  type DeviceInputFeedback,
  type DeviceInputGuard,
  type ScreenField,
} from "../deviceScreen";
import { defaultTemporaryDirectory } from "../checkout/repositoryTestProcessPort";
import { MAX_APPLE_ARTIFACT_BYTES } from "./appleRuntimeStore";
import {
  describedSimulatorApps,
  foldableSimulators,
  parseSimulatorApps,
  simulatorManagementCommands,
} from "./simulatorAppManagement";

/**
 * Host link state `xcode-select` reads to answer where the developer directory
 * is. macOS resolves both beneath `/private`, which the confinement profile
 * denies in full, so a confined Apple command needs these two exact reads or it
 * reports "Xcode is unavailable on this host" on a machine with Xcode installed.
 */
export const APPLE_TOOLCHAIN_HOST_READ_PATHS = [
  "/private/var/select/developer_dir",
  "/private/var/db/xcode_select_link",
] as const;

/**
 * Host capabilities a confined launch names for itself, on top of the port's
 * defaults.
 */
export interface AppleLaunchGrants {
  readonly literalReadPaths?: ReadonlyArray<string>;
  readonly literalMetadataPaths?: ReadonlyArray<string>;
  readonly regexReadWritePaths?: ReadonlyArray<string>;
  readonly machLookupNames?: ReadonlyArray<string>;
  readonly allowPseudoTty?: boolean;
  readonly allowJobCreation?: boolean;
  readonly allowSignal?: boolean;
  readonly interruptFirst?: boolean;
  readonly additionalReadRoots?: ReadonlyArray<string>;
  /**
   * Directories this launch may read and write on top of the port-wide set.
   * A screenshot writes to the private capture directory; a build writes to
   * its action-owned derived-data directory.
   */
  readonly additionalWriteRoots?: ReadonlyArray<string>;
}

/**
 * Regex over resolved paths naming the per-boot launchd session directories
 * the simulator's test runner uses for its host-side unix socket. The session
 * suffix is minted per boot, so only a pattern can name the family; nothing
 * outside `/private/var/tmp` matches.
 */
const APPLE_TESTMANAGERD_SOCKET_REGEX = "^/private/var/tmp/com\\.apple\\.launchd\\.[^/]+(/.*)?$";

/**
 * Confinement grants only the `test` launch carries, rather than widening
 * the port-wide read set: discovery, build, and run launches never reach
 * these host surfaces.
 *
 * - `xcodebuild test` reads Xcode's per-user SDK-to-runtime index while it
 *   resolves the destination. Without the read the destination reports an
 *   empty supported-platform list and the run cannot start.
 * - The same run holds a no-idle-sleep assertion with powerd over XPC for
 *   its whole duration, reaches the simulator's `testmanagerd` control
 *   endpoint to drive the session, and its spawned DTServiceHub helpers
 *   coordinate the runner through the Instruments arbiter. Denied a lookup,
 *   `xcodebuild` aborts the test action outright or the runner hangs before
 *   establishing connection.
 * - Test communication happens over a unix socket the simulator's launchd
 *   session publishes beneath `/private/var/tmp/com.apple.launchd.<session>`.
 *   Denied the stat, the run reports "no file was found at that path" and
 *   the test runner never connects. The literal metadata grants reopen only
 *   the ancestors under `/private` needed to reach it.
 * - The runner installs and launches behind a pseudo-terminal inside its own
 *   session job, and the session terminates a stale copy of the target app
 *   before installing and again at teardown. Denied `signal`, the old
 *   instance survives and the session hangs waiting on the runner; denied
 *   the job or the terminal, the run ends with "Pseudo Terminal Setup
 *   Error" or "Failed to install or launch the test runner".
 */
function appleToolchainTestGrants(homeDirectory: string): AppleLaunchGrants {
  return {
    literalReadPaths: [
      join(homeDirectory, "Library/Developer/Xcode/SDKToSimulatorIndexMapping.plist"),
    ],
    literalMetadataPaths: ["/private", "/private/var", "/private/var/tmp"],
    regexReadWritePaths: [APPLE_TESTMANAGERD_SOCKET_REGEX],
    machLookupNames: [
      "com.apple.PowerManagement.control",
      "com.apple.testmanagerd.control",
      "com.apple.dt.instruments.dtarbiter.xpc",
      "com.apple.dt.instruments.dtsecurity.xpc",
    ],
    allowPseudoTty: true,
    allowJobCreation: true,
    allowSignal: true,
  };
}

export interface AppleProcessResult {
  readonly termination: "exited" | "cancelled" | "timed-out" | "unavailable";
  readonly exitCode: number | null;
  readonly stdout: Uint8Array;
  readonly stderr: Uint8Array;
  readonly parserFailed: boolean;
  readonly cleanupUncertain: boolean;
}

/** Only the host can mark a disposable observation. Required lookups keep their deadlines. */
export type SimulatorInputRequest = AppleSimulatorRequest & {
  readonly feedback?: true;
  /** The point is on the screen as it is shown: an element's centre, found for the action. */
  readonly upright?: true;
};

export interface AppleExecutionContext extends AppleExecutionScope {
  /** A run inferred from a snapshot must never prepare or boot its destination. */
  readonly requireRunningSimulator?: true;
  readonly checkoutRoot: string;
  readonly artifactRoot: string;
  readonly sourceRevision: string;
}

export type AppleDiscoveryResult =
  | {
      readonly kind: "discovered";
      readonly toolchain: AppleToolchainDiscovery;
      readonly workspace: AppleWorkspaceDiscovery;
      readonly simulators: ReadonlyArray<AppleSimulatorRecord>;
    }
  | { readonly kind: "failure"; readonly failure: AppleToolchainFailure };

export interface AppleRuntimeReceipt {
  readonly actionId: string;
  readonly correlationId: string;
  readonly authority: AppleActionRequest["authority"];
  readonly threadId: string;
  readonly checkoutId: string;
  readonly kind: AppleActionRequest["kind"];
  readonly simulatorId?: string;
  bundleIdentifier?: string;
  /** Required for tap / type-text / key-press so restart replay can decode evidence. */
  readonly requestedBy?: AppleSimulatorRequest["requestedBy"];
  readonly startedAt: string;
}

export interface AppleToolchainServiceOptions {
  readonly execute: (
    input: {
      readonly argv: ReadonlyArray<string>;
      readonly cwd: string;
      readonly environment: Readonly<Record<string, string>>;
      readonly timeoutMs: number;
      readonly literalReadPaths?: ReadonlyArray<string>;
      readonly literalMetadataPaths?: ReadonlyArray<string>;
      readonly regexReadWritePaths?: ReadonlyArray<string>;
      readonly machLookupNames?: ReadonlyArray<string>;
      readonly allowPseudoTty?: boolean;
      readonly allowJobCreation?: boolean;
      readonly allowSignal?: boolean;
      readonly interruptFirst?: boolean;
      readonly additionalWriteRoots?: ReadonlyArray<string>;
      readonly additionalReadRoots?: ReadonlyArray<string>;
      readonly isolatedRoots?: ReadonlyArray<string>;
      readonly outputRetention?: "first" | "newest";
    },
    signal?: AbortSignal,
  ) => Promise<AppleProcessResult>;
  /**
   * Optional XCTest-less Simulator input injector. Tests and the desktop's
   * device helper supply this. When it is absent, every input kind is
   * unavailable: Octant does not script Simulator.app.
   */
  readonly injectSimulatorInput?: (
    request: SimulatorInputRequest,
    context: AppleExecutionContext,
    timeoutMs: number,
    signal?: AbortSignal,
  ) => Promise<AppleProcessResult>;
  /**
   * The hinge angle of a Simulator that folds, as the desktop's helper reads
   * it; nothing when it cannot be read. A screenshot needs it, because the
   * inner and the outer screen are two displays.
   */
  readonly readSimulatorFold?: (
    simulatorId: AppleSimulatorRecord["simulatorId"],
    timeoutMs: number,
    signal?: AbortSignal,
  ) => Promise<number | undefined>;
  readonly realpath: (path: string) => Promise<string>;
  /**
   * Told which Simulators discovery or a live destination check found, and in what state.
   * The host closes what it granted to a Simulator that is no longer booted,
   * however it came to shut down, including from Xcode or `simctl`.
   */
  readonly observeSimulators?: (simulators: ReadonlyArray<AppleSimulatorRecord>) => void;
  /**
   * Where a screen capture lands before it becomes an artifact. Xcode 27's
   * `simctl io … screenshot -` no longer means stdout: it writes a file named
   * `-` into the working directory — the checkout — and reports nothing, so
   * the capture names a file here instead. The capture launch is granted this
   * directory as its only extra write root, so it may live outside the shared
   * temporary root every confined command can read; the service creates
   * it as a private directory when it is missing. By default it is the process
   * port's own temporary directory.
   */
  readonly captureDirectory?: string;
  /**
   * Names this host in its capture files. Hosts started with different data
   * directories share one temporary directory, and a host may only sweep what
   * is its own: another host's old file can belong to a capture still running.
   * Stable across restarts, so a host clears what its last run left behind.
   */
  readonly captureOwner?: string;
  /**
   * Other host-private directories every launch is denied after its broad
   * grants, as the capture directory is: folders the removed physical-device
   * feature left in the data directory, which may name paired devices.
   */
  readonly isolatedRoots?: ReadonlyArray<string>;
  readonly writeArtifact?: (reference: string, bytes: Uint8Array) => Promise<void>;
  readonly readArtifact?: (reference: string) => Promise<Uint8Array | undefined>;
  readonly persistReceipts?: (receipts: ReadonlyArray<AppleRuntimeReceipt>) => Promise<void>;
  /**
   * Where macOS writes crash reports, a Simulator app's included. Tests point
   * it at a temporary directory; production reads the person's own.
   */
  readonly diagnosticReportsDirectory?: string;
  readonly now: () => string;
  readonly newId: () => string;
  /** Override for tests; production uses `process.platform`. */
  readonly platform?: NodeJS.Platform;
}

interface DiscoveryCacheEntry {
  readonly toolchain: AppleToolchainDiscovery;
  readonly workspace: AppleWorkspaceDiscovery;
  readonly simulators: ReadonlyArray<AppleSimulatorRecord>;
}

interface ActiveAction {
  readonly request: AppleActionRequest;
  readonly context: AppleExecutionContext;
  readonly controller: AbortController;
  progress: AppleActionProgress;
  readonly receipt: AppleRuntimeReceipt;
  readonly done: Promise<void>;
  readonly markDone: () => void;
}

interface RecentEvidenceEntry {
  readonly evidence: AppleBuildEvidence;
  readonly authority: AppleExecutionContext["authority"];
  readonly threadId: AppleExecutionContext["threadId"];
  readonly checkoutId: AppleExecutionContext["checkoutId"];
}

const DISCOVERY_TIMEOUT_MS = 30_000;
/** Reading a foldable's hinge before a capture; past it the capture goes ahead without. */
const FOLD_READ_MS = 3_000;
/** How far back a `logs` read looks when the caller names no window. */
const DEFAULT_LOG_WINDOW_SECONDS = 300;
/** A log artifact read back for a tool result; describe-ui and logs write far less. */
const MAX_LOG_ARTIFACT_BYTES = 256 * 1024;
const MAX_CRASH_REPORTS = 3;
/** The start of a report: its header, the exception, and the crashed thread's first frames. */
const CRASH_REPORT_HEAD_BYTES = 8 * 1024;
/** A crash report is tens to hundreds of kilobytes; a file far past that is not opened. */
const MAX_CRASH_REPORT_BYTES = 16 * 1024 * 1024;
/** Newest reports looked into for a match, so a full reports folder still answers quickly. */
const MAX_CRASH_REPORTS_EXAMINED = 200;
const MAX_DIAGNOSTICS = 64;
const MAX_DIAGNOSTIC_LENGTH = 2_048;
const MAX_RECENT_EVIDENCE = 64;

export const APPLE_INPUT_MUST_REISSUE_NOTE =
  "Interrupted or unknown Simulator input cannot be retried under the same action id. Issue a new actionId.";

function withSimulatorState(
  records: ReadonlyArray<AppleSimulatorRecord>,
  change: {
    readonly simulatorId: AppleSimulatorRecord["simulatorId"];
    readonly state: AppleSimulatorRecord["state"];
  },
): ReadonlyArray<AppleSimulatorRecord> {
  return records.map((record) =>
    record.simulatorId === change.simulatorId
      ? decodeAppleSimulatorRecord({ ...record, state: change.state })
      : record,
  );
}

export class AppleToolchainService {
  readonly ownership = new DeviceOwnership();
  readonly #options: AppleToolchainServiceOptions;
  readonly #discovery = new Map<string, DiscoveryCacheEntry>();
  readonly #active = new Map<string, ActiveAction>();
  readonly #recent: RecentEvidenceEntry[] = [];
  #receiptWrites: Promise<void> = Promise.resolve();
  #sequence = 0;
  #lastToolchain: AppleToolchainDiscovery;
  #lastSimulators: ReadonlyArray<AppleSimulatorRecord> = [];
  // A list started before a state change cannot retire a later boot's claim
  // or cleanup record. Tests can boot a Simulator without changing the cache.
  #simulatorRevision = 0;
  #simulatorListReadAt = 0;
  // Every Simulator the device list has shown to fold. A device keeps its type
  // for life, so nothing is ever taken out while it is still listed.
  #foldable: ReadonlySet<string> = new Set();
  #simulatorListRefresh: Promise<void> | undefined;
  readonly #captureDirectory: string;
  readonly #capturePrefix: string;
  /**
   * The last requested pane for each task. Concurrent tasks cannot replace
   * one another's requests; snapshot checkout checks keep requests scoped.
   */
  readonly #paneOpenRequests = new Map<
    string,
    {
      readonly threadId: AppleExecutionContext["threadId"];
      readonly checkoutId: AppleExecutionContext["checkoutId"];
      readonly requestId: string;
      readonly simulatorId: AppleSimulatorRecord["simulatorId"];
      readonly projectPath?: AppleWorkspaceDiscovery["projectPath"];
      readonly requestedAt: string;
    }
  >();
  // Files a running capture owns. A capture may run for minutes, so its file's
  // age says nothing about whether it was abandoned; only this does. Shared by
  // every service in the process: a replaced service's later sweeps would
  // otherwise judge the new service's running capture by age alone.
  readonly #capturesInProgress = capturesInProgress;
  // States an action set while a discovery was reading. A discovery lists the
  // devices and then probes the project, which can take seconds; a boot or
  // shutdown that finishes in between is newer than that list and must not be
  // put back by it.
  // Screen recordings this host is making. The `simctl` process outlives the
  // action that started it; stopping aborts it and collects the file.
  readonly #recordings = new Map<
    string,
    {
      readonly simulatorId: AppleSimulatorRecord["simulatorId"];
      readonly threadId: AppleExecutionContext["threadId"];
      readonly checkoutId: AppleExecutionContext["checkoutId"];
      readonly startedAt: string;
      readonly path: string;
      readonly controller: AbortController;
      readonly finished: Promise<AppleProcessResult>;
    }
  >();
  // Which way each Simulator this host has turned sits. Only a rotate sets
  // it, and a shutdown clears it: the desktop reads the real orientation when
  // it rotates, and the streamed picture never shows it.
  readonly #orientations = new Map<
    string,
    {
      readonly simulatorId: AppleSimulatorRecord["simulatorId"];
      readonly orientation: "portrait" | "landscape";
    }
  >();
  // Simulators whose recorder is still starting; a second start must not launch another.
  readonly #recordingStarts = new Set<string>();
  #stateChangesDuringDiscovery: Array<{
    readonly simulatorId: AppleSimulatorRecord["simulatorId"];
    readonly state: AppleSimulatorRecord["state"];
  }> = [];
  #discoveriesReading = 0;

  constructor(options: AppleToolchainServiceOptions) {
    this.#options = options;
    this.#captureDirectory = options.captureDirectory ?? defaultTemporaryDirectory();
    const owner = (options.captureOwner ?? "local").replace(/[^A-Za-z0-9]/g, "").slice(0, 32);
    this.#capturePrefix = `${CAPTURE_FILE_PREFIX}${owner.length === 0 ? "local" : owner}-`;
    // Whatever a previous run could not come back for is cleared now, and
    // again later: a leftover seconds old at start is too young to judge, the
    // run that made it is gone with its timers, and no capture is promised.
    for (const delayMs of [0, ...CAPTURE_RETURN_VISITS_MS]) {
      setTimeout(() => {
        void sweepStaleCaptures(
          this.#captureDirectory,
          this.#capturePrefix,
          Date.now(),
          this.#capturesInProgress,
        );
      }, delayMs).unref();
    }
    this.#lastToolchain = unavailableToolchain(options.newId(), options.now());
  }

  async discover(
    request: AppleDiscoveryRequest,
    context: AppleExecutionContext,
  ): Promise<AppleDiscoveryResult> {
    if (this.#discoveriesReading === 0) this.#stateChangesDuringDiscovery = [];
    this.#discoveriesReading += 1;
    try {
      return await this.#discover(request, context);
    } finally {
      this.#discoveriesReading -= 1;
    }
  }

  async #discover(
    request: AppleDiscoveryRequest,
    context: AppleExecutionContext,
  ): Promise<AppleDiscoveryResult> {
    if (!authorizedDiscovery(request, context)) return unauthorizedFailure();
    // `xcodebuild` takes a project or a workspace; it has no option for a bare
    // Swift package, so say so instead of reporting an incomplete host.
    if (!/\.(xcodeproj|xcworkspace)$/.test(request.projectPath)) {
      return invalidFailure(
        "The Simulator needs an Xcode project (.xcodeproj) or workspace (.xcworkspace); a Swift package (Package.swift) alone has none. Add one, then try again.",
        "project",
      );
    }
    let projectPath: string;
    try {
      request = {
        ...request,
        projectPath: await checkoutRelativeProjectPath(
          context.checkoutRoot,
          request.projectPath,
          this.#options.realpath,
        ),
      };
      projectPath = await confinedProjectPath(
        context.checkoutRoot,
        request.projectPath,
        this.#options.realpath,
      );
    } catch (error) {
      return invalidFailure(
        error instanceof ProjectPathRefusal
          ? error.message
          : "Apple project selection is unavailable.",
        "project",
      );
    }

    const developer = await this.#command(["xcode-select", "-p"], context, DISCOVERY_TIMEOUT_MS);
    if (!succeeded(developer)) {
      this.#lastToolchain = unavailableToolchain(this.#options.newId(), this.#options.now());
      this.#lastSimulators = [];
      return {
        kind: "failure",
        failure: {
          category: "xcode-not-found",
          message: "Xcode is unavailable on this host.",
          step: "xcode",
        },
      };
    }
    // Command Line Tools ship no xcodebuild, so the licence probe would fail
    // for a reason `xcodebuild -license accept` cannot fix.
    if (text(developer.stdout).trim().endsWith("/CommandLineTools")) {
      return unavailableFailure("Xcode is not selected; only the Command Line Tools are.", "xcode");
    }
    // Without an accepted licence every other xcodebuild probe fails the same
    // way, so ask first and name the step instead of reporting an incomplete host.
    const licence = await this.#command(
      ["xcodebuild", "-license", "check"],
      context,
      DISCOVERY_TIMEOUT_MS,
    );
    if (!succeeded(licence)) {
      // Only a refusal that names the licence is one: a probe that timed out,
      // never ran, or failed for another reason says nothing about it, and
      // asking to accept an accepted licence would send the person the wrong way.
      const refusedLicence =
        licence.termination === "exited" &&
        /licen[cs]e/i.test(`${text(licence.stdout)}\n${text(licence.stderr)}`);
      return refusedLicence
        ? unavailableFailure("The Xcode licence has not been accepted on this host.", "licence")
        : unavailableFailure("Apple project discovery is incomplete on this host.", "xcode");
    }
    const version = await this.#command(["xcodebuild", "-version"], context, DISCOVERY_TIMEOUT_MS);
    const swift = await this.#command(["swift", "--version"], context, DISCOVERY_TIMEOUT_MS);
    const sdks = await this.#command(["xcodebuild", "-showsdks"], context, DISCOVERY_TIMEOUT_MS);
    const changesBeforeDeviceList = this.#stateChangesDuringDiscovery.length;
    const revision = this.#simulatorRevision;
    const devices = await this.#command(
      ["xcrun", "simctl", "list", "devices", "available", "--json"],
      context,
      DISCOVERY_TIMEOUT_MS,
    );
    const project = await this.#command(
      ["xcodebuild", projectSelector(request.projectPath), projectPath, "-list", "-json"],
      context,
      DISCOVERY_TIMEOUT_MS,
    );
    if (![version, swift, sdks].every(succeeded)) {
      return unavailableFailure("Apple project discovery is incomplete on this host.", "xcode");
    }
    const inventory = parseSimulators(devices);
    this.#noteFoldable(devices);
    if (inventory === undefined) {
      return unavailableFailure("Apple project discovery is incomplete on this host.", "runtime");
    }
    if (!succeeded(project)) {
      return unavailableFailure("Apple project discovery is incomplete on this host.", "project");
    }

    const toolchain = decodeAppleToolchainDiscovery({
      toolchainId: this.#options.newId(),
      xcodeVersion: parseXcodeVersion(text(version.stdout)),
      xcodePath: xcodeApplicationPath(text(developer.stdout).trim()),
      developerDirectory: text(developer.stdout).trim(),
      swiftVersion: parseSwiftVersion(text(swift.stdout)),
      sdks: parseSdks(text(sdks.stdout)),
      available: true,
      discoveredAt: this.#options.now(),
    });
    const simulators = this.#stateChangesDuringDiscovery
      .slice(changesBeforeDeviceList)
      .reduce(withSimulatorState, inventory);
    let metadata: ReturnType<typeof parseProjectMetadata>;
    try {
      metadata = parseProjectMetadata(text(project.stdout));
    } catch {
      return invalidFailure("Apple project metadata is invalid.", "project");
    }
    const workspace = decodeAppleWorkspaceDiscovery({
      actionId: request.actionId,
      correlationId: request.correlationId,
      authority: request.authority,
      projectPath: request.projectPath,
      projectKind: projectKind(request.projectPath),
      ...metadata,
      sourceRevision: context.sourceRevision,
      discoveredAt: this.#options.now(),
    });
    const entry = { toolchain, workspace, simulators };
    this.#discovery.set(
      discoveryKey(request.threadId, request.checkoutId, request.projectPath),
      entry,
    );
    this.#lastToolchain = toolchain;
    this.#lastSimulators = simulators;
    if (revision === this.#simulatorRevision) {
      this.#simulatorRevision += 1;
      this.#observeSimulators(simulators);
    }
    this.#sequence += 1;
    return { kind: "discovered", ...entry };
  }

  async execute(
    request: AppleBuildRequest | AppleSimulatorRequest,
    context: AppleExecutionContext,
    feedback?: DeviceInputFeedback,
  ): Promise<AppleBuildEvidence> {
    const startedAt = this.#options.now();
    if (isBuildRequest(request) && isAbsolute(request.projectPath)) {
      // An absolute path inside the checkout names the same project as its
      // relative form; one outside it stays as given and is refused below.
      const given = request.projectPath;
      const projectPath = await checkoutRelativeProjectPath(
        context.checkoutRoot,
        given,
        this.#options.realpath,
      ).catch(() => given);
      request = { ...request, projectPath } as AppleBuildRequest;
    }
    if (
      !isBuildRequest(request) &&
      (isAppleSimulatorInputKind(request.kind) || isAppleSimulatorOpenInputKind(request.kind))
    ) {
      const prior = this.#findCompletedInput(request, context);
      if (prior !== undefined) return replayedFrom(prior);
    }
    // Register before the device-list refresh so a cancel that arrives while it
    // runs finds the action and aborts it.
    const controller = new AbortController();
    const active = this.#activate(request, context, controller, startedAt);
    try {
      if (!isBuildRequest(request)) {
        await this.#learnCreatedSimulator(request.simulatorId, context, controller.signal);
      }
      const decide = () => {
        const cached = this.#findDiscovery(request);
        return isBuildRequest(request)
          ? evaluateAppleBuildRequest(
              request,
              cached?.toolchain ?? this.#lastToolchain,
              context,
              cached?.simulators ?? this.#lastSimulators,
            )
          : evaluateAppleSimulatorRequest(
              request,
              context,
              cached?.simulators ?? this.#lastSimulators,
            );
      };
      let decision = decide();
      const doubted =
        decision.kind === "denied" ? this.#simulatorInDoubt(active, decision.reason) : undefined;
      if (doubted !== undefined) {
        await this.#observeDestination(doubted, context, controller.signal);
        decision = decide();
      }
      if (decision.kind === "denied") {
        return this.#record(
          evidenceForDenied(request, decision.reason, startedAt, this.#options.now()),
          context,
        );
      }
      if (request.kind === "archive") {
        return this.#record(
          evidence(request, "unavailable", startedAt, this.#options.now(), [], [], "not-required"),
          context,
        );
      }
      await this.#persistReceipts();
      const run = async (guard?: DeviceInputGuard) =>
        this.#record(await this.#run(request, context, controller.signal, active, guard), context);
      if (!feedback || isBuildRequest(request) || !isAppleSimulatorInputKind(request.kind)) {
        return await run();
      }
      const input = request;
      return await feedback.observe(
        controller,
        (input.kind === "tap" || input.kind === "long-press") && input.target !== undefined,
        async (signal) => {
          const screen = await this.#readScreen(
            {
              kind: "describe-ui",
              feedback: true,
              actionId: input.actionId,
              correlationId: input.correlationId,
              threadId: input.threadId,
              checkoutId: input.checkoutId,
              authority: input.authority,
              simulatorId: input.simulatorId,
              approval: { kind: "not-required" },
              timeoutMs: Math.min(input.timeoutMs, FEEDBACK_READ_MS),
            },
            context,
            signal,
          );
          return screen.kind === "described"
            ? describedAppleElements(screen.description, input.kind === "type-text")
            : undefined;
        },
        run,
      );
    } finally {
      this.#active.delete(String(request.actionId));
      try {
        await this.#persistReceipts();
      } finally {
        active.markDone();
      }
    }
  }

  async cancel(
    cancellation: ToolActionCancellation,
    context: AppleExecutionContext,
  ): Promise<boolean> {
    const active = this.#active.get(String(cancellation.actionId));
    if (
      active === undefined ||
      cancellation.correlationId !== active.request.correlationId ||
      !sameToolActionAuthority(cancellation.authority, active.request.authority) ||
      !sameToolActionAuthority(context.authority, active.context.authority) ||
      context.threadId !== active.context.threadId ||
      context.checkoutId !== active.context.checkoutId
    ) {
      return false;
    }
    active.controller.abort();
    return true;
  }

  async readScreenshotArtifact(
    reference: string,
    context: AppleExecutionContext,
  ): Promise<
    | { readonly kind: "found"; readonly bytes: Uint8Array }
    | { readonly kind: "unavailable"; readonly message: string }
    | { readonly kind: "unauthorized"; readonly message: string }
  > {
    const allowed = this.#recent.some(
      (entry) =>
        recentEvidenceMatches(entry, context) &&
        entry.evidence.artifacts.some(
          (artifact) => artifact.kind === "screenshot" && artifact.reference === reference,
        ),
    );
    if (!allowed) {
      return {
        kind: "unauthorized",
        message: "Apple screenshot evidence is not available for this thread.",
      };
    }
    const bytes = await this.#options.readArtifact?.(reference);
    if (bytes === undefined) {
      return {
        kind: "unavailable",
        message: "Apple screenshot evidence is no longer available on this host.",
      };
    }
    return { kind: "found", bytes };
  }

  /**
   * The text a `describe-ui` or `logs` action kept, for the tool result that
   * asked for it. Like a screenshot, it is read only through evidence this
   * thread and checkout already hold.
   */
  async readLogArtifact(
    reference: string,
    context: AppleExecutionContext,
  ): Promise<string | undefined> {
    const allowed = this.#recent.some(
      (entry) =>
        recentEvidenceMatches(entry, context) &&
        entry.evidence.artifacts.some(
          (artifact) => artifact.kind === "log" && artifact.reference === reference,
        ),
    );
    if (!allowed) return undefined;
    const bytes = await this.#options.readArtifact?.(reference);
    if (bytes === undefined || bytes.byteLength > MAX_LOG_ARTIFACT_BYTES) return undefined;
    return text(bytes);
  }

  /**
   * Records which way a Simulator sat when its live view began, as the desktop
   * read it. A rotate says the same afterwards; this covers a Simulator that
   * was already turned, or turned outside Octant.
   */
  noteOrientation(
    simulatorId: AppleSimulatorRecord["simulatorId"],
    orientation: "portrait" | "landscape",
  ): void {
    const known = this.#orientations.get(String(simulatorId))?.orientation;
    if (known === orientation || (known === undefined && orientation === "portrait")) return;
    this.#orientations.set(String(simulatorId), { simulatorId, orientation });
    this.#sequence += 1;
  }

  snapshot(context: AppleExecutionContext): AppleRuntimeSnapshot {
    void this.#refreshListedSimulators(context);
    return this.#readSnapshot(context);
  }

  /**
   * A snapshot that first waits, briefly, for the device list re-read this call
   * started or joined. A pane polling on a slow cadence, or one that just came
   * back to the front, then sees a Simulator made since the last poll in the
   * same answer instead of one poll later.
   */
  async refreshedSnapshot(context: AppleExecutionContext): Promise<AppleRuntimeSnapshot> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.#refreshListedSimulators(context),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, SIMULATOR_LIST_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
    return this.#readSnapshot(context);
  }

  #readSnapshot(context: AppleExecutionContext): AppleRuntimeSnapshot {
    const paneOpenRequest = this.#paneOpenRequests.get(String(context.threadId));
    return decodeAppleRuntimeSnapshot({
      sequence: this.#sequence,
      snapshotAt: this.#options.now(),
      toolchain: this.#lastToolchain,
      simulators: this.#lastSimulators,
      // What this host can do beyond the original actions; the pane offers
      // an item only once it is listed here.
      // Volume and Rotate ride the desktop's device helper, like every hardware key.
      // Recording is `simctl` alone, so it does not wait on that helper.
      capabilities: {
        openUrl: true,
        recordScreen: true,
        ...(this.#options.injectSimulatorInput === undefined
          ? {}
          : {
              volume: true,
              rotate: true,
              longPress: true,
              pinch: true,
              ...(this.#foldable.size === 0
                ? {}
                : {
                    foldable: this.#lastSimulators
                      .map((simulator) => String(simulator.simulatorId))
                      .filter((id) => this.#foldable.has(id)),
                  }),
            }),
      },
      // Only Simulators still discovered: a deleted one would otherwise stay
      // here for good and, past the contract's bound, fail every snapshot.
      orientations: [...this.#orientations.values()].filter((turned) =>
        this.#lastSimulators.some(
          (simulator) => String(simulator.simulatorId) === String(turned.simulatorId),
        ),
      ),
      recordings: [...this.#recordings.values()]
        .filter(
          (recording) =>
            String(recording.threadId) === String(context.threadId) &&
            String(recording.checkoutId) === String(context.checkoutId),
        )
        .map(({ simulatorId, startedAt }) => ({ simulatorId, startedAt })),
      active: [...this.#active.values()]
        .filter((active) => contextMatches(active.context, context))
        .map(({ progress }) => progress),
      recentEvidence: this.#recent
        .filter((entry) => recentEvidenceMatches(entry, context))
        .map(({ evidence }) => evidence),
      ...(paneOpenRequest !== undefined &&
      paneOpenRequest.threadId === context.threadId &&
      paneOpenRequest.checkoutId === context.checkoutId
        ? {
            paneOpenRequest: {
              requestId: paneOpenRequest.requestId,
              simulatorId: paneOpenRequest.simulatorId,
              ...(paneOpenRequest.projectPath === undefined
                ? {}
                : { projectPath: paneOpenRequest.projectPath }),
              requestedAt: paneOpenRequest.requestedAt,
            },
          }
        : {}),
    });
  }

  /**
   * Asks the renderer to show this Simulator in the in-app pane. The request
   * is host memory only: it is not journaled, and a restart forgets it.
   */
  requestPaneOpen(
    context: AppleExecutionContext,
    simulatorId: AppleSimulatorRecord["simulatorId"],
  ): AppleRuntimeSnapshot {
    const projectPath = this.#findDiscovery(context)?.workspace.projectPath;
    // Pane-open intents are transient UI hints, not task history. Keep recent
    // requests without retaining every task visited during the host lifetime.
    const threadKey = String(context.threadId);
    this.#paneOpenRequests.delete(threadKey);
    if (this.#paneOpenRequests.size >= 256) {
      const oldest = this.#paneOpenRequests.keys().next().value;
      if (oldest !== undefined) this.#paneOpenRequests.delete(oldest);
    }
    this.#paneOpenRequests.set(threadKey, {
      threadId: context.threadId,
      checkoutId: context.checkoutId,
      requestId: this.#options.newId(),
      simulatorId,
      ...(projectPath === undefined ? {} : { projectPath }),
      requestedAt: this.#options.now(),
    });
    this.#sequence += 1;
    return this.snapshot(context);
  }

  async reconcileAfterRestart(
    receipts: ReadonlyArray<AppleRuntimeReceipt>,
    context: AppleExecutionContext,
  ): Promise<ReadonlyArray<AppleBuildEvidence>> {
    const reconciled: AppleBuildEvidence[] = [];
    for (const receipt of receipts) {
      if (
        !sameToolActionAuthority(receipt.authority, context.authority) ||
        receipt.threadId !== context.threadId ||
        receipt.checkoutId !== context.checkoutId
      ) {
        continue;
      }
      let cleanup: AppleBuildEvidence["cleanup"] = "not-required";
      if (
        receipt.kind === "run" &&
        receipt.simulatorId !== undefined &&
        receipt.bundleIdentifier !== undefined
      ) {
        const result = await this.#options.execute(
          {
            argv: ["xcrun", "simctl", "terminate", receipt.simulatorId, receipt.bundleIdentifier],
            cwd: context.checkoutRoot,
            environment: {},
            timeoutMs: 30_000,
          },
          undefined,
        );
        cleanup = succeeded(result) && !result.cleanupUncertain ? "complete" : "uncertain";
      }
      const result = decodeAppleBuildEvidence({
        actionId: receipt.actionId,
        correlationId: receipt.correlationId,
        authority: receipt.authority,
        kind: receipt.kind,
        outcome: "interrupted",
        ...(receipt.simulatorId === undefined ? {} : { simulatorId: receipt.simulatorId }),
        ...(receipt.requestedBy === undefined ? {} : { requestedBy: receipt.requestedBy }),
        diagnostics: [
          {
            severity: "note",
            message: APPLE_HOST_RESTART_RECONCILIATION_NOTE,
          },
        ],
        artifacts: [],
        cleanup,
        durationMs: elapsed(receipt.startedAt, this.#options.now()),
        completedAt: this.#options.now(),
      });
      reconciled.push(this.#record(result, context));
    }
    await this.#options.persistReceipts?.([]);
    return reconciled;
  }

  async close(): Promise<void> {
    this.ownership.close();
    const activeActions = [...this.#active.values()];
    for (const active of activeActions) active.controller.abort();
    const recordings = [...this.#recordings.values()];
    this.#recordings.clear();
    for (const recording of recordings) recording.controller.abort();
    await Promise.allSettled([
      ...activeActions.map(({ done }) => done),
      ...recordings.map(({ finished }) => finished),
    ]);
    // An unfinished recording is the person's screen on disk; none outlives the host.
    await Promise.allSettled(
      recordings.map(async ({ path }) => {
        this.#capturesInProgress.delete(path);
        await rm(path, { force: true });
      }),
    );
  }

  /**
   * A Simulator made after the last discovery is missing from the cached list,
   * so a request naming it would be refused as an invalid destination. Read the
   * device list once more before refusing; known Simulators keep their state.
   */
  async #learnCreatedSimulator(
    simulatorId: AppleSimulatorRecord["simulatorId"],
    context: AppleExecutionContext,
    signal: AbortSignal,
  ): Promise<void> {
    const known = (records: ReadonlyArray<AppleSimulatorRecord>) =>
      records.some((record) => String(record.simulatorId) === String(simulatorId));
    if (
      known(this.#lastSimulators) ||
      [...this.#discovery.values()].some((e) => known(e.simulators))
    ) {
      return;
    }
    await this.#addListedSimulators(context, signal);
  }

  /**
   * The Simulator a refusal is about, when it rests on a state the cache may
   * have wrong. Xcode, a test run or a shell starts and stops Simulators
   * without the cache seeing it. An action of Octant's own on the same
   * Simulator keeps the state it set, so a boot that has not finished is not
   * taken for a running device.
   */
  #simulatorInDoubt(
    active: ActiveAction,
    reason: string,
  ): AppleSimulatorRecord["simulatorId"] | undefined {
    if (reason !== "destination-not-booted" && reason !== "destination-not-shutdown") {
      return undefined;
    }
    const { simulatorId } = active.request;
    const usedByAnother = [...this.#active.values()].some(
      (other) => other !== active && other.request.simulatorId === simulatorId,
    );
    return usedByAnother ? undefined : simulatorId;
  }

  /**
   * The pane's list follows the host while it is open: a snapshot read after
   * discovery re-reads the device list in the background, at most once per
   * interval however many panes or tools ask, and a Simulator made since then
   * shows up on the next read.
   */
  #refreshListedSimulators(context: AppleExecutionContext): Promise<void> {
    if (this.#discovery.size === 0) return Promise.resolve();
    if (this.#simulatorListRefresh !== undefined) return this.#simulatorListRefresh;
    const now = Date.now();
    if (now - this.#simulatorListReadAt < SIMULATOR_LIST_REFRESH_MS) return Promise.resolve();
    this.#simulatorListReadAt = now;
    const refresh = this.#addListedSimulators(context, new AbortController().signal)
      .catch(() => undefined)
      .finally(() => {
        this.#simulatorListRefresh = undefined;
      });
    this.#simulatorListRefresh = refresh;
    return refresh;
  }

  /**
   * The Simulator's state as the host's device list says now, written into the
   * cached lists when it is settled, or undefined when the list cannot be read or does not name
   * it. Xcode boots a Simulator for a test without the cache seeing it, so a
   * helper's cleanup reads this rather than the cache before it decides a
   * Simulator it held is off.
   */
  async simulatorStateNow(
    simulatorId: AppleSimulatorRecord["simulatorId"],
    context: AppleExecutionContext,
    signal = new AbortController().signal,
  ): Promise<AppleSimulatorRecord["state"] | undefined> {
    const observed = await this.#observeDestination(simulatorId, context, signal);
    return observed?.state;
  }

  #observeSimulators(simulators: ReadonlyArray<AppleSimulatorRecord>): void {
    this.#options.observeSimulators?.(simulators);
    this.ownership.reconcile(
      new Set(
        simulators
          .filter((device) => device.state !== "shutdown")
          .map((device) => device.simulatorId),
      ),
    );
  }

  async #observeDestination(
    simulatorId: AppleSimulatorRecord["simulatorId"],
    context: AppleExecutionContext,
    signal: AbortSignal,
  ) {
    const revision = this.#simulatorRevision;
    const simulators = await this.#listAvailableSimulators(context, signal);
    if (simulators === undefined || revision !== this.#simulatorRevision) return undefined;
    this.#observeSimulators(simulators);
    const state = simulators.find((device) => device.simulatorId === simulatorId)?.state;
    // Only a settled state is written back. A passing one (booting, shutting
    // down) cached here made the shutdown policy refuse the Simulator, and the
    // pane's list refresh, which only adds Simulators, never cleared it.
    if (state === "booted" || state === "shutdown") {
      this.#setSimulatorState(simulatorId, state);
      this.#sequence += 1;
    }
    return { state, simulators };
  }

  async #listAvailableSimulators(context: AppleExecutionContext, signal: AbortSignal) {
    const listed = await this.#command(
      ["xcrun", "simctl", "list", "devices", "available", "--json"],
      context,
      DISCOVERY_TIMEOUT_MS,
      signal,
    );
    this.#noteFoldable(listed);
    return parseSimulators(listed);
  }

  /**
   * Names the lit screen of a Simulator that folds. It has two, and `simctl`
   * refuses to choose between them. The outer one is lit unless the hinge says
   * the device is open, which is also how one boots.
   */
  async #litDisplay(
    simulatorId: AppleSimulatorRequest["simulatorId"],
    signal: AbortSignal,
  ): Promise<readonly string[]> {
    if (!this.#foldable.has(String(simulatorId))) return [];
    const fold = await this.#options.readSimulatorFold?.(simulatorId, FOLD_READ_MS, signal);
    const open = fold !== undefined && fold >= DEVICE_FOLD_INNER_SCREEN_DEGREES;
    return [open ? "--display=primary-1" : "--display=primary"];
  }

  /** A list that could not be read says nothing about which Simulators fold. */
  #noteFoldable(listed: AppleProcessResult): void {
    if (succeeded(listed)) this.#foldable = new Set(foldableSimulators(text(listed.stdout)));
  }

  /** Adds Simulators the device list names that no cached list has; known ones keep their state. */
  async #addListedSimulators(context: AppleExecutionContext, signal: AbortSignal): Promise<void> {
    const revision = this.#simulatorRevision;
    const fresh = await this.#listAvailableSimulators(context, signal);
    if (fresh === undefined || revision !== this.#simulatorRevision) return;
    this.#observeSimulators(fresh);
    let added = false;
    const addMissing = (records: ReadonlyArray<AppleSimulatorRecord>) => {
      const missing = fresh.filter(
        (record) =>
          !records.some((owned) => String(owned.simulatorId) === String(record.simulatorId)),
      );
      if (missing.length === 0) return records;
      added = true;
      return [...records, ...missing];
    };
    this.#lastSimulators = addMissing(this.#lastSimulators);
    for (const [key, entry] of this.#discovery) {
      this.#discovery.set(key, { ...entry, simulators: addMissing(entry.simulators) });
    }
    if (added) this.#sequence += 1;
  }

  #findDiscovery(
    request: Pick<AppleActionRequest, "threadId" | "checkoutId"> & {
      readonly projectPath?: string;
    },
  ): DiscoveryCacheEntry | undefined {
    if (request.projectPath !== undefined) {
      return this.#discovery.get(
        discoveryKey(request.threadId, request.checkoutId, request.projectPath),
      );
    }
    const prefix = `${request.threadId}:${request.checkoutId}:`;
    return [...this.#discovery.entries()].find(([key]) => key.startsWith(prefix))?.[1];
  }

  #activate(
    request: AppleActionRequest,
    context: AppleExecutionContext,
    controller: AbortController,
    startedAt: string,
  ): ActiveAction {
    if (this.#active.has(String(request.actionId)))
      throw new Error("Apple action is already active.");
    const progress = this.#progress(request, "queued", "authorizing");
    const receipt: AppleRuntimeReceipt = {
      actionId: request.actionId,
      correlationId: request.correlationId,
      authority: request.authority,
      threadId: request.threadId,
      checkoutId: request.checkoutId,
      kind: request.kind,
      ...(request.simulatorId === undefined ? {} : { simulatorId: request.simulatorId }),
      ...(!("bundleIdentifier" in request) || request.bundleIdentifier === undefined
        ? {}
        : { bundleIdentifier: request.bundleIdentifier }),
      ...(!("requestedBy" in request) || request.requestedBy === undefined
        ? {}
        : { requestedBy: request.requestedBy }),
      startedAt,
    };
    let markDone = () => {};
    const done = new Promise<void>((resolveDone) => {
      markDone = resolveDone;
    });
    const active = { request, context, controller, progress, receipt, done, markDone };
    this.#active.set(String(request.actionId), active);
    return active;
  }

  async #run(
    request: AppleActionRequest,
    context: AppleExecutionContext,
    signal: AbortSignal,
    active: ActiveAction,
    guard?: DeviceInputGuard,
  ): Promise<AppleBuildEvidence> {
    const startedAt = active.receipt.startedAt;
    const outputs: Uint8Array[] = [];
    let artifacts: AppleBuildEvidence["artifacts"] = [];
    let cleanup: AppleBuildEvidence["cleanup"] = "complete";
    let terminal: AppleProcessResult;
    // Set once a build makes its derived-data directory, so the action removes
    // it however it ends.
    let derivedRoot: string | undefined;
    try {
      if (request.kind === "boot") {
        this.#advance(active, "preparing-destination");
        const previous = this.#simulatorState(request.simulatorId);
        this.#setSimulatorState(request.simulatorId, "booting");
        try {
          terminal = await this.#command(
            ["xcrun", "simctl", "boot", request.simulatorId],
            context,
            request.timeoutMs,
            signal,
          );
          if (succeeded(terminal)) {
            terminal = await this.#command(
              ["xcrun", "simctl", "bootstatus", request.simulatorId, "-b"],
              context,
              request.timeoutMs,
              signal,
            );
          }
          this.#settleBoot(request.simulatorId, previous, succeeded(terminal));
        } catch (error) {
          this.#settleBoot(request.simulatorId, previous, false);
          throw error;
        }
      } else if (request.kind === "shutdown") {
        this.#advance(active, "cleaning-up");
        terminal = await this.#command(
          ["xcrun", "simctl", "shutdown", request.simulatorId],
          context,
          request.timeoutMs,
          signal,
        );
        // Only a confirmed shutdown ends the recording; a failed one leaves the
        // Simulator booted and the recording still stoppable.
        if (succeeded(terminal)) await this.#discardRecording(request.simulatorId);
      } else if (request.kind === "terminate") {
        this.#advance(active, "terminating");
        terminal = await this.#command(
          ["xcrun", "simctl", "terminate", request.simulatorId, request.bundleIdentifier!],
          context,
          request.timeoutMs,
          signal,
        );
      } else if (request.kind === "screenshot") {
        this.#advance(active, "capturing-screen");
        // A capture whose process outlived its timeout can write its file after
        // this action already removed it; the next capture clears what is left.
        await sweepStaleCaptures(
          this.#captureDirectory,
          this.#capturePrefix,
          Date.now(),
          this.#capturesInProgress,
        );
        // One file per attempt, not per action: a retry of a capture whose
        // first process is still alive would otherwise share its path, and the
        // two writers would race for the file the retry then reads.
        const capturePath = join(
          this.#captureDirectory,
          `${this.#capturePrefix}${request.actionId}-${randomUUID()}.png`,
        );
        // The capture lands in a host-private directory, created 0700, that no
        // other confined launch can read; only this launch is granted it as a
        // write root.
        let captureDirectoryReady = true;
        try {
          await mkdir(this.#captureDirectory, { recursive: true, mode: 0o700 });
        } catch {
          captureDirectoryReady = false;
        }
        this.#capturesInProgress.add(capturePath);
        let exitedCleanly = false;
        const display = await this.#litDisplay(request.simulatorId, signal);
        // Whatever happens to the command, the read or the artifact write, the
        // raw screen must not stay behind in the temporary directory.
        try {
          terminal = captureDirectoryReady
            ? await this.#command(
                [
                  "xcrun",
                  "simctl",
                  "io",
                  request.simulatorId,
                  "screenshot",
                  "--type",
                  "png",
                  ...display,
                  capturePath,
                ],
                context,
                request.timeoutMs,
                signal,
                { additionalWriteRoots: [this.#captureDirectory] },
              )
            : unavailableInputResult("The screen-capture directory is unavailable on this host.");
          exitedCleanly = terminal.termination === "exited" && !terminal.cleanupUncertain;
          if (succeeded(terminal)) {
            const bytes = await readCapture(capturePath, "png");
            if (bytes === undefined) {
              // simctl exited 0 without the file it was asked for: an empty
              // frame would render as nothing and taps on it would be dropped.
              terminal = {
                ...terminal,
                exitCode: 1,
                stderr: appendLine(terminal.stderr, "simctl reported a capture but wrote no PNG."),
              };
            } else {
              const screenshotReference = `apple-screenshot-${request.actionId}`;
              await this.#writeArtifact(screenshotReference, [bytes]);
              artifacts = [{ kind: "screenshot", reference: screenshotReference }];
            }
          }
        } finally {
          this.#capturesInProgress.delete(capturePath);
          // A removal that fails must not throw past this action: that turned a
          // known result into "interrupted". It counts as unconfirmed instead,
          // so the return visits below still come back for the path.
          await rm(capturePath, { force: true }).catch(() => {
            exitedCleanly = false;
          });
          // A command that did not end as a confirmed clean exit may still have
          // a process out there, and it can write the file after the removal
          // above. No later capture is promised, so this action comes back for
          // its own file, later each time; the timers never keep the host alive.
          // A host restart in between is covered by the sweep at start.
          if (!exitedCleanly) {
            for (const delayMs of CAPTURE_RETURN_VISITS_MS) {
              setTimeout(() => {
                // A retry under the same action id reuses this path; while it
                // runs the file is its own, and its `finally` removes it.
                if (this.#capturesInProgress.has(capturePath)) return;
                // Nothing awaits this; a path that cannot be removed is left to
                // the next sweep instead of becoming an unhandled rejection.
                void rm(capturePath, { force: true }).catch(() => undefined);
              }, delayMs).unref();
            }
          }
        }
      } else if (!isBuildRequest(request) && isAppleSimulatorOpenInputKind(request.kind)) {
        // Allow input opens the grant on the host; this action itself injects
        // nothing, so it must not wait on a helper the destination does not need.
        this.#advance(active, "completed", "completed");
        const note = redactedAppleOpenInputDiagnostic();
        const logReference = `apple-log-${request.actionId}`;
        await this.#writeArtifact(logReference, [new TextEncoder().encode(`${note.message}\n`)]);
        return evidence(
          request,
          "succeeded",
          startedAt,
          this.#options.now(),
          [note],
          [{ kind: "log", reference: logReference }],
          "not-required",
        );
      } else if (request.kind === "describe-ui") {
        this.#advance(active, "capturing-screen");
        const screen = await this.#readScreen(request, context, signal);
        const logReference = `apple-log-${request.actionId}`;
        if (screen.kind === "failed") {
          await this.#writeArtifact(logReference, [
            new TextEncoder().encode(`${screen.message}\n`),
          ]);
          this.#advance(active, "completed", "completed");
          return evidence(
            request,
            screen.outcome,
            startedAt,
            this.#options.now(),
            [{ severity: "note", message: screen.message }],
            [{ kind: "log", reference: logReference }],
            screen.cleanup,
          );
        }
        const described = describedAppleElements(screen.description);
        await this.#writeArtifact(logReference, [new TextEncoder().encode(`${described.text}\n`)]);
        this.#advance(active, "completed", "completed");
        return evidence(
          request,
          "succeeded",
          startedAt,
          this.#options.now(),
          [
            {
              severity: "note",
              message: described.truncated
                ? `describe-ui listed ${described.shown} of ${described.total} elements`
                : `describe-ui listed ${described.total} elements`,
            },
          ],
          [{ kind: "log", reference: logReference }],
          screen.cleanup,
          described.truncated,
        );
      } else if (request.kind === "logs" && request.bundleIdentifier !== undefined) {
        this.#advance(active, "collecting-logs");
        const collected = await this.#collectLogs(
          request,
          request.bundleIdentifier,
          context,
          signal,
        );
        const logReference = `apple-log-${request.actionId}`;
        await this.#writeArtifact(logReference, [new TextEncoder().encode(`${collected.text}\n`)]);
        this.#advance(active, "completed", "completed");
        return evidence(
          request,
          collected.outcome,
          startedAt,
          this.#options.now(),
          [{ severity: "note", message: collected.note }],
          [{ kind: "log", reference: logReference }],
          collected.cleanup,
          collected.truncated,
        );
      } else if (request.kind === "start-recording") {
        this.#advance(active, "capturing-screen");
        const started = await this.#startRecording(request, context);
        const note = {
          severity: "note" as const,
          message: started.started ? "start-recording completed" : started.reason,
        };
        const logReference = `apple-log-${request.actionId}`;
        await this.#writeArtifact(logReference, [new TextEncoder().encode(`${note.message}\n`)]);
        this.#advance(active, "completed", "completed");
        return evidence(
          request,
          started.started ? "succeeded" : "failed",
          startedAt,
          this.#options.now(),
          [note],
          [{ kind: "log", reference: logReference }],
          "complete",
        );
      } else if (request.kind === "stop-recording") {
        this.#advance(active, "capturing-screen");
        const stopped = await this.#stopRecording(request, context);
        const note = {
          severity: "note" as const,
          message: stopped.saved ? "stop-recording completed" : stopped.reason,
        };
        const logReference = `apple-log-${request.actionId}`;
        await this.#writeArtifact(logReference, [new TextEncoder().encode(`${note.message}\n`)]);
        this.#advance(active, "completed", "completed");
        return evidence(
          request,
          stopped.saved ? "succeeded" : "failed",
          startedAt,
          this.#options.now(),
          [note],
          [
            { kind: "log", reference: logReference },
            ...(stopped.saved
              ? [{ kind: "recording" as const, reference: stopped.reference }]
              : []),
          ],
          "complete",
        );
      } else if (request.kind === "open-url") {
        const url = request.url;
        if (url === undefined) throw new Error("open-url reached the host without an address.");
        this.#advance(active, "launching");
        // The address is one argv entry handed to simctl, never a shell word.
        terminal = await this.#command(
          ["xcrun", "simctl", "openurl", request.simulatorId, url],
          context,
          request.timeoutMs,
          signal,
        );
        // simctl's own output can quote the address, so the log and the
        // evidence keep only the note, which names the origin.
        const outcome = outcomeFor(terminal);
        const note = deviceOpenUrlDiagnostic(url, outcome === "succeeded" ? "completed" : outcome);
        cleanup = terminal.cleanupUncertain ? "uncertain" : "complete";
        const logReference = `apple-log-${request.actionId}`;
        await this.#writeArtifact(logReference, [new TextEncoder().encode(`${note.message}\n`)]);
        this.#advance(active, "completed", "completed");
        return evidence(
          request,
          outcome,
          startedAt,
          this.#options.now(),
          [note],
          [{ kind: "log", reference: logReference }],
          cleanup,
        );
      } else if (request.kind === "list-apps") {
        this.#advance(active, "collecting-logs");
        const listed = await this.#command(
          ["xcrun", "simctl", "listapps", request.simulatorId],
          context,
          request.timeoutMs,
          signal,
        );
        const outcome = outcomeFor(listed);
        const apps = describedSimulatorApps(
          outcome === "succeeded" ? parseSimulatorApps(text(listed.stdout)) : [],
        );
        const note = {
          severity: "note" as const,
          message:
            outcome === "succeeded"
              ? "list-apps completed"
              : inputFailureNote(request, outcome, text(listed.stderr), context),
        };
        const logReference = `apple-log-${request.actionId}`;
        await this.#writeArtifact(logReference, [
          new TextEncoder().encode(`${outcome === "succeeded" ? apps.text : note.message}\n`),
        ]);
        this.#advance(active, "completed", "completed");
        return evidence(
          request,
          outcome,
          startedAt,
          this.#options.now(),
          [note],
          [{ kind: "log", reference: logReference }],
          listed.cleanupUncertain ? "uncertain" : "complete",
          apps.truncated,
        );
      } else if (!isBuildRequest(request) && isAppleAppManagementKind(request.kind)) {
        this.#advance(
          active,
          request.kind === "install"
            ? "installing"
            : request.kind === "launch"
              ? "launching"
              : "preparing-destination",
        );
        terminal = await this.#manageSimulator(request, context, signal);
        const outcome = outcomeFor(terminal);
        const note =
          outcome === "succeeded"
            ? redactedAppleManagementDiagnostic(request)
            : {
                severity: "note" as const,
                message: managementFailureNote(request, outcome, text(terminal.stderr), context),
              };
        const logReference = `apple-log-${request.actionId}`;
        await this.#writeArtifact(logReference, [new TextEncoder().encode(`${note.message}\n`)]);
        this.#advance(active, "completed", "completed");
        return evidence(
          request,
          outcome,
          startedAt,
          this.#options.now(),
          [note],
          [{ kind: "log", reference: logReference }],
          terminal.cleanupUncertain ? "uncertain" : "complete",
        );
      } else if (request.kind === "fold") {
        this.#advance(active, "injecting-input");
        terminal = this.#foldable.has(String(request.simulatorId))
          ? await this.#injectInput(request, context, signal)
          : refusedResult("no-hinge: only a foldable Simulator, such as iPhone Duo, folds");
        const outcome = outcomeFor(terminal);
        const note =
          outcome === "succeeded"
            ? redactedAppleManagementDiagnostic(request)
            : {
                severity: "note" as const,
                message: inputFailureNote(request, outcome, text(terminal.stderr), context),
              };
        const logReference = `apple-log-${request.actionId}`;
        await this.#writeArtifact(logReference, [new TextEncoder().encode(`${note.message}\n`)]);
        this.#advance(active, "completed", "completed");
        return evidence(
          request,
          outcome,
          startedAt,
          this.#options.now(),
          [note],
          [{ kind: "log", reference: logReference }],
          terminal.cleanupUncertain ? "uncertain" : "complete",
        );
      } else if (request.kind === "rotate") {
        this.#advance(active, "injecting-input");
        // Rotating is the desktop helper's job, like input: simctl has no
        // rotate command, and Octant never scripts Simulator.app.
        terminal = await this.#injectInput(request, context, signal);
        const outcome = outcomeFor(terminal);
        const turned = text(terminal.stdout).trim();
        if (
          outcome === "succeeded" &&
          request.simulatorId !== undefined &&
          (turned === "portrait" || turned === "landscape")
        ) {
          this.#orientations.set(String(request.simulatorId), {
            simulatorId: request.simulatorId,
            orientation: turned,
          });
        }
        const note = {
          severity: "note" as const,
          message:
            outcome === "succeeded"
              ? request.orientation === undefined
                ? "rotate completed"
                : `rotate to ${request.orientation} completed`
              : `rotate ${outcome}: ${text(terminal.stderr).trim()}`.trimEnd(),
        };
        cleanup = terminal.cleanupUncertain ? "uncertain" : "complete";
        const logReference = `apple-log-${request.actionId}`;
        await this.#writeArtifact(logReference, [new TextEncoder().encode(`${note.message}\n`)]);
        this.#advance(active, "completed", "completed");
        return evidence(
          request,
          outcome,
          startedAt,
          this.#options.now(),
          [note],
          [{ kind: "log", reference: logReference }],
          cleanup,
        );
      } else if (!isBuildRequest(request) && isAppleSimulatorInputKind(request.kind)) {
        this.#advance(active, "injecting-input");
        let deliveredRequest: SimulatorInputRequest = request;
        let recordedRequest: Pick<
          AppleSimulatorRequest,
          "kind" | "text" | "key" | "target" | "point" | "toPoint" | "scale" | "durationMs"
        > = request;
        let lookupCleanup: AppleBuildEvidence["cleanup"] = "complete";
        if (
          (request.kind === "tap" || request.kind === "long-press") &&
          request.target !== undefined
        ) {
          const startedMs = Date.now();
          const { target, requestedBy: _requestedBy, ...describeBase } = request;
          const screen = await this.#readScreen(
            { ...describeBase, kind: "describe-ui" },
            context,
            signal,
          );
          if (screen.kind === "failed") {
            const logReference = `apple-log-${request.actionId}`;
            await this.#writeArtifact(logReference, [
              new TextEncoder().encode(`${screen.message}\n`),
            ]);
            this.#advance(active, "completed", "completed");
            return evidence(
              request,
              screen.outcome,
              startedAt,
              this.#options.now(),
              [{ severity: "note", message: screen.message }],
              [{ kind: "log", reference: logReference }],
              screen.cleanup,
            );
          }
          lookupCleanup = screen.cleanup;
          guard?.remember(describedAppleElements(screen.description));
          if (
            screen.description.truncated ||
            screen.description.total > screen.description.elements.length
          ) {
            // Matching a partial accessibility tree could hide a duplicate
            // element or a higher-priority identifier omitted past the cap.
            const total = Math.max(screen.description.total, screen.description.elements.length);
            const countDetail =
              total > screen.description.elements.length
                ? `${screen.description.elements.length} of ${total} elements returned`
                : `${screen.description.elements.length} elements returned before traversal limit`;
            const message = `target-truncated: the Simulator's accessibility hierarchy was truncated (${countDetail}), so ${JSON.stringify(target)} cannot be matched uniquely; call describe-ui and tap its point`;
            const logReference = `apple-log-${request.actionId}`;
            await this.#writeArtifact(logReference, [new TextEncoder().encode(`${message}\n`)]);
            this.#advance(active, "completed", "completed");
            return evidence(
              request,
              "failed",
              startedAt,
              this.#options.now(),
              [{ severity: "note", message }],
              [{ kind: "log", reference: logReference }],
              lookupCleanup,
              true,
            );
          }
          const matched = matchAppleElement(screen.description.elements, target);
          if (matched.kind === "refused") {
            const logReference = `apple-log-${request.actionId}`;
            await this.#writeArtifact(logReference, [
              new TextEncoder().encode(`${matched.message}\n`),
            ]);
            this.#advance(active, "completed", "completed");
            return evidence(
              request,
              "failed",
              startedAt,
              this.#options.now(),
              [{ severity: "note", message: matched.message }],
              [{ kind: "log", reference: logReference }],
              lookupCleanup,
            );
          }
          const remainingMs = request.timeoutMs - (Date.now() - startedMs);
          if (remainingMs <= 0) {
            const message = `${request.kind} timed-out: reading the Simulator's screen used the action's time; nothing was pressed`;
            const logReference = `apple-log-${request.actionId}`;
            await this.#writeArtifact(logReference, [new TextEncoder().encode(`${message}\n`)]);
            this.#advance(active, "completed", "completed");
            return evidence(
              request,
              "timed-out",
              startedAt,
              this.#options.now(),
              [{ severity: "note", message }],
              [{ kind: "log", reference: logReference }],
              lookupCleanup,
            );
          }
          const { target: _resolvedTarget, ...tapBase } = request;
          deliveredRequest = {
            ...tapBase,
            point: matched.element.center,
            upright: true,
            timeoutMs: remainingMs,
          };
          recordedRequest = {
            ...request,
            point: matched.element.center,
          };
        }
        if (signal.aborted || guard?.current() === false) {
          return evidence(
            request,
            "cancelled",
            startedAt,
            this.#options.now(),
            [{ severity: "note", message: "Input cancelled before delivery." }],
            [],
            lookupCleanup,
          );
        }
        terminal = await this.#injectInput(deliveredRequest, context, signal);
        // Typed text must never land in stdout/stderr artifacts or diagnostics.
        // Success is verified by a later screenshot, log, or assertion.
        const note = succeeded(terminal)
          ? request.kind === "type-text" && text(terminal.stdout).trim() === PASTED
            ? pastedTextNote(request.text)
            : redactedAppleInputDiagnostic(recordedRequest)
          : {
              severity: "note" as const,
              message:
                request.kind === "type-text"
                  ? typedTextFailureNote(outcomeFor(terminal), text(terminal.stderr))
                  : inputFailureNote(request, outcomeFor(terminal), text(terminal.stderr), context),
            };
        cleanup =
          lookupCleanup === "uncertain" || terminal.cleanupUncertain ? "uncertain" : "complete";
        const logReference = `apple-log-${request.actionId}`;
        await this.#writeArtifact(logReference, [new TextEncoder().encode(`${note.message}\n`)]);
        artifacts = [{ kind: "log", reference: logReference }];
        this.#advance(active, "completed", "completed");
        return evidence(
          request,
          outcomeFor(terminal),
          startedAt,
          this.#options.now(),
          [note],
          artifacts,
          cleanup,
        );
      } else if (isBuildRequest(request)) {
        const projectPath = await confinedProjectPath(
          context.checkoutRoot,
          request.projectPath,
          this.#options.realpath,
        );
        this.#advance(active, request.kind === "test" ? "testing" : "building");
        derivedRoot = resolve(context.artifactRoot, `derived-${request.actionId}`);
        await mkdir(derivedRoot, { recursive: true, mode: 0o700 });
        const resultBundle = resolve(derivedRoot, "results.xcresult");
        const buildGrants = { additionalWriteRoots: [derivedRoot] };
        let readiness: AppleProcessResult | undefined;
        if (request.kind === "run" && request.simulatorId !== undefined) {
          this.#advance(active, "preparing-destination");
          if (context.requireRunningSimulator) {
            // Even a readiness probe with bootstatus -b starts a stopped device.
            const observed = await this.#observeDestination(request.simulatorId, context, signal);
            const running = observed?.simulators.filter(
              (device) => device.platform === request.platform && device.state === "booted",
            );
            if (running?.length !== 1 || running[0]?.simulatorId !== request.simulatorId) {
              return evidenceForDenied(
                request,
                observed?.state === "booted" ? "destination-changed" : "destination-not-booted",
                startedAt,
                this.#options.now(),
              );
            }
          } else {
            readiness = await this.#ensureSimulatorBooted(
              request.simulatorId,
              context,
              request.timeoutMs,
              signal,
            );
          }
        }
        if (request.kind === "test") {
          // `xcodebuild test` builds and tests in one launch, which would run
          // the project's Run Script phases under the test session's widened
          // profile. Splitting the phases confines the session-specific
          // grants to the launch that measured the need; both phases still
          // write to the action's derived-data directory.
          const sharedArguments = xcodebuildArguments(request, projectPath, derivedRoot);
          const buildPhase = await this.#command(
            [...sharedArguments, "build-for-testing"],
            context,
            request.timeoutMs,
            signal,
            buildGrants,
          );
          terminal = succeeded(buildPhase)
            ? await this.#command(
                [...sharedArguments, "-resultBundlePath", resultBundle, "test-without-building"],
                context,
                request.timeoutMs,
                signal,
                { ...buildGrants, ...appleToolchainTestGrants(homedir()) },
              )
            : buildPhase;
          artifacts = [{ kind: "xcresult", reference: `apple-xcresult-${request.actionId}` }];
        } else {
          terminal =
            readiness !== undefined && !succeeded(readiness)
              ? readiness
              : await this.#command(
                  [
                    ...xcodebuildArguments(request, projectPath, derivedRoot),
                    request.kind === "clean" ? "clean" : "build",
                  ],
                  context,
                  request.timeoutMs,
                  signal,
                  buildGrants,
                );
        }
        if (request.kind === "run" && succeeded(terminal)) {
          const settings = await this.#command(
            xcodebuildSettingsCommand(request, projectPath, derivedRoot),
            context,
            request.timeoutMs,
            signal,
            buildGrants,
          );
          terminal = settings;
          if (succeeded(settings)) {
            const product = parseBuildProduct(text(settings.stdout), derivedRoot);
            this.#advance(active, "installing");
            terminal = await this.#command(
              ["xcrun", "simctl", "install", request.simulatorId!, product.applicationPath],
              context,
              request.timeoutMs,
              signal,
              { additionalReadRoots: [derivedRoot] },
            );
            if (succeeded(terminal)) {
              this.#advance(active, "launching");
              terminal = await this.#command(
                [
                  "xcrun",
                  "simctl",
                  "launch",
                  "--terminate-running-process",
                  request.simulatorId!,
                  product.bundleIdentifier,
                ],
                context,
                request.timeoutMs,
                signal,
              );
              active.receipt.bundleIdentifier = product.bundleIdentifier;
              await this.#persistReceipts();
              artifacts = [
                { kind: "application", reference: `apple-application-${request.actionId}` },
              ];
            }
          }
        }
      } else {
        throw new Error("Apple action kind is unsupported.");
      }
      outputs.push(terminal.stdout, terminal.stderr);
      if (succeeded(terminal) && request.kind === "shutdown") {
        this.#setSimulatorState(request.simulatorId, "shutdown");
        this.#orientations.delete(String(request.simulatorId));
      }
      cleanup = terminal.cleanupUncertain ? "uncertain" : "complete";
      const logReference = `apple-log-${request.actionId}`;
      await this.#writeArtifact(logReference, outputs);
      artifacts = [{ kind: "log", reference: logReference }, ...artifacts];
      this.#advance(active, "completed", "completed");
      return evidence(
        request,
        outcomeFor(terminal),
        startedAt,
        this.#options.now(),
        diagnosticsFor(outputs, context),
        artifacts,
        cleanup,
      );
    } catch (error) {
      // Whatever threw is the reason this action has no evidence; dropping it
      // left the person with "interrupted" and an empty log. Typed text never
      // enters the note: an error raised on a type-text path can quote the
      // script, so that kind records the fact without the detail.
      const note = unrecordedActionNote(request, error, context);
      // Read before the note joins the log: with no other output the note
      // would be picked up as the log's last line and listed twice.
      const diagnostics = [
        ...diagnosticsFor(outputs, context).slice(0, MAX_DIAGNOSTICS - 1),
        { severity: "note" as const, message: note },
      ];
      outputs.push(new TextEncoder().encode(`${note}\n`));
      const logReference = `apple-log-${request.actionId}`;
      await this.#writeArtifact(logReference, outputs);
      return evidence(
        request,
        signal.aborted ? "cancelled" : "interrupted",
        startedAt,
        this.#options.now(),
        diagnostics,
        [{ kind: "log", reference: logReference }],
        "uncertain",
      );
    } finally {
      // Nothing reads a build's derived data once its action ends: a run's app
      // is already copied into the Simulator, and every action builds into its
      // own directory, so keeping one buys no incremental build either. Kept,
      // each build left a full Xcode build tree behind. A process that outlived
      // its action can recreate part of it; the host sweeps that at start.
      if (derivedRoot !== undefined) {
        if (request.kind === "test") {
          await keepResultBundle(
            resolve(derivedRoot, "results.xcresult"),
            resolve(context.artifactRoot, `apple-xcresult-${request.actionId}`),
          );
        }
        await rm(derivedRoot, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  }

  /**
   * An app's unified-log lines from the Simulator, and its newest crash
   * reports when asked for. The log's `process` is the executable's name, not
   * the bundle identifier, so the executable is read from the installed app
   * first; the app's own subsystem lines are matched either way.
   */
  async #collectLogs(
    request: AppleSimulatorRequest,
    bundleIdentifier: string,
    context: AppleExecutionContext,
    signal: AbortSignal,
  ): Promise<{
    readonly outcome: AppleBuildEvidence["outcome"];
    readonly text: string;
    readonly note: string;
    readonly cleanup: AppleBuildEvidence["cleanup"];
    readonly truncated?: boolean;
  }> {
    const info = await this.#command(
      ["xcrun", "simctl", "appinfo", request.simulatorId, bundleIdentifier],
      context,
      request.timeoutMs,
      signal,
    );
    const executable = succeeded(info) ? simulatorAppExecutable(text(info.stdout)) : undefined;
    const minutes = Math.ceil((request.sinceSeconds ?? DEFAULT_LOG_WINDOW_SECONDS) / 60);
    const shown = await this.#command(
      [
        "xcrun",
        "simctl",
        "spawn",
        request.simulatorId,
        "log",
        "show",
        "--style",
        "compact",
        "--last",
        `${minutes}m`,
        "--predicate",
        simulatorAppLogPredicate(bundleIdentifier, executable),
      ],
      context,
      request.timeoutMs,
      signal,
      undefined,
      // `log show` has no tail bound of its own, and the window can hold more
      // than the capture keeps; the newest lines are the ones asked about.
      "newest",
    );
    const cleanup = info.cleanupUncertain || shown.cleanupUncertain ? "uncertain" : "complete";
    if (!succeeded(shown)) {
      const said = sanitizedOutput([shown.stderr, shown.stdout], context);
      const reason =
        said
          .split(/\r?\n/)
          .find((line) => line.trim().length > 0)
          ?.trim() ?? "";
      const outcome = outcomeFor(shown);
      return {
        outcome,
        text: said,
        note: `logs ${outcome}${reason === "" ? "" : `: ${reason}`}`.slice(
          0,
          MAX_DIAGNOSTIC_LENGTH,
        ),
        cleanup,
      };
    }
    const includeCrashes = request.includeCrashes === true;
    const log = boundedDeviceLogTail(
      sanitizedOutput([shown.stdout], context),
      includeCrashes ? DEVICE_LOG_BUDGET_BESIDE_CRASHES : DEVICE_LOG_BUDGET,
    );
    const sections = [
      `--- ${bundleIdentifier} (${executable ?? "executable unknown"}, last ${minutes} min) ---`,
      log.text || "(no lines)",
    ];
    const notes = [
      `logs returned ${log.lines} ${log.lines === 1 ? "line" : "lines"} from ${bundleIdentifier}`,
    ];
    if (executable === undefined) {
      notes.push(
        "the installed app's executable could not be read, so only its subsystem's lines are shown",
      );
    }
    let truncated = log.truncated;
    if (includeCrashes) {
      const reports = await readAppleCrashReports(
        this.#options.diagnosticReportsDirectory ??
          join(homedir(), "Library", "Logs", "DiagnosticReports"),
        bundleIdentifier,
      );
      sections.push("--- crash reports ---");
      if (reports.length === 0) sections.push(`(no crash reports for ${bundleIdentifier})`);
      for (const report of reports) {
        sections.push(`--- ${report.name} (${report.modifiedAt}) ---`, report.text);
        truncated ||= report.truncated;
      }
      notes[0] = `${notes[0]} and ${reports.length} crash reports`;
    }
    return {
      outcome: "succeeded",
      text: sections.join("\n"),
      note: notes.join("; "),
      cleanup,
      truncated,
    };
  }

  async #startRecording(
    request: AppleSimulatorRequest,
    context: AppleExecutionContext,
  ): Promise<{ readonly started: true } | { readonly started: false; readonly reason: string }> {
    const key = String(request.simulatorId);
    if (this.#recordings.has(key) || this.#recordingStarts.has(key)) {
      return { started: false, reason: "This Simulator is already being recorded." };
    }
    this.#recordingStarts.add(key);
    try {
      return await this.#launchRecording(request, context, key);
    } finally {
      this.#recordingStarts.delete(key);
    }
  }

  async #launchRecording(
    request: AppleSimulatorRequest,
    context: AppleExecutionContext,
    key: string,
  ): Promise<{ readonly started: true } | { readonly started: false; readonly reason: string }> {
    try {
      await mkdir(this.#captureDirectory, { recursive: true, mode: 0o700 });
    } catch {
      return { started: false, reason: "The recording directory is unavailable on this host." };
    }
    // Same host-private directory as a screenshot, so a recording of the raw
    // screen is never readable by an unrelated confined command.
    const path = join(
      this.#captureDirectory,
      `${this.#capturePrefix}${request.actionId}-${randomUUID()}.mov`,
    );
    this.#capturesInProgress.add(path);
    const controller = new AbortController();
    // The screen lit as it starts: folded part-way, a recording stays with it.
    const display = await this.#litDisplay(request.simulatorId, controller.signal);
    const finished = this.#command(
      [
        "xcrun",
        "simctl",
        "io",
        request.simulatorId,
        "recordVideo",
        "--codec=h264",
        "--force",
        ...display,
        path,
      ],
      context,
      DEVICE_RECORDING_LIMIT_SECONDS * 1_000,
      controller.signal,
      { additionalWriteRoots: [this.#captureDirectory], interruptFirst: true },
    ).catch(() => unavailableInputResult("The recording could not be started."));
    // A recording that ends at once never started: report why, keep nothing.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const early = await Promise.race([
      finished,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), RECORDING_START_GRACE_MS);
      }),
    ]);
    clearTimeout(timer);
    if (early !== undefined) {
      this.#capturesInProgress.delete(path);
      await rm(path, { force: true }).catch(() => undefined);
      return { started: false, reason: "The Simulator did not start recording." };
    }
    this.#recordings.set(key, {
      simulatorId: request.simulatorId,
      threadId: context.threadId,
      checkoutId: context.checkoutId,
      startedAt: this.#options.now(),
      path,
      controller,
      finished,
    });
    return { started: true };
  }

  /** A Simulator that shut down took its recording with it; nothing of it is kept. */
  async #discardRecording(simulatorId: AppleSimulatorRecord["simulatorId"]): Promise<void> {
    const recording = this.#recordings.get(String(simulatorId));
    if (recording === undefined) return;
    this.#recordings.delete(String(simulatorId));
    recording.controller.abort();
    await recording.finished;
    this.#capturesInProgress.delete(recording.path);
    await rm(recording.path, { force: true }).catch(() => undefined);
  }

  async #stopRecording(
    request: AppleSimulatorRequest,
    context: AppleExecutionContext,
  ): Promise<
    | { readonly saved: true; readonly reference: string }
    | { readonly saved: false; readonly reason: string }
  > {
    const key = String(request.simulatorId);
    const recording = this.#recordings.get(key);
    if (
      recording === undefined ||
      String(recording.threadId) !== String(context.threadId) ||
      String(recording.checkoutId) !== String(context.checkoutId)
    ) {
      return { saved: false, reason: "No recording is running on this Simulator." };
    }
    this.#recordings.delete(key);
    recording.controller.abort();
    try {
      const ended = await recording.finished;
      // The recorder writes its file when interrupted; one still alive leaves
      // the device refusing a new recording, so say so rather than read a
      // half-written file.
      if (ended.cleanupUncertain) {
        return { saved: false, reason: "The Simulator recorder did not stop." };
      }
      const bytes = await readCapture(recording.path, "recording");
      if (bytes === undefined) {
        return { saved: false, reason: "The recording was empty or larger than Octant keeps." };
      }
      const reference = `apple-recording-${request.actionId}`;
      await this.#writeArtifact(reference, [bytes]);
      return { saved: true, reference };
    } finally {
      this.#capturesInProgress.delete(recording.path);
      await rm(recording.path, { force: true }).catch(() => undefined);
    }
  }

  async #command(
    argv: ReadonlyArray<string>,
    context: AppleExecutionContext,
    timeoutMs: number,
    signal?: AbortSignal,
    grants?: AppleLaunchGrants,
    outputRetention?: "newest",
  ): Promise<AppleProcessResult> {
    return await this.#options.execute(
      {
        argv,
        cwd: context.checkoutRoot,
        environment: {},
        timeoutMs,
        // Every launch denies the capture directory after its broad grants, so
        // a checkout bound to an ancestor cannot read another thread's raw
        // screen. The screenshot launch alone re-allows it by carrying the
        // same directory as an additional write root.
        isolatedRoots: [this.#captureDirectory, ...(this.#options.isolatedRoots ?? [])],
        ...(grants === undefined ? {} : grants),
        ...(outputRetention === undefined ? {} : { outputRetention }),
      },
      signal,
    );
  }

  /**
   * Runs one app or settings action. Whatever `simctl` prints stays out of the
   * evidence on success; a failure names its first lines, except where they can
   * quote what the action must not record.
   */
  async #manageSimulator(
    request: AppleSimulatorRequest,
    context: AppleExecutionContext,
    signal: AbortSignal,
  ): Promise<AppleProcessResult> {
    let appPath: string | undefined;
    if (request.kind === "install" && request.appPath !== undefined) {
      try {
        appPath = await confinedProjectPath(
          context.checkoutRoot,
          await checkoutRelativeProjectPath(
            context.checkoutRoot,
            request.appPath,
            this.#options.realpath,
          ),
          this.#options.realpath,
        );
      } catch {
        return refusedResult(
          "app-not-found: pass a built .app inside this thread's checkout; Octant installs nothing from elsewhere",
        );
      }
    }
    // The payload can hold personal data, so it is written where no other
    // confined command reads, as a screen capture is, and removed afterwards.
    let payloadPath: string | undefined;
    try {
      if (request.kind === "push" && request.payload !== undefined) {
        await mkdir(this.#captureDirectory, { recursive: true, mode: 0o700 });
        payloadPath = join(
          this.#captureDirectory,
          `${this.#capturePrefix}${request.actionId}-${randomUUID()}.apns`,
        );
        await writeFile(payloadPath, request.payload, { mode: 0o600, flag: "wx" });
      }
      const commands = simulatorManagementCommands(request, {
        ...(appPath === undefined ? {} : { appPath }),
        ...(payloadPath === undefined ? {} : { payloadPath }),
      });
      if (commands === undefined) return refusedResult(`${request.kind} is incomplete`);
      let result = refusedResult(`${request.kind} did not run`);
      for (const argv of commands) {
        result = await this.#command(argv, context, request.timeoutMs, signal, {
          ...(appPath === undefined ? {} : { additionalReadRoots: [appPath] }),
          ...(payloadPath === undefined ? {} : { additionalWriteRoots: [this.#captureDirectory] }),
        });
        if (!succeeded(result)) return result;
      }
      return result;
    } finally {
      if (payloadPath !== undefined) await rm(payloadPath, { force: true }).catch(() => undefined);
    }
  }

  async #ensureSimulatorBooted(
    simulatorId: AppleSimulatorRecord["simulatorId"],
    context: AppleExecutionContext,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<AppleProcessResult> {
    let result = await this.#command(
      ["xcrun", "simctl", "bootstatus", simulatorId, "-b"],
      context,
      timeoutMs,
      signal,
    );
    if (succeeded(result)) {
      this.#setSimulatorState(simulatorId, "booted");
      return result;
    }
    const previous = this.#simulatorState(simulatorId);
    this.#setSimulatorState(simulatorId, "booting");
    try {
      result = await this.#command(
        ["xcrun", "simctl", "boot", simulatorId],
        context,
        timeoutMs,
        signal,
      );
      if (!succeeded(result)) {
        this.#settleBoot(simulatorId, previous, false);
        return result;
      }
      result = await this.#command(
        ["xcrun", "simctl", "bootstatus", simulatorId, "-b"],
        context,
        timeoutMs,
        signal,
      );
      this.#settleBoot(simulatorId, previous, succeeded(result));
      return result;
    } catch (error) {
      this.#settleBoot(simulatorId, previous, false);
      throw error;
    }
  }

  #findCompletedInput(
    request: AppleSimulatorRequest,
    context: AppleExecutionContext,
  ): AppleBuildEvidence | undefined {
    for (let index = this.#recent.length - 1; index >= 0; index -= 1) {
      const entry = this.#recent[index];
      if (entry === undefined) continue;
      if (String(entry.evidence.actionId) !== String(request.actionId)) continue;
      if (!recentEvidenceMatches(entry, context)) continue;
      if (entry.evidence.kind !== request.kind) continue;
      // A finished actionId returns stored evidence and never re-injects.
      // Interrupted evidence also refuses re-exec so callers mint a new actionId.
      if (entry.evidence.outcome === "interrupted") {
        return withInputMustReissueNote(entry.evidence);
      }
      return entry.evidence;
    }
    return undefined;
  }

  async #readScreen(
    request: SimulatorInputRequest,
    context: AppleExecutionContext,
    signal: AbortSignal,
  ): Promise<
    | {
        readonly kind: "described";
        readonly description: SimulatorUiDescription;
        readonly cleanup: AppleBuildEvidence["cleanup"];
      }
    | {
        readonly kind: "failed";
        readonly outcome: AppleBuildEvidence["outcome"];
        readonly message: string;
        readonly cleanup: AppleBuildEvidence["cleanup"];
      }
  > {
    // Asking for the hinge brings the stream up, and only the stream knows which
    // of a foldable's two screens the elements are to be measured against.
    if (this.#foldable.has(String(request.simulatorId)) && request.simulatorId !== undefined) {
      await this.#options.readSimulatorFold?.(request.simulatorId, FOLD_READ_MS, signal);
    }
    const result = await this.#injectInput(request, context, signal);
    const cleanup: AppleBuildEvidence["cleanup"] = result.cleanupUncertain
      ? "uncertain"
      : "complete";
    if (!succeeded(result)) {
      const outcome = outcomeFor(result);
      const detail =
        sanitizedOutput([result.stderr, result.stdout], context)
          .split(/\r?\n/)
          .map((line) => line.trim())
          .find((line) => line.length > 0) ?? "";
      return {
        kind: "failed",
        outcome: outcome === "succeeded" ? "failed" : outcome,
        message: `describe-ui ${outcome}${detail === "" ? "" : `: ${detail}`}`.slice(
          0,
          MAX_DIAGNOSTIC_LENGTH,
        ),
        cleanup,
      };
    }
    const description = parseAppleUiDescription(text(result.stdout));
    if (description === undefined) {
      return {
        kind: "failed",
        outcome: "failed",
        message:
          "describe-ui failed: the device helper returned an unreadable accessibility hierarchy",
        cleanup,
      };
    }
    return { kind: "described", description, cleanup };
  }

  async #injectInput(
    request: SimulatorInputRequest,
    context: AppleExecutionContext,
    signal: AbortSignal,
  ): Promise<AppleProcessResult> {
    const inject = this.#options.injectSimulatorInput;
    if (inject !== undefined) {
      return this.#runInjectedInput(
        (bounded) => inject(request, context, request.timeoutMs, bounded),
        request.timeoutMs,
        signal,
      );
    }
    const platform = this.#options.platform ?? process.platform;
    if (request.kind === "describe-ui") {
      if (platform !== "darwin") {
        return unavailableInputResult(
          "Simulator UI inspection is unavailable on this host. Open the thread on the Mac that owns the destination.",
        );
      }
      return unavailableInputResult(
        "Simulator UI inspection needs the Octant desktop app's device helper. This host has none, and inspection never activates Simulator.app.",
      );
    }
    if (platform !== "darwin") {
      return unavailableInputResult(
        "Simulator input injection is unavailable on this host. Open the thread on the Mac that owns the destination.",
      );
    }
    return unavailableInputResult(
      "Simulator input needs the Octant desktop app's device helper. This host has none, and input never activates Simulator.app.",
    );
  }

  /**
   * Bound a host adapter the same way `#command` bounds a process: a
   * non-settling injector must not leave the action stuck in `#active`.
   */
  async #runInjectedInput(
    run: (signal: AbortSignal) => Promise<AppleProcessResult>,
    timeoutMs: number,
    parent: AbortSignal,
  ): Promise<AppleProcessResult> {
    const cancelledClean: AppleProcessResult = {
      termination: "cancelled",
      exitCode: null,
      stdout: new Uint8Array(),
      stderr: new Uint8Array(),
      parserFailed: false,
      cleanupUncertain: false,
    };
    // Race cancel/timeout can win before the adapter settles, so input may still
    // apply afterward — mark cleanup uncertain rather than claiming a clean stop.
    const cancelledUncertain: AppleProcessResult = {
      ...cancelledClean,
      cleanupUncertain: true,
    };
    const timedOut: AppleProcessResult = {
      termination: "timed-out",
      exitCode: null,
      stdout: new Uint8Array(),
      stderr: new TextEncoder().encode("Simulator input injection timed out."),
      parserFailed: false,
      cleanupUncertain: true,
    };
    if (parent.aborted) return cancelledClean;

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const deadline = new Promise<AppleProcessResult>((resolve) => {
      timer = setTimeout(() => {
        // Resolve first so Promise.race prefers timedOut over an abort-responsive
        // adapter that would otherwise return exited-success in the same turn.
        resolve(timedOut);
        controller.abort(new Error("deadline-exceeded"));
      }, timeoutMs);
      parent.addEventListener(
        "abort",
        () => {
          resolve(cancelledUncertain);
          controller.abort(parent.reason);
        },
        { once: true },
      );
    });

    try {
      // Race so an injector that ignores abort cannot hold `#active` open, and
      // a late success after the deadline cannot become succeeded evidence.
      return await Promise.race([run(controller.signal), deadline]);
    } catch (error) {
      if (parent.aborted) return cancelledUncertain;
      if (controller.signal.aborted) return timedOut;
      throw error;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  #progress(
    request: AppleActionRequest,
    state: AppleActionProgress["state"],
    step: AppleActionProgress["step"],
  ): AppleActionProgress {
    this.#sequence += 1;
    return {
      actionId: request.actionId,
      correlationId: request.correlationId,
      authority: request.authority,
      kind: request.kind,
      state,
      step,
      sequence: this.#sequence,
      updatedAt: this.#options.now() as AppleActionProgress["updatedAt"],
    };
  }

  #advance(
    active: ActiveAction,
    step: AppleActionProgress["step"],
    state: AppleActionProgress["state"] = "running",
  ): void {
    active.progress = this.#progress(active.request, state, step);
  }

  #record(value: AppleBuildEvidence, context: AppleExecutionContext): AppleBuildEvidence {
    if (value.simulatorId !== undefined) {
      if (value.kind === "test") this.#simulatorRevision += 1;
      if (value.kind === "shutdown" && value.outcome === "succeeded")
        this.ownership.stopped(value.simulatorId);
      if (
        (value.requestedBy?.kind === "local-user" || value.requestedBy?.kind === "remote-device") &&
        (value.outcome === "succeeded" || value.outcome === "interrupted") &&
        (isAppleSimulatorInputKind(value.kind) ||
          value.kind === "open-url" ||
          value.kind === "rotate")
      )
        this.ownership.personUsed(value.simulatorId);
    }
    this.#recent.push({
      evidence: value,
      authority: context.authority,
      threadId: context.threadId,
      checkoutId: context.checkoutId,
    });
    if (this.#recent.length > MAX_RECENT_EVIDENCE) this.#recent.shift();
    this.#sequence += 1;
    return value;
  }

  async #writeArtifact(reference: string, chunks: ReadonlyArray<Uint8Array>): Promise<void> {
    if (this.#options.writeArtifact === undefined) return;
    const bytes = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
    await this.#options.writeArtifact(reference, new Uint8Array(bytes));
  }

  #simulatorState(
    simulatorId: AppleSimulatorRecord["simulatorId"],
  ): AppleSimulatorRecord["state"] | undefined {
    return this.#lastSimulators.find((record) => String(record.simulatorId) === String(simulatorId))
      ?.state;
  }

  /**
   * The in-app pane treats booting as in-flight and offers Boot only from
   * shutdown. A failed, cancelled, or timed-out boot must not leave the
   * destination stuck, or a retry is refused as destination-not-shutdown.
   */
  #settleBoot(
    simulatorId: AppleSimulatorRecord["simulatorId"],
    previous: AppleSimulatorRecord["state"] | undefined,
    ready: boolean,
  ): void {
    this.#setSimulatorState(simulatorId, ready ? "booted" : (previous ?? "shutdown"));
  }

  #setSimulatorState(
    simulatorId: AppleSimulatorRecord["simulatorId"],
    state: AppleSimulatorRecord["state"],
  ): void {
    this.#simulatorRevision += 1;
    const update = (records: ReadonlyArray<AppleSimulatorRecord>) =>
      withSimulatorState(records, { simulatorId, state });
    if (this.#discoveriesReading > 0) {
      this.#stateChangesDuringDiscovery.push({ simulatorId, state });
    }
    this.#lastSimulators = update(this.#lastSimulators);
    for (const [key, entry] of this.#discovery) {
      this.#discovery.set(key, { ...entry, simulators: update(entry.simulators) });
    }
  }

  async #persistReceipts(): Promise<void> {
    if (this.#options.persistReceipts === undefined) return;
    const receipts = [...this.#active.values()].map(({ receipt }) => ({ ...receipt }));
    const write = this.#receiptWrites.then(async () => {
      await this.#options.persistReceipts?.(receipts);
    });
    this.#receiptWrites = write.catch(() => undefined);
    await write;
  }
}

function authorizedDiscovery(
  request: AppleDiscoveryRequest,
  context: AppleExecutionContext,
): boolean {
  return (
    request.authority.extension.kind === "core" &&
    request.authority.mode === THREAD_ROUTE.checkout &&
    sameToolActionAuthority(request.authority, context.authority) &&
    request.threadId === context.threadId &&
    request.checkoutId === context.checkoutId
  );
}

function contextMatches(left: AppleExecutionContext, right: AppleExecutionContext): boolean {
  return (
    sameToolActionAuthority(left.authority, right.authority) &&
    left.threadId === right.threadId &&
    left.checkoutId === right.checkoutId
  );
}

function recentEvidenceMatches(
  entry: RecentEvidenceEntry,
  context: AppleExecutionContext,
): boolean {
  return (
    sameToolActionAuthority(entry.authority, context.authority) &&
    entry.threadId === context.threadId &&
    entry.checkoutId === context.checkoutId
  );
}

function isBuildRequest(request: AppleActionRequest): request is AppleBuildRequest {
  return (
    request.kind === "build" ||
    request.kind === "test" ||
    request.kind === "run" ||
    request.kind === "clean" ||
    request.kind === "archive"
  );
}

/** A refusal whose reason is safe and useful to show the person or agent. */
class ProjectPathRefusal extends Error {}

/**
 * The checkout-relative form of a project path. A relative path passes
 * through; an absolute one is accepted only when it lies inside the checkout.
 */
export async function checkoutRelativeProjectPath(
  checkoutRoot: string,
  projectPath: string,
  realpath: (path: string) => Promise<string>,
): Promise<string> {
  if (!isAbsolute(projectPath)) return projectPath;
  const canonicalRoot = await realpath(checkoutRoot);
  const candidate = await realpath(projectPath).catch(() => {
    throw new ProjectPathRefusal(
      "The project path does not exist. Pass a path inside this thread's checkout, relative to its root (for example App/App.xcodeproj).",
    );
  });
  const fromRoot = relative(canonicalRoot, candidate);
  if (
    fromRoot === "" ||
    fromRoot === ".." ||
    fromRoot.startsWith(`..${sep}`) ||
    isAbsolute(fromRoot)
  ) {
    throw new ProjectPathRefusal(
      "The project path is outside this thread's checkout. Pass a project inside the checkout; Octant does not open projects elsewhere.",
    );
  }
  return fromRoot.split(sep).join("/");
}

export async function confinedProjectPath(
  checkoutRoot: string,
  projectPath: string,
  realpath: (path: string) => Promise<string>,
): Promise<string> {
  if (isAbsolute(projectPath)) throw new Error("absolute path denied");
  const canonicalRoot = await realpath(checkoutRoot);
  const candidate = await realpath(resolve(canonicalRoot, projectPath));
  const fromRoot = relative(canonicalRoot, candidate);
  if (fromRoot === ".." || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) {
    throw new Error("project path outside checkout");
  }
  return candidate;
}

export function projectSelector(path: string): "-project" | "-workspace" | "-packagePath" {
  if (path.endsWith(".xcworkspace")) return "-workspace";
  if (path.endsWith("Package.swift")) return "-packagePath";
  return "-project";
}

function projectKind(path: string): AppleWorkspaceDiscovery["projectKind"] {
  if (path.endsWith(".xcworkspace")) return "xcode-workspace";
  if (path.endsWith("Package.swift")) return "swift-package";
  return "xcode-project";
}

function parseXcodeVersion(output: string): string {
  return /^Xcode\s+([^\s]+)/m.exec(output)?.[1] ?? "unknown";
}

function parseSwiftVersion(output: string): string {
  return /Swift version\s+([^\s]+)/i.exec(output)?.[1] ?? "unknown";
}

function xcodeApplicationPath(developerDirectory: string): string | undefined {
  const suffix = "/Contents/Developer";
  return developerDirectory.endsWith(suffix)
    ? developerDirectory.slice(0, -suffix.length)
    : undefined;
}

function parseSdks(output: string): AppleToolchainDiscovery["sdks"] {
  const records: Array<NonNullable<AppleToolchainDiscovery["sdks"]>[number]> = [];
  for (const line of output.split(/\r?\n/)) {
    const match = /^(.+?)\s+-sdk\s+([A-Za-z]+)([0-9][A-Za-z0-9.]*)$/.exec(line.trim());
    if (match === null) continue;
    const canonicalName = `${match[2]}${match[3]}`;
    records.push({
      canonicalName,
      displayName: match[1]!,
      platform: platformForSdk(canonicalName),
      version: match[3]!,
    });
  }
  return records;
}

function platformForSdk(canonicalName: string): "ios" | "macos" | "watchos" | "tvos" | "visionos" {
  const lower = canonicalName.toLowerCase();
  if (lower.startsWith("macosx")) return "macos";
  if (lower.startsWith("watch")) return "watchos";
  if (lower.startsWith("appletv")) return "tvos";
  if (lower.startsWith("xros")) return "visionos";
  return "ios";
}

/** Omitting an unreadable entry would make a held Simulator look gone. */
function parseSimulators(
  result: AppleProcessResult,
): ReadonlyArray<AppleSimulatorRecord> | undefined {
  if (!succeeded(result) || result.parserFailed) return undefined;
  try {
    const { devices } = JSON.parse(text(result.stdout)) as { readonly devices?: unknown };
    if (!devices || typeof devices !== "object" || Array.isArray(devices)) return undefined;
    const records: AppleSimulatorRecord[] = [];
    for (const [runtime, entries] of Object.entries(devices)) {
      if (!Array.isArray(entries)) return undefined;
      const platform = platformForRuntime(runtime);
      const runtimeVersion = runtimeVersionFor(runtime);
      for (const device of entries) {
        if (typeof device?.udid !== "string" || typeof device.isAvailable !== "boolean")
          return undefined;
        const state = simulatorState(device.state, device.isAvailable);
        if (state === undefined) return undefined;
        records.push(
          decodeAppleSimulatorRecord({
            simulatorId: simulatorId(device.udid),
            name: device.name,
            platform,
            runtimeVersion,
            state,
            udid: device.udid,
          }),
        );
      }
    }
    return records;
  } catch {
    return undefined;
  }
}

function platformForRuntime(runtime: string): "ios" | "macos" | "watchos" | "tvos" | "visionos" {
  if (runtime.includes("watchOS")) return "watchos";
  if (runtime.includes("tvOS")) return "tvos";
  if (runtime.includes("visionOS")) return "visionos";
  if (runtime.includes("macOS")) return "macos";
  return "ios";
}

/** A runtime made for one device ends in its model: `iOS-27-2-iPhone19-4`. */
function runtimeVersionFor(runtime: string): string {
  const match = /(?:iOS|watchOS|tvOS|visionOS|macOS)-([0-9]+(?:-[0-9]+)*)(?:-|$)/.exec(runtime);
  return match?.[1]?.replaceAll("-", ".") ?? "unknown";
}

function simulatorState(state: unknown, available: unknown) {
  if (available === false) return "unavailable" as const;
  switch (state) {
    case "Booted":
      return "booted" as const;
    case "Booting":
      return "booting" as const;
    case "Shutting Down":
      return "shutting-down" as const;
    case "Shutdown":
      return "shutdown" as const;
    default:
      return undefined;
  }
}

function simulatorId(udid: string): string {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(udid)) {
    return udid;
  }
  const digest = createHash("sha256").update(`octant.apple-simulator.v1\0${udid}`).digest("hex");
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

function parseProjectMetadata(output: string): {
  readonly schemes: ReadonlyArray<string>;
  readonly configurations: ReadonlyArray<string>;
  readonly targets: ReadonlyArray<string>;
} {
  const parsed = JSON.parse(output) as Record<string, any>;
  const value = parsed.project ?? parsed.workspace ?? parsed.package;
  if (typeof value !== "object" || value === null) throw new Error("metadata missing");
  return {
    schemes: boundedStrings(value.schemes, 128),
    configurations: boundedStrings(value.configurations, 64),
    targets: boundedStrings(value.targets, 256),
  };
}

function boundedStrings(value: unknown, maximum: number): ReadonlyArray<string> {
  return Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .slice(0, maximum)
    : [];
}

function xcodebuildArguments(
  request: AppleBuildRequest,
  projectPath: string,
  derivedRoot: string,
): ReadonlyArray<string> {
  return [
    "xcodebuild",
    projectSelector(request.projectPath),
    projectPath,
    ...(request.scheme === undefined ? [] : ["-scheme", request.scheme]),
    "-configuration",
    request.configuration === "release" ? "Release" : "Debug",
    "-derivedDataPath",
    derivedRoot,
    ...destinationArguments(request),
    "CODE_SIGNING_ALLOWED=NO",
  ];
}

function xcodebuildSettingsCommand(
  request: AppleBuildRequest,
  projectPath: string,
  derivedRoot: string,
): ReadonlyArray<string> {
  return [
    "xcodebuild",
    projectSelector(request.projectPath),
    projectPath,
    ...(request.scheme === undefined ? [] : ["-scheme", request.scheme]),
    "-configuration",
    request.configuration === "release" ? "Release" : "Debug",
    "-derivedDataPath",
    derivedRoot,
    ...destinationArguments(request),
    "CODE_SIGNING_ALLOWED=NO",
    "-showBuildSettings",
    "-json",
  ];
}

function destinationArguments(request: AppleBuildRequest): ReadonlyArray<string> {
  if (request.platform === "macos") return ["-destination", "platform=macOS"];
  if (request.simulatorId === undefined) return [];
  return [
    "-destination",
    `platform=${platformDisplayName(request.platform)} Simulator,id=${request.simulatorId}`,
  ];
}

function platformDisplayName(platform: AppleBuildRequest["platform"]): string {
  switch (platform) {
    case "ios":
      return "iOS";
    case "watchos":
      return "watchOS";
    case "tvos":
      return "tvOS";
    case "visionos":
      return "visionOS";
    case "macos":
      return "macOS";
  }
}

function parseBuildProduct(
  output: string,
  artifactRoot: string,
): { readonly applicationPath: string; readonly bundleIdentifier: string } {
  const parsed = JSON.parse(output) as ReadonlyArray<{
    readonly buildSettings?: Record<string, unknown>;
  }>;
  const settings = parsed[0]?.buildSettings;
  const directory = settings?.TARGET_BUILD_DIR;
  const wrapper = settings?.WRAPPER_NAME;
  const bundleIdentifier = settings?.PRODUCT_BUNDLE_IDENTIFIER;
  if (
    typeof directory !== "string" ||
    typeof wrapper !== "string" ||
    typeof bundleIdentifier !== "string"
  ) {
    throw new Error("build settings missing");
  }
  const applicationPath = resolve(directory, wrapper);
  const relativeProduct = relative(artifactRoot, applicationPath);
  if (
    relativeProduct === ".." ||
    relativeProduct.startsWith(`..${sep}`) ||
    isAbsolute(relativeProduct) ||
    extname(applicationPath) !== ".app"
  ) {
    throw new Error("build product outside artifact root");
  }
  return { applicationPath, bundleIdentifier };
}

/**
 * A host refusal in the form the diagnostic schema accepts: trimmed, non-empty,
 * bounded. `osascript` ends its stderr with a bare `osascript[pid] ` line and a
 * trailing space, and a message the schema refuses threw past the evidence
 * builder into the blanket catch, which reported "interrupted" with an empty
 * log — the one thing a person needed to read was the one thing lost.
 */
/**
 * The refusals the desktop's device helper and its broker name. Only these may
 * follow a failed typed text into evidence: a host's message can begin with
 * what was typed, and a secret can look like a code.
 */
const TYPED_TEXT_REFUSAL_CODES: ReadonlySet<string> = new Set([
  "unsupported-character",
  "keyboard-layout-unsupported",
  "keyboard-layout-unknown",
  "not-booted",
  "no-such-device",
  "toolchain-unavailable",
  "input-service-unavailable",
  "daemon-unresponsive",
  "send-stalled",
  "helper-unavailable",
  "deadline-too-short",
  "deadline-passed",
  "paste-failed",
]);

/**
 * Why typed text failed, without the host's words: the leading reason code
 * when it is one the device helper uses, and nothing otherwise.
 */
function typedTextFailureNote(outcome: AppleBuildEvidence["outcome"], stderr: string): string {
  const code = /^([a-z][a-z-]{2,63}):/.exec(stderr.trimStart())?.[1];
  if (code === undefined || !TYPED_TEXT_REFUSAL_CODES.has(code)) {
    return `type-text ${outcome} (text redacted)`;
  }
  // The Simulator did not take the text; say what it can take.
  return code === "unsupported-character"
    ? `type-text ${outcome}: ${code}; nothing was typed, the Simulator's keyboard cannot type this text (text redacted)`
    : code === "paste-failed"
      ? `type-text ${outcome}: ${code}; nothing was typed, the Simulator's keyboard cannot type this text and its pasteboard did not take it (text redacted)`
      : `type-text ${outcome}: ${code} (text redacted)`;
}

/** What `type-text` answers when the text went in through the Simulator's pasteboard. */
export const PASTED = "pasted";

/**
 * A paste is a shortcut sent to whatever holds the focus. The host sees that the
 * pasteboard took the text, never that a field did, so the note says so.
 */
function pastedTextNote(value: string | undefined): {
  readonly severity: "note";
  readonly message: string;
} {
  return {
    severity: "note",
    message: `type-text completed (length=${value?.length ?? 0}; redacted); pasted from the Simulator's pasteboard, which still holds the text. iOS may drop a paste into an app that Settings does not allow to paste from other apps, so check the screen for whether the field took it`,
  };
}

/** A payload and a place can be quoted back by `simctl`, so their failures carry no detail. */
function managementFailureNote(
  request: AppleSimulatorRequest,
  outcome: AppleBuildEvidence["outcome"],
  stderr: string,
  context: AppleExecutionContext,
): string {
  if (request.kind === "push")
    return /\bnot authorized\b/i.test(stderr)
      ? `push ${outcome}: the app is not allowed to send notifications; run it, have it ask, and allow it on the Simulator`
      : `push ${outcome} (detail not recorded); check with list-apps that the app is installed`;
  if (request.kind === "set-location") return `set-location ${outcome} (detail not recorded)`;
  return inputFailureNote(request, outcome, stderr, context);
}

function inputFailureNote(
  request: Pick<AppleSimulatorRequest, "kind" | "point" | "toPoint">,
  outcome: AppleBuildEvidence["outcome"],
  stderr: string,
  context: AppleExecutionContext,
): string {
  // A swipe that did not happen still says where it was meant to go, the same
  // as one that did: "off screen" alone does not tell a reader which end.
  const attempted =
    request.kind === "swipe" && request.point !== undefined && request.toPoint !== undefined
      ? `swipe ${outcome} (x=${request.point.x}, y=${request.point.y} to x=${request.toPoint.x}, y=${request.toPoint.y})`
      : `${request.kind} ${outcome}`;
  // The host's words are journaled, so they cross the same boundary as any
  // other command output: host roots are replaced before anything is kept.
  const detail = stderr
    .replaceAll(context.checkoutRoot, "[PROJECT]")
    .replaceAll(context.artifactRoot, "[ARTIFACT]")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join("\n")
    .slice(0, MAX_DIAGNOSTIC_LENGTH - attempted.length - 2)
    .trim();
  return detail.length === 0 ? attempted : `${attempted}: ${detail}`;
}

function unrecordedActionNote(
  request: AppleActionRequest,
  error: unknown,
  context: AppleExecutionContext,
): string {
  if (request.kind === "type-text") return "type-text did not record evidence (detail redacted)";
  // A launch error can quote its argv, and with it the whole address.
  if (request.kind === "open-url") return "open-url did not record evidence (detail redacted)";
  if (request.kind === "push" || request.kind === "set-location")
    return `${request.kind} did not record evidence (detail redacted)`;
  // A filesystem error names absolute host paths; they leave the host the same
  // way command output does, with the checkout and artifact roots replaced.
  const reason = (error instanceof Error ? error.message : String(error))
    .replaceAll(context.checkoutRoot, "[PROJECT]")
    .replaceAll(context.artifactRoot, "[ARTIFACT]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_DIAGNOSTIC_LENGTH - 64)
    .trim();
  return reason.length === 0
    ? `${request.kind} did not record evidence`
    : `${request.kind} did not record evidence: ${reason}`;
}

function outcomeFor(result: AppleProcessResult): AppleBuildEvidence["outcome"] {
  if (result.cleanupUncertain) return "interrupted";
  if (result.termination === "cancelled") return "cancelled";
  if (result.termination === "timed-out") return "timed-out";
  if (result.termination === "unavailable") return "unavailable";
  if (result.exitCode === null) return "process-died";
  return result.exitCode === 0 ? "succeeded" : "failed";
}

function evidenceForDenied(
  request: AppleActionRequest,
  reason: string,
  startedAt: string,
  completedAt: string,
): AppleBuildEvidence {
  const outcome =
    reason === "invalid-destination" || reason.startsWith("destination-")
      ? "invalid-destination"
      : reason === "toolchain-unavailable"
        ? "unavailable"
        : "unauthorized";
  return evidence(
    request,
    outcome,
    startedAt,
    completedAt,
    [{ severity: "note", message: safeReason(reason) }],
    [],
    "not-required",
  );
}

function evidence(
  request: AppleActionRequest,
  outcome: AppleBuildEvidence["outcome"],
  startedAt: string,
  completedAt: string,
  diagnostics: AppleBuildEvidence["diagnostics"],
  artifacts: AppleBuildEvidence["artifacts"],
  cleanup: AppleBuildEvidence["cleanup"],
  truncated?: boolean,
): AppleBuildEvidence {
  const requestedBy =
    !isBuildRequest(request) && request.requestedBy !== undefined ? request.requestedBy : undefined;
  return decodeAppleBuildEvidence({
    actionId: request.actionId,
    correlationId: request.correlationId,
    authority: request.authority,
    kind: request.kind,
    ...(request.simulatorId === undefined ? {} : { simulatorId: request.simulatorId }),
    ...(requestedBy === undefined ? {} : { requestedBy }),
    outcome,
    diagnostics,
    artifacts,
    cleanup,
    ...(truncated === undefined ? {} : { truncated }),
    durationMs: elapsed(startedAt, completedAt),
    completedAt,
  });
}

/**
 * Evidence that answered a request again from memory. Nothing was delivered
 * this time, so a caller that reacts to what happened on a device — renewing an
 * input grant, say — must be able to tell it from a real delivery without
 * comparing timestamps, which a clock change can reorder.
 */
const replayedEvidence = new WeakSet<object>();

export function replayedFrom<Evidence extends object>(value: Evidence): Evidence {
  const replay = { ...value };
  replayedEvidence.add(replay);
  return replay;
}

export function isReplayedEvidence(value: object): boolean {
  return replayedEvidence.has(value);
}

export function withInputMustReissueNote(value: AppleBuildEvidence): AppleBuildEvidence {
  const alreadyNoted = value.diagnostics.some(
    (diagnostic) => diagnostic.message === APPLE_INPUT_MUST_REISSUE_NOTE,
  );
  if (alreadyNoted) return value;
  const note: AppleBuildEvidence["diagnostics"][number] = {
    severity: "note",
    message: APPLE_INPUT_MUST_REISSUE_NOTE,
  };
  return {
    ...value,
    diagnostics:
      value.diagnostics.length >= MAX_DIAGNOSTICS
        ? [...value.diagnostics.slice(0, MAX_DIAGNOSTICS - 1), note]
        : [...value.diagnostics, note],
  };
}

function diagnosticsFor(
  outputs: ReadonlyArray<Uint8Array>,
  context: AppleExecutionContext,
): AppleBuildEvidence["diagnostics"] {
  const diagnostics: AppleBuildEvidence["diagnostics"][number][] = [];
  const sanitized = outputs
    .map(text)
    .join("\n")
    .replaceAll(context.checkoutRoot, "[PROJECT]")
    .replaceAll(context.artifactRoot, "[ARTIFACT]");
  for (const line of sanitized.split(/\r?\n/)) {
    const match = /^(.*?):(\d+):(\d+):\s*(error|warning|note):\s*(.+)$/.exec(line.trim());
    if (match === null) continue;
    diagnostics.push({
      severity: match[4] as "error" | "warning" | "note",
      location: `${match[1]}:${match[2]}:${match[3]}`.slice(0, 512),
      message: (match[5] ?? "").slice(0, MAX_DIAGNOSTIC_LENGTH),
    });
    if (diagnostics.length >= MAX_DIAGNOSTICS) break;
  }
  if (diagnostics.length === 0) {
    const fallback = sanitized
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .slice(-5);
    for (const line of fallback) {
      diagnostics.push({ severity: "note", message: line.slice(0, MAX_DIAGNOSTIC_LENGTH) });
    }
  }
  return diagnostics;
}

function sanitizedOutput(
  outputs: ReadonlyArray<Uint8Array>,
  context: AppleExecutionContext,
): string {
  return outputs
    .map(text)
    .join("\n")
    .replaceAll(context.checkoutRoot, "[PROJECT]")
    .replaceAll(context.artifactRoot, "[ARTIFACT]");
}

/**
 * The executable an installed Simulator app runs as, from `simctl appinfo`'s
 * property list (`CFBundleExecutable = Name;`, quoted when the name needs it).
 */
export function simulatorAppExecutable(appinfo: string): string | undefined {
  const match = /^\s*CFBundleExecutable\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]+))\s*;/m.exec(appinfo);
  const quoted = match?.[1];
  const name = quoted === undefined ? match?.[2] : quoted.replace(/\\(.)/g, "$1");
  return name === undefined || name.length === 0 ? undefined : name;
}

/**
 * Which unified-log lines are the app's: its process, by the executable's
 * name, or its own subsystem, which is the bundle identifier by convention.
 * The name is quoted for the predicate, since an executable may contain spaces
 * or quotes; the bundle identifier's contract already admits neither.
 */
export function simulatorAppLogPredicate(
  bundleIdentifier: string,
  executable: string | undefined,
): string {
  const subsystem = `subsystem == "${bundleIdentifier}"`;
  if (executable === undefined) return subsystem;
  const name = executable.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
  return `process == "${name}" OR ${subsystem}`;
}

/**
 * The newest crash reports macOS wrote for one app. The host reads them
 * itself; no confined launch is given the reports folder. Each `.ips` file
 * starts with a one-line JSON header naming the app's `bundleID`, so only that
 * line decides a match. Links are not followed, a file too large to be a
 * report is not opened, and only the start of each report is kept.
 */
export async function readAppleCrashReports(
  directory: string,
  bundleIdentifier: string,
): Promise<
  ReadonlyArray<{
    readonly name: string;
    readonly modifiedAt: string;
    readonly text: string;
    readonly truncated: boolean;
  }>
> {
  let names: ReadonlyArray<string>;
  try {
    names = (await readdir(directory, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith(".ips"))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
  const candidates: Array<{ readonly name: string; readonly modifiedMs: number }> = [];
  for (const name of names) {
    try {
      const info = await lstat(join(directory, name));
      if (info.isFile()) candidates.push({ name, modifiedMs: info.mtimeMs });
    } catch {
      // Removed while listing; nothing to read.
    }
  }
  candidates.sort((left, right) => right.modifiedMs - left.modifiedMs);
  const reports: Array<{
    readonly name: string;
    readonly modifiedAt: string;
    readonly text: string;
    readonly truncated: boolean;
  }> = [];
  for (const candidate of candidates.slice(0, MAX_CRASH_REPORTS_EXAMINED)) {
    const head = await readCrashReportHead(join(directory, candidate.name));
    if (head === undefined) continue;
    const newline = head.text.indexOf("\n");
    let header: unknown;
    try {
      header = JSON.parse(newline === -1 ? head.text : head.text.slice(0, newline));
    } catch {
      continue;
    }
    if (
      typeof header !== "object" ||
      header === null ||
      !("bundleID" in header) ||
      header.bundleID !== bundleIdentifier
    ) {
      continue;
    }
    reports.push({
      name: candidate.name,
      modifiedAt: new Date(candidate.modifiedMs).toISOString(),
      ...head,
    });
    if (reports.length >= MAX_CRASH_REPORTS) break;
  }
  return reports;
}

async function readCrashReportHead(
  path: string,
): Promise<{ readonly text: string; readonly truncated: boolean } | undefined> {
  let handle: FileHandle | undefined;
  try {
    // Non-blocking, so a pipe named like a report cannot hold the read open.
    handle = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | (constants.O_NONBLOCK ?? 0),
    );
    const info = await handle.stat();
    if (!info.isFile() || info.size > MAX_CRASH_REPORT_BYTES) return undefined;
    const buffer = new Uint8Array(Math.min(info.size, CRASH_REPORT_HEAD_BYTES));
    const { bytesRead } = await handle.read(buffer, 0, buffer.byteLength, 0);
    const truncated = info.size > bytesRead;
    const head = buffer.subarray(0, bytesRead);
    // The fatal decoder turns a character split by the cut into an empty
    // report, whose header then names no app; end the head before it instead.
    return { text: text(truncated ? withoutSplitCharacter(head) : head), truncated };
  } catch {
    return undefined;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/** The bytes before a UTF-8 character the end of `bytes` cuts short. */
function withoutSplitCharacter(bytes: Uint8Array): Uint8Array {
  for (let back = 1; back <= Math.min(4, bytes.byteLength); back += 1) {
    const byte = bytes[bytes.byteLength - back] ?? 0;
    if ((byte & 0xc0) === 0x80) continue;
    const length = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
    return length > back ? bytes.subarray(0, bytes.byteLength - back) : bytes;
  }
  return bytes;
}

function safeReason(reason: string): string {
  return reason.replace(/[^a-z0-9-]/gi, "-").slice(0, 128);
}

function succeeded(result: AppleProcessResult): boolean {
  return result.termination === "exited" && result.exitCode === 0 && !result.cleanupUncertain;
}

function text(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return "";
  }
}

function elapsed(startedAt: string, completedAt: string): number {
  const duration = Date.parse(completedAt) - Date.parse(startedAt);
  return Number.isFinite(duration) && duration > 0 ? duration : 0;
}

function discoveryKey(threadId: unknown, checkoutId: unknown, projectPath: string): string {
  return `${threadId}:${checkoutId}:${projectPath}`;
}

function unavailableToolchain(id: string, discoveredAt: string): AppleToolchainDiscovery {
  return decodeAppleToolchainDiscovery({
    toolchainId: id,
    available: false,
    sdks: [],
    discoveredAt,
  });
}

function unauthorizedFailure(): AppleDiscoveryResult {
  return {
    kind: "failure",
    failure: { category: "unauthorized", message: "Apple discovery is unauthorized." },
  };
}

function invalidFailure(message: string, step: AppleDiscoveryStep): AppleDiscoveryResult {
  return { kind: "failure", failure: { category: "invalid", message, step } };
}

function unavailableFailure(message: string, step: AppleDiscoveryStep): AppleDiscoveryResult {
  return { kind: "failure", failure: { category: "unavailable", message, step } };
}

/** How often an open pane's reads may re-read the device list. */
// Shorter than the pane's 15 s poll: a poll that lands a few milliseconds early
// would otherwise be skipped and the list would wait for the poll after it.
const SIMULATOR_LIST_REFRESH_MS = 10_000;
/** How long a snapshot waits for the device list before answering with what it has. */
const SIMULATOR_LIST_WAIT_MS = 5_000;
const CAPTURE_FILE_PREFIX = "octant-apple-capture-";
/** Every attempt has its own path, so one set serves all services in the process. */
const capturesInProgress = new Set<string>();
const STALE_CAPTURE_MS = 60_000;
/** When an action returns for a file its unconfirmed process may still write. */
const CAPTURE_RETURN_VISITS_MS = [60_000, 5 * 60_000, 15 * 60_000] as const;

/**
 * A test run's result bundle is its evidence, so it moves out of the derived
 * data before that is removed. Build scripts from the checkout can write in
 * the derived data, so only a real directory moves, never a link planted in
 * its place; a run that made no bundle simply keeps none.
 */
async function keepResultBundle(bundle: string, kept: string): Promise<void> {
  try {
    if (!(await lstat(bundle)).isDirectory()) return;
    await rename(bundle, kept);
  } catch {
    // No bundle, or it could not move; the run's log still records the verdict.
  }
}

/** Removes this host's capture files that no running action still owns. */
async function sweepStaleCaptures(
  directory: string,
  prefix: string,
  nowMs: number,
  inProgress: ReadonlySet<string>,
): Promise<void> {
  let names: ReadonlyArray<string>;
  try {
    names = await readdir(directory);
  } catch {
    return;
  }
  await Promise.all(
    names
      .filter((name) => name.startsWith(prefix) && /\.(png|mov|apns)$/.test(name))
      .map(async (name) => {
        const path = join(directory, name);
        if (inProgress.has(path)) return;
        try {
          if (nowMs - (await stat(path)).mtimeMs > STALE_CAPTURE_MS)
            await rm(path, { force: true });
        } catch {
          // Already gone, or not ours to remove; neither blocks a capture.
        }
      }),
  );
}

/**
 * A Simulator screen is a few megabytes. The bound is the artifact store's own:
 * a capture it would refuse is refused here, as a failed capture with a reason,
 * rather than thrown past the action as "interrupted".
 */
const MAX_CAPTURE_BYTES = MAX_APPLE_ARTIFACT_BYTES;
const MEDIA_SIGNATURE = [0x66, 0x74, 0x79, 0x70] as const;
const RECORDING_START_GRACE_MS = 750;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/**
 * The capture `simctl` wrote, or nothing. The file sits in a temporary root
 * that code from the checkout can also write to, under a name it can guess, and
 * this read happens in the host process with the host's reach. So the path is
 * opened without following a link, the opened file must be one ordinary file
 * with no second name, of a plausible size, and it is read from that same
 * descriptor; and only a PNG is kept. A link to a host file, a second name for
 * someone else's file, or any other content reads as no capture at all.
 */
export async function readCapture(
  path: string,
  content: "png" | "recording",
): Promise<Uint8Array | undefined> {
  let handle: FileHandle | undefined;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    const opened = await handle.stat();
    if (
      !opened.isFile() ||
      opened.nlink !== 1 ||
      opened.size < PNG_SIGNATURE.length ||
      opened.size > MAX_CAPTURE_BYTES
    ) {
      return undefined;
    }
    // The size above is a snapshot, and whoever shares the directory can grow
    // the file after it. Exactly that many bytes are read into a buffer of that
    // size, and one more byte is asked for: if it is there the file changed
    // under the read and the capture is refused, so the host never allocates
    // more than the limit however large the file becomes.
    const bytes = new Uint8Array(opened.size);
    let filled = 0;
    while (filled < bytes.byteLength) {
      const { bytesRead } = await handle.read(bytes, filled, bytes.byteLength - filled, filled);
      if (bytesRead === 0) return undefined;
      filled += bytesRead;
    }
    const beyond = await handle.read(new Uint8Array(1), 0, 1, filled);
    if (beyond.bytesRead > 0) return undefined;
    // Only the content that was asked for is kept: a PNG for a screenshot, an
    // ISO media file (`ftyp` box) for a recording.
    const expected =
      content === "png"
        ? PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)
        : MEDIA_SIGNATURE.every((byte, index) => bytes[index + 4] === byte);
    return expected ? bytes : undefined;
  } catch {
    return undefined;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

function appendLine(existing: Uint8Array, line: string): Uint8Array {
  const suffix = new TextEncoder().encode(
    `${existing.byteLength === 0 || existing.at(-1) === 0x0a ? "" : "\n"}${line}\n`,
  );
  const merged = new Uint8Array(existing.byteLength + suffix.byteLength);
  merged.set(existing);
  merged.set(suffix, existing.byteLength);
  return merged;
}

/** An action the host refused before running anything, with a reason that is safe to show. */
function refusedResult(message: string): AppleProcessResult {
  return {
    termination: "exited",
    exitCode: 1,
    stdout: new Uint8Array(),
    stderr: new TextEncoder().encode(message),
    parserFailed: false,
    cleanupUncertain: false,
  };
}

function unavailableInputResult(message: string): AppleProcessResult {
  return {
    termination: "unavailable",
    exitCode: null,
    stdout: new Uint8Array(),
    stderr: new TextEncoder().encode(message),
    parserFailed: false,
    cleanupUncertain: false,
  };
}

/** Decodes the JSON accessibility hierarchy the native device helper returns for `describe-ui`. */
export function parseAppleUiDescription(raw: string): SimulatorUiDescription | undefined {
  try {
    const description = decodeSimulatorUiDescription(JSON.parse(raw));
    return {
      ...description,
      elements: description.elements.map((element) =>
        element.role === "SecureTextField" || element.role === "AXSecureTextField"
          ? { ...element, value: "" }
          : element,
      ),
    };
  } catch {
    return undefined;
  }
}

// Keep unlabelled controls the native helper considers interactive, including
// the text-field subroles it gives distinct names.
const interactiveRoles = new Set([
  "Button",
  "CheckBox",
  "Incrementor",
  "Link",
  "MenuButton",
  "MenuItem",
  "PopUpButton",
  "RadioButton",
  "SegmentedControl",
  "Slider",
  "Switch",
  "Tab",
  "TextArea",
  "TextField",
  "SearchField",
  "SecureTextField",
  "Toggle",
]);

export function describedAppleElements(
  description: SimulatorUiDescription,
  redactDisplayText = false,
) {
  return describeDeviceScreen(
    description.elements.filter(
      (element) =>
        element.label !== "" ||
        element.title !== "" ||
        element.value !== "" ||
        interactiveRoles.has(element.role),
    ),
    describedAppleElement,
    redactDisplayText,
    Math.max(0, description.total - description.elements.length),
    description.truncated,
  );
}

function describedAppleElement(element: SimulatorUiElement, field: ScreenField): string {
  return [
    element.role || "Element",
    ...(element.identifier === "" ? [] : [`id=${field(element.identifier, "id")}`]),
    ...(element.label === "" ? [] : [`label=${field(element.label)}`]),
    ...(element.title === "" ? [] : [`title=${field(element.title)}`]),
    ...(element.value === "" ? [] : [`value=${field(element.value)}`]),
    `center=(${element.center.x},${element.center.y})`,
    ...(element.enabled ? [] : ["disabled"]),
  ].join(" ");
}

/**
 * The one Simulator element a tap target names. An accessibility identifier is
 * the most specific name an app gives an element, then its accessibility label,
 * then its title, then its value; the first tier any element matches exactly
 * decides, and a name more than one element carries is refused rather than
 * guessed at.
 */
export function matchAppleElement(
  elements: ReadonlyArray<SimulatorUiElement>,
  target: string,
):
  | {
      readonly kind: "matched";
      readonly element: SimulatorUiElement;
      readonly by: "identifier" | "label" | "title" | "value";
    }
  | {
      readonly kind: "refused";
      readonly reason: "target-not-found" | "target-ambiguous";
      readonly matches: number;
      readonly message: string;
    } {
  const tiers = [
    ["identifier", (element: SimulatorUiElement) => element.identifier],
    ["label", (element: SimulatorUiElement) => element.label],
    ["title", (element: SimulatorUiElement) => element.title],
    ["value", (element: SimulatorUiElement) => element.value],
  ] as const;
  for (const [by, name] of tiers) {
    const matches = elements.filter((element) => name(element) === target);
    const [only] = matches;
    if (only === undefined) continue;
    if (matches.length === 1) return { kind: "matched", element: only, by };
    return {
      kind: "refused",
      reason: "target-ambiguous",
      matches: matches.length,
      message: `target-ambiguous: ${matches.length} elements on screen have ${by} ${JSON.stringify(target)}; name one by an identifier only it has, or tap its point`,
    };
  }
  return {
    kind: "refused",
    reason: "target-not-found",
    matches: 0,
    message: `target-not-found: no element on screen has the identifier, label, title, or value ${JSON.stringify(target)} (0 matches); describe-ui lists what is there`,
  };
}
