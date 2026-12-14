import { randomUUID } from "node:crypto";
import { decodeWindowId } from "@octant/contracts";
import { PERSONAL_MOVE_COMMAND_PATH } from "@octant/contracts/thread-move-requests";
import { expect, it, vi } from "vitest";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createThreadMoveRequestRouteHandler } from "./threadMoveRequestRoutes";

it("keeps transfer commands on an authenticated window and rejects unreviewed extra fields", async () => {
  const store = new WindowAuthorityStore();
  const capability = "A".repeat(43);
  const threadId = randomUUID();
  const command = vi.fn(async () => ({ status: "available" as const, computers: [] }));
  store.register({ windowId: decodeWindowId(randomUUID()), capability, now: 1 });
  const route = createThreadMoveRequestRouteHandler({
    windowAuthorityStore: store,
    transfer: { command },
    authorizeThread: () => false,
    now: () => 2,
  });
  const send = (token: string, extra = {}) =>
    route(
      new Request("http://127.0.0.1" + PERSONAL_MOVE_COMMAND_PATH, {
        method: "POST",
        headers: { "x-octant-window-capability": token, "content-type": "application/json" },
        body: JSON.stringify({ kind: "inspect", threadId, ...extra }),
      }),
    );
  expect((await send(""))?.status).toBe(401);
  expect((await send(capability, { autoStart: true }))?.status).toBe(400);
  expect(command).not.toHaveBeenCalled();
  expect(await (await send(capability))?.json()).toEqual({ status: "available", computers: [] });
  expect(command).toHaveBeenCalledExactlyOnceWith(
    { kind: "inspect", threadId },
    expect.objectContaining({ kind: "local-user" }),
    expect.any(Function),
    expect.any(String),
  );
});
