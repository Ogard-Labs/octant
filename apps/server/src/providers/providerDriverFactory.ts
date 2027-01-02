import { acpAccountHome } from "./acpAccountHome";
import { isAbsolute, join } from "node:path";
import { homedir } from "node:os";
import { openCodeDataDirectory } from "./openCodeUsageHistory";
import {
  type PermissionPersistence,
  type ProviderFailure,
  type ProviderInstance,
  type ProviderInstanceId,
} from "@octant/contracts";
import {
  CLAUDE_ACCOUNT_PROFILE,
  CODEX_ACCOUNT_PROFILE,
  defaultProviderAccountDirectory,
  effectiveClaudeAccountConfigDirectory,
  isAcpAgentInstance,
  supportsIsolatedAcpSignIn,
  isAddedAcpAgentInstance,
  isMediaProfileDriverKind,
} from "@octant/domain";
import type { ProviderDriver, ProviderSessionOwnership } from "@octant/provider-sdk/driver";
import type { McpPlanServerProvider } from "@octant/contracts/mcp-plan-read-only";
import { lastClaudeHostEnvironmentSnapshot } from "./claudeAccountDirectory";
import {
  claudeAccountNeedsOwnConfigDirectory,
  claudeAccountOverlapsPeerLaunchDirectory,
  codexAccountNeedsOwnHome,
  codexAccountOverlapsPeerHome,
  hostClaudeDirectoryOverlayIsRelative,
  hostCodexHomeOverlayIsRelative,
} from "./providerService";
import { codexAccountProcessEnvironment } from "./codexProcess";
import type { ClaudeAgentSdkPort } from "./claudeAgentSdkPort";
import { makeClaudeDriver, type ClaudeResumeIdentityPort } from "./claudeDriver";
import { readClaudeGitIdentity } from "./claudeGitIdentity";
import {
  type ProviderRuntimeNetworkPort,
  type ProviderServerAccessPort,
} from "../network/providerRuntimeNetwork";
import type { ClaudeProcessPort } from "./claudeProcess";
import { makeCodexDriver } from "./codexDriver";
import { withAccountSignIn } from "./accountSignIn";
import { isolatedClaudeAccountEnvironment } from "./claudeAccountIsolation";
import type { CodexProcessPort } from "./codexProcess";
import { makeAcpDriver } from "./acpDriver";
import { addedAcpAgentProfile, withAddedAcpAgentLaunch } from "./addedAcpAgent";
import { sanitizeAcpEnvironment, type AcpProcessPort } from "./acpProcess";
import { accountAcpProfile, type AcpProviderKind } from "./acpProfiles";
import type { ProviderCredentialResolver } from "./credentialBrokerClient";
import {
  type AntigravityStatusLineBridge,
  makeAntigravityStatusLineUsageFacts,
  readAntigravityRefusalUsageLimit,
} from "./antigravityStatusLineUsage";
import { makeDevinPlanUsageFacts } from "./devinPlanUsage";
import { makeGrokPlanUsageFacts } from "./grokPlanUsage";
import { makeMistralVibeUsageFacts } from "./mistralVibeUsage";
import { makeExternalOpenCodeProcess } from "./openCodeExternal";
import { makeOpenCodeDriver, type OpenCodeProtectedPaths } from "./openCodeDriver";
import { makeOpenCodeGoUsageFacts } from "./openCodeGoUsage";
import type { OpenCodeProcessPort } from "./openCodeProcess";
import { makeOllamaDriver } from "./ollamaDriver";
import type { OllamaFetch } from "./ollamaEndpoint";
import { runOnNativeHarness } from "../harness/nativeHarnessEndpointDriver";
import {
  modelSilenceMsFrom,
  type NativeHarnessEndpointHooks,
} from "../harness/nativeHarnessEndpointRegistry";
import type { NativeHarnessTranscriptStore } from "../harness/nativeHarnessTranscriptStore";
import { makePiDriver } from "./piDriver";
import { makeOhMyPiDriver } from "./ohMyPiDriver";
import type { PiProcessPort } from "./piProcess";
import {
  createProviderRuntimeLifecyclePort,
  type ProviderRuntimeRegistry,
} from "./providerRuntimeRegistry";

