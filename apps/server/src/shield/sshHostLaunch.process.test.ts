import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { isCanonicalLaunchSessionToken } from "@octant/contracts";
import { ShieldServer } from "@octant/contracts/shield-servers";
import {
  deriveHostRuntimeHostId,
  encodeHostInfoReceipt,
  encodeOwnerReceipt,
  readHostRuntimeProcessStart,
  resolveHostRuntimePaths,
} from "@octant/host-runtime";
import { Schema } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { healthResponse } from "../health";
import { createLaunchSessionRouteHandler } from "../launchSessionRoutes";
import { LaunchSessionStore } from "../launchSessionStore";
import { nodeServe } from "../nodeServe";
import { serverRemoteCommand } from "../serverProjects/serverConnection";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { SSH_HOST_LAUNCH_SCRIPT } from "./sshHostLaunch";
import { openSshHostLoopbackForward } from "./sshHostLoopbackForward";

const linux = process.platform === "linux" && existsSync("/usr/bin/python3");

it.skipIf(!linux)(
  "prefers the exact target port, keeps an address-only forward on collision and releases the listener",
  async () => {
    const server = Schema.decodeUnknownSync(ShieldServer)({
      serverId: randomUUID(),
      alias: "example",
      user: "example",
      profile: "operate",
      deployCommands: [],
    });
    const open = async (port: number) => {
      const forward = await openSshHostLoopbackForward({
        server,
        remotePort: port,
        signal: new AbortController().signal,
        servers: () => [server],
        sshPath: "/no-ssh",
      });
      onTestFinished(forward.close);
      return forward;
    };
    const temporary = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async () => new Response(),
    });
    const port = Number(new URL(temporary.url).port);
    await temporary.stop(true);
    const first = await open(port);
    expect(first.localEndpoint).toBe(`http://127.0.0.1:${port}`);
    expect(first.ownsTargetOrigin?.()).toBe(true);
    const second = await open(port);
    expect(second.localPort).not.toBe(port);
    expect(second.ownsTargetOrigin?.()).toBe(false);
    expect(
      (await fetch(first.localEndpoint, { headers: { "x-octant-desktop-secret": "blocked" } }))
        .status,
    ).toBe(400);
    await first.close();
    expect(first.ownsTargetOrigin?.()).toBe(false);
    await expect(fetch(first.localEndpoint)).rejects.toThrow();
  },
);

