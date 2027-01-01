import "../styles/provider-settings.css";
import {
  decodeProviderInstanceId,
  type HiddenProviderModelRef,
  type ProviderInstanceId,
  type ProviderObservedState,
} from "@octant/contracts";
import type { SubscriptionOAuthOffer } from "@octant/contracts/host-oauth";
import {
  AMAZON_BEDROCK_CLOUD_IAM_SIGN_IN,
  isNativeHarnessDriverKind,
  modelCarriesAppManagedTools,
} from "@octant/domain";
import { MaskedIdentity } from "../privacy/MaskedIdentity";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useHostPlatform } from "../platform";
import { boundSubscriptionOffer } from "../providers/configuration/HttpConfigurationForms";
import { isModelEndpointDriverKind } from "../providers/providerSettingsPresentation";
import type { ProviderSettingsViewProps } from "../providers/ProviderSettingsView";
import type { ProviderProbeFailure } from "../providers/useProviderController";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import {
  SettingsAddRow,
  SettingsEmptyRow,
  SettingsSection,
  SettingsSkeletonRows,
} from "./primitives";
import {
  AddEndpointFlow,
  type AddEndpointFlowProps,
  type AddEndpointStep,
  type AddedEndpoint,
} from "./harness/AddEndpointFlow";
import type { VoiceLinks } from "./harness/VoiceTip";
import { SIGN_IN_ENDPOINTS } from "./harness/AddModelEndpoint";
import { AddProviderWizard, GENERAL_PROVIDER_TYPES } from "../providers/wizard/AddProviderWizard";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import {
  endpointModelCount,
  endpointSignedInAccount,
  endpointStatus,
  endpointTakesKey,
  endpointSubLine,
  type EndpointFixKind,
  type EndpointStatus,
  type ModelEndpointInstance,
} from "./harness/endpointStatus";
import { ModelEndpointDetail, type EndpointDetailFocus } from "./harness/ModelEndpointDetail";
import { ModelEndpointRow } from "./harness/ModelEndpointRow";
import { useEndpointSignIns } from "./harness/useEndpointSignIns";

export type ModelEndpointSettingsViewProps = Omit<ProviderSettingsViewProps, "discovery"> & {
  /**
   * Counts the page's Add provider presses. Each new count opens the one Add
   * provider flow, which this section hosts because it keeps the endpoint
   * that flow adds.
   */
  readonly addProviderRequest?: number;
  /**
   * Counts the page's Add endpoint presses while there is no endpoint. Given,
   * the page itself offers the first one, and this section draws nothing until
   * it has an endpoint to show.
   */
  readonly addEndpointRequest?: number;
  /** A deep link landed on Model endpoints: the first way in takes focus. */
  readonly focused?: boolean;
  /** Voice settings, so an endpoint with voice models can offer them. */
  readonly voice?: VoiceLinks;
  /** The last failed check per endpoint, as the probe command answered it. */
  readonly probeFailures?: ReadonlyMap<ProviderInstanceId, ProviderProbeFailure>;
  /** The model roles that name an endpoint's models, for the Remove confirmation. */
  readonly onRolesUsing?: (instanceId: string) => Promise<ReadonlyArray<string>>;
  /** Told when an endpoint's detail sub-page opens (with its name) or closes. */
  readonly onDetailChange?: (endpointName: string | undefined) => void;
  /** A tool check that says what stopped it, for Add endpoint's Verify tools step. */
  readonly onCheckModelTools?: NonNullable<AddEndpointFlowProps["onCheckModelTools"]>;
  /** Where Add endpoint reads and saves Octant Harness roles. */
  readonly roles?: NonNullable<AddEndpointFlowProps["roles"]>;
  /** Told after Add endpoint saved Octant Harness roles. */
  readonly onRolesSaved?: () => void;
};

interface OpenDetail {
  readonly id: ProviderInstanceId;
  readonly startSignIn: boolean;
  readonly consentShown: boolean;
  readonly focus: EndpointDetailFocus | undefined;
}

/**
 * Providers & Models › Model endpoints: the chat-model endpoints Octant calls
 * over an API itself, as rows in one card. A row says whether the endpoint works
 * and, when it doesn't, why and its one fix; everything else is on the
 * endpoint's detail sub-page. These are the same provider instances, commands,
 * and credential handling Providers & Models uses; only where Settings lists
 * them differs.
 */
