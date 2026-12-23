import type { ProviderKeyHost } from "./providerKeyHost";
import { openExternalUrl } from "../shell/openExternalUrl";
import type { ProviderController } from "./useProviderController";

/** Account setup is shared by the first-run dialog and Providers settings. */
export function providerSetupProps(
  controller: ProviderController,
  hostBridge: ProviderKeyHost | null | undefined,
  externalUrlHost: Pick<ProviderKeyHost, "openBrowserExternal"> | undefined = hostBridge ??
    undefined,
) {
  return {
    busy: controller.busy,
    credentialManagementAvailable: controller.credentialManagementAvailable,
    instances: controller.instances,
    ...(controller.message === undefined ? {} : { message: controller.message }),
    observedByInstance: controller.observedByInstance,
    onOpenExternalUrl: (url: string) => openExternalUrl(externalUrlHost, url),
    onBeginProviderAuthentication: controller.beginProviderAuthentication,
    onCancelProviderAuthentication: controller.cancelProviderAuthentication,
    onSignOutProviderCli: controller.signOutProviderCli,
    onCompleteProviderAuthentication: controller.completeProviderAuthentication,
    onUpdateProviderCli: controller.updateProviderCli,
    onCreate: controller.create,
    onCreateClaude: controller.createClaude,
    onCreateAcpAgent: controller.createAcpAgent,
    onProbe: controller.probe,
    probingIds: controller.probingIds,
    updatingIds: controller.updatingIds,
    latestVersions: controller.latestVersions,
  };
}
