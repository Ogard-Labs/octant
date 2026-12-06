import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { decideProviderRuntimeEgress } from "@octant/domain/safe-network-policy";
import { startEgressHarness } from "../harness/nativeHarnessEgressProxy.test-support";
import { LINUX_EGRESS_FORWARDER_SOURCE, proxiedLaunchEnvironment } from "./proxiedNetworkEgress";
import { deferredProxyEnvironment, DEFERRED_PROXY_SOURCE } from "./deferredProxyEnvironment";

const directories: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))),
  );
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

// The forwarder runs inside the Linux capsule, but it is plain Node, so its
// relay and exit behaviour are checked here on any host with a free port
// standing in for the capsule's fixed one.
describe("Linux egress forwarder", () => {
  async function forwarderFixture() {
    const directory = realpathSync(mkdtempSync(join(tmpdir(), "octant-forwarder-")));
    directories.push(directory);
    const script = join(directory, "forwarder.cjs");
    writeFileSync(script, LINUX_EGRESS_FORWARDER_SOURCE);
    const socket = join(directory, "proxy.sock");
    const received: string[] = [];
    // The host proxy's side: answers each connection with what it read.
    const proxy = createServer({ allowHalfOpen: true }, (connection) => {
      let text = "";
      connection.on("data", (chunk: Buffer) => {
        text += chunk.toString("latin1");
      });
      connection.on("end", () => {
        received.push(text);
        connection.end(`proxy saw ${text}`);
      });
    });
    servers.push(proxy);
    await new Promise<void>((done) => proxy.listen(socket, () => done()));
    const port = await freePort();
    const run = (command: ReadonlyArray<string>, environment?: NodeJS.ProcessEnv) =>
      new Promise<{
        readonly code: number | null;
        readonly stdout: string;
        readonly stderr: string;
      }>((done) => {
        const child = spawn(process.execPath, [script, socket, String(port), ...command], {
          detached: process.platform !== "win32",
          ...(environment === undefined ? {} : { env: environment }),
        });
        const timer = setTimeout(() => {
          if (process.platform !== "win32" && child.pid !== undefined) {
            try {
              process.kill(-child.pid, "SIGKILL");
              return;
            } catch {
              /* The owned group may have exited. */
            }
          }
          child.kill("SIGKILL");
        }, 3000);
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
        child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
        child.once("error", () => {
          clearTimeout(timer);
          done({ code: null, stdout, stderr: "Fixture spawn failed" });
        });
        child.on("close", (code) => {
          clearTimeout(timer);
          done({ code, stdout, stderr });
        });
      });
    return { run, port, received };
  }

  it("relays the command's loopback connection to the host socket byte for byte", async () => {
    const forwarder = await forwarderFixture();
    const client = [
      "const net = require('node:net');",
      `const socket = net.connect({ host: '127.0.0.1', port: ${forwarder.port}, allowHalfOpen: true });`,
      "let answer = '';",
      "socket.on('data', (chunk) => (answer += chunk));",
      "socket.on('end', () => process.stdout.write(answer));",
      "socket.end('CONNECT registry.example.com:443 HTTP/1.1\\r\\n\\r\\n');",
    ].join("\n");

    const result = await forwarder.run([process.execPath, "-e", client]);

    expect(result).toMatchObject({
      code: 0,
      stdout: "proxy saw CONNECT registry.example.com:443 HTTP/1.1\r\n\r\n",
    });
    expect(forwarder.received).toEqual(["CONNECT registry.example.com:443 HTTP/1.1\r\n\r\n"]);
  });

  it("exits with the command's status", async () => {
    const forwarder = await forwarderFixture();
    expect((await forwarder.run(["/bin/sh", "-c", "exit 7"])).code).toBe(7);
  });
  it("restores only the selected host runtime's Node mode after the forwarder removes its inherited flag", async () => {
    const forwarder = await forwarderFixture();
    const environment = {
      PATH: "/usr/bin:/bin",
      ELECTRON_RUN_AS_NODE: "1",
      [DEFERRED_PROXY_SOURCE]: "http://synthetic@127.0.0.1:1",
    };
    expect(
      (await forwarder.run(["/bin/sh", "-c", 'test -z "${ELECTRON_RUN_AS_NODE+x}"'], environment))
        .code,
    ).toBe(0);
    const target = deferredProxyEnvironment(
      "/bin/sh",
      ["-c", 'test "$ELECTRON_RUN_AS_NODE" = 1'],
      "electron-node",
    );
    expect((await forwarder.run([target.command, ...target.args], environment)).code).toBe(0);
  });

  it("never runs the command when it cannot listen", async () => {
    const forwarder = await forwarderFixture();
    const taken = createServer();
    servers.push(taken);
    await new Promise<void>((done) => taken.listen(forwarder.port, "127.0.0.1", () => done()));
    const directory = realpathSync(mkdtempSync(join(tmpdir(), "octant-forwarder-marker-")));
    directories.push(directory);
    const marker = join(directory, "ran");

    const result = await forwarder.run(["/usr/bin/touch", marker]);

    expect(result.code).toBe(125);
    expect(result.stderr).toContain("octant-egress-forwarder: cannot listen");
    expect(existsSync(marker)).toBe(false);
  });
});

