import { acpAccountHome } from "./acpAccountHome";
import { stopAccountSignInForInstance } from "./accountSignIn";
import {
  ActorId,
  CorrelationId,
  EventId,
  PROVIDER_ACP_AGENT_INSTALL_SCRIPTS_RAN,
  type EventActor,
  UtcTimestamp,
  decodeProviderAcpAgentInstallScriptsRan,
  decodeProviderFailure,
  decodeProviderCatalogSnapshot,
  decodeProviderInstanceId,
  decodeProviderModelToolCheck,
  decodeProviderObservedState,
  decodeProviderProbeResult,
  decodeProviderRegistryCommand,
  decodeProviderRegistryCommandResult,
  decodeProviderRegistrySnapshot,
  isIsolatedAcpAuthentication,
  isOutsideDriverProviderInstance,
  type AcpAgentKind,
  type OutsideDriverProviderInstance,
  type OutsideImageProviderConfiguration,
  type OutsideVideoProviderConfiguration,
  type OutsideProviderDriverListing,
  type OutsideProviderDriverReference,
  type ProviderDriverKind,
  type ProviderFailure,
  type ProviderInstance,
  type ProviderInstanceId,
  type ProviderCatalogSnapshot,
  type ClaudeAuthentication,
  type ClaudeProviderConfiguration,
  type ProviderObservedState,
  type ProviderProbeResult,
  type ProviderRegistryCommandResult,
  type ProviderRegistrySnapshot,
  type WindowId,
  type ProviderRuntimeEvent,
  type ProviderSessionId,
  type ProviderModel,
  type ProviderModelId,
  type ProviderModelToolCheck,
  type ProviderExecutionPolicy,
  type OctantMode,
  type AddedAcpAgentConfiguration,
  type AcpAgentProviderInstance,
  type AddedAcpAgentProviderInstance,
  type ProviderRegistryCommand,
} from "@octant/contracts";
import {
  ProviderPolicyRejected,
  addedAcpAgentSteps,
  changeAcpAgentConfiguration,
  createAcpAgentProvider,
  createAddedAcpAgentProvider,
  installAddedAcpAgent,
  isAddedAcpAgentInstance,
  setAddedAcpAgentTrust,
  isAcpAgentInstance,
  supportsIsolatedAcpSignIn,
  isChangeAcpAgentConfigurationCommand,
  isCreateAcpAgentProviderCommand,
  changeAnthropicCompatibleConfiguration,
  changeAzureFoundryConfiguration,
  changeAmazonBedrockConfiguration,
  changeBflImageConfiguration,
  changeIdeogramImageConfiguration,
  changeGeminiVideoConfiguration,
  changeRunwayVideoConfiguration,
  changeFalVideoConfiguration,
  changeClaudeConfiguration,
  claudeChangeKeepsRuntime,
  changeGeminiImageConfiguration,
  changeOllamaConfiguration,
  changeOutsideHarnessEndpointConfiguration,
  changeOutsideImageConfiguration,
  changeOutsideVideoConfiguration,
  changePiConfiguration,
  changeOpenAiCompatibleConfiguration,
  changeOpenAiImageConfiguration,
  changeProviderBinary,
  createAnthropicCompatibleProvider,
  createAzureFoundryProvider,
  createAmazonBedrockProvider,
  createBflImageProvider,
  createIdeogramImageProvider,
  createGeminiVideoProvider,
  createRunwayVideoProvider,
  createFalVideoProvider,
  assignedClaudeAccountConfigDirectory,
  claudeAccountUsesStoredKey,
  assignedCodexHome,
  changeCodexConfiguration,
  codexChangeKeepsRuntime,
  implicitClaudeAccountOwnerId,
  implicitCodexAccountOwnerId,
  createClaudeProvider,
  createGeminiImageProvider,
  createOpenAiCompatibleProvider,
  createOpenAiImageProvider,
  createCodexProvider,
  createOllamaProvider,
  createOutsideHarnessEndpointProvider,
  createOutsideImageProvider,
  createOutsideVideoProvider,
  rebindOutsideProviderDriver,
  isOutsideDriverQuarantined,
  quarantineOutsideProviderDriver,
  createPiProvider,
  createOhMyPiProvider,
  changeOhMyPiConfiguration,
  createOpenCodeProvider,
  removeProvider,
  renameProvider,
  setClaudeArtifactDelivery,
  setClaudeCodeMode,
  setProviderNativeSetup,
  setProviderOwnMemory,
  isKeyProviderDriverKind,
  setProviderEnabled,
  setProviderDataTags,
  setProviderModelDataTags,
  updateProviderDefaults,
  orderProviderInstances,
  orderProviderModels,
  describeProviderConfigurationChange,
  invalidateModelCapabilityEvidence,
  isMediaProfileDriverKind,
  isNativeHarnessDriverKind,
  providerLatestVersionNpmPackage,
  type CapabilityEvidenceChange,
} from "@octant/domain";
import {
  describeProviderRuntimeIntegration,
  hostedProviderCapabilities,
} from "@octant/domain/provider-runtime-integration";
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Cause, Effect, Exit, Fiber, Option, Schema, Stream } from "effect";
import {
  admittedBundledProviderDriverKinds,
  bundledProviderDriverWithheldReason,
} from "@octant/plugin-host/provider-drivers";
import {
  acpAgentCommandRefusal,
  acpAgentEnableRefusal,
  acpRegistryAgent,
  addedAcpAgentLimitedProfile,
  addedAcpAgentLimitedProfileRefusal,
} from "@octant/plugin-host/acp-agents";
import type { ProviderDriver } from "@octant/provider-sdk/driver";
import type { AcpAgentInstallResult, AcpAgentInstallScriptsResult } from "./acpAgentInstall";
import { ACP_PACKAGE_NEEDS_INSTALL_SCRIPT_MESSAGE } from "./addedAcpAgent";
import {
  ConcurrencyConflict,
  JournalWriteFailed,
  persistenceFailureMessage,
} from "../persistence/journalErrors";
import type { PersistenceService } from "../persistence/persistenceService";
import { ProjectionApplicationFailed } from "../persistence/projection";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { snapshotClaudeHostEnvironment } from "./claudeAccountDirectory";
import { claudeNativeArtifactsSupport } from "./claudeNativeArtifacts";
import { PROVIDER_DEFAULTS_AGGREGATE_ID } from "./providerProjection";
import {
  carryModelContextWindowFacts,
  type ModelContextWindowLesson,
} from "./modelContextWindowFacts";
import {
  ProviderExecutableUpdateRejected,
  ProviderRuntimeInvalidationRejected,
  type ProviderRuntimeRegistry,
} from "./providerRuntimeRegistry";
import {
  isProviderCliUpdateTerminationUnconfirmed,
  providerCliUpdateArgs,
  runProviderCliUpdate,
  type ProviderCliUpdateInput,
  type ProviderCliUpdateOutput,
} from "./providerCliUpdate";
import type { ProviderCliInstaller } from "./providerCliInstall";

const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const unavailableCapabilities = {
  streaming: "unavailable",
  resume: "unavailable",
  interruption: "unavailable",
  approvals: "unavailable",
  userQuestions: "unavailable",
  reasoning: "unavailable",
  usage: "unavailable",
  toolActivity: "unavailable",
  fileChanges: "unavailable",
  diffs: "unavailable",
  taskProgress: "unavailable",
  nativeChildAgents: "unavailable",
  harnessAutoReview: "unavailable",
  nativeAttachments: "unavailable",
  nativeWebResearch: "unavailable",
  appManagedTools: "unavailable",
  citations: "unavailable",
} as const satisfies ProviderObservedState["capabilities"];

export interface ProviderServiceApi {
  readonly bootstrap: (authenticatedWindowId: WindowId) => Promise<ProviderRegistrySnapshot>;
  /**
   * `actor` is who asked, as the route resolved it from the authenticated
   * principal: a paired device's provider change is journaled as that device.
   * Absent means the person at this host.
   */
  readonly execute: (
    authenticatedWindowId: WindowId,
    command: unknown,
    actor?: EventActor,
  ) => Promise<ProviderRegistryCommandResult>;
  readonly probe: (
    authenticatedWindowId: WindowId,
    instanceId: unknown,
  ) => Promise<ProviderProbeResult>;
  readonly smokeTurn: (
    authenticatedWindowId: WindowId,
    instanceId: unknown,
    input: PackagedProviderSmokeTurnInput,
  ) => Promise<PackagedProviderSmokeTurnResult>;
}

interface PackagedProviderSmokeTurnCommon {
  readonly sessionId: ProviderSessionId;
  readonly modelId: ProviderModelId;
  readonly prompt: string;
  readonly mode?: OctantMode;
  readonly executionPolicy?: ProviderExecutionPolicy;
}

export type PackagedProviderSmokeTurnInput = PackagedProviderSmokeTurnCommon &
  (
    | { readonly action: "cancel-after-output" | "complete" }
    | { readonly action: "answer-approval"; readonly approved: boolean }
    | { readonly action: "answer-question"; readonly answer: string }
  );

export interface PackagedProviderSmokeTurnResult {
  readonly events: readonly ProviderRuntimeEvent[];
  readonly observation: ProviderObservedState;
}

interface PackagedProviderSmokeLimits {
  readonly maxEvents?: number;
  readonly timeoutMs?: number;
}

const DEFAULT_PACKAGED_SMOKE_MAX_EVENTS = 256;
const DEFAULT_PACKAGED_SMOKE_TIMEOUT_MS = 30_000;
const CLAUDE_ACCOUNT_NEEDS_DIRECTORY_MESSAGE =
  "This Claude account needs its own config directory.";

export interface ProviderServiceOptions {
  readonly persistence: PersistenceService;
  readonly runtimeRegistry: ProviderRuntimeRegistry;
  readonly probe?: (instance: ProviderInstance) => Promise<unknown>;
  readonly driver?: (instance: ProviderInstance) => ProviderDriver;
  readonly isDriverPluginEffective?: (driverKind: ProviderDriverKind) => boolean;
  /**
   * Whether an outside instance's driver is effective at the digest it binds.
   * Absent on a host that admits no outside driver, where every outside
   * instance is blocked.
   */
  readonly isOutsideDriverAdmitted?: (instance: OutsideDriverProviderInstance) => boolean;
  /**
   * The digest an outside instance moves to because its person trusted it, or
   * nothing. Absent on a host that admits no outside driver.
   */
  readonly outsideDriverRebindTarget?: (
    instance: OutsideDriverProviderInstance,
  ) => OutsideProviderDriverReference | undefined;
  /**
   * The image model ids an outside image driver's package declares at the
   * exact digest named, or nothing for any other driver. Absent on a host
   * that admits no outside driver.
   */
  readonly outsideImageDriverModelIds?: (
    driver: OutsideProviderDriverReference,
  ) => ReadonlyArray<string> | undefined;
  /** The same for an outside video driver's package. */
  readonly outsideVideoDriverModelIds?: (
    driver: OutsideProviderDriverReference,
  ) => ReadonlyArray<string> | undefined;
  /** The outside drivers the provider catalog lists. Reading them starts nothing. */
  readonly outsideDriverListings?: () => ReadonlyArray<OutsideProviderDriverListing>;
  readonly clearResumeIdentities?: (instanceId: ProviderInstanceId) => Promise<void>;
  /**
   * Deletes the API key stored for a provider instance. Called before an
   * endpoint's base URL changes, because the key is stored by instance and
   * would otherwise be sent to whatever server the new URL names.
   */
  readonly clearProviderCredential?: (instanceId: ProviderInstanceId) => Promise<void>;
  /** Clears process-local provider limit evidence when identity/configuration changes. */
  readonly clearRuntimeUsageLimits?: (instanceId: ProviderInstanceId) => void;
  /**
   * Creates an account's assigned state directory. Codex refuses a home that
   * does not exist, so the folder has to be there before the sign-in command
   * for it is shown. Defaults to creating it for the owner only.
   */
  readonly ensureAccountDirectory?: (directory: string) => Promise<void>;
  /** Same host-owned account root the local driver and terminal use. */
  readonly acpHome?: (kind: AcpAgentKind, id: ProviderInstanceId) => string;
  /** Set only when this host has a local process adapter for separate accounts. */
  readonly acpSignInPlatform?: NodeJS.Platform;
  readonly runCliUpdate?: (input: ProviderCliUpdateInput) => Promise<ProviderCliUpdateOutput>;
  /** Installs a missing Claude Code or Codex; absent, nothing installs. */
  readonly cliInstaller?: ProviderCliInstaller;
  /** Newest published release of an npm-distributed CLI; undefined when unknown. */
  readonly latestNpmVersion?: (packageName: string) => Promise<string | undefined>;
  /** Read-only host fact used to refuse enabling a missing local CLI. */
  readonly isProviderExecutableAvailable?: (instance: ProviderInstance) => boolean;
  /**
   * Puts an added ACP agent on disk, and removes what an install left when
   * the agent is removed. Absent, the install step is refused.
   */
  readonly acpAgentInstall?: {
    readonly install: (instance: AddedAcpAgentProviderInstance) => Promise<AcpAgentInstallResult>;
    readonly runInstallScripts?: (
      instance: AddedAcpAgentProviderInstance,
    ) => Promise<AcpAgentInstallScriptsResult>;
    readonly hasPendingInstallScripts?: (
      instance: AddedAcpAgentProviderInstance,
    ) => Promise<boolean>;
    readonly remove: (instanceId: ProviderInstanceId) => Promise<void>;
  };
  readonly uuid: () => string;
  readonly clock: () => string;
}

export class ProviderServiceError extends Error {
  override readonly name = "ProviderServiceError";

  constructor(readonly failure: ProviderFailure) {
    super(failure.message);
  }
}

export class ProviderService implements ProviderServiceApi {
  readonly #persistence: PersistenceService;
  readonly #runtime: ProviderRuntimeRegistry;
  readonly #probeProvider: NonNullable<ProviderServiceOptions["probe"]>;
  readonly #instanceOperationTails = new Map<ProviderInstanceId, Promise<void>>();
  /**
   * The last Verify tools run that left a model without tools, by instance and
   * model. Host memory only: a restart forgets it, so a model's next use
   * checks once more, which costs one request and can only add a model the
   * endpoint now proves.
   */
  readonly #toolChecks = new Map<string, Map<string, ProviderModelToolCheck>>();
  readonly #firstUseToolChecksInFlight = new Map<string, Promise<void>>();
  #claudeAccountClaimTail: Promise<void> = Promise.resolve();
  #codexAccountClaimTail: Promise<void> = Promise.resolve();
  readonly #probesInFlight = new Map<
    ProviderInstanceId,
    { readonly result: Promise<ProviderProbeResult>; readonly tail: Promise<void> }
  >();
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #driverProvider: ProviderServiceOptions["driver"];
  readonly #isDriverPluginEffective: (driverKind: ProviderDriverKind) => boolean;
  readonly #isOutsideDriverAdmitted: (instance: OutsideDriverProviderInstance) => boolean;
  readonly #outsideImageDriverModelIds: NonNullable<
    ProviderServiceOptions["outsideImageDriverModelIds"]
  >;
  readonly #outsideVideoDriverModelIds: NonNullable<
    ProviderServiceOptions["outsideVideoDriverModelIds"]
  >;
  readonly #outsideDriverRebindTarget: NonNullable<
    ProviderServiceOptions["outsideDriverRebindTarget"]
  >;
  readonly #outsideDriverListings: () => ReadonlyArray<OutsideProviderDriverListing>;
  readonly #clearResumeIdentities: ProviderServiceOptions["clearResumeIdentities"];
  readonly #clearRuntimeUsageLimits: ProviderServiceOptions["clearRuntimeUsageLimits"];
  readonly #ensureAccountDirectory: (directory: string) => Promise<void>;
  readonly #acpHome: ProviderServiceOptions["acpHome"];
  readonly #acpSignInPlatform: NodeJS.Platform | undefined;
  readonly #clearProviderCredential: ProviderServiceOptions["clearProviderCredential"];
  readonly #runCliUpdate: (input: ProviderCliUpdateInput) => Promise<ProviderCliUpdateOutput>;
  readonly #cliInstaller: ProviderCliInstaller | undefined;
  readonly #latestNpmVersion: (packageName: string) => Promise<string | undefined>;
  readonly #isProviderExecutableAvailable: (instance: ProviderInstance) => boolean;
  readonly #acpAgentInstall: ProviderServiceOptions["acpAgentInstall"];

