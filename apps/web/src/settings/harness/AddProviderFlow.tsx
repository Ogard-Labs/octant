import { decodeProviderInstanceId, type ProviderInstanceId } from "@octant/contracts";
import type { SubscriptionOAuthOffer } from "@octant/contracts/host-oauth";
import { useEffect, useRef, useState } from "react";
import type { ProviderSettingsViewProps } from "../../providers/ProviderSettingsView";
import {
  AddProviderWizard,
  GENERAL_PROVIDER_TYPES,
} from "../../providers/wizard/AddProviderWizard";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantDialogPresence } from "../../ui/base/OctantDialogPresence";
import {
  AddEndpointFlow,
  type AddEndpointFlowProps,
  type AddEndpointStep,
} from "./AddEndpointFlow";
import { SIGN_IN_ENDPOINTS } from "./AddModelEndpoint";
import type { EndpointDetailFocus } from "./ModelEndpointDetail";
import type { EndpointStates } from "./useEndpointStates";

/** An endpoint to show on its own page, and where on that page to start. */
export interface EndpointOpening {
  readonly id: ProviderInstanceId;
  /** Begins its sign-in as soon as the page shows it. */
  readonly startSignIn?: boolean;
  /** The sign-in's terms were read on the choice that led here. */
  readonly consentShown?: boolean;
  readonly focus?: EndpointDetailFocus;
}

/** What adding an endpoint reads and saves beside the endpoint itself. */
export type AddEndpointLinks = Pick<
  AddEndpointFlowProps,
  "onCheckModelTools" | "roles" | "onRolesSaved" | "voice"
>;

export type AddProviderFlowProps = Omit<ProviderSettingsViewProps, "discovery" | "harness"> &
  AddEndpointLinks & {
    readonly open: boolean;
    readonly onClose: () => void;
    readonly states: EndpointStates;
    readonly onOpenEndpoint: (opening: EndpointOpening) => void;
    /** Opened from Octant Harness's own page: straight to where its models come from. */
    readonly startOn?: "endpoints";
    /**
     * Turns Octant Harness on once an endpoint is added. Given only while it is
     * off and the person chose Octant Harness among the providers, so an
     * endpoint added for its own sake leaves the switch alone.
     */
    readonly onTurnHarnessOn?: () => Promise<unknown>;
  };

/**
 * The one Add provider dialog: an account of an agent runtime, or Octant
 * Harness with an endpoint for its models. An endpoint's own steps run here,
 * because this is what knows the endpoint they add.
 */
export function AddProviderFlow(props: AddProviderFlowProps) {
  return (
    <OctantDialogPresence>
      {props.open ? <AddProviderDialog {...props} /> : null}
    </OctantDialogPresence>
  );
}

function AddProviderDialog(props: AddProviderFlowProps) {
  const { states, onClose, onProbe, onTurnHarnessOn } = props;
  const busy = props.busy || props.status !== "ready";
  const [step, setStep] = useState<AddEndpointStep>("connect");
  // The endpoint the add form made is the one the registry lists that it did
  // not list when the dialog opened, read only after the form submitted.
  const [before] = useState<ReadonlySet<string>>(
    () => new Set(states.endpoints.map((instance) => String(instance.id))),
  );
  const [submitted, setSubmitted] = useState(false);
  const added = submitted
    ? states.endpoints.find((instance) => !before.has(String(instance.id)))
    : undefined;
  // Checked once, so its result shows in the dialog.
  const settled = useRef<string>(undefined);
  useEffect(() => {
    if (added === undefined || settled.current === String(added.id)) return;
    settled.current = String(added.id);
    void onProbe(added.id, { quiet: true });
    void onTurnHarnessOn?.();
  }, [added, onProbe, onTurnHarnessOn]);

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
    if (!created) return;
    // Its own page reads the switch as it opens, so the switch is set first.
    await onTurnHarnessOn?.();
    // The dialog's choices carry the consent line under their buttons.
    props.onOpenEndpoint({ id: instanceId, startSignIn: true, consentShown: true });
  }

  // A keyed endpoint can exist even when its create reports failure, because
  // the host makes it before the key is stored; the dialog then goes on to the
  // endpoint that was made rather than inviting a duplicate.
  const afterSubmit =
    <Args extends ReadonlyArray<unknown>>(create: (...args: Args) => Promise<boolean>) =>
    async (...args: Args): Promise<boolean> => {
      try {
        return await create(...args);
      } finally {
        setSubmitted(true);
      }
    };
  const described = added === undefined ? undefined : states.describe(added);
  const flowProps: AddEndpointFlowProps = {
    ...props,
    added:
      added === undefined || described === undefined
        ? undefined
        : {
            instance: added,
            status: described.status,
            observed: described.observed,
            checking: described.checking,
          },
    busy,
    onCreateAnthropicCompatible: afterSubmit(props.onCreateAnthropicCompatible),
    onCreateAzureFoundry: afterSubmit(props.onCreateAzureFoundry),
    onCreateAmazonBedrock: afterSubmit(props.onCreateAmazonBedrock),
    onCreateOllama: afterSubmit(props.onCreateOllama),
    onCreateOpenAiCompatible: afterSubmit(props.onCreateOpenAiCompatible),
    onOpenAdded: (focus) => {
      if (added === undefined) return;
      onClose();
      props.onOpenEndpoint({ id: added.id, ...(focus === undefined ? {} : { focus }) });
    },
  };
  return (
    <AddProviderWizard
      authentication={props}
      busy={busy}
      credentialManagementAvailable={props.credentialManagementAvailable}
      discoverySnapshot={props.discoverySnapshot}
      endpoints={{
        added: added !== undefined,
        turnsHarnessOn: onTurnHarnessOn !== undefined,
        onSignIn: (offer) => {
          onClose();
          void addSignInEndpoint(offer);
        },
        renderFlow: ({ start, onStepChange, onBack, actions }) => (
          <>
            {props.message !== undefined && step === "connect" ? (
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
                setStep(next);
                onStepChange(next);
              }}
            />
          </>
        ),
      }}
      instances={props.instances}
      {...(props.message === undefined ? {} : { message: props.message })}
      observedByInstance={props.observedByInstance}
      onClose={onClose}
      onCreate={props.onCreate}
      onCreateAcpAgent={props.onCreateAcpAgent}
      onCreateClaude={props.onCreateClaude}
      onProbe={onProbe}
      probingIds={props.probingIds}
      providerTypes={GENERAL_PROVIDER_TYPES}
      {...(props.startOn === undefined ? {} : { startOn: props.startOn })}
    />
  );
}
