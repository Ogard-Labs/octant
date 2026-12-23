import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  createExpoSecureDeviceKeyStore,
  type ExpoSecureStringStorage,
} from "@octant/client-runtime/expo-secure-device-key-store";
import {
  createHostUpdateClient,
  HostUpdateClientError,
} from "@octant/client-runtime/host-update-client";
import { createListenerFetch } from "@octant/client-runtime/remote-listener-tls-node";
import type { RemoteDeviceKeyStore } from "@octant/client-runtime/remote-pairing-client";
import {
  createRemoteSessionBridge,
  type RemoteSessionBridge,
  type RemoteSessionBridgeState,
} from "@octant/client-runtime/remote-session-bridge";
import { decodeHostAnswer } from "@octant/contracts";
import {
  HostControlStatus,
  HostLifecycleOutcome,
  type HostLifecycleRequest,
} from "@octant/contracts/host-control";
import type { PairedHostDescriptor, RemoteHostClientPort } from "./remoteHostCommand";

const execFileAsync = promisify(execFile);
const CLI_KEYRING_SERVICE = "octant.cli-remote-device-keys.v1";
const KEYRING_TIMEOUT_MS = 10_000;
const SESSION_TIMEOUT_MS = 20_000;

/**
 * OS-keyring string store for paired CLI remote device keys. Private keys never
 * fall back to plaintext files on disk: when the platform keyring is absent or
 * locked, reads return null / writes fail closed and remote commands exit 4.
 */
export function createCliKeyringStringStorage(
  platform: NodeJS.Platform = process.platform,
): ExpoSecureStringStorage {
  if (platform === "linux") {
    return {
      async getItem(key) {
        try {
          const { stdout } = await execFileAsync(
            "/usr/bin/secret-tool",
            ["lookup", "service", CLI_KEYRING_SERVICE, "account", key],
            { timeout: KEYRING_TIMEOUT_MS, encoding: "utf8" },
          );
          const trimmed = stdout.replace(/\r?\n$/, "");
          return trimmed.length === 0 ? null : trimmed;
        } catch (error) {
          if (isMissingSecretToolItem(error)) return null;
          throw new HostUpdateClientError(
            "Linux Secret Service is unavailable or locked. Unlock your keyring to authenticate remote CLI commands.",
            401,
          );
        }
      },
      async setItem(key, value) {
        await writeViaSecretTool(key, value);
      },
      async deleteItem(key) {
        await execFileAsync(
          "/usr/bin/secret-tool",
          ["clear", "service", CLI_KEYRING_SERVICE, "account", key],
          { timeout: KEYRING_TIMEOUT_MS },
        ).catch(() => undefined);
      },
    };
  }
  if (platform === "darwin") {
    return {
      async getItem(key) {
        try {
          const { stdout } = await execFileAsync(
            "/usr/bin/security",
            ["find-generic-password", "-s", CLI_KEYRING_SERVICE, "-a", key, "-w"],
            { timeout: KEYRING_TIMEOUT_MS, encoding: "utf8" },
          );
          const trimmed = stdout.replace(/\r?\n$/, "");
          return trimmed.length === 0 ? null : trimmed;
        } catch (error) {
          const code = (error as { readonly code?: unknown }).code;
          if (code === 44) return null;
          throw new HostUpdateClientError(
            "macOS Keychain is unavailable or locked. Unlock your login keychain to authenticate remote CLI commands.",
            401,
          );
        }
      },
      async setItem(key, value) {
        await execFileAsync(
          "/usr/bin/security",
          ["add-generic-password", "-U", "-s", CLI_KEYRING_SERVICE, "-a", key, "-w", value],
          { timeout: KEYRING_TIMEOUT_MS },
        );
      },
      async deleteItem(key) {
        await execFileAsync(
          "/usr/bin/security",
          ["delete-generic-password", "-s", CLI_KEYRING_SERVICE, "-a", key],
          { timeout: KEYRING_TIMEOUT_MS },
        ).catch(() => undefined);
      },
    };
  }
  return {
    async getItem() {
      throw new HostUpdateClientError(
        "No supported OS keyring is configured on this platform for paired CLI device keys.",
        401,
      );
    },
    async setItem() {
      throw new HostUpdateClientError(
        "No supported OS keyring is configured on this platform for paired CLI device keys.",
        401,
      );
    },
    async deleteItem() {
      // Nothing stored.
    },
  };
}

function isMissingSecretToolItem(error: unknown): boolean {
  const err = error as { readonly code?: unknown; readonly stderr?: unknown };
  if (err.code === "ENOENT") return false;
  const stderr = typeof err.stderr === "string" ? err.stderr.toLowerCase() : "";
  return err.code === 1 && !stderr.includes("locked") && !stderr.includes("cannot autolaunch");
}