export interface ProviderDriverFactoryOptions {
  readonly runtimeRegistry: ProviderRuntimeRegistry;
  readonly openCodeProcess: OpenCodeProcessPort;
  readonly codexProcess: CodexProcessPort;
  /** Shared runtime port for ACP-speaking agents, including the OpenCode 2 preview. */
  readonly acpProcess?: AcpProcessPort;
  readonly acpHome?: (kind: AcpProviderKind, instanceId: ProviderInstance["id"]) => string;
  readonly antigravityStatusLineBridge?: AntigravityStatusLineBridge;
  readonly hasPendingAcpInstallScripts?: (
    instance: Extract<ProviderInstance, { readonly driverKind: "acp-agent" }>,
  ) => Promise<boolean>;
  readonly ohMyPiProcess?: PiProcessPort;
  readonly ohMyPiHome?: (instanceId: ProviderInstance["id"]) => string;
  readonly piProcess?: PiProcessPort;
  readonly piHome?: (instanceId: ProviderInstance["id"]) => string;
  readonly ollamaFetch?: OllamaFetch;
  /** Where Ollama's harness sessions keep their conversation, shared with the other harness drivers. */
  readonly nativeHarnessTranscripts?: NativeHarnessTranscriptStore;
  /** How Ollama's harness retries, where its lead falls back, and where its endpoint is registered. */
  readonly nativeHarness?: NativeHarnessEndpointHooks;
  readonly claudeProcess?: ClaudeProcessPort;
  readonly claudeSdk?: ClaudeAgentSdkPort;
  /** Where Claude's command sandbox sends its network below Full access. */
  readonly claudeRuntimeNetwork?: ProviderRuntimeNetworkPort;
  readonly claudeServerAccess?: ProviderServerAccessPort;
  readonly credentialResolver?: ProviderCredentialResolver;
  readonly claudeResumeIdentityPort?: ClaudeResumeIdentityPort;
  /** Which runtime sessions an Octant thread holds, handed to every driver that takes up its own. */
  readonly sessionOwnership?: ProviderSessionOwnership;
  /** The host's process authority clock, which Claude's pre-tool grants expire on. */
  readonly claudeAuthorityNow?: () => number;
  readonly isProjectConfinedPath?: (projectRoot: string, absolutePath: string) => boolean;
  /** The host's protected files and folders in force, as absolute paths at each level. */
  readonly protectedPaths?: () => OpenCodeProtectedPaths;
  readonly permissionPersistence: () => PermissionPersistence;
  readonly claudeInstances?: ReadonlyArray<ProviderInstance>;
  /**
   * A Claude account's current artifact delivery switch, read from the
   * journal at each call. Absent leaves artifact delivery off.
   */
  readonly claudeArtifactDelivery?: (instanceId: ProviderInstanceId) => boolean;
  /**
   * A Claude account's current Code Mode switch, read from the journal at each
   * launch. Absent leaves Code Mode off.
   */
  readonly claudeCodeMode?: (instanceId: ProviderInstanceId) => boolean;
  readonly claudeChromeAvailable?: () => Promise<boolean>;
  /** The person's runtime-turn count from Settings, read each time Claude starts a turn itself. */
  readonly runtimeTurnsPerTurn?: () => number;
  /** The person's current own-memory switch for a Claude Code or Codex account. */
  readonly providerOwnMemory?: (instanceId: ProviderInstanceId) => boolean;
  /** The provider's own MCP servers the person let into Plan, read at each launch. */
  readonly planMcpServers?: (provider: McpPlanServerProvider) => ReadonlyArray<string>;
  /** Host Claude env from the snapshot gate. Omit to use the last gated copy. */
  readonly claudeHostEnvironment?: NodeJS.ProcessEnv;
  /** Whether the host enforces Strict; read on Claude probes so Bedrock/custom routing works outside Strict. */
  readonly hostStrict?: () => boolean;
  readonly codexInstances?: ReadonlyArray<ProviderInstance>;
  readonly codexHostEnvironment?: NodeJS.ProcessEnv;
}

export class ProviderDriverConfigurationError extends Error {
  override readonly name = "ProviderDriverConfigurationError";
  readonly failure: ProviderFailure;

  constructor(message = "Provider driver configuration is invalid.") {
    super(message);
    this.failure = {
      category: "invalid-configuration",
      message,
    };
  }
}

