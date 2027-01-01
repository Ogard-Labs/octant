import type { ProviderInstanceId } from "@octant/contracts";
import { useState, type ReactNode } from "react";
import { HarnessProviderRow, harnessProviderState } from "../../providers/HarnessProviderRow";
import type { ProviderListHarness } from "../../providers/ProviderSettingsList";
import type { ProviderSettingsViewProps } from "../../providers/ProviderSettingsView";
import type { ProviderProbeFailure } from "../../providers/useProviderController";
import { AddProviderFlow, type AddEndpointLinks, type EndpointOpening } from "./AddProviderFlow";
import type { OctantHarnessControl } from "./harnessPage";
import { useEndpointStates } from "./useEndpointStates";

export interface HarnessAmongProvidersInput {
  readonly providers: Omit<ProviderSettingsViewProps, "discovery" | "harness">;
  readonly probeFailures: ReadonlyMap<ProviderInstanceId, ProviderProbeFailure>;
  readonly links: AddEndpointLinks;
  /** Undefined until the computer's settings are read. */
  readonly control: OctantHarnessControl | undefined;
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
  const settings = control?.settings;
  // A host older than the switch always runs it, and says so by its endpoints.
  const enabled = settings?.enabled ?? true;
  const turnOn =
    control === undefined || settings === undefined || settings.enabled
      ? undefined
      : () => control.onChange({ ...settings, enabled: true });
  const shown =
    control !== undefined && ((settings?.enabled ?? false) || states.endpoints.length > 0);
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
              disabled={providers.busy || providers.status !== "ready" || control.busy}
              key="octant-harness"
              onAddEndpoint={() => setAdding("endpoint")}
              onEnabledChange={
                settings === undefined
                  ? undefined
                  : (next) => control.onChange({ ...settings, enabled: next })
              }
              onOpen={() => onOpenHarness()}
              state={state}
            />
          ),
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
