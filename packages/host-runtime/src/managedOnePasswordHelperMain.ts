import { createInterface } from "node:readline";
import {
  isAllowedOnePasswordApiUrl,
  isManagedOnePasswordFieldId,
  isManagedOnePasswordId,
  MANAGED_ONEPASSWORD_MAX_HTTP_RESPONSE_BYTES,
  MANAGED_ONEPASSWORD_MAX_IPC_LINE_BYTES,
  MANAGED_ONEPASSWORD_MAX_ITEMS,
  MANAGED_ONEPASSWORD_MAX_VALUE_BYTES,
  normalizeManagedItemTitle,
  type ManagedHelperErrorCode,
  type ManagedHelperRequest,
  type ManagedHelperResponse,
  type ManagedHelperVaultDetail,
  type ManagedHelperVaultOverview,
} from "./managedOnePasswordProtocol";

type OnePasswordSdkClient = Awaited<ReturnType<(typeof import("@1password/sdk"))["createClient"]>>;

export class ManagedOnePasswordRateLimitedError extends Error {
  constructor() {
    super("1Password rate limited the request.");
    this.name = "ManagedOnePasswordRateLimitedError";
  }
}

export class ManagedOnePasswordDestinationRefusedError extends Error {
  constructor() {
    super("Disallowed destination for managed 1Password request.");
    this.name = "ManagedOnePasswordDestinationRefusedError";
  }
}

export interface BoundedOnePasswordFetchOptions {
  readonly maxResponseBytes?: number;
  readonly onRateLimited?: () => void;
  readonly onHttpStatus?: (status: number) => void;
  readonly onNetworkError?: () => void;
}

export interface ManagedOnePasswordFetchTelemetry {
  readonly sawRateLimit: boolean;
  readonly sawAuthFailureStatus: boolean;
  readonly sawNotFoundStatus: boolean;
  readonly sawServerOrNetworkFailure: boolean;
}

const NULL_BODY_STATUSES = new Set([204, 205, 304]);

/**
 * Wraps `fetch` for the `@1password/sdk` WASM client:
 * - enforces HTTPS on `*.1password.{com,eu,ca}` only
 * - refuses HTTP redirects (`redirect: "error"`)
 * - caps response payload size
 * - reports HTTP 429 as rate-limited with zero retries
 * - preserves `response.url` on the reconstructed `Response` (required by the
 *   SDK's WASM `reqwest` client, which parses `response.url` and fails when
 *   empty)
 */
export function createBoundedOnePasswordFetch(
  baseFetch: typeof globalThis.fetch,
  options: BoundedOnePasswordFetchOptions = {},
): typeof globalThis.fetch {
  const maxBytes = options.maxResponseBytes ?? MANAGED_ONEPASSWORD_MAX_HTTP_RESPONSE_BYTES;
  const wrapped = async (
    input: Parameters<typeof globalThis.fetch>[0],
    init?: Parameters<typeof globalThis.fetch>[1],
  ): Promise<Response> => {
    const requestUrl =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!isAllowedOnePasswordApiUrl(requestUrl)) {
      throw new ManagedOnePasswordDestinationRefusedError();
    }
    let response: Response;
    try {
      response = await baseFetch(input, { ...init, redirect: "error" });
    } catch (error) {
      options.onNetworkError?.();
      throw error;
    }
    options.onHttpStatus?.(response.status);
    if (response.status === 429) {
      await response.body?.cancel().catch(() => undefined);
      options.onRateLimited?.();
      throw new ManagedOnePasswordRateLimitedError();
    }
    const finalUrl = response.url || requestUrl;
    if (!isAllowedOnePasswordApiUrl(finalUrl)) {
      await response.body?.cancel().catch(() => undefined);
      throw new ManagedOnePasswordDestinationRefusedError();
    }
    const isNullBody = NULL_BODY_STATUSES.has(response.status);
    if (isNullBody) {
      await response.body?.cancel().catch(() => undefined);
    }
    const body = isNullBody ? null : await readBoundedBytes(response, maxBytes);
    const reconstructed = new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
    // WASM reqwest parses `response.url`; a freshly constructed Response has ""
    // unless `url` is explicitly defined.
    Object.defineProperty(reconstructed, "url", {
      value: finalUrl,
      enumerable: true,
    });
    return reconstructed;
  };
  return wrapped as typeof globalThis.fetch;
}

