import {
  decodeProviderInstanceId,
  type ProviderInstanceId,
  type ProviderObservedState,
} from "@octant/contracts";
import type { SubscriptionOAuthOffer } from "@octant/contracts/host-oauth";
import { AMAZON_BEDROCK_CLOUD_IAM_SIGN_IN } from "@octant/domain";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useHostPlatform } from "../../platform";
import { MaskedIdentity } from "../../privacy/MaskedIdentity";
import { boundSubscriptionOffer } from "../../providers/configuration/HttpConfigurationForms";
import type { ProviderOAuthSignInState } from "../../providers/ProviderOAuthSignIn";
import type { ProviderSettingsViewProps } from "../../providers/ProviderSettingsView";
import type { ProviderProbeFailure } from "../../providers/useProviderController";
import { SIGN_IN_ENDPOINTS } from "./AddModelEndpoint";
import {
  endpointSignedInAccount,
  endpointStatus,
  endpointSubLine,
  endpointTakesKey,
  isModelEndpoint,
  type EndpointSignIn,
  type EndpointStatus,
  type ModelEndpointInstance,
} from "./endpointStatus";
import { useEndpointSignIns } from "./useEndpointSignIns";

export type EndpointStatesInput = Pick<
  ProviderSettingsViewProps,
  | "instances"
  | "busy"
  | "observedByInstance"
  | "presentationObservedByInstance"
  | "probingIds"
  | "updatingIds"
  | "credentialManagementAvailable"
  | "onProviderCredentialStatus"
  | "onProviderOAuth"
> & {
  /** The last failed check per endpoint, as the probe command answered it. */
  readonly probeFailures?: ReadonlyMap<ProviderInstanceId, ProviderProbeFailure>;
};

/** One endpoint as every surface that lists it says it is. */
export interface EndpointDescription {
  readonly offer: SubscriptionOAuthOffer | undefined;
  readonly presentationOffer:
    | { readonly accountLabel: string; readonly action: string }
    | undefined;
  readonly signIn: EndpointSignIn | undefined;
  /** The last observed facts, kept while a check runs; presentation only. */
  readonly observed: ProviderObservedState | undefined;
  readonly failure: ProviderProbeFailure | undefined;
  readonly status: EndpointStatus;
  readonly checking: boolean;
  readonly subLine: ReactNode;
}

export interface EndpointStates {
  readonly endpoints: ReadonlyArray<ModelEndpointInstance>;
  readonly describe: (instance: ModelEndpointInstance) => EndpointDescription;
  /** What the host last said about each endpoint's sign-in, by instance id. */
  readonly signIns: ReadonlyMap<string, EndpointSignIn>;
  readonly recordSignIn: (instanceId: string, state: ProviderOAuthSignInState) => void;
}

export function signInOfferOf(instance: ModelEndpointInstance): SubscriptionOAuthOffer | undefined {
  if (instance.driverKind !== "openai-compatible" && instance.driverKind !== "anthropic-compatible")
    return undefined;
  return boundSubscriptionOffer(instance);
}

/** Whether the endpoint runs on a plan the person pays for, where no request is billed by the token. */
export function runsOnPlan(instance: ModelEndpointInstance): boolean {
  const offer = signInOfferOf(instance);
  return offer !== undefined && SIGN_IN_ENDPOINTS[offer.descriptor.descriptorId]?.plan === true;
}

/**
 * Which endpoints there are and the state each is in, read once for a page:
 * the endpoint rows, the dialog that adds one and Octant Harness's own row say
 * the same thing about the same endpoint.
 */
export function useEndpointStates(input: EndpointStatesInput): EndpointStates {
  const hostPlatform = useHostPlatform();
  const { instances, credentialManagementAvailable, onProviderCredentialStatus } = input;
  const endpoints = useMemo(() => instances.filter(isModelEndpoint), [instances]);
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
  const uncheckedIds = endpoints
    .filter(
      (instance) =>
        instance.enabled &&
        endpointTakesKey(instance) &&
        signInOfferOf(instance) === undefined &&
        input.observedByInstance.get(instance.id) === undefined,
    )
    .map((instance) => String(instance.id))
    .join(" ");
  const settled = !input.busy;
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
  const { signIns, record } = useEndpointSignIns(signInTargets, input.onProviderOAuth);
  const presentation = input.presentationObservedByInstance ?? input.observedByInstance;

  const describe = (instance: ModelEndpointInstance): EndpointDescription => {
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
    const observed = presentation.get(instance.id);
    const authoritative = input.observedByInstance.get(instance.id);
    const failure = input.probeFailures?.get(instance.id);
    const checking =
      input.probingIds.has(instance.id) || input.updatingIds?.has(instance.id) === true;
    const status = endpointStatus({
      instance,
      keyMissing: missingKeys.has(String(instance.id)),
      observed: authoritative,
      checking,
      keysHere: credentialManagementAvailable,
      hostPlatform,
      ...(failure === undefined ? {} : { failure }),
      ...(signIn === undefined ? {} : { signIn }),
      ...(presentationOffer === undefined ? {} : { signInOffer: presentationOffer }),
    });
    const signedInAs = endpointSignedInAccount(
      instance,
      heldSignIn,
      presentationOffer,
      authoritative,
    );
    const subLine =
      signedInAs === undefined ? (
        endpointSubLine(instance, heldSignIn, presentationOffer, authoritative)
      ) : (
        <>
          Signed in as <MaskedIdentity interactive={false} kind="account" value={signedInAs} />
        </>
      );
    return { offer, presentationOffer, signIn, observed, failure, status, checking, subLine };
  };
  return { endpoints, describe, signIns, recordSignIn: record };
}

/** "2 ready · 1 needs you · 1 off", leaving out what is zero. */
export function summarizeEndpoints(statuses: ReadonlyArray<EndpointStatus>): string {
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
