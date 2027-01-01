import { createBlockedToolsClient } from "@octant/client-runtime/blocked-tools-client";
import { createNativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import { createOctantInstructionsClient } from "@octant/client-runtime/octant-instructions-client";
import type { ProviderCloudSessionClient } from "@octant/client-runtime/provider-cloud-session-client";
import type { SettingsSettingId } from "@octant/contracts";
import { useMemo } from "react";
import { providerSettingsViewProps } from "../providers/providerSettingsViewProps";
import type { ProviderController } from "../providers/useProviderController";
import type { EndpointOpening } from "../settings/harness/AddProviderFlow";
import { octantHarnessControl, type OctantHarnessControl } from "../settings/harness/harnessPage";
import { OctantHarnessSettings } from "../settings/harness/OctantHarnessSettings";
import type { RemoteProviderControllers } from "../settings/RemoteComputerProviders";
import { SettingsProblem } from "./RemoteHostParitySections";
import { useRemoteShellSettings, type RemoteShellSettingsState } from "./useRemoteShellSettings";

/**
 * Octant Harness's switch and limits on a paired computer: undefined while its
 * settings are read. Where they can't be read its endpoints can still be
 * managed, so it then counts as a computer that says nothing of the switch.
 */
export function pairedHarnessControl(
  shell: RemoteShellSettingsState,
  providers: Pick<ProviderController, "refresh">,
): OctantHarnessControl | undefined {
  if (shell.settings === undefined && shell.error === undefined) return undefined;
  return octantHarnessControl({
    settings: shell.settings ?? {},
    busy: shell.busy,
    save: shell.update,
    providers,
  });
}

/**
 * Models › Octant Harness for a paired computer, from the desktop app and from
 * a browser that computer's own person paired. Everything here is kept and
 * checked on that computer.
 */
export function RemoteHarnessSettings(
  remote: Omit<RemoteProviderControllers, "checkoutThreadClient" | "providerCloudSessionClient"> & {
    readonly providerCloudSessionClient?: ProviderCloudSessionClient;
    readonly focusedSetting?: SettingsSettingId | undefined;
    readonly opening?: EndpointOpening | undefined;
    readonly onEndpointOpenChange?: (name: string | undefined) => void;
  },
) {
  const { port, providerController } = remote;
  const shell = useRemoteShellSettings(port);
  const clients = useMemo(
    () => ({
      blockedTools: createBlockedToolsClient(port),
      instructions: createOctantInstructionsClient(port),
      routing: createNativeHarnessClient(port),
    }),
    [port],
  );
  const harness = pairedHarnessControl(shell, providerController);
  return (
    <div className="settings-section-stack" id="settings-remote-harness">
      <SettingsProblem state={shell} />
      {harness === undefined ? null : (
        <OctantHarnessSettings
          blockedToolsClient={clients.blockedTools}
          endpoints={{
            ...providerSettingsViewProps(
              providerController,
              remote.keyHost,
              remote.externalUrlHost,
            ),
            ...(remote.providerCloudSessionClient === undefined
              ? {}
              : { providerCloudSessionClient: remote.providerCloudSessionClient }),
            ...(remote.discoveryController?.snapshot === undefined
              ? {}
              : { discoverySnapshot: remote.discoveryController.snapshot }),
            onProviderDeviceSignIn: remote.providerDeviceSignIn,
            onProviderOAuth: remote.providerOAuth,
          }}
          focusedSetting={remote.focusedSetting}
          harness={harness}
          instructionsClient={clients.instructions}
          onEndpointOpenChange={remote.onEndpointOpenChange ?? ignore}
          opening={remote.opening}
          providerController={providerController}
          routingClient={clients.routing}
        />
      )}
    </div>
  );
}

const ignore = () => undefined;
