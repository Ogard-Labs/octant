/**
 * Boat.dev cloud machine target plugin.
 *
 * Implements `@octant/plugin-host/ports/cloud-machine-target` for creating, describing,
 * suspending, resuming, and destroying Ubuntu cloud computers in the person's
 * own Boat.dev account, binding each as a server Project with a per-machine
 * `octant-key` SSH identity and Boat's API-reported SSH host key pinned.
 *
 * Plugin-shaped boundary: imports only `@octant/plugin-host/ports/cloud-machine-target`,
 * calls `https` (never `fetch` or Node I/O), and never sees any raw secret.
 */
import {
  CLOUD_MACHINE_TARGET_CONTRIBUTION_KIND,
  type CloudCredentialHandle,
  type CloudMachineActInput,
  type CloudMachineActResult,
  type CloudMachineCreateResult,
  type CloudMachineHttpsPort,
  type CloudMachineHttpsRequest,
  type CloudMachineRecipe,
  type CloudMachineState,
  type CloudMachineTarget,
  type CloudMachineTargetRefusal,
} from "@octant/plugin-host/ports/cloud-machine-target";

export const BOAT_CLOUD_MACHINE_TARGET_ID = "octant.boat/cloud-machine" as const;
export const BOAT_CLOUD_MACHINE_DISPLAY_NAME = "Boat.dev" as const;
export const BOAT_CLOUD_MACHINE_HOSTS: ReadonlyArray<string> = ["boat.dev"];

const BOAT_API_BASE = "https://boat.dev/api/v1";
const VALID_SIZES: ReadonlySet<string> = new Set(["small", "default", "large", "xlarge"]);
const STOCK_IMAGES: ReadonlySet<string> = new Set(["default", "ubuntu", "ubuntu-24.04"]);
const VALID_REGIONS: ReadonlySet<string> = new Set(["auto", "default"]);
const RUNNING_STATES: ReadonlySet<string> = new Set(["ready", "idle", "running"]);
const PROVISIONING_STATES: ReadonlySet<string> = new Set([
  "init",
  "provisioning",
  "provisioned",
  "cloning",
]);
const TRANSIENT_SSHKEY_CODES: ReadonlySet<string> = new Set([
  "sandbox_restoring",
  "sandbox_securing",
  "sandbox_provisioning",
]);
const SSH_HOST_KEY_PREFIX =
  /^(ssh-ed25519|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384|ecdsa-sha2-nistp521|ssh-rsa|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com)\s+([A-Za-z0-9+/]+={0,2})(?:\s|$)/;

const MAX_API_RESPONSE_BYTES = 1_048_576;
const DEFAULT_READY_TIMEOUT_MS = 90_000;
const DEFAULT_RESUME_TIMEOUT_MS = 60_000;
const DEFAULT_DESTROY_POLL_TIMEOUT_MS = 10_000;
const DEFAULT_POLL_INTERVAL_MS = 1_000;
const TRIAL_FALLBACK_TTL_SECONDS = 7_200;

export interface BoatCloudMachineTargetOptions {
  readonly https: CloudMachineHttpsPort;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly idempotencyKey?: () => string;
  readonly readyTimeoutMs?: number;
  readonly resumeTimeoutMs?: number;
  readonly destroyPollTimeoutMs?: number;
  readonly pollIntervalMs?: number;
}

interface ApiAnswer {
  readonly httpStatus: number;
  readonly body: Record<string, unknown> | undefined;
}

