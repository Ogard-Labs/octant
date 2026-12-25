import { OH_MY_PI_MINIMUM_VERSION } from "@octant/contracts/providers";
import type {
  AgentEligibleModelRef,
  DiscoverySnapshot,
  HiddenProviderModelRef,
  HostPlatform,
  ProviderInstance,
  ProviderInstanceId,
  ProviderDataTag,
  ProviderDataTags,
  ProviderModelId,
  ProviderObservedState,
} from "@octant/contracts";
import { ProviderRuntimeIntegrationFacts } from "./ProviderRuntimeIntegrationFacts";
import {
  acpAgentProfile,
  isIsolatedAcpAuthentication,
  type AcpAgentProviderInstance,
} from "@octant/contracts";
import {
  formatOpenCodeAuthCommand,
  canLocateRuntimeBinary,
  claudeAccountUsesAssignedDirectory,
  codexAccountUsesAssignedDirectory,
  isAcpAgentInstance,
  isMediaProfileDriverKind,
  isKeyProviderDriverKind,
  isNewerProviderRelease,
  modelCanTakeDelegatedWork,
  subscriptionDescriptorIdOf,
  supportsProviderCliUpdate,
} from "@octant/domain";
import { CircleCheck, ChevronDown, ChevronLeft, ChevronUp, Ellipsis } from "../ui/icons";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ProviderFact } from "./ProviderFact";
import { ProviderToolVerification } from "./ProviderToolVerification";
import { AccountSignIn, ProviderComputerNameContext, signsInWithOwnCli } from "./AccountSignIn";
import { ClaudeArtifactDeliverySetting } from "./ClaudeArtifactDeliverySetting";
import { ClaudeCodeModeSetting } from "./ClaudeCodeModeSetting";
import {
  ProviderNativeSetupSetting,
  ProviderOwnMemorySetting,
  type ProviderNativeSetupSettingProps,
  type ProviderOwnMemorySettingProps,
} from "./ProviderNativeSetupSetting";
import { ModelContextWindowField } from "./ModelContextWindowField";
import { hostCredentialStore, thisComputerName, useHostPlatform } from "../platform";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantMenu, type OctantMenuAction } from "../ui/base/OctantMenu";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import {
  SettingRow,
  SettingsAddRow,
  SettingsEmptyRow,
  SettingsFold,
  SettingsSection,
} from "../settings/primitives";
import { readableModelId } from "./providerModelLabel";
import { ProviderUsageLimitsPanel } from "../usage/ProviderUsageLimitsPanel";
import { ProviderGlyph } from "./ProviderGlyph";
import {
  AcpAgentConfigurationForm,
  AnthropicConfigurationForm,
  BflImageConfigurationForm,
  ClaudeConfigurationForm,
  CodexConfigurationForm,
  FoundryConfigurationForm,
  GeminiImageConfigurationForm,
  VideoConfigurationForm,
  HttpConfigurationForm,
  IdeogramImageConfigurationForm,
  OpenAiImageConfigurationForm,
  OhMyPiConfigurationForm,
  OllamaConfigurationForm,
  PiConfigurationForm,
  SubscriptionEndpointSignIn,
} from "./ProviderSettingsConfiguration";
import { acpAuthenticationFact } from "./configuration/AcpConfigurationForms";
import { ConfigurationSaveButton } from "./configuration/ConfigurationSaveButton";
import {
  OutsideDriverConfigurationForm,
  OutsideImageDriverConfigurationForm,
  OutsideVideoDriverConfigurationForm,
} from "./configuration/OutsideDriverConfigurationForm";
import { credentialStatusLabel, useCredentialStatus } from "./ProviderSettingsCredentials";
import { ProviderApiKeyEditor, acceptsApiKeyPool } from "./ProviderApiKeyEditor";
import { ProviderLinkedKeyEditor } from "./ProviderLinkedKeyEditor";
import {
  capabilityLabels,
  turnModesLabel,
  driverLabel,
  outsideDriverHoldGuidance,
  providerRefusalCopy,
  providerRefusalGuidance,
  providerWithheldReason,
  formatProbeTimestamp,
  incompatibleReadinessFacts,
  protocolLabel,
  ownReviewerLabel,
  reviewVerdictsLabel,
  sessionRollbackLabel,
  windowsChatBoundaryLabel,
  providerDetectionBlockedReason,
  providerProcessDiagnosticFacts,
  providerProcessFailureSummary,
  providerRowReadinessLabel,
  titleCase,
  claudeAuthenticationLabel,
  isAbsenceProven,
  isDetectedLocally,
  providerBinaryPath,
} from "./providerSettingsPresentation";
import type { ProviderSettingsViewProps } from "./ProviderSettingsView";
import type { LocateBinaryOutcome } from "./useDiscoveryController";

export type ProviderSettingsListProps = Pick<
  ProviderSettingsViewProps,
  | "status"
  | "instances"
  | "defaults"
  | "observedByInstance"
  | "probingIds"
  | "updatingIds"
  | "latestVersions"
  | "busy"
  | "credentialManagementAvailable"
  | "hostBridge"
  | "onRename"
  | "onChangeBinary"
  | "onLocateBinary"
  | "onUseScannedBinary"
  | "usageLimitsClient"
  | "onChangeClaudeConfiguration"
  | "onChangeCodexConfiguration"
  | "onChangeAcpAgentConfiguration"
  | "onChangePiConfiguration"
  | "onChangeOhMyPiConfiguration"
  | "onChangeOllamaConfiguration"
  | "onChangeOutsideHarnessEndpointConfiguration"
  | "onChangeOutsideImageConfiguration"
  | "onChangeOutsideVideoConfiguration"
  | "outsideDrivers"
  | "onChangeOpenAiCompatibleConfiguration"
  | "onChangeAnthropicCompatibleConfiguration"
  | "onChangeAzureFoundryConfiguration"
  | "onChangeOpenAiImageConfiguration"
  | "onChangeGeminiImageConfiguration"
  | "onChangeVideoConfiguration"
  | "onChangeBflImageConfiguration"
  | "onChangeIdeogramImageConfiguration"
  | "onProviderCredentialStatus"
  | "onClearProviderCredential"
  | "onProviderOAuth"
  | "onBeginProviderAuthentication"
  | "onCancelProviderAuthentication"
  | "onSignOutProviderCli"
  | "onOpenExternalUrl"
  | "onCompleteProviderAuthentication"
  | "onUpdateProviderCli"
  | "onSetEnabled"
  | "onSetClaudeArtifactDelivery"
  | "onSetClaudeCodeMode"
  | "onOpenExperimental"
  | "onSetProviderNativeSetup"
  | "onSetProviderOwnMemory"
  | "onDataTagsChange"
  | "onModelDataTagsChange"
  | "onModelContextWindowChange"
  | "onRemove"
  | "onProbe"
  | "onVerifyModelTools"
  | "onProviderOrderChange"
  | "onAgentEligibleModelsChange"
  | "onHiddenModelsChange"
> & {
  readonly discoverySnapshot: DiscoverySnapshot | undefined;
  readonly presentationObservedByInstance?: ReadonlyMap<ProviderInstanceId, ProviderObservedState>;
  readonly createForm?: ReactNode;
  /** The page's one main action, at the head of the list: Add provider. */
  readonly addAction?: ReactNode;
  /**
   * Claude and Codex cards offer "Add account" when this is given: it opens
   * the create form for another account of the same driver.
   */
  readonly onAddAccount?: (instance: ProviderInstance) => void;
  readonly heading?: string;
  /** The sentence under the heading; null for none, on a page the default rule is not about. */
  readonly note?: string | null;
  /** Looks for installed providers again, from the head of the list. */
  readonly scan?: ProviderSettingsViewProps["scan"];
  /** Stands for the whole list while there is no provider at all. */
  readonly setupCard?: ReactNode;
  readonly showAgentEligibleModels?: boolean;
  /**
   * The instances whose models the agent-eligible pool offers, when the pool
   * spans more than this list shows: the pool is one setting across every
   * page that lists providers.
   */
  readonly agentEligibleInstances?: ReadonlyArray<ProviderInstance>;
  /** The endpoint whose subscription sign-in begins as soon as it is shown. */
  readonly signInStartingId?: ProviderInstanceId;
  /** The Providers page separates detected rows from supported rows. */
  readonly showDetectionGroups?: boolean;
  readonly showReorder?: boolean;
  /** Names the provider whose page is open, or undefined back on the list. */
  readonly onDetailChange?: (providerName: string | undefined) => void;
};

