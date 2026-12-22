import { describe, expect, it, vi } from "vitest";
import { readMobileAgentMentions } from "./agentMentions";
import { createProviderClient } from "./providerClient";
import type { MobileRemoteTransport } from "./mobileInboxClient";

const member = "93efe8fa-be4a-459c-ab7b-6b3104b60684";
const request = {
  mode: "code",
  threadId: "91d6c031-4666-40ae-92bc-7ae88079b286",
  member,
  destinationProjectId: "900e64bf-44cb-4490-9836-de071ae804ec",
} as const;
const catalog = { computers: [], projects: [], targets: [] };
const baseUrl = "http://127.0.0.1:13450";
const windowCapability = "window";
const path = "/api/thread-mentions/agents";

describe("reading agent choices for a composer", () => {
  it("uses the renderer's authenticated port and a single explicit destination", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ ...catalog, future: true }),
    );
    const client = createProviderClient({ baseUrl, fetch, windowCapability });
    const { signal } = new AbortController();
    expect(await client.readAgentMentions?.(request, signal)).toEqual(catalog);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(baseUrl + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-window-capability": windowCapability,
      },
      redirect: "error",
      body: JSON.stringify(request),
      signal,
    });
  });

  it("does not send a window capability to another host or dispatch unknown request fields", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const other = createProviderClient({
      baseUrl: "https://outside.example",
      windowCapability,
      fetch,
    });
    expect(await other.readAgentMentions?.(request)).toBeUndefined();
    const local = createProviderClient({ baseUrl, windowCapability, fetch });
    const extra = { ...request, draft: "never send me" };
    expect(await local.readAgentMentions?.(extra)).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reads through the phone's session and ignores a late reply after switching scopes", async () => {
    const controller = new AbortController();
    const authenticatedFetch = vi
      .fn<MobileRemoteTransport["authenticatedFetch"]>()
      .mockResolvedValueOnce(Response.json(catalog))
      .mockImplementationOnce(async () => {
        controller.abort();
        return Response.json(catalog);
      });
    const transport = { hostId: "phone-host", authenticatedFetch };
    await expect(readMobileAgentMentions(transport, request)).resolves.toEqual(catalog);
    expect(authenticatedFetch).toHaveBeenCalledExactlyOnceWith({
      method: "POST",
      path,
      body: JSON.stringify(request),
    });
    await expect(
      readMobileAgentMentions(transport, request, controller.signal),
    ).resolves.toBeUndefined();
    await expect(
      readMobileAgentMentions(transport, request, controller.signal),
    ).resolves.toBeUndefined();
    expect(authenticatedFetch).toHaveBeenCalledTimes(2);
  });

  it("leaves a refused, incompatible or offline computer unselectable", async () => {
    const authenticatedFetch = vi
      .fn<MobileRemoteTransport["authenticatedFetch"]>()
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ computers: [] }))
      .mockRejectedValueOnce(new Error("offline"));
    for (let index = 0; index < 3; index++) {
      await expect(
        readMobileAgentMentions({ hostId: "host", authenticatedFetch }, request),
      ).resolves.toBeUndefined();
    }
  });
});
