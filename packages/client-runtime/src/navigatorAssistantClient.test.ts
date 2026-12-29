import {
  LOCAL_HOST_ID,
  decodeAgentRunId,
  decodeNavigatorSavedSelectionId,
  decodeProjectId,
  decodeThreadId,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  createNavigatorAssistantClient,
  NavigatorAssistantClientFailure,
} from "./navigatorAssistantClient";

const windowCapability = "C".repeat(43);

const snapshot = {
  status: "ready",
  settingsTarget: { section: "navigator", setting: "default-model" },
  threadId: "9e000000-0000-4000-8000-0000000000cc",
  transcript: [
    { role: "user", text: "Which model do I run on?", createdAt: "2026-08-15T09:00:00.000Z" },
  ],
  defaultProvider: {
    providerInstanceId: "9e000000-0000-4000-8000-0000000000b1",
    modelId: "model-a",
  },
  imageInput: "unknown",
  visionReviewer: null,
} as const;

function client(handler: (url: string, init: RequestInit) => Response) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetch = (async (input: unknown, init: RequestInit = {}) => {
    calls.push({ url: String(input), init });
    return handler(String(input), init);
  }) as unknown as typeof globalThis.fetch;
  return {
    calls,
    client: createNavigatorAssistantClient({
      baseUrl: "http://127.0.0.1:4000",
      fetch,
      windowCapability,
    }),
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("navigatorAssistantClient", () => {
  it("carries the window capability and decodes the host snapshot", async () => {
    const { client: navigatorAssistant, calls } = client(() => json(snapshot));
    const result = await navigatorAssistant.snapshot();
    const call = calls[0];
    if (call === undefined) throw new Error("expected a navigator snapshot request");

    expect(call.url).toBe("http://127.0.0.1:4000/api/navigator-assistant/snapshot");
    expect(new Headers(call.init.headers).get("x-octant-window-capability")).toBe(windowCapability);
    expect(result.status).toBe("ready");
    expect(result.defaultProvider?.modelId).toBe("model-a");
  });

  it("posts one command and decodes the host's result", async () => {
    const { client: navigatorAssistant, calls } = client(() =>
      json({ kind: "conversation-opened", snapshot }),
    );
    const result = await navigatorAssistant.execute({ kind: "open-conversation" });

    expect(calls[0]?.url).toBe("http://127.0.0.1:4000/api/navigator-assistant/commands");
    expect(calls[0]?.init.body).toBe(JSON.stringify({ kind: "open-conversation" }));
    expect(result.kind).toBe("conversation-opened");
  });

  it("keeps the host's category and settings deep link on a refusal", async () => {
    const { client: navigatorAssistant } = client(() =>
      json(
        {
          error: "Navigator has no default model.",
          category: "unconfigured",
          settingsTarget: { section: "navigator", setting: "default-model" },
        },
        409,
      ),
    );

    const failure = await navigatorAssistant
      .execute({ kind: "open-conversation" })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(NavigatorAssistantClientFailure);
    const typed = failure as NavigatorAssistantClientFailure;
    expect(typed.status).toBe(409);
    expect(typed.category).toBe("unconfigured");
    // Without the deep link the renderer could only say "unavailable"; with it
    // the surface can offer the exact fix.
    expect(typed.settingsTarget).toEqual({
      section: "navigator",
      setting: "default-model",
    });
  });

  it("refuses a non-loopback base URL", () => {
    expect(() =>
      createNavigatorAssistantClient({
        baseUrl: "https://example.test",
        fetch: globalThis.fetch,
        windowCapability,
      }),
    ).toThrow(NavigatorAssistantClientFailure);
  });

  it("rejects a host answer that is not a Navigator snapshot", async () => {
    const { client: navigatorAssistant } = client(() => json({ status: "definitely-ready" }));
    await expect(navigatorAssistant.snapshot()).rejects.toThrow();
  });

  it("calls saved following read, browse, save, remove, clear, briefing, and dismiss routes", async () => {
    const projectId = decodeProjectId("9e000000-0000-4000-8000-0000000000f1");
    const selectionId = decodeNavigatorSavedSelectionId(
      `project-conversation:${String(LOCAL_HOST_ID)}:code:${String(projectId)}`,
    );
    const emptyState = {
      kind: "navigator-saved-following-state",
      entries: [],
      uniqueDecisionCount: 0,
      briefing: null,
    };
    const { client: navigatorAssistant, calls } = client((url) => {
      if (url.endsWith("/saved-following/candidates")) {
        return json({ kind: "navigator-saved-candidates", candidates: [] });
      }
      if (url.endsWith("/saved-following/resolve-open")) {
        return json({
          kind: "navigator-saved-open-authorized",
          openTarget: {
            kind: "thread",
            hostId: LOCAL_HOST_ID,
            mode: "code",
            threadId: "9e000000-0000-4000-8000-0000000000f2",
            projectId,
            requestId: "req-42",
            childRunId: "9e000000-0000-4000-8000-0000000000f3",
          },
        });
      }
      return json(emptyState);
    });

    await navigatorAssistant.readSavedFollowing?.();
    await navigatorAssistant.listSavedFollowingCandidates?.();
    await navigatorAssistant.saveFollowing?.({
      kind: "project-conversation",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId,
    });
    await navigatorAssistant.removeSavedFollowing?.(selectionId);
    await navigatorAssistant.clearSavedFollowing?.();
    await navigatorAssistant.requestFollowingBriefing?.();
    await navigatorAssistant.dismissFollowingBriefing?.();
    const resolved = await navigatorAssistant.resolveSavedFollowingOpen?.({
      target: {
        kind: "thread",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        threadId: decodeThreadId("9e000000-0000-4000-8000-0000000000f2"),
        projectId,
        requestId: "req-42",
        childRunId: decodeAgentRunId("9e000000-0000-4000-8000-0000000000f3"),
      },
      decisionId: "child-approval:code:test",
    });
    expect(resolved?.kind).toBe("navigator-saved-open-authorized");

    expect(calls.map((c) => new URL(c.url).pathname)).toEqual([
      "/api/navigator-assistant/saved-following",
      "/api/navigator-assistant/saved-following/candidates",
      "/api/navigator-assistant/saved-following/save",
      "/api/navigator-assistant/saved-following/remove",
      "/api/navigator-assistant/saved-following/clear",
      "/api/navigator-assistant/saved-following/briefing",
      "/api/navigator-assistant/saved-following/briefing/dismiss",
      "/api/navigator-assistant/saved-following/resolve-open",
    ]);
  });
});
