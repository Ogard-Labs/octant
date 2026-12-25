import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  cloudMachineHostDeclared,
  type CloudMachineHttpsPort,
  type CloudMachineHttpsRequest,
  type CloudMachineHttpsResult,
} from "@octant/plugin-host/ports/cloud-machine-target";
import { BOAT_CLOUD_MACHINE_HOSTS, createBoatCloudMachineTarget } from "./boatCloudMachineTarget";

const HANDLE = { handleId: "handle-boat-1" } as const;
const SSH_PUB = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleOctantKeyForBoat";
const HOST_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleBoatHostKeyForPin";

interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}

function recordedHttps(
  responder: (
    req: RecordedRequest,
  ) => { readonly status: number; readonly body?: unknown } | "fail",
): { readonly https: CloudMachineHttpsPort; readonly calls: Array<RecordedRequest> } {
  const calls: Array<RecordedRequest> = [];
  const https: CloudMachineHttpsPort = {
    request: async (req: CloudMachineHttpsRequest): Promise<CloudMachineHttpsResult> => {
      if (!cloudMachineHostDeclared(req.url, BOAT_CLOUD_MACHINE_HOSTS)) {
        return { status: "refused", reason: "host-not-declared" };
      }
      const url = new URL(req.url);
      const path = url.pathname.replace(/^\/api\/v1/, "");
      const parsedBody =
        typeof req.body === "string" && req.body.length > 0 ? JSON.parse(req.body) : undefined;
      const recorded: RecordedRequest = {
        method: req.method,
        path,
        headers: req.headers ?? {},
        body: parsedBody,
      };
      calls.push(recorded);
      const answer = responder(recorded);
      if (answer === "fail") return { status: "failed", reason: "unreachable" };
      return {
        status: "answered",
        httpStatus: answer.status,
        headers: { "content-type": "application/json" },
        body:
          answer.body === undefined
            ? new Uint8Array(0)
            : new TextEncoder().encode(JSON.stringify(answer.body)),
      };
    },
  };
  return { https, calls };
}

