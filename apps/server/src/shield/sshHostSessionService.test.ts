import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AggregateId } from "@octant/contracts";
import type { ShieldServer } from "@octant/contracts/shield-servers";
import { encodeHostInfoReceipt, encodeOwnerReceipt } from "@octant/host-runtime";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import type { ServerCall, ServerCallInput } from "../serverProjects/serverConnection";
import type { HeadlessBuilds } from "./headlessBuilds";
import { COPY_SCRIPT, VERIFY_SCRIPT, type MemberInstallRequester } from "./memberInstall";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityError } from "../windowAuthorityStore";
import { createMemberInstallRouteHandler, MEMBER_INSTALL_PATH } from "./memberInstallRoutes";
import { SSH_SESSION_PROBE_SCRIPT, SshHostSessionService } from "./sshHostSessionService";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const SERVER_ID = decodeAggregateId("11111111-1111-4111-8111-111111111111");
const PERSON: MemberInstallRequester = {
  kind: "person",
  actor: { kind: "local-user", actorId: "win-1" as never },
};
const TAR_BYTES = Buffer.from("fake-signed-tarball");
const TAR_SHA = createHash("sha256").update(TAR_BYTES).digest("hex");
const MANIFEST_SHA = "a".repeat(64);
const SIG_SHA = "b".repeat(64);

function makeServer(overrides: Partial<ShieldServer> = {}): ShieldServer {
  return {
    serverId: SERVER_ID,
    alias: "devbox" as never,
    user: "henrik" as never,
    profile: "workspace" as never,
    deployCommands: [],
    signIn: "ssh-agent",
    ...overrides,
  };
}

function makeBuilds(options: { readonly present?: boolean } = {}): HeadlessBuilds {
  return {
    folder: "/tmp/builds",
    find: vi.fn(async () => (options.present === false ? undefined : "/tmp/builds/0.3.0.tar.gz")),
    check: vi.fn(async () => ({
      status: "verified" as const,
      bytes: TAR_BYTES,
      sha256: TAR_SHA,
      manifestSha256: MANIFEST_SHA,
      signatureSha256: SIG_SHA,
      version: "0.3.0",
      storeVersion: 5,
      ring: "stable" as const,
    })),
    download: vi.fn(() => ({
      downloadId: decodeAggregateId(randomUUID()),
      target: "linux-x64" as const,
      ring: "stable" as const,
      state: "downloading" as const,
      receivedBytes: 0,
    })),
    downloadProgress: vi.fn(() => undefined),
    leaveDownload: vi.fn(() => undefined),
  };
}