export function createBoatCloudMachineTarget(
  options: BoatCloudMachineTargetOptions,
): CloudMachineTarget {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const idempotencyKey =
    options.idempotencyKey ??
    (() => `octant-boat-${now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
  const readyTimeoutMs = options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
  const resumeTimeoutMs = options.resumeTimeoutMs ?? DEFAULT_RESUME_TIMEOUT_MS;
  const destroyPollTimeoutMs = options.destroyPollTimeoutMs ?? DEFAULT_DESTROY_POLL_TIMEOUT_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;

  async function api(input: {
    readonly method: CloudMachineHttpsRequest["method"];
    readonly path: string;
    readonly handle: CloudCredentialHandle;
    readonly body?: Record<string, unknown>;
    readonly headers?: Readonly<Record<string, string>>;
  }): Promise<ApiAnswer> {
    const headers: Record<string, string> = {
      accept: "application/json",
      ...(input.body === undefined ? {} : { "content-type": "application/json" }),
      ...input.headers,
    };
    const result = await options.https.request({
      method: input.method,
      url: `${BOAT_API_BASE}${input.path}`,
      headers,
      ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
      credential: { handle: input.handle, header: "Authorization", scheme: "Bearer" },
      maxResponseBytes: MAX_API_RESPONSE_BYTES,
    });
    if (result.status !== "answered") {
      throw new Error(
        result.status === "refused"
          ? `Boat.dev request refused by host (${result.reason}).`
          : result.status === "cancelled"
            ? "Boat.dev request cancelled."
            : `Boat.dev request failed (${result.reason}).`,
      );
    }
    return { httpStatus: result.httpStatus, body: parseJsonRecord(result.body) };
  }

  async function waitForRunning(
    sandboxId: string,
    handle: CloudCredentialHandle,
    deadline: number,
  ): Promise<
    | { readonly status: "running" }
    | { readonly status: "cancelled"; readonly detail: string }
    | { readonly status: "error"; readonly detail: string }
    | { readonly status: "pending" }
  > {
    for (;;) {
      const answer = await api({
        method: "GET",
        path: `/sandboxes/${encodeURIComponent(sandboxId)}`,
        handle,
      });
      if (answer.httpStatus === 404) {
        return { status: "cancelled", detail: "Boat.dev removed the sandbox before it started." };
      }
      if (answer.httpStatus === 200) {
        const sandbox = sandboxRecord(answer.body);
        const state = stringField(sandbox?.state);
        if (state !== undefined && RUNNING_STATES.has(state)) return { status: "running" };
        if (state === "cancelled") {
          return {
            status: "cancelled",
            detail:
              stringField(sandbox?.error) ??
              "Boat.dev could not assign a machine and cancelled the sandbox.",
          };
        }
        if (state === "error") {
          return {
            status: "error",
            detail: stringField(sandbox?.error) ?? "Boat.dev reported a sandbox error.",
          };
        }
      } else if (answer.httpStatus >= 400 && answer.httpStatus < 500) {
        throw new Error(errorDetail(answer.body) ?? `Boat.dev status ${answer.httpStatus}`);
      }
      const remaining = deadline - now();
      if (remaining <= 0) return { status: "pending" };
      await sleep(Math.min(pollIntervalMs, remaining));
    }
  }

  async function configureSshKey(
    sandboxId: string,
    sshPublicKey: string,
    handle: CloudCredentialHandle,
    deadline: number,
  ): Promise<{
    readonly host: string;
    readonly user: string;
    readonly hostKeys?: ReadonlyArray<string>;
  }> {
    for (;;) {
      const answer = await api({
        method: "POST",
        path: `/sandboxes/${encodeURIComponent(sandboxId)}/sshkey`,
        handle,
        body: { key: sshPublicKey },
      });
      if (answer.httpStatus === 200) {
        const machineIp = stringField(answer.body?.machineIp);
        if (machineIp === undefined || machineIp.trim() === "") {
          throw new Error(
            "Boat.dev did not assign a public IPv4 address (port 22) for SSH access.",
          );
        }
        const sshUser = stringField(answer.body?.sshUser)?.trim() || "user";
        const hostKey = normalizeHostKey(stringField(answer.body?.hostKey));
        return {
          host: machineIp.trim(),
          user: sshUser,
          ...(hostKey === undefined ? {} : { hostKeys: [hostKey] }),
        };
      }
      const code = errorCode(answer.body);
      const retryable =
        (answer.httpStatus === 409 && code !== undefined && TRANSIENT_SSHKEY_CODES.has(code)) ||
        answer.httpStatus === 503;
      const remaining = deadline - now();
      if (!retryable || remaining <= 0) {
        throw new Error(
          errorDetail(answer.body) ??
            `Boat.dev could not configure the SSH key (HTTP ${answer.httpStatus}).`,
        );
      }
      await sleep(Math.min(pollIntervalMs, remaining));
    }
  }

  async function tryAuthorizeSshKey(
    sandboxId: string,
    sshPublicKey: string,
    handle: CloudCredentialHandle,
    deadline: number,
  ): Promise<"configured" | "pending"> {
    for (;;) {
      const answer = await api({
        method: "POST",
        path: `/sandboxes/${encodeURIComponent(sandboxId)}/sshkey`,
        handle,
        body: { key: sshPublicKey },
      });
      if (answer.httpStatus === 200) return "configured";
      const code = errorCode(answer.body);
      const retryable =
        (answer.httpStatus === 409 && code !== undefined && TRANSIENT_SSHKEY_CODES.has(code)) ||
        answer.httpStatus === 503;
      if (!retryable) {
        throw new Error(
          errorDetail(answer.body) ??
            `Boat.dev could not configure the SSH key (HTTP ${answer.httpStatus}).`,
        );
      }
      const remaining = deadline - now();
      if (remaining <= 0) return "pending";
      await sleep(Math.min(pollIntervalMs, remaining));
    }
  }

  return {
    kind: CLOUD_MACHINE_TARGET_CONTRIBUTION_KIND,
    hosts: BOAT_CLOUD_MACHINE_HOSTS,

    create: async ({
      name,
      recipe,
      credential,
      sshPublicKey,
    }): Promise<CloudMachineCreateResult> => {
      const validated = validateRecipe(recipe);
      if (validated.status === "refused") return validated;
      if (sshPublicKey === undefined || sshPublicKey.trim() === "") {
        return {
          status: "refused",
          reason: "recipe-refused",
          detail:
            "Boat.dev requires an Octant SSH key from the credential broker to configure SSH access.",
        };
      }

      const payloadBase: Record<string, unknown> = {
        name: name.slice(0, 120),
        type: validated.size,
        snapshots: true,
        labels: { octantCloudMachine: "true" },
        ...(validated.fromSnapshot === undefined ? {} : { from: validated.fromSnapshot }),
        ...(recipe.setupScript === undefined ? {} : { setupScript: recipe.setupScript }),
      };

      const sendCreate = async (ttlSeconds: number | null) =>
        api({
          method: "POST",
          path: "/sandboxes",
          handle: credential,
          headers: { "Idempotency-Key": idempotencyKey() },
          body: { ...payloadBase, ttlSeconds },
        });

      let answer = await sendCreate(null);
      if (answer.httpStatus === 400 && errorCode(answer.body) === "trial_auto_stop_required") {
        answer = await sendCreate(TRIAL_FALLBACK_TTL_SECONDS);
      }

      if (answer.httpStatus !== 200 && answer.httpStatus !== 202) {
        const mapped = mapCreateRefusal(answer);
        if (mapped !== undefined) return mapped;
        throw new Error(
          errorDetail(answer.body) ?? `Boat.dev returned HTTP ${answer.httpStatus} on create.`,
        );
      }

      const sandbox = sandboxRecord(answer.body);
      const sandboxId = stringField(sandbox?.id);
      if (sandboxId === undefined) {
        throw new Error("Boat.dev create response did not include a sandbox id.");
      }

      const deadline = now() + readyTimeoutMs;
      const initialState = stringField(sandbox?.state);
      if (initialState === undefined || !RUNNING_STATES.has(initialState)) {
        const waited = await waitForRunning(sandboxId, credential, deadline);
        if (waited.status === "cancelled") {
          return { status: "refused", reason: "quota-exceeded", detail: waited.detail };
        }
        if (waited.status === "error") {
          throw new Error(waited.detail);
        }
        if (waited.status === "pending") {
          throw new Error("Timed out waiting for the Boat.dev machine to become ready.");
        }
      }

      const endpoint = await configureSshKey(sandboxId, sshPublicKey, credential, deadline);
      return {
        status: "created",
        machine: {
          providerMachineId: sandboxId,
          state: "running",
          endpoint,
        },
      };
    },

    describe: async ({
      providerMachineId,
      credential,
      sshPublicKey,
    }): Promise<CloudMachineActResult> => {
      const answer = await api({
        method: "GET",
        path: `/sandboxes/${encodeURIComponent(providerMachineId)}`,
        handle: credential,
      });
      if (answer.httpStatus === 404) return { status: "missing" };
      if (answer.httpStatus === 200) {
        const sandbox = sandboxRecord(answer.body);
        const rawState = stringField(sandbox?.state);
        if (rawState === "cancelled") return { status: "missing" };
        let state = mapBoatState(rawState);
        // Complete any deferred SSH key installation after an asynchronous
        // resume (including across a host restart) before reporting running.
        if (state === "running" && sshPublicKey !== undefined && sshPublicKey.trim() !== "") {
          const sshReady = await tryAuthorizeSshKey(
            providerMachineId,
            sshPublicKey,
            credential,
            now(),
          );
          if (sshReady === "pending") state = "resuming";
        }
        return {
          status: "accepted",
          machine: {
            providerMachineId,
            state,
          },
        };
      }
      const refused = mapActRefusal(answer);
      if (refused !== undefined) return refused;
      throw new Error(
        errorDetail(answer.body) ?? `Boat.dev returned HTTP ${answer.httpStatus} on describe.`,
      );
    },

    suspend: async ({ providerMachineId, credential }): Promise<CloudMachineActResult> => {
      const answer = await api({
        method: "POST",
        path: `/sandboxes/${encodeURIComponent(providerMachineId)}/stop`,
        handle: credential,
        body: {},
      });
      if (answer.httpStatus === 404) return { status: "missing" };
      if (answer.httpStatus === 200 || answer.httpStatus === 202) {
        const sandbox = sandboxRecord(answer.body);
        const rawState = stringField(sandbox?.state) ?? stringField(answer.body?.status);
        const state: CloudMachineState = rawState === "archived" ? "suspended" : "suspending";
        return { status: "accepted", machine: { providerMachineId, state } };
      }
      const refused = mapActRefusal(answer);
      if (refused !== undefined) return refused;
      throw new Error(
        errorDetail(answer.body) ?? `Boat.dev returned HTTP ${answer.httpStatus} on suspend.`,
      );
    },

    resume: async (input: CloudMachineActInput): Promise<CloudMachineActResult> => {
      const { providerMachineId, credential, sshPublicKey } = input;
      const answer = await api({
        method: "POST",
        path: `/sandboxes/${encodeURIComponent(providerMachineId)}/resume`,
        handle: credential,
        body: {},
      });
      if (answer.httpStatus === 404) return { status: "missing" };
      if (answer.httpStatus !== 200 && answer.httpStatus !== 202) {
        const refused = mapActRefusal(answer);
        if (refused !== undefined) return refused;
        throw new Error(
          errorDetail(answer.body) ?? `Boat.dev returned HTTP ${answer.httpStatus} on resume.`,
        );
      }

      if (sshPublicKey !== undefined && sshPublicKey.trim() !== "") {
        const deadline = now() + resumeTimeoutMs;
        const waited = await waitForRunning(providerMachineId, credential, deadline);
        if (waited.status === "running") {
          const sshReady = await tryAuthorizeSshKey(
            providerMachineId,
            sshPublicKey,
            credential,
            deadline,
          );
          return {
            status: "accepted",
            machine: {
              providerMachineId,
              state: sshReady === "configured" ? "running" : "resuming",
            },
          };
        }
        if (waited.status === "cancelled") return { status: "missing" };
        if (waited.status === "error") throw new Error(waited.detail);
        return {
          status: "accepted",
          machine: { providerMachineId, state: "resuming" },
        };
      }

      const sandbox = sandboxRecord(answer.body);
      const rawState = stringField(sandbox?.state) ?? stringField(answer.body?.status);
      const state: CloudMachineState =
        rawState !== undefined && RUNNING_STATES.has(rawState) ? "running" : "resuming";
      return { status: "accepted", machine: { providerMachineId, state } };
    },

    destroy: async ({ providerMachineId, credential }): Promise<CloudMachineActResult> => {
      const answer = await api({
        method: "DELETE",
        path: `/sandboxes/${encodeURIComponent(providerMachineId)}`,
        handle: credential,
        headers: { "X-Ascii-Confirm-Delete": providerMachineId },
      });
      if (answer.httpStatus === 404) return { status: "missing" };
      if (answer.httpStatus === 200) {
        return {
          status: "accepted",
          machine: { providerMachineId, state: "destroyed" },
        };
      }
      if (answer.httpStatus === 202) {
        const operation = asRecord(answer.body?.operation);
        const operationId = stringField(operation?.id);
        const deadline = now() + destroyPollTimeoutMs;
        while (operationId !== undefined && now() < deadline) {
          const check = await api({
            method: "GET",
            path: `/deletion-operations/${encodeURIComponent(operationId)}`,
            handle: credential,
          });
          if (check.httpStatus === 200) {
            const opRecord = asRecord(check.body?.operation) ?? check.body;
            const status = stringField(opRecord?.status);
            if (status === "completed") {
              return { status: "missing" };
            }
            if (status === "failed") {
              throw new Error(
                stringField(opRecord?.error) ?? "Boat.dev deletion operation failed.",
              );
            }
          }
          const remaining = deadline - now();
          if (remaining <= 0) break;
          await sleep(Math.min(pollIntervalMs, remaining));
        }
        return {
          status: "accepted",
          machine: { providerMachineId, state: "destroying" },
        };
      }
      const refused = mapActRefusal(answer);
      if (refused !== undefined) return refused;
      throw new Error(
        errorDetail(answer.body) ?? `Boat.dev returned HTTP ${answer.httpStatus} on destroy.`,
      );
    },
  };
}

function validateRecipe(
  recipe: CloudMachineRecipe,
):
  | { readonly status: "valid"; readonly size: string; readonly fromSnapshot?: string }
  | { readonly status: "refused"; readonly reason: "recipe-refused"; readonly detail: string } {
  const size = recipe.size.trim().toLowerCase();
  if (!VALID_SIZES.has(size)) {
    return {
      status: "refused",
      reason: "recipe-refused",
      detail: "Boat.dev supports machine sizes small, default, large, and xlarge.",
    };
  }
  const region = recipe.region.trim().toLowerCase();
  if (!VALID_REGIONS.has(region)) {
    return {
      status: "refused",
      reason: "recipe-refused",
      detail: "Boat.dev places machines automatically; use auto or default as the region.",
    };
  }
  const rawImage = recipe.image.trim();
  const normalizedImage = rawImage.toLowerCase();
  if (STOCK_IMAGES.has(normalizedImage)) {
    return { status: "valid", size };
  }
  if (rawImage.startsWith("snapshot:")) {
    const snapshot = rawImage.slice("snapshot:".length).trim();
    if (snapshot.length > 0) return { status: "valid", size, fromSnapshot: snapshot };
  }
  if (rawImage.startsWith("bsh_") && rawImage.length > 4) {
    return { status: "valid", size, fromSnapshot: rawImage };
  }
  return {
    status: "refused",
    reason: "recipe-refused",
    detail:
      "Use ubuntu-24.04 (or default) for a fresh Boat.dev computer, or snapshot:<name> / bsh_... for a saved snapshot.",
  };
}

function mapBoatState(raw: string | undefined): CloudMachineState {
  if (raw === undefined) return "unknown";
  if (RUNNING_STATES.has(raw)) return "running";
  if (PROVISIONING_STATES.has(raw)) return "provisioning";
  if (raw === "archiving") return "suspending";
  if (raw === "archived") return "suspended";
  return "unknown";
}

function mapCreateRefusal(answer: ApiAnswer):
  | {
      readonly status: "refused";
      readonly reason: CloudMachineTargetRefusal;
      readonly detail: string;
    }
  | undefined {
  const code = errorCode(answer.body);
  const detail = errorDetail(answer.body);
  if (answer.httpStatus === 401) {
    return {
      status: "refused",
      reason: "credential-refused",
      detail: detail ?? "Boat.dev rejected this API key.",
    };
  }
  if (answer.httpStatus === 402) {
    return {
      status: "refused",
      reason: "quota-exceeded",
      detail: detail ?? "Boat.dev requires an active plan or billing credit.",
    };
  }
  if (answer.httpStatus === 403) {
    if (code === "machine_class_plan_required") {
      return {
        status: "refused",
        reason: "recipe-refused",
        detail: detail ?? "This Boat.dev machine size requires a higher plan.",
      };
    }
    return {
      status: "refused",
      reason: "credential-refused",
      detail: detail ?? "Boat.dev refused this API key for creating a machine.",
    };
  }
  if (answer.httpStatus === 400 || answer.httpStatus === 404) {
    return {
      status: "refused",
      reason: "recipe-refused",
      detail: detail ?? `Boat.dev rejected the machine recipe (HTTP ${answer.httpStatus}).`,
    };
  }
  if (answer.httpStatus === 429 || (answer.httpStatus === 503 && code === "no_ready_machine")) {
    return {
      status: "refused",
      reason: "quota-exceeded",
      detail: detail ?? "Boat.dev has no available capacity for this machine right now.",
    };
  }
  if (answer.httpStatus === 409) {
    return {
      status: "refused",
      reason: "quota-exceeded",
      detail:
        detail ?? "Boat.dev could not create the machine because of an account limit or conflict.",
    };
  }
  return undefined;
}

function mapActRefusal(answer: ApiAnswer):
  | {
      readonly status: "refused";
      readonly reason: CloudMachineTargetRefusal;
      readonly detail: string;
    }
  | undefined {
  const code = errorCode(answer.body);
  const detail = errorDetail(answer.body);
  if (answer.httpStatus === 401 || answer.httpStatus === 403) {
    if (code === "machine_class_plan_required") {
      return {
        status: "refused",
        reason: "recipe-refused",
        detail: detail ?? "This Boat.dev machine size requires a higher plan.",
      };
    }
    return {
      status: "refused",
      reason: "credential-refused",
      detail: detail ?? "Boat.dev rejected this API key.",
    };
  }
  if (
    answer.httpStatus === 402 ||
    answer.httpStatus === 429 ||
    (answer.httpStatus === 503 && code === "no_ready_machine")
  ) {
    return {
      status: "refused",
      reason: "quota-exceeded",
      detail: detail ?? "Boat.dev could not start the machine because of a plan or capacity limit.",
    };
  }
  if (answer.httpStatus === 409) {
    return {
      status: "refused",
      reason: "wrong-state",
      detail: detail ?? "The Boat.dev machine is not in a state that accepts this action.",
    };
  }
  return undefined;
}

function normalizeHostKey(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const match = SSH_HOST_KEY_PREFIX.exec(raw.trim());
  if (match === null) return undefined;
  return `${match[1]} ${match[2]}`;
}

function parseJsonRecord(bytes: Uint8Array): Record<string, unknown> | undefined {
  if (bytes.byteLength === 0) return undefined;
  try {
    return asRecord(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return undefined;
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function sandboxRecord(
  body: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  return asRecord(body?.sandbox) ?? body;
}

function stringField(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function errorCode(body: Record<string, unknown> | undefined): string | undefined {
  return stringField(body?.code) ?? stringField(asRecord(body?.error)?.code);
}

function errorDetail(body: Record<string, unknown> | undefined): string | undefined {
  const message = stringField(body?.message) ?? stringField(asRecord(body?.error)?.message);
  if (message === undefined) return undefined;
  const trimmed = message.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
