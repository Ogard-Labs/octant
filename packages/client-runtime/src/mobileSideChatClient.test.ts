import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import { openMobileSideChat, prepareMobileSideChatReply } from "./mobileSideChatClient";

const sourceThreadId = "00000000-0000-4000-8000-000000000601";
const sidecarThreadId = "00000000-0000-4000-8000-000000000602";
const turnId = "00000000-0000-4000-8000-000000000603";
const attemptId = "00000000-0000-4000-8000-000000000604";
const asked = { sidecarThreadId, sourceThreadId, turnId, attemptId };

function host(answer: (body: { readonly requestId: string }) => Response) {
  const requests: Array<{ readonly path: string; readonly body: Record<string, unknown> }> = [];
  const transport: MobileRemoteTransport = {
    hostId: "11111111-1111-4111-8111-111111111111",
    authenticatedFetch: async ({ path, body }) => {
      const sent = JSON.parse(String(body)) as Record<string, unknown> & { requestId: string };
      requests.push({ path, body: sent });
      return answer(sent);
    },
  };
  return { requests, transport };
}

const prepared = (requestId: string, reference: Record<string, unknown> = {}) => ({
  kind: "side-chat-draft-prepared",
  requestId,
  reference: { ...asked, sourceMode: "work", answerDigest: "a".repeat(64), ...reference },
  destination: { threadId: sourceThreadId, mode: "work", title: "Checklist", version: 3 },
  text: "Use the north entrance.",
  omissions: [],
});

afterEach(() => vi.useRealTimers());

describe("a Side Chat over a phone's session", () => {
  it("opens the thread's Side Chat on its own narrow path", async () => {
    const { requests, transport } = host(({ requestId }) =>
      Response.json({
        kind: "side-chat-opened",
        requestId,
        sidecar: {
          sourceThreadId,
          sourceMode: "work",
          sidecarThreadId,
          title: "Checklist",
          createdAt: "2026-12-26T10:00:00.000Z",
        },
        created: true,
      }),
    );
    expect(await openMobileSideChat(transport, sourceThreadId)).toMatchObject({
      status: "opened",
      sidecar: { sidecarThreadId },
    });
    expect(requests).toEqual([
      {
        path: "/api/side-chats/commands",
        body: { kind: "open-side-chat", sourceThreadId, requestId: expect.any(String) },
      },
    ]);
  });

  it("tells a computer without the path from one that refused", async () => {
    const old = host(() => new Response("missing", { status: 404 }));
    expect(await openMobileSideChat(old.transport, sourceThreadId)).toEqual({
      status: "unsupported",
    });
    const refused = host(() => Response.json({ error: "no" }, { status: 403 }));
    expect(await openMobileSideChat(refused.transport, sourceThreadId)).toEqual({
      status: "unavailable",
    });
  });

  it("takes a prepared reply only for the thread and reply it asked about", async () => {
    const right = host(({ requestId }) => Response.json(prepared(requestId)));
    expect(await prepareMobileSideChatReply(right.transport, asked)).toMatchObject({
      status: "prepared",
      prepared: { text: "Use the north entrance.", reference: { turnId } },
    });
    for (const reference of [
      { sourceThreadId: attemptId },
      { sidecarThreadId: attemptId },
      { turnId: attemptId },
      { attemptId: turnId },
      { sourceMode: "code" },
    ]) {
      const other = host(({ requestId }) => Response.json(prepared(requestId, reference)));
      expect(await prepareMobileSideChatReply(other.transport, asked)).toEqual({
        status: "unavailable",
      });
    }
    const stray = host(() => Response.json(prepared(attemptId)));
    expect(await prepareMobileSideChatReply(stray.transport, asked)).toEqual({
      status: "unavailable",
    });
  });

  it("gives up on a computer that says nothing", async () => {
    vi.useFakeTimers();
    const silent: MobileRemoteTransport = {
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch: () => new Promise(() => undefined),
    };
    const answer = prepareMobileSideChatReply(silent, asked);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await answer).toEqual({ status: "unavailable" });
  });
});
