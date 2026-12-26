import {
  OH_MY_PI_MINIMUM_VERSION,
  isOutsideDriverProviderInstance,
} from "@octant/contracts/providers";
import type { VideoProviderConfiguration } from "./configuration/configurationValues";
import {
  acpAgentChangeCommandKind,
  acpAgentCreateCommandKind,
  acpAgentKindOfConfiguration,
  acpAgentProfile,
  decodeProviderInstanceId,
  decodeProviderFailure,
  type AcpAgentConfiguration,
  type AcpAgentKind,
  type AgentEligibleModelRef,
  type HiddenProviderModelRef,
  type AnthropicCompatibleProviderConfiguration,
  type AmazonBedrockProviderConfiguration,
  type AzureFoundryProviderConfiguration,
  type BflImageProviderConfiguration,
  type ClaudeProviderConfiguration,
  type CodexProviderConfiguration,
  type IdeogramImageProviderConfiguration,
  type GeminiImageProviderConfiguration,
  type OpenAiCompatibleProviderConfiguration,
  type OpenAiImageProviderConfiguration,
  type OllamaProviderConfiguration,
  type OhMyPiProviderConfiguration,
  type OutsideHarnessEndpointProviderConfiguration,
  type OutsideImageProviderConfiguration,
  type OutsideVideoProviderConfiguration,
  type PiProviderConfiguration,
  type PermissionPersistence,
  type ProviderDefaults,
  type ProviderDataTags,
  type ProviderFailure,
  type ProviderModel,
  type ProviderInstanceId,
  type ThreadNativeSetupChoice,
  type ProviderModelId,
  type ProviderAuthenticationAttempt,
  type ProviderObservedState,
  type ProviderProcessDiagnostic,
  type ProviderInstance,
  type ProviderRegistryCommand,
  type ProviderRegistryCommandResult,
  type ProviderRegistrySnapshot,
} from "@octant/contracts";
import {
  createProviderClient,
  ProviderClientFailure,
  type ProviderClient,
} from "@octant/client-runtime/provider-client";
import {
  claudeAccountUsesStoredKey,
  isAcpAgentInstance,
  providerLatestVersionNpmPackage,
  isVideoProfileDriverKind,
} from "@octant/domain";
import { parseClaudeAccountAccent } from "./configuration/claudeAccountValues";
import { runProviderOAuthCommand } from "./providerOAuthClient";
import type { ProviderOAuthCommand } from "./ProviderOAuthSignIn";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { providerWithheldReason } from "./providerSettingsPresentation";
import { useRetainedRecord } from "../polling/useRetainedRecord";
import { isKeyringAdvice } from "@octant/domain/keyring-advice";
import { failureMessage } from "../lib/failureMessage";
import { getInjectedHostBridge, type ProviderCredentialStatus } from "../shell/hostBridge";

import type { ProviderKeyHost } from "./providerKeyHost";
const PROVIDER_UNAVAILABLE = "Octant Provider service is unavailable.";
// A browser never holds the host's bridge secret, so only the host-local
// command or the desktop's own window can put a key in the credential store.
const BROWSER_CANNOT_SAVE_KEYS =
  "This window cannot save provider keys. On that computer, run `octant provider key set <provider>`, or use the desktop app.";

export type ProviderControllerStatus = "loading" | "ready" | "disconnected";

/** A person's step for an added ACP agent, as Settings sends it. */
export type AcpAgentStep =
  | {
      readonly kind: "add";
      readonly source:
        | { readonly kind: "registry"; readonly registryId: string }
        | {
            readonly kind: "local";
            readonly displayName: string;
            readonly command: string;
            readonly args: ReadonlyArray<string>;
          };
    }
  | {
      readonly kind: "install" | "trust" | "untrust" | "enable" | "disable" | "remove";
      readonly instanceId: ProviderInstanceId;
    };

export type ProviderAuthenticationOutcome =
  | "completed"
  | "pending"
  | "failed"
  | { readonly nextUserCode: string };

export interface ProviderControllerOptions {
  readonly client?: ProviderClient;
  /** Pass `null` when targeting a remote computer without credential access so
   * the controller never falls back to the local desktop bridge. */
  readonly hostBridge?: ProviderKeyHost | null;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
}

export interface TransientProviderCredential {
  readonly value: string;
  readonly clear: () => void;
}

const emptyDefaults: ProviderDefaults = {
  permissionPersistence: "current-session",
  version: 0 as ProviderDefaults["version"],
};
const settledMutationQueue = Promise.resolve();

function findProvider(current: ProviderRegistrySnapshot, instanceId: ProviderInstanceId) {
  return current.instances.find((instance) => instance.id === instanceId);
}

/** What one explicit "Verify tools" request found, or "failed" when it could not run. */
export type ModelToolVerification = "supported" | "unsupported" | "failed";

/**
 * A tool check with what stopped it, for a surface that says why a model
 * stayed Chat only next to that model rather than in the page alert.
 */
export type ModelToolCheck =
  | { readonly outcome: "supported" | "unsupported" }
  | { readonly outcome: "failed"; readonly failure?: ProviderProbeFailure };

/**
 * The last connection check that failed for an instance, as the probe command
 * answered it. The host keeps only a generic observation for some failures (a
 * protocol failure is stored as degraded with "Provider probe failed."), so
 * Settings keeps the precise answer here until the instance is checked again,
 * changes, or goes away. Presentation only: it never authorizes anything.
 */
export interface ProviderProbeFailure {
  readonly category: ProviderFailure["category"];
  readonly message: string;
  readonly reason?: ProviderFailure["reason"];
  readonly failedAt: string;
}

/**
 * Fold the catalog's user-maintained model facts into a probe observation.
 *
 * Model `dataTags` and a person's context window override live on the
 * catalog, not on a probe result; Project provider policy reads the tags and
 * Settings shows the override. Both the authoritative and the presentation
 * observations carry them so every surface reads the same facts.
 */
function withCatalogModelTags(
  observed: ProviderObservedState,
  catalogModels: ReadonlyMap<string, ProviderModel> | undefined,
): ProviderObservedState {
  if (catalogModels === undefined) return observed;
  return {
    ...observed,
    models: observed.models.map((model) => {
      const cataloged = catalogModels.get(String(model.id));
      if (cataloged === undefined) return model;
      const { contextWindowOverride: _observedOverride, ...rest } = model;
      return {
        ...rest,
        ...(cataloged.dataTags === undefined ? {} : { dataTags: cataloged.dataTags }),
        ...(cataloged.contextWindowOverride === undefined
          ? {}
          : { contextWindowOverride: cataloged.contextWindowOverride }),
      };
    }),
  };
}

function configurationAuthentication(instance: ProviderInstance): string | undefined {
  return "authentication" in instance.configuration
    ? instance.configuration.authentication
    : undefined;
}

function usesSubscriptionAuthentication(instance: ProviderInstance): boolean {
  return configurationAuthentication(instance) === "subscription";
}

const NO_PROVIDER_INSTANCES: ReadonlyArray<ProviderInstance> = [];

function apiKeyLabel(kind: AcpAgentKind): string {
  return acpAgentProfile(kind).apiKeyLabel ?? "API key";
}