function writeViaSecretTool(key: string, value: string): Promise<void> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = execFile(
      "/usr/bin/secret-tool",
      [
        "store",
        "--label=Octant CLI remote device keys",
        "service",
        CLI_KEYRING_SERVICE,
        "account",
        key,
      ],
      { timeout: KEYRING_TIMEOUT_MS },
      (error) => {
        if (error !== null) {
          rejectPromise(
            new HostUpdateClientError(
              "Could not store paired CLI device key in Linux Secret Service.",
              401,
            ),
          );
          return;
        }
        resolvePromise();
      },
    );
    child.stdin?.end(value);
  });
}

export function createCliRemoteDeviceKeyStore(
  storage: ExpoSecureStringStorage = createCliKeyringStringStorage(),
): RemoteDeviceKeyStore {
  return createExpoSecureDeviceKeyStore({ storage });
}

export interface OpenAuthenticatedRemoteHostPortOptions {
  readonly host: PairedHostDescriptor;
  readonly deviceKeyStore?: RemoteDeviceKeyStore;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly timeoutMs?: number;
}

/**
 * Establishes a real authenticated paired-device session against `host` using
 * TLS certificate pinning, `createRemoteSessionBridge`, and per-request
 * authenticated fetches (session cookie + ECDSA device proof).
 * Fails closed with HTTP 401 (`HostUpdateClientError`) when no paired device
 * key exists or authentication fails; never sends an unauthenticated request.
 */
export async function openAuthenticatedRemoteHostPort(
  options: OpenAuthenticatedRemoteHostPortOptions,
): Promise<RemoteHostClientPort> {
  const { host } = options;
  const origin = new URL(host.origin).origin;
  const deviceKeyStore = options.deviceKeyStore ?? createCliRemoteDeviceKeyStore();
  let fetchPort: typeof globalThis.fetch;
  if (options.fetchImpl !== undefined) {
    fetchPort = options.fetchImpl;
  } else {
    const listenerFetch = createListenerFetch({
      origin,
      keepAlive: false,
      trust: {
        current: host.pin === undefined ? { kind: "platform" } : { kind: "pinned", pin: host.pin },
      },
    });
    fetchPort = Object.assign(
      (input: string | URL | Request, init?: RequestInit) =>
        listenerFetch(typeof input === "string" || input instanceof URL ? input : input.url, init),
      { preconnect: globalThis.fetch.preconnect },
    );
  }

  const bridge = createRemoteSessionBridge({
    fetch: fetchPort,
    deviceKeyStore,
    requestTimeoutMs: options.timeoutMs ?? SESSION_TIMEOUT_MS,
  });

  const terminal = await waitForBridgeSession(
    bridge,
    origin,
    options.timeoutMs ?? SESSION_TIMEOUT_MS,
  );
  if (terminal.kind === "ready") {
    // A saved origin can have a perfectly valid pairing for a different host.
    if (terminal.hostId !== host.hostId || bridge.connection()?.session()?.hostId !== host.hostId) {
      bridge.disconnect();
      throw new HostUpdateClientError(
        "The paired host identity does not match the selected ID.",
        401,
      );
    }
    const productFetch = createCliBridgeFetch(bridge);
    return {
      updateClient: createHostUpdateClient({
        baseUrl: "http://127.0.0.1",
        fetch: productFetch,
        bridge,
        windowCapability: "",
      }),
      async restartAvailability() {
        const response = await productFetch(new URL("/api/host-control/status", origin), {
          method: "GET",
          signal: AbortSignal.timeout(options.timeoutMs ?? SESSION_TIMEOUT_MS),
        });
        if (!response.ok) {
          throw new HostUpdateClientError("Could not check restart support.", response.status);
        }
        const status = decodeHostAnswer(HostControlStatus)(await response.json());
        // Older foreground hosts suggest a service command that can leave them stopped.
        if (status.identity.serviceMode !== "service") {
          return {
            kind: "unavailable",
            reason:
              status.identity.serviceMode === "foreground"
                ? "This is a foreground host. Relaunch `octant server run` in its terminal."
                : "Restart Octant directly on the computer running it.",
          };
        }
        return status.lifecycle.restart;
      },
      async restart() {
        // Keep HTTP status for the CLI's authorization and older-host exit codes.
        const response = await productFetch(new URL("/api/host-control/lifecycle", origin), {
          method: "POST",
          headers: { "content-type": "application/json" },
          // A legacy service may stop permanently on an unguarded restart.
          body: JSON.stringify({
            action: "restart",
            requireSupervisedRestart: true,
          } satisfies HostLifecycleRequest),
          signal: AbortSignal.timeout(options.timeoutMs ?? SESSION_TIMEOUT_MS),
        });
        if (response.status === 400) {
          return {
            ok: false,
            message:
              "Supervised restart is unavailable. For a managed service, run `octant server restart` directly on that computer.",
          };
        }
        if (!response.ok) {
          throw new HostUpdateClientError("The host refused the restart request.", response.status);
        }
        const outcome = decodeHostAnswer(HostLifecycleOutcome)(await response.json());
        if (outcome.action !== "restart") {
          return {
            ok: false,
            message: "Restart acceptance is unknown. Check `octant host status` before retrying.",
          };
        }
        return outcome.kind === "accepted"
          ? { ok: true, message: outcome.message }
          : { ok: false, message: outcome.guidance };
      },
      close: () => bridge.disconnect(),
    };
  }
  bridge.disconnect();
  if (terminal.kind === "idle") {
    throw new HostUpdateClientError(
      `No paired CLI device key is stored for ${origin}. Pair this terminal with the host before managing it remotely.`,
      401,
    );
  }
  if (terminal.kind === "unauthorized") {
    throw new HostUpdateClientError(terminal.reason, 401);
  }
  if (terminal.kind === "incompatible") {
    throw new HostUpdateClientError(terminal.reason, 409);
  }
  throw new HostUpdateClientError(
    terminal.kind === "unavailable" ? terminal.reason : "Could not connect to the remote host.",
    503,
  );
}