  constructor(options: ProviderServiceOptions) {
    this.#persistence = options.persistence;
    this.#runtime = options.runtimeRegistry;
    if (options.probe !== undefined) this.#probeProvider = options.probe;
    else if (options.driver !== undefined) {
      // A refused probe must surface as the driver's typed failure, not as the
      // Error wrapper `Effect.runPromise` rejects with. That wrapper carries the
      // failure only as its message text, so the classification below read
      // every version floor, missing binary, and sign-in refusal as a generic
      // "degraded" and told the user nothing about what to do.
      this.#probeProvider = async (instance) => {
        const exit = await Effect.runPromiseExit(
          Effect.scoped(options.driver!(instance).probe({ instanceId: instance.id })),
        );
        if (Exit.isSuccess(exit)) return exit.value;
        const refused = Cause.findErrorOption(exit.cause);
        throw Option.isSome(refused) ? refused.value : Cause.squash(exit.cause);
      };
    } else {
      this.#probeProvider = async () => {
        throw this.#unavailable();
      };
    }
    this.#uuid = options.uuid;
    this.#clock = options.clock;
    this.#driverProvider = options.driver;
    this.#isDriverPluginEffective =
      options.isDriverPluginEffective ??
      ((driverKind) => admittedBundledProviderDriverKinds().has(driverKind));
    this.#isOutsideDriverAdmitted = options.isOutsideDriverAdmitted ?? (() => false);
    this.#outsideDriverRebindTarget = options.outsideDriverRebindTarget ?? (() => undefined);
    this.#outsideDriverListings = options.outsideDriverListings ?? (() => []);
    this.#outsideImageDriverModelIds = options.outsideImageDriverModelIds ?? (() => undefined);
    this.#outsideVideoDriverModelIds = options.outsideVideoDriverModelIds ?? (() => undefined);
    this.#clearResumeIdentities = options.clearResumeIdentities;
    this.#clearRuntimeUsageLimits = options.clearRuntimeUsageLimits;
    this.#acpHome = options.acpHome;
    this.#acpSignInPlatform = options.acpSignInPlatform;
    this.#ensureAccountDirectory =
      options.ensureAccountDirectory ??
      (async (directory) => {
        await mkdir(directory, { recursive: true, mode: 0o700 });
      });
    this.#clearProviderCredential = options.clearProviderCredential;
    this.#runCliUpdate = options.runCliUpdate ?? runProviderCliUpdate;
    this.#cliInstaller = options.cliInstaller;
    this.#latestNpmVersion = options.latestNpmVersion ?? (async () => undefined);
    this.#isProviderExecutableAvailable = options.isProviderExecutableAvailable ?? (() => true);
    this.#acpAgentInstall = options.acpAgentInstall;
  }

  /**
   * What an added agent is created from. A registry agent's name, release,
   * distribution, arguments and environment come from the host's own listing;
   * a local command is refused unless it is an absolute executable with
   * literal arguments that carry no key.
   */
  #addedAcpAgentSource(
    source: Extract<ProviderRegistryCommand, { readonly kind: "add-acp-agent" }>["source"],
  ): { readonly displayName: string; readonly configuration: AddedAcpAgentConfiguration } {
    const limited = addedAcpAgentLimitedProfile(source);
    if (limited !== undefined) throw this.#invalid(addedAcpAgentLimitedProfileRefusal(limited));
    if (source.kind === "registry") {
      const listing = acpRegistryAgent(source.registryId);
      if (listing === undefined) {
        throw this.#invalid("This agent is not in Octant's ACP registry listing.");
      }
      const { distribution } = listing;
      return {
        displayName: listing.name,
        configuration: {
          kind: "acp-agent",
          source: {
            kind: "registry",
            registryId: listing.registryId,
            version: listing.version,
            distribution: distribution.kind,
          },
          args: distribution.args,
          ...(distribution.env === undefined ? {} : { environment: distribution.env }),
          trusted: false,
        },
      };
    }
    const refusal = acpAgentCommandRefusal({ command: source.command, args: source.args });
    if (refusal !== undefined) {
      throw this.#invalid(
        refusal === "not-absolute"
          ? "The command must be an absolute path to an executable."
          : refusal === "secret-argument"
            ? "An argument names a key, token or password. Octant records an agent's arguments, so sign the agent in with its own command instead."
            : refusal === "too-many-arguments"
              ? "The command takes at most 32 arguments."
              : "The command or an argument holds a control character.",
      );
    }
    return {
      displayName: source.displayName,
      configuration: {
        kind: "acp-agent",
        source: { kind: "local", command: source.command },
        args: source.args,
        trusted: false,
      },
    };
  }

  async #installAcpAgent(instance: AddedAcpAgentProviderInstance): Promise<AcpAgentInstallResult> {
    if (this.#acpAgentInstall === undefined) {
      throw this.#unsupported("This host does not install ACP agents.");
    }
    return this.#acpAgentInstall.install(instance);
  }

  async #hasPendingAcpAgentInstallScripts(
    instance: AddedAcpAgentProviderInstance,
  ): Promise<boolean> {
    if (instance.configuration.trusted) return false;
    if (this.#acpAgentInstall?.hasPendingInstallScripts !== undefined) {
      return this.#acpAgentInstall.hasPendingInstallScripts(instance);
    }
    const { source, install } = instance.configuration;
    return (
      source.kind === "registry" &&
      (source.distribution === "npx" || source.distribution === "uvx") &&
      install?.hasInstallScripts === true &&
      install.installScriptsCompleted !== true
    );
  }

  #appendAcpAgentInstallScriptsRun(
    instance: AddedAcpAgentProviderInstance,
    result: Exclude<AcpAgentInstallScriptsResult, { readonly status: "not-needed" }>,
    actor?: EventActor,
  ): void {
    const { source } = instance.configuration;
    if (
      source.kind !== "registry" ||
      (source.distribution !== "npx" && source.distribution !== "uvx")
    ) {
      return;
    }
    const payload = decodeProviderAcpAgentInstallScriptsRan({
      instanceId: instance.id,
      registryId: source.registryId,
      version: source.version,
      distribution: source.distribution,
      outcome: result.status === "completed" ? "succeeded" : "failed",
      sandboxed: result.sandboxed,
      completedAt: decodeTimestamp(result.completedAt),
      ...(result.status === "failed" ? { reason: result.reason } : {}),
    });
    this.#persistence.journal.append({
      aggregate: {
        aggregateType: "provider-acp-install-scripts",
        aggregateId: this.#uuid(),
      },
      expectedVersion: 0 as never,
      events: [this.#pendingEvent(PROVIDER_ACP_AGENT_INSTALL_SCRIPTS_RAN, payload, actor)],
    });
  }

  async bootstrap(_authenticatedWindowId: WindowId): Promise<ProviderRegistrySnapshot> {
    this.#assertReady();
    try {
      this.reconcileConfiguredProviders();
      const instances = this.#persistence.readProviderInstances();
      const configuredIds = new Set(instances.map(({ id }) => id));
      const defaults = this.#persistence.readProviderDefaults();
      const orderedInstances = orderProviderInstances(instances, defaults.providerOrder ?? []);
      const instanceById = new Map(
        orderedInstances.map((instance) => [String(instance.id), instance]),
      );
      const persistedCatalogs = this.#persistence
        .readProviderCatalogs?.()
        .filter(({ instanceId }) => configuredIds.has(instanceId))
        .flatMap((catalog) => {
          const instance = instanceById.get(String(catalog.instanceId));
          if (instance === undefined || !this.#isInstanceDriverAvailable(instance)) {
            return [];
          }
          return [
            {
              ...catalog,
              models: orderProviderModels(catalog.models, catalog.manualModelOrder),
            },
          ];
        });
      const providerIndex = new Map(
        orderedInstances.map((instance, index) => [String(instance.id), index]),
      );
      persistedCatalogs?.sort(
        (left, right) =>
          (providerIndex.get(String(left.instanceId)) ?? Number.MAX_SAFE_INTEGER) -
          (providerIndex.get(String(right.instanceId)) ?? Number.MAX_SAFE_INTEGER),
      );
      const catalogByInstance = new Map(
        (persistedCatalogs ?? []).map((catalog) => [String(catalog.instanceId), catalog]),
      );
      const runtimeObservedStates = this.#runtime
        .observedStates()
        .filter(({ instanceId }) => configuredIds.has(instanceId))
        .map((state) => {
          const instance = instanceById.get(String(state.instanceId));
          if (instance === undefined || !this.#isInstanceDriverAvailable(instance)) {
            const unavailable = driverNotAdmittedObservation(
              state.instanceId,
              state.observedAt,
              instance?.driverKind,
            );
            return instance === undefined
              ? unavailable
              : withRuntimeIntegration(instance.driverKind, unavailable);
          }
          return this.#reportedRuntime(instance.driverKind, {
            ...state,
            models: orderProviderModels(
              state.models,
              catalogByInstance.get(String(state.instanceId))?.manualModelOrder ?? [],
            ),
          });
        });
      // A withheld driver's instance can be Off, and an Off instance has no
      // observation; report why it is withheld so the card says so before
      // anyone turns it on.
      const observedIds = new Set(
        runtimeObservedStates.map(({ instanceId }) => String(instanceId)),
      );
      const withheldObservedStates = orderedInstances
        .filter(
          (instance) =>
            !observedIds.has(String(instance.id)) &&
            bundledProviderDriverWithheldReason(instance.driverKind) !== undefined &&
            !this.#isInstanceDriverAvailable(instance),
        )
        .map((instance) =>
          withRuntimeIntegration(
            instance.driverKind,
            driverNotAdmittedObservation(
              instance.id,
              decodeTimestamp(this.#clock()),
              instance.driverKind,
            ),
          ),
        );
      const observedStates = [...runtimeObservedStates, ...withheldObservedStates].sort(
        (left, right) =>
          (providerIndex.get(String(left.instanceId)) ?? Number.MAX_SAFE_INTEGER) -
          (providerIndex.get(String(right.instanceId)) ?? Number.MAX_SAFE_INTEGER),
      );
      const outsideDrivers = this.#outsideDriverListings();
      return decodeProviderRegistrySnapshot({
        instances: orderedInstances.map((instance) => this.#forSettings(instance)),
        defaults,
        observedStates,
        ...(persistedCatalogs === undefined || persistedCatalogs.length === 0
          ? {}
          : { catalogs: persistedCatalogs }),
        ...(outsideDrivers.length === 0 ? {} : { outsideDrivers }),
      });
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  /**
   * Moves every outside instance whose person has trusted another digest of
   * its driver to that digest, as a journaled configuration change. Trust is
   * the only way there: an update or rollback clears it and holds the
   * package, so neither moves an instance by itself. What was learned at the
   * old digest goes with the move: the Verify tools record and model evidence
   * in the catalogue, the observation, and the runtime, so the next use
   * starts the new digest's process unverified, under its own crash limit.
   * Idempotent, so a host that stopped between the trust and the move makes
   * it on its next pass.
   */
  async rebindOutsideDrivers(): Promise<ReadonlyArray<ProviderInstanceId>> {
    const moved: Array<ProviderInstanceId> = [];
    for (const candidate of this.#persistence.readProviderInstances()) {
      if (!isOutsideDriverProviderInstance(candidate)) continue;
      if (this.#outsideDriverRebindTarget(candidate) === undefined) continue;
      const rebound = await this.#withInstanceOperation(candidate.id, async () => {
        this.#assertReady();
        // Read again inside the instance's queue: a change that landed while
        // this waited is the one to move.
        const current = this.#persistence.readProviderInstance(candidate.id);
        if (current === undefined || !isOutsideDriverProviderInstance(current)) return false;
        const driver = this.#outsideDriverRebindTarget(current);
        if (driver === undefined) return false;
        const updatedAt = decodeTimestamp(this.#clock());
        const instance = rebindOutsideProviderDriver(current, driver, updatedAt);
        // A turn still holding the old digest's runtime keeps it until it
        // ends; that process is already stopped, so the turn fails at once.
        await this.#runtime.invalidateRuntime(current.id).catch((error: unknown) => {
          if (!(error instanceof ProviderRuntimeInvalidationRejected)) throw error;
        });
        this.#appendInstance(current.version, "provider.instance-driver-rebound@1", instance);
        this.#authoritativeInstance(instance);
        this.#invalidateCatalog(
          instance.id,
          { kind: "driver" },
          "provider driver moved to a newly trusted version",
          updatedAt,
        );
        this.#runtime.clearObservedState(instance.id);
        this.#clearRuntimeUsageLimits?.(instance.id);
        return true;
      });
      if (rebound) moved.push(candidate.id);
    }
    return moved;
  }

  /**
   * Clears what every outside instance added from a package learned under its
   * previous publisher, when the person re-trusts a new one: the catalogue is
   * invalidated with its Verify tools record removed, and the observation is
   * cleared. The package is held, so nothing restarts until the person trusts
   * it; the move to its new digest then clears them again, as for any digest.
   */
  async forgetOutsideDriverVerification(extensionId: string): Promise<void> {
    for (const candidate of this.#persistence.readProviderInstances()) {
      if (!isOutsideDriverProviderInstance(candidate)) continue;
      if (String(candidate.configuration.driver.extensionId) !== extensionId) continue;
      await this.#withInstanceOperation(candidate.id, async () => {
        this.#assertReady();
        await this.#runtime.invalidateRuntime(candidate.id).catch((error: unknown) => {
          if (!(error instanceof ProviderRuntimeInvalidationRejected)) throw error;
        });
        this.#invalidateCatalog(
          candidate.id,
          { kind: "driver" },
          "provider driver's publisher changed",
          decodeTimestamp(this.#clock()),
        );
        this.#runtime.clearObservedState(candidate.id);
      });
    }
  }

  /**
   * Journals that an outside instance's driver crashed past its limit at the
   * digest it binds, so the hold outlives this host. The process owner calls
   * it the moment the limit is crossed. A report for a digest the instance no
   * longer binds, or for one already held, journals nothing. Nothing a person
   * or client sends reaches this: only binding another digest lifts the hold.
   */
  async quarantineOutsideDriver(
    instanceId: ProviderInstanceId,
    digest: OutsideProviderDriverReference["digest"],
  ): Promise<void> {
    await this.#withInstanceOperation(instanceId, async () => {
      this.#assertReady();
      const current = this.#persistence.readProviderInstance(instanceId);
      if (current === undefined || !isOutsideDriverProviderInstance(current)) return;
      if (String(current.configuration.driver.digest) !== String(digest)) return;
      const instance = quarantineOutsideProviderDriver(current, decodeTimestamp(this.#clock()));
      if (instance === current) return;
      this.#appendInstance(current.version, "provider.instance-driver-quarantined@1", instance);
      this.#authoritativeInstance(instance);
      if (instance.enabled) {
        this.#runtime.setObservedState(
          outsideDriverQuarantinedObservation(instance.id, instance.updatedAt),
        );
      }
    });
  }

  pendingInstanceOperationCount(): number {
    return this.#instanceOperationTails.size;
  }

  /**
   * Rebuilds runtime provider state from the persisted provider set so a
   * configuration change takes effect without restarting the server. A provider
   * no driver can serve is published as an unusable observation that carries
   * its reason, so the provider picker can explain it instead of the server
   * refusing to reconcile.
   */
  reconcileConfiguredProviders(): void {
    const instances = this.#persistence.readProviderInstances();
    const configured = new Set(instances.map((instance) => String(instance.id)));
    for (const observed of this.#runtime.observedStates()) {
      if (!configured.has(String(observed.instanceId))) {
        this.#runtime.clearObservedState(observed.instanceId);
      }
    }
    for (const instance of instances) {
      if (!instance.enabled) continue;
      const unusable = this.#unusableConfigurationObservation(instance);
      if (unusable !== undefined) this.#runtime.setObservedState(unusable);
      else if (
        this.#runtime.observedState(instance.id)?.message === CLAUDE_ACCOUNT_NEEDS_DIRECTORY_MESSAGE
      ) {
        this.#runtime.clearObservedState(instance.id);
      }
    }
  }

  /**
   * Pre-spawns one runtime per enabled provider so the first turn of a new
   * thread does not pay provider startup. Each runtime then stays warm under
   * the driver's own idle lease. A provider that refuses to start records its
   * observation and never fails the warm pass.
   */
  async warmEnabledProviders(): Promise<void> {
    this.reconcileConfiguredProviders();
    for (const instance of this.#persistence.readProviderInstances()) {
      if (!instance.enabled) continue;
      if (this.#runtime.hasRuntime(instance.id)) continue;
      // Nothing to warm: an image profile is a generation endpoint, not a
      // runtime the probe path can start.
      if (isMediaProfileDriverKind(instance.driverKind)) continue;
      // An outside driver's process starts on a person's check or a turn,
      // never because the host started.
      if (instance.driverKind === "outside-harness-endpoint") continue;
      if (this.#unusableConfigurationObservation(instance) !== undefined) continue;
      try {
        await this.#probeConfiguredInstance(instance.id);
      } catch {
        // A refused warm start is already visible as a failed observation.
      }
    }
  }

  /**
   * Drops "CLI" from the two default names older installs saved: an account
   * named exactly "Codex CLI" on the codex driver, or "OpenCode CLI" on the
   * opencode driver, becomes "Codex" / "OpenCode" through the same rename a
   * person's Settings edit uses. An account whose name was ever changed by a
   * rename is left alone, so a person who renames it back keeps their choice,
   * and a name another account already holds is skipped. A refused rename is
   * logged once and never fails startup.
   */
  async renameLegacyDefaultNames(authenticatedWindowId: WindowId): Promise<void> {
    for (const instance of this.#persistence.readProviderInstances()) {
      const newName =
        instance.driverKind === "codex" && instance.displayName === "Codex CLI"
          ? "Codex"
          : instance.driverKind === "opencode" && instance.displayName === "OpenCode CLI"
            ? "OpenCode"
            : undefined;
      if (newName === undefined) continue;
      try {
        const renamedBefore = this.#persistence.journal.firstAggregateEvent({
          aggregateType: "provider-instance",
          aggregateId: instance.id,
          kind: "provider.instance-renamed@1",
        });
        if (renamedBefore !== undefined) continue;
        await this.execute(authenticatedWindowId, {
          kind: "rename-provider",
          instanceId: instance.id,
          expectedVersion: instance.version,
          displayName: newName,
        });
      } catch (error) {
        console.warn("A saved provider name was not shortened; it keeps its name.", error);
      }
    }
  }

  async smokeTurn(
    _authenticatedWindowId: WindowId,
    inputInstanceId: unknown,
    input: PackagedProviderSmokeTurnInput,
  ): Promise<PackagedProviderSmokeTurnResult> {
    let instanceId: ProviderInstanceId;
    try {
      instanceId = decodeProviderInstanceId(inputInstanceId);
      this.#assertReady();
      const instance = this.#persistence.readProviderInstance(instanceId);
      if (instance === undefined) throw this.#invalid("Provider instance was not found.");
      if (!instance.enabled) {
        throw this.#unsupported("Packaged provider smoke requires an enabled provider.");
      }
      this.#assertDriverPluginEffective(instance);
      if (this.#claudeAccountNeedsOwnConfigDirectory(instance)) {
        throw this.#invalid("This Claude account needs its own config directory.");
      }
      if (this.#driverProvider === undefined) throw this.#unavailable();
      const result = await runPackagedProviderSmokeTurn(this.#driverProvider(instance), {
        instanceId,
        ...input,
      });
      const observation = this.#runtime.observedState(instanceId);
      if (observation === undefined) throw this.#unavailable();
      return { ...result, observation };
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  async execute(
    authenticatedWindowId: WindowId,
    input: unknown,
    actor?: EventActor,
  ): Promise<ProviderRegistryCommandResult> {
    let command: ReturnType<typeof decodeProviderRegistryCommand>;
    try {
      command = decodeProviderRegistryCommand(input);
    } catch {
      throw this.#invalid("Provider command is invalid.");
    }
    if (command.kind === "probe-provider") {
      const result = await this.probe(authenticatedWindowId, command.instanceId);
      return decodeProviderRegistryCommandResult({ kind: "provider-probed", result });
    }
    if (command.kind === "check-provider-latest-version") {
      this.#assertReady();
      const instance = this.#persistence.readProviderInstance(command.instanceId);
      if (instance === undefined) throw this.#invalid("Provider instance was not found.");
      const packageName = providerLatestVersionNpmPackage(instance.driverKind);
      const latestVersion =
        packageName === undefined ? undefined : await this.#latestNpmVersion(packageName);
      return decodeProviderRegistryCommandResult({
        kind: "provider-latest-version",
        instanceId: command.instanceId,
        ...(latestVersion === undefined ? {} : { latestVersion }),
      });
    }
    if (command.kind === "install-provider-cli") {
      this.#assertReady();
      if (this.#cliInstaller === undefined)
        throw this.#unsupported("This host cannot install runtimes.");
      return decodeProviderRegistryCommandResult(
        await this.#cliInstaller.install(
          command.driverKind,
          command.waiting === true ? { waiting: true } : undefined,
        ),
      );
    }
    if (command.kind === "stop-provider-cli-install") {
      return decodeProviderRegistryCommandResult({
        kind: "provider-cli-install-stopping",
        driverKind: command.driverKind,
        stopping: this.#cliInstaller?.stop(command.driverKind) ?? false,
      });
    }
    if (command.kind === "update-provider-cli") {
      this.#assertReady();
      let claimedExecutable: string | undefined;
      let terminationUnconfirmed = false;
      try {
        const previousVersion = await this.#withInstanceOperation(command.instanceId, async () => {
          const instance = this.#persistence.readProviderInstance(command.instanceId);
          if (instance === undefined) throw this.#invalid("Provider instance was not found.");
          if (!instance.enabled) throw this.#invalid("Enable this provider before updating it.");
          this.#assertDriverPluginEffective(instance);
          const args = providerCliUpdateArgs(instance.driverKind);
          if (args === undefined) {
            throw this.#unsupported(
              "This provider does not expose a safe provider-owned CLI update command.",
            );
          }
          const binaryPath = providerBinaryPath(instance);
          const executableKey = resolveProviderExecutableKey(binaryPath);
          const peers = this.#instancesSharingExecutable(executableKey);
          this.#runtime.claimExecutableUpdate(
            executableKey,
            peers.map((peer) => peer.id),
          );
          claimedExecutable = executableKey;
          const previousVersion = this.#runtime.observedState(instance.id)?.detectedVersion;
          for (const peer of peers) {
            await this.#runtime.invalidateRuntime(peer.id);
          }
          try {
            await this.#runCliUpdate({ binaryPath, args });
          } catch (error) {
            if (isProviderCliUpdateTerminationUnconfirmed(error)) terminationUnconfirmed = true;
            throw error;
          }
          return previousVersion;
        });
        // Probe after releasing the per-instance mutation queue. Probing takes
        // the same queue and would otherwise wait on itself forever. Keep the
        // executable claim until the probe returns so a session cannot start
        // against a binary that has not been re-observed.
        try {
          const current = await this.probe(authenticatedWindowId, command.instanceId);
          const currentVersion = current.detectedVersion;
          const probeFailed = current.readiness !== "ready" && current.readiness !== "degraded";
          const diagnostic = postUpdateProbeDiagnostic(current.diagnostic);
          return decodeProviderRegistryCommandResult({
            kind: "provider-cli-updated",
            instanceId: command.instanceId,
            status: probeFailed
              ? "probe-failed"
              : classifyProviderCliUpdateStatus(previousVersion, currentVersion),
            ...(previousVersion === undefined ? {} : { previousVersion }),
            ...(currentVersion === undefined ? {} : { currentVersion }),
            ...(diagnostic === undefined ? {} : { diagnostic }),
          });
        } catch (error) {
          const failed = providerFailureOfError(error);
          const observed = this.#runtime.observedState(command.instanceId);
          const currentVersion = failed?.diagnostic?.detectedVersion ?? observed?.detectedVersion;
          const diagnostic = postUpdateProbeDiagnostic(failed?.diagnostic ?? observed?.diagnostic);
          return decodeProviderRegistryCommandResult({
            kind: "provider-cli-updated",
            instanceId: command.instanceId,
            status: "probe-failed",
            ...(previousVersion === undefined ? {} : { previousVersion }),
            ...(currentVersion === undefined ? {} : { currentVersion }),
            ...(diagnostic === undefined ? {} : { diagnostic }),
          });
        }
      } catch (error) {
        throw this.#mapFailure(error);
      } finally {
        if (claimedExecutable !== undefined && !terminationUnconfirmed) {
          this.#runtime.releaseExecutableUpdate(claimedExecutable);
        }
      }
    }
    if (command.kind === "verify-model-tools") {
      const result = await this.verifyModelTools(
        authenticatedWindowId,
        command.instanceId,
        command.modelId,
      );
      return decodeProviderRegistryCommandResult({
        kind: "model-tools-verified",
        instanceId: command.instanceId,
        modelId: command.modelId,
        appManagedTools: result,
      });
    }
    if (
      command.kind === "begin-provider-authentication" ||
      command.kind === "sign-out-provider-cli" ||
      command.kind === "cancel-provider-authentication" ||
      command.kind === "complete-provider-authentication"
    ) {
      this.#assertReady();
      try {
        return await this.#withInstanceOperation(command.instanceId, async () => {
          const instance = this.#persistence.readProviderInstance(command.instanceId);
          if (instance === undefined) throw this.#invalid("Provider instance was not found.");
          // An ACP row can switch between the computer's shared login
          // and a separate account. Start only the login the device saw.
          const separateAccount =
            isAcpAgentInstance(instance) &&
            isIsolatedAcpAuthentication(instance.configuration.authentication);
          if (command.kind === "begin-provider-authentication") {
            if (command.expectedVersion !== undefined) {
              this.#assertVersion(instance.version, command.expectedVersion);
            } else if (separateAccount || instance.driverKind === "antigravity") {
              throw this.#invalid("Refresh Providers before signing in to this account.");
            }
          }
          if (!instance.enabled) {
            throw this.#invalid("Enable this provider before authenticating it.");
          }
          this.#assertDriverPluginEffective(instance);
          if (this.#driverProvider === undefined) throw this.#unavailable();
          const driver = this.#driverProvider(instance);
          if (command.kind === "begin-provider-authentication") {
            if (driver.beginAuthentication === undefined) {
              throw this.#unsupported("This provider does not support browser authentication.");
            }
            const cliLogin = separateAccount || driver.signOutCli !== undefined;
            if (cliLogin) {
              // A CLI can write its account before the next poll. Refuse a
              // switch under an active turn and retire any parked processes.
              for (const id of this.#sharingCliLogin(instance)) {
                await this.#runtime.invalidateRuntime(id);
              }
              if (separateAccount) await this.#prepareSeparateAccount(instance);
            }
            const attempt = await runProviderEffect(
              Effect.scoped(
                driver.beginAuthentication({
                  instanceId: instance.id,
                  ...(actor?.kind === "remote-device" ? { remote: true as const } : {}),
                  ...(cliLogin
                    ? { onAuthenticated: () => this.#onCliAuthenticated(instance, actor) }
                    : {}),
                }),
              ),
            );
            return decodeProviderRegistryCommandResult({
              kind: "provider-authentication-started",
              instanceId: instance.id,
              attempt,
            });
          }
          let reported = false;
          if (command.kind === "cancel-provider-authentication") {
            if (driver.cancelAuthentication === undefined) {
              throw this.#unsupported("This provider cannot cancel sign-in.");
            }
            const result = await runProviderEffect(
              Effect.scoped(
                driver.cancelAuthentication({
                  instanceId: instance.id,
                  attemptId: command.attemptId,
                }),
              ),
            );
            if (result === undefined) {
              return decodeProviderRegistryCommandResult({
                kind: "provider-authentication-cancelled",
                instanceId: instance.id,
              });
            }
            reported = result === "reported";
          } else if (command.kind === "sign-out-provider-cli") {
            this.#assertVersion(instance.version, command.expectedVersion);
            if (separateAccount || driver.signOutCli === undefined) {
              throw this.#unsupported("This account has no CLI sign-out.");
            }
            for (const id of this.#sharingCliLogin(instance)) {
              await this.#runtime.invalidateRuntime(id);
            }
            await runProviderEffect(Effect.scoped(driver.signOutCli({ instanceId: instance.id })));
          } else {
            if (driver.completeAuthentication === undefined) {
              throw this.#unsupported("This provider does not support browser authentication.");
            }
            const progress = await runProviderEffect(
              Effect.scoped(
                driver.completeAuthentication({
                  instanceId: instance.id,
                  attemptId: command.attemptId,
                  ...(command.code === undefined ? {} : { code: command.code }),
                }),
              ),
            );
            if (progress === "pending" || typeof progress === "object") {
              return decodeProviderRegistryCommandResult({
                kind: "provider-authentication-pending",
                instanceId: instance.id,
                ...(typeof progress === "object" ? { nextUserCode: progress.nextUserCode } : {}),
              });
            }
            reported = progress === "reported";
          }
          const ids = this.#sharingCliLogin(instance);
          if (!reported) {
            for (const id of ids) this.#invalidateAuthentication(id, actor);
          }
          return decodeProviderRegistryCommandResult({
            kind:
              command.kind === "sign-out-provider-cli"
                ? "provider-cli-signed-out"
                : "provider-authentication-completed",
            instanceId: instance.id,
            ...(ids.length > 1 ? { affectedInstanceIds: ids } : {}),
          });
        });
      } catch (error) {
        throw this.#mapFailure(error);
      }
    }
    this.#assertReady();
    try {
      if (command.kind === "update-provider-defaults") {
        const current = this.#persistence.readProviderDefaults();
        this.#assertVersion(current.version, command.expectedVersion);
        const defaults = updateProviderDefaults(
          current,
          command.permissionPersistence,
          command.providerOrder,
          command.agentEligibleModels,
          command.hiddenModels,
        );
        this.#persistence.journal.append({
          aggregate: {
            aggregateType: "provider-defaults",
            aggregateId: PROVIDER_DEFAULTS_AGGREGATE_ID,
          },
          expectedVersion: command.expectedVersion,
          events: [this.#pendingEvent("provider.defaults-updated@1", { defaults }, actor)],
        });
        const authoritative = this.#persistence.readProviderDefaults();
        if (authoritative.version !== defaults.version) throw this.#unavailable();
        return decodeProviderRegistryCommandResult({
          kind: "provider-defaults-updated",
          defaults: authoritative,
        });
      }

      const result = await this.#withInstanceOperation(command.instanceId, async () => {
        const releaseClaudeClaim =
          command.kind === "create-claude-provider" ||
          command.kind === "change-claude-configuration"
            ? await this.#acquireClaudeAccountClaim()
            : undefined;
        const releaseCodexClaim =
          command.kind === "create-codex-provider" || command.kind === "change-codex-configuration"
            ? await this.#acquireCodexAccountClaim()
            : undefined;
        let releaseAcpTrustClaim: (() => void) | undefined;
        try {
          this.#assertReady();
          const current = this.#persistence.readProviderInstance(command.instanceId);
          const instances = this.#persistence.readProviderInstances();
          if (command.kind === "add-acp-agent") {
            if (current !== undefined || command.expectedVersion !== 0) {
              throw this.#invalid("Provider configuration changed; reload and retry.");
            }
            const instance = createAddedAcpAgentProvider({
              id: command.instanceId,
              ...this.#addedAcpAgentSource(command.source),
              existingInstances: instances,
              expectedVersion: command.expectedVersion,
              createdAt: decodeTimestamp(this.#clock()),
            });
            this.#assertDriverPluginEffective(instance);
            this.#appendInstance(
              command.expectedVersion,
              "provider.instance-created@1",
              instance,
              actor,
            );
            return decodeProviderRegistryCommandResult({
              kind: "provider-created",
              instance: this.#authoritativeInstance(instance),
            });
          }
          if (
            command.kind === "create-opencode-provider" ||
            command.kind === "create-codex-provider" ||
            command.kind === "create-claude-provider" ||
            command.kind === "create-pi-provider" ||
            command.kind === "create-oh-my-pi-provider" ||
            command.kind === "create-ollama-provider" ||
            isCreateAcpAgentProviderCommand(command) ||
            command.kind === "create-openai-compatible-provider" ||
            command.kind === "create-anthropic-compatible-provider" ||
            command.kind === "create-azure-foundry-provider" ||
            command.kind === "create-amazon-bedrock-provider" ||
            command.kind === "create-openai-image-provider" ||
            command.kind === "create-gemini-native-image-provider" ||
            command.kind === "create-bfl-image-provider" ||
            command.kind === "create-ideogram-image-provider" ||
            command.kind === "create-gemini-video-provider" ||
            command.kind === "create-runway-video-provider" ||
            command.kind === "create-fal-video-provider" ||
            command.kind === "create-outside-harness-endpoint-provider" ||
            command.kind === "create-outside-image-provider" ||
            command.kind === "create-outside-video-provider"
          ) {
            if (current !== undefined || command.expectedVersion !== 0) {
              throw this.#invalid("Provider configuration changed; reload and retry.");
            }
            const enabled = "enabled" in command ? command.enabled : undefined;
            const common = {
              id: command.instanceId,
              displayName: command.displayName,
              existingInstances: instances,
              expectedVersion: command.expectedVersion,
              createdAt: decodeTimestamp(this.#clock()),
              ...(enabled === undefined ? {} : { enabled }),
            };
            let instance: ProviderInstance;
            switch (command.kind) {
              case "create-opencode-provider":
                instance = createOpenCodeProvider({
                  ...common,
                  binaryPath: command.binaryPath,
                  serverUrl: command.serverUrl,
                });
                break;
              case "create-codex-provider": {
                // The host profile goes to the first account, and again to a new
                // one once no account holds it, so `~/.codex` never ends up with
                // a login no account in Settings can reach.
                const assignedHome =
                  implicitCodexAccountOwnerId(instances) === undefined
                    ? undefined
                    : assignedCodexHome(homedir(), command.instanceId);
                instance = createCodexProvider({
                  ...common,
                  binaryPath: command.binaryPath,
                  ...(command.accent === undefined ? {} : { accent: command.accent }),
                  ...(assignedHome === undefined ? {} : { codexHome: assignedHome }),
                });
                this.#refuseTakenCodexHomes(this.#persistence.readProviderInstances(), instance);
                if (assignedHome !== undefined) await this.#ensureCodexAccountHome(assignedHome);
                break;
              }
              case "create-claude-provider": {
                // The host profile belongs to one subscription account. An
                // API-key or gateway account never takes it, so one created first does
                // not push the first subscription account onto a new leaf
                // and a second sign-in.
                const assignedDirectory =
                  command.configuration.configDirectory !== undefined
                    ? command.configuration.configDirectory
                    : claudeAccountUsesStoredKey(command.configuration.authentication) ||
                        implicitClaudeAccountOwnerId(instances) !== undefined
                      ? assignedClaudeAccountConfigDirectory(homedir(), command.instanceId)
                      : undefined;
                const hostEnvironment = await snapshotClaudeHostEnvironment();
                const hostConfigDirectory = hostClaudeConfigDirectory(hostEnvironment);
                const hostSecureDirectory = hostClaudeSecureStorageDirectory(hostEnvironment);
                this.#refuseUnassignedClaudeDirectory(
                  command.configuration.configDirectory,
                  command.instanceId,
                  undefined,
                );
                instance = createClaudeProvider({
                  ...common,
                  configuration: {
                    ...command.configuration,
                    ...(assignedDirectory === undefined
                      ? {}
                      : { configDirectory: assignedDirectory }),
                  },
                });
                this.#refuseTakenClaudeAccountDirectories(
                  this.#persistence.readProviderInstances(),
                  instance,
                  hostConfigDirectory,
                  hostSecureDirectory,
                );
                break;
              }
              case "create-pi-provider":
                instance = createPiProvider({
                  ...common,
                  configuration: command.configuration,
                });
                break;
              case "create-oh-my-pi-provider":
                instance = createOhMyPiProvider({
                  ...common,
                  configuration: command.configuration,
                });
                break;
              case "create-ollama-provider":
                instance = createOllamaProvider({
                  ...common,
                  configuration: command.configuration,
                });
                break;
              case "create-openai-compatible-provider":
                instance = createOpenAiCompatibleProvider({
                  ...common,
                  configuration: command.configuration,
                });
                break;
              case "create-anthropic-compatible-provider":
                instance = createAnthropicCompatibleProvider({
                  ...common,
                  configuration: command.configuration,
                });
                break;
              case "create-azure-foundry-provider":
                instance = createAzureFoundryProvider({
                  ...common,
                  configuration: command.configuration,
                });
                break;
              case "create-amazon-bedrock-provider":
                instance = createAmazonBedrockProvider({
                  ...common,
                  configuration: command.configuration,
                });
                break;
              case "create-openai-image-provider":
                instance = createOpenAiImageProvider({
                  ...common,
                  configuration: command.configuration,
                });
                break;
              case "create-gemini-native-image-provider":
                instance = createGeminiImageProvider({
                  ...common,
                  configuration: command.configuration,
                });
                break;
              case "create-bfl-image-provider":
                instance = createBflImageProvider({
                  ...common,
                  configuration: command.configuration,
                });
                break;
              case "create-ideogram-image-provider":
                instance = createIdeogramImageProvider({
                  ...common,
                  configuration: command.configuration,
                });
                break;
              case "create-gemini-video-provider":
                instance = createGeminiVideoProvider({
                  ...common,
                  configuration: command.configuration,
                });
                break;
              case "create-runway-video-provider":
                instance = createRunwayVideoProvider({
                  ...common,
                  configuration: command.configuration,
                });
                break;
              case "create-fal-video-provider":
                instance = createFalVideoProvider({
                  ...common,
                  configuration: command.configuration,
                });
                break;
              case "create-outside-harness-endpoint-provider":
                // Always created off; the command carries no switch.
                instance = createOutsideHarnessEndpointProvider({
                  id: common.id,
                  displayName: common.displayName,
                  existingInstances: common.existingInstances,
                  expectedVersion: common.expectedVersion,
                  createdAt: common.createdAt,
                  configuration: command.configuration,
                });
                break;
              case "create-outside-image-provider":
                this.#assertOutsideImageModelsDeclared(command.configuration);
                // Always created off; the command carries no switch.
                instance = createOutsideImageProvider({
                  id: common.id,
                  displayName: common.displayName,
                  existingInstances: common.existingInstances,
                  expectedVersion: common.expectedVersion,
                  createdAt: common.createdAt,
                  configuration: command.configuration,
                });
                break;
              case "create-outside-video-provider":
                this.#assertOutsideVideoModelsDeclared(command.configuration);
                // Always created off; the command carries no switch.
                instance = createOutsideVideoProvider({
                  id: common.id,
                  displayName: common.displayName,
                  existingInstances: common.existingInstances,
                  expectedVersion: common.expectedVersion,
                  createdAt: common.createdAt,
                  configuration: command.configuration,
                });
                break;
              default:
                // Every other create command left is an ACP agent's.
                instance = createAcpAgentProvider({
                  ...common,
                  configuration: command.configuration,
                });
                break;
            }
            this.#assertDriverPluginEffective(instance);
            if (
              isAcpAgentInstance(instance) &&
              isIsolatedAcpAuthentication(instance.configuration.authentication)
            )
              await this.#prepareSeparateAccount(instance);
            this.#appendInstance(
              command.expectedVersion,
              "provider.instance-created@1",
              instance,
              actor,
            );
            const authoritative = this.#authoritativeInstance(instance);
            this.#publishSelectedAuthenticationObservation(authoritative);
            return decodeProviderRegistryCommandResult({
              kind: "provider-created",
              instance: this.#forSettings(authoritative),
            });
          }

          if (current === undefined) throw this.#invalid("Provider instance was not found.");
          this.#assertVersion(current.version, command.expectedVersion);
          const updatedAt = decodeTimestamp(this.#clock());
          if (command.kind === "remove-provider") {
            this.#refuseVacatingImplicitClaudeOwner(instances, current);
            this.#refuseVacatingImplicitCodexOwner(instances, current);
            const removed = removeProvider(current, {
              activeSessionCount: this.#runtime.activeSessionCount(current.id),
              updatedAt,
            });
            // An organization sign-in's grant lives in the broker under a
            // reference only this instance names; removing the instance
            // without it would leave a live refresh token nobody can sign out.
            // It is forgotten only once the removal is allowed, so a removal
            // refused for active sessions keeps the sign-in.
            if (
              ((current.driverKind === "azure-foundry" ||
                current.driverKind === "openai-compatible" ||
                current.driverKind === "anthropic-compatible") &&
                current.configuration.authentication === "directory-oauth") ||
              current.driverKind === "amazon-bedrock"
            ) {
              await this.#forgetCredentialForOldEndpoint(current.id);
            }
            await this.#runtime.invalidateRuntime(current.id);
            this.#persistence.journal.append({
              aggregate: { aggregateType: "provider-instance", aggregateId: current.id },
              expectedVersion: command.expectedVersion,
              events: [
                this.#pendingEvent(
                  "provider.instance-removed@1",
                  {
                    instanceId: current.id,
                    version: removed.version,
                  },
                  actor,
                ),
              ],
            });
            stopAccountSignInForInstance(current.id);
            if (this.#persistence.readProviderInstance(current.id) !== undefined) {
              throw this.#unavailable();
            }
            if (current.driverKind === "claude") {
              await this.#clearResumeIdentities?.(current.id);
            }
            if (isAddedAcpAgentInstance(current)) {
              // What the install step put in Octant's managed folder goes with
              // the agent; a local command is the person's and stays.
              await this.#acpAgentInstall?.remove(current.id).catch(() => undefined);
            }
            this.#invalidateCatalog(current.id, { kind: "all" }, "provider removed", updatedAt);
            this.#clearRuntimeUsageLimits?.(current.id);
            return decodeProviderRegistryCommandResult({
              kind: "provider-removed",
              instanceId: current.id,
              version: removed.version,
            });
          }

          if (command.kind === "set-provider-model-context-window") {
            return decodeProviderRegistryCommandResult({
              kind: "provider-model-updated",
              snapshot: this.#updateCatalogModel(
                current.id,
                command.modelId,
                updatedAt,
                ({ contextWindowOverride: _cleared, ...model }) =>
                  command.contextWindow === undefined
                    ? model
                    : { ...model, contextWindowOverride: command.contextWindow },
              ),
            });
          }

          if (command.kind === "set-provider-model-data-tags") {
            if (this.#persistence.readProviderCatalog === undefined) {
              throw this.#unavailable();
            }
            const catalog = this.#persistence.readProviderCatalog(current.id);
            if (catalog === undefined) throw this.#invalid("Provider model catalog was not found.");
            const model = catalog.models.find(
              (candidate) => String(candidate.id) === String(command.modelId),
            );
            if (model === undefined) throw this.#invalid("Provider model was not found.");
            const snapshot = decodeProviderCatalogSnapshot({
              ...catalog,
              version: (catalog.version + 1) as typeof catalog.version,
              models: catalog.models.map((candidate) =>
                String(candidate.id) === String(command.modelId)
                  ? setProviderModelDataTags(candidate, command.dataTags)
                  : candidate,
              ),
              updatedAt,
            });
            this.#persistence.journal.append({
              aggregate: { aggregateType: "provider-catalog", aggregateId: current.id },
              expectedVersion: catalog.version,
              events: [this.#pendingEvent("provider.catalog-updated@1", { snapshot }, actor)],
            });
            const authoritative = this.#persistence.readProviderCatalog(current.id);
            if (authoritative?.version !== snapshot.version) throw this.#unavailable();
            return decodeProviderRegistryCommandResult({
              kind: "provider-model-tags-updated",
              snapshot: authoritative,
            });
          }

          let instance: ProviderInstance;
          let eventName: string;
          // An accent is how Octant draws an account. A change to it alone
          // leaves the running process, its readiness, and its models as they are.
          let keepsRuntime = false;
          if (command.kind === "set-provider-data-tags") {
            instance = setProviderDataTags(current, command.dataTags, updatedAt);
            eventName = "provider.instance-data-tags-changed@1";
          } else if (command.kind === "set-claude-artifact-delivery") {
            if (current.driverKind !== "claude") {
              throw this.#unsupported("Only a Claude account delivers documents as artifacts.");
            }
            instance = setClaudeArtifactDelivery(current, { enabled: command.enabled, updatedAt });
            // The process, its sign-in, and its models stay as they are: the
            // driver reads this setting at each launch (one per turn) and
            // again at every Artifact call, so turning it off refuses a
            // publish at once and the next turn launches with every guard.
            keepsRuntime = true;
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "set-claude-code-mode") {
            if (current.driverKind !== "claude") {
              throw this.#unsupported("Only a Claude account supports Code Mode.");
            }
            instance = setClaudeCodeMode(current, { enabled: command.enabled, updatedAt });
            // The process, its sign-in, and its models stay as they are: the
            // driver reads this switch on each launch, so the next turn opens
            // with the updated Code Mode setting.
            keepsRuntime = true;
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "set-provider-native-setup") {
            if (!isKeyProviderDriverKind(current.driverKind)) {
              throw this.#unsupported(
                "Only a Claude Code, Codex, OpenCode, or ACP agent account runs as itself.",
              );
            }
            instance = setProviderNativeSetup(current, { enabled: command.enabled, updatedAt });
            // The host resolves the switch again for every session it starts
            // or resumes, so a running process, its sign-in, and its models
            // stay as they are; the next turn starts with the new setup.
            keepsRuntime = true;
            eventName = "provider.instance-native-setup-changed@1";
          } else if (command.kind === "set-provider-own-memory") {
            if (current.driverKind !== "claude" && current.driverKind !== "codex") {
              throw this.#unsupported(
                "Only a Claude Code or Codex account has a memory of its own to turn on.",
              );
            }
            instance = setProviderOwnMemory(current, { enabled: command.enabled, updatedAt });
            // Each driver reads the switch when it launches a process, so a
            // running one, its sign-in, and its models stay as they are.
            keepsRuntime = true;
            eventName = "provider.instance-own-memory-changed@1";
          } else if (command.kind === "rename-provider") {
            instance = renameProvider(current, {
              displayName: command.displayName,
              existingInstances: instances,
              updatedAt,
            });
            eventName = "provider.instance-renamed@1";
          } else if (command.kind === "change-provider-binary") {
            if (current.driverKind !== "opencode" && current.driverKind !== "codex") {
              throw this.#unsupported("This provider does not use a CLI binary.");
            }
            if (this.#runtime.activeSessionCount(current.id) !== 0) {
              throw this.#invalid("Stop active sessions before changing this provider runtime.");
            }
            instance = changeProviderBinary(current, {
              binaryPath: command.binaryPath,
              activeSessionCount: 0,
              updatedAt,
            });
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-binary-changed@1";
          } else if (command.kind === "change-openai-compatible-configuration") {
            if (current.driverKind !== "openai-compatible") {
              throw this.#unsupported("This provider does not use HTTP configuration.");
            }
            instance = changeOpenAiCompatibleConfiguration(
              current,
              command.configuration,
              updatedAt,
            );
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "change-anthropic-compatible-configuration") {
            if (current.driverKind !== "anthropic-compatible") {
              throw this.#unsupported("This provider does not use HTTP configuration.");
            }
            instance = changeAnthropicCompatibleConfiguration(
              current,
              command.configuration,
              updatedAt,
            );
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "change-azure-foundry-configuration") {
            if (current.driverKind !== "azure-foundry") {
              throw this.#unsupported("This provider does not use Azure AI Foundry configuration.");
            }
            instance = changeAzureFoundryConfiguration(current, command.configuration, updatedAt);
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "change-amazon-bedrock-configuration") {
            if (current.driverKind !== "amazon-bedrock") {
              throw this.#unsupported("This provider does not use Amazon Bedrock configuration.");
            }
            instance = changeAmazonBedrockConfiguration(current, command.configuration, updatedAt);
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "change-openai-image-configuration") {
            if (current.driverKind !== "openai-image") {
              throw this.#unsupported("This provider does not use OpenAI image configuration.");
            }
            instance = changeOpenAiImageConfiguration(current, command.configuration, updatedAt);
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "change-gemini-native-image-configuration") {
            if (current.driverKind !== "gemini-native-image") {
              throw this.#unsupported("This provider does not use Gemini image configuration.");
            }
            instance = changeGeminiImageConfiguration(current, command.configuration, updatedAt);
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "change-bfl-image-configuration") {
            if (current.driverKind !== "bfl-image") {
              throw this.#unsupported("This provider does not use BFL image configuration.");
            }
            instance = changeBflImageConfiguration(current, command.configuration, updatedAt);
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "change-ideogram-image-configuration") {
            if (current.driverKind !== "ideogram-image") {
              throw this.#unsupported("This provider does not use Ideogram image configuration.");
            }
            instance = changeIdeogramImageConfiguration(current, command.configuration, updatedAt);
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "change-gemini-video-configuration") {
            if (current.driverKind !== "gemini-video") {
              throw this.#unsupported("This provider does not use Gemini video configuration.");
            }
            instance = changeGeminiVideoConfiguration(current, command.configuration, updatedAt);
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "change-runway-video-configuration") {
            if (current.driverKind !== "runway-video") {
              throw this.#unsupported("This provider does not use Runway video configuration.");
            }
            instance = changeRunwayVideoConfiguration(current, command.configuration, updatedAt);
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "change-fal-video-configuration") {
            if (current.driverKind !== "fal-video") {
              throw this.#unsupported("This provider does not use fal video configuration.");
            }
            instance = changeFalVideoConfiguration(current, command.configuration, updatedAt);
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "change-claude-configuration") {
            if (current.driverKind !== "claude") {
              throw this.#unsupported("This provider does not use Claude configuration.");
            }
            const requestedConfiguration =
              command.kind === "change-claude-configuration" &&
              command.reassignAccountDirectory === true
                ? {
                    ...command.configuration,
                    configDirectory: assignedClaudeAccountConfigDirectory(homedir(), current.id),
                  }
                : command.configuration;
            this.#refuseUnassignedClaudeDirectory(
              requestedConfiguration.configDirectory,
              current.id,
              current.configuration.configDirectory,
            );
            const configuration = this.#assignedClaudeConfigurationForChange(
              instances,
              current,
              requestedConfiguration,
            );
            instance = changeClaudeConfiguration(current, {
              configuration,
              activeSessionCount: this.#runtime.activeSessionCount(current.id),
              updatedAt,
            });
            this.#refuseVacatingImplicitClaudeOwner(instances, current, instance);
            const hostEnvironment = await snapshotClaudeHostEnvironment();
            const hostConfigDirectory = hostClaudeConfigDirectory(hostEnvironment);
            const hostSecureDirectory = hostClaudeSecureStorageDirectory(hostEnvironment);
            this.#refuseTakenClaudeAccountDirectories(
              this.#persistence.readProviderInstances(),
              instance,
              hostConfigDirectory,
              hostSecureDirectory,
              current.id,
            );
            keepsRuntime = claudeChangeKeepsRuntime(current.configuration, instance.configuration);
            if (!keepsRuntime) await this.#runtime.invalidateRuntime(current.id);
            // Recheck after the await. Create/change on another instance can
            // claim the same directory while this runtime is invalidated.
            this.#refuseTakenClaudeAccountDirectories(
              this.#persistence.readProviderInstances(),
              instance,
              hostConfigDirectory,
              hostSecureDirectory,
              current.id,
            );
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "change-codex-configuration") {
            if (current.driverKind !== "codex") {
              throw this.#unsupported("This provider does not use Codex configuration.");
            }
            const requestedConfiguration =
              command.reassignAccountDirectory === true
                ? {
                    ...command.configuration,
                    codexHome: assignedCodexHome(homedir(), current.id),
                  }
                : command.configuration;
            this.#refuseUnassignedCodexHome(
              requestedConfiguration.codexHome,
              current.id,
              current.configuration.codexHome,
            );
            const configuration = this.#assignedCodexConfigurationForChange(
              instances,
              current,
              requestedConfiguration,
            );
            instance = changeCodexConfiguration(current, {
              configuration,
              activeSessionCount: this.#runtime.activeSessionCount(current.id),
              updatedAt,
            });
            this.#refuseVacatingImplicitCodexOwner(instances, current, instance);
            this.#refuseTakenCodexHomes(
              this.#persistence.readProviderInstances(),
              instance,
              current.id,
            );
            keepsRuntime = codexChangeKeepsRuntime(current.configuration, instance.configuration);
            if (!keepsRuntime) await this.#runtime.invalidateRuntime(current.id);
            this.#refuseTakenCodexHomes(
              this.#persistence.readProviderInstances(),
              instance,
              current.id,
            );
            if (instance.driverKind === "codex" && instance.configuration.codexHome !== undefined) {
              await this.#ensureCodexAccountHome(instance.configuration.codexHome);
            }
            eventName = "provider.instance-configuration-changed@1";
          } else if (isChangeAcpAgentConfigurationCommand(command)) {
            if (
              !isAcpAgentInstance(current) ||
              current.configuration.kind !== command.configuration.kind
            ) {
              throw this.#unsupported("This provider does not use that ACP agent configuration.");
            }
            instance = changeAcpAgentConfiguration(
              current,
              command.configuration,
              updatedAt,
              this.#runtime.activeSessionCount(current.id),
            );
            if (isIsolatedAcpAuthentication(instance.configuration.authentication))
              await this.#prepareSeparateAccount(instance);
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "change-pi-configuration") {
            if (current.driverKind !== "pi") {
              throw this.#unsupported("This provider does not use Pi configuration.");
            }
            instance = changePiConfiguration(
              current,
              command.configuration,
              updatedAt,
              this.#runtime.activeSessionCount(current.id),
            );
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "change-oh-my-pi-configuration") {
            if (current.driverKind !== "oh-my-pi") {
              throw this.#unsupported("This provider does not use Oh My Pi configuration.");
            }
            instance = changeOhMyPiConfiguration(
              current,
              command.configuration,
              updatedAt,
              this.#runtime.activeSessionCount(current.id),
            );
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "change-ollama-configuration") {
            if (current.driverKind !== "ollama") {
              throw this.#unsupported("This provider does not use Ollama configuration.");
            }
            instance = changeOllamaConfiguration(
              current,
              command.configuration,
              updatedAt,
              this.#runtime.activeSessionCount(current.id),
            );
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "change-outside-harness-endpoint-configuration") {
            if (current.driverKind !== "outside-harness-endpoint") {
              throw this.#unsupported("This provider is not from an outside driver.");
            }
            // The driver it binds is not part of this change, and nothing here
            // asks whether that driver is admitted: reconfiguring starts, trusts,
            // and enables nothing, and a driver that is not admitted still
            // starts no process.
            instance = changeOutsideHarnessEndpointConfiguration(
              current,
              command.configuration,
              updatedAt,
              this.#runtime.activeSessionCount(current.id),
            );
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "change-outside-image-configuration") {
            if (current.driverKind !== "outside-image") {
              throw this.#unsupported("This provider is not from an outside image driver.");
            }
            // As for a harness endpoint, reconfiguring starts, trusts, and
            // enables nothing; the listed models must still be declared.
            this.#assertOutsideImageModelsDeclared(command.configuration);
            instance = changeOutsideImageConfiguration(current, command.configuration, updatedAt);
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "change-outside-video-configuration") {
            if (current.driverKind !== "outside-video") {
              throw this.#unsupported("This provider is not from an outside video driver.");
            }
            this.#assertOutsideVideoModelsDeclared(command.configuration);
            instance = changeOutsideVideoConfiguration(current, command.configuration, updatedAt);
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "install-acp-agent") {
            if (!isAddedAcpAgentInstance(current)) {
              throw this.#unsupported("Only an added ACP agent is installed this way.");
            }
            if (this.#runtime.activeSessionCount(current.id) !== 0) {
              throw this.#invalid("Stop active sessions before reinstalling this agent.");
            }
            const installed = await this.#installAcpAgent(current);
            if (installed.status === "refused") {
              throw new ProviderServiceError({
                category:
                  installed.reason === "checksum-mismatch" ||
                  installed.reason === "not-https" ||
                  installed.reason === "unsafe-archive"
                    ? "unauthorized"
                    : installed.reason === "executable-missing" ||
                        installed.reason === "not-listed" ||
                        installed.reason === "fetches-off"
                      ? "invalid-configuration"
                      : "unavailable",
                message: installed.message,
              });
            }
            instance = installAddedAcpAgent(
              current,
              {
                executable: installed.executable,
                integrity: installed.integrity,
                ...(installed.hasInstallScripts === undefined
                  ? {}
                  : { hasInstallScripts: installed.hasInstallScripts }),
              },
              updatedAt,
            );
            await this.#runtime.invalidateRuntime(current.id);
            eventName = "provider.instance-configuration-changed@1";
          } else if (command.kind === "set-acp-agent-trust") {
            if (!isAddedAcpAgentInstance(current)) {
              throw this.#unsupported("Only an added ACP agent is trusted this way.");
            }
            // Validate trust preconditions (installed) before claiming runtime or running scripts.
            let next = setAddedAcpAgentTrust(current, command.trusted, updatedAt);
            // Reserve runtime quiescence and close idle runtimes BEFORE running
            // deferred install scripts so active sessions refuse Trust before any
            // script mutates the installation and no session can start mid-script.
            const claimKey = `acp-agent-trust:${current.id}`;
            this.#runtime.claimExecutableUpdate(claimKey, [current.id], {
              activeSessionMessage: "Stop active sessions before changing trust for this agent.",
              busyMessage: "Wait for this agent's Trust step to finish before starting a session.",
            });
            releaseAcpTrustClaim = () => this.#runtime.releaseExecutableUpdate(claimKey);
            await this.#runtime.invalidateRuntime(current.id);
            if (command.trusted && this.#acpAgentInstall?.runInstallScripts !== undefined) {
              const scripts = await this.#acpAgentInstall.runInstallScripts(current);
              if (scripts.status === "completed") {
                this.#appendAcpAgentInstallScriptsRun(current, scripts, actor);
                next = setAddedAcpAgentTrust(current, true, updatedAt, {
                  installScriptsCompleted: true,
                });
              } else if (scripts.status === "failed") {
                this.#appendAcpAgentInstallScriptsRun(current, scripts, actor);
                throw new ProviderServiceError({
                  category:
                    scripts.reason === "invalid-install-folder"
                      ? "invalid-configuration"
                      : "unavailable",
                  message: scripts.message,
                });
              }
            }
            instance = next;
            eventName = "provider.instance-configuration-changed@1";
          } else {
            if (command.kind === "set-provider-enabled" && command.enabled) {
              const limited = isAddedAcpAgentInstance(current)
                ? addedAcpAgentLimitedProfile(current.configuration.source)
                : undefined;
              if (limited !== undefined)
                throw this.#invalid(addedAcpAgentLimitedProfileRefusal(limited));
              const refusal = isAddedAcpAgentInstance(current)
                ? acpAgentEnableRefusal(addedAcpAgentSteps(current))
                : undefined;
              if (refusal !== undefined) {
                throw this.#invalid(
                  refusal === "not-installed"
                    ? "Install this agent before turning it on."
                    : "Trust this agent before turning it on.",
                );
              }
            }
            const withheldReason =
              command.kind === "set-provider-enabled" && command.enabled
                ? bundledProviderDriverWithheldReason(current.driverKind)
                : undefined;
            if (withheldReason !== undefined) throw this.#unsupported(withheldReason);
            if (
              command.kind === "set-provider-enabled" &&
              command.enabled &&
              !this.#isProviderExecutableAvailable(current)
            ) {
              throw this.#invalid(
                "This provider CLI is not available on this host. Run discovery again or update its binary path before enabling it.",
              );
            }
            instance = setProviderEnabled(current, { enabled: command.enabled, updatedAt });
            if (!instance.enabled && this.#runtime.activeSessionCount(instance.id) === 0) {
              await this.#runtime.invalidateRuntime(instance.id);
            }
            eventName = "provider.instance-enabled-changed@1";
          }
          if (credentialBinding(current) !== credentialBinding(instance)) {
            await this.#forgetCredentialForOldEndpoint(current.id);
          }
          this.#appendInstance(command.expectedVersion, eventName, instance, actor);
          const authoritative = this.#authoritativeInstance(instance);
          if (
            command.kind === "set-claude-artifact-delivery" &&
            authoritative.driverKind === "claude"
          ) {
            this.#reportClaudeArtifactsSetting(
              authoritative.id,
              authoritative.configuration.authentication,
              authoritative.configuration.artifactDelivery === true,
            );
          }
          if (
            !keepsRuntime &&
            eventName !== "provider.instance-renamed@1" &&
            eventName !== "provider.instance-data-tags-changed@1"
          ) {
            this.#invalidateCatalog(
              instance.id,
              describeProviderConfigurationChange(current, instance),
              "provider configuration changed",
              updatedAt,
            );
            this.#clearRuntimeUsageLimits?.(instance.id);
          }
          if (
            !keepsRuntime &&
            (command.kind === "change-claude-configuration" ||
              (isChangeAcpAgentConfigurationCommand(command) &&
                command.configuration.authentication !== undefined))
          ) {
            this.#publishSelectedAuthenticationObservation(authoritative);
          }
          if (command.kind === "set-provider-enabled" && instance.enabled) {
            this.#runtime.clearObservedState(instance.id);
          }
          return decodeProviderRegistryCommandResult({
            kind: "provider-updated",
            instance: this.#forSettings(authoritative),
          });
        } finally {
          releaseAcpTrustClaim?.();
          releaseClaudeClaim?.();
          releaseCodexClaim?.();
        }
      });
      this.reconcileConfiguredProviders();
      return result;
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  async probe(
    _authenticatedWindowId: WindowId,
    input: unknown,
    options?: { readonly fresh?: boolean },
  ): Promise<ProviderProbeResult> {
    let instanceId: ProviderInstanceId;
    try {
      instanceId = decodeProviderInstanceId(input);
    } catch {
      throw this.#invalid("Provider instance ID is invalid.");
    }
    return this.#probeConfiguredInstance(instanceId, options?.fresh === true);
  }

  /**
   * Probes of one provider run one at a time, so every caller that asked while
   * a slow endpoint was being checked used to wait for its own full round
   * trip behind the rest: the web client's first check, the check after
   * adding a provider, and a person's own click took 22, 39 and 67 seconds in
   * turn on one slow Azure listing. A probe asked for while one is already
   * running joins it, unless another operation (an enable or a configuration
   * change) queued after it: that one must be checked afresh. A key change
   * is written outside that queue, so its caller asks for a fresh probe: a
   * running one may have read the key store before the change.
   */
  #probeConfiguredInstance(
    instanceId: ProviderInstanceId,
    fresh = false,
  ): Promise<ProviderProbeResult> {
    const running = this.#probesInFlight.get(instanceId);
    if (
      !fresh &&
      running !== undefined &&
      this.#instanceOperationTails.get(instanceId) === running.tail
    ) {
      return running.result;
    }
    const result = this.#queueProbe(instanceId);
    const tail = this.#instanceOperationTails.get(instanceId);
    if (tail === undefined) return result;
    const entry = { result, tail };
    this.#probesInFlight.set(instanceId, entry);
    const forget = () => {
      if (this.#probesInFlight.get(instanceId) === entry) this.#probesInFlight.delete(instanceId);
    };
    result.then(forget, forget);
    return result;
  }

  #queueProbe(instanceId: ProviderInstanceId): Promise<ProviderProbeResult> {
    return this.#withInstanceOperation(instanceId, async () => {
      try {
        this.#assertReady();
        const instance = this.#persistence.readProviderInstance(instanceId);
        if (instance === undefined) {
          // Clear any stale observation for a missing provider.
          this.#runtime.clearObservedState(instanceId);
          this.#clearRuntimeUsageLimits?.(instanceId);
          throw this.#invalid("Provider instance was not found.");
        }
        if (!instance.enabled) {
          // Clear any stale observation for a disabled provider.
          this.#runtime.clearObservedState(instanceId);
          this.#clearRuntimeUsageLimits?.(instanceId);
          throw this.#invalid("Enable this provider before probing it.");
        }
        if (!this.#isInstanceDriverAvailable(instance)) {
          // Keep the block visible rather than leaving the instance unobserved.
          this.#runtime.setObservedState(
            driverNotAdmittedObservation(
              instanceId,
              decodeTimestamp(this.#clock()),
              instance.driverKind,
            ),
          );
          this.#clearRuntimeUsageLimits?.(instanceId);
          throw this.#unsupported(
            bundledProviderDriverWithheldReason(instance.driverKind) ??
              "This provider driver is not available.",
          );
        }
        if (isOutsideDriverProviderInstance(instance) && isOutsideDriverQuarantined(instance)) {
          // Decided from the journal before the driver is asked to start.
          this.#runtime.setObservedState(
            outsideDriverQuarantinedObservation(instanceId, decodeTimestamp(this.#clock())),
          );
          this.#clearRuntimeUsageLimits?.(instanceId);
          throw new ProviderServiceError({
            category: "unavailable",
            message: OUTSIDE_DRIVER_QUARANTINED_MESSAGE,
          });
        }
        if (isMediaProfileDriverKind(instance.driverKind)) {
          // Image profiles are generation endpoints with a stored credential,
          // not runtimes to probe — the chat-model driver cannot be built for
          // them and would only ever report "incompatible".
          this.#runtime.clearObservedState(instanceId);
          this.#clearRuntimeUsageLimits?.(instanceId);
          throw this.#unsupported("Image and video profiles have no runtime to probe.");
        }
        if (this.#claudeAccountNeedsOwnConfigDirectory(instance)) {
          this.#runtime.clearObservedState(instanceId);
          this.#clearRuntimeUsageLimits?.(instanceId);
          throw this.#invalid("This Claude account needs its own config directory.");
        }
        // Do NOT clear the runtime observed state for a valid enabled probe:
        // the web client already clears its local snapshot for the "checking"
        // UI state, and clearing the server runtime state would race with
        // Chat's #prepareTurnExecution probe (which calls driver.probe()
        // directly, outside this serialization queue) and erase
        // verifiedToolModelIds mid-verification. The driver probe overwrites
        // the runtime state naturally on success, and the failed-probe path
        // below sets a failed observation on error.
        const result = decodeProviderProbeResult(await this.#probeProvider(instance));
        if (result.instanceId !== instance.id) {
          throw { category: "protocol", message: "Provider returned an invalid probe result." };
        }
        // Order the observed models so configured deployments (manual IDs)
        // appear first in the configured order. The web defaults Chat/Code
        // selection to models[0], so a discovered-first catalog would select a
        // non-deployment id for Azure AI Foundry until a bootstrap reload
        // reorders it from the persisted manualModelOrder.
        const manualModelOrder =
          instance.configuration.kind === "openai-compatible-http" ||
          instance.configuration.kind === "anthropic-compatible-http" ||
          instance.configuration.kind === "azure-foundry-openai-http" ||
          instance.configuration.kind === "amazon-bedrock-converse-http"
            ? instance.configuration.manualModelIds
            : result.models.filter(({ source }) => source === "manual").map(({ id }) => id);
        const orderedResult =
          manualModelOrder.length === 0
            ? result
            : {
                ...result,
                models: orderProviderModels(result.models, manualModelOrder),
              };
        const taggedCatalog = this.#persistence.readProviderCatalog?.(instanceId);
        const observed = this.#runtime.setObservedState(
          taggedCatalog === undefined
            ? orderedResult
            : {
                ...orderedResult,
                models: orderedResult.models.map((model) => {
                  const tagged = taggedCatalog.models.find(
                    (candidate) => String(candidate.id) === String(model.id),
                  );
                  return tagged?.dataTags === undefined
                    ? model
                    : { ...model, dataTags: tagged.dataTags };
                }),
              },
        );
        // A person's window override and what the endpoint taught about a
        // window live in the catalogue, which outlives the in-memory
        // observation a restart clears.
        if (taggedCatalog !== undefined) {
          this.#runtime.setObservedState({
            ...observed,
            models: carryModelContextWindowFacts(observed.models, taggedCatalog.models),
          });
        }
        // The registry keeps the host's Verify tools record and ignores any
        // the driver's probe claims. After a restart that record is empty, so
        // the one the catalogue saved is restored, unless a configuration
        // change invalidated it: its models may now name a different endpoint.
        const persistedVerified =
          taggedCatalog?.invalidated === false ? taggedCatalog.verifiedToolModelIds : undefined;
        if (persistedVerified !== undefined && persistedVerified.length > 0) {
          this.#runtime.setVerifiedToolModels(
            instanceId,
            withModelIds(observed.verifiedToolModelIds ?? [], persistedVerified),
          );
        }
        const withFacts = this.#runtime.observedState(instanceId) ?? observed;
        this.#persistCatalog(withFacts);
        return this.#reportedRuntime(instance.driverKind, withFacts);
      } catch (error) {
        let reportedError: unknown = error;
        if (!(error instanceof ProviderServiceError)) {
          const current = this.#persistence.readProviderInstance(instanceId);
          const failure = providerFailureOfError(error);
          if (
            current !== undefined &&
            isAddedAcpAgentInstance(current) &&
            !current.configuration.trusted &&
            failure?.category !== "unauthenticated" &&
            (failure?.message === ACP_PACKAGE_NEEDS_INSTALL_SCRIPT_MESSAGE ||
              (await this.#hasPendingAcpAgentInstallScripts(current)))
          ) {
            reportedError = {
              category: "unavailable" as const,
              message: ACP_PACKAGE_NEEDS_INSTALL_SCRIPT_MESSAGE,
            };
          }
        }
        const failedObservation = this.#failedProbeObservation(instanceId, reportedError);
        if (failedObservation !== undefined) this.#runtime.setObservedState(failedObservation);
        throw this.#mapFailure(reportedError);
      }
    });
  }

  /**
   * Runs Verify tools for a model the first time it is used, with nobody
   * asking. It is the same host-run check the button starts and writes the
   * same record, so it is a capability probe and never a grant: a model that
   * does not call the test tool, or a run that fails, leaves the model exactly
   * as unverified as before. It never throws, so the use that triggered it
   * goes on without tools. Uses that arrive together share one request.
   *
   * A model that answered without calling the tool is not asked again until
   * its endpoint's configuration changes, the host restarts, or a person
   * presses Verify tools: asking on every use would bill a request per turn
   * for an answer that does not change. A run that did not finish is tried
   * again at the next use. Callers call this once where a turn starts, so one
   * turn sends at most one check.
   *
   * The request is not counted against spend ceilings, as the button's is
   * not: a ceiling's window sums recorded turn usage, and this request
   * belongs to no turn.
   */
  verifyModelToolsOnFirstUse(
    instanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ): Promise<void> {
    const key = `${String(instanceId)}\n${String(modelId)}`;
    const running = this.#firstUseToolChecksInFlight.get(key);
    if (running !== undefined) return running;
    const check = this.#checkToolsOnFirstUse(instanceId, modelId)
      .catch(() => undefined)
      .finally(() => {
        this.#firstUseToolChecksInFlight.delete(key);
      });
    this.#firstUseToolChecksInFlight.set(key, check);
    return check;
  }

  async #checkToolsOnFirstUse(
    instanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ): Promise<void> {
    const instance = this.#persistence.readProviderInstance(instanceId);
    if (
      instance === undefined ||
      !instance.enabled ||
      !isNativeHarnessDriverKind(instance.driverKind)
    ) {
      return;
    }
    const verified = this.#runtime
      .observedState(instanceId)
      ?.verifiedToolModelIds?.some((id) => String(id) === String(modelId));
    if (verified === true) return;
    if (this.#toolChecks.get(String(instanceId))?.get(String(modelId))?.outcome === "unsupported") {
      return;
    }
    await this.#verifyModelTools(instanceId, modelId);
  }

  verifyModelTools(
    _authenticatedWindowId: WindowId,
    instanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ): Promise<"supported" | "unsupported"> {
    return this.#verifyModelTools(instanceId, modelId);
  }

  /** What a reported runtime says of the Verify tools runs that left a model without tools. */
  #noteToolCheck(
    instanceId: ProviderInstanceId,
    modelId: ProviderModelId,
    left: Pick<ProviderModelToolCheck, "outcome" | "message"> | undefined,
  ): void {
    const checks = this.#toolChecks.get(String(instanceId)) ?? new Map();
    if (left === undefined) checks.delete(String(modelId));
    else {
      checks.set(
        String(modelId),
        decodeProviderModelToolCheck({
          modelId,
          outcome: left.outcome,
          message: left.message.trim().slice(0, 1024),
          checkedAt: this.#clock(),
        }),
      );
    }
    if (checks.size === 0) this.#toolChecks.delete(String(instanceId));
    else this.#toolChecks.set(String(instanceId), checks);
  }

  #reportedRuntime(
    driverKind: ProviderDriverKind,
    observed: ProviderObservedState,
  ): ProviderObservedState {
    const reported = withRuntimeIntegration(driverKind, observed);
    const checks = this.#toolChecks.get(String(observed.instanceId));
    return checks === undefined ? reported : { ...reported, toolChecks: [...checks.values()] };
  }

  async #verifyModelTools(
    instanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ): Promise<"supported" | "unsupported"> {
    return this.#withInstanceOperation(instanceId, async () => {
      this.#assertReady();
      const instance = this.#persistence.readProviderInstance(instanceId);
      if (instance === undefined) throw this.#invalid("Provider instance was not found.");
      // Only the endpoints Octant drives itself can prove a tool turn: the
      // verification is one request through the same sender a harness turn
      // uses. Other runtimes bring their own tools and have nothing to prove.
      if (!isNativeHarnessDriverKind(instance.driverKind)) {
        throw this.#invalid(
          "Tool verification is only available for OpenAI-compatible, Anthropic-compatible, Azure AI Foundry, Amazon Bedrock, and Ollama providers.",
        );
      }
      if (!instance.enabled) throw this.#invalid("Enable this provider before verifying tools.");
      this.#assertDriverPluginEffective(instance);
      // Run Check connection first so the verification has an observed state
      // to update. Without it the server would return success but silently
      // discard the verification since there is no runtime observation to
      // store it in.
      const observed = this.#runtime.observedState(instanceId);
      if (observed === undefined) {
        throw this.#invalid("Run Check connection for this provider before verifying tools.");
      }
      // Validate the target modelId so an authenticated renderer cannot probe
      // and record an arbitrary model as verified; the Settings UI only
      // exposes known ids, but this handler is the authority boundary. An
      // Azure AI Foundry profile runs only its configured deployments (its
      // catalogue lists base models that are not deployments); the other
      // endpoint profiles also run any model the endpoint reported.
      const configuredIds =
        instance.configuration.kind === "openai-compatible-http" ||
        instance.configuration.kind === "anthropic-compatible-http" ||
        instance.configuration.kind === "azure-foundry-openai-http" ||
        instance.configuration.kind === "amazon-bedrock-converse-http"
          ? instance.configuration.manualModelIds.map((id) => String(id))
          : [];
      // An outside instance offers only the models the person listed that its
      // last check also reported, which is what its observation holds.
      const knownIds =
        instance.driverKind === "azure-foundry" || instance.driverKind === "amazon-bedrock"
          ? configuredIds
          : instance.driverKind === "outside-harness-endpoint"
            ? observed.models
                .map((model) => String(model.id))
                .filter((id) =>
                  instance.configuration.modelIds.some((listed) => String(listed) === id),
                )
            : [...configuredIds, ...observed.models.map((model) => String(model.id))];
      if (!knownIds.includes(String(modelId))) {
        throw this.#invalid(
          instance.driverKind === "azure-foundry"
            ? "Azure AI Foundry tool verification is only available for configured deployment IDs."
            : instance.driverKind === "amazon-bedrock"
              ? "Amazon Bedrock tool verification is only available for the endpoint's configured models."
              : "Tool verification is only available for models this provider lists.",
        );
      }
      if (this.#driverProvider === undefined) throw this.#unavailable();
      const driver = this.#driverProvider(instance);
      if (driver.verifyToolCapability === undefined) throw this.#unavailable();
      try {
        // Unwrapped, so the endpoint's own refusal (401, 429, a protocol it
        // does not speak) is the reason kept and shown, not a generic one.
        const result = await runProviderEffect(
          Effect.scoped(driver.verifyToolCapability({ instanceId, modelId })),
        );
        this.#noteToolCheck(
          instanceId,
          modelId,
          result.appManagedTools === "supported"
            ? undefined
            : {
                outcome: "unsupported",
                message: `${String(modelId)} did not call the test tool, so it stays Chat only.`,
              },
        );
        // Re-read the current observed state AFTER the driver call so we merge
        // only verifiedToolModelIds into the latest observation. The driver call
        // may take time, and a concurrent probe or turn could have updated the
        // observation in the meantime; snapshotting before the call would
        // overwrite those updates with a stale copy.
        const current = this.#runtime.observedState(instanceId);
        if (current === undefined) {
          // The observation was cleared while the verification was in flight.
          // A "supported" result is lost rather than written over a cleared
          // state, but an "unsupported" one still leaves the catalogue, or the
          // next probe would restore the model's tools from it.
          if (result.appManagedTools === "unsupported") {
            this.#forgetPersistedToolVerification(instanceId, modelId);
          }
          return result.appManagedTools;
        }
        const priorVerified = current.verifiedToolModelIds ?? [];
        const updated = this.#runtime.setVerifiedToolModels(
          instanceId,
          result.appManagedTools === "supported"
            ? withModelIds(priorVerified, [modelId])
            : priorVerified.filter((id) => String(id) !== String(modelId)),
        );
        // Persist the verification evidence so it survives app restart/replay.
        // Without this, verifiedToolModelIds disappears after restart and users
        // must rerun the generating verification before Chat research works.
        if (updated !== undefined) this.#persistCatalog(updated);
        if (result.appManagedTools === "unsupported") {
          this.#forgetPersistedToolVerification(instanceId, modelId);
        }
        return result.appManagedTools;
      } catch (error) {
        // Map the raw ProviderFailure (401, 403, 429, unsupported protocol,
        // etc.) to a ProviderServiceError so providerRoutes serializes the
        // actionable diagnostic instead of returning a generic 503.
        const mapped = this.#mapFailure(error);
        this.#noteToolCheck(instanceId, modelId, {
          outcome: "failed",
          message: mapped.failure.message,
        });
        throw mapped;
      }
    });
  }

  #unusableConfigurationObservation(instance: ProviderInstance): ProviderObservedState | undefined {
    // Image profiles are generation endpoints with a stored credential, not
    // runtimes: the chat-model driver factory cannot be built for them, so an
    // earlier recorded observation is stale rather than proof of trouble.
    if (isMediaProfileDriverKind(instance.driverKind)) {
      this.#runtime.clearObservedState(instance.id);
      return undefined;
    }
    // Decided before the factory runs: a driver the activation ladder does not
    // admit (every outside driver, until its package is admitted) is never
    // built, so no driver code runs to describe its own block.
    if (!this.#isInstanceDriverAvailable(instance)) {
      return driverNotAdmittedObservation(
        instance.id,
        decodeTimestamp(this.#clock()),
        instance.driverKind,
      );
    }
    // A journaled crash-limit hold is reported without starting the driver,
    // so a restarted host shows it before anyone checks the connection.
    if (isOutsideDriverProviderInstance(instance) && isOutsideDriverQuarantined(instance)) {
      return outsideDriverQuarantinedObservation(instance.id, decodeTimestamp(this.#clock()));
    }
    if (this.#claudeAccountNeedsOwnConfigDirectory(instance)) {
      return decodeProviderObservedState({
        instanceId: instance.id,
        readiness: "incompatible",
        processState: "stopped",
        models: [],
        capabilities: unavailableCapabilities,
        message: CLAUDE_ACCOUNT_NEEDS_DIRECTORY_MESSAGE,
        observedAt: decodeTimestamp(this.#clock()),
      });
    }
    if (this.#driverProvider === undefined) return undefined;
    try {
      this.#driverProvider(instance);
      return undefined;
    } catch (error) {
      const failure = providerFailureOfError(error) ?? {
        category: "invalid-configuration",
        message: "Provider driver configuration is invalid.",
      };
      return decodeProviderObservedState({
        instanceId: instance.id,
        readiness: probeFailureReadiness(failure.category),
        processState: "stopped",
        models: [],
        capabilities: unavailableCapabilities,
        message: failure.message,
        observedAt: decodeTimestamp(this.#clock()),
      });
    }
  }

  #failedProbeObservation(
    instanceId: ProviderInstanceId,
    error: unknown,
  ): ProviderObservedState | undefined {
    if (error instanceof ProviderServiceError) return undefined;
    const failure = providerFailureOfError(error);
    const readiness = probeFailureReadiness(failure?.category ?? "provider-failed");
    const diagnostic = failure?.diagnostic;
    const driverKind = this.#persistence.readProviderInstance(instanceId)?.driverKind;
    const endpointMessage =
      failure !== undefined &&
      driverKind !== undefined &&
      (authorsEndpointFailures(driverKind) ||
        (driverKind === "acp-agent" &&
          failure.message === ACP_PACKAGE_NEEDS_INSTALL_SCRIPT_MESSAGE))
        ? failure.message
        : undefined;
    return decodeProviderObservedState({
      instanceId,
      readiness,
      processState: "stopped",
      ...(diagnostic?.detectedVersion === undefined
        ? {}
        : { detectedVersion: diagnostic.detectedVersion }),
      models: [],
      capabilities: unavailableCapabilities,
      message:
        failure?.reason === "runtime-incompatible" &&
        diagnostic?.stage === "version-check" &&
        diagnostic.kind === "version-mismatch" &&
        diagnostic.supportedVersion !== undefined &&
        /^\d+\.\d+\.\d+$/.test(diagnostic.supportedVersion)
          ? `Provider runtime ${diagnostic.supportedVersion} or later is required.`
          : (diagnostic?.stderrContext ??
            endpointMessage ??
            probeFailureMessage(readiness, failure?.reason)),
      ...(failure?.reason === undefined ? {} : { reason: failure.reason }),
      ...(failure?.signInNotOffered === true ? { signInNotOffered: true } : {}),
      ...(diagnostic === undefined ? {} : { diagnostic }),
      observedAt: decodeTimestamp(this.#clock()),
    });
  }

  /**
   * Keeps what a request on a direct endpoint taught about a model's window
   * with the model's catalogue entry. Best effort: the live observation
   * already holds the lesson, so a catalogue that is not there yet, or a
   * write that fails, only means it is learned again after a restart.
   */
  rememberModelContextWindow(
    instanceId: ProviderInstanceId,
    modelId: ProviderModelId,
    lesson: ModelContextWindowLesson,
  ): void {
    const catalog = this.#persistence.readProviderCatalog?.(instanceId);
    const model = catalog?.models.find((candidate) => String(candidate.id) === String(modelId));
    if (catalog === undefined || model === undefined) return;
    if (
      (lesson.learnedContextWindow === undefined ||
        lesson.learnedContextWindow === model.learnedContextWindow) &&
      (lesson.servedModelId === undefined || lesson.servedModelId === model.servedModelId)
    ) {
      return;
    }
    try {
      this.#updateCatalogModel(instanceId, modelId, decodeTimestamp(this.#clock()), (current) => ({
        ...current,
        ...lesson,
      }));
    } catch {
      // The live observation keeps the lesson for this session.
    }
  }

  /**
   * Rewrites one model of a provider's persisted catalogue and its live
   * observation together, so what a person set takes effect on the next
   * request rather than after the next probe.
   */
  #updateCatalogModel(
    instanceId: ProviderInstanceId,
    modelId: ProviderModelId,
    updatedAt: UtcTimestamp,
    update: (model: ProviderModel) => ProviderModel,
  ): ProviderCatalogSnapshot {
    if (this.#persistence.readProviderCatalog === undefined) throw this.#unavailable();
    const catalog = this.#persistence.readProviderCatalog(instanceId);
    if (catalog === undefined) throw this.#invalid("Provider model catalog was not found.");
    const model = catalog.models.find((candidate) => String(candidate.id) === String(modelId));
    if (model === undefined) throw this.#invalid("Provider model was not found.");
    const updated = update(model);
    const snapshot = decodeProviderCatalogSnapshot({
      ...catalog,
      version: (catalog.version + 1) as typeof catalog.version,
      models: catalog.models.map((candidate) => (candidate === model ? updated : candidate)),
      updatedAt,
    });
    this.#persistence.journal.append({
      aggregate: { aggregateType: "provider-catalog", aggregateId: instanceId },
      expectedVersion: catalog.version,
      events: [this.#pendingEvent("provider.catalog-updated@1", { snapshot })],
    });
    const authoritative = this.#persistence.readProviderCatalog(instanceId);
    if (authoritative?.version !== snapshot.version) throw this.#unavailable();
    const observed = this.#runtime.observedState(instanceId);
    if (observed !== undefined) {
      this.#runtime.setObservedState({
        ...observed,
        models: observed.models.map((candidate) =>
          String(candidate.id) === String(modelId)
            ? { ...update(candidate), id: candidate.id }
            : candidate,
        ),
      });
    }
    return authoritative;
  }

  #persistCatalog(observed: ProviderObservedState): void {
    if (this.#persistence.readProviderCatalog === undefined) return;
    if (observed.readiness !== "ready" && observed.models.length === 0) return;
    const current = this.#persistence.readProviderCatalog(observed.instanceId);
    const instance = this.#persistence.readProviderInstance(observed.instanceId);
    const taggedModels = new Map(
      current?.models.map((model) => [String(model.id), model.dataTags] as const) ?? [],
    );
    const snapshot: ProviderCatalogSnapshot = decodeProviderCatalogSnapshot({
      instanceId: observed.instanceId,
      version: (current?.version ?? 0) + 1,
      models: observed.models.map((model) => {
        const dataTags = taggedModels.get(String(model.id));
        return dataTags === undefined ? model : { ...model, dataTags };
      }),
      manualModelOrder:
        instance?.configuration.kind === "openai-compatible-http" ||
        instance?.configuration.kind === "anthropic-compatible-http" ||
        instance?.configuration.kind === "azure-foundry-openai-http" ||
        instance?.configuration.kind === "amazon-bedrock-converse-http"
          ? instance.configuration.manualModelIds
          : observed.models.filter(({ source }) => source === "manual").map(({ id }) => id),
      ...(observed.verifiedToolModelIds === undefined
        ? {}
        : { verifiedToolModelIds: observed.verifiedToolModelIds }),
      invalidated: false,
      updatedAt: observed.observedAt,
    });
    // A probe that taught nothing new is not a catalogue change. Every probe
    // used to append the whole catalogue (527 models, 115 KB for one
    // endpoint), so a few days of use left 795 such rows that each host
    // start decoded again.
    if (current !== undefined && sameCatalogContent(current, snapshot)) return;
    this.#persistence.journal.append({
      aggregate: {
        aggregateType: "provider-catalog",
        aggregateId: observed.instanceId,
      },
      expectedVersion: current?.version ?? 0,
      events: [this.#pendingEvent("provider.catalog-updated@1", { snapshot })],
    });
    const authoritative = this.#persistence.readProviderCatalog(observed.instanceId);
    if (authoritative?.version !== snapshot.version) throw this.#unavailable();
  }

  /**
   * Removes a model from the persisted Verify tools record whatever the
   * current observation is. A check that failed during the run leaves an
   * observation with no models, which `#persistCatalog` will not write over
   * the catalogue; the catalogue then kept the model verified, and the next
   * successful check restored it.
   */
  #forgetPersistedToolVerification(instanceId: ProviderInstanceId, modelId: ProviderModelId): void {
    const current = this.#persistence.readProviderCatalog?.(instanceId);
    const verified = current?.verifiedToolModelIds;
    if (current === undefined || verified === undefined) return;
    if (!verified.some((id) => String(id) === String(modelId))) return;
    const snapshot = decodeProviderCatalogSnapshot({
      ...current,
      version: current.version + 1,
      verifiedToolModelIds: verified.filter((id) => String(id) !== String(modelId)),
      updatedAt: this.#clock(),
    });
    this.#persistence.journal.append({
      aggregate: { aggregateType: "provider-catalog", aggregateId: instanceId },
      expectedVersion: current.version,
      events: [this.#pendingEvent("provider.catalog-updated@1", { snapshot })],
    });
    const authoritative = this.#persistence.readProviderCatalog?.(instanceId);
    if (authoritative?.version !== snapshot.version) throw this.#unavailable();
  }

  #invalidateCatalog(
    instanceId: ProviderInstanceId,
    change: CapabilityEvidenceChange,
    reason: string,
    invalidatedAt: UtcTimestamp,
    actor?: EventActor,
  ): void {
    // A changed endpoint may answer differently, so what its models answered
    // before says nothing: each is checked again at its next use.
    this.#toolChecks.delete(String(instanceId));
    if (this.#persistence.readProviderCatalog === undefined) return;
    const current = this.#persistence.readProviderCatalog(instanceId);
    if (current === undefined) return;
    // The journal refuses a payload that holds `undefined`, so a model without
    // evidence keeps no `capabilityEvidence` key, and the cleared tool list
    // below is omitted rather than set to `undefined`. Writing either made
    // every configuration change and removal fail after its own event had
    // already landed, so the renderer never stored or cleared the credential.
    const updatedModels = current.models.map((model) =>
      model.capabilityEvidence === undefined
        ? model
        : {
            ...model,
            capabilityEvidence: invalidateModelCapabilityEvidence(
              model.capabilityEvidence,
              change,
              invalidatedAt,
              reason,
            ),
          },
    );
    const evidenceChanged = updatedModels.some(
      (model, index) => model.capabilityEvidence !== current.models[index]?.capabilityEvidence,
    );
    if (current.invalidated && !evidenceChanged) return;
    // Clear verifiedToolModelIds on invalidation: a config change
    // (endpoint, protocol, or deployment IDs) invalidates prior per-
    // deployment tool verification evidence. Keeping stale IDs would
    // allow the next Check connection to revive them and enable tools
    // for a deployment that may now point at a different endpoint or
    // capability set.
    const { verifiedToolModelIds: _cleared, ...unverified } = current;
    const snapshot = decodeProviderCatalogSnapshot({
      ...unverified,
      version: current.version + 1,
      invalidated: true,
      invalidatedAt,
      invalidationReason: reason,
      updatedAt: invalidatedAt,
      models: updatedModels,
    });
    this.#persistence.journal.append({
      aggregate: { aggregateType: "provider-catalog", aggregateId: instanceId },
      expectedVersion: current.version,
      events: [this.#pendingEvent("provider.catalog-updated@1", { snapshot }, actor)],
    });
    const authoritative = this.#persistence.readProviderCatalog(instanceId);
    if (authoritative?.version !== snapshot.version) throw this.#unavailable();
  }

  // A CLI may finish long after the request. Serialize with probes that
  // started while the person signed in, even if their device disconnected.
  async #onCliAuthenticated(instance: ProviderInstance, actor?: EventActor): Promise<void> {
    await Promise.all(
      this.#sharingCliLogin(instance).map((id) =>
        this.#withInstanceOperation(id, async () => {
          this.#assertReady();
          this.#invalidateAuthentication(id, actor);
        }),
      ),
    );
  }

  #invalidateAuthentication(id: ProviderInstanceId, actor?: EventActor): void {
    this.#runtime.clearObservedState(id);
    this.#clearRuntimeUsageLimits?.(id);
    this.#invalidateCatalog(
      id,
      { kind: "authentication" },
      "provider authentication changed",
      decodeTimestamp(this.#clock()),
      actor,
    );
  }

  #sharingCliLogin(instance: ProviderInstance): ReadonlyArray<ProviderInstanceId> {
    // Every personal Google profile on the computer follows the same login.
    const personalGoogle = (account: ProviderInstance) =>
      account.driverKind === "antigravity" &&
      (account.configuration.authentication === undefined ||
        account.configuration.authentication === "provider-owned");
    if (!personalGoogle(instance)) return [instance.id];
    return this.#persistence
      .readProviderInstances()
      .filter(personalGoogle)
      .map((peer) => peer.id);
  }

  #instancesSharingExecutable(executableKey: string): ReadonlyArray<ProviderInstance> {
    return this.#persistence.readProviderInstances().filter((instance) => {
      if (!("binaryPath" in instance.configuration)) return false;
      return resolveProviderExecutableKey(instance.configuration.binaryPath) === executableKey;
    });
  }

  #refuseTakenClaudeAccountDirectories(
    instances: ReadonlyArray<ProviderInstance>,
    instance: ProviderInstance,
    hostConfigDirectory: string | undefined,
    hostSecureDirectory: string | undefined,
    exceptId?: ProviderInstanceId,
  ): void {
    for (const directory of effectiveClaudeAccountDirectories(
      instance,
      homedir(),
      hostConfigDirectory,
      hostSecureDirectory,
      instances,
    )) {
      this.#refuseTakenClaudeAccountDirectory(
        instances,
        directory,
        hostConfigDirectory,
        hostSecureDirectory,
        exceptId,
      );
    }
  }

  #refuseTakenClaudeAccountDirectory(
    instances: ReadonlyArray<ProviderInstance>,
    directory: string,
    hostConfigDirectory: string | undefined,
    hostSecureDirectory: string | undefined,
    exceptId?: ProviderInstanceId,
  ): void {
    const taken =
      exceptId === undefined
        ? claudeAccountDirectoryTaken(
            instances,
            directory,
            homedir(),
            hostConfigDirectory,
            hostSecureDirectory,
          )
        : claudeAccountDirectoryTaken(
            instances,
            directory,
            homedir(),
            hostConfigDirectory,
            hostSecureDirectory,
            exceptId,
          );
    if (taken) {
      throw this.#invalid("Another Claude account already uses that config directory.");
    }
  }

  /**
   * Octant assigns each Claude account its directory. A client may name only
   * the account's own assigned leaf or the directory the account already
   * stores, which is what a change that leaves the directory alone sends back.
   * Any other path, the host profile included, would put the Plan write grant
   * or another account's login behind a folder Octant did not pick for it.
   */
  #refuseUnassignedClaudeDirectory(
    directory: string | undefined,
    instanceId: ProviderInstanceId,
    stored: string | undefined,
  ): void {
    if (directory === undefined) return;
    const named = accountDirectoryIdentity(directory);
    if (named === assignedClaudeAccountConfigDirectory(homedir(), instanceId)) return;
    if (stored !== undefined && named === accountDirectoryIdentity(stored)) return;
    throw this.#invalid(
      "Claude accounts use an Octant-assigned directory. Re-assign the account to use it.",
    );
  }

  #assignedClaudeConfigurationForChange(
    instances: ReadonlyArray<ProviderInstance>,
    current: Extract<ProviderInstance, { readonly driverKind: "claude" }>,
    configuration: ClaudeProviderConfiguration,
  ): ClaudeProviderConfiguration {
    if (configuration.configDirectory !== undefined) return configuration;
    if (current.configuration.configDirectory !== undefined) return configuration;
    if (claudeAccountUsesStoredKey(configuration.authentication)) {
      return {
        ...configuration,
        configDirectory: assignedClaudeAccountConfigDirectory(homedir(), current.id),
      };
    }
    const ownerId = implicitClaudeAccountOwnerId(instances);
    if (ownerId === undefined || String(ownerId) === String(current.id)) return configuration;
    return {
      ...configuration,
      configDirectory: assignedClaudeAccountConfigDirectory(homedir(), current.id),
    };
  }

  #refuseVacatingImplicitClaudeOwner(
    instances: ReadonlyArray<ProviderInstance>,
    current: ProviderInstance,
    next?: ProviderInstance,
  ): void {
    if (current.driverKind !== "claude") return;
    if (current.configuration.configDirectory !== undefined) return;
    if (current.configuration.authentication !== "subscription") return;
    if (claudeAccountNeedsOwnConfigDirectory(instances, current)) return;
    const stillImplicit =
      next !== undefined &&
      next.driverKind === "claude" &&
      next.configuration.configDirectory === undefined &&
      next.configuration.authentication === "subscription";
    if (stillImplicit) return;
    if (
      !instances.some((candidate) => claudeAccountNeedsOwnConfigDirectory(instances, candidate))
    ) {
      return;
    }
    throw this.#invalid(
      next === undefined
        ? "Give the other Claude accounts their own config directory before removing this one."
        : "Give the other Claude accounts their own config directory before moving this one.",
    );
  }

  #claudeAccountNeedsOwnConfigDirectory(instance: ProviderInstance): boolean {
    return claudeAccountNeedsOwnConfigDirectory(
      this.#persistence.readProviderInstances(),
      instance,
    );
  }

  async #acquireClaudeAccountClaim(): Promise<() => void> {
    const previous = this.#claudeAccountClaimTail;
    let release!: () => void;
    this.#claudeAccountClaimTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous.catch(() => undefined);
    return release;
  }

  async #acquireCodexAccountClaim(): Promise<() => void> {
    const previous = this.#codexAccountClaimTail;
    let release!: () => void;
    this.#codexAccountClaimTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous.catch(() => undefined);
    return release;
  }

  /**
   * Octant assigns each Codex account its home, by the same rule as a Claude
   * account: a client may name only the account's own assigned home or the one
   * it already stores. Codex loads `config.toml` from that folder, and two
   * accounts on one folder share one login.
   */
  #refuseUnassignedCodexHome(
    directory: string | undefined,
    instanceId: ProviderInstanceId,
    stored: string | undefined,
  ): void {
    if (directory === undefined) return;
    const named = accountDirectoryIdentity(directory);
    if (named === assignedCodexHome(homedir(), instanceId)) return;
    if (stored !== undefined && named === accountDirectoryIdentity(stored)) return;
    throw this.#invalid(
      "Codex accounts use an Octant-assigned home. Re-assign the account to use it.",
    );
  }

  async #ensureCodexAccountHome(directory: string): Promise<void> {
    try {
      await this.#ensureAccountDirectory(directory);
    } catch {
      throw new ProviderServiceError({
        category: "unavailable",
        message: "The Codex account folder could not be created, so nothing was saved. Try again.",
      });
    }
  }

  #assignedCodexConfigurationForChange(
    instances: ReadonlyArray<ProviderInstance>,
    current: Extract<ProviderInstance, { readonly driverKind: "codex" }>,
    configuration: Extract<ProviderInstance, { readonly driverKind: "codex" }>["configuration"],
  ): Extract<ProviderInstance, { readonly driverKind: "codex" }>["configuration"] {
    if (configuration.codexHome !== undefined) return configuration;
    if (current.configuration.codexHome !== undefined) return configuration;
    const ownerId = implicitCodexAccountOwnerId(instances);
    if (ownerId === undefined || String(ownerId) === String(current.id)) return configuration;
    return {
      ...configuration,
      codexHome: assignedCodexHome(homedir(), current.id),
    };
  }

  #refuseVacatingImplicitCodexOwner(
    instances: ReadonlyArray<ProviderInstance>,
    current: ProviderInstance,
    next?: ProviderInstance,
  ): void {
    if (current.driverKind !== "codex") return;
    if (current.configuration.codexHome !== undefined) return;
    if (codexAccountNeedsOwnHome(instances, current)) return;
    const stillImplicit =
      next !== undefined &&
      next.driverKind === "codex" &&
      next.configuration.codexHome === undefined;
    if (stillImplicit) return;
    if (!instances.some((candidate) => codexAccountNeedsOwnHome(instances, candidate))) {
      return;
    }
    throw this.#invalid(
      next === undefined
        ? "Give the other Codex accounts their own home directory before removing this one."
        : "Give the other Codex accounts their own home directory before moving this one.",
    );
  }

  #refuseTakenCodexHomes(
    instances: ReadonlyArray<ProviderInstance>,
    instance: ProviderInstance,
    exceptId?: ProviderInstanceId,
  ): void {
    if (instance.driverKind !== "codex") return;
    const hostHome = hostDirectoryClaim(process.env.CODEX_HOME);
    for (const directory of effectiveCodexHomes(instance, homedir(), hostHome, instances)) {
      if (codexHomeTaken(instances, directory, homedir(), hostHome, exceptId ?? instance.id)) {
        throw this.#invalid("Another Codex account already uses that home directory.");
      }
    }
  }

  async #withInstanceOperation<T>(instanceId: ProviderInstanceId, operation: () => Promise<T>) {
    const previous = this.#instanceOperationTails.get(instanceId) ?? Promise.resolve();
    let release!: () => void;
    const tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.#instanceOperationTails.set(instanceId, tail);
    await previous.catch(() => undefined);
    try {
      return await operation();
    } finally {
      release();
      if (this.#instanceOperationTails.get(instanceId) === tail) {
        this.#instanceOperationTails.delete(instanceId);
      }
    }
  }

  #appendInstance(
    expectedVersion: number,
    eventName: string,
    instance: ProviderInstance,
    actor?: EventActor,
  ): void {
    this.#persistence.journal.append({
      aggregate: { aggregateType: "provider-instance", aggregateId: instance.id },
      expectedVersion: expectedVersion as never,
      events: [this.#pendingEvent(eventName, { instance }, actor)],
    });
    // A waiting CLI can finish without another poll. Once an edit commits,
    // its old login must stop even if the new driver has no account controls.
    if (expectedVersion > 0) stopAccountSignInForInstance(instance.id);
  }

  /**
   * Reports the account's Claude artifacts as the setting now reads, without
   * a probe: the capability follows the person's setting, and the host switch
   * the last probe's launch carried still holds.
   */
  #reportClaudeArtifactsSetting(
    instanceId: ProviderInstanceId,
    authentication: ClaudeAuthentication,
    enabled: boolean,
  ): void {
    const observed = this.#runtime.observedState(instanceId);
    const current = observed?.capabilities.nativeArtifacts;
    if (observed === undefined || current === undefined) return;
    this.#runtime.setObservedState({
      ...observed,
      capabilities: {
        ...observed.capabilities,
        nativeArtifacts: claudeNativeArtifactsSupport({
          authentication,
          artifactDelivery: enabled,
          hostTrafficDisabled: current.unsupportedReason === "host-traffic-disabled",
        }),
      },
    });
  }

  #publishSelectedAuthenticationObservation(instance: ProviderInstance): void {
    const authentication =
      instance.driverKind === "claude" || isAcpAgentInstance(instance)
        ? instance.configuration.authentication
        : undefined;
    if (authentication === undefined) return;
    this.#runtime.setObservedState(
      decodeProviderObservedState({
        instanceId: instance.id,
        readiness: "checking",
        processState: "stopped",
        ...(authentication === "api-key" || authentication === "gateway"
          ? { credentialStatus: "missing" }
          : {}),
        models: [],
        capabilities: unavailableCapabilities,
        observedAt: decodeTimestamp(this.#clock()),
      }),
    );
  }

  async #prepareSeparateAccount(instance: AcpAgentProviderInstance) {
    const managedHome = this.#acpHome?.(instance.driverKind, instance.id);
    if (!managedHome || !isAbsolute(managedHome)) throw this.#unavailable();
    try {
      await this.#ensureAccountDirectory(
        acpAccountHome(managedHome, instance.id, instance.configuration.authentication),
      );
    } catch {
      throw this.#invalid("Octant could not create this account's folder.");
    }
  }

  // Leave the local path out of the journal. Its location may change when a
  // person moves the data directory to another computer.
  #forSettings(instance: ProviderInstance): ProviderInstance {
    if (
      !isAcpAgentInstance(instance) ||
      !isIsolatedAcpAuthentication(instance.configuration.authentication) ||
      !this.#acpHome
    )
      return instance;
    return {
      ...instance,
      ...(instance.configuration.authentication === "isolated-account" &&
      this.#acpSignInPlatform &&
      supportsIsolatedAcpSignIn(instance.driverKind, this.#acpSignInPlatform)
        ? { isolatedAccountSignIn: true as const }
        : {}),
      isolatedAccountHome: acpAccountHome(
        this.#acpHome(instance.driverKind, instance.id),
        instance.id,
        instance.configuration.authentication,
      ),
    };
  }

  #authoritativeInstance(expected: ProviderInstance): ProviderInstance {
    const authoritative = this.#persistence.readProviderInstance(expected.id);
    if (authoritative === undefined || authoritative.version !== expected.version) {
      throw this.#unavailable();
    }
    return authoritative;
  }

  // A catalog the host observed or invalidated names nobody and keeps the
  // local user it always recorded; a person's command names who asked.
  #pendingEvent(eventName: string, payload: unknown, actor?: EventActor) {
    return {
      eventId: decodeEventId(this.#uuid()),
      eventName,
      eventVersion: 1,
      correlationId: decodeCorrelationId(this.#uuid()),
      actor: actor ?? {
        kind: "local-user" as const,
        actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID),
      },
      occurredAt: decodeTimestamp(this.#clock()),
      payload,
    };
  }

  #assertVersion(actual: number, expected: number): void {
    if (actual !== expected)
      throw this.#invalid("Provider configuration changed; reload and retry.");
  }

  /**
   * Every model an outside image profile lists must be one its package
   * declares at the digest it binds: only a declared model has a price the
   * host can reserve before a job, or a refusal when it states none.
   */
  #assertOutsideImageModelsDeclared(configuration: OutsideImageProviderConfiguration): void {
    const declared = this.#outsideImageDriverModelIds(configuration.driver);
    if (
      declared === undefined ||
      !configuration.modelAllowlist.every((id) => declared.includes(String(id)))
    ) {
      throw this.#invalid("List only image models this driver declares.");
    }
  }

  /** The same for a video profile: only a declared model has a price and limits to check. */
  #assertOutsideVideoModelsDeclared(configuration: OutsideVideoProviderConfiguration): void {
    const declared = this.#outsideVideoDriverModelIds(configuration.driver);
    if (
      declared === undefined ||
      !configuration.modelAllowlist.every((id) => declared.includes(String(id)))
    ) {
      throw this.#invalid("List only video models this driver declares.");
    }
  }

  #assertDriverPluginEffective(instance: ProviderInstance): void {
    if (!this.#isInstanceDriverAvailable(instance)) {
      throw this.#unsupported("This provider driver is not available.");
    }
  }

  /**
   * A bundled driver is admitted by kind. An outside driver is admitted per
   * instance, at the package and digest that instance binds: one family kind
   * covers every outside driver, so the kind alone admits none of them.
   */
  #isInstanceDriverAvailable(instance: ProviderInstance): boolean {
    if (isOutsideDriverProviderInstance(instance)) {
      return this.#isOutsideDriverAdmitted(instance);
    }
    return (
      isMediaProfileDriverKind(instance.driverKind) ||
      this.#isDriverPluginEffective(instance.driverKind)
    );
  }

  #assertReady(): void {
    try {
      const status = this.#persistence.status();
      if (status.state !== "current" || status.integrity !== "ok") throw new Error("not ready");
    } catch {
      throw this.#unavailable();
    }
  }

  #mapFailure(error: unknown): ProviderServiceError {
    if (error instanceof ProviderServiceError) return error;
    if (error instanceof ProviderPolicyRejected) return this.#invalid(error.message);
    if (error instanceof ProviderRuntimeInvalidationRejected) return this.#invalid(error.message);
    if (error instanceof ProviderExecutableUpdateRejected) return this.#invalid(error.message);
    if (error instanceof ConcurrencyConflict) {
      return this.#invalid("Provider configuration changed; reload and retry.");
    }
    if (error instanceof JournalWriteFailed || error instanceof ProjectionApplicationFailed) {
      return this.#unavailable(error);
    }
    if (isProviderFailure(error)) return new ProviderServiceError(decodeProviderFailure(error));
    return this.#unavailable();
  }

  /**
   * A key is entered for one server, and a sign-in is held for one tenant,
   * client, and endpoint. Changing the base URL kept the key, so the next
   * probe or turn sent it to the new server; switching between a key and an
   * organization sign-in would read one as the other. The stored credential
   * (and a sign-in's grant) is deleted before the change is journaled: if it
   * cannot be deleted the change is refused, and if the change then fails the
   * person enters the key or signs in again.
   */
  async #forgetCredentialForOldEndpoint(instanceId: ProviderInstanceId): Promise<void> {
    if (this.#clearProviderCredential === undefined) return;
    try {
      await this.#clearProviderCredential(instanceId);
    } catch {
      throw new ProviderServiceError({
        category: "unavailable",
        message:
          "The stored key or sign-in could not be removed, so the change was not saved. Try again.",
      });
    }
  }

  #invalid(message: string): ProviderServiceError {
    return new ProviderServiceError({ category: "invalid-configuration", message });
  }

  #unsupported(message: string): ProviderServiceError {
    return new ProviderServiceError({ category: "unsupported", message });
  }

  #unavailable(error?: unknown): ProviderServiceError {
    return new ProviderServiceError({
      category: "unavailable",
      message: persistenceFailureMessage(error, "Octant Provider service is unavailable."),
    });
  }
}

