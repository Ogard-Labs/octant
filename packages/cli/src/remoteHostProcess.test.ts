import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import type { HostUpdateRequest, HostUpdateStatus } from "@octant/contracts/host-update";
import { describe, expect, it, onTestFinished } from "vitest";
import { pairedHostSnapshot } from "./fixtures/pairedHostSnapshot";
import type { PairedHostDescriptor } from "./remoteHostCommand";

interface HostCall {
  readonly hostId: string;
  readonly request: HostUpdateRequest;
}

async function pairedHosts() {
  const directory = await mkdtemp(join(tmpdir(), "octant-host-process-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const hostsFile = join(directory, "paired-hosts.json");
  const hosts = ["success", "rollback", "timeout", "refusal", "restricted"].map(
    (hostId): PairedHostDescriptor => ({
      hostId,
      origin: `https://${hostId}.private-fixture.invalid`,
      pin: "private-fixture-pin",
      fingerprint: "private-fixture-fingerprint",
      accessLevel: hostId === "restricted" ? "read-only" : "full",
      direct: true,
    }),
  );
  await writeFile(hostsFile, JSON.stringify(hosts), { mode: 0o600 });
  const calls: HostCall[] = [];
  const updates = new Map<string, HostUpdateStatus>();

  function respond({ hostId, request }: HostCall) {
    const current = updates.get(hostId) ?? pairedHostSnapshot.status;
    if (request.action === "inspect") return { ...pairedHostSnapshot, status: current };
    if (request.action === "status") {
      if (current.requestId !== request.requestId) return pairedHostSnapshot.status;
      if (current.state !== "running") return current;
      const result: HostUpdateStatus =
        hostId === "rollback"
          ? { ...current, state: "rolled-back", failureReason: "health-check-failed" }
          : { ...current, state: "updated" };
      // Complete between polls so even a resumed command has to keep watching.
      updates.set(hostId, result);
      return current;
    }
    if (request.action !== "prepare" && request.action !== "start") return {};
    const prepared =
      hostId === "timeout" ? "preparing" : hostId === "refusal" ? "refused" : "update-available";
    const status: HostUpdateStatus = {
      ...pairedHostSnapshot.status,
      requestId: request.requestId,
      toVersion: "0.3.0",
      state: request.action === "start" ? "running" : prepared,
    };
    updates.set(hostId, status);
    return status;
  }

  async function run(args: readonly string[], interrupt = false) {
    const child = spawn(
      "bun",
      [
        "--no-install",
        "--no-env-file",
        "--preload",
        join(import.meta.dirname, "fixtures/pairedHostTransport.ts"),
        join(import.meta.dirname, "bin.ts"),
        "host",
        ...args,
        "--json",
        "--hosts-file",
        hostsFile,
      ],
      {
        env: { PATH: process.env.PATH, HOME: directory, OCTANT_DATA_DIR: directory },
        stdio: ["ignore", "pipe", "pipe", "ipc"],
        serialization: "json",
        timeout: 30_000,
      },
    );
    child.on("message", (call: HostCall) => {
      calls.push(call);
      if (interrupt && call.request.action === "status") {
        child.kill("SIGINT");
        return;
      }
      child.send({ ...respond(call), pairingToken: "private-fixture-token" });
    });
    if (!child.stdout || !child.stderr) throw new Error("Expected piped CLI output");
    const [[code, signal], stdout, stderr] = await Promise.all([
      once(child, "close"),
      text(child.stdout),
      text(child.stderr),
    ]);
    expect(stderr).toBe("");
    expect(stdout).not.toMatch(/private-fixture|"(?:pin|fingerprint|pairingToken)":/);
    expect(signal).toBe(interrupt ? "SIGINT" : null);
    if (interrupt) {
      expect(code).toBeNull();
      expect(stdout).toBe("");
      return;
    }
    const result = JSON.parse(stdout);
    expect(code).toBe(result.exitCode);
    return result;
  }
  return { calls, run };
}

// Windows does not dispatch the paired host command.
describe.skipIf(process.platform === "win32")(
  "octant host update processes",
  { timeout: 100_000 },
  () => {
    it("resumes the one accepted update after SIGINT during observation", async () => {
      const { calls, run } = await pairedHosts();
      await run(["update", "--id", "success", "--yes"], true);
      expect(calls.map(({ request }) => request.action)).toEqual([
        "inspect",
        "prepare",
        "start",
        "status",
      ]);

      // A killed process has no JSON result. Recover the ID the way a script can.
      const status = await run(["status", "--id", "success"]);
      expect(status).toMatchObject({ ok: true, exitCode: 0, results: [{ state: "running" }] });
      const requestId = status.results[0].data.status.requestId;
      expect(requestId).toEqual(expect.any(String));
      const resumed = await run(["update", "--id", "success", "--request-id", requestId]);
      expect(resumed).toMatchObject({
        action: "update",
        fleet: false,
        ok: true,
        exitCode: 0,
        results: [{ hostId: "success", ok: true, state: "updated", requestId, exitCode: 0 }],
      });
      expect(calls.map(({ request }) => request)).toMatchObject([
        { action: "inspect" },
        { action: "prepare", requestId },
        { action: "start", requestId },
        { action: "status", requestId },
        { action: "inspect" },
        { action: "status", requestId },
        { action: "status", requestId },
      ]);
    });

    it.each([
      ["rollback", "rolled-back", ["inspect", "prepare", "start", "status", "status"]],
      ["timeout", "preparing", ["inspect", "prepare", "status"]],
      ["refusal", "refused", ["inspect", "prepare"]],
    ] as const)(
      "reports %s with exit 1 and the original request",
      async (hostId, state, actions) => {
        const { calls, run } = await pairedHosts();
        const result = await run(["update", "--id", hostId, "--yes"]);
        expect(result).toMatchObject({
          action: "update",
          fleet: false,
          ok: false,
          exitCode: 1,
          results: [{ hostId, ok: false, state, requestId: expect.any(String), exitCode: 1 }],
        });
        if (hostId === "timeout") expect(result.results[0].message).toMatch(/timed out/i);
        expect(calls.map(({ request }) => request.action)).toEqual(actions);
        for (const { request } of calls.slice(1)) {
          expect(request).toMatchObject({ requestId: result.results[0].requestId });
        }
      },
    );

    it("refuses missing confirmation and lower authority before contacting a host", async () => {
      const { calls, run } = await pairedHosts();
      expect(await run(["update", "--id", "success"])).toMatchObject({ ok: false, exitCode: 2 });
      expect(await run(["update", "--id", "restricted", "--yes"])).toMatchObject({
        ok: false,
        exitCode: 4,
        results: [{ hostId: "restricted", ok: false, exitCode: 4 }],
      });
      expect(calls).toEqual([]);
    });

    it("preserves individual outcomes and exits 3 for a mixed fleet", async () => {
      const { calls, run } = await pairedHosts();
      expect(await run(["update", "--fleet", "--yes"])).toMatchObject({
        action: "update",
        fleet: true,
        ok: false,
        exitCode: 3,
        results: [
          { hostId: "success", ok: true, state: "updated", exitCode: 0 },
          { hostId: "rollback", ok: false, state: "rolled-back", exitCode: 1 },
          { hostId: "timeout", ok: false, state: "preparing", exitCode: 1 },
          { hostId: "refusal", ok: false, state: "refused", exitCode: 1 },
          { hostId: "restricted", ok: false, exitCode: 4 },
        ],
      });
      expect(
        calls.filter(({ request }) => request.action === "start").map(({ hostId }) => hostId),
      ).toEqual(["success", "rollback"]);
    });
  },
);
