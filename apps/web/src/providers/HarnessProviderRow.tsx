import type {
  HiddenProviderModelRef,
  ProviderInstanceId,
  ProviderObservedState,
} from "@octant/contracts";
import type { EndpointStatus, ModelEndpointInstance } from "../settings/harness/endpointStatus";
import { SettingsStateWord, type SettingsStateTone } from "../settings/primitives";
import { OctantBadge } from "../ui/base/OctantBadge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { ChevronRight } from "../ui/icons";
import { ProviderGlyph } from "./ProviderGlyph";

/** What the providers list counts Octant Harness as, and what its row says. */
export interface HarnessProviderState {
  readonly standing: "ready" | "needs-setup" | "off";
  readonly tone: SettingsStateTone;
  readonly word: string;
  /** "3 endpoints, 1 needs you"; nothing while there is none. */
  readonly endpoints: string | undefined;
  /** "74 models": what its endpoints offer in the model picker. */
  readonly models: string | undefined;
  /** The one thing it lacks is an endpoint. */
  readonly wantsEndpoint: boolean;
}

export interface HarnessEndpointState {
  readonly instance: ModelEndpointInstance;
  readonly observed: ProviderObservedState | undefined;
  readonly status: EndpointStatus;
}

/**
 * Octant Harness as one provider, read from its endpoints: it is ready as soon
 * as one of them answers, and it says how many of them do not.
 */
export function harnessProviderState(
  enabled: boolean,
  endpoints: ReadonlyArray<HarnessEndpointState>,
  hiddenModels: ReadonlyArray<HiddenProviderModelRef>,
): HarnessProviderState {
  const inUse = endpoints.filter(({ instance }) => instance.enabled);
  const waiting = inUse.filter(
    ({ status }) => status.tone === "needs-you" || status.tone === "failed",
  ).length;
  const hidden = new Set(
    hiddenModels.map((ref) => modelKey(ref.providerInstanceId, String(ref.modelId))),
  );
  const offered = inUse.reduce(
    (sum, { instance, observed }) =>
      sum +
      (observed?.models ?? []).filter(
        (model) => !hidden.has(modelKey(instance.id, String(model.id))),
      ).length,
    0,
  );
  const facts = {
    endpoints:
      endpoints.length === 0
        ? undefined
        : `${counted(endpoints.length, "endpoint")}${
            enabled && waiting > 0 ? `, ${waiting} ${waiting === 1 ? "needs" : "need"} you` : ""
          }`,
    models: offered === 0 ? undefined : counted(offered, "model"),
    wantsEndpoint: enabled && endpoints.length === 0,
  };
  if (!enabled) return { standing: "off", tone: "off", word: "Off", ...facts };
  if (inUse.some(({ status }) => status.tone === "ready")) {
    return { standing: "ready", tone: "ok", word: "Ready", ...facts };
  }
  const waits = { standing: "needs-setup", ...facts } as const;
  if (endpoints.length === 0) return { ...waits, tone: "attention", word: "Needs an endpoint" };
  if (inUse.length === 0) return { ...waits, tone: "attention", word: "Its endpoints are off" };
  if (waiting > 0) return { ...waits, tone: "attention", word: "Needs you" };
  return inUse.some(({ status }) => status.tone === "checking")
    ? { ...waits, tone: "running", word: "Checking" }
    : { ...waits, tone: "off", word: "Not checked" };
}

function modelKey(instanceId: ProviderInstanceId, modelId: string): string {
  return `${String(instanceId)} ${modelId}`;
}

function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/**
 * Octant Harness among the providers: the same row as an account's, with a way
 * to its own page where an account has its details, because it has more to set
 * than an account does.
 */
export function HarnessProviderRow(props: {
  readonly state: HarnessProviderState;
  readonly disabled: boolean;
  /** Undefined on a host older than its switch, where it is always on. */
  readonly onEnabledChange: ((enabled: boolean) => void) | undefined;
  readonly onOpen: () => void;
  readonly onAddEndpoint: () => void;
}) {
  const { state } = props;
  const enabled = state.standing !== "off";
  return (
    <article
      aria-label="Octant Harness"
      className="provrow"
      data-enabled={enabled ? "true" : "false"}
      data-reordering="false"
    >
      <span className="icon-mark">
        <ProviderGlyph displayName="Octant Harness" driverKind="octant-harness" size={20} />
      </span>
      <span className="prov-main">
        <span className="prov-name oct-row-label">
          Octant Harness <OctantBadge variant="secondary">Experimental</OctantBadge>
        </span>
        <span className="prov-observation">
          <span className="prov-status">
            <SettingsStateWord tone={state.tone}>{state.word}</SettingsStateWord>
          </span>
          {[state.endpoints, state.models].map((fact) =>
            fact === undefined ? null : (
              <span className="prov-models oct-meta" key={fact}>
                {fact}
              </span>
            ),
          )}
        </span>
      </span>
      <span className="prov-actions">
        {state.wantsEndpoint ? (
          <OctantButton
            aria-haspopup="dialog"
            className="window-no-drag"
            disabled={props.disabled}
            onClick={props.onAddEndpoint}
            size="sm"
            type="button"
            variant="secondary"
          >
            Add endpoint
          </OctantButton>
        ) : null}
        <OctantButton
          aria-label="Open Octant Harness settings"
          className="prov-details-trigger window-no-drag"
          onClick={props.onOpen}
          size="icon"
          type="button"
          variant="ghost"
        >
          <ChevronRight aria-hidden="true" size={16} />
        </OctantButton>
        {props.onEnabledChange === undefined ? null : (
          <OctantSwitch
            checked={enabled}
            disabled={props.disabled}
            label="Enable Octant Harness"
            onCheckedChange={props.onEnabledChange}
          />
        )}
      </span>
    </article>
  );
}
