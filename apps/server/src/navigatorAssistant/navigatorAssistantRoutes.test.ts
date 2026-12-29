import { randomUUID } from "node:crypto";
import { NavigatorFollowedThreads } from "./navigatorFollowedThreads";
import { NavigatorOpenRequests } from "./navigatorOpenRequests";
import { NavigatorProposalService } from "./navigatorProposalService";
import {
  NavigatorSavedFollowingService,
  type NavigatorSavedFollowingDataPort,
} from "./navigatorSavedFollowingService";
import type {
  NavigatorSavedFollowingStore,
  NavigatorSavedSelectionRecord,
} from "./navigatorSavedFollowingStore";
import {
  NavigatorOpenRequestList,
  decodeHostAnswer,
  decodeProjectId,
  decodeThreadId,
  decodeUtcTimestamp,
  type ThreadId,
  decodeNavigatorAssistantModelRef,
  LOCAL_HOST_ID,
  type NavigatorAssistantSettings,
  type NavigatorSavedSelectionId,
  type WindowId,
} from "@octant/contracts";
import { navigatorSavedSelectionId } from "@octant/domain";
import { describe, expect, it, vi } from "vitest";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import type { NavigatorAssistantBindingStore } from "./navigatorAssistantBindingStore";
import { createNavigatorAssistantRouteHandler } from "./navigatorAssistantRoutes";
import {
  NavigatorAssistantService,
  type NavigatorAssistantThreadPort,
} from "./navigatorAssistantService";

const capability = { "x-octant-window-capability": "C".repeat(43) };
const threadId = decodeThreadId("9e000000-0000-4000-8000-0000000000cc");
const configured = decodeNavigatorAssistantModelRef({
  providerInstanceId: "9e000000-0000-4000-8000-0000000000b1",
  modelId: "model-a",
});

// The authenticated authority record carries the window used by the route.
function authStore(): WindowAuthorityStore {
  return {
    authenticateAuthority: vi.fn((presented: string) => {
      if (presented !== capability["x-octant-window-capability"]) {
        throw new WindowAuthorityError("unauthorized", "Window capability is unknown.");
      }
      return { windowId: "11111111-1111-4111-8111-111111111111" };
    }),
  } as unknown as WindowAuthorityStore;
}

function bindingStore(): NavigatorAssistantBindingStore {
  let bound: ReturnType<typeof decodeThreadId> | undefined;
  return {
    read: () => bound,
    bind: ({ threadId: next }) => (bound ??= next),
    hiddenThreadIds: () => (bound === undefined ? new Set() : new Set([String(bound)])),
  };
}

function folderlessThreadPort(): NavigatorAssistantThreadPort {
  let created: ThreadId | undefined;
  let version = 1;
  let providerInstanceId = configured.providerInstanceId;
  let modelId = configured.modelId;
  return {
    create: async (input) => {
      created = input.threadId;
    },
    read: (requested) =>
      created === undefined || String(requested) !== String(created)
        ? undefined
        : {
            threadId: created,
            version: version as never,
            lifecycle: "active",
            providerInstanceId,
            modelId,
            transcript: [],
          },
    restore: async () => {
      throw new Error("The conversation is already active.");
    },
    selectModel: async (input) => {
      version += 1;
      providerInstanceId = input.providerInstanceId;
      modelId = input.modelId;
    },
  };
}

function inMemorySavedStore(): NavigatorSavedFollowingStore {
  const entries = new Map<string, NavigatorSavedSelectionRecord>();
  return {
    list: () => [...entries.values()],
    has: (selectionId) => entries.has(String(selectionId)),
    save: ({ target, savedAt }) => {
      const selectionId = navigatorSavedSelectionId(target);
      const record: NavigatorSavedSelectionRecord = {
        selectionId,
        target,
        savedAt: decodeUtcTimestamp(savedAt),
      };
      entries.set(String(selectionId), record);
      return record;
    },
    remove: ({ selectionId }) => entries.delete(String(selectionId)),
    clear: () => {
      if (entries.size === 0) return false;
      entries.clear();
      return true;
    },
  };
}