export function useProviderController(options: ProviderControllerOptions) {
  const hostBridge =
    options.hostBridge === undefined
      ? typeof window === "undefined"
        ? undefined
        : getInjectedHostBridge(window)
      : (options.hostBridge ?? undefined);
  const fallbackClient = useMemo(
    () =>
      options.serverUrl !== undefined && options.windowCapability !== undefined
        ? createProviderClient({
            baseUrl: options.serverUrl,
            fetch: globalThis.fetch,
            windowCapability: options.windowCapability,
          })
        : undefined,
    [options.serverUrl, options.windowCapability],
  );
  const client = options.client ?? fallbackClient;
  const mounted = useRef(true);
  const authoritative = useRef<ProviderRegistrySnapshot | undefined>(undefined);
  // Settings should keep its geometry while a probe replaces an observation,
  // but the provider registry must still clear that observation immediately
  // so no stale capability can authorize a turn. Keep this second projection
  // presentation-only and reconcile it whenever authoritative state changes.
  const pendingProbes = useRef(new Map<ProviderInstanceId, symbol>());
  const presentationObserved = useRef(new Map<ProviderInstanceId, ProviderObservedState>());
  const mutationQueue = useRef(settledMutationQueue);
  const credentialCleanupRequired = useRef<Set<ProviderInstanceId>>(new Set());
  const credentialStatusUnconfirmed = useRef<Set<ProviderInstanceId>>(new Set());
  const [snapshot, setSnapshot] = useState<ProviderRegistrySnapshot>();
  const [latestVersions, setLatestVersions] = useState<ReadonlyMap<ProviderInstanceId, string>>(
    new Map(),
  );
  const latestVersionChecked = useRef(new Set<ProviderInstanceId>());
  const [observedSnapshot, setObservedSnapshot] = useState<
    ReadonlyMap<ProviderInstanceId, ProviderObservedState>
  >(new Map());
  const [presentationObservedSnapshot, setPresentationObservedSnapshot] = useState<
    ReadonlyMap<ProviderInstanceId, ProviderObservedState>
  >(new Map());
  const [status, setStatus] = useState<ProviderControllerStatus>("loading");
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [probingIds, setProbingIds] = useState<ReadonlySet<ProviderInstanceId>>(new Set());
  const [updatingIds, setUpdatingIds] = useState<ReadonlySet<ProviderInstanceId>>(new Set());
  const [probeFailures, setProbeFailures] = useState<
    ReadonlyMap<ProviderInstanceId, ProviderProbeFailure>
  >(new Map());

  const install = useCallback((value: ProviderRegistrySnapshot) => {
    for (const instanceId of credentialStatusUnconfirmed.current) {
      const instance = findProvider(value, instanceId);
      if (instance === undefined || !usesSubscriptionAuthentication(instance)) {
        credentialStatusUnconfirmed.current.delete(instanceId);
      }
    }
    authoritative.current = value;
    const nextPresentation = new Map<ProviderInstanceId, ProviderObservedState>();
    const nextObserved = new Map<ProviderInstanceId, ProviderObservedState>();
    const preserved = pendingProbes.current;
    const instanceIds = new Set(value.instances.map((instance) => instance.id));
    const catalogModels = new Map(
      (value.catalogs ?? []).map((catalog) => [
        String(catalog.instanceId),
        new Map(catalog.models.map((model) => [String(model.id), model] as const)),
      ]),
    );
    for (const observed of value.observedStates) {
      const tags = catalogModels.get(String(observed.instanceId));
      nextObserved.set(observed.instanceId, withCatalogModelTags(observed, tags));
      nextPresentation.set(observed.instanceId, withCatalogModelTags(observed, tags));
    }
    for (const instanceId of preserved.keys()) {
      if (!instanceIds.has(instanceId) || nextPresentation.has(instanceId)) continue;
      const prior = presentationObserved.current.get(instanceId);
      if (prior !== undefined) nextPresentation.set(instanceId, prior);
    }
    presentationObserved.current = nextPresentation;
    if (!mounted.current) return;
    // A kept failure describes the observation the failed check left behind.
    // Once that observation is gone (the instance changed, was removed, or is
    // being checked again) the failure no longer describes anything.
    setProbeFailures((current) => {
      if (current.size === 0) return current;
      let changed = false;
      const next = new Map(current);
      for (const instanceId of current.keys()) {
        if (instanceIds.has(instanceId) && nextObserved.has(instanceId)) continue;
        if (preserved.has(instanceId)) continue;
        next.delete(instanceId);
        changed = true;
      }
      return changed ? next : current;
    });
    setObservedSnapshot(new Map(nextObserved));
    setPresentationObservedSnapshot(new Map(nextPresentation));
    setSnapshot(value);
    setStatus("ready");
  }, []);

  const load = useCallback(async () => {
    if (client === undefined) {
      setStatus("disconnected");
      setMessage("Provider authority is unavailable for this window.");
      return false;
    }
    setStatus("loading");
    const cleanupIds = [...credentialCleanupRequired.current];
    const cleanupAttempted = cleanupIds.length > 0;
    let statusVerificationCompleted = false;
    let cleanupFailed = credentialCleanupRequired.current.size > 0 && hostBridge === undefined;
    let statusUnconfirmed =
      credentialStatusUnconfirmed.current.size > 0 && hostBridge === undefined;
    if (hostBridge !== undefined) {
      const cleanupResults = await Promise.all(
        cleanupIds.map(async (instanceId) => {
          try {
            await hostBridge.clearProviderCredential(instanceId);
            credentialCleanupRequired.current.delete(instanceId);
            return true;
          } catch {
            return false;
          }
        }),
      );
      cleanupFailed = cleanupResults.some((cleaned) => !cleaned);
    }
    try {
      const loaded = await client.bootstrap();
      if (hostBridge !== undefined) {
        const subscriptionProviders = loaded.instances.filter(usesSubscriptionAuthentication);
        const credentialStatuses = await Promise.all(
          subscriptionProviders.map(async (instance) => {
            try {
              return await hostBridge.providerCredentialStatus(instance.id);
            } catch {
              return "unavailable" as const;
            }
          }),
        );
        for (const [index, status] of credentialStatuses.entries()) {
          const instance = subscriptionProviders[index];
          if (instance === undefined) continue;
          const instanceId = instance.id;
          if (status === "stored") {
            credentialCleanupRequired.current.add(instanceId);
            credentialStatusUnconfirmed.current.delete(instanceId);
            cleanupFailed = true;
          } else if (status === "missing") {
            credentialCleanupRequired.current.delete(instanceId);
            statusVerificationCompleted =
              credentialStatusUnconfirmed.current.delete(instanceId) || statusVerificationCompleted;
          } else {
            credentialStatusUnconfirmed.current.add(instanceId);
            statusUnconfirmed = true;
          }
        }
      }
      install(loaded);
      if (statusUnconfirmed) {
        setMessage(
          "Provider credential status could not be verified. Retry from the Octant app on that computer before removing this provider.",
        );
      } else if (cleanupFailed) {
        setMessage(
          "Stored provider credential cleanup is still required. Retry cleanup or remove the provider from the Octant app on that computer.",
        );
      } else if (cleanupAttempted) {
        setMessage(
          "Stored provider credential cleanup completed. Review the provider before retrying.",
        );
      } else if (statusVerificationCompleted) {
        setMessage("Provider credential status was verified. Review the provider before retrying.");
      } else {
        setMessage(undefined);
      }
      return !cleanupFailed && !statusUnconfirmed;
    } catch (error) {
      if (mounted.current) {
        setStatus("disconnected");
        setMessage(failureMessage(error, PROVIDER_UNAVAILABLE));
      }
      return false;
    }
  }, [client, hostBridge, install]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  // Read-only "newest release" lookup, asked for by the Providers settings page
  // and never at startup or discovery. Once per instance per session; the host
  // caches the answer for a day and answers nothing when offline, so a miss is
  // silent.
  const checkLatestVersions = useCallback(() => {
    const current = authoritative.current;
    if (client === undefined || current === undefined) return;
    for (const instance of current.instances) {
      if (
        !instance.enabled ||
        (instance.driverKind === "opencode" && instance.configuration.serverUrl !== undefined) ||
        providerLatestVersionNpmPackage(instance.driverKind) === undefined ||
        latestVersionChecked.current.has(instance.id)
      ) {
        continue;
      }
      latestVersionChecked.current.add(instance.id);
      void client
        .execute({ kind: "check-provider-latest-version", instanceId: instance.id })
        .then((result) => {
          if (
            result.kind !== "provider-latest-version" ||
            result.latestVersion === undefined ||
            !mounted.current
          ) {
            return;
          }
          const latestVersion = result.latestVersion;
          setLatestVersions((versions) => new Map(versions).set(instance.id, latestVersion));
        })
        .catch(() => undefined);
    }
  }, [client]);

  const recoverRegistryFailure = useCallback(
    async (error: unknown, fixedMessage?: string) => {
      if (client === undefined) return;
      // For invalid-configuration errors (domain policy rejections), surface
      // the actionable domain text (e.g. "Azure AI Foundry base URL must end
      // with the /openai/v1/ path.") alongside the fixed message so the user
      // knows which field to fix. Other error categories keep the fixed
      // message only to avoid leaking internal diagnostics.
      const domainDetail = domainValidationMessage(error);
      const message =
        fixedMessage === undefined
          ? failureMessage(error, PROVIDER_UNAVAILABLE)
          : domainDetail.length > 0
            ? `${fixedMessage} ${domainDetail}`
            : fixedMessage;
      try {
        install(await client.bootstrap());
        if (mounted.current) {
          setMessage(
            `${message} The current provider state was reloaded; review it before retrying.`,
          );
        }
      } catch {
        if (mounted.current) {
          setStatus("disconnected");
          setMessage(message);
        }
      }
    },
    [client, install],
  );

  const applyCommandResult = useCallback(
    (result: ProviderRegistryCommandResult) => {
      const current = authoritative.current;
      if (current === undefined) return;
      if (
        result.kind !== "provider-authentication-completed" &&
        result.kind !== "provider-cli-signed-out"
      ) {
        applyResult(result, current, install);
        return;
      }
      // One login can change several rows. A late probe must not restore the
      // previous account's readiness or models, even for presentation.
      const ids = new Set(result.affectedInstanceIds ?? [result.instanceId]);
      for (const id of ids) pendingProbes.current.delete(id);
      if (mounted.current)
        setProbingIds((current) => new Set([...current].filter((id) => !ids.has(id))));
      install({
        ...current,
        catalogs: (current.catalogs ?? []).filter((item) => !ids.has(item.instanceId)),
        observedStates: current.observedStates.filter((item) => !ids.has(item.instanceId)),
      });
    },
    [install],
  );

  const execute = useCallback(
    (build: (current: ProviderRegistrySnapshot) => ProviderRegistryCommand | undefined) =>
      queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, async () => {
        if (client === undefined || authoritative.current === undefined) return false;
        const command = build(authoritative.current);
        if (command === undefined) return false;
        try {
          applyCommandResult(await client.execute(command));
          return true;
        } catch (error) {
          await recoverRegistryFailure(error);
          return false;
        }
      }),
    [applyCommandResult, client, recoverRegistryFailure],
  );

  const create = useCallback(
    (
      driverKind: "opencode" | "codex" | "pi" | "oh-my-pi",
      displayName: string,
      binaryPath: string,
      accent?: string,
      external?: { readonly serverUrl: string; readonly credential: TransientProviderCredential },
    ) => {
      if (driverKind === "opencode" && external !== undefined) {
        const instanceId = decodeProviderInstanceId(crypto.randomUUID());
        return queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, () =>
          withTransientCredential(external.credential, async (password) => {
            if (!hostBridge || !password || !client || !authoritative.current) {
              if (mounted.current) setMessage("Enter the server password in the desktop app.");
              return false;
            }
            const current = authoritative.current;
            try {
              applyResult(
                await client.execute({
                  kind: "create-opencode-provider",
                  instanceId,
                  expectedVersion: 0 as ProviderDefaults["version"],
                  displayName,
                  binaryPath: "",
                  serverUrl: external.serverUrl,
                }),
                current,
                install,
              );
            } catch (error) {
              await recoverRegistryFailure(error);
              return false;
            }
            try {
              await hostBridge.addProviderApiKey(instanceId, password);
              return true;
            } catch (error) {
              if (mounted.current)
                setMessage(
                  storeFailureMessage(
                    "Octant added the account but could not save the server password.",
                    error,
                  ),
                );
              return false;
            }
          }),
        );
      }
      return execute(() => {
        const instanceId = decodeProviderInstanceId(crypto.randomUUID());
        const expectedVersion = 0 as ProviderDefaults["version"];
        if (driverKind === "pi") {
          return {
            kind: "create-pi-provider",
            instanceId,
            expectedVersion,
            displayName,
            configuration: { kind: "pi-rpc", binaryPath },
          };
        }
        if (driverKind === "oh-my-pi") {
          return {
            kind: "create-oh-my-pi-provider",
            instanceId,
            expectedVersion,
            displayName,
            configuration: {
              kind: "oh-my-pi-rpc",
              binaryPath,
              // Manual setup and discovery use the same minimum for turn execution.
              supportedVersion: OH_MY_PI_MINIMUM_VERSION,
            },
          };
        }
        return {
          kind: driverKind === "opencode" ? "create-opencode-provider" : "create-codex-provider",
          instanceId,
          expectedVersion,
          displayName,
          binaryPath,
          ...(driverKind === "codex" && parseClaudeAccountAccent(accent ?? "") !== undefined
            ? { accent: parseClaudeAccountAccent(accent ?? "") }
            : {}),
        };
      });
    },
    [execute, hostBridge, client, install, recoverRegistryFailure],
  );
  /**
   * Creates any ACP agent from its configuration. An API-key posture stores
   * the key only after the instance exists, so a refused create leaves no
   * secret behind.
   */
  const createAcpAgent = useCallback(
    (
      displayName: string,
      configuration: AcpAgentConfiguration,
      credential: TransientProviderCredential,
    ) => {
      const instanceId = decodeProviderInstanceId(crypto.randomUUID());
      const kind = acpAgentKindOfConfiguration(configuration.kind);
      const usesKey = configuration.authentication === "api-key";
      return queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, () =>
        withTransientCredential(credential, async (credentialValue) => {
          const keyHost = usesKey ? hostBridge : undefined;
          if (usesKey && keyHost === undefined) {
            if (mounted.current) {
              setMessage(BROWSER_CANNOT_SAVE_KEYS);
            }
            return false;
          }
          if (usesKey && credentialValue.length === 0) {
            if (mounted.current) {
              setMessage(`Enter the ${apiKeyLabel(kind)} before creating this provider.`);
            }
            return false;
          }
          const current = authoritative.current;
          if (client === undefined || current === undefined) return false;
          let created = false;
          try {
            applyResult(
              await client.execute({
                kind: acpAgentCreateCommandKind(kind),
                instanceId,
                expectedVersion: 0 as ProviderDefaults["version"],
                displayName,
                configuration,
              }),
              current,
              install,
            );
            created = true;
            if (keyHost !== undefined) {
              await keyHost.addProviderApiKey(instanceId, credentialValue);
            }
            return true;
          } catch (error) {
            if (keyHost !== undefined && created) {
              if (mounted.current) {
                setMessage(
                  storeFailureMessage(
                    "The provider was created, but its credential could not be stored.",
                    error,
                  ),
                );
              }
            } else {
              await recoverRegistryFailure(error, "Provider configuration could not be created.");
            }
            return false;
          }
        }),
      );
    },
    [client, hostBridge, install, recoverRegistryFailure],
  );
  const createOpenAiCompatible = useCallback(
    (
      displayName: string,
      configuration: OpenAiCompatibleProviderConfiguration,
      credential: TransientProviderCredential,
      // A sign-in offer names the instance up front so its row can begin the
      // sign-in the moment the instance exists.
      preassignedInstanceId?: ProviderInstanceId,
    ) => {
      const instanceId = preassignedInstanceId ?? decodeProviderInstanceId(crypto.randomUUID());
      return queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, () =>
        withTransientCredential(credential, async (credentialValue) => {
          const current = authoritative.current;
          if (client === undefined || current === undefined) return false;
          try {
            applyResult(
              await client.execute({
                kind: "create-openai-compatible-provider",
                instanceId,
                expectedVersion: 0 as ProviderDefaults["version"],
                displayName,
                configuration,
              }),
              current,
              install,
            );
          } catch (error) {
            await recoverRegistryFailure(error, "Provider configuration could not be created.");
            return false;
          }
          if (configuration.authentication !== "bearer" || credentialValue.length === 0) {
            return true;
          }
          if (hostBridge === undefined) {
            if (mounted.current) {
              setMessage(BROWSER_CANNOT_SAVE_KEYS);
            }
            return false;
          }
          try {
            await hostBridge.addProviderApiKey(instanceId, credentialValue);
            return true;
          } catch (storeError) {
            if (mounted.current) {
              setMessage(
                storeFailureMessage(
                  "The provider was created, but its credential could not be stored.",
                  storeError,
                ),
              );
            }
            return false;
          }
        }),
      );
    },
    [client, hostBridge, install, recoverRegistryFailure],
  );
  /**
   * Adds a provider from an admitted outside driver, a harness endpoint or an
   * image generator by the configuration's kind. The host creates it off; a
   * key the person entered goes to the host's keychain right after, and only
   * for a provider that sends one.
   */
  const createOutsideProvider = useCallback(
    (
      displayName: string,
      configuration:
        | OutsideHarnessEndpointProviderConfiguration
        | OutsideImageProviderConfiguration
        | OutsideVideoProviderConfiguration,
      credential: TransientProviderCredential,
    ) => {
      const instanceId = decodeProviderInstanceId(crypto.randomUUID());
      return queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, () =>
        withTransientCredential(credential, async (credentialValue) => {
          const sendsKey = configuration.key !== undefined && credentialValue.length > 0;
          if (sendsKey && hostBridge === undefined) {
            if (mounted.current) setMessage(BROWSER_CANNOT_SAVE_KEYS);
            return false;
          }
          const current = authoritative.current;
          if (client === undefined || current === undefined) return false;
          try {
            const common = {
              instanceId,
              expectedVersion: 0 as ProviderDefaults["version"],
              displayName,
            };
            applyResult(
              await client.execute(
                configuration.kind === "outside-image"
                  ? { kind: "create-outside-image-provider", ...common, configuration }
                  : configuration.kind === "outside-video"
                    ? { kind: "create-outside-video-provider", ...common, configuration }
                    : {
                        kind: "create-outside-harness-endpoint-provider",
                        ...common,
                        configuration,
                      },
              ),
              current,
              install,
            );
          } catch (error) {
            await recoverRegistryFailure(error, "Provider configuration could not be created.");
            return false;
          }
          if (!sendsKey || hostBridge === undefined) return true;
          try {
            await hostBridge.addProviderApiKey(instanceId, credentialValue);
            return true;
          } catch (storeError) {
            if (mounted.current) {
              setMessage(
                storeFailureMessage(
                  "The provider was created, but its credential could not be stored.",
                  storeError,
                ),
              );
            }
            return false;
          }
        }),
      );
    },
    [client, hostBridge, install, recoverRegistryFailure],
  );
  const createAnthropicCompatible = useCallback(
    (
      displayName: string,
      configuration: AnthropicCompatibleProviderConfiguration,
      credential: TransientProviderCredential,
    ) => {
      const instanceId = decodeProviderInstanceId(crypto.randomUUID());
      return queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, () =>
        withTransientCredential(credential, async (credentialValue) => {
          const current = authoritative.current;
          if (client === undefined || current === undefined) return false;
          try {
            applyResult(
              await client.execute({
                kind: "create-anthropic-compatible-provider",
                instanceId,
                expectedVersion: 0 as ProviderDefaults["version"],
                displayName,
                configuration,
              }),
              current,
              install,
            );
          } catch (error) {
            await recoverRegistryFailure(error, "Provider configuration could not be created.");
            return false;
          }
          if (configuration.authentication === "none" || credentialValue.length === 0) {
            return true;
          }
          if (hostBridge === undefined) {
            if (mounted.current) {
              setMessage(BROWSER_CANNOT_SAVE_KEYS);
            }
            return false;
          }
          try {
            await hostBridge.addProviderApiKey(instanceId, credentialValue);
            return true;
          } catch (storeError) {
            if (mounted.current) {
              setMessage(
                storeFailureMessage(
                  "The provider was created, but its credential could not be stored.",
                  storeError,
                ),
              );
            }
            return false;
          }
        }),
      );
    },
    [client, hostBridge, install, recoverRegistryFailure],
  );
  const createAzureFoundry = useCallback(
    (
      displayName: string,
      configuration: AzureFoundryProviderConfiguration,
      credential: TransientProviderCredential,
    ) => {
      const instanceId = decodeProviderInstanceId(crypto.randomUUID());
      return queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, () =>
        withTransientCredential(credential, async (credentialValue) => {
          // Foundry requires an API key. A browser cannot store one, so there
          // the endpoint is saved without it and reads Needs key until the key
          // is added in the desktop app; a key typed into a browser is refused
          // rather than silently dropped.
          if (hostBridge === undefined && credentialValue.length > 0) {
            if (mounted.current) {
              setMessage(BROWSER_CANNOT_SAVE_KEYS);
            }
            return false;
          }
          if (hostBridge !== undefined && credentialValue.length === 0) {
            if (mounted.current) {
              setMessage("Enter an Azure AI Foundry API key before creating this provider.");
            }
            return false;
          }
          const current = authoritative.current;
          if (client === undefined || current === undefined) return false;
          try {
            applyResult(
              await client.execute({
                kind: "create-azure-foundry-provider",
                instanceId,
                expectedVersion: 0 as ProviderDefaults["version"],
                displayName,
                configuration,
              }),
              current,
              install,
            );
          } catch (error) {
            await recoverRegistryFailure(error, "Provider configuration could not be created.");
            return false;
          }
          if (hostBridge === undefined) return true;
          try {
            await hostBridge.addProviderApiKey(instanceId, credentialValue);
            return true;
          } catch (storeError) {
            if (mounted.current) {
              setMessage(
                storeFailureMessage(
                  "The provider was created, but its credential could not be stored.",
                  storeError,
                ),
              );
            }
            return false;
          }
        }),
      );
    },
    [client, hostBridge, install, recoverRegistryFailure],
  );
  const createKeyedImageProfile = useCallback(
    (
      missingKeyMessage: string,
      buildCommand: (
        instanceId: ProviderInstanceId,
        expectedVersion: ProviderDefaults["version"],
      ) => ProviderRegistryCommand,
      credential: TransientProviderCredential,
    ) => {
      const instanceId = decodeProviderInstanceId(crypto.randomUUID());
      return queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, () =>
        withTransientCredential(credential, async (credentialValue) => {
          if (hostBridge === undefined) {
            if (mounted.current) setMessage(BROWSER_CANNOT_SAVE_KEYS);
            return false;
          }
          if (credentialValue.length === 0) {
            if (mounted.current) setMessage(missingKeyMessage);
            return false;
          }
          const current = authoritative.current;
          if (client === undefined || current === undefined) return false;
          try {
            applyResult(
              await client.execute(buildCommand(instanceId, 0 as ProviderDefaults["version"])),
              current,
              install,
            );
          } catch (error) {
            await recoverRegistryFailure(error, "Provider configuration could not be created.");
            return false;
          }
          try {
            await hostBridge.addProviderApiKey(instanceId, credentialValue);
            return true;
          } catch (storeError) {
            if (mounted.current) {
              setMessage(
                storeFailureMessage(
                  "The provider was created, but its credential could not be stored.",
                  storeError,
                ),
              );
            }
            return false;
          }
        }),
      );
    },
    [client, hostBridge, install, recoverRegistryFailure],
  );
  const createOpenAiImage = useCallback(
    (
      displayName: string,
      configuration: OpenAiImageProviderConfiguration,
      credential: TransientProviderCredential,
    ) =>
      createKeyedImageProfile(
        "Enter an OpenAI API key before creating this image profile.",
        (instanceId, expectedVersion) => ({
          kind: "create-openai-image-provider",
          instanceId,
          expectedVersion,
          displayName,
          configuration,
        }),
        credential,
      ),
    [createKeyedImageProfile],
  );
  const createGeminiImage = useCallback(
    (
      displayName: string,
      configuration: GeminiImageProviderConfiguration,
      credential: TransientProviderCredential,
    ) =>
      createKeyedImageProfile(
        "Enter a Gemini API key before creating this image profile.",
        (instanceId, expectedVersion) => ({
          kind: "create-gemini-native-image-provider",
          instanceId,
          expectedVersion,
          displayName,
          configuration,
        }),
        credential,
      ),
    [createKeyedImageProfile],
  );
  const createVideo = useCallback(
    (
      displayName: string,
      configuration: VideoProviderConfiguration,
      credential: TransientProviderCredential,
    ) => {
      const instanceId = decodeProviderInstanceId(crypto.randomUUID());
      return queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, () =>
        withTransientCredential(credential, async (credentialValue) => {
          if (hostBridge === undefined) {
            if (mounted.current) {
              setMessage(BROWSER_CANNOT_SAVE_KEYS);
            }
            return false;
          }
          if (credentialValue.length === 0) {
            if (mounted.current) {
              setMessage("Enter an API key before creating this video profile.");
            }
            return false;
          }
          const current = authoritative.current;
          if (client === undefined || current === undefined) return false;
          try {
            applyResult(
              await client.execute(
                createVideoProviderCommand({
                  instanceId,
                  expectedVersion: 0 as ProviderDefaults["version"],
                  displayName,
                  configuration,
                }),
              ),
              current,
              install,
            );
          } catch (error) {
            await recoverRegistryFailure(error, "Provider configuration could not be created.");
            return false;
          }
          try {
            await hostBridge.addProviderApiKey(instanceId, credentialValue);
            return true;
          } catch (storeError) {
            if (mounted.current) {
              setMessage(
                storeFailureMessage(
                  "The provider was created, but its credential could not be stored.",
                  storeError,
                ),
              );
            }
            return false;
          }
        }),
      );
    },
    [client, hostBridge, install, recoverRegistryFailure],
  );
  const createBflImage = useCallback(
    (
      displayName: string,
      configuration: BflImageProviderConfiguration,
      credential: TransientProviderCredential,
    ) =>
      createKeyedImageProfile(
        "Enter a BFL API key before creating this image profile.",
        (instanceId, expectedVersion) => ({
          kind: "create-bfl-image-provider",
          instanceId,
          expectedVersion,
          displayName,
          configuration,
        }),
        credential,
      ),
    [createKeyedImageProfile],
  );
  const createIdeogramImage = useCallback(
    (
      displayName: string,
      configuration: IdeogramImageProviderConfiguration,
      credential: TransientProviderCredential,
    ) =>
      createKeyedImageProfile(
        "Enter an Ideogram API key before creating this image profile.",
        (instanceId, expectedVersion) => ({
          kind: "create-ideogram-image-provider",
          instanceId,
          expectedVersion,
          displayName,
          configuration,
        }),
        credential,
      ),
    [createKeyedImageProfile],
  );
  const createOllama = useCallback(
    (displayName: string, configuration: OllamaProviderConfiguration) =>
      execute(() => ({
        kind: "create-ollama-provider",
        instanceId: decodeProviderInstanceId(crypto.randomUUID()),
        expectedVersion: 0 as ProviderDefaults["version"],
        displayName,
        configuration,
      })),
    [execute],
  );
  // Amazon Bedrock holds no key: its sign-in begins in a terminal on the host.
  const createAmazonBedrock = useCallback(
    (displayName: string, configuration: AmazonBedrockProviderConfiguration) =>
      execute(() => ({
        kind: "create-amazon-bedrock-provider",
        instanceId: decodeProviderInstanceId(crypto.randomUUID()),
        expectedVersion: 0 as ProviderDefaults["version"],
        displayName,
        configuration,
      })),
    [execute],
  );
  const createClaude = useCallback(
    (
      displayName: string,
      configuration: ClaudeProviderConfiguration,
      credential: TransientProviderCredential,
    ) => {
      const instanceId = decodeProviderInstanceId(crypto.randomUUID());
      return queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, () =>
        withTransientCredential(credential, async (credentialValue) => {
          if (hostBridge === undefined && credentialValue.length > 0) {
            if (mounted.current) {
              setMessage(BROWSER_CANNOT_SAVE_KEYS);
            }
            return false;
          }
          const usesKey = claudeAccountUsesStoredKey(configuration.authentication);
          if (usesKey && hostBridge !== undefined && credentialValue.length === 0) {
            if (mounted.current) {
              setMessage(
                configuration.authentication === "gateway"
                  ? "Enter the gateway token before creating this account."
                  : "Enter an Anthropic API key before creating this provider.",
              );
            }
            return false;
          }
          const current = authoritative.current;
          if (client === undefined || current === undefined) return false;
          let created = false;
          try {
            applyResult(
              await client.execute({
                kind: "create-claude-provider",
                instanceId,
                expectedVersion: 0 as ProviderDefaults["version"],
                displayName,
                configuration,
              }),
              current,
              install,
            );
            created = true;
            if (usesKey && hostBridge !== undefined) {
              await hostBridge.addProviderApiKey(instanceId, credentialValue);
            }
            return true;
          } catch (error) {
            if (usesKey && created) {
              if (mounted.current) {
                setMessage(
                  storeFailureMessage(
                    "The provider was created, but its credential could not be stored.",
                    error,
                  ),
                );
              }
            } else {
              await recoverRegistryFailure(error, "Provider configuration could not be created.");
            }
            return false;
          }
        }),
      );
    },
    [client, hostBridge, install, recoverRegistryFailure],
  );
  const beginProviderAuthentication = useCallback(
    async (instance: ProviderInstance): Promise<ProviderAuthenticationAttempt | undefined> => {
      if (client === undefined) return undefined;
      if (mounted.current) {
        setBusy(true);
        setMessage(undefined);
      }
      try {
        const result = await client.execute({
          kind: "begin-provider-authentication",
          instanceId: instance.id,
          // A newer snapshot may already refer to a different login.
          expectedVersion: instance.version,
        });
        if (result.kind !== "provider-authentication-started") {
          throw new Error("Provider returned an invalid authentication result.");
        }
        return result.attempt;
      } catch (error) {
        if (mounted.current) setMessage(failureMessage(error, PROVIDER_UNAVAILABLE));
        return undefined;
      } finally {
        if (mounted.current) setBusy(false);
      }
    },
    [client],
  );

  // Asked every few seconds while the person signs in, so it leaves `busy`
  // alone: the card's other actions do not flicker on each check.
  const completeProviderAuthentication = useCallback(
    async (
      instanceId: ProviderInstanceId,
      attemptId: ProviderAuthenticationAttempt["attemptId"],
      code?: string,
    ): Promise<ProviderAuthenticationOutcome> => {
      if (client === undefined) return "failed";
      try {
        const result = await client.execute({
          kind: "complete-provider-authentication",
          instanceId,
          attemptId,
          ...(code === undefined ? {} : { code }),
        });
        if (result.kind === "provider-authentication-pending") {
          return result.nextUserCode === undefined
            ? "pending"
            : { nextUserCode: result.nextUserCode };
        }
        if (result.kind !== "provider-authentication-completed") {
          throw new Error("Provider returned an invalid authentication result.");
        }
        applyCommandResult(result);
        return "completed";
      } catch (error) {
        if (mounted.current) setMessage(failureMessage(error, PROVIDER_UNAVAILABLE));
        return "failed";
      }
    },
    [applyCommandResult, client],
  );
  const cancelProviderAuthentication = useCallback(
    async (
      instanceId: ProviderInstanceId,
      attemptId: ProviderAuthenticationAttempt["attemptId"],
    ) => {
      try {
        const result = await client?.execute({
          kind: "cancel-provider-authentication",
          instanceId,
          attemptId,
        });
        if (result?.kind === "provider-authentication-completed") applyCommandResult(result);
      } catch {
        // Closing a page can also close its connection. The host expires abandoned attempts.
      }
    },
    [applyCommandResult, client],
  );
  const signOutProviderCli = useCallback(
    (instance: ProviderInstance) =>
      execute(() => ({
        kind: "sign-out-provider-cli",
        instanceId: instance.id,
        expectedVersion: instance.version,
      })),
    [execute],
  );
  const updateProviderCli = useCallback(
    async (instanceId: ProviderInstanceId): Promise<boolean> => {
      if (client === undefined) return false;
      const clearObservation = () => {
        const current = authoritative.current;
        if (current === undefined) return;
        install({
          ...current,
          observedStates: current.observedStates.filter((value) => value.instanceId !== instanceId),
        });
      };
      clearObservation();
      presentationObserved.current.delete(instanceId);
      if (mounted.current) {
        setUpdatingIds((ids) => new Set(ids).add(instanceId));
        setPresentationObservedSnapshot(new Map(presentationObserved.current));
      }
      try {
        let result: Extract<
          Awaited<ReturnType<ProviderClient["execute"]>>,
          { kind: "provider-cli-updated" }
        >;
        try {
          const executed = await client.execute({ kind: "update-provider-cli", instanceId });
          if (executed.kind !== "provider-cli-updated") {
            throw new Error("Provider returned an invalid CLI update result.");
          }
          result = executed;
        } catch (error) {
          try {
            install(await client.bootstrap());
          } catch {
            clearObservation();
          }
          if (mounted.current) setMessage(redactedProbeFailureMessage(error));
          return false;
        }
        try {
          install(await client.bootstrap());
        } catch {
          // The provider update succeeded; clear stale readiness if authority is unavailable.
          clearObservation();
        }
        if (mounted.current) setMessage(cliUpdateMessage(result));
        return true;
      } finally {
        if (mounted.current) {
          setUpdatingIds((ids) => {
            const next = new Set(ids);
            next.delete(instanceId);
            return next;
          });
        }
      }
    },
    [client, install],
  );
  const changeCodexConfiguration = useCallback(
    (
      instanceId: ProviderInstanceId,
      configuration: CodexProviderConfiguration,
      options?: { readonly reassignAccountDirectory?: boolean },
    ) =>
      execute((current) => {
        const instance = findProvider(current, instanceId);
        if (instance?.driverKind !== "codex") return undefined;
        return {
          kind: "change-codex-configuration",
          instanceId,
          expectedVersion: instance.version,
          configuration,
          ...(options?.reassignAccountDirectory === true ? { reassignAccountDirectory: true } : {}),
        };
      }),
    [execute],
  );
  const changeClaudeConfiguration = useCallback(
    (
      instanceId: ProviderInstanceId,
      configuration: ClaudeProviderConfiguration,
      credential: TransientProviderCredential,
      options?: { readonly reassignAccountDirectory?: boolean },
    ) =>
      queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, () =>
        withTransientCredential(credential, async (credentialValue) => {
          const current = authoritative.current;
          const instance = current === undefined ? undefined : findProvider(current, instanceId);
          if (client === undefined || current === undefined || instance?.driverKind !== "claude") {
            return false;
          }
          const previousAuthentication = instance.configuration.authentication;
          const nextAuthentication = configuration.authentication;
          const previousUsesKey = claudeAccountUsesStoredKey(previousAuthentication);
          const nextUsesKey = claudeAccountUsesStoredKey(nextAuthentication);
          // The host forgets a stored key or token when the gateway it was
          // entered for changes, including a move between a gateway and
          // Anthropic's own API, so such a change needs a new one.
          const credentialMoves =
            configuration.gatewayBaseUrl !== instance.configuration.gatewayBaseUrl;
          if (
            nextUsesKey &&
            (!previousUsesKey || credentialMoves) &&
            credentialValue.length === 0
          ) {
            if (mounted.current) {
              setMessage(
                nextAuthentication === "gateway"
                  ? "Enter the gateway token before switching to this gateway."
                  : "Enter an Anthropic API key before switching authentication modes.",
              );
            }
            return false;
          }
          const mustClear = previousUsesKey && !nextUsesKey;
          const mustSet = nextUsesKey && credentialValue.length > 0;
          // A key stored before a change that moves it would be the one the
          // host deletes, so it is stored after that change instead.
          const setAfterChange = mustSet && credentialMoves;
          if ((mustClear || mustSet) && hostBridge === undefined) {
            if (mounted.current) {
              setMessage(BROWSER_CANNOT_SAVE_KEYS);
            }
            return false;
          }
          // Only credential work needs the desktop bridge. A renderer without
          // one can still edit a binary path or re-save an instance whose key
          // is unchanged, so the requirement stays inside the branches that
          // actually touch the Keychain.
          const bridge = hostBridge;
          // A key is stored before the change that starts using it, but cleared
          // only after the change that stops. The server refuses this command
          // while the instance has an active session, and clearing first left
          // the instance still configured for API-key authentication with no
          // key to connect with and nothing able to put it back.
          if (mustSet && !setAfterChange && bridge !== undefined) {
            try {
              await bridge.addProviderApiKey(instanceId, credentialValue);
            } catch (storeError) {
              if (mounted.current) {
                setMessage(
                  storeFailureMessage(
                    "The provider credential could not be stored, so the configuration was unchanged.",
                    storeError,
                  ),
                );
              }
              return false;
            }
          }
          try {
            applyResult(
              await client.execute({
                kind: "change-claude-configuration",
                instanceId,
                expectedVersion: instance.version,
                configuration,
                ...(options?.reassignAccountDirectory === true
                  ? { reassignAccountDirectory: true }
                  : {}),
              }),
              current,
              install,
            );
            if (mustClear && bridge !== undefined) {
              // The instance no longer uses the key. A clear that fails here
              // leaves a secret behind rather than an unusable provider, so it
              // is retried by the same deferred cleanup the other paths use.
              await bridge
                .clearProviderCredential(instanceId)
                .catch(() => void credentialCleanupRequired.current.add(instanceId));
            }
            if (setAfterChange && bridge !== undefined) {
              try {
                await bridge.addProviderApiKey(instanceId, credentialValue);
              } catch (storeError) {
                if (mounted.current) {
                  setMessage(
                    storeFailureMessage(
                      "The account was saved, but its credential could not be stored. Add it, then check the connection.",
                      storeError,
                    ),
                  );
                }
                return false;
              }
            }
            return true;
          } catch (error) {
            if (mustSet && !setAfterChange && !previousUsesKey && bridge !== undefined) {
              try {
                await bridge.clearProviderCredential(instanceId);
              } catch {
                try {
                  const refreshed = await client.bootstrap();
                  const refreshedInstance = findProvider(refreshed, instanceId);
                  if (refreshedInstance?.driverKind !== "claude") throw new Error();
                  if (
                    refreshedInstance.configuration.authentication ===
                      configuration.authentication &&
                    refreshedInstance.configuration.binaryPath === configuration.binaryPath
                  ) {
                    install(refreshed);
                  } else {
                    applyResult(
                      await client.execute({
                        kind: "change-claude-configuration",
                        instanceId,
                        expectedVersion: refreshedInstance.version,
                        configuration,
                        ...(options?.reassignAccountDirectory === true
                          ? { reassignAccountDirectory: true }
                          : {}),
                      }),
                      refreshed,
                      install,
                    );
                  }
                  if (mounted.current) {
                    setMessage(
                      "Provider API-key configuration was saved after credential cleanup could not be confirmed. Check the connection before use.",
                    );
                  }
                  return true;
                } catch (recoveryError) {
                  credentialCleanupRequired.current.add(instanceId);
                  await recoverRegistryFailure(
                    recoveryError,
                    "Stored provider credential cleanup is required. Retry cleanup or remove the provider from the Octant app on that computer.",
                  );
                  return false;
                }
              }
            }
            await recoverRegistryFailure(
              error,
              mustClear
                ? "Provider configuration could not be updated, so its credential was left in place."
                : "Provider configuration could not be updated.",
            );
            return false;
          }
        }),
      ),
    [client, hostBridge, install, recoverRegistryFailure],
  );
  /**
   * Reconfigures any ACP agent. Only credential work needs the desktop bridge:
   * a renderer without one can still edit a binary path or re-save an instance
   * whose key is unchanged.
   */
  const changeAcpAgentConfiguration = useCallback(
    (
      instanceId: ProviderInstanceId,
      configuration: AcpAgentConfiguration,
      credential: TransientProviderCredential,
    ) =>
      queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, () =>
        withTransientCredential(credential, async (credentialValue) => {
          const current = authoritative.current;
          const instance = current === undefined ? undefined : findProvider(current, instanceId);
          if (
            client === undefined ||
            current === undefined ||
            instance === undefined ||
            !isAcpAgentInstance(instance) ||
            instance.configuration.kind !== configuration.kind
          ) {
            return false;
          }
          const previousAuthentication = instance.configuration.authentication;
          const nextAuthentication = configuration.authentication;
          if (
            nextAuthentication === "api-key" &&
            previousAuthentication !== "api-key" &&
            credentialValue.length === 0
          ) {
            if (mounted.current) {
              setMessage(
                `Enter the ${apiKeyLabel(instance.driverKind)} before switching authentication modes.`,
              );
            }
            return false;
          }
          const mustClear =
            previousAuthentication === "api-key" && nextAuthentication !== "api-key";
          const mustSet = nextAuthentication === "api-key" && credentialValue.length > 0;
          if ((mustClear || mustSet) && hostBridge === undefined) {
            if (mounted.current) {
              setMessage(BROWSER_CANNOT_SAVE_KEYS);
            }
            return false;
          }
          const bridge = hostBridge;
          // A key is stored before the change that starts using it, but cleared
          // only after the change that stops. The server refuses this command
          // while the instance has an active session, and clearing first left
          // the instance still configured for API-key authentication with no
          // key to connect with and nothing able to put it back.
          if (mustSet && bridge !== undefined) {
            try {
              await bridge.addProviderApiKey(instanceId, credentialValue);
            } catch (storeError) {
              if (mounted.current) {
                setMessage(
                  storeFailureMessage(
                    "The provider credential could not be stored, so the configuration was unchanged.",
                    storeError,
                  ),
                );
              }
              return false;
            }
          }
          try {
            applyResult(
              await client.execute({
                kind: acpAgentChangeCommandKind(instance.driverKind),
                instanceId,
                expectedVersion: instance.version,
                configuration,
              }),
              current,
              install,
            );
            if (mustClear && bridge !== undefined) {
              // The instance no longer uses the key. A clear that fails here
              // leaves a secret behind rather than an unusable provider, so it
              // is retried by the same deferred cleanup the other paths use.
              await bridge
                .clearProviderCredential(instanceId)
                .catch(() => void credentialCleanupRequired.current.add(instanceId));
            }
            return true;
          } catch (error) {
            // A key stored for a posture that never took effect is removed;
            // one an API-key instance already used was replaced in place.
            if (mustSet && previousAuthentication !== "api-key" && bridge !== undefined) {
              try {
                await bridge.clearProviderCredential(instanceId);
              } catch {
                credentialCleanupRequired.current.add(instanceId);
              }
            }
            await recoverRegistryFailure(
              error,
              mustClear
                ? "Provider configuration could not be updated, so its credential was left in place."
                : "Provider configuration could not be updated.",
            );
            return false;
          }
        }),
      ),
    [client, hostBridge, install, recoverRegistryFailure],
  );
  const changePiConfiguration = useCallback(
    (instanceId: ProviderInstanceId, configuration: PiProviderConfiguration) =>
      execute((current) => {
        const instance = findProvider(current, instanceId);
        if (instance?.driverKind !== "pi") return undefined;
        return {
          kind: "change-pi-configuration",
          instanceId,
          expectedVersion: instance.version,
          configuration,
        };
      }),
    [execute],
  );
  const changeOhMyPiConfiguration = useCallback(
    (instanceId: ProviderInstanceId, configuration: OhMyPiProviderConfiguration) =>
      execute((current) => {
        const instance = findProvider(current, instanceId);
        if (instance?.driverKind !== "oh-my-pi") return undefined;
        return {
          kind: "change-oh-my-pi-configuration",
          instanceId,
          expectedVersion: instance.version,
          configuration,
        };
      }),
    [execute],
  );
  /**
   * Changes an outside driver provider. The host forgets the saved key when
   * the address changes or the provider stops sending one, so a key the
   * person entered is stored after the change, as for adding one. A refusal
   * (an active session, an address the host won't use, a paired device) shows
   * the host's own message.
   */
  const changeOutsideConfiguration = useCallback(
    (
      instanceId: ProviderInstanceId,
      configuration:
        | OutsideHarnessEndpointProviderConfiguration
        | OutsideImageProviderConfiguration
        | OutsideVideoProviderConfiguration,
      credential: TransientProviderCredential,
    ) =>
      queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, () =>
        withTransientCredential(credential, async (credentialValue) => {
          const sendsKey = configuration.key !== undefined && credentialValue.length > 0;
          if (sendsKey && hostBridge === undefined) {
            if (mounted.current) setMessage(BROWSER_CANNOT_SAVE_KEYS);
            return false;
          }
          const current = authoritative.current;
          const instance = current === undefined ? undefined : findProvider(current, instanceId);
          if (
            client === undefined ||
            current === undefined ||
            instance?.driverKind !== configuration.kind
          ) {
            return false;
          }
          const command: ProviderRegistryCommand =
            configuration.kind === "outside-harness-endpoint"
              ? {
                  kind: "change-outside-harness-endpoint-configuration",
                  instanceId,
                  expectedVersion: instance.version,
                  configuration,
                }
              : configuration.kind === "outside-image"
                ? {
                    kind: "change-outside-image-configuration",
                    instanceId,
                    expectedVersion: instance.version,
                    configuration,
                  }
                : {
                    kind: "change-outside-video-configuration",
                    instanceId,
                    expectedVersion: instance.version,
                    configuration,
                  };
          try {
            applyResult(await client.execute(command), current, install);
          } catch (error) {
            await recoverRegistryFailure(error);
            return false;
          }
          if (!sendsKey || hostBridge === undefined) return true;
          try {
            await hostBridge.addProviderApiKey(instanceId, credentialValue);
            return true;
          } catch (storeError) {
            if (mounted.current) {
              setMessage(
                storeFailureMessage(
                  "The provider was changed, but its credential could not be stored.",
                  storeError,
                ),
              );
            }
            return false;
          }
        }),
      ),
    [client, hostBridge, install, recoverRegistryFailure],
  );
  const changeOutsideHarnessEndpointConfiguration = useCallback(
    (
      instanceId: ProviderInstanceId,
      configuration: OutsideHarnessEndpointProviderConfiguration,
      credential: TransientProviderCredential,
    ) => changeOutsideConfiguration(instanceId, configuration, credential),
    [changeOutsideConfiguration],
  );
  const changeOutsideImageConfiguration = useCallback(
    (
      instanceId: ProviderInstanceId,
      configuration: OutsideImageProviderConfiguration,
      credential: TransientProviderCredential,
    ) => changeOutsideConfiguration(instanceId, configuration, credential),
    [changeOutsideConfiguration],
  );
  const changeOutsideVideoConfiguration = useCallback(
    (
      instanceId: ProviderInstanceId,
      configuration: OutsideVideoProviderConfiguration,
      credential: TransientProviderCredential,
    ) => changeOutsideConfiguration(instanceId, configuration, credential),
    [changeOutsideConfiguration],
  );
  const changeOllamaConfiguration = useCallback(
    (instanceId: ProviderInstanceId, configuration: OllamaProviderConfiguration) =>
      execute((current) => {
        const instance = findProvider(current, instanceId);
        if (instance?.driverKind !== "ollama") return undefined;
        return {
          kind: "change-ollama-configuration",
          instanceId,
          expectedVersion: instance.version,
          configuration,
        };
      }),
    [execute],
  );
  // The host ends the portal session and deletes the sign-in itself when the
  // region, portal, account, or role changes, before it saves the change.
  const changeAmazonBedrockConfiguration = useCallback(
    (instanceId: ProviderInstanceId, configuration: AmazonBedrockProviderConfiguration) =>
      execute((current) => {
        const instance = findProvider(current, instanceId);
        if (instance?.driverKind !== "amazon-bedrock") return undefined;
        return {
          kind: "change-amazon-bedrock-configuration",
          instanceId,
          expectedVersion: instance.version,
          configuration,
        };
      }),
    [execute],
  );
  const rename = useCallback(
    (instanceId: ProviderInstanceId, displayName: string) =>
      execute((current) => {
        const instance = findProvider(current, instanceId);
        return instance === undefined
          ? undefined
          : { kind: "rename-provider", instanceId, expectedVersion: instance.version, displayName };
      }),
    [execute],
  );
  const changeBinary = useCallback(
    (instanceId: ProviderInstanceId, binaryPath: string) =>
      execute((current) => {
        const instance = findProvider(current, instanceId);
        return instance === undefined
          ? undefined
          : {
              kind: "change-provider-binary",
              instanceId,
              expectedVersion: instance.version,
              binaryPath,
            };
      }),
    [execute],
  );
  const changeOpenAiCompatibleConfiguration = useCallback(
    (
      instanceId: ProviderInstanceId,
      configuration: OpenAiCompatibleProviderConfiguration,
      credential: TransientProviderCredential,
    ) =>
      queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, () =>
        withTransientCredential(credential, async (credentialValue) => {
          const current = authoritative.current;
          const instance = current === undefined ? undefined : findProvider(current, instanceId);
          if (
            client === undefined ||
            current === undefined ||
            instance?.driverKind !== "openai-compatible"
          ) {
            return false;
          }
          try {
            applyResult(
              await client.execute({
                kind: "change-openai-compatible-configuration",
                instanceId,
                expectedVersion: instance.version,
                configuration,
              }),
              current,
              install,
            );
          } catch (error) {
            await recoverRegistryFailure(error, "Provider configuration could not be updated.");
            return false;
          }
          if (configuration.authentication !== "bearer" || credentialValue.length === 0) {
            return true;
          }
          if (hostBridge === undefined) {
            if (mounted.current) {
              setMessage(BROWSER_CANNOT_SAVE_KEYS);
            }
            return false;
          }
          try {
            await hostBridge.addProviderApiKey(instanceId, credentialValue);
            return true;
          } catch (storeError) {
            if (mounted.current) {
              setMessage(
                storeFailureMessage(
                  "Provider configuration was saved, but its credential could not be stored.",
                  storeError,
                ),
              );
            }
            return false;
          }
        }),
      ),
    [client, hostBridge, install, recoverRegistryFailure],
  );
  const changeKeyedImageConfiguration = useCallback(
    (
      instanceId: ProviderInstanceId,
      driverKind: ProviderInstance["driverKind"],
      buildCommand: (expectedVersion: ProviderInstance["version"]) => ProviderRegistryCommand,
      credential: TransientProviderCredential,
    ) =>
      queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, () =>
        withTransientCredential(credential, async (credentialValue) => {
          const current = authoritative.current;
          const instance = current === undefined ? undefined : findProvider(current, instanceId);
          if (
            client === undefined ||
            current === undefined ||
            instance?.driverKind !== driverKind
          ) {
            return false;
          }
          try {
            applyResult(await client.execute(buildCommand(instance.version)), current, install);
          } catch (error) {
            await recoverRegistryFailure(error, "Provider configuration could not be updated.");
            return false;
          }
          if (credentialValue.length === 0) return true;
          if (hostBridge === undefined) {
            if (mounted.current) setMessage(BROWSER_CANNOT_SAVE_KEYS);
            return false;
          }
          try {
            await hostBridge.addProviderApiKey(instanceId, credentialValue);
            return true;
          } catch (storeError) {
            if (mounted.current) {
              setMessage(
                storeFailureMessage(
                  "Provider configuration was saved, but its credential could not be stored.",
                  storeError,
                ),
              );
            }
            return false;
          }
        }),
      ),
    [client, hostBridge, install, recoverRegistryFailure],
  );
  const changeOpenAiImageConfiguration = useCallback(
    (
      instanceId: ProviderInstanceId,
      configuration: OpenAiImageProviderConfiguration,
      credential: TransientProviderCredential,
    ) =>
      changeKeyedImageConfiguration(
        instanceId,
        "openai-image",
        (expectedVersion) => ({
          kind: "change-openai-image-configuration",
          instanceId,
          expectedVersion,
          configuration,
        }),
        credential,
      ),
    [changeKeyedImageConfiguration],
  );
  const changeGeminiImageConfiguration = useCallback(
    (
      instanceId: ProviderInstanceId,
      configuration: GeminiImageProviderConfiguration,
      credential: TransientProviderCredential,
    ) =>
      changeKeyedImageConfiguration(
        instanceId,
        "gemini-native-image",
        (expectedVersion) => ({
          kind: "change-gemini-native-image-configuration",
          instanceId,
          expectedVersion,
          configuration,
        }),
        credential,
      ),
    [changeKeyedImageConfiguration],
  );
  const changeVideoConfiguration = useCallback(
    (
      instanceId: ProviderInstanceId,
      configuration: VideoProviderConfiguration,
      credential: TransientProviderCredential,
    ) =>
      queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, () =>
        withTransientCredential(credential, async (credentialValue) => {
          const current = authoritative.current;
          const instance = current === undefined ? undefined : findProvider(current, instanceId);
          if (
            client === undefined ||
            current === undefined ||
            instance === undefined ||
            !isVideoProfileDriverKind(instance.driverKind)
          ) {
            return false;
          }
          try {
            applyResult(
              await client.execute(
                changeVideoConfigurationCommand({
                  instanceId,
                  expectedVersion: instance.version,
                  configuration,
                }),
              ),
              current,
              install,
            );
          } catch (error) {
            await recoverRegistryFailure(error, "Provider configuration could not be updated.");
            return false;
          }
          if (credentialValue.length === 0) return true;
          if (hostBridge === undefined) {
            if (mounted.current) {
              setMessage(BROWSER_CANNOT_SAVE_KEYS);
            }
            return false;
          }
          try {
            await hostBridge.addProviderApiKey(instanceId, credentialValue);
            return true;
          } catch (storeError) {
            if (mounted.current) {
              setMessage(
                storeFailureMessage(
                  "Provider configuration was saved, but its credential could not be stored.",
                  storeError,
                ),
              );
            }
            return false;
          }
        }),
      ),
    [client, hostBridge, install, recoverRegistryFailure],
  );
  const changeBflImageConfiguration = useCallback(
    (
      instanceId: ProviderInstanceId,
      configuration: BflImageProviderConfiguration,
      credential: TransientProviderCredential,
    ) =>
      changeKeyedImageConfiguration(
        instanceId,
        "bfl-image",
        (expectedVersion) => ({
          kind: "change-bfl-image-configuration",
          instanceId,
          expectedVersion,
          configuration,
        }),
        credential,
      ),
    [changeKeyedImageConfiguration],
  );
  const changeIdeogramImageConfiguration = useCallback(
    (
      instanceId: ProviderInstanceId,
      configuration: IdeogramImageProviderConfiguration,
      credential: TransientProviderCredential,
    ) =>
      changeKeyedImageConfiguration(
        instanceId,
        "ideogram-image",
        (expectedVersion) => ({
          kind: "change-ideogram-image-configuration",
          instanceId,
          expectedVersion,
          configuration,
        }),
        credential,
      ),
    [changeKeyedImageConfiguration],
  );
  const changeAnthropicCompatibleConfiguration = useCallback(
    (
      instanceId: ProviderInstanceId,
      configuration: AnthropicCompatibleProviderConfiguration,
      credential: TransientProviderCredential,
    ) =>
      queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, () =>
        withTransientCredential(credential, async (credentialValue) => {
          const current = authoritative.current;
          const instance = current === undefined ? undefined : findProvider(current, instanceId);
          if (
            client === undefined ||
            current === undefined ||
            instance?.driverKind !== "anthropic-compatible"
          ) {
            return false;
          }
          const previousAuthentication = instance.configuration.authentication;
          const nextAuthentication = configuration.authentication;
          const authChanged = previousAuthentication !== nextAuthentication;
          if (
            authChanged &&
            (nextAuthentication === "api-key" || nextAuthentication === "bearer") &&
            credentialValue.length === 0
          ) {
            if (mounted.current) {
              setMessage("Enter an API key before switching authentication modes.");
            }
            return false;
          }
          const mustClear =
            authChanged &&
            (previousAuthentication === "api-key" || previousAuthentication === "bearer") &&
            nextAuthentication === "none";
          const mustSet =
            (nextAuthentication === "api-key" || nextAuthentication === "bearer") &&
            credentialValue.length > 0;
          // The host deletes the stored key when the base URL moves, so a key
          // stored first would be the one deleted. Store it after the change.
          const setAfterChange =
            mustSet && configuration.baseUrl !== instance.configuration.baseUrl;
          if ((mustClear || mustSet) && hostBridge === undefined) {
            if (mounted.current) {
              setMessage(BROWSER_CANNOT_SAVE_KEYS);
            }
            return false;
          }
          try {
            if (mustClear) await hostBridge!.clearProviderCredential(instanceId);
            if (mustSet && !setAfterChange) {
              await hostBridge!.addProviderApiKey(instanceId, credentialValue);
            }
          } catch (storeError) {
            if (mounted.current) {
              setMessage(
                storeFailureMessage(
                  mustClear
                    ? "The provider credential could not be cleared, so the authentication change was cancelled."
                    : "The provider credential could not be stored, so the configuration was unchanged.",
                  storeError,
                ),
              );
            }
            return false;
          }
          try {
            applyResult(
              await client.execute({
                kind: "change-anthropic-compatible-configuration",
                instanceId,
                expectedVersion: instance.version,
                configuration,
              }),
              current,
              install,
            );
          } catch (error) {
            await recoverRegistryFailure(error, "Provider configuration could not be updated.");
            return false;
          }
          if (!setAfterChange) return true;
          try {
            await hostBridge!.addProviderApiKey(instanceId, credentialValue);
            return true;
          } catch (storeError) {
            if (mounted.current) {
              setMessage(
                storeFailureMessage(
                  "Provider configuration was saved, but its credential could not be stored. Enter the API key again.",
                  storeError,
                ),
              );
            }
            return false;
          }
        }),
      ),
    [client, hostBridge, install, recoverRegistryFailure],
  );
  const changeAzureFoundryConfiguration = useCallback(
    (
      instanceId: ProviderInstanceId,
      configuration: AzureFoundryProviderConfiguration,
      credential: TransientProviderCredential,
    ) =>
      queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, () =>
        withTransientCredential(credential, async (credentialValue) => {
          const current = authoritative.current;
          const instance = current === undefined ? undefined : findProvider(current, instanceId);
          if (
            client === undefined ||
            current === undefined ||
            instance?.driverKind !== "azure-foundry"
          ) {
            return false;
          }
          const mustSet = credentialValue.length > 0;
          if (mustSet && hostBridge === undefined) {
            if (mounted.current) {
              setMessage(BROWSER_CANNOT_SAVE_KEYS);
            }
            return false;
          }
          const priorConfiguration = instance.configuration;
          let priorKeyDeleted = false;
          // Validate the configuration server-side before rotating the Keychain credential so a
          // rejected /openai/v1/ URL or stale version leaves the prior key intact.
          try {
            const result = await client.execute({
              kind: "change-azure-foundry-configuration",
              instanceId,
              expectedVersion: instance.version,
              configuration,
            });
            // The host deleted the prior key if the saved base URL moved.
            priorKeyDeleted =
              result.kind === "provider-updated" &&
              result.instance.driverKind === "azure-foundry" &&
              result.instance.configuration.baseUrl !== priorConfiguration.baseUrl;
            applyResult(result, current, install);
          } catch (error) {
            await recoverRegistryFailure(error, "Provider configuration could not be updated.");
            return false;
          }
          if (mustSet) {
            try {
              await hostBridge!.addProviderApiKey(instanceId, credentialValue);
            } catch (storeError) {
              // The prior key went with the prior base URL, so rolling back
              // would only restore an endpoint without a key.
              if (priorKeyDeleted) {
                if (mounted.current) {
                  setMessage(
                    storeFailureMessage(
                      "The new endpoint was saved, but its API key could not be stored. Enter the API key again.",
                      storeError,
                    ),
                  );
                }
                return false;
              }
              // The new configuration is committed but its key could not be
              // stored. Roll back the configuration so the prior settings and
              // prior key stay paired.
              const rolledBackCurrent = authoritative.current;
              const rolledBackInstance =
                rolledBackCurrent === undefined
                  ? undefined
                  : findProvider(rolledBackCurrent, instanceId);
              let rollbackConfirmed = false;
              if (
                rolledBackCurrent !== undefined &&
                rolledBackInstance !== undefined &&
                rolledBackInstance.driverKind === "azure-foundry"
              ) {
                try {
                  applyResult(
                    await client.execute({
                      kind: "change-azure-foundry-configuration",
                      instanceId,
                      expectedVersion: rolledBackInstance.version,
                      configuration: priorConfiguration,
                    }),
                    rolledBackCurrent,
                    install,
                  );
                  rollbackConfirmed = true;
                } catch {
                  // Best-effort rollback failed; the saved config may still
                  // point at the new endpoint with the old key.
                }
              }
              if (mounted.current) {
                setMessage(
                  storeFailureMessage(
                    rollbackConfirmed
                      ? "The new API key could not be stored. The configuration was rolled back; the prior endpoint and key remain active."
                      : "The new API key could not be stored and the automatic rollback could not be confirmed. Reload Settings to verify the saved endpoint and re-enter the API key.",
                    storeError,
                  ),
                );
              }
              return false;
            }
          }
          return true;
        }),
      ),
    [client, hostBridge, install, recoverRegistryFailure],
  );
  const setEnabled = useCallback(
    (instanceId: ProviderInstanceId, enabled: boolean) =>
      execute((current) => {
        const instance = findProvider(current, instanceId);
        return instance === undefined
          ? undefined
          : {
              kind: "set-provider-enabled",
              instanceId,
              expectedVersion: instance.version,
              enabled,
            };
      }),
    [execute],
  );
  const setClaudeArtifactDelivery = useCallback(
    (instanceId: ProviderInstanceId, enabled: boolean) =>
      execute((current) => {
        const instance = findProvider(current, instanceId);
        return instance === undefined
          ? undefined
          : {
              kind: "set-claude-artifact-delivery",
              instanceId,
              expectedVersion: instance.version,
              enabled,
            };
      }),
    [execute],
  );
  const setClaudeCodeMode = useCallback(
    (instanceId: ProviderInstanceId, enabled: boolean) =>
      execute((current) => {
        const instance = findProvider(current, instanceId);
        return instance === undefined
          ? undefined
          : {
              kind: "set-claude-code-mode",
              instanceId,
              expectedVersion: instance.version,
              enabled,
            };
      }),
    [execute],
  );
  const setProviderNativeSetup = useCallback(
    (instanceId: ProviderInstanceId, enabled: boolean) =>
      execute((current) => {
        const instance = findProvider(current, instanceId);
        return instance === undefined
          ? undefined
          : {
              kind: "set-provider-native-setup",
              instanceId,
              expectedVersion: instance.version,
              enabled,
            };
      }),
    [execute],
  );
  /**
   * One step for any ACP agent: adding it, then installing, trusting and
   * enabling it, each a separate command the host decides on. A registry
   * agent is sent by its registry id alone; nothing else about it comes from
   * here.
   */
  const acpAgentStep = useCallback(
    (step: AcpAgentStep) =>
      execute((current) => {
        if (step.kind === "add") {
          return {
            kind: "add-acp-agent",
            instanceId: decodeProviderInstanceId(crypto.randomUUID()),
            expectedVersion: 0 as ProviderDefaults["version"],
            source: step.source,
          };
        }
        const instance = findProvider(current, step.instanceId);
        if (instance === undefined) return undefined;
        const target = { instanceId: step.instanceId, expectedVersion: instance.version };
        switch (step.kind) {
          case "install":
            return { kind: "install-acp-agent", ...target };
          case "trust":
          case "untrust":
            return { kind: "set-acp-agent-trust", ...target, trusted: step.kind === "trust" };
          case "enable":
          case "disable":
            return { kind: "set-provider-enabled", ...target, enabled: step.kind === "enable" };
          case "remove":
            return { kind: "remove-provider", ...target };
        }
      }),
    [execute],
  );
  const setProviderOwnMemory = useCallback(
    (instanceId: ProviderInstanceId, enabled: boolean) =>
      execute((current) => {
        const instance = findProvider(current, instanceId);
        return instance === undefined
          ? undefined
          : {
              kind: "set-provider-own-memory",
              instanceId,
              expectedVersion: instance.version,
              enabled,
            };
      }),
    [execute],
  );
  const [draftModels, setDraftModels] = useState<ReadonlyMap<string, ReadonlyArray<ProviderModel>>>(
    new Map(),
  );
  const [threadNativeSetupRevision, setThreadNativeSetupRevision] = useState(0);
  const threadNativeSetup = useMemo(
    () =>
      client?.threadNativeSetup === undefined
        ? undefined
        : {
            revision: threadNativeSetupRevision,
            readAgentMentions: client.readAgentMentions,
            read: async (threadId: string) =>
              (await client.threadNativeSetup?.({ kind: "get", threadId }))?.choice ?? "inherit",
            change: async (
              threadId: string,
              providerInstanceId: ProviderInstanceId,
              choice: ThreadNativeSetupChoice,
            ) => {
              const updated =
                (
                  await client.threadNativeSetup?.({
                    kind: "set",
                    threadId,
                    providerInstanceId,
                    choice,
                  })
                )?.choice ?? "inherit";
              setThreadNativeSetupRevision((current) => current + 1);
              return updated;
            },
            ...(client.threadProjectCode === undefined
              ? {}
              : {
                  readProjectCode: async (threadId: string, mode: "work" | "code") =>
                    (await client.threadProjectCode?.({ kind: "project-code", threadId, mode }))
                      ?.projectCode ?? { status: "none" as const },
                }),
            ...(client.threadProviderMentions === undefined
              ? {}
              : {
                  readModels: async (
                    request: Parameters<NonNullable<typeof client.threadProviderMentions>>[0],
                  ) => {
                    const response = await client.threadProviderMentions?.(request);
                    const hidden = authoritative.current?.defaults.hiddenModels ?? [];
                    const models = (response?.models ?? []).filter(
                      (model) =>
                        !hidden.some(
                          (ref) =>
                            ref.providerInstanceId === request.modelsFor &&
                            ref.modelId === model.id,
                        ),
                    );
                    if (request.kind === "draft-mentions" && mounted.current) {
                      const key =
                        String(request.projectId) + ":" + String(request.providerInstanceId);
                      setDraftModels((current) => new Map(current).set(key, models));
                    }
                    return models;
                  },
                  readMentions: async (
                    request: Parameters<NonNullable<typeof client.threadProviderMentions>>[0],
                  ) => (await client.threadProviderMentions?.(request))?.mentions ?? [],
                }),
          },
    [client, threadNativeSetupRevision],
  );
  const setDataTags = useCallback(
    (instanceId: ProviderInstanceId, dataTags: ProviderDataTags) =>
      execute((current) => {
        const instance = findProvider(current, instanceId);
        return instance === undefined
          ? undefined
          : {
              kind: "set-provider-data-tags",
              instanceId,
              expectedVersion: instance.version,
              dataTags,
            };
      }),
    [execute],
  );
  const setModelDataTags = useCallback(
    (instanceId: ProviderInstanceId, modelId: ProviderModelId, dataTags: ProviderDataTags) =>
      execute((current) => {
        const instance = findProvider(current, instanceId);
        return instance === undefined
          ? undefined
          : {
              kind: "set-provider-model-data-tags",
              instanceId,
              expectedVersion: instance.version,
              modelId,
              dataTags,
            };
      }),
    [execute],
  );
  const setModelContextWindow = useCallback(
    (instanceId: ProviderInstanceId, modelId: ProviderModelId, contextWindow: number | undefined) =>
      execute((current) => {
        const instance = findProvider(current, instanceId);
        return instance === undefined
          ? undefined
          : {
              kind: "set-provider-model-context-window",
              instanceId,
              expectedVersion: instance.version,
              modelId,
              ...(contextWindow === undefined ? {} : { contextWindow }),
            };
      }),
    [execute],
  );
  const remove = useCallback(
    (instanceId: ProviderInstanceId) =>
      queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, async () => {
        const current = authoritative.current;
        const instance = current === undefined ? undefined : findProvider(current, instanceId);
        if (client === undefined || current === undefined || instance === undefined) return false;
        if (credentialStatusUnconfirmed.current.has(instanceId)) {
          if (mounted.current) {
            setMessage(
              "Provider credential status could not be verified. Retry from the Octant app on that computer before removing this provider.",
            );
          }
          return false;
        }
        const mustClear =
          (isOutsideDriverProviderInstance(instance) && instance.configuration.key !== undefined) ||
          instance.driverKind === "openai-compatible" ||
          instance.driverKind === "azure-foundry" ||
          instance.driverKind === "openai-image" ||
          instance.driverKind === "gemini-native-image" ||
          isVideoProfileDriverKind(instance.driverKind) ||
          instance.driverKind === "bfl-image" ||
          instance.driverKind === "ideogram-image" ||
          (instance.driverKind === "anthropic-compatible" &&
            (instance.configuration.authentication === "api-key" ||
              instance.configuration.authentication === "bearer" ||
              credentialCleanupRequired.current.has(instanceId))) ||
          configurationAuthentication(instance) === "api-key" ||
          (instance.driverKind === "claude" &&
            instance.configuration.authentication === "gateway") ||
          (usesSubscriptionAuthentication(instance) &&
            credentialCleanupRequired.current.has(instanceId));
        // Only credential-bearing instances need the desktop bridge, so the
        // requirement stays inside the branches that actually touch the
        // Keychain.
        const bridge = hostBridge;
        if (mustClear && bridge === undefined) {
          if (mounted.current) {
            setMessage(BROWSER_CANNOT_SAVE_KEYS);
          }
          return false;
        }
        try {
          applyResult(
            await client.execute({
              kind: "remove-provider",
              instanceId,
              expectedVersion: instance.version,
            }),
            current,
            install,
          );
        } catch (error) {
          // The server refuses this command while the instance has an active
          // session. Clearing first left a still-configured API-key instance
          // with no key to connect with and nothing able to put it back, so
          // the key is only removed once the instance is gone.
          await recoverRegistryFailure(error, "Provider removal failed.");
          return false;
        }
        if (mustClear && bridge !== undefined) {
          // The instance no longer exists. A clear that fails here leaves a
          // secret behind rather than an unusable provider, so it is retried
          // by the same deferred cleanup the other paths use.
          try {
            await bridge.clearProviderCredential(instanceId);
            credentialCleanupRequired.current.delete(instanceId);
          } catch {
            credentialCleanupRequired.current.add(instanceId);
            if (mounted.current) {
              setMessage(
                "The provider was removed, but its stored credential could not be cleared. Retry cleanup from the Octant app on that computer.",
              );
            }
            return true;
          }
        }
        // Octant assigned this folder and the provider's own CLI filled it.
        // Removing the account does not delete it, so the person is told
        // where the sign-in and history still are.
        const accountDirectory =
          instance.driverKind === "claude"
            ? instance.configuration.configDirectory
            : instance.driverKind === "codex"
              ? instance.configuration.codexHome
              : "isolatedAccountHome" in instance
                ? instance.isolatedAccountHome
                : undefined;
        if (accountDirectory !== undefined && mounted.current) {
          setMessage(
            `${instance.displayName} was removed. Its folder ${accountDirectory} still holds that account's sign-in and history. Delete the folder to remove them.`,
          );
        }
        return true;
      }),
    [client, hostBridge, install, recoverRegistryFailure],
  );
  const providerCredentialStatus = useCallback(
    async (instanceId: ProviderInstanceId): Promise<ProviderCredentialStatus> => {
      if (hostBridge === undefined) return "unavailable";
      try {
        return await hostBridge.providerCredentialStatus(instanceId);
      } catch {
        return "unavailable";
      }
    },
    [hostBridge],
  );
  const clearProviderCredential = useCallback(
    (instanceId: ProviderInstanceId) =>
      queueProviderMutation(mutationQueue, mounted, setBusy, setMessage, async () => {
        if (hostBridge === undefined) {
          if (mounted.current) {
            setMessage(BROWSER_CANNOT_SAVE_KEYS);
          }
          return false;
        }
        try {
          await hostBridge.clearProviderCredential(instanceId);
          return true;
        } catch {
          if (mounted.current) setMessage("The provider credential could not be cleared.");
          return false;
        }
      }),
    [hostBridge],
  );
  const updatePermissionPersistence = useCallback(
    (permissionPersistence: PermissionPersistence) =>
      execute((current) => ({
        kind: "update-provider-defaults",
        expectedVersion: current.defaults.version,
        permissionPersistence,
      })),
    [execute],
  );
  const updateProviderOrder = useCallback(
    (providerOrder: ReadonlyArray<ProviderInstanceId>) =>
      execute((current) => ({
        kind: "update-provider-defaults",
        expectedVersion: current.defaults.version,
        permissionPersistence: current.defaults.permissionPersistence,
        providerOrder,
      })),
    [execute],
  );
  // Settings-defined default agent-eligible pool. Membership is a
  // selection default only: it never configures credentials, activates a
  // provider, or widens authority. An empty list clears the stored pool.
  const updateAgentEligibleModels = useCallback(
    (agentEligibleModels: ReadonlyArray<AgentEligibleModelRef>) =>
      execute((current) => ({
        kind: "update-provider-defaults",
        expectedVersion: current.defaults.version,
        permissionPersistence: current.defaults.permissionPersistence,
        agentEligibleModels,
      })),
    [execute],
  );
  const updateHiddenModels = useCallback(
    (hiddenModels: ReadonlyArray<HiddenProviderModelRef>) =>
      execute((current) => ({
        kind: "update-provider-defaults",
        expectedVersion: current.defaults.version,
        permissionPersistence: current.defaults.permissionPersistence,
        hiddenModels,
      })),
    [execute],
  );
  const probe = useCallback(
    async (instanceId: ProviderInstanceId, options?: { readonly quiet?: boolean }) => {
      if (client === undefined) return false;
      const request = Symbol();
      pendingProbes.current.set(instanceId, request);
      const isCurrent = () => pendingProbes.current.get(instanceId) === request;
      const current = authoritative.current;
      if (current !== undefined) {
        install({
          ...current,
          observedStates: current.observedStates.filter((value) => value.instanceId !== instanceId),
        });
      }
      setProbingIds((current) => new Set(current).add(instanceId));
      setProbeFailures((current) => withoutKey(current, instanceId));
      if (!options?.quiet) setMessage(undefined);
      try {
        const observed = await client.probe(instanceId);
        if (!isCurrent()) return false;
        const current = authoritative.current;
        if (current !== undefined) {
          install({
            ...current,
            observedStates: [
              ...current.observedStates.filter((value) => value.instanceId !== instanceId),
              observed,
            ],
          });
        }
        return true;
      } catch (error) {
        if (!isCurrent()) return false;
        try {
          const loaded = await client.bootstrap();
          if (!isCurrent()) return false;
          install(loaded);
        } catch {
          // The locally cleared snapshot remains fail-closed when authority is unavailable.
          if (!isCurrent()) return false;
        }
        // A probe can be interrupted while the host is restarting or while a
        // discovery sweep is being superseded. That transient lifecycle state
        // is not a provider configuration problem and must not linger as the
        // page-level alert after the next registry snapshot is ready. Other
        // probe failures remain visible through the shared alert and the row's
        // authoritative readiness details.
        if (mounted.current && !isInterruptedFailure(error)) {
          const failure = probeFailureOf(error);
          if (failure !== undefined) {
            setProbeFailures((current) => new Map(current).set(instanceId, failure));
          }
          if (!options?.quiet) setMessage(redactedProbeFailureMessage(error));
        }
        return false;
      } finally {
        if (isCurrent()) {
          pendingProbes.current.delete(instanceId);
          // A failed probe and failed bootstrap must not leave a ready-looking
          // presentation behind after Checking ends.
          if (
            !authoritative.current?.observedStates.some((state) => state.instanceId === instanceId)
          ) {
            presentationObserved.current.delete(instanceId);
            if (mounted.current)
              setPresentationObservedSnapshot(new Map(presentationObserved.current));
          }

          if (mounted.current) {
            setProbingIds((current) => {
              const next = new Set(current);
              next.delete(instanceId);
              return next;
            });
          }
        }
      }
    },
    [client, install],
  );

  // A finished tool check updates the observation every picker reads.
  const recordToolCheck = useCallback(
    (instanceId: ProviderInstanceId, modelId: ProviderModelId, supported: boolean) => {
      const current = authoritative.current;
      if (current === undefined) return;
      install({
        ...current,
        observedStates: current.observedStates.map((state) => {
          if (state.instanceId !== instanceId) return state;
          const priorVerified = state.verifiedToolModelIds ?? [];
          const verifiedToolModelIds = supported
            ? [...new Set([...priorVerified, String(modelId)])].map((id) => id as ProviderModelId)
            : priorVerified.filter((id) => String(id) !== String(modelId));
          return { ...state, verifiedToolModelIds };
        }),
      });
    },
    [install],
  );
  const endToolCheck = useCallback((instanceId: ProviderInstanceId) => {
    if (!mounted.current) return;
    setProbingIds((current) => {
      const next = new Set(current);
      next.delete(instanceId);
      return next;
    });
  }, []);

  const verifyModelTools = useCallback(
    async (
      instanceId: ProviderInstanceId,
      modelId: ProviderModelId,
    ): Promise<ModelToolVerification> => {
      if (client === undefined) return "failed";
      setProbingIds((current) => new Set(current).add(instanceId));
      // Every place that offers Verify tools says the outcome beside the
      // model it checked. Saying it here as well put a passed check in the
      // page's warning slot, so the good news read as an error, twice.
      try {
        const result = await client.execute({
          kind: "verify-model-tools",
          instanceId,
          modelId,
        });
        if (result.kind !== "model-tools-verified") return "failed";
        recordToolCheck(instanceId, modelId, result.appManagedTools === "supported");
        return result.appManagedTools;
      } catch {
        return "failed";
      } finally {
        endToolCheck(instanceId);
      }
    },
    [client, endToolCheck, recordToolCheck],
  );

  // The same one request, with what stopped it, and no page alert: Add
  // endpoint says why a model stayed Chat only next to that model.
  const checkModelTools = useCallback(
    async (instanceId: ProviderInstanceId, modelId: ProviderModelId): Promise<ModelToolCheck> => {
      if (client === undefined) return { outcome: "failed" };
      setProbingIds((current) => new Set(current).add(instanceId));
      try {
        const result = await client.execute({
          kind: "verify-model-tools",
          instanceId,
          modelId,
        });
        if (result.kind !== "model-tools-verified") return { outcome: "failed" };
        recordToolCheck(instanceId, modelId, result.appManagedTools === "supported");
        return { outcome: result.appManagedTools };
      } catch (error) {
        const failure = probeFailureOf(error);
        return failure === undefined ? { outcome: "failed" } : { outcome: "failed", failure };
      } finally {
        endToolCheck(instanceId);
      }
    },
    [client, endToolCheck, recordToolCheck],
  );

  const readInstances = useCallback(
    () => authoritative.current?.instances ?? NO_PROVIDER_INSTANCES,
    [],
  );
  const providerOAuth = useCallback(
    (command: ProviderOAuthCommand) => {
      if (options.serverUrl === undefined || options.windowCapability === undefined) {
        return Promise.resolve(undefined);
      }
      return runProviderOAuthCommand({
        baseUrl: options.serverUrl,
        windowCapability: options.windowCapability,
        command,
      }).catch(() => undefined);
    },
    [options.serverUrl, options.windowCapability],
  );
  // One identity while nothing in it moved, so the surfaces that take the
  // controller whole can bail out of a render that changed none of it.
  return useRetainedRecord({
    status,
    ...(client === undefined ? {} : { client }),
    snapshot,
    instances: snapshot?.instances ?? NO_PROVIDER_INSTANCES,
    readInstances,
    defaults: snapshot?.defaults ?? emptyDefaults,
    observedByInstance: observedSnapshot,
    presentationObservedByInstance: presentationObservedSnapshot,
    busy,
    probingIds,
    updatingIds,
    latestVersions,
    checkLatestVersions,
    credentialManagementAvailable: hostBridge !== undefined,
    ...(message === undefined ? {} : { message }),
    retry: load,
    create,
    createAcpAgent,
    createClaude,
    createOllama,
    createOpenAiCompatible,
    createOutsideProvider,
    createAnthropicCompatible,
    createAzureFoundry,
    createAmazonBedrock,
    createOpenAiImage,
    createGeminiImage,
    createVideo,
    createBflImage,
    createIdeogramImage,
    rename,
    changeBinary,
    changeCodexConfiguration,
    changeClaudeConfiguration,
    changeAcpAgentConfiguration,
    changePiConfiguration,
    changeOhMyPiConfiguration,
    changeOllamaConfiguration,
    changeOutsideHarnessEndpointConfiguration,
    changeOutsideImageConfiguration,
    changeOutsideVideoConfiguration,
    changeOpenAiCompatibleConfiguration,
    changeOpenAiImageConfiguration,
    changeGeminiImageConfiguration,
    changeVideoConfiguration,
    changeBflImageConfiguration,
    changeIdeogramImageConfiguration,
    changeAnthropicCompatibleConfiguration,
    changeAzureFoundryConfiguration,
    changeAmazonBedrockConfiguration,
    setEnabled,
    setClaudeArtifactDelivery,
    setClaudeCodeMode,
    setProviderNativeSetup,
    setProviderOwnMemory,
    acpAgentStep,
    threadNativeSetup,
    draftModels,
    setDataTags,
    setModelDataTags,
    setModelContextWindow,
    remove,
    providerCredentialStatus,
    clearProviderCredential,
    beginProviderAuthentication,
    cancelProviderAuthentication,
    completeProviderAuthentication,
    signOutProviderCli,
    updateProviderCli,
    probe,
    probeFailures,
    verifyModelTools,
    checkModelTools,
    updatePermissionPersistence,
    updateProviderOrder,
    updateAgentEligibleModels,
    updateHiddenModels,
    providerOAuth,
  });
}