export function ProviderSettingsList(props: ProviderSettingsListProps) {
  const [reordering, setReordering] = useState(false);
  // `null` means no row may stay open (the person went back to the list).
  const [openedRowId, setOpenedRowId] = useState<ProviderInstance["id"] | null>();
  // The provider a person opened stands alone as a page of its own, with a way
  // back. A row the list opens by itself (a sign-in is waiting) stays in the
  // list: arriving on someone's detail page unasked would hide the others.
  const [detailRowId, setDetailRowId] = useState<ProviderInstance["id"]>();
  const detailInstance =
    detailRowId === undefined
      ? undefined
      : props.instances.find((instance) => String(instance.id) === String(detailRowId));
  const detailName = detailInstance?.displayName;
  const { onAddAccount, onDetailChange } = props;
  useEffect(() => {
    onDetailChange?.(detailName);
  }, [onDetailChange, detailName]);
  // A provider that leaves the list (removed, or dropped by a probe) takes its
  // page with it: coming back, it would stand alone with its details shut.
  const detailGone = detailRowId !== undefined && detailInstance === undefined;
  useEffect(() => {
    if (detailGone) setDetailRowId(undefined);
  }, [detailGone]);
  const detailShown = useRef(false);
  detailShown.current = detailInstance !== undefined;
  // Stable, because each row's attention effect depends on it: a new function
  // every render would reopen a row its person had just collapsed.
  const noteRowOpened = useCallback((instanceId: ProviderInstance["id"], byPerson: boolean) => {
    if (byPerson) setDetailRowId(instanceId);
    // A row that opens by itself while a provider's page is up does not take
    // the page from under the person; it is open when they go back.
    else if (detailShown.current) return;
    setOpenedRowId(instanceId);
  }, []);
  // The registry projection is authoritative and can be intentionally empty
  // during a probe. Settings may use the last observed facts for geometry
  // while the probe is pending; eligibility controls below still use the
  // authoritative map and therefore fail closed.
  const presentationObserved = props.presentationObservedByInstance ?? props.observedByInstance;
  // Row order is the order the model picker offers providers in. Detection
  // groups present that order within each group; reorder mode shows the single
  // list so the grips still edit the real order directly.
  const ordered = useMemo(() => {
    const explicit = props.defaults.providerOrder ?? [];
    const explicitSet = new Set(explicit);
    const orderedInstances = explicit
      .map((id) => props.instances.find((instance) => instance.id === id))
      .filter((instance): instance is ProviderInstance => instance !== undefined);
    const remaining = props.instances.filter((instance) => !explicitSet.has(instance.id));
    return [...orderedInstances, ...remaining];
  }, [props.instances, props.defaults.providerOrder]);
  const readinessSummary = useMemo(() => {
    let ready = 0;
    let needsSetup = 0;
    let off = 0;
    for (const instance of ordered) {
      if (!instance.enabled) {
        off += 1;
      } else if (isMediaProfileDriverKind(instance.driverKind)) {
        // Image and video profiles have no runtime to observe — probing one is refused —
        // so an enabled one has no readiness this summary could state.
        continue;
      } else if (
        !props.updatingIds?.has(instance.id) &&
        presentationObserved.get(instance.id)?.readiness === "ready"
      ) {
        ready += 1;
      } else {
        needsSetup += 1;
      }
    }
    return { ready, needsSetup, off };
  }, [ordered, presentationObserved, props.updatingIds]);

  function move(index: number, direction: -1 | 1) {
    const next = index + direction;
    if (next < 0 || next >= ordered.length) return;
    const reordered = [...ordered];
    const [moved] = reordered.splice(index, 1);
    if (moved !== undefined) reordered.splice(next, 0, moved);
    void props.onProviderOrderChange(reordered.map((instance) => instance.id));
  }

  // Switched-on providers are the configured ones: they stay listed directly
  // under the "Configured providers" heading whatever the scan found. Grouping
  // an enabled, ready provider by detection put Codex under "Other providers"
  // beside providers that were off whenever the scan had not covered its binary.
  // Only providers that are off are sorted by detection below, and the group a
  // row lands in follows the current scan alone: it is the only evidence that a
  // runtime is installed. A binary the scan never searched for is not claimed
  // absent, and a manual endpoint has no local binary to detect at all.
  const groups = useMemo(() => {
    const configured: Array<{ readonly instance: ProviderInstance; readonly index: number }> = [];
    const detected: Array<{ readonly instance: ProviderInstance; readonly index: number }> = [];
    const notFound: Array<{ readonly instance: ProviderInstance; readonly index: number }> = [];
    const other: Array<{ readonly instance: ProviderInstance; readonly index: number }> = [];
    ordered.forEach((instance, index) => {
      const row = { instance, index };
      if (instance.enabled) {
        configured.push(row);
        return;
      }
      const binaryPath = providerBinaryPath(instance);
      if (isDetectedLocally(instance, props.discoverySnapshot)) {
        detected.push(row);
      } else if (
        binaryPath === undefined ||
        !isAbsenceProven(binaryPath, instance.driverKind, props.discoverySnapshot)
      ) {
        // The scan never visited this binary's directory, or never finished:
        // its silence is not evidence of absence.
        other.push(row);
      } else {
        notFound.push(row);
      }
    });
    return { configured, detected, notFound, other };
  }, [ordered, props.discoverySnapshot]);

  const busy = props.busy || props.status !== "ready";
  const showDetectionGroups = props.showDetectionGroups === true && !reordering;
  const createRow =
    props.createForm === undefined ? null : (
      <div className="provider-settings__foot">{props.createForm}</div>
    );

  // Only the first row that needs attention opens by itself, in the order the
  // page shows them. When every broken row opened its own details, two of them
  // filled several screens before the person reached a healthy provider.
  const displayed = showDetectionGroups
    ? [...groups.configured, ...groups.detected, ...groups.notFound, ...groups.other].map(
        (row) => row.instance,
      )
    : ordered;
  const attentionId = displayed.find((instance) => {
    const readiness =
      props.probingIds.has(instance.id) || props.updatingIds?.has(instance.id) === true
        ? "checking"
        : presentationObserved.get(instance.id)?.readiness;
    return (
      readiness === "unauthenticated" ||
      (props.onUseScannedBinary !== undefined &&
        scannedBinaryOffer(
          instance,
          props.discoverySnapshot,
          readiness,
          isDetectedLocally(instance, props.discoverySnapshot),
        ) !== undefined)
    );
  })?.id;
  const backToList = () => {
    const left = detailRowId;
    setDetailRowId(undefined);
    // Another row that asked for attention meanwhile keeps its place as the
    // open one; every other row closes, the one being left included.
    setOpenedRowId(
      attentionId !== undefined && String(attentionId) !== String(left) ? attentionId : null,
    );
    // Back leaves the page, so focus returns to the control that opened it.
    if (left !== undefined) {
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLElement>(`[aria-controls="provider-details-${String(left)}"]`)
          ?.focus();
      });
    }
  };

  function renderProviderRow(instance: ProviderInstance, index: number) {
    return (
      <ProviderRow
        busy={busy}
        count={ordered.length}
        credentialManagementAvailable={props.credentialManagementAvailable}
        index={index}
        extraClaudeAccount={claudeAccountUsesAssignedDirectory(ordered, instance)}
        extraCodexAccount={codexAccountUsesAssignedDirectory(ordered, instance)}
        {...(props.usageLimitsClient === undefined
          ? {}
          : { usageLimitsClient: props.usageLimitsClient })}
        {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
        instance={instance}
        key={instance.id}
        needsAttention={attentionId !== undefined && String(attentionId) === String(instance.id)}
        concealed={
          detailInstance !== undefined && String(detailInstance.id) !== String(instance.id)
        }
        onRowClosed={backToList}
        standsAlone={
          detailInstance !== undefined && String(detailInstance.id) === String(instance.id)
        }
        onRowOpened={noteRowOpened}
        openedRowId={openedRowId}
        {...(onAddAccount === undefined
          ? {}
          : {
              onAddAccount: (account: ProviderInstance) => {
                // The account form stands under the list, which a provider's
                // page hides: the page gives way so the form can be seen.
                setDetailRowId(undefined);
                onAddAccount(account);
              },
            })}
        {...(props.discoverySnapshot === undefined
          ? {}
          : { discoverySnapshot: props.discoverySnapshot })}
        {...(presentationObserved.get(instance.id) === undefined
          ? {}
          : { observed: presentationObserved.get(instance.id)! })}
        onChangeBinary={props.onChangeBinary}
        {...(props.onLocateBinary === undefined ? {} : { onLocateBinary: props.onLocateBinary })}
        {...(props.onUseScannedBinary === undefined
          ? {}
          : { onUseScannedBinary: props.onUseScannedBinary })}
        onChangeClaudeConfiguration={props.onChangeClaudeConfiguration}
        onChangeCodexConfiguration={props.onChangeCodexConfiguration}
        onChangeAcpAgentConfiguration={props.onChangeAcpAgentConfiguration}
        onChangePiConfiguration={props.onChangePiConfiguration}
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
        onChangeAnthropicCompatibleConfiguration={props.onChangeAnthropicCompatibleConfiguration}
        onChangeAzureFoundryConfiguration={props.onChangeAzureFoundryConfiguration}
        onChangeOpenAiImageConfiguration={props.onChangeOpenAiImageConfiguration}
        onChangeGeminiImageConfiguration={props.onChangeGeminiImageConfiguration}
        onChangeVideoConfiguration={props.onChangeVideoConfiguration}
        onChangeBflImageConfiguration={props.onChangeBflImageConfiguration}
        onChangeIdeogramImageConfiguration={props.onChangeIdeogramImageConfiguration}
        onClearProviderCredential={props.onClearProviderCredential}
        {...(props.onProviderOAuth === undefined ? {} : { onProviderOAuth: props.onProviderOAuth })}
        onBeginProviderAuthentication={props.onBeginProviderAuthentication}
        onCancelProviderAuthentication={props.onCancelProviderAuthentication}
        onSignOutProviderCli={props.onSignOutProviderCli}
        onOpenExternalUrl={props.onOpenExternalUrl}
        onCompleteProviderAuthentication={props.onCompleteProviderAuthentication}
        {...(props.onUpdateProviderCli === undefined
          ? {}
          : { onUpdateProviderCli: props.onUpdateProviderCli })}
        onMove={move}
        onProbe={props.onProbe}
        onVerifyModelTools={props.onVerifyModelTools}
        hiddenModels={props.defaults.hiddenModels ?? []}
        onHiddenModelsChange={props.onHiddenModelsChange}
        onProviderCredentialStatus={props.onProviderCredentialStatus}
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
        probing={props.probingIds.has(instance.id)}
        updating={props.updatingIds?.has(instance.id) === true}
        {...latestVersionProp(props.latestVersions, instance.id)}
        reordering={reordering}
        scanSilenceSaidBySection={otherScanSilence.has(String(instance.id))}
        startSignIn={
          props.signInStartingId !== undefined &&
          String(props.signInStartingId) === String(instance.id)
        }
      />
    );
  }

  // Why the scan is silent about a provider that is off is said once, by the
  // section that lists such providers: the same sentence on three rows in a
  // row read as three findings. Only Other providers can hold them, since a
  // detected runtime is found and a proven absence cannot be switched on.
  const otherScanSilence = new Map<string, ScanSilenceRow>();
  if (showDetectionGroups) {
    for (const { instance } of groups.other) {
      const kind = providerScanSilence(
        instance,
        props.discoverySnapshot,
        presentationObserved.get(instance.id),
        props.probingIds.has(instance.id) || props.updatingIds?.has(instance.id) === true
          ? "checking"
          : presentationObserved.get(instance.id)?.readiness,
        props.onUseScannedBinary !== undefined,
      );
      if (kind !== undefined) {
        otherScanSilence.set(String(instance.id), { name: instance.displayName, kind });
      }
    }
  }
  const otherScanNote = scanSilenceNote([...otherScanSilence.values()], groups.other.length);

  // Only what is there: "1 ready · 0 needs setup · 0 off" spent two counts on
  // nothing.
  const readiness = [
    readinessSummary.ready === 0 ? undefined : `${readinessSummary.ready} ready`,
    readinessSummary.needsSetup === 0
      ? undefined
      : `${readinessSummary.needsSetup} ${readinessSummary.needsSetup === 1 ? "needs" : "need"} setup`,
    readinessSummary.off === 0 ? undefined : `${readinessSummary.off} off`,
  ]
    .filter((part): part is string => part !== undefined)
    .join(" · ");
  const note = reordering
    ? "Use the arrow controls to change the model-picker order."
    : props.note === undefined
      ? "The first ready provider is the default for new threads."
      : (props.note ?? undefined);

  // Adding one is the last row of the person's own list, over what the scan
  // sorted under it; one provider's page and the reorder mode have no add.
  const addRow =
    props.addAction === undefined || reordering || detailInstance !== undefined ? null : (
      <SettingsAddRow>{props.addAction}</SettingsAddRow>
    );

  if (props.status !== "ready" && ordered.length === 0) return null;
  if (ordered.length === 0 && props.setupCard !== undefined) return props.setupCard;
  return (
    <>
      {/* The pane is already titled "Providers"; this label names the list
          against the detection section above it, and the region keeps the
          name "Providers". The readiness summary is the label's description. */}
      <SettingsSection
        actions={
          ordered.length === 0 ||
          (props.scan === undefined &&
            (props.showReorder === false || ordered.length < 2)) ? undefined : (
            <>
              {props.scan === undefined || reordering ? null : (
                <OctantButton
                  className="provider-discovery__scan-action"
                  disabled={props.scan.scanning}
                  onClick={() => void props.scan?.onScan()}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {props.scan.scanning ? "Checking…" : "Check again"}
                </OctantButton>
              )}
              {props.showReorder === false || ordered.length < 2 ? null : (
                <OctantButton
                  aria-pressed={reordering}
                  onClick={() => setReordering((current) => !current)}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {reordering ? "Done reordering" : "Reorder providers"}
                </OctantButton>
              )}
            </>
          )
        }
        ariaLabel="Providers"
        className={
          detailInstance === undefined ? "provider-list" : "provider-list provider-list--detail"
        }
        {...(note === undefined && readiness === ""
          ? {}
          : {
              description: (
                <>
                  {note}
                  {readiness === "" ? null : (
                    <span
                      aria-label="Provider readiness summary"
                      className="provider-settings__summary"
                      role="status"
                    >
                      {readiness}
                    </span>
                  )}
                </>
              ),
            })}
        title={props.heading ?? "Configured providers"}
      >
        {detailInstance === undefined ? null : (
          <OctantButton
            aria-label="Back to providers"
            className="provider-list__back window-no-drag"
            onClick={backToList}
            size="sm"
            type="button"
            variant="ghost"
          >
            <ChevronLeft aria-hidden="true" size={16} />
            Providers
          </OctantButton>
        )}
        {ordered.length === 0 ? (
          <div className="provlist setgroup">
            <SettingsEmptyRow
              {...(props.addAction === undefined ? {} : { action: props.addAction })}
            >
              None added yet.
            </SettingsEmptyRow>
            {createRow}
          </div>
        ) : !showDetectionGroups ? (
          // Surfaces with no detection story keep one list; reorder mode must
          // show the real stored order the grips edit. Rows still keep
          // binary-backed providers fail-closed. A way to add one is the
          // list's last row, not a button loose under the card.
          <div className="provlist setgroup">
            {ordered.map((instance, index) => renderProviderRow(instance, index))}
            {addRow}
            {createRow}
          </div>
        ) : (
          // Each group's list is a direct child of its section so it takes the
          // Settings grouped-row surface, the same as every other row list.
          <>
            {groups.configured.length === 0 ? (
              <SettingsEmptyRow
                {...(props.addAction === undefined ? {} : { action: props.addAction })}
              >
                No provider is switched on yet.
              </SettingsEmptyRow>
            ) : (
              <div className="provlist setgroup">
                {groups.configured.map(({ instance, index }) => renderProviderRow(instance, index))}
                {addRow}
              </div>
            )}
            {groups.detected.length === 0 ? null : (
              <SettingsSection title="Detected on this computer">
                <div className="provlist setgroup">
                  {groups.detected.map(({ instance, index }) => renderProviderRow(instance, index))}
                </div>
              </SettingsSection>
            )}
            {groups.notFound.length === 0 ? null : (
              <SettingsSection title="Supported, not detected">
                <div className="provlist setgroup">
                  {groups.notFound.map(({ instance, index }) => renderProviderRow(instance, index))}
                </div>
              </SettingsSection>
            )}
            {groups.other.length === 0 ? null : (
              <SettingsSection
                title="Other providers"
                {...(otherScanNote === undefined ? {} : { description: otherScanNote })}
              >
                <div className="provlist setgroup">
                  {groups.other.map(({ instance, index }) => renderProviderRow(instance, index))}
                </div>
              </SettingsSection>
            )}
          </>
        )}
        {ordered.length === 0 || !showDetectionGroups ? null : createRow}
      </SettingsSection>
      {ordered.length === 0 ||
      props.showAgentEligibleModels === false ||
      detailInstance !== undefined ? null : (
        <AgentEligibleModelsControls
          agentEligibleModels={props.defaults.agentEligibleModels}
          busy={busy}
          instances={props.agentEligibleInstances ?? props.instances}
          observedByInstance={props.observedByInstance}
          onAgentEligibleModelsChange={props.onAgentEligibleModelsChange}
        />
      )}
    </>
  );
}

function agentEligibleModelKey(ref: {
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
}): string {
  return `${ref.providerInstanceId}:${ref.modelId}`;
}

/**
 * Settings-defined default agent-eligible pool. Membership is a
 * selection default consumed by the composer pool control: toggling a model
 * never configures credentials, activates a provider, or widens authority,
 * and only configured, ready providers expose selectable models.
 */
function AgentEligibleModelsControls(props: {
  readonly busy: boolean;
  readonly instances: ReadonlyArray<ProviderInstance>;
  readonly observedByInstance: ReadonlyMap<ProviderInstanceId, ProviderObservedState>;
  readonly agentEligibleModels: ReadonlyArray<AgentEligibleModelRef> | undefined;
  readonly onAgentEligibleModelsChange: (
    agentEligibleModels: ReadonlyArray<AgentEligibleModelRef>,
  ) => Promise<boolean>;
}) {
  const selected = props.agentEligibleModels ?? [];
  const selectedKeys = useMemo(
    () => new Set(selected.map(agentEligibleModelKey)),
    [props.agentEligibleModels],
  );
  const available = useMemo(() => {
    const rows: Array<{
      readonly providerInstanceId: ProviderInstanceId;
      readonly providerName: string;
      readonly modelId: ProviderModelId;
      readonly modelName: string;
    }> = [];
    for (const instance of props.instances) {
      if (!instance.enabled || isMediaProfileDriverKind(instance.driverKind)) continue;
      const observed = props.observedByInstance.get(instance.id);
      if (observed === undefined) continue;
      for (const model of observed.models) {
        if (!modelCanTakeDelegatedWork(instance.driverKind, observed, model.id)) continue;
        rows.push({
          providerInstanceId: instance.id,
          providerName: instance.displayName,
          modelId: model.id,
          modelName: model.displayName,
        });
      }
    }
    return rows;
  }, [props.instances, props.observedByInstance]);
  const availableKeys = useMemo(() => new Set(available.map(agentEligibleModelKey)), [available]);
  // Stored refs whose model is no longer observed remain visible and
  // removable so a stale default never silently lingers.
  const stale = selected.filter((ref) => !availableKeys.has(agentEligibleModelKey(ref)));

  function toggle(ref: AgentEligibleModelRef, enabled: boolean) {
    const next = enabled
      ? [...selected, ref]
      : selected.filter((value) => agentEligibleModelKey(value) !== agentEligibleModelKey(ref));
    void props.onAgentEligibleModelsChange(next);
  }

  // The shared fold row in a group of its own: a card whose chevron sat on
  // the right was one more fold style on the page.
  return (
    <section aria-label="Agent-eligible models" className="setgroup agent-eligible-models">
      <SettingsFold
        state={
          selected.length === 0
            ? "None"
            : `${selected.length} ${selected.length === 1 ? "model" : "models"}`
        }
        settingId="agent-eligible-models"
        title="Agent-eligible models"
      >
        {/* One sentence, then the models as rows with switches named in
            words, as Models on a provider's page: a paragraph of routing
            terms over native checkboxes reading "Atlas — atlas-large" was a
            form of its own. The id stays in the name's tooltip. */}
        <p className="settings-section-note" id="agent-eligible-models-list">
          The models the composer offers when one message goes to several.
        </p>
        {available.length === 0 && stale.length === 0 ? (
          <SettingsEmptyRow>
            No model is ready yet. A provider lists its models once it is connected.
          </SettingsEmptyRow>
        ) : null}
        {available.map((row) => {
          const ref: AgentEligibleModelRef = {
            providerInstanceId: row.providerInstanceId,
            modelId: row.modelId,
          };
          const key = agentEligibleModelKey(ref);
          const name = readableModelId(row.modelName);
          return (
            <SettingRow
              accessibleLabel={name}
              description={row.providerName}
              key={key}
              label={<span title={String(row.modelId)}>{name}</span>}
              scope="host"
              settingId={`agent-eligible-${key}`}
            >
              <OctantSwitch
                checked={selectedKeys.has(key)}
                disabled={props.busy}
                label={`${name} from ${row.providerName}`}
                onCheckedChange={(checked) => toggle(ref, checked)}
              />
            </SettingRow>
          );
        })}
        {stale.map((ref) => {
          const providerName =
            props.instances.find((instance) => instance.id === ref.providerInstanceId)
              ?.displayName ?? String(ref.providerInstanceId);
          const key = agentEligibleModelKey(ref);
          const name = readableModelId(String(ref.modelId));
          return (
            <SettingRow
              accessibleLabel={name}
              description={`${providerName} · No longer offered`}
              key={key}
              label={<span title={String(ref.modelId)}>{name}</span>}
              scope="host"
              settingId={`agent-eligible-${key}`}
            >
              <OctantSwitch
                checked
                disabled={props.busy}
                label={`${name} from ${providerName}, no longer offered`}
                onCheckedChange={() => toggle(ref, false)}
              />
            </SettingRow>
          );
        })}
      </SettingsFold>
    </section>
  );
}