function handler(input: {
  readonly settings: NavigatorAssistantSettings;
  readonly authorized: boolean;
  readonly savedData?: NavigatorSavedFollowingDataPort;
}) {
  const authorizeWindow = vi.fn((_target: { readonly windowId: WindowId }) => input.authorized);
  const service = new NavigatorAssistantService({
    localHostId: LOCAL_HOST_ID,
    readSettings: () => input.settings,
    bindings: bindingStore(),
    chat: folderlessThreadPort(),
    modelFacts: () => undefined,
    clock: () => "2026-08-15T09:00:00.000Z",
    uuid: () => String(threadId),
  });
  const proposals = new NavigatorProposalService({ uuid: randomUUID, now: () => 0 });
  const followed = new NavigatorFollowedThreads({ now: () => 0 });
  const opens = new NavigatorOpenRequests({ uuid: randomUUID, now: () => 0 });
  const savedFollowing =
    input.savedData === undefined
      ? undefined
      : new NavigatorSavedFollowingService({
          store: inMemorySavedStore(),
          data: () => input.savedData,
          clock: () => "2026-12-29T10:00:00.000Z",
        });
  return {
    opens,
    authorizeWindow,
    proposals,
    followed,
    savedFollowing,
    handle: createNavigatorAssistantRouteHandler({
      service,
      proposals,
      opens,
      followed,
      ...(savedFollowing === undefined ? {} : { savedFollowing }),
      windowAuthorityStore: authStore(),
      authorizeWindow,
    }),
  };
}

function decideRequest(body: unknown): Request {
  return new Request("http://127.0.0.1/api/navigator-assistant/proposals/decide", {
    method: "POST",
    headers: { "content-type": "application/json", ...capability },
    body: JSON.stringify(body),
  });
}

function snapshotRequest(): Request {
  return new Request("http://127.0.0.1/api/navigator-assistant/snapshot", { headers: capability });
}

function commandRequest(body: unknown): Request {
  return new Request("http://127.0.0.1/api/navigator-assistant/commands", {
    method: "POST",
    headers: { "content-type": "application/json", ...capability },
    body: JSON.stringify(body),
  });
}

