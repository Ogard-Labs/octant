import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { ShieldServer } from "@octant/contracts/shield-servers";
import { Schema } from "effect";
import { expect, it } from "vitest";
import { nodeServe } from "../nodeServe";
import {
  canRunThrowawaySshd,
  startThrowawaySshd,
} from "../serverProjects/throwawaySshd.test-support";
import { acceptWebSocketUpgrade } from "../webSocketRelay";
import { openSshHostLoopbackForward } from "./sshHostLoopbackForward";

it.skipIf(!canRunThrowawaySshd)(
  "the published SSH endpoint reaches a strict loopback host without a manual Host override",
  async ({ onTestFinished }) => {
    const ssh = await startThrowawaySshd();
    onTestFinished(ssh.stop);
    const sshPath = join(ssh.root, "ssh");
    writeFileSync(
      sshPath,
      `#!/bin/sh\nexec /usr/bin/ssh -F "${ssh.configFile}" -o IdentityAgent="${ssh.agentSocket}" "$@"\n`,
      { mode: 0o700 },
    );
    const server = Schema.decodeUnknownSync(ShieldServer)({
      serverId: randomUUID(),
      alias: ssh.alias,
      user: ssh.user,
      profile: "operate",
      deployCommands: [],
    });
    const seen: string[] = [];
    const target = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (incoming) => {
        seen.push(incoming.url);
        if (new URL(incoming.url).pathname === "/echo") {
          return acceptWebSocketUpgrade(
            {
              protocol: undefined,
              cancel: () => undefined,
              open: (page) => ({
                message: (message) => page.send(message),
                closed: () => undefined,
              }),
            },
            {},
          );
        }
        if (incoming.method === "POST") {
          return Response.json({
            body: await incoming.text(),
            origin: incoming.headers.get("origin"),
          });
        }
        return new Response("ready");
      },
    });
    onTestFinished(() => target.stop(true));
    const forward = await openSshHostLoopbackForward({
      server,
      servers: () => [server],
      remotePort: Number(new URL(target.url).port),
      signal: new AbortController().signal,
      sshPath,
    });
    const endpoint = forward.localEndpoint;
    onTestFinished(forward.close);
    const health = await fetch(endpoint + "/health");
    expect(health.status).toBe(200);
    expect(await health.text()).toBe("ready");
    const body = "Host: unchanged in the body\r\n";
    const result = await fetch(endpoint + "/api/test?q=1", {
      method: "POST",
      headers: { origin: "https://example.org" },
      body,
    });
    expect(await result.json()).toEqual({ body, origin: "https://example.org" });
    for (const host of ["example.org", new URL(target.url).host]) {
      const refused = await new Promise<number | undefined>((resolve, reject) => {
        request(endpoint + "/health", { headers: { host } }, (response) => {
          response.resume();
          resolve(response.statusCode);
        })
          .on("error", reject)
          .end();
      });
      expect(refused).toBe(400);
    }
    const socket = new WebSocket(endpoint.replace("http:", "ws:") + "/echo");
    const disconnected = new Promise<void>((resolve) => {
      socket.onclose = () => resolve();
    });
    const reply = await new Promise<unknown>((resolve, reject) => {
      socket.onopen = () => socket.send("hello");
      socket.onmessage = (event) => resolve(event.data);
      socket.onerror = () => reject(new Error("WebSocket failed"));
    });
    expect(reply).toBe("hello");

    expect(seen).toEqual(
      ["/health", "/api/test?q=1", "/echo"].map((path) => new URL(path, target.url).href),
    );
    await forward.close();
    await disconnected;
    await expect(fetch(endpoint + "/health")).rejects.toThrow();
  },
);
