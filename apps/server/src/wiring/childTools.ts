import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  decodeThreadId,
  decodeUtcTimestamp,
  type ThreadWithCheckout,
  type WindowId,
  type ThreadWithFolderGrant,
} from "@octant/contracts";
import { defaultShellSettings } from "@octant/domain";
import { readThreadExternalContentTaint } from "../context/externalContentTaintProjection";
import { deriveToolHostId } from "../browser/browserAuthorityResolver";
import { approvalPrompt } from "../checkout/codeOperationRuntime";
import { terminalShellFor } from "../checkout/terminalShell";
import { githubReadToolSetIfEffective } from "../github/githubIntegrationEffective";
import { hostIconSetsUnder } from "../image/iconSetRenderer";
import { saveGeneratedImageUnder } from "../image/generatedImageSave";
import { workspaceImageSources } from "../image/threadImageSourcePorts";
import { activeSandboxPolicy } from "../process/sandboxRuntimePolicy";
import {
  childCredentialTools,
  childImageTools,
  childMemoryTools,
  childSendToUserTools,
} from "../agentRun/agentRunChildAskTools";
import type { AgentRunLiveConversationStore } from "../agentRun/agentRunLiveConversationStore";
import {
  childDebugTools,
  childLanguageTools,
  childTerminalTools,
  type ChildCodeToolInput,
} from "../agentRun/agentRunChildCodeTools";
import {
  ChildBootedDeviceLedger,
  childAndroidTools,
  childAppleTools,
  shutDownChildEmulator,
  shutDownChildSimulator,
  type ChildDeviceToolInput,
} from "../agentRun/agentRunChildDevices";
import { childThreadsTools } from "../agentRun/agentRunChildThreadTools";
import { childGithubTools, childLookTools } from "../agentRun/agentRunChildReadTools";
import type { AgentRunChildToolHost } from "../agentRun/agentRunChildTools";
import type { CredentialRequests } from "../credentials/credentialRequests";
import {
  createSubmitOutputTools,
  type StructuredOutputStore,
} from "../structuredOutput/structuredOutputService";
import type { AgentRunChildToolsInput, AgentRunsWiring } from "./agentRuns";
import type { AuthorityWiring } from "./authority";
import type { CheckoutToolingWiring } from "./checkoutTooling";
import type { CheckoutRuntimeWiring } from "./checkoutRuntime";
import { supportsConversationInput } from "./conversationInputs";
import type { DevicesWiring } from "./devices";
import type { FoundationsWiring } from "./foundations";
import type { HarnessWiring } from "./harness";
import { modelLabelOf } from "./imageDescriber";
import type { IntegrationsWiring } from "./integrations";
import type { ProvidersWiring } from "./providers";
import type { ServerStart } from "./serverShape";
import { childThreadSecrets, type ThreadSecretTurnFacts } from "./threadSecrets";
import type { WorkspaceWiring } from "./workspace";
import type { FolderThreadWiring } from "./folderThreads";

export type ChildToolsDependencies = Pick<ServerStart, "persistence"> &
  Pick<
    AgentRunsWiring,
    | "childCheckoutThreads"
    | "childResources"
    | "childToolHost"
    | "contributeChildTools"
    | "externalContentIngestionStore"
  > &
  Pick<AuthorityWiring, "browserCaptures" | "imageGenerationOffers" | "windowAuthorityStore"> &
  Pick<CheckoutRuntimeWiring, "codeOperationRuntime" | "checkoutThreadsToolsFor"> &
  Pick<FolderThreadWiring, "folderThreadsToolsFor"> &
  Pick<CheckoutToolingWiring, "debugService" | "languageService"> &
  Pick<DevicesWiring, "androidToolchainService" | "appleToolchainService" | "recordAppleEvidence"> &
  Pick<
    FoundationsWiring,
    "providerRuntimeRegistry" | "resolveThreadStrict" | "folderThreadProjection"
  > &
  Pick<HarnessWiring, "imageDescriber"> &
  Pick<
    IntegrationsWiring,
    "credentialOperations" | "githubExtensionSnapshot" | "githubReadToolService"
  > &
  Pick<ProvidersWiring, "imageJobService" | "providerDataDirectory"> &
  Pick<WorkspaceWiring, "keptImageChoices" | "projectMemoryAccess"> & {
    readonly credentialRequests: CredentialRequests;
    /** Whether a scope can answer a one-use credential card; defaults to live local windows. */
    readonly credentialScopeCurrent?: (scopeId: WindowId) => boolean;
    readonly structuredOutputs?: StructuredOutputStore;
    readonly threadSecretFacts?: ThreadSecretTurnFacts;
    readonly agentRunLiveConversations?: Pick<AgentRunLiveConversationStore, "appendStatus">;
  };

