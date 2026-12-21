import type {
  HiddenProviderModelRef,
  HostPlatform,
  ProviderDataTag,
  ProviderDataTags,
  ProviderModelId,
  ProviderObservedState,
} from "@octant/contracts";
import {
  modelCarriesAppManagedTools,
  ollamaAddressReach,
  subscriptionDescriptorIdOf,
} from "@octant/domain";
import { ArrowLeft } from "../../ui/icons";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  AnthropicConfigurationForm,
  BedrockConfigurationForm,
  CloudEndpointSignIn,
  DirectoryEndpointSignIn,
  FoundryConfigurationForm,
  HttpConfigurationForm,
  OllamaConfigurationForm,
  SubscriptionEndpointSignIn,
} from "../../providers/ProviderSettingsConfiguration";
import {
  useCredentialStatus,
  type CredentialStatusController,
} from "../../providers/ProviderSettingsCredentials";
import {
  credentialStoreName,
  hostCredentialStore,
  thisComputerName,
  useHostPlatform,
} from "../../platform";
import { ChatOnlyVerify } from "../../providers/ChatOnlyVerify";
import { ModelContextWindowField } from "../../providers/ModelContextWindowField";
import { readableModelId } from "../../providers/providerModelLabel";
import { ProviderLinkedKeyEditor } from "../../providers/ProviderLinkedKeyEditor";
import type { ProviderOAuthSignInState } from "../../providers/ProviderOAuthSignIn";
import type { ProviderSettingsViewProps } from "../../providers/ProviderSettingsView";
import { endpointPresetForUrl } from "./addEndpointSteps";
import { voiceModelsOf } from "./voiceModels";
import { VoiceTip, type VoiceLinks } from "./VoiceTip";
import { isSpeechUsable } from "./voiceModels";
import {
  capabilityLabels,
  driverLabel,
  formatProbeTimestamp,
  protocolLabel,
} from "../../providers/providerSettingsPresentation";
import type {
  ModelToolVerification,
  ProviderProbeFailure,
} from "../../providers/useProviderController";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantButton, OctantIconButton } from "../../ui/base/OctantButton";
import { OctantCheckbox } from "../../ui/base/OctantCheckbox";
import { OctantConfirmDialog } from "../../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../../ui/base/OctantDialogPresence";
import { OctantInput } from "../../ui/base/OctantInput";
import { OctantSwitch } from "../../ui/base/OctantSwitch";
import { OctantToggleGroup, OctantToggleGroupItem } from "../../ui/base/OctantToggleGroup";
import { SettingRow, SettingsFactList, SettingsFold, SettingsSection } from "../primitives";
import {
  endpointHost,
  endpointModelCount,
  endpointTakesKey,
  isDirectorySignInEndpoint,
  lastCheckFoundSignInGone,
  type EndpointFixKind,
  type EndpointSignIn,
  type EndpointStatus,
  type ModelEndpointInstance,
} from "./endpointStatus";
import { EndpointState } from "./ModelEndpointRow";
import { ProviderCloudOptIn } from "./ProviderCloudOptIn";

/** Where the detail page puts focus when a row's fix opened it. */
export type EndpointDetailFocus = "key" | "address" | "model-ids" | "verify-tools";

export type ModelEndpointDetailProps = Pick<
  ProviderSettingsViewProps,
  | "credentialManagementAvailable"
  | "providerCloudSessionClient"
  | "onRename"
  | "onChangeOpenAiCompatibleConfiguration"
  | "onChangeAnthropicCompatibleConfiguration"
  | "onChangeAzureFoundryConfiguration"
  | "onChangeAmazonBedrockConfiguration"
  | "onChangeOllamaConfiguration"
  | "onProviderCredentialStatus"
  | "onClearProviderCredential"
  | "onProviderOAuth"
  | "onProviderDeviceSignIn"
  | "onOpenExternalUrl"
  | "onSetEnabled"
  | "onDataTagsChange"
  | "onModelDataTagsChange"
  | "onModelContextWindowChange"
  | "onRemove"
  | "onProbe"
  | "onHiddenModelsChange"
> & {
  readonly instance: ModelEndpointInstance;
  /** Last observed facts, kept while a check runs; presentation only. */
  readonly observed: ProviderObservedState | undefined;
  readonly status: EndpointStatus;
  readonly failure: ProviderProbeFailure | undefined;
  readonly signIn: EndpointSignIn | undefined;
  readonly signInOffer: { readonly accountLabel: string; readonly action: string } | undefined;
  readonly hiddenModels: ReadonlyArray<HiddenProviderModelRef>;
  /** Voice settings, so an endpoint with voice models can offer them. */
  readonly voice?: VoiceLinks;
  readonly busy: boolean;
  readonly checking: boolean;
  readonly startSignIn: boolean;
  /** The click that opened this page to sign in sat beside the terms' consent line. */
  readonly signInConsentShown: boolean;
  readonly focusOnOpen: EndpointDetailFocus | undefined;
  readonly onBack: () => void;
  readonly onSignInState: (state: ProviderOAuthSignInState) => void;
  readonly onVerifyModelTools: (
    instanceId: ModelEndpointInstance["id"],
    modelId: ProviderModelId,
  ) => Promise<ModelToolVerification>;
  /** The model roles that name this endpoint's models, for the Remove confirmation. */
  readonly onRolesUsing?: (instanceId: string) => Promise<ReadonlyArray<string>>;
};

