import { describe, expect, it } from "vitest";
import { LOCAL_HOST_ID } from "./host";
import {
  BOT_AVATAR_COLORS,
  decodeNavigatorAssistantCommand,
  decodeNavigatorAssistantCommandResult,
  decodeNavigatorAssistantFailure,
  decodeNavigatorAssistantSettings,
  decodeNavigatorAssistantSnapshot,
  decodeNavigatorBriefing,
  decodeNavigatorResolveOpenInput,
  decodeNavigatorResolveOpenResult,
  decodeNavigatorSavedEntry,
  decodeNavigatorSavedFollowingState,
  decodeNavigatorSavedSelectionSaved,
  decodeNavigatorSavedTarget,
} from "./navigatorAssistant";

const modelRef = {
  providerInstanceId: "00000000-0000-4000-8000-00000000b001",
  modelId: "vision-model",
} as const;

const TIMESTAMP = "2026-08-15T09:00:00.000Z";

describe("NavigatorAssistantSettings", () => {
  it("decodes the empty section with both roles absent", () => {
    const settings = decodeNavigatorAssistantSettings({});
    expect(settings.avatar).toBeUndefined();
    expect(settings.avatarColor).toBeUndefined();
    expect(settings.defaultProvider).toBeUndefined();
    expect(settings.visionReviewer).toBeUndefined();
  });

  it("accepts a bundled avatar or an explicit reset without configuring a model", () => {
    for (const avatar of ["scout", "wisp", "sprout", null]) {
      expect(decodeNavigatorAssistantSettings({ avatar })).toEqual({ avatar });
    }
    for (const avatar of ["unknown", "https://example.org/icon.svg", { svg: "<svg/>" }]) {
      expect(() => decodeNavigatorAssistantSettings({ avatar })).toThrow();
    }
  });

  it("allows a theme color or Automatic on the original robot and rejects arbitrary CSS", () => {
    for (const avatarColor of [...BOT_AVATAR_COLORS, null]) {
      expect(decodeNavigatorAssistantSettings({ avatarColor })).toEqual({ avatarColor });
    }
    for (const avatarColor of ["unknown", "#00ffaa", "var(--color)", 123]) {
      expect(() => decodeNavigatorAssistantSettings({ avatarColor })).toThrow();
    }
  });

  it("decodes configured roles and rejects partial or excess shapes", () => {
    expect(
      decodeNavigatorAssistantSettings({ defaultProvider: modelRef, visionReviewer: modelRef }),
    ).toEqual({ defaultProvider: modelRef, visionReviewer: modelRef });
    expect(() =>
      decodeNavigatorAssistantSettings({ defaultProvider: { modelId: "vision-model" } }),
    ).toThrow();
    expect(() => decodeNavigatorAssistantSettings({ fallbackProvider: modelRef })).toThrow();
  });
});

describe("NavigatorAssistantSnapshot", () => {
  it("decodes an honest unconfigured snapshot with its settings target", () => {
    const snapshot = decodeNavigatorAssistantSnapshot({
      status: "unconfigured",
      settingsTarget: { section: "navigator", setting: "default-model" },
      threadId: null,
      transcript: [],
      defaultProvider: null,
      imageInput: "unknown",
      visionReviewer: null,
    });
    expect(snapshot.status).toBe("unconfigured");
    expect(snapshot.settingsTarget.section).toBe("navigator");
    // An unconfigured Navigator has no conversation, which is a different
    // fact from a configured one whose conversation is still empty.
    expect(snapshot.transcript).toEqual([]);
  });

  it("decodes the bound conversation every Navigator surface reads", () => {
    const snapshot = decodeNavigatorAssistantSnapshot({
      status: "ready",
      settingsTarget: { section: "navigator", setting: "default-model" },
      threadId: "00000000-0000-4000-8000-00000000b002",
      transcript: [
        { role: "user", text: "Where do I set the default model?", createdAt: TIMESTAMP },
        { role: "assistant", text: "Settings › Navigator.", createdAt: TIMESTAMP },
      ],
      defaultProvider: modelRef,
      imageInput: "supported",
      visionReviewer: null,
    });
    expect(snapshot.transcript.map((message) => message.role)).toEqual(["user", "assistant"]);
  });

  it("rejects a snapshot claiming readiness states outside the contract", () => {
    expect(() =>
      decodeNavigatorAssistantSnapshot({
        status: "maybe",
        settingsTarget: { section: "navigator" },
        threadId: null,
        transcript: [],
        defaultProvider: null,
        imageInput: "unknown",
        visionReviewer: null,
      }),
    ).toThrow();
    expect(() =>
      decodeNavigatorAssistantSnapshot({
        status: "ready",
        settingsTarget: { section: "navigator" },
        threadId: null,
        transcript: [],
        defaultProvider: modelRef,
        imageInput: "assumed-supported",
        visionReviewer: null,
      }),
    ).toThrow();
  });
});

describe("NavigatorAssistantCommand", () => {
  it("decodes the one open-conversation command and rejects everything else", () => {
    expect(decodeNavigatorAssistantCommand({ kind: "open-conversation" })).toEqual({
      kind: "open-conversation",
    });
    // A command cannot carry a turn: turns are sent through Chat.
    expect(() =>
      decodeNavigatorAssistantCommand({ kind: "open-conversation", prompt: "hello" }),
    ).toThrow();
    expect(() => decodeNavigatorAssistantCommand({ kind: "mutate-settings" })).toThrow();
  });
});