/** The models of `prior` and then any of `added` it does not already hold. */
function withModelIds(
  prior: ReadonlyArray<ProviderModelId>,
  added: ReadonlyArray<ProviderModelId>,
): ReadonlyArray<ProviderModelId> {
  return [
    ...prior,
    ...added.filter((id) => !prior.some((candidate) => String(candidate) === String(id))),
  ];
}

/** Whether two catalogue snapshots say the same thing, whenever they were written. */
function sameCatalogContent(
  current: ProviderCatalogSnapshot,
  next: ProviderCatalogSnapshot,
): boolean {
  const { version: _currentVersion, updatedAt: _currentUpdatedAt, ...currentContent } = current;
  const { version: _nextVersion, updatedAt: _nextUpdatedAt, ...nextContent } = next;
  return isDeepStrictEqual(currentContent, nextContent);
}

/**
 * What a stored credential is bound to, for the endpoint profiles whose
 * credential the host keeps by instance: the base URL a key is sent to and,
 * for Azure AI Foundry, how it signs in and the tenant and client a sign-in
 * holds, or for a gateway, the issuer, client, and scope its sign-in holds.
 * Ollama also has a base URL but sends no key.
 */
function credentialBinding(instance: ProviderInstance): string | undefined {
  switch (instance.driverKind) {
    case "openai-compatible":
    case "anthropic-compatible": {
      // A gateway's organization sign-in is held for one issuer, client,
      // scope, and address; a key only for its address.
      const configuration = instance.configuration;
      return configuration.authentication === "directory-oauth"
        ? [
            configuration.baseUrl,
            "directory-oauth",
            String(configuration.directory.issuer),
            String(configuration.directory.clientId),
            String(configuration.directory.scope),
          ].join("\n")
        : configuration.baseUrl;
    }
    case "azure-foundry": {
      const configuration = instance.configuration;
      return configuration.authentication === "directory-oauth"
        ? [
            configuration.baseUrl,
            "directory-oauth",
            String(configuration.directory.tenantId),
            String(configuration.directory.clientId),
          ].join("\n")
        : [configuration.baseUrl, configuration.authentication].join("\n");
    }
    case "amazon-bedrock": {
      // A cloud grant is held for one portal, account, and role, and signs
      // only in one region; moving any of them needs a new sign-in.
      const { region, cloudIam } = instance.configuration;
      return [
        "cloud-iam",
        String(region),
        String(cloudIam.startUrl),
        String(cloudIam.ssoRegion),
        String(cloudIam.accountId),
        String(cloudIam.roleName),
      ].join("\n");
    }
    case "outside-harness-endpoint":
    case "outside-image":
    case "outside-video": {
      // The key is sent to one address, and a provider that stops sending one
      // has no use for what the host holds.
      const { baseUrl, key } = instance.configuration;
      return [baseUrl, key === undefined ? "no-key" : "key"].join("\n");
    }
    case "claude":
      // A gateway token is entered for one gateway: moving the address, or
      // moving between a gateway and Anthropic's own API, must not send the
      // stored token or key somewhere it was not entered for.
      return instance.configuration.gatewayBaseUrl;
    case "bfl-image":
    case "ideogram-image":
      // Absent means the provider's own endpoint, so setting or clearing a
      // proxy moves the key as surely as changing one.
      return instance.configuration.baseUrl ?? "provider-default";
    default:
      return undefined;
  }
}

