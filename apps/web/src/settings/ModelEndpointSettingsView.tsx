import "../styles/provider-settings.css";
import type {
  HiddenProviderModelRef,
  ProviderInstanceId,
  ProviderObservedState,
} from "@octant/contracts";
import { isNativeHarnessDriverKind, modelCarriesAppManagedTools } from "@octant/domain";
import { useEffect, useRef, useState, type ReactNode } from "react";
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
  AddProviderFlow,
  type AddEndpointLinks,
  type EndpointOpening,
} from "./harness/AddProviderFlow";
import {
  endpointModelCount,
  type EndpointFixKind,
  type EndpointStatus,
  type ModelEndpointInstance,
} from "./harness/endpointStatus";
import { ModelEndpointDetail } from "./harness/ModelEndpointDetail";
import { ModelEndpointRow } from "./harness/ModelEndpointRow";
import { summarizeEndpoints, useEndpointStates } from "./harness/useEndpointStates";

export type ModelEndpointSettingsViewProps = Omit<
  ProviderSettingsViewProps,
  "discovery" | "harness"
> &
  AddEndpointLinks & {
    /** A deep link landed on the endpoints: the first way in takes focus. */
    readonly focused?: boolean;
    /** The last failed check per endpoint, as the probe command answered it. */
    readonly probeFailures?: ReadonlyMap<ProviderInstanceId, ProviderProbeFailure>;
    /** The model roles that name an endpoint's models, for the Remove confirmation. */
    readonly onRolesUsing?: (instanceId: string) => Promise<ReadonlyArray<string>>;
    /** Told when an endpoint's detail sub-page opens (with its name) or closes. */
    readonly onDetailChange?: (endpointName: string | undefined) => void;
    /** An endpoint another page added, shown on its own page from the start. */
    readonly opening?: EndpointOpening;
  };

/**
 * Octant Harness › Endpoints: the chat-model endpoints Octant calls over an API
 * itself, as rows in one card. A row says whether the endpoint works and, when
 * it doesn't, why and its one fix; everything else is on the endpoint's detail
 * sub-page. These are the same provider instances, commands, and credential
 * handling Providers & Models uses; only where Settings lists them differs.
 */