/**
 * The thread tools a child run inherits, each built again from the child's
 * own run, workspace and level. Every tool a child is not offered here it does
 * not get: the tools that act for a thread itself are never contributed, and
 * `octant_threads` acts as the parent thread at the child's own level.
 */
export function wireChildTools(deps: ChildToolsDependencies): {
  /** Shuts down devices a child run had booted when an earlier host stopped. */
  readonly settleChildDevices: () => Promise<void>;
} {
  const {
    childCheckoutThreads,
    childResources,
    contributeChildTools,
    externalContentIngestionStore,
    persistence,
    providerRuntimeRegistry,
  } = deps;
  const hostId = deriveToolHostId(persistence.dataDirectory);
  const record: ChildCodeToolInput["recordExternalContentIngestion"] = (mark) =>
    externalContentIngestionStore.record(mark);
  const tainted = (threadId: string) =>
    readThreadExternalContentTaint(persistence.connection, threadId).externalContentIngested;
  const parentThread = (host: AgentRunChildToolHost): ThreadWithCheckout | undefined => {
    if (host.mode !== THREAD_ROUTE.checkout) return undefined;
    return persistence.readThreadWithCheckout(decodeThreadId(host.parentThreadId));
  };
  const codeInput = (host: AgentRunChildToolHost): ChildCodeToolInput => ({
    host,
    threads: childCheckoutThreads,
    resources: childResources,
    hostId,
    // A child's own marks count beside its parent's.
    externalContentIngested: () => tainted(host.runId) || tainted(host.parentThreadId),
    recordExternalContentIngestion: record,
    uuid: randomUUID,
  });
  const readsImages = ({ target }: AgentRunChildToolHost) =>
    supportsConversationInput(
      providerRuntimeRegistry.observedState(target.providerInstanceId),
      String(target.modelId),
      "image/png",
    );
  const contribute = (
    toolName: string,
    build: (host: AgentRunChildToolHost) => ReturnType<typeof childLookTools>,
  ) =>
    contributeChildTools((input: AgentRunChildToolsInput) => {
      const host = deps.childToolHost(input, toolName);
      return host === undefined ? undefined : build(host);
    });

  contribute("octant_look", (host) =>
    deps.imageDescriber === undefined
      ? undefined
      : childLookTools({
          host,
          describer: deps.imageDescriber,
          threadModel: modelLabelOf(
            { persistence, providerRuntimeRegistry },
            host.target.providerInstanceId,
            host.target.modelId,
          ),
          readsImages: readsImages(host),
          recordExternalContentIngestion: record,
          uuid: randomUUID,
        }),
  );
  contribute("octant_github", (host) =>
    childGithubTools({
      host,
      github: deps.githubReadToolService,
      effective: (create) =>
        githubReadToolSetIfEffective(deps.githubExtensionSnapshot.read(), create),
      readThread: () => parentThread(host),
    }),
  );
  // A helper acts as its parent thread, which a person may have removed since.
  const readCodeParent = (threadId: string): ThreadWithCheckout | undefined => {
    try {
      return persistence.readThreadWithCheckout(decodeThreadId(threadId));
    } catch {
      return undefined;
    }
  };
  const readWorkParent = (threadId: string): ThreadWithFolderGrant | undefined => {
    try {
      return deps.folderThreadProjection.read(decodeThreadId(threadId));
    } catch {
      return undefined;
    }
  };
  contribute("octant_threads", (host) =>
    childThreadsTools({
      host,
      work: { build: deps.folderThreadsToolsFor, readThread: readWorkParent },
      code: { build: deps.checkoutThreadsToolsFor, readThread: readCodeParent },
    }),
  );
  contribute("octant_code", (host) =>
    childLanguageTools({ ...codeInput(host), language: deps.languageService }),
  );
  contribute("octant_memory", (host) =>
    childMemoryTools({ host, memory: deps.projectMemoryAccess }),
  );
  contribute("octant_create_image", (host) =>
    childImageTools({
      host,
      offers: deps.imageGenerationOffers,
      kept: deps.keptImageChoices,
      jobs: deps.imageJobService,
      listInstances: () => persistence.readProviderInstances(),
      readImageGenerationCustomSources: () =>
        (persistence.readShellSettings()?.settings ?? defaultShellSettings()).imageGeneration
          .customSources,
      defaultProfileInstanceId: () =>
        (persistence.readShellSettings()?.settings ?? defaultShellSettings()).imageGeneration
          .defaultProfileInstanceId,
      readsImages: () => readsImages(host),
      // A helper acts for its parent thread, so that thread's Strict decides.
      strict: () => deps.resolveThreadStrict(host.parentThreadId),
      // Only what is the child's own: files of its folder, and its own page's captures.
      imageSources: {
        latestAttachments: () => [],
        ...(host.folder === undefined
          ? {}
          : workspaceImageSources({
              threadId: host.runId as never,
              browserCaptures: deps.browserCaptures,
              root: async () => (host.current() ? host.folder : undefined),
            })),
      },
      ...(host.folder === undefined
        ? {}
        : hostIconSetsUnder(host.folder, persistence.dataDirectory)),
      saveUnder: (root) => (relativePath, bytes) =>
        saveGeneratedImageUnder({ root, relativePath, bytes }),
    }),
  );
  contributeChildTools((input: AgentRunChildToolsInput) => {
    const credentialHost = deps.childToolHost(input, "octant_credential");
    const secretHost = deps.childToolHost(input, "octant_request_secret");
    const host = credentialHost ?? secretHost;
    if (host === undefined) return undefined;
    const secrets =
      secretHost === undefined || deps.threadSecretFacts === undefined
        ? undefined
        : childThreadSecrets(deps.threadSecretFacts, {
            host: secretHost,
            hasHandleConsumer: (purpose) =>
              purpose === "computer-type-secret" &&
              deps.threadSecretFacts?.service.hasConsumer(purpose) === true &&
              deps.childToolHost(input, "octant_computer") !== undefined,
          });
    return childCredentialTools({
      host,
      service: deps.credentialRequests,
      operations: deps.credentialOperations,
      readParent: () => parentThread(host),
      windowCurrent: (windowId) =>
        deps.credentialScopeCurrent !== undefined
          ? deps.credentialScopeCurrent(windowId)
          : deps.windowAuthorityStore.listWindowIds().some((id) => String(id) === String(windowId)),
      ...(secrets === undefined ? {} : { secrets, resources: childResources }),
      ...(credentialHost === undefined ? { allowCredentialTool: false } : {}),
    });
  });
  contribute("octant_send_to_user", (host) =>
    deps.agentRunLiveConversations === undefined
      ? undefined
      : childSendToUserTools({
          host,
          deliver: (message) => {
            const delivered = deps.agentRunLiveConversations?.appendStatus(
              host.run.id,
              `notice: ${message}`,
              decodeUtcTimestamp(new Date().toISOString()),
            );
            return delivered === true
              ? { delivered: true }
              : { delivered: false, reason: "This child run is no longer live." };
          },
        }),
  );
  contribute("octant_debug", (host) =>
    childDebugTools({ ...codeInput(host), debug: deps.debugService }),
  );
  contribute("octant_terminal", (host) => {
    const terminals = deps.codeOperationRuntime?.terminals;
    return terminals === undefined
      ? undefined
      : childTerminalTools({
          ...codeInput(host),
          terminals,
          launchFor: ({ thread, folder, executionPolicy }) => {
            const sandboxPolicy = activeSandboxPolicy(host.runId);
            return {
              shell: terminalShellFor({
                platform: process.platform,
                windowsShell: persistence.readCheckoutSettings()?.settings.windowsTerminalShell,
              }),
              cwd: folder,
              projectId: thread.projectId,
              stateScope: String(thread.repositoryId),
              executionPolicy,
              ...(sandboxPolicy === undefined ? {} : { sandboxPolicy }),
              // As a thread's own terminal: Windows has no sandbox to hold Strict to.
              ...(process.platform === "win32"
                ? { strict: deps.resolveThreadStrict(host.parentThreadId) }
                : {}),
            };
          },
        });
  });
  const ledger = new ChildBootedDeviceLedger(
    join(deps.providerDataDirectory, "child-devices", "booted.json"),
  );
  const deviceInput = (host: AgentRunChildToolHost): ChildDeviceToolInput => ({
    ...codeInput(host),
    ledger,
    describe: (effect, thread) => {
      const checkout = childCheckoutThreads.read(host)?.checkout;
      if (checkout === undefined) return "Allow a device action for a helper?";
      const { message, detail } = approvalPrompt(effect, thread, checkout, undefined);
      return `${message}\n${detail}`;
    },
    head: (threadId) => childCheckoutThreads.head(threadId),
    // A helper acts for its parent thread, so that thread's Strict decides.
    strict: () => deps.resolveThreadStrict(host.parentThreadId),
    settledForParent: (windowId, kind) =>
      deps.codeOperationRuntime?.deviceEffectSettled?.(
        windowId,
        decodeThreadId(host.parentThreadId),
        kind,
      ) === true,
  });
  const appleArtifacts = join(deps.providerDataDirectory, "apple-runtime", "artifacts");
  const androidArtifacts = join(deps.providerDataDirectory, "android-runtime", "artifacts");
  contribute("octant_apple", (host) =>
    childAppleTools({
      ...deviceInput(host),
      apple: deps.appleToolchainService,
      artifactRoot: appleArtifacts,
      recordEvidence: deps.recordAppleEvidence,
    }),
  );
  contribute("octant_android", (host) =>
    childAndroidTools({
      ...deviceInput(host),
      android: deps.androidToolchainService,
      artifactRoot: androidArtifacts,
    }),
  );
  if (deps.structuredOutputs !== undefined) {
    const store = deps.structuredOutputs;
    contributeChildTools((input: AgentRunChildToolsInput) => {
      store.resetForGeneration(String(input.run.id), input.run.generation ?? 1);
      return createSubmitOutputTools({
        targetId: String(input.run.id),
        store,
      });
    });
  }
  return {
    settleChildDevices: async () => {
      for (const device of await ledger.leftOver()) {
        // A device not seen stopped stays on the list for the next start.
        const ownership = (
          device.platform === "apple" ? deps.appleToolchainService : deps.androidToolchainService
        ).ownership;
        const stopped = await ownership.cleanUp(
          device.deviceId,
          device.threadId,
          async (current) =>
            device.platform === "apple"
              ? await shutDownChildSimulator(deps.appleToolchainService, device, {
                  artifactRoot: appleArtifacts,
                  uuid: randomUUID,
                  current,
                })
              : await shutDownChildEmulator(deps.androidToolchainService, device, {
                  artifactRoot: androidArtifacts,
                  uuid: randomUUID,
                  current,
                }),
          () => {
            void ledger.remove(device);
          },
        );
        if (stopped) await ledger.remove(device);
      }
    },
  };
}
