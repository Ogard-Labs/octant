import { defaultShellSettings, enabledModes } from "@octant/domain";
import { createCloudDocumentBroker } from "../documents/cloudDocumentBroker";
import { createCloudDocumentRoutes } from "../documents/cloudDocumentRoutes";
import { createCloudDocumentScopeResolver } from "../documents/cloudDocumentScope";
import { createCloudDocumentService } from "../documents/cloudDocumentService";
import { isRoutineHostScope } from "../routineHostScope";
import type { AuthorityWiring } from "./authority";
import type { CheckoutThreadWiring } from "./checkoutThreads";
import type { CheckoutRuntimeWiring } from "./checkoutRuntime";
import type { FoundationsWiring } from "./foundations";
import type { ServerStart } from "./serverShape";
import type { FolderThreadWiring } from "./folderThreads";

export function wireCloudDocuments(
  input: Pick<ServerStart, "options" | "persistence"> &
    Pick<AuthorityWiring, "windowAuthorityStore" | "codeSessionAuthority" | "isPairedDeviceScope"> &
    Pick<CheckoutThreadWiring, "roots" | "codeWorkingDirectoryProbePath"> &
    Pick<FoundationsWiring, "folderThreadProjection"> &
    Pick<FolderThreadWiring, "folderTurnService" | "canOpenWorkspaceThread"> &
    Pick<CheckoutRuntimeWiring, "codeOperationRuntime">,
) {
  const { options, persistence, windowAuthorityStore } = input;
  const broker =
    options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
      ? undefined
      : createCloudDocumentBroker({
          baseUrl: options.credentialBrokerUrl,
          token: options.credentialBrokerToken,
        });
  return createCloudDocumentRoutes({
    windowAuthorityStore,
    ...(options.allowedRendererHttpOrigin === undefined
      ? {}
      : { allowedRendererHttpOrigin: options.allowedRendererHttpOrigin }),
    createService: (resolve) =>
      createCloudDocumentService({ journal: persistence.journal, broker, resolve }),
    admit: documentScopeResolver(input),
  });
}

export function documentScopeResolver(input: Parameters<typeof wireCloudDocuments>[0]) {
  const { persistence, windowAuthorityStore } = input;
  return createCloudDocumentScopeResolver({
    persistence,
    canUseWindow: (id) =>
      windowAuthorityStore.currentAuthority(id) !== undefined &&
      !isRoutineHostScope(id) &&
      !input.isPairedDeviceScope(id),
    canOpen: input.canOpenWorkspaceThread,
    modeEnabled: (mode) =>
      enabledModes(persistence.readShellSettings()?.settings ?? defaultShellSettings()).includes(
        mode,
      ),
    readWork: (id) => input.folderThreadProjection.read(id),
    runningWork: (id) => input.folderTurnService.runningTurnAccess(id),
    verifyCheckout: async (id, thread, checkout, signal) =>
      input.roots.resolve(id, thread, checkout, input.codeWorkingDirectoryProbePath, signal),
    effectiveCode: (id, thread) => {
      const session = input.codeSessionAuthority.effectiveThread(id, thread);
      return (input.codeOperationRuntime?.threadWithActiveTurnPosture?.(session) ?? session)
        .executionPolicy;
    },
  });
}