function createCliBridgeFetch(bridge: RemoteSessionBridge): typeof globalThis.fetch {
  const impl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : undefined;
    const url = new URL(request?.url ?? (input instanceof URL ? input.href : String(input)));
    if (!url.pathname.startsWith("/api/")) {
      throw new HostUpdateClientError("Remote requests must target the paired host API.", 400);
    }
    const connection = bridge.connection();
    if (connection === undefined || connection.session() === undefined)
      return new Response(null, { status: 401 });
    const headers = new Headers(init?.headers ?? request?.headers);
    headers.delete("x-octant-window-capability");
    const contentType = headers.get("content-type") ?? undefined;
    headers.delete("content-type");
    const forwarded: Record<string, string> = {};
    headers.forEach((value, name) => {
      forwarded[name] = value;
    });
    const rawBody = init?.body ?? request?.body ?? null;
    let body: string | Uint8Array | undefined;
    if (typeof rawBody === "string" || rawBody instanceof Uint8Array) {
      body = rawBody;
    } else if (rawBody instanceof ArrayBuffer) {
      body = new Uint8Array(rawBody);
    } else if (ArrayBuffer.isView(rawBody)) {
      body = new Uint8Array(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength);
    } else if (rawBody !== null) {
      throw new HostUpdateClientError("Unsupported remote request body.", 400);
    }
    const signal = init?.signal ?? request?.signal ?? undefined;
    try {
      return await connection.authenticatedFetch({
        method: init?.method ?? request?.method ?? "GET",
        path: url.pathname,
        ...(url.search === "" ? {} : { query: url.search }),
        ...(body === undefined ? {} : { body }),
        ...(Object.keys(forwarded).length === 0 ? {} : { headers: forwarded }),
        ...(contentType === undefined ? {} : { contentType }),
        ...(signal === undefined || signal === null ? {} : { signal }),
      });
    } catch (error) {
      // A long confirmation can outlive the session. A refused renewal
      // happens before dispatch, and the update client treats throws as outages.
      if (connection.state() === "unauthorized") return new Response(null, { status: 401 });
      throw error;
    }
  };
  return Object.assign(impl, { preconnect: globalThis.fetch.preconnect });
}

function waitForBridgeSession(
  bridge: ReturnType<typeof createRemoteSessionBridge>,
  origin: string,
  timeoutMs: number,
): Promise<RemoteSessionBridgeState> {
  return new Promise((resolvePromise) => {
    let settled = false;
    const finish = (state: RemoteSessionBridgeState) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe();
      resolvePromise(state);
    };
    const isTerminal = (state: RemoteSessionBridgeState): boolean =>
      state.kind === "ready" ||
      state.kind === "idle" ||
      state.kind === "unauthorized" ||
      state.kind === "incompatible" ||
      state.kind === "unavailable";

    let resumed = false;
    const unsubscribe = bridge.subscribe((state) => {
      if (!resumed) return;
      if (isTerminal(state)) finish(state);
    });
    const timer = setTimeout(() => {
      finish({ kind: "unavailable", reason: "Timed out authenticating with the remote host." });
    }, timeoutMs);
    resumed = true;
    bridge.resume(origin);
  });
}
