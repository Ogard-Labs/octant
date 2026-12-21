import { expect, it, vi } from "vitest";
import {
  createDesktopContinuationClient,
  readPhoneContinuation,
  phoneWorkspace,
  answerPhoneContinuation,
  requestDesktopContinuation,
} from "./continueOnDesktop";
import type { MobileRemoteTransport } from "./mobileInboxClient";

it("contacts only the selected thread's computer and reports a receipt only when a window took it", async () => {
  const authenticatedFetch = vi
    .fn<MobileRemoteTransport["authenticatedFetch"]>()
    .mockResolvedValueOnce(Response.json({ status: "offered" }))
    .mockResolvedValueOnce(Response.json({ status: "ok" }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  const transport = { hostId: "studio", authenticatedFetch };
  const target = { mode: "chat" as const, threadId: "30000000-0000-4000-8000-000000000001" };
  expect(await requestDesktopContinuation(transport, "other", target)).toBe("unavailable");
  expect(
    await requestDesktopContinuation(transport, "studio", { ...target, prompt: "draft" }),
  ).toBe("invalid");
  // A design reaches a phone from a window; a phone never sends one back.
  const canvas = { canvasId: target.threadId, blockId: "site" };
  expect(await requestDesktopContinuation(transport, "studio", { ...target, canvas })).toBe(
    "invalid",
  );
  expect(authenticatedFetch).not.toHaveBeenCalled();
  expect(await requestDesktopContinuation(transport, "studio", target)).toBe("offered");
  expect(authenticatedFetch).toHaveBeenCalledWith({
    path: "/api/threads/continue-on-desktop",
    method: "POST",
    contentType: "application/json",
    body: JSON.stringify(target),
  });
  expect(await requestDesktopContinuation(transport, "studio", target)).toBe("unavailable");
  expect(await requestDesktopContinuation(transport, "studio", target)).toBe("no-window");
});

it("only sends an explicit location to a chosen device and opens through its original computer", async () => {
  const deviceId = "20000000-0000-4000-8000-000000000002";
  const target = { mode: "chat", threadId: "30000000-0000-4000-8000-000000000003" };
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ status: "offered" }));
  const client = createDesktopContinuationClient({
    baseUrl: "http://127.0.0.1",
    windowCapability: "window",
    fetch,
  });
  expect(await client.offer(deviceId, { ...target, draft: "private" })).toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
  expect(await client.offer(deviceId, target)).toEqual({ status: "offered" });
  expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
    kind: "offer",
    deviceId,
    target,
  });
  const offer = { requestId: deviceId, title: "Build", destination: "thread" };
  const authenticatedFetch = vi
    .fn<MobileRemoteTransport["authenticatedFetch"]>()
    .mockResolvedValueOnce(Response.json(offer))
    .mockResolvedValueOnce(Response.json({ target, title: "Build" }));
  const phone = { hostId: "studio", authenticatedFetch };
  expect(await readPhoneContinuation(phone)).toEqual(offer);
  expect(await answerPhoneContinuation(phone, "other", "open", deviceId)).toBeUndefined();
  expect(authenticatedFetch).toHaveBeenCalledTimes(1);
  expect(await answerPhoneContinuation(phone, "studio", "open", deviceId)).toEqual({
    target,
    title: "Build",
  });
});

it("sends no thread or view in a background visit before each device opts in", async () => {
  const visit = {
    kind: "workspace",
    action: "visit",
    mode: "code",
    threadId: "30000000-0000-4000-8000-000000000003",
    view: "review",
  } as const;
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ enabled: false }));
  const client = createDesktopContinuationClient({
    baseUrl: "http://127.0.0.1",
    windowCapability: "window",
    fetch,
  });
  await client.workspace(visit);
  expect(fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
    { kind: "workspace-status" },
  ]);
  const authenticatedFetch = vi
    .fn<MobileRemoteTransport["authenticatedFetch"]>()
    .mockResolvedValueOnce(Response.json({ enabled: false }));
  const phone = { hostId: "studio", authenticatedFetch };
  await phoneWorkspace(phone, "other", visit);
  await phoneWorkspace(phone, "studio", visit);
  expect(
    authenticatedFetch.mock.calls.map(([request]) => JSON.parse(String(request.body))),
  ).toEqual([{ kind: "workspace-status" }]);
});
