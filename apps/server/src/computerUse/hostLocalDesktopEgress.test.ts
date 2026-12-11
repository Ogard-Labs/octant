import { createServer } from "node:http";
import { connect as netConnect, type AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { decodeDesktopLeaseId } from "@octant/contracts";
import { normalizeIpAddress, startHostLocalDesktopEgress } from "./hostLocalDesktopEgress";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

async function startUpstreamServer(body: string): Promise<number> {
  const server = createServer((_request, response) => {
    response.writeHead(200, {
      "content-type": "text/plain",
      "content-length": String(Buffer.byteLength(body)),
    });
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address() as AddressInfo;
  return address.port;
}

async function sendProxyGet(options: {
  readonly port: number;
  readonly url: string;
  readonly hostHeader: string;
  readonly token?: string;
}): Promise<{ readonly statusLine: string; readonly body: string }> {
  return await new Promise((resolve, reject) => {
    const socket = netConnect({ host: "127.0.0.1", port: options.port }, () => {
      const auth =
        options.token === undefined
          ? ""
          : `Proxy-Authorization: Basic ${Buffer.from(`octant:${options.token}`).toString("base64")}\r\n`;
      socket.write(
        `GET ${options.url} HTTP/1.1\r\nHost: ${options.hostHeader}\r\n${auth}Connection: close\r\n\r\n`,
      );
    });
    const chunks: Array<Buffer> = [];
    socket.on("data", (chunk) =>
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk),
    );
    socket.on("error", reject);
    socket.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      const [head = "", body = ""] = text.split("\r\n\r\n");
      const [statusLine = ""] = head.split("\r\n");
      resolve({ statusLine, body });
    });
  });
}

describe("host-local desktop filtered egress proxy", () => {
  it("canonicalizes hexadecimal and dotted IPv4-mapped IPv6 and expanded IPv6 spellings identically", () => {
    expect(normalizeIpAddress("::ffff:5db8:d823")).toBe("93.184.216.35");
    expect(normalizeIpAddress("[::ffff:5db8:d823]")).toBe("93.184.216.35");
    expect(normalizeIpAddress("0:0:0:0:0:ffff:5db8:d823")).toBe("93.184.216.35");
    expect(normalizeIpAddress("::ffff:93.184.216.35")).toBe("93.184.216.35");
    expect(normalizeIpAddress("2606:2800:0220:0001::1946")).toBe(
      normalizeIpAddress("2606:2800:220:1:0:0:0:1946"),
    );
  });

  it("forwards public destinations, refuses loopback, private, and host interface addresses, and stops on close", async () => {
    const parent = mkdtempSync(join(tmpdir(), "octant-desktop-egress-"));
    cleanups.push(() => rmSync(parent, { recursive: true, force: true }));
    const upstreamPort = await startUpstreamServer("public-ok");
    const connectedAddresses: Array<string> = [];

    const started = await startHostLocalDesktopEgress({
      parentDirectory: parent,
      leaseId: decodeDesktopLeaseId(randomUUID()),
      endpoint: "loopback",
      hostAddresses: () => new Set(["93.184.216.35", "2606:2800:220:1::1946"]),
      resolveAll: async (host) => {
        if (host === "allowed.example") return ["93.184.216.34"];
        if (host === "private.example") return ["10.0.0.5"];
        if (host === "metadata.example") return ["169.254.169.254"];
        if (host === "loopback.example") return ["127.0.0.1"];
        if (host === "host-self.example") return ["93.184.216.35"];
        if (host === "host-self-mapped.example") return ["::ffff:5db8:d823"];
        if (host === "host-self-v6.example") return ["2606:2800:0220:0001:0000:0000:0000:1946"];
        return [];
      },
      connect: ({ address }) => {
        connectedAddresses.push(address);
        return netConnect({ host: "127.0.0.1", port: upstreamPort, allowHalfOpen: true });
      },
    });
    expect(started.status).toBe("listening");
    if (started.status !== "listening" || started.endpoint.kind !== "loopback") return;
    cleanups.push(started.close);
    const port = started.endpoint.port;

    // Keeps capsule-local loopback out of the proxy so lease-bound previews stay local.
    expect(started.env.NO_PROXY).toBe("127.0.0.1,localhost,::1");

    // Unauthenticated requests are refused before any upstream dial.
    const unauth = await sendProxyGet({
      port,
      url: "http://allowed.example/",
      hostHeader: "allowed.example",
    });
    expect(unauth.statusLine).toContain("407");

    // Allowed public hostname succeeds through the pinned address.
    const allowed = await sendProxyGet({
      port,
      url: "http://allowed.example/",
      hostHeader: "allowed.example",
      token: started.token,
    });
    expect(allowed.statusLine).toContain("200");
    expect(allowed.body).toBe("public-ok");
    expect(connectedAddresses).toEqual(["93.184.216.34"]);

    // Loopback, private, link-local, localhost, and host's own public IP are all refused without dialing.
    for (const target of [
      { url: "http://private.example/", hostHeader: "private.example" },
      { url: "http://metadata.example/", hostHeader: "metadata.example" },
      { url: "http://loopback.example/", hostHeader: "loopback.example" },
      { url: "http://host-self.example/", hostHeader: "host-self.example" },
      { url: "http://host-self-mapped.example/", hostHeader: "host-self-mapped.example" },
      { url: "http://host-self-v6.example/", hostHeader: "host-self-v6.example" },
      { url: "http://127.0.0.1:8080/", hostHeader: "127.0.0.1:8080" },
      { url: "http://10.0.0.1/", hostHeader: "10.0.0.1" },
      { url: "http://93.184.216.35/", hostHeader: "93.184.216.35" },
      { url: "http://[::ffff:5db8:d823]/", hostHeader: "[::ffff:5db8:d823]" },
      { url: "http://[0:0:0:0:0:ffff:5db8:d823]/", hostHeader: "[0:0:0:0:0:ffff:5db8:d823]" },
      { url: "http://[::ffff:93.184.216.35]/", hostHeader: "[::ffff:93.184.216.35]" },
      {
        url: "http://[2606:2800:0220:0001:0000:0000:0000:1946]/",
        hostHeader: "[2606:2800:0220:0001:0000:0000:0000:1946]",
      },
      { url: "http://localhost:8080/", hostHeader: "localhost:8080" },
    ]) {
      const refused = await sendProxyGet({
        port,
        url: target.url,
        hostHeader: target.hostHeader,
        token: started.token,
      });
      expect(refused.statusLine, target.url).toContain("403");
    }
    // None of the blocked destinations dialed upstream.
    expect(connectedAddresses).toEqual(["93.184.216.34"]);

    // Closing the proxy ends network access immediately.
    await started.close();
    await expect(
      sendProxyGet({
        port,
        url: "http://allowed.example/",
        hostHeader: "allowed.example",
        token: started.token,
      }),
    ).rejects.toThrow();
  });
});