describe("Linux egress forwarder server relay", () => {
  it("carries a command's connection on a server port to the host relay's socket and nowhere else", async () => {
    // A Unix socket path has a short limit, and macOS's own temporary folder is long.
    const directory = realpathSync(mkdtempSync("/tmp/octant-server-relay-"));
    directories.push(directory);
    const script = join(directory, "forwarder.cjs");
    writeFileSync(script, LINUX_EGRESS_FORWARDER_SOURCE);
    const proxySocket = join(directory, "proxy.sock");
    const relaySocket = join(directory, "relay.sock");
    const proxySaw: string[] = [];
    const proxy = createServer((connection) => {
      connection.on("data", (chunk: Buffer) => proxySaw.push(chunk.toString()));
    });
    // The host relay to one server's address.
    const relay = createServer((connection) => {
      connection.on("data", (chunk: Buffer) => connection.end(`server saw ${chunk.toString()}`));
    });
    servers.push(proxy, relay);
    await new Promise<void>((done) => proxy.listen(proxySocket, () => done()));
    await new Promise<void>((done) => relay.listen(relaySocket, () => done()));
    const serverPort = await freePort();
    const forwarderPort = await freePort();
    const client = [
      "const net = require('node:net');",
      `const socket = net.connect({ host: '127.0.0.1', port: ${serverPort} });`,
      "let answer = '';",
      "socket.on('data', (chunk) => (answer += chunk));",
      "socket.on('close', () => process.stdout.write(answer));",
      "socket.write('SSH-2.0-test');",
    ].join("\n");
    const output = await new Promise<string>((done) => {
      const child = spawn(process.execPath, [
        script,
        proxySocket,
        String(forwarderPort),
        "--server-relay",
        String(serverPort),
        relaySocket,
        process.execPath,
        "-e",
        client,
      ]);
      let stdout = "";
      child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
      child.on("close", () => done(stdout));
    });

    expect(output).toBe("server saw SSH-2.0-test");
    // The bytes went to the relay alone, never through the egress proxy.
    expect(proxySaw).toEqual([]);
  });

  it("refuses a server relay that names no absolute socket before the command runs", async () => {
    const directory = realpathSync(mkdtempSync("/tmp/octant-server-relay-"));
    directories.push(directory);
    const script = join(directory, "forwarder.cjs");
    writeFileSync(script, LINUX_EGRESS_FORWARDER_SOURCE);
    const marker = join(directory, "ran");
    const code = await new Promise<number | null>((done) => {
      const child = spawn(process.execPath, [
        script,
        join(directory, "proxy.sock"),
        "3128",
        "--server-relay",
        "2201",
        "relay.sock",
        "/usr/bin/touch",
        marker,
      ]);
      child.on("close", (exit) => done(exit));
    });
    expect(code).toBe(125);
    expect(existsSync(marker)).toBe(false);
  });
});

