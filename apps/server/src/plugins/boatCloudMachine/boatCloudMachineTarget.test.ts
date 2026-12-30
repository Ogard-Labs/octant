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
const REQUEST_ID = "c1000000-0000-4000-8000-000000000001";
const SSH_PUB = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleOctantKeyForBoat";
const HOST_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleBoatHostKeyForPin";

interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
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
        query: url.searchParams,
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
    const target = createBoatCloudMachineTarget({
      https,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      pollIntervalMs: 100,
    });

    const result = await target.create({
      requestId: REQUEST_ID,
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
      headers: expect.objectContaining({ "Idempotency-Key": REQUEST_ID }),
      body: expect.objectContaining({
        type: "default",
        snapshots: true,
        ttlSeconds: null,
        setupScript: "echo ready",
        labels: { octantCloudMachine: "true", octantRequest: REQUEST_ID },
        noEnv: true,
      }),
    });
    expect(calls[1]).toMatchObject({
      method: "POST",
      path: "/sandboxes",
      headers: expect.objectContaining({ "Idempotency-Key": `${REQUEST_ID}-trial` }),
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
        requestId: REQUEST_ID,
        name: "Box",
        recipe: { image: "ubuntu-24.04", size: "giant", region: "auto" },
        credential: HANDLE,
        sshPublicKey: SSH_PUB,
      }),
    ).toMatchObject({ status: "refused", reason: "recipe-refused" });
    expect(
      await target.create({
        requestId: REQUEST_ID,
        name: "Box",
        recipe: { image: "ubuntu-24.04", size: "default", region: "us-east-1" },
        credential: HANDLE,
        sshPublicKey: SSH_PUB,
      }),
    ).toMatchObject({ status: "refused", reason: "recipe-refused" });
    expect(
      await target.create({
        requestId: REQUEST_ID,
        name: "Box",
        recipe: { image: "ubuntu-24.04", size: "default", region: "auto" },
        credential: HANDLE,
      }),
    ).toMatchObject({ status: "refused", reason: "recipe-refused" });
    expect(calls).toEqual([]);

    expect(
      await target.create({
        requestId: REQUEST_ID,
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

  const recipe = { image: "ubuntu-24.04", size: "default", region: "auto" } as const;

  it("puts account secrets on a machine only when the recipe names an environment", async () => {
    const { https, calls } = recordedHttps(() => ({ status: 401 }));
    const target = createBoatCloudMachineTarget({ https });
    const input = {
      requestId: REQUEST_ID,
      name: "Box",
      credential: HANDLE,
      sshPublicKey: SSH_PUB,
    };
    await target.create({ ...input, recipe });
    await target.create({ ...input, recipe: { ...recipe, environment: "agents" } });

    expect(calls[0]?.body).toMatchObject({ noEnv: true });
    expect(calls[0]?.body).not.toHaveProperty("environment");
    expect(calls[1]?.body).toMatchObject({ environment: "agents" });
    expect(calls[1]?.body).not.toHaveProperty("noEnv");
  });

  it("never reports a creation as refused while Boat may still be making it", async () => {
    for (const code of ["idempotency_in_progress", "idempotency_key_reused"]) {
      const { https } = recordedHttps(() => ({ status: 409, body: { ok: false, code } }));
      await expect(
        createBoatCloudMachineTarget({ https }).create({
          requestId: REQUEST_ID,
          name: "Box",
          recipe,
          credential: HANDLE,
          sshPublicKey: SSH_PUB,
        }),
      ).rejects.toThrow();
    }
  });

  describe("finding the machine of a lost creation", () => {
    const labels = { octantCloudMachine: "true", octantRequest: REQUEST_ID };
    const lookup = {
      requestId: REQUEST_ID,
      name: "Box",
      credential: HANDLE,
      sshPublicKey: SSH_PUB,
    };
    const boat = (
      sandboxes: ReadonlyArray<Record<string, unknown>>,
      sshkey: { readonly status: number; readonly body?: unknown } = {
        status: 200,
        body: { ok: true, machineIp: "203.0.113.42", sshUser: "user", hostKey: HOST_KEY },
      },
      hasMore = false,
    ) =>
      recordedHttps((req) =>
        req.path === "/sandboxes"
          ? { status: 200, body: { ok: true, sandboxes, pageInfo: { hasMore } } }
          : sshkey,
      );

    it("asks for the request's label and returns the connected machine", async () => {
      const { https, calls } = boat([{ id: "bx_1", state: "ready", labels }]);
      expect(await createBoatCloudMachineTarget({ https }).find(lookup)).toEqual({
        status: "accepted",
        machine: {
          providerMachineId: "bx_1",
          state: "running",
          endpoint: { host: "203.0.113.42", user: "user", hostKeys: [HOST_KEY] },
        },
      });
      expect(calls[0]?.query.getAll("label")).toEqual([`octantRequest=${REQUEST_ID}`]);
      expect(calls.every((call) => call.method === "GET" || call.path.endsWith("/sshkey"))).toBe(
        true,
      );
    });

    it("still returns a machine whose SSH key Boat will not take yet", async () => {
      const { https } = boat([{ id: "bx_1", state: "ready", labels }], { status: 500 });
      expect(await createBoatCloudMachineTarget({ https }).find(lookup)).toEqual({
        status: "accepted",
        machine: { providerMachineId: "bx_1", state: "running" },
      });
    });

    it("never takes another machine for this one, even if Boat ignored the filter", async () => {
      const { https, calls } = boat([
        { id: "bx_other", name: "Other", state: "ready", labels: {} },
        {
          id: "bx_sibling",
          name: "Box",
          state: "ready",
          labels: { octantCloudMachine: "true", octantRequest: "another-request" },
        },
      ]);
      expect(await createBoatCloudMachineTarget({ https }).find(lookup)).toEqual({
        status: "missing",
      });
      expect(calls.some((call) => call.path.endsWith("/sshkey"))).toBe(false);
    });

    it.each([{ hasMore: true }, {}])(
      "reads later pages before saying there is no machine (%o)",
      async (flag) => {
        const { https } = recordedHttps((req) => {
          if (req.path !== "/sandboxes") return { status: 500 };
          const last = req.query.get("cursor") === "page-2";
          return {
            status: 200,
            body: {
              ok: true,
              sandboxes: last ? [{ id: "bx_late", state: "stopped", labels }] : [],
              pageInfo: last ? { nextCursor: null } : { ...flag, nextCursor: "page-2" },
            },
          };
        });
        expect(await createBoatCloudMachineTarget({ https }).find(lookup)).toMatchObject({
          status: "accepted",
          machine: { providerMachineId: "bx_late" },
        });
      },
    );

    it("does not claim there is no machine when it cannot tell", async () => {
      const older = boat([
        { id: "bx_old", name: "Box", state: "ready", labels: { octantCloudMachine: "true" } },
      ]);
      expect(await createBoatCloudMachineTarget({ https: older.https }).find(lookup)).toMatchObject(
        { status: "refused", reason: "wrong-state" },
      );
      const twice = boat([
        { id: "bx_1", state: "ready", labels },
        { id: "bx_2", state: "ready", labels },
      ]);
      expect(await createBoatCloudMachineTarget({ https: twice.https }).find(lookup)).toMatchObject(
        { status: "refused", reason: "wrong-state" },
      );
      const paged = boat([], undefined, true);
      await expect(
        createBoatCloudMachineTarget({ https: paged.https }).find(lookup),
      ).rejects.toThrow();
      const endless = recordedHttps(() => ({
        status: 200,
        body: { ok: true, sandboxes: [], pageInfo: { hasMore: true, nextCursor: "again" } },
      }));
      await expect(
        createBoatCloudMachineTarget({ https: endless.https }).find(lookup),
      ).rejects.toThrow();
      const failing = recordedHttps(() => ({ status: 503 }));
      await expect(
        createBoatCloudMachineTarget({ https: failing.https }).find(lookup),
      ).rejects.toThrow();
    });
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
        requestId: REQUEST_ID,
        name: "Lost reply box",
        recipe: { image: "ubuntu-24.04", size: "small", region: "auto" },
        credential: HANDLE,
        sshPublicKey: SSH_PUB,
      }),
    ).rejects.toThrow(/failed/i);
  });
});
