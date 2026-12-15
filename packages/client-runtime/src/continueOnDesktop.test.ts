import { expect, it, vi } from "vitest";
import { requestDesktopContinuation } from "./continueOnDesktop";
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