describe("Boat.dev cloud machine target", () => {
  it("stays strictly plugin-shaped with no server internals, node imports, or direct fetch", () => {
    const source = readFileSync(join(__dirname, "boatCloudMachineTarget.ts"), "utf8");
    const imports = [...source.matchAll(/^\s*import[\s\S]*?from\s+["']([^"']+)["']/gm)].map(
      (match) => match[1],
    );
    expect(imports.length).toBeGreaterThan(0);
    for (const specifier of imports) {
      expect(
        specifier?.startsWith("./") ||
          specifier === "@octant/contracts" ||
          specifier?.startsWith("@octant/contracts/") ||
          specifier?.startsWith("@octant/plugin-host/ports/"),
      ).toBe(true);
    }
    expect(source).not.toMatch(/\bfetch\s*\(/);
  });

  it("provisions a Boat.dev VM, falls back from null TTL on trial accounts, configures the Octant SSH key, and returns the pinned host key", async () => {
    let createCalls = 0;
    let getCalls = 0;
    let sshKeyCalls = 0;
    const { https, calls } = recordedHttps((req) => {
      if (req.method === "POST" && req.path === "/sandboxes") {
        createCalls += 1;
        if (createCalls === 1) {
          return {
            status: 400,
            body: {
              ok: false,
              code: "trial_auto_stop_required",
              message: "Trial accounts require a finite auto-stop timeout.",
            },
          };
        }
        return {
          status: 202,
          body: {
            ok: true,
            type: "sandbox.created",
            status: "provisioning",
            sandbox: { id: "bx_23456789", name: "Build box", state: "provisioning" },
          },
        };
      }
      if (req.method === "GET" && req.path === "/sandboxes/bx_23456789") {
        getCalls += 1;
        return {
          status: 200,
          body: {
            ok: true,
            sandbox: {
              id: "bx_23456789",
              name: "Build box",
              state: getCalls === 1 ? "provisioning" : "ready",
            },
          },
        };
      }
      if (req.method === "POST" && req.path === "/sandboxes/bx_23456789/sshkey") {
        sshKeyCalls += 1;
        if (sshKeyCalls === 1) {
          return {
            status: 409,
            body: { ok: false, code: "sandbox_securing", message: "Sandbox is still securing." },
          };
        }
        return {
          status: 200,
          body: {
            ok: true,
            type: "ssh_key.configured",
            success: true,
            machineIp: "203.0.113.42",
            sshUser: "user",
            hostKey: `${HOST_KEY} root@boat`,
          },
        };
      }
      return { status: 404 };
    });

    let clock = 1_000;
    let idSeq = 0;
    const target = createBoatCloudMachineTarget({
      https,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      idempotencyKey: () => `idem-${++idSeq}`,
      pollIntervalMs: 100,
    });

    const result = await target.create({
      name: "Build box",
      recipe: {
        image: "ubuntu-24.04",
        size: "default",
        region: "auto",
        setupScript: "echo ready",
      },
      credential: HANDLE,
      sshPublicKey: SSH_PUB,
    });

    expect(result).toEqual({
      status: "created",
      machine: {
        providerMachineId: "bx_23456789",
        state: "running",
        endpoint: {
          host: "203.0.113.42",
          user: "user",
          hostKeys: [HOST_KEY],
        },
      },
    });
    expect(calls[0]).toMatchObject({
      method: "POST",
      path: "/sandboxes",
      headers: expect.objectContaining({ "Idempotency-Key": "idem-1" }),
      body: expect.objectContaining({
        type: "default",
        snapshots: true,
        ttlSeconds: null,
        setupScript: "echo ready",
      }),
    });
    expect(calls[1]).toMatchObject({
      method: "POST",
      path: "/sandboxes",
      headers: expect.objectContaining({ "Idempotency-Key": "idem-2" }),
      body: expect.objectContaining({ ttlSeconds: 7_200 }),
    });
  });

  it("refuses invalid recipes, missing SSH key, and plan-gated sizes without leaving uncertain state", async () => {
    const { https, calls } = recordedHttps(() => ({
      status: 403,
      body: {
        ok: false,
        code: "machine_class_plan_required",
        message: "xlarge requires the $250/month plan.",
      },
    }));
    const target = createBoatCloudMachineTarget({ https });

    expect(
      await target.create({
        name: "Box",
        recipe: { image: "ubuntu-24.04", size: "giant", region: "auto" },
        credential: HANDLE,
        sshPublicKey: SSH_PUB,
      }),
    ).toMatchObject({ status: "refused", reason: "recipe-refused" });
    expect(
      await target.create({
        name: "Box",
        recipe: { image: "ubuntu-24.04", size: "default", region: "us-east-1" },
        credential: HANDLE,
        sshPublicKey: SSH_PUB,
      }),
    ).toMatchObject({ status: "refused", reason: "recipe-refused" });
    expect(
      await target.create({
        name: "Box",
        recipe: { image: "ubuntu-24.04", size: "default", region: "auto" },
        credential: HANDLE,
      }),
    ).toMatchObject({ status: "refused", reason: "recipe-refused" });
    expect(calls).toEqual([]);

    expect(
      await target.create({
        name: "Big box",
        recipe: { image: "snapshot:my-dev-box", size: "xlarge", region: "auto" },
        credential: HANDLE,
        sshPublicKey: SSH_PUB,
      }),
    ).toEqual({
      status: "refused",
      reason: "recipe-refused",
      detail: "xlarge requires the $250/month plan.",
    });
    expect(calls[0]?.body).toMatchObject({ from: "my-dev-box", type: "xlarge" });
  });

  it("supports describe, suspend, resume with SSH key re-authorization, and confirmed destroy with async deletion polling", async () => {
    let deleteChecks = 0;
    const { https, calls } = recordedHttps((req) => {
      if (req.method === "GET" && req.path === "/sandboxes/bx_23456789") {
        return {
          status: 200,
          body: { ok: true, sandbox: { id: "bx_23456789", state: "running" } },
        };
      }
      if (req.method === "POST" && req.path === "/sandboxes/bx_23456789/stop") {
        return {
          status: 202,
          body: {
            ok: true,
            status: "archiving",
            sandbox: { id: "bx_23456789", state: "archiving" },
          },
        };
      }
      if (req.method === "POST" && req.path === "/sandboxes/bx_23456789/resume") {
        return {
          status: 202,
          body: {
            ok: true,
            status: "resuming",
            sandbox: { id: "bx_23456789", state: "provisioning" },
          },
        };
      }
      if (req.method === "POST" && req.path === "/sandboxes/bx_23456789/sshkey") {
        return {
          status: 200,
          body: { ok: true, machineIp: "203.0.113.42", sshUser: "user", hostKey: HOST_KEY },
        };
      }
      if (req.method === "DELETE" && req.path === "/sandboxes/bx_23456789") {
        if (req.headers["X-Ascii-Confirm-Delete"] !== "bx_23456789") {
          return { status: 409, body: { ok: false, code: "confirm_delete_required" } };
        }
        return {
          status: 202,
          body: {
            ok: true,
            type: "sandbox.deleting",
            operation: { id: "bdop_0123456789abcdef0123456789abcdef" },
          },
        };
      }
      if (
        req.method === "GET" &&
        req.path === "/deletion-operations/bdop_0123456789abcdef0123456789abcdef"
      ) {
        deleteChecks += 1;
        return {
          status: 200,
          body: {
            ok: true,
            operation: { status: deleteChecks === 1 ? "in_progress" : "completed" },
          },
        };
      }
      return { status: 404 };
    });

    let clock = 0;
    const target = createBoatCloudMachineTarget({
      https,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      pollIntervalMs: 50,
    });

    expect(await target.describe({ providerMachineId: "bx_23456789", credential: HANDLE })).toEqual(
      {
        status: "accepted",
        machine: { providerMachineId: "bx_23456789", state: "running" },
      },
    );
    expect(await target.suspend({ providerMachineId: "bx_23456789", credential: HANDLE })).toEqual({
      status: "accepted",
      machine: { providerMachineId: "bx_23456789", state: "suspending" },
    });
    expect(
      await target.resume({
        providerMachineId: "bx_23456789",
        credential: HANDLE,
        sshPublicKey: SSH_PUB,
      }),
    ).toEqual({
      status: "accepted",
      machine: { providerMachineId: "bx_23456789", state: "running" },
    });
    expect(
      calls.some(
        (call) =>
          call.method === "POST" &&
          call.path === "/sandboxes/bx_23456789/sshkey" &&
          (call.body as { key?: string })?.key === SSH_PUB,
      ),
    ).toBe(true);

    expect(await target.destroy({ providerMachineId: "bx_23456789", credential: HANDLE })).toEqual({
      status: "missing",
    });
  });

  it("completes SSH key re-authorization on a later describe after resume times out while still booting", async () => {
    let phase: "booting" | "securing" | "ready" = "booting";
    const sshKeyCalls: Array<string> = [];
    const { https } = recordedHttps((req) => {
      if (req.method === "POST" && req.path === "/sandboxes/bx_23456789/resume") {
        return {
          status: 202,
          body: {
            ok: true,
            status: "resuming",
            sandbox: { id: "bx_23456789", state: "provisioning" },
          },
        };
      }
      if (req.method === "GET" && req.path === "/sandboxes/bx_23456789") {
        return {
          status: 200,
          body: {
            ok: true,
            sandbox: {
              id: "bx_23456789",
              state: phase === "booting" ? "provisioning" : "ready",
            },
          },
        };
      }
      if (req.method === "POST" && req.path === "/sandboxes/bx_23456789/sshkey") {
        sshKeyCalls.push(String((req.body as { key?: string })?.key));
        if (phase === "securing") {
          return {
            status: 409,
            body: { ok: false, code: "sandbox_securing", message: "Still securing." },
          };
        }
        return {
          status: 200,
          body: { ok: true, machineIp: "203.0.113.42", sshUser: "user", hostKey: HOST_KEY },
        };
      }
      return { status: 404 };
    });

    let clock = 0;
    const target = createBoatCloudMachineTarget({
      https,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      resumeTimeoutMs: 100,
      pollIntervalMs: 50,
    });

    expect(
      await target.resume({
        providerMachineId: "bx_23456789",
        credential: HANDLE,
        sshPublicKey: SSH_PUB,
      }),
    ).toEqual({
      status: "accepted",
      machine: { providerMachineId: "bx_23456789", state: "resuming" },
    });
    expect(sshKeyCalls).toEqual([]);

    // Sandbox reports ready, but SSH setup still answers sandbox_securing -> keep state resuming.
    phase = "securing";
    expect(
      await target.describe({
        providerMachineId: "bx_23456789",
        credential: HANDLE,
        sshPublicKey: SSH_PUB,
      }),
    ).toEqual({
      status: "accepted",
      machine: { providerMachineId: "bx_23456789", state: "resuming" },
    });

    // Once SSH authorization succeeds, describe completes it and reports running.
    phase = "ready";
    expect(
      await target.describe({
        providerMachineId: "bx_23456789",
        credential: HANDLE,
        sshPublicKey: SSH_PUB,
      }),
    ).toEqual({
      status: "accepted",
      machine: { providerMachineId: "bx_23456789", state: "running" },
    });
    expect(sshKeyCalls).toEqual([SSH_PUB, SSH_PUB]);
  });

  it("throws on transport failure so CloudMachineService records creation-uncertain instead of assuming nothing was billed", async () => {
    const { https } = recordedHttps(() => "fail");
    const target = createBoatCloudMachineTarget({ https });

    await expect(
      target.create({
        name: "Lost reply box",
        recipe: { image: "ubuntu-24.04", size: "small", region: "auto" },
        credential: HANDLE,
        sshPublicKey: SSH_PUB,
      }),
    ).rejects.toThrow(/failed/i);
  });
});
