import { describe, expect, it, vi } from "vitest";
import { createFolderlessThreadClient } from "./folderlessThreadClient";
import {
  fetchMobileThreadList,
  listAllHostsMobileInbox,
  type MobileRemoteTransport,
} from "./mobileInboxClient";

const baseUrl = "http://127.0.0.1:4310";
const url = baseUrl + "/api/chat/navigation";
const advertised = { headers: { "x-octant-list-changes": "1" } };
const base = "90000000-0000-4000-8000-000000000001";
const cursor = "90000000-0000-4000-8000-000000000002";
const other = "90000000-0000-4000-8000-000000000003";
const updatedAt = "2026-12-15T12:00:00.000Z";
const thread = {
  id: base,
  updatedAt,
  title: "Notes",
  providerInstanceId: other,
  lastSequence: 3,
  executing: false,
  followUpOpen: false,
};
const first = { threads: [thread], truncated: true, nextCursor: "more" };
const empty = { threads: [] };

function full(value: unknown, token = base) {
  return Response.json({ kind: "full", cursor: token, value });
}

function delta(value: unknown, fields: Record<string, unknown> = {}) {
  return Response.json({ kind: "delta", base, cursor, value, removed: {}, order: {}, ...fields });
}

function navigation() {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(empty, advertised))
    .mockResolvedValueOnce(full(first));
  const client = createFolderlessThreadClient({ baseUrl, fetch, windowCapability: "window" });
  return { fetch, client, urls: () => fetch.mock.calls.map(([input]) => input) };
}

