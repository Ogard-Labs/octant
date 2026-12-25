import { expect, it, vi } from "vitest";
import { createServerProjectsClient } from "./serverProjectsClient";
import { decodeServerProjectsCommand } from "@octant/contracts/server-projects";
const projectId = "11111111-1111-4111-8111-111111111111";
it("sends a versioned server action save once and preserves a stale-list refusal", async () => {
  const fetch = vi.fn(async () =>
    Response.json(
      {
        kind: "server-projects-refused",
        reason: "actions-changed",
        message: "Review the current actions.",
      },
      { status: 409 },
    ),
  );
  const client = createServerProjectsClient({
    baseUrl: "http://127.0.0.1:1234",
    windowCapability: "private-window-token",
    fetch,
  });
  const command = decodeServerProjectsCommand({
    kind: "set-server-project-actions",
    projectId,
    expectedVersion: 3,
    actions: [],
  });
  expect(await client.command(command)).toMatchObject({
    kind: "server-projects-refused",
    reason: "actions-changed",
  });
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    "http://127.0.0.1:1234/api/server-projects",
    expect.objectContaining({
      body: JSON.stringify(command),
      headers: expect.objectContaining({ "x-octant-window-capability": "private-window-token" }),
    }),
  );
});
it("authenticates preview requests and returns a refused start without retrying", async () => {
  const fetch = vi.fn(async () =>
    Response.json({ kind: "refused", reason: "already-owned" }, { status: 409 }),
  );
  const client = createServerProjectsClient({
    baseUrl: "http://127.0.0.1:1234",
    windowCapability: "private-window-token",
    fetch,
  });
  if (client.previewCommand === undefined) throw new Error("missing preview client");
  expect(await client.previewCommand({ kind: "stop", projectId: projectId as never })).toEqual({
    kind: "refused",
    reason: "already-owned",
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(
    "http://127.0.0.1:1234/api/server-project-preview",
    expect.objectContaining({
      headers: expect.objectContaining({ "x-octant-window-capability": "private-window-token" }),
    }),
  );
});
it("propagates cancellation to port forward, preview and listener reads", async () => {
  const fetch = vi
    .fn(async () => Response.json({ view: null }))
    .mockResolvedValueOnce(Response.json({ status: "listed", listeners: [] }));
  const client = createServerProjectsClient({
    baseUrl: "http://127.0.0.1:1234",
    windowCapability: "window",
    fetch,
  });
  const { signal } = new AbortController();
  await client.listeners?.(projectId, signal);
  await client.previewRead?.(projectId, signal);
  await client.forwardRead?.(projectId, signal);
  expect(fetch).toHaveBeenCalledTimes(3);
  for (const path of ["listeners", "preview", "forward"]) {
    expect(fetch).toHaveBeenCalledWith(
      `http://127.0.0.1:1234/api/server-project-${path}?projectId=${projectId}`,
      expect.objectContaining({ method: "GET", signal }),
    );
  }
});

it("rejects a malformed preview status instead of treating an unsafe endpoint as ready", async () => {
  const client = createServerProjectsClient({
    baseUrl: "http://127.0.0.1:1234",
    windowCapability: "private-window-token",
    fetch: async () =>
      Response.json({
        view: {
          projectId,
          remotePort: 5173,
          localPort: 0,
          endpoint: "http://127.0.0.1:0",
          status: "listening",
        },
      }),
  });
  if (client.previewRead === undefined) throw new Error("missing preview client");
  await expect(client.previewRead(projectId)).rejects.toThrow();
});
it("authenticates a single cancellable read-only setup probe without retrying", async () => {
  const fetch = vi.fn(async () =>
    Response.json({ status: "disconnected", reason: "changed-identity" }),
  );
  const client = createServerProjectsClient({
    baseUrl: "http://127.0.0.1:1234",
    windowCapability: "window",
    fetch,
  });
  if (client.check === undefined) throw new Error("missing check client");
  const abort = new AbortController();
  expect(
    await client.check({ serverId: projectId as never, runtime: "octant-harness" }, abort.signal),
  ).toEqual({ status: "disconnected", reason: "changed-identity" });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(
    "http://127.0.0.1:1234/api/remote-setup-check",
    expect.objectContaining({
      signal: abort.signal,
      headers: expect.objectContaining({ "x-octant-window-capability": "window" }),
    }),
  );
});
it("preserves a removal notice when removing a server Project whose server was unreachable", async () => {
  const notice =
    "Removed Website, but web1 could not be reached to delete attached files left in ~/.octant/thread-attachments/thread-1/.";
  const client = createServerProjectsClient({
    baseUrl: "http://127.0.0.1:1234",
    windowCapability: "private-window-token",
    fetch: async () =>
      Response.json({ kind: "server-projects-updated", view: { projects: [] }, notice }),
  });
  const command = decodeServerProjectsCommand({ kind: "remove-server-project", projectId });
  expect(await client.command(command)).toEqual({
    kind: "server-projects-updated",
    view: { projects: [] },
    notice,
  });
});

it("reads a bound server Project's live load snapshot and maps refusal and non-Linux answers", async () => {
  const snapshot = {
    cores: 8,
    cpuPercent: 37,
    memory: { usedBytes: 4_000_000_000, totalBytes: 16_000_000_000 },
    sampledAt: "2026-12-11T12:00:00.000Z",
  };
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(snapshot))
    .mockResolvedValueOnce(new Response("{}", { status: 403 }))
    .mockResolvedValueOnce(new Response("{}", { status: 501 }));
  const client = createServerProjectsClient({
    baseUrl: "http://127.0.0.1:1234",
    windowCapability: "private-window-token",
    fetch,
  });
  if (client.resources === undefined) throw new Error("missing server resources reader");
  const abort = new AbortController();

  expect(await client.resources(projectId, abort.signal)).toEqual({
    status: "ready",
    snapshot,
  });
  expect(fetch).toHaveBeenNthCalledWith(
    1,
    `http://127.0.0.1:1234/api/server-projects/resources?projectId=${encodeURIComponent(projectId)}`,
    expect.objectContaining({
      method: "GET",
      signal: abort.signal,
      headers: expect.objectContaining({ "x-octant-window-capability": "private-window-token" }),
    }),
  );
  expect(await client.resources(projectId)).toEqual({ status: "refused" });
  expect(await client.resources(projectId)).toEqual({ status: "unsupported" });
});