describe("NavigatorAssistantCommandResult and failures", () => {
  it("decodes a conversation-opened result carrying the refreshed snapshot", () => {
    const result = decodeNavigatorAssistantCommandResult({
      kind: "conversation-opened",
      snapshot: {
        status: "ready",
        settingsTarget: { section: "navigator" },
        threadId: "00000000-0000-4000-8000-00000000b002",
        transcript: [],
        defaultProvider: modelRef,
        imageInput: "supported",
        visionReviewer: null,
      },
    });
    expect(result.snapshot.status).toBe("ready");
  });

  it("decodes an unconfigured failure with the settings deep link", () => {
    const failure = decodeNavigatorAssistantFailure({
      category: "unconfigured",
      message: "Navigator has no default model. Choose one in Settings.",
      settingsTarget: { section: "navigator", setting: "default-model" },
    });
    expect(failure.category).toBe("unconfigured");
    expect(failure.settingsTarget?.setting).toBe("default-model");
    expect(() =>
      decodeNavigatorAssistantFailure({ category: "mystery", message: "nope" }),
    ).toThrow();
  });
});

describe("Navigator saved following contracts", () => {
  const projectId = "00000000-0000-4000-8000-00000000b010";
  const threadId = "00000000-0000-4000-8000-00000000b011";

  it("decodes thread and permanent Project conversation targets and ID-only journal events", () => {
    const threadTarget = decodeNavigatorSavedTarget({
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId,
      threadId,
    });
    const projectConvTarget = decodeNavigatorSavedTarget({
      kind: "project-conversation",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId,
    });
    expect(threadTarget.kind).toBe("thread");
    expect(projectConvTarget.kind).toBe("project-conversation");

    const savedEvent = decodeNavigatorSavedSelectionSaved({
      selectionId: `project-conversation:${String(LOCAL_HOST_ID)}:code:${projectId}`,
      target: projectConvTarget,
      savedAt: TIMESTAMP,
    });
    expect(savedEvent.target.kind).toBe("project-conversation");
    // Excess properties like titles or project names are strictly refused on journal events.
    expect(() =>
      decodeNavigatorSavedSelectionSaved({
        selectionId: `project-conversation:${String(LOCAL_HOST_ID)}:code:${projectId}`,
        target: projectConvTarget,
        savedAt: TIMESTAMP,
        title: "Leaked title",
      }),
    ).toThrow();
  });

  it("forbids title, Project name, and progress fields on unavailable entries", () => {
    const target = decodeNavigatorSavedTarget({
      kind: "project-conversation",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId,
    });
    const unavailable = decodeNavigatorSavedEntry({
      access: "unavailable",
      selectionId: `project-conversation:${String(LOCAL_HOST_ID)}:code:${projectId}`,
      target,
      savedAt: TIMESTAMP,
      state: "unavailable",
      reason: "Access unavailable",
    });
    expect(unavailable.access).toBe("unavailable");

    expect(() =>
      decodeNavigatorSavedEntry({
        access: "unavailable",
        selectionId: `project-conversation:${String(LOCAL_HOST_ID)}:code:${projectId}`,
        target,
        savedAt: TIMESTAMP,
        state: "unavailable",
        reason: "Access unavailable",
        projectName: "Secret Project",
      }),
    ).toThrow();

    const emptyState = decodeNavigatorSavedFollowingState({
      kind: "navigator-saved-following-state",
      entries: [unavailable],
      uniqueDecisionCount: 0,
      briefing: null,
    });
    expect(emptyState.entries).toHaveLength(1);
  });

  it("preserves requestId and childRunId on briefing decisions and open recheck payloads", () => {
    const childRunId = "00000000-0000-4000-8000-00000000b099";
    const selectionId = `thread:${String(LOCAL_HOST_ID)}:code:${threadId}`;
    const briefing = decodeNavigatorBriefing({
      generatedAt: TIMESTAMP,
      decisions: [
        {
          decisionId: `child-approval:code:${threadId}:${childRunId}:Approve write`,
          kind: "approval",
          prompt: "Approve write",
          requestedAt: TIMESTAMP,
          origin: {
            hostId: LOCAL_HOST_ID,
            hostName: "This Mac",
            mode: "code",
            projectId,
            projectName: "Octant",
            threadId,
            threadTitle: "Draft release notes",
            requestId: "req-123",
            childRunId,
          },
          sourceSelectionIds: [selectionId],
        },
      ],
      blockers: [],
      updates: [],
      unavailableCount: 0,
      staleCount: 0,
    });
    expect(briefing.decisions[0]?.origin.requestId).toBe("req-123");
    expect(String(briefing.decisions[0]?.origin.childRunId)).toBe(childRunId);

    const resolveInput = decodeNavigatorResolveOpenInput({
      target: {
        kind: "thread",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        threadId,
        projectId,
        requestId: "req-123",
        childRunId,
      },
      decisionId: briefing.decisions[0]!.decisionId,
    });
    expect(resolveInput.target.kind).toBe("thread");

    const authorized = decodeNavigatorResolveOpenResult({
      kind: "navigator-saved-open-authorized",
      openTarget: resolveInput.target,
    });
    expect(authorized.kind).toBe("navigator-saved-open-authorized");

    const refused = decodeNavigatorResolveOpenResult({
      kind: "navigator-saved-open-unavailable",
      state: "unavailable",
      reason: "Access unavailable",
      stateSnapshot: {
        kind: "navigator-saved-following-state",
        entries: [],
        uniqueDecisionCount: 0,
        briefing: null,
      },
    });
    expect(refused.kind).toBe("navigator-saved-open-unavailable");
  });
});
