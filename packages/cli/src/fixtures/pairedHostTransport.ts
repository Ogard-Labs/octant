import { once } from "node:events";
import { mock, spyOn } from "bun:test";
import { createHostUpdateClient } from "@octant/client-runtime/host-update-client";
import { decodeHostUpdateRequest } from "@octant/contracts/host-update";
import type { OpenAuthenticatedRemoteHostPortOptions } from "../cliRemoteSession";

// Preloaded only in the CLI child. The parent owns the simulated hosts, so
// interrupting the observer cannot interrupt or reset an accepted update.
mock.module("../cliRemoteSession", () => ({
  async openAuthenticatedRemoteHostPort({ host }: OpenAuthenticatedRemoteHostPortOptions) {
    const exchange = async (_url: unknown, init?: RequestInit) => {
      const request = decodeHostUpdateRequest(JSON.parse(String(init?.body)));
      if (!process.send) throw new Error("Expected the paired host test harness");
      const reply = once(process, "message");
      process.send({ hostId: host.hostId, request });
      const [body] = await reply;
      if (request.action === "status" && body.state === "preparing") {
        // Advance past the preparation deadline after one real poll.
        spyOn(performance, "now").mockReturnValue(performance.now() + 15 * 60_000);
      }
      return Response.json(body);
    };
    return {
      updateClient: createHostUpdateClient({
        baseUrl: host.origin,
        windowCapability: "",
        fetch: Object.assign(exchange, { preconnect: globalThis.fetch.preconnect }),
      }),
    };
  },
}));
