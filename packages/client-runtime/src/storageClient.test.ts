import type { StorageCommand } from "@octant/contracts/storage";
import { describe, expect, it, vi } from "vitest";
import { createStorageClient } from "./storageClient";

const threadId = "00000000-0000-4000-8000-000000000001";
const linkId = "00000000-0000-4000-8000-000000000002";
const proposalId = "00000000-0000-4000-8000-000000000003";
const writes = [
  { kind: "save", threadId, linkId, proposalId, remember: false },
  { kind: "restore", threadId, linkId, restoreId: proposalId },
  { kind: "save-copy", profileId: linkId, name: "Report.txt", base64: "YQ==" },
] as const satisfies ReadonlyArray<StorageCommand>;

function harness() {
  const fetch = vi.fn<typeof globalThis.fetch>();
  const request = createStorageClient({
    baseUrl: "http://localhost:5678/app?ignored=true",
    windowCapability: "window-proof",
    fetch,
  });
  return { fetch, request };
}

describe("storage client", () => {
  it("refuses extra credentials and malformed file data before sending any request", async () => {
    const { fetch, request } = harness();
    const extra = {
      provider: "dropbox",
      clientId: "example",
      write: false,
      token: "unexpected",
    } as const;
    expect(await request({ kind: "connect", setup: extra })).toEqual({ outcome: "refused" });
    expect(await request({ ...writes[2], base64: "YQ=" })).toEqual({ outcome: "refused" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends setup secrets only in the POST body and the window proof only in its header", async () => {
    const { fetch, request } = harness();
    const { signal } = new AbortController();
    const command = {
      kind: "connect",
      setup: { provider: "jottacloud", mount: "Sync", root: "", token: "example-setup-token" },
      remember: false,
    } as const;
    fetch.mockResolvedValueOnce(Response.json({ outcome: "profiles", profiles: [] }));
    expect(await request(command, signal)).toEqual({ outcome: "profiles", profiles: [] });
    expect(fetch).toHaveBeenCalledExactlyOnceWith("http://localhost:5678/api/storage", {
      method: "POST",
      headers: { "content-type": "application/json", "x-octant-window-capability": "window-proof" },
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      body: expect.any(String),
      signal,
    });
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual(command);
  });

  it.each(writes)("does not retry $kind after losing the response", async (command) => {
    const { fetch, request } = harness();
    fetch.mockRejectedValueOnce(new Error("provider response unavailable"));
    expect(await request(command)).toEqual({ outcome: "unconfirmed" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("treats a bad status, corrupt JSON and excess result fields as uncertain writes", async () => {
    for (const response of [
      new Response(null, { status: 503 }),
      new Response("{"),
      Response.json({ outcome: "saved-to-provider", token: "must-not-appear" }),
    ]) {
      const { fetch, request } = harness();
      fetch.mockResolvedValueOnce(response);
      expect(await request(writes[0])).toEqual({ outcome: "unconfirmed" });
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  });

  it.each([401, 403])("does not trust a success body after HTTP %d", async (status) => {
    const { fetch, request } = harness();
    fetch.mockResolvedValueOnce(Response.json({ outcome: "saved-locally" }, { status }));
    expect(await request(writes[0])).toEqual({ outcome: "refused" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("never exposes malformed reads or transport error details to the caller", async () => {
    const { fetch, request } = harness();
    fetch.mockResolvedValueOnce(Response.json({ outcome: "profiles", profiles: [{}] }));
    fetch.mockRejectedValueOnce(new Error("example-setup-token"));
    expect(await request({ kind: "profiles" })).toEqual({ outcome: "unavailable" });
    expect(await request({ kind: "profiles" })).toEqual({ outcome: "unavailable" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("preserves a verified conflict without resubmitting or remembering the change", async () => {
    const { fetch, request } = harness();
    fetch.mockResolvedValueOnce(Response.json({ outcome: "conflict" }));
    expect(await request(writes[0])).toEqual({ outcome: "conflict" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual(writes[0]);
  });
});
