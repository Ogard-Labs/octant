import { describe, expect, it, vi } from "vitest";
import { createPlaybookClient } from "./playbookClient";
import type { MobileRemoteTransport } from "./mobileInboxClient";

const THREAD = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("the playbook client", () => {
  it("reaches the host through a paired device's authenticated transport", async () => {
    const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(async () =>
      jsonResponse({ runs: [], playbooks: [] }),
    );
    const client = createPlaybookClient({ transport: { hostId: "host", authenticatedFetch } });
    expect(await client.read(THREAD)).toEqual({ runs: [], playbooks: [] });
    expect(authenticatedFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "GET",
        path: "/api/playbooks",
        query: `threadId=${THREAD}`,
      }),
    );
  });

  it("answers a refusal the host did not word as a playbook answer as a refused value with its message", async () => {
    const fetch = vi.fn(async () => jsonResponse({ error: "That command is too large." }, 413));
    const client = createPlaybookClient({
      baseUrl: "http://127.0.0.1:1",
      fetch,
      windowCapability: "cap",
    });
    expect(
      await client.execute({
        kind: "stop-playbook-run",
        threadId: THREAD as never,
        playbookRunId: RUN as never,
      }),
    ).toEqual({ status: "refused", error: "http-413", message: "That command is too large." });
  });

  it("answers an unreachable host as a refused value, never a throw", async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError("offline");
    });
    const client = createPlaybookClient({
      baseUrl: "http://127.0.0.1:1",
      fetch,
      windowCapability: "cap",
    });
    expect(
      await client.execute({
        kind: "stop-playbook-run",
        threadId: THREAD as never,
        playbookRunId: RUN as never,
      }),
    ).toMatchObject({ status: "refused", error: "unreachable" });
  });
});
