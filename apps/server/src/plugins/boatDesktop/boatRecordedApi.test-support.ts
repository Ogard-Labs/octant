/**
 * Recorded Boat.dev Public API v1 backend (`https://boat.dev/api/v1`) for
 * verifying the Boat.dev disposable desktop driver over the real
 * {@link DesktopHttpsPort}.
 */
import type { DesktopHttpsFetch } from "../../computerUse/desktopHttpsPort";

export const RECORDED_BOAT_API_KEY = "boat_recorded_test_key_0123456789";

/** Minimal valid 2x2 PNG bytes (IHDR 2x2) returned when `scrot`/`import` captures a frame. */
export const RECORDED_BOAT_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP8z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==",
  "base64",
);

export interface RecordedBoatScenario {
  /** Refuse create with `403 plan_required` when network controls are requested. */
  readonly planRefusesNetworkPolicy?: boolean;
  /** Refuse create with `403 machine_class_plan_required` for large/xlarge classes. */
  readonly planRefusesMachineClass?: boolean;
  /** Hold sandbox `archiveAfter` at this offset from `now()` on `PATCH` (provider declines extension). */
  readonly holdsTimeoutAtMs?: number;
  /** Keep sandbox alive after `DELETE` (outlives destroy). */
  readonly outlivesDelete?: boolean;
  /** Number of `GET /sandboxes/{id}` polls in `provisioning` state before turning `idle`. */
  readonly provisioningPolls?: number;
  /** Number of `GET /deletion-operations/{id}` polls in `processing` before `completed` + 404. */
  readonly asyncDeletePolls?: number;
  /** Max page size returned per `GET /sandboxes` page (tests cursor pagination). */
  readonly pageSize?: number;
  /** Omit `archiveAfter` on create/get to simulate missing provider expiry. */
  readonly omitArchiveAfter?: boolean;
}

export interface RecordedBoatSandbox {
  readonly id: string;
  readonly createBody: Record<string, unknown>;
  readonly labels: Record<string, string>;
  state: "provisioning" | "idle" | "cancelled";
  remainingProvisionPolls: number;
  archiveAfterMs: number;
  readonly files: Map<string, Uint8Array>;
  readonly commands: Array<string>;
  readonly runningPids: Set<number>;
  nextPid: number;
}

export interface RecordedBoatRequest {
  readonly method: string;
  readonly host: string;
  readonly path: string;
  readonly headers: Record<string, string>;
}

const ID_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";

function sandboxIdOf(sequence: number): string {
  let n = sequence;
  let suffix = "";
  for (let i = 0; i < 8; i += 1) {
    suffix = (ID_ALPHABET[n % ID_ALPHABET.length] ?? "2") + suffix;
    n = Math.floor(n / ID_ALPHABET.length);
  }
  return `bx_${suffix}`;
}

