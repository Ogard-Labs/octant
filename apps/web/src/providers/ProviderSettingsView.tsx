import "../styles/provider-settings.css";
import type { VideoProviderConfiguration } from "./configuration/configurationValues";
import {
  isAcpAgentKind,
  type AcpAgentConfiguration,
  type AgentEligibleModelRef,
  type HiddenProviderModelRef,
  type AnthropicCompatibleProviderConfiguration,
  type AmazonBedrockProviderConfiguration,
  type AzureFoundryProviderConfiguration,
  type BflImageProviderConfiguration,
  type ClaudeProviderConfiguration,
  type CodexProviderConfiguration,
  type DiscoverySnapshot,
  type IdeogramImageProviderConfiguration,
  type GeminiImageProviderConfiguration,
  type OpenAiCompatibleProviderConfiguration,
  type OpenAiImageProviderConfiguration,
  type OllamaProviderConfiguration,
  type OutsideHarnessEndpointProviderConfiguration,
  type OutsideImageProviderConfiguration,
  type OutsideProviderDriverListing,
  type OutsideVideoProviderConfiguration,
  type OhMyPiProviderConfiguration,
  type PiProviderConfiguration,
  type PermissionPersistence,
  type ProviderCredentialStatus,
  type ProviderAuthenticationAttempt,
  type ProviderDefaults,
  type ProviderDataTags,
  type ProviderInstance,
  type ProviderInstanceId,
  type ProviderModelId,
  type ProviderObservedState,
} from "@octant/contracts";
import { isMediaProfileDriverKind } from "@octant/domain";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { ProviderUsageLimitsClient } from "@octant/client-runtime/provider-usage-limits-client";
import { SettingsEmptyPage } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import type { ProviderKeyHost } from "./providerKeyHost";
import { AddProviderWizard, GENERAL_PROVIDER_TYPES } from "./wizard/AddProviderWizard";
import { ProviderGlyph } from "./ProviderGlyph";
import { ProviderSettingsList } from "./ProviderSettingsList";
import { isModelEndpointDriverKind } from "./providerSettingsPresentation";
import type {
  AcpAgentStep,
  ModelToolVerification,
  ProviderAuthenticationOutcome,
  TransientProviderCredential,
} from "./useProviderController";
import type { LocateBinaryOutcome } from "./useDiscoveryController";
import { OctantAlert } from "../ui/base/OctantAlert";