async function readBoundedBytes(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const declared = response.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared) && BigInt(declared) > BigInt(maxBytes)) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("Response exceeded the managed 1Password byte limit.");
  }
  const reader = response.body?.getReader();
  if (reader === undefined) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) {
      throw new Error("Response exceeded the managed 1Password byte limit.");
    }
    return new Uint8Array(buffer);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error("Response exceeded the managed 1Password byte limit.");
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  const output = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

/**
 * Classifies `@1password/sdk` errors using the actual HTTP/network observations
 * captured by `createBoundedOnePasswordFetch` first so offline or 5xx errors
 * prefixed with "authentication error:" by the SDK never masquerade as an
 * invalid token.
 */
export function classifyManagedOnePasswordSdkError(
  error: unknown,
  telemetry: ManagedOnePasswordFetchTelemetry,
): ManagedHelperErrorCode {
  if (telemetry.sawRateLimit || error instanceof ManagedOnePasswordRateLimitedError) {
    return "rate-limited";
  }
  if (telemetry.sawAuthFailureStatus) {
    return "invalid-token";
  }
  if (telemetry.sawServerOrNetworkFailure) {
    return "unavailable";
  }
  if (telemetry.sawNotFoundStatus) {
    return "missing";
  }
  const message =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === "string"
        ? error
        : "";
  if (/\b429\b|rate[- ]?limit|too many requests/i.test(message)) {
    return "rate-limited";
  }
  if (
    /invalid.*token|malformed.*token|token.*(?:invalid|malformed|format|decode)|invalid.*service account|unauthorized|\b401\b|forbidden|\b403\b|revoked/i.test(
      message,
    )
  ) {
    return "invalid-token";
  }
  if (/not found|\b404\b|isn't an item|isn't a vault|does not exist/i.test(message)) {
    return "missing";
  }
  return "unavailable";
}

function writeResponse(response: ManagedHelperResponse): void {
  process.stdout.write(`${JSON.stringify(response)}\n`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseRequest(line: string): ManagedHelperRequest | undefined {
  if (Buffer.byteLength(line, "utf8") > MANAGED_ONEPASSWORD_MAX_IPC_LINE_BYTES) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed) || typeof parsed["id"] !== "string" || typeof parsed["op"] !== "string") {
    return undefined;
  }
  const id = parsed["id"];
  const op = parsed["op"];
  if (op === "init") {
    return typeof parsed["token"] === "string" ? { id, op, token: parsed["token"] } : undefined;
  }
  if (op === "inspect-vaults" || op === "close") {
    return { id, op };
  }
  if (op === "list-items") {
    return typeof parsed["vaultId"] === "string" && isManagedOnePasswordId(parsed["vaultId"])
      ? { id, op, vaultId: parsed["vaultId"] }
      : undefined;
  }
  if (op === "read-field") {
    const vaultId = parsed["vaultId"];
    const itemId = parsed["itemId"];
    const fieldId = parsed["fieldId"];
    const otp = parsed["otp"];
    if (
      typeof vaultId === "string" &&
      isManagedOnePasswordId(vaultId) &&
      typeof itemId === "string" &&
      isManagedOnePasswordId(itemId) &&
      typeof fieldId === "string" &&
      isManagedOnePasswordFieldId(fieldId) &&
      (otp === undefined || typeof otp === "boolean")
    ) {
      return { id, op, vaultId, itemId, fieldId, ...(otp === undefined ? {} : { otp }) };
    }
    return undefined;
  }
  return undefined;
}

/**
 * Entry point for the isolated read-only 1Password helper process.
 * Reads NDJSON commands on stdin and emits NDJSON responses on stdout.
 * Exposes zero write/create/update/delete/share operations.
 */