export async function runPackagedProviderSmokeTurn(
  driver: ProviderDriver,
  input: PackagedProviderSmokeTurnInput & { readonly instanceId: ProviderInstanceId },
  limits: PackagedProviderSmokeLimits = {},
): Promise<{ readonly events: readonly ProviderRuntimeEvent[] }> {
  const maxEvents = limits.maxEvents ?? DEFAULT_PACKAGED_SMOKE_MAX_EVENTS;
  const timeoutMs = limits.timeoutMs ?? DEFAULT_PACKAGED_SMOKE_TIMEOUT_MS;
  const canonicalTemporaryRoot = await realpath(tmpdir());
  const createdProjectRoot = await mkdtemp(join(canonicalTemporaryRoot, "octant-provider-smoke-"));
  try {
    const projectRoot = await realpath(createdProjectRoot);
    return await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({
            instanceId: input.instanceId,
            projectRoot,
            ...(input.mode === undefined ? {} : { mode: input.mode }),
          });
          yield* connection.start({
            sessionId: input.sessionId,
            modelId: input.modelId,
            executionPolicy: input.executionPolicy ?? "approval-gated",
          });
          yield* Effect.addFinalizer(() =>
            connection.stop(input.sessionId).pipe(Effect.catch(() => Effect.void)),
          );
          const events: ProviderRuntimeEvent[] = [];
          let answeredRequestId: string | undefined;
          let matchingRequestCount = 0;
          let interruptedAfterOutput = false;
          const runtimeEvents = yield* connection.subscribe;
          const collected = yield* Effect.forkChild(
            runtimeEvents.pipe(
              Stream.filter((event) => event.sessionId === input.sessionId),
              Stream.take(maxEvents + 1),
              Stream.takeUntil(
                (event) =>
                  event.kind === "completed" ||
                  event.kind === "interrupted" ||
                  event.kind === "failed",
              ),
              Stream.runForEach((event) =>
                Effect.gen(function* () {
                  events.push(event);
                  if (
                    input.action === "cancel-after-output" &&
                    event.kind === "text-delta" &&
                    !interruptedAfterOutput
                  ) {
                    interruptedAfterOutput = true;
                    yield* connection.interrupt(input.sessionId);
                  } else if (
                    input.action === "answer-approval" &&
                    event.kind === "approval-request"
                  ) {
                    matchingRequestCount += 1;
                    if (matchingRequestCount === 1) {
                      answeredRequestId = event.requestId;
                      yield* connection.answerApproval({
                        sessionId: input.sessionId,
                        requestId: event.requestId,
                        approved: input.approved,
                      });
                    }
                  } else if (
                    input.action === "answer-question" &&
                    event.kind === "user-input-request"
                  ) {
                    matchingRequestCount += 1;
                    if (matchingRequestCount === 1) {
                      answeredRequestId = event.requestId;
                      yield* connection.answerUserInput({
                        sessionId: input.sessionId,
                        requestId: event.requestId,
                        answer: input.answer,
                      });
                    }
                  }
                }),
              ),
            ),
          );
          yield* connection.send({
            sessionId: input.sessionId,
            prompt: input.prompt,
            attachments: [],
            tools: [],
          });
          yield* Fiber.join(collected);
          if (input.action === "answer-approval" || input.action === "answer-question") {
            if (matchingRequestCount === 0 || answeredRequestId === undefined) {
              return yield* Effect.fail({
                category: "protocol" as const,
                message: "Provider smoke observed no matching normalized request.",
              });
            }
            if (matchingRequestCount !== 1) {
              return yield* Effect.fail({
                category: "protocol" as const,
                message: "Provider smoke requires exactly one matching normalized request.",
              });
            }
          } else if (input.action === "cancel-after-output" && !interruptedAfterOutput) {
            return yield* Effect.fail({
              category: "protocol" as const,
              message: "Provider cancellation smoke observed no output before interruption.",
            });
          }
          const last = events.at(-1);
          if (
            events.length > maxEvents ||
            last === undefined ||
            (last.kind !== "completed" && last.kind !== "interrupted" && last.kind !== "failed")
          ) {
            return yield* Effect.fail({
              category: "protocol" as const,
              message: "Provider smoke did not return a bounded terminal event sequence.",
            });
          }
          return { events };
        }),
      ).pipe(
        Effect.timeoutOrElse({
          duration: timeoutMs,
          orElse: () =>
            Effect.fail({
              category: "interrupted" as const,
              message: "Provider smoke timed out.",
            }),
        }),
      ),
    );
  } finally {
    await rm(createdProjectRoot, { recursive: true, force: true });
  }
}