export function ModelEndpointSettingsView(props: ModelEndpointSettingsViewProps): ReactNode {
  const hostPlatform = useHostPlatform();
  const [detail, setDetail] = useState<OpenDetail>();
  const [returnFocusTo, setReturnFocusTo] = useState<ProviderInstanceId>();
  const [adding, setAdding] = useState(false);
  // Each opening starts the flow again from its first step.
  const [addSequence, setAddSequence] = useState(0);
  const [addStep, setAddStep] = useState<AddEndpointStep>("connect");
  // Set once the add form has submitted; the endpoint it made, if any, is the
  // one the registry lists that it did not list when the dialog opened.
  const [addSubmitted, setAddSubmitted] = useState(false);
  const idsWhenAddOpened = useRef<ReadonlySet<string>>(new Set());
  const probedAdded = useRef<string | undefined>(undefined);
  const section = useRef<HTMLDivElement>(null);
  const endpoints = useMemo(
    () =>
      props.instances.filter((instance): instance is ModelEndpointInstance =>
        isModelEndpointDriverKind(instance.driverKind),
      ),
    [props.instances],
  );
  // An Amazon Bedrock row asks the host too: its answer comes from the
  // endpoint's stored sign-in and configuration, with no broker call. An Azure
  // AI Foundry or gateway status renews the token at the issuer, so those rows
  // name the account only once the endpoint's page has read it.
  const signInTargets = useMemo(
    () =>
      endpoints.flatMap((instance) => {
        const descriptorId =
          instance.driverKind === "amazon-bedrock"
            ? AMAZON_BEDROCK_CLOUD_IAM_SIGN_IN.descriptorId
            : signInOfferOf(instance)?.descriptor.descriptorId;
        return descriptorId === undefined
          ? []
          : [{ instanceId: String(instance.id), descriptorId }];
      }),
    [endpoints],
  );
  // A keyed endpoint nothing has checked yet, as the host's credential store
  // sees it: the host deletes the key when an address changes, and the check
  // that would say so has not run. Read again after each change settles, so a
  // key just added stops reading as missing, and after a remount.
  const [missingKeys, setMissingKeys] = useState<ReadonlySet<string>>(new Set());
  const { credentialManagementAvailable, onProviderCredentialStatus } = props;
  const unchecked = endpoints.filter(
    (instance) =>
      instance.enabled &&
      endpointTakesKey(instance) &&
      signInOfferOf(instance) === undefined &&
      props.observedByInstance.get(instance.id) === undefined,
  );
  const uncheckedIds = unchecked.map((instance) => String(instance.id)).join(" ");
  const settled = !props.busy;
  useEffect(() => {
    if (!credentialManagementAvailable || !settled || uncheckedIds === "") return undefined;
    let current = true;
    for (const id of uncheckedIds.split(" ")) {
      void onProviderCredentialStatus(decodeProviderInstanceId(id)).then(
        (status) => {
          if (!current) return;
          setMissingKeys((known) => {
            const next = new Set(known);
            if (status === "missing") next.add(id);
            else next.delete(id);
            return next;
          });
        },
        () => undefined,
      );
    }
    return () => {
      current = false;
    };
  }, [credentialManagementAvailable, onProviderCredentialStatus, settled, uncheckedIds]);
  const { signIns, record } = useEndpointSignIns(signInTargets, props.onProviderOAuth);
  const presentation = props.presentationObservedByInstance ?? props.observedByInstance;
  const hiddenModels = props.defaults.hiddenModels ?? [];
  const busy = props.busy || props.status !== "ready";

  const describe = (instance: ModelEndpointInstance) => {
    const offer = signInOfferOf(instance);
    const presentationOffer =
      offer === undefined
        ? undefined
        : {
            accountLabel: offer.accountLabel,
            action: SIGN_IN_ENDPOINTS[offer.descriptor.descriptorId]?.action ?? "Sign in",
          };
    const heldSignIn = signIns.get(String(instance.id));
    const signIn = offer === undefined ? undefined : heldSignIn;
    // The last observed facts keep a row's count while it is checked again;
    // its state reads only the authoritative observation.
    const observed: ProviderObservedState | undefined = presentation.get(instance.id);
    const failure = props.probeFailures?.get(instance.id);
    const checking =
      props.probingIds.has(instance.id) || props.updatingIds?.has(instance.id) === true;
    const status = endpointStatus({
      instance,
      keyMissing: missingKeys.has(String(instance.id)),
      observed: props.observedByInstance.get(instance.id),
      checking,
      keysHere: props.credentialManagementAvailable,
      hostPlatform,
      ...(failure === undefined ? {} : { failure }),
      ...(signIn === undefined ? {} : { signIn }),
      ...(presentationOffer === undefined ? {} : { signInOffer: presentationOffer }),
    });
    const observedForLine = props.observedByInstance.get(instance.id);
    const signedInAs = endpointSignedInAccount(
      instance,
      heldSignIn,
      presentationOffer,
      observedForLine,
    );
    const subLine =
      signedInAs === undefined ? (
        endpointSubLine(instance, heldSignIn, presentationOffer, observedForLine)
      ) : (
        <>
          Signed in as <MaskedIdentity interactive={false} kind="account" value={signedInAs} />
        </>
      );
    return { offer, presentationOffer, signIn, observed, failure, status, checking, subLine };
  };

  const openEndpoint = (
    id: ProviderInstanceId,
    options: {
      readonly startSignIn?: boolean;
      readonly consentShown?: boolean;
      readonly focus?: EndpointDetailFocus;
    } = {},
  ) => {
    setAdding(false);
    setAddSubmitted(false);
    setDetail({
      id,
      startSignIn: options.startSignIn === true,
      consentShown: options.consentShown === true,
      focus: options.focus,
    });
  };
  const closeDetail = () => {
    if (detail !== undefined) setReturnFocusTo(detail.id);
    setDetail(undefined);
  };

  const fixRow = (instance: ModelEndpointInstance, kind: EndpointFixKind) => {
    if (kind === "try-again" || kind === "check-now") {
      void props.onProbe(instance.id, { quiet: true });
    } else if (kind === "sign-in") {
      // The row shows the consent line exactly when the host says the terms
      // still need acknowledging; without it the page asks before signing in.
      const signIn = signIns.get(String(instance.id));
      openEndpoint(instance.id, {
        startSignIn: true,
        consentShown: signIn?.kind === "signed-out" && signIn.termsRequired,
      });
    } else if (kind === "sign-in-again") {
      openEndpoint(instance.id, { startSignIn: true });
    } else if (kind === "replace-key" || kind === "add-key") {
      openEndpoint(instance.id, { focus: "key" });
    } else if (kind === "edit-address") {
      openEndpoint(instance.id, { focus: "address" });
    } else {
      openEndpoint(instance.id, { focus: "model-ids" });
    }
  };

  async function addSignInEndpoint(offer: SubscriptionOAuthOffer): Promise<void> {
    const entry = SIGN_IN_ENDPOINTS[offer.descriptor.descriptorId];
    if (entry === undefined) return;
    const instanceId = decodeProviderInstanceId(crypto.randomUUID());
    // The base URL is the offer's own endpoint and there is no key: the
    // sign-in is the credential. The host refuses a sign-in, and any use of
    // its token, on an endpoint whose origin is not the offer's.
    const created = await props.onCreateOpenAiCompatible(
      entry.displayName,
      {
        kind: "openai-compatible-http",
        baseUrl: offer.allowedEndpoint,
        authentication: "bearer",
        protocol: entry.protocol,
        manualModelIds: [],
        oauthDescriptorId: offer.descriptor.descriptorId,
      },
      { value: "", clear: () => undefined },
      instanceId,
    );
    // The first-run and dialog choices carry the consent line under their buttons.
    if (created) openEndpoint(instanceId, { startSignIn: true, consentShown: true });
  }

  const openInstance =
    detail === undefined
      ? undefined
      : endpoints.find((instance) => String(instance.id) === String(detail.id));
  const { onDetailChange } = props;
  const openName = openInstance?.displayName;
  useEffect(() => {
    onDetailChange?.(openName);
  }, [onDetailChange, openName]);
  useEffect(() => () => onDetailChange?.(undefined), [onDetailChange]);

  // A removed endpoint closes its own page. One just created by a sign-in is
  // opened before the registry lists it, so only an endpoint the page has
  // already shown counts as removed.
  const shownOpen = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (openInstance !== undefined) {
      shownOpen.current = String(openInstance.id);
      return;
    }
    if (detail !== undefined && shownOpen.current === String(detail.id)) {
      shownOpen.current = undefined;
      setDetail(undefined);
    }
  }, [detail, openInstance]);

  // Back returns focus to the row the page was opened from.
  useEffect(() => {
    if (detail !== undefined || returnFocusTo === undefined) return;
    const row = section.current?.querySelector<HTMLElement>(
      `[data-endpoint-id="${String(returnFocusTo)}"]`,
    );
    (row ?? section.current?.querySelector<HTMLElement>("button"))?.focus();
    setReturnFocusTo(undefined);
  }, [detail, returnFocusTo]);

  // A deep link to Model endpoints lands on the first way to add one.
  const empty = endpoints.length === 0;
  useEffect(() => {
    if (props.focused !== true || detail !== undefined) return;
    const target = section.current?.querySelector<HTMLElement>("button:not(:disabled)");
    target?.focus();
    target?.scrollIntoView?.({ block: "center" });
  }, [props.focused, detail, empty]);

  // The endpoint the add dialog just created, checked once so its result
  // shows in the dialog.
  const addedInstance = !addSubmitted
    ? undefined
    : endpoints.find((instance) => !idsWhenAddOpened.current.has(String(instance.id)));
  const { onProbe } = props;
  useEffect(() => {
    if (addedInstance === undefined || probedAdded.current === String(addedInstance.id)) return;
    probedAdded.current = String(addedInstance.id);
    void onProbe(addedInstance.id, { quiet: true });
  }, [addedInstance, onProbe]);

  const message =
    props.message === undefined ? null : (
      <OctantAlert className="provider-settings__alert" tone="warning">
        {props.message}
      </OctantAlert>
    );

  // Add endpoint opens on the endpoint choices; the page's Add provider on the accounts.
  const [addOnEndpoints, setAddOnEndpoints] = useState(false);
  const openAdd = (onEndpoints: boolean) => {
    setAddOnEndpoints(onEndpoints);
    idsWhenAddOpened.current = new Set(endpoints.map((instance) => String(instance.id)));
    probedAdded.current = undefined;
    setAddSubmitted(false);
    setAddStep("connect");
    setAddSequence((sequence) => sequence + 1);
    setAdding(true);
  };
  // The page's Add provider asks this section to open the flow.
  const lastAddRequest = useRef(props.addProviderRequest ?? 0);
  const addRequest = props.addProviderRequest ?? 0;
  useEffect(() => {
    if (addRequest === lastAddRequest.current) return;
    lastAddRequest.current = addRequest;
    openAdd(false);
    // openAdd reads the endpoints as they stand when the request arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addRequest]);
  const lastEndpointRequest = useRef(props.addEndpointRequest ?? 0);
  const endpointRequest = props.addEndpointRequest ?? 0;
  useEffect(() => {
    if (endpointRequest === lastEndpointRequest.current) return;
    lastEndpointRequest.current = endpointRequest;
    openAdd(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpointRequest]);

  const voice =
    props.voice === undefined
      ? undefined
      : { ...props.voice, instances: props.voice.instances ?? props.instances };

  if (openInstance !== undefined && detail !== undefined) {
    const described = describe(openInstance);
    return (
      <div className="provider-settings" id="settings-model-endpoints" ref={section}>
        <div aria-live="polite" className="provider-settings__message-slot">
          {message}
        </div>
        <ModelEndpointDetail
          {...props}
          {...(voice === undefined ? {} : { voice })}
          busy={busy}
          checking={described.checking}
          failure={described.failure}
          focusOnOpen={detail.focus}
          hiddenModels={hiddenModels}
          instance={openInstance}
          key={String(openInstance.id)}
          observed={described.observed}
          onBack={closeDetail}
          onSignInState={(state) => {
            const prior = signIns.get(String(openInstance.id));
            record(String(openInstance.id), state);
            // A sign-in that just finished is checked straight away, so the
            // row says Ready without a separate check.
            if (state.kind === "signed-in" && prior?.kind !== "signed-in") {
              void props.onProbe(openInstance.id, { quiet: true });
            }
          }}
          signIn={described.signIn}
          signInOffer={described.presentationOffer}
          signInConsentShown={detail.consentShown}
          startSignIn={detail.startSignIn}
          status={described.status}
        />
      </div>
    );
  }

  // The endpoint Add endpoint made, as the page last saw it, so each step of
  // the flow reads the same state its row shows.
  const addedEndpoint = (instance: ModelEndpointInstance): AddedEndpoint => {
    const { status, observed, checking } = describe(instance);
    return { instance, status, observed, checking };
  };
  // A keyed endpoint can exist even when its create reports failure, because
  // the host makes it before the key is stored; the dialog then goes on to the
  // endpoint that was made rather than inviting a duplicate.
  const afterSubmit =
    <Args extends ReadonlyArray<unknown>>(create: (...args: Args) => Promise<boolean>) =>
    async (...args: Args): Promise<boolean> => {
      try {
        return await create(...args);
      } finally {
        setAddSubmitted(true);
      }
    };
  const closeAdd = () => {
    setAdding(false);
    setAddSubmitted(false);
  };
  const flowProps: AddEndpointFlowProps = {
    ...props,
    ...(voice === undefined ? {} : { voice }),
    added: addedInstance === undefined ? undefined : addedEndpoint(addedInstance),
    busy,
    onClose: closeAdd,
    onCreateAnthropicCompatible: afterSubmit(props.onCreateAnthropicCompatible),
    onCreateAzureFoundry: afterSubmit(props.onCreateAzureFoundry),
    onCreateAmazonBedrock: afterSubmit(props.onCreateAmazonBedrock),
    onCreateOllama: afterSubmit(props.onCreateOllama),
    onCreateOpenAiCompatible: afterSubmit(props.onCreateOpenAiCompatible),
    onOpenAdded: (focus) => {
      if (addedInstance !== undefined) {
        openEndpoint(addedInstance.id, focus === undefined ? {} : { focus });
      }
    },
  };
  // Add provider: accounts, API providers and custom endpoints in one flow.
  // An API provider's steps run here, where the endpoint they add is known.
  const addDialog = (
    <OctantDialogPresence>
      {adding ? (
        <AddProviderWizard
          authentication={props}
          busy={busy}
          credentialManagementAvailable={props.credentialManagementAvailable}
          discoverySnapshot={props.discoverySnapshot}
          endpoints={{
            added: addedInstance !== undefined,
            onSignIn: (offer) => {
              closeAdd();
              void addSignInEndpoint(offer);
            },
            renderFlow: ({ start, onStepChange, onBack, actions }) => (
              <>
                {props.message !== undefined && addStep === "connect" ? (
                  <OctantAlert className="provider-settings__alert" tone="warning">
                    {props.message}
                  </OctantAlert>
                ) : null}
                <AddEndpointFlow
                  {...flowProps}
                  embedded={{ onBack, actions }}
                  {...("preset" in start
                    ? { initialPreset: start.preset }
                    : { initialKind: start.kind })}
                  onStepChange={(next) => {
                    setAddStep(next);
                    onStepChange(next);
                  }}
                />
              </>
            ),
          }}
          instances={props.instances}
          key={addSequence}
          {...(props.message === undefined ? {} : { message: props.message })}
          observedByInstance={props.observedByInstance}
          onClose={closeAdd}
          onCreate={props.onCreate}
          onCreateAcpAgent={props.onCreateAcpAgent}
          onCreateClaude={props.onCreateClaude}
          onProbe={props.onProbe}
          probingIds={props.probingIds}
          providerTypes={GENERAL_PROVIDER_TYPES}
          {...(addOnEndpoints ? { startOn: "endpoints" as const } : {})}
        />
      ) : null}
    </OctantDialogPresence>
  );

  // The page offers the first endpoint itself. The dialog keeps its place in
  // the tree, so the endpoint it adds does not close it on its next step.
  if (empty && props.addEndpointRequest !== undefined) {
    return (
      <div className="provider-settings" id="settings-model-endpoints" ref={section}>
        <div className="provider-settings__message-slot" />
        {null}
        {addDialog}
      </div>
    );
  }
  if (empty) {
    if (props.status === "loading") {
      return (
        <div className="provider-settings" id="settings-model-endpoints" ref={section}>
          <SettingsSection title="Model endpoints">
            <SettingsSkeletonRows label="Loading model endpoints" />
          </SettingsSection>
        </div>
      );
    }
    if (props.status !== "ready") {
      return (
        <div className="provider-settings" id="settings-model-endpoints" ref={section}>
          <SettingsSection title="Model endpoints">
            <OctantAlert tone="warning">
              {props.message ??
                "Model endpoints are unavailable while disconnected from this computer."}
            </OctantAlert>
          </SettingsSection>
        </div>
      );
    }
    return (
      <div className="provider-settings" id="settings-model-endpoints" ref={section}>
        <div aria-live="polite" className="provider-settings__message-slot">
          {message}
        </div>
        <SettingsSection title="Model endpoints">
          <SettingsEmptyRow
            action={
              <OctantButton
                disabled={busy}
                onClick={() => openAdd(true)}
                size="sm"
                type="button"
                variant="secondary"
              >
                Add endpoint
              </OctantButton>
            }
          >
            None added. Octant's own agent needs one: an API provider, or a service you run.
          </SettingsEmptyRow>
        </SettingsSection>
        {addDialog}
      </div>
    );
  }

  const rows = endpoints.map((instance) => ({ instance, ...describe(instance) }));
  return (
    <div className="provider-settings" id="settings-model-endpoints" ref={section}>
      <div aria-live="polite" className="provider-settings__message-slot">
        {message}
      </div>
      <SettingsSection
        description={
          <>
            Their models show under Octant in the model picker.{" "}
            <span aria-label="Endpoint summary" className="endpoint-list__summary" role="status">
              {summarize(rows.map((row) => row.status))}
            </span>
          </>
        }
        title="Model endpoints"
      >
        <ul aria-label="Model endpoints" className="setgroup endpoint-list">
          {rows.map((row) => (
            <ModelEndpointRow
              disabled={busy}
              instance={row.instance}
              key={String(row.instance.id)}
              {...rowMeta(row.status, row.instance, row.observed, hiddenModels)}
              onFix={(kind) => fixRow(row.instance, kind)}
              onOpen={() => openEndpoint(row.instance.id)}
              {...(row.status.tone === "ready" &&
              noShownModelCarriesTools(row.instance, row.observed, hiddenModels)
                ? { onVerifyTools: () => openEndpoint(row.instance.id, { focus: "verify-tools" }) }
                : {})}
              {...(row.offer !== undefined &&
              row.signIn?.kind === "signed-out" &&
              row.signIn.termsRequired
                ? { signInTerms: row.offer.termsSummary }
                : {})}
              status={row.status}
              subLine={row.subLine}
            />
          ))}
        </ul>
        <SettingsAddRow>
          <OctantButton
            disabled={busy}
            onClick={() => openAdd(true)}
            size="sm"
            type="button"
            variant="secondary"
          >
            Add endpoint
          </OctantButton>
        </SettingsAddRow>
      </SettingsSection>
      {addDialog}
    </div>
  );
}

function rowMeta(
  status: EndpointStatus,
  instance: ModelEndpointInstance,
  observed: ProviderObservedState | undefined,
  hiddenModels: ReadonlyArray<HiddenProviderModelRef>,
): { readonly meta?: string } {
  if (status.tone === "off") return { meta: "kept, not offered" };
  if (status.tone === "failed") return {};
  const meta = endpointModelCount(instance, observed, hiddenModels);
  return meta === undefined ? {} : { meta };
}

/**
 * Whether the row says Chat only: the endpoint's driver can prove a tool turn,
 * it lists models, and none it shows has been seen calling a tool.
 */
function noShownModelCarriesTools(
  instance: ModelEndpointInstance,
  observed: ProviderObservedState | undefined,
  hiddenModels: ReadonlyArray<HiddenProviderModelRef>,
): boolean {
  if (observed === undefined || !isNativeHarnessDriverKind(instance.driverKind)) return false;
  const hidden = new Set(
    hiddenModels
      .filter((ref) => String(ref.providerInstanceId) === String(instance.id))
      .map((ref) => String(ref.modelId)),
  );
  const shown = observed.models.filter((model) => !hidden.has(String(model.id)));
  return (
    shown.length > 0 && shown.every((model) => !modelCarriesAppManagedTools(observed, model.id))
  );
}

function signInOfferOf(instance: ModelEndpointInstance): SubscriptionOAuthOffer | undefined {
  if (instance.driverKind !== "openai-compatible" && instance.driverKind !== "anthropic-compatible")
    return undefined;
  return boundSubscriptionOffer(instance);
}

/** "2 ready · 1 needs you · 1 off", leaving out what is zero. */
function summarize(statuses: ReadonlyArray<EndpointStatus>): string {
  let ready = 0;
  let needsYou = 0;
  let off = 0;
  for (const status of statuses) {
    if (status.tone === "ready") ready += 1;
    else if (status.tone === "off") off += 1;
    else if (status.tone !== "checking") needsYou += 1;
  }
  return [
    ready === 0 ? undefined : `${ready} ready`,
    needsYou === 0 ? undefined : `${needsYou} ${needsYou === 1 ? "needs" : "need"} you`,
    off === 0 ? undefined : `${off} off`,
  ]
    .filter((part): part is string => part !== undefined)
    .join(" · ");
}
