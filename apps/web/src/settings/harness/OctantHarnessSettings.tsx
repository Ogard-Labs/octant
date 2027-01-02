import type { BlockedToolsClient } from "@octant/client-runtime/blocked-tools-client";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import type { OctantInstructionsClient } from "@octant/client-runtime/octant-instructions-client";
import { LOCAL_HOST_ID, type SettingsSettingId } from "@octant/contracts";
import { useCallback, useState } from "react";
import { modelRolePickerGroups, modelRoleProviderOptions } from "../../harness/modelRoleOptions";
import {
  NativeHarnessRoutingPanel,
  nativeHarnessSlotsUsing,
} from "../../harness/NativeHarnessRoutingPanel";
import type { ProviderController } from "../../providers/useProviderController";
import {
  ModelEndpointSettingsView,
  type ModelEndpointSettingsViewProps,
} from "../ModelEndpointSettingsView";
import {
  SettingAnchor,
  SettingsEmptyRow,
  SettingsSection,
  SettingsSkeletonRows,
} from "../primitives";
import { settingId } from "../registry";
import type { AddEndpointLinks, EndpointOpening } from "./AddProviderFlow";
import { EndpointModels } from "./EndpointModels";
import { isModelEndpoint } from "./endpointStatus";
import { HarnessInstructions } from "./HarnessInstructions";
import { HarnessLimits } from "./HarnessLimits";
import { HarnessSwitchRow } from "./HarnessSwitchRow";
import { HarnessTools } from "./HarnessTools";
import type { OctantHarnessControl } from "./harnessPage";
import { useHarnessChanges } from "./useHarnessChanges";

export interface OctantHarnessSettingsProps {
  readonly focusedSetting: SettingsSettingId | undefined;
  readonly harness: OctantHarnessControl;
  readonly providerController: ProviderController;
  /** What the endpoint list needs beside the registry: keys, sign-ins and where a voice model goes. */
  readonly endpoints: Omit<
    ModelEndpointSettingsViewProps,
    "focused" | "onDetailChange" | "opening" | "onRolesUsing" | keyof AddEndpointLinks
  > &
    Pick<AddEndpointLinks, "voice">;
  /** The model roles' record, which holds the Advisor. */
  readonly routingClient: NativeHarnessClient | undefined;
  readonly instructionsClient: OctantInstructionsClient | undefined;
  /** Undefined where its tools are switched on the computer itself. */
  readonly blockedToolsClient: BlockedToolsClient | undefined;
  /** An endpoint another page added or named, shown on its own page from the start. */
  readonly opening?: EndpointOpening | undefined;
  /** Told when an endpoint's own page stands in front (with its name) or closes. */
  readonly onEndpointOpenChange: (endpointName: string | undefined) => void;
}

/**
 * Models › Octant Harness: everything that is the harness's own, in the order a
 * person sets it up. Whether it is used at all, where its models come from,
 * which of them are offered, who advises it, what it is told, what it may use
 * and how long it waits. An endpoint's own page stands alone while it is open.
 */
