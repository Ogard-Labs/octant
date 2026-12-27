import {
  carriedByRelay,
  hostRelayOf,
  dialledOriginOf,
  hostRouteFailuresOf,
} from "@octant/client-runtime/host-connection-failure";
import { describe, expect, it, vi } from "vitest";
import type { PairedComputerAnswer, PairedComputersBridge } from "../shell/hostBridge";
import { createPairedComputerFetch } from "./pairedComputerFetch";

const ORIGIN = "https://100.101.102.103:8443";

function fetchOver(answer: PairedComputerAnswer) {
  const requestPairedComputer = vi.fn<PairedComputersBridge["requestPairedComputer"]>(
    async () => answer,
  );
  return { fetch: createPairedComputerFetch({ requestPairedComputer }), requestPairedComputer };
}

const ok: PairedComputerAnswer = {
  status: "answered",
  httpStatus: 200,
  headers: [["content-type", "application/json"]],
  body: new TextEncoder().encode('{"ok":true}'),
};

describe("a request to a computer paired through the desktop app", () => {
  it("delivers the first Browser frame before the page closes and cancels when the viewer leaves", async () => {
    const next = vi.fn(async (cancel: boolean) =>
      cancel ? null : new TextEncoder().encode("frame\n"),
    );
    const fetch = createPairedComputerFetch({
      requestPairedComputer: async () => ({ ...ok, readBrowserChunk: next }),
    });
    const response = await fetch(ORIGIN + "/api/browser/remote-control/watch", { method: "POST" });
    const reader = response.body?.getReader();
    expect(new TextDecoder().decode((await reader?.read())?.value)).toBe("frame\n");
    await reader?.cancel();
    expect(next).toHaveBeenLastCalledWith(true);
  });

  it("goes to the desktop as origin and path, with the cookie and origin a signed request carries", async () => {
    const { fetch, requestPairedComputer } = fetchOver(ok);

    const response = await fetch(`${ORIGIN}/api/code/local-servers/commands?x=1`, {
      method: "post",
      headers: {
        cookie: "__Secure-octant-remote-session=abc",
        origin: ORIGIN,
        "content-type": "application/json",
      },
      body: '{"a":1}',
    });

    expect(requestPairedComputer).toHaveBeenCalledWith({
      origin: ORIGIN,
      method: "POST",
      path: "/api/code/local-servers/commands?x=1",
      headers: {
        cookie: "__Secure-octant-remote-session=abc",
        origin: ORIGIN,
        "content-type": "application/json",
      },
      body: '{"a":1}',
    });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
  });

  it("fails like a network error when the desktop refuses or cannot reach the computer", async () => {
    for (const status of ["refused", "unreachable"] as const) {
      const { fetch } = fetchOver({ status, message: "Octant isn't paired with that computer." });
      await expect(fetch(`${ORIGIN}/api/remote/hello`)).rejects.toThrow(
        "Octant isn't paired with that computer.",
      );
    }
  });

  it("keeps the stage an unreachable computer stopped at, as a network error", async () => {
    const { fetch } = fetchOver({
      status: "unreachable",
      message: "Octant couldn't reach that computer.",
      failure: { stage: "reach", reason: "no-answer" },
    });
    const attempt = fetch(`${ORIGIN}/api/remote/hello`);
    await expect(attempt).rejects.toBeInstanceOf(TypeError);
    await expect(attempt).rejects.toMatchObject({
      failure: { stage: "reach", reason: "no-answer" },
    });
  });

  it("keeps that the hub's relay carried an answer or a failure", async () => {
    expect(carriedByRelay(await fetchOver({ ...ok, relayed: true }).fetch(`${ORIGIN}/x`))).toBe(
      true,
    );
    expect(carriedByRelay(await fetchOver(ok).fetch(`${ORIGIN}/x`))).toBe(false);
    const named = await fetchOver({ ...ok, relayed: true, relay: "connect" }).fetch(`${ORIGIN}/x`);
    expect(hostRelayOf(named)).toBe("connect");
    const failed = await fetchOver({
      status: "unreachable",
      message: "Octant couldn't reach that computer.",
      failure: { stage: "certificate", reason: "pin-mismatch" },
      relayed: true,
    })
      .fetch(`${ORIGIN}/api/remote/hello`)
      .catch((error: unknown) => error);
    expect(carriedByRelay(failed)).toBe(true);
  });

  it("keeps which of the computer's addresses answered, and how each failed when none did", async () => {
    const lan = "https://192.168.1.20:8443";
    const answered = await fetchOver({ ...ok, dialledOrigin: lan }).fetch(`${ORIGIN}/x`);
    expect(dialledOriginOf(answered)).toBe(lan);
    const routes = [
      {
        route: "direct",
        addressClass: "tailscale",
        failure: { stage: "reach", reason: "no-answer" },
      },
      { route: "direct", addressClass: "lan-private" },
    ] as const;
    const failed = await fetchOver({
      status: "unreachable",
      message: "Octant couldn't reach that computer.",
      routes,
    })
      .fetch(`${ORIGIN}/api/remote/hello`)
      .catch((error: unknown) => error);
    expect(hostRouteFailuresOf(failed)).toEqual(routes);
  });

  it("answers a bodyless status without a body and refuses a body it cannot send exactly", async () => {
    const { fetch } = fetchOver({ ...ok, httpStatus: 204 });
    expect((await fetch(`${ORIGIN}/api/remote/hello`)).status).toBe(204);

    await expect(
      fetch(`${ORIGIN}/api/remote/auth/session`, { method: "POST", body: new FormData() }),
    ).rejects.toThrow(TypeError);
  });

  it("stops waiting when the caller aborts", async () => {
    const pending = new Promise<PairedComputerAnswer>(() => {});
    const fetch = createPairedComputerFetch({ requestPairedComputer: () => pending });
    const controller = new AbortController();

    const request = fetch(`${ORIGIN}/api/remote/hello`, { signal: controller.signal });
    controller.abort(new Error("cancelled"));

    await expect(request).rejects.toThrow("cancelled");
  });
});