export function makeProviderDriver(
  instance: ProviderInstance,
  options: ProviderDriverFactoryOptions,
): ProviderDriver {
  if (isMediaProfileDriverKind(instance.driverKind)) {
    throw new ProviderDriverConfigurationError();
  }
  if (isAcpAgentInstance(instance)) {
    if (options.acpProcess === undefined || options.acpHome === undefined) {
      throw new ProviderDriverConfigurationError();
    }
    const configuration = instance.configuration;
    const profile = accountAcpProfile(instance.driverKind, configuration.authentication);
    const managedHome = acpAccountHome(
      options.acpHome(instance.driverKind, instance.id),
      instance.id,
      configuration.authentication,
    );
    const driver = makeAcpDriver({
      profile,
      instanceId: instance.id,
      binaryPath: configuration.binaryPath,
      managedHome,
      process: options.acpProcess,
      runtimeRegistry: options.runtimeRegistry,
      runtimeLifecycle: createProviderRuntimeLifecyclePort(options.runtimeRegistry),
      ...(configuration.authentication === undefined
        ? {}
        : { authentication: configuration.authentication }),
      ...(configuration.googleCloud === undefined
        ? {}
        : { googleCloud: configuration.googleCloud }),
      ...(options.credentialResolver === undefined
        ? {}
        : { credentialResolver: options.credentialResolver }),
      permissionPersistence: options.permissionPersistence,
      ...(options.sessionOwnership === undefined
        ? {}
        : { sessionOwnership: options.sessionOwnership }),
      // Only the personal sign-in: the CLI's usage command follows the
      // computer's own account, so it cannot speak for any other instance.
      ...(instance.driverKind === "antigravity" &&
      (configuration.authentication === undefined ||
        configuration.authentication === "provider-owned")
        ? {
            usageLimitAfterRefusal: ({
              modelId,
              signal,
            }: {
              readonly modelId: string;
              readonly signal: AbortSignal;
            }) =>
              readAntigravityRefusalUsageLimit({
                binaryPath: configuration.binaryPath,
                modelId,
                signal,
              }),
          }
        : {}),
    });
    const credential = profile.process.hostAuthentication;
    if (instance.driverKind === "devin" && credential?.kind === "credential-file") {
      return {
        ...driver,
        contextFacts: makeDevinPlanUsageFacts({
          instanceId: instance.id,
          credentialPath: credential.defaultPath,
        }),
      };
    }
    if (instance.driverKind === "mistral-vibe") {
      return {
        ...driver,
        contextFacts: makeMistralVibeUsageFacts({
          instanceId: instance.id,
          ...(configuration.authentication === undefined
            ? {}
            : { authentication: configuration.authentication }),
          ...(options.credentialResolver === undefined
            ? {}
            : { credentialResolver: options.credentialResolver }),
        }),
      };
    }
    if (
      (instance.driverKind === "antigravity" &&
        configuration.authentication === "isolated-google") ||
      configuration.authentication === "isolated-account"
    ) {
      // A separate account never uses the shared login, logout or usage reader,
      // even on platforms (such as Windows) where browser sign-in is unavailable.
      const signInKind =
        instance.driverKind === "antigravity"
          ? "antigravity"
          : supportsIsolatedAcpSignIn(instance.driverKind, process.platform)
            ? instance.driverKind
            : undefined;
      const prepare =
        signInKind === undefined ? undefined : options.acpProcess.prepareAccountSignIn;
      const isolated =
        prepare === undefined || signInKind === undefined
          ? driver
          : withAccountSignIn(driver, {
              instanceId: instance.id,
              version: instance.version,
              kind: signInKind,
              prepare: prepare({
                kind: signInKind,
                binaryPath: configuration.binaryPath,
                managedHome,
              }),
            });
      if (instance.driverKind === "grok") {
        const prepareLaunch = options.acpProcess.prepareGrokPlanUsage?.({
          binaryPath: configuration.binaryPath,
          managedHome,
          isolated: true,
        });
        return {
          ...isolated,
          contextFacts: makeGrokPlanUsageFacts({
            instanceId: instance.id,
            binaryPath: configuration.binaryPath,
            authentication: configuration.authentication,
            grokHome: join(managedHome, ".grok"),
            ...(prepareLaunch === undefined ? {} : { prepareLaunch }),
          }),
        };
      }
      return isolated;
    }
    if (instance.driverKind === "grok") {
      const subscription =
        configuration.authentication === undefined ||
        configuration.authentication === "subscription";
      const account = subscription
        ? withAccountSignIn(driver, {
            instanceId: instance.id,
            version: instance.version,
            binaryPath: configuration.binaryPath,
            args: ["login", "--device-auth"],
            signOutArgs: ["logout"],
            sharedLogin: "grok",
            environment: sanitizeAcpEnvironment(profile, process.env, { managedHome }),
            codeEntry: false,
          })
        : driver;
      const prepareLaunch = options.acpProcess.prepareGrokPlanUsage?.({
        binaryPath: configuration.binaryPath,
        managedHome,
        isolated: false,
      });
      return {
        ...account,
        contextFacts: makeGrokPlanUsageFacts({
          instanceId: instance.id,
          binaryPath: configuration.binaryPath,
          ...(configuration.authentication === undefined
            ? {}
            : { authentication: configuration.authentication }),
          ...(prepareLaunch === undefined ? {} : { prepareLaunch }),
        }),
      };
    }
    if (instance.driverKind === "antigravity") {
      const personal =
        configuration.authentication === undefined ||
        configuration.authentication === "provider-owned";
      const account = personal
        ? withAccountSignIn(driver, {
            instanceId: instance.id,
            version: instance.version,
            binaryPath: configuration.binaryPath,
            args: ["login", "--no-browser"],
            signOutArgs: ["logout"],
            sharedLogin: "antigravity",
            environment: sanitizeAcpEnvironment(profile, process.env, { managedHome }),
            codeEntry: true,
          })
        : driver;
      return {
        ...account,
        contextFacts: makeAntigravityStatusLineUsageFacts({
          instanceId: instance.id,
          binaryPath: configuration.binaryPath,
          ...(configuration.authentication === undefined
            ? {}
            : { authentication: configuration.authentication }),
          ...(options.antigravityStatusLineBridge === undefined
            ? {}
            : { bridge: options.antigravityStatusLineBridge }),
        }),
      };
    }
    return driver;
  }
  if (isAddedAcpAgentInstance(instance)) {
    const install = instance.configuration.install;
    if (
      options.acpProcess === undefined ||
      options.acpHome === undefined ||
      install === undefined
    ) {
      throw new ProviderDriverConfigurationError(
        install === undefined ? `Install ${instance.displayName} before starting it.` : undefined,
      );
    }
    const hasPending = options.hasPendingAcpInstallScripts;
    return withAddedAcpAgentLaunch(
      makeAcpDriver({
        profile: addedAcpAgentProfile(instance),
        instanceId: instance.id,
        binaryPath: install.executable,
        managedHome: options.acpHome("acp-agent", instance.id),
        process: options.acpProcess,
        runtimeRegistry: options.runtimeRegistry,
        runtimeLifecycle: createProviderRuntimeLifecyclePort(options.runtimeRegistry),
        permissionPersistence: options.permissionPersistence,
      }),
      instance,
      hasPending === undefined
        ? undefined
        : {
            hasPendingInstallScripts: () => hasPending(instance),
          },
    );
  }
  const readPlanMcpServers = options.planMcpServers;
  switch (instance.driverKind) {
    case "opencode":
      if (instance.configuration.serverUrl !== undefined) {
        const credentials = options.credentialResolver;
        if (credentials === undefined)
          throw new ProviderDriverConfigurationError(
            "The OpenCode server password store is unavailable.",
          );
        return makeOpenCodeDriver({
          instanceId: instance.id,
          binaryPath: "",
          external: true,
          process: makeExternalOpenCodeProcess(instance.configuration.serverUrl, () =>
            credentials.resolve(instance.id),
          ),
          runtimeRegistry: options.runtimeRegistry,
          permissionPersistence: options.permissionPersistence,
          ...(options.protectedPaths === undefined
            ? {}
            : { protectedPaths: options.protectedPaths }),
        });
      }
      // Compatibility follows the version the process reads, not the
      // binary's file name: an OpenCode 1 install shares the name `opencode`
      // and is reported incompatible by the launch.
      return {
        ...makeOpenCodeDriver({
          ...(readPlanMcpServers === undefined
            ? {}
            : { planMcpServers: () => readPlanMcpServers("opencode") }),
          instanceId: instance.id,
          binaryPath: instance.configuration.binaryPath,
          process: options.openCodeProcess,
          runtimeRegistry: options.runtimeRegistry,
          permissionPersistence: options.permissionPersistence,
          ...(options.protectedPaths === undefined
            ? {}
            : { protectedPaths: options.protectedPaths }),
          ...(options.sessionOwnership === undefined
            ? {}
            : { sessionOwnership: options.sessionOwnership }),
        }),
        // Plan windows come from the account behind the CLI's own sign-in,
        // not from the runtime.
        contextFacts: makeOpenCodeGoUsageFacts({
          instanceId: instance.id,
          dataDirectory: openCodeDataDirectory(),
        }),
      };
    case "codex": {
      if (options.codexInstances === undefined) {
        throw new ProviderDriverConfigurationError();
      }
      if (codexAccountNeedsOwnHome(options.codexInstances, instance)) {
        throw new ProviderDriverConfigurationError(
          "This Codex account needs its own home directory.",
        );
      }
      const hostEnvironment = options.codexHostEnvironment ?? process.env;
      const inheritsHostOverlay = instance.configuration.codexHome === undefined;
      if (inheritsHostOverlay && hostCodexHomeOverlayIsRelative(hostEnvironment)) {
        throw new ProviderDriverConfigurationError(
          "Codex host home must be an absolute directory.",
        );
      }
      if (
        codexAccountOverlapsPeerHome(options.codexInstances, instance, homedir(), hostEnvironment)
      ) {
        throw new ProviderDriverConfigurationError(
          "Another Codex account already uses that home directory.",
        );
      }
      const codexHome = effectiveCodexAccountHome(instance, hostEnvironment, homedir());
      const readCodexOwnMemory = options.providerOwnMemory;
      const readProtectedPaths = options.protectedPaths;
      const codexEnvironment = codexAccountProcessEnvironment({
        binaryPath: instance.configuration.binaryPath,
        hostEnvironment,
        codexHome,
        ...(inheritsHostOverlay ? { inheritHostAuth: true } : {}),
      });
      const codexDriver = makeCodexDriver({
        ...(readPlanMcpServers === undefined
          ? {}
          : { planMcpServers: () => readPlanMcpServers("codex") }),
        ...(readCodexOwnMemory === undefined
          ? {}
          : { ownMemory: () => readCodexOwnMemory(instance.id) }),
        instanceId: instance.id,
        binaryPath: instance.configuration.binaryPath,
        process: options.codexProcess,
        ...(options.sessionOwnership === undefined
          ? {}
          : { sessionOwnership: options.sessionOwnership }),
        runtimeRegistry: options.runtimeRegistry,
        permissionPersistence: options.permissionPersistence,
        environment: codexEnvironment,
        strictEnvironment: (credentialPassThrough) =>
          codexAccountProcessEnvironment({
            binaryPath: instance.configuration.binaryPath,
            hostEnvironment,
            codexHome,
            ...(inheritsHostOverlay ? { inheritHostAuth: true } : {}),
            credentialPassThrough,
          }),
        openEnvironment: () =>
          openCodexAccountEnvironment({
            binaryPath: instance.configuration.binaryPath,
            hostEnvironment,
            codexHome,
            ...(inheritsHostOverlay ? { inheritHostAuth: true } : {}),
          }),
        ...(options.credentialResolver === undefined
          ? {}
          : { credentialResolver: options.credentialResolver }),
        ...(readProtectedPaths === undefined
          ? {}
          : { protectedSignIns: () => readProtectedPaths().atFullAccess }),
      });
      // Settings signs the account in with its own `codex login`, under its home.
      return withAccountSignIn(codexDriver, {
        instanceId: instance.id,
        version: instance.version,
        binaryPath: instance.configuration.binaryPath,
        args: CODEX_ACCOUNT_PROFILE.signInArgv,
        signOutArgs: ["logout"],
        environment: codexEnvironment,
        codeEntry: false,
      });
    }
    case "claude": {
      if (
        options.claudeProcess === undefined ||
        options.claudeSdk === undefined ||
        options.claudeResumeIdentityPort === undefined ||
        options.isProjectConfinedPath === undefined
      ) {
        throw new ProviderDriverConfigurationError();
      }
      // A missing snapshot would skip the secondary-account guard and let a
      // replayed directory-less instance launch against the default login.
      if (options.claudeInstances === undefined) {
        throw new ProviderDriverConfigurationError();
      }
      if (claudeAccountNeedsOwnConfigDirectory(options.claudeInstances, instance)) {
        throw new ProviderDriverConfigurationError(
          "This Claude account needs its own config directory.",
        );
      }
      const hostEnvironment = options.claudeHostEnvironment ?? lastClaudeHostEnvironmentSnapshot();
      // Isolated and directory-less API-key launches overwrite both
      // directory variables with absolute paths. Only the implicit
      // directory-less subscription account inherits the host overlay.
      const inheritsHostOverlay =
        instance.configuration.authentication === "subscription" &&
        instance.configuration.configDirectory === undefined;
      if (inheritsHostOverlay && hostClaudeDirectoryOverlayIsRelative(hostEnvironment)) {
        throw new ProviderDriverConfigurationError(
          "Claude host config directories must be absolute.",
        );
      }
      if (
        claudeAccountOverlapsPeerLaunchDirectory(
          options.claudeInstances,
          instance,
          homedir(),
          hostEnvironment,
        )
      ) {
        throw new ProviderDriverConfigurationError(
          "Another Claude account already uses that config directory.",
        );
      }
      // An API-key account stored before accounts carried a directory has
      // none on record. Resolving its leaf here gives the probe, the launch
      // and resume lookup one folder; the probe otherwise refused such an
      // account as "requires an assigned account directory".
      const configDirectory = effectiveClaudeAccountConfigDirectory(instance, homedir());
      const readArtifactDelivery = options.claudeArtifactDelivery;
      const readCodeMode = options.claudeCodeMode;
      const readClaudeOwnMemory = options.providerOwnMemory;
      const claudeDriver = makeClaudeDriver({
        ...(options.hostStrict === undefined ? {} : { hostStrict: options.hostStrict }),
        ...(readPlanMcpServers === undefined
          ? {}
          : { planMcpServers: () => readPlanMcpServers("claude") }),
        ...(options.runtimeTurnsPerTurn === undefined
          ? {}
          : { runtimeTurnsPerTurn: options.runtimeTurnsPerTurn }),
        ...(readClaudeOwnMemory === undefined
          ? {}
          : { ownMemory: () => readClaudeOwnMemory(instance.id) }),
        ...(readArtifactDelivery === undefined
          ? {}
          : { artifactDelivery: () => readArtifactDelivery(instance.id) }),
        ...(readCodeMode === undefined ? {} : { codeMode: () => readCodeMode(instance.id) }),
        ...(options.claudeChromeAvailable === undefined
          ? {}
          : { chromeAvailable: options.claudeChromeAvailable }),
        gitIdentity: readClaudeGitIdentity,
        instanceId: instance.id,
        binaryPath: instance.configuration.binaryPath,
        authentication: instance.configuration.authentication,
        ...(instance.configuration.gatewayBaseUrl === undefined
          ? {}
          : { gatewayBaseUrl: instance.configuration.gatewayBaseUrl }),
        ...(configDirectory === undefined ? {} : { configDirectory }),
        // Every Claude account's directory by the rule its launch uses, so a
        // thread moved between two of them can carry its session across.
        accountDirectory: (instanceId) => {
          const peer = options.claudeInstances?.find(
            (candidate) => String(candidate.id) === String(instanceId),
          );
          if (peer === undefined || peer.driverKind !== "claude") return undefined;
          const hostDirectory = hostEnvironment.CLAUDE_CONFIG_DIR?.trim();
          return (
            effectiveClaudeAccountConfigDirectory(peer, homedir()) ??
            (hostDirectory !== undefined && isAbsolute(hostDirectory)
              ? hostDirectory
              : join(homedir(), ".claude"))
          );
        },
        process: options.claudeProcess,
        sdk: options.claudeSdk,
        ...(options.claudeRuntimeNetwork === undefined
          ? {}
          : { runtimeNetwork: options.claudeRuntimeNetwork }),
        ...(options.claudeServerAccess === undefined
          ? {}
          : { serverAccess: options.claudeServerAccess }),
        runtimeRegistry: options.runtimeRegistry,
        runtimeLifecycle: createProviderRuntimeLifecyclePort(options.runtimeRegistry),
        resumeIdentityPort: options.claudeResumeIdentityPort,
        ...(options.claudeAuthorityNow === undefined
          ? {}
          : { authorityNow: options.claudeAuthorityNow }),
        permissionPersistence: options.permissionPersistence,
        isProjectConfinedPath: options.isProjectConfinedPath,
        ...(options.credentialResolver === undefined
          ? {}
          : { credentialResolver: options.credentialResolver }),
      });
      // An API-key or gateway account has nothing to sign in. A subscription account signs
      // in with its own `claude auth login`: an extra account under its
      // directory with inherited Claude credentials dropped, the implicit
      // first account as the person's own terminal would run it.
      if (instance.configuration.authentication !== "subscription") return claudeDriver;
      return withAccountSignIn(claudeDriver, {
        instanceId: instance.id,
        version: instance.version,
        binaryPath: instance.configuration.binaryPath,
        args: CLAUDE_ACCOUNT_PROFILE.signInArgv,
        signOutArgs: ["auth", "logout"],
        environment:
          configDirectory === undefined
            ? hostEnvironment
            : isolatedClaudeAccountEnvironment({
                hostEnvironment,
                configDirectory,
                authentication: "subscription",
              }),
        codeEntry: true,
      });
    }
    case "pi":
      if (options.piProcess === undefined || options.piHome === undefined) {
        throw new ProviderDriverConfigurationError();
      }
      return makePiDriver({
        instanceId: instance.id,
        binaryPath: instance.configuration.binaryPath,
        piHome: options.piHome(instance.id),
        process: options.piProcess,
        runtimeRegistry: options.runtimeRegistry,
        runtimeLifecycle: createProviderRuntimeLifecyclePort(options.runtimeRegistry),
      });
    case "oh-my-pi":
      if (options.ohMyPiProcess === undefined || options.ohMyPiHome === undefined) {
        throw new ProviderDriverConfigurationError();
      }
      return makeOhMyPiDriver({
        instanceId: instance.id,
        binaryPath: instance.configuration.binaryPath,
        managedHome: options.ohMyPiHome(instance.id),
        supportedVersion: instance.configuration.supportedVersion,
        process: options.ohMyPiProcess,
        runtimeLifecycle: createProviderRuntimeLifecyclePort(options.runtimeRegistry),
        runtimeRegistry: options.runtimeRegistry,
      });
    case "ollama":
      // Ollama supplies only its endpoint through the provider-sdk harness
      // endpoint port; the host runs its sessions on the harness loop.
      return runOnNativeHarness(
        makeOllamaDriver({
          instanceId: instance.id,
          configuration: instance.configuration,
          runtimeRegistry: options.runtimeRegistry,
          modelSilenceMs: modelSilenceMsFrom(options.nativeHarness),
          ...(options.ollamaFetch === undefined ? {} : { fetch: options.ollamaFetch }),
        }),
        {
          instanceId: instance.id,
          runtimeRegistry: options.runtimeRegistry,
          ...(options.nativeHarnessTranscripts === undefined
            ? {}
            : { transcripts: options.nativeHarnessTranscripts }),
          ...(options.nativeHarness === undefined ? {} : { harness: options.nativeHarness }),
        },
      );
    default:
      throw new ProviderDriverConfigurationError();
  }
}

