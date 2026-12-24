import { describe, expect, it, vi } from "vitest";
import { createSideTaskClient, SideTaskClientFailure } from "./sideTaskClient";

const threadId = "00000000-0000-4000-8000-000000000041";
const sideTaskId = "00000000-0000-4000-8000-000000000042";
const runId = "00000000-0000-4000-8000-000000000043";

function clientAnswering(status: number, body: unknown) {
  const fetch = vi.fn(
    async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }),
  );
  const client = createSideTaskClient({
    baseUrl: "http://127.0.0.1:1",
    fetch: fetch as unknown as typeof globalThis.fetch,
    windowCapability: "capability",
  });
  return { client, fetch };
}

function sentBody(fetch: ReturnType<typeof clientAnswering>["fetch"]): unknown {
  const init = fetch.mock.calls[0]?.[1];
  return JSON.parse(String(init?.body));
}

describe("side task client: starting an agent", () => {
  it("reads a started agent and sends only the confirmation and chosen context", async () => {
    const started = {
      kind: "side-task-agent-started",
      sideTaskId,
      threadId,
      runId,
      title: "Check the release notes",
      startedWith: "fork",
    };
    const { client, fetch } = clientAnswering(200, started);
    await expect(client.start(threadId, sideTaskId, "fork")).resolves.toEqual(started);
    expect(fetch.mock.calls[0]?.[0]).toBe(`http://127.0.0.1:1/api/side-tasks/${threadId}/start`);
    expect(sentBody(fetch)).toEqual({ sideTaskId, confirmed: true, context: "fork" });
  });

  it("carries the person's yes to the outside-content question only when given", async () => {
    const { client, fetch } = clientAnswering(200, {
      kind: "side-task-agent-started",
      sideTaskId,
      threadId,
      runId,
      title: "Check the release notes",
      startedWith: "fresh",
    });
    await client.start(threadId, sideTaskId, undefined, undefined, { allowOutsideContent: true });
    expect(sentBody(fetch)).toEqual({ sideTaskId, confirmed: true, allowOutsideContent: true });
  });

  it("returns an outside-content refusal as a value with the host's question", async () => {
    const refused = {
      kind: "side-task-refused",
      sideTaskId,
      reason: "outside-content",
      message: "Let this thread start helper agents?",
    };
    const { client } = clientAnswering(409, refused);
    await expect(client.start(threadId, sideTaskId)).resolves.toEqual(refused);
  });

  it("throws when the window is not authorized", async () => {
    const { client } = clientAnswering(403, { error: "no" });
    await expect(client.start(threadId, sideTaskId)).rejects.toBeInstanceOf(SideTaskClientFailure);
  });
});