const FOCUS_SELECTORS: Readonly<Record<EndpointDetailFocus, string>> = {
  key: 'input[name="credential"]',
  address: 'input[name="baseUrl"]',
  "model-ids": 'textarea[name="manualModelIds"], textarea[name="deploymentIds"]',
  "verify-tools": '.endpoint-models button[aria-label^="Verify tools for"]',
};

/**
 * Settings › Providers & Models › one endpoint. It leads with whether the endpoint
 * works and its one fix, then its sign-in or key, its models, where its data
 * goes, its name and address, the precise terms under Diagnostics (folded
 * unless it is failing), and Remove last.
 */
export function ModelEndpointDetail(props: ModelEndpointDetailProps) {
  const { instance } = props;
  const name = instance.displayName;
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const failing = props.status.tone === "failed";
  const disabled = props.busy || props.checking;

  useEffect(() => {
    const target =
      props.focusOnOpen === undefined
        ? null
        : root.current?.querySelector<HTMLElement>(FOCUS_SELECTORS[props.focusOnOpen]);
    if (target !== null && target !== undefined) {
      target.focus();
      target.scrollIntoView?.({ block: "center" });
      return;
    }
    heading.current?.focus();
    // Focus moves once, when the page opens; later renders leave it alone.
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // A dialog opened from this page renders in a portal: its Escape closes
    // the dialog, not the page. Stopping propagation keeps Settings itself open
    // while stepping back from the endpoint detail page.
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (!(event.target instanceof Node) || !root.current?.contains(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    props.onBack();
  };

  const fix = props.status.fix;
  const runFix = (kind: EndpointFixKind) => {
    if (kind === "try-again" || kind === "check-now") {
      void props.onProbe(instance.id, { quiet: true });
      return;
    }
    const selector =
      kind === "replace-key" || kind === "add-key"
        ? FOCUS_SELECTORS.key
        : kind === "edit-address"
          ? FOCUS_SELECTORS.address
          : kind === "add-model-ids"
            ? FOCUS_SELECTORS["model-ids"]
            : '[data-endpoint-sign-in] button[type="button"]';
    const target = root.current?.querySelector<HTMLElement>(selector);
    target?.focus();
    target?.scrollIntoView?.({ block: "center" });
  };

  const signInEndpoint =
    ((instance.driverKind === "openai-compatible" ||
      instance.driverKind === "anthropic-compatible") &&
      subscriptionDescriptorIdOf(instance.configuration) !== undefined) ||
    isDirectorySignInEndpoint(instance) ||
    instance.driverKind === "amazon-bedrock";
  const credential = useCredentialStatus(
    {
      instance,
      ...(props.observed === undefined ? {} : { observed: props.observed }),
      credentialManagementAvailable: props.credentialManagementAvailable,
      onProviderCredentialStatus: props.onProviderCredentialStatus,
    },
    signInEndpoint || !endpointTakesKey(instance),
  );
  const modelCount = endpointModelCount(instance, props.observed, props.hiddenModels);
  const checkedAt = props.failure?.failedAt ?? props.observed?.observedAt;

  return (
    <div
      aria-labelledby={headingId}
      className="endpoint-detail"
      onKeyDown={onKeyDown}
      ref={root}
      role="region"
    >
      {/* The page head every Settings page has: the 22px title on the
          column's edge, one line of state under it, and one ghost action at
          the far end. Use is the first row of Models, where it says what it
          turns off. */}
      {/* Back sits on the title's row, as the shared page header's does, so
          the title stands where every Settings page's does. */}
      <header className="settings-view__header endpoint-detail__head">
        <OctantIconButton
          className="endpoint-detail__back"
          label="Back to Providers & Models"
          onClick={props.onBack}
          type="button"
        >
          <ArrowLeft aria-hidden="true" size={16} />
        </OctantIconButton>
        <div className="settings-view__header-text">
          <h1 className="oct-page-title" id={headingId} ref={heading} tabIndex={-1}>
            {name}
          </h1>
          <p className="settings-view__description endpoint-detail__state">
            <EndpointState status={props.status} />
            {modelCount === undefined ? null : <span>· {modelCount}</span>}
            {checkedAt === undefined ? null : <span>· checked {checkedAgo(checkedAt)}</span>}
          </p>
        </div>
        <OctantButton
          aria-label={`Check ${name} now`}
          className="settings-view__header-action"
          disabled={disabled || !instance.enabled}
          onClick={() => void props.onProbe(instance.id, { quiet: true })}
          type="button"
          variant="ghost"
        >
          {props.checking ? "Checking…" : "Check now"}
        </OctantButton>
      </header>
      {/* A sign-in fix with nothing to explain is the Sign-in section itself,
          as is a Bedrock endpoint's first sign-in, whose guidance that section
          already gives. */}
      {(props.status.sentence === undefined && (fix === undefined || fix.kind === "sign-in")) ||
      props.status.guidedBySignIn === true ? null : (
        <div aria-live="polite">
          <OctantAlert
            action={
              fix === undefined ? undefined : (
                <OctantButton
                  aria-label={`${fix.label} for ${name}`}
                  disabled={disabled}
                  onClick={() => runFix(fix.kind)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {fix.label}
                </OctantButton>
              )
            }
            role="status"
            title={props.status.label}
            tone={failing ? "danger" : "neutral"}
          >
            {props.status.sentence ?? null}
          </OctantAlert>
        </div>
      )}
      <AccessSection
        {...props}
        credential={credential}
        disabled={disabled}
        onFocusKey={() => runFix("replace-key")}
        signInEndpoint={signInEndpoint}
      />
      <ModelsSection {...props} disabled={disabled} />
      <VoiceSection {...props} disabled={disabled} />
      <DataSection {...props} disabled={disabled} />
      {props.providerCloudSessionClient === undefined ? null : (
        <ProviderCloudOptIn client={props.providerCloudSessionClient} instanceId={instance.id} />
      )}
      <ConnectionSection {...props} credential={credential} disabled={disabled}>
        <DiagnosticsSection {...props} failing={failing} />
      </ConnectionSection>
      <RemoveSection {...props} disabled={disabled} />
    </div>
  );
}

function AccessSection(
  props: ModelEndpointDetailProps & {
    readonly disabled: boolean;
    readonly credential: CredentialStatusController;
    readonly signInEndpoint: boolean;
    readonly onFocusKey: () => void;
  },
) {
  const { instance, credential } = props;
  // Keys and sign-ins live on the host, so the host names its computer.
  const hostPlatform = useHostPlatform();
  const computer = thisComputerName(hostPlatform);
  const takesKey = endpointTakesKey(instance);
  if (props.signInEndpoint) {
    return (
      <SettingsSection title="Sign-in">
        <div className="settings-panel__body" data-endpoint-sign-in="">
          {(instance.driverKind === "openai-compatible" ||
            instance.driverKind === "anthropic-compatible") && (
            <SubscriptionEndpointSignIn
              disabled={props.disabled}
              instance={instance}
              onStateChange={props.onSignInState}
              consentShown={props.signInConsentShown}
              startSignIn={props.startSignIn}
              {...(props.signInOffer === undefined
                ? {}
                : { signInLabel: props.signInOffer.action })}
              {...(props.onProviderOAuth === undefined
                ? {}
                : { onProviderOAuth: props.onProviderOAuth })}
              {...(props.onOpenExternalUrl === undefined
                ? {}
                : { onOpenExternalUrl: props.onOpenExternalUrl })}
            />
          )}
          {instance.driverKind === "amazon-bedrock" && (
            <CloudEndpointSignIn
              disabled={props.disabled}
              instance={instance}
              lastCheckRefusedSignIn={lastCheckFoundSignInGone(props.observed)}
              onSignedOut={() => void props.onProbe(instance.id, { quiet: true })}
              onStateChange={props.onSignInState}
              {...(props.onProviderOAuth === undefined
                ? {}
                : { onProviderOAuth: props.onProviderOAuth })}
              {...(props.onProviderDeviceSignIn === undefined
                ? {}
                : { onProviderDeviceSignIn: props.onProviderDeviceSignIn })}
              {...(props.onOpenExternalUrl === undefined
                ? {}
                : { onOpenExternalUrl: props.onOpenExternalUrl })}
            />
          )}
          {instance.driverKind !== "ollama" && instance.driverKind !== "amazon-bedrock" && (
            <DirectoryEndpointSignIn
              consentShown={props.signInConsentShown}
              disabled={props.disabled}
              instance={instance}
              onStateChange={props.onSignInState}
              startSignIn={props.startSignIn}
              {...(props.onProviderOAuth === undefined
                ? {}
                : { onProviderOAuth: props.onProviderOAuth })}
              {...(props.onProviderDeviceSignIn === undefined
                ? {}
                : { onProviderDeviceSignIn: props.onProviderDeviceSignIn })}
              {...(props.onOpenExternalUrl === undefined
                ? {}
                : { onOpenExternalUrl: props.onOpenExternalUrl })}
            />
          )}
          {props.credentialManagementAvailable ||
          props.onProviderOAuth !== undefined ||
          instance.driverKind === "amazon-bedrock" ? null : (
            <p className="endpoint-detail__note">
              Sign-in starts from the Octant app or a browser on {computer}.
            </p>
          )}
        </div>
      </SettingsSection>
    );
  }
  // An endpoint that sends no key has nothing to say about one: a keyless
  // endpoint used to read "Credential: Unavailable".
  if (!takesKey) return null;
  const status = credential.status;
  const detail = !props.credentialManagementAvailable
    ? `Keys are added and replaced from the Octant app on ${computer}.`
    : status === "stored"
      ? `Saved in ${hostCredentialStore(hostPlatform)}. Octant can't show it.`
      : status === "missing"
        ? "No key is saved for it yet."
        : status === "checking"
          ? `Checking the ${credentialStoreName(hostPlatform)}…`
          : `Octant couldn't read the ${credentialStoreName(hostPlatform)}.`;
  return (
    <SettingsSection title="API key">
      <div className="setgroup">
        <SettingRow
          description={detail}
          label="API key"
          labelledBySection
          scope="host"
          settingId={`endpoint-${String(instance.id)}-key`}
        >
          {props.credentialManagementAvailable ? (
            <OctantButton
              aria-label={`${status === "missing" ? "Add key" : "Replace key"} for ${instance.displayName}`}
              disabled={props.disabled}
              onClick={props.onFocusKey}
              size="sm"
              type="button"
              variant="secondary"
            >
              {status === "missing" ? "Add key" : "Replace key"}
            </OctantButton>
          ) : null}
        </SettingRow>
      </div>
      <div className="settings-panel__body">
        <ProviderLinkedKeyEditor
          disabled={props.disabled}
          displayName={instance.displayName}
          instanceId={instance.id}
          onChanged={(next) => credential.finishMutation(credential.beginMutation(), true, next)}
        />
      </div>
    </SettingsSection>
  );
}

type ModelFilter = "shown" | "hidden" | "all";

function ModelsSection(props: ModelEndpointDetailProps & { readonly disabled: boolean }) {
  const { instance, observed } = props;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ModelFilter>("all");
  const [verifying, setVerifying] = useState<string>();
  const [verifyResult, setVerifyResult] = useState<{
    readonly tone: "success" | "neutral" | "warning";
    readonly text: string;
  }>();
  const models = observed?.models ?? [];
  const hidden = new Set(
    props.hiddenModels
      .filter((ref) => String(ref.providerInstanceId) === String(instance.id))
      .map((ref) => String(ref.modelId)),
  );
  const hiddenCount = models.filter((model) => hidden.has(String(model.id))).length;
  const search = query.trim().toLowerCase();
  const rows = models.filter((model) => {
    const isHidden = hidden.has(String(model.id));
    if (filter === "shown" && isHidden) return false;
    if (filter === "hidden" && !isHidden) return false;
    return `${model.displayName} ${model.id}`.toLowerCase().includes(search);
  });
  const setShown = (modelId: ProviderModelId, shown: boolean) => {
    const next = props.hiddenModels.filter(
      (ref) =>
        !(
          String(ref.providerInstanceId) === String(instance.id) &&
          String(ref.modelId) === String(modelId)
        ),
    );
    if (!shown) next.push({ providerInstanceId: instance.id, modelId });
    void props.onHiddenModelsChange(next);
  };
  const verify = (modelId: ProviderModelId) => {
    setVerifying(String(modelId));
    setVerifyResult(undefined);
    void props
      .onVerifyModelTools(instance.id, modelId)
      .then((outcome) => {
        setVerifyResult(
          outcome === "supported"
            ? { tone: "success", text: `${String(modelId)} can use Octant's tools.` }
            : outcome === "unsupported"
              ? {
                  tone: "neutral",
                  text: `${String(modelId)} answered without calling a tool, so it stays Chat only.`,
                }
              : {
                  tone: "warning",
                  text: `Octant couldn't verify ${String(modelId)}. Try again later.`,
                },
        );
      })
      .finally(() => setVerifying(undefined));
  };
  const name = instance.displayName;
  return (
    <SettingsSection
      description="Shown models appear in the model picker and in Model roles."
      title="Models"
    >
      {/* One group: Use this endpoint is its first row and the models follow
          it. Under one head, the switch in a card of its own and the list in
          another read as two sections. */}
      <div className="setgroup endpoint-models">
        <SettingRow
          description="Off keeps its settings and offers none of its models."
          label="Use this endpoint"
          scope="host"
          settingId={`endpoint-${String(instance.id)}-use`}
        >
          <OctantSwitch
            checked={instance.enabled}
            disabled={props.disabled}
            label={`Use ${name}`}
            onCheckedChange={(enabled) => {
              void props.onSetEnabled(instance.id, enabled).then((updated) => {
                if (updated && enabled) void props.onProbe(instance.id, { quiet: true });
              });
            }}
          />
        </SettingRow>
        {models.length === 0 ? (
          <p className="endpoint-models__none">
            {observed === undefined
              ? "Octant lists its models after a check."
              : instance.driverKind === "amazon-bedrock"
                ? "Its models are listed once it's signed in. Change them under Connection."
                : "It lists no models. Add the model IDs you use under Connection."}
          </p>
        ) : (
          <>
            <div className="endpoint-models__tools">
              <OctantInput
                aria-label={`Search ${instance.displayName} models`}
                className="endpoint-models__search"
                onChange={(event) => setQuery(event.currentTarget.value)}
                placeholder={`Search ${models.length} ${models.length === 1 ? "model" : "models"}`}
                type="search"
                value={query}
              />
              <OctantToggleGroup<ModelFilter>
                aria-label="Which models to list"
                className="endpoint-models__filter"
                onValueChange={(value) => {
                  const next = value[0];
                  if (next !== undefined) setFilter(next);
                }}
                value={[filter]}
              >
                <OctantToggleGroupItem value="shown">
                  Shown {models.length - hiddenCount}
                </OctantToggleGroupItem>
                <OctantToggleGroupItem value="hidden">Hidden {hiddenCount}</OctantToggleGroupItem>
                <OctantToggleGroupItem value="all">All</OctantToggleGroupItem>
              </OctantToggleGroup>
            </div>
            <div aria-live="polite" className="endpoint-models__status">
              {verifyResult === undefined ? null : (
                <OctantAlert layout="row" role="status" tone={verifyResult.tone}>
                  {verifyResult.text}
                </OctantAlert>
              )}
            </div>
            {rows.length === 0 ? (
              // The filter can empty the list as the search can, so the way
              // back clears both and is named for what is set.
              <p className="endpoint-models__none" role="status">
                No models match.{" "}
                <OctantButton
                  onClick={() => {
                    setQuery("");
                    setFilter("all");
                  }}
                  type="button"
                  variant="link"
                >
                  {filter === "all" ? "Clear search" : "Clear filters"}
                </OctantButton>
              </p>
            ) : (
              <ul aria-label={`${instance.displayName} models`} className="endpoint-models__list">
                {rows.map((model) => {
                  const isHidden = hidden.has(String(model.id));
                  const readsImages = model.inputModalities.includes("image");
                  const chatOnly =
                    observed !== undefined && !modelCarriesAppManagedTools(observed, model.id);
                  // The host also runs the check by itself the first time a model
                  // is used, with nobody at this page; what it found is said here,
                  // where a check run from this page says its result.
                  const lastCheck = chatOnly
                    ? observed.toolChecks?.find(
                        (check) => String(check.modelId) === String(model.id),
                      )
                    : undefined;
                  return (
                    <li className="endpoint-model" key={String(model.id)}>
                      <span className="endpoint-model__id" title={String(model.id)}>
                        {readableModelId(model.displayName)}
                      </span>
                      <span className="endpoint-model__tags">
                        {readsImages ? <span className="endpoint-tag">Reads images</span> : null}
                        {chatOnly ? (
                          <ChatOnlyVerify
                            disabled={props.disabled || verifying !== undefined}
                            onVerify={() => verify(model.id)}
                            subject={model.displayName}
                            verifying={verifying === String(model.id)}
                          />
                        ) : null}
                      </span>
                      {lastCheck === undefined ? null : (
                        <p className="endpoint-detail__note">
                          Last tool check: {lastCheck.message}
                          {lastCheck.outcome === "failed"
                            ? " Octant tries again the next time this model is used."
                            : ""}
                        </p>
                      )}
                      {props.onModelContextWindowChange === undefined ? null : (
                        <ModelContextWindowField
                          disabled={props.disabled}
                          model={model}
                          onChange={(contextWindow) =>
                            props.onModelContextWindowChange?.(
                              instance.id,
                              model.id,
                              contextWindow,
                            ) ?? Promise.resolve(false)
                          }
                        />
                      )}
                      <OctantSwitch
                        checked={!isHidden}
                        disabled={props.disabled}
                        label={`Show ${model.displayName} in the model picker`}
                        onCheckedChange={(shown) => setShown(model.id, shown)}
                      />
                    </li>
                  );
                })}
              </ul>
            )}
            {/* The note explains the Verify tools button, so it shows only
                while a row carries one; with every model able to use tools it
                pointed at a control the page did not have. */}
            {!rows.some(
              (model) => observed !== undefined && !modelCarriesAppManagedTools(observed, model.id),
            ) ? null : (
              <p className="endpoint-models__none">
                {instance.driverKind === "ollama"
                  ? "Verify tools sends one request, which Ollama runs on this computer."
                  : "Verify tools sends one request, which the service may bill."}
              </p>
            )}
          </>
        )}
      </div>
    </SettingsSection>
  );
}

const DATA_TAG_COPY: Readonly<
  Record<ProviderDataTag, { readonly label: string; readonly detail: string }>
> = {
  eu: {
    label: "Data stays in the EU",
    detail: "The service processes and stores requests only in the EU.",
  },
  zdr: {
    label: "Nothing is kept after the reply",
    detail: "Zero data retention: the service stores no prompts or replies.",
  },
};

function toggleTag(tags: ReadonlyArray<ProviderDataTag>, tag: ProviderDataTag): ProviderDataTags {
  return tags.includes(tag) ? tags.filter((candidate) => candidate !== tag) : [...tags, tag];
}

/**
 * Voice: shown only when the endpoint lists a model that turns speech into
 * text or text into speech, so Voice settings can be set from here in one
 * click instead of by typing a model id there.
 */
function VoiceSection(props: ModelEndpointDetailProps & { readonly disabled: boolean }) {
  if (
    props.voice === undefined ||
    props.instance.driverKind === "amazon-bedrock" ||
    !isSpeechUsable(props.instance)
  ) {
    return null;
  }
  const voiceModels = voiceModelsOf(
    props.observed?.models,
    endpointPresetForUrl(props.instance.configuration.baseUrl)?.voice,
  );
  if (voiceModels.transcription === undefined && voiceModels.speech === undefined) return null;
  return (
    <SettingsSection description="Models here that Voice can use." title="Voice">
      <div className="settings-panel__body">
        <VoiceTip
          disabled={props.disabled}
          instanceId={props.instance.id}
          instanceName={props.instance.displayName}
          links={props.voice}
          voiceModels={voiceModels}
        />
      </div>
    </SettingsSection>
  );
}

function DataSection(props: ModelEndpointDetailProps & { readonly disabled: boolean }) {
  const { instance } = props;
  const tags = instance.dataTags ?? [];
  const models = props.observed?.models ?? [];
  const ownTags = models.filter((model) => (model.dataTags ?? []).length > 0).length;
  return (
    <SettingsSection
      description="You set these; Octant can't check them. A Project that requires one only uses models marked with it."
      title="Where your data goes"
    >
      <div className="setgroup endpoint-data">
        {(["eu", "zdr"] as const).map((tag) => (
          <SettingRow
            description={DATA_TAG_COPY[tag].detail}
            key={tag}
            label={DATA_TAG_COPY[tag].label}
            scope="host"
            settingId={`endpoint-${String(instance.id)}-data-${tag}`}
          >
            <OctantSwitch
              checked={tags.includes(tag)}
              disabled={props.disabled}
              label={DATA_TAG_COPY[tag].label}
              onCheckedChange={() => void props.onDataTagsChange(instance.id, toggleTag(tags, tag))}
            />
          </SettingRow>
        ))}
        {models.length === 0 ? null : (
          <SettingsFold
            {...(ownTags === 0
              ? {}
              : { state: `${ownTags} ${ownTags === 1 ? "model is" : "models are"} set` })}
            title="Set these per model"
          >
            <ul className="endpoint-data__models">
              {models.map((model) => {
                const modelTags = model.dataTags ?? [];
                return (
                  <li key={String(model.id)}>
                    <span className="endpoint-model__id" title={String(model.id)}>
                      {readableModelId(model.displayName)}
                    </span>
                    {(["eu", "zdr"] as const).map((tag) => (
                      <label className="endpoint-data__inline" key={tag}>
                        <OctantCheckbox
                          aria-label={`${DATA_TAG_COPY[tag].label}: ${model.displayName}`}
                          checked={modelTags.includes(tag)}
                          disabled={props.disabled}
                          onChange={() =>
                            void props.onModelDataTagsChange(
                              instance.id,
                              model.id,
                              toggleTag(modelTags, tag),
                            )
                          }
                        />
                        <span aria-hidden="true">{tag === "eu" ? "EU" : "Not kept"}</span>
                      </label>
                    ))}
                  </li>
                );
              })}
            </ul>
          </SettingsFold>
        )}
      </div>
    </SettingsSection>
  );
}

/**
 * Its name, address, sign-in method, key and protocol as rows of one group,
 * the precise terms folded in its last row.
 */
function ConnectionSection(
  props: ModelEndpointDetailProps & {
    readonly disabled: boolean;
    readonly credential: CredentialStatusController;
    readonly children: ReactNode;
  },
) {
  const { instance, credential } = props;
  const [saved, setSaved] = useState(false);
  const [renaming, setRenaming] = useState(false);
  let form: ReactNode = null;
  if (instance.driverKind === "openai-compatible") {
    form = (
      <HttpConfigurationForm
        credential={credential}
        credentialManagementAvailable={props.credentialManagementAvailable}
        disabled={props.disabled}
        instance={instance}
        key={`http:${instance.version}`}
        onChange={props.onChangeOpenAiCompatibleConfiguration}
        onClearCredential={props.onClearProviderCredential}
        {...(props.onProviderOAuth === undefined ? {} : { onProviderOAuth: props.onProviderOAuth })}
        {...(props.onOpenExternalUrl === undefined
          ? {}
          : { onOpenExternalUrl: props.onOpenExternalUrl })}
      />
    );
  } else if (instance.driverKind === "anthropic-compatible") {
    form = (
      <AnthropicConfigurationForm
        credential={credential}
        credentialManagementAvailable={props.credentialManagementAvailable}
        disabled={props.disabled}
        instance={instance}
        key={`anthropic:${instance.version}`}
        onChange={props.onChangeAnthropicCompatibleConfiguration}
        onClearCredential={props.onClearProviderCredential}
        {...(props.onProviderOAuth === undefined ? {} : { onProviderOAuth: props.onProviderOAuth })}
        {...(props.onOpenExternalUrl === undefined
          ? {}
          : { onOpenExternalUrl: props.onOpenExternalUrl })}
      />
    );
  } else if (instance.driverKind === "azure-foundry") {
    form = (
      <FoundryConfigurationForm
        credential={credential}
        credentialManagementAvailable={props.credentialManagementAvailable}
        disabled={props.disabled}
        instance={instance}
        key={`foundry:${instance.version}`}
        onChange={props.onChangeAzureFoundryConfiguration}
        onClearCredential={props.onClearProviderCredential}
      />
    );
  } else if (instance.driverKind === "amazon-bedrock") {
    form = (
      <BedrockConfigurationForm
        disabled={props.disabled}
        instance={instance}
        key={`bedrock:${instance.version}`}
        onChange={props.onChangeAmazonBedrockConfiguration}
      />
    );
  } else {
    form = (
      <OllamaConfigurationForm
        disabled={props.disabled}
        instance={instance}
        key={`ollama:${instance.version}`}
        onChange={props.onChangeOllamaConfiguration}
      />
    );
  }
  return (
    <SettingsSection title="Connection">
      <div className="setgroup endpoint-connection">
        <form
          className="provider-card__edit"
          key={`name:${instance.version}`}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            setSaved(false);
            const data = new FormData(event.currentTarget);
            void props.onRename(instance.id, String(data.get("displayName") ?? "")).then((ok) => {
              if (!ok) return;
              setSaved(true);
              setRenaming(false);
            });
          }}
        >
          <SettingRow
            description="Shown in the model picker."
            htmlFor={`endpoint-${String(instance.id)}-name`}
            label="Name"
            scope="host"
            settingId={`endpoint-${String(instance.id)}-name`}
          >
            <span className="endpoint-detail__rename">
              <OctantInput
                aria-label={`Name for ${instance.displayName}`}
                className="settings-view__text-input"
                defaultValue={instance.displayName}
                id={`endpoint-${String(instance.id)}-name`}
                name="displayName"
                onChange={(event) => {
                  setSaved(false);
                  setRenaming(event.currentTarget.value !== instance.displayName);
                }}
                required
              />
              {/* The name's own Save shows once the name is edited: beside the
                  connection's Save it put two Saves in one group. Enter saves too. */}
              {renaming ? (
                <OctantButton
                  aria-label={`Save name for ${instance.displayName}`}
                  disabled={props.disabled}
                  size="sm"
                  type="submit"
                  variant="secondary"
                >
                  Save
                </OctantButton>
              ) : null}
              <span aria-live="polite" className="endpoint-detail__saved" role="status">
                {saved ? "Saved" : ""}
              </span>
            </span>
          </SettingRow>
        </form>
        {form}
        {props.children}
      </div>
    </SettingsSection>
  );
}

function authenticationFact(
  instance: ModelEndpointInstance,
  offer: { readonly accountLabel: string } | undefined,
  hostPlatform: HostPlatform | undefined,
): string {
  if (offer !== undefined) return `${offer.accountLabel} sign-in (bearer token)`;
  // An Ollama on this computer answers only here, so the host names its computer.
  if (instance.driverKind === "ollama") {
    return ollamaAddressReach(new URL(instance.configuration.baseUrl).hostname) === "loopback"
      ? `None (${thisComputerName(hostPlatform)} only)`
      : "None";
  }
  if (instance.driverKind === "amazon-bedrock") {
    return "Organization single sign-on (IAM Identity Center role; Octant signs each request with it)";
  }
  if (instance.driverKind === "azure-foundry") {
    return instance.configuration.authentication === "directory-oauth"
      ? "Organization account (Microsoft Entra ID bearer token)"
      : "API key (api-key header)";
  }
  const authentication = instance.configuration.authentication;
  if (authentication === "directory-oauth") {
    return "Organization account (bearer token from your organization's sign-in)";
  }
  if (authentication === "none") return "None";
  if (authentication === "api-key") return "API key (x-api-key header)";
  return "API key (bearer)";
}

function protocolFact(
  instance: ModelEndpointInstance,
  observed: ProviderObservedState | undefined,
): string {
  if (instance.driverKind === "ollama") return "Ollama's own API";
  if (instance.driverKind === "amazon-bedrock") return "Bedrock Converse (streaming)";
  const configured = `Set to ${protocolLabel(instance.configuration.protocol)}`;
  if (instance.driverKind === "anthropic-compatible") {
    return `${configured} · version ${instance.configuration.protocolVersion}`;
  }
  return observed?.observedProtocol === undefined
    ? `${configured} · no turn has used it yet`
    : `${configured} · last turn used ${protocolLabel(observed.observedProtocol)}`;
}

function DiagnosticsSection(props: ModelEndpointDetailProps & { readonly failing: boolean }) {
  const { instance, observed, failure } = props;
  const hostPlatform = useHostPlatform();
  const [copied, setCopied] = useState(false);
  const verified = observed?.verifiedToolModelIds?.length ?? 0;
  const supported =
    observed === undefined
      ? []
      : capabilityLabels.filter(([key]) => observed.capabilities[key] === "supported");
  const unsupported =
    observed === undefined
      ? []
      : capabilityLabels.filter(([key]) => observed.capabilities[key] !== "supported");
  const facts: ReadonlyArray<{ readonly label: string; readonly value: string }> = [
    {
      label: "Address",
      value:
        instance.driverKind === "amazon-bedrock"
          ? `https://${endpointHost(instance)}`
          : instance.configuration.baseUrl,
    },
    { label: "Kind", value: driverLabel(instance.driverKind) },
    { label: "Protocol", value: protocolFact(instance, observed) },
    {
      label: "Authentication",
      value: authenticationFact(instance, props.signInOffer, hostPlatform),
    },
    ...(instance.driverKind === "amazon-bedrock"
      ? [
          {
            label: "Signs in for",
            value: `Role ${String(instance.configuration.cloudIam.roleName)} · account ${String(instance.configuration.cloudIam.accountId)} · ${String(instance.configuration.cloudIam.startUrl)} (${String(instance.configuration.cloudIam.ssoRegion)})`,
          },
        ]
      : []),
    ...(observed?.directoryBinding === undefined
      ? []
      : [
          {
            label: "Signed in for",
            value: `${
              "tenantId" in observed.directoryBinding
                ? `Tenant ${observed.directoryBinding.tenantId}`
                : `Issuer ${observed.directoryBinding.issuer}`
            } · client ${observed.directoryBinding.clientId} · ${observed.directoryBinding.endpointOrigin}`,
          },
        ]),
    {
      label: "Last check",
      value:
        failure !== undefined
          ? `${formatProbeTimestamp(failure.failedAt)} · failed (${failure.category}): ${failure.message}`
          : observed === undefined
            ? "Not checked yet"
            : `${formatProbeTimestamp(observed.observedAt)} · ${observed.readiness}${
                observed.message === undefined ? "" : `: ${observed.message}`
              }`,
    },
    {
      label: "Last successful check",
      value:
        observed?.lastSuccessfulProbeAt === undefined
          ? "Never"
          : `${formatProbeTimestamp(observed.lastSuccessfulProbeAt)} · ${observed.models.length} models listed`,
    },
    {
      label: "Tool use",
      value:
        observed === undefined
          ? "Not checked yet"
          : observed.capabilities.appManagedTools === "supported"
            ? "Every model"
            : verified === 0
              ? "Not verified on any model · all are Chat only"
              : `Verified on ${verified} ${verified === 1 ? "model" : "models"} · others are Chat only`,
    },
    ...(observed === undefined
      ? []
      : [
          {
            label: "Supports",
            value:
              supported.length === 0 ? "Nothing reported" : supported.map(([, l]) => l).join(", "),
          },
          {
            label: "Doesn't support",
            value: unsupported.length === 0 ? "—" : unsupported.map(([, l]) => l).join(", "),
          },
        ]),
  ];
  const copy = () => {
    const text = [
      `${instance.displayName} (${endpointHost(instance)})`,
      ...facts.map((fact) => `${fact.label}: ${fact.value}`),
    ].join("\n");
    void navigator.clipboard
      ?.writeText(text)
      .then(() => setCopied(true))
      .catch(() => setCopied(false));
  };
  return (
    <section aria-label="Diagnostics" className="endpoint-detail__diagnostics">
      {/* The shared fold row, as Connection's last row: in a group of its own
          with no head it stood between Connection and Remove as a box nobody
          had named. A trailing chevron in a box was a third fold look. */}
      <SettingsFold
        // Opens by itself while the endpoint is failing, and stays folded otherwise.
        defaultOpen={props.failing}
        key={props.failing ? "failing" : "working"}
        title="Diagnostics"
      >
        <SettingsFactList facts={facts} />
        <div className="endpoint-detail__actions">
          <OctantButton onClick={copy} size="sm" type="button" variant="secondary">
            Copy diagnostics
          </OctantButton>
          <span aria-live="polite" className="endpoint-detail__saved" role="status">
            {copied ? "Copied" : ""}
          </span>
        </div>
      </SettingsFold>
    </section>
  );
}

function RemoveSection(props: ModelEndpointDetailProps & { readonly disabled: boolean }) {
  const { instance } = props;
  const [confirming, setConfirming] = useState(false);
  // "unknown" when the lookup failed: saying no role uses it could be false.
  const [roles, setRoles] = useState<ReadonlyArray<string> | "unknown" | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  // The host keeps credential removal to the Octant app on the host; an
  // endpoint that holds a key or a sign-in can't be removed from a browser.
  const computer = thisComputerName(useHostPlatform());
  const blocked = instance.driverKind !== "ollama" && !props.credentialManagementAvailable;
  const open = () => {
    setConfirming(true);
    setRoles(undefined);
    void props
      .onRolesUsing?.(String(instance.id))
      .then(setRoles)
      .catch(() => setRoles("unknown"));
  };
  const rolesLine =
    props.onRolesUsing === undefined
      ? null
      : roles === undefined
        ? "Checking which model roles use it…"
        : roles === "unknown"
          ? "Octant couldn't check which model roles use it."
          : roles.length === 0
            ? "No model role uses its models."
            : `${roles.join(", ")} ${roles.length === 1 ? "uses" : "use"} its models, and will move to the next model in the role, or to the main model.`;
  return (
    <SettingsSection title="Remove" tone="danger">
      <div className="setgroup">
        <SettingRow
          description={
            blocked
              ? `Remove it from the Octant app on ${computer}.`
              : "Signs out and deletes its settings; threads that used it keep their history."
          }
          label={`Remove ${instance.displayName}`}
          scope="host"
          settingId={`endpoint-${String(instance.id)}-remove`}
        >
          <OctantButton
            aria-label={`Remove ${instance.displayName}…`}
            disabled={props.disabled || blocked}
            onClick={open}
            ref={trigger}
            size="sm"
            type="button"
            variant="destructive"
          >
            Remove…
          </OctantButton>
        </SettingRow>
      </div>
      <OctantDialogPresence>
        {confirming ? (
          <OctantConfirmDialog
            cancelLabel="Keep endpoint"
            confirmLabel="Remove endpoint"
            destructive
            onCancel={() => setConfirming(false)}
            onConfirm={() => {
              setPending(true);
              void props.onRemove(instance.id).finally(() => {
                setPending(false);
                setConfirming(false);
              });
            }}
            pending={pending}
            restoreFocus={trigger}
            title={`Remove ${instance.displayName}?`}
          >
            {`It signs out and deletes its settings; threads that used it keep their history.${
              rolesLine === null ? "" : ` ${rolesLine}`
            }`}
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
    </SettingsSection>
  );
}

/** "just now", "4 min ago", or the date and time for anything older than an hour. */
function checkedAgo(timestamp: string): string {
  const elapsed = Date.now() - Date.parse(timestamp);
  if (!Number.isFinite(elapsed) || elapsed < 60_000) return "just now";
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)} min ago`;
  return formatProbeTimestamp(timestamp);
}
