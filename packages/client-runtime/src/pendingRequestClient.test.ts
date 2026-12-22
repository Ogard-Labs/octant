import type { PendingRequestList } from "@octant/contracts";
import {
  PENDING_REQUEST_APPROVAL_SUBJECTS_MEDIA_TYPE,
  PENDING_REQUEST_DECISIONS_MEDIA_TYPE,
  WORKFLOW_QUESTIONS_READ,
} from "@octant/contracts/pending-requests";
import { describe, expect, it, vi } from "vitest";
import { PendingRequestClientFailure, createPendingRequestClient } from "./pendingRequestClient";

const baseUrl = "http://127.0.0.1:13773";
const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const headers = {
  accept: PENDING_REQUEST_APPROVAL_SUBJECTS_MEDIA_TYPE,
  "x-octant-window-capability": capability,
};

const list = {
  requests: [
    {
      mode: "work",
      kind: "approval",
      projectId: "00000000-0000-4000-8000-000000000901",
      threadId: "00000000-0000-4000-8000-000000000902",
      threadTitle: "Quarterly report",
      text: "Run `bun install`.",
      requestedAt: "2026-10-06T08:00:00.000Z",
      answer: { requestId: "00000000-0000-4000-8000-000000000903", expectedVersion: 1 },
    },
  ],
  truncated: false,
} as unknown as PendingRequestList;

