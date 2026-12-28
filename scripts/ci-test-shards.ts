import { relative } from "node:path";
import type { TestSequencer, TestSpecification, Vitest } from "vitest/node";

// Rounded mean seconds from Vitest's per-file lines in two full December 2026
// queue runs, averaged over the Node versions that run each suite. Refresh
// the slow outliers (15s, or 10s for serial process tests) when shards drift.
// These are scheduling hints only. Vitest discovers the complete input.
const seconds: Readonly<Record<string, number>> = {
  // Web
  "src/App.newThreadDrafts.test.tsx": 41,
  "src/providers/ProviderSettingsView.test.tsx": 39,
  "src/canvas/CanvasWorkspaceTab.test.tsx": 33,
  "src/shell/SettingsView.test.tsx": 30,
  "src/projects/ProjectThreadList.test.tsx": 26,
  "src/folderless/FolderlessWorkspace.test.tsx": 24,
  "src/checkout/useCheckoutThreadController.test.tsx": 23,
  "src/folder/FolderWorkspace.test.tsx": 23,
  "src/checkout/CheckoutWorkspace.test.tsx": 21,
  "src/shell/WorkspaceView.test.tsx": 20,
  "src/transcript/TranscriptWindow.test.tsx": 20,
  "src/checkout/composer/CheckoutComposerAdapter.test.tsx": 20,
  "src/browser/BrowserWorkspace.test.tsx": 19,
  "src/projects/ProjectSidebarSection.test.tsx": 19,
  "src/shell/DraftThreadWorkspace.test.tsx": 16,
  "src/App.threadRest.test.tsx": 15,
  // Server unit
  "src/environment/personalCheckoutMoves.integration.test.ts": 189,
  "src/checkout/codeOperationRuntime.test.ts": 173,
  "src/folderless/folderlessThreadService.test.ts": 101,
  "src/scriptedWorkflows/scriptedWorkflowAgentRecovery.test.ts": 71,
  "src/scriptedWorkflows/scriptedWorkflowLaunchEvidence.test.ts": 69,
  "src/automation/automationSchedulerRestart.integration.test.ts": 54,
  "src/replica/replicaMembershipConvergence.test.ts": 43,
  "src/scriptedWorkflows/scriptedWorkflowRealRestart.integration.test.ts": 42,
  "src/dbCli.integration.test.ts": 35,
  "src/scriptedWorkflows/scriptedWorkflowPurge.test.ts": 32,
  "src/replica/replicaMembershipService.test.ts": 28,
  "src/persistence/octantImport.test.ts": 28,
  "src/push/directPushNotification.phone.test.ts": 28,
  "src/canvasRoutes.test.ts": 27,
  "src/automation/automationDispatchService.test.ts": 26,
  "src/scriptedWorkflows/scriptedWorkflowRestart.integration.test.ts": 26,
  "src/video/videoJobService.test.ts": 25,
  "src/threadSecrets/threadSecretService.test.ts": 25,
  "src/checkout/codeProjectPullRequestSwitchService.test.ts": 25,
  "src/replica/replicaArtifactSync.test.ts": 25,
  "src/harness/nativeHarnessEgress.hostile.test.ts": 24,
  "src/context/sessionCompaction.test.ts": 24,
  "src/scriptedWorkflows/scriptedWorkflowAuthority.test.ts": 24,
  "src/personMemory/personMemory.test.ts": 24,
  "src/hostUpdateService.test.ts": 23,
  "src/agentRun/agentRunOrchestrationService.test.ts": 22,
  "src/scriptedWorkflows/scriptedWorkflowCodeCriteria.test.ts": 21,
  "src/automation/routineProposal.test.ts": 20,
  "src/messageQueue/threadMessageQueueService.test.ts": 20,
  "src/agentRun/agentRunRoutes.test.ts": 20,
  "src/computerUse/desktopLeaseService.test.ts": 19,
  "src/checkout/projectTerminalService.test.ts": 19,
  "src/folder/folderTurnService.test.ts": 19,
  "src/extensions/extensionToolGrants.test.ts": 19,
  "src/checkout/managedWorktreeNodePorts.test.ts": 19,
  "src/environment/personalFolderMoves.integration.test.ts": 16,
  "src/checkout/codeOperationEventStore.test.ts": 16,
  "src/server.test.ts": 16,
  "src/hub/hubLinkRoutes.test.ts": 15,
  "src/remote/remoteHttpAuthentication.test.ts": 15,
  "src/scriptedWorkflows/scriptedWorkflowAgentStep.test.ts": 15,
  // Server process
  "src/browser/browserAgentTool.smoke.test.ts": 111,
  "src/connect/connectHost.smoke.test.ts": 97,
  "src/remote/pairedHistory.smoke.test.ts": 81,
  "src/shield/memberInstall.process.test.ts": 64,
  "src/connect/connectReach.smoke.test.ts": 32,
  "src/checkout/terminalProcessPort.windows.test.ts": 30,
  "src/scale/threadLists.scale.smoke.test.ts": 30,
  "src/hub/hubAndSpokes.ownerAdministration.smoke.test.ts": 26,
  "src/hub/hubAndSpokes.owners.smoke.test.ts": 22,
  "src/providers/claudeProcess.test.ts": 21,
  "src/hub/hubAndSpokes.wake.smoke.test.ts": 18,
  "src/hub/hubAndSpokes.windowComputers.smoke.test.ts": 17,
  "src/checkout/codeDebugServiceProcess.test.ts": 16,
  "src/hub/hubAndSpokes.failover.smoke.test.ts": 16,
  "src/hub/hubAndSpokes.peerThreads.smoke.test.ts": 14,
  "src/remote/remotePairingCode.smoke.test.ts": 14,
  "src/hub/hubAndSpokes.relay.smoke.test.ts": 13,
  "src/remote/pairedCodeFollow.smoke.test.ts": 11,
  "src/providers/codexProcess.test.ts": 10,
  "src/remote/remoteGateway.hostile.smoke.test.ts": 10,
};