interface ProviderRowProps {
  readonly extraClaudeAccount: boolean;
  readonly extraCodexAccount: boolean;
  readonly usageLimitsClient?: ProviderSettingsViewProps["usageLimitsClient"];
  readonly instance: ProviderInstance;
  /** The one row the list opens by itself: a sign-in or a found binary is waiting. */
  readonly needsAttention: boolean;
  /** The row a person opened last; every other row closes, so one is open at a time. */
  readonly openedRowId: ProviderInstance["id"] | null | undefined;
  /** `byPerson` is false when the list opened the row itself. */
  readonly onRowOpened: (instanceId: ProviderInstance["id"], byPerson: boolean) => void;
  readonly onRowClosed: () => void;
  /** Another provider's page is open, so this row is out of sight. */
  readonly concealed: boolean;
  /** This provider is the page: Escape goes back to the list. */
  readonly standsAlone: boolean;
  readonly observed?: ProviderObservedState;
  readonly discoverySnapshot?: DiscoverySnapshot;
  readonly busy: boolean;
  readonly probing: boolean;
  readonly updating: boolean;
  readonly latestVersion?: string;
  readonly reordering: boolean;
  readonly credentialManagementAvailable: boolean;
  readonly hostBridge?: ProviderSettingsViewProps["hostBridge"];
  readonly index: number;
  readonly count: number;
  readonly onMove: (index: number, direction: -1 | 1) => void;
  readonly onAddAccount?: (instance: ProviderInstance) => void;
  readonly onRename: ProviderSettingsViewProps["onRename"];
  readonly onChangeBinary: ProviderSettingsViewProps["onChangeBinary"];
  readonly onLocateBinary?: ProviderSettingsViewProps["onLocateBinary"];
  readonly onUseScannedBinary?: ProviderSettingsViewProps["onUseScannedBinary"];
  readonly onChangeClaudeConfiguration: ProviderSettingsViewProps["onChangeClaudeConfiguration"];
  readonly onChangeCodexConfiguration: ProviderSettingsViewProps["onChangeCodexConfiguration"];
  readonly onChangeAcpAgentConfiguration: ProviderSettingsViewProps["onChangeAcpAgentConfiguration"];
  readonly onChangePiConfiguration: ProviderSettingsViewProps["onChangePiConfiguration"];
  readonly onChangeOhMyPiConfiguration: ProviderSettingsViewProps["onChangeOhMyPiConfiguration"];
  readonly onChangeOllamaConfiguration: ProviderSettingsViewProps["onChangeOllamaConfiguration"];
  readonly onChangeOutsideHarnessEndpointConfiguration?: ProviderSettingsViewProps["onChangeOutsideHarnessEndpointConfiguration"];
  readonly onChangeOutsideImageConfiguration?: ProviderSettingsViewProps["onChangeOutsideImageConfiguration"];
  readonly onChangeOutsideVideoConfiguration?: ProviderSettingsViewProps["onChangeOutsideVideoConfiguration"];
  readonly outsideDrivers?: ProviderSettingsViewProps["outsideDrivers"];
  readonly onChangeOpenAiCompatibleConfiguration: ProviderSettingsViewProps["onChangeOpenAiCompatibleConfiguration"];
  readonly onChangeAnthropicCompatibleConfiguration: ProviderSettingsViewProps["onChangeAnthropicCompatibleConfiguration"];
  readonly onChangeAzureFoundryConfiguration: ProviderSettingsViewProps["onChangeAzureFoundryConfiguration"];
  readonly onChangeOpenAiImageConfiguration: ProviderSettingsViewProps["onChangeOpenAiImageConfiguration"];
  readonly onChangeGeminiImageConfiguration: ProviderSettingsViewProps["onChangeGeminiImageConfiguration"];
  readonly onChangeVideoConfiguration: ProviderSettingsViewProps["onChangeVideoConfiguration"];
  readonly onChangeBflImageConfiguration: ProviderSettingsViewProps["onChangeBflImageConfiguration"];
  readonly onChangeIdeogramImageConfiguration: ProviderSettingsViewProps["onChangeIdeogramImageConfiguration"];
  readonly onProviderCredentialStatus: ProviderSettingsViewProps["onProviderCredentialStatus"];
  readonly onClearProviderCredential: ProviderSettingsViewProps["onClearProviderCredential"];
  readonly onProviderOAuth?: ProviderSettingsViewProps["onProviderOAuth"];
  readonly onBeginProviderAuthentication: ProviderSettingsViewProps["onBeginProviderAuthentication"];
  readonly onCancelProviderAuthentication?: ProviderSettingsViewProps["onCancelProviderAuthentication"];
  readonly onSignOutProviderCli?: ProviderSettingsViewProps["onSignOutProviderCli"];
  readonly onOpenExternalUrl?: ProviderSettingsViewProps["onOpenExternalUrl"];
  readonly onCompleteProviderAuthentication: ProviderSettingsViewProps["onCompleteProviderAuthentication"];
  readonly onUpdateProviderCli?: ProviderSettingsViewProps["onUpdateProviderCli"];
  readonly onSetEnabled: ProviderSettingsViewProps["onSetEnabled"];
  readonly onSetClaudeArtifactDelivery?: ProviderSettingsViewProps["onSetClaudeArtifactDelivery"];
  readonly onSetClaudeCodeMode?: ProviderSettingsViewProps["onSetClaudeCodeMode"];
  readonly onOpenExperimental?: ProviderSettingsViewProps["onOpenExperimental"];
  readonly onSetProviderNativeSetup?: ProviderSettingsViewProps["onSetProviderNativeSetup"];
  readonly onSetProviderOwnMemory?: ProviderSettingsViewProps["onSetProviderOwnMemory"];
  readonly onDataTagsChange: ProviderSettingsViewProps["onDataTagsChange"];
  readonly onModelDataTagsChange: ProviderSettingsViewProps["onModelDataTagsChange"];
  readonly onModelContextWindowChange?: ProviderSettingsViewProps["onModelContextWindowChange"];
  readonly onRemove: ProviderSettingsViewProps["onRemove"];
  readonly onProbe: ProviderSettingsViewProps["onProbe"];
  readonly onVerifyModelTools: ProviderSettingsViewProps["onVerifyModelTools"];
  readonly hiddenModels: ReadonlyArray<HiddenProviderModelRef>;
  readonly onHiddenModelsChange: ProviderSettingsViewProps["onHiddenModelsChange"];
  readonly startSignIn: boolean;
  /** Its section already says why the scan is silent about it, so the row does not. */
  readonly scanSilenceSaidBySection?: boolean;
}

function latestVersionProp(
  latestVersions: ReadonlyMap<ProviderInstanceId, string> | undefined,
  instanceId: ProviderInstanceId,
): { readonly latestVersion?: string } {
  const latestVersion = latestVersions?.get(instanceId);
  return latestVersion === undefined ? {} : { latestVersion };
}