function accountDirectoryIdentity(directory: string): string {
  let end = directory.length;
  while (end > 0 && directory.charAt(end - 1) === "/") {
    end -= 1;
  }
  return directory.slice(0, end);
}

function hostDirectoryClaim(directory: string | undefined): string | undefined {
  const trimmed = directory?.trim();
  // A relative overlay resolves against the server cwd here and against
  // the thread project root at launch. Refuse it rather than claim the
  // wrong directory.
  if (trimmed === undefined || trimmed.length === 0 || !isAbsolute(trimmed)) return undefined;
  return trimmed;
}

/** Host Claude directory overlays must be absolute or the implicit default account is refused. */
export function hostClaudeDirectoryOverlayIsRelative(environment: NodeJS.ProcessEnv): boolean {
  return [environment.CLAUDE_CONFIG_DIR, environment.CLAUDE_SECURESTORAGE_CONFIG_DIR].some(
    (value) => {
      const trimmed = value?.trim();
      return trimmed !== undefined && trimmed.length > 0 && !isAbsolute(trimmed);
    },
  );
}

function hostClaudeConfigDirectory(environment: NodeJS.ProcessEnv): string | undefined {
  return hostDirectoryClaim(environment.CLAUDE_CONFIG_DIR);
}

function hostClaudeSecureStorageDirectory(environment: NodeJS.ProcessEnv): string | undefined {
  return hostDirectoryClaim(environment.CLAUDE_SECURESTORAGE_CONFIG_DIR);
}