interface FileSpec {
  readonly moduleId: string;
  readonly project: { readonly name: string };
}

export function distributeTests<T extends FileSpec>(
  files: readonly T[],
  root: string,
  count: number,
): T[][] {
  const shards = Array.from({ length: count }, () => ({ files: [] as T[], load: 0 }));
  const ranked = files.map((file) => {
    const path = relative(root, file.moduleId).replaceAll("\\", "/");
    // Non-isolated web-node files share a worker. DOM and server files
    // each pay for a fresh worker, imports and environment setup.
    const overhead =
      file.project.name === "web-node" ? 0.5 : file.project.name === "process" ? 5 : 3;
    return { file, path, cost: overhead + (seconds[path] ?? 0) };
  });
  // Each runner plans independently. Break ties without relying on glob
  // order, runner paths, locale or a previous run's Vitest cache.
  ranked.sort((a, b) => b.cost - a.cost || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const { file, cost } of ranked) {
    const next = shards.reduce((a, b) => (a.load <= b.load ? a : b));
    next.files.push(file);
    next.load += cost;
  }
  return shards.map((shard) => shard.files);
}

class CiSequencer implements TestSequencer {
  readonly #config: Vitest["config"];

  constructor(ctx: Vitest) {
    this.#config = ctx.config;
  }

  shard(files: TestSpecification[]) {
    const { root, shard } = this.#config;
    if (!shard) throw new Error("Expected a Vitest shard");
    const selected = distributeTests(files, root, shard.count)[shard.index - 1];
    if (!selected?.length) throw new Error("Empty CI test shard");
    return selected;
  }

  sort(files: TestSpecification[]) {
    // Keep Vitest's project order and start the slowest files first within it.
    return files.toSorted(
      (a, b) => a.project.config.sequence.groupOrder - b.project.config.sequence.groupOrder,
    );
  }
}

export const ciTestSequence =
  process.env.OCTANT_CI_BALANCE === "1" ? { sequence: { sequencer: CiSequencer } } : {};