export type ProviderController = ReturnType<typeof useProviderController>;

function queueProviderMutation(
  queue: { current: Promise<void> },
  mounted: { readonly current: boolean },
  setBusy: (value: boolean) => void,
  setMessage: (value: string | undefined) => void,
  operation: () => Promise<boolean>,
): Promise<boolean> {
  let result = false;
  const task = queue.current.then(async () => {
    if (mounted.current) {
      setBusy(true);
      setMessage(undefined);
    }
    try {
      result = await operation();
    } finally {
      if (mounted.current) setBusy(false);
    }
  });
  queue.current = task.catch(() => undefined);
  return task.then(() => result);
}

/**
 * The base sentence, plus the reason the host gave for not keeping the key when
 * it gave one (a locked keyring, no keyring running, a missing tool). Only the
 * host's own advice sentences are shown; any other failure text may carry a
 * store diagnostic and stays out of the message.
 */
export function storeFailureMessage(base: string, error: unknown): string {
  if (!(error instanceof Error)) return base;
  const reason = error.message.trim();
  return isKeyringAdvice(reason) ? `${base} ${reason}` : base;
}

async function withTransientCredential(
  credential: TransientProviderCredential,
  operation: (value: string) => Promise<boolean>,
): Promise<boolean> {
  try {
    return await operation(credential.value);
  } finally {
    try {
      credential.clear();
    } catch {
      // Clearing is best-effort because the renderer owns the transient input state.
    }
  }
}