function implicitClaudeAccountDirectory(
  homeDirectory: string,
  hostConfigDirectory: string | undefined,
): string {
  // A default instance with no stored directory launches against the
  // inherited host overlay when present; uniqueness has to use that
  // same effective path.
  return hostConfigDirectory ?? `${accountDirectoryIdentity(homeDirectory)}/.claude`;
}

function implicitCodexAccountDirectory(
  homeDirectory: string,
  hostHome: string | undefined,
): string {
  return hostHome ?? `${accountDirectoryIdentity(homeDirectory)}/.codex`;
}

export function hostCodexHomeOverlayIsRelative(environment: NodeJS.ProcessEnv): boolean {
  const trimmed = environment.CODEX_HOME?.trim();
  return trimmed !== undefined && trimmed.length > 0 && !isAbsolute(trimmed);
}

export function codexAccountNeedsOwnHome(
  instances: ReadonlyArray<ProviderInstance>,
  instance: ProviderInstance,
): boolean {
  if (instance.driverKind !== "codex") return false;
  if (instance.configuration.codexHome !== undefined) return false;
  const ownerId = implicitCodexAccountOwnerId(instances);
  return ownerId !== undefined && String(instance.id) !== String(ownerId);
}

export function codexAccountOverlapsPeerHome(
  instances: ReadonlyArray<ProviderInstance>,
  instance: ProviderInstance,
  homeDirectory: string,
  hostEnvironment: NodeJS.ProcessEnv,
): boolean {
  const hostHome = hostDirectoryClaim(hostEnvironment.CODEX_HOME);
  return effectiveCodexHomes(instance, homeDirectory, hostHome, instances).some((directory) =>
    codexHomeTaken(instances, directory, homeDirectory, hostHome, instance.id),
  );
}