function operationIdOf(sequence: number): string {
  return `bdop_${sequence.toString(16).padStart(32, "0")}`;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export class RecordedBoat {
  readonly #scenario: RecordedBoatScenario;
  readonly #now: () => number;
  readonly #sandboxes = new Map<string, RecordedBoatSandbox>();
  readonly #idempotency = new Map<string, string>();
  readonly #deletions = new Map<string, { readonly sandboxId: string; remainingPolls: number }>();
  readonly #requests: Array<RecordedBoatRequest> = [];
  #sequence = 1;

  constructor(scenario: RecordedBoatScenario = {}, now: () => number = () => Date.now()) {
    this.#scenario = scenario;
    this.#now = now;
  }

  sandboxes(): ReadonlyArray<RecordedBoatSandbox> {
    return [...this.#sandboxes.values()];
  }

  requests(): ReadonlyArray<RecordedBoatRequest> {
    return [...this.#requests];
  }

  readonly fetch: DesktopHttpsFetch = async (input, init) => {
    const url = new URL(input);
    const method = (init.method ?? "GET").toUpperCase();
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, name) => {
      headers[name.toLowerCase()] = value;
    });
    this.#requests.push({ method, host: url.host, path: `${url.pathname}${url.search}`, headers });

    if (headers.authorization !== `Bearer ${RECORDED_BOAT_API_KEY}`) {
      return jsonResponse({ ok: false, type: "sandbox.error", code: "unauthorized" }, 401);
    }

    const bodyText =
      typeof init.body === "string"
        ? init.body
        : init.body instanceof Uint8Array
          ? new TextDecoder().decode(init.body)
          : undefined;
    const body =
      bodyText !== undefined && bodyText.length > 0
        ? (JSON.parse(bodyText) as Record<string, unknown>)
        : undefined;

    const apiPath = url.pathname.replace(/^\/api\/v1/, "");

    // POST /sandboxes
    if (method === "POST" && apiPath === "/sandboxes") {
      if (this.#scenario.planRefusesNetworkPolicy === true && body?.network !== undefined) {
        return jsonResponse(
          {
            ok: false,
            type: "sandbox.error",
            status: 403,
            code: "plan_required",
            message: "Network policies require the $500 plan.",
          },
          403,
        );
      }
      if (
        this.#scenario.planRefusesMachineClass === true &&
        (body?.type === "large" || body?.type === "xlarge")
      ) {
        return jsonResponse(
          {
            ok: false,
            type: "sandbox.error",
            status: 403,
            code: "machine_class_plan_required",
          },
          403,
        );
      }
      const idemKey = headers["idempotency-key"];
      if (idemKey !== undefined) {
        const existingId = this.#idempotency.get(idemKey);
        const existing = existingId === undefined ? undefined : this.#sandboxes.get(existingId);
        if (existing !== undefined) {
          return jsonResponse(
            { ok: true, type: "sandbox.created", sandbox: this.#serialize(existing) },
            202,
          );
        }
      }
      const id = sandboxIdOf(this.#sequence++);
      const ttlSeconds = typeof body?.ttlSeconds === "number" ? body.ttlSeconds : 3600;
      const rawLabels =
        body !== undefined && typeof body.labels === "object" && body.labels !== null
          ? (body.labels as Record<string, string>)
          : {};
      const provisionPolls = this.#scenario.provisioningPolls ?? 1;
      const sandbox: RecordedBoatSandbox = {
        id,
        createBody: body ?? {},
        labels: { ...rawLabels },
        state: provisionPolls > 0 ? "provisioning" : "idle",
        remainingProvisionPolls: provisionPolls,
        archiveAfterMs: this.#now() + ttlSeconds * 1_000,
        files: new Map(),
        commands: [],
        runningPids: new Set(),
        nextPid: 200,
      };
      this.#sandboxes.set(id, sandbox);
      if (idemKey !== undefined) this.#idempotency.set(idemKey, id);
      return jsonResponse(
        { ok: true, type: "sandbox.created", sandbox: this.#serialize(sandbox) },
        202,
      );
    }

    // GET /sandboxes
    if (method === "GET" && apiPath === "/sandboxes") {
      const requiredLabels = url.searchParams.getAll("label");
      const matched = [...this.#sandboxes.values()].filter((sandbox) =>
        requiredLabels.every((pair) => {
          const eq = pair.indexOf("=");
          if (eq <= 0) return false;
          const k = pair.slice(0, eq);
          const v = pair.slice(eq + 1);
          return sandbox.labels[k] === v;
        }),
      );
      const pageSize = this.#scenario.pageSize ?? 100;
      const cursorRaw = url.searchParams.get("cursor");
      const offset = cursorRaw === null ? 0 : Number(cursorRaw);
      const slice = matched.slice(offset, offset + pageSize);
      const nextCursor = offset + pageSize < matched.length ? String(offset + pageSize) : null;
      return jsonResponse({
        ok: true,
        type: "sandbox.list",
        sandboxes: slice.map((sandbox) => this.#serialize(sandbox)),
        pageInfo: { nextCursor },
      });
    }

    // GET /deletion-operations/:opId
    const opMatch = /^\/deletion-operations\/([^/]+)$/.exec(apiPath);
    if (method === "GET" && opMatch !== null) {
      const opId = opMatch[1] ?? "";
      const op = this.#deletions.get(opId);
      if (op === undefined) {
        return jsonResponse({ ok: false, type: "sandbox.error", code: "not_found" }, 404);
      }
      if (op.remainingPolls > 0) {
        op.remainingPolls -= 1;
        return jsonResponse({
          ok: true,
          type: "deletion.operation",
          operation: { id: opId, kind: "sandbox", targetId: op.sandboxId, status: "processing" },
        });
      }
      if (this.#scenario.outlivesDelete !== true) {
        this.#sandboxes.delete(op.sandboxId);
      }
      return jsonResponse({
        ok: true,
        type: "deletion.operation",
        operation: { id: opId, kind: "sandbox", targetId: op.sandboxId, status: "completed" },
      });
    }

    // Sandbox-specific endpoints: /sandboxes/:id...
    const sandboxMatch = /^\/sandboxes\/([^/]+)(\/.*)?$/.exec(apiPath);
    if (sandboxMatch === null) {
      return jsonResponse({ ok: false, type: "sandbox.error", code: "not_found" }, 404);
    }
    const sandboxId = sandboxMatch[1] ?? "";
    const tail = sandboxMatch[2] ?? "";
    const sandbox = this.#sandboxes.get(sandboxId);
    if (sandbox === undefined) {
      return jsonResponse({ ok: false, type: "sandbox.error", code: "not_found" }, 404);
    }

    if (method === "GET" && tail === "") {
      if (sandbox.state === "provisioning") {
        if (sandbox.remainingProvisionPolls > 0) {
          sandbox.remainingProvisionPolls -= 1;
        }
        if (sandbox.remainingProvisionPolls <= 0) {
          sandbox.state = "idle";
        }
      }
      return jsonResponse({
        ok: true,
        type: "sandbox.info",
        sandbox: this.#serialize(sandbox),
      });
    }

    if (method === "PATCH" && tail === "") {
      const requestedTtl = typeof body?.ttlSeconds === "number" ? body.ttlSeconds : 3600;
      const cappedMs =
        this.#scenario.holdsTimeoutAtMs !== undefined
          ? Math.min(requestedTtl * 1_000, this.#scenario.holdsTimeoutAtMs)
          : requestedTtl * 1_000;
      sandbox.archiveAfterMs = this.#now() + cappedMs;
      return jsonResponse({
        ok: true,
        type: "sandbox.info",
        sandbox: this.#serialize(sandbox),
      });
    }

    if (method === "DELETE" && tail === "") {
      if (headers["x-ascii-confirm-delete"] !== sandboxId) {
        return jsonResponse(
          { ok: false, type: "sandbox.error", code: "confirm_delete_mismatch" },
          409,
        );
      }
      const opId = operationIdOf(this.#sequence++);
      const polls = this.#scenario.asyncDeletePolls ?? 1;
      this.#deletions.set(opId, { sandboxId, remainingPolls: polls });
      if (polls === 0 && this.#scenario.outlivesDelete !== true) {
        this.#sandboxes.delete(sandboxId);
      }
      return jsonResponse(
        {
          ok: true,
          type: "sandbox.deleting",
          operation: { id: opId, kind: "sandbox", targetId: sandboxId, status: "pending" },
        },
        202,
      );
    }

    if (method === "POST" && tail === "/commands") {
      const command = typeof body?.command === "string" ? body.command : "";
      sandbox.commands.push(command);
      if (command.includes("octant-frame")) {
        sandbox.files.set("/tmp/octant-frame.png", RECORDED_BOAT_PNG);
        return jsonResponse({
          ok: true,
          type: "command.finished",
          success: true,
          exitCode: 0,
          stdout: "",
          stderr: "",
          timedOut: false,
        });
      }
      if (command.includes("octant-deliver")) {
        // Move staged incoming file into /home/user/inbox/<name>.
        for (const [path, bytes] of sandbox.files.entries()) {
          if (path.startsWith("/home/user/.octant-incoming/")) {
            const name = path.slice("/home/user/.octant-incoming/".length);
            sandbox.files.delete(path);
            sandbox.files.set(`/home/user/inbox/${name}`, bytes);
          }
        }
        return jsonResponse({
          ok: true,
          type: "command.finished",
          success: true,
          exitCode: 0,
          stdout: "",
          stderr: "",
          timedOut: false,
        });
      }
      if (command.includes("octant-launch")) {
        const pid = sandbox.nextPid++;
        sandbox.runningPids.add(pid);
        return jsonResponse({
          ok: true,
          type: "command.finished",
          success: true,
          exitCode: 0,
          stdout: `${pid}\n`,
          stderr: "",
          timedOut: false,
        });
      }
      const killMatch = /'kill'\s+'-0'\s+'(\d+)'/.exec(command);
      if (killMatch !== null) {
        const pid = Number(killMatch[1]);
        const alive = sandbox.runningPids.has(pid);
        return jsonResponse({
          ok: true,
          type: "command.finished",
          success: alive,
          exitCode: alive ? 0 : 1,
          stdout: "",
          stderr: "",
          timedOut: false,
        });
      }
      return jsonResponse({
        ok: true,
        type: "command.finished",
        success: true,
        exitCode: 0,
        stdout: "",
        stderr: "",
        timedOut: false,
      });
    }

    if (method === "PUT" && tail === "/files") {
      const path = typeof body?.path === "string" ? body.path : "";
      const content = typeof body?.content === "string" ? body.content : "";
      const encoding = body?.encoding === "base64" ? "base64" : "utf8";
      const bytes =
        encoding === "base64"
          ? new Uint8Array(Buffer.from(content, "base64"))
          : new TextEncoder().encode(content);
      sandbox.files.set(path, bytes);
      return jsonResponse({
        ok: true,
        type: "file.written",
        success: true,
        path,
        encoding,
        size: bytes.byteLength,
      });
    }

    if (method === "GET" && tail === "/files") {
      const path = url.searchParams.get("path") ?? "";
      const encoding = url.searchParams.get("encoding") === "base64" ? "base64" : "utf8";
      const bytes = sandbox.files.get(path);
      if (bytes === undefined) {
        return jsonResponse({ ok: false, type: "sandbox.error", code: "not_found" }, 404);
      }
      const content =
        encoding === "base64"
          ? Buffer.from(bytes).toString("base64")
          : new TextDecoder().decode(bytes);
      return jsonResponse({
        ok: true,
        type: "file.read",
        success: true,
        path,
        encoding,
        size: bytes.byteLength,
        content,
      });
    }

    return jsonResponse({ ok: false, type: "sandbox.error", code: "not_found" }, 404);
  };

  #serialize(sandbox: RecordedBoatSandbox) {
    return {
      id: sandbox.id,
      name: `Boat ${sandbox.id}`,
      state: sandbox.state,
      labels: sandbox.labels,
      desktopAvailable: sandbox.state === "idle",
      snapshotAvailable: false,
      ...(this.#scenario.omitArchiveAfter === true
        ? {}
        : { archiveAfter: new Date(sandbox.archiveAfterMs).toISOString() }),
    };
  }
}