describe("createPendingRequestClient", () => {
  it("reads the window's pending requests with its capability", async () => {
    const fetch = vi.fn(async () => Response.json(list));
    const client = createPendingRequestClient({ baseUrl, fetch, windowCapability: capability });
    await expect(client.list()).resolves.toEqual(list);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/pending-requests?reads=${WORKFLOW_QUESTIONS_READ}`,
      {
        method: "GET",
        headers,
      },
    );
  });

  it("opts in to historical decisions in one thread and records an outcome without submitting an answer", async () => {
    const fetch = vi.fn(async () => Response.json(list));
    const client = createPendingRequestClient({ baseUrl, fetch, windowCapability: capability });
    const threadId = "00000000-0000-4000-8000-000000000902";
    const change = { key: "a".repeat(64), threadId, outcome: "dismissed" as const };
    await expect(client.listDecisions?.(threadId)).resolves.toEqual(list);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/pending-requests?threadId=${threadId}&reads=${WORKFLOW_QUESTIONS_READ}`,
      { method: "GET", headers: { ...headers, accept: PENDING_REQUEST_DECISIONS_MEDIA_TYPE } },
    );
    await expect(client.resolveDecision?.(change)).resolves.toBe(true);
    expect(fetch).toHaveBeenLastCalledWith(`${baseUrl}/api/pending-requests/defer`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-octant-window-capability": capability },
      body: JSON.stringify(change),
    });
  });

  it("falls back to the legacy list when an older remote listener refuses the query", async () => {
    const fetch = vi.fn(async (input: string | URL | Request) =>
      String(input).includes("?")
        ? new Response("not found", { status: 404 })
        : Response.json(list),
    );
    const client = createPendingRequestClient({
      baseUrl: "https://octant.example",
      fetch,
      windowCapability: capability,
    });
    await expect(client.listDecisions?.()).resolves.toEqual(list);
    await expect(client.list()).resolves.toEqual(list);
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      `https://octant.example/api/pending-requests?reads=${WORKFLOW_QUESTIONS_READ}`,
      "https://octant.example/api/pending-requests",
      "https://octant.example/api/pending-requests",
    ]);
  });

  it("a newer client of an older host reads again without the word, and keeps doing so", async () => {
    const fetch = vi.fn(async (input: string | URL | Request) =>
      String(input).includes("reads=")
        ? Response.json(
            { code: "invalid", message: "Pending request reads take no parameters." },
            { status: 400 },
          )
        : Response.json(list),
    );
    const client = createPendingRequestClient({ baseUrl, fetch, windowCapability: capability });
    await expect(client.list()).resolves.toEqual(list);
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      `${baseUrl}/api/pending-requests?reads=${WORKFLOW_QUESTIONS_READ}`,
      `${baseUrl}/api/pending-requests`,
    ]);
    await expect(client.list()).resolves.toEqual(list);
    expect(fetch.mock.calls.map(([url]) => String(url)).slice(2)).toEqual([
      `${baseUrl}/api/pending-requests`,
    ]);
  });

  it.each([
    [
      "a well-formed failure",
      () => Response.json({ code: "invalid", message: "No." }, { status: 404 }),
    ],
    ["a body that is not a failure", () => new Response("not found", { status: 404 })],
  ])(
    "reads again without the word when an older host's remote listener answers 404 with %s",
    async (_body, notFound) => {
      const fetch = vi.fn(async (input: string | URL | Request) =>
        String(input).includes("reads=") ? notFound() : Response.json(list),
      );
      const client = createPendingRequestClient({ baseUrl, fetch, windowCapability: capability });
      await expect(client.list()).resolves.toEqual(list);
      expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
        `${baseUrl}/api/pending-requests?reads=${WORKFLOW_QUESTIONS_READ}`,
        `${baseUrl}/api/pending-requests`,
      ]);
    },
  );

  it("surfaces a refusal the plain read shares as the host's own failure", async () => {
    const fetch = vi.fn(async () =>
      Response.json({ code: "invalid", message: "Nope." }, { status: 400 }),
    );
    const client = createPendingRequestClient({ baseUrl, fetch, windowCapability: capability });
    await expect(client.list()).rejects.toMatchObject({ code: "invalid" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("surfaces the host's refusal as a typed failure", async () => {
    const fetch = vi.fn(async () =>
      Response.json(
        { code: "unauthorized", message: "Pending requests are read at a local window." },
        { status: 403 },
      ),
    );
    const client = createPendingRequestClient({ baseUrl, fetch, windowCapability: capability });
    await expect(client.list()).rejects.toMatchObject({
      name: "PendingRequestClientFailure",
      code: "unauthorized",
    });
  });

  it("refuses a response that is not a pending request list", async () => {
    const fetch = vi.fn(async () => Response.json({ requests: [] }));
    const client = createPendingRequestClient({ baseUrl, fetch, windowCapability: capability });
    await expect(client.list()).rejects.toMatchObject({ code: "unavailable" });
  });

  it("reads from an IPv6 loopback host the server also treats as local", async () => {
    const fetch = vi.fn(async () => Response.json(list));
    const client = createPendingRequestClient({
      baseUrl: "http://[::1]:13773",
      fetch,
      windowCapability: capability,
    });
    await expect(client.list()).resolves.toEqual(list);
    expect(fetch).toHaveBeenCalledWith(
      `http://[::1]:13773/api/pending-requests?reads=${WORKFLOW_QUESTIONS_READ}`,
      {
        method: "GET",
        headers,
      },
    );
  });

  it("reads a paired host's list through its own address, with its asks, and offers no deferral there", async () => {
    const withAsks = {
      ...list,
      asks: [
        {
          kind: "tool-approval",
          askId: "00000000-0000-4000-8000-000000000904",
          mode: "work",
          projectId: "00000000-0000-4000-8000-000000000901",
          threadId: "00000000-0000-4000-8000-000000000902",
          threadTitle: "Quarterly report",
          requestedAt: "2026-10-06T08:01:00.000Z",
          text: "Run search_issues from Linear?",
          inPlace: true,
        },
      ],
    };
    const fetch = vi.fn(async () => Response.json(withAsks));
    const client = createPendingRequestClient({
      baseUrl: "https://octant.example",
      fetch,
      windowCapability: capability,
    });
    await expect(client.list()).resolves.toEqual(withAsks);
    expect(fetch).toHaveBeenCalledWith(
      `https://octant.example/api/pending-requests?reads=${WORKFLOW_QUESTIONS_READ}`,
      {
        method: "GET",
        headers,
      },
    );
    expect(client.defer).toBeUndefined();
  });

  it("refuses to be created for an address that is not a host", () => {
    expect(() =>
      createPendingRequestClient({
        baseUrl: "not a url",
        fetch: vi.fn(),
        windowCapability: capability,
      }),
    ).toThrow(PendingRequestClientFailure);
  });
});

it("sends only the deferral key and wake time with the local capability", async () => {
  const fetch = vi.fn(async () => Response.json({ status: "accepted" }));
  const client = createPendingRequestClient({ baseUrl, fetch, windowCapability: capability });
  const change = { key: "a".repeat(64), until: null };
  await expect(client.defer?.(change)).resolves.toBe(true);
  expect(fetch).toHaveBeenCalledWith(`${baseUrl}/api/pending-requests/defer`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-octant-window-capability": capability },
    body: JSON.stringify(change),
  });
});