function effectiveCodexHomes(
  instance: ProviderInstance,
  homeDirectory: string,
  hostHome: string | undefined,
  instances: ReadonlyArray<ProviderInstance>,
): ReadonlyArray<string> {
  if (instance.driverKind !== "codex") return [];
  if (instance.configuration.codexHome !== undefined) {
    return [instance.configuration.codexHome];
  }
  if (codexAccountNeedsOwnHome(instances, instance)) {
    return [assignedCodexHome(homeDirectory, instance.id)];
  }
  return [implicitCodexAccountDirectory(homeDirectory, hostHome)];
}

function codexHomeTaken(
  instances: ReadonlyArray<ProviderInstance>,
  directory: string,
  homeDirectory: string,
  hostHome: string | undefined,
  exceptId?: ProviderInstanceId,
): boolean {
  const key = accountDirectoryIdentity(directory);
  return instances.some((instance) => {
    if (instance.driverKind !== "codex") return false;
    if (exceptId !== undefined && String(instance.id) === String(exceptId)) return false;
    return effectiveCodexHomes(instance, homeDirectory, hostHome, instances).some(
      (claimed) => accountDirectoryIdentity(claimed) === key,
    );
  });
}

export function claudeAccountNeedsOwnConfigDirectory(
  instances: ReadonlyArray<ProviderInstance>,
  instance: ProviderInstance,
): boolean {
  if (instance.driverKind !== "claude") return false;
  if (instance.configuration.configDirectory !== undefined) return false;
  if (instance.configuration.authentication !== "subscription") return false;
  const ownerId = implicitClaudeAccountOwnerId(instances);
  return ownerId !== undefined && String(instance.id) !== String(ownerId);
}

