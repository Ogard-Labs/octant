import { THREAD_WORKSPACE, THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type {
  AgentRunAuthority,
  ThreadWithoutFolder,
  FolderlessThreadView,
  EventActor,
  LinkedThreadLimitSnapshot,
  LinkedThreadPromptPreviewCommand,
  LinkedThreadRoutingReceipt,
  LinkedThreadTargetThreadId,
  ProviderInstanceId,
  ProviderModelId,
} from "@octant/contracts";
import { type ThreadId, decodeThreadId } from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import {
  LINKED_THREAD_REVIEW_ISOLATED_AUTHORITY,
  selectLinkedThreadRoute,
  type LinkedThreadRouteCandidate,
} from "@octant/domain";
import type { FolderlessThreadService } from "../folderless/folderlessThreadService";
import { LinkedThreadService } from "./linkedThreadService";

export interface LinkedThreadRuntimeOptions {
  readonly actor: EventActor;
  readonly [THREAD_ROUTE.text]: Pick<FolderlessThreadService, "execute">;
  /**
   * Read the authoritative Chat view so linked-thread provenance compares
   * against the aggregate-head version exposed to the renderer, not the raw
   * projection version.
   */
  readonly readFolderlessThreadView: (
    threadId: ThreadId,
  ) => Pick<FolderlessThreadView, "thread"> | undefined;
  readonly authorityCeiling?: AgentRunAuthority;
}

function sourceThreadFor(
  options: LinkedThreadRuntimeOptions,
  command: LinkedThreadPromptPreviewCommand,
): ThreadWithoutFolder | undefined {
  if (
    command.sourceScope.mode !== THREAD_ROUTE.text ||
    command.targetScope.mode !== THREAD_ROUTE.text
  )
    return undefined;
  if (
    command.sourceScope.hostId !== LOCAL_HOST_ID ||
    command.targetScope.hostId !== LOCAL_HOST_ID ||
    command.sourceScope.workspace.kind !== THREAD_WORKSPACE.text ||
    command.targetScope.workspace.kind !== THREAD_WORKSPACE.text
  ) {
    return undefined;
  }
  const source = options.readFolderlessThreadView(decodeThreadId(command.sourceThreadId))?.thread;
  if (source === undefined || source.toolsOff === true || source.lifecycle !== "active")
    return undefined;
  if (source.version !== command.sourceVersion) return undefined;
  if (
    (source.projectId ?? null) !== (command.sourceScope.workspace.projectId ?? null) ||
    (source.projectId ?? null) !== (command.targetScope.workspace.projectId ?? null)
  ) {
    return undefined;
  }
  return source;
}

export function createLinkedThreadRuntime(
  options: LinkedThreadRuntimeOptions,
): LinkedThreadService {
  const authority = options.authorityCeiling ?? LINKED_THREAD_REVIEW_ISOLATED_AUTHORITY;
  const routeFor = (command: LinkedThreadPromptPreviewCommand) => {
    const source = sourceThreadFor(options, command);
    if (source === undefined) return undefined;
    const candidate: LinkedThreadRouteCandidate = {
      providerInstanceId: String(source.providerInstanceId),
      modelId: String(source.modelId),
      executionPolicy: authority.executionPolicy,
      permissionPersistence: authority.permissionPersistence,
      capabilities: {
        filesystem: authority.filesystem,
        shell: authority.shell,
        git: authority.git,
        network: authority.network,
        tools: authority.tools,
        subagents: authority.subagents,
      },
    };
    return { source, candidate };
  };

  return new LinkedThreadService({
    creation: {
      create: async ({ authenticatedWindowId, preview, targets }) => {
        if (preview.targetScope.mode !== THREAD_ROUTE.text) {
          return targets.map((target) => ({
            targetIndex: target.targetIndex,
            label: target.label,
            status: "rejected" as const,
            reason: "Parallel reviews are available only in text conversations.",
          }));
        }
        const projectId =
          preview.targetScope.workspace.kind === THREAD_WORKSPACE.text
            ? (preview.targetScope.workspace.projectId ?? undefined)
            : undefined;
        const results = [];
        for (const target of targets) {
          let createdThreadId: LinkedThreadTargetThreadId | undefined;
          try {
            const created = await options[THREAD_ROUTE.text].execute({
              kind: THREAD_COMMAND.text.create,
              threadId: decodeThreadId(target.threadId),
              hostId: preview.targetScope.hostId,
              ...(projectId === undefined ? {} : { projectId }),
              title: target.label,
            });
            if (created.kind !== "thread-created") throw new Error("thread creation failed");
            createdThreadId = target.threadId;
            let thread = created.thread;
            if (
              thread.providerInstanceId !== preview.routingReceipt.selectedProviderInstanceId ||
              thread.modelId !== preview.routingReceipt.selectedModelId
            ) {
              const changed = await options[THREAD_ROUTE.text].execute({
                kind: THREAD_COMMAND.text.changeProvider,
                threadId: thread.id,
                expectedVersion: thread.version,
                providerInstanceId: preview.routingReceipt.selectedProviderInstanceId,
                modelId: preview.routingReceipt.selectedModelId,
              });
              if (changed.kind !== "thread-updated") throw new Error("provider selection failed");
              thread = changed.thread;
            }
            await options[THREAD_ROUTE.text].execute(
              {
                kind: THREAD_COMMAND.text.sendTurn,
                threadId: thread.id,
                expectedVersion: thread.version,
                prompt: target.prompt,
              },
              { windowId: authenticatedWindowId },
            );
            results.push({
              targetIndex: target.targetIndex,
              label: target.label,
              status: "created" as const,
              threadId: target.threadId,
              resultRefId: `thread.text:${String(target.threadId)}`,
            });
          } catch {
            results.push({
              targetIndex: target.targetIndex,
              label: target.label,
              status: "failed" as const,
              ...(createdThreadId === undefined ? {} : { threadId: createdThreadId }),
              ...(createdThreadId === undefined
                ? {}
                : { resultRefId: `thread.text:${String(createdThreadId)}` }),
              reason: "The linked review thread could not be started.",
            });
          }
        }
        return results;
      },
    },
    selectRoute: (command) => {
      const resolved = routeFor(command);
      if (resolved === undefined) {
        return { kind: "denied", reason: "The source thread is unavailable or changed." };
      }
      return selectLinkedThreadRoute({
        requestedAuthority: command.requestedAuthority,
        ...(command.requestedModelId === undefined
          ? {}
          : { requestedModelId: command.requestedModelId }),
        ...(command.requestedProviderInstanceId === undefined
          ? {}
          : { requestedProviderInstanceId: command.requestedProviderInstanceId }),
        primary: resolved.candidate,
        fallbackChain: [],
      });
    },
    routingReceiptFor: (command): LinkedThreadRoutingReceipt => {
      const resolved = routeFor(command);
      if (resolved === undefined) {
        throw new Error("The source thread is unavailable or changed.");
      }
      const providerInstanceId = resolved.source.providerInstanceId as ProviderInstanceId;
      const modelId = resolved.source.modelId as ProviderModelId;
      const source = resolved.source.projectId === undefined ? "mode-default" : "project-default";
      return {
        executionResolution: {
          providerInstanceId,
          modelId,
          hostId: LOCAL_HOST_ID,
          executionPolicy: authority.executionPolicy,
          permissionPersistence: authority.permissionPersistence,
          effectivePermissions: {
            filesystem: authority.filesystem,
            shell: authority.shell,
            git: authority.git,
            network: authority.network,
            tools: authority.tools,
            subagents: authority.subagents,
          },
          source,
          fallbackChain: [source],
          downgradeReasons: [],
        },
        selectedProviderInstanceId: providerInstanceId,
        selectedModelId: modelId,
        fallbackCandidates: [],
        capabilityDegradations: [],
        contextSnapshotId: command.contextSnapshotId,
        effectiveAuthorityDigest: "linked-thread-review-read-only-v1",
        hostId: LOCAL_HOST_ID,
        mode: THREAD_ROUTE.text,
        ...(resolved.source.projectId === undefined
          ? {}
          : { projectId: resolved.source.projectId }),
      };
    },
    limitsFor: (input): LinkedThreadLimitSnapshot => {
      const resolved = routeFor(input.command);
      if (resolved === undefined) {
        return {
          requestedCount: input.requestedCount,
          nestingDepth: input.command.nestingDepth,
          activeGlobal: 0,
          activeForSource: 0,
          activeForProject: 0,
          activeForHost: 0,
          providerCapacity: {
            status: "unavailable",
            providerInstanceId: (input.command.requestedProviderInstanceId ??
              "00000000-0000-4000-8000-000000000000") as ProviderInstanceId,
          },
        };
      }
      return {
        requestedCount: input.requestedCount,
        nestingDepth: input.command.nestingDepth,
        activeGlobal: 0,
        activeForSource: 0,
        activeForProject: 0,
        activeForHost: 0,
        providerCapacity: {
          status: "available",
          providerInstanceId: resolved.source.providerInstanceId,
          active: 0,
          limit: 4,
          remaining: 4,
        },
      };
    },
    authorityCeiling: authority,
    targetAuthorityCeiling: authority,
    actor: options.actor,
  });
}