function applyResult(
  result: ProviderRegistryCommandResult,
  current: ProviderRegistrySnapshot,
  install: (snapshot: ProviderRegistrySnapshot) => void,
): void {
  if (result.kind === "provider-created") {
    install({ ...current, instances: [...current.instances, result.instance] });
  } else if (result.kind === "provider-updated") {
    // The server invalidates and clears the runtime observation on config
    // changes and enable/disable toggles, but NOT on a plain rename. Mirror
    // that here: only clear the observed state when the configuration or
    // enabled flag actually changed, so a rename does not cause a UI flicker
    // where the observation disappears. The host's reason a driver is withheld
    // does not depend on either, and the server keeps it when the instance is
    // turned off, so it stays too; dropping it would show the plain Off copy
    // until the next reload.
    const priorInstance = current.instances.find((value) => value.id === result.instance.id);
    const configChanged =
      priorInstance === undefined ||
      JSON.stringify(priorInstance.configuration) !==
        JSON.stringify(result.instance.configuration) ||
      priorInstance.enabled !== result.instance.enabled;
    install({
      ...current,
      instances: current.instances.map((value) =>
        value.id === result.instance.id ? result.instance : value,
      ),
      observedStates: configChanged
        ? current.observedStates.filter(
            (value) =>
              value.instanceId !== result.instance.id ||
              providerWithheldReason(result.instance, value) !== undefined,
          )
        : current.observedStates,
    });
  } else if (result.kind === "provider-removed") {
    install({
      ...current,
      instances: current.instances.filter((value) => value.id !== result.instanceId),
      observedStates: current.observedStates.filter(
        (value) => value.instanceId !== result.instanceId,
      ),
    });
  } else if (result.kind === "provider-model-updated") {
    install({
      ...current,
      catalogs: [
        ...(current.catalogs ?? []).filter(
          (catalog) => String(catalog.instanceId) !== String(result.snapshot.instanceId),
        ),
        result.snapshot,
      ],
    });
  } else if (result.kind === "provider-defaults-updated") {
    install({ ...current, defaults: result.defaults });
  } else if (result.kind === "provider-probed") {
    install({
      ...current,
      observedStates: [
        ...current.observedStates.filter((value) => value.instanceId !== result.result.instanceId),
        result.result,
      ],
    });
  }
}

