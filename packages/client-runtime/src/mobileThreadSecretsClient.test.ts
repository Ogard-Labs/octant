import { describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import {
  answerMobileThreadSecretCard,
  listMobileThreadSecretCards,
} from "./mobileThreadSecretsClient";
import { createPairedThreadSecretsClient } from "./pairedThreadSecretsClient";

const threadId = "66000000-0000-4000-8000-000000000001";
const answer = {
  id: "66000000-0000-4000-8000-000000000002",
  action: "decline",
} as const;
const host = (reply: () => Response) => {
  const fetch = vi.fn(async (_request: { readonly body?: unknown; readonly path: string }) =>
    reply(),
  );
  const transport = {
    hostId: "66000000-0000-4000-8000-0000000000ff",
    authenticatedFetch: fetch as unknown as MobileRemoteTransport["authenticatedFetch"],
  };
  return { fetch, transport };
};

describe("secret cards on a paired device", () => {
  it("reads one thread's cards and sends one answer on the device's own path", async () => {
    const { fetch, transport } = host(() => Response.json({ requests: [], active: [] }));
    expect(await listMobileThreadSecretCards({ transport, threadId })).toEqual([]);
    const taken = host(() => Response.json({ status: "accepted" }));
    expect(
      await answerMobileThreadSecretCard({ transport: taken.transport, threadId, answer }),
    ).toEqual({ status: "accepted" });
    const sent = [...fetch.mock.calls, ...taken.fetch.mock.calls].map(([request]) => [
      request.path,
      JSON.parse(String(request.body)),
    ]);
    expect(sent).toEqual([
      ["/api/thread-secrets/paired", { kind: "list", threadId }],
      ["/api/thread-secrets/paired", { kind: "answer", threadId, answer }],
    ]);
  });

  it("tells an answer the host did not take from one whose outcome is not known", async () => {
    const refused = host(() => Response.json({}, { status: 403 }));
    expect(
      await answerMobileThreadSecretCard({ transport: refused.transport, threadId, answer }),
    ).toEqual({ status: "not-taken" });
    await expect(
      listMobileThreadSecretCards({ transport: refused.transport, threadId }),
    ).rejects.toThrow();
    const broken = host(() => Response.json({}, { status: 502 }));
    await expect(
      answerMobileThreadSecretCard({ transport: broken.transport, threadId, answer }),
    ).rejects.toThrow();
  });

  it("reads and answers a paired browser's cards over its session on the same path, with no window capability", async () => {
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) =>
      String(init?.body).includes('"list"')
        ? Response.json({ requests: [], active: [] })
        : Response.json({ status: "accepted" }),
    );
    const client = createPairedThreadSecretsClient({ baseUrl: "http://127.0.0.1", fetch });
    const { signal } = new AbortController();
    expect(await client.read(threadId, signal)).toEqual({ requests: [], active: [] });
    expect(await client.answer(threadId, answer)).toEqual({ status: "accepted" });
    expect(
      fetch.mock.calls.map(([url, init]) => [
        String(url),
        init?.method,
        JSON.parse(String(init?.body)),
        new Headers(init?.headers).has("x-octant-window-capability"),
      ]),
    ).toEqual([
      ["http://127.0.0.1/api/thread-secrets/paired", "POST", { kind: "list", threadId }, false],
      [
        "http://127.0.0.1/api/thread-secrets/paired",
        "POST",
        { kind: "answer", threadId, answer },
        false,
      ],
    ]);
    expect(fetch.mock.calls[0]?.[1]?.signal).toBe(signal);

    const refused = createPairedThreadSecretsClient({
      baseUrl: "http://127.0.0.1",
      fetch: async () => Response.json({ status: "refused" }, { status: 403 }),
    });
    expect(await refused.answer(threadId, answer)).toEqual({ status: "not-taken" });
    await expect(refused.read(threadId)).rejects.toThrow();
    const broken = createPairedThreadSecretsClient({
      baseUrl: "http://127.0.0.1",
      fetch: async () => new Response(null, { status: 502 }),
    });
    await expect(broken.answer(threadId, answer)).rejects.toThrow();
  });
});
