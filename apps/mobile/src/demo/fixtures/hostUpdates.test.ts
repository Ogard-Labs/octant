import { AppState, Platform } from "react-native";
import { afterEach, expect, it, vi } from "vitest";
import { createOfflineMobileDemo } from "../offlineMobileDemo";
import { withHostUpdates } from "./hostUpdates";

const system = Platform.OS;
afterEach(() => {
  Platform.OS = system;
  vi.restoreAllMocks();
});

it.each(["restart", "reconnect", "different request", "skipped Android retry"])(
  "cannot pass a rehearsal with an invalid sequence (%s)",
  async (phase) => {
    if (phase === "skipped Android retry") Platform.OS = "android";
    const changes = vi.spyOn(AppState, "addEventListener").mockReturnValue({ remove: vi.fn() });
    const demo = withHostUpdates(createOfflineMobileDemo());
    const host = demo.hosts.find((entry) => entry.label === "Linux Studio");
    const transport = demo.transports.find((entry) => entry.hostId === host?.hostId);
    if (!host || !transport || !demo.connection) throw new Error("Missing Linux fixture");
    const send = (command: object) =>
      transport.authenticatedFetch({
        method: "POST",
        path: "/api/host-control/update",
        body: JSON.stringify(command),
      });
    const requestId = "33333333-3333-4333-8333-333333333333";
    const prepared = { requestId, ring: "stable", expectedCurrentVersion: "1.0.0" };
    const start = {
      ...prepared,
      action: "start",
      targetVersion: "2.0.0",
      drain: { kind: "wait", minutes: 10 },
    };
    expect((await send({ ...prepared, action: "prepare" })).ok).toBe(true);
    await expect(send(start)).rejects.toThrow("Lost the start reply");
    if (phase === "restart") await expect(send(start)).rejects.toThrow();
    if (phase === "skipped Android retry") {
      expect((await send({ action: "inspect" })).status).toBe(401);
    }
    changes.mock.calls[0]?.[1]("background");
    demo.connection.resume(host.origin);
    if (phase === "reconnect") expect((await send(start)).status).toBe(409);
    if (phase === "different request") {
      const other = { action: "status", requestId: "44444444-4444-4444-8444-444444444444" };
      expect((await send(other)).status).toBe(409);
    }
    expect((await send({ action: "status", requestId })).status).toBe(409);
  },
);
