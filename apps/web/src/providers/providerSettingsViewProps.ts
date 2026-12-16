import type { ProviderKeyHost } from "./providerKeyHost";
import { openExternalUrl } from "../shell/openExternalUrl";
import type { ProviderSettingsViewProps } from "./ProviderSettingsView";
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

/**
 * The Providers page's props as one provider controller supplies them, for
 * every surface that mounts the page: Settings in a local window, and a
 * browser the host's own person paired, which has no host bridge.
 */
export function providerSettingsViewProps(
  controller: ProviderController,
  hostBridge: ProviderKeyHost | null | undefined,
  externalUrlHost?: Pick<ProviderKeyHost, "openBrowserExternal">,
): Omit<ProviderSettingsViewProps, "discovery" | "discoverySnapshot"> {
  return {
    ...providerSetupProps(controller, hostBridge, externalUrlHost),
    defaults: controller.defaults,
    presentationObservedByInstance: controller.presentationObservedByInstance,
    ...(hostBridge === undefined ? {} : { hostBridge: hostBridge }),
    onChangeBinary: controller.changeBinary,
    onChangeClaudeConfiguration: controller.changeClaudeConfiguration,
    onChangeCodexConfiguration: controller.changeCodexConfiguration,
    onChangeAcpAgentConfiguration: controller.changeAcpAgentConfiguration,
    onChangePiConfiguration: controller.changePiConfiguration,
    onChangeOhMyPiConfiguration: controller.changeOhMyPiConfiguration,
    onChangeOllamaConfiguration: controller.changeOllamaConfiguration,
    onChangeOutsideHarnessEndpointConfiguration:
      controller.changeOutsideHarnessEndpointConfiguration,
    onChangeOutsideImageConfiguration: controller.changeOutsideImageConfiguration,
    onChangeOutsideVideoConfiguration: controller.changeOutsideVideoConfiguration,
    ...(controller.snapshot?.outsideDrivers === undefined
      ? {}
      : { outsideDrivers: controller.snapshot.outsideDrivers }),
    onChangeOpenAiCompatibleConfiguration: controller.changeOpenAiCompatibleConfiguration,
    onChangeOpenAiImageConfiguration: controller.changeOpenAiImageConfiguration,
    onChangeGeminiImageConfiguration: controller.changeGeminiImageConfiguration,
    onChangeVideoConfiguration: controller.changeVideoConfiguration,
    onChangeBflImageConfiguration: controller.changeBflImageConfiguration,
    onChangeIdeogramImageConfiguration: controller.changeIdeogramImageConfiguration,
    onChangeAnthropicCompatibleConfiguration: controller.changeAnthropicCompatibleConfiguration,
    onChangeAzureFoundryConfiguration: controller.changeAzureFoundryConfiguration,
    onChangeAmazonBedrockConfiguration: controller.changeAmazonBedrockConfiguration,
    onClearProviderCredential: controller.clearProviderCredential,
    ...(controller.providerOAuth === undefined
      ? {}
      : { onProviderOAuth: controller.providerOAuth }),
    onCreateOllama: controller.createOllama,
    onCreateOpenAiCompatible: controller.createOpenAiCompatible,
    onCreateAnthropicCompatible: controller.createAnthropicCompatible,
    onCreateAzureFoundry: controller.createAzureFoundry,
    onCreateAmazonBedrock: controller.createAmazonBedrock,
    onCreateOpenAiImage: controller.createOpenAiImage,
    onCreateGeminiImage: controller.createGeminiImage,
    onCreateVideo: controller.createVideo,
    onCreateBflImage: controller.createBflImage,
    onCreateIdeogramImage: controller.createIdeogramImage,
    onPermissionPersistenceChange: controller.updatePermissionPersistence,
    onProviderOrderChange: controller.updateProviderOrder,
    onAgentEligibleModelsChange: controller.updateAgentEligibleModels,
    onHiddenModelsChange: controller.updateHiddenModels,
    onVerifyModelTools: controller.verifyModelTools,
    onProviderCredentialStatus: controller.providerCredentialStatus,
    onRemove: controller.remove,
    onRename: controller.rename,
    onRetry: controller.retry,
    onSetEnabled: controller.setEnabled,
    onSetClaudeArtifactDelivery: controller.setClaudeArtifactDelivery,
    onSetClaudeCodeMode: controller.setClaudeCodeMode,
    onSetProviderNativeSetup: controller.setProviderNativeSetup,
    onSetProviderOwnMemory: controller.setProviderOwnMemory,
    onAcpAgentStep: controller.acpAgentStep,
    onDataTagsChange: controller.setDataTags,
    onModelDataTagsChange: controller.setModelDataTags,
    onModelContextWindowChange: controller.setModelContextWindow,
    onCheckLatestVersions: controller.checkLatestVersions,
    status: controller.status,
  };
}