export async function runManagedOnePasswordHelperMain(): Promise<void> {
  const telemetry = {
    sawRateLimit: false,
    sawAuthFailureStatus: false,
    sawNotFoundStatus: false,
    sawServerOrNetworkFailure: false,
  };
  const resetTelemetry = () => {
    telemetry.sawRateLimit = false;
    telemetry.sawAuthFailureStatus = false;
    telemetry.sawNotFoundStatus = false;
    telemetry.sawServerOrNetworkFailure = false;
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = createBoundedOnePasswordFetch(originalFetch, {
    onRateLimited: () => {
      telemetry.sawRateLimit = true;
    },
    onNetworkError: () => {
      telemetry.sawServerOrNetworkFailure = true;
    },
    onHttpStatus: (status) => {
      if (status === 429) telemetry.sawRateLimit = true;
      else if (status === 401 || status === 403) telemetry.sawAuthFailureStatus = true;
      else if (status === 404) telemetry.sawNotFoundStatus = true;
      else if (status >= 500) telemetry.sawServerOrNetworkFailure = true;
    },
  });

  const { createClient } = await import("@1password/sdk");

  let client: OnePasswordSdkClient | undefined;
  let queue: Promise<void> = Promise.resolve();
  let closing = false;

  const handle = async (request: ManagedHelperRequest): Promise<void> => {
    resetTelemetry();
    try {
      if (request.op === "close") {
        closing = true;
        client = undefined;
        writeResponse({ id: request.id, ok: true, op: "close" });
        process.exit(0);
      }
      if (request.op === "init") {
        if (client !== undefined) {
          writeResponse({ id: request.id, ok: false, error: "unavailable" });
          return;
        }
        client = await createClient({
          auth: request.token,
          integrationName: "Octant",
          integrationVersion: "1.0.0",
        });
        writeResponse({ id: request.id, ok: true, op: "init" });
        return;
      }
      if (client === undefined) {
        writeResponse({ id: request.id, ok: false, error: "unavailable" });
        return;
      }
      if (request.op === "inspect-vaults") {
        const rawVaults = await client.vaults.list();
        const vaults: ManagedHelperVaultOverview[] = rawVaults.map((vault) => ({
          id: vault.id,
          title: vault.title,
          vaultType: String(vault.vaultType),
          activeItemCount: vault.activeItemCount,
        }));
        let detail: ManagedHelperVaultDetail | undefined;
        if (vaults.length === 1 && vaults[0]?.vaultType === "userCreated") {
          const single = await client.vaults.get(vaults[0].id, { accessors: true });
          detail = {
            id: single.id,
            title: single.title,
            vaultType: String(single.vaultType),
            activeItemCount: single.activeItemCount,
            ...(single.access === undefined
              ? {}
              : {
                  access: single.access.map((entry) => ({
                    accessorType: String(entry.accessorType),
                    permissions: entry.permissions,
                  })),
                }),
          };
        }
        writeResponse({
          id: request.id,
          ok: true,
          op: "inspect-vaults",
          inspection: detail === undefined ? { vaults } : { vaults, detail },
        });
        return;
      }
      if (request.op === "list-items") {
        const rawItems = await client.items.list(request.vaultId);
        const truncated = rawItems.length > MANAGED_ONEPASSWORD_MAX_ITEMS;
        const items = rawItems.slice(0, MANAGED_ONEPASSWORD_MAX_ITEMS).map((item) => ({
          id: item.id,
          title: normalizeManagedItemTitle(item.title, item.id),
        }));
        writeResponse({ id: request.id, ok: true, op: "list-items", items, truncated });
        return;
      }
      if (request.op === "read-field") {
        const item = await client.items.get(request.vaultId, request.itemId);
        const field = item.fields.find((candidate) => candidate.id === request.fieldId);
        if (field === undefined) {
          writeResponse({ id: request.id, ok: false, error: "missing" });
          return;
        }
        const value =
          request.otp === true
            ? ((field.details?.type === "Otp" ? field.details.content?.code : undefined) ?? "")
            : field.fieldType === "Totp"
              ? ((field.details?.type === "Otp" ? field.details.content?.code : undefined) ?? "")
              : field.value;
        if (
          typeof value !== "string" ||
          value.length === 0 ||
          Buffer.byteLength(value, "utf8") > MANAGED_ONEPASSWORD_MAX_VALUE_BYTES
        ) {
          writeResponse({ id: request.id, ok: false, error: "missing" });
          return;
        }
        writeResponse({ id: request.id, ok: true, op: "read-field", value });
        return;
      }
    } catch (error) {
      writeResponse({
        id: request.id,
        ok: false,
        error: classifyManagedOnePasswordSdkError(error, telemetry),
      });
    }
  };

  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.on("line", (line) => {
    if (closing || line.trim().length === 0) return;
    const request = parseRequest(line);
    if (request === undefined) {
      process.exit(1);
    }
    queue = queue.then(() => handle(request));
  });
  lines.on("close", () => {
    void queue.finally(() => {
      if (!closing) process.exit(0);
    });
  });
}

if (
  typeof process !== "undefined" &&
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith("managedOnePasswordHelperMain.ts") ||
    process.argv[1].endsWith("managedOnePasswordHelperMain.mjs"))
) {
  void runManagedOnePasswordHelperMain().catch(() => {
    process.exit(1);
  });
}
