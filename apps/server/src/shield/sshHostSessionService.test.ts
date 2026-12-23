import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AggregateId, decodeWindowId } from "@octant/contracts";
import { MemberInstallResult, type ShieldServer } from "@octant/contracts/shield-servers";
import { encodeHostInfoReceipt, encodeOwnerReceipt } from "@octant/host-runtime";
import { Schema } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  ServerConnection,
  type ServerCall,
  type ServerCallInput,
} from "../serverProjects/serverConnection";
import type { HeadlessBuilds } from "./headlessBuilds";
import { COPY_SCRIPT, VERIFY_SCRIPT, type MemberInstallRequester } from "./memberInstall";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityError, WindowAuthorityStore } from "../windowAuthorityStore";
import { createMemberInstallRouteHandler, MEMBER_INSTALL_PATH } from "./memberInstallRoutes";
import { SSH_HOST_LAUNCH_SCRIPT } from "./sshHostLaunch";
import type { SshLoopbackForward } from "./sshHostLoopbackForward";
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
            "runningInstanceId=instance-1",
            'runningHealth={"product":"Octant","status":"ok","instanceId":"instance-1"}',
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

    // A concurrent client still has to approve the same mode and identity.
    for (const [request, reason] of [
      [{ mode: "temporary" }, "existing-running"],
      [{ mode: "reuse", expectedFingerprint: "d".repeat(64) }, "identity-mismatch"],
    ] as const) {
      expect(
        await service.open({ planId: String(planRes.plan.planId), ...request }, PERSON, ac.signal),
      ).toMatchObject({ kind: "member-install-refused", reason });
    }

    // An otherwise valid new review cannot authorize an older shared forward.
    run.mockResolvedValueOnce(
      ran(
        "system=Linux x86_64\nstate=/home/henrik/.local/state/octant\nrunning=yes\n" +
          `runningPort=8443\nrunningHostId=host-existing\nrunningInstanceId=instance-1\nrunningFingerprint=${"e".repeat(64)}\n`,
      ),
    );
    const changed = await service.inspect(String(SERVER_ID), PERSON, ac.signal);
    if (changed.kind !== "ssh-host-session-plan") throw new Error("Expected another review");
    expect(
      await service.open(
        { planId: String(changed.plan.planId), mode: "reuse", expectedFingerprint: "e".repeat(64) },
        PERSON,
        ac.signal,
      ),
    ).toMatchObject({ kind: "member-install-refused", reason: "identity-mismatch" });

    const disconnected = await service.disconnect(String(opened.session.sessionId), PERSON);
    expect(disconnected).toMatchObject({
      kind: "ssh-host-session",
      session: { state: "closed", ownership: "pre-existing" },
    });
    expect(closeForward).toHaveBeenCalledTimes(1);
    // All calls re-check the destination. No stop script touches an existing service.
    expect(run).toHaveBeenCalledTimes(4);
    for (let i = 1; i <= 4; i++) {
      expect(run).toHaveBeenNthCalledWith(
        i,
        expect.anything(),
        expect.objectContaining({ script: SSH_SESSION_PROBE_SCRIPT }),
      );
    }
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

  function health(activeAgentCount: number, instanceId = "temp-instance") {
    return ran(JSON.stringify({ product: "Octant", status: "ok", activeAgentCount, instanceId }));
  }

  const probe =
    "system=Linux x86_64\nremoteUser=henrik\nremoteUid=1000\nstate=/home/henrik/.local/state/octant\n";
  const live =
    probe +
    'running=yes\nrunningPort=8443\nrunningHostId=reviewed\nrunningInstanceId=one\nrunningHealth={"product":"Octant","status":"ok","instanceId":"one"}\n';
  const fingerprint = "c".repeat(64);
  const reviewedLive = live + `runningFingerprint=${fingerprint}\n`;

  const token = "A".repeat(43);
  async function launchFixture() {
    const registry = { pin: "pin-1", servers: [makeServer()], now: 1_000 };
    const authorities = new WindowAuthorityStore();
    const windowId = decodeWindowId(randomUUID());
    const capability = "B".repeat(42) + "A";
    const other = "D".repeat(42) + "A";
    authorities.register({ windowId, capability, now: registry.now });
    authorities.register({
      windowId: decodeWindowId(randomUUID()),
      capability: other,
      now: registry.now,
    });
    const forward = {
      localPort: 8443,
      localEndpoint: "http://127.0.0.1:8443",
      ownsTargetOrigin: () => true,
      close: vi.fn(async () => undefined),
    };
    const mint = vi.fn(async (_input: ServerCallInput): Promise<ServerCall> => ran(token));
    const service = new SshHostSessionService({
      servers: () => registry.servers,
      connection: {
        refusal: () => undefined,
        pinnedKnownHostsFile: () => registry.pin,
        run: async (_server, input) => {
          if (input.script === SSH_HOST_LAUNCH_SCRIPT) return mint(input);
          if (input.script !== SSH_SESSION_PROBE_SCRIPT) throw new Error("Unexpected script");
          return ran(
            live +
              "data=/home/henrik/.local/share/octant\nowner=self-managed\nrunningVersion=1.2.3\n",
          );
        },
      },
      builds: makeBuilds(),
      openForward: async () => forward,
      uuid: randomUUID,
      now: () => registry.now,
    });
    onTestFinished(() => service.dispose());
    const handler = createMemberInstallRouteHandler({
      windowAuthorityStore: authorities,
      service: {} as never,
      upkeep: {} as never,
      sshSessions: service,
      now: () => registry.now,
    });
    const request = (body: object, credential = capability, signal?: AbortSignal) =>
      new Request(`http://127.0.0.1:4000${MEMBER_INSTALL_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-octant-window-capability": credential },
        body: JSON.stringify(body),
        ...(signal ? { signal } : {}),
      });
    const post = async (body: object) =>
      Schema.decodeUnknownSync(MemberInstallResult)(await (await handler(request(body)))?.json());
    const review = await post({ kind: "inspect-ssh-host-session", serverId: SERVER_ID });
    if (review.kind !== "ssh-host-session-plan") throw new Error("Expected a review");
    const open = async () => {
      const response = await post({
        kind: "open-ssh-host-session",
        mode: "reuse",
        expectedHostId: "reviewed",
        planId: review.plan.planId,
        renewableAttachment: true,
      });
      if (response.kind !== "ssh-host-session" || !response.session.attachmentId)
        throw new Error("Expected an attachment");
      return {
        kind: "launch-ssh-host-session",
        sshSessionId: response.session.sessionId,
        attachmentId: response.session.attachmentId,
        confirmLaunch: true,
      } as const;
    };
    const command = await open();
    return {
      command,
      mint,
      request,
      handler,
      post,
      open,
      registry,
      authorities,
      windowId,
      other,
      forward,
    };
  }

  it("returns only a validated one-time token to the confirming local window", async () => {
    const { command, mint, request, handler, post, other } = await launchFixture();
    for (const invalid of [
      { confirmLaunch: false },
      { confirmLaunch: undefined },
      { attachmentId: undefined },
      { url: "https://elsewhere.example" },
      { port: 8443 },
    ]) {
      expect((await handler(request({ ...command, ...invalid })))?.status).toBe(400);
    }
    expect((await handler(request(command, "")))?.status).toBe(401);
    const foreign = request(command);
    foreign.headers.set("origin", "http://127.0.0.1:4444");
    expect((await handler(foreign))?.status).toBe(400);
    expect((await handler(request(command, other)))?.status).toBe(409);
    expect((await handler(request({ ...command, attachmentId: randomUUID() })))?.status).toBe(409);
    const paired = request(command);
    bindPrincipalRouteContext(paired, {
      principal: {
        kind: "remote-device",
        deviceId: randomUUID(),
        origin: "https://paired.example",
        admittedBy: "host-person",
      } as never,
      scopeId: decodeWindowId(randomUUID()),
    });
    expect((await handler(paired))?.status).toBe(403);
    expect(mint).not.toHaveBeenCalled();
    const response = await handler(request(command));
    expect(response?.status).toBe(200);
    expect(response?.headers.get("cache-control")).toBe("no-store");
    expect(await response?.json()).toEqual({ kind: "ssh-host-launch", launchToken: token });
    expect(mint).toHaveBeenCalledTimes(1);
    const input = mint.mock.calls[0]?.[0];
    expect(input?.freshConnection).toBe(true);
    expect(input?.args).toBeUndefined();
    expect(JSON.parse(input?.stdin?.toString() ?? "{}")).toMatchObject({
      user: "henrik",
      uid: "1000",
      owner: "self-managed",
      hostId: "reviewed",
      instanceId: "one",
      version: "1.2.3",
      port: 8443,
    });
    await post({
      kind: "read-ssh-host-session",
      sshSessionId: command.sshSessionId,
      attachmentId: command.attachmentId,
    });
    expect(await post(command)).toMatchObject({ kind: "ssh-host-launch" });
    expect(mint).toHaveBeenCalledTimes(2);
  });

  it.each(["server-not-found", "identity-mismatch"])(
    "does not renew a reviewed attachment after %s",
    async (reason) => {
      const { command, post, registry, forward } = await launchFixture();
      const { sshSessionId, attachmentId } = command;
      const renew = { kind: "read-ssh-host-session", sshSessionId, attachmentId };
      registry.now += 120_000;
      if (reason === "server-not-found") registry.servers = [];
      else registry.pin = "pin-2";
      expect(await post(renew)).toMatchObject({ kind: "member-install-refused", reason });

      // Restoring the original registration cannot revive an attachment past its original lease.
      registry.servers = [makeServer()];
      registry.pin = "pin-1";
      registry.now += 60_000;
      expect(await post(renew)).toMatchObject({ reason: "session-not-found" });
      expect(await post({ ...renew, kind: "disconnect-ssh-host-session" })).toMatchObject({
        session: { state: "closed" },
      });
      expect(forward.close).toHaveBeenCalledOnce();
    },
  );

  it("keeps a busy or changed forward available for general use without minting for that address", async () => {
    const { command, mint, post, forward, registry } = await launchFixture();
    forward.localPort++;
    expect(await post(command)).toMatchObject({ kind: "member-install-refused" });
    forward.localPort--;
    forward.localEndpoint += "/?url=untrusted";
    expect(await post(command)).toMatchObject({ kind: "member-install-refused" });
    forward.localEndpoint = "http://127.0.0.1:8443";
    registry.pin = "pin-2";
    expect(await post(command)).toMatchObject({ reason: "identity-mismatch" });
    registry.pin = "pin-1";
    forward.ownsTargetOrigin = () => false;
    expect(await post(command)).toMatchObject({ kind: "member-install-refused" });
    expect(mint).not.toHaveBeenCalled();
    expect(forward.close).not.toHaveBeenCalled();
  });

  it.each(["disconnect", "expire", "abort", "revoke", "remove", "pin", "lost forward"])(
    "drops a late launch after %s",
    async (change) => {
      const {
        command,
        mint,
        handler,
        request,
        post,
        open,
        registry,
        authorities,
        windowId,
        forward,
      } = await launchFixture();
      const controller = new AbortController();
      await open();
      mint.mockImplementationOnce(async (input) => {
        if (change === "disconnect") {
          await post({
            kind: "disconnect-ssh-host-session",
            sshSessionId: command.sshSessionId,
            attachmentId: command.attachmentId,
          });
          expect(input.signal?.aborted).toBe(true);
        }
        if (change === "expire") registry.now += 180_000;
        if (change === "abort") controller.abort();
        if (change === "revoke") authorities.revoke(windowId);
        if (change === "remove") registry.servers = [];
        if (change === "pin") registry.pin = "pin-2";
        if (change === "lost forward") forward.ownsTargetOrigin = () => false;
        return ran(token);
      });
      const response = await handler(request(command, undefined, controller.signal));
      expect(mint).toHaveBeenCalledTimes(1);
      expect(response?.status).toBe(409);
      expect(await response?.text()).not.toContain(token);
      expect(forward.close).not.toHaveBeenCalled();
    },
  );

  it("withdraws launch permission before spawning SSH if the pin changes during key preparation", async () => {
    const { command, mint, post, registry } = await launchFixture();
    const connection = new ServerConnection({
      agentSocket: () => undefined,
      sshPath: "/no-ssh",
    });
    let result: ServerCall["status"] | undefined;
    mint.mockImplementationOnce(async (input) => {
      registry.pin = "pin-2";
      const call = await connection.run(makeServer(), input);
      result = call.status;
      return call;
    });
    expect(await post(command)).toMatchObject({ reason: "identity-mismatch" });
    expect(result).toBe("cancelled");
  });

  it("does not reflect tokens, unexpected output or SSH errors on launch failures", async () => {
    const { command, mint, post } = await launchFixture();
    for (const reply of [
      ran(token + "#url"),
      { ...ran(token), truncated: true },
      { ...ran(token), exitCode: 1, errorOutput: token },
      { status: "unreachable", message: token },
    ] as const) {
      mint.mockResolvedValueOnce(reply);
      const response = await post(command);
      expect(response.kind).toBe("member-install-refused");
      expect(JSON.stringify(response)).not.toContain(token);
    }
  });

  it("refuses a requested fingerprint when the running host does not report it", async () => {
    const openForward = vi.fn();
    const service = new SshHostSessionService({
      servers: () => [makeServer()],
      connection: {
        refusal: () => undefined,
        pinnedKnownHostsFile: () => undefined,
        run: async () => ran(live),
      },
      builds: makeBuilds(),
      openForward,
      uuid: randomUUID,
      now: Date.now,
    });
    const signal = new AbortController().signal;
    const review = await service.inspect(String(SERVER_ID), PERSON, signal);
    if (review.kind !== "ssh-host-session-plan") throw new Error("Expected a review");
    expect(
      await service.open(
        { planId: review.plan.planId, mode: "reuse", expectedFingerprint: fingerprint },
        PERSON,
        signal,
      ),
    ).toMatchObject({ kind: "member-install-refused", reason: "identity-mismatch" });
    expect(openForward).not.toHaveBeenCalled();
  });

  it.each([
    ["stopped", probe],
    ["replaced", reviewedLive.replace("runningHostId=reviewed", "runningHostId=other")],
    ["restarted", reviewedLive.replaceAll("one", "two")],
    ["wrong listener", reviewedLive.replace('"instanceId":"one"', '"instanceId":"two"')],
    ["missing fingerprint", live],
    ["different port", reviewedLive.replace("8443", "8444")],
    ["other user", reviewedLive + "hostInfoUid=1001\n"],
  ])("rechecks a running destination before binding a forward (%s)", async (_reason, next) => {
    const run = vi.fn(async () => ran(next)).mockResolvedValueOnce(ran(reviewedLive));
    const openForward = vi.fn();
    const service = new SshHostSessionService({
      servers: () => [makeServer()],
      connection: { refusal: () => undefined, pinnedKnownHostsFile: () => undefined, run },
      builds: makeBuilds(),
      openForward,
      uuid: randomUUID,
      now: Date.now,
    });
    const signal = new AbortController().signal;
    const review = await service.inspect(String(SERVER_ID), PERSON, signal);
    if (review.kind !== "ssh-host-session-plan") throw new Error("Expected a review");
    const result = await service.open(
      {
        planId: review.plan.planId,
        mode: "reuse",
        expectedHostId: "reviewed",
        expectedFingerprint: fingerprint,
      },
      PERSON,
      signal,
    );
    expect(result.kind).toBe("member-install-refused");
    expect(run).toHaveBeenCalledTimes(2);
    expect(openForward).not.toHaveBeenCalled();
  });

  it("does not start a download after the inspecting sheet closes", async () => {
    const abort = new AbortController();
    const builds = makeBuilds({ present: false });
    vi.mocked(builds.find).mockImplementationOnce(async () => {
      abort.abort();
      return undefined;
    });
    const service = new SshHostSessionService({
      servers: () => [makeServer()],
      connection: {
        refusal: () => undefined,
        pinnedKnownHostsFile: () => undefined,
        run: async () => ran(probe),
      },
      builds,
      uuid: randomUUID,
      now: Date.now,
    });
    expect(await service.inspect(String(SERVER_ID), PERSON, abort.signal)).toMatchObject({
      kind: "member-install-refused",
    });
    expect(builds.download).not.toHaveBeenCalled();
  });

  it("rejects a swapped signed archive at the same path before copying", async () => {
    const builds = makeBuilds();
    const original = await builds.check("archive", "linux-x64");
    if (original.status !== "verified") throw new Error("Expected a signed build");
    const run = vi.fn(async () => ran(probe));
    const service = new SshHostSessionService({
      servers: () => [makeServer()],
      connection: { refusal: () => undefined, pinnedKnownHostsFile: () => undefined, run },
      builds,
      uuid: randomUUID,
      now: Date.now,
    });
    const signal = new AbortController().signal;
    const review = await service.inspect(String(SERVER_ID), PERSON, signal);
    if (review.kind !== "ssh-host-session-plan") throw new Error("Expected a review");
    vi.mocked(builds.check).mockResolvedValue({ ...original, sha256: "d".repeat(64) });
    expect(
      await service.open({ planId: review.plan.planId, mode: "temporary" }, PERSON, signal),
    ).toMatchObject({ kind: "member-install-refused", reason: "build-unverified" });
    expect(run).toHaveBeenCalledTimes(2);
  });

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
    const start = vi.fn(
      (): ServerCall =>
        ran("pid=4242\nownerPid=4243\nport=19876\nhostId=temp-host-1\ninstanceId=temp-instance\n"),
    );
    const recover = vi.fn((): ServerCall => ran("stopped"));
    const mint = vi.fn((_input: ServerCallInput) => ran(token));
    const dispatch = vi.fn((_input: ServerCallInput) => {});

    const run = async (_server: unknown, input: ServerCallInput): Promise<ServerCall> => {
      dispatch(input);
      if (input.script === SSH_HOST_LAUNCH_SCRIPT) return mint(input);
      if (input.script === SSH_SESSION_PROBE_SCRIPT) {
        return ran(probe + "data=/home/henrik/.local/share/octant\n");
      }
      if (input.script.includes(COPY_SCRIPT)) return ran(TAR_SHA);
      if (input.script === VERIFY_SCRIPT) return verify();
      if (input.script.includes('owner":"temporary-ssh"')) return start();
      if (input.script.includes("/health")) return readHealth();
      if (input.script.includes("kill -TERM")) return stop(input.args ?? []);
      if (input.script.includes("cancelled")) return recover();
      if (input.script.includes("runtime.pid")) return checkStop();
      throw new Error("Unexpected SSH call");
    };

    const closeForward = vi.fn(async () => undefined);
    const openForward = vi.fn(
      async (): Promise<SshLoopbackForward> => ({
        localPort: 43000,
        localEndpoint: "http://127.0.0.1:43000",
        close: closeForward,
      }),
    );
    const builds = makeBuilds();
    const service = new SshHostSessionService({
      servers: () => registry.servers,
      connection: { refusal: () => undefined, pinnedKnownHostsFile: () => registry.pin, run },
      builds,
      openForward,
      uuid: randomUUID,
      now: Date.now,
    });
    onTestFinished(() => service.dispose());
    const signal = new AbortController().signal;
    const planRes = await service.inspect(String(SERVER_ID), PERSON, signal);
    if (planRes.kind !== "ssh-host-session-plan") throw new Error("Expected an SSH session plan");
    const windowId = decodeWindowId(randomUUID());
    const open = async (options: { readonly renewableAttachment?: true } = {}) => {
      const result = await service.open(
        {
          planId: String(planRes.plan.planId),
          mode: "temporary",
          idleTimeoutMinutes: 2,
          windowId,
          ...options,
        },
        PERSON,
        signal,
      );
      if (result.kind !== "ssh-host-session") throw new Error(JSON.stringify(result));
      return result.session;
    };
    const attach = async () => {
      const session = await open({ renewableAttachment: true });
      if (session.attachmentId === undefined) throw new Error("Expected a renewable attachment");
      return { ...session, attachmentId: session.attachmentId };
    };
    return {
      service,
      builds,
      open,
      attach,
      windowId,
      mint,
      start,
      recover,
      dispatch,
      openForward,
      closeForward,
      readHealth,
      stop,
      checkStop,
      registry,
      verify,
    };
  }

  it("binds a temporary launch to the started instance, supervisor and private session", async () => {
    const { service, attach, openForward, closeForward, windowId, mint } = await temporarySession();
    openForward.mockResolvedValueOnce({
      localPort: 19876,
      localEndpoint: "http://127.0.0.1:19876",
      close: closeForward,
      ownsTargetOrigin: () => true,
    });
    const { sessionId, attachmentId } = await attach();
    const result = await service.launch(
      {
        kind: "launch-ssh-host-session",
        sshSessionId: sessionId,
        attachmentId,
        confirmLaunch: true,
      },
      { windowId, signal: new AbortController().signal, current: () => true },
    );
    expect(result.kind).toBe("ssh-host-launch");
    expect(JSON.parse(mint.mock.calls[0]?.[0].stdin?.toString() ?? "{}")).toMatchObject({
      owner: "temporary-ssh",
      sessionId,
      remotePid: "4242",
      hostId: "temp-host-1",
      instanceId: "temp-instance",
      port: 19876,
    });
  });

  it("does not silently share a temporary copy with a different reviewed digest", async () => {
    const { service, open, builds } = await temporarySession();
    const first = await open();
    const original = await builds.check("archive", "linux-x64");
    if (original.status !== "verified") throw new Error("Expected a signed build");
    vi.mocked(builds.check).mockResolvedValue({ ...original, sha256: "d".repeat(64) });
    const signal = new AbortController().signal;
    const review = await service.inspect(String(SERVER_ID), PERSON, signal);
    if (review.kind !== "ssh-host-session-plan") throw new Error("Expected a review");
    expect(
      await service.open({ planId: review.plan.planId, mode: "temporary" }, PERSON, signal),
    ).toMatchObject({ kind: "member-install-refused", reason: "build-unverified" });
    expect(service.read(first.sessionId, PERSON)).toMatchObject({
      session: { attachedClients: 1 },
    });
  });

  it("shares one temporary runtime across concurrent opens and waits for active turns plus idle timeout before stopping", async () => {
    const { service, open, start, openForward, closeForward, readHealth, stop } =
      await temporarySession();
    const [a, b] = await Promise.all([open(), open()]);
    const id = String(a.sessionId);
    expect(b.sessionId).toBe(a.sessionId);
    expect(b.attachedClients).toBe(2);
    expect(start).toHaveBeenCalledTimes(1);
    expect(openForward).toHaveBeenCalledTimes(1);
    expect(readHealth).toHaveBeenCalledTimes(1);
    readHealth.mockClear();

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
      "4243",
      "temp-instance",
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
      ran('{"product":"Octant","status":"ok","activeAgentCount":0}'),
      health(0, "another-instance"),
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
    for (const check of [ran(""), health(1), health(0, "another-instance")]) {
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
    expect(readHealth).toHaveBeenCalledTimes(6);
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

  it("rechecks the registered pin at dispatch for bootstrap, health, stop and exit checks", async () => {
    const { service, open, registry, dispatch, stop, checkStop } = await temporarySession();
    const decisions: Array<boolean | undefined> = [];
    dispatch.mockImplementation((input) => {
      const original = registry.pin;
      registry.pin = "/tmp/changed-during-key-preparation";
      decisions.push(input.admissionCurrent?.());
      registry.pin = original;
    });
    const { sessionId } = await open();
    await service.disconnect(sessionId, PERSON);
    stop.mockResolvedValueOnce({ status: "unreachable", message: "lost" });
    await vi.advanceTimersByTimeAsync(120_000 + 15_000);
    expect(checkStop).toHaveBeenCalledOnce();
    expect(decisions).toHaveLength(8);
    expect(decisions.every((current) => current === false)).toBe(true);
  });

  it("refuses a missing or replaced temporary instance while connected and during idle drain", async () => {
    const { service, open, start, openForward, readHealth, stop } = await temporarySession();
    const { sessionId } = await open();
    readHealth.mockResolvedValueOnce(health(0, "replacement"));
    await expect(open()).rejects.toThrow("member-install-refused");
    expect(service.read(sessionId, PERSON)).toMatchObject({ session: { attachedClients: 1 } });
    await service.disconnect(sessionId, PERSON);
    readHealth.mockResolvedValueOnce({ status: "unreachable", message: "gone" });
    await expect(open()).rejects.toThrow("member-install-refused");
    expect(service.read(sessionId, PERSON)).not.toHaveProperty("session.idleShutdownAt");
    expect(service.read(sessionId, PERSON)).toMatchObject({
      session: { state: "draining-idle", attachedClients: 0 },
    });
    expect(openForward).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
    expect((await open()).sessionId).toBe(sessionId);
  });

  it("blocks duplicate starts until a lost startup reply can be reconciled", async () => {
    const { service, open, start, recover, readHealth, stop, registry } = await temporarySession();
    start.mockReturnValueOnce({ status: "unreachable", message: "connection dropped" });
    recover.mockReturnValueOnce({ status: "unreachable", message: "offline" });
    await expect(open()).rejects.toThrow("member-install-refused");
    await expect(open()).rejects.toThrow("member-install-refused");
    expect(start).toHaveBeenCalledTimes(1);
    expect(readHealth).not.toHaveBeenCalled();
    registry.pin = "/tmp/known-2";
    await vi.advanceTimersByTimeAsync(15_000);
    expect(recover).toHaveBeenCalledTimes(1);
    registry.pin = "/tmp/known-1";
    recover.mockReturnValueOnce(
      ran("pid=4242\nownerPid=4243\nport=19876\nhostId=temp-host-1\ninstanceId=temp-instance\n"),
    );
    readHealth.mockResolvedValueOnce(health(2));
    const reconnected = await open();
    expect(readHealth).toHaveBeenCalledTimes(2);
    expect(start).toHaveBeenCalledTimes(1);
    expect(reconnected.activeTurns).toBe(2);
    expect(service.read(reconnected.sessionId, PERSON)).toMatchObject({
      session: { state: "connected", attachedClients: 1 },
    });
    expect(stop).not.toHaveBeenCalled();
  });

  it("drains a temporary runtime when forwarding fails and delegates explicit adoption", async () => {
    const stopCalls: number[] = [];
    const activity = vi.fn(() => health(1));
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
      if (input.script.includes(COPY_SCRIPT)) {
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
          output: Buffer.from(
            "pid=99\nownerPid=99\nport=19999\nhostId=temporary\ninstanceId=temp-instance\n",
          ),
          truncated: false,
          errorOutput: "",
        };
      }
      if (input.script.includes("/health")) return activity();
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
    expect(activity).toHaveBeenCalledTimes(1);
    expect(stopCalls).toHaveLength(0);
    await service.dispose();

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

  it("closes only the forward when the last attachment to a running host expires", async () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const close = vi.fn(async () => undefined);
    const run = vi.fn(async () => ran(reviewedLive));
    const service = new SshHostSessionService({
      servers: () => [makeServer()],
      connection: { refusal: () => undefined, pinnedKnownHostsFile: () => undefined, run },
      builds: makeBuilds(),
      openForward: async () => ({
        localPort: 42000,
        localEndpoint: "http://127.0.0.1:42000",
        close,
      }),
      uuid: randomUUID,
      now: Date.now,
    });
    onTestFinished(() => service.dispose());
    const signal = new AbortController().signal;
    const review = await service.inspect(String(SERVER_ID), PERSON, signal);
    if (review.kind !== "ssh-host-session-plan") throw new Error("Expected a review");
    const opened = await service.open(
      {
        planId: review.plan.planId,
        mode: "reuse",
        expectedHostId: "reviewed",
        expectedFingerprint: fingerprint,
        renewableAttachment: true,
      },
      PERSON,
      signal,
    );
    if (opened.kind !== "ssh-host-session") throw new Error(JSON.stringify(opened));
    run.mockClear();
    await vi.advanceTimersByTimeAsync(180_000);
    expect(close).toHaveBeenCalledTimes(1);
    expect(service.read(opened.session.sessionId, PERSON)).toMatchObject({
      session: { state: "closed", attachedClients: 0 },
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("expires a lost attachment without releasing a renewed client or accepting a late heartbeat", async () => {
    const { service, attach, start, closeForward, readHealth } = await temporarySession();
    const [lost, live] = await Promise.all([attach(), attach()]);
    const id = String(live.sessionId);
    expect(start).toHaveBeenCalledTimes(1);
    expect(lost.sessionId).toBe(live.sessionId);
    expect(lost.attachmentId).not.toBe(live.attachmentId);
    readHealth.mockClear();
    expect(service.read(id, PERSON)).not.toHaveProperty("session.attachmentId");
    await vi.advanceTimersByTimeAsync(120_000);
    expect(service.read(id, PERSON, live.attachmentId)).toMatchObject({
      session: { attachmentId: live.attachmentId, attachedClients: 2 },
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(service.read(id, PERSON, lost.attachmentId)).toMatchObject({
      kind: "member-install-refused",
      reason: "session-not-found",
    });
    for (const stale of [lost.attachmentId, undefined]) {
      expect(await service.disconnect(id, PERSON, stale)).toMatchObject({
        session: { state: "connected", attachedClients: 1 },
      });
    }
    expect(closeForward).not.toHaveBeenCalled();
    expect(readHealth).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(119_999);
    expect(closeForward).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(closeForward).toHaveBeenCalledTimes(1);
    expect(readHealth).toHaveBeenCalledTimes(1);
  });

  it("drains an abandoned temporary session through active work and a full verified idle interval", async () => {
    const { service, attach, readHealth, stop } = await temporarySession();
    const { sessionId } = await attach();
    const id = String(sessionId);
    readHealth.mockResolvedValueOnce(health(1)).mockResolvedValueOnce(ran(""));
    await vi.advanceTimersByTimeAsync(180_000);
    expect(service.read(id, PERSON)).toMatchObject({
      session: { state: "draining-idle", attachedClients: 0, activeTurns: 1 },
    });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(service.read(id, PERSON)).not.toHaveProperty("session.idleShutdownAt");
    await vi.advanceTimersByTimeAsync(15_000 + 119_999);
    expect(stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(service.read(id, PERSON)).toMatchObject({ session: { state: "closed" } });
  });

  it("keeps a reconnect and a legacy client independent of duplicate and stale releases", async () => {
    const { service, attach, open, start, closeForward, stop } = await temporarySession();
    const first = await attach();
    const id = String(first.sessionId);
    await vi.advanceTimersByTimeAsync(180_000);
    expect(closeForward).toHaveBeenCalledTimes(1);
    const [next, legacy] = await Promise.all([attach(), open()]);
    expect(next.sessionId).toBe(first.sessionId);
    expect(legacy).not.toHaveProperty("attachmentId");
    expect(start).toHaveBeenCalledTimes(1);
    expect(await service.disconnect(id, PERSON, first.attachmentId)).toMatchObject({
      session: { state: "connected", attachedClients: 2 },
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await service.disconnect(id, PERSON, next.attachmentId)).toMatchObject({
        session: { state: "connected", attachedClients: 1 },
      });
    }
    await vi.advanceTimersByTimeAsync(200_000);
    expect(stop).not.toHaveBeenCalled();
    expect(closeForward).toHaveBeenCalledTimes(1);
    expect(await service.disconnect(id, PERSON)).toMatchObject({
      session: { state: "draining-idle", attachedClients: 0 },
    });
  });

  it("cancels attachment timers when the controller shuts down", async () => {
    const { service, attach, closeForward, readHealth } = await temporarySession();
    await attach();
    await service.dispose();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(180_000);
    expect(closeForward).toHaveBeenCalledTimes(1);
    expect(readHealth).not.toHaveBeenCalled();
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

      const options = {
        encoding: "utf8",
        env: {
          ...process.env,
          HOME: root,
          XDG_DATA_HOME: join(root, "xdg-data"),
          XDG_STATE_HOME: join(root, "xdg-state"),
        },
      } as const;
      const output = execFileSync("/bin/sh", ["-c", SSH_SESSION_PROBE_SCRIPT], options);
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
      expect(lines.get("runningInstanceId")).toBe(instanceId);
      expect(lines.get("runningVersion")).toBe("0.90.0");
      expect(lines.get("runningHealth")).toBeUndefined();
      const response = JSON.stringify({ product: "Octant", status: "ok", instanceId });
      // Exercise the production probe without contacting any listener.
      const curl = `curl() {
        for last in "$@"; do :; done
        [ "$last" = "http://127.0.0.1:14910/health" ] || exit 1
        printf '%s200' '${response}'
      }`;
      const verify = () =>
        execFileSync(
          "/bin/sh",
          ["-c", curl + "\n" + SSH_SESSION_PROBE_SCRIPT, "octant", "verify"],
          options,
        );
      expect(verify()).toContain("runningHealth=" + response);
      const owner = join(dataDir, "run", "owner.json");
      writeFileSync(owner, readFileSync(owner, "utf8").replace(instanceId, randomUUID()));
      expect(verify).toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
