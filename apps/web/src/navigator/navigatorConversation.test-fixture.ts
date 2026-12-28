import type { FolderlessThreadClient } from "@octant/client-runtime/folderless-thread-client";
import type { NavigatorAssistantSnapshot } from "@octant/contracts";
import { decodeThreadId } from "@octant/contracts/thread-id";
import {
  decodeFolderlessThreadBootstrap,
  decodeFolderlessThreadView,
} from "@octant/contracts/folderless-threads";
import type { ProviderRegistrySnapshot } from "@octant/contracts/providers";
import { buildModelPickerGroups } from "@octant/domain";
import { vi } from "vitest";
import { createFolderlessThreadReadCursorStore } from "../folderless/useFolderlessThreadController";
import type { NavigatorConversationClients } from "./NavigatorPanel";

const now = "2026-08-15T08:00:00.000Z";
export const NAVIGATOR_PROVIDER_ID = "10000000-0000-4000-8000-000000000001";
export const NAVIGATOR_THREAD_ID = decodeThreadId("00000000-0000-4000-8000-00000000b002");

/** A ready Navigator, on Model A, whose conversation the host has already opened. */
export function navigatorSnapshot(
  overrides: Partial<NavigatorAssistantSnapshot> = {},
): NavigatorAssistantSnapshot {
  return {
    status: "ready",
    settingsTarget: { section: "navigator", setting: "default-model" },
    threadId: NAVIGATOR_THREAD_ID,
    transcript: [],
    defaultProvider: { providerInstanceId: NAVIGATOR_PROVIDER_ID, modelId: "model-a" },
    imageInput: "supported",
    visionReviewer: null,
    ...overrides,
  } as NavigatorAssistantSnapshot;
}

function thread() {
  return {
    id: String(NAVIGATOR_THREAD_ID),
    title: "Navigator",
    lifecycle: "active",
    providerInstanceId: NAVIGATOR_PROVIDER_ID,
    modelId: "model-a",
    researchEnabled: false,
    researchRouting: "automatic",
    personalityInstructions: "Be calm.",
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
}

function providerSnapshot(): ProviderRegistrySnapshot {
  const capability = "supported" as const;
  return {
    defaults: { permissionPersistence: "current-session", version: 1 as never },
    instances: [
      {
        id: NAVIGATOR_PROVIDER_ID as never,
        displayName: "Provider A",
        enabled: true,
        environmentPolicy: "inherit-host",
        version: 1 as never,
        createdAt: now as never,
        updatedAt: now as never,
        driverKind: "opencode",
        configuration: { kind: "opencode-cli", binaryPath: "/usr/local/bin/opencode" },
      },
    ],
    observedStates: [
      {
        instanceId: NAVIGATOR_PROVIDER_ID as never,
        readiness: "ready" as const,
        processState: "running" as const,
        models: [
          {
            id: "model-a" as never,
            displayName: "Model A",
            reasoning: "supported" as const,
            inputModalities: ["text"] as const,
            options: [],
            source: "discovered" as const,
            verification: "verified" as const,
          },
        ],
        capabilities: {
          streaming: capability,
          resume: capability,
          interruption: capability,
          approvals: capability,
          userQuestions: capability,
          reasoning: capability,
          usage: capability,
          toolActivity: capability,
          fileChanges: "unsupported" as const,
          diffs: "unsupported" as const,
          taskProgress: capability,
          nativeChildAgents: "unsupported" as const,
          harnessAutoReview: "unsupported" as const,
          nativeAttachments: capability,
          nativeWebResearch: capability,
          appManagedTools: capability,
          citations: capability,
        },
        observedAt: now as never,
      },
    ],
  };
}

/**
 * What a window lends Navigator, over a Chat host that holds the one empty
 * Navigator thread. `requested` records each thread the surface read.
 */
export function navigatorConversation(requested: string[] = []): NavigatorConversationClients {
  const snapshot = providerSnapshot();
  const folderlessThreadClient = {
    bootstrap: vi.fn(async () =>
      decodeFolderlessThreadBootstrap({
        settings: {
          defaultProviderInstanceId: NAVIGATOR_PROVIDER_ID,
          defaultModelId: "model-a",
          defaultResearchEnabled: false,
          defaultResearchRouting: "automatic",
          defaultPersonalityInstructions: "Be calm.",
          version: 1,
          updatedAt: now,
        },
        threads: [],
      }),
    ),
    thread: vi.fn(async (id: unknown) => {
      requested.push(String(id));
      return decodeFolderlessThreadView({
        thread: thread(),
        turns: [],
        lastSequence: 1,
        contents: [],
        attachments: [],
        citations: [],
        workItems: [],
        workListVersion: 0,
        followUpVersion: 0,
      });
    }),
    subscribe: vi.fn(async function* () {}),
    search: vi.fn(async () => []),
    execute: vi.fn(),
    upload: vi.fn(),
    discard: vi.fn(),
  } as unknown as FolderlessThreadClient;
  return {
    folderlessThreadClient,
    readCursorStore: createFolderlessThreadReadCursorStore(),
    modelGroups: buildModelPickerGroups({
      instances: snapshot.instances,
      observedByInstance: new Map(
        snapshot.observedStates.map((state) => [state.instanceId, state] as const),
      ),
      providerOrder: snapshot.defaults.providerOrder,
      hiddenModels: snapshot.defaults.hiddenModels,
      mode: "chat",
    }),
    providerSnapshot: snapshot,
  };
}

/**
 * A host with nothing waiting on the person and no thread followed, for a test
 * that is not about Navigator's asks.
 */
export const noNavigatorProposals = {
  listProposals: async () => [],
  decideProposal: async () => ({ kind: "navigator-proposal-gone" as const }),
  takeOpens: async () => [],
  listFollowed: async () => [],
  clearFollowed: async () => [],
};
