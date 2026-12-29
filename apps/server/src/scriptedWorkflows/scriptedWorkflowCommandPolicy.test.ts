import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeSandboxPolicySelection } from "@octant/contracts/sandbox-policy";
import {
  configureSandboxRestrictionsAuthority,
  configureSandboxToolNetwork,
  sandboxNetworkLimitsOn,
} from "../process/sandboxRuntimePolicy";
import type { HarnessShellScriptInput } from "../checkout/repositoryTestProcessPort";
import type { RepositoryTestProcessResult } from "../checkout/repositoryTestRunner";
import {
  basicAuthorization,
  closeEgressHarnesses,
  egressThread,
  openTunnel,
  roundTrip,
  startEgressHarness,
  tcpFixture,
  threadRule,
} from "../harness/nativeHarnessEgressProxy.test-support";
import { createScriptedWorkflowCommandPort } from "./scriptedWorkflowCommandPort";
import type { ScriptedWorkflowCommandInput } from "./scriptedWorkflowCommandTypes";

const folders: string[] = [];
afterEach(async () => {
  configureSandboxRestrictionsAuthority(undefined);
  configureSandboxToolNetwork(undefined, () => true);
  await closeEgressHarnesses();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function fixture() {
  const folder = () => {
    const path = realpathSync(mkdtempSync(join(tmpdir(), "workflow-policy-")));
    folders.push(path);
    return path;
  };
  const root = folder();
  const extra = folder();
  const scriptDirectory = folder();
  const input: ScriptedWorkflowCommandInput = {
    level: "auto",
    projectId: randomUUID(),
    threadId: String(egressThread),
    operationId: randomUUID(),
    runId: randomUUID(),
    command: "printf status",
    folder: ".",
    environment: {},
    timeoutMs: 1200,
    outsideContent: false,
  };
  const lifecycle = {
    signal: new AbortController().signal,
    beforeSpawn: vi.fn(() => true),
    onStarted: vi.fn(),
  };
  const state = {
    strict: false,
    keepSandbox: false,
    checkoutId: randomUUID(),
    available: true,
    checkoutReady: true,
    networkRead: false,
    failSummary: false,
    refuseAfterFence: false,
    changeAfterPreparing: () => {},
  };
  const rule = threadRule("checks.example.com", 443, { expiresAt: "2099-12-01T00:00:00.000Z" });
  const rules = [rule];
  const executeShellScript = vi.fn(
    async (request: HarnessShellScriptInput): Promise<RepositoryTestProcessResult> => {
      state.changeAfterPreparing();
      const empty = {
        exitCode: null,
        parserFailed: false,
        cleanupUncertain: false,
        stdout: new Uint8Array(),
        stderr: new Uint8Array(),
      };
      if (request.admitStart !== undefined && !(await request.admitStart()))
        return { ...empty, termination: "cancelled" };
      if (!request.beforeLaunch?.() || state.refuseAfterFence)
        return { ...empty, termination: "unavailable" };
      request.onStarted?.();
      const bytes = Buffer.from("command output");
      request.onCombinedOutput?.(bytes);
      return { ...empty, exitCode: 0, termination: "exited", stdout: bytes };
    },
  );
  const shell = vi.fn(() => ({ scriptDirectory, process: { executeShellScript } }));
  const port = createScriptedWorkflowCommandPort({
    shell,
    location: () =>
      state.available
        ? {
            root,
            checkoutId: state.checkoutId,
            verifyCheckout: async () => state.checkoutReady,
            mode: "code",
            extraRoots: [extra],
            servers: [],
            strict: state.strict,
            keepSandbox: state.keepSandbox,
          }
        : undefined,
    egress: {
      limitsOn: sandboxNetworkLimitsOn,
      places: () => [],
      endpoint: { kind: "loopback" },
      rules: {
        threadTainted: () => false,
        sandboxRules: () => rules,
        startWorkflowLaunch: async (request) => {
          const origin = await tcpFixture();
          const { proxy } = await startEgressHarness({
            launch: request.launch,
            rules: [...request.rules],
            routes: new Map([["93.184.216.10", origin.port]]),
            failSummary: state.failSummary,
          });
          return {
            status: "listening",
            launch: {
              proxy,
              finish: async () => {
                if (state.networkRead) {
                  const tunnel = await openTunnel(
                    proxy,
                    "checks.example.com:443",
                    basicAuthorization(proxy.token),
                  );
                  if (tunnel.status !== 200) throw new Error("Unexpected refusal.");
                  await roundTrip(tunnel.socket, "remote response", 15);
                  tunnel.socket.destroy();
                }
                return proxy.close();
              },
            },
          };
        },
      },
    },
  });
  const prepare = async (launch = input) => {
    const prepared = await port.prepare(launch);
    if (prepared.status !== "ready") throw new Error(prepared.message);
    return prepared;
  };
  return { input, root, extra, lifecycle, port, shell, state, rules, executeShellScript, prepare };
}

describe.skipIf(process.platform === "win32")("A reviewed workflow command", () => {
  it.each([
    ["existing-policy", "blocked", ["Public network"]],
    ["deny", "blocked", ["127.0.0.1:3434", "[::1]:4242"]],
    ["unrestricted", "existing-policy", ["Unrestricted network"]],
  ] as const)(
    "shows the effective %s network on a marked Strict launch",
    async (network, hostServices, expected) => {
      const f = fixture();
      f.state.strict = true;
      f.rules.length = 0;
      const selection = decodeSandboxPolicySelection({
        policy: {
          schemaVersion: 1,
          revision: 1,
          filesystem: { readOnlyRoots: [], readWriteRoots: [], protectedPaths: [] },
          network,
          hostServices,
          credentials: "existing-policy",
          ...(network === "deny"
            ? {
                localServices: [
                  { host: "127.0.0.1", port: 3434 },
                  { host: "::1", port: 4242 },
                ],
              }
            : {}),
        },
        context: {
          root: f.root,
          hostId: "host",
          projectId: f.input.projectId,
          checkoutId: "checkout",
          sessionId: "session",
          provider: "workflow-command",
        },
      });
      configureSandboxToolNetwork(undefined, () => false);
      configureSandboxRestrictionsAuthority({
        validateSelection: () => true,
        active: () => selection,
        storageDirectory: () => undefined,
        deny: () => undefined,
        registerCleanup: () => () => undefined,
        beginTurn: () => ({
          status: "admitted",
          turn: { selection, strict: true, current: () => true, end: () => undefined, summary: "" },
        }),
      });
      const ready = await f.prepare({ ...f.input, outsideContent: true });
      expect(ready.destinations).toEqual(expected);
    },
  );
  it.each([false, true])(
    "returns the live broker's provenance before exposing the result (received bytes %s)",
    async (networkRead) => {
      const f = fixture();
      f.state.networkRead = networkRead;
      const ready = await f.prepare();
      expect(ready.destinations).toEqual(["checks.example.com:443"]);
      expect(await f.port.execute(f.input, ready, f.lifecycle)).toMatchObject({
        status: "ended",
        outsideContent: networkRead,
        result: { output: "command output" },
      });
      expect(f.shell).toHaveBeenCalledWith(f.input.projectId, "proxied");
      expect(f.executeShellScript.mock.calls[0]?.[0]).toMatchObject({
        cwd: f.root,
        extraRoots: [f.extra],
        operationId: f.input.operationId,
        egressProxy: { endpoint: { kind: "loopback" } },
        outputRetention: "newest",
      });
    },
  );
  it("withholds a command result when the proxy cannot record its summary", async () => {
    const f = fixture();
    f.state.failSummary = true;
    expect(await f.port.execute(f.input, await f.prepare(), f.lifecycle)).toEqual({
      status: "uncertain",
      message: expect.any(String),
    });
    expect(f.lifecycle.onStarted).toHaveBeenCalledOnce();
  });
  it("keeps Full access behind the broker whenever Strict or the retained sandbox applies", async () => {
    for (const choice of ["strict", "keepSandbox"] as const) {
      const f = fixture();
      f.state[choice] = true;
      const input = { ...f.input, level: "full-access" as const };
      expect(await f.port.execute(input, await f.prepare(input), f.lifecycle)).toMatchObject({
        status: "ended",
      });
      expect(f.shell).toHaveBeenCalledWith(input.projectId, "proxied");
    }
  });
  it("refuses changes to the environment, checkout identity or live grants at the spawn boundary", async () => {
    const f = fixture();
    const ready = await f.prepare();
    expect(
      await f.port.execute({ ...f.input, environment: { CHANGED: "1" } }, ready, f.lifecycle),
    ).toMatchObject({ status: "unsent" });
    expect(f.executeShellScript).not.toHaveBeenCalled();
    f.state.changeAfterPreparing = () => {
      f.state.checkoutId = randomUUID();
    };
    expect(await f.port.execute(f.input, ready, f.lifecycle)).toMatchObject({ status: "unsent" });
    f.state.changeAfterPreparing = () => {
      f.rules.pop();
    };
    expect(await f.port.execute(f.input, await f.prepare(), f.lifecycle)).toMatchObject({
      status: "unsent",
    });
    expect(f.lifecycle.beforeSpawn).not.toHaveBeenCalled();
    expect(f.lifecycle.onStarted).not.toHaveBeenCalled();
  });
  it("requires a matching ready worktree receipt again after waiting for the host", async () => {
    const f = fixture();
    const ready = await f.prepare();
    f.state.changeAfterPreparing = () => {
      f.state.checkoutReady = false;
    };
    expect(await f.port.execute(f.input, ready, f.lifecycle)).toMatchObject({ status: "unsent" });
    expect(f.lifecycle.beforeSpawn).not.toHaveBeenCalled();
    expect(await f.port.prepare(f.input)).toMatchObject({ status: "refused" });
  });
  it("treats a missing outcome after admitting spawn as uncertain, even without a started receipt", async () => {
    const f = fixture();
    f.state.refuseAfterFence = true;
    expect(await f.port.execute(f.input, await f.prepare(), f.lifecycle)).toMatchObject({
      status: "uncertain",
    });
    expect(f.lifecycle.beforeSpawn).toHaveBeenCalledOnce();
    expect(f.lifecycle.onStarted).not.toHaveBeenCalled();
  });
  it("does not fall back from a missing checkout or accept a forbidden startup variable", async () => {
    const f = fixture();
    expect(await f.port.prepare({ ...f.input, environment: { PATH: "/tmp" } })).toMatchObject({
      status: "refused",
    });
    f.state.available = false;
    expect(await f.port.prepare(f.input)).toMatchObject({ status: "refused" });
    expect(f.shell).not.toHaveBeenCalled();
  });
});