export function OctantHarnessSettings(props: OctantHarnessSettingsProps) {
  const { focusedSetting, harness, providerController, routingClient, onEndpointOpenChange } =
    props;
  const { settings } = harness;
  const { change, problemAt } = useHarnessChanges(harness);
  const [endpointOpen, setEndpointOpen] = useState(false);
  // Adding an endpoint can give it a role; the Advisor then reads the roles
  // again rather than keep a record whose version the host has moved past.
  const [rolesRevision, setRolesRevision] = useState(0);
  const noteEndpoint = useCallback(
    (name: string | undefined) => {
      setEndpointOpen(name !== undefined);
      onEndpointOpenChange(name);
    },
    [onEndpointOpenChange],
  );
  const focused = (id: string) => focusedSetting === settingId(id);
  // A host older than the switch keeps no price and none of what came with it.
  const { onModelPriceChange: changePrice, ...withoutPrice } = props.endpoints;
  const onModelPriceChange = settings === undefined ? undefined : changePrice;
  const endpoints = onModelPriceChange === undefined ? withoutPrice : props.endpoints;
  const presentation = endpoints.presentationObservedByInstance ?? endpoints.observedByInstance;
  const known = endpoints.instances.filter(isModelEndpoint);
  const inUse = known.filter(({ enabled }) => enabled);
  return (
    <>
      {settings === undefined ? null : (
        <div className="settings-section-stack" hidden={endpointOpen}>
          <SettingsSection title="Octant Harness" titleHidden>
            <div className="setgroup">
              <HarnessSwitchRow
                focused={focused("octant-harness-enabled")}
                onChange={change}
                place="own-page"
                problem={problemAt("enabled")}
                settings={settings}
              />
            </div>
          </SettingsSection>
        </div>
      )}
      <ModelEndpointSettingsView
        {...endpoints}
        focused={focused("model-endpoints")}
        onCheckModelTools={providerController.checkModelTools}
        onDetailChange={noteEndpoint}
        {...(props.opening === undefined ? {} : { opening: props.opening })}
        probeFailures={providerController.probeFailures}
        {...(routingClient === undefined
          ? {}
          : {
              onRolesSaved: () => setRolesRevision((revision) => revision + 1),
              onRolesUsing: async (instanceId) =>
                nativeHarnessSlotsUsing((await routingClient.routing()).configuration, instanceId),
              roles: { client: routingClient, hostId: LOCAL_HOST_ID },
            })}
      />
      <div className="settings-section-stack" hidden={endpointOpen}>
        <SettingsSection
          description={
            <>
              {settings?.enabled === false
                ? "The model picker offers these once Octant Harness is on. "
                : null}
              {onModelPriceChange === undefined
                ? "A model's name opens its context window."
                : "A model's name opens its context window and price."}
            </>
          }
          title="Models"
        >
          <SettingAnchor
            className="setgroup endpoint-models"
            focused={focused("harness-models")}
            settingId="harness-models"
          >
            {inUse.length === 0 ? (
              known.length === 0 && endpoints.status === "loading" ? (
                <SettingsSkeletonRows label="Loading models" />
              ) : (
                <SettingsEmptyRow>
                  {known.length > 0
                    ? "Every endpoint is off. Turn one on to list its models."
                    : endpoints.status === "ready"
                      ? "No models yet. They come with the endpoints you add."
                      : "No models to show while disconnected."}
                </SettingsEmptyRow>
              )
            ) : (
              <EndpointModels
                endpoints={inUse.map((instance) => ({
                  instance,
                  observed: presentation.get(instance.id),
                  disabled:
                    endpoints.probingIds.has(instance.id) ||
                    endpoints.updatingIds?.has(instance.id) === true,
                }))}
                folded
                hiddenModels={endpoints.defaults.hiddenModels ?? []}
                onHiddenModelsChange={endpoints.onHiddenModelsChange}
                onModelContextWindowChange={endpoints.onModelContextWindowChange}
                onModelPriceChange={onModelPriceChange}
                onVerifyModelTools={endpoints.onVerifyModelTools}
              />
            )}
          </SettingAnchor>
        </SettingsSection>
        {routingClient === undefined ? null : (
          <NativeHarnessRoutingPanel
            client={routingClient}
            focused={focused("advisor")}
            groups={modelRolePickerGroups(providerController)}
            hostId={LOCAL_HOST_ID}
            key={rolesRevision}
            onVerifyTools={providerController.verifyModelTools}
            part="advisor"
            providers={modelRoleProviderOptions(providerController)}
          />
        )}
        {settings === undefined ? null : (
          <>
            {props.instructionsClient === undefined ? null : (
              <HarnessInstructions
                client={props.instructionsClient}
                focused={focused("harness-instructions")}
              />
            )}
            <HarnessTools client={props.blockedToolsClient} focused={focused("harness-tools")} />
            <HarnessLimits
              onChange={change}
              problemAt={problemAt}
              saving={harness.busy}
              settings={settings}
            />
          </>
        )}
      </div>
    </>
  );
}