function cliUpdateMessage(
  result: Extract<ProviderRegistryCommandResult, { kind: "provider-cli-updated" }>,
): string {
  if (result.status === "already-current") {
    return result.currentVersion === undefined
      ? "The provider CLI is already up to date."
      : `The provider CLI is already up to date (${result.currentVersion}).`;
  }
  if (result.status === "probe-failed") {
    const version = result.currentVersion === undefined ? "" : ` at ${result.currentVersion}`;
    const diagnostic = formatProviderProcessDiagnostic(result.diagnostic);
    return `Provider CLI update finished${version}, but the follow-up connection check failed${diagnostic === undefined ? "." : `: ${diagnostic}`}`;
  }
  if (result.status === "version-unknown") {
    return "Provider CLI update finished. The installed version could not be compared.";
  }
  if (result.previousVersion !== undefined && result.currentVersion !== undefined) {
    return `Provider CLI updated from ${result.previousVersion} to ${result.currentVersion}.`;
  }
  return "Provider CLI updated.";
}

function formatProviderProcessDiagnostic(
  diagnostic: ProviderProcessDiagnostic | undefined,
): string | undefined {
  if (diagnostic === undefined) return undefined;
  const result =
    diagnostic.kind === "exited" && diagnostic.exitCode !== undefined
      ? `Exited with code ${diagnostic.exitCode}`
      : diagnostic.kind === "signaled" && diagnostic.signal !== undefined
        ? `Ended by ${diagnostic.signal}`
        : diagnostic.kind === "timed-out"
          ? "Timed out"
          : diagnostic.kind === "cleanup-unconfirmed"
            ? "Process cleanup could not be confirmed"
            : "Provider process failed";
  return `${result}.${diagnostic.stderrContext === undefined ? "" : ` ${diagnostic.stderrContext}`}`;
}