describe("incremental navigation", () => {
  it("negotiates after a plain read, applies changes in host order and replaces the whole list on restart", async () => {
    const { fetch, client, urls } = navigation();
    const added = { ...thread, id: other };
    const running = { ...thread, executing: true };
    fetch
      .mockResolvedValueOnce(
        delta({ threads: [added, running] }, { order: { threads: [other, base] } }),
      )
      .mockResolvedValueOnce(full(empty, other))
      .mockResolvedValueOnce(delta(empty, { base: other }));
    expect(await client.navigation()).toEqual(empty);
    const before = await client.navigation();
    expect(await client.navigation()).toEqual({ threads: [added, running] });
    expect(before).toEqual(first);
    expect(await client.navigation()).toEqual(empty);
    expect(await client.navigation()).toEqual(empty);
    expect(urls()).toEqual([
      url,
      url + "?changes=start",
      url + "?changes=" + base,
      url + "?changes=" + cursor,
      url + "?changes=" + other,
    ]);
  });

  it("retries an unsupported query only once and lets unnegotiated answers forget the cursor", async () => {
    const { fetch, client, urls } = navigation();
    fetch
      .mockResolvedValueOnce(new Response(null, { status: 400 }))
      .mockResolvedValueOnce(Response.json(empty, advertised))
      .mockResolvedValueOnce(Response.json(first))
      .mockResolvedValueOnce(Response.json(empty));
    await client.navigation();
    await client.navigation();
    expect(await client.navigation()).toEqual(empty);
    expect(await client.navigation()).toEqual(first);
    expect(await client.navigation()).toEqual(empty);
    expect(urls()).toEqual([
      url,
      url + "?changes=start",
      url + "?changes=" + base,
      url,
      url + "?changes=start",
      url,
    ]);
  });

  it.each([
    { base: other },
    { order: { threads: [] } },
    { order: { threads: [other] } },
    { removed: { threads: [other] } },
    { value: { threads: [thread, thread] } },
    { value: { threads: [{ ...thread, lastSequence: -1 }] } },
  ])("refuses an inconsistent delta and restarts on the next read (%j)", async (fields) => {
    const { fetch, client, urls } = navigation();
    fetch.mockResolvedValueOnce(delta(empty, fields)).mockResolvedValueOnce(Response.json(empty));
    await client.navigation();
    await client.navigation();
    await expect(client.navigation()).rejects.toMatchObject({
      name: "FolderlessThreadClientFailure",
    });
    expect(await client.navigation()).toEqual(empty);
    expect(urls().at(-1)).toBe(url);
  });

  it("ignores an older answer that arrives after a replacement", async () => {
    const { fetch, client, urls } = navigation();
    const slow = Promise.withResolvers<Response>();
    fetch
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValueOnce(full(empty, other))
      .mockResolvedValueOnce(delta(empty, { base: other }));
    await client.navigation();
    await client.navigation();
    const late = client.navigation();
    expect(await client.navigation()).toEqual(empty);
    slow.resolve(delta(empty));
    expect(await late).toEqual(empty);
    expect(await client.navigation()).toEqual(empty);
    expect(urls().at(-1)).toBe(url + "?changes=" + other);
  });

  it("does not let an older cancellation discard a newer pending read", async () => {
    const { fetch, client } = navigation();
    const slow = Promise.withResolvers<Response>();
    const fresh = Promise.withResolvers<Response>();
    fetch.mockReturnValueOnce(slow.promise).mockReturnValueOnce(fresh.promise);
    await client.navigation();
    await client.navigation();
    const controller = new AbortController();
    const aborted = client.navigation(controller.signal);
    controller.abort();
    const next = client.navigation();
    slow.reject(new Error("Cancelled"));
    await expect(aborted).rejects.toMatchObject({ name: "FolderlessThreadClientFailure" });
    fresh.resolve(full(empty, other));
    expect(await next).toEqual(empty);
  });

  it("reports a real refusal from the plain retry and does not retry again", async () => {
    const { fetch, client, urls } = navigation();
    fetch
      .mockResolvedValueOnce(new Response(null, { status: 400 }))
      .mockResolvedValueOnce(
        Response.json({ category: "invalid", message: "Bad request" }, { status: 400 }),
      );
    await client.navigation();
    await client.navigation();
    await expect(client.navigation()).rejects.toMatchObject({
      category: "invalid",
      message: "Bad request",
    });
    expect(urls()).toEqual([url, url + "?changes=start", url + "?changes=" + base, url]);
  });

  it("cannot revive a denied list from a delayed response", async () => {
    const { fetch, client, urls } = navigation();
    const slow = Promise.withResolvers<Response>();
    fetch
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValueOnce(
        Response.json({ category: "unauthorized", message: "Access ended" }, { status: 403 }),
      )
      .mockResolvedValueOnce(Response.json(empty));
    await client.navigation();
    await client.navigation();
    const late = client.navigation();
    await expect(client.navigation()).rejects.toMatchObject({ category: "unauthorized" });
    slow.resolve(full(first, other));
    await expect(late).rejects.toBeDefined();
    expect(await client.navigation()).toEqual(empty);
    expect(urls().at(-1)).toBe(url);
  });

  it("starts over on a replacement client or a disconnect", async () => {
    const { fetch, client, urls } = navigation();
    fetch
      .mockResolvedValueOnce(Response.json(empty))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(Response.json(empty));
    await client.navigation();
    await client.navigation();
    await createFolderlessThreadClient({
      baseUrl,
      fetch,
      windowCapability: "another",
    }).navigation();
    await expect(client.navigation()).rejects.toMatchObject({
      name: "FolderlessThreadClientFailure",
    });
    await client.navigation();
    expect(urls().slice(-3)).toEqual([url, url + "?changes=" + base, url]);
  });
});