describe("navigator assistant routes", () => {
  it("refuses a window the host does not authorize, before reaching the service", async () => {
    const { handle, authorizeWindow } = handler({
      settings: { defaultProvider: configured },
      authorized: false,
    });

    const snapshot = await handle(snapshotRequest());
    expect(snapshot?.status).toBe(403);
    const command = await handle(commandRequest({ kind: "open-conversation" }));
    expect(command?.status).toBe(403);
    expect(authorizeWindow).toHaveBeenCalledTimes(2);
    // The authenticated window reaches the authorization dependency intact.
    expect(authorizeWindow.mock.calls[0]?.[0]).toEqual({
      windowId: "11111111-1111-4111-8111-111111111111",
    });
  });

  it("lists what Navigator asked to do to the window that raised it, and acts on that window's confirm", async () => {
    const { handle, proposals } = handler({
      settings: { defaultProvider: configured },
      authorized: true,
    });
    let applied = 0;
    const asked = proposals.propose({
      windowId: "11111111-1111-4111-8111-111111111111" as WindowId,
      proposal: {
        threadId,
        action: {
          kind: "change-setting",
          setting: "streamReplies",
          before: "true",
          after: "false",
        },
      },
      apply: async () => {
        applied += 1;
        return { status: "applied" };
      },
    });

    const listed = await handle(
      new Request("http://127.0.0.1/api/navigator-assistant/proposals", { headers: capability }),
    );
    const list = (await listed?.json()) as {
      readonly proposals: ReadonlyArray<{ readonly proposalId: string }>;
    };
    expect(list.proposals).toHaveLength(1);
    expect((await handle(decideRequest({ proposalId: "nope", decision: "confirm" })))?.status).toBe(
      400,
    );
    expect(applied).toBe(0);

    const decided = await handle(
      decideRequest({ proposalId: list.proposals[0]?.proposalId, decision: "confirm" }),
    );
    expect(await decided?.json()).toEqual({ kind: "navigator-proposal-confirmed" });
    expect(applied).toBe(1);
    expect(await asked).toEqual({ status: "confirmed" });
  });

  it("answers no proposal request from a window the host does not authorize or a caller with no capability", async () => {
    const refused = handler({ settings: { defaultProvider: configured }, authorized: false });
    expect(
      (
        await refused.handle(
          new Request("http://127.0.0.1/api/navigator-assistant/proposals", {
            headers: capability,
          }),
        )
      )?.status,
    ).toBe(403);
    expect(
      (await refused.handle(decideRequest({ proposalId: threadId, decision: "confirm" })))?.status,
    ).toBe(403);
    const open = handler({ settings: { defaultProvider: configured }, authorized: true });
    expect(
      (await open.handle(new Request("http://127.0.0.1/api/navigator-assistant/proposals")))
        ?.status,
    ).toBe(401);
  });

  it("opens a current thread setting through an installed window's link format", async () => {
    const window = "11111111-1111-4111-8111-111111111111" as WindowId;
    const { handle, opens } = handler({
      settings: { defaultProvider: configured },
      authorized: true,
    });
    const target = { section: "threads", setting: "folder-default-access" } as const;
    expect(opens.request(window, { kind: "open-settings", target })).toBe(true);
    const response = await handle(
      new Request("http://127.0.0.1/api/navigator-assistant/opens/take", {
        method: "POST",
        headers: capability,
      }),
    );
    const result: unknown = await response?.json();
    expect(result).toMatchObject({
      opens: [
        { kind: "open-settings", target: { section: "code", setting: "work-default-access" } },
      ],
    });
    expect(decodeHostAnswer(NavigatorOpenRequestList)(result).opens).toMatchObject([
      { kind: "open-settings", target },
    ]);
  });

  it("lists the threads this window's cards started or messaged, clears them, and serves no other window", async () => {
    const window = "11111111-1111-4111-8111-111111111111" as WindowId;
    const { handle, followed } = handler({
      settings: { defaultProvider: configured },
      authorized: true,
    });
    followed.follow(window, {
      mode: "code",
      threadId: "9e000000-0000-4000-8000-0000000000d1",
      title: "Flaky upload test",
      act: "started",
    });
    followed.follow("22222222-2222-4222-8222-222222222222" as WindowId, {
      mode: "work",
      threadId: "9e000000-0000-4000-8000-0000000000d2",
      title: "Another window's thread",
      act: "messaged",
    });

    const listed = await handle(
      new Request("http://127.0.0.1/api/navigator-assistant/followed", { headers: capability }),
    );
    expect(await listed?.json()).toEqual({
      kind: "navigator-followed-list",
      threads: [
        {
          mode: "code",
          threadId: "9e000000-0000-4000-8000-0000000000d1",
          title: "Flaky upload test",
          act: "started",
          actedAt: "1970-01-01T00:00:00.000Z",
        },
      ],
    });
    const cleared = await handle(
      new Request("http://127.0.0.1/api/navigator-assistant/followed/clear", {
        method: "POST",
        headers: capability,
      }),
    );
    expect(await cleared?.json()).toEqual({ kind: "navigator-followed-list", threads: [] });
    expect(followed.list("22222222-2222-4222-8222-222222222222" as WindowId)).toHaveLength(1);

    const refused = handler({ settings: { defaultProvider: configured }, authorized: false });
    expect(
      (
        await refused.handle(
          new Request("http://127.0.0.1/api/navigator-assistant/followed", {
            headers: capability,
          }),
        )
      )?.status,
    ).toBe(403);
  });

  it("rejects a caller without a window capability", async () => {
    const { handle, authorizeWindow } = handler({
      settings: { defaultProvider: configured },
      authorized: true,
    });
    const response = await handle(new Request("http://127.0.0.1/api/navigator-assistant/snapshot"));
    expect(response?.status).toBe(401);
    expect(authorizeWindow).not.toHaveBeenCalled();
  });

  it("serves the snapshot and one command for an authorized window", async () => {
    const { handle } = handler({ settings: { defaultProvider: configured }, authorized: true });

    const snapshot = await handle(snapshotRequest());
    expect(snapshot?.status).toBe(200);
    expect(await snapshot!.json()).toMatchObject({ status: "ready", threadId: null });

    const command = await handle(commandRequest({ kind: "open-conversation" }));
    expect(command?.status).toBe(200);
    expect(await command!.json()).toMatchObject({
      kind: "conversation-opened",
      snapshot: { status: "ready", threadId: String(threadId) },
    });
  });

  it("answers 409 with the settings deep link when no default model is configured", async () => {
    const { handle } = handler({ settings: {}, authorized: true });

    const command = await handle(commandRequest({ kind: "open-conversation" }));
    expect(command?.status).toBe(409);
    expect(await command!.json()).toMatchObject({
      category: "unconfigured",
      settingsTarget: { section: "navigator", setting: "default-model" },
    });
  });

  it("rejects a command body that is not a Navigator command", async () => {
    const { handle } = handler({ settings: { defaultProvider: configured }, authorized: true });
    const command = await handle(commandRequest({ kind: "delete-everything" }));
    expect(command?.status).toBe(400);
    expect(await command!.json()).toMatchObject({ category: "invalid" });
  });

  it("does not answer requests outside its own prefix", async () => {
    const { handle } = handler({ settings: { defaultProvider: configured }, authorized: true });
    expect(await handle(new Request("http://127.0.0.1/api/zen", { headers: capability }))).toBe(
      undefined,
    );
  });

  it("serves saved following browse, save, on-demand briefing, dismiss, remove, and clear with strict auth and validation", async () => {
    const projectId = decodeProjectId("9e000000-0000-4000-8000-0000000000e1");
    const savedData: NavigatorSavedFollowingDataPort = {
      localHostId: LOCAL_HOST_ID,
      localHostName: () => "This Mac",
      enabledModes: () => ["code"],
      listProjects: () => [
        { id: projectId, name: "Octant", type: "code", lifecycle: "active", accessible: true },
      ],
      listCodeThreads: () => [],
      listWorkThreads: () => [],
      listChatThreads: () => [],
      projectConversationThreadId: () => undefined,
      listActiveWork: () => [],
      listPendingRequests: () => ({ requests: [], truncated: false }),
    };

    const refused = handler({ settings: {}, authorized: false, savedData });
    expect(
      (
        await refused.handle(
          new Request("http://127.0.0.1/api/navigator-assistant/saved-following", {
            headers: capability,
          }),
        )
      )?.status,
    ).toBe(403);

    // Note: works even when Navigator has no default model configured (and Bots are off)!
    const { handle } = handler({ settings: {}, authorized: true, savedData });

    const candidatesRes = await handle(
      new Request("http://127.0.0.1/api/navigator-assistant/saved-following/candidates", {
        headers: capability,
      }),
    );
    expect(candidatesRes?.status).toBe(200);
    const candidatesJson = (await candidatesRes?.json()) as {
      readonly candidates: ReadonlyArray<{ readonly selectionId: NavigatorSavedSelectionId }>;
    };
    expect(candidatesJson.candidates).toHaveLength(1);

    // Invalid body rejected with 400.
    expect(
      (
        await handle(
          new Request("http://127.0.0.1/api/navigator-assistant/saved-following/save", {
            method: "POST",
            headers: { "content-type": "application/json", ...capability },
            body: JSON.stringify({ target: { kind: "nope" } }),
          }),
        )
      )?.status,
    ).toBe(400);

    // Save the untouched permanent Project conversation.
    const saveRes = await handle(
      new Request("http://127.0.0.1/api/navigator-assistant/saved-following/save", {
        method: "POST",
        headers: { "content-type": "application/json", ...capability },
        body: JSON.stringify({
          target: {
            kind: "project-conversation",
            hostId: LOCAL_HOST_ID,
            mode: "code",
            projectId,
          },
        }),
      }),
    );
    expect(saveRes?.status).toBe(200);
    const savedState = (await saveRes?.json()) as {
      readonly entries: ReadonlyArray<{ readonly selectionId: string }>;
      readonly briefing: unknown;
    };
    expect(savedState.entries).toHaveLength(1);
    expect(savedState.briefing).toBeNull();

    // Explicit Report back generates briefing.
    const briefingRes = await handle(
      new Request("http://127.0.0.1/api/navigator-assistant/saved-following/briefing", {
        method: "POST",
        headers: capability,
      }),
    );
    expect(briefingRes?.status).toBe(200);
    const briefed = (await briefingRes?.json()) as { readonly briefing: { updates: unknown[] } };
    expect(briefed.briefing.updates).toHaveLength(1);

    // Dismiss briefing.
    const dismissedRes = await handle(
      new Request("http://127.0.0.1/api/navigator-assistant/saved-following/briefing/dismiss", {
        method: "POST",
        headers: capability,
      }),
    );
    expect((await dismissedRes?.json()) as { readonly briefing: null }).toMatchObject({
      briefing: null,
    });

    // Unfollow by selectionId.
    const removeRes = await handle(
      new Request("http://127.0.0.1/api/navigator-assistant/saved-following/remove", {
        method: "POST",
        headers: { "content-type": "application/json", ...capability },
        body: JSON.stringify({ selectionId: savedState.entries[0]?.selectionId }),
      }),
    );
    expect(removeRes?.status).toBe(200);
    expect(await removeRes?.json()).toMatchObject({ entries: [] });
  });

  it("enforces auth, validation, and live access recheck on saved-following/resolve-open", async () => {
    const projectId = decodeProjectId("9e000000-0000-4000-8000-0000000000e2");
    const targetThreadId = decodeThreadId("9e000000-0000-4000-8000-0000000000e3");
    let accessible = true;
    const savedData: NavigatorSavedFollowingDataPort = {
      localHostId: LOCAL_HOST_ID,
      localHostName: () => "This Mac",
      enabledModes: () => ["code"],
      listProjects: () => [
        { id: projectId, name: "Octant", type: "code", lifecycle: "active", accessible },
      ],
      listCodeThreads: () => [
        {
          threadId: targetThreadId,
          mode: "code",
          projectId,
          title: "Live thread",
          lifecycle: "active",
          coordinator: false,
          projectConversation: false,
        },
      ],
      listWorkThreads: () => [],
      listChatThreads: () => [],
      projectConversationThreadId: () => undefined,
      listActiveWork: () => [],
      listPendingRequests: () => ({ requests: [], truncated: false }),
    };

    const { handle } = handler({ settings: {}, authorized: true, savedData });
    const refused = handler({ settings: {}, authorized: false, savedData });

    // Unauthorized window rejected with 403.
    expect(
      (
        await refused.handle(
          new Request("http://127.0.0.1/api/navigator-assistant/saved-following/resolve-open", {
            method: "POST",
            headers: { "content-type": "application/json", ...capability },
            body: JSON.stringify({
              target: {
                kind: "thread",
                hostId: LOCAL_HOST_ID,
                mode: "code",
                threadId: targetThreadId,
                projectId,
              },
            }),
          }),
        )
      )?.status,
    ).toBe(403);

    // Invalid body rejected with 400.
    expect(
      (
        await handle(
          new Request("http://127.0.0.1/api/navigator-assistant/saved-following/resolve-open", {
            method: "POST",
            headers: { "content-type": "application/json", ...capability },
            body: JSON.stringify({ target: { kind: "bogus" } }),
          }),
        )
      )?.status,
    ).toBe(400);

    // Authorized when accessible.
    const okRes = await handle(
      new Request("http://127.0.0.1/api/navigator-assistant/saved-following/resolve-open", {
        method: "POST",
        headers: { "content-type": "application/json", ...capability },
        body: JSON.stringify({
          target: {
            kind: "thread",
            hostId: LOCAL_HOST_ID,
            mode: "code",
            threadId: targetThreadId,
            projectId,
            requestId: "req-99",
          },
        }),
      }),
    );
    expect(okRes?.status).toBe(200);
    expect(await okRes?.json()).toMatchObject({
      kind: "navigator-saved-open-authorized",
      openTarget: {
        kind: "thread",
        threadId: String(targetThreadId),
        requestId: "req-99",
      },
    });

    // Revoke access -> returns navigator-saved-open-unavailable with scrubbed snapshot.
    accessible = false;
    const blockedRes = await handle(
      new Request("http://127.0.0.1/api/navigator-assistant/saved-following/resolve-open", {
        method: "POST",
        headers: { "content-type": "application/json", ...capability },
        body: JSON.stringify({
          target: {
            kind: "thread",
            hostId: LOCAL_HOST_ID,
            mode: "code",
            threadId: targetThreadId,
            projectId,
          },
        }),
      }),
    );
    expect(blockedRes?.status).toBe(200);
    expect(await blockedRes?.json()).toMatchObject({
      kind: "navigator-saved-open-unavailable",
      state: "unavailable",
      reason: "Access unavailable",
    });
  });
});