function domainValidationMessage(error: unknown): string {
  // Only surface the error text for invalid-configuration (domain policy
  // rejection) errors, which carry actionable user-facing messages. Other
  // categories (protocol, unavailable, provider-failed) may include internal
  // diagnostics that should not leak to the user.
  if (
    typeof error === "object" &&
    error !== null &&
    "category" in error &&
    error.category === "invalid-configuration" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return "";
}

function withoutKey<Value>(
  current: ReadonlyMap<ProviderInstanceId, Value>,
  key: ProviderInstanceId,
): ReadonlyMap<ProviderInstanceId, Value> {
  if (!current.has(key)) return current;
  const next = new Map(current);
  next.delete(key);
  return next;
}

/** The probe command's own failure, or nothing when the answer was unreadable. */
function probeFailureOf(error: unknown): ProviderProbeFailure | undefined {
  let failure: ProviderFailure;
  try {
    failure = decodeProviderFailure(
      error instanceof ProviderClientFailure
        ? {
            category: error.category,
            message: error.message,
            ...(error.reason === undefined ? {} : { reason: error.reason }),
          }
        : error,
    );
  } catch {
    return undefined;
  }
  return {
    category: failure.category,
    message: failure.message,
    ...(failure.reason === undefined ? {} : { reason: failure.reason }),
    failedAt: new Date().toISOString(),
  };
}

function redactedProbeFailureMessage(error: unknown): string {
  let failure;
  try {
    failure = decodeProviderFailure(
      error instanceof ProviderClientFailure
        ? {
            category: error.category,
            message: error.message,
            ...(error.reason === undefined ? {} : { reason: error.reason }),
            ...(error.diagnostic === undefined ? {} : { diagnostic: error.diagnostic }),
            ...(error.signInNotOffered === true ? { signInNotOffered: true } : {}),
          }
        : error,
    );
  } catch {
    return PROVIDER_UNAVAILABLE;
  }
  const diagnostic = formatProviderProcessDiagnostic(failure.diagnostic);
  if (failure.diagnostic?.stage === "update" && diagnostic !== undefined) {
    return `Provider CLI update failed: ${diagnostic}`;
  }
  if (failure.reason === "runtime-incompatible") return "Provider runtime is incompatible.";
  if (failure.signInNotOffered === true) return "Provider doesn't offer this sign-in.";
  if (failure.reason === "authentication-required") return "Provider authentication is required.";
  if (failure.reason === "runtime-unavailable") return "Provider runtime is unavailable.";
  if (failure.reason === "no-usable-model") return "No usable model is available.";
  if (failure.reason === "driver-incompatible") {
    return "This provider driver does not speak a protocol Octant can use.";
  }
  if (failure.category === "unauthenticated") return "Provider authentication is required.";
  if (failure.category === "invalid-configuration") return "Provider configuration is invalid.";
  if (failure.category === "unsupported") return "Provider operation is unsupported.";
  if (failure.category === "unauthorized") return "Provider operation is not authorized.";
  if (failure.category === "interrupted") return "Provider operation was interrupted.";
  if (failure.category === "stale-resume") return "Provider session state is stale.";
  if (failure.category === "protocol") return "Provider returned an invalid response.";
  if (failure.category === "provider-failed") return "Provider operation failed.";
  if (failure.category === "unavailable" && failure.message.startsWith("Provider CLI update")) {
    return failure.message;
  }
  return PROVIDER_UNAVAILABLE;
}

function isInterruptedFailure(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "category" in error &&
    error.category === "interrupted"
  );
}