describe("current phone lists", () => {
  const row = {
    threadId: base,
    mode: "work",
    title: "Draft",
    version: 1,
    updatedAt,
    lifecycle: "active",
  };
  const chat = { ...row, mode: "chat" };
  const page = {
    version: 1,
    shelf: "current",
    rows: [row, chat],
    olderSettled: { count: 1, before: "older" },
  };
  const known = { modes: new Set(["work"] as const) };

  it("keeps a whole-list refresh in flight when a narrowed read times out", async () => {
    const narrow = Promise.withResolvers<Response>();
    const whole = Promise.withResolvers<Response>();
    const authenticatedFetch = vi
      .fn<MobileRemoteTransport["authenticatedFetch"]>()
      .mockResolvedValueOnce(Response.json(page, advertised))
      .mockReturnValueOnce(narrow.promise)
      .mockReturnValueOnce(whole.promise)
      .mockResolvedValueOnce(delta({ ...page, rows: [] }));
    const transport = { hostId: "studio", authenticatedFetch };
    await fetchMobileThreadList(transport);
    const earlier = fetchMobileThreadList(transport, known);
    const later = fetchMobileThreadList(transport);
    narrow.reject(new Error("Timed out"));
    await expect(earlier).rejects.toThrow("Timed out");
    whole.resolve(full(page));
    await expect(later).resolves.toEqual({ kind: "page", page });
    await expect(fetchMobileThreadList(transport)).resolves.toEqual({ kind: "page", page });
    expect(authenticatedFetch.mock.calls.at(-1)?.[0].query).toBe("?changes=" + base);
  });

  it("preserves the session across timeout wrappers, replaces paging metadata, and removes only the named mode", async () => {
    const queries: Array<string | undefined> = [];
    const changed = { ...chat, version: 2, executing: true };
    const answers = [
      Response.json(page, advertised),
      full(page),
      delta(
        { version: 1, shelf: "current", rows: [changed] },
        { removed: { rows: ["work:" + base] } },
      ),
    ];
    const transport: MobileRemoteTransport = {
      hostId: "studio",
      async authenticatedFetch({ path, query }) {
        if (path === "/api/pending-requests")
          return Response.json({ requests: [], asks: [], truncated: false });
        queries.push(query);
        const answer = answers.shift();
        if (!answer) throw new Error("unexpected read");
        return answer;
      },
    };
    const older: Array<number | undefined> = [];
    const read = () =>
      listAllHostsMobileInbox([transport], {
        threadListHosts: new Set(["studio"]),
        onHost: (answer) => older.push(answer.olderSettled?.count),
      });
    await read();
    await read();
    const answer = await read();
    expect(answer.failures).toEqual([]);
    expect(answer.rows).toMatchObject([{ mode: "chat", version: 2, live: "working" }]);
    expect(queries).toEqual([undefined, "?changes=start", "?changes=" + base]);
    expect(older).toEqual([1, 1, undefined]);
  });

  it("keeps narrow and whole queries separate, never negotiates an older page and drops all filters on denial", async () => {
    const authenticatedFetch = vi
      .fn<MobileRemoteTransport["authenticatedFetch"]>()
      .mockResolvedValueOnce(Response.json(page, advertised))
      .mockResolvedValueOnce(full(page))
      .mockResolvedValueOnce(Response.json(page, advertised))
      .mockResolvedValueOnce(full(page, other))
      .mockResolvedValueOnce(Response.json({ ...page, shelf: "archived" }, advertised))
      .mockResolvedValueOnce(Response.json(page))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(Response.json(page));
    const transport = { hostId: "studio", authenticatedFetch };
    await fetchMobileThreadList(transport);
    await fetchMobileThreadList(transport);
    await fetchMobileThreadList(transport, known);
    await fetchMobileThreadList(transport, known);
    await fetchMobileThreadList(transport, { shelf: "archived", before: "older" });
    await fetchMobileThreadList({ ...transport });
    await expect(fetchMobileThreadList(transport, known)).rejects.toMatchObject({
      category: "rejected",
    });
    await fetchMobileThreadList(transport);
    expect(authenticatedFetch.mock.calls.map(([input]) => input.query)).toEqual([
      undefined,
      "?changes=start",
      "?modes=work",
      "?modes=work&changes=start",
      "?shelf=archived&before=older",
      undefined,
      "?modes=work&changes=" + other,
      undefined,
    ]);
  });
});