/**
 * A Codex account's launch environment outside Strict, for its turns and its
 * provider terminal alike.
 */
export function openCodexAccountEnvironment(input: {
  readonly binaryPath: string;
  readonly hostEnvironment: NodeJS.ProcessEnv;
  readonly codexHome: string;
  readonly inheritHostAuth?: true;
}): NodeJS.ProcessEnv {
  return codexAccountProcessEnvironment({
    ...input,
    strict: false,
  });
}

/**
 * The folder a Codex account runs against: its own, else the host's
 * `CODEX_HOME` overlay, else the default. The launch and the tooling commands
 * a person runs on the account both read it here, so they name one folder.
 */
export function effectiveCodexAccountHome(
  instance: Extract<ProviderInstance, { readonly driverKind: "codex" }>,
  hostEnvironment: NodeJS.ProcessEnv,
  homeDirectory: string,
): string {
  return (
    instance.configuration.codexHome ??
    hostDirectoryOrDefault(hostEnvironment.CODEX_HOME) ??
    defaultProviderAccountDirectory(CODEX_ACCOUNT_PROFILE, homeDirectory)
  );
}

function hostDirectoryOrDefault(directory: string | undefined): string | undefined {
  const trimmed = directory?.trim();
  if (trimmed === undefined || trimmed.length === 0 || !isAbsolute(trimmed)) return undefined;
  return trimmed;
}