/** The create command for a video profile, by the kind its configuration names. */
function createVideoProviderCommand(input: {
  readonly instanceId: ProviderInstanceId;
  readonly expectedVersion: ProviderDefaults["version"];
  readonly displayName: string;
  readonly configuration: VideoProviderConfiguration;
}) {
  const { configuration, ...rest } = input;
  switch (configuration.kind) {
    case "gemini-video-http":
      return { kind: "create-gemini-video-provider" as const, ...rest, configuration };
    case "runway-video-http":
      return { kind: "create-runway-video-provider" as const, ...rest, configuration };
    case "fal-video-http":
      return { kind: "create-fal-video-provider" as const, ...rest, configuration };
  }
}

/** The change command for a video profile, by the kind its configuration names. */
function changeVideoConfigurationCommand(input: {
  readonly instanceId: ProviderInstanceId;
  readonly expectedVersion: ProviderInstance["version"];
  readonly configuration: VideoProviderConfiguration;
}) {
  const { configuration, ...rest } = input;
  switch (configuration.kind) {
    case "gemini-video-http":
      return { kind: "change-gemini-video-configuration" as const, ...rest, configuration };
    case "runway-video-http":
      return { kind: "change-runway-video-configuration" as const, ...rest, configuration };
    case "fal-video-http":
      return { kind: "change-fal-video-configuration" as const, ...rest, configuration };
  }
}