export function claudeAccountOverlapsPeerLaunchDirectory(
  instances: ReadonlyArray<ProviderInstance>,
  instance: ProviderInstance,
  homeDirectory: string,
  hostEnvironment: NodeJS.ProcessEnv,
): boolean {
  const hostConfigDirectory = hostClaudeConfigDirectory(hostEnvironment);
  const hostSecureDirectory = hostClaudeSecureStorageDirectory(hostEnvironment);
  return effectiveClaudeAccountDirectories(
    instance,
    homeDirectory,
    hostConfigDirectory,
    hostSecureDirectory,
    instances,
  ).some((directory) =>
    claudeAccountDirectoryTaken(
      instances,
      directory,
      homeDirectory,
      hostConfigDirectory,
      hostSecureDirectory,
      instance.id,
    ),
  );
}

function effectiveClaudeAccountDirectories(
  instance: ProviderInstance,
  homeDirectory: string,
  hostConfigDirectory: string | undefined,
  hostSecureDirectory: string | undefined,
  instances: ReadonlyArray<ProviderInstance>,
): ReadonlyArray<string> {
  if (instance.driverKind !== "claude") return [];
  if (instance.configuration.configDirectory !== undefined) {
    return [instance.configuration.configDirectory];
  }
  if (claudeAccountUsesStoredKey(instance.configuration.authentication)) {
    return [assignedClaudeAccountConfigDirectory(homeDirectory, instance.id)];
  }
  if (claudeAccountNeedsOwnConfigDirectory(instances, instance)) {
    return [assignedClaudeAccountConfigDirectory(homeDirectory, instance.id)];
  }
  const directories = [implicitClaudeAccountDirectory(homeDirectory, hostConfigDirectory)];
  if (hostSecureDirectory !== undefined) directories.push(hostSecureDirectory);
  return directories;
}

function claudeAccountDirectoryTaken(
  instances: ReadonlyArray<ProviderInstance>,
  directory: string,
  homeDirectory: string,
  hostConfigDirectory: string | undefined,
  hostSecureDirectory: string | undefined,
  exceptId?: ProviderInstanceId,
): boolean {
  const key = accountDirectoryIdentity(directory);
  return instances.some((instance) => {
    if (instance.driverKind !== "claude") return false;
    if (exceptId !== undefined && String(instance.id) === String(exceptId)) return false;
    return effectiveClaudeAccountDirectories(
      instance,
      homeDirectory,
      hostConfigDirectory,
      hostSecureDirectory,
      instances,
    ).some((existing) => accountDirectoryIdentity(existing) === key);
  });
}

function providerFailureOfError(error: unknown): ProviderFailure | undefined {
  if (isProviderFailure(error)) return decodeProviderFailure(error);
  if (error instanceof Error && "failure" in error && isProviderFailure(error.failure)) {
    return decodeProviderFailure(error.failure);
  }
  return undefined;
}

function resolveProviderExecutableKey(binaryPath: string): string {
  try {
    return realpathSync(binaryPath);
  } catch {
    return binaryPath;
  }
}

function classifyProviderCliUpdateStatus(
  previousVersion: string | undefined,
  currentVersion: string | undefined,
): "updated" | "already-current" | "version-unknown" {
  if (previousVersion !== undefined && currentVersion !== undefined) {
    return previousVersion === currentVersion ? "already-current" : "updated";
  }
  return "version-unknown";
}

function postUpdateProbeDiagnostic(
  diagnostic: ProviderObservedState["diagnostic"] | undefined,
): ProviderObservedState["diagnostic"] | undefined {
  return diagnostic === undefined ? undefined : { ...diagnostic, stage: "post-update-probe" };
}

function providerBinaryPath(instance: ProviderInstance): string {
  if (!("binaryPath" in instance.configuration)) {
    throw new ProviderServiceError({
      category: "unsupported",
      message: "This provider does not have a provider-owned CLI binary.",
    });
  }
  return instance.configuration.binaryPath;
}

/**
 * Check the configured executable without starting it. This is deliberately
 * narrower than a provider probe: enabling a missing binary should fail
 * immediately, while authentication and catalog readiness remain probe facts.
 */
export function isProviderExecutableAvailable(instance: ProviderInstance): boolean {
  if (instance.driverKind === "opencode" && instance.configuration.serverUrl !== undefined)
    return true;
  const executable = isAddedAcpAgentInstance(instance)
    ? instance.configuration.install?.executable
    : "binaryPath" in instance.configuration
      ? instance.configuration.binaryPath
      : undefined;
  if (executable === undefined) return !isAddedAcpAgentInstance(instance);
  try {
    if (!statSync(executable).isFile()) return false;
    accessSync(executable, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Preserve a typed provider refusal when an Effect boundary rejects. Plain
 * `Effect.runPromise` wraps failures in a FiberFailure, which made actionable
 * authentication and compatibility errors look like a generic 503 to the
 * renderer.
 */
async function runProviderEffect<A>(effect: Effect.Effect<A, ProviderFailure>): Promise<A> {
  const exit = await Effect.runPromiseExit(effect);
  if (Exit.isSuccess(exit)) return exit.value;
  const refused = Cause.findErrorOption(exit.cause);
  if (Option.isSome(refused)) throw refused.value;
  throw Cause.squash(exit.cause);
}

function isProviderFailure(value: unknown): value is ProviderFailure {
  try {
    decodeProviderFailure(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * HTTP endpoint drivers fail a probe only with fixed Octant-authored sentences
 * ("The provider returned an invalid models response.", "The provider request
 * failed with HTTP 503."): their sanitizers drop response bodies and
 * credentials before a failure leaves the driver. That sentence is kept on the
 * observation so it survives a reload; replacing it with the generic CLI
 * wording told an HTTP endpoint's owner "Provider runtime is unavailable." or
 * nothing at all. CLI runtimes can carry process text in their failures and
 * keep the closed generic wording.
 */
function authorsEndpointFailures(driverKind: ProviderDriverKind): boolean {
  return isNativeHarnessDriverKind(driverKind);
}

function probeFailureReadiness(
  category: ProviderFailure["category"],
): Exclude<ProviderObservedState["readiness"], "ready" | "checking"> {
  if (category === "unauthenticated") return "unauthenticated";
  if (category === "unavailable" || category === "interrupted") return "unavailable";
  // A probe whose answer is not the protocol Octant speaks (an HTML page, a
  // body that is not a model list) failed; it is not usable with degraded
  // discovery, which is how "degraded" read it.
  if (
    category === "invalid-configuration" ||
    category === "unsupported" ||
    category === "incompatible" ||
    category === "protocol"
  ) {
    return "incompatible";
  }
  return "degraded";
}

/**
 * What an instance reports while its driver is not effective on the activation
 * ladder: a closed reason, Octant's own words, and nothing it could offer.
 */
function driverNotAdmittedObservation(
  instanceId: ProviderInstanceId,
  observedAt: ProviderObservedState["observedAt"],
  driverKind?: ProviderDriverKind,
): ProviderObservedState {
  return decodeProviderObservedState({
    instanceId,
    readiness: "unavailable",
    processState: "stopped",
    models: [],
    capabilities: unavailableCapabilities,
    message:
      (driverKind === undefined ? undefined : bundledProviderDriverWithheldReason(driverKind)) ??
      "This provider driver is not available.",
    reason: "driver-not-admitted",
    observedAt,
  });
}

const OUTSIDE_DRIVER_QUARANTINED_MESSAGE =
  "The provider driver stopped too often, so Octant holds this version until you trust another version.";

/**
 * What an outside instance reports while its driver is held at the digest it
 * binds: unavailable, Octant's own words, and nothing it could offer.
 */
function outsideDriverQuarantinedObservation(
  instanceId: ProviderInstanceId,
  observedAt: ProviderObservedState["observedAt"],
): ProviderObservedState {
  return decodeProviderObservedState({
    instanceId,
    readiness: "unavailable",
    processState: "stopped",
    models: [],
    capabilities: unavailableCapabilities,
    message: OUTSIDE_DRIVER_QUARANTINED_MESSAGE,
    reason: "runtime-unavailable",
    observedAt,
  });
}

function probeFailureMessage(
  readiness: Exclude<ProviderObservedState["readiness"], "ready" | "checking">,
  reason?: ProviderObservedState["reason"],
): string {
  if (reason === "runtime-incompatible") return "Provider runtime is incompatible.";
  if (reason === "authentication-required") return "Provider authentication is required.";
  if (reason === "runtime-unavailable") return "Provider runtime is unavailable.";
  if (reason === "no-usable-model") return "No usable model is available.";
  if (reason === "driver-not-admitted") return "This provider driver is not available.";
  if (reason === "driver-incompatible") {
    return "This provider driver does not speak a protocol Octant can use.";
  }
  if (readiness === "unauthenticated") return "Provider authentication is required.";
  if (readiness === "unavailable") return "Provider runtime is unavailable.";
  if (readiness === "incompatible") return "Provider configuration is incompatible.";
  return "Provider probe failed.";
}

/**
 * A client reads what a runtime can do from the server, never from its own
 * guess: the integration is derived here, from the driver kind and the
 * observation the server gates sends on, each time a runtime is reported.
 */
function withRuntimeIntegration(
  driverKind: ProviderDriverKind,
  observed: ProviderObservedState,
): ProviderObservedState {
  const capabilities = hostedProviderCapabilities(driverKind, observed);
  const hosted = capabilities === observed.capabilities ? observed : { ...observed, capabilities };
  const integration = describeProviderRuntimeIntegration(driverKind, hosted);
  return integration === undefined ? hosted : { ...hosted, integration };
}
