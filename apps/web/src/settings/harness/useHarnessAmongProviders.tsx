import type { ProviderInstanceId } from "@octant/contracts";
import { isMediaProfileDriverKind } from "@octant/domain/provider-policy";
import { useState, type ReactNode } from "react";
import { HarnessProviderRow, harnessProviderState } from "../../providers/HarnessProviderRow";
import type { ProviderListHarness } from "../../providers/ProviderSettingsList";
import type { ProviderSettingsViewProps } from "../../providers/ProviderSettingsView";
import type { ProviderProbeFailure } from "../../providers/useProviderController";
import { SettingsSkeletonRows } from "../primitives";
import { AddProviderFlow, type AddEndpointLinks, type EndpointOpening } from "./AddProviderFlow";
import type { OctantHarnessControl } from "./harnessPage";
import { useEndpointStates } from "./useEndpointStates";

export interface HarnessAmongProvidersInput {
  readonly providers: Omit<ProviderSettingsViewProps, "discovery" | "harness">;
  readonly probeFailures: ReadonlyMap<ProviderInstanceId, ProviderProbeFailure>;
  readonly links: AddEndpointLinks;
  readonly control: OctantHarnessControl;
  /** Shows the harness's page, on an endpoint's own when one is named. */
  readonly onOpenHarness: (opening?: EndpointOpening) => void;
}

/**
 * Octant Harness on a page that lists providers: its row, which counts as one
 * provider, and the Add provider dialog, where choosing it adds an endpoint
 * and turns it on.
 */
export function useHarnessAmongProviders(input: HarnessAmongProvidersInput): {
  /** Its row, while it is on or the computer keeps an endpoint. */
  readonly harness: ProviderListHarness | undefined;
  readonly onAddProvider: () => void;
  readonly addDialog: ReactNode;
} {
  const { providers, control, onOpenHarness } = input;
  const [adding, setAdding] = useState<"provider" | "endpoint">();
  const states = useEndpointStates({ ...providers, probeFailures: input.probeFailures });
  const { settings, opening } = control;
  // Where the switch isn't known the endpoints say it: a host keeps threads off
  // them while the harness is off, and one older than the switch always runs it.
  const observed = providers.presentationObservedByInstance ?? providers.observedByInstance;
  const enabled =
    settings?.enabled ??
    states.endpoints.every((instance) => observed.get(instance.id)?.threadsOff === undefined);
  const turnOn =
    settings === undefined || settings.enabled
      ? undefined
      : () => control.onChange({ enabled: true });
  const shown = settings?.enabled === true || states.endpoints.length > 0;
  const anotherIsOn = providers.instances.some(
    (instance) => instance.enabled && !isMediaProfileDriverKind(instance.driverKind),
  );
  const state = harnessProviderState(
    enabled,
    states.endpoints.map((instance) => ({ instance, ...states.describe(instance) })),
    providers.defaults.hiddenModels ?? [],
  );
  return {
    harness: shown
      ? {
          standing: state.standing,
          row: (
            <HarnessProviderRow
              // Its switch keeps its place while the settings are read.
              disabled={providers.busy || providers.status !== "ready" || opening}
              key="octant-harness"
              onAddEndpoint={() => setAdding("endpoint")}
              onEnabledChange={
                settings === undefined && !opening
                  ? undefined
                  : (next) => void control.onChange({ enabled: next })
              }
              onOpen={() => onOpenHarness()}
              state={state}
            />
          ),
        }
      : // It may be on without an endpoint, so the page can't say yet that no provider is.
        opening && !anotherIsOn
        ? {
            standing: "opening",
            row: <SettingsSkeletonRows key="octant-harness" label="Reading settings…" rows={1} />,
          }
        : undefined,
    onAddProvider: () => setAdding("provider"),
    addDialog: (
      <AddProviderFlow
        {...providers}
        {...input.links}
        onClose={() => setAdding(undefined)}
        onOpenEndpoint={onOpenHarness}
        {...(adding === "provider" && turnOn !== undefined ? { onTurnHarnessOn: turnOn } : {})}
        open={adding !== undefined}
        {...(adding === "endpoint" ? { startOn: "endpoints" as const } : {})}
        states={states}
      />
    ),
  };
}