function ProviderRow(props: ProviderRowProps) {
  const hostPlatform = useHostPlatform();
  const windowsChatNotice = windowsChatBoundaryLabel(props.instance.driverKind, hostPlatform);
  const [configurationOpen, setConfigurationOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(props.needsAttention);
  const [renameSaved, setRenameSaved] = useState(false);
  // An edit belongs to the name field as it is drawn now. Closing Configure, or
  // a newer name from the host, draws the field afresh from the saved name, and
  // a Save left from the earlier field would stand beside a name nobody changed.
  const [renamingAt, setRenamingAt] = useState<{
    readonly version: typeof props.instance.version;
  }>();
  const renaming = renamingAt !== undefined && renamingAt.version === props.instance.version;
  const [locating, setLocating] = useState(false);
  const [signInRequest, setSignInRequest] = useState(0);
  const [signingIn, setSigningIn] = useState(false);
  const [accountAction, setAccountAction] = useState<{
    readonly kind: "change" | "sign-out";
    readonly account: ProviderInstance;
  }>();
  const [signOutCount, setSignOutCount] = useState(0);
  const computer = useContext(ProviderComputerNameContext) ?? thisComputerName(hostPlatform);
  const [located, setLocated] = useState<Exclude<LocateBinaryOutcome, { kind: "cancelled" }>>();
  const [modelQuery, setModelQuery] = useState("");
  const hiddenModelIds = useMemo(
    () =>
      new Set(
        props.hiddenModels
          .filter((ref) => ref.providerInstanceId === props.instance.id)
          .map((ref) => ref.modelId),
      ),
    [props.hiddenModels, props.instance.id],
  );
  const shownModelCount =
    props.observed?.models.filter((model) => !hiddenModelIds.has(model.id)).length ?? 0;
  const modelSearch = modelQuery.trim().toLowerCase();
  const visibleModelRows =
    props.observed?.models.filter((model) =>
      `${model.displayName} ${model.id}`.toLowerCase().includes(modelSearch),
    ) ?? [];
  const disabled = props.busy || props.probing || props.updating || signingIn;
  const installedVersion = props.observed?.detectedVersion;
  const updateAvailable =
    props.onUpdateProviderCli !== undefined &&
    props.latestVersion !== undefined &&
    installedVersion !== undefined &&
    isNewerProviderRelease(props.latestVersion, installedVersion)
      ? props.latestVersion
      : undefined;
  const readiness = props.updating || props.probing ? "checking" : props.observed?.readiness;
  // Connection details start open on a provider that is failing, where its
  // facts say what went wrong; the fold keeps the person's choice after that.
  // One that only needs a sign-in starts closed: the row's state and its fix
  // already say so, and its facts made the open provider a screen taller.
  const [connectionDetailsStartOpen] = useState(
    () => readiness !== "ready" && readiness !== "unauthenticated",
  );
  // A row that comes to need attention opens; collapsing it afterwards sticks.
  const { needsAttention, onRowOpened } = props;
  useEffect(() => {
    if (!needsAttention) return;
    setDetailsOpen(true);
    // An opening the page makes counts as the open row too, or a row that
    // comes to need attention would stand open beside the one a person opened.
    onRowOpened(props.instance.id, false);
  }, [needsAttention, onRowOpened, props.instance.id]);
  // One row is open at a time. Several open rows, each with its models and
  // actions, were most of what made this page many screens tall.
  const { openedRowId } = props;
  const instanceId = props.instance.id;
  useEffect(() => {
    if (
      openedRowId !== undefined &&
      (openedRowId === null || String(openedRowId) !== String(instanceId))
    ) {
      setDetailsOpen(false);
    }
  }, [openedRowId, instanceId]);
  useEffect(() => {
    if (!renameSaved) return;
    const timeout = window.setTimeout(() => setRenameSaved(false), 2500);
    return () => window.clearTimeout(timeout);
  }, [renameSaved]);
  const detectedLocally = isDetectedLocally(props.instance, props.discoverySnapshot);
  const canEnable = canEnableProvider(props.instance, props.discoverySnapshot, detectedLocally);
  const detectedButDisabled = !props.instance.enabled && detectedLocally;
  // A driver the host withholds cannot be turned on; the card says why instead
  // of inviting it.
  const withheldReason = providerWithheldReason(props.instance, props.observed);
  const withheldOff = !props.instance.enabled && withheldReason !== undefined;
  const enableBlocked = withheldOff || (!props.instance.enabled && !canEnable);
  const scanSilence = providerScanSilence(
    props.instance,
    props.discoverySnapshot,
    props.observed,
    readiness,
    props.onUseScannedBinary !== undefined,
  );
  const scannedOffer =
    props.onUseScannedBinary === undefined
      ? undefined
      : scannedBinaryOffer(props.instance, props.discoverySnapshot, readiness, detectedLocally);
  // The scan found this runtime somewhere other than the saved path. A row
  // that said only "Not found" while its way out sat inside the closed details
  // left a Claude Code moved by its own installer looking uninstalled, so the
  // row names where it was found and carries the offer itself.
  const rowNote = withheldOff
    ? withheldReason
    : scannedOffer !== undefined
      ? `Found at ${scannedOffer.foundAt}.`
      : scanSilence === undefined || props.scanSilenceSaidBySection === true
        ? undefined
        : SCAN_SILENCE_ROW_NOTE[scanSilence];
  const isCli = props.instance.driverKind === "opencode";
  const isCodex = props.instance.driverKind === "codex";
  const isClaude = props.instance.driverKind === "claude";
  const acpInstance: AcpAgentProviderInstance | undefined = isAcpAgentInstance(props.instance)
    ? props.instance
    : undefined;
  const keyProviderInstance = keyProviderAccount(props.instance);
  const ownMemoryInstance = ownMemoryAccount(props.instance);
  const isPi = props.instance.driverKind === "pi";
  const isOhMyPi = props.instance.driverKind === "oh-my-pi";
  const isOllama = props.instance.driverKind === "ollama";
  const isHttp = props.instance.driverKind === "openai-compatible";
  const isAnthropicHttp = props.instance.driverKind === "anthropic-compatible";
  const isFoundry = props.instance.driverKind === "azure-foundry";
  const isOpenAiImage = props.instance.driverKind === "openai-image";
  const isGeminiImage = props.instance.driverKind === "gemini-native-image";
  const isBflImage = props.instance.driverKind === "bfl-image";
  const isIdeogramImage = props.instance.driverKind === "ideogram-image";
  const isOutsideImage = props.instance.driverKind === "outside-image";
  const isImageProfile =
    isOpenAiImage || isGeminiImage || isBflImage || isIdeogramImage || isOutsideImage;
  // A comparison on the instance itself, so it narrows the instance's configuration.
  const isVideoProfile =
    props.instance.driverKind === "gemini-video" ||
    props.instance.driverKind === "runway-video" ||
    props.instance.driverKind === "fal-video";
  // Image and video profiles hold a key and have no runtime to check.
  const isMediaProfile =
    isImageProfile || isVideoProfile || props.instance.driverKind === "outside-video";
  const outsideInstance =
    props.instance.driverKind === "outside-harness-endpoint" ||
    props.instance.driverKind === "outside-image" ||
    props.instance.driverKind === "outside-video"
      ? props.instance
      : undefined;
  const usesCredential =
    outsideInstance !== undefined
      ? outsideInstance.configuration.key !== undefined
      : isHttp ||
        isAnthropicHttp ||
        isFoundry ||
        isMediaProfile ||
        (isCli && props.instance.configuration.serverUrl !== undefined) ||
        (isClaude && props.instance.configuration.authentication !== "subscription") ||
        acpInstance?.configuration.authentication === "api-key";
  const browserClaudeKeySetup = isClaude && usesCredential && !props.credentialManagementAvailable;
  const credential = useCredentialStatus(props, !usesCredential);
  const setupGuidance = guidance(
    props.instance,
    readiness,
    props.onUpdateProviderCli !== undefined && supportsProviderCliUpdate(props.instance.driverKind),
    hostPlatform,
    props.observed,
  );
  const hasSetupGuidance =
    detectedButDisabled ||
    usesCredential ||
    (setupGuidance !== null && setupGuidance !== undefined);
  const ownCliSignIn = props.instance.enabled && signsInWithOwnCli(props.instance);
  // A standalone logout can target the computer's personal login.
  const isolated = isIsolatedAcpAuthentication(acpInstance?.configuration.authentication);
  // Sign in is a button of its own while the account needs it; once signed
  // in, signing in again is a rare step and waits in the "…" menu.
  const signInLeads = ownCliSignIn && props.observed?.readiness === "unauthenticated";
  const moreActions: ReadonlyArray<OctantMenuAction> = [
    ...(signInLeads && !isMediaProfile
      ? [
          {
            disabled: disabled || !props.instance.enabled,
            label: props.probing ? "Checking…" : "Check connection",
            onSelect: () => void props.onProbe(props.instance.id),
          },
        ]
      : []),
    // Kilo refuses login while the current account is healthy.
    ...(ownCliSignIn &&
    !signInLeads &&
    !(props.instance.driverKind === "kilo" && readiness === "ready")
      ? [
          {
            disabled,
            label: readiness === "ready" ? "Change account…" : "Sign in",
            onSelect: () => {
              if (readiness === "ready")
                setAccountAction({ kind: "change", account: props.instance });
              else setSignInRequest((request) => request + 1);
            },
          },
        ]
      : []),
    ...(ownCliSignIn && !isolated && !signInLeads && props.onSignOutProviderCli !== undefined
      ? [
          {
            disabled,
            label: "Sign out…",
            onSelect: () => setAccountAction({ kind: "sign-out", account: props.instance }),
          },
        ]
      : []),
    ...(props.onLocateBinary !== undefined &&
    providerBinaryPath(props.instance) !== undefined &&
    canLocateRuntimeBinary(props.instance.driverKind)
      ? [
          {
            disabled: disabled || locating,
            label: locating ? "Checking binary…" : "Locate binary…",
            onSelect: () => void locateBinary(),
          },
        ]
      : []),
    ...(props.onAddAccount !== undefined &&
    (isClaude || isCodex || props.instance.driverKind === "opencode" || acpInstance !== undefined)
      ? [
          {
            disabled: props.busy,
            label: "Add account",
            onSelect: () => props.onAddAccount?.(props.instance),
          },
        ]
      : []),
    ...(props.onUpdateProviderCli !== undefined &&
    supportsProviderCliUpdate(props.instance.driverKind)
      ? [
          {
            disabled: disabled || !props.instance.enabled,
            label: props.updating ? "Updating…" : "Update CLI",
            onSelect: () => void props.onUpdateProviderCli?.(props.instance.id),
          },
        ]
      : []),
  ];
  const label = driverLabel(props.instance.driverKind);
  const providerTags = props.instance.dataTags ?? [];
  // A command-line provider is named by its provider alone ("Codex", not
  // "Codex CLI"), and Claude by the product the person installed ("Claude
  // Code", not the library Octant drives it through), so its grey label is
  // just that name, and it is hidden when the account already carries it.
  const runtimeLabel = isClaude
    ? "Code"
    : acpInstance !== undefined
      ? "ACP"
      : isPi || isOhMyPi
        ? "RPC"
        : isCli || isCodex
          ? ""
          : isImageProfile
            ? "Image"
            : isMediaProfile
              ? "Video"
              : "HTTP";
  const toggleEnabled = async () => {
    const nextEnabled = !props.instance.enabled;
    const updated = await props.onSetEnabled(props.instance.id, nextEnabled);
    if (updated && nextEnabled && detectedButDisabled) {
      // Enabling a detected provider is a successful settings mutation even
      // when its first connection check reports missing setup. Keep that
      // row-level readiness fact visible without making the page banner say
      // that activation itself failed.
      await props.onProbe(props.instance.id, { quiet: true });
    }
  };
  const pointAtBinary = async (choose: () => Promise<LocateBinaryOutcome>) => {
    setLocating(true);
    try {
      const outcome = await choose();
      // Dismissing the picker changes nothing, so it says nothing either.
      if (outcome.kind !== "cancelled") setLocated(outcome);
    } finally {
      setLocating(false);
    }
  };
  const locateBinary = async () => {
    const onLocateBinary = props.onLocateBinary;
    if (onLocateBinary === undefined) return;
    await pointAtBinary(() => onLocateBinary(props.instance.id));
  };
  const useScannedBinary = async () => {
    const onUseScannedBinary = props.onUseScannedBinary;
    if (onUseScannedBinary === undefined || scannedOffer === undefined) return;
    await pointAtBinary(() => onUseScannedBinary(props.instance.id, scannedOffer.path));
  };
  const name = props.instance.displayName;
  const meta = `${label} ${runtimeLabel}`.trim();
  return (
    <article
      aria-label={name}
      className="provrow"
      hidden={props.concealed}
      onKeyDown={(event) => {
        if (!props.standsAlone || event.key !== "Escape" || event.defaultPrevented) return;
        // A menu or dialog opened from here renders in a portal and its
        // Escape closes it, not the page; Escape in a field belongs to the
        // field.
        const target = event.target;
        if (!(target instanceof HTMLElement) || !event.currentTarget.contains(target)) return;
        if (target.closest("input, textarea, select") !== null) return;
        event.preventDefault();
        props.onRowClosed();
      }}
      data-enabled={props.instance.enabled ? "true" : "false"}
      data-reordering={props.reordering ? "true" : "false"}
    >
      {props.reordering ? (
        <span className="prov-grip-slot">
          <OctantButton
            aria-label={`Move ${name} up`}
            className="prov-grip window-no-drag rounded-lg"
            disabled={props.busy || props.index === 0}
            onClick={() => props.onMove(props.index, -1)}
            size="icon"
            type="button"
            variant="bare"
          >
            <ChevronUp aria-hidden="true" size={16} />
          </OctantButton>
          <OctantButton
            aria-label={`Move ${name} down`}
            className="prov-grip window-no-drag rounded-lg"
            disabled={props.busy || props.index === props.count - 1}
            onClick={() => props.onMove(props.index, 1)}
            size="icon"
            type="button"
            variant="bare"
          >
            <ChevronDown aria-hidden="true" size={16} />
          </OctantButton>
        </span>
      ) : null}
      <span className="icon-mark">
        <ProviderGlyph displayName={name} driverKind={props.instance.driverKind} size={20} />
      </span>
      <span className="prov-main">
        <span className="prov-name oct-row-label">
          {name}
          {detectedLocally ? (
            <span
              aria-label="Detected locally"
              className="provider-settings__local-mark"
              title="Detected locally on this computer"
            >
              <CircleCheck aria-hidden="true" size={16} />
            </span>
          ) : null}
        </span>
        {/* One status line under the name: state, model count, maker and runtime. */}
        <span className="prov-observation">
          <span className="prov-status">
            <span
              className="prov-state"
              data-tone={readinessTone(props.instance.enabled ? readiness : undefined)}
            >
              {!props.instance.enabled
                ? "Off"
                : props.updating
                  ? "Updating"
                  : readiness === undefined
                    ? "Not checked"
                    : providerRowReadinessLabel(readiness, props.observed?.models.length ?? 0)}
            </span>
          </span>
          <span className="prov-models oct-meta">
            {props.observed === undefined ||
            (props.observed.models.length === 0 && props.observed.readiness !== "ready")
              ? null
              : `${props.observed.models.length} ${props.observed.models.length === 1 ? "model" : "models"}`}
          </span>
          {meta === name ? null : <span className="prov-meta oct-meta">{meta}</span>}
        </span>
        {rowNote === undefined ? null : (
          <span className="prov-meta provider-settings__scan-note">{rowNote}</span>
        )}
      </span>
      <span className="prov-actions">
        {scannedOffer === undefined ? null : (
          <OctantButton
            aria-label={`${scannedOffer.label} for ${name}`}
            className="window-no-drag"
            disabled={disabled || locating}
            onClick={() => {
              // The host's answer is reported in the details, so they open.
              setDetailsOpen(true);
              props.onRowOpened(props.instance.id, true);
              void useScannedBinary();
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            {locating ? "Checking binary…" : "Use it"}
          </OctantButton>
        )}
        <OctantButton
          size="icon"
          aria-controls={`provider-details-${props.instance.id}`}
          aria-expanded={detailsOpen}
          aria-label={`Details for ${name}`}
          className="prov-details-trigger window-no-drag"
          onClick={() => {
            if (detailsOpen) props.onRowClosed();
            else props.onRowOpened(props.instance.id, true);
            setDetailsOpen(!detailsOpen);
          }}
          type="button"
          variant="ghost"
        >
          <ChevronDown aria-hidden="true" className="prov-details-icon" size={16} />
        </OctantButton>
        <OctantSwitch
          checked={props.instance.enabled}
          disabled={disabled || enableBlocked}
          {...(enableBlocked
            ? {
                disabledReason:
                  withheldReason ??
                  providerDetectionBlockedReason(props.discoverySnapshot, hostPlatform),
              }
            : {})}
          label={`Enable ${name}`}
          onCheckedChange={() => void toggleEnabled()}
        />
      </span>
      {props.instance.driverKind === "openai-compatible" ||
      props.instance.driverKind === "anthropic-compatible" ? (
        <SubscriptionRowSignIn
          disabled={disabled}
          instance={props.instance}
          startSignIn={props.startSignIn}
          {...(props.onProviderOAuth === undefined
            ? {}
            : { onProviderOAuth: props.onProviderOAuth })}
          {...(props.onOpenExternalUrl === undefined
            ? {}
            : { onOpenExternalUrl: props.onOpenExternalUrl })}
        />
      ) : null}
      {detailsOpen ? (
        <div className="prov-details" id={`provider-details-${props.instance.id}`}>
          {hasSetupGuidance ? (
            <section
              aria-label={`Setup for ${name}`}
              className="provider-details__section provider-details__section--connection"
            >
              {detectedButDisabled ? (
                <p className="provider-card__guidance">Detected on this computer — enable to use</p>
              ) : null}
              {!browserClaudeKeySetup ||
              readiness !== "unauthenticated" ||
              providerRefusalGuidance(props.instance, props.observed) !== undefined
                ? setupGuidance
                : null}
              {browserClaudeKeySetup ? (
                // A host that has said which it is gets only its own route;
                // one that has not yet gets both rather than a guess.
                <p className="provider-card__guidance">
                  {hostPlatform === "darwin" ? null : (
                    <>
                      On the Linux computer, run{" "}
                      <code>octant provider key set &quot;Profile name&quot;</code> using this
                      profile&apos;s exact name, then check the connection.{" "}
                    </>
                  )}
                  {hostPlatform === "linux"
                    ? null
                    : "On macOS, open this profile in Octant desktop to add or replace its key. "}
                  This browser cannot save or remove credentials.
                </p>
              ) : null}
              {usesCredential && !props.credentialManagementAvailable && !browserClaudeKeySetup ? (
                <p className="provider-card__guidance">
                  Manage credentials in the Octant desktop app. Credential replacement, clearing,
                  and provider removal are unavailable in this browser.
                </p>
              ) : null}
              {usesCredential ? (
                <p className="provider-card__credential-status">
                  Credential:{" "}
                  <strong>{credentialStatusLabel(credential.status, hostPlatform)}</strong>
                </p>
              ) : null}
              {usesCredential && acceptsApiKeyPool(props.instance) && !browserClaudeKeySetup ? (
                <ProviderApiKeyEditor
                  {...(props.hostBridge === undefined ? {} : { bridge: props.hostBridge })}
                  disabled={disabled}
                  displayName={name}
                  instanceId={props.instance.id}
                  onChanged={(status) =>
                    credential.finishMutation(credential.beginMutation(), true, status)
                  }
                />
              ) : null}
              {usesCredential && acceptsApiKeyPool(props.instance) && !browserClaudeKeySetup ? (
                <ProviderLinkedKeyEditor
                  disabled={disabled}
                  displayName={name}
                  instanceId={props.instance.id}
                  onChanged={(status) =>
                    credential.finishMutation(credential.beginMutation(), true, status)
                  }
                />
              ) : null}
            </section>
          ) : null}
          <section
            aria-label={`Data handling labels for ${name}`}
            className="provider-details__section provider-data-tags"
          >
            <div>
              <h4 className="oct-section-label">Data handling</h4>
              <p className="oct-row-detail">Use these labels for project residency policies.</p>
            </div>
            <div className="provider-data-tags__controls">
              {(["eu", "zdr"] as const).map((tag) => (
                <DataTagButton
                  disabled={disabled}
                  key={tag}
                  selected={providerTags.includes(tag)}
                  tag={tag}
                  onClick={() =>
                    void props.onDataTagsChange(props.instance.id, toggleDataTag(providerTags, tag))
                  }
                />
              ))}
            </div>
          </section>
          {/* Two buttons and a "…" at the end of a row of their own, named
              like Data handling above it: Sign in while the account needs it,
              otherwise Check connection, then Configure. The rarer steps wait
              in the menu; six buttons in a loose row read as six equal calls to
              action, and without a name the row floated under the chips. */}
          <section
            aria-label={`Connection for ${name}`}
            className="provider-details__section provider-card__connection"
          >
            <div>
              <h4 className="oct-section-label">Connection</h4>
              <p className="oct-row-detail">How Octant reaches it and runs it.</p>
            </div>
            <div className="provider-card__actions">
              {updateAvailable === undefined ? null : (
                <span className="provider-card__update-available" role="status">
                  Update available ({props.observed?.detectedVersion} → {updateAvailable})
                </span>
              )}
              {ownCliSignIn ? (
                <AccountSignIn
                  key={`${signOutCount}-${props.instance.version}`}
                  disabled={disabled}
                  instance={props.instance}
                  onBegin={props.onBeginProviderAuthentication}
                  onCancel={props.onCancelProviderAuthentication}
                  onComplete={props.onCompleteProviderAuthentication}
                  onWaitingChange={setSigningIn}
                  onSignedIn={() => void props.onProbe(props.instance.id, { quiet: true })}
                  {...(props.onOpenExternalUrl === undefined
                    ? {}
                    : { onOpenExternalUrl: props.onOpenExternalUrl })}
                  startRequest={signInRequest}
                  withoutButton={!signInLeads}
                />
              ) : null}
              {isMediaProfile || signInLeads ? null : (
                <OctantButton
                  aria-label={`Check connection for ${props.instance.displayName}`}
                  disabled={disabled || !props.instance.enabled}
                  onClick={() => void props.onProbe(props.instance.id)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {props.probing ? "Checking…" : "Check connection"}
                </OctantButton>
              )}
              <OctantButton
                aria-controls={`provider-configuration-${props.instance.id}`}
                aria-expanded={configurationOpen}
                aria-label={`Configure ${props.instance.displayName}`}
                onClick={() => {
                  setConfigurationOpen((current) => !current);
                  setRenamingAt(undefined);
                }}
                size="sm"
                type="button"
                variant="ghost"
              >
                <span>Configure</span>
                <ChevronDown
                  aria-hidden="true"
                  className="provider-card__disclosure-icon"
                  size={16}
                />
              </OctantButton>
              {moreActions.length === 0 ? null : (
                <OctantMenu
                  actions={moreActions}
                  align="end"
                  items={[]}
                  onValueChange={() => undefined}
                  selectionMode="action"
                  trigger={<Ellipsis aria-hidden="true" size={16} />}
                  triggerClassName={octantButtonClassName({ variant: "ghost", size: "icon" })}
                  triggerLabel={`More actions for ${name}`}
                  triggerTooltip="More actions"
                  value=""
                />
              )}
            </div>
          </section>
          <OctantDialogPresence>
            {accountAction?.kind === "change" ? (
              <OctantConfirmDialog
                title={`Change account for ${accountAction.account.displayName} on ${computer}?`}
                confirmLabel="Sign in"
                confirmDisabled={
                  accountAction.account.version !== props.instance.version || disabled
                }
                onCancel={() => setAccountAction(undefined)}
                onConfirm={() => {
                  setAccountAction(undefined);
                  setSignInRequest((request) => request + 1);
                }}
              >
                {isolated ? (
                  <>
                    Signing in again replaces only this separate{" "}
                    {acpInstance?.driverKind === "antigravity" ? "Google " : ""}login on {computer}.
                  </>
                ) : (
                  <>
                    Signing in again can replace the login the CLI and other apps use on {computer}.
                  </>
                )}{" "}
                Choose Add account to keep both logins.
              </OctantConfirmDialog>
            ) : accountAction?.kind === "sign-out" &&
              !isolated &&
              props.onSignOutProviderCli !== undefined ? (
              <OctantConfirmDialog
                title={`Sign out of ${accountAction.account.displayName} on ${computer}?`}
                confirmLabel="Sign out"
                destructive
                pending={props.busy}
                onCancel={() => setAccountAction(undefined)}
                onConfirm={() => {
                  void props.onSignOutProviderCli?.(accountAction.account).then((ok) => {
                    setAccountAction(undefined);
                    if (ok) {
                      setSignOutCount((count) => count + 1);
                      void props.onProbe(accountAction.account.id, { quiet: true });
                    }
                  });
                }}
              >
                Other apps using this CLI login on {computer} may ask you to sign in again. Octant
                keeps the provider and its saved API keys.
              </OctantConfirmDialog>
            ) : null}
          </OctantDialogPresence>
          {located === undefined ? null : located.kind === "located" ? (
            <p className="provider-card__guidance" role="status">
              Octant checked the chosen binary and will use it ({located.version}).
            </p>
          ) : (
            <OctantAlert tone="warning">{located.message}</OctantAlert>
          )}
          {configurationOpen ? (
            <section
              aria-labelledby={`configuration-${props.instance.id}`}
              className="provider-card__configuration provider-details__section provider-details__section--configuration"
              data-expanded="true"
              id={`provider-configuration-${props.instance.id}`}
            >
              <h3 id={`configuration-${props.instance.id}`}>Configuration</h3>
              <form
                className="provider-card__edit"
                key={`name:${props.instance.version}`}
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  setRenameSaved(false);
                  const data = new FormData(event.currentTarget);
                  void props
                    .onRename(props.instance.id, String(data.get("displayName") ?? ""))
                    .then((ok) => {
                      if (!ok) return;
                      setRenameSaved(true);
                      setRenamingAt(undefined);
                    });
                }}
              >
                <SettingRow
                  htmlFor={`provider-${props.instance.id}-display-name-control`}
                  label="Display name"
                  scope="host"
                  settingId={`provider-${props.instance.id}-display-name`}
                >
                  {/* The name's own Save shows once the name is edited, beside
                      it: shown at rest it ended the name 57px short of the
                      fields under it, and put two Saves in one section with
                      the provider's own. Enter saves too. */}
                  <span className="provider-card__rename-actions">
                    <span
                      aria-label="Rename status"
                      aria-live="polite"
                      className="oct-meta provider-card__saved"
                      role="status"
                    >
                      {renameSaved ? "Saved" : ""}
                    </span>
                    <OctantInput
                      aria-label={`Display name for ${props.instance.displayName}`}
                      className="settings-view__text-input"
                      defaultValue={props.instance.displayName}
                      id={`provider-${props.instance.id}-display-name-control`}
                      name="displayName"
                      onChange={(event) => {
                        setRenameSaved(false);
                        setRenamingAt(
                          event.currentTarget.value === props.instance.displayName
                            ? undefined
                            : { version: props.instance.version },
                        );
                      }}
                      required
                    />
                    {renaming ? (
                      <OctantButton
                        disabled={disabled}
                        type="submit"
                        variant="secondary"
                        size="sm"
                        aria-label={`Save name for ${props.instance.displayName}`}
                      >
                        Save
                      </OctantButton>
                    ) : null}
                  </span>
                </SettingRow>
              </form>
              {isCli && props.instance.configuration.serverUrl !== undefined ? (
                <SettingRow
                  settingId={`provider-${props.instance.id}-server`}
                  scope="host"
                  label="External server"
                  description="To replace the server password, run octant provider key set with this account’s name."
                >
                  <code>{props.instance.configuration.serverUrl}</code>
                </SettingRow>
              ) : isCli ? (
                <form
                  className="provider-card__edit"
                  key={`binary:${props.instance.version}`}
                  noValidate
                  onSubmit={(event) => {
                    event.preventDefault();
                    const data = new FormData(event.currentTarget);
                    void props.onChangeBinary(
                      props.instance.id,
                      String(data.get("binaryPath") ?? ""),
                    );
                  }}
                >
                  <SettingRow
                    htmlFor={`provider-${props.instance.id}-binary-path-control`}
                    label="Binary path"
                    scope="host"
                    settingId={`provider-${props.instance.id}-binary-path`}
                  >
                    <span className="provider-card__rename-actions">
                      <OctantInput
                        aria-label={`Binary path for ${props.instance.displayName}`}
                        className="settings-view__text-input"
                        defaultValue={props.instance.configuration.binaryPath}
                        id={`provider-${props.instance.id}-binary-path-control`}
                        name="binaryPath"
                        required
                      />
                      <ConfigurationSaveButton
                        disabled={disabled}
                        label={`Save binary path for ${props.instance.displayName}`}
                      />
                    </span>
                  </SettingRow>
                </form>
              ) : isClaude ? (
                <ClaudeConfigurationForm
                  credential={credential}
                  credentialManagementAvailable={props.credentialManagementAvailable}
                  disabled={disabled}
                  extraAccount={props.extraClaudeAccount}
                  instance={props.instance}
                  key={`claude:${props.instance.version}`}
                  onChange={props.onChangeClaudeConfiguration}
                />
              ) : isCodex ? (
                <CodexConfigurationForm
                  disabled={disabled}
                  extraAccount={props.extraCodexAccount}
                  instance={props.instance}
                  key={`codex:${props.instance.version}`}
                  onChange={props.onChangeCodexConfiguration}
                />
              ) : acpInstance !== undefined ? (
                <AcpAgentConfigurationForm
                  credentialManagementAvailable={props.credentialManagementAvailable}
                  disabled={disabled}
                  instance={acpInstance}
                  key={`${acpInstance.driverKind}:${acpInstance.version}`}
                  onChange={props.onChangeAcpAgentConfiguration}
                />
              ) : isPi ? (
                <PiConfigurationForm
                  disabled={disabled}
                  instance={props.instance}
                  key={`pi:${props.instance.version}`}
                  onChange={props.onChangePiConfiguration}
                />
              ) : isOhMyPi ? (
                <OhMyPiConfigurationForm
                  disabled={disabled}
                  instance={props.instance}
                  key={`oh-my-pi:${props.instance.version}`}
                  onChange={props.onChangeOhMyPiConfiguration}
                />
              ) : isOllama ? (
                <OllamaConfigurationForm
                  disabled={disabled}
                  instance={props.instance}
                  key={`ollama:${props.instance.version}`}
                  onChange={props.onChangeOllamaConfiguration}
                />
              ) : isAnthropicHttp ? (
                <AnthropicConfigurationForm
                  credential={credential}
                  credentialManagementAvailable={props.credentialManagementAvailable}
                  disabled={disabled}
                  instance={props.instance}
                  key={`anthropic:${props.instance.version}`}
                  onChange={props.onChangeAnthropicCompatibleConfiguration}
                  onClearCredential={props.onClearProviderCredential}
                  {...(props.onProviderOAuth === undefined
                    ? {}
                    : { onProviderOAuth: props.onProviderOAuth })}
                  {...(props.onOpenExternalUrl === undefined
                    ? {}
                    : { onOpenExternalUrl: props.onOpenExternalUrl })}
                />
              ) : isFoundry ? (
                <FoundryConfigurationForm
                  credential={credential}
                  credentialManagementAvailable={props.credentialManagementAvailable}
                  disabled={disabled}
                  instance={props.instance}
                  key={`foundry:${props.instance.version}`}
                  onChange={props.onChangeAzureFoundryConfiguration}
                  onClearCredential={props.onClearProviderCredential}
                />
              ) : isOpenAiImage ? (
                <OpenAiImageConfigurationForm
                  credential={credential}
                  credentialManagementAvailable={props.credentialManagementAvailable}
                  disabled={disabled}
                  instance={props.instance}
                  key={`openai-image:${props.instance.version}`}
                  onChange={props.onChangeOpenAiImageConfiguration}
                  onClearCredential={props.onClearProviderCredential}
                />
              ) : isGeminiImage ? (
                <GeminiImageConfigurationForm
                  credential={credential}
                  credentialManagementAvailable={props.credentialManagementAvailable}
                  disabled={disabled}
                  instance={props.instance}
                  key={`gemini-image:${props.instance.version}`}
                  onChange={props.onChangeGeminiImageConfiguration}
                  onClearCredential={props.onClearProviderCredential}
                />
              ) : isVideoProfile ? (
                <VideoConfigurationForm
                  credential={credential}
                  credentialManagementAvailable={props.credentialManagementAvailable}
                  disabled={disabled}
                  instance={props.instance}
                  key={`video:${props.instance.version}`}
                  onChange={props.onChangeVideoConfiguration}
                  onClearCredential={props.onClearProviderCredential}
                />
              ) : isBflImage ? (
                <BflImageConfigurationForm
                  credential={credential}
                  credentialManagementAvailable={props.credentialManagementAvailable}
                  disabled={disabled}
                  instance={props.instance}
                  key={`bfl-image:${props.instance.version}`}
                  onChange={props.onChangeBflImageConfiguration}
                  onClearCredential={props.onClearProviderCredential}
                />
              ) : isIdeogramImage ? (
                <IdeogramImageConfigurationForm
                  credential={credential}
                  credentialManagementAvailable={props.credentialManagementAvailable}
                  disabled={disabled}
                  instance={props.instance}
                  key={`ideogram-image:${props.instance.version}`}
                  onChange={props.onChangeIdeogramImageConfiguration}
                  onClearCredential={props.onClearProviderCredential}
                />
              ) : isHttp ? (
                <HttpConfigurationForm
                  credential={credential}
                  credentialManagementAvailable={props.credentialManagementAvailable}
                  disabled={disabled}
                  instance={props.instance}
                  key={`http:${props.instance.version}`}
                  onChange={props.onChangeOpenAiCompatibleConfiguration}
                  onClearCredential={props.onClearProviderCredential}
                  {...(props.onProviderOAuth === undefined
                    ? {}
                    : { onProviderOAuth: props.onProviderOAuth })}
                  {...(props.onOpenExternalUrl === undefined
                    ? {}
                    : { onOpenExternalUrl: props.onOpenExternalUrl })}
                />
              ) : outsideInstance?.driverKind === "outside-harness-endpoint" &&
                props.onChangeOutsideHarnessEndpointConfiguration !== undefined ? (
                <OutsideDriverConfigurationForm
                  credentialManagementAvailable={props.credentialManagementAvailable}
                  disabled={disabled}
                  instance={outsideInstance}
                  key={`outside:${props.instance.version}`}
                  onChange={props.onChangeOutsideHarnessEndpointConfiguration}
                />
              ) : outsideInstance?.driverKind === "outside-image" &&
                props.onChangeOutsideImageConfiguration !== undefined ? (
                <OutsideImageDriverConfigurationForm
                  credentialManagementAvailable={props.credentialManagementAvailable}
                  disabled={disabled}
                  instance={outsideInstance}
                  key={`outside-image:${props.instance.version}`}
                  listing={props.outsideDrivers?.find(
                    (candidate) =>
                      String(candidate.driver.extensionId) ===
                        String(outsideInstance.configuration.driver.extensionId) &&
                      String(candidate.driver.packageId) ===
                        String(outsideInstance.configuration.driver.packageId) &&
                      candidate.driver.componentId ===
                        outsideInstance.configuration.driver.componentId &&
                      String(candidate.driver.digest) ===
                        String(outsideInstance.configuration.driver.digest),
                  )}
                  onChange={props.onChangeOutsideImageConfiguration}
                />
              ) : outsideInstance?.driverKind === "outside-video" &&
                props.onChangeOutsideVideoConfiguration !== undefined ? (
                <OutsideVideoDriverConfigurationForm
                  credentialManagementAvailable={props.credentialManagementAvailable}
                  disabled={disabled}
                  instance={outsideInstance}
                  key={`outside-video:${props.instance.version}`}
                  listing={props.outsideDrivers?.find(
                    (candidate) =>
                      String(candidate.driver.extensionId) ===
                        String(outsideInstance.configuration.driver.extensionId) &&
                      String(candidate.driver.packageId) ===
                        String(outsideInstance.configuration.driver.packageId) &&
                      candidate.driver.componentId ===
                        outsideInstance.configuration.driver.componentId &&
                      String(candidate.driver.digest) ===
                        String(outsideInstance.configuration.driver.digest),
                  )}
                  onChange={props.onChangeOutsideVideoConfiguration}
                />
              ) : null}
            </section>
          ) : null}
          {props.observed === undefined ? null : (
            <div className="provider-card__discovery provider-details__section provider-details__section--catalog">
              <section
                className="provider-model-visibility"
                aria-labelledby={`models-${props.instance.id}`}
              >
                <div className="provider-model-visibility__head">
                  <div>
                    <h4 className="oct-section-label" id={`models-${props.instance.id}`}>
                      Models
                    </h4>
                    <p className="oct-row-detail">Choose which models appear in new selections.</p>
                  </div>
                  <span className="provider-model-visibility__count" aria-live="polite">
                    {props.observed.models.length === 0
                      ? "No models"
                      : modelSearch === ""
                        ? `${props.observed.models.length} model${props.observed.models.length === 1 ? "" : "s"} · ${shownModelCount} shown`
                        : visibleModelRows.length === 0
                          ? ""
                          : `${visibleModelRows.length} of ${props.observed.models.length} · ${shownModelCount} shown`}
                  </span>
                </div>
                {props.observed.models.length === 0 ? null : (
                  <div className="provider-model-visibility__search">
                    <OctantInput
                      aria-label={`Search models for ${props.instance.displayName}`}
                      onChange={(event) => setModelQuery(event.currentTarget.value)}
                      placeholder="Search models"
                      value={modelQuery}
                    />
                  </div>
                )}
                {props.observed.models.length === 0 ? (
                  <p>No models reported.</p>
                ) : (
                  <ul
                    aria-label={`${props.instance.displayName} models`}
                    className="provider-model-visibility__list"
                    id={`model-list-${props.instance.id}`}
                  >
                    {visibleModelRows.map((model) => {
                      const hidden = hiddenModelIds.has(model.id);
                      const modelLabel =
                        !isHttp && !isAnthropicHttp && !isFoundry
                          ? model.displayName
                          : `${model.displayName} · ${titleCase(model.source)} · ${titleCase(model.verification)}`;
                      return (
                        <li key={model.id}>
                          <span className="provider-model-visibility__name" title={modelLabel}>
                            {modelLabel}
                            <span
                              aria-label={`Data handling labels for ${model.displayName}`}
                              className="provider-data-tags__inline"
                            >
                              {(["eu", "zdr"] as const).map((tag) => (
                                <DataTagButton
                                  disabled={disabled}
                                  key={tag}
                                  selected={(model.dataTags ?? []).includes(tag)}
                                  tag={tag}
                                  onClick={() =>
                                    void props.onModelDataTagsChange(
                                      props.instance.id,
                                      model.id,
                                      toggleDataTag(model.dataTags ?? [], tag),
                                    )
                                  }
                                />
                              ))}
                            </span>
                          </span>
                          {props.onModelContextWindowChange === undefined ||
                          (!isHttp && !isAnthropicHttp && !isFoundry && !isOllama) ? null : (
                            <ModelContextWindowField
                              disabled={disabled}
                              model={model}
                              onChange={(contextWindow) =>
                                props.onModelContextWindowChange?.(
                                  props.instance.id,
                                  model.id,
                                  contextWindow,
                                ) ?? Promise.resolve(false)
                              }
                            />
                          )}
                          <OctantSwitch
                            checked={!hidden}
                            disabled={disabled}
                            label={`${hidden ? "Show" : "Hide"} ${model.displayName} in model pickers`}
                            onCheckedChange={(checked) => {
                              const next = props.hiddenModels.filter(
                                (ref) =>
                                  !(
                                    ref.providerInstanceId === props.instance.id &&
                                    ref.modelId === model.id
                                  ),
                              );
                              if (!checked) {
                                next.push({
                                  providerInstanceId: props.instance.id,
                                  modelId: model.id,
                                });
                              }
                              void props.onHiddenModelsChange(next);
                            }}
                          />
                        </li>
                      );
                    })}
                  </ul>
                )}
                {props.observed.models.length > 0 && visibleModelRows.length === 0 ? (
                  <p className="provider-model-visibility__empty" role="status">
                    No models match.{" "}
                    <OctantButton onClick={() => setModelQuery("")} type="button" variant="link">
                      Clear search
                    </OctantButton>
                  </p>
                ) : null}
              </section>
            </div>
          )}
          {/* The shared fold row, as Runtime details after it and Agent-eligible
              models are: a filled pill when open was another fold style. */}
          <SettingsFold
            className="provider-details__fold"
            defaultOpen={connectionDetailsStartOpen}
            title="Connection details"
          >
            <div
              className="provider-details__connection-body"
              id={`connection-body-${props.instance.id}`}
            >
              {props.observed === undefined ? null : (
                <div className="provider-card__facts">
                  <ProviderFact label="Process">
                    {titleCase(props.observed.processState)}
                  </ProviderFact>
                  <ProviderFact label="Version">
                    {props.observed.detectedVersion ?? "Unavailable"}
                  </ProviderFact>
                  <ProviderFact label="Models">{props.observed.models.length}</ProviderFact>
                  <ProviderFact label="Last check">
                    {props.observed.lastSuccessfulProbeAt === undefined ? (
                      "No successful check"
                    ) : (
                      <time dateTime={props.observed.lastSuccessfulProbeAt}>
                        {formatProbeTimestamp(props.observed.lastSuccessfulProbeAt)}
                      </time>
                    )}
                  </ProviderFact>
                </div>
              )}
              {providerBinaryPath(props.instance) === undefined ? null : (
                <div className="provider-card__facts provider-card__facts--cli-update">
                  <ProviderFact label="CLI updates">
                    {isCli
                      ? "Install or update Octant’s copy under OpenCode in Providers and Models"
                      : supportsProviderCliUpdate(props.instance.driverKind)
                        ? "Provider-owned update available on this computer"
                        : "Manual installation required on this computer"}
                  </ProviderFact>
                </div>
              )}
              {props.observed?.readiness === "incompatible" ? null : (
                <div className="provider-card__facts provider-card__facts--diagnostic">
                  {providerProcessDiagnosticFacts(props.observed).map((fact) => (
                    <ProviderFact key={fact.label} label={fact.label}>
                      {fact.value}
                    </ProviderFact>
                  ))}
                </div>
              )}
              {!isHttp ? null : (
                <div className="provider-card__facts provider-card__facts--http">
                  <ProviderFact label="Address">
                    {props.instance.configuration.baseUrl}
                  </ProviderFact>
                  <ProviderFact label="Configured protocol">
                    {protocolLabel(props.instance.configuration.protocol)}
                  </ProviderFact>
                  <ProviderFact label="Observed protocol">
                    {props.observed?.observedProtocol === undefined
                      ? "Not observed by a real turn"
                      : protocolLabel(props.observed.observedProtocol)}
                  </ProviderFact>
                  <ProviderFact label="Authentication">
                    {titleCase(props.instance.configuration.authentication)}
                  </ProviderFact>
                  <ProviderToolVerification
                    disabled={disabled || !props.instance.enabled}
                    instance={props.instance}
                    observed={props.observed}
                    onVerify={props.onVerifyModelTools}
                  />
                </div>
              )}
              {!isAnthropicHttp ? null : (
                <div className="provider-card__facts provider-card__facts--http">
                  <ProviderFact label="Address">
                    {props.instance.configuration.baseUrl}
                  </ProviderFact>
                  <ProviderFact label="Protocol version">
                    {props.instance.configuration.protocolVersion}
                  </ProviderFact>
                  <ProviderFact label="Configured protocol">
                    {protocolLabel(props.instance.configuration.protocol)}
                  </ProviderFact>
                  <ProviderFact label="Authentication">
                    {titleCase(props.instance.configuration.authentication)}
                  </ProviderFact>
                  <ProviderToolVerification
                    disabled={disabled || !props.instance.enabled}
                    instance={props.instance}
                    observed={props.observed}
                    onVerify={props.onVerifyModelTools}
                  />
                </div>
              )}
              {!isFoundry ? null : (
                <div className="provider-card__facts provider-card__facts--http">
                  <ProviderFact label="Address">
                    {props.instance.configuration.baseUrl}
                  </ProviderFact>
                  <ProviderFact label="Configured protocol">
                    {protocolLabel(props.instance.configuration.protocol)}
                  </ProviderFact>
                  <ProviderFact label="Observed protocol">
                    {props.observed?.observedProtocol === undefined
                      ? "Not observed by a real turn"
                      : protocolLabel(props.observed.observedProtocol)}
                  </ProviderFact>
                  <ProviderFact label="Authentication">API key</ProviderFact>
                  <ProviderToolVerification
                    disabled={disabled || !props.instance.enabled}
                    instance={props.instance}
                    observed={props.observed}
                    onVerify={props.onVerifyModelTools}
                  />
                </div>
              )}
              {outsideInstance === undefined ? null : (
                <div className="provider-card__facts provider-card__facts--http">
                  <ProviderFact label="Address">
                    {outsideInstance.configuration.baseUrl}
                  </ProviderFact>
                  <ProviderFact label="Key">
                    {outsideInstance.configuration.key === undefined
                      ? "None"
                      : outsideInstance.configuration.key.scheme === "Bearer"
                        ? `Bearer token in ${outsideInstance.configuration.key.header}`
                        : `In the ${outsideInstance.configuration.key.header} header`}
                  </ProviderFact>
                  <ProviderFact label="Driver">
                    outside driver {String(outsideInstance.configuration.driver.version)}, digest{" "}
                    <span className="oct-meta--mono">
                      {String(outsideInstance.configuration.driver.digest)}
                    </span>
                  </ProviderFact>
                  {outsideInstance.driverKind === "outside-harness-endpoint" ? (
                    <ProviderToolVerification
                      disabled={disabled || !props.instance.enabled}
                      instance={props.instance}
                      observed={props.observed}
                      onVerify={props.onVerifyModelTools}
                    />
                  ) : (
                    <ProviderFact label="Models">
                      {outsideInstance.configuration.modelAllowlist.join(", ")} (default{" "}
                      {String(outsideInstance.configuration.defaultModel)})
                    </ProviderFact>
                  )}
                </div>
              )}
              {!isClaude ? null : (
                <div className="provider-card__facts provider-card__facts--claude">
                  <ProviderFact label="Authentication">
                    {claudeAuthenticationLabel(props.instance.configuration.authentication)}
                  </ProviderFact>
                  {props.instance.configuration.gatewayBaseUrl === undefined ? null : (
                    <ProviderFact label="Gateway">
                      {props.instance.configuration.gatewayBaseUrl}
                    </ProviderFact>
                  )}
                </div>
              )}
              {props.usageLimitsClient !== undefined &&
              (isClaude || isCodex || props.instance.driverKind === "antigravity") ? (
                <ProviderUsageLimitsPanel
                  client={props.usageLimitsClient}
                  compact
                  instances={[props.instance]}
                />
              ) : null}
              {props.instance.driverKind !== "claude" ||
              props.onSetClaudeArtifactDelivery === undefined ? null : (
                <ClaudeArtifactDeliverySetting
                  disabled={disabled}
                  instance={props.instance}
                  {...(props.observed === undefined ? {} : { observed: props.observed })}
                  onChange={(enabled) =>
                    props.onSetClaudeArtifactDelivery?.(props.instance.id, enabled) ??
                    Promise.resolve(false)
                  }
                />
              )}
              {props.instance.driverKind !== "claude" ||
              props.onSetClaudeCodeMode === undefined ? null : props.onOpenExperimental ? (
                <SettingRow
                  description={
                    props.instance.configuration.codeMode === true
                      ? "On for this account."
                      : "Off for this account."
                  }
                  label="Claude Code Mode"
                  scope="host"
                  settingId={`provider-${props.instance.id}-claude-code-mode`}
                >
                  <OctantButton onClick={props.onOpenExperimental} size="sm" variant="secondary">
                    Open Experimental
                  </OctantButton>
                </SettingRow>
              ) : (
                <ClaudeCodeModeSetting
                  disabled={disabled}
                  instance={props.instance}
                  {...(props.observed === undefined ? {} : { observed: props.observed })}
                  onChange={(enabled) =>
                    props.onSetClaudeCodeMode?.(props.instance.id, enabled) ??
                    Promise.resolve(false)
                  }
                />
              )}
              {keyProviderInstance === undefined ||
              props.onSetProviderNativeSetup === undefined ? null : (
                <ProviderNativeSetupSetting
                  disabled={disabled}
                  instance={keyProviderInstance}
                  {...(props.observed === undefined ? {} : { observed: props.observed })}
                  onChange={(enabled) =>
                    props.onSetProviderNativeSetup?.(props.instance.id, enabled) ??
                    Promise.resolve(false)
                  }
                />
              )}
              {ownMemoryInstance === undefined ||
              props.onSetProviderOwnMemory === undefined ? null : (
                <ProviderOwnMemorySetting
                  disabled={disabled}
                  instance={ownMemoryInstance}
                  onChange={(enabled) =>
                    props.onSetProviderOwnMemory?.(props.instance.id, enabled) ??
                    Promise.resolve(false)
                  }
                />
              )}
              {acpInstance === undefined ? null : (
                <div
                  className={`provider-card__facts provider-card__facts--${acpInstance.driverKind}`}
                >
                  <ProviderFact label="Authentication">
                    {acpAuthenticationFact(acpInstance)}
                  </ProviderFact>
                </div>
              )}
              {!isPi ? null : (
                <div className="provider-card__facts provider-card__facts--pi">
                  <ProviderFact label="Authentication">provider-owned Pi credentials</ProviderFact>
                </div>
              )}
              {!isOhMyPi ? null : (
                <div className="provider-card__facts provider-card__facts--oh-my-pi">
                  <ProviderFact label="Authentication">
                    provider-owned Oh My Pi credentials
                  </ProviderFact>
                  <ProviderFact label="Minimum version">{OH_MY_PI_MINIMUM_VERSION}</ProviderFact>
                </div>
              )}
              {!isOllama ? null : (
                <div className="provider-card__facts provider-card__facts--ollama">
                  <ProviderFact label="Address">
                    {props.instance.configuration.baseUrl}
                  </ProviderFact>
                  <ProviderFact label="Authentication">none (loopback only)</ProviderFact>
                  <ProviderFact label="Service lifecycle">user-managed</ProviderFact>
                </div>
              )}
              {!isOpenAiImage ? null : (
                <div className="provider-card__facts provider-card__facts--image">
                  <ProviderFact label="Default model">
                    {props.instance.configuration.defaultModel}
                  </ProviderFact>
                  <ProviderFact label="Allowlist">
                    {props.instance.configuration.modelAllowlist.join(", ")}
                  </ProviderFact>
                  {props.instance.configuration.quality === undefined ? null : (
                    <ProviderFact label="Quality">
                      {props.instance.configuration.quality}
                    </ProviderFact>
                  )}
                  {props.instance.configuration.size === undefined ? null : (
                    <ProviderFact label="Size">{props.instance.configuration.size}</ProviderFact>
                  )}
                </div>
              )}
              {!isGeminiImage ? null : (
                <div className="provider-card__facts provider-card__facts--image">
                  <ProviderFact label="Default model">
                    {props.instance.configuration.defaultModel}
                  </ProviderFact>
                  <ProviderFact label="Allowlist">
                    {props.instance.configuration.modelAllowlist.join(", ")}
                  </ProviderFact>
                  {props.instance.configuration.aspectRatio === undefined ? null : (
                    <ProviderFact label="Aspect ratio">
                      {props.instance.configuration.aspectRatio}
                    </ProviderFact>
                  )}
                  {props.instance.configuration.resolution === undefined ? null : (
                    <ProviderFact label="Resolution">
                      {props.instance.configuration.resolution}
                    </ProviderFact>
                  )}
                </div>
              )}
              {!isVideoProfile ? null : (
                <div className="provider-card__facts provider-card__facts--image">
                  <ProviderFact label="Default model">
                    {props.instance.configuration.defaultModel}
                  </ProviderFact>
                  <ProviderFact label="Allowlist">
                    {props.instance.configuration.modelAllowlist.join(", ")}
                  </ProviderFact>
                </div>
              )}
              {!isBflImage ? null : (
                <div className="provider-card__facts provider-card__facts--image">
                  <ProviderFact label="Default model">
                    {props.instance.configuration.defaultModel}
                  </ProviderFact>
                  <ProviderFact label="Allowlist">
                    {props.instance.configuration.modelAllowlist.join(", ")}
                  </ProviderFact>
                </div>
              )}
              {!isIdeogramImage ? null : (
                <div className="provider-card__facts provider-card__facts--image">
                  <ProviderFact label="Default model">
                    {props.instance.configuration.defaultModel}
                  </ProviderFact>
                  <ProviderFact label="Allowlist">
                    {props.instance.configuration.modelAllowlist.join(", ")}
                  </ProviderFact>
                </div>
              )}
              {props.instance.driverKind === "codex" ||
              isClaude ||
              acpInstance !== undefined ||
              isPi ||
              isOhMyPi ? (
                <p className="provider-card__authority-note">
                  Provider approvals stay one-shot. Use “Current session only”; “Remember for this
                  Project” does not extend provider authority.
                </p>
              ) : null}
              {props.observed === undefined && windowsChatNotice !== undefined ? (
                <p className="provider-card__authority-note">{windowsChatNotice}</p>
              ) : null}
            </div>
          </SettingsFold>
          {props.observed === undefined ? null : (
            <ProviderRuntimeDetails instanceId={String(props.instance.id)}>
              <ProviderRuntimeIntegrationFacts
                instanceId={String(props.instance.id)}
                observed={props.observed}
              />
              <section
                aria-labelledby={`capabilities-${props.instance.id}`}
                className="provider-details__section provider-details__section--capabilities"
              >
                <h4 className="oct-section-label" id={`capabilities-${props.instance.id}`}>
                  Capabilities
                </h4>
                <p className="oct-row-detail">Reported by the last connection check.</p>
                <dl>
                  {capabilityLabels.map(([key, label]) => (
                    <div key={key}>
                      <dt>{label}</dt>
                      <dd>{titleCase(props.observed!.capabilities[key] ?? "unsupported")}</dd>
                    </div>
                  ))}
                  <div>
                    <dt>Session rollback</dt>
                    <dd>{sessionRollbackLabel(props.observed.capabilities)}</dd>
                  </div>
                  {turnModesLabel(props.observed.capabilities) === undefined ? null : (
                    <div>
                      <dt>Runs turns in</dt>
                      <dd>{turnModesLabel(props.observed.capabilities)}</dd>
                    </div>
                  )}
                  {windowsChatNotice === undefined ? null : (
                    <div>
                      <dt>Chat on Windows</dt>
                      <dd>{windowsChatNotice}</dd>
                    </div>
                  )}
                  {ownReviewerLabel(props.instance.driverKind, props.observed.capabilities) ===
                  undefined ? null : (
                    <div>
                      <dt>Own reviewer</dt>
                      <dd>
                        {ownReviewerLabel(props.instance.driverKind, props.observed.capabilities)}
                      </dd>
                    </div>
                  )}
                  {reviewVerdictsLabel(props.observed.capabilities) === undefined ? null : (
                    <div>
                      <dt>Reviewer verdicts</dt>
                      <dd>{reviewVerdictsLabel(props.observed.capabilities)}</dd>
                    </div>
                  )}
                </dl>
              </section>
            </ProviderRuntimeDetails>
          )}
          {/* Removing is the last thing in a provider's details, apart from
              the routine actions. Beside Check connection and Configure it was
              one slip away from them. */}
          <ProviderRemoval
            disabled={disabled || (usesCredential && !props.credentialManagementAvailable)}
            instance={props.instance}
            modelCount={props.observed?.models.length}
            onRemove={props.onRemove}
            usesCredential={usesCredential}
          />
        </div>
      ) : null}
    </article>
  );
}

/**
 * What the runtime reported about itself (its integration and the capability
 * list) waits behind one closed fold after Connection details. Inside that
 * fold, its rows stood a third step in from the provider's edge. Open with
 * them, the grid of fourteen and more cells made a provider that needed a
 * sign-in about four screens long, while the row's state, its fix and the
 * failure facts above it already say what is on and what is failing.
 */
function ProviderRuntimeDetails(props: {
  readonly instanceId: string;
  readonly children: ReactNode;
}) {
  return (
    <SettingsFold
      className="provider-details__fold provider-details__runtime"
      title="Runtime details"
    >
      <div className="provider-details__runtime-body" id={`runtime-details-${props.instanceId}`}>
        {props.children}
      </div>
    </SettingsFold>
  );
}

/**
 * Remove asks first. It acted at once, and with no Undo one slip lost an
 * account's key or sign-in and every model choice made for it.
 */
function ProviderRemoval(props: {
  readonly instance: ProviderInstance;
  readonly modelCount: number | undefined;
  readonly usesCredential: boolean;
  readonly disabled: boolean;
  readonly onRemove: ProviderSettingsViewProps["onRemove"];
}) {
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const name = props.instance.displayName;
  const models =
    props.modelCount === undefined || props.modelCount === 0
      ? "its model choices"
      : `the choices for its ${props.modelCount} ${props.modelCount === 1 ? "model" : "models"}`;
  return (
    <div className="provider-details__danger">
      <span className="oct-row-detail">Removes this provider from Octant.</span>
      <OctantButton
        aria-haspopup="dialog"
        aria-label={`Remove ${name}…`}
        disabled={props.disabled}
        onClick={() => setConfirming(true)}
        ref={trigger}
        size="sm"
        type="button"
        variant="destructive"
      >
        Remove…
      </OctantButton>
      <OctantDialogPresence>
        {confirming ? (
          <OctantConfirmDialog
            confirmLabel="Remove provider"
            destructive
            onCancel={() => setConfirming(false)}
            onConfirm={() => {
              setPending(true);
              void props.onRemove(props.instance.id).finally(() => {
                setPending(false);
                setConfirming(false);
              });
            }}
            pending={pending}
            restoreFocus={trigger}
            title={`Remove ${name}?`}
          >
            {`Octant forgets the ${name} account and ${models}${
              props.usesCredential ? ", and deletes its saved key or sign-in" : ""
            }. Threads that used it keep their history.`}
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
    </div>
  );
}

/**
 * The state text reports fact (reachable right now), never intent (the
 * switch). "checking" and "not checked" stay neutral because no reachability
 * claim has been established either way.
 */
/**
 * A subscription endpoint's sign-in sits on its row, outside the details, so
 * the row itself says who is signed in and offers signing out or in again.
 */
function SubscriptionRowSignIn(props: {
  readonly instance: Extract<
    ProviderInstance,
    { driverKind: "openai-compatible" | "anthropic-compatible" }
  >;
  readonly disabled: boolean;
  readonly startSignIn: boolean;
  readonly onProviderOAuth?: ProviderSettingsViewProps["onProviderOAuth"];
  readonly onOpenExternalUrl?: ProviderSettingsViewProps["onOpenExternalUrl"];
}) {
  if (subscriptionDescriptorIdOf(props.instance.configuration) === undefined) return null;
  return (
    <div
      aria-label={`Sign-in for ${props.instance.displayName}`}
      className="prov-signin"
      role="group"
    >
      <SubscriptionEndpointSignIn
        disabled={props.disabled}
        instance={props.instance}
        startSignIn={props.startSignIn}
        {...(props.onProviderOAuth === undefined ? {} : { onProviderOAuth: props.onProviderOAuth })}
        {...(props.onOpenExternalUrl === undefined
          ? {}
          : { onOpenExternalUrl: props.onOpenExternalUrl })}
      />
    </div>
  );
}

function readinessTone(
  readiness: ProviderObservedState["readiness"] | undefined,
): "ok" | "warn" | "danger" | "neutral" {
  if (readiness === "ready") return "ok";
  if (readiness === "degraded" || readiness === "unauthenticated") return "warn";
  if (readiness === "unavailable" || readiness === "incompatible") return "danger";
  return "neutral";
}

/**
 * Presence evidence comes only from the current scan. `autoRegisteredInstanceIds`
 * records what an earlier scan created, so it is history, not current presence.
 * A scan that has not run, failed, or was cancelled proves nothing either way.
 *
 * The scan probes the executable's canonical path, while an instance stores the
 * path the user configured (Homebrew's `/opt/homebrew/bin/codex` symlink is the
 * usual spelling). Either the canonical `binaryPath` or the `discoveredPath`
 * the scan actually examined identifies the instance.
 */
interface ScannedBinaryOffer {
  /** The path the host is asked to use: the stable launcher, not a versioned target. */
  readonly path: string;
  readonly label: string;
  /** Where the scan found it, home-relative, with its version when known. */
  readonly foundAt: string;
}

/**
 * The binary the latest scan found for this runtime, offered when the card's
 * saved one cannot be used: it is missing (the scan searched where it should be
 * and did not find it, or its last check could not start it) or its last check
 * called it incompatible. A saved binary that starts and answers is never
 * second-guessed, and a scan that failed or was cancelled proves nothing.
 *
 * The offer is the stable launcher the scan examined (`discoveredPath`) rather
 * than the versioned file it resolves to, so it survives the runtime's own
 * updates. Of several candidates it takes a compatible one with the highest
 * version. The host still checks the path before the card changes.
 */
function scannedBinaryOffer(
  instance: ProviderInstance,
  snapshot: DiscoverySnapshot | undefined,
  readiness: ProviderObservedState["readiness"] | "checking" | undefined,
  detectedLocally: boolean,
): ScannedBinaryOffer | undefined {
  const savedPath = providerBinaryPath(instance);
  if (
    savedPath === undefined ||
    !canLocateRuntimeBinary(instance.driverKind) ||
    snapshot === undefined ||
    snapshot.status === "failed" ||
    snapshot.status === "cancelled" ||
    readiness === "checking" ||
    readiness === "ready" ||
    readiness === "degraded" ||
    readiness === "unauthenticated"
  ) {
    return undefined;
  }
  // The scan's silence counts only for the directory it actually searched: a
  // binary saved elsewhere (a custom prefix) may work, and the scan says
  // nothing about it. A provider that is off is the exception: nothing probes
  // it, so its readiness never says the binary is gone, and the host refuses
  // to turn it on while it is. A Claude Code saved under an npm prefix that a
  // native install had since replaced could not be turned on and offered no
  // way out, so an off provider the scan did not find is offered what it did.
  const unusable =
    readiness === "unavailable" ||
    readiness === "incompatible" ||
    (!detectedLocally &&
      (!instance.enabled || isAbsenceProven(savedPath, instance.driverKind, snapshot)));
  if (!unusable) return undefined;
  let best: DiscoverySnapshot["candidates"][number] | undefined;
  for (const candidate of snapshot.candidates) {
    if (
      candidate.driverKind !== instance.driverKind ||
      candidate.readiness === "incompatible" ||
      candidate.readiness === "unavailable" ||
      candidate.binaryPath === savedPath ||
      candidate.discoveredPath === savedPath
    ) {
      continue;
    }
    if (best === undefined || compareVersions(candidate.version, best.version) > 0)
      best = candidate;
  }
  if (best === undefined) return undefined;
  const path = best.discoveredPath ?? best.binaryPath;
  const version = best.version === undefined ? undefined : versionNumber(best.version);
  const foundAt = `${homeRelativePath(best, path)}${version === undefined ? "" : ` (${version})`}`;
  return { path, label: `Use the one found at ${foundAt}`, foundAt };
}

/** The dotted version number in a probe's output, such as `2.1.306` in `2.1.306 (Claude Code)`. */
function versionNumber(output: string): string | undefined {
  return /\d+(?:\.\d+)+/.exec(output)?.[0];
}

/** Candidates without a readable version rank below any that has one. */
function compareVersions(left: string | undefined, right: string | undefined): number {
  const leftParts = (left === undefined ? undefined : versionNumber(left))?.split(".").map(Number);
  const rightParts = (right === undefined ? undefined : versionNumber(right))
    ?.split(".")
    .map(Number);
  if (leftParts === undefined || rightParts === undefined) {
    return (leftParts === undefined ? 0 : 1) - (rightParts === undefined ? 0 : 1);
  }
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index += 1) {
    const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/**
 * Spells a path under the person's home folder as `~/…`. The renderer does not
 * know the home folder, but the candidate's `pathSummary` abbreviates its
 * canonical path with it, which fixes where home ends.
 */
function homeRelativePath(
  candidate: DiscoverySnapshot["candidates"][number],
  path: string,
): string {
  if (!candidate.pathSummary.startsWith("~/")) return path;
  const tail = candidate.pathSummary.slice(1);
  if (!candidate.binaryPath.endsWith(tail)) return path;
  const home = candidate.binaryPath.slice(0, candidate.binaryPath.length - tail.length);
  return home.length > 0 && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

type ScanSilence = "not-found" | "not-checked";

interface ScanSilenceRow {
  readonly name: string;
  readonly kind: ScanSilence;
}

/** A row's own note, where no section says it for the row (the list in reorder mode). */
const SCAN_SILENCE_ROW_NOTE: Readonly<Record<ScanSilence, string>> = {
  "not-found":
    "Not found by the latest scan in the locations it searched — you can still enable it; Octant checks the binary first.",
  "not-checked":
    "The latest scan did not check this provider — you can still enable it; Octant checks the binary first.",
};

/**
 * Why the scan says nothing of a binary-backed provider that is off and can
 * still be switched on: the finished scan searched for it and found nothing
 * (`not-found`), or never reached it (`not-checked`; the usual cause is the
 * scan running out of its time budget), so it was neither searched nor found
 * and is not described as a search that came back empty. A withheld driver
 * says why it is withheld instead, and a binary the scan found elsewhere is
 * offered on the row.
 */
function providerScanSilence(
  instance: ProviderInstance,
  snapshot: DiscoverySnapshot | undefined,
  observed: ProviderObservedState | undefined,
  readiness: ProviderObservedState["readiness"] | "checking" | undefined,
  offersScannedBinary: boolean,
): ScanSilence | undefined {
  if (instance.enabled || providerWithheldReason(instance, observed) !== undefined) {
    return undefined;
  }
  const detectedLocally = isDetectedLocally(instance, snapshot);
  if (detectedLocally || providerBinaryPath(instance) === undefined) return undefined;
  if (!canEnableProvider(instance, snapshot, detectedLocally)) return undefined;
  if (
    offersScannedBinary &&
    scannedBinaryOffer(instance, snapshot, readiness, detectedLocally) !== undefined
  ) {
    return undefined;
  }
  return snapshot?.searchedDirectories?.some(
    (entry) => entry.driverKind === instance.driverKind,
  ) === true
    ? "not-found"
    : "not-checked";
}

/**
 * The one line a section says for its rows the scan is silent about: every
 * row ("these") or the rows it names, then that each can still be switched on.
 */
function scanSilenceNote(
  rows: ReadonlyArray<ScanSilenceRow>,
  sectionSize: number,
): string | undefined {
  if (rows.length === 0) return undefined;
  const names = (kind: ScanSilence) =>
    rows.filter((row) => row.kind === kind).map((row) => row.name);
  const notFound = names("not-found");
  const notChecked = names("not-checked");
  const list = new Intl.ListFormat("en", { type: "conjunction" });
  const sentences: string[] = [];
  if (notFound.length === sectionSize && sectionSize > 1) {
    sentences.push("None of these was found where the latest scan looked.");
  } else if (notFound.length > 0) {
    sentences.push(
      `${list.format(notFound)} ${notFound.length === 1 ? "was" : "were"} not found where the latest scan looked.`,
    );
  }
  if (notChecked.length === sectionSize && sectionSize > 1) {
    sentences.push("The latest scan did not check these.");
  } else if (notChecked.length > 0) {
    sentences.push(`The latest scan did not check ${list.format(notChecked)}.`);
  }
  sentences.push(
    rows.length === 1
      ? "You can still enable it; Octant checks the binary first."
      : "You can still enable one; Octant checks its binary first.",
  );
  return sentences.join(" ");
}

/**
 * A binary-backed provider stays fail-closed while presence is unknown: an
 * unrun, failed, or cancelled scan is not proof that the binary exists. A
 * finished scan proves absence only for a directory it actually searched, so a
 * binary outside those locations stays enable-able even when the scan did not
 * find it; the server refuses to enable a missing binary.
 */
function canEnableProvider(
  instance: ProviderInstance,
  snapshot: DiscoverySnapshot | undefined,
  detectedLocally: boolean,
): boolean {
  const binaryPath = providerBinaryPath(instance);
  if (binaryPath === undefined || detectedLocally) return true;
  if (snapshot === undefined || snapshot.status === "failed" || snapshot.status === "cancelled") {
    return false;
  }
  return !isAbsenceProven(binaryPath, instance.driverKind, snapshot);
}

/** The account a "Run as itself" switch belongs to: only a key provider has one. */
function keyProviderAccount(
  instance: ProviderInstance,
): ProviderNativeSetupSettingProps["instance"] | undefined {
  const driverKind = isKeyProviderDriverKind(instance.driverKind) ? instance.driverKind : undefined;
  if (driverKind === undefined) return undefined;
  return {
    id: String(instance.id),
    displayName: instance.displayName,
    driverKind,
    ...("nativeSetup" in instance && instance.nativeSetup !== undefined
      ? { nativeSetup: instance.nativeSetup }
      : {}),
  };
}

/** The account an own-memory switch belongs to: only Claude Code and Codex keep such a memory. */
function ownMemoryAccount(
  instance: ProviderInstance,
): ProviderOwnMemorySettingProps["instance"] | undefined {
  if (instance.driverKind !== "claude" && instance.driverKind !== "codex") return undefined;
  return {
    id: String(instance.id),
    displayName: instance.displayName,
    driverKind: instance.driverKind,
    ...(instance.ownMemory === undefined ? {} : { ownMemory: instance.ownMemory }),
  };
}

function authenticationGuidance(
  instance: ProviderInstance,
  hostPlatform: HostPlatform | undefined,
): string {
  // An endpoint a sign-in created takes no key: telling its owner to add one
  // pointed at a field its configuration does not show.
  if (
    (instance.driverKind === "openai-compatible" ||
      instance.driverKind === "anthropic-compatible") &&
    (subscriptionDescriptorIdOf(instance.configuration) !== undefined ||
      instance.configuration.authentication === "directory-oauth")
  ) {
    return "Sign in above, then check the connection again.";
  }
  const computer = thisComputerName(hostPlatform);
  if (isAcpAgentInstance(instance)) {
    const profile = acpAgentProfile(instance.driverKind);
    if (isIsolatedAcpAuthentication(instance.configuration.authentication))
      return providerRefusalCopy("authentication-required", instance).nextStep;
    return instance.configuration.authentication === "api-key"
      ? `Add or replace the ${profile.apiKeyLabel ?? "API key"} on ${computer}, then check the connection again.`
      : profile.signInGuidance;
  }
  switch (instance.driverKind) {
    case "codex":
      return "Sign in to Codex, then check the connection again.";
    case "opencode":
      return instance.configuration.serverUrl === undefined
        ? `Authenticate with OpenCode by running ${formatOpenCodeAuthCommand(instance.configuration.binaryPath, "login")}, then check the connection. Install or update Octant’s copy in Providers and Models.`
        : "Check the server password and sign in to a model provider on that server, then check the connection.";
    case "pi":
      return "Authenticate with the official Pi CLI, then check the connection again.";
    case "oh-my-pi":
      return "Install and authenticate Oh My Pi (`omp`), then check the connection again. Octant treats Oh My Pi as distinct from Pi.";
    case "claude":
      return instance.configuration.authentication === "api-key"
        ? `Add or replace the Anthropic API key on ${computer}. It remains write-only and is stored in ${hostCredentialStore(hostPlatform)}, then check the connection again.`
        : instance.configuration.authentication === "gateway"
          ? `Add or replace the gateway token on ${computer}. It remains write-only and is stored in ${hostCredentialStore(hostPlatform)}, then check the connection again.`
          : "Authenticate with the official Claude Code app or CLI, then check the connection again.";
    case "anthropic-compatible":
      return `Add or replace the Anthropic API key on ${computer}. It remains write-only and is stored in ${hostCredentialStore(hostPlatform)}, then check the connection again.`;
    case "azure-foundry":
      return `Add or replace the Azure AI Foundry API key on ${computer}. It is stored in ${hostCredentialStore(hostPlatform)} and sent as the api-key header, then check the connection again.`;
    default:
      return `Add a bearer API key on ${computer}, then check the connection again.`;
  }
}

function guidance(
  instance: ProviderInstance,
  readiness: ProviderObservedState["readiness"] | undefined,
  canUpdateCli: boolean,
  hostPlatform: HostPlatform | undefined,
  observed?: ProviderObservedState,
) {
  const driverKind = instance.driverKind;
  const label = driverLabel(driverKind);
  const message = observed?.message;
  const held = outsideDriverHoldGuidance(instance);
  if (held !== undefined) {
    return (
      <>
        <p className="provider-card__guidance">{held.reason}</p>
        <p className="provider-card__guidance">{held.nextStep}</p>
      </>
    );
  }
  if (readiness === "unauthenticated") {
    const refusal = providerRefusalGuidance(instance, observed);
    return (
      <>
        {refusal === undefined ? null : <p className="provider-card__guidance">{refusal.reason}</p>}
        <p className="provider-card__guidance">
          {refusal?.nextStep ?? authenticationGuidance(instance, hostPlatform)}
        </p>
      </>
    );
  }
  if (readiness === "incompatible") {
    const refusal = providerRefusalGuidance(instance, observed);
    const nextAction =
      refusal?.nextStep ??
      (driverKind === "openai-compatible" ||
      driverKind === "anthropic-compatible" ||
      driverKind === "azure-foundry"
        ? "The endpoint returned an incompatible protocol response. Review its API compatibility."
        : driverKind === "ollama"
          ? "The loopback endpoint returned an incompatible native Ollama response. Update Ollama or verify the native API endpoint."
          : driverKind === "kimi-code"
            ? "The Kimi Code runtime or its provider-owned profile is incompatible. Review the connection detail and supported version before retrying."
            : observed?.diagnostic?.kind === "version-mismatch"
              ? `The installed ${label} version is incompatible. Review the installed and supported versions before retrying.`
              : `The ${label} runtime is incompatible. Review the connection details before retrying.`);
    return (
      <>
        {refusal === undefined ? null : <p className="provider-card__guidance">{refusal.reason}</p>}
        <p className="provider-card__guidance">{nextAction}</p>
        <div
          aria-label="Incompatibility details"
          className="provider-card__facts provider-card__facts--incompatible"
        >
          {incompatibleReadinessFacts(instance, observed).map((fact) => (
            <ProviderFact key={fact.label} label={fact.label}>
              {fact.value}
            </ProviderFact>
          ))}
        </div>
      </>
    );
  }
  if (readiness === "degraded")
    return (
      <p className="provider-card__guidance">
        {driverKind === "openai-compatible" ||
        driverKind === "anthropic-compatible" ||
        driverKind === "azure-foundry"
          ? // An endpoint that answered but could not list models says why in
            // its message (the ChatGPT plan route, for one); the generic line
            // would leave the person guessing what to fix.
            (message ??
            "The provider remains usable with degraded discovery or streaming. Review capabilities before use.")
          : driverKind === "ollama"
            ? "Ollama is reachable but no compatible installed models were reported. Manage models outside Octant, then retry."
            : "Review unavailable capabilities before starting work."}
      </p>
    );
  // The host can explain a failed runtime check more precisely than binary-path advice.
  if (
    readiness === "unavailable" &&
    (driverKind === "oh-my-pi" || driverKind === "acp-agent") &&
    message !== undefined
  )
    return <p className="provider-card__guidance">{message}</p>;
  if (readiness === "unavailable") {
    const refusal = providerRefusalGuidance(instance, observed);
    if (refusal !== undefined) {
      return (
        <>
          <p className="provider-card__guidance">{refusal.reason}</p>
          <p className="provider-card__guidance">{refusal.nextStep}</p>
        </>
      );
    }
    const failure = providerProcessFailureSummary(label, observed);
    return (
      <>
        {failure === undefined ? null : <p className="provider-card__guidance">{failure}</p>}
        <p className="provider-card__guidance">
          {driverKind === "openai-compatible" ||
          driverKind === "anthropic-compatible" ||
          driverKind === "azure-foundry"
            ? "Verify the API base URL and endpoint availability, then retry."
            : driverKind === "ollama"
              ? "Start the user-managed Ollama service and verify the loopback API base URL, then retry."
              : canUpdateCli
                ? `Verify the binary path and that ${label} can start, or use Update CLI, then check the connection again.`
                : `Verify the binary path and that ${label} can start, then check the connection again.`}
        </p>
      </>
    );
  }
  return message === undefined ? null : <p className="provider-card__guidance">{message}</p>;
}

function toggleDataTag(
  tags: ReadonlyArray<ProviderDataTag>,
  tag: ProviderDataTag,
): ProviderDataTags {
  return tags.includes(tag) ? tags.filter((candidate) => candidate !== tag) : [...tags, tag];
}

function DataTagButton(props: {
  readonly tag: ProviderDataTag;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onClick: () => void;
}) {
  return (
    <OctantButton
      aria-pressed={props.selected}
      className="provider-data-tags__button"
      disabled={props.disabled}
      onClick={props.onClick}
      size="sm"
      type="button"
      variant={props.selected ? "secondary" : "ghost"}
    >
      {props.tag.toUpperCase()}
    </OctantButton>
  );
}