export function ModelEndpointSettingsView(props: ModelEndpointSettingsViewProps): ReactNode {
  const [detail, setDetail] = useState(props.opening);
  // The page can be up already, kept for text nobody saved, when another page
  // names an endpoint to show.
  const [opening, setOpening] = useState(props.opening);
  if (props.opening !== opening) {
    setOpening(props.opening);
    if (props.opening !== undefined) setDetail(props.opening);
  }
  const [returnFocusTo, setReturnFocusTo] = useState<ProviderInstanceId>();
  const [adding, setAdding] = useState(false);
  const section = useRef<HTMLDivElement>(null);
  const states = useEndpointStates(props);
  const { endpoints, signIns } = states;
  const hiddenModels = props.defaults.hiddenModels ?? [];
  const busy = props.busy || props.status !== "ready";

  const closeDetail = () => {
    if (detail !== undefined) setReturnFocusTo(detail.id);
    setDetail(undefined);
  };

  const fixRow = (instance: ModelEndpointInstance, kind: EndpointFixKind) => {
    const { id } = instance;
    if (kind === "try-again" || kind === "check-now") {
      void props.onProbe(id, { quiet: true });
    } else if (kind === "sign-in") {
      // The row shows the consent line exactly when the host says the terms
      // still need acknowledging; without it the page asks before signing in.
      const signIn = signIns.get(String(id));
      setDetail({
        id,
        startSignIn: true,
        consentShown: signIn?.kind === "signed-out" && signIn.termsRequired,
      });
    } else if (kind === "sign-in-again") {
      setDetail({ id, startSignIn: true });
    } else if (kind === "replace-key" || kind === "add-key") {
      setDetail({ id, focus: "key" });
    } else if (kind === "edit-address") {
      setDetail({ id, focus: "address" });
    } else {
      setDetail({ id, focus: "model-ids" });
    }
  };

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

  // A deep link to the endpoints lands on the first way to add one.
  const empty = endpoints.length === 0;
  useEffect(() => {
    if (props.focused !== true || detail !== undefined) return;
    const target = section.current?.querySelector<HTMLElement>("button:not(:disabled)");
    target?.focus();
    target?.scrollIntoView?.({ block: "center" });
  }, [props.focused, detail, empty]);

  const message =
    props.message === undefined ? null : (
      <OctantAlert className="provider-settings__alert" tone="warning">
        {props.message}
      </OctantAlert>
    );

  if (openInstance !== undefined && detail !== undefined) {
    const described = states.describe(openInstance);
    return (
      <div className="provider-settings" id="settings-model-endpoints" ref={section}>
        <div aria-live="polite" className="provider-settings__message-slot">
          {message}
        </div>
        <ModelEndpointDetail
          {...props}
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
            states.recordSignIn(String(openInstance.id), state);
            // A sign-in that just finished is checked straight away, so the
            // row says Ready without a separate check.
            if (state.kind === "signed-in" && prior?.kind !== "signed-in") {
              void props.onProbe(openInstance.id, { quiet: true });
            }
          }}
          signIn={described.signIn}
          signInOffer={described.presentationOffer}
          signInConsentShown={detail.consentShown === true}
          startSignIn={detail.startSignIn === true}
          status={described.status}
        />
      </div>
    );
  }

  const addEndpoint = (
    <OctantButton
      aria-haspopup="dialog"
      disabled={busy}
      onClick={() => setAdding(true)}
      size="sm"
      type="button"
      variant="secondary"
    >
      Add endpoint
    </OctantButton>
  );
  const addDialog = (
    <AddProviderFlow
      {...props}
      onClose={() => setAdding(false)}
      onOpenEndpoint={setDetail}
      open={adding}
      startOn="endpoints"
      states={states}
    />
  );
  if (empty && props.status !== "ready") {
    return (
      <div className="provider-settings" id="settings-model-endpoints" ref={section}>
        <SettingsSection title="Endpoints">
          {props.status === "loading" ? (
            <SettingsSkeletonRows label="Loading endpoints" />
          ) : (
            <OctantAlert tone="warning">
              {props.message ?? "Endpoints are unavailable while disconnected from this computer."}
            </OctantAlert>
          )}
        </SettingsSection>
      </div>
    );
  }
  const rows = endpoints.map((instance) => ({ instance, ...states.describe(instance) }));
  // One tree for the first endpoint and the next, so the dialog that adds it
  // keeps its place while the list around it changes.
  return (
    <div className="provider-settings" id="settings-model-endpoints" ref={section}>
      <div aria-live="polite" className="provider-settings__message-slot">
        {message}
      </div>
      <SettingsSection
        {...(empty
          ? {}
          : {
              description: (
                <>
                  Where Octant Harness's models come from.{" "}
                  <span
                    aria-label="Endpoint summary"
                    className="endpoint-list__summary"
                    role="status"
                  >
                    {summarizeEndpoints(rows.map((row) => row.status))}
                  </span>
                </>
              ),
            })}
        title="Endpoints"
      >
        {empty ? (
          <SettingsEmptyRow action={addEndpoint}>
            None added. Octant Harness needs one: an API provider, or a service you run.
          </SettingsEmptyRow>
        ) : (
          <>
            <ul aria-label="Endpoints" className="setgroup endpoint-list">
              {rows.map((row) => (
                <ModelEndpointRow
                  disabled={busy}
                  instance={row.instance}
                  key={String(row.instance.id)}
                  {...rowMeta(row.status, row.instance, row.observed, hiddenModels)}
                  onFix={(kind) => fixRow(row.instance, kind)}
                  onOpen={() => setDetail({ id: row.instance.id })}
                  {...(row.status.tone === "ready" &&
                  noShownModelCarriesTools(row.instance, row.observed, hiddenModels)
                    ? {
                        onVerifyTools: () =>
                          setDetail({ id: row.instance.id, focus: "verify-tools" }),
                      }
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
            <SettingsAddRow>{addEndpoint}</SettingsAddRow>
          </>
        )}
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