it.skipIf(!linux)(
  "mints on the receipt owner's live HTTP connection and exchanges one token at exactly its origin",
  async () => {
    const home = mkdtempSync(join(tmpdir(), "octant-launch-"));
    onTestFinished(() => rmSync(home, { recursive: true, force: true }));
    const { uid, username } = userInfo();
    const stateRoot = join(home, ".local/state/octant");
    const dataRoot = join(home, ".local/share/octant");
    const secret = randomBytes(32).toString("base64url");
    const handler = createLaunchSessionRouteHandler({
      desktopBridgeSecret: secret,
      launchSessionStore: new LaunchSessionStore(),
      windowAuthorityStore: new WindowAuthorityStore(),
    });
    const instanceId = randomUUID();
    const version = "1.2.3";
    let reported = instanceId;
    let onMint = () => {};
    let mints = 0;
    let redirect = false;
    let hasRenderer = true;
    const target = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        if (hasRenderer && new URL(request.url).pathname === "/") {
          return new Response("<html></html>", { headers: { "content-type": "text/html" } });
        }
        if (new URL(request.url).pathname === "/health") {
          return redirect
            ? Response.redirect(new URL("/unexpected", request.url))
            : healthResponse(version, reported);
        }
        if (new URL(request.url).pathname === "/api/desktop/launch-sessions") {
          mints++;
          onMint();
        }
        return (await handler(request)) ?? new Response(null, { status: 404 });
      },
    });
    onTestFinished(() => target.stop(true));
    const url = new URL(target.url);
    const invoke = async (input: object) =>
      await new Promise<{ success: boolean; output: string; error: string }>((resolve) => {
        const child = execFile(
          "/bin/sh",
          ["-c", serverRemoteCommand(SSH_HOST_LAUNCH_SCRIPT)],
          {
            timeout: 10_000,
            env: { HOME: home, PATH: "/usr/bin:/bin" },
            encoding: "utf8",
          },
          (error, output, stderr) => resolve({ success: error === null, output, error: stderr }),
        );
        child.stdin?.end(JSON.stringify(input));
      });
    const processStart = await readHostRuntimeProcessStart(process.pid);
    const fixture = (temporary: boolean) => {
      const sessionId = randomUUID();
      const state = temporary ? join(stateRoot, "ssh-sessions", sessionId) : stateRoot;
      const data = temporary ? join(state, "data") : dataRoot;
      const owner = temporary ? "temporary-ssh" : "self-managed";
      mkdirSync(join(state, "install"), { mode: 0o700, recursive: true });
      mkdirSync(join(data, "run"), { mode: 0o700, recursive: true });
      const paths = resolveHostRuntimePaths({
        env: { OCTANT_DATA_DIR: data },
        home,
        platform: "linux",
        temporaryDirectory: home,
        uid,
      });
      const write = (path: string, value: string) => writeFileSync(path, value, { mode: 0o600 });
      write(
        join(state, "install/installation.json"),
        JSON.stringify({
          schemaVersion: 1,
          owner,
          origin: temporary ? "ssh-temporary" : "installer-script",
        }),
      );
      if (temporary) {
        write(join(state, "session-id"), sessionId);
        write(join(state, "runtime.pid"), String(process.pid));
      }
      const hostId = deriveHostRuntimeHostId(data);
      const shared = {
        schemaVersion: 1,
        hostId,
        instanceId,
        serverVersion: version,
        wireVersion: "1",
        serviceMode: "foreground",
      } as const;
      const now = new Date().toISOString();
      const host = { ...shared, url: url.href, controlEndpoint: paths.socketPath, updatedAt: now };
      const receipt = {
        ...shared,
        endpoint: paths.socketPath,
        processStart,
        pid: process.pid,
        nonceDigest: "a".repeat(64),
        createdAt: now,
      };
      write(paths.hostInfoPath, encodeHostInfoReceipt(host));
      write(paths.ownerReceiptPath, encodeOwnerReceipt(receipt));
      write(paths.bridgeSecretPath, secret);
      const expected = {
        owner,
        user: username,
        uid: String(uid),
        stateRoot,
        dataRoot,
        hostId,
        instanceId,
        version,
        wire: "1",
        port: Number(url.port),
        ...(temporary ? { sessionId, remotePid: String(process.pid) } : {}),
      };
      return { paths, expected, host, receipt };
    };
    const installed = fixture(false);
    const temp = fixture(true);
    const exchange = async (launchToken: string, origin: string) =>
      await fetch(new URL("/api/shell/launch-session", url), {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ launchToken }),
      });
    for (const { expected } of [installed, temp]) {
      const launch = await invoke(expected);
      expect(launch.success).toBe(true);
      expect(launch.error).toBe("");
      expect(isCanonicalLaunchSessionToken(launch.output)).toBe(true);
      expect(launch.output === secret).toBe(false);
      expect((await exchange(launch.output, url.origin)).status).toBe(200);
      expect((await exchange(launch.output, url.origin)).status).toBe(400);
      const second = await invoke(expected);
      expect(second.success).toBe(true);
      expect(
        (await exchange(second.output, url.origin.replace("127.0.0.1", "localhost"))).status,
      ).toBe(400);
      expect((await exchange(second.output, url.origin)).status).toBe(400);
    }
    expect(mints).toBe(4);
    const refused = async (expected: object) => {
      const result = await invoke(expected);
      expect(result.success).toBe(false);
      expect(result.output.length + result.error.length).toBe(0);
    };
    const { expected, paths, receipt, host } = installed;
    await refused({ ...temp.expected, remotePid: "1" });
    await refused({ ...expected, owner: "desktop" });
    await refused({ ...expected, uid: String(uid + 1) });
    await refused({ ...expected, hostId: randomUUID() });
    await refused({ ...expected, instanceId: randomUUID() });
    hasRenderer = false;
    await refused(expected);
    hasRenderer = true;
    reported = randomUUID();
    await refused(expected);
    reported = instanceId;
    redirect = true;
    await refused(expected);
    redirect = false;
    writeFileSync(
      paths.ownerReceiptPath,
      encodeOwnerReceipt({ ...receipt, processStart: "linux:wrong" }),
    );
    await refused(expected);
    // Health can be copied. Even a matching PID/start pair must own the accepted socket.
    writeFileSync(
      paths.ownerReceiptPath,
      encodeOwnerReceipt({
        ...receipt,
        pid: process.ppid,
        processStart: await readHostRuntimeProcessStart(process.ppid),
      }),
    );
    await refused(expected);
    writeFileSync(paths.ownerReceiptPath, encodeOwnerReceipt(receipt));
    writeFileSync(paths.hostInfoPath, encodeHostInfoReceipt({ ...host, url: url.href + "other" }));
    await refused(expected);
    writeFileSync(paths.hostInfoPath, encodeHostInfoReceipt(host));
    for (const file of [paths.hostInfoPath, paths.ownerReceiptPath, paths.bridgeSecretPath]) {
      chmodSync(file, 0o644);
      await refused(expected);
      chmodSync(file, 0o600);
    }
    expect(mints).toBe(4);
    onMint = () => {
      reported = randomUUID();
    };
    await refused(expected);
    reported = instanceId;
    onMint = () => {
      writeFileSync(
        paths.ownerReceiptPath,
        encodeOwnerReceipt({ ...receipt, instanceId: randomUUID() }),
      );
    };
    await refused(expected);
    expect(mints).toBe(6);
    writeFileSync(paths.ownerReceiptPath, encodeOwnerReceipt(receipt));
    rmSync(paths.bridgeSecretPath);
    symlinkSync(temp.paths.bridgeSecretPath, paths.bridgeSecretPath);
    await refused(expected);
    expect(mints).toBe(6);
  },
);
