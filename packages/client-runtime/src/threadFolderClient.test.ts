import { describe, expect, it, vi } from "vitest";
import { createThreadFolderClient } from "./threadFolderClient";

describe("thread folder client", () => {
  it("reads mode folder state and sends capability-authenticated commands", async () => {
    const fetchMock = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(
      Response.json({
        mode: "code",
        folders: [],
        memberships: [],
        version: 0,
      }),
    );

    const client = createThreadFolderClient({
      baseUrl: "http://127.0.0.1:4123",
      fetch: fetchMock,
      windowCapability: "cap-token",
    });

    const state = await client.readState("code");
    expect(state.mode).toBe("code");
    expect(state.folders).toEqual([]);
    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:4123/api/thread-folders?mode=code",
      expect.objectContaining({
        method: "GET",
        headers: { "x-octant-window-capability": "cap-token" },
      }),
    );
  });
});