describe("Linux egress forwarder loopback relay", () => {
  it("carries a tool bridge connection through the launch's proxy, and only to the launch's own port", async () => {
    // A Unix socket path has a short limit, and macOS's own temporary folder is long.
    const directory = realpathSync(mkdtempSync("/tmp/octant-relay-"));
    directories.push(directory);
    const script = join(directory, "forwarder.cjs");
    writeFileSync(script, LINUX_EGRESS_FORWARDER_SOURCE);
    // The host's tool bridge, which the proxy dials for the launch's own port.
    const bridge = createServer((connection) => {
      connection.on("data", (chunk: Buffer) => connection.end(`bridge saw ${chunk.toString()}`));
    });
    servers.push(bridge);
    await new Promise<void>((done) => bridge.listen(0, "127.0.0.1", () => done()));
    const address = bridge.address();
    const bridgePort = typeof address === "object" && address !== null ? address.port : 0;
    const relayPort = await freePort();
    const otherPort = await freePort();
    const forwarderPort = await freePort();
    const harness = await startEgressHarness({
      endpoint: { kind: "unix-socket", parentDirectory: directory },
      decision: {
        kind: "provider-runtime",
        decide: (destination) =>
          decideProviderRuntimeEgress({
            destination,
            providerDomains: [],
            launchLoopbackPorts: [relayPort],
            places: [],
            projectRules: [],
            reviewerAllowed: [],
            now: new Date().toISOString(),
          }),
        privateAddressAllowed: ({ address: dialed, port, by }) =>
          by === "launch" && dialed === "127.0.0.1" && port === relayPort,
      },
      resolve: async (host) => [host],
      // Outside a capsule the relay and the bridge cannot share a port, so the dialer maps one to the other.
      routes: new Map([["127.0.0.1", bridgePort]]),
    });
    const endpoint = harness.proxy.endpoint;
    if (endpoint.kind !== "unix-socket") throw new Error("Expected a socket endpoint.");
    const client = (port: number) =>
      [
        "const net = require('node:net');",
        `const socket = net.connect({ host: '127.0.0.1', port: ${port} });`,
        "let answer = '';",
        "socket.on('data', (chunk) => (answer += chunk));",
        "socket.on('error', () => undefined);",
        "socket.on('close', () => process.stdout.write(answer === '' ? 'closed' : answer));",
        "socket.write('ping');",
      ].join("\n");
    const run = (port: number) =>
      new Promise<string>((done) => {
        const child = spawn(
          process.execPath,
          [
            script,
            endpoint.path,
            String(forwarderPort),
            "--loopback",
            String(relayPort),
            "--loopback",
            String(otherPort),
            process.execPath,
            "-e",
            client(port),
          ],
          {
            env: {
              ...process.env,
              ...proxiedLaunchEnvironment(endpoint, harness.proxy.token),
            },
          },
        );
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
        child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
        // A forwarder that cannot listen exits 125 before the client runs; its
        // reason is the useful failure, not the empty output.
        child.on("close", (code) => done(code === 125 ? stderr : stdout));
      });

    expect(await run(relayPort)).toBe("bridge saw ping");
    // A relay port the launch does not serve is refused at the proxy.
    expect(await run(otherPort)).toBe("closed");
    const closed = await harness.proxy.close();
    expect(closed.status === "summarized" ? closed.summary.entries : []).toEqual([
      expect.objectContaining({ host: "127.0.0.1", port: relayPort, decision: "allowed" }),
      expect.objectContaining({ host: "127.0.0.1", port: otherPort, decision: "refused" }),
    ]);
  });
});

// The forwarder is handed port numbers and binds them itself, so a test can only
// pick a port it saw free. A port the kernel assigned for port 0 comes from the
// ephemeral range, where on Linux a parallel test's listener or outgoing
// connection took a just-freed port about a third of the time within 100 ms;
// the forwarder then refused with EADDRINUSE before the command ran, and hosted
// CI saw empty output. Picking below every platform's default ephemeral range
// (Linux 32768, macOS and Windows 49152) leaves the kernel nothing to hand out
// there. The set keeps one test's ports distinct.
const pickedPorts = new Set<number>();

async function freePort(): Promise<number> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const port = 20_000 + Math.floor(Math.random() * 12_000);
    if (pickedPorts.has(port) || !(await canListen(port))) continue;
    pickedPorts.add(port);
    return port;
  }
  throw new Error("No free loopback port below the ephemeral range.");
}

function canListen(port: number): Promise<boolean> {
  return new Promise((done) => {
    const server = createServer();
    server.once("error", () => done(false));
    server.listen({ host: "127.0.0.1", port, exclusive: true }, () =>
      server.close(() => done(true)),
    );
  });
}
