import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AggregateId } from "@octant/contracts";
import type { ShieldServer } from "@octant/contracts/shield-servers";
import { encodeHostInfoReceipt, encodeOwnerReceipt } from "@octant/host-runtime";
import { Schema } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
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

  function ran(output: string) {
    return {
      status: "ran" as const,
      exitCode: 0,
      output: Buffer.from(output),
      truncated: false,
      errorOutput: "",
    };
  }

  function health(activeAgentCount: number) {
    return ran(JSON.stringify({ product: "Octant", status: "ok", activeAgentCount }));
  }

  async function temporarySession() {
    vi.useFakeTimers({ now: 10_000 });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const readHealth = vi.fn(async (): Promise<ServerCall> => health(0));
    const stop = vi.fn(async (_args: ReadonlyArray<string>): Promise<ServerCall> => ran(""));
    const checkStop = vi.fn(async (): Promise<ServerCall> => ran("stopped"));
    const registry = { servers: [makeServer()], pin: "/tmp/known-1" };
    const verify = vi.fn(() => ran(`/home/henrik/unpacked\n${MANIFEST_SHA}\n${SIG_SHA}`));
    const start = vi.fn(() => ran("pid=4242\nport=19876\nhostId=temp-host-1\n"));

    const run = async (_server: unknown, input: ServerCallInput): Promise<ServerCall> => {
      if (input.script === SSH_SESSION_PROBE_SCRIPT) {
        return ran(
          "system=Linux x86_64\nremoteUser=henrik\nremoteUid=1000\nstate=/home/henrik/.local/state/octant\n",
        );
      }
      if (input.script === COPY_SCRIPT) return ran(TAR_SHA);
      if (input.script === VERIFY_SCRIPT) return verify();
      if (input.script.includes('owner":"temporary-ssh"')) return start();
      if (input.script.includes("/health")) return readHealth();
      if (input.script.includes("kill -TERM")) return stop(input.args ?? []);
      if (input.script.includes("runtime.pid")) return checkStop();
      throw new Error("Unexpected SSH call");
    };

    const closeForward = vi.fn(async () => undefined);
    const openForward = vi.fn(async () => ({
      localPort: 43000,
      localEndpoint: "http://127.0.0.1:43000",
      close: closeForward,
    }));
    const service = new SshHostSessionService({
      servers: () => registry.servers,
      connection: { refusal: () => undefined, pinnedKnownHostsFile: () => registry.pin, run },
      builds: makeBuilds(),
      openForward,
      uuid: randomUUID,
      now: Date.now,
    });
    onTestFinished(() => service.dispose());
    const signal = new AbortController().signal;
    const planRes = await service.inspect(String(SERVER_ID), PERSON, signal);
    if (planRes.kind !== "ssh-host-session-plan") throw new Error("Expected an SSH session plan");
    const open = async () => {
      const result = await service.open(
        { planId: String(planRes.plan.planId), mode: "temporary", idleTimeoutMinutes: 2 },
        PERSON,
        signal,
      );
      if (result.kind !== "ssh-host-session") throw new Error(JSON.stringify(result));
      return result.session;
    };
    return {
      service,
      open,
      start,
      openForward,
      closeForward,
      readHealth,
      stop,
      checkStop,
      registry,
      verify,
    };
  }

  it("shares one temporary runtime across concurrent opens and waits for active turns plus idle timeout before stopping", async () => {
    const { service, open, start, openForward, closeForward, readHealth, stop } =
      await temporarySession();
    const [a, b] = await Promise.all([open(), open()]);
    const id = String(a.sessionId);
    expect(b.sessionId).toBe(a.sessionId);
    expect(b.attachedClients).toBe(2);
    expect(start).toHaveBeenCalledTimes(1);
    expect(openForward).toHaveBeenCalledTimes(1);

    expect(await service.disconnect(id, PERSON)).toMatchObject({
      session: { state: "connected", attachedClients: 1 },
    });
    expect(closeForward).not.toHaveBeenCalled();
    expect(readHealth).not.toHaveBeenCalled();

    readHealth
      .mockResolvedValueOnce(health(2))
      .mockResolvedValueOnce({ status: "unreachable", message: "offline" });
    expect(await service.disconnect(id, PERSON)).toMatchObject({
      session: { state: "draining-idle", activeTurns: 2 },
    });
    expect(closeForward).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(service.read(id, PERSON)).toMatchObject({ session: { activeTurns: 2 } });
    expect(service.read(id, PERSON)).not.toHaveProperty("session.idleShutdownAt");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(service.read(id, PERSON)).toMatchObject({
      session: {
        state: "draining-idle",
        activeTurns: 0,
        idleShutdownAt: new Date(Date.now() + 120_000).toISOString(),
      },
    });

    await vi.advanceTimersByTimeAsync(119_999);
    expect(stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(stop).toHaveBeenCalledExactlyOnceWith([
      `/home/henrik/.local/state/octant/ssh-sessions/${id}`,
      id,
      "4242",
    ]);
    expect(service.read(id, PERSON)).toMatchObject({ session: { state: "closed" } });
  });

  it("waits for a complete health response with a valid count before starting the idle timer", async () => {
    const { service, open, readHealth, stop } = await temporarySession();
    const id = String((await open()).sessionId);
    readHealth.mockRejectedValueOnce(new Error("connection lost"));
    expect(await service.disconnect(id, PERSON)).not.toHaveProperty("session.idleShutdownAt");
    const failures: ReadonlyArray<ServerCall> = [
      { status: "timed-out", output: health(0).output, truncated: false },
      { status: "cancelled", output: health(0).output, truncated: false },
      { ...health(0), exitCode: 1 },
      { ...health(0), truncated: true },
      ran("invalid json"),
      ran("null"),
      ran('{"product":"Octant","status":"ok"}'),
      ran('{"product":"Octant","status":"failed","activeAgentCount":0}'),
      ran('{"product":"Other","status":"ok","activeAgentCount":0}'),
      ran('{"product":"Octant","status":"ok","activeAgentCount":"0"}'),
      health(-1),
      health(0.5),
      health(Number.MAX_SAFE_INTEGER + 1),
    ];
    for (const failure of failures) {
      readHealth.mockResolvedValueOnce(failure);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(service.read(id, PERSON)).toMatchObject({ session: { state: "draining-idle" } });
      expect(service.read(id, PERSON)).not.toHaveProperty("session.idleShutdownAt");
    }
    expect(stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(service.read(id, PERSON)).toHaveProperty(
      "session.idleShutdownAt",
      new Date(Date.now() + 120_000).toISOString(),
    );
  });

  it("requires a fresh idle interval if the expiry check fails or work resumes", async () => {
    const { service, open, readHealth, stop } = await temporarySession();
    const id = String((await open()).sessionId);
    await service.disconnect(id, PERSON);
    for (const check of [ran(""), health(1)]) {
      readHealth.mockResolvedValueOnce(check);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(stop).not.toHaveBeenCalled();
      expect(service.read(id, PERSON)).not.toHaveProperty("session.idleShutdownAt");
      await vi.advanceTimersByTimeAsync(15_000);
      expect(service.read(id, PERSON)).toHaveProperty(
        "session.idleShutdownAt",
        new Date(Date.now() + 120_000).toISOString(),
      );
    }
    await vi.advanceTimersByTimeAsync(120_000);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("ignores a late idle check after a reconnect and another disconnect", async () => {
    const { service, open, readHealth, stop, start } = await temporarySession();
    const id = String((await open()).sessionId);
    await service.disconnect(id, PERSON);
    const late = Promise.withResolvers<ServerCall>();
    readHealth.mockReturnValueOnce(late.promise);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(await open()).toMatchObject({ sessionId: id, state: "connected", attachedClients: 1 });
    expect(start).toHaveBeenCalledTimes(1);
    readHealth.mockResolvedValueOnce(health(1));
    await service.disconnect(id, PERSON);
    late.resolve(health(0));
    await vi.advanceTimersByTimeAsync(0);
    expect(service.read(id, PERSON)).toMatchObject({ session: { activeTurns: 1 } });
    expect(service.read(id, PERSON)).not.toHaveProperty("session.idleShutdownAt");
    await vi.advanceTimersByTimeAsync(15_000);
    const reconnected = await open();
    expect(reconnected).not.toHaveProperty("idleShutdownAt");
    await vi.advanceTimersByTimeAsync(150_000);
    expect(readHealth).toHaveBeenCalledTimes(4);
    expect(stop).not.toHaveBeenCalled();
  });

  it("continues checking after a failed reconnect and cancels retries when the controller closes", async () => {
    const { service, open, openForward, readHealth, stop } = await temporarySession();
    const id = String((await open()).sessionId);
    readHealth.mockResolvedValue(health(1));
    await service.disconnect(id, PERSON);
    openForward.mockRejectedValueOnce(new Error("forward failed"));
    await expect(open()).rejects.toThrow("server-unreachable");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(readHealth.mock.calls.length).toBeGreaterThan(1);
    await service.dispose();
    readHealth.mockClear();
    await vi.advanceTimersByTimeAsync(150_000);
    expect(readHealth).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
  });

  async function reconnectDuringStop() {
    const session = await temporarySession();
    const { service, open, start, stop } = session;
    const { sessionId } = await open();
    await service.disconnect(String(sessionId), PERSON);
    const stopping = Promise.withResolvers<ServerCall>();
    stop.mockReturnValueOnce(stopping.promise);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(stop).toHaveBeenCalledTimes(1);
    const next = open();
    await vi.advanceTimersByTimeAsync(0);
    expect(start).toHaveBeenCalledTimes(1);
    return { ...session, sessionId, stopping, next };
  }

  it("waits for a stop already in progress before opening a new temporary runtime", async () => {
    const { stopping, next, sessionId, start } = await reconnectDuringStop();
    stopping.resolve(ran(""));
    expect((await next).sessionId).not.toBe(sessionId);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("reconnects to the same runtime when the stop command never started", async () => {
    const { stopping, next, sessionId, start } = await reconnectDuringStop();
    stopping.resolve({ status: "unreachable", message: "offline", notStarted: true });
    expect(await next).toMatchObject({ sessionId, state: "connected" });
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("does not start another runtime if registration is removed during archive verification", async () => {
    const { stopping, next, verify, registry, start } = await reconnectDuringStop();
    verify.mockImplementationOnce(() => {
      registry.servers = [];
      return ran(`/home/henrik/unpacked\n${MANIFEST_SHA}\n${SIG_SHA}`);
    });
    stopping.resolve(ran(""));
    await expect(next).rejects.toThrow("server-not-found");
    expect(start).toHaveBeenCalledTimes(1);
  });

  it.each(["bootstrap", "reconnect"])(
    "closes a late forward when the controller shuts down during %s",
    async (phase) => {
      const { service, open, openForward, closeForward } = await temporarySession();
      if (phase === "reconnect") {
        await service.disconnect(String((await open()).sessionId), PERSON);
        closeForward.mockClear();
      }
      openForward.mockImplementationOnce(async () => {
        await service.dispose();
        return { localPort: 43000, localEndpoint: "http://127.0.0.1:43000", close: closeForward };
      });
      await expect(open()).rejects.toThrow("unavailable");
      expect(closeForward).toHaveBeenCalledTimes(1);
    },
  );

  it("resumes checking an uncertain stop when the original pin is restored", async () => {
    const { stopping, next, sessionId, registry, checkStop, open, start } =
      await reconnectDuringStop();
    stopping.resolve({ status: "unreachable", message: "connection lost" });
    await expect(next).rejects.toThrow("unavailable");
    registry.pin = "/tmp/known-2";
    await vi.advanceTimersByTimeAsync(15_000);
    expect(checkStop).not.toHaveBeenCalled();
    registry.pin = "/tmp/known-1";
    checkStop.mockResolvedValueOnce(ran("running"));
    await expect(open()).rejects.toThrow("unavailable");
    await vi.advanceTimersByTimeAsync(15_000);
    expect((await open()).sessionId).toBe(sessionId);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("keeps ownership after an ambiguous stop until the remote process and folder are gone", async () => {
    const { stopping, next, sessionId, service, start, checkStop } = await reconnectDuringStop();
    stopping.resolve({ status: "timed-out", output: Buffer.alloc(0), truncated: false });
    await expect(next).rejects.toThrow("unavailable");
    checkStop.mockResolvedValueOnce({ status: "unreachable", message: "offline" });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(service.read(String(sessionId), PERSON)).toMatchObject({
      session: { state: "draining-idle" },
    });
    expect(start).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(service.read(String(sessionId), PERSON)).toMatchObject({ session: { state: "closed" } });
  });

  it.each(["disposed", "removed", "repinned"])(
    "refuses a waiting reconnect when the controller or destination is %s",
    async (change) => {
      const { stopping, next, service, registry, start, openForward } = await reconnectDuringStop();
      if (change === "disposed") await service.dispose();
      if (change === "removed") registry.servers = [];
      if (change === "repinned") registry.pin = "/tmp/known-2";
      stopping.resolve(ran(""));
      await expect(next).rejects.toThrow("member-install-refused");
      expect(start).toHaveBeenCalledTimes(1);
      expect(openForward).toHaveBeenCalledTimes(1);
    },
  );

  it("stops probing a removed registration and never stops a runtime after a pin change during a probe", async () => {
    const { service, open, registry, readHealth, stop } = await temporarySession();
    const session = await open();
    const id = String(session.sessionId);
    await service.disconnect(id, PERSON);
    readHealth.mockImplementationOnce(async () => {
      registry.pin = "/tmp/known-2";
      return health(0);
    });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(stop).not.toHaveBeenCalled();
    expect(service.read(id, PERSON)).not.toHaveProperty("session.idleShutdownAt");
    registry.pin = "/tmp/known-1";
    expect((await open()).sessionId).toBe(session.sessionId);
    readHealth.mockResolvedValueOnce({ status: "unreachable", message: "offline" });
    await service.disconnect(id, PERSON);
    registry.servers = [];
    readHealth.mockClear();
    await vi.advanceTimersByTimeAsync(180_000);
    expect(readHealth).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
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