describe("SshHostSessionService", () => {
  it("refuses non-person requesters, missing servers, changed keys, and incompatible or other-user hosts", async () => {
    let knownHosts = "/tmp/known-1";
    let probeOutput =
      "system=Linux x86_64\nremoteUser=henrik\nremoteUid=1000\nstate=/home/henrik/.local/state/octant\n";
    let currentServer = makeServer();
    const service = new SshHostSessionService({
      servers: () => [currentServer],
      connection: {
        refusal: () => undefined,
        pinnedKnownHostsFile: () => knownHosts,
        run: vi.fn(
          async (): Promise<ServerCall> => ({
            status: "ran",
            exitCode: 0,
            output: Buffer.from(probeOutput),
            truncated: false,
            errorOutput: "",
          }),
        ),
      },
      builds: makeBuilds(),
      openForward: vi.fn(async () => ({
        localPort: 41001,
        localEndpoint: "http://127.0.0.1:41001",
        close: vi.fn(async () => undefined),
      })),
      uuid: randomUUID,
      now: () => 1_000,
    });
    const ac = new AbortController();

    for (const requester of [
      { kind: "restricted-device" },
      { kind: "agent-grant" },
      { kind: "routine" },
    ] as const) {
      const denied = await service.inspect(String(SERVER_ID), requester, ac.signal);
      expect(denied).toMatchObject({ kind: "member-install-refused", reason: "not-the-person" });
    }

    // Changed SSH known-hosts binding between inspect and open.
    const planRes = await service.inspect(String(SERVER_ID), PERSON, ac.signal);
    expect(planRes.kind).toBe("ssh-host-session-plan");
    if (planRes.kind !== "ssh-host-session-plan") return;
    knownHosts = "/tmp/known-2";
    const changed = await service.open(
      { planId: String(planRes.plan.planId), mode: "temporary" },
      PERSON,
      ac.signal,
    );
    expect(changed).toMatchObject({ kind: "member-install-refused", reason: "identity-mismatch" });

    // Other-user-owned running host.
    probeOutput =
      "system=Linux x86_64\nremoteUser=henrik\nremoteUid=1000\nhostInfoUid=1001\nstate=/home/henrik/.local/state/octant\n";
    const otherPlan = await service.inspect(String(SERVER_ID), PERSON, ac.signal);
    expect(otherPlan.kind).toBe("ssh-host-session-plan");
    if (otherPlan.kind !== "ssh-host-session-plan") return;
    expect(otherPlan.plan.existing.kind).toBe("other-user-owned");
    expect(otherPlan.plan.recommendedAction).toBe("refused");
    const otherOpen = await service.open(
      { planId: String(otherPlan.plan.planId), mode: "temporary" },
      PERSON,
      ac.signal,
    );
    expect(otherOpen).toMatchObject({ kind: "member-install-refused", reason: "other-user-owned" });

    // Incompatible wire protocol.
    probeOutput =
      "system=Linux x86_64\nremoteUser=henrik\nremoteUid=1000\nstate=/home/henrik/.local/state/octant\nversion=0.1.0\nwireVersion=99\n";
    const incompatPlan = await service.inspect(String(SERVER_ID), PERSON, ac.signal);
    if (incompatPlan.kind !== "ssh-host-session-plan") return;
    const incompatOpen = await service.open(
      { planId: String(incompatPlan.plan.planId), mode: "temporary" },
      PERSON,
      ac.signal,
    );
    expect(incompatOpen).toMatchObject({
      kind: "member-install-refused",
      reason: "incompatible-existing",
    });

    // Server removed.
    currentServer = makeServer({ serverId: decodeAggregateId(randomUUID()) });
    expect(await service.inspect(String(SERVER_ID), PERSON, ac.signal)).toMatchObject({
      kind: "member-install-refused",
      reason: "server-not-found",
    });
  });

  it("reuses a pre-existing running host without stopping it on disconnect and rejects identity mismatch", async () => {
    const closeForward = vi.fn(async () => undefined);
    const run = vi.fn(
      async (): Promise<ServerCall> => ({
        status: "ran",
        exitCode: 0,
        output: Buffer.from(
          [
            "system=Linux x86_64",
            "remoteUser=henrik",
            "remoteUid=1000",
            "hostInfoUid=1000",
            "state=/home/henrik/.local/state/octant",
            "owner=self-managed",
            "version=0.2.0",
            "wireVersion=1",
            "running=yes",
            "runningPort=8443",
            "runningHostId=host-existing",
            `runningFingerprint=${"c".repeat(64)}`,
          ].join("\n"),
        ),
        truncated: false,
        errorOutput: "",
      }),
    );
    const service = new SshHostSessionService({
      servers: () => [makeServer()],
      connection: { refusal: () => undefined, pinnedKnownHostsFile: () => undefined, run },
      builds: makeBuilds(),
      openForward: vi.fn(async () => ({
        localPort: 42000,
        localEndpoint: "http://127.0.0.1:42000",
        close: closeForward,
      })),
      uuid: randomUUID,
      now: () => 5_000,
    });
    const ac = new AbortController();
    const planRes = await service.inspect(String(SERVER_ID), PERSON, ac.signal);
    expect(planRes.kind).toBe("ssh-host-session-plan");
    if (planRes.kind !== "ssh-host-session-plan") return;
    expect(planRes.plan.recommendedAction).toBe("reuse-running");

    // Refuses starting a second temporary runtime when a compatible host is already running.
    expect(
      await service.open(
        { planId: String(planRes.plan.planId), mode: "temporary" },
        PERSON,
        ac.signal,
      ),
    ).toMatchObject({ kind: "member-install-refused", reason: "existing-running" });

    // Refuses wrong expected hostId / fingerprint.
    expect(
      await service.open(
        { planId: String(planRes.plan.planId), mode: "reuse", expectedHostId: "host-other" },
        PERSON,
        ac.signal,
      ),
    ).toMatchObject({ kind: "member-install-refused", reason: "identity-mismatch" });

    const opened = await service.open(
      {
        planId: String(planRes.plan.planId),
        mode: "reuse",
        expectedHostId: "host-existing",
        expectedFingerprint: "c".repeat(64),
      },
      PERSON,
      ac.signal,
    );
    expect(opened.kind).toBe("ssh-host-session");
    if (opened.kind !== "ssh-host-session") return;
    expect(opened.session.ownership).toBe("pre-existing");
    expect(opened.session.localEndpoint).toBe("http://127.0.0.1:42000");

    const disconnected = await service.disconnect(String(opened.session.sessionId), PERSON);
    expect(disconnected).toMatchObject({
      kind: "ssh-host-session",
      session: { state: "closed", ownership: "pre-existing" },
    });
    expect(closeForward).toHaveBeenCalledTimes(1);
    // Only the initial probe ran over SSH — never a stop script!
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("shares one temporary runtime across concurrent opens and waits for active turns plus idle timeout before stopping", async () => {
    let nowMs = 10_000;
    let activeAgentCount = 2;
    const stopCalls: Array<readonly string[]> = [];
    const timers: Array<{ readonly fn: () => void; readonly ms: number; cleared: boolean }> = [];
    let startCount = 0;

    const run = vi.fn(async (_server: unknown, input: ServerCallInput): Promise<ServerCall> => {
      if (input.script === SSH_SESSION_PROBE_SCRIPT) {
        return {
          status: "ran",
          exitCode: 0,
          output: Buffer.from(
            "system=Linux x86_64\nremoteUser=henrik\nremoteUid=1000\nstate=/home/henrik/.local/state/octant\n",
          ),
          truncated: false,
          errorOutput: "",
        };
      }
      if (input.script === COPY_SCRIPT) {
        return {
          status: "ran",
          exitCode: 0,
          output: Buffer.from(TAR_SHA),
          truncated: false,
          errorOutput: "",
        };
      }
      if (input.script === VERIFY_SCRIPT) {
        return {
          status: "ran",
          exitCode: 0,
          output: Buffer.from(`/home/henrik/unpacked\n${MANIFEST_SHA}\n${SIG_SHA}`),
          truncated: false,
          errorOutput: "",
        };
      }
      if (input.script.includes('owner":"temporary-ssh"')) {
        startCount += 1;
        return {
          status: "ran",
          exitCode: 0,
          output: Buffer.from("pid=4242\nport=19876\nhostId=temp-host-1\n"),
          truncated: false,
          errorOutput: "",
        };
      }
      if (input.script.includes("/health")) {
        return {
          status: "ran",
          exitCode: 0,
          output: Buffer.from(JSON.stringify({ status: "ok", activeAgentCount })),
          truncated: false,
          errorOutput: "",
        };
      }
      if (input.script.includes("kill -TERM")) {
        stopCalls.push(input.args ?? []);
        return {
          status: "ran",
          exitCode: 0,
          output: Buffer.alloc(0),
          truncated: false,
          errorOutput: "",
        };
      }
      return {
        status: "ran",
        exitCode: 1,
        output: Buffer.alloc(0),
        truncated: false,
        errorOutput: "unexpected",
      };
    });

    const closeForward = vi.fn(async () => undefined);
    const openForward = vi.fn(async () => ({
      localPort: 43000,
      localEndpoint: "http://127.0.0.1:43000",
      close: closeForward,
    }));
    const service = new SshHostSessionService({
      servers: () => [makeServer()],
      connection: { refusal: () => undefined, pinnedKnownHostsFile: () => undefined, run },
      builds: makeBuilds(),
      openForward,
      uuid: randomUUID,
      now: () => nowMs,
      scheduleTimer: (fn, ms) => {
        const entry = { fn, ms, cleared: false };
        timers.push(entry);
        return entry as never;
      },
      clearTimer: (handle) => {
        for (const entry of timers) {
          if (Object.is(entry, handle)) entry.cleared = true;
        }
      },
    });
    const ac = new AbortController();
    const planRes = await service.inspect(String(SERVER_ID), PERSON, ac.signal);
    if (planRes.kind !== "ssh-host-session-plan") throw new Error("expected plan");

    // Two concurrent opens produce one runtime and two attached clients.
    const [a, b] = await Promise.all([
      service.open(
        { planId: String(planRes.plan.planId), mode: "temporary", idleTimeoutMinutes: 2 },
        PERSON,
        ac.signal,
      ),
      service.open(
        { planId: String(planRes.plan.planId), mode: "temporary", idleTimeoutMinutes: 2 },
        PERSON,
        ac.signal,
      ),
    ]);
    expect(a.kind).toBe("ssh-host-session");
    expect(b.kind).toBe("ssh-host-session");
    if (a.kind !== "ssh-host-session" || b.kind !== "ssh-host-session") return;
    expect(a.session.sessionId).toBe(b.session.sessionId);
    expect(b.session.attachedClients).toBe(2);
    expect(startCount).toBe(1);
    expect(openForward).toHaveBeenCalledTimes(1);

    // First disconnect keeps connected.
    const d1 = await service.disconnect(String(a.session.sessionId), PERSON);
    expect(d1).toMatchObject({
      kind: "ssh-host-session",
      session: { state: "connected", attachedClients: 1 },
    });
    expect(closeForward).not.toHaveBeenCalled();

    // Second disconnect with active turns closes local forward, enters draining-idle, does NOT stop runtime.
    const d2 = await service.disconnect(String(a.session.sessionId), PERSON);
    expect(d2).toMatchObject({
      kind: "ssh-host-session",
      session: { state: "draining-idle", activeTurns: 2 },
    });
    expect(closeForward).toHaveBeenCalledTimes(1);
    expect(stopCalls).toHaveLength(0);

    // Turns drain to 0 -> recheck schedules idle timeout (2 min), still doesn't stop yet.
    activeAgentCount = 0;
    nowMs += 15_000;
    timers.at(-1)?.fn();
    await new Promise((r) => setTimeout(r, 10));
    expect(stopCalls).toHaveLength(0);
    expect(service.read(String(a.session.sessionId), PERSON)).toMatchObject({
      kind: "ssh-host-session",
      session: { state: "draining-idle", activeTurns: 0 },
    });

    // Idle timeout expires -> stops only this session's exact PID and directory.
    nowMs += 120_000;
    timers.at(-1)?.fn();
    await new Promise((r) => setTimeout(r, 10));
    expect(stopCalls).toHaveLength(1);
    expect(stopCalls[0]?.[1]).toBe(String(a.session.sessionId));
    expect(stopCalls[0]?.[2]).toBe("4242");
    expect(service.read(String(a.session.sessionId), PERSON)).toMatchObject({
      kind: "ssh-host-session",
      session: { state: "closed" },
    });
  });

  it("cleans up temporary directory and tunnel on interrupted bootstrap and delegates explicit adoption", async () => {
    const stopCalls: number[] = [];
    const run = vi.fn(async (_s: unknown, input: ServerCallInput): Promise<ServerCall> => {
      if (input.script === SSH_SESSION_PROBE_SCRIPT) {
        return {
          status: "ran",
          exitCode: 0,
          output: Buffer.from(
            "system=Linux x86_64\nremoteUser=henrik\nremoteUid=1000\nstate=/home/henrik/.local/state/octant\n",
          ),
          truncated: false,
          errorOutput: "",
        };
      }
      if (input.script === COPY_SCRIPT) {
        return {
          status: "ran",
          exitCode: 0,
          output: Buffer.from(TAR_SHA),
          truncated: false,
          errorOutput: "",
        };
      }
      if (input.script === VERIFY_SCRIPT) {
        return {
          status: "ran",
          exitCode: 0,
          output: Buffer.from(`/u\n${MANIFEST_SHA}\n${SIG_SHA}`),
          truncated: false,
          errorOutput: "",
        };
      }
      if (input.script.includes('owner":"temporary-ssh"')) {
        return {
          status: "ran",
          exitCode: 0,
          output: Buffer.from("pid=99\nport=19999\n"),
          truncated: false,
          errorOutput: "",
        };
      }
      if (input.script.includes("kill -TERM")) {
        stopCalls.push(1);
        return {
          status: "ran",
          exitCode: 0,
          output: Buffer.alloc(0),
          truncated: false,
          errorOutput: "",
        };
      }
      return {
        status: "ran",
        exitCode: 1,
        output: Buffer.alloc(0),
        truncated: false,
        errorOutput: "",
      };
    });
    const service = new SshHostSessionService({
      servers: () => [makeServer()],
      connection: { refusal: () => undefined, pinnedKnownHostsFile: () => undefined, run },
      builds: makeBuilds(),
      openForward: vi.fn(async () => {
        throw new Error("tunnel failed");
      }),
      uuid: randomUUID,
      now: () => 1_000,
    });
    const planRes = await service.inspect(String(SERVER_ID), PERSON, new AbortController().signal);
    if (planRes.kind !== "ssh-host-session-plan") throw new Error("expected plan");
    const failed = await service.open(
      { planId: String(planRes.plan.planId), mode: "temporary" },
      PERSON,
      new AbortController().signal,
    );
    expect(failed.kind).toBe("member-install-refused");
    expect(stopCalls).toHaveLength(1);

    // Offline target without cached build triggers controller-side download.
    const dlService = new SshHostSessionService({
      servers: () => [makeServer()],
      connection: { refusal: () => undefined, pinnedKnownHostsFile: () => undefined, run },
      builds: makeBuilds({ present: false }),
      uuid: randomUUID,
      now: () => 1_000,
    });
    const dlRes = await dlService.inspect(String(SERVER_ID), PERSON, new AbortController().signal);
    expect(dlRes.kind).toBe("member-build-download");

    // Route handler rejects missing auth with 401 and rejects adopt without confirmAdopt: true.
    const prepare = vi.fn(async () => ({
      kind: "member-install-refused" as const,
      reason: "no-private-address" as const,
      message: "ok",
    }));
    const handler = createMemberInstallRouteHandler({
      windowAuthorityStore: {
        authenticateAuthority: () => {
          throw new WindowAuthorityError("unauthorized", "missing capability");
        },
      } as never,
      service: {
        prepare,
        confirm: vi.fn(),
        progress: vi.fn(),
        downloadProgress: vi.fn(),
        leaveDownload: vi.fn(),
      } as never,
      upkeep: {
        members: vi.fn(),
        prepareUpdate: vi.fn(),
        confirmUpdate: vi.fn(),
        updateProgress: vi.fn(),
        prepareRemoval: vi.fn(),
        confirmRemoval: vi.fn(),
        removalProgress: vi.fn(),
      } as never,
      sshSessions: service,
    });
    const badReq = await handler(
      new Request(`http://127.0.0.1:4000${MEMBER_INSTALL_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "adopt-ssh-host-session",
          serverId: String(SERVER_ID),
          confirmAdopt: false,
        }),
      }),
    );
    expect(badReq?.status).toBe(401);

    const makeAuthedRequest = (confirmAdopt: boolean) => {
      const req = new Request(`http://127.0.0.1:4000${MEMBER_INSTALL_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "adopt-ssh-host-session",
          serverId: String(SERVER_ID),
          confirmAdopt,
        }),
      });
      bindPrincipalRouteContext(req, {
        principal: { kind: "local-window", windowId: "win-1", capabilityGeneration: 0 },
        scopeId: "win-1" as never,
      });
      return req;
    };
    const rejectedAdopt = await handler(makeAuthedRequest(false));
    expect(rejectedAdopt?.status).toBe(400);
    expect(prepare).not.toHaveBeenCalled();

    const acceptedAdopt = await handler(makeAuthedRequest(true));
    expect(acceptedAdopt?.status).toBe(409);
    expect(prepare).toHaveBeenCalledTimes(1);

    const readReq = new Request(`http://127.0.0.1:4000${MEMBER_INSTALL_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "read-ssh-host-session",
        sshSessionId: randomUUID(),
      }),
    });
    bindPrincipalRouteContext(readReq, {
      principal: { kind: "local-window", windowId: "win-1", capabilityGeneration: 0 },
      scopeId: "win-1" as never,
    });
    const readRes = await handler(readReq);
    expect(readRes?.status).toBe(409);
  });

  it("probes real octant-host.json and run/owner.json receipts and never launches with port 0", () => {
    const source = readFileSync(new URL("./sshHostSessionService.ts", import.meta.url), "utf8");
    expect(source).not.toContain("host-info.json");
    expect(source).not.toContain("--port 0");
    expect(source).not.toContain("OCTANT_SERVER_PORT=0");
    if (process.platform === "win32") return;

    const root = mkdtempSync(join(tmpdir(), "octant-ssh-probe-"));
    try {
      const dataDir =
        process.platform === "darwin"
          ? join(root, "Library", "Application Support", "Octant")
          : join(root, "xdg-data", "octant");
      const stateDir = process.platform === "darwin" ? dataDir : join(root, "xdg-state", "octant");
      mkdirSync(join(dataDir, "run"), { recursive: true });
      mkdirSync(join(stateDir, "install", "current"), { recursive: true });
      writeFileSync(
        join(stateDir, "install", "installation.json"),
        JSON.stringify({ schemaVersion: 1, owner: "self-managed", origin: "installer-script" }),
      );
      writeFileSync(
        join(stateDir, "install", "current", "octant-artifact.json"),
        JSON.stringify({ artifactVersion: "0.90.0", storeVersion: 141, wireVersion: "1" }),
      );
      const hostId = randomUUID();
      const instanceId = randomUUID();
      const endpoint = join(root, "octant.sock");
      writeFileSync(
        join(dataDir, "octant-host.json"),
        encodeHostInfoReceipt({
          schemaVersion: 1,
          hostId,
          instanceId,
          url: "http://127.0.0.1:14910/",
          controlEndpoint: endpoint,
          serviceMode: "service",
          serverVersion: "0.90.0",
          wireVersion: "1",
          updatedAt: "2026-12-18T21:00:00.000Z",
        }),
      );
      writeFileSync(
        join(dataDir, "run", "owner.json"),
        encodeOwnerReceipt({
          schemaVersion: 1,
          hostId,
          instanceId,
          endpoint,
          pid: process.pid,
          processStart: "12345",
          serverVersion: "0.90.0",
          wireVersion: "1",
          serviceMode: "service",
          nonceDigest: "a".repeat(64),
          createdAt: "2026-12-18T21:00:00.000Z",
        }),
      );

      const output = execFileSync("/bin/sh", ["-c", SSH_SESSION_PROBE_SCRIPT], {
        encoding: "utf8",
        env: {
          ...process.env,
          HOME: root,
          XDG_DATA_HOME: join(root, "xdg-data"),
          XDG_STATE_HOME: join(root, "xdg-state"),
        },
      });
      const lines = new Map(
        output
          .trim()
          .split("\n")
          .map((line) => {
            const idx = line.indexOf("=");
            return [line.slice(0, idx), line.slice(idx + 1)] as const;
          }),
      );
      expect(lines.get("owner")).toBe("self-managed");
      expect(lines.get("version")).toBe("0.90.0");
      expect(lines.get("storeVersion")).toBe("141");
      expect(lines.get("wireVersion")).toBe("1");
      expect(lines.get("running")).toBe("yes");
      expect(lines.get("runningPort")).toBe("14910");
      expect(lines.get("runningHostId")).toBe(hostId);
      expect(lines.get("runningVersion")).toBe("0.90.0");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