export interface ProviderSettingsViewProps {
  readonly providerCloudSessionClient?: import("@octant/client-runtime/provider-cloud-session-client").ProviderCloudSessionClient;
  readonly status: "loading" | "ready" | "disconnected";
  readonly instances: ReadonlyArray<ProviderInstance>;
  readonly usageLimitsClient?: ProviderUsageLimitsClient;
  readonly discoverySnapshot?: DiscoverySnapshot;
  /** What the scan found that is not in the list yet, drawn under it. */
  readonly discovery?: ReactNode;
  /** The scan itself, so the list's head can run it again. */
  readonly scan?: { readonly scanning: boolean; readonly onScan: () => Promise<void> };
  readonly defaults: ProviderDefaults;
  readonly observedByInstance: ReadonlyMap<ProviderInstanceId, ProviderObservedState>;
  /**
   * A presentation-only projection used while a probe replaces an observation.
   * It may retain the last known model geometry, but never feeds authority or
   * model eligibility decisions.
   */
  readonly presentationObservedByInstance?: ReadonlyMap<ProviderInstanceId, ProviderObservedState>;
  readonly probingIds: ReadonlySet<ProviderInstanceId>;
  readonly updatingIds?: ReadonlySet<ProviderInstanceId>;
  /** Newest published release per CLI, when the host could read it. */
  readonly latestVersions?: ReadonlyMap<ProviderInstanceId, string>;
  /** Asks the host for the newest releases; called when this page opens. */
  readonly onCheckLatestVersions?: () => void;
  /**
   * Opens the one Add provider flow, which also adds API providers and model
   * endpoints. Without it, Add provider opens the account steps alone.
   */
  readonly onAddProvider?: () => void;
  readonly busy: boolean;
  readonly credentialManagementAvailable: boolean;
  readonly message?: string;
  readonly hostBridge?: ProviderKeyHost | null;
  /** Desktop-managed OpenCode updates run over local desktop IPC only; pass
   * `false` when viewing another computer so the section is omitted. */
  readonly showManagedOpenCodeUpdate?: boolean;
  /** Open provider-owned sign-in pages through the desktop host bridge. */
  readonly onOpenExternalUrl?: (url: string) => void;
  readonly onCreate: (
    driverKind: "opencode" | "codex" | "pi" | "oh-my-pi",
    displayName: string,
    binaryPath: string,
    accent?: string,
    external?: { readonly serverUrl: string; readonly credential: TransientProviderCredential },
  ) => Promise<boolean>;
  /** Creates any ACP agent; an API-key posture carries the key to store. */
  readonly onCreateAcpAgent: (
    displayName: string,
    configuration: AcpAgentConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly onCreateOpenAiCompatible: (
    displayName: string,
    configuration: OpenAiCompatibleProviderConfiguration,
    credential: TransientProviderCredential,
    preassignedInstanceId?: ProviderInstanceId,
  ) => Promise<boolean>;
  readonly onCreateAnthropicCompatible: (
    displayName: string,
    configuration: AnthropicCompatibleProviderConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly onCreateAzureFoundry: (
    displayName: string,
    configuration: AzureFoundryProviderConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  /** Amazon Bedrock takes no key: it signs in from the host's terminal once added. */
  readonly onCreateAmazonBedrock: (
    displayName: string,
    configuration: AmazonBedrockProviderConfiguration,
  ) => Promise<boolean>;
  readonly onCreateOpenAiImage: (
    displayName: string,
    configuration: OpenAiImageProviderConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly onCreateGeminiImage: (
    displayName: string,
    configuration: GeminiImageProviderConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly onCreateVideo: (
    displayName: string,
    configuration: VideoProviderConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly onCreateBflImage: (
    displayName: string,
    configuration: BflImageProviderConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly onCreateIdeogramImage: (
    displayName: string,
    configuration: IdeogramImageProviderConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly onCreateClaude: (
    displayName: string,
    configuration: ClaudeProviderConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly onCreateOllama: (
    displayName: string,
    configuration: OllamaProviderConfiguration,
  ) => Promise<boolean>;
  readonly onRename: (instanceId: ProviderInstanceId, displayName: string) => Promise<boolean>;
  readonly onChangeBinary: (instanceId: ProviderInstanceId, binaryPath: string) => Promise<boolean>;
  /**
   * "Locate binary" on a runtime card: the host's native file picker chooses
   * the executable and the host checks it. Absent where there is no picker.
   */
  readonly onLocateBinary?: (instanceId: ProviderInstanceId) => Promise<LocateBinaryOutcome>;
  /**
   * A runtime card's offer to use a binary the host's latest scan found, when
   * the card's own binary is missing or incompatible. The host accepts only a
   * path from that scan and checks it first.
   */
  readonly onUseScannedBinary?: (
    instanceId: ProviderInstanceId,
    binaryPath: string,
  ) => Promise<LocateBinaryOutcome>;
  readonly onChangeOpenAiCompatibleConfiguration: (
    instanceId: ProviderInstanceId,
    configuration: OpenAiCompatibleProviderConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly onChangeAnthropicCompatibleConfiguration: (
    instanceId: ProviderInstanceId,
    configuration: AnthropicCompatibleProviderConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly onChangeAzureFoundryConfiguration: (
    instanceId: ProviderInstanceId,
    configuration: AzureFoundryProviderConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly onChangeAmazonBedrockConfiguration: (
    instanceId: ProviderInstanceId,
    configuration: AmazonBedrockProviderConfiguration,
  ) => Promise<boolean>;
  readonly onChangeOpenAiImageConfiguration: (
    instanceId: ProviderInstanceId,
    configuration: OpenAiImageProviderConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly onChangeGeminiImageConfiguration: (
    instanceId: ProviderInstanceId,
    configuration: GeminiImageProviderConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly onChangeVideoConfiguration: (
    instanceId: ProviderInstanceId,
    configuration: VideoProviderConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly onChangeBflImageConfiguration: (
    instanceId: ProviderInstanceId,
    configuration: BflImageProviderConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly onChangeIdeogramImageConfiguration: (
    instanceId: ProviderInstanceId,
    configuration: IdeogramImageProviderConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly onChangeCodexConfiguration: (
    instanceId: ProviderInstanceId,
    configuration: CodexProviderConfiguration,
    options?: { readonly reassignAccountDirectory?: boolean },
  ) => Promise<boolean>;
  readonly onChangeClaudeConfiguration: (
    instanceId: ProviderInstanceId,
    configuration: ClaudeProviderConfiguration,
    credential: TransientProviderCredential,
    options?: { readonly reassignAccountDirectory?: boolean },
  ) => Promise<boolean>;
  /** Reconfigures any ACP agent; an API-key posture may carry a new key. */
  readonly onChangeAcpAgentConfiguration: (
    instanceId: ProviderInstanceId,
    configuration: AcpAgentConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly onChangePiConfiguration: (
    instanceId: ProviderInstanceId,
    configuration: PiProviderConfiguration,
  ) => Promise<boolean>;
  readonly onChangeOhMyPiConfiguration: (
    instanceId: ProviderInstanceId,
    configuration: OhMyPiProviderConfiguration,
  ) => Promise<boolean>;
  readonly onChangeOllamaConfiguration: (
    instanceId: ProviderInstanceId,
    configuration: OllamaProviderConfiguration,
  ) => Promise<boolean>;
  /** Changes an outside driver provider's address, key placement, and models; a new key goes to the host's keychain. */
  readonly onChangeOutsideHarnessEndpointConfiguration?: (
    instanceId: ProviderInstanceId,
    configuration: OutsideHarnessEndpointProviderConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly onChangeOutsideImageConfiguration?: (
    instanceId: ProviderInstanceId,
    configuration: OutsideImageProviderConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly onChangeOutsideVideoConfiguration?: (
    instanceId: ProviderInstanceId,
    configuration: OutsideVideoProviderConfiguration,
    credential: TransientProviderCredential,
  ) => Promise<boolean>;
  readonly outsideDrivers?: ReadonlyArray<OutsideProviderDriverListing> | undefined;
  readonly onBeginProviderAuthentication: (
    instance: ProviderInstance,
  ) => Promise<ProviderAuthenticationAttempt | undefined>;
  readonly onCancelProviderAuthentication?:
    | ((
        instanceId: ProviderInstanceId,
        attemptId: ProviderAuthenticationAttempt["attemptId"],
      ) => Promise<void>)
    | undefined;
  readonly onSignOutProviderCli?: ((instance: ProviderInstance) => Promise<boolean>) | undefined;
  readonly onCompleteProviderAuthentication: (
    instanceId: ProviderInstanceId,
    attemptId: ProviderAuthenticationAttempt["attemptId"],
    code?: string,
  ) => Promise<ProviderAuthenticationOutcome>;
  readonly onUpdateProviderCli?: (instanceId: ProviderInstanceId) => Promise<boolean>;
  readonly onProviderCredentialStatus: (
    instanceId: ProviderInstanceId,
  ) => Promise<ProviderCredentialStatus>;
  readonly onClearProviderCredential: (instanceId: ProviderInstanceId) => Promise<boolean>;
  readonly onProviderOAuth?: (
    command: import("./ProviderOAuthSignIn").ProviderOAuthCommand,
  ) => Promise<import("./ProviderOAuthSignIn").ProviderOAuthCommandResult | undefined>;
  /** Starts and polls device-code organization sign-in (Bedrock or opted-in Azure AI Foundry). Pass `null` on a remote computer without it to suppress the local bridge fallback. */
  readonly onProviderDeviceSignIn?:
    | import("../shell/hostBridge").ProviderDeviceSignInBridge["providerDeviceSignIn"]
    | null;
  readonly onSetEnabled: (instanceId: ProviderInstanceId, enabled: boolean) => Promise<boolean>;
  /** Turns delivering documents as Claude artifacts on or off for one Claude account. */
  readonly onSetClaudeArtifactDelivery?: (
    instanceId: ProviderInstanceId,
    enabled: boolean,
  ) => Promise<boolean>;
  /** Turns Claude Code's experimental Code Mode on or off for one Claude account. */
  readonly onSetClaudeCodeMode?: (
    instanceId: ProviderInstanceId,
    enabled: boolean,
  ) => Promise<boolean>;
  /** Local Settings owns Experimental. A paired or linked host keeps its own control. */
  readonly onOpenExperimental?: () => void;
  /** Lets one key provider account run as itself, or turns that off. */
  readonly onSetProviderNativeSetup?: (
    instanceId: ProviderInstanceId,
    enabled: boolean,
  ) => Promise<boolean>;
  /** Turns one Claude Code or Codex account's own memory on or off. */
  /** Adds, installs, trusts, turns on or removes any ACP agent, one step at a time. */
  readonly onAcpAgentStep?: (step: AcpAgentStep) => Promise<boolean>;
  readonly onSetProviderOwnMemory?: (
    instanceId: ProviderInstanceId,
    enabled: boolean,
  ) => Promise<boolean>;
  readonly onDataTagsChange: (
    instanceId: ProviderInstanceId,
    dataTags: ProviderDataTags,
  ) => Promise<boolean>;
  readonly onModelDataTagsChange: (
    instanceId: ProviderInstanceId,
    modelId: ProviderModelId,
    dataTags: ProviderDataTags,
  ) => Promise<boolean>;
  /** Sets or, with `undefined`, clears a model's context window override. */
  readonly onModelContextWindowChange?: (
    instanceId: ProviderInstanceId,
    modelId: ProviderModelId,
    contextWindow: number | undefined,
  ) => Promise<boolean>;
  readonly onRemove: (instanceId: ProviderInstanceId) => Promise<boolean>;
  readonly onProbe: (
    instanceId: ProviderInstanceId,
    options?: { readonly quiet?: boolean },
  ) => Promise<boolean>;
  readonly onVerifyModelTools: (
    instanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ) => Promise<ModelToolVerification>;
  readonly onPermissionPersistenceChange: (value: PermissionPersistence) => Promise<boolean>;
  readonly onProviderOrderChange: (
    providerOrder: ReadonlyArray<ProviderInstanceId>,
  ) => Promise<boolean>;
  readonly onAgentEligibleModelsChange: (
    agentEligibleModels: ReadonlyArray<AgentEligibleModelRef>,
  ) => Promise<boolean>;
  readonly onHiddenModelsChange: (
    hiddenModels: ReadonlyArray<HiddenProviderModelRef>,
  ) => Promise<boolean>;
  readonly onRetry: () => Promise<boolean>;
}

function keepUnlistedProviderOrder(
  visibleOrder: ReadonlyArray<ProviderInstanceId>,
  stored: ReadonlyArray<ProviderInstanceId> | undefined,
): ReadonlyArray<ProviderInstanceId> {
  const visible = new Set(visibleOrder);
  const retained = (stored ?? []).filter((id) => !visible.has(id));
  return retained.length === 0 ? visibleOrder : [...visibleOrder, ...retained];
}

/** The wizard is open: from a card (with its provider) or from Add provider. */
interface AddWizardRequest {
  readonly sequence: number;
  readonly preset?: {
    readonly providerType: import("./configuration/ProviderCreateForm").ProviderCreateProviderType;
    readonly displayName: string;
    readonly binaryPath: string;
  };
}

/**
 * The next free "<name> (n)" for another account of a card's driver, so the
 * model picker can tell the accounts apart before the person renames it.
 */
function suggestedAccountName(
  instances: ReadonlyArray<ProviderInstance>,
  source: ProviderInstance,
): string {
  // A trailing "(n)" is an account sequence only when an account of the same
  // driver carries the name without it; otherwise the number is the person's
  // own, as in "Claude Research (2024)", and stays part of the name.
  const unnumbered = source.displayName.replace(/\s*\(\d+\)$/, "").trim();
  const base =
    unnumbered !== source.displayName &&
    instances.some(
      (instance) =>
        instance.driverKind === source.driverKind &&
        instance.displayName.toLowerCase() === unnumbered.toLowerCase(),
    )
      ? unnumbered
      : source.displayName;
  const taken = new Set(instances.map((instance) => instance.displayName.toLowerCase()));
  let number = 2;
  while (taken.has(`${base} (${number})`.toLowerCase())) number += 1;
  return `${base} (${number})`;
}

/** The makers a person is most likely to have an account with, for the setup card. */
const SETUP_MARKS = [
  { driverKind: "claude", displayName: "Claude" },
  { driverKind: "codex", displayName: "Codex" },
  { driverKind: "gemini", displayName: "Gemini" },
  { driverKind: "opencode", displayName: "OpenCode" },
  { driverKind: "ollama", displayName: "Ollama" },
] as const;

export function ProviderSettingsView(props: ProviderSettingsViewProps) {
  const [wizard, setWizard] = useState<AddWizardRequest | undefined>(undefined);
  const [detailOpen, setDetailOpen] = useState(false);
  const noteDetail = useCallback(
    (name: string | undefined) => setDetailOpen(name !== undefined),
    [],
  );
  const { instances, onCheckLatestVersions } = props;
  useEffect(() => {
    onCheckLatestVersions?.();
  }, [instances, onCheckLatestVersions]);
  const addProvider = () =>
    props.onAddProvider === undefined
      ? setWizard({ sequence: (wizard?.sequence ?? 0) + 1 })
      : props.onAddProvider();
  // Filled only on the setup card, where it is the page's one thing to do. In
  // the list it is a secondary button, as every Add in a list is.
  const addProviderButton = (variant: "default" | "secondary") => (
    <OctantButton
      aria-haspopup="dialog"
      className="window-no-drag"
      onClick={addProvider}
      size="sm"
      type="button"
      variant={variant}
    >
      Add provider
    </OctantButton>
  );
  const nothingAdded = props.instances.every((instance) =>
    isMediaProfileDriverKind(instance.driverKind),
  );
  // The settings shell already renders the pane's title and description;
  // repeating an identity heading here read as three titles in a row, so the
  // pane goes straight to the person's providers, then what the scan found
  // beside them. Everything else is in the page's Advanced fold.
  return (
    <div
      className="provider-settings"
      // While one provider's page is open, the sections under the list (and,
      // by the stylesheet, the page's other sections) step out of the way.
      {...(detailOpen ? { "data-provider-detail": "true" } : {})}
    >
      <div aria-live="polite" className="provider-settings__message-slot">
        {props.status === "loading" ? <p role="status">Loading providers…</p> : null}
        {props.status === "disconnected" ? (
          <OctantButton
            className="settings-view__action"
            onClick={() => void props.onRetry()}
            type="button"
            variant="secondary"
          >
            Retry provider connection
          </OctantButton>
        ) : null}
        {props.message === undefined ? null : (
          <OctantAlert className="provider-settings__alert" tone="warning">
            {props.message}
          </OctantAlert>
        )}
      </div>
      <ProviderSettingsList
        onDetailChange={noteDetail}
        busy={props.busy}
        onAddAccount={(source) => {
          const providerType = source.driverKind;
          if (
            providerType !== "claude" &&
            providerType !== "codex" &&
            providerType !== "opencode" &&
            !isAcpAgentKind(providerType)
          )
            return;
          const binaryPath =
            "binaryPath" in source.configuration ? source.configuration.binaryPath : "";
          setWizard((current) => ({
            sequence: (current?.sequence ?? 0) + 1,
            preset: {
              providerType,
              displayName: suggestedAccountName(props.instances, source),
              binaryPath,
            },
          }));
        }}
        addAction={addProviderButton("secondary")}
        {...(props.scan === undefined ? {} : { scan: props.scan })}
        {...(nothingAdded
          ? {
              setupCard: (
                <SettingsEmptyPage
                  action={addProviderButton("default")}
                  icon={SETUP_MARKS.map((mark) => (
                    <ProviderGlyph key={mark.driverKind} {...mark} size={20} />
                  ))}
                  iconKind="brands"
                  title="Connect your first provider"
                >
                  A subscription you have, an API key, or a model on this computer.
                </SettingsEmptyPage>
              ),
            }
          : {})}
        credentialManagementAvailable={props.credentialManagementAvailable}
        {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
        defaults={props.defaults}
        discoverySnapshot={props.discoverySnapshot}
        showDetectionGroups
        instances={props.instances.filter(
          (instance) =>
            !isMediaProfileDriverKind(instance.driverKind) &&
            !isModelEndpointDriverKind(instance.driverKind),
        )}
        agentEligibleInstances={props.instances.filter(
          (instance) => !isMediaProfileDriverKind(instance.driverKind),
        )}
        observedByInstance={props.observedByInstance}
        {...(props.presentationObservedByInstance === undefined
          ? {}
          : { presentationObservedByInstance: props.presentationObservedByInstance })}
        probingIds={props.probingIds}
        {...(props.updatingIds === undefined ? {} : { updatingIds: props.updatingIds })}
        {...(props.latestVersions === undefined ? {} : { latestVersions: props.latestVersions })}
        status={props.status}
        onAgentEligibleModelsChange={props.onAgentEligibleModelsChange}
        onHiddenModelsChange={props.onHiddenModelsChange}
        onBeginProviderAuthentication={props.onBeginProviderAuthentication}
        onCancelProviderAuthentication={props.onCancelProviderAuthentication}
        onSignOutProviderCli={props.onSignOutProviderCli}
        {...(props.onOpenExternalUrl === undefined
          ? {}
          : { onOpenExternalUrl: props.onOpenExternalUrl })}
        onChangeAnthropicCompatibleConfiguration={props.onChangeAnthropicCompatibleConfiguration}
        onChangeAzureFoundryConfiguration={props.onChangeAzureFoundryConfiguration}
        onChangeBinary={props.onChangeBinary}
        {...(props.onLocateBinary === undefined ? {} : { onLocateBinary: props.onLocateBinary })}
        {...(props.onUseScannedBinary === undefined
          ? {}
          : { onUseScannedBinary: props.onUseScannedBinary })}
        {...(props.usageLimitsClient === undefined
          ? {}
          : { usageLimitsClient: props.usageLimitsClient })}
        onChangeClaudeConfiguration={props.onChangeClaudeConfiguration}
        onChangeCodexConfiguration={props.onChangeCodexConfiguration}
        onChangeAcpAgentConfiguration={props.onChangeAcpAgentConfiguration}
        onChangeOhMyPiConfiguration={props.onChangeOhMyPiConfiguration}
        onChangeOllamaConfiguration={props.onChangeOllamaConfiguration}
        {...(props.onChangeOutsideHarnessEndpointConfiguration === undefined
          ? {}
          : {
              onChangeOutsideHarnessEndpointConfiguration:
                props.onChangeOutsideHarnessEndpointConfiguration,
            })}
        {...(props.onChangeOutsideImageConfiguration === undefined
          ? {}
          : {
              onChangeOutsideImageConfiguration: props.onChangeOutsideImageConfiguration,
            })}
        {...(props.onChangeOutsideVideoConfiguration === undefined
          ? {}
          : {
              onChangeOutsideVideoConfiguration: props.onChangeOutsideVideoConfiguration,
            })}
        {...(props.outsideDrivers === undefined ? {} : { outsideDrivers: props.outsideDrivers })}
        onChangeOpenAiCompatibleConfiguration={props.onChangeOpenAiCompatibleConfiguration}
        onChangeOpenAiImageConfiguration={props.onChangeOpenAiImageConfiguration}
        onChangeGeminiImageConfiguration={props.onChangeGeminiImageConfiguration}
        onChangeVideoConfiguration={props.onChangeVideoConfiguration}
        onChangeBflImageConfiguration={props.onChangeBflImageConfiguration}
        onChangeIdeogramImageConfiguration={props.onChangeIdeogramImageConfiguration}
        onChangePiConfiguration={props.onChangePiConfiguration}
        onClearProviderCredential={props.onClearProviderCredential}
        {...(props.onProviderOAuth === undefined ? {} : { onProviderOAuth: props.onProviderOAuth })}
        onCompleteProviderAuthentication={props.onCompleteProviderAuthentication}
        {...(props.onUpdateProviderCli === undefined
          ? {}
          : { onUpdateProviderCli: props.onUpdateProviderCli })}
        onProbe={props.onProbe}
        onProviderCredentialStatus={props.onProviderCredentialStatus}
        onProviderOrderChange={(visibleOrder) =>
          props.onProviderOrderChange(
            keepUnlistedProviderOrder(visibleOrder, props.defaults.providerOrder),
          )
        }
        onRemove={props.onRemove}
        onRename={props.onRename}
        onSetEnabled={props.onSetEnabled}
        {...(props.onSetClaudeArtifactDelivery === undefined
          ? {}
          : { onSetClaudeArtifactDelivery: props.onSetClaudeArtifactDelivery })}
        {...(props.onSetClaudeCodeMode === undefined
          ? {}
          : { onSetClaudeCodeMode: props.onSetClaudeCodeMode })}
        {...(props.onOpenExperimental === undefined
          ? {}
          : { onOpenExperimental: props.onOpenExperimental })}
        {...(props.onSetProviderNativeSetup === undefined
          ? {}
          : { onSetProviderNativeSetup: props.onSetProviderNativeSetup })}
        {...(props.onSetProviderOwnMemory === undefined
          ? {}
          : { onSetProviderOwnMemory: props.onSetProviderOwnMemory })}
        onDataTagsChange={props.onDataTagsChange}
        onModelDataTagsChange={props.onModelDataTagsChange}
        {...(props.onModelContextWindowChange === undefined
          ? {}
          : { onModelContextWindowChange: props.onModelContextWindowChange })}
        onVerifyModelTools={props.onVerifyModelTools}
      />
      {props.discovery}
      <OctantDialogPresence>
        {wizard === undefined ? null : (
          <AddProviderWizard
            authentication={props}
            key={wizard.sequence}
            busy={props.busy}
            credentialManagementAvailable={props.credentialManagementAvailable}
            discoverySnapshot={props.discoverySnapshot}
            instances={props.instances}
            {...(props.message === undefined ? {} : { message: props.message })}
            observedByInstance={props.observedByInstance}
            onClose={() => setWizard(undefined)}
            onCreate={props.onCreate}
            onCreateAcpAgent={props.onCreateAcpAgent}
            onCreateClaude={props.onCreateClaude}
            onProbe={props.onProbe}
            {...(wizard.preset === undefined ? {} : { preset: wizard.preset })}
            probingIds={props.probingIds}
            providerTypes={GENERAL_PROVIDER_TYPES}
          />
        )}
      </OctantDialogPresence>
    </div>
  );
}
